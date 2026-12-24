import {
  getSystemHealth,
  formatRatioPercent,
  formatDurationSec,
  formatTimestamp,
  getStatusPageSettings,
  getProbeSchedule,
  getConcurrencySettings,
  getIspDisplayTargets,
  getCurveSettings,
  normalizeMtrOptions,
  saveStatusPageSettings,
  deleteMonitorGroup,
  saveIspDisplayTargets,
  clearIspLocks,
  saveCurveSettings,
  updateMonitorGroup,
  createMonitorGroup,
  saveProbeSchedule,
  saveConcurrencySettings,
  getNodeIspConfig,
  saveNodeIspConfig,
  groupDualTargets,
  testTypeOf,
  parseJsonObject,
  cronLabel,
  groupScopeLabel,
  displayStatusOf,
  formatMs,
  formatPercentAuto,
  bindingModeOf,
  getNodeStatus,
  nodeTags,
  groupIdsOf,
  getTargetPresets,
  getMonitorTarget,
  bindingNodeIds,
  parseCronPreset,
  buildCron,
  previewCron,
  PresetTargetPicker,
  presetLabel,
  COUNTRY_OPTIONS,
  swapHostFamily,
  runTargetTest,
  saveStreamingPlan,
  batchResultMessage,
  batchSubmitStreamingChecks,
  StreamingBatchPartialError,
  updateMonitorTarget,
  batchDeleteTargets,
  batchCreateTargets,
  createMonitorTarget,
  validateDualHost,
  familyMismatchMessage,
  withDualCompanions,
  waitDiagnosisTask,
  isNodeOnline,
  nodeCountryCode,
  toggleInSet,
  getHttpHistory,
  httpTargetLabel,
  httpMethodOf,
  bindingSummaryLines,
  errorText,
  setStreamingAutoCheck,
  deleteMonitorTarget,
  saveTargetOrder,
  isNodeBound,
  probeStatesFor,
  setMembership,
  nodeLocationParts,
  displayStatusBadge,
  toggleMembership,
  batchCreateTargetsWithSummary,
  unbindTarget,
  bindTarget,
  RoutePlanAssignDrawer,
  RuleOwner,
  getServiceAlertOwner,
  getMtrSchedules,
  getDefaultDisplayTarget,
  updateMtrSchedule,
  createMtrSchedule,
  runMtrCheck,
  setDefaultDisplayTarget,
  deleteMtrSchedule,
  getStreamingNodes,
  statusMeta,
  sanitizeRegionName,
  updateStreamingBlacklist,
  submitStreamingCheck,
  getStreamingReports,
  splitHashPath,
  loadMonitorBundle,
  getMonitorGroups,
} from "./monitor-kit";
import { useCallback, Fragment, useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { toast as n_2, usePopoverPosition as u_3 } from "../app/ui-core";
import { useAdminBootstrap } from "./admin";
import { describeRequestError as d_3 } from "../app/http";
import "../app/format";
import "../app/shared-utils";
import {
  useQuery,
  Card,
  Banner,
  readErrorMessage,
  Button,
  Badge,
  StatCard,
  EmptyState,
  Switch,
  KeyValueGrid,
  FormField,
  NumberInput,
  Select,
  Drawer,
  Input,
  Textarea,
  FormDrawerFooter,
  SegmentedControl,
  runWithToast,
  Checkbox,
  SubTabs,
  ListToolbar,
  IconButton,
  TruncatedText,
  MoreMenu,
  useListTable,
  CopyButton,
  DataTable,
  Pagination,
  useListState,
  useAsyncAction,
  ListView,
  useDraft,
  FormFields,
  useConfirm,
  PageHeader,
  TabPanel,
} from "./admin-core";
import {
  useEmerge,
  invalidateResources,
  writeResourceCache,
  navigate,
  readResourceCache,
  readInitialPageData,
  matchAdminRoute,
  pendingPageData,
  isSpaHref,
} from "./admin-router";
import { Icon as I_3 } from "../app/Icon";
import { ErrorState as R_3, StateLines as CA_2, StateNote as CB_1 } from "../app/State";
import {
  getMtrNodes,
  updateMtrPlan,
  createMtrPlan,
  deleteMtrPlan,
  getMtrPlans,
  batchManageMtrPlans,
  emitDataChanged,
  updateNodePlanBinding,
  getAllMtrNodes,
  planNotes,
} from "./mtr-api";
import { RouteLabels as M_2 } from "../app/world-outline";
import { LatencyChart as L_3 } from "../app/LatencyChart";
import {
  QUALITY_STATUS as Q_2,
  formatServiceTime as d_6,
  formatAvailability as p_3,
  formatLatency as l_3,
} from "../app/service-format";
import { useDragCleanup } from "./touch-drag-sort";
import { countryName as c_3 } from "../app/country-names";
import { CountryFlag } from "./CountryFlag";
import { normalizeQuality as q_4 } from "../app/service-core";
import { RouteWorkspace as R_4 } from "../app/RouteKit";
import { useMtrBoard as u_7, parseMtrResult as h_4, asObject as r_3 } from "../app/mtr-core";
import "../app/network-target-isp";
import "../app/runtime";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/world-map";
const STAGE_LABELS = {
  create: "创建",
  dispatch: "派发",
  report: "回传",
  processing: "数据处理",
};
const PIPELINE_STATUS = {
  ok: {
    label: "最新数据已生成",
    tone: "success",
  },
  overdue: {
    label: "最新数据未生成",
    tone: "danger",
  },
  idle: {
    label: "当前无需生成",
    tone: "neutral",
  },
  unknown: {
    label: "暂时无法判断",
    tone: "warning",
  },
};
function formatMetric(a) {
  if (a == null || !Number.isFinite(Number(a))) {
    return "—";
  }
  return Number(a).toLocaleString("zh-CN");
}
function ObservabilityTab({ active }) {
  const d = useQuery((D) => getSystemHealth(D), [], {
    enabled: active,
    keepPrevious: true,
    cacheKey: "monitor:obs:health",
    staleTimeMs: 15000,
    pollMs: () => 60000,
  });
  const i = d.data ?? null;
  const { error, loading } = d;
  const loading_1 = loading && !i;
  const k = useEmerge(loading_1);
  const V = useQuery(
    (D) =>
      getMtrNodes(
        {
          page: 1,
          pageSize: 1,
        },
        D,
      )
        .then((ve) => ve.schedulerHealth ?? null)
        .catch(() => null),
    [],
    {
      enabled: active,
      keepPrevious: true,
      cacheKey: "monitor:obs:mtr-scheduler",
      staleTimeMs: 15000,
    },
  );
  const P = V.data ?? null;
  const ae = useCallback(() => {
    d.reload({
      reset: !!(d.error && !d.data),
    });
    V.reload();
  }, [d.data, d.error, d.reload, V.reload]);
  const re = i?.health?.status || "unknown";
  const F =
    re === "ok" ? "success" : re === "critical" ? "danger" : re === "attention" ? "warning" : "neutral";
  const ue = i?.metrics;
  const X = ue?.reportSuccessRate ?? null;
  const I = ue?.avgQueueSec ?? null;
  const A = ue?.avgExecutionSec ?? null;
  const oe = i?.issues ?? [];
  const J = i?.taskFlow;
  const ne = i?.dataFlow ?? [];
  if (error && !i) {
    return (
      <Card>
        <R_3 error={error} fallbackTitle="系统健康信息读取失败，暂时无法判断" onRetry={ae} />
      </Card>
    );
  }
  const U = [
    {
      key: "created",
      label: "创建",
      value: J?.created,
    },
    {
      key: "dispatched",
      label: "派发",
      value: J?.dispatched,
    },
    {
      key: "reported",
      label: "回传",
      value: J?.reported,
    },
  ];
  return (
    <div className="flex flex-col gap-3.5 min-w-0">
      <Card
        title="系统健康"
        actions={
          <>
            {i?.asOf ? (
              <span className="mon-meta-text">
                {"更新于 "}
                {formatTimestamp(i.asOf)}
              </span>
            ) : null}
            <Button size="sm" icon="refresh" disabled={loading} onClick={ae}>
              刷新
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          {error && i ? (
            <Banner
              tone="warning"
              actions={
                <Button size="sm" onClick={ae}>
                  重试
                </Button>
              }
            >{`健康信息刷新失败，当前显示上次结果：${readErrorMessage(error, "系统健康概览")}`}</Banner>
          ) : null}
          <div
            className="surface-block flex flex-wrap items-center justify-between gap-2.5 p-3"
            data-status={loading_1 ? undefined : re}
            aria-busy={loading_1 || undefined}
          >
            <div className="flex items-center flex-wrap gap-2.5 min-w-0 max-w-full">
              {loading_1 ? (
                <>
                  <span className="ds-skel-inline mon-obs-badge-skel" data-shape="pill" aria-hidden="true" />
                  <span className="ds-skel-inline mon-obs-summary-skel" aria-hidden="true" />
                </>
              ) : (
                <>
                  <Badge tone={F} dot className={k ? "ds-value-emerge" : undefined}>
                    {i?.health?.title || "暂时无法判断"}
                  </Badge>
                  <span className={`text-13${k ? " ds-value-emerge" : ""}`}>
                    {i?.health?.summary || "当前没有足够证据判断系统健康状况"}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="admin-stat-grid" data-obs-metrics="true">
            <StatCard
              surface="tile"
              label="回传成功率"
              loading={loading_1}
              value={formatRatioPercent(X)}
              tone={loading_1 || X == null ? "neutral" : X < 0.9 ? "warning" : "success"}
              meta="最近 1 小时 · 主动任务"
            />
            <StatCard
              surface="tile"
              label="平均排队"
              loading={loading_1}
              value={formatDurationSec(I)}
              tone={loading_1 || I == null ? "neutral" : "accent"}
              meta="任务创建至派发"
            />
            <StatCard
              surface="tile"
              label="平均执行"
              loading={loading_1}
              value={formatDurationSec(A)}
              tone="neutral"
              meta="派发至结果回传"
            />
          </div>
        </div>
      </Card>
      <Card title="当前异常">
        {loading_1 ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-hidden="true">
            <div className="mon-simple-row justify-start">
              <span className="ds-skel-inline mon-obs-badge-skel" data-shape="pill" />
              <span className="ds-skel-inline mon-obs-row-text" />
            </div>
            <div className="mon-simple-row justify-start">
              <span className="ds-skel-inline mon-obs-badge-skel" data-shape="pill" />
              <span className="ds-skel-inline mon-obs-row-text mon-obs-row-text-short" />
            </div>
          </div>
        ) : oe.length === 0 ? (
          <div className={k ? "ds-value-emerge" : undefined}>
            <EmptyState title={re === "ok" ? "当前没有需要处理的异常" : "当前无已确认异常"} size="compact" />
          </div>
        ) : (
          <div className={`flex flex-col gap-2${k ? " ds-value-emerge" : ""}`}>
            {oe.map((D, ve) => (
              <div className="mon-simple-row justify-start items-start" key={ve}>
                <Badge tone={D.severity === "critical" ? "danger" : "warning"} dot>
                  {D.stage ? STAGE_LABELS[D.stage] || D.stage : D.title || "异常"}
                </Badge>
                <span className="text-13">{D.text || D.summary || D.title}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <Card title="主动任务链路" subtitle="最近 1 小时 · 创建、派发、回传">
          <div className="mon-obs-flow" data-obs-task-flow="true" aria-busy={loading_1 || undefined}>
            {U.map((D, ve) => (
              <Fragment key={D.key}>
                {ve > 0 ? (
                  <span className="mon-obs-flow-link" aria-hidden="true">
                    <I_3 name="forward" size="sm" tone="muted" />
                  </span>
                ) : null}
                <div className="mon-obs-stage" data-obs-stage={D.key}>
                  <span className="mon-obs-stage-label">{D.label}</span>
                  <strong
                    className={`mon-obs-stage-value admin-mono${!loading_1 && k ? " ds-value-emerge" : ""}`}
                  >
                    {loading_1 ? (
                      <span className="ds-skel-inline mon-obs-stage-skel" aria-hidden="true" />
                    ) : (
                      formatMetric(D.value)
                    )}
                  </strong>
                </div>
              </Fragment>
            ))}
          </div>
        </Card>
        <Card title="数据处理" subtitle="最新数据是否按时生成">
          {loading_1 ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-hidden="true">
              <div className="mon-simple-row">
                <span className="ds-skel-inline mon-obs-flow-label-skel" />
                <span className="ds-skel-inline mon-obs-badge-skel" data-shape="pill" />
              </div>
              <div className="mon-simple-row">
                <span className="ds-skel-inline mon-obs-flow-label-skel mon-obs-flow-label-skel-mid" />
                <span className="ds-skel-inline mon-obs-badge-skel" data-shape="pill" />
              </div>
              <div className="mon-simple-row">
                <span className="ds-skel-inline mon-obs-flow-label-skel mon-obs-flow-label-skel-short" />
                <span className="ds-skel-inline mon-obs-badge-skel" data-shape="pill" />
              </div>
            </div>
          ) : ne.length === 0 ? (
            <div className={k ? "ds-value-emerge" : undefined}>
              <EmptyState title="当前无适用的数据处理链" size="compact" />
            </div>
          ) : (
            <div className={`flex flex-col gap-2${k ? " ds-value-emerge" : ""}`}>
              {ne.map((D) => {
                const ve = PIPELINE_STATUS[D.status] || PIPELINE_STATUS.unknown;
                return (
                  <div className="mon-simple-row" key={`${D.chain}-${D.stage}`}>
                    <span>{D.label}</span>
                    <Badge tone={ve.tone} dot>
                      {D.text || ve.label}
                    </Badge>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
      {P ? (
        <Card title="路由自动调度状态">
          <div className="mon-simple-row" data-obs-mtr-scheduler="true">
            <div className="flex items-center gap-2">
              <Badge
                tone={
                  P.state === "running"
                    ? "success"
                    : P.state === "stale" || P.state === "degraded"
                      ? "warning"
                      : P.state === "error" || P.state === "unavailable"
                        ? "danger"
                        : "neutral"
                }
                dot
              >
                {P.state === "running"
                  ? "自动调度运行中"
                  : P.state === "stale"
                    ? "调度状态过期"
                    : P.state === "degraded"
                      ? "调度队列积压"
                      : P.state === "paused" || P.state === "stopped"
                        ? "自动调度已暂停"
                        : P.state === "error" || P.state === "unavailable"
                          ? "自动调度异常"
                          : "调度状态待确认"}
              </Badge>
              <span className="mon-meta-text tabular-nums">
                {"待调度 "}
                {P.dueCount ?? 0}
                {" 项"}
                {P.backlogLagSec && P.backlogLagSec >= 300
                  ? ` · 最久积压约 ${Math.round(P.backlogLagSec / 60)} 分钟`
                  : ""}
              </span>
            </div>
            {P.updatedAt ? (
              <span className="mon-meta-text tabular-nums">
                {"更新于 "}
                {formatTimestamp(P.updatedAt)}
              </span>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
const CARRIERS = [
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
const SOURCE_AUTO = {
  label: "智能",
  tone: "neutral",
};
const SOURCE_BADGES = {
  override: {
    label: "已锁定",
    tone: "accent",
  },
  global: {
    label: "跟随全站",
    tone: "info",
  },
  fallback: {
    label: "退回智能",
    tone: "warning",
  },
  auto: SOURCE_AUTO,
};
function sourceBadge(a) {
  return (a && SOURCE_BADGES[a]) || SOURCE_AUTO;
}
const CURVE_PRIORITY_OPTIONS = [
  {
    value: "default",
    label: "保持原顺序",
  },
  {
    value: "latency-asc",
    label: "延迟从低到高",
  },
  {
    value: "latency-desc",
    label: "延迟从高到低",
  },
  {
    value: "name",
    label: "按名称排序",
  },
  {
    value: "region",
    label: "按地区聚合",
  },
  {
    value: "problem-first",
    label: "问题线路优先",
  },
];
const NQ_SCOPE_OPTIONS = [
  {
    value: "all",
    label: "所有节点",
  },
  {
    value: "online",
    label: "仅在线节点",
  },
];
const LOCK_FILTER_OPTIONS = [
  {
    value: "all",
    label: "全部",
  },
  {
    value: "override",
    label: "已锁定",
  },
  {
    value: "fallback",
    label: "已退回智能",
  },
];
const PROBE_FIELDS = [
  {
    id: "mon-sc-interval",
    key: "intervalSec",
    label: "调度间隔（秒）",
    hint: "每轮检测间隔，范围 60–600 秒",
    min: 60,
    max: 600,
    step: 30,
    fallback: 60,
    group: "schedule",
  },
  {
    id: "mon-sc-timeout",
    key: "probeTimeoutSec",
    label: "单次超时（秒）",
    hint: "单次探测最长等待时间，范围 1–10 秒",
    min: 1,
    max: 10,
    fallback: 5,
    group: "schedule",
  },
  {
    id: "mon-sc-count",
    key: "probeCount",
    label: "单轮探测次数",
    hint: "每次任务连续探测次数，范围 1–20 次",
    min: 1,
    max: 20,
    fallback: 8,
    group: "schedule",
  },
  {
    id: "mon-sc-probe-int",
    key: "probeIntervalMs",
    label: "连续探测间隔（ms）",
    hint: "两次探测间隔，范围 0–2000 ms，0 为连续探测",
    min: 0,
    max: 2000,
    step: 50,
    fallback: 200,
    group: "schedule",
  },
  {
    id: "mon-ss-node",
    key: "max_concurrent_per_node",
    label: "单节点最大并发数",
    hint: "每个节点同时执行的定期 Ping、TCPing 上限，范围 1–20；运营商限制并发 Ping 时调低",
    min: 1,
    max: 20,
    fallback: 15,
    group: "concurrency",
  },
];
const DEFAULT_STATUS_PAGE = {
  service_status_page_mode: "site",
  service_status_show_in_home_nav: false,
};
const DEFAULT_CHART_SETTINGS = {
  maxCurves: 0,
  tooltipLimit: 10,
  curvePriority: "default",
  defaultNodeScope: "all",
};
const DEFAULT_PROBE_SETTINGS = {
  intervalSec: 60,
  probeCount: 8,
  probeTimeoutSec: 5,
  probeIntervalMs: 200,
};
const DEFAULT_CONCURRENCY = {
  max_concurrent_tests: 200,
  max_concurrent_per_node: 15,
};
function toProbeForm(a) {
  const d = {};
  for (const i of PROBE_FIELDS) {
    const u = a[i.key];
    d[i.key] = u != null && Number.isFinite(Number(u)) ? String(u) : String(i.fallback);
  }
  return d;
}
function parseMtrForm(a) {
  const d = (i, u) => {
    const C = a[i].trim();
    if (C === "") {
      return u;
    }
    const h = Number(C);
    if (Number.isFinite(h)) {
      return h;
    }
    return u;
  };
  return {
    intervalSec: d("intervalSec", 60),
    probeCount: d("probeCount", 8),
    probeTimeoutSec: d("probeTimeoutSec", 5),
    probeIntervalMs: d("probeIntervalMs", 200),
  };
}
function saveResultMessage(a) {
  const d = (F, ue, X) => {
    if (ue.status === "saved") {
      if (X) {
        return `${F}：已保存`;
      }
      return `${F}：已保存，重读失败`;
    }
    if (ue.status === "unknown") {
      if (X) {
        return `${F}：没收到面板的回应，读回的还是原来的值，没有生效`;
      }
      return `${F}：没收到面板的回应，也没读到当前值`;
    }
    return `${F}：未生效（${ue.message || "保存失败"}）`;
  };
  const i = d("探测调度参数", a.schedule, a.scheduleReloadOk);
  const u = d("并发保护参数", a.concurrency, a.concurrencyReloadOk);
  const h = [a.schedule, a.concurrency].some((F) => F.status === "saved");
  const k =
    (a.schedule.status === "unknown" && !a.scheduleReloadOk) ||
    (a.concurrency.status === "unknown" && !a.concurrencyReloadOk);
  const [badge, ae] = h
    ? ["部分保存", "warning"]
    : k
      ? ["保存结果未知", "warning"]
      : ["保存未生效", "error"];
  const re = "；填的内容还在，可以再点保存重试";
  return {
    tone: ae,
    badge,
    text: `${i}；${u}${re}`,
  };
}
let settingsCache = null;
const settingsListeners = new Set();
function notifySettings(a) {
  for (const d of Array.from(settingsListeners)) {
    d(a);
  }
}
function SettingsTab({ active, regions, targets, onRegionsChange, onReloadRegions, onReloadAll, onConfirm }) {
  const k = useQuery((g) => getStatusPageSettings(g), [], {
    enabled: active,
    keepPrevious: true,
    cacheKey: "monitor:settings:status-page",
    staleTimeMs: 15000,
  });
  const [V, P] = useState(() => settingsCache);
  const ae = V ?? k.data ?? DEFAULT_STATUS_PAGE;
  const [re, F] = useState(() => settingsCache !== null);
  useEffect(() => {
    const g = (N) => {
      P(settingsCache);
      F(settingsCache !== null);
      if (N.reload) {
        k.reload();
      }
    };
    settingsListeners.add(g);
    P(settingsCache);
    F(settingsCache !== null);
    return () => {
      settingsListeners.delete(g);
    };
  }, [k.reload]);
  const [ue, X] = useState(false);
  const [I, A] = useState(null);
  const [oe, J] = useState("");
  const [ne, U] = useState("");
  const [D, ve] = useState(false);
  const H = useQuery((g) => getProbeSchedule(g), [], {
    enabled: active,
    keepPrevious: true,
    cacheKey: "monitor:settings:schedule-config",
    staleTimeMs: 15000,
  });
  const ee = useQuery((g) => getConcurrencySettings(g), [], {
    enabled: active,
    keepPrevious: true,
    cacheKey: "monitor:settings:scheduler",
    staleTimeMs: 15000,
  });
  const [pe, te] = useState(false);
  const q = H.data ?? DEFAULT_PROBE_SETTINGS;
  const K = ee.data ?? DEFAULT_CONCURRENCY;
  const Ae = !!(H.data && !H.error);
  const S = !!(ee.data && !ee.error);
  const H_error = H.error;
  const ee_error = ee.error;
  const disabled = pe || H.loading || ee.loading;
  const we = disabled && !Ae && !S;
  const nt = useEmerge(we);
  const [rt, Ve] = useState(false);
  const [qe, Ge] = useState(() =>
    toProbeForm({
      ...DEFAULT_PROBE_SETTINGS,
      ...DEFAULT_CONCURRENCY,
    }),
  );
  const [W, Te] = useState(false);
  const [ke, Me] = useState(null);
  const He = useQuery((g) => getIspDisplayTargets(g), [], {
    enabled: active,
    keepPrevious: true,
    cacheKey: "monitor:settings:isp-targets",
    staleTimeMs: 15000,
  });
  const $e = He.data ?? null;
  const Ie = He.loading && !$e;
  const Ze = useEmerge(Ie);
  const He_error = He.error;
  const [at, p] = useState(false);
  const [$, j] = useState({
    telecom: false,
    unicom: false,
    mobile: false,
  });
  const [open, Ee] = useState(false);
  const [Re, Xe] = useState("");
  const [je, ut] = useState("all");
  const [Ce, Be] = useState(null);
  const [r, c] = useState(false);
  const w = useEmerge(r);
  const [B, de] = useState(null);
  const [Fe, xe] = useState(null);
  const [Le, _e] = useState(false);
  const [z, st] = useState({
    telecom: "",
    unicom: "",
    mobile: "",
  });
  const [bt, Ht] = useState({
    telecom: false,
    unicom: false,
    mobile: false,
  });
  const wt = useQuery(
    async (g) => {
      const N = await getCurveSettings(g);
      return {
        maxCurves: N.maxCurves ?? 0,
        tooltipLimit: N.tooltipLimit ?? 10,
        curvePriority: N.curvePriority || "default",
        defaultNodeScope: N.defaultNodeScope || "all",
      };
    },
    [],
    {
      enabled: active,
      keepPrevious: true,
      cacheKey: "monitor:settings:curve-config",
      staleTimeMs: 15000,
    },
  );
  const [pt, yt] = useState(() => wt.data ?? DEFAULT_CHART_SETTINGS);
  useEffect(() => {
    if (wt.data) {
      yt(wt.data);
    }
  }, [wt.data]);
  const it = !!(wt.data && !wt.error && !wt.loading);
  const wt_error = wt.error;
  const [gt, Rt] = useState(false);
  const ot = useCallback(
    async (g = false) => {
      te(true);
      try {
        const [N, E] = await Promise.allSettled([getProbeSchedule(), getConcurrencySettings()]);
        const schedule = N.status === "fulfilled" ? N.value : null;
        const concurrency = E.status === "fulfilled" ? E.value : null;
        if (schedule) {
          H.setData(schedule);
        } else {
          invalidateResources("monitor:settings:schedule-config");
          H.reload();
        }
        if (concurrency) {
          ee.setData(concurrency);
        } else {
          invalidateResources("monitor:settings:scheduler");
          ee.reload();
        }
        if (g && (schedule || concurrency)) {
          Ge((Ye) => ({
            ...Ye,
            ...(schedule
              ? {
                  intervalSec: schedule.intervalSec != null ? String(schedule.intervalSec) : Ye.intervalSec,
                  probeCount: schedule.probeCount != null ? String(schedule.probeCount) : Ye.probeCount,
                  probeTimeoutSec:
                    schedule.probeTimeoutSec != null ? String(schedule.probeTimeoutSec) : Ye.probeTimeoutSec,
                  probeIntervalMs:
                    schedule.probeIntervalMs != null
                      ? String(schedule.probeIntervalMs)
                      : String(DEFAULT_PROBE_SETTINGS.probeIntervalMs),
                }
              : {}),
            ...(concurrency
              ? {
                  max_concurrent_tests:
                    concurrency.max_concurrent_tests != null
                      ? String(concurrency.max_concurrent_tests)
                      : Ye.max_concurrent_tests,
                  max_concurrent_per_node:
                    concurrency.max_concurrent_per_node != null
                      ? String(concurrency.max_concurrent_per_node)
                      : Ye.max_concurrent_per_node,
                }
              : {}),
          }));
        }
        return {
          scheduleOk: !!schedule,
          concurrencyOk: !!concurrency,
          schedule,
          concurrency,
        };
      } finally {
        te(false);
      }
    },
    [H.reload, H.setData, ee.reload, ee.setData],
  );
  const qt = useCallback(async () => {
    await Promise.all([k.reload(), H.reload(), ee.reload(), He.reload(), wt.reload()]);
  }, [k.reload, H.reload, ee.reload, He.reload, wt.reload]);
  const vt = useMemo(() => {
    const map = new Map();
    for (const N of targets) {
      if (N.dual_parent_id) {
        continue;
      }
      const E = String(N.region_id || "");
      map.set(E, (map.get(E) || 0) + 1);
    }
    return map;
  }, [targets]);
  const It = async (g) => {
    if (settingsCache !== null) {
      return;
    }
    settingsCache = {
      ...ae,
      ...g,
    };
    notifySettings({});
    // 只提交改的这一项：另一项可能刚在别处改过，不能拿这里的旧值盖回去
    const E = await runWithToast(() => saveStatusPageSettings(g), {
      action: "保存状态页设置",
      method: "PUT",
      successMessage: "状态页设置已保存",
    });
    if (E.ok) {
      writeResourceCache("monitor:settings:status-page", E.value);
      settingsCache = null;
      notifySettings({});
    } else {
      invalidateResources("monitor:settings:status-page");
      const ie = d_3(E.error, "保存状态页设置", {
        method: "PUT",
      });
      settingsCache = null;
      notifySettings({
        reload: ie.kind === "unknown",
      });
    }
  };
  const ht = (g) => {
    A(g);
    J(g?.name ?? "");
    U(g?.description ?? "");
    X(true);
  };
  const Wt = async () => {
    const g = oe.trim();
    if (!g) {
      n_2("填写分组名称", "warning");
      return;
    }
    ve(true);
    const N = await runWithToast(
      () => {
        if (I) {
          return updateMonitorGroup(I.id, {
            name: g,
            description: ne.trim(),
          });
        }
        return createMonitorGroup({
          name: g,
          description: ne.trim(),
        });
      },
      {
        action: "保存分组",
        method: I ? "PUT" : "POST",
        successMessage: I ? "分组已更新" : "分组已创建",
      },
    );
    if (N.ok) {
      onRegionsChange(
        I
          ? regions.map((E) => {
              if (E.id === N.value.id) {
                return N.value;
              }
              return E;
            })
          : [...regions, N.value],
      );
      X(false);
    }
    ve(false);
  };
  const Tt = async (g) => {
    if (
      !(await onConfirm({
        title: `删除分组「${g.name}」`,
        message: "分组里的监控目标不会删除，会移到默认分组。",
        confirmLabel: "删除分组",
        tone: "danger",
      }))
    ) {
      return;
    }
    if (
      (
        await runWithToast(() => deleteMonitorGroup(g.id), {
          action: "删除分组",
          method: "DELETE",
          successMessage: "分组已删除",
        })
      ).ok
    ) {
      await onReloadRegions();
      await onReloadAll?.();
    }
  };
  const xt = Ae && S;
  const At = !!(H_error || ee_error);
  const n = ue && (oe !== (I?.name ?? "") || ne !== (I?.description ?? ""));
  const l =
    rt &&
    xt &&
    JSON.stringify(qe) !==
      JSON.stringify(
        toProbeForm({
          ...q,
          ...K,
        }),
      );
  const v = () => {
    Me(null);
    if (xt) {
      Ge(
        toProbeForm({
          ...q,
          ...K,
        }),
      );
    } else if (!disabled) {
      ot(true);
    }
    Ve(true);
  };
  const x = useMemo(() => normalizeMtrOptions(q), [q]);
  const R = useMemo(() => normalizeMtrOptions(parseMtrForm(qe)), [qe]);
  const T = async () => {
    if (!xt || disabled || W) {
      n_2("探测调度与并发保护参数尚未读齐，请先重试读取后再保存", "warning");
      return;
    }
    const g = {};
    for (const N of PROBE_FIELDS) {
      const E = qe[N.key].trim();
      const ie = Number(E);
      if (E === "" || !Number.isFinite(ie) || !Number.isInteger(ie) || ie < N.min || ie > N.max) {
        const ce = N.label.replace(/（.*）/, "");
        n_2(`${ce}需为 ${N.min}–${N.max} 之间的整数`, "warning");
        return;
      }
      g[N.key] = ie;
    }
    Te(true);
    Me(null);
    try {
      const [N, E] = await Promise.allSettled([
        saveProbeSchedule({
          intervalSec: g.intervalSec,
          probeCount: g.probeCount,
          probeTimeoutSec: g.probeTimeoutSec,
          probeIntervalMs: g.probeIntervalMs,
        }),
        saveConcurrencySettings({
          max_concurrent_per_node: g.max_concurrent_per_node,
        }),
      ]);
      const ie = N.status === "fulfilled";
      const ce = E.status === "fulfilled";
      if (ie) {
        H.setData(N.value);
      }
      if (ce) {
        ee.setData(E.value);
      }
      if (ie && ce) {
        Ve(false);
        Me(null);
        n_2("探测调度与并发参数已保存", "success");
        return;
      }
      const Ye = await ot(); // 只读回当前值作对照，填的内容不动
      const Qe = (mn, jt, now, keys) => {
        if (mn.status === "fulfilled") {
          return {
            status: "saved",
          };
        }
        const zt = d_3(mn.reason, jt, {
          method: "PUT",
        });
        if (zt.kind === "unknown") {
          return {
            status: now && keys.every((key) => Number(now[key]) === g[key]) ? "saved" : "unknown",
          };
        }
        return {
          status: "failed",
          message: zt.message || "保存失败",
        };
      };
      const schedule = Qe(N, "保存探测调度参数", Ye.schedule, [
        "intervalSec",
        "probeCount",
        "probeTimeoutSec",
        "probeIntervalMs",
      ]);
      const concurrency = Qe(E, "保存并发保护参数", Ye.concurrency, ["max_concurrent_per_node"]);
      if (schedule.status === "saved" && concurrency.status === "saved") {
        Ve(false);
        n_2("探测调度与并发参数已保存", "success");
        return;
      }
      const en = saveResultMessage({
        schedule,
        concurrency,
        scheduleReloadOk: Ye.scheduleOk,
        concurrencyReloadOk: Ye.concurrencyOk,
      });
      Me(en);
      n_2(en.text, en.tone);
    } finally {
      Te(false);
    }
  };
  const f = async (g, action, E) => {
    if (!$e || at) {
      return;
    }
    p(true);
    const ie = await runWithToast(() => saveIspDisplayTargets(g), {
      action,
      method: "PUT",
      successMessage: E,
    });
    if (ie.ok) {
      He.setData(ie.value);
    }
    p(false);
  };
  const L = (key, N) => {
    if (!$e) {
      return;
    }
    const E = $e.global?.[key] ?? [];
    const ie = E.includes(N) ? E.filter((ce) => ce !== N) : [...E, N];
    f(
      {
        [key]: ie,
      },
      "保存三网展示目标",
      "三网展示目标已保存",
    );
  };
  const he = (g) => {
    const N =
      g === "all"
        ? {
            telecom: [],
            unicom: [],
            mobile: [],
          }
        : {
            [g]: [],
          };
    f(N, "恢复智能汇总", "已恢复智能汇总");
  };
  const me = async () => {
    const g = $e?.summary?.overriddenNodeCount ?? 0;
    if (
      await onConfirm({
        title: "清除全部单台三网锁定",
        message:
          g > 0
            ? `将清除 ${g} 台节点的单台三网锁定，恢复跟随全站默认配置。`
            : "所有单独锁定过三网目标的节点将恢复跟随全站默认配置。",
        confirmLabel: "全部恢复跟随全站",
        tone: "danger",
      })
    ) {
      p(true);
      try {
        const E = await runWithToast(() => clearIspLocks(), {
          action: "清除单台三网锁定",
          method: "POST",
          successMessage: "已恢复全部节点跟随全站",
        });
        if (E.ok) {
          if (Array.isArray(E.value?.targets) && Array.isArray(E.value?.nodes)) {
            He.setData(E.value);
          } else {
            He.reload();
          }
          Be(null);
          xe(null);
        }
      } finally {
        p(false);
      }
    }
  };
  const $t = async (g) => {
    xe(g);
    de(null);
    c(true);
    Ht({
      telecom: false,
      unicom: false,
      mobile: false,
    });
    const N = await runWithToast(() => getNodeIspConfig(g), {
      action: "读取节点三网配置",
      method: "GET",
    });
    if (N.ok) {
      Be(N.value);
      st({
        telecom: N.value.routeOverrides?.telecom || "",
        unicom: N.value.routeOverrides?.unicom || "",
        mobile: N.value.routeOverrides?.mobile || "",
      });
    } else {
      Be(null);
      de(N.error);
    }
    c(false);
  };
  const Pt = async (g, N) => {
    if (!Ce || Le) {
      return;
    }
    const Ce_sid = Ce.sid;
    _e(true);
    try {
      const ie = await runWithToast(() => saveNodeIspConfig(Ce_sid, g), {
        action: "保存节点三网锁定",
        method: "PUT",
        successMessage: N,
      });
      if (!ie.ok) {
        return;
      }
      if (Fe === Ce_sid || Ce?.sid === Ce_sid) {
        Be((ce) => {
          if (ce && ce.sid === Ce_sid) {
            return ie.value;
          }
          return ce;
        });
        st({
          telecom: ie.value.routeOverrides?.telecom || "",
          unicom: ie.value.routeOverrides?.unicom || "",
          mobile: ie.value.routeOverrides?.mobile || "",
        });
      }
      try {
        const ce = await getIspDisplayTargets();
        He.setData(ce);
      } catch {
        invalidateResources("monitor:settings:isp-targets");
        n_2("节点三网锁定已保存，但列表刷新失败", "warning");
      }
    } finally {
      _e(false);
    }
  };
  const ct = async (key, N) => {
    if (!Ce || Le) {
      return;
    }
    const E = Ce.overrides?.[key] ?? [];
    const ie = E.includes(N) ? E.filter((ce) => ce !== N) : [...E, N];
    await Pt(
      {
        [key]: ie,
      },
      "节点三网锁定已保存",
    );
  };
  const Ut = async (g) => {
    const N =
      g === "all"
        ? {
            telecom: [],
            unicom: [],
            mobile: [],
          }
        : {
            [g]: [],
          };
    await Pt(N, g === "all" ? "已恢复该节点全部运营商跟随全站" : "已恢复跟随全站");
  };
  const Lt = async (g) => {
    if (!it || gt) {
      return;
    }
    const E = wt.data ?? pt; // 没存上就退回保存过的值
    if (Object.keys(g).every((key) => g[key] === E[key])) {
      return; // 只是点进输入框又离开，没有改动
    }
    const N = {
      ...pt,
      ...g,
    };
    if ([N.maxCurves, N.tooltipLimit].some((n) => !Number.isInteger(n) || n < 0 || n > 50)) {
      n_2("曲线与提示上限须为 0–50 的整数", "error");
      return;
    }
    yt(N);
    Rt(true);
    // 只提交改的这一项，显示面板真正存下的
    const saved = await runWithToast(() => saveCurveSettings(g), {
      action: "保存曲线配置",
      method: "POST",
      successMessage: "曲线配置已保存",
    });
    if (saved.ok) {
      wt.setData(saved.value);
    } else {
      yt(E);
    }
    Rt(false);
  };
  const t = $e?.summary?.overriddenNodeCount ?? 0;
  const b = $e?.summary?.fallbackNodeCount ?? 0;
  const G = [
    t > 0 ? `${t} 台节点已单独锁定三网目标，不受全站修改覆盖` : "",
    b > 0 ? `${b} 台节点未绑定全站目标，已自动退回智能` : "",
  ]
    .filter(Boolean)
    .join("；");
  const O = !!($e && CARRIERS.some((g) => ($e.global?.[g.key]?.length ?? 0) > 0));
  const le = useMemo(() => {
    const g = Re.trim().toLowerCase();
    return ($e?.nodes ?? []).filter((N) => {
      if (
        g &&
        !N.name.toLowerCase().includes(g) &&
        !String(N.sid || "")
          .toLowerCase()
          .includes(g)
      ) {
        return false;
      }
      if (je === "override") {
        return !!N.hasOverride;
      }
      if (je === "fallback") {
        return !!N.hasFallback;
      }
      return true;
    });
  }, [$e?.nodes, Re, je]);
  const Se = (g) => (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {PROBE_FIELDS.filter((N) => N.group === g).map((N) => (
        <FormField label={N.label} hint={N.hint} htmlFor={N.id} key={N.id}>
          <NumberInput
            id={N.id}
            min={N.min}
            max={N.max}
            step={N.step}
            disabled={!xt || disabled || W}
            value={qe[N.key]}
            onChange={(E) =>
              Ge((ie) => ({
                ...ie,
                [N.key]: E.target.value,
              }))
            }
          />
        </FormField>
      ))}
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      <Card
        title="公开状态页"
        actions={
          <a
            href="/service-status"
            target="_blank"
            rel="noopener noreferrer"
            className="ds-button"
            data-size="sm"
          >
            <I_3 name="external-link" size="xs" />
            <span>查看状态页</span>
          </a>
        }
      >
        {k.error && !k.data && !V ? (
          <R_3 error={k.error} fallbackTitle="状态页设置读取失败" onRetry={() => void k.reload()} />
        ) : !k.data && !V ? (
          <CA_2 count={3} />
        ) : (
          <div className="flex flex-col gap-3">
            <div
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
              role="radiogroup"
              aria-label="公开状态页展示模式"
            >
              {[
                {
                  value: "site",
                  title: "跟随站点",
                  desc: "包含站点主导航、主题与页脚",
                },
                {
                  value: "standalone",
                  title: "独立单页",
                  desc: "独立页头与纯粹背景，适合对外分享",
                },
              ].map((g) => {
                const N = ae.service_status_page_mode === g.value;
                return (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={N}
                    disabled={re}
                    className="mon-mode-card"
                    data-selected={N ? "true" : undefined}
                    onClick={() =>
                      void It({
                        service_status_page_mode: g.value,
                      })
                    }
                    key={g.value}
                  >
                    <strong>{g.title}</strong>
                    <span className="mon-meta-text">{g.desc}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-2.5 text-13">
              <span className="inline-flex flex-wrap items-center gap-2">
                <span>在首页公开导航显示状态页入口</span>
                <a className="mon-link" href="/admin/personalization#nav-public">
                  前台导航设置
                </a>
                {ae.service_status_nav_mode === "admin" ? (
                  <span className="mon-meta-text">
                    现在是「仅管理员」：访客看不到入口，也打不开状态页。打开后所有人可见，关掉会恢复成「仅管理员」。
                  </span>
                ) : null}
              </span>
              <Switch
                checked={ae.service_status_show_in_home_nav}
                busy={re}
                onChange={(service_status_show_in_home_nav) =>
                  void It({
                    service_status_show_in_home_nav,
                  })
                }
                label="在首页公开导航显示状态页入口"
              />
            </div>
          </div>
        )}
      </Card>
      <Card
        title="监控目标分组"
        actions={
          <Button size="sm" icon="add" onClick={() => ht(null)}>
            新增分组
          </Button>
        }
      >
        {regions.length === 0 ? (
          <EmptyState
            title="尚未创建监控分组"
            size="compact"
            action={{
              label: "新增分组",
              onClick: () => ht(null),
            }}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {regions.map((g) => (
              <div className="mon-simple-row" key={g.id}>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <strong>{g.name}</strong>
                  {g.description ? <span className="mon-meta-text">{g.description}</span> : null}
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <Badge tone="neutral">
                    {vt.get(g.id) ?? 0}
                    {" 个目标"}
                  </Badge>
                  <Button size="sm" variant="ghost" onClick={() => ht(g)}>
                    编辑
                  </Button>
                  <Button size="sm" variant="ghost" tone="danger" onClick={() => void Tt(g)}>
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card
        title="探测调度与并发参数"
        actions={
          <>
            {At ? (
              <Button size="sm" icon="refresh" disabled={disabled} onClick={() => void ot(rt)}>
                重试读取
              </Button>
            ) : null}
            <Button
              size="sm"
              icon="adjust"
              disabled={!xt || disabled}
              tooltip={xt ? undefined : "需先读齐探测调度与并发保护两组配置后才可调整"}
              onClick={v}
            >
              调整参数
            </Button>
          </>
        }
      >
        <div
          className="flex flex-col gap-3"
          aria-busy={we || undefined}
          data-params-loading={we ? "true" : undefined}
        >
          {!we && At ? (
            <R_3
              error={H_error || ee_error}
              fallbackTitle={
                H_error && ee_error
                  ? "探测调度与并发保护参数读取失败"
                  : H_error
                    ? "探测调度参数读取失败"
                    : "并发保护参数读取失败"
              }
              onRetry={() => void ot(rt)}
              size="compact"
            />
          ) : null}
          <KeyValueGrid
            items={[
              {
                key: "period",
                label: "探测周期",
                value: we ? (
                  <span className="ds-skel-inline mon-settings-skel-kv-value" aria-hidden="true" />
                ) : (
                  <span className={nt ? "block ds-value-emerge" : undefined}>
                    {Ae
                      ? `每 ${q.intervalSec} 秒 · 单轮 ${q.probeCount} 次（间隔 ${q.probeIntervalMs} ms）· 超时 ${q.probeTimeoutSec} 秒`
                      : "—"}
                  </span>
                ),
              },
              {
                key: "concurrency",
                label: "并发保护上限",
                value: we ? (
                  <span
                    className="ds-skel-inline mon-settings-skel-kv-value mon-settings-skel-kv-short"
                    aria-hidden="true"
                  />
                ) : (
                  <span className={nt ? "block ds-value-emerge" : undefined}>
                    {S ? `单节点 ${K.max_concurrent_per_node}` : "—"}
                  </span>
                ),
              },
              {
                key: "budget",
                label: "单轮理论耗时",
                fullWidth: true,
                value: we ? (
                  <span
                    className="ds-skel-inline mon-settings-skel-kv-value mon-settings-skel-kv-mid"
                    aria-hidden="true"
                  />
                ) : (
                  <span className={nt ? "block ds-value-emerge" : undefined}>
                    {Ae
                      ? `约 ${x.estimatedSec} 秒`
                      : "—"}
                  </span>
                ),
              },
            ]}
          />
        </div>
      </Card>
      <Card
        title="三网展示目标"
        subtitle="指定首页三网视图里电信、联通、移动默认展示的监控目标；留空时按节点各自归属自动汇总"
        actions={
          <>
            <Button
              size="sm"
              disabled={!$e}
              onClick={() => {
                Be(null);
                xe(null);
                de(null);
                Xe("");
                ut(t > 0 ? "override" : "all");
                Ee(true);
              }}
            >
              {t > 0 ? `单台锁定 (${t})` : "单台锁定"}
            </Button>
            {O ? (
              <Button size="sm" variant="ghost" disabled={at} onClick={() => he("all")}>
                全部恢复智能
              </Button>
            ) : null}
          </>
        }
      >
        {Ie ? (
          <div className="flex flex-col gap-2" aria-busy="true" data-isp-loading="true">
            {CARRIERS.map((g) => (
              <div className="mon-isp-row flex flex-col gap-2 p-2.5" key={g.key}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <strong>{g.label}</strong>
                    <span
                      className="ds-skel-inline mon-settings-skel-badge"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5" aria-hidden="true">
                  <span className="ds-skel-inline mon-settings-skel-chip" data-shape="control" />
                  <span
                    className="ds-skel-inline mon-settings-skel-chip mon-settings-skel-chip-wide"
                    data-shape="control"
                  />
                  <span
                    className="ds-skel-inline mon-settings-skel-chip mon-settings-skel-chip-short"
                    data-shape="control"
                  />
                </div>
              </div>
            ))}
          </div>
        ) : He_error ? (
          <R_3
            error={He_error}
            fallbackTitle="读取三网展示目标失败"
            onRetry={() => void qt()}
            size="compact"
          />
        ) : !$e || $e.targets.length === 0 ? (
          <div className={Ze ? "ds-value-emerge" : undefined}>
            <EmptyState title="当前无可用 TCP / Ping 目标" size="compact" />
          </div>
        ) : (
          <div className={`flex flex-col gap-2${Ze ? " ds-value-emerge" : ""}`}>
            {CARRIERS.map((g) => {
              const N = $e.global?.[g.key] ?? [];
              const E = new Set(N);
              const ie = $e.targets.filter((Qe) => !Qe.isDualCompanion && Qe.isp === g.key);
              const ce = $e.targets.filter(
                (Qe) => (!Qe.isDualCompanion || E.has(String(Qe.id))) && Qe.isp !== g.key,
              );
              const Ye = $[g.key] || ce.some((Qe) => E.has(String(Qe.id)));
              return (
                <div className="mon-isp-row flex flex-col gap-2 p-2.5" key={g.key}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <strong>{g.label}</strong>
                      <Badge tone={N.length > 0 ? "accent" : "neutral"}>
                        {N.length > 0 ? `全站已指定 ${N.length} 个` : "智能汇总"}
                      </Badge>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      {ce.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            j((Qe) => ({
                              ...Qe,
                              [g.key]: !Qe[g.key],
                            }))
                          }
                        >
                          {Ye ? "收起其他目标" : `其他目标 (${ce.length})`}
                        </Button>
                      ) : null}
                      {N.length > 0 ? (
                        <Button size="sm" variant="ghost" onClick={() => he(g.key)}>
                          恢复智能
                        </Button>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ie.length > 0 ? (
                      ie.map((Qe) => (
                        <Button
                          size="sm"
                          disabled={at}
                          aria-pressed={E.has(String(Qe.id))}
                          tooltip={Qe.host ? `${Qe.name}（${Qe.host}）` : Qe.name}
                          onClick={() => L(g.key, String(Qe.id))}
                          key={Qe.id}
                        >
                          {Qe.name}
                        </Button>
                      ))
                    ) : (
                      <span className="mon-meta-text">无归属为{g.label}的目标</span>
                    )}
                    {Ye
                      ? ce.map((Qe) => (
                          <Button
                            size="sm"
                            disabled={at}
                            aria-pressed={E.has(String(Qe.id))}
                            tooltip={Qe.host ? `${Qe.name}（${Qe.host}）` : Qe.name}
                            onClick={() => L(g.key, String(Qe.id))}
                            key={Qe.id}
                          >
                            {Qe.ispLabel ? `${Qe.name} · ${Qe.ispLabel}` : Qe.name}
                          </Button>
                        ))
                      : null}
                  </div>
                </div>
              );
            })}
            <div className="mon-isp-row flex flex-wrap items-center justify-between gap-2 p-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium">回程线路多探针自动择优</div>
                <p className="mon-meta-text">
                  同一运营商有多条有效 MTR 快照时，优先展示品质更高的线路（如 CN2 GIA 优于
                  163）；关闭则始终显示最新一次快照
                </p>
              </div>
              <Switch
                label="回程线路多探针自动择优"
                checked={$e.routePolicy?.preferBest !== false}
                disabled={at}
                onChange={(preferBest) =>
                  void f(
                    {
                      routePolicy: {
                        preferBest,
                      },
                    },
                    "保存三网线路择优策略",
                    preferBest ? "已开启多线路自动择优" : "已切换为取最新快照",
                  )
                }
              />
            </div>
            {G ? (
              <Banner
                tone={b > 0 ? "warning" : "info"}
                actions={
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        Be(null);
                        ut(b > 0 ? "fallback" : t > 0 ? "override" : "all");
                        Ee(true);
                      }}
                    >
                      查看节点
                    </Button>
                    {t > 0 ? (
                      <Button size="sm" variant="ghost" tone="danger" disabled={at} onClick={() => void me()}>
                        全部恢复跟随全站
                      </Button>
                    ) : null}
                  </>
                }
              >
                {G}
              </Banner>
            ) : null}
          </div>
        )}
        <p className="mon-meta-text mt-3">
          首页默认展示综合还是三网视图可在{" "}
          <a className="mon-link" href="/admin/personalization">
            个性化 › 服务器列表
          </a>{" "}
          切换；三网展示目标属于监控配置，不受「恢复默认外观」影响
        </p>
      </Card>
      <Card title="网络质量曲线配置" subtitle="控制网络质量图表默认显示的曲线数量、排序方式与节点范围">
        {wt_error && !it ? (
          <R_3 error={wt_error} fallbackTitle="读取曲线配置失败" onRetry={() => void qt()} size="compact" />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField
              label="图表曲线上限（0 为不限制）"
              hint="单张网络质量图表默认最多同时展示的曲线条数，超出部分按下方优先级筛选"
              htmlFor="mon-nq-max-curves"
            >
              <NumberInput
                id="mon-nq-max-curves"
                min={0}
                step={1}
                disabled={!it || gt}
                value={String(pt.maxCurves)}
                onChange={(g) =>
                  yt((N) => ({
                    ...N,
                    maxCurves: Number(g.target.value) || 0,
                  }))
                }
                onBlur={() =>
                  void Lt({
                    maxCurves: pt.maxCurves,
                  })
                }
              />
            </FormField>
            <FormField
              label="曲线优先级"
              hint="曲线数量超过上限时优先保留的排序方式"
              htmlFor="mon-nq-priority"
            >
              <Select
                id="mon-nq-priority"
                ariaLabel="曲线优先级"
                disabled={!it || gt}
                value={pt.curvePriority}
                options={CURVE_PRIORITY_OPTIONS}
                onChange={(curvePriority) =>
                  void Lt({
                    curvePriority,
                  })
                }
              />
            </FormField>
            <FormField label="悬停提示上限（0 为不限制）" htmlFor="mon-nq-tooltip-limit">
              <NumberInput
                id="mon-nq-tooltip-limit"
                min={0}
                step={1}
                disabled={!it || gt}
                value={String(pt.tooltipLimit)}
                onChange={(g) =>
                  yt((N) => ({
                    ...N,
                    tooltipLimit: Number(g.target.value) || 0,
                  }))
                }
                onBlur={() =>
                  void Lt({
                    tooltipLimit: pt.tooltipLimit,
                  })
                }
              />
            </FormField>
            <FormField label="网络质量页默认节点范围" htmlFor="mon-nq-scope">
              <Select
                id="mon-nq-scope"
                ariaLabel="网络质量页默认节点范围"
                disabled={!it || gt}
                value={pt.defaultNodeScope}
                options={NQ_SCOPE_OPTIONS}
                onChange={(g) =>
                  void Lt({
                    defaultNodeScope: g === "online" ? "online" : "all",
                  })
                }
              />
            </FormField>
          </div>
        )}
      </Card>
      <Drawer
        open={ue}
        title={I ? "编辑分组" : "新增分组"}
        size="normal"
        busy={D}
        dirty={n}
        onClose={() => X(false)}
        footer={
          <FormDrawerFooter
            busy={D}
            submitLabel="保存分组"
            onCancel={() => X(false)}
            onSubmit={() => void Wt()}
          />
        }
      >
        <div className="flex flex-col gap-3.5">
          <FormField label="分组名称" htmlFor="mon-region-name" required>
            <Input
              id="mon-region-name"
              maxLength={64}
              value={oe}
              onChange={(g) => J(g.target.value)}
              placeholder="例如：华南电信、海外线路"
            />
          </FormField>
          <FormField label="分组说明" htmlFor="mon-region-desc">
            <Textarea
              id="mon-region-desc"
              rows={3}
              value={ne}
              onChange={(g) => U(g.target.value)}
              placeholder="可选"
            />
          </FormField>
        </div>
      </Drawer>
      <Drawer
        open={rt}
        title="探测调度与并发参数"
        size="wide"
        busy={W}
        dirty={l}
        onClose={() => Ve(false)}
        footer={
          <FormDrawerFooter
            left={<span className="mon-meta-text">保存后对下一轮调度生效</span>}
            busy={W}
            submitDisabled={!xt || disabled || W}
            submitLabel="保存参数"
            onCancel={() => Ve(false)}
            onSubmit={() => void T()}
          />
        }
      >
        <div className="flex flex-col gap-3.5">
          {xt ? null : (
            <R_3
              error={H_error || ee_error || new Error("配置尚未读齐")}
              fallbackTitle={
                At
                  ? "探测调度或并发保护参数读取失败，读齐前禁止编辑与保存"
                  : "正在等待探测调度与并发保护参数读齐"
              }
              onRetry={() => void ot(true)}
              size="compact"
            />
          )}
          {ke ? (
            <Banner className="mon-health-strip" tone={ke.tone === "error" ? "danger" : "warning"}>
              <span className="inline-flex flex-wrap items-center gap-2">
                <Badge tone={ke.tone === "error" ? "danger" : "warning"} dot>
                  {ke.badge}
                </Badge>
                <span>{ke.text}</span>
              </span>
            </Banner>
          ) : null}
          {Se("schedule")}
          <KeyValueGrid
            items={[
              {
                key: "est",
                label: "单轮理论耗时",
                value: xt ? `${R.estimatedSec} 秒` : "—",
              },
              {
                key: "passive",
                label: "被动请求等待窗口",
                value: xt ? `${R.passiveTimeoutSec} 秒` : "—",
              },
            ]}
          />
          {xt && R.overInterval ? (
            <Banner tone="danger">单轮理论耗时接近或超过调度间隔，可能导致轮次重叠</Banner>
          ) : null}
          {Se("concurrency")}
        </div>
      </Drawer>
      <Drawer
        open={open}
        title="单台节点三网锁定"
        size="wide"
        onClose={() => {
          Ee(false);
          Be(null);
          xe(null);
          de(null);
        }}
        footer={
          <FormDrawerFooter
            left={
              t > 0 ? (
                <Button size="sm" tone="danger" disabled={at || Le} onClick={() => void me()}>
                  全部恢复跟随全站
                </Button>
              ) : undefined
            }
            cancelLabel="关闭"
            onCancel={() => {
              Ee(false);
              Be(null);
              xe(null);
              de(null);
            }}
          />
        }
      >
        <div className="flex flex-col gap-3.5">
          {r ? (
            <div className="flex flex-col gap-3" aria-busy="true">
              <span className="ds-skel-inline mon-settings-skel-node-head" aria-hidden="true" />
              {CARRIERS.map((g) => (
                <div className="mon-isp-row flex flex-col gap-2 p-2.5" key={g.key}>
                  <span className="inline-flex items-center gap-1.5">
                    <strong>{g.label}</strong>
                    <span
                      className="ds-skel-inline mon-settings-skel-badge"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                  </span>
                  <div className="flex flex-wrap gap-1.5" aria-hidden="true">
                    <span className="ds-skel-inline mon-settings-skel-chip" data-shape="control" />
                    <span
                      className="ds-skel-inline mon-settings-skel-chip mon-settings-skel-chip-wide"
                      data-shape="control"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : B && Fe ? (
            <div className="flex flex-col gap-3">
              <R_3
                error={B}
                fallbackTitle="读取节点三网配置失败"
                onRetry={() => void $t(Fe)}
                size="compact"
              />
              <div>
                <Button
                  size="sm"
                  onClick={() => {
                    xe(null);
                    de(null);
                  }}
                >
                  返回节点列表
                </Button>
              </div>
            </div>
          ) : Ce ? (
            (() => {
              const g = Array.isArray(Ce.availableTargets) ? Ce.availableTargets : [];
              const N = Ce.hasOverride || CARRIERS.some((E) => (Ce.overrides?.[E.key]?.length ?? 0) > 0);
              return (
                <div className={`flex flex-col gap-3${w ? " ds-value-emerge" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{Ce.name || Ce.sid}</strong>
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      {N ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          tone="danger"
                          disabled={Le}
                          onClick={() => void Ut("all")}
                        >
                          本机全部恢复跟随
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        onClick={() => {
                          Be(null);
                          xe(null);
                          de(null);
                        }}
                      >
                        返回节点列表
                      </Button>
                    </div>
                  </div>
                  {g.length === 0 ? (
                    <EmptyState title="该节点暂无可用 TCP / Ping 监控目标" size="compact" />
                  ) : (
                    CARRIERS.map((E) => {
                      const ie = Ce.overrides?.[E.key] ?? [];
                      const ce = new Set(ie.map(String));
                      const Ye = Ce.effective?.[E.key];
                      const Qe = ie.length > 0 ? "override" : Ye?.source || "auto";
                      const en = sourceBadge(Qe);
                      const mn = Ce.globalNames?.[E.key] ?? [];
                      const jt =
                        ie.length > 0
                          ? `已为此节点锁定 ${ie.length} 个目标`
                          : Ye?.source === "fallback"
                            ? `全站目标未绑定到此节点，已退回智能（${(Ye.targetNames ?? []).join("、") || "无"}）`
                            : mn.length > 0
                              ? `当前跟随全站（${mn.join("、")}）`
                              : "当前按节点可用目标智能汇总";
                      const zt = g.filter((Ke) => !Ke.isDualCompanion && Ke.isp === E.key);
                      const tn = g.filter(
                        (Ke) => (!Ke.isDualCompanion || ce.has(String(Ke.id))) && Ke.isp !== E.key,
                      );
                      const Yt = bt[E.key] || tn.some((Ke) => ce.has(String(Ke.id)));
                      return (
                        <div className="mon-isp-row flex flex-col gap-2 p-2.5" key={E.key}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <strong>{E.label}</strong>
                              <Badge tone={en.tone}>{en.label}</Badge>
                              <span className="mon-meta-text">{jt}</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              {tn.length > 0 ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    Ht((Ke) => ({
                                      ...Ke,
                                      [E.key]: !Ke[E.key],
                                    }))
                                  }
                                >
                                  {Yt ? "收起其他目标" : `其他目标 (${tn.length})`}
                                </Button>
                              ) : null}
                              {ie.length > 0 ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={Le}
                                  onClick={() => void Ut(E.key)}
                                >
                                  恢复跟随全站
                                </Button>
                              ) : null}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {zt.length > 0 ? (
                              zt.map((Ke) => (
                                <Button
                                  size="sm"
                                  disabled={Le}
                                  aria-pressed={ce.has(String(Ke.id))}
                                  tooltip={Ke.host ? `${Ke.name}（${Ke.host}）` : Ke.name}
                                  onClick={() => void ct(E.key, String(Ke.id))}
                                  key={Ke.id}
                                >
                                  {Ke.name}
                                </Button>
                              ))
                            ) : (
                              <span className="mon-meta-text">无同运营商目标</span>
                            )}
                            {Yt
                              ? tn.map((Ke) => (
                                  <Button
                                    size="sm"
                                    disabled={Le}
                                    aria-pressed={ce.has(String(Ke.id))}
                                    tooltip={Ke.host ? `${Ke.name}（${Ke.host}）` : Ke.name}
                                    onClick={() => void ct(E.key, String(Ke.id))}
                                    key={Ke.id}
                                  >
                                    {Ke.ispLabel ? `${Ke.name} · ${Ke.ispLabel}` : Ke.name}
                                  </Button>
                                ))
                              : null}
                          </div>
                          {(() => {
                            const Ke = Ce.routeOverrides?.[E.key] || null;
                            const Gt = Ce.routeEffective?.[E.key] || null;
                            const vn = Ce.routePresets?.[E.key] ?? M_2.presetsForCarrier(E.key);
                            const Dt = z[E.key] ?? "";
                            return (
                              <div className="mt-1 flex flex-col gap-1.5 border-t border-[var(--divider-color)] pt-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="inline-flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-medium text-[var(--secondary-text-color)]">
                                      回程线路
                                    </span>
                                    {Gt ? (
                                      <>
                                        <Badge tone={Gt.source === "manual" ? "accent" : "neutral"}>
                                          {Gt.label}
                                        </Badge>
                                        <span className="mon-meta-text">
                                          {Gt.source === "manual"
                                            ? "手动指定"
                                            : Gt.source === "auto-best"
                                              ? `自动择优（${Gt.candidates?.length ?? 0} 条）`
                                              : "MTR 自动识别"}
                                        </span>
                                      </>
                                    ) : (
                                      <span className="mon-meta-text">暂未识别</span>
                                    )}
                                  </span>
                                  {Ke ? (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={Le}
                                      onClick={() =>
                                        void Pt(
                                          {
                                            routes: {
                                              [E.key]: null,
                                            },
                                          },
                                          `已恢复${E.label}线路自动识别`,
                                        )
                                      }
                                    >
                                      恢复自动
                                    </Button>
                                  ) : null}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {vn.slice(0, 6).map((ln) => {
                                    const xn = Ke === ln;
                                    return (
                                      <Button
                                        size="sm"
                                        disabled={Le}
                                        aria-pressed={xn}
                                        onClick={() =>
                                          void Pt(
                                            {
                                              routes: {
                                                [E.key]: xn ? null : ln,
                                              },
                                            },
                                            xn
                                              ? `已恢复${E.label}线路自动识别`
                                              : `已指定${E.label}线路为 ${ln}`,
                                          )
                                        }
                                        key={ln}
                                      >
                                        {ln}
                                      </Button>
                                    );
                                  })}
                                  <div className="flex items-center gap-1.5">
                                    <Input
                                      className="w-32"
                                      maxLength={12}
                                      value={Dt}
                                      onChange={(ln) =>
                                        st((xn) => ({
                                          ...xn,
                                          [E.key]: ln.target.value,
                                        }))
                                      }
                                      placeholder="自定义（限12字）"
                                      aria-label={`${E.label}自定义线路名称`}
                                    />
                                    <Button
                                      size="sm"
                                      disabled={Le || Dt.trim() === (Ke ?? "")}
                                      onClick={() =>
                                        void Pt(
                                          {
                                            routes: {
                                              [E.key]: Dt.trim() || null,
                                            },
                                          },
                                          Dt.trim()
                                            ? `已保存${E.label}线路名称`
                                            : `已恢复${E.label}线路自动识别`,
                                        )
                                      }
                                    >
                                      应用
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })()
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input
                  type="search"
                  className="max-w-xs flex-1"
                  value={Re}
                  onChange={(g) => Xe(g.target.value)}
                  placeholder="搜索节点名称或 ID"
                  aria-label="搜索单台锁定节点"
                />
                <SegmentedControl
                  ariaLabel="筛选节点锁定状态"
                  value={je}
                  options={LOCK_FILTER_OPTIONS}
                  onChange={ut}
                />
              </div>
              <span className="mon-meta-text">{`显示 ${le.length} / ${$e?.nodes?.length ?? 0} 台节点（已锁定 ${t} 台，已退回智能 ${b} 台）`}</span>
              {le.length === 0 ? (
                <EmptyState title="没有匹配的节点" size="compact" />
              ) : (
                <div className="flex flex-col gap-2">
                  {le.map((g) => (
                    <div className="mon-simple-row items-start" key={g.sid}>
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{g.name}</strong>
                          <span className="mon-meta-text">
                            {g.hasOverride ? "已单独锁定" : g.hasFallback ? "部分退回智能" : "跟随全站"}
                          </span>
                        </div>
                        {g.effective ? (
                          <div className="flex flex-wrap gap-1.5">
                            {CARRIERS.map((N) => {
                              const E = g.effective?.[N.key];
                              const ie = sourceBadge(E?.source);
                              const ce = E?.targetNames?.length ? E.targetNames.join("、") : "暂无可用目标";
                              const Ye = g.routeEffective?.[N.key]?.label;
                              const Qe = Ye
                                ? `${N.label} [${Ye}] · ${ie.label}：${ce}`
                                : `${N.label} · ${ie.label}：${ce}`;
                              const en =
                                E?.source === "fallback" && E.requestedTargetNames?.length
                                  ? `全站指定的 ${E.requestedTargetNames.join("、")} 未绑定到该节点，已退回智能：${ce}`
                                  : `${N.label}${Ye ? ` (${Ye})` : ""}（${ie.label}）：${ce}`;
                              return (
                                <Badge tone={ie.tone} data-tooltip={en} key={N.key}>
                                  {Qe}
                                </Badge>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                      <Button size="sm" onClick={() => void $t(g.sid)}>
                        调整锁定
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </Drawer>
    </div>
  );
}
const METHOD_LABELS = {
  tcping: "TCP 端口",
  ping: "Ping",
  http: "HTTP 服务",
  mtr: "MTR 路由",
  streaming: "流媒体",
};
const METHOD_SHORT = {
  tcping: "TCP",
  ping: "Ping",
  http: "HTTP",
  mtr: "MTR 路由",
  streaming: "流媒体",
};
const INTERVAL_LABELS = {
  hourly: "每小时",
  daily: "每天",
  weekly: "每周",
};
function statusTone(a) {
  switch (a) {
    case "online":
      return "success";
    case "warning":
      return "warning";
    case "offline":
      return "danger";
    default:
      return "neutral";
  }
}
function scopeLabel({ scope }, groupNameMap) {
  if (!scope || scope.mode === "all") {
    return "全部节点";
  }
  if (scope.mode === "sids") {
    return "指定节点";
  }
  const u = [];
  for (const C of scope.groupIds || []) {
    u.push(groupNameMap.get(String(C)) || String(C));
  }
  for (const C of scope.tags || []) {
    u.push(`#${C}`);
  }
  for (const C of scope.countries || []) {
    u.push(String(C).toUpperCase());
  }
  if (u.length) {
    if (u.length <= 2) {
      return u.join(" / ");
    }
    return `${u.slice(0, 2).join(" / ")} +${u.length - 2}`;
  }
  return "动态范围";
}
function bindingSummary(a) {
  if (!a.length) {
    return {
      label: "未绑定",
      count: 0,
    };
  }
  const d = new Set(a.map((u) => bindingModeOf(u)));
  const i = a.reduce((acc, item) => {
    const h = Number(item.runtime_node_count ?? item.binding_node_count ?? 0);
    if (h > acc) {
      return h;
    }
    return acc;
  }, 0);
  if (d.size === 1) {
    const u = Array.from(d)[0];
    switch (u) {
      case "all":
        return {
          label: "全部节点",
          count: i,
        };
      case "online":
        return {
          label: "在线节点",
          count: i,
        };
      default:
        return {
          label: "指定节点",
          count: i,
        };
    }
  }
  return {
    label: "混合范围",
    count: i,
  };
}
function displayHost(a) {
  const d = String(a || "").trim();
  if (!d) {
    return "";
  }
  if (d.startsWith("[")) {
    const u = d.match(/^\[([^\]]+)\](?::\d+)?$/);
    if (u) {
      return u[1].trim();
    }
    return d;
  }
  if ((d.match(/:/g) || []).length > 1) {
    return d;
  }
  return d.replace(/:(\d+)$/, "");
}
function targetView(rawTarget, type) {
  const i = displayStatusOf(rawTarget);
  const u = type === "http";
  const C = u ? parseJsonObject(rawTarget.probe_config) : null;
  const h = u ? C?.enabled !== false : true;
  const k =
    type === "tcping" && rawTarget.port
      ? rawTarget.host.includes(":") && !rawTarget.host.startsWith("[")
        ? `[${rawTarget.host}]:${rawTarget.port}`
        : `${rawTarget.host}:${rawTarget.port}`
      : rawTarget.host;
  const host = u ? C?.url || rawTarget.host : k;
  let metric = "检测中";
  if (u && !h) {
    metric = "已暂停";
  } else if (u) {
    const ae = [];
    if (rawTarget.display_text) {
      ae.push(rawTarget.display_text);
    }
    const re = formatMs(rawTarget.latest_avg_time);
    if (re !== "—") {
      ae.push(re);
    }
    metric = ae.join(" · ") || "检测中";
  } else {
    const ae = formatMs(rawTarget.latest_avg_time);
    const re = formatPercentAuto(rawTarget.latest_success_rate);
    if (ae !== "—" || re !== "—") {
      const F =
        rawTarget.latest_success_rate != null && Number.isFinite(Number(rawTarget.latest_success_rate))
          ? Math.max(0, (1 - Number(rawTarget.latest_success_rate)) * 100)
          : null;
      const ue = F == null ? re : F === 0 ? "0%" : F < 0.1 ? "<0.1%" : `${F.toFixed(1)}%`;
      metric = `${ae} · 丢包 ${ue}`;
    }
  }
  return {
    id: String(rawTarget.id),
    label: rawTarget.name || rawTarget.host,
    host,
    port: rawTarget.port,
    statusTone: u && !h ? "neutral" : statusTone(i),
    metric,
    enabled: h,
    alwaysOn: !u,
    rawTarget,
  };
}
function statusCounts(a, type) {
  let i = 0;
  let u = 0;
  let C = 0;
  let h = 0;
  let k = 0;
  let V = 0;
  let P = 0;
  let ae = 0;
  let re = "";
  for (const X of a) {
    if (type === "http" && parseJsonObject(X.probe_config).enabled === false) {
      h += 1;
      continue;
    }
    const A = displayStatusOf(X);
    switch (A) {
      case "online":
        i += 1;
        break;
      case "warning":
        u += 1;
        if (!re) {
          re = `${X.name} · ${X.display_text || X.failure_message || "异常"}`;
        }
        break;
      default:
        if (A === "offline") {
          C += 1;
          if (!re) {
            re = `${X.name} · ${X.display_text || X.failure_message || "失败"}`;
          }
        }
    }
    if (
      X.latest_avg_time != null &&
      Number.isFinite(Number(X.latest_avg_time)) &&
      Number(X.latest_avg_time) > 0
    ) {
      k += Number(X.latest_avg_time);
      V += 1;
    }
    if (X.latest_success_rate != null && Number.isFinite(Number(X.latest_success_rate))) {
      P += Number(X.latest_success_rate);
      ae += 1;
    }
  }
  const F = u + C;
  if (type === "http") {
    const X = C > 0 ? "danger" : u > 0 ? "warning" : i > 0 ? "success" : "neutral";
    const primary =
      F > 0 ? `正常 ${i} · 异常 ${F}` : i > 0 ? `正常 ${i} 项` : h === a.length ? "已暂停" : "检测中";
    const secondary = re || (h > 0 ? `已暂停 ${h} 项` : `共 ${a.length} 项服务`);
    return {
      tone: X,
      primary,
      secondary,
    };
  }
  const ue = C > 0 ? "danger" : u > 0 ? "warning" : i > 0 ? "success" : "neutral";
  if (V > 0) {
    const X = Math.round(k / V);
    const I = ae > 0 ? Math.max(0, (1 - P / ae) * 100) : null;
    const A = I == null ? "" : ` · 丢包 ${I === 0 ? "0%" : I < 0.1 ? "<0.1%" : `${I.toFixed(1)}%`}`;
    return {
      tone: ue,
      primary: `${X} ms${A}`,
      secondary: F > 0 ? `异常 ${F} 项 · ${re}` : `${a.length} 项运行正常`,
    };
  }
  return {
    tone: ue,
    primary: F > 0 ? `正常 ${i} · 异常 ${F}` : "检测中",
    secondary: re || `共 ${a.length} 项`,
  };
}
// 路由目标在各台节点里最差的状态 → 圆点颜色；还没有结果的是灰点
const ROUTE_TONES = {
  ok: "success",
  warn: "warning",
  err: "danger",
};
function buildSchemeRows({
  targets,
  regions,
  mtrPolicies,
  streamingNodes,
  streamingGroups,
  streamingPluginEnabled,
  groupNameMap = new Map(),
  intervalSec = 60,
}) {
  const ae = [];
  const re = new Map(regions.map((I) => [String(I.id), I.name]));
  for (const mtrPolicy of mtrPolicies) {
    const A = mtrPolicy.healthSummary || {
      ok: 0,
      warn: 0,
      err: 0,
      noResult: 0,
      changed30d: 0,
    };
    const oe = (A.err || 0) + (A.warn || 0);
    const healthTone = mtrPolicy.enabled
      ? A.err > 0
        ? "danger"
        : A.warn > 0
          ? "warning"
          : A.ok > 0
            ? "success"
            : "neutral"
      : "neutral";
    const ne = [];
    if (mtrPolicy.enabled) {
      if (A.ok > 0 || oe > 0) {
        ne.push(`正常 ${A.ok}`);
        if (oe > 0) {
          ne.push(`异常 ${oe}`);
        }
      } else {
        ne.push(`待测 ${A.noResult || mtrPolicy.matchedNodeCount || 0}`);
      }
    } else {
      ne.push("已暂停");
    }
    const U = [];
    if (mtrPolicy.enabled && A.noResult > 0 && (A.ok > 0 || oe > 0)) {
      U.push(`待测 ${A.noResult}`);
    }
    if (A.changed30d > 0) {
      U.push(`30天变更 ${A.changed30d}`);
    }
    if (mtrPolicy.enabled && mtrPolicy.failReason) {
      U.unshift(mtrPolicy.failReason);
    }
    if (!U.length) {
      U.push(`${mtrPolicy.targetCount || mtrPolicy.targets.length} 个检测目标`);
    }
    ae.push({
      id: `mtr:${mtrPolicy.id}`,
      kind: "mtr",
      method: "mtr",
      name: mtrPolicy.name,
      enabled: !!mtrPolicy.enabled,
      cadence: `${INTERVAL_LABELS[mtrPolicy.intervalType] || mtrPolicy.intervalType} · ${mtrPolicy.mtrCount} 次`,
      scopeLabel: scopeLabel(mtrPolicy, groupNameMap),
      nodeCount: Number(mtrPolicy.matchedNodeCount || 0),
      healthTone,
      healthPrimary: ne.join(" · "),
      healthSecondary: U.join(" · "),
      targets: (mtrPolicy.targets || []).map((D, ve) => ({
        id: `${mtrPolicy.id}:t:${ve}`,
        label: D.label || D.host,
        host: D.host,
        statusTone:
          (mtrPolicy.enabled &&
            ROUTE_TONES[mtrPolicy.targetHealth?.[`${D.host}|${D.addressFamily || "auto"}`]]) ||
          "neutral",
        metric: D.addressFamily === "ipv6" ? "IPv6" : D.addressFamily === "ipv4" ? "IPv4" : "自动",
        enabled: !!mtrPolicy.enabled,
        alwaysOn: true,
      })),
      mtrPolicy,
    });
  }
  const F = groupDualTargets([...targets]);
  const map = new Map();
  const map_1 = new Map();
  for (const I of F) {
    const A = testTypeOf(I);
    const oe = String(I.region_id || "");
    const J = `${oe}::${A}`;
    let ne = map.get(J);
    if (!ne) {
      ne = {
        regionId: oe,
        type: A,
        items: [],
      };
      map.set(J, ne);
    }
    ne.items.push(I);
    let U = map_1.get(oe);
    if (!U) {
      U = new Set();
      map_1.set(oe, U);
    }
    U.add(A);
  }
  for (const [I, A] of map.entries()) {
    const { regionId, type, items } = A;
    const groupName = re.get(regionId) || "";
    const D = type === "http";
    const ve = D && items.some((te) => parseJsonObject(te.probe_config).publicStatusEnabled);
    const H = type === "tcping" && items.some((te) => !!te.dual_companion);
    const cadence = `每 ${intervalSec} 秒${ve ? " · 状态页公开" : H ? " · 双栈" : ""}`;
    if (items.length === 1) {
      const te = items[0];
      const q = targetView(te, type);
      const K = bindingSummary([te]);
      const Ae = statusCounts([te], type);
      ae.push({
        id: `target:${te.id}`,
        kind: "target-single",
        method: type,
        name: te.name || te.host,
        groupName,
        regionId,
        enabled: q.enabled,
        alwaysOn: !D,
        cadence,
        scopeLabel: K.label,
        nodeCount: K.count,
        healthTone: q.statusTone,
        healthPrimary: q.metric,
        healthSecondary: groupName ? `分组「${groupName}」` : Ae.secondary,
        targets: [q],
        rawTargets: [te],
      });
    } else {
      const te = (map_1.get(regionId)?.size || 0) > 1;
      const q = groupName || "默认分组";
      const name = te ? `${q} · ${METHOD_SHORT[type]}` : q;
      const Ae = items.map((fe) => targetView(fe, type));
      const S = bindingSummary(items);
      const ze = statusCounts(items, type);
      const se = D ? Ae.some((fe) => fe.enabled) : true;
      ae.push({
        id: `group:${I}`,
        kind: "target-group",
        method: type,
        name,
        groupName,
        regionId,
        enabled: se,
        alwaysOn: !D,
        cadence,
        scopeLabel: S.label,
        nodeCount: S.count,
        healthTone: ze.tone,
        healthPrimary: ze.primary,
        healthSecondary: ze.secondary,
        targets: Ae,
        rawTargets: items,
      });
    }
  }
  if (streamingPluginEnabled) {
    const I = new Map(streamingGroups.map((ne, U) => [String(ne.id), U]));
    const A = new Map();
    for (const ne of streamingNodes) {
      if (!ne.plan || !Array.isArray(ne.plan.groups) || ne.plan.groups.length === 0) {
        continue;
      }
      const U = String(ne.plan.cronExpr || "0 */6 * * *").trim();
      const groups = Array.from(new Set(ne.plan.groups.map(String))).sort((ee, pe) => {
        const te = I.has(ee) ? I.get(ee) : Number.MAX_SAFE_INTEGER;
        const q = I.has(pe) ? I.get(pe) : Number.MAX_SAFE_INTEGER;
        if (te !== q) {
          return te - q;
        }
        return ee.localeCompare(pe);
      });
      const ve = `${U}::${groups.join(",")}`;
      let H = A.get(ve);
      if (!H) {
        H = {
          cronExpr: U,
          groups,
          nodes: [],
        };
        A.set(ve, H);
      }
      H.nodes.push(ne);
    }
    const oe = A.size;
    let J = 0;
    for (const [ne, U] of A.entries()) {
      J += 1;
      const D = cronLabel(U.cronExpr);
      const ve = U.nodes.filter((q) => q.plan?.enabled).length;
      const H = U.nodes.filter(
        (q) => !q.supported || q.excluded || q.ipv6UpgradeRequired || q.lastAttempt?.status === "failed",
      ).length;
      const ee = Math.max(0, U.nodes.length - H);
      const pe = ve > 0;
      const te = U.groups.map((q) => groupScopeLabel([q], streamingGroups));
      ae.push({
        id: `streaming:${ne}`,
        kind: "streaming-group",
        method: "streaming",
        name: oe === 1 ? "流媒体自动巡检" : `流媒体巡检 ${J}（${D}）`,
        enabled: pe,
        cadence: D,
        scopeLabel: U.nodes.length === 1 ? U.nodes[0].name : "已配置节点",
        nodeCount: U.nodes.length,
        healthTone: pe ? (H > 0 ? "warning" : "success") : "neutral",
        healthPrimary: pe
          ? H > 0
            ? `${ee} 台正常 · ${H} 台需处理`
            : `${ee} 台运行正常`
          : `已暂停 · ${U.nodes.length} 台`,
        healthSecondary: te.join(" + "),
        targets: te.map((q, K) => ({
          id: `st:${J}:${K}`,
          label: q,
          host: "按节点出口自动检测 IPv4 / IPv6",
          statusTone: pe ? "success" : "neutral",
          metric: D,
          enabled: pe,
          alwaysOn: true,
        })),
        streamingPlan: {
          cronExpr: U.cronExpr,
          groups: U.groups,
          nodeIds: U.nodes.map((q) => q.id),
          enabled: pe,
        },
      });
    }
  }
  return ae;
}
const DEFAULT_MTR_PRESETS = [
  {
    id: "tri-isp-core",
    shortLabel: "北上广三网",
    name: "北上广三网回程",
    description: "北京、上海、广东电信 / 联通 / 移动 9 条主干",
    defaultPort: 80,
    intervalType: "daily",
    mtrCount: 10,
    targets: [
      {
        host: "bj-ct-v4.ip.zstaticcdn.com",
        label: "北京电信",
      },
      {
        host: "bj-cu-v4.ip.zstaticcdn.com",
        label: "北京联通",
      },
      {
        host: "bj-cm-v4.ip.zstaticcdn.com",
        label: "北京移动",
      },
      {
        host: "sh-ct-v4.ip.zstaticcdn.com",
        label: "上海电信",
      },
      {
        host: "sh-cu-v4.ip.zstaticcdn.com",
        label: "上海联通",
      },
      {
        host: "sh-cm-v4.ip.zstaticcdn.com",
        label: "上海移动",
      },
      {
        host: "gd-ct-v4.ip.zstaticcdn.com",
        label: "广东电信",
      },
      {
        host: "gd-cu-v4.ip.zstaticcdn.com",
        label: "广东联通",
      },
      {
        host: "gd-cm-v4.ip.zstaticcdn.com",
        label: "广东移动",
      },
    ],
  },
  {
    id: "tri-isp-south",
    shortLabel: "广东三网",
    name: "广东三网回程",
    description: "广东电信 / 联通 / 移动 3 条华南主干",
    defaultPort: 80,
    intervalType: "daily",
    mtrCount: 10,
    targets: [
      {
        host: "gd-ct-v4.ip.zstaticcdn.com",
        label: "广东电信",
      },
      {
        host: "gd-cu-v4.ip.zstaticcdn.com",
        label: "广东联通",
      },
      {
        host: "gd-cm-v4.ip.zstaticcdn.com",
        label: "广东移动",
      },
    ],
  },
  {
    id: "tri-isp-east",
    shortLabel: "华东三网",
    name: "华东三网回程",
    description: "上海电信 / 联通 / 移动 3 条华东主干",
    defaultPort: 80,
    intervalType: "daily",
    mtrCount: 10,
    targets: [
      {
        host: "sh-ct-v4.ip.zstaticcdn.com",
        label: "上海电信",
      },
      {
        host: "sh-cu-v4.ip.zstaticcdn.com",
        label: "上海联通",
      },
      {
        host: "sh-cm-v4.ip.zstaticcdn.com",
        label: "上海移动",
      },
    ],
  },
  {
    id: "global-dns",
    shortLabel: "公共 DNS",
    name: "国际骨干与公共 DNS",
    description: "Cloudflare、Google、Quad9 与 AliDNS 4 条常用出口",
    defaultPort: 53,
    intervalType: "daily",
    mtrCount: 10,
    targets: [
      {
        host: "1.1.1.1",
        label: "Cloudflare DNS",
      },
      {
        host: "8.8.8.8",
        label: "Google DNS",
      },
      {
        host: "9.9.9.9",
        label: "Quad9 DNS",
      },
      {
        host: "223.5.5.5",
        label: "AliDNS",
      },
    ],
  },
];
const PRESET_SHORT_LABELS = {
  "tri-isp-core": "北上广三网",
  "tri-isp-south": "广东三网",
  "tri-isp-east": "华东三网",
  "global-dns": "公共 DNS",
};
function normalizePresets(a) {
  if (!Array.isArray(a) || a.length === 0) {
    return DEFAULT_MTR_PRESETS.map((d) => ({
      ...d,
      targets: [...d.targets],
    }));
  }
  return a.map((d) => ({
    id: d.id,
    shortLabel: PRESET_SHORT_LABELS[d.id] || d.name.replace(/回程$/, ""),
    name: d.name,
    description: d.description || `${d.targets.length} 个常用检测目标`,
    defaultPort: d.id === "global-dns" ? 53 : 80,
    intervalType: d.intervalType || "daily",
    mtrCount: d.mtrCount || 10,
    targets: (d.targets || []).map((i) => ({
      label: String(i.label || i.host),
      host: String(i.host),
    })),
  }));
}
function collectReusablePacks(a) {
  const d = [];
  for (const i of a) {
    if ((i.method !== "tcping" && i.method !== "ping" && i.method !== "mtr") || !i.targets.length) {
      continue;
    }
    const u = new Set();
    const C = [];
    for (const h of i.targets) {
      const k = String(h.rawTarget?.host || h.host || "").trim();
      const V = displayHost(k);
      if (!V) {
        continue;
      }
      const P = V.toLowerCase();
      if (!u.has(P)) {
        u.add(P);
        C.push({
          label: h.label || V,
          host: V,
          port: h.port ?? h.rawTarget?.port ?? null,
          sourceMonitorTargetId: h.rawTarget ? String(h.rawTarget.id) : null,
        });
      }
    }
    if (C.length > 0) {
      d.push({
        id: i.id,
        name: i.name,
        method: i.method,
        targets: C,
      });
    }
  }
  return d;
}
function isDomainLike(a) {
  const d = a.trim().toLowerCase();
  if (!d || /\s/.test(d)) {
    return false;
  }
  return d === "localhost" || d.includes(".") || d.includes(":");
}
const HTTP_METHOD_OPTIONS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].map((a) => ({
  value: a,
  label: a,
}));
const STATUS_CODE_MODES = [
  {
    value: "2xx",
    label: "任意 2xx",
  },
  {
    value: "exact",
    label: "指定状态码",
  },
];
const ASSERTION_OPTIONS = [
  {
    value: "",
    label: "不检查",
  },
  {
    value: "contains",
    label: "包含",
  },
  {
    value: "not_contains",
    label: "不包含",
  },
];
const BODY_FORMATS = [
  {
    value: "json",
    label: "JSON",
  },
  {
    value: "text",
    label: "文本",
  },
];
const MTR_INTERVAL_OPTIONS = [
  {
    value: "hourly",
    label: "每小时",
  },
  {
    value: "daily",
    label: "每天",
  },
  {
    value: "weekly",
    label: "每周",
  },
];
const SCHEDULE_TYPES = [
  {
    value: "interval",
    label: "每隔",
  },
  {
    value: "daily",
    label: "每天",
  },
  {
    value: "weekly",
    label: "每周",
  },
];
const INTERVAL_HOURS = [
  {
    value: "3",
    label: "3 小时",
  },
  {
    value: "6",
    label: "6 小时",
  },
  {
    value: "12",
    label: "12 小时",
  },
];
const WEEKDAYS = [
  {
    value: "1",
    label: "周一",
  },
  {
    value: "2",
    label: "周二",
  },
  {
    value: "3",
    label: "周三",
  },
  {
    value: "4",
    label: "周四",
  },
  {
    value: "5",
    label: "周五",
  },
  {
    value: "6",
    label: "周六",
  },
  {
    value: "0",
    label: "周日",
  },
];
const PREVIEW_PAGE_SIZE = 25;
// 编辑一组 HTTP 监控：弹窗里显示的是第一个网址的设置，没改过的项，别的网址保持自己原来的。
function keepOwnHttp(cfg, target, first) {
  const norm = (t) => {
    const c = parseJsonObject(t.probe_config);
    return {
      method: c.method || "GET",
      bodyType: c.bodyType || "json",
      expectedStatus: c.expectedStatus || [],
      assertion: {
        operator: c.assertion?.operator || "",
        value: c.assertion?.value || "",
      },
      followRedirects: c.followRedirects !== false,
      tlsSkipVerify: !!c.tlsSkipVerify,
      timeoutSec: Number(c.timeoutSec ?? 10) || 10,
      publicStatusEnabled: !!c.publicStatusEnabled,
    };
  };
  const shown = norm(first);
  const own = norm(target);
  const out = {
    ...cfg,
  };
  for (const k of Object.keys(shown)) {
    if (JSON.stringify(cfg[k]) === JSON.stringify(shown[k])) {
      out[k] = own[k];
    }
  }
  return out;
}
// 网址对应已有的哪一条：先找一模一样的，再忽略大小写和结尾的斜杠。没有就是 -1
function httpTargetIndex(list, url) {
  const urlOf = (t) => (parseJsonObject(t.probe_config).url || `https://${t.host}`).trim();
  const loose = (t) => t.replace(/\/+$/, "").toLowerCase();
  const same = list.findIndex((t) => urlOf(t) === url);
  return same === -1 ? list.findIndex((t) => loose(urlOf(t)) === loose(url)) : same;
}
// 没建成的说清有几个、第一个是哪个、为什么
const failedText = (failed) => `${failed.length} 个没建成（「${failed[0].name}」${failed[0].error}）`;
function parseHostPort(a) {
  const d = a.trim();
  if (!d) {
    return {
      host: "",
    };
  }
  const i = d.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (i) {
    const C = i[2] ? Number(i[2]) : undefined;
    return {
      host: i[1].trim(),
      port: C && C > 0 && C <= 65535 ? C : undefined,
    };
  }
  if ((d.match(/:/g) || []).length === 1) {
    const C = d.match(/^([^:]+):(\d+)$/);
    if (C) {
      const h = Number(C[2]);
      return {
        host: C[1].trim(),
        port: h > 0 && h <= 65535 ? h : undefined,
      };
    }
  }
  return {
    host: d,
  };
}
function parseTargetLines(a, d) {
  const i = [];
  for (const u of a.split(/\r?\n/)) {
    const C = u.trim();
    if (!C || C.startsWith("#")) {
      continue;
    }
    if (/[,;，；]/.test(C)) {
      for (const k of C.split(/[,;，；]+/)) {
        const V = parseHostPort(k);
        if (V.host) {
          i.push({
            label: V.host,
            host: V.host,
            port: V.port ?? d ?? null,
          });
        }
      }
      continue;
    }
    const h = C.split(/\s+/).filter(Boolean);
    if (h.length === 1) {
      const k = parseHostPort(h[0]);
      if (k.host) {
        i.push({
          label: k.host,
          host: k.host,
          port: k.port ?? d ?? null,
        });
      }
    } else if (h.length >= 2) {
      const k = /^[a-zA-Z0-9.:[\]-]+$/.test(h[0]) && /[.:]/.test(h[0]);
      if (/^[a-zA-Z0-9.:[\]-]+$/.test(h[h.length - 1]) && /[.:]/.test(h[h.length - 1]) && !k) {
        const P = parseHostPort(h[h.length - 1]);
        const ae = h.slice(0, -1).join(" ").trim();
        if (P.host) {
          i.push({
            label: ae || P.host,
            host: P.host,
            port: P.port ?? d ?? null,
          });
        }
      } else {
        const P = parseHostPort(h[0]);
        const ae = h.slice(1).join(" ").trim();
        if (P.host) {
          i.push({
            label: ae || P.host,
            host: P.host,
            port: P.port ?? d ?? null,
          });
        }
      }
    }
  }
  return i;
}
function dedupeTargets(a) {
  const set = new Set();
  const i = [];
  for (const u of a) {
    const C = u.host.trim();
    if (!C) {
      continue;
    }
    const h = `${C.toLowerCase()}|${u.port ?? ""}`;
    if (!set.has(h)) {
      set.add(h);
      i.push({
        label: u.label.trim() || C,
        host: C,
        port: u.port ?? null,
        sourceMonitorTargetId: u.sourceMonitorTargetId ?? null,
        existingTargetId: u.existingTargetId ?? null,
        addressFamily: u.addressFamily,
      });
    }
  }
  return i;
}
function SchemeEditorDrawer({
  open,
  initialMethod = "tcping",
  editingScheme = null,
  editingTarget = null,
  cloneFromScheme = null,
  initialPreset = null,
  preselectedSids = [],
  streamingPluginEnabled,
  regions,
  nodes,
  nodesError,
  groups,
  nodeStatus,
  mtrPresets,
  mtrNodes = [],
  streamingNodes,
  streamingGroups,
  streamingError,
  reusablePacks,
  defaultIntervalSec = 60,
  onConfirm,
  onJumpToBatchNodes,
  onReloadNodes,
  onSaved,
  onClose,
}) {
  const pe = !!(editingScheme || editingTarget);
  const nodesUnread = !!nodesError && nodes.length === 0; // 没读到节点：照实说，不写成「0 台」「没有匹配的节点」
  const streamUnread = !!streamingError && streamingNodes.length === 0; // 流媒体能测哪些节点没读到，同上
  const nodesRetry = useAsyncAction();
  const [te, q] = useState(false);
  const [K, Ae] = useState(false);
  const [S, ze] = useState(initialMethod);
  const [se, fe] = useState("");
  const [we, nt] = useState("");
  const [rt, Ve] = useState("");
  const [description, Ge] = useState("");
  const [W, Te] = useState([]);
  const [ke, Me] = useState("");
  const [He, $e] = useState("");
  const [Ie, Ze] = useState("");
  const [We, at] = useState("auto");
  const [p, $] = useState({});
  const [j, ye] = useState("GET");
  const [Ee, Re] = useState("");
  const [Xe, je] = useState("2xx");
  const [ut, Ce] = useState("200");
  const [Be, r] = useState(false);
  const [c, w] = useState(true);
  const [B, de] = useState(null);
  const [Fe, xe] = useState(true);
  const [Le, _e] = useState(false);
  const [z, st] = useState("10");
  const [bt, Ht] = useState("");
  const [wt, pt] = useState("");
  const [yt, it] = useState("json");
  const [kt, gt] = useState("");
  const [Rt, ot] = useState(false);
  const [qt, vt] = useState(false);
  const [It, ht] = useState([]);
  const [Wt, Tt] = useState([]);
  const [xt, At] = useState(true);
  const [n, l] = useState(false);
  const [v, x] = useState(null);
  const R = useRef(null);
  const T = useRef(null);
  const [f, L] = useState("daily");
  const [he, me] = useState(10);
  const [$t, Pt] = useState(true);
  const [ct, Ut] = useState(true);
  const [Lt, t] = useState(null);
  const b = useRef({
    countries: [],
    excludeSids: [],
    tagMatch: "any",
  });
  const G = useRef(false);
  const scopeTouched = useRef(false); // 改过「适用节点」没有
  const autoTouched = useRef(false); // 动过流媒体的自动巡检开关没有
  const copyFrom = useRef(null); // 复制方案时，从哪条 HTTP 监控带请求头和请求体
  const half = useRef(null); // 编辑方案存到一半失败时，已经建好的目标、改过名或新建的分组。再点保存时接着用
  const [O, le] = useState(["globe"]);
  const [Se, g] = useState({
    preset: "interval",
    intervalHours: 6,
    weekday: 1,
    hour: 3,
    minute: 0,
  });
  const [N, E] = useState(true);
  const [ie, ce] = useState("");
  const [Ye, Qe] = useState("");
  const [en, mn] = useState([]); // 流媒体：已经开始「马上检测」的节点
  const [jt, zt] = useState("all");
  const [tn, Yt] = useState([]);
  const [Ke, Gt] = useState([]);
  const [vn, Dt] = useState([]);
  const [ln, xn] = useState("");
  const [ol, sa] = useState(1);
  const [Kn, Fn] = useState(false);
  const Sa = useRef(null);
  const ka = useRef(null);
  u_3(Kn, Sa, ka, {
    align: "right",
    gap: 6,
  });
  const la = useRef(false);
  const De = () => q(true);
  const Ca = useMemo(
    () => nodes.filter((s) => getNodeStatus(String(s.sid || s.id), nodeStatus) !== "offline"),
    [nodes, nodeStatus],
  );
  const as = useMemo(() => {
    const map = new Map();
    for (const m of nodes) {
      for (const M of nodeTags(m, nodeStatus)) {
        map.set(M, (map.get(M) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([tag, M]) => ({
        tag,
        count: M,
      }))
      .sort((m, M) => M.count - m.count || m.tag.localeCompare(M.tag, "zh-CN"));
  }, [nodes, nodeStatus]);
  const cl = useMemo(() => {
    const map = new Map();
    for (const m of nodes) {
      for (const M of groupIdsOf(m)) {
        map.set(M, (map.get(M) || 0) + 1);
      }
    }
    return map;
  }, [nodes]);
  const ss = useMemo(() => {
    if (tn.length === 0 && Ke.length === 0) {
      return [];
    }
    const s = new Set(tn);
    const m = new Set(Ke);
    return nodes.filter((M) => {
      const Y = s.size === 0 || groupIdsOf(M).some((_) => s.has(_));
      const ge = m.size === 0 || nodeTags(M, nodeStatus).some((_) => m.has(_));
      return Y && ge;
    });
  }, [nodes, nodeStatus, tn, Ke]);
  // 流媒体「全部可用节点」：现在能测的，加上方案里原来就有、只是这会儿离线的
  const streamAll = useMemo(() => {
    const had = new Set((editingScheme?.streamingPlan?.nodeIds || []).map(String));
    const usable = streamingNodes.filter((s) => !s.excluded && (s.supported || had.has(s.id)));
    return {
      ids: usable.map((s) => s.id),
      skipped: streamSkips(streamingNodes.filter((s) => !usable.includes(s))),
    };
  }, [streamingNodes, editingScheme]);
  const windowsSids = useMemo(
    () => new Set(nodes.filter((s) => s.windows).map((s) => String(s.sid || s.id))),
    [nodes],
  );
  const Tn = useMemo(() => {
    switch (jt) {
      case "all":
        if (S === "streaming") {
          return streamAll.ids;
        }
        return Ca.map((s) => String(s.sid || s.id));
      case "group":
        return ss.map((s) => String(s.sid || s.id));
      default:
        return vn;
    }
  }, [jt, S, streamAll, Ca, ss, vn]);
  const ls = useMemo(() => {
    const s = We === "ipv6" ? (p.ipv6Targets ?? p.ipv6 ?? p.targets ?? []) : (p.targets ?? p.ipv4 ?? []);
    if (Array.isArray(s)) {
      return s;
    }
    return [];
  }, [p, We]);
  useEffect(() => {
    if (!open) {
      return;
    }
    let s = true;
    getTargetPresets()
      .then((m) => {
        if (s && m) {
          $(m);
        }
      })
      .catch(() => {});
    return () => {
      s = false;
    };
  }, [open]);
  useEffect(() => {
    if (!open) {
      return;
    }
    q(false);
    Ae(false);
    Fn(false);
    x(null);
    R.current = null;
    Qe("");
    mn([]);
    t(null);
    xn("");
    sa(1);
    Me("");
    $e("");
    la.current = false;
    G.current = false;
    scopeTouched.current = false;
    autoTouched.current = false;
    copyFrom.current = null;
    half.current = {
      made: [],
      group: null,
    };
    b.current = {
      countries: [],
      excludeSids: [],
      tagMatch: "any",
    };
    Ut(true);
    ye("GET");
    Re("");
    je("2xx");
    Ce("200");
    r(false);
    w(true);
    de(null);
    xe(true);
    _e(false);
    st("10");
    Ht("");
    pt("");
    it("json");
    gt("");
    ot(false);
    vt(false);
    ht([]);
    Tt([]);
    At(true);
    const s = streamingGroups.some((Y) => Y.id === "globe")
      ? ["globe"]
      : streamingGroups[0]
        ? [streamingGroups[0].id]
        : ["globe"];
    if (editingTarget) {
      const Y = testTypeOf(editingTarget);
      ze(Y);
      fe(editingTarget.name || "");
      nt(String(editingTarget.region_id || ""));
      Ve(editingTarget.isp || "");
      Ge(editingTarget.description || "");
      Ze(editingTarget.port ? String(editingTarget.port) : "");
      at(editingTarget.dual_companion ? "dual" : editingTarget.address_family || "auto");
      if (Y === "http") {
        const _ = parseJsonObject(editingTarget.probe_config);
        ye(_.method || "GET");
        Re(_.url || `https://${editingTarget.host}`);
        je(_.expectedStatus?.length ? "exact" : "2xx");
        Ce(_.expectedStatus?.length ? _.expectedStatus.join(",") : "200");
        r(!!_.publicStatusEnabled);
        w(editingTarget.alert_enabled !== false);
        de(editingTarget.alert_owner ?? null);
        xe(_.followRedirects !== false);
        _e(!!_.tlsSkipVerify);
        st(String(_.timeoutSec ?? 10));
        Ht(_.assertion?.operator || "");
        pt(_.assertion?.value || "");
        it(_.bodyType || "json");
        gt(_.body || "");
        ot(!!_.bodySet);
        vt(false);
        At(_.enabled !== false);
        ht(
          (_.headerHints || []).map((Pe, Oe) => ({
            id: `hdr-${Oe}`,
            name: Pe.name,
            value: "",
            persistedName: Pe.name,
          })),
        );
        Te([]);
        let Z = true;
        getMonitorTarget(editingTarget.id)
          .then((Pe) => {
            if (
              !(!Z || !Pe) &&
              (de(Pe.alert_owner ?? null),
              !la.current && Pe.name && fe(Pe.name),
              bindingModeOf(Pe) === "manual")
            ) {
              const Oe = bindingNodeIds(Pe);
              if (Oe.length > 0 && bindingNodeIds(editingTarget).length === 0) {
                Dt(Oe);
              }
            }
          })
          .catch(() => {});
        if (bindingModeOf(editingTarget) === "manual") {
          zt("sids");
          Dt(bindingNodeIds(editingTarget));
        } else {
          zt("all");
          Dt([]);
        }
        Yt([]);
        Gt([]);
        return () => {
          Z = false;
        };
      } else {
        Te([
          {
            label: editingTarget.name || editingTarget.host,
            host: editingTarget.host,
            port: null,
            sourceMonitorTargetId: editingTarget.id,
            existingTargetId: editingTarget.id,
          },
        ]);
        Re("");
      }
      if (bindingModeOf(editingTarget) === "manual") {
        zt("sids");
        Dt(bindingNodeIds(editingTarget));
      } else {
        zt("all");
        Dt([]);
      }
      Yt([]);
      Gt([]);
      return;
    }
    const m = editingScheme || cloneFromScheme;
    if (m) {
      const Y = !!(cloneFromScheme && !editingScheme);
      ze(m.method);
      fe(Y ? `${m.name}（副本）` : (m.kind === "target-group" && m.groupName) || m.name);
      nt(m.regionId || "");
      Ve("");
      Ge("");
      if (m.method === "mtr" && m.mtrPolicy) {
        const Z = m.mtrPolicy;
        Ut(Y ? true : !!Z.enabled);
        b.current = {
          countries: [...(Z.scope?.countries || [])],
          excludeSids: [...(Z.scope?.excludeSids || [])],
          tagMatch: Z.scope?.tagMatch === "all" ? "all" : "any",
        };
        Te(
          (Z.targets || []).map((Ne) => ({
            label: Ne.label || Ne.host,
            host: Ne.host,
            sourceMonitorTargetId: Ne.sourceMonitorTargetId ?? null,
            addressFamily: Ne.addressFamily || "auto",
          })),
        );
        at(Z.targets?.[0]?.addressFamily || "auto");
        L(Z.intervalType || "daily");
        me(Z.mtrCount || 10);
        Pt(!!Z.alertOnChange);
        if (Z.scope?.mode === "sids") {
          zt("sids");
          Dt([...(Z.scope.sids || [])]);
          Yt([]);
          Gt([]);
        } else if (Z.scope?.mode === "dynamic") {
          zt("group");
          Yt([...(Z.scope.groupIds || [])]);
          Gt([...(Z.scope.tags || [])]);
          Dt([]);
        } else {
          zt("all");
          Yt([]);
          Gt([]);
          Dt([]);
        }
        return;
      }
      if (m.method === "streaming" && m.streamingPlan) {
        le(m.streamingPlan.groups.length ? [...m.streamingPlan.groups] : s);
        g(parseCronPreset(m.streamingPlan.cronExpr));
        E(m.streamingPlan.enabled);
        zt("sids");
        Dt([...m.streamingPlan.nodeIds]);
        Yt([]);
        Gt([]);
        return;
      }
      if (m.method === "http") {
        Re(
          m.targets.map((Pe) => Pe.host).join(`
`),
        );
        const Z = m.rawTargets?.[0];
        const Ne = Z ? parseJsonObject(Z.probe_config) : null;
        copyFrom.current = Y ? (Z?.id ?? null) : null;
        ye(Ne?.method || "GET");
        je(Ne?.expectedStatus?.length ? "exact" : "2xx");
        Ce(Ne?.expectedStatus?.length ? Ne.expectedStatus.join(",") : "200");
        r(!!Ne?.publicStatusEnabled);
        w(Z?.alert_enabled !== false);
        de(Z?.alert_owner ?? null);
        xe(Ne?.followRedirects !== false);
        _e(!!Ne?.tlsSkipVerify);
        st(String(Ne?.timeoutSec ?? 10));
        Ht(Ne?.assertion?.operator || "");
        pt(Ne?.assertion?.value || "");
        it(Ne?.bodyType || "json");
        gt(Ne?.body || "");
        ot(!!Ne?.bodySet);
        vt(false);
        At(Y ? true : Ne?.enabled !== false);
        ht(
          (Ne?.headerHints || []).map((Pe, Oe) => ({
            id: `hdr-${Oe}`,
            name: Pe.name,
            value: "",
            persistedName: Pe.name,
          })),
        );
        zt(Z && bindingModeOf(Z) === "manual" ? "sids" : "all");
        Dt(Z ? bindingNodeIds(Z) : []);
        Yt([]);
        Gt([]);
        return;
      }
      const ge = m.rawTargets?.[0];
      const _ = m.targets[0]?.port ?? ge?.port ?? null;
      Te(
        m.targets.map((Z) => {
          const Ne = Z.port ?? Z.rawTarget?.port ?? null;
          return {
            label: Z.label,
            host: displayHost(Z.rawTarget?.host || Z.host),
            port: m.method === "tcping" && Ne && _ && Number(Ne) !== Number(_) ? Number(Ne) : null,
            sourceMonitorTargetId: Z.rawTarget?.id ?? null,
            existingTargetId: Y ? null : (Z.rawTarget?.id ?? null),
          };
        }),
      );
      Ze(_ ? String(_) : "");
      at(ge?.dual_companion ? "dual" : ge?.address_family || "auto");
      if (ge && bindingModeOf(ge) === "manual") {
        zt("sids");
        Dt(bindingNodeIds(ge));
      } else {
        zt("all");
        Dt([]);
      }
      Yt([]);
      Gt([]);
      return;
    }
    const M =
      initialMethod === "streaming" && !streamingPluginEnabled
        ? "tcping"
        : initialMethod;
    ze(M);
    if (initialPreset && (M === "tcping" || M === "ping" || M === "mtr")) {
      fe(M === "mtr" ? initialPreset.name : `${initialPreset.shortLabel}监测`);
      Te(
        initialPreset.targets.map((Y) => ({
          label: Y.label,
          host: Y.host,
          port: null,
        })),
      );
      Ze(M === "tcping" ? String(initialPreset.defaultPort) : "");
      L(initialPreset.intervalType);
      me(initialPreset.mtrCount);
    } else {
      fe("");
      Te([]);
      Ze("");
      L("daily");
      me(10);
    }
    nt("");
    Ve("");
    Ge("");
    at("auto");
    ye("GET");
    Re("");
    je("2xx");
    Ce("200");
    r(false);
    w(true);
    de(null);
    xe(true);
    _e(false);
    st("10");
    Ht("");
    pt("");
    it("json");
    gt("");
    ht([]);
    Pt(true);
    le(s);
    g({
      preset: "interval",
      intervalHours: 6,
      weekday: 1,
      hour: 3,
      minute: 0,
    });
    E(true);
    if (preselectedSids.length > 0) {
      zt("sids");
      Dt([...preselectedSids]);
    } else {
      zt("all");
      Dt([]);
    }
    Yt([]);
    Gt([]);
  }, [
    open,
    initialMethod,
    editingScheme,
    editingTarget,
    cloneFromScheme,
    initialPreset,
    preselectedSids.join(","),
    streamingPluginEnabled,
  ]);
  useEffect(() => {
    if (!open || S !== "http" || editingTarget || editingScheme) {
      return;
    }
    let s = true;
    getServiceAlertOwner() // 新建的服务由哪条规则通知
      .then((m) => {
        if (s) {
          de(m ?? null);
        }
      })
      .catch(() => {});
    return () => {
      s = false;
    };
  }, [open, S, editingTarget, editingScheme]);
  useEffect(() => {
    if (!Kn) {
      return;
    }
    const s = (M) => {
      const M_target = M.target;
      if (!(Sa.current?.contains(M_target) || ka.current?.contains(M_target))) {
        Fn(false);
      }
    };
    const m = (M) => {
      if (M.key === "Escape") {
        M.stopPropagation();
        Fn(false);
      }
    };
    document.addEventListener("mousedown", s);
    document.addEventListener("keydown", m, true);
    return () => {
      document.removeEventListener("mousedown", s);
      document.removeEventListener("keydown", m, true);
    };
  }, [Kn]);
  useEffect(() => {
    if (!open || S !== "streaming") {
      return;
    }
    if (!N) {
      ce("已关闭定时自动巡检");
      return;
    }
    const s = buildCron(Se);
    let m = true;
    previewCron(s)
      .then((M) => {
        if (m) {
          if (M?.nextRunAt) {
            const Y = new Date(M.nextRunAt < 1e12 ? M.nextRunAt * 1000 : M.nextRunAt); // 接口给的是秒
            let ge = Y.toLocaleString("zh-CN", {
              hour12: false,
            });
            if (M.timezone) {
              try {
                ge = Y.toLocaleString("zh-CN", {
                  hour12: false,
                  timeZone: M.timezone,
                });
              } catch {}
            }
            ce(`下次预计执行：${ge}`);
          } else {
            ce("");
          }
        }
      })
      .catch(() => {
        if (m) {
          ce("");
        }
      });
    return () => {
      m = false;
    };
  }, [open, S, Se, N]);
  const Ta = useCallback(
    (dryRun) => {
      const b_current = b.current;
      const scope =
        jt === "sids"
          ? {
              mode: "sids",
              sids: vn,
              groupIds: [],
              tags: [],
              countries: [],
              excludeSids: [],
            }
          : jt === "group"
            ? {
                mode: "dynamic",
                groupIds: tn,
                tags: Ke,
                tagMatch: b_current.tagMatch,
                countries: [...b_current.countries],
                sids: [],
                excludeSids: [...b_current.excludeSids],
              }
            : {
                mode: "all",
                groupIds: [],
                tags: [],
                countries: [],
                sids: [],
                excludeSids: [...b_current.excludeSids],
              };
      const addressFamily = We === "ipv4" || We === "ipv6" ? We : "auto";
      const ge = (_) => {
        if (
          !G.current &&
          (_.addressFamily === "auto" || _.addressFamily === "ipv4" || _.addressFamily === "ipv6")
        ) {
          return _.addressFamily;
        }
        return addressFamily;
      };
      return {
        name: se.trim() || `${W[0]?.label || "路由"}监测方案`,
        targets: W.map((_) => ({
          host: _.host,
          label: _.label,
          addressFamily: ge(_),
          sourceMonitorTargetId: _.sourceMonitorTargetId ?? null,
        })),
        addressFamily,
        intervalType: f,
        mtrCount: Math.max(1, Math.min(20, Number(he) || 10)),
        enabled: editingScheme?.mtrPolicy ? ct : true,
        alertOnChange: $t,
        scope,
        dryRun,
      };
    },
    [se, W, We, f, he, $t, ct, editingScheme?.mtrPolicy, jt, vn, tn, Ke],
  );
  useEffect(() => {
    if (!open || S !== "mtr" || W.length === 0) {
      t(null);
      return;
    }
    const abortController = new AbortController();
    const m = window.setTimeout(() => {
      const M = Ta(true);
      (editingScheme?.mtrPolicy?.id
        ? updateMtrPlan(editingScheme.mtrPolicy.id, M, abortController.signal)
        : createMtrPlan(M, abortController.signal)
      )
        .then((ge) => {
          if (!abortController.signal.aborted) {
            t(ge);
          }
        })
        .catch(() => {
          if (!abortController.signal.aborted) {
            t(null);
          }
        });
    }, 320);
    return () => {
      window.clearTimeout(m);
      abortController.abort();
    };
  }, [open, S, W, Ta, editingScheme?.mtrPolicy?.id]);
  const dl = useMemo(() => normalizePresets(mtrPresets), [mtrPresets]);
  const ul = (s) => {
    const m = Number(Ie);
    const M = Number.isInteger(m) && m >= 1 && m <= 65535;
    const Y = s.id === "global-dns";
    const ge = s.targets.map((Ne) => ({
      label: Ne.label || Ne.host,
      host: Ne.host,
      port: S === "tcping" && Y && M && m !== 53 ? 53 : null,
    }));
    const W_length = W.length;
    const Z = dedupeTargets([...W, ...ge]);
    Te(Z);
    if (!se.trim()) {
      fe(S === "mtr" ? s.name : `${s.shortLabel}监测`);
    }
    if (S === "tcping" && !M) {
      Ze(String(s.defaultPort));
    }
    if (S === "mtr") {
      L(s.intervalType);
      me(s.mtrCount);
    }
    De();
    n_2(`已填入 ${Math.max(0, Z.length - W_length)} 个预设地址`, "success");
  };
  const ml = (s) => {
    const m = S === "tcping" ? Number(Ie) || 80 : null;
    const M = s.targets.map((_) => ({
      label: _.label,
      host: _.host,
      port: _.port ?? m,
      sourceMonitorTargetId: _.sourceMonitorTargetId ?? null,
    }));
    const W_length = W.length;
    const ge = dedupeTargets([...W, ...M]);
    Te(ge);
    if (!se.trim()) {
      fe(`${s.name} · ${METHOD_SHORT[S]}`);
    }
    Fn(false);
    De();
    n_2(`已从「${s.name}」复用 ${Math.max(0, ge.length - W_length)} 个目标地址`, "success");
  };
  const gl = () => {
    if (!He.trim()) {
      return;
    }
    const s = parseTargetLines(He, (S === "tcping" && Number(Ie)) || null);
    if (!s.length) {
      n_2("未识别到有效主机地址", "warning");
      return;
    }
    const W_length = W.length;
    const M = dedupeTargets([...W, ...s]);
    Te(M);
    $e("");
    De();
    n_2(`已添加 ${Math.max(0, M.length - W_length)} 个目标`, "success");
  };
  const selectedHosts = useMemo(
    () => new Set(W.map((s) => s.host.trim().toLowerCase()).filter(Boolean)),
    [W],
  );
  const hl = (s) => {
    const m = String(s.host || "").trim();
    if (!m) {
      return;
    }
    const M = m.toLowerCase();
    if (W.some((Z) => Z.host.trim().toLowerCase() === M)) {
      Te((Z) => Z.filter((Ne) => Ne.host.trim().toLowerCase() !== M));
      De();
      return;
    }
    const ge = presetLabel(s);
    const _ = dedupeTargets([
      ...W,
      {
        label: ge,
        host: m,
        port: null,
      },
    ]);
    Te(_);
    if (S === "tcping" && !Ie.trim() && s.tcpPort) {
      Ze(String(s.tcpPort));
    }
    De();
  };
  const onSelectFiltered = (s) => {
    const m = [];
    let M = null;
    for (const Z of s) {
      const Ne = String(Z.host || "").trim();
      if (Ne) {
        if (M == null && Z.tcpPort) {
          M = Number(Z.tcpPort);
        }
        m.push({
          label: presetLabel(Z),
          host: Ne,
          port: null,
        });
      }
    }
    if (!m.length) {
      return;
    }
    const W_length = W.length;
    const ge = dedupeTargets([...W, ...m]);
    Te(ge);
    if (S === "tcping" && !Ie.trim() && M) {
      Ze(String(M));
    }
    De();
    const _ = Math.max(0, ge.length - W_length);
    if (_ > 0) {
      n_2(`已添加 ${_} 个目标`, "success");
    }
  };
  const onSubmitCustom = (s) => {
    const m = parseHostPort(s);
    if (!m.host) {
      return;
    }
    const M = dedupeTargets([
      ...W,
      {
        label: m.host,
        host: m.host,
        port: S === "tcping" ? (m.port ?? null) : null,
      },
    ]);
    Te(M);
    Me("");
    De();
  };
  const vl = (s) => {
    G.current = true;
    at(s);
    De();
    if (ke.trim()) {
      const m = swapHostFamily(ke, s, p);
      if (m.swapped && m.host) {
        Me(m.host);
      }
    }
    if (W.length > 0) {
      Te((m) =>
        m.map((M) => {
          const Y = swapHostFamily(M.host, s, p);
          if (Y.swapped && Y.host) {
            return {
              ...M,
              host: Y.host,
            };
          }
          return M;
        }),
      );
    }
  };
  const is = () => {
    if (jt === "all") {
      return {
        mode: "all",
        auto_assign: "all",
        node_ids: [],
      };
    }
    return {
      mode: "specific",
      auto_assign: null,
      node_ids: Tn,
    };
  };
  const $n = (url, m) => {
    const expectedStatus =
      Xe === "exact"
        ? ut
            .split(/[,，\s]+/)
            .map((Pe) => Number(Pe.trim()))
            .filter((Pe) => Number.isInteger(Pe) && Pe >= 100 && Pe <= 599)
        : [];
    const Y = {};
    const ge = new Set(It.map((Pe) => Pe.name.trim()).filter(Boolean));
    for (const Pe of Wt) {
      if (Pe && !ge.has(Pe)) {
        Y[Pe] = null;
      }
    }
    for (const Pe of It) {
      const Oe = Pe.name.trim();
      if (Pe.persistedName && Pe.persistedName !== Oe && !ge.has(Pe.persistedName)) {
        Y[Pe.persistedName] = null;
      }
      if (Oe && Pe.value.trim()) {
        Y[Oe] = Pe.value.trim();
      }
    }
    const _ = ["POST", "PUT", "PATCH", "DELETE"].includes(j);
    const Ne = {
      version: 2,
      enabled: m ? parseJsonObject(m.probe_config).enabled !== false : xt,
      url,
      method: j,
      bodyType: yt,
      expectedStatus,
      assertion: bt
        ? {
            operator: bt,
            value: wt,
          }
        : {
            operator: "",
            value: "",
          },
      followRedirects: Fe,
      tlsSkipVerify: Le,
      timeoutSec: Number(z) || 10,
      publicStatusEnabled: Be,
    };
    if (Object.keys(Y).length > 0) {
      Ne.headers = Y;
    }
    if (_ && kt) {
      Ne.body = kt;
    } else if (_ && qt) {
      Ne.clearBody = true;
    }
    return Ne;
  };
  const rs = async (s) => {
    const m = String(s?.mode || "direct").toLowerCase();
    if (m === "pending") {
      return {
        pending: true,
        pendingMessage: String(s.reason || s.message || "暂无可用 HTTP Agent，可保存为待验证"),
        outcome: {},
      };
    }
    if (m === "task" && s.sid && s.taskId) {
      const M = await waitDiagnosisTask(s.sid, s.taskId, {
        expireAt: s.expireAt,
        allowFailedResult: true,
        label: "测试",
      });
      return {
        pending: false,
        outcome: M.outcome || M.result || M,
      };
    }
    return {
      pending: false,
      outcome: s.outcome || s.result || s,
    };
  };
  const os = (s) =>
    s.result_status === "online" || s.resultStatus === "online" || s.ok === true || s.success === true;
  const wl = async () => {
    const s = Ee.split(/\r?\n/)
      .map((m) => m.trim())
      .filter(Boolean)[0];
    if (!s || !/^https?:\/\//i.test(s)) {
      n_2("请先输入有效的 http:// 或 https:// 网址", "warning");
      return;
    }
    l(true);
    x(null);
    try {
      const m = ["POST", "PUT", "PATCH", "DELETE"].includes(j) && qt && !kt;
      // 编辑一组时，请求头、请求体用这个网址自己存着的；新填的网址用第一个网址的，和保存时一样
      const raw = editingScheme?.rawTargets || [];
      const own = raw[httpTargetIndex(raw, s)];
      const M = await runTargetTest({
        target_id: editingTarget?.id || own?.id || raw[0]?.id || copyFrom.current,
        probe_config: own ? keepOwnHttp($n(s, own), own, raw[0]) : $n(s, editingTarget),
        ...(m
          ? {
              clearBody: true,
            }
          : {}),
        ...is(),
      });
      const Y = await rs(M);
      const where = M.nodeName ? `在 ${M.nodeName} 节点` : "";
      if (Y.pending) {
        x({
          tone: "danger",
          text: Y.pendingMessage || "暂无可用 HTTP Agent，可保存为待验证",
        });
        return;
      }
      const ge = Y.outcome;
      const _ = os(ge);
      const Z = ge.statusCode ?? ge.status_code ?? ge.httpStatus;
      const Ne = ge.latencyMs ?? ge.latency_ms ?? ge.avg_time;
      if (_) {
        R.current = s;
      }
      x({
        tone: _ ? "success" : "danger",
        text: _
          ? `${where}测试通过${Z ? ` · HTTP ${Z}` : ""}${Ne != null ? ` · ${Math.round(Number(Ne))} ms` : ""}`
          : `${where}测试未通过：${String(ge.failure_message || ge.message || "目标无响应")}`,
      });
    } catch (error) {
      x({
        tone: "danger",
        text: d_3(error, "HTTP 测试").message,
      });
    } finally {
      l(false);
    }
  };
  // 编辑方案每次保存前都重新读一遍目标：上次存到一半时建好的接着用，已经删掉的不再删，不然会一直存不上
  const loadScheme = async () => {
    const all = groupDualTargets((await loadMonitorBundle()).targets);
    const ids = new Set([
      ...(editingScheme.rawTargets || []).map((s) => String(s.id)),
      ...half.current.made,
    ]);
    return {
      all,
      mine: all.filter((s) => ids.has(String(s.id))),
    };
  };
  // 有一个没建成就停下：要去掉的还没删，改对了再点保存能接着来。返回因为已经存在而跳过的个数
  const addTargets = async (s) => {
    if (s.items.length === 0) {
      return 0;
    }
    const m = await batchCreateTargets(s);
    half.current.made.push(...m.created.map((M) => String(M.id)));
    if (m.failed.length > 0) {
      throw Object.assign(new Error(failedText(m.failed)), {
        kind: "failed",
      });
    }
    return m.skipped.length;
  };
  // 改了方案名：分组里只有这个方案的目标就改分组名，不然新建一个分组。返回目标要放的分组
  const cs = async ({ all, mine }) => {
    const m = se.trim();
    const M = editingScheme.groupName || editingScheme.name || "";
    if (
      editingScheme.kind !== "target-group" ||
      we !== (editingScheme.regionId || "") ||
      !la.current ||
      !m
    ) {
      return we;
    }
    const { group } = half.current; // 上次存到一半时已经改过名、建过分组的，接着用，不再建一个同名的
    if (group?.name === m) {
      return group.id;
    }
    if (m === M && group?.id !== we) {
      return we;
    }
    const ge = new Set(mine.map((s) => String(s.id)));
    let id = group?.id || we;
    if (id && !all.some((s) => String(s.region_id || "") === id && !ge.has(String(s.id)))) {
      await updateMonitorGroup(id, {
        name: m,
      });
    } else {
      const s = await createMonitorGroup({
        name: m,
        description: "",
      });
      if (!s?.id) {
        return we;
      }
      id = String(s.id);
    }
    half.current.group = {
      id,
      name: m,
    };
    return id;
  };
  const ds = async (s = false) => {
    if (!K) {
      Ae(true);
      try {
        if (S === "mtr") {
          let _ = [...W];
          if (He.trim()) {
            _ = dedupeTargets([..._, ...parseTargetLines(He)]);
            Te(_);
            $e("");
          }
          if (ke.trim()) {
            const Oe = parseHostPort(ke);
            if (Oe.host && isDomainLike(Oe.host)) {
              _ = dedupeTargets([
                ..._,
                {
                  label: Oe.host,
                  host: Oe.host,
                },
              ]);
            }
          }
          if (_.length === 0) {
            n_2("请至少添加 1 个路由检测目标", "warning");
            return;
          }
          if (jt === "sids" && vn.length === 0) {
            n_2("请至少选择 1 台探测节点", "warning");
            return;
          }
          if (jt === "group" && tn.length === 0 && Ke.length === 0 && b.current.countries.length === 0) {
            n_2("请至少选择 1 个服务器分组或节点标签", "warning");
            return;
          }
          const Z = Ta(false);
          const Ne = We === "ipv4" || We === "ipv6" ? We : "auto";
          Z.targets = _.map((Oe) => ({
            host: Oe.host,
            label: Oe.label,
            addressFamily:
              !G.current &&
              (Oe.addressFamily === "auto" || Oe.addressFamily === "ipv4" || Oe.addressFamily === "ipv6")
                ? Oe.addressFamily
                : Ne,
            sourceMonitorTargetId: Oe.sourceMonitorTargetId ?? null,
          }));
          const saved = await runWithToast(
            () => {
              if (editingScheme?.mtrPolicy?.id) {
                return updateMtrPlan(editingScheme.mtrPolicy.id, Z);
              }
              return createMtrPlan(Z);
            },
            {
              action: "保存路由监控方案",
            },
          );
          if (!saved.ok) {
            return;
          }
          const notes = planNotes(saved.value);
          n_2(
            `${editingScheme?.mtrPolicy?.id ? "路由监控方案已更新" : "路由监控方案已创建"}${notes ? `。${notes}` : ""}`,
            notes ? "warning" : "success",
          );
          q(false);
          await onSaved({
            method: "mtr",
            label: Z.name || "路由监控方案",
          });
          onClose();
          return;
        }
        if (S === "streaming") {
          if (O.length === 0) {
            n_2("请至少选择一个检测平台范围", "warning");
            return;
          }
          const _ = Tn; // 计划每次整份保存；「马上检测」已经开始了的，再点保存时不再重复
          const runIds = Tn.filter((id) => !en.includes(id));
          if (_.length === 0) {
            n_2(
              jt === "all" && streamUnread
                ? "没有读取到能检测流媒体的节点，请先点「重试」"
                : "没有可配置流媒体检测的节点",
              "warning",
            );
            return;
          }
          const Z = buildCron(Se);
          const Ne = new Map(nodes.map((Oe) => [String(Oe.sid || Oe.id), Oe.name]));
          const Pe = (Oe) => Ne.get(Oe) || Oe;
          try {
            const before = (editingScheme?.streamingPlan?.nodeIds || []).map(String);
            const Oe = await saveStreamingPlan(
              _,
              {
                groups: O,
                // 开关没动过就不传：单独关着的节点还是关着，新加的节点默认开。整组都关着的，新加的也跟着关
                enabled: editingScheme && N && !autoTouched.current ? undefined : N,
                cronExpr: Z,
              },
              before.filter((id) => !_.includes(id)),
            );
            batchResultMessage(Oe, Pe);
            if (s && runIds.length > 0) {
              const Et = await batchSubmitStreamingChecks(runIds);
              const bad = new Set(Et.filter((x) => x?.success === false).map((x) => String(x.sid)));
              mn([...en, ...runIds.filter((id) => !bad.has(id))]);
              batchResultMessage(Et, Pe);
            }
            const skipped = jt === "all" && streamAll.skipped ? `；${streamAll.skipped}，没有加入` : "";
            n_2(
              s
                ? `已为 ${_.length} 台节点保存计划并开始检测${skipped}`
                : `已为 ${_.length} 台节点保存流媒体自动巡检计划${skipped}`,
              "success",
            );
            q(false);
            await onSaved({
              method: "streaming",
              label: se.trim() || "流媒体自动巡检",
            });
            onClose();
          } catch (error) {
            if (error instanceof StreamingBatchPartialError) {
              Qe(error.message);
              n_2(error.message, "warning");
            } else {
              n_2(d_3(error, "保存流媒体计划").message, "error");
            }
          }
          return;
        }
        if (S === "http") {
          const lines = Ee.split(/\r?\n/)
            .map((Et) => Et.trim())
            .filter(Boolean);
          const _ = Array.from(new Set(lines));
          if (_.length === 0) {
            n_2("请至少填写 1 个以 http:// 或 https:// 开头的网址", "warning");
            return;
          }
          for (const Et of _) {
            if (!/^https?:\/\//i.test(Et)) {
              n_2(`网址格式无效：${Et}`, "warning");
              return;
            }
          }
          if (jt !== "all" && Tn.length === 0) {
            n_2("请至少选择 1 台探测节点", "warning");
            return;
          }
          const Z = is();
          const Ne = ["POST", "PUT", "PATCH", "DELETE"].includes(j) && qt && !kt;
          if (!editingTarget && !editingScheme && _.length === 1 && R.current !== _[0]) {
            try {
              const Et = await runTargetTest({
                target_id: copyFrom.current,
                probe_config: $n(_[0], null),
                ...(Ne
                  ? {
                      clearBody: true,
                    }
                  : {}),
                ...Z,
              });
              const gn = await rs(Et);
              if (gn.pending) {
                if (
                  !(await onConfirm({
                    title: "保存为待验证",
                    message: "当前无可用 HTTP Agent，保存后显示为待验证，不触发误报。",
                    confirmLabel: "保存为待验证",
                    cancelLabel: "取消",
                    tone: "primary",
                  }))
                ) {
                  return;
                }
              } else if (
                !os(gn.outcome) &&
                !(await onConfirm({
                  title: "按异常结果保存",
                  message: "请求已执行但健康判定失败，确认仍保存为监控目标？",
                  confirmLabel: "保存异常配置",
                  cancelLabel: "取消",
                  tone: "danger",
                }))
              ) {
                return;
              }
            } catch {}
          }
          if (editingTarget) {
            if (
              !(
                await runWithToast(
                  () =>
                    updateMonitorTarget(editingTarget.id, {
                      region_id: we,
                      name: se.trim() || editingTarget.name,
                      test_type: "http",
                      description,
                      probe_config: $n(_[0], editingTarget),
                      alert_enabled: c,
                      ...(Ne
                        ? {
                            clearBody: true,
                          }
                        : {}),
                      ...Z,
                    }),
                  {
                    action: "更新 HTTP 目标",
                    successMessage: "HTTP 监控目标已更新",
                  },
                )
              ).ok
            ) {
              return;
            }
            q(false);
            await onSaved({
              method: "http",
              label: se.trim() || _[0],
            });
            onClose();
            return;
          }
          if (
            editingScheme &&
            (editingScheme.kind === "target-group" || editingScheme.kind === "target-single")
          ) {
            let notAdded = 0;
            if (
              !(
                await runWithToast(
                  async () => {
                    const scheme = await loadScheme();
                    const gn = await cs(scheme);
                    const _t = editingScheme.rawTargets || []; // 打开弹窗时的样子，显示的是第一个网址的设置
                    const Nn = [...scheme.mine];
                    const ra = [];
                    const Hn = [];
                    // 同一个网址可能有 GET、POST 两条，填了几行就留几条
                    for (const url of lines) {
                      const Sn = httpTargetIndex(Nn, url);
                      if (Sn >= 0) {
                        ra.push({
                          url,
                          existing: Nn.splice(Sn, 1)[0],
                        });
                      } else if (!Hn.includes(url) && !ra.some((Mt) => Mt.url === url)) {
                        Hn.push(url);
                      }
                    }
                    notAdded = await addTargets({
                      region_id: gn || undefined,
                      test_type: "http",
                      copy_from: _t[0]?.id, // 弹窗里显示的是第一个网址的请求头、请求体，没改的从它带过来
                      ...(Ne
                        ? {
                            clearBody: true,
                          }
                        : {}),
                      alert_enabled: c,
                      ...Z,
                      items: Hn.map((Sn) => ({
                        name: Sn.replace(/^https?:\/\//i, "").split("/")[0] || Sn,
                        probe_config: $n(Sn, null),
                        alert_enabled: c,
                      })),
                    });
                    for (const { url, existing } of ra) {
                      const own = _t.find((Mt) => String(Mt.id) === String(existing.id)); // 没有就是上次存到一半时刚建的，全按弹窗里填的来
                      await updateMonitorTarget(existing.id, {
                        region_id: gn,
                        name: existing.name,
                        test_type: "http",
                        description: existing.description || "",
                        probe_config: own ? keepOwnHttp($n(url, own), own, _t[0]) : $n(url, existing),
                        alert_enabled:
                          own && c === (_t[0].alert_enabled !== false) ? own.alert_enabled !== false : c,
                        ...(Ne
                          ? {
                              clearBody: true,
                            }
                          : {}),
                        ...(scopeTouched.current ? Z : {}),
                      });
                    }
                    // 去掉的放到最后删：新的没建成时，原来的还在
                    if (Nn.length > 0) {
                      await batchDeleteTargets(Nn.map((Mt) => String(Mt.id)));
                    }
                  },
                  {
                    action: "更新 HTTP 监控方案",
                    successMessage: "HTTP 监控方案已更新",
                  },
                )
              ).ok
            ) {
              void onReloadNodes?.(); // 可能存了一半，后面的列表也换成现在的样子
              return;
            }
            if (notAdded > 0) {
              n_2(`新填的网址有 ${notAdded} 个已经存在，没有重复添加`, "warning");
            }
            q(false);
            await onSaved({
              method: "http",
              label: se.trim() || editingScheme.name,
            });
            onClose();
            return;
          }
          if (_.length === 1 && we) {
            const Et = se.trim() || _[0].replace(/^https?:\/\//i, "").split("/")[0] || _[0];
            if (
              !(
                await runWithToast(
                  () =>
                    createMonitorTarget({
                      region_id: we,
                      name: Et,
                      test_type: "http",
                      description,
                      probe_config: $n(_[0], null),
                      copy_from: copyFrom.current,
                      ...(Ne
                        ? {
                            clearBody: true,
                          }
                        : {}),
                      alert_enabled: c,
                      ...Z,
                    }),
                  {
                    action: "创建 HTTP 目标",
                    successMessage: "已创建 HTTP 监控目标",
                  },
                )
              ).ok
            ) {
              return;
            }
            q(false);
            await onSaved({
              method: "http",
              label: Et,
            });
            onClose();
            return;
          }
          const Pe = await runWithToast(
            () =>
              batchCreateTargets({
                region_id: we || undefined,
                region_name: we ? undefined : se.trim() || "HTTP 服务",
                test_type: "http",
                copy_from: copyFrom.current,
                ...(Ne
                  ? {
                      clearBody: true,
                    }
                  : {}),
                alert_enabled: c,
                ...Z,
                items: _.map((Et) => ({
                  name:
                    _.length === 1 && se.trim()
                      ? se.trim()
                      : Et.replace(/^https?:\/\//i, "").split("/")[0] || Et,
                  probe_config: $n(Et, null),
                  alert_enabled: c,
                })),
              }),
            {
              action: "批量创建 HTTP 监控",
            },
          );
          if (!Pe.ok || !Pe.value) {
            return;
          }
          const { summary: summary_1 } = Pe.value;
          if (summary_1.created === 0 && summary_1.failed > 0) {
            n_2(failedText(Pe.value.failed), "error");
            return;
          }
          n_2(
            `已创建 ${summary_1.created} 个 HTTP 监控${summary_1.skipped > 0 ? `，跳过 ${summary_1.skipped} 个重复项` : ""}${summary_1.failed > 0 ? `，${failedText(Pe.value.failed)}` : ""}`,
            summary_1.failed > 0 ? "warning" : "success",
          );
          q(false);
          await onSaved({
            method: "http",
            label: se.trim() || "HTTP 服务",
          });
          onClose();
          return;
        }
        let m = [...W];
        if (He.trim()) {
          m = dedupeTargets([...m, ...parseTargetLines(He, (S === "tcping" && Number(Ie)) || null)]);
          Te(m);
          $e("");
        }
        if (ke.trim()) {
          const _ = parseHostPort(ke);
          if (_.host && isDomainLike(_.host)) {
            m = dedupeTargets([
              ...m,
              {
                label: m.length === 0 && se.trim() ? se.trim() : _.host,
                host: _.host,
                port: _.port ?? null,
              },
            ]);
          }
        }
        if (m.length === 0) {
          n_2("请至少添加 1 个检测目标地址", "warning");
          return;
        }
        if (S === "tcping") {
          const _ = Number(Ie);
          for (const Z of m) {
            const Ne = Number(Z.port || _);
            if (!Number.isInteger(Ne) || Ne < 1 || Ne > 65535) {
              n_2(`请为 TCP 目标「${Z.label}」填写 1–65535 端口`, "warning");
              return;
            }
          }
        }
        // 已有的目标，地址和地址类型都没改就不用再检查
        const checked = m.filter(
          (_) => G.current || !_.existingTargetId || (editingTarget && _.host.trim() !== editingTarget.host),
        );
        if (We === "dual" && S === "tcping") {
          for (const _ of checked) {
            if (!validateDualHost(_.host).ok) {
              n_2(`目标「${_.host}」不支持双栈自动配对，请改选「自动」或使用三网/公共 DNS 域名`, "warning");
              return;
            }
          }
        } else {
          for (const _ of checked) {
            const Z = familyMismatchMessage(_.host, We);
            if (Z) {
              n_2(`${_.host}：${Z}`, "warning");
              return;
            }
          }
        }
        if (jt !== "all" && Tn.length === 0) {
          n_2("请至少选择 1 台探测节点", "warning");
          return;
        }
        const M =
          jt === "all"
            ? {
                mode: "online",
                auto_assign: "online",
                node_ids: [],
              }
            : {
                mode: "specific",
                auto_assign: null,
                node_ids: Tn,
              };
        if (editingTarget) {
          const _ = m[0];
          const hp = parseHostPort(_.host); // 主机一栏也能填「域名:端口」
          if (
            !(
              await runWithToast(
                () =>
                  updateMonitorTarget(editingTarget.id, {
                    region_id: we,
                    name: se.trim() || _.label,
                    host: hp.host || _.host,
                    port: S === "tcping" ? Number(hp.port || Ie || _.port || editingTarget.port || 80) : 0,
                    test_type: S,
                    address_family: We,
                    isp: rt,
                    description,
                    ...M,
                  }),
                {
                  action: "更新监控目标",
                  successMessage: "监控目标已更新",
                },
              )
            ).ok
          ) {
            return;
          }
          q(false);
          await onSaved({
            method: S,
            label: se.trim() || _.label,
          });
          onClose();
          return;
        }
        if (
          editingScheme &&
          (editingScheme.kind === "target-group" || editingScheme.kind === "target-single")
        ) {
          let notAdded = 0;
          if (
            !(
              await runWithToast(
                async () => {
                  const scheme = await loadScheme();
                  const Z = await cs(scheme);
                  const Pe = [...scheme.mine];
                  const Oe = [];
                  const Et = [];
                  for (const draft of m) {
                    let Ot = draft.existingTargetId
                      ? Pe.findIndex((Nn) => String(Nn.id) === String(draft.existingTargetId))
                      : -1;
                    if (Ot === -1) {
                      const Nn = draft.host.trim().toLowerCase();
                      const ra = S === "tcping" ? Number(draft.port || Ie || 0) : 0;
                      Ot = Pe.findIndex((Hn) => {
                        const oa = displayHost(Hn.host).toLowerCase();
                        const Mt = S === "tcping" ? Number(Hn.port || 0) : 0;
                        return oa === Nn && Mt === ra;
                      });
                    }
                    if (Ot >= 0) {
                      Oe.push({
                        draft,
                        existing: Pe.splice(Ot, 1)[0],
                      });
                    } else {
                      Et.push(draft);
                    }
                  }
                  // 面板按「方式、地址、端口」判断重复。地址还被这个方案自己占着的（刚改了端口的、要去掉的双栈目标的 IPv6 那条），等旧的让出来再建
                  const taken = new Set(
                    scheme.mine.flatMap((_t) => [_t.identity_key, _t.dual_companion?.identity_key]),
                  );
                  const isTaken = (_t) =>
                    taken.has(
                      `${S}|${_t.host.trim().toLowerCase()}${S === "tcping" ? `|${Number(_t.port || Ie)}` : ""}`,
                    );
                  const add = async (list) => {
                    notAdded += await addTargets({
                      region_id: Z || undefined,
                      test_type: S,
                      address_family: We,
                      port: S === "tcping" ? Number(Ie) || null : 0,
                      ...M,
                      items: list.map((Ot) => ({
                        name: Ot.label,
                        host: Ot.host,
                        port: S === "tcping" ? Number(Ot.port || Ie) : 0,
                        isp: null,
                      })),
                    });
                  };
                  await add(Et.filter((_t) => !isTaken(_t)));
                  for (const { draft, existing } of Oe) {
                    await updateMonitorTarget(existing.id, {
                      region_id: Z,
                      name: draft.label || existing.name,
                      host: draft.host,
                      port: S === "tcping" ? Number(draft.port || Ie || existing.port || 80) : 0,
                      test_type: S,
                      isp: existing.isp || null,
                      description: existing.description || "",
                      // 弹窗里显示的是第一个目标的；没改过就不提交，其他目标各自保持原样
                      ...(G.current
                        ? {
                            address_family: We,
                          }
                        : {}),
                      ...(scopeTouched.current ? M : {}),
                    });
                  }
                  // 去掉的放到最后删：新的没建成时，原来的还在。双栈目标的 IPv6 那条会跟着一起删
                  if (Pe.length > 0) {
                    await batchDeleteTargets(Pe.map((_t) => String(_t.id)));
                  }
                  await add(Et.filter(isTaken));
                },
                {
                  action: "更新监控方案",
                  successMessage: "监控方案已更新",
                },
              )
            ).ok
          ) {
            void onReloadNodes?.(); // 可能存了一半，后面的列表也换成现在的样子
            return;
          }
          if (notAdded > 0) {
            n_2(`新加的目标有 ${notAdded} 个已经存在，没有重复添加`, "warning");
          }
          q(false);
          await onSaved({
            method: S,
            label: se.trim() || editingScheme.name,
          });
          onClose();
          return;
        }
        const Y = await runWithToast(
          () =>
            batchCreateTargets({
              region_id: we || undefined,
              region_name: we
                ? undefined
                : m.length > 1
                  ? se.trim() || `${METHOD_SHORT[S]} 监控方案`
                  : undefined,
              test_type: S,
              address_family: We,
              port: S === "tcping" ? Number(Ie) || null : 0,
              ...M,
              items: m.map((_) => ({
                name: m.length === 1 && se.trim() ? se.trim() : _.label,
                host: _.host,
                port: S === "tcping" ? Number(_.port || Ie) : 0,
                isp: (m.length === 1 && rt) || "",
              })),
            }),
          {
            action: "创建监控目标",
          },
        );
        if (!Y.ok || !Y.value) {
          return;
        }
        const { summary } = Y.value;
        if (summary.created === 0 && summary.failed > 0) {
          n_2(failedText(Y.value.failed), "error");
          return;
        }
        if (summary.created === 0 && summary.skipped > 0) {
          n_2(`所选 ${summary.skipped} 个目标均已存在，未重复创建`, "info");
        } else {
          n_2(
            `已创建 ${summary.created} 个${METHOD_SHORT[S]}监控${summary.skipped > 0 ? `，跳过 ${summary.skipped} 个重复项` : ""}${summary.failed > 0 ? `，${failedText(Y.value.failed)}` : ""}`,
            summary.failed > 0 ? "warning" : "success",
          );
        }
        q(false);
        await onSaved({
          method: S,
          label: se.trim() || m[0].label,
        });
        onClose();
      } finally {
        Ae(false);
      }
    }
  };
  const $a = useMemo(() => {
    const s = [
      {
        value: "tcping",
        label: "TCP 端口",
      },
      {
        value: "ping",
        label: "Ping",
      },
      {
        value: "http",
        label: "HTTP 服务",
      },
      {
        value: "mtr",
        label: "MTR 路由",
      },
    ];
    if (streamingPluginEnabled) {
      s.push({
        value: "streaming",
        label: "流媒体",
      });
    }
    return s;
  }, [streamingPluginEnabled]);
  const us = useMemo(() => {
    if (S === "mtr" && mtrNodes.length > 0) {
      const s = new Map();
      for (const m of mtrNodes) {
        s.set(String(m.sid), {
          id: m.sid,
          sid: m.sid,
          name: m.name || m.sid,
        });
      }
      for (const m of nodes) {
        const M = String(m.sid || m.id);
        if (!s.has(M)) {
          s.set(M, m);
        }
      }
      return Array.from(s.values());
    }
    if (S === "streaming" && nodes.length === 0 && streamingNodes.length > 0) {
      return streamingNodes.map((s) => ({
        id: s.id,
        sid: s.id,
        name: s.name,
      }));
    }
    return nodes;
  }, [S, nodes, mtrNodes, streamingNodes]);
  const ia = useMemo(() => {
    const s = ln.trim().toLowerCase();
    return us.filter((m) => {
      if (!s) {
        return true;
      }
      const M = nodeTags(m, nodeStatus).join(" ");
      return `${m.name} ${m.sid || m.id} ${M}`.toLowerCase().includes(s);
    });
  }, [us, nodeStatus, ln]);
  const Vn = Math.max(1, Math.ceil(ia.length / PREVIEW_PAGE_SIZE));
  const Pn = Math.min(ol, Vn);
  const ms = ia.slice((Pn - 1) * PREVIEW_PAGE_SIZE, Pn * PREVIEW_PAGE_SIZE);
  const yl = useMemo(
    () => [
      {
        value: "",
        label: W.length > 1 && !editingScheme ? "按方案名称自动归组" : "默认分组",
      },
      ...regions.map((s) => ({
        value: s.id,
        label: s.name,
      })),
    ],
    [regions, W.length, editingScheme],
  );
  const xl = useMemo(() => {
    if (S === "mtr" && Lt) {
      const s = Lt.windowsNodeCount > 0 ? `（不含 Windows ${Lt.windowsNodeCount} 台）` : "";
      return `覆盖 ${Lt.matchedNodeCount} 台节点${s} · ${W.length} 个目标 · 预计新增 ${Lt.willCreate ?? 0}`;
    }
    const Tn_length = Tn.length;
    if (S === "streaming") {
      return `覆盖 ${Tn_length} 台节点 · ${O.length} 个平台组`;
    }
    if (S === "http") {
      const M = Ee.split(/\r?\n/)
        .map((Y) => Y.trim())
        .filter(Boolean).length;
      return `覆盖 ${Tn_length} 台节点 · ${M} 个网址`;
    }
    const m = W.length + (isDomainLike(ke) ? 1 : 0);
    return `覆盖 ${Tn_length} 台节点 · ${m} 个目标`;
  }, [S, Lt, Tn.length, W.length, ke, O.length, Ee]);
  useEffect(() => {
    const T_current = T.current;
    if (!open || !T_current) {
      return;
    }
    T_current.querySelectorAll('button[role="radio"]').forEach((M, Y) => {
      const ge = $a[Y];
      if (ge) {
        M.setAttribute("data-unified-method", ge.value);
      }
    });
  }, [open, pe, $a]);
  const Nl = editingTarget
    ? `编辑${METHOD_LABELS[S]}`
    : editingScheme
      ? `编辑方案 · ${editingScheme.name}`
      : "新建监控";
  const Sl =
    Kn && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={ka}
            className="ds-popover mon-catalog-popover"
            role="menu"
            aria-label="从已有监控复用地址"
            data-reuse-popover="true"
          >
            <div className="px-3 py-2 border-b border-theme-divider text-xs text-theme-secondary">
              选择已有监控导入地址列表
            </div>
            <div className="mon-catalog-list">
              {reusablePacks.length === 0 ? (
                <div className="mon-catalog-empty">暂无可复用的监控地址</div>
              ) : (
                reusablePacks.map((s) => (
                  <button
                    type="button"
                    role="menuitem"
                    className="mon-catalog-item"
                    data-reuse-pack={s.id}
                    onClick={() => ml(s)}
                    key={s.id}
                  >
                    <span className="mon-catalog-item-main">
                      <span className="mon-catalog-item-title">{s.name}</span>
                    </span>
                    <span className="mon-catalog-item-meta">
                      {METHOD_SHORT[s.method]}
                      {" · "}
                      {s.targets.length}
                      {" 个"}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>,
          document.body,
        )
      : null;
  return (
    <>
      <Drawer
        open={open}
        size="wide"
        title={Nl}
        dirty={te}
        busy={K}
        onClose={onClose}
        footer={({ requestClose }) => (
          <FormDrawerFooter
            left={<span className="mon-meta-text tabular-nums">{xl}</span>}
            onCancel={requestClose}
            onSubmit={() => void ds(S === "streaming")}
            busy={K}
            submitLabel={S === "streaming" ? "保存并立即检测" : pe ? "保存修改" : "保存监控"}
            submittingLabel="正在保存…"
            extra={
              S === "streaming" ? (
                <Button variant="default" disabled={K} onClick={() => void ds(false)}>
                  仅保存计划
                </Button>
              ) : null
            }
          />
        )}
      >
        <div className="flex flex-col gap-4" data-unified-monitor-drawer="true">
          {pe ? (
            <div className="flex items-center gap-2">
              <Badge tone="neutral">{METHOD_LABELS[S]}</Badge>
              {editingTarget ? <span className="mon-meta-text">单目标编辑</span> : null}
            </div>
          ) : (
            <section className="mon-form-section">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <FormField label="检测方式">
                  <div ref={T} data-unified-method-picker="true">
                    <SegmentedControl
                      ariaLabel="选择检测方式"
                      value={S}
                      onChange={(s) => {
                        ze(s);
                        if (s === "tcping" && !Ie.trim() && W.length > 0) {
                          Ze(initialPreset ? String(initialPreset.defaultPort) : "80");
                        }
                        Fn(false);
                        Qe("");
                        mn([]);
                        De();
                      }}
                      options={$a}
                    />
                  </div>
                </FormField>
                {onJumpToBatchNodes && (S === "tcping" || S === "ping") ? (
                  <Button size="sm" variant="ghost" data-monitor-purpose="batch" onClick={onJumpToBatchNodes}>
                    批量监控已有服务器
                  </Button>
                ) : null}
              </div>
            </section>
          )}
          {S !== "streaming" ? (
            <section className="mon-form-section">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label={editingTarget ? "目标名称" : "监控方案名称"} htmlFor="mon-unified-name">
                  <Input
                    id="mon-unified-name"
                    value={se}
                    placeholder={
                      S === "mtr"
                        ? "例：北上广三网回程"
                        : S === "http"
                          ? "例：Nodelux 自有服务"
                          : "例：广东三网延迟"
                    }
                    onChange={(s) => {
                      la.current = true;
                      fe(s.currentTarget.value);
                      De();
                    }}
                  />
                </FormField>
                {S !== "mtr" ? (
                  <FormField label="所属分组">
                    <Select
                      ariaLabel="选择监控分组"
                      value={we}
                      options={yl}
                      onChange={(s) => {
                        nt(s);
                        De();
                      }}
                    />
                  </FormField>
                ) : null}
              </div>
            </section>
          ) : null}
          <section className="mon-form-section">
            {S === "tcping" || S === "ping" || S === "mtr" ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="mon-form-section-title">
                    检测目标（{W.length}
                    {" 项）"}
                  </h3>
                  {editingTarget ? null : (
                    <div className="flex flex-wrap items-center gap-1.5" data-drawer-quick-presets="true">
                      {dl.map((s) => (
                        <Button
                          size="sm"
                          variant="default"
                          data-drawer-preset={s.id}
                          tooltip={`${s.description}（${s.targets.length} 项）`}
                          onClick={() => ul(s)}
                          key={s.id}
                        >
                          {s.shortLabel}
                        </Button>
                      ))}
                      <button
                        ref={Sa}
                        type="button"
                        className="ds-button"
                        data-size="sm"
                        data-reuse-trigger="true"
                        aria-expanded={Kn}
                        onClick={() => Fn((s) => !s)}
                      >
                        从已有监控复用
                      </button>
                    </div>
                  )}
                </div>
                {W.length > 0 ? (
                  <div className="mon-surface-box" data-unified-target-chips="true">
                    <div className="flex flex-wrap gap-1.5">
                      {W.map((s, m) => (
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs bg-theme-inner text-theme-main"
                          key={`${s.host}-${m}`}
                        >
                          <span>
                            {s.label}
                            {S === "tcping" && (s.port || Ie) ? `:${s.port || Ie}` : ""}
                          </span>
                          {editingTarget ? null : (
                            <button
                              type="button"
                              aria-label={`移除 ${s.label}`}
                              className="ds-button"
                              data-variant="ghost"
                              data-size="sm"
                              onClick={() => {
                                Te((M) => M.filter((Y, ge) => ge !== m));
                                De();
                              }}
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
                {editingTarget ? (
                  <FormField label="主机地址" htmlFor="mon-unified-host">
                    <PresetTargetPicker
                      id="mon-unified-host"
                      value={W[0]?.host || ""}
                      items={ls}
                      placeholder="域名或 IP 地址"
                      onChange={(s) => {
                        Te([
                          {
                            ...(W[0] || {
                              label: s,
                            }),
                            host: s,
                          },
                        ]);
                        De();
                      }}
                      onSelect={(s) => {
                        Te([
                          {
                            label: presetLabel(s),
                            host: String(s.host),
                            port: null,
                          },
                        ]);
                        if (S === "tcping" && s.tcpPort && !Ie.trim()) {
                          Ze(String(s.tcpPort));
                        }
                        De();
                      }}
                    />
                  </FormField>
                ) : (
                  <>
                    <FormField label="从地址库检索添加" htmlFor="mon-unified-catalog">
                      <PresetTargetPicker
                        id="mon-unified-catalog"
                        value={ke}
                        items={ls}
                        multiSelect
                        selectedHosts={selectedHosts}
                        placeholder="搜索省份 / 运营商多选预设，或输入域名 / IP 后回车添加"
                        onChange={(s) => {
                          Me(s);
                          De();
                        }}
                        onToggleSelect={hl}
                        onSelectFiltered={onSelectFiltered}
                        onSubmitCustom={onSubmitCustom}
                      />
                    </FormField>
                    <div className="flex items-end gap-2">
                      <div className="flex-1 min-w-0">
                        <FormField label="批量粘贴目标（每行一条）" htmlFor="mon-unified-paste">
                          <Textarea
                            id="mon-unified-paste"
                            rows={2}
                            value={He}
                            placeholder={`上海电信 sh-ct-v4.ip.zstaticcdn.com
8.8.8.8:53`}
                            onChange={(s) => {
                              $e(s.currentTarget.value);
                              De();
                            }}
                          />
                        </FormField>
                      </div>
                      <Button variant="default" onClick={gl}>
                        加入列表
                      </Button>
                    </div>
                  </>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {S === "tcping" ? (
                    <FormField label={editingTarget ? "端口" : "默认端口"} htmlFor="mon-unified-port">
                      <NumberInput
                        id="mon-unified-port"
                        min={1}
                        max={65535}
                        value={Ie}
                        placeholder="443"
                        onChange={(s) => {
                          Ze(s.currentTarget.value);
                          De();
                        }}
                      />
                    </FormField>
                  ) : null}
                  <FormField label="地址类型">
                    <SegmentedControl
                      ariaLabel="地址类型"
                      value={We}
                      onChange={vl}
                      options={
                        S === "tcping"
                          ? [
                              {
                                value: "auto",
                                label: "自动",
                              },
                              {
                                value: "ipv6",
                                label: "IPv6",
                              },
                              {
                                value: "dual",
                                label: "双栈",
                              },
                            ]
                          : S === "mtr"
                            ? [
                                {
                                  value: "auto",
                                  label: "自动",
                                },
                                {
                                  value: "ipv4",
                                  label: "IPv4",
                                },
                                {
                                  value: "ipv6",
                                  label: "IPv6",
                                },
                              ]
                            : [
                                {
                                  value: "auto",
                                  label: "自动",
                                },
                                {
                                  value: "ipv6",
                                  label: "IPv6",
                                },
                              ]
                      }
                    />
                  </FormField>
                </div>
                {editingTarget && (S === "tcping" || S === "ping") ? (
                  <FormField label="运营商归属">
                    <Select
                      ariaLabel="运营商归属"
                      value={rt}
                      options={[
                        {
                          value: "",
                          label: "自动识别",
                        },
                        ...COUNTRY_OPTIONS,
                      ]}
                      onChange={(s) => {
                        Ve(s);
                        De();
                      }}
                    />
                  </FormField>
                ) : null}
              </div>
            ) : S === "http" ? (
              <div className="flex flex-col gap-3">
                <div className="mon-form-grid-http">
                  <FormField label="请求方式">
                    <Select
                      ariaLabel="HTTP 请求方式"
                      value={j}
                      options={HTTP_METHOD_OPTIONS}
                      onChange={(s) => {
                        ye(s);
                        De();
                      }}
                    />
                  </FormField>
                  <FormField label="预期状态码">
                    <div className="flex items-center gap-2">
                      <Select
                        ariaLabel="预期状态码模式"
                        value={Xe}
                        options={STATUS_CODE_MODES}
                        onChange={(s) => {
                          je(s);
                          De();
                        }}
                      />
                      {Xe === "exact" ? (
                        <Input
                          value={ut}
                          placeholder="200,204"
                          onChange={(s) => {
                            Ce(s.currentTarget.value);
                            De();
                          }}
                        />
                      ) : null}
                    </div>
                  </FormField>
                </div>
                <FormField
                  label={editingTarget ? "监测网址" : "监测网址（支持每行一个批量创建）"}
                  htmlFor="mon-unified-http-urls"
                >
                  <Textarea
                    id="mon-unified-http-urls"
                    rows={editingTarget ? 2 : 3}
                    value={Ee}
                    placeholder={`https://example.com
https://api.example.com/healthz`}
                    onChange={(s) => {
                      Re(s.currentTarget.value);
                      De();
                    }}
                  />
                </FormField>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button size="sm" variant="default" disabled={n} onClick={() => void wl()}>
                    {n ? "正在测试…" : "立即测试"}
                  </Button>
                  {v ? <Badge tone={v.tone}>{v.text}</Badge> : null}
                </div>
                <div className="mon-simple-row">
                  <span>在公开状态页展示（/service-status）</span>
                  <Switch
                    checked={Be}
                    label="在公开状态页展示"
                    onChange={(s) => {
                      r(s);
                      De();
                    }}
                  />
                </div>
                <div className="mon-simple-row">
                  <div className="flex flex-col gap-0.5">
                    <span>连续失败时触发服务异常告警</span>
                    <span className="mon-meta-text">所有监测节点都失败才算异常</span>
                    <RuleOwner owner={B} on={c} />
                  </div>
                  <Switch
                    checked={c}
                    label="服务异常告警开关"
                    onChange={(s) => {
                      w(s);
                      De();
                    }}
                  />
                </div>
                <details className="mon-details">
                  <summary className="text-xs text-theme-secondary cursor-pointer">
                    高级请求设置（请求头、响应断言与超时）
                  </summary>
                  <div className="flex flex-col gap-3 pt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <FormField label="超时（秒）" htmlFor="mon-http-timeout">
                        <NumberInput
                          id="mon-http-timeout"
                          min={1}
                          max={30}
                          value={z}
                          onChange={(s) => {
                            st(s.currentTarget.value);
                            De();
                          }}
                        />
                      </FormField>
                      <FormField label="响应断言">
                        <Select
                          ariaLabel="响应断言规则"
                          value={bt}
                          options={ASSERTION_OPTIONS}
                          onChange={(s) => {
                            Ht(s);
                            De();
                          }}
                        />
                      </FormField>
                      {bt ? (
                        <FormField label="匹配文本">
                          <Input
                            value={wt}
                            placeholder="ok"
                            onChange={(s) => {
                              pt(s.currentTarget.value);
                              De();
                            }}
                          />
                        </FormField>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-4">
                      <Checkbox
                        checked={Fe}
                        label="跟随重定向"
                        onChange={(s) => {
                          xe(s);
                          De();
                        }}
                      />
                      <Checkbox
                        checked={Le}
                        label="跳过 TLS 证书校验"
                        onChange={(s) => {
                          _e(s);
                          De();
                        }}
                      />
                    </div>
                    {["POST", "PUT", "PATCH", "DELETE"].includes(j) ? (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-end justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <FormField label="请求体格式">
                              <Select
                                ariaLabel="请求体格式"
                                value={yt}
                                options={BODY_FORMATS}
                                onChange={(s) => {
                                  it(s);
                                  De();
                                }}
                              />
                            </FormField>
                          </div>
                          {Rt && !qt ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                gt("");
                                vt(true);
                                De();
                              }}
                            >
                              清除已存请求体
                            </Button>
                          ) : null}
                        </div>
                        <FormField label="请求体内容" htmlFor="mon-http-body">
                          <Textarea
                            id="mon-http-body"
                            rows={3}
                            value={kt}
                            placeholder={
                              Rt && !qt
                                ? "已保存请求体，留空保持不变"
                                : Rt && qt
                                  ? "保存后将清空已存请求体"
                                  : yt === "json"
                                    ? '{"ping": true}'
                                    : "输入请求体文本"
                            }
                            onChange={(s) => {
                              const value = s.currentTarget.value;
                              gt(value);
                              if (value) {
                                vt(false);
                              }
                              De();
                            }}
                          />
                        </FormField>
                      </div>
                    ) : null}
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-theme-secondary">自定义请求头</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            ht((s) => [
                              ...s,
                              {
                                id: `h-${Date.now()}`,
                                name: "",
                                value: "",
                              },
                            ])
                          }
                        >
                          添加请求头
                        </Button>
                      </div>
                      {It.map((s, m) => (
                        <div className="mon-header-row" key={s.id}>
                          <Input
                            value={s.name}
                            placeholder="Header 名称"
                            onChange={(M) => {
                              const Y = [...It];
                              Y[m] = {
                                ...s,
                                name: M.currentTarget.value,
                              };
                              ht(Y);
                              De();
                            }}
                          />
                          <Input
                            value={s.value}
                            placeholder={s.persistedName ? "留空保持原值" : "Header 值"}
                            onChange={(M) => {
                              const Y = [...It];
                              Y[m] = {
                                ...s,
                                value: M.currentTarget.value,
                              };
                              ht(Y);
                              De();
                            }}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (s.persistedName) {
                                Tt((M) => {
                                  if (M.includes(s.persistedName)) {
                                    return M;
                                  }
                                  return [...M, s.persistedName];
                                });
                              }
                              ht((M) => M.filter((Y, ge) => ge !== m));
                              De();
                            }}
                          >
                            移除
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                </details>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <h3 className="mon-form-section-title">检测平台范围</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(streamingGroups.length
                    ? streamingGroups
                    : [
                        {
                          id: "globe",
                          label: "跨国平台",
                        },
                        {
                          id: "ai",
                          label: "AI 平台",
                        },
                      ]
                  ).map((s) => {
                    const m = O.includes(s.id);
                    return (
                      <div className="mon-check-pill" data-selected={m ? "true" : "false"} key={s.id}>
                        <Checkbox
                          className="mon-check-pill-control"
                          checked={m}
                          label={groupScopeLabel([s.id], streamingGroups)}
                          onChange={(M) => {
                            le((Y) => {
                              if (M) {
                                return [...new Set([...Y, s.id])];
                              }
                              return Y.filter((ge) => ge !== s.id);
                            });
                            De();
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="mon-meta-text m-0">按节点出口自动检测 IPv4 与 IPv6，无需填写目标地址。</p>
                {Ye ? (
                  <Banner tone="warning">有节点没成功，再点一次保存会重试这几台：{Ye}</Banner>
                ) : null}
              </div>
            )}
          </section>
          <section className="mon-form-section">
            {S === "mtr" ? (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="检测周期">
                    <SegmentedControl
                      ariaLabel="路由检测周期"
                      value={f}
                      onChange={(s) => {
                        L(s);
                        De();
                      }}
                      options={MTR_INTERVAL_OPTIONS}
                    />
                  </FormField>
                  <FormField label="单次发包次数（1–20）" htmlFor="mon-unified-mtr-count">
                    <NumberInput
                      id="mon-unified-mtr-count"
                      min={1}
                      max={20}
                      value={String(he)}
                      onChange={(s) => {
                        me(Number(s.currentTarget.value) || 10);
                        De();
                      }}
                    />
                  </FormField>
                </div>
                <div className="mon-simple-row">
                  <div className="flex flex-col gap-0.5">
                    <span>路由线路发生变更时发送通知</span>
                    <RuleOwner owner={Lt?.alertOwner} on={$t} />
                  </div>
                  <Switch
                    checked={$t}
                    label="路由变更通知"
                    onChange={(s) => {
                      Pt(s);
                      De();
                    }}
                  />
                </div>
                {Lt?.capacityWarning ? <Banner tone="warning">{Lt.capacityWarning.message}</Banner> : null}
              </div>
            ) : S === "streaming" ? (
              <div className="flex flex-col gap-3">
                <div className="mon-simple-row">
                  <span>启用定时自动巡检</span>
                  <Switch
                    checked={N}
                    label="启用流媒体定时巡检"
                    onChange={(s) => {
                      autoTouched.current = true;
                      E(s);
                      De();
                    }}
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <FormField label="周期类型">
                    <Select
                      ariaLabel="周期类型"
                      value={Se.preset}
                      options={SCHEDULE_TYPES}
                      onChange={(s) => {
                        g((m) => ({
                          ...m,
                          preset: s,
                        }));
                        De();
                      }}
                    />
                  </FormField>
                  {Se.preset === "interval" ? (
                    <FormField label="间隔">
                      <Select
                        ariaLabel="间隔小时"
                        value={String(Se.intervalHours)}
                        options={INTERVAL_HOURS}
                        onChange={(s) => {
                          g((m) => ({
                            ...m,
                            intervalHours: Number(s) || 6,
                          }));
                          De();
                        }}
                      />
                    </FormField>
                  ) : null}
                  {Se.preset === "weekly" ? (
                    <FormField label="星期">
                      <Select
                        ariaLabel="星期"
                        value={String(Se.weekday)}
                        options={WEEKDAYS}
                        onChange={(s) => {
                          g((m) => ({
                            ...m,
                            weekday: Number(s),
                          }));
                          De();
                        }}
                      />
                    </FormField>
                  ) : null}
                  {Se.preset !== "interval" ? (
                    <FormField label="执行小时（0–23，UTC+8）">
                      <NumberInput
                        min={0}
                        max={23}
                        value={String(Se.hour)}
                        onChange={(s) => {
                          g((m) => ({
                            ...m,
                            hour: Number(s.currentTarget.value) || 0,
                          }));
                          De();
                        }}
                      />
                    </FormField>
                  ) : null}
                </div>
                {ie ? <div className="mon-meta-text">{ie}</div> : null}
              </div>
            ) : (
              <div className="mon-simple-row">
                <span>检测周期</span>
                <span className="mon-meta-text">
                  {"跟随全站连续采样（每 "}
                  {defaultIntervalSec}
                  {" 秒）"}
                </span>
              </div>
            )}
          </section>
          <section className="mon-form-section">
            <FormField label="适用节点">
              <SegmentedControl
                ariaLabel="适用节点范围"
                value={jt}
                onChange={(s) => {
                  scopeTouched.current = true;
                  zt(s);
                  mn([]);
                  De();
                }}
                options={[
                  {
                    value: "all",
                    label:
                      S === "mtr"
                        ? `全部节点${nodesUnread ? "" : ` (${nodes.length - windowsSids.size})`}`
                        : S === "streaming"
                          ? `全部可用节点${streamUnread ? "" : ` (${streamAll.ids.length})`}`
                          : `全部在线节点${nodesUnread ? "" : ` (${Ca.length})`}`,
                  },
                  {
                    value: "group",
                    label: "按分组 / 标签",
                  },
                  {
                    value: "sids",
                    label: "指定节点",
                  },
                ]}
              />
            </FormField>
            {nodesUnread || (S === "streaming" && streamUnread) ? (
              <Banner
                actions={
                  <Button
                    size="sm"
                    icon="retry"
                    loading={nodesRetry.busy}
                    onClick={() => void nodesRetry.run(onReloadNodes, {})}
                  >
                    重试
                  </Button>
                }
              >
                {S === "streaming" && streamUnread
                  ? readErrorMessage(streamingError, "流媒体检测状态")
                  : readErrorMessage(nodesError, "节点列表")}
              </Banner>
            ) : null}
            {jt === "all" && S === "streaming" ? (
              <p className="mon-meta-text m-0">
                按现在在线的节点生成，以后新加的要另外添加。
                {streamAll.skipped ? `${streamAll.skipped}，没有包含在内。` : ""}
              </p>
            ) : null}
            {jt === "all" && S === "mtr" && windowsSids.size > 0 ? (
              <p className="mon-meta-text m-0">
                不含 Windows {windowsSids.size} 台：Windows 探针暂不支持路由检测。
              </p>
            ) : null}
            {jt === "group" ? (
              <div className="flex flex-col gap-3">
                {groups.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="mon-meta-text">服务器分组</span>
                    <div className="flex flex-wrap gap-1.5">
                      {groups.map((s) => {
                        const m = String(s.id);
                        const M = tn.includes(m);
                        return (
                          <Button
                            size="sm"
                            variant={M ? "primary" : "default"}
                            onClick={() => {
                              scopeTouched.current = true;
                              Yt((Y) => {
                                if (Y.includes(m)) {
                                  return Y.filter((ge) => ge !== m);
                                }
                                return [...Y, m];
                              });
                              De();
                            }}
                            key={m}
                          >
                            {s.name}
                            {" ("}
                            {cl.get(m) || 0})
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                {as.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="mon-meta-text">节点标签</span>
                    <div className="flex flex-wrap gap-1.5">
                      {as.map(({ tag, count }) => {
                        const M = Ke.includes(tag);
                        return (
                          <Button
                            size="sm"
                            variant={M ? "primary" : "default"}
                            onClick={() => {
                              scopeTouched.current = true;
                              Gt((Y) => {
                                if (Y.includes(tag)) {
                                  return Y.filter((ge) => ge !== tag);
                                }
                                return [...Y, tag];
                              });
                              De();
                            }}
                            key={tag}
                          >
                            #{tag}
                            {" ("}
                            {count})
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <p className="mon-meta-text m-0">
                  {S === "mtr"
                    ? "路由方案支持动态范围：后续新增符合所选分组或标签的节点会自动加入。"
                    : "保存时按当前匹配的节点生成绑定名单。"}
                </p>
              </div>
            ) : null}
            {jt === "sids" ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="筛选节点列表"
                    value={ln}
                    placeholder="搜索节点名称、ID 或标签"
                    onChange={(s) => {
                      xn(s.currentTarget.value);
                      sa(1);
                    }}
                  />
                  <span className="mon-meta-text whitespace-nowrap tabular-nums">
                    {"已选 "}
                    {vn.length}
                    {" 台"}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {ms.map((s) => {
                    const m = String(s.sid || s.id);
                    const M = vn.includes(m);
                    const noRoute = S === "mtr" && windowsSids.has(m); // Windows 探针测不了路由
                    return (
                      <div
                        className="mon-node-option"
                        data-picker-sid={m}
                        data-selected={M ? "true" : "false"}
                        key={m}
                      >
                        <Checkbox
                          className="mon-node-option-check"
                          checked={M}
                          disabled={noRoute && !M}
                          label={noRoute ? `${s.name}（Windows 不支持）` : s.name}
                          onChange={(Y) => {
                            scopeTouched.current = true;
                            Dt((ge) => {
                              if (Y) {
                                return [...new Set([...ge, m])];
                              }
                              return ge.filter((_) => _ !== m);
                            });
                            De();
                          }}
                        />
                      </div>
                    );
                  })}
                  {ms.length === 0 && !nodesUnread ? (
                    <div className="mon-meta-text py-3 text-center">没有匹配的节点</div>
                  ) : null}
                </div>
                {Vn > 1 ? (
                  <div className="flex items-center justify-between pt-1">
                    <span className="mon-meta-text tabular-nums">
                      {(Pn - 1) * PREVIEW_PAGE_SIZE + 1}–{Math.min(Pn * PREVIEW_PAGE_SIZE, ia.length)}
                      {" /"} {ia.length}
                      {" · 第 "}
                      {Pn}
                      {" / "}
                      {Vn}
                      {" 页"}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="default"
                        disabled={Pn <= 1}
                        onClick={() => sa((s) => Math.max(1, s - 1))}
                      >
                        上一页
                      </Button>
                      <Button
                        size="sm"
                        variant="default"
                        disabled={Pn >= Vn}
                        onClick={() => sa((s) => Math.min(Vn, s + 1))}
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      </Drawer>
      {Sl}
    </>
  );
}
function TargetNodesDrawer({
  open,
  target,
  targetName,
  initialSelectedIds,
  nodes,
  groups,
  nodeStatus,
  onSelectionChange,
  onSaved,
  onClose,
}) {
  const [re, F] = useState(() => new Set(initialSelectedIds));
  const [ue, X] = useState("group");
  const [I, A] = useState("");
  const [oe, J] = useState("");
  const [ne, U] = useState("");
  const [D, ve] = useState(false);
  const [H, ee] = useState(() => new Set());
  const [pe, te] = useState("idle");
  const [q, K] = useState(null);
  const [Ae, S] = useState(0);
  const [ze, se] = useState(false);
  const [fe, we] = useState({});
  const [nt, rt] = useState(null);
  const [Ve, qe] = useState(target);
  const Ge = useRef(null);
  const W = useRef(null);
  const Te = useRef(0);
  const ke = useRef(target);
  ke.current = Ve;
  const Me = useRef(pe);
  Me.current = pe;
  const $e = !!!target || pe === "ready";
  // 目标现在存着的节点勾选
  const savedSelection = (B) => {
    const mode = bindingModeOf(B);
    if (mode === "all") {
      return new Set(nodes.map((xe) => String(xe.id)));
    }
    if (mode === "online") {
      return new Set(
        Array.isArray(B.runtime_node_ids)
          ? B.runtime_node_ids.map(String)
          : nodes.filter((xe) => isNodeOnline(String(xe.id), nodeStatus)).map((xe) => String(xe.id)),
      );
    }
    return new Set(bindingNodeIds(B));
  };
  const savedSelectionRef = useRef(savedSelection);
  savedSelectionRef.current = savedSelection;
  const Ie = () => {
    if (Ge.current !== null) {
      window.clearTimeout(Ge.current);
      Ge.current = null;
    }
  };
  useEffect(() => {
    if (!open) {
      return;
    }
    qe(target);
    we({});
    rt(null);
    K(null);
    A("");
    J("");
    U("");
    ve(false);
    W.current = null;
    Ie();
    if (!target) {
      F(new Set(initialSelectedIds));
      te("ready");
      return;
    }
    F(new Set());
    te("loading");
    const abortController = new AbortController();
    let w = false;
    getMonitorTarget(target.id, abortController.signal)
      .then((B) => {
        if (w) {
          return;
        }
        qe(B);
        we(B.node_probe_states && typeof B.node_probe_states === "object" ? B.node_probe_states : {});
        const de = B.dual_companion?.node_probe_states;
        rt(de && typeof de === "object" ? de : null);
        F(savedSelection(B));
        te("ready");
      })
      .catch((B) => {
        if (!(w || abortController.signal.aborted)) {
          F(new Set());
          K(B);
          te("error");
        }
      });
    return () => {
      w = true;
      abortController.abort();
    };
  }, [open, target?.id, Ae]);
  useEffect(() => Ie, []);
  const Ze = useCallback(
    async (c) => {
      const ke_current = ke.current;
      if (!ke_current) {
        onSelectionChange?.(c);
        return;
      }
      const B = ++Te.current;
      const de =
        !!ke_current.auto_assign ||
        ke_current.mode === "all" ||
        ke_current.binding_mode === "all" ||
        ke_current.binding_mode === "online";
      se(true);
      try {
        const Fe = await runWithToast(
          () =>
            updateMonitorTarget(ke_current.id, {
              region_id: ke_current.region_id,
              name: ke_current.name,
              host: ke_current.host,
              port: ke_current.port ?? null,
              test_type: ke_current.test_type || "tcping",
              description: ke_current.description || "",
              mode: "specific",
              node_ids: c,
              auto_assign: null,
            }),
          {
            action: "自动保存节点配置",
            method: "PUT",
            successMessage: de ? "已切换为指定节点并自动保存" : "节点配置已自动保存",
          },
        );
        if (Fe.ok && B === Te.current) {
          const xe = {
            ...ke_current,
            ...Fe.value,
            mode: "specific",
            auto_assign: null,
            binding_mode: "manual",
            binding_node_ids: c,
            binding_node_count: c.length,
            node_id: c.length > 0 ? JSON.stringify(c) : null,
          };
          qe(xe);
          onSaved?.(xe, c);
        } else if (!Fe.ok && B === Te.current && !W.current) {
          // 没存上：勾选退回存着的样子；能读到就以面板上的为准
          const saved = await getMonitorTarget(ke_current.id).catch(() => null);
          if (B === Te.current && !W.current && ke.current?.id === ke_current.id) {
            if (saved) {
              qe(saved);
            }
            F(savedSelectionRef.current(saved || ke.current));
          }
        }
      } finally {
        if (B === Te.current) {
          se(false);
        }
      }
    },
    [onSaved, onSelectionChange],
  );
  const We = useCallback(
    (c) => {
      if (!ke.current) {
        onSelectionChange?.(c);
        return;
      }
      if (Me.current === "ready") {
        if (c.length === 0) {
          Ie();
          W.current = null;
          n_2("手动选择监控节点时至少需要选择一台节点", "warning");
          return;
        }
        W.current = c;
        Ie();
        Ge.current = window.setTimeout(() => {
          Ge.current = null;
          const W_current = W.current;
          W.current = null;
          if (W_current && W_current.length > 0) {
            Ze(W_current);
          }
        }, 500);
      }
    },
    [onSelectionChange, Ze],
  );
  const at = useCallback(() => {
    Ie();
    if (W.current && W.current.length > 0 && ke.current && Me.current === "ready") {
      const c = W.current;
      W.current = null;
      Ze(c);
    }
    onClose();
  }, [onClose, Ze]);
  const p = useMemo(() => new Map(groups.map((c) => [String(c.id), c.name])), [groups]);
  const $ = useMemo(() => {
    const set = new Set();
    for (const w of nodes) {
      const B = nodeCountryCode(w, nodeStatus);
      if (B) {
        set.add(B);
      }
    }
    return Array.from(set)
      .sort((w, B) => c_3(w).localeCompare(c_3(B), "zh-CN") || w.localeCompare(B))
      .map((code) => ({
        code,
        label: c_3(code),
      }));
  }, [nodes, nodeStatus]);
  const j = useMemo(() => {
    const set = new Set();
    for (const w of nodes) {
      for (const B of nodeTags(w, nodeStatus)) {
        set.add(B);
      }
    }
    return Array.from(set).sort();
  }, [nodes, nodeStatus]);
  const ye = useMemo(
    () =>
      nodes.filter((c) => {
        if (D && !isNodeOnline(String(c.id), nodeStatus)) {
          return false;
        }
        if (I) {
          const w = groupIdsOf(c);
          if (I === "__ungrouped__" ? w.length > 0 : !w.includes(I)) {
            return false;
          }
        }
        return !(
          (oe && nodeCountryCode(c, nodeStatus) !== oe) ||
          (ne && !nodeTags(c, nodeStatus).includes(ne))
        );
      }),
    [nodes, nodeStatus, D, I, oe, ne],
  );
  const Ee = useMemo(() => {
    const c = new Map(
      groups.map((de) => [
        String(de.id),
        {
          id: String(de.id),
          name: de.name,
          items: [],
        },
      ]),
    );
    const w = [];
    for (const de of ye) {
      const Fe = groupIdsOf(de).filter((xe) => c.has(xe));
      if (Fe.length === 0) {
        w.push(de);
      } else {
        for (const xe of Fe) {
          c.get(xe).items.push(de);
        }
      }
    }
    const B = Array.from(c.values()).filter((de) => de.items.length > 0);
    if (w.length > 0) {
      B.push({
        id: "__ungrouped__",
        name: "未分组",
        items: w,
      });
    }
    return B;
  }, [ye, groups]);
  const Re = (c) => {
    if ($e) {
      F(c);
      We(Array.from(c));
    }
  };
  const Xe = (c) => Re(toggleInSet(re, c));
  const je = (items) => {
    const w = items.every((de) => re.has(String(de.id)));
    const B = new Set(re);
    for (const de of items) {
      if (w) {
        B.delete(String(de.id));
      } else {
        B.add(String(de.id));
      }
    }
    Re(B);
  };
  const ut = () => {
    A("");
    J("");
    U("");
    ve(false);
  };
  const Ce = !!(I || oe || ne || D);
  const Be = target ? `选择探测节点 · ${target.name}` : `选择探测节点 · ${targetName || "新建目标"}`;
  const r = (c) => {
    const w = fe[c];
    const B = nt?.[c];
    if (!w && !B) {
      return null;
    }
    const de = (xe, Le) => {
      if (Le) {
        if (Le.status === "not_applicable") {
          return `${xe}${Le.reason || "不适用"}`;
        }
        if (Le.avgTime != null && Number.isFinite(Le.avgTime)) {
          return `${xe}${Math.round(Le.avgTime)} ms${Le.address ? ` ${Le.address}` : ""}`;
        }
        if (Le.reason) {
          return `${xe}${Le.reason}`;
        }
        return null;
      }
      return null;
    };
    const Fe = [de(nt ? "IPv4: " : "", w), de("IPv6: ", B)].filter(Boolean);
    if (Fe.length) {
      return <span className="text-11 mon-meta-text tabular-nums">{Fe.join(" · ")}</span>;
    }
    return null;
  };
  return (
    <Drawer
      open={open}
      title={Be}
      size="wide"
      onClose={at}
      footer={
        <FormDrawerFooter
          left={
            target ? (ze ? "正在保存节点配置" : "勾选变更自动保存") : `已选 ${re.size} / ${nodes.length} 台`
          }
          extra={
            <Button variant="primary" onClick={at}>
              完成
            </Button>
          }
        />
      }
    >
      <div className="flex flex-col gap-3.5 min-w-0">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <span className="mon-meta-text">
            {"已选 "}
            <strong>{re.size}</strong>
            {" / "}
            {nodes.length}
            {" 台节点"}
          </span>
          <span className="mon-meta-text">
            {"当前显示 "}
            {ye.length}
            {" 台"}
          </span>
        </div>
        <div className="mon-surface-box">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <SubTabs
              size="sm"
              value={ue}
              onChange={X}
              ariaLabel="节点筛选维度"
              items={[
                {
                  id: "group",
                  label: "分组",
                },
                {
                  id: "country",
                  label: "国家",
                },
                {
                  id: "tag",
                  label: "标签",
                },
              ]}
            />
            <Button size="sm" aria-pressed={D} onClick={() => ve((c) => !c)}>
              仅看在线
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ue === "group" ? (
              <>
                <Button size="sm" aria-pressed={I === ""} onClick={() => A("")}>
                  全部
                </Button>
                {groups.map((c) => (
                  <Button
                    size="sm"
                    aria-pressed={I === String(c.id)}
                    onClick={() =>
                      A((w) => {
                        if (w === String(c.id)) {
                          return "";
                        }
                        return String(c.id);
                      })
                    }
                    key={c.id}
                  >
                    {c.name}
                  </Button>
                ))}
                <Button
                  size="sm"
                  aria-pressed={I === "__ungrouped__"}
                  onClick={() =>
                    A((c) => {
                      if (c === "__ungrouped__") {
                        return "";
                      }
                      return "__ungrouped__";
                    })
                  }
                >
                  未分组
                </Button>
              </>
            ) : ue === "country" ? (
              $.length > 0 ? (
                $.map((c) => (
                  <Button
                    size="sm"
                    className="mon-country-chip"
                    data-country-code={c.code}
                    aria-pressed={oe === c.code}
                    onClick={() =>
                      J((w) => {
                        if (w === c.code) {
                          return "";
                        }
                        return c.code;
                      })
                    }
                    key={c.code}
                  >
                    <CountryFlag code={c.code} size="xs" />
                    <span>{c.label}</span>
                  </Button>
                ))
              ) : (
                <span className="mon-meta-text">无可用国家标签</span>
              )
            ) : j.length > 0 ? (
              j.map((c) => (
                <Button
                  size="sm"
                  aria-pressed={ne === c}
                  onClick={() =>
                    U((w) => {
                      if (w === c) {
                        return "";
                      }
                      return c;
                    })
                  }
                  key={c}
                >
                  {c}
                </Button>
              ))
            ) : (
              <span className="mon-meta-text">无可用节点标签</span>
            )}
          </div>
          <div className="flex items-center flex-wrap gap-1.5">
            <Button
              size="sm"
              disabled={!$e || ye.length === 0}
              onClick={() => Re(new Set([...re, ...ye.map((c) => String(c.id))]))}
            >{`选择当前显示 (${ye.length})`}</Button>
            <Button size="sm" variant="ghost" disabled={!$e || re.size === 0} onClick={() => Re(new Set())}>
              清空已选
            </Button>
            {Ce ? (
              <Button size="sm" variant="ghost" onClick={ut}>
                清除筛选
              </Button>
            ) : null}
          </div>
        </div>
        {pe === "loading" ? (
          <CA_2 count={4} />
        ) : pe === "error" ? (
          <R_3
            error={q}
            fallbackTitle="读取目标节点绑定失败"
            onRetry={() => S((c) => c + 1)}
            size="compact"
          />
        ) : nodes.length === 0 ? (
          <EmptyState title="尚无可用探测节点" size="compact" />
        ) : Ee.length === 0 ? (
          <EmptyState
            title="没有符合条件的节点"
            size="compact"
            action={{
              label: "清除筛选",
              onClick: ut,
            }}
          />
        ) : (
          <div className="flex flex-col gap-3 min-w-0">
            {Ee.map((c) => {
              const w = H.has(c.id);
              const length = c.items.filter((Fe) => re.has(String(Fe.id))).length;
              const de = length === c.items.length && c.items.length > 0;
              return (
                <section className="surface-block p-3" key={c.id}>
                  <header className="flex items-center justify-between flex-wrap gap-2">
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      data-variant="ghost"
                      aria-expanded={!w}
                      onClick={() => ee((Fe) => toggleInSet(Fe, c.id))}
                    >
                      <I_3 name={w ? "open" : "expand"} size="xs" />
                      <span>{c.name}</span>
                      <span className="mon-meta-text">
                        {length}/{c.items.length}
                      </span>
                    </button>
                    <Button size="sm" variant="ghost" disabled={!$e} onClick={() => je(c.items)}>
                      {de ? "取消全选" : "全选本组"}
                    </Button>
                  </header>
                  {w ? null : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2">
                      {c.items.map((Fe) => {
                        const xe = String(Fe.id);
                        const Le = re.has(xe);
                        const _e = isNodeOnline(xe, nodeStatus);
                        const z = groupIdsOf(Fe)
                          .map((st) => p.get(st))
                          .filter(Boolean);
                        return (
                          <div
                            className="mon-node-option"
                            data-selected={Le ? "true" : undefined}
                            data-node-id={xe}
                            key={`${c.id}-${xe}`}
                          >
                            <Checkbox
                              className="mon-node-option-check"
                              checked={Le}
                              onChange={() => Xe(xe)}
                              label={
                                <span className="flex flex-col gap-0.5 min-w-0 flex-1">
                                  <span className="flex items-center justify-between gap-1.5">
                                    <strong className="text-13 truncate">{Fe.name || xe}</strong>
                                    <Badge tone={_e ? "success" : "neutral"} dot>
                                      {_e ? "在线" : "离线"}
                                    </Badge>
                                  </span>
                                  {z.length > 1 ? (
                                    <span className="mon-meta-text">{z.join(" · ")}</span>
                                  ) : null}
                                  {r(xe)}
                                </span>
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </Drawer>
  );
}
const RESULT_STATUS_FILTERS = [
  {
    value: "all",
    label: "全部状态",
  },
  {
    value: "healthy",
    label: "全部正常",
  },
  {
    value: "issue",
    label: "存在异常",
  },
];
function resultStatus(a) {
  const d = String(a.execution_status || "").toLowerCase();
  const i = String(a.result_status || a.status || "").toLowerCase();
  if (a.fresh === false) {
    return {
      label: "已过期",
      tone: "neutral",
    };
  }
  if (d === "config_failed") {
    return {
      label: "配置变更",
      tone: "warning",
    };
  }
  if (d === "not_applicable") {
    return {
      label: "不可用",
      tone: "neutral",
    };
  }
  if (a.success === true || i === "online" || i === "ok" || i === "success") {
    return {
      label: a.status_code ? `正常 · HTTP ${a.status_code}` : "正常",
      tone: "success",
    };
  }
  if (a.success === false || i === "offline" || i === "failed" || i === "error" || i === "warning") {
    return {
      label: a.status_code ? `失败 · HTTP ${a.status_code}` : "失败",
      tone: "danger",
    };
  }
  return {
    label: a.status_code ? `HTTP ${a.status_code}` : "未知",
    tone: "neutral",
  };
}
// 写明哪几类没读到：有上次的结果就说显示的是旧的，没有就说缺了什么，不然会被当成没配置过
function UnreadBanner({ parts, onRetry }) {
  const names = (list) => list.map((n) => n.label).join("、");
  const missing = parts.filter((n) => n.empty);
  const stale = parts.filter((n) => !n.empty);
  if (parts.length === 0) {
    return null;
  }
  return (
    <Banner
      tone="danger"
      actions={
        <Button size="sm" variant="default" onClick={onRetry}>
          重试
        </Button>
      }
    >
      {missing.length > 0 ? `${names(missing)}没有读取到，下面显示的不全。` : ""}
      {stale.length > 0 ? `${names(stale)}刷新失败，显示的是上次读取到的。` : ""}
    </Banner>
  );
}
function TargetsTab({
  loading,
  error,
  mtrError,
  streamingError,
  targets,
  regions,
  nodes,
  groups,
  nodeStatus,
  mtrPolicies,
  mtrPresets,
  mtrLoading,
  streamingNodes,
  streamingGroups,
  streamingPluginEnabled,
  intervalSec = 60,
  externalMethodFilter = null,
  onExternalMethodFilterConsumed,
  persistedState,
  onPersistState,
  onReloadAll,
  onOpenCreate,
  onOpenCreateWithPreset,
  onOpenEditScheme,
  onOpenEditTarget,
  onJumpToMtrPolicyNodes,
  onJumpToStreamingMatrix,
  onConfirm,
}) {
  const [K, Ae] = useState(() => externalMethodFilter ?? persistedState?.methodFilter ?? "all");
  const [S, ze] = useState(() => persistedState?.statusFilter ?? "all");
  const [se, fe] = useState(() => persistedState?.viewMode ?? "grouped");
  const [we, nt] = useState(() => persistedState?.search ?? "");
  const [rt, Ve] = useState(() => new Set());
  const [qe, Ge] = useState(null);
  const [W, Te] = useState(false);
  const [ke, Me] = useState(() => new Set());
  const [He, $e] = useState(false);
  const [Ie, Ze] = useState(false);
  const We = useDragCleanup(Ie);
  const [at, p] = useState({});
  const [$, j] = useState(null);
  const [ye, Ee] = useState(null);
  const [Re, Xe] = useState(null);
  const [je, ut] = useState(null);
  const [Ce, Be] = useState("7d");
  const [r, c] = useState(30);
  const w = useQuery(
    async (n) => {
      const l = je.id;
      const [target, history] = await Promise.all([getMonitorTarget(l, n), getHttpHistory(l, Ce, n)]);
      return {
        target,
        history,
      };
    },
    [je?.id, Ce],
    {
      enabled: !!je,
    },
  );
  useEffect(() => {
    if (externalMethodFilter) {
      Ae(externalMethodFilter);
      onExternalMethodFilterConsumed?.();
    }
  }, [externalMethodFilter, onExternalMethodFilterConsumed]);
  useEffect(() => {
    onPersistState?.({
      methodFilter: K,
      statusFilter: S,
      viewMode: se,
      search: we,
    });
  }, [K, S, se, we, onPersistState]);
  const B = useMemo(() => new Map(groups.map((n) => [String(n.id), n.name])), [groups]);
  const de = useMemo(() => new Map(nodes.map((n) => [String(n.sid || n.id), n.name])), [nodes]);
  const Fe = useMemo(
    () =>
      buildSchemeRows({
        targets: targets,
        regions,
        mtrPolicies,
        streamingNodes,
        streamingGroups,
        streamingPluginEnabled,
        groupNameMap: B,
        intervalSec,
      }),
    [
      targets,
      regions,
      mtrPolicies,
      streamingNodes,
      streamingGroups,
      streamingPluginEnabled,
      B,
      intervalSec,
    ],
  );
  const xe = useMemo(() => {
    const n = {
      all: Fe.length,
      tcping: 0,
      ping: 0,
      http: 0,
      mtr: 0,
      streaming: 0,
    };
    for (const l of Fe) {
      n[l.method] = (n[l.method] || 0) + 1;
    }
    return n;
  }, [Fe]);
  const Le = useMemo(() => {
    const n = we.trim().toLowerCase();
    return Fe.filter((l) => {
      if (
        (K !== "all" && l.method !== K) ||
        (S === "healthy" && l.healthTone !== "success") ||
        (S === "issue" && l.healthTone !== "warning" && l.healthTone !== "danger")
      ) {
        return false;
      }
      if (n) {
        return [
          l.name,
          l.groupName || "",
          l.scopeLabel,
          METHOD_SHORT[l.method],
          ...l.targets.map((x) => `${x.label} ${x.host}`),
        ]
          .join(" ")
          .toLowerCase()
          .includes(n);
      }
      return true;
    });
  }, [Fe, K, S, we]);
  const _e = useMemo(() => {
    return groupDualTargets(targets);
  }, [targets]);
  const z = useMemo(() => {
    const n = we.trim().toLowerCase();
    return _e.filter((l) => {
      const v = testTypeOf(l);
      if (K !== "all" && K !== v) {
        return false;
      }
      const x = displayStatusOf(l);
      if ((S === "healthy" && x !== "online") || (S === "issue" && x !== "warning" && x !== "offline")) {
        return false;
      }
      if (n) {
        return `${l.name} ${l.host} ${httpTargetLabel(l)}`.toLowerCase().includes(n);
      }
      return true;
    });
  }, [_e, K, S, we]);
  const st = useMemo(() => new Set(z.map((n) => n.id)), [z]);
  const bt = useRef(`${K}|${S}|${we}`);
  useEffect(() => {
    const n = `${K}|${S}|${we}`;
    if (bt.current === n || ((bt.current = n), ke.size === 0)) {
      return;
    }
    let l = 0;
    const set = new Set();
    for (const x of ke) {
      if (st.has(x)) {
        set.add(x);
      } else {
        l += 1;
      }
    }
    if (l > 0) {
      Me(set);
      n_2(`已自动移出 ${l} 个不在当前结果中的选中项`, "info");
    }
  }, [K, S, we, st, ke]);
  useEffect(() => {
    if (se !== "flat") {
      return;
    }
    const n = (l) => {
      if (document.querySelector(".ds-dialog")) {
        return;
      }
      const document_activeElement = document.activeElement;
      if (!(
        document_activeElement instanceof HTMLInputElement ||
        document_activeElement instanceof HTMLTextAreaElement ||
        document_activeElement instanceof HTMLSelectElement ||
        (document_activeElement instanceof HTMLElement && document_activeElement.isContentEditable)
      )) {
        if ((l.ctrlKey || l.metaKey) && l.key.toLowerCase() === "a") {
          if (z.length === 0) {
            return;
          }
          l.preventDefault();
          Me(new Set(z.map((R) => R.id)));
        } else {
          if (l.key === "Escape" && ke.size > 0) {
            Me(new Set());
          }
        }
      }
    };
    window.addEventListener("keydown", n);
    return () => window.removeEventListener("keydown", n);
  }, [se, z, ke.size]);
  const Ht = useMemo(() => z.filter((n) => ke.has(n.id)).length, [z, ke]);
  const wt = (n) => {
    Ve((l) => {
      const v = new Set(l);
      if (v.has(n)) {
        v.delete(n);
      } else {
        v.add(n);
      }
      return v;
    });
  };
  const pt = async () => {
    Te(true);
    try {
      await onReloadAll();
    } finally {
      Te(false);
    }
  };
  const yt = async (n, l) => {
    let v = n;
    const x = bindingModeOf(n);
    const R = bindingNodeIds(n);
    if (x === "manual" && R.length === 0) {
      try {
        const me = await getMonitorTarget(n.id);
        if (me) {
          v = me;
        }
      } catch {}
    }
    const T = bindingModeOf(v);
    const f =
      T === "all"
        ? {
            mode: "all",
            auto_assign: "all",
            node_ids: [],
          }
        : T === "online"
          ? {
              mode: "online",
              auto_assign: "online",
              node_ids: [],
            }
          : {
              mode: "specific",
              auto_assign: null,
              node_ids: bindingNodeIds(v),
            };
    const L = parseJsonObject(v.probe_config);
    const probe_config = {
      version: 2,
      enabled: l,
      url: L.url,
      method: L.method,
      bodyType: L.bodyType,
      expectedStatus: L.expectedStatus,
      assertion: L.assertion,
      followRedirects: L.followRedirects,
      tlsSkipVerify: L.tlsSkipVerify,
      timeoutSec: L.timeoutSec,
      publicStatusEnabled: L.publicStatusEnabled,
    };
    return {
      region_id: v.region_id,
      name: v.name,
      description: v.description || "",
      test_type: "http",
      probe_config,
      ...f,
    };
  };
  const it = (n) => de.get(n) || n;
  const kt = async (n, l) => {
    if (!(n.alwaysOn || qe)) {
      Ge(n.id);
      try {
        if (n.kind === "mtr" && n.mtrPolicy) {
          if (
            (
              await runWithToast(
                () =>
                  updateMtrPlan(n.mtrPolicy.id, {
                    enabled: l,
                  }),
                {
                  action: "切换路由方案状态",
                  successMessage: l ? `已启用「${n.name}」` : `已暂停「${n.name}」`,
                },
              )
            ).ok
          ) {
            await onReloadAll();
          }
          return;
        }
        if (n.kind === "streaming-group" && n.streamingPlan) {
          if (
            (
              await runWithToast(
                async () => {
                  const x = await setStreamingAutoCheck(n.streamingPlan.nodeIds, l);
                  batchResultMessage(x, it);
                },
                {
                  action: "切换流媒体巡检状态",
                  successMessage: l ? `已启用「${n.name}」` : `已暂停「${n.name}」`,
                },
              )
            ).ok
          ) {
            await onReloadAll();
          }
          return;
        }
        if (
          n.method === "http" &&
          n.rawTargets?.length &&
          (
            await runWithToast(
              async () => {
                for (const x of n.rawTargets) {
                  const R = await yt(x, l);
                  await updateMonitorTarget(x.id, R);
                }
              },
              {
                action: "切换 HTTP 状态",
                successMessage: l ? `已启用「${n.name}」` : `已暂停「${n.name}」`,
              },
            )
          ).ok
        ) {
          await onReloadAll();
        }
      } finally {
        Ge(null);
      }
    }
  };
  const gt = async (rawTarget, l) => {
    Ge(rawTarget.id);
    try {
      if (
        (
          await runWithToast(
            async () => {
              const x = await yt(rawTarget, l);
              await updateMonitorTarget(rawTarget.id, x);
            },
            {
              action: "切换目标状态",
              successMessage: l ? `已启用「${rawTarget.name}」` : `已暂停「${rawTarget.name}」`,
            },
          )
        ).ok
      ) {
        await onReloadAll();
      }
    } finally {
      Ge(null);
    }
  };
  const Rt = async (n) => {
    if (n.kind === "mtr" && n.mtrPolicy) {
      if (
        !(await onConfirm({
          title: `删除路由方案「${n.name}」？`,
          message: `将移除关联的 ${n.mtrPolicy.activeScheduleCount || n.nodeCount} 条定时路由计划，保留历史路由快照。`,
          confirmLabel: "删除方案",
          cancelLabel: "取消",
          tone: "danger",
        }))
      ) {
        return;
      }
      if (
        (
          await runWithToast(
            () =>
              deleteMtrPlan(n.mtrPolicy.id, {
                retainHistory: true,
              }),
            {
              action: "删除路由方案",
              successMessage: `已删除路由方案「${n.name}」`,
            },
          )
        ).ok
      ) {
        await onReloadAll();
      }
      return;
    }
    if (n.kind === "streaming-group" && n.streamingPlan) {
      if (
        !(await onConfirm({
          title: `暂停「${n.name}」？`,
          message: `将关闭该组 ${n.nodeCount} 台节点的流媒体定时自动巡检，历史解锁报告不受影响。`,
          confirmLabel: "暂停巡检",
          cancelLabel: "取消",
          tone: "danger",
        }))
      ) {
        return;
      }
      if (
        (
          await runWithToast(
            async () => {
              const x = await setStreamingAutoCheck(n.streamingPlan.nodeIds, false);
              batchResultMessage(x, it);
            },
            {
              action: "暂停巡检",
              successMessage: `已暂停 ${n.nodeCount} 台节点的自动巡检`,
            },
          )
        ).ok
      ) {
        await onReloadAll();
      }
      return;
    }
    if (n.rawTargets?.length) {
      const l = withDualCompanions(
        n.rawTargets.map((R) => R.id),
        _e,
      );
      if (
        !(await onConfirm({
          title:
            n.rawTargets.length > 1
              ? `删除方案「${n.name}」下的全部 ${n.rawTargets.length} 个监控目标？`
              : `删除监控目标「${n.name}」？`,
          message: "删除后将停止探测并清理对应目标的监控配置，此操作无法撤销。",
          confirmLabel: "删除",
          cancelLabel: "取消",
          tone: "danger",
        }))
      ) {
        return;
      }
      if (
        (
          await runWithToast(
            async () => {
              if (l.length === 1) {
                await deleteMonitorTarget(l[0]);
              } else {
                await batchDeleteTargets(l);
              }
            },
            {
              action: "删除监控目标",
              successMessage: `已删除「${n.name}」`,
            },
          )
        ).ok
      ) {
        await onReloadAll();
      }
    }
  };
  const ot = async (n) => {
    if (
      !(await onConfirm({
        title: `删除监控目标「${n.name}」？`,
        message: "删除后将停止该目标的周期探测，此操作无法撤销。",
        confirmLabel: "删除",
        cancelLabel: "取消",
        tone: "danger",
      }))
    ) {
      return;
    }
    const v = withDualCompanions([n.id], _e);
    if (
      (
        await runWithToast(
          async () => {
            if (v.length === 1) {
              await deleteMonitorTarget(v[0]);
            } else {
              await batchDeleteTargets(v);
            }
          },
          {
            action: "删除监控目标",
            successMessage: `已删除「${n.name}」`,
          },
        )
      ).ok
    ) {
      await onReloadAll();
    }
  };
  const qt = async () => {
    if (ke.size === 0) {
      return;
    }
    const n = _e.filter((T) => ke.has(T.id));
    const l = n
      .slice(0, 5)
      .map((T) => T.name)
      .join("、");
    if (
      !(await onConfirm({
        title: `删除已选的 ${n.length} 个监控目标？`,
        message: `将删除：${l}${n.length > 5 ? ` 等 ${n.length} 项` : ""}。此操作无法撤销。`,
        confirmLabel: "删除",
        cancelLabel: "取消",
        tone: "danger",
      }))
    ) {
      return;
    }
    const x = withDualCompanions(Array.from(ke), _e);
    const result = await runWithToast(() => batchDeleteTargets(x, { partial: true }), {
      action: "批量删除监控目标",
    });
    if (result.ok) {
      const { failed } = result.value;
      n_2(
        failed > 0 ? `有 ${failed} 个没有删除成功，请刷新后重试` : `已删除 ${n.length} 个监控目标`,
        failed > 0 ? "warning" : "success",
      );
      Me(new Set());
      await onReloadAll();
    }
  };
  const vt = useCallback(
    async (n) => {
      const previousTargetIds = withDualCompanions(
        _e.map((x) => x.id),
        _e,
      );
      const targetIds = withDualCompanions(n, _e);
      We();
      Ze(true);
      try {
        if (
          (
            await runWithToast(
              () =>
                saveTargetOrder({
                  targetIds,
                  previousTargetIds,
                }),
              {
                action: "保存目标顺序",
                successMessage: "目标顺序已保存",
              },
            )
          ).ok
        ) {
          await onReloadAll();
        }
      } finally {
        Ze(false);
        p({});
      }
    },
    [_e, onReloadAll, We],
  );
  const It = (n, l) => {
    const v = Math.max(1, Math.min(_e.length, Number(l) || 1));
    const x = _e.map((T) => T.id);
    const R = x.indexOf(n);
    if (!(R < 0 || R === v - 1)) {
      x.splice(R, 1);
      x.splice(v - 1, 0, n);
      vt(x);
    }
  };
  const ht = (n, l) => {
    l.preventDefault();
    const v = $;
    j(null);
    Ee(null);
    if (!v || v === n) {
      return;
    }
    const x = _e.map((f) => f.id);
    const R = x.indexOf(v);
    const T = x.indexOf(n);
    if (!(R < 0 || T < 0)) {
      x.splice(R, 1);
      x.splice(T, 0, v);
      vt(x);
    }
  };
  const Wt = useCallback((n) => {
    Be("7d");
    c(30);
    ut(n);
  }, []);
  const countLoading =
    (loading && targets.length === 0) ||
    (mtrLoading && mtrPolicies.length === 0 && targets.length === 0);
  const unread = useMemo(
    () =>
      [
        {
          label: "基础监控目标（TCP / Ping / HTTP）",
          methods: ["tcping", "ping", "http"],
          error,
          empty: targets.length === 0,
        },
        {
          label: "路由方案",
          methods: ["mtr"],
          error: mtrError,
          empty: mtrPolicies.length === 0,
        },
        {
          label: "流媒体方案",
          methods: ["streaming"],
          error: streamingError,
          empty: streamingNodes.length === 0,
        },
      ].filter((n) => n.error),
    [error, targets, mtrError, mtrPolicies, streamingError, streamingNodes],
  );
  const allUnread = error && targets.length === 0 && mtrPolicies.length === 0 && streamingNodes.length === 0;
  // 这种方式的方案没读到，也没有上次的结果
  const missingOf = (n) => unread.find((l) => l.empty && (n === "all" || l.methods.includes(n)));
  const xt = useMemo(() => {
    const n = (v) => {
      if (countLoading || missingOf(v)) {
        return undefined;
      }
      return xe[v];
    };
    const l = [
      {
        id: "all",
        label: "全部",
        count: n("all"),
        countLoading,
      },
      {
        id: "tcping",
        label: "TCP 端口",
        count: n("tcping"),
        countLoading,
      },
      {
        id: "ping",
        label: "Ping",
        count: n("ping"),
        countLoading,
      },
      {
        id: "http",
        label: "HTTP 服务",
        count: n("http"),
        countLoading,
      },
      {
        id: "mtr",
        label: "MTR 路由",
        count: n("mtr"),
        countLoading,
      },
    ];
    if (streamingPluginEnabled) {
      l.push({
        id: "streaming",
        label: "流媒体",
        count: n("streaming"),
        countLoading,
      });
    }
    return l;
  }, [countLoading, unread, xe, streamingPluginEnabled]);
  return (
    <div className="admin-entry-stack min-w-0" data-unified-monitor-list="true">
      {allUnread ? null : <UnreadBanner parts={unread} onRetry={() => void pt()} />}
      {allUnread ? (
        <Card>
          <R_3 error={error} fallbackTitle="监控列表读取失败" onRetry={() => void pt()} />
        </Card>
      ) : (
        <Card>
          <ListToolbar className="pb-3 border-b border-theme-divider">
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
              <SubTabs
                variant="pill"
                ariaLabel="监控方式筛选"
                value={K}
                onChange={(n) => {
                  Ae(n);
                  $e(false);
                }}
                items={xt}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="mon-unified-search"
                  aria-label="搜索监控方案或目标"
                  value={we}
                  placeholder="搜索名称、目标或分组"
                  onChange={(n) => nt(n.currentTarget.value)}
                />
                <Select
                  ariaLabel="状态筛选"
                  className="mon-filter-select"
                  value={S}
                  options={RESULT_STATUS_FILTERS}
                  onChange={(n) => ze(n)}
                />
                <SegmentedControl
                  ariaLabel="列表视图切换"
                  value={se}
                  onChange={(n) => {
                    fe(n);
                    if (n === "grouped") {
                      $e(false);
                    }
                  }}
                  options={[
                    {
                      value: "grouped",
                      label: "按方案",
                    },
                    {
                      value: "flat",
                      label: "平铺目标",
                    },
                  ]}
                />
                {se === "flat" && _e.length > 1 ? (
                  <Button size="sm" variant={He ? "primary" : "default"} onClick={() => $e((n) => !n)}>
                    {He ? "完成排序" : "调整顺序"}
                  </Button>
                ) : null}
                <IconButton icon="refresh" label="刷新监控列表" spin={W} onClick={() => void pt()} />
              </div>
            </div>
          </ListToolbar>
          {se === "flat" && ke.size > 0 ? (
            <div className="admin-batch-bar">
              <span className="text-xs text-theme-main tabular-nums">
                {"已选 "}
                {ke.size}
                {" 项 · 本页 "}
                {Ht}/{z.length}
              </span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => Me(new Set())}>
                  取消选择
                </Button>
                <Button size="sm" tone="danger" onClick={() => void qt()}>
                  批量删除
                </Button>
              </div>
            </div>
          ) : null}
          {countLoading ? (
            <div className="p-6">
              <CA_2 count={5} />
            </div>
          ) : se === "grouped" ? (
            Le.length === 0 && missingOf(K) ? (
              <div className="p-6">
                <R_3
                  error={missingOf(K).error}
                  fallbackTitle={`${missingOf(K).label}读取失败`}
                  onRetry={() => void pt()}
                />
              </div>
            ) : Le.length === 0 ? (
              <div className="p-6 flex flex-col gap-4">
                <EmptyState
                  title={we || K !== "all" || S !== "all" ? "没有匹配的监控方案" : "尚未创建监控"}
                  reason={
                    we || K !== "all" || S !== "all"
                      ? "可调整筛选条件或清空搜索关键词"
                      : "通过统一新建入口配置 TCP 端口、Ping、HTTP 网站、MTR 路由或流媒体巡检"
                  }
                  size="compact"
                  action={
                    we || K !== "all" || S !== "all"
                      ? {
                          label: "清空筛选",
                          onClick: () => {
                            nt("");
                            Ae("all");
                            ze("all");
                          },
                        }
                      : {
                          label: "新建监控",
                          onClick: () => onOpenCreate(K !== "all" ? K : undefined),
                        }
                  }
                />
                {!we && S === "all" && K !== "http" && K !== "streaming" && onOpenCreateWithPreset ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-empty-quick-presets="true">
                    {normalizePresets(mtrPresets).map((n) => {
                      const l = K === "mtr" ? "mtr" : K === "ping" ? "ping" : "tcping";
                      return (
                        <div className="surface-block p-3.5 flex flex-col justify-between gap-2.5" key={n.id}>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-2">
                              <strong className="text-14 font-medium">{n.name}</strong>
                              <Badge tone="info">{`${n.targets.length} 个目标`}</Badge>
                            </div>
                            <span className="mon-meta-text">{n.description}</span>
                          </div>
                          <div>
                            <Button
                              size="sm"
                              data-empty-quick-preset={n.id}
                              onClick={() => onOpenCreateWithPreset(n, l)}
                            >
                              套用此模板
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table admin-table-fixed mon-unified-table">
                  <thead>
                    <tr>
                      <th
                        style={{
                          width: "22%",
                        }}
                      >
                        方案 / 名称
                      </th>
                      <th
                        style={{
                          width: "8%",
                        }}
                      >
                        方式
                      </th>
                      <th
                        style={{
                          width: "22%",
                        }}
                      >
                        检测内容
                      </th>
                      <th
                        style={{
                          width: "11%",
                        }}
                      >
                        检测频率
                      </th>
                      <th
                        style={{
                          width: "11%",
                        }}
                      >
                        适用节点
                      </th>
                      <th
                        style={{
                          width: "12%",
                        }}
                      >
                        健康状态
                      </th>
                      <th
                        className="text-right"
                        style={{
                          width: "14%",
                        }}
                      >
                        状态与操作
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Le.map((n) => {
                      const l = (n.kind === "target-group" || n.kind === "mtr") && n.targets.length > 1;
                      const v = l && rt.has(n.id);
                      const x = n.targets.slice(0, 2);
                      const R = Math.max(0, n.targets.length - x.length);
                      const T =
                        n.kind === "target-single" && n.rawTargets?.length === 1 ? n.rawTargets[0] : null;
                      const f = T
                        ? n.method === "http"
                          ? `${httpMethodOf(T)} ${parseJsonObject(T.probe_config).url || T.host}`
                          : httpTargetLabel(T)
                        : null;
                      const L =
                        T && (T.address_family === "ipv4" || T.address_family === "ipv6")
                          ? T.address_family === "ipv6"
                            ? "IPv6"
                            : "IPv4"
                          : null;
                      const he = T ? bindingSummaryLines(T) : "";
                      return (
                        <Fragment key={n.id}>
                          <tr
                            className="admin-table-row"
                            data-unified-scheme={n.id}
                            data-scheme-method={n.method}
                            data-target-id={T?.id}
                          >
                            <td className="admin-td-primary">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {l ? (
                                  <button
                                    type="button"
                                    className="ds-button"
                                    data-variant="ghost"
                                    data-size="sm"
                                    data-shape="square"
                                    data-expand-scheme={n.id}
                                    aria-label={v ? `收起 ${n.name}` : `展开 ${n.name}`}
                                    aria-expanded={v}
                                    onClick={() => wt(n.id)}
                                  >
                                    <span
                                      className="mon-unified-expand-icon"
                                      data-expanded={v ? "true" : "false"}
                                    >
                                      <I_3 name="forward" size="xs" />
                                    </span>
                                  </button>
                                ) : null}
                                <TruncatedText text={n.name} className="font-medium text-theme-main" />
                              </div>
                            </td>
                            <td className="admin-cell-nowrap">
                              <Badge tone="neutral">{METHOD_SHORT[n.method]}</Badge>
                            </td>
                            <td data-label="地址">
                              {n.method === "streaming" ? (
                                <div className="min-w-0">
                                  <TruncatedText
                                    text={n.targets.map((me) => me.label).join(" + ")}
                                    className="text-xs text-theme-main"
                                  />
                                  <div className="mon-meta-text">双栈出口自动检测</div>
                                </div>
                              ) : (
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <TruncatedText
                                      text={x
                                        .map((me) => {
                                          if (n.method === "tcping" && me.port) {
                                            return `${me.label}:${me.port}`;
                                          }
                                          return me.label;
                                        })
                                        .join("、")}
                                      className="text-xs text-theme-main"
                                    />
                                    {L ? <Badge tone="neutral">{L}</Badge> : null}
                                    {R > 0 ? <Badge tone="neutral">+{R}</Badge> : null}
                                  </div>
                                  <div className="mon-meta-text font-mono truncate">
                                    {f ||
                                      (n.targets.length === 1
                                        ? n.targets[0].host
                                        : `${n.targets.length} 个目标${n.groupName ? ` · ${n.groupName}` : ""}`)}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="admin-cell-nowrap">
                              <span className="mon-meta-text tabular-nums">{n.cadence}</span>
                            </td>
                            <td className="admin-cell-nowrap" data-label="探测节点">
                              {n.kind === "mtr" && n.mtrPolicy ? (
                                <button
                                  type="button"
                                  className="ds-button"
                                  data-variant="ghost"
                                  data-size="sm"
                                  onClick={() => onJumpToMtrPolicyNodes(n.mtrPolicy.id)}
                                >
                                  {"覆盖 "}
                                  {n.nodeCount}
                                  {" 台"}
                                </button>
                              ) : n.kind === "streaming-group" ? (
                                <button
                                  type="button"
                                  className="ds-button"
                                  data-variant="ghost"
                                  data-size="sm"
                                  onClick={onJumpToStreamingMatrix}
                                >
                                  {"覆盖 "}
                                  {n.nodeCount}
                                  {" 台"}
                                </button>
                              ) : (
                                <div className="mon-nodes-cell">
                                  <span className="text-xs text-theme-main">{n.scopeLabel}</span>
                                  <span className="mon-meta-text tabular-nums">
                                    {"覆盖 "}
                                    {n.nodeCount}
                                    {" 台"}
                                  </span>
                                  {T && Number(T.not_applicable_count) > 0 ? (
                                    <span
                                      className="mon-meta-text tabular-nums"
                                      data-tooltip={T.not_applicable_message || "部分节点不适用当前协议"}
                                    >
                                      {T.not_applicable_count}
                                      {" 台不适用"}
                                    </span>
                                  ) : null}
                                </div>
                              )}
                            </td>
                            <td data-label="状态">
                              <div
                                className="flex items-center gap-1.5 min-w-0"
                                data-tooltip={he || undefined}
                              >
                                <span className="mon-unified-dot" data-tone={n.healthTone} />
                                <TruncatedText
                                  text={n.healthPrimary}
                                  className="text-xs font-medium text-theme-main tabular-nums"
                                />
                              </div>
                              {T?.display_message ? (
                                <div data-mobile-issue="true" className="mon-meta-text truncate">
                                  {T.display_message}
                                </div>
                              ) : (
                                <TruncatedText text={n.healthSecondary} className="mon-meta-text" />
                              )}
                            </td>
                            <td className="text-right admin-cell-nowrap">
                              <div className="mon-row-actions">
                                <span className="mon-unified-switch-slot">
                                  {n.alwaysOn ? (
                                    <span
                                      className="mon-meta-text"
                                      data-tooltip="TCP 与 Ping 绑定节点后持续采样，可通过调整节点或删除停止"
                                    >
                                      常驻
                                    </span>
                                  ) : (
                                    <Switch
                                      checked={n.enabled}
                                      disabled={qe === n.id}
                                      label={`切换方案 ${n.name} 启用状态`}
                                      onChange={(me) => void kt(n, me)}
                                    />
                                  )}
                                </span>
                                <span className="mon-unified-actions-slot">
                                  {n.kind === "target-single" && n.rawTargets?.[0] ? (
                                    <>
                                      {n.method === "http" ? (
                                        <Button size="sm" variant="ghost" onClick={() => Wt(n.rawTargets[0])}>
                                          详情
                                        </Button>
                                      ) : (
                                        <Button size="sm" variant="ghost" onClick={() => Xe(n.rawTargets[0])}>
                                          节点
                                        </Button>
                                      )}
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => onOpenEditTarget(n.rawTargets[0])}
                                      >
                                        编辑
                                      </Button>
                                      <MoreMenu
                                        ariaLabel={`更多操作 · ${n.name}`}
                                        items={[
                                          ...(n.method === "http"
                                            ? [
                                                {
                                                  key: "nodes",
                                                  label: "节点绑定",
                                                  onSelect: () => Xe(n.rawTargets[0]),
                                                },
                                              ]
                                            : []),
                                          {
                                            key: "clone",
                                            label: "复制为新监控",
                                            onSelect: () => onOpenEditScheme(n, true),
                                          },
                                          {
                                            key: "delete",
                                            label: "删除",
                                            danger: true,
                                            onSelect: () => void Rt(n),
                                          },
                                        ]}
                                      />
                                    </>
                                  ) : n.kind === "streaming-group" ? (
                                    <>
                                      <Button size="sm" variant="ghost" onClick={onJumpToStreamingMatrix}>
                                        矩阵
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => onOpenEditScheme(n, false)}
                                      >
                                        编辑
                                      </Button>
                                      <MoreMenu
                                        ariaLabel={`更多操作 · ${n.name}`}
                                        items={[
                                          {
                                            key: "run-now",
                                            label: "立即检测",
                                            onSelect: () => {
                                              if (n.streamingPlan) {
                                                runWithToast(
                                                  async () => {
                                                    const me = await batchSubmitStreamingChecks(
                                                      n.streamingPlan.nodeIds,
                                                    );
                                                    batchResultMessage(me, it);
                                                  },
                                                  {
                                                    action: "下发流媒体检测",
                                                    successMessage: `已向 ${n.nodeCount} 台节点下发流媒体检测`,
                                                  },
                                                ).then((me) => {
                                                  if (me.ok) {
                                                    onReloadAll();
                                                  }
                                                });
                                              }
                                            },
                                          },
                                          {
                                            key: "pause",
                                            label: "暂停全部",
                                            danger: true,
                                            onSelect: () => void Rt(n),
                                          },
                                        ]}
                                      />
                                    </>
                                  ) : (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => onOpenEditScheme(n, false)}
                                      >
                                        编辑
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => onOpenEditScheme(n, true)}
                                      >
                                        复制
                                      </Button>
                                      <IconButton
                                        icon="delete"
                                        tone="danger"
                                        label={`删除方案 ${n.name}`}
                                        onClick={() => void Rt(n)}
                                      />
                                    </>
                                  )}
                                </span>
                              </div>
                            </td>
                          </tr>
                          {v
                            ? n.targets.map((me) => (
                                <tr
                                  className="admin-table-row mon-unified-child-row"
                                  data-unified-child={me.id}
                                  data-target-id={me.rawTarget?.id}
                                  key={me.id}
                                >
                                  <td>
                                    <div className="mon-unified-child-indent flex items-center gap-2 min-w-0">
                                      <span className="mon-unified-dot" data-tone={me.statusTone} />
                                      <TruncatedText
                                        text={me.label}
                                        className="text-xs font-medium text-theme-main"
                                      />
                                    </div>
                                  </td>
                                  <td>
                                    <span className="mon-meta-text">子目标</span>
                                  </td>
                                  <td>
                                    <TruncatedText text={me.host} className="mon-meta-text font-mono" />
                                  </td>
                                  <td>
                                    <span className="mon-meta-text">跟随方案</span>
                                  </td>
                                  <td>
                                    <span className="mon-meta-text tabular-nums">
                                      {me.rawTarget
                                        ? `${Number(me.rawTarget.runtime_node_count ?? me.rawTarget.binding_node_count ?? n.nodeCount)} 台`
                                        : `继承 ${n.nodeCount} 台`}
                                    </span>
                                  </td>
                                  <td>
                                    <TruncatedText
                                      text={me.metric}
                                      className="text-xs text-theme-main tabular-nums"
                                    />
                                  </td>
                                  <td className="text-right admin-cell-nowrap">
                                    <div className="mon-row-actions">
                                      <span className="mon-unified-switch-slot">
                                        {me.rawTarget && n.method === "http" ? (
                                          <Switch
                                            checked={me.enabled}
                                            disabled={qe === me.rawTarget.id}
                                            label={`切换 ${me.label} 状态`}
                                            onChange={($t) => void gt(me.rawTarget, $t)}
                                          />
                                        ) : (
                                          <span className="mon-meta-text">—</span>
                                        )}
                                      </span>
                                      <span className="mon-unified-actions-slot">
                                        {me.rawTarget ? (
                                          <>
                                            {n.method === "http" ? (
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => Wt(me.rawTarget)}
                                              >
                                                详情
                                              </Button>
                                            ) : (
                                              <Button
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => Xe(me.rawTarget)}
                                              >
                                                节点
                                              </Button>
                                            )}
                                            <Button
                                              size="sm"
                                              variant="ghost"
                                              onClick={() => onOpenEditTarget(me.rawTarget)}
                                            >
                                              编辑
                                            </Button>
                                            <IconButton
                                              icon="delete"
                                              tone="danger"
                                              label={`删除 ${me.label}`}
                                              onClick={() => void ot(me.rawTarget)}
                                            />
                                          </>
                                        ) : (
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => onOpenEditScheme(n, false)}
                                          >
                                            编辑方案
                                          </Button>
                                        )}
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              ))
                            : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="admin-table-scroll">
              {z.length === 0 && missingOf("tcping") ? (
                <div className="p-8">
                  <R_3 error={error} fallbackTitle="监控目标读取失败" onRetry={() => void pt()} />
                </div>
              ) : z.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    title="当前筛选下没有单目标记录"
                    reason="MTR 路由方案与流媒体巡检可在「按方案」视图中管理"
                    action={{
                      label: "切换按方案视图",
                      onClick: () => fe("grouped"),
                    }}
                  />
                </div>
              ) : (
                <table className="admin-table admin-table-fixed mon-unified-table">
                  <thead>
                    <tr>
                      <th
                        style={{
                          width: "40px",
                        }}
                      >
                        <Checkbox
                          ariaLabel="全选当前目标"
                          checked={z.length > 0 && z.every((n) => ke.has(n.id))}
                          onChange={(n) => {
                            Me(n ? new Set(z.map((l) => l.id)) : new Set());
                          }}
                        />
                      </th>
                      {He ? <th className="mon-col-order">顺序</th> : null}
                      <th>目标名称</th>
                      <th
                        style={{
                          width: "9%",
                        }}
                      >
                        方式
                      </th>
                      <th>地址</th>
                      <th
                        style={{
                          width: "13%",
                        }}
                      >
                        状态 / 指标
                      </th>
                      <th
                        className="text-right"
                        style={{
                          width: "170px",
                        }}
                      >
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {z.map((n) => {
                      const l = testTypeOf(n);
                      const v = l === "http";
                      const x = v && parseJsonObject(n.probe_config).enabled === false;
                      const R = displayStatusOf(n);
                      const T = _e.findIndex((f) => f.id === n.id) + 1;
                      return (
                        <tr
                          className="admin-table-row"
                          data-target-id={n.id}
                          draggable={He}
                          data-dragging={$ === n.id ? "true" : undefined}
                          data-drag-over={ye === n.id ? "true" : undefined}
                          onDragStart={() => j(n.id)}
                          onDragOver={(f) => {
                            if (He) {
                              f.preventDefault();
                              Ee(n.id);
                            }
                          }}
                          onDrop={(f) => ht(n.id, f)}
                          onDragEnd={() => {
                            j(null);
                            Ee(null);
                          }}
                          key={n.id}
                        >
                          <td>
                            <Checkbox
                              ariaLabel={`选择 ${n.name}`}
                              checked={ke.has(n.id)}
                              onChange={(f) => {
                                Me((L) => {
                                  const he = new Set(L);
                                  if (f) {
                                    he.add(n.id);
                                  } else {
                                    he.delete(n.id);
                                  }
                                  return he;
                                });
                              }}
                            />
                          </td>
                          {He ? (
                            <td className="mon-col-order">
                              <div className="flex items-center gap-1.5">
                                <span
                                  data-target-order-handle="true"
                                  className="cursor-grab text-theme-secondary"
                                >
                                  <I_3 name="sort" size="xs" />
                                </span>
                                <input
                                  type="number"
                                  className="admin-input mon-order-input"
                                  data-order-input={n.id}
                                  min={1}
                                  max={_e.length}
                                  value={at[n.id] ?? String(T)}
                                  disabled={Ie}
                                  onChange={(f) =>
                                    p((L) => ({
                                      ...L,
                                      [n.id]: f.currentTarget.value,
                                    }))
                                  }
                                  onKeyDown={(f) => {
                                    if (f.key === "Enter") {
                                      f.preventDefault();
                                      It(n.id, f.currentTarget.value);
                                    }
                                  }}
                                  onBlur={(f) => It(n.id, f.currentTarget.value)}
                                />
                              </div>
                            </td>
                          ) : null}
                          <td className="admin-td-primary">
                            <TruncatedText text={n.name} className="font-medium text-theme-main" />
                          </td>
                          <td>
                            <Badge tone="neutral">{METHOD_SHORT[l]}</Badge>
                          </td>
                          <td>
                            <TruncatedText
                              text={
                                v
                                  ? `${httpMethodOf(n)} ${parseJsonObject(n.probe_config).url || n.host}`
                                  : httpTargetLabel(n)
                              }
                              className="mon-meta-text font-mono"
                            />
                          </td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <span
                                className="mon-unified-dot"
                                data-tone={
                                  x
                                    ? "neutral"
                                    : R === "online"
                                      ? "success"
                                      : R === "warning"
                                        ? "warning"
                                        : R === "offline"
                                          ? "danger"
                                          : "neutral"
                                }
                              />
                              <span className="text-xs tabular-nums">
                                {x
                                  ? "已暂停"
                                  : formatMs(n.latest_avg_time) !== "—"
                                    ? formatMs(n.latest_avg_time)
                                    : n.display_text || "检测中"}
                              </span>
                            </div>
                          </td>
                          <td className="text-right admin-cell-nowrap">
                            <div className="mon-row-actions">
                              {v ? (
                                <Button size="sm" variant="ghost" onClick={() => Wt(n)}>
                                  详情
                                </Button>
                              ) : (
                                <Button size="sm" variant="ghost" onClick={() => Xe(n)}>
                                  节点
                                </Button>
                              )}
                              <Button size="sm" variant="ghost" onClick={() => onOpenEditTarget(n)}>
                                编辑
                              </Button>
                              <IconButton
                                icon="delete"
                                tone="danger"
                                label={`删除 ${n.name}`}
                                onClick={() => void ot(n)}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </Card>
      )}
      <TargetNodesDrawer
        open={!!Re}
        target={Re}
        targetName={Re?.name || ""}
        initialSelectedIds={Re?.binding_node_ids || []}
        nodes={nodes}
        groups={groups}
        nodeStatus={nodeStatus}
        onSaved={() => void onReloadAll()}
        onClose={() => Xe(null)}
      />
      <Drawer
        open={!!je}
        size="wide"
        title={je ? `HTTP 监控详情 · ${je.name}` : "HTTP 监控详情"}
        onClose={() => ut(null)}
      >
        {w.loading && !w.data ? (
          <CA_2 count={5} />
        ) : w.error ? (
          <R_3 error={w.error} fallbackTitle="读取 HTTP 监控详情失败" onRetry={() => void w.reload()} />
        ) : w.data ? (
          (() => {
            const n = w.data.target || je;
            const history = w.data.history;
            const { summary, bucket_summary } = history;
            const history_1 = history.buckets ?? [];
            const T = Ce === "24h" ? "24 小时" : Ce === "90d" ? "90 天" : "7 天";
            const f = bucket_summary?.availability;
            const L = summary?.availability_rate;
            const he =
              f != null && Number.isFinite(Number(f))
                ? `${Number(f).toFixed(2)}%`
                : L != null && Number.isFinite(Number(L))
                  ? `${(Number(L) * 100).toFixed(2)}%`
                  : summary?.availabilityPct != null && Number.isFinite(Number(summary.availabilityPct))
                    ? `${Number(summary.availabilityPct).toFixed(2)}%`
                    : "—";
            const me = bucket_summary?.avg_latency_ms ?? summary?.avg_latency_ms ?? summary?.avgLatencyMs;
            const $t = summary?.total_rounds ?? summary?.total ?? history.runs?.length ?? 0;
            const Pt = history.latest_by_agent ?? n.latest_by_agent ?? [];
            const ct = history.runs ?? [];
            const Ut = ct.slice(0, r);
            const Lt = parseJsonObject(n.probe_config);
            return (
              <div className="flex flex-col gap-4" data-http-detail-summary="true">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      {n.display_text ? (
                        <Badge
                          tone={
                            n.display_status === "online"
                              ? "success"
                              : n.display_status === "offline"
                                ? "danger"
                                : n.display_status === "warning"
                                  ? "warning"
                                  : "neutral"
                          }
                        >
                          {n.display_text}
                        </Badge>
                      ) : null}
                      <TruncatedText
                        text={`${Lt.method || "GET"} ${Lt.url || n.host}`}
                        className="text-xs font-mono text-theme-main"
                      />
                    </div>
                    {n.display_message ? <div className="mon-meta-text">{n.display_message}</div> : null}
                  </div>
                  <SegmentedControl
                    ariaLabel="HTTP 历史范围"
                    value={Ce}
                    onChange={(t) => Be(t)}
                    options={[
                      {
                        value: "24h",
                        label: "24 小时",
                      },
                      {
                        value: "7d",
                        label: "7 天",
                      },
                      {
                        value: "90d",
                        label: "90 天",
                      },
                    ]}
                  />
                </div>
                <KeyValueGrid
                  items={[
                    {
                      key: "avail",
                      label: `${T}可用率`,
                      mono: true,
                      value: he,
                    },
                    {
                      key: "lat",
                      label: `${T}平均延迟`,
                      mono: true,
                      value: formatMs(me),
                    },
                    {
                      key: "total",
                      label: `近 ${T}探测总次数`,
                      mono: true,
                      value: $t,
                    },
                  ]}
                />
                {history_1.length ? (
                  <section className="mon-form-section">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="mon-form-section-title">{T}可用性走势</h3>
                      <span className="mon-meta-text">{Ce === "24h" ? "按小时" : "按天"}</span>
                    </div>
                    <div
                      className="flex items-stretch gap-0.5 h-5 w-full rounded overflow-hidden"
                      role="list"
                      aria-label={`${T}可用性分布`}
                    >
                      {history_1.map((t, b) => {
                        const G = q_4(t.quality);
                        const O = `${d_6(t.start_at, Ce !== "90d")} · ${Q_2[G].label} · 可用率 ${p_3(t.availability)} · 延迟 ${l_3(t.avg_latency_ms)}`;
                        return (
                          <span
                            role="listitem"
                            className="mon-http-seg"
                            data-quality={G}
                            data-tooltip={O}
                            data-tooltip-placement="top"
                            key={`${Ce}-${b}`}
                          />
                        );
                      })}
                    </div>
                    <L_3 history={history_1} range={Ce} className="h-52 w-full mt-2" />
                  </section>
                ) : null}
                {Pt.length ? (
                  <section className="mon-form-section">
                    <h3 className="mon-form-section-title">各节点最新结果</h3>
                    <div className="flex flex-col gap-2">
                      {Pt.map((t) => {
                        const b = resultStatus(t);
                        return (
                          <div className="mon-simple-row" key={t.sid}>
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-medium text-theme-main">
                                {t.node_name || de.get(String(t.sid)) || t.sid}
                              </span>
                              <Badge tone={b.tone}>{b.label}</Badge>
                            </div>
                            <span className="mon-meta-text tabular-nums">
                              {formatMs(t.latency_ms ?? t.avg_time)}
                              {" ·"} {errorText(t.failure_message) || formatTimestamp(t.checked_at)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}
                <section className="mon-form-section">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="mon-form-section-title">最近探测记录</h3>
                    {ct.length ? (
                      <span className="mon-meta-text">
                        {"已显示 "}
                        {Ut.length}
                        {" / "}
                        {ct.length}
                        {" 条"}
                      </span>
                    ) : null}
                  </div>
                  {Ut.length ? (
                    <div className="flex flex-col gap-2">
                      {Ut.map((t, b) => {
                        const G = resultStatus(t);
                        return (
                          <div className="mon-simple-row" key={b}>
                            <div className="flex items-center gap-2">
                              <Badge tone={G.tone}>{G.label}</Badge>
                              <span className="text-xs text-theme-main">
                                {t.node_name || (t.sid ? de.get(String(t.sid)) || t.sid : "主控")}
                              </span>
                            </div>
                            <span className="mon-meta-text tabular-nums">
                              {formatMs(t.latency_ms ?? t.avg_time)}
                              {" · "}
                              {formatTimestamp(t.checked_at)}
                            </span>
                          </div>
                        );
                      })}
                      {ct.length > Ut.length ? (
                        <div className="flex justify-center pt-1">
                          <Button size="sm" variant="ghost" onClick={() => c((t) => t + 30)}>
                            {"显示更多（还有 "}
                            {ct.length - Ut.length}
                            {" 条）"}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <EmptyState title={`${T}内尚无记录`} size="compact" />
                  )}
                </section>
              </div>
            );
          })()
        ) : null}
      </Drawer>
    </div>
  );
}
function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const a_tagName = target.tagName;
  return (
    a_tagName === "INPUT" || a_tagName === "TEXTAREA" || a_tagName === "SELECT" || target.isContentEditable
  );
}
const NODE_STATUS_FILTERS = [
  {
    value: "",
    label: "全部状态",
  },
  {
    value: "online",
    label: "正常",
    tone: "success",
  },
  {
    value: "warning",
    label: "异常",
    tone: "warning",
  },
  {
    value: "offline",
    label: "不可达",
    tone: "danger",
  },
  {
    value: "unknown",
    label: "检测中",
    tone: "neutral",
  },
];
const NODE_STATUS_RANK = {
  online: 2,
  unknown: 1,
  offline: 0,
};
const NAME_COLLATOR = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});
function NodesTab({
  loading,
  error,
  nodesError,
  nodeStatusError,
  nodes,
  targets,
  regions,
  groups,
  nodeStatus,
  batchModeTrigger = 0,
  onBatchTriggerConsumed,
  persistedState,
  onPersistState,
  onReload,
  onRegionsChange,
}) {
  const [A, oe] = useState(() => persistedState?.statusTab ?? "");
  const [J, ne] = useState(() => persistedState?.groupFilter ?? "");
  const [U, D] = useState(() => batchModeTrigger > 0);
  const [disabled, H] = useState(false);
  useEffect(() => {
    if (batchModeTrigger > 0) {
      D(true);
      onBatchTriggerConsumed?.();
    }
  }, [batchModeTrigger, onBatchTriggerConsumed]);
  const [ee, pe] = useState(false);
  const [te, q] = useState(null);
  const [K, Ae] = useState(null);
  const [S, ze] = useState("");
  const [se, fe] = useState("tcping");
  const [we, nt] = useState("");
  const [rt, Ve] = useState(false);
  const [qe, Ge] = useState(null);
  const [W, Te] = useState("bound");
  const [ke, Me] = useState("");
  const [He, $e] = useState("");
  const [Ie, Ze] = useState("");
  const [We, at] = useState(false);
  const [p, $] = useState(() => new Set());
  const [j, ye] = useState({});
  const [Ee, Re] = useState(false);
  const Xe = useMemo(() => groupDualTargets(targets), [targets]);
  const je = useMemo(() => new Map(groups.map((l) => [String(l.id), l.name])), [groups]);
  const ut = useMemo(() => new Map(regions.map((l) => [String(l.id), l.name])), [regions]);
  const Ce = useMemo(
    () => [
      {
        value: "",
        label: "全部分组",
      },
      ...groups.map((l) => ({
        value: String(l.id),
        label: l.name,
      })),
    ],
    [groups],
  );
  const Be = useMemo(
    () => [
      {
        value: "",
        label: te ? "自动匹配或新建分组" : "默认分组",
      },
      ...regions.map((l) => ({
        value: l.id,
        label: l.name,
      })),
    ],
    [te, regions],
  );
  const r = useMemo(
    () => [
      {
        value: "",
        label: "全部分组",
      },
      ...regions.map((l) => ({
        value: l.id,
        label: l.name,
      })),
    ],
    [regions],
  );
  const c = !!nodeStatusError;
  const w = useMemo(() => {
    const map = new Map();
    for (const v of nodes) {
      const x = String(v.id);
      const R = Xe.filter((L) => isNodeBound(L, x));
      let manual = 0;
      let f = 0;
      for (const L of R) {
        if (bindingModeOf(L) === "manual") {
          manual += 1;
        } else {
          f += 1;
        }
      }
      map.set(x, {
        count: R.length,
        manual,
        auto: f,
        avgLatency: probeStatesFor(x, R),
      });
    }
    return map;
  }, [nodes, Xe]);
  const B = useCallback(
    (l) => {
      const v = nodeStatus[String(l.id)];
      const x = v?.data?.ssh?.host || l.data?.ssh?.host || l.host || l.ip || "";
      const R = v?.data?.ssh?.port || l.data?.ssh?.port || l.port;
      if (x) {
        if (R) {
          return `${x}:${R}`;
        }
        return x;
      }
      return "—";
    },
    [nodeStatus],
  );
  const de = useCallback(
    (l) => {
      const v = groupIdsOf(l)
        .map((x) => je.get(x))
        .filter((x) => !!x);
      if (v.length > 0) {
        return v.join("、");
      }
      return "未分组";
    },
    [je],
  );
  const matchSearch = useCallback(
    (l, v) =>
      `${l.name || ""} ${B(l)} ${de(l)} ${nodeLocationParts(l, nodeStatus)} ${nodeTags(l, nodeStatus).join(" ")}`
        .toLowerCase()
        .includes(v),
    [B, de, nodeStatus],
  );
  const compare = useCallback(
    (l, v, x, R) => {
      if (!x) {
        return 0;
      }
      const T = R === "desc" ? -1 : 1;
      if (x === "name") {
        return NAME_COLLATOR.compare(l.name || "", v.name || "") * T;
      }
      if (x === "status") {
        const f = NODE_STATUS_RANK[getNodeStatus(String(l.id), nodeStatus, c)];
        return (NODE_STATUS_RANK[getNodeStatus(String(v.id), nodeStatus, c)] - f) * T;
      }
      return ((w.get(String(l.id))?.count ?? 0) - (w.get(String(v.id))?.count ?? 0)) * T;
    },
    [nodeStatus, c, w],
  );
  const filter = useCallback(
    (l) => !((J && !groupIdsOf(l).includes(J)) || (A && getNodeStatus(String(l.id), nodeStatus, c) !== A)),
    [J, A, nodeStatus, c],
  );
  const onSelectionPruned = useCallback((l) => {
    n_2(`筛选条件已变化，已自动移出 ${l} 个不在当前结果中的选中节点`, "info");
  }, []);
  const z = useListTable({
    items: nodes,
    storageKey: "monitor-nodes",
    defaultPageSize: 20,
    defaultSortKey: persistedState?.sortKey ?? "",
    defaultSortDir: persistedState?.sortDir ?? "asc",
    getRowId: (l) => String(l.id),
    filter,
    filterVersion: `${J}|${A}`,
    selectionScope: "filtered",
    onSelectionPruned,
    matchSearch,
    compare,
  });
  const st = useRef(false);
  useEffect(() => {
    if (!(st.current || !persistedState)) {
      st.current = true;
      if (persistedState.search) {
        z.setSearch(persistedState.search);
      }
      if (persistedState.page > 1) {
        z.setPage(persistedState.page);
      }
      if (persistedState.selectedIds.length > 0) {
        z.setSelectedIds(new Set(persistedState.selectedIds));
      }
    }
  }, [persistedState]);
  useEffect(() => {
    onPersistState?.({
      statusTab: A,
      groupFilter: J,
      search: z.search,
      page: z.page,
      sortKey: z.sortKey ?? "",
      sortDir: z.sortDir,
      selectedIds: Array.from(z.selectedIds),
    });
  }, [onPersistState, A, J, z.search, z.page, z.sortKey, z.sortDir, z.selectedIds]);
  const bt = useMemo(() => {
    let online = 0;
    let offline = 0;
    let unknown = 0;
    for (const R of nodes) {
      if ((J && !groupIdsOf(R).includes(J)) || (z.keyword && !matchSearch(R, z.keyword))) {
        continue;
      }
      const T = getNodeStatus(String(R.id), nodeStatus, c);
      switch (T) {
        case "online":
          online += 1;
          break;
        case "offline":
          offline += 1;
          break;
        default:
          unknown += 1;
      }
    }
    return {
      all: online + offline + unknown,
      online,
      offline,
      unknown,
    };
  }, [nodes, J, z.keyword, matchSearch, nodeStatus, c]);
  const z_selectedInPageCount = z.selectedInPageCount;
  const wt = z.pageRows.length > 0 && z_selectedInPageCount === z.pageRows.length;
  const pt = z.pageRows.map((l) => String(l.id));
  const yt = (l) => z.setSelectedIds((v) => setMembership(v, pt, l ?? !wt));
  const it = () => z.setSelectedIds((l) => toggleMembership(l, pt));
  useEffect(() => {
    const l = ee || !!qe;
    const v = (x) => {
      if (!(l || isEditableTarget(x.target)) && !document.body.classList.contains("ds-dialog-open")) {
        if ((x.ctrlKey || x.metaKey) && x.key.toLowerCase() === "a") {
          if (pt.length === 0) {
            return;
          }
          x.preventDefault();
          z.setSelectedIds((R) => setMembership(R, pt, true));
        } else {
          if (x.key === "Escape") {
            if (z.selectedIds.size > 0) {
              x.preventDefault();
              z.clearSelection();
            } else if (U) {
              x.preventDefault();
              D(false);
            }
          }
        }
      }
    };
    window.addEventListener("keydown", v);
    return () => window.removeEventListener("keydown", v);
  }, [ee, qe, pt, z, U]);
  const kt = useRef({
    regionId: "",
    testType: "tcping",
    port: "",
  });
  const gt = useCallback(
    (l, v = null) => {
      if (l && nodes.filter((L) => groupIdsOf(L).includes(l)).length === 0) {
        const L = je.get(l) || l;
        n_2(`分组「${L}」中没有节点`, "warning");
        return;
      }
      const x = !l && J ? regions.find((f) => f.id === J || (je.get(J) && f.name === je.get(J))) : undefined;
      const R = l ? "" : (x?.id ?? "");
      const T = "";
      kt.current = {
        regionId: R,
        testType: "tcping",
        port: T,
      };
      q(l);
      Ae(v);
      ze(R);
      fe("tcping");
      nt(T);
      pe(true);
    },
    [regions, nodes, je, J],
  );
  const Rt = ee && (S !== kt.current.regionId || se !== kt.current.testType || we !== kt.current.port);
  const ot = useMemo(() => {
    if (te) {
      return nodes.filter((v) => groupIdsOf(v).includes(te));
    }
    const l = new Set(K ?? Array.from(z.selectedIds));
    return nodes.filter((v) => l.has(String(v.id)));
  }, [te, K, z.selectedIds, nodes]);
  const qt = async () => {
    const l = se === "tcping" ? Number.parseInt(we.trim(), 10) : null;
    if (se === "tcping" && (!l || l < 1 || l > 65535)) {
      n_2("TCP 端口范围 1–65535", "warning");
      return;
    }
    if (te && ot.length === 0) {
      const x = je.get(te) || te;
      n_2(`分组「${x}」中没有节点`, "warning");
      return;
    }
    const v = te ? undefined : (K ?? z.reconcileSelectedWithFiltered().keptIds);
    if (!te && (!v || v.length === 0)) {
      n_2("没有可添加的节点", "warning");
      return;
    }
    Ve(true);
    try {
      const x = await runWithToast(
        async () => {
          let region_id = S;
          if (!region_id && te) {
            const T = je.get(te) || "";
            const f = regions.find((L) => L.name === T);
            if (f) {
              region_id = f.id;
            } else {
              const L = await createMonitorGroup({
                name: T || "默认分组",
                description: "",
              });
              onRegionsChange([...regions, L]);
              region_id = L.id;
            }
          }
          return batchCreateTargetsWithSummary({
            region_id,
            ...(te
              ? {
                  group_id: te,
                }
              : {
                  node_ids: v,
                }),
            test_type: se,
            port: l,
            skip_duplicates: true,
          });
        },
        {
          action: "批量创建监控目标",
        },
      );
      if (x.ok) {
        const R = x.value.summary;
        const T = [];
        if (R.created > 0) {
          T.push(`已创建 ${R.created} 个目标`);
        }
        if (R.skipped > 0) {
          T.push(`${R.skipped} 个重复已跳过`);
        }
        if (R.failed > 0) {
          const f = x.value.failed
            .map((L) => L?.error)
            .filter((L) => !!L)
            .slice(0, 2);
          T.push(f.length ? `${R.failed} 个失败（${f.join("；")}）` : `${R.failed} 个失败`);
        }
        n_2(T.join("，") || "没有需要创建的目标", R.failed > 0 ? "warning" : "success");
        pe(false);
        Ae(null);
        if (!K) {
          z.clearSelection();
          D(false);
        }
        await onReload();
      }
    } finally {
      Ve(false);
    }
  };
  const vt = useCallback((l) => {
    Ge(l);
    Te("bound");
    Me("");
    $e("");
    Ze("");
    at(false);
    $(new Set());
    ye({});
  }, []);
  const It = useMemo(() => {
    if (!qe) {
      return [];
    }
    const l = String(qe.id);
    const v = ke.trim().toLowerCase();
    return Xe.map((target) => {
      const R = bindingModeOf(target);
      const bound = isNodeBound(target, l);
      const f = R === "manual";
      const actionable = W === "bound" ? bound && f : !bound && f;
      return {
        target,
        bound,
        actionable,
        reason: actionable
          ? ""
          : R === "all"
            ? "按所有节点自动分配"
            : R === "online"
              ? "按在线节点自动分配"
              : W === "add" && bound
                ? "已绑定"
                : "",
      };
    })
      .filter((x) => {
        if (W === "bound") {
          return x.bound;
        }
        if (We) {
          return !x.bound;
        }
        return x.actionable;
      })
      .filter((x) => {
        if ((He && String(x.target.region_id) !== He) || (Ie && displayStatusOf(x.target) !== Ie)) {
          return false;
        }
        return !v || `${x.target.name || ""} ${httpTargetLabel(x.target)}`.toLowerCase().includes(v);
      });
  }, [qe, Xe, W, We, He, Ie, ke]);
  const ht = useMemo(() => It.filter((l) => l.actionable).map((l) => String(l.target.id)), [It]);
  const Wt = async () => {
    if (!qe || p.size === 0 || Ee) {
      return;
    }
    const l = String(qe.id);
    const v = W === "bound";
    Re(true);
    const x = {};
    let R = 0;
    let T = 0;
    for (const L of Array.from(p)) {
      try {
        if (v) {
          await unbindTarget(L, l);
        } else {
          await bindTarget(L, l);
        }
        R += 1;
      } catch (err) {
        T += 1;
        x[L] =
          d_3(err, v ? "解绑" : "绑定", {
            method: "POST",
          }).message || "操作失败";
      }
    }
    ye(x);
    $(new Set(Object.keys(x)));
    Re(false);
    const f = v ? "解绑" : "绑定";
    if (R > 0) {
      n_2(`${f}成功 ${R} 个目标`, "success");
    }
    if (T > 0) {
      n_2(`${T} 个目标${f}失败`, "error");
    }
    await onReload();
  };
  const Tt = async () => {
    H(true);
    try {
      await onReload();
    } finally {
      H(false);
    }
  };
  const xt = useMemo(
    () => [
      {
        key: "name",
        title: "节点名称",
        sortable: true,
        mobilePrimary: true,
        render: (l) => {
          const v = nodeLocationParts(l, nodeStatus);
          const x = l.name || l.id;
          const R = B(l);
          const T = de(l);
          const f = [R !== "—" ? R : "", T !== "—" ? T : ""].filter(Boolean).join(" · ");
          return (
            <div className="flex flex-col gap-0.5 min-w-0">
              <TruncatedText text={x} className="font-medium" />
              {v ? <TruncatedText text={v} className="mon-meta-text" /> : null}
              {f ? (
                <TruncatedText text={f} tooltip={f} className="mon-meta-text admin-show-below-md" />
              ) : null}
            </div>
          );
        },
      },
      {
        key: "address",
        title: "节点地址",
        hideBelow: "md",
        render: (l) => {
          const v = B(l);
          return (
            <span className="admin-inline-truncate">
              <code
                className="admin-code admin-tip-target"
                tabIndex={v !== "—" ? 0 : undefined}
                data-tooltip={v !== "—" ? v : undefined}
              >
                {v}
              </code>
              {v !== "—" ? (
                <CopyButton text={v} label={`复制 ${v}`} successMessage="已复制地址" iconOnly />
              ) : null}
            </span>
          );
        },
      },
      {
        key: "group",
        title: "所属分组",
        width: "100px",
        ellipsis: true,
        hideBelow: "md",
        render: (l) => <TruncatedText text={de(l)} />,
      },
      {
        key: "status",
        title: "状态",
        width: "96px",
        sortable: true,
        nowrap: true,
        render: (l) => {
          const v = String(l.id);
          const x = getNodeStatus(v, nodeStatus, c);
          const R =
            x === "online"
              ? {
                  tone: "success",
                  label: "在线",
                }
              : x === "offline"
                ? {
                    tone: "neutral",
                    label: "离线",
                  }
                : {
                    tone: "warning",
                    label: "状态待确认",
                  };
          const T = nodeStatus[v]?.stat;
          const f = typeof T === "object" && T ? (T.timestamp ?? T.time) : null;
          const L = f ? `最近心跳：${formatTimestamp(f)}` : undefined;
          return (
            <Badge tone={R.tone} dot data-tooltip={L}>
              {R.label}
            </Badge>
          );
        },
      },
      {
        key: "tasks",
        title: "探测任务",
        width: "112px",
        sortable: true,
        nowrap: true,
        cellClassName: "admin-mono",
        render: (l) => {
          const v = w.get(String(l.id));
          const x = v?.count ?? 0;
          const R = formatMs(v?.avgLatency ?? null);
          return (
            <div className="flex flex-col gap-0.5">
              <span>{`${x} 个目标`}</span>
              {x > 0 && v ? (
                <span className="mon-meta-text">{`手动 ${v.manual} · 自动 ${v.auto}`}</span>
              ) : null}
              {R !== "—" ? <span className="mon-meta-text admin-show-below-md">{`延迟 ${R}`}</span> : null}
            </div>
          );
        },
      },
      {
        key: "latency",
        title: "平均延迟",
        width: "88px",
        nowrap: true,
        hideBelow: "md",
        cellClassName: "admin-mono",
        render: (l) => formatMs(w.get(String(l.id))?.avgLatency ?? null),
      },
      {
        key: "actions",
        title: "操作",
        width: "178px",
        align: "right",
        nowrap: true,
        render: (l) => (
          <div className="inline-flex items-center justify-end flex-nowrap gap-1">
            <Button size="sm" variant="ghost" onClick={() => gt(null, [String(l.id)])}>
              设为目标
            </Button>
            <Button size="sm" variant="ghost" onClick={() => vt(l)}>
              配置目标
            </Button>
          </div>
        ),
      },
    ],
    [B, de, nodeStatus, c, w, gt, vt],
  );
  const At = nodesError || error;
  if (At && nodes.length === 0) {
    return (
      <Card>
        <R_3 error={At} fallbackTitle="探测节点列表读取失败" onRetry={() => void onReload()} />
      </Card>
    );
  }
  const n = loading && nodes.length === 0;
  return (
    <div className="flex flex-col gap-3.5 min-w-0">
      <Card
        title="探测节点"
        subtitle="支持批量生成监控目标"
        actions={
          <>
            {J ? (
              <Button size="sm" variant="primary" icon="target" onClick={() => gt(J)}>
                整组添加为目标
              </Button>
            ) : null}
            <Button
              size="sm"
              icon="selection-mode"
              aria-pressed={U}
              onClick={() => {
                D((l) => !l);
                if (U) {
                  z.clearSelection();
                }
              }}
            >
              {U ? "退出批量" : "批量选择"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          <SubTabs
            value={A}
            onChange={(l) => {
              oe(l);
              z.setPage(1);
            }}
            ariaLabel="节点在线状态"
            items={[
              {
                id: "",
                label: "全部",
                count: n ? undefined : bt.all,
                countLoading: n,
              },
              {
                id: "online",
                label: "在线",
                count: n ? undefined : bt.online,
                countLoading: n,
              },
              {
                id: "offline",
                label: "离线",
                count: n ? undefined : bt.offline,
                countLoading: n,
              },
              ...(bt.unknown > 0 || c
                ? [
                    {
                      id: "unknown",
                      label: "状态待确认",
                      count: n ? undefined : bt.unknown,
                      countLoading: n,
                    },
                  ]
                : []),
            ]}
          />
          {nodesError ? (
            <R_3
              error={nodesError}
              fallbackTitle="探测节点列表读取失败"
              onRetry={() => void onReload()}
              size="compact"
            />
          ) : null}
          {c ? (
            <Banner
              tone="warning"
              actions={
                <Button size="sm" disabled={disabled} onClick={() => void Tt()}>
                  重试
                </Button>
              }
            >
              <div className="flex items-center flex-wrap gap-2">
                <Badge tone="warning" dot>
                  在线状态待确认
                </Badge>
                <span className="mon-meta-text">节点在线状态读取失败，暂不将节点判定为离线</span>
              </div>
            </Banner>
          ) : null}
          <ListToolbar
            search={z.search}
            onSearchChange={z.setSearch}
            searchPlaceholder="搜索节点名称、地址或分组"
            searchAriaLabel="搜索探测节点"
            filters={
              <Select
                size="sm"
                className="mon-filter-select"
                ariaLabel="筛选节点分组"
                value={J}
                options={Ce}
                onChange={(l) => {
                  ne(l);
                  z.setPage(1);
                }}
              />
            }
            actions={
              <>
                {z.sortKey ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      z.setSortKey(undefined);
                      z.setPage(1);
                    }}
                  >
                    恢复默认顺序
                  </Button>
                ) : null}
                <Button size="sm" icon="refresh" disabled={disabled} onClick={() => void Tt()}>
                  刷新
                </Button>
              </>
            }
          />
          <DataTable
            layout="fixed"
            rows={z.pageRows}
            columns={xt}
            rowKey={(l) => String(l.id)}
            rowProps={(l) => ({
              "data-node-row": String(l.id),
            })}
            sortKey={z.sortKey}
            sortDir={z.sortDir}
            onSort={(l) => z.toggleSort(l)}
            selectable
            selectedIds={z.selectedIds}
            onToggleSelect={z.toggleSelect}
            onToggleSelectAll={yt}
            loading={n}
            skeletonCount={4}
            empty={
              z.search || J || A
                ? {
                    title: "没有符合条件的节点",
                    action: {
                      label: "清空筛选",
                      onClick: () => {
                        z.setSearch("");
                        ne("");
                        oe("");
                        z.setPage(1);
                      },
                    },
                  }
                : {
                    title: "尚未接入探测节点",
                    reason: "在服务器管理中接入节点后，可在此查看状态并批量生成监控目标",
                    action: {
                      label: "去服务器管理",
                      onClick: () => navigate("/admin/servers"),
                    },
                  }
            }
            batchBar={
              U || z.selectedIds.size > 0 ? (
                <>
                  <div className="inline-flex items-center flex-wrap gap-1.5">
                    <Button size="sm" aria-pressed={wt} onClick={() => yt()}>
                      {wt ? "取消本页全选" : "全选本页"}
                    </Button>
                    <Button size="sm" onClick={it}>
                      反选
                    </Button>
                    <span className="mon-meta-text">
                      {"已选 "}
                      <strong>{z.selectedIds.size}</strong>
                      {" 台节点 · 本页"} {z_selectedInPageCount}/{z.pageRows.length}
                      {z.selectedOtherPageCount > 0 ? `（含其他页 ${z.selectedOtherPageCount} 项）` : ""}
                      {z.selectedHiddenCount > 0 ? `（${z.selectedHiddenCount} 台不在当前筛选中）` : ""}
                    </span>
                  </div>
                  <div className="inline-flex items-center flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="primary"
                      icon="target"
                      disabled={z.selectedIds.size === 0}
                      onClick={() => gt(null)}
                    >
                      批量添加为目标
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        z.clearSelection();
                        D(false);
                      }}
                    >
                      取消
                    </Button>
                  </div>
                </>
              ) : undefined
            }
          />
          <Pagination
            totalItems={z.totalItems}
            currentPage={z.page}
            pageSize={z.pageSize}
            ariaLabel="探测节点分页"
            onPageChange={z.setPage}
            onPageSizeChange={z.setPageSize}
          />
        </div>
      </Card>
      <Drawer
        open={ee}
        title={te ? `整组添加为监控目标 · ${je.get(te) || ""}` : "批量添加监控目标"}
        size="normal"
        busy={rt}
        dirty={Rt}
        onClose={() => {
          pe(false);
          Ae(null);
        }}
        footer={
          <FormDrawerFooter
            onCancel={() => {
              pe(false);
              Ae(null);
            }}
            onSubmit={() => void qt()}
            submitLabel="确认添加"
            submittingLabel="创建中"
            submitDisabled={ot.length === 0}
            busy={rt}
          />
        }
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          {ot.length > 20 ? (
            <Banner tone="warning">{`本次将批量创建 ${ot.length} 个监控目标，低配监控节点（< 1 核 1 GB）可能影响性能，建议分批添加`}</Banner>
          ) : null}
          <KeyValueGrid
            items={[
              {
                key: "src",
                label: te ? "来源分组" : "已选节点",
                value: te ? `${je.get(te) || "—"}（${ot.length} 台）` : `${ot.length} 台`,
              },
              {
                key: "dup",
                label: "重复处理",
                value: "自动跳过",
              },
              ...(ot.length > 0
                ? [
                    {
                      key: "nodes",
                      label: "包含节点",
                      fullWidth: true,
                      value: (
                        <div className="max-h-40 overflow-y-auto break-words" data-batch-nodes-list>
                          {ot.map((l) => l.name || String(l.id)).join("、")}
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
          <FormField label="目标所属分组" htmlFor="mon-batch-region">
            <Select id="mon-batch-region" ariaLabel="目标所属分组" value={S} options={Be} onChange={ze} />
          </FormField>
          <FormField label="检测类型">
            <SegmentedControl
              ariaLabel="批量检测类型"
              value={se}
              options={[
                {
                  value: "tcping",
                  label: "TCP 端口",
                },
                {
                  value: "ping",
                  label: "ICMP Ping",
                },
              ]}
              onChange={fe}
            />
          </FormField>
          {se === "tcping" ? (
            <FormField label="统一端口" htmlFor="mon-batch-port" required>
              <NumberInput
                id="mon-batch-port"
                min={1}
                max={65535}
                value={we}
                onChange={(l) => nt(l.target.value)}
                placeholder="例如：22 或 443"
              />
            </FormField>
          ) : null}
        </div>
      </Drawer>
      <Drawer
        open={!!qe}
        title={qe ? `配置监控目标 · ${qe.name || qe.id}` : "配置监控目标"}
        size="wide"
        busy={Ee}
        onClose={() => Ge(null)}
        footer={
          <FormDrawerFooter
            left={W === "bound" ? "仅手动绑定目标支持单节点解绑" : "选择手动绑定目标后批量加入该节点"}
            submitLabel={W === "bound" ? `解绑选中 (${p.size})` : `绑定选中 (${p.size})`}
            submitIcon={W === "bound" ? "unbind" : "bind"}
            submitDisabled={p.size === 0}
            busy={Ee}
            onSubmit={() => void Wt()}
          />
        }
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          <SubTabs
            value={W}
            onChange={(l) => {
              Te(l);
              $(new Set());
              ye({});
            }}
            ariaLabel="节点目标视图"
            items={[
              {
                id: "bound",
                label: "已绑定目标",
              },
              {
                id: "add",
                label: "添加目标",
              },
            ]}
          />
          <ListToolbar
            search={ke}
            onSearchChange={Me}
            searchPlaceholder="搜索目标名称或地址"
            searchAriaLabel="搜索节点目标"
            filters={
              <>
                <Select
                  size="sm"
                  className="mon-filter-select"
                  ariaLabel="筛选分组"
                  value={He}
                  options={r}
                  onChange={$e}
                />
                <Select
                  size="sm"
                  className="mon-filter-select"
                  ariaLabel="筛选状态"
                  value={Ie}
                  options={NODE_STATUS_FILTERS}
                  onChange={Ze}
                />
              </>
            }
          />
          <div className="flex items-center flex-wrap gap-1.5">
            <Button
              size="sm"
              disabled={ht.length === 0}
              onClick={() => $(new Set(ht))}
            >{`全选可操作 (${ht.length})`}</Button>
            <Button size="sm" variant="ghost" disabled={p.size === 0} onClick={() => $(new Set())}>
              清空
            </Button>
            {W === "add" ? (
              <div className="inline-flex items-center gap-1.5 ml-auto">
                <span className="mon-meta-text">显示不可添加</span>
                <Switch checked={We} onChange={at} label="显示不可添加目标" />
              </div>
            ) : null}
          </div>
          {It.length === 0 ? (
            <EmptyState
              title={W === "bound" ? "该节点尚无已绑定目标" : "没有可添加的监控目标"}
              size="compact"
            />
          ) : (
            <div className="flex flex-col gap-2">
              {It.map(({ target, actionable, reason }) => {
                const R = String(target.id);
                const T = displayStatusBadge(target);
                const f = j[R];
                return (
                  <div
                    className="mon-node-target-item"
                    data-disabled={actionable ? undefined : "true"}
                    key={R}
                  >
                    <Checkbox
                      className="mon-node-target-check"
                      checked={p.has(R)}
                      disabled={!actionable}
                      onChange={() => $((L) => toggleInSet(L, R))}
                      label={
                        <span className="flex flex-col gap-1 min-w-0 flex-1">
                          <span className="flex items-center justify-between flex-wrap gap-1.5 text-13">
                            <strong>{target.name}</strong>
                            <span className="inline-flex items-center gap-1.5">
                              <Badge tone="neutral">{ut.get(String(target.region_id)) || "—"}</Badge>
                              <Badge tone={T.tone} dot>
                                {T.label}
                              </Badge>
                              {reason ? <Badge tone="neutral">{reason}</Badge> : null}
                            </span>
                          </span>
                          <code className="admin-code">{httpTargetLabel(target)}</code>
                          {f ? <span className="admin-field-error">{f}</span> : null}
                        </span>
                      }
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Drawer>
    </div>
  );
}
const INTERVAL_NAMES = {
  hourly: "每小时",
  daily: "每天",
  weekly: "每周",
};
const OUTCOME_LABELS = {
  unconfigured: "未配置",
  enabled: "全部启用",
  paused: "全部暂停",
  mixed: "部分启用",
  idle: "等待下次检查",
  queued: "排队中",
  dispatched: "已下发",
  running: "检测中",
  blocked: "暂不可执行",
  unknown: "状态未知",
  complete: "完整",
  partial: "部分结果",
  failed: "失败",
  timeout: "超时",
};
const SCHEDULER_STATES = {
  running: "自动调度运行中",
  paused: "自动调度已暂停",
  error: "自动调度异常",
  stale: "调度状态过期",
  stopped: "自动调度已停止",
  unavailable: "调度状态不可用",
  degraded: "任务回收状态待确认",
};
const RUNTIME_ISSUES = {
  agent_upgrade_required: "节点 Agent 版本过旧，升级后才能按当前配置执行",
  target_family_unavailable: "检测目标缺少当前地址族解析记录",
  node_family_unavailable: "节点当前不具备所选地址族的网络能力",
  family_invalid: "目标地址与所选地址族不匹配",
};
const REASON_LABELS = {
  no_result: "尚无检测结果",
  stale_configuration: "结果属于旧配置",
  endpoint_unconfirmed: "终点未确认",
  agent_key_unavailable: "Agent 通信密钥不可用",
  control_plane_offline: "节点控制链路离线",
  report_server_missing: "回报地址不可用",
  passive_endpoint_unavailable: "被动节点地址不可用",
  stale_task_in_flight: "旧任务仍在途",
  mtr_slot_uncertain: "执行状态待确认",
  unconfigured: "尚未配置计划",
  failed_without_report: "任务失败且无回报",
  expired_without_report: "任务过期且无回报",
  canceled_without_report: "任务取消且无回报",
  timeout: "检测超时",
  agent_error: "Agent 检测失败",
  target_family_unavailable: "目标没有 IPv6 地址",
  node_family_unavailable: "节点没有 IPv6 网络",
  agent_upgrade_required: "Agent 版本过旧，不支持 IPv6 路由检测",
  family_invalid: "地址类型不支持",
};
function reasonLabel(reason) {
  const d = String(reason || "").trim();
  if (d) {
    return REASON_LABELS[d] || d.replaceAll("_", " ");
  }
  return "";
}
const MODE_LABELS = {
  active: "主动",
  passive: "被动",
};
const FAMILY_LABELS = {
  auto: "自动",
  ipv4: "IPv4",
  ipv6: "IPv6",
};
const PLAN_STATUS_FILTERS = [
  {
    value: "all",
    label: "全部状态",
  },
  {
    value: "enabled",
    label: "计划全部启用",
  },
  {
    value: "paused",
    label: "计划全部暂停",
  },
  {
    value: "mixed",
    label: "启用与暂停并存",
  },
  {
    value: "unconfigured",
    label: "尚未配置",
  },
  {
    value: "attention",
    label: "需要处理",
  },
];
const POLICY_STATUS_FILTERS = [
  {
    value: "",
    label: "全部状态",
  },
  {
    value: "true",
    label: "已启用",
  },
  {
    value: "false",
    label: "已暂停",
  },
];
const toOptions = (a) =>
  Object.entries(a).map(([d, i]) => ({
    value: d,
    label: i,
  }));
const EMPTY_SCHEDULE_FORM = {
  target: "",
  family: "auto",
  interval: "daily",
  count: "10",
  enabled: true,
};
const EMPTY_QUICK_TEST_FORM = {
  host: "",
  family: "auto",
  count: "10",
};
const scheduleToForm = (a) => ({
  target: a.targetHost,
  family: a.addressFamily,
  interval: a.intervalType,
  count: String(a.mtrCount),
  enabled: a.enabled,
});
const familyError = (a, family) => {
  if (a) {
    return familyMismatchMessage(a, family);
  }
  return "填写检测目标域名或 IP";
};
const hasBusyPlan = (a) =>
  !!a.executionSummary?.slotBusy ||
  ["queued", "dispatched", "running"].includes(a.executionSummary?.state || "");
const isScheduleBusy = (a) => ["queued", "dispatched", "running"].includes(a.executionState || "");
const statusBadge = (a, d = "neutral", dot = false, u) => (
  <Badge tone={d} dot={dot} data-tooltip={u}>
    {a}
  </Badge>
);
function outcomeBadge(a, d) {
  const i = a?.lastOutcome;
  const u = !!(a?.reason && a.reason !== "no_result" && a.reason !== "unconfigured");
  if (a?.staleConfiguration || a?.reason === "stale_configuration") {
    return statusBadge("旧配置结果", "warning", false, d);
  }
  if (!a || !i || i === "unknown") {
    return statusBadge(u ? "未知" : "尚无结果", u ? "warning" : "neutral", false, d);
  }
  if (i === "complete") {
    if (a.endpointConfirmed && a.eligible && !a.reason) {
      return statusBadge("完整 · 已确认", "success", false, d);
    }
    return statusBadge("完整 · 待核实", "warning", false, d);
  }
  if (i === "partial") {
    return statusBadge("部分结果", "warning", false, d);
  }
  if (i === "failed" || i === "timeout") {
    return statusBadge(OUTCOME_LABELS[i] || "失败", "danger", false, d);
  }
  return statusBadge(OUTCOME_LABELS[i] || "未知", "neutral", false, d);
}
function planStateBadge(a) {
  const d = a.executionSummary?.state || "unknown";
  if (d === "idle" && !a.scheduleCount) {
    return statusBadge("未配置", "neutral", true);
  }
  if (d === "idle" && !a.enabledCount) {
    return statusBadge("已暂停", "neutral", true);
  }
  const u = ["running", "dispatched", "queued"].includes(d)
    ? "info"
    : d === "blocked"
      ? "warning"
      : "neutral";
  return statusBadge(OUTCOME_LABELS[d] || "未知", u, true);
}
function executionBadge(a) {
  const d = a.executionState || "";
  if (!d || d === "idle") {
    return null;
  }
  const u = ["running", "dispatched", "queued"].includes(d)
    ? "info"
    : d === "blocked"
      ? "warning"
      : d === "failed" || d === "timeout"
        ? "danger"
        : "neutral";
  return statusBadge(OUTCOME_LABELS[d] || d, u, true, a.runtimeMessage || undefined);
}
function attentionText(a) {
  const d = Array.isArray(a.attentionReasons) ? a.attentionReasons : [];
  for (const i of [a.runtimeStatus, ...d]) {
    if (i && RUNTIME_ISSUES[i]) {
      return RUNTIME_ISSUES[i];
    }
  }
  if (a.executionState === "blocked" && a.runtimeMessage) {
    return a.runtimeMessage;
  }
  return "";
}
function policyScopeText({ scope }, d) {
  if (!scope) {
    return "未配置范围";
  }
  const u = scope.excludeSids?.length ? `（排除 ${scope.excludeSids.length} 台）` : "";
  if (scope.mode === "all") {
    return `全部节点${u}`;
  }
  if (scope.mode === "sids") {
    return `指定 ${scope.sids?.length ?? 0} 台节点`;
  }
  const C = [];
  if (scope.groupIds?.length) {
    const h = scope.groupIds.slice(0, 2).map((k) => d.get(k) || k);
    C.push(`分组: ${h.join("、")}${scope.groupIds.length > 2 ? ` +${scope.groupIds.length - 2}` : ""}`);
  }
  if (scope.tags?.length) {
    C.push(
      `标签: ${scope.tags.slice(0, 2).join("、")}${scope.tags.length > 2 ? ` +${scope.tags.length - 2}` : ""}`,
    );
  }
  if (scope.countries?.length) {
    C.push(`地区: ${scope.countries.slice(0, 3).join("/")}`);
  }
  return `动态 · ${C.join(" · ") || "按条件"}${u}`;
}
const cellClassName = "admin-mono whitespace-nowrap";
const formatAvgMs = (avg) => {
  if (avg == null) {
    return "—";
  }
  return `${avg.toFixed(1)} ms`;
};
const HOP_COLUMNS = [
  {
    key: "hop",
    title: "#",
    width: "46px",
    nowrap: true,
    cellClassName,
    render: (a) => a.hop,
  },
  {
    key: "host",
    title: "节点 / IP",
    mobilePrimary: true,
    render: (a) => <TruncatedText as="code" text={a.host} className="admin-code" />,
  },
  {
    key: "org",
    title: "线路 / ASN / 归属",
    ellipsis: true,
    cellClassName: "mon-meta-text",
    render: (a) => {
      const d =
        [a.asn && `AS${a.asn.replace(/^AS/i, "")}`, a.org, a.geo !== "--" && a.geo]
          .filter(Boolean)
          .join(" · ") || "—";
      return (
        <div className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
          {a.lineTag ? <Badge tone="info">{a.lineTag}</Badge> : null}
          <TruncatedText text={d} />
        </div>
      );
    },
  },
  {
    key: "loss",
    title: "丢包",
    width: "68px",
    nowrap: true,
    cellClassName,
    render: (a) => {
      if (a.loss == null) {
        return "—";
      }
      return `${a.loss.toFixed(1)}%`;
    },
  },
  {
    key: "avg",
    title: "平均",
    width: "82px",
    nowrap: true,
    cellClassName,
    render: (a) => formatAvgMs(a.avg),
  },
  {
    key: "range",
    title: "最佳 / 最差",
    width: "126px",
    nowrap: true,
    cellClassName,
    render: (a) => {
      if (a.best == null || a.worst == null) {
        return "—";
      }
      return `${a.best.toFixed(1)} / ${a.worst.toFixed(1)} ms`;
    },
  },
];
const HopTable = ({ result }) => (
  <DataTable
    layout="fixed"
    rows={h_4(r_3(result))}
    columns={HOP_COLUMNS}
    rowKey={(d, i) => `${d.hop}-${i}`}
    empty={{
      title: "该次检测未记录跳点",
      size: "compact",
    }}
  />
);
function SchedulerHealth({ health }) {
  const d =
    health.state === "running"
      ? "success"
      : health.state === "paused" || health.state === "degraded"
        ? "warning"
        : "danger";
  const i = health.state === "running" && !!health.inFlight && Number(health.dueCount) > 0;
  const u = Number(health.backlogLagSec) >= 60 && (!i || Number(health.backlogLagSec) >= 300);
  return (
    <Banner tone={d}>
      <div className="flex items-center flex-wrap gap-2">
        {statusBadge(SCHEDULER_STATES[health.state] || "调度状态未知", d, true)}
        {health.updatedAt ? (
          <span className="mon-meta-text">
            {"更新于 "}
            {formatTimestamp(health.updatedAt)}
          </span>
        ) : null}
        {Number(health.dueCount) > 0 ? (
          <span className="mon-meta-text">
            {i ? `分批调度中 · 待调度 ${health.dueCount}` : `待调度 ${health.dueCount}`}
          </span>
        ) : null}
        {u ? (
          <span className="mon-meta-text">
            {"最久积压约 "}
            {Math.ceil(Number(health.backlogLagSec) / 60)}
            {" 分钟"}
          </span>
        ) : null}
      </div>
    </Banner>
  );
}
function readDeepLink() {
  if (typeof window === "undefined") {
    return {
      policy: "",
      sid: "",
      target: "",
      drawer: "",
    };
  }
  const a = new URLSearchParams(window.location.search || "");
  return {
    policy: (a.get("policy") || "").trim(),
    sid: (a.get("sid") || "").trim(),
    target: (a.get("target") || "").trim(),
    drawer: (a.get("drawer") || "").trim(),
  };
}
function clearDeepLink() {
  if (typeof window === "undefined") {
    return;
  }
  const a = new URLSearchParams(window.location.search || "");
  let d = false;
  for (const u of ["policy", "sid", "target", "drawer"]) {
    if (a.has(u)) {
      a.delete(u);
      d = true;
    }
  }
  if (!d) {
    return;
  }
  const i = a.toString();
  try {
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + (i ? `?${i}` : "") + window.location.hash,
    );
  } catch {}
}
const NO_NODES = [];
function RoutePlansTab({
  groups,
  refreshTrigger = 0,
  persistedState,
  onPersistState,
  onConfirm,
  nodesOnly = false,
  externalPolicyId = "",
}) {
  const V = useMemo(() => readDeepLink(), []);
  const [P, ae] = useState(() => {
    if (nodesOnly || externalPolicyId || V.policy || V.sid || V.target) {
      return "nodes";
    }
    return persistedState?.subtab ?? "policies";
  });
  const [re, F] = useState("");
  const [ue, X] = useState("");
  const [I, A] = useState("");
  const [oe, J] = useState(false);
  const ne = useRef(null);
  const U = useRef(null);
  u_3(oe, ne, U, {
    align: "right",
    gap: 6,
    edge: 8,
  });
  useEffect(() => {
    if (!oe) {
      return;
    }
    const r = (w) => {
      const w_target = w.target;
      if (w_target instanceof Node) {
        if (!(ne.current?.contains(w_target) || U.current?.contains(w_target))) {
          J(false);
        }
      }
    };
    const c = (w) => {
      if (w.key === "Escape") {
        w.preventDefault();
        J(false);
        ne.current?.focus();
      }
    };
    document.addEventListener("mousedown", r);
    document.addEventListener("keydown", c);
    return () => {
      document.removeEventListener("mousedown", r);
      document.removeEventListener("keydown", c);
    };
  }, [oe]);
  const list = useListState(
    {
      groupId: persistedState?.groupId ?? "",
      policyId: externalPolicyId || V.policy || persistedState?.policyId || "",
      state: persistedState?.state ?? "all",
    },
    "monitor-mtr-nodes",
    {
      legacyStorageKey: "route-detection",
    },
  );
  useEffect(() => {
    if (externalPolicyId) {
      ae("nodes");
      list.setFilter("policyId", externalPolicyId);
    }
  }, [externalPolicyId]);
  const [ve, H] = useState(V.target);
  const [ee, pe] = useState(() => new Set());
  const te = useAsyncAction();
  const [q, K] = useState({
    kind: "none",
  });
  useEffect(() => {
    if (V.policy || V.target || (V.sid && !V.drawer)) {
      clearDeepLink();
    }
    if (V.sid) {
      list.setSearch(V.sid);
      return;
    }
    if (persistedState) {
      if (persistedState.search) {
        list.setSearch(persistedState.search);
      }
      if (persistedState.page > 1) {
        list.setPage(persistedState.page);
      }
    }
  }, []);
  useEffect(() => {
    onPersistState?.({
      search: list.search,
      groupId: list.filters.groupId,
      policyId: list.filters.policyId,
      state: list.filters.state,
      page: list.page,
      subtab: P,
    });
  }, [
    onPersistState,
    list.search,
    list.filters.groupId,
    list.filters.policyId,
    list.filters.state,
    list.page,
    P,
  ]);
  const Ae = useQuery(
    (r) =>
      getMtrPlans(
        {
          search: re.trim() || undefined,
          enabled: ue === "" ? "" : ue === "true",
          limit: 100,
        },
        r,
      ),
    [re, ue, refreshTrigger],
    {
      keepPrevious: true,
      cacheKey: `monitor:mtr-policies:${re}:${ue}`,
      staleTimeMs: 15000,
    },
  );
  const S = useQuery(
    (r) =>
      getMtrPlans(
        {
          limit: 100,
        },
        r,
      ),
    [refreshTrigger],
    {
      enabled: P === "nodes" && !!(re.trim() || ue !== ""),
      keepPrevious: true,
      cacheKey: "monitor:mtr-policies:all-filter",
      staleTimeMs: 15000,
    },
  );
  const ze = useMemo(
    () => ({
      ...list.params,
      policyId: list.filters.policyId || undefined,
      targetHost: ve.trim() || undefined,
    }),
    [list.params, list.filters.policyId, ve],
  );
  const cacheKey = `monitor:mtr-nodes:${JSON.stringify(ze)}`;
  const fe = useQuery((r) => getMtrNodes(ze, r), [ze, refreshTrigger], {
    keepPrevious: true,
    cacheKey,
    staleTimeMs: 15000,
    pollMs: (r) => {
      if (r?.items.some(hasBusyPlan)) {
        return 10000;
      }
      return 30000;
    },
  });
  const we = useQuery(getTargetPresets, [], {
    enabled: q.kind === "node-plans",
    keepPrevious: true,
    cacheKey: "monitor:target-catalog",
    staleTimeMs: 300000,
  });
  const [nt, rt] = useState(false);
  useEffect(() => {
    if (nt || !V.sid) {
      return;
    }
    const r = (fe.data?.items ?? []).find((c) => c.sid === V.sid);
    if (r) {
      rt(true);
      clearDeepLink();
      if (V.drawer === "route") {
        K({
          kind: "route-view",
          node: r,
        });
      } else if (V.drawer === "plans") {
        K({
          kind: "node-plans",
          node: r,
          view: "list",
        });
      }
    }
  }, [nt, V.sid, V.drawer, fe.data?.items]);
  const Ve = Ae.data?.items ?? [];
  const qe = (re.trim() || ue !== "") && S.data?.items ? S.data.items : Ve;
  const presets = Ae.data?.presets ?? [];
  const W = fe.data?.items ?? [];
  const health = fe.data?.schedulerHealth;
  const ke = useMemo(() => new Map(groups.map((r) => [String(r.id), r.name])), [groups]);
  const onChanged = async () => {
    invalidateResources("monitor:mtr-policies:");
    invalidateResources("mtr:policies:");
    invalidateResources("monitor:mtr-nodes:");
    await Promise.all([Ae.reload(), fe.reload()]);
  };
  const He = q.kind === "node-plans" ? (W.find((r) => r.sid === q.node.sid) ?? q.node) : null;
  const $e = (r) => {
    K({
      kind: "policy-drawer",
      mode: "policy",
      editingPolicy: null,
      initialDraft: r
        ? {
            name: r.name,
            targets: r.targets,
            intervalType: r.intervalType,
            mtrCount: r.mtrCount,
            scopeMode: "all",
          }
        : null,
    });
  };
  const Ie = (editingPolicy) => {
    K({
      kind: "policy-drawer",
      mode: "policy",
      editingPolicy,
    });
  };
  const Ze = (r) => {
    K({
      kind: "policy-drawer",
      mode: "policy",
      editingPolicy: null,
      initialDraft: {
        name: `${r.name}（副本）`.slice(0, 80),
        targets: r.targets,
        intervalType: r.intervalType,
        mtrCount: r.mtrCount,
        enabled: r.enabled,
        alertOnChange: false,
        scopeMode: r.scope?.mode || "sids",
        groupIds: r.scope?.groupIds || [],
        tags: r.scope?.tags || [],
        tagMatch: r.scope?.tagMatch || "any",
        countries: r.scope?.countries || [],
        sids: r.scope?.sids || [],
        excludeSids: r.scope?.excludeSids || [],
      },
    });
  };
  const We = async (r, c) => {
    if (
      (
        await runWithToast(
          () =>
            updateMtrPlan(r.id, {
              enabled: c,
            }),
          {
            action: c ? "启用监控方案" : "暂停监控方案",
            method: "PUT",
            successMessage: c ? `方案「${r.name}」已启用` : `方案「${r.name}」已暂停`,
          },
        )
      ).ok
    ) {
      emitDataChanged("mtr_policy_upsert");
      await onChanged();
    }
  };
  const at = async (r) => {
    if (
      !(await onConfirm({
        title: `删除方案「${r.name}」`,
        message: `将移除该方案在 ${r.matchedNodeCount} 台节点上派生的受管计划与快捷告警规则。已有历史路由快照默认保留。`,
        confirmLabel: "删除方案",
        tone: "danger",
      }))
    ) {
      return;
    }
    if (
      (
        await runWithToast(
          () =>
            deleteMtrPlan(r.id, {
              retainHistory: true,
            }),
          {
            action: "删除监控方案",
            method: "DELETE",
            successMessage: `方案「${r.name}」已删除`,
          },
        )
      ).ok
    ) {
      emitDataChanged("mtr_policy_delete");
      await onChanged();
    }
  };
  const p = (r) => {
    list.setFilter("policyId", r);
    ae("nodes");
  };
  const $ = (r, c) => {
    if (nodesOnly) {
      list.setFilter("policyId", r);
      K({
        kind: "none",
      });
      return;
    }
    F(c);
    X("");
    A(r);
    ae("policies");
  };
  const preselectedNodes = useMemo(() => {
    const r = new Map(W.map((c) => [c.sid, c]));
    return Array.from(ee).map((c) => {
      const w = r.get(c);
      return {
        sid: c,
        name: w?.name || c,
        groupNames: w?.groupNames,
        tags: w?.tags,
      };
    });
  }, [ee, W]);
  const ye = (action) => {
    const c = Array.from(ee);
    if (c.length !== 0) {
      te.run(
        async () => {
          const w = await batchManageMtrPlans({
            action,
            sids: c,
          });
          emitDataChanged("mtr_schedules_batch_apply");
          n_2(
            `${action === "enable" ? "批量启用" : "批量停用"}完成：更新 ${w.updatedCount} 条，跳过 ${w.skippedCount} 条${w.failedCount ? `，失败 ${w.failedCount} 条` : ""}`,
            w.failedCount > 0 ? "warning" : "success",
          );
          pe(new Set());
          await onChanged();
        },
        {
          action: action === "enable" ? "批量启用计划" : "批量停用计划",
        },
      );
    }
  };
  const Ee = async () => {
    const r = Array.from(ee);
    if (!(
      r.length === 0 ||
      !(await onConfirm({
        title: `清理 ${r.length} 台节点的路由检测计划`,
        message:
          "将删除所选节点上的定时检测计划（历史路由快照默认保留）。受动态方案纳管的节点若需永久移出，请前往对应方案调整范围或排除节点。",
        confirmLabel: "确认清理",
        tone: "danger",
      }))
    )) {
      te.run(
        async () => {
          const w = await batchManageMtrPlans({
            action: "delete",
            sids: r,
            retainHistory: true,
          });
          emitDataChanged("mtr_schedules_batch_apply");
          n_2(`已清理 ${w.deletedCount} 条路由检测计划`, "success");
          pe(new Set());
          await onChanged();
        },
        {
          action: "批量清理计划",
        },
      );
    }
  };
  const Re = [
    {
      key: "name",
      title: "方案名称",
      mobilePrimary: true,
      render: (r) => {
        const c = policyScopeText(r, ke);
        return (
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="inline-flex items-center flex-wrap gap-1.5 min-w-0">
              <TruncatedText as="strong" text={r.name} className="font-medium" />
              {r.alertOnChange ? statusBadge("路由告警", "info") : null}
            </div>
            <span className="mon-meta-text admin-show-below-md">{`${r.targetCount} 个目标 · ${INTERVAL_NAMES[r.intervalType] || r.intervalType} · ${c}`}</span>
          </div>
        );
      },
    },
    {
      key: "targets",
      title: "检测目标",
      render: (r) => {
        const c = r.targets
          .slice(0, 3)
          .map((B) => B.label || B.host)
          .join("、");
        const tooltip = r.targets.map((B) => `${B.label || B.host} (${B.host})`).join(`
`);
        return (
          <div className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
            <TruncatedText text={c || "—"} tooltip={tooltip} className="text-13" />
            {r.targets.length > 3 ? (
              <Badge tone="neutral" data-tooltip={tooltip}>
                +{r.targets.length - 3}
              </Badge>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "schedule",
      title: "周期 / 次数",
      width: "110px",
      nowrap: true,
      hideBelow: "md",
      render: (r) => (
        <span className="text-13">
          {INTERVAL_NAMES[r.intervalType] || r.intervalType}
          {" · "}
          {r.mtrCount}
          {" 次"}
        </span>
      ),
    },
    {
      key: "scope",
      title: "适用范围",
      hideBelow: "md",
      render: (r) => {
        const c = policyScopeText(r, ke);
        return <TruncatedText text={c} tooltip={c} className="mon-meta-text" />;
      },
    },
    {
      key: "coverage",
      title: "覆盖与健康",
      width: "168px",
      render: (r) => {
        const r_healthSummary = r.healthSummary;
        const w = (r_healthSummary?.err ?? 0) + (r_healthSummary?.warn ?? 0);
        return (
          <div className="flex flex-col items-start gap-1 min-w-0">
            <button
              type="button"
              className="ds-button self-start"
              data-size="sm"
              onClick={() => p(r.id)}
            >{`覆盖 ${r.matchedNodeCount} 台`}</button>
            <div className="inline-flex items-center flex-wrap gap-1 mon-meta-text">
              <span>
                {"正常 "}
                {r_healthSummary?.ok ?? 0}
              </span>
              {w > 0 ? statusBadge(`异常 ${w}`, r_healthSummary?.err ? "danger" : "warning") : null}
              {(r_healthSummary?.noResult ?? 0) > 0 ? (
                <span>
                  {"· 待测 "}
                  {r_healthSummary.noResult}
                </span>
              ) : null}
              {(r_healthSummary?.changed30d ?? 0) > 0 ? (
                <span>
                  {"· 30天变更 "}
                  {r_healthSummary.changed30d}
                </span>
              ) : null}
            </div>
            {r.enabled && r.failReason ? (
              <TruncatedText text={r.failReason} tooltip={r.failReason} className="mon-meta-text" />
            ) : null}
          </div>
        );
      },
    },
    {
      key: "enabled",
      title: "状态",
      width: "72px",
      nowrap: true,
      render: (r) => (
        <Switch checked={r.enabled} label={`切换方案 ${r.name} 启用状态`} onChange={(c) => void We(r, c)} />
      ),
    },
    {
      key: "actions",
      title: "操作",
      width: "184px",
      align: "right",
      nowrap: true,
      render: (r) => (
        <div className="inline-flex items-center justify-end flex-nowrap gap-1">
          <Button size="sm" variant="ghost" onClick={() => Ie(r)}>
            编辑
          </Button>
          <Button size="sm" variant="ghost" onClick={() => Ze(r)}>
            复制
          </Button>
          <IconButton
            icon="delete"
            iconSize="xs"
            tone="danger"
            label={`删除方案 ${r.name}`}
            onClick={() => void at(r)}
          />
        </div>
      ),
    },
  ];
  const Xe = [
    {
      key: "node",
      title: "节点",
      mobilePrimary: true,
      render: (r) => {
        const c = r.name || r.sid;
        const w = `${r.groupNames?.join("、") || "未分组"} · ${MODE_LABELS[r.mode || ""] || "未知"}`;
        const B = Array.isArray(r.tags) ? r.tags : [];
        return (
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="inline-flex items-center flex-wrap gap-1.5 min-w-0">
              <TruncatedText as="strong" text={c} className="font-medium" />
              {B.slice(0, 2).map((de) => (
                <Badge tone="neutral" key={de}>
                  {de}
                </Badge>
              ))}
            </div>
            <TruncatedText text={w} tooltip={w} className="mon-meta-text" />
          </div>
        );
      },
    },
    {
      key: "policies",
      title: "所属方案 / 计划",
      hideBelow: "md",
      render: (r) => {
        const c = r.policies ?? [];
        const w = r.standaloneScheduleCount ?? 0;
        if (c.length === 0 && w === 0) {
          return <span className="mon-meta-text">未配置</span>;
        }
        return (
          <div className="flex flex-wrap items-center gap-1 min-w-0 max-w-full overflow-hidden">
            {c.slice(0, 2).map((B) => (
              <button
                type="button"
                className="ds-button max-w-full min-w-0 overflow-hidden"
                data-size="sm"
                title={B.name}
                onClick={() => $(B.id, B.name)}
                key={B.id}
              >
                <span className="truncate">{B.name}</span>
              </button>
            ))}
            {c.length > 2 ? statusBadge(`+${c.length - 2}`, "neutral") : null}
            {w > 0 ? statusBadge(`独立 ${w}`, "info") : null}
          </div>
        );
      },
    },
    {
      key: "carriers",
      title: "识别线路",
      width: "140px",
      hideBelow: "lg",
      render: (r) => {
        const c = r.carriers ?? [];
        if (c.length === 0) {
          return <span className="mon-meta-text">—</span>;
        }
        return (
          <div className="flex flex-wrap items-center gap-1">
            {c.slice(0, 2).map((w) => (
              <Badge tone="info" key={w}>
                {w}
              </Badge>
            ))}
            {c.length > 2 ? statusBadge(`+${c.length - 2}`, "neutral") : null}
          </div>
        );
      },
    },
    {
      key: "exec",
      title: "运行状态",
      width: "110px",
      nowrap: true,
      render: (r) => (
        <div className="flex flex-col gap-0.5">
          {planStateBadge(r)}
          <span className="mon-meta-text">
            {r.scheduleCount ? `${r.enabledCount ?? 0}/${r.scheduleCount} 启用` : "0 计划"}
          </span>
        </div>
      ),
    },
    {
      key: "result",
      title: "最近结果",
      width: "148px",
      nowrap: true,
      render: (r) => {
        const c =
          r.resultSummary?.reason && r.resultSummary.reason !== "no_result"
            ? reasonLabel(r.resultSummary.reason)
            : "";
        const w = formatTimestamp(r.resultSummary?.observedAt ?? r.lastResultAt);
        return (
          <div className="flex flex-col gap-0.5 min-w-0">
            {outcomeBadge(r.resultSummary, c || undefined)}
            {c ? <TruncatedText text={c} tooltip={c} className="mon-meta-text" /> : null}
            <span className="mon-meta-text">{w}</span>
          </div>
        );
      },
    },
    {
      key: "actions",
      title: "操作",
      width: "228px",
      align: "right",
      nowrap: true,
      render: (node) => (
        <div className="inline-flex items-center justify-end flex-nowrap gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              K({
                kind: "route-view",
                node,
              })
            }
          >
            查看路由
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              K({
                kind: "node-plans",
                node,
                view: "list",
              })
            }
          >
            管理计划
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              K({
                kind: "node-plans",
                node,
                view: "diagnose",
              })
            }
          >
            立即检测
          </Button>
        </div>
      ),
    },
  ];
  const je = useMemo(
    () => [
      {
        value: "",
        label: "全部方案",
      },
      ...qe.map((r) => ({
        value: r.id,
        label: r.name,
      })),
      {
        value: "__standalone__",
        label: "仅独立计划",
      },
    ],
    [qe],
  );
  const ut = (r) => {
    pe((c) => {
      const w = new Set(c);
      if (w.has(r)) {
        w.delete(r);
      } else {
        w.add(r);
      }
      return w;
    });
  };
  const Ce = () => {
    const r = W.map((w) => w.sid);
    const c = r.length > 0 && r.every((w) => ee.has(w));
    pe((w) => {
      const B = new Set(w);
      for (const de of r) {
        if (c) {
          B.delete(de);
        } else {
          B.add(de);
        }
      }
      return B;
    });
  };
  const batchBar =
    ee.size > 0 ? (
      <div className="admin-batch-bar" role="region" aria-label="路由检测批量操作栏">
        <span className="admin-batch-count">
          {"已选 "}
          {ee.size}
          {" 台节点"}
        </span>
        <Button
          size="sm"
          variant="primary"
          onClick={() =>
            K({
              kind: "policy-drawer",
              mode: "bind-nodes",
              preselectedNodes,
            })
          }
        >
          配置路由方案
        </Button>
        <Button size="sm" disabled={te.busy} onClick={() => ye("enable")}>
          批量启用
        </Button>
        <Button size="sm" disabled={te.busy} onClick={() => ye("disable")}>
          批量暂停
        </Button>
        <Button size="sm" tone="danger" disabled={te.busy} onClick={() => void Ee()}>
          批量清理计划
        </Button>
        <Button size="sm" variant="ghost" onClick={() => pe(new Set())}>
          取消选择
        </Button>
      </div>
    ) : null;
  return (
    <div className="flex flex-col gap-3.5 min-w-0" data-mtr-subtab={P}>
      <Card
        title={nodesOnly ? undefined : "路由检测"}
        actions={
          nodesOnly ? undefined : (
            <Button size="sm" variant="primary" icon="add" onClick={() => $e()}>
              新建监控方案
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          {health ? <SchedulerHealth health={health} /> : null}
          {nodesOnly ? (
            ve ? (
              <div className="inline-flex items-center gap-1.5">
                <Badge tone="info">{`目标筛选：${ve}`}</Badge>
                <Button size="sm" variant="ghost" onClick={() => H("")}>
                  清除目标筛选
                </Button>
              </div>
            ) : null
          ) : (
            <div className="flex items-center justify-between flex-wrap gap-2">
              <SubTabs
                variant="pill"
                value={P}
                onChange={(r) => ae(r)}
                ariaLabel="路由检测视图"
                items={[
                  {
                    id: "policies",
                    label: "监控方案",
                    count: Ae.data?.total ?? 0,
                  },
                  {
                    id: "nodes",
                    label: "节点覆盖",
                    count: fe.data?.total ?? 0,
                  },
                ]}
              />
              {P === "nodes" && ve ? (
                <div className="inline-flex items-center gap-1.5">
                  <Badge tone="info">{`目标筛选：${ve}`}</Badge>
                  <Button size="sm" variant="ghost" onClick={() => H("")}>
                    清除目标筛选
                  </Button>
                </div>
              ) : null}
            </div>
          )}
          {P === "policies" ? (
            <div className="flex flex-col gap-3.5 min-w-0">
              <ListToolbar
                search={re}
                onSearchChange={(r) => {
                  F(r);
                  if (!r) {
                    A("");
                  }
                }}
                searchPlaceholder="搜索方案名称、目标主机或标签"
                searchAriaLabel="搜索路由监控方案"
                filters={
                  <Select
                    size="sm"
                    className="mon-filter-select"
                    ariaLabel="筛选方案启用状态"
                    value={ue}
                    options={POLICY_STATUS_FILTERS}
                    onChange={(r) => X(r)}
                  />
                }
                actions={
                  <div className="inline-flex items-center gap-2">
                    {presets.length > 0 && Ve.length > 0 ? (
                      <button
                        ref={ne}
                        type="button"
                        className="ds-button"
                        data-size="sm"
                        data-policy-presets-trigger="true"
                        aria-expanded={oe}
                        onClick={() => J((r) => !r)}
                      >
                        快捷模板
                      </button>
                    ) : null}
                    <Button size="sm" icon="refresh" onClick={() => void onChanged()}>
                      刷新
                    </Button>
                  </div>
                }
              />
              {Ae.error && Ve.length === 0 ? (
                <R_3 error={Ae.error} fallbackTitle="路由监控方案读取失败" onRetry={() => void Ae.reload()} />
              ) : !Ae.loading && Ve.length === 0 && !re.trim() && !ue ? (
                <div className="flex flex-col gap-4 py-2">
                  <EmptyState
                    title="尚未创建路由监控方案"
                    reason="将回程目标、检测周期与适用节点（全部 / 按分组或标签动态匹配 / 指定节点）打包成方案，修改一次即可批量生效。"
                    size="compact"
                    action={{
                      label: "自定义新建方案",
                      onClick: () => $e(),
                    }}
                  />
                  {presets.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {presets.map((r) => (
                        <div className="surface-block p-3.5 flex flex-col justify-between gap-2.5" key={r.id}>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-2">
                              <strong className="text-14 font-medium">{r.name}</strong>
                              <Badge tone="info">{`${r.targets.length} 个目标`}</Badge>
                            </div>
                            <span className="mon-meta-text">{r.description}</span>
                          </div>
                          <div>
                            <Button size="sm" onClick={() => $e(r)} data-empty-preset={r.id}>
                              一键套用此预设
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <DataTable
                  layout="fixed"
                  rows={Ve}
                  columns={Re}
                  loading={Ae.loading && Ve.length === 0}
                  rowKey={(r) => r.id}
                  rowProps={(r) => ({
                    "data-mtr-policy": r.id,
                    "data-highlighted": I === r.id ? "true" : undefined,
                  })}
                  empty={{
                    title: "没有符合条件的路由监控方案",
                    size: "compact",
                    action: {
                      label: "清空筛选",
                      onClick: () => {
                        F("");
                        X("");
                        A("");
                      },
                    },
                  }}
                />
              )}
            </div>
          ) : (
            <ListView
              layout="fixed"
              list={list}
              rows={W}
              totalItems={fe.data?.total ?? 0}
              loading={fe.loading && !fe.error && (!fe.data || (fe.isPreviousData && W.length === 0))}
              stale={fe.isPreviousData}
              onRefresh={() => void onChanged()}
              selectable
              selectedIds={ee}
              onToggleSelect={ut}
              onToggleSelectAll={Ce}
              batchBar={batchBar}
              extraActions={fe.isPreviousData ? <CB_1 note="loading" subject="路由检测列表" /> : undefined}
              errorBlock={
                fe.error && W.length === 0 ? (
                  <R_3
                    error={fe.error}
                    fallbackTitle="路由检测列表读取失败"
                    onRetry={() => void fe.reload()}
                  />
                ) : undefined
              }
              staleBanner={
                fe.error && W.length > 0 ? (
                  <Banner
                    tone="warning"
                    actions={
                      <Button size="sm" onClick={() => void fe.reload()}>
                        重试
                      </Button>
                    }
                  >{`刷新路由检测列表失败，当前显示上次结果：${readErrorMessage(fe.error, "路由检测列表")}`}</Banner>
                ) : undefined
              }
              searchPlaceholder="搜索节点名称、分组、标签或目标"
              searchAriaLabel="搜索路由检测节点"
              filterClassName="mon-filter-select"
              filters={[
                {
                  key: "groupId",
                  ariaLabel: "筛选分组",
                  options: [
                    {
                      value: "",
                      label: "全部分组",
                    },
                    ...groups.map((r) => ({
                      value: String(r.id),
                      label: r.name,
                    })),
                  ],
                },
                {
                  key: "policyId",
                  ariaLabel: "筛选监控方案",
                  options: je,
                },
                {
                  key: "state",
                  ariaLabel: "筛选计划状态",
                  options: PLAN_STATUS_FILTERS,
                },
              ]}
              columns={Xe}
              rowKey={(r) => r.sid}
              rowProps={(r) => ({
                "data-mtr-node": r.sid,
              })}
              emptyTitle="尚未接入节点"
              filteredEmptyTitle="没有符合条件的节点"
              pageSizeOptions={[10, 20, 50, 100]}
              paginationLabel="路由检测节点分页"
            />
          )}
        </div>
      </Card>
      {oe && presets.length > 0
        ? createPortal(
            <div
              ref={U}
              role="menu"
              aria-label="路由方案快捷模板"
              className="ds-popover mon-catalog-popover mon-presets-popover"
              data-policy-presets-popover="true"
            >
              <div className="mon-catalog-list">
                {presets.map((r) => (
                  <button
                    type="button"
                    role="menuitem"
                    className="mon-catalog-item"
                    data-policy-preset-item={r.id}
                    onClick={() => {
                      J(false);
                      $e(r);
                    }}
                    key={r.id}
                  >
                    <span className="mon-catalog-item-main">
                      <span className="mon-catalog-item-title">{r.name}</span>
                      <span className="mon-catalog-item-host">{r.description}</span>
                    </span>
                    <span className="mon-catalog-item-meta tabular-nums">{`${r.targets.length} 项`}</span>
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
      {q.kind === "policy-drawer" ? (
        <RoutePlanAssignDrawer
          open
          mode={q.mode}
          editingPolicy={q.editingPolicy ?? null}
          initialDraft={q.initialDraft ?? null}
          preselectedNodes={q.preselectedNodes ?? NO_NODES}
          presets={presets}
          onClose={() =>
            K({
              kind: "none",
            })
          }
          onSaved={async () => {
            pe(new Set());
            await onChanged();
          }}
        />
      ) : null}
      {q.kind === "node-plans" && He ? (
        <NodeMtrDrawer
          node={He}
          initialView={q.view}
          catalog={we.data}
          onConfirm={onConfirm}
          onChanged={onChanged}
          onOpenRouteView={() =>
            K({
              kind: "route-view",
              node: He,
            })
          }
          onJumpPolicy={(r, c) => {
            K({
              kind: "none",
            });
            $(r, c);
          }}
          onClose={() =>
            K({
              kind: "none",
            })
          }
          key={He.sid}
        />
      ) : null}
      {q.kind === "route-view" ? (
        <NodeRouteDrawer
          node={q.node}
          onManagePlans={() =>
            K({
              kind: "node-plans",
              node: q.node,
              view: "list",
            })
          }
          onClose={() =>
            K({
              kind: "none",
            })
          }
          key={q.node.sid}
        />
      ) : null}
    </div>
  );
}
function NodeRouteDrawer({ node, onManagePlans, onClose }) {
  const u = u_7(node.sid, true, true);
  const board = u.data?.board ?? null;
  const h = !!(board && (board.targets.length > 0 || board.pendingTargets.length > 0));
  return (
    <Drawer
      open
      title={`路由视图 · ${node.name || node.sid}`}
      size="wide"
      onClose={onClose}
      footer={
        <FormDrawerFooter
          left={
            <div className="inline-flex items-center flex-wrap gap-2">
              <Button size="sm" onClick={onManagePlans}>
                管理该节点计划
              </Button>
              <a
                className="ds-button"
                data-size="sm"
                href={`/stats/${encodeURIComponent(node.sid)}#mtr-monitor`}
              >
                <I_3 name="external-link" size="xs" />
                <span>打开节点完整路由页</span>
              </a>
            </div>
          }
          onCancel={onClose}
          cancelLabel="关闭"
        />
      }
    >
      <div className="flex flex-col gap-3 min-w-0">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <SegmentedControl
            ariaLabel="快照来源"
            value={u.source}
            options={[
              {
                value: "schedule",
                label: "定时任务",
              },
              {
                value: "manual",
                label: "手动快照",
              },
            ]}
            onChange={(k) => u.chooseSource(k)}
          />
          <Button size="sm" variant="ghost" icon="refresh" onClick={u.refresh}>
            刷新
          </Button>
        </div>
        {u.loading && !board ? (
          <CA_2 count={4} />
        ) : u.error && !board ? (
          <R_3 error={u.error} fallbackTitle="读取节点路由视图失败" onRetry={u.refresh} />
        ) : !board || !h ? (
          <EmptyState
            title="当前来源下尚无路由检测记录"
            reason="请为该节点绑定监控方案或点击「管理该节点计划」执行一次立即检测。"
            size="compact"
            action={{
              label: "管理该节点计划",
              onClick: onManagePlans,
            }}
          />
        ) : (
          <R_4
            board={board}
            variant="drawer"
            admin
            loadingFocus={u.loading}
            onSelectTarget={u.chooseTarget}
          />
        )}
      </div>
    </Drawer>
  );
}
function NodeMtrDrawer({
  node,
  initialView,
  catalog,
  onConfirm,
  onChanged,
  onOpenRouteView,
  onJumpPolicy,
  onClose,
}) {
  const node_sid = node.sid;
  const [ae, re] = useState(initialView);
  const [F, ue] = useState(null);
  const [X, I] = useState("");
  const A = useDraft(EMPTY_SCHEDULE_FORM);
  const oe = useDraft(EMPTY_QUICK_TEST_FORM);
  const [J, ne] = useState("");
  const [U, D] = useState(null);
  const ve = useAsyncAction();
  const H = useAsyncAction();
  const [working, setWorking] = useState(""); // 正在改哪条计划的哪个按钮
  const track = (key, fn) => async () => {
    setWorking(key);
    try {
      await fn();
    } finally {
      setWorking("");
    }
  };
  const ee = useQuery(
    async (p) => {
      const [$, j] = await Promise.all([getMtrSchedules(node_sid, p), getDefaultDisplayTarget(node_sid, p)]);
      return {
        schedules: $.schedules ?? [],
        quota: $.quota,
        defaultTarget: j.targetHost,
      };
    },
    [node_sid],
    {
      keepPrevious: true,
      pollMs: (p) => {
        if (p?.schedules.some(isScheduleBusy)) {
          return 10000;
        }
        return 30000;
      },
    },
  );
  const pe = ee.data?.schedules ?? [];
  const te = useMemo(() => pe.filter((p) => !!p.policyId), [pe]);
  const q = useMemo(() => pe.filter((p) => !p.policyId), [pe]);
  const K = ee.data?.quota;
  const Ae = K?.max ?? K?.limit ?? null;
  const S = ee.error ? readErrorMessage(ee.error, "路由计划") : "";
  const ze = () => Promise.all([ee.reload(), onChanged()]);
  const se = (p) => {
    ue(p);
    A.reset(p ? scheduleToForm(p) : EMPTY_SCHEDULE_FORM);
    I("");
    re("form");
  };
  const fe = async () => {
    if (ae !== "form" || !A.isDirty) {
      return true;
    }
    return onConfirm({
      title: "放弃未保存的计划？",
      message: "本次计划修改尚未保存。",
      confirmLabel: "放弃更改",
      cancelLabel: "继续编辑",
      tone: "danger",
    });
  };
  const we = async (p) => {
    if (p !== ae && (await fe())) {
      if (p === "form") {
        se(null);
        return;
      }
      ue(null);
      A.reset(EMPTY_SCHEDULE_FORM);
      re(p);
    }
  };
  const nt = (p, $) => {
    const j = swapHostFamily(p, $, catalog);
    if (j.swapped) {
      return j.host;
    }
    return p;
  };
  const rt = (p, $) => {
    if (p !== "family") {
      return A.setDraft((ye) => ({
        ...ye,
        [p]: $,
      }));
    }
    const j = $;
    if (j !== A.draft.family) {
      A.patch({
        family: j,
        target: nt(A.draft.target, j),
      });
      I("");
    }
  };
  const Ve = (p, $) => {
    if (p !== "family") {
      return oe.setDraft((ye) => ({
        ...ye,
        [p]: $,
      }));
    }
    const j = $;
    if (j !== oe.draft.family) {
      oe.patch({
        family: j,
        host: nt(oe.draft.host, j),
      });
      ne("");
    }
  };
  const qe = (family) => (family === "ipv6" ? catalog?.ipv6Targets : catalog?.targets) ?? [];
  const Ge = () => {
    const { target, family, interval, count, enabled } = A.draft;
    const targetHost = target.trim();
    const mtrCount = Number.parseInt(count, 10);
    const je =
      familyError(targetHost, family) || (mtrCount >= 1 && mtrCount <= 20 ? "" : "检测次数范围 1–20");
    I(je);
    if (je) {
      return;
    }
    const ut = {
      targetHost,
      addressFamily: family,
      intervalType: interval,
      mtrCount,
      enabled,
      expectedConfigVersion: F?.configVersion,
    };
    ve.run(
      async () => {
        let Ce = F ? await updateMtrSchedule(node_sid, F.id, ut) : await createMtrSchedule(node_sid, ut);
        for (let Be = 0; Be < 3 && F && Ce.errorCode === "MTR_LINKED_RULES_CONFIRM_REQUIRED"; Be++) {
          const r = Ce.data?.linkedRules ?? [];
          if (
            !(await onConfirm({
              title: "目标变更将停用关联告警",
              message: `以下 ${r.length} 条计划专属告警将被停用：${r.map((w) => w.name || "未命名告警").join("、")}。告警历史保留。`,
              confirmLabel: "停用告警并保存",
              tone: "danger",
            }))
          ) {
            return;
          }
          Ce = await updateMtrSchedule(node_sid, F.id, {
            ...ut,
            confirmDisableLinkedRules: r.map(({ id, fingerprint }) => ({
              id,
              fingerprint,
            })),
          });
        }
        if (Ce.errorCode === "MTR_CONFIG_VERSION_CONFLICT") {
          re("list");
          ue(null);
          A.reset(EMPTY_SCHEDULE_FORM);
          await ee.reload();
          return I("计划已被其他操作更新，已刷新列表");
        }
        if (Ce.success !== true && Ce.status !== 1) {
          return I(Ce.message || "保存路由检测计划失败");
        }
        n_2("路由检测计划已保存", "success");
        emitDataChanged("mtr_schedule_create");
        re("list");
        ue(null);
        A.reset(EMPTY_SCHEDULE_FORM);
        await ze();
      },
      {
        action: "保存路由计划",
        method: F ? "PUT" : "POST",
        silentError: true,
        onError: (Ce, Be) => I(Be),
      },
    );
  };
  const W = async (p) => {
    I("");
    const $ = await runWithToast(
      () =>
        updateMtrSchedule(node_sid, p.id, {
          enabled: !p.enabled,
          expectedConfigVersion: p.configVersion,
        }),
      {
        action: "切换计划状态",
        method: "PUT",
      },
    );
    if (!$.ok) {
      if (
        d_3($.error, "切换计划状态", {
          method: "PUT",
        }).kind === "unknown"
      ) {
        await ze();
      }
      return;
    }
    const { errorCode, success, status, message } = $.value;
    const Xe = errorCode === "MTR_CONFIG_VERSION_CONFLICT";
    if (!Xe && success !== true && status !== 1) {
      return void n_2(message || "切换计划状态失败", "error");
    }
    if (!Xe) {
      n_2(p.enabled ? "计划已暂停" : "计划已恢复", "success");
    }
    await ze();
    if (Xe) {
      I("计划已被其他操作更新，已刷新列表");
    }
  };
  const Te = async (p) => {
    if (
      !(await onConfirm({
        title: `删除独立计划「${p.targetHost}」`,
        message: "删除后已有路由历史按保留策略自动清理，关联的计划专属告警规则将被移除。",
        confirmLabel: "删除计划",
        tone: "danger",
      }))
    ) {
      return;
    }
    const j = await runWithToast(() => deleteMtrSchedule(node_sid, p.id), {
      action: "删除计划",
      method: "DELETE",
      successMessage: "计划已删除",
    });
    if (j.ok) {
      if (F?.id === p.id) {
        ue(null);
        A.reset(EMPTY_SCHEDULE_FORM);
      }
      emitDataChanged("mtr_schedule_delete");
      await ze();
    } else if (
      d_3(j.error, "删除计划", {
        method: "DELETE",
      }).kind === "unknown"
    ) {
      await ze();
    }
  };
  const ke = async (p, name) => {
    if (
      !(await onConfirm({
        title: `从方案「${name}」排除本节点`,
        message: `节点「${node.name || node.sid}」将不再由此方案同步计划，已有历史快照保留。`,
        confirmLabel: "确认排除",
        tone: "danger",
      }))
    ) {
      return;
    }
    const ye = await runWithToast(
      () =>
        updateNodePlanBinding({
          policyIds: [p],
          sids: [node_sid],
          mode: "remove",
        }),
      {
        action: "从方案排除节点",
      },
    );
    if (ye.ok) {
      const Ee = ye.value?.results?.[0];
      if ((ye.value?.updatedPolicies ?? 0) > 0 && Ee?.ok !== false) {
        n_2(`已将本节点从「${name}」移出`, "success");
        emitDataChanged("mtr_policy_upsert");
        await ze();
      } else if (Ee?.reason === "EMPTY_NODE_SCOPE") {
        n_2("该方案仅剩当前节点，无法直接移除；如需停用请删除或编辑方案", "warning");
      } else {
        n_2("未能从该方案移出本节点，请检查节点归属后重新操作", "warning");
      }
    }
  };
  const Me = async (p) => {
    if (
      (
        await runWithToast(() => setDefaultDisplayTarget(node_sid, p.targetHost), {
          action: "设置默认目标",
          method: "PUT",
          successMessage: "默认展示目标已更新",
        })
      ).ok
    ) {
      await ee.reload();
    }
  };
  const He = () => {
    const { family, count } = oe.draft;
    const j = oe.draft.host.trim();
    const ye = familyError(j, family);
    ne(ye);
    if (!ye) {
      D(null);
      H.run(
        async () => {
          const Ee = await runMtrCheck(node_sid, {
            host: j,
            count: Math.min(20, Math.max(1, Number.parseInt(count, 10) || 10)),
            addressFamily: family,
            saveSnapshot: true,
          });
          const Re = {
            intervalMs: 1500,
            timeoutMs: 90000,
            label: "路由检测",
          };
          D(Ee.mode === "task" && Ee.taskId ? await waitDiagnosisTask(node_sid, Ee.taskId, Re) : Ee);
        },
        {
          action: "立即路由检测",
          successMessage: "路由检测已完成",
          silentError: true,
          onError: (Ee, Re) => ne(Re),
        },
      );
    }
  };
  const blocked = node.ipv6?.agentSupport === false;
  const fields = [
    [
      {
        key: "family",
        label: "地址类型",
        kind: "segmented",
        options: [
          {
            value: "auto",
            label: "自动",
          },
          {
            value: "ipv6",
            label: "IPv6",
            blocked,
            tooltip: blocked ? "Agent 版本过旧，升级后可用" : "只测 IPv6",
          },
        ],
      },
      {
        key: "interval",
        label: "检测周期",
        kind: "select",
        options: toOptions(INTERVAL_NAMES),
      },
      {
        key: "count",
        label: "检测次数 (1–20)",
        kind: "number",
        min: 1,
        max: 20,
      },
    ],
    {
      key: "enabled",
      label: "启用此计划",
      kind: "switch",
    },
  ];
  const Ze = (p, $) => {
    const j = ee.data?.defaultTarget === p.targetHost;
    const p_lastEndpoint = p.lastEndpoint;
    const why =
      p.enabled && p.lastOutcome?.reason && p.lastOutcome.reason !== "no_result"
        ? `没测成：${reasonLabel(p.lastOutcome.reason)}`
        : "";
    const Ee = attentionText(p) || why;
    const Re = [];
    if (p.lastOutcome?.reason) {
      Re.push(`原因：${reasonLabel(p.lastOutcome.reason)}`);
    }
    if (p.lastAttemptAt) {
      Re.push(`最近尝试：${formatTimestamp(p.lastAttemptAt)}`);
    }
    if (p.lastResultAt) {
      Re.push(`最近结果：${formatTimestamp(p.lastResultAt)}`);
    }
    const Xe = Re.join(" · ") || undefined;
    return (
      <article className="surface-block p-3 flex flex-col gap-2" key={p.id}>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="inline-flex items-center flex-wrap gap-1.5">
            <strong className="admin-mono">{p.targetHost}</strong>
            {statusBadge(FAMILY_LABELS[p.addressFamily], "info")}
            {j ? statusBadge("默认展示", "accent") : null}
            {p.enabled ? null : statusBadge("已暂停")}
            {executionBadge(p)}
            {(p.linkedEnabledRuleCount ?? 0) > 0
              ? statusBadge(`关联告警 ${p.linkedEnabledRuleCount}`, "info")
              : null}
          </div>
          <div className="inline-flex items-center gap-1.5">
            {j ? null : (
              <Button
                size="sm"
                variant="ghost"
                loading={working === `default:${p.id}`}
                disabled={!!working}
                onClick={track(`default:${p.id}`, () => Me(p))}
              >
                设为默认
              </Button>
            )}
            {$ ? (
              p.policyId ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onJumpPolicy(p.policyId, p.policyName || p.policyId)}
                >{`方案：${p.policyName || p.policyId}`}</Button>
              ) : null
            ) : (
              <>
                <Button size="sm" variant="ghost" onClick={() => se(p)}>
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={working === `toggle:${p.id}`}
                  disabled={!!working}
                  onClick={track(`toggle:${p.id}`, () => W(p))}
                >
                  {p.enabled ? "暂停" : "恢复"}
                </Button>
                <IconButton
                  icon="delete"
                  iconSize="xs"
                  tone="danger"
                  label="删除计划"
                  onClick={() => void Te(p)}
                />
              </>
            )}
          </div>
        </div>
        <div className="flex items-center flex-wrap gap-2 mon-meta-text">
          <span>
            {INTERVAL_NAMES[p.intervalType] || p.intervalType}
            {" · "}
            {p.mtrCount} 次
          </span>
          {outcomeBadge(p.lastOutcome, Xe)}
          {p_lastEndpoint?.resolvedAddress ? (
            <code className="admin-code">
              {p_lastEndpoint.family === "ipv6" ? "IPv6" : "IPv4"} {p_lastEndpoint.resolvedAddress}
            </code>
          ) : null}
          <span>{p.enabled ? `下次 ${formatTimestamp(p.nextRunAtIso)}` : "恢复后安排"}</span>
        </div>
        {Ee ? <Banner tone="warning">{Ee}</Banner> : null}
      </article>
    );
  };
  const We = useMemo(() => {
    const map = new Map();
    for (const $ of te) {
      const id = $.policyId;
      const ye = map.get(id);
      if (ye) {
        ye.items.push($);
      } else {
        map.set(id, {
          id,
          name: $.policyName || id,
          items: [$],
        });
      }
    }
    return Array.from(map.values());
  }, [te]);
  const node_executionSummary = node.executionSummary;
  return (
    <Drawer
      open
      title={`路由检测 · ${node.name || node.sid}`}
      size="wide"
      busy={ve.busy || H.busy}
      dirty={ae === "form" && A.isDirty}
      discardTitle="放弃未保存的计划？"
      discardMessage="本次计划修改尚未保存。"
      onClose={onClose}
    >
      <div className="flex flex-col gap-3.5 min-w-0">
        <div className="mon-simple-row" data-mtr-drawer-meta="true">
          <div className="inline-flex flex-wrap items-center gap-2">
            <span className="mon-meta-text">{MODE_LABELS[node.mode || ""] || "未知"}节点</span>
            <span className="mon-meta-text">·</span>
            <span className="text-13 font-medium">
              {Ae != null ? `${K?.used ?? pe.length} / ${Ae} 个计划` : `${K?.used ?? pe.length} 个计划`}
            </span>
          </div>
          <div className="inline-flex flex-wrap items-center gap-1.5">
            {planStateBadge(node)}
            {node_executionSummary?.manualBusy ? statusBadge("手动检测占用", "info") : null}
            {node_executionSummary?.slotBusy && !node_executionSummary.manualBusy
              ? statusBadge("节点检测占用", "info")
              : null}
            {node_executionSummary ? null : <span className="mon-meta-text">节点执行摘要暂不可用</span>}
          </div>
        </div>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <SegmentedControl
            role="tablist"
            ariaLabel="抽屉视图"
            value={ae}
            options={[
              {
                value: "list",
                label: `定时计划 (${pe.length})`,
              },
              {
                value: "form",
                label: F ? "编辑独立计划" : "新增独立计划",
              },
              {
                value: "diagnose",
                label: "立即检测",
              },
            ]}
            onChange={(p) => void we(p)}
          />
          <Button size="sm" variant="ghost" icon="route" onClick={onOpenRouteView}>
            查看路由视图
          </Button>
        </div>
        {X || S ? <p className="admin-field-error">{X || S}</p> : null}
        {ae === "list" ? (
          !ee.data && ee.loading ? (
            <CA_2 count={3} />
          ) : pe.length === 0 ? (
            <EmptyState
              title="此节点尚无路由检测计划"
              reason="推荐在「监控方案」中将该节点纳入方案统一管理，或在此为其新增独立计划。"
              size="compact"
              action={{
                label: "新增独立计划",
                onClick: () => se(null),
              }}
            />
          ) : (
            <div className="flex flex-col gap-4">
              {We.length > 0 ? (
                <div className="flex flex-col gap-3">
                  <span className="mon-form-section-title">方案派生的计划（{te.length}）</span>
                  {We.map((p) => (
                    <div className="flex flex-col gap-2" key={p.id}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-13 font-medium">{`方案：${p.name}（${p.items.length} 条）`}</span>
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="ghost" onClick={() => onJumpPolicy(p.id, p.name)}>
                            定位方案
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            tone="danger"
                            onClick={() => void ke(p.id, p.name)}
                          >
                            从此方案排除本节点
                          </Button>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2">{p.items.map(($) => Ze($, true))}</div>
                    </div>
                  ))}
                </div>
              ) : null}
              {q.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <span className="mon-form-section-title">本节点独立计划（{q.length}）</span>
                  <div className="flex flex-col gap-2">{q.map((p) => Ze(p, false))}</div>
                </div>
              ) : null}
            </div>
          )
        ) : null}
        {ae === "form" ? (
          <form
            id="mon-mtr-plan-form"
            noValidate
            className="flex flex-col gap-3.5 min-w-0"
            onSubmit={(p) => {
              p.preventDefault();
              Ge();
            }}
          >
            <FormField label="检测目标" htmlFor="mon-mtr-target" required>
              <PresetTargetPicker
                id="mon-mtr-target"
                value={A.draft.target}
                items={qe(A.draft.family)}
                placeholder="域名或 IP"
                required
                onChange={(p) => rt("target", p)}
                onSelect={(p) => rt("target", p.host)}
              />
            </FormField>
            <FormFields idPrefix="mon-mtr" values={A.draft} fields={fields} onChange={rt} />
            <FormDrawerFooter
              formId="mon-mtr-plan-form"
              onCancel={() => {
                ue(null);
                A.reset(EMPTY_SCHEDULE_FORM);
                re("list");
              }}
              submitLabel="保存计划"
              submittingLabel="保存中"
              busy={ve.busy}
            />
          </form>
        ) : null}
        {ae === "diagnose" ? (
          <div className="flex flex-col gap-3.5 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
              <FormField label="目标地址" htmlFor="mon-diag-host" required>
                <PresetTargetPicker
                  id="mon-diag-host"
                  value={oe.draft.host}
                  items={qe(oe.draft.family)}
                  placeholder="例如：1.1.1.1 或域名"
                  required
                  onChange={(p) => Ve("host", p)}
                  onSelect={(p) => Ve("host", p.host)}
                />
              </FormField>
              <FormField label="地址族">
                <SegmentedControl
                  ariaLabel="即时检测地址族"
                  value={oe.draft.family}
                  options={toOptions(FAMILY_LABELS)}
                  onChange={(p) => Ve("family", p)}
                />
              </FormField>
              <FormField label="发包次数" htmlFor="mon-diag-count">
                <NumberInput
                  id="mon-diag-count"
                  min={1}
                  max={20}
                  value={oe.draft.count}
                  onChange={(p) => Ve("count", p.target.value)}
                />
              </FormField>
            </div>
            <div>
              <Button variant="primary" icon="route" loading={H.busy} onClick={He}>
                {H.busy ? "探测中" : "开始立即检测"}
              </Button>
            </div>
            {J ? <p className="admin-field-error">{J}</p> : null}
            {U ? <HopTable result={U} /> : null}
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
const GROUP_HINTS = {
  global: "含 Netflix、Disney+、YouTube 等跨国服务",
  ai: "含 OpenAI、Claude、Gemini 等 AI 服务",
};
const STREAM_NODE_SCOPES = [
  {
    value: "all",
    label: "全部节点",
  },
  {
    value: "enabled",
    label: "自动检测已开启",
  },
  {
    value: "disabled",
    label: "自动检测未开启",
  },
  {
    value: "excluded",
    label: "黑名单",
  },
  {
    value: "attention",
    label: "需要处理",
  },
];
const STREAM_SCHEDULE_TYPES = [
  {
    value: "interval",
    label: "每隔",
  },
  {
    value: "daily",
    label: "每天",
  },
  {
    value: "weekly",
    label: "每周",
  },
];
const STREAM_INTERVAL_HOURS = [
  {
    value: "3",
    label: "3 小时",
  },
  {
    value: "6",
    label: "6 小时",
  },
  {
    value: "12",
    label: "12 小时",
  },
];
const STREAM_WEEKDAYS = [
  {
    value: "1",
    label: "周一",
  },
  {
    value: "2",
    label: "周二",
  },
  {
    value: "3",
    label: "周三",
  },
  {
    value: "4",
    label: "周四",
  },
  {
    value: "5",
    label: "周五",
  },
  {
    value: "6",
    label: "周六",
  },
  {
    value: "0",
    label: "周日",
  },
];
const NO_STREAM_NODES = [];
const NO_STREAM_GROUPS = [];
const isStreamingBusy = (a) => a.lastAttempt?.status === "queued" || a.lastAttempt?.status === "running";
// 这些节点里测不了的，按原因分开数
const streamSkips = (list) => {
  const black = list.filter((a) => a.excluded).length;
  const off = list.filter((a) => !a.excluded && !a.supported && !a.online).length;
  const old = list.filter((a) => !a.excluded && !a.supported && a.online).length;
  return [off && `${off} 台离线`, black && `${black} 台在黑名单`, old && `${old} 台探针版本太旧`]
    .filter(Boolean)
    .join("、");
};
const hasIpv6 = (a) => (a.families?.length ?? 0) > 1 || a.families?.[0]?.family === "IPv6";
const unlockSummary = (report) => {
  if (report) {
    return `${report.statuses?.unlocked ?? 0} / ${report.serviceCount ?? 0} 项可用`;
  }
  return "尚无结果";
};
function StreamingTab({ active, persistedState, onPersistState, onConfirm }) {
  const C = useQuery((t) => getStreamingNodes(t), [], {
    enabled: active,
    keepPrevious: true,
    cacheKey: "monitor:streaming:nodes",
    staleTimeMs: 15000,
    pollMs: (t) => {
      if (t?.nodes.some(isStreamingBusy)) {
        return 10000;
      }
      return 30000;
    },
  });
  const h = C.data?.nodes ?? NO_STREAM_NODES;
  const k = C.data?.groups ?? NO_STREAM_GROUPS;
  const V = C.data?.timezone ?? "UTC";
  const P = C.loading && !C.data;
  const C_error = C.error;
  const [re, F] = useState(() => persistedState?.search ?? "");
  const [ue, X] = useState(() => persistedState?.filter ?? "all");
  const [I, A] = useState(() => new Set(persistedState?.selectedIds ?? []));
  const [oe, J] = useState(null);
  const [submitting, setSubmitting] = useState(false); // 正在提交全量、批量检测
  const ne = useRef(null);
  const [U, D] = useState(false);
  const [ve, H] = useState([]);
  const [ee, pe] = useState(null);
  const [te, q] = useState("");
  const [K, Ae] = useState("");
  const [S, ze] = useState([]);
  const [se, fe] = useState(true);
  const [we, nt] = useState({
    preset: "interval",
    intervalHours: 6,
    weekday: 1,
    hour: 3,
    minute: 0,
  });
  const [rt, Ve] = useState("");
  const [qe, Ge] = useState("");
  const [W, Te] = useState("");
  const [ke, Me] = useState("");
  const [He, $e] = useState(false);
  const [Ie, Ze] = useState(false);
  const [We, at] = useState("");
  const [p, $] = useState(() => new Set());
  const [j, ye] = useState(() => new Set());
  const [Ee, Re] = useState(false);
  const [Xe, je] = useState(null);
  const [ut, Ce] = useState(null);
  const [Be, r] = useState(() => new Map());
  const [c, w] = useState(false);
  const [B, de] = useState(null);
  const Fe = useRef(0);
  const xe = useRef(null);
  useEffect(() => {
    onPersistState?.({
      search: re,
      filter: ue,
      selectedIds: Array.from(I),
    });
  }, [onPersistState, re, ue, I]);
  useEffect(() => {
    if (h.length === 0) {
      return;
    }
    const t = new Set(h.map((b) => b.id));
    A((b) => {
      if (b.size === 0) {
        return b;
      }
      let G = false;
      const set = new Set();
      for (const le of b) {
        if (t.has(le)) {
          set.add(le);
        } else {
          G = true;
        }
      }
      if (G) {
        return set;
      }
      return b;
    });
  }, [h]);
  useEffect(() => () => xe.current?.abort(), []);
  const Le = useCallback((t) => h.find((b) => b.id === t)?.name || t, [h]);
  const _e = useCallback(
    async (t = false) => {
      if (!(!t && document.hidden)) {
        invalidateResources("monitor:streaming:nodes");
        await C.reload();
      }
    },
    [C.reload],
  );
  const z = useMemo(() => buildCron(we), [we]);
  useEffect(() => {
    if (!U) {
      return;
    }
    if (!se) {
      Ve("自动检测已关闭，保存后可随时手动检测");
      return;
    }
    let t = false;
    previewCron(z)
      .then((b) => {
        if (!t) {
          Ve(`下次执行：${formatTimestamp(b.nextRunAt, b.timezone)} · ${b.timezone}`);
        }
      })
      .catch(() => {
        if (!t) {
          Ve("");
        }
      });
    return () => {
      t = true;
    };
  }, [U, se, z]);
  const st = useMemo(() => {
    const t = re.trim().toLowerCase();
    return h.filter((b) => {
      if (t && !b.name.toLowerCase().includes(t)) {
        return false;
      }
      if (ue === "enabled") {
        return !!b.plan?.enabled;
      }
      if (ue === "disabled") {
        return !b.plan?.enabled;
      }
      if (ue === "excluded") {
        return b.excluded;
      }
      if (ue === "attention") {
        return !b.supported || !b.online || b.lastAttempt?.status === "failed";
      }
      return true;
    });
  }, [h, re, ue]);
  const bt = useMemo(() => h.filter((t) => t.supported && !t.excluded), [h]);
  const Ht = useMemo(
    () =>
      bt.map((t) => ({
        value: t.id,
        label: t.name,
      })),
    [bt],
  );
  const wt = useMemo(() => h.filter((t) => t.excluded).length, [h]);
  const pt = useMemo(() => h.filter((t) => t.plan?.enabled).length, [h]);
  const yt = useCallback(
    (t) => {
      const t_lastAttempt = t.lastAttempt;
      if (!t.supported) {
        return {
          label: t.nodeStatus === "offline" ? "节点离线" : "暂不支持",
          tone: "warning",
          detail: t.unsupportedReason || "",
        };
      }
      if (t_lastAttempt?.status === "queued") {
        return {
          label: t.online ? "排队中" : "等待连回",
          tone: "info",
          detail: "已提交检测任务",
        };
      }
      if (t_lastAttempt?.status === "running") {
        return {
          label: "检测中",
          tone: "info",
          detail: "等待结果回传",
        };
      }
      if (t_lastAttempt?.status === "cancelled") {
        return {
          label: "已取消",
          tone: "neutral",
          detail: "已加入黑名单",
        };
      }
      if (t_lastAttempt?.status === "failed") {
        const G = [formatTimestamp(t_lastAttempt.finishedAt, V)];
        if (t_lastAttempt.error) {
          G.push(t_lastAttempt.error);
        }
        if (t.report) {
          G.push("保留旧结果");
        }
        return {
          label: "检测失败",
          tone: "danger",
          detail: G.join(" · "),
        };
      }
      if (t_lastAttempt) {
        return {
          label: "已完成",
          tone: "success",
          detail: hasIpv6(t)
            ? formatTimestamp(t_lastAttempt.finishedAt, V)
            : `${formatTimestamp(t_lastAttempt.finishedAt, V)} · ${unlockSummary(t.report)}`,
        };
      }
      return {
        label: "尚未检测",
        tone: "neutral",
        detail: t.plan ? "可手动触发" : "未配置范围",
      };
    },
    [V],
  );
  const it = useCallback(
    (id, b, G, O) =>
      JSON.stringify({
        id,
        groups: [...b].sort(),
        enabled: G,
        cronExpr: O,
      }),
    [],
  );
  const kt = useMemo(() => it(K, S, se, z), [it, K, S, se, z]);
  const gt = U && !!qe && kt !== qe;
  const Rt = Ie && (p.size !== j.size || Array.from(p).some((t) => !j.has(t)));
  const ot = useCallback(() => {
    if (k.some((t) => t.id === "globe")) {
      return ["globe"];
    }
    if (k.length) {
      return [k[0].id];
    }
    return ["globe"];
  }, [k]);
  const qt = useCallback(
    (t, b = null) => {
      const O = h.find((N) => N.id === t)?.plan || {
        groups: ot(),
        enabled: true,
        cronExpr: "0 */6 * * *",
      };
      const le = O.groups || [];
      const Se = b ? true : O.enabled;
      const g = parseCronPreset(O.cronExpr);
      Ae(t);
      ze(le);
      fe(Se);
      nt(g);
      Te("");
      Me("");
      Ge(it(t, le, Se, buildCron(g)));
    },
    [h, ot, it],
  );
  const vt = useCallback(
    (t, b = null, G) => {
      const O = t ? h.filter((Ye) => t.includes(Ye.id)) : h;
      const le = O.filter((Ye) => Ye.supported && !Ye.excluded);
      if (!le.length) {
        const Ye = streamSkips(O);
        n_2(`没有可配置的节点${Ye ? `：${Ye}` : ""}`, "warning");
        return;
      }
      const Se = t ? le[0] : le.find((Ye) => !Ye.plan) || le[0];
      const N = (!!!(t && le.length > 1) && Se.plan) || {
        groups: ot(),
        enabled: true,
        cronExpr: "0 */6 * * *",
      };
      const E = N.groups || [];
      const ie = b ? true : N.enabled;
      const ce = parseCronPreset(N.cronExpr);
      H(t ? le.map((Ye) => Ye.id) : []);
      pe(b);
      q(G ?? (t ? streamSkips(O) : ""));
      Ae(Se.id);
      ze(E);
      fe(ie);
      nt(ce);
      Te("");
      Me("");
      Ge(it(Se.id, E, ie, buildCron(ce)));
      D(true);
    },
    [h, ot, it],
  );
  useEffect(() => {
    if (!active || h.length === 0) {
      return;
    }
    const t = () => {
      const b = new URLSearchParams(window.location.search);
      const G = (b.get("sid") || "").trim();
      if (b.get("drawer") !== "streaming" || !G) {
        return;
      }
      b.delete("sid");
      b.delete("drawer");
      const O = b.toString();
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + (O ? `?${O}` : "") + window.location.hash,
      );
      const le = h.find((Se) => Se.id === G);
      if (le) {
        if (le.supported && !le.excluded) {
          return vt([G]);
        }
        X("all");
        F(le.name);
      }
    };
    t();
    window.addEventListener("nodelux:location-change", t);
    return () => window.removeEventListener("nodelux:location-change", t);
  }, [active, h, vt]);
  const It = async (t) => {
    if (t !== K) {
      if (!(
        gt &&
        !(await onConfirm({
          title: "放弃未保存的配置？",
          message: "本次调整尚未保存。",
          confirmLabel: "放弃更改",
          cancelLabel: "继续编辑",
          tone: "danger",
        }))
      )) {
        qt(t, ee);
      }
    }
  };
  const ht = async (t) => {
    if (S.length === 0) {
      Te("至少选择一个检测分组");
      n_2("至少选择一个检测分组", "warning");
      return;
    }
    const b = ve.length > 0 ? ve : [K];
    if (b[0]) {
      if (
        t &&
        b.some((G) => {
          const O = h.find((le) => le.id === G);
          if (O) {
            return isStreamingBusy(O);
          }
          return false;
        })
      ) {
        Te("所选节点已有检测在排队或执行，可只保存配置");
        return;
      }
      $e(true);
      Te("");
      try {
        const G = await runWithToast(
          async () => {
            const O = await saveStreamingPlan(b, {
              groups: S,
              enabled: se,
              cronExpr: z,
            });
            batchResultMessage(O, Le);
            if (ee) {
              const le = await setStreamingAutoCheck(ee, true);
              batchResultMessage(le, Le);
            }
          },
          {
            action: t ? "保存并检测" : "保存检测配置",
            silentError: true,
          },
        );
        if (!G.ok) {
          if (G.error instanceof StreamingBatchPartialError && G.error.failedIds.length > 0) {
            const O = G.error.failedIds;
            const le = O[0];
            H(O);
            pe(null);
            Ae(le);
            Ge(it(le, S, se, z));
            Me("已成功的节点已完成更新，当前仅保留未完成节点，可直接重试保存");
          }
          Te(G.message);
          n_2(G.message, "error");
          await _e(true);
          return;
        }
        Ge(kt);
        if (t) {
          try {
            const le = (await batchSubmitStreamingChecks(b)).filter((g) => !g.success);
            const Se = le.map((g) => g.sid).filter(Boolean);
            if (Se.length > 0) {
              const g = le.find((E) => E.error)?.error || `${Se.length} 台节点提交失败`;
              const N = Se[0];
              H(Se);
              pe(null);
              Ae(N);
              Ge(it(N, S, se, z));
              Me("已提交的节点继续检测，当前仅保留未提交节点，可再次执行「保存并立即检测」");
              Te(`配置已保存。检测任务：${g}`);
              await _e(true);
              return;
            }
          } catch (error) {
            const le = d_3(error, "提交检测任务", {
              method: "POST",
            });
            Te(`配置已保存。检测任务：${le.message || "提交失败"}`);
            await _e(true);
            return;
          }
        }
        n_2(t ? "配置已保存，检测任务已提交" : "配置已保存", "success");
        D(false);
        await _e(true);
      } finally {
        $e(false);
      }
    }
  };
  const Wt = useCallback(
    async (t) => {
      if (!t.plan) {
        return vt([t.id]);
      }
      J(t.id);
      try {
        if (
          (
            await runWithToast(() => submitStreamingCheck(t.id), {
              action: "提交检测任务",
              successMessage: `${t.name} 已提交检测任务`,
            })
          ).ok
        ) {
          await _e(true);
        }
      } finally {
        J(null);
      }
    },
    [vt, _e],
  );
  const Tt = async (t) => {
    const all = t.map((O) => h.find((le) => le.id === O)).filter(Boolean);
    const b = all.filter((O) => O.supported && !O.excluded && O.plan && !isStreamingBusy(O));
    const skipped = streamSkips(all);
    if (b.length === 0) {
      n_2(`没有可立即检测的已配置节点${skipped ? `：${skipped}` : ""}`, "info");
      return;
    }
    setSubmitting(true);
    const G = await runWithToast(() => batchSubmitStreamingChecks(b.map((O) => O.id)), {
      action: "批量触发流媒体检测",
    });
    setSubmitting(false);
    if (G.ok) {
      const O = G.value.filter((Se) => !Se.success);
      const le = G.value.length > 0 ? G.value.length - O.length : b.length;
      if (O.length > 0) {
        const Se = O.slice(0, 2)
          .map((g) => `${Le(g.sid)}：${g.error || "提交失败"}`)
          .join("；");
        n_2(`已提交 ${le} 台节点，${O.length} 台提交失败（${Se}）`, "warning");
      } else {
        n_2(`已提交 ${le} 台节点的流媒体检测${skipped ? `，跳过 ${skipped}` : ""}`, "success");
      }
      await _e(true);
    }
  };
  const xt = async (t, b) => {
    const G = t.map((ce) => h.find((Ye) => Ye.id === ce)).filter((ce) => !!ce);
    const O = G.filter((ce) => ce.supported && !ce.excluded);
    const le = b ? streamSkips(G) : "";
    const Se = b ? O : G.filter((ce) => ce.plan?.enabled);
    const g = b ? O.filter((ce) => !ce.plan) : [];
    if (!Se.length) {
      n_2(b ? `没有可开启自动检测的节点${le ? `：${le}` : ""}` : "所选节点的自动检测已关闭", "info");
      return;
    }
    if (g.length > 0) {
      vt(
        g.map((ce) => ce.id),
        O.map((ce) => ce.id),
        le,
      );
      return;
    }
    const N = le ? `（已自动跳过 ${le}）` : "";
    if (
      !(await onConfirm({
        title: `${b ? "开启" : "关闭"} ${Se.length} 台节点的自动检测`,
        message: `${b ? "沿用各节点已有检测范围与周期，后续新增节点需另行配置。" : "保留检测范围、周期与已有结果，之后仍可手动检测。"}${N}`,
        confirmLabel: b ? "开启自动检测" : "关闭自动检测",
        tone: "primary",
      }))
    ) {
      return;
    }
    const ie = await runWithToast(
      async () => {
        const ce = await setStreamingAutoCheck(
          Se.map((Ye) => Ye.id),
          b,
        );
        batchResultMessage(ce, Le);
      },
      {
        action: "切换自动检测",
        method: "PATCH",
        successMessage: `已${b ? "开启" : "关闭"} ${Se.length} 台节点的自动检测${N}`,
      },
    );
    await _e(true);
    ie.ok;
  };
  const At = useCallback(
    async (t) => {
      if (t.plan) {
        J(t.id);
        try {
          const b = !t.plan.enabled;
          const G = await runWithToast(
            async () => {
              const O = await setStreamingAutoCheck([t.id], b);
              batchResultMessage(O, Le);
            },
            {
              action: "切换自动检测",
              method: "PATCH",
              successMessage: `${t.name} 自动检测已${b ? "开启" : "暂停"}`,
            },
          );
          if (G.ok || G.error instanceof StreamingBatchPartialError) {
            await _e(true);
          }
        } finally {
          J(null);
        }
      }
    },
    [_e, Le],
  );
  const n = () => {
    const t = new Set(h.filter((b) => b.excluded).map((b) => b.id));
    $(new Set(t));
    ye(t);
    at("");
    Ze(true);
  };
  const l = async () => {
    const t = Array.from(new Set([...p, ...j]))
      .filter((b) => p.has(b) !== j.has(b))
      .map((b) => ({
        sid: b,
        excluded: p.has(b),
      }));
    const back = t.filter((b) => !b.excluded && h.find((G) => G.id === b.sid)?.plan).length;
    Re(true);
    try {
      const b = await runWithToast(
        async () => {
          const G = await updateStreamingBlacklist(t);
          batchResultMessage(G, Le);
        },
        {
          action: "保存黑名单",
          method: "PATCH",
          successMessage: `黑名单已保存${back > 0 ? `。移出的 ${back} 台自动检测还是关着的，要另外开启` : ""}`,
        },
      );
      if (b.ok) {
        Ze(false);
        await _e(true);
      } else if (b.error instanceof StreamingBatchPartialError) {
        const G = new Set(b.error.failedIds);
        const O = new Set(j);
        for (const le of t) {
          if (!G.has(le.sid)) {
            if (le.excluded) {
              O.add(le.sid);
            } else {
              O.delete(le.sid);
            }
          }
        }
        ye(O);
        await _e(true);
      }
    } finally {
      Re(false);
    }
  };
  const v = async () => {
    const t = Array.from(I).filter((O) => {
      const le = h.find((Se) => Se.id === O);
      return le && !le.excluded;
    });
    if (!t.length) {
      n_2("所选节点已在黑名单中", "info");
      return;
    }
    if (
      !(await onConfirm({
        title: `将 ${t.length} 台节点加入黑名单`,
        message: "加入后关闭自动检测并取消排队任务，不可手动检测，已有配置与结果保留。",
        confirmLabel: "加入黑名单",
        tone: "danger",
      }))
    ) {
      return;
    }
    const G = await runWithToast(
      async () => {
        const O = await updateStreamingBlacklist(
          t.map((sid) => ({
            sid,
            excluded: true,
          })),
        );
        batchResultMessage(O, Le);
      },
      {
        action: "加入黑名单",
        method: "PATCH",
        successMessage: `已将 ${t.length} 台节点加入黑名单`,
      },
    );
    if (G.ok || G.error instanceof StreamingBatchPartialError) {
      await _e(true);
    }
  };
  const x = useCallback(async (t) => {
    xe.current?.abort();
    const abortController = new AbortController();
    xe.current = abortController;
    const G = ++Fe.current;
    w(true);
    de(null);
    try {
      const O = await getStreamingReports(t, abortController.signal);
      if (G !== Fe.current || abortController.signal.aborted) {
        return;
      }
      r(new Map(O.map((le) => [le.id, le])));
    } catch (error) {
      if (G !== Fe.current || abortController.signal.aborted) {
        return;
      }
      de(error);
    } finally {
      if (G === Fe.current && !abortController.signal.aborted) {
        w(false);
      }
    }
  }, []);
  const R = useCallback(
    async (t) => {
      je(t.id);
      Ce(null);
      r(new Map());
      de(null);
      if (!(!t.report && !t.families?.some((b) => b.report))) {
        await x(t.id);
      }
    },
    [x],
  );
  const T = useMemo(() => (Xe && h.find((t) => t.id === Xe)) || null, [h, Xe]);
  const f = useMemo(() => {
    if (!T) {
      return "";
    }
    const set = new Set();
    if (T.report?.id) {
      set.add(T.report.id);
    }
    for (const b of T.families ?? []) {
      if (b.report?.id) {
        set.add(b.report.id);
      }
    }
    return Array.from(set).sort().join(",");
  }, [T]);
  useEffect(() => {
    if (!Xe || !f || c || B) {
      return;
    }
    if (
      f
        .split(",")
        .filter(Boolean)
        .some((G) => !Be.has(G))
    ) {
      x(Xe);
    }
  }, [Xe, f, Be, c, B, x]);
  const L = useMemo(() => {
    const t = T?.families || [];
    return t.find((b) => b.family === ut) || t[0] || null;
  }, [T, ut]);
  const he = useMemo(() => {
    if (!T) {
      return null;
    }
    const t = L ? L.report : T.report;
    if (t) {
      return Be.get(t.id) || t;
    }
    return null;
  }, [T, L, Be]);
  const me = !!(he && Be.has(he.id));
  const $t = useMemo(() => new Set(st.map((t) => t.id)), [st]);
  const Pt = useMemo(() => Array.from(I).filter((t) => !$t.has(t)).length, [I, $t]);
  const ct = useCallback(
    (t, b) => {
      const G = st.map((O) => O.id);
      A((O) => {
        if (b?.shiftKey && ne.current && ne.current !== t) {
          const le = G.indexOf(ne.current);
          const Se = G.indexOf(t);
          if (le >= 0 && Se >= 0) {
            const g = new Set(O);
            const [N, E] = le < Se ? [le, Se] : [Se, le];
            const ie = !O.has(t);
            for (let ce = N; ce <= E; ce += 1) {
              const Ye = G[ce];
              if (ie) {
                g.add(Ye);
              } else {
                g.delete(Ye);
              }
            }
            return g;
          }
        }
        return toggleInSet(O, t);
      });
      ne.current = t;
    },
    [st],
  );
  const Ut = (t) =>
    A((b) =>
      setMembership(
        b,
        st.map((G) => G.id),
        t,
      ),
    );
  const Lt = useMemo(
    () => [
      {
        key: "node",
        title: "节点",
        mobilePrimary: true,
        render: (t) => {
          const b = t.nodeStatus === "online" ? "在线" : t.nodeStatus === "offline" ? "离线" : "待确认";
          const G = `${t.mode} Agent · ${b}`;
          const O = groupScopeLabel(t.plan?.groups, k);
          const le = t.excluded
            ? "黑名单"
            : t.plan
              ? t.plan.enabled
                ? cronLabel(t.plan.cronExpr)
                : "已暂停"
              : "未配置";
          const Se = `${O} · ${le}`;
          return (
            <div className="flex flex-col gap-0.5 min-w-0">
              <TruncatedText as="strong" text={t.name} className="font-medium" />
              <TruncatedText text={G} tooltip={G} className="mon-meta-text" />
              <TruncatedText text={Se} tooltip={Se} className="mon-meta-text admin-show-below-md" />
            </div>
          );
        },
      },
      {
        key: "range",
        title: "检测范围",
        width: "94px",
        ellipsis: true,
        hideBelow: "md",
        render: (t) => <TruncatedText text={groupScopeLabel(t.plan?.groups, k)} />,
      },
      {
        key: "auto",
        title: "自动检测",
        width: "130px",
        nowrap: true,
        hideBelow: "md",
        render: (t) => {
          if (t.excluded) {
            return <Badge tone="neutral">黑名单</Badge>;
          }
          if (t.plan) {
            return (
              <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span>{t.plan.enabled ? cronLabel(t.plan.cronExpr) : "已暂停"}</span>
                <Button size="sm" variant="ghost" disabled={oe === t.id} onClick={() => void At(t)}>
                  {t.plan.enabled ? "暂停" : "开启"}
                </Button>
              </div>
            );
          }
          return <span className="mon-meta-text">未配置</span>;
        },
      },
      {
        key: "result",
        title: "解锁结果（含原生 IPv6）",
        mobileLabel: "解锁结果",
        render: (t) => {
          const b = yt(t);
          const G = hasIpv6(t);
          return (
            <div className="flex flex-col gap-1 min-w-0">
              <span className="inline-flex items-center flex-wrap gap-1.5">
                <Badge tone={b.tone} dot>
                  {b.label}
                </Badge>
                {b.detail ? (
                  <span
                    className="mon-meta-text mon-streaming-reason admin-tip-target"
                    tabIndex={0}
                    data-tooltip={b.detail}
                  >
                    {b.detail}
                  </span>
                ) : null}
              </span>
              {G && t.families ? (
                <div className="flex flex-col gap-1">
                  {t.families.map((O) => (
                    <span
                      className="inline-flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs"
                      key={O.family}
                    >
                      <Badge tone={O.family === "IPv6" ? "info" : "neutral"}>
                        {O.family === "IPv6" ? "原生 IPv6" : O.family}
                      </Badge>
                      <span className="whitespace-nowrap">{unlockSummary(O.report)}</span>
                      {O.skipped ? (
                        <span
                          className="mon-meta-text whitespace-nowrap"
                          data-tooltip={O.skipped.reason || ""}
                        >
                          · 最近未测
                        </span>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : null}
              {t.ipv6UpgradeRequired ? (
                <span
                  className="mon-meta-text"
                  data-tooltip="节点具备 IPv6 出口，当前 Agent 仅测 IPv4，升级后同时检测"
                >
                  IPv6 · 需升级 Agent
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        key: "next",
        title: "下次执行",
        width: "116px",
        nowrap: true,
        hideBelow: "md",
        cellClassName: "admin-mono",
        render: (t) => {
          if (t.plan?.enabled) {
            return formatTimestamp(t.plan.nextRunAt, V);
          }
          return "—";
        },
      },
      {
        key: "actions",
        title: "操作",
        width: "184px",
        align: "right",
        nowrap: true,
        headerClassName: "mon-col-streaming-actions",
        cellClassName: "mon-col-streaming-actions",
        render: (t) => {
          const b = isStreamingBusy(t) || oe === t.id;
          return (
            <div className="mon-streaming-actions">
              <Button
                size="sm"
                variant="ghost"
                className="mon-streaming-action-secondary"
                disabled={!t.report && !t.lastAttempt}
                onClick={() => void R(t)}
              >
                结果
              </Button>
              <Button size="sm" disabled={b || !t.supported || t.excluded} onClick={() => void Wt(t)}>
                {b ? "进行中" : "检测"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="mon-streaming-action-secondary"
                disabled={!t.supported || t.excluded}
                onClick={() => vt([t.id])}
              >
                配置
              </Button>
              <div className="mon-streaming-more-wrap">
                <MoreMenu
                  ariaLabel={`更多操作 · ${t.name}`}
                  items={[
                    {
                      key: "result",
                      label: "查看结果",
                      disabled: !t.report && !t.lastAttempt,
                      onSelect: () => void R(t),
                    },
                    {
                      key: "config",
                      label: "配置检测",
                      disabled: !t.supported || t.excluded,
                      onSelect: () => vt([t.id]),
                    },
                  ]}
                />
              </div>
            </div>
          );
        },
      },
    ],
    [k, V, oe, yt, At, R, Wt, vt],
  );
  if (C_error && h.length === 0) {
    return (
      <Card>
        <R_3 error={C_error} fallbackTitle="流媒体检测状态读取失败" onRetry={() => void _e(true)} />
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-3.5 min-w-0">
      <Card
        title="流媒体检测"
        actions={
          <>
            <Button size="sm" icon="refresh" onClick={() => void _e(true)}>
              刷新
            </Button>
            <Button size="sm" onClick={n}>{`黑名单 (${wt})`}</Button>
            <Button
              size="sm"
              icon="start"
              disabled={bt.length === 0}
              loading={submitting}
              onClick={() => void Tt(bt.map((t) => t.id))}
            >
              全量检测
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon="add"
              disabled={h.length === 0}
              onClick={() => vt(I.size > 0 ? Array.from(I) : null)}
            >
              配置检测
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          {C_error && h.length > 0 ? (
            <Banner
              tone="warning"
              actions={
                <Button size="sm" onClick={() => void _e(true)}>
                  重试
                </Button>
              }
            >{`刷新流媒体检测状态失败，当前显示上次结果：${readErrorMessage(C_error, "流媒体检测状态")}`}</Banner>
          ) : null}
          <ListToolbar
            search={re}
            onSearchChange={F}
            searchPlaceholder="搜索节点名称"
            searchAriaLabel="搜索流媒体检测节点"
            filters={
              <>
                <Select
                  size="sm"
                  className="mon-filter-select"
                  ariaLabel="筛选检测计划"
                  value={ue}
                  options={STREAM_NODE_SCOPES}
                  onChange={(t) => X(t)}
                />
                {V ? <span className="mon-meta-text">主控时区：{V}</span> : null}
              </>
            }
            actions={
              <>
                <Button
                  size="sm"
                  disabled={h.length === 0}
                  onClick={() =>
                    void xt(
                      h.map((t) => t.id),
                      true,
                    )
                  }
                >
                  全部开启
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={h.length === 0}
                  onClick={() =>
                    void xt(
                      h.map((t) => t.id),
                      false,
                    )
                  }
                >
                  全部关闭
                </Button>
              </>
            }
          />
          <DataTable
            layout="fixed"
            rows={st}
            columns={Lt}
            rowKey={(t) => t.id}
            rowProps={(t) => ({
              "data-streaming-node": t.id,
            })}
            selectable
            selectedIds={I}
            onToggleSelect={ct}
            onToggleSelectAll={Ut}
            loading={P && h.length === 0}
            skeletonCount={4}
            empty={{
              title: "没有符合条件的节点",
              action: {
                label: "清除筛选",
                onClick: () => {
                  F("");
                  X("all");
                },
              },
            }}
            batchBar={
              I.size > 0 ? (
                <>
                  <span className="mon-meta-text">
                    {"已选 "}
                    <strong>{I.size}</strong>
                    {" 台节点"}
                    {Pt > 0 ? `（${Pt} 台不在当前筛选中）` : ""}
                  </span>
                  <div className="inline-flex items-center flex-wrap gap-1.5">
                    <Button size="sm" loading={submitting} onClick={() => void Tt(Array.from(I))}>
                      批量检测
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => vt(Array.from(I))}>
                      批量配置
                    </Button>
                    <Button size="sm" onClick={() => void xt(Array.from(I), true)}>
                      开启自动检测
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void xt(Array.from(I), false)}>
                      关闭自动检测
                    </Button>
                    <Button size="sm" variant="ghost" tone="danger" onClick={() => void v()}>
                      加入黑名单
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => A(new Set())}>
                      取消选择
                    </Button>
                  </div>
                </>
              ) : undefined
            }
          />
          {st.length > 0 ? (
            <p className="mon-meta-text m-0">
              {"显示 "}
              {st.length}
              {" / "}
              {h.length}
              {" 台节点 · "}
              {pt}
              {" 台已开启自动检测 · "}
              {wt}
              {" 台在黑名单"}
            </p>
          ) : null}
        </div>
      </Card>
      <Drawer
        open={U}
        title="配置流媒体检测"
        size="wide"
        busy={He}
        dirty={gt}
        discardTitle="放弃未保存的配置？"
        discardMessage="本次调整尚未保存。"
        onClose={() => D(false)}
        footer={({ requestClose }) => (
          <FormDrawerFooter
            onCancel={requestClose}
            busy={He}
            extra={
              <Button disabled={He} onClick={() => void ht(false)}>
                保存
              </Button>
            }
            submitLabel="保存并立即检测"
            onSubmit={() => void ht(true)}
          />
        )}
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          {W ? <Banner tone="danger">{W}</Banner> : null}
          {ke ? <Banner tone="warning">{ke}</Banner> : null}
          {!ke && ee ? (
            <Banner tone="info">{`为 ${ve.length} 台未配置节点设置计划；保存后共开启 ${ee.length} 台节点，其他已有计划的范围和周期保持原样${te ? `（已跳过 ${te}）` : ""}`}</Banner>
          ) : !ke && ve.length > 1 ? (
            <Banner tone="info">{`将统一设置这 ${ve.length} 台节点的检测范围和周期，替换其中已有计划的配置${te ? `（已跳过 ${te}）` : ""}`}</Banner>
          ) : !ke && te ? (
            <Banner tone="info">{`已自动跳过 ${te}`}</Banner>
          ) : null}
          {!ke &&
            ve.length <= 1 &&
            (() => {
              const t = h.find((b) => b.id === K);
              if (t && t.plan && !t.online) {
                return <Banner tone="warning">节点未连回主控，检测将在其连回后执行</Banner>;
              }
              return null;
            })()}
          {ve.length > 1 ? (
            <KeyValueGrid
              columns={1}
              items={[
                {
                  key: "scope",
                  label: ke ? "待重试未提交节点" : "批量配置范围",
                  value: `${ve.length} 台节点（${ve.map((t) => h.find((b) => b.id === t)?.name || t).join("、")}）`,
                },
              ]}
            />
          ) : (
            <FormField label="执行节点" htmlFor="mon-stream-node">
              <Select
                id="mon-stream-node"
                ariaLabel="执行节点"
                value={K}
                disabled={ve.length === 1}
                options={Ht}
                onChange={(t) => void It(t)}
              />
            </FormField>
          )}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-medium">
                检测平台分组 ({S.length}/{k.length})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => ze(k.map((t) => t.id))}>
                  全选
                </Button>
                <Button size="sm" variant="ghost" onClick={() => ze([])}>
                  清空
                </Button>
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {k.map((t) => {
                const b = S.includes(t.id);
                return (
                  <div
                    className="mon-check-pill"
                    data-selected={b ? "true" : undefined}
                    data-tooltip={GROUP_HINTS[t.id]}
                    key={t.id}
                  >
                    <Checkbox
                      className="mon-check-pill-control"
                      checked={b}
                      label={t.label}
                      onChange={() =>
                        ze((G) => {
                          if (G.includes(t.id)) {
                            return G.filter((O) => O !== t.id);
                          }
                          return [...G, t.id];
                        })
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span data-tooltip="双栈节点自动分开测 IPv4 与原生 IPv6">检测出口</span>
            <Badge tone="info">自动双栈</Badge>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>自动定时检测</span>
            <Switch checked={se} disabled={!!ee} onChange={fe} label="自动定时检测" />
          </div>
          {se ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium">执行周期（UTC+8）</span>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-start">
                <Select
                  ariaLabel="周期类型"
                  value={we.preset}
                  options={STREAM_SCHEDULE_TYPES}
                  onChange={(t) =>
                    nt((b) => ({
                      ...b,
                      preset: t,
                    }))
                  }
                />
                {we.preset === "interval" ? (
                  <Select
                    ariaLabel="间隔小时"
                    value={String(we.intervalHours)}
                    options={STREAM_INTERVAL_HOURS}
                    onChange={(t) =>
                      nt((b) => ({
                        ...b,
                        intervalHours: Number(t) || 6,
                      }))
                    }
                  />
                ) : null}
                {we.preset === "weekly" ? (
                  <Select
                    ariaLabel="星期"
                    value={String(we.weekday)}
                    options={STREAM_WEEKDAYS}
                    onChange={(t) =>
                      nt((b) => ({
                        ...b,
                        weekday: Number(t),
                      }))
                    }
                  />
                ) : null}
                {we.preset !== "interval" ? (
                  <div className="flex items-center gap-2">
                    <NumberInput
                      min={0}
                      max={23}
                      aria-label="小时"
                      value={String(we.hour)}
                      onChange={(t) =>
                        nt((b) => ({
                          ...b,
                          hour: Number(t.target.value) || 0,
                        }))
                      }
                    />
                    <span>:</span>
                    <NumberInput
                      min={0}
                      max={59}
                      aria-label="分钟"
                      value={String(we.minute)}
                      onChange={(t) =>
                        nt((b) => ({
                          ...b,
                          minute: Number(t.target.value) || 0,
                        }))
                      }
                    />
                  </div>
                ) : null}
              </div>
              {rt ? <span className="mon-meta-text">{rt}</span> : null}
            </div>
          ) : (
            <span className="mon-meta-text">{rt}</span>
          )}
        </div>
      </Drawer>
      <Drawer
        open={Ie}
        title="节点黑名单"
        size="normal"
        busy={Ee}
        dirty={Rt}
        discardTitle="放弃黑名单更改？"
        discardMessage="本次黑名单调整尚未保存。"
        onClose={() => Ze(false)}
        footer={({ requestClose }) => (
          <FormDrawerFooter
            left={`已排除 ${p.size} 台`}
            onCancel={requestClose}
            submitLabel="保存黑名单"
            busy={Ee}
            onSubmit={() => void l()}
          />
        )}
      >
        <div className="flex flex-col gap-3.5 min-w-0">
          <Input
            type="search"
            value={We}
            onChange={(t) => at(t.target.value)}
            placeholder="搜索节点名称"
            aria-label="搜索黑名单节点"
          />
          <div className="flex flex-col gap-2">
            {h
              .filter((t) => !We.trim() || t.name.toLowerCase().includes(We.trim().toLowerCase()))
              .map((t) => (
                <div className="mon-simple-row" key={t.id}>
                  <Checkbox
                    className="mon-blacklist-check flex-1 min-w-0"
                    checked={p.has(t.id)}
                    label={<strong>{t.name}</strong>}
                    onChange={() => $((b) => toggleInSet(b, t.id))}
                  />
                  <span className="mon-meta-text">
                    {t.excluded ? "已在黑名单" : t.plan?.enabled ? "自动检测已开启" : "未开启"}
                  </span>
                </div>
              ))}
          </div>
        </div>
      </Drawer>
      <Drawer
        open={!!T}
        title={T ? `流媒体检测结果 · ${T.name}` : "流媒体检测结果"}
        size="wide"
        onClose={() => je(null)}
        footer={
          T ? (
            <FormDrawerFooter
              left={
                <a className="ds-button" data-size="sm" href={`/stats/${encodeURIComponent(T.id)}#ip-info`}>
                  <I_3 name="external-link" size="xs" />
                  <span>在节点 IP 信息页查看</span>
                </a>
              }
              onCancel={() => je(null)}
              cancelLabel="关闭"
            />
          ) : null
        }
      >
        {T ? (
          <div className="flex flex-col gap-3.5 min-w-0">
            {(T.families?.length ?? 0) > 1 ? (
              <SegmentedControl
                ariaLabel="出口类型"
                value={L?.family || ""}
                options={T.families.map((t) => ({
                  value: t.family,
                  label: t.family === "IPv6" ? "原生 IPv6" : t.family,
                }))}
                onChange={Ce}
              />
            ) : null}
            {isStreamingBusy(T) ? (
              <Banner tone="info">正在执行新一轮检测，完成后将自动更新结果</Banner>
            ) : null}
            {T.lastAttempt?.status === "failed" ? (
              <Banner tone="danger">{`最近检测失败（${formatTimestamp(T.lastAttempt.finishedAt, V)}）：${T.lastAttempt.error || "执行失败"}${he ? "；下方为保留的上次成功结果" : ""}`}</Banner>
            ) : null}
            {L?.skipped ? (
              <Banner tone="warning">{`最近一次检测跳过了该出口：${L.skipped.reason || "当前不可用"}`}</Banner>
            ) : null}
            {he &&
            T.plan?.groups?.length &&
            he.groups?.length &&
            [...T.plan.groups].sort().join(",") !== [...he.groups].sort().join(",") ? (
              <Banner tone="info">{`检测范围已变更（当前计划：${groupScopeLabel(T.plan.groups, k)}），下次检测后按新范围更新`}</Banner>
            ) : null}
            {c && !me ? (
              <CA_2 count={4} />
            ) : B ? (
              <R_3 error={B} fallbackTitle="读取完整报告失败" onRetry={() => void x(T.id)} />
            ) : he ? (
              <>
                <KeyValueGrid
                  items={[
                    {
                      key: "time",
                      label: "结果时间",
                      value: formatTimestamp(he.checkedAt, V),
                    },
                    {
                      key: "fam",
                      label: "出口网络",
                      value: he.family === "IPv6" ? "原生 IPv6" : he.family || "IPv4",
                    },
                    {
                      key: "completeness",
                      label: "完整性",
                      value: he.partial
                        ? `部分完成（${he.serviceCount ?? he.services?.length ?? 0} 项）`
                        : `完整（${he.serviceCount ?? he.services?.length ?? 0} 项）`,
                    },
                    ...(he.engineRevision
                      ? [
                          {
                            key: "rev",
                            label: "检测版本",
                            mono: true,
                            value: he.engineRevision,
                          },
                        ]
                      : []),
                    {
                      key: "range",
                      label: "检测范围",
                      value: groupScopeLabel(he.groups, k),
                      fullWidth: true,
                    },
                  ]}
                />
                {he.services?.length ? (
                  (() => {
                    const map = new Map();
                    for (const G of he.services) {
                      const O = G.group || "other";
                      const le = map.get(O) ?? [];
                      le.push(G);
                      map.set(O, le);
                    }
                    const b = Array.from(map.entries());
                    return (
                      <div className="flex flex-col gap-3.5">
                        {b.map(([G, O]) => {
                          const le = G === "other" ? "其他平台" : groupScopeLabel([G], k);
                          return (
                            <section className="flex flex-col gap-2" key={G}>
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="mon-form-section-title">{le}</h4>
                                <span className="mon-meta-text">
                                  {O.length}
                                  {" 项"}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                {O.map((Se, g) => {
                                  const N = statusMeta(Se.status);
                                  const E = sanitizeRegionName(Se.region);
                                  const ie = Se.cachedResult ? "缓存结果" : "实时结果";
                                  return (
                                    <div
                                      className="surface-block flex flex-col gap-1 p-2.5"
                                      key={`${Se.name}-${g}`}
                                    >
                                      <div className="flex items-center justify-between gap-1.5 text-13">
                                        <strong>{Se.name}</strong>
                                        <span className="inline-flex items-center gap-1.5">
                                          <Badge tone="neutral">{ie}</Badge>
                                          <Badge tone={N.tone}>{N.label}</Badge>
                                        </span>
                                      </div>
                                      <div className="mon-meta-text">
                                        {E !== "—" ? `地区：${E}` : "—"}
                                        {Se.info ? ` · ${Se.info}` : ""}
                                        {` · 分组：${le}`}
                                        {Se.durationMs != null ? ` · ${Se.durationMs} ms` : ""}
                                      </div>
                                      {Se.error ? <div className="admin-field-error">{Se.error}</div> : null}
                                    </div>
                                  );
                                })}
                              </div>
                            </section>
                          );
                        })}
                      </div>
                    );
                  })()
                ) : (
                  <EmptyState title="该报告无平台明细" size="compact" />
                )}
              </>
            ) : T.lastAttempt?.status === "failed" ? (
              <EmptyState
                title="尚无可用检测结果"
                reason={T.lastAttempt.error || "最近一次检测失败"}
                size="compact"
              />
            ) : (
              <EmptyState title="该节点尚无检测结果" size="compact" />
            )}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
const NODE_STATUS_FILTERS_ = [
  {
    value: "all",
    label: "全部节点",
  },
  {
    value: "online",
    label: "仅在线",
  },
  {
    value: "offline",
    label: "离线",
  },
  {
    value: "attention",
    label: "需要处理",
  },
];
function NodeView({
  active,
  subView,
  onSubViewChange,
  externalPolicyId = "",
  loading,
  error,
  mtrError,
  streamingError,
  nodesError,
  nodeStatusError,
  nodes,
  targets,
  regions,
  groups,
  nodeStatus,
  streamingNodes,
  streamingPluginEnabled,
  mtrNodeOverviewItems,
  mtrRefreshTrigger,
  batchModeTrigger = 0,
  onBatchTriggerConsumed,
  nodesPersistedState,
  onPersistNodesState,
  streamingPersistedState,
  onPersistStreamingState,
  routePersistedState,
  onPersistRouteState,
  onReloadAll,
  onRegionsChange,
  onAssignMonitorForNode,
  onConfirm,
}) {
  const [ze, se] = useState("");
  const [fe, we] = useState("all");
  const [nt, rt] = useState("");
  const [Ve, qe] = useState(false);
  const [Ge, W] = useState(false);
  useEffect(() => {
    if (batchModeTrigger > 0) {
      onSubViewChange("coverage");
      qe(true);
    }
  }, [batchModeTrigger, onSubViewChange]);
  const Te = subView === "streaming" && !streamingPluginEnabled ? "coverage" : subView;
  const ke = useMemo(() => new Map(groups.map(($) => [String($.id), $.name])), [groups]);
  const Me = useMemo(() => groupDualTargets(targets), [targets]);
  const He = useMemo(() => new Map(streamingNodes.map(($) => [String($.id), $])), [streamingNodes]);
  const $e = useMemo(
    () => new Map(mtrNodeOverviewItems.map(($) => [String($.sid), $])),
    [mtrNodeOverviewItems],
  );
  const Ie = nodes;
  // 路由和流媒体各读各的，没读到时不能写成「未配置」
  const mtrUnread = !!mtrError && mtrNodeOverviewItems.length === 0;
  const streamUnread = !!streamingError && streamingNodes.length === 0;
  const unread = [
    {
      label: "基础监控目标（TCP / Ping / HTTP）",
      error,
      empty: targets.length === 0,
    },
    {
      label: "路由方案",
      error: mtrError,
      empty: mtrUnread,
    },
    {
      label: "流媒体检测状态",
      error: streamingError,
      empty: streamUnread,
    },
  ].filter(($) => $.error);
  const Ze = useMemo(
    () => [
      {
        value: "",
        label: "全部分组",
      },
      ...groups.map(($) => ({
        value: String($.id),
        label: $.name,
      })),
    ],
    [groups],
  );
  const We = useMemo(() => {
    const $ = ze.trim().toLowerCase();
    return Ie.map((j) => {
      const ye = String(j.sid || j.id);
      const onlineState = getNodeStatus(ye, nodeStatus);
      const gIds = groupIdsOf(j);
      const Xe = gIds.map((st) => ke.get(st) || "").filter(Boolean);
      const tags = nodeTags(j, nodeStatus);
      const ut = Me.filter((st) => isNodeBound(st, ye));
      const avgLatency = probeStatesFor(ye, ut);
      const mtrItem = $e.get(ye) || null;
      const streamItem = He.get(ye) || null;
      const mtrPlans = mtrItem?.policies?.map((st) => st.name) || [];
      const mtrCarriers = mtrItem?.carriers || [];
      const B = String(mtrItem?.resultSummary?.lastOutcome || "").toLowerCase();
      const de = !!(
        mtrItem?.attentionReasons?.length ||
        B === "failed" ||
        B === "error" ||
        B === "partial" ||
        mtrItem?.resultSummary?.staleConfiguration
      );
      const mtrTone = mtrItem
        ? B === "failed" || B === "error"
          ? "danger"
          : de
            ? "warning"
            : (mtrItem.enabledCount ?? 0) > 0 && B && B !== "unknown"
              ? "success"
              : "neutral"
        : "neutral";
      const mtrReason = mtrItem?.resultSummary?.reason;
      const mtrNote =
        (mtrItem?.enabledCount ?? 0) > 0 && mtrReason && mtrReason !== "no_result"
          ? reasonLabel(mtrReason)
          : "";
      let streamSummary = streamUnread ? "没有读取到" : "未配置";
      let streamNote = "";
      let _e = false;
      if (streamItem) {
        if (streamItem.excluded) {
          streamSummary = "已加入黑名单";
        } else if (!streamItem.supported) {
          streamSummary = "暂不可检测";
          streamNote = streamItem.unsupportedReason || "请检查节点 Agent 连接与版本";
          _e = true;
        } else if (streamItem.report) {
          const st = `${streamItem.report.statuses?.unlocked ?? 0} / ${streamItem.report.serviceCount ?? 0} 可用`;
          const bt = streamItem.families?.find((Ht) => Ht.family === "IPv6");
          streamSummary = bt?.report
            ? `${st} · IPv6 ${bt.report.statuses?.unlocked ?? 0} / ${bt.report.serviceCount ?? 0}`
            : st;
          if (streamItem.ipv6UpgradeRequired) {
            streamNote = "IPv6 需升级 Agent";
            _e = true;
          }
        } else {
          if (streamItem.plan?.enabled) {
            streamSummary = "已启用自动巡检";
          }
        }
      }
      const needsAttention = onlineState === "offline" || de || _e;
      return {
        sid: ye,
        node: j,
        onlineState,
        groupLabel: Xe.join(" / ") || "默认分组",
        gIds,
        tags,
        basicCount: ut.length,
        avgLatency,
        mtrItem,
        mtrPlans,
        mtrCarriers,
        mtrTone,
        mtrNote,
        streamItem,
        streamSummary,
        streamNote,
        needsAttention,
      };
    }).filter((j) => {
      if (
        (fe === "online" && j.onlineState !== "online") ||
        (fe === "offline" && j.onlineState !== "offline") ||
        (fe === "attention" && !j.needsAttention) ||
        (nt && !j.gIds.includes(nt))
      ) {
        return false;
      }
      if ($) {
        return `${j.node.name} ${j.sid} ${j.groupLabel} ${j.tags.join(" ")}`.toLowerCase().includes($);
      }
      return true;
    });
  }, [Ie, nodeStatus, ke, Me, $e, He, ze, fe, nt, streamUnread]);
  const at = useMemo(() => {
    const $ = [
      {
        value: "coverage",
        label: "全部监控覆盖",
      },
    ];
    if (streamingPluginEnabled) {
      $.push({
        value: "streaming",
        label: "流媒体解锁矩阵",
      });
    }
    $.push({
      value: "route",
      label: "路由覆盖明细",
    });
    return $;
  }, [streamingPluginEnabled]);
  const p = async () => {
    W(true);
    try {
      await onReloadAll();
    } finally {
      W(false);
    }
  };
  return (
    <div className="admin-entry-stack min-w-0" data-unified-monitor-nodes="true">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          ariaLabel="节点视角子视图"
          value={Te}
          onChange={($) => {
            qe(false);
            onSubViewChange($);
          }}
          options={at}
        />
        {Te === "coverage" ? (
          <Button size="sm" variant={Ve ? "primary" : "default"} onClick={() => qe(($) => !$)}>
            {Ve ? "返回综合覆盖视图" : "批量把服务器设为监控目标"}
          </Button>
        ) : null}
      </div>
      {Te === "streaming" && streamingPluginEnabled ? (
        <StreamingTab
          active={active && Te === "streaming"}
          persistedState={streamingPersistedState}
          onPersistState={onPersistStreamingState}
          onConfirm={onConfirm}
        />
      ) : Te === "route" ? (
        <RoutePlansTab
          groups={groups}
          refreshTrigger={mtrRefreshTrigger}
          persistedState={routePersistedState}
          onPersistState={onPersistRouteState}
          onConfirm={onConfirm}
          nodesOnly
          externalPolicyId={externalPolicyId}
        />
      ) : Ve ? (
        <NodesTab
          loading={loading}
          error={error}
          nodesError={nodesError}
          nodeStatusError={nodeStatusError}
          nodes={nodes}
          targets={targets}
          regions={regions}
          groups={groups}
          nodeStatus={nodeStatus}
          batchModeTrigger={batchModeTrigger}
          onBatchTriggerConsumed={onBatchTriggerConsumed}
          persistedState={nodesPersistedState}
          onPersistState={onPersistNodesState}
          onReload={onReloadAll}
          onRegionsChange={onRegionsChange}
        />
      ) : (
        <Card>
          {nodeStatusError ? (
            <div className="pb-3">
              <Banner tone="warning">
                在线状态待确认：暂未能读取最新节点在线状态，下方基础监控绑定数量仍可查看。
              </Banner>
            </div>
          ) : null}
          {Ie.length > 0 && unread.length > 0 ? (
            <div className="pb-3">
              <UnreadBanner parts={unread} onRetry={() => void p()} />
            </div>
          ) : null}
          <ListToolbar className="pb-3 border-b border-theme-divider">
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="mon-unified-search"
                  aria-label="搜索探测节点"
                  value={ze}
                  placeholder="搜索节点名称、分组或标签"
                  onChange={($) => se($.currentTarget.value)}
                />
                <Select
                  ariaLabel="节点状态筛选"
                  className="mon-filter-select"
                  value={fe}
                  options={NODE_STATUS_FILTERS_}
                  onChange={($) => we($)}
                />
                {groups.length > 0 ? (
                  <Select
                    ariaLabel="筛选节点分组"
                    className="mon-filter-select"
                    value={nt}
                    options={Ze}
                    onChange={rt}
                  />
                ) : null}
              </div>
              <IconButton icon="refresh" label="刷新节点覆盖" spin={Ge} onClick={() => void p()} />
            </div>
          </ListToolbar>
          {(nodesError || error) && Ie.length === 0 ? (
            <div className="p-6">
              <R_3 error={nodesError || error} fallbackTitle="探测节点列表读取失败" onRetry={() => void p()} />
            </div>
          ) : loading && Ie.length === 0 ? (
            <div className="p-6">
              <CA_2 count={5} />
            </div>
          ) : We.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title={Ie.length === 0 ? "尚未接入探测节点" : "没有符合条件的节点"}
                reason={
                  Ie.length === 0
                    ? "请先在服务器管理中接入节点，支持批量生成监控目标并参与覆盖巡检"
                    : "可调整搜索关键词或状态筛选"
                }
                action={
                  Ie.length === 0
                    ? {
                        label: "去服务器管理",
                        onClick: () => navigate("/admin/servers"),
                      }
                    : {
                        label: "清空筛选",
                        onClick: () => {
                          se("");
                          we("all");
                          rt("");
                        },
                      }
                }
              />
            </div>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table admin-table-fixed mon-unified-table">
                <thead>
                  <tr>
                    <th
                      style={{
                        width: "24%",
                      }}
                    >
                      节点
                    </th>
                    <th
                      style={{
                        width: "10%",
                      }}
                    >
                      状态
                    </th>
                    <th
                      style={{
                        width: "20%",
                      }}
                    >
                      基础监控（TCP / Ping / HTTP）
                    </th>
                    <th
                      style={{
                        width: "18%",
                      }}
                    >
                      MTR 路由方案
                    </th>
                    {streamingPluginEnabled ? (
                      <th
                        style={{
                          width: "18%",
                        }}
                      >
                        流媒体解锁
                      </th>
                    ) : null}
                    <th
                      className="text-right"
                      style={{
                        width: "110px",
                      }}
                    >
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {We.map(($) => (
                    <tr className="admin-table-row" data-node-coverage-row={$.sid} key={$.sid}>
                      <td className="admin-td-primary">
                        <TruncatedText text={$.node.name} className="font-medium text-theme-main" />
                        <TruncatedText text={$.groupLabel} className="mon-meta-text" />
                      </td>
                      <td className="admin-cell-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="mon-unified-dot"
                            data-tone={
                              $.onlineState === "online"
                                ? "success"
                                : $.onlineState === "offline"
                                  ? "danger"
                                  : "neutral"
                            }
                          />
                          <span className="text-xs">
                            {$.onlineState === "online"
                              ? "在线"
                              : $.onlineState === "offline"
                                ? "离线"
                                : "状态待确认"}
                          </span>
                        </div>
                      </td>
                      <td>
                        {(
                          <div className="text-xs text-theme-main tabular-nums">
                            {$.basicCount}
                            {" 个目标"}
                            {$.avgLatency != null ? ` · 均延 ${formatMs($.avgLatency)}` : ""}
                          </div>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ds-button"
                          data-variant="ghost"
                          data-size="sm"
                          onClick={() => onSubViewChange("route")}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <span className="mon-unified-dot" data-tone={$.mtrTone} />
                            <span className="truncate">
                              {$.mtrCarriers.length > 0
                                ? $.mtrCarriers.slice(0, 2).join(" / ")
                                : $.mtrPlans.length > 0
                                  ? `${$.mtrPlans.length} 套方案`
                                  : mtrUnread
                                    ? "没有读取到"
                                    : "未配置"}
                            </span>
                          </span>
                        </button>
                        {$.mtrNote ? <TruncatedText text={$.mtrNote} className="mon-meta-text" /> : null}
                      </td>
                      {streamingPluginEnabled ? (
                        <td>
                          <button
                            type="button"
                            className="ds-button"
                            data-variant="ghost"
                            data-size="sm"
                            onClick={() => onSubViewChange("streaming")}
                          >
                            <span className="truncate">{$.streamSummary}</span>
                          </button>
                          {$.streamNote ? (
                            <TruncatedText text={$.streamNote} className="mon-meta-text" />
                          ) : null}
                        </td>
                      ) : null}
                      <td className="text-right admin-cell-nowrap">
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() => onAssignMonitorForNode($.sid, "tcping")}
                        >
                          配置监控
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
function scrollToTopNow() {
  if (
    typeof document !== "undefined" &&
    document.scrollingElement &&
    document.scrollingElement.scrollTop > 0
  ) {
    document.scrollingElement.scrollTop = 0;
  }
  if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
    try {
      window.scrollTo({
        top: 0,
        left: 0,
        behavior: "instant",
      });
    } catch {
      try {
        window.scrollTo(0, 0);
      } catch {}
    }
  }
}
function scrollToTop() {
  scrollToTopNow();
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(scrollToTopNow);
  }
}
const EMPTY_NODES = [];
const EMPTY_GROUPS = [];
const EMPTY_PAGE_DATA = {
  targets: [],
  regions: [],
  nodes: [],
  groups: [],
  nodeStatus: {},
  nodesError: null,
  nodeStatusError: null,
};
function MonitorPage(a) {
  const d = useAdminBootstrap();
  const i = useMemo(() => readInitialPageData(), []);
  const { confirm, dialog } = useConfirm();
  const h = useMemo(
    () =>
      splitHashPath(
        typeof window !== "undefined" ? window.location.hash : "",
        typeof window !== "undefined" ? window.location.search : "",
      ),
    [],
  );
  const [k, V] = useState(h.tab);
  const [P, ae] = useState(() => h.intent?.nodesSubView ?? "coverage");
  const [externalMethodFilter, F] = useState(() => h.intent?.listMethodFilter ?? null);
  const [externalPolicyId, X] = useState("");
  const [batchModeTrigger, A] = useState(0);
  const [mtrRefreshTrigger, J] = useState(0);
  const [loading, U] = useState(!i);
  const [D, ve] = useState(null);
  const [H, ee] = useState(() => i ?? EMPTY_PAGE_DATA);
  const [q, K] = useState(60);
  const [Ae, S] = useState([]);
  const [ze, se] = useState([]);
  const [fe, we] = useState([]);
  const [mtrLoading, rt] = useState(false);
  const [mtrErrors, setMtrErrors] = useState({
    plans: null,
    nodes: null,
  });
  const streamingPluginEnabled = d.plugins?.["streaming-unlock"] !== false;
  const [qe, Ge] = useState(false);
  const [initialMethod, Te] = useState("tcping");
  const [editingScheme, Me] = useState(null);
  const [editingTarget, $e] = useState(null);
  const [cloneFromScheme, Ze] = useState(null);
  const [initialPreset, at] = useState(null);
  const [preselectedSids, $] = useState([]);
  const [j, ye] = useState(false);
  const Ee = useRef(null);
  const Re = useRef(null);
  u_3(j, Ee, Re, {
    align: "right",
    gap: 6,
    edge: 8,
  });
  useEffect(() => {
    if (!j) {
      return;
    }
    const f = (he) => {
      const he_target = he.target;
      if (he_target instanceof Node) {
        if (!(Ee.current?.contains(he_target) || Re.current?.contains(he_target))) {
          ye(false);
        }
      }
    };
    const L = (he) => {
      if (he.key === "Escape") {
        he.preventDefault();
        ye(false);
        Ee.current?.focus();
      }
    };
    document.addEventListener("mousedown", f);
    document.addEventListener("keydown", L);
    return () => {
      document.removeEventListener("mousedown", f);
      document.removeEventListener("keydown", L);
    };
  }, [j]);
  const je =
    streamingPluginEnabled &&
    !(k === "monitor-nodes" && P === "streaming") &&
    (k === "monitor-targets" || k === "monitor-nodes" || qe);
  const ut = useQuery((f) => getStreamingNodes(f), [], {
    enabled: je,
    keepPrevious: true,
    cacheKey: "monitor:streaming:nodes",
    staleTimeMs: 15000,
  });
  const Ce = ut.data ?? readResourceCache("monitor:streaming:nodes")?.data;
  const streamingNodes = Ce?.nodes ?? EMPTY_NODES;
  const streamingGroups = Ce?.groups ?? EMPTY_GROUPS;
  const streamingError = streamingPluginEnabled ? ut.error : null;
  const c = useRef(!!i);
  const w = useRef(k);
  const B = useRef(k);
  B.current = k;
  const de = useRef(0);
  const Fe = useRef(0);
  const xe = useRef(null);
  const Le = useRef(null);
  const _e = useRef(null);
  const z = useRef(null);
  const onPersistState = useCallback((f) => {
    xe.current = f;
  }, []);
  const onPersistNodesState = useCallback((f) => {
    Le.current = f;
  }, []);
  const onPersistStreamingState = useCallback((f) => {
    _e.current = f;
  }, []);
  const onPersistRouteState = useCallback((f) => {
    z.current = f;
  }, []);
  const onBatchTriggerConsumed = useCallback(() => A(0), []);
  useEffect(() => {
    if (w.current !== k) {
      w.current = k;
      scrollToTop();
    }
  }, [k]);
  useEffect(() => {
    let f = true;
    const L = ($t, tab, hash, oldURL) => {
      if (!f || `${window.location.pathname}${window.location.search}${window.location.hash}` !== $t) {
        return;
      }
      let Lt = false;
      const t = () => {
        Lt = true;
      };
      window.addEventListener("nodelux:location-change", t);
      try {
        window.dispatchEvent(
          new CustomEvent("tab:changed", {
            detail: {
              tab,
              hash,
            },
          }),
        );
        try {
          window.dispatchEvent(
            new HashChangeEvent("hashchange", {
              oldURL,
              newURL: window.location.href,
            }),
          );
        } catch {
          window.dispatchEvent(new Event("hashchange"));
        }
      } finally {
        window.removeEventListener("nodelux:location-change", t);
      }
      if (!Lt) {
        window.dispatchEvent(new CustomEvent("nodelux:location-change"));
      }
    };
    const he = ($t = false, Pt) => {
      if (matchAdminRoute(window.location.pathname)?.page !== "monitor") {
        return;
      }
      const ct = Pt ?? splitHashPath(window.location.hash, window.location.search);
      V(ct.tab);
      if (ct.intent?.listMethodFilter) {
        F(ct.intent.listMethodFilter);
      }
      if (ct.intent?.nodesSubView) {
        ae(ct.intent.nodesSubView);
      }
      if (ct.isAlias && window.location.hash !== ct.normalizedHash) {
        const Ut = `${window.location.pathname}${window.location.search}${ct.normalizedHash}`;
        const Lt = window.location.href;
        try {
          window.history.replaceState(window.history.state, "", Ut);
        } catch {}
        const t = () => L(Ut, ct.tab, ct.normalizedHash, Lt);
        if ($t) {
          queueMicrotask(t);
        } else {
          t();
        }
      }
    };
    const me = () => he(false);
    he(true, h);
    window.addEventListener("hashchange", me);
    window.addEventListener("popstate", me);
    window.addEventListener("nodelux:location-change", me);
    return () => {
      f = false;
      window.removeEventListener("hashchange", me);
      window.removeEventListener("popstate", me);
      window.removeEventListener("nodelux:location-change", me);
    };
  }, []);
  const yt = useCallback(() => {
    if (typeof window === "undefined" || matchAdminRoute(window.location.pathname)?.page !== "monitor") {
      return;
    }
    const f = new URLSearchParams(window.location.search || "");
    if (f.get("open") !== "1") {
      return;
    }
    f.delete("open");
    const L = f.toString();
    try {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + (L ? `?${L}` : "") + window.location.hash,
      );
    } catch {}
    Me(null);
    $e(null);
    Ze(null);
    $([]);
    Te("tcping");
    Ge(true);
  }, []);
  useEffect(() => {
    yt();
    window.addEventListener("popstate", yt);
    window.addEventListener("nodelux:location-change", yt);
    return () => {
      window.removeEventListener("popstate", yt);
      window.removeEventListener("nodelux:location-change", yt);
    };
  }, [yt]);
  const it = useCallback((f) => {
    if (f === B.current) {
      scrollToTop();
      return;
    }
    const L = `/admin/monitor#${f}`;
    if (typeof window !== "undefined" && window.location.hash !== `#${f}`) {
      if (isSpaHref(L)) {
        navigate(L, {
          replace: false,
        });
        if (window.location.hash === `#${f}`) {
          V(f);
        }
        return;
      }
      window.location.hash = `#${f}`;
    }
    V(f);
  }, []);
  const kt = useCallback(async () => {
    const f = ++Fe.current;
    rt(true);
    try {
      const [L, he] = await Promise.allSettled([
        getMtrPlans({
          limit: 100,
        }),
        getAllMtrNodes(),
      ]);
      if (f !== Fe.current) {
        return;
      }
      if (L.status === "fulfilled") {
        S(L.value.items);
        se(L.value.presets);
      }
      if (he.status === "fulfilled") {
        we(he.value);
      }
      setMtrErrors({
        plans: L.status === "rejected" ? L.reason : null,
        nodes: he.status === "rejected" ? he.reason : null,
      });
    } finally {
      if (f === Fe.current) {
        rt(false);
      }
    }
  }, []);
  const gt = useCallback(async () => {
    const f = ++de.current;
    invalidateResources("monitor:settings:isp-targets");
    invalidateResources("monitor:obs:health");
    invalidateResources("monitor:obs:mtr-scheduler");
    invalidateResources("monitor:streaming:nodes");
    U(true);
    try {
      const L = await loadMonitorBundle();
      if (f !== de.current) {
        return;
      }
      ee(L);
      ve(null);
      c.current = true;
      getProbeSchedule()
        .then((he) => {
          if (f === de.current && he?.intervalSec && Number(he.intervalSec) > 0) {
            K(Number(he.intervalSec));
          }
        })
        .catch(() => {});
    } catch (error) {
      if (f !== de.current) {
        return;
      }
      ve(error);
    } finally {
      if (f === de.current) {
        U(false);
      }
    }
  }, []);
  const onReloadAll = useCallback(async () => {
    await Promise.all([gt(), kt(), je ? ut.reload() : Promise.resolve()]);
    J((f) => f + 1);
  }, [gt, kt, je, ut.reload]);
  const onRegionsChange = useCallback(
    (regions) =>
      ee((L) => ({
        ...L,
        regions,
      })),
    [],
  );
  const onReloadRegions = useCallback(async () => {
    try {
      onRegionsChange(await getMonitorGroups());
    } catch {}
  }, [onRegionsChange]);
  useEffect(() => {
    if (!c.current) {
      const f = pendingPageData();
      if (f) {
        U(true);
        f.then((L) => {
          if (!L) {
            return gt();
          }
          ee(L);
          ve(null);
          c.current = true;
        })
          .catch(() => gt())
          .finally(() => U(false));
      } else {
        gt();
      }
    }
    kt();
  }, [gt, kt]);
  useEffect(() => {
    const f = (L) => {
      const L_detail = L.detail;
      if (L_detail?.source === "monitor-ui") {
        return;
      }
      const me = L_detail?.tools;
      if (!(
        !Array.isArray(me) ||
        !me.some(($t) => /^(monitor_|mtr_policy_|mtr_schedule_|mtr_schedules_|streaming_)/.test(String($t)))
      )) {
        onReloadAll();
      }
    };
    window.addEventListener("nodelux:data-changed", f);
    return () => window.removeEventListener("nodelux:data-changed", f);
  }, [onReloadAll]);
  const vt = useMemo(
    () => [
      {
        id: "monitor-targets",
        label: "监控列表",
      },
      {
        id: "monitor-nodes",
        label: "节点视角",
      },
      {
        id: "monitor-settings",
        label: "监控设置",
      },
      {
        id: "monitor-observability",
        label: "运行状态",
      },
    ],
    [],
  );
  const It = useMemo(() => new Map(H.groups.map((f) => [String(f.id), f.name])), [H.groups]);
  const ht = useMemo(
    () =>
      buildSchemeRows({
        targets: H.targets,
        regions: H.regions,
        mtrPolicies: Ae,
        streamingNodes,
        streamingGroups,
        streamingPluginEnabled,
        groupNameMap: It,
        intervalSec: q,
      }),
    [H.targets, H.regions, Ae, streamingNodes, streamingGroups, streamingPluginEnabled, It, q],
  );
  const reusablePacks = useMemo(() => collectReusablePacks(ht), [ht]);
  const Tt = useMemo(
    () => H.nodes.filter((f) => getNodeStatus(String(f.sid || f.id), H.nodeStatus) === "online").length,
    [H.nodes, H.nodeStatus],
  );
  const xt = useMemo(() => normalizePresets(ze), [ze]);
  const At = useCallback(
    (f, L = [], he = null) => {
      Me(null);
      $e(null);
      Ze(null);
      at(he);
      $(L);
      Te(f || "tcping");
      ye(false);
      Ge(true);
    },
    [],
  );
  const onOpenEditScheme = useCallback((f, L = false) => {
    $e(null);
    at(null);
    $([]);
    if (L) {
      Me(null);
      Ze(f);
    } else {
      Ze(null);
      Me(f);
    }
    Te(f.method);
    Ge(true);
  }, []);
  const onOpenEditTarget = useCallback((f) => {
    Me(null);
    Ze(null);
    at(null);
    $([]);
    $e(f);
    Ge(true);
  }, []);
  const onJumpToMtrPolicyNodes = useCallback(
    (f) => {
      X(f);
      ae("route");
      it("monitor-nodes");
    },
    [it],
  );
  const onJumpToStreamingMatrix = useCallback(() => {
    ae("streaming");
    it("monitor-nodes");
  }, [it]);
  // 节点或在线状态没读到时不写几台在线，不然会写成「0 台在线节点」；有一类方案没读到时也不写一共几项
  const T =
    H.nodes.length > 0 || ht.length > 0
      ? [
          H.nodesError || H.nodeStatusError || (D && H.nodes.length === 0) ? "" : `${Tt} 台在线节点`,
          (D && H.targets.length === 0) ||
          (mtrErrors.plans && Ae.length === 0) ||
          (streamingError && streamingNodes.length === 0)
            ? ""
            : `${ht.filter((f) => f.enabled).length} / ${ht.length} 项监控启用中`,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  return (
    <div className="admin-entry-stack min-w-0 max-w-full" data-admin-page-view="monitor" data-active-tab={k}>
      <PageHeader
        title="网络监控"
        badge={T ? <span className="mon-meta-text tabular-nums">{T}</span> : undefined}
        actions={
          <div className="inline-flex items-center gap-2">
            <button
              ref={Ee}
              type="button"
              className="ds-button"
              data-monitor-presets-trigger="true"
              aria-expanded={j}
              onClick={() => ye((f) => !f)}
            >
              快捷模板
            </button>
            <Button variant="primary" icon="add" onClick={() => At()}>
              新建监控
            </Button>
          </div>
        }
      >
        <SubTabs variant="line" transition value={k} onChange={it} ariaLabel="网络监控视图切换" items={vt} />
      </PageHeader>
      <TabPanel tabKey={k} className="admin-entry-stack min-w-0">
        {k === "monitor-targets" ? (
          <TargetsTab
            loading={loading}
            error={D}
            mtrError={mtrErrors.plans}
            streamingError={streamingError}
            targets={H.targets}
            regions={H.regions}
            nodes={H.nodes}
            groups={H.groups}
            nodeStatus={H.nodeStatus}
            mtrPolicies={Ae}
            mtrPresets={ze}
            mtrLoading={mtrLoading}
            streamingNodes={streamingNodes}
            streamingGroups={streamingGroups}
            streamingPluginEnabled={streamingPluginEnabled}
            intervalSec={q}
            externalMethodFilter={externalMethodFilter}
            onExternalMethodFilterConsumed={() => F(null)}
            persistedState={xe.current}
            onPersistState={onPersistState}
            onReloadAll={onReloadAll}
            onOpenCreate={(f) => At(f)}
            onOpenCreateWithPreset={(f, L) => At(L, [], f)}
            onOpenEditScheme={onOpenEditScheme}
            onOpenEditTarget={onOpenEditTarget}
            onJumpToMtrPolicyNodes={onJumpToMtrPolicyNodes}
            onJumpToStreamingMatrix={onJumpToStreamingMatrix}
            onConfirm={confirm}
          />
        ) : null}
        {k === "monitor-nodes" ? (
          <NodeView
            active={k === "monitor-nodes"}
            subView={P}
            onSubViewChange={ae}
            externalPolicyId={externalPolicyId}
            loading={loading}
            error={D}
            mtrError={mtrErrors.nodes}
            streamingError={streamingError}
            nodesError={H.nodesError}
            nodeStatusError={H.nodeStatusError}
            nodes={H.nodes}
            targets={H.targets}
            regions={H.regions}
            groups={H.groups}
            nodeStatus={H.nodeStatus}
            streamingNodes={streamingNodes}
            streamingPluginEnabled={streamingPluginEnabled}
            mtrNodeOverviewItems={fe}
            mtrRefreshTrigger={mtrRefreshTrigger}
            batchModeTrigger={batchModeTrigger}
            onBatchTriggerConsumed={onBatchTriggerConsumed}
            nodesPersistedState={Le.current}
            onPersistNodesState={onPersistNodesState}
            streamingPersistedState={_e.current}
            onPersistStreamingState={onPersistStreamingState}
            routePersistedState={z.current}
            onPersistRouteState={onPersistRouteState}
            onReloadAll={onReloadAll}
            onRegionsChange={onRegionsChange}
            onAssignMonitorForNode={(f, L) => At(L, [f])}
            onConfirm={confirm}
          />
        ) : null}
        {k === "monitor-settings" ? (
          <SettingsTab
            active={k === "monitor-settings"}
            regions={H.regions}
            targets={H.targets}
            onRegionsChange={onRegionsChange}
            onReloadRegions={onReloadRegions}
            onReloadAll={onReloadAll}
            onConfirm={confirm}
          />
        ) : null}
        {k === "monitor-observability" ? (
          <ObservabilityTab active={k === "monitor-observability"} />
        ) : null}
      </TabPanel>
      <SchemeEditorDrawer
        open={qe}
        initialMethod={initialMethod}
        editingScheme={editingScheme}
        editingTarget={editingTarget}
        cloneFromScheme={cloneFromScheme}
        initialPreset={initialPreset}
        preselectedSids={preselectedSids}
        streamingPluginEnabled={streamingPluginEnabled}
        regions={H.regions}
        nodes={H.nodes}
        nodesError={H.nodesError || D}
        groups={H.groups}
        nodeStatus={H.nodeStatus}
        mtrPresets={ze}
        mtrNodes={fe}
        streamingNodes={streamingNodes}
        streamingGroups={streamingGroups}
        streamingError={streamingError}
        reusablePacks={reusablePacks}
        defaultIntervalSec={q}
        onConfirm={confirm}
        onJumpToBatchNodes={() => {
          Ge(false);
          ae("coverage");
          A((f) => f + 1);
          it("monitor-nodes");
        }}
        onReloadNodes={onReloadAll}
        onSaved={async () => {
          await onReloadAll();
        }}
        onClose={() => Ge(false)}
      />
      {j
        ? createPortal(
            <div
              ref={Re}
              role="menu"
              aria-label="网络监控快捷模板"
              className="ds-popover mon-catalog-popover mon-presets-popover"
              data-monitor-presets-popover="true"
            >
              <div className="mon-catalog-list">
                {xt.map((f) => (
                  <button
                    type="button"
                    role="menuitem"
                    className="mon-catalog-item"
                    data-quick-preset-item={f.id}
                    onClick={() => {
                      const L = xe.current?.methodFilter;
                      At(
                        L === "mtr"
                          ? "mtr"
                          : L === "ping"
                            ? "ping"
                            : L === "tcping"
                              ? "tcping"
                              : k === "monitor-nodes" && P === "route"
                                ? "mtr"
                                : "tcping",
                        [],
                        f,
                      );
                    }}
                    key={f.id}
                  >
                    <span className="mon-catalog-item-main">
                      <span className="mon-catalog-item-title">{f.name}</span>
                      <span className="mon-catalog-item-host">{f.description}</span>
                    </span>
                    <span className="mon-catalog-item-meta tabular-nums">{`${f.targets.length} 项`}</span>
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
      {dialog}
    </div>
  );
}
export function prefetch(a, d) {
  const i = splitHashPath(a.hash, a.search);
  if (
    i.intent?.listMethodFilter === "mtr" ||
    i.intent?.nodesSubView === "streaming" ||
    i.intent?.nodesSubView === "route"
  ) {
    return null;
  }
  return loadMonitorBundle().catch(() => null);
}
export { MonitorPage as default };
