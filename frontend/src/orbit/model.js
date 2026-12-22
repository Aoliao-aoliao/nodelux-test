// Orbit 大屏的数据整理：把节点状态算成「正常 / 有异常 / 离线」，按国家分组，记录最近变化。

/** 把值转成数字，空值和非数字返回 null */
export function toNumber(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ---------- 最近变化 ----------

const CHANGE_LOG_DEFAULTS = Object.freeze({ cooldownMs: 600000, maxEntries: 30 });

/** 对比前后两次的异常，记下新出现的异常和恢复上线（同一件事 10 分钟内只记一次） */
export function createChangeLog(opts = {}) {
  const cooldownMs = Number.isFinite(opts.cooldownMs) ? opts.cooldownMs : CHANGE_LOG_DEFAULTS.cooldownMs;
  const maxEntries = Number.isFinite(opts.maxEntries) ? opts.maxEntries : CHANGE_LOG_DEFAULTS.maxEntries;
  const lastLogged = new Map();
  let previous = null;
  let entries = [];

  function allow(key, now) {
    const at = lastLogged.get(key);
    if (at !== undefined && now - at < cooldownMs) return false;
    lastLogged.set(key, now);
    return true;
  }

  return {
    update(nodes, now) {
      const current = new Map();
      const added = [];
      (Array.isArray(nodes) ? nodes : []).forEach((node) => {
        const incidents = new Map((node.incidents || []).map((i) => [i.type, i]));
        current.set(node.id, incidents);
        const before = previous && previous.get(node.id);
        if (!before) return;
        incidents.forEach((incident, type) => {
          if (before.has(type) || !allow(node.id + "|" + type, now)) return;
          added.push({ time: now, id: node.id, name: node.name, type, tone: incident.tone, value: incident.value });
        });
        if (before.has("offline") && !incidents.has("offline") && allow(node.id + "|recover", now)) {
          added.push({ time: now, id: node.id, name: node.name, type: "recover", tone: "ok", value: null });
        }
      });
      previous = current;
      if (added.length) entries = added.concat(entries).slice(0, maxEntries);
      return added;
    },
    list() {
      return entries.slice();
    },
  };
}

// ---------- 按国家分组 ----------

const HEALTH_ORDER = { warn: 0, off: 1, ok: 2 };

/** 节点按国家分组（没有坐标的国家不上地球），组内异常的排前面 */
export function groupByCountry(nodes, coordinatesOf) {
  const groups = new Map();
  (Array.isArray(nodes) ? nodes : []).forEach((node) => {
    const code = node.country && node.country.code;
    if (!code) return;
    let group = groups.get(code);
    if (!group) {
      const pos = typeof coordinatesOf === "function" ? coordinatesOf(code) : null;
      if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return;
      group = {
        code,
        name: node.country.name || code,
        flag: node.country.flag || "",
        lat: pos.lat,
        lng: pos.lng,
        nodes: [],
        counts: { ok: 0, warn: 0, off: 0 },
      };
      groups.set(code, group);
    }
    group.nodes.push(node);
    group.counts[node.health] += 1;
  });
  groups.forEach((group) => {
    group.nodes.sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health] || a.name.localeCompare(b.name));
  });
  return Array.from(groups.values());
}

/** 一组节点的整体状态：有异常就算异常；全部离线才算离线 */
export function groupHealth(counts) {
  if (counts.warn > 0) return "warn";
  if (counts.off > 0 && counts.ok === 0) return "off";
  return "ok";
}

// ---------- 异常判断 ----------

const THRESHOLDS = Object.freeze({
  memPct: 80,
  diskPct: 78,
  cpuPct: 80,
  latencyMs: 300,
  packetLossPct: 5,
  surgeBytesPerSec: 8388608,
});

const INCIDENT_TONES = Object.freeze({
  offline: "danger",
  loss: "danger",
  nodata: "warn",
  mem: "warn",
  disk: "warn",
  cpu: "warn",
  latency: "warn",
  surge: "info",
});

function onlineState(node) {
  const stat = node && node.stat;
  if (stat === 0 || stat === false || stat === -1 || stat === null || stat === undefined) return "offline";
  if (!stat || typeof stat !== "object") return "unknown";
  return stat.offline === true ? "offline" : "online";
}

function totalSpeed(stat) {
  const delta = stat && stat.net && stat.net.delta;
  const down = toNumber(delta && delta.in);
  const up = toNumber(delta && delta.out);
  return down === null || up === null ? null : down + up;
}

function diskPercent(stat) {
  const disk = stat && stat.diskSummary;
  if (!disk) return null;
  const pct = toNumber(disk.usedPercent);
  if (pct !== null) return pct;
  const total = toNumber(disk.total);
  const used = toNumber(disk.used);
  return total === null || total <= 0 || used === null ? null : (used / total) * 100;
}

function lastOnlineMs(node) {
  const t = toNumber(node && node.last_online);
  if (!t || t <= 0) return 0;
  return t < 1e12 ? t * 1000 : t;
}

/** 一台服务器当前的异常列表（按严重程度从高到低） */
function detectIncidents(node, quality) {
  const state = onlineState(node);
  if (state === "offline") return [{ type: "offline", tone: INCIDENT_TONES.offline, value: null, severity: 100 }];
  if (state === "unknown") return [{ type: "nodata", tone: INCIDENT_TONES.nodata, value: null, severity: 70 }];
  const stat = node.stat;
  const t = THRESHOLDS;
  const list = [];
  const cpuRaw = toNumber(stat.cpu && stat.cpu.multi);
  const cpu = cpuRaw === null ? null : cpuRaw * 100;
  const mem = toNumber(stat.mem && stat.mem.virtual && stat.mem.virtual.usedPercent);
  const disk = diskPercent(stat);
  const speed = totalSpeed(stat);
  const latency = quality ? toNumber(quality.latency) : null;
  const loss = quality ? toNumber(quality.packetLoss) : null;
  if (mem !== null && mem >= t.memPct) list.push({ type: "mem", tone: INCIDENT_TONES.mem, value: mem, severity: 60 + mem / 10 });
  if (disk !== null && disk >= t.diskPct) list.push({ type: "disk", tone: INCIDENT_TONES.disk, value: disk, severity: 58 + disk / 10 });
  if (cpu !== null && cpu >= t.cpuPct) list.push({ type: "cpu", tone: INCIDENT_TONES.cpu, value: cpu, severity: 55 + cpu / 10 });
  if (latency !== null && latency >= t.latencyMs) {
    list.push({ type: "latency", tone: INCIDENT_TONES.latency, value: latency, severity: 52 + latency / 100 });
  }
  if (loss !== null && loss >= t.packetLossPct) list.push({ type: "loss", tone: INCIDENT_TONES.loss, value: loss, severity: 56 + loss });
  if (speed !== null && speed >= t.surgeBytesPerSec) {
    list.push({ type: "surge", tone: INCIDENT_TONES.surge, value: speed, severity: 50 + speed / 1024 / 1024 });
  }
  if (cpu === null || mem === null || speed === null) list.push({ type: "nodata", tone: INCIDENT_TONES.nodata, value: null, severity: 42 });
  return list.sort((a, b) => b.severity - a.severity);
}

/** 带宽突增只是提示，不算问题 */
export function isProblem(incident) {
  return !!incident && incident.tone !== "info";
}

function healthOf(incidents) {
  const list = Array.isArray(incidents) ? incidents : [];
  if (list.some((i) => i.type === "offline")) return "off";
  return list.some(isProblem) ? "warn" : "ok";
}

// ---------- 网络质量 ----------

const FRESH_STATES = new Set(["fresh", "partial"]);

/** 网络质量摘要接口的结果 → 每台服务器的延迟、丢包和各线路延迟（过期的不要） */
export function parseQuality(data, now) {
  const out = {};
  Object.keys(data || {}).forEach((sid) => {
    const item = data[sid] || {};
    const freshness = item.freshness || {};
    const age = toNumber(freshness.ageSec);
    const staleAfter = toNumber(freshness.staleAfterSec);
    if (!FRESH_STATES.has(freshness.state) || age === null || staleAfter === null || age < 0 || age > staleAfter) return;
    const current = item.current || {};
    const latency = toNumber(current.latencyMs);
    const packetLoss = toNumber(current.packetLossPct);
    if (latency === null && packetLoss === null) return;
    out[sid] = {
      latency,
      packetLoss,
      expiresAtMs: now + (staleAfter - age) * 1000,
      targets: (Array.isArray(item.targetStatuses) ? item.targetStatuses : []).map((t) => ({
        name: String(t && t.targetName ? t.targetName : ""),
        latency: t && FRESH_STATES.has(t.state) ? toNumber(t.latencyMs) : null,
      })),
    };
  });
  return out;
}

function qualityFor(qualityMap, sid, now) {
  const q = qualityMap && qualityMap[sid];
  return q && now <= q.expiresAtMs ? q : null;
}

// ---------- 整体模型 ----------

const RECENT_OFFLINE_MS = 7 * 24 * 3600 * 1000;

function countryOf(node, countryName, flagUrl) {
  const loc = (node && node.data && node.data.location) || {};
  const code = String(loc.code || (loc.country && loc.country.code) || "").toUpperCase();
  const name = code && typeof countryName === "function" ? String(countryName(code) || "") : "";
  return {
    code,
    name: (name && name !== code ? name : "") || String(loc.name_zh || loc.country_name || "") || code,
    flag: code && typeof flagUrl === "function" ? String(flagUrl(code) || "") : "",
  };
}

function nodeModel(sid, node, quality, helpers) {
  const incidents = detectIncidents(node, quality);
  const online = onlineState(node) === "online";
  const stat = node && node.stat && typeof node.stat === "object" ? node.stat : null;
  const net = (stat && stat.net) || {};
  const cpu = toNumber(stat && stat.cpu && stat.cpu.multi);
  return {
    id: sid,
    name: String((node && node.name) || sid),
    online,
    health: healthOf(incidents),
    incidents,
    problems: incidents.filter(isProblem),
    country: countryOf(node, helpers.countryName, helpers.flagUrl),
    lastOnlineMs: lastOnlineMs(node),
    speedUp: online ? toNumber(net.delta && net.delta.out) : null,
    speedDown: online ? toNumber(net.delta && net.delta.in) : null,
    totalUp: toNumber(net.total && net.total.out),
    totalDown: toNumber(net.total && net.total.in),
    cpuPct: online && cpu !== null ? cpu * 100 : null,
    memPct: online ? toNumber(stat.mem && stat.mem.virtual && stat.mem.virtual.usedPercent) : null,
    quality: quality || null,
  };
}

/** 全部节点 → 大屏要显示的数据：计数、流量合计、正在异常的、离线的 */
export function buildModel(stats, qualityMap, now, helpers = {}) {
  const nodes = Object.keys(stats || {}).map((sid) => nodeModel(sid, stats[sid], qualityFor(qualityMap, sid, now), helpers));
  const counts = { ok: 0, warn: 0, off: 0 };
  const traffic = { up: 0, down: 0, totalUp: 0, totalDown: 0 };
  const live = [];
  const offline = [];
  nodes.forEach((n) => {
    counts[n.health] += 1;
    traffic.up += n.speedUp || 0;
    traffic.down += n.speedDown || 0;
    traffic.totalUp += n.totalUp || 0;
    traffic.totalDown += n.totalDown || 0;
    if (n.health === "warn") live.push(n);
    else if (n.health === "off") offline.push(n);
  });
  live.sort((a, b) => b.problems[0].severity - a.problems[0].severity);
  offline.sort((a, b) => b.lastOnlineMs - a.lastOnlineMs);
  const recent = (n) => n.lastOnlineMs > 0 && now - n.lastOnlineMs < RECENT_OFFLINE_MS;
  return {
    nodes,
    byId: new Map(nodes.map((n) => [n.id, n])),
    counts,
    traffic,
    live,
    offlineRecent: offline.filter(recent),
    offlineLong: offline.filter((n) => !recent(n)),
  };
}
