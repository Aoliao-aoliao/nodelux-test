"use strict";

// 服务层：页面接口与 AI 工具共用。写操作都排进引擎的串行队列，免得和定时扫描互相覆盖。
const { DdnsError } = require("./errors");
const { addressOf, troubleOf } = require("./engine");

const NAME_RE = /^(?=.{3,253}$)(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const ZONE_RE = /^[a-f0-9]{32}$/;
const TOKEN = "cloudflare";
const STATUSES = ["ok", "standby", "syncing", "waiting", "failing", "attention", "paused"];

function cfMessage(err) {
  return err && err.message ? err.message : String(err);
}

function createDdnsService({ bindings, credentials, makeClient, engine, getNode, getServer, listNodes }) {
  const client = makeClient(() => credentials.reveal(TOKEN));

  async function requireToken() {
    const st = await credentials.status(TOKEN);
    if (!st.configured) throw new DdnsError("DDNS_TOKEN_MISSING", "还没有设置 Cloudflare Token：先在 DDNS 页面点「设置 Token」");
  }

  async function requireNode(sid, what) {
    const node = getNode(sid) || (await getServer(sid));
    if (!node) throw new DdnsError("DDNS_NODE_NOT_FOUND", `${what}不存在：${sid}`);
    return node;
  }

  // 备用节点为什么顶不上，顶得上返回 null。离线的看上次报的地址，不算问题
  function standbyIssue(sid, type) {
    const n = sid ? getNode(sid) : null;
    if (!n) return null;
    if (n.disabled) return `备用节点 ${n.name} 已停用，主节点掉线时切不过去`;
    const ip = n.publicIp || {};
    return (type === "AAAA" ? ip.ipv6 : ip.ipv4) ? null : `备用节点 ${n.name} 没有公网 ${type === "AAAA" ? "IPv6" : "IPv4"} 地址，主节点掉线时切不过去`;
  }

  function view(b) {
    const v = engine.view(b);
    const node = getNode(b.sid);
    const standby = b.standbySid ? getNode(b.standbySid) : null;
    const activeSid = v.active === "standby" ? b.standbySid : b.sid;
    return {
      id: b.id, recordName: b.recordName, recordType: b.recordType, zoneId: b.zoneId, zoneName: b.zoneName || null,
      sid: b.sid, nodeName: node ? node.name : b.sid, standbySid: b.standbySid || null, standbyName: standby ? standby.name : b.standbySid || null,
      standbyWarning: standbyIssue(b.standbySid, b.recordType),
      activeNode: v.active === "standby" ? "standby" : "primary", activeSid, activeName: (getNode(activeSid) || {}).name || activeSid,
      status: v.status, reason: b.attention ? b.attention.reason : b.failures > 0 ? b.lastError || null : null,
      confirmed: b.confirmed || null, nodeAddress: v.desired || null, failures: b.failures || 0, nextRetryAt: b.nextRetryAt || null,
      lastCheckedAt: b.lastCheckedAt || null, lastSyncedAt: b.lastSyncedAt || null, createdAt: b.createdAt
    };
  }

  async function overview() {
    const st = await credentials.status(TOKEN);
    const list = (await bindings.list()).map(view);
    const counts = {};
    for (const s of STATUSES) counts[s] = 0;
    for (const b of list) counts[b.status]++;
    return { token: { configured: !!st.configured, last4: st.last4 || null }, counts, total: list.length, bindings: list };
  }

  function nodes() {
    return listNodes().map((n) => ({
      sid: n.sid, name: n.name, online: !!n.online,
      ipv4: addressOf(n, "A"), ipv6: addressOf(n, "AAAA"),
      standbyWarning: { A: standbyIssue(n.sid, "A"), AAAA: standbyIssue(n.sid, "AAAA") }
    })).sort((a, b) => a.name.localeCompare(b.name, "zh"));
  }

  // ---------- Token ----------

  async function setToken(token) {
    token = String(token || "").trim();
    if (token.length < 20 || token.length > 200 || /\s/.test(token)) throw new DdnsError("DDNS_TOKEN_INVALID", "Token 格式不对：从 Cloudflare 复制完整的 API Token");
    const c = makeClient(() => token);
    try {
      await c.verify();
    } catch (err) {
      throw new DdnsError("DDNS_TOKEN_INVALID", "验证没通过：" + cfMessage(err));
    }
    let zones = null;
    try { zones = (await c.listZones()).length; } catch (_) { zones = null; }
    await credentials.save(TOKEN, token);
    // 因 Token / 权限暂停的绑定自动恢复（重新读远端做基准）
    const resumed = await engine.serial(async () => {
      let n = 0;
      for (const b of await bindings.list()) {
        if (b.attention && b.attention.kind === "token") {
          b.attention = null; b.failures = 0; b.nextRetryAt = 0; b.lastCheckedAt = null;
          await bindings.save(b);
          n++;
        }
      }
      return n;
    });
    if (resumed) engine.kick();
    return { configured: true, last4: token.slice(-4), zones, resumed };
  }

  async function testToken() {
    await requireToken();
    try {
      await client.verify();
    } catch (err) {
      return { ok: false, message: cfMessage(err) };
    }
    try {
      const zones = await client.listZones();
      return { ok: true, zones: zones.length, message: `Token 可用，能管理 ${zones.length} 个域名` };
    } catch (err) {
      if (err.kind === "permission") return { ok: true, zones: null, message: "Token 可用，但没有「区域 › 区域 › 读取」权限：绑定时要手动填 zone ID" };
      return { ok: false, message: cfMessage(err) };
    }
  }

  async function clearToken() {
    if ((await bindings.list()).length) throw new DdnsError("DDNS_TOKEN_IN_USE", "还有绑定在用：先解绑全部记录，再清除 Token");
    await credentials.clear(TOKEN);
    return { configured: false };
  }

  // ---------- 绑定 ----------

  function normName(v) {
    return String(v || "").trim().toLowerCase().replace(/\.$/, "");
  }

  // 新建绑定的预览：找域名、查同名记录、看节点地址
  async function plan(input) {
    await requireToken();
    const recordName = normName(input.recordName);
    const recordType = input.recordType === "AAAA" ? "AAAA" : input.recordType === "A" ? "A" : null;
    if (!NAME_RE.test(recordName)) throw new DdnsError("DDNS_INVALID", "记录名要是完整域名，如 home.example.com");
    if (!recordType) throw new DdnsError("DDNS_INVALID", "记录类型只能是 A 或 AAAA");
    if (!input.sid) throw new DdnsError("DDNS_INVALID", "请选择节点");
    const node = await requireNode(input.sid, "节点");
    let standby = null;
    if (input.standbySid) {
      if (input.standbySid === input.sid) throw new DdnsError("DDNS_INVALID", "备用节点不能和主节点相同");
      standby = await requireNode(input.standbySid, "备用节点");
    }
    for (const b of await bindings.list()) {
      if (b.recordName === recordName && b.recordType === recordType) throw new DdnsError("DDNS_EXISTS", `${recordName}（${recordType}）已经绑定了节点 ${(getNode(b.sid) || {}).name || b.sid}，要换节点请用「修改节点」`);
    }
    let zoneId = String(input.zoneId || "").trim().toLowerCase();
    let zoneName = null;
    if (zoneId) {
      if (!ZONE_RE.test(zoneId)) throw new DdnsError("DDNS_INVALID", "zone ID 是 32 位十六进制");
    } else {
      let found;
      try { found = await client.findZone(recordName); } catch (err) { throw new DdnsError(err.code || "DDNS_CLOUDFLARE", cfMessage(err)); }
      if (!found.zone) throw new DdnsError("DDNS_ZONE_NOT_FOUND", `Token 能管理的 ${found.count} 个域名里没有 ${recordName} 所属的域名`);
      zoneId = found.zone.id;
      zoneName = found.zone.name;
    }
    let records;
    try { records = await client.listRecords(zoneId, recordName); } catch (err) { throw new DdnsError(err.code || "DDNS_CLOUDFLARE", cfMessage(err)); }
    if (records.some((r) => r.type === "CNAME")) throw new DdnsError("DDNS_CONFLICT", `${recordName} 已有 CNAME 记录：先在 Cloudflare 删掉再绑定`);
    const same = records.filter((r) => r.type === recordType);
    if (same.length > 1) throw new DdnsError("DDNS_CONFLICT", `${recordName} 有 ${same.length} 条 ${recordType} 记录：先在 Cloudflare 只留一条再绑定`);
    const address = addressOf(getNode(node.sid) || node, recordType);
    const rec = same[0] || null;
    return {
      recordName, recordType, zoneId, zoneName, sid: node.sid, nodeName: node.name, standbySid: standby ? standby.sid : null, standbyName: standby ? standby.name : null,
      standbyWarning: standby ? standbyIssue(standby.sid, recordType) : null,
      exists: !!rec, recordId: rec ? rec.id : null, current: rec ? rec.content : null, proxied: rec ? rec.proxied : false, address,
      willWrite: address && (!rec || rec.content !== address) ? address : null
    };
  }

  async function upsert(input, dryRun) {
    input = input || {};
    if (input.id) return modify(input, dryRun);
    const p = await plan(input);
    if (!p.exists && !input.create) {
      if (dryRun) return { ok: true, dryRun: true, plan: p, preview: `${p.recordName}（${p.recordType}）在 Cloudflare 上还不存在：要新建请带 create=true` };
      throw new DdnsError("DDNS_RECORD_MISSING", `${p.recordName} 没有 ${p.recordType} 记录：勾选「新建这条记录」再绑定`);
    }
    if (!p.exists && !p.address) throw new DdnsError("DDNS_NO_ADDRESS", `节点 ${p.nodeName} 还没有可用的公网 ${p.recordType === "A" ? "IPv4" : "IPv6"} 地址，暂时不能新建记录`);
    const text = (p.exists ? `绑定已有记录 ${p.recordName}（${p.recordType}，现值 ${p.current}）` : `新建记录 ${p.recordName}（${p.recordType}，不代理，TTL 自动）`) +
      `，跟随节点 ${p.nodeName}` + (p.standbyName ? `，备用 ${p.standbyName}` : "") + (p.willWrite ? `；将写入 ${p.willWrite}` : p.address ? "；内容已一致" : "；节点暂时没有可用地址，等节点上报后写入") +
      (p.standbyWarning ? `。注意：${p.standbyWarning}` : "");
    if (dryRun) return { ok: true, dryRun: true, plan: p, preview: text };
    let recordId = p.recordId;
    let confirmed = p.current;
    if (!p.exists) {
      try {
        const created = await client.createRecord(p.zoneId, { type: p.recordType, name: p.recordName, content: p.address });
        recordId = created.id;
        confirmed = created.content;
      } catch (err) {
        throw new DdnsError(err.code || "DDNS_CLOUDFLARE", "新建记录失败：" + cfMessage(err));
      }
    }
    const b = await engine.serial(() => bindings.create({
      recordName: p.recordName, recordType: p.recordType, zoneId: p.zoneId, zoneName: p.zoneName, recordId,
      sid: p.sid, standbySid: p.standbySid, confirmed, lastCheckedAt: Date.now()
    }));
    engine.kick();
    return { ok: true, created: !p.exists, binding: view(b), message: (p.exists ? "已绑定" : "已新建并绑定") + (p.standbyWarning ? `。注意：${p.standbyWarning}` : "") };
  }

  async function modify(input, dryRun) {
    const b = await bindings.get(input.id);
    if (!b) throw new DdnsError("DDNS_NOT_FOUND", "没有这条绑定", 404);
    const sid = input.sid || b.sid;
    const standbySid = "standbySid" in input ? input.standbySid || null : b.standbySid || null;
    if (sid === b.sid && standbySid === (b.standbySid || null)) throw new DdnsError("DDNS_INVALID", "主节点和备用节点都没变");
    const node = await requireNode(sid, "节点");
    if (standbySid) {
      if (standbySid === sid) throw new DdnsError("DDNS_INVALID", "备用节点不能和主节点相同");
      await requireNode(standbySid, "备用节点");
    }
    const issue = standbyIssue(standbySid, b.recordType);
    const warn = issue ? `。注意：${issue}` : "";
    const text = `${b.recordName}（${b.recordType}）改为跟随 ${node.name}` + (standbySid ? `，备用 ${(getNode(standbySid) || {}).name || standbySid}` : "，不设备用") + warn;
    if (dryRun) return { ok: true, dryRun: true, preview: text };
    const after = await engine.serial(() => bindings.update(b.id, (x) => {
      x.sid = sid; x.standbySid = standbySid; x.active = "primary"; x.downSince = null; x.upSince = null;
    }));
    engine.kick();
    return { ok: true, binding: view(after), message: "已修改节点" + warn };
  }

  async function remove(id, dryRun) {
    const b = await bindings.get(id);
    if (!b) throw new DdnsError("DDNS_NOT_FOUND", "没有这条绑定", 404);
    if (dryRun) return { ok: true, dryRun: true, preview: `解绑 ${b.recordName}（${b.recordType}）：之后不再自动更新，Cloudflare 上的记录保留（现值 ${b.confirmed || "-"}）` };
    await engine.serial(() => bindings.remove(b.id));
    return { ok: true, message: "已解绑，Cloudflare 上的记录保留" };
  }

  async function setPaused(id, paused, dryRun) {
    const b = await bindings.get(id);
    if (!b) throw new DdnsError("DDNS_NOT_FOUND", "没有这条绑定", 404);
    if (paused) {
      if (dryRun) return { ok: true, dryRun: true, preview: `暂停 ${b.recordName}（${b.recordType}）的自动更新` };
      await engine.serial(() => bindings.update(id, (x) => { x.paused = true; }));
      return { ok: true, message: "已暂停" };
    }
    await requireToken();
    // 恢复：先读远端现值做新基准
    let remote;
    try { remote = await client.getRecord(b.zoneId, b.recordId); } catch (err) {
      throw new DdnsError(err.code || "DDNS_CLOUDFLARE", err.kind === "notfound" ? "Cloudflare 上的记录已被删除：解绑后重新绑定（可勾选「新建这条记录」）" : cfMessage(err));
    }
    const copy = JSON.parse(JSON.stringify(b));
    copy.paused = false; copy.attention = null;
    const desired = engine.view(copy).desired;
    const overwrite = !!desired && desired !== remote.content;
    const text = `恢复 ${b.recordName}（${b.recordType}）：Cloudflare 现值 ${remote.content}` + (overwrite ? `，将改写为 ${desired}（会覆盖外部改动）` : desired ? "，与节点地址一致" : "，节点暂时没有可用地址");
    if (dryRun) return { ok: true, dryRun: true, remote: remote.content, willWrite: overwrite ? desired : null, preview: text };
    await engine.serial(() => bindings.update(id, (x) => {
      const was = x.attention;
      x.paused = false; x.attention = null; x.failures = 0; x.nextRetryAt = 0; x.changes = []; x.confirmed = remote.content; x.lastCheckedAt = Date.now();
      x.resumedFrom = was ? was.reason : null;
    }));
    if (b.attention) void engine.notify("ddnsRecovered", `${b.recordName}（${b.recordType}）已恢复自动更新。`);
    await engine.refresh();
    const after = await bindings.get(id);
    const error = troubleOf(after);
    return { ok: !error, message: error ? `已恢复，但没有更新成功：${error}` : overwrite ? "已恢复并更新" : "已恢复", binding: after ? view(after) : null };
  }

  async function sync(id, dryRun) {
    const res = await engine.syncNow(id, dryRun);
    if (!res) throw new DdnsError("DDNS_NOT_FOUND", "没有这条绑定", 404);
    const b = res.binding;
    const name = b ? `${b.recordName}（${b.recordType}）` : "";
    const text = { none: `${name} 已一致，不用改`, update: `${name} 将更新：${res.from || "-"} → ${res.to}`, waiting: `${name} 的节点还没有可用地址`, paused: `${name} 已暂停，先恢复`, failed: `${name} 没有同步成功：${res.error}` }[res.action];
    if (dryRun) return { ok: true, dryRun: true, action: res.action, preview: text };
    return { ok: res.action !== "failed", action: res.action, binding: b ? view(b) : null, message: res.action === "update" ? "已同步" : text };
  }

  return { overview, nodes, setToken, testToken, clearToken, plan, upsert, remove, setPaused, sync, view };
}

module.exports = { createDdnsService };
