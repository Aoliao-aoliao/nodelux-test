const businessTimeModule = {
  exports: {},
};
((n, r) => {
  const o = r();
  if (typeof businessTimeModule !== "undefined" && businessTimeModule.exports) {
    businessTimeModule.exports = o;
  }
  if (n) {
    n.BusinessTime = o;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined, () => {
  const f = "Etc/GMT-8";
  function parts(t) {
    const e = new Date(Number(t) + 28800000);
    if (!Number.isFinite(e.getTime())) {
      throw new RangeError("INVALID_BUSINESS_TIME");
    }
    return {
      year: e.getUTCFullYear(),
      month0: e.getUTCMonth(),
      day: e.getUTCDate(),
      hour: e.getUTCHours(),
      minute: e.getUTCMinutes(),
      second: e.getUTCSeconds(),
      millisecond: e.getUTCMilliseconds(),
      weekday: e.getUTCDay(),
    };
  }
  function fromParts(t) {
    const e = new Date(0);
    e.setUTCFullYear(t.year, t.month0 ?? 0, t.day ?? 1);
    e.setUTCHours(
      t.hour ?? 0,
      t.minute ?? 0,
      t.second ?? 0,
      t.millisecond ?? 0,
    );
    return e.getTime() - 28800000;
  }
  function daysInMonth(t, e) {
    return parts(
      fromParts({
        year: t,
        month0: e + 1,
        day: 0,
      }),
    ).day;
  }
  function dayStart(t) {
    return Math.floor((Number(t) + 28800000) / 86400000) * 86400000 - 28800000;
  }
  function hourStart(t) {
    return Math.floor((Number(t) + 28800000) / 3600000) * 3600000 - 28800000;
  }
  function monthStart(t) {
    const e = parts(t);
    return fromParts({
      year: e.year,
      month0: e.month0,
    });
  }
  function weekStart(t) {
    return dayStart(t) - ((parts(t).weekday + 6) % 7) * 86400000;
  }
  function addMonths(t, e) {
    const a = parts(t);
    const i = parts(
      fromParts({
        year: a.year,
        month0: a.month0 + e,
      }),
    );
    return fromParts({
      ...a,
      year: i.year,
      month0: i.month0,
      day: Math.min(a.day, daysInMonth(i.year, i.month0)),
    });
  }
  function monthBoundary(t, month0, a = 1, i = 0) {
    if (
      !Number.isInteger(a) ||
      a < 1 ||
      a > 31 ||
      !Number.isInteger(i) ||
      i < 0 ||
      i >= 1440
    ) {
      throw new RangeError("INVALID_BUSINESS_MONTH_BOUNDARY");
    }
    const c = parts(
      fromParts({
        year: t,
        month0,
      }),
    );
    return fromParts({
      year: c.year,
      month0: c.month0,
      day: Math.min(a, daysInMonth(c.year, c.month0)),
      hour: Math.floor(i / 60),
      minute: i % 60,
    });
  }
  function monthlyWindow(t, e = 1, a = 0) {
    const i = parts(t);
    const c = monthBoundary(i.year, i.month0, e, a);
    if (t >= c) {
      return {
        start: c,
        end: monthBoundary(i.year, i.month0 + 1, e, a),
      };
    }
    return {
      start: monthBoundary(i.year, i.month0 - 1, e, a),
      end: c,
    };
  }
  const d = (t) => String(t).padStart(2, "0");
  function monthDayTime(t) {
    const e = parts(t);
    return `${d(e.month0 + 1)}/${d(e.day)} ${d(e.hour)}:${d(e.minute)}`;
  }
  function dateKey(t) {
    const e = parts(t);
    return `${String(e.year).padStart(4, "0")}-${d(e.month0 + 1)}-${d(e.day)}`;
  }
  function monthKey(t) {
    return dateKey(t).slice(0, 7);
  }
  function dateTimeKey(t) {
    const e = parts(t);
    return `${dateKey(t)}T${d(e.hour)}:${d(e.minute)}`;
  }
  function parseDate(t, e = 0) {
    if (
      typeof t !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(t) ||
      !Number.isInteger(e) ||
      e < 0 ||
      e >= 1440
    ) {
      return NaN;
    }
    const [a, i, c] = t.split("-").map(Number);
    if (i < 1 || i > 12 || c < 1 || c > daysInMonth(a, i - 1)) {
      return NaN;
    }
    return fromParts({
      year: a,
      month0: i - 1,
      day: c,
      hour: Math.floor(e / 60),
      minute: e % 60,
    });
  }
  function parseDateTime(t) {
    if (typeof t !== "string") {
      return NaN;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
      return parseDate(t);
    }
    if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(t)) {
      return Date.parse(t);
    }
    const e =
      /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
        t,
      );
    if (
      !e ||
      Number(e[2]) > 23 ||
      Number(e[3]) > 59 ||
      Number(e[4] || 0) > 59
    ) {
      return NaN;
    }
    return (
      parseDate(e[1], Number(e[2]) * 60 + Number(e[3])) +
      Number(e[4] || 0) * 1000 +
      Number((e[5] || "").padEnd(3, "0"))
    );
  }
  const z = ["", "month,day", "year,month,day"];
  const k = ["", "hour,minute", "hour,minute,second", "minute,second"];
  const H = {
    year: ["numeric"],
    month: ["numeric", "2-digit"],
    day: ["numeric", "2-digit"],
    hour: ["2-digit"],
    minute: ["numeric", "2-digit"],
    second: ["numeric", "2-digit"],
    hourCycle: ["h23"],
  };
  function L(t, e) {
    for (const [l, h] of Object.entries(e)) {
      if (h !== undefined && !(H[l] || []).includes(h)) {
        return null;
      }
    }
    const a = (l) => e[l] !== undefined;
    const i = ["year", "month", "day"].filter(a).join(",");
    const c = ["hour", "minute", "second"].filter(a).join(",");
    if (!z.includes(i) || !k.includes(c) || (!i && !c)) {
      return null;
    }
    const _ = parts(t);
    const E = (l, h) => {
      if (e[l] === "numeric") {
        return String(h);
      }
      return d(h);
    };
    const Y = i
      ? [
          ...(a("year") ? [String(_.year)] : []),
          E("month", _.month0 + 1),
          E("day", _.day),
        ].join("/")
      : "";
    const q = c
      ? [
          ...(a("hour") ? [d(_.hour)] : []),
          d(_.minute),
          ...(a("second") ? [d(_.second)] : []),
        ].join(":")
      : "";
    return [Y, q].filter(Boolean).join(" ");
  }
  function format(t, e = {}) {
    if (!Number.isFinite(Number(t))) {
      return "—";
    }
    const a = {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      ...e,
    };
    delete a.timeZone;
    const i = L(Number(t), a);
    if (i !== null) {
      return i;
    }
    return new Intl.DateTimeFormat("zh-CN", {
      ...a,
      timeZone: f,
    }).format(new Date(t));
  }
  function scheduleRule(rule) {
    if (typeof rule === "string") {
      return {
        rule,
        tz: f,
      };
    }
    return {
      ...rule,
      tz: f,
    };
  }
  return Object.freeze({
    ZONE: f,
    LABEL: "UTC+8",
    VERSION: 1,
    OFFSET_MS: 28800000,
    HOUR_MS: 3600000,
    DAY_MS: 86400000,
    parts,
    fromParts,
    daysInMonth,
    dayStart,
    hourStart,
    monthStart,
    weekStart,
    addMonths,
    monthBoundary,
    monthlyWindow,
    dateKey,
    monthKey,
    dateTimeKey,
    monthDayTime,
    parseDate,
    parseDateTime,
    format,
    scheduleRule,
  });
});
const BusinessTime = businessTimeModule.exports;
export { BusinessTime };
const trafficNoteModule = {
  exports: {},
};
const Zone = BusinessTime;
const PRECISION_FALLBACK_LABELS = Object.freeze({
  "offline-no-data": "节点离线，无数据",
  "awaiting-report": "还没收到流量上报",
  "data-unavailable": "流量数据暂不可用",
  "time-zone-changed": "主控时区已改变，请重新保存重置时间",
  "boundary-estimated": "部分时段未统计",
  "history-incomplete": "部分时段未统计",
  "billing-expired": "账单已到期，暂按每月统计",
  "billing-missing": "未设置到期日，暂按每月统计",
  "reset-scheduled": "新的重置时间待生效",
});
const NO_DATA_STATES = new Set([
  "offline_no_data",
  "awaiting_report",
  "data_error",
  "time_zone_changed",
]);
const INCONSISTENT_STATES = new Set([
  "inconsistent_carry",
  "boundary_bucket_missing",
  "inconsistent_checkpoint",
  "traffic_read_failed",
]);
const WAITING_STATES = new Set([
  "awaiting_boundary_sample",
  "no_traffic_record",
]);
function trafficPrecisionCategory(n) {
  if (!n || typeof n !== "object") {
    return null;
  }
  const r = n.precision && typeof n.precision === "object" ? n.precision : null;
  if (r && NO_DATA_STATES.has(r.category)) {
    return r.category;
  }
  if (r && r.reason === "time_zone_changed") {
    return "time_zone_changed";
  }
  if ((r && INCONSISTENT_STATES.has(r.reason)) || n.readState === "error") {
    return "data_error";
  }
  if ((r && WAITING_STATES.has(r.reason)) || (r && r.state === "pending")) {
    return "awaiting_report";
  }
  if (r && r.boundary_quality === "degraded") {
    return "degraded";
  }
  if (n.readState === "no_data") {
    return "awaiting_report";
  }
  return null;
}
function trafficPrimaryMessage(n) {
  if (!n || typeof n !== "object") {
    return "";
  }
  const r = n.precision && typeof n.precision === "object" ? n.precision : null;
  if (r && typeof r.message === "string" && r.message.trim()) {
    return r.message.trim();
  }
  const o = trafficPrecisionCategory(n);
  switch (o) {
    case "offline_no_data":
      return PRECISION_FALLBACK_LABELS["offline-no-data"];
    case "awaiting_report":
      return PRECISION_FALLBACK_LABELS["awaiting-report"];
    case "data_error":
      return PRECISION_FALLBACK_LABELS["data-unavailable"];
    case "time_zone_changed":
      return PRECISION_FALLBACK_LABELS["time-zone-changed"];
    case "degraded":
      if (r && r.mode === "carry") {
        return PRECISION_FALLBACK_LABELS["history-incomplete"];
      }
      return PRECISION_FALLBACK_LABELS["boundary-estimated"];
    default:
      return "";
  }
}
function trafficPrecisionTone(n) {
  if (!n || typeof n !== "object") {
    return null;
  }
  const r = trafficPrecisionCategory(n);
  if (r === "data_error") {
    return "error";
  }
  if (r === "time_zone_changed" || r === "degraded") {
    return "warning";
  }
  if (r === "offline_no_data" || r === "awaiting_report") {
    return "muted";
  }
  if (
    n.period_fallback === "billing_expired" ||
    n.period_fallback === "billing_missing"
  ) {
    return "warning";
  }
  const o = n.precision && typeof n.precision === "object" ? n.precision : null;
  if (o && o.effective_at != null && Number.isFinite(Number(o.effective_at))) {
    const f = o.requested_reset_day !== n.reset_day;
    const u = (o.requested_reset_minute ?? 0) !== (n.reset_minute ?? 0);
    if (f || u) {
      return "warning";
    }
  }
  if (o && typeof o.message === "string" && o.message.trim()) {
    return "muted";
  }
  return null;
}
function trafficStateShortLabel(n) {
  const r = trafficPrecisionCategory(n);
  if ((n && n.readState === "error") || r === "data_error") {
    return "失败";
  }
  return "暂无";
}
function trafficNote(n, { includePrimary = true } = {}) {
  if (!n || typeof n !== "object") {
    return "";
  }
  const o = [];
  const f = includePrimary && trafficPrimaryMessage(n);
  if (f) {
    o.push(f);
  }
  if (n.period_fallback === "billing_expired") {
    o.push(PRECISION_FALLBACK_LABELS["billing-expired"]);
  } else if (n.period_fallback === "billing_missing") {
    o.push(PRECISION_FALLBACK_LABELS["billing-missing"]);
  }
  if (
    n.precision &&
    n.precision.effective_at != null &&
    Number.isFinite(Number(n.precision.effective_at))
  ) {
    const u = n.precision.requested_reset_day !== n.reset_day;
    const s =
      (n.precision.requested_reset_minute ?? 0) !== (n.reset_minute ?? 0);
    if (u || s) {
      o.push(
        `新的重置时间自 ${Zone.monthDayTime(Number(n.precision.effective_at) * 1000)} 起生效`,
      );
    }
  }
  return o.join("；");
}
function detailTrafficNotes(n) {
  const r = n?.precision;
  if (
    n?.readState === "ok" &&
    r?.boundary_quality === "degraded" &&
    r.mode !== "carry" &&
    Number.isFinite(n.period_start) &&
    Number.isFinite(r.captured_at) &&
    r.captured_at > n.period_start
  ) {
    const o = Zone.parts(r.captured_at * 1000);
    return {
      since: `${o.month0 + 1}月${o.day}日起`,
      notice: trafficNote(n, {
        includePrimary: false,
      }),
    };
  }
  return {
    since: "",
    notice: trafficNote(n),
  };
}
trafficNoteModule.exports = {
  PRECISION_FALLBACK_LABELS,
  trafficPrecisionCategory,
  trafficPrimaryMessage,
  trafficPrecisionTone,
  trafficStateShortLabel,
  trafficNote,
  detailTrafficNotes,
};
const TrafficNote = trafficNoteModule.exports;
export { TrafficNote };
