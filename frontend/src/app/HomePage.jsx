import {
  useState,
  useRef,
  useEffect,
  useSyncExternalStore,
  Fragment,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  Suspense,
  lazy,
} from "react";
import { createPortal, flushSync } from "react-dom";
import {
  nodeDetailOpen,
  useBootstrap,
  TagIcon,
  readHomeView,
  HOME_VIEW_KEY,
  readToolbarPanel,
  TOOLBAR_EXPANDED_KEY,
  TOOLBAR_PANEL_KEY,
  readToolbarExpanded,
  usePageTitle,
  homeViewFor,
  homeSkeletonShape,
  PageSkeleton,
} from "./app";
import { StateView, StateLines, ErrorState } from "./State";
import { Icon } from "./Icon";
import {
  adminMerchant,
  homeState,
  probeStatus,
  STATUS_TEXT,
  hourWindow,
  adminTags,
  speedScale,
  speedTierLabel,
  tierHint,
  useStore,
  homeSdk,
  projectCounter,
  onlineState,
  useHomeNetworkMode,
  useNetworkIspAvailable,
  setHomeNetworkMode,
  useHomeResults,
} from "./home-sdk";
import { fetchJSON, describeRequestError } from "./http";
import { copyText } from "./clipboard";
import { toast, usePopoverPosition, tooltip, NodeTooltip } from "./ui-core";
import {
  formatPercent,
  PRECISION_FALLBACK_LABELS,
  uptimeDays,
  expiryLabel,
  formatBytes,
  formatDate,
  splitBytesTrim,
  offlineSince,
  formatDateTime,
  splitSpeed,
  splitBytes,
  splitBytesCompact,
  formatBytesCompact,
  formatGrowthPercent,
  splitBytesAdaptive,
} from "./format";
import {
  platformLabel,
  usageLevel,
  protocolBadge,
  countryCode,
  osIconKey,
  thresholdLevel,
  USAGE_THRESHOLDS,
} from "./node-numbers";
import { flagUrl, osIconUrl } from "./flag-assets";
import { NodeMetrics } from "./shared-utils";
import { QUALITY_LABELS, hourIndexAt } from "./network-quality";
import {
  classifyLatency,
  classifyPacketLoss,
  getWorstLevel,
  tagColor,
  safeLink,
  tagIconName,
  regionShortName,
  regionName,
} from "./node-view";
import { BusinessTime } from "./business-time";
import { availableWidth } from "./available-width";
import { RouteLabels, WORLD_OUTLINE_URL } from "./world-outline";
import "./network-target-isp";
import { SORT_OPTIONS, hasActiveFilters, matchesSearch } from "./catalog";
import { Preferences, ErrorBoundary } from "./runtime";
import {
  useFilters,
  filterActions,
  initFilters,
  setFilterView,
} from "./filters";
function MerchantLink({ sid, className, iconClass }) {
  const s = adminMerchant(sid);
  if (s) {
    return (
      <a
        data-merchant-admin-link
        className={className}
        href={s.url}
        target="_blank"
        rel="noopener noreferrer"
        data-tooltip={s.label}
        aria-label={s.label}
      >
        <Icon name="merchant" className={iconClass} />
      </a>
    );
  }
  return null;
}
let tagEditorLoading = null;
function openTagEditor(sid, n) {
  return (
    tagEditorLoading ||
    ((tagEditorLoading = (async () => {
      const { openTagEditorPanel } = await import("./TagEditor");
      return {
        openTagEditorPanel,
      };
    })()
      .then(({ openTagEditorPanel }) => {
        openTagEditorPanel(sid, n);
      })
      .catch(() => {
        toast("无法打开标签管理，请重试", "error");
      })
      .finally(() => {
        tagEditorLoading = null;
      })),
    tagEditorLoading)
  );
}
let setTargetMenu = null;
function openTargetMenu(sid, currentTarget) {
  setTargetMenu?.((a) => {
    if (a?.sid === sid) {
      return null;
    }
    return {
      sid,
      anchor: currentTarget,
    };
  });
}
const addressCache = new Map();
async function loadAddresses(sid, signal) {
  const a = addressCache.get(sid);
  if (a && Date.now() - a.at < 60000) {
    return a.value;
  }
  const s = await fetchJSON(
    `/api/admin/v1/servers/${encodeURIComponent(sid)}/address`,
    {
      signal,
      cache: "no-store",
    },
  );
  if (!s?.success || !s.data) {
    throw Object.assign(new Error(s?.message || ""), {
      kind: "failed",
    });
  }
  addressCache.set(sid, {
    at: Date.now(),
    value: s.data,
  });
  return s.data;
}
function addressList(e) {
  return [...new Set([e.host, e.ipv4, e.ipv6].filter(Boolean))];
}
async function copyAddress(e, n) {
  const a = await copyText(e, n);
  toast(
    a ? `已复制 ${e}` : "复制失败，请手动选中复制",
    a ? "success" : "error",
  );
}
const MENU_ITEM_CLASS =
  "flex w-full items-center justify-between gap-3 text-left px-2 py-1 rounded hover:bg-theme-hover text-xs";
function NodeActionMenu() {
  const n = useBootstrap().stat?.tabs?.tools?.includes("terminal") ?? false;
  const [a, s] = useState(null);
  const [r, l] = useState(null);
  const [o, u] = useState(false);
  const [c, m] = useState(0);
  const d = useRef(null);
  usePopoverPosition(!!a, a?.anchor ?? null, d, {
    align: "right",
  });
  const i = useRef(null);
  useEffect(() => {
    setTargetMenu = s;
    return () => {
      setTargetMenu = null;
    };
  }, []);
  useEffect(() => {
    if (!a) {
      return;
    }
    l(null);
    u(false);
    const abortController = new AbortController();
    loadAddresses(a.sid, abortController.signal)
      .then((g) => !abortController.signal.aborted && l(g))
      .catch(() => !abortController.signal.aborted && u(true));
    return () => abortController.abort();
  }, [a, c]);
  useEffect(() => {
    if (!a) {
      return;
    }
    const v = (f) => {
      if (!d.current?.contains(f.target) && !a.anchor.contains(f.target)) {
        s(null);
      }
    };
    const g = (f) => {
      if (!(f.target instanceof Node && d.current?.contains(f.target))) {
        s(null);
      }
    };
    const x = (f) => {
      if (f.key === "Escape" || f.key === "Tab") {
        f.preventDefault();
        s(null);
        a.anchor.focus({
          preventScroll: true,
        });
        return;
      }
      if (f.key !== "ArrowDown" && f.key !== "ArrowUp") {
        return;
      }
      const k = Array.from(
        d.current?.querySelectorAll('[role="menuitem"]') ?? [],
      );
      if (!k.length) {
        return;
      }
      f.preventDefault();
      const y = k.indexOf(document.activeElement);
      k[(y + (f.key === "ArrowDown" ? 1 : -1) + k.length) % k.length]?.focus();
    };
    document.addEventListener("mousedown", v, true);
    window.addEventListener("scroll", g, true);
    window.addEventListener("resize", g);
    document.addEventListener("keydown", x);
    a.anchor.setAttribute("aria-expanded", "true");
    const h = requestAnimationFrame(() => {
      i.current = d.current?.querySelector('[role="menuitem"]') ?? null;
      i.current?.focus({
        preventScroll: true,
      });
    });
    return () => {
      cancelAnimationFrame(h);
      document.removeEventListener("mousedown", v, true);
      window.removeEventListener("scroll", g, true);
      window.removeEventListener("resize", g);
      document.removeEventListener("keydown", x);
      a.anchor.setAttribute("aria-expanded", "false");
    };
  }, [a]);
  useEffect(() => {
    const v = d.current?.querySelector('[role="menuitem"]');
    if (!(
      !r ||
      !v ||
      v === i.current ||
      document.activeElement !== i.current
    )) {
      i.current = v;
      v.focus({
        preventScroll: true,
      });
    }
  }, [r]);
  if (!a) {
    return null;
  }
  const N = encodeURIComponent(a.sid);
  const b = r ? addressList(r) : [];
  return createPortal(
    <div
      ref={d}
      className="ds-popover fixed z-[var(--z-popover)] rounded-lg p-2 text-xs min-w-[180px] max-w-[calc(100vw-16px)]"
      role="menu"
      aria-label="管理"
    >
      {o ? (
        <StateView
          kind="error"
          size="mini"
          title="地址读取失败"
          className="px-2 py-1"
          action={{
            label: "重试",
            onClick: () => m((v) => v + 1),
          }}
        />
      ) : r ? (
        b.length ? (
          b.map((v) => (
            <button
              type="button"
              role="menuitem"
              className={MENU_ITEM_CLASS}
              aria-label={`复制 ${v}`}
              onClick={(g) =>
                void copyAddress(v, g.currentTarget.querySelector(".font-mono"))
              }
              key={v}
            >
              <span className="font-mono truncate">{v}</span>
              <span className="text-theme-secondary">复制</span>
            </button>
          ))
        ) : (
          <p className="px-2 py-1 text-xs text-theme-secondary">
            未填写主机地址
          </p>
        )
      ) : (
        <StateLines count={1} className="px-2" />
      )}
      <div className="ds-menu-divider" />
      {n ? (
        <a
          role="menuitem"
          className={MENU_ITEM_CLASS}
          href={`/stats/${N}#terminal`}
        >
          打开终端
        </a>
      ) : null}
      <button
        type="button"
        role="menuitem"
        className={MENU_ITEM_CLASS}
        onClick={() => {
          const { sid, anchor } = a;
          s(null);
          openTagEditor(sid, anchor);
        }}
      >
        编辑标签
      </button>
      <a
        role="menuitem"
        className={MENU_ITEM_CLASS}
        href={`/admin/servers/${N}/`}
      >
        编辑
      </a>
      <a
        role="menuitem"
        className={MENU_ITEM_CLASS}
        href={`/admin/servers?focus=${N}`}
      >
        在服务器列表中定位
      </a>
    </div>,
    document.body,
  );
}
function fillStyle(e) {
  return {
    "--fill": `${e}%`,
  };
}
const togglePrimary = (e) => {
  e.preventDefault();
  e.stopPropagation();
  homeState.set({
    primary: homeState.get().primary === "percent" ? "used" : "percent",
  });
};
const toggleDetail = (e) => {
  e.preventDefault();
  e.stopPropagation();
  homeState.set({
    detail: homeState.get().detail === "memory" ? "swap" : "memory",
  });
};
function useHomeState() {
  return {
    ...useSyncExternalStore(homeState.subscribe, homeState.get),
    togglePrimary,
    toggleDetail,
  };
}
function HighlightText({ text }) {
  const n = [];
  let a = 0;
  for (const s of text.matchAll(
    /(\d+(?:\.\d+)?\s*)([KMGTPEZY]?B|[KMGTPEZY])(?=\s|\/|$)/g,
  )) {
    const r = s[2];
    n.push(
      text.slice(a, s.index),
      s[1],
      <span
        className={`capacity-unit${r.endsWith("B") ? "" : " capacity-unit-short"}`}
        key={s.index}
      >
        {r}
      </span>,
    );
    a = s.index + s[0].length;
  }
  n.push(text.slice(a));
  return <>{n}</>;
}
function loadMonitorTargets(sid, signal) {
  return fetchJSON(
    `/api/monitor/targets?node_id=${encodeURIComponent(sid)}&include_external=1`,
    {
      cache: "no-store",
      signal,
    },
  ).then((a) => {
    if (!a?.success) {
      throw Object.assign(new Error(a?.message || ""), {
        kind: "failed",
        errorCode: a?.errorCode,
        payload: a,
      });
    }
    return (Array.isArray(a.data) ? a.data : []).filter(
      (r) =>
        String(r.test_type || "")
          .trim()
          .toLowerCase() !== "http",
    );
  });
}
let targetPickerSetter = null;
let isAdminViewer = false;
function openTargetPicker(sid, currentTarget, scope) {
  if (!isAdminViewer) {
    toast("仅管理员可查看与选择监控目标", "info");
    return;
  }
  targetPickerSetter?.((s) => {
    if (s?.sid === sid && s?.anchor === currentTarget) {
      return null;
    }
    return {
      sid,
      anchor: currentTarget,
      scope,
    };
  });
}
async function saveDisplayTarget(sid, targetId, sourceMode = "self") {
  try {
    const s =
      targetId && sourceMode === "target_probers"
        ? {
            targetId,
            sourceMode: "target_probers",
          }
        : {
            targetId,
          };
    const r = await fetchJSON(
      `/api/admin/servers/${encodeURIComponent(sid)}/network-preference`,
      {
        method: "POST",
        body: JSON.stringify(s),
      },
    );
    if (!r?.success) {
      throw Object.assign(new Error(r?.message || ""), {
        kind: "failed",
      });
    }
    try {
      localStorage.removeItem(`network_target_pref_${sid}`);
    } catch {}
    document.dispatchEvent(
      new CustomEvent("network-target-preference:changed", {
        detail: {
          sid,
          targetId,
          sourceMode,
        },
      }),
    );
    toast("已更新默认显示目标，正在刷新网络质量", "success");
  } catch (error) {
    const r = describeRequestError(error, "保存默认显示目标");
    if (r.message) {
      toast(r.message, r.kind === "unknown" ? "warning" : "error");
    }
  }
}
function proberLabel(e) {
  if (typeof e.prober_count === "number" && e.prober_count > 0) {
    return `${e.prober_count} 台探测`;
  }
  if (e.binding_mode === "online") {
    return "在线节点";
  }
  if (e.binding_mode === "all") {
    return "全部节点";
  }
  return "";
}
function TargetPicker({ admin }) {
  isAdminViewer = admin;
  const [n, a] = useState(null);
  const [s, r] = useState(null);
  const [l, o] = useState(null);
  const [u, c] = useState(0);
  const m = useRef(null);
  usePopoverPosition(!!n, n?.anchor ?? null, m);
  useEffect(() => {
    targetPickerSetter = a;
    return () => {
      targetPickerSetter = null;
    };
  }, []);
  useEffect(() => {
    if (!n) {
      return;
    }
    r(null);
    o(null);
    const abortController = new AbortController();
    loadMonitorTargets(n.sid, abortController.signal)
      .then((y) => {
        if (!abortController.signal.aborted) {
          r(y);
        }
      })
      .catch((y) => {
        if (!abortController.signal.aborted) {
          o(y || new Error("监控目标加载失败"));
        }
      });
    const x = (y) => {
      const y_target = y.target;
      if (!(
        y_target &&
        (m.current?.contains(y_target) || n.anchor.contains(y_target))
      )) {
        a(null);
      }
    };
    const h = (y) => {
      if (!(y.target instanceof Node && m.current?.contains(y.target))) {
        a(null);
      }
    };
    const f = (y) => {
      if (y.key === "Escape") {
        y.preventDefault();
        a(null);
      }
    };
    const k = setTimeout(() => document.addEventListener("click", x, true), 0);
    window.addEventListener("scroll", h, true);
    window.addEventListener("resize", h);
    document.addEventListener("keydown", f);
    return () => {
      abortController.abort();
      clearTimeout(k);
      document.removeEventListener("click", x, true);
      window.removeEventListener("scroll", h, true);
      window.removeEventListener("resize", h);
      document.removeEventListener("keydown", f);
    };
  }, [n, u]);
  if (!n) {
    return null;
  }
  const d = n.scope?.requestedTargetId ?? n.scope?.targetId ?? null;
  const i =
    n.scope?.sourceMode === "target_probers" ? "target_probers" : "self";
  const N = s ? s.filter((g) => g.source_mode !== "target_probers") : [];
  const b = s ? s.filter((g) => g.source_mode === "target_probers") : [];
  const v = ({ key, label, targetId, sourceMode, active, badge, meta }) => (
    <button
      type="button"
      data-active={active ? "true" : undefined}
      className="flex w-full items-center justify-between gap-2 text-left px-2 py-1 rounded hover:bg-theme-hover text-xs"
      onClick={() => {
        const n_sid = n.sid;
        a(null);
        saveDisplayTarget(n_sid, targetId, sourceMode);
      }}
      key={key}
    >
      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
        {active ? <Icon name="selected" size="xs" tone="accent" /> : null}
        <span className="truncate">{label}</span>
        {badge ? (
          <span className="shrink-0 rounded px-1 py-px text-xs bg-[var(--accent-light-color)] text-[var(--accent-color)]">
            {badge}
          </span>
        ) : null}
      </span>
      {meta ? (
        <span className="shrink-0 text-xs text-theme-secondary">{meta}</span>
      ) : null}
    </button>
  );
  return createPortal(
    <div
      ref={m}
      className="ds-popover fixed z-[var(--z-popover)] rounded-lg p-2 text-xs min-w-[200px] max-w-[300px] max-h-[320px] overflow-y-auto"
    >
      {l ? (
        <ErrorState
          error={l}
          fallbackTitle="监控目标加载失败"
          size="mini"
          className="px-2 py-1"
          action={{
            label: "重试",
            onClick: (g) => {
              g.stopPropagation();
              c((x) => x + 1);
            },
          }}
        />
      ) : s === null ? (
        <StateLines className="px-2" />
      ) : (
        <div className="flex flex-col gap-0.5">
          {b.length > 0 ? (
            <div className="px-2 pt-0.5 pb-1 text-xs font-medium text-theme-secondary">
              本节点探测
            </div>
          ) : null}
          {v({
            key: "__all__",
            label: "全部目标（聚合）",
            targetId: null,
            sourceMode: "self",
            active: !d,
          })}
          {N.map((g) =>
            v({
              key: `self:${g.id}`,
              label: g.name || g.id,
              targetId: g.id,
              sourceMode: "self",
              active: d === g.id && i === "self",
            }),
          )}
          {b.length > 0 ? (
            <>
              <div className="my-1 border-t border-[var(--border-color)]" />
              <div className="px-2 pt-0.5 pb-1 text-xs font-medium text-theme-secondary">
                其他节点探测（外部监测）
              </div>
              {b.map((g) =>
                v({
                  key: `ext:${g.id}`,
                  label: g.name || g.id,
                  targetId: g.id,
                  sourceMode: "target_probers",
                  active: d === g.id && i === "target_probers",
                  badge: g.matched_self ? "匹配本机" : undefined,
                  meta: proberLabel(g) || undefined,
                }),
              )}
            </>
          ) : null}
        </div>
      )}
    </div>,
    document.body,
  );
}
const EMPTY_NETWORK = {
  state: "loading",
  latencyMs: null,
  lossPct: null,
  targets: [],
  trend24h: [],
  scope: {
    mode: "aggregate",
    requestedTargetId: null,
    targetId: null,
    targetName: null,
  },
  freshness: {
    ageSec: null,
    staleAfterSec: null,
    refreshFailed: false,
    usingLastSuccess: false,
    freshTargetCount: 0,
    eligibleTargetCount: 0,
  },
};
const STATE_MAP = {
  loading: "loading",
  fresh: "fresh",
  partial: "partial",
  stale: "stale",
  "no-data": "no_data",
  "observer-failed": "observer_failed",
  "refresh-failed": "refresh_failed",
};
function networkState(e) {
  return STATE_MAP[e.state];
}
function networkStatusText(network) {
  return STATUS_TEXT[networkState(network)] || "--";
}
const STATE_TEXT = {
  fresh: "正常",
  stale: "未更新",
  observer_failed: "探测失败",
  no_data: "无数据",
  refresh_failed: "刷新失败",
};
const pad2 = (e) => String(e).padStart(2, "0");
const hhmm = (e) => `${pad2(e.hour)}:${pad2(e.minute)}`;
const monthDay = (e) => `${e.month0 + 1}月${e.day}日`;
function rangeLabel(e, n, a = Date.now()) {
  const s = BusinessTime.parts(e * 1000);
  const r = BusinessTime.parts(n * 1000);
  const day = BusinessTime.dateKey(e * 1000);
  const l = day === BusinessTime.dateKey(n * 1000);
  if (l && day === BusinessTime.dateKey(a)) {
    return `${hhmm(s)}–${hhmm(r)}`;
  }
  return `${monthDay(s)} ${hhmm(s)}–${l ? hhmm(r) : `${monthDay(r)} ${hhmm(r)}`}`;
}
function trendTooltip(metric, start, end, s, r) {
  const l = rangeLabel(start, end);
  const o =
    s === null
      ? "--"
      : metric === "latency"
        ? `${Math.round(s)} ms`
        : `${formatPercent(s)}%`;
  const u = metric === "latency" ? classifyLatency(s) : classifyPacketLoss(s);
  const tone =
    u === "warning" ? "warning" : u === "critical" ? "critical" : "default";
  const m = [];
  if (r != null) {
    const tone_1 = classifyPacketLoss(r);
    m.push({
      label: "丢包",
      value: `${formatPercent(r)}%`,
      ...(tone_1 === "warning" || tone_1 === "critical"
        ? {
            tone: tone_1,
          }
        : {}),
    });
  }
  if (u !== "good") {
    m.push({
      label: "状态",
      value: QUALITY_LABELS[u],
      tone,
    });
  }
  const d = r != null ? `${l} ${o} · 丢包 ${formatPercent(r)}%` : `${l} ${o}`;
  const plain = u !== "good" ? `${d}（${QUALITY_LABELS[u]}）` : d;
  return {
    structured: {
      variant: "metric",
      heading: l,
      primary: o,
      details: m,
    },
    plain,
  };
}
function targetStates(e) {
  return e.map((n) => {
    const a = STATE_MAP[n.state];
    const s = a === "fresh" || a === "refresh_failed";
    const latencySeverity = s ? classifyLatency(n.latencyMs) : "no-data";
    const packetLossSeverity = s ? classifyPacketLoss(n.lossPct) : "no-data";
    let o = getWorstLevel([latencySeverity, packetLossSeverity]);
    if (a === "observer_failed" || a === "refresh_failed") {
      o = o === "critical" ? "critical" : "warning";
    }
    return {
      targetName: n.name,
      latency: n.latencyMs !== null ? `${Math.round(n.latencyMs)} ms` : "--",
      packetLoss: n.lossPct !== null ? `${formatPercent(n.lossPct)}%` : "--",
      status: STATE_TEXT[a] || STATE_TEXT.no_data,
      state: a,
      targetSeverity: o === "good" ? "no-data" : o,
      latencySeverity,
      packetLossSeverity,
      selected: n.selected,
    };
  });
}
function networkTooltip(e, n) {
  const a = networkState(e);
  const s = targetStates(e.targets);
  const r = e.scope.sourceMode === "target_probers";
  const l = e.scope.targetName
    ? `外部监测 · ${e.scope.targetName}`
    : "外部监测";
  const o =
    a === "stale"
      ? probeStatus({
          online: n?.online,
          refreshFailed: e.freshness.refreshFailed,
          ageSec: e.freshness.ageSec,
        })
      : a === "loading"
        ? "正在获取"
        : a === "refresh_failed"
          ? "刷新失败，将自动重试"
          : a === "no_data"
            ? r
              ? `${l} · 暂无探测数据`
              : "暂无网络数据"
            : s.length
              ? r
                ? `${l} · 近 1 小时均值，下方为各探测节点最新结果`
                : "近 1 小时平均延迟 · 下方为最新探测"
              : "近 1 小时平均值";
  return {
    plain: o || `${s.length} 条线路`,
    structured: {
      variant: "network-targets",
      heading: o,
      rows: s,
    },
  };
}
const ISP_NAMES = {
  telecom: "电信",
  unicom: "联通",
  mobile: "移动",
};
const SCOPE_LABELS = {
  auto: "智能",
  global: "全站",
  override: "已锁定",
  fallback: "退回智能",
};
function ispTooltip(network, n, a) {
  const s = ISP_NAMES[n];
  if (!network) {
    return {
      plain: `${s} · 正在获取`,
      structured: {
        variant: "metric",
        heading: s,
        primary: "获取中…",
        details: [],
      },
    };
  }
  const r = network.isps.find((h) => h.code === n);
  const l = r?.isp || s;
  const o = SCOPE_LABELS[r?.source ?? "auto"];
  const u = new Set(r?.targetIds ?? []);
  const c = new Set(r?.targetNames ?? []);
  const m =
    u.size > 0
      ? network.targets.filter((h) => u.has(h.targetId))
      : c.size > 0
        ? network.targets.filter((h) => c.has(h.name) || h.ispCode === n)
        : network.targets.filter((h) => h.ispCode === n);
  const d = m
    .map((h) => h.ageSec)
    .filter((h) => typeof h === "number" && Number.isFinite(h) && h >= 0);
  const ageSec =
    d.length > 0 ? Math.min(...d) : (network.freshness?.ageSec ?? null);
  const N =
    r?.state === "stale"
      ? probeStatus({
          online: a?.online,
          refreshFailed: network.freshness?.refreshFailed,
          ageSec,
        })
      : r?.state === "refresh-failed"
        ? "刷新失败"
        : "";
  const b = r?.route
    ? ` · ${r.route.label}${r.route.source === "manual" ? "（手动）" : r.route.source === "auto-best" ? "（多线择优）" : ""}`
    : "";
  const v = N ? `${l} · ${o}${b} · ${N}` : `${l} · ${o}${b}`;
  const g = targetStates(m);
  if (g.length > 0) {
    const h = N ? v : `${v} · 近 1 小时均值，以下为最新探测`;
    return {
      plain: h,
      structured: {
        variant: "network-targets",
        heading: h,
        rows: g,
      },
    };
  }
  const x =
    N ||
    (r?.targetNames?.length
      ? r.targetNames.join("、")
      : r && r.targetCount === 0
        ? "未配置线路"
        : "暂无线路明细");
  return {
    plain: `${l} · ${o}${b}：${x}`,
    structured: {
      variant: "metric",
      heading: `${l} · ${o}${b}`,
      primary: x,
      details: [],
    },
  };
}
function networkTone(e) {
  if (e.state === "loading") {
    return null;
  }
  return {
    latency: e.trend24h.map((n) => n.latencyMs),
    loss: e.trend24h.map((n) => n.lossPct),
  };
}
const TONE_COLORS = {
  good: "#10b981",
  warn: "#f59e0b",
  bad: "#ef4444",
  empty: "rgba(148, 163, 184, 0.4)",
};
const BAR_COLORS = {
  fill: "rgba(148, 163, 184, 0.45)",
  track: "rgba(148, 163, 184, 0.12)",
  warn: "#f59e0b",
  bad: "#ef4444",
};
const chartCache = {};
let barColors = null;
const themeListeners = new Set();
let themeObserver = null;
let themeSignature = "";
const readThemeSignature = () => {
  const document_documentElement = document.documentElement;
  return `${document_documentElement.className}|${document_documentElement.dataset.glass ?? ""}|${document_documentElement.getAttribute("style") ?? ""}`;
};
function onThemeChange(e) {
  themeListeners.add(e);
  if (!themeObserver) {
    themeSignature = readThemeSignature();
    themeObserver = new MutationObserver(() => {
      const n = readThemeSignature();
      if (n !== themeSignature) {
        themeSignature = n;
        for (const a of Object.keys(chartCache)) {
          delete chartCache[a];
        }
        barColors = null;
        for (const a of themeListeners) {
          a();
        }
      }
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-glass"],
    });
  }
  return () => {
    themeListeners.delete(e);
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
  };
}
const resizeCallbacks = new WeakMap();
const pendingResizes = new Set();
let resizeObserver = null;
let resizeTimer = 0;
let resizeFrame = 0;
function flushResizes() {
  resizeFrame = 0;
  const e = [...pendingResizes];
  pendingResizes.clear();
  for (const n of e) {
    n();
  }
}
function observeResize(e, n) {
  resizeCallbacks.set(e, n);
  if (typeof ResizeObserver === "function") {
    resizeObserver ??= new ResizeObserver((a) => {
      for (const s of a) {
        const r = resizeCallbacks.get(s.target);
        if (r) {
          pendingResizes.add(r);
        }
      }
      if (pendingResizes.size !== 0) {
        if (resizeTimer) {
          clearTimeout(resizeTimer);
        }
        resizeTimer = window.setTimeout(() => {
          resizeTimer = 0;
          if (!resizeFrame) {
            resizeFrame = requestAnimationFrame(flushResizes);
          }
        }, 60);
      }
    });
    resizeObserver.observe(e);
  }
  return () => {
    resizeCallbacks.delete(e);
    pendingResizes.delete(n);
    resizeObserver?.unobserve?.(e);
  };
}
function readBarColors(e) {
  if (!barColors) {
    const n = getComputedStyle(e);
    const a = (s, r) => n.getPropertyValue(s).trim() || r;
    barColors = {
      fill: a("--list-bar-fill", BAR_COLORS.fill),
      track: a("--list-bar-track", BAR_COLORS.track),
      warn: a("--quality-warning", BAR_COLORS.warn),
      bad: a("--quality-critical", BAR_COLORS.bad),
    };
  }
  return barColors;
}
function barTone(e) {
  switch (e) {
    case "good":
      return "good";
    case "warning":
      return "warn";
    case "critical":
      return "bad";
    default:
      return "empty";
  }
}
function MiniChart({
  sid,
  metric,
  values,
  nowSec,
  variant = "card",
  interactive = true,
  lossValues = null,
  scope,
  className = "",
}) {
  const m = useRef(null);
  const d = useRef("mouse");
  const i = useRef(23);
  const N = (h, f, k) => {
    const m_current = m.current;
    const w = tooltip;
    if (!m_current || !values) {
      return;
    }
    const T = Math.max(0, Math.min(23, h));
    i.current = T;
    const { start, end } = hourWindow(nowSec, T);
    const R =
      metric === "latency" && lossValues ? (lossValues[T] ?? null) : undefined;
    const O = trendTooltip(metric, start, end, values[T] ?? null, R);
    m_current.setAttribute("data-tooltip", O.plain);
    w.setContent(m_current, O.structured);
    if (k !== "pointer") {
      w.show(m_current, null, O.structured, {
        placement: "top",
        followCursor: false,
        pinned: k === "touch",
      });
      return;
    }
    if (w.isOpen(m_current)) {
      w.move(m_current, f);
    } else {
      w.show(m_current, f, O.structured, {
        placement: "top",
        followCursor: true,
      });
    }
  };
  const b = {
    onPointerDown: (h) => {
      d.current = h.pointerType;
    },
    onPointerMove: (h) => {
      if (h.pointerType !== "touch") {
        N(
          hourIndexAt(h.currentTarget.getBoundingClientRect(), h.clientX),
          h.nativeEvent,
          "pointer",
        );
      }
    },
    onPointerOut: (h) => {
      if (h.pointerType !== "touch") {
        if (!(h.relatedTarget && h.currentTarget.contains(h.relatedTarget))) {
          tooltip.close(h.currentTarget);
        }
      }
    },
    onClick: (h) => {
      h.stopPropagation();
      if (d.current === "touch") {
        N(
          hourIndexAt(h.currentTarget.getBoundingClientRect(), h.clientX),
          h.nativeEvent,
          "touch",
        );
        return;
      }
      if (interactive) {
        tooltip.close(h.currentTarget);
        openTargetPicker(sid, h.currentTarget, scope);
      }
    },
    onFocus: () => N(23, null, "keyboard"),
    onBlur: (h) => tooltip.close(h.currentTarget),
    onKeyDown: (h) => {
      if (interactive && (h.key === "Enter" || h.key === " ")) {
        h.preventDefault();
        h.stopPropagation();
        tooltip.close(h.currentTarget);
        openTargetPicker(sid, h.currentTarget, scope);
        return;
      }
      const f = {
        ArrowLeft: i.current - 1,
        ArrowRight: i.current + 1,
        Home: 0,
        End: 23,
      };
      if (h.key in f) {
        h.preventDefault();
        N(f[h.key], null, "keyboard");
      }
    },
  };
  const v = useRef(null);
  useEffect(() => {
    const m_current = m.current;
    const v_current = v.current;
    if (!m_current || !v_current || (variant === "card" && !values)) {
      return;
    }
    let k = 0;
    let y = 0;
    let w = 0;
    const T = (R = false) => {
      const O = m_current.clientWidth || (variant === "card" ? 80 : 0);
      const D = m_current.clientHeight || (variant === "card" ? 10 : 0);
      if (!O || !D) {
        k = 0;
        y = 0;
        return;
      }
      const L = window.devicePixelRatio || 1;
      if (!R && O === k && D === y && L === w) {
        return;
      }
      k = O;
      y = D;
      w = L;
      const U = Math.round(O * L);
      const V = Math.round(D * L);
      if (v_current.width !== U) {
        v_current.width = U;
      }
      if (v_current.height !== V) {
        v_current.height = V;
      }
      const M = v_current.getContext("2d");
      if (!M) {
        return;
      }
      M.setTransform(L, 0, 0, L, 0, 0);
      M.clearRect(0, 0, O, D);
      if (variant === "list") {
        const p = readBarColors(m_current);
        const A =
          values && values.length
            ? values
            : Array.from(
                {
                  length: 24,
                },
                () => null,
              );
        const I = A.length;
        const q = O / I;
        const G = Math.max(1, q - (q >= 3 ? 1 : 0.5));
        for (let W = 0; W < I; W++) {
          const Q = A[W] ?? null;
          const ne = W * q;
          if (Q === null) {
            M.globalAlpha = 0.2;
            M.fillStyle = p.track;
            M.fillRect(ne, D - 1.5, G, 1.5);
            continue;
          }
          if (metric === "latency") {
            const re = classifyLatency(Q);
            const ue = Math.max(0.22, Math.min(Q, 400) / 400);
            const me = Math.max(2, Math.round(D * ue));
            M.globalAlpha = re === "good" ? 0.62 : 0.95;
            M.fillStyle =
              re === "critical" ? p.bad : re === "warning" ? p.warn : p.fill;
            M.fillRect(ne, D - me, G, me);
          } else {
            const re = classifyPacketLoss(Q);
            if (Q < 0.1) {
              M.globalAlpha = 0.35;
              M.fillStyle = p.fill;
              M.fillRect(ne, D - 1.5, G, 1.5);
            } else {
              const ue = Math.max(
                re === "good" ? 0.25 : 0.35,
                Math.min(Q, 100) / 100,
              );
              const me = Math.max(re === "good" ? 2 : 3, Math.round(D * ue));
              M.globalAlpha = re === "good" ? 0.5 : 0.95;
              M.fillStyle =
                re === "critical" ? p.bad : re === "warning" ? p.warn : p.bad;
              M.fillRect(ne, D - me, G, me);
            }
          }
        }
        M.globalAlpha = 1;
        return;
      }
      if (!chartCache[metric]) {
        const p = getComputedStyle(m_current);
        const A = (I, q) =>
          p.getPropertyValue(`--mini-${metric}-${I}`).trim() || q;
        chartCache[metric] = {
          good: A("good", TONE_COLORS.good),
          warn: A("warn", TONE_COLORS.warn),
          bad: A("bad", TONE_COLORS.bad),
          empty: A("empty", TONE_COLORS.empty),
        };
      }
      const H = chartCache[metric];
      const _ = O / 24;
      const j = Math.max(1, _ - 1);
      values.forEach((p, A) => {
        const I =
          metric === "latency" ? classifyLatency(p) : classifyPacketLoss(p);
        M.fillStyle = H[barTone(I)];
        M.fillRect(A * _ + 0.5, 0, j, D);
      });
    };
    T(true);
    const P = observeResize(m_current, () => T(false));
    const S = onThemeChange(() => T(true));
    return () => {
      P();
      S();
    };
  }, [metric, values, variant]);
  const g =
    variant === "list"
      ? "ds-list-mini"
      : metric === "latency"
        ? "latency-mini-chart"
        : "packet-loss-mini-chart";
  const x = metric === "latency" ? "延迟" : "丢包率";
  return (
    <div
      ref={m}
      {...b}
      className={[
        g,
        interactive ? "cursor-pointer" : "cursor-default",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-sid={sid}
      role={interactive ? "button" : "img"}
      tabIndex={0}
      aria-label={`${x}最近 24 小时趋势`}
      data-tooltip-placement="top"
      data-tooltip-follow="cursor"
      data-tooltip-manual="true"
    >
      {values || variant === "list" ? (
        <canvas ref={v} className="mini-chart-canvas" aria-hidden="true" />
      ) : null}
    </div>
  );
}
function MetricTooltip({ sid, metric, network, online, children }) {
  const l = useRef(null);
  const o = networkState(network);
  const u = metric === "latency" ? network.latencyMs : network.lossPct;
  const c = metric === "latency" && u === null && network.unresponsive === true;
  const m =
    u !== null
      ? metric === "latency"
        ? `${Math.round(u)} ms`
        : `${formatPercent(u)} %`
      : c
        ? "无响应"
        : networkStatusText(network);
  const d = c
    ? "critical"
    : metric === "latency"
      ? classifyLatency(u)
      : classifyPacketLoss(u);
  const i = networkTooltip(network, {
    online,
  });
  useEffect(() => {
    const l_current = l.current;
    if (l_current) {
      tooltip.setContent(l_current, i.structured);
    }
  });
  const id = metric === "latency" ? `${sid}_LATENCY` : `${sid}_PACKET_LOSS`;
  return (
    <div
      ref={l}
      className="metric-item cursor-default"
      data-field={metric}
      data-tooltip={i.plain}
      data-tooltip-placement="top"
      tabIndex={0}
    >
      <div className="flex justify-between items-center mb-1">
        <div className="flex items-center gap-1 text-theme-secondary">
          <Icon name={metric === "latency" ? "latency" : "packet-loss"} />
          <span className="text-xs font-medium">
            {metric === "latency" ? "延迟" : "丢包率"}
          </span>
          <button
            type="button"
            className="ml-auto opacity-50 hover:opacity-100 transition-opacity cursor-pointer"
            data-action="select-target"
            data-sid={sid}
            onClick={(b) => {
              b.stopPropagation();
              tooltip.close(b.currentTarget);
              openTargetPicker(sid, b.currentTarget, network.scope);
            }}
            aria-label={`切换${metric === "latency" ? "延迟" : "丢包率"}监控目标`}
            data-tooltip="切换目标"
            data-tooltip-placement="top"
          >
            <Icon name="adjust" size="xs" />
          </button>
        </div>
        <span
          id={id}
          className="text-xs font-normal network-quality-severity-text"
          data-network-quality-severity={d}
          data-read-state={o || "no_data"}
          {...(u !== null
            ? {
                [metric === "latency" ? "data-latency" : "data-packet-loss"]:
                  String(u),
              }
            : {})}
        >
          {m}
        </span>
      </div>
      {children}
    </div>
  );
}
const NetworkMetrics = memo(function ({ sid, network, online }) {
  const network_1 = network ?? EMPTY_NETWORK;
  const l = networkTone(network_1);
  const o = network_1.trend24h.length
    ? network_1.trend24h[network_1.trend24h.length - 1].endAt
    : Math.floor(Date.now() / 1000);
  return (
    <div className="network-quality-metrics card-section-network-quality card-metric-flat">
      <div className="grid grid-cols-2 gap-3">
        <MetricTooltip
          sid={sid}
          metric="latency"
          network={network_1}
          online={online}
        >
          <MiniChart
            sid={sid}
            metric="latency"
            values={l?.latency ?? null}
            nowSec={o}
            scope={network_1.scope}
          />
        </MetricTooltip>
        <MetricTooltip
          sid={sid}
          metric="packet-loss"
          network={network_1}
          online={online}
        >
          <MiniChart
            sid={sid}
            metric="packet_loss"
            values={l?.loss ?? null}
            nowSec={o}
            scope={network_1.scope}
          />
        </MetricTooltip>
      </div>
    </div>
  );
});
const P_2_1 = PRECISION_FALLBACK_LABELS;
const QUIET_NOTICES = new Set([
  "offline-no-data",
  "awaiting-report",
  "data-unavailable",
  "time-zone-changed",
  "boundary-estimated",
  "history-incomplete",
]);
function precisionNotes(precision) {
  if (precision) {
    return precision.notices
      .map((n) => {
        if (QUIET_NOTICES.has(n) && precision.message) {
          return precision.message;
        }
        if (n === "boundary-estimated" && precision.countedSince !== null) {
          const a = BusinessTime.parts(precision.countedSince * 1000);
          return `${a.month0 + 1}月${a.day}日起统计`;
        }
        if (n === "reset-scheduled" && precision.effectiveAt !== null) {
          return `新的重置时间自 ${BusinessTime.monthDayTime(precision.effectiveAt * 1000)} 起生效`;
        }
        return P_2_1[n];
      })
      .join("；");
  }
  return "";
}
function expiryInfo(node) {
  const daysLeft = node.expiry.daysLeft ?? 999;
  const a =
    node.disk && node.disk.used !== null && node.disk.total !== null
      ? {
          used: node.disk.used,
          total: node.disk.total,
        }
      : null;
  const s = NodeMetrics.diskReading(node.fullestDisk, a);
  const r = (o) => `${formatBytes(o.used)} / ${formatBytes(o.total)}`;
  const mem = node.memory?.usage ?? null;
  return {
    online: node.online,
    region: node.region.code ?? "UNKNOWN",
    groupIds: node.groups.map((o) => o.id),
    cpu: node.cpu.usage,
    cores: node.cpu.logicalCores || node.cpu.cores || 0,
    mem,
    memUsed: node.memory?.used ?? null,
    memTotal: node.memory?.total ?? null,
    memAvailable: node.memory?.available ?? null,
    swapUsed: node.swap
      ? node.swap.used
      : node.swapState === "disabled"
        ? 0
        : null,
    swapTotal: node.swap
      ? node.swap.total
      : node.swapState === "disabled"
        ? 0
        : null,
    hasSwap: node.swap !== null,
    diskPct: node.fullestDisk?.percent ?? node.disk?.usage ?? null,
    diskName: s.name,
    diskDetail: s.capacity ? `${s.whole ? "" : "合计 "}${r(s.capacity)}` : "",
    diskWholeText: s.whole ? r(s.whole) : "",
    netIn: node.net.inSpeed,
    netOut: node.net.outSpeed,
    totalIn: node.net.inTotal,
    totalOut: node.net.outTotal,
    unitBase: node.traffic.unitBase,
    daysLeft,
    expireLevel: daysLeft < 0 ? "error" : daysLeft <= 7 ? "warning" : null,
    cpuText: node.cpu.usage === null ? "N/A" : node.cpu.usage.toFixed(2),
    memText: mem === null ? "N/A" : mem.toFixed(2),
    expireText:
      node.expiry.state === "unset" ? "--" : expiryLabel(node.expiry.at),
    uptimeText: node.online ? uptimeDays(node.uptime) : "--",
  };
}
function platformOf(node) {
  return platformLabel({
    host: {
      platform: node.os.platform ?? undefined,
      platformVersion: node.os.version ?? undefined,
    },
  });
}
function loadText(node) {
  if (node.load) {
    return `Load ${node.load.map((n) => n.toFixed(2)).join(" ")}`;
  }
  return "";
}
function sensorText(node) {
  const { temperature, fan } = node.diagnostics;
  const s = [];
  if (temperature) {
    s.push(
      `${temperature.kind === "other" ? "GPU" : "CPU"} ${temperature.valueC.toFixed(1)}°C`,
    );
  }
  if (fan) {
    s.push(`Fan ${Math.round(fan.rpm)} RPM`);
  }
  return s.join(" · ");
}
const CYCLE_NAMES = {
  monthly: "月度",
  quarterly: "季度",
  semiannual: "半年",
  yearly: "年度",
  "two-yearly": "两年",
  "three-yearly": "三年",
  custom: "自定义",
  "one-time": "一次性",
};
const CYCLE_MONTHS = {
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
  "two-yearly": 24,
  "three-yearly": 36,
};
function cycleName(period) {
  if (!period || period.kind === "unknown") {
    return "月度";
  }
  const n = period.kind === "billing" ? period.billingCycle : period.kind;
  return (n && CYCLE_NAMES[n]) || "周期";
}
function cycleDetail(period) {
  if (!period) {
    return "N/A";
  }
  if (period.kind === "one-time") {
    return "一次性";
  }
  if (period.kind === "custom" && period.days) {
    return `自定义${period.days}天`;
  }
  const n = period.billingCycle ? CYCLE_MONTHS[period.billingCycle] : undefined;
  if (n) {
    return `${CYCLE_NAMES[period.billingCycle]}（${n}个月）`;
  }
  if (!period.resetDay) {
    return "N/A";
  }
  if (period.resetMinute === null) {
    return `每月 ${period.resetDay} 号`;
  }
  const a = `${String(Math.floor(period.resetMinute / 60)).padStart(2, "0")}:${String(period.resetMinute % 60).padStart(2, "0")}`;
  return `每月 ${period.resetDay} 日 ${a} · ${BusinessTime.LABEL}`;
}
function trafficNotes(e) {
  return precisionNotes(e.precision);
}
function trafficInfo(traffic) {
  const missing = traffic.unlimited === null;
  const failed = !missing && traffic.used === null;
  const s = traffic.unlimited === true;
  const barPercent = s ? 100 : (traffic.usage ?? 0);
  return {
    missing,
    readState: missing
      ? "ok"
      : traffic.readState === "no-data"
        ? "no_data"
        : traffic.readState,
    failed,
    unitBase: traffic.unitBase,
    used: traffic.used ?? 0,
    limit: traffic.limit ?? 0,
    unlimited: s,
    ratio: Math.round(traffic.usage ?? 0),
    barPercent,
    level: s ? "unlimited" : usageLevel(barPercent),
    todayUsed: traffic.todayUsed,
    usedIn: traffic.inUsed,
    usedOut: traffic.outUsed,
    stateLabel:
      traffic.readState === "error" ||
      traffic.precision?.category === "data-error"
        ? "失败"
        : "暂无",
    periodLabel: !missing && !failed ? cycleName(traffic.period) : "流量",
    periodText: cycleDetail(traffic.period),
    nextReset: traffic.resetAt
      ? traffic.resetTimeZone
        ? formatDate(traffic.resetAt, {
            timeZone: traffic.resetTimeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          })
        : BusinessTime.dateKey(traffic.resetAt * 1000)
      : "N/A",
    note: trafficNotes(traffic),
  };
}
let nearObserver = null;
const nearCallbacks = new WeakMap();
function ensureNearObserver() {
  if (!(nearObserver || typeof IntersectionObserver !== "function")) {
    nearObserver = new IntersectionObserver(
      (e) => {
        for (const n of e) {
          n.target.toggleAttribute("data-near", n.isIntersecting);
          nearCallbacks.get(n.target)?.(
            n.isIntersecting,
            n.boundingClientRect.height,
          );
        }
      },
      {
        rootMargin: "100% 0px",
      },
    );
  }
  return nearObserver;
}
function unobserveNear(e) {
  if (!e) {
    return;
  }
  const n = ensureNearObserver();
  if (!n) {
    e.setAttribute("data-near", "");
    return;
  }
  n.observe(e);
  return () => n.unobserve(e);
}
function nearRefs() {
  const map = new Map();
  return (n) => {
    let a = map.get(n);
    if (!a) {
      a = (s) => unobserveNear(s);
      map.set(n, a);
    }
    return a;
  };
}
function useNearViewport(eager) {
  const [n, a] = useState(() => ({
    near: eager || typeof IntersectionObserver !== "function",
    height: 0,
  }));
  return [
    useCallback((r) => {
      if (!r) {
        return;
      }
      nearCallbacks.set(r, (near, u) =>
        a((c) => {
          if (near) {
            if (c.near) {
              return c;
            }
            return {
              near,
              height: c.height,
            };
          }
          return {
            near,
            height: c.near ? u : c.height,
          };
        }),
      );
      const l = unobserveNear(r);
      return () => {
        nearCallbacks.delete(r);
        l?.();
      };
    }, []),
    n,
  ];
}
function shellStyle(height) {
  return {
    "--shell-height": `${height}px`,
  };
}
function sizeEstimator(e, n, a) {
  return (s) => {
    if (!s || typeof ResizeObserver !== "function") {
      return;
    }
    const r = () => {
      const o =
        (a ? s.querySelector(`${a}[data-near]:not([data-shell])`) : null) ??
        s.querySelector(`${e}[data-near]:not([data-shell])`);
      const u = o ? o.getBoundingClientRect().height : 0;
      if (u > 0) {
        s.style.setProperty(n, `${u}px`);
      }
    };
    const l = new ResizeObserver(r);
    l.observe(s);
    r();
    return () => l.disconnect();
  };
}
const measureCard = sizeEstimator(".server-card", "--card-estimate");
const measureRow = sizeEstimator(
  ".ds-list-row",
  "--row-estimate",
  ".ds-list-row:not([data-has-tags])",
);
function eagerCount(e, n, a) {
  if (typeof window === "undefined") {
    return 1;
  }
  const s = history.state?.dsScrollY;
  const r = Math.max(window.scrollY, typeof s === "number" ? s : 0);
  return (
    Math.max(1, Math.floor((availableWidth() + a) / (e + a))) *
    Math.max(1, Math.ceil((r + window.innerHeight) / n))
  );
}
const tagDotStyle = (e) => ({
  "--tag-dot": e,
});
function TagChip({
  tag,
  isAdmin,
  purchase,
  hidden,
  regular,
  variant = "card",
}) {
  const o = tag.name != null ? String(tag.name) : "";
  const u = tagColor(tag.color);
  const c = safeLink(tag.href);
  const m = !!(c && (c.external || purchase || c.href.startsWith("/go/")));
  const d = purchase
    ? {
        "data-purchase-tag": "1",
      }
    : regular
      ? {
          "data-regular-tag": "1",
        }
      : {};
  const i = o
    ? {
        "data-tooltip": o,
        "data-tooltip-placement": "top",
      }
    : {};
  if (variant === "list") {
    const h = c ? `${isAdmin ? "打开链接：" : "打开："}${o}` : `标签：${o}`;
    const f = (
      <>
        {purchase ? (
          <Icon name="merchant" size="xs" className="ds-list-tag-icon" />
        ) : (
          <span
            className="ds-list-tag-dot"
            style={tagDotStyle(u)}
            aria-hidden="true"
          />
        )}
        <span className="ds-list-tag-label">{o}</span>
        {c && !purchase ? (
          <Icon name="arrow-up-right" size="xs" className="ds-list-tag-ext" />
        ) : null}
      </>
    );
    if (c) {
      return (
        <a
          className="ds-list-tag-chip"
          hidden={hidden}
          aria-label={h}
          href={c.href}
          {...(m
            ? {
                target: "_blank",
                rel: "noopener noreferrer",
              }
            : {})}
          onClick={(k) => k.stopPropagation()}
          {...d}
          {...i}
        >
          {f}
        </a>
      );
    }
    return (
      <span
        className="ds-list-tag-chip"
        hidden={hidden}
        aria-label={h}
        {...d}
        {...i}
      >
        {f}
      </span>
    );
  }
  const N = `tag-item nodelux-tag-chip inline-flex items-center gap-0.5 px-1.5 py-0.5 text-11 font-medium rounded whitespace-nowrap no-underline transition-all ${isAdmin || c ? "cursor-pointer hover:opacity-80" : "cursor-default"}`;
  const b = {
    backgroundColor: `${u}15`,
    border: `1px solid ${u}30`,
    color: u,
    display: hidden ? "none" : undefined,
  };
  const v = c
    ? `${isAdmin ? "打开链接：" : "打开："}${o}`
    : isAdmin
      ? `管理标签：${o}`
      : `标签：${o}`;
  const g = tagIconName(tag.icon);
  const x = (
    <>
      {g !== "none" ? <TagIcon name={g} className="text-[10px]" /> : null}
      <span className="nodelux-tag-label">{o}</span>
    </>
  );
  if (c) {
    return (
      <a
        className={N}
        style={b}
        aria-label={v}
        href={c.href}
        {...(m
          ? {
              target: "_blank",
              rel: "noopener noreferrer",
            }
          : {})}
        onClick={(h) => h.stopPropagation()}
        {...d}
        {...i}
      >
        {x}
      </a>
    );
  }
  return (
    <span className={N} style={b} aria-label={v} {...d} {...i}>
      {x}
    </span>
  );
}
const tagWidths = new WeakMap();
const tagMeasureQueue = new Set();
const tagLayoutQueue = new Set();
const tagRows = new WeakMap();
let tagRowObserver = null;
let tagMeasurePending = false;
let tagLayoutFrame = 0;
let tagMeasureCtx = null;
function textWidth(e, n) {
  tagMeasureCtx ??= document.createElement("canvas").getContext("2d");
  if (tagMeasureCtx) {
    tagMeasureCtx.font = n;
    return tagMeasureCtx.measureText(e).width;
  }
  return e.length * 7;
}
function fitTags(e) {
  const { row } = e;
  const a = getComputedStyle(row);
  const s =
    row.clientWidth -
    (parseFloat(a.paddingLeft) || 0) -
    (parseFloat(a.paddingRight) || 0);
  if (s <= 0) {
    return null;
  }
  let r = tagWidths.get(row);
  if (!r || r.signature !== e.signature) {
    if (!e.allShown()) {
      return null;
    }
    const widths = Array.from(
      row.querySelectorAll("[data-regular-tag]"),
      (x) => x.getBoundingClientRect().width,
    );
    if (widths.length > 0 && widths.every((x) => x === 0)) {
      return null;
    }
    r = {
      signature: e.signature,
      widths,
      lastRowWidth: Math.round(s),
    };
    tagWidths.set(row, r);
  } else {
    r.lastRowWidth = Math.round(s);
  }
  const l = parseFloat(a.columnGap || a.gap || "4") || 4;
  const o = Array.from(
    row.querySelectorAll("[data-purchase-tag]"),
    (g) => g.getBoundingClientRect().width,
  );
  const u = Array.from(
    row.querySelectorAll("[data-tag-fixed]"),
    (g) => g.getBoundingClientRect().width,
  ).filter((g) => g > 0);
  const c = row.querySelector("[data-tag-sep]");
  const m =
    c && o.length > 0 && getComputedStyle(c).display !== "none"
      ? c.getBoundingClientRect().width || 5
      : 0;
  const d = row.querySelector("[data-tag-more]");
  const i = d ? getComputedStyle(d) : null;
  const N = i
    ? parseFloat(i.paddingLeft) +
      parseFloat(i.paddingRight) +
      parseFloat(i.borderLeftWidth) +
      parseFloat(i.borderRightWidth)
    : 0;
  const b = i ? `${i.fontWeight} ${i.fontSize} ${i.fontFamily}` : "";
  const v = Math.max(0, s - 1);
  for (let visible = e.maxCount; visible >= 0; visible--) {
    const x = e.regularCount - visible;
    const h = r.widths.slice(0, visible);
    if (x > 0) {
      h.push(Math.ceil(textWidth(`+${x}`, b)) + N);
    }
    if (m > 0 && (visible > 0 || x > 0)) {
      h.push(m);
    }
    h.push(...o, ...u);
    const f =
      h.reduce((acc, item) => acc + item, 0) + l * Math.max(0, h.length - 1);
    if (f <= v) {
      return {
        visible,
        spare: Math.max(0, Math.floor(v - f)),
      };
    }
  }
  return {
    visible: 0,
    spare: 0,
  };
}
function flushTagMeasure() {
  tagMeasurePending = false;
  const e = [...tagMeasureQueue];
  tagMeasureQueue.clear();
  const n = e.map((a) => [a, fitTags(a)]);
  flushSync(() => {
    for (const [a, s] of n) {
      if (s !== null) {
        a.apply(s);
      }
    }
  });
}
function flushTagLayout() {
  tagLayoutFrame = 0;
  const e = [...tagLayoutQueue];
  tagLayoutQueue.clear();
  const n = e.map((a) => [a, fitTags(a)]);
  for (const [a, s] of n) {
    if (s !== null) {
      a.apply(s);
    }
  }
}
function queueTagMeasure(e) {
  tagMeasureQueue.add(e);
  if (!tagMeasurePending) {
    tagMeasurePending = true;
    queueMicrotask(flushTagMeasure);
  }
}
function watchTagRow(e) {
  const e_row = e.row;
  tagRows.set(e_row, e);
  if (typeof ResizeObserver === "function") {
    tagRowObserver ??= new ResizeObserver((a) => {
      for (const s of a) {
        const r = tagRows.get(s.target);
        if (!r) {
          continue;
        }
        const l = tagWidths.get(r.row);
        const o = Math.round(s.contentRect.width);
        if (!(l && l.signature === r.signature && l.lastRowWidth === o)) {
          tagLayoutQueue.add(r);
        }
      }
      if (!tagLayoutFrame && tagLayoutQueue.size > 0) {
        tagLayoutFrame = requestAnimationFrame(flushTagLayout);
      }
    });
    tagRowObserver.observe(e_row);
  }
  return () => {
    tagRows.delete(e_row);
    tagMeasureQueue.delete(e);
    tagLayoutQueue.delete(e);
    tagRowObserver?.unobserve?.(e_row);
  };
}
let tagPopover = null;
let tagOpenTimer;
let tagCloseTimer;
let usedKeyboard = false;
const tagPopoverListeners = new Set();
const notifyTagPopover = () => tagPopoverListeners.forEach((e) => e());
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (usedKeyboard = true), true);
  document.addEventListener("pointerdown", () => (usedKeyboard = false), true);
}
function clearTagTimers() {
  clearTimeout(tagOpenTimer);
  clearTimeout(tagCloseTimer);
}
function showTagPopover(trigger, tags, isAdmin, pinned = false) {
  clearTagTimers();
  tagPopover = {
    trigger,
    tags,
    isAdmin,
    pinned,
  };
  notifyTagPopover();
}
function hideTagPopover() {
  clearTagTimers();
  if (tagPopover) {
    tagPopover = null;
    notifyTagPopover();
  }
}
function scheduleTagPopover(currentTarget, n, isAdmin, s = 120) {
  clearTagTimers();
  tagOpenTimer = setTimeout(
    () => showTagPopover(currentTarget, n(), isAdmin),
    s,
  );
}
function scheduleTagClose(e = 180) {
  if (!tagPopover?.pinned) {
    clearTimeout(tagOpenTimer);
    clearTimeout(tagCloseTimer);
    tagCloseTimer = setTimeout(hideTagPopover, e);
  }
}
function isKeyboardUser() {
  return usedKeyboard;
}
function toggleTagPopover(currentTarget, n, isAdmin) {
  if (tagPopover && tagPopover.trigger === currentTarget) {
    hideTagPopover();
  } else {
    showTagPopover(currentTarget, n, isAdmin, true);
  }
}
function useTagPopover() {
  return useSyncExternalStore(
    (e) => {
      tagPopoverListeners.add(e);
      return () => {
        tagPopoverListeners.delete(e);
      };
    },
    () => tagPopover,
  );
}
function popoverPosition(trigger, n) {
  const a = trigger.getBoundingClientRect();
  const s = trigger.closest(".server-card")?.getBoundingClientRect() ?? a;
  const r = n.getBoundingClientRect();
  const l = 8;
  const { innerWidth, innerHeight } = window;
  const c = (N, b, v) => Math.min(v, Math.max(b, N));
  const m = c(
    s.left + (s.width - r.width) / 2,
    l,
    Math.max(l, innerWidth - r.width - l),
  );
  const d = innerHeight - a.bottom >= r.height + l;
  const i = c(
    d ? a.bottom + l : a.top - r.height - l,
    l,
    Math.max(l, innerHeight - r.height - l),
  );
  n.style.left = `${Math.round(m)}px`;
  n.style.top = `${Math.round(i)}px`;
}
function TagPopover() {
  const e = useTagPopover();
  const n = useRef(null);
  const a = useRef(null);
  if (e) {
    a.current = e;
  }
  const s = e ?? a.current;
  useLayoutEffect(() => {
    const n_current = n.current;
    if (!n_current || !e) {
      return;
    }
    popoverPosition(e.trigger, n_current);
    const l = () => popoverPosition(e.trigger, n_current);
    const o = (c) => {
      const c_target = c.target;
      if (!(n_current.contains(c_target) || e.trigger.contains(c_target))) {
        hideTagPopover();
      }
    };
    const u = (c) => {
      if (c.key === "Escape") {
        hideTagPopover();
      }
    };
    window.addEventListener("scroll", l, {
      passive: true,
      capture: true,
    });
    window.addEventListener("resize", l, {
      passive: true,
    });
    document.addEventListener("pointerdown", o, true);
    document.addEventListener("keydown", u, true);
    return () => {
      window.removeEventListener("scroll", l, {
        capture: true,
      });
      window.removeEventListener("resize", l);
      document.removeEventListener("pointerdown", o, true);
      document.removeEventListener("keydown", u, true);
    };
  }, [e]);
  return createPortal(
    <div id="nodelux-tag-tooltip-portal">
      <div
        ref={n}
        className="nodelux-tag-tooltip"
        role="dialog"
        aria-hidden={e ? "false" : "true"}
        data-open={e ? "true" : "false"}
        tabIndex={-1}
        onMouseEnter={() => clearTimeout(tagCloseTimer)}
        onMouseLeave={() => scheduleTagClose(180)}
        onPointerDown={() => clearTimeout(tagCloseTimer)}
      >
        {s ? (
          <>
            <div className="nodelux-tag-tooltip-header">
              {"另外 "}
              {s.tags.length}
              {" 个标签"}
            </div>
            <div className="nodelux-tag-tooltip-list">
              {s.tags.map((r, l) => (
                <TagChip tag={r} isAdmin={s.isAdmin} key={l} />
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
const MAX_VISIBLE_TAGS = 5;
const spare = 52;
const tagShape = (e) => ({
  name: e.name,
  color: e.color ?? undefined,
  icon: e.icon ?? undefined,
  href: e.href ?? undefined,
});
function TagRow({ sid, tags, isAdmin, variant = "card" }) {
  const r = useRef(null);
  const l = tags.map(tagShape);
  const o = l.filter((w, T) => tags[T].kind === "normal");
  const u = l.filter((w, T) => tags[T].kind === "purchase");
  const c = Math.min(MAX_VISIBLE_TAGS, o.length);
  const signature = JSON.stringify(tags);
  const [d, i] = useState({
    signature,
    visible: c,
    spare,
  });
  const N = d.signature === signature;
  const b = N ? Math.min(d.visible, c) : c;
  const v = N ? d.spare : spare;
  const g = useRef(b);
  g.current = b;
  useLayoutEffect(() => {
    const r_current = r.current;
    if (!r_current || o.length === 0) {
      return;
    }
    const T = {
      row: r_current,
      signature,
      regularCount: o.length,
      maxCount: c,
      allShown: () => g.current === c,
      apply: (P) =>
        i((S) => {
          if (
            S.signature === signature &&
            S.visible === P.visible &&
            S.spare === P.spare
          ) {
            return S;
          }
          return {
            signature,
            visible: P.visible,
            spare: P.spare,
          };
        }),
    };
    queueTagMeasure(T);
    return watchTagRow(T);
  }, [signature, c]);
  const x = o.length - b;
  const h = () => o.slice(b);
  const f = (currentTarget) => {
    tooltip.close();
    hideTagPopover();
    openTagEditor(sid, currentTarget);
  };
  if (variant === "list") {
    if (l.length === 0) {
      return null;
    }
    const w = u.length > 0 && (b > 0 || x > 0);
    return (
      <div
        ref={r}
        className="ds-list-tags"
        data-tag-count={String(l.length)}
        data-sid={sid}
        data-editable={isAdmin ? "true" : "false"}
      >
        {o.slice(0, c).map((T, P) => (
          <TagChip
            tag={T}
            isAdmin={isAdmin}
            regular
            hidden={P >= b}
            variant="list"
            key={P}
          />
        ))}
        {o.length > 0 ? (
          <button
            type="button"
            className="ds-list-tag-more"
            data-tag-more="1"
            hidden={x <= 0}
            aria-label={x > 0 ? `查看另外 ${x} 个标签` : "无溢出标签"}
            onMouseEnter={(T) => {
              if (x > 0) {
                scheduleTagPopover(T.currentTarget, h, isAdmin, 120);
              }
            }}
            onMouseLeave={() => scheduleTagClose(180)}
            onFocus={(T) => {
              if (x > 0 && isKeyboardUser()) {
                scheduleTagPopover(T.currentTarget, h, isAdmin, 80);
              }
            }}
            onBlur={() => scheduleTagClose(180)}
            onPointerDown={(T) => T.stopPropagation()}
            onClick={(T) => {
              if (!(x <= 0)) {
                T.preventDefault();
                T.stopPropagation();
                toggleTagPopover(T.currentTarget, h(), isAdmin);
              }
            }}
          >
            {x > 0 ? `+${x}` : ""}
          </button>
        ) : null}
        {u.length > 0 && o.length > 0 ? (
          <span
            className="ds-list-tag-sep"
            data-tag-sep="1"
            hidden={!w}
            aria-hidden="true"
          />
        ) : null}
        {u.map((T, P) => (
          <TagChip
            tag={T}
            isAdmin={isAdmin}
            purchase
            variant="list"
            key={`p${P}`}
          />
        ))}
        {isAdmin ? (
          <button
            type="button"
            className="ds-list-tag-edit"
            data-tag-fixed="1"
            aria-label="编辑标签"
            data-tooltip="编辑标签"
            onClick={(T) => {
              T.preventDefault();
              T.stopPropagation();
              f(T.currentTarget);
            }}
          >
            <Icon name="edit" size="xs" />
          </button>
        ) : null}
      </div>
    );
  }
  if (!isAdmin && l.length === 0) {
    return (
      <div
        className="nodelux-custom-tags-row"
        id={`${sid}_CUSTOM_TAGS`}
        data-tag-count="0"
        data-sid={sid}
        data-tag-tooltip="true"
        data-editable="false"
        data-empty-placeholder="true"
      />
    );
  }
  if (isAdmin && l.length === 0) {
    return (
      <div
        className="nodelux-custom-tags-row"
        id={`${sid}_CUSTOM_TAGS`}
        data-tag-count="0"
        data-sid={sid}
        data-tag-tooltip="true"
        data-editable="true"
      >
        <button
          type="button"
          className="nodelux-tag-add"
          aria-label="添加标签"
          onClick={(w) => {
            w.preventDefault();
            w.stopPropagation();
            f(w.currentTarget);
          }}
        >
          <Icon name="add" size="xs" />
          <span>添加标签</span>
        </button>
      </div>
    );
  }
  const k = o.length > 0 && v < spare;
  const y = isAdmin ? (
    <button
      type="button"
      className="nodelux-tag-edit"
      data-overlay={k ? "1" : undefined}
      aria-label="编辑标签"
      onClick={(w) => {
        w.preventDefault();
        w.stopPropagation();
        f(w.currentTarget);
      }}
    >
      <Icon name="add" size="xs" />
      <span>编辑</span>
    </button>
  ) : null;
  return (
    <div
      ref={r}
      className="nodelux-custom-tags-row"
      id={`${sid}_CUSTOM_TAGS`}
      data-tag-count={String(l.length)}
      data-has-purchase={u.length > 0 ? "1" : undefined}
      data-sid={sid}
      data-tag-tooltip="true"
      data-editable={isAdmin ? "true" : "false"}
      onClick={(w) => {
        if (!w.target.closest("a[href], button")) {
          if (isAdmin) {
            w.stopPropagation();
            f(w.currentTarget);
            return;
          }
          if (!(x <= 0)) {
            w.preventDefault();
            w.stopPropagation();
            toggleTagPopover(w.currentTarget, h(), isAdmin);
          }
        }
      }}
      onPointerDown={isAdmin ? undefined : (w) => w.stopPropagation()}
      onMouseEnter={(w) => {
        if (x > 0) {
          scheduleTagPopover(w.currentTarget, h, isAdmin, 120);
        }
      }}
      onMouseLeave={() => scheduleTagClose(180)}
      onFocus={(w) => {
        if (x > 0 && isKeyboardUser()) {
          scheduleTagPopover(w.currentTarget, h, isAdmin, 80);
        }
      }}
      onBlur={() => scheduleTagClose(180)}
      {...(!isAdmin && x > 0
        ? {
            tabIndex: 0,
          }
        : {})}
    >
      {o.slice(0, c).map((w, T) => (
        <TagChip tag={w} isAdmin={isAdmin} regular hidden={T >= b} key={T} />
      ))}
      {o.length > 0 ? (
        <button
          type="button"
          className={`nodelux-tag-more focus-ring-accent tag-item ${x > 0 ? "inline-flex" : "hidden"} items-center text-11 font-medium rounded whitespace-nowrap`}
          data-tag-more="1"
          tabIndex={0}
          aria-label={x > 0 ? `查看另外 ${x} 个标签` : "无溢出标签"}
          onClick={(w) => {
            if (!(x <= 0)) {
              w.preventDefault();
              w.stopPropagation();
              if (isAdmin) {
                f(w.currentTarget);
                return;
              }
              toggleTagPopover(w.currentTarget, h(), isAdmin);
            }
          }}
        >
          {x > 0 ? `+${x}` : ""}
        </button>
      ) : null}
      {u.length > 0 ? y : null}
      {u.map((w, T) => (
        <TagChip tag={w} isAdmin={isAdmin} purchase key={`p${T}`} />
      ))}
      {u.length === 0 ? y : null}
    </div>
  );
}
const PHONE_QUERY = "(max-width: 639.98px)";
function useIsPhone() {
  return useSyncExternalStore(
    (e) => {
      const n = window.matchMedia(PHONE_QUERY);
      n.addEventListener("change", e);
      return () => n.removeEventListener("change", e);
    },
    () => window.matchMedia(PHONE_QUERY).matches,
  );
}
const ISP_ROWS = [
  {
    key: "telecom",
    label: "电信",
  },
  {
    key: "unicom",
    label: "联通",
  },
  {
    key: "mobile",
    label: "移动",
  },
];
const ISP_NAMES_SHORT = {
  telecom: "电信",
  unicom: "联通",
  mobile: "移动",
};
const MAX_TARGET_CHOICES = 8;
const TARGET_CACHE_LIMIT = 40;
const TARGET_CACHE_MS = 30000;
const ispTargetCache = new Map();
function cachedIspTargets(e) {
  const n = ispTargetCache.get(e);
  if (n) {
    if (Date.now() - n.at > TARGET_CACHE_MS) {
      ispTargetCache.delete(e);
      return null;
    }
    ispTargetCache.delete(e);
    ispTargetCache.set(e, n);
    return n.data;
  }
  return null;
}
function storeIspTargets(e, data) {
  ispTargetCache.delete(e);
  ispTargetCache.set(e, {
    data,
    at: Date.now(),
  });
  if (ispTargetCache.size > TARGET_CACHE_LIMIT) {
    const a = ispTargetCache.keys().next().value;
    if (a !== undefined) {
      ispTargetCache.delete(a);
    }
  }
}
function emptyIspTargets() {
  return {
    telecom: [],
    unicom: [],
    mobile: [],
  };
}
function normalizeIspTargets(e) {
  return {
    telecom: Array.isArray(e?.telecom) ? e.telecom.map(String) : [],
    unicom: Array.isArray(e?.unicom) ? e.unicom.map(String) : [],
    mobile: Array.isArray(e?.mobile) ? e.mobile.map(String) : [],
  };
}
function hasIspTargets(e) {
  return ISP_ROWS.some((n) => e[n.key].length > 0);
}
function hasOverrides(e) {
  for (const n of ISP_ROWS) {
    if ((e.overrides?.[n.key]?.length ?? 0) > 0) {
      return n.key;
    }
  }
  for (const n of ISP_ROWS) {
    if (e.effective?.[n.key]?.source === "fallback") {
      return n.key;
    }
  }
  return "telecom";
}
function visibleTargets(e, n) {
  return e.filter((a) => !a.isDualCompanion || n.has(a.id));
}
function splitTargets(availableTargets, n, a) {
  const same = [];
  const other = [];
  for (const l of visibleTargets(availableTargets, a)) {
    if (l.isp === n) {
      same.push(l);
    } else {
      other.push(l);
    }
  }
  return {
    same,
    other,
  };
}
function ispSourceLabel(e, n, a) {
  const s = e.effective?.[n];
  const source = a.length > 0 ? "override" : (s?.source ?? "auto");
  const l = e.globalNames?.[n] ?? [];
  if (source === "override") {
    const u = a
      .map((m) => e.availableTargets.find((d) => d.id === m)?.name)
      .filter((m) => !!m);
    const c =
      u.length > 0 ? `已锁定 · ${u.join("、")}` : `已锁定 ${a.length} 项`;
    return {
      source,
      shortLabel: "已锁定",
      tone: "accent",
      text: c,
      resetLabel: l.length > 0 ? "跟随全站" : "恢复智能",
    };
  }
  if (source === "fallback") {
    const u = s?.requestedTargetNames?.join("、") || l.join("、") || "全站目标";
    return {
      source,
      shortLabel: "退回智能",
      tone: "warning",
      text: `${u}未绑定，已退回智能`,
      resetLabel: "",
    };
  }
  if (source === "global") {
    return {
      source,
      shortLabel: "跟随全站",
      tone: "accent",
      text: `跟随全站 · ${l.join("、")}`,
      resetLabel: "",
    };
  }
  const o = s?.targetNames?.length ? s.targetNames.join("、") : "自动归网";
  return {
    source,
    shortLabel: "智能",
    tone: "neutral",
    text: `智能 · ${o}`,
    resetLabel: "",
  };
}
let ispEditorSetter = null;
let isAdminForIsp = false;
function openIspEditor(sid, anchor, carrier) {
  if (!isAdminForIsp) {
    toast("仅管理员可配置三网展示目标", "info");
    return;
  }
  ispEditorSetter?.((s) => {
    if (s?.sid === sid && s?.carrier === carrier) {
      return null;
    }
    return {
      sid,
      anchor,
      carrier,
    };
  });
}
function IspTargetEditor({ admin }) {
  isAdminForIsp = admin;
  const [n, a] = useState(null);
  const [s, r] = useState(null);
  const [l, o] = useState(emptyIspTargets);
  const [u, c] = useState("telecom");
  const [m, d] = useState("");
  const [i, N] = useState(null);
  const [b, v] = useState(0);
  const [g, x] = useState(false);
  const [h, f] = useState(false);
  const [k, y] = useState("");
  const [w, T] = useState("");
  const [P, S] = useState({
    telecom: false,
    unicom: false,
    mobile: false,
  });
  const R = useRef(null);
  const O = useRef(new Map()); // 还没存上的选择：节点 → 最新的一份。关掉弹层、换一台节点也留着，存上了才拿掉
  const D = useRef(false);
  const L = useRef(null);
  const U = useRef(null);
  usePopoverPosition(!!n, n?.anchor ?? null, R, {
    align: "right",
    gap: 6,
  });
  useEffect(() => {
    ispEditorSetter = a;
    return () => {
      ispEditorSetter = null;
    };
  }, []);
  useEffect(() => {
    if (!n) {
      U.current = null;
      L.current = null;
      r(null);
      d("");
      T("");
      return;
    }
    const n_sid = n.sid;
    const B = U.current === n_sid && L.current?.sid === n_sid;
    U.current = n_sid;
    N(null);
    T("");
    d("");
    if (n.carrier) {
      c(n.carrier);
    }
    if (!B) {
      S({
        telecom: false,
        unicom: false,
        mobile: false,
      });
      const Y = cachedIspTargets(n_sid);
      const unsaved = O.current.get(n_sid);
      if (Y) {
        L.current = Y;
        r(Y);
        o(unsaved ?? normalizeIspTargets(Y.overrides));
        if (!n.carrier) {
          c(hasOverrides(Y));
        }
      } else {
        L.current = null;
        r(null);
        o(unsaved ?? emptyIspTargets());
        if (!n.carrier) {
          c("telecom");
        }
      }
    }
    const abortController = new AbortController();
    if (!B) {
      const before = L.current;
      fetchJSON(`/api/admin/servers/${encodeURIComponent(n_sid)}/isp-targets`, {
        signal: abortController.signal,
        cache: "no-store",
      })
        .then((Y) => {
          // 读的时候已经存过新的，读回来的就是旧的了
          if (abortController.signal.aborted || L.current !== before) {
            return;
          }
          if (!Y?.success || !Y.data) {
            throw Object.assign(new Error(Y?.message || ""), {
              kind: "failed",
              errorCode: Y?.errorCode,
              payload: Y,
            });
          }
          storeIspTargets(n_sid, Y.data);
          if (U.current !== n_sid) {
            return;
          }
          const Be = L.current?.sid === n_sid;
          L.current = Y.data;
          r(Y.data);
          if (!O.current.has(n_sid)) {
            o(normalizeIspTargets(Y.data.overrides));
          }
          if (!Be && !n.carrier) {
            c(hasOverrides(Y.data));
          }
        })
        .catch((Y) => {
          if (!abortController.signal.aborted) {
            if (!L.current || L.current.sid !== n_sid) {
              N(Y || new Error("三网展示目标读取失败"));
            }
          }
        });
    }
    const le = (Y) => {
      const Y_target = Y.target;
      if (!(
        Y_target &&
        (R.current?.contains(Y_target) || n.anchor.contains(Y_target))
      )) {
        a(null);
      }
    };
    const Z = (Y) => {
      if (!(Y.target instanceof Node && R.current?.contains(Y.target))) {
        a(null);
      }
    };
    const Ce = (Y) => {
      if (Y.key === "Escape") {
        Y.preventDefault();
        a(null);
      }
    };
    const Hs = setTimeout(
      () => document.addEventListener("click", le, true),
      0,
    );
    window.addEventListener("scroll", Z, true);
    window.addEventListener("resize", Z);
    document.addEventListener("keydown", Ce);
    return () => {
      abortController.abort();
      clearTimeout(Hs);
      document.removeEventListener("click", le, true);
      window.removeEventListener("scroll", Z, true);
      window.removeEventListener("resize", Z);
      document.removeEventListener("keydown", Ce);
    };
  }, [n, b]);
  async function V() {
    if (!D.current) {
      D.current = true;
      x(true);
      while (O.current.size) {
        const [sid, payload] = O.current.entries().next().value;
        try {
          const B = await fetchJSON(
            `/api/admin/servers/${encodeURIComponent(sid)}/isp-targets`,
            {
              method: "PUT",
              body: JSON.stringify(payload),
            },
          );
          if (!B?.success || !B.data) {
            throw Object.assign(new Error(B?.message || ""), {
              kind: "failed",
              payload: B,
            });
          }
          storeIspTargets(sid, B.data);
          const newest = O.current.get(sid) === payload;
          if (newest) {
            O.current.delete(sid);
          }
          if (U.current === sid) {
            L.current = B.data;
            r(B.data);
            if (newest) {
              o(normalizeIspTargets(B.data.overrides));
              T("已生效");
            }
          }
          document.dispatchEvent(
            new CustomEvent("network-target-preference:changed", {
              detail: {
                sid,
                scope: "isp",
              },
            }),
          );
        } catch (error) {
          // 存的时候又点了别的：新的那份包含这次的改动，直接接着存它
          if (O.current.get(sid) !== payload) {
            continue;
          }
          O.current.delete(sid);
          if (U.current === sid && L.current) {
            o(normalizeIspTargets(L.current.overrides));
            T("");
          }
          const X = describeRequestError(error, "保存三网展示目标");
          if (X.message) {
            toast(X.message, X.kind === "unknown" ? "warning" : "error");
          }
        }
      }
      D.current = false;
      x(false);
    }
  }
  function M($) {
    if (!n || !L.current || L.current.sid !== n.sid) {
      return;
    }
    const B = normalizeIspTargets($);
    o(B);
    O.current.set(n.sid, B);
    V();
  }
  function H($, B) {
    const X = normalizeIspTargets(ne);
    const le = X[$];
    X[$] = le.includes(B) ? le.filter((Z) => Z !== B) : [...le, B];
    M(X);
  }
  function _($) {
    const B = normalizeIspTargets(ne);
    B[$] = [];
    M(B);
  }
  async function j($, B) {
    if (!n || !L.current || L.current.sid !== n.sid || h) {
      return;
    }
    const n_sid = n.sid;
    const le =
      B === null
        ? null
        : B.replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 12) || null;
    f(true);
    T("保存线路…");
    try {
      const Z = await fetchJSON(
        `/api/admin/servers/${encodeURIComponent(n_sid)}/isp-targets`,
        {
          method: "PUT",
          body: JSON.stringify({
            routes: {
              [$]: le,
            },
          }),
        },
      );
      if (!Z?.success || !Z.data) {
        throw Object.assign(new Error(Z?.message || ""), {
          kind: "failed",
          payload: Z,
        });
      }
      storeIspTargets(n_sid, Z.data);
      if (U.current === n_sid) {
        L.current = Z.data;
        r(Z.data);
        y(Z.data.routeOverrides?.[$] ?? "");
        T("已生效");
      }
      document.dispatchEvent(
        new CustomEvent("network-target-preference:changed", {
          detail: {
            sid: n_sid,
            scope: "isp",
          },
        }),
      );
    } catch (error) {
      T("");
      const Ce = describeRequestError(error, "保存线路名称");
      if (Ce.message) {
        toast(Ce.message, Ce.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      f(false);
    }
  }
  const p = n?.carrier ?? u;
  const A = !!n?.carrier;
  const I = n ? cachedIspTargets(n.sid) : null;
  const q = n ? (s?.sid === n.sid ? s : I) : null;
  const G = q?.routeOverrides?.[p] ?? null;
  const W = q?.routeEffective?.[p] ?? null;
  useEffect(() => {
    y(G ?? "");
  }, [n?.sid, p, G]);
  const Q = q?.routePresets?.[p] ?? RouteLabels.presetsForCarrier(p);
  const ne = useMemo(() => {
    if (n && s?.sid === n.sid) {
      return l;
    }
    return normalizeIspTargets(q?.overrides);
  }, [n, s, l, q]);
  const re = q ? ne[p] : [];
  const ue = useMemo(() => new Set(re), [re]);
  const me = useMemo(() => {
    if (q) {
      return visibleTargets(q.availableTargets, ue);
    }
    return [];
  }, [q, ue]);
  const { same, other } = useMemo(() => {
    if (q) {
      return splitTargets(q.availableTargets, p, ue);
    }
    return {
      same: [],
      other: [],
    };
  }, [q, p, ue]);
  const Vn = useMemo(
    () => q?.effective?.[p]?.label?.trim() || ISP_NAMES_SHORT[p],
    [q, p],
  );
  if (!n) {
    return null;
  }
  const Us = q ? hasIspTargets(ne) : false;
  const qs = me.length > MAX_TARGET_CHOICES;
  const Gn = m.trim().toLowerCase();
  const Yt = Gn
    ? me.filter(($) =>
        `${$.name} ${$.host || ""} ${$.ispLabel || ""}`
          .toLowerCase()
          .includes(Gn),
      )
    : null;
  const Ws = other.some(($) => ue.has($.id));
  const Jt = P[p] || Ws;
  const ee = q ? ispSourceLabel(q, p, re) : null;
  const Xt = ($, B) => {
    const X = ue.has($.id);
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={X ? "true" : "false"}
        className="isp-picker-opt"
        data-selected={X ? "1" : undefined}
        onClick={() => H(p, $.id)}
        key={$.id}
      >
        <span className="isp-picker-opt-check" aria-hidden="true">
          {X ? <Icon name="selected" size="xs" /> : null}
        </span>
        <span className="isp-picker-opt-name">{$.name}</span>
        {B && $.ispLabel ? (
          <span className="isp-picker-opt-tag">{$.ispLabel}</span>
        ) : null}
      </button>
    );
  };
  return createPortal(
    <div
      ref={R}
      className="ds-popover fixed z-[var(--z-popover)] rounded-lg isp-picker text-xs"
      data-mode={A ? "single" : "tabs"}
      aria-label={A ? `${Vn}展示目标` : "三网展示目标"}
    >
      {i ? (
        <ErrorState
          error={i}
          fallbackTitle="三网目标读取失败"
          size="mini"
          className="px-1 py-1"
          action={{
            label: "重试",
            onClick: ($) => {
              $.stopPropagation();
              v((B) => B + 1);
            },
          }}
        />
      ) : q ? (
        <>
          {A ? (
            <div className="isp-picker-head">
              <div className="isp-picker-single-title">
                <span className="isp-picker-single-name">{Vn}</span>
                {ee ? (
                  <span
                    className="isp-picker-meta-text"
                    data-tone={ee.tone}
                    title={ee.text}
                  >
                    {ee.shortLabel}
                  </span>
                ) : null}
              </div>
              <div className="isp-picker-head-actions">
                {ee?.resetLabel ? (
                  <button
                    type="button"
                    className="isp-picker-action"
                    onClick={() => _(p)}
                  >
                    {ee.resetLabel}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="isp-picker-close"
                  aria-label="关闭"
                  onClick={() => a(null)}
                >
                  <Icon name="close" size="xs" />
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="isp-picker-head">
                <div
                  className="isp-picker-tabs"
                  role="tablist"
                  aria-label="运营商"
                >
                  {ISP_ROWS.map(($) => {
                    const B = p === $.key;
                    const le =
                      ne[$.key].length > 0
                        ? "override"
                        : (q.effective?.[$.key]?.source ?? "auto");
                    const Z =
                      le === "fallback"
                        ? "warning"
                        : le === "override" || le === "global"
                          ? "accent"
                          : "";
                    return (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={B ? "true" : "false"}
                        className="isp-picker-tab"
                        data-active={B ? "1" : undefined}
                        onClick={() => {
                          c($.key);
                          d("");
                        }}
                        key={$.key}
                      >
                        <span>{$.label}</span>
                        {Z ? (
                          <i
                            className="isp-picker-dot"
                            data-tone={Z}
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="isp-picker-close"
                  aria-label="关闭"
                  onClick={() => a(null)}
                >
                  <Icon name="close" size="xs" />
                </button>
              </div>
              {ee ? (
                <div className="isp-picker-meta">
                  <span
                    className="isp-picker-meta-text"
                    data-tone={ee.tone}
                    title={ee.text}
                  >
                    {ee.text}
                  </span>
                  {ee.resetLabel ? (
                    <button
                      type="button"
                      className="isp-picker-action"
                      onClick={() => _(p)}
                    >
                      {ee.resetLabel}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          {A && ee && (ee.source === "fallback" || ee.source === "global") ? (
            <div className="isp-picker-meta">
              <span
                className="isp-picker-meta-text"
                data-tone={ee.tone}
                title={ee.text}
              >
                {ee.text}
              </span>
            </div>
          ) : null}
          {qs ? (
            <div className="isp-picker-search">
              <Icon
                name="search"
                size="xs"
                tone="muted"
                className="flex-none"
              />
              <input
                type="search"
                value={m}
                onChange={($) => d($.currentTarget.value)}
                placeholder={`搜索 ${me.length} 个目标…`}
                aria-label="搜索监控目标"
                className="isp-picker-search-input"
              />
            </div>
          ) : null}
          <div
            className="isp-picker-list"
            role="menu"
            aria-label={`${ISP_NAMES_SHORT[p]}锁定目标`}
          >
            {Yt ? (
              Yt.length > 0 ? (
                Yt.map(($) => Xt($, $.isp !== p))
              ) : (
                <div className="isp-picker-empty">没有匹配的监控目标</div>
              )
            ) : (
              <>
                {same.length > 0 ? (
                  same.map(($) => Xt($, false))
                ) : (
                  <div className="isp-picker-empty">暂无同运营商目标</div>
                )}
                {other.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="isp-picker-other-toggle"
                      aria-expanded={Jt ? "true" : "false"}
                      onClick={() =>
                        S(($) => ({
                          ...$,
                          [p]: !$[p],
                        }))
                      }
                    >
                      {Jt ? "收起其他目标" : `其他目标 (${other.length})`}
                    </button>
                    {Jt ? other.map(($) => Xt($, true)) : null}
                  </>
                ) : null}
              </>
            )}
          </div>
          <div className="isp-picker-route">
            <div className="isp-picker-route-head">
              <span className="isp-picker-route-title">回程线路</span>
              <span className="isp-picker-route-current">
                {W ? (
                  <>
                    <span
                      className="isp-route-tag"
                      data-tier={W.tier}
                      data-source={W.source}
                    >
                      {W.label}
                    </span>
                    <span className="isp-picker-route-src">
                      {W.source === "manual"
                        ? "手动"
                        : W.source === "auto-best"
                          ? "多线择优"
                          : "自动"}
                    </span>
                  </>
                ) : (
                  <span className="isp-picker-route-none">暂未识别</span>
                )}
              </span>
              {G ? (
                <button
                  type="button"
                  className="isp-picker-action"
                  disabled={h}
                  onClick={() => void j(p, null)}
                >
                  恢复自动
                </button>
              ) : null}
            </div>
            <div className="isp-picker-route-presets">
              {Q.slice(0, 6).map(($) => {
                const B = G === $;
                return (
                  <button
                    type="button"
                    className="isp-picker-route-chip"
                    data-active={B ? "1" : undefined}
                    disabled={h}
                    onClick={() => void j(p, B ? null : $)}
                    key={$}
                  >
                    {$}
                  </button>
                );
              })}
            </div>
            <div className="isp-picker-route-custom">
              <input
                type="text"
                maxLength={12}
                value={k}
                onChange={($) => y($.currentTarget.value)}
                onKeyDown={($) => {
                  if ($.key === "Enter") {
                    $.preventDefault();
                    j(p, k);
                  }
                }}
                placeholder="自定义（限12字）"
                aria-label={`${ISP_NAMES_SHORT[p]}自定义线路名称`}
                className="isp-picker-route-input"
              />
              <button
                type="button"
                className="isp-picker-action"
                disabled={h || k.trim() === (G ?? "")}
                onClick={() => void j(p, k)}
              >
                应用
              </button>
            </div>
          </div>
          <div className="isp-picker-foot">
            <span className="isp-picker-status">
              {g || h ? "保存中…" : w || "点选即保存"}
            </span>
            <div className="isp-picker-foot-actions">
              {!A && Us ? (
                <button
                  type="button"
                  className="isp-picker-action"
                  onClick={() => M(emptyIspTargets())}
                >
                  全部恢复
                </button>
              ) : null}
              <a
                className="text-link isp-picker-link"
                href="/admin/monitor#monitor-settings"
                onClick={() => a(null)}
              >
                全站设置
              </a>
            </div>
          </div>
        </>
      ) : (
        <div className="isp-picker-loading">
          <StateLines count={3} className="px-1 py-1" />
        </div>
      )}
    </div>,
    document.body,
  );
}
const DEFAULT_FIELDS = {
  latency: true,
  packetLoss: true,
};
function isUnresponsive(e) {
  return (
    e.latencyMs === null &&
    (e.unresponsive === true ||
      (e.unresponsive === undefined && e.lossPct === 100))
  );
}
function networkCells(network, n = DEFAULT_FIELDS) {
  if (!n.latency && !n.packetLoss) {
    return [];
  }
  if (!network.isps.length) {
    return null;
  }
  const kind = n.packetLoss ? (n.latency ? "both" : "loss") : "latency";
  const s = network.isps.filter((m) => m.targetCount > 0);
  if (s.length >= 2) {
    return s.map((m) => ({
      key: m.code,
      label: m.isp,
      carrier: m.code,
      kind,
      latencyMs: m.latencyMs,
      lossPct: m.lossPct,
      unresponsive: m.unresponsive,
      source: m.source,
      targetNames: m.targetNames,
      ...(m.route
        ? {
            route: m.route,
          }
        : {}),
      state: m.state,
      trend: m.trend24h,
    }));
  }
  const r = s[0];
  const l = r
    ? {
        key: r.code,
        name: r.isp,
        carrier: r.code,
        latencyMs: r.latencyMs,
        lossPct: r.lossPct,
        unresponsive: r.unresponsive,
        source: r.source,
        targetNames: r.targetNames,
        ...(r.route
          ? {
              route: r.route,
            }
          : {}),
        state: r.state,
        trend: r.trend24h,
      }
    : {
        key: "all",
        name: "综合",
        carrier: undefined,
        latencyMs: network.latencyMs,
        lossPct: network.lossPct,
        unresponsive: network.unresponsive,
        state: network.state,
        trend: network.trend24h,
      };
  const { name, ...rest } = l;
  const c = [];
  if (n.latency) {
    c.push({
      ...rest,
      key: `${l.key}-latency`,
      label: `${name} · 延迟`,
      kind: "latency",
    });
  }
  if (n.packetLoss) {
    c.push({
      ...rest,
      key: `${l.key}-loss`,
      label: `${name} · 丢包`,
      kind: "loss",
    });
  }
  return c;
}
const CELL_STATE_TEXT = {
  loading: "获取中…",
  "refresh-failed": "失败",
};
function cellStateText(state) {
  return CELL_STATE_TEXT[state] ?? "--";
}
const LATENCY_SCALE = 400;
const LOSS_SCALE = 100;
function latencyRatio(latencyMs) {
  if (latencyMs === null) {
    return 0;
  }
  return Math.max(0.12, Math.min(latencyMs, LATENCY_SCALE) / LATENCY_SCALE);
}
function lossRatio(lossPct) {
  if (lossPct === null || lossPct < 0.1) {
    return 0;
  }
  return Math.max(0.15, Math.min(lossPct, LOSS_SCALE) / LOSS_SCALE);
}
function lossShade(lossPct) {
  if (lossPct === null || lossPct < 0.1) {
    return "none";
  }
  if (classifyPacketLoss(lossPct) === "good") {
    return "light";
  }
  return "strong";
}
function lossTone(lossPct) {
  if (lossPct === null || lossPct < 0.1) {
    return "none";
  }
  const n = classifyPacketLoss(lossPct);
  switch (n) {
    case "good":
      return "light";
    case "warning":
      return "warning";
    default:
      return "critical";
  }
}
function latencyTone(latencyMs) {
  return classifyLatency(latencyMs);
}
function cellTooltip(cell, n) {
  const a = rangeLabel(n.startAt, n.endAt);
  const footer = cell.targetNames?.length
    ? {
        label: "",
        value: cell.targetNames.join("、"),
      }
    : undefined;
  if (n.latencyMs === null && n.lossPct === null) {
    return {
      structured: {
        variant: "metric",
        heading: a,
        primary: "--",
        details: [
          {
            label: "状态",
            value: "无数据",
          },
        ],
        ...(footer
          ? {
              footer,
            }
          : {}),
      },
      plain: `${a} --（无数据）`,
    };
  }
  const r =
    n.latencyMs === null
      ? n.lossPct === 100
        ? "无响应"
        : "--"
      : `${Math.round(n.latencyMs)} ms`;
  const l = n.lossPct === null ? "--" : `${formatPercent(n.lossPct)}%`;
  const o = cell.kind === "loss" ? l : r;
  const u =
    cell.kind === "both"
      ? [
          {
            label: "丢包",
            value: l,
          },
        ]
      : [];
  const c = [a, o];
  if (u.length) {
    c.push(`丢包 ${l}`);
  }
  if (footer) {
    c.push(footer.value);
  }
  return {
    structured: {
      variant: "metric",
      heading: a,
      primary: o,
      details: u,
      ...(footer
        ? {
            footer,
          }
        : {}),
    },
    plain: c.join(" · "),
  };
}
const SPARK_BARS = 12;
const SPARK_GAP = 8;
const SPARK_COLORS = {
  good: "#10b981",
  warn: "#f59e0b",
  bad: "#ef4444",
  track: "#94a3b8",
  axis: "#94a3b8",
};
const SPARK_FALLBACK = {
  fill: "rgba(148, 163, 184, 0.45)",
  warn: "#f59e0b",
  bad: "#ef4444",
  track: "rgba(148, 163, 184, 0.12)",
  axis: "rgba(148, 163, 184, 0.18)",
};
let sparkColors = null;
let sparkColors2 = null;
function readSparkColors(e) {
  if (!sparkColors) {
    const n = getComputedStyle(e);
    const a = (s, r) => n.getPropertyValue(s).trim() || r;
    sparkColors = {
      good: a("--isp-good", SPARK_COLORS.good),
      warn: a("--isp-warn", SPARK_COLORS.warn),
      bad: a("--isp-bad", SPARK_COLORS.bad),
      track: a("--isp-track", SPARK_COLORS.track),
      axis: a("--isp-axis", SPARK_COLORS.axis),
    };
  }
  return sparkColors;
}
function readSparkColors2(e) {
  if (!sparkColors2) {
    const n = getComputedStyle(e);
    const a = (s, r) => n.getPropertyValue(s).trim() || r;
    sparkColors2 = {
      fill: a("--list-bar-fill", SPARK_FALLBACK.fill),
      warn: a("--quality-warning", SPARK_FALLBACK.warn),
      bad: a("--quality-critical", SPARK_FALLBACK.bad),
      track: a("--list-bar-track", SPARK_FALLBACK.track),
      axis: a("--divider-color", SPARK_FALLBACK.axis),
    };
  }
  return sparkColors2;
}
function NetworkCell({
  cell,
  variant = "card",
  className = "",
  onSelectTarget,
}) {
  const r = useRef(null);
  const l = useRef(null);
  const o = useRef(Math.max(0, cell.trend.length - 1));
  const u = useRef("mouse");
  useEffect(() => {
    const r_current = r.current;
    const l_current = l.current;
    if (!r_current || !l_current) {
      return;
    }
    let N = 0;
    let b = 0;
    let v = 0;
    const g = (f = false) => {
      const k = r_current.clientWidth || (variant === "card" ? 80 : 0);
      const y =
        variant === "card"
          ? SPARK_BARS + 1 + SPARK_GAP
          : r_current.clientHeight;
      if (!k || !y) {
        N = 0;
        b = 0;
        return;
      }
      const w = window.devicePixelRatio || 1;
      if (!f && k === N && y === b && w === v) {
        return;
      }
      N = k;
      b = y;
      v = w;
      const T = Math.round(k * w);
      const P = Math.round(y * w);
      if (l_current.width !== T) {
        l_current.width = T;
      }
      if (l_current.height !== P) {
        l_current.height = P;
      }
      const S = l_current.getContext("2d");
      if (!S) {
        return;
      }
      S.setTransform(w, 0, 0, w, 0, 0);
      S.clearRect(0, 0, k, y);
      const R = cell.trend.length ? cell.trend : trend;
      const R_length = R.length;
      const D = k / R_length;
      if (variant === "list") {
        const M = readSparkColors2(r_current);
        const H = Math.max(1, D - (D >= 3 ? 1 : 0.45));
        if (y <= 12) {
          R.forEach((p, A) => {
            const I = A * D;
            if (p.latencyMs === null && p.lossPct === null) {
              S.globalAlpha = 0.22;
              S.fillStyle = M.track;
              S.fillRect(I, y - 1.5, H, 1.5);
              return;
            }
            if (cell.kind === "loss") {
              const W = lossRatio(p.lossPct);
              if (W > 0) {
                const Q = Math.max(2, Math.round(y * W));
                S.globalAlpha = lossShade(p.lossPct) === "strong" ? 0.95 : 0.55;
                S.fillStyle = M.bad;
                S.fillRect(I, y - Q, H, Q);
              } else {
                S.globalAlpha = 0.42;
                S.fillStyle = M.fill;
                S.fillRect(I, y - 1.5, H, 1.5);
              }
              return;
            }
            const G =
              cell.kind === "both" ? classifyPacketLoss(p.lossPct) : "no-data";
            if (p.lossPct !== null && (G === "critical" || G === "warning")) {
              const W = Math.max(0.45, lossRatio(p.lossPct));
              const Q = Math.max(3, Math.round(y * W));
              S.globalAlpha = 0.95;
              S.fillStyle = G === "critical" ? M.bad : M.warn;
              S.fillRect(I, y - Q, H, Q);
            } else if (p.latencyMs !== null) {
              const W = latencyTone(p.latencyMs);
              const Q = Math.max(
                2,
                Math.round(y * Math.max(0.22, latencyRatio(p.latencyMs))),
              );
              S.globalAlpha = W === "good" ? 0.62 : 0.95;
              S.fillStyle =
                W === "critical" ? M.bad : W === "warning" ? M.warn : M.fill;
              S.fillRect(I, y - Q, H, Q);
            }
          });
          S.globalAlpha = 1;
          return;
        }
        const _ =
          cell.kind === "both" ? Math.max(6, Math.round((y - 1) * 0.6)) : y;
        const j = cell.kind === "both" ? Math.max(4, y - 1 - _) : 0;
        R.forEach((p, A) => {
          const I = A * D;
          if (p.latencyMs === null && p.lossPct === null) {
            S.globalAlpha = 0.2;
            S.fillStyle = M.track;
            S.fillRect(I, _ - 1.5, H, 1.5);
            return;
          }
          if (cell.kind === "loss") {
            const G = lossRatio(p.lossPct);
            if (G > 0) {
              const W = Math.max(2, Math.round(_ * G));
              S.globalAlpha = lossShade(p.lossPct) === "strong" ? 0.95 : 0.55;
              S.fillStyle = M.bad;
              S.fillRect(I, _ - W, H, W);
            } else {
              if (p.lossPct !== null) {
                S.globalAlpha = 0.45;
                S.fillStyle = M.fill;
                S.fillRect(I, _ - 1.5, H, 1.5);
              }
            }
            return;
          }
          if (p.latencyMs !== null) {
            const G = latencyTone(p.latencyMs);
            const W = Math.max(2, Math.round(_ * latencyRatio(p.latencyMs)));
            S.globalAlpha = G === "good" ? 0.62 : 0.95;
            S.fillStyle =
              G === "critical" ? M.bad : G === "warning" ? M.warn : M.fill;
            S.fillRect(I, _ - W, H, W);
          }
          if (j > 0) {
            const G = lossRatio(p.lossPct);
            if (G > 0) {
              const W = Math.max(2, Math.round(j * G));
              S.globalAlpha = lossShade(p.lossPct) === "strong" ? 0.95 : 0.55;
              S.fillStyle = M.bad;
              S.fillRect(I, _ + 1, H, W);
            }
          }
        });
        if (j > 0) {
          S.globalAlpha = 0.6;
          S.fillStyle = M.axis;
          S.fillRect(0, _, k, 1);
        }
        S.globalAlpha = 1;
        return;
      }
      const L = readSparkColors(r_current);
      const U = Math.max(1, D - 1);
      const V = (M, H, _, j, p) => {
        if (!(p <= 0)) {
          S.globalAlpha = H;
          S.fillStyle = M;
          S.fillRect(_, j, U, p);
        }
      };
      R.forEach((M, H) => {
        const _ = H * D;
        const j = M.latencyMs === null && M.lossPct === null;
        V(L.track, j ? 0.05 : 0.12, _, 0, SPARK_BARS);
        if (cell.kind === "both") {
          V(L.track, j ? 0.05 : 0.12, _, SPARK_BARS + 1, SPARK_GAP);
        }
        if (cell.kind === "loss") {
          const p = lossRatio(M.lossPct);
          V(
            L.bad,
            lossShade(M.lossPct) === "strong" ? 1 : 0.6,
            _,
            SPARK_BARS - p * SPARK_BARS,
            p * SPARK_BARS,
          );
          return;
        }
        if (M.latencyMs !== null) {
          const p = latencyTone(M.latencyMs);
          const A = latencyRatio(M.latencyMs);
          V(
            p === "critical" ? L.bad : p === "warning" ? L.warn : L.good,
            p === "good" ? 0.85 : 1,
            _,
            SPARK_BARS - A * SPARK_BARS,
            A * SPARK_BARS,
          );
        }
        if (cell.kind === "both") {
          const p = lossRatio(M.lossPct);
          V(
            L.bad,
            lossShade(M.lossPct) === "strong" ? 1 : 0.6,
            _,
            SPARK_BARS + 1,
            p * SPARK_GAP,
          );
        }
      });
      S.globalAlpha = 0.35;
      S.fillStyle = L.axis;
      S.fillRect(0, SPARK_BARS, k, 1);
      S.globalAlpha = 1;
    };
    g(true);
    const x = observeResize(r_current, () => g(false));
    const h = onThemeChange(() => {
      sparkColors = null;
      sparkColors2 = null;
      g(true);
    });
    return () => {
      x();
      h();
    };
  }, [cell, variant]);
  const c = (d, i, N) => {
    const r_current = r.current;
    if (!r_current) {
      return;
    }
    const length = cell.trend.length;
    if (!length) {
      return;
    }
    const g = Math.max(0, Math.min(length - 1, d));
    o.current = g;
    const x = cell.trend[g];
    if (!x) {
      return;
    }
    const h = cellTooltip(cell, x);
    r_current.setAttribute("data-tooltip", h.plain);
    tooltip.setContent(r_current, h.structured);
    if (N !== "pointer") {
      tooltip.show(r_current, null, h.structured, {
        placement: "top",
        followCursor: false,
        pinned: N === "touch",
      });
      return;
    }
    if (tooltip.isOpen(r_current)) {
      tooltip.move(r_current, i);
    } else {
      tooltip.show(r_current, i, h.structured, {
        placement: "top",
        followCursor: true,
      });
    }
  };
  const m =
    variant === "list"
      ? `${cell.label}最近 24 小时：${cell.kind === "loss" ? "丢包趋势，满格 100%" : "延迟趋势，满格 400 毫秒"}；方向键逐小时查看`
      : cell.kind === "loss"
        ? `${cell.label}最近 24 小时：丢包趋势，满格 100%；方向键逐小时查看`
        : cell.kind === "latency"
          ? `${cell.label}最近 24 小时：延迟趋势，满格 400 毫秒；方向键逐小时查看`
          : `${cell.label}最近 24 小时：横线上延迟、满格 400 毫秒，横线下丢包、满格 100%；方向键逐小时查看`;
  return (
    <div
      ref={r}
      className={[
        variant === "list" ? "ds-list-isp-chart" : "isp-chart",
        onSelectTarget ? "cursor-pointer" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      role="img"
      tabIndex={0}
      aria-label={m}
      data-tooltip-placement="top"
      data-tooltip-follow="cursor"
      data-tooltip-manual="true"
      onPointerDown={(d) => {
        u.current = d.pointerType;
      }}
      onPointerMove={(d) => {
        if (d.pointerType !== "touch") {
          c(
            hourIndexAt(
              d.currentTarget.getBoundingClientRect(),
              d.clientX,
              cell.trend.length,
            ),
            d.nativeEvent,
            "pointer",
          );
        }
      }}
      onPointerOut={(d) => {
        if (!(
          d.pointerType === "touch" ||
          (d.relatedTarget && d.currentTarget.contains(d.relatedTarget))
        )) {
          tooltip.close(d.currentTarget);
        }
      }}
      onClick={(d) => {
        if (variant === "list") {
          d.stopPropagation();
        }
        if (u.current === "touch") {
          c(
            hourIndexAt(
              d.currentTarget.getBoundingClientRect(),
              d.clientX,
              cell.trend.length,
            ),
            d.nativeEvent,
            "touch",
          );
          return;
        }
        if (onSelectTarget) {
          d.stopPropagation();
          tooltip.close(d.currentTarget);
          onSelectTarget(d.currentTarget);
        }
      }}
      onFocus={() => c(cell.trend.length - 1, null, "keyboard")}
      onBlur={(d) => tooltip.close(d.currentTarget)}
      onKeyDown={(d) => {
        if (onSelectTarget && (d.key === "Enter" || d.key === " ")) {
          d.preventDefault();
          d.stopPropagation();
          tooltip.close(d.currentTarget);
          onSelectTarget(d.currentTarget);
          return;
        }
        const i = {
          ArrowLeft: o.current - 1,
          ArrowRight: o.current + 1,
          Home: 0,
          End: cell.trend.length - 1,
        };
        if (d.key in i) {
          d.preventDefault();
          c(i[d.key], null, "keyboard");
        }
      }}
    >
      <canvas ref={l} className="isp-chart-canvas" aria-hidden="true" />
    </div>
  );
}
function CellValue({ cell }) {
  if (cell.kind === "loss") {
    if (cell.lossPct === null) {
      return (
        <span className="isp-cell-main" data-sev="none">
          {cellStateText(cell.state)}
        </span>
      );
    }
    const n = classifyPacketLoss(cell.lossPct);
    return (
      <span className="isp-cell-main" data-sev={n}>
        <span className="metric-number">{formatPercent(cell.lossPct)}</span>
        <span className="metric-unit">%</span>
      </span>
    );
  }
  if (cell.latencyMs === null) {
    if (isUnresponsive(cell)) {
      return (
        <span className="isp-cell-main" data-sev="critical">
          无响应
        </span>
      );
    }
    return (
      <span className="isp-cell-main" data-sev="none">
        {cellStateText(cell.state)}
      </span>
    );
  }
  return (
    <span className="isp-cell-main" data-sev={latencyTone(cell.latencyMs)}>
      <span className="metric-number">{Math.round(cell.latencyMs)}</span>
      <span className="metric-unit">ms</span>
    </span>
  );
}
function RouteBadge({
  route,
  muted = false,
  preferShort = false,
  tooltipContent,
  className = "",
}) {
  const l = useRef(null);
  const o = useRef(null);
  const u = preferShort && route?.short ? route.short : (route?.label ?? "");
  useLayoutEffect(() => {
    const l_current = l.current;
    const o_current = o.current;
    if (!l_current || !o_current) {
      return;
    }
    const d = () => {
      if (o_current.scrollWidth > o_current.clientWidth + 1) {
        l_current.setAttribute("data-overflow", "1");
      } else {
        l_current.removeAttribute("data-overflow");
      }
    };
    d();
    if (typeof ResizeObserver !== "function") {
      return;
    }
    const i = new ResizeObserver(d);
    i.observe(l_current);
    return () => i.disconnect();
  }, [u]);
  useEffect(() => {
    if (l.current && tooltipContent) {
      tooltip.setContent(l.current, tooltipContent.structured);
    }
  });
  if (route) {
    return (
      <span
        ref={l}
        className={["isp-route-tag", className].filter(Boolean).join(" ")}
        data-tier={route.tier}
        data-source={route.source}
        data-muted={muted ? "1" : undefined}
        data-tooltip={tooltipContent?.plain}
        data-tooltip-placement={tooltipContent ? "top" : undefined}
      >
        <span ref={o} className="isp-route-text">
          {u}
        </span>
      </span>
    );
  }
  return null;
}
function NetworkCellTrigger({
  cell,
  sid,
  showTrigger,
  showRoute,
  network,
  online,
}) {
  const o = useRef(null);
  const u = lossTone(cell.lossPct);
  const c = cell.source ?? "auto";
  const m = cell.carrier ? `切换${cell.label}目标` : "切换三网目标";
  const d =
    cell.state === "loading"
      ? null
      : cell.carrier
        ? ispTooltip(network, cell.carrier, {
            online,
          })
        : networkTooltip(network ?? EMPTY_NETWORK, {
            online,
          });
  useEffect(() => {
    if (o.current && d) {
      tooltip.setContent(o.current, d.structured);
    }
  });
  const muted = cell.latencyMs === null && isUnresponsive(cell);
  return (
    <div className="isp-cell" data-kind={cell.kind}>
      <div className="isp-cell-head">
        <span className="isp-cell-carrier">
          <span className="isp-cell-label">{cell.label}</span>
          {showTrigger && sid ? (
            <button
              type="button"
              className="isp-mode-trigger transition-opacity cursor-pointer"
              data-action="select-isp-targets"
              data-sid={sid}
              data-isp={cell.carrier ?? "all"}
              data-tone={c}
              onClick={(N) => {
                N.stopPropagation();
                tooltip.close(N.currentTarget);
                openIspEditor(sid, N.currentTarget, cell.carrier);
              }}
              aria-label={m}
              data-tooltip="切换目标"
              data-tooltip-placement="top"
            >
              <Icon name="adjust" size="xs" />
            </button>
          ) : null}
        </span>
        {showRoute && cell.route ? (
          <span className="isp-cell-route">
            <RouteBadge
              route={cell.route}
              muted={muted}
              preferShort={cell.label.length > 2}
              tooltipContent={
                d
                  ? {
                      plain: d.plain,
                      structured: d.structured,
                    }
                  : null
              }
            />
          </span>
        ) : null}
      </div>
      <div
        ref={o}
        className="isp-cell-value cursor-default"
        data-tooltip={d?.plain}
        data-tooltip-placement={d ? "top" : undefined}
        tabIndex={d ? 0 : undefined}
      >
        <CellValue cell={cell} />
        {cell.kind === "both" && cell.lossPct !== null ? (
          <span className="isp-cell-loss" data-level={u}>
            {formatPercent(cell.lossPct)}%
          </span>
        ) : null}
      </div>
      <NetworkCell
        cell={cell}
        onSelectTarget={
          showTrigger && sid
            ? (N) => openIspEditor(sid, N, cell.carrier)
            : undefined
        }
      />
    </div>
  );
}
const trend = Array.from(
  {
    length: 24,
  },
  () => ({
    startAt: 0,
    endAt: 0,
    latencyMs: null,
    lossPct: null,
    state: "no-data",
    severity: "unknown",
  }),
);
const PLACEHOLDER_CELLS = ["a", "b", "c"].map((key_3) => ({
  key: key_3,
  label: "",
  kind: "both",
  latencyMs: null,
  lossPct: null,
  state: "loading",
  trend,
}));
const NetworkRow = memo(function ({ sid, network, isAdmin = false, online }) {
  const l = useBootstrap();
  const { latency, packetLoss } = l.home.fields;
  const c = l.preferences?.site?.["home.ispRoute"] !== false;
  const m = network
    ? networkCells(network, {
        latency,
        packetLoss,
      })
    : null;
  const d = m ?? PLACEHOLDER_CELLS;
  const i = !!(isAdmin && sid && m && m.length > 0);
  const N = d.length >= 2 && d[0]?.carrier === d[1]?.carrier;
  return (
    <div
      className="network-quality-metrics card-section-network-quality card-metric-flat isp-net"
      data-cells={d.length}
    >
      {d.map((cell, v) => (
        <NetworkCellTrigger
          cell={cell}
          sid={sid}
          showTrigger={i && (!N || v === 0)}
          showRoute={c && (!N || v === 0)}
          network={network}
          online={online}
          key={cell.key}
        />
      ))}
    </div>
  );
});
function DiskTooltip({ m }) {
  return (
    <>
      {m.diskName ? (
        <div>
          {"最满分区: "}
          <span>{m.diskName}</span>
        </div>
      ) : null}
      {m.diskWholeText ? (
        <>
          <div>
            {"已用 / 容量: "}
            <span>{m.diskDetail}</span>
          </div>
          <div>
            {"全部硬盘合计: "}
            <span>{m.diskWholeText}</span>
          </div>
        </>
      ) : (
        <div>
          {"总容量: "}
          <span>{m.diskDetail}</span>
        </div>
      )}
    </>
  );
}
function CapacityValue({ v }) {
  if (v) {
    return (
      <>
        {v.value}
        {v.spaced ? " " : null}
        <span className="metric-unit capacity-unit">{v.unit}</span>
      </>
    );
  }
  return "N/A";
}
function SpeedValue({ v }) {
  if (v) {
    return (
      <>
        <span className="metric-number">{v.value}</span>
        <span className="metric-unit">{v.unit}</span>
      </>
    );
  }
  return "N/A";
}
function usageBarClass(e) {
  const n = thresholdLevel(e, USAGE_THRESHOLDS.cpuMem);
  if (n) {
    return ` list-mobile-progress-${n}`;
  }
  return "";
}
function diskBarClass(diskPct) {
  const n = thresholdLevel(diskPct, USAGE_THRESHOLDS.disk);
  return ` list-metric-bar${n ? ` ${n}` : ""}`;
}
function clampPercent(e) {
  return Math.min(100, Math.max(0, e ?? 0));
}
function CountryFlag({ code }) {
  const n = countryCode(code);
  const a = n ? flagUrl(n) : null;
  if (n && a) {
    return (
      <span className="country-flag text-base inline-flex">
        <img
          src={a}
          alt={n}
          className="flag-img"
          loading="eager"
          decoding="async"
        />
      </span>
    );
  }
  const s = String(code || "").toUpperCase();
  switch (s) {
    case "LO":
      return (
        <span className="country-flag text-base inline-flex" title="本地网络">
          <Icon name="home" />
        </span>
      );
    case "OT":
      return (
        <span className="country-flag text-base inline-flex" title="其他网络">
          <Icon name="world" />
        </span>
      );
    default:
      return (
        <span className="country-flag text-base inline-flex" title="未知地区">
          <Icon name="help" />
        </span>
      );
  }
}
function OsIcon({ platform }) {
  const n = osIconKey(platform);
  const a = n ? osIconUrl(n) : null;
  return (
    <div
      className="system-icon-container"
      data-platform={platform}
      title={platform || "未知系统"}
    >
      {n && a ? (
        <img
          className="os-icon-img"
          data-os-slug={n}
          width={18}
          height={18}
          loading="eager"
          decoding="async"
          alt={platform || n}
          title={platform || n}
          src={a}
        />
      ) : (
        <span
          className="text-base text-theme-tertiary leading-none"
          aria-label="未知系统"
          title={platform || undefined}
        >
          <Icon name="server" />
        </span>
      )}
    </div>
  );
}
const LazyListRow = memo(function ({ eager, ...rest }) {
  const { sid, node, showTagsRow } = rest;
  const [o, { near, height }] = useNearViewport(eager);
  const m = expiryInfo(node);
  const { online, region, cpuText, memText, daysLeft } = m;
  const m_groupIds = m.groupIds;
  return (
    <div
      ref={o}
      className={`server-card glass-card hover:z-30 overflow-visible ${online ? "online" : "offline"}${showTagsRow ? "" : " card-no-tags-row"}`}
      data-sid={sid}
      data-group={m_groupIds[0]}
      data-groups={m_groupIds.join(",")}
      data-region={region}
      data-status={online ? "ONLINE" : "OFFLINE"}
      data-cpu={cpuText}
      data-memory={memText}
      data-days-until-expiry={String(daysLeft)}
      data-shell={near ? undefined : ""}
      style={near || !height ? undefined : shellStyle(height)}
    >
      {near ? (
        <ListRow {...rest} m={m} />
      ) : (
        <span className="sr-only">{node.name}</span>
      )}
    </div>
  );
});
function ListRow({
  sid,
  node,
  isAdmin,
  showTagsRow,
  network,
  networkMode,
  m: m_1,
}) {
  const u = useHomeState();
  const c = useIsPhone();
  const canOpen = nodeDetailOpen(useBootstrap());
  const {
    online,
    region,
    cpu,
    cores,
    cpuText,
    memText,
    memUsed,
    memTotal,
    memAvailable,
    swapUsed,
    swapTotal,
    hasSwap,
    netIn,
    netOut,
    totalIn,
    totalOut,
    unitBase,
  } = m_1;
  const O = platformOf(node);
  const D = protocolBadge(node.protocol);
  const L = loadText(node);
  const U = sensorText(node);
  const V = node.cpu.model ?? "";
  const M = !!(V || L || U);
  const H = memAvailable !== null || hasSwap;
  const m_1_mem = m_1.mem;
  const j = m_1.diskPct === null ? null : m_1.diskPct.toFixed(1);
  const p = NodeMetrics.shortDiskName(m_1.diskName);
  const A =
    m_1.expireLevel === "error"
      ? " text-theme-error"
      : m_1.expireLevel === "warning"
        ? " text-theme-warning"
        : "";
  const I =
    memText === "N/A" ? (
      "N/A"
    ) : u.primary === "used" && memUsed !== null ? (
      <CapacityValue v={splitBytesTrim(memUsed)} />
    ) : (
      <>
        {memText}
        <span className="metric-unit">%</span>
      </>
    );
  const q =
    u.detail === "swap" ? (
      hasSwap ? (
        <span className="mem-swap-inline">
          SWAP:
          <CapacityValue v={splitBytesTrim(swapUsed)} />
          {" / "}
          <CapacityValue v={splitBytesTrim(swapTotal)} />
        </span>
      ) : (
        <span className="mem-swap-inline mem-swap-empty">
          {swapTotal === 0 ? "未开启 Swap" : "SWAP: N/A"}
        </span>
      )
    ) : (
      <span className="mem-memory-inline">
        <CapacityValue v={splitBytesTrim(memUsed)} />
        {" / "}
        <CapacityValue v={splitBytesTrim(memTotal)} />
      </span>
    );
  return (
    <>
      <div
        className={`absolute inset-0 w-full h-full z-[100] pointer-events-none overflow-hidden${online ? " hidden" : ""}`}
        id={`${sid}_OFFLINE_CONTAINER`}
      >
        <div
          className="offline-badge flex items-center px-3 py-1.5 text-sm font-medium rounded-lg pointer-events-auto absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          id={`${sid}_OFFLINE_BADGE`}
        >
          <Icon name="offline" className="mr-1.5" />
          <span
            id={`${sid}_LAST_ONLINE`}
            className="font-medium"
            data-last-online={String(node.lastOnlineAt ?? 0)}
            title={
              node.lastOnlineAt ? formatDateTime(node.lastOnlineAt) : undefined
            }
          >
            {offlineSince(node.lastOnlineAt)}
          </span>
        </div>
      </div>
      <div className="flex flex-col h-full">
        <div className="server-card-content">
          <div className="server-card-header">
            <div className="server-card-handle flex items-center justify-between group">
              <div className="flex items-center gap-1 overflow-hidden max-w-[85%]">
                <div className="flex items-center gap-1 overflow-hidden min-w-0 flex-1">
                  <div className="flex-shrink-0">
                    <CountryFlag code={region} />
                  </div>
                  <div className="flex items-center overflow-hidden min-w-0 flex-1">
                    <h3
                      className="server-name font-medium text-xs flex items-center gap-1 flex-1 min-w-0"
                      title=""
                    >
                      <span className="truncate">
                        {/* 没有 href 就只是文字：访客打不开详情时不能让他点进去看到报错 */}
                        <a
                          href={canOpen ? `/stats/${sid}/` : undefined}
                          className="card-title-link"
                        >
                          {node.name}
                        </a>
                      </span>
                      {canOpen ? (
                        <a
                          href={`/stats/${sid}/`}
                          className="dashboard-card-details-link inline-flex items-center justify-center w-3.5 h-3.5 rounded-full hover-theme-inner text-theme-secondary hover:text-theme-accent theme-transition flex-shrink-0"
                          data-tooltip="查看详情"
                          aria-label="查看详情"
                        >
                          <Icon name="external-link" size="xs" />
                        </a>
                      ) : null}
                      {D ? (
                        <span
                          data-protocol-badge
                          className={`protocol-badge ${D.className}`}
                        >
                          {D.label}
                        </span>
                      ) : (
                        <span data-protocol-badge className="hidden" />
                      )}
                    </h3>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0 ml-1">
                  <OsIcon platform={O} />
                  <div id={`${sid}_status_container`}>
                    <div
                      className={`${c ? "w-1.5 h-1.5" : "w-2 h-2"} rounded-full ${online ? "bg-theme-online" : "bg-theme-offline"}`}
                      id={`${sid}_status_indicator`}
                      data-online={online ? "true" : "false"}
                    />
                  </div>
                </div>
              </div>
              <div className="flex-shrink-0 flex gap-1">
                {isAdmin ? (
                  <>
                    <MerchantLink
                      sid={sid}
                      className="text-theme-secondary hover:text-theme-main p-0.5"
                      iconClass=""
                    />
                    <button
                      type="button"
                      className="text-theme-secondary hover:text-theme-main p-0.5"
                      data-tooltip="管理"
                      aria-label={`管理 ${node.name}`}
                      aria-expanded="false"
                      onClick={(G) => openTargetMenu(sid, G.currentTarget)}
                    >
                      <Icon name="more" />
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
          <div className="server-card-metrics-stack">
            <div className="performance-metrics card-metric-flat">
              <div className="grid grid-cols-2 gap-3">
                <div className="metric-item">
                  <div className="flex justify-between items-center mb-1">
                    <div className="flex items-center gap-1 text-theme-secondary">
                      <Icon name="cpu" />
                      <span className="text-xs font-medium">CPU</span>
                    </div>
                    <div
                      className={`group relative inline-flex items-center justify-end min-w-0${M ? " has-tooltip" : ""} cursor-default px-1 py-0 -mx-1 rounded`}
                      data-tooltip-follow={M ? "cursor" : undefined}
                    >
                      <span
                        id={`${sid}_CPU`}
                        className="resource-value-text text-xs font-normal text-theme-main tabular-nums whitespace-nowrap overflow-hidden text-ellipsis max-w-full text-right"
                        data-cpu={cpuText}
                        data-cores={String(cores)}
                      >
                        {cpuText}
                        <span className="metric-unit">%</span>
                      </span>
                      {M ? (
                        <NodeTooltip>
                          {V ? (
                            <div>
                              {"型号: "}
                              <span>{V}</span>
                            </div>
                          ) : null}
                          {L ? (
                            <div>
                              <span>{L}</span>
                            </div>
                          ) : null}
                          {U ? (
                            <div>
                              <span>{U}</span>
                            </div>
                          ) : null}
                        </NodeTooltip>
                      ) : null}
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden progress-bar-bg">
                    <div
                      id={`${sid}_CPU_progress`}
                      className={`h-full progress-fill-cpu rounded-full ds-bar-fill${usageBarClass(clampPercent(cpu))}`}
                      style={fillStyle(
                        clampPercent(cpu === null ? null : Number(cpuText)),
                      )}
                    />
                  </div>
                  <div
                    id={`${sid}_CPU_value_detail`}
                    className="resource-value-text resource-value-detail text-11 text-theme-secondary tabular-nums whitespace-nowrap overflow-hidden text-ellipsis text-right"
                  >
                    {cores > 0 ? `${cores}核` : "N/A"}
                  </div>
                </div>
                <div className="metric-item">
                  <div className="flex justify-between items-center mb-1">
                    <div className="flex items-center gap-1 text-theme-secondary">
                      <Icon name="memory" />
                      <span className="text-xs font-medium">内存</span>
                    </div>
                    <div
                      className={`group relative inline-flex items-center justify-end min-w-0${H ? " has-tooltip" : ""} cursor-default px-1 py-0 -mx-1 rounded`}
                      data-tooltip-follow={H ? "cursor" : undefined}
                    >
                      <span
                        id={`${sid}_MEM`}
                        className="resource-value-text text-xs font-normal text-theme-main tabular-nums whitespace-nowrap overflow-hidden text-ellipsis max-w-full text-right cursor-pointer"
                        data-memory={memText}
                        onClick={u.togglePrimary}
                      >
                        {I}
                      </span>
                      {H ? (
                        <NodeTooltip>
                          {memAvailable !== null ? (
                            <div>
                              {"可用: "}
                              <span>{formatBytes(memAvailable)}</span>
                            </div>
                          ) : null}
                          {hasSwap ? (
                            <div>
                              {"Swap: "}
                              <span>{`${formatBytes(swapUsed)} / ${formatBytes(swapTotal)}`}</span>
                            </div>
                          ) : null}
                        </NodeTooltip>
                      ) : null}
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden progress-bar-bg">
                    <div
                      id={`${sid}_MEM_progress`}
                      className={`h-full progress-fill-memory rounded-full ds-bar-fill${usageBarClass(clampPercent(m_1_mem))}`}
                      style={fillStyle(
                        clampPercent(
                          memText === "N/A" ? null : Number(memText),
                        ),
                      )}
                    />
                  </div>
                  <div
                    id={`${sid}_MEM_value_detail`}
                    className="resource-value-text resource-value-detail text-11 text-theme-secondary tabular-nums whitespace-nowrap overflow-hidden text-ellipsis text-right cursor-pointer"
                    onClick={u.toggleDetail}
                  >
                    {q}
                  </div>
                </div>
              </div>
            </div>
            <div className="storage-traffic-metrics card-metric-flat">
              <div className="grid grid-cols-2 gap-3">
                <div
                  className={`metric-item${m_1.diskWholeText ? " cursor-default" : ""}`}
                >
                  {m_1.diskWholeText ? (
                    <NodeTooltip>
                      <DiskTooltip m={m_1} />
                    </NodeTooltip>
                  ) : null}
                  <div className="flex justify-between items-center gap-1.5 mb-1 min-w-0">
                    <div className="flex items-center gap-1 text-theme-secondary min-w-0 flex-1">
                      <Icon name="disk" />
                      <span
                        className="text-xs font-medium truncate"
                        tabIndex={
                          m_1.diskName || m_1.diskWholeText ? 0 : undefined
                        }
                        data-tooltip={
                          (!m_1.diskWholeText && m_1.diskName) || undefined
                        }
                      >
                        硬盘{p ? ` · ${p}` : ""}
                      </span>
                    </div>
                    <div className="inline-flex items-center justify-end flex-shrink-0 cursor-default px-1 py-0 -mx-1 rounded">
                      <span
                        id={`${sid}_DISK_USAGE`}
                        className="resource-value-text text-xs font-normal text-theme-main tabular-nums whitespace-nowrap text-right"
                        data-disk={j ?? "0"}
                      >
                        {j === null ? (
                          "N/A"
                        ) : (
                          <SpeedValue
                            v={{
                              value: j,
                              unit: "%",
                            }}
                          />
                        )}
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full overflow-hidden progress-bar-bg">
                    <div
                      id={`${sid}_DISK_BAR`}
                      className={`h-full progress-fill-disk rounded-full ds-bar-fill${diskBarClass(m_1.diskPct)}`}
                      style={fillStyle(m_1.diskPct ?? 0)}
                    />
                  </div>
                  <div
                    id={`${sid}_DISK_value_detail`}
                    className="resource-value-text resource-value-detail text-11 text-theme-secondary tabular-nums whitespace-nowrap overflow-hidden text-ellipsis text-right"
                  >
                    <HighlightText text={m_1.diskDetail || "N/A"} />
                  </div>
                </div>
                <TrafficBar sid={sid} node={node} />
              </div>
            </div>
            <div className="network-metrics card-metric-flat">
              <div className="grid grid-cols-2 gap-2">
                <div className="metric-item">
                  <div className="flex justify-between items-center gap-2">
                    <div className="flex items-center gap-1 text-theme-secondary flex-shrink-0">
                      <Icon name="traffic-in" />
                    </div>
                    <span
                      id={`${sid}_NET_IN`}
                      className="card-network-speed text-sm font-semibold text-theme-success text-right min-w-0 flex-shrink-0"
                    >
                      {netIn === null ? (
                        "N/A"
                      ) : (
                        <SpeedValue v={splitSpeed(netIn)} />
                      )}
                    </span>
                  </div>
                  <div
                    className="flex justify-between items-center mt-1 gap-2 cursor-default"
                    data-tooltip="开机累计"
                  >
                    <div className="flex items-center gap-1 text-theme-secondary flex-shrink-0">
                      <Icon name="traffic-total-in" />
                    </div>
                    <span
                      id={`${sid}_NET_IN_TOTAL`}
                      className="text-xs text-theme-secondary text-right min-w-0 flex-shrink-0"
                    >
                      {totalIn === null ? (
                        "N/A"
                      ) : (
                        <SpeedValue v={splitBytes(totalIn, unitBase)} />
                      )}
                    </span>
                  </div>
                </div>
                <div className="metric-item">
                  <div className="flex justify-between items-center gap-2">
                    <div className="flex items-center gap-1 text-theme-secondary flex-shrink-0">
                      <Icon name="traffic-out" />
                    </div>
                    <span
                      id={`${sid}_NET_OUT`}
                      className="card-network-speed text-sm font-semibold text-theme-info text-right min-w-0 flex-shrink-0"
                    >
                      {netOut === null ? (
                        "N/A"
                      ) : (
                        <SpeedValue v={splitSpeed(netOut)} />
                      )}
                    </span>
                  </div>
                  <div
                    className="flex justify-between items-center mt-1 gap-2 cursor-default"
                    data-tooltip="开机累计"
                  >
                    <div className="flex items-center gap-1 text-theme-secondary flex-shrink-0">
                      <Icon name="traffic-total-out" />
                    </div>
                    <span
                      id={`${sid}_NET_OUT_TOTAL`}
                      className="text-xs text-theme-secondary text-right min-w-0 flex-shrink-0"
                    >
                      {totalOut === null ? (
                        "N/A"
                      ) : (
                        <SpeedValue v={splitBytes(totalOut, unitBase)} />
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>
            {networkMode === "isp" ? (
              <NetworkRow
                sid={sid}
                network={network}
                isAdmin={isAdmin}
                online={m_1.online}
              />
            ) : (
              <NetworkMetrics sid={sid} network={network} online={m_1.online} />
            )}
            <div className="server-card-footer">
              <div className="card-footer-metrics-shell">
                <div className="grid grid-cols-2 gap-3 card-footer-primary-metrics">
                  <div className="metric-item" data-field="expire-time">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-1 text-theme-secondary">
                        <Icon name="expiry" />
                        <span className="text-xs font-medium">到期</span>
                      </div>
                      <span
                        id={`${sid}_EXPIRE_TIME`}
                        className={`text-xs font-normal${A}`}
                        data-expire={String(node.expiry.at ?? 0)}
                      >
                        <span className="metric-number">{m_1.expireText}</span>
                      </span>
                    </div>
                  </div>
                  <div className="metric-item" data-field="uptime">
                    <div
                      className={`flex justify-between items-center${online ? "" : " hidden"}`}
                    >
                      <div className="flex items-center gap-1 text-theme-secondary">
                        <Icon name="uptime" />
                        <span className="text-xs font-medium">在线</span>
                      </div>
                      <span
                        id={`${sid}_UPTIME`}
                        className="text-xs font-normal text-theme-info"
                        data-uptime={String(node.uptime ?? 0)}
                      >
                        <span className="metric-number">{m_1.uptimeText}</span>
                      </span>
                    </div>
                  </div>
                </div>
                {showTagsRow ? (
                  <TagRow
                    sid={sid}
                    tags={isAdmin ? adminTags(sid, node.tags) : node.tags}
                    isAdmin={isAdmin}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
function TrafficBar({ sid, node }) {
  const {
    missing,
    readState,
    failed,
    used,
    limit,
    unlimited,
    ratio,
    barPercent,
    level,
    todayUsed,
    stateLabel,
    periodLabel,
    nextReset,
    note,
    usedIn,
    usedOut,
    unitBase,
  } = trafficInfo(node.traffic);
  const k = splitBytesCompact(used, unitBase);
  const y = splitBytesCompact(limit, unitBase);
  const w =
    failed &&
    (readState === "error" ||
      node.traffic.precision?.category === "data-error");
  const T = w
    ? "text-theme-error"
    : node.traffic.precision?.category === "time-zone-changed"
      ? "text-theme-warning"
      : "text-theme-secondary";
  const P = usedIn !== null && usedOut !== null;
  const S = !failed && todayUsed !== null;
  const R = !!(nextReset && nextReset !== "—" && nextReset !== "N/A");
  const O = P || S || R || !!note;
  return (
    <div className="metric-item">
      <div className="flex justify-between items-center mb-1 min-w-0">
        <div className="flex items-center gap-1 text-theme-secondary flex-shrink-0">
          <Icon name="traffic-quota" />
          <span id={`${sid}_TRAFFIC_LABEL`} className="text-xs font-medium">
            {periodLabel}
          </span>
        </div>
        <div
          className={`group relative inline-flex items-center justify-end gap-0${O ? " has-tooltip" : ""} cursor-default px-1 py-0 -mx-1 rounded min-w-0`}
          data-tooltip-follow={O ? "cursor" : undefined}
        >
          <span
            id={`${sid}_TRAFFIC`}
            className={`resource-value-text text-11 font-normal tabular-nums text-right ${w ? "text-theme-error" : "text-theme-main"}`}
            data-sid={sid}
            data-read-state={missing ? undefined : readState}
          >
            {failed ? (
              <span className="metric-number" data-traffic-part="value">
                {stateLabel}
              </span>
            ) : (
              <>
                <span className="metric-number" data-traffic-part="value">
                  {k.value}
                </span>
                <span className="metric-unit" data-traffic-part="unit">
                  {k.unit}
                </span>
              </>
            )}
          </span>
          <span className="text-11 text-theme-secondary mx-0.5">/</span>
          <span
            id={`${sid}_TRAFFIC_LIMIT`}
            className="resource-value-text text-11 font-normal text-theme-main tabular-nums text-right"
            data-sid={sid}
          >
            {failed ? (
              <span data-traffic-part="value">—</span>
            ) : unlimited ? (
              <span data-traffic-part="value">∞</span>
            ) : (
              <>
                <span data-traffic-part="value">{y.value}</span>
                <span className="metric-unit" data-traffic-part="unit">
                  {y.unit}
                </span>
              </>
            )}
          </span>
          {O ? (
            <NodeTooltip>
              {P ? (
                <div>
                  {"上行 / 下行: "}
                  <span>
                    {formatBytesCompact(usedOut, unitBase)}
                    {" / "}
                    {formatBytesCompact(usedIn, unitBase)}
                  </span>
                </div>
              ) : null}
              {S ? (
                <div>
                  {"今日: "}
                  <span>{formatBytesCompact(todayUsed, unitBase)}</span>
                </div>
              ) : null}
              {R ? (
                <div>
                  {"下次重置: "}
                  <span>{nextReset}</span>
                </div>
              ) : null}
              {note ? (
                <div className={`${T} whitespace-normal max-w-xs`}>{note}</div>
              ) : null}
            </NodeTooltip>
          ) : null}
        </div>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden progress-bar-bg">
        <div
          className="traffic-bar relative h-full rounded-full ds-bar-fill"
          data-sid={sid}
          data-traffic-ratio={String(failed ? 0 : Math.round(barPercent))}
          data-traffic-level={level}
          data-read-state={missing ? undefined : readState}
          style={fillStyle(failed || missing ? 0 : barPercent)}
        />
      </div>
      <div
        id={`${sid}_TRAFFIC_RATIO_DETAIL`}
        className="resource-value-text resource-value-detail text-11 text-theme-secondary tabular-nums whitespace-nowrap overflow-hidden text-ellipsis text-right"
      >
        {missing ? "N/A" : failed ? "—" : unlimited ? "∞" : `${ratio}%`}
      </div>
    </div>
  );
}
const SORT_PREF = "home.sort";
const SORT_KEY = Preferences.deviceDefinition("homeSort").key;
const REALTIME_SORT_KEY = Preferences.deviceDefinition("homeRealtimeSort").key;
const SORT_SAVE_DELAY = 800;
const DEFAULT_SORT = Preferences.builtin(SORT_PREF);
const SORT_HINTS = {
  latency: "离线或没有测量数据的节点排在最后",
  "packet-loss": "离线或没有测量数据的节点排在最后",
  "remaining-traffic": "按剩余比例，从快用完的开始；不限量的节点排在最后",
  "today-traffic": "读不到今日用量的节点排在最后",
};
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
function saveDeviceSort(e) {
  try {
    localStorage.setItem(SORT_KEY, JSON.stringify(e));
  } catch {}
}
function readRealtimeSort() {
  try {
    return localStorage.getItem(REALTIME_SORT_KEY) === "true";
  } catch {
    return false;
  }
}
let sortState = {
  sort: readDeviceSort() ?? {
    ...DEFAULT_SORT,
  },
  realtime: readRealtimeSort(),
  visitorDefault: {
    ...DEFAULT_SORT,
  },
  admin: false,
};
const sortListeners = new Set();
const notifySort = () => sortListeners.forEach((e) => e());
let sortSaver = null;
let canSaveAccountSort = false;
let savedSortJson = "";
let pendingSort = null;
let pendingQuiet = false; // 打开页面时自动补存的：没存成不打扰，下次打开再补
let sortSaveTimer = null;
let sortSaving = 0; // 发出去了、还没有结果的
function flushSortSave(keepalive) {
  if (sortSaveTimer) {
    clearTimeout(sortSaveTimer);
  }
  sortSaveTimer = null;
  const n = pendingSort;
  const quiet = pendingQuiet;
  pendingSort = null;
  if (!n || !sortSaver || !canSaveAccountSort) {
    return;
  }
  const a = JSON.stringify(n);
  // 和账号里的一样就不用存；前一个还在路上时要照发，不然账号里最后留下的是前一个
  if (a === savedSortJson && !sortSaving) {
    return;
  }
  const s = sortSaver;
  sortSaving += 1;
  s.saveAccount(n, {
    keepalive,
  })
    .then(
      () => {
        savedSortJson = a;
      },
      () => {
        if (!quiet) {
          s.onAccountSaveError(!!savedSortJson);
        }
      },
    )
    .finally(() => {
      sortSaving -= 1;
    });
}
function queueSortSave(e, quiet = false) {
  if (canSaveAccountSort) {
    pendingSort = e;
    pendingQuiet = quiet;
    if (sortSaveTimer) {
      clearTimeout(sortSaveTimer);
    }
    sortSaveTimer = setTimeout(() => flushSortSave(false), SORT_SAVE_DELAY);
  }
}
function initSortState(e, n) {
  sortSaver = n;
  const site = Preferences.normalize(
    SORT_PREF,
    e.preferences?.site?.[SORT_PREF],
  );
  const s = e.admin ? (e.preferences?.account ?? null) : null; // 管理员这里是空的：账号里的没读出来，不代表没存过
  canSaveAccountSort = !!e.admin;
  const account = s?.[SORT_PREF] ?? null;
  const l = Preferences.resolve(
    SORT_PREF,
    {
      account,
      device: readDeviceSort(),
      site,
    },
    {
      admin: e.admin,
    },
  );
  const o = account ? Preferences.normalize(SORT_PREF, account.value) : null;
  savedSortJson = o ? JSON.stringify(o) : "";
  sortState = {
    ...sortState,
    sort: l.value,
    visitorDefault: site ?? {
      ...DEFAULT_SORT,
    },
    admin: e.admin,
  };
  // 账号里存过的才抄一份到本机。正在用的是默认排序时不抄，不然下次打开会当成自己选过的存进账号，以后改站点默认排序就不管用了
  if (l.source === "account") {
    saveDeviceSort(l.value);
  }
  // 本机选过别的、账号里还没有：补存到账号
  if (
    s &&
    l.source === "device" &&
    JSON.stringify(l.value) !== JSON.stringify(sortState.visitorDefault)
  ) {
    queueSortSave(l.value, true);
  }
  if (canSaveAccountSort && typeof window !== "undefined") {
    window.addEventListener("pagehide", () => flushSortSave(true));
  }
}
const sortStore = {
  current() {
    return sortState;
  },
  select(e) {
    const n = SORT_OPTIONS.find((a) => a.type === e);
    if (n) {
      sortStore.show(
        e,
        sortState.sort.type === e
          ? sortState.sort.direction === "asc"
            ? "desc"
            : "asc"
          : n.direction,
      );
    }
  },
  show(e, n) {
    const a = SORT_OPTIONS.find((s) => s.type === e);
    if (a) {
      sortState = {
        ...sortState,
        sort: {
          type: e,
          direction: n ?? a.direction,
        },
      };
      saveDeviceSort(sortState.sort);
      queueSortSave(sortState.sort);
      notifySort();
    }
  },
  async setVisitorDefault() {
    if (!sortState.admin || !sortSaver) {
      return;
    }
    const visitorDefault = {
      ...sortState.sort,
    };
    await sortSaver.saveVisitorDefault(visitorDefault);
    sortState = {
      ...sortState,
      visitorDefault,
    };
    notifySort();
  },
  setRealtime(realtime) {
    sortState = {
      ...sortState,
      realtime,
    };
    try {
      localStorage.setItem(REALTIME_SORT_KEY, realtime ? "true" : "false");
    } catch {}
    notifySort();
  },
};
function useSortState() {
  return useSyncExternalStore(
    (e) => {
      sortListeners.add(e);
      return () => sortListeners.delete(e);
    },
    () => sortState,
  );
}
const stripTotalPrefix = (e) =>
  e
    .replace(/^合计\s+/, "")
    .replace(/(\d)\s?([KMGTP]?)B\b/g, "$1$2")
    .replace(/\s*\/\s*/g, "/");
const SHORT_TEXT_LIMIT = 8;
const LONG_TEXT_LIMIT = 13;
function shortMemoryText(text) {
  if (text === "未开启 Swap") {
    return "无 SWAP";
  }
  const n = text.replace(/^合计\s+/, "");
  const a =
    /^(SWAP )?([\d.]+)\s?([KMGTP]?)B\s*\/\s*([\d.]+)\s?([KMGTP]?)B$/.exec(n);
  if (!a) {
    return stripTotalPrefix(text);
  }
  const s = ["", "K", "M", "G", "T", "P"];
  const [, r = "", l, o, u, c] = a;
  if (!r && stripTotalPrefix(n).length <= SHORT_TEXT_LIMIT) {
    return stripTotalPrefix(n);
  }
  const m = s.indexOf(c) - s.indexOf(o);
  const d = Number(l) / 1024 ** Math.max(0, m);
  const i = (b) => {
    if (b >= 10) {
      return String(Math.round(b));
    }
    return String(Number(b.toFixed(1)));
  };
  const N = `${r}${i(d)}/${i(Number(u))}${c}`;
  if (r && N.length > LONG_TEXT_LIMIT) {
    return `SWAP ${Number(u) > 0 ? Math.round((d / Number(u)) * 100) : 0}%`;
  }
  return N;
}
const MAX_ANIMATED = 80;
const MOVE_ANIMATION = {
  duration: 280,
  easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
};
const ENTER_ANIMATION = {
  duration: 220,
  easing: "ease-out",
};
function animatedChildren(e) {
  return Array.from(e.querySelectorAll(":scope > [data-sid][data-near]")).slice(
    0,
    MAX_ANIMATED * 2,
  );
}
function snapshotPositions(e) {
  const map = new Map();
  for (const a of animatedChildren(e)) {
    const s = a.getBoundingClientRect();
    map.set(a.dataset.sid, {
      x: s.left,
      y: s.top,
    });
  }
  return map;
}
function animateMoves(e, n) {
  let a = 0;
  for (const s of animatedChildren(e)) {
    if (a >= MAX_ANIMATED) {
      break;
    }
    const r = s.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) {
      continue;
    }
    const l = n.get(s.dataset.sid);
    if (!l) {
      s.animate(
        [
          {
            opacity: 0,
            transform: "scale(0.98)",
          },
          {
            opacity: 1,
            transform: "none",
          },
        ],
        ENTER_ANIMATION,
      );
      a++;
      continue;
    }
    const o = l.x - r.left;
    const u = l.y - r.top;
    if (!(Math.abs(o) + Math.abs(u) < 1)) {
      s.animate(
        [
          {
            transform: `translate(${o}px, ${u}px)`,
          },
          {
            transform: "none",
          },
        ],
        MOVE_ANIMATION,
      );
      a++;
    }
  }
}
function useReorderAnimation(e, n) {
  const a = n.join(",");
  const s = useRef(null);
  const r = useRef(null);
  if (a !== s.current) {
    const l =
      typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
    r.current =
      s.current !== null && e.current && !l
        ? snapshotPositions(e.current)
        : null;
    s.current = a;
  }
  useLayoutEffect(() => {
    const r_current = r.current;
    r.current = null;
    if (r_current && e.current) {
      animateMoves(e.current, r_current);
    }
  }, [a, e]);
}
const LIST_COLUMNS = [
  {
    col: "node",
    label: "节点",
    icon: "server",
    sort: "name",
  },
  {
    col: "cpu",
    label: "CPU",
    icon: "cpu",
    sort: "cpu",
  },
  {
    col: "mem",
    label: "内存",
    icon: "memory",
    sort: "memory",
  },
  {
    col: "disk",
    label: "硬盘",
    icon: "disk",
    sort: "disk-usage",
  },
  {
    col: "speed",
    label: "网速",
    icon: "network-speed",
    sort: "download",
    end: true,
  },
  {
    col: "total",
    label: "累计",
    sortLabel: "开机以来流量",
    icon: "traffic-total-in",
    sort: "total-traffic",
    end: true,
  },
  {
    col: "lat",
    label: "延迟",
    icon: "latency",
    end: true,
  },
  {
    col: "loss",
    label: "丢包",
    icon: "packet-loss",
    end: true,
  },
  {
    col: "traffic",
    label: "本周期",
    icon: "traffic-quota",
    end: true,
  },
];
const isWarningLevel = (e) => e === "warning" || e === "critical";
const UPTIME_TIP = "开机累计";
const PERIOD_UNITS = {
  自定义: "周期",
  一次性: "总量",
};
const PERIOD_SHORT = {
  月度: "月",
  季度: "季",
  年度: "年",
  两年: "2年",
  三年: "3年",
  自定义: "周期",
  一次性: "总量",
};
function PeriodValue({ v }) {
  return (
    <>
      {v.value}
      <span className="ds-list-unit capacity-unit">{v.unit}</span>
    </>
  );
}
function NetworkReading({ direction, value, tip }) {
  return (
    <span
      className="ds-list-num ds-list-network-reading"
      data-dir={direction}
      data-tooltip={tip}
    >
      <span className="ds-list-network-direction">
        {direction === "down" ? "↓" : "↑"}
      </span>
      <span className="ds-list-network-number">{value?.value ?? "—"}</span>
      <span className="ds-list-unit">{value?.unit ?? ""}</span>
    </span>
  );
}
function ListFlag({ code }) {
  const n = countryCode(code);
  const a = n ? flagUrl(n) : null;
  if (n && a) {
    return (
      <img
        className="ds-list-flag"
        src={a}
        alt={n}
        loading="lazy"
        decoding="async"
      />
    );
  }
  const s = String(code || "").toUpperCase();
  const [r, title] =
    s === "LO"
      ? ["home", "本地网络"]
      : s === "OT"
        ? ["world", "其他网络"]
        : ["help", "未知地区"];
  return (
    <span className="ds-list-flag-icon" title={title}>
      <Icon name={r} />
    </span>
  );
}
function ListOsIcon({ platform, variant }) {
  const a = osIconKey(platform);
  const s = a ? osIconUrl(a) : null;
  if (!a || !s) {
    return null;
  }
  return (
    <span
      className={variant === "inline" ? "ds-list-os-inline" : "ds-list-os"}
      data-tooltip={platform || a}
      data-tooltip-placement="top"
    >
      <img
        className="os-icon-img"
        data-os-slug={a}
        src={s}
        alt={platform || a}
        width={13}
        height={13}
        loading="lazy"
        decoding="async"
      />
    </span>
  );
}
function ListDetail({ text, kind, className = "", onClick }) {
  return (
    <div
      className={`ds-list-detail ${className}`}
      data-detail={kind}
      onClick={onClick}
    >
      <span className="ds-list-detail-full">
        <HighlightText text={text} />
      </span>
      <span className="ds-list-detail-short">
        <HighlightText text={stripTotalPrefix(text)} />
      </span>
      <span className="ds-list-detail-tiny">
        <HighlightText text={shortMemoryText(text)} />
      </span>
    </div>
  );
}
function ListHeaderCell({
  col,
  icon,
  label,
  value,
  percent,
  level,
  detail,
  mount,
  detailKind,
  tip,
  onValueClick,
  onDetailClick,
}) {
  return (
    <div
      className="ds-list-res cursor-default"
      data-col={col}
      data-level={level}
      data-tooltip-follow={tip ? "cursor" : undefined}
    >
      <div className="ds-list-res-head">
        <Icon name={icon} className="ds-list-micon" />
        <span className="ds-list-mlabel">{label}</span>
        <span className="ds-list-num" onClick={onValueClick}>
          {value}
        </span>
      </div>
      <span className="ds-list-track">
        <i data-level={level} style={fillStyle(percent ?? 0)} />
      </span>
      {mount && <span className="ds-list-mount text-xs truncate">{mount}</span>}
      <ListDetail text={detail} kind={detailKind} onClick={onDetailClick} />
      {tip ? <NodeTooltip>{tip}</NodeTooltip> : null}
    </div>
  );
}
function NetworkSummary({ network, fields }) {
  const a = networkState(network);
  const { latencyMs, lossPct } = network;
  const l = classifyPacketLoss(lossPct);
  const o =
    fields.packetLoss &&
    lossPct !== null &&
    (isWarningLevel(l) || !fields.latency);
  return (
    <>
      {fields.latency ? (
        <span
          className="network-quality-severity-text"
          data-network-quality-severity={
            latencyMs === null && network.unresponsive
              ? "critical"
              : classifyLatency(latencyMs)
          }
          data-read-state={a || "no_data"}
        >
          {latencyMs !== null
            ? `${Math.round(latencyMs)}ms`
            : network.unresponsive
              ? "无响应"
              : networkStatusText(network)}
        </span>
      ) : null}
      {o ? (
        <span
          className="ds-list-loss-inline network-quality-severity-text"
          data-network-quality-severity={l}
        >
          {"丢 "}
          {formatPercent(lossPct)}%
        </span>
      ) : null}
    </>
  );
}
function lastSampleAt(network) {
  if (network.trend24h.length) {
    return network.trend24h[network.trend24h.length - 1].endAt;
  }
  return Math.floor(Date.now() / 1000);
}
function NetworkScopeLabel({ sid, isAdmin, network }) {
  const s = network.scope.mode === "target" || !!network.scope.targetId;
  const r = network.scope.targetName
    ? network.scope.sourceMode === "target_probers"
      ? `外部监测：${network.scope.targetName}`
      : `已锁定：${network.scope.targetName}`
    : "已锁定监控目标";
  if (isAdmin) {
    return (
      <button
        type="button"
        className="ds-list-target-trigger"
        data-pinned={s ? "1" : "0"}
        aria-label="切换监控目标"
        data-tooltip={s ? r : "切换目标"}
        data-tooltip-placement="top"
        onClick={(l) => {
          l.preventDefault();
          l.stopPropagation();
          tooltip.close(l.currentTarget);
          openTargetPicker(sid, l.currentTarget, network.scope);
        }}
      >
        <Icon name="adjust" size="xs" />
      </button>
    );
  }
  if (s) {
    return (
      <span
        className="ds-list-target-pin"
        data-tooltip={r}
        data-tooltip-placement="top"
        aria-label={r}
      />
    );
  }
  return null;
}
function LatencyCell({ sid, isAdmin, network, fields, online }) {
  const l = useRef(null);
  const o = networkTooltip(network, {
    online,
  });
  const u = networkTone(network);
  const c = lastSampleAt(network);
  useEffect(() => {
    if (l.current) {
      tooltip.setContent(l.current, o.structured);
    }
  });
  const metric = fields.latency ? "latency" : "packet_loss";
  const values = fields.latency ? (u?.latency ?? null) : (u?.loss ?? null);
  const lossValues =
    fields.latency && fields.packetLoss ? (u?.loss ?? null) : null;
  return (
    <div
      ref={l}
      className="ds-list-lat cursor-default"
      data-col="lat"
      data-merged-only={fields.latency ? undefined : ""}
      data-tooltip={o.plain}
      data-tooltip-placement="top"
      tabIndex={0}
    >
      <NetworkScopeLabel sid={sid} isAdmin={isAdmin} network={network} />
      <NetworkSummary network={network} fields={fields} />
      <MiniChart
        sid={sid}
        metric={metric}
        values={values}
        lossValues={lossValues}
        nowSec={c}
        variant="list"
        interactive={isAdmin}
        scope={network.scope}
      />
    </div>
  );
}
function LossCell({ sid, isAdmin, network, fields, online }) {
  const l = useRef(null);
  const o = networkTooltip(network, {
    online,
  });
  const u = networkTone(network);
  const c = lastSampleAt(network);
  const network_lossPct = network.lossPct;
  useEffect(() => {
    if (l.current) {
      tooltip.setContent(l.current, o.structured);
    }
  });
  return (
    <div
      ref={l}
      className="ds-list-cell-end ds-list-loss cursor-default"
      data-col="loss"
      data-field="packet-loss"
      data-tooltip={o.plain}
      data-tooltip-placement="top"
      tabIndex={0}
    >
      {fields.latency ? null : (
        <NetworkScopeLabel sid={sid} isAdmin={isAdmin} network={network} />
      )}
      <span
        className="ds-list-num network-quality-severity-text"
        data-network-quality-severity={classifyPacketLoss(network_lossPct)}
      >
        {network_lossPct !== null
          ? `${formatPercent(network_lossPct)}%`
          : networkStatusText(network)}
      </span>
      <MiniChart
        sid={sid}
        metric="packet_loss"
        values={u?.loss ?? null}
        nowSec={c}
        variant="list"
        interactive={isAdmin}
        scope={network.scope}
      />
    </div>
  );
}
function NetworkCells({ sid, isAdmin, network, fields }) {
  if (!fields.latency && !fields.packetLoss) {
    return null;
  }
  const r = networkTone(network);
  const l = lastSampleAt(network);
  const { latencyMs, lossPct } = network;
  const c =
    latencyMs !== null
      ? `${Math.round(latencyMs)}ms`
      : network.unresponsive
        ? "无响应"
        : networkStatusText(network);
  const m =
    latencyMs === null && network.unresponsive
      ? "critical"
      : classifyLatency(latencyMs);
  const d =
    lossPct !== null
      ? `${formatPercent(lossPct)}%`
      : networkStatusText(network);
  const i = classifyPacketLoss(lossPct);
  return (
    <div
      className="ds-list-mobile-trend"
      data-cols={fields.latency && fields.packetLoss ? "2" : "1"}
    >
      {fields.latency ? (
        <div className="ds-list-mt-item">
          <div className="ds-list-mt-head">
            <span className="ds-list-mt-label">延迟</span>
            <span className="ds-list-mt-val" data-network-quality-severity={m}>
              {c}
            </span>
          </div>
          <MiniChart
            sid={sid}
            metric="latency"
            values={r?.latency ?? null}
            nowSec={l}
            variant="list"
            interactive={isAdmin}
            scope={network.scope}
          />
        </div>
      ) : null}
      {fields.packetLoss ? (
        <div className="ds-list-mt-item">
          <div className="ds-list-mt-head">
            <span className="ds-list-mt-label">丢包</span>
            <span className="ds-list-mt-val" data-network-quality-severity={i}>
              {d}
            </span>
          </div>
          <MiniChart
            sid={sid}
            metric="packet_loss"
            values={r?.loss ?? null}
            nowSec={l}
            variant="list"
            interactive={isAdmin}
            scope={network.scope}
          />
        </div>
      ) : null}
    </div>
  );
}
const ISP_CODES = ["telecom", "unicom", "mobile"];
const ISP_LABELS = {
  telecom: "电信",
  unicom: "联通",
  mobile: "移动",
};
const SCOPE_NAMES = {
  auto: "智能",
  global: "全站",
  override: "已锁定",
  fallback: "退回智能",
};
const EMPTY_HOURS = Array.from(
  {
    length: 24,
  },
  () => ({
    startAt: 0,
    endAt: 0,
    latencyMs: null,
    lossPct: null,
    state: "no-data",
    severity: "unknown",
  }),
);
function buildIspColumnLabels(list, network) {
  const a = {
    ...ISP_LABELS,
  };
  if (!network || list.length === 0) {
    return a;
  }
  for (const s of ISP_CODES) {
    const r = new Set();
    for (const l of list) {
      const o = network[l.sid]?.isps.find((c) => c.code === s);
      if (!o || (o.targetCount === 0 && (!o.source || o.source === "auto"))) {
        continue;
      }
      const u = o.isp.trim();
      if (u) {
        r.add(u);
      }
      if (r.size > 1) {
        break;
      }
    }
    if (r.size === 1) {
      a[s] = [...r][0];
    }
  }
  return a;
}
function ispSlotState(slot, fields) {
  if (!slot || slot.targetCount === 0) {
    return {
      none: true,
      latency: "—",
      loss: "—",
      latSev: "no-data",
      lossSev: "no-data",
      notable: false,
    };
  }
  const a = isUnresponsive(slot);
  const latency =
    slot.latencyMs !== null
      ? `${Math.round(slot.latencyMs)}ms`
      : a
        ? "无响应"
        : cellStateText(slot.state);
  const loss = slot.lossPct !== null ? `${formatPercent(slot.lossPct)}%` : "--";
  const lossSev = classifyPacketLoss(slot.lossPct);
  return {
    none: false,
    latency,
    loss,
    latSev: a ? "critical" : classifyLatency(slot.latencyMs),
    lossSev,
    notable: fields.packetLoss && isWarningLevel(lossSev),
  };
}
function IspCell({
  sid,
  code,
  headerLabel,
  isAdmin,
  slot,
  network,
  fields,
  variant,
  online,
}) {
  const m = useRef(null);
  const d = useBootstrap().preferences?.site?.["home.ispRoute"] !== false;
  const i = !network || network.isps.length === 0;
  const N = ispSlotState(slot, fields);
  const muted = !!(slot && isUnresponsive(slot));
  const route = d && !N.none && !i ? slot?.route : undefined;
  const g = slot?.source ?? "auto";
  const x = SCOPE_NAMES[g];
  const label = slot?.isp?.trim() || ISP_LABELS[code];
  const f = label === ISP_LABELS[code];
  const k = !N.none && !i && label !== headerLabel;
  const y = ispTooltip(network, code, {
    online,
  });
  const w = variant === "cell" ? " network-quality-severity-text" : "";
  const kind = fields.packetLoss
    ? fields.latency
      ? "both"
      : "loss"
    : "latency";
  const cell = useMemo(
    () => ({
      label,
      kind,
      targetNames: slot?.targetNames,
      trend: slot?.trend24h?.length ? slot.trend24h : EMPTY_HOURS,
    }),
    [label, kind, slot?.targetNames, slot?.trend24h],
  );
  useEffect(() => {
    if (m.current) {
      tooltip.setContent(m.current, y.structured);
    }
  });
  const S = isAdmin || g !== "auto";
  return (
    <div
      ref={m}
      className={`ds-list-isp-item${isAdmin ? " cursor-pointer" : " cursor-default"}`}
      data-carrier={code}
      data-none={N.none && !i ? "" : undefined}
      data-notable={N.notable ? "" : undefined}
      data-unresponsive={muted ? "" : undefined}
      data-diff-head={k ? "1" : undefined}
      data-tooltip={y.plain}
      data-tooltip-placement="top"
      onClick={
        isAdmin
          ? (R) => {
              if (
                !R.target.closest(".ds-list-isp-chart, .ds-list-isp-trigger")
              ) {
                R.stopPropagation();
                tooltip.close(R.currentTarget);
                openIspEditor(sid, R.currentTarget, code);
              }
            }
          : undefined
      }
    >
      <span className="ds-list-isp-label-group">
        <span
          className="ds-list-isp-name"
          data-custom={f ? undefined : "1"}
          data-diff-head={k ? "1" : undefined}
        >
          {f ? (
            <>
              {label[0]}
              <span className="ds-list-isp-name-rest">{label.slice(1)}</span>
            </>
          ) : (
            label
          )}
        </span>
        {S ? (
          <span className="ds-list-isp-src">
            {isAdmin ? (
              <button
                type="button"
                className="ds-list-isp-trigger"
                data-tone={g}
                aria-label={`切换${label}目标`}
                data-tooltip={`${label}（${x}）`}
                data-tooltip-placement="top"
                onClick={(R) => {
                  R.preventDefault();
                  R.stopPropagation();
                  tooltip.close(R.currentTarget);
                  openIspEditor(sid, R.currentTarget, code);
                }}
              >
                <Icon name="adjust" size="xs" />
              </button>
            ) : (
              <span
                className="ds-list-isp-dot"
                data-tone={g}
                data-tooltip={`${label} · ${x}`}
                data-tooltip-placement="top"
                aria-label={`${label} · ${x}`}
              />
            )}
          </span>
        ) : null}
      </span>
      <RouteBadge
        route={route}
        muted={muted}
        preferShort={!f}
        className="ds-list-isp-route"
      />
      {fields.latency ? (
        <span
          className={`ds-list-isp-lat${w}`}
          data-network-quality-severity={N.latSev}
        >
          {i ? "--" : N.latency}
        </span>
      ) : null}
      {fields.packetLoss ? (
        <span
          className={`ds-list-isp-loss${w}`}
          data-network-quality-severity={N.lossSev}
        >
          {i ? (
            "--"
          ) : N.notable ? (
            <>
              <span className="ds-list-isp-loss-word">丢</span>
              {N.loss}
            </>
          ) : (
            N.loss
          )}
        </span>
      ) : null}
      <NetworkCell cell={cell} variant="list" />
    </div>
  );
}
function IspCells({
  sid,
  isAdmin,
  network,
  fields,
  variant,
  online,
  columnLabels,
}) {
  const u = new Map((network?.isps ?? []).map((m) => [m.code, m]));
  const c = ISP_CODES.map((code) => (
    <IspCell
      sid={sid}
      code={code}
      headerLabel={columnLabels[code]}
      isAdmin={isAdmin}
      slot={u.get(code)}
      network={network}
      fields={fields}
      variant={variant}
      online={online}
      key={code}
    />
  ));
  if (variant === "cell") {
    return (
      <div className="ds-list-lat ds-list-isp cursor-default" data-col="lat">
        {c}
      </div>
    );
  }
  return <div className="ds-list-isp-line">{c}</div>;
}
const LazyListItem = memo(function ({ eager, ...rest }) {
  const { sid, node, isAdmin } = rest;
  const [o, { near, height }] = useNearViewport(eager);
  const m = expiryInfo(node);
  const m_online = m.online;
  const tags = isAdmin ? adminTags(sid, node.tags) : node.tags;
  return (
    <div
      ref={o}
      className={`ds-list-tr ds-list-row ${rest.surface}`}
      role="row"
      data-sid={sid}
      data-status={m_online ? "online" : "offline"}
      data-region={m.region}
      data-groups={m.groupIds.join(",")}
      data-has-tags={tags.length > 0 ? "" : undefined}
      data-shell={near ? undefined : ""}
      style={near || !height ? undefined : shellStyle(height)}
    >
      {near ? (
        <ListItem {...rest} m={m} tags={tags} />
      ) : (
        <span className="sr-only">{node.name}</span>
      )}
    </div>
  );
});
function ListItem({
  sid,
  node,
  isAdmin,
  network,
  fields,
  isp,
  ispColumnLabels,
  compact,
  m: m_1,
  tags,
}) {
  const d = useHomeState();
  const canOpen = nodeDetailOpen(useBootstrap());
  const i = trafficInfo(node.traffic);
  const N = protocolBadge(node.protocol);
  const network_1 = network ?? EMPTY_NETWORK;
  const m_1_online = m_1.online;
  const g = "—";
  const x = (I) => {
    if (m_1_online && I !== null) {
      return formatGrowthPercent(I);
    }
    return g;
  };
  const h = (I) => formatBytes(I);
  const f = platformOf(node);
  const k = node.cpu.model ?? "";
  const y = loadText(node);
  const w = sensorText(node);
  const T = thresholdLevel(
    m_1_online ? m_1.cpu : null,
    USAGE_THRESHOLDS.cpuMem,
  );
  const P = thresholdLevel(
    m_1_online ? m_1.mem : null,
    USAGE_THRESHOLDS.cpuMem,
  );
  const S = thresholdLevel(
    m_1_online ? m_1.diskPct : null,
    USAGE_THRESHOLDS.disk,
  );
  const R = i.failed || i.missing ? undefined : i.level;
  const O =
    !m_1_online || m_1.mem === null ? (
      g
    ) : d.primary === "used" && m_1.memUsed !== null ? (
      <PeriodValue v={splitBytesTrim(m_1.memUsed)} />
    ) : (
      formatGrowthPercent(m_1.mem)
    );
  const D =
    d.detail === "swap"
      ? m_1.hasSwap
        ? `SWAP ${h(m_1.swapUsed)} / ${h(m_1.swapTotal)}`
        : m_1.swapTotal === 0
          ? "未开启 Swap"
          : "SWAP: N/A"
      : `${h(m_1.memUsed)} / ${h(m_1.memTotal)}`;
  const L =
    i.failed &&
    (i.readState === "error" ||
      node.traffic.precision?.category === "data-error");
  const U = L
    ? "text-theme-error"
    : node.traffic.precision?.category === "time-zone-changed"
      ? "text-theme-warning"
      : "text-theme-secondary";
  const V = (I) => formatBytesCompact(I, i.unitBase);
  const M = i.missing
    ? g
    : i.failed
      ? i.stateLabel
      : `${V(i.used)} / ${i.unlimited ? "∞" : V(i.limit)}`;
  const H = i.missing || i.failed ? M : stripTotalPrefix(M);
  const _ = i.missing
    ? g
    : i.failed
      ? i.stateLabel
      : i.unlimited || !(i.limit > 0)
        ? stripTotalPrefix(V(i.used))
        : formatGrowthPercent((i.used / i.limit) * 100);
  const j =
    i.missing || i.failed
      ? ""
      : i.unlimited || !(i.limit > 0)
        ? "不限量"
        : `${V(i.used)} / ${V(i.limit)}`;
  const p = PERIOD_UNITS[i.periodLabel];
  const A = PERIOD_SHORT[i.periodLabel];
  return (
    <>
      <div className="ds-list-node" data-col="node">
        <span className="ds-list-dot" />
        <ListFlag code={m_1.region} />
        <ListOsIcon platform={f} variant="stack" />
        <div className="ds-list-name">
          <div className="ds-list-title">
            <a
              href={canOpen ? `/stats/${sid}/` : undefined}
              data-tooltip={node.name}
            >
              {node.name}
            </a>
            {N ? (
              <span className={`protocol-badge ${N.className}`}>{N.label}</span>
            ) : null}
          </div>
          <div className="ds-list-meta">
            <ListOsIcon platform={f} variant="inline" />
            {m_1_online ? (
              <>
                <span data-field="expire-time">
                  <span className="ds-list-meta-full">{"到期 "}</span>
                  {/^\d/.test(m_1.expireText) ? (
                    <span className="ds-list-meta-short">余</span>
                  ) : null}
                  <b
                    className={
                      m_1.expireLevel === "error"
                        ? "text-theme-error"
                        : m_1.expireLevel === "warning"
                          ? "text-theme-warning"
                          : undefined
                    }
                  >
                    {m_1.expireText}
                  </b>
                </span>
                <span data-field="uptime">
                  <span className="ds-list-meta-full">{"在线 "}</span>
                  <b>{m_1.uptimeText}</b>
                </span>
              </>
            ) : (
              <span
                title={
                  node.lastOnlineAt
                    ? formatDateTime(node.lastOnlineAt)
                    : undefined
                }
              >
                <b className="text-theme-error">离线</b>{" "}
                {offlineSince(node.lastOnlineAt)}
              </span>
            )}
          </div>
        </div>
      </div>
      <ListHeaderCell
        col="cpu"
        icon="cpu"
        label="CPU"
        value={x(m_1.cpu)}
        percent={m_1_online ? m_1.cpu : null}
        level={T}
        detail={m_1_online && m_1.cores > 0 ? `${m_1.cores}核` : ""}
        tip={
          k || y || w ? (
            <>
              {k ? (
                <div>
                  {"型号: "}
                  <span>{k}</span>
                </div>
              ) : null}
              {y ? (
                <div>
                  <span>{y}</span>
                </div>
              ) : null}
              {w ? (
                <div>
                  <span>{w}</span>
                </div>
              ) : null}
            </>
          ) : undefined
        }
      />
      <ListHeaderCell
        col="mem"
        icon="memory"
        label="内存"
        value={O}
        percent={m_1_online ? m_1.mem : null}
        level={P}
        detail={m_1_online ? D : ""}
        detailKind={d.detail === "swap" ? "swap" : undefined}
        onValueClick={d.togglePrimary}
        onDetailClick={d.toggleDetail}
        tip={
          m_1.memAvailable !== null || m_1.hasSwap ? (
            <>
              {m_1.memAvailable !== null ? (
                <div>
                  {"可用: "}
                  <span>{h(m_1.memAvailable)}</span>
                </div>
              ) : null}
              {m_1.hasSwap ? (
                <div>
                  {"Swap: "}
                  <span>{`${h(m_1.swapUsed)} / ${h(m_1.swapTotal)}`}</span>
                </div>
              ) : null}
            </>
          ) : undefined
        }
      />
      <ListHeaderCell
        col="disk"
        icon="disk"
        label="硬盘"
        mount={m_1_online ? NodeMetrics.shortDiskName(m_1.diskName) : undefined}
        value={x(m_1.diskPct)}
        percent={m_1_online ? m_1.diskPct : null}
        level={S}
        detail={m_1_online ? m_1.diskDetail : ""}
        detailKind={m_1.diskWholeText ? undefined : "total"}
        tip={m_1_online && m_1.diskDetail ? <DiskTooltip m={m_1} /> : undefined}
      />
      <div className="ds-list-pair" data-col="speed">
        <NetworkReading
          direction="down"
          value={
            m_1_online && m_1.netIn !== null ? splitSpeed(m_1.netIn) : null
          }
        />
        <NetworkReading
          direction="up"
          value={
            m_1_online && m_1.netOut !== null ? splitSpeed(m_1.netOut) : null
          }
        />
      </div>
      <div className="ds-list-pair ds-list-dim cursor-default" data-col="total">
        <NetworkReading
          direction="down"
          value={
            m_1.totalIn !== null ? splitBytes(m_1.totalIn, m_1.unitBase) : null
          }
          tip={UPTIME_TIP}
        />
        <NetworkReading
          direction="up"
          value={
            m_1.totalOut !== null
              ? splitBytes(m_1.totalOut, m_1.unitBase)
              : null
          }
          tip={UPTIME_TIP}
        />
      </div>
      {!compact && (fields.latency || fields.packetLoss) ? (
        isp ? (
          <IspCells
            sid={sid}
            isAdmin={isAdmin}
            network={network}
            fields={fields}
            variant="cell"
            online={m_1_online}
            columnLabels={ispColumnLabels}
          />
        ) : (
          <LatencyCell
            sid={sid}
            isAdmin={isAdmin}
            network={network_1}
            fields={fields}
            online={m_1_online}
          />
        )
      ) : null}
      {!compact && fields.packetLoss && !isp ? (
        <LossCell
          sid={sid}
          isAdmin={isAdmin}
          network={network_1}
          fields={fields}
          online={m_1_online}
        />
      ) : null}
      <div
        className="ds-list-traffic cursor-default"
        data-col="traffic"
        data-level={R}
        data-tooltip-follow={
          (i.usedIn !== null && i.usedOut !== null) ||
          (!i.failed && i.todayUsed !== null) ||
          (i.nextReset && i.nextReset !== "—" && i.nextReset !== "N/A") ||
          i.note
            ? "cursor"
            : undefined
        }
      >
        <div className="ds-list-res-head">
          <Icon name="traffic-quota" className="ds-list-micon" />
          <span className="ds-list-sub">
            <span className="ds-list-sub-full">{i.periodLabel}</span>
            {p ? <span className="ds-list-sub-short">{p}</span> : null}
            {A ? <span className="ds-list-sub-tiny">{A}</span> : null}
          </span>
          <span
            className={`ds-list-num ds-list-traffic-total${L ? " text-theme-error" : ""}`}
          >
            <span className="ds-list-traffic-full">{M}</span>
            <span className="ds-list-traffic-short">{H}</span>
          </span>
          <span
            className={`ds-list-num ds-list-traffic-share${L ? " text-theme-error" : ""}`}
          >
            {_}
          </span>
        </div>
        <span className="ds-list-track">
          <i
            data-level={R}
            style={fillStyle(
              i.failed || i.missing || i.unlimited ? 0 : i.barPercent,
            )}
          />
        </span>
        <ListDetail text={j} className="ds-list-traffic-detail" />
        {(i.usedIn !== null && i.usedOut !== null) ||
        (!i.failed && i.todayUsed !== null) ||
        (i.nextReset && i.nextReset !== "—" && i.nextReset !== "N/A") ||
        i.note ? (
          <NodeTooltip>
            {i.usedIn !== null && i.usedOut !== null ? (
              <div>
                {"上行 / 下行: "}
                <span>
                  {V(i.usedOut)}
                  {" / "}
                  {V(i.usedIn)}
                </span>
              </div>
            ) : null}
            {!i.failed && i.todayUsed !== null ? (
              <div>
                {"今日: "}
                <span>{V(i.todayUsed)}</span>
              </div>
            ) : null}
            {i.nextReset && i.nextReset !== "—" && i.nextReset !== "N/A" ? (
              <div>
                {"下次重置: "}
                <span>{i.nextReset}</span>
              </div>
            ) : null}
            {i.note ? (
              <div className={`${U} whitespace-normal max-w-xs`}>{i.note}</div>
            ) : null}
          </NodeTooltip>
        ) : null}
      </div>
      {isAdmin ? (
        <div className="ds-list-act" data-col="act">
          <MerchantLink sid={sid} className="ds-list-action" iconClass="" />
          <button
            type="button"
            className="ds-list-action"
            data-tooltip="管理"
            aria-label={`管理 ${node.name}`}
            aria-expanded="false"
            onClick={(I) => openTargetMenu(sid, I.currentTarget)}
          >
            <Icon name="more" />
          </button>
        </div>
      ) : null}
      {compact && !i.missing && !i.failed ? (
        <span className="ds-list-mtraffic">{H}</span>
      ) : null}
      {compact && (fields.latency || fields.packetLoss) ? (
        isp ? (
          <IspCells
            sid={sid}
            isAdmin={isAdmin}
            network={network}
            fields={fields}
            variant="line"
            online={m_1_online}
            columnLabels={ispColumnLabels}
          />
        ) : (
          <NetworkCells
            sid={sid}
            isAdmin={isAdmin}
            network={network_1}
            fields={fields}
          />
        )
      ) : null}
      <TagRow sid={sid} tags={tags} isAdmin={isAdmin} variant="list" />
    </>
  );
}
function ListHeader({ fields, block, isp, ispColumnLabels }) {
  const { sort } = useSortState();
  return (
    <div
      className={`ds-list-tr ds-list-head${block ? " glass-card" : ""}`}
      role="row"
    >
      {LIST_COLUMNS.map(
        ({ col, label, sortLabel, icon, sort: sort_1, end }) => {
          const i = col === "lat" && !fields.latency ? "丢包" : label;
          const N =
            col === "lat"
              ? fields.latency || fields.packetLoss
                ? undefined
                : "latency"
              : col === "loss"
                ? "packet-loss"
                : undefined;
          const b = sort_1 && sort.type === sort_1;
          if (isp && col === "lat" && (fields.latency || fields.packetLoss)) {
            return (
              <div
                className="ds-list-th ds-list-cell-end ds-list-isp-head"
                data-col={col}
                role="columnheader"
                key={col}
              >
                {ISP_CODES.map((g) => (
                  <span
                    className="ds-list-isp-head-col"
                    data-tooltip={
                      ispColumnLabels[g] !== ISP_LABELS[g]
                        ? ispColumnLabels[g]
                        : undefined
                    }
                    key={g}
                  >
                    {ispColumnLabels[g]}
                  </span>
                ))}
                <span className="ds-list-isp-head-short">三网</span>
              </div>
            );
          }
          const v = (
            <>
              {icon ? <Icon name={icon} /> : null}
              {i}
              {b ? (
                <span aria-hidden="true">
                  {sort.direction === "asc" ? "↑" : "↓"}
                </span>
              ) : null}
            </>
          );
          return (
            <div
              className={`ds-list-th${end ? " ds-list-cell-end" : ""}`}
              data-col={col}
              data-field={N}
              data-merged-only={
                col === "lat" && !fields.latency ? "" : undefined
              }
              role="columnheader"
              aria-sort={
                b
                  ? sort.direction === "asc"
                    ? "ascending"
                    : "descending"
                  : undefined
              }
              key={col}
            >
              {sort_1 ? (
                <button
                  type="button"
                  className={b ? "is-active" : undefined}
                  onClick={() => sortStore.select(sort_1)}
                  data-tooltip={`按${sortLabel ?? label}排序`}
                >
                  {v}
                </button>
              ) : (
                <span>{v}</span>
              )}
            </div>
          );
        },
      )}
    </div>
  );
}
const WIDE_LIST_MIN = 896;
function NodeList({ list, network, networkMode, isAdmin, empty }) {
  const isp = networkMode === "isp";
  const { home } = useBootstrap();
  const [u] = useState(() => eagerCount(Number.MAX_SAFE_INTEGER, 46, 0));
  const [compact, m] = useState(
    () =>
      typeof window !== "undefined" &&
      window.innerWidth > 0 &&
      window.innerWidth <= WIDE_LIST_MIN + 32,
  );
  const { latency, packetLoss } = home.fields;
  const fields = useMemo(
    () => ({
      latency,
      packetLoss,
    }),
    [latency, packetLoss],
  );
  const block = home.listStyle === "split";
  const v = useRef(null);
  const g = useCallback((f) => {
    v.current = f;
    const k = measureRow(f);
    if (!f) {
      return k;
    }
    let y = 0;
    const w = () => {
      y = 0;
      const f_clientWidth = f.clientWidth;
      if (f_clientWidth > 0) {
        m(f_clientWidth <= WIDE_LIST_MIN);
      }
    };
    w();
    const T =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            if (!y) {
              y = requestAnimationFrame(w);
            }
          })
        : null;
    T?.observe(f);
    return () => {
      if (y) {
        cancelAnimationFrame(y);
      }
      T?.disconnect();
      k?.();
    };
  }, []);
  const x = useMemo(() => list.map((f) => f.sid), [list]);
  const ispColumnLabels = useMemo(() => {
    if (isp) {
      return buildIspColumnLabels(list, network);
    }
    return ISP_LABELS;
  }, [isp, list, network]);
  useReorderAnimation(v, x);
  return (
    <div
      id="list-grid-container"
      ref={g}
      className={`ds-list${block ? "" : " glass-card"}`}
      role="table"
      aria-label="节点列表"
      data-list-style={home.listStyle}
      data-admin={isAdmin ? "1" : "0"}
      data-net={isp ? "isp" : undefined}
    >
      <ListHeader
        fields={fields}
        block={block}
        isp={isp}
        ispColumnLabels={ispColumnLabels}
      />
      {empty}
      {list.map((f, k) => (
        <LazyListItem
          sid={f.sid}
          surface={block ? "glass-card" : k % 2 === 0 ? "surface-tile" : ""}
          node={f}
          isAdmin={isAdmin}
          network={network?.[f.sid]}
          fields={fields}
          isp={isp}
          ispColumnLabels={ispColumnLabels}
          compact={compact}
          eager={k < u}
          key={f.sid}
        />
      ))}
    </div>
  );
}
let homeView = null;
const viewListeners = new Set();
const initialView = readHomeView;
let viewScrollY = null;
const viewStore = {
  set(e) {
    if (e !== homeView) {
      homeView = e;
      viewScrollY = typeof window === "undefined" ? null : window.scrollY;
      try {
        localStorage.setItem(HOME_VIEW_KEY, e);
      } catch {}
      viewListeners.forEach((n) => n());
    }
  },
};
function useHomeView(e) {
  if (homeView === null) {
    homeView = initialView(e);
  }
  return useSyncExternalStore(
    (n) => {
      viewListeners.add(n);
      return () => viewListeners.delete(n);
    },
    () => homeView,
  );
}
function useRestoreScroll(view) {
  useLayoutEffect(() => {
    if (viewScrollY === null) {
      return;
    }
    const n = viewScrollY;
    viewScrollY = null;
    if (Math.round(window.scrollY) !== Math.round(n)) {
      window.scrollTo(0, n);
    }
  }, [view]);
}
function useMetricPill(metricPill) {
  useEffect(() => {
    document.body.dataset.metricPill = metricPill;
  }, [metricPill]);
}
const BASELINE_KEY = "progress_baseline_net";
function readBaseline() {
  try {
    const e = localStorage.getItem(BASELINE_KEY);
    if (e) {
      return JSON.parse(e)?.value;
    }
    return null;
  } catch {}
}
function useSpeedScale(e, n) {
  const a = useRef(null);
  a.current ??= speedScale(readBaseline());
  const ts_1 = Date.now();
  const r = a.current.update(e, n, ts_1);
  try {
    localStorage.setItem(
      BASELINE_KEY,
      JSON.stringify({
        value: r,
        ts: ts_1,
      }),
    );
  } catch {}
  return r;
}
function overviewTotals(overview) {
  return {
    nodes: overview.total,
    online: overview.online,
    offline: overview.offline,
    download: overview.speed.in ?? 0,
    upload: overview.speed.out ?? 0,
    downloadTotal: overview.traffic.in ?? 0,
    uploadTotal: overview.traffic.out ?? 0,
    expired: overview.expiryCounts.expired,
    expiring3: overview.expiryCounts.within3d,
    expiring7: overview.expiryCounts.within7d,
    expiring30: overview.expiryCounts.within30d,
  };
}
const TILE_CLASS =
  "surface-tile overflow-hidden transition-all duration-200 p-3";
function TrafficTile({ totals, state }) {
  const [a, s] = useState(false);
  const r = useRef(null);
  useEffect(() => {
    if (!a) {
      return;
    }
    const m = (i) => {
      if (!r.current?.contains(i.target)) {
        s(false);
      }
    };
    const d = (i) => {
      if (i.key === "Escape") {
        i.preventDefault();
        s(false);
      }
    };
    document.addEventListener("click", m);
    document.addEventListener("keydown", d);
    return () => {
      document.removeEventListener("click", m);
      document.removeEventListener("keydown", d);
    };
  }, [a]);
  const l = {
    expired: totals.expired,
    3: totals.expiring3,
    7: totals.expiring7,
    30: totals.expiring30,
  };
  const o = state.expiry ? l[state.expiry] : totals.expiring30;
  const u =
    totals.expiring30 === 0
      ? "empty"
      : totals.expiring3 > 0
        ? "warning"
        : "normal";
  return (
    <div className="relative" ref={r}>
      <button
        id="expiry-summary-btn"
        className="dashboard-node-expiry-trigger flex items-center gap-1.5 px-2 py-1 rounded-lg cursor-pointer"
        title="查看到期详情"
        aria-expanded={a}
        aria-controls="expiry-details-panel"
        onClick={(m) => {
          m.stopPropagation();
          s((d) => !d);
        }}
      >
        <Icon
          name="expiry"
          size="xs"
          className="dashboard-node-expiry-trigger__icon"
        />
        <span className="text-xs font-medium dashboard-node-expiry-trigger__label">
          到期
        </span>
        <span
          id="expiry-total-badge"
          data-level={u}
          className="dashboard-node-expiry-badge inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 text-11 font-medium rounded-full"
        >
          {o}
        </span>
        <Icon
          name="expand"
          size="xs"
          className={`transition-transform duration-200 dashboard-node-expiry-trigger__chevron${a ? " rotate-180" : ""}`}
        />
      </button>
      <div
        id="expiry-details-panel"
        className={`dashboard-node-expiry-panel dashboard-floating-panel${a ? "" : " hidden"}`}
      >
        {[
          {
            days: "expired",
            tone: "danger",
          },
          {
            days: "3",
            tone: "danger",
          },
          {
            days: "7",
            tone: "warn",
          },
          {
            days: "30",
            tone: "caution",
          },
        ].map(({ days, tone }) => (
          <button
            type="button"
            className="dashboard-dropdown-option dashboard-node-expiry-item"
            data-expiry-tone={tone}
            data-days={days}
            data-count={String(l[days])}
            data-availability={l[days] === 0 ? "empty" : "ready"}
            aria-pressed={state.expiry === days ? "true" : "false"}
            disabled={l[days] === 0}
            title={
              days === "expired"
                ? "筛选已过期节点"
                : `筛选 ${days} 天内到期节点`
            }
            onClick={(i) => {
              i.stopPropagation();
              filterActions.toggleExpiry(days);
            }}
            key={days}
          >
            <Icon name="clock" className="dashboard-node-expiry-item__icon" />
            <span className="dashboard-option-label">
              {days === "expired" ? "已过期" : `${days} 天内`}
            </span>
            <span
              className="dashboard-node-expiry-item__count"
              id={`expiring-nodes-${days}`}
            >
              {l[days]}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
function StatusTile({ status, tone, value, icon, label, title, active }) {
  return (
    <button
      type="button"
      aria-pressed={active ? "true" : "false"}
      className={`${TILE_CLASS} status-filter dashboard-node-status-card${active ? " active" : ""}`}
      data-status={status}
      data-status-tone={tone}
      title={title}
      onClick={(u) => {
        u.stopPropagation();
        filterActions.toggleStatus(status);
      }}
    >
      <div className="dashboard-metric-stack dashboard-metric-stack--node">
        <div className="text-2xl font-semibold dashboard-node-status-value">
          {value}
        </div>
        <div className="text-xs flex items-center justify-center gap-1 dashboard-node-status-meta">
          <Icon name={icon} size="sm" className="dashboard-node-status-icon" />
          <span>{label}</span>
        </div>
      </div>
    </button>
  );
}
function SpeedBar({ id, colorClass, bps, baseline, direction }) {
  const l = useRef(null);
  const [o, u] = useState(true);
  useEffect(() => {
    const l_current = l.current;
    if (!l_current) {
      return;
    }
    const i = new ResizeObserver(() => u(l_current.offsetWidth >= 360));
    i.observe(l_current);
    return () => i.disconnect();
  }, []);
  const c = Math.max(0, Math.min(1, bps / baseline));
  const m = o ? [0, 50, 100] : [25, 50, 75];
  return (
    <div className="progress-inline-wrapper flex items-center">
      <div
        ref={l}
        className="h-1.5 rounded-full overflow-hidden relative progress-bar-bg progress-track-no-glass flex-1"
        id={`${id}-progress-container`}
        data-speedscale-initialized="true"
      >
        <div
          className={`h-full rounded-full ${colorClass} progress-transform`}
          id={`${id}-speed-progress`}
          style={{
            transform: `scaleX(${c})`,
          }}
        />
        <div className="scale-overlay" aria-hidden="true">
          {m.map((d) => (
            <div
              className="scale-label"
              aria-hidden="true"
              data-minor={o ? undefined : ""}
              title={o ? `${d}%` : undefined}
              style={{
                left: `${d}%`,
              }}
              key={d}
            />
          ))}
        </div>
      </div>
      <span
        className={`gear-badge gear-badge--right gear-badge--${direction}`}
        aria-hidden="true"
        title={tierHint(baseline)}
      >
        {speedTierLabel(baseline)}
      </span>
    </div>
  );
}
function SpeedText({ id, bps }) {
  const a = splitSpeed(bps);
  return (
    <div className="dashboard-speed-reading inline-flex items-baseline" id={id}>
      <span
        id={`${id}-value`}
        className="dashboard-speed-value font-semibold metric-number tabular-nums"
      >
        {a.value}
      </span>
      <span id={`${id}-unit`} className="text-xs opacity-70 ml-1 text-left">
        {a.unit}
      </span>
    </div>
  );
}
function TrafficPanel({ totals, footer }) {
  const a = useFilters();
  return (
    <div className="dashboard-card glass-card dashboard-node-section">
      <div className="dashboard-overview-body">
        <div className="flex items-center justify-between dashboard-overview-heading">
          <div className="flex items-center gap-2">
            <Icon name="dashboard" className="dashboard-node-section-icon" />
            <h2 className="text-lg font-medium text-theme-main">节点情况</h2>
            <button
              id="clear-all-filters"
              className={`${hasActiveFilters(a) ? "" : "hidden "}ml-2 px-2 py-1 text-xs rounded-lg transition-colors flex items-center gap-1 dashboard-node-clear-btn`}
              title="清除所有筛选"
              onClick={(s) => {
                s.stopPropagation();
                filterActions.reset();
              }}
            >
              <Icon name="close" size="xs" />
              <span>清除筛选</span>
            </button>
          </div>
          <TrafficTile totals={totals} state={a} />
        </div>
        <div className="dashboard-node-grid grid grid-cols-3 gap-3">
          <StatusTile
            status="ALL"
            tone="all"
            value={totals.nodes}
            icon="server"
            label="总节点"
            title="点击查看所有节点"
            active={false}
          />
          <StatusTile
            status="ONLINE"
            tone="online"
            value={totals.online}
            icon="online"
            label="在线节点"
            title="仅显示在线节点"
            active={a.status === "ONLINE"}
          />
          <StatusTile
            status="OFFLINE"
            tone="offline"
            value={totals.offline}
            icon="offline"
            label="离线节点"
            title="仅显示离线节点"
            active={a.status === "OFFLINE"}
          />
        </div>
        {footer}
      </div>
    </div>
  );
}
function SpeedReading({ dir, bps, baseline }) {
  const s = dir === "down";
  return (
    <div className={`${TILE_CLASS} dashboard-network-card`}>
      <div className="dashboard-metric-stack">
        <div className="dashboard-speed-row">
          <Icon
            name={s ? "download" : "upload"}
            size="lg"
            className={`inline-flex items-center justify-center dashboard-network-icon--${s ? "download" : "upload"}`}
          />
          <SpeedText
            id={s ? "current-download-speed" : "current-upload-speed"}
            bps={bps}
          />
        </div>
        <SpeedBar
          id={s ? "download" : "upload"}
          colorClass={s ? "bg-theme-success" : "bg-theme-accent"}
          bps={bps * 8}
          baseline={baseline}
          direction={dir}
        />
      </div>
    </div>
  );
}
function SpeedPanel({ totals, footer }) {
  const baseline = useSpeedScale(totals.download * 8, totals.upload * 8);
  const s = splitBytesAdaptive(totals.downloadTotal);
  const r = splitBytesAdaptive(totals.uploadTotal);
  return (
    <div className="dashboard-card glass-card dashboard-network-section">
      <div className="dashboard-overview-body">
        <div className="flex items-center justify-between dashboard-overview-heading">
          <div className="flex items-center gap-2">
            <Icon name="network-speed" className="dashboard-section-icon" />
            <h2 className="text-lg font-medium text-theme-main">网络情况</h2>
          </div>
          <div className="dashboard-network-totals flex items-center gap-2">
            <span className="total-badge" data-dir="down">
              <Icon name="download" size="xs" />{" "}
              <span id="total-badge-download-text">{`${s.value} ${s.unit}`}</span>
            </span>
            <span className="total-badge" data-dir="up">
              <Icon name="upload" size="xs" />{" "}
              <span id="total-badge-upload-text">{`${r.value} ${r.unit}`}</span>
            </span>
          </div>
        </div>
        <div className="network-stats-inner">
          <div className="grid grid-cols-2 gap-4">
            <SpeedReading
              dir="down"
              bps={totals.download}
              baseline={baseline}
            />
            <SpeedReading dir="up" bps={totals.upload} baseline={baseline} />
          </div>
        </div>
        {footer}
      </div>
    </div>
  );
}
const TWEEN_MS = 2000;
const POLL_MS = 5000;
const FADE_MS = 500;
function overviewFrom(data) {
  if (data) {
    return {
      stats: {
        remain: data.remaining ?? 0,
        created: data.created ?? 0,
        ratePerSecond: data.ratePerSecond ?? 0,
        monthlyCost: data.monthlyCost30d ?? 0,
        expired: data.renewal.expired,
        expiringSoon: data.renewal.dueSoon,
        billingNodes: data.billingNodeCount,
      },
      at: data.calculatedAt === null ? Date.now() : data.calculatedAt * 1000,
    };
  }
  return null;
}
function AssetOverview() {
  const { home, viewer } = useBootstrap();
  const home_assetPreview = home.assetPreview;
  const [s, r] = useState(home_assetPreview.valueDisplayMode);
  const [saving, setSaving] = useState(false);
  const data = useStore(homeSdk().assetPreview).data;
  const o = useMemo(() => overviewFrom(data), [data]);
  const u = o?.stats ?? null;
  const c = useRef(null);
  const m = useRef(null);
  const d = new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: home_assetPreview.decimalPlaces,
    maximumFractionDigits: home_assetPreview.decimalPlaces,
  });
  const i = useRef(null);
  useEffect(() => {
    if (!o || data.remaining === null) {
      return;
    }
    const { stats, at } = o;
    const k = new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: "CNY",
      minimumFractionDigits: home_assetPreview.decimalPlaces,
      maximumFractionDigits: home_assetPreview.decimalPlaces,
    });
    const y = () => projectCounter(stats, at, Date.now());
    const w = (S) => {
      i.current = S;
      // 逐帧调用：显示的位数没变就不碰页面，不然每秒重排 60 次
      for (const [el, val] of [
        [c.current, S.remain],
        [m.current, S.created],
      ]) {
        const text = k.format(val);
        if (el && el.textContent !== text) {
          el.textContent = text;
        }
      }
    };
    let T = 0;
    let P;
    if (home_assetPreview.enableAnimation) {
      const S = i.current === null;
      const R = Date.now();
      const O = () => {
        const D = y();
        if (S) {
          const L = Math.min((Date.now() - R) / TWEEN_MS, 1);
          const U = 1 - (1 - L) ** 3;
          w({
            remain: D.remain * U,
            created: D.created * U,
          });
        } else {
          w(D);
        }
        T = requestAnimationFrame(O);
      };
      O();
    } else {
      w(y());
      const S = () => {
        const R = i.current ?? y();
        const O = y();
        const D = Date.now();
        const L = () => {
          const U = Math.min((Date.now() - D) / FADE_MS, 1);
          const V = U < 0.5 ? 2 * U * U : 1 - (-2 * U + 2) ** 2 / 2;
          w({
            remain: R.remain + (O.remain - R.remain) * V,
            created: R.created + (O.created - R.created) * V,
          });
          if (U < 1) {
            T = requestAnimationFrame(L);
          }
        };
        L();
        P = setTimeout(S, POLL_MS);
      };
      P = setTimeout(S, POLL_MS);
    }
    return () => {
      cancelAnimationFrame(T);
      clearTimeout(P);
    };
  }, [o, home_assetPreview.enableAnimation, home_assetPreview.decimalPlaces]);
  const N = () => {
    const valueDisplayMode = s === "remaining" ? "created" : "remaining";
    r(valueDisplayMode);
    if (viewer.admin) {
      setSaving(true);
      fetchJSON("/admin/personalization", {
        method: "POST",
        body: JSON.stringify({
          personalization: {
            assetPreview: {
              valueDisplayMode,
            },
          },
        }),
      })
        .then((o) => {
          if (o?.code !== 1) {
            throw Object.assign(new Error(o?.msg || o?.message || ""), {
              kind: "failed",
            });
          }
        })
        .catch((error) => {
          r(s); // 没存上就退回原来的显示
          const m = describeRequestError(error, "保存资产显示方式");
          if (m.message) {
            toast(m.message, m.kind === "unknown" ? "warning" : "error");
          }
        })
        .finally(() => setSaving(false));
    }
  };
  const hidden = s === "created";
  const v = u && data.remaining !== null ? d.format(0) : "—";
  const g = u ? u.expired + u.expiringSoon : 0;
  const x = data?.purchasePremium;
  return (
    <div
      id="global-asset-preview-banner"
      className="ov-foot ov-assets"
      data-value-mode={s}
      data-decimal-places={home_assetPreview.decimalPlaces}
      data-enable-animation={String(home_assetPreview.enableAnimation)}
    >
      <span className="ov-amount">
        <Icon name="asset-value" className="ov-foot-icon" />
        <span>{hidden ? "已创造价值" : "剩余价值"}</span>
        <b
          id="global-remain-value"
          ref={c}
          className="text-theme-accent"
          hidden={hidden}
        >
          {v}
        </b>
        <b
          id="global-created-value"
          ref={m}
          className="text-theme-success"
          hidden={!hidden}
        >
          {v}
        </b>
      </span>
      <span className="ov-amount">
        {"月均 "}
        <b id="global-monthly-cost">
          {u && data.monthlyCost30d !== null ? d.format(u.monthlyCost) : "—"}
        </b>
      </span>
      {x ? (
        <span className="ov-amount" id="global-purchase-premium">
          {"总溢价 "}
          <b>{x.totalCny === null ? "—" : d.format(x.totalCny)}</b>
          {x.missing ? (
            <span className="ov-foot-warn">
              {x.missing}
              {" 台缺汇率"}
            </span>
          ) : null}
        </span>
      ) : null}
      {g > 0 ? (
        <button
          id="global-expiring-soon"
          type="button"
          className="ov-foot-warn ov-foot-link"
          title={
            u
              ? `已过期 ${u.expired} 台 · 3 天内到期 ${u.expiringSoon} 台；点击按到期时间排序`
              : undefined
          }
          onClick={() => sortStore.show("expiration")}
        >
          <b>{g}</b>
          {" 台待续费"}
        </button>
      ) : null}
      <button
        id="value-display-toggle"
        type="button"
        className="ov-foot-chip"
        title={`切换显示${hidden ? "剩余价值" : "已创造价值"}（计费节点 ${u ? u.billingNodes : 0} 台）`}
        disabled={saving}
        aria-busy={saving || undefined}
        onClick={N}
      >
        {hidden ? "已创造" : "剩余"}
      </button>
    </div>
  );
}
let geoFocus = null;
const geoFocusListeners = new Set();
const geoFocusStore = {
  get: () => geoFocus,
  set(e) {
    if (e !== geoFocus) {
      geoFocus = e;
      for (const n of geoFocusListeners) {
        n();
      }
    }
  },
  subscribe(e) {
    geoFocusListeners.add(e);
    return () => geoFocusListeners.delete(e);
  },
};
function useGeoFocus() {
  return useSyncExternalStore(geoFocusStore.subscribe, geoFocusStore.get);
}
function regionHealth(e) {
  const health = onlineState(e);
  return {
    text: health === "ok" ? String(e.total) : `${e.online}/${e.total}`,
    health,
  };
}
function fitChips(e, n, a, s, r) {
  if (e.length === 0) {
    return [];
  }
  if (e.reduce((acc, item) => acc + item, 0) + (e.length - 1) * a <= n) {
    return e.map(() => true);
  }
  const o = new Array(e.length).fill(false);
  let u = s + a;
  let c = true;
  for (let d = 0; d < e.length; d++) {
    const i = c ? e[d] : a + e[d];
    if (u + i <= n) {
      o[d] = true;
      u += i;
      c = false;
    } else {
      break;
    }
  }
  const m = (d) => {
    let i = 0;
    let N = 0;
    for (let b = 0; b < e.length; b++) {
      if (d[b]) {
        N += e[b];
        i++;
      }
    }
    if (i === 0) {
      return s;
    }
    return N + i * a + s;
  };
  if (r >= 0 && r < e.length && !o[r]) {
    for (o[r] = true; m(o) > n;) {
      let d = -1;
      for (let i = e.length - 1; i >= 0; i--) {
        if (o[i] && i !== r) {
          d = i;
          break;
        }
      }
      if (d === -1) {
        break;
      }
      o[d] = false;
    }
  }
  return o;
}
function useMoreMarker(e, n) {
  useLayoutEffect(() => {
    const e_current = e.current;
    if (!e_current) {
      return;
    }
    if (!n) {
      return void delete e_current.dataset.more;
    }
    const s = () => {
      e_current.dataset.more = String(
        e_current.scrollLeft + e_current.clientWidth <
          e_current.scrollWidth - 1,
      );
    };
    s();
    e_current.addEventListener("scroll", s, {
      passive: true,
    });
    const r = new ResizeObserver(s);
    r.observe(e_current);
    return () => {
      e_current.removeEventListener("scroll", s);
      r.disconnect();
    };
  });
}
function RegionFlag({ code }) {
  if (code === "LO") {
    return (
      <span className="region-tag-flag region-tag-icon">
        <Icon name="home" />
      </span>
    );
  }
  if (code === "OT") {
    return (
      <span className="region-tag-flag region-tag-icon">
        <Icon name="world" />
      </span>
    );
  }
  const n = /^[A-Z]{2}$/.test(code) ? flagUrl(code) : null;
  if (n) {
    return (
      <img
        src={n}
        alt={code}
        className="region-tag-flag flag-img"
        loading="eager"
        decoding="async"
      />
    );
  }
  return (
    <span className="region-tag-flag region-tag-icon">
      <Icon name="help" />
    </span>
  );
}
function RegionFilter({ regions }) {
  const n = useFilters();
  const a = useGeoFocus();
  const s = useRef(null);
  const r = useRef(null);
  const l = useRef(80);
  const [o] = useState(nearRefs);
  const u = useRef(regions);
  u.current = regions;
  const [c, m] = useState(false);
  const [d, i] = useState(true);
  const [N, b] = useState(() => regions.map(() => true));
  useMoreMarker(s, !d);
  const v = regions.map((f) => `${f.code}:${regionHealth(f).text}`).join("|");
  useEffect(() => {
    if (!n.region) {
      return;
    }
    const f = (k) => {
      // 有的图标点了就换样子，被点的线条这时已经不在页面上，所以按点下去那一刻的层级找
      const inside = k
        .composedPath()
        .some((el) =>
          el.matches?.(
            "[data-region], .ov-map, #dashboard-toolbar, #dashboard-dropdown-host",
          ),
        );
      if (!inside) {
        filterActions.toggleRegion(n.region);
      }
    };
    document.addEventListener("click", f);
    return () => document.removeEventListener("click", f);
  }, [n.region]);
  useLayoutEffect(() => {
    const s_current = s.current;
    if (!s_current) {
      return;
    }
    const k = () => {
      const u_current = u.current;
      const T = getComputedStyle(s_current).flexWrap === "wrap";
      i((_) => {
        if (_ !== T) {
          return T;
        }
        return _;
      });
      if (!T) {
        b((_) => {
          if (_.some((j) => !j)) {
            return u_current.map(() => true);
          }
          return _;
        });
        return;
      }
      if (c) {
        b((_) => {
          if (_.some((j) => !j)) {
            return u_current.map(() => true);
          }
          return _;
        });
        return;
      }
      const P = Array.from(
        s_current.querySelectorAll(".region-tag:not(.region-tag-more)"),
      );
      if (P.length !== u_current.length) {
        return;
      }
      const S = P.map((_) => _.offsetWidth);
      const R = getComputedStyle(s_current);
      const O =
        parseFloat(R.paddingLeft || "0") + parseFloat(R.paddingRight || "0");
      const D = s_current.clientWidth - O;
      const L = parseFloat(R.columnGap || R.gap || "6") || 6;
      const r_current = r.current;
      if (r_current && r_current.offsetWidth > 0) {
        l.current = r_current.offsetWidth;
      }
      const V = l.current || 80;
      const M = n.region ? u_current.findIndex((_) => _.code === n.region) : -1;
      const H = fitChips(S, D, L, V, M);
      b((_) => {
        if (_.length === H.length && _.every((j, p) => j === H[p])) {
          return _;
        }
        return H;
      });
    };
    k();
    const y = new ResizeObserver(() => {
      k();
    });
    y.observe(s_current);
    if (r.current) {
      y.observe(r.current);
    }
    return () => y.disconnect();
  }, [v, c, n.region, N]);
  let g = 0;
  let x = 0;
  if (!c && d) {
    for (let f = 0; f < regions.length; f++) {
      if (!N[f]) {
        g++;
        const k = regions[f];
        if (k && onlineState(k) !== "ok") {
          x++;
        }
      }
    }
  }
  const h = d && (g > 0 || c);
  return (
    <div ref={s} className="region-stats-grid" id="region-stats">
      {regions.length === 0 ? (
        <div className="region-stats-empty">
          <Icon name="map-pin-question" />
          <span>暂无可展示的地区数据</span>
        </div>
      ) : (
        <>
          {regions.map((f, k) => {
            const { text, health } = regionHealth(f);
            const T = d && !c && !N[k];
            return (
              <a
                ref={o(f.code)}
                className={`region-tag${n.region === f.code ? " active" : ""}${a === f.code ? " is-hover" : ""}${T ? " is-folded" : ""}`}
                data-region={f.code}
                data-health={health}
                data-tooltip={`${regionName(f.code)}：${f.online}/${f.total} 在线，点击筛选`}
                onPointerEnter={(P) =>
                  P.pointerType !== "touch" && geoFocusStore.set(f.code)
                }
                onPointerLeave={() => geoFocusStore.set(null)}
                onClick={(P) => {
                  P.stopPropagation();
                  filterActions.toggleRegion(f.code);
                }}
                key={f.code}
              >
                <RegionFlag code={f.code} />
                <span className="region-tag-code">
                  {regionShortName(f.code)}
                </span>
                <span className="region-tag-count">{text}</span>
              </a>
            );
          })}
          {h && (
            <button
              ref={r}
              type="button"
              className="region-tag region-tag-more"
              onClick={(f) => {
                f.stopPropagation();
                m((k) => !k);
              }}
            >
              {c ? (
                "收起"
              ) : (
                <>
                  {`+${g} 个地区`}
                  {x > 0 ? (
                    <span className="region-tag-more-extra">
                      {"· "}
                      <span className="region-tag-more-warn">{x}</span>
                      {" 异常"}
                    </span>
                  ) : null}
                </>
              )}
            </button>
          )}
        </>
      )}
    </div>
  );
}
let worldOutlinePromise = null;
function loadWorldOutline() {
  worldOutlinePromise ??= fetch(WORLD_OUTLINE_URL)
    .then((e) => {
      if (!e.ok) {
        throw new Error(`世界轮廓下载失败：${e.status}`);
      }
      return e.json();
    })
    .catch((e) => {
      worldOutlinePromise = null;
      throw e;
    });
  return worldOutlinePromise;
}
let loadedGeoMap = null;
let geoMapPromise = null;
function loadGeoMap() {
  geoMapPromise ??= Promise.all([
    import("./GeoMap"),
    loadWorldOutline().catch(() => null),
  ]).then(([e]) => (loadedGeoMap = e.default));
  return geoMapPromise;
}
const LazyGeoMap = lazy(() =>
  loadGeoMap().then((e) => ({
    default: e,
  })),
);
function GeoMapView(e) {
  const [CN] = useState(() => loadedGeoMap);
  if (CN) {
    return <CN {...e} />;
  }
  return <LazyGeoMap {...e} />;
}
function OverviewCount({ t }) {
  if (!t.count) {
    return null;
  }
  const n = Math.min(1, t.used / t.limit);
  return (
    <div
      className="ov-foot"
      title={`${t.count} 台节点设了流量配额，按各自的计费周期合计`}
    >
      <Icon name="traffic" className="ov-foot-icon" />
      <span>本周期流量</span>
      <b>{formatBytes(t.used)}</b>
      <span className="ov-foot-dim">
        {"/ "}
        {formatBytes(t.limit)}
      </span>
      <span className="ov-foot-bar" aria-hidden="true">
        <i
          data-level={n >= 0.8 ? "warn" : undefined}
          style={{
            transform: `scaleX(${n})`,
          }}
        />
      </span>
      {t.hot > 0 ? (
        <button
          type="button"
          className="ov-foot-warn ov-foot-link"
          title="按剩余流量排序，快用完的在前"
          onClick={() => sortStore.show("remaining-traffic")}
        >
          {t.hot}
          {" 台超 80%"}
        </button>
      ) : null}
    </div>
  );
}
function ResourceSummary({ resources }) {
  const n = {
    cpu: resources.cpuAvg,
    mem: resources.memoryAvg,
    cpuHot: resources.cpuHighCount,
    memHot: resources.memoryHighCount,
  };
  if (n.cpu === null && n.mem === null) {
    return null;
  }
  const { highLoadDisplayCount, suggestedSort } = resources;
  return (
    <div className="ov-foot" title="在线节点的平均使用率">
      <Icon name="cpu" className="ov-foot-icon" />
      <span>平均负载</span>
      {n.cpu !== null ? (
        <>
          <span>CPU</span>
          <b>{n.cpu.toFixed(1)}%</b>
        </>
      ) : null}
      {n.cpu !== null && n.mem !== null ? (
        <span className="ov-foot-sep">·</span>
      ) : null}
      {n.mem !== null ? (
        <>
          <span>内存</span>
          <b>{n.mem.toFixed(1)}%</b>
        </>
      ) : null}
      {highLoadDisplayCount > 0 ? (
        <>
          <span className="ov-foot-sep">·</span>
          <button
            type="button"
            className="ov-foot-warn ov-foot-link"
            title={`CPU ≥80% ${n.cpuHot} 台 · 内存 ≥80% ${n.memHot} 台；点击按${suggestedSort === "cpu" ? " CPU " : "内存"}使用率排序`}
            onClick={() => sortStore.show(suggestedSort)}
          >
            <b>{highLoadDisplayCount}</b>
            {" 台高负载"}
          </button>
        </>
      ) : null}
    </div>
  );
}
function regionItems(regions) {
  return regions.map((n) => ({
    code: n.code ?? "",
    name: n.name ?? "",
    total: n.total,
    online: n.online,
    down: n.speed.in ?? 0,
    up: n.speed.out ?? 0,
    sids: n.sids,
  }));
}
function Overview({ overview }) {
  const { home } = useBootstrap();
  const a = useIsPhone();
  const s = useFilters();
  const r = useRef(null);
  const l = useRef(null);
  const totals = overviewTotals(overview);
  const regions = useMemo(
    () => regionItems(overview.regions),
    [overview.regions],
  );
  const overview_periodTraffic = overview.periodTraffic;
  const t = {
    used: overview_periodTraffic.used ?? 0,
    limit: overview_periodTraffic.limit ?? 0,
    hot: overview_periodTraffic.highUsageCount,
    count: overview_periodTraffic.nodeCount,
  };
  const { nodesEnabled, networkEnabled } = home;
  const visible = home.assetPreview.visible;
  const enabled = home.region.enabled;
  const v =
    enabled && home.region.showGlobe && !(a && home.region.hideMobileGlobe);
  const options = useMemo(
    () => ({
      flags: home.region.mapFlags,
      speed: home.region.mapSpeed,
      arcs: home.region.mapArcs,
    }),
    [home.region.mapFlags, home.region.mapSpeed, home.region.mapArcs],
  );
  const mode = home.region.mapView === "3d" ? "3d" : "2d";
  useEffect(() => {
    const l_current = l.current;
    const r_current = r.current;
    if (!l_current || !r_current) {
      return;
    }
    const P = new ResizeObserver(() => {
      const S = l_current.querySelector(".region-tag, .region-stats-empty");
      r_current.style.setProperty(
        "--ov-tags-h",
        `${S ? S.offsetHeight : l_current.offsetHeight}px`,
      );
    });
    P.observe(l_current);
    return () => P.disconnect();
  }, [enabled]);
  const overview_regions = overview.regions;
  const qualityOf = useCallback(
    (w) => {
      const T = overview_regions.find((P) => P.code === w)?.network;
      return {
        latencyMs: T?.latencyMs ?? null,
        lossPct: T?.lossPct ?? null,
      };
    },
    [overview_regions],
  );
  if (!nodesEnabled && !networkEnabled && !enabled && !visible) {
    return null;
  }
  const k = visible ? (
    <ErrorBoundary name="资产预览">
      <AssetOverview />
    </ErrorBoundary>
  ) : null;
  const footer =
    k ??
    (networkEnabled && !t.count ? null : (
      <ResourceSummary resources={overview.resources} />
    ));
  if (v) {
    loadWorldOutline().catch(() => {});
    loadGeoMap();
  }
  return (
    <div ref={r} className="ov-hero">
      {nodesEnabled || networkEnabled ? (
        <div className="ov-cards">
          {nodesEnabled ? (
            <TrafficPanel totals={totals} footer={footer} />
          ) : null}
          {networkEnabled ? (
            <SpeedPanel
              totals={totals}
              footer={
                <>
                  {nodesEnabled ? null : k}
                  <OverviewCount t={t} />
                </>
              }
            />
          ) : null}
        </div>
      ) : (
        k && <div className="ov-asset-solo">{k}</div>
      )}
      {v ? (
        <div className="ov-map-slot" data-view={mode}>
          <ErrorBoundary name="地区地图">
            <Suspense fallback={null}>
              <GeoMapView
                regions={regions}
                options={options}
                mode={mode}
                selected={s.region}
                qualityOf={qualityOf}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : null}
      {enabled ? (
        <div ref={l} className="ov-tags region-container">
          <RegionFilter regions={regions} />
        </div>
      ) : null}
    </div>
  );
}
const key_2 = Preferences.deviceDefinition("homeGroupSelection").key;
function readJson(key) {
  try {
    const n = localStorage.getItem(key);
    if (n === null) {
      return null;
    }
    return JSON.parse(n);
  } catch {
    return null;
  }
}
function writeJson(e, n) {
  try {
    localStorage.setItem(e, JSON.stringify(n));
  } catch {}
}
function RealtimeToggle({ id }) {
  const { realtime } = useSortState();
  return (
    <div
      className="dashboard-realtime-switch"
      data-tooltip="开启后，按当前排序自动重排（最快每 10 秒一次）"
    >
      <span>实时排序</span>
      <button
        type="button"
        role="switch"
        id={id}
        className="ds-switch"
        aria-checked={realtime}
        aria-label="实时排序"
        onClick={() => {
          sortStore.setRealtime(!realtime);
          toast(`实时排序已${realtime ? "禁用" : "启用"}`, "success");
        }}
      />
    </div>
  );
}
function SortMenu() {
  const { sort, visitorDefault, admin } = useSortState();
  const [disabled, r] = useState(false);
  if (!admin) {
    return null;
  }
  const l =
    sort.type === visitorDefault.type &&
    sort.direction === visitorDefault.direction;
  const u = `${SORT_OPTIONS.find((c) => c.type === visitorDefault.type)?.flat ?? ""} ${visitorDefault.direction === "asc" ? "↑" : "↓"}`;
  return (
    <div
      className="dashboard-realtime-switch sort-visitor-default"
      data-tooltip="访客打开首页时先按此排序，访客自行更改过的以其为准。管理员自己的排序保存在账号中，换设备同样生效"
    >
      <span>访客默认：{u}</span>
      {l ? (
        <span>即当前排序</span>
      ) : (
        <button
          type="button"
          className="toolbar-chip"
          disabled={disabled}
          onClick={() => {
            r(true);
            sortStore
              .setVisitorDefault()
              .then(
                () => toast("已设为访客默认排序", "success"),
                (c) => {
                  const m = describeRequestError(c, "设为访客默认排序");
                  if (m.message) {
                    toast(
                      m.message,
                      m.kind === "unknown" ? "warning" : "error",
                    );
                  }
                },
              )
              .finally(() => r(false));
          }}
        >
          设为访客默认
        </button>
      )}
    </div>
  );
}
function SortChips({ flat }) {
  const { sort } = useSortState();
  const a = useRef(null);
  useMoreMarker(a, flat);
  const s = (r) => (
    <div className="sort-menu-column">
      {r.map((l) => {
        const o = sort.type === l.type;
        return (
          <button
            type="button"
            className={`dashboard-dropdown-option sort-option${o ? " active" : ""}`}
            data-sort={l.type}
            data-direction={l.direction}
            data-flat-label={l.flat}
            data-tooltip={
              o
                ? [SORT_HINTS[l.type], "再点一次切换升序 / 降序"]
                    .filter(Boolean)
                    .join("；")
                : SORT_HINTS[l.type]
            }
            aria-pressed={o ? "true" : "false"}
            onClick={() => sortStore.select(l.type)}
            key={l.type}
          >
            <span className="dashboard-option-label">{l.label}</span>
            {o ? (
              <span className="sort-direction-icon" aria-hidden="true">
                {sort.direction === "asc" ? "↑" : "↓"}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
  return (
    <div className="sort-menu-body">
      <div ref={a} className="dashboard-menu-options sort-menu-options">
        {s(SORT_OPTIONS.slice(0, 7))}
        {s(SORT_OPTIONS.slice(7))}
      </div>
      {flat ? null : (
        <div className="sort-realtime-control">
          <RealtimeToggle id="realtime-sort" />
          <SortMenu />
        </div>
      )}
    </div>
  );
}
function GroupModeSwitch({ single, onMode }) {
  return (
    <div
      className="dashboard-mode-switch"
      role="group"
      aria-label="分组选择方式"
    >
      <button
        type="button"
        className="toolbar-chip"
        data-group-mode="single"
        aria-pressed={single}
        onClick={() => onMode("single")}
      >
        单选
      </button>
      <button
        type="button"
        className="toolbar-chip"
        data-group-mode="multiple"
        aria-pressed={!single}
        onClick={() => onMode("multiple")}
      >
        多选
      </button>
    </div>
  );
}
function GroupMenu({ groups, single, onMode, flat, term, setTerm }) {
  const { groupIds } = useFilters();
  const u = useRef(null);
  useMoreMarker(u, flat);
  const c = (groups || []).filter((i) =>
    matchesSearch(String(i.name || ""), term),
  );
  const m = (i) => {
    if (i === "__all__") {
      return filterActions.setGroups([]);
    }
    if (single) {
      if (groupIds.length === 1 && groupIds[0] === i) {
        return undefined;
      }
      return filterActions.setGroups([i]);
    }
    filterActions.setGroups(
      groupIds.includes(i) ? groupIds.filter((N) => N !== i) : [...groupIds, i],
    );
  };
  const d = (i) => {
    if (single || flat) {
      return null;
    }
    return (
      <div
        className={`ms-checkbox dashboard-selection-mark${i ? " ms-checkbox-checked" : ""}`}
      >
        <Icon name="selected" size="xs" className={i ? undefined : "hidden"} />
      </div>
    );
  };
  return (
    <>
      {flat ? null : (
        <>
          <div className="dashboard-menu-heading group-menu-actions">
            <GroupModeSwitch single={single} onMode={onMode} />
          </div>
          <div className="dashboard-search-field dashboard-group-search">
            <Icon name="search" />
            <input
              type="search"
              className="ms-search dashboard-filter-search"
              autoComplete="off"
              placeholder="搜索分组"
              aria-label="搜索分组"
              value={term}
              onChange={(i) => setTerm(i.target.value)}
            />
          </div>
        </>
      )}
      <div id="group-multi-select-container">
        <div
          ref={u}
          className="ms-dropdown ms-embedded dashboard-group-content"
        >
          <div
            className="ms-list ms-embedded-list dashboard-menu-options"
            role="listbox"
            tabIndex={0}
            aria-multiselectable={!single}
            aria-label="分组"
          >
            {!term && !flat ? (
              <div className="ms-all-option">
                <div
                  className={`ms-item ms-item-all dashboard-dropdown-option${groupIds.length === 0 ? " ms-item-selected" : ""}`}
                  data-id="__all__"
                  tabIndex={-1}
                  role="option"
                  aria-selected={groupIds.length === 0}
                  onClick={() => m("__all__")}
                >
                  {d(groupIds.length === 0)}
                  <span className="dashboard-option-label">全部分组</span>
                </div>
              </div>
            ) : null}
            {groups === null ? null : c.length ? (
              <div
                className={`${term ? "ms-search-results" : "ms-group-list"} dashboard-menu-items`}
              >
                {c.map((i, N) => {
                  const b = groupIds.includes(i.id);
                  return (
                    <div
                      className={`ms-item dashboard-dropdown-option${b ? " ms-item-selected" : ""}`}
                      data-id={i.id}
                      tabIndex={-1}
                      role="option"
                      aria-selected={b}
                      onClick={() => m(i.id)}
                      key={i.id}
                    >
                      {d(b)}
                      <span className="dashboard-option-label">{i.name}</span>
                      {N === 0 && !term ? (
                        <span className="ms-default-badge dashboard-option-badge">
                          默认
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="ms-empty-state dashboard-menu-empty">
                未找到匹配的分组
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
function TagMenu({ catalog, flat, term, setTerm }) {
  const { tags } = useFilters();
  const l = useRef(null);
  const o = useRef(null);
  useMoreMarker(o, flat);
  useEffect(() => {
    if (!flat) {
      l.current?.focus();
    }
  }, [flat]);
  const u = catalog.filter((c) => matchesSearch(c.name, term));
  return (
    <>
      {flat ? null : (
        <>
          <div className="dashboard-menu-heading dashboard-tag-filter-header">
            <label htmlFor="tag-filter-search">筛选标签</label>
            <button
              type="button"
              id="tag-filter-clear"
              className="toolbar-chip"
              hidden={tags.length === 0}
              onClick={() => {
                filterActions.clearTags();
                l.current?.focus({
                  preventScroll: true,
                });
              }}
            >
              清除
            </button>
          </div>
          <div className="dashboard-search-field dashboard-tag-search-field">
            <Icon name="search" />
            <input
              ref={l}
              type="search"
              id="tag-filter-search"
              className="dashboard-filter-search"
              autoComplete="off"
              placeholder="搜索标签"
              aria-label="搜索标签"
              value={term}
              onChange={(c) => setTerm(c.target.value)}
            />
          </div>
        </>
      )}
      <div
        ref={o}
        id="tag-filter-options"
        className="dashboard-menu-options"
        role="group"
        aria-label="可选标签"
      >
        {u.length === 0 ? (
          <div className="dashboard-tag-filter-empty dashboard-menu-empty">
            {term ? "没有匹配的标签" : "暂无标签"}
          </div>
        ) : (
          u.map((c) => (
            <button
              type="button"
              className="dashboard-tag-filter-option dashboard-dropdown-option"
              data-tag-filter-name={c.name}
              role="checkbox"
              aria-checked={tags.includes(c.name)}
              onClick={() => filterActions.toggleTag(c.name)}
              key={c.name}
            >
              {flat ? null : (
                <Icon name="selected" className="dashboard-selection-mark" />
              )}
              <span className="dashboard-option-label">{c.name}</span>
              <span className="dashboard-tag-filter-node-count">{`${c.catalogCount} 台`}</span>
            </button>
          ))
        )}
      </div>
    </>
  );
}
function MenuBody({
  menu,
  placement,
  single,
  onMode,
  searchOpen,
  onToggleSearch,
  hasSelection,
  onClear,
}) {
  if (menu === "sort") {
    return (
      <div
        className={`dashboard-panel-tools dashboard-panel-tools--${placement}`}
      >
        <RealtimeToggle />
      </div>
    );
  }
  const c = menu === "group" ? "分组" : "标签";
  return (
    <div
      className={`dashboard-panel-tools dashboard-panel-tools--${placement}`}
      role="group"
      aria-label={`${c}工具`}
    >
      <button
        type="button"
        className="toolbar-chip dashboard-panel-search-toggle"
        aria-pressed={searchOpen}
        aria-controls={searchOpen ? "dashboard-toolbar-search" : undefined}
        aria-label={searchOpen ? "收起搜索" : `搜索${c}`}
        data-tooltip={searchOpen ? "收起搜索" : `搜索${c}`}
        onClick={onToggleSearch}
      >
        <Icon name={searchOpen ? "close" : "search"} />
      </button>
      <button
        type="button"
        className="toolbar-chip dashboard-panel-clear"
        aria-disabled={!hasSelection}
        aria-label={`清除已选${c}`}
        onClick={() => hasSelection && onClear()}
      >
        清除
      </button>
      {menu === "group" ? (
        <>
          <span
            className="dashboard-panel-tools__divider dashboard-panel-tools--wide"
            aria-hidden="true"
          />
          <span className="dashboard-panel-tools--wide">
            <GroupModeSwitch single={single} onMode={onMode} />
          </span>
          <button
            type="button"
            className="toolbar-chip dashboard-panel-tools--narrow"
            aria-pressed={!single}
            aria-label={
              single ? "当前单选，切换为多选" : "当前多选，切换为单选"
            }
            onClick={() => onMode(single ? "multiple" : "single")}
          >
            多选
          </button>
        </>
      ) : null}
    </div>
  );
}
const MENUS = {
  sort: {
    id: "sort-dropdown-menu",
    label: "排序",
  },
  group: {
    id: "group-dropdown-menu",
    label: "分组",
  },
  tag: {
    id: "tag-filter-menu",
    label: "标签筛选",
  },
};
const MENU_ITEM_SELECTOR = ".sort-option, .ms-item, [data-tag-filter-name]";
function menuKeyNav(e) {
  const a = e.target.closest(MENU_ITEM_SELECTOR);
  if (a && !a.matches("button") && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    a.click();
    return;
  }
  if (
    !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) ||
    (!a && e.key !== "ArrowDown" && e.key !== "ArrowUp")
  ) {
    return;
  }
  const s = Array.from(
    e.currentTarget.querySelectorAll(MENU_ITEM_SELECTOR),
  ).filter((o) => !o.disabled && o.getClientRects().length > 0);
  if (!s.length) {
    return;
  }
  e.preventDefault();
  const r = a ? s.indexOf(a) : -1;
  const l = a
    ? e.key === "Home"
      ? 0
      : e.key === "End"
        ? s.length - 1
        : (r + (e.key === "ArrowDown" ? 1 : -1) + s.length) % s.length
    : e.key === "ArrowUp"
      ? s.length - 1
      : 0;
  s[l].focus();
}
function MenuPopover({ menu, anchor, onKeyDown, children }) {
  const r = useRef(null);
  const [l, o] = useState({
    visibility: "hidden",
  });
  useLayoutEffect(() => {
    const r_current = r.current;
    if (!r_current || !anchor) {
      return;
    }
    const c = () => {
      const d = anchor.getBoundingClientRect();
      const i = Math.min(window.innerWidth - 16, r_current.offsetWidth || 304);
      const N = Math.max(0, window.innerHeight - d.bottom - 12);
      const b = Math.max(0, d.top - 12);
      const v = r_current.querySelector(".dashboard-menu-options");
      const x =
        r_current.offsetHeight +
          (v ? Math.max(0, v.scrollHeight - v.clientHeight) : 0) >
          N && b > N;
      o({
        maxWidth: window.innerWidth - 16,
        right: "auto",
        left: Math.max(8, Math.min(d.left, window.innerWidth - i - 8)),
        maxHeight: Math.min(400, x ? b : N),
        marginTop: 0,
        top: x
          ? Math.max(8, d.top - r_current.getBoundingClientRect().height - 4)
          : d.bottom + 4,
      });
    };
    c();
    const m = new ResizeObserver(c);
    m.observe(r_current);
    window.addEventListener("resize", c);
    window.addEventListener("scroll", c, true);
    return () => {
      m.disconnect();
      window.removeEventListener("resize", c);
      window.removeEventListener("scroll", c, true);
    };
  }, [anchor, menu]);
  return (
    <div
      ref={r}
      id={MENUS[menu].id}
      className="dashboard-dropdown-panel dashboard-filter-panel dashboard-floating-panel glass-dropdown z-50"
      role="dialog"
      aria-label={MENUS[menu].label || undefined}
      aria-hidden="false"
      style={l}
      onClick={(u) => u.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}
const NETWORK_MODES = [
  {
    mode: "aggregate",
    label: "综合",
    tip: "一个延迟、一个丢包",
  },
  {
    mode: "isp",
    label: "三网",
    tip: "电信、联通、移动分开看",
  },
];
function NetworkModeSwitch({ inline }) {
  const n = useHomeNetworkMode();
  if (useNetworkIspAvailable() !== true && n !== "isp") {
    return null;
  }
  const s = NETWORK_MODES.map((r) => (
    <button
      type="button"
      className={
        inline
          ? undefined
          : `toolbar-btn-group-item toolbar-net-item${n === r.mode ? " active" : ""}`
      }
      aria-pressed={n === r.mode}
      data-tooltip={r.tip}
      onClick={() => setHomeNetworkMode(r.mode)}
      key={r.mode}
    >
      {r.label}
    </button>
  ));
  if (inline) {
    return (
      <div
        className="toolbar-net toolbar-net--inline ds-segmented"
        data-size="sm"
        role="group"
        aria-label="网络读数"
      >
        {s}
      </div>
    );
  }
  return (
    <div
      className="toolbar-btn-group toolbar-net"
      role="group"
      aria-label="网络读数"
    >
      {s}
    </div>
  );
}
function Toolbar({ catalog, showTagsRow, view }) {
  const [s, r] = useState(readToolbarExpanded);
  const [l, o] = useState(() => {
    if (s) {
      return readToolbarPanel(showTagsRow);
    }
    return null;
  });
  const [u, c] = useState(() => {
    if (readJson(key_2) === "multiple") {
      return "multiple";
    }
    return "single";
  });
  const groups = catalog
    ? catalog.groups.map((p) => ({
        id: p.id,
        name: p.name,
      }))
    : null;
  const { sort } = useSortState();
  const i = useFilters();
  const N = {
    sort: useRef(null),
    group: useRef(null),
    tag: useRef(null),
  };
  useEffect(() => {
    document.documentElement.dataset.homeToolbarMode = s ? "flat" : "compact";
  }, [s]);
  useEffect(() => {
    if (s || !l) {
      return;
    }
    const p = () => o(null);
    const A = (I) => {
      if (I.key === "Escape") {
        I.preventDefault();
        p();
      }
    };
    document.addEventListener("click", p);
    document.addEventListener("keydown", A);
    return () => {
      document.removeEventListener("click", p);
      document.removeEventListener("keydown", A);
    };
  }, [s, l]);
  const onMode = (p) => {
    c(p);
    writeJson(key_2, p);
    if (p === "single" && i.groupIds.length > 1) {
      filterActions.setGroups(i.groupIds.slice(-1));
    }
  };
  const [v, g] = useState({
    group: "",
    tag: "",
  });
  const [x, h] = useState({
    group: false,
    tag: false,
  });
  const f = (p) => (A) =>
    g((I) => ({
      ...I,
      [p]: A,
    }));
  const k = useRef(null);
  const y = s && (l === "group" || l === "tag") && x[l] ? l : null;
  const w = (p) =>
    Array.from(document.querySelectorAll(p))
      .find((A) => A.getClientRects().length > 0)
      ?.focus();
  const T = (p) => {
    const A = !x[p];
    h((I) => ({
      ...I,
      [p]: A,
    }));
    if (A) {
      requestAnimationFrame(() => k.current?.focus());
    } else {
      f(p)("");
      requestAnimationFrame(() => w(".dashboard-panel-search-toggle"));
    }
  };
  const P = (p) => {
    if (y) {
      if (p.key === "Escape") {
        p.preventDefault();
        T(y);
      } else if (p.key === "ArrowDown") {
        p.preventDefault();
        w(`#${MENUS[y].id} :is(${MENU_ITEM_SELECTOR})`);
      }
    }
  };
  const S = () => {
    const p = !s;
    r(p);
    writeJson(TOOLBAR_EXPANDED_KEY, p);
    o(p ? readToolbarPanel(showTagsRow) : null);
    h({
      group: false,
      tag: false,
    });
    g({
      group: "",
      tag: "",
    });
  };
  const R = (p) => {
    writeJson(TOOLBAR_PANEL_KEY, p);
    o(
      s
        ? p
        : (A) => {
            if (A === p) {
              return null;
            }
            return p;
          },
    );
  };
  const O = (p) => {
    if (p.key === "Escape" && l) {
      p.preventDefault();
      p.stopPropagation();
      if (!s) {
        o(null);
      }
      N[l].current?.focus();
      return;
    }
    menuKeyNav(p);
  };
  const D = (p, A) => {
    if (A.key === "Escape" && !s && l === p) {
      A.preventDefault();
      o(null);
      return;
    }
    if (A.key === "ArrowDown") {
      A.preventDefault();
      writeJson(TOOLBAR_PANEL_KEY, p);
      o(p);
      requestAnimationFrame(() => {
        const I = document.getElementById(MENUS[p].id);
        const q = (W) => !W.disabled && W.getClientRects().length > 0;
        [
          ...(I?.querySelectorAll("input") || []),
          ...(I?.querySelectorAll(MENU_ITEM_SELECTOR) || []),
        ]
          .find(q)
          ?.focus();
      });
    }
  };
  const L = SORT_OPTIONS.find((p) => p.type === sort.type) || SORT_OPTIONS[0];
  const U = (p) => groups?.find((A) => A.id === p)?.name || "";
  const V =
    i.groupIds.length === 0
      ? "全部"
      : i.groupIds.length === 1
        ? U(i.groupIds[0]) || "已选 1 个分组"
        : `已选 ${i.groupIds.length} 个分组`;
  const M =
    i.tags.length === 0
      ? "全部"
      : i.tags.length === 1
        ? i.tags[0]
        : `${i.tags[0]} +${i.tags.length - 1}`;
  const H = (p) => {
    switch (p) {
      case "sort":
        return <SortChips flat={s} />;
      case "group":
        return (
          <GroupMenu
            groups={groups}
            single={u === "single"}
            onMode={onMode}
            flat={s}
            term={v.group}
            setTerm={f("group")}
          />
        );
      default:
        return (
          <TagMenu
            catalog={catalog?.tags ?? []}
            flat={s}
            term={v.tag}
            setTerm={f("tag")}
          />
        );
    }
  };
  const _ = (placement) => {
    if (s && l) {
      return (
        <MenuBody
          menu={l}
          placement={placement}
          single={u === "single"}
          onMode={onMode}
          searchOpen={l !== "sort" && x[l]}
          onToggleSearch={() => l !== "sort" && T(l)}
          hasSelection={
            l === "group" ? i.groupIds.length > 0 : i.tags.length > 0
          }
          onClear={() => {
            if (l === "group") {
              return filterActions.setGroups([]);
            }
            return filterActions.clearTags();
          }}
        />
      );
    }
    return null;
  };
  const j = (p, A, I, q, G, W, Q) => (
    <button
      ref={N[p]}
      id={
        p === "sort"
          ? "sort-dropdown-btn"
          : p === "group"
            ? "group-dropdown-btn"
            : "tag-filter-btn"
      }
      type="button"
      className={`dashboard-filter-entry${A}${Q ? " has-active-filter" : ""}${l === p ? " active-dropdown" : ""}`}
      aria-label={W}
      aria-haspopup={s ? "false" : p === "tag" ? "dialog" : "true"}
      aria-expanded={l === p}
      aria-controls={MENUS[p].id}
      onClick={(ne) => {
        ne.stopPropagation();
        R(p);
      }}
      onKeyDown={(ne) => D(p, ne)}
    >
      <span className="dashboard-filter-label">
        <Icon name={I} size="sm" tone="accent" />
        <span className="dashboard-filter-name">{q}</span>
      </span>
      {G}
      <Icon name="expand" className="dashboard-entry-chevron" />
    </button>
  );
  return (
    <>
      <div
        id="dashboard-toolbar"
        className="dashboard-card glass-card"
        data-toolbar-mode={s ? "flat" : "compact"}
      >
        <div
          id="toolbar-compact"
          className="dashboard-toolbar-row"
          data-searching={y ? "true" : undefined}
        >
          <div
            className="dashboard-filter-entries"
            role="group"
            aria-label="节点排序与筛选"
          >
            {j(
              "sort",
              "",
              "sort",
              "排序",
              <span
                id="current-sort-text"
                className="dashboard-filter-summary dashboard-sort-summary"
              >
                <span className="dashboard-sort-value">{L.flat}</span>
                <span className="dashboard-sort-direction">
                  {sort.direction === "asc" ? " ↑" : " ↓"}
                </span>
              </span>,
              `排序：${L.label}${sort.direction === "asc" ? "，升序" : "，降序"}`,
              sort.type !== "default",
            )}
            {j(
              "group",
              " dashboard-group-trigger",
              "group",
              "分组",
              <span
                id="current-group-text"
                className="dashboard-filter-summary"
              >
                {V}
              </span>,
              `分组：${i.groupIds.length ? i.groupIds.map((p) => U(p) || "未命名分组").join("、") : "全部分组"}`,
              i.groupIds.length > 0,
            )}
            {showTagsRow
              ? j(
                  "tag",
                  " dashboard-tag-filter-trigger",
                  "tags",
                  "标签",
                  <span
                    id="current-tag-text"
                    className="dashboard-filter-summary"
                  >
                    {M}
                  </span>,
                  `标签：${i.tags.length ? i.tags.join("、") : "全部标签"}`,
                  i.tags.length > 0,
                )
              : null}
          </div>
          {y ? (
            <div className="dashboard-search-field dashboard-toolbar-search">
              <Icon name="search" />
              <input
                ref={k}
                type="search"
                id="dashboard-toolbar-search"
                className="dashboard-filter-search"
                autoComplete="off"
                placeholder={y === "group" ? "搜索分组" : "搜索标签"}
                aria-label={y === "group" ? "搜索分组" : "搜索标签"}
                aria-controls={MENUS[y].id}
                value={v[y]}
                onChange={(p) => f(y)(p.target.value)}
                onKeyDown={P}
              />
            </div>
          ) : null}
          {_("top")}
          <NetworkModeSwitch inline={false} />
          <div className="toolbar-btn-group" aria-label="节点视图">
            {["card", "list"].map((p) => (
              <button
                type="button"
                className={`toolbar-btn-group-item${view === p ? " active" : ""}`}
                aria-pressed={view === p}
                aria-label={p === "card" ? "卡片视图" : "列表视图"}
                data-tooltip={p === "card" ? "卡片视图" : "列表视图"}
                onClick={() => viewStore.set(p)}
                key={p}
              >
                <Icon name={p === "card" ? "view-grid" : "view-list"} />
              </button>
            ))}
          </div>
          <button
            id="toolbar-expand-btn"
            type="button"
            className="dashboard-toolbar-mode"
            aria-label={s ? "收起工具栏选项" : "展开工具栏选项"}
            data-tooltip={s ? "收起工具栏选项" : "展开工具栏选项"}
            aria-controls="toolbar-inline-panel"
            aria-expanded={s}
            onClick={S}
          >
            <Icon name={s ? "collapse" : "expand-toolbar"} />
            <span className="dashboard-mode-text">{s ? "收起" : "展开"}</span>
          </button>
        </div>
        <div
          id="toolbar-inline-panel"
          className="dashboard-inline-panel"
          hidden={!s}
        >
          {_("inline")}
          <NetworkModeSwitch inline />
          {s && l ? (
            <div
              id={MENUS[l].id}
              className="dashboard-dropdown-panel dashboard-filter-panel glass-dropdown z-50"
              role="group"
              aria-hidden="false"
              onKeyDown={O}
            >
              {H(l)}
            </div>
          ) : null}
        </div>
      </div>
      <div id="dashboard-dropdown-host">
        {!s && l ? (
          <MenuPopover menu={l} anchor={N[l].current} onKeyDown={O}>
            {H(l)}
          </MenuPopover>
        ) : null}
      </div>
    </>
  );
}
let sortSaveWarned = false;
const SORT_SAVER = {
  async saveAccount(e, { keepalive }) {
    await fetchJSON("/api/preferences/home.sort", {
      method: "PUT",
      body: JSON.stringify({
        value: e,
      }),
      keepalive,
    });
  },
  async saveVisitorDefault(defaultSort) {
    const n = await fetchJSON("/api/admin/personalization", {
      method: "POST",
      body: JSON.stringify({
        personalization: {
          viewSettings: {
            defaultSort,
          },
        },
      }),
    });
    if (n?.success !== true) {
      throw Object.assign(new Error(n?.message || ""), {
        kind: "failed",
      });
    }
  },
  // hasOld：账号里有以前存的排序，刷新后会按那个显示
  onAccountSaveError(hasOld) {
    if (!sortSaveWarned) {
      sortSaveWarned = true;
      toast(
        hasOld
          ? "排序未保存到账号，刷新后会变回原来的排序，请稍后再选一次"
          : "排序未保存到账号，换设备时不会带上；本设备仍按新排序显示",
        "warning",
      );
    }
  },
};
function HomeBody({ admin }) {
  return (
    <StateView
      kind="empty"
      title="暂无节点"
      className="col-span-full"
      reason={admin ? "在后台添加服务器后显示在这里" : "站长尚未添加或公开节点"}
      action={
        admin
          ? {
              label: "添加服务器",
              onClick: () => location.assign("/admin/servers/add"),
            }
          : undefined
      }
    />
  );
}
const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 20;
const NO_ICON = "none";
const TAG_COLORS = [
  {
    name: "红色",
    hex: "#ef4444",
  },
  {
    name: "橙色",
    hex: "#f97316",
  },
  {
    name: "黄色",
    hex: "#f59e0b",
  },
  {
    name: "绿色",
    hex: "#10b981",
  },
  {
    name: "青色",
    hex: "#06b6d4",
  },
  {
    name: "蓝色",
    hex: "#3b82f6",
  },
  {
    name: "紫色",
    hex: "#8b5cf6",
  },
  {
    name: "粉色",
    hex: "#ec4899",
  },
  {
    name: "中性灰",
    hex: "#6b7280",
  },
];
const ICON_LABELS = {
  [NO_ICON]: "无图标 纯文字 省宽度 简洁",
  tag: "标签 分类",
  server: "服务器 主机 节点 机器",
  database: "数据库 库 存储 db",
  cloud: "云 云服务 云计算",
  "device-desktop": "电脑 桌面 面板",
  "device-mobile": "手机 移动",
  cpu: "处理器 性能 算力 核心",
  world: "全球 海外 国际 地区 跨境",
  shield: "安全 防护 盾牌 高防",
  lock: "加密 隐私 锁定 私有",
  wifi: "网络 无线 线路",
  "brand-docker": "容器 镜像 docker",
  "brand-github": "代码 开源 仓库 github",
  "brand-windows": "微软 视窗 windows",
  "brand-apple": "苹果 mac ios",
  "brand-android": "安卓 android",
  "alert-triangle": "警告 异常 故障 高危",
  check: "正常 推荐 认证 稳定",
  "info-circle": "信息 备注 说明",
  bell: "告警 通知 提醒",
  bolt: "闪电 快速 高配 加速 线路",
  flame: "热门 高负载 抢手 爆款",
  snowflake: "冷备 稳定 冷静",
  droplet: "轻量 水滴 小鸡",
  leaf: "节能 环保 轻载",
  rocket: "高速 飞快 落地 优选",
  plane: "中转 专线 机场 跨境",
  car: "发车 拼车",
  truck: "大盘 带宽 传输 大流量",
  "shopping-cart": "购买 同款 商家 推广",
  user: "个人 自用 独享",
  users: "共享 合租 团队",
  settings: "配置 系统 运维",
  tool: "工具 调试 测试",
  home: "家 家里云 内网 本地",
};
function tagKey(e) {
  return String(e.id || e.name).trim();
}
function isPurchaseTag(e, n) {
  return !!n && e?.href === `/go/${encodeURIComponent(n)}`;
}
function showTags(tagsVisible, n) {
  return (
    tagsVisible || n.some((a) => a.tags.some((s) => s.kind === "purchase"))
  );
}
function normalizeColor(e) {
  if (/^#[a-f\d]{6}$/i.test(e.trim())) {
    return e.trim().toLowerCase();
  }
  return "";
}
function normalizeIcon(e, n) {
  const a = (e || "")
    .trim()
    .toLowerCase()
    .replace(/^ti\s*-/, "")
    .replace(/_/g, "-");
  if (a) {
    if (a === NO_ICON) {
      return NO_ICON;
    }
    if (n.includes(a)) {
      return a;
    }
    return "tag";
  }
  return "tag";
}
function filterIcons(e, n) {
  const a = [NO_ICON, ...e];
  const s = n.trim().toLowerCase();
  if (s) {
    return a.filter(
      (r) => r.includes(s) || (ICON_LABELS[r] || "").toLowerCase().includes(s),
    );
  }
  return a;
}
function tagChanged(e, n) {
  return (
    e.name.trim() !== n.name.trim() ||
    e.href.trim() !== n.href.trim() ||
    e.color !== n.color ||
    e.icon !== n.icon
  );
}
function normalizeHref(href) {
  if (!href.trim()) {
    return "";
  }
  try {
    const n = new URL(href.trim());
    if (
      ["http:", "https:"].includes(n.protocol) &&
      !n.username &&
      !n.password
    ) {
      return n.href;
    }
    return null;
  } catch {
    return null;
  }
}
function validateTag(e, n, a, s) {
  const r = e.name.trim();
  if (r) {
    if (r.length > MAX_TAG_LENGTH) {
      return {
        field: "name",
        message: "标签名称不能超过 20 个字符",
      };
    }
    if (n.some((l) => tagKey(l) !== a && l.name.trim() === r)) {
      return {
        field: "name",
        message: "标签名称已存在",
      };
    }
    if (!a && n.length >= MAX_TAGS) {
      return {
        field: "limit",
        message: "最多添加 5 个标签",
      };
    }
    if (
      !isPurchaseTag(
        n.find((l) => tagKey(l) === a),
        s,
      ) &&
      normalizeHref(e.href) === null
    ) {
      return {
        field: "href",
        message: "链接仅支持 http 或 https，不能包含账号密码，可留空",
      };
    }
    return null;
  }
  return {
    field: "name",
    message: "输入标签名称",
  };
}
function normalizeTagDraft(e) {
  const n = normalizeColor(e.color);
  const href = normalizeHref(e.href);
  return {
    name: e.name.trim(),
    icon: e.icon || "tag",
    ...(n
      ? {
          color: n,
        }
      : {}),
    ...(href
      ? {
          href,
        }
      : {}),
  };
}
function updateTag(e, n, a, s) {
  return e.map((r) => {
    if (tagKey(r) !== n) {
      return r;
    }
    return {
      ...r,
      name: a.name.trim(),
      icon: a.icon || "tag",
      color: normalizeColor(a.color) || r.color,
      href: isPurchaseTag(r, s) ? r.href : (normalizeHref(a.href) ?? ""),
    };
  });
}
function moveTagBy(e, n, a) {
  const s = e.findIndex((o) => tagKey(o) === n);
  const r = s + a;
  if (s < 0 || r < 0 || r >= e.length) {
    return e;
  }
  const l = e.slice();
  l.splice(r, 0, l.splice(s, 1)[0]);
  return l;
}
function moveTagTo(e, n, a) {
  if (!n || !a || n === a) {
    return e;
  }
  const s = e.findIndex((o) => tagKey(o) === n);
  const r = e.findIndex((o) => tagKey(o) === a);
  if (s < 0 || r < 0 || s === r) {
    return e;
  }
  const l = e.slice();
  l.splice(r, 0, l.splice(s, 1)[0]);
  return l;
}
function tagSuggestions(e, n, a) {
  const s = new Set(n.map((l) => l.name.trim()));
  const r = a.trim().toLowerCase();
  return e.filter(
    (l) =>
      l.name.trim() &&
      !s.has(l.name.trim()) &&
      l.name.toLowerCase().includes(r),
  );
}
function assertOk(e, n) {
  const a = e;
  if (!a || !(a.success === true || a.code === 1 || a.status === 1)) {
    throw new Error(
      a?.message || a?.msg || (typeof a?.data === "string" ? a.data : n),
    );
  }
  return a.data;
}
let filtersReady = false;
let sortReady = false;
function hiddenFieldsAttr(fields) {
  const n = [
    !fields.latency && "latency",
    !fields.packetLoss && "packet-loss",
    !fields.expireTime && "expire-time",
    !fields.uptime && "uptime",
    !fields.resourceValues && "resource-values",
  ].filter(Boolean);
  if (n.length) {
    return n.join(" ");
  }
}
function HomePage() {
  const e = useBootstrap();
  const { home, viewer } = e;
  usePageTitle(null);
  const view = useHomeView(homeViewFor(home));
  useRestoreScroll(view);
  if (!filtersReady) {
    initFilters(view);
    filtersReady = true;
  }
  if (!sortReady) {
    initSortState(
      {
        admin: viewer.admin,
        preferences: e.preferences,
      },
      SORT_SAVER,
    );
    sortReady = true;
  }
  useEffect(() => setFilterView(view), [view]);
  const r = homeSdk();
  const data = useStore(r.nodes).data;
  const o = useFilters();
  const { sort, realtime } = useSortState();
  const data_1 = useHomeResults(o, sort, realtime).data;
  const data_2 = useStore(r.overview).data;
  const data_3 = useStore(r.network).data;
  const networkMode = useHomeNetworkMode();
  useMetricPill(home.metricPill);
  const list = data_1?.list ?? [];
  const showTagsRow = showTags(home.tagsVisible, data?.list ?? []);
  const [g] = useState(() => eagerCount(304, 360, 16));
  const x = useRef(null);
  const h = useCallback((y) => {
    x.current = y;
    return measureCard(y);
  }, []);
  useReorderAnimation(x, view === "list" ? [] : list.map((y) => y.sid));
  const f = !data || data.list.length === 0;
  const empty = f ? (
    <HomeBody admin={viewer.admin} />
  ) : list.length === 0 ? (
    <StateView
      kind="empty"
      title="没有匹配的节点"
      className="col-span-full"
      action={{
        label: "清除筛选",
        onClick: (y) => {
          y.stopPropagation();
          filterActions.reset();
        },
      }}
    />
  ) : null;
  if (!data || !data_1 || !data_2) {
    return <PageSkeleton page="home" live home={homeSkeletonShape(e)} />;
  }
  return (
    <div
      data-home-shell="1"
      data-home-view={view}
      data-hide-fields={hiddenFieldsAttr(home.fields)}
    >
      <TargetPicker admin={viewer.admin} />
      <IspTargetEditor admin={viewer.admin} />
      {viewer.admin ? <NodeActionMenu /> : null}
      {home.tagsVisible || viewer.admin ? <TagPopover /> : null}
      <ErrorBoundary name="概况">
        <Overview overview={data_2} />
      </ErrorBoundary>
      {f ? null : (
        <ErrorBoundary name="工具栏">
          <Toolbar
            catalog={data_1}
            showTagsRow={home.tagsVisible}
            view={view}
          />
        </ErrorBoundary>
      )}
      <div
        className="ds-view-enter"
        data-home-view-slot
        data-home-view={view}
        key={view}
      >
        <div
          className="mt-4"
          id="groups-container"
          data-group="all"
          data-status={o.status}
          data-expiry={o.expiry}
          data-region={o.region}
        >
          {f ? (
            empty
          ) : view === "list" ? (
            <NodeList
              list={list}
              network={data_3}
              networkMode={networkMode}
              isAdmin={viewer.admin}
              empty={empty}
            />
          ) : (
            <div
              id="card-grid-container"
              ref={h}
              className="grid gap-3 md:gap-4"
            >
              {empty}
              {list.map((y, w) => (
                <LazyListRow
                  sid={y.sid}
                  node={y}
                  isAdmin={viewer.admin}
                  showTagsRow={showTagsRow}
                  network={data_3?.[y.sid]}
                  networkMode={networkMode}
                  eager={w < g}
                  key={y.sid}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
const HomePageModule = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      HomePage,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export {
  HomePageModule,
  MAX_TAGS,
  NO_ICON,
  TAG_COLORS,
  assertOk,
  tagSuggestions,
  filterIcons,
  MAX_TAG_LENGTH,
  tagChanged,
  loadWorldOutline,
  ICON_LABELS,
  moveTagTo,
  normalizeTagDraft,
  normalizeColor,
  updateTag,
  moveTagBy,
  normalizeIcon,
  isPurchaseTag,
  geoFocusStore,
  tagKey,
  useGeoFocus,
  validateTag,
};
