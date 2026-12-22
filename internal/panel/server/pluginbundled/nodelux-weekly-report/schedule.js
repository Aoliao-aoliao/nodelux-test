"use strict";

// 发送时刻：按北京时间（UTC+8）算。每一期用发送时刻的日期做键（W2026-12-14 / D2026-12-18），窗口是发送时刻往前一周或一天。
const DAY_MS = 24 * 60 * 60 * 1000;
const TZ_MS = 8 * 60 * 60 * 1000;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const DEFAULTS = { frequency: "每周", weekday: "周一", hour: 9, trafficAlertPercent: 80, expiryDays: 7 };

function clampInt(v, lo, hi, d) {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : d;
}

function normalizeSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    frequency: s.frequency === "每天" ? "每天" : "每周",
    weekday: WEEKDAYS.includes(s.weekday) ? s.weekday : DEFAULTS.weekday,
    hour: clampInt(s.hour, 0, 23, DEFAULTS.hour),
    trafficAlertPercent: clampInt(s.trafficAlertPercent, 50, 100, DEFAULTS.trafficAlertPercent),
    expiryDays: clampInt(s.expiryDays, 1, 60, DEFAULTS.expiryDays)
  };
}

function spanOf(settings) {
  return settings.frequency === "每天" ? DAY_MS : 7 * DAY_MS;
}

// 北京时间的 yyyy-mm-dd
function dateKey(ms) {
  return new Date(ms + TZ_MS).toISOString().slice(0, 10);
}

// 北京时间的第几天：两个相减就是差几个日历日
function dayNo(ms) {
  return Math.floor((ms + TZ_MS) / DAY_MS);
}

// 最近一个已到的发送时刻（≤ now）
function latestSlot(now, settings) {
  const s = normalizeSettings(settings);
  const local = now + TZ_MS;
  let at = Math.floor(local / DAY_MS) * DAY_MS + s.hour * 3600 * 1000 - TZ_MS; // 今天 hour 点（UTC 毫秒）
  if (at > now) at -= DAY_MS;
  if (s.frequency === "每周") {
    const want = WEEKDAYS.indexOf(s.weekday);
    while (new Date(at + TZ_MS).getUTCDay() !== want) at -= DAY_MS;
  }
  const span = spanOf(s);
  return { key: (s.frequency === "每天" ? "D" : "W") + dateKey(at), at, from: at - span, to: at };
}

function nextSlotAt(now, settings) {
  const s = normalizeSettings(settings);
  return latestSlot(now, s).at + spanOf(s);
}

module.exports = { normalizeSettings, latestSlot, nextSlotAt, spanOf, dateKey, dayNo, DAY_MS, WEEKDAYS };
