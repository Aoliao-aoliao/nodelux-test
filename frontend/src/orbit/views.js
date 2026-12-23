// Orbit 大屏的各块界面：顶部导航、左上概况、实时流量、右侧「正在发生 / 最近变化」、地球上的详情卡片。
import { splitBytesAdaptive, splitSpeed } from "../app/format";
import { icon } from "./icons";

const INCIDENT_LABELS = Object.freeze({
  offline: "离线",
  nodata: "数据缺失",
  mem: "内存",
  disk: "磁盘",
  cpu: "CPU",
  latency: "延迟",
  loss: "丢包",
  surge: "带宽突增",
  recover: "恢复上线",
});
const HEALTH_LABELS = { ok: "正常", warn: "有异常", off: "离线" };

// ---------- 小工具 ----------

function escapeHtml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function flagImg(country) {
  if (!country || !country.flag) return "";
  return '<img class="orbit-flag flag-img" src="' + escapeHtml(country.flag) + '" alt="' + escapeHtml(country.code) + '" decoding="sync">';
}

// 内容没变就不重写，避免列表闪烁、丢失滚动位置
const lastHtml = new WeakMap();
function setHtml(el, html) {
  if (!el || lastHtml.get(el) === html) return;
  lastHtml.set(el, html);
  el.innerHTML = html;
}

const pad2 = (n) => String(n).padStart(2, "0");
// 和别的页面一样，时间都按北京时间写；浏览器不在东八区时，日期后面注明
const beijing = (t) => new Date(Number(t) + 8 * 3600000);
export function clockText(t) {
  const d = beijing(t);
  return pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) + ":" + pad2(d.getUTCSeconds());
}
function dateText(t) {
  const d = beijing(t);
  const away = new Date().getTimezoneOffset() !== -480; // 浏览器时区
  return d.getUTCMonth() + 1 + " 月 " + d.getUTCDate() + " 日 · 周" + "日一二三四五六"[d.getUTCDay()] + (away ? " · 北京时间" : "");
}
function dateTimeText(t) {
  const d = beijing(t);
  return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate()) + " " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
}

/** 速度（字节/秒）→ { value, unit }，跟随站点的速度单位设置 */
function speedParts(bytesPerSec) {
  const n = Number(bytesPerSec);
  if (!Number.isFinite(n)) return { value: "--", unit: "" };
  const s = splitSpeed(n);
  return { value: s.value, unit: s.unit };
}

/** 累计流量的写法和首页一致 */
function bytesText(v) {
  const s = splitBytesAdaptive(Number(v));
  return s.value + " " + s.unit;
}

function durationText(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return min + " 分钟";
  const hours = Math.floor(min / 60);
  return hours < 24 ? hours + " 小时" : Math.floor(hours / 24) + " 天";
}

const incidentLabel = (type) => INCIDENT_LABELS[type] || type;

/** 异常后面跟的数值：离线多久、百分比、延迟、突增速度 */
function incidentValue(incident, offlineForMs) {
  if (!incident) return "";
  switch (incident.type) {
    case "offline":
      return offlineForMs > 0 ? durationText(offlineForMs) : "";
    case "mem":
    case "disk":
    case "cpu":
    case "loss":
      return Number(incident.value).toFixed(1) + "%";
    case "latency":
      return Math.round(incident.value) + " ms";
    case "surge": {
      const s = speedParts(incident.value);
      return s.value + " " + s.unit;
    }
    default:
      return "";
  }
}

// ---------- 顶部导航 ----------

const NAV_ICONS = { "network-quality": "activity", "service-status": "heartbeat" };

/** 按站点设置补上页面入口、登录或后台入口、自定义 Logo */
export function renderNav(page, site) {
  const links = (Array.isArray(site.nav) ? site.nav : [])
    .filter((item) => NAV_ICONS[item.id])
    .map((item) => {
      const label = escapeHtml(item.label);
      return (
        '<li><a href="' +
        escapeHtml(item.href) +
        '" class="orbit-nav-link" aria-label="' +
        label +
        '">' +
        icon(NAV_ICONS[item.id]) +
        "<span>" +
        label +
        "</span></a></li>"
      );
    });
  page.querySelector(".orbit-nav-list").insertAdjacentHTML("beforeend", links.join(""));
  const entry = site.admin ? ["/admin", "settings", "后台"] : site.canLogin ? ["/login", "user-circle", "登录"] : null;
  if (entry) {
    page
      .querySelector(".orbit-nav-actions")
      .insertAdjacentHTML(
        "beforeend",
        '<a href="' +
          entry[0] +
          '" class="orbit-nav-icon orbit-nav-icon--text" aria-label="' +
          entry[2] +
          '">' +
          icon(entry[1]) +
          "<span>" +
          entry[2] +
          "</span></a>",
      );
  }
  if (site.logoUrl) page.style.setProperty("--logo-url", 'url("' + String(site.logoUrl).replace(/["\\]/g, "\\$&") + '")');
}

const CLOSE_BUTTON =
  '<button type="button" class="orbit-card-close" data-orbit-action="close-card" aria-label="关闭">' + icon("x") + "</button>";

// ---------- 详情卡片 ----------

function incidentTag(node, incident, now) {
  const offlineFor = incident.type === "offline" && node.lastOnlineMs > 0 ? now - node.lastOnlineMs : 0;
  const value = incidentValue(incident, offlineFor);
  return (
    '<span class="orbit-tag" data-tone="' +
    incident.tone +
    '">' +
    escapeHtml(incidentLabel(incident.type)) +
    (value ? "<i>" + escapeHtml(value) + "</i>" : "") +
    "</span>"
  );
}

function metric(label, value, unit) {
  return '<div class="orbit-metric"><span>' + label + "</span><strong>" + escapeHtml(value) + "<small>" + escapeHtml(unit) + "</small></strong></div>";
}

function latencyRow(target) {
  const ms = target.latency;
  const level = ms === null ? "none" : ms >= 300 ? "bad" : ms >= 150 ? "slow" : "good";
  return (
    '<div class="orbit-latency" data-level="' +
    level +
    '"><span>' +
    escapeHtml(target.name) +
    '</span><u><s style="width:' +
    (ms === null ? 0 : Math.min(100, ms / 4)).toFixed(0) +
    '%"></s></u><em>' +
    (ms === null ? "无数据" : Math.round(ms) + " ms") +
    "</em></div>"
  );
}

function nodeCardHtml(node, country, context, now, detailLinks) {
  let html =
    CLOSE_BUTTON +
    '<p class="orbit-card-kicker"><span>' +
    escapeHtml(context) +
    '</span><span class="orbit-card-state" data-online="' +
    node.online +
    '">' +
    (node.online ? "ONLINE" : "OFFLINE") +
    '</span></p><h3 class="orbit-card-name"><span>' +
    escapeHtml(node.name) +
    '</span></h3><p class="orbit-card-sub">' +
    flagImg(node.country) +
    escapeHtml(node.country.name || "位置未知") +
    "</p>";
  if (node.incidents.length) {
    html += '<div class="orbit-card-tags">' + node.incidents.map((i) => incidentTag(node, i, now)).join("") + "</div>";
  }
  if (!node.online) {
    html +=
      '<p class="orbit-card-note">这台服务器已停止上报。' +
      (node.lastOnlineMs > 0 ? "<br>最后在线：<em>" + dateTimeText(node.lastOnlineMs) + "</em>" : "") +
      "</p>";
  } else {
    const up = speedParts(node.speedUp);
    const down = speedParts(node.speedDown);
    html +=
      '<div class="orbit-metrics">' +
      metric("CPU", node.cpuPct === null ? "--" : node.cpuPct.toFixed(1), "%") +
      metric("内存", node.memPct === null ? "--" : node.memPct.toFixed(1), "%") +
      metric("上行", up.value, up.unit) +
      metric("下行", down.value, down.unit) +
      "</div>";
    const targets = node.quality ? node.quality.targets.slice(0, 6) : [];
    if (targets.length) html += '<div class="orbit-card-section"><h4>各检测线路延迟</h4>' + targets.map(latencyRow).join("") + "</div>";
  }
  if (!country) html += '<p class="orbit-card-note">这台没有设置所在区域，地球上没有标出。</p>';
  const back =
    country && country.nodes.length > 1
      ? '<button type="button" class="orbit-card-link" data-orbit-action="show-country" data-code="' +
        escapeHtml(country.code) +
        '">' +
        icon("chevron-left") +
        escapeHtml(country.name) +
        "的全部 " +
        country.nodes.length +
        " 台</button>"
      : "<span></span>";
  const detail = detailLinks
    ? '<a class="orbit-card-link" href="/stats/' +
      encodeURIComponent(node.id) +
      '/" target="_blank" rel="noopener">打开详情页' +
      icon("chevron-right") +
      "</a>"
    : "";
  return html + '<div class="orbit-card-actions">' + back + detail + "</div>";
}

function countryCardHtml(country, now) {
  const { counts } = country;
  const rows = country.nodes
    .map((node) => {
      const top = node.problems[0] || node.incidents.find((i) => i.type === "offline");
      const offlineFor = top && top.type === "offline" && node.lastOnlineMs > 0 ? now - node.lastOnlineMs : 0;
      const status = top ? incidentLabel(top.type) + " " + incidentValue(top, offlineFor) : HEALTH_LABELS.ok;
      return (
        '<button type="button" class="orbit-card-row" data-orbit-action="show-node" data-node-id="' +
        escapeHtml(node.id) +
        '" data-health="' +
        node.health +
        '"><i></i><span>' +
        escapeHtml(node.name) +
        "</span><em>" +
        escapeHtml(status.trim()) +
        "</em></button>"
      );
    })
    .join("");
  return (
    CLOSE_BUTTON +
    '<p class="orbit-card-kicker"><span>这个区域的服务器</span></p><h3 class="orbit-card-name">' +
    flagImg(country) +
    "<span>" +
    escapeHtml(country.name) +
    '</span></h3><p class="orbit-card-sub">' +
    country.nodes.length +
    " 台 · " +
    counts.ok +
    " 正常" +
    (counts.warn ? " · " + counts.warn + " 有异常" : "") +
    (counts.off ? " · " + counts.off + " 离线" : "") +
    '</p><div class="orbit-card-list">' +
    rows +
    "</div>"
  );
}

/** 地球上的详情卡片（hud 里那张） */
export function createCardView(hud, { detailLinks, onClose, onShowNode, onShowCountry }) {
  const card = hud.querySelector('[data-orbit="card"]');
  card.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-orbit-action]");
    if (!btn) return;
    const action = btn.dataset.orbitAction;
    if (action === "close-card") onClose();
    else if (action === "show-node") onShowNode(btn.dataset.nodeId);
    else if (action === "show-country") onShowCountry(btn.dataset.code);
  });
  return {
    show(located) {
      hud.dataset.located = located ? "true" : "false";
      hud.dataset.state = "shown";
    },
    hide() {
      hud.dataset.state = "hidden";
    },
    isShown() {
      return hud.dataset.state === "shown";
    },
    renderNode(node, country, context, now) {
      card.dataset.online = String(node.online);
      setHtml(card, nodeCardHtml(node, country, context, now, detailLinks));
    },
    renderCountry(country, now) {
      const oldList = card.querySelector(".orbit-card-list");
      const scrollTop = oldList ? oldList.scrollTop : 0;
      card.dataset.online = "true";
      setHtml(card, countryCardHtml(country, now));
      const list = card.querySelector(".orbit-card-list");
      if (list) list.scrollTop = scrollTop;
    },
  };
}

// ---------- 右侧栏 ----------

function nodeRow(node, tone, label, value, extra, focusedId) {
  return (
    '<button type="button" class="orbit-row" data-orbit-action="show-node" data-tone="' +
    tone +
    '" data-node-id="' +
    escapeHtml(node.id) +
    '"' +
    (node.id === focusedId ? ' data-focus="true"' : "") +
    '><div class="orbit-row-main"><strong>' +
    escapeHtml(node.name) +
    "</strong><span>" +
    flagImg(node.country) +
    escapeHtml(node.country.name || "位置未知") +
    '</span></div><div class="orbit-row-side"><span>' +
    escapeHtml(label) +
    (value ? "<em>" + escapeHtml(value) + "</em>" : "") +
    "</span>" +
    (extra ? "<small>" + escapeHtml(extra) + "</small>" : "") +
    "</div></button>"
  );
}

function offlineRow(node, now, tone, focusedId) {
  const offlineFor = node.lastOnlineMs > 0 ? now - node.lastOnlineMs : 0;
  return nodeRow(node, tone, incidentLabel("offline"), incidentValue(node.incidents[0], offlineFor), "", focusedId);
}

function problemRow(node, focusedId) {
  const top = node.problems[0];
  const more = node.problems.length - 1;
  return nodeRow(node, top.tone, incidentLabel(top.type), incidentValue(top, 0), more > 0 ? "另有 " + more + " 项" : "", focusedId);
}

function changeRow(change) {
  const value = change.type === "recover" || change.type === "offline" ? "" : incidentValue(change, 0);
  return (
    '<button type="button" class="orbit-change" data-orbit-action="show-node" data-node-id="' +
    escapeHtml(change.id) +
    '"><time>' +
    clockText(change.time) +
    '</time><span class="orbit-tag" data-tone="' +
    change.tone +
    '">' +
    escapeHtml(incidentLabel(change.type)) +
    '</span><span class="orbit-change-text">' +
    escapeHtml(change.name) +
    (value ? " · " + escapeHtml(value) : "") +
    "</span></button>"
  );
}

export function createRailView(page, { onChange, onShowNode, onTogglePatrol } = {}) {
  const part = (name) => page.querySelector('[data-orbit="' + name + '"]');
  const rail = page.querySelector(".orbit-rail");
  let showLongOffline = false;
  rail.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-orbit-action]");
    if (!btn) return;
    const action = btn.dataset.orbitAction;
    if (action === "toggle-offline") {
      showLongOffline = !showLongOffline;
      if (typeof onChange === "function") onChange();
    } else if (action === "show-node" && typeof onShowNode === "function") {
      onShowNode(btn.dataset.nodeId);
    } else if (action === "toggle-patrol" && typeof onTogglePatrol === "function") {
      onTogglePatrol();
    }
  });
  return {
    tick(now) {
      part("clock").textContent = clockText(now);
      part("date").textContent = dateText(now);
    },
    render(model, changes, now, opts = {}) {
      const focusedId = opts.focusedId || null;
      const liveCount = model.offlineRecent.length + model.live.length;
      part("live-count").textContent = String(liveCount);
      const lost = opts.staleSince
        ? '<p class="orbit-empty"><span class="orbit-tag" data-tone="danger">连接断开</span> 画面停在 ' +
          clockText(opts.staleSince) +
          "，正在重连</p>"
        : "";
      setHtml(
        part("live-list"),
        lost +
          (liveCount
            ? model.offlineRecent.map((n) => offlineRow(n, now, "danger", focusedId)).join("") +
              model.live.map((n) => problemRow(n, focusedId)).join("")
            : lost
              ? ""
              : '<p class="orbit-empty"><b>一切正常</b>，没有正在发生的异常</p>'),
      );
      const longOffline = model.offlineLong;
      setHtml(
        part("offline-fold"),
        longOffline.length
          ? '<button type="button" class="orbit-fold" data-orbit-action="toggle-offline" aria-expanded="' +
              showLongOffline +
              '"><span>长期离线<b>' +
              longOffline.length +
              "</b>台（超过 7 天或从未上线）</span><i>" +
              (showLongOffline ? "收起" : "展开") +
              "</i></button>" +
              (showLongOffline ? longOffline.map((n) => offlineRow(n, now, "off", focusedId)).join("") : "")
          : "",
      );
      setHtml(
        part("change-list"),
        changes.length ? changes.slice(0, 4).map(changeRow).join("") : '<p class="orbit-empty">打开页面后还没有新的变化</p>',
      );
      const patrol = part("patrol");
      if (patrol) {
        const count = opts.patrolCount || 0;
        patrol.disabled = !opts.patrolling && count === 0;
        patrol.textContent = opts.patrolling ? "停止查看" : count ? "依次查看这 " + count + " 台" : "当前没有需要查看的异常";
      }
    },
  };
}

// ---------- 左侧概况和流量 ----------

const SPARK_WIDTH = 300;
const SPARK_HEIGHT = 46;

function sparkPoints(samples, key, max) {
  if (samples.length < 2) return "";
  return samples
    .map((s, i) => {
      const x = (i / (samples.length - 1)) * SPARK_WIDTH;
      const y = SPARK_HEIGHT - 2 - (s[key] / max) * (SPARK_HEIGHT - 4);
      return x.toFixed(1) + "," + y.toFixed(1);
    })
    .join(" ");
}

export function createSummaryView(page) {
  const part = (name) => page.querySelector('[data-orbit="' + name + '"]');
  const counts = { ok: part("count-ok"), warn: part("count-warn"), off: part("count-off") };
  return {
    render(model, samples) {
      Object.keys(counts).forEach((key) => {
        const el = counts[key];
        if (!el) return;
        el.textContent = String(model.counts[key]);
        if (key !== "ok") el.parentElement.classList.toggle("is-zero", model.counts[key] === 0);
      });
      const up = speedParts(model.traffic.up);
      const down = speedParts(model.traffic.down);
      part("up-value").textContent = up.value;
      part("up-unit").textContent = up.unit;
      part("down-value").textContent = down.value;
      part("down-unit").textContent = down.unit;
      part("traffic-total").textContent = "累计 上行 " + bytesText(model.traffic.totalUp) + " · 下行 " + bytesText(model.traffic.totalDown);
      const max = Math.max(1, ...samples.map((s) => Math.max(s.up, s.down)));
      part("spark-up").setAttribute("points", sparkPoints(samples, "up", max));
      part("spark-down").setAttribute("points", sparkPoints(samples, "down", max));
    },
  };
}
