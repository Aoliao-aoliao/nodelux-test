import {
  useState,
  useCallback,
  useEffect,
  memo,
  useRef,
  useLayoutEffect,
  Fragment,
  useMemo,
  useId,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { ErrorBoundary, prefKey } from "./runtime";
import {
  LOSS_WARNING,
  DEFAULT_SLOTS,
  NetworkTargetIsp,
  avgScore,
  cellValue,
  cellScore,
  combineCells,
  cellSlots,
  avgJitter,
  lastBadSlot,
  lossySlots,
  isTotalLossCell,
  rangeLabel,
  pickCurves,
  formatLatency,
  formatLoss,
  chartPoints,
  formatSlotTime,
  isLossyCell,
  cellLevel,
  sortByIsp,
  targetSeries,
  lossBands,
  slotCount,
  averageSeries,
  commonSkips,
  slotEnd,
  slotLabel,
  formatSlotRange,
  failureReason,
  Severity,
  formatSpan,
  buildSlotCurves,
  agoLabel,
  targetLines,
  median,
  nextRefreshDelay,
  MIN_REFRESH_MS,
  formatFullTime,
  parseBoard,
  sameBoardWindow,
} from "./nq-board";
import { classifyPacketLoss, QUALITY_THRESHOLDS } from "./node-view";
import "./network-target-isp";
import {
  fetchNqSlotsFor,
  NQ_RANGES,
  fetchNqBoardFor,
  fetchProbeStatuses,
  fetchTcpingAlerts,
  useBootstrap,
  ipInfoAllowed,
  nodeDetailOpen,
  pluginEnabled,
  STREAMING_PLUGIN,
  isPluginDisabledError,
  fetchIpInfo,
  fetchStreamingUnlock,
  fetchMtrBoard,
  setNqQuery,
  fetchNearestMtr,
  nqUrl,
  readNqTab,
  usePageTitle,
  pendingPageData,
  SkelFill,
  NqPageSkeleton,
  useRouter,
  DEFAULT_NQ_RANGE,
  RangeDeniedError,
  fetchNqBoard,
  fetchNqSlots,
} from "./app";
import { StateNote, staleText, ErrorState, StateView } from "./State";
import { readFailureText } from "./http";
import { copyText } from "./clipboard";
import {
  useNqChartOptions,
  colorsFor,
  CHART_LINE_COLORS,
  useNqChart,
  ISP_COLORS,
  useNqDetailChart,
  CHART_PAD,
  useNqContext,
  preloadEcharts,
} from "./nq-charts";
import { Icon } from "./Icon";
import { tooltip, Dialog, toast } from "./ui-core";
import "./format";
import { flagUrl } from "./flag-assets";
import { BAND_MODE_KEY, normalizeBandMode } from "./network-archive";
import {
  GeoAttribution,
  isGeoConflict,
  GEO_CONFLICT_TEXT,
  RISK_LABELS,
} from "./ip-geo";
import { RouteWorkspace } from "./RouteKit";
import "./world-map";
import "./traffic-libs";
import "./shared-utils";
import "./shared-libs";
// 面板自己回的报错都带 errorCode。反向代理、防护页给的 403，面板重启那一会儿的 404，都没有，不能当成「没有权限」「不存在」
const saidByPanel = (error) => typeof error?.payload?.errorCode === "string";
const SORT_OPTIONS = [
  {
    key: "x:all",
    label: "综合",
    sub: "全部线路均值",
    front: true,
  },
  {
    key: "x:last",
    label: "最近丢包",
    sub: `丢包 ≥${LOSS_WARNING}%`,
    front: false,
  },
  {
    key: "x:jit",
    label: "抖动",
    sub: "相邻两次差值",
    front: false,
  },
];
const ispLabel = (n) => NetworkTargetIsp.label(n);
function targetGroups(targets) {
  return [...new Set(targets.map((t) => t.group || "未分组"))];
}
function buildColumns(targets, t) {
  const a = targets
    .map((l, i) => i)
    .filter((l) => !t.group || (targets[l].group || "未分组") === t.group);
  const byIsp = t.mode === "isp";
  const r = (l, nested) => {
    const d = targets[l];
    return {
      kind: "line",
      key: `t:${d.id}`,
      ti: l,
      label: d.name,
      sub: nested
        ? d.group || "未分组"
        : `${d.group || "未分组"} · ${ispLabel(d.isp)}`,
      nested,
    };
  };
  if (!byIsp) {
    return {
      byIsp,
      cols: a.map((l) => r(l, false)),
      lineCount: a.length,
    };
  }
  const s = [];
  for (const l of a) {
    if (!s.includes(targets[l].isp)) {
      s.push(targets[l].isp);
    }
  }
  const c = [];
  for (const l of s) {
    const i = a.filter((d) => targets[d].isp === l);
    c.push({
      kind: "isp",
      key: `isp:${l}`,
      isp: l,
      label: ispLabel(l),
      tis: i,
    });
    if (t.expanded.has(l)) {
      for (const d of i) {
        c.push(r(d, true));
      }
    }
  }
  return {
    byIsp,
    cols: c,
    lineCount: a.length,
  };
}
function columnScore(n, t, a, o) {
  if (t.kind === "line") {
    return cellScore(cellValue(n, t.ti, a, o));
  }
  if (t.kind === "isp") {
    const s = combineCells(n, t.tis, a, o);
    if (s) {
      return cellScore({
        ...s,
        loss: s.worst,
      });
    }
    return Infinity;
  }
  if (t.key === "x:all") {
    const s = combineCells(n, cellSlots(n), a, o);
    if (s) {
      return cellScore(s);
    }
    return Infinity;
  }
  if (t.key === "x:jit") {
    return avgJitter(n, a, o) ?? Infinity;
  }
  const r = lastBadSlot(n);
  if (r === null) {
    return Infinity;
  }
  return n.health.length - r;
}
function sortNodes(n, t, a, mode, r) {
  const s = a.find((i) => i.key === t.key);
  const c = (i) => {
    if (t.key === "name") {
      return i.name;
    }
    if (t.key === "score") {
      return avgScore(i, mode, r);
    }
    if (s) {
      return columnScore(i, s, mode, r);
    }
    return i.order;
  };
  const l = n.map((n_3) => ({
    n: n_3,
    v: c(n_3),
  }));
  l.sort((i, d) => {
    if (i.n.online !== d.n.online) {
      if (i.n.online) {
        return -1;
      }
      return 1;
    }
    let u =
      typeof i.v === "string"
        ? i.v.localeCompare(String(d.v), "zh-CN")
        : i.v - d.v;
    if (Number.isNaN(u)) {
      u = 0;
    }
    if (!t.asc) {
      u = -u;
    }
    if (i.v === Infinity && d.v !== Infinity) {
      return 1;
    }
    if (d.v === Infinity && i.v !== Infinity) {
      return -1;
    }
    return u || i.n.order - d.n.order;
  });
  return l.map((i) => i.n);
}
function healthSummary(nodes, t) {
  const length = t ?? nodes[0]?.health.length ?? DEFAULT_SLOTS;
  const o = nodes.filter((i) => i.online);
  const r = Array.from(
    {
      length,
    },
    (i, d) => {
      const u = o.map((v) => v.health[d]).filter((v) => v != null);
      return {
        n: u.length,
        bad: u.filter((v) => v >= 2).length,
        spike: u.filter((v) => v === 1).length,
      };
    },
  );
  const s = r
    .filter((i) => i.n)
    .map((i) => i.bad)
    .sort((i, d) => i - d);
  const base = s[Math.floor(s.length / 2)] ?? 0;
  const l = Math.max(1, ...r.map((i) => i.bad));
  return r.map((i) => {
    const d = i.bad - base;
    const level = i.n
      ? d >= Math.max(2, i.n * 0.1)
        ? 3
        : d >= 1 || i.spike >= Math.max(2, i.n * 0.15)
          ? 1
          : 0
      : null;
    return {
      ...i,
      base,
      level,
      height: i.n ? 0.3 + 0.7 * (i.bad / l) : 0.3,
    };
  });
}
function winCounts(nodes, t, mode, slots) {
  const common = t.filter((c) =>
    nodes.every((l) => (cellValue(l, c, mode, slots)?.avg ?? null) !== null),
  );
  const wins = new Map(nodes.map((c) => [c.id, 0]));
  for (const c of common) {
    let l = nodes[0];
    for (const i of nodes) {
      if (
        cellScore(cellValue(i, c, mode, slots)) <
        cellScore(cellValue(l, c, mode, slots))
      ) {
        l = i;
      }
    }
    wins.set(l.id, (wins.get(l.id) ?? 0) + 1);
  }
  return {
    common,
    wins,
  };
}
function boardStats(nodes, mode, a) {
  const o = nodes.filter((r) => r.online);
  return {
    total: nodes.length,
    online: o.length,
    offline: nodes.length - o.length,
    lineCount: nodes.reduce((acc, node) => acc + node.cells.size, 0),
    issueLineCount: o.reduce(
      (acc, item) => acc + lossySlots(item, mode, a).length,
      0,
    ),
    // 一条线路都没有丢包数据时，不能说成「无丢包」
    sampled: o.some((r) =>
      cellSlots(r).some(
        (c) => (cellValue(r, c, mode, a)?.loss ?? null) !== null,
      ),
    ),
  };
}
function filterColumns(n, t, a, r) {
  const l = t.trim().toLowerCase();
  const i = r
    ? n.targets
        .map((d, u) => {
          if ((d.group || "未分组") === r) {
            return u;
          }
          return -1;
        })
        .filter((d) => d >= 0)
    : null;
  return n.nodes.filter((d) => {
    if ((!a && !d.online) || (i && !i.some((u) => d.cells.has(u)))) {
      return false;
    }
    return (
      !l ||
      d.name.toLowerCase().includes(l) ||
      d.group.toLowerCase().includes(l) ||
      [...d.cells.keys()].some(
        (u) =>
          n.targets[u].name.toLowerCase().includes(l) ||
          (n.targets[u].group || "").toLowerCase().includes(l),
      )
    );
  });
}
const hasSample = (n) => !!n && (n.avg !== null || n.loss !== null);
function buildBoardModel(
  model,
  t,
  mode,
  slots,
  r = {
    key: "score",
    asc: false,
  },
) {
  return model.nodes
    .filter((c) => c.cells.has(t))
    .map((c) => ({
      node: c,
      r: cellValue(c, t, mode, slots),
    }))
    .sort((c, l) => {
      const i = Number(hasSample(l.r)) - Number(hasSample(c.r));
      if (i) {
        return i;
      }
      if (!hasSample(c.r)) {
        return c.node.order - l.node.order;
      }
      const d = (g) => {
        if (r.key === "score") {
          return cellScore(g);
        }
        if (r.key === "avg" && isTotalLossCell(g)) {
          return Infinity;
        }
        return g?.[r.key] ?? null;
      };
      const u = d(c.r);
      const v = d(l.r);
      if (u === null || v === null) {
        return +(u === null) - +(v === null) || c.node.order - l.node.order;
      }
      return (
        (r.key === "score"
          ? Number(isTotalLossCell(l.r)) - Number(isTotalLossCell(c.r))
          : 0) ||
        (u === v ? 0 : (u < v ? -1 : 1) * (r.asc ? 1 : -1)) ||
        c.node.order - l.node.order
      );
    });
}
const requestCache = new Map();
const CACHE_LIMIT = 60;
function cachedRequest(n, t, a) {
  const o = requestCache.get(n);
  if (o && Date.now() - o.at < t) {
    return o.promise;
  }
  o?.controller.abort();
  const r = {
    controller: new AbortController(),
    at: Date.now(),
    promise: Promise.resolve(),
    done: false,
  };
  r.promise = a(r.controller.signal).then(
    (s) => {
      r.value = s;
      r.done = true;
      return s;
    },
    (s) => {
      if (requestCache.get(n) === r) {
        requestCache.delete(n);
      }
      throw s;
    },
  );
  requestCache.set(n, r);
  if (requestCache.size > CACHE_LIMIT) {
    const s = requestCache.keys().next().value;
    requestCache.get(s)?.controller.abort();
    requestCache.delete(s);
  }
  return r.promise;
}
function cachedValue(n, t) {
  const a = requestCache.get(n);
  if (a && a.done && Date.now() - a.at < t) {
    return a.value;
  }
}
function useCachedRequest(n, t, a, { keepPrevious = false } = {}) {
  const [r, s] = useState(0);
  const [c, l] = useState(() => ({
    data: n ? cachedValue(n, t) : undefined,
    error: null,
    loading: !!n && cachedValue(n, t) === undefined,
  }));
  const i = useCallback(() => {
    if (!n) {
      return;
    }
    const d = requestCache.get(n);
    if (d) {
      d.controller.abort();
      requestCache.delete(n);
    }
    s((u) => u + 1);
  }, [n]);
  useEffect(() => {
    if (!n) {
      l((v) => ({
        data: keepPrevious ? v.data : undefined,
        error: null,
        loading: false,
      }));
      return;
    }
    let d = true;
    const u = cachedValue(n, t);
    l(
      u !== undefined
        ? {
            data: u,
            error: null,
            loading: false,
          }
        : (v) => ({
            data: keepPrevious ? v.data : undefined,
            error: null,
            loading: true,
          }),
    );
    cachedRequest(n, t, a).then(
      (v) =>
        d &&
        l({
          data: v,
          error: null,
          loading: false,
        }),
      (v) =>
        d &&
        l((m) => ({
          data: keepPrevious ? m.data : undefined,
          error: v,
          loading: false,
        })),
    );
    return () => {
      d = false;
    };
  }, [n, t, r]);
  return {
    ...c,
    retry: i,
  };
}
function useStableValue(n, t) {
  const [a, o] = useState(n);
  useEffect(() => {
    if (Object.is(n, a)) {
      return;
    }
    const r = setTimeout(() => o(n), t);
    return () => clearTimeout(r);
  }, [n, a, t]);
  return a;
}
function abortAllRequests() {
  for (const n of requestCache.values()) {
    n.controller.abort();
  }
  requestCache.clear();
}
const SERIES_TTL = 60 * 60000;
const seriesKey = (n, t, a) => `card-series:${n}|${t}|${a}`;
function createSeriesLoader() {
  let n = [];
  let t = false;
  const set = new Set();
  const map_1 = new Map();
  const r = () => new DOMException("卡片曲线请求已取消", "AbortError");
  const s = (l, i) => {
    if (!i.done) {
      i.controller.abort();
      if (requestCache.get(l) === i) {
        requestCache.delete(l);
      }
    }
    map_1.delete(l);
  };
  const c = () => {
    if (!t) {
      for (
        n = n.filter((l) => {
          if (l.signal.aborted) {
            l.reject(r());
            return false;
          }
          return true;
        });
        set.size < 2 && n.length;
      ) {
        const l = n[0];
        const i = n
          .filter((m) => m.range === l.range && m.end === l.end)
          .slice(0, 12);
        const d = new Set(i);
        n = n.filter((m) => !d.has(m));
        const u = new AbortController();
        set.add(u);
        const v = () => {
          if (i.every((m) => m.signal.aborted)) {
            u.abort();
          }
        };
        i.forEach((m) => m.signal.addEventListener("abort", v));
        fetchNqSlotsFor(
          i.map((m) => m.sid),
          l.range,
          l.end,
          u.signal,
        )
          .then(
            (m) => {
              const g = new Map(m.nodes.map((y) => [y.sid, y]));
              for (const y of i) {
                const f = g.get(y.sid);
                if (u.signal.aborted || y.signal.aborted) {
                  y.reject(r());
                } else if (f) {
                  y.resolve({
                    v: m.v,
                    range: m.range,
                    start: m.start,
                    end: m.end,
                    step: m.step,
                    t: m.t,
                    ...f,
                  });
                } else {
                  y.reject(new Error("曲线响应缺少节点"));
                }
              }
            },
            (m) => i.forEach((g) => g.reject(m)),
          )
          .finally(() => {
            i.forEach((m) => m.signal.removeEventListener("abort", v));
            set.delete(u);
            c();
          });
      }
    }
  };
  return {
    load(l, range, end) {
      const u = seriesKey(l, range, end);
      const v = cachedRequest(
        u,
        SERIES_TTL,
        (signal) =>
          new Promise((resolve, reject) => {
            if (t) {
              reject(r());
              return;
            }
            n.push({
              sid: l,
              range,
              end,
              signal,
              resolve,
              reject,
            });
            queueMicrotask(c);
          }),
      );
      map_1.set(u, requestCache.get(u));
      return v;
    },
    retain(l, i, d) {
      const u = new Set(l.map((v) => seriesKey(v, i, d)));
      for (const [v, m] of map_1) {
        if (!u.has(v)) {
          s(v, m);
        }
      }
    },
    dispose() {
      t = true;
      for (const [l, i] of map_1) {
        s(l, i);
      }
      for (const l of n) {
        l.reject(r());
      }
      n = [];
      for (const l of set) {
        l.abort();
      }
    },
  };
}
const MIN_NAME_W = 180;
const MAX_NAME_W = 240;
const NAME_PAD = 80;
const HEALTH_CELL = 8;
const HEALTH_GAP = 2;
const healthW = 24 * HEALTH_CELL + 23 * HEALTH_GAP + 50;
const colW = 112;
const MIN_INFO_W = 128;
const COL_PAD = 64;
function nameWidth(n) {
  return Math.round(Math.max(MIN_NAME_W, Math.min(MAX_NAME_W, n + NAME_PAD)));
}
function fitColumns(total, nameW, a, o) {
  const r = nameW + healthW;
  let infoCount = 0;
  while (infoCount < o && total - r - (a + infoCount + 1) * colW >= 0) {
    infoCount++;
  }
  const c = a + infoCount;
  const l = total - r - c * colW;
  if (l <= 0 || !c) {
    return {
      nameW,
      healthW,
      colW,
      extra: 0,
      infoCount,
      total: r + c * colW,
      remainder: 0,
    };
  }
  const extra = Math.min(MIN_INFO_W, Math.floor(l / c));
  if (extra === MIN_INFO_W) {
    return {
      nameW,
      healthW,
      colW,
      extra,
      infoCount,
      total: r + c * (colW + extra),
      remainder: 0,
    };
  }
  return {
    nameW,
    healthW,
    colW,
    extra,
    infoCount,
    total,
    remainder: l - extra * c,
  };
}
function visibleColumns(n, t, a, o, r) {
  const s = colW + COL_PAD;
  const c = t + healthW;
  const set = new Set();
  let i = a.length + o;
  for (const d of a) {
    if (r.get(d.isp)) {
      set.add(d.isp);
      i += d.lines;
    }
  }
  for (const d of a) {
    if (!(r.has(d.isp) || d.lines < 2 || c + (i + d.lines) * s > n)) {
      set.add(d.isp);
      i += d.lines;
    }
  }
  return set;
}
function groupColumns(n, targets) {
  const map = new Map();
  for (const r of n) {
    const s = targets[r];
    if (!s) {
      continue;
    }
    const c = s.group || "未分组";
    let l = map.get(c);
    if (!l) {
      l = new Set();
      map.set(c, l);
    }
    l.add(s.isp);
  }
  const o = [...map.entries()].filter(([, r]) => r.size >= 2).map(([r]) => r);
  if (o.length >= 2) {
    return o;
  }
  return [];
}
const boardTooltip = {
  show(n, clientX, clientY, o) {
    tooltip.show(
      n,
      new MouseEvent("pointermove", {
        clientX,
        clientY,
      }),
      {
        variant: "node",
        node: <div className="nqb nqb-tip-content">{o}</div>,
      },
      {
        followCursor: true,
      },
    );
  },
  hide() {
    tooltip.close();
  },
};
const OverviewCards = memo(function (t) {
  const [a, o] = useState(t.query !== "");
  const r = useRef(null);
  useLayoutEffect(() => {
    if (a) {
      r.current?.focus();
    }
  }, [a]);
  const s = useRef(null);
  const c = useRef(null);
  const l = t.fleet.length || DEFAULT_SLOTS;
  const i = (clientX) => {
    const v = s.current.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(l - 1, Math.floor(((clientX - v.left) / v.width) * l)),
    );
  };
  const d = (u, v) => {
    const m = t.fleet[v];
    if (m) {
      boardTooltip.show(
        u.currentTarget,
        u.clientX,
        u.clientY,
        <>
          <b>{t.slotLabel(v)}</b>
          <div className={m.bad > m.base ? "bad" : undefined}>
            {m.n ? `${m.bad} 台丢包，平时 ${m.base} 台` : "无数据"}
          </div>
          {m.spike ? (
            <div>
              {m.spike}
              {" 台延迟突增"}
            </div>
          ) : null}
          <div className="k">
            {c.current ? "松开停在此时段" : "按住拖动可回看"}
          </div>
        </>,
      );
    }
  };
  return (
    <div className="glass-card nqb-card">
      <div className="nqb-top">
        <div className="nqb-title">
          <i className="nqb-live" aria-hidden="true" />
          网络质量
        </div>
        <div className="nqb-fleet">
          <button
            type="button"
            className="nqb-play"
            aria-label={t.replay?.playing ? "暂停回放" : "回放"}
            data-tooltip={t.replay?.playing ? "暂停回放" : "回放"}
            onClick={t.onTogglePlay}
            onPointerEnter={t.onScrubIntent}
          >
            <Icon name={t.replay?.playing ? "pause" : "start"} />
          </button>
          <div
            ref={s}
            className="nqb-fleet-bar"
            role="slider"
            aria-label="全网走势，可回看任一时段"
            aria-valuemin={0}
            aria-valuemax={l - 1}
            aria-valuenow={t.replay?.k ?? l - 1}
            tabIndex={0}
            onPointerEnter={t.onScrubIntent}
            onPointerDown={(u) => {
              const start = i(u.clientX);
              c.current = {
                start,
                moved: false,
                wasPinned: !!t.replay?.pinned && t.replay.k === start,
              };
              u.currentTarget.setPointerCapture(u.pointerId);
              t.onScrub(start, true);
              d(u, start);
            }}
            onPointerMove={(u) => {
              const v = i(u.clientX);
              if (c.current) {
                if (v !== c.current.start) {
                  c.current.moved = true;
                }
                if (v !== t.replay?.k) {
                  t.onScrub(v, true);
                }
              }
              d(u, v);
            }}
            onPointerUp={() => {
              if (c.current && !c.current.moved && c.current.wasPinned) {
                t.onReplayEnd();
              }
              c.current = null;
            }}
            onPointerLeave={() => {
              if (!c.current) {
                boardTooltip.hide();
              }
            }}
            onKeyDown={(u) => {
              if (u.key === "Enter" || u.key === " ") {
                u.preventDefault();
                t.onTogglePlay();
              }
            }}
          >
            {t.fleet.map((u, v) => (
              <i
                className={[
                  u.level === null ? "" : `l${u.level}`,
                  t.replay?.k === v ? "cur" : "",
                ].join(" ")}
                style={{
                  height: `${Math.round(u.height * 100)}%`,
                }}
                key={v}
              />
            ))}
          </div>
          <div className="nqb-when">
            {t.replay ? (
              <span className="nqb-when-chip">
                <b>{t.replayLabel}</b>
                <button type="button" onClick={t.onReplayEnd}>
                  回到现在
                </button>
              </span>
            ) : (
              <span>{t.rangeText}</span>
            )}
          </div>
        </div>
        {t.hasData ? (
          <div className="nqb-sum">
            <span>
              <b>{t.online}</b>/{t.total}
              {" 在线"}
            </span>
            <span className="sep">·</span>
            <span>
              <b>{t.lines}</b>
              {" 条线路"}
            </span>
            {t.issues || t.onlyIssues ? (
              <>
                <span className="sep">·</span>
                <button
                  type="button"
                  className={`nqb-issue${t.onlyIssues ? " on" : ""}`}
                  aria-pressed={t.onlyIssues}
                  onClick={t.onToggleIssues}
                >
                  <Icon name="warning" />
                  {t.issues}
                  {" 条丢包"}
                </button>
              </>
            ) : t.sampled ? (
              <>
                <span className="sep">·</span>
                <span className="nqb-issue ok">
                  <Icon name="success" />
                  无丢包
                </span>
              </>
            ) : null}
          </div>
        ) : (
          <div className="nqb-sum" aria-hidden="true">
            <span>—</span>
          </div>
        )}
        <div className="nqb-right">
          <button
            type="button"
            className="ds-button"
            data-shape="square"
            aria-label="搜索"
            data-tooltip="搜索"
            onClick={() => {
              o(true);
              if (a) {
                r.current?.focus();
              }
            }}
          >
            <Icon name="search" />
          </button>
          <input
            ref={r}
            className={`nqb-search${a ? " open" : ""}`}
            placeholder="节点、线路、分组"
            aria-label="搜索节点、线路或分组"
            value={t.query}
            onChange={(u) => t.onQuery(u.target.value)}
            onBlur={() => {
              if (!t.query) {
                o(false);
              }
            }}
          />
          <div
            className="ds-segmented nqb-seg"
            role="group"
            aria-label="时间范围"
          >
            {NQ_RANGES.map((u) => (
              <button
                type="button"
                aria-pressed={u === t.range}
                disabled={t.deniedRanges.has(u)}
                data-tooltip={t.deniedRanges.get(u)}
                onClick={() => t.onRange(u)}
                key={u}
              >
                {rangeLabel(u)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`ds-button nqb-peak${t.peak ? " on" : ""}`}
            aria-pressed={t.peak}
            aria-label="晚高峰"
            disabled={!t.peakSupported}
            data-tooltip={
              t.peakSupported
                ? `仅统计北京时间 ${t.peakHours[0]}:00–${t.peakHours[1]}:00`
                : "小时数据保留不足 30 天，无法统计晚高峰"
            }
            onClick={t.onPeak}
          >
            <Icon name="peak-hours" />
            <span className="nqb-peak-text">晚高峰</span>
          </button>
        </div>
      </div>
    </div>
  );
});
const CARD_BATCH = 24;
function useVisibleCards(n, rows) {
  const [near, o] = useState([]);
  const [visible, s] = useState([]);
  const [shown, l] = useState(!document.hidden);
  const i = rows.map((d) => d.id).join("|");
  useEffect(() => {
    const d = () => l(!document.hidden);
    document.addEventListener("visibilitychange", d);
    return () => document.removeEventListener("visibilitychange", d);
  }, []);
  useEffect(() => {
    const set = new Set();
    const set_1 = new Set();
    const v = () => {
      s([...set_1]);
      o(
        rows
          .filter((f) => set.has(f.id))
          .sort((f, b) => Number(set_1.has(b.id)) - Number(set_1.has(f.id)))
          .slice(0, Math.max(CARD_BATCH, set_1.size * 2))
          .map((f) => f.id),
      );
    };
    const m = (f, rootMargin) =>
      new IntersectionObserver(
        (k) => {
          for (const S of k) {
            const q = S.target.dataset.sid;
            if (S.isIntersecting) {
              f.add(q);
            } else {
              f.delete(q);
            }
          }
          v();
        },
        {
          rootMargin,
        },
      );
    const g = m(set, `${window.innerHeight}px 0px`);
    const y = m(set_1, "0px");
    for (const f of n.current.querySelectorAll("[data-sid]")) {
      g.observe(f);
      y.observe(f);
    }
    return () => {
      g.disconnect();
      y.disconnect();
    };
  }, [i]);
  return {
    near,
    visible,
    shown,
  };
}
function useCardSeries(board, near, visible, shown) {
  const [states, s] = useState(() => new Map());
  const c = useRef(null);
  const l = useRef(new Map());
  const i = useRef(new Set());
  const d = useRef(new Set());
  i.current = new Set(shown ? near : []);
  useEffect(() => {
    if (!shown) {
      return;
    }
    const g = createSeriesLoader();
    c.current = g;
    return () => {
      g.dispose();
      c.current = null;
      l.current.clear();
      d.current.clear();
    };
  }, [shown]);
  const u = near.join("|");
  const v = visible.join("|");
  useEffect(() => {
    if (!shown || !c.current) {
      return;
    }
    const c_current = c.current;
    const y = new Set(visible);
    const f = new Set(near);
    c_current.retain(near, board.range, board.end);
    for (const b of l.current.keys()) {
      if (!f.has(b)) {
        l.current.delete(b);
      }
    }
    s((b) => new Map([...b].filter(([k]) => f.has(k))));
    for (const b of near) {
      const k = l.current.get(b);
      const S = !d.current.has(b);
      if (k?.board === board || (!S && k?.range === board.range && !y.has(b))) {
        continue;
      }
      const q = {
        board,
        range: board.range,
        end: board.end,
      };
      l.current.set(b, q);
      s((M) =>
        new Map(M).set(b, {
          data:
            M.get(b)?.data?.range === board.range ? M.get(b)?.data : undefined,
          loading: true,
          error: null,
        }),
      );
      c_current.load(b, board.range, board.end).then(
        (M) => {
          if (!(
            c.current !== c_current ||
            l.current.get(b) !== q ||
            !i.current.has(b)
          )) {
            s((N) =>
              new Map(N).set(b, {
                data: M,
                loading: false,
                error: null,
              }),
            );
          }
        },
        (M) => {
          if (!(
            M.name === "AbortError" ||
            c.current !== c_current ||
            l.current.get(b) !== q ||
            !i.current.has(b)
          )) {
            s((N) => {
              const $ = N.get(b)?.data;
              return new Map(N).set(b, {
                data: $?.range === board.range ? $ : undefined,
                loading: false,
                error: M,
              });
            });
          }
        },
      );
    }
    d.current = f;
  }, [board, u, v, shown]);
  const m = useCallback(
    (g) => {
      const c_current = c.current;
      if (!c_current || !i.current.has(g)) {
        return;
      }
      const f = {
        board,
        range: board.range,
        end: board.end,
      };
      l.current.set(g, f);
      s((b) =>
        new Map(b).set(g, {
          data:
            b.get(g)?.data?.range === board.range ? b.get(g)?.data : undefined,
          loading: true,
          error: null,
        }),
      );
      c_current.load(g, board.range, board.end).then(
        (b) => {
          if (!(
            c.current !== c_current ||
            l.current.get(g) !== f ||
            !i.current.has(g)
          )) {
            s((k) =>
              new Map(k).set(g, {
                data: b,
                loading: false,
                error: null,
              }),
            );
          }
        },
        (b) => {
          if (!(
            b.name === "AbortError" ||
            c.current !== c_current ||
            l.current.get(g) !== f ||
            !i.current.has(g)
          )) {
            s((k) => {
              const S = k.get(g)?.data;
              return new Map(k).set(g, {
                data: S?.range === board.range ? S : undefined,
                loading: false,
                error: b,
              });
            });
          }
        },
      );
    },
    [board],
  );
  return {
    states,
    retry: m,
  };
}
function CardGrid({
  rows,
  board,
  mode,
  slots,
  peak,
  choices,
  emptyText,
  onOpen,
}) {
  const i = useRef(null);
  const { near, visible, shown } = useVisibleCards(i, rows);
  const { states, retry } = useCardSeries(board, near, visible, shown);
  const y = new Set(shown ? near : []);
  return (
    <div ref={i} className="nqc-container">
      {rows.length ? (
        <div className="nqc-grid">
          {rows.map((f) => (
            <NodeCard
              node={f}
              board={board}
              mode={mode}
              slots={slots}
              peak={peak}
              active={y.has(f.id)}
              resource={states.get(f.id)}
              choices={choices}
              onOpen={onOpen}
              onRetry={retry}
              key={f.id}
            />
          ))}
        </div>
      ) : (
        <div className="nqb-empty">{emptyText}</div>
      )}
    </div>
  );
}
function NodeCard({
  node,
  board,
  mode,
  slots,
  peak,
  active,
  resource,
  choices,
  onOpen,
  onRetry,
}) {
  const [u, v] = useState(
    () =>
      choices.current.get(node.id) ?? {
        eyes: new Map(),
        solo: null,
      },
  );
  const [hover, g] = useState(null);
  const canOpen = nodeDetailOpen(useBootstrap());
  const y = useNqChartOptions();
  const f = combineCells(node, cellSlots(node), mode, slots);
  const b = cellSlots(node).map((E) => ({
    ti: E,
    target: board.targets[E],
    r: cellValue(node, E, mode, slots),
  }));
  const colorSlots = useMemo(
    () => colorsFor(cellSlots(node), board.targets),
    [node, board.targets],
  );
  const { ranked, defaults } = pickCurves(b, y, board.targets);
  const M = new Set(defaults.map((E) => E.target.id));
  const N = b.some((E) => E.target.id === u.solo) ? u.solo : null;
  const $ = (E) => u.eyes.get(E) ?? M.has(E);
  const L = (E) => {
    if (N) {
      return E === N;
    }
    return $(E);
  };
  const T = (E) => {
    choices.current.set(node.id, E);
    v(E);
  };
  const selected = ranked.filter((E) => L(E.target.id)).map((E) => E.ti);
  const I = b.find((E) => E.target.id === N)?.target.name;
  return (
    <article
      data-sid={node.id}
      className="nqc-card surface-tile"
      tabIndex={0}
      aria-label={`查看 ${node.name} 网络详情`}
      onClick={() => onOpen(node.id)}
      onKeyDown={(E) => {
        if (
          E.target === E.currentTarget &&
          (E.key === "Enter" || E.key === " ")
        ) {
          E.preventDefault();
          onOpen(node.id);
        }
      }}
    >
      <header className="nqc-head">
        <span
          className={`nqc-online${node.online ? " on" : ""}`}
          aria-label={node.online ? "在线" : "离线"}
        />
        {node.country?.flag ? (
          <img
            className="nqb-flag"
            src={flagUrl(node.country?.code) ?? undefined}
            alt={node.country?.name}
            loading="lazy"
          />
        ) : null}
        <div className="nqc-identity">
          <a
            href={
              canOpen ? `/stats/${encodeURIComponent(node.id)}` : undefined
            }
            onClick={(E) => {
              if (canOpen) {
                E.stopPropagation();
              }
            }}
            data-tooltip={node.name}
          >
            {node.name}
          </a>
          <span data-tooltip={node.group}>{node.group}</span>
        </div>
        <div className="nqc-side">
          <div className="nqc-summary">
            {"综合 "}
            <b className={isTotalLossCell(f) ? "nqc-critical" : undefined}>
              {f === undefined
                ? "…"
                : isTotalLossCell(f)
                  ? "无响应"
                  : formatLatency(f?.avg)}
            </b>
            {f?.avg != null ? " ms" : ""}
            {(f?.loss ?? 0) >= 0.1 ? (
              <span>
                {" · 丢包 "}
                {formatLoss(f.loss)}
              </span>
            ) : null}
          </div>
          {N || selected.length < b.length || u.eyes.size > 0 ? (
            <div className="nqc-status" onClick={(E) => E.stopPropagation()}>
              {N ? (
                <>
                  <span data-tooltip={I}>
                    {"仅显示 "}
                    {I}
                  </span>
                  <button
                    type="button"
                    className="nqd-link"
                    onClick={() =>
                      T({
                        ...u,
                        solo: null,
                      })
                    }
                  >
                    显示全部
                  </button>
                </>
              ) : (
                <>
                  <span>
                    {"已显示 "}
                    {selected.length}
                    {" / "}
                    {b.length}
                    {" 条线路"}
                  </span>
                  {u.eyes.size > 0 ? (
                    <button
                      type="button"
                      className="nqd-link"
                      onClick={() =>
                        T({
                          eyes: new Map(),
                          solo: null,
                        })
                      }
                    >
                      恢复默认
                    </button>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
          {resource?.error && resource?.data ? (
            <div className="nqc-status" onClick={(E) => E.stopPropagation()}>
              <StateNote
                note="failed"
                subject="曲线"
                failedText={staleText(resource.error)}
                onRetry={() => onRetry(node.id)}
              />
            </div>
          ) : null}
        </div>
      </header>
      {active ? (
        <div className="nqc-body">
          <div className="nqc-legends" onClick={(E) => E.stopPropagation()}>
            {ranked.map(({ ti, target, r }) => (
              <div
                className="nqc-legend surface-tile"
                onPointerEnter={() => g(target.id)}
                onPointerLeave={() => g(null)}
                data-solo={N === target.id}
                data-muted={!!N && N !== target.id}
                data-hidden={!$(target.id) && N !== target.id}
                style={{
                  "--line-color": CHART_LINE_COLORS[colorSlots.get(ti)],
                }}
                key={target.id}
              >
                <div className="nqc-legend-top">
                  <button
                    type="button"
                    className="nqc-line-name"
                    aria-pressed={N === target.id}
                    data-tooltip={`${target.name} · ${N === target.id ? "显示全部线路" : "仅显示此线路"}`}
                    onClick={() =>
                      T({
                        ...u,
                        solo: N === target.id ? null : target.id,
                      })
                    }
                  >
                    {target.name}
                  </button>
                  <button
                    type="button"
                    className="nqc-eye"
                    aria-label={L(target.id) ? "隐藏此线路" : "显示此线路"}
                    data-tooltip={L(target.id) ? "隐藏此线路" : "显示此线路"}
                    aria-pressed={L(target.id)}
                    onClick={() => {
                      const eyes = new Map(u.eyes).set(
                        target.id,
                        !L(target.id),
                      );
                      T({
                        eyes,
                        solo: null,
                      });
                    }}
                  >
                    <Icon
                      name={L(target.id) ? "visible" : "hidden"}
                      size="sm"
                    />
                  </button>
                </div>
                <div className="nqc-reading">
                  <span
                    className={`nqc-latency${isTotalLossCell(r) ? " nqc-critical" : ""}`}
                  >
                    {r === undefined
                      ? "…"
                      : isTotalLossCell(r)
                        ? "无响应"
                        : formatLatency(r?.avg)}
                    {r?.avg != null ? <small>ms</small> : null}
                  </span>
                  {r?.loss != null ? (
                    <span
                      className="nqc-loss"
                      data-severity={classifyPacketLoss(r.loss)}
                    >
                      {"丢包 "}
                      {formatLoss(r.loss)}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {resource?.data ? (
            <CardChart
              data={resource.data}
              board={board}
              selected={selected}
              colorSlots={colorSlots}
              peak={peak}
              hover={hover}
              tooltipLimit={y.tooltipLimit}
            />
          ) : resource?.error ? (
            <div
              className="nqc-placeholder"
              onClick={(E) => E.stopPropagation()}
            >
              <ErrorState
                error={resource.error}
                fallbackTitle="曲线加载失败"
                size="compact"
                onRetry={() => onRetry(node.id)}
              />
            </div>
          ) : (
            <div
              className="nqc-placeholder nqc-chart-skeleton"
              aria-label="曲线加载中"
            />
          )}
        </div>
      ) : (
        <div className="nqc-body-skeleton" aria-hidden="true" />
      )}
    </article>
  );
}
function CardChart({
  data,
  board,
  selected,
  colorSlots,
  peak,
  hover,
  tooltipLimit,
}) {
  const l = selected.join("|");
  const { series, options } = useMemo(() => {
    const m = new Map(data.lines.map((b) => [b.id, b]));
    const g = selected.flatMap((b) => {
      const target = board.targets[b];
      const line = m.get(target.id);
      if (line) {
        return [
          {
            target,
            line,
            color: CHART_LINE_COLORS[colorSlots.get(b)],
          },
        ];
      }
      return [];
    });
    const y = g.map(({ target, line, color }) => ({
      id: target.id,
      name: target.name,
      color,
      points: chartPoints(data.t, line.lat, line.loss, line.skip),
    }));
    const f = data.t.map((b, k) => {
      const S = g.flatMap(({ line }) => {
        if (line.lossPeak[k] == null) {
          return [];
        }
        return [line.lossPeak[k]];
      });
      return [b * 1000, S.length ? Math.max(...S) : null];
    });
    return {
      series: y,
      options: {
        peak: peak && board.peakSupported !== false ? board.peak : null,
        card: {
          from: data.start * 1000,
          to: data.end * 1000,
          lossMax: f,
          tooltip: (b) => {
            if (!data.t.length || !g.length) {
              return null;
            }
            const k = Math.min(
              data.t.length - 1,
              Math.max(0, Math.round((b / 1000 - data.t[0]) / data.step)),
            );
            const S = tooltipLimit ? g.slice(0, tooltipLimit) : g;
            return {
              variant: "node",
              node: (
                <div className="nqb nqc-tooltip">
                  <div className="text-theme-secondary">
                    {formatSlotTime(data.t[k] * 1000)}
                  </div>
                  {S.map(({ target, line, color }) => {
                    const $ = line.lat[k] ?? null;
                    const L = line.loss[k] ?? null;
                    return (
                      <div key={target.id}>
                        <span className="nqb-chart-swatch" data-color={color} />
                        {target.name}
                        {"　"}
                        <b>
                          {$ === null
                            ? L === null
                              ? "—"
                              : "无响应"
                            : `${formatLatency($)} ms`}
                        </b>
                        {L !== null && L >= QUALITY_THRESHOLDS.loss.warning ? (
                          <span
                            className="nqc-loss"
                            data-severity={classifyPacketLoss(L)}
                          >
                            {" · 丢包 "}
                            {formatLoss(L)}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                  {S.length < g.length ? (
                    <div className="text-theme-secondary">
                      {"另 "}
                      {g.length - S.length}
                      {" 条"}
                    </div>
                  ) : null}
                </div>
              ),
            };
          },
        },
      },
    };
  }, [
    data,
    board.targets,
    board.peak,
    board.peakSupported,
    l,
    colorSlots,
    peak,
    tooltipLimit,
  ]);
  const u = series.findIndex((m) => m.id === hover);
  const v = useNqChart(series, {
    ...options,
    highlight: u < 0 ? null : u,
  });
  return <div ref={v} className="nqc-chart" />;
}
const latencyTier = (n) => {
  if (n == null) {
    return -1;
  }
  if (n < 5) {
    return 0;
  }
  if (n < 15) {
    return 1;
  }
  if (n < 30) {
    return 2;
  }
  return 3;
};
function LineCell({ r }) {
  if (r === undefined) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms none">…</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  if (isTotalLossCell(r)) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms">无响应</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  if (!r || r.avg === null) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms none">—</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  const t = r.loss ?? 0;
  return (
    <div className="nqb-cell">
      <span className="nqb-ms">
        {formatLatency(r.avg)}
        <small>ms</small>
      </span>
      <span
        className={`nqb-sub${isLossyCell(r) ? " hot" : t < 0.1 ? " hidden" : ""}`}
      >
        {t >= 0.1 ? `丢包 ${formatLoss(t)}` : "·"}
      </span>
    </div>
  );
}
function GroupCell({ g }) {
  if (g === undefined) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms none">…</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  if (isTotalLossCell(g)) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms">无响应</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  if (!g || g.avg === null) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms none">—</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  const t = g.parts.filter((a) => a !== null);
  return (
    <div className="nqb-cell">
      <span className="nqb-ms">
        {formatLatency(g.avg)}
        <small>ms</small>
      </span>
      <span className="nqb-dots">
        {t.slice(0, 6).map((a, o) => (
          <i
            className={
              a && (a.avg !== null || a.loss !== null)
                ? `t${cellLevel(a.avg, a.loss)}`
                : ""
            }
            key={o}
          />
        ))}
        {t.length > 6 ? `+${t.length - 6}` : null}
        {g.worst !== null && g.worst >= 3 ? (
          <span className="nqb-sub hot">
            {" "}
            {formatLoss(g.worst)}
          </span>
        ) : null}
      </span>
    </div>
  );
}
function cellInfo(node, t, ctx) {
  if (t.kind === "line") {
    const r = cellValue(node, t.ti, ctx.mode, ctx.slots);
    return {
      tier: r ? cellLevel(r.avg, r.loss) : -1,
      hot: ctx.onlyIssues && isLossyCell(r),
      body: <LineCell r={r} />,
    };
  }
  if (t.kind === "isp") {
    const g_2 = combineCells(node, t.tis, ctx.mode, ctx.slots);
    return {
      tier: g_2 ? cellLevel(g_2.avg, g_2.worst) : -1,
      hot: ctx.onlyIssues && !!g_2 && (g_2.worst ?? 0) >= 3,
      body: <GroupCell g={g_2} />,
    };
  }
  if (t.key === "x:all") {
    const r = combineCells(node, cellSlots(node), ctx.mode, ctx.slots);
    return {
      tier: r ? cellLevel(r.avg, r.loss) : -1,
      hot: false,
      body: <LineCell r={r} />,
    };
  }
  if (t.key === "x:jit") {
    const r = avgJitter(node, ctx.mode, ctx.slots);
    return {
      tier: -1,
      hot: false,
      body: (
        <div className={`nqb-cell t${latencyTier(r)}`}>
          <span className={`nqb-ms${r === null ? " none" : ""}`}>
            {formatLatency(r)}
            {r === null ? null : <small>ms</small>}
          </span>
          <span className="nqb-sub hidden">·</span>
        </div>
      ),
    };
  }
  const o = lastBadSlot(node);
  const known = node.health.some((r) => r !== null);
  return {
    tier: -1,
    hot: false,
    body: (
      <div className="nqb-cell">
        <span className={`nqb-ms${o === null ? " none" : ""} nq-weight-500`}>
          {o !== null ? ctx.slotAgo(o) : known ? "无" : "—"}
        </span>
        <span className="nqb-sub">
          {o !== null
            ? `${ctx.slotTime(o)} 起`
            : known
              ? "统计时段内"
              : "没有数据"}
        </span>
      </div>
    ),
  };
}
const HealthStrip = memo(function ({ health, replayK, peak, peakSlots }) {
  return (
    <div className="nqb-health" aria-hidden="true">
      {health.map((s, c) => (
        <i
          data-k={c}
          className={[
            s === null ? "" : `l${s}`,
            replayK === c ? "cur" : "",
            peak && !peakSlots[c] ? "dim" : "",
          ].join(" ")}
          key={c}
        />
      ))}
    </div>
  );
});
function NodeName({ node, picked }) {
  return (
    <div className="nqb-node">
      <span
        className={`nqb-pick${picked ? " on" : ""}`}
        role="checkbox"
        aria-checked={picked}
        aria-label={`对比 ${node.name}`}
        data-pick
      />
      {node.country?.flag ? (
        <img
          className="nqb-flag"
          src={flagUrl(node.country?.code) ?? undefined}
          alt=""
          loading="lazy"
        />
      ) : (
        <span className="nq-width-18px-flex-none" />
      )}
      <div className="nqb-node-text">
        <div className="nqb-node-name" data-tooltip={node.name}>
          {node.name}
        </div>
        <div className="nqb-node-meta">{node.group}</div>
      </div>
      {node.online ? null : <span className="nqb-offline">离线</span>}
    </div>
  );
}
const columnClip = (clipPrefix, t) => ({
  "--nqb-column-clip": `url(#${clipPrefix}-${t})`,
});
const BoardRow = memo(function ({
  node,
  cols,
  ctx,
  picked,
  active,
  clipPrefix,
}) {
  return (
    <tr
      className={[
        active ? "is-active" : "",
        node.online ? "" : "is-offline",
      ].join(" ")}
      tabIndex={0}
      data-id={node.id}
    >
      <td className="lock lock1">
        <NodeName node={node} picked={picked} />
      </td>
      <td className="lock lock2">
        <HealthStrip
          health={node.health}
          replayK={ctx.replayK}
          peak={ctx.peak}
          peakSlots={ctx.peakSlots}
        />
      </td>
      {cols.map((l, i) => {
        const d = cellInfo(node, l, ctx);
        const u = l.kind === "line" && l.nested;
        return (
          <td
            className={[
              "act",
              d.tier >= 0 ? `t${d.tier}` : "",
              u ? "nested" : "",
            ].join(" ")}
            style={columnClip(clipPrefix, i)}
            key={l.key}
          >
            {d.hot ? (
              <div className="nqb-hot nq-radius-7px-margin-0-5px-padding-0-5px">
                {d.body}
              </div>
            ) : (
              d.body
            )}
          </td>
        );
      })}
    </tr>
  );
});
function ColumnHeader({
  col,
  sort,
  expanded,
  onSort,
  onToggleExpand,
  onTarget,
  clipPrefix,
  index,
}) {
  const i = sort.key === col.key;
  const d = col.kind === "isp" ? `${col.tis.length} 条线路` : col.sub;
  return (
    <th
      className={[
        "act",
        i ? "is-sorted" : "",
        i && sort.asc ? "is-asc" : "",
        col.kind === "isp" ? "is-group" : "",
      ].join(" ")}
      data-tooltip={col.label}
      aria-sort={i ? (sort.asc ? "ascending" : "descending") : undefined}
      style={columnClip(clipPrefix, index)}
    >
      <div className="nqb-th">
        <div className="nqb-th-main">
          <span className="nqb-sort" onClick={() => onSort(col.key)}>
            {col.label}
            {i && (
              <>
                {" "}
                <Icon
                  name={sort.asc ? "sort-asc" : "sort-desc"}
                  tone="accent"
                />
              </>
            )}
          </span>
          {col.kind === "line" && !col.nested ? (
            <button
              type="button"
              className="nqb-expand"
              aria-label="跨节点对比"
              data-tooltip="跨节点对比"
              onClick={() => onTarget(col.ti)}
            >
              <Icon name="compare" size="xs" />
            </button>
          ) : null}
          {col.kind === "isp" ? (
            <button
              type="button"
              className="nqb-expand"
              aria-expanded={expanded.has(col.isp)}
              onClick={() => onToggleExpand(col.isp)}
            >
              {expanded.has(col.isp) ? "收起" : "展开"}
            </button>
          ) : null}
        </div>
        <span className="nqb-th-sub">{d}</span>
      </div>
    </th>
  );
}
function QualityBoard(n) {
  const t = useRef(null);
  const a = useRef(null);
  const o = useRef(null);
  const clipPrefix = `nqb-clip-${useId()}`;
  const [s, c] = useState({
    left: 0,
    right: 0,
  });
  const l = n.layout.nameW + n.layout.healthW;
  const i = n.layout.colW + n.layout.extra;
  useLayoutEffect(() => {
    const t_current = t.current;
    if (!t_current) {
      return;
    }
    n.onWidth(t_current.clientWidth);
    const y = new ResizeObserver(() => n.onWidth(t_current.clientWidth));
    y.observe(t_current);
    return () => y.disconnect();
  }, []);
  useLayoutEffect(() => {
    const t_current = t.current;
    if (!t_current) {
      return;
    }
    const y = Array.from(o.current?.querySelectorAll("rect") ?? []);
    const f = y.map(() => -1);
    const b = () => {
      const S = t_current.clientWidth - l;
      const q = Math.floor(t_current.scrollLeft / i);
      const right = Math.max(
        0,
        Math.ceil(
          (t_current.scrollWidth -
            t_current.clientWidth -
            t_current.scrollLeft -
            1) /
            i,
        ),
      );
      t_current.classList.toggle("is-scrolled-x", t_current.scrollLeft > 0);
      y.forEach((N, $) => {
        const L = i + ($ === y.length - 1 ? n.layout.remainder : 0);
        const T = Math.min(1, Math.max(0, (t_current.scrollLeft - $ * i) / L));
        if (f[$] !== T) {
          N.setAttribute("x", String(T));
          N.setAttribute("width", String(1 - T));
          f[$] = T;
        }
      });
      c((N) => {
        if (N.left === q && N.right === right) {
          return N;
        }
        return {
          left: S > 0 ? q : 0,
          right,
        };
      });
    };
    b();
    t_current.addEventListener("scroll", b, {
      passive: true,
    });
    const k = new ResizeObserver(b);
    k.observe(t_current);
    return () => {
      t_current.removeEventListener("scroll", b);
      k.disconnect();
    };
  }, [l, i, n.cols.length, n.layout.remainder]);
  useEffect(() => {
    const a_current = a.current;
    const t_current = t.current;
    if (!a_current || !t_current) {
      return;
    }
    const f = (b) => {
      if (!(
        t_current.scrollWidth <= t_current.clientWidth ||
        Math.abs(b.deltaX) > Math.abs(b.deltaY)
      )) {
        b.preventDefault();
        t_current.scrollLeft += b.deltaY;
      }
    };
    a_current.addEventListener("wheel", f, {
      passive: false,
    });
    return () => a_current.removeEventListener("wheel", f);
  }, []);
  const d = (g) => {
    const t_current = t.current;
    if (!t_current) {
      return;
    }
    const f = Math.max(1, Math.floor((t_current.clientWidth - l) / i) - 1);
    const left = Math.round((t_current.scrollLeft + g * f * i) / i) * i;
    t_current.scrollTo({
      left,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  };
  const u = (g) => g.closest?.("tr[data-id]");
  const v = n.sort.key === "name";
  const m = n.sort.key === "score";
  return (
    <div
      className="nqb-board"
      style={{
        "--nqb-lock-w": `${l}px`,
      }}
    >
      <svg
        ref={o}
        className="nqb-clips"
        width="0"
        height="0"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          {n.cols.map((g, y) => (
            <clipPath
              id={`${clipPrefix}-${y}`}
              clipPathUnits="objectBoundingBox"
              key={y}
            >
              <rect x="0" y="0" width="1" height="1" />
            </clipPath>
          ))}
        </defs>
      </svg>
      <div ref={t} className="nqb-scroll" data-layout-scroll="allowed">
        <table
          className="nqb-table"
          style={{
            width: n.layout.total,
            "--nqb-name-w": `${n.layout.nameW}px`,
            "--nqb-extra": `${n.layout.extra}px`,
          }}
        >
          <colgroup>
            <col
              style={{
                width: n.layout.nameW,
              }}
            />
            <col
              style={{
                width: n.layout.healthW,
              }}
            />
            {n.cols.map((g, y) => (
              <col
                style={{
                  width:
                    n.layout.colW +
                    n.layout.extra +
                    (y === n.cols.length - 1 ? n.layout.remainder : 0),
                }}
                key={g.key}
              />
            ))}
          </colgroup>
          <thead ref={a}>
            <tr>
              <th
                className={[
                  "lock lock1",
                  v ? "is-sorted" : "",
                  v && n.sort.asc ? "is-asc" : "",
                ].join(" ")}
              >
                <div className="nqb-th">
                  <div className="nqb-th-main">
                    <span className="nqb-sort" onClick={() => n.onSort("name")}>
                      {"节点 "}
                      {n.rows.length}
                      {v && (
                        <>
                          {" "}
                          <Icon
                            name={n.sort.asc ? "sort-asc" : "sort-desc"}
                            tone="accent"
                          />
                        </>
                      )}
                    </span>
                  </div>
                </div>
              </th>
              <th
                className={[
                  "lock lock2",
                  m ? "is-sorted" : "",
                  m && n.sort.asc ? "is-asc" : "",
                ].join(" ")}
              >
                <div className="nqb-th">
                  <div className="nqb-th-main">
                    <span
                      className="nqb-sort"
                      onClick={() => n.onSort("score")}
                    >
                      质量走势
                      {m && (
                        <>
                          {" "}
                          <Icon
                            name={n.sort.asc ? "sort-asc" : "sort-desc"}
                            tone="accent"
                          />
                        </>
                      )}
                    </span>
                  </div>
                  <span className="nqb-th-sub">{n.sortHint}</span>
                </div>
              </th>
              {n.cols.map((g, index) => (
                <ColumnHeader
                  col={g}
                  sort={n.sort}
                  expanded={n.expanded}
                  onSort={n.onSort}
                  onToggleExpand={n.onToggleExpand}
                  onTarget={n.onTarget}
                  clipPrefix={clipPrefix}
                  index={index}
                  key={g.key}
                />
              ))}
            </tr>
          </thead>
          <tbody
            onClick={(g) => {
              const y = u(g.target);
              if (!y) {
                return;
              }
              const f = y.dataset.id;
              const g_target = g.target;
              if (g_target.closest("[data-pick]")) {
                n.onPick(f);
              } else if (g_target.closest(".nqb-health i")) {
                n.onPinSlot(Number(g_target.dataset.k));
              } else {
                n.onOpen(f);
              }
            }}
            onKeyDown={(g) => {
              const y = u(g.target);
              if (!(!y || g.key !== "Enter" || g.target !== y)) {
                g.preventDefault();
                n.onOpen(y.dataset.id);
              }
            }}
            onPointerMove={(g) => {
              const g_target = g.target;
              if (g_target.matches(".nqb-health i")) {
                const f = u(g_target);
                if (f) {
                  n.onHealthHover(f.dataset.id, Number(g_target.dataset.k), g);
                }
              } else {
                n.onHealthLeave();
              }
            }}
            onPointerLeave={n.onHealthLeave}
            onPointerOver={(g) => {
              if (g.target.closest?.(".nqb-health")) {
                n.onScrubIntent();
              }
              const y = u(g.target);
              if (y) {
                n.onRowIntent(y.dataset.id);
              }
            }}
          >
            {n.rows.length ? (
              n.rows.map((g) => (
                <BoardRow
                  node={g}
                  cols={n.cols}
                  ctx={n.ctx}
                  picked={n.picked.has(g.id)}
                  active={n.activeId === g.id}
                  clipPrefix={clipPrefix}
                  key={g.id}
                />
              ))
            ) : (
              <tr>
                <td colSpan={2 + n.cols.length}>
                  <div className="nqb-empty">{n.emptyText}</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {s.left > 0 ? (
        <div className="nqb-edge left">
          <button
            type="button"
            onClick={() => d(-1)}
            aria-label="向左翻列"
            data-tooltip="向左翻列"
          >
            ‹
          </button>
        </div>
      ) : null}
      {s.right > 0 ? (
        <div className="nqb-edge right">
          <button type="button" onClick={() => d(1)}>
            +{s.right}
            {" 列 ›"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
const SERIES_CACHE_MS = 5 * 60000;
const boardSeriesKey = (n, t) => `series|${n}|${t.range}|${t.end}`;
const BAND_MODES = [
  {
    id: "steady",
    label: "稳态",
    tip: "纵轴贴合平均线，避免单点尖峰压扁基线",
  },
  {
    id: "minmax",
    label: "极值",
    tip: "纵轴展开至完整最小–最大延迟区间",
  },
  {
    id: "line",
    label: "仅均线",
    tip: "隐藏波动阴影，仅显示平均延迟曲线",
  },
];
function readBandMode() {
  try {
    return normalizeBandMode(localStorage.getItem(BAND_MODE_KEY));
  } catch {
    return "steady";
  }
}
function prefetchSeries(n, t) {
  cachedRequest(boardSeriesKey(n, t), SERIES_CACHE_MS, (a) =>
    fetchNqBoardFor(n, t.range, a, t.end),
  ).catch(() => {});
}
const critical = Severity.THRESHOLDS.packetLossPct.critical;
const lossLevel = (n) => {
  if ((n ?? 0) >= critical) {
    return "hot";
  }
  if ((n ?? 0) >= LOSS_WARNING) {
    return "warm";
  }
  return "";
};
function LevelBadge({ levels, cur, count, fixed }) {
  return (
    <span
      className={`nqd-strip${fixed ? " row" : ""}${levels ? "" : " sk"}`}
      aria-hidden="true"
    >
      {Array.from(
        {
          length: count,
        },
        (r, s) => {
          const c = levels ? levels[s] : null;
          return (
            <i
              className={[
                c == null ? "" : `l${c}`,
                s === cur ? "cur" : "",
              ].join(" ")}
              key={s}
            />
          );
        },
      )}
    </span>
  );
}
function NodeDetail(n) {
  const { node, targets, board, mode, slots } = n;
  const canOpen = nodeDetailOpen(useBootstrap());
  const c = useCachedRequest(
    n.active ? boardSeriesKey(node.id, board) : null,
    SERIES_CACHE_MS,
    (p) => fetchNqBoardFor(node.id, board.range, p, board.end),
    {
      keepPrevious: true,
    },
  );
  const l =
    c.data && c.data.sid === node.id && c.data.range === board.range
      ? c.data
      : null;
  const [i, d] = useState(true);
  const [u, v] = useState(readBandMode);
  const [m, g] = useState(null);
  const [y, f] = useState(null);
  const [b, k] = useState(null);
  const [S, q] = useState(false);
  const M = useRef(node.id);
  if (M.current !== node.id) {
    M.current = node.id;
    if (m || y || b || S) {
      g(null);
      f(null);
      k(null);
      q(false);
    }
  }
  const N = useMemo(() => sortByIsp(node, targets), [node, targets]);
  const $ = useMemo(() => colorsFor(N, targets), [N, targets]);
  const L = useMemo(
    () => [...new Set(N.map((p) => targets[p].isp))],
    [N, targets],
  );
  const T = useCallback((p) => targets[p].group || "未分组", [targets]);
  const se = useMemo(() => groupColumns(N, targets), [N, targets]);
  const I = useMemo(() => {
    if (l) {
      return targetSeries(l, targets, node);
    }
    return null;
  }, [l, targets, node]);
  const incidents = useMemo(() => {
    if (l && I) {
      return lossBands(l, I);
    }
    return [];
  }, [l, I]);
  const sampled = useMemo(
    () =>
      !!I &&
      [...I.values()].some((p) =>
        [...p.lat, ...p.loss].some((C) => typeof C === "number"),
      ),
    [I],
  );
  const X = useCallback(
    (p) => {
      if (l && I) {
        return buildSlotCurves(
          p.map((C) => I.get(C)).filter((C) => !!C),
          l,
          board,
        );
      }
      return null;
    },
    [l, I, board],
  );
  const count = slotCount(board);
  const cur = mode.kind === "slot" ? mode.k : null;
  const P = board.peakSupported !== false;
  const O = useMemo(() => {
    if (m) {
      if ("ti" in m) {
        return [m.ti];
      }
      return N.filter(
        (p) => targets[p].isp === m.isp && (!m.group || T(p) === m.group),
      );
    }
    return N;
  }, [m, N, targets, T]);
  const B = m && "ti" in m ? (targets[m.ti]?.id ?? null) : null;
  const ce = `${boardSeriesKey(node.id, board)}|range`;
  const me = useCachedRequest(
    n.active && B ? ce : null,
    SERIES_CACHE_MS,
    async (p) => ({
      key: ce,
      data: await fetchNqBoardFor(node.id, board.range, p, board.end, "range"),
    }),
  );
  const pe = useCachedRequest(
    n.active && n.isAdmin ? `current-status|${node.id}` : null,
    60000,
    async (p) => ({
      sid: node.id,
      statuses: await fetchProbeStatuses(node.id, p),
    }),
  );
  const je = useMemo(
    () =>
      new Map(
        n.isAdmin && pe.data?.sid === node.id
          ? pe.data.statuses.map((p) => [String(p.targetId), p])
          : [],
      ),
    [n.isAdmin, pe.data, node.id],
  );
  const D = `alert-events|${node.id}|${board.start}|${board.end}`;
  const J = useCachedRequest(
    n.active && n.isAdmin ? D : null,
    60000,
    async (p) => ({
      key: D,
      items: await fetchTcpingAlerts(node.id, board.start, board.end, p),
    }),
  );
  const ve =
    n.isAdmin && J.data?.key === D
      ? J.data.items.filter(
          (p) =>
            !B ||
            p.targetId == null ||
            p.targetId === "" ||
            String(p.targetId) === B,
        )
      : [];
  const ae = useMemo(() => {
    if (!l || !I) {
      return null;
    }
    const p = O.filter((_) => I.has(_));
    const C = l.t.map((_) => _ * 1000);
    const R = B && me.data?.key === ce ? me.data.data : null;
    const A = R?.lines.find((_) => _.id === B);
    const map = new Map();
    if (R && A?.min && A?.max) {
      R.t.forEach((_, Z) => {
        map.set(_ * 1000, [A.min[Z] ?? null, A.max[Z] ?? null]);
      });
    }
    const le = (_, Z, Q, ie, Oe = false) => {
      const en = chartPoints(l.t, _, Z, ie);
      if (!Q && !Oe) {
        return en;
      }
      const map_1 = new Map();
      C.forEach((Ae, nn) => map_1.set(Ae, nn));
      return en.map(([Ae, nn, Cn]) => {
        const un = map_1.get(Ae);
        const tn = Q && un !== undefined ? (Q[un] ?? null) : null;
        const hn = Oe ? map.get(Ae) : undefined;
        if (hn) {
          return [Ae, nn, Cn, tn, hn[0], hn[1]];
        }
        return [Ae, nn, Cn, tn];
      });
    };
    let lines;
    if (!i || (m && "ti" in m)) {
      const _ = !!(B && p.length === 1);
      lines = p.map((Z) => {
        const Q = I.get(Z);
        return {
          name: targets[Z].name,
          color: CHART_LINE_COLORS[$.get(Z)],
          tis: [Z],
          points: le(Q.lat, Q.loss, Q.retrans, Q.skip, _),
        };
      });
    } else {
      lines = [];
      for (const _ of L) {
        const Z = p.filter((de) => targets[de].isp === _);
        if (!Z.length) {
          continue;
        }
        const Q = (de) =>
          averageSeries(
            Z.map((Ae) => I.get(Ae)[de]),
            C.length,
          );
        const ie = Z.map((de) => I.get(de).retrans).filter((de) =>
          Array.isArray(de),
        );
        const Oe = ie.length ? averageSeries(ie, C.length) : undefined;
        const name =
          m && "group" in m && m.group
            ? `${ispLabel(_)} · ${m.group}`
            : ispLabel(_);
        lines.push({
          name,
          color: ISP_COLORS[_] ?? ISP_COLORS.other,
          tis: Z,
          points: le(
            Q("lat"),
            Q("loss"),
            Oe,
            commonSkips(Z.map((de) => I.get(de))),
          ),
        });
      }
    }
    const ye = C.map((_, Z) => {
      const Q = p
        .map((ie) => I.get(ie).loss[Z])
        .filter((ie) => typeof ie === "number");
      return [_, Q.length ? Math.max(...Q) : null];
    });
    const lossRetrans = p.some((_) => Array.isArray(I.get(_).retrans))
      ? C.map((_, Z) => {
          const Q = p
            .map((ie) => I.get(ie).retrans?.[Z])
            .filter((ie) => typeof ie === "number");
          return [_, Q.length ? Math.max(...Q) : null];
        })
      : null;
    const retransMarkers = [];
    if (B && p.length === 1) {
      const _ = I.get(p[0]);
      if (Array.isArray(_.retrans)) {
        C.forEach((Z, Q) => {
          const ie = _.retrans[Q];
          const Oe = _.lat[Q];
          if (typeof ie === "number" && ie >= 0.1 && typeof Oe === "number") {
            retransMarkers.push([Z, Oe]);
          }
        });
      }
    }
    const from = y ? y[0] : (C[0] ?? board.start * 1000);
    const to = y ? y[1] : (C[C.length - 1] ?? board.end * 1000) + l.step * 1000;
    const slot =
      cur !== null
        ? [
            (board.start + cur * board.slotSec) * 1000,
            slotEnd(board, cur) * 1000,
          ]
        : null;
    return {
      lines,
      lossMax: ye,
      lossRetrans,
      retransMarkers,
      bandMode: u,
      from,
      to,
      peak: n.peakOn && P ? board.peak : null,
      slot,
      band:
        A?.min && A.max && R
          ? {
              color: lines[0]?.color ?? CHART_LINE_COLORS[0],
              points: chartPoints(R.t, A.min, A.max, A.skip),
            }
          : null,
      focus: b
        ? {
            from: b.from,
            to: b.to,
            crit: b.level === "crit",
          }
        : null,
    };
  }, [
    l,
    I,
    O,
    i,
    u,
    m,
    L,
    targets,
    $,
    y,
    b,
    cur,
    board,
    n.peakOn,
    P,
    B,
    me.data,
    ce,
  ]);
  const we = useNqDetailChart(ae, n.root);
  const Je = useRef(null);
  const [ge, _e] = useState(null);
  const kn = (p) => {
    const C = Je.current.getBoundingClientRect();
    return Math.max(
      CHART_PAD.left,
      Math.min(C.width - CHART_PAD.right, p.clientX - C.left),
    );
  };
  const Rn = (p) => {
    if (p.button !== 0 || !l) {
      return;
    }
    const C = p.currentTarget.getBoundingClientRect();
    const R = p.clientX - C.left;
    if (!(
      R < CHART_PAD.left ||
      R > C.width - CHART_PAD.right ||
      p.clientY - C.top > C.height - CHART_PAD.below
    )) {
      p.currentTarget.setPointerCapture(p.pointerId);
      _e({
        x0: R,
        x1: R,
      });
    }
  };
  const Ue = (p) => {
    if (ge) {
      _e({
        ...ge,
        x1: kn(p),
      });
    }
  };
  const onPointerUp = () => {
    if (!ge || !l) {
      return;
    }
    const [p, C] = [Math.min(ge.x0, ge.x1), Math.max(ge.x0, ge.x1)];
    _e(null);
    if (C - p < 10) {
      return;
    }
    const R = we.timeAt(p);
    const A = we.timeAt(C);
    if (!(R === null || A === null || A - R < l.step * 2000)) {
      f([R, A]);
      k(null);
    }
  };
  const Se = () => {
    f(null);
    k(null);
  };
  const onOpen = (p) => {
    if (!l) {
      return;
    }
    if (b && b.from === p.from) {
      Se();
      return;
    }
    const C = Math.max((p.to - p.from) * 1.5, l.step * 1000 * 6);
    k(p);
    f([p.from - C, p.to + C]);
    Je.current?.closest(".nqd-sec")?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  };
  const Ee = (p, C) =>
    we.highlight(N.filter((R) => targets[R].isp === p && (!C || T(R) === C)));
  const onPointerLeave = () => we.highlight(null);
  const $e = (p) => {
    const C = m && JSON.stringify(m) === JSON.stringify(p);
    g(C ? null : p);
    if (!C && "ti" in p) {
      d(false);
    }
  };
  const Ce =
    mode.kind === "all"
      ? {
          kind: "peak",
        }
      : {
          kind: "all",
        };
  const Ge =
    mode.kind === "all" ? "晚高峰" : mode.kind === "peak" ? "全天" : "整段";
  const Ze = N.map((p) => cellValue(node, p, mode, slots)).filter(
    (p) => p && p.loss !== null && p.loss >= LOSS_WARNING,
  );
  const hasLoss = N.some(
    (p) => (cellValue(node, p, mode, slots)?.loss ?? null) !== null,
  );
  const dn = mode.kind === "slot" && !slots;
  const Sn = Ze.reduce((acc, item) => Math.max(acc, item.loss ?? 0), 0);
  const Be =
    mode.kind === "all"
      ? `过去 ${rangeLabel(board.range)}平均`
      : mode.kind === "peak"
        ? `仅晚高峰 ${board.peak[0]}–${board.peak[1]} 点`
        : slotLabel(board, mode.k);
  const oe = se.length >= 2;
  const xe = m && "isp" in m ? m : null;
  return (
    <div className="nqd-net">
      <section className="nqd-sec nqd-net-score">
        <div className="nqd-sec-head">
          三网成绩<span className="nqd-note">{Be}</span>
          <span className="end">
            {dn ? (
              <span className="nqd-pill">读取中</span>
            ) : Ze.length ? (
              <span className={`nqd-pill ${Sn >= critical ? "crit" : "warn"}`}>
                <Icon name="warning" />
                {Ze.length}
                {" 条线路丢包偏高"}
              </span>
            ) : hasLoss ? (
              <span className="nqd-pill good">
                <Icon name="healthy" />
                丢包正常
              </span>
            ) : (
              <span className="nqd-pill">没有数据</span>
            )}
          </span>
        </div>
        <div
          className={`nqd-score${oe ? "" : " no-lb"}`}
          style={{
            "--n": L.length,
          }}
        >
          {oe ? <span className="nqd-lb" /> : null}
          {L.map((p) => {
            const C = N.filter((Me) => targets[Me].isp === p);
            const R = combineCells(node, C, mode, slots);
            const A = combineCells(node, C, Ce, slots);
            const F = xe?.isp === p && !xe.group;
            const le = !!m && !(xe && xe.isp === p);
            const ye =
              (!oe && C.length === 1 ? targets[C[0]].group : "") ||
              `${C.length} 条`;
            if (R === undefined) {
              return (
                <span className="nqd-tile" data-isp={p} key={p}>
                  <span className="k">
                    <i />
                    {ispLabel(p)}
                  </span>
                  <span className="nqd-sk nq-height-26px-width-70px-margin-2px-0" />
                  <span className="nqd-sk nq-height-12px-width-96px" />
                  <span className="strip">
                    <LevelBadge levels={null} cur={cur} count={count} />
                  </span>
                </span>
              );
            }
            const Te =
              mode.kind === "all" &&
              P &&
              A &&
              R &&
              A.avg !== null &&
              R.avg !== null
                ? A.avg - R.avg
                : null;
            return (
              <button
                type="button"
                className={`nqd-tile t${Math.max(cellLevel(R?.avg ?? null, R?.worst ?? null), 0)}${F ? " on" : ""}${le ? " dim" : ""}`}
                data-isp={p}
                data-tooltip={F ? "显示全部线路" : `仅显示${ispLabel(p)}线路`}
                aria-pressed={F}
                onClick={() =>
                  $e({
                    isp: p,
                    group: null,
                  })
                }
                onPointerEnter={() => Ee(p, null)}
                onPointerLeave={onPointerLeave}
                key={p}
              >
                <span className="k">
                  <i />
                  {ispLabel(p)}
                  <em>{ye}</em>
                </span>
                <span className="big">
                  {isTotalLossCell(R) ? "无响应" : formatLatency(R?.avg)}
                  {R?.avg != null ? <small>ms</small> : null}
                </span>
                <span className="sub">
                  <span>
                    {C.length > 1 ? "最差丢包" : "丢包"}{" "}
                    <b className={lossLevel(R?.worst)}>
                      {formatLoss(R?.worst)}
                    </b>
                  </span>
                </span>
                <span className="sub">
                  {mode.kind === "all" ? (
                    Te === null ? (
                      <span>晚高峰 —</span>
                    ) : (
                      <span>
                        {"晚高峰 "}
                        <b
                          className={
                            Te >= 30 &&
                            R &&
                            R.avg !== null &&
                            Te >= R.avg * 0.15
                              ? "warm"
                              : ""
                          }
                        >
                          {Te >= 0 ? "+" : "−"}
                          {formatLatency(Math.abs(Te))}
                        </b>
                        {" ms"}
                      </span>
                    )
                  ) : (
                    <span>
                      {Ge}{" "}
                      <b>
                        {isTotalLossCell(A) ? "无响应" : formatLatency(A?.avg)}
                      </b>
                      {A?.avg != null ? " ms" : ""}
                    </span>
                  )}
                </span>
                <span className="strip">
                  <LevelBadge levels={X(C)} cur={cur} count={count} />
                </span>
              </button>
            );
          })}
          {oe
            ? se.flatMap((p) => [
                <span className="nqd-lb" data-tooltip={p} key={`lb:${p}`}>
                  {p}
                </span>,
                ...L.map((C) => {
                  const R = N.filter(
                    (ye) => targets[ye].isp === C && T(ye) === p,
                  );
                  if (!R.length) {
                    return (
                      <span className="nqd-mc none" key={`${p}:${C}`}>
                        ·
                      </span>
                    );
                  }
                  const A = combineCells(node, R, mode, slots);
                  if (A === undefined) {
                    return (
                      <span className="nqd-mc sk" key={`${p}:${C}`}>
                        <span className="nqd-sk nq-width-100-height-100" />
                      </span>
                    );
                  }
                  const F = xe?.isp === C && xe.group === p;
                  const le = !!m && !F && !(xe && xe.isp === C && !xe.group);
                  const te = lossLevel(A?.worst);
                  return (
                    <button
                      type="button"
                      className={`nqd-mc t${Math.max(cellLevel(A?.avg ?? null, A?.worst ?? null), 0)}${te ? ` ${te}` : ""}${F ? " on" : ""}${le ? " dim" : ""}`}
                      data-tooltip={R.map((ye) => targets[ye].name).join("、")}
                      aria-pressed={F}
                      onClick={() =>
                        $e({
                          isp: C,
                          group: p,
                        })
                      }
                      onPointerEnter={() => Ee(C, p)}
                      onPointerLeave={onPointerLeave}
                      key={`${p}:${C}`}
                    >
                      <span className="nqd-mc-val">
                        {isTotalLossCell(A) ? "无响应" : formatLatency(A?.avg)}
                        {A?.avg != null ? <small>ms</small> : null}
                      </span>
                      {A && A.worst !== null && A.worst >= 0.1 ? (
                        <span className={`nqd-mc-loss${te ? ` ${te}` : ""}`}>
                          {formatLoss(A.worst)}
                        </span>
                      ) : null}
                    </button>
                  );
                }),
              ])
            : null}
        </div>
      </section>
      <section className="nqd-sec nqd-net-chart">
        <div className="nqd-sec-head">
          延迟与丢包
          {B && canOpen ? (
            <a
              className="nqd-link"
              href={`/stats/${encodeURIComponent(node.id)}/?target=${encodeURIComponent(B)}&range=${board.range}#network-quality`}
            >
              查看细节
            </a>
          ) : null}
          {m ? (
            <button
              type="button"
              className="nqd-chip"
              data-tooltip="显示全部线路"
              onClick={() => g(null)}
            >
              {"仅显示 "}
              {"ti" in m
                ? targets[m.ti].name
                : m.group
                  ? `${ispLabel(m.isp)} · ${m.group}`
                  : ispLabel(m.isp)}
              <Icon name="close" />
            </button>
          ) : null}
          {y ? (
            <button type="button" className="nqd-chip" onClick={Se}>
              {formatSlotRange(y[0], y[1])}
              <Icon name="close" />
            </button>
          ) : null}
          {c.error && l ? (
            <StateNote
              note="failed"
              subject="曲线"
              failedText={staleText(c.error)}
              onRetry={c.retry}
            />
          ) : null}
          <span className="end">
            {ae?.band ? (
              <span
                className="ds-segmented"
                data-size="sm"
                role="group"
                aria-label="区间视图"
              >
                {BAND_MODES.map((p) => (
                  <button
                    type="button"
                    aria-pressed={u === p.id}
                    data-tooltip={p.tip}
                    onClick={() => {
                      v(p.id);
                      try {
                        localStorage.setItem(BAND_MODE_KEY, p.id);
                      } catch {}
                    }}
                    key={p.id}
                  >
                    {p.label}
                  </button>
                ))}
              </span>
            ) : null}
            <span
              className="ds-segmented"
              data-size="sm"
              role="group"
              aria-label="曲线"
            >
              <button
                type="button"
                aria-pressed={i}
                onClick={() => {
                  d(true);
                  if (m && "ti" in m) {
                    g(null);
                  }
                }}
              >
                按运营商
              </button>
              <button type="button" aria-pressed={!i} onClick={() => d(false)}>
                逐条
              </button>
            </span>
          </span>
        </div>
        <div
          ref={Je}
          className={`nqd-chart-wrap${!l && !c.error ? " is-loading" : ""}`}
          onPointerDown={Rn}
          onPointerMove={Ue}
          onPointerUp={onPointerUp}
          onPointerCancel={() => _e(null)}
          onDoubleClick={() => y && Se()}
        >
          <div ref={we.ref} className="nqd-chart" />
          {c.error && !l ? (
            <div className="nqd-chart-msg">
              <ErrorState
                error={c.error}
                fallbackTitle="曲线加载失败"
                size="compact"
                onRetry={c.retry}
              />
            </div>
          ) : null}
          {l && ae && !ae.lines.length ? (
            <div className="nqd-chart-msg">这段时间没有曲线数据</div>
          ) : null}
          <span className="nqd-sk nqd-chart-sk" />
          {ae && ve.length ? (
            <div className="nqd-event-markers">
              {ve
                .filter(
                  (p) =>
                    p.created_at * 1000 >= ae.from &&
                    p.created_at * 1000 <= ae.to,
                )
                .map((p, C) => (
                  <span
                    tabIndex={0}
                    className="nqd-event-marker"
                    data-event={p.event_type}
                    style={{
                      left: `${((p.created_at * 1000 - ae.from) / (ae.to - ae.from)) * 100}%`,
                    }}
                    data-tooltip={`${p.ruleName} · ${p.event_type === "FIRING" ? "触发" : "恢复"} · ${formatSlotTime(p.created_at * 1000)}`}
                    aria-label={`${p.ruleName} · ${p.event_type === "FIRING" ? "触发" : "恢复"} · ${formatSlotTime(p.created_at * 1000)}`}
                    onPointerDown={(R) => R.stopPropagation()}
                    key={`${p.created_at}:${C}`}
                  />
                ))}
            </div>
          ) : null}
          {ge ? (
            <div
              className="nqd-sel"
              style={{
                left: Math.min(ge.x0, ge.x1),
                width: Math.abs(ge.x1 - ge.x0),
              }}
            />
          ) : null}
        </div>
        {ae?.band || ae?.retransMarkers?.length ? (
          <div className="nqd-chart-legend">
            {ae.band && u !== "line" ? (
              <span className="nqd-legend-item">
                <i className="nqd-legend-band" aria-hidden="true" />
                波动区间 (Min–Max)
              </span>
            ) : null}
            {ae.retransMarkers?.length ? (
              <span className="nqd-legend-item">
                <i className="nqd-legend-retrans" aria-hidden="true" />
                SYN 重传
              </span>
            ) : null}
          </div>
        ) : null}
        {ve.length ? <div className="nqd-note">告警事件时间</div> : null}
        {n.isAdmin && J.error ? (
          <div className="nqd-note text-theme-warning">告警事件加载失败</div>
        ) : null}
        {B && me.error ? (
          <div className="nqd-note">
            <StateNote
              note="failed"
              subject="延迟范围"
              failedText={staleText(me.error, "延迟范围加载失败")}
              onRetry={me.retry}
            />
          </div>
        ) : null}
      </section>
      <section className="nqd-sec nqd-net-inc">
        <AnomalyPanel
          incidents={incidents}
          sampled={sampled}
          loaded={!!l}
          failed={!!c.error && !l}
          error={c.error}
          onRetry={c.retry}
          rangeText={Be}
          all={S}
          focus={b}
          whoText={(p) => ispGroups(p, N, targets)}
          onToggleAll={() => q((p) => !p)}
          onOpen={onOpen}
          onHover={(p) => we.highlight(p ? p.tis : null)}
          routeTargets={n.isAdmin ? targets : null}
          routePending={n.routePending}
          onRoute={n.onRoute}
        />
      </section>
      <section className="nqd-sec nqd-net-lines">
        <div className="nqd-sec-head">
          逐线路
          {n.isAdmin ? (
            <span className="nqd-note">
              当前探测状态{pe.error ? "加载失败" : ""}
            </span>
          ) : null}
        </div>
        <div className="nq-overflow-x-auto" data-layout-scroll="allowed">
          <table className="nqd-tb nqt-drawer-lines">
            <colgroup>
              <col className="nqt-name-col" />
              <col className="wide nq-width-136px nqt-trend-col" />
              <col className="nq-width-76px" />
              <col className="wide nq-width-76px" />
              <col className="wide nq-width-64px" />
              <col className="nq-width-76px" />
              <col className="nqt-action-col" />
            </colgroup>
            <thead>
              <tr>
                <th>线路</th>
                <th className="wide">走势</th>
                <th>
                  {mode.kind === "all"
                    ? "平均"
                    : mode.kind === "peak"
                      ? "晚高峰"
                      : "该时段"}
                </th>
                <th className="wide">{Ge}</th>
                <th className="wide">抖动</th>
                <th>丢包</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {L.flatMap((p) => {
                const C = N.filter((A) => targets[A].isp === p);
                const R = combineCells(node, C, mode, slots);
                return [
                  <tr className="grp" key={`g:${p}`}>
                    <td>
                      <span className="sw" data-isp={p} />
                      {ispLabel(p)}
                      <span className="muted">
                        {C.length}
                        {" 条"}
                      </span>
                    </td>
                    <td className="wide" />
                    <td>{R === undefined ? "" : formatLatency(R?.avg)}</td>
                    <td className="wide" />
                    <td className="wide" />
                    <td
                      className={
                        (R?.worst ?? 0) >= LOSS_WARNING ? "hot" : undefined
                      }
                    >
                      {R === undefined ? "" : formatLoss(R?.worst)}
                    </td>
                    <td />
                  </tr>,
                  ...C.map((A) => {
                    const F = cellValue(node, A, mode, slots);
                    const le =
                      mode.kind === "all" && !P
                        ? null
                        : cellValue(node, A, Ce, slots);
                    const te = !!m && "ti" in m && m.ti === A;
                    const ye = !!m && !O.includes(A);
                    const Te =
                      mode.kind === "all" &&
                      le &&
                      F &&
                      le.avg !== null &&
                      F.avg !== null &&
                      le.avg - F.avg >= 30 &&
                      le.avg - F.avg >= F.avg * 0.15;
                    return (
                      <tr
                        className={`ln${te ? " on" : ""}${ye ? " dim" : ""}`}
                        tabIndex={0}
                        onClick={() =>
                          $e({
                            ti: A,
                          })
                        }
                        onKeyDown={(Me) => {
                          if (
                            Me.key === "Enter" &&
                            Me.target === Me.currentTarget
                          ) {
                            $e({
                              ti: A,
                            });
                          }
                        }}
                        onPointerEnter={() => we.highlight([A])}
                        onPointerLeave={onPointerLeave}
                        key={A}
                      >
                        <td
                          data-tooltip={`${targets[A].name} · ${te ? "显示全部线路" : "仅显示此线路"}`}
                        >
                          <span
                            className="sw"
                            data-isp={i ? p : undefined}
                            data-line={i ? undefined : $.get(A) + 1}
                          />
                          {targets[A].name}
                          <span className="muted">{targets[A].group}</span>
                          {n.isAdmin && failureReason(je.get(targets[A].id)) ? (
                            <span
                              className="nqd-current-reason text-11 text-theme-warning"
                              data-tooltip="当前探测状态"
                            >
                              {failureReason(je.get(targets[A].id))}
                            </span>
                          ) : null}
                        </td>
                        <td className="wide strip-cell">
                          <LevelBadge
                            levels={
                              I
                                ? I.has(A)
                                  ? X([A])
                                  : Array(count).fill(null)
                                : null
                            }
                            cur={cur}
                            count={count}
                            fixed
                          />
                        </td>
                        <td>
                          {F === undefined ? (
                            <span className="nqd-sk nq-height-12px-width-40px-display-inline-block" />
                          ) : (
                            formatLatency(F?.avg)
                          )}
                        </td>
                        <td className={`wide${Te ? " up" : ""}`}>
                          {le ? formatLatency(le.avg) : "—"}
                        </td>
                        <td className="wide">
                          {F && F.jit !== null ? formatLatency(F.jit) : "—"}
                        </td>
                        <td
                          className={
                            (F?.loss ?? 0) >= LOSS_WARNING ? "hot" : undefined
                          }
                        >
                          {F === undefined ? "" : formatLoss(F?.loss)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="nqd-link"
                            onClick={(Me) => {
                              Me.stopPropagation();
                              n.onTarget(A);
                            }}
                          >
                            跨节点对比
                          </button>
                        </td>
                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
function ispGroups(n, t, targets) {
  const map = new Map();
  for (const r of n) {
    map.set(targets[r].isp, [...(map.get(targets[r].isp) ?? []), r]);
  }
  return [...map.entries()]
    .map(([r, s]) => {
      const c = t.filter((l) => targets[l].isp === r);
      if (s.length === c.length && c.length > 1) {
        return `${ispLabel(r)}全部`;
      }
      return s.map((l) => targets[l].name).join("、");
    })
    .join("，");
}
function AnomalyPanel(n) {
  const t = (s) => (
    <div className="nqd-sec-head">
      异常时段
      <span className="nqd-note">丢包 ≥{LOSS_WARNING}% 或延迟比平时高一倍</span>
      <span className="end">{s}</span>
    </div>
  );
  if (n.failed) {
    return (
      <>
        {t(null)}
        <div className="nqd-empty-row">
          <ErrorState
            error={n.error}
            fallbackTitle="曲线加载失败，无法分析"
            size="compact"
            onRetry={n.onRetry}
          />
        </div>
      </>
    );
  }
  if (!n.loaded) {
    return (
      <>
        {t(<span className="nqd-pill">分析中</span>)}
        {[0, 1, 2].map((s) => (
          <div className="nqd-inc sk" aria-hidden="true" key={s}>
            <span />
            <span className="nqd-sk nq-height-12px" />
            <span className="nqd-sk nq-height-12px" />
            <span className="nqd-sk nq-height-12px-width-60" />
            <span className="nqd-sk nq-height-12px" />
          </div>
        ))}
      </>
    );
  }
  const n_incidents = n.incidents;
  if (!n.sampled) {
    return (
      <>
        {t(<span className="nqd-pill">没有数据</span>)}
        <div className="nqd-empty-row">
          <Icon name="info" />
          这段时间没有数据，看不出有没有异常
        </div>
      </>
    );
  }
  if (!n_incidents.length) {
    return (
      <>
        {t(<span className="nqd-pill good">无</span>)}
        <div className="nqd-empty-row">
          <Icon name="healthy" />
          这段时间各线路没有异常
        </div>
      </>
    );
  }
  const o = n_incidents.reduce(
    (acc, incident) => acc + (incident.to - incident.from),
    0,
  );
  const r = n.all ? n_incidents : n_incidents.slice(0, 5);
  return (
    <>
      {t(
        <span
          className={`nqd-pill ${n_incidents.some((s) => s.level === "crit") ? "crit" : "warn"}`}
        >
          {n_incidents.length}
          {" 段 · 共 "}
          {formatSpan(o)}
        </span>,
      )}
      {r.map((s) => (
        <div key={s.from}>
          <button
            type="button"
            className={`nqd-inc ${s.level}${n.focus?.from === s.from ? " on" : ""}`}
            data-tooltip={
              s.spike
                ? `最高 ${formatLatency(s.spike.lat)} ms，平时 ${formatLatency(s.spike.usual)} ms`
                : undefined
            }
            onClick={() => n.onOpen(s)}
            onPointerEnter={() => n.onHover(s)}
            onPointerLeave={() => n.onHover(null)}
          >
            <span className="bar" />
            <span className="when">{formatSlotRange(s.from, s.to)}</span>
            <span className="dur">{formatSpan(s.to - s.from)}</span>
            <span className="who">{n.whoText(s.tis)}</span>
            <span className="what">
              {s.worstLoss !== null ? (
                <>
                  {"丢包 "}
                  <b>{formatLoss(s.worstLoss)}</b>
                </>
              ) : (
                <>
                  {"延迟 "}
                  <b>
                    +
                    {formatLatency(
                      s.spike ? s.spike.lat - s.spike.usual : null,
                    )}
                  </b>
                  {" ms"}
                </>
              )}
            </span>
          </button>
          {n.routeTargets ? (
            <div className="nqd-incident-routes">
              {s.tis.map((c) => {
                const l = n.routeTargets[c];
                return (
                  <span key={l.id}>
                    {s.tis.length > 1 ? (
                      <span className="nqd-note">
                        {l.name}
                        {" · "}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="nqd-link"
                      disabled={n.routePending}
                      data-tooltip={l.name}
                      onClick={() => n.onRoute(Math.floor(s.from / 1000), l.id)}
                    >
                      查看同期路由
                    </button>
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>
      ))}
      {n_incidents.length > 5 ? (
        <button type="button" className="nqd-more-row" onClick={n.onToggleAll}>
          {n.all ? "收起" : `展开其余 ${n_incidents.length - 5} 段`}
        </button>
      ) : null}
    </>
  );
}
const IP_CACHE_MS = 5 * 60000;
const RISK_LABELS_ = {
  low: ["低", "good"],
  medium: ["中", "warn"],
  high: ["高", "crit"],
};
function flagOf(countryCode) {
  const t = String(countryCode || "").toUpperCase();
  if (/^[A-Z]{2}$/.test(t) && t !== "LO" && t !== "OT") {
    return flagUrl(t);
  }
  return null;
}
function unlockTone(status) {
  if (status === "unlocked") {
    return "good";
  }
  if (status === "restricted") {
    return "warn";
  }
  if (
    status === "blocked" ||
    status === "banned" ||
    status === "ipv6_unsupported"
  ) {
    return "crit";
  }
  return "none";
}
const UNLOCK_LABELS = {
  good: "可用",
  warn: "部分可用",
  crit: "不可用",
  none: "未知",
};
function IpSection({ node, isAdmin }) {
  const a = useBootstrap();
  const o = ipInfoAllowed(a);
  const r = useStableValue(node.id, 300);
  const s = o && r === node.id;
  const c = useCachedRequest(s ? `ip|${r}` : null, IP_CACHE_MS, (m) =>
    fetchIpInfo(r, m),
  );
  const l = pluginEnabled(a, STREAMING_PLUGIN);
  const i = useCachedRequest(s && l ? `unlock|${r}` : null, IP_CACHE_MS, (m) =>
    fetchStreamingUnlock(r, m),
  );
  const d = l && !isPluginDisabledError(i.error);
  const missing = (error) => error?.status === 404 && saidByPanel(error);
  const u = missing(c.error) || (d && missing(i.error));
  const now = Date.now();
  if (o) {
    if (u) {
      return (
        <section className="nqd-sec">
          <div className="nqd-sec-head">IP 质量</div>
          <div className="nqd-empty-row">
            <Icon name="lock" />
            这台节点未公开详情
          </div>
        </section>
      );
    }
    return (
      <>
        <div className="nqd-t3row">
          {!s || (c.loading && !c.data) ? (
            <IpSkeleton />
          ) : (
            <IpInfoCard
              info={c.data ?? null}
              failed={!!c.error}
              node={node}
              isAdmin={isAdmin}
              now={now}
            />
          )}
        </div>
        {s && c.data ? (
          <GeoAttribution
            className="nqd-attribution"
            items={c.data.attributions}
          />
        ) : null}
        {d && (
          <section className="nqd-sec">
            <StreamingCard
              data={s ? (i.data ?? null) : null}
              loading={!s || (i.loading && !i.data)}
              failed={!!i.error}
              now={now}
            />
          </section>
        )}
        <a
          className="nqd-link"
          href={`/stats/${encodeURIComponent(node.id)}/#ip-info`}
        >
          完整 IP 报告
          <Icon name="arrow-up-right" />
        </a>
      </>
    );
  }
  return null;
}
function IpSkeleton() {
  return (
    <>
      {[0, 1, 2].map((n) => (
        <div className="nqd-t3" aria-hidden="true" key={n}>
          <span className="k">{" "}</span>
          <span className="nqd-sk nq-height-26px-width-60" />
          <span className="nqd-sk nq-height-12px-width-80" />
        </div>
      ))}
    </>
  );
}
function IpInfoCard({ info, failed, node, isAdmin, now }) {
  if (!info) {
    return (
      <div className="nqd-t3 wide">
        <span className="k">IP 信息</span>
        <span className="sub">{failed ? "IP 信息加载失败" : "暂未检测"}</span>
      </div>
    );
  }
  const s = info.aggregatedScores?.riskLevel;
  const [c, l] = (s && RISK_LABELS_[s]) || ["未知", "none"];
  const i = typeof info.aggregatedScores?.riskScore === "number";
  const d = (info.history || []).slice(0, 10).reverse();
  const u = info.threat || {};
  const v = [];
  if (u.isDatacenter || u.isHosting) {
    v.push(["机房 IP", "none"]);
  }
  if (u.isProxy) {
    v.push([RISK_LABELS.proxy, "warn"]);
  }
  if (u.isVpn) {
    v.push([RISK_LABELS.vpn, "warn"]);
  }
  if (u.isTor) {
    v.push([RISK_LABELS.tor, "crit"]);
  }
  if (u.isKnownAbuser || u.isKnownAttacker || u.isThreat) {
    v.push(["有滥用记录", "crit"]);
  }
  if (u.isAnonymous) {
    v.push([RISK_LABELS.anonymous, "warn"]);
  }
  const m = v.some(([, S]) => S !== "none");
  const g = u.isProxy === false && u.isVpn === false && u.isTor === false;
  const y = isGeoConflict(info);
  const f = [info.countryNameZh || info.country, info.region || info.city]
    .filter(Boolean)
    .join(" · ");
  const src = flagOf(info.countryCode);
  const k =
    node.country?.code &&
    info.countryCode &&
    node.country?.code.toUpperCase() !== info.countryCode.toUpperCase();
  return (
    <>
      <div className="nqd-t3">
        <span className="k">风险</span>
        <span className={`big ${l}`}>{c}</span>
        <span className="sub">
          {i
            ? `风险分 ${info.aggregatedScores.riskScore} / 100`
            : "暂无评分来源"}
          {i && info.aggregatedScores?.confidence != null
            ? ` · 可信度 ${info.aggregatedScores.confidence}%`
            : ""}
        </span>
        {d.length ? (
          <span className="foot">
            {d.map((S, q) => (
              <i
                className={
                  (S.riskLevel && RISK_LABELS_[S.riskLevel]?.[1]) || ""
                }
                data-tooltip={`${formatSlotTime(S.queriedAt)} · ${(S.riskLevel && RISK_LABELS_[S.riskLevel]?.[0]) || "未知"}`}
                key={q}
              />
            ))}
            <span>
              {"近 "}
              {d.length}
              {" 次"}
            </span>
          </span>
        ) : null}
      </div>
      <div className="nqd-t3">
        <span className="k">IP 属性</span>
        <span className="nqd-tags">
          {v.length ? (
            v.map(([S, q]) => (
              <span className={`nqd-tag ${q}`} key={S}>
                {S}
              </span>
            ))
          ) : (
            <span className="nqd-tag">{g ? "普通" : "未确定"}</span>
          )}
        </span>
        <span className="sub">
          {m
            ? "可能影响流媒体和风控"
            : g
              ? "未发现代理、VPN 或滥用标记"
              : "暂无代理、VPN 等检测依据"}
        </span>
        {info.queriedAt ? (
          <span className="foot">
            {"检测于 "}
            {agoLabel(info.queriedAt / 1000, now)}
          </span>
        ) : null}
      </div>
      <div className="nqd-t3">
        <span className="k">位置</span>
        <span className="big place">
          {src ? <img className="nqd-flag" src={src} alt="" /> : null}
          {f || "—"}
        </span>
        <span className="sub">
          {isAdmin && info.asnName
            ? `AS${info.asn?.asn ?? ""} ${info.asnName}`
            : info.timezone?.name || ""}
        </span>
        <span className={`foot${y || k ? " warn" : ""}`}>
          {y
            ? GEO_CONFLICT_TEXT
            : k
              ? `与面板标注的${node.country?.name}不一致`
              : node.country?.code && info.countryCode
                ? "与面板标注一致"
                : null}
        </span>
      </div>
    </>
  );
}
function StreamingCard({ data, loading, failed, now }) {
  if (loading) {
    return (
      <>
        <div className="nqd-sec-head">流媒体与服务</div>
        <div className="nqd-svc" aria-hidden="true">
          {Array.from(
            {
              length: 9,
            },
            (d, u) => (
              <span className="nqd-sk nq-height-34px" key={u} />
            ),
          )}
        </div>
      </>
    );
  }
  const r = data?.report;
  if (!r || !r.services?.length) {
    return (
      <>
        <div className="nqd-sec-head">流媒体与服务</div>
        <div className="nqd-empty-row">
          {failed ? "平台检测结果加载失败" : "暂无检测报告"}
        </div>
      </>
    );
  }
  const s = {
    good: 0,
    warn: 0,
    crit: 0,
    none: 0,
  };
  for (const d of r.services) {
    s[unlockTone(d.status)] += 1;
  }
  const length = r.services.length;
  const l = (data?.families || []).find(
    (d) => d.report?.services?.length && d.report !== r && d.report.id !== r.id,
  );
  const i = l?.report
    ? l.report.services.filter((d) => unlockTone(d.status) === "good").length
    : 0;
  return (
    <>
      <div className="nqd-sec-head">
        流媒体与服务
        <span className="nqd-note">
          {"检测于 "}
          {agoLabel(r.checkedAt / 1000, now)}
          {r.family ? ` · ${r.family}` : ""}
        </span>
        <span className="end">
          <span
            className={`nqd-pill ${s.good / length >= 0.8 ? "good" : "warn"}`}
          >
            {l?.report && r.family ? `${r.family} ` : ""}
            {s.good}
            {" / "}
            {length}
            {" 可用"}
          </span>
          {l?.report && (
            <span
              className={`nqd-pill ${i / l.report.services.length >= 0.8 ? "good" : "warn"}`}
              data-tooltip={`${l.family} 出口 · 检测于 ${agoLabel(l.report.checkedAt / 1000, now)}${l.skipped ? " · 最近一次未测" : ""}`}
            >
              {l.family} {i}
              {" / "}
              {l.report.services.length}
              {" 可用"}
            </span>
          )}
        </span>
      </div>
      <div className="nqd-ratio" aria-hidden="true">
        {["good", "warn", "crit", "none"]
          .filter((d) => s[d])
          .map((className) => (
            <i
              className={className}
              style={{
                flex: s[className],
              }}
              data-tooltip={`${UNLOCK_LABELS[className]} ${s[className]}`}
              key={className}
            />
          ))}
      </div>
      <div className="nqd-svc">
        {r.services.map((d) => {
          const u = unlockTone(d.status);
          return (
            <span
              className={`nqd-sv ${u}`}
              data-tooltip={`${d.name} · ${UNLOCK_LABELS[u]}${d.region ? ` · ${d.region.toUpperCase()}` : ""}`}
              key={d.id}
            >
              <span className="d" />
              <span className="n">{d.name}</span>
              {d.region ? <span className="r">{d.region}</span> : null}
            </span>
          );
        })}
      </div>
    </>
  );
}
const isRespondingHop = (n) => n.host !== "*" && (n.hopIp ?? n.host) !== "*";
function endpointAvg(n) {
  for (let t = n.hops.length - 1; t >= 0; t--) {
    const a = n.hops[t];
    if (isRespondingHop(a) && typeof a.avgMs === "number" && a.avgMs > 0) {
      return a.avgMs;
    }
  }
  return null;
}
(() => {
  let n = null;
  try {
    n = new Intl.DisplayNames(["zh-CN"], {
      type: "region",
    });
  } catch {
    n = null;
  }
  return (t) => {
    const a = String(t || "").trim();
    if (!n || !/^(?:[A-Za-z]{2}|\d{3})$/.test(a)) {
      return a;
    }
    try {
      return n.of(a.toUpperCase()) || a;
    } catch {
      return a;
    }
  };
})();
const ROUTE_CACHE_MS = 60000;
function routeSnapshot(n, snapshot) {
  const a =
    n.targets.find(
      (d) => d.targetHost.toLowerCase() === snapshot.targetHost.toLowerCase(),
    ) ?? null;
  const endpointAvgMs = snapshot.endpointAvgMs ?? endpointAvg(snapshot);
  const endpointLossPct = snapshot.endpointLossPct ?? 0;
  const n_focus = n.focus;
  const l = !!(n_focus && a && n_focus.targetKey === a.targetKey);
  const focus = {
    targetKey: a?.targetKey ?? `location:${snapshot.targetHost}`,
    snapshotId: snapshot.snapshotId,
    createdAt: snapshot.createdAt,
    targetHost: snapshot.targetHost,
    displayName: a?.displayName ?? snapshot.displayName ?? snapshot.targetHost,
    isp: a?.isp ?? "intl",
    triggerType: "schedule",
    carrierTag: snapshot.carrierTag || a?.carrierTag || "unknown",
    endpointAvgMs,
    endpointLossPct,
    destinationReached: snapshot.destinationReached !== false,
    bottleneck: a?.bottleneck ?? null,
    stableSinceAt: a?.stableSinceAt ?? snapshot.createdAt,
    anomalySinceAt: endpointLossPct >= 1 ? snapshot.createdAt : null,
    probeCountInRun: a?.probeCountInRun ?? 1,
    changeCount30d: a?.changeCount30d ?? 0,
    hops: snapshot.hops,
    hopTrends: l && n_focus ? n_focus.hopTrends : {},
    ghost: l && n_focus ? n_focus.ghost : null,
    events: l && n_focus ? n_focus.events : [],
  };
  return {
    ...n,
    focus,
  };
}
function RouteSection({ node, location = null, onDismissLocation }) {
  const o = useStableValue(node.id, 250);
  const r = o === node.id;
  const [s, c] = useState(location?.snapshot?.targetHost ?? "");
  const [l, i] = useState(!!location?.snapshot);
  const d = location?.snapshot?.snapshotId ?? "";
  const u = location?.snapshot?.targetHost ?? "";
  useEffect(() => {
    c(u);
    i(!!d);
  }, [node.id, d, u]);
  const v = r ? `route-board|${o}|${s}` : null;
  const m = useCachedRequest(v, ROUTE_CACHE_MS, (q) => fetchMtrBoard(o, s, q), {
    keepPrevious: true,
  });
  const [g, y] = useState(null);
  const f = useRef(new Set());
  const b = (m.data?.backfillPending && m.data.focus?.snapshotId) || "";
  useEffect(() => {
    if (!r || !v || !b) {
      return;
    }
    const q = `${o}|${b}`;
    if (f.current.has(q)) {
      return;
    }
    f.current.add(q);
    if (f.current.size > 120) {
      const $ = f.current.values().next().value;
      if ($) {
        f.current.delete($);
      }
    }
    const abortController = new AbortController();
    const N = setTimeout(() => {
      if (!abortController.signal.aborted) {
        fetchMtrBoard(o, s, abortController.signal)
          .then(($) => {
            if (!abortController.signal.aborted && $) {
              y({
                key: v,
                board: $,
              });
            }
          })
          .catch(() => {});
      }
    }, 2500);
    return () => {
      clearTimeout(N);
      abortController.abort();
    };
  }, [r, v, b, o, s]);
  const k = useMemo(() => {
    const q = v && g?.key === v ? g.board : m.data;
    if (q) {
      if (l && location?.snapshot && location.snapshot.hops?.length) {
        return routeSnapshot(q, location.snapshot);
      }
      return q;
    }
    return null;
  }, [v, g, m.data, l, location?.snapshot]);
  const S = location?.showNotice ? (
    <div className="nqd-route-location text-xs text-theme-secondary">
      {location.snapshot
        ? `最近的路由检测：${formatSlotTime(location.snapshot.createdAt * 1000)}，目标 ${location.snapshot.targetHost}（与异常相差 ${Math.round(Math.abs(location.snapshot.createdAt - location.at) / 60)} 分钟）${location.matched ? "" : "；路由监控与这条线路的探测地址不同"}`
        : "该时段前后 24 小时内没有这台节点的路由检测记录"}
      <button
        type="button"
        className="ds-button"
        data-shape="square"
        data-variant="ghost"
        data-size="sm"
        aria-label="关闭提示"
        onClick={() => {
          i(false);
          onDismissLocation?.();
        }}
      >
        <Icon name="close" />
      </button>
    </div>
  ) : null;
  if (!r || (m.loading && !k)) {
    return (
      <>
        {S}
        <div className="nqd-targets" aria-hidden="true">
          <span className="nqd-sk nq-height-30px-width-120px-radius-999px" />
          <span className="nqd-sk nq-height-30px-width-96px-radius-999px" />
        </div>
        <section className="nqd-sec">
          <div className="nqd-sec-head">线路走向</div>
          <div className="nqd-map-wrap">
            <span className="nqd-sk nq-position-absolute-inset-0-radius-10px" />
          </div>
        </section>
      </>
    );
  }
  if (!k || (k.targets.length === 0 && !k.focus)) {
    return (
      <>
        {S}
        <section className="nqd-sec">
          <div className="nqd-sec-head">线路走向</div>
          <div className="nqd-empty-row">
            {m.error ? "路由检测记录加载失败" : "这台节点暂无定时路由检测记录"}
          </div>
        </section>
        <a
          className="nqd-link"
          href={`/stats/${encodeURIComponent(node.id)}/#mtr-monitor`}
        >
          路由监控
          <Icon name="arrow-up-right" />
        </a>
      </>
    );
  }
  return (
    <>
      {S}
      {m.error ? (
        <div
          className="nqd-route-location text-xs text-theme-secondary"
          role="alert"
        >
          切换路由目标失败，当前仍展示上次结果
        </div>
      ) : null}
      <RouteWorkspace
        board={k}
        variant="drawer"
        admin
        loadingFocus={m.loading}
        onSelectTarget={(q) => {
          i(false);
          c(q);
          onDismissLocation?.();
        }}
      />
      <a
        className="nqd-link"
        href={`/stats/${encodeURIComponent(node.id)}/#mtr-monitor`}
      >
        完整路由监控
        <Icon name="arrow-up-right" />
      </a>
    </>
  );
}
const DRAWER_SIZE_KEY = prefKey("networkDrawerSize").key;
function readDrawerExpanded() {
  try {
    return localStorage.getItem(DRAWER_SIZE_KEY) === "expanded";
  } catch {
    return false;
  }
}
function saveDrawerExpanded(n) {
  try {
    localStorage.setItem(DRAWER_SIZE_KEY, n ? "expanded" : "auto");
  } catch {}
}
function NodeDrawer(n) {
  const t = ipInfoAllowed(useBootstrap());
  const [a, o] = useState(() => readNqTab(location.search) ?? "net");
  const [r, s] = useState(null);
  const [routePending, l] = useState(false);
  const i = useRef(null);
  useEffect(() => {
    s(null);
    l(false);
    return () => {
      i.current?.abort();
    };
  }, [n.node.id, n.isAdmin]);
  const onRoute = async (at, O) => {
    if (!n.isAdmin) {
      return;
    }
    i.current?.abort();
    const abortController = new AbortController();
    i.current = abortController;
    const ce = n.node.id;
    l(true);
    try {
      const me = await fetchNearestMtr(ce, at, O, abortController.signal);
      if (abortController.signal.aborted) {
        return;
      }
      const pe = me.items[0];
      const snapshot =
        [pe?.before, pe?.after]
          .filter((J) => !!J)
          .sort(
            (J, ve) => Math.abs(J.createdAt - at) - Math.abs(ve.createdAt - at),
          )[0] ?? null;
      const snapshots = me.items.flatMap((J) =>
        [J.before, J.after].filter((ve) => !!ve),
      );
      s({
        sid: ce,
        at,
        snapshot,
        snapshots,
        matched: pe?.matched === true,
        showNotice: true,
      });
      o("route");
    } catch {
      if (abortController.signal.aborted) {
        return;
      }
      toast("路由检测记录加载失败", "error");
    } finally {
      if (i.current === abortController && !abortController.signal.aborted) {
        l(false);
      }
    }
  };
  const [root, v] = useState(null);
  const m = useRef(null);
  const panelRef = useCallback((P) => {
    m.current = P;
    v(P);
  }, []);
  const y = useRef(null);
  const [f, b] = useState(readDrawerExpanded);
  const k = () => {
    const y_current = y.current;
    const O = y_current?.getBoundingClientRect().top ?? 0;
    const B = y_current
      ? Array.from(
          y_current.querySelectorAll(".nqd-pane:not([hidden]) .nqd-sec"),
        ).find((pe) => pe.getBoundingClientRect().bottom > O + 1)
      : undefined;
    const ce = B ? B.getBoundingClientRect().top - O : 0;
    const me = !f;
    saveDrawerExpanded(me);
    flushSync(() => b(me));
    if (y_current && B) {
      y_current.scrollTop +=
        B.getBoundingClientRect().top -
        y_current.getBoundingClientRect().top -
        ce;
    }
  };
  const S = useRef(n);
  S.current = n;
  useEffect(() => {
    const P = (O) => {
      if (O.defaultPrevented || m.current?.inert) {
        return;
      }
      const S_current = S.current;
      if (document.querySelector(".nqb-compare")) {
        return;
      }
      const ce = /INPUT|SELECT|TEXTAREA/.test(
        document.activeElement?.tagName || "",
      );
      if ((O.key === "ArrowUp" || O.key === "ArrowDown") && !ce) {
        O.preventDefault();
        S_current.onNav(O.key === "ArrowUp" ? -1 : 1);
        return;
      }
    };
    document.addEventListener("keydown", P);
    return () => document.removeEventListener("keydown", P);
  }, []);
  useEffect(() => {
    if (y.current) {
      y.current.scrollTop = 0;
    }
  }, [a]);
  const q = useRef(null);
  const M = (P) => {
    if (!(!n.narrow || P.target.closest("button,a"))) {
      q.current = {
        y0: P.clientY,
        dy: 0,
      };
      P.currentTarget.setPointerCapture(P.pointerId);
      if (m.current) {
        m.current.classList.add("is-dragging");
      }
    }
  };
  const N = (P) => {
    if (!(!q.current || !m.current)) {
      q.current.dy = Math.max(0, P.clientY - q.current.y0);
      m.current.style.transform = `translateY(${q.current.dy}px)`;
    }
  };
  const $ = () => {
    const q_current = q.current;
    q.current = null;
    if (!(!q_current || !m.current)) {
      m.current.classList.remove("is-dragging");
      m.current.style.transform = "";
      if (q_current.dy > 110) {
        n.onClose();
      }
    }
  };
  const L = async () => {
    const P = nqUrl(location.origin, n.node.id, n.model.board.range, G);
    if (await copyText(P)) {
      toast("链接已复制，打开即定位到这台", "success");
    } else {
      toast(P, "info");
    }
  };
  const { node, model, mode } = n;
  const model_board = model.board;
  const size = node.cells.size;
  const Y = [
    ["net", "网络"],
    ...(t ? [["ip", "IP 质量"]] : []),
    ...(n.isAdmin ? [["route", "路由"]] : []),
  ];
  const G = Y.some(([P]) => P === a) ? a : "net";
  useEffect(() => {
    setNqQuery("tab", G === "net" ? null : G);
  }, [G]);
  useEffect(() => () => setNqQuery("tab", null), []);
  return (
    <Dialog
      variant="drawer"
      size={f && !n.narrow ? "screen" : "wide"}
      className="nqb nqd"
      title={node.name}
      onClose={n.onClose}
      panelRef={panelRef}
      header={(P) => (
        <header
          className="nqd-head"
          onPointerDown={M}
          onPointerMove={N}
          onPointerUp={$}
          onPointerCancel={$}
        >
          <div className="nqd-grab" aria-hidden="true" />
          <div className="nqd-row1">
            {node.country?.flag ? (
              <img
                className="nqd-flag"
                src={flagUrl(node.country?.code) ?? undefined}
                alt=""
              />
            ) : null}
            <h2 id={P} className="nqd-name" data-tooltip={node.name}>
              {node.name}
            </h2>
            <span className="nqd-acts">
              <span className="ds-segmented nqd-nav" data-size="sm">
                <button
                  type="button"
                  data-tooltip="上一台（↑）"
                  aria-label="上一台"
                  disabled={n.position.index <= 0}
                  onClick={() => n.onNav(-1)}
                >
                  <Icon name="previous" />
                </button>
                <span className="nqd-pos">
                  {n.position.index >= 0
                    ? `${n.position.index + 1} / ${n.position.total}`
                    : "—"}
                </span>
                <button
                  type="button"
                  data-tooltip="下一台（↓）"
                  aria-label="下一台"
                  disabled={
                    n.position.index < 0 ||
                    n.position.index >= n.position.total - 1
                  }
                  onClick={() => n.onNav(1)}
                >
                  <Icon name="next" />
                </button>
              </span>

              <button
                type="button"
                className="ds-button nqd-ib"
                data-size="sm"
                aria-pressed={n.picked}
                aria-label={n.picked ? "已加入对比" : "对比"}
                data-tooltip={n.picked ? "已加入对比" : "对比"}
                onClick={n.onPick}
              >
                <Icon name="compare" />
                <span className="tx">{n.picked ? "已加入对比" : "对比"}</span>
              </button>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-shape="square"
                data-tooltip="复制这台的链接"
                aria-label="复制链接"
                onClick={L}
              >
                <Icon name="copy-link" />
              </button>
              {n.narrow ? null : (
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-shape="square"
                  aria-pressed={f}
                  data-tooltip={f ? "还原" : "展开"}
                  aria-label={f ? "还原" : "展开"}
                  onClick={k}
                >
                  <Icon name={f ? "exit-fullscreen" : "fullscreen"} />
                </button>
              )}
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-shape="square"
                data-tooltip="关闭（Esc）"
                aria-label="关闭"
                onClick={n.onClose}
              >
                <Icon name="close" />
              </button>
            </span>
          </div>
          <div className="nqd-meta">
            {[node.country?.name, node.group, `${size} 条线路`]
              .filter(Boolean)
              .map((O, B) => (
                <span className="it" key={B}>
                  {O}
                </span>
              ))}
            <span className="it">
              <span className={`dot${node.online ? "" : " off"}`} />
              {node.online ? "在线" : "离线"}
            </span>
            <div className="nqd-meta-ctrl">
              {mode.kind === "slot" ? (
                <button
                  type="button"
                  className="nqd-mode slot"
                  data-tooltip="回到整段"
                  aria-label="退出回看，回到整段"
                  onClick={n.onReplayEnd}
                >
                  <Icon name="history" />
                  <span>
                    {"回看 "}
                    {slotLabel(model_board, mode.k)}
                  </span>
                  <Icon name="close" />
                </button>
              ) : null}
              <div
                className="ds-segmented nqb-seg"
                data-size="sm"
                role="group"
                aria-label="时间范围"
              >
                {NQ_RANGES.map((O) => (
                  <button
                    type="button"
                    aria-pressed={O === n.range}
                    disabled={n.deniedRanges.has(O)}
                    data-tooltip={n.deniedRanges.get(O)}
                    onClick={() => n.onRange(O)}
                    key={O}
                  >
                    {rangeLabel(O)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`ds-button nqb-peak${mode.kind !== "slot" && n.peakOn ? " on" : ""}`}
                data-size="sm"
                aria-pressed={mode.kind !== "slot" && n.peakOn}
                aria-label="晚高峰"
                disabled={!n.peakSupported}
                data-tooltip={
                  n.peakSupported
                    ? `仅统计北京时间 ${model_board.peak[0]}:00–${model_board.peak[1]}:00`
                    : "小时数据保留不足 30 天，无法统计晚高峰"
                }
                onClick={n.onPeak}
              >
                <Icon name="peak-hours" />
                <span className="nqb-peak-text">晚高峰</span>
              </button>
            </div>
          </div>
          <nav className="nqd-tabs" role="tablist">
            {Y.map(([O, B]) => (
              <button
                type="button"
                role="tab"
                aria-selected={G === O}
                className={G === O ? "on" : undefined}
                onClick={() => o(O)}
                key={O}
              >
                {B}
              </button>
            ))}
            <span className="nqd-keys" aria-hidden="true">
              <kbd>↑</kbd>
              <kbd>↓</kbd>切换节点
            </span>
          </nav>
        </header>
      )}
    >
      <div ref={y} className="nqd-body">
        <div className="nqd-pane" hidden={G !== "net"}>
          <NodeDetail
            node={node}
            targets={model.targets}
            board={model_board}
            mode={mode}
            slots={n.slots}
            peakOn={n.peakOn}
            root={root}
            active={G === "net"}
            onTarget={n.onTarget}
            isAdmin={n.isAdmin}
            routePending={routePending}
            onRoute={onRoute}
          />
        </div>
        {G === "ip" ? (
          <div className="nqd-pane">
            <IpSection node={node} isAdmin={n.isAdmin} />
          </div>
        ) : null}
        {G === "route" && n.isAdmin ? (
          <div className="nqd-pane">
            <ErrorBoundary name="路由" key={node.id}>
              <RouteSection
                node={node}
                board={model_board}
                mode={mode}
                root={root}
                narrow={n.narrow}
                location={r?.sid === node.id ? r : null}
                onDismissLocation={() =>
                  s((P) => {
                    if (P) {
                      return {
                        ...P,
                        showNotice: false,
                      };
                    }
                    return null;
                  })
                }
              />
            </ErrorBoundary>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
function CompareDrawer(n) {
  const [t, a] = useState(null);
  const [o, r] = useState(() => new Map());
  const [s, c] = useState(true);
  const [l, i] = useState(null);
  const [d, u] = useState(0);
  const [v, m] = useState(0);
  useEffect(() => {
    const abortController = new AbortController();
    c(true);
    i(null);
    u(0);
    Promise.all(
      n.nodes.map(($) =>
        fetchNqBoardFor($.id, n.range, abortController.signal, n.end).then(
          (L) => ({
            ok: true,
            id: $.id,
            series: L,
          }),
          (L) => ({
            ok: false,
            id: $.id,
            error: L,
          }),
        ),
      ),
    ).then(($) => {
      if (abortController.signal.aborted) {
        return;
      }
      const map = new Map();
      let T = null;
      let se = 0;
      for (const I of $) {
        if (I.ok) {
          map.set(I.id, I.series);
        } else {
          se += 1;
          if (!T) {
            T = I.error;
          }
        }
      }
      r(map);
      u(se);
      i(T);
      c(false);
    });
    return () => abortController.abort();
  }, [n.nodes, n.range, n.end, v]);
  const g = useMemo(() => {
    const set = new Set();
    n.nodes.forEach(($) => $.cells.forEach((L, T) => set.add(T)));
    return [
      ...new Set([...set].sort(($, L) => $ - L).map(($) => n.targets[$].isp)),
    ];
  }, [n.nodes, n.targets]);
  const y = useMemo(() => {
    const set = new Set();
    n.nodes.forEach(($) => $.cells.forEach((L, T) => set.add(T)));
    return [...set]
      .sort(($, L) => $ - L)
      .filter(($) => !t || n.targets[$].isp === t);
  }, [n.nodes, n.targets, t]);
  const { common, wins } = winCounts(n.nodes, y, n.mode, n.slots);
  const k = [...n.nodes].sort(
    (N, $) => (wins.get($.id) ?? 0) - (wins.get(N.id) ?? 0),
  );
  const S = useMemo(() => {
    const N = new Set(common.length ? common : y);
    return n.nodes.flatMap(($, L) => {
      const T = o.get($.id);
      if (!T) {
        return [];
      }
      const se = targetLines(T, n.targets).filter((Y) => N.has(Y.ti));
      const I = averageSeries(
        se.map((Y) => Y.lat),
        T.t.length,
      );
      const E = averageSeries(
        se.map((Y) => Y.loss),
        T.t.length,
      );
      const points = chartPoints(T.t, I, E, commonSkips(se));
      return [
        {
          name: $.name,
          color: CHART_LINE_COLORS[L % CHART_LINE_COLORS.length],
          width: 2,
          points,
        },
      ];
    });
  }, [o, n.nodes, common, y]);
  const q = useNqChart(S, {
    peak: n.peak,
  });
  const M = [...new Set(y.map((N) => n.targets[N].isp))].flatMap((N) => {
    const $ = y.filter((L) => n.targets[L].isp === N);
    return [
      <tr className="group" key={`g:${N}`}>
        <td>{ispLabel(N)}</td>
        {n.nodes.map((L) => {
          const T = combineCells(L, $, n.mode, n.slots);
          return (
            <td key={L.id}>
              {isTotalLossCell(T)
                ? "无响应"
                : T && T.avg !== null
                  ? `均 ${formatLatency(T.avg)}ms`
                  : "—"}
            </td>
          );
        })}
      </tr>,
      ...$.map((L) => {
        const T = n.nodes.map((I) => cellValue(I, L, n.mode, n.slots));
        const se = Math.min(...T.map(cellScore));
        return (
          <tr key={L}>
            <td>
              {n.targets[L].name}
              <span className="muted">{n.targets[L].group}</span>
            </td>
            {T.map((I, E) => (
              <td
                className={[
                  I && Number.isFinite(se) && cellScore(I) === se ? "best" : "",
                  I && (I.loss ?? 0) >= 3 ? "hot" : "",
                ].join(" ")}
                key={n.nodes[E].id}
              >
                {I && I.avg !== null ? (
                  <span className={`t${cellLevel(I.avg, I.loss)}`}>
                    <span className="nqb-ms">
                      {formatLatency(I.avg)}
                      <small>ms</small>
                    </span>
                    {(I.loss ?? 0) >= 0.1 ? (
                      <span className="nqb-sub"> {formatLoss(I.loss)}</span>
                    ) : null}
                  </span>
                ) : isTotalLossCell(I) ? (
                  <span className="nqb-ms">无响应</span>
                ) : (
                  <span className="muted">未监测</span>
                )}
              </td>
            ))}
          </tr>
        );
      }),
    ];
  });
  return (
    <Dialog
      className="nqb nqb-compare"
      size="screen"
      title="节点对比"
      onClose={n.onClose}
      header={(N) => (
        <div className="nqb-top">
          <h2 id={N} className="nqb-title">
            节点对比
          </h2>
          <span className="nqb-note nq-padding-0">{n.modeLabel}</span>
          <div className="nqb-right">
            <button type="button" className="ds-button" onClick={n.onClose}>
              关闭
            </button>
          </div>
        </div>
      )}
    >
      <div className="nqb-tool nq-border-bottom-0-padding-top-0">
        <span>运营商</span>
        <div className="nqb-chips">
          <button
            type="button"
            className={`nqb-chip${t === null ? " on" : ""}`}
            onClick={() => a(null)}
          >
            全部
          </button>
          {g.map((N) => (
            <button
              type="button"
              className={`nqb-chip${t === N ? " on" : ""}`}
              onClick={() => a(N)}
              key={N}
            >
              {ispLabel(N)}
            </button>
          ))}
        </div>
      </div>
      <div className="nqb-drawer-body">
        <div className={`nqb-verdict${common.length ? "" : " warn"}`}>
          <Icon name={common.length ? "best-result" : "info"} />
          <div>
            {common.length ? (
              <>
                <b>{k[0].name}</b>
                {" 在 "}
                {common.length}
                {" 条共同线路中 "}
                {wins.get(k[0].id)}
                {" 条最快"}
                <div>
                  {k
                    .slice(1)
                    .map((N) => `${N.name} ${wins.get(N.id)} 条`)
                    .join("，")}
                </div>
              </>
            ) : (
              "没有共同监测的线路"
            )}
          </div>
        </div>
        <section className="nqb-sec">
          <div className="nqb-sec-head">
            延迟叠加
            <span className="nqb-note nq-padding-0">
              每台一条线，取{common.length ? "共同线路" : "全部线路"}均值
            </span>
            {!s && d > 0 && d < n.nodes.length ? (
              <StateNote
                note="failed"
                subject="部分节点曲线"
                failedText={staleText(l, "部分节点曲线加载失败")}
                onRetry={() => m((N) => N + 1)}
              />
            ) : null}
          </div>
          <div
            className={`nqd-chart-wrap${s ? " is-loading" : ""}`}
            aria-busy={s}
          >
            <div ref={q} className="nqb-chart nq-height-280px" />
            {s ? <span className="nqd-sk nqd-chart-sk" /> : null}
            {!s && d === n.nodes.length ? (
              <div className="nqd-chart-msg">
                <ErrorState
                  error={l}
                  fallbackTitle="曲线加载失败"
                  size="compact"
                  onRetry={() => m((N) => N + 1)}
                />
              </div>
            ) : !s &&
              !S.some((N) =>
                N.points.some(($) => $[1] !== null || $[2] !== null),
              ) ? (
              <div className="nqd-chart-msg">这段时间没有曲线数据</div>
            ) : null}
          </div>
        </section>
        <section className="nqb-sec">
          <div className="nqb-sec-head">
            逐线路
            <span className="nqb-note nq-padding-0">下划线为该线路最优</span>
          </div>
          <div className="nq-overflow-x-auto">
            <table className="nqb-detail">
              <thead>
                <tr>
                  <th>线路</th>
                  {n.nodes.map((N) => (
                    <th key={N.id}>{N.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>{M}</tbody>
            </table>
          </div>
        </section>
      </div>
    </Dialog>
  );
}
const MAX_OVERLAY = 12;
const hasLineSample = (n) => !!n && (n.avg !== null || n.loss !== null);
function LatencyOverlay({ nodes, board, targetId, peak }) {
  const [r, s] = useState(null);
  const [c, l] = useState(null);
  const [i, d] = useState(0);
  const u = useRef(new Map());
  const v = JSON.stringify(nodes.map((f) => f.id));
  useEffect(() => {
    const b = JSON.parse(v).filter((q) => !u.current.has(q));
    if (!b.length) {
      return;
    }
    const abortController = new AbortController();
    const S = Array.from(
      {
        length: Math.ceil(b.length / MAX_OVERLAY),
      },
      (q, M) => b.slice(M * MAX_OVERLAY, (M + 1) * MAX_OVERLAY),
    );
    l(null);
    Promise.all(
      S.map((q) =>
        fetchNqSlotsFor(q, board.range, board.end, abortController.signal),
      ),
    ).then(
      (q) => {
        if (!(abortController.signal.aborted || !q.length)) {
          for (const M of q) {
            for (const N of M.nodes) {
              u.current.set(N.sid, N);
            }
          }
          s((M) => ({
            ...(M ?? q[0]),
            t: q[0].t,
            nodes: Array.from(u.current.values()),
          }));
        }
      },
      (q) => {
        if (!abortController.signal.aborted) {
          l(q);
        }
      },
    );
    return () => abortController.abort();
  }, [v, board.range, board.end, i]);
  const m = useMemo(
    () =>
      nodes.flatMap((f, b) => {
        const k = r?.nodes
          .find((S) => S.sid === f.id)
          ?.lines.find((S) => S.id === targetId);
        if (!r || !k) {
          return [];
        }
        return [
          {
            name: f.name,
            color: CHART_LINE_COLORS[b % CHART_LINE_COLORS.length],
            width: 2,
            points: chartPoints(r.t, k.lat, k.loss, k.skip),
          },
        ];
      }),
    [r, nodes, targetId],
  );
  const g = useNqChart(m, {
    peak: peak ? board.peak : null,
  });
  const y =
    r && !m.some((f) => f.points.some((b) => b[1] !== null || b[2] !== null));
  return (
    <section className="nqb-sec">
      <div className="nqb-sec-head">
        延迟叠加<span className="nqb-note nq-padding-0">每台节点一条线</span>
      </div>
      <div className="nqt-legend">
        {nodes.map((f, b) => (
          <span className="nqt-legend-item" key={f.id}>
            <span
              className="nqt-swatch"
              style={{
                "--nqt-line-color":
                  CHART_LINE_COLORS[b % CHART_LINE_COLORS.length],
              }}
            />
            {f.name}
          </span>
        ))}
      </div>
      <div
        className={`nqd-chart-wrap${!r && !c ? " is-loading" : ""}`}
        aria-busy={!r && !c}
      >
        <div ref={g} className="nqd-chart" />
        {!r && !c ? <span className="nqd-sk nqd-chart-sk" /> : null}
        {c ? (
          <div className="nqd-chart-msg">
            <ErrorState
              error={c}
              fallbackTitle="曲线加载失败"
              size="compact"
              onRetry={() => d((f) => f + 1)}
            />
          </div>
        ) : y ? (
          <div className="nqd-chart-msg">这段时间没有曲线数据</div>
        ) : null}
      </div>
    </section>
  );
}
function TargetDrawer(n) {
  const { model, ti, ctx } = n;
  const r = model.targets[ti];
  const [s, c] = useState([]);
  const { maxCurves } = useNqChartOptions();
  const i = maxCurves || Infinity;
  const [d, u] = useState({
    key: "score",
    asc: false,
  });
  const v = useMemo(
    () => buildBoardModel(model, ti, ctx.mode, ctx.slots, d),
    [model, ti, ctx.mode, ctx.slots, d],
  );
  const m = v.filter(({ r }) => hasLineSample(r));
  const length = m.filter(
    ({ r }) =>
      isTotalLossCell(r) ||
      (r.loss ?? 0) >= QUALITY_THRESHOLDS.loss.warning ||
      (r.avg ?? 0) >= QUALITY_THRESHOLDS.latency.critical,
  ).length;
  const y = median(m.map(({ r }) => r.avg));
  const f = median(m.map(({ r }) => r.loss));
  const b = useMemo(
    () =>
      s.flatMap((q) => {
        const M = model.byId.get(q);
        if (M?.cells.has(ti)) {
          return [M];
        }
        return [];
      }),
    [s, model, ti],
  );
  const k = (q) =>
    c((M) => {
      const N = M.filter(($) => model.byId.get($)?.cells.has(ti));
      if (N.includes(q)) {
        return N.filter(($) => $ !== q);
      }
      if (N.length < i) {
        return [...N, q];
      }
      return N;
    });
  const S = (q, M) => (
    <th
      aria-sort={d.key === q ? (d.asc ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="nqb-sort"
        onClick={() =>
          u({
            key: q,
            asc: d.key === q ? !d.asc : false,
          })
        }
      >
        {M}
        {d.key === q ? <Icon name={d.asc ? "sort-asc" : "sort-desc"} /> : null}
      </button>
    </th>
  );
  return (
    <Dialog
      className={`nqb nqb-compare nqt${ctx.replayK !== null ? " is-replay" : ""}`}
      size="screen"
      title={r.name}
      onClose={n.onClose}
      header={(q) => (
        <div className="nqb-top">
          <h2 id={q} className="nqb-title">
            {r.name}
          </h2>
          <span className="nqb-note nq-padding-0">
            {r.group || "未分组"}
            {" · "}
            {ispLabel(r.isp)}
            {" · "}
            {n.modeLabel}
          </span>
          <div className="nqb-right">
            <button type="button" className="ds-button" onClick={n.onClose}>
              关闭
            </button>
          </div>
        </div>
      )}
    >
      <div className="nqb-drawer-body">
        <div className="nqb-verdict">
          {"跨节点中位延迟 "}
          {formatLatency(y)}
          {y === null ? "" : " ms"}
          {" · 中位丢包 "}
          {formatLoss(f)}
          {" · 异常节点 "}
          {length}
          {" / "}
          {m.length}
        </div>
        <p className="nqb-note nq-padding-0">
          同一条线路在各节点上的表现；多个节点同时异常，通常是目标或共同上游的问题
        </p>
        <section className="nqb-sec">
          <div className="nqb-sec-head">
            节点
            <span className="nqb-note nq-padding-0">
              勾选查看叠加曲线（
              {maxCurves ? `${b.length} / ${maxCurves}` : `已选 ${b.length}`}）
            </span>
          </div>
          <div className="nq-overflow-x-auto" data-layout-scroll="allowed">
            <table className="nqb-detail nqt-table">
              <colgroup>
                <col className="nqt-name-col" />
                <col />
                <col />
                <col />
                <col className="nqt-health-col" />
              </colgroup>
              <thead>
                <tr>
                  <th>节点</th>
                  {S("avg", "延迟")}
                  {S("loss", "丢包")}
                  <th>抖动</th>
                  <th>健康走势</th>
                </tr>
              </thead>
              <tbody>
                {v.map(({ node, r }) => (
                  <tr key={node.id}>
                    <td>
                      <div className="nqt-node">
                        <input
                          type="checkbox"
                          aria-label={`对比 ${node.name}`}
                          checked={s.includes(node.id)}
                          disabled={!s.includes(node.id) && b.length >= i}
                          onChange={() => k(node.id)}
                        />
                        <button
                          type="button"
                          className="nqt-node-link"
                          onClick={() => n.onOpen(node.id)}
                        >
                          {node.country?.flag ? (
                            <img
                              className="nqb-flag"
                              src={flagUrl(node.country?.code) ?? undefined}
                              alt=""
                              loading="lazy"
                            />
                          ) : null}
                          {node.name}
                        </button>
                      </div>
                    </td>
                    <td
                      className={r ? `t${cellLevel(r.avg, r.loss)}` : undefined}
                    >
                      <span
                        className={`nqb-ms${isTotalLossCell(r) ? " text-theme-error" : ""}`}
                      >
                        {r === undefined
                          ? "…"
                          : isTotalLossCell(r)
                            ? "无响应"
                            : r?.avg === null || !r
                              ? "—"
                              : `${formatLatency(r.avg)} ms`}
                      </span>
                    </td>
                    <td>{r === undefined ? "…" : formatLoss(r?.loss)}</td>
                    <td>
                      {r?.jit === null || !r
                        ? "—"
                        : `${formatLatency(r.jit)} ms`}
                    </td>
                    <td>
                      <HealthStrip
                        health={node.cells.get(ti).health}
                        replayK={ctx.replayK}
                        peak={ctx.peak}
                        peakSlots={ctx.peakSlots}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {v.length ? null : (
              <div className="nqb-empty">暂无节点监测这条线路</div>
            )}
          </div>
        </section>
        {b.length ? (
          <LatencyOverlay
            nodes={b}
            board={model.board}
            targetId={r.id}
            peak={ctx.peak}
            key={`${model.board.range}|${model.board.end}|${r.id}`}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
const MOBILE_QUERY = "(max-width: 760px)";
const GROUP_BY_KEY = prefKey("networkGroupBy").key;
function readGroupBy() {
  try {
    if (localStorage.getItem(GROUP_BY_KEY) === "line") {
      return "line";
    }
    return "isp";
  } catch {
    return "isp";
  }
}
function saveGroupBy(n) {
  try {
    localStorage.setItem(GROUP_BY_KEY, n);
  } catch {}
  return n;
}
const VIEW_KEY = prefKey("networkView").key;
function readViewMode() {
  try {
    if (localStorage.getItem(VIEW_KEY) === "cards") {
      return "cards";
    }
    return "table";
  } catch {
    return "table";
  }
}
function saveViewMode(n) {
  try {
    localStorage.setItem(VIEW_KEY, n);
  } catch {}
  return n;
}
function useIsMobile() {
  return useSyncExternalStore(
    (n) => {
      const t = window.matchMedia(MOBILE_QUERY);
      t.addEventListener("change", n);
      return () => t.removeEventListener("change", n);
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
  );
}
const MIN_BOARD_W = 420;
const MIN_COLS = 6;
let measureCtx = null;
function longestName(nodes) {
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (measureCtx) {
    measureCtx.font = `600 13px ${getComputedStyle(document.body).fontFamily}`;
    return nodes.reduce(
      (acc, node) => Math.max(acc, measureCtx.measureText(node.name).width),
      0,
    );
  }
  return 160;
}
function peakMask(n) {
  const length = n ? slotCount(n.board) : DEFAULT_SLOTS;
  if (!n) {
    return Array(length).fill(false);
  }
  const [a, o] = n.board.peak;
  return Array.from(
    {
      length,
    },
    (r, s) => {
      const c = n.board.start + s * n.board.slotSec;
      const l = slotEnd(n.board, s);
      if (n.board.slotSec >= 86400) {
        return l - c > a * 3600;
      }
      const i = (c + l) / 2;
      const d = ((Math.floor((i + 8 * 3600) / 3600) % 24) + 24) % 24;
      return d >= a && d < o;
    },
  );
}
export function NetworkQualityPage() {
  const n = useNqContext();
  usePageTitle("网络质量");
  const narrow = useIsMobile();
  const a = useRef(null);
  const [o, r] = useState(n.range);
  useEffect(() => {
    const h = () => setNqQuery("range", o === DEFAULT_NQ_RANGE ? null : o);
    h();
    window.addEventListener("popstate", h);
    return () => window.removeEventListener("popstate", h);
  }, [o]);
  const [s, c] = useState(() => {
    if (n.board) {
      return parseBoard(n.board);
    }
    return null;
  });
  const [l, i] = useState(!n.board && !n.rangeDenied);
  const [d, u] = useState(null);
  const [v, m] = useState(null);
  const [g, y] = useState(() => {
    if (n.rangeDenied) {
      return new Map([[n.range, n.rangeDenied]]);
    }
    return new Map();
  });
  const [f, b] = useState(null);
  const [k, S] = useState(false);
  const [q, onQuery] = useState("");
  const [N, $] = useState(null);
  const [L, T] = useState(readViewMode);
  const choices = useRef(new Map());
  const [I, E] = useState(readGroupBy);
  const [X, Y] = useState(() => new Map());
  const [G, P] = useState({
    key: "default",
    asc: true,
  });
  const [O, B] = useState(false);
  const [ce, me] = useState(n.defaultNodeScope !== "online");
  const [pe, je] = useState([]);
  const [D, J] = useState(null);
  const [ve, ae] = useState(null);
  const [we, Je] = useState(false);
  const [ge, _e] = useState(null);
  const [kn, onWidth] = useState(0);
  const Ue = s ? slotCount(s.board) : DEFAULT_SLOTS;
  const We = D !== null;
  const mode = D
    ? {
        kind: "slot",
        k: D.k,
      }
    : k
      ? {
          kind: "peak",
        }
      : {
          kind: "all",
        };
  const modeLabel =
    D && s ? slotLabel(s.board, D.k) : k ? "晚高峰" : rangeLabel(o);
  const Ee = useRef(null);
  const qe = useRef(null);
  const $e = useCallback(async (h, { quiet = false, pending = null } = {}) => {
    Ee.current?.abort();
    const abortController = new AbortController();
    Ee.current = abortController;
    if (!quiet) {
      i(true);
    }
    try {
      const fe = await (pending
        ? pending
            .then((re) => {
              if (re.rangeDenied) {
                throw new RangeDeniedError(re.rangeDenied);
              }
              if (!re.board) {
                throw new Error("预取结果为空");
              }
              return re.board;
            })
            .catch((re) => {
              if (re instanceof RangeDeniedError) {
                return Promise.reject(re);
              }
              return fetchNqBoard(h, abortController.signal);
            })
        : fetchNqBoard(h, abortController.signal));
      if (abortController.signal.aborted || Ee.current !== abortController) {
        return false;
      }
      qe.current?.abort();
      qe.current = null;
      c(parseBoard(fe));
      b(null);
      u(null);
      m(null);
      return true;
    } catch (error) {
      if (!(
        abortController.signal.aborted ||
        Ee.current !== abortController ||
        error.name === "AbortError"
      )) {
        if (error instanceof RangeDeniedError) {
          y((re) => new Map(re).set(h, error.message));
          toast(error.message, "warning");
        } else {
          u(error);
        }
      }
      return false;
    } finally {
      if (Ee.current === abortController && !quiet) {
        i(false);
      }
    }
  }, []);
  useEffect(() => {
    if (!n.board && !n.rangeDenied) {
      $e(n.range, {
        pending: pendingPageData(),
      });
    }
  }, []);
  useEffect(() => {
    if (g.has(o) || We) {
      return;
    }
    let h;
    let w = true;
    function z(re) {
      clearTimeout(h);
      if (!document.hidden) {
        h = setTimeout(K, re);
      }
    }
    function K() {
      $e(o, {
        quiet: true,
      }).then((re) => {
        if (w && !re) {
          z(MIN_REFRESH_MS);
        }
      });
    }
    const fe = () => {
      if (document.hidden) {
        clearTimeout(h);
        Ee.current?.abort();
        return;
      }
      K();
    };
    z(nextRefreshDelay(s?.board, Date.now()));
    document.addEventListener("visibilitychange", fe);
    return () => {
      w = false;
      clearTimeout(h);
      document.removeEventListener("visibilitychange", fe);
    };
  }, [$e, o, We, g, s]);
  const Ce = useCallback(() => {
    if (f || qe.current || !s) {
      return;
    }
    const s_board = s.board;
    const abortController = new AbortController();
    qe.current = abortController;
    m(null);
    fetchNqSlots(s_board.range, s_board.end, abortController.signal)
      .then((z) => {
        if (qe.current !== abortController) {
          return;
        }
        const K = sameBoardWindow(z, s_board);
        if (K) {
          b(K);
          m(null);
        }
      })
      .catch((z) => {
        if (z.name !== "AbortError" && qe.current === abortController) {
          m(z);
          toast(readFailureText(z, "回看数据加载失败"), "error");
        }
      })
      .finally(() => {
        if (qe.current === abortController) {
          qe.current = null;
        }
      });
  }, [f, s]);
  useEffect(() => () => qe.current?.abort(), []);
  useEffect(() => {
    if (We && !f) {
      Ce();
    }
  }, [We, f, Ce]);
  const Ge = s?.board.peakSupported !== false;
  useEffect(() => {
    if (!Ge) {
      S(false);
    }
  }, [Ge]);
  const onRange = useCallback(
    (h) => {
      if (h !== o) {
        J(null);
        r(h);
        $e(h).then((w) => {
          if (!w) {
            r((z) => {
              if (z === h) {
                return o;
              }
              return z;
            });
          }
        });
      }
    },
    [o, $e],
  );
  const onScrub = useCallback(
    (h, pinned) => {
      Ce();
      J({
        k: h,
        pinned,
        playing: false,
      });
    },
    [Ce],
  );
  const onReplayEnd = useCallback(() => J(null), []);
  const Be = useRef(null);
  const oe = useCallback(() => {
    if (Be.current !== null) {
      clearInterval(Be.current);
    }
    Be.current = null;
  }, []);
  const onTogglePlay = useCallback(() => {
    if (Be.current !== null) {
      oe();
      J(
        (w) =>
          w && {
            ...w,
            playing: false,
            pinned: true,
          },
      );
      return;
    }
    Ce();
    let h = D && D.k < Ue - 1 ? D.k : 0;
    J({
      k: h,
      pinned: true,
      playing: true,
    });
    Be.current = window.setInterval(() => {
      h += 1;
      if (h >= Ue) {
        oe();
        J(null);
        return;
      }
      J({
        k: h,
        pinned: true,
        playing: true,
      });
    }, MIN_BOARD_W);
  }, [Ce, D, Ue, oe]);
  useEffect(() => oe, [oe]);
  useEffect(() => {
    const h = () => {
      if (document.hidden) {
        oe();
        J(
          (w) =>
            w && {
              ...w,
              playing: false,
            },
        );
      }
    };
    document.addEventListener("visibilitychange", h);
    return () => document.removeEventListener("visibilitychange", h);
  }, [oe]);
  useEffect(() => {
    if (!D) {
      oe();
    }
  }, [D, oe]);
  useEffect(() => {
    const h = (w) => {
      if (!(we || (ve && w.key === "Escape"))) {
        if (w.key === "Escape" && D) {
          J(null);
          return;
        }
        if (
          (w.key === "ArrowLeft" || w.key === "ArrowRight") &&
          D &&
          !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "")
        ) {
          w.preventDefault();
          oe();
          const z = Math.max(
            0,
            Math.min(Ue - 1, D.k + (w.key === "ArrowLeft" ? -1 : 1)),
          );
          J({
            k: z,
            pinned: true,
            playing: false,
          });
        }
      }
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [D, ve, we, Ue, oe]);
  const targets = s?.targets ?? [];
  const C = useMemo(() => targetGroups(targets), [targets]);
  const R = useMemo(() => nameWidth(s ? longestName(s.nodes) : 120), [s]);
  const A = useMemo(() => {
    if (I === "isp") {
      return buildColumns(targets, {
        mode: I,
        group: N,
        expanded: new Set(),
      }).cols.flatMap((h) => {
        if (h.kind === "isp") {
          return [
            {
              isp: h.isp,
              lines: h.tis.length,
            },
          ];
        }
        return [];
      });
    }
    return [];
  }, [targets, I, N]);
  const F = [...visibleColumns(kn || 1200, R, A, SORT_OPTIONS.length, X)].join(`
`);
  const expanded = useMemo(
    () =>
      new Set(
        F
          ? F.split(`
`)
          : [],
      ),
    [F],
  );
  const te = useMemo(
    () =>
      buildColumns(targets, {
        mode: I,
        group: N,
        expanded,
      }),
    [targets, I, N, expanded],
  );
  const layout = fitColumns(kn || 1200, R, te.cols.length, SORT_OPTIONS.length);
  const Te = SORT_OPTIONS.slice(0, layout.infoCount);
  const Me = useMemo(
    () => [
      ...Te.filter((h) => h.front).map((h) => ({
        kind: "info",
        key: h.key,
        label: h.label,
        sub: h.sub,
      })),
      ...te.cols,
      ...Te.filter((h) => !h.front).map((h) => ({
        kind: "info",
        key: h.key,
        label: h.label,
        sub: h.sub,
      })),
    ],
    [te.cols, layout.infoCount],
  );
  const Fe = q.trim().toLowerCase();
  const $n = JSON.stringify([
    Fe,
    O,
    G,
    N,
    I,
    [...expanded],
    k,
    ce,
    s?.board.range,
    s ? s.nodes.length > 0 : false,
  ]);
  // 顺序只在改了筛选或排序时重排，免得数据一刷新行就跳来跳去
  const Xe = useRef({
    key: "",
    ids: [],
  });
  if (s && Xe.current.key !== $n) {
    const h = filterColumns(s, Fe, ce, N);
    Xe.current = {
      key: $n,
      ids: sortNodes(h, G, Me, mode, f).map((w) => w.id),
    };
  }
  const listed = useMemo(() => {
    if (!s) {
      return [];
    }
    const h = new Set(Xe.current.ids);
    const w = Xe.current.ids.map((K) => s.byId.get(K)).filter((K) => !!K);
    const z = s.nodes.filter(
      (K) => !h.has(K.id) && (ce || K.online) && !Fe && !N,
    );
    return [...w, ...z];
  }, [s, Xe.current.ids]);
  // 哪些节点在丢包，每次都按眼前的数据重新挑：刷新、回放换了时段都会变。回放的数据还没读到时，先照回放之前的挑
  const rows = useMemo(() => {
    if (!O) {
      return listed;
    }
    const h = D && !f ? { kind: k ? "peak" : "all" } : mode;
    return listed.filter((w) => w.online && lossySlots(w, h, f).length > 0);
  }, [listed, O, D?.k, k, f]);
  const _ = useMemo(() => {
    if (!s) {
      return {
        online: 0,
        total: 0,
        lines: 0,
        issues: 0,
        offline: 0,
        sampled: false,
      };
    }
    const h = boardStats(s.nodes, mode, f);
    return {
      online: h.online,
      total: h.total,
      offline: h.offline,
      lines: h.lineCount,
      issues: h.issueLineCount,
      sampled: h.sampled,
    };
  }, [s, D?.k, k, f]);
  const fleet = useMemo(() => {
    if (s) {
      return healthSummary(s.nodes, slotCount(s.board));
    }
    return [];
  }, [s]);
  const peakSlots = useMemo(() => peakMask(s), [s]);
  const ctx = useMemo(
    () => ({
      mode,
      slots: f,
      replayK: D?.k ?? null,
      peak: k,
      peakSlots,
      onlyIssues: O,
      slotTime: (h) => {
        if (!s) {
          return "";
        }
        const w = slotLabel(s.board, h);
        const z = w.split(" ");
        if (z.length > 1) {
          return z[1].split("–")[0];
        }
        return w;
      },
      slotAgo: (h) => {
        if (s) {
          return agoLabel(slotEnd(s.board, h), s.board.at);
        }
        return "";
      },
    }),
    [D?.k, k, f, peakSlots, O, s],
  );
  const onSort = useCallback(
    (h) =>
      P((w) => {
        if (w.key === h) {
          return {
            key: h,
            asc: !w.asc,
          };
        }
        return {
          key: h,
          asc: true,
        };
      }),
    [],
  );
  const onToggleExpand = useCallback(
    (h) => Y((w) => new Map(w).set(h, !expanded.has(h))),
    [expanded],
  );
  const onPick = useCallback((h) => {
    je((w) => {
      if (w.includes(h)) {
        return w.filter((z) => z !== h);
      }
      if (w.length >= MIN_COLS) {
        toast(`最多对比 ${MIN_COLS} 台`, "info");
        return w;
      }
      return [...w, h];
    });
  }, []);
  const onPinSlot = useCallback(
    (h) => {
      oe();
      if (D?.pinned && D.k === h) {
        J(null);
      } else {
        onScrub(h, true);
      }
    },
    [D, onScrub, oe],
  );
  const onHealthHover = useCallback(
    (h, w, z) => {
      if (!s) {
        return;
      }
      const K = s.byId.get(h);
      if (!K) {
        return;
      }
      const fe = K.health[w];
      const re = f
        ? [...K.cells.keys()]
            .map((Re) => ({
              ti: Re,
              r: cellValue(
                K,
                Re,
                {
                  kind: "slot",
                  k: w,
                },
                f,
              ),
            }))
            .filter((Re) => Re.r && (Re.r.loss ?? 0) >= LOSS_WARNING)
            .sort((Re, Vt) => (Vt.r.loss ?? 0) - (Re.r.loss ?? 0))
        : null;
      boardTooltip.show(
        z.currentTarget,
        z.clientX,
        z.clientY,
        <>
          <b>{slotLabel(s.board, w)}</b>
          {fe == null ? (
            <div>无数据</div>
          ) : re && re.length ? (
            <div className="bad">
              丢包：
              {re
                .slice(0, 3)
                .map(
                  (Re) =>
                    `${targets[Re.ti].name} ${formatLoss(Re.r.loss ?? 0)}`,
                )
                .join("，")}
              {re.length > 3 ? ` 等 ${re.length} 条` : ""}
            </div>
          ) : (
            <div className={fe >= 2 ? "bad" : undefined}>
              {["正常", "延迟突增", `丢包 ≥${LOSS_WARNING}%`, "丢包严重"][fe]}
            </div>
          )}
          <div className="k">点击回看此时段</div>
        </>,
      );
    },
    [s, f, targets],
  );
  const onHealthLeave = useCallback(() => boardTooltip.hide(), []);
  const un = useRef(false);
  un.current = we;
  const onOpen = useCallback((h) => {
    if (!un.current) {
      ae(h);
    }
  }, []);
  const hn = useCallback(() => ae(null), []);
  useDeepLink(ve, ae, s);
  const sn = useRef(null);
  useEffect(
    () => () => {
      Ee.current?.abort();
      if (sn.current) {
        clearTimeout(sn.current.timer);
      }
      boardTooltip.hide();
      abortAllRequests();
    },
    [],
  );
  const onRowIntent = useCallback(
    (h) => {
      if (!s || sn.current?.id === h) {
        return;
      }
      if (sn.current) {
        clearTimeout(sn.current.timer);
      }
      const s_board = s.board;
      sn.current = {
        id: h,
        timer: window.setTimeout(() => {
          prefetchSeries(h, s_board);
          preloadEcharts();
        }, 120),
      };
    },
    [s],
  );
  const mn = rows.map((h) => h.id);
  const onNav = useCallback(
    (h) => {
      ae((w) => {
        const z = w ? mn.indexOf(w) : -1;
        const K = z >= 0 ? mn[z + h] : undefined;
        if (K) {
          document
            .querySelector(`.nqb-table tr[data-id="${CSS.escape(K)}"]`)
            ?.scrollIntoView({
              block: "nearest",
            });
          return K;
        }
        return w;
      });
    },
    [mn.join("|")],
  );
  const Ft = useCallback(() => Je(false), []);
  const onTarget = (h) => _e(s.targets[h].id);
  const lt = s?.targets.findIndex((h) => h.id === ge) ?? -1;
  const pn = ve && s ? (s.byId.get(ve) ?? null) : null;
  // 每次都给新数组的话，回放时「节点对比」会不停重新请求，曲线一直加载不出来
  const Le = useMemo(
    () => (s ? pe.map((h) => s.byId.get(h)).filter((h) => !!h) : []),
    [s, pe],
  );
  const Xt = te.cols.filter((h) => h.kind !== "line" || !h.nested).slice(0, 3);
  const sortHint =
    G.key === "score"
      ? "按综合质量"
      : k
        ? "高亮为晚高峰时段"
        : `过去 ${rangeLabel(s?.board.range ?? o)}`;
  const noIssues = _.sampled
    ? "当前无丢包节点"
    : !D || f
      ? "在线节点这段时间没有数据"
      : v
        ? "回看数据加载失败"
        : "正在读取回看数据";
  const Pn = s
    ? s.nodes.length
      ? Fe || N
        ? "没有匹配的节点"
        : O
          ? noIssues
          : "没有匹配的节点"
      : "暂无监控数据"
    : "";
  return (
    <div
      ref={a}
      className={`nqb space-y-3${D ? " is-replay" : ""}`}
      data-web-ui="react"
    >
      <OverviewCards
        fleet={fleet}
        replay={D}
        replayLabel={D && s ? slotLabel(s.board, D.k) : null}
        rangeText={`过去 ${rangeLabel(s?.board.range ?? o)}${s ? ` · 截至 ${formatFullTime(s.board.dataAsOf ?? s.board.end, Date.now())}` : ""}`}
        slotLabel={(h) => {
          if (s) {
            return slotLabel(s.board, h);
          }
          return "";
        }}
        hasData={s !== null}
        online={_.online}
        total={_.total}
        lines={_.lines}
        issues={_.issues}
        sampled={_.sampled}
        onlyIssues={O}
        range={o}
        deniedRanges={g}
        peak={k}
        peakSupported={Ge}
        peakHours={s?.board.peak ?? [20, 24]}
        query={q}
        onToggleIssues={() => B((h) => !h)}
        onRange={onRange}
        onPeak={() => S((h) => !h)}
        onQuery={onQuery}
        onScrub={onScrub}
        onScrubIntent={Ce}
        onReplayEnd={onReplayEnd}
        onTogglePlay={onTogglePlay}
      />
      <div
        className={`glass-card nqb-card nqb-list${l ? " is-loading" : ""} nq-overflow-hidden`}
      >
        <div className="nqb-tool">
          <div
            className="ds-segmented nqb-seg"
            data-size="sm"
            role="group"
            aria-label="网络质量视图"
          >
            <button
              type="button"
              aria-pressed={L === "table"}
              onClick={() => T(saveViewMode("table"))}
            >
              表格
            </button>
            <button
              type="button"
              aria-pressed={L === "cards"}
              onClick={() => T(saveViewMode("cards"))}
            >
              卡片
            </button>
          </div>
          {L === "table" ? (
            <div
              className="ds-segmented nqb-seg"
              data-size="sm"
              role="group"
              aria-label="按运营商或线路显示"
            >
              <button
                type="button"
                aria-pressed={te.byIsp}
                onClick={() => {
                  E(saveGroupBy("isp"));
                  Y(new Map());
                }}
              >
                运营商
              </button>
              <button
                type="button"
                aria-pressed={!te.byIsp}
                onClick={() => {
                  E(saveGroupBy("line"));
                  Y(new Map());
                }}
              >
                {"线路 "}
                {te.lineCount}
              </button>
            </div>
          ) : null}
          {C.length > 1 ? (
            <select
              className="nqb-select"
              aria-label="线路分组"
              value={N ?? ""}
              onChange={(h) => $(h.target.value || null)}
            >
              <option value="">全部分组</option>
              {C.map((h) => (
                <option value={h} key={h}>
                  {h}
                </option>
              ))}
            </select>
          ) : null}
          <select
            className="nqb-select"
            aria-label="排序"
            value={["default", "score", "name"].includes(G.key) ? G.key : ""}
            onChange={(h) =>
              P({
                key: h.target.value,
                asc: true,
              })
            }
          >
            {["default", "score", "name"].includes(G.key) ? null : (
              <option value="">按列排序</option>
            )}
            <option value="default">默认排序</option>
            <option value="score">综合质量</option>
            <option value="name">名称</option>
          </select>
          {_.offline ? (
            <label className="nqb-check-label">
              <input
                type="checkbox"
                checked={ce}
                onChange={(h) => me(h.target.checked)}
              />
              {"显示离线 "}
              {_.offline}
            </label>
          ) : null}
          <span className="nqb-note">
            {s && d ? (
              <StateNote
                note="failed"
                subject="网络质量数据"
                failedText={staleText(d)}
                onRetry={() => void $e(o)}
              />
            ) : s && v && We ? (
              <StateNote
                note="failed"
                subject="回看数据"
                failedText={staleText(v, "回看数据加载失败")}
                onRetry={Ce}
              />
            ) : Ge ? null : (
              "小时数据保留不足 30 天，前面没有数据"
            )}
          </span>
          <div className="nqb-legend" aria-hidden="true">
            <span>
              <i className="nq-background-nqb-t0" />
              {"<60"}
            </span>
            <span>
              <i className="nq-background-nqb-t1" />
              {"<120"}
            </span>
            <span>
              <i className="nq-background-nqb-t2" />
              {"<200"}
            </span>
            <span>
              <i className="nq-background-nqb-t3" />
              {"<400ms"}
            </span>
            <span>
              <i className="nq-background-nqb-t4" />
              ≥400ms 或丢包 ≥10%
            </span>
          </div>
        </div>
        <div className="nqb-loadbar" />
        {s ? (
          L === "cards" ? (
            <CardGrid
              rows={rows}
              board={s.board}
              mode={mode}
              slots={f}
              peak={k}
              choices={choices}
              emptyText={Pn}
              onOpen={onOpen}
            />
          ) : (
            <>
              <QualityBoard
                rows={rows}
                cols={Me}
                layout={layout}
                ctx={ctx}
                picked={new Set(pe)}
                activeId={ve}
                sort={G}
                expanded={expanded}
                sortHint={sortHint}
                emptyText={Pn}
                onSort={onSort}
                onToggleExpand={onToggleExpand}
                onTarget={onTarget}
                onOpen={onOpen}
                onPick={onPick}
                onPinSlot={onPinSlot}
                onHealthHover={onHealthHover}
                onHealthLeave={onHealthLeave}
                onScrubIntent={Ce}
                onRowIntent={onRowIntent}
                onWidth={onWidth}
              />
              <div className="nqb-mobile">
                {rows.length ? (
                  rows.map((h) => (
                    <div
                      className="nqb-mcard surface-tile"
                      onClick={(w) => {
                        if (w.target.closest("[data-pick]")) {
                          return onPick(h.id);
                        }
                        return ae(h.id);
                      }}
                      key={h.id}
                    >
                      <div className="nqb-mcard-head">
                        <NodeName node={h} picked={pe.includes(h.id)} />
                      </div>
                      <HealthStrip
                        health={h.health}
                        replayK={D?.k ?? null}
                        peak={k}
                        peakSlots={peakSlots}
                      />
                      <div className="nqb-mcard-cells">
                        {Xt.map((w) => (
                          <div key={w.key}>
                            <div className="nqb-mcard-k">
                              {w.kind === "isp" ? ispLabel(w.isp) : w.label}
                            </div>
                            <MobileCell
                              node={h}
                              col={w}
                              mode={mode}
                              slots={f}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="nqb-empty">{Pn}</div>
                )}
              </div>
            </>
          )
        ) : l ? (
          <SkelFill>
            <NqPageSkeleton />
          </SkelFill>
        ) : g.get(o) ? (
          <StateView kind="empty" title={g.get(o)} />
        ) : d ? (
          <ErrorState
            error={d}
            fallbackTitle="网络质量数据加载失败"
            onRetry={() => void $e(o)}
          />
        ) : (
          <StateView kind="empty" title="暂无网络质量数据" />
        )}
      </div>
      <div
        className={`nqb nqb-dock ds-popover${Le.length ? " show" : ""}`}
        aria-hidden={!Le.length}
      >
        <span className="nqb-sub">
          {"已选 "}
          {Le.length}/{MIN_COLS}
        </span>
        {Le.slice(0, 3).map((h) => (
          <span className="nqb-pill" key={h.id}>
            {h.name}
          </span>
        ))}
        {Le.length > 3 ? (
          <span className="nqb-sub">+{Le.length - 3}</span>
        ) : null}
        <button type="button" className="ds-button" onClick={() => je([])}>
          清空
        </button>
        <button
          type="button"
          className="ds-button"
          data-variant="primary"
          disabled={Le.length < 2}
          onClick={() => Je(true)}
        >
          {Le.length < 2 ? "至少选 2 台" : "对比"}
        </button>
      </div>
      {pn && s ? (
        <NodeDrawer
          node={pn}
          model={s}
          mode={mode}
          slots={f}
          range={o}
          deniedRanges={g}
          peakOn={k}
          peakSupported={Ge}
          picked={pe.includes(pn.id)}
          isAdmin={n.isAdmin}
          narrow={narrow}
          position={{
            index: mn.indexOf(pn.id),
            total: mn.length,
          }}
          onNav={onNav}
          onRange={onRange}
          onPeak={() => {
            if (D) {
              J(null);
              S(true);
            } else {
              S((h) => !h);
            }
          }}
          onReplayEnd={onReplayEnd}
          onPick={() => onPick(pn.id)}
          onClose={hn}
          onTarget={onTarget}
        />
      ) : null}
      {we && s && Le.length >= 2 ? (
        <CompareDrawer
          nodes={Le}
          targets={targets}
          range={s.board.range}
          end={s.board.end}
          mode={mode}
          modeLabel={modeLabel}
          slots={f}
          peak={k ? s.board.peak : null}
          onClose={Ft}
        />
      ) : null}
      {s && lt >= 0 ? (
        <TargetDrawer
          model={s}
          ti={lt}
          ctx={ctx}
          modeLabel={modeLabel}
          onClose={() => _e(null)}
          onOpen={(h) => {
            _e(null);
            onOpen(h);
          }}
          key={ge}
        />
      ) : null}
    </div>
  );
}
function useDeepLink(n, t, a) {
  const { search } = useRouter();
  const r = useRef(false);
  const s = useRef(null);
  const c = a !== null;
  useEffect(() => {
    if (!a) {
      return;
    }
    const l = new URLSearchParams(location.search).get("node");
    if (l && a.byId.has(l)) {
      s.current = l;
      t(l);
    } else {
      s.current = null;
      t(null);
    }
  }, [c, search]);
  useEffect(() => {
    if (!c || location.pathname !== "/network-quality") {
      return;
    }
    if (s.current) {
      if (n !== s.current) {
        return;
      }
      s.current = null;
    }
    const l = new URL(location.href);
    const i = l.searchParams.get("node");
    if (n !== i) {
      if (n) {
        l.searchParams.set("node", n);
        if (i) {
          history.replaceState(history.state, "", l);
        } else {
          history.replaceState(
            {
              ...(history.state || {}),
              dsScrollY: window.scrollY,
            },
            "",
          );
          history.pushState(
            {
              ...(history.state || {}),
              nqNode: true,
            },
            "",
            l,
          );
          r.current = true;
        }
      } else {
        l.searchParams.delete("node");
        if (r.current && history.state?.nqNode) {
          r.current = false;
          history.back();
        } else {
          history.replaceState(history.state, "", l);
        }
      }
    }
  }, [n, c]);
  useEffect(() => {
    const l = () => {
      if (location.pathname !== "/network-quality") {
        return;
      }
      const i = new URLSearchParams(location.search).get("node");
      r.current = !!i && !!history.state?.nqNode;
      t(i && a?.byId.has(i) ? i : null);
    };
    window.addEventListener("popstate", l);
    return () => window.removeEventListener("popstate", l);
  }, [a, t]);
}
function MobileCell({ node, col, mode, slots }) {
  const r =
    col.kind === "isp" ? combineCells(node, col.tis, mode, slots) : null;
  const s =
    col.kind === "isp"
      ? r
      : col.kind === "line"
        ? cellValue(node, col.ti, mode, slots)
        : null;
  if (s === undefined) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms none">…</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  if (isTotalLossCell(s)) {
    return (
      <div className="nqb-cell t4">
        <span className="nqb-ms">无响应</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  if (!s || s.avg === null) {
    return (
      <div className="nqb-cell">
        <span className="nqb-ms none">—</span>
        <span className="nqb-sub hidden">·</span>
      </div>
    );
  }
  const loss = r ? r.worst : s.loss;
  return (
    <div className={`nqb-cell t${cellLevel(s.avg, loss)}`}>
      <span className="nqb-ms">
        {formatLatency(s.avg)}
        <small>ms</small>
      </span>
      <span
        className={`nqb-sub${
          isLossyCell({
            ...s,
            loss,
          })
            ? " hot"
            : (loss ?? 0) < 0.1
              ? " hidden"
              : ""
        }`}
      >
        {(loss ?? 0) >= 0.1 ? `丢包 ${formatLoss(loss)}` : "·"}
      </span>
    </div>
  );
}
