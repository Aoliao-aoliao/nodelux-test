import "react";
import { BusinessTime } from "./business-time";
const PERCENT_KEYS = ["cpu", "mem", "swap"];
const SPEED_KEYS = ["ibw", "obw"];
const ALL_KEYS = [...PERCENT_KEYS, ...SPEED_KEYS];
function parseTime(t) {
  if (t == null || t === "") {
    return null;
  }
  const n = Number(t);
  if (Number.isFinite(n) && n > 0) {
    return Math.floor(n >= 1000000000000 ? n : n * 1000);
  }
  const i = typeof t === "string" ? Date.parse(t) : NaN;
  if (Number.isFinite(i) && i > 0) {
    return i;
  }
  return null;
}
export { parseTime };
function nonNegNumber(t) {
  if (typeof t === "number" && Number.isFinite(t) && t >= 0) {
    return t;
  }
  return null;
}
export { nonNegNumber };
function percentOrNull(t) {
  const n = nonNegNumber(t);
  if (n === null) {
    return null;
  }
  return Number(n.toFixed(1));
}
export { percentOrNull };
function statHistoryPoints(t) {
  const map = new Map();
  (t.timestamps ?? []).forEach((i, e) => {
    const time = parseTime(i);
    if (time === null) {
      return;
    }
    const values = Object.fromEntries(
      ALL_KEYS.map((s) => [
        s,
        PERCENT_KEYS.includes(s)
          ? percentOrNull(t[s]?.[e])
          : speedValue(t[s]?.[e], s),
      ]),
    );
    map.set(time, {
      time,
      values,
    });
  });
  return [...map.values()].sort((i, e) => i.time - e.time);
}
export { statHistoryPoints };
function speedValue(t, n) {
  const i = Number(t && typeof t === "object" ? t[n] || 0 : t || 0);
  if (Number.isFinite(i) && i >= 0) {
    return i;
  }
  return 0;
}
function mergePoints(t, n, i) {
  const map = new Map();
  for (const s of [...t, ...n]) {
    map.set(s.time, s);
  }
  const r = [...map.values()].sort((s, o) => s.time - o.time);
  const u = (r.at(-1)?.time ?? 0) - i;
  return r.filter((s) => s.time >= u);
}
export { mergePoints };
function appendPoint(t, n, i) {
  const e = t.at(-1);
  if (
    (e && n.time < e.time) ||
    (e?.time === n.time && ALL_KEYS.every((r) => n.values[r] === e.values[r]))
  ) {
    return t;
  }
  return mergePoints(t, [n], i);
}
export { appendPoint };
function seriesPoints(t, n, i = 15000, e = true) {
  const points = [];
  const bridges = [];
  t.forEach((s, o) => {
    const a = t[o - 1];
    const c = a ? s.time - a.time : 0;
    if (e && a && c > Math.max(22500, i * 1.5)) {
      points.push([(a.time + s.time) / 2, null]);
      if (c <= 60000 && a.values[n] !== null && s.values[n] !== null) {
        bridges.push(
          [a.time, a.values[n]],
          [s.time, s.values[n]],
          [s.time, null],
        );
      }
    }
    points.push([s.time, s.values[n]]);
  });
  return {
    points,
    bridges,
  };
}
export { seriesPoints };
function usageHistoryPoints(t = [], n) {
  const i = [];
  t.forEach((e, r) => {
    const u = Number(e.t);
    const s = t[r + 1];
    if (
      !Number.isFinite(u) ||
      u <= 0 ||
      (i.push([
        u * 1000,
        typeof e.usedPct === "number" && Number.isFinite(e.usedPct)
          ? e.usedPct
          : null,
      ]),
      !e.gapAfter || !s || !(s.t > u))
    ) {
      return;
    }
    if (!(
      n === "hourly" &&
      s.t - u <= 86400 &&
      Number.isFinite(e.usedPct) &&
      Number.isFinite(s.usedPct) &&
      Number.isFinite(e.totalBytes) &&
      e.totalBytes > 0 &&
      e.totalBytes === s.totalBytes
    )) {
      i.push([(u + s.t) * 500, null]);
    }
  });
  return i;
}
export { usageHistoryPoints };
function toMbps(t, n) {
  if (t === null) {
    return null;
  }
  return Number((n === "bits" ? (t * 8) / 1000000 : t / 1048576).toFixed(2));
}
function speedMbps(t, n, i) {
  const e = Math.max(0, Number(t) || 0) + Math.max(0, Number(n) || 0);
  if (i === "bytes") {
    return e / 1048576;
  }
  return (e * 8) / 1000000;
}
export { speedMbps };
function speedAxisFloor(t, n) {
  if (n === "bytes") {
    if (t > 100) {
      return 1250;
    }
    if (t > 10) {
      return 125;
    }
    return 12.5;
  }
  if (t > 800) {
    return 10000;
  }
  if (t > 80) {
    return 1000;
  }
  return 100;
}
function trafficHistory(t, n) {
  const i = t?.history?.[n];
  if (Array.isArray(i)) {
    return i
      .filter((e) => {
        const r = e;
        return (
          !!r &&
          Number.isFinite(r.start) &&
          Number.isFinite(r.end) &&
          r.end > r.start
        );
      })
      .map((e) => ({
        ...e,
        in:
          e.in == null || !Number.isFinite(Number(e.in)) ? null : Number(e.in),
        out:
          e.out == null || !Number.isFinite(Number(e.out))
            ? null
            : Number(e.out),
      }));
  }
  return [];
}
export { trafficHistory };
function bytesUnit(t, divisor = 1024) {
  const i = t.reduce(
    (acc, item) => Math.max(acc, item.in ?? 0, item.out ?? 0),
    0,
  );
  if (i >= divisor ** 3) {
    return {
      name: "GB",
      divisor: divisor ** 3,
    };
  }
  if (i >= divisor ** 2) {
    return {
      name: "MB",
      divisor: divisor ** 2,
    };
  }
  if (i >= divisor) {
    return {
      name: "KB",
      divisor,
    };
  }
  return {
    name: "B",
    divisor: 1,
  };
}
export { bytesUnit };
const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
function niceAxis(
  t,
  { headroom = 0.05, floor = 0, minTicks = 3, maxTicks = 5 } = {},
) {
  const u =
    Math.max(Number.isFinite(t) && t > 0 ? t * (1 + headroom) : 0, floor) || 1;
  const s = Math.floor(Math.log10(u / maxTicks));
  let o = {
    max: Infinity,
    interval: 0,
    ticks: 0,
  };
  for (let a = s - 1; a <= s + 1; a++) {
    for (const c of NICE_STEPS) {
      const interval = Number((c * 10 ** a).toPrecision(12));
      const ticks = Math.max(minTicks, Math.ceil(u / interval - 1e-9));
      if (ticks > maxTicks) {
        continue;
      }
      const max = Number((ticks * interval).toPrecision(12));
      if (
        max < o.max ||
        (max === o.max && Math.abs(ticks - 4) < Math.abs(o.ticks - 4))
      ) {
        o = {
          max,
          interval,
          ticks,
        };
      }
    }
  }
  return {
    max: o.max,
    interval: o.interval,
  };
}
function percentAxis(t, n, i) {
  return niceAxis(t || 100, {
    floor: 0,
  });
}
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 平均每格超过左边的时长，就用右边的间隔
const TIME_STEPS = [
  [31 * DAY, 31 * DAY],
  [16 * DAY, 16 * DAY],
  [7.5 * DAY, 7 * DAY],
  [3.5 * DAY, 4 * DAY],
  [1.5 * DAY, 2 * DAY],
  [18 * HOUR, DAY],
  [12 * HOUR, 12 * HOUR],
  [6 * HOUR, 6 * HOUR],
  [3.5 * HOUR, 4 * HOUR],
  [2 * HOUR, 2 * HOUR],
  [45 * MINUTE, HOUR],
  [30 * MINUTE, 30 * MINUTE],
  [20 * MINUTE, 20 * MINUTE],
  [15 * MINUTE, 15 * MINUTE],
  [10 * MINUTE, 10 * MINUTE],
  [5 * MINUTE, 5 * MINUTE],
  [2 * MINUTE, 2 * MINUTE],
  [0, MINUTE],
];
/**
 * 时间轴的刻度，落在北京时间的整点、零点上（ECharts 自己取的是浏览器所在时区的整点）。
 * 按天的刻度每月从 1 号数起；前后各多给一段，图滚动时不缺。
 */
function timeTicks(from, to, count = 10, minGap = 0) {
  const span = to - from;
  if (!(span > 0)) {
    return undefined;
  }
  const step = Math.max(
    minGap,
    TIME_STEPS.find(([over]) => span / count > over)[1],
  );
  const start = from - span;
  const end = to + span;
  const ticks = [];
  if (step < DAY) {
    const day = BusinessTime.dayStart(start);
    const first = day + Math.ceil((start - day) / step) * step;
    for (let t = first; t <= end; t += step) {
      ticks.push(t);
    }
    return ticks;
  }
  let month = BusinessTime.monthStart(start);
  while (month <= end) {
    const next = BusinessTime.addMonths(month, 1);
    for (let t = month; t < next; t += step) {
      ticks.push(t);
    }
    month = next;
  }
  return ticks;
}
/** 时间轴的刻度和文字，都按北京时间：两天以内写几点，零点和更长的范围写日期 */
function timeAxisLabel(from, to, count) {
  const byDay = to - from > 2 * DAY;
  return {
    customValues: timeTicks(from, to, count, byDay ? DAY : 0),
    formatter: (t) => {
      const { month0, day, hour, minute } = BusinessTime.parts(t);
      if (byDay || hour + minute === 0) {
        return `${month0 + 1}/${day}`;
      }
      return [hour, minute].map((n) => String(n).padStart(2, "0")).join(":");
    },
  };
}
export {
  toMbps,
  percentAxis,
  speedAxisFloor,
  niceAxis,
  timeTicks,
  timeAxisLabel,
};
