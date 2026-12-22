"use strict";

// 运行周报（TASK-913.01）：按设置的频率汇总流量用量、掉线与即将到期的机器，经通知规则「插件：运行周报」发出。只读，不改任何节点数据。
// 每一期按周期键认领（storage 唯一插入）。状态：generating（生成中，还没发通知）→ sending（发通知前先落盘）→ 结果
// submitted（已提交通知系统）/ held（免打扰暂存）/ not-sent（规则没发）/ failed（发送出错）。
// - 重启、重开只看最近一期；首次安装、改设置之后的发送时刻才算（不追历史）；
// - 生成中途退出的（没碰通知）30 分钟后可重新认领；sending 之后退出的不自动重发——宁可漏一期，也不重复发。
const { normalizeSettings, latestSlot, nextSlotAt, DAY_MS } = require("./schedule");
const { collect, buildReport, summaryText } = require("./report");
const { createHttpHandler } = require("./http");

const CHECK_MS = 10 * 60 * 1000;
const STALE_CLAIM_MS = 30 * 60 * 1000;
const KEEP_REPORTS = 12;

let chain = Promise.resolve();
// 生成串行：定时检查、页面预览、AI 工具同一时刻只跑一个（metrics 每插件每方法只许 1 个在途）
function serial(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

async function start(ctx) {
  const reports = ctx.storage.collection("reports");
  const meta = ctx.storage.collection("meta");
  const titleOf = (settings) => (settings.frequency === "每天" ? "运行日报" : "运行周报");

  async function baselineAt() {
    const row = await meta.get("baseline");
    if (row) return row.value.at;
    const at = Date.now();
    await meta.put("baseline", { at });
    return at;
  }

  async function generate(window, settings) {
    const report = buildReport(await collect(ctx, window), settings, window, Date.now());
    return { report, text: summaryText(report) };
  }

  // 认领本期：没认领过就插入；生成中途退出且超过 30 分钟的可以重新认领；其余（在发、发过、结果不确定）一律不动
  async function claim(slot) {
    const value = { key: slot.key, window: { from: slot.from, to: slot.to }, status: "generating", claimedAt: Date.now() };
    try {
      await reports.insert(slot.key, value);
      return true;
    } catch (error) {
      if (!error || error.code !== "PLUGIN_STORAGE_EXISTS") throw error;
    }
    const row = await reports.get(slot.key);
    if (!row || row.value.status !== "generating" || Date.now() - row.value.claimedAt < STALE_CLAIM_MS) return false;
    await reports.update(slot.key, value, { expectedVersion: row.version });
    return true;
  }

  async function prune() {
    const { items } = await reports.list({ limit: 200 });
    const old = items.sort((a, b) => b.value.window.to - a.value.window.to).slice(KEEP_REPORTS);
    for (const item of old) await reports.delete(item.key).catch(() => {});
  }

  async function checkDue() {
    const settings = normalizeSettings(await ctx.settings.get());
    const slot = latestSlot(Date.now(), settings);
    if (slot.at < await baselineAt()) return { skipped: "before-baseline" };
    if (!(await claim(slot))) return { skipped: "claimed" };
    let generated;
    try {
      generated = await generate(slot, settings);
    } catch (error) {
      // 还没碰通知：放掉认领，下一轮再试
      await reports.delete(slot.key).catch(() => {});
      throw error;
    }
    const base = { key: slot.key, window: generated.report.window, generatedAt: generated.report.generatedAt, summary: generated.text, report: generated.report };
    await reports.put(slot.key, { ...base, status: "sending" });
    let delivery;
    try {
      const res = await ctx.notify("report", titleOf(settings), generated.text);
      delivery = res.held ? { status: "held" } : res.delivered ? { status: "submitted" } : { status: "not-sent", reason: res.reason || null };
    } catch (error) {
      delivery = { status: "failed", reason: error && error.message ? error.message : String(error) };
    }
    await reports.put(slot.key, { ...base, status: delivery.status, reason: delivery.reason || null });
    await prune();
    return { sent: slot.key, status: delivery.status };
  }

  // 预览：截至现在的最近一个周期，不存、不发
  async function preview() {
    const settings = normalizeSettings(await ctx.settings.get());
    const now = Date.now();
    const span = settings.frequency === "每天" ? DAY_MS : 7 * DAY_MS;
    return generate({ from: now - span, to: now }, settings);
  }

  async function overview() {
    const settings = normalizeSettings(await ctx.settings.get());
    const { items } = await reports.list({ limit: 200 });
    const list = items.map((item) => item.value).sort((a, b) => b.window.to - a.window.to)
      .map(({ key, window, status, reason, generatedAt, summary }) => ({ key, window, status, reason: reason || null, generatedAt: generatedAt || null, summary: summary || null }));
    return { settings, nextAt: nextSlotAt(Date.now(), settings), reports: list };
  }

  async function reportOf(key) {
    const row = await reports.get(String(key || ""));
    return row ? row.value : null;
  }

  ctx.settings.onChange(async () => { await meta.put("baseline", { at: Date.now() }); });
  ctx.http.handle(createHttpHandler({ overview, reportOf, preview: () => serial(preview) }));
  ctx.tools.handle("weekly_report_preview", async () => {
    const { report, text } = await serial(preview);
    return { ok: true, text, nodeCount: report.nodeCount, trafficOver: report.traffic.overTotal, outageNodes: report.uptime.outageNodes, expiring: report.expiry.total };
  });

  const runCheck = () => serial(checkDue).catch((error) => ctx.log.warn("运行周报生成失败，下一轮再试", { message: error && error.message ? error.message : String(error) }));
  await ctx.timers.every("check", CHECK_MS, runCheck);
  // 启动后立即查一次（不等它：500 台节点取数可能要几秒，启动有超时）
  void runCheck();
}

async function stop() {}

module.exports = { start, stop };
