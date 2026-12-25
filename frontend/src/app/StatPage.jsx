import {
  useEffect,
  useSyncExternalStore,
  useState,
  useMemo,
  useRef,
  createContext,
  useContext,
  Fragment,
  useCallback,
  useLayoutEffect,
  Suspense,
  lazy,
} from "react";
import { createPortal } from "react-dom";
import { ErrorBoundary, Preferences, ThemeMenu } from "./runtime";
import { wsUrl, fetchJSON, isReadFailure, HttpError } from "./http";
import {
  setPlugins,
  useBootstrap,
  SkelPlotFill,
  SkelFill,
  TabSkeleton,
  navigate,
  NavMenu,
  NavItem,
  NavLink,
  fitCount,
  pendingPageData,
  fetchStatDetail,
  statSkeletonTab,
  PageSkeleton,
  usePageTitle,
  statTabs,
  saveStatTab,
  tabFromHash,
  pluginEnabled,
  SiteFooter,
  STREAMING_PLUGIN,
  readStatTab,
  usePageData,
} from "./app";
import {
  NodeMetrics,
  Temperature,
  formatCompactCount,
  MoneyFormat,
  computePlatformInfo,
  formatUptime,
} from "./shared-utils";
import { usePopoverPosition, tooltip, toast } from "./ui-core";
import { NotFound } from "./NotFound";
import { StateNote, StateView, StateLines } from "./State";
import {
  parseTime,
  mergePoints,
  appendPoint,
  nonNegNumber,
  percentOrNull,
  statHistoryPoints,
  bytesUnit,
  percentAxis,
  seriesPoints,
  toMbps,
  usageHistoryPoints,
  speedAxisFloor,
  niceAxis,
  timeTicks,
  timeAxisLabel,
  trafficHistory,
  speedMbps,
} from "./chart-scale";
import {
  chartGridPad,
  baseChartOption,
  ChartTooltip,
  lineSeriesStyle,
  gapBridgeSeries,
  LazyChart,
} from "./chart-base";
import { Icon } from "./Icon";
import { createStatsSocket } from "./stats-socket";
import { freezeScroll, nextScroll } from "./time-scroll";
import {
  trafficPrecisionTone,
  splitBytes,
  detailTrafficNotes,
  formatBytesFixed,
} from "./format";
import {
  nodeSpecs,
  normalizeRegion,
  regionShortName,
  regionName,
} from "./node-view";
import {
  detailTrafficUsage,
  protocolBadge,
  osIconKey,
  isNodeOnline,
  nodeRegion,
  countryCode as isoCountryCode,
  sensorSummary,
  loadSummary,
  TrafficBase,
} from "./node-numbers";
import { BusinessTime } from "./business-time";
import { loadView } from "./load-state";
import { osIconUrl, flagUrl } from "./flag-assets";
import { initFilters, filterActions } from "./filters";
import {
  orderGroups,
  groupsFromNodes,
  matchesFilters,
  nodeGroupIds,
  nodeTags,
  sortNodes,
  hasActiveFilters,
} from "./catalog";
import "./traffic-libs";
import "./shared-libs";
// 面板自己回的报错都带 errorCode。反向代理、防护页给的 403，面板重启那一会儿的 404，都没有，不能当成「没有权限」「不存在」
const saidByPanel = (error) => typeof error?.payload?.errorCode === "string";
function formatSpeed(t, speedUnit) {
  const s = Number.isFinite(t) ? Math.max(0, t) : 0;
  const a = speedUnit === "bytes" ? 1024 : 1000;
  const i =
    speedUnit === "bytes"
      ? ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"]
      : ["bps", "Kbps", "Mbps", "Gbps", "Tbps"];
  let r = speedUnit === "bytes" ? s : s * 8;
  let o = 0;
  while (r >= a && o < i.length - 1) {
    r /= a;
    o++;
  }
  return {
    value: String(Number(r.toFixed(2))),
    unit: i[o],
  };
}
function maskName(t, n) {
  if (n || !t) {
    return t;
  }
  if (t.length <= 2) {
    return "***";
  }
  return `${t.slice(0, 2)}***`;
}
const VIRTUAL_IFACE_PREFIXES = [
  "lo",
  "docker",
  "veth",
  "cni",
  "flannel",
  "br-",
  "virbr",
  "tun",
  "tap",
  "wg",
  "tailscale",
  "zt",
  "dummy",
  "ovs",
];
function isVirtualIface(t) {
  const n = String(t || "")
    .trim()
    .toLowerCase();
  return !!n && VIRTUAL_IFACE_PREFIXES.some((s) => n.startsWith(s));
}
function trafficSourceLabel(t, isAdmin) {
  const s = String(t?.source || "").trim();
  const selected = String(t?.selected || "")
    .split(/[\s,]+/)
    .filter(Boolean);
  const i = selected.map((r) => maskName(r, isAdmin)).join(" + ");
  if (s === "manual" && i) {
    return {
      label: `手动: ${i}`,
      level: t?.configuredUnresolved ? "warning" : "success",
      selected,
    };
  }
  if (s === "auto-fallback" && i) {
    return {
      label: `自动: ${i}`,
      level: "warning",
      selected,
    };
  }
  if (i) {
    return {
      label: `自动: ${i}`,
      level: "success",
      selected,
    };
  }
  return {
    label: "全网卡兜底",
    level: "warning",
    selected: [],
  };
}
function mergeNode(node, n) {
  const s = {
    ...node,
    ...n,
  };
  s.aff = node.aff;
  if (n.data !== undefined) {
    s.data = {
      ...(node.data ?? {}),
      ...(n.data ?? {}),
    };
    if (node.data?.billing?.purchasePremium && n.data?.billing) {
      s.data.billing = {
        purchasePremium: node.data.billing.purchasePremium,
        ...n.data.billing,
      };
    }
  }
  const a = node.stat && typeof node.stat === "object" ? node.stat : null;
  const i = n.stat && typeof n.stat === "object" ? n.stat : null;
  if (a && i) {
    s.stat = {
      ...i,
      net: {
        ...(a.net ?? {}),
        ...(i.net ?? {}),
      },
      disksContainerLike: i.disksContainerLike ?? a.disksContainerLike,
    };
  }
  return s;
}
function usageLevel(t) {
  if (t >= 90) {
    return "critical";
  }
  if (t >= 80) {
    return "warn";
  }
  return "ok";
}
function billingCycle(t, n) {
  const s = t.data?.traffic ?? {};
  const a = t.data?.billing ?? {};
  const i = Number(t.expire_time) || 0;
  if (s.cycleSource === "billing") {
    const o = typeof a.cycle === "string" ? a.cycle : "";
    if (!o || o === "monthly") {
      return false;
    }
    if (o === "one_time") {
      return true;
    }
    return i > 0;
  }
  const r = typeof s.cycle === "string" ? s.cycle : "";
  if (!r || r === "monthly") {
    return false;
  }
  if (r === "one_time") {
    return true;
  }
  return (Number(s.anchorTime) || 0) > 0;
}
function trafficView({ data }, n) {
  if (!data) {
    return {
      view: n,
      summary: null,
    };
  }
  const a = !!data.period && data.period.period_type !== "monthly";
  const i = n === "period" && a ? "period" : "monthly";
  return {
    view: i,
    summary: data[i] ?? null,
  };
}
function precisionTone(summary) {
  if (summary) {
    return trafficPrecisionTone(summary);
  }
  return null;
}
function progressClass(ratio, unlimited) {
  if (unlimited) {
    return "progress-normal";
  }
  if (ratio >= 90) {
    return "progress-critical";
  }
  if (ratio >= 80) {
    return "progress-warning";
  }
  if (ratio >= 50) {
    return "progress-info";
  }
  return "progress-normal";
}
function trafficUsage(summary) {
  const n = detailTrafficUsage(summary);
  return {
    ...n,
    progressClass: progressClass(n.ratio, n.unlimited),
  };
}
function trafficMode(t, n, s) {
  const a = billingCycle(t, s);
  if (n === "period" && a) {
    return "period";
  }
  if (n === "monthly") {
    return "monthly";
  }
  if (a) {
    return "period";
  }
  return "monthly";
}
function cycleSeconds(t, n) {
  const s = String(t.cycle || "monthly");
  const a = (i) =>
    Math.max(1, n - Math.floor(BusinessTime.addMonths(n * 1000, -i) / 1000));
  if (s === "custom" && t.periodDays) {
    return (
      ((Number(t.periodDays) || 0) > 0 ? Number(t.periodDays) : 30) * 86400
    );
  }
  if (s === "quarterly") {
    return a(3);
  }
  if (s === "semiannual") {
    return a(6);
  }
  if (s === "yearly") {
    return a(12);
  }
  if (s === "two_yearly") {
    return a(24);
  }
  if (s === "three_yearly") {
    return a(36);
  }
  if (s === "monthly") {
    return a(1);
  }
  if (s === "one_time") {
    const i = Number(t.startTime) || 0; // 一次性付款按开始日到到期日算，没填开始日的算不出来
    return i > 0 && n > i ? n - i : 0;
  }
  return 30 * 86400;
}
function remaining(t, n) {
  return Math.max(0, t - n);
}
function pricePerSecond(t, expireTime, s) {
  return (Number(t.price) * s) / Math.max(1, cycleSeconds(t, expireTime));
}
function remainingValue(t, expireTime, s) {
  return t * remaining(expireTime, s);
}
function createNodeStream(sid, node, pushIntervalMs) {
  let a = {
    node,
    timestamp: 0,
    pushIntervalMs,
    live: false,
  };
  const set = new Set();
  const set_1 = new Set();
  const o = () => set.forEach((d) => d(a));
  const l = (d) => {
    a = {
      ...a,
      ...d,
    };
    o();
  };
  const onFrame = (d) => {
    const f = d.data?.[sid];
    if (!f) {
      return;
    }
    const u = Number(d.timestamp) || 0;
    if (u && a.timestamp && u < a.timestamp) {
      return;
    }
    const p = Number(d.pushIntervalMs);
    const pushIntervalMs_1 =
      Number.isFinite(p) && p >= 1000 ? p : a.pushIntervalMs;
    const h = parseTime(
      f.sampleUpdatedAt !== undefined ? f.sampleUpdatedAt : d.timestamp,
    );
    const y = performance.now();
    const clock =
      f.stat && !NodeMetrics.isOffline(f.stat) && h !== null
        ? nextScroll(
            a.clock,
            h,
            Math.max(
              f.pushIntervalMs || pushIntervalMs_1,
              f.sampleIntervalMs || 0,
            ),
            y,
          )
        : freezeScroll(a.clock, y);
    l({
      node: mergeNode(a.node, f),
      timestamp: u || a.timestamp,
      pushIntervalMs: pushIntervalMs_1,
      clock,
    });
    set_1.forEach((N) => N(d, f));
  };
  const m = createStatsSocket({
    fetchJSON: fetchJSON,
    wsUrl,
    hiddenPauseMs: 0,
    wsPath: `/ws/stats/${encodeURIComponent(sid)}`,
    fallbackUrl: `/stats/${encodeURIComponent(sid)}/latest`,
    onFrame,
    onLive: (live) =>
      l({
        live,
        clock: live ? a.clock : freezeScroll(a.clock, performance.now()),
      }),
    onState: (d) => {
      if (d === "offline" && a.clock?.period) {
        l({
          clock: freezeScroll(a.clock, performance.now()),
        });
      }
    },
    onEvent: (d) => {
      if (d.type === "plugins_change") {
        setPlugins(d.data);
      }
    },
  });
  return {
    getState: () => a,
    subscribe(d) {
      set.add(d);
      return () => {
        set.delete(d);
      };
    },
    subscribeFrames(d) {
      set_1.add(d);
      return () => {
        set_1.delete(d);
      };
    },
    start: m.start,
    stop: m.stop,
  };
}
function useStream(t) {
  return useSyncExternalStore(t.subscribe, t.getState);
}
function useStreamLifecycle(t) {
  useEffect(() => {
    t.start();
    return () => t.stop();
  }, [t]);
}
function createPoller(t, n) {
  let s = null;
  let a = null;
  let i;
  let r = 5000;
  function o(c = false) {
    if (a) {
      return a;
    }
    clearTimeout(i);
    const abortController = new AbortController();
    s = abortController;
    i = setTimeout(() => abortController.abort(), 8000);
    if (!c) {
      n.loading();
    }
    a = (async () => {
      let n_intervalMs = n.intervalMs;
      let f = false;
      try {
        const u = await fetchJSON(t, {
          signal: abortController.signal,
          cache: "no-store",
        });
        if (s !== abortController) {
          return;
        }
        const p = n.parse(u);
        r = 5000;
        n.ready(p);
      } catch (error) {
        if (s !== abortController) {
          return;
        }
        n.failed();
        const p =
          error &&
          typeof error === "object" &&
          "kind" in error &&
          error.kind === "network";
        if (
          abortController.signal.aborted ||
          p ||
          isReadFailure(error) ||
          (error instanceof HttpError && !saidByPanel(error))
        ) {
          f = true;
          n_intervalMs = r + Math.random() * 1000;
          r = Math.min(r * 2, 60000);
        }
      } finally {
        if (s === abortController) {
          clearTimeout(i);
          a = null;
          if (n_intervalMs !== undefined) {
            i = setTimeout(() => void o(f), n_intervalMs);
          }
        }
      }
    })();
    return a;
  }
  function l() {
    clearTimeout(i);
    const c = s;
    s = null;
    a = null;
    r = 5000;
    c?.abort();
  }
  return {
    refresh: () => o(),
    stop: l,
  };
}
// every 毫秒后自动再取一次；不传就只取一次
function useFetch(url, n, s, every) {
  const [a, i] = useState({
    url,
    data: null,
    status: "loading",
  });
  const [r, o] = useState(0);
  const l = useRef(s);
  l.current = s;
  useEffect(() => {
    if (!n) {
      return;
    }
    const c = (d) =>
      i((f) => ({
        url,
        data: f.url === url ? f.data : null,
        status: d,
      }));
    let u = false;
    const m = createPoller(url, {
      parse: (d) => l.current(d),
      loading: () => {
        if (!u) {
          c("loading");
        }
      },
      ready: (d) => {
        u = true;
        i({
          url,
          data: d,
          status: "ready",
        });
      },
      failed: () => c("error"),
      intervalMs: every,
    });
    m.refresh();
    return m.stop;
  }, [url, n, r, every]);
  return {
    data: a.url === url ? a.data : null,
    status: a.url === url ? a.status : "loading",
    retry: () => o((c) => c + 1),
  };
}
const LONG_RANGES = ["7d", "30d", "60d"];
// 10 分钟图有实时推送，其余的定时重取
const HISTORY_REFRESH_MS = {
  "1h": 60000,
  "24h": 300000,
  "7d": 600000,
  "30d": 600000,
  "60d": 600000,
};
const CHART_FIELDS = {
  load: ["cpu", "mem", "swap"],
  bandwidth: ["ibw", "obw"],
};
function parseRows(data, n) {
  return (Array.isArray(data.timestamps) ? data.timestamps : []).flatMap(
    (a, i) => {
      const r = parseTime(a);
      if (r === null) {
        return [];
      }
      const o = {
        cpu: null,
        mem: null,
        swap: null,
        ibw: null,
        obw: null,
      };
      for (const l of n) {
        const c = data[`${l}_max`]?.[i];
        o[l] = l === "ibw" || l === "obw" ? nonNegNumber(c) : percentOrNull(c);
      }
      return [
        {
          time: r,
          values: o,
        },
      ];
    },
  );
}
function useMetricHistory(t, n, s, a, i, windowMs) {
  const o = s === "10min";
  const l = LONG_RANGES.includes(s);
  const c = l
    ? [...CHART_FIELDS[n], ...CHART_FIELDS[n].map((N) => `${N}_max`)]
    : n === "load"
      ? CHART_FIELDS.load
      : null;
  const m = `/api/stats/${encodeURIComponent(t)}/bandwidth/history?range=${s}${c ? `&fields=${c.join(",")}` : ""}`;
  const d = useFetch(
    m,
    a,
    (N) => {
      const w = N;
      if (w?.status !== "success" || !Array.isArray(w.data?.timestamps)) {
        throw new Error("历史不可用");
      }
      return {
        rows: statHistoryPoints(w.data),
        peaks: l ? parseRows(w.data, CHART_FIELDS[n]) : null,
      };
    },
    HISTORY_REFRESH_MS[s],
  );
  const [f, u] = useState([]);
  const [expectedInterval, v] = useState(15000);
  const h = d.data?.rows ?? null;
  const y = useMemo(() => {
    if (o) {
      return mergePoints(h ?? [], f, windowMs);
    }
    return h ?? [];
  }, [o, h, f, windowMs]);
  const g = useRef({
    rows: y,
    status: d.status,
    retry: d.retry,
  });
  g.current = {
    rows: y,
    status: d.status,
    retry: d.retry,
  };
  useEffect(() => {
    if (!a || !o) {
      return;
    }
    let N = g.current.rows.at(-1)?.time ?? 0;
    return i.subscribeFrames((w, b) => {
      if (document.hidden || !b.stat || NodeMetrics.isOffline(b.stat)) {
        return;
      }
      const b_stat = b.stat;
      const _ = parseTime(
        b.sampleUpdatedAt !== undefined ? b.sampleUpdatedAt : w.timestamp,
      );
      const x = Math.max(N, g.current.rows.at(-1)?.time ?? 0);
      if (_ === null || _ < x) {
        return;
      }
      const k =
        b.pushIntervalMs || w.pushIntervalMs || i.getState().pushIntervalMs;
      const I = b.sampleIntervalMs || 0;
      v(Math.max(15000, k, I));
      const P = x > 0 && _ - x > Math.max(15000, k * 6, I * 6);
      N = _;
      u((E) =>
        appendPoint(
          E,
          {
            time: _,
            values: {
              cpu: percentOrNull(NodeMetrics.cpuPercent(b_stat.cpu)),
              mem: percentOrNull(
                NodeMetrics.capacityPercent(b_stat.mem?.virtual),
              ),
              swap: percentOrNull(
                NodeMetrics.capacityPercent(b_stat.mem?.swap),
              ),
              ibw: nonNegNumber(b_stat.net?.delta?.in),
              obw: nonNegNumber(b_stat.net?.delta?.out),
            },
          },
          windowMs,
        ),
      );
      if (P && g.current.status !== "loading") {
        g.current.retry();
      }
    });
  }, [i, a, o, windowMs]);
  return {
    ...d,
    data: h,
    rows: y,
    peaks: d.data?.peaks ?? null,
    expectedInterval,
  };
}
const EXTRA_FIELDS = [
  "load1",
  "load5",
  "load15",
  "disk_r",
  "disk_w",
  "tcp",
  "tcp_est",
  "temp",
];
const nonNegative = (t) => {
  if (typeof t === "number" && Number.isFinite(t) && t >= 0) {
    return t;
  }
  return null;
};
const emptyExtras = () =>
  Object.fromEntries(EXTRA_FIELDS.map((t) => [t, null]));
function parseExtraRows(data, n = "") {
  return (Array.isArray(data.timestamps) ? data.timestamps : []).flatMap(
    (a, i) => {
      const r = parseTime(a);
      if (r === null) {
        return [];
      }
      const o = emptyExtras();
      for (const l of EXTRA_FIELDS) {
        o[l] = nonNegative(data[`${l}${n}`]?.[i]);
      }
      return [
        {
          time: r,
          values: o,
        },
      ];
    },
  );
}
function liveExtras(t) {
  const n = Temperature.loadAverages(t?.diagnostics?.load_status);
  const s = Temperature.primaryTemperatureValue(
    t?.diagnostics?.temperature_sensors,
  );
  const a = t?.diskio?.delta;
  const i = t?.net?.connections;
  return {
    load1: n ? n[0] : null,
    load5: n ? n[1] : null,
    load15: n ? n[2] : null,
    disk_r: nonNegative(a?.read_bytes_per_sec),
    disk_w: nonNegative(a?.write_bytes_per_sec),
    tcp: nonNegative(i?.tcp_total),
    tcp_est: nonNegative(i?.tcp_established),
    temp: s ? s.t : null,
  };
}
function mergeRows(t, n, s) {
  const map = new Map();
  for (const o of [...t, ...n]) {
    map.set(o.time, o);
  }
  const i = [...map.values()].sort((o, l) => o.time - l.time);
  const r = (i.at(-1)?.time ?? 0) - s;
  return i.filter((o) => o.time >= r);
}
function useExtraHistory(t, n, active, a, windowMs) {
  const r = n === "10min";
  const o = LONG_RANGES.includes(n);
  const l = o
    ? [...EXTRA_FIELDS, ...EXTRA_FIELDS.map((v) => `${v}_max`)]
    : EXTRA_FIELDS;
  const c = useFetch(
    `/api/stats/${encodeURIComponent(t)}/bandwidth/history?range=${n}&fields=${l.join(",")}`,
    active,
    (v) => {
      const h = v;
      if (h?.status !== "success" || !Array.isArray(h.data?.timestamps)) {
        throw new Error("历史不可用");
      }
      return {
        rows: parseExtraRows(h.data),
        peaks: o ? parseExtraRows(h.data, "_max") : null,
      };
    },
    HISTORY_REFRESH_MS[n],
  );
  const [m, d] = useState([]);
  const f = c.data?.rows ?? null;
  const u = useMemo(() => {
    if (r) {
      return mergeRows(f ?? [], m, windowMs);
    }
    return f ?? [];
  }, [r, f, m, windowMs]);
  const p = useRef(0);
  useEffect(() => {
    if (!(!active || !r)) {
      return a.subscribeFrames((v, h) => {
        if (document.hidden || !h.stat || NodeMetrics.isOffline(h.stat)) {
          return;
        }
        const y = parseTime(
          h.sampleUpdatedAt !== undefined ? h.sampleUpdatedAt : v.timestamp,
        );
        if (y === null || y <= p.current) {
          return;
        }
        p.current = y;
        const g = {
          time: y,
          values: liveExtras(h.stat),
        };
        d((N) => mergeRows(N, [g], windowMs));
      });
    }
  }, [a, active, r, windowMs]);
  return {
    ...c,
    data: f,
    rows: u,
    peaks: c.data?.peaks ?? null,
  };
}
const NO_EVENTS = Object.freeze({
  offline: [],
  reboots: [],
  alerts: [],
});
const isNumber = (t) => typeof t === "number" && Number.isFinite(t);
function parseChartEvents(t) {
  const n = t;
  if (n?.status !== "success" || !n.data) {
    throw new Error("图表标注不可用");
  }
  const n_data = n.data;
  const a = (i) => {
    if (Array.isArray(i)) {
      return i;
    }
    return [];
  };
  return {
    offline: a(n_data.offline)
      .filter((i) => isNumber(i.from) && isNumber(i.to) && i.to >= i.from)
      .map((i) => ({
        from: i.from,
        to: i.to,
        ongoing: i.ongoing === true,
        brief: i.brief === true,
      })),
    reboots: (Array.isArray(n_data.reboots) ? n_data.reboots : []).filter(
      isNumber,
    ),
    alerts: a(n_data.alerts)
      .filter((i) => isNumber(i.at))
      .map((i) => ({
        at: i.at,
        level: i.level === "critical" ? "critical" : "warning",
        text: String(i.text ?? ""),
        metric: typeof i.metric === "string" && i.metric ? i.metric : null,
        value: isNumber(i.value) ? i.value : null,
        threshold: isNumber(i.threshold) ? i.threshold : null,
        unit: typeof i.unit === "string" ? i.unit : "",
        until: isNumber(i.until) ? i.until : null,
      })),
  };
}
function useChartEvents(t, n, active, a) {
  const i = useFetch(
    `/api/stats/${encodeURIComponent(t)}/chart-events?range=${n}`,
    active,
    parseChartEvents,
    HISTORY_REFRESH_MS[n],
  );
  const r = useRef(a);
  const o = useRef(i.retry);
  o.current = i.retry;
  useEffect(() => {
    if (r.current !== a) {
      r.current = a;
      o.current();
    }
  }, [a]);
  return i.data ?? NO_EVENTS;
}
function formatOfflineDuration(t) {
  const n = Math.round(t / 60000);
  if (n < 1) {
    return `${Math.max(1, Math.round(t / 1000))}秒`;
  }
  const s = Math.floor(n / 1440);
  const a = Math.floor((n % 1440) / 60);
  const i = n % 60;
  if (s) {
    return `${s}天${a ? `${a}小时` : ""}`;
  }
  if (a) {
    return `${a}小时${i ? `${i}分` : ""}`;
  }
  return `${i}分钟`;
}
const offlineLabel = (t) => {
  if (t.ongoing) {
    return "离线中";
  }
  return `离线 ${formatOfflineDuration(t.to - t.from)}`;
};
const BRIEF_OFFLINE_MS = 2 * 3600000;
function dropBriefOffline(t, n) {
  if (
    (n.min !== undefined && n.max !== undefined ? n.max - n.min : Infinity) <=
      BRIEF_OFFLINE_MS ||
    !t.offline.some((a) => a.brief)
  ) {
    return t;
  }
  return {
    ...t,
    offline: t.offline.filter((a) => !a.brief),
  };
}
const RANGE_MS = {
  "1h": 3600000,
  "24h": 86400000,
  "7d": 7 * 86400000,
  "30d": 30 * 86400000,
  "60d": 60 * 86400000,
};
function labelWidth(labelText) {
  let n = 12;
  for (const s of labelText) {
    n += s.charCodeAt(0) > 127 ? 11 : 6.5;
  }
  return Math.ceil(n);
}
function layoutOffline(offline, n, s) {
  if (n.min === undefined || n.max === undefined || n.max <= n.min) {
    return {
      items: offline.map((g) => ({
        span: g,
        drawFrom: g.from,
        drawTo: g.to,
        labelText: offlineLabel(g),
        align: "center",
        row: g.brief ? -1 : 0,
      })),
      hitBoxes: [],
    };
  }
  const { min, max } = n;
  const r = Math.max(1, max - min);
  const o = s.mobile ? 42 : 48;
  const l = Math.max(o + 60, s.width - chartGridPad(s));
  const c = l - o;
  const m = (g) => o + ((g - min) / r) * c;
  const d = (g) => min + ((g - o) / c) * r;
  const f = offline
    .filter((g) => g.to >= min && g.from <= max)
    .map((g) => {
      const N = Math.max(min, g.from);
      const w = Math.min(max, g.to);
      let b = m(N);
      let $ = m(w);
      if ($ - b < 3) {
        const O = (b + $) / 2;
        b = Math.max(o, O - 1.5);
        $ = Math.min(l, O + 1.5);
      }
      const labelText = offlineLabel(g);
      const x = labelWidth(labelText);
      const k = (b + $) / 2;
      const I = (k - o) / Math.max(1, c);
      const align = I < 0.12 ? "left" : I > 0.88 ? "right" : "center";
      const boxLeft =
        align === "left" ? k : align === "right" ? k - x : k - x / 2;
      const boxRight = boxLeft + x;
      return {
        span: g,
        drawFrom: Math.round(d(b)),
        drawTo: Math.round(d($)),
        labelText,
        align,
        boxLeft,
        boxRight,
        priority: g.ongoing ? Infinity : g.to - g.from,
        row: -1,
      };
    });
  const u = c >= 340 ? 2 : 1;
  const p = [[], []];
  const v = [...f].sort(
    (g, N) => N.priority - g.priority || g.span.from - N.span.from,
  );
  for (const g of v) {
    if (!(g.boxRight - g.boxLeft > c - 8)) {
      for (let N = 0; N < u; N++) {
        if (
          !p[N].some(
            ($) => !(g.boxRight + 6 < $.left || g.boxLeft - 6 > $.right),
          )
        ) {
          g.row = N;
          p[N].push({
            left: g.boxLeft,
            right: g.boxRight,
          });
          break;
        }
      }
    }
  }
  const h = s.mobile ? 40 : 36;
  const hitBoxes = f
    .filter((g) => g.row >= 0)
    .map((g) => {
      const N = h + (g.row === 0 ? 4 : 22);
      const at_1 = (g.drawFrom + g.drawTo) / 2;
      return {
        at: at_1,
        leftOffset: g.boxLeft - m(at_1) - 2,
        rightOffset: g.boxRight - m(at_1) + 2,
        top: N - 2,
        bottom: N + 20,
        span: g.span,
      };
    });
  return {
    items: f.map(({ span, drawFrom, drawTo, labelText, align, row }) => ({
      span,
      drawFrom,
      drawTo,
      labelText,
      align,
      row,
    })),
    hitBoxes,
  };
}
function drawEvents(t, n, s = {}, a) {
  const i = a ?? layoutOffline(t.offline, s, n);
  const color = n.color("--chart-text-secondary");
  const o = n.color("--chart-axis-pointer");
  const l = n.color("--card-bg-color");
  const c = n.color("--chart-line-9");
  return {
    id: "chart-events",
    name: "chart-events",
    type: "line",
    data: [
      ...(s.min !== undefined ? [s.min] : []),
      ...(s.max !== undefined ? [s.max] : []),
      ...t.offline.flatMap((f) => [f.from, f.to]),
      ...t.reboots,
      ...t.alerts.map((f) => f.at),
    ].map((f) => [f, null]),
    silent: true,
    animation: false,
    showSymbol: false,
    symbol: "none",
    lineStyle: {
      opacity: 0,
    },
    markArea: {
      silent: true,
      data: i.items.map((f) => [
        {
          xAxis: f.drawFrom,
          name: f.row >= 0 ? f.labelText : "",
          itemStyle: {
            color: n.alpha(o, n.dark ? 0.2 : 0.14),
            borderColor: n.alpha(o, n.dark ? 0.42 : 0.34),
            borderWidth: 1,
            borderType: "dashed",
          },
          label: {
            show: f.row >= 0,
            position: "insideTop",
            distance: f.row === 1 ? 22 : 4,
            align: f.align,
            color,
            backgroundColor: n.alpha(l, n.dark ? 0.88 : 0.94),
            borderColor: n.alpha(o, 0.32),
            borderWidth: 1,
            borderRadius: 4,
            padding: [2, 5],
            fontSize: 11,
            fontWeight: 500,
          },
        },
        {
          xAxis: f.drawTo,
        },
      ]),
    },
    markLine: {
      silent: true,
      label: {
        show: false,
      },
      animation: false,
      lineStyle: {
        type: "dashed",
        width: 1,
      },
      data: [
        ...t.reboots.map((f) => ({
          xAxis: f,
          symbol: ["circle", "none"],
          symbolSize: [9, 9],
          lineStyle: {
            color: n.alpha(c, n.dark ? 0.65 : 0.55),
          },
          itemStyle: {
            color: c,
          },
        })),
        ...t.alerts.map((f) => {
          const u = n.color(
            f.level === "critical" ? "--error-color" : "--warning-color",
          );
          return {
            xAxis: f.at,
            symbol: ["diamond", "none"],
            symbolSize: [11, 11],
            lineStyle: {
              color: n.alpha(u, n.dark ? 0.68 : 0.58),
            },
            itemStyle: {
              color: u,
            },
          };
        }),
      ],
    },
  };
}
function eventAt(t, n, s, a) {
  if (a) {
    const i = a.offsetY >= a.height - 44;
    let r = null;
    let o = Infinity;
    for (const m of t.alerts) {
      const d = a.timeToPx(m.at);
      if (!Number.isFinite(d)) {
        continue;
      }
      const f = Math.abs(d - a.offsetX);
      if (f <= (i ? 13 : 5) && f < o) {
        o = f;
        r = m;
      }
    }
    if (r) {
      return {
        type: "alert",
        key: `alert-${r.at}`,
        focusTime: r.at,
        alert: r,
      };
    }
    let l = null;
    let c = Infinity;
    for (const m of t.reboots) {
      const d = a.timeToPx(m);
      if (!Number.isFinite(d)) {
        continue;
      }
      const f = Math.abs(d - a.offsetX);
      if (f <= (i ? 12 : 5) && f < c) {
        c = f;
        l = m;
      }
    }
    if (l !== null) {
      return {
        type: "reboot",
        key: `reboot-${l}`,
        focusTime: l,
        at: l,
      };
    }
    for (const m of n) {
      if (a.offsetY < m.top || a.offsetY > m.bottom) {
        continue;
      }
      const d = a.offsetX - a.timeToPx(m.at);
      if (d >= m.leftOffset && d <= m.rightOffset) {
        const f = Math.round((m.span.from + m.span.to) / 2);
        return {
          type: "offline",
          key: `offline-${m.span.from}`,
          focusTime: f,
          span: m.span,
        };
      }
    }
  }
  if (s !== undefined && Number.isFinite(s)) {
    for (const i of t.offline) {
      if (s >= i.from && s <= i.to) {
        return {
          type: "offline",
          key: `offline-${i.from}`,
          focusTime: s,
          span: i,
        };
      }
      if (a) {
        const r = a.timeToPx(i.from);
        const o = a.timeToPx(i.to);
        if (
          Number.isFinite(r) &&
          Number.isFinite(o) &&
          a.offsetX >= Math.min(r, o) - 4 &&
          a.offsetX <= Math.max(r, o) + 4
        ) {
          const l = Math.round((i.from + i.to) / 2);
          return {
            type: "offline",
            key: `offline-${i.from}`,
            focusTime: l,
            span: i,
          };
        }
      }
    }
  }
  return null;
}
function eventTooltip(t, hitBoxes, s, a) {
  const i = eventAt(t, hitBoxes, s, a);
  if (
    i &&
    (i.type === "alert" ||
      i.type === "reboot" ||
      s === undefined ||
      s < i.span.from ||
      s > i.span.to)
  ) {
    return i.focusTime;
  }
  return null;
}
function eventsNear(t, n, s) {
  if (n === undefined || !Number.isFinite(n)) {
    return [];
  }
  const a = (i) => Math.abs(i - n) <= s;
  return [
    ...t.offline
      .filter((i) => n >= i.from - s && n <= i.to + s)
      .map((i) => ({
        name: "离线",
        value: i.ongoing ? "尚未恢复" : formatOfflineDuration(i.to - i.from),
        token: "--chart-text-secondary",
      })),
    ...t.reboots.filter(a).map(() => ({
      name: "重启",
      value: "这一刻节点重启过",
      token: "--chart-line-9",
    })),
    ...t.alerts
      .filter((i) => a(i.at))
      .map((i) => ({
        name: "告警",
        value: i.text || "资源告警",
        token: i.level === "critical" ? "--error-color" : "--warning-color",
      })),
  ];
}
function usePageVisible(active) {
  const [n, s] = useState(() => !document.hidden);
  useEffect(() => {
    const a = () => s(!document.hidden);
    const i = () => s(false);
    document.addEventListener("visibilitychange", a);
    window.addEventListener("pagehide", i);
    window.addEventListener("pageshow", a);
    return () => {
      document.removeEventListener("visibilitychange", a);
      window.removeEventListener("pagehide", i);
      window.removeEventListener("pageshow", a);
    };
  }, []);
  return active && n;
}
function useLiveRows(sid, stream, traffic, active, windowMs) {
  const { node, clock } = useStream(stream);
  const l = node.stat ? node.stat.disksDisplay?.[0] : undefined;
  const c = useRef(l);
  if (node.stat && !NodeMetrics.isOffline(node.stat)) {
    c.current = l;
  }
  const [m, setRange] = useState("10min");
  const [f, setDiskRange] = useState("7d");
  const realtime = useMetricHistory(
    sid,
    "load",
    "10min",
    active,
    stream,
    windowMs,
  );
  const v = useMetricHistory(
    sid,
    "load",
    m,
    active && m !== "10min",
    stream,
    windowMs,
  );
  const bandwidth = useMetricHistory(
    sid,
    "bandwidth",
    m,
    active,
    stream,
    windowMs,
  );
  const y = useChartEvents(sid, m, active, NodeMetrics.isOffline(node.stat));
  const extra = useExtraHistory(sid, m, active, stream, windowMs);
  const disk = useFetch(
    `/stats/${encodeURIComponent(sid)}/disk-history?range=${f}`,
    active,
    (w) => {
      const b = w;
      if (!b.success || !Array.isArray(b.data?.series)) {
        throw new Error("硬盘历史加载失败");
      }
      return b.data;
    },
    600000,
  );
  useEffect(() => {
    if (active) {
      traffic.start();
      return () => traffic.stop();
    }
  }, [active, traffic]);
  return {
    active,
    node,
    principalMount: c.current?.mount || "",
    principalId: c.current?.mountId || c.current?.mount,
    windowMs,
    traffic,
    realtime,
    load: m === "10min" ? realtime : v,
    clock: m === "10min" ? clock : undefined,
    trendClock: clock,
    range: m,
    setRange,
    events: y,
    bandwidth,
    extra,
    disk,
    diskRange: f,
    setDiskRange,
  };
}
const LiveContext = createContext(null);
function LiveProvider({ sid, stream, traffic, active, windowMs, children }) {
  const o = usePageVisible(active);
  const l = useLiveRows(sid, stream, traffic, o, windowMs);
  return <LiveContext.Provider value={l}>{children}</LiveContext.Provider>;
}
function useLive() {
  const t = useContext(LiveContext);
  if (!t) {
    throw new Error("节点图表缺少数据上下文");
  }
  return t;
}
const intervalMs = 60000;
function isTrafficReport(t) {
  const n = t;
  if (
    !n ||
    !["hs", "ds", "ms"].every((s) => Array.isArray(n[s])) ||
    !n.monthly ||
    !n.period
  ) {
    return false;
  }
  return ["monthly", "period"].every((s) => {
    const a = n[s];
    if (
      ["no_data", "error"].includes(String(a.readState)) &&
      a.used === null &&
      a.remaining === null &&
      Number.isFinite(Number(a.limit))
    ) {
      return true;
    }
    return ["used", "limit", "remaining"].every(
      (i) =>
        a[i] !== null && a[i] !== undefined && Number.isFinite(Number(a[i])),
    );
  });
}
function createTrafficStore(sid) {
  let n = {
    data: null,
    status: "loading",
    updatedAt: null,
  };
  const set = new Set();
  let a = false;
  function i(u) {
    n = u;
    set.forEach((p) => p(n));
  }
  const r = createPoller(`/stats/${encodeURIComponent(sid)}/traffic`, {
    parse(u) {
      const p = u?.data;
      if (!isTrafficReport(p)) {
        throw new Error("流量数据不完整");
      }
      return p;
    },
    loading: () =>
      i({
        ...n,
        status: "loading",
      }),
    ready: (u) =>
      i({
        data: u,
        status: "ready",
        updatedAt: Date.now(),
      }),
    failed: () =>
      i({
        ...n,
        status: "error",
      }),
    intervalMs,
  });
  function refresh() {
    if (a && !document.hidden) {
      return r.refresh();
    }
    return Promise.resolve();
  }
  function start() {
    if (!a) {
      a = true;
      c();
      document.addEventListener("visibilitychange", c);
    }
  }
  function c() {
    if (document.hidden) {
      r.stop();
    } else {
      refresh();
    }
  }
  function m() {
    a = false;
    r.stop();
    document.removeEventListener("visibilitychange", c);
  }
  function getState() {
    return n;
  }
  function subscribe(u) {
    set.add(u);
    u(n);
    return () => {
      set.delete(u);
    };
  }
  return {
    start,
    stop: m,
    refresh,
    getState,
    subscribe,
  };
}
function useTrafficStore(t) {
  return useSyncExternalStore(t.subscribe, t.getState);
}
const ByteBaseContext = createContext(1024);
const useByteBase = () => useContext(ByteBaseContext);
function Bytes({ value, base }) {
  const s = splitBytes(value, base);
  return (
    <>
      {s.value}
      {s.spaced ? " " : ""}
      <span className="metric-unit">{s.unit}</span>
    </>
  );
}
function Count({ value }) {
  const n = NodeMetrics.nonNegativeNumber(value);
  if (n === null) {
    return <>--</>;
  }
  return <Bytes value={n} />;
}
const BLUE = "--chart-metric-blue";
const GREEN = "--chart-metric-green";
const AMBER = "--chart-metric-amber";
const SERIES_COLORS = {
  cpu: BLUE,
  mem: GREEN,
  swap: AMBER,
  ibw: GREEN,
  obw: BLUE,
  load1: BLUE,
  load5: GREEN,
  load15: AMBER,
  disk_r: GREEN,
  disk_w: BLUE,
  tcp: BLUE,
  tcp_est: GREEN,
  temp: "--chart-metric-orange",
};
const RANGE_STEP_MS = {
  "10min": 15000,
  "1h": 15000,
  "24h": 60000,
  "7d": 3600000,
  "30d": 3600000,
  "60d": 3600000,
};
const CHART_ORDER = [
  "cpu",
  "loadavg",
  "bandwidth",
  "diskio",
  "tcp",
  "temp",
  "mem",
  "swap",
];
const EXTRA_KEYS = [
  "load1",
  "load5",
  "load15",
  "disk_r",
  "disk_w",
  "tcp",
  "tcp_est",
  "temp",
];
const zonedFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: BusinessTime.ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
function zonedParts(t) {
  return Object.fromEntries(
    zonedFormat.formatToParts(t).map((n) => [n.type, n.value]),
  );
}
function formatDateTime(t) {
  const n = zonedParts(t);
  return `${n.year}-${n.month}-${n.day} ${n.hour}:${n.minute}`;
}
function formatDateTimeSec(t) {
  const n = zonedParts(t);
  return `${n.year}-${n.month}-${n.day} ${n.hour}:${n.minute}:${n.second}`;
}
function formatHourMinute(t) {
  const n = zonedParts(t);
  return `${n.hour}:${n.minute}`;
}
function formatAxisTime(t, n, range) {
  const a = zonedParts(t);
  const i = zonedParts(n);
  const r = a.year !== i.year || a.month !== i.month || a.day !== i.day;
  if (range.endsWith("d") || r) {
    return `${a.month}-${a.day} ${a.hour}:${a.minute}`;
  }
  return `${a.hour}:${a.minute}:${a.second}`;
}
function formatSpan(t, until) {
  const s = zonedParts(t);
  const a = zonedParts(until);
  if (s.year !== a.year || s.month !== a.month || s.day !== a.day) {
    return `${s.month}-${s.day} ${s.hour}:${s.minute}–${a.month}-${a.day} ${a.hour}:${a.minute}`;
  }
  return `${s.hour}:${s.minute}–${a.hour}:${a.minute}`;
}
function formatDuration(t) {
  const n = Math.max(1, Math.round(t / 1000));
  if (n < 60) {
    return `${n} 秒`;
  }
  const s = Math.round(t / 60000);
  const a = Math.floor(s / 1440);
  const i = Math.floor((s % 1440) / 60);
  const r = s % 60;
  if (a > 0) {
    return `${a} 天${i ? ` ${i} 小时` : ""}`;
  }
  if (i > 0) {
    return `${i} 小时${r ? ` ${r} 分` : ""}`;
  }
  return `${r} 分钟`;
}
function formatBytes(t) {
  if (t == null || !Number.isFinite(t)) {
    return "无数据";
  }
  const n = Math.max(0, t);
  if (n >= 1024 ** 3) {
    return `${(n / 1024 ** 3).toFixed(2)} GB/s`;
  }
  if (n >= 1024 ** 2) {
    return `${(n / 1024 ** 2).toFixed(n >= 10 * 1024 ** 2 ? 1 : 2)} MB/s`;
  }
  if (n >= 1024) {
    return `${Math.round(n / 1024)} KB/s`;
  }
  return `${Math.round(n)} B/s`;
}
function formatRate(t, n) {
  if (t == null || !Number.isFinite(t)) {
    return "无数据";
  }
  const s = Math.max(0, t);
  if (n === "bytes") {
    if (s >= 512 * 1024) {
      return `${(s / 1048576).toFixed(s >= 10 * 1048576 ? 1 : 2)} MB/s`;
    }
    return `${Math.round(s / 1024)} KB/s`;
  }
  const a = (s * 8) / 1000000;
  if (a >= 1) {
    return `${a.toFixed(a >= 10 ? 1 : 2)} Mbps`;
  }
  return `${Math.round((s * 8) / 1000)} Kbps`;
}
function formatMetric(t, n, s = "bits") {
  if (n == null || !Number.isFinite(n)) {
    return "无数据";
  }
  switch (t) {
    case "cpu":
    case "mem":
    case "swap":
      return `${n.toFixed(1)}%`;
    case "load1":
    case "load5":
    case "load15":
      return n.toFixed(2);
    case "disk_r":
    case "disk_w":
      return formatBytes(n);
    case "ibw":
    case "obw":
      return formatRate(n, s);
    case "tcp":
    case "tcp_est":
      return `${Math.round(n).toLocaleString("en-US")} 个`;
    case "temp":
      return `${n.toFixed(1)} °C`;
  }
}
function rowDelta(rows, n, s, range) {
  const i = rows[n];
  if (!i || n <= 0) {
    return null;
  }
  const i_time = i.time;
  const o = range === "10min" || range === "1h";
  const l = range.endsWith("d");
  const c = o ? 2 * 60000 : l ? 3600000 : 8 * 60000;
  const m = o ? 17 * 60000 : l ? 13 * 3600000 : 38 * 60000;
  const d = i_time - c;
  const f = i_time - m;
  let u = [];
  for (let p = n - 1; p >= 0; p--) {
    const v = rows[p];
    if (v.time > d) {
      continue;
    }
    if (v.time < f) {
      break;
    }
    const h = v[s];
    if (h != null && Number.isFinite(h) && h >= 0) {
      u.push(h);
    }
  }
  if (u.length < 4) {
    u = [];
    const p = o ? 45000 : l ? 3600000 : 2 * 60000;
    for (let v = n - 1; v >= 0 && u.length < 20; v--) {
      const h = rows[v];
      if (h.time > i_time - p) {
        continue;
      }
      const y = h[s];
      if (y != null && Number.isFinite(y) && y >= 0) {
        u.push(y);
      }
    }
  }
  if (u.length < 3) {
    return null;
  }
  u.sort((p, v) => p - v);
  return u[Math.floor(u.length / 2)] ?? null;
}
function isCounterReset(t, n, s) {
  if (n == null || s == null || !Number.isFinite(n) || !Number.isFinite(s)) {
    return false;
  }
  const a = n - s;
  if (a <= 0) {
    return false;
  }
  switch (t) {
    case "cpu":
      return n >= 10 && a >= 6.5 && n >= s * 1.75;
    case "mem":
      return n >= 50 && a >= 8;
    case "swap":
      return n >= 15 && a >= 8;
    case "load1":
      return n >= 0.7 && a >= 0.45 && n >= s * 2;
    case "disk_r":
    case "disk_w":
      return n >= 1048576 && a >= 1048576 && n >= Math.max(s * 3, 1048576);
    case "ibw":
    case "obw": {
      const i = (n * 8) / 1000000;
      const r = (s * 8) / 1000000;
      return i >= 25 && i - r >= 25 && i >= Math.max(r * 2.5, 25);
    }
    case "tcp":
    case "tcp_est":
      return (a >= 1500 && n >= s * 1.4) || (a >= 200 && n >= s * 2);
    case "temp":
      return (n >= 65 && a >= 8) || (n >= 78 && a >= 5);
    default:
      return false;
  }
}
function scaleValue(t, n, s) {
  if (s == null || s <= 0) {
    if (t === "disk_r" || t === "disk_w") {
      return n / 1048576;
    }
    if (t === "ibw" || t === "obw") {
      return (n * 8) / 1000000 / 10;
    }
    return n;
  }
  return n / s;
}
function emptyRow(time) {
  return {
    time,
    offline: false,
    cpu: null,
    mem: null,
    swap: null,
    ibw: null,
    obw: null,
    load1: null,
    load5: null,
    load15: null,
    disk_r: null,
    disk_w: null,
    tcp: null,
    tcp_est: null,
    temp: null,
  };
}
function eventIndex(t) {
  const n = t.events ?? NO_EVENTS;
  const map = new Map();
  const a = (time) => {
    let l = map.get(time);
    if (!l) {
      l = emptyRow(time);
      map.set(time, l);
    }
    return l;
  };
  for (const o of t.loadRows) {
    const l = a(o.time);
    l.cpu = o.values.cpu;
    l.mem = o.values.mem;
    l.swap = o.values.swap;
  }
  for (const o of t.bandwidthRows) {
    const l = a(o.time);
    l.ibw = o.values.ibw;
    l.obw = o.values.obw;
  }
  for (const o of t.extraRows) {
    const l = a(o.time);
    for (const c of EXTRA_KEYS) {
      l[c] = o.values[c];
    }
  }
  const i = [...map.values()].sort((o, l) => o.time - l.time);
  for (const o of i) {
    if (n.offline.some((c) => o.time > c.from && o.time < c.to)) {
      o.offline = true;
      o.cpu = o.mem = o.swap = o.ibw = o.obw = null;
      for (const c of EXTRA_KEYS) {
        o[c] = null;
      }
    } else {
      o.offline =
        o.cpu === null &&
        o.mem === null &&
        o.ibw === null &&
        o.obw === null &&
        o.load1 === null &&
        o.disk_r === null &&
        o.tcp === null &&
        o.temp === null;
    }
  }
  const hasTemp = !!t.liveHasTemp || i.some((o) => o.temp !== null);
  return {
    rows: i,
    range: t.range,
    speedUnit: t.speedUnit,
    hasTemp,
    events: n,
  };
}
function nearestRow(t, n, s = Infinity) {
  if (!t.length || !Number.isFinite(n)) {
    return -1;
  }
  let a = 0;
  let i = t.length - 1;
  while (a < i) {
    const o = (a + i) >>> 1;
    if (t[o].time < n) {
      a = o + 1;
    } else {
      i = o;
    }
  }
  const r =
    a > 0 && Math.abs(t[a - 1].time - n) <= Math.abs(t[a].time - n) ? a - 1 : a;
  if (Math.abs(t[r].time - n) <= s) {
    return r;
  }
  return -1;
}
function rowBefore(rows, from, s = Infinity) {
  if (!rows.length || !Number.isFinite(from)) {
    return -1;
  }
  let a = nearestRow(rows, from);
  while (a >= 0 && (rows[a].time > from || rows[a].offline)) {
    a--;
  }
  if (a < 0) {
    return -1;
  }
  if (from - rows[a].time <= s) {
    return a;
  }
  return -1;
}
function chartGroup(t, hasTemp) {
  switch (t) {
    case "load":
      if (hasTemp) {
        return ["loadavg", "diskio", "temp"];
      }
      return ["loadavg", "diskio", "bandwidth"];
    case "bandwidth":
      return ["tcp", "cpu"];
    case "loadavg":
      return ["cpu", "diskio"];
    case "diskio":
      return ["cpu", "loadavg"];
    case "tcp":
      return ["bandwidth", "cpu"];
    case "temp":
      return ["cpu"];
  }
}
function chartKeys(t) {
  switch (t) {
    case "load":
      return ["cpu", "mem", "swap"];
    case "bandwidth":
      return ["bandwidth"];
    case "loadavg":
      return ["loadavg"];
    case "diskio":
      return ["diskio"];
    case "tcp":
      return ["tcp"];
    case "temp":
      return ["temp"];
  }
}
function tooltipRows(t, n, s, a) {
  const i = t.rows[n];
  if (!i || i.offline) {
    return [];
  }
  const { rows, range, speedUnit, hasTemp } = t;
  const m = [];
  const d = (f, u) => {
    const p = i[f];
    if (p == null || !Number.isFinite(p)) {
      return;
    }
    const v = rowDelta(rows, n, f, range);
    const elevated = isCounterReset(f, p, v);
    m.push({
      key: f,
      name: u,
      token: SERIES_COLORS[f],
      value: formatMetric(f, p, speedUnit),
      before:
        (elevated || a) && v != null ? formatMetric(f, v, speedUnit) : null,
      elevated,
      surgeScore: elevated ? scaleValue(f, p, v) : 0,
    });
  };
  for (const f of s) {
    if (f === "cpu") {
      d("cpu", "CPU");
    } else if (f === "mem") {
      d("mem", "内存");
    } else if (f === "swap") {
      d("swap", "SWAP");
    } else if (f === "loadavg") {
      d("load1", "平均负载");
    } else if (f === "temp") {
      if (hasTemp) {
        d("temp", "温度");
      }
    } else if (f === "diskio") {
      const { disk_r, disk_w } = i;
      if (disk_r == null && disk_w == null) {
        continue;
      }
      const v = rowDelta(rows, n, "disk_r", range);
      const h = rowDelta(rows, n, "disk_w", range);
      const y = isCounterReset("disk_r", disk_r, v);
      const g = isCounterReset("disk_w", disk_w, h);
      if (y || g) {
        if (y && disk_r != null) {
          m.push({
            key: "disk_r",
            name: "硬盘读取",
            token: SERIES_COLORS.disk_r,
            value: formatBytes(disk_r),
            before: v != null ? formatBytes(v) : null,
            elevated: true,
            surgeScore: scaleValue("disk_r", disk_r, v),
          });
        }
        if (g && disk_w != null) {
          m.push({
            key: "disk_w",
            name: "硬盘写入",
            token: SERIES_COLORS.disk_w,
            value: formatBytes(disk_w),
            before: h != null ? formatBytes(h) : null,
            elevated: true,
            surgeScore: scaleValue("disk_w", disk_w, h),
          });
        }
      } else {
        const N = (disk_w ?? 0) >= (disk_r ?? 0) ? h : v;
        m.push({
          key: "diskio",
          name: "硬盘读写",
          token: SERIES_COLORS.disk_r,
          value: `读 ${formatBytes(disk_r ?? 0)} · 写 ${formatBytes(disk_w ?? 0)}`,
          before: a && N != null ? formatBytes(N) : null,
          elevated: false,
          surgeScore: 0,
        });
      }
    } else if (f === "bandwidth") {
      const { ibw, obw } = i;
      if (ibw == null && obw == null) {
        continue;
      }
      const v = rowDelta(rows, n, "ibw", range);
      const h = rowDelta(rows, n, "obw", range);
      const y = isCounterReset("ibw", ibw, v);
      const g = isCounterReset("obw", obw, h);
      if (y || g) {
        const N = [];
        if (g && obw != null) {
          N.push({
            key: "obw",
            name: "上行带宽",
            token: SERIES_COLORS.obw,
            value: formatRate(obw, speedUnit),
            before: h != null ? formatRate(h, speedUnit) : null,
            elevated: true,
            surgeScore: scaleValue("obw", obw, h),
          });
        }
        if (y && ibw != null) {
          N.push({
            key: "ibw",
            name: "下行带宽",
            token: SERIES_COLORS.ibw,
            value: formatRate(ibw, speedUnit),
            before: v != null ? formatRate(v, speedUnit) : null,
            elevated: true,
            surgeScore: scaleValue("ibw", ibw, v),
          });
        }
        N.sort((w, b) => b.surgeScore - w.surgeScore);
        m.push(...N);
      } else {
        m.push({
          key: "bandwidth",
          name: "带宽",
          token: SERIES_COLORS.ibw,
          value: `下 ${formatRate(ibw ?? 0, speedUnit)} / 上 ${formatRate(obw ?? 0, speedUnit)}`,
          before:
            a && (v != null || h != null)
              ? formatRate(Math.max(v ?? 0, h ?? 0), speedUnit)
              : null,
          elevated: false,
          surgeScore: 0,
        });
      }
    } else if (f === "tcp") {
      const { tcp, tcp_est } = i;
      if (tcp == null && tcp_est == null) {
        continue;
      }
      const v = rowDelta(rows, n, "tcp", range);
      const h = rowDelta(rows, n, "tcp_est", range);
      const y = isCounterReset("tcp", tcp, v);
      const g = isCounterReset("tcp_est", tcp_est, h);
      if (y && tcp != null) {
        m.push({
          key: "tcp",
          name: "TCP 总连接",
          token: SERIES_COLORS.tcp,
          value: formatMetric("tcp", tcp, speedUnit),
          before: v != null ? formatMetric("tcp", v, speedUnit) : null,
          elevated: true,
          surgeScore: scaleValue("tcp", tcp, v),
        });
      } else if (g && tcp_est != null) {
        m.push({
          key: "tcp_est",
          name: "TCP 已建立",
          token: SERIES_COLORS.tcp_est,
          value: formatMetric("tcp_est", tcp_est, speedUnit),
          before: h != null ? formatMetric("tcp_est", h, speedUnit) : null,
          elevated: true,
          surgeScore: scaleValue("tcp_est", tcp_est, h),
        });
      } else {
        m.push({
          key: "tcp",
          name: "TCP 连接",
          token: SERIES_COLORS.tcp,
          value: `总 ${Math.round(tcp ?? 0).toLocaleString("en-US")} / 已建立 ${Math.round(tcp_est ?? 0).toLocaleString("en-US")}`,
          before:
            a && v != null
              ? `${Math.round(v).toLocaleString("en-US")} 个`
              : null,
          elevated: false,
          surgeScore: 0,
        });
      }
    }
  }
  return m;
}
function insightAt(insight, n, s) {
  const a = RANGE_STEP_MS[insight.range] * 2;
  const i = nearestRow(insight.rows, s, a);
  if (i < 0) {
    return [];
  }
  const r = chartKeys(n);
  const o = chartGroup(n, insight.hasTemp);
  const l = tooltipRows(insight, i, o, false);
  const c = CHART_ORDER.filter((d) => !r.includes(d) && !o.includes(d));
  const m = tooltipRows(insight, i, c, false)
    .filter((d) => d.elevated)
    .sort((d, f) => f.surgeScore - d.surgeScore)
    .slice(0, 2);
  return [...l, ...m];
}
function withUnit(t, n) {
  const s = n.trim();
  const a =
    Number.isInteger(t) && Math.abs(t) >= 1000
      ? t.toLocaleString("en-US")
      : String(t);
  if (s) {
    if (s === "%") {
      return `${a}%`;
    }
    return `${a} ${s}`;
  }
  return a;
}
function axisFormatter(t, n) {
  const s = RANGE_STEP_MS[n.range];
  const a = n.range === "10min" || n.range === "1h";
  const i = (u) => {
    if (a) {
      return formatDateTimeSec(u);
    }
    return formatDateTime(u);
  };
  if (t.type === "alert") {
    const u = t.alert;
    const p = (u.metric || "").toLowerCase();
    const v = u.unit ?? "";
    const h = [];
    if (p !== "combo" && u.value != null) {
      const x = [
        {
          text: "冲到 ",
        },
        {
          text: withUnit(u.value, v),
          strong: true,
        },
      ];
      if (u.threshold != null) {
        x.push(
          {
            text: " · 超过阈值 ",
          },
          {
            text: withUnit(u.threshold, v),
            strong: true,
          },
        );
      }
      h.push(x);
    }
    if (u.until != null && u.until >= u.at) {
      h.push([
        {
          text: "持续 ",
        },
        {
          text: formatDuration(Math.max(1000, u.until - u.at)),
          strong: true,
        },
        {
          text: `后恢复（${formatSpan(u.at, u.until)}）`,
        },
      ]);
    } else {
      h.push([
        {
          text: `${formatHourMinute(u.at)} 触发 · `,
        },
        {
          text: "尚未恢复",
          strong: true,
        },
      ]);
    }
    const y = nearestRow(n.rows, u.at, s * 3);
    const g = [
      "cpu",
      "mem",
      "loadavg",
      "bandwidth",
      "diskio",
      "tcp",
      "temp",
    ].filter(
      (x) =>
        !(
          (p === "cpu" && x === "cpu") ||
          ((p === "mem" || p === "memory") && x === "mem") ||
          (p === "load1" && x === "loadavg") ||
          (p === "temp" && x === "temp") ||
          ((p === "connections_total" || p === "tcp" || p === "tcp_est") &&
            x === "tcp")
        ),
    );
    const w = (y >= 0 ? tooltipRows(n, y, g, true) : []).filter(
      (x) =>
        !((p === "obw" && x.key === "obw") || (p === "ibw" && x.key === "ibw")),
    );
    const b = w
      .filter((x) => x.elevated)
      .sort((x, k) => k.surgeScore - x.surgeScore);
    const $ = w.filter((x) => !x.elevated);
    const _ = [...b, ...$].slice(0, 4);
    return {
      kind: u.level,
      badge: u.level === "critical" ? "严重告警" : "告警",
      timeText: i(u.at),
      title: u.text || "资源阈值告警",
      facts: h,
      subhead: _.length ? "当时相关指标" : null,
      rows: _,
    };
  }
  if (t.type === "offline") {
    const u = t.span;
    const p = formatAxisTime(u.from, u.to, n.range);
    const v = u.ongoing
      ? [
          [
            {
              text: `${p} – `,
            },
            {
              text: "至今（尚未恢复）",
              strong: true,
            },
          ],
        ]
      : [
          [
            {
              text: `${p} – ${formatAxisTime(u.to, u.from, n.range)} · 已恢复上报`,
            },
          ],
        ];
    const h = rowBefore(n.rows, u.from, s * 6);
    const y = h >= 0 ? n.rows[h] : undefined;
    let g = [];
    if (h >= 0 && y) {
      const N = n.hasTemp
        ? ["cpu", "mem", "loadavg", "temp"]
        : ["cpu", "mem", "loadavg", "bandwidth"];
      const w = n.hasTemp ? ["bandwidth", "diskio", "tcp"] : ["diskio", "tcp"];
      const b = tooltipRows(n, h, N, true);
      const $ = tooltipRows(n, h, w, true)
        .filter((k) => k.elevated)
        .sort((k, I) => I.surgeScore - k.surgeScore);
      const _ = [...b.filter((k) => k.elevated), ...$];
      const x = b.filter((k) => !k.elevated);
      g = [..._, ...x].slice(0, 4);
    }
    return {
      kind: "offline",
      badge: "离线",
      timeText: i(u.from),
      title: u.ongoing
        ? "节点当前处于离线状态"
        : `节点中断上报 ${formatDuration(u.to - u.from)}`,
      facts: v,
      subhead:
        g.length && y
          ? `掉线前一刻（${formatHourMinute(y.time)}）各指标`
          : null,
      rows: g,
    };
  }
  const r = t.at;
  const o = n.events.offline.find(
    (u) => !u.ongoing && Math.abs(u.to - r) <= 5 * 60000,
  );
  const l = o
    ? [
        [
          {
            text: "离线 ",
          },
          {
            text: formatDuration(o.to - o.from),
            strong: true,
          },
          {
            text: "后重新启动并恢复上报",
          },
        ],
      ]
    : [
        [
          {
            text: "系统重新启动后继续上报数据",
          },
        ],
      ];
  let c = nearestRow(n.rows, r, s * 3);
  if (c >= 0 && n.rows[c]?.offline) {
    let u = c + 1;
    while (
      u < n.rows.length &&
      n.rows[u].offline &&
      n.rows[u].time - r <= s * 3
    ) {
      u++;
    }
    c =
      u < n.rows.length && !n.rows[u].offline && n.rows[u].time - r <= s * 3
        ? u
        : -1;
  }
  const m = n.hasTemp
    ? ["cpu", "mem", "loadavg", "temp", "diskio"]
    : ["cpu", "mem", "loadavg", "diskio", "bandwidth"];
  const d = c >= 0 ? tooltipRows(n, c, m, true) : [];
  const f = [
    ...d.filter((u) => u.elevated),
    ...d.filter((u) => !u.elevated),
  ].slice(0, 4);
  return {
    kind: "reboot",
    badge: "重启",
    timeText: i(r),
    title: "节点系统重新启动",
    facts: l,
    subhead: f.length ? "重启时刻相关指标" : null,
    rows: f,
  };
}
const METRIC_NAMES = {
  cpu: "CPU",
  mem: "内存",
  swap: "SWAP",
  ibw: "下行",
  obw: "上行",
};
const fullDateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: BusinessTime.ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const shortDateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: BusinessTime.ZONE,
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const formatFullTime = (t) => {
  const n = Object.fromEntries(
    fullDateFormat.formatToParts(t).map((s) => [s.type, s.value]),
  );
  return `${n.year}-${n.month}-${n.day} ${n.hour}:${n.minute}:${n.second}`;
};
function formatAxisLabel(t, n) {
  const s = shortDateFormat.formatToParts(t);
  const a = Object.fromEntries(s.map((i) => [i.type, i.value]));
  if (n === "10min" || n === "1h") {
    return `${a.hour}:${a.minute}`;
  }
  if (n === "24h") {
    return `${a.hour}:00`;
  }
  return `${a.month}-${a.day}`;
}
const AXIS_RULES = {
  load: {
    floor: 50,
    headroom: 0.35,
    cap: 100,
  },
  bandwidthBits: {
    floor: 5,
    headroom: 0.3,
  },
  bandwidthBytes: {
    floor: 1,
    headroom: 0.3,
  },
  loadavg: (t) => ({
    floor: Math.max(1, t ? t * 0.5 : 1),
    headroom: 0.25,
  }),
  diskio: (t) => ({
    floor: t >= 1024 ** 2 ? 1 : 1024,
    headroom: 0.3,
  }),
  tcp: {
    floor: 200,
    headroom: 0.3,
  },
  temp: {
    floor: 60,
    headroom: 0.2,
  },
};
function axisFor(t, n) {
  const s = niceAxis(t, {
    floor: n.floor,
    headroom: n.headroom,
  });
  if (n.cap && t <= n.cap && s.max > n.cap) {
    return niceAxis(n.cap, {
      headroom: 0,
    });
  }
  return s;
}
const loadAxis = (t) => axisFor(t, AXIS_RULES.load);
function rateAxis(t, n, s) {
  if (s && s > 0) {
    return niceAxis(s, {
      headroom: 0,
    });
  }
  return axisFor(
    t,
    n === "bytes" ? AXIS_RULES.bandwidthBytes : AXIS_RULES.bandwidthBits,
  );
}
const RANGE_STEP = {
  "10min": 15000,
  "1h": 15000,
  "24h": 60000,
  "7d": 3600000,
  "30d": 3600000,
  "60d": 3600000,
};
const gapFactor = (t) => {
  if (t === "10min" || t === "1h") {
    return 1.5;
  }
  return 1;
};
const plotWidth = (t) => Math.max(120, t.width - (t.mobile ? 52 : 64));
function downsample(pts, n) {
  const t_length = pts.length;
  if (t_length <= n) {
    return [...pts];
  }
  if (n <= 1) {
    let d = pts[0];
    for (let f = 1; f < t_length; f++) {
      if (pts[f][1] > d[1]) {
        d = pts[f];
      }
    }
    return [d];
  }
  if (n === 2) {
    return [pts[0], pts[t_length - 1]];
  }
  const a = pts[0][0];
  let i = 1;
  let r = pts[1][1];
  for (let d = 2; d < t_length - 1; d++) {
    if (pts[d][1] > r) {
      r = pts[d][1];
      i = d;
    }
  }
  const o = [pts[0]];
  const l = n - 2;
  const c = t_length - 2;
  let m = 0;
  for (let d = 0; d < l; d++) {
    const f = 1 + Math.floor((d * c) / l);
    const u =
      d === l - 1
        ? t_length - 1
        : Math.min(
            t_length - 1,
            Math.max(f + 1, 1 + Math.floor(((d + 1) * c) / l)),
          );
    if (i >= f && i < u) {
      o.push(pts[i]);
      m = i;
      continue;
    }
    const p = u;
    const v =
      d + 1 < l
        ? Math.min(
            t_length - 1,
            Math.max(p + 1, 1 + Math.floor(((d + 2) * c) / l)),
          )
        : t_length;
    let h = 0;
    let y = 0;
    const g = Math.max(1, v - p);
    for (let _ = p; _ < v; _++) {
      h += pts[_][0] - a;
      y += pts[_][1];
    }
    h /= g;
    y /= g;
    const N = pts[m][0] - a;
    const w = pts[m][1];
    let b = f;
    let $ = -1;
    for (let _ = f; _ < u; _++) {
      const x = pts[_][0] - a;
      const k = pts[_][1];
      const I = Math.abs((N - h) * (k - w) - (N - x) * (y - w));
      if (I > $) {
        $ = I;
        b = _;
      }
    }
    o.push(pts[b]);
    m = b;
  }
  o.push(pts[t_length - 1]);
  return o;
}
function segmentLine(t, n) {
  const s = Math.max(80, Math.round(Math.max(120, n) / 1.5));
  const a = [];
  let pts = [];
  let r = 0;
  for (const l of t) {
    if (l[1] === null || !Number.isFinite(l[1])) {
      if (pts.length > 0) {
        a.push({
          kind: "data",
          pts,
        });
        pts = [];
      }
      if (a.at(-1)?.kind !== "gap") {
        a.push({
          kind: "gap",
          pt: [l[0], null],
        });
      }
    } else {
      pts.push([l[0], l[1]]);
      r++;
    }
  }
  if (pts.length > 0) {
    a.push({
      kind: "data",
      pts,
    });
  }
  if (r <= s) {
    return t;
  }
  const o = [];
  for (const l of a) {
    if (l.kind === "gap") {
      o.push(l.pt);
    } else {
      const c = l.pts.length;
      const m = c <= 2 ? c : Math.max(2, Math.round((c / r) * s));
      o.push(...downsample(l.pts, m));
    }
  }
  return o;
}
function insertGaps(t, n) {
  const s = [];
  t.forEach((a, i) => {
    const r = t[i - 1];
    if (r && a[0] - r[0] > n) {
      s.push([(r[0] + a[0]) / 2, null]);
    }
    s.push(a);
  });
  return s;
}
function rangeWindow(t, n, s, a = Date.now()) {
  if (t === "10min") {
    if (n) {
      return {
        min: n - s,
        max: n,
      };
    }
    return {};
  }
  return {
    min: a - RANGE_MS[t],
    max: a,
  };
}
function formatTipTime(t, n) {
  const s = Object.fromEntries(
    shortDateFormat.formatToParts(t).map((a) => [a.type, a.value]),
  );
  if (n.endsWith("d")) {
    return `${s.month}-${s.day} ${s.hour}:${s.minute}`;
  }
  return `${s.hour}:${s.minute}`;
}
function timeAxis(t, n, s, width) {
  const axisPointer = t.xAxis.axisPointer;
  return {
    ...t.xAxis,
    type: "time",
    ...s,
    axisPointer: {
      ...axisPointer,
      label: {
        ...axisPointer.label,
        formatter: (r) => {
          const o = Number(r?.value);
          if (Number.isFinite(o)) {
            return formatTipTime(o, n);
          }
          return "";
        },
      },
    },
    axisLabel: {
      ...t.xAxis.axisLabel,
      customValues: timeTicks(
        s.min,
        s.max,
        Math.max(3, Math.floor(width / 110)),
        n.endsWith("d") ? 86400000 : n === "24h" ? 3600000 : 60000,
      ),
      formatter: (r) => formatAxisLabel(r, n),
    },
  };
}
const minGap = (t) => {
  if (t.min !== undefined && t.max !== undefined) {
    return (t.max - t.min) / 120;
  }
  return 60000;
};
function splitPeaks(main, { peaks = null }) {
  const other = peaks ? new Map(peaks.map((a) => [a.time, a])) : null;
  return {
    main,
    other,
    otherLabel: "最高",
    titleSuffix: peaks ? " · 这一小时平均" : "",
  };
}
function peakIndex(other, n, s = (a) => a) {
  if (!other) {
    return 0;
  }
  let a = 0;
  for (const i of other.values()) {
    for (const r of n) {
      const o = i.values[r];
      if (o != null) {
        a = Math.max(a, s(o));
      }
    }
  }
  return a;
}
function buildSeries(t, n, s, a, i, r) {
  const o = [];
  const l = [];
  for (const [m, d] of i) {
    const f = d === null ? null : r(m);
    const u = d !== null && f !== null && f >= d;
    o.push([m, u ? d : null]);
    l.push([m, u ? f - d : null]);
  }
  const c = {
    name: n,
    type: "line",
    stack: `peak-${t}`,
    silent: true,
    animation: false,
    symbol: "none",
    showSymbol: false,
    smooth: 0.25,
    smoothMonotone: "x",
    connectNulls: false,
    itemStyle: {
      color: s,
    },
    lineStyle: {
      width: 0,
      opacity: 0,
    },
    emphasis: {
      disabled: true,
    },
    z: 1,
  };
  return [
    {
      ...c,
      id: `${t}-peak-base`,
      data: o,
    },
    {
      ...c,
      id: `${t}-peak-band`,
      data: l,
      areaStyle: {
        opacity: 1,
        color: a.alpha(s, a.dark ? 0.2 : 0.15),
      },
    },
  ];
}
function bucketLabel(t, n) {
  if (n.endsWith("d")) {
    return `${formatFullTime(t).slice(0, 16)}–${formatFullTime(t + 3600000).slice(11, 16)}`;
  }
  if (n === "24h") {
    return formatFullTime(t).slice(0, 16);
  }
  return formatFullTime(t);
}
function MomentRows({ rows }) {
  return (
    <div className="stat-moment-rows">
      {rows.map((n) => (
        <div
          className="stat-moment-row"
          data-elevated={n.elevated ? "true" : "false"}
          key={`${n.key}-${n.name}`}
        >
          <span className="stat-moment-name">
            <span className="stat-chart-tip-dot" data-chart-token={n.token} />
            {n.name}
          </span>
          <span className="stat-moment-right">
            <span className="stat-moment-val">{n.value}</span>
            {n.before ? (
              <span className="stat-moment-before">
                {"（之前约 "}
                {n.before}）
              </span>
            ) : null}
            {n.elevated ? <span className="stat-moment-high">偏高</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}
function IncidentCard({ model }) {
  return (
    <div className="stat-incident-card" data-kind={model.kind}>
      <div className="stat-moment-head">
        <span className="stat-incident-badge" data-kind={model.kind}>
          {model.badge}
        </span>
        <span className="stat-moment-hint">{model.timeText}</span>
      </div>
      <div className="stat-incident-title">{model.title}</div>
      <div className="stat-incident-facts">
        {model.facts.map((n, s) => (
          <div key={s}>
            {n.map((a, i) => {
              if (a.strong) {
                return <strong key={i}>{a.text}</strong>;
              }
              return <span key={i}>{a.text}</span>;
            })}
          </div>
        ))}
      </div>
      {model.rows.length > 0 ? (
        <>
          <div className="stat-moment-divider" />
          {model.subhead ? (
            <div className="stat-moment-subhead">{model.subhead}</div>
          ) : null}
          <MomentRows rows={model.rows} />
        </>
      ) : null}
    </div>
  );
}
function MomentTip({ title, synced, rows, related, notes }) {
  return (
    <div className="stat-moment-tip">
      <div className="stat-moment-head">
        <span className="stat-moment-time">{title}</span>
        {synced ? <span className="stat-moment-hint">两列同步</span> : null}
      </div>
      <div className="stat-moment-rows">
        {rows.map((r) => (
          <div className="stat-moment-row" data-elevated="false" key={r.name}>
            <span className="stat-moment-name">
              <span className="stat-chart-tip-dot" data-chart-token={r.token} />
              {r.name}
            </span>
            <span className="stat-moment-val">{r.value}</span>
          </div>
        ))}
      </div>
      {related.length > 0 ? (
        <>
          <div className="stat-moment-divider" />
          <div className="stat-moment-subhead">同时刻相关指标</div>
          <MomentRows rows={related} />
        </>
      ) : null}
      {notes.length > 0 ? (
        <>
          <div className="stat-moment-divider" />
          <div className="stat-moment-rows">
            {notes.map((r) => (
              <div
                className="stat-moment-row"
                data-elevated="false"
                key={`${r.name}-${r.value}`}
              >
                <span className="stat-moment-name">
                  <span
                    className="stat-chart-tip-dot"
                    data-chart-token={r.token}
                  />
                  {r.name}
                </span>
                <span className="stat-moment-val">{r.value}</span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
function emptyTip(t, n, s) {
  return (
    <div className="stat-chart-tip stat-chart-tip--inline">
      <span className="stat-chart-tip-time">{formatTipTime(t, n)}</span>
      <span className="stat-chart-tip-empty">{s}</span>
    </div>
  );
}
function isOfflineAt(t, n) {
  return t.offline.some((s) => n > s.from && n < s.to);
}
function emptyInsight(t, range) {
  return {
    rows: [],
    range,
    speedUnit: "bits",
    hasTemp: false,
    events: t,
  };
}
function hasEvents(t) {
  return t.offline.length > 0 || t.reboots.length > 0 || t.alerts.length > 0;
}
function lastLoadValue(rows, range, events, currentlyOffline) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (
      isOfflineAt(events, r.time) ||
      (r.values.cpu === null && r.values.mem === null && r.values.swap === null)
    ) {
      continue;
    }
    const o = currentlyOffline
      ? `最后 ${formatTipTime(r.time, range)}`
      : undefined;
    return (
      <ChartTooltip
        inline
        title={o}
        rows={["cpu", "mem", "swap"].map((l) => ({
          name: METRIC_NAMES[l],
          token: SERIES_COLORS[l],
          value: r.values[l] == null ? "--" : `${r.values[l].toFixed(1)}%`,
        }))}
      />
    );
  }
  return null;
}
function lastRateValue(rows, range, speedUnit, events, currentlyOffline) {
  const r = speedUnit === "bits" ? "Mbps" : "MB/s";
  for (let o = rows.length - 1; o >= 0; o--) {
    const l = rows[o];
    if (isOfflineAt(events, l.time)) {
      continue;
    }
    const c = toMbps(l.values.ibw, speedUnit);
    const m = toMbps(l.values.obw, speedUnit);
    if (c === null && m === null) {
      continue;
    }
    const d = currentlyOffline
      ? `最后 ${formatTipTime(l.time, range)}`
      : undefined;
    return (
      <ChartTooltip
        inline
        title={d}
        rows={[
          {
            name: METRIC_NAMES.ibw,
            token: SERIES_COLORS.ibw,
            value: c == null ? "--" : `${c.toFixed(2)} ${r}`,
          },
          {
            name: METRIC_NAMES.obw,
            token: SERIES_COLORS.obw,
            value: m == null ? "--" : `${m.toFixed(2)} ${r}`,
          },
        ]}
      />
    );
  }
  return null;
}
function lastSpecValue(spec, rows, range, events, currentlyOffline) {
  const r = Math.max(
    0,
    ...rows.flatMap((c) => spec.keys.map((m) => c.values[m] ?? 0)),
  );
  const o = spec.unit(r);
  const l = (c) => `${c.toFixed(o.digits)}${o.name ? ` ${o.name}` : ""}`;
  for (let c = rows.length - 1; c >= 0; c--) {
    const m = rows[c];
    if (
      isOfflineAt(events, m.time) ||
      !spec.keys.some((f) => m.values[f] !== null)
    ) {
      continue;
    }
    const d = currentlyOffline
      ? `最后 ${formatTipTime(m.time, range)}`
      : undefined;
    return (
      <ChartTooltip
        inline
        title={d}
        rows={spec.keys.map((f) => ({
          name: spec.names[f],
          token: SERIES_COLORS[f],
          value: m.values[f] == null ? "--" : l(m.values[f] / o.divisor),
        }))}
      />
    );
  }
  return null;
}
function loadChartOption(rows, range, windowMs, expectedInterval, i = {}) {
  const r = ["cpu", "mem", "swap"];
  const o = i.events ?? NO_EVENTS;
  const { main, other, otherLabel, titleSuffix } = splitPeaks(rows, i);
  const f = range === "10min" || range === "1h";
  const u = RANGE_STEP[range] * 3;
  const p = gapFactor(range);
  const v = r.map((h) => {
    const { points, bridges } = seriesPoints(
      main,
      h,
      range === "10min" ? expectedInterval : RANGE_STEP[range],
      f,
    );
    return {
      key: h,
      bridges,
      points: f ? points : insertGaps(points, u),
    };
  });
  return (h, y = {}) => {
    const g = baseChartOption(h);
    const N = r.filter((E) => y[METRIC_NAMES[E]] !== false);
    const w = N.length > 1;
    const b = plotWidth(h);
    const $ = loadAxis(
      Math.max(
        0,
        peakIndex(other, N),
        ...main.flatMap((E) => N.map((T) => E.values[T] ?? 0)),
      ),
    );
    const _ = (key) => SERIES_COLORS[key];
    const x = rangeWindow(range, main.at(-1)?.time, windowMs);
    const k = dropBriefOffline(o, x);
    const I = layoutOffline(k.offline, x, h);
    const P =
      v.find((E) => y[METRIC_NAMES[E.key]] !== false)?.points ?? v[0].points;
    return {
      clock: range === "10min" ? i.clock : undefined,
      allowEmptyIndex: hasEvents(k),
      rawPoints: P,
      snapTime: (E, T) => eventTooltip(k, I.hitBoxes, E, T),
      option: {
        ...g,
        xAxis: timeAxis(g, range, x, h.width),
        yAxis: {
          ...g.yAxis,
          name: "%",
          ...$,
          axisLabel: {
            ...g.yAxis.axisLabel,
            formatter: "{value}%",
          },
        },
        legend: {
          ...g.legend,
          data: r.map((E) => METRIC_NAMES[E]),
        },
        series: [
          ...v.map(({ key, points }) => {
            const O = f ? points : segmentLine(points, b);
            return {
              id: key,
              name: METRIC_NAMES[key],
              type: "line",
              data: O,
              ...lineSeriesStyle(h.color(_(key)), h, {
                width: p,
                multi: w,
              }),
              showSymbol: points.filter((F) => F[1] !== null).length === 1,
              symbol: "circle",
              symbolSize: 4,
            };
          }),
          ...v.map(({ key, bridges }) =>
            gapBridgeSeries(METRIC_NAMES[key], bridges, h.color(_(key))),
          ),
          ...(other
            ? v.flatMap(({ key, points }) =>
                buildSeries(
                  key,
                  METRIC_NAMES[key],
                  h.color(_(key)),
                  h,
                  points,
                  (O) => other.get(O)?.values[key] ?? null,
                ),
              )
            : []),
          drawEvents(k, h, x, I),
        ],
      },
      tip: (E, T, O, F, M) => {
        const R = E >= 0 ? v[0].points[E]?.[0] : undefined;
        const A = O ?? R;
        if (A === undefined) {
          return null;
        }
        if (F) {
          if (isOfflineAt(o, A)) {
            return emptyTip(A, range, "离线无数据");
          }
          if (R === undefined || (O !== undefined && Math.abs(R - O) > u)) {
            return emptyTip(A, range, "无数据");
          }
          return (
            <ChartTooltip
              inline
              title={formatTipTime(R, range)}
              rows={v
                .filter((V) => T[METRIC_NAMES[V.key]] !== false)
                .map((V) => {
                  const lt = V.points[E]?.[1];
                  return {
                    name: METRIC_NAMES[V.key],
                    token: _(V.key),
                    value: lt == null ? "无数据" : `${lt.toFixed(1)}%`,
                  };
                })}
            />
          );
        }
        const tt = eventAt(k, I.hitBoxes, O ?? R, M);
        if (tt) {
          const V = i.insight ?? emptyInsight(k, range);
          return <IncidentCard model={axisFormatter(tt, V)} />;
        }
        if (R === undefined) {
          return null;
        }
        const q = O !== undefined && Math.abs(R - O) > u;
        const D = q ? O : R;
        const H = q ? undefined : other?.get(R);
        const rt = v
          .filter((V) => T[METRIC_NAMES[V.key]] !== false)
          .map((V) => {
            const lt = q ? null : V.points[E]?.[1];
            const bt = H?.values[V.key];
            return {
              name: METRIC_NAMES[V.key],
              token: _(V.key),
              value:
                lt == null
                  ? "无数据"
                  : `${lt.toFixed(1)}%${bt != null ? `（${otherLabel} ${bt.toFixed(1)}%）` : ""}`,
            };
          });
        const ut = !q && i.insight ? insightAt(i.insight, "load", R) : [];
        const ot = i.insight ? [] : eventsNear(k, O ?? R, minGap(x));
        return (
          <MomentTip
            title={`${bucketLabel(D, range)}${titleSuffix}`}
            synced={!!i.synced}
            rows={rt}
            related={ut}
            notes={ot}
          />
        );
      },
    };
  };
}
function bandwidthChartOption(rows, range, windowMs, speedUnit, i, r = {}) {
  const o = r.events ?? NO_EVENTS;
  const { main, other, otherLabel, titleSuffix } = splitPeaks(rows, r);
  const f = speedUnit === "bits" ? "Mbps" : "MB/s";
  const u = ["ibw", "obw"];
  const p = RANGE_STEP[range] * 3;
  const v = range === "10min" || range === "1h";
  const h = gapFactor(range);
  const y = u.map((g) =>
    insertGaps(
      main.map((N) => [N.time, toMbps(N.values[g], speedUnit)]),
      p,
    ),
  );
  return (g, N = {}) => {
    const w = baseChartOption(g);
    const b = u.filter((M) => N[METRIC_NAMES[M]] !== false);
    const $ = b.length > 1;
    const _ = plotWidth(g);
    const x = b.length ? b.map((M) => y[u.indexOf(M)]) : y;
    const k = peakIndex(
      other,
      b.length ? b : u,
      (M) => toMbps(M, speedUnit) ?? 0,
    );
    const I = rateAxis(
      Math.max(0, k, ...x.flatMap((M) => M.map((R) => R[1] ?? 0))),
      speedUnit,
      i,
    );
    const P = rangeWindow(range, main.at(-1)?.time, windowMs);
    const E = timeAxis(w, range, P, g.width);
    const T = dropBriefOffline(o, P);
    const O = layoutOffline(T.offline, P, g);
    const F = x[0] ?? y[0];
    return {
      clock: range === "10min" ? r.clock : undefined,
      allowEmptyIndex: hasEvents(T),
      rawPoints: F,
      snapTime: (M, R) => eventTooltip(T, O.hitBoxes, M, R),
      option: {
        ...w,
        xAxis: E,
        yAxis: {
          ...w.yAxis,
          name: f,
          ...I,
          ...(i
            ? {
                max: i,
              }
            : {}),
          axisLabel: {
            ...w.yAxis.axisLabel,
            formatter: (M) => String(Number(M.toFixed(4))),
          },
        },
        legend: {
          ...w.legend,
          data: u.map((M) => METRIC_NAMES[M]),
        },
        series: [
          ...u.map((M, R) => {
            const A = y[R];
            const tt = v ? A : segmentLine(A, _);
            return {
              id: M,
              name: METRIC_NAMES[M],
              type: "line",
              data: tt,
              ...lineSeriesStyle(g.color(SERIES_COLORS[M]), g, {
                width: h,
                multi: $,
              }),
              ...($ && M === "obw"
                ? {
                    areaStyle: undefined,
                  }
                : {}),
              showSymbol: A.filter((q) => q[1] !== null).length === 1,
              symbol: "circle",
              symbolSize: 4,
            };
          }),
          ...(other
            ? u.flatMap((M, R) =>
                buildSeries(
                  M,
                  METRIC_NAMES[M],
                  g.color(SERIES_COLORS[M]),
                  g,
                  y[R],
                  (A) => toMbps(other.get(A)?.values[M] ?? null, speedUnit),
                ),
              )
            : []),
          drawEvents(T, g, P, O),
        ],
      },
      tip: (M, R, A, tt, q) => {
        const D = M >= 0 ? y[0][M]?.[0] : undefined;
        const H = A ?? D;
        if (H === undefined) {
          return null;
        }
        if (tt) {
          if (isOfflineAt(o, H)) {
            return emptyTip(H, range, "离线无数据");
          }
          if (D === undefined || (A !== undefined && Math.abs(D - A) > p)) {
            return emptyTip(H, range, "无数据");
          }
          return (
            <ChartTooltip
              inline
              title={formatTipTime(D, range)}
              rows={u.flatMap((et, X) => {
                if (R[METRIC_NAMES[et]] === false) {
                  return [];
                }
                const J = y[X][M]?.[1];
                return [
                  {
                    name: METRIC_NAMES[et],
                    token: SERIES_COLORS[et],
                    value: J == null ? "无数据" : `${J.toFixed(2)} ${f}`,
                  },
                ];
              })}
            />
          );
        }
        const rt = eventAt(T, O.hitBoxes, A ?? D, q);
        if (rt) {
          const et = r.insight ?? emptyInsight(T, range);
          return <IncidentCard model={axisFormatter(rt, et)} />;
        }
        if (D === undefined) {
          return null;
        }
        const ut = A !== undefined && Math.abs(D - A) > p;
        const ot = ut ? A : D;
        const V = ut ? undefined : other?.get(D);
        const lt = u.flatMap((et, X) => {
          if (R[METRIC_NAMES[et]] === false) {
            return [];
          }
          const J = ut ? null : y[X][M]?.[1];
          const fe = toMbps(V?.values[et] ?? null, speedUnit);
          return [
            {
              name: METRIC_NAMES[et],
              token: SERIES_COLORS[et],
              value:
                J == null
                  ? "无数据"
                  : `${J.toFixed(2)} ${f}${fe != null ? `（${otherLabel} ${fe.toFixed(2)}）` : ""}`,
            },
          ];
        });
        const bt = !ut && r.insight ? insightAt(r.insight, "bandwidth", D) : [];
        const nt = r.insight ? [] : eventsNear(T, A ?? D, minGap(P));
        return (
          <MomentTip
            title={`${bucketLabel(ot, range)}${titleSuffix}`}
            synced={!!r.synced}
            rows={lt}
            related={bt}
            notes={nt}
          />
        );
      },
    };
  };
}
const BYTE_RATE_UNITS = [
  ["GB/s", 1024 ** 3],
  ["MB/s", 1024 ** 2],
  ["KB/s", 1024],
];
const EXTRA_SPECS = {
  load: (t) => ({
    id: "loadavg",
    keys: ["load1", "load5", "load15"],
    names: {
      load1: "1 分钟",
      load5: "5 分钟",
      load15: "15 分钟",
    },
    unit: () => ({
      name: "",
      divisor: 1,
      digits: 2,
    }),
    axisRule: () => AXIS_RULES.loadavg(t),
    mark: (n) => {
      if (t && n >= t / 2) {
        return {
          value: t,
          label: `${t} 核满载`,
        };
      }
      return null;
    },
  }),
  disk: () => ({
    id: "diskio",
    keys: ["disk_r", "disk_w"],
    names: {
      disk_r: "读取",
      disk_w: "写入",
    },
    unit: (t) => {
      const [n, s] = BYTE_RATE_UNITS.find(([, a]) => t >= a) ?? ["B/s", 1];
      return {
        name: n,
        divisor: s,
        digits: s === 1 ? 0 : 2,
      };
    },
    axisRule: (t) => AXIS_RULES.diskio(t),
  }),
  tcp: () => ({
    id: "tcp",
    keys: ["tcp", "tcp_est"],
    names: {
      tcp: "总连接",
      tcp_est: "已建立",
    },
    unit: () => ({
      name: "个",
      divisor: 1,
      digits: 0,
    }),
    axisRule: () => AXIS_RULES.tcp,
  }),
  temp: () => ({
    id: "temp",
    keys: ["temp"],
    names: {
      temp: "温度",
    },
    unit: () => ({
      name: "°C",
      divisor: 1,
      digits: 1,
    }),
    axisRule: () => AXIS_RULES.temp,
  }),
};
function extraChartOption(spec, rows, range, windowMs, i = {}) {
  const r = i.events ?? NO_EVENTS;
  const { main, other, otherLabel, titleSuffix } = splitPeaks(rows, i);
  const d = RANGE_STEP[range] * 3;
  const f = range === "10min" || range === "1h";
  const u = gapFactor(range);
  return (p, v = {}) => {
    const h = baseChartOption(p);
    const y = spec.keys.filter((F) => v[spec.names[F]] !== false);
    const g = y.length > 1;
    const N = plotWidth(p);
    const w = Math.max(
      0,
      peakIndex(other, y),
      ...main.flatMap((F) => y.map((M) => F.values[M] ?? 0)),
    );
    const b = spec.unit(w);
    const $ = spec.mark?.(w) ?? null;
    const _ = spec.keys.map((F) =>
      insertGaps(
        main.map((M) => [
          M.time,
          M.values[F] == null ? null : M.values[F] / b.divisor,
        ]),
        d,
      ),
    );
    const x = axisFor(
      Math.max(w, $?.value ?? 0) / b.divisor,
      spec.axisRule(b.divisor),
    );
    const k = rangeWindow(range, main.at(-1)?.time, windowMs);
    const I = dropBriefOffline(r, k);
    const P = layoutOffline(I.offline, k, p);
    const E = (F) => `${F.toFixed(b.digits)}${b.name ? ` ${b.name}` : ""}`;
    const T = y.length ? spec.keys.indexOf(y[0]) : 0;
    const O = _[T >= 0 ? T : 0];
    return {
      clock: range === "10min" ? i.clock : undefined,
      allowEmptyIndex: hasEvents(I),
      rawPoints: O,
      snapTime: (F, M) => eventTooltip(I, P.hitBoxes, F, M),
      option: {
        ...h,
        xAxis: timeAxis(h, range, k, p.width),
        yAxis: {
          ...h.yAxis,
          name: b.name,
          ...x,
          axisLabel: {
            ...h.yAxis.axisLabel,
            formatter: (F) => String(Number(F.toFixed(4))),
          },
        },
        legend: {
          ...h.legend,
          show: spec.keys.length > 1,
          data: spec.keys.map((F) => spec.names[F]),
        },
        series: [
          ...spec.keys.map((F, M) => {
            const R = _[M];
            const A = f ? R : segmentLine(R, N);
            return {
              id: F,
              name: spec.names[F],
              type: "line",
              data: A,
              ...lineSeriesStyle(p.color(SERIES_COLORS[F]), p, {
                width: u,
                multi: g,
              }),
              showSymbol: R.filter((tt) => tt[1] !== null).length === 1,
              symbol: "circle",
              symbolSize: 4,
              ...(M === 0 && $
                ? {
                    markLine: {
                      silent: true,
                      symbol: "none",
                      lineStyle: {
                        type: "dashed",
                        color: p.color("--warning-color"),
                      },
                      label: {
                        position: "insideStartTop",
                        color: p.color("--warning-color"),
                        fontSize: 11,
                        formatter: $.label,
                      },
                      data: [
                        {
                          yAxis: $.value / b.divisor,
                        },
                      ],
                    },
                  }
                : {}),
            };
          }),
          ...(other
            ? spec.keys.flatMap((F, M) =>
                buildSeries(
                  F,
                  spec.names[F],
                  p.color(SERIES_COLORS[F]),
                  p,
                  _[M],
                  (R) => {
                    const A = other.get(R)?.values[F];
                    if (A == null) {
                      return null;
                    }
                    return A / b.divisor;
                  },
                ),
              )
            : []),
          drawEvents(I, p, k, P),
        ],
      },
      tip: (F, M, R, A, tt) => {
        const q = F >= 0 ? _[0][F]?.[0] : undefined;
        const D = R ?? q;
        if (D === undefined) {
          return null;
        }
        if (A) {
          if (isOfflineAt(r, D)) {
            return emptyTip(D, range, "离线无数据");
          }
          if (q === undefined || (R !== undefined && Math.abs(q - R) > d)) {
            return emptyTip(D, range, "无数据");
          }
          return (
            <ChartTooltip
              inline
              title={formatTipTime(q, range)}
              rows={spec.keys.flatMap((nt, et) => {
                if (M[spec.names[nt]] === false) {
                  return [];
                }
                const X = _[et][F]?.[1];
                return [
                  {
                    name: spec.names[nt],
                    token: SERIES_COLORS[nt],
                    value: X == null ? "无数据" : E(X),
                  },
                ];
              })}
            />
          );
        }
        const H = eventAt(I, P.hitBoxes, R ?? q, tt);
        if (H) {
          const nt = i.insight ?? emptyInsight(I, range);
          return <IncidentCard model={axisFormatter(H, nt)} />;
        }
        if (q === undefined) {
          return null;
        }
        const rt = R !== undefined && Math.abs(q - R) > d;
        const ut = rt ? R : q;
        const ot = rt ? undefined : other?.get(q);
        const V = spec.keys.flatMap((nt, et) => {
          if (M[spec.names[nt]] === false) {
            return [];
          }
          const X = rt ? null : _[et][F]?.[1];
          const J = ot?.values[nt];
          return [
            {
              name: spec.names[nt],
              token: SERIES_COLORS[nt],
              value:
                X == null
                  ? "无数据"
                  : `${E(X)}${J != null ? `（${otherLabel} ${E(J / b.divisor)}）` : ""}`,
            },
          ];
        });
        const lt = !rt && i.insight ? insightAt(i.insight, spec.id, q) : [];
        const bt = i.insight ? [] : eventsNear(I, R ?? q, minGap(k));
        return (
          <MomentTip
            title={`${bucketLabel(ut, range)}${titleSuffix}`}
            synced={!!i.synced}
            rows={V}
            related={lt}
            notes={bt}
          />
        );
      },
    };
  };
}
function sparkTooltip(points, bridges, title, key, i, r) {
  return (o) => {
    const l = points.flatMap((h) => {
      if (h[1] === null) {
        return [];
      }
      return [h[1]];
    });
    const c = Math.min(...l);
    const m = Math.max(...l);
    const d = Math.max((m - c) * 0.2, key === "disk" ? 0.25 : 1);
    const min = Math.max(0, c - d);
    const token = key === "disk" ? "--warning-color" : SERIES_COLORS[key];
    const p = o.color(token);
    const v = points.at(-1)?.[0];
    return {
      clock: i ? r : undefined,
      option: {
        ...baseChartOption(o),
        legend: {
          show: false,
        },
        grid: {
          left: 2,
          right: 2,
          top: 2,
          bottom: 0,
          containLabel: false,
        },
        xAxis: {
          type: "time",
          show: false,
          min: v && i ? v - i : undefined,
          max: v,
          axisPointer: {
            show: true,
            snap: true,
            label: {
              show: false,
            },
            lineStyle: {
              color: o.color("--chart-axis-pointer"),
            },
          },
        },
        yAxis: {
          type: "value",
          show: false,
          min,
          max: Math.max(m + d, min + (key === "disk" ? 1 : 5)),
        },
        series: [
          {
            name: title,
            type: "line",
            data: points,
            ...lineSeriesStyle(p, o, true),
            showSymbol: l.length === 1,
            symbol: "circle",
            symbolSize: 4,
          },
          gapBridgeSeries(title, bridges, p, true),
        ],
      },
      tip: (h) => {
        if (points[h]) {
          return (
            <ChartTooltip
              compact
              title={BusinessTime.format(points[h][0], { second: "2-digit" })}
              rows={[
                {
                  name: title,
                  token,
                  value:
                    points[h][1] === null
                      ? "无数据"
                      : `${points[h][1].toFixed(1)}%`,
                },
              ]}
            />
          );
        }
        return null;
      },
    };
  };
}
function diskSeries(t, n, s) {
  const a = n.flatMap(({ mount, mountId, token }) => {
    const d = mountId || mount;
    const f = t.series.find((u) => (u.mountId || u.mount) === d);
    if (f) {
      return [
        {
          key: d,
          name: mount || "未知挂载点",
          data: usageHistoryPoints(f.points, t.granularity),
          legacyTimes: new Set(
            f.points.filter((u) => u.legacyCalculation).map((u) => u.t * 1000),
          ),
          token,
        },
      ];
    }
    return [];
  });
  const times = a.flatMap((l) => l.data.map((c) => c[0]));
  const i = Math.max(0, ...a.flatMap((l) => l.data.map((c) => c[1] ?? 0)));
  const r = i <= 25 ? 30 : i <= 45 ? 50 : i <= 55 ? 60 : i <= 75 ? 80 : 100;
  const o = !!s?.showLegend && a.length > 0;
  return (l) => {
    const c = baseChartOption(l);
    return {
      option: {
        ...c,
        legend: o
          ? {
              ...c.legend,
              show: true,
              type: "scroll",
              formatter: (m) => a.find((d) => d.key === m)?.name || m,
            }
          : {
              ...c.legend,
              show: false,
            },
        grid: {
          top: o ? (l.mobile ? 36 : 32) : 8,
          left: 0,
          right: 16, // 最后一个日期在图的右边线上，留半个字的宽度
          bottom: 0,
          containLabel: true,
        },
        xAxis: {
          ...c.xAxis,
          axisLabel: {
            ...c.xAxis.axisLabel,
            ...timeAxisLabel(Math.min(...times), Math.max(...times), 4),
          },
        },
        yAxis: {
          ...c.yAxis,
          name: "",
          max: r,
          interval: r <= 50 ? 10 : 20,
          axisLabel: {
            ...c.yAxis.axisLabel,
            formatter: "{value}%",
          },
        },
        series: a.map((m) => {
          const d = lineSeriesStyle(l.color(m.token), l, {
            width: 1.5,
            multi: false,
          });
          return {
            id: m.key,
            name: m.key,
            type: "line",
            data: m.data,
            ...d,
            ...(a.length > 1
              ? {
                  areaStyle: undefined,
                }
              : {}),
            emphasis: {
              focus: "series",
              lineStyle: {
                width: 2,
              },
            },
            blur: {
              lineStyle: {
                opacity: 0.15,
              },
            },
            showSymbol: m.data.filter((f) => f[1] !== null).length === 1,
            symbol: "circle",
            symbolSize: 4,
          };
        }),
      },
      tip: (m, d, f) => {
        const u = f ?? a.find((h) => d[h.key] !== false)?.data[m]?.[0];
        if (u === undefined) {
          return null;
        }
        const p = a
          .filter((h) => d[h.key] !== false)
          .flatMap((h) => {
            const y = h.data.find((g) => g[0] === u);
            if (y?.[1] == null) {
              return [];
            }
            return [
              {
                key: h.key,
                name: h.name,
                token: h.token,
                value: `${y[1].toFixed(1)}%${h.legacyTimes.has(u) ? "（旧算法）" : ""}`,
              },
            ];
          });
        const v = new Date(u).toLocaleString("zh-CN", {
          timeZone: BusinessTime.ZONE,
          ...(t.granularity === "daily"
            ? {
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }
            : {
                month: "2-digit",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              }),
        });
        return (
          <ChartTooltip
            title={
              p.length ? (
                v
              ) : (
                <>
                  {v}
                  <br />
                  无数据
                </>
              )
            }
            rows={p}
          />
        );
      },
    };
  };
}
const zoneFormats = new Map();
function zonedParts2(t, timeZone = "UTC") {
  if (!zoneFormats.has(timeZone)) {
    if (zoneFormats.size >= 16) {
      zoneFormats.clear();
    }
    zoneFormats.set(
      timeZone,
      new Intl.DateTimeFormat("zh-CN", {
        timeZone,
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZoneName: "short",
      }),
    );
  }
  return Object.fromEntries(
    zoneFormats
      .get(timeZone)
      .formatToParts(t)
      .map((s) => [s.type, s.value]),
  );
}
function trafficLabels(t, n) {
  const s = t.length ? zonedParts2(t.at(-1).start, t.at(-1).timeZone).year : "";
  return t.map((a, i) => {
    const r = zonedParts2(a.start, a.timeZone);
    const o = i ? zonedParts2(t[i - 1].start, t[i - 1].timeZone) : null;
    const l =
      o && (o.day !== r.day || o.month !== r.month || o.year !== r.year);
    return (
      (n === "hs"
        ? `${
            l
              ? `${r.month}月${r.day}日
`
              : ""
          }${r.hour}:${r.minute}`
        : n === "ds"
          ? `${r.year !== s ? `${r.year}年` : ""}${r.month}月${r.day}日`
          : `${r.year}年${r.month}月`) +
      (a.current
        ? `
累计中`
        : "")
    );
  });
}
function formatZoned(t, timeZone) {
  const s = zonedParts2(t, timeZone);
  return `${s.year}年${s.month}月${s.day}日 ${s.hour}:${s.minute} (${s.timeZoneName})`;
}
function trafficChartOption(t, n, s, a = 1024) {
  const i = bytesUnit(t, a);
  const r = trafficLabels(t, n);
  const o = ["in", "out"];
  const l = o.map((c) =>
    t.map((m) => {
      if (m[c] === null) {
        return null;
      }
      if (i.divisor === 1) {
        return m[c];
      }
      return Number((m[c] / i.divisor).toFixed(2));
    }),
  );
  return (c, m = {}) => {
    const d = baseChartOption(c);
    const length = o.filter((u, p) => m[p ? "上行" : "下行"] !== false).length;
    return {
      option: {
        ...d,
        xAxis: {
          ...d.xAxis,
          type: "category",
          data: r,
          boundaryGap: s === "bar",
          axisLabel: {
            ...d.xAxis.axisLabel,
            showMaxLabel: true,
          },
        },
        yAxis: {
          ...d.yAxis,
          name: i.name,
          ...percentAxis(
            Math.max(0, ...l.flatMap((u) => u.map((p) => p ?? 0))),
          ),
        },
        series: o.map((u, p) => ({
          name: p === 0 ? "下行" : "上行",
          type: s,
          data: l[p],
          ...(s === "line"
            ? lineSeriesStyle(
                c.color(p ? SERIES_COLORS.obw : SERIES_COLORS.ibw),
                c,
                {
                  width: 1.5,
                  multi: length > 1,
                },
              )
            : {
                itemStyle: {
                  color: c.color(p ? SERIES_COLORS.obw : SERIES_COLORS.ibw),
                },
              }),
          ...(s === "line" && length > 1 && u === "out"
            ? {
                areaStyle: undefined,
              }
            : {}),
          barMaxWidth: 18,
          connectNulls: false,
          showSymbol: l[p].filter((v) => v !== null).length === 1,
          symbol: "circle",
          symbolSize: 6,
        })),
      },
      tip: (u, p) => {
        const v = t[u];
        if (!v) {
          return null;
        }
        const h = [
          v.current ? "累计中" : "",
          v.status === "missing"
            ? "未采集到可归属该时段的流量"
            : v.status === "partial"
              ? "记录不完整"
              : v.status === "legacy" || v.estimated
                ? "旧版记录，日期按位置推算"
                : "",
          v.unattributed ? "含跨时段累计，未拆分进单段" : "",
        ].filter(Boolean);
        return (
          <ChartTooltip
            title={
              <>
                {formatZoned(v.start, v.timeZone)}
                <br />
                {"至 "}
                {formatZoned(v.end, v.timeZone)}
                <br />
                {v.timeZone || "UTC"}
                {h.length ? ` · ${h.join(" · ")}` : ""}
              </>
            }
            rows={o.flatMap((y, g) => {
              if (p[g ? "上行" : "下行"] === false) {
                return [];
              }
              return [
                {
                  name: g ? "上行" : "下行",
                  token: g ? SERIES_COLORS.obw : SERIES_COLORS.ibw,
                  value: l[g][u] === null ? "未记录" : `${l[g][u]} ${i.name}`,
                },
              ];
            })}
          />
        );
      },
    };
  };
}
function speedTone(t, speedUnit) {
  return (s) => {
    const a = speedAxisFloor(t, speedUnit);
    const i = t / a;
    const r =
      i > 0.6
        ? "--error-color"
        : i > 0.3
          ? "--warning-color"
          : "--success-color";
    return {
      option: {
        animation: !s.reducedMotion,
        animationDuration: 0,
        animationDurationUpdate: 200,
        animationEasingUpdate: "linear",
        series: [
          {
            type: "gauge",
            center: ["50%", "50%"],
            radius: "85%",
            startAngle: 210,
            endAngle: -30,
            min: 0,
            max: a,
            splitNumber: 5,
            itemStyle: {
              color: s.color(r),
            },
            progress: {
              show: true,
              width: 6,
            },
            pointer: {
              show: false,
            },
            axisLine: {
              lineStyle: {
                width: 6,
                color: [[1, s.color("--chart-axis-line")]],
              },
            },
            axisTick: {
              show: false,
            },
            splitLine: {
              show: false,
            },
            axisLabel: {
              show: false,
            },
            anchor: {
              show: false,
            },
            title: {
              show: false,
            },
            detail: {
              valueAnimation: false,
              width: "60%",
              lineHeight: 16,
              borderRadius: 4,
              offsetCenter: [0, "0%"],
              fontSize: 14,
              fontWeight: "bold",
              color: "inherit",
              formatter: (o) => `${a >= 1000 ? o.toFixed(1) : Math.round(o)}
${speedUnit === "bits" ? "Mbps" : "MB/s"}`,
            },
            data: [
              {
                value: t,
              },
            ],
          },
        ],
      },
    };
  };
}
const MAX_DISKS_UNFOLDED = 4;
const FOLDED_DISKS = 3;
const DISK_COLORS = [
  "--chart-disk-1",
  "--chart-disk-5",
  "--chart-line-6",
  "--chart-disk-6",
  "--chart-line-9",
  "--chart-text-secondary",
];
function isRootMount(t) {
  return t === "/" || /^c:[\\/]?$/i.test(t);
}
function sortMounts(t) {
  if (t.length) {
    return t
      .slice()
      .sort((s, a) => {
        const i = isRootMount(s.mount || "");
        const r = isRootMount(a.mount || "");
        if (i !== r) {
          if (i) {
            return -1;
          }
          return 1;
        }
        return (s.mount || "").localeCompare(a.mount || "", undefined, {
          numeric: true,
        });
      })
      .slice(0, DISK_COLORS.length)
      .map((s, a) => ({
        mount: s.mount || "",
        mountId: s.mountId,
        token: DISK_COLORS[a],
      }));
  }
  return [];
}
function principalFirst(t, principalId, s) {
  if (!t.length) {
    return;
  }
  const a = principalId || s;
  if (a) {
    return t.find((i) => (i.mountId || i.mount) === a);
  }
  return t.find((i) => isRootMount(i.mount || "")) ?? t[0];
}
function diskLayout(t, n, s) {
  const fold = !n && t.length > MAX_DISKS_UNFOLDED;
  const scroll = n && t.length > MAX_DISKS_UNFOLDED;
  const shown = fold && !s ? t.slice(0, FOLDED_DISKS) : t;
  const o = shown.slice(0, DISK_COLORS.length).map((l, c) => ({
    mount: l.mount || "",
    mountId: l.mountId,
    token: DISK_COLORS[c],
  }));
  return {
    fold,
    scroll,
    shown,
    charted: o,
  };
}
const DISK_KIND_NAMES = {
  boot: "启动分区",
  image: "硬盘映像",
  small: "小分区",
  dataset: "数据集",
};
// 探针没说是哪一类的算「其他」，不然会显示成 undefined
const diskKindName = (kind) =>
  typeof kind !== "string" || !kind
    ? "其他"
    : Object.prototype.hasOwnProperty.call(DISK_KIND_NAMES, kind)
      ? DISK_KIND_NAMES[kind]
      : kind;
function diskLabel(disk) {
  if (disk.pool) {
    return {
      text: `ZFS 池 ${disk.pool}`,
    };
  }
  if (disk.kind === "boot") {
    return {
      text: "启动分区",
      tip: "启动分区剩余空间不足时，内核升级可能失败",
    };
  }
  return {
    text: disk.fstype || "",
  };
}
function otherDiskSummary(other) {
  const map = new Map();
  for (const s of other) {
    map.set(diskKindName(s.kind), (map.get(diskKindName(s.kind)) ?? 0) + 1);
  }
  return [...map].map(([s, a]) => `${s} ${a}`).join("，");
}
function currentBillingCycle(node) {
  return billingCycle(node, Math.floor(Date.now() / 1000));
}
function viewFromUrl() {
  const t = new URLSearchParams(location.search).get("view");
  switch (t) {
    case "period":
      return "period";
    case "monthly":
      return "monthly";
    default:
      return null;
  }
}
function saveViewToUrl(t) {
  try {
    const n = new URL(location.href);
    if (t === "period") {
      n.searchParams.set("view", "period");
    } else {
      n.searchParams.delete("view");
    }
    history.replaceState(history.state, "", n.toString());
  } catch {}
}
function initialTrafficMode(node) {
  return trafficMode(node, viewFromUrl(), Math.floor(Date.now() / 1000));
}
function TrafficCard({ node, store }) {
  const s = useTrafficStore(store);
  const base = useByteBase();
  const [i, r] = useState(() => initialTrafficMode(node));
  const o = (x) => {
    r(x);
    saveViewToUrl(x);
  };
  useEffect(() => saveViewToUrl(i), [i]);
  const l = currentBillingCycle(node);
  const { view, summary } = trafficView(s, i);
  useEffect(() => {
    if (s.data && view !== i) {
      o(view);
    }
  }, [s.data, view, i]);
  const d = view === "period";
  const { since, notice } = detailTrafficNotes(summary);
  const p = since
    ? [`${since}统计`, notice].filter(Boolean).join("；")
    : notice;
  const v = precisionTone(summary) === "error";
  const h =
    d && summary?.period_label
      ? `当期：${summary.period_label}`
      : "切换月度/当期";
  let y = "--";
  let g = "--";
  let N = "--";
  let w = "0%";
  let b = "";
  if (summary) {
    if (summary.readState && summary.readState !== "ok") {
      y = "—";
      g = "—";
    } else {
      const x = trafficUsage(summary);
      y = x.unlimited ? "∞" : `${x.ratio}%`;
      g = <Bytes value={x.used} base={base} />;
      N = x.unlimited ? "无限制" : <Bytes value={x.limit} base={base} />;
      w = x.unlimited ? "10%" : `${x.ratio}%`;
      b = x.progressClass;
    }
  }
  const hidden = s.status !== "error";
  const _ = summary?.used_in != null && summary?.used_out != null;
  return (
    <div
      className="stat-overview-footer stat-overview-traffic-summary"
      data-traffic-summary
      aria-busy={s.status === "loading" ? "true" : "false"}
    >
      <div className="stat-overview-footer-row">
        <div className="stat-overview-traffic-period">
          <button
            id="traffic-view-toggle"
            type="button"
            className={`stat-traffic-toggle${l ? "" : " cursor-default"}`}
            data-tooltip={h}
            disabled={!l}
            onClick={() => o(i === "period" ? "monthly" : "period")}
          >
            <span id="traffic-view-toggle-text">{d ? "当期" : "月度"}</span>
            <span
              id="traffic-view-toggle-hint"
              className={`ml-0.5 opacity-70${l && !d ? "" : " hidden"}`}
            >
              ↔
            </span>
            :
          </button>
          <span
            id="monthly-percent-overview"
            className="stat-traffic-monthly-pct"
          >
            {y}
          </span>
          <span
            aria-hidden={s.status !== "loading"}
            className="stat-overview-loading"
            role="img"
            aria-label="正在加载流量"
          >
            <Icon name="loading" spin />
          </span>
          <span id="traffic-view-card-title" className="sr-only">
            {d ? "当期流量" : "月流量"}
          </span>
        </div>
        <div className="stat-overview-traffic-amount">
          <div className="flex items-center justify-end gap-1">
            <span className="whitespace-nowrap">
              <span id="monthly-used-overview" className="font-medium">
                {g}
              </span>
              {" / "}
              <span id="monthly-limit-overview">{N}</span>
            </span>
            {p ? (
              <span
                className={`-m-1.5 inline-flex cursor-help p-1.5 ${v ? "text-theme-error" : "text-theme-secondary"}`}
                tabIndex={0}
                data-tooltip={p}
                aria-label={p}
              >
                <Icon name={v ? "error" : "info"} />
              </span>
            ) : null}
          </div>
          <div
            id="monthly-traffic-direction"
            className="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 text-11 text-theme-secondary"
          >
            <span
              className="stat-flow-out inline-flex items-center gap-0.5 whitespace-nowrap"
              tabIndex={0}
              data-tooltip="上行"
            >
              <Icon name="traffic-out" />
              <span className="sr-only">上行</span>
              <span>
                {_ && summary?.readState === "ok" ? (
                  <Bytes value={summary.used_out} base={base} />
                ) : (
                  "—"
                )}
              </span>
            </span>
            <span
              className="stat-flow-in inline-flex items-center gap-0.5 whitespace-nowrap"
              tabIndex={0}
              data-tooltip="下行"
            >
              <Icon name="traffic-in" />
              <span className="sr-only">下行</span>
              <span>
                {_ && summary?.readState === "ok" ? (
                  <Bytes value={summary.used_in} base={base} />
                ) : (
                  "—"
                )}
              </span>
            </span>
          </div>
        </div>
      </div>
      <div className="stat-overview-traffic-visual">
        <div className="stat-overview-traffic-track progress-bar-bg">
          <div
            id="monthly-progress-overview"
            className={`stat-monthly-progress-bar${b ? ` ${b}` : ""}`}
            style={{
              width: w,
            }}
          />
        </div>
        <div className="stat-traffic-summary-status" hidden={hidden}>
          {s.data ? (
            <StateNote
              note="failed"
              subject="流量"
              onRetry={() => void store.refresh()}
            />
          ) : (
            <StateView
              kind="error"
              size="mini"
              title="流量加载失败"
              onRetry={() => void store.refresh()}
            />
          )}
        </div>
      </div>
    </div>
  );
}
function TrafficStatus({ store }) {
  const n = useTrafficStore(store);
  const note = n.data
    ? n.status === "loading"
      ? "updating"
      : n.status === "error"
        ? "failed"
        : null
    : null;
  return (
    <div className="stat-chart-status">
      <StateNote
        note={note}
        subject="流量"
        onRetry={() => void store.refresh()}
      />
    </div>
  );
}
const DISK_RANGES = [
  ["7d", "7天"],
  ["30d", "30天"],
  ["90d", "90天"],
  ["all", "全部"],
];
const TRAFFIC_HINT =
  "按统计时区与换日时间切分，悬浮查看起止时间；缺采集时段留空";
function ChartState({
  status,
  hasData,
  subject,
  empty,
  retry,
  className = "",
  quietUpdate = false,
  liveOnly = false,
}) {
  const c = hasData || status === "ready";
  const m = loadView(
    {
      key: "",
      dataKey: c ? "" : null,
      data: c ? hasData : null,
      loading: status === "loading",
      error: status === "error" ? subject : null,
    },
    (d) => !d,
  );
  if (m.view === "content") {
    if (!m.note || (quietUpdate && m.note === "updating")) {
      return null;
    }
    return (
      <div className={`stat-chart-status ${className}`} key="status">
        <StateNote
          note={m.note}
          subject={subject}
          onRetry={retry}
          failedText={
            quietUpdate
              ? `${subject}${liveOnly ? "加载" : "更新"}失败`
              : liveOnly
                ? `${subject}加载失败，仅显示实时数据`
                : undefined
          }
        />
      </div>
    );
  }
  if (m.view === "skeleton") {
    return (
      <div
        className={`stat-chart-state ${className}`}
        role="status"
        aria-label={`正在加载${subject}`}
        key="first"
      >
        <SkelPlotFill />
      </div>
    );
  }
  return (
    <div className={`stat-chart-state ${className}`} key="state">
      {m.view === "error" ? (
        <StateView
          kind="error"
          size={quietUpdate ? "mini" : "compact"}
          title={`${subject}加载失败`}
          onRetry={retry}
        />
      ) : (
        <StateView
          kind="empty"
          size={quietUpdate ? "mini" : "compact"}
          title={empty ?? `暂无${subject}`}
        />
      )}
    </div>
  );
}
const SHORT_RANGES = [
  ["10min", "实时"],
  ["1h", "1h"],
  ["24h", "24h"],
];
const LONG_RANGE_OPTIONS = [
  ["7d", "7天"],
  ["30d", "30天"],
  ["60d", "60天"],
];
function LongRangePicker({ range, onChange }) {
  const s = LONG_RANGE_OPTIONS.find(([a]) => a === range);
  return (
    <div
      className="ds-segmented stat-chart-toolbar-ranges"
      data-size="sm"
      role="group"
      aria-label="图表时段"
    >
      {SHORT_RANGES.map(([a, i]) => (
        <button
          type="button"
          aria-pressed={a === range}
          onClick={() => onChange(a)}
          key={a}
        >
          {i}
        </button>
      ))}
      {LONG_RANGE_OPTIONS.map(([a, i]) => (
        <button
          type="button"
          className="stat-chart-range-long"
          aria-pressed={a === range}
          onClick={() => onChange(a)}
          key={a}
        >
          {i}
        </button>
      ))}
      <label className="stat-chart-select" data-active={!!s}>
        <span>{s ? s[1] : "更多"}</span>
        <Icon name="expand" size="xs" />
        <select
          aria-label="历史时段"
          value={s ? s[0] : ""}
          onChange={(a) => onChange(a.target.value)}
        >
          <option value="" disabled>
            历史
          </option>
          {LONG_RANGE_OPTIONS.map(([a, i]) => (
            <option value={a} key={a}>
              {i}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
const RANGE_LABELS = {
  "10min": "近 10 分钟",
  "1h": "近 1 小时",
  "24h": "近 24 小时",
  "7d": "近 7 天",
  "30d": "近 30 天",
  "60d": "近 60 天",
};
const group = "stat-main";
const pointAtAll = (t) => {
  import("./stat-chart-renderer").then((n) => n.pointAt?.(group, t));
};
const syncCharts = () => {
  import("./stat-chart-renderer").then((t) => t.syncGroup?.(group));
};
function isChartTarget(t) {
  if (!t) {
    return false;
  }
  const n = Array.from(t.children).filter((a) => a instanceof HTMLElement);
  if (n.length >= 2) {
    const a = n[0].getBoundingClientRect();
    const i = n[1].getBoundingClientRect();
    if (a.width > 0 && i.width > 0) {
      return Math.abs(a.top - i.top) < 24;
    }
  }
  const s = getComputedStyle(t).gridTemplateColumns.trim();
  return !!(s && s !== "none" && s.split(/\s+(?![^(]*\))/).length >= 2);
}
const ChartLinkContext = createContext(null);
function useChartLink() {
  const t = useContext(ChartLinkContext);
  if (!t) {
    throw new Error("缺少图表关联上下文");
  }
  return t;
}
function IncidentChip({
  item,
  range,
  insight,
  pinned,
  anyPinned,
  onPinToggle,
}) {
  const o = useRef(null);
  const l = useMemo(
    () => <IncidentCard model={axisFormatter(item.incident, insight)} />,
    [item.incident, insight],
  );
  useEffect(() => {
    const o_current = o.current;
    if (o_current) {
      tooltip.setContent(o_current, {
        variant: "node",
        node: l,
      });
    }
  }, [l]);
  useEffect(() => {
    const o_current = o.current;
    return () => {
      if (o_current) {
        tooltip.clearContent(o_current);
        tooltip.close(o_current);
      }
    };
  }, []);
  return (
    <button
      ref={o}
      type="button"
      className="ds-button stat-chart-latest"
      data-variant="ghost"
      data-size="sm"
      aria-pressed={pinned}
      data-tooltip={item.text}
      data-tooltip-placement="bottom"
      onPointerEnter={(c) => {
        if (c.pointerType !== "touch" && !anyPinned) {
          pointAtAll(item.incident.focusTime);
        }
      }}
      onPointerLeave={(c) => {
        if (c.pointerType !== "touch" && !anyPinned) {
          pointAtAll(null);
        }
      }}
      onClick={(c) => {
        const o_current = o.current;
        if (o_current) {
          onPinToggle(item.incident.key, item.incident.focusTime, o_current, l);
          c.stopPropagation();
        }
      }}
    >
      <span className="stat-chart-latest__tag">最近</span>
      <span className="stat-chart-event__time">
        {formatTipTime(item.at, range)}
      </span>
      <span className="stat-chart-event__text">{item.text}</span>
    </button>
  );
}
function IncidentItem({ item, range, insight, isLatest, onSelect }) {
  const r = useRef(null);
  const o = useMemo(
    () => <IncidentCard model={axisFormatter(item.incident, insight)} />,
    [item.incident, insight],
  );
  useEffect(() => {
    const r_current = r.current;
    if (r_current) {
      tooltip.setContent(r_current, {
        variant: "node",
        node: o,
      });
    }
  }, [o]);
  useEffect(() => {
    const r_current = r.current;
    return () => {
      if (r_current) {
        tooltip.clearContent(r_current);
        tooltip.close(r_current);
      }
    };
  }, []);
  return (
    <button
      ref={r}
      type="button"
      role="menuitem"
      className="stat-chart-event-row stat-chart-event"
      data-kind={item.kind}
      data-tooltip={item.text}
      data-tooltip-placement="right"
      onPointerEnter={(l) => {
        if (l.pointerType !== "touch") {
          pointAtAll(item.incident.focusTime);
        }
      }}
      onPointerLeave={(l) => {
        if (l.pointerType !== "touch") {
          pointAtAll(null);
        }
      }}
      onClick={(l) => {
        l.stopPropagation();
        onSelect(item, o);
      }}
    >
      <span
        className="stat-chart-event-dot"
        data-kind={item.kind}
        aria-hidden="true"
      />
      <span className="stat-chart-event-row__time">
        {formatTipTime(item.at, range)}
      </span>
      <span className="stat-chart-event-row__text">{item.text}</span>
      {isLatest ? (
        <span className="stat-chart-event-row__badge">最近</span>
      ) : null}
    </button>
  );
}
function IncidentList({ events, range, insight }) {
  const [a, i] = useState(false);
  const [r, o] = useState(null);
  const l = useRef(null);
  const c = useRef(null);
  const m = useRef(null);
  usePopoverPosition(a, c, m, {
    gap: 6,
    edge: 12,
  });
  useEffect(() => {
    i(false);
    o(null);
    pointAtAll(null);
  }, [range, events]);
  useEffect(() => {
    if (!a && !r) {
      return;
    }
    const N = (b) => {
      const b_target = b.target;
      if (!(l.current?.contains(b_target) || m.current?.contains(b_target))) {
        if (a) {
          i(false);
        }
        if (r) {
          o(null);
          pointAtAll(null);
          if (c.current) {
            tooltip.close(c.current);
          }
        }
      }
    };
    const w = (b) => {
      if (b.key === "Escape") {
        if (a) {
          i(false);
        }
        if (r) {
          o(null);
          pointAtAll(null);
          if (c.current) {
            tooltip.close(c.current);
          }
        }
      }
    };
    document.addEventListener("pointerdown", N);
    document.addEventListener("keydown", w);
    return () => {
      document.removeEventListener("pointerdown", N);
      document.removeEventListener("keydown", w);
    };
  }, [a, r]);
  const { items, brief, summaryText, topKind } = useMemo(() => {
    const items_1 = [
      ...events.offline
        .filter((k) => !k.brief)
        .map((k) => ({
          at: k.from,
          kind: "offline",
          text: k.ongoing
            ? "离线中（尚未恢复）"
            : `离线 ${formatOfflineDuration(k.to - k.from)}`,
          incident: {
            type: "offline",
            key: `offline-${k.from}`,
            focusTime: Math.round((k.from + k.to) / 2),
            span: k,
          },
        })),
      ...events.reboots.map((k) => ({
        at: k,
        kind: "reboot",
        text: "节点重启",
        incident: {
          type: "reboot",
          key: `reboot-${k}`,
          focusTime: k,
          at: k,
        },
      })),
      ...events.alerts.map((k) => ({
        at: k.at,
        kind: k.level,
        text: `告警：${k.text || "资源告警"}`,
        incident: {
          type: "alert",
          key: `alert-${k.at}`,
          focusTime: k.at,
          alert: k,
        },
      })),
    ].sort((k, I) => I.at - k.at);
    const length = items_1.filter(
      (k) => k.kind === "warning" || k.kind === "critical",
    ).length;
    const length_1 = items_1.filter((k) => k.kind === "offline").length;
    const length_2 = items_1.filter((k) => k.kind === "reboot").length;
    const _ = [];
    if (length) {
      _.push(`告警 ${length}`);
    }
    if (length_1) {
      _.push(`离线 ${length_1} 次`);
    }
    if (length_2) {
      _.push(`重启 ${length_2} 次`);
    }
    const topKind_1 = items_1.some((k) => k.kind === "critical")
      ? "critical"
      : items_1.some((k) => k.kind === "warning")
        ? "warning"
        : length_1
          ? "offline"
          : "reboot";
    return {
      items: items_1,
      brief: events.offline.filter((k) => k.brief).length,
      summaryText: _.join(" · "),
      topKind: topKind_1,
    };
  }, [events]);
  const v =
    LONG_RANGES.includes(range) || range === "24h"
      ? "不到 5 分钟就恢复的掉线，长时段图上不单独标注，仅统计次数"
      : "不到 5 分钟就恢复的掉线，这里只记次数";
  if (!items.length) {
    return (
      <div
        ref={l}
        className="stat-chart-events"
        role="group"
        aria-label="这段时间发生的事"
      >
        <span className="stat-chart-calm">
          <span
            className="stat-chart-event-dot"
            data-kind="calm"
            aria-hidden="true"
          />
          <span>{brief ? "无长时离线" : `${RANGE_LABELS[range]}运行平稳`}</span>
        </span>
        {brief ? (
          <>
            <span className="stat-chart-sep" aria-hidden="true" />
            <span
              className="stat-chart-event-more stat-chart-brief"
              tabIndex={0}
              data-tooltip={v}
            >
              {"短暂掉线 "}
              {brief}
              {" 次"}
            </span>
          </>
        ) : null}
      </div>
    );
  }
  const h = items[0];
  const onPinToggle = (N, w, b, $) => {
    i(false);
    if (r === N) {
      o(null);
      pointAtAll(null);
      tooltip.close(b);
    } else {
      o(N);
      pointAtAll(w);
      tooltip.show(
        b,
        null,
        {
          variant: "node",
          node: $,
        },
        {
          placement: "bottom",
          pinned: true,
        },
      );
    }
  };
  const onSelect = (N, w) => {
    i(false);
    const c_current = c.current;
    if (c_current) {
      o(N.incident.key);
      pointAtAll(N.incident.focusTime);
      tooltip.show(
        c_current,
        null,
        {
          variant: "node",
          node: w,
        },
        {
          placement: "bottom",
          pinned: true,
        },
      );
    }
  };
  return (
    <div
      ref={l}
      className="stat-chart-events"
      role="group"
      aria-label="这段时间发生的事"
    >
      <button
        ref={c}
        type="button"
        className="ds-button stat-chart-events-trigger"
        data-size="sm"
        aria-expanded={a}
        aria-haspopup="menu"
        onClick={(N) => {
          N.stopPropagation();
          if (r) {
            o(null);
            pointAtAll(null);
            if (c.current) {
              tooltip.close(c.current);
            }
          }
          i((w) => !w);
        }}
      >
        <span
          className="stat-chart-event-dot"
          data-kind={topKind}
          aria-hidden="true"
        />
        <span>{summaryText}</span>
        <Icon name="expand" size="xs" className="stat-chart-events-caret" />
      </button>
      <span
        className="stat-chart-sep stat-chart-latest-sep"
        aria-hidden="true"
      />
      <IncidentChip
        item={h}
        range={range}
        insight={insight}
        pinned={r === h.incident.key}
        anyPinned={r !== null}
        onPinToggle={onPinToggle}
      />
      {brief ? (
        <>
          <span
            className="stat-chart-sep stat-chart-brief-sep"
            aria-hidden="true"
          />
          <span
            className="stat-chart-event-more stat-chart-brief"
            tabIndex={0}
            data-tooltip={v}
          >
            {"短暂掉线 "}
            {brief}
            {" 次"}
          </span>
        </>
      ) : null}
      {a && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={m}
              className="ds-popover stat-chart-events-menu"
              role="menu"
              aria-label={`${RANGE_LABELS[range]}异常记录`}
            >
              <div className="stat-chart-events-menu__head">
                <span className="stat-chart-events-menu__title">
                  {RANGE_LABELS[range]}异常记录
                </span>
                <span className="stat-chart-events-menu__count">
                  {"共 "}
                  {items.length}
                  {" 条"}
                </span>
              </div>
              <div className="stat-chart-events-menu__list">
                {items.map((N, w) => (
                  <IncidentItem
                    item={N}
                    range={range}
                    insight={insight}
                    isLatest={w === 0}
                    onSelect={onSelect}
                    key={N.incident.key}
                  />
                ))}
              </div>
              {brief ? (
                <div className="stat-chart-events-menu__foot">
                  {"另含 "}
                  {brief}
                  {" 次短暂掉线（不足 5 分钟，图上不单独标注）"}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
function PeakNote() {
  const { range, load } = useLive();
  if (
    !LONG_RANGES.includes(range) ||
    !load.peaks?.some((s) => s.values.cpu !== null)
  ) {
    return null;
  }
  return (
    <>
      <span
        className="stat-chart-peak-hint"
        tabIndex={0}
        data-tooltip="曲线为每小时平均值，上方浅色阴影为该小时内冲到的最高值"
      >
        <span className="stat-chart-peak-swatch" aria-hidden="true" />
        <span className="stat-chart-peak-label">含小时峰值</span>
      </span>
      <span className="stat-chart-sep stat-chart-peak-sep" aria-hidden="true" />
    </>
  );
}
function ChartToolbar() {
  const { range, setRange, load, bandwidth, extra, events } = useLive();
  const { insight } = useChartLink();
  return (
    <div className="card glass-card stat-chart-toolbar">
      <div className="stat-chart-toolbar-left">
        <IncidentList events={events} range={range} insight={insight} />
      </div>
      <div className="stat-chart-toolbar-right">
        <PeakNote />
        <LongRangePicker
          range={range}
          onChange={(l) => {
            if (l === range) {
              load.retry();
              bandwidth.retry();
              extra.retry();
            } else {
              setRange(l);
            }
          }}
        />
      </div>
    </div>
  );
}
function useReadout(t) {
  const [n, s] = useState(null);
  return [
    <div
      className="stat-chart-readout"
      data-active={n !== null ? "true" : "false"}
      aria-hidden="true"
      key="readout"
    >
      {n ?? t}
    </div>,
    s,
  ];
}
function LoadChart() {
  const { active, clock, load, range, windowMs, events } = useLive();
  const { insight, twoCol, isTwoCol, currentlyOffline } = useChartLink();
  const f = useMemo(
    () => lastLoadValue(load.rows, range, events, currentlyOffline),
    [load.rows, range, events, currentlyOffline],
  );
  const [u, p] = useReadout(f);
  const v = load.rows.some(
    (y) =>
      y.values.cpu !== null || y.values.mem !== null || y.values.swap !== null,
  );
  const h = useMemo(
    () =>
      loadChartOption(load.rows, range, windowMs, load.expectedInterval, {
        clock,
        events,
        peaks: load.peaks,
        insight,
        synced: twoCol,
      }),
    [
      load.rows,
      range,
      windowMs,
      load.expectedInterval,
      clock,
      events,
      load.peaks,
      insight,
      twoCol,
    ],
  );
  return (
    <section className="card glass-card stat-chart-card">
      <div className="stat-chart-head">
        <h3>
          <Icon name="load" />
          负载详情
        </h3>
        {u}
      </div>
      <div className="stat-chart-body">
        <LazyChart
          active={active}
          build={h}
          className="stat-main-chart"
          label="负载详情"
          group={group}
          groupEnabled={isTwoCol}
          onReadout={p}
        />
        <ChartState
          status={load.status}
          hasData={v}
          subject="负载历史"
          retry={load.retry}
          liveOnly={load.data === null}
        />
      </div>
    </section>
  );
}
function BandwidthChart() {
  const { home } = useBootstrap();
  const { active, clock, bandwidth, range, windowMs, events } = useLive();
  const { insight, twoCol, isTwoCol, currentlyOffline } = useChartLink();
  const f = useMemo(
    () =>
      lastRateValue(
        bandwidth.rows,
        range,
        home.speedUnit,
        events,
        currentlyOffline,
      ),
    [bandwidth.rows, range, home.speedUnit, events, currentlyOffline],
  );
  const [u, p] = useReadout(f);
  const v = useRef({
    range,
    stamp: "",
    maximum: 0,
    ticks: 0,
  });
  const h = Math.max(
    0,
    ...bandwidth.rows.flatMap((x) => [
      toMbps(x.values.ibw, home.speedUnit) ?? 0,
      toMbps(x.values.obw, home.speedUnit) ?? 0,
    ]),
  );
  const max = rateAxis(h, home.speedUnit).max;
  const g = bandwidth.rows.at(-1);
  const N = `${g?.time}/${g?.values.ibw}/${g?.values.obw}/${home.speedUnit}`;
  if (v.current.range !== range) {
    v.current = {
      range,
      stamp: "",
      maximum: max,
      ticks: 0,
    };
  }
  if (max > v.current.maximum || v.current.stamp !== N) {
    v.current.stamp = N;
    if (max >= v.current.maximum || ++v.current.ticks >= 6) {
      v.current.maximum = max;
      v.current.ticks = 0;
    }
  }
  const w = range === "10min" ? v.current.maximum : undefined;
  const b = useMemo(
    () =>
      bandwidthChartOption(bandwidth.rows, range, windowMs, home.speedUnit, w, {
        clock,
        events,
        peaks: bandwidth.peaks,
        insight,
        synced: twoCol,
      }),
    [
      bandwidth.rows,
      range,
      windowMs,
      home.speedUnit,
      w,
      clock,
      events,
      bandwidth.peaks,
      insight,
      twoCol,
    ],
  );
  const $ = bandwidth.rows.some(
    (x) => x.values.ibw !== null || x.values.obw !== null,
  );
  const _ =
    bandwidth.rows.length > 0 &&
    bandwidth.rows.every((x) => x.values.ibw === 0 && x.values.obw === 0);
  return (
    <section className="card glass-card stat-chart-card">
      <div className="stat-chart-head">
        <h3>
          <Icon name="network" />
          带宽监控
        </h3>
        {u}
      </div>
      <div className="stat-chart-body">
        <LazyChart
          active={active}
          build={b}
          className="stat-main-chart"
          label="带宽监控"
          group={group}
          groupEnabled={isTwoCol}
          onReadout={p}
        />
        <ChartState
          status={bandwidth.status}
          hasData={$}
          subject="带宽历史"
          retry={bandwidth.retry}
          liveOnly={bandwidth.data === null}
        />
        {_ && bandwidth.status === "ready" ? (
          <div className="stat-chart-state">当前时段无网络流量</div>
        ) : null}
      </div>
    </section>
  );
}
function ExtraChart({ title, icon, spec }) {
  const { active, clock, extra, range, windowMs, events, node } = useLive();
  const { insight, twoCol, isTwoCol, currentlyOffline } = useChartLink();
  const v = useMemo(
    () => lastSpecValue(spec, extra.rows, range, events, currentlyOffline),
    [spec, extra.rows, range, events, currentlyOffline],
  );
  const [h, y] = useReadout(v);
  const g = extra.rows.some((b) => spec.keys.some(($) => b.values[$] !== null));
  const N = useMemo(
    () => liveExtras(node.stat ? node.stat : null),
    [node.stat],
  );
  const w = useMemo(
    () =>
      extraChartOption(spec, extra.rows, range, windowMs, {
        clock,
        events,
        peaks: extra.peaks,
        insight,
        synced: twoCol,
      }),
    [
      spec,
      extra.rows,
      range,
      windowMs,
      clock,
      events,
      extra.peaks,
      insight,
      twoCol,
    ],
  );
  if (!g && !spec.keys.some((b) => N[b] !== null)) {
    return null;
  }
  return (
    <section className="card glass-card stat-chart-card">
      <div className="stat-chart-head">
        <h3>
          <Icon name={icon} />
          {title}
        </h3>
        {h}
      </div>
      <div className="stat-chart-body">
        <LazyChart
          active={active}
          build={w}
          className="stat-main-chart"
          label={title}
          group={group}
          groupEnabled={isTwoCol}
          onReadout={y}
        />
        <ChartState
          status={extra.status}
          hasData={g}
          subject={`${title}历史`}
          empty={`暂无${title}记录，采集一段时间后显示`}
          retry={extra.retry}
          liveOnly={extra.data === null}
        />
      </div>
    </section>
  );
}
const DISK_SPEC = EXTRA_SPECS.disk();
const TCP_SPEC = EXTRA_SPECS.tcp();
const TEMP_SPEC = EXTRA_SPECS.temp();
function LoadExtraChart() {
  const { node } = useLive();
  const n = node.stat ? node.stat.cpu?.cores_logical : undefined;
  const s = typeof n === "number" && n > 0 ? n : null;
  const a = useMemo(() => EXTRA_SPECS.load(s), [s]);
  return (
    <div className="stat-chart-pair stat-chart-extra">
      <ExtraChart title="平均负载" icon="activity" spec={a} />
      <ExtraChart title="硬盘读写" icon="disk" spec={DISK_SPEC} />
      <ExtraChart title="TCP 连接数" icon="connections" spec={TCP_SPEC} />
      <ExtraChart title="温度" icon="thermometer" spec={TEMP_SPEC} />
    </div>
  );
}
function ChartGrid() {
  const { home } = useBootstrap();
  const { load, bandwidth, extra, range, events, node } = useLive();
  const l = useRef(null);
  const c = useRef(null);
  const [m, d] = useState(false);
  const f = useRef(false);
  const isTwoCol = useCallback(() => isChartTarget(c.current), []);
  useEffect(() => {
    const l_current = l.current;
    if (!l_current) {
      return;
    }
    const $ = () => {
      const x = isChartTarget(c.current);
      if (x !== f.current) {
        f.current = x;
        d(x);
        syncCharts();
      }
    };
    $();
    const _ = new ResizeObserver($);
    _.observe(l_current);
    return () => _.disconnect();
  }, []);
  const p = useMemo(
    () => liveExtras(node.stat ? node.stat : null),
    [node.stat],
  );
  const currentlyOffline =
    NodeMetrics.isOffline(node.stat) || events.offline.some((b) => b.ongoing);
  const load_rows = load.rows;
  const bandwidth_rows = bandwidth.rows;
  const extra_rows = extra.rows;
  const insight = useMemo(
    () =>
      eventIndex({
        loadRows: load_rows,
        bandwidthRows: bandwidth_rows,
        extraRows: extra_rows,
        range,
        speedUnit: home.speedUnit,
        liveHasTemp: p.temp !== null,
        events,
      }),
    [
      load_rows,
      bandwidth_rows,
      extra_rows,
      range,
      home.speedUnit,
      p.temp,
      events,
    ],
  );
  const w = useMemo(
    () => ({
      insight,
      twoCol: m,
      isTwoCol,
      currentlyOffline,
    }),
    [insight, m, isTwoCol, currentlyOffline],
  );
  return (
    <ChartLinkContext.Provider value={w}>
      <div ref={l} className="stat-chart-layout mt-4">
        <ChartToolbar />
        <div ref={c} className="stat-chart-pair">
          <LoadChart />
          <BandwidthChart />
        </div>
        <LoadExtraChart />
      </div>
    </ChartLinkContext.Provider>
  );
}
function TrafficSection() {
  const { node, traffic } = useLive();
  return <TrafficCard node={node} store={traffic} />;
}
function TrafficHistory() {
  const { active, traffic } = useLive();
  const s = useTrafficStore(traffic);
  const [a, i] = useState("hs");
  const [r, o] = useState("line");
  const l = useMemo(() => trafficHistory(s.data, a), [s.data, a]);
  const c = l.some((f) => f.in !== null || f.out !== null);
  const m = useByteBase();
  const d = useMemo(() => trafficChartOption(l, a, r, m), [l, a, r, m]);
  return (
    <section className="card glass-card stat-chart-card mt-6">
      <div className="stat-chart-head stat-traffic-head">
        <h3>
          <Icon name="traffic" />
          {"流量统计 "}
          <button
            type="button"
            className="ds-button"
            data-variant="ghost"
            data-shape="square"
            data-size="sm"
            aria-label="流量历史说明"
            data-tooltip={TRAFFIC_HINT}
          >
            <Icon name="info" />
          </button>
        </h3>
        <div
          className="ds-segmented stat-chart-ranges"
          data-variant="bare"
          data-size="sm"
        >
          {[
            ["hs", "小时"],
            ["ds", "日"],
            ["ms", "月"],
          ].map(([f, u]) => (
            <button
              type="button"
              disabled={!s.data}
              aria-pressed={f === a}
              onClick={() => i(f)}
              key={f}
            >
              {u}
            </button>
          ))}
          <div
            className="ds-segmented stat-chart-types"
            data-variant="bare"
            data-size="sm"
            role="group"
            aria-label="图表类型"
          >
            {[
              ["line", "折线图", "chart-line"],
              ["bar", "柱形图", "chart-bar"],
            ].map(([f, u, p]) => (
              <button
                type="button"
                disabled={!s.data}
                aria-pressed={f === r}
                aria-label={u}
                data-tooltip={u}
                onClick={() => o(f)}
                key={f}
              >
                <span className="stat-chart-full">{u}</span>
                <Icon name={p} className="stat-chart-short" />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="stat-chart-body">
        <TrafficStatus store={traffic} />
        {c ? (
          <LazyChart
            active={active}
            build={d}
            className="stat-traffic-chart"
            label="流量统计"
          />
        ) : (
          <div className="stat-traffic-chart stat-chart-empty">
            {s.data ? (
              <StateView
                kind="empty"
                size="compact"
                title="暂无流量记录"
                reason={
                  l.length
                    ? "尚未采集到可归属这些时段的流量。"
                    : "现有流量记录没有准确时间，无法按时段绘制。"
                }
              />
            ) : s.status === "error" ? (
              <StateView
                kind="error"
                size="compact"
                title="流量加载失败"
                onRetry={() => void traffic.refresh()}
              />
            ) : (
              <SkelPlotFill />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
function useSpark(metric) {
  const n = useLive();
  const offline = NodeMetrics.isOffline(n.node.stat);
  const n_principalMount = n.principalMount;
  const source = metric === "disk" ? n.disk : n.realtime;
  const r = metric === "memory" ? "mem" : metric;
  const o = useMemo(() => {
    if (metric === "disk") {
      return principalFirst(
        n.disk.data?.series ?? [],
        n.principalId,
        n_principalMount,
      );
    }
  }, [metric, n.disk.data, n.principalId, n_principalMount]);
  const l =
    metric === "disk" ? n_principalMount || o?.mount || "" : n_principalMount;
  const { points, bridges } = useMemo(() => {
    if (metric === "disk") {
      return {
        points: usageHistoryPoints(o?.points, n.disk.data?.granularity),
        bridges: [],
      };
    }
    return seriesPoints(n.realtime.rows, r, n.realtime.expectedInterval);
  }, [
    metric,
    r,
    o,
    n.disk.data?.granularity,
    n.realtime.rows,
    n.realtime.expectedInterval,
  ]);
  const d =
    metric === "disk"
      ? `主分区 ${l || "未知"} 使用率`
      : metric === "cpu"
        ? "CPU 使用率"
        : "内存使用率";
  const caption =
    metric === "disk"
      ? `主分区 · ${DISK_RANGES.find((p) => p[0] === n.diskRange)[1]}`
      : offline
        ? "离线前记录"
        : "近10分钟";
  const description =
    metric === "disk"
      ? `主分区 ${l || "未知"} 的${n.disk.data?.granularity === "daily" ? "按日采样" : "整点采样"}记录；上方百分比为最满硬盘使用率，容量为整机合计`
      : `最近10分钟的${d}，按实际样本时间更新`;
  return {
    ...n,
    key: r,
    source,
    points,
    bridges,
    title: d,
    caption,
    description,
    offline,
  };
}
function SparkCaption({ metric }) {
  const { source, points, caption, description, offline, active } =
    useSpark(metric);
  const l = points.flatMap((f) => {
    if (f[1] === null) {
      return [];
    }
    return [f[1]];
  });
  const c = points.filter((f) => f[1] !== null).at(-1)?.[0];
  const m = [
    description,
    l.length
      ? `局部刻度：${Math.min(...l).toFixed(1)}%–${Math.max(...l).toFixed(1)}%；最后记录 ${BusinessTime.format(c, { second: "2-digit" })}`
      : "",
    offline ? "节点离线，保留已有历史记录" : "",
  ]
    .filter(Boolean)
    .join("。");
  const d = active && source.status === "loading";
  return (
    <>
      <span
        className="stat-overview-trend-caption"
        tabIndex={0}
        data-tooltip={m}
      >
        {caption}
      </span>
      <span
        className="stat-overview-loading"
        role="status"
        aria-hidden={!d}
        data-tooltip={d ? "正在加载" : undefined}
      >
        <Icon name="loading" spin />
        {d && <span className="sr-only">正在加载</span>}
      </span>
    </>
  );
}
function Spark({ metric, label }) {
  const {
    active,
    key,
    source,
    points,
    bridges,
    title,
    windowMs,
    offline,
    trendClock,
  } = useSpark(metric);
  const f = points.some((v) => v[1] !== null);
  const u = metric === "disk" ? undefined : trendClock;
  const p = useMemo(
    () =>
      sparkTooltip(
        points,
        bridges,
        title,
        key,
        metric === "disk" ? undefined : windowMs,
        u,
      ),
    [points, bridges, title, key, metric, windowMs, u],
  );
  return (
    <div
      className="stat-overview-trend stat-trend-slot"
      aria-busy={active && source.status === "loading"}
    >
      {f ? (
        <LazyChart
          active={active}
          build={p}
          compact
          className="stat-mini-chart"
          label={label}
        />
      ) : null}
      <ChartState
        className="stat-overview-trend-state"
        status={source.status}
        hasData={f}
        subject="趋势"
        empty={offline ? "离线，暂无记录" : undefined}
        retry={source.retry}
        quietUpdate
        liveOnly={source.data === null}
      />
    </div>
  );
}
function DiskPanel({ charted, total, focus }) {
  const { active, disk, diskRange, setDiskRange } = useLive();
  const showLegend = charted.length === 0;
  const c = useMemo(() => {
    if (showLegend) {
      return sortMounts(disk.data?.series ?? []);
    }
    return charted;
  }, [showLegend, charted, disk.data?.series]);
  const m = useMemo(
    () =>
      diskSeries(
        disk.data ?? {
          series: [],
        },
        c,
        {
          showLegend,
        },
      ),
    [disk.data, c, showLegend],
  );
  const d =
    disk.data?.state !== "empty" &&
    !!disk.data?.series.some(
      (v) =>
        c.some((h) => (h.mountId || h.mount) === (v.mountId || v.mount)) &&
        usageHistoryPoints(v.points, disk.data?.granularity).some(
          (h) => h[1] !== null,
        ),
    );
  const f = disk.data?.series.length ?? 0;
  const u =
    total > 0
      ? total > c.length
        ? ` · 显示列表前 ${c.length} 块`
        : ""
      : f > c.length
        ? ` · 显示前 ${c.length} 块`
        : "";
  const p = `${disk.data?.granularity === "daily" ? "按日采样" : "整点采样"}${u}`;
  return (
    <div className="stat-disk-history">
      <div className="stat-disk-history__head">
        <div className="stat-disk-history__title">
          <div className="text-sm font-medium">使用率历史</div>
          <div className="text-11 stat-metric-muted">{p}</div>
        </div>
        <div
          className="ds-segmented stat-disk-history__ranges"
          data-variant="bare"
          data-size="sm"
          role="group"
          aria-label="硬盘历史时间范围"
        >
          {DISK_RANGES.map(([v, h]) => (
            <button
              type="button"
              aria-pressed={v === diskRange}
              onClick={() => {
                if (v === diskRange) {
                  disk.retry();
                } else {
                  setDiskRange(v);
                }
              }}
              key={v}
            >
              {h}
            </button>
          ))}
        </div>
      </div>
      <div className="stat-disk-chart-body">
        {d ? (
          <LazyChart
            active={active}
            build={m}
            focus={focus}
            className="stat-disk-chart stat-disk-history__chart"
            label="使用率历史"
          />
        ) : null}
        <ChartState
          className="stat-disk-history__state"
          status={disk.status}
          hasData={d}
          subject="硬盘历史"
          retry={disk.retry}
        />
      </div>
    </div>
  );
}
function diagnosticsState(t) {
  const n = t?.state?.toLowerCase() === "supported";
  const s = (r) => {
    if (
      (typeof r === "number" || typeof r === "string") &&
      String(r).trim() !== "" &&
      Number.isFinite(Number(r)) &&
      Number(r) >= 0
    ) {
      return Number(r);
    }
    return null;
  };
  const a = (r) => {
    const o = s(r);
    if (!n || o === null) {
      return "---";
    }
    return o.toLocaleString("en-US", {
      maximumFractionDigits: 0,
    });
  };
  const i = s(t?.rate_pct);
  return {
    rate: n && i !== null ? `${i.toFixed(4)}%` : "---",
    retransmits: a(t?.retransmit_segs),
    sent: a(t?.out_segs),
    message: n
      ? ""
      : t?.state?.toLowerCase() === "unsupported"
        ? "当前机器不支持"
        : t?.state?.toLowerCase() === "unavailable"
          ? "暂未获取到数据"
          : t?.message?.trim() || "---",
  };
}
function DiagnosticsCard() {
  const { node } = useLive();
  const n = useRef(undefined);
  const s = node.stat && node.stat.diagnostics;
  if (s) {
    n.current = s.tcp_retrans;
  }
  const a = diagnosticsState(n.current);
  return (
    <section className="stat-net-summary__quality" aria-label="TCP 重传">
      <div className="stat-net-summary__rate">
        <span className="stat-net-summary__label">TCP 重传率</span>
        <span className="stat-net-summary__value">{a.rate}</span>
      </div>
      <div className="stat-net-summary__totals">
        <div>
          <span className="stat-net-summary__label">累计重传包</span>
          <span>{a.retransmits}</span>
        </div>
        <div>
          <span className="stat-net-summary__label">累计总发包</span>
          <span>{a.sent}</span>
        </div>
      </div>
      <div className="stat-net-summary__state">{a.message}</div>
    </section>
  );
}
function formatIops(iops) {
  const n = Number(iops);
  if (Number.isFinite(n)) {
    return Math.max(0, Math.floor(n)).toLocaleString();
  }
  return "---";
}
function formatPercentValue(t) {
  const n = Number(t);
  if (!Number.isFinite(n)) {
    return "---";
  }
  const s = Math.max(0, Math.min(100, n)).toFixed(1);
  if (s.endsWith(".0")) {
    return s.slice(0, -2);
  }
  return s;
}
function formatByteRate(t) {
  const n = Number(t);
  if (!Number.isFinite(n)) {
    return "---";
  }
  const s = ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"];
  let a = Math.max(0, n);
  let i = 0;
  while (a >= 1024 && i < s.length - 1) {
    a /= 1024;
    i++;
  }
  if (i === 0 || a >= 100) {
    return `${a.toFixed(0)} ${s[i]}`;
  }
  if (a >= 10) {
    return `${a.toFixed(1)} ${s[i]}`;
  }
  return `${a.toFixed(2)} ${s[i]}`;
}
function formatAwait(await_ms) {
  const n = Number(await_ms);
  if (!Number.isFinite(n)) {
    return "---";
  }
  const s = Math.max(0, n);
  if (s >= 10) {
    return `${s.toFixed(0)} ms`;
  }
  if (s >= 1) {
    return `${s.toFixed(1)} ms`;
  }
  return `${s.toFixed(2)} ms`;
}
function PrimaryRibbon() {
  return (
    <div className="absolute top-0 right-0 overflow-hidden w-16 h-16 pointer-events-none stat-device-selection-ribbon">
      <div className="stat-ribbon-primary">统计网卡</div>
    </div>
  );
}
function InfoCard({ kind, icon, label, children, muted, compact, id }) {
  return (
    <div
      id={id}
      tabIndex={compact ? 0 : undefined}
      data-tooltip={compact ? label : undefined}
      className={`stat-network-row stat-network-row--${kind}`}
    >
      <div className="flex items-center gap-2">
        <Icon name={icon} size="base" tone={muted ? "muted" : undefined} />
        <span className={compact ? "sr-only" : "text-xs text-theme-secondary"}>
          {label}
        </span>
      </div>
      {children}
    </div>
  );
}
function NetCard({ name, net, isAdmin, selected, hidden, clamped }) {
  const o = net.total?.in ?? null;
  const l = net.total?.out ?? null;
  const c = useByteBase();
  const m = (d) => {
    if (d === null) {
      return "--";
    }
    return formatBytesFixed(d, c);
  };
  return (
    <div
      data-device-name={isAdmin ? name : undefined}
      {...(hidden !== undefined
        ? {
            "data-virtual-iface": "true",
          }
        : {})}
      className={`card surface-tile overflow-hidden${hidden || clamped ? " hidden" : ""} relative`}
    >
      {selected ? <PrimaryRibbon /> : null}
      <div className="p-4">
        <div className="font-mono text-sm font-semibold stat-net-device-title mb-3">
          {maskName(name, isAdmin)}
        </div>
        <div className="stat-device-traffic grid grid-cols-2 gap-2">
          <InfoCard
            kind="in"
            icon="traffic-in"
            label="下载"
            compact
            id={isAdmin ? `net_${name}_total_in` : undefined}
          >
            <span className="network-metric stat-network-metric-strong">
              {m(o)}
            </span>
          </InfoCard>
          <InfoCard
            kind="out"
            icon="traffic-out"
            label="上传"
            compact
            id={isAdmin ? `net_${name}_total_out` : undefined}
          >
            <span className="network-metric stat-network-metric-strong">
              {m(l)}
            </span>
          </InfoCard>
          <InfoCard
            kind="total"
            icon="transfer-total"
            label="开机以来合计"
            id={isAdmin ? `net_${name}_total_all` : undefined}
          >
            <span className="network-metric stat-network-metric-strong">
              {o === null || l === null ? "--" : formatBytesFixed(o + l, c)}
            </span>
          </InfoCard>
        </div>
      </div>
    </div>
  );
}
function ConnectionsCard({ stat, isAdmin, clamped }) {
  const a = stat?.net?.connections;
  return (
    <div
      id="net-connections-card"
      className={`stat-net-connections${isAdmin ? " stat-net-connections--diagnostics" : ""} card surface-tile overflow-hidden${clamped ? " hidden" : ""}`}
    >
      <div className="stat-net-connections__body p-4">
        <h4 className="stat-net-device-title mb-3">
          {isAdmin ? "连接与重传" : "连接数"}
        </h4>
        <div className="stat-net-summary">
          <section className="stat-net-summary__counts" aria-label="连接数量">
            <div className="stat-net-summary__readings">
              <div>
                <div className="stat-net-summary__label">TCP 连接</div>
                <div className="stat-net-summary__value">
                  <span
                    id="NET_TCP_CONN_TOTAL_value"
                    className="metric-number tabular-nums"
                  >
                    {a && a.tcp_total !== undefined ? a.tcp_total : "---"}
                  </span>
                </div>
              </div>
              <div>
                <div className="stat-net-summary__label">UDP 连接</div>
                <div className="stat-net-summary__value">
                  <span
                    id="NET_UDP_CONN_TOTAL_value"
                    className="metric-number tabular-nums"
                  >
                    {a && a.udp_total !== undefined ? a.udp_total : "---"}
                  </span>
                </div>
              </div>
            </div>
            <div className="stat-net-summary__detail">
              <span className="stat-net-summary__label">已建立 / 监听</span>
              <span
                id="NET_TCP_CONN_DETAIL_value"
                className="tabular-nums whitespace-nowrap"
              >
                {a &&
                a.tcp_established !== undefined &&
                a.tcp_listen !== undefined
                  ? `${a.tcp_established}/${a.tcp_listen}`
                  : "---"}
              </span>
            </div>
          </section>
          {isAdmin ? <DiagnosticsCard /> : null}
        </div>
      </div>
    </div>
  );
}
function useElementWidth(t) {
  const [n, s] = useState(0);
  useEffect(() => {
    const t_current = t.current;
    if (!t_current) {
      return;
    }
    const i = () => {
      if (!t_current.offsetWidth) {
        return;
      }
      const length = getComputedStyle(t_current)
        .gridTemplateColumns.split(" ")
        .filter(Boolean).length;
      s(length || 1);
    };
    i();
    const r = new ResizeObserver(i);
    r.observe(t_current);
    return () => r.disconnect();
  }, [t]);
  return n;
}
const MAX_HIDDEN_NETS = 2;
function NetworkList({ stat, isAdmin }) {
  const [s, a] = useState(false);
  const [i, r] = useState(false);
  const o = useRef(null);
  const l = useElementWidth(o);
  const c = trafficSourceLabel(stat?.net?.deviceSelection, isAdmin);
  const m = useByteBase();
  const d = Object.entries(stat?.net?.devices ?? {});
  const f = d.filter(([w]) => !isVirtualIface(w));
  const u = d.filter(([w]) => isVirtualIface(w));
  const p = u.reduce((acc, [, b]) => acc + (b.total?.in || 0), 0);
  const v = u.reduce((acc, [, b]) => acc + (b.total?.out || 0), 0);
  const h = d.length ? 1 + f.length + (u.length ? 1 : 0) : 0;
  const y = l > 0 && Math.ceil(h / l) > MAX_HIDDEN_NETS;
  const g = y && !i ? l * MAX_HIDDEN_NETS : Infinity;
  const N = (w) => w >= g;
  return (
    <div className="card glass-card overflow-hidden">
      <div className="px-4 py-3 border-b border-theme-light">
        <div className="flex items-center gap-2 flex-wrap">
          <Icon name="router" size="lg" tone="accent" />
          <h3 className="text-lg font-medium text-theme-main">网络设备</h3>
          <span
            id="stat-device-selection-heading"
            className={`stat-chip stat-chip--${c.level} stat-device-selection-chip ml-auto`}
            data-tooltip="当前流量统计网卡"
          >
            <Icon name="network" className="stat-chip__icon" />
            <span className="stat-chip__text">{c.label}</span>
          </span>
        </div>
      </div>
      <div className="p-4">
        <div
          id="network-devices-table"
          ref={o}
          className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4${isAdmin ? " stat-network-devices--diagnostics" : ""}`}
        >
          <ConnectionsCard
            stat={stat}
            isAdmin={isAdmin}
            clamped={d.length > 0 && N(0)}
          />
          {d.length ? (
            <>
              {f.map(([w, b], $) => (
                <NetCard
                  name={w}
                  net={b}
                  isAdmin={isAdmin}
                  selected={c.selected.includes(w)}
                  clamped={N(1 + $)}
                  key={w}
                />
              ))}
              {u.length ? (
                <div
                  id="virtual-iface-toggle-card"
                  className={`card surface-tile overflow-hidden stat-virtual-toggle-card${N(1 + f.length) ? " hidden" : ""}`}
                  role="button"
                  tabIndex={0}
                  aria-expanded={s}
                  onClick={() => a((w) => !w)}
                  onKeyDown={(w) => {
                    if (w.key === "Enter" || w.key === " ") {
                      w.preventDefault();
                      a((b) => !b);
                    }
                  }}
                >
                  <div className="p-4 flex flex-col justify-between h-full">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-semibold text-theme-main">
                        其他网卡
                      </span>
                      <span className="text-xs stat-metric-muted">
                        {u.length}
                        {" 张"}
                      </span>
                    </div>
                    <div className="space-y-2">
                      <InfoCard kind="in" icon="traffic-in" label="下载" muted>
                        <span className="text-sm font-semibold stat-metric-muted">
                          {formatBytesFixed(p, m)}
                        </span>
                      </InfoCard>
                      <InfoCard
                        kind="out"
                        icon="traffic-out"
                        label="上传"
                        muted
                      >
                        <span className="text-sm font-semibold stat-metric-muted">
                          {formatBytesFixed(v, m)}
                        </span>
                      </InfoCard>
                      <InfoCard
                        kind="total"
                        icon="transfer-total"
                        label="开机以来合计"
                        muted
                      >
                        <span className="text-sm font-semibold stat-metric-muted">
                          {formatBytesFixed(p + v, m)}
                        </span>
                      </InfoCard>
                    </div>
                    <div
                      id="virtual-iface-toggle-hint"
                      className="stat-virtual-toggle-hint"
                    >
                      <Icon name={s ? "collapse" : "expand"} size="xs" />{" "}
                      {s ? "收起" : "展开明细"}
                    </div>
                  </div>
                </div>
              ) : null}
              {u.map(([w, b]) => (
                <NetCard
                  name={w}
                  net={b}
                  isAdmin={isAdmin}
                  selected={c.selected.includes(w)}
                  hidden={!s}
                  key={w}
                />
              ))}
            </>
          ) : (
            <StateView
              kind="empty"
              size="compact"
              title={isAdmin ? "暂无网络设备数据" : "网络设备明细仅管理员可见"}
              className="col-span-full py-8"
            />
          )}
        </div>
        {y ? (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              className="ds-button"
              aria-controls="network-devices-table"
              aria-expanded={i}
              onClick={() => r((w) => !w)}
            >
              {i ? "网络设备：收起" : `网络设备：展开（共${h}项）`}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
function DiskRow({ disk, index, token, hot, onFocus }) {
  const r = disk._idx ?? index;
  const o =
    typeof disk.percent === "number"
      ? disk.percent
      : typeof disk.used === "number" &&
          typeof disk.total === "number" &&
          disk.total > 0
        ? (disk.used / disk.total) * 100
        : null;
  const l = o !== null && Number.isFinite(o);
  const c = l ? o.toFixed(0) : null;
  const m = disk.inodes?.total ?? 0;
  const d = diskLabel(disk);
  const f = () => onFocus((token && (disk.mountId || disk.mount)) || null);
  return (
    <div
      className={`stat-disk-partition${hot ? " is-hot" : ""}`}
      data-disk-index={r}
      data-disk-pct={l ? o : 0}
      data-disk-mount={disk.mount}
      data-disk-id={disk.mountId || disk.mount}
      data-disk-tone={l ? usageLevel(o) : "ok"}
      onMouseEnter={f}
      onFocus={f}
    >
      <div className="stat-disk-partition__head">
        <div className="stat-disk-partition__identity">
          {token ? (
            <i
              className="stat-disk-swatch"
              aria-hidden="true"
              style={{
                "--disk-swatch": `var(${token})`,
              }}
            />
          ) : null}
          <strong
            className="font-mono truncate"
            tabIndex={0}
            data-tooltip={disk.mount}
          >
            {disk.mount}
          </strong>
          <span
            className="stat-metric-muted"
            {...(d.tip
              ? {
                  tabIndex: 0,
                  "data-tooltip": d.tip,
                }
              : {})}
          >
            {d.text}
          </span>
        </div>
        <span
          id={`disk_${r}_usage`}
          className="tabular-nums stat-disk-usage-text"
        >
          {c !== null ? `${c}%` : "N/A"}
        </span>
      </div>
      <div className="stat-disk-track">
        <div
          id={`disk_${r}_progress`}
          className="stat-disk-progress"
          data-pct={l ? o : 0}
          style={{
            width: c !== null ? `${c}%` : "0%",
          }}
        />
      </div>
      <div className="stat-disk-partition__capacity stat-metric-muted tabular-nums">
        <span id={`disk_${r}_detail`}>
          {l &&
          typeof disk.used === "number" &&
          typeof disk.total === "number" ? (
            <>
              <Bytes value={disk.used} />
              {" / "}
              <Bytes value={disk.total} />
            </>
          ) : (
            "N/A"
          )}
        </span>
        <span>
          {"可用 "}
          <span id={`disk_${r}_free`}>
            {Number.isFinite(disk.free) ? <Bytes value={disk.free} /> : "N/A"}
          </span>
        </span>
      </div>
      {disk.isAlert && m > 0 ? (
        <div className="stat-disk-partition__inode">
          {"inode "}
          <span id={`disk_${r}_inode_usage`} className="tabular-nums">
            {formatPercentValue(
              disk.inodes.used_percent ?? ((disk.inodes.used ?? 0) / m) * 100,
            )}
            %
          </span>{" "}
          <span id={`disk_${r}_inode_detail`} className="tabular-nums">
            {formatCompactCount(disk.inodes.used)}/{formatCompactCount(m)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
function OtherDisks({ other }) {
  const [n, s] = useState(false);
  return (
    <div className="stat-disk-other">
      <button
        type="button"
        className="stat-disk-other__toggle"
        aria-expanded={n}
        aria-controls="disk-other-list"
        onClick={() => s((a) => !a)}
      >
        <span className="stat-disk-other__label">
          {"其他挂载 "}
          <span className="stat-metric-muted tabular-nums">{other.length}</span>
        </span>
        <span className="stat-disk-other__meta stat-metric-muted">
          <span className="truncate">{otherDiskSummary(other)}</span>
          <Icon name={n ? "collapse" : "expand"} size="sm" />
        </span>
      </button>
      {n ? (
        <div id="disk-other-list" className="stat-disk-other__list">
          {other.map((a) => (
            <div
              className="stat-disk-other__item"
              key={a.mountId || `${a.kind}-${a.mount}`}
            >
              <span className="stat-disk-other__name">
                <span
                  className="font-mono truncate text-theme-main"
                  tabIndex={0}
                  data-tooltip={a.mount}
                >
                  {a.mount}
                </span>
                <span className="stat-metric-muted">
                  {diskKindName(a.kind)}
                </span>
              </span>
              <span className="tabular-nums stat-metric-muted">
                {typeof a.used === "number" && typeof a.total === "number" ? (
                  <>
                    <Bytes value={a.used} />
                    {" / "}
                    <Bytes value={a.total} />
                  </>
                ) : (
                  "N/A"
                )}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
function useWideLayout(t) {
  const [n, s] = useState(false);
  useLayoutEffect(() => {
    const t_current = t.current;
    if (!t_current) {
      return;
    }
    const i = () => {
      if (t_current.offsetWidth) {
        s(
          t_current.offsetWidth >=
            52 *
              parseFloat(getComputedStyle(document.documentElement).fontSize),
        );
      }
    };
    i();
    const r = new ResizeObserver(i);
    r.observe(t_current);
    return () => r.disconnect();
  }, [t]);
  return n;
}
function useFoldHeight(t, scroll, s) {
  const [a, i] = useState(null);
  useLayoutEffect(() => {
    const t_current = t.current;
    if (!t_current || !scroll) {
      i(null);
      return;
    }
    const o = () => {
      const c = t_current.children[MAX_DISKS_UNFOLDED];
      if (c) {
        i(
          Math.round(c.offsetTop - t_current.offsetTop + c.offsetHeight * 0.45),
        );
      }
    };
    o();
    const l = new ResizeObserver(o);
    l.observe(t_current);
    return () => l.disconnect();
  }, [t, scroll, s]);
  return a;
}
function DisksCard({ stat }) {
  const n = stat?.disksDisplay ?? [];
  const other = stat?.disksOther ?? [];
  const a = stat?.diskio?.delta;
  const hidden = !!a && typeof a === "object";
  const r = useRef(null);
  const o = useRef(null);
  const l = useWideLayout(r);
  const [c, m] = useState(false);
  const [d, f] = useState(null);
  const { fold, scroll, shown, charted } = diskLayout(n, l, c);
  const y = useFoldHeight(o, scroll, shown.length);
  const g = new Map(charted.map((b) => [b.mountId || b.mount, b.token]));
  const N = charted.map((b) => `${b.mountId || b.mount}|${b.token}`).join(`
`);
  const w = useMemo(() => charted, [N]);
  return (
    <div ref={r} className="card glass-card overflow-hidden">
      <div className="px-4 py-3 border-b border-theme-light">
        <div className="flex items-center gap-2">
          <Icon name="disk" size="lg" tone="accent" />
          <h3 className="text-lg font-medium text-theme-main">硬盘使用详情</h3>
          {stat?.disksContainerLike ? (
            <span
              className="text-theme-secondary inline-flex text-sm"
              tabIndex={0}
              aria-label="分区显示说明"
              data-tooltip="已隐藏容器的临时 / 虚拟挂载，以宿主机实际分区为准"
            >
              <Icon name="info" />
            </span>
          ) : null}
          {scroll ? (
            <span className="ml-auto text-xs stat-metric-muted tabular-nums">
              {"共 "}
              {n.length}
              {" 块"}
            </span>
          ) : null}
        </div>
      </div>
      <div className="stat-disk-layout">
        <div className="stat-disk-summary">
          <div className="stat-disk-list">
            <div
              id="disk-usage-table-main"
              ref={o}
              className={`stat-disk-partitions${scroll ? " is-scroll" : ""}${d ? " is-hovering" : ""}`}
              {...(scroll
                ? {
                    tabIndex: 0,
                    "aria-label": `硬盘列表，共 ${n.length} 块`,
                  }
                : {})}
              style={
                y
                  ? {
                      maxHeight: `${y}px`,
                    }
                  : undefined
              }
              onMouseLeave={() => f(null)}
              onBlur={() => f(null)}
            >
              {n.length ? (
                shown.map((disk, index) => (
                  <DiskRow
                    disk={disk}
                    index={index}
                    token={g.get(disk.mountId || disk.mount || "")}
                    hot={d === (disk.mountId || disk.mount)}
                    onFocus={f}
                    key={disk.mountId || disk.mount || index}
                  />
                ))
              ) : (
                <StateView
                  kind="empty"
                  size="compact"
                  title="暂无分区详情数据"
                  className="py-8"
                />
              )}
            </div>
            {fold ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  className="ds-button"
                  aria-controls="disk-usage-table-main"
                  aria-expanded={c}
                  onClick={() => m((b) => !b)}
                >
                  {c ? "硬盘：收起" : `硬盘：展开（共${n.length}块）`}
                </button>
              </div>
            ) : null}
            {other.length ? <OtherDisks other={other} /> : null}
          </div>
          <div className="stat-disk-io" data-diskio-block>
            <div className="text-xs font-medium stat-metric-muted">
              硬盘 I/O
            </div>
            <div
              className="text-xs stat-container-hint mt-1"
              data-diskio-empty
              hidden={hidden}
            >
              暂无采集数据
            </div>
            <div
              className="stat-disk-io-grid"
              data-diskio-grid
              hidden={!hidden}
            >
              <div className="stat-disk-io-cell">
                <div className="stat-metric-muted">读速度</div>
                <div
                  id="DISKIO_READ_value"
                  className="font-semibold stat-metric-value tabular-nums"
                >
                  {hidden ? formatByteRate(a.read_bytes_per_sec) : "---"}
                </div>
              </div>
              <div className="stat-disk-io-cell">
                <div className="stat-metric-muted">写速度</div>
                <div
                  id="DISKIO_WRITE_value"
                  className="font-semibold stat-metric-value tabular-nums"
                >
                  {hidden ? formatByteRate(a.write_bytes_per_sec) : "---"}
                </div>
              </div>
              <div className="stat-disk-io-cell">
                <div className="stat-metric-muted">IOPS</div>
                <div
                  id="DISKIO_IOPS_value"
                  className="font-semibold stat-metric-value tabular-nums"
                >
                  {hidden ? `${formatIops(a.iops)} iops` : "---"}
                </div>
              </div>
              <div className="stat-disk-io-cell">
                <div className="stat-metric-muted">平均延迟</div>
                <div
                  id="DISKIO_AWAIT_value"
                  className="font-semibold stat-metric-value tabular-nums"
                >
                  {hidden ? formatAwait(a.await_ms) : "---"}
                </div>
              </div>
            </div>
          </div>
        </div>
        <DiskPanel
          charted={w}
          total={n.length}
          focus={d && g.has(d) ? d : null}
        />
      </div>
    </div>
  );
}
const NetworkQualityPanel = lazy(() => import("./NetworkQualityPanel"));
function NetworkQualityTab({ sid, active }) {
  const [s, a] = useState(() => !document.hidden);
  const [i, r] = useState(() => active && !document.hidden);
  const saved = useRef(null);
  if (active && s && !i) {
    r(true);
  }
  useEffect(() => {
    const l = () => a(!document.hidden);
    const c = () => a(false);
    document.addEventListener("visibilitychange", l);
    window.addEventListener("pagehide", c);
    window.addEventListener("pageshow", l);
    return () => {
      document.removeEventListener("visibilitychange", l);
      window.removeEventListener("pagehide", c);
      window.removeEventListener("pageshow", l);
    };
  }, []);
  if (i) {
    return (
      <ErrorBoundary name="网络质量">
        <Suspense
          fallback={
            <SkelFill>
              <TabSkeleton tab="network-quality" />
            </SkelFill>
          }
        >
          <NetworkQualityPanel sid={sid} saved={saved} key={sid} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  return null;
}
function AssetValue({ billing, expireTime, initialText, className, block }) {
  const { decimalPlaces, enableAnimation } = useBootstrap().home.assetPreview;
  const CL = block ? "div" : "span";
  const [c, m] = useState(false);
  const [d, f] = useState(false);
  const u = useRef(null);
  const p = JSON.stringify(billing ?? null);
  useEffect(() => {
    const v = JSON.parse(p);
    m(false);
    f(false);
    if (!v || !v.price || !expireTime || !cycleSeconds(v, expireTime)) {
      return;
    }
    let h = false;
    const abortController = new AbortController();
    let g;
    let N;
    let w = 0;
    let b;
    (async () => {
      let _ = 1;
      if (v.currency !== "CNY") {
        if (v.manualRateCNY && v.manualRateCNY > 0) {
          _ = v.manualRateCNY;
        } else {
          try {
            g = setTimeout(() => abortController.abort(), 8000);
            const T = String(v.currency).trim().toUpperCase();
            const O = await fetchJSON(
              `/api/exchange/cny/table?bases=${encodeURIComponent(T)}`,
              {
                signal: abortController.signal,
              },
            );
            clearTimeout(g);
            _ = Number(O.rates?.[T]);
            if (!Number.isFinite(_) || _ <= 0) {
              return;
            }
          } catch {
            clearTimeout(g);
            return;
          }
        }
      }
      if (h) {
        return;
      }
      const x = pricePerSecond(v, expireTime, _);
      const k = () => remaining(expireTime, Math.floor(Date.now() / 1000));
      const I = () =>
        remainingValue(x, expireTime, Math.floor(Date.now() / 1000));
      let P = I();
      const E = () => {
        const T = MoneyFormat.formatDisplay(P, {
          digits: decimalPlaces,
        });
        if (u.current && u.current.textContent !== T) {
          u.current.textContent = T;
        }
        if (k() <= 0) {
          f(true);
        }
      };
      m(true);
      N = () => {
        if (!(document.hidden || h)) {
          P = I();
          if (enableAnimation) {
            const T = () => {
              const O = I();
              if (P > O) {
                P = Math.max(O, P - x / 60);
              }
              E();
              if (k() > 0) {
                w = requestAnimationFrame(T);
              }
            };
            T();
          } else {
            E();
            const T = () => {
              const O = I();
              const F = P;
              const M = Date.now();
              const R = () => {
                const A = Math.min((Date.now() - M) / 500, 1);
                const tt = A < 0.5 ? 2 * A * A : 1 - (-2 * A + 2) ** 2 / 2;
                P = F + (O - F) * tt;
                E();
                if (A < 1) {
                  w = requestAnimationFrame(R);
                } else {
                  P = O;
                }
              };
              R();
              if (k() > 0) {
                b = setTimeout(T, 5000);
              }
            };
            if (k() > 0) {
              b = setTimeout(T, 5000);
            }
          }
        }
      };
      N();
    })();
    const $ = () => {
      cancelAnimationFrame(w);
      clearTimeout(b);
      if (!document.hidden) {
        N?.();
      }
    };
    document.addEventListener("visibilitychange", $);
    return () => {
      h = true;
      cancelAnimationFrame(w);
      clearTimeout(b);
      clearTimeout(g);
      abortController.abort();
      document.removeEventListener("visibilitychange", $);
    };
  }, [p, expireTime, decimalPlaces, enableAnimation]);
  return (
    <CL
      id="remain-value-badge"
      className={`${c ? "" : "hidden "}${className}${d ? " opacity-50" : ""}`}
    >
      <Icon name="asset-value" className="stat-chip__icon" />
      <span id="remain-value-display" className="stat-chip__text" ref={u}>
        {initialText}
      </span>
    </CL>
  );
}
function billingCycleName(t) {
  switch (t.cycle) {
    case "monthly":
      return "月付";
    case "quarterly":
      return "季付";
    case "semiannual":
      return "半年付";
    case "yearly":
      return "年付";
    case "two_yearly":
      return "两年付";
    case "three_yearly":
      return "三年付";
    case "once":
    case "one_time":
      return "一次性";
    case "custom":
      return `自定义${t.periodDays ? ` ${t.periodDays} 天` : ""}`;
    default:
      if (t.cycle) {
        return String(t.cycle);
      }
      return "";
  }
}
// 流量上限后面写的周期。用面板算好的那个：跟随账单、没填起始日就按月，都已经算进去了
function trafficCycleSuffix(stats) {
  switch (stats?.period_type) {
    case "quarterly":
      return "/季";
    case "semiannual":
      return "/半年";
    case "yearly":
      return "/年";
    case "two_yearly":
      return "/两年";
    case "three_yearly":
      return "/三年";
    case "custom":
      return `/${stats.period_days} 天`;
    case "one_time":
      return "（累计，不清零）";
    default:
      return "/月";
  }
}
function OsBadge({ display }) {
  const n = osIconKey(display);
  return (
    <div
      id="main-system-icon-container"
      className="stat-node-summary-icon stat-system-icon-wrap"
      data-platform={display}
      data-rendered-platform={display}
    >
      {n ? (
        <img
          className="os-icon-img"
          data-os-slug={n}
          width={22}
          height={22}
          loading="eager"
          decoding="async"
          alt={display}
          data-tooltip={display}
          src={osIconUrl(n) ?? undefined}
        />
      ) : (
        <Icon name="server" />
      )}
    </div>
  );
}
function PriceItem({ item }) {
  return (
    <>
      {item.price ? (
        <>
          <span className="stat-node-summary-amount">{item.price}</span>
          {item.currency ? (
            <>
              {" "}
              <span className="stat-node-summary-currency">
                {item.currency}
              </span>
            </>
          ) : null}
        </>
      ) : null}
      {item.cycle ? (
        <>
          {" "}
          <span className="stat-node-summary-cycle">
            {billingCycleName(item)}
          </span>
        </>
      ) : null}
    </>
  );
}
function expiryDateKey(expire_time) {
  return BusinessTime.dateKey(expire_time * 1000);
}
function SpecList({ aff, node, stat }) {
  const a = [];
  const i = useByteBase();
  const r = nodeSpecs(node, stat);
  if (r.cores) {
    a.push(`${r.cores} 核`);
  }
  if (r.memory) {
    a.push(formatBytesFixed(r.memory));
  }
  if (r.disk) {
    a.push(formatBytesFixed(r.disk));
  }
  if (r.trafficLimit) {
    a.push(
      `${formatBytesFixed(r.trafficLimit, i)}${trafficCycleSuffix(node.traffic_stats)}`,
    );
  }
  const { days, hours } = r;
  const alt = node.location?.code;
  const m = alt && ["LO", "OT", "--"].includes(alt);
  return (
    <div
      className="stat-node-summary-asset bg-theme-inner"
      data-public-aff-offer
    >
      <div className="stat-aff-offer">
        <div className="stat-aff-facts min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-xs">
            <span className="font-medium text-theme-main truncate">
              {aff.merchantName}
            </span>
            {alt ? (
              <span className="stat-aff-region flex-shrink-0 text-theme-secondary">
                <span className="country-flag">
                  {m ? (
                    alt === "LO" ? (
                      <Icon name="home" />
                    ) : alt === "OT" ? (
                      <Icon name="world" />
                    ) : (
                      <Icon name="help" />
                    )
                  ) : (
                    <img
                      src={flagUrl(alt) ?? undefined}
                      alt={alt}
                      className="flag-img"
                      data-tooltip={alt}
                      loading="eager"
                      decoding="async"
                    />
                  )}
                </span>
                {node.location?.nameZh ? node.location.nameZh : null}
              </span>
            ) : null}
          </div>
          {a.length || days >= 1 || hours >= 1 ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-xs text-theme-secondary mt-0.5">
              {a.length ? (
                <span className="text-theme-secondary truncate">
                  {a.join(" · ")}
                </span>
              ) : null}
              {days >= 1 ? (
                <span className="stat-aff-stable flex-shrink-0">
                  <Icon name="stable-running" />
                  {"已稳定运行 "}
                  {days}
                  {" 天"}
                </span>
              ) : hours >= 1 ? (
                <span className="stat-aff-stable flex-shrink-0">
                  <Icon name="stable-running" />
                  {"已稳定运行 "}
                  {hours}
                  {" 小时"}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="stat-aff-money">
          <div className="stat-aff-money-copy">
            <div className="flex items-baseline justify-end gap-1 min-w-0">
              {aff.price ? (
                <span className="text-sm font-medium text-theme-main tabular-nums">
                  {aff.price}
                  {aff.currency ? ` ${aff.currency}` : ""}
                </span>
              ) : null}
              {aff.cycle ? (
                <span className="text-xs text-theme-secondary flex-shrink-0">
                  {aff.price ? "/" : ""} {billingCycleName(aff)}
                </span>
              ) : null}
            </div>
            {aff.priceAnchors?.length ? (
              <div
                className="text-11 text-theme-secondary mt-0.5 text-right truncate cursor-default"
                data-tooltip="折算含汇率换算与周期估算，仅供参考"
              >
                {aff.priceAnchors.join(" · ")}
              </div>
            ) : null}
          </div>
          <a
            href={aff.goPath}
            className="ds-button"
            data-variant="primary"
            data-size="sm"
            target="_blank"
            rel="noopener noreferrer"
          >
            购买
          </a>
        </div>
      </div>
    </div>
  );
}
function NodeHeader({
  sid,
  node,
  isAdmin,
  terminalVisible,
  showGuestRemain,
  showAdminRemain,
  onTerminal,
}) {
  const l = node.stat && typeof node.stat === "object" ? node.stat : null;
  const c = node.stat === false || l?.offline === true;
  const display = l?.host
    ? computePlatformInfo(l.host).display
    : node.platformInfo || "";
  const d = c
    ? "未知"
    : typeof l?.host?.uptime === "number"
      ? formatUptime(l.host.uptime)
      : node.uptimeDisplay || "";
  const f = protocolBadge(node.protocolBadge);
  const u = node.data?.billing ?? null;
  const p = u?.purchasePremium;
  const v = p ? MoneyFormat.formatMoney(p.amount, p.currency) : "";
  const h = l?.host?.hostname || "--";
  return (
    <section className="stat-node-summary glass-card" aria-label="节点概况">
      <div className="stat-node-summary-main">
        <OsBadge display={display} />
        <div className="stat-node-summary-copy">
          <div className="stat-node-summary-heading">
            <h1>{node.name}</h1>
            {f ? (
              <span className={`protocol-badge ${f.className}`}>{f.label}</span>
            ) : null}
          </div>
          <div className="stat-node-summary-meta">
            <span id="system-os">{display || "系统信息待上报"}</span>
            {isAdmin ? (
              <span className="stat-node-summary-host">
                <Icon name="hostname" />
                <span id="system-hostname" data-tooltip={h}>
                  {h}
                </span>
              </span>
            ) : null}
            <span className="stat-node-summary-uptime">
              <Icon name="uptime" />
              <span>
                {"运行 "}
                <span id="uptime-display">{d}</span>
              </span>
            </span>
            {!isAdmin && v ? (
              <span className="stat-node-summary-field">
                {"收机溢价 "}
                {v}
              </span>
            ) : null}
            {showGuestRemain ? (
              <AssetValue
                billing={u}
                expireTime={node.expire_time}
                initialText=""
                className="stat-chip stat-chip--warning"
              />
            ) : null}
          </div>
        </div>
        {isAdmin ? (
          <div className="stat-node-summary-actions">
            <a
              href={`/admin/servers/${encodeURIComponent(sid)}/`}
              className="ds-button"
              data-variant="ghost"
            >
              <Icon name="edit" />
              <span>编辑</span>
            </a>
            <a
              href={`/admin/stats-share-tokens?sid=${encodeURIComponent(sid)}&from=stat-detail`}
              className="ds-button"
              data-variant="ghost"
            >
              <Icon name="share" />
              <span>分享</span>
            </a>
            {terminalVisible ? (
              <button
                id="open-webssh-btn"
                onClick={onTerminal}
                data-sid={sid}
                type="button"
                className="ds-button"
                data-variant="ghost"
              >
                <Icon name="terminal" />
                <span>SSH</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {isAdmin ? (
        node.merchant?.name || u?.price || v || node.expire_time ? (
          <div
            className="stat-node-summary-asset stat-node-summary-asset--admin bg-theme-inner"
            role="group"
            aria-label="节点补充信息"
          >
            <div className="stat-node-summary-asset-details flex flex-wrap min-w-0">
              {node.merchant?.name ? (
                <div className="stat-node-summary-field stat-node-summary-field--merchant">
                  <span className="sr-only">商家</span>
                  <span
                    className="stat-node-summary-merchant"
                    tabIndex={0}
                    data-tooltip={node.merchant.name}
                  >
                    {node.merchant.name}
                  </span>
                </div>
              ) : null}
              {u?.price ? (
                <div className="stat-node-summary-fee">
                  <span className="sr-only">费用</span>
                  <span className="stat-node-summary-billing">
                    <PriceItem item={u} />
                    {node.billingPriceReference ? (
                      <span className="stat-node-summary-currency">
                        {node.billingPriceReference}
                      </span>
                    ) : null}
                  </span>
                </div>
              ) : null}
              {v ? (
                <div className="stat-node-summary-field">
                  <span className="stat-node-summary-field-label">
                    收机溢价
                  </span>
                  <span className="stat-node-summary-amount">{v}</span>
                </div>
              ) : null}
              {node.expire_time ? (
                <div className="stat-node-summary-field stat-node-summary-field--expiry">
                  <span className="stat-node-summary-field-label">到期</span>
                  <span className="stat-node-summary-date">
                    {expiryDateKey(node.expire_time)}
                  </span>
                </div>
              ) : null}
              {showAdminRemain ? (
                <AssetValue
                  billing={u}
                  expireTime={node.expire_time}
                  initialText="¥0.00"
                  className="stat-chip stat-chip--warning flex-shrink-0"
                  block
                />
              ) : null}
            </div>
          </div>
        ) : null
      ) : node.aff?.goPath ? (
        <SpecList aff={node.aff} node={node} stat={l} />
      ) : null}
    </section>
  );
}
const EMPTY_FILTER = {
  groupIds: [],
  status: "ALL",
  expiry: "",
  region: "",
  tags: [],
};
function copyFilter(t, tagsVisible) {
  return {
    groupIds: [...t.groupIds],
    status: t.status,
    expiry: t.expiry,
    region: normalizeRegion(t.region),
    tags: tagsVisible ? [...t.tags] : [],
  };
}
function groupNameOf(t, n) {
  if (!t) {
    return "";
  }
  if (n && n.size > 0) {
    for (const i of nodeGroupIds(t)) {
      const r = n.get(i);
      if (r) {
        return r;
      }
    }
  }
  const s = t.group_name ? String(t.group_name).trim() : "";
  if (s) {
    return s;
  }
  const a = nodeGroupIds(t);
  if (a.length === 1 && a[0] === "default") {
    return "默认分组";
  }
  return "";
}
function groupNames(nodes, groups) {
  const s =
    groups && groups.length > 0 ? orderGroups(groups) : groupsFromNodes(nodes);
  const map = new Map();
  for (const i of s) {
    if (!i?.id) {
      continue;
    }
    const r = String(i.name || "").trim();
    const o = i.id === "default" ? r || "默认分组" : r;
    if (o) {
      map.set(i.id, o);
    }
  }
  return map;
}
function groupOrder(t, groups) {
  const s =
    groups && groups.length > 0 ? orderGroups(groups) : groupsFromNodes(t);
  const a = [];
  const set = new Set();
  for (const r of s) {
    if (!r?.id || set.has(r.id)) {
      continue;
    }
    const o = String(r.name || "").trim();
    const l = r.id === "default" ? o || "默认分组" : o;
    if (l) {
      set.add(r.id);
      a.push({
        id: r.id,
        name: l,
        isDefault: !!(r.is_default || r.id === "default"),
      });
    }
  }
  return a;
}
function filteredSequence(t, nodes, filter, a) {
  const i = copyFilter(filter, a.tagsVisible);
  const r = t.filter((w) => !!nodes[w]);
  const sequence = r.filter((w) => matchesFilters(nodes[w], i, a.nowSec));
  const l = {
    ...i,
    status: "ALL",
  };
  let all = 0;
  let online = 0;
  for (const w of r) {
    const b = nodes[w];
    if (matchesFilters(b, l, a.nowSec)) {
      all++;
      if (isNodeOnline(b)) {
        online++;
      }
    }
  }
  const d = {
    ...i,
    groupIds: [],
  };
  const f = groupOrder(nodes, a.groups);
  const map = new Map();
  const map_1 = new Map();
  for (const w of r) {
    const b = nodes[w];
    const $ = nodeGroupIds(b);
    const _ = matchesFilters(b, d, a.nowSec);
    for (const x of $) {
      map.set(x, (map.get(x) ?? 0) + 1);
      if (_) {
        map_1.set(x, (map_1.get(x) ?? 0) + 1);
      }
    }
  }
  const groups = f
    .map((w) => ({
      ...w,
      total: map.get(w.id) ?? 0,
      matched: map_1.get(w.id) ?? 0,
    }))
    .filter((w) => w.total > 0 || i.groupIds.includes(w.id));
  const h = {
    ...i,
    region: "",
  };
  const map_2 = new Map();
  for (const w of r) {
    const b = nodes[w];
    const code = normalizeRegion(nodeRegion(b));
    if (!code || code === "UNKNOWN") {
      continue;
    }
    let _ = map_2.get(code);
    if (!_) {
      _ = {
        code,
        name: regionName(code),
        shortName: regionShortName(code),
        flag: isoCountryCode(code),
        total: 0,
        matched: 0,
      };
      map_2.set(code, _);
    }
    _.total++;
    if (matchesFilters(b, h, a.nowSec)) {
      _.matched++;
    }
  }
  if (i.region && !map_2.has(i.region)) {
    map_2.set(i.region, {
      code: i.region,
      name: regionName(i.region),
      shortName: regionShortName(i.region),
      flag: isoCountryCode(i.region),
      total: 0,
      matched: 0,
    });
  }
  const regions = [...map_2.values()].sort(
    (w, b) => b.total - w.total || w.code.localeCompare(b.code),
  );
  const tags = [];
  if (a.tagsVisible) {
    const w = {
      ...i,
      tags: [],
    };
    const b = new Map();
    for (const $ of r) {
      const _ = nodes[$];
      const x = new Set(nodeTags(_));
      if (x.size === 0) {
        continue;
      }
      const k = matchesFilters(_, w, a.nowSec);
      for (const I of x) {
        let P = b.get(I);
        if (!P) {
          P = {
            name: I,
            total: 0,
            matched: 0,
          };
          b.set(I, P);
        }
        P.total++;
        if (k) {
          P.matched++;
        }
      }
    }
    for (const $ of i.tags) {
      if (!b.has($)) {
        b.set($, {
          name: $,
          total: 0,
          matched: 0,
        });
      }
    }
    tags.push(
      ...[...b.values()].sort(
        ($, _) => _.total - $.total || $.name.localeCompare(_.name, "zh-CN"),
      ),
    );
  }
  return {
    sequence,
    statusCounts: {
      all,
      online,
      offline: all - online,
    },
    groups,
    regions,
    tags,
  };
}
function searchSequence(sequence, nodes, s, tagsVisible, i) {
  const r = s.trim().toLowerCase();
  if (r) {
    return sequence.filter((o) => {
      const l = nodes[o];
      if (!l) {
        return false;
      }
      const c = normalizeRegion(nodeRegion(l));
      const m = c ? regionName(c) : "";
      const d = c ? regionShortName(c) : "";
      const u =
        (i
          ? nodeGroupIds(l)
              .map((h) => i.get(h) || "")
              .filter(Boolean)
              .join(" ")
          : "") || groupNameOf(l);
      const p = tagsVisible ? nodeTags(l).join(" ") : "";
      return `${l.name || ""} ${c} ${m} ${d} ${u} ${p}`
        .toLowerCase()
        .includes(r);
    });
  }
  return sequence;
}
function neighborSid(sequence, sid, s) {
  if (sequence.length === 0) {
    return null;
  }
  const a = sequence.indexOf(sid);
  if (a >= 0) {
    const i = a + s;
    if (i >= 0 && i < sequence.length) {
      return sequence[i];
    }
    return null;
  }
  if (s > 0) {
    return sequence[0];
  }
  return sequence[sequence.length - 1];
}
function normalizeTab(t, n = "") {
  if (t) {
    if (t.toLowerCase() === "terminal") {
      return "status";
    }
    return t;
  }
  const s = n.replace(/^#/, "").split("/")[0]?.trim() || "";
  if (!s || s.toLowerCase() === "terminal") {
    return "status";
  }
  return s;
}
function saveLastTab(t, n) {
  if (typeof sessionStorage === "undefined") {
    return;
  }
  const s = encodeURIComponent(t);
  for (const pathname of [`/stats/${s}/`, `/stats/${s}`]) {
    const i = Preferences.deviceDefinition("nodeTab", {
      pathname,
    });
    if (i?.key) {
      try {
        sessionStorage.setItem(i.key, n);
      } catch {}
    }
  }
}
function statHref(t, n = "", s = "", activeTab) {
  const r =
    new URLSearchParams(s).get("nlx_theme") === "off" ? "?nlx_theme=off" : "";
  const o = normalizeTab(activeTab, n);
  let l = "";
  if (o !== "status") {
    if (activeTab) {
      l = n.startsWith(`#${o}`) ? n : `#${o}`;
    } else {
      l = n;
    }
  }
  return `/stats/${encodeURIComponent(t)}/${r}${l}`;
}
function activeFilterCount(filter, tagsVisible) {
  let s = 0;
  if (filter.status !== "ALL") {
    s++;
  }
  if (filter.groupIds.length > 0) {
    s++;
  }
  if (filter.region !== "") {
    s++;
  }
  if (tagsVisible && filter.tags.length > 0) {
    s++;
  }
  if (filter.expiry !== "") {
    s++;
  }
  return s;
}
const SWITCHER_TTL = 30000;
const SWITCHER_TIMEOUT = 8000;
const SORT_PREF = "home.sort";
const SORT_KEY = Preferences.deviceDefinition("homeSort").key;
let filtersReady = false;
let switcherStale = true;
let switcherUsers = 0;
let orderRequest = null;
let groupsRequest = null;
let switcherState = {
  status: "idle",
  refreshFailed: false,
  rawOrder: [],
  nodes: {},
  groups: null,
  fetchedAt: 0,
  groupsFetchedAt: 0,
  filter: {
    ...EMPTY_FILTER,
  },
};
const switcherListeners = new Set();
function notifySwitcher() {
  for (const t of switcherListeners) {
    t();
  }
}
function setSwitcherState(t) {
  switcherState = {
    ...switcherState,
    ...t,
  };
  notifySwitcher();
}
function readDeviceSort() {
  try {
    return Preferences.normalize(
      SORT_PREF,
      JSON.parse(localStorage.getItem(SORT_KEY) || "null"),
    );
  } catch {
    return null;
  }
}
function resolveSort(t) {
  const site = Preferences.normalize(
    SORT_PREF,
    t.preferences?.site?.[SORT_PREF],
  );
  const account = t.viewer.admin
    ? (t.preferences?.account?.[SORT_PREF] ?? null)
    : null;
  return Preferences.resolve(
    SORT_PREF,
    {
      account,
      device: readDeviceSort(),
      site,
    },
    {
      admin: t.viewer.admin,
    },
  ).value;
}
function sortedOrder(t, rawOrder, nodes) {
  const a = resolveSort(t);
  if (
    (a.type === "default" && a.direction === "desc") ||
    a.type === "latency" ||
    a.type === "packet-loss"
  ) {
    return rawOrder;
  }
  return sortNodes(
    rawOrder,
    nodes,
    a,
    t.home.offlineNodesLast,
    {},
    Math.floor(Date.now() / 1000),
  );
}
function retainSwitcher() {
  switcherUsers++;
}
function releaseSwitcher() {
  switcherUsers = Math.max(0, switcherUsers - 1);
  if (!(
    typeof location !== "undefined" &&
    /^\/stats\/[^/?#]+/.test(location.pathname)
  )) {
    switcherStale = true;
  }
  if (switcherUsers === 0) {
    orderRequest?.abort();
    groupsRequest?.abort();
  }
}
function markSwitcherStale() {
  if (
    typeof location !== "undefined" &&
    !/^\/stats\/[^/?#]+/.test(location.pathname)
  ) {
    switcherStale = true;
  }
}
function initSwitcher(t) {
  if (!switcherStale) {
    return;
  }
  switcherStale = false;
  if (!filtersReady) {
    initFilters(t.home.view);
    filtersReady = true;
  }
  const filter = copyFilter(filterActions.get(), t.home.tagsVisible);
  switcherState = {
    ...switcherState,
    filter,
  };
}
function loadOrder(t = false) {
  const n =
    switcherState.status === "ready" &&
    Date.now() - switcherState.fetchedAt < SWITCHER_TTL;
  if (!t && (n || switcherState.status === "denied")) {
    return Promise.resolve();
  }
  if (orderRequest) {
    return orderRequest.promise;
  }
  if (switcherState.rawOrder.length === 0) {
    setSwitcherState({
      status: "loading",
      refreshFailed: false,
    });
  } else if (switcherState.refreshFailed) {
    setSwitcherState({
      refreshFailed: false,
    });
  }
  const abortController = new AbortController();
  const a = setTimeout(() => abortController.abort(), SWITCHER_TIMEOUT);
  const i = () => {
    clearTimeout(a);
    orderRequest = null;
  };
  const r = () => {
    clearTimeout(a);
    abortController.abort();
    orderRequest = null;
  };
  const o = fetchJSON("/api/allnode_status?view=home", {
    signal: abortController.signal,
  })
    .then((l) => {
      if (abortController.signal.aborted) {
        return;
      }
      const nodes = l?.data && typeof l.data === "object" ? l.data : {};
      const rawOrder = Array.isArray(l?.order)
        ? l.order.filter((d) => !!nodes[d])
        : Object.keys(nodes);
      setSwitcherState({
        status: "ready",
        refreshFailed: false,
        rawOrder,
        nodes,
        fetchedAt: Date.now(),
      });
    })
    .catch((l) => {
      if (abortController.signal.aborted) {
        return;
      }
      const c = l instanceof HttpError ? l.status : l?.status;
      if ((c === 401 || c === 403) && saidByPanel(l)) {
        setSwitcherState({
          status: "denied",
          refreshFailed: false,
        });
        return;
      }
      if (switcherState.rawOrder.length === 0) {
        setSwitcherState({
          status: "error",
          refreshFailed: false,
        });
      } else {
        setSwitcherState({
          refreshFailed: true,
        });
      }
    })
    .finally(i);
  orderRequest = {
    promise: o,
    abort: r,
  };
  return o;
}
function loadGroups(t = false) {
  const n =
    switcherState.groups !== null &&
    Date.now() - switcherState.groupsFetchedAt < SWITCHER_TTL;
  if (!t && (n || switcherState.status === "denied")) {
    return Promise.resolve();
  }
  if (groupsRequest) {
    return groupsRequest.promise;
  }
  const abortController = new AbortController();
  const a = setTimeout(() => abortController.abort(), SWITCHER_TIMEOUT);
  const i = () => {
    clearTimeout(a);
    groupsRequest = null;
  };
  const r = () => {
    clearTimeout(a);
    abortController.abort();
    groupsRequest = null;
  };
  const o = fetchJSON("/api/groups", {
    signal: abortController.signal,
  })
    .then((l) => {
      if (!(
        abortController.signal.aborted ||
        !l?.success ||
        !Array.isArray(l.data)
      )) {
        setSwitcherState({
          groups: orderGroups(l.data),
          groupsFetchedAt: Date.now(),
        });
      }
    })
    .catch(() => {})
    .finally(i);
  groupsRequest = {
    promise: o,
    abort: r,
  };
  return o;
}
const switcherActions = {
  setStatus(t) {
    setSwitcherState({
      filter: {
        ...switcherState.filter,
        status: t,
      },
    });
  },
  toggleGroup(t) {
    if (!t || t === "__all__") {
      setSwitcherState({
        filter: {
          ...switcherState.filter,
          groupIds: [],
        },
      });
      return;
    }
    const n =
      switcherState.filter.groupIds.length === 1 &&
      switcherState.filter.groupIds[0] === t;
    setSwitcherState({
      filter: {
        ...switcherState.filter,
        groupIds: n ? [] : [t],
      },
    });
  },
  toggleRegion(t) {
    const region = !t || switcherState.filter.region === t ? "" : t;
    setSwitcherState({
      filter: {
        ...switcherState.filter,
        region,
      },
    });
  },
  toggleTag(t) {
    if (!t || t === "__all__") {
      setSwitcherState({
        filter: {
          ...switcherState.filter,
          tags: [],
        },
      });
      return;
    }
    const n =
      switcherState.filter.tags.length === 1 &&
      switcherState.filter.tags[0] === t;
    setSwitcherState({
      filter: {
        ...switcherState.filter,
        tags: n ? [] : [t],
      },
    });
  },
  reset() {
    setSwitcherState({
      filter: {
        ...EMPTY_FILTER,
      },
    });
  },
};
function useSwitcher() {
  return useSyncExternalStore(
    (t) => {
      switcherListeners.add(t);
      return () => switcherListeners.delete(t);
    },
    () => switcherState,
  );
}
function LiveSpeed() {
  const { home } = useBootstrap();
  const { active, node } = useLive();
  const a =
    node.stat && !NodeMetrics.isOffline(node.stat)
      ? node.stat.net?.delta
      : undefined;
  const i = speedMbps(a?.in, a?.out, home.speedUnit);
  const r = useMemo(() => speedTone(i, home.speedUnit), [i, home.speedUnit]);
  return (
    <LazyChart
      active={active}
      build={r}
      className="stat-overview-speed-gauge"
      label="网络流量"
    />
  );
}
const RING_OUTER = 201.06;
const RING_INNER = 125.66;
function ringOffset(t, offline, s) {
  return s * (1 - (offline || t === null ? 0 : Math.min(t, 100) / 100));
}
function RingValue({ value, offline }) {
  if (offline) {
    return <>离线</>;
  }
  if (value === null) {
    return <>--</>;
  }
  return (
    <>
      {value.toFixed(0)}
      <span className="stat-metric-unit-inline">%</span>
    </>
  );
}
function Ring({ className, offset, id, label, labelClass, inner }) {
  return (
    <div className="chart-container" aria-hidden="true">
      <svg viewBox="0 0 80 80" className="transform -rotate-90">
        <circle
          cx="40"
          cy="40"
          r="32"
          strokeWidth="5"
          stroke="currentColor"
          fill="none"
          className="stat-ring-track"
        />
        <circle
          cx="40"
          cy="40"
          r="32"
          strokeWidth="5"
          stroke="currentColor"
          fill="none"
          className={className}
          strokeDasharray="201.06"
          strokeDashoffset={offset}
          strokeLinecap="round"
          id={id}
        />
        {inner}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={`stat-ring-label ${labelClass}`}>{label}</span>
      </div>
    </div>
  );
}
function loadText(stat) {
  const n = loadSummary(stat);
  return (
    n ||
    (Array.isArray(stat.load) && stat.load.length >= 3
      ? `Load ${stat.load.map((s) => Number(s).toFixed(2)).join(" ")}`
      : "")
  );
}
function GaugeRow({ stat, offline, isAdmin, trafficSummary, speedUnit }) {
  const r = stat?.cpu ?? {};
  const o = stat?.mem?.virtual;
  const l = stat?.mem?.swap;
  const c = stat?.diskSummary;
  const m = stat?.disksDisplay?.[0];
  const d = NodeMetrics.cpuPercent(r);
  const f =
    NodeMetrics.nonNegativeNumber(r.cores_logical) ??
    (Array.isArray(r.single) ? r.single.length : null);
  const u =
    typeof r.model === "string" && r.model.trim() ? r.model : "型号待上报";
  const p = NodeMetrics.capacityPercent(o);
  const v = (NodeMetrics.nonNegativeNumber(l?.total) ?? 0) > 0;
  const h = v ? NodeMetrics.capacityPercent(l) : null;
  const { percent, heading, tone } = NodeMetrics.diskOverview(stat);
  const w = !!stat && !offline;
  const b = w ? loadText(stat) : "";
  const $ = w ? sensorSummary(stat) : "";
  const _ = w ? stat.net?.delta : undefined;
  const x = formatSpeed(_ ? Math.max(0, Number(_.in) || 0) : 0, speedUnit);
  const k = formatSpeed(_ ? Math.max(0, Number(_.out) || 0) : 0, speedUnit);
  const I = trafficSourceLabel(stat?.net?.deviceSelection, isAdmin);
  return (
    <div
      className="overview-cards-container"
      data-node-offline={offline ? "true" : "false"}
    >
      <div className="card glass-card" data-overview-metric="cpu">
        <div className="stat-overview-card-body">
          <div className="stat-overview-card-heading">
            <span className="stat-overview-icon stat-overview-icon--cpu">
              <Icon name="cpu" />
            </span>
            <span className="stat-overview-heading">处理器</span>
            <span className="stat-overview-capacity" id="cpu-cores-overview">
              {f && f > 0 ? `${f} 核心` : "--"}
            </span>
          </div>
          <div className="stat-overview-metric-content">
            <div className="stat-overview-metric-copy">
              <div className="stat-overview-value" id="cpu-percent-overview">
                <RingValue value={d} offline={offline} />
              </div>
              <div
                id="cpu-model-overview"
                className="stat-overview-description stat-overview-model"
                tabIndex={0}
                data-tooltip={u}
              >
                {u}
              </div>
            </div>
            <Ring
              className="stat-ring-cpu"
              id="cpu-progress-circle"
              offset={ringOffset(d, offline, RING_OUTER)}
              label="CPU"
              labelClass="stat-ring-label--cpu"
            />
          </div>
          <div className="stat-overview-footer">
            <div className="stat-overview-footer-row">
              <span className="inline-flex items-center gap-1">
                <SparkCaption metric="cpu" />
              </span>
              <div className="stat-cpu-diagnostics">
                <span id="cpu-loadavg-overview" className={b ? "" : "hidden"}>
                  {b}
                </span>
                <span id="cpu-temp-fan-overview" className={$ ? "" : "hidden"}>
                  {$}
                </span>
              </div>
            </div>
            <Spark metric="cpu" label="CPU 使用率趋势" />
          </div>
        </div>
      </div>
      <div className="card glass-card" data-overview-metric="memory">
        <div className="stat-overview-card-body">
          <div className="stat-overview-card-heading">
            <span className="stat-overview-icon stat-overview-icon--memory">
              <Icon name="memory" />
            </span>
            <span className="stat-overview-heading">内存</span>
            <span className="stat-overview-capacity">
              {"总量 "}
              <span id="mem-total-overview">
                {offline ||
                !((NodeMetrics.nonNegativeNumber(o?.total) ?? 0) > 0) ? (
                  "--"
                ) : (
                  <Count value={o.total} />
                )}
              </span>
            </span>
          </div>
          <div className="stat-overview-metric-content">
            <div className="stat-overview-metric-copy">
              <div className="stat-overview-value-row">
                <span className="stat-overview-value" id="mem-percent-overview">
                  <RingValue value={p} offline={offline} />
                </span>
                <span className="stat-tag-ram">RAM</span>
              </div>
              <div className="stat-overview-description">
                {"已用 "}
                <span id="mem-detail-overview">
                  {offline ? "--" : <Count value={o?.used} />}
                </span>
              </div>
              <div
                className="stat-overview-swap"
                data-overview-swap
                hidden={!v}
              >
                <span className="stat-tag-swap">Swap</span>
                <span id="swap-percent-overview" className="tabular-nums">
                  {offline || h === null ? "--" : `${h.toFixed(0)}%`}
                </span>
                <span id="swap-detail-overview">
                  {offline || !v ? (
                    "--"
                  ) : (
                    <>
                      <Count value={l.used} />
                      {" / "}
                      <Count value={l.total} />
                    </>
                  )}
                </span>
              </div>
            </div>
            <Ring
              className="stat-ring-ram"
              id="mem-progress-circle"
              offset={ringOffset(p, offline, RING_OUTER)}
              label="RAM"
              labelClass="stat-ring-label--ram"
              inner={
                <g data-overview-swap-ring className={v ? undefined : "hidden"}>
                  <circle
                    cx="40"
                    cy="40"
                    r="20"
                    strokeWidth="4"
                    stroke="currentColor"
                    fill="none"
                    className="stat-ring-track--inner"
                  />
                  <circle
                    cx="40"
                    cy="40"
                    r="20"
                    strokeWidth="4"
                    stroke="currentColor"
                    fill="none"
                    className="stat-ring-swap"
                    strokeDasharray="125.66"
                    strokeDashoffset={ringOffset(h, offline, RING_INNER)}
                    strokeLinecap="round"
                    id="swap-progress-circle"
                  />
                </g>
              }
            />
          </div>
          <div className="stat-overview-footer">
            <div className="stat-overview-footer-row">
              <span className="inline-flex items-center gap-1">
                <SparkCaption metric="memory" />
              </span>
              <span className="stat-overview-available">
                {"可用 "}
                <span id="mem-available-overview">
                  {offline ? "--" : <Count value={o?.available} />}
                </span>
              </span>
            </div>
            <Spark metric="memory" label="内存使用率趋势" />
          </div>
        </div>
      </div>
      <div
        className="card glass-card"
        data-overview-metric="disk"
        data-disk-tone={offline ? "" : tone}
      >
        <div className="stat-overview-card-body">
          <div className="stat-overview-card-heading">
            <span className="stat-overview-icon stat-overview-icon--disk">
              <Icon name="disk" />
            </span>
            <span
              className="stat-overview-heading truncate"
              tabIndex={0}
              data-tooltip={heading}
            >
              {heading}
            </span>
            <span className="stat-overview-capacity">
              {"整机合计 "}
              <span id="disk-total-overview">
                {offline ||
                !((NodeMetrics.nonNegativeNumber(c?.total) ?? 0) > 0) ? (
                  "--"
                ) : (
                  <Count value={c.total} />
                )}
              </span>
            </span>
          </div>
          <div className="stat-overview-metric-content">
            <div className="stat-overview-metric-copy">
              <div className="stat-metric-muted">最满盘使用率</div>
              <div className="stat-overview-value" id="disk-percent-overview">
                <RingValue value={percent} offline={offline} />
              </div>
              <div className="stat-overview-description">
                {"整机已用 "}
                <span id="disk-detail-overview">
                  {offline ? "--" : <Count value={c?.used} />}
                </span>
              </div>
            </div>
            <Ring
              className="stat-ring-disk"
              offset={ringOffset(percent, offline, RING_OUTER)}
              label="DISK"
              labelClass="stat-ring-label--disk"
            />
          </div>
          <div className="stat-overview-footer">
            <div className="stat-overview-footer-row">
              <span className="inline-flex items-center gap-1">
                <SparkCaption metric="disk" />
              </span>
              <div className="stat-overview-inodes">
                <span>主inode:</span>
                <span
                  id="DISK_INODES_overview_value"
                  className="font-semibold tabular-nums"
                >
                  {(m?.inodes?.total ?? 0) > 0
                    ? `${formatPercentValue(m.inodes.used_percent ?? ((m.inodes.used ?? 0) / m.inodes.total) * 100)}%`
                    : "不适用"}
                </span>
                <span
                  id="DISK_INODES_overview_detail"
                  className="font-medium tabular-nums"
                >
                  {(m?.inodes?.total ?? 0) > 0
                    ? `${formatCompactCount(m.inodes.used)}/${formatCompactCount(m.inodes.total)}`
                    : ""}
                </span>
              </div>
            </div>
            <Spark
              metric="disk"
              label="主分区使用率历史"
              extra={{
                "data-principal-mount": m?.mount || "",
                "data-offline": offline ? "true" : "false",
              }}
            />
          </div>
        </div>
      </div>
      <div
        className="card glass-card stat-overview-network"
        data-overview-metric="network"
      >
        <div className="stat-overview-card-body">
          <div className="stat-overview-card-heading">
            <span className="stat-overview-icon stat-overview-icon--network">
              <Icon name="network" />
            </span>
            <span className="stat-overview-heading">网络流量</span>
            <span
              id="stat-device-selection-overview"
              className={`stat-chip stat-chip--${I.level} stat-device-selection-chip`}
              tabIndex={0}
              data-tooltip="当前流量统计网卡"
            >
              <Icon name="network" className="stat-chip__icon" />
              <span className="stat-chip__text">{I.label}</span>
            </span>
          </div>
          <div className="stat-overview-speed-layout">
            <div className="stat-overview-speed-values">
              <div className="stat-network-row stat-network-row--in">
                <Icon name="traffic-in" />
                <span
                  id="NET_IN_overview"
                  className="stat-overview-speed stat-metric-value"
                >
                  <span
                    id="NET_IN_overview_value"
                    className="metric-number tabular-nums"
                  >
                    {x.value}
                  </span>
                  <span
                    id="NET_IN_overview_unit"
                    className="metric-unit metric-unit-compact"
                  >
                    {x.unit}
                  </span>
                </span>
              </div>
              <div className="stat-network-row stat-network-row--out">
                <Icon name="traffic-out" />
                <span
                  id="NET_OUT_overview"
                  className="stat-overview-speed stat-metric-value"
                >
                  <span
                    id="NET_OUT_overview_value"
                    className="metric-number tabular-nums"
                  >
                    {k.value}
                  </span>
                  <span
                    id="NET_OUT_overview_unit"
                    className="metric-unit metric-unit-compact"
                  >
                    {k.unit}
                  </span>
                </span>
              </div>
            </div>
            <LiveSpeed />
          </div>
          {trafficSummary}
        </div>
      </div>
    </div>
  );
}
const EXPIRY_LABELS = {
  expired: "已到期",
  3: "3 天内到期",
  7: "7 天内到期",
  30: "30 天内到期",
};
function isModifiedClick(t) {
  return t.button !== 0 || t.metaKey || t.ctrlKey || t.shiftKey || t.altKey;
}
function NodeSwitcher({ sid, name, activeTab, offline, countryCode }) {
  const r = useBootstrap();
  const { viewer, stat, home } = r;
  const m =
    viewer.admin ||
    (stat.guestDetailEnabled !== false && viewer.access?.kind !== "share");
  if (m) {
    initSwitcher(r);
  }
  const d = useSwitcher();
  const [f, u] = useState(false);
  const [p, v] = useState("");
  const [h, y] = useState(null);
  const [g, N] = useState(0);
  const [w, b] = useState(false);
  const $ = useRef(null);
  const _ = useRef(null);
  const x = useRef(null);
  const k = useRef(null);
  useEffect(() => {
    retainSwitcher();
    if (m) {
      loadOrder(false);
    }
    return () => releaseSwitcher();
  }, [m]);
  useEffect(() => {
    if (m && d.filter.groupIds.length > 0) {
      loadGroups(false);
    }
  }, [m, d.filter.groupIds.length]);
  const I = useMemo(() => {
    if (d.rawOrder.length > 0) {
      return sortedOrder(r, d.rawOrder, d.nodes);
    }
    return [];
  }, [r, d.rawOrder, d.nodes]);
  const P = useMemo(() => groupNames(d.nodes, d.groups), [d.nodes, d.groups]);
  const nowSec = Math.floor(Date.now() / 1000);
  const T = useMemo(
    () =>
      filteredSequence(I, d.nodes, d.filter, {
        tagsVisible: home.tagsVisible,
        nowSec,
        groups: d.groups,
      }),
    [I, d.nodes, d.filter, home.tagsVisible, nowSec, d.groups],
  );
  const O = useMemo(
    () => searchSequence(T.sequence, d.nodes, p, home.tagsVisible, P),
    [T.sequence, d.nodes, p, home.tagsVisible, P],
  );
  const F = activeFilterCount(d.filter, home.tagsVisible);
  const M = hasActiveFilters(d.filter);
  const R = useCallback(() => {
    u(false);
    v("");
    y(null);
  }, []);
  const A = useCallback(
    (S) => {
      if (!S || S === sid) {
        R();
        return;
      }
      const U = normalizeTab(activeTab, location.hash);
      saveLastTab(S, U);
      const Q = statHref(S, location.hash, location.search, activeTab);
      R();
      navigate(Q, {
        replace: true,
      });
    },
    [sid, activeTab, R],
  );
  usePopoverPosition(f, _, x, {
    edge: 12,
  });
  const tt = useCallback(() => {
    const __current = _.current;
    if (!__current) {
      return;
    }
    const U = __current.closest(".stat-appbar");
    const Q = U ? U.getBoundingClientRect().width : window.innerWidth;
    b(Q <= 640);
  }, []);
  const q = useCallback(() => {
    v("");
    y(null);
    const S = T.sequence.indexOf(sid);
    N(S >= 0 ? S : 0);
    u(true);
    loadOrder(false);
    loadGroups(false);
  }, [T.sequence, sid]);
  useLayoutEffect(() => {
    if (!f) {
      return;
    }
    tt();
    window.addEventListener("resize", tt);
    const S = requestAnimationFrame(() => {
      if (window.matchMedia("(pointer: fine)").matches) {
        k.current?.focus({
          preventScroll: true,
        });
      }
      x.current
        ?.querySelector('.stat-node-item[aria-checked="true"]')
        ?.scrollIntoView({
          block: "nearest",
        });
    });
    return () => {
      cancelAnimationFrame(S);
      window.removeEventListener("resize", tt);
    };
  }, [f, tt]);
  useEffect(() => {
    if (!f) {
      return;
    }
    const S = (U) => {
      const U_target = U.target;
      if (U_target) {
        if (!(x.current?.contains(U_target) || $.current?.contains(U_target))) {
          R();
        }
      }
    };
    document.addEventListener("pointerdown", S, true);
    return () => document.removeEventListener("pointerdown", S, true);
  }, [f, R]);
  const D = neighborSid(T.sequence, sid, -1);
  const H = neighborSid(T.sequence, sid, 1);
  useEffect(() => {
    if (!m) {
      return;
    }
    const S = (U) => {
      if (U.defaultPrevented || U.metaKey || U.ctrlKey || U.altKey) {
        return;
      }
      if (U.key === "Escape" && f) {
        U.preventDefault();
        R();
        _.current?.focus();
        return;
      }
      if (U.shiftKey) {
        return;
      }
      const document_activeElement = document.activeElement;
      if (!(
        (document_activeElement &&
          (/^(INPUT|TEXTAREA|SELECT)$/.test(document_activeElement.tagName) ||
            document_activeElement.isContentEditable ||
            document_activeElement.closest(".xterm"))) ||
        document.querySelector(".ds-dialog-backdrop")
      )) {
        if (U.key === "[" && D) {
          U.preventDefault();
          A(D);
        } else if (U.key === "]" && H) {
          U.preventDefault();
          A(H);
        }
      }
    };
    document.addEventListener("keydown", S);
    return () => document.removeEventListener("keydown", S);
  }, [m, f, D, H, R, A]);
  const onKeyDown = (S) => {
    if (S.key === "Escape") {
      S.preventDefault();
      S.stopPropagation();
      if (h !== null) {
        y(null);
      } else if (p) {
        v("");
        N(0);
      } else {
        R();
        _.current?.focus();
      }
      return;
    }
    if (S.key === "ArrowDown" || S.key === "ArrowUp") {
      if (O.length === 0) {
        return;
      }
      S.preventDefault();
      const U =
        S.key === "ArrowDown"
          ? (g + 1) % O.length
          : (g - 1 + O.length) % O.length;
      N(U);
      requestAnimationFrame(() => {
        x.current?.querySelectorAll(".stat-node-item")[U]?.scrollIntoView({
          block: "nearest",
        });
      });
      return;
    }
    if (S.key === "Enter" && S.target === k.current) {
      S.preventDefault();
      const U = O[g] ?? O[0];
      if (U) {
        A(U);
      }
    }
  };
  const ut =
    !m || d.status === "denied" || (d.status === "ready" && I.length <= 1);
  const ot = d.nodes[sid];
  const V = name || ot?.name || sid;
  if (ut) {
    return <span className="stat-header-node">{V}</span>;
  }
  const lt = ot !== undefined ? !isNodeOnline(ot) : !!offline;
  const bt = normalizeRegion(ot ? nodeRegion(ot) : countryCode);
  const nt = isoCountryCode(bt);
  const et = nt ? flagUrl(nt) : null;
  const I_length = I.length;
  const J = T.sequence.indexOf(sid);
  const fe = D ? d.nodes[D]?.name || D : "";
  const ja = H ? d.nodes[H]?.name || H : "";
  const On =
    I_length > 0
      ? M
        ? J >= 0
          ? `（已筛选：第 ${J + 1} / ${T.sequence.length} 台）`
          : `（已筛选：共 ${T.sequence.length} 台）`
        : J >= 0
          ? `（第 ${J + 1} / ${I_length} 台）`
          : ""
      : "";
  const Ha =
    d.filter.groupIds.length === 0
      ? "分组"
      : d.filter.groupIds.length === 1
        ? T.groups.find((S) => S.id === d.filter.groupIds[0])?.name ||
          "已选分组"
        : `分组 ${d.filter.groupIds.length}`;
  const Be = d.filter.region
    ? T.regions.find((S) => S.code === d.filter.region)
    : undefined;
  const Va = d.filter.region
    ? Be?.shortName || regionShortName(d.filter.region)
    : "地区";
  const qa =
    !home.tagsVisible || d.filter.tags.length === 0
      ? "标签"
      : d.filter.tags.length === 1
        ? d.filter.tags[0]
        : `标签 ${d.filter.tags.length}`;
  const Ya = d.filter.groupIds.length === 1;
  return (
    <div ref={$} className="stat-node-nav">
      <button
        type="button"
        className="ds-button stat-node-step"
        data-variant="ghost"
        data-size="sm"
        data-shape="square"
        aria-label="上一台节点"
        disabled={!D}
        data-tooltip={
          D
            ? `上一台：${fe}（快捷键 [）`
            : I_length > 0
              ? "已是第一台"
              : undefined
        }
        onClick={() => D && A(D)}
      >
        <Icon name="previous" size="sm" />
      </button>
      <button
        ref={_}
        type="button"
        className="ds-button stat-node-trigger"
        aria-haspopup="menu"
        aria-expanded={f}
        aria-label={`当前节点：${V}，切换节点`}
        data-tooltip={f ? undefined : On ? `${V}${On}` : undefined}
        onClick={() => {
          if (f) {
            return R();
          }
          return q();
        }}
      >
        <span
          className="stat-node-dot"
          data-offline={lt ? "true" : undefined}
          aria-hidden="true"
        />
        {et ? (
          <img
            className="stat-node-flag"
            src={et}
            alt=""
            loading="eager"
            decoding="async"
          />
        ) : null}
        <span className="stat-header-node">{V}</span>
        {F > 0 ? (
          <span className="stat-node-filter-badge" aria-hidden="true">
            {F}
          </span>
        ) : null}
        <Icon
          name="expand"
          size="sm"
          tone="muted"
          className="stat-node-chevron"
        />
      </button>
      <button
        type="button"
        className="ds-button stat-node-step"
        data-variant="ghost"
        data-size="sm"
        data-shape="square"
        aria-label="下一台节点"
        disabled={!H}
        data-tooltip={
          H
            ? `下一台：${ja}（快捷键 ]）`
            : I_length > 0
              ? "已是最后一台"
              : undefined
        }
        onClick={() => H && A(H)}
      >
        <Icon name="next" size="sm" />
      </button>
      {typeof document !== "undefined"
        ? createPortal(
            <div
              ref={x}
              className="ds-menu stat-node-menu"
              role="menu"
              aria-label="切换节点"
              data-open={f ? "true" : "false"}
              data-compact={w ? "true" : undefined}
              onKeyDown={onKeyDown}
            >
              <div className="stat-node-menu-head">
                <div className="stat-node-mobile-stepbar">
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    disabled={!D}
                    onClick={() => D && A(D)}
                  >
                    <Icon name="previous" size="xs" />
                    <span>上一台</span>
                  </button>
                  <span className="stat-node-mobile-pos">
                    {J >= 0
                      ? `${J + 1} / ${T.sequence.length}`
                      : `${T.sequence.length} 台`}
                  </span>
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    disabled={!H}
                    onClick={() => H && A(H)}
                  >
                    <span>下一台</span>
                    <Icon name="next" size="xs" />
                  </button>
                </div>
                <div className="stat-node-search-box">
                  <Icon
                    name="search"
                    size="sm"
                    tone="muted"
                    className="stat-node-search-icon"
                  />
                  <input
                    ref={k}
                    type="text"
                    className="stat-node-search-input"
                    placeholder={
                      home.tagsVisible
                        ? "搜索名称、地区、分组或标签"
                        : "搜索名称、地区或分组"
                    }
                    aria-label="搜索节点"
                    autoComplete="off"
                    spellCheck={false}
                    value={p}
                    onChange={(S) => {
                      v(S.target.value);
                      N(0);
                    }}
                  />
                  <button
                    type="button"
                    className="ds-button stat-node-search-clear"
                    data-variant="ghost"
                    data-size="sm"
                    data-shape="square"
                    hidden={!p}
                    aria-label="清空搜索"
                    onClick={() => {
                      v("");
                      N(0);
                      k.current?.focus({
                        preventScroll: true,
                      });
                    }}
                  >
                    <Icon name="close" size="xs" />
                  </button>
                </div>
                {I_length > 1 ? (
                  <div className="stat-node-filter-bar">
                    <span
                      className="ds-segmented stat-node-status-seg"
                      data-size="sm"
                    >
                      <button
                        type="button"
                        aria-pressed={d.filter.status === "ALL"}
                        onClick={() => {
                          switcherActions.setStatus("ALL");
                          N(0);
                        }}
                      >
                        全部
                      </button>
                      <button
                        type="button"
                        aria-pressed={d.filter.status === "ONLINE"}
                        onClick={() => {
                          switcherActions.setStatus(
                            d.filter.status === "ONLINE" ? "ALL" : "ONLINE",
                          );
                          N(0);
                        }}
                      >
                        {"在线 "}
                        {T.statusCounts.online}
                      </button>
                      {T.statusCounts.offline > 0 ||
                      d.filter.status === "OFFLINE" ? (
                        <button
                          type="button"
                          aria-pressed={d.filter.status === "OFFLINE"}
                          onClick={() => {
                            switcherActions.setStatus(
                              d.filter.status === "OFFLINE" ? "ALL" : "OFFLINE",
                            );
                            N(0);
                          }}
                        >
                          {"离线 "}
                          {T.statusCounts.offline}
                        </button>
                      ) : null}
                    </span>
                    {T.groups.length > 1 ? (
                      <button
                        type="button"
                        className="ds-button stat-node-filter-pill"
                        data-size="sm"
                        aria-pressed={
                          d.filter.groupIds.length > 0 || h === "group"
                        }
                        aria-expanded={h === "group"}
                        onClick={() =>
                          y((S) => {
                            if (S === "group") {
                              return null;
                            }
                            return "group";
                          })
                        }
                      >
                        <span className="stat-node-pill-text">{Ha}</span>
                        <Icon
                          name="expand"
                          size="xs"
                          className="stat-node-pill-chevron"
                        />
                      </button>
                    ) : null}
                    {T.regions.length > 1 ? (
                      <button
                        type="button"
                        className="ds-button stat-node-filter-pill"
                        data-size="sm"
                        aria-pressed={!!d.filter.region || h === "region"}
                        aria-expanded={h === "region"}
                        onClick={() =>
                          y((S) => {
                            if (S === "region") {
                              return null;
                            }
                            return "region";
                          })
                        }
                      >
                        {Be?.flag ? (
                          <img
                            className="stat-node-flag"
                            src={flagUrl(Be.flag) ?? undefined}
                            alt=""
                            loading="eager"
                            decoding="async"
                          />
                        ) : null}
                        <span className="stat-node-pill-text">{Va}</span>
                        <Icon
                          name="expand"
                          size="xs"
                          className="stat-node-pill-chevron"
                        />
                      </button>
                    ) : null}
                    {home.tagsVisible && T.tags.length > 0 ? (
                      <button
                        type="button"
                        className="ds-button stat-node-filter-pill"
                        data-size="sm"
                        aria-pressed={d.filter.tags.length > 0 || h === "tag"}
                        aria-expanded={h === "tag"}
                        onClick={() =>
                          y((S) => {
                            if (S === "tag") {
                              return null;
                            }
                            return "tag";
                          })
                        }
                      >
                        <span className="stat-node-pill-text">{qa}</span>
                        <Icon
                          name="expand"
                          size="xs"
                          className="stat-node-pill-chevron"
                        />
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {h === "group" ? (
                  <div className="stat-node-shelf">
                    <button
                      type="button"
                      className="ds-button stat-node-chip"
                      data-size="sm"
                      aria-pressed={d.filter.groupIds.length === 0}
                      onClick={() => {
                        switcherActions.toggleGroup("__all__");
                        y(null);
                        N(0);
                      }}
                    >
                      全部分组
                    </button>
                    {T.groups.map((S) => (
                      <button
                        type="button"
                        className="ds-button stat-node-chip"
                        data-size="sm"
                        aria-pressed={d.filter.groupIds.includes(S.id)}
                        onClick={() => {
                          switcherActions.toggleGroup(S.id);
                          y(null);
                          N(0);
                        }}
                        key={S.id}
                      >
                        <span className="stat-node-pill-text">{S.name}</span>
                        <span className="stat-node-chip-count">
                          {S.matched}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {h === "region" ? (
                  <div className="stat-node-shelf">
                    <button
                      type="button"
                      className="ds-button stat-node-chip"
                      data-size="sm"
                      aria-pressed={!d.filter.region}
                      onClick={() => {
                        switcherActions.toggleRegion("");
                        y(null);
                        N(0);
                      }}
                    >
                      全部地区
                    </button>
                    {T.regions.map((S) => {
                      const U = S.flag ? flagUrl(S.flag) : null;
                      return (
                        <button
                          type="button"
                          className="ds-button stat-node-chip"
                          data-size="sm"
                          aria-pressed={d.filter.region === S.code}
                          onClick={() => {
                            switcherActions.toggleRegion(S.code);
                            y(null);
                            N(0);
                          }}
                          key={S.code}
                        >
                          {U ? (
                            <img
                              className="stat-node-flag"
                              src={U}
                              alt=""
                              loading="eager"
                              decoding="async"
                            />
                          ) : null}
                          <span className="stat-node-pill-text">
                            {S.shortName}
                          </span>
                          <span className="stat-node-chip-count">
                            {S.matched}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {h === "tag" && home.tagsVisible ? (
                  <div className="stat-node-shelf">
                    <button
                      type="button"
                      className="ds-button stat-node-chip"
                      data-size="sm"
                      aria-pressed={d.filter.tags.length === 0}
                      onClick={() => {
                        switcherActions.toggleTag("__all__");
                        y(null);
                        N(0);
                      }}
                    >
                      全部标签
                    </button>
                    {T.tags.map((S) => (
                      <button
                        type="button"
                        className="ds-button stat-node-chip"
                        data-size="sm"
                        aria-pressed={d.filter.tags.includes(S.name)}
                        onClick={() => {
                          switcherActions.toggleTag(S.name);
                          y(null);
                          N(0);
                        }}
                        key={S.name}
                      >
                        <span className="stat-node-pill-text">{S.name}</span>
                        <span className="stat-node-chip-count">
                          {S.matched}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {!w || p.trim() || M || d.refreshFailed ? (
                  <div className="stat-node-meta-row">
                    <span>
                      {d.refreshFailed ? (
                        <StateNote
                          note="failed"
                          subject="节点列表"
                          onRetry={() => void loadOrder(true)}
                        />
                      ) : p.trim() ? (
                        `匹配 ${O.length} / ${T.sequence.length} 台`
                      ) : M ? (
                        `${J >= 0 ? `已筛选：第 ${J + 1} / ${T.sequence.length} 台` : `已筛选：共 ${T.sequence.length} 台`}${d.filter.expiry ? ` · ${EXPIRY_LABELS[d.filter.expiry] || "到期筛选"}` : ""}`
                      ) : J >= 0 ? (
                        `当前第 ${J + 1} / ${I_length} 台`
                      ) : (
                        `共 ${I_length} 台`
                      )}
                    </span>
                    {M ? (
                      <button
                        type="button"
                        className="text-link stat-node-reset-link"
                        onClick={() => {
                          switcherActions.reset();
                          y(null);
                          N(0);
                        }}
                      >
                        清除筛选
                      </button>
                    ) : (
                      <span className="stat-node-kbd-hint">
                        ↑↓ 选择 · [ ] 切换
                      </span>
                    )}
                  </div>
                ) : null}
              </div>
              <div className="ds-menu-body stat-node-list">
                {(d.status === "idle" || d.status === "loading") &&
                I_length === 0 ? (
                  <StateLines count={4} />
                ) : d.status === "error" && I_length === 0 ? (
                  <StateView
                    kind="error"
                    size="compact"
                    title="节点列表加载失败"
                    onRetry={() => void loadOrder(true)}
                  />
                ) : O.length === 0 ? (
                  <StateView
                    kind="empty"
                    size="compact"
                    title={M || p.trim() ? "没有匹配的节点" : "暂无节点"}
                    action={
                      M || p.trim()
                        ? {
                            label: M ? "清除筛选" : "清除搜索",
                            onClick: (S) => {
                              S.stopPropagation();
                              v("");
                              if (M) {
                                switcherActions.reset();
                              }
                              y(null);
                              N(0);
                            },
                          }
                        : undefined
                    }
                  />
                ) : (
                  O.map((S, U) => {
                    const Q = d.nodes[S];
                    if (!Q) {
                      return null;
                    }
                    const Pn = !isNodeOnline(Q);
                    const Vt = normalizeRegion(nodeRegion(Q));
                    const Dn = isoCountryCode(Vt);
                    const Bn = Dn ? flagUrl(Dn) : null;
                    const zn = S === sid;
                    const href = statHref(
                      S,
                      typeof location !== "undefined" ? location.hash : "",
                      typeof location !== "undefined" ? location.search : "",
                      activeTab,
                    );
                    const Un = Ya
                      ? Vt
                        ? regionShortName(Vt)
                        : ""
                      : groupNameOf(Q, P) || (Vt ? regionShortName(Vt) : "");
                    return (
                      <a
                        href={href}
                        role="menuitemradio"
                        aria-checked={zn}
                        data-kb-active={U === g ? "true" : undefined}
                        className="ds-menu-item stat-node-item"
                        onClick={(Kn) => {
                          if (isModifiedClick(Kn)) {
                            saveLastTab(
                              S,
                              normalizeTab(
                                activeTab,
                                typeof location !== "undefined"
                                  ? location.hash
                                  : "",
                              ),
                            );
                            R();
                            return;
                          }
                          Kn.preventDefault();
                          A(S);
                        }}
                        key={S}
                      >
                        <span
                          className="stat-node-dot"
                          data-offline={Pn ? "true" : undefined}
                          aria-hidden="true"
                        />
                        <span
                          className="stat-node-flag-slot"
                          aria-hidden="true"
                        >
                          {Bn ? (
                            <img
                              className="stat-node-flag"
                              src={Bn}
                              alt=""
                              loading="lazy"
                              decoding="async"
                            />
                          ) : null}
                        </span>
                        <span className="stat-node-item-name">
                          {Q.name || S}
                        </span>
                        {Un ? (
                          <span className="stat-node-item-meta">{Un}</span>
                        ) : null}
                        <span
                          className="stat-node-item-check"
                          aria-hidden="true"
                        >
                          {zn ? <Icon name="selected" size="sm" /> : null}
                        </span>
                      </a>
                    );
                  })
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
function StatHeader({ sid, name, activeTab, offline, countryCode, children }) {
  const { site, viewer } = useBootstrap();
  return (
    <>
      <header className="ds-nav stat-appbar" data-scroll={site.nav.scroll}>
        <div className="stat-appbar-bg" />
        <div className="stat-header">
          <div className="stat-header-context">
            <a
              href={site.navigation.logoHref}
              className={
                site.logoUrl
                  ? "stat-header-brand"
                  : "stat-header-brand ds-brand--default"
              }
              aria-label={
                site.navigation.logoHref === "/" ? "返回首页" : "打开大屏"
              }
            >
              <span className="ds-brand-logo" role="img" aria-label="Logo" />
            </a>
            <a href="/" className="stat-header-home" aria-label="返回首页">
              <Icon name="home" />
              <span>首页</span>
            </a>
            {sid ? (
              <NodeSwitcher
                sid={sid}
                name={name}
                activeTab={activeTab}
                offline={offline}
                countryCode={countryCode}
              />
            ) : (
              <span className="stat-header-node">{name}</span>
            )}
          </div>
          <div className="stat-header-navigation">{children}</div>
          <div className="stat-header-actions">
            <ThemeMenu />
            <NavMenu
              id="stat-site-menu"
              label="站点"
              icon="site-navigation"
              className="stat-header-site"
              triggerClass="stat-site-trigger"
              menuClass="stat-site-menu"
            >
              {(onClick) => (
                <>
                  <div className="stat-site-heading">站点导航</div>
                  {site.navigation.items.map((m) => (
                    <NavItem item={m} menu onClick={onClick} key={m.id} />
                  ))}
                  {viewer.admin ? (
                    <>
                      <NavLink
                        href="/admin"
                        icon="settings"
                        label="后台"
                        menu
                        onClick={onClick}
                      />
                      <NavLink
                        href="/logout"
                        icon="logout"
                        label="退出"
                        menu
                        onClick={onClick}
                      />
                    </>
                  ) : (
                    viewer.canLogin && (
                      <NavLink
                        href="/login"
                        icon="login"
                        label="登录"
                        menu
                        onClick={onClick}
                      />
                    )
                  )}
                </>
              )}
            </NavMenu>
          </div>
        </div>
      </header>
    </>
  );
}
function ToolTabs({ visible, tools, active, choose }) {
  const i = useRef(null);
  const r = useRef(null);
  const [o, l] = useState({
    compact: false,
    count: visible.length + tools.length,
  });
  const c = o.compact ? visible : [...visible, ...tools];
  const m = [...c.slice(o.count), ...(o.compact ? tools : [])];
  const d = m.every((h) => tools.includes(h));
  const f = m.find((h) => h.id === active);
  const u = f ? (f.mobileLabel ?? f.label) : d ? "工具" : "更多";
  const p = d ? "tool" : "menu";
  const v = [...visible, ...tools].map((h) => h.id).join(",");
  useLayoutEffect(() => {
    const i_current = i.current;
    const r_current = r.current;
    const g = () => {
      const w = getComputedStyle(i_current);
      const b = w.getPropertyValue("--stat-tabs-mode").trim();
      const compact = b === "equal";
      const _ = (I) =>
        r_current.querySelector(`[data-measure="${I}"]`).getBoundingClientRect()
          .width;
      const x = compact ? visible : [...visible, ...tools];
      const count = fitCount(
        x.map((I) => _(I.id)),
        b === "natural" ? Infinity : i_current.clientWidth,
        Number.parseFloat(w.columnGap) || 0,
        _("more"),
        compact,
        compact && tools.length > 0,
      );
      l((I) => {
        if (I.compact === compact && I.count === count) {
          return I;
        }
        return {
          compact,
          count,
        };
      });
    };
    const N = new ResizeObserver(g);
    N.observe(i_current);
    N.observe(r_current);
    g();
    return () => N.disconnect();
  }, [v, u]);
  return (
    <>
      <div className="ds-navigation-measure-clip" aria-hidden="true">
        <div className="stat-tabs-measure" ref={r}>
          {[...visible, ...tools].map((h) => (
            <span className="stat-tab" data-measure={h.id} key={h.id}>
              <Icon name={h.icon} />
              <span>{h.label}</span>
            </span>
          ))}
          <span className="stat-tools-trigger" data-measure="more">
            <Icon name={p} />
            <span>{u}</span>
            <Icon name="expand" />
          </span>
        </div>
      </div>
      <nav
        ref={i}
        className="stat-tabs"
        role="tablist"
        aria-label="节点信息分类"
        onKeyDown={(h) => {
          if (h.defaultPrevented) {
            return;
          }
          const y = Array.from(
            h.currentTarget.querySelectorAll(
              ":scope > .stat-tab, .stat-tools-trigger",
            ),
          );
          const g = y.indexOf(h.target);
          if (g < 0) {
            return;
          }
          const N =
            h.key === "ArrowRight"
              ? (g + 1) % y.length
              : h.key === "ArrowLeft"
                ? (g - 1 + y.length) % y.length
                : h.key === "Home"
                  ? 0
                  : h.key === "End"
                    ? y.length - 1
                    : -1;
          if (!(N < 0)) {
            h.preventDefault();
            if (!y[N].classList.contains("stat-tools-trigger")) {
              y[N].click();
            }
            y[N].focus();
          }
        }}
      >
        {c.slice(0, o.count).map((h) => (
          <button
            type="button"
            id={`${h.id}-tab`}
            className="stat-tab"
            data-tab={h.id}
            role="tab"
            aria-controls={`${h.id}-panel`}
            aria-selected={active === h.id}
            tabIndex={active === h.id ? 0 : -1}
            onClick={() => choose(h.id)}
            key={h.id}
          >
            <Icon name={h.icon} />
            <span>{h.label}</span>
          </button>
        ))}
        {m.length > 0 ? (
          <NavMenu
            id="stat-tabs-more"
            label={d ? "节点工具" : "更多页签"}
            icon={p}
            className="stat-tabs-more"
            triggerClass="stat-tools-trigger"
            menuClass="stat-tabs-more-menu"
            active={!!f}
            trigger={
              <>
                <Icon name={p} />
                <span>{u}</span>
                <Icon name="expand" />
              </>
            }
          >
            {(h) =>
              m.map((y) => (
                <button
                  type="button"
                  className="ds-menu-item"
                  role="menuitemradio"
                  aria-checked={active === y.id}
                  onClick={() => {
                    h();
                    choose(y.id);
                  }}
                  key={y.id}
                >
                  <Icon name={y.icon} />
                  <span>{y.label}</span>
                </button>
              ))
            }
          </NavMenu>
        ) : null}
      </nav>
    </>
  );
}
const ProcessDiagnostics = lazy(() => import("./ProcessDiagnostics"));
const ManualDiagnosis = lazy(() =>
  import("./ManualDiagnosis").then((t) => t.ManualDiagnosisModule),
);
const MtrMonitor = lazy(() => import("./MtrMonitor"));
const TerminalPanel = lazy(() =>
  import("./TerminalPanel").then((t) => t.TerminalPanelModule),
);
const IPProfile = lazy(() => import("./IPProfile"));
function StatView({ detail }) {
  const n = useBootstrap();
  const { viewer, home, stat } = n;
  const [r] = useState(() =>
    createNodeStream(detail.sid, detail.node, detail.realtime.pushIntervalMs),
  );
  const [traffic] = useState(() => createTrafficStore(detail.sid));
  useStreamLifecycle(r);
  const { node } = useStream(r);
  usePageTitle(node.name ?? null);
  const c = node.stat && typeof node.stat === "object" ? node.stat : null;
  const m = statTabs(stat.tabs);
  const d = [...stat.tabs.allowed, ...stat.tabs.tools];
  const f = d.join(",");
  const [u, p] = useState(() => readStatTab(d));
  const [v, h] = useState(u === "mtr-monitor");
  useEffect(() => {
    if (u === "mtr-monitor") {
      h(true);
    }
  }, [u]);
  const [y, g] = useState(u === "ip-info");
  useEffect(() => {
    if (u === "ip-info") {
      g(true);
    }
  }, [u]);
  const [N, w] = useState(u === "manual-diagnosis");
  useEffect(() => {
    if (u === "manual-diagnosis") {
      w(true);
    }
  }, [u]);
  const [b, $] = useState(u === "terminal");
  useEffect(() => {
    if (u === "terminal") {
      $(true);
    }
  }, [u]);
  const choose = (x) => {
    const k = d.includes(x) ? x : "status";
    if (k !== x) {
      toast(
        viewer.admin
          ? "这个页签没有开启，可在后台设置里打开"
          : "这个标签未对访客开放",
        "error",
      );
    }
    p(k);
    saveStatTab(k);
  };
  useEffect(() => {
    const x = () => {
      if (!location.hash) {
        choose("status");
        return;
      }
      choose(
        tabFromHash(location.hash, d) ?? location.hash.slice(1).split("/")[0],
      );
    };
    if (location.hash) {
      x();
    } else if (d.includes(u)) {
      if (u !== "status") {
        saveStatTab(u);
      }
    } else {
      choose(u);
    }
    window.addEventListener("hashchange", x);
    return () => window.removeEventListener("hashchange", x);
  }, [f]);
  return (
    <ByteBaseContext.Provider
      value={TrafficBase.normalize(node.data?.traffic?.unitBase)}
    >
      <div className="stat-page" data-web-ui="react">
        <StatHeader
          sid={detail.sid}
          name={node.name || ""}
          activeTab={u}
          offline={NodeMetrics.isOffline(node.stat)}
          countryCode={node.location?.code ?? null}
        >
          <ToolTabs
            visible={m.visible}
            tools={m.tools}
            active={u}
            choose={choose}
          />
        </StatHeader>
        <div className="tab-content-container stat-detail-content">
          <div
            id="status-panel"
            role="tabpanel"
            aria-labelledby="status-tab"
            hidden={u !== "status"}
          >
            <LiveProvider
              sid={detail.sid}
              stream={r}
              traffic={traffic}
              active={u === "status"}
              windowMs={detail.realtime.realtimeWindowMs}
            >
              <ErrorBoundary name="节点概况">
                <NodeHeader
                  sid={detail.sid}
                  node={node}
                  isAdmin={viewer.admin}
                  terminalVisible={stat.tabs.tools.includes("terminal")}
                  showGuestRemain={
                    u === "status" && home.assetPreview.visible && !viewer.admin
                  }
                  showAdminRemain={u === "status" && home.assetPreview.visible}
                  onTerminal={() => choose("terminal")}
                />
              </ErrorBoundary>
              <ErrorBoundary name="资源概览">
                <div className="stat-overview-cq">
                  <GaugeRow
                    stat={c}
                    offline={NodeMetrics.isOffline(node.stat)}
                    isAdmin={viewer.admin}
                    speedUnit={home.speedUnit}
                    trafficSummary={<TrafficSection />}
                  />
                </div>
              </ErrorBoundary>
              <ChartGrid />
              <TrafficHistory />
              <div className="space-y-4 mt-4">
                <ErrorBoundary name="网络设备">
                  <NetworkList stat={c} isAdmin={viewer.admin} />
                </ErrorBoundary>
                <ErrorBoundary name="硬盘使用详情">
                  <DisksCard stat={c} />
                </ErrorBoundary>
              </div>
            </LiveProvider>
            {viewer.admin && (
              <ErrorBoundary name="进程诊断">
                <Suspense fallback={null}>
                  <ProcessDiagnostics stat={c} />
                </Suspense>
              </ErrorBoundary>
            )}
          </div>
          {stat.tabs.allowed.includes("ip-info") && (
            <div
              id="ip-info-panel"
              role="tabpanel"
              aria-labelledby="ip-info-tab"
              hidden={u !== "ip-info"}
            >
              {(u === "ip-info" || y) && (
                <ErrorBoundary name="IP 信息">
                  <Suspense
                    fallback={
                      <SkelFill>
                        <TabSkeleton tab="ip-info" />
                      </SkelFill>
                    }
                  >
                    <IPProfile
                      active={u === "ip-info"}
                      sid={detail.sid}
                      nodeName={node.name || ""}
                      admin={viewer.admin}
                      platformsEnabled={pluginEnabled(n, STREAMING_PLUGIN)}
                    />
                  </Suspense>
                </ErrorBoundary>
              )}
            </div>
          )}
          {m.panels
            .filter((x) => x.id !== "status" && x.id !== "ip-info")
            .map((x) => (
              <div
                id={`${x.id}-panel`}
                role="tabpanel"
                aria-labelledby={`${x.id}-tab`}
                hidden={u !== x.id}
                key={x.id}
              >
                {x.id === "network-quality" ? (
                  <NetworkQualityTab sid={detail.sid} active={u === x.id} />
                ) : x.id === "terminal" ? (
                  (b || u === x.id) && (
                    <ErrorBoundary name="终端">
                      <Suspense
                        fallback={
                          <SkelFill>
                            <TabSkeleton tab="tool" />
                          </SkelFill>
                        }
                      >
                        <TerminalPanel
                          sid={detail.sid}
                          active={u === x.id}
                          nodeContext={{
                            platform: c?.host?.platform,
                            platformVersion: c?.host?.platformVersion,
                          }}
                        />
                      </Suspense>
                    </ErrorBoundary>
                  )
                ) : x.id === "manual-diagnosis" ? (
                  (N || u === x.id) && (
                    <ErrorBoundary name="手动诊断">
                      <Suspense
                        fallback={
                          <SkelFill>
                            <TabSkeleton tab="tool" />
                          </SkelFill>
                        }
                      >
                        <ManualDiagnosis sid={detail.sid} active={u === x.id} />
                      </Suspense>
                    </ErrorBoundary>
                  )
                ) : x.id === "mtr-monitor" ? (
                  (u === x.id || v) && (
                    <ErrorBoundary name="路由监控">
                      <Suspense
                        fallback={
                          <SkelFill>
                            <TabSkeleton tab="tool" />
                          </SkelFill>
                        }
                      >
                        <MtrMonitor
                          sid={detail.sid}
                          active={u === x.id}
                          admin={viewer.admin}
                        />
                      </Suspense>
                    </ErrorBoundary>
                  )
                ) : (
                  <SkelFill>
                    <TabSkeleton tab="tool" />
                  </SkelFill>
                )}
              </div>
            ))}
        </div>
        <SiteFooter />
      </div>
    </ByteBaseContext.Provider>
  );
}
function StatLoader({ sid }) {
  const n = useBootstrap();
  const [s, a] = useState(() => {
    const c = usePageData();
    if (c?.sid === sid) {
      return c;
    }
    return null;
  });
  const [i, r] = useState(null);
  const [o, l] = useState(0);
  useEffect(() => {
    if (s) {
      return;
    }
    const abortController = new AbortController();
    const m = setTimeout(() => abortController.abort(), 8000);
    let d = false;
    r(null);
    const f = pendingPageData();
    (f
      ? f.catch((u) => {
          if (u instanceof HttpError && u.status === 404 && saidByPanel(u)) {
            return Promise.reject(u);
          }
          return fetchStatDetail(sid, abortController.signal);
        })
      : fetchStatDetail(sid, abortController.signal)
    )
      .then((u) => {
        if (!d) {
          a(u);
        }
      })
      .catch((u) => {
        if (!d) {
          r(
            u instanceof HttpError && u.status === 404 && saidByPanel(u)
              ? "missing"
              : u?.payload?.errorCode === "GUEST_DETAIL_HIDDEN"
                ? "denied"
                : "failed",
          );
        }
      })
      .finally(() => clearTimeout(m));
    return () => {
      d = true;
      clearTimeout(m);
      abortController.abort();
    };
  }, [sid, s, o]);
  if (i === "missing") {
    return <NotFound />;
  }
  if (i === "denied") {
    return <StateView kind="empty" title="节点详情不对访客开放" />;
  }
  if (i) {
    return (
      <StateView
        kind="error"
        title="节点详情加载失败"
        onRetry={() => l((c) => c + 1)}
      />
    );
  }
  if (s) {
    return <StatView detail={s} key={sid} />;
  }
  return <PageSkeleton page="stat" live tab={statSkeletonTab(n)} />;
}
function StatRoute({ route }) {
  useEffect(() => () => markSwitcherStale(), []);
  if (route.page === "stat") {
    return <StatLoader sid={route.sid} key={route.sid} />;
  }
  return null;
}
export { StatRoute as default };
