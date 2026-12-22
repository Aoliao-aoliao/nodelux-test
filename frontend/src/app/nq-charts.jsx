import { useState, useRef, useEffect, useCallback } from "react";
import { dateFormatter } from "./format";
import { BusinessTime } from "./business-time";
import { QUALITY_THRESHOLDS } from "./node-view";
import "./network-target-isp";
import { niceAxis } from "./chart-scale";
import { useBootstrap, NQ_RANGES, NQ_SORTS, usePageData } from "./app";
const intOr = (e, o) => {
  if (Number.isInteger(e) && e >= 0) {
    return e;
  }
  return o;
};
function useNqChartOptions() {
  const { networkQuality } = useBootstrap();
  return {
    maxCurves: intOr(networkQuality.maxCurves, 0),
    tooltipLimit: intOr(networkQuality.tooltipLimit, 10),
    curvePriority: NQ_SORTS.includes(networkQuality.curvePriority)
      ? networkQuality.curvePriority
      : "default",
  };
}
export { useNqChartOptions };
function useNqContext() {
  const { viewer, networkQuality } = useBootstrap();
  const n = useNqChartOptions();
  const [a] = useState(() => usePageData());
  return {
    isAdmin: viewer.admin,
    defaultNodeScope: networkQuality.defaultNodeScope,
    locked: networkQuality.locked,
    ...n,
    range: NQ_RANGES.includes(a?.range) ? a.range : "24h",
    board: a?.board?.v === 1 ? a.board : null,
    rangeDenied: a?.rangeDenied ?? null,
  };
}
function loadMtrRenderer() {
  return import("./mtr-path-renderer");
}
function preloadEcharts() {
  loadMtrRenderer().catch(() => {});
}
function useTooltipLimit() {
  const e = useRef(0);
  e.current = useNqChartOptions().tooltipLimit;
  return useCallback(() => e.current, []);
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
function cssVar(e) {
  return getComputedStyle(document.documentElement).getPropertyValue(e).trim();
}
function useThemeVersion() {
  const [e, o] = useState(0);
  useEffect(() => {
    const n = new MutationObserver(() => o((a) => a + 1));
    n.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-glass"],
    });
    return () => n.disconnect();
  }, []);
  return e;
}
export { useThemeVersion };
function peakBands(e, o, peak) {
  const a = [];
  const w = Math.floor((e + 28800000) / 86400000) * 86400000 - 28800000;
  for (let u = w - 86400000; u < o; u += 86400000) {
    const s = u + peak[0] * 3600000;
    const h = u + peak[1] * 3600000;
    if (h > e && s < o) {
      a.push([
        {
          xAxis: Math.max(e, s),
        },
        {
          xAxis: Math.min(o, h),
        },
      ]);
    }
  }
  return a;
}
function latencyAxis(e) {
  if (e > 0) {
    return niceAxis(e, {
      minTicks: 2,
      maxTicks: 4,
    });
  }
  return {
    max: 10,
    interval: 2.5,
  };
}
function useNqChart(e, o = {}) {
  const n = useRef(null);
  const [a, S] = useState(false);
  const w = useTooltipLimit();
  const u = useThemeVersion();
  const s = useRef(null);
  const { peak = null, card, highlight = null } = o;
  const k = useRef(card?.tooltip);
  k.current = card?.tooltip;
  useEffect(() => {
    let R = false;
    let d = null;
    loadMtrRenderer()
      .then((l) => {
        if (!(R || !n.current)) {
          s.current = l.init(
            n.current,
            k.current ? (i) => k.current?.(i) ?? null : null,
            {
              renderer: "canvas",
              tooltipLimit: w,
            },
          );
          S(true);
          d = new ResizeObserver(() => s.current?.resize());
          d.observe(n.current);
        }
      })
      .catch(() => {
        if (n.current) {
          n.current.textContent = "图表加载失败";
        }
      });
    return () => {
      R = true;
      d?.disconnect();
      s.current?.dispose();
      s.current = null;
      S(false);
    };
  }, []);
  useEffect(() => {
    (() => {
      if (!a || !s.current) {
        return;
      }
      const d = cssVar("--secondary-text-color");
      const l = e.flatMap((m) => m.points.map((x) => x[0]));
      const i = card?.from ?? (l.length ? Math.min(...l) : 0);
      const p = card?.to ?? (l.length ? Math.max(...l) : 0);
      const _ = latencyAxis(
        e.reduce(
          (acc, item) =>
            item.points.reduce((acc_1, point) => {
              if (point[1] === null) {
                return acc_1;
              }
              return Math.max(acc_1, point[1]);
            }, acc),
          0,
        ),
      );
      const f = {
        type: "time",
        min: card ? i : undefined,
        max: card ? p : undefined,
        axisLine: {
          show: false,
        },
        axisTick: {
          show: false,
        },
        splitLine: {
          show: false,
        },
        axisLabel: {
          color: d,
          fontSize: 11,
          hideOverlap: true,
          formatter: (m) => {
            const x = clockFormat().format(m);
            if (x === "00:00") {
              return dayFormat().format(m);
            }
            return x;
          },
        },
      };
      const b = {
        type: "value",
        scale: true,
        axisLabel: {
          color: d,
          fontSize: 11,
        },
        splitLine: {
          lineStyle: {
            color: textWidth(d, 0.12),
          },
        },
      };
      s.current.setOption(
        {
          animation: card ? false : undefined,
          animationDuration: 280,
          grid: card
            ? [
                {
                  left: 42,
                  right: 12,
                  top: 12,
                  bottom: 42,
                },
                {
                  left: 42,
                  right: 12,
                  height: 6,
                  bottom: 28,
                },
              ]
            : {
                left: 42,
                right: 12,
                top: 12,
                bottom: 24,
              },
          axisPointer: card
            ? {
                link: [
                  {
                    xAxisIndex: "all",
                  },
                ],
              }
            : undefined,
          xAxis: card
            ? [
                {
                  ...f,
                  axisLabel: {
                    show: false,
                  },
                },
                {
                  ...f,
                  gridIndex: 1,
                },
              ]
            : f,
          yAxis: card
            ? [
                {
                  ...b,
                  min: 0,
                  ..._,
                },
                {
                  type: "value",
                  gridIndex: 1,
                  min: 0,
                  max: 1,
                  show: false,
                },
              ]
            : b,
          series: [
            ...e.map((m, x) => ({
              name: m.name,
              type: "line",
              showSymbol: false,
              smooth: 0.25,
              connectNulls: false,
              color: m.color,
              lineStyle: {
                width: m.width ?? 1.6,
              },
              emphasis: {
                focus: "series",
              },
              data: m.points,
              markArea:
                x === 0 && peak && p > i
                  ? {
                      silent: true,
                      itemStyle: {
                        color: textWidth(cssVar("--chart-line-5"), 0.1),
                      },
                      data: peakBands(i, p, peak),
                    }
                  : undefined,
            })),
            ...(card
              ? [
                  {
                    type: "bar",
                    silent: true,
                    xAxisIndex: 1,
                    yAxisIndex: 1,
                    barCategoryGap: "0%",
                    data: card.lossMax.map(([m, x]) => ({
                      value: [
                        m,
                        x !== null && x >= QUALITY_THRESHOLDS.loss.warning
                          ? 1
                          : null,
                      ],
                      itemStyle: {
                        color: cssVar(
                          x !== null && x >= QUALITY_THRESHOLDS.loss.critical
                            ? "--quality-critical"
                            : "--quality-warning",
                        ),
                      },
                    })),
                  },
                ]
              : []),
          ],
        },
        true,
      );
    })();
  }, [e, peak, card, a, u]);
  useEffect(() => {
    if (!(!a || !s.current)) {
      s.current.dispatchAction({
        type: "downplay",
      });
      if (highlight !== null) {
        s.current.dispatchAction({
          type: "highlight",
          seriesIndex: highlight,
        });
      }
    }
  }, [highlight, e, peak, card, a, u]);
  return n;
}
const CHART_LINE_COLORS = Array.from(
  {
    length: 10,
  },
  (e, o) => `var(--chart-line-${o + 1})`,
);
function assignColors(e) {
  const ue_length = CHART_LINE_COLORS.length;
  const set = new Set();
  const map = new Map();
  for (const { key, order } of [...e].sort((u, s) => u.order - s.order)) {
    let u = ((order % ue_length) + ue_length) % ue_length;
    if (set.size < ue_length) {
      while (set.has(u)) {
        u = (u + 1) % ue_length;
      }
    }
    set.add(u);
    map.set(key, u);
  }
  return map;
}
function colorsFor(e, o) {
  return assignColors(
    e.map((n) => ({
      key: n,
      order: o[n]?.order ?? n,
    })),
  );
}
const ISP_COLORS = {
  telecom: "var(--chart-line-1)",
  unicom: "var(--chart-line-3)",
  mobile: "var(--chart-line-2)",
  edu: "var(--chart-line-5)",
  intl: "var(--chart-line-9)",
  other: "var(--secondary-text-color)",
};
let measureCtx = null;
function textWidth(e, o) {
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (!measureCtx) {
    return e;
  }
  measureCtx.fillStyle = cssVar("--text-color");
  measureCtx.fillStyle = e;
  const n = /^#([0-9a-f]{6})$/i.exec(String(measureCtx.fillStyle));
  if (!n) {
    return e;
  }
  const a = parseInt(n[1], 16);
  return `rgba(${a >> 16},${(a >> 8) & 255},${a & 255},${o})`;
}
const MIN_CHART_HEIGHT = 252;
function chartGrid(e) {
  const o = Math.max(MIN_CHART_HEIGHT, e);
  return [
    {
      left: 44,
      right: 14,
      top: 12,
      height: o - 92,
    },
    {
      left: 44,
      right: 14,
      top: o - 58,
      height: 34,
    },
  ];
}
const CHART_PAD = {
  left: 44,
  right: 14,
  below: 80,
};
function useNqDetailChart(e, o) {
  const ref = useRef(null);
  const [a, S] = useState(false);
  const w = useTooltipLimit();
  const u = useThemeVersion();
  const s = useRef(null);
  const h = useRef([]);
  const [c, M] = useState(0);
  useEffect(() => {
    let d = false;
    let l = null;
    loadMtrRenderer()
      .then((i) => {
        if (!(d || !ref.current)) {
          s.current = i.init(ref.current, null, {
            renderer: "canvas",
            tooltipLimit: w,
          });
          M(ref.current.clientHeight);
          S(true);
          l = new ResizeObserver(() => {
            s.current?.resize();
            if (ref.current) {
              M(ref.current.clientHeight);
            }
          });
          l.observe(ref.current);
        }
      })
      .catch(() => {
        if (ref.current) {
          ref.current.textContent = "图表加载失败";
        }
      });
    return () => {
      d = true;
      l?.disconnect();
      s.current?.dispose();
      s.current = null;
      S(false);
    };
  }, []);
  useEffect(() => {
    (() => {
      if (!a || !s.current) {
        return;
      }
      if (!e || !e.lines.length) {
        s.current.setOption(
          {
            series: [],
          },
          true,
        );
        h.current = [];
        return;
      }
      const l = cssVar("--secondary-text-color");
      const i = cssVar("--warning-color");
      const p = cssVar("--error-color");
      const _ = cssVar("--accent-color");
      const { from, to } = e;
      const m = e.lossMax
        .filter(([t, r]) => t >= from && t <= to && r !== null)
        .map(([, t]) => t);
      const x = Math.max(
        10,
        Math.ceil((m.length ? Math.max(...m) : 0) / 10) * 10,
      );
      const I = [];
      if (e.peak && to - from > 10800000) {
        for (const [t, r] of peakBands(from, to, e.peak)) {
          I.push([
            {
              xAxis: t.xAxis,
              itemStyle: {
                color: textWidth(cssVar("--chart-line-5"), 0.1),
              },
            },
            r,
          ]);
        }
      }
      if (e.slot) {
        I.push([
          {
            xAxis: e.slot[0],
            itemStyle: {
              color: textWidth(_, 0.2),
            },
          },
          {
            xAxis: e.slot[1],
          },
        ]);
      }
      if (e.focus) {
        I.push([
          {
            xAxis: e.focus.from,
            itemStyle: {
              color: textWidth(e.focus.crit ? p : i, 0.16),
            },
          },
          {
            xAxis: e.focus.to,
          },
        ]);
      }
      const N = to - from;
      const formatter = (t) => {
        const r = clockFormat().format(t);
        if (N > 2 * 86400000 || r === "00:00") {
          return dayFormat().format(t);
        }
        return r;
      };
      const e_lines = e.lines;
      h.current = e_lines;
      const $ = e.bandMode ?? "steady";
      const P = !!(e.band && $ !== "line");
      const z = e_lines.reduce(
        (acc, line) =>
          line.points.reduce((acc_1, point) => {
            if (point[1] === null) {
              return acc_1;
            }
            return Math.max(acc_1, point[1]);
          }, acc),
        0,
      );
      const ne =
        P && e.band
          ? e.band.points.reduce((acc, point) => {
              if (point[2] === null) {
                return acc;
              }
              return Math.max(acc, point[2]);
            }, z)
          : z;
      const q = P ? ($ === "minmax" ? ne : z) : 0;
      const Q = q > 0 ? latencyAxis(q) : null;
      const borderColor = cssVar("--card-bg-color");
      const B = e.lossRetrans ? new Map(e.lossRetrans) : null;
      const oe = !!(B && e.lossRetrans.some(([, t]) => typeof t === "number"));
      s.current.setOption(
        {
          animationDuration: 240,
          animationDurationUpdate: 200,
          grid: chartGrid(c),
          axisPointer: {
            link: [
              {
                xAxisIndex: "all",
              },
            ],
            lineStyle: {
              color: textWidth(l, 0.5),
            },
          },
          xAxis: [
            {
              type: "time",
              gridIndex: 0,
              min: from,
              max: to,
              axisLabel: {
                show: false,
              },
              axisLine: {
                show: false,
              },
              axisTick: {
                show: false,
              },
              splitLine: {
                show: false,
              },
            },
            {
              type: "time",
              gridIndex: 1,
              min: from,
              max: to,
              axisLine: {
                show: false,
              },
              axisTick: {
                show: false,
              },
              splitLine: {
                show: false,
              },
              axisLabel: {
                color: l,
                fontSize: 11,
                hideOverlap: true,
                formatter,
              },
            },
          ],
          yAxis: [
            {
              type: "value",
              gridIndex: 0,
              scale: true,
              splitNumber: 3,
              ...(Q
                ? {
                    min: 0,
                    ...Q,
                  }
                : {}),
              axisLabel: {
                color: l,
                fontSize: 11,
              },
              splitLine: {
                lineStyle: {
                  color: textWidth(l, 0.14),
                },
              },
            },
            {
              type: "value",
              gridIndex: 1,
              min: 0,
              max: x,
              interval: x,
              axisLabel: {
                color: l,
                fontSize: 11,
                formatter: (t) => {
                  if (t) {
                    return `${t}%`;
                  }
                  return "";
                },
              },
              splitLine: {
                show: false,
              },
            },
          ],
          series: [
            ...e_lines.map((t) => ({
              name: t.name,
              type: "line",
              xAxisIndex: 0,
              yAxisIndex: 0,
              showSymbol: false,
              smooth: 0.2,
              connectNulls: false,
              color: t.color,
              lineStyle: {
                width: e_lines.length <= 4 ? 2 : 1.5,
              },
              emphasis: {
                focus: "series",
                lineStyle: {
                  width: 2.5,
                },
              },
              blur: {
                lineStyle: {
                  opacity: 0.15,
                },
              },
              data: t.points,
            })),
            ...(P && e.band
              ? [
                  {
                    name: "",
                    type: "line",
                    silent: true,
                    stack: "latency-range",
                    stackStrategy: "all",
                    xAxisIndex: 0,
                    yAxisIndex: 0,
                    showSymbol: false,
                    connectNulls: false,
                    lineStyle: {
                      opacity: 0,
                    },
                    areaStyle: {
                      opacity: 0,
                    },
                    data: e.band.points.map(([t, r, y]) => [
                      t,
                      r !== null && y !== null ? r : null,
                    ]),
                  },
                  {
                    name: "",
                    type: "line",
                    silent: true,
                    stack: "latency-range",
                    stackStrategy: "all",
                    xAxisIndex: 0,
                    yAxisIndex: 0,
                    showSymbol: false,
                    connectNulls: false,
                    lineStyle: {
                      opacity: 0,
                    },
                    areaStyle: {
                      color: textWidth(
                        e.band.color.startsWith("var(")
                          ? cssVar(e.band.color.slice(4, -1))
                          : e.band.color,
                        0.18,
                      ),
                    },
                    data: e.band.points.map(([t, r, y]) => [
                      t,
                      r !== null && y !== null ? y - r : null,
                    ]),
                  },
                ]
              : []),
            ...(e.retransMarkers?.length
              ? [
                  {
                    name: "SYN 重传",
                    type: "scatter",
                    xAxisIndex: 0,
                    yAxisIndex: 0,
                    silent: true,
                    z: 9,
                    symbolSize: 6,
                    itemStyle: {
                      color: i,
                      borderColor,
                      borderWidth: 1.5,
                    },
                    data: e.retransMarkers,
                  },
                ]
              : []),
            ...(oe
              ? [
                  {
                    name: "彻底超时",
                    type: "bar",
                    stack: "__nqd_loss",
                    xAxisIndex: 1,
                    yAxisIndex: 1,
                    barMaxWidth: 6,
                    silent: true,
                    data: e.lossMax.map(([t, r]) => {
                      if (r === null || r < 0.1) {
                        return [t, null];
                      }
                      const y = Math.min(r, B.get(t) ?? 0);
                      const C = Math.max(0, Math.round((r - y) * 10) / 10);
                      if (C >= 0.1) {
                        return {
                          value: [t, C],
                          itemStyle: {
                            color: p,
                          },
                        };
                      }
                      return [t, null];
                    }),
                  },
                  {
                    name: "SYN 重传",
                    type: "bar",
                    stack: "__nqd_loss",
                    xAxisIndex: 1,
                    yAxisIndex: 1,
                    barMaxWidth: 6,
                    silent: true,
                    data: e.lossMax.map(([t, r]) => {
                      if (r === null || r < 0.1) {
                        return [t, null];
                      }
                      const y = Math.min(r, B.get(t) ?? 0);
                      if (y >= 0.1) {
                        return {
                          value: [t, y],
                          itemStyle: {
                            color: i,
                          },
                        };
                      }
                      return [t, null];
                    }),
                  },
                ]
              : [
                  {
                    name: "丢包",
                    type: "bar",
                    xAxisIndex: 1,
                    yAxisIndex: 1,
                    barMaxWidth: 6,
                    silent: true,
                    data: e.lossMax.map(([t, r]) => ({
                      value: [t, r !== null && r >= 0.1 ? r : null],
                      itemStyle: {
                        color:
                          r !== null && r >= 10
                            ? p
                            : r !== null && r >= 3
                              ? i
                              : textWidth(l, 0.45),
                      },
                    })),
                  },
                ]),
            {
              name: "",
              type: "line",
              xAxisIndex: 0,
              yAxisIndex: 0,
              data: [],
              silent: true,
              markArea: {
                silent: true,
                data: I,
                blur: {
                  itemStyle: {
                    opacity: 1,
                  },
                },
              },
            },
          ],
        },
        true,
      );
    })();
  }, [e, o, a, u, c]);
  const highlight = useCallback((d) => {
    const s_current = s.current;
    if (
      !s_current ||
      (s_current.dispatchAction({
        type: "downplay",
      }),
      !d)
    ) {
      return;
    }
    const seriesIndex = h.current
      .map((p, _) => {
        if (p.tis.some((f) => d.includes(f))) {
          return _;
        }
        return -1;
      })
      .filter((p) => p >= 0);
    if (seriesIndex.length && seriesIndex.length < h.current.length) {
      s_current.dispatchAction({
        type: "highlight",
        seriesIndex,
      });
    }
  }, []);
  const timeAt = useCallback((d) => {
    const s_current = s.current;
    if (!s_current) {
      return null;
    }
    const i = s_current.convertFromPixel(
      {
        xAxisIndex: 0,
      },
      d,
    );
    if (Number.isFinite(i)) {
      return i;
    }
    return null;
  }, []);
  return {
    ref,
    highlight,
    timeAt,
  };
}
export {
  ISP_COLORS,
  CHART_LINE_COLORS,
  CHART_PAD,
  useNqChart,
  useNqDetailChart,
  useNqContext,
  cssVar,
  assignColors,
  preloadEcharts,
  colorsFor,
  textWidth,
};
