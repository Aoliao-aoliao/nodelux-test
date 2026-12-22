import { countryName } from "./country-names";
import {
  nodeStat,
  nonNegative,
  normalizeCycle,
  platformLabel,
  osIconKey,
  nodeRegion,
  nodeNumbers,
  usagePercent,
  primaryTemperature,
  trafficReading,
  readState,
  thresholdLevel,
  USAGE_THRESHOLDS,
} from "./node-numbers";
import { expiryState, offlineDuration } from "./format";
const severityModule = {
  exports: {},
};
((t, e) => {
  const r = e();
  t.NetworkQualitySeverity = r;
  if (typeof severityModule !== "undefined" && severityModule.exports) {
    severityModule.exports = r;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined, () => {
  const LEVELS = Object.freeze({
    NO_DATA: "no-data",
    GOOD: "good",
    WARNING: "warning",
    CRITICAL: "critical",
  });
  const THRESHOLDS = Object.freeze({
    latencyMs: Object.freeze({
      warning: 200,
      critical: 400,
    }),
    packetLossPct: Object.freeze({
      warning: 3,
      critical: 10,
    }),
  });
  const SPIKE_RULE_1 = Object.freeze({
    ratio: 2,
    minMs: 30,
  });
  const n = Object.freeze({
    [LEVELS.NO_DATA]: -1,
    [LEVELS.GOOD]: 0,
    [LEVELS.WARNING]: 1,
    [LEVELS.CRITICAL]: 2,
  });
  const LEVEL_TOKENS = Object.freeze({
    [LEVELS.NO_DATA]: "--color-network-quality-no-data",
    [LEVELS.GOOD]: "--color-network-quality-good",
    [LEVELS.WARNING]: "--color-network-quality-warning",
    [LEVELS.CRITICAL]: "--color-network-quality-critical",
  });
  function normalizeMeasurement_1(u) {
    if (u == null || u === "") {
      return null;
    }
    const o = Number(u);
    if (!Number.isFinite(o) || o < 0) {
      return null;
    }
    return o;
  }
  function m(u, o) {
    const y = normalizeMeasurement_1(u);
    if (y === null) {
      return LEVELS.NO_DATA;
    }
    if (y < o.warning) {
      return LEVELS.GOOD;
    }
    if (y < o.critical) {
      return LEVELS.WARNING;
    }
    return LEVELS.CRITICAL;
  }
  function classifyLatency_1(u) {
    return m(u, THRESHOLDS.latencyMs);
  }
  function classifyPacketLoss_1(u) {
    return m(u, THRESHOLDS.packetLossPct);
  }
  function getWorstLevel_1(u) {
    const o = Array.isArray(u) ? u : Array.from(arguments);
    let t_NO_DATA = LEVELS.NO_DATA;
    for (let S = 0; S < o.length; S += 1) {
      const N = o[S];
      if (Object.prototype.hasOwnProperty.call(n, N) && n[N] > n[t_NO_DATA]) {
        t_NO_DATA = N;
      }
    }
    return t_NO_DATA;
  }
  function classifyCombined(u, o) {
    return getWorstLevel_1([classifyLatency_1(u), classifyPacketLoss_1(o)]);
  }
  const LATENCY_GOOD_TIERS_MS = Object.freeze([60, 120]);
  function latencyTier_1(u) {
    const o = normalizeMeasurement_1(u);
    if (o === null) {
      return -1;
    }
    if (o < LATENCY_GOOD_TIERS_MS[0]) {
      return 0;
    }
    if (o < LATENCY_GOOD_TIERS_MS[1]) {
      return 1;
    }
    if (o < THRESHOLDS.latencyMs.warning) {
      return 2;
    }
    if (o < THRESHOLDS.latencyMs.critical) {
      return 3;
    }
    return 4;
  }
  function packetLossTier_1(u) {
    const o = normalizeMeasurement_1(u);
    if (o === null) {
      return -1;
    }
    if (o >= THRESHOLDS.packetLossPct.critical) {
      return 4;
    }
    if (o >= THRESHOLDS.packetLossPct.warning) {
      return 3;
    }
    return 0;
  }
  function getToken(u) {
    return LEVEL_TOKENS[u] || LEVEL_TOKENS[LEVELS.NO_DATA];
  }
  return Object.freeze({
    LEVELS,
    THRESHOLDS,
    SPIKE_RULE: SPIKE_RULE_1,
    LEVEL_TOKENS,
    normalizeMeasurement: normalizeMeasurement_1,
    classifyLatency: classifyLatency_1,
    classifyPacketLoss: classifyPacketLoss_1,
    classifyCombined,
    getWorstLevel: getWorstLevel_1,
    getToken,
    LATENCY_GOOD_TIERS_MS,
    latencyTier: latencyTier_1,
    packetLossTier: packetLossTier_1,
  });
});
const D_exports = severityModule.exports;
const Severity = D_exports;
const QUALITY_THRESHOLDS = {
  latency: Severity.THRESHOLDS.latencyMs,
  loss: Severity.THRESHOLDS.packetLossPct,
};
const {
  normalizeMeasurement,
  classifyLatency,
  classifyPacketLoss,
  latencyTier,
  packetLossTier,
} = Severity;
const { getWorstLevel, SPIKE_RULE } = Severity;
function tagIconName(t) {
  if (typeof t !== "string") {
    return "tag";
  }
  const e = t.trim().toLowerCase();
  return (e && e.replace(/^ti\s*-/, "").replace(/_/g, "-")) || "tag";
}
function tagColor(t) {
  const e = typeof t === "string" ? t.trim() : "";
  if (/^#[0-9A-Fa-f]{6}$/.test(e)) {
    return e;
  }
  return "#6b7280";
}
function safeLink(t) {
  if (typeof t !== "string") {
    return null;
  }
  const href = t.trim();
  if (!href) {
    return null;
  }
  if (href.startsWith("/")) {
    if (href.includes("//") || href.includes("\\") || href.includes(":")) {
      return null;
    }
    if (/^\/go\/[^/?#\s]+$/.test(href)) {
      return {
        href,
        external: false,
      };
    }
    return null;
  }
  try {
    const r = new URL(href);
    if (
      (r.protocol !== "http:" && r.protocol !== "https:") ||
      r.username ||
      r.password
    ) {
      return null;
    }
    return {
      href: r.href,
      external: true,
    };
  } catch {
    return null;
  }
}
function tagInput(t) {
  if (typeof t === "string") {
    return {
      name: t,
    };
  }
  return t;
}
function tagView(t, e) {
  const r = tagInput(t);
  const n = safeLink(r.href);
  return {
    name: r.name != null ? String(r.name) : "",
    color: tagColor(r.color),
    icon: tagIconName(r.icon),
    href: n?.href ?? null,
    newWindow: !!(n && (n.external || n.href.startsWith("/go/"))),
    kind: e !== undefined && r.href === e ? "purchase" : "normal",
  };
}
function tagViews(t, e, r) {
  return (Array.isArray(t) ? t : [])
    .map((n) => tagView(n, `/go/${encodeURIComponent(r)}`))
    .filter((n) => e || n.kind === "purchase");
}
const ISO3_TO_ISO2 = {
  UK: "GB",
  UAE: "AE",
  GBR: "GB",
  ARE: "AE",
  EL: "GR",
  FX: "FR",
  KO: "XK",
  FIN: "FI",
  HKG: "HK",
  TWN: "TW",
  SGP: "SG",
  FRA: "FR",
  CHN: "CN",
  USA: "US",
  DEU: "DE",
  JPN: "JP",
  KOR: "KR",
  IND: "IN",
  AUS: "AU",
  CAN: "CA",
  BRA: "BR",
  RUS: "RU",
  ITA: "IT",
  ESP: "ES",
  NLD: "NL",
  CHE: "CH",
  SWE: "SE",
  NOR: "NO",
  ISL: "IS",
  DNK: "DK",
  POL: "PL",
  BEL: "BE",
  AUT: "AT",
  PRT: "PT",
  GRC: "GR",
  TUR: "TR",
  SAU: "SA",
  ISR: "IL",
  THA: "TH",
  VNM: "VN",
  MYS: "MY",
  IDN: "ID",
  PHL: "PH",
  MEX: "MX",
  ARG: "AR",
  CHL: "CL",
  COL: "CO",
  PER: "PE",
  VEN: "VE",
  ZAF: "ZA",
  EGY: "EG",
  NGA: "NG",
  KEN: "KE",
  MAR: "MA",
  NZL: "NZ",
  IRL: "IE",
  UKR: "UA",
  CZE: "CZ",
  ROU: "RO",
  HRV: "HR",
  SRB: "RS",
  SVK: "SK",
  SVN: "SI",
  BGR: "BG",
  LTU: "LT",
  LVA: "LV",
  EST: "EE",
  HUN: "HU",
  LUX: "LU",
  MLT: "MT",
  CYP: "CY",
  BIH: "BA",
  MNE: "ME",
  MKD: "MK",
  ALB: "AL",
  BLR: "BY",
  MDA: "MD",
  ARM: "AM",
  AZE: "AZ",
  GEO: "GE",
  KAZ: "KZ",
  UZB: "UZ",
  PAK: "PK",
  BGD: "BD",
  MMR: "MM",
  LKA: "LK",
  KHM: "KH",
  LAO: "LA",
  NPL: "NP",
  MNG: "MN",
  QAT: "QA",
  KWT: "KW",
  JOR: "JO",
  IRQ: "IQ",
  IRN: "IR",
  LBN: "LB",
  SYR: "SY",
  AFG: "AF",
  DZA: "DZ",
  TUN: "TN",
  ETH: "ET",
  SDN: "SD",
  SSD: "SS",
  COD: "CD",
  AGO: "AO",
  MOZ: "MZ",
  MDG: "MG",
  ZMB: "ZM",
  ZWE: "ZW",
  BOL: "BO",
  URY: "UY",
  PRY: "PY",
  ECU: "EC",
  DOM: "DO",
  GTM: "GT",
  HND: "HN",
  SLV: "SV",
  CRI: "CR",
  PAN: "PA",
  CUB: "CU",
  JAM: "JM",
  TTO: "TT",
  FJI: "FJ",
  PNG: "PG",
};
function normalizeRegion(t) {
  const e = t == null ? "" : String(t).trim().toUpperCase();
  if (!e || e === "ALL") {
    return "";
  }
  return ISO3_TO_ISO2[e] || e;
}
function regionName(t) {
  if (t === "LO") {
    return "本地网络";
  }
  if (t === "OT") {
    return "其他地区";
  }
  const e = countryName(t);
  if (e === t) {
    return `未知(${t})`;
  }
  return e;
}
const SHORT_REGION_NAMES = {
  LO: "本地",
  OT: "其他",
  MY: "马来",
  ID: "印尼",
  AU: "澳洲",
  SA: "沙特",
  AQ: "南极",
  BD: "孟加拉",
};
function regionShortName(t) {
  const e = String(t ?? "")
    .trim()
    .toUpperCase();
  if (SHORT_REGION_NAMES[e]) {
    return SHORT_REGION_NAMES[e];
  }
  return countryName(e);
}
function purchaseInfo(t) {
  const e = t.aff && typeof t.aff === "object" ? t.aff : null;
  const r = safeLink(e?.goPath);
  if (!e || !r || r.external) {
    return null;
  }
  const n = nodeStat(t);
  const s = e.price == null || e.price === "" ? null : Number(e.price);
  const l = nodeSpecs(t, n);
  return {
    href: r.href,
    merchantName: e.merchantName || null,
    price: s !== null && Number.isFinite(s) ? s : null,
    currency: e.currency || null,
    cycle: normalizeCycle(e.cycle),
    periodDays: e.periodDays ?? null,
    referencePrices: Array.isArray(e.referencePrices) ? e.referencePrices : [],
    specs: {
      cores: l.cores || null,
      memory: nonNegative(l.memory),
      disk: nonNegative(l.disk),
      trafficLimit: nonNegative(l.trafficLimit),
      trafficUnlimited: t.traffic_stats?.unlimited ?? null,
    },
    stableFor: n && n.offline !== true ? nonNegative(n.host?.uptime) : null,
  };
}
function nodeSpecs(t, e) {
  const cores =
    e?.cpu?.cores_logical ||
    (Array.isArray(e?.cpu?.single) ? e.cpu.single.length : 0);
  const n = e?.host?.uptime || 0;
  return {
    cores,
    memory: e?.mem?.virtual?.total,
    disk: e?.diskSummary?.total,
    trafficLimit: t.traffic_limit,
    days: Math.floor(n / 86400),
    hours: Math.floor(n / 3600),
  };
}
function usageSeverity(t, e) {
  const r = thresholdLevel(t, e);
  if (t === null) {
    return "unknown";
  }
  if (r === "danger") {
    return "critical";
  }
  if (r === "warn") {
    return "warn";
  }
  return "ok";
}
function regionView(t, e) {
  const r = normalizeRegion(t);
  const n =
    r === "LO"
      ? "local"
      : r === "OT"
        ? "other"
        : !r || r === "UNKNOWN" || r === "--"
          ? "unknown"
          : "country";
  return {
    kind: n,
    code: n === "unknown" ? null : r,
    name: n === "unknown" ? null : regionName(r),
    flagUrl: n === "country" ? e.flag(r) : null,
    icon:
      n === "local"
        ? "home"
        : n === "other"
          ? "world"
          : n === "unknown"
            ? "help"
            : null,
  };
}
function health(level, reasons) {
  reasons.forEach(Object.freeze);
  Object.freeze(reasons);
  return Object.freeze({
    level,
    reasons,
  });
}
const HEALTH_OK = health("ok", []);
const HEALTH_OFFLINE = health("offline", [
  {
    kind: "offline",
    level: "offline",
    targetId: null,
    value: null,
  },
]);
const HEALTH_UNMEASURED = health("warn", [
  {
    kind: "measurement-unavailable",
    level: "warn",
    targetId: null,
    value: null,
  },
]);
const EMPTY_SENSORS = Object.freeze({
  readState: readState("no_data"),
  temperature: null,
  fan: null,
});
function nodeHealth(online, e) {
  if (!online) {
    return HEALTH_OFFLINE;
  }
  let r;
  let n;
  let s = false;
  for (const l of e) {
    if (!s) {
      s = l.severity !== "unknown";
    }
    if (l.severity === "critical" || l.severity === "warn") {
      const m = {
        kind: l.kind,
        level: l.severity,
        targetId: null,
        value: l.value,
      };
      if (l.severity === "critical") {
        (r ??= []).push(m);
      } else {
        (n ??= []).push(m);
      }
    }
  }
  if (!r && !n) {
    if (s) {
      return HEALTH_OK;
    }
    return HEALTH_UNMEASURED;
  }
  return {
    level: r ? "critical" : "warn",
    reasons: r && n ? r.concat(n) : (r ?? n),
  };
}
function buildNodeView(sid, e, r, n = {}) {
  const s = nodeStat(e);
  const l = n.os ? "" : platformLabel(s);
  const m = osIconKey(l);
  const region = n.region ?? regionView(nodeRegion(e), r.assets);
  const os = n.os ?? {
    platform: s?.host?.platform ?? null,
    version: s?.host?.platformVersion ?? null,
    iconUrl: m ? r.assets.os(m) : null,
  };
  const a = nodeNumbers(e, r.nowSec);
  const A = usageSeverity(a.cpu, USAGE_THRESHOLDS.cpuMem);
  const i = usageSeverity(a.mem, USAGE_THRESHOLDS.cpuMem);
  const p = usageSeverity(a.diskPct, USAGE_THRESHOLDS.disk);
  const memory =
    n.memory !== undefined
      ? n.memory
      : s?.mem?.virtual
        ? {
            used: a.memUsed,
            total: a.memTotal,
            usage: a.mem,
            available: a.memAvailable,
            free: nonNegative(s.mem.virtual.free),
            severity: i,
          }
        : null;
  const swap =
    n.swap !== undefined
      ? n.swap
      : a.hasSwap
        ? {
            used: a.swapUsed,
            total: a.swapTotal,
            usage: usagePercent(s?.mem?.swap),
            available: nonNegative(s?.mem?.swap?.available),
            free: nonNegative(s?.mem?.swap?.free),
            severity: "unknown",
          }
        : null;
  const disk =
    n.disk !== undefined
      ? n.disk
      : a.disk
        ? {
            used: a.disk.used,
            total: a.disk.total,
            usage: s?.diskSummary?.usedPercent ?? usagePercent(s?.diskSummary),
            available: a.disk.free,
            free: a.disk.free,
            severity: usageSeverity(
              s?.diskSummary?.usedPercent ?? usagePercent(s?.diskSummary),
              USAGE_THRESHOLDS.disk,
            ),
          }
        : null;
  const o = primaryTemperature(s?.diagnostics?.temperature_sensors);
  const y = s?.diagnostics?.fan_sensors;
  const S =
    y?.state === "supported"
      ? y.items?.find((c) => typeof c.rpm === "number" && c.rpm > 0)
      : null;
  const N = s?.diagnostics?.load_status?.cpu;
  const W =
    N?.state === "supported" && typeof N.detail === "string"
      ? N.detail
          .match(/Load\s*Avg[:\s]*([0-9.,\s]+)/i)?.[1]
          ?.trim()
          .split(/[,\s]+/)
          .map(Number)
      : null;
  const w = s?.load ?? W;
  const x = n.groups ? null : new Map(r.groups.map((c) => [c.id, c]));
  const K = n.groups ?? [
    ...r.groups.filter((c) => a.groupIds.includes(c.id)),
    ...a.groupIds
      .filter((c) => !x.has(c))
      .map((id) => ({
        id,
        name: id === "default" ? "默认分组" : (e.group_name ?? ""),
      })),
  ];
  const B = e.group_id ? String(e.group_id) : a.groupIds[0];
  const groups = n.groups ?? [
    ...K.filter((c) => c.id === B),
    ...K.filter((c) => c.id !== B),
  ];
  const r_network = r.network;
  const R = n.healthInputs ?? [];
  let E = 0;
  const k = (c, b, V) => {
    if (r.enabled?.[c] !== false) {
      const C =
        R[E] ??
        (R[E] = {
          kind: c,
          value: b,
          severity: V,
        });
      C.kind = c;
      C.value = b;
      C.severity = V;
      E++;
    }
  };
  k("cpu", a.cpu, A);
  k("memory", a.mem, i);
  k("disk", a.diskPct, p);
  k(
    "latency",
    r_network?.latencyMs ?? null,
    r_network?.latencySeverity ?? "unknown",
  );
  k("loss", r_network?.lossPct ?? null, r_network?.lossSeverity ?? "unknown");
  R.length = E;
  const health = nodeHealth(a.online, R);
  const v = String(e.protocolBadge || "")
    .trim()
    .toLowerCase();
  return {
    sid,
    name: String(e.name || ""),
    detailAvailability: r.detailAvailability,
    groups,
    region,
    online: a.online,
    lastOnlineAt: nonNegative(e.last_online),
    offlineFor: offlineDuration(e.last_online, a.online, r.nowSec),
    health,
    os,
    protocol: v === "ipv4" || v === "ipv6" || v === "dual" ? v : null,
    cpu: {
      usage: a.cpu,
      cores: a.cores,
      logicalCores:
        s?.cpu?.cores_logical ||
        (Array.isArray(s?.cpu?.single) ? s.cpu.single.length : null),
      model: s?.cpu?.model?.trim() || null,
      perCore: Array.isArray(s?.cpu?.single)
        ? s.cpu.single.map((c) => {
            if (nonNegative(c) === null) {
              return null;
            }
            return c * 100;
          })
        : null,
      severity: A,
    },
    memory,
    swap,
    swapState: a.hasSwap
      ? "available"
      : a.swapTotal === 0
        ? "disabled"
        : "unknown",
    disk,
    fullestDisk: s?.fullestDisk
      ? {
          mount: s.fullestDisk.mount,
          percent: s.fullestDisk.percent,
          used: nonNegative(s.fullestDisk.used),
          total: nonNegative(s.fullestDisk.total),
        }
      : null,
    load:
      w && w.length >= 3 && w.slice(0, 3).every(Number.isFinite)
        ? [w[0], w[1], w[2]]
        : null,
    loadState: readState(
      w ? "ok" : N?.state === "unsupported" ? "unsupported" : "no_data",
    ),
    diagnostics:
      !o && !S
        ? EMPTY_SENSORS
        : {
            readState: readState(o || S ? "ok" : "no_data"),
            temperature: o
              ? {
                  valueC: o.t,
                  kind: o.kind === "gpu" ? "other" : "cpu",
                  name: o.name,
                }
              : null,
            fan: S?.rpm
              ? {
                  rpm: S.rpm,
                }
              : null,
          },
    net: n.net ?? {
      inSpeed: a.netIn,
      outSpeed: a.netOut,
      inTotal: a.totalIn,
      outTotal: a.totalOut,
    },
    uptime: nonNegative(s?.host?.uptime),
    traffic: n.traffic ?? trafficReading(e.traffic_stats),
    expiry: expiryState(e.expire_time, e.days_until_expiry, r.nowSec),
    tags: n.tags ?? tagViews(e.data?.tags, r.showRegularTags !== false, sid),
    purchase: purchaseInfo(e),
  };
}
function createNodeViewCache() {
  const map = new Map();
  const healthInputs = [];
  let r;
  let n = "";
  let s = 0;
  return {
    project(l, m, d) {
      const f = nodeStat(m);
      if (r !== d.groups) {
        r = d.groups;
        const O = JSON.stringify(r);
        if (O !== n) {
          n = O;
          s++;
        }
      }
      const metadata = JSON.stringify([
        s,
        d.showRegularTags,
        m.group_id,
        m.group_ids,
        m.group_name,
        m.data,
        f?.host?.platform,
        f?.host?.platformVersion,
      ]);
      const traffic = JSON.stringify(m.traffic_stats) ?? "";
      const i = map.get(l);
      const p = {
        healthInputs,
      };
      if (i?.metadata === metadata && i.assets === d.assets) {
        p.groups = i.view.groups;
        p.region = i.view.region;
        p.os = i.view.os;
        p.tags = i.view.tags;
      }
      if (i?.traffic === traffic) {
        p.traffic = i.view.traffic;
      }
      if (i) {
        if (
          sameUsage(i.memory?.virtual, f?.mem?.virtual) &&
          sameUsage(i.memory?.swap, f?.mem?.swap)
        ) {
          p.memory = i.view.memory;
          p.swap = i.view.swap;
        }
        if (sameUsage(i.disk, f?.diskSummary)) {
          p.disk = i.view.disk;
        }
        if (
          i.net?.delta?.in === f?.net?.delta?.in &&
          i.net?.delta?.out === f?.net?.delta?.out &&
          i.net?.total?.in === f?.net?.total?.in &&
          i.net?.total?.out === f?.net?.total?.out
        ) {
          p.net = i.view.net;
        }
      }
      const view = buildNodeView(l, m, d, p);
      if (i) {
        i.metadata = metadata;
        i.traffic = traffic;
        i.assets = d.assets;
        i.view = view;
        i.memory = f?.mem;
        i.disk = f?.diskSummary;
        i.net = f?.net;
      } else {
        map.set(l, {
          metadata,
          traffic,
          assets: d.assets,
          view,
          memory: f?.mem,
          disk: f?.diskSummary,
          net: f?.net,
        });
      }
      return view;
    },
    retain(l) {
      for (const m of map.keys()) {
        if (!l.has(m)) {
          map.delete(m);
        }
      }
    },
  };
}
function sameUsage(t, e) {
  return (
    t?.used === e?.used &&
    t?.total === e?.total &&
    t?.usedPercent === e?.usedPercent &&
    t?.available === e?.available &&
    t?.free === e?.free
  );
}
export {
  SPIKE_RULE,
  QUALITY_THRESHOLDS,
  classifyPacketLoss,
  regionName,
  classifyLatency,
  normalizeMeasurement,
  regionView,
  createNodeViewCache,
  tagViews,
  nodeSpecs,
  tagIconName,
  latencyTier,
  normalizeRegion,
  packetLossTier,
  regionShortName,
  safeLink,
  tagColor,
  getWorstLevel,
};
