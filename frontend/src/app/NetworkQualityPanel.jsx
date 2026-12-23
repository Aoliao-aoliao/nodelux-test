import {
  useRef,
  useState,
  useEffect,
  Fragment,
  useSyncExternalStore,
  useLayoutEffect,
  useMemo,
} from "react";
import { Icon } from "./Icon";
import { tooltip, toast, NodeTooltip } from "./ui-core";
import { QUALITY_LABELS, hourTooltip } from "./network-quality";
import { describeRequestError, fetchJSON } from "./http";
import {
  normalizeGranularity,
  GRANULARITY_KEY,
  normalizeBandMode,
  BAND_MODE_KEY,
  networkTargets,
  pickGranularity,
  buildArchive,
  lossPercent,
  retransPercent,
  targetKindLabel,
  isTotalLoss,
  formatMs,
  formatLossPercent,
  latencyPercentiles,
  worstTargets,
  hasSamples,
  GRANULARITY_LABELS,
  granularityChoices,
  NETWORK_RANGES,
  CONNECT_NULLS_KEY,
  overallStats,
  hourlyLevels,
  initialArchiveView,
} from "./network-archive";
import {
  startLoad,
  loadSucceeded,
  loadFailed,
  initialLoad,
  loadView,
} from "./load-state";
import {
  assignColors,
  useThemeVersion,
  cssVar,
  textWidth,
  CHART_LINE_COLORS,
} from "./nq-charts";
import { niceAxis, timeAxisLabel } from "./chart-scale";
import { dateFormatter } from "./format";
import { BusinessTime } from "./business-time";
import { classifyLatency, classifyPacketLoss } from "./node-view";
import { SkelFill, TabSkeleton } from "./app";
import { ErrorState, StateView, StateNote, staleText } from "./State";
import "./network-target-isp";
import "./runtime";
import "./traffic-libs";
import "./shared-utils";
import "./shared-libs";
function readGranularity() {
  try {
    return normalizeGranularity(
      localStorage.getItem(GRANULARITY_KEY) ||
        localStorage.getItem("networkQuality.granularityMode") ||
        localStorage.getItem("statNetworkQuality.granularityMode"),
    );
  } catch {
    return "default";
  }
}
function readBandMode() {
  try {
    return normalizeBandMode(localStorage.getItem(BAND_MODE_KEY));
  } catch {
    return "steady";
  }
}
function nqApiUrl(node_id, time_range, c, i) {
  const r = new URLSearchParams({
    type: "archive",
    time_range,
    node_id,
    detail_level: time_range === "30d" ? "day" : "detailed",
    sampling_rate: "1",
  });
  const a = pickGranularity(time_range, c);
  if (a !== "default") {
    r.set("granularity", a);
  }
  if (i) {
    r.set("target_id", i);
  }
  return `/api/monitor/data?${r}`;
}
async function fetchTargets(t, o) {
  const c = await fetchJSON(
    `/api/monitor/targets?node_id=${encodeURIComponent(t)}`,
    {
      signal: o,
      cache: "no-store",
    },
  );
  if (!c.success) {
    throw Object.assign(new Error(c.message || "获取监控目标失败"), {
      errorCode: c.errorCode,
      payload: c,
    });
  }
  return networkTargets(c.data);
}
async function fetchArchive(t, o, c, i, r) {
  const a = await fetchJSON(nqApiUrl(t, o, c, i), {
    signal: r,
    cache: "no-store",
  });
  if (!a.success) {
    throw Object.assign(new Error(a.message || "获取数据失败"), {
      errorCode: a.errorCode,
      payload: a,
    });
  }
  return {
    rows: a.data,
    metadata: a.metadata,
  };
}
const queryKey = (query) =>
  `${query.range}|${query.preference}|${query.target ?? ""}`;
const emptyLoad = () => ({
  ...initialLoad(),
  query: null,
  errorCause: null,
});
function useNqData(
  sid,
  o = {
    fetchArchive,
    fetchTargets,
  },
) {
  let c = emptyLoad();
  let i = null;
  let r = null;
  const set = new Set();
  const f = (l) => {
    c = l;
    set.forEach((d) => d());
  };
  return {
    getSnapshot: () => c,
    subscribe(l) {
      set.add(l);
      return () => {
        set.delete(l);
      };
    },
    async load(query, d = false) {
      const c_query = c.query;
      if (
        !d &&
        c.data &&
        !c.error &&
        c_query?.range === query.range &&
        c_query.preference === query.preference &&
        (c_query.target === null || c_query.target === query.target)
      ) {
        return;
      }
      r?.abort();
      const abortController = new AbortController();
      r = abortController;
      const x = queryKey(query);
      f({
        ...startLoad(c, x),
        query,
        errorCause: null,
      });
      try {
        const m =
          !i || d ? await o.fetchTargets(sid, abortController.signal) : i;
        if (abortController.signal.aborted) {
          return;
        }
        const u = await o.fetchArchive(
          sid,
          query.range,
          query.preference,
          query.target,
          abortController.signal,
        );
        if (abortController.signal.aborted) {
          return;
        }
        i = m;
        f({
          ...loadSucceeded(
            c,
            x,
            buildArchive(u.rows, m, query.range, query.preference, u.metadata),
          ),
          query,
          errorCause: null,
        });
      } catch (errorCause) {
        if (!abortController.signal.aborted) {
          f({
            ...loadFailed(
              c,
              x,
              describeRequestError(errorCause, "读取网络质量数据", {
                read: true,
                object: "网络质量数据",
              }).message || "获取数据失败",
            ),
            query,
            errorCause,
          });
        }
      } finally {
        if (r === abortController) {
          r = null;
        }
      }
    },
    cancel() {
      r?.abort();
      r = null;
      i = null;
      c = emptyLoad();
    },
  };
}
const formatSecondTime = (t) =>
  dateFormatter({
    timeZone: BusinessTime.ZONE,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(t * 1000);
function lineColors(t) {
  return assignColors(
    t.map((o, c) => ({
      key: o.id,
      order: o.order ?? c,
    })),
  );
}
function chartBounds(t) {
  const o = t.lines.filter((f) => t.selected[f.id] !== false);
  const c = t.bandMode ?? "minmax";
  const i = o.flatMap((f) =>
    f.points.flatMap((l) => {
      if (l.latency !== null && Number.isFinite(l.latency)) {
        return [l.latency];
      }
      return [];
    }),
  );
  const r = i.length ? Math.max(...i) : 0;
  if (!t.single || c === "line") {
    return niceAxis(r, {
      floor: 50,
    });
  }
  const a = Math.max(r, ...o.flatMap((f) => f.points.map((l) => l.max ?? 0)));
  if (c === "steady" && i.length) {
    const f = [...i].sort((m, u) => m - u);
    const l = (f.length - 1) * 0.99;
    const d = Math.floor(l);
    const g = Math.ceil(l);
    const S = f[d] * (1 - (l - d)) + f[g] * (l - d);
    const x = Math.max(r * 1.15, S * 1.3);
    return niceAxis(Math.min(a, Math.max(r, x)), {
      floor: 50,
    });
  }
  return niceAxis(a, {
    floor: 50,
  });
}
const colorSlot = (t, o) => t.colors.get(o.id) ?? 0;
const lineColor = (t, o) => CHART_LINE_COLORS[colorSlot(t, o)];
const lossTone = (t) => {
  const o = classifyPacketLoss(t);
  switch (o) {
    case "critical":
      return "text-theme-error";
    case "warning":
      return "text-theme-warning";
    default:
      return "text-theme-secondary";
  }
};
function tooltipHtml(t, o) {
  const c = t.lines
    .filter((i) => t.selected[i.id] !== false)
    .flatMap((i) => {
      const p_1 = i.points.find((a) => a.time * 1000 === o);
      if (p_1 && (p_1.latency !== null || p_1.success !== null)) {
        return [
          {
            line: i,
            p: p_1,
          },
        ];
      }
      return [];
    });
  if (c.length) {
    return {
      variant: "node",
      node: (
        <div className="stat-nq-tooltip">
          <strong>
            {"时间: "}
            {formatSecondTime(o / 1000)}
          </strong>
          {c.map(({ line, p }) => {
            const a = lossPercent(p.success);
            const f =
              typeof p.retrans === "number" && Number.isFinite(p.retrans);
            const l = f ? retransPercent(p) : null;
            return (
              <div key={line.id}>
                <span
                  className="stat-nq-swatch"
                  data-color={colorSlot(t, line)}
                />
                {t.single
                  ? `${line.name} · ${targetKindLabel(line)}`
                  : line.name}
                {isTotalLoss(p) || (p.latency !== null && p.latency >= 5000) ? (
                  <div className="text-theme-error">
                    状态: 连接超时/失败
                    <div className="text-theme-secondary">
                      该时间点的连接尝试失败
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      {"平均延迟: "}
                      <b>
                        {formatMs(p.latency)}
                        {" ms"}
                      </b>
                      {p.latency !== null
                        ? ` (${QUALITY_LABELS[classifyLatency(p.latency)]})`
                        : ""}
                      {!t.single && a !== null && a >= 0.1 ? (
                        <span className={lossTone(a)}>
                          {" · 丢包 "}
                          {formatLossPercent(a)}%
                          {f && p.retrans >= 0.1
                            ? `（SYN 重传 ${formatLossPercent(p.retrans)}%）`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                    {t.single ? (
                      <>
                        <div>
                          {"最小延迟: "}
                          {formatMs(p.min)}
                          {" ms"}
                        </div>
                        <div>
                          {"最大延迟: "}
                          {formatMs(p.max)}
                          {" ms"}
                        </div>
                        {f ? (
                          <>
                            <div>
                              {"有效丢包率: "}
                              <b
                                className={
                                  a !== null && a >= 0.1
                                    ? lossTone(a)
                                    : undefined
                                }
                              >
                                {formatLossPercent(a)}%
                              </b>
                            </div>
                            <div className="text-theme-secondary">
                              {"SYN 重传 "}
                              <span
                                className={
                                  p.retrans >= 0.1
                                    ? "text-theme-warning"
                                    : undefined
                                }
                              >
                                {formatLossPercent(p.retrans)}%
                              </span>
                              {" · 彻底超时 "}
                              <span
                                className={
                                  (l ?? 0) >= 0.1
                                    ? "text-theme-error"
                                    : undefined
                                }
                              >
                                {formatLossPercent(l)}%
                              </span>
                            </div>
                          </>
                        ) : (
                          <div>
                            {"丢包率: "}
                            {formatLossPercent(a)}%
                          </div>
                        )}
                        <div className="text-theme-secondary">
                          {"波动范围: "}
                          {formatMs(
                            p.min !== null && p.max !== null
                              ? p.max - p.min
                              : null,
                          )}
                          {" ms"}
                        </div>
                      </>
                    ) : null}
                  </>
                )}
              </div>
            );
          })}
        </div>
      ),
    };
  }
  return null;
}
function buildChartOption(t) {
  const o = (n) => `var(${n})`;
  const c = t.lines.filter((n) => t.selected[n.id] !== false);
  const i = t.picked.length > 0 ? c.filter((n) => t.picked.includes(n.id)) : c;
  const r = [...new Set(c.flatMap((n) => n.points.map((h) => h.time)))].sort(
    (n, h) => n - h,
  );
  const min = (r[0] ?? 0) * 1000;
  const max = (r.at(-1) ?? 0) * 1000;
  const l = latencyPercentiles(i, r);
  const { p95, p99 } = l.percentiles;
  const S = t.refLines !== false && max > min && (p95 !== null || p99 !== null);
  const right = S ? 76 : 20;
  const series = t.lines.map((n) => {
    const h = t.picked.length > 0 && !t.picked.includes(n.id);
    const N = n.points.every((b) => !b.latency);
    return {
      id: n.id,
      name: n.id,
      type: "line",
      xAxisIndex: 0,
      yAxisIndex: 0,
      color: lineColor(t, n),
      showSymbol: false,
      symbol: "circle",
      sampling: "lttb",
      smooth: !N,
      connectNulls: t.connect,
      lineStyle: {
        width: t.picked.includes(n.id) ? 3 : 1.5,
        opacity: h ? 0.15 : 0.85,
        type: N ? "dashed" : "solid",
      },
      itemStyle: {
        opacity: h ? 0.15 : 1,
      },
      emphasis: {
        focus: "series",
      },
      data: n.points.map((b) => [
        b.time * 1000,
        b.latency,
        lossPercent(b.success),
      ]),
    };
  });
  const u = t.single ? t.lines[0] : null;
  const I = t.bandMode ?? "minmax";
  const y = !!(u && I !== "line");
  if (u && y) {
    series.push({
      name: "延迟范围下界",
      type: "line",
      xAxisIndex: 0,
      yAxisIndex: 0,
      silent: true,
      showSymbol: false,
      connectNulls: false,
      stack: "confidence-band",
      color: lineColor(t, u),
      lineStyle: {
        opacity: 0,
      },
      areaStyle: {
        opacity: 0,
      },
      data: u.points.map((n) => [n.time * 1000, n.min]),
    });
    series.push({
      name: "延迟范围",
      type: "line",
      xAxisIndex: 0,
      yAxisIndex: 0,
      silent: true,
      showSymbol: false,
      connectNulls: false,
      stack: "confidence-band",
      color: lineColor(t, u),
      lineStyle: {
        opacity: 0,
      },
      areaStyle: {
        opacity: 0.16,
      },
      data: u.points.map((n) => [
        n.time * 1000,
        n.min !== null && n.max !== null ? n.max - n.min : null,
      ]),
    });
  }
  const map = new Map();
  const map_1 = new Map();
  let _ = false;
  for (const n of c) {
    for (const h of n.points) {
      const N = lossPercent(h.success);
      if (N !== null) {
        const b = map.get(h.time);
        if (b === undefined || N > b) {
          map.set(h.time, N);
        }
      }
      if (typeof h.retrans === "number" && Number.isFinite(h.retrans)) {
        _ = true;
        const b = map_1.get(h.time);
        if (b === undefined || h.retrans > b) {
          map_1.set(h.time, h.retrans);
        }
      }
    }
  }
  const C = cssVar("--warning-color") || o("--warning-color");
  const color = cssVar("--error-color") || o("--error-color");
  const O = cssVar("--secondary-text-color") || o("--secondary-text-color");
  const v = cssVar("--card-bg-color") || o("--card-bg-color");
  const F = u
    ? u.points
        .filter(
          (n) =>
            typeof n.retrans === "number" &&
            n.retrans >= 0.1 &&
            n.latency !== null,
        )
        .map((n) => [n.time * 1000, n.latency])
    : [];
  if (F.length > 0) {
    series.push({
      id: "__syn_retrans",
      name: "SYN 重传",
      type: "scatter",
      xAxisIndex: 0,
      yAxisIndex: 0,
      silent: true,
      z: 9,
      symbol: "circle",
      symbolSize: 6,
      color: C,
      itemStyle: {
        color: C,
        borderColor: v,
        borderWidth: 1.5,
      },
      blur: {
        itemStyle: {
          opacity: 1,
        },
      },
      data: F,
    });
  }
  let startValue = min;
  let endValue = max;
  let z = {
    start: 0,
    end: 100,
  };
  if (t.focus && r.length) {
    const n = r.indexOf(t.focus.time);
    const h = t.focus.end != null ? r.indexOf(t.focus.end) : n;
    const N = Math.max(10, Math.min(80, Math.floor(r.length / 6)));
    if (n >= 0) {
      const b = h >= n ? h : n;
      startValue = r[Math.max(0, n - N)] * 1000;
      endValue = r[Math.min(r.length - 1, b + N)] * 1000;
      z = {
        startValue,
        endValue,
      };
    }
  }
  const W = Math.max(0, ...map.values());
  const $ = Math.min(100, Math.max(10, Math.ceil(W / 10) * 10));
  if (_) {
    series.push({
      id: "__loss_strip",
      name: "彻底超时",
      type: "bar",
      stack: "__loss_stack",
      silent: true,
      xAxisIndex: 1,
      yAxisIndex: 1,
      barMaxWidth: 5,
      blur: {
        itemStyle: {
          opacity: 1,
        },
      },
      data: r.map((n) => {
        const h = map.get(n);
        if (h === undefined || h < 0.1) {
          return [n * 1000, null];
        }
        const N = Math.min(h, map_1.get(n) ?? 0);
        const b = Math.max(0, Math.round((h - N) * 10) / 10);
        if (b < 0.1) {
          return [n * 1000, null];
        }
        return {
          value: [n * 1000, b],
          itemStyle: {
            color,
            borderRadius: N < 0.1 ? [1, 1, 0, 0] : [0, 0, 0, 0],
          },
        };
      }),
    });
    series.push({
      id: "__loss_retrans",
      name: "SYN 重传",
      type: "bar",
      stack: "__loss_stack",
      silent: true,
      xAxisIndex: 1,
      yAxisIndex: 1,
      barMaxWidth: 5,
      blur: {
        itemStyle: {
          opacity: 1,
        },
      },
      data: r.map((n) => {
        const h = map.get(n);
        if (h === undefined || h < 0.1) {
          return [n * 1000, null];
        }
        const N = Math.min(h, map_1.get(n) ?? 0);
        if (N < 0.1) {
          return [n * 1000, null];
        }
        return {
          value: [n * 1000, N],
          itemStyle: {
            color: C,
            borderRadius: [1, 1, 0, 0],
          },
        };
      }),
    });
  } else {
    series.push({
      id: "__loss_strip",
      name: "丢包率",
      type: "bar",
      silent: true,
      xAxisIndex: 1,
      yAxisIndex: 1,
      barMaxWidth: 5,
      blur: {
        itemStyle: {
          opacity: 1,
        },
      },
      data: r.map((n) => {
        const h = map.get(n);
        if (h === undefined || h < 0.1) {
          return [n * 1000, null];
        }
        const N = classifyPacketLoss(h);
        return {
          value: [n * 1000, h],
          itemStyle: {
            color:
              N === "critical"
                ? color
                : N === "warning"
                  ? C
                  : textWidth(O, 0.45),
            borderRadius: [1, 1, 0, 0],
          },
        };
      }),
    });
  }
  const K = chartBounds(t);
  let p = [6, 0];
  let U = [6, 0];
  if (p95 !== null && p99 !== null && K.max > 0 && (p99 - p95) / K.max < 0.12) {
    if (p99 / K.max > 0.9) {
      U = [6, 0];
      p = [6, 16];
    } else if (p95 / K.max < 0.08) {
      p = [6, 0];
      U = [6, -16];
    } else {
      U = [6, -9];
      p = [6, 9];
    }
  }
  if (S) {
    if (p95 !== null) {
      series.push({
        id: "__ref_p95",
        name: "P95",
        type: "line",
        xAxisIndex: 0,
        yAxisIndex: 0,
        silent: true,
        showSymbol: false,
        lineStyle: {
          color: textWidth(C, 0.58),
          width: 1,
          type: [4, 4],
        },
        blur: {
          lineStyle: {
            opacity: 0.58,
          },
          label: {
            opacity: 1,
          },
        },
        data: [
          [startValue, p95],
          [endValue, p95],
        ],
        endLabel: {
          show: true,
          offset: p,
          formatter: `P95 ${formatMs(p95)}ms`,
          color: C,
          fontSize: 11,
          backgroundColor: textWidth(v, 0.85),
          padding: [1, 4],
          borderRadius: 3,
        },
      });
    }
    if (p99 !== null) {
      series.push({
        id: "__ref_p99",
        name: "P99",
        type: "line",
        xAxisIndex: 0,
        yAxisIndex: 0,
        silent: true,
        showSymbol: false,
        lineStyle: {
          color: textWidth(color, 0.58),
          width: 1,
          type: [2, 3],
        },
        blur: {
          lineStyle: {
            opacity: 0.58,
          },
          label: {
            opacity: 1,
          },
        },
        data: [
          [startValue, p99],
          [endValue, p99],
        ],
        endLabel: {
          show: true,
          offset: U,
          formatter: `P99 ${formatMs(p99)}ms`,
          color,
          fontSize: 11,
          backgroundColor: textWidth(v, 0.85),
          padding: [1, 4],
          borderRadius: 3,
        },
      });
    }
  }
  if (l.high && l.high.point.latency !== null) {
    const n = t.hoveredKind === "lat";
    series.push({
      id: "__peak_lat",
      name: "峰值点",
      type: "scatter",
      xAxisIndex: 0,
      yAxisIndex: 0,
      silent: true,
      z: 10,
      symbolSize: n ? 13 : 9,
      itemStyle: {
        color: v,
        borderColor: C,
        borderWidth: 2.5,
      },
      blur: {
        itemStyle: {
          opacity: 1,
        },
        label: {
          opacity: 1,
        },
      },
      label: {
        show: true,
        position: "top",
        distance: 4,
        formatter: `峰值 ${formatMs(l.high.point.latency)}ms`,
        color: C,
        fontSize: 11,
        fontWeight: 600,
        backgroundColor: textWidth(v, 0.88),
        padding: [2, 5],
        borderRadius: 4,
      },
      data: [[l.high.point.time * 1000, l.high.point.latency]],
    });
  }
  const D = [];
  if (max > min) {
    const n = Math.max(300000, (max - min) * 0.012);
    if (l.lossy && l.lossy.loss >= 3) {
      const h = l.lossy.point.time * 1000;
      const N = classifyPacketLoss(l.lossy.loss);
      D.push([
        {
          xAxis: Math.max(min, h - n / 2),
          itemStyle: {
            color: textWidth(
              N === "critical" ? color : C,
              t.hoveredKind === "loss" ? 0.24 : 0.11,
            ),
          },
        },
        {
          xAxis: Math.min(max, h + n / 2),
        },
      ]);
    }
    if (l.failure) {
      D.push([
        {
          xAxis: Math.max(min, l.failure.start * 1000 - n / 3),
          itemStyle: {
            color: textWidth(color, t.hoveredKind === "fail" ? 0.28 : 0.14),
          },
        },
        {
          xAxis: Math.min(max, l.failure.end * 1000 + n / 3),
        },
      ]);
    }
  }
  if (D.length) {
    series.push({
      id: "__anom_area",
      name: "",
      type: "line",
      xAxisIndex: 0,
      yAxisIndex: 0,
      silent: true,
      data: [],
      markArea: {
        silent: true,
        data: D,
        blur: {
          itemStyle: {
            opacity: 1,
          },
        },
      },
    });
  }
  const data =
    t.single && u
      ? [
          u.id,
          ...(y
            ? [
                {
                  name: "延迟范围",
                  icon: "roundRect",
                  itemStyle: {
                    opacity: 0.3,
                  },
                },
              ]
            : []),
          ...(F.length > 0
            ? [
                {
                  name: "SYN 重传",
                  icon: "circle",
                  itemStyle: {
                    color: C,
                  },
                },
              ]
            : []),
        ]
      : t.lines.map((n) => n.id);
  const R = max > min;
  return {
    animation: false,
    grid: [
      {
        left: 60,
        right,
        top: 54,
        bottom: t.focus ? 114 : 82,
      },
      {
        left: 60,
        right,
        height: 22,
        bottom: t.focus ? 64 : 32,
      },
    ],
    axisPointer: {
      link: [
        {
          xAxisIndex: "all",
        },
      ],
    },
    legend: {
      type: "scroll",
      selectedMode: !t.single,
      data,
      selected: t.selected,
      formatter: (n) => {
        if (n === "延迟范围") {
          return "波动区间 (Min–Max)";
        }
        if (n === "SYN 重传") {
          return "SYN 重传";
        }
        if (t.single) {
          return "平均延迟";
        }
        return t.lines.find((h) => h.id === n)?.name ?? n;
      },
      textStyle: {
        color: o("--text-color"),
        fontSize: 12,
      },
      pageTextStyle: {
        color: o("--secondary-text-color"),
      },
      pageIconColor: o("--accent-color"),
      pageIconInactiveColor: o("--border-color"),
    },
    xAxis: [
      {
        type: "time",
        gridIndex: 0,
        ...(R
          ? {
              min,
              max,
            }
          : {}),
        axisLine: {
          show: false,
        },
        axisTick: {
          show: false,
        },
        axisLabel: {
          show: false,
        },
        splitLine: {
          show: false,
        },
      },
      {
        type: "time",
        gridIndex: 1,
        ...(R
          ? {
              min,
              max,
            }
          : {}),
        axisLine: {
          lineStyle: {
            color: o("--border-color"),
          },
        },
        axisTick: {
          show: false,
        },
        axisLabel: {
          color: o("--secondary-text-color"),
          fontSize: 11,
          hideOverlap: true,
          ...timeAxisLabel(startValue, endValue),
        },
      },
    ],
    yAxis: [
      {
        type: "value",
        gridIndex: 0,
        min: 0,
        ...K,
        axisLabel: {
          color: o("--secondary-text-color"),
          fontSize: 11,
          formatter: "{value} ms",
        },
        splitLine: {
          lineStyle: {
            color: o("--divider-color"),
          },
        },
      },
      {
        type: "value",
        gridIndex: 1,
        min: 0,
        max: $,
        interval: $,
        axisLabel: {
          color: o("--secondary-text-color"),
          fontSize: 11,
          formatter: (n) => {
            if (n) {
              return `${n}%`;
            }
            return "";
          },
        },
        splitLine: {
          show: false,
        },
      },
    ],
    dataZoom: [
      {
        type: "inside",
        xAxisIndex: [0, 1],
        zoomOnMouseWheel: false,
        moveOnMouseMove: false,
        preventDefaultMouseMove: false,
        ...z,
      },
      {
        type: "slider",
        xAxisIndex: [0, 1],
        show: !!t.focus,
        bottom: 4,
        height: 22,
        borderColor: o("--border-color"),
        backgroundColor: o("--fill-1"),
        fillerColor: o("--fill-3"),
        textStyle: {
          color: o("--secondary-text-color"),
          fontSize: 11,
        },
        labelFormatter: (n) => formatTimeShort(n / 1000),
        ...z,
      },
    ],
    series,
  };
}
function useNqChartInstance(input, onSelected) {
  const c = useRef(null);
  const i = useRef(null);
  const r = useRef(input);
  r.current = input;
  const a = useRef(onSelected);
  a.current = onSelected;
  const [f, l] = useState(false);
  const [error, g] = useState(false);
  const [S, x] = useState(0);
  const m = useThemeVersion();
  const p = useRef({
    input: null,
    zoom: null,
    range: [],
  });
  useEffect(() => {
    let u = false;
    let I = null;
    const c_current = c.current;
    g(false);
    import("./mtr-mini-renderer")
      .then((w) => {
        if (u) {
          return;
        }
        const A = w.init(c_current, (_) => tooltipHtml(r.current, _));
        i.current = A;
        A.on("legendselectchanged", (_) => a.current(_.selected));
        A.on("datazoom", (_) => {
          const { start, end, startValue, endValue } = _.batch?.[0] ?? _;
          p.current.zoom =
            start === 0 && end === 100
              ? null
              : {
                  start,
                  end,
                  startValue,
                  endValue,
                };
          const [min, max] = p.current.range;
          const at = (percent) => min + ((max - min) * percent) / 100;
          A.setOption({
            xAxis: [
              {},
              {
                axisLabel: timeAxisLabel(
                  startValue ?? at(start),
                  endValue ?? at(end),
                ),
              },
            ],
            dataZoom: [
              {},
              {
                show: true,
              },
            ],
          });
        });
        I = new ResizeObserver(() => A.resize());
        I.observe(c_current);
        l(true);
      })
      .catch(() => {
        if (!u) {
          g(true);
        }
      });
    return () => {
      u = true;
      I?.disconnect();
      i.current?.dispose();
      i.current = null;
      tooltip.close(c_current);
      l(false);
    };
  }, [S]);
  useEffect(() => {
    if (!(!f || !i.current)) {
      const u = p.current.input;
      // 线路和定位点没变（只是悬停高亮、开关参考线）就保留当前缩放
      const zoom =
        u &&
        u.focus === input.focus &&
        u.lines.length === input.lines.length &&
        u.lines.every((I, w) => I === input.lines[w])
          ? p.current.zoom
          : null;
      const option = buildChartOption(input);
      p.current = {
        input,
        zoom,
        range: [option.xAxis[1].min, option.xAxis[1].max],
      };
      i.current.setOption(option, true);
      if (zoom) {
        i.current.dispatchAction({
          type: "dataZoom",
          ...zoom,
        });
      }
      if (input.focus) {
        i.current.dispatchAction({
          type: "highlight",
          seriesId: input.focus.target,
        });
        i.current.showAt(input.focus.time * 1000);
      } else {
        i.current.dispatchAction({
          type: "downplay",
        });
        if (c.current) {
          tooltip.close(c.current);
        }
      }
    }
  }, [input, f, m]);
  return {
    ref: c,
    error,
    retry: () => x((u) => u + 1),
    highlight: (seriesId) => {
      i.current?.dispatchAction({
        type: "downplay",
      });
      if (seriesId) {
        i.current?.dispatchAction({
          type: "highlight",
          seriesId,
        });
      }
    },
    timeAt: (u) =>
      i.current?.convertFromPixel(
        {
          xAxisIndex: 0,
        },
        u,
      ),
    zoom: (startValue, endValue) =>
      i.current?.dispatchAction({
        type: "dataZoom",
        startValue,
        endValue,
      }),
    reset: () =>
      i.current?.dispatchAction({
        type: "dataZoom",
        start: 0,
        end: 100,
      }),
    save: () => {
      if (!i.current) {
        return;
      }
      const aElement = document.createElement("a");
      aElement.download = "网络质量.png";
      aElement.href = i.current.image(
        getComputedStyle(document.documentElement)
          .getPropertyValue("--card-bg-color")
          .trim(),
      );
      aElement.click();
    },
  };
}
const writeLocal = (t, o) => {
  try {
    localStorage.setItem(t, o);
  } catch {}
};
function readConnectNulls() {
  try {
    const t = localStorage.getItem(CONNECT_NULLS_KEY);
    return t === null || t === "" || t === "1";
  } catch {
    return true;
  }
}
const formatTimeShort = (t) => formatSecondTime(t).replace(/:00$/, "");
const LOSS_LEVELS = {
  0: "平稳",
  1: "延迟突增",
  2: "警告（丢包）",
  3: "严重（高丢包）",
};
function TargetRow({
  line,
  colorSlot,
  data,
  range,
  active,
  notLoaded,
  onClick,
  highlight,
}) {
  const d = overallStats([line]);
  const g = !hasSamples(line);
  const S = d.latency === null ? "no-data" : classifyLatency(d.latency);
  const x = d.loss === null ? "no-data" : classifyPacketLoss(d.loss);
  return (
    <button
      type="button"
      className="stat-nq-target"
      aria-pressed={active}
      disabled={g && !notLoaded}
      onClick={(m) => {
        if (m.detail < 2) {
          onClick();
        }
      }}
      onPointerEnter={() => highlight(line.id)}
      onPointerLeave={() => highlight(null)}
      onFocus={() => highlight(line.id)}
      onBlur={() => highlight(null)}
      data-tooltip={
        notLoaded ? `${line.name} 尚未载入，点击加载 ${range} 数据` : undefined
      }
    >
      <span className="stat-nq-target-head">
        <span className="stat-nq-target-title">
          <span
            className="stat-nq-swatch"
            data-color={colorSlot}
            aria-hidden="true"
          />
          <strong className="stat-nq-target-name">{line.name}</strong>
          <span className="stat-nq-proto">{targetKindLabel(line)}</span>
        </span>
        {notLoaded ? (
          <span className="stat-nq-target-values text-11 text-theme-secondary">
            选定周期未载入
          </span>
        ) : g ? (
          <span className="stat-nq-target-values text-11 text-theme-secondary">
            当前范围无数据
          </span>
        ) : d.latency === null && d.loss !== null ? (
          <span className="stat-nq-target-lat" data-severity="critical">
            无响应
          </span>
        ) : (
          <span className="stat-nq-target-lat" data-severity={S}>
            {formatMs(d.latency)}
            <small>ms</small>
          </span>
        )}
      </span>
      <span className="stat-nq-target-head">
        {notLoaded ? (
          <span className="text-11 text-theme-secondary">点击加载</span>
        ) : g ? (
          <span className="text-11 text-theme-secondary">暂无监控数据</span>
        ) : (
          <span className="stat-nq-target-values text-11 text-theme-secondary">
            {"丢包 "}
            <b className="stat-nq-target-loss" data-severity={x}>
              {d.loss === null ? "--" : `${formatLossPercent(d.loss)}%`}
            </b>
            {` · 抖动 ${d.jitter === null ? "--" : `${formatMs(d.jitter)}ms`}`}
          </span>
        )}
        <span className="stat-nq-mini" aria-hidden="true">
          {hourlyLevels(line, data.timestamps, range).map((m, u) => (
            <span
              className="stat-nq-mini-seg"
              data-level={m.level ?? undefined}
              key={u}
            >
              <NodeTooltip
                title={
                  hourTooltip("latency", m.start, m.end, m.latency).structured
                    .heading
                }
              >
                <div>
                  {"延迟 "}
                  {m.latency === null ? "--" : `${formatMs(m.latency)} ms`}
                </div>
                <div>
                  {"丢包率 "}
                  {m.loss === null ? "--" : `${formatLossPercent(m.loss)}%`}
                </div>
                <div>
                  {"状态 "}
                  {m.level === null ? "无数据" : LOSS_LEVELS[m.level]}
                </div>
              </NodeTooltip>
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}
const BAND_MODES = [
  {
    id: "steady",
    label: "稳态",
    tip: "纵轴贴合日常均值，避免偶发尖峰压扁基线",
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
function NqChart({
  input,
  onSelected,
  control,
  refLines,
  onToggleRefLines,
  bandMode,
  onBandMode,
  onReset,
}) {
  const d = useNqChartInstance(input, onSelected);
  const [g, S] = useState(false);
  const [x, m] = useState(null);
  const u = (currentTarget, clientX) =>
    Math.max(
      60,
      Math.min(
        currentTarget.clientWidth - (refLines ? 76 : 20),
        clientX - currentTarget.getBoundingClientRect().left,
      ),
    );
  const I = () => {
    onReset();
    d.reset();
  };
  useEffect(() => {
    control.current = d.highlight;
    return () => {
      control.current = null;
    };
  }, [d.highlight, control]);
  return (
    <>
      <div className="stat-nq-chart-actions">
        {input.single ? (
          <span
            className="ds-segmented"
            data-size="sm"
            role="group"
            aria-label="区间视图"
          >
            {BAND_MODES.map((y) => (
              <button
                type="button"
                aria-pressed={bandMode === y.id}
                data-tooltip={y.tip}
                onClick={() => onBandMode(y.id)}
                key={y.id}
              >
                {y.label}
              </button>
            ))}
          </span>
        ) : null}
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          aria-pressed={refLines}
          data-tooltip="显示或隐藏 P95 与 P99 分位参考线"
          onClick={onToggleRefLines}
        >
          P95/P99 线
        </button>
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-shape="square"
          aria-label="区域缩放"
          data-tooltip="区域缩放"
          aria-pressed={g}
          onClick={() => {
            S((y) => !y);
            m(null);
          }}
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-shape="square"
          aria-label="缩放还原"
          data-tooltip="缩放还原"
          onClick={I}
        >
          <Icon name="reset" />
        </button>
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-shape="square"
          aria-label="保存为图片"
          data-tooltip="保存为图片"
          onClick={d.save}
        >
          <Icon name="download" />
        </button>
      </div>
      <div
        className="stat-nq-chart-frame"
        data-selecting={g || undefined}
        onPointerDown={(y) => {
          if (!g || y.button !== 0) {
            return;
          }
          y.preventDefault();
          y.currentTarget.setPointerCapture(y.pointerId);
          const w = u(y.currentTarget, y.clientX);
          m([w, w]);
        }}
        onPointerMove={(y) => {
          if (x) {
            m([x[0], u(y.currentTarget, y.clientX)]);
          }
        }}
        onPointerUp={() => {
          if (x && Math.abs(x[1] - x[0]) >= 10) {
            const y = d.timeAt(Math.min(...x));
            const w = d.timeAt(Math.max(...x));
            if (
              typeof y === "number" &&
              typeof w === "number" &&
              Number.isFinite(y) &&
              Number.isFinite(w)
            ) {
              d.zoom(y, w);
            }
          }
          m(null);
          S(false);
        }}
        onPointerCancel={() => m(null)}
        onDoubleClick={I}
      >
        <div ref={d.ref} className="stat-nq-chart" />
        <span
          className="stat-nq-loss-tag"
          data-zoomed={!!input.focus || undefined}
          aria-hidden="true"
        >
          丢包
        </span>
        {x ? (
          <div
            className="stat-nq-drag"
            style={{
              left: Math.min(...x),
              width: Math.abs(x[1] - x[0]),
            }}
          />
        ) : null}
      </div>
      {d.error ? (
        <div role="alert">
          {"图表加载失败 "}
          <button type="button" onClick={d.retry}>
            重试
          </button>
        </div>
      ) : null}
    </>
  );
}
function NetworkQualityPanel({ sid, saved }) {
  const [c] = useState(() => {
    const s = new URLSearchParams(window.location.search);
    const k = s.get("range");
    return {
      range: NETWORK_RANGES.find((Me) => Me === k),
      target: s.get("target"),
    };
  });
  const i = useRef(c.target);
  const r = useRef(!!c.range);
  const [a, f] = useState(() => ({
    ...(saved.current ?? initialArchiveView()),
    ...(c.range
      ? {
          range: c.range,
        }
      : {}),
  }));
  const [l, d] = useState(readGranularity);
  const [g, S] = useState(readConnectNulls);
  const [x, m] = useState(readBandMode);
  const [u, I] = useState(true);
  const [y, w] = useState(a.selected);
  const [A, _] = useState(null);
  const [C, L] = useState(null);
  const [O] = useState(() => useNqData(sid));
  const v = useSyncExternalStore(O.subscribe, O.getSnapshot);
  const F = useRef(null);
  const control = useRef(null);
  useEffect(() => {
    if (!i.current && !r.current) {
      saved.current = {
        ...a,
        selected: y,
      };
    }
  }, [saved, a, y]);
  useLayoutEffect(() => {
    if (!i.current || !v.data) {
      return;
    }
    const i_current = i.current;
    i.current = null;
    if (v.data.lines.some((k) => k.id === i_current)) {
      r.current = true;
      f((k) => ({
        ...k,
        focus: i_current,
        compare: false,
        picked: [],
        worst: false,
        selected: {},
      }));
      w({});
    }
  }, [v.data]);
  useEffect(() => {
    const F_current = F.current;
    return () => {
      O.cancel();
      if (F_current?.contains(document.activeElement)) {
        document.activeElement?.blur();
      }
      tooltip.close();
    };
  }, [O]);
  const T = pickGranularity(a.range, l);
  useEffect(() => {
    O.load({
      range: a.range,
      preference: T,
      target: null,
    });
  }, [O, a.range, T]);
  const z = v.data?.lines ?? [];
  const W = a.worst ? worstTargets(z.filter(hasSamples)) : z;
  const $ = a.focus ? z.find((s) => s.id === a.focus) : null;
  const K = $
    ? [$]
    : a.compare && a.picked.length
      ? z.filter((s) => a.picked.includes(s.id))
      : W;
  const p = useMemo(
    () => latencyPercentiles(K, v.data?.timestamps ?? []),
    [v.data, a.focus, a.picked, a.worst, a.compare],
  );
  const U = useMemo(() => {
    const s = [];
    if (p.high && p.high.point.latency !== null) {
      s.push({
        key: "lat",
        severity: classifyLatency(p.high.point.latency),
        label: "最高延迟",
        value: `${p.high.line.name} ${formatMs(p.high.point.latency)}ms`,
        time: formatTimeShort(p.high.point.time),
        anomaly: {
          title: `最高延迟：${p.high.line.name} ${formatMs(p.high.point.latency)}ms`,
          target: p.high.line.id,
          time: p.high.point.time,
        },
      });
    }
    if (p.lossy && p.lossy.loss >= 0.1) {
      s.push({
        key: "loss",
        severity: classifyPacketLoss(p.lossy.loss),
        label: "最高丢包",
        value: `${p.lossy.line.name} ${formatLossPercent(p.lossy.loss)}%`,
        time: formatTimeShort(p.lossy.point.time),
        anomaly: {
          title: `最高丢包：${p.lossy.line.name} ${formatLossPercent(p.lossy.loss)}%`,
          target: p.lossy.line.id,
          time: p.lossy.point.time,
        },
      });
    }
    if (p.failure) {
      s.push({
        key: "fail",
        severity: "critical",
        label: "连续失败",
        value: `${p.failure.line.name} 连续 ${p.failure.count} 个点`,
        time: `${formatTimeShort(p.failure.start)} - ${formatTimeShort(p.failure.end)}`,
        anomaly: {
          title: `连续失败：${p.failure.line.name} 连续 ${p.failure.count} 个点`,
          target: p.failure.line.id,
          time: p.failure.start,
          end: p.failure.end,
        },
      });
    }
    return s;
  }, [p]);
  const colors = useMemo(() => lineColors(v.data?.lines ?? []), [v.data]);
  const input = useMemo(
    () => ({
      lines: $ ? [$] : W.filter(hasSamples),
      colors,
      single: !!$,
      connect: g,
      picked: a.compare ? a.picked : [],
      selected: y,
      focus: A?.item ?? null,
      bandMode: x,
      refLines: u,
      hoveredKind: C,
    }),
    [v.data, colors, a.focus, a.worst, a.compare, a.picked, g, y, A, x, u, C],
  );
  function R(s) {
    f((k) => ({
      ...k,
      ...s,
    }));
    _(null);
    L(null);
    w({});
  }
  function n(s) {
    if (!a.compare) {
      R({
        focus: a.focus === s ? null : s,
      });
      return;
    }
    if (a.picked.includes(s)) {
      R({
        picked: a.picked.filter((k) => k !== s),
      });
    } else if (a.picked.length < 3) {
      R({
        picked: [...a.picked, s],
      });
    } else {
      toast("最多只能选 3 个目标对比", "info");
    }
  }
  const h = l !== T;
  const children = $ ? `${$.name} · ${targetKindLabel($)}` : "全部目标";
  const b = loadView(v, (s) => !s.lines.length);
  const te = () => {
    _(null);
    L(null);
    O.load(
      {
        range: a.range,
        preference: T,
        target: null,
      },
      true,
    );
  };
  const de = (
    <div className="stat-nq-controls stat-nq-ranges">
      <label className="text-11 text-theme-secondary">
        {"数据粒度 "}
        <select
          aria-label="数据粒度"
          value={T}
          data-tooltip={
            h
              ? `已保存「${GRANULARITY_LABELS[l]}」，当前时间范围不可用，暂按默认展示`
              : undefined
          }
          onChange={(s) => {
            const value = s.target.value;
            d(value);
            writeLocal(GRANULARITY_KEY, value);
            _(null);
          }}
        >
          {granularityChoices(a.range).map((s) => (
            <option value={s} key={s}>
              {GRANULARITY_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="ds-button"
        data-size="sm"
        data-shape="square"
        aria-label="连接缺失点"
        aria-pressed={g}
        data-tooltip="连接缺失点（仅折线显示，不修改原始数据）"
        onClick={() => {
          S((s) => !s);
          writeLocal(CONNECT_NULLS_KEY, g ? "0" : "1");
        }}
      >
        <Icon name="connect-gaps" />
      </button>
      <span
        className="ds-segmented"
        data-size="sm"
        role="group"
        aria-label="时间范围"
      >
        {NETWORK_RANGES.map((s) => (
          <button
            type="button"
            aria-pressed={s === a.range}
            data-tooltip={`最近${
              {
                "1h": "1小时",
                "6h": "6小时",
                "24h": "24小时",
                "7d": "7天",
                "30d": "30天",
              }[s]
            }`}
            onClick={() =>
              R({
                range: s,
              })
            }
            key={s}
          >
            {s}
          </button>
        ))}
      </span>
      {a.focus ? (
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          onClick={() =>
            R({
              focus: null,
            })
          }
        >
          返回全部目标
        </button>
      ) : null}
    </div>
  );
  if (b.view === "skeleton") {
    return (
      <div ref={F} className="stat-nq space-y-4">
        <SkelFill>
          <TabSkeleton tab="network-quality" />
        </SkelFill>
      </div>
    );
  }
  if (b.view === "error" || b.view === "empty") {
    return (
      <div ref={F} className="stat-nq space-y-4">
        <section className="card glass-card stat-nq-heading">
          <Icon name="network-quality" />
          <div>
            <h1 className="text-base font-bold">网络质量</h1>
            <p className="text-xs text-theme-secondary">
              单节点网络质量分析：延迟、抖动、丢包与成功率
            </p>
          </div>
        </section>
        <section className="card glass-card">
          <header className="stat-nq-head">
            <h3>
              <Icon name="chart-line" />
              时间范围
            </h3>
            {de}
          </header>
          {b.view === "error" ? (
            <ErrorState
              error={v.errorCause}
              fallbackTitle="网络质量数据加载失败"
              reason={v.error}
              onRetry={te}
            />
          ) : (
            <StateView kind="empty" title="暂无网络质量监控目标" />
          )}
        </section>
      </div>
    );
  }
  const me = input.lines.some(hasSamples);
  const ae = z.length > 10;
  return (
    <div
      ref={F}
      className="stat-nq space-y-4"
      data-stale={b.note === "loading" || undefined}
    >
      <section className="card glass-card stat-nq-heading">
        <Icon name="network-quality" />
        <div>
          <h1 className="text-base font-bold">网络质量</h1>
          <p className="text-xs text-theme-secondary">
            单节点网络质量分析：延迟、抖动、丢包与成功率
          </p>
        </div>
        <div className="stat-nq-heading-actions">
          <span className="stat-nq-note">
            <StateNote
              note={b.note}
              subject="网络质量数据"
              failedText={staleText(v.errorCause)}
              onRetry={te}
            />
          </span>
          <button
            type="button"
            className="ds-button"
            data-variant="ghost"
            data-size="sm"
            data-shape="square"
            aria-label="刷新网络质量数据"
            data-tooltip="刷新数据"
            disabled={v.loading}
            onClick={te}
          >
            <Icon name="refresh" />
          </button>
        </div>
      </section>
      <div className="card glass-card stat-nq-main">
        <section className="stat-nq-targets-pane">
          <header className="stat-nq-head">
            <h3>
              <Icon name="targets" />
              {"监控目标 "}
              <small>
                {ae && a.worst ? `${W.length}/${z.length}` : z.length}
                {" 个"}
              </small>
            </h3>
            <div className="stat-nq-controls">
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                aria-pressed={a.worst}
                data-tooltip={
                  ae
                    ? "只显示最差N个目标（默认10）"
                    : "按延迟与丢包严重程度从高到低排列"
                }
                onClick={() => {
                  if (a.compare) {
                    toast("对比模式下固定显示全部目标", "info");
                  } else {
                    R({
                      worst: !a.worst,
                    });
                  }
                }}
              >
                {ae ? (a.worst ? "显示全部" : "只看最差10") : "按问题排序"}
              </button>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                aria-pressed={a.compare}
                data-tooltip="对比模式：最多选3个目标加粗，其余变淡"
                onClick={() =>
                  R({
                    compare: !a.compare,
                    focus: null,
                    worst: false,
                    picked: [],
                  })
                }
              >
                对比模式
              </button>
              {a.compare && a.picked.length ? (
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-tooltip="清空对比选择"
                  onClick={() =>
                    R({
                      picked: [],
                    })
                  }
                >
                  清空
                </button>
              ) : null}
            </div>
          </header>
          {a.compare ? (
            <p className="stat-nq-compare-tip text-11 text-theme-secondary">
              对比模式：点击目标加入或移出（最多 3
              个）；查看单目标详情请先退出对比模式
            </p>
          ) : null}
          <div className="stat-nq-targets">
            {v.data ? (
              W.length ? (
                W.map((s) => (
                  <TargetRow
                    line={s}
                    colorSlot={colors.get(s.id) ?? 0}
                    data={v.data}
                    range={a.range}
                    active={a.focus === s.id || a.picked.includes(s.id)}
                    notLoaded={
                      v.query?.target != null &&
                      v.query.target !== s.id &&
                      !s.points.length
                    }
                    onClick={() => n(s.id)}
                    highlight={(k) => control.current?.(a.focus ? null : k)}
                    key={s.id}
                  />
                ))
              ) : (
                <div className="stat-nq-empty">暂无监控目标数据</div>
              )
            ) : null}
          </div>
          <div className="stat-nq-rail-foot" aria-hidden="true">
            <span>
              {a.compare
                ? "对比模式：最多 3 条"
                : a.focus
                  ? "再点一次当前行返回全部"
                  : "点击高亮单线"}
            </span>
            <span>24 格：自身突增与丢包</span>
          </div>
        </section>
        <section ref={(s) => {}} className="stat-nq-trend">
          <header className="stat-nq-head">
            <h3>
              <Icon name="chart-line" />
              趋势
            </h3>
            <div className="stat-nq-controls">
              <span className="text-11 text-theme-secondary">当前：</span>
              <span
                className="stat-nq-scope text-11"
                tabIndex={0}
                data-tooltip={`当前周期 ${a.range} · ${$ ? `当前目标 ${children}` : children}；折线颜色只区分目标，不表示质量等级。`}
              >
                {children}
              </span>
            </div>
            {de}
          </header>
          <div
            className="stat-nq-chart-body"
            aria-busy={b.note === "loading" || b.note === "updating"}
          >
            {me ? (
              <NqChart
                input={input}
                onSelected={w}
                control={control}
                refLines={u}
                onToggleRefLines={() => I((s) => !s)}
                bandMode={x}
                onBandMode={(s) => {
                  m(s);
                  writeLocal(BAND_MODE_KEY, s);
                }}
                onReset={() => _(null)}
              />
            ) : (
              <div className="stat-nq-empty">当前时间范围暂无监控数据</div>
            )}
          </div>
          {me ? (
            <footer className="stat-nq-dock" aria-label="异常摘要">
              <div className="stat-nq-pcts">
                {["p50", "p95", "p99", "count"].map((s) => (
                  <span className="stat-nq-pct surface-tile" key={s}>
                    <span
                      className="stat-nq-pct-k"
                      data-tier={
                        s === "p95"
                          ? "warning"
                          : s === "p99"
                            ? "critical"
                            : undefined
                      }
                    >
                      {u && (s === "p95" || s === "p99") ? (
                        <i className="stat-nq-pct-line" aria-hidden="true" />
                      ) : null}
                      {s === "count" ? "样本" : s.toUpperCase()}
                    </span>
                    <strong className="stat-nq-pct-v tabular-nums">
                      {s === "count"
                        ? p.percentiles.count
                        : p.percentiles[s] === null
                          ? "--"
                          : `${formatMs(p.percentiles[s])}ms`}
                    </strong>
                  </span>
                ))}
              </div>
              <div className="stat-nq-anomalies-inline">
                {U.length ? (
                  U.map((s) => (
                    <button
                      type="button"
                      className="stat-nq-anomaly surface-tile"
                      aria-pressed={A?.key === s.key}
                      data-tooltip="点击在图内放大定位，悬停高亮对应线路"
                      onPointerEnter={() => {
                        L(s.key);
                        control.current?.(s.anomaly.target);
                      }}
                      onPointerLeave={() => {
                        L(null);
                        control.current?.(null);
                      }}
                      onClick={() =>
                        _((k) => {
                          if (k?.key === s.key) {
                            return null;
                          }
                          return {
                            key: s.key,
                            item: s.anomaly,
                          };
                        })
                      }
                      key={s.key}
                    >
                      <span
                        className="stat-nq-dot"
                        data-severity={s.severity}
                        aria-hidden="true"
                      />
                      <span className="text-11 text-theme-secondary">
                        {s.label}
                      </span>
                      <strong className="text-xs font-medium tabular-nums">
                        {s.value}
                      </strong>
                      <span className="text-11 text-theme-secondary tabular-nums">
                        {s.time}
                      </span>
                    </button>
                  ))
                ) : (
                  <span className="stat-nq-pct surface-tile">
                    <span
                      className="stat-nq-dot"
                      data-severity="good"
                      aria-hidden="true"
                    />
                    <span className="text-xs text-theme-secondary">
                      当前范围无明显异常
                    </span>
                  </span>
                )}
              </div>
            </footer>
          ) : null}
        </section>
      </div>
    </div>
  );
}
export { NetworkQualityPanel as default };
