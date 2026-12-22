import { prefKey } from "./runtime";
import { QUALITY_THRESHOLDS, normalizeMeasurement } from "./node-view";
import "./network-target-isp";
import { formatPercent } from "./format";
const NETWORK_RANGES = ["1h", "6h", "24h", "7d", "30d"];
const GRANULARITY_LABELS = {
  default: "默认",
  m: "1分钟",
  "5m": "5分钟",
  h: "小时",
  d: "天",
  month: "月",
};
const RANGE_SECONDS = {
  "1h": 3600,
  "6h": 21600,
  "24h": 86400,
  "7d": 604800,
  "30d": 2592000,
};
const DEFAULT_GRANULARITY = {
  "1h": "m",
  "6h": "5m",
  "24h": "5m",
  "7d": "h",
  "30d": "h",
};
const GRANULARITY_KEY = prefKey("nodeNetworkGranularity").key;
export { GRANULARITY_KEY };
const CONNECT_NULLS_KEY = prefKey("nodeNetworkConnectNulls").key;
export { CONNECT_NULLS_KEY };
const BAND_MODE_KEY = prefKey("nodeNetworkBandMode").key;
export { BAND_MODE_KEY };
function normalizeBandMode(t) {
  if (t === "minmax" || t === "line") {
    return t;
  }
  return "steady";
}
export { normalizeBandMode };
function normalizeGranularity(t) {
  const e = t?.trim().toLowerCase();
  if (e === "minute") {
    return "m";
  }
  if (e && e in GRANULARITY_LABELS) {
    return e;
  }
  return "default";
}
export { normalizeGranularity };
function granularityChoices(t) {
  switch (t) {
    case "7d":
      return ["default", "h"];
    case "30d":
      return ["default", "d"];
    default:
      return ["default", "m", "5m"];
  }
}
export { granularityChoices };
function pickGranularity(t, e) {
  if (granularityChoices(t).includes(e)) {
    return e;
  }
  return "default";
}
export { pickGranularity };
function effectiveGranularity(t, e) {
  const n = pickGranularity(t, e);
  if (n === "default") {
    return DEFAULT_GRANULARITY[t];
  }
  return n;
}
function networkTargets(t, e) {
  return t.flatMap((n, l) => {
    const a = String(n.test_type || "")
      .trim()
      .toLowerCase();
    if (a === "http") {
      return [];
    }
    return [
      {
        id: String(n.id),
        name: n.name || n.address || String(n.id),
        testType: a === "ping" ? "ping" : "tcping",
        order: Number.isInteger(n.order) ? n.order : l,
      },
    ];
  });
}
export { networkTargets };
const targetKindLabel = (t) => {
  if (t.testType === "ping") {
    return "Ping";
  }
  return "TCPing";
};
export { targetKindLabel };
const lossPercent = (t) => {
  if (t === null) {
    return null;
  }
  return Math.max(0, Math.min(100, (1 - t) * 100));
};
const retransPercent = (t) => {
  if (!t) {
    return null;
  }
  const e = lossPercent(t.success);
  if (
    e === null ||
    typeof t.retrans !== "number" ||
    !Number.isFinite(t.retrans)
  ) {
    return null;
  }
  return Math.max(0, Math.round((e - t.retrans) * 10) / 10);
};
export { retransPercent };
const isTotalLoss = (t) =>
  !!t && t.success === 0 && !(typeof t.retrans === "number" && t.retrans > 0);
export { isTotalLoss };
const mean = (t) => {
  const e = t.filter((n) => n !== null && Number.isFinite(n));
  if (e.length) {
    return e.reduce((acc, item) => acc + item, 0) / e.length;
  }
  return null;
};
const formatMs = (t) => {
  if (t === null) {
    return "--";
  }
  return String(Math.round(Math.max(0, t)));
};
export { formatMs };
const formatLossPercent = (t) => {
  if (t === null) {
    return "--";
  }
  return formatPercent(t);
};
export { formatLossPercent };
function buildArchive(t, e, n, l, a = {}) {
  const r = a.granularity || effectiveGranularity(n, l);
  const i =
    r === "m" && Number(a.expectedBucketSizeSec) >= 60
      ? Number(a.expectedBucketSizeSec)
      : ({
          m: 60,
          "5m": 300,
          h: 3600,
          d: 86400,
        }[r] ?? 60);
  const map = new Map();
  for (const s of t) {
    if (s.target_id == null || !Number.isFinite(Number(s.created_at))) {
      continue;
    }
    const c = String(s.target_id);
    const u = Number(s.created_at);
    const h = map.get(c) ?? new Map();
    map.set(c, h);
    const m = h.get(u) ?? {
      time: u,
      lat: [],
      min: [],
      max: [],
      success: [],
      retrans: [],
    };
    h.set(u, m);
    const y =
      typeof s.retrans_rate === "number" && Number.isFinite(s.retrans_rate)
        ? Math.max(0, Math.min(1, s.retrans_rate))
        : null;
    const g =
      s.success_rate === 0 && !(y !== null && y > 0)
        ? null
        : normalizeMeasurement(s.avg_time);
    const b = normalizeMeasurement(s.min_time);
    const w = normalizeMeasurement(s.max_time);
    if (g !== null) {
      m.lat.push(g);
    }
    if (g !== null && b !== null) {
      m.min.push(b);
    }
    if (g !== null && w !== null) {
      m.max.push(w);
    }
    if (typeof s.success_rate === "number" && Number.isFinite(s.success_rate)) {
      m.success.push(s.success_rate);
    }
    if (y !== null) {
      m.retrans.push(y);
    }
  }
  const d = (s) => {
    const success = s.success.length ? mean(s.success) : null;
    const u = s.retrans.length ? mean(s.retrans) * 100 : null;
    const h = success === null ? 100 : Math.max(0, (1 - success) * 100);
    const retrans =
      u === null
        ? undefined
        : Math.round(Math.min(h, Math.max(0, u)) * 10) / 10;
    return {
      time: s.time,
      latency: s.lat.length ? Math.round(mean(s.lat)) : null,
      min: s.min.length ? Math.round(Math.min(...s.min)) : null,
      max: s.max.length ? Math.round(Math.max(...s.max)) : null,
      success,
      ...(retrans !== undefined
        ? {
            retrans,
          }
        : {}),
    };
  };
  const set = new Set();
  return {
    lines: e.map((s) => {
      const points = [];
      for (const u of [...(map.get(s.id)?.values() ?? [])]
        .sort((h, m) => h.time - m.time)
        .map(d)) {
        const h = points.at(-1);
        if (h && u.time - h.time > i * 1.5) {
          const m = h.time + i;
          points.push({
            time: m,
            latency: null,
            min: null,
            max: null,
            success: null,
          });
          set.add(m);
        }
        points.push(u);
        set.add(u.time);
      }
      return {
        ...s,
        points,
      };
    }),
    timestamps: [...set].sort((s, c) => s - c),
  };
}
function jitterOf(points) {
  const e = [];
  let n = null;
  for (const l of points) {
    if (l.latency === null) {
      n = null;
      continue;
    }
    if (n !== null) {
      e.push(Math.abs(l.latency - n));
    }
    n = l.latency;
  }
  return mean(e);
}
function statsOf({ points }) {
  return {
    latency: mean(points.map((n) => n.latency)),
    jitter: jitterOf(points),
    loss: mean(points.map((n) => lossPercent(n.success))),
    success: mean(
      points.map((n) => {
        if (n.success === null) {
          return null;
        }
        return Math.max(0, Math.min(1, n.success)) * 100;
      }),
    ),
  };
}
function overallStats(t) {
  const e = t.map(statsOf);
  return {
    latency: mean(e.map((n) => n.latency)),
    jitter: mean(e.map((n) => n.jitter)),
    loss: mean(e.map((n) => n.loss)),
    success: mean(e.map((n) => n.success)),
  };
}
function badness(t) {
  const e = t.points.filter((l) => l.success !== null);
  const n = e.length ? e.filter((l) => l.success === 0).length / e.length : 0;
  return (
    (mean(t.points.map((l) => l.latency)) ?? 999) +
    (statsOf(t).loss ?? 0) * 25 +
    n * 100 * 15
  );
}
function worstTargets(t) {
  return [...t].sort((e, n) => badness(n) - badness(e)).slice(0, 10);
}
const hasSamples = (t) =>
  t.points.some((e) => e.latency !== null || e.success !== null);
function hourWindow(t, e) {
  const n = t
    .slice(1)
    .map((a, r) => a - t[r])
    .filter((a) => a > 0);
  const l = (t.at(-1) ?? 0) + (n.length ? Math.min(...n) : 0);
  return {
    start: l - RANGE_SECONDS[e],
    end: l,
    step: RANGE_SECONDS[e] / 24,
  };
}
function hourBuckets(t, e, n) {
  const l = hourWindow(e, n);
  const a = Array.from(
    {
      length: 24,
    },
    () => [],
  );
  for (const r of t.points) {
    if (!(r.time < l.start || r.time > l.end)) {
      a[Math.min(23, Math.floor((r.time - l.start) / l.step))].push(r);
    }
  }
  return a.map((r, i) => ({
    start: l.start + i * l.step,
    end: l.start + (i + 1) * l.step,
    latency: mean(r.map((o) => o.latency)),
    loss: mean(r.map((o) => lossPercent(o.success))),
  }));
}
function hourlyLevels(t, e, n) {
  const l = t.points
    .map((r) => r.latency)
    .filter((r) => r !== null && Number.isFinite(r))
    .sort((r, i) => r - i);
  const a = l.length ? l[Math.floor(l.length / 2)] : null;
  return hourBuckets(t, e, n).map((r) => {
    let level = null;
    if (r.latency !== null || r.loss !== null) {
      const o = r.loss ?? 0;
      if (o >= QUALITY_THRESHOLDS.loss.critical) {
        level = 3;
      } else if (o >= QUALITY_THRESHOLDS.loss.warning) {
        level = 2;
      } else if (
        a !== null &&
        r.latency !== null &&
        r.latency > a * 2 &&
        r.latency - a >= 30
      ) {
        level = 1;
      } else {
        level = 0;
      }
    }
    return {
      ...r,
      level,
    };
  });
}
function quantile(values, e) {
  if (!values.length) {
    return null;
  }
  const n = (values.length - 1) * e;
  const l = Math.floor(n);
  const a = Math.ceil(n);
  return values[l] * (1 - (n - l)) + values[a] * (n - l);
}
function latencyPercentiles(t, e) {
  const values = t
    .flatMap((o) =>
      o.points.flatMap((d) => {
        if (d.latency !== null) {
          return [d.latency];
        }
        return [];
      }),
    )
    .sort((o, d) => o - d);
  const percentiles = {
    p50: quantile(values, 0.5),
    p95: quantile(values, 0.95),
    p99: quantile(values, 0.99),
    count: values.length,
  };
  let high = null;
  let lossy = null;
  let failure = null;
  for (const line of t) {
    const d = new Map(line.points.map((s) => [s.time, s]));
    let count = 0;
    let start = 0;
    for (const s of e) {
      const point = d.get(s);
      if (
        point?.latency != null &&
        (!high || point.latency > high.point.latency)
      ) {
        high = {
          line,
          point,
        };
      }
      const loss = point ? lossPercent(point.success) : null;
      if (point && loss !== null && (!lossy || loss > lossy.loss)) {
        lossy = {
          line,
          point,
          loss,
        };
      }
      if (isTotalLoss(point)) {
        if (!count) {
          start = s;
        }
        count++;
        if (!failure || count > failure.count) {
          failure = {
            line,
            start,
            end: s,
            count,
          };
        }
      } else {
        count = 0;
      }
    }
  }
  return {
    high,
    lossy,
    failure,
    percentiles,
    values,
  };
}
const initialArchiveView = () => ({
  range: "24h",
  focus: null,
  compare: false,
  picked: [],
  worst: false,
  selected: {},
});
export {
  GRANULARITY_LABELS,
  NETWORK_RANGES,
  latencyPercentiles,
  hasSamples,
  overallStats,
  hourlyLevels,
  lossPercent,
  buildArchive,
  initialArchiveView,
  worstTargets,
};
