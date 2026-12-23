import {
  QUALITY_THRESHOLDS,
  latencyTier,
  packetLossTier,
  SPIKE_RULE,
} from "./node-view";
import { NetworkTargetIsp } from "./network-target-isp";
import { dateFormatter, formatPercent } from "./format";
import { BusinessTime } from "./business-time";
const Severity = {
  THRESHOLDS: {
    latencyMs: QUALITY_THRESHOLDS.latency,
    packetLossPct: QUALITY_THRESHOLDS.loss,
  },
  latencyTier: latencyTier,
  packetLossTier: packetLossTier,
};
const NetworkTargetIsp_ = NetworkTargetIsp;
const DEFAULT_SLOTS = 24;
function slotCount(t) {
  const n = t?.slots;
  if (typeof n === "number" && Number.isFinite(n) && n >= 1) {
    return Math.floor(n);
  }
  const s = t?.nodes?.find((e) => typeof e.h === "string" && e.h.length > 0)?.h
    ?.length;
  if (s && s > 0) {
    return s;
  }
  return DEFAULT_SLOTS;
}
export { slotCount };
function slotEnd(t, n) {
  return Math.min(t.start + (n + 1) * t.slotSec, t.end);
}
const LOSS_WARNING = Severity.THRESHOLDS.packetLossPct.warning;
const EMPTY_CELL = {
  avg: null,
  loss: null,
  jit: null,
  max: null,
};
function parseBoard(board) {
  const n = slotCount(board);
  const nodes = board.nodes.map((e, order) => {
    const cells = new Map();
    for (const [u, r, l, f, max, m, p, E, C] of e.c) {
      cells.set(u, {
        all: {
          avg: r,
          loss: l,
          jit: f,
          max,
        },
        peak: {
          avg: m,
          loss: p,
          jit: E,
          max: null,
        },
        health: Array.from(
          {
            length: n,
          },
          (X, A) => {
            const _ = C[A];
            if (_ === undefined || _ === "-") {
              return null;
            }
            return Number(_);
          },
        ),
      });
    }
    const health = Array.from(
      {
        length: n,
      },
      (u, r) => {
        const l = e.h[r];
        if (l === undefined || l === "-") {
          return null;
        }
        return Number(l);
      },
    );
    return {
      id: e.id,
      name: e.name,
      group: e.group,
      country: e.country,
      online: e.online,
      order,
      cells,
      health,
    };
  });
  return {
    board,
    targets: board.targets,
    nodes,
    byId: new Map(nodes.map((e) => [e.id, e])),
  };
}
function indexById(t) {
  return new Map(t.map((n, s) => [n.id, s]));
}
function targetLines(t, n) {
  const s = indexById(n);
  return t.lines.flatMap((e) => {
    const ti = s.get(e.id);
    if (ti === undefined) {
      return [];
    }
    return [
      {
        ti,
        lat: e.lat,
        loss: e.loss,
        ...(e.retrans
          ? {
              retrans: e.retrans,
            }
          : {}),
        ...(e.skip
          ? {
              skip: e.skip,
            }
          : {}),
      },
    ];
  });
}
function chartPoints(t, n, s, e) {
  const o = new Set(e);
  return t.flatMap((i, a) => {
    if (o.has(a) && n[a] == null) {
      return [];
    }
    return [[i * 1000, n[a] ?? null, s[a] ?? null]];
  });
}
function commonSkips(t) {
  const n = t
    .filter(
      (s) => s.lat.some((e) => e !== null) || s.loss.some((e) => e !== null),
    )
    .map((s) => new Set(s.skip));
  if (n.length) {
    return [...n[0]].filter((s) => n.every((e) => e.has(s)));
  }
  return [];
}
function sameBoardWindow(t, n) {
  if (
    t.range !== n.range ||
    t.start !== n.start ||
    t.slotSec !== n.slotSec ||
    (t.slots !== undefined && t.slots !== slotCount(n))
  ) {
    return null;
  }
  const s = indexById(n.targets);
  const map = new Map();
  for (const o of t.nodes) {
    const i = new Map();
    for (const [a, u, r, l] of o.c) {
      const f = s.get(a);
      if (f !== undefined) {
        i.set(f, {
          avg: u,
          loss: r,
          jit: l,
        });
      }
    }
    map.set(o.id, i);
  }
  return map;
}
function cellValue(t, n, s, e) {
  const o = t.cells.get(n);
  if (!o) {
    return null;
  }
  if (s.kind === "all") {
    return o.all;
  }
  if (s.kind === "peak") {
    return o.peak;
  }
  if (!e) {
    return;
  }
  const i = e.get(t.id)?.get(n);
  if (i) {
    return {
      avg: i.avg[s.k] ?? null,
      loss: i.loss[s.k] ?? null,
      jit: i.jit[s.k] ?? null,
      max: null,
    };
  }
  return EMPTY_CELL;
}
const mean = (t) => {
  if (t.length) {
    return t.reduce((acc, item) => acc + item, 0) / t.length;
  }
  return null;
};
const numbersOnly = (t) => t.filter((n) => typeof n === "number");
function median(t) {
  const n = numbersOnly(t).sort((e, o) => e - o);
  if (!n.length) {
    return null;
  }
  const s = Math.floor(n.length / 2);
  if (n.length % 2) {
    return n[s];
  }
  return (n[s - 1] + n[s]) / 2;
}
function combineCells(t, n, s, e) {
  const parts = n.map((r) => cellValue(t, r, s, e));
  const i = parts.filter((r) => r !== null);
  if (!i.length) {
    return null;
  }
  if (i.some((r) => r === undefined)) {
    return;
  }
  const a = i;
  const u = numbersOnly(a.map((r) => r.loss));
  return {
    avg: mean(numbersOnly(a.map((r) => r.avg))),
    loss: mean(u),
    jit: mean(numbersOnly(a.map((r) => r.jit))),
    max: null,
    worst: u.length ? Math.max(...u) : null,
    parts,
  };
}
function cellLevel(t, n) {
  if (t === null && n === null) {
    return -1;
  }
  return Math.max(Severity.latencyTier(t), Severity.packetLossTier(n));
}
function isTotalLossCell(t) {
  return !!t && t.avg === null && t.loss !== null;
}
export { isTotalLossCell };
function cellScore(t) {
  if (isTotalLossCell(t)) {
    return 4400;
  }
  if (!t || t.avg === null) {
    return Infinity;
  }
  return Math.min(t.avg, 400) + (t.loss ?? 0) * 40;
}
function pickCurves(
  t,
  n = {
    maxCurves: 0,
    curvePriority: "default",
  },
  s = [],
) {
  const e = (r, l, f) => {
    const c = r.r?.avg ?? null;
    const m = l.r?.avg ?? null;
    if (c === null) {
      if (m === null) {
        return 0;
      }
      return 1;
    }
    if (m === null) {
      return -1;
    }
    return (c - m) * f;
  };
  const o = (r, l) => s[r.ti]?.[l] ?? "";
  const i = (r) => Number.isFinite(cellScore(r.r));
  const a = {
    default: () => 0,
    "latency-asc": (r, l) => e(r, l, 1),
    "latency-desc": (r, l) => e(r, l, -1),
    name: (r, l) => o(r, "name").localeCompare(o(l, "name")),
    region: (r, l) => o(r, "group").localeCompare(o(l, "group")) || e(r, l, 1),
    "problem-first": (r, l) =>
      Number(i(l)) - Number(i(r)) ||
      (i(r) && i(l) ? cellScore(l.r) - cellScore(r.r) : 0),
  };
  const u = [...t].sort(
    (r, l) => (a[n.curvePriority] ?? a.default)(r, l) || r.ti - l.ti,
  );
  if (n.maxCurves) {
    return {
      ranked: u,
      defaults: [...u.filter(i), ...u.filter((r) => !i(r))].slice(
        0,
        n.maxCurves,
      ),
    };
  }
  return {
    ranked: u,
    defaults: u,
  };
}
const FAILURE_TEXT = {
  observer_timeout: "主控无法连接节点（超时）",
  observer_unreachable: "主控无法连接节点（网络不可达）",
  observer_refused: "主控无法连接节点（连接被拒绝）",
  observer_auth_failed: "节点认证失败",
  schema_invalid: "节点返回数据格式异常",
  config_failed: "探测配置下发失败",
  unsupported_agent: "Agent 版本不支持此探测",
  canceled: "探测已取消",
  node_family_lost: "节点没有该类地址的网络",
  target_family_lost: "目标没有该类地址",
  timeout: "目标无响应",
  refused: "目标拒绝连接",
  dns: "域名解析失败",
  unreachable: "网络不可达",
  tls: "证书校验失败",
  status: "HTTP 状态码不符",
  assertion: "响应内容不符",
  family: "目标没有该类地址",
  no_ipv6: "节点没有 IPv6",
  unsupported: "探针版本不支持此探测",
  config: "探测配置有误",
  error: "探测出错",
};
function failureReason(t) {
  if (t?.state === "observer_failed") {
    return FAILURE_TEXT[t.failureKind ?? ""] ?? "原因未知";
  }
  if (t?.state !== "fresh" || t.packetLossPct !== 100) {
    return null;
  }
  return t.failureMessage || FAILURE_TEXT[t.failureKind ?? ""] || "目标无响应";
}
function isLossyCell(t) {
  return !!t && t.loss !== null && t.loss >= LOSS_WARNING;
}
export { isLossyCell };
function cellSlots(t) {
  return [...t.cells.keys()].sort((n, s) => n - s);
}
function avgScore(t, n, s) {
  const e = cellSlots(t)
    .map((o) => cellScore(cellValue(t, o, n, s)))
    .filter(Number.isFinite);
  if (e.length) {
    return e.reduce((acc, item) => acc + item, 0) / e.length;
  }
  return Infinity;
}
function lossySlots(t, n, s) {
  return cellSlots(t).filter((e) => isLossyCell(cellValue(t, e, n, s)));
}
function avgJitter(t, n, s) {
  return mean(numbersOnly(cellSlots(t).map((e) => cellValue(t, e, n, s)?.jit)));
}
function lastBadSlot(t) {
  for (let n = t.health.length - 1; n >= 0; n--) {
    if ((t.health[n] ?? -1) >= 2) {
      return n;
    }
  }
  return null;
}
function formatLatency(t) {
  if (t == null) {
    return "—";
  }
  if (t >= 100) {
    return String(Math.round(t));
  }
  return String(Math.round(t * 10) / 10);
}
function formatLoss(t) {
  if (t == null) {
    return "—";
  }
  return `${formatPercent(t)}%`;
}
const clockFormat = () =>
  dateFormatter({
    timeZone: BusinessTime.ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
const dayFormat = () =>
  dateFormatter({
    timeZone: BusinessTime.ZONE,
    month: "numeric",
    day: "numeric",
  });
const dayClockFormat = () =>
  dateFormatter({
    timeZone: BusinessTime.ZONE,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
function slotLabel(t, n) {
  const s = t.start + n * t.slotSec;
  const e = s + t.slotSec;
  const o = slotEnd(t, n);
  if (t.slotSec >= 86400 && o >= e) {
    return dayFormat().format(s * 1000);
  }
  return `${dayClockFormat().format(s * 1000)}–${clockFormat().format(o * 1000)}`;
}
function formatFullTime(t, n) {
  const s = t * 1000;
  const e = dateFormatter({
    timeZone: BusinessTime.ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });
  if (e.format(s) === e.format(n)) {
    return clockFormat().format(s);
  }
  return dayClockFormat().format(s);
}
const DEFAULT_REFRESH_MS = 60000;
const REFRESH_GRACE_MS = 20000;
const MIN_REFRESH_MS = 15000;
export { MIN_REFRESH_MS };
function nextRefreshDelay(t, n) {
  if (!t?.refreshSec) {
    return DEFAULT_REFRESH_MS;
  }
  const s = ((t.dataAsOf ?? t.end) + t.refreshSec) * 1000 + REFRESH_GRACE_MS;
  if (s > n) {
    return s - n;
  }
  return MIN_REFRESH_MS;
}
function rangeLabel(t) {
  return (
    {
      "1h": "1 小时",
      "6h": "6 小时",
      "24h": "24 小时",
      "7d": "7 天",
      "30d": "30 天",
    }[t] ?? t
  );
}
function agoLabel(t, n) {
  const s = Math.max(0, Math.round((n - t * 1000) / 60000));
  if (s < 1) {
    return "刚刚";
  }
  if (s < 60) {
    return `${s} 分钟前`;
  }
  if (s < 1440) {
    return `${Math.round(s / 60)} 小时前`;
  }
  return `${Math.round(s / 1440)} 天前`;
}
const { ratio, minMs } = SPIKE_RULE;
function medianOf(t) {
  if (!t.length) {
    return null;
  }
  const n = [...t].sort((s, e) => s - e);
  return n[Math.floor(n.length / 2)];
}
function targetSeries(t, n, s) {
  const map = new Map();
  for (const o of targetLines(t, n)) {
    if (s.cells.has(o.ti)) {
      map.set(o.ti, {
        lat: o.lat,
        loss: o.loss,
        ...(o.retrans
          ? {
              retrans: o.retrans,
            }
          : {}),
        ...(o.skip
          ? {
              skip: o.skip,
            }
          : {}),
        usual: medianOf(numbersOnly(o.lat)),
      });
    }
  }
  return map;
}
const isSpike = (t, n) =>
  n !== null && typeof t === "number" && t > n * ratio && t - n >= minMs;
function buildSlotCurves(t, n, s) {
  const e = slotCount(s);
  const o = Array.from(
    {
      length: e,
    },
    () => ({
      lossSum: 0,
      lossCount: 0,
      spike: false,
      any: false,
    }),
  );
  for (const u of t) {
    const r = Array.from(
      {
        length: e,
      },
      () => ({
        lat: [],
        loss: [],
      }),
    );
    n.t.forEach((l, f) => {
      const c = Math.floor((l - s.start) / s.slotSec);
      if (c < 0 || c >= e) {
        return;
      }
      const m = u.lat[f];
      const p = u.loss[f];
      if (typeof m === "number") {
        r[c].lat.push(m);
      }
      if (typeof p === "number") {
        r[c].loss.push(p);
      }
    });
    r.forEach((l, f) => {
      if (!l.lat.length && !l.loss.length) {
        return;
      }
      const c = o[f];
      c.any = true;
      const m = mean(l.loss);
      if (m !== null) {
        c.lossSum += m;
        c.lossCount += 1;
      }
      if (isSpike(mean(l.lat), u.usual)) {
        c.spike = true;
      }
    });
  }
  const { warning, critical } = Severity.THRESHOLDS.packetLossPct;
  return o.map((u) => {
    if (!u.any || !u.lossCount) {
      return null;
    }
    const r = u.lossSum / u.lossCount;
    if (r >= critical) {
      return 3;
    }
    if (r >= warning) {
      return 2;
    }
    if (u.spike) {
      return 1;
    }
    return 0;
  });
}
function lossBands(t, n) {
  const { warning, critical } = Severity.THRESHOLDS.packetLossPct;
  const o = t.step * 1000;
  const i = [];
  let a = null;
  t.t.forEach((u, r) => {
    for (const [l, f] of n) {
      const c = f.loss[r];
      const lat = f.lat[r];
      const p = typeof c === "number" && c >= warning;
      const E = !p && isSpike(lat, f.usual);
      if (!(!p && !E)) {
        if (!a || r - a.last > 2) {
          a = {
            first: r,
            last: r,
            tis: new Set(),
            worstLoss: null,
            spike: null,
          };
          i.push(a);
        }
        a.last = r;
        a.tis.add(l);
        if (p) {
          a.worstLoss = Math.max(a.worstLoss ?? 0, c);
        } else if (!a.spike || lat - f.usual > a.spike.lat - a.spike.usual) {
          a.spike = {
            ti: l,
            lat,
            usual: f.usual,
          };
        }
      }
    }
  });
  return i
    .map((u) => ({
      from: t.t[u.first] * 1000,
      to: t.t[u.last] * 1000 + o,
      tis: [...u.tis].sort((r, l) => r - l),
      level:
        u.worstLoss !== null
          ? u.worstLoss >= critical
            ? "crit"
            : "warn"
          : "spike",
      worstLoss: u.worstLoss,
      spike: u.worstLoss !== null ? null : u.spike,
    }))
    .reverse();
}
function formatSlotRange(t, n) {
  return `${dayClockFormat().format(t)}–${clockFormat().format(n)}`;
}
function formatSlotTime(t) {
  return dayClockFormat().format(t);
}
function formatSpan(t) {
  const n = Math.max(1, Math.round(t / 60000));
  if (n < 60) {
    return `${n} 分钟`;
  }
  if (n < 1440) {
    return `${Math.floor(n / 60)} 小时${n % 60 ? ` ${n % 60} 分` : ""}`;
  }
  return `${Math.round(n / 1440)} 天`;
}
function sortByIsp(t, n) {
  const i_1_1_CODES = NetworkTargetIsp_.CODES;
  return cellSlots(t).sort(
    (e, o) =>
      i_1_1_CODES.indexOf(n[e].isp) - i_1_1_CODES.indexOf(n[o].isp) || e - o,
  );
}
function averageSeries(t, n) {
  return Array.from(
    {
      length: n,
    },
    (s, e) => mean(numbersOnly(t.map((o) => o[e]))),
  );
}
export {
  failureReason,
  Severity,
  formatSpan,
  buildSlotCurves,
  agoLabel,
  targetLines,
  median,
  nextRefreshDelay,
  LOSS_WARNING,
  formatFullTime,
  parseBoard,
  sameBoardWindow,
  NetworkTargetIsp_ as NetworkTargetIsp,
  DEFAULT_SLOTS,
  combineCells,
  cellSlots,
  avgJitter,
  lossySlots,
  rangeLabel,
  pickCurves,
  formatLatency,
  formatLoss,
  chartPoints,
  lastBadSlot,
  cellLevel,
  avgScore,
  sortByIsp,
  targetSeries,
  lossBands,
  cellValue,
  cellScore,
  formatSlotTime,
  averageSeries,
  commonSkips,
  slotEnd,
  slotLabel,
  formatSlotRange,
};
