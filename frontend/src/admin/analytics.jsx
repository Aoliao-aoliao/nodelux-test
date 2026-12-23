import { HttpError as H_1, describeRequestError as d_1 } from "../app/http";
import {
  apiGet,
  Button,
  Badge,
  Card,
  useQuery,
  PageHeader,
  StatCard,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { createElement, useState, useRef, useEffect, useMemo } from "react";
import {
  useEmerge,
  useGlideIndicator,
  GlideIndicator,
  pendingPageData,
  readInitialPageData,
} from "./admin-router";
import { ChartTooltip as a_1, LazyChart as C_1 } from "../app/chart-base";
import { BusinessTime } from "../app/business-time";
import { StateView as S_3, StateNote as CB_1, staleText as r_1, ErrorState as R } from "../app/State";
async function fetchSnapshot(n) {
  const t = await apiGet("/api/analytics/snapshot", {
    signal: n,
    fallbackError: "节点数据读取失败",
  });
  if (!t) {
    throw new H_1("节点数据读取失败", 200, null, "GET");
  }
  return t;
}
const ATTENTION_LABELS = {
  offline: "离线",
  cpu_high: "CPU 偏高",
  mem_high: "内存偏高",
  disk_full: "磁盘快满",
  traffic_quota: "月流量快用完",
  expire_soon: "快到期",
  expired: "已过期",
  network_loss: "网络丢包",
};
const SEVERE_ATTENTION = new Set(["offline", "disk_full", "traffic_quota", "expired"]);
const RESOURCE_ATTENTION = new Set(["cpu_high", "mem_high", "disk_full"]);
const COUNTRY_NAMES = {
  CN: "中国大陆",
  HK: "中国香港",
  TW: "中国台湾",
  MO: "中国澳门",
  JP: "日本",
  KR: "韩国",
  SG: "新加坡",
  US: "美国",
  CA: "加拿大",
  DE: "德国",
  NL: "荷兰",
  GB: "英国",
  FR: "法国",
  RU: "俄罗斯",
  AU: "澳大利亚",
  IN: "印度",
  MY: "马来西亚",
  TH: "泰国",
  VN: "越南",
  ID: "印度尼西亚",
  PH: "菲律宾",
  BR: "巴西",
  ZA: "南非",
  IT: "意大利",
  ES: "西班牙",
  SE: "瑞典",
  FI: "芬兰",
  PL: "波兰",
  CH: "瑞士",
  TR: "土耳其",
  AE: "阿联酋",
  IL: "以色列",
  AR: "阿根廷",
  CL: "智利",
  MX: "墨西哥",
  NZ: "新西兰",
};
function formatBytes(n, t) {
  if (n == null || !Number.isFinite(Number(n))) {
    return "—";
  }
  const a = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = t === 1000 ? 1000 : 1024;
  let s = Number(n);
  let r = 0;
  while (s >= i && r < a.length - 1) {
    s /= i;
    r += 1;
  }
  return `${s >= 100 || r === 0 ? Math.round(s) : s.toFixed(1)} ${a[r]}`;
}
function formatDuration(n) {
  const t = Math.max(0, Math.floor(Number(n) || 0));
  const a = Math.floor(t / 86400);
  const i = Math.floor((t % 86400) / 3600);
  const s = Math.floor((t % 3600) / 60);
  if (a > 0) {
    return `${a} 天${i ? ` ${i} 小时` : ""}`;
  }
  if (i > 0) {
    return `${i} 小时${s ? ` ${s} 分钟` : ""}`;
  }
  return `${Math.max(1, s)} 分钟`;
}
function formatMonthDayTime(n) {
  if (!Number.isFinite(Number(n))) {
    return "";
  }
  const t = BusinessTime.parts(n);
  const a = (i) => String(i).padStart(2, "0");
  return `${t.month0 + 1}月${t.day}日 ${a(t.hour)}:${a(t.minute)}`;
}
function attentionText(n, t, a) {
  if (t === "offline") {
    if (n.offlineSince) {
      return `离线 ${formatDuration(a - n.offlineSince)}`;
    }
    return "离线";
  }
  if (t === "disk_full" && n.current?.disk) {
    return `磁盘 ${n.current.disk.percent}%`;
  }
  if (t === "cpu_high" && n.current) {
    return `CPU ${n.current.cpu}%`;
  }
  if (t === "mem_high" && n.current) {
    return `内存 ${n.current.mem}%`;
  }
  if (t === "traffic_quota") {
    return `月流量 ${n.traffic.monthRatio}%`;
  }
  if (t === "expire_soon") {
    return `${n.expire.days} 天后到期`;
  }
  if (t === "network_loss") {
    return `近 15 分钟最差线路丢包 ${n.network.lossPct}%`;
  }
  return ATTENTION_LABELS[t] || t;
}
function buildOverview(n) {
  const t = Math.floor(n.generatedAt / 1000);
  const n_totals = n.totals;
  const i = n.nodes
    .filter((d) => d.attention.length > 0)
    .sort(
      (d, u) =>
        Number(u.attention.some((c) => SEVERE_ATTENTION.has(c))) -
          Number(d.attention.some((c) => SEVERE_ATTENTION.has(c))) || u.attention.length - d.attention.length,
    );
  const s = i.filter((d) => d.attention.some((u) => SEVERE_ATTENTION.has(u)));
  const level = s.length ? "bad" : i.length || n_totals.unknown ? "warn" : "ok";
  let verdict;
  let sub;
  if (n_totals.nodes === 0) {
    verdict = "暂无节点";
    sub = "接入节点后汇总各节点状态";
  } else if (!i.length && n_totals.unknown) {
    verdict = `${n_totals.nodes - n_totals.unknown} 台节点正常，${n_totals.unknown} 台无法判断`;
    sub = `${n_totals.unknown} 台尚未上报，上报后可判断`;
  } else if (i.length) {
    verdict = `${n_totals.nodes} 台节点中 ${i.length} 台需要关注`;
    sub =
      i
        .slice(0, 3)
        .map((d) => `${d.name} ${attentionText(d, d.attention[0] || "", t)}`)
        .join("；") + (i.length > 3 ? ` 等 ${i.length} 台` : "");
  } else {
    verdict = `${n_totals.nodes} 台节点状态正常`;
    sub = "资源、流量、网络与到期均无需处理";
  }
  const o = n.nodes.filter((d) => d.network.state === "ok" || d.network.state === "lossy");
  const h = o.map((d) => d.network.avgLatencyMs).filter((d) => d !== null && Number.isFinite(d));
  const w = h.length ? Math.round(h.reduce((acc, item) => acc + item, 0) / h.length) : null;
  const length = o.filter((d) => d.network.state === "lossy").length;
  const b = n_totals.trafficToday === null ? null : formatBytes(n_totals.trafficToday).split(" ");
  return {
    level,
    verdict,
    sub,
    kpis: [
      {
        label: "在线节点",
        value: String(n_totals.online),
        unit: `/ ${n_totals.nodes}`,
        strongNote: n_totals.offline ? `${n_totals.offline} 台离线` : undefined,
        sub: n_totals.unknown ? `${n_totals.unknown} 台尚未上报` : n_totals.offline ? "其余在线" : "全部在线",
        tone: n_totals.offline > 0 ? "danger" : "success",
      },
      {
        label: "需要关注",
        value: String(n_totals.attention),
        unit: "台",
        sub: s.length ? `${s.length} 台需尽快处理` : "无紧急处理项",
        tone: s.length > 0 ? "danger" : n_totals.attention > 0 ? "warning" : "neutral",
      },
      {
        label: "网络延迟",
        value: w === null ? "—" : String(w),
        unit: w === null ? "" : "ms",
        sub: o.length ? `${o.length} 台有检测 · ${length} 台丢包偏高` : "暂无网络检测",
        tone: length > 0 ? "warning" : "neutral",
      },
      {
        label: "今日流量",
        value: (b && b[0]) || "—",
        unit: (b && b[1]) || "",
        sub: n_totals.trafficMissing ? `${n_totals.trafficMissing} 台未计入` : "北京时间自然日",
        tone: "accent",
      },
    ],
    attention: i.slice(0, 8).map((d) => ({
      id: d.id,
      name: d.name,
      reasons: d.attention.map((u) => ({
        text: attentionText(d, u, t),
        level: SEVERE_ATTENTION.has(u) ? "bad" : "warn",
      })),
    })),
    moreAttention: Math.max(0, i.length - 8),
  };
}
function topResourceNodes(n, t) {
  const a = t === "cpu" ? 85 : 90;
  return n.nodes
    .map((i) => {
      let s = null;
      if (i.current) {
        s = t === "disk" ? (i.current.disk ? i.current.disk.percent : null) : i.current[t];
      }
      return {
        id: i.id,
        name: i.name,
        value: s,
        detail: t === "disk" && i.current?.disk ? i.current.disk.mount : null,
      };
    })
    .filter((i) => i.value !== null && Number.isFinite(i.value))
    .sort((i, s) => s.value - i.value)
    .slice(0, 8)
    .map((i) => ({
      ...i,
      level: i.value >= a ? "bad" : "",
    }));
}
function trafficRanking(n, t = 6) {
  const a = n.nodes
    .filter((o) => o.traffic.today !== null && Number.isFinite(o.traffic.today))
    .sort((o, h) => (h.traffic.today ?? 0) - (o.traffic.today ?? 0));
  const total = a.reduce((acc, item) => acc + (item.traffic.today ?? 0), 0);
  const s = a.slice(0, t);
  const r = a.slice(t);
  const m = s.length ? (s[0].traffic.today ?? 0) : 0;
  const p = r.reduce((acc, item) => acc + (item.traffic.today ?? 0), 0);
  return {
    total,
    missing: n.nodes.length - a.length,
    rows: s.map((o) => {
      const h = o.traffic.today ?? 0;
      return {
        id: o.id,
        name: o.name,
        bytes: h,
        unitBase: o.traffic.unitBase,
        share: total ? (h / total) * 100 : 0,
        width: m ? (h / m) * 100 : 0,
      };
    }),
    rest: r.length
      ? {
          count: r.length,
          bytes: p,
          share: total ? (p / total) * 100 : 0,
        }
      : null,
  };
}
function countryDistribution(n) {
  const map = new Map();
  for (const r of n.nodes) {
    const m = r.country || "";
    map.set(m, (map.get(m) || 0) + 1);
  }
  const a = n.nodes.length || 1;
  const i = [...map.entries()].sort((r, m) => m[1] - r[1]);
  const s = i.length ? i[0][1] : 1;
  return i.map(([r, m]) => ({
    code: r || "—",
    name: r ? COUNTRY_NAMES[r] || r : "位置未知",
    count: m,
    share: (m / a) * 100,
    width: (m / s) * 100,
  }));
}
function resourcePoints(n) {
  return n.nodes
    .filter((t) => t.current && t.current.cpu !== null && t.current.mem !== null)
    .map((t) => ({
      id: t.id,
      name: t.name,
      cpu: t.current.cpu,
      mem: t.current.mem,
      disk: t.current?.disk ? t.current.disk.percent : null,
      flagged: t.attention.some((a) => RESOURCE_ATTENTION.has(a)),
    }))
    .sort((t, a) => Math.max(a.cpu, a.mem) - Math.max(t.cpu, t.mem));
}
function truncateName(name, t = 10) {
  const a = String(name || "");
  if (a.length > t) {
    return `${a.slice(0, t - 1)}…`;
  }
  return a;
}
function niceAxisMax(n) {
  const t = n.reduce((acc, item) => Math.max(acc, item), 0);
  return Math.min(100, Math.max(20, Math.ceil((t * 1.25) / 10) * 10));
}
function resourceChartOption(n, t) {
  const a = t.color("--chart-text-secondary");
  const i = t.color("--text-color");
  const s = t.color("--chart-axis-line");
  const r = t.color("--chart-split-line");
  const borderColor = t.color("--card-bg");
  const p = t.color("--accent-color");
  const o = t.color("--error-color");
  const xAxis = n.length ? Math.round(n.reduce((acc, item) => acc + item.cpu, 0) / n.length) : 0;
  const yAxis = n.length ? Math.round(n.reduce((acc, item) => acc + item.mem, 0) / n.length) : 0;
  const N = niceAxisMax(n.map((c) => c.cpu));
  const b = niceAxisMax(n.map((c) => c.mem));
  const d = new Set(n.filter((c) => c.flagged || c.cpu >= 60 || c.mem >= 80).map((c) => c.id));
  const u = (name, nameGap, max) => ({
    name,
    nameLocation: "middle",
    nameGap,
    nameTextStyle: {
      color: a,
      fontSize: 11,
    },
    min: 0,
    max,
    splitNumber: 4,
    axisLine: {
      lineStyle: {
        color: s,
      },
    },
    axisTick: {
      show: false,
    },
    axisLabel: {
      color: a,
      fontSize: 11,
    },
    splitLine: {
      lineStyle: {
        color: r,
        type: "dashed",
      },
    },
  });
  return {
    backgroundColor: "transparent",
    animation: !t.reducedMotion,
    animationDuration: 300,
    grid: {
      left: 44,
      right: 32,
      top: 20,
      bottom: 38,
    },
    xAxis: u("CPU %", 24, N),
    yAxis: {
      ...u("内存 %", 30, b),
      axisLine: {
        show: false,
      },
    },
    series: [
      {
        name: "资源分布",
        type: "scatter",
        symbolSize: 11,
        itemStyle: {
          opacity: 0.88,
          borderColor,
          borderWidth: 1,
        },
        data: n.map((c) => ({
          id: c.id,
          name: c.name,
          value: [c.cpu, c.mem],
          itemStyle: {
            color: c.flagged ? o : p,
          },
        })),
        label: {
          show: true,
          position: "top",
          distance: 6,
          color: i,
          fontSize: 11,
          formatter: (c) => (c.data?.id && d.has(c.data.id) && c.data.name) || "",
        },
        labelLayout: {
          hideOverlap: true,
          moveOverlap: "shiftY",
        },
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: {
            color: a,
            type: "dotted",
            opacity: 0.6,
          },
          label: {
            color: a,
            fontSize: 11,
            position: "end",
            formatter: "平均",
          },
          data: [
            {
              xAxis,
            },
            {
              yAxis,
            },
          ],
        },
        markArea:
          N > 80 && b > 80
            ? {
                silent: true,
                itemStyle: {
                  color: o,
                  opacity: 0.06,
                },
                data: [
                  [
                    {
                      xAxis: 80,
                      yAxis: 80,
                    },
                    {
                      xAxis: 100,
                      yAxis: 100,
                    },
                  ],
                ],
              }
            : undefined,
      },
    ],
  };
}
function trafficChartOption({ rows }) {
  return (a) => {
    const i = a.color("--chart-text-secondary");
    const s = a.color("--chart-axis-line");
    const r = a.color("--chart-split-line");
    const m = a.color("--accent-color");
    return {
      option: {
        backgroundColor: "transparent",
        animation: !a.reducedMotion,
        animationDuration: 240,
        legend: {
          show: false,
        },
        grid: {
          top: 16,
          left: 8,
          right: 12,
          bottom: 8,
          containLabel: true,
        },
        xAxis: {
          type: "category",
          data: rows.map((p) => truncateName(p.name, a.mobile ? 6 : 10)),
          axisPointer: {
            show: true,
            type: "shadow",
            shadowStyle: {
              color: a.alpha(m, 0.08),
            },
          },
          axisLine: {
            lineStyle: {
              color: s,
            },
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: i,
            fontSize: 11,
            hideOverlap: true,
            interval: 0,
          },
        },
        yAxis: {
          type: "value",
          min: 0,
          splitNumber: 4,
          axisLine: {
            show: false,
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: i,
            fontSize: 11,
            formatter: (p) => formatBytes(p),
          },
          splitLine: {
            lineStyle: {
              color: r,
            },
          },
        },
        series: [
          {
            name: "今日流量",
            type: "bar",
            barMaxWidth: 26,
            data: rows.map((p) => p.bytes),
            itemStyle: {
              color: m,
              borderRadius: [4, 4, 0, 0],
            },
          },
        ],
      },
      tip: (p) => {
        const o = rows[p];
        if (o) {
          return createElement(a_1, {
            title: o.name,
            rows: [
              {
                name: "今日流量",
                value: formatBytes(o.bytes, o.unitBase),
                token: "--accent-color",
              },
              {
                name: "占比",
                value: `${o.share.toFixed(1)}%`,
                token: "--chart-line-2",
              },
            ],
          });
        }
        return null;
      },
    };
  };
}
function countryChartOption(n) {
  const t = n.slice(0, 10);
  return (a) => {
    const i = a.color("--chart-text-secondary");
    const s = a.color("--chart-axis-line");
    const r = a.color("--chart-split-line");
    const m = a.color("--accent-color");
    const p = a.color("--chart-line-2");
    return {
      option: {
        backgroundColor: "transparent",
        animation: !a.reducedMotion,
        animationDuration: 240,
        legend: {
          show: false,
        },
        grid: {
          top: 16,
          left: 8,
          right: 12,
          bottom: 8,
          containLabel: true,
        },
        xAxis: {
          type: "category",
          data: t.map((o) => {
            if (a.mobile) {
              return o.code;
            }
            return truncateName(o.name, 8);
          }),
          axisPointer: {
            show: true,
            type: "shadow",
            shadowStyle: {
              color: a.alpha(m, 0.08),
            },
          },
          axisLine: {
            lineStyle: {
              color: s,
            },
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: i,
            fontSize: 11,
            hideOverlap: true,
            interval: 0,
          },
        },
        yAxis: {
          type: "value",
          min: 0,
          minInterval: 1,
          axisLine: {
            show: false,
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: i,
            fontSize: 11,
            formatter: "{value} 台",
          },
          splitLine: {
            lineStyle: {
              color: r,
            },
          },
        },
        series: [
          {
            name: "节点数",
            type: "bar",
            barMaxWidth: 26,
            data: t.map((o) => o.count),
            itemStyle: {
              color: p,
              borderRadius: [4, 4, 0, 0],
            },
          },
        ],
      },
      tip: (o) => {
        const h = t[o];
        if (h) {
          return createElement(a_1, {
            title: h.code !== "—" ? `${h.name} (${h.code})` : h.name,
            rows: [
              {
                name: "节点数",
                value: `${h.count} 台`,
                token: "--chart-line-2",
              },
              {
                name: "占比",
                value: `${Math.round(h.share)}%`,
                token: "--accent-color",
              },
            ],
          });
        }
        return null;
      },
    };
  };
}
function ResourceScatter({ points }) {
  const ref = useRef(null);
  const a = useRef(points);
  a.current = points;
  const i = useRef(null);
  const [s, r] = useState(false);
  const [m, p] = useState(0);
  useEffect(() => {
    const t_current = ref.current;
    if (!t_current) {
      return;
    }
    let h = false;
    let w;
    const N = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => w?.()) : null;
    N?.observe(t_current);
    r(false);
    import("./scatter-renderer")
      .then((b) => {
        w = () => {
          if (!(h || document.hidden || i.current || !t_current.clientWidth || !t_current.clientHeight)) {
            i.current = b.mountScatter(t_current, a.current);
            N?.disconnect();
          }
        };
        w();
      })
      .catch(() => {
        if (!h) {
          r(true);
        }
      });
    return () => {
      h = true;
      N?.disconnect();
      i.current?.dispose();
      i.current = null;
    };
  }, [m]);
  useEffect(() => {
    i.current?.update(points);
  }, [points]);
  return (
    <div className="ana-chart-box" data-analytics-scatter="true" data-scatter-count={points.length}>
      <div
        ref={ref}
        className="stat-chart-canvas"
        role="img"
        aria-label="在线节点当前 CPU 与内存占用分布"
        data-tooltip-manual="true"
      />
      {s ? (
        <div className="stat-chart-state" role="status">
          图表组件加载失败{" "}
          <button type="button" className="text-link" onClick={() => p((o) => o + 1)}>
            重试
          </button>
        </div>
      ) : null}
    </div>
  );
}
const RESOURCE_TABS = [
  {
    value: "cpu",
    label: "CPU",
  },
  {
    value: "mem",
    label: "内存",
  },
  {
    value: "disk",
    label: "磁盘",
  },
];
const SUMMARY_CARDS = [
  {
    label: "在线节点",
    icon: "server",
  },
  {
    label: "需要关注",
    icon: "warning",
  },
  {
    label: "网络延迟",
    icon: "latency",
  },
  {
    label: "今日流量",
    icon: "traffic",
  },
];
const SUMMARY_ICONS = SUMMARY_CARDS.map((n) => n.icon);
const SKELETON_DOTS = [
  {
    left: "14%",
    top: "68%",
  },
  {
    left: "26%",
    top: "54%",
  },
  {
    left: "34%",
    top: "74%",
  },
  {
    left: "46%",
    top: "42%",
  },
  {
    left: "55%",
    top: "58%",
  },
  {
    left: "63%",
    top: "34%",
  },
  {
    left: "72%",
    top: "48%",
  },
  {
    left: "81%",
    top: "24%",
  },
  {
    left: "88%",
    top: "38%",
  },
];
const SKELETON_RANK_ROWS = [
  {
    num: "01",
    name: "68%",
    bar: "86%",
  },
  {
    num: "02",
    name: "54%",
    bar: "72%",
  },
  {
    num: "03",
    name: "76%",
    bar: "61%",
  },
  {
    num: "04",
    name: "60%",
    bar: "48%",
  },
  {
    num: "05",
    name: "48%",
    bar: "34%",
  },
];
const SKELETON_TRAFFIC_BARS = [84, 68, 56, 46, 36, 26];
const SKELETON_COUNTRY_BARS = [78, 62, 48, 38, 30, 22];
const SKELETON_BARS_DEFAULT = [
  {
    num: "01",
    name: "66%",
  },
  {
    num: "02",
    name: "54%",
  },
  {
    num: "03",
    name: "72%",
  },
  {
    num: "04",
    name: "48%",
  },
  {
    num: "05",
    name: "60%",
  },
  {
    num: "06",
    name: "44%",
  },
];
function barWidthStyle(n) {
  return {
    width: `${Math.max(3, Math.min(100, n))}%`,
  };
}
function BarsSkeleton({ bars, geo = false }) {
  return (
    <div className="flex flex-col gap-2.5 min-w-0" data-analytics-loading="true" aria-busy="true">
      <div className="ana-chart-box" aria-hidden="true">
        <div className="ana-chart-grid">
          <span className="ana-chart-gridline" />
          <span className="ana-chart-gridline" />
          <span className="ana-chart-gridline" />
          <span className="ana-chart-gridline" />
        </div>
        <div className="ana-bar-chart-bars">
          {bars.map((a, i) => (
            <span
              className="ds-skel-inline ana-bar-col-skel"
              style={{
                height: `${a}%`,
              }}
              key={i}
            />
          ))}
        </div>
      </div>
      <div className="ana-metric-list" aria-hidden="true">
        {SKELETON_BARS_DEFAULT.map((a) => (
          <div className={`ana-metric-row${geo ? " ana-metric-row--geo" : ""}`} key={a.num}>
            {geo ? (
              <span className="ds-skel-inline ana-geo-code-skel" />
            ) : (
              <span className="ana-metric-rank">{a.num}</span>
            )}
            <span
              className="ds-skel-inline ana-metric-name-skel"
              style={{
                width: a.name,
              }}
            />
            <span className="ds-skel-inline ana-metric-val-skel" />
            <span className="ds-skel-inline ana-metric-share-skel" />
          </div>
        ))}
      </div>
    </div>
  );
}
function SectionState({ loading, error, errorReason, hasSnapshot, skeleton, onRetry, children }) {
  if (loading && !hasSnapshot) {
    return <>{skeleton}</>;
  }
  if (error && !hasSnapshot) {
    return (
      <R
        error={error}
        fallbackTitle="节点数据读取失败"
        reason={errorReason}
        onRetry={onRetry}
        size="compact"
      />
    );
  }
  return <>{children}</>;
}
function AnalyticsPage(n) {
  const a = useMemo(() => readInitialPageData(), []);
  const [s, r] = useState("cpu");
  const [m, p] = useState(false);
  const [o, h] = useState(false);
  const w = useRef(!!a);
  const N = useQuery(
    async (l) => {
      if (!w.current) {
        w.current = true;
        const x = pendingPageData();
        const U = x ? await x.catch(() => null) : null;
        if (l.aborted) {
          throw new DOMException("The operation was aborted.", "AbortError");
        }
        if (U) {
          return U;
        }
      }
      return fetchSnapshot(l);
    },
    [],
    {
      initialData: a ?? undefined,
    },
  );
  const u = N.data ?? null;
  const error = N.error;
  const y = N.loading && !u;
  const z = N.loading && !!u;
  const R = useEmerge(y);
  const T = useRef(null);
  const indicator = useGlideIndicator({
    hostRef: T,
    activeSelector: 'button[aria-pressed="true"]',
    deps: [s],
  });
  const A = useMemo(() => {
    if (u) {
      return buildOverview(u);
    }
    return null;
  }, [u]);
  const J = useMemo(() => {
    if (u) {
      return topResourceNodes(u, s);
    }
    return [];
  }, [u, s]);
  const E = useMemo(() => {
    if (u) {
      return trafficRanking(u, 6);
    }
    return null;
  }, [u]);
  const g = useMemo(() => {
    if (u) {
      return trafficRanking(u, Math.max(u.nodes.length, 6));
    }
    return null;
  }, [u]);
  const C = useMemo(() => {
    if (u) {
      return countryDistribution(u);
    }
    return [];
  }, [u]);
  const points = useMemo(() => {
    if (u) {
      return resourcePoints(u);
    }
    return [];
  }, [u]);
  const v = useMemo(() => {
    if (E && E.rows.length > 0) {
      return trafficChartOption(E);
    }
    return null;
  }, [E]);
  const S = useMemo(() => {
    if (C.length > 0) {
      return countryChartOption(C);
    }
    return null;
  }, [C]);
  const M = useMemo(() => {
    if (points.length) {
      return Math.round(points.reduce((acc, point) => acc + point.cpu, 0) / points.length);
    }
    return null;
  }, [points]);
  const W = useMemo(() => {
    if (points.length) {
      return Math.round(points.reduce((acc, point) => acc + point.mem, 0) / points.length);
    }
    return null;
  }, [points]);
  const q = useMemo(() => {
    if (error) {
      return d_1(error, "读取节点数据", {
        read: true,
        method: "GET",
        object: "节点数据",
      });
    }
    return null;
  }, [error]);
  const note = z ? "updating" : error && u ? "failed" : null;
  const I = (u && formatMonthDayTime(u.generatedAt).split(" ")[1]) || "";
  const length = C.filter((l) => l.code !== "—").length;
  const k = () => void N.reload();
  const P = {
    loading: y,
    error,
    errorReason: q?.message,
    hasSnapshot: !!u,
    onRetry: k,
  };
  return (
    <div className="admin-entry-stack ana-page" data-admin-page-view="analytics">
      <PageHeader
        title="高级分析"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CB_1 note={note} subject="节点数据" failedText={r_1(error)} onRetry={k} />
            <Button size="sm" icon="refresh" loading={z} disabled={y || z} onClick={k}>
              刷新
            </Button>
          </div>
        }
      />
      {(
        <>
          <Card
            title="整体状况"
            icon="chart-line"
            actions={
              y ? (
                <span className="ds-skel-inline ana-meta-skel" aria-hidden="true" />
              ) : I ? (
                <span className={`ana-meta-text${R ? " ds-value-emerge" : ""}`}>
                  {"统计至 "}
                  {I}
                </span>
              ) : null
            }
          >
            <SectionState
              {...P}
              skeleton={
                <div className="flex flex-col gap-3.5" data-analytics-loading="true" aria-busy="true">
                  <div className="ana-verdict" data-level="loading">
                    <span className="ana-verdict-dot" aria-hidden="true" />
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="ds-skel-inline ana-verdict-title-skel" aria-hidden="true" />
                      <span className="ds-skel-inline ana-verdict-sub-skel" aria-hidden="true" />
                    </div>
                  </div>
                  <div className="admin-stat-grid">
                    {SUMMARY_CARDS.map((l) => (
                      <StatCard
                        surface="tile"
                        loading
                        reserveMeta
                        label={l.label}
                        icon={l.icon}
                        key={l.label}
                      />
                    ))}
                  </div>
                </div>
              }
            >
              {A ? (
                <div className={`flex flex-col gap-3.5${R ? " ds-value-emerge" : ""}`}>
                  <div className="ana-verdict" data-level={A.level}>
                    <span className="ana-verdict-dot" aria-hidden="true" />
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <strong className="ana-verdict-title">{A.verdict}</strong>
                      <span className="ana-verdict-sub">{A.sub}</span>
                    </div>
                  </div>
                  <div className="admin-stat-grid">
                    {A.kpis.map((l, x) => (
                      <StatCard
                        surface="tile"
                        reserveMeta
                        label={l.label}
                        icon={SUMMARY_ICONS[x]}
                        tone={l.tone}
                        value={
                          <span className="inline-flex items-baseline gap-1">
                            <span>{l.value}</span>
                            {l.unit ? <small className="ana-kpi-unit">{l.unit}</small> : null}
                          </span>
                        }
                        meta={
                          l.strongNote ? (
                            <span>
                              <em className="ana-kpi-alert">{l.strongNote}</em>
                              {" · "}
                              {l.sub}
                            </span>
                          ) : (
                            l.sub
                          )
                        }
                        key={l.label}
                      />
                    ))}
                  </div>
                  {A.attention.length > 0 ? (
                    <div className="ana-attention" data-analytics-attention="true">
                      {A.attention.map((l) => (
                        <div className="ana-attention-row" key={l.id}>
                          <a href={`/stats/${encodeURIComponent(l.id)}`} className="ana-node-link">
                            {l.name}
                          </a>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {l.reasons.map((x, U) => (
                              <Badge tone={x.level === "bad" ? "danger" : "warning"} key={`${x.text}-${U}`}>
                                {x.text}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      ))}
                      {A.moreAttention > 0 ? (
                        <p className="ana-note">
                          {"另有 "}
                          {A.moreAttention}
                          {" 台需要关注，可在"}{" "}
                          <a href="/admin/servers" className="text-link">
                            服务器管理
                          </a>{" "}
                          查看
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </SectionState>
          </Card>
          <div className="ana-split-grid">
            <Card
              title="资源分布"
              icon="chart-bar"
              actions={
                M !== null && W !== null ? (
                  <span className="ana-meta-text">
                    {"平均 CPU "}
                    {M}
                    {"% · 平均内存 "}
                    {W}% · 越靠右上负载越高
                  </span>
                ) : (
                  <span className="ana-meta-text">每个点代表一台在线节点，越靠右上负载越高</span>
                )
              }
            >
              <SectionState
                {...P}
                skeleton={
                  <div className="ana-chart-box" data-analytics-loading="true" aria-busy="true">
                    <div className="ana-chart-grid" aria-hidden="true">
                      <span className="ana-chart-gridline" />
                      <span className="ana-chart-gridline" />
                      <span className="ana-chart-gridline" />
                      <span className="ana-chart-gridline" />
                    </div>
                    <div className="ana-scatter-points" aria-hidden="true">
                      {SKELETON_DOTS.map((l, x) => (
                        <span
                          className="ds-skel-inline ana-scatter-dot-skel"
                          data-shape="pill"
                          style={{
                            left: l.left,
                            top: l.top,
                          }}
                          key={x}
                        />
                      ))}
                    </div>
                  </div>
                }
              >
                {points.length > 0 ? (
                  <div className={R ? "ds-value-emerge" : undefined}>
                    <ResourceScatter points={points} />
                  </div>
                ) : (
                  <S_3 kind="empty" size="compact" title="暂无在线节点资源数据" />
                )}
              </SectionState>
            </Card>
            <Card
              title="占用最高的节点"
              icon="cpu"
              actions={
                <fieldset
                  ref={T}
                  className="ds-segmented ds-glide-host"
                  data-size="sm"
                  data-glide-ready={indicator.ready ? "true" : undefined}
                  aria-label="排行指标"
                >
                  <GlideIndicator variant="segment" indicator={indicator} />
                  {RESOURCE_TABS.map((l) => (
                    <button
                      type="button"
                      data-metric={l.value}
                      aria-pressed={s === l.value}
                      onClick={() => r(l.value)}
                      key={l.value}
                    >
                      {l.label}
                    </button>
                  ))}
                </fieldset>
              }
            >
              <SectionState
                {...P}
                skeleton={
                  <div className="flex flex-col gap-2.5" data-analytics-loading="true" aria-busy="true">
                    {SKELETON_RANK_ROWS.map((l) => (
                      <div className="ana-rank-row" key={l.num}>
                        <span className="ana-rank-num">{l.num}</span>
                        <span
                          className="ds-skel-inline ana-rank-name-skel"
                          style={{
                            width: l.name,
                          }}
                          aria-hidden="true"
                        />
                        <div className="ana-bar" aria-hidden="true">
                          <span
                            className="ds-skel-inline ana-rank-bar-skel"
                            data-shape="pill"
                            style={{
                              width: l.bar,
                            }}
                          />
                        </div>
                        <span className="ds-skel-inline ana-rank-val-skel" aria-hidden="true" />
                      </div>
                    ))}
                  </div>
                }
              >
                {J.length === 0 ? (
                  <S_3 kind="empty" size="compact" title="暂无节点占用记录" />
                ) : (
                  <div className={`flex flex-col gap-2.5${R ? " ds-value-emerge" : ""}`} data-rank-metric={s}>
                    {J.map((l, x) => (
                      <div className="ana-rank-row" key={l.id}>
                        <span className="ana-rank-num">{String(x + 1).padStart(2, "0")}</span>
                        <a href={`/stats/${encodeURIComponent(l.id)}`} className="ana-rank-name">
                          <span className="truncate">{l.name}</span>
                          {l.detail && l.detail !== "/" ? (
                            <em className="ana-rank-mount" title={l.detail}>
                              {l.detail}
                            </em>
                          ) : null}
                        </a>
                        <div className="ana-bar">
                          <span
                            className="ana-bar-fill"
                            data-lv={l.level || undefined}
                            style={barWidthStyle(l.value)}
                          />
                        </div>
                        <span className="ana-rank-val">{l.value}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </SectionState>
            </Card>
          </div>
          <div className="ana-split-grid">
            <Card
              title="今日流量"
              icon="traffic"
              actions={
                y ? (
                  <span className="ds-skel-inline ana-meta-skel ana-meta-skel--sm" aria-hidden="true" />
                ) : E && E.rows.length > 0 ? (
                  <span className={`ana-meta-text${R ? " ds-value-emerge" : ""}`}>
                    {"合计 "}
                    {formatBytes(E.total)}
                  </span>
                ) : null
              }
            >
              <SectionState {...P} skeleton={<BarsSkeleton bars={SKELETON_TRAFFIC_BARS} />}>
                {v && E && g ? (
                  <div className={`flex flex-col gap-2.5 min-w-0${R ? " ds-value-emerge" : ""}`}>
                    <C_1 active build={v} className="ana-chart-box" label="节点今日流量分布" />
                    <div className="ana-metric-list" data-analytics-traffic-list="true">
                      {(m ? g.rows : g.rows.slice(0, 6)).map((l, x) => (
                        <div className="ana-metric-row" key={l.id}>
                          <span className="ana-metric-rank">{String(x + 1).padStart(2, "0")}</span>
                          <a
                            href={`/stats/${encodeURIComponent(l.id)}`}
                            className="ana-metric-name"
                            title={l.name}
                          >
                            {l.name}
                          </a>
                          <span className="ana-metric-value">{formatBytes(l.bytes, l.unitBase)}</span>
                          <span className="ana-metric-share">{l.share.toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                    {g.rows.length > 6 || E.missing > 0 ? (
                      <div className="ana-chart-foot">
                        <div className="flex flex-wrap gap-2">
                          {!m && E.rest ? (
                            <span className="ana-note">
                              {"其余 "}
                              {E.rest.count}
                              {" 台合计 "}
                              {formatBytes(E.rest.bytes)}（占 {E.rest.share.toFixed(1)}%）
                            </span>
                          ) : null}
                          {E.missing > 0 ? (
                            <span className="ana-note">
                              {E.missing}
                              {" 台无流量数据，未计入"}
                            </span>
                          ) : null}
                        </div>
                        {g.rows.length > 6 ? (
                          <Button size="sm" variant="ghost" onClick={() => p((l) => !l)}>
                            {m ? "收起明细" : `展开全部（${g.rows.length} 台）`}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <S_3 kind="empty" size="compact" title="暂无今日流量记录" />
                )}
              </SectionState>
            </Card>
            <Card
              title="节点分布"
              icon="world"
              actions={
                y ? (
                  <span className="ds-skel-inline ana-meta-skel ana-meta-skel--sm" aria-hidden="true" />
                ) : C.length > 0 ? (
                  <span className={`ana-meta-text${R ? " ds-value-emerge" : ""}`}>
                    {length}
                    {" 个国家和地区"}
                  </span>
                ) : null
              }
            >
              <SectionState {...P} skeleton={<BarsSkeleton bars={SKELETON_COUNTRY_BARS} geo />}>
                {S ? (
                  <div className={`flex flex-col gap-2.5 min-w-0${R ? " ds-value-emerge" : ""}`}>
                    <C_1 active build={S} className="ana-chart-box" label="节点地区分布" />
                    <div className="ana-metric-list" data-analytics-geo-list="true">
                      {(o ? C : C.slice(0, 8)).map((l) => (
                        <div className="ana-metric-row ana-metric-row--geo" key={`${l.code}-${l.name}`}>
                          <span className="ana-geo-code">{l.code}</span>
                          <span className="ana-metric-name" title={l.name}>
                            {l.name}
                          </span>
                          <span className="ana-metric-value">
                            {l.count}
                            {" 台"}
                          </span>
                          <span className="ana-metric-share">{l.share.toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                    {C.length > 8 ? (
                      <div className="ana-chart-foot">
                        <span className="ana-note">
                          {"共 "}
                          {C.length}
                          {" 个地区分组"}
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => h((l) => !l)}>
                          {o ? "收起明细" : `展开全部（${C.length} 项）`}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <S_3 kind="empty" size="compact" title="暂无节点地区分布" />
                )}
              </SectionState>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
function prefetch() {
  return fetchSnapshot().catch(() => null);
}
const AnalyticsModule = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      default: AnalyticsPage,
      prefetch,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export { resourceChartOption, AnalyticsModule };
