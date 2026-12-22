"use strict";

// DDNS 引擎：每 60 秒扫描一次全部绑定：
// - 生效节点：主节点不可用满 3 分钟、备用可用 → 切到备用；主节点稳定可用 10 分钟（或备用也不可用）→ 切回主节点。都会发通知。
// - 生效节点的地址（A 跟 IPv4、AAAA 跟 IPv6）和已确认内容不同 → 先读 Cloudflare 现值再写：
//   现值既不是已确认内容也不是新地址 → 记录被外部改了，暂停（需处理）；记录不见了 → 暂停；Token 失效 / 没权限 → 暂停。
//   网络波动或限流 → 按 1、5、15、60 分钟退避重试，连续失败 4 次发通知。
// - 30 分钟内地址改了 4 次 → 暂停（多半是两台机器共用一个节点上报）。
// - 每小时核对一次远端，发现外部改动或删除也暂停。
// 状态：ok / standby / syncing / waiting / failing / attention / paused
const MIN = 60 * 1000;
const FAILOVER_MS = 3 * MIN;
const FAILBACK_MS = 10 * MIN;
const VERIFY_MS = 60 * MIN;
const BACKOFF_MIN = [1, 5, 15, 60];
const FLAP_WINDOW_MS = 30 * MIN;
const FLAP_LIMIT = 4;
const FAIL_NOTIFY = 4;

function addressOf(node, type) {
  if (!node || !node.online || !node.publicIp || node.publicIp.stale) return null;
  return (type === "AAAA" ? node.publicIp.ipv6 : node.publicIp.ipv4) || null;
}

function statusOf(b, desired) {
  if (b.paused) return "paused";
  if (b.attention) return "attention";
  if (b.failures > 0) return "failing";
  if (!desired) return "waiting";
  if (desired !== b.confirmed) return "syncing";
  return b.active === "standby" ? "standby" : "ok";
}

// 没更新成功的原因；没问题返回 null
function troubleOf(b) {
  if (!b) return null;
  return b.attention ? b.attention.reason : b.failures > 0 ? b.lastError || "写入 Cloudflare 失败" : null;
}

function createEngine({ bindings, client, getNode, nodeName, notify, logger, timers }) {
  let chain = Promise.resolve();
  let running = false;
  let refs = new Set();
  const serial = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };
  const label = (b) => `${b.recordName}（${b.recordType}）`;
  const nodeLabel = (sid) => nodeName(sid) || sid;
  const say = (event, text) => notify(event, text).catch((e) => logger.warn("DDNS 通知发送失败", { message: e && e.message }));

  // 主备切换；返回这条绑定当前应写的地址（没有可用地址返回 null）。tell 发切换通知，只看状态时不传
  function evaluate(b, now, tell) {
    const primary = addressOf(getNode(b.sid), b.recordType);
    const standby = b.standbySid ? addressOf(getNode(b.standbySid), b.recordType) : null;
    if (primary) { b.downSince = null; b.upSince = b.upSince || now; } else { b.upSince = null; b.downSince = b.downSince || now; }
    if (!b.standbySid && b.active === "standby") b.active = "primary";
    if (b.active !== "standby" && !primary && standby && now - b.downSince >= FAILOVER_MS) {
      b.active = "standby";
      if (tell) tell("ddnsSwitched", `${label(b)} 的主节点 ${nodeLabel(b.sid)} 不可用已满 3 分钟，已切到备用节点 ${nodeLabel(b.standbySid)}（${standby}）。主节点恢复稳定 10 分钟后自动切回。`);
    } else if (b.active === "standby" && primary && (now - b.upSince >= FAILBACK_MS || !standby)) {
      b.active = "primary";
      if (tell) tell("ddnsSwitched", `${label(b)} 的主节点 ${nodeLabel(b.sid)} 已恢复，切回主节点（${primary}）。`);
    }
    return b.active === "standby" ? standby : primary;
  }

  function pause(b, reason, kind) {
    b.attention = { reason, kind: kind || "other", at: Date.now() };
    b.failures = 0;
    b.nextRetryAt = 0;
    say("ddnsAttention", `${label(b)} 已暂停自动更新：${reason}。处理完后在 DDNS 页面点「恢复」。`);
  }

  function failed(b, err, now) {
    b.failures = (b.failures || 0) + 1;
    b.lastError = err.message;
    b.nextRetryAt = now + BACKOFF_MIN[Math.min(b.failures, BACKOFF_MIN.length) - 1] * MIN;
    if (b.failures === FAIL_NOTIFY) say("ddnsAttention", `${label(b)} 已连续 ${FAIL_NOTIFY} 次写入 Cloudflare 失败（${err.message}），会每 60 分钟重试一次。`);
  }

  // Cloudflare 的错误：Token / 权限 / 记录不见了 → 暂停；其他 → 退避重试
  function cfFailure(b, err, now) {
    if (err.kind === "auth") return pause(b, "Cloudflare Token 无效或已过期，请点「更换」", "token");
    if (err.kind === "permission") return pause(b, "Token 没有这个域名的权限，请给 Token 加上权限后点「更换」", "token");
    if (err.kind === "notfound") return pause(b, "Cloudflare 上的这条记录已被删除", "deleted");
    if (err.kind === "invalid") return pause(b, err.message, "other");
    return failed(b, err, now);
  }

  // 读远端核对；有需要就写。返回 true 表示已一致
  async function reconcile(b, desired, now) {
    let remote;
    try {
      remote = await client.getRecord(b.zoneId, b.recordId);
    } catch (err) {
      cfFailure(b, err, now);
      return false;
    }
    b.lastCheckedAt = now;
    if (remote.type && remote.type !== b.recordType) {
      pause(b, `记录类型被改成了 ${remote.type}`, "external");
      return false;
    }
    if (b.confirmed && remote.content !== b.confirmed && remote.content !== desired) {
      pause(b, `记录在 Cloudflare 上被改成了 ${remote.content}（不是面板写的）`, "external");
      return false;
    }
    if (!desired || remote.content === desired) {
      if (desired) b.confirmed = remote.content;
      if (b.failures >= FAIL_NOTIFY) say("ddnsRecovered", `${label(b)} 写入恢复正常。`);
      b.failures = 0;
      b.nextRetryAt = 0;
      return true;
    }
    b.changes = (b.changes || []).filter((t) => now - t < FLAP_WINDOW_MS);
    if (b.changes.length >= FLAP_LIMIT) {
      pause(b, "30 分钟内地址变了 4 次，可能是两台机器在用同一个节点上报", "flap");
      return false;
    }
    try {
      const res = await client.updateContent(b.zoneId, b.recordId, desired);
      const recovered = b.failures >= FAIL_NOTIFY;
      b.confirmed = res.content || desired;
      b.failures = 0;
      b.nextRetryAt = 0;
      b.lastError = null;
      b.lastSyncedAt = now;
      b.changes.push(now);
      logger.info("DDNS 已更新", { record: b.recordName, type: b.recordType, content: b.confirmed });
      if (recovered) say("ddnsRecovered", `${label(b)} 写入恢复正常，已更新为 ${b.confirmed}。`);
      return true;
    } catch (err) {
      cfFailure(b, err, now);
      return false;
    }
  }

  async function scanOne(b, now, force) {
    if (b.paused || b.attention) return b;
    const before = JSON.stringify(b);
    const desired = evaluate(b, now, say);
    const due = !b.nextRetryAt || now >= b.nextRetryAt;
    const needWrite = desired && desired !== b.confirmed;
    const needVerify = !b.lastCheckedAt || now - b.lastCheckedAt >= VERIFY_MS;
    if ((needWrite && (due || force)) || (force && !needWrite) || (!needWrite && needVerify && due)) await reconcile(b, desired, now);
    if (JSON.stringify(b) !== before) await bindings.save(b);
    return b;
  }

  async function scan() {
    const list = await bindings.list();
    refs = new Set();
    for (const b of list) {
      refs.add(b.sid);
      if (b.standbySid) refs.add(b.standbySid);
    }
    const now = Date.now();
    for (const b of list) {
      try {
        await scanOne(b, now, false);
      } catch (e) {
        logger.warn("DDNS 处理绑定失败", { record: b.recordName, message: e && e.message });
      }
    }
  }

  // 后台扫一遍，不等结果；出错只记日志，下一轮定时扫描再试
  const kick = () => { serial(scan).catch((e) => logger.warn("DDNS 扫描失败", { message: e && e.message })); };

  return {
    async start() {
      running = true;
      await timers.every("ddns-scan", 60 * 1000, () => (running ? serial(scan) : undefined));
      kick();
    },
    async stop() {
      running = false;
      await timers.clear("ddns-scan");
    },
    refresh: () => serial(scan),
    kick,
    references: (sid) => refs.has(sid),
    // 页面 / 工具用：当前状态与应写地址（不写）
    view(b) {
      const copy = JSON.parse(JSON.stringify(b));
      const desired = b.paused || b.attention ? null : evaluate(copy, Date.now());
      return { desired, status: statusOf(b, desired), active: copy.active };
    },
    addressOf,
    // 立即同步：dryRun 只说会做什么
    syncNow(id, dryRun) {
      return serial(async () => {
        const b = await bindings.get(id);
        if (!b) return null;
        if (b.paused || b.attention) return { action: "paused", binding: b };
        const copy = JSON.parse(JSON.stringify(b));
        const desired = evaluate(copy, Date.now());
        if (dryRun) {
          if (!desired) return { action: "waiting", binding: b };
          return { action: desired === b.confirmed ? "none" : "update", from: b.confirmed || null, to: desired, binding: b };
        }
        const prev = b.confirmed;
        await scanOne(b, Date.now(), true);
        const after = await bindings.get(id);
        const error = troubleOf(after);
        if (error) return { action: "failed", error, binding: after };
        return { action: !desired ? "waiting" : desired === prev ? "none" : "update", binding: after };
      });
    },
    serial,
    notify: say
  };
}

module.exports = { createEngine, addressOf, statusOf, troubleOf };
