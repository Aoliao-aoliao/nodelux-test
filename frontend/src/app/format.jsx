import { TrafficNote } from "./traffic-libs";
function daysUntilExpiry(t, e, n) {
  if (typeof e === "number") {
    return e;
  }
  if (!t || t <= 0) {
    return 999;
  }
  const i = calendarDaysLeft(t, n);
  if (i < 0) {
    return -1;
  }
  return i;
}
export { daysUntilExpiry };
// 按北京时间的日历日算还剩几天：今天到期是 0，和后台一致
function calendarDaysLeft(t, n) {
  return Math.floor((t + 28800) / 86400) - Math.floor((n + 28800) / 86400);
}
export { calendarDaysLeft };
function expiryState(t, e, n) {
  const daysLeft = daysUntilExpiry(t, e, n);
  if (t === undefined && e == null) {
    return {
      state: "unset",
      at: null,
      daysLeft: null,
      severity: "unknown",
    };
  }
  if ((!t || t <= 0) && (e == null || e === 999)) {
    return {
      state: "permanent",
      at: null,
      daysLeft: null,
      severity: "ok",
    };
  }
  return {
    state: daysLeft < 0 ? "expired" : daysLeft === 0 ? "today" : "active",
    at: typeof t === "number" && t > 0 ? t : null,
    daysLeft,
    severity: daysLeft < 0 ? "critical" : daysLeft <= 7 ? "warn" : "ok",
  };
}
export { expiryState };
function offlineDuration(t, e, n) {
  if (e || !t) {
    return null;
  }
  return Math.max(0, n - t);
}
export { offlineDuration };
function secondsToDays(t) {
  return Math.max(1, Math.floor(t / 86400));
}
const dateFormatterCache = new Map();
function dateFormatter(t, e = "zh-CN") {
  const n = e + JSON.stringify(t);
  let i = dateFormatterCache.get(n);
  if (!i) {
    i = new Intl.DateTimeFormat(e, t);
    dateFormatterCache.set(n, i);
  }
  return i;
}
export { dateFormatter };
function formatDate(t, e) {
  return dateFormatter(e).format(new Date(t * 1000));
}
function scaleUnits(t, e, n) {
  let index = 0;
  while (t >= n && index < e.length - 1) {
    t /= n;
    index++;
  }
  return {
    value: t,
    unit: e[index],
    index,
  };
}
function speedUnitSpec(t) {
  if (t === "bytes") {
    return {
      factor: 1,
      threshold: 1024,
      units: ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"],
    };
  }
  return {
    factor: 8,
    threshold: 1000,
    units: ["bps", "Kbps", "Mbps", "Gbps", "Tbps"],
  };
}
const trafficBaseModule = {
  exports: {},
};
((t, e) => {
  const n = e();
  if (typeof trafficBaseModule !== "undefined" && trafficBaseModule.exports) {
    trafficBaseModule.exports = n;
  }
  if (t) {
    t.TrafficBase = n;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined, () => {
  const normalize = (u) => {
    if (Number(u) === 1000) {
      return 1000;
    }
    return 1024;
  };
  function of(u) {
    return normalize(
      u && typeof u === "object"
        ? (u.data?.traffic?.unitBase ?? u.unit_base)
        : u,
    );
  }
  const gigabyte = (u) => normalize(u) ** 3;
  function quotaParts(u, h) {
    const d = normalize(h);
    const s = Number(u);
    if (!Number.isFinite(s) || s <= 0) {
      return {
        value: 0,
        unit: "GB",
      };
    }
    const c = s / d ** 4;
    if (c >= 1 && Math.abs(c * 100 - Math.round(c * 100)) < 0.000001) {
      return {
        value: Math.round(c * 100) / 100,
        unit: "TB",
      };
    }
    return {
      value: s / d ** 3,
      unit: "GB",
    };
  }
  function rebaseQuota(u, h, d) {
    const s = normalize(h);
    const c = normalize(d);
    if (!(Number(u) > 0) || s === c) {
      return u;
    }
    const { value, unit } = quotaParts(u, s);
    return Math.round(value * c ** (unit === "TB" ? 4 : 3));
  }
  return Object.freeze({
    BINARY: 1024,
    DECIMAL: 1000,
    normalize,
    of,
    gigabyte,
    quotaParts,
    rebaseQuota,
  });
});
const TrafficBase = trafficBaseModule.exports;
export { TrafficBase };
const trafficNoteModule = TrafficNote;
const PRECISION_FALLBACK_LABELS = trafficNoteModule.PRECISION_FALLBACK_LABELS;
export { PRECISION_FALLBACK_LABELS };
const trafficPrecisionCategory = trafficNoteModule.trafficPrecisionCategory;
export { trafficPrecisionCategory };
trafficNoteModule.trafficPrimaryMessage;
const trafficPrecisionTone = trafficNoteModule.trafficPrecisionTone;
trafficNoteModule.trafficStateShortLabel;
trafficNoteModule.trafficNote;
const detailTrafficNotes = trafficNoteModule.detailTrafficNotes;
export { detailTrafficNotes };
let speedInBytes = false;
function setSpeedUnitBytes(t) {
  speedInBytes = t === "bytes";
}
export { setSpeedUnitBytes };
function isSpeedInBytes() {
  return speedInBytes;
}
const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
function decimalsFor(t) {
  if (t < 10) {
    return 2;
  }
  if (t < 100) {
    return 1;
  }
  return 0;
}
function splitBytes(t, e = 1024) {
  if (t == null || !Number.isFinite(t) || t === 0) {
    return {
      value: "0",
      unit: "B",
      spaced: true,
    };
  }
  const n = scaleUnits(t, BYTE_UNITS, e);
  return {
    value: n.value.toFixed(decimalsFor(n.value)),
    unit: n.unit,
  };
}
export { splitBytes };
function splitSpeed(t) {
  const e = isSpeedInBytes();
  if (t == null || !Number.isFinite(t) || t === 0) {
    return {
      value: "0",
      unit: e ? "B/s" : "bps",
      spaced: true,
    };
  }
  const n = speedUnitSpec(e ? "bytes" : "bits");
  const i = scaleUnits(t * n.factor, n.units, n.threshold);
  return {
    value: i.value.toFixed(2),
    unit: i.unit,
  };
}
export { splitSpeed };
function shortSpeed(t) {
  const e = splitSpeed(t);
  const n = Number(e.value);
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)}${e.unit.replace(/(bps|B\/s)$/, "")}`;
}
export { shortSpeed };
function formatBytes(t, e = 1024) {
  if (t == null || !Number.isFinite(t)) {
    return "N/A";
  }
  const n = splitBytes(t, e);
  if (n.spaced) {
    return `${n.value} ${n.unit}`;
  }
  return `${n.value}${n.unit}`;
}
function splitBytesTrim(t) {
  if (t == null || !Number.isFinite(t)) {
    return null;
  }
  if (t === 0) {
    return {
      value: "0",
      unit: "B",
    };
  }
  const e = Math.abs(t);
  const n = Math.min(
    Math.floor(Math.log(e) / Math.log(1024)),
    BYTE_UNITS.length - 1,
  );
  const i = e / 1024 ** n;
  const o = i >= 100 ? 0 : i >= 10 ? 1 : 2;
  const r = i
    .toFixed(o)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*[1-9])0+$/, "$1");
  return {
    value: `${t < 0 ? "-" : ""}${r}`,
    unit: BYTE_UNITS[n],
  };
}
export { splitBytesTrim };
function expiryLabel(t) {
  if (!t) {
    return "永久";
  }
  const e = calendarDaysLeft(t, Math.floor(Date.now() / 1000));
  if (e < 0) {
    return "已过期";
  }
  if (e === 0) {
    return "今日到期";
  }
  return `${e}天`;
}
export { expiryLabel };
function uptimeDays(t) {
  if (!t || Number.isNaN(t)) {
    return "--";
  }
  if (t < 3600) {
    return `${Math.max(1, Math.floor(t / 60))}分钟`;
  }
  if (t < 86400) {
    return `${Math.floor(t / 3600)}小时`;
  }
  return `${secondsToDays(t)}天`;
}
export { uptimeDays };
const timeZone = "Asia/Shanghai";
function offlineSince(t, e = Date.now()) {
  if (!t) {
    return "离线";
  }
  const n = new Date(t * 1000);
  const i = e - n.getTime();
  const o = Math.floor(i / 60000);
  const r = Math.floor(i / 3600000);
  const a = Math.floor(i / 86400000);
  if (a > 30) {
    const year = (d) => dateFormatter({ timeZone, year: "numeric" }).format(d);
    return dateFormatter({
      timeZone,
      ...(year(n) === year(e) ? {} : { year: "numeric" }), // 不是今年的带上年份
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(n);
  }
  if (a > 0) {
    return `${a}天前离线`;
  }
  if (r > 0) {
    return `${r}小时前离线`;
  }
  if (o > 0) {
    return `${o}分钟前离线`;
  }
  return "刚刚离线";
}
export { offlineSince };
function formatDateTime(t) {
  return dateFormatter({
    timeZone,
    hour12: false,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).format(new Date(t * 1000));
}
export { formatDateTime };
function splitBytesCompact(t, e = 1024) {
  const n = Number(t);
  if (!Number.isFinite(n) || n === 0) {
    return {
      value: "0",
      unit: "B",
    };
  }
  let i = Math.abs(n);
  let o = 0;
  while (i >= e && o < BYTE_UNITS.length - 1) {
    i /= e;
    o++;
  }
  const r = i < 10 ? 2 : i < 100 ? 1 : 0;
  const a = i
    .toFixed(r)
    .trim()
    .replace(/\.0+$/, "")
    .replace(/(\.\d*[1-9])0+$/, "$1");
  return {
    value: `${n < 0 ? "-" : ""}${a}`,
    unit: BYTE_UNITS[o],
  };
}
export { splitBytesCompact };
function formatBytesCompact(t, e = 1024) {
  const n = splitBytesCompact(t, e);
  return `${n.value}${n.unit}`;
}
export { formatBytesCompact };
function splitBytesAdaptive(t) {
  if (!Number.isFinite(t) || t === 0) {
    return {
      value: "0",
      unit: "B",
    };
  }
  const e = Math.min(
    Math.floor(Math.log(Math.abs(t)) / Math.log(1024)),
    BYTE_UNITS.length - 1,
  );
  const n = t / 1024 ** e;
  const i = Math.abs(t);
  const o =
    i < 1024 ** 3
      ? "small"
      : i < 1024 ** 4
        ? "medium"
        : i < 1024 ** 6
          ? "large"
          : "enterprise";
  const r =
    {
      small: 2,
      medium: 1,
      large: 1,
      enterprise: 0,
    }[o] || 1;
  let a = r;
  if (e >= 7) {
    a = Math.min(r + 1, 3);
  } else if (e >= 5 || n < 1) {
    a = Math.min(r + 1, 2);
  } else if (n < 10 && r > 0) {
    a = r;
  } else if (n >= 100) {
    a = Math.max(r - 1, 0);
  }
  return {
    value: parseFloat(n.toFixed(a)).toString(),
    unit: BYTE_UNITS[e],
  };
}
function formatBytesFixed(t, e = 1024) {
  const n = Number(t) || 0;
  if (n < e) {
    return `${n}B`;
  }
  if (n < e ** 2) {
    return `${(n / e).toFixed(2)}KB`;
  }
  if (n < e ** 3) {
    return `${(n / e ** 2).toFixed(2)}MB`;
  }
  if (n < e ** 4) {
    return `${(n / e ** 3).toFixed(2)}GB`;
  }
  return `${(n / e ** 4).toFixed(2)}TB`;
}
export { formatBytesFixed };
function formatPercent(t) {
  if (t <= 0) {
    return "0";
  }
  if (t >= 100) {
    return "100";
  }
  const e = t.toFixed(1);
  switch (e) {
    case "0.0":
      return "<0.1";
    case "100.0":
      return "99.9";
    default:
      return e;
  }
}
export { formatPercent };
function formatGrowthPercent(t) {
  if (t >= 1000) {
    return "999+%";
  }
  if (t >= 100) {
    return `${Math.round(t)}%`;
  }
  return `${t.toFixed(1)}%`;
}
export { formatGrowthPercent };
export { formatBytes, formatDate, splitBytesAdaptive, trafficPrecisionTone };
