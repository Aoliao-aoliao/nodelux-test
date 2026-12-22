"use strict";

// 取数与成文：流量超过提醒线的机器、窗口内掉线的机器与整体在线率、即将到期 / 已过期的机器。
const { DAY_MS, dateKey, dayNo } = require("./schedule");

const PAGE = 100;
const MAX_PAGES = 50; // 最多 5000 台

async function allPages(fn) {
  const items = [];
  let extra = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fn(page);
    if (!extra) extra = res;
    items.push(...(res.items || []));
    if (items.length >= (res.total || 0) || !(res.items || []).length) break;
  }
  return { items, first: extra || {} };
}

async function collect(ctx, window) {
  const nodes = await allPages((page) => ctx.nodes.list({ page, limit: PAGE }));
  const traffic = await allPages((page) => ctx.metrics.traffic({ page, limit: PAGE }));
  const from = Math.max(window.from, window.to - 31 * DAY_MS + 1000);
  const uptime = await allPages((page) => ctx.metrics.uptime({ from, to: window.to, page, limit: PAGE }));
  let on = 0, known = 0;
  for (const u of uptime.items) { // 自己合计：接口给的合计只算那一页的 100 台
    on += u.onlineSeconds;
    known += u.onlineSeconds + u.offlineSeconds;
  }
  return { nodes: nodes.items.filter((n) => !n.disabled), traffic: traffic.items, uptime: uptime.items, uptimeTotals: { availability: known ? on / known : null }, uptimeState: uptime.first.state || "complete" };
}

// base：这台机器的流量单位进制（1000 或 1024）
function fmtBytes(n, base) {
  if (n == null) return "-";
  base = base === 1000 ? 1000 : 1024;
  const u = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let v = Number(n);
  while (v >= base && i < u.length - 1) { v /= base; i++; }
  return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + " " + u[i];
}

function fmtDuration(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return sec + " 秒";
  if (sec < 3600) return Math.round(sec / 60) + " 分钟";
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h + " 小时" + (m ? " " + m + " 分钟" : "");
}

function pct(x) {
  return x == null ? null : Math.round(x * 10000) / 100;
}

function buildReport(data, settings, window, now) {
  const names = new Map(data.nodes.map((n) => [n.sid, n.name]));
  const nameOf = (sid) => names.get(sid) || sid;
  const over = data.traffic
    .filter((t) => !t.unlimited && t.ratioPercent != null && t.ratioPercent >= settings.trafficAlertPercent)
    .map((t) => ({ sid: t.sid, name: nameOf(t.sid), usedBytes: t.usedBytes, limitBytes: t.limitBytes, unitBase: t.unitBase, percent: t.ratioPercent, periodLabel: t.periodLabel || null }))
    .sort((a, b) => b.percent - a.percent);
  const outages = data.uptime
    .filter((u) => names.has(u.sid) && (u.outageCount > 0 || u.offlineSeconds > 0))
    .map((u) => ({ sid: u.sid, name: nameOf(u.sid), outages: u.outageCount, offlineSeconds: u.offlineSeconds, availability: pct(u.availability), ongoing: !!u.ongoing }))
    .sort((a, b) => b.offlineSeconds - a.offlineSeconds);
  const expiring = data.nodes
    .filter((n) => n.expireAt != null && dayNo(n.expireAt) - dayNo(now) <= settings.expiryDays)
    .map((n) => ({ sid: n.sid, name: n.name, expireAt: n.expireAt, days: dayNo(n.expireAt) - dayNo(now), expired: n.expireAt <= now }))
    .sort((a, b) => a.expireAt - b.expireAt);
  return {
    window: { from: window.from, to: window.to },
    generatedAt: now,
    settings,
    nodeCount: data.nodes.length,
    traffic: { threshold: settings.trafficAlertPercent, overTotal: over.length, items: over },
    uptime: { availability: pct(data.uptimeTotals.availability), outageNodes: outages.length, partial: data.uptimeState !== "complete", items: outages },
    expiry: { days: settings.expiryDays, total: expiring.length, expired: expiring.filter((x) => x.expired).length, items: expiring }
  };
}

const TOP = 10;

function summaryText(r) {
  const lines = [];
  lines.push(`统计范围：${dateKey(r.window.from)} ~ ${dateKey(r.window.to)}（北京时间），共 ${r.nodeCount} 台机器`);
  lines.push("");
  lines.push(`【流量】${r.traffic.overTotal ? `${r.traffic.overTotal} 台用量达到套餐的 ${r.traffic.threshold}%` : `没有机器用量达到套餐的 ${r.traffic.threshold}%`}`);
  for (const t of r.traffic.items.slice(0, TOP)) lines.push(`· ${t.name}：${fmtBytes(t.usedBytes, t.unitBase)} / ${fmtBytes(t.limitBytes, t.unitBase)}（${t.percent}%）`);
  if (r.traffic.items.length > TOP) lines.push(`· 还有 ${r.traffic.items.length - TOP} 台`);
  lines.push("");
  const av = r.uptime.availability == null ? "" : `，整体在线率 ${r.uptime.availability}%`;
  lines.push(`【在线】${r.uptime.outageNodes ? `${r.uptime.outageNodes} 台掉过线` : "没有机器掉线"}${av}`);
  for (const u of r.uptime.items.slice(0, TOP)) lines.push(`· ${u.name}：掉线 ${u.outages} 次，共 ${fmtDuration(u.offlineSeconds)}${u.ongoing ? "（现在仍离线）" : ""}`);
  if (r.uptime.items.length > TOP) lines.push(`· 还有 ${r.uptime.items.length - TOP} 台`);
  lines.push("");
  lines.push(`【到期】${r.expiry.total ? `${r.expiry.total} 台 ${r.expiry.days} 天内到期或已过期` : `${r.expiry.days} 天内没有到期的机器`}`);
  for (const e of r.expiry.items.slice(0, TOP)) lines.push(`· ${e.name}：${e.days < 0 ? "已过期 " + -e.days + " 天" : e.days === 0 ? "今天到期" : e.days + " 天后到期"}（${dateKey(e.expireAt)}）`);
  if (r.expiry.items.length > TOP) lines.push(`· 还有 ${r.expiry.items.length - TOP} 台`);
  return lines.join("\n");
}

module.exports = { collect, buildReport, summaryText, fmtBytes, fmtDuration };
