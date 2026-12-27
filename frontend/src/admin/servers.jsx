import {
  useMemo,
  useCallback,
  useRef,
  useState,
  useEffect,
  Suspense,
  lazy,
  createElement,
} from "react";
import { createPortal } from "react-dom";
import {
  readResourceCache,
  writeResourceCache,
  getResourceCacheVersion,
  invalidatePageData,
  invalidateResources,
  navigate,
  useAdminLocation,
  useEmerge,
  runTabTransition,
  addLeaveGuard,
  readInitialPageData,
  pendingPageData,
  matchAdminRoute,
} from "./admin-router";
import {
  HttpError as H_1,
  fetchJSON as a_2,
  describeRequestError as d_2,
  resolveRequestError as c_1,
} from "../app/http";
import {
  Select,
  apiPost,
  apiPut,
  withCacheBust,
  apiRequest,
  isApiSuccess,
  apiMessage,
  unwrapApi,
  apiDelete,
  formatDateTime,
  pad2,
  formatRelativeTime,
  useConfirm,
  Card,
  Badge,
  SegmentedControl,
  FormField,
  Input,
  NumberInput,
  Button,
  Switch,
  Banner,
  runWithToast,
  ChoiceGroup,
  useAnchoredPanel,
  Drawer,
  ConfirmDialog,
  Textarea,
  IconButton,
  PageHeader,
  SubTabs,
  TabPanel,
  Checkbox,
  createEnrollment,
  useQuery,
  TruncatedText,
  ListToolbar,
  DataTable,
  Pagination,
  savePageSize,
  readPageSize,
  useDebouncedRun,
  EmptyState,
} from "./admin-core";
import { parsePremiumInput as p_3 } from "../app/purchase-premium";
import { REGION_ORDER as A_2, countryName as c_2 } from "../app/country-names";
import { toast as n_2, Dialog as D_2 } from "../app/ui-core";
import { Icon as I_2 } from "../app/Icon";
import {
  StateLines as CA_3,
  StateView as S_3,
  ErrorState as R_2,
} from "../app/State";
import { useAdminBootstrap, emitPageTitle } from "./admin";
import {
  windowsInstallCommand,
  linuxInstallCommand,
  installScriptFrom,
  windowsUninstallCommand,
  linuxUninstallCommand,
  EnrollWorkbench,
} from "./EnrollWorkbench";
import { CountryFlag } from "./CountryFlag";
import { TrafficNote as T_3 } from "../app/shared-utils";
import {
  expiryState as e_3,
  expiryLabel as a_4,
  formatBytesCompact as t_3,
  formatGrowthPercent as p_4,
} from "../app/format";
import { DateInput, TimeInput } from "./AdminDateTimeInput";
import { nodeNumbers as n_3, trafficUsage as h_5 } from "../app/node-numbers";
import { BusinessTime as B_1 } from "../app/business-time";
import { copyText as c_4 } from "../app/clipboard";
import { saveBlob } from "../app/save-blob";
import { useReauthDialog } from "./AdminReauthDialog";
import { createStatsSocket as c_5 } from "../app/stats-socket";
import {
  DATA_CHANGED_EVENT as D_3,
  REGION_REFRESHED_EVENT as R_3,
} from "../app/page-refresh";
import {
  useDragCleanup,
  startRowDrag,
  edgeAutoScroll,
} from "./touch-drag-sort";
import { getMtrNodes } from "./mtr-api";
import { RULE_NEEDS, inRuleScope, ruleCoverage } from "./rule-scope";
import "../app/runtime";
import "../app/traffic-libs";
import "../app/shared-libs";
function RegionPicker({
  id,
  mode = "select",
  value,
  onChange,
  manual = false,
  onManualChange,
  onAutoSelect,
  autoPending = false,
  allowEmpty = false,
  emptyLabel = "全部地区",
  codes,
  size = "md",
  placeholder = "选择国家/地区",
  searchPlaceholder = "搜索国家或代码",
  disabled = false,
  ariaLabel,
  className = "",
}) {
  const j = String(value ?? "")
    .trim()
    .toUpperCase();
  const Z = useMemo(() => {
    const J = codes
      ? Array.from(
          new Set(
            codes
              .map((F) =>
                String(F ?? "")
                  .trim()
                  .toUpperCase(),
              )
              .filter((F) => !!F && F !== "--" && F !== "UNKNOWN"),
          ),
        )
      : A_2;
    const $ = [];
    if (mode === "select" && allowEmpty) {
      $.push({
        value: "",
        label: emptyLabel,
        icon: "world",
      });
    }
    for (const F of J) {
      $.push({
        value: F,
        label: c_2(F),
        flagCode: F,
        codeBadge: F,
      });
    }
    return $;
  }, [codes, mode, allowEmpty, emptyLabel]);
  const filterOption = useCallback((J, $) => {
    if (J.value) {
      if ($ === "uk" && J.value === "GB") {
        return true;
      }
      return (
        J.value.toLowerCase().includes($) || J.label.toLowerCase().includes($)
      );
    }
    return J.label.toLowerCase().includes($);
  }, []);
  const A = useCallback(
    (J) => {
      if (mode === "auto-manual") {
        onManualChange?.(true);
      }
      onChange(J);
    },
    [mode, onManualChange, onChange],
  );
  return (
    <Select
      id={id}
      value={mode === "auto-manual" ? (manual ? j : "__auto__") : j}
      onChange={A}
      options={Z}
      placeholder={placeholder}
      disabled={disabled}
      size={size}
      searchable
      searchPlaceholder={searchPlaceholder}
      emptyText="未找到匹配国家"
      ariaLabel={ariaLabel || "选择国家/地区"}
      className={`admin-country-trigger${className ? ` ${className}` : ""}`}
      popoverClassName="admin-country-popover"
      listClassName="admin-country-list"
      optionClassName="admin-country-option"
      optionDataAttr="country-code"
      renderOptionLeading={(J) => {
        if (J.flagCode) {
          return <CountryFlag code={J.flagCode} size="xs" />;
        }
        return null;
      }}
      filterOption={filterOption}
      align={mode === "auto-manual" ? "right" : "left"}
      matchWidth={mode === "select"}
      renderTrigger={
        mode === "auto-manual"
          ? ({ open, listboxId, triggerRef, toggle, close, onKeyDown }) => (
              <div
                className={`admin-country-auto-manual${className ? ` ${className}` : ""}`}
                data-disabled={disabled ? "true" : undefined}
              >
                <div className="admin-country-current">
                  <CountryFlag code={j} size="sm" />
                  <span className="admin-country-current-name">
                    {j ? c_2(j) : "未识别"}
                  </span>
                  {j ? (
                    <span className="admin-country-current-code">{j}</span>
                  ) : null}
                </div>
                <div
                  className="ds-segmented"
                  data-size="sm"
                  role="group"
                  aria-label={ariaLabel || "节点国家识别方式"}
                >
                  <button
                    type="button"
                    aria-pressed={!manual}
                    disabled={disabled || autoPending}
                    onClick={() => {
                      close(false);
                      onManualChange?.(false);
                      onAutoSelect?.();
                    }}
                  >
                    {autoPending ? "识别中" : "自动"}
                  </button>
                  <button
                    ref={triggerRef}
                    id={id}
                    type="button"
                    aria-pressed={manual}
                    aria-haspopup="listbox"
                    aria-expanded={open}
                    aria-controls={open ? listboxId : undefined}
                    disabled={disabled}
                    onClick={toggle}
                    onKeyDown={onKeyDown}
                  >
                    手动
                  </button>
                </div>
              </div>
            )
          : undefined
      }
    />
  );
}
const enc = (t) => encodeURIComponent(t);
async function fetchJson(t, a = {}) {
  const n = await a_2(t, {
    cache: "no-store",
    signal: a.signal,
  });
  return unwrapApi(n, "GET", a.fallbackError || "请求失败");
}
const ADD_CONTEXT_CACHE_KEY = "servers:add-context";
const ADD_CONTEXT_TTL_MS = 15000;
let loadSeq = 0;
let invalidatedSeq = 0;
function readAddContextEntry() {
  const t = readResourceCache(ADD_CONTEXT_CACHE_KEY);
  if (!t || Date.now() - t.at > ADD_CONTEXT_TTL_MS) {
    return null;
  }
  return t;
}
function readAddContext() {
  return readAddContextEntry()?.data ?? null;
}
function writeAddContext(t) {
  writeResourceCache(ADD_CONTEXT_CACHE_KEY, t);
}
const isAutodiscoveryOn = (t) => !!t.installContext?.setting?.autodiscovery;
function cacheAddContext(t) {
  if (!(!t || !Array.isArray(t.groups) || !t.installContext)) {
    writeAddContext({
      trafficTimeZone: t.trafficTimeZone || "",
      groups: t.groups,
      merchants: Array.isArray(t.merchants) ? t.merchants : [],
      pageDefaultReportServer: t.pageDefaultReportServer || "",
      installScriptUrl: t.installScriptUrl || "",
      defaultReportInterval: t.defaultReportInterval,
      defaultAutoUpgrade: t.defaultAutoUpgrade,
      installContext: t.installContext,
    });
  }
}
function invalidateServerData() {
  invalidatedSeq = ++loadSeq;
  invalidatePageData("/admin/servers/add");
  invalidateResources(ADD_CONTEXT_CACHE_KEY);
}
const fetchServersOverview = async (t) => {
  const a = ++loadSeq;
  const n = getResourceCacheVersion();
  const s = await fetchJson(withCacheBust("/api/admin/v1/servers/overview"), {
    signal: t,
    fallbackError: "读取服务器列表失败",
  });
  if (getResourceCacheVersion() === n && a > invalidatedSeq) {
    invalidatedSeq = a;
    cacheAddContext(s);
  }
  return s;
};
const fetchAddContext = async (t) => {
  const a = ++loadSeq;
  const n = getResourceCacheVersion();
  const s = await fetchJson(
    withCacheBust("/api/admin/v1/servers/add-context"),
    {
      signal: t,
      fallbackError: "读取新增配置失败",
    },
  );
  if (
    isAutodiscoveryOn(s) &&
    getResourceCacheVersion() === n &&
    a > invalidatedSeq
  ) {
    invalidatedSeq = a;
    writeAddContext(s);
  }
  return s;
};
const fetchServerDetail = (sid, a) =>
  fetchJson(withCacheBust(`/api/admin/v1/servers/${enc(sid)}/detail`), {
    signal: a,
    fallbackError: "读取服务器信息失败",
  });
async function fetchOnlineStatus(t) {
  return (
    (await fetchJson(withCacheBust("/api/allnode_status?view=minimal"), {
      signal: t,
      fallbackError: "读取节点在线状态失败",
    })) ?? {}
  );
}
async function fetchResourceStatus(t) {
  const a = await apiRequest(
    withCacheBust("/api/allnode_status?view=resource"),
    {
      signal: t,
      raw: true,
    },
  );
  if (a && typeof a === "object" && ("success" in a || "status" in a)) {
    return unwrapApi(a, "GET", "读取节点资源状态失败") ?? {};
  }
  return a ?? {};
}
function latestReleaseVersion(t) {
  if (typeof t === "string") {
    return t.trim();
  }
  const a = t?.latestRelease;
  const n = Array.isArray(t?.releases) ? t.releases[0] : undefined;
  return String(
    t?.latestVersion ||
      t?.version ||
      t?.tag ||
      a?.version ||
      a?.tag ||
      n?.version ||
      n?.tag ||
      "",
  ).trim();
}
async function fetchLatestAgentVersionQuiet(signal) {
  const a = await apiRequest(withCacheBust("/admin/settings/agent-releases"), {
    signal,
    raw: true,
  });
  if (isApiSuccess(a)) {
    return latestReleaseVersion(a.data);
  }
  return "";
}
async function fetchLatestAgentVersion(t) {
  const a = await fetchJson(withCacheBust("/admin/settings/agent-releases"), {
    signal: t,
    fallbackError: "获取最新 Agent 版本失败",
  });
  const n = latestReleaseVersion(a);
  if (!n) {
    throw new H_1("未返回最新 Agent 版本号", 200, a, "GET");
  }
  return n;
}
const saveServerOrder = (t) =>
  apiPost(
    "/admin/servers/ord",
    {
      servers: t,
    },
    {
      fallbackError: "更新排序失败",
    },
  );
const updateServerGroups = (t, a) =>
  apiPost(
    `/admin/servers/${enc(t)}/update-group`,
    {
      group_ids: a.length > 0 ? a : ["default"],
    },
    {
      fallbackError: "更新分组失败",
    },
  );
async function bulkEditServers(t, a) {
  const n = await apiRequest("/api/admin/v1/servers/actions/bulk-edit", {
    method: "POST",
    body: {
      sids: t,
      patch: a,
    },
    raw: true,
  });
  const s = unwrapApi(n, "POST", "批量编辑失败") ?? {};
  const results = Array.isArray(s.results)
    ? s.results.map((h) => ({
        sid: String(h.sid || ""),
        success: h.success === true,
        message: h.message,
        errorCode: h.errorCode,
      }))
    : Array.isArray(s.failed)
      ? s.failed.map((h) => ({
          sid: String(h.sid || ""),
          success: false,
          message: h.message,
        }))
      : [];
  const total = typeof s.total === "number" ? s.total : t.length;
  const failedCount =
    typeof s.failedCount === "number"
      ? s.failedCount
      : Array.isArray(s.results)
        ? results.filter((h) => !h.success).length
        : Array.isArray(s.failed)
          ? s.failed.length
          : 0;
  const successCount =
    typeof s.successCount === "number"
      ? s.successCount
      : typeof s.updated === "number"
        ? s.updated
        : Array.isArray(s.results)
          ? results.filter((h) => h.success).length
          : Math.max(0, total - failedCount);
  return {
    total,
    successCount,
    failedCount,
    results,
    message: apiMessage(n, ""),
    offlineSwitch: Number(s.reportSwitch?.offline) || 0,
  };
}
async function bulkUpdateNotifySettings(t, a) {
  const n = await apiRequest(
    "/api/admin/v1/notification/nodes/settings/batch",
    {
      method: "POST",
      body: {
        targets: {
          sids: t,
        },
        patch: a,
      },
      raw: true,
    },
  );
  const s = unwrapApi(n, "POST", "批量更新通知静默失败") ?? {};
  return {
    total: typeof s.total === "number" ? s.total : t.length,
    sids: Array.isArray(s.sids) ? s.sids : t,
    message: apiMessage(n, "静默已应用"),
  };
}
async function fetchExchangeRate(t, signal) {
  const n = String(t || "")
    .trim()
    .toUpperCase();
  const s = await apiRequest(
    withCacheBust(`/api/exchange/cny?base=${enc(n)}`),
    {
      signal,
      raw: true,
    },
  );
  const o =
    s && typeof s === "object" && ("success" in s || "status" in s)
      ? unwrapApi(s, "GET", "获取汇率失败")
      : s;
  const f = Number(o?.rate);
  if (!Number.isFinite(f) || f <= 0) {
    throw new H_1("暂无可用汇率", 200, s, "GET");
  }
  return {
    rate: f,
    source: typeof o?.source === "string" ? o.source : undefined,
    ts: typeof o?.ts === "number" ? o.ts : undefined,
  };
}
const setServerStatus = (t, a) =>
  apiPost(
    `/admin/servers/${enc(t.sid)}/edit`,
    {
      status: a,
    },
    {
      fallbackError: "更新节点状态失败",
    },
  );
const fetchServerStats = async (sid) =>
  (await apiPost(
    `/admin/servers/${enc(sid)}/stats`,
    {},
    {
      fallbackError: "统计节点相关数据失败",
    },
  )) ?? {};
const deleteServer = (sid, retainBillingHistory) =>
  apiPost(
    `/admin/servers/${enc(sid)}/del`,
    {
      retainBillingHistory,
    },
    {
      fallbackError: "删除节点失败",
    },
  );
const scanOrphans = async (t = false) =>
  (await apiPost(
    "/admin/servers/orphan-stats",
    {
      includeBilling: t,
    },
    {
      fallbackError: "扫描遗留数据失败",
    },
  )) ?? {
    total: 0,
  };
const cleanupOrphans = async (t = false) =>
  (await apiPost(
    "/admin/servers/cleanup-orphans",
    {
      includeBilling: t,
    },
    {
      fallbackError: "清理遗留数据失败",
    },
  )) ?? {
    total: 0,
  };
const fetchTagCatalog = async (signal) => {
  const a = await fetchJson(withCacheBust("/api/servers/tags/catalog"), {
    signal,
    fallbackError: "获取标签库失败",
  });
  if (Array.isArray(a)) {
    return a;
  }
  return [];
};
const addTag = (sid, a) =>
  apiPost(`/api/servers/${enc(sid)}/tags`, a, {
    fallbackError: "添加标签失败",
  });
const removeTag = (sid, a) =>
  apiDelete(`/api/servers/${enc(sid)}/tags/${enc(a)}`, {
    fallbackError: "删除标签失败",
  });
function errorLog(t) {
  if (t instanceof H_1 && t.payload && typeof t.payload === "object") {
    const a = t.payload.log;
    if (typeof a === "string" && a.trim()) {
      return a;
    }
  }
  return "";
}
function isResultUnknown(t) {
  if (t instanceof H_1 && t.payload && typeof t.payload === "object") {
    return t.payload.resultUnknown === true;
  }
  return false;
}
function dedupeFailPrefix(t, a) {
  const n = a.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!n) {
    return t.trim();
  }
  const s = new RegExp(`^(${n}\\s*失败[：:]\\s*){2,}`);
  return t.trim().replace(s, "$1");
}
// 安装、卸载、升级在面板后台执行：时间长时先返回编号，这里接着问到有结果为止
async function remoteAction(sid, action, body) {
  let res = await apiRequest(`/admin/servers/${enc(sid)}/${action}`, {
    method: "POST",
    body,
    raw: true,
  });
  let failed = 0;
  while (res?.pending && res.jobId) {
    try {
      res = await apiRequest(
        withCacheBust(`/admin/servers/${enc(sid)}/remote-jobs/${enc(res.jobId)}`),
        { raw: true },
      );
      failed = 0;
    } catch (error) {
      if (error?.status === 404 || ++failed >= 5) {
        error.kind = "unknown"; // 操作已经在执行，只是问不到结果
        throw error;
      }
      await new Promise((done) => setTimeout(done, 3000));
    }
  }
  return res;
}
async function upgradeAgent(t) {
  const a = await remoteAction(t, "probe-upgrade", {});
  const ok = isApiSuccess(a);
  const s = a && typeof a === "object" ? a : {};
  return {
    ok,
    method: typeof a?.method === "string" ? a.method : undefined,
    reasonCode: typeof a?.reasonCode === "string" ? a.reasonCode : undefined,
    message: apiMessage(a, ok ? "已发起升级" : "升级 Agent 失败"),
    log: typeof s.log === "string" ? s.log : undefined,
    resultUnknown: s.resultUnknown === true,
    details: a?.details || undefined,
  };
}
async function installAgentViaSsh(sid, a = {}) {
  const n = await remoteAction(sid, "probe-install-ssh", a);
  unwrapApi(n, "POST", "SSH 安装 Agent 失败");
  const s =
    n &&
    typeof n === "object" &&
    "mode" in n &&
    n.mode &&
    typeof n.mode === "object"
      ? n.mode
      : null;
  const o =
    s?.desiredMode === "active" || s?.desiredMode === "passive"
      ? s.desiredMode
      : undefined;
  const effectiveMode =
    s?.effectiveMode === "active" || s?.effectiveMode === "passive"
      ? s.effectiveMode
      : null;
  return {
    message: apiMessage(n, "Agent 安装脚本已执行"),
    log: typeof n?.log === "string" ? n.log : undefined,
    mode: s
      ? {
          desiredMode: o,
          effectiveMode,
        }
      : undefined,
  };
}
async function uninstallAgent(sid) {
  const a = await remoteAction(sid, "remove", {});
  unwrapApi(a, "POST", "卸载 Agent 失败");
  return {
    message: apiMessage(a, "已卸载 Agent"),
    log: typeof a?.log === "string" ? a.log : undefined,
    resultUnknown: !!(a && typeof a === "object" && a.resultUnknown === true),
  };
}
async function revealSecret(sid, field) {
  const n = await apiPost(
    `/admin/servers/${enc(sid)}/reveal-secret`,
    {
      field,
    },
    {
      fallbackError:
        field === "passphrase" ? "读取私钥口令失败" : "读取已保存密码失败",
    },
  );
  return String(n?.[field] || "");
}
async function modeSwitchPreflight(sid, a) {
  try {
    const n = await apiRequest(
      `/api/admin/servers/${enc(sid)}/mode-switch/preflight`,
      {
        method: "POST",
        body: a,
        raw: true,
      },
    );
    const s = isApiSuccess(n);
    const o = n?.data && typeof n.data === "object" ? n.data : {};
    return {
      ok: s && o.ok !== false,
      message: apiMessage(n, s ? "预检通过" : "模式切换预检未通过"),
      checks: Array.isArray(o.checks) ? o.checks : [],
      errors: Array.isArray(o.errors) ? o.errors : [],
    };
  } catch (error) {
    if (
      error instanceof H_1 &&
      error.status === 409 &&
      error.payload &&
      typeof error.payload === "object"
    ) {
      const s = error.payload;
      const o = s.data && typeof s.data === "object" ? s.data : {};
      return {
        ok: false,
        message: apiMessage(s, "模式切换预检未通过"),
        checks: Array.isArray(o.checks) ? o.checks : [],
        errors: Array.isArray(o.errors) ? o.errors : [],
      };
    }
    throw error;
  }
}
const detectCapabilities = async (sid) =>
  (await apiPost(
    `/admin/servers/${enc(sid)}/capabilities`,
    {},
    {
      fallbackError: "Agent 检测失败",
    },
  )) ?? {};
async function rotateApiKey(sid) {
  const a = await apiPost(
    `/admin/servers/${enc(sid)}/rotate-api-key`,
    {},
    {
      fallbackError: "轮换通信密钥失败",
    },
  );
  const n = String(a?.apiKey || "").trim();
  if (!n) {
    throw new H_1("未返回新密钥", 200, a, "POST");
  }
  return n;
}
const fetchAgentConfig = async (sid) =>
  (await fetchJson(
    withCacheBust(`/api/admin/servers/${enc(sid)}/agent-config`),
    {
      fallbackError: "读取 Agent 配置失败",
    },
  )) ?? {};
const saveAgentConfig = (t, a) =>
  apiPost(`/api/admin/servers/${enc(t)}/agent-config`, a, {
    fallbackError: "保存 Agent 配置失败",
  });
async function fetchActiveProbes(t) {
  const a = await fetchJson(
    withCacheBust("/api/admin/servers/active-probes/status"),
    {
      signal: t,
      fallbackError: "读取主动模式节点失败",
    },
  );
  return {
    servers: Array.isArray(a?.servers) ? a.servers : [],
    generatedAt: Number(a?.generatedAt || Date.now()),
  };
}
async function fetchProbeStrategy(t) {
  const a =
    (await fetchJson(
      withCacheBust("/api/admin/servers/active-probes/strategy"),
      {
        signal: t,
        fallbackError: "读取全局策略失败",
      },
    )) ?? {};
  return {
    reportServer: String(a.reportServer || ""),
    reportInterval: Math.max(1, Number(a.reportInterval) || 2),
    autoUpgradeEnabled: a.autoUpgradeEnabled === true,
    enrollReportServer: String(a.enrollReportServer || ""),
  };
}
async function saveProbeStrategy(t) {
  try {
    return await apiPost("/api/admin/servers/active-probes/strategy", t, {
      fallbackError: "保存全局策略失败",
    });
  } finally {
    invalidateServerData();
  }
}
const fetchAgentExec = (sid) =>
  fetchJson(withCacheBust(`/admin/servers/${enc(sid)}/agent-exec`), {
    fallbackError: "读取脚本开关状态失败",
  });
async function setAgentExec(sid, a) {
  const n = await apiRequest(`/admin/servers/${enc(sid)}/agent-exec/${a}`, {
    method: "POST",
    body: {},
    raw: true,
  });
  return {
    data: unwrapApi(n, "POST", "更新脚本执行权限失败"),
    message: apiMessage(n, "已更新"),
  };
}
async function addServer(t) {
  const a = await apiRequest("/admin/servers/add", {
    method: "POST",
    body: t,
    raw: true,
  });
  const n = unwrapApi(a, "POST", "添加服务器失败");
  const s = typeof n === "object" && n !== null ? n : null;
  const o = s ? String(s.serverId || s.sid || s.id || "").trim() : "";
  const partial =
    s?.partial && typeof s.partial === "object"
      ? {
          code: typeof s.partial.code === "string" ? s.partial.code : undefined,
          message:
            typeof s.partial.message === "string"
              ? s.partial.message
              : undefined,
        }
      : null;
  return {
    sid: o,
    message: apiMessage(a, "已添加服务器"),
    partial,
  };
}
async function editServer(t, a) {
  const n = await apiRequest(`/admin/servers/${enc(t)}/edit`, {
    method: "POST",
    body: a,
    raw: true,
  });
  if (!isApiSuccess(n) && n?.confirmation?.type === "passiveApiConnection") {
    return {
      ok: false,
      message: apiMessage(n, "无法连接新 Agent API 地址"),
      warnings: [],
      confirmation: n.confirmation,
    };
  }
  unwrapApi(n, "POST", "保存服务器配置失败");
  const warnings = [
    n.connectionWarning,
    n.locationWarning,
    n.syncWarning,
  ].filter((c) => typeof c === "string" && c.trim().length > 0);
  const pendingNotice =
    typeof n.pendingNotice === "string" && n.pendingNotice.trim().length > 0
      ? n.pendingNotice.trim()
      : undefined;
  const nextReportServer =
    typeof n?.reportServerWaitingForNode?.nextReportServer === "string"
      ? n.reportServerWaitingForNode.nextReportServer.trim()
      : "";
  return {
    ok: true,
    message: pendingNotice || apiMessage(n, "已保存"),
    warnings,
    pendingNotice,
    reportServerWaitingForNode: nextReportServer
      ? {
          nextReportServer,
        }
      : null,
  };
}
const reportServerPreflight = async (sid, nextReportServer) =>
  (await apiPost(
    `/api/admin/servers/${enc(sid)}/report-server-rollout/preflight`,
    {
      reportServer: nextReportServer,
    },
    {
      fallbackError: "上报地址切换预检失败",
    },
  )) ?? {};
const cancelReportSwitch = (sid) =>
  apiPost(
    `/api/admin/servers/${enc(sid)}/report-server-rollout/cancel`,
    {},
    {
      fallbackError: "取消切换失败",
    },
  );
const reportServerCommit = async (sid, nextReportServer) =>
  (await apiPost(
    `/api/admin/servers/${enc(sid)}/report-server-rollout/commit`,
    {
      reportServer: nextReportServer,
    },
    {
      fallbackError: "创建上报地址切换任务失败",
    },
  )) ?? {};
async function testSsh(t) {
  const a = await apiRequest("/admin/test-ssh", {
    method: "POST",
    body: t,
    raw: true,
  });
  unwrapApi(a, "POST", "SSH 连接测试失败");
  return apiMessage(a, "连接成功");
}
async function fetchSshKeySources(t = "", a = "") {
  const urlSearchParams = new URLSearchParams();
  if (t) {
    urlSearchParams.set("excludeSid", t);
  }
  if (a.trim()) {
    urlSearchParams.set("q", a.trim());
  }
  const s = urlSearchParams.toString();
  const o = await fetchJson(
    `/api/admin/v1/servers/ssh-key-sources${s ? `?${s}` : ""}`,
    {
      fallbackError: "读取私钥来源列表失败",
    },
  );
  if (Array.isArray(o?.items)) {
    return o.items;
  }
  return [];
}
const clearSshCredentials = (sid) =>
  apiDelete(`/api/admin/v1/servers/${enc(sid)}/ssh-credentials`, {
    fallbackError: "清除已保存认证失败",
  });
// 服务器重装过、SSH 指纹变了：忘掉旧指纹，下次连接时记录新的
const trustNewHostKey = (sid) =>
  apiDelete(`/api/admin/v1/servers/${enc(sid)}/ssh-host-key`, {
    fallbackError: "清除旧指纹失败",
  });
const hasErrorCode = (t, code) =>
  !!t && typeof t === "object" && (t.errorCode === code || t.payload?.errorCode === code);
async function exportSshCredentials(sid) {
  return (
    (
      await apiPost(
        `/api/admin/v1/servers/${enc(sid)}/ssh-credentials/actions/export`,
        {},
        {
          fallbackError: "导出服务器认证失败",
        },
      )
    )?.auth || {}
  );
}
async function lookupLocation(host) {
  const a = await apiPost(
    "/api/admin/servers/location-lookup",
    {
      host,
    },
    {
      fallbackError: "识别地区失败",
    },
  );
  const n = String(a?.location?.code || "")
    .trim()
    .toUpperCase();
  if (!n) {
    throw new H_1("未识别出国家或地区", 200, a, "POST");
  }
  return {
    code: n,
    name_zh: String(a?.location?.name_zh || n),
  };
}
async function fetchNetworkInterfaces(sid) {
  const a = await fetchJson(
    withCacheBust(`/api/admin/v1/servers/${enc(sid)}/network-interfaces`),
    {
      fallbackError: "读取网卡列表失败",
    },
  );
  return {
    devices: Array.isArray(a?.devices) ? a.devices : [],
    recommended: Array.isArray(a?.recommended) ? a.recommended : [],
    deviceSelection: a?.deviceSelection,
  };
}
async function fetchNotifyRules() {
  const t = await fetchJson(
    withCacheBust("/api/admin/v1/notification/alert-rules?limit=200&offset=0"),
    {
      fallbackError: "读取通知规则失败",
    },
  );
  if (Array.isArray(t)) {
    return t;
  }
  return [];
}
const fetchBillingSummary = async (sid) =>
  (await fetchJson(
    withCacheBust(`/api/admin/servers/${enc(sid)}/billing-summary`),
    {
      fallbackError: "读取账单摘要失败",
    },
  )) ?? {
    billing: null,
    summary: null,
  };
async function addBillingAdjustment(sid, a) {
  const n = await apiPost(
    `/api/admin/servers/${enc(sid)}/billing-adjustments`,
    a,
    {
      fallbackError: "添加账单调整失败",
    },
  );
  if (n && typeof n === "object") {
    return {
      id: n.id ?? null,
      period_start:
        typeof n.period_start === "number" ? n.period_start : undefined,
      period_end: typeof n.period_end === "number" ? n.period_end : undefined,
    };
  }
  return {};
}
async function fetchBillingHistory(sid, a, n) {
  const s = new URLSearchParams({
    period_start: String(Math.max(0, Math.trunc(Number(a) || 0))),
    period_end: String(Math.max(0, Math.trunc(Number(n) || 0))),
  });
  const o = await fetchJson(
    withCacheBust(
      `/api/admin/servers/${enc(sid)}/billing-adjustments?${s.toString()}`,
    ),
    {
      fallbackError: "读取指定账期调整失败",
    },
  );
  return {
    ...(o && typeof o === "object" ? o : {}),
    items: Array.isArray(o?.items) ? o.items : [],
  };
}
const fetchTrafficPreview = async (sid, a = {}) =>
  (await apiPost(`/admin/servers/${enc(sid)}/traffic-preview`, a, {
    fallbackError: "获取流量统计失败",
  })) ?? {};
const clearCalibration = (sid) =>
  apiPost(
    `/admin/servers/${enc(sid)}/clear-calibration`,
    {},
    {
      fallbackError: "清除校准失败",
    },
  );
const resetTrafficPeriod = (sid) =>
  apiPost(
    `/admin/servers/${enc(sid)}/reset-traffic-period`,
    {},
    {
      fallbackError: "重置当期流量基线失败",
    },
  );
async function fetchNotifySilence(sid) {
  return (
    (
      await fetchJson(
        withCacheBust(
          `/api/admin/v1/notification/nodes/settings?sids=${enc(sid)}`,
        ),
        {
          fallbackError: "读取通知静默状态失败",
        },
      )
    )?.nodes?.[sid] ?? null
  );
}
async function updateNotifySilence(t, a) {
  return (
    (
      await apiPut(`/api/admin/v1/notification/nodes/${enc(t)}/settings`, a, {
        fallbackError: "更新通知静默失败",
      })
    )?.config ?? null
  );
}
const movesModule = {
  exports: {},
};
((t, a) => {
  const n = a();
  if (typeof movesModule !== "undefined" && movesModule.exports) {
    movesModule.exports = n;
  }
  if (t) {
    t.SshTarget = n;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined, () => {
  function of(s) {
    let o = String(s?.hostname || s?.host || "")
      .trim()
      .replace(/^\[(.*)\]$/, "$1")
      .toLowerCase();
    if (o.includes(":") && !o.includes("%")) {
      try {
        o = new URL(`http://[${o}]`).hostname.slice(1, -1);
      } catch {}
    }
    return {
      host: o,
      port: Number(s?.port) || 22,
      username: String(s?.username || "").trim() || "root",
    };
  }
  function isSame(s, o) {
    const f = of(s);
    const c = of(o);
    return (
      f.host === c.host && f.port === c.port && f.username === c.username
    );
  }
  return Object.freeze({
    of,
    isSame,
    moves: (s, o) => !!of(o).host && !isSame(s, o),
  });
});
const ys_exports = movesModule.exports;
const MASKED_PASSWORD = "••••";
const MASKED_PRIVATE_KEY = "••••••••[已隐藏私钥内容]••••••••";
const SSH_PASSWORD_REQUIRED = "SSH_PASSWORD_REQUIRED";
const movesLib = ys_exports;
function hostMoved(t, a) {
  return movesLib.moves(t, a);
}
function reconcileSavedAuth(saved, a, n) {
  if (!saved) {
    return {
      saved: undefined,
      targetMoved: false,
      passwordInvalidated: false,
    };
  }
  const targetMoved = !!(a && n && hostMoved(a, n));
  if (targetMoved && !!saved.hasSavedPassword) {
    return {
      saved: {
        ...saved,
        hasSavedPassword: false,
      },
      targetMoved: true,
      passwordInvalidated: true,
    };
  }
  return {
    saved,
    targetMoved,
    passwordInvalidated: false,
  };
}
function isPasswordRequiredError(t) {
  if (!t || typeof t !== "object") {
    return false;
  }
  const a = t;
  if (a.errorCode === SSH_PASSWORD_REQUIRED) {
    return true;
  }
  if (a.payload && typeof a.payload === "object") {
    return a.payload.errorCode === SSH_PASSWORD_REQUIRED;
  }
  return false;
}
const PEM_TYPES = [
  "RSA PRIVATE KEY",
  "OPENSSH PRIVATE KEY",
  "EC PRIVATE KEY",
  "PRIVATE KEY",
  "DSA PRIVATE KEY",
  "ENCRYPTED PRIVATE KEY",
];
function normalizePrivateKey(t) {
  if (!t || typeof t !== "string") {
    return t;
  }
  let a = null;
  for (const D of PEM_TYPES) {
    if (t.includes(`BEGIN ${D}`)) {
      a = D;
      break;
    }
  }
  if (!a) {
    return t
      .replace(
        /\r\n/g,
        `
`,
      )
      .trim();
  }
  const n = `-----BEGIN ${a}-----`;
  const s = `-----END ${a}-----`;
  const o = t.indexOf(n);
  const f = t.indexOf(s);
  if (o === -1 || f === -1 || f <= o) {
    return t
      .replace(
        /\r\n/g,
        `
`,
      )
      .trim();
  }
  const c = t.substring(o + n.length, f).trim();
  let b = null;
  let h = null;
  let N = c;
  const S = c.match(/Proc-Type:\s*([^\r\n]+?)(?=\s*DEK-Info:|\r|\n|$)/i);
  if (S && S[1]) {
    b = `Proc-Type: ${S[1].trim()}`;
    N = N.replace(S[0], "");
  }
  const M = c.match(/DEK-Info:\s*([^\r\n]+?)(?=\r|\n|$)/i);
  if (M && M[1]) {
    h = `DEK-Info: ${M[1].trim()}`;
    N = N.replace(M[0], "");
  }
  N = N.replace(/\s+/g, "");
  if (!N) {
    return t
      .replace(
        /\r\n/g,
        `
`,
      )
      .trim();
  }
  const B = [];
  for (let D = 0; D < N.length; D += 64) {
    B.push(N.substring(D, D + 64));
  }
  let R = `${n}
`;
  if (b && h) {
    R += `${b}
${h}

`;
  }
  R += `${B.join(`
`)}
${s}`;
  return R;
}
function extractPrivateKey(t) {
  const a = t.match(/-----BEGIN .+?-----[\s\S]+?-----END .+?-----/);
  return normalizePrivateKey(a ? a[0] : t);
}
function maskedCredentials(t, a) {
  const n = {};
  if (t.hasSavedPassword) {
    n.password = MASKED_PASSWORD;
  }
  if (t.hasSavedPrivateKey) {
    n.privateKey = MASKED_PRIVATE_KEY;
  }
  if (a && a.trim() && t.hasSavedPrivateKey) {
    n.passphrase = a;
  } else if (t.hasSavedPassphrase) {
    n.passphrase = MASKED_PASSWORD;
  }
  if (n.password || n.privateKey) {
    return n;
  }
  return null;
}
function credentialPayload(t) {
  if (!t) {
    return;
  }
  const a = {};
  if (t.password) {
    a.password = t.password;
  }
  if (t.privateKey) {
    a.privateKey = normalizePrivateKey(t.privateKey);
  }
  if (t.privateKey && t.passphrase) {
    a.passphrase = t.passphrase;
  }
  if (a.password || a.privateKey) {
    return a;
  }
}
async function copyText(t) {
  if (await c_4(t, null)) {
    return true;
  }
  if (typeof document === "undefined") {
    return false;
  }
  const textareaElement = document.createElement("textarea");
  textareaElement.value = t;
  textareaElement.setAttribute("readonly", "");
  textareaElement.style.position = "fixed";
  textareaElement.style.top = "-9999px";
  textareaElement.style.left = "-9999px";
  textareaElement.style.opacity = "0";
  document.body.appendChild(textareaElement);
  textareaElement.focus();
  textareaElement.select();
  try {
    textareaElement.setSelectionRange(0, t.length);
  } catch {}
  try {
    return (
      typeof document.execCommand === "function" &&
      !!document.execCommand("copy")
    );
  } catch {
    return false;
  } finally {
    textareaElement.remove();
  }
}
function formatBytes(t, a = 1024) {
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) {
    return "—";
  }
  if (n === 0) {
    return "0 B";
  }
  const s = ["B", "KB", "MB", "GB", "TB", "PB"];
  let o = n;
  let f = 0;
  while (o >= a && f < s.length - 1) {
    o /= a;
    f += 1;
  }
  return `${o.toFixed(f >= 3 ? 2 : f > 0 ? 1 : 0)} ${s[f]}`;
}
const CURRENCIES = [
  {
    code: "CNY",
    symbol: "¥",
    label: "CNY - 人民币",
  },
  {
    code: "USD",
    symbol: "$",
    label: "USD - 美元",
  },
  {
    code: "EUR",
    symbol: "€",
    label: "EUR - 欧元",
  },
  {
    code: "HKD",
    symbol: "HK$",
    label: "HKD - 港币",
  },
  {
    code: "JPY",
    symbol: "¥",
    label: "JPY - 日元",
  },
  {
    code: "GBP",
    symbol: "£",
    label: "GBP - 英镑",
  },
  {
    code: "CAD",
    symbol: "CA$",
    label: "CAD - 加元",
  },
  {
    code: "TWD",
    symbol: "NT$",
    label: "TWD - 新台币",
  },
  {
    code: "KRW",
    symbol: "₩",
    label: "KRW - 韩元",
  },
  {
    code: "SGD",
    symbol: "S$",
    label: "SGD - 新加坡元",
  },
];
const BILLING_CYCLES = [
  {
    value: "monthly",
    label: "月付",
  },
  {
    value: "quarterly",
    label: "季付",
  },
  {
    value: "yearly",
    label: "年付",
  },
  {
    value: "two_yearly",
    label: "两年付",
  },
  {
    value: "three_yearly",
    label: "三年付",
  },
  {
    value: "custom",
    label: "自定义周期",
  },
  {
    value: "one_time",
    label: "一次性",
  },
];
function normalizeVersion(t) {
  const a = typeof t === "string" ? t.trim() : "";
  if (!a) {
    return "";
  }
  const n = a.replace(/^agent-v/i, "").replace(/^v/i, "");
  if (/^\d+\.\d+\.\d+$/.test(n)) {
    return n;
  }
  const s = /^(agent-(?:dev-)?latest)\+([A-Za-z0-9._-]+)$/.exec(a);
  if (s) {
    return `${s[1]}+${s[2]}`;
  }
  return "";
}
function compareVersions(t, a) {
  const n = normalizeVersion(t);
  const s = normalizeVersion(a);
  if (!n || !s) {
    return null;
  }
  const o = /^(\d+)\.(\d+)\.(\d+)$/.exec(n);
  const f = /^(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (o && f) {
    for (let h = 1; h <= 3; h += 1) {
      const N = Number(o[h]);
      const S = Number(f[h]);
      if (N !== S) {
        if (N > S) {
          return 1;
        }
        return -1;
      }
    }
    return 0;
  }
  const c = /^(agent-(?:dev-)?latest)\+([A-Za-z0-9._-]+)$/.exec(n);
  const b = /^(agent-(?:dev-)?latest)\+([A-Za-z0-9._-]+)$/.exec(s);
  if (c && b && c[1] === b[1]) {
    if (c[2] === b[2]) {
      return 0;
    }
    return -1;
  }
  return null;
}
const isOutdated = (agentVersion, a) => compareVersions(agentVersion, a) === -1;
function agentVersionStatus(agentVersion, a, n) {
  const s = normalizeVersion(agentVersion);
  if (!s) {
    return {
      key: "missing",
      label: "",
      tooltip: "未读取到 Agent 版本",
    };
  }
  const o = normalizeVersion(a);
  if (!o) {
    if (n) {
      return {
        key: "unknown",
        label: "",
        tooltip: "未获取到最新版本，可刷新页面重试",
      };
    }
    return {
      key: "checking",
      label: "检测中",
      tooltip: "正在获取最新版本",
    };
  }
  const f = compareVersions(s, o);
  if (f === null) {
    return {
      key: "unknown",
      label: "",
      tooltip: "无法与最新版本比较",
    };
  }
  if (f < 0) {
    return {
      key: "upgradeable",
      label: "落后",
      tooltip: `低于最新版本 v${o}`,
    };
  }
  return {
    key: "latest",
    label: "最新",
    tooltip: "已是最新版本",
  };
}
function displayVersion(t) {
  const a = normalizeVersion(t);
  if (a) {
    if (/^\d+\.\d+\.\d+$/.test(a)) {
      return `v${a}`;
    }
    return a;
  }
  return "";
}
const statusLabel = (t) => {
  switch (t) {
    case 0:
      return "停用";
    case 2:
      return "私有";
    default:
      return "公开";
  }
};
const statusTone = (status) => {
  switch (status) {
    case 0:
      return "danger";
    case 2:
      return "warning";
    default:
      return "success";
  }
};
const DAY_MS = 86400000;
const CN_OFFSET_MS = 8 * 3600000;
const daysInMonth = (t, a) => new Date(Date.UTC(t, a + 1, 0)).getUTCDate();
const cnDateUtc = (year, month0, day, s = 0, o = 0, f = 0) =>
  Date.UTC(year, month0, day, s, o, f) - CN_OFFSET_MS;
function parseDate(t) {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(t || "").trim());
  if (!a) {
    return null;
  }
  const year = Number(a[1]);
  const s = Number(a[2]);
  const day = Number(a[3]);
  if (s < 1 || s > 12 || day < 1 || day > daysInMonth(year, s - 1)) {
    return null;
  }
  return {
    year,
    month0: s - 1,
    day,
  };
}
function formatDate(t, a, n) {
  return `${String(t).padStart(4, "0")}-${pad2(a + 1)}-${pad2(n)}`;
}
function dateKeyOf(t) {
  if (!t || !Number.isFinite(t) || t <= 0) {
    return "";
  }
  return B_1.dateKey(t * 1000);
}
function timeOfDay(t) {
  if (!t || !Number.isFinite(t) || t <= 0) {
    return "";
  }
  const a = B_1.parts(t * 1000);
  return `${pad2(a.hour)}:${pad2(a.minute)}`;
}
function formatTimestamp(t) {
  if (!t || !Number.isFinite(t) || t <= 0) {
    return "—";
  }
  return formatDateTime(t * 1000, {
    seconds: false,
    fallback: "—",
  });
}
function dateToTs(t, a = false) {
  const n = parseDate(t);
  if (!n) {
    return null;
  }
  const s = cnDateUtc(
    n.year,
    n.month0,
    n.day,
    a ? 23 : 0,
    a ? 59 : 0,
    a ? 59 : 0,
  );
  if (Number.isFinite(s) && s > 0) {
    return Math.floor(s / 1000);
  }
  return null;
}
function dateTimeToTs(t, a, n = false) {
  const s = String(t || "").trim();
  if (!s) {
    return null;
  }
  const o = String(a || "").trim();
  if (!o) {
    return dateToTs(s, n);
  }
  const f = parseDate(s);
  const c = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(o);
  if (!f || !c) {
    return null;
  }
  const b = Number(c[1]);
  const h = Number(c[2]);
  const N = c[3] !== undefined ? Number(c[3]) : 0;
  if (b < 0 || b > 23 || h < 0 || h > 59 || N < 0 || N > 59) {
    return null;
  }
  const S = cnDateUtc(f.year, f.month0, f.day, b, h, N);
  if (Number.isFinite(S) && S > 0) {
    return Math.floor(S / 1000);
  }
  return null;
}
const formatAnyTime = (t) => {
  if (t == null || t === "") {
    return "—";
  }
  const a =
    typeof t === "number"
      ? t
      : /^\d+$/.test(t.trim())
        ? Number(t.trim())
        : Date.parse(t);
  if (Number.isFinite(a) && a > 0) {
    return formatDateTime(a, {
      seconds: true,
      fallback: "—",
    });
  }
  return (typeof t === "string" && t.trim()) || "—";
};
const relativeTime = (t, a = Date.now()) => {
  if (t && Number.isFinite(t) && t > 0) {
    return formatRelativeTime(t, a, "—");
  }
  return "—";
};
function formatCents(t, a = "CNY") {
  const n = Number(t);
  if (Number.isFinite(n)) {
    return `${(n / 100).toFixed(2)} ${a || "CNY"}`;
  }
  return "—";
}
function addMonths(year, month0, day, s) {
  const o = year * 12 + month0 + s;
  const f = Math.floor(o / 12);
  const c = ((o % 12) + 12) % 12;
  return formatDate(f, c, Math.min(day, daysInMonth(f, c)));
}
const CYCLE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
  annual: 12,
  two_yearly: 24,
  "2y": 24,
  three_yearly: 36,
  "3y": 36,
};
// 新加的节点填了价格没填到期时间：保存时会自动填成一个周期后。返回要填的日期，不用填返回空
function autoExpireDate(b) {
  if (
    b.expireDate.trim() ||
    isMeteredBilling(b.billingMode) ||
    !(Number(b.price) > 0) ||
    b.cycle === "one_time"
  ) {
    return "";
  }
  return renewExpireDate(b, "cycle").expireDate;
}
// 从到期日顺延一次；没填到期日就从今天算。31 日到期的遇到小月停在月底，原来是几号记在 renewDay，再顺延到大月还回到 31 日，和自动续期一样
function renewExpireDate({ expireDate, renewDay, cycle, periodDays }, a) {
  const f = parseDate(expireDate) ?? B_1.parts(Date.now());
  if (a === "cycle" && cycle === "custom") {
    const h = Math.max(1, Math.trunc(Number(periodDays) || 30));
    const N = B_1.parts(cnDateUtc(f.year, f.month0, f.day) + h * DAY_MS);
    return { expireDate: formatDate(N.year, N.month0, N.day), renewDay: 0 };
  }
  const day =
    f.day < daysInMonth(f.year, f.month0) ? f.day : Math.max(f.day, renewDay);
  const months = {
    cycle: CYCLE_MONTHS[cycle] || 1,
    "1m": 1,
    "3m": 3,
    "1y": 12,
    "2y": 24,
    "3y": 36,
  }[a];
  return {
    expireDate: addMonths(f.year, f.month0, day, months),
    renewDay: day,
  };
}
function expireStatus(expireDate, a = Date.now()) {
  const n = parseDate(expireDate);
  if (!n) {
    return {
      label: expireDate.trim() ? "格式 YYYY-MM-DD" : "长期有效",
      tone: "neutral",
      days: null,
    };
  }
  const s = B_1.parts(a);
  const days = Math.round(
    (cnDateUtc(n.year, n.month0, n.day) - cnDateUtc(s.year, s.month0, s.day)) /
      DAY_MS,
  );
  if (days < 0) {
    return {
      label: `已过期 ${-days} 天`,
      tone: "danger",
      days,
    };
  }
  if (days === 0) {
    return {
      label: "今天到期",
      tone: "danger",
      days,
    };
  }
  if (days <= 3) {
    return {
      label: `${days} 天后到期`,
      tone: "danger",
      days,
    };
  }
  if (days <= 10) {
    return {
      label: `${days} 天后到期`,
      tone: "warning",
      days,
    };
  }
  return {
    label: `${days} 天后到期`,
    tone: "success",
    days,
  };
}
function formatPrice(t, a) {
  const n = String(a || "CNY")
    .trim()
    .toUpperCase();
  const s = Number(t).toLocaleString("en-US", {
    maximumFractionDigits: 6,
  });
  if (n === "CNY") {
    return `¥${s}`;
  }
  return `${n} ${s}`;
}
const CYCLE_LABELS = {
  monthly: "月付",
  quarterly: "季付",
  yearly: "年付",
  two_yearly: "两年付",
  three_yearly: "三年付",
  one_time: "一次性",
};
const CYCLE_SHORT_LABELS = {
  monthly: "月",
  quarterly: "季",
  yearly: "年",
  two_yearly: "2 年",
  three_yearly: "3 年",
};
const cycleLabel = (cycle, periodDays) => {
  if (cycle === "custom") {
    return `${Math.max(1, Math.trunc(Number(periodDays) || 30))} 天`;
  }
  return CYCLE_LABELS[cycle] || "月付";
};
const cycleShortLabel = (cycle, periodDays) => {
  if (cycle === "custom") {
    return `${Math.max(1, Math.trunc(Number(periodDays) || 30))} 天`;
  }
  return CYCLE_SHORT_LABELS[cycle] || "月";
};
// 「月-日 – 月-日」；两头不在同一年的写上年份，不然年付的看着是同一天
function formatPeriod(start, end) {
  const days = [start, end].map((t) => B_1.dateKey(t * 1000));
  const sameYear = days[0].slice(0, 4) === days[1].slice(0, 4);
  return days.map((d) => (sameYear ? d.slice(5) : d)).join(" – ");
}
function pollQueueStatus(t, a = Date.now()) {
  const n = Number(t.queueCount) || 0;
  const s = Number(t.lastPollAt) || 0;
  if (n > 0) {
    return {
      label: `待拉取 ${n}`,
      healthy: false,
    };
  }
  if (s) {
    if (a - s > 60000) {
      return {
        label: "轮询超时",
        healthy: false,
      };
    }
    return {
      label: "健康",
      healthy: true,
    };
  }
  return {
    label: "未轮询",
    healthy: false,
  };
}
function groupIdsOf(t) {
  const a =
    Array.isArray(t.group_ids) && t.group_ids.length > 0
      ? t.group_ids
      : t.group_id
        ? [t.group_id]
        : ["default"];
  const n = Array.from(
    new Set(a.map((s) => String(s || "").trim()).filter(Boolean)),
  );
  if (n.length > 0) {
    return n;
  }
  return ["default"];
}
function emptyFilters() {
  return {
    query: "",
    online: "",
    disabledOnly: false,
    enabledOnly: false,
    mode: "",
    version: "",
    groups: [],
    groupMode: "single",
    tags: [],
    tagMode: "or",
    untagged: false,
    regionCode: "",
    agentVersion: "",
    targetVersion: "",
    switching: false,
  };
}
const FILTER_PARAMS = [
  "filter",
  "status",
  "online",
  "disabled",
  "enabled",
  "mode",
  "version",
  "outdated",
  "group",
  "groupId",
  "groupMode",
  "ungrouped",
  "tag",
  "tagMode",
  "untagged",
  "region",
  "q",
  "agentVersion",
  "agent_version",
  "versionStatus",
  "targetVersion",
  "switching",
];
const SORT_KEYS = new Set([
  "order",
  "name",
  "group",
  "status",
  "version",
  "expire",
  "cpu",
  "mem",
  "disk",
  "traffic",
]);
const DESC_DEFAULT_KEYS = new Set(["cpu", "mem", "disk", "traffic", "expire"]);
function readSort(t) {
  const a = t?.sort?.key ?? t?.sortKey;
  const n = t?.sort?.direction ?? t?.sortDir;
  return {
    key: a && SORT_KEYS.has(a) ? a : "order",
    direction: n === "desc" ? "desc" : "asc",
  };
}
const uniqueTrimmed = (t) =>
  Array.from(new Set(t.map((a) => String(a || "").trim()).filter(Boolean)));
function parseListQuery(search) {
  const a = new URLSearchParams(search || "");
  const filters = emptyFilters();
  const s = String(a.get("sort") || "").trim();
  const sortKey = SORT_KEYS.has(s) ? s : "order";
  const sortDir = SORT_KEYS.has(s) && a.get("dir") === "desc" ? "desc" : "asc";
  const locateSid = String(
    a.get("locate") || a.get("focus") || a.get("sid") || "",
  ).trim();
  const fromDashboard = a.get("from") === "dashboard";
  const h = (j) =>
    String(a.get(j) || "")
      .trim()
      .toLowerCase();
  const N = h("filter");
  if (N === "online" || N === "offline") {
    filters.online = N;
  }
  if (N === "disabled") {
    filters.disabledOnly = true;
  }
  if (N === "enabled") {
    filters.enabledOnly = true;
  }
  if (N === "active" || N === "passive") {
    filters.mode = N;
  }
  if (N === "upgradeable") {
    filters.version = "upgradeable";
  }
  const S = h("status");
  if (S === "online" || S === "offline") {
    filters.online = S;
  }
  if (S === "disabled") {
    filters.disabledOnly = true;
  }
  if (S === "enabled") {
    filters.enabledOnly = true;
  }
  const M = h("online");
  if (M === "online" || M === "offline") {
    filters.online = M;
  }
  if (a.get("disabled") === "1" || a.get("disabled") === "true") {
    filters.disabledOnly = true;
  }
  const B = h("enabled");
  if (B === "1" || B === "true" || B === "enabled") {
    filters.enabledOnly = true;
  }
  const R = h("mode");
  if (R === "active" || R === "passive") {
    filters.mode = R;
  }
  if (a.get("outdated") === "1" || a.get("outdated") === "true") {
    filters.version = "upgradeable";
  }
  const D = String(a.get("version") || "").trim();
  if (D === "upgradeable" || D === "unknown") {
    filters.version = D;
  } else if (D) {
    const j = normalizeVersion(D);
    if (j) {
      filters.agentVersion = j;
    }
  }
  const ne = String(
    a.get("agentVersion") || a.get("agent_version") || "",
  ).trim();
  if (ne) {
    filters.agentVersion =
      ne.toLowerCase() === "unknown" ? "unknown" : normalizeVersion(ne) || ne;
  }
  if (a.get("versionStatus") === "outdated") {
    const j = normalizeVersion(a.get("targetVersion"));
    if (j) {
      filters.targetVersion = j;
    } else {
      filters.version = "upgradeable";
    }
  }
  const U = uniqueTrimmed([...a.getAll("group"), ...a.getAll("groupId")]);
  filters.groups =
    N === "ungrouped" || a.get("ungrouped") === "1"
      ? uniqueTrimmed(["default", ...U])
      : U;
  filters.groupMode =
    a.get("groupMode") === "multiple" || filters.groups.length > 1
      ? "multiple"
      : "single";
  filters.tags = uniqueTrimmed(a.getAll("tag"));
  filters.untagged = a.get("untagged") === "1";
  filters.switching = a.get("switching") === "1";
  filters.tagMode = a.get("tagMode") === "and" ? "and" : "or";
  filters.regionCode = String(a.get("region") || "")
    .trim()
    .toUpperCase();
  filters.query = String(a.get("q") || "").trim();
  return {
    filters,
    sortKey,
    sortDir,
    locateSid,
    fromDashboard,
    hasUrlFilters: hasActiveFilters(filters),
  };
}
function buildListQuery(search, a, n = {}) {
  const s = new URLSearchParams(search || "");
  for (const f of FILTER_PARAMS) {
    s.delete(f);
  }
  if (n.sort) {
    s.delete("sort");
    s.delete("dir");
    if (n.sort.key !== "order" || n.sort.dir !== "asc") {
      s.set("sort", n.sort.key);
      s.set("dir", n.sort.dir);
    }
  }
  if (n.stripLocate) {
    s.delete("locate");
    s.delete("focus");
    s.delete("sid");
  }
  if (a.query.trim()) {
    s.set("q", a.query.trim());
  }
  if (a.online) {
    s.set("online", a.online);
  }
  if (a.disabledOnly) {
    s.set("status", "disabled");
  }
  if (a.enabledOnly) {
    s.set("enabled", "1");
  }
  if (a.mode) {
    s.set("mode", a.mode);
  }
  if (a.version === "upgradeable") {
    s.set("outdated", "1");
  } else if (a.version === "unknown") {
    s.set("version", "unknown");
  }
  for (const f of a.groups) {
    s.append("group", f);
  }
  if (a.groupMode === "multiple" && a.groups.length > 0) {
    s.set("groupMode", "multiple");
  }
  for (const f of a.tags) {
    s.append("tag", f);
  }
  if (a.tagMode === "and" && a.tags.length > 0) {
    s.set("tagMode", "and");
  }
  if (a.untagged) {
    s.set("untagged", "1");
  }
  if (a.regionCode) {
    s.set("region", a.regionCode.toUpperCase());
  }
  if (a.agentVersion) {
    s.set("agentVersion", a.agentVersion);
  }
  if (a.targetVersion) {
    s.set("versionStatus", "outdated");
    s.set("targetVersion", a.targetVersion);
  }
  if (a.switching) {
    s.set("switching", "1");
  }
  const o = s.toString();
  if (o) {
    return `?${o}`;
  }
  return "";
}
const hasActiveFilters = (t) =>
  !!(
    t.query.trim() ||
    t.online ||
    t.disabledOnly ||
    t.enabledOnly ||
    t.mode ||
    t.version ||
    t.groups.length > 0 ||
    t.tags.length > 0 ||
    t.untagged ||
    t.regionCode ||
    t.agentVersion ||
    t.targetVersion ||
    t.switching
  );
// 上报地址改过、节点还没切到新地址：切换中 / 离线待切 / 没切成
const REPORT_SWITCH_LABELS = {
  switching: "切换中",
  offline: "待切换",
  failed: "没切成",
};
function reportSwitchNote(t) {
  if (t.status === "failed") {
    return `${t.reason || "连不上新地址"}（${t.target}）${t.current ? `，还连着 ${t.current}` : ""}`;
  }
  if (t.status === "offline") {
    return `离线，连上后自动切到 ${t.target}`;
  }
  return t.reason || `正在切到 ${t.target}`;
}
function filterServers(t, a, n) {
  const s = a.query.trim().toLowerCase();
  return t.filter((o) => {
    if (
      (a.online === "online" && !o.isOnline) ||
      (a.online === "offline" && o.isOnline) ||
      (a.disabledOnly && o.status !== 0) ||
      (a.enabledOnly && o.status === 0) ||
      (a.switching && !o.reportSwitch) ||
      (a.mode === "active" && !o.apiMode) ||
      (a.mode === "passive" && o.apiMode)
    ) {
      return false;
    }
    const f = normalizeVersion(o.agentVersion);
    if (
      (a.version === "upgradeable" && !isOutdated(o.agentVersion, n)) ||
      ((a.version === "unknown" || a.agentVersion === "unknown") && f)
    ) {
      return false;
    }
    if (a.agentVersion && a.agentVersion !== "unknown") {
      const b = normalizeVersion(a.agentVersion);
      const h = String(o.agentVersion || "").trim();
      const N = a.agentVersion.trim();
      if (/^agent-(?:dev-)?latest$/i.test(N)) {
        const S = h.toLowerCase();
        const M = N.toLowerCase();
        if (S !== M && !S.startsWith(`${M}+`)) {
          return false;
        }
      } else if (b) {
        if (f !== b) {
          return false;
        }
      } else if (h !== N) {
        return false;
      }
    }
    if (
      (a.targetVersion &&
        compareVersions(o.agentVersion, a.targetVersion) !== -1) ||
      (a.groups.length > 0 && !groupIdsOf(o).some((b) => a.groups.includes(b)))
    ) {
      return false;
    }
    const c = new Set(o.tags.map((b) => b.name).filter(Boolean));
    return !(
      (a.untagged && c.size > 0) ||
      (a.tags.length > 0 &&
        !(a.tagMode === "and"
          ? a.tags.every((h) => c.has(h))
          : a.tags.some((h) => c.has(h)))) ||
      (a.regionCode &&
        o.countryCode.toUpperCase() !== a.regionCode.toUpperCase()) ||
      (s &&
        ![
          o.name,
          o.host,
          o.ipv6,
          o.sid,
          o.countryCode,
          o.countryName,
          o.merchant_name || "",
          ...o.group_names,
          ...o.tags.map((h) => h.name),
        ]
          .join(" ")
          .toLowerCase()
          .includes(s))
    );
  });
}
function filterChips(t, a) {
  const n = [];
  if (t.online) {
    n.push({
      id: `online:${t.online}`,
      dimension: "online",
      value: t.online,
      label: `状态：${t.online === "online" ? "在线" : "离线"}`,
    });
  }
  if (t.enabledOnly) {
    n.push({
      id: "enabledOnly",
      dimension: "enabledOnly",
      value: "1",
      label: "状态: 仅启用",
    });
  }
  if (t.disabledOnly) {
    n.push({
      id: "disabledOnly",
      dimension: "disabledOnly",
      value: "1",
      label: "权限：已停用",
    });
  }
  if (t.mode) {
    n.push({
      id: `mode:${t.mode}`,
      dimension: "mode",
      value: t.mode,
      label: `上报：${t.mode === "active" ? "主动" : "被动"}`,
    });
  }
  if (t.version) {
    n.push({
      id: `version:${t.version}`,
      dimension: "version",
      value: t.version,
      label: `版本：${t.version === "upgradeable" ? "落后" : "未知"}`,
    });
  }
  for (const s of t.groups) {
    const o = a.get(s) || (s === "default" ? "默认分组" : "已不存在的分组");
    n.push({
      id: `group:${s}`,
      dimension: "group",
      value: s,
      label: `分组：${o}`,
    });
  }
  for (const s of t.tags) {
    n.push({
      id: `tag:${s}`,
      dimension: "tag",
      value: s,
      label: `标签(${t.tagMode === "and" ? "全部" : "任一"})：${s}`,
    });
  }
  if (t.untagged) {
    n.push({
      id: "untagged",
      dimension: "untagged",
      value: "1",
      label: "标签：未加标签",
    });
  }
  if (t.regionCode) {
    n.push({
      id: `region:${t.regionCode}`,
      dimension: "regionCode",
      value: t.regionCode,
      label: `地区：${c_2(t.regionCode)}`,
    });
  }
  if (t.agentVersion) {
    const s = /^\d+\.\d+\.\d+$/.test(t.agentVersion)
      ? `v${t.agentVersion}`
      : t.agentVersion;
    n.push({
      id: `agentVersion:${t.agentVersion}`,
      dimension: "agentVersion",
      value: t.agentVersion,
      label:
        t.agentVersion === "unknown" ? "版本筛选：未知版本" : `版本筛选：${s}`,
    });
  }
  if (t.targetVersion) {
    n.push({
      id: `targetVersion:${t.targetVersion}`,
      dimension: "targetVersion",
      value: t.targetVersion,
      label: `版本筛选：低于 v${t.targetVersion}`,
    });
  }
  if (t.switching) {
    n.push({
      id: "switching",
      dimension: "switching",
      value: "1",
      label: "上报地址：还没切到新地址",
    });
  }
  return n;
}
function serverMetrics(t, a, n = Math.floor(Date.now() / 1000)) {
  if (!t || typeof t !== "object") {
    const M = a?.expire_time ?? null;
    const B = M && M > 0 ? e_3(M, null, n) : null;
    return {
      cpu: null,
      mem: null,
      disk: null,
      diskDetail: "",
      diskTip: "",
      traffic: null,
      expire:
        B && B.state !== "unset"
          ? {
              days: B.daysLeft ?? 999,
              text: a_4(B.at),
              severity: B.severity,
            }
          : null,
    };
  }
  const s = n_3(t, n);
  const o = h_5(t.traffic_stats);
  const percent =
    o.missing || o.failed || o.unlimited || !(o.limit > 0)
      ? null
      : (o.used / o.limit) * 100;
  const c = e_3(
    t.expire_time ?? a?.expire_time ?? null,
    t.days_until_expiry,
    n,
  );
  const b = (M, total) => `${t_3(M)} / ${t_3(total)}`;
  const h =
    t.stat && typeof t.stat === "object" && !Array.isArray(t.stat)
      ? t.stat.fullestDisk
      : undefined;
  let diskDetail = "";
  let diskTip = "";
  if (s.online && h && typeof h.total === "number" && h.total > 0) {
    diskDetail = [h.name || h.mount || "", b(Number(h.used) || 0, h.total)]
      .filter(Boolean)
      .join(" · ");
    if (s.disk && s.disk.total > 0) {
      diskTip = `全部硬盘合计 ${b(s.disk.used, s.disk.total)}`;
    }
  } else if (s.online && s.disk && s.disk.total > 0) {
    diskDetail = `合计 ${b(s.disk.used, s.disk.total)}`;
  }
  return {
    cpu: s.online ? s.cpu : null,
    mem: s.online ? s.mem : null,
    disk: s.online ? s.diskPct : null,
    diskDetail,
    diskTip,
    traffic: o.missing
      ? null
      : {
          failed: o.failed,
          unlimited: o.unlimited,
          used: o.used,
          limit: o.limit,
          percent,
          ...(t.traffic_stats?.unit_base
            ? {
                unitBase: Number(t.traffic_stats.unit_base),
              }
            : {}),
        },
    expire:
      c.state === "unset"
        ? null
        : {
            days: s.daysLeft,
            text: a_4(c.at),
            severity: c.severity,
          },
  };
}
function sortValue(t, a) {
  if (!t) {
    return null;
  }
  if (a === "traffic") {
    const n = t.traffic;
    if (!n || n.failed) {
      return null;
    }
    if (n.unlimited) {
      return -1;
    }
    return n.percent;
  }
  if (typeof t[a] === "number") {
    return t[a];
  }
  return null;
}
function sortServers(t, a, n, s) {
  if (a === "order") {
    if (n === "asc") {
      return [...t];
    }
    return [...t].reverse();
  }
  const o = n === "asc" ? 1 : -1;
  if (a === "cpu" || a === "mem" || a === "disk" || a === "traffic") {
    return [...t].sort((f, c) => {
      const b = sortValue(s?.get(f.sid), a);
      const h = sortValue(s?.get(c.sid), a);
      if (b === null && h === null) {
        return 0;
      }
      if (b === null) {
        return 1;
      }
      if (h === null) {
        return -1;
      }
      return (b - h) * o;
    });
  }
  return [...t].sort((f, c) => {
    switch (a) {
      case "name":
        return f.name.localeCompare(c.name, "zh-CN") * o;
      case "group":
        return (
          (f.group_names[0] || "").localeCompare(
            c.group_names[0] || "",
            "zh-CN",
          ) * o
        );
      case "status":
        return (Number(f.status) - Number(c.status)) * o;
      case "version": {
        const b = normalizeVersion(f.agentVersion);
        const h = normalizeVersion(c.agentVersion);
        if (!b && !h) {
          return 0;
        }
        if (!b) {
          return 1;
        }
        if (!h) {
          return -1;
        }
        const N = compareVersions(b, h);
        return (
          (N !== null
            ? N
            : b.localeCompare(h, undefined, {
                numeric: true,
              })) * o
        );
      }
      case "expire": {
        const b =
          typeof f.expire_time === "number" &&
          Number.isFinite(f.expire_time) &&
          f.expire_time > 0
            ? f.expire_time
            : null;
        const h =
          typeof c.expire_time === "number" &&
          Number.isFinite(c.expire_time) &&
          c.expire_time > 0
            ? c.expire_time
            : null;
        if (b === null && h === null) {
          return 0;
        }
        if (b === null) {
          return 1;
        }
        if (h === null) {
          return -1;
        }
        return (b - h) * o;
      }
      default:
        return 0;
    }
  });
}
function protocolLabel(protocolBadge) {
  const a = String(protocolBadge || "")
    .trim()
    .toLowerCase();
  switch (a) {
    case "ipv4":
      return "IPv4";
    case "ipv6":
      return "IPv6";
    case "dual":
      return "双栈";
    default:
      return "";
  }
}
// 列表里太长的 IPv6 只留前两段和最后一段（2a03:4000:…:d3c4），免得把那一列撑宽；短的原样显示。
// 夹着别的字的也原样显示：点一下复制的是全文，不能有看不见的内容
function shortIpv6(address) {
  if (address.length <= 24 || /[^0-9a-f:.]/i.test(address)) {
    return address;
  }
  return address.replace(/^([^:]*:[^:]*:).+(:[^:]+|::)$/, "$1…$2");
}
function serverInfoText(server, a = "默认分组") {
  return [
    `名称：${server.name || ""}`,
    `主机：${server.host || ""}`,
    ...(server.ipv6 ? [`IPv6：${server.ipv6}`] : []),
    `SID：${server.sid || ""}`,
    `协议：${protocolLabel(server.protocolBadge) || "未标记"}`,
    `所属分组：${server.group_names.length > 0 ? server.group_names.join("、") : a}`,
    `节点状态：${statusLabel(server.status)}`,
    `在线状态：${server.isOnline ? "在线" : "离线"}`,
    `Agent 版本：${displayVersion(server.agentVersion) || "未检测"}`,
  ].join(`
`);
}
function upgradeMethodText(t) {
  const a = String(t.method || "")
    .trim()
    .toLowerCase();
  const n = String(t.reasonCode || "")
    .trim()
    .toLowerCase();
  const s = t.ok === true;
  if (a === "skip") {
    if (n === "skip_latest") {
      return "skip_latest";
    }
    return "skip_no_ssh";
  }
  if (a === "queue" && s) {
    return "queue_success";
  }
  if (a === "ssh") {
    if (s) {
      if (n === "ssh_inflight") {
        return "queue_success";
      }
      return "ssh_success";
    }
    if (n === "ssh_verify_failed") {
      return "ssh_verify_failed";
    }
    return "ssh_execute_failed";
  }
  if (s) {
    return "other_success";
  }
  return "other_failed";
}
function portKey() {
  if (typeof window === "undefined") {
    return "3000";
  }
  return window.location.port || "3000";
}
function readPrivacyMode() {
  try {
    return (
      typeof localStorage !== "undefined" &&
      localStorage.getItem(`servers_privacy_${portKey()}`) === "true"
    );
  } catch {
    return false;
  }
}
function savePrivacyMode(t) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`servers_privacy_${portKey()}`, String(!!t));
    }
  } catch {}
}
const MAX_PRESET_BYTES = 4096;
const MAX_PRESETS_BYTES = 49152;
const byteLength = (t) => new TextEncoder().encode(t).byteLength;
function readPresets() {
  try {
    if (typeof localStorage === "undefined") {
      return {
        items: [],
        error: "",
      };
    }
    const t = localStorage.getItem(`servers_list_presets_${portKey()}`);
    if (!t) {
      return {
        items: [],
        error: "",
      };
    }
    if (byteLength(t) > MAX_PRESETS_BYTES) {
      return {
        items: [],
        error: "本机快捷视图记录超出容量，原记录已保留",
      };
    }
    const a = JSON.parse(t);
    if (a?.version !== 1 || !Array.isArray(a.items)) {
      return {
        items: [],
        error: "本机快捷视图格式无效，原记录已保留",
      };
    }
    return {
      items: a.items
        .filter(
          (s) =>
            !!(
              s &&
              typeof s === "object" &&
              typeof s.id === "string" &&
              typeof s.name === "string" &&
              s.snapshot &&
              typeof s.snapshot.filters === "object"
            ),
        )
        .slice(0, 10),
      error: "",
    };
  } catch {
    return {
      items: [],
      error: "本机快捷视图无法读取，原记录已保留",
    };
  }
}
function savePresets(t) {
  const a = t.slice(0, 10);
  for (const s of a) {
    if (byteLength(JSON.stringify(s)) > MAX_PRESET_BYTES) {
      throw new Error("当前条件过长，单个快捷视图最多 4 KiB，请减少条件后保存");
    }
  }
  const n = JSON.stringify({
    version: 1,
    items: a,
  });
  if (byteLength(n) > MAX_PRESETS_BYTES) {
    throw new Error("快捷视图空间已满（上限 48 KiB），请先删除部分视图");
  }
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(`servers_list_presets_${portKey()}`, n);
  }
}
function readWorkbenchOpen() {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    return (
      localStorage.getItem(`servers_workbench_open_${portKey()}`) === "true"
    );
  } catch {
    return false;
  }
}
function saveWorkbenchOpen(t) {
  if (!(typeof localStorage === "undefined")) {
    try {
      localStorage.setItem(`servers_workbench_open_${portKey()}`, String(!!t));
    } catch {}
  }
}
function clearPresets() {
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(`servers_list_presets_${portKey()}`);
  }
}
function buildInstallCommand(t) {
  const panelUrl =
    t.panelUrl.trim().replace(/\/+$/, "") ||
    (typeof location !== "undefined" ? location.origin : "");
  const n = {
    registrationKey: t.token,
    panelUrl,
    mode: t.mode,
    port: t.port,
    installScriptUrl: t.installScriptUrl,
    allowExec: t.allowExec,
  };
  if (t.platform === "windows") {
    return windowsInstallCommand(n);
  }
  return linuxInstallCommand(n);
}
const uninstallCommand = (t, installScriptUrl) => {
  if (t === "windows") {
    return windowsUninstallCommand(installScriptUrl);
  }
  return linuxUninstallCommand(installScriptUrl);
};
const NODE_RULE_BUILTINS = new Set(["node-status", "system-notice"]);
// 开着的、范围里有这台服务器的通知规则；server 见 rule-scope
function ruleCoversServer(t, server) {
  if (!t || !t.enabled) {
    return false;
  }
  const n = t.signal_json?.builtin;
  if (t.type === "builtin" && (!n || !NODE_RULE_BUILTINS.has(n))) {
    return false;
  }
  return inRuleScope(t, server);
}
function formatMinutesLeft(t, a = Math.floor(Date.now() / 1000)) {
  const n = Math.ceil(Math.max(0, Number(t) - a) / 60);
  if (n < 60) {
    return `${n} 分钟`;
  }
  const s = Math.floor(n / 60);
  const o = n % 60;
  if (o) {
    return `${s} 小时 ${o} 分钟`;
  }
  return `${s} 小时`;
}
function trafficAlgorithms(t, a, n) {
  const s = (o) => Number((Math.max(0, o) / (n * n * n)).toFixed(2));
  return [
    {
      key: "both",
      name: "双向",
      gb: s(t + a),
    },
    {
      key: "in",
      name: "仅入站",
      gb: s(t),
    },
    {
      key: "out",
      name: "仅出站",
      gb: s(a),
    },
    {
      key: "max",
      name: "取较大",
      gb: s(Math.max(t, a)),
    },
  ];
}
function trafficSummary(t) {
  const a = Math.max(0, Number(t.usedInBytes) || 0);
  const n = Math.max(0, Number(t.usedOutBytes) || 0);
  const algorithms = trafficAlgorithms(a, n, t.unitBase);
  const o = Math.min(...algorithms.map((h) => Math.abs(t.merchantGb - h.gb)));
  const closest = algorithms.filter(
    (h) => Math.abs(t.merchantGb - h.gb) - o <= 0.0050001,
  );
  const currentInClosest = closest.some((h) => h.key === t.currentDirection);
  let unitHint = null;
  if (t.merchantGb > 0) {
    const otherBase = t.unitBase === 1000 ? 1024 : 1000;
    const match = trafficAlgorithms(a, n, otherBase).reduce((acc, item) => {
      if (Math.abs(t.merchantGb - item.gb) < Math.abs(t.merchantGb - acc.gb)) {
        return item;
      }
      return acc;
    });
    const M = Math.abs(t.merchantGb - match.gb);
    if (M < o && M / t.merchantGb < 0.01) {
      unitHint = {
        otherBase,
        match,
      };
    }
  }
  return {
    algorithms,
    closest,
    minDiffGb: Number(o.toFixed(2)),
    currentInClosest,
    unitHint,
  };
}
function readDensity() {
  if (typeof localStorage === "undefined") {
    return "compact";
  }
  try {
    const t = localStorage.getItem(`servers_density_${portKey()}`);
    if (t === "standard" || t === "compact") {
      return t;
    }
    return "compact";
  } catch {
    return "compact";
  }
}
function readOrganization() {
  if (typeof localStorage === "undefined") {
    return "flat";
  }
  try {
    const t = portKey();
    if (
      (localStorage.getItem(`servers_list_organization_${t}`) ??
        localStorage.getItem(`servers_org_${t}`)) === "grouped"
    ) {
      return "grouped";
    }
    return "flat";
  } catch {
    return "flat";
  }
}
function saveOrganization(t) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`servers_list_organization_${portKey()}`, t);
    }
  } catch {}
}
function readListView() {
  if (typeof localStorage === "undefined") {
    return "manage";
  }
  try {
    const t = portKey();
    if (
      (localStorage.getItem(`servers_list_view_${t}`) ??
        localStorage.getItem(`servers_view_mode_${t}`)) === "resource"
    ) {
      return "resource";
    }
    return "manage";
  } catch {
    return "manage";
  }
}
function saveListView(t) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`servers_list_view_${portKey()}`, t);
    }
  } catch {}
}
function readPageSize_(t) {
  const a =
    typeof window !== "undefined" &&
    window.innerWidth > 0 &&
    window.innerWidth < 640
      ? 20
      : 100;
  if (typeof localStorage === "undefined") {
    return a;
  }
  const n = (s) => {
    if (!s) {
      return null;
    }
    if (s === "all") {
      return "all";
    }
    const o = Number(s);
    if (o === 10 || o === 20 || o === 50 || o === 100) {
      return o;
    }
    return null;
  };
  try {
    const s = n(localStorage.getItem(`nodelux.adminList.${t}.pageSize`));
    if (s !== null) {
      return s;
    }
    const o = n(
      localStorage.getItem(`servers_pagination_pageSize_${portKey()}`),
    );
    if (o !== null) {
      return o;
    }
  } catch {}
  return a;
}
function isValidMerchantUrl(merchant_admin_url) {
  const a =
    typeof merchant_admin_url === "string" ? merchant_admin_url.trim() : "";
  if (!a) {
    return false;
  }
  try {
    const n = new URL(a);
    return !(
      (n.protocol !== "http:" && n.protocol !== "https:") ||
      n.username ||
      n.password
    );
  } catch {
    return false;
  }
}
function validColor(color) {
  const a = typeof color === "string" ? color.trim() : "";
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(a)) {
    return a;
  }
  return "";
}
function saveDensity(t) {
  if (!(typeof localStorage === "undefined")) {
    try {
      localStorage.setItem(`servers_density_${portKey()}`, t);
    } catch {}
  }
}
function readColumns() {
  if (typeof localStorage === "undefined") {
    return {
      quickGroup: true,
      status: true,
    };
  }
  try {
    const t = localStorage.getItem(`servers_table_columns_${portKey()}`);
    if (!t) {
      return {
        quickGroup: true,
        status: true,
      };
    }
    const a = JSON.parse(t);
    return {
      quickGroup: a.quickGroup !== false,
      status: a.status !== false,
    };
  } catch {
    return {
      quickGroup: true,
      status: true,
    };
  }
}
function saveColumns(t) {
  if (!(typeof localStorage === "undefined")) {
    try {
      localStorage.setItem(
        `servers_table_columns_${portKey()}`,
        JSON.stringify(t),
      );
    } catch {}
  }
}
function isLocalHost(apiHost) {
  const a = String(apiHost || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (a) {
    return (
      a === "localhost" ||
      a === "127.0.0.1" ||
      a === "::1" ||
      a === "0.0.0.0" ||
      a.startsWith("127.")
    );
  }
  return false;
}
const DATA_KIND_LABELS = {
  traffic: "流量统计",
  lt: "长期流量",
  load_m: "分钟级负载",
  load_h: "小时级负载",
  load_archive: "负载归档",
  tcping_m: "分钟级网络监控",
  tcping_5m: "5分钟级网络监控",
  tcping_h: "小时级网络监控",
  tcping_d: "天级网络监控",
  tcping_month: "月级网络监控",
  tcping_archive: "网络监控归档",
  traffic_calibration: "流量校准",
  traffic_daily: "日流量归档",
  notification_tasks: "历史通知任务",
  ip_quality_reports: "IP质量报告",
  streaming_unlock_reports: "流媒体解锁报告",
  server_status_notification_state: "状态通知状态机",
  server_status_notification_outbox: "状态通知重试队列",
  agent_tasks: "Agent任务",
  agent_task_results: "Agent任务结果",
  agent_nodes: "Agent节点状态",
  agent_tasks_rollup_h: "Agent任务小时聚合",
  agent_task_results_rollup_h: "Agent结果小时聚合",
  agent_task_live_state: "Agent任务实时状态",
  agent_task_result_dedup: "Agent结果去重记录",
  monitor_probe_latest: "监控探测最新状态",
  monitor_probe_runs: "监控探测运行记录",
  stats_share_tokens: "节点分享令牌",
  stats_share_access_logs: "节点分享访问日志",
  mtr_snapshots: "MTR快照",
  mtr_schedules: "MTR计划",
  autodiscovery_servers: "自动发现节点关联",
  server_groups: "服务器分组关联",
  billing_records: "账单记录",
  billing_packages: "套餐账单",
  billing_adjustments: "账单调整",
};
const VAULT_KEY = "nodelux_ssh_vault_v1";
const VAULT_UNLOCK_KEY = "nodelux_ssh_vault_unlock_v1";
const LOCAL_VAULT_KEY = "nodelux_local_ssh_vault_v1";
const KDF_PARAMS = {
  hash: "SHA-256",
  iterations: 200000,
};
function sidVaultKey(t) {
  const a = String(t || "").trim();
  if (a) {
    return `sid:${a}`;
  }
  return "";
}
function draftFingerprint(t) {
  const a = String(t.host || "")
    .trim()
    .toLowerCase();
  const n = String(t.port || "22").trim() || "22";
  const s = String(t.username || "").trim();
  return [a, n, s].join("|");
}
function draftVaultKey(t) {
  const a = draftFingerprint(t);
  if (a && a !== "|22|" && a !== "||") {
    return `draft:${a}`;
  }
  return "";
}
function vaultEntry(t, a) {
  const n = !!String(t.password || "").trim();
  const s = !!String(t.privateKey || "").trim();
  if (!n && !s) {
    return null;
  }
  const authType = n && s ? "mixed" : s ? "privateKey" : "password";
  const updatedAt =
    typeof t.updatedAt === "string" && t.updatedAt
      ? t.updatedAt
      : new Date(Number(t.updatedAt) || Date.now()).toISOString();
  return {
    authType,
    password: n ? String(t.password) : "",
    privateKey: s ? String(t.privateKey) : "",
    passphrase: s ? String(t.passphrase || "") : "",
    sid: String(t.sid || (a.startsWith("sid:") ? a.slice(4) : "")).trim(),
    draftFingerprint: String(
      t.draftFingerprint || (a.startsWith("draft:") ? a.slice(6) : ""),
    ).trim(),
    updatedAt,
  };
}
function toBase64(t) {
  let a = "";
  for (let n = 0; n < t.length; n += 1) {
    a += String.fromCharCode(t[n]);
  }
  return btoa(a);
}
function fromBase64(t) {
  const a = atob(t);
  const n = new Uint8Array(a.length);
  for (let s = 0; s < a.length; s += 1) {
    n[s] = a.charCodeAt(s);
  }
  return n;
}
const MIN_VAULT_PASSPHRASE = 6;
function cryptoSupport() {
  const t = typeof crypto !== "undefined" ? crypto : null;
  if (!t || typeof t.getRandomValues !== "function" || !t.subtle) {
    return {
      ok: false,
      reason: "当前浏览器或非 HTTPS 环境不支持本地加密保险箱",
    };
  }
  return {
    ok: true,
    reason: "",
  };
}
function requireCrypto() {
  const t = cryptoSupport();
  if (!t.ok) {
    throw new Error(t.reason);
  }
}
async function deriveKey(
  t,
  salt,
  iterations = KDF_PARAMS.iterations,
  hash = KDF_PARAMS.hash,
) {
  requireCrypto();
  const o = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(t),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash,
    },
    o,
    {
      name: "AES-GCM",
      length: 256,
    },
    false,
    ["encrypt", "decrypt"],
  );
}
let vaultSession = null;
const vaultListeners = new Set();
let vaultListening = false;
function notifyVault() {
  vaultListeners.forEach((t) => {
    try {
      t();
    } catch {}
  });
}
function ensureVaultListener() {
  if (!vaultListening) {
    vaultListening = true;
    if (
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function"
    ) {
      window.addEventListener("storage", (t) => {
        if (
          t.key === null ||
          t.key === VAULT_KEY ||
          t.key === LOCAL_VAULT_KEY
        ) {
          syncVaultSession();
          notifyVault();
        }
      });
    }
    if (
      typeof document !== "undefined" &&
      typeof document.addEventListener === "function"
    ) {
      document.addEventListener("ds:plugins-change", (t) => {
        const t_detail = t.detail;
        if (t_detail && t_detail["local-vault"] === false) {
          lockVault();
        }
      });
    }
  }
}
function subscribeVault(t) {
  ensureVaultListener();
  vaultListeners.add(t);
  return () => {
    vaultListeners.delete(t);
  };
}
function readVault() {
  if (typeof localStorage === "undefined") {
    return null;
  }
  const t = localStorage.getItem(VAULT_KEY);
  if (t) {
    try {
      const n = JSON.parse(t);
      if (n && n.version === 1 && typeof n.ciphertext === "string") {
        return {
          kind: "legacy",
          raw: t,
          parsed: n,
        };
      }
    } catch {}
  }
  const a = localStorage.getItem(LOCAL_VAULT_KEY);
  if (a) {
    try {
      const n = JSON.parse(a);
      if (n && n.v === 1 && typeof n.data === "string") {
        return {
          kind: "old",
          raw: a,
          parsed: n,
        };
      }
    } catch {}
  }
  return null;
}
function vaultRevision() {
  return readVault()?.raw ?? "";
}
function syncVaultSession() {
  if (!vaultSession) {
    return;
  }
  const t = vaultRevision();
  if (t !== vaultSession.revision) {
    vaultSession = null;
    if (!t) {
      clearUnlockKey();
    }
  }
}
function saveUnlockKey(t) {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(VAULT_UNLOCK_KEY, t);
    }
  } catch {}
}
function clearUnlockKey() {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(VAULT_UNLOCK_KEY);
    }
  } catch {}
}
async function decryptVault(t, a) {
  requireCrypto();
  const n = {};
  if (t.kind === "legacy") {
    const b = t.parsed;
    const h = await deriveKey(
      a,
      fromBase64(b.salt),
      Number(b.kdfParams?.iterations) || KDF_PARAMS.iterations,
      b.kdfParams?.hash || KDF_PARAMS.hash,
    );
    const N = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: fromBase64(b.iv),
      },
      h,
      fromBase64(b.ciphertext),
    );
    const S = JSON.parse(new TextDecoder().decode(N));
    const M = S?.entries && typeof S.entries === "object" ? S.entries : {};
    for (const [B, R] of Object.entries(M)) {
      const D = vaultEntry(R, B);
      if (D) {
        n[B] = D;
      }
    }
    return n;
  }
  const t_parsed = t.parsed;
  const o = await deriveKey(a, fromBase64(t_parsed.salt), 120000, "SHA-256");
  const f = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(t_parsed.iv),
    },
    o,
    fromBase64(t_parsed.data),
  );
  const c = JSON.parse(new TextDecoder().decode(f));
  for (const [b, h] of Object.entries(c || {})) {
    const N =
      b.startsWith("sid:") || b.startsWith("draft:") ? b : sidVaultKey(b);
    const S = N ? vaultEntry(h, N) : null;
    if (N && S) {
      n[N] = S;
    }
  }
  return n;
}
async function encryptVault(t, a) {
  requireCrypto();
  const updatedAt = new Date().toISOString();
  const s = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const f = await deriveKey(t, s);
  const c = {
    version: 1,
    entries: a,
    updatedAt,
  };
  const b = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
      },
      f,
      new TextEncoder().encode(JSON.stringify(c)),
    ),
  );
  const entriesMeta = Object.entries(a).map(([S, M]) => ({
    key: S,
    authType: M.authType || "password",
    sid: M.sid || "",
    draftFingerprint: M.draftFingerprint || "",
    updatedAt: typeof M.updatedAt === "string" ? M.updatedAt : updatedAt,
  }));
  const N = {
    version: 1,
    ciphertext: toBase64(b),
    salt: toBase64(s),
    iv: toBase64(iv),
    kdfParams: {
      ...KDF_PARAMS,
    },
    entriesMeta,
    updatedAt,
  };
  return JSON.stringify(N);
}
function writeVault(t, a) {
  if (vaultRevision() !== a) {
    vaultSession = null;
    notifyVault();
    throw new Error("本地保险箱已在其他窗口更新，请重新解锁");
  }
  localStorage.setItem(VAULT_KEY, t);
}
async function restoreVaultSession() {
  ensureVaultListener();
  syncVaultSession();
  if (vaultSession) {
    return true;
  }
  if (!cryptoSupport().ok || typeof sessionStorage === "undefined") {
    return false;
  }
  try {
    const t = sessionStorage.getItem(VAULT_UNLOCK_KEY);
    if (readVault()) {
      if (t) {
        await unlockVault(t);
        return true;
      }
      return false;
    }
    clearUnlockKey();
    return false;
  } catch {
    clearUnlockKey();
    return false;
  }
}
function vaultState() {
  ensureVaultListener();
  syncVaultSession();
  const t = cryptoSupport();
  const a = readVault();
  const n =
    a?.kind === "legacy" && Array.isArray(a.parsed.entriesMeta)
      ? a.parsed.entriesMeta.length
      : 0;
  return {
    exists: !!a,
    unlocked: !!vaultSession,
    count: vaultSession ? Object.keys(vaultSession.entries).length : n,
    supported: t.ok,
    supportReason: t.reason,
  };
}
function vaultKeysFor(t, a, n) {
  const s = t?.trim() ? sidVaultKey(t) : "";
  const o = a ? draftVaultKey(a) : "";
  if (s) {
    if (n?.allowDraftFallback && o) {
      return [s, o];
    }
    return [s];
  }
  if (o) {
    return [o];
  }
  return [];
}
function hasVaultEntry(t, a, n) {
  syncVaultSession();
  const s = vaultKeysFor(t, a, n);
  if (s.length === 0) {
    return false;
  }
  if (vaultSession) {
    return s.some((f) => !!vaultSession.entries[f]);
  }
  const o = readVault();
  if (o?.kind === "legacy") {
    const f = o.parsed.entriesMeta;
    if (Array.isArray(f)) {
      return s.some((c) => f.some((b) => b.key === c));
    }
  }
  return false;
}
function readVaultEntry(sid, ctx, n) {
  syncVaultSession();
  if (!vaultSession) {
    return null;
  }
  const s = vaultKeysFor(sid, ctx, n);
  for (const o of s) {
    const f = vaultSession.entries[o];
    if (f) {
      return f;
    }
  }
  return null;
}
async function unlockVault(t) {
  ensureVaultListener();
  requireCrypto();
  if (!t.trim()) {
    throw new Error("输入保险箱口令");
  }
  syncVaultSession();
  const a = readVault();
  if (!a) {
    if (t.length < MIN_VAULT_PASSPHRASE) {
      throw new Error(`口令至少 ${MIN_VAULT_PASSPHRASE} 个字符`);
    }
    const o = {};
    const f = await encryptVault(t, o);
    writeVault(f, "");
    vaultSession = {
      passphrase: t,
      entries: o,
      revision: f,
    };
    saveUnlockKey(t);
    notifyVault();
    return o;
  }
  const n = await decryptVault(a, t);
  let a_raw = a.raw;
  if (a.kind === "old") {
    const o = await encryptVault(t, n);
    writeVault(o, a.raw);
    a_raw = o;
    try {
      localStorage.removeItem(LOCAL_VAULT_KEY);
    } catch {}
  }
  vaultSession = {
    passphrase: t,
    entries: n,
    revision: a_raw,
  };
  saveUnlockKey(t);
  notifyVault();
  return n;
}
async function saveVaultEntry(t, a, n) {
  ensureVaultListener();
  requireCrypto();
  syncVaultSession();
  const s =
    a.sid && a.sid !== "draft"
      ? sidVaultKey(a.sid)
      : draftVaultKey(n || a) || sidVaultKey(a.sid || "draft");
  const o = vaultEntry(
    {
      ...a,
      draftFingerprint: s.startsWith("draft:")
        ? s.slice(6)
        : a.draftFingerprint,
      updatedAt: new Date().toISOString(),
    },
    s,
  );
  if (!o) {
    throw new Error("缺少 SSH 密码或私钥");
  }
  let f = readVault();
  let c = f?.raw ?? "";
  let b = "";
  let h = {};
  if (f) {
    if (vaultSession && vaultSession.revision === c) {
      if (t && t !== vaultSession.passphrase) {
        await decryptVault(f, t);
      }
      b = vaultSession.passphrase;
      h = {
        ...vaultSession.entries,
      };
    } else if (t.trim()) {
      h = await decryptVault(f, t);
      b = t;
      f = readVault();
      if (!f || f.raw !== c) {
        vaultSession = null;
        notifyVault();
        throw new Error("本地保险箱已在其他窗口更新，请重新解锁");
      }
    } else {
      if (!(await restoreVaultSession()) || !vaultSession) {
        throw new Error("本地保险箱已在其他窗口更新，请重新解锁");
      }
      c = vaultSession.revision;
      b = vaultSession.passphrase;
      h = {
        ...vaultSession.entries,
      };
    }
  } else {
    if (!t.trim()) {
      throw new Error("输入保险箱口令");
    }
    if (t.length < MIN_VAULT_PASSPHRASE) {
      throw new Error(`口令至少 ${MIN_VAULT_PASSPHRASE} 个字符`);
    }
    b = t;
    h = {};
  }
  const N = {
    ...h,
    [s]: o,
  };
  const S = await encryptVault(b, N);
  writeVault(S, c);
  if (f?.kind === "old") {
    try {
      localStorage.removeItem(LOCAL_VAULT_KEY);
    } catch {}
  }
  vaultSession = {
    passphrase: b,
    entries: N,
    revision: S,
  };
  saveUnlockKey(b);
  notifyVault();
}
async function deleteVaultEntry(sid, a, n) {
  if (!cryptoSupport().ok) {
    return false;
  }
  const s = readVault();
  if (!s) {
    return false;
  }
  const o =
    (a && a.trim() ? a : "") ||
    vaultSession?.passphrase ||
    (typeof sessionStorage !== "undefined" &&
      sessionStorage.getItem(VAULT_UNLOCK_KEY)) ||
    "";
  if (!o) {
    return false;
  }
  try {
    const f = await decryptVault(s, o);
    return vaultKeysFor(sid, n).some((b) => {
      const h = f[b];
      return !!(h && (h.password?.trim() || h.privateKey?.trim()));
    });
  } catch {
    return false;
  }
}
async function moveVaultEntry(t, sid) {
  if (
    !sid.trim() ||
    !cryptoSupport().ok ||
    (syncVaultSession(),
    !vaultSession && (!(await restoreVaultSession()) || !vaultSession))
  ) {
    return false;
  }
  const n = draftVaultKey(t);
  if (!n) {
    return false;
  }
  const s = vaultSession.entries[n];
  if (!s) {
    return false;
  }
  const o = sidVaultKey(sid);
  const { revision, passphrase } = vaultSession;
  const b = {
    ...vaultSession.entries,
  };
  b[o] = {
    ...s,
    sid: sid.trim(),
    updatedAt: new Date().toISOString(),
  };
  delete b[n];
  const h = await encryptVault(passphrase, b);
  try {
    writeVault(h, revision);
  } catch {
    return false;
  }
  vaultSession = {
    passphrase,
    entries: b,
    revision: h,
  };
  notifyVault();
  return true;
}
function lockVault() {
  vaultSession = null;
  clearUnlockKey();
  notifyVault();
}
function resetVault() {
  vaultSession = null;
  clearUnlockKey();
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(VAULT_KEY);
    localStorage.removeItem(LOCAL_VAULT_KEY);
  }
  notifyVault();
}
function exportVault() {
  return readVault()?.raw ?? null;
}
function importVault(t) {
  let a = null;
  try {
    a = JSON.parse(t);
  } catch {}
  const n =
    a &&
    a.version === 1 &&
    typeof a.salt === "string" &&
    typeof a.iv === "string" &&
    typeof a.ciphertext === "string";
  const s =
    a &&
    a.v === 1 &&
    typeof a.salt === "string" &&
    typeof a.iv === "string" &&
    typeof a.data === "string";
  if (!n && !s) {
    throw new Error("备份文件格式无效");
  }
  if (n) {
    localStorage.setItem(VAULT_KEY, JSON.stringify(a));
    try {
      localStorage.removeItem(LOCAL_VAULT_KEY);
    } catch {}
  } else {
    localStorage.setItem(LOCAL_VAULT_KEY, JSON.stringify(a));
  }
  vaultSession = null;
  clearUnlockKey();
  notifyVault();
}
const TRAFFIC_DIR_DESCS = {
  both: "入站 + 出站合计",
  out: "只计上行出站（多数商家按此计费）",
  in: "只计下行入站",
  max: "整期上下行各自累计后取较大值",
};
const TRAFFIC_DIR_LABELS = {
  both: "双向",
  out: "仅出站",
  in: "仅入站",
  max: "取较大",
};
const RESET_CYCLE_LABELS = {
  quarterly: "每季重置",
  yearly: "每年重置",
  two_yearly: "每两年重置",
  three_yearly: "每三年重置",
  one_time: "累计不重置",
};
const BILLING_CYCLE_OPTIONS = [
  {
    value: "monthly",
    label: "月付",
  },
  {
    value: "quarterly",
    label: "季付",
  },
  {
    value: "yearly",
    label: "年付",
  },
  {
    value: "one_time",
    label: "一次性",
  },
];
const RENEW_DELTAS = [
  {
    delta: "1m",
    label: "+1 月",
  },
  {
    delta: "3m",
    label: "+3 月",
  },
  {
    delta: "1y",
    label: "+1 年",
  },
  {
    delta: "2y",
    label: "+2 年",
  },
  {
    delta: "3y",
    label: "+3 年",
  },
];
const isMeteredBilling = (t) =>
  t === "paygo" || t === "tiered" || t === "package";
function trafficUsage(t) {
  if (!t) {
    return null;
  }
  const a = t.used_in ?? t.in;
  const n = t.used_out ?? t.out;
  const used = Number(t.used ?? 0);
  const limit = Number(t.limit ?? 0);
  const ratio =
    t.ratio != null && Number.isFinite(Number(t.ratio))
      ? Number(t.ratio)
      : limit > 0
        ? (used / limit) * 100
        : 0;
  return {
    used,
    limit,
    ratio,
    usedIn: a != null && Number.isFinite(Number(a)) ? Number(a) : null,
    usedOut: n != null && Number.isFinite(Number(n)) ? Number(n) : null,
    periodStart: Number(t.period_start ?? t.periodStart ?? 0) || 0,
    periodEnd: Number(t.period_end ?? t.periodEnd ?? 0) || 0,
    periodType: t.period_type || "",
    readState: t.readState || "ok",
    precision: t.precision ?? null,
  };
}
function formatCountdown(t) {
  if (t <= 0) {
    return "已到期";
  }
  const a = Math.floor(t / 86400);
  const n = Math.floor((t % 86400) / 3600);
  const s = Math.floor((t % 3600) / 60);
  if (a > 0) {
    return `${a} 天 ${n} 小时`;
  }
  if (n > 0) {
    return `${n} 小时 ${s} 分钟`;
  }
  return `${s} 分钟`;
}
function autoRenewStatus(t, a, missing = "") {
  if (!a) {
    return {
      tone: "neutral",
      label: "状态：未启用",
      countdown: "",
    };
  }
  if (missing) {
    return {
      tone: "warning",
      label: `缺少${missing}，不会自动续`,
      countdown: "",
    };
  }
  const n = String(t?.status || "").trim();
  const s = Number(t?.nextDecisionAt || 0);
  const o = String(t?.lastFailureReason || "").trim();
  if (n === "observing") {
    const f = Math.floor(Date.now() / 1000);
    return {
      tone: "warning",
      label: "状态：观察期",
      countdown:
        s > 0 ? `（${formatCountdown(s - f)} 后自动确认或标记失败）` : "",
    };
  }
  switch (n) {
    case "confirmed":
      return {
        tone: "success",
        label: "状态：已确认",
        countdown: "",
      };
    case "failed":
      return {
        tone: "danger",
        label: `状态：${o === "offline_at_expiry" ? "失败（到期离线）" : o === "offline_in_grace" ? "失败（宽限期离线）" : "失败"}`,
        countdown: "",
      };
    default:
      return {
        tone: "success",
        label: "状态：就绪",
        countdown: "",
      };
  }
}
function trafficReadHint(t) {
  if (!t || (t.readState === "ok" && t.precision?.state !== "pending")) {
    return null;
  }
  const n = {
    readState: t.readState,
    precision: t.precision,
  };
  const s = T_3.trafficPrimaryMessage(n);
  if (!s) {
    return null;
  }
  const o = T_3.trafficPrecisionCategory(n);
  let f = `${s}；暂不能校准`;
  switch (o) {
    case "offline_no_data":
      f = `${s}；恢复上线并上报本期流量前暂不能校准`;
      break;
    case "awaiting_report":
      f = `${s}；收到本期首次上报前暂不能校准`;
      break;
    case "data_error":
      f = `${s}；数据异常期间暂不能校准`;
      break;
    default:
      if (o === "time_zone_changed") {
        f = `${s}；保存前暂不能校准`;
      }
  }
  const c = T_3.trafficPrecisionTone(n);
  return {
    text: f,
    tone: c === "error" ? "danger" : c === "warning" ? "warning" : undefined,
  };
}
function formatResetTime(t, a, timeZone) {
  if (!t || !Number.isFinite(t) || t <= 0) {
    return "—";
  }
  if (a && timeZone) {
    try {
      const s = new Intl.DateTimeFormat("zh-CN", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(t * 1000));
      const o = (S) => s.find((M) => M.type === S)?.value || "";
      const f = o("year");
      const c = o("month");
      const b = o("day");
      const h = o("hour");
      const N = o("minute");
      if (f && c && b && h && N) {
        return `${f}-${c}-${b} ${h}:${N}`;
      }
    } catch {}
  }
  return formatTimestamp(t);
}
function calibrationInfo(t) {
  if (!t) {
    return null;
  }
  const a = (n) => {
    if (n != null && Number.isFinite(Number(n))) {
      return Number(n);
    }
    return null;
  };
  return {
    total: a(t.total_fee_cents ?? t.total_cents),
    base: a(t.base_fee_cents ?? t.base_cents),
    traffic: a(t.traffic_fee_cents ?? t.traffic_cents),
    adjustment: Number.isFinite(Number(t.adjustment_cents ?? 0))
      ? Number(t.adjustment_cents ?? 0)
      : 0,
  };
}
function formatTrafficLimit(t, trafficUnitBase) {
  if (t > 0) {
    if (t >= trafficUnitBase && t % trafficUnitBase === 0) {
      return `${t / trafficUnitBase} TB`;
    }
    return `${Number(t.toFixed(2))} GB`;
  }
  return "不限";
}
function parseResetTime(trafficResetTime) {
  const a = /^(\d{1,2}):(\d{2})$/.exec(trafficResetTime.trim());
  if (!a) {
    return null;
  }
  const n = Number(a[1]);
  const s = Number(a[2]);
  if (n >= 0 && n <= 23 && s >= 0 && s <= 59) {
    return n * 60 + s;
  }
  return null;
}
function sumAdjustments(t) {
  if (!Array.isArray(t)) {
    return null;
  }
  let a = 0;
  for (const n of t) {
    if (!n) {
      return null;
    }
    if (typeof n.signed_cents === "number" && Number.isFinite(n.signed_cents)) {
      a += n.signed_cents;
    } else if (
      n.type != null &&
      typeof n.amount_cents === "number" &&
      Number.isFinite(n.amount_cents)
    ) {
      const s = String(n.type).toLowerCase();
      if (s !== "credit" && s !== "debit") {
        return null;
      }
      a += s === "credit" ? -n.amount_cents : n.amount_cents;
    } else {
      return null;
    }
  }
  return a;
}
function BillingFields({
  mode,
  sid = "",
  values,
  merchants,
  affClickTotal = 0,
  savedCalibrationValue = 0,
  savedCalibrationDate = 0,
  savedTrafficUnitBase,
  savedTrafficDirection = "both",
  autoRenewRuntime = null,
  onChange,
  onServerChanged,
}) {
  const M = mode === "edit";
  const B = useRef(values.trafficUnitBase);
  const R = savedTrafficUnitBase ?? B.current;
  const [D, ne] = useState(null);
  const [U, j] = useState(null);
  const [Z, z] = useState(false);
  const [A, J] = useState(null);
  const [$, F] = useState(false);
  const [ge, Ae] = useState(false);
  const { confirm, dialog } = useConfirm();
  const [Q, T] = useState(() => {
    if (values.billingMode === "overage") {
      return "overage";
    }
    return "fixed";
  });
  const [se, y] = useState(() => {
    if (isMeteredBilling(values.billingMode)) {
      return values.billingMode;
    }
    return "paygo";
  });
  const [P, I] = useState(() => !!values.manualRateCNY.trim());
  const [ee, de] = useState(() => !!values.trafficResetTime.trim());
  const [H, ke] = useState(false);
  const [He, ye] = useState(false);
  const [l, Ve] = useState(false);
  const [K, Pe] = useState("");
  const [Ye, it] = useState(false);
  const [Je, Yt] = useState(false);
  const [E, ae] = useState({
    type: "credit",
    amount: "",
    reason: "",
    startDate: "",
    startTime: "",
    endDate: "",
    endTime: "",
  });
  const [pe, Ue] = useState({
    periodStart: 0,
    periodEnd: 0,
    periodType: "",
    initialStartDate: "",
    initialStartTime: "",
    initialEndDate: "",
    initialEndTime: "",
    available: true,
  });
  const Ie = useRef(false);
  const pt = useRef(null);
  const [nt, vn] = useState({
    currency: "",
    loading: false,
    rate: null,
    error: false,
  });
  const ut = isMeteredBilling(values.billingMode) ? "traffic" : "cycle";
  const Ke =
    values.currency === "CUSTOM"
      ? values.customCurrency.trim().toUpperCase() || "CNY"
      : values.currency || "CNY";
  const Xe = /^[A-Z]{3,5}$/.test(Ke) && Ke !== "CNY";
  const vt = values.trafficUnitBase === 1000 ? "GB" : "GiB";
  useEffect(() => {
    if (!Xe) {
      vn({
        currency: "",
        loading: false,
        rate: null,
        error: false,
      });
      return;
    }
    const abortController = new AbortController();
    vn({
      currency: Ke,
      loading: true,
      rate: null,
      error: false,
    });
    fetchExchangeRate(Ke, abortController.signal)
      .then((X) => {
        if (!abortController.signal.aborted) {
          vn({
            currency: Ke,
            loading: false,
            rate: X.rate,
            error: false,
          });
        }
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          vn({
            currency: Ke,
            loading: false,
            rate: null,
            error: true,
          });
        }
      });
    return () => abortController.abort();
  }, [Ke, Xe]);
  const mt = useMemo(() => {
    const m = Number(values.manualRateCNY);
    if (values.manualRateCNY.trim() !== "" && Number.isFinite(m) && m > 0) {
      return {
        rate: m,
        source: "manual",
      };
    }
    if (nt.currency === Ke && nt.rate && nt.rate > 0) {
      return {
        rate: nt.rate,
        source: "auto",
      };
    }
    return null;
  }, [Ke, nt.currency, nt.rate, values.manualRateCNY]);
  const kt = useMemo(() => {
    const m =
      ut === "cycle"
        ? values.price
        : values.billingMode === "paygo"
          ? values.paygoPrice
          : "";
    const X = Number(m);
    if (m.trim() !== "" && Number.isFinite(X) && X > 0) {
      return X;
    }
    return null;
  }, [ut, values.billingMode, values.paygoPrice, values.price]);
  const Ge = useMemo(() => {
    const m = Number(values.trafficLimit);
    if (!Number.isFinite(m) || m <= 0) {
      return 0;
    }
    if (values.trafficLimitUnit === "TB") {
      return m * values.trafficUnitBase;
    }
    return m;
  }, [values.trafficLimit, values.trafficLimitUnit, values.trafficUnitBase]);
  const bn = useCallback(() => {
    const values_trafficUnitBase = values.trafficUnitBase;
    const X = {
      resetDay: Math.min(
        31,
        Math.max(1, Math.trunc(Number(values.trafficResetDay) || 1)),
      ),
      limit:
        Ge > 0
          ? Math.round(
              Ge *
                values_trafficUnitBase *
                values_trafficUnitBase *
                values_trafficUnitBase,
            )
          : 0,
      direction: values.trafficDirection,
      billing_cycle: values.cycle,
      traffic_cycle_source:
        values.trafficRule === "follow" ? "billing" : "traffic",
      traffic_cycle:
        values.trafficRule === "follow"
          ? values.cycle
          : values.trafficRule === "monthly"
            ? "monthly"
            : values.trafficCycle,
    };
    if (values.cycle === "custom" && Number(values.periodDays) > 0) {
      X.billing_period_days = Math.trunc(Number(values.periodDays));
    }
    if (values.expireDate) {
      const Ce = dateToTs(values.expireDate, true);
      if (Ce) {
        X.expire_time = Ce;
        X.renew_day = values.renewDay;
      }
    } else {
      X.expire_time = 0;
    }
    if (
      values.trafficRule === "monthly" ||
      (values.trafficRule === "follow" && values.cycle === "monthly")
    ) {
      X.resetMinute = parseResetTime(values.trafficResetTime);
    } else if (
      values.trafficRule === "independent" &&
      (values.trafficCycle === "custom" &&
        Number(values.trafficPeriodDays) > 0 &&
        (X.traffic_period_days = Math.trunc(Number(values.trafficPeriodDays))),
      values.trafficAnchorDate)
    ) {
      const Ce = dateToTs(values.trafficAnchorDate, false);
      if (Ce) {
        X.traffic_anchor_time = Ce;
      }
    }
    if (values.trafficCalibrationGb.trim() !== "") {
      const Ce = Number(values.trafficCalibrationGb);
      if (Number.isFinite(Ce) && Ce >= 0) {
        X.calibration_mode = "override";
        X.calibration_value = Math.round(
          Ce *
            values_trafficUnitBase *
            values_trafficUnitBase *
            values_trafficUnitBase,
        );
      }
    }
    return X;
  }, [
    Ge,
    values.cycle,
    values.expireDate,
    values.renewDay,
    values.periodDays,
    values.trafficAnchorDate,
    values.trafficCalibrationGb,
    values.trafficCycle,
    values.trafficDirection,
    values.trafficPeriodDays,
    values.trafficResetDay,
    values.trafficResetTime,
    values.trafficRule,
    values.trafficUnitBase,
  ]);
  const O = useCallback((m, X = false) => {
    const Ce = m?.summary?.available !== false;
    const periodStart = Number(m?.summary?.period_start || 0);
    const periodEnd = Number(m?.summary?.period_end || 0);
    const dt = Ce && periodStart > 0 ? dateKeyOf(periodStart) : "";
    const Tt = Ce && periodStart > 0 ? timeOfDay(periodStart) : "";
    const bt = Ce && periodEnd > 0 ? dateKeyOf(periodEnd) : "";
    const _t = Ce && periodEnd > 0 ? timeOfDay(periodEnd) : "";
    Ue({
      periodStart,
      periodEnd,
      periodType: String(m?.summary?.period_type || "").toLowerCase(),
      initialStartDate: dt,
      initialStartTime: Tt,
      initialEndDate: bt,
      initialEndTime: _t,
      available: Ce,
    });
    if (X || !Ie.current) {
      ae((le) => ({
        ...le,
        startDate: dt,
        startTime: Tt,
        endDate: bt,
        endTime: _t,
      }));
      Ie.current = false;
    }
  }, []);
  const ve = useCallback(async () => {
    if (!(!M || !sid)) {
      fetchTrafficPreview(sid, {})
        .then(ne)
        .catch(() => ne(null));
      z(true);
      J(null);
      fetchBillingSummary(sid)
        .then((m) => {
          j(m);
          J(null);
          O(m, false);
        })
        .catch((m) => {
          j(null);
          const isUnavailable409 = m instanceof H_1 && m.status === 409;
          const Ce = m instanceof H_1 ? m.payload : null;
          const ce =
            Ce && typeof Ce === "object" && typeof Ce.data === "string"
              ? String(Ce.data).trim()
              : "";
          const Oe = d_2(m, "读取账单摘要", {
            read: true,
            method: "GET",
            object: "账单摘要",
          });
          J({
            message: ce || Oe.message || "账单参考摘要加载失败",
            isUnavailable409,
          });
          O(null, false);
        })
        .finally(() => {
          z(false);
        });
    }
  }, [M, sid, O]);
  useEffect(() => {
    ve();
  }, [ve]);
  const De = useMemo(
    () =>
      JSON.stringify([
        values.trafficLimit,
        values.trafficLimitUnit,
        values.trafficUnitBase,
        values.trafficDirection,
        values.trafficRule,
        values.trafficResetDay,
        values.trafficResetTime,
        values.trafficCycle,
        values.trafficPeriodDays,
        values.trafficAnchorDate,
        values.trafficCalibrationGb,
        values.cycle,
        values.periodDays,
        values.expireDate,
      ]),
    [
      values.cycle,
      values.expireDate,
      values.periodDays,
      values.trafficAnchorDate,
      values.trafficCalibrationGb,
      values.trafficCycle,
      values.trafficDirection,
      values.trafficLimit,
      values.trafficLimitUnit,
      values.trafficPeriodDays,
      values.trafficResetDay,
      values.trafficResetTime,
      values.trafficRule,
      values.trafficUnitBase,
    ],
  );
  const lt = useRef(false);
  useEffect(() => {
    if (!(!M || !sid)) {
      if (!lt.current) {
        lt.current = true;
        return;
      }
      if (pt.current !== null) {
        window.clearTimeout(pt.current);
      }
      pt.current = window.setTimeout(() => {
        fetchTrafficPreview(sid, bn())
          .then(ne)
          .catch(() => ne((old) => (old ? { ...old, preview: null } : old))); // 没算出来就不显示「保存后」，免得还是按旧设置算的
      }, 350);
      return () => {
        if (pt.current !== null) {
          window.clearTimeout(pt.current);
          pt.current = null;
        }
      };
    }
  }, [M, sid, De, bn]);
  const gt = (m) => {
    if (m !== ut) {
      onChange({
        billingMode: m === "traffic" ? se : Q,
      });
    }
  };
  const It = (billingMode) => {
    if (isMeteredBilling(billingMode)) {
      y(billingMode);
    } else {
      T(billingMode);
    }
    onChange({
      billingMode,
    });
  };
  const tn = async () => {
    if (!(!sid || $)) {
      F(true);
      try {
        if (
          (
            await runWithToast(() => clearCalibration(sid), {
              action: "清除校准",
              successMessage: "已清除本期流量校准",
            })
          ).ok
        ) {
          onChange({
            trafficCalibrationGb: "",
          });
          await ve();
          onServerChanged?.();
        }
      } finally {
        F(false);
      }
    }
  };
  const jn = async () => {
    if (!(
      !sid ||
      ge ||
      !(await confirm({
        title: "重置当期流量基线？",
        message:
          "将以当前累计字节作为新起点，本期上下行已用流量立即归零并清除本期校准。历史流量统计、日归档与账单记录保留，下个自然周期仍按原重置规则清零。",
        confirmLabel: "重置基线",
        cancelLabel: "取消",
        tone: "danger",
      }))
    )) {
      Ae(true);
      try {
        if (
          (
            await runWithToast(() => resetTrafficPeriod(sid), {
              action: "重置当期流量基线",
              successMessage: "已重置当期流量基线",
            })
          ).ok
        ) {
          onChange({
            trafficCalibrationGb: "",
          });
          await ve();
          onServerChanged?.();
        }
      } finally {
        Ae(false);
      }
    }
  };
  const Pt = async () => {
    if (!sid || Je) {
      return;
    }
    const amount = Number(E.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      n_2("输入大于 0 的调整金额", "warning");
      return;
    }
    const X =
      E.startDate === pe.initialStartDate &&
      E.startTime === pe.initialStartTime;
    const Ce =
      E.endDate === pe.initialEndDate && E.endTime === pe.initialEndTime;
    const ce =
      pe.periodType === "one_time" ||
      (U?.summary?.period_type || "").toLowerCase() === "one_time";
    let period_start;
    if (X && pe.periodStart > 0) {
      period_start = pe.periodStart;
    } else if (E.startDate.trim()) {
      const je = dateTimeToTs(E.startDate, E.startTime, false);
      if (!je) {
        return void n_2("账期开始时间格式不正确", "warning");
      }
      period_start = je;
    } else {
      if (ce) {
        period_start = pe.periodStart || 0;
      }
    }
    let period_end;
    if (Ce && pe.periodEnd > 0) {
      period_end = pe.periodEnd;
    } else if (E.endDate.trim()) {
      const je = dateTimeToTs(E.endDate, E.endTime, true);
      if (!je) {
        return void n_2("账期结束时间格式不正确", "warning");
      }
      period_end = je;
    } else {
      if (ce) {
        period_end = pe.periodEnd || 0;
      }
    }
    if (period_start && period_end && period_end < period_start) {
      return void n_2("账期结束时间必须晚于开始时间", "warning");
    }
    const Tt = calibrationInfo(U?.summary ?? null)?.adjustment ?? 0;
    const bt = String(U?.summary?.currency || Ke)
      .trim()
      .toUpperCase();
    const _t = Math.round(amount * 100);
    const le = E.type === "credit" ? -_t : _t;
    let ht;
    const Nt = (je) => {
      if (
        !je ||
        (ht != null && je.id != null && String(je.id) !== String(ht)) ||
        (je.type != null && String(je.type).toLowerCase() !== E.type) ||
        (je.amount_cents != null && Number(je.amount_cents) !== _t) ||
        (je.signed_cents != null && Number(je.signed_cents) !== le)
      ) {
        return false;
      }
      if (ht != null && je.id != null) {
        return true;
      }
      return je.type != null && je.amount_cents != null;
    };
    Yt(true);
    try {
      const je = await addBillingAdjustment(sid, {
        type: E.type,
        amount,
        currency: bt,
        reason: E.reason.trim() || undefined,
        period_start,
        period_end,
      });
      ht = je.id;
      const Nn =
        typeof je.period_start === "number"
          ? je.period_start
          : (period_start ?? pe.periodStart);
      const un =
        typeof je.period_end === "number"
          ? je.period_end
          : (period_end ?? pe.periodEnd);
      const ga =
        pe.available &&
        (pe.periodStart > 0 || pe.periodEnd > 0 || ce) &&
        Nn === pe.periodStart &&
        un === pe.periodEnd;
      ae((at) => ({
        ...at,
        amount: "",
        reason: "",
      }));
      Ie.current = false;
      it(false);
      let Zt = null;
      let ha = false;
      try {
        Zt = await fetchBillingSummary(sid);
        j(Zt);
        O(Zt, true);
      } catch {
        ha = true;
      }
      fetchTrafficPreview(sid, {})
        .then(ne)
        .catch(() => {});
      const va = Number(Zt?.summary?.period_start || 0);
      const Pa = Number(Zt?.summary?.period_end || 0);
      const ba =
        String(Zt?.summary?.period_type || "").toLowerCase() === "one_time";
      const Ze =
        !ha &&
        Zt?.summary?.available !== false &&
        (va > 0 || Pa > 0 || ba) &&
        Nn === va &&
        un === Pa;
      if (ga || Ze) {
        if (ha) {
          n_2("账单调整已提交，但回查本期摘要失败，请刷新确认", "warning");
        } else {
          const at = Nn === va && un === Pa;
          const Mt = calibrationInfo(Zt?.summary ?? null)?.adjustment;
          const Dn = Zt?.summary?.details?.adjustments?.applied;
          const zn = Zt?.summary?.details?.adjustments?.skipped;
          const an =
            ht != null &&
            Array.isArray(zn) &&
            zn.some(
              (yt) =>
                yt !== null &&
                typeof yt === "object" &&
                "id" in yt &&
                String(yt.id) === String(ht),
            );
          const Fn = Array.isArray(Dn) && Dn.some(Nt);
          const An = sumAdjustments(Dn);
          if (an) {
            n_2(
              "账单调整已写入，但因币种或参数不匹配未计入本期摘要",
              "warning",
            );
          } else if (Zt?.summary?.total_fee_cents == null) {
            n_2("已记入，填写价格后才会算进合计", "success");
          } else if (
            at &&
            ((Fn &&
              (typeof Mt !== "number" ||
                (typeof Mt === "number" &&
                  (An !== null ? Mt === An : Mt !== Tt)))) ||
              (!Array.isArray(Dn) && typeof Mt === "number" && Mt === Tt + le))
          ) {
            n_2(
              ce || ba ? "已记入一次性账单调整" : "已记入本期账单调整",
              "success",
            );
          } else {
            n_2(
              "账单调整已提交，但本期摘要未见计入变动，请核对账期边界后刷新确认",
              "warning",
            );
          }
        }
      } else {
        try {
          const at = await fetchBillingHistory(sid, Nn, un);
          const Mt =
            (typeof at.period_start !== "number" || at.period_start === Nn) &&
            (typeof at.period_end !== "number" || at.period_end === un);
          const Dn =
            !at.currency || String(at.currency).trim().toUpperCase() === bt;
          const zn =
            ht != null && Array.isArray(at.skipped)
              ? at.skipped.find(
                  (yt) => yt && yt.id != null && String(yt.id) === String(ht),
                )
              : undefined;
          const an = at.items.some((yt) => {
            if (
              !yt ||
              (ht != null && yt.id != null && String(yt.id) !== String(ht))
            ) {
              return false;
            }
            const aa = String(yt.currency || at.currency || bt)
              .trim()
              .toUpperCase();
            return (
              String(yt.type || "").toLowerCase() === E.type &&
              Number(yt.amount_cents) === _t &&
              aa === bt
            );
          });
          const Fn = Array.isArray(at.applied) && at.applied.some(Nt);
          const An = sumAdjustments(at.applied);
          const Oa =
            typeof at.adjustment_cents === "number" &&
            Number.isFinite(at.adjustment_cents) &&
            An !== null &&
            at.adjustment_cents === An;
          if (zn) {
            n_2(
              "账单调整已写入，但因币种或参数不匹配未计入目标账期汇总",
              "warning",
            );
          } else if (Mt && Dn && an && Fn && Oa) {
            n_2("已记入指定账期的账单调整", "success");
          } else if (an) {
            n_2(
              "账单调整已写入目标账期，但汇总金额未确认计入该笔调整，请核对账期与币种后刷新确认",
              "warning",
            );
          } else {
            n_2(
              "账单调整已提交，但未在目标账期查到入账记录，请核对账期边界",
              "warning",
            );
          }
        } catch {
          n_2("账单调整已提交，但回查目标账期失败，请刷新确认", "warning");
        }
      }
    } catch (error) {
      const Nn = d_2(error, "添加账单调整", {
        method: "POST",
      });
      if (Nn.message) {
        n_2(Nn.message, "error");
      }
    } finally {
      Yt(false);
    }
  };
  const _n =
    values.trafficRule === "monthly" ||
    (values.trafficRule === "follow" && values.cycle === "monthly");
  const Y = Math.min(
    31,
    Math.max(1, Math.trunc(Number(values.trafficResetDay) || 1)),
  );
  const Se = Ge > 0 || values.billingMode === "overage" || H;
  const fillDate = M ? "" : autoExpireDate(values);
  const Ee = useMemo(
    () => expireStatus(values.expireDate),
    [values.expireDate],
  );
  const ct = useMemo(() => {
    let priceMain = "未填周期价格";
    let priceSub = "";
    if (ut === "cycle") {
      const bt = Number(values.price);
      if (Number.isFinite(bt) && bt > 0) {
        priceMain =
          values.cycle === "one_time"
            ? `${formatPrice(bt, Ke)} · 一次性买断`
            : `${formatPrice(bt, Ke)} / ${cycleShortLabel(values.cycle, values.periodDays)}`;
        const _t = Number(values.manualRateCNY);
        if (Xe && Number.isFinite(_t) && _t > 0) {
          priceSub = `≈ ${formatPrice(Number((bt * _t).toFixed(2)), "CNY")}`;
        }
      }
    } else if (values.billingMode === "paygo") {
      const bt = Number(values.paygoPrice);
      priceMain =
        Number.isFinite(bt) && bt > 0
          ? `${formatPrice(bt, Ke)} / ${vt} · 按量计费`
          : "按量计费 · 待填单价";
    } else if (values.billingMode === "tiered") {
      priceMain =
        values.tieredRows.length > 0
          ? `阶梯累进 · ${values.tieredRows.length} 档（${Ke}）`
          : `阶梯累进 · 待填档位（${Ke}）`;
    } else {
      const bt = values.packageRows[0];
      if (bt && Number(bt.sizeGb) > 0 && Number(bt.price) > 0) {
        priceMain = `流量包 · ${bt.sizeGb} ${vt} / ${formatPrice(Number(bt.price), Ke)}`;
        priceSub = values.packageAutoRenew ? "用完自动续购" : "不自动续购";
      } else {
        priceMain = `流量包 · 待填规格（${Ke}）`;
      }
    }
    const Ce = _n
      ? `${values.trafficRule === "follow" ? "随月账单 · " : ""}每月 ${Y} 日${values.trafficResetTime ? ` ${values.trafficResetTime}` : ""} 清零`
      : values.trafficRule === "follow"
        ? values.cycle === "one_time"
          ? "累计不重置"
          : values.cycle === "custom"
            ? `随每 ${values.periodDays || "N"} 天账期清零`
            : "跟随账单周期清零"
        : values.trafficCycle === "custom"
          ? `每 ${values.trafficPeriodDays || "N"} 天重置`
          : RESET_CYCLE_LABELS[values.trafficCycle] || "按设定周期重置";
    const ce = TRAFFIC_DIR_LABELS[values.trafficDirection] || "双向";
    const trafficMain =
      Ge > 0
        ? `${formatTrafficLimit(Ge, values.trafficUnitBase)} · ${ce} · ${Ce}`
        : `不限流量 · ${ce}`;
    const overageSub =
      values.billingMode === "overage"
        ? Number.isFinite(Number(values.overagePrice)) &&
          Number(values.overagePrice) > 0
          ? `超出 ${formatPrice(Number(values.overagePrice), Ke)} / ${vt}`
          : "超出按量加收（待填单价）"
        : "";
    let expireText =
      values.cycle === "one_time" && !values.expireDate
        ? "长期有效（买断）"
        : fillDate
          ? `${fillDate} 到期（保存时自动填）`
          : "长期有效";
    if (Ee.days !== null) {
      expireText =
        Ee.days < 0
          ? `${values.expireDate} 已过期 ${-Ee.days} 天`
          : Ee.days === 0
            ? `${values.expireDate} 今天到期`
            : `${values.expireDate} 到期（剩 ${Ee.days} 天）`;
      if (values.autoRenew && values.cycle !== "one_time") {
        expireText += " · 自动续期";
      }
    }
    return {
      priceMain,
      priceSub,
      trafficMain,
      overageSub,
      expireText,
    };
  }, [
    Ke,
    ut,
    _n,
    Ee.days,
    fillDate,
    vt,
    Xe,
    Ge,
    Y,
    values.autoRenew,
    values.billingMode,
    values.cycle,
    values.expireDate,
    values.manualRateCNY,
    values.overagePrice,
    values.packageAutoRenew,
    values.packageRows,
    values.paygoPrice,
    values.periodDays,
    values.price,
    values.tieredRows.length,
    values.trafficCycle,
    values.trafficDirection,
    values.trafficPeriodDays,
    values.trafficResetTime,
    values.trafficRule,
    values.trafficUnitBase,
  ]);
  const yn = useMemo(() => {
    if (!M) {
      if (values.startDate) {
        return `起算日 ${values.startDate}`;
      }
      return "未设置";
    }
    const m = merchants.find((Ce) => String(Ce.id) === values.merchantId);
    const X = [
      m ? `商家：${m.name}` : "未绑定商家",
      values.affPublic
        ? `公开购买入口${affClickTotal > 0 ? `（点击 ${affClickTotal}）` : ""}`
        : "购买入口已隐藏",
    ];
    if (values.startDate) {
      X.push(`起算日 ${values.startDate}`);
    }
    return X.join(" · ");
  }, [
    affClickTotal,
    M,
    merchants,
    values.affPublic,
    values.merchantId,
    values.startDate,
  ]);
  const ie = useMemo(() => trafficUsage(D?.current), [D?.current]);
  const We = useMemo(() => trafficUsage(D?.preview), [D?.preview]);
  const ft = U?.summary ?? null;
  const Sn = useMemo(() => calibrationInfo(ft), [ft]);
  const En = String(ft?.currency || Ke).toUpperCase();
  const dn = ft?.traffic_precision?.mode === "custom";
  const nn = ft?.traffic_precision?.time_zone || "";
  const qn = useMemo(
    () =>
      autoRenewStatus(
        autoRenewRuntime ?? U?.billing,
        values.autoRenew && values.cycle !== "one_time",
        !values.expireDate.trim() && !fillDate
          ? "到期时间"
          : values.cycle === "custom" && !(Number(values.periodDays) >= 1)
            ? "周期天数"
            : "",
      ),
    [
      autoRenewRuntime,
      U?.billing,
      fillDate,
      values.autoRenew,
      values.cycle,
      values.expireDate,
      values.periodDays,
    ],
  );
  const Da = useMemo(() => {
    if (isMeteredBilling(values.billingMode)) {
      return true;
    }
    const m = Number(values.price);
    return Number.isFinite(m) && m > 0;
  }, [values.billingMode, values.price]);
  const wn = useMemo(() => {
    let m = "流量周期 —";
    if (ie?.periodType === "one_time") {
      m = "流量周期：累计（不重置）";
    } else if (ie && ie.periodStart > 0 && ie.periodEnd > 0) {
      m = `流量周期 ${formatPeriod(ie.periodStart, ie.periodEnd)}`;
    }
    if (!ie) {
      return {
        text: m,
        tone: undefined,
      };
    }
    if (!(
      !(ie.readState === "ok") ||
      ie.precision?.state === "pending" ||
      ie.precision?.boundary_quality === "degraded"
    )) {
      return {
        text: m,
        tone: undefined,
      };
    }
    const ce = {
      readState: ie.readState,
      precision: ie.precision,
    };
    const Oe = T_3.trafficPrimaryMessage(ce);
    const dt = T_3.trafficPrecisionTone(ce);
    const tone =
      dt === "error" ? "danger" : dt === "warning" ? "warning" : undefined;
    return {
      text: Oe ? `${m} · ${Oe}` : m,
      tone,
    };
  }, [ie]);
  const Dt = useMemo(() => trafficReadHint(We ?? ie), [We, ie]);
  const Wt = useMemo(() => {
    if (ft && ft.available === false) {
      const m = {
        readState:
          ft.traffic_precision?.category === "data_error" ? "error" : "no_data",
        precision: ft.traffic_precision || null,
      };
      const Ce =
        T_3.trafficPrimaryMessage(m) ||
        (ft.reason === "missing_data"
          ? "账单摘要数据不足"
          : "本期流量暂不可用");
      const ce = T_3.trafficPrecisionTone(m);
      return {
        text: `${Ce}，暂不能调整当前账单；历史调整需填写完整的起止时间及对应时区`,
        tone:
          ce === "error" ? "danger" : ce === "warning" ? "warning" : undefined,
      };
    }
    if (A?.isUnavailable409) {
      const m =
        ie && (ie.readState !== "ok" || ie.precision?.state === "pending")
          ? {
              readState: ie.readState,
              precision: ie.precision,
            }
          : null;
      const X = m ? T_3.trafficPrimaryMessage(m) : "";
      const Ce = m ? T_3.trafficPrecisionTone(m) : null;
      return {
        text: `${X || A.message || "本期流量暂不可用"}，暂不能调整当前账单；历史调整需填写完整的起止时间及对应时区`,
        tone:
          Ce === "error" ? "danger" : Ce === "warning" ? "warning" : undefined,
      };
    }
    if (A) {
      return {
        text: A.message || "账单参考摘要加载失败",
        tone: "danger",
      };
    }
    return null;
  }, [A, ie, ft]);
  const Un = useMemo(() => {
    if (
      ft?.available === false ||
      ft?.traffic_precision?.boundary_quality !== "degraded"
    ) {
      return "";
    }
    return `流量${ft.traffic_precision.message || T_3.PRECISION_FALLBACK_LABELS["boundary-estimated"] || "部分时段未统计"}，金额仅供参考`;
  }, [ft]);
  const xt = useMemo(() => {
    const merchantGb = Number(K);
    if (
      !ie ||
      ie.usedIn === null ||
      ie.usedOut === null ||
      K.trim() === "" ||
      !Number.isFinite(merchantGb) ||
      merchantGb < 0
    ) {
      return null;
    }
    return trafficSummary({
      usedInBytes: ie.usedIn,
      usedOutBytes: ie.usedOut,
      merchantGb,
      unitBase: values.trafficUnitBase,
      currentDirection: values.trafficDirection,
    });
  }, [ie, K, values.trafficDirection, values.trafficUnitBase]);
  const La = useMemo(() => {
    if (
      !ie ||
      !We ||
      We.readState !== "ok" ||
      (ie.used === We.used &&
        ie.limit === We.limit &&
        ie.periodStart === We.periodStart &&
        ie.periodEnd === We.periodEnd)
    ) {
      return "";
    }
    const m = We.used - ie.used;
    const X =
      m !== 0
        ? `（${m > 0 ? "+" : "-"}${formatBytes(Math.abs(m), values.trafficUnitBase)}）`
        : "";
    const Ce =
      We.limit > 0 ? ` / ${formatBytes(We.limit, values.trafficUnitBase)}` : "";
    const ce =
      We.periodType === "one_time"
        ? "累计（不重置）"
        : We.periodStart > 0 && We.periodEnd > 0
          ? formatPeriod(We.periodStart, We.periodEnd)
          : "—";
    const Oe = We.limit > 0 && We.used > We.limit ? "，超出上限" : "";
    return `保存后：已用 ${formatBytes(We.used, values.trafficUnitBase)}${Ce}${X} · 流量周期 ${ce}${Oe}`;
  }, [ie, We, values.trafficUnitBase]);
  const Yn = ["two_yearly", "three_yearly", "custom"].includes(values.cycle);
  const xn = (m) => {
    if (m <= 0) {
      return onChange({
        trafficLimit: "",
        trafficLimitUnit: "GB",
      });
    }
    const values_trafficUnitBase = values.trafficUnitBase;
    onChange(
      m >= values_trafficUnitBase && m % values_trafficUnitBase === 0
        ? {
            trafficLimit: String(m / values_trafficUnitBase),
            trafficLimitUnit: "TB",
          }
        : {
            trafficLimit: String(m),
            trafficLimitUnit: "GB",
          },
    );
  };
  const Ia =
    Ge <= 0
      ? "不限流量"
      : values.trafficLimitUnit === "TB"
        ? `折合 ${Ge.toLocaleString("zh-CN")} GB`
        : `配额 ${formatTrafficLimit(Ge, values.trafficUnitBase)}`;
  const Cn =
    ut === "cycle"
      ? "每期价格"
      : values.billingMode === "paygo"
        ? "按量单价"
        : "结算币种";
  const Aa =
    values.currency === "CUSTOM"
      ? "3–5 位字母代码"
      : ut === "cycle"
        ? "不含税参考价"
        : values.billingMode === "paygo"
          ? "无固定月租"
          : values.billingMode === "tiered"
            ? "各档单价共用"
            : "流量包计价币种";
  const Wn = useMemo(() => {
    if (values.trafficRule !== "follow" || values.cycle === "monthly") {
      return "";
    }
    if (values.cycle === "one_time") {
      return "跟随一次性账单：流量累计统计，不自动清零";
    }
    const m = cycleLabel(values.cycle, values.periodDays);
    if (values.expireDate) {
      return `跟随${m}：以到期日 ${values.expireDate} 为边界，每期清零`;
    }
    return `跟随${m}需先填「到期时间」确定每期边界；未填时暂按月统计`;
  }, [values.cycle, values.expireDate, values.periodDays, values.trafficRule]);
  const Gt = useMemo(
    () => [
      ...CURRENCIES.map((m) => ({
        value: m.code,
        label: `${m.symbol} ${m.code}`,
        description: m.label,
      })),
      {
        value: "CUSTOM",
        label: "自定义",
        description: "填写 3–5 位字母代码",
      },
    ],
    [],
  );
  const $n =
    savedCalibrationValue !== 0 && ie && savedCalibrationDate >= ie.periodStart;
  const Zn =
    ie && ie.readState === "ok"
      ? `${Math.min(100, Math.max(0, ie.ratio)).toFixed(1)}%`
      : "0%";
  return (
    <div className="flex flex-col gap-4">
      <Card
        title="套餐与流量"
        icon="receipt"
        actions={
          <SegmentedControl
            size="sm"
            ariaLabel="计费方式"
            value={ut}
            onChange={gt}
            options={[
              {
                value: "cycle",
                label: "按周期付费",
              },
              {
                value: "traffic",
                label: "按流量计费",
              },
            ]}
          />
        }
      >
        <div className="flex flex-col gap-4">
          <div className="srv-billing-receipt" aria-live="polite">
            <span className="flex flex-wrap items-baseline gap-1.5">
              <strong className="srv-receipt-strong">{ct.priceMain}</strong>
              {ct.priceSub ? (
                <span className="srv-muted-note">{ct.priceSub}</span>
              ) : null}
            </span>
            <span className="srv-receipt-sep" aria-hidden="true" />
            <span className="flex flex-wrap items-baseline gap-1.5">
              <strong className="srv-receipt-strong">{ct.trafficMain}</strong>
              {ct.overageSub ? (
                <span className="srv-muted-note">{ct.overageSub}</span>
              ) : null}
            </span>
            <span className="srv-receipt-sep" aria-hidden="true" />
            <span className="flex flex-wrap items-center gap-1.5">
              {Ee.days !== null ? (
                <span
                  className="srv-dot"
                  data-tone={Ee.tone}
                  aria-hidden="true"
                />
              ) : null}
              <span>{ct.expireText}</span>
            </span>
          </div>
          {
            <div className="srv-billing-section flex flex-col gap-4">
              {ut === "traffic" ? (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <SegmentedControl
                    size="sm"
                    ariaLabel="按流量计费方式"
                    value={values.billingMode}
                    onChange={It}
                    options={[
                      {
                        value: "paygo",
                        label: "按单价（按量）",
                      },
                      {
                        value: "tiered",
                        label: "阶梯累进",
                      },
                      {
                        value: "package",
                        label: "流量包",
                      },
                    ]}
                  />
                  <span className="srv-muted-note">
                    有固定月租、只对超出配额加收：
                    <button
                      type="button"
                      className="srv-text-link"
                      onClick={() => {
                        ke(true);
                        It("overage");
                      }}
                    >
                      改用按周期付费 + 超量加收
                    </button>
                  </span>
                </div>
              ) : null}
              <div className="srv-form-grid-3">
                <FormField
                  label={Cn}
                  htmlFor={
                    ut === "cycle"
                      ? "srv-billing-price"
                      : "srv-billing-paygo-price"
                  }
                  labelAction={<span className="srv-muted-note">{Aa}</span>}
                >
                  <div className="flex flex-col gap-2">
                    <div className="srv-compound-group">
                      <Select
                        id="srv-billing-currency"
                        className="srv-compound-currency"
                        ariaLabel="结算币种"
                        popoverMinWidth={168}
                        value={values.currency}
                        onChange={(m) =>
                          onChange({
                            currency: m,
                          })
                        }
                        options={Gt}
                      />
                      {values.currency === "CUSTOM" ? (
                        <Input
                          id="srv-billing-currency-custom"
                          maxLength={5}
                          className="srv-compound-code"
                          value={values.customCurrency}
                          placeholder="AUD"
                          aria-label="自定义币种代码"
                          onChange={(m) =>
                            onChange({
                              customCurrency: m.target.value.toUpperCase(),
                            })
                          }
                        />
                      ) : null}
                      {ut === "cycle" ? (
                        <NumberInput
                          id="srv-billing-price"
                          min={0}
                          step="0.01"
                          className="srv-compound-input"
                          value={values.price}
                          placeholder="0.00"
                          aria-label="每期价格"
                          onChange={(m) =>
                            onChange({
                              price: m.target.value,
                            })
                          }
                        />
                      ) : null}
                      {values.billingMode === "paygo" ? (
                        <>
                          <NumberInput
                            id="srv-billing-paygo-price"
                            min={0}
                            step="0.001"
                            className="srv-compound-input"
                            value={values.paygoPrice}
                            placeholder="0.00"
                            aria-label="按量单价"
                            onChange={(m) =>
                              onChange({
                                paygoPrice: m.target.value,
                              })
                            }
                          />
                          <span className="srv-compound-addon">
                            {"/ "}
                            {vt}
                          </span>
                        </>
                      ) : null}
                    </div>
                    {Xe ? (
                      <div
                        className="flex flex-wrap items-center gap-1.5"
                        data-billing-fx-preview
                      >
                        {mt ? (
                          <span className="srv-muted-note">
                            {kt !== null
                              ? `≈ ¥${(kt * mt.rate).toFixed(values.billingMode === "paygo" ? 4 : 2)}${values.billingMode === "paygo" ? ` / ${vt}` : ""} · `
                              : ""}
                            {"1 "}
                            {Ke}
                            {" = "}
                            {mt.rate.toFixed(4)}
                            {" CNY（"}
                            {mt.source === "manual" ? "手动设置" : "自动获取"}）
                          </span>
                        ) : nt.loading ? (
                          <span className="srv-muted-note">
                            {"正在获取 "}
                            {Ke}
                            {" 汇率…"}
                          </span>
                        ) : (
                          <span className="srv-muted-note">
                            {nt.error
                              ? `自动获取 ${Ke} 汇率失败，可手动设置`
                              : `结算币种 ${Ke}`}
                          </span>
                        )}
                        <button
                          type="button"
                          className="srv-text-link"
                          onClick={() => I((m) => !m)}
                        >
                          {P ? "收起汇率" : "手动汇率"}
                        </button>
                        {values.manualRateCNY ? (
                          <button
                            type="button"
                            className="srv-text-link"
                            onClick={() =>
                              onChange({
                                manualRateCNY: "",
                              })
                            }
                          >
                            恢复自动
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {Xe && P ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="srv-muted-note">
                          {"1 "}
                          {Ke}
                          {" ="}
                        </span>
                        <NumberInput
                          id="srv-billing-rate"
                          min={0}
                          step="0.0001"
                          className="srv-mini-input-wide"
                          value={values.manualRateCNY}
                          placeholder="自动"
                          aria-label="手动汇率"
                          onChange={(m) =>
                            onChange({
                              manualRateCNY: m.target.value,
                            })
                          }
                        />
                        <span className="srv-muted-note">CNY</span>
                        {values.manualRateCNY ? (
                          <button
                            type="button"
                            className="srv-text-link"
                            onClick={() =>
                              onChange({
                                manualRateCNY: "",
                              })
                            }
                          >
                            恢复自动
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </FormField>
                <FormField label={ut === "cycle" ? "付款周期" : "结算周期"}>
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <SegmentedControl
                        className="flex-1 min-w-0"
                        ariaLabel="付款周期"
                        value={values.cycle}
                        onChange={(m) =>
                          onChange({
                            cycle: m,
                            ...(m === "one_time"
                              ? {
                                  autoRenew: false,
                                }
                              : {}),
                          })
                        }
                        options={BILLING_CYCLE_OPTIONS}
                      />
                      <Select
                        id="srv-billing-cycle-more"
                        className="srv-cycle-more"
                        size="sm"
                        ariaLabel="更多周期"
                        placeholder="更多"
                        popoverMinWidth={132}
                        value={Yn ? values.cycle : ""}
                        onChange={(m) =>
                          onChange({
                            cycle: m,
                          })
                        }
                        options={[
                          {
                            value: "two_yearly",
                            label: "两年付",
                          },
                          {
                            value: "three_yearly",
                            label: "三年付",
                          },
                          {
                            value: "custom",
                            label: "自定义周期",
                          },
                        ]}
                      />
                    </div>
                    {values.cycle === "custom" ? (
                      <div className="flex items-center gap-2">
                        <span className="srv-muted-note">每期</span>
                        <NumberInput
                          id="srv-billing-period-days"
                          min={1}
                          max={3650}
                          className="srv-mini-input"
                          value={values.periodDays}
                          placeholder="30"
                          aria-label="自定义周期天数"
                          onChange={(m) =>
                            onChange({
                              periodDays: m.target.value,
                            })
                          }
                        />
                        <span className="srv-muted-note">天</span>
                      </div>
                    ) : null}
                  </div>
                </FormField>
                <FormField
                  label="到期时间"
                  htmlFor="srv-billing-expire-date"
                  labelAction={
                    <span className="flex items-center gap-1.5 srv-muted-note">
                      {Ee.days !== null ? (
                        <span
                          className="srv-dot"
                          data-tone={Ee.tone}
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>
                        {fillDate ? `留空会自动填为 ${fillDate}` : Ee.label}
                      </span>
                    </span>
                  }
                >
                  <div className="flex flex-col gap-2">
                    <DateInput
                      id="srv-billing-expire-date"
                      ariaLabel="到期时间"
                      placeholder={
                        fillDate ? `自动填为 ${fillDate}` : "长期有效"
                      }
                      value={values.expireDate}
                      timeZoneOffsetMinutes={480}
                      onChange={(m) =>
                        onChange({
                          expireDate: m,
                          renewDay: 0,
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap gap-1.5"
                      role="group"
                      aria-label="快捷续期"
                    >
                      {values.cycle !== "one_time" ? (
                        <Button
                          size="sm"
                          className="srv-chip-strong"
                          onClick={() =>
                            onChange(renewExpireDate(values, "cycle"))
                          }
                        >
                          +1 期
                        </Button>
                      ) : null}
                      {RENEW_DELTAS.map((m) => (
                        <Button
                          size="sm"
                          onClick={() =>
                            onChange(renewExpireDate(values, m.delta))
                          }
                          key={m.delta}
                        >
                          {m.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                </FormField>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label
                  htmlFor="srv-purchase-premium"
                  className="srv-field-label"
                >
                  收机溢价
                </label>
                <div className="srv-compound-group w-full max-w-xs">
                  <Select
                    id="srv-premium-currency"
                    className="srv-compound-currency"
                    ariaLabel="收机溢价币种"
                    popoverMinWidth={168}
                    value={values.premiumCurrency}
                    onChange={(premiumCurrency) =>
                      onChange({
                        premiumCurrency,
                      })
                    }
                    options={Gt}
                  />
                  {values.premiumCurrency === "CUSTOM" ? (
                    <Input
                      className="srv-compound-code"
                      maxLength={5}
                      value={values.premiumCustomCurrency}
                      placeholder="AUD"
                      aria-label="自定义溢价币种"
                      onChange={(m) =>
                        onChange({
                          premiumCustomCurrency: m.target.value.toUpperCase(),
                        })
                      }
                    />
                  ) : null}
                  <Input
                    id="srv-purchase-premium"
                    inputMode="decimal"
                    className="srv-compound-input"
                    value={values.premiumAmount}
                    placeholder="选填"
                    onChange={(m) =>
                      onChange({
                        premiumAmount: m.target.value,
                      })
                    }
                  />
                </div>
                <span className="srv-muted-note">
                  不计入月均和续费，开启首页「资产预览」可看合计
                </span>
              </div>
              {values.billingMode === "tiered" ? (
                <div className="srv-panel flex flex-col gap-2">
                  {values.tieredRows.map((m, X) => (
                    <div className="flex flex-wrap items-center gap-2" key={X}>
                      <span className="srv-muted-note">
                        {"第 "}
                        {X + 1}
                        {" 档上限"}
                      </span>
                      <NumberInput
                        min={0}
                        step="0.01"
                        className="srv-mini-input-wide"
                        placeholder="留空不封顶"
                        value={m.upToGb}
                        aria-label={`第 ${X + 1} 档上限（${vt}）`}
                        onChange={(Ce) =>
                          onChange({
                            tieredRows: values.tieredRows.map((ce, Oe) => {
                              if (Oe === X) {
                                return {
                                  ...ce,
                                  upToGb: Ce.target.value,
                                };
                              }
                              return ce;
                            }),
                          })
                        }
                      />
                      <span className="srv-muted-note">
                        {vt}
                        {" · 单价"}
                      </span>
                      <NumberInput
                        min={0}
                        step="0.001"
                        className="srv-mini-input-wide"
                        placeholder="0.00"
                        value={m.pricePerGb}
                        aria-label={`第 ${X + 1} 档单价`}
                        onChange={(Ce) =>
                          onChange({
                            tieredRows: values.tieredRows.map((ce, Oe) => {
                              if (Oe === X) {
                                return {
                                  ...ce,
                                  pricePerGb: Ce.target.value,
                                };
                              }
                              return ce;
                            }),
                          })
                        }
                      />
                      <span className="srv-muted-note">
                        {Ke}
                        {" / "}
                        {vt}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        tone="danger"
                        onClick={() =>
                          onChange({
                            tieredRows: values.tieredRows.filter(
                              (Ce, ce) => ce !== X,
                            ),
                          })
                        }
                      >
                        删除
                      </Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        onChange({
                          tieredRows: [
                            ...values.tieredRows,
                            {
                              upToGb: "",
                              pricePerGb: "",
                            },
                          ],
                        })
                      }
                    >
                      添加阶梯
                    </Button>
                    <span className="srv-muted-note">
                      按累计用量分段累进计价；末档上限留空表示不封顶
                    </span>
                  </div>
                </div>
              ) : null}
              {values.billingMode === "package" ? (
                <div className="srv-panel flex flex-col gap-2">
                  {values.packageRows.map((m, X) => (
                    <div className="flex flex-wrap items-center gap-2" key={X}>
                      <span className="srv-muted-note">
                        {"规格 "}
                        {X + 1}
                      </span>
                      <NumberInput
                        min={0}
                        step="0.01"
                        className="srv-mini-input-wide"
                        placeholder="100"
                        value={m.sizeGb}
                        aria-label={`流量包 ${X + 1} 容量（${vt}）`}
                        onChange={(Ce) =>
                          onChange({
                            packageRows: values.packageRows.map((ce, Oe) => {
                              if (Oe === X) {
                                return {
                                  ...ce,
                                  sizeGb: Ce.target.value,
                                };
                              }
                              return ce;
                            }),
                          })
                        }
                      />
                      <span className="srv-muted-note">
                        {vt}
                        {" · 价格"}
                      </span>
                      <NumberInput
                        min={0}
                        step="0.01"
                        className="srv-mini-input-wide"
                        placeholder="0.00"
                        value={m.price}
                        aria-label={`流量包 ${X + 1} 价格`}
                        onChange={(Ce) =>
                          onChange({
                            packageRows: values.packageRows.map((ce, Oe) => {
                              if (Oe === X) {
                                return {
                                  ...ce,
                                  price: Ce.target.value,
                                };
                              }
                              return ce;
                            }),
                          })
                        }
                      />
                      <span className="srv-muted-note">{Ke}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        tone="danger"
                        onClick={() =>
                          onChange({
                            packageRows: values.packageRows.filter(
                              (Ce, ce) => ce !== X,
                            ),
                          })
                        }
                      >
                        删除
                      </Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <Button
                      size="sm"
                      onClick={() =>
                        onChange({
                          packageRows: [
                            ...values.packageRows,
                            {
                              sizeGb: "",
                              price: "",
                            },
                          ],
                        })
                      }
                    >
                      添加流量包
                    </Button>
                    <FormField label="用完按第一个规格自动续购" layout="inline">
                      <Switch
                        checked={values.packageAutoRenew}
                        label="用完按第一个规格自动续购"
                        onChange={(packageAutoRenew) =>
                          onChange({
                            packageAutoRenew,
                          })
                        }
                      />
                    </FormField>
                  </div>
                </div>
              ) : null}
              <div className="srv-subbar">
                <div className="flex flex-wrap items-center gap-2">
                  <Switch
                    checked={values.autoRenew && values.cycle !== "one_time"}
                    disabled={values.cycle === "one_time"}
                    label="到期自动顺延一期"
                    onChange={(m) =>
                      onChange({
                        autoRenew: m,
                      })
                    }
                  />
                  <span className="srv-field-label">到期自动顺延一期</span>
                </div>
                {values.autoRenew && values.cycle !== "one_time" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="srv-dot"
                      data-tone={qn.tone}
                      aria-hidden="true"
                    />
                    <span
                      className="srv-muted-note"
                      data-tone={
                        qn.tone === "danger"
                          ? "danger"
                          : qn.tone === "warning"
                            ? "warning"
                            : undefined
                      }
                      data-autorenew-status
                    >
                      {qn.label}
                    </span>
                    {qn.countdown ? (
                      <span className="srv-muted-note" data-autorenew-countdown>
                        {qn.countdown}
                      </span>
                    ) : null}
                    <span className="srv-muted-note">· 宽限期</span>
                    <NumberInput
                      id="srv-billing-grace"
                      min={0}
                      max={14}
                      className="srv-mini-input"
                      value={values.graceDays}
                      aria-label="自动续期宽限天数"
                      onChange={(m) =>
                        onChange({
                          graceDays: m.target.value,
                        })
                      }
                    />
                    <span className="srv-muted-note">天 ·</span>
                    <Switch
                      checked={values.offlineAsNoRenew}
                      label="离线满宽限期视为未续费"
                      onChange={(m) =>
                        onChange({
                          offlineAsNoRenew: m,
                        })
                      }
                    />
                    <span className="srv-muted-note">
                      离线满宽限期视为未续费
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          }
          <div className="srv-billing-section flex flex-col gap-4">
            <div className="srv-form-grid-3">
              <FormField
                label="周期流量上限"
                htmlFor="srv-traffic-limit"
                labelAction={<span className="srv-muted-note">{Ia}</span>}
              >
                <div className="flex flex-col gap-2">
                  <div className="srv-compound-group">
                    <NumberInput
                      id="srv-traffic-limit"
                      min={0}
                      step="0.01"
                      className="srv-compound-input"
                      value={values.trafficLimit}
                      placeholder="留空为不限"
                      onChange={(m) =>
                        onChange({
                          trafficLimit: m.target.value,
                        })
                      }
                    />
                    <Select
                      className="srv-select-unit"
                      ariaLabel="流量上限单位"
                      popoverMinWidth={88}
                      value={values.trafficLimitUnit}
                      onChange={(m) =>
                        onChange({
                          trafficLimitUnit: m === "TB" ? "TB" : "GB",
                        })
                      }
                      options={[
                        {
                          value: "GB",
                          label: "GB",
                        },
                        {
                          value: "TB",
                          label: "TB",
                        },
                      ]}
                    />
                  </div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label="常用流量上限"
                  >
                    {[
                      {
                        label: "不限",
                        gb: 0,
                      },
                      {
                        label: "500 GB",
                        gb: 500,
                      },
                      {
                        label: "1 TB",
                        gb: values.trafficUnitBase,
                      },
                      {
                        label: "2 TB",
                        gb: values.trafficUnitBase * 2,
                      },
                      {
                        label: "5 TB",
                        gb: values.trafficUnitBase * 5,
                      },
                    ].map((m) => (
                      <Button
                        size="sm"
                        aria-pressed={Ge === m.gb}
                        onClick={() => xn(m.gb)}
                        key={m.label}
                      >
                        {m.label}
                      </Button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {values.trafficUnitBase === 1000 ? (
                      <span
                        className="srv-dot"
                        data-tone="accent"
                        aria-hidden="true"
                      />
                    ) : null}
                    <span
                      className="srv-muted-note"
                      data-tooltip="商家按 1000 换算流量时改为 1000；配额、用量、提醒和流量费用按它计算，只影响这台节点"
                    >
                      {"单位换算：1 TB = "}
                      {values.trafficUnitBase}
                      {" GB"}
                    </span>
                    <span className="srv-muted-note" aria-hidden="true">
                      ·
                    </span>
                    <button
                      type="button"
                      className="srv-text-link"
                      onClick={() =>
                        onChange({
                          trafficUnitBase:
                            values.trafficUnitBase === 1000 ? 1024 : 1000,
                        })
                      }
                    >
                      {values.trafficUnitBase === 1000
                        ? "改回 1024"
                        : "改为 1000"}
                    </button>
                  </div>
                  {M &&
                  savedCalibrationValue !== 0 &&
                  values.trafficUnitBase !== R ? (
                    <p
                      className="srv-muted-note"
                      data-tone="warning"
                      data-unit-calibration-hint
                    >
                      本期已有校准，换算改变后按商家读数重新填一次
                    </p>
                  ) : null}
                </div>
              </FormField>
              <FormField label="统计方向">
                <div className="flex flex-col gap-2">
                  <SegmentedControl
                    className="w-full"
                    ariaLabel="流量统计方向"
                    value={values.trafficDirection}
                    onChange={(trafficDirection) =>
                      onChange({
                        trafficDirection,
                      })
                    }
                    options={[
                      {
                        value: "both",
                        label: "双向",
                      },
                      {
                        value: "out",
                        label: "仅出站",
                      },
                      {
                        value: "in",
                        label: "仅入站",
                      },
                      {
                        value: "max",
                        label: "取较大",
                      },
                    ]}
                  />
                  <p className="srv-muted-note">
                    {TRAFFIC_DIR_DESCS[values.trafficDirection]}
                  </p>
                  {$n &&
                  values.trafficDirection !== savedTrafficDirection &&
                  !values.trafficCalibrationGb.trim() ? (
                    <div data-traffic-direction-notice>
                      <Banner tone="warning">
                        本期已用校准过，改方向后旧数不会重算，只有之后的流量按新方向加。要改旧数，点下面的「与商家对账」重新填
                      </Banner>
                    </div>
                  ) : null}
                </div>
              </FormField>
              <FormField label="重置规则">
                <div className="flex flex-col gap-2">
                  <SegmentedControl
                    className="w-full"
                    ariaLabel="流量重置规则"
                    value={values.trafficRule}
                    onChange={(trafficRule) => {
                      const X = {
                        trafficRule,
                      };
                      if (
                        trafficRule === "independent" &&
                        !values.trafficAnchorDate &&
                        !M
                      ) {
                        X.trafficAnchorDate = dateKeyOf(
                          Math.floor(Date.now() / 1000),
                        );
                      }
                      onChange(X);
                    }}
                    options={[
                      {
                        value: "monthly",
                        label: "每月清零",
                      },
                      {
                        value: "follow",
                        label: "跟随账单",
                      },
                      {
                        value: "independent",
                        label: "其他周期",
                      },
                    ]}
                  />
                  {_n ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {values.trafficRule === "follow" ? (
                        <span className="srv-muted-note">随月账单 ·</span>
                      ) : null}
                      <span className="srv-muted-note">每月</span>
                      <NumberInput
                        id="srv-traffic-reset-day"
                        min={1}
                        max={31}
                        className="srv-mini-input"
                        value={values.trafficResetDay}
                        aria-label="每月流量重置日（1–31）"
                        onChange={(m) =>
                          onChange({
                            trafficResetDay: m.target.value,
                          })
                        }
                      />
                      <span className="srv-muted-note">日</span>
                      {!ee && !values.trafficResetTime ? (
                        <>
                          <span className="srv-muted-note">· 00:00</span>
                          <button
                            type="button"
                            className="srv-text-link"
                            onClick={() => de(true)}
                          >
                            改时刻
                          </button>
                        </>
                      ) : (
                        <>
                          <div className="srv-mini-time">
                            <TimeInput
                              id="srv-traffic-reset-time"
                              ariaLabel="重置时刻（UTC+8）"
                              value={values.trafficResetTime}
                              onChange={(trafficResetTime) =>
                                onChange({
                                  trafficResetTime,
                                })
                              }
                            />
                          </div>
                          <span className="srv-muted-note">UTC+8</span>
                        </>
                      )}
                      {Y >= 29 ? (
                        <span className="srv-muted-note">（小月取月末）</span>
                      ) : null}
                    </div>
                  ) : null}
                  {_n && (ee || values.trafficResetTime) ? (
                    <p className="srv-muted-note" data-reset-time-hint>
                      保存后本期立即按新时刻计算
                    </p>
                  ) : null}
                  {Wn ? <p className="srv-muted-note">{Wn}</p> : null}
                  {values.trafficRule === "independent" ? (
                    <div className="flex flex-col gap-2">
                      <Select
                        id="srv-traffic-cycle"
                        size="sm"
                        ariaLabel="独立流量周期"
                        value={values.trafficCycle}
                        onChange={(trafficCycle) =>
                          onChange({
                            trafficCycle,
                          })
                        }
                        options={[
                          {
                            value: "quarterly",
                            label: "每季度（3 个月）",
                          },
                          {
                            value: "yearly",
                            label: "每年（12 个月）",
                          },
                          {
                            value: "two_yearly",
                            label: "每两年（24 个月）",
                          },
                          {
                            value: "three_yearly",
                            label: "每三年（36 个月）",
                          },
                          {
                            value: "custom",
                            label: "自定义天数",
                          },
                          {
                            value: "one_time",
                            label: "累计不重置",
                          },
                        ]}
                      />
                      {values.trafficCycle === "custom" ? (
                        <div className="flex items-center gap-2">
                          <span className="srv-muted-note">每</span>
                          <NumberInput
                            id="srv-traffic-period-days"
                            min={1}
                            className="srv-mini-input"
                            value={values.trafficPeriodDays}
                            placeholder="45"
                            aria-label="自定义流量周期天数"
                            onChange={(m) =>
                              onChange({
                                trafficPeriodDays: m.target.value,
                              })
                            }
                          />
                          <span className="srv-muted-note">天</span>
                        </div>
                      ) : null}
                      {values.trafficCycle !== "one_time" ? (
                        <div className="flex flex-col gap-1.5">
                          <DateInput
                            id="srv-traffic-anchor-date"
                            ariaLabel="流量周期起始日"
                            placeholder="选择周期起始日"
                            value={values.trafficAnchorDate}
                            timeZoneOffsetMinutes={480}
                            onChange={(trafficAnchorDate) =>
                              onChange({
                                trafficAnchorDate,
                              })
                            }
                          />
                          {values.trafficAnchorDate ? null : (
                            <span className="flex items-center gap-1.5 srv-muted-note">
                              <span
                                className="srv-dot"
                                data-tone="warning"
                                aria-hidden="true"
                              />
                              需填周期起始日
                            </span>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {M && Dt ? (
                    <p
                      className="srv-muted-note"
                      data-tone={Dt.tone}
                      data-calibration-blocked-hint
                      aria-live="polite"
                    >
                      {Dt.text}
                    </p>
                  ) : null}
                </div>
              </FormField>
            </div>
            {Se ? (
              <div className="srv-subbar">
                {ut === "cycle" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="srv-field-label">超出上限：</span>
                    <SegmentedControl
                      size="sm"
                      ariaLabel="超出流量上限处理"
                      value={
                        values.billingMode === "overage" ? "overage" : "fixed"
                      }
                      onChange={It}
                      options={[
                        {
                          value: "fixed",
                          label: "商家停机 / 限速",
                        },
                        {
                          value: "overage",
                          label: "超量加收",
                        },
                      ]}
                    />
                    {values.billingMode === "overage" ? (
                      <>
                        <NumberInput
                          id="srv-billing-overage-price"
                          min={0}
                          step="0.001"
                          className="srv-mini-input-wide"
                          value={values.overagePrice}
                          placeholder="0.00"
                          aria-label={`超量单价（每 ${vt}）`}
                          onChange={(m) =>
                            onChange({
                              overagePrice: m.target.value,
                            })
                          }
                        />
                        <span className="srv-muted-note">
                          {Ke}
                          {" / "}
                          {vt}
                        </span>
                        {Ge <= 0 ? (
                          <span className="flex items-center gap-1.5 srv-muted-note">
                            <span
                              className="srv-dot"
                              data-tone="warning"
                              aria-hidden="true"
                            />
                            需先填写大于 0 的流量上限
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="srv-muted-note">
                        商家会这么处理，面板不会操作
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="srv-muted-note">
                    流量费用按上方「按流量计费」结算；这里的上限用于进度与超限预警
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="srv-muted-note">流量预警</span>
                  <NumberInput
                    id="srv-traffic-alert"
                    min={1}
                    max={100}
                    className="srv-mini-input"
                    value={values.trafficAlertPercent}
                    aria-label="流量预警百分比"
                    onChange={(m) =>
                      onChange({
                        trafficAlertPercent: m.target.value,
                      })
                    }
                  />
                  <span className="srv-muted-note">%</span>
                  {["80", "90"].map((trafficAlertPercent) => (
                    <Button
                      size="sm"
                      aria-pressed={
                        values.trafficAlertPercent === trafficAlertPercent
                      }
                      onClick={() =>
                        onChange({
                          trafficAlertPercent,
                        })
                      }
                      key={trafficAlertPercent}
                    >
                      {trafficAlertPercent}%
                    </Button>
                  ))}
                  {!(Number(values.trafficAlertPercent) >= 1) ? (
                    <span className="srv-muted-note">留空或填 0 按 80% 算</span>
                  ) : null}
                  {Ge <= 0 ? (
                    <span className="flex items-center gap-1.5 srv-muted-note">
                      <span
                        className="srv-dot"
                        data-tone="warning"
                        aria-hidden="true"
                      />
                      需先填写流量上限，没填不会提醒
                    </span>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 srv-muted-note">
                <span>当前不限周期流量</span>
                {ut === "cycle" ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="srv-text-link"
                      onClick={() => {
                        ke(true);
                        It("overage");
                      }}
                    >
                      开启超量加收
                    </button>
                  </>
                ) : null}
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  className="srv-text-link"
                  onClick={() => ke(true)}
                >
                  设置流量预警
                </button>
              </div>
            )}
          </div>
          {
            <div className="srv-billing-section">
              <button
                type="button"
                className="srv-disclosure-trigger"
                aria-expanded={He}
                onClick={() => ye((m) => !m)}
              >
                <span className="srv-disclosure-title">
                  {M ? "商家、推广与历史起算" : "账单开始日"}
                </span>
                <span className="srv-disclosure-meta">{yn}</span>
                <span className="flex items-center gap-1 shrink-0 srv-muted-note">
                  <span>{He ? "收起" : "展开"}</span>
                  <I_2
                    name={He ? "collapse" : "expand"}
                    size="xs"
                    tone="muted"
                  />
                </span>
              </button>
              {He ? (
                <div className="srv-form-grid-3 mt-3">
                  {M ? (
                    <>
                      <FormField
                        label="所属商家"
                        htmlFor="srv-billing-merchant"
                        hint="绑定后账单报告按商家归集"
                      >
                        <Select
                          id="srv-billing-merchant"
                          ariaLabel="所属商家"
                          value={values.merchantId}
                          onChange={(merchantId) =>
                            onChange({
                              merchantId,
                            })
                          }
                          options={[
                            {
                              value: "",
                              label: "未绑定商家",
                            },
                            ...merchants.map((m) => ({
                              value: String(m.id),
                              label: m.name,
                            })),
                          ]}
                        />
                      </FormField>
                      <FormField
                        label="公开购买链接"
                        labelAction={
                          <span className="srv-muted-note">
                            {"累计点击 "}
                            {affClickTotal}
                          </span>
                        }
                        hint="关闭后前台不显示购买按钮"
                      >
                        <div className="flex items-center gap-2 min-h-[34px]">
                          <Switch
                            checked={values.affPublic}
                            label="对访客展示购买入口"
                            onChange={(affPublic) =>
                              onChange({
                                affPublic,
                              })
                            }
                          />
                          <span className="srv-field-label">
                            对访客展示购买入口
                          </span>
                        </div>
                      </FormField>
                    </>
                  ) : null}
                  <FormField
                    label="账单开始日"
                    htmlFor="srv-billing-start-date"
                    labelAction={<span className="srv-muted-note">可选</span>}
                    hint="账单报告从这天起推算历史花费"
                  >
                    <DateInput
                      id="srv-billing-start-date"
                      ariaLabel="账单开始日"
                      value={values.startDate}
                      timeZoneOffsetMinutes={480}
                      onChange={(m) =>
                        onChange({
                          startDate: m,
                        })
                      }
                    />
                  </FormField>
                </div>
              ) : null}
            </div>
          }
        </div>
      </Card>
      {M ? (
        <Card
          title="本期用量与对账"
          icon="traffic"
          actions={
            <span className="srv-muted-note">
              校准随「保存修改」生效；账单调整直接记入对应账期
            </span>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="srv-metrics-row">
              <div className="srv-panel flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="srv-field-label">本期流量</span>
                  <span
                    className="srv-muted-note"
                    data-tone={wn.tone}
                    data-traffic-period-range
                  >
                    {wn.text}
                  </span>
                </div>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="srv-metric-value">
                    {ie && ie.readState === "ok"
                      ? formatBytes(ie.used, values.trafficUnitBase)
                      : "—"}
                  </span>
                  <span className="srv-muted-note">
                    {ie && ie.limit > 0
                      ? `/ ${formatBytes(ie.limit, values.trafficUnitBase)} · ${ie.ratio.toFixed(1)}%`
                      : "/ 不限量"}
                  </span>
                </div>
                {ie && ie.readState === "ok" && ie.limit > 0 ? (
                  <div className="srv-meter" aria-label="本期流量使用进度">
                    <div
                      className="srv-meter-bar"
                      data-level={
                        ie.ratio >= 90
                          ? "danger"
                          : ie.ratio >= 80
                            ? "warning"
                            : "normal"
                      }
                      style={{
                        width: Zn,
                      }}
                    />
                  </div>
                ) : null}
                <div className="srv-muted-note">
                  {"上行 "}
                  {formatBytes(ie?.usedOut, values.trafficUnitBase)}
                  {" · 下行"} {formatBytes(ie?.usedIn, values.trafficUnitBase)}
                </div>
                {ie?.precision?.reason === "manual_reset" &&
                ie.precision.message ? (
                  <div className="srv-muted-note">{ie.precision.message}</div>
                ) : null}
                {La ? <div className="srv-preview-diff">{La}</div> : null}
                {values.trafficCalibrationGb.trim() ? (
                  <div className="flex flex-wrap items-center gap-1.5 srv-muted-note">
                    <span>
                      {"保存后，本期已用按 "}
                      {values.trafficCalibrationGb}
                      {" GB 显示，下次重置自动失效"}
                    </span>
                    <button
                      type="button"
                      className="srv-text-link"
                      onClick={() =>
                        onChange({
                          trafficCalibrationGb: "",
                        })
                      }
                    >
                      撤销
                    </button>
                  </div>
                ) : $n ? (
                  <div className="flex flex-wrap items-center gap-1.5 srv-muted-note">
                    <span>
                      本期已校准：{savedCalibrationValue > 0 ? "+" : "-"}
                      {formatBytes(
                        Math.abs(savedCalibrationValue),
                        values.trafficUnitBase,
                      )}
                    </span>
                    <button
                      type="button"
                      className="srv-text-link"
                      disabled={$}
                      onClick={() => void tn()}
                    >
                      {$ ? "清除中…" : "清除校准"}
                    </button>
                  </div>
                ) : null}
                <div className="mt-auto pt-1 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    aria-expanded={l}
                    onClick={() => Ve((m) => !m)}
                  >
                    {l ? "收起对账" : "与商家对账"}
                  </Button>
                  <Button size="sm" loading={ge} onClick={() => void jn()}>
                    {ge ? "正在重置…" : "重置当期基线"}
                  </Button>
                </div>
              </div>
              {
                <div className="srv-panel flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="srv-field-label">本期费用（参考）</span>
                    <span
                      className="srv-muted-note"
                      data-billing-summary-period
                    >
                      {ft?.period_type === "one_time"
                        ? "账单周期：一次性"
                        : ft?.period_start && ft?.period_end
                          ? `账单周期 ${formatResetTime(ft.period_start, dn, nn)} – ${formatResetTime(ft.period_end, dn, nn)}`
                          : "账单周期 —"}
                    </span>
                  </div>
                  {ft?.available !== false && Sn && Sn.total !== null && Da ? (
                    <>
                      <div className="srv-metric-value">
                        {formatCents(Sn.total, En)}
                      </div>
                      <div className="srv-muted-note">
                        {"基础 "}
                        {formatCents(Sn.base, En)}
                        {" · 流量"} {formatCents(Sn.traffic, En)}
                        {" · 调整"} {formatCents(Sn.adjustment, En)}
                      </div>
                      <div className="srv-muted-note">
                        计费按原始流量，不受校准影响
                      </div>
                      {Un ? (
                        <div
                          className="srv-muted-note"
                          data-tone="warning"
                          data-billing-degraded-note
                        >
                          {Un}
                        </div>
                      ) : null}
                    </>
                  ) : Wt ? (
                    Da ? (
                      <>
                        <div className="srv-metric-value">—</div>
                        <div className="srv-muted-note">
                          基础 — · 流量 — · 调整 —
                        </div>
                        <div
                          className="srv-muted-note"
                          data-tone={Wt.tone}
                          data-billing-summary-note
                        >
                          {Wt.text}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="srv-muted-note">
                          还没有可计算的价格；在上方填写价格或按流量计费的单价后计算
                        </div>
                        <div
                          className="srv-muted-note"
                          data-tone={Wt.tone}
                          data-billing-summary-note
                        >
                          {Wt.text}
                        </div>
                      </>
                    )
                  ) : Z ? (
                    <div className="srv-muted-note">当前周期：正在加载…</div>
                  ) : Da ? (
                    <div className="srv-muted-note">账单参考摘要暂不可用</div>
                  ) : (
                    <div className="srv-muted-note">
                      还没有可计算的价格；在上方填写价格或按流量计费的单价后计算
                    </div>
                  )}
                  <div className="mt-auto pt-1 flex items-center gap-2">
                    <Button
                      size="sm"
                      aria-expanded={Ye}
                      onClick={() => it((m) => !m)}
                    >
                      {Ye ? "收起调整" : "记一笔调整"}
                    </Button>
                  </div>
                </div>
              }
            </div>
            {l ? (
              <div className="srv-panel flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="srv-reconcile-merchant-gb"
                    className="srv-field-label"
                  >
                    商家面板显示已用
                  </label>
                  <div className="srv-compound-group srv-reconcile-input-group">
                    <NumberInput
                      id="srv-reconcile-merchant-gb"
                      min={0}
                      step="0.01"
                      className="srv-compound-input"
                      disabled={
                        !ie || ie.usedIn === null || ie.usedOut === null
                      }
                      placeholder={
                        !ie || ie.usedIn === null || ie.usedOut === null
                          ? "本期分方向数据暂不可用"
                          : "0.00"
                      }
                      value={K}
                      onChange={(m) => Pe(m.target.value)}
                    />
                    <span className="srv-compound-addon">GB</span>
                  </div>
                </div>
                {xt ? (
                  <div className="flex flex-col gap-2">
                    <p className="srv-field-label">
                      {xt.closest.length > 1
                        ? `商家很可能按${xt.closest.map((m) => `「${m.name}」`).join("或")}统计，相差 ${xt.minDiffGb} GB`
                        : `商家很可能按「${xt.closest[0].name}」统计，相差 ${xt.minDiffGb} GB`}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {xt.currentInClosest
                        ? null
                        : xt.closest.map((m) => (
                            <Button
                              size="sm"
                              onClick={() =>
                                onChange({
                                  trafficDirection: m.key,
                                })
                              }
                              key={m.key}
                            >
                              改用「{m.name}」
                            </Button>
                          ))}
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          onChange({
                            trafficCalibrationGb: K.trim(),
                          });
                          n_2(
                            `已填入校准目标 ${K.trim()} GB，保存修改后生效`,
                            "info",
                          );
                        }}
                      >
                        按此读数校准
                      </Button>
                    </div>
                    <p className="srv-muted-note">
                      {"各算法本期原始值（未校准，1GB = "}
                      {values.trafficUnitBase}MB）：
                      {xt.algorithms
                        .map(
                          (m) =>
                            `${m.key === values.trafficDirection ? `${m.name}（当前）` : m.name} ${m.gb}`,
                        )
                        .join(" · ")}{" "}
                      GB
                    </p>
                    {xt.unitHint ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="srv-dot"
                          data-tone="accent"
                          aria-hidden="true"
                        />
                        <span className="srv-muted-note">
                          {"按 1 TB = "}
                          {xt.unitHint.otherBase}
                          {" GB 换算，「"}
                          {xt.unitHint.match.name}」本期是{" "}
                          {xt.unitHint.match.gb}
                          {" GB，和商家读数对得上"}
                        </span>
                        <Button
                          size="sm"
                          onClick={() =>
                            onChange({
                              trafficUnitBase: xt.unitHint.otherBase,
                            })
                          }
                        >
                          {"改为 1 TB = "}
                          {xt.unitHint.otherBase}
                          {" GB"}
                        </Button>
                      </div>
                    ) : null}
                    <p className="srv-muted-note">以上只改表单，保存后生效</p>
                  </div>
                ) : null}
              </div>
            ) : null}
            {Ye ? (
              <div className="srv-panel flex flex-col gap-4">
                <div className="srv-form-grid-3">
                  <FormField label="类型">
                    <SegmentedControl
                      className="w-full"
                      ariaLabel="调整类型"
                      value={E.type}
                      onChange={(type) =>
                        ae((X) => ({
                          ...X,
                          type,
                        }))
                      }
                      options={[
                        {
                          value: "credit",
                          label: "减免",
                        },
                        {
                          value: "debit",
                          label: "补收",
                        },
                      ]}
                    />
                  </FormField>
                  <FormField label={`金额（${En}）`} htmlFor="srv-adj-amount">
                    <NumberInput
                      id="srv-adj-amount"
                      min={0}
                      step="0.01"
                      value={E.amount}
                      placeholder="0.00"
                      onChange={(m) =>
                        ae((X) => ({
                          ...X,
                          amount: m.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <FormField
                    label="原因"
                    htmlFor="srv-adj-reason"
                    labelAction={<span className="srv-muted-note">可选</span>}
                  >
                    <Input
                      id="srv-adj-reason"
                      value={E.reason}
                      placeholder="如：补偿、优惠、对账修正"
                      onChange={(m) =>
                        ae((X) => ({
                          ...X,
                          reason: m.target.value,
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="账期开始（UTC+8）" htmlFor="srv-adj-start">
                    <div className="srv-compound-group">
                      <div className="srv-compound-input">
                        <DateInput
                          id="srv-adj-start"
                          ariaLabel="账期开始"
                          value={E.startDate}
                          timeZoneOffsetMinutes={480}
                          onChange={(m) => {
                            Ie.current = true;
                            ae((X) => ({
                              ...X,
                              startDate: m,
                            }));
                          }}
                        />
                      </div>
                      <div className="srv-mini-time">
                        <TimeInput
                          id="srv-adj-start-time"
                          ariaLabel="账期开始时刻（UTC+8）"
                          value={E.startTime}
                          onChange={(startTime) => {
                            Ie.current = true;
                            ae((X) => ({
                              ...X,
                              startTime,
                            }));
                          }}
                        />
                      </div>
                    </div>
                  </FormField>
                  <FormField label="账期结束（UTC+8）" htmlFor="srv-adj-end">
                    <div className="srv-compound-group">
                      <div className="srv-compound-input">
                        <DateInput
                          id="srv-adj-end"
                          ariaLabel="账期结束"
                          value={E.endDate}
                          timeZoneOffsetMinutes={480}
                          onChange={(endDate) => {
                            Ie.current = true;
                            ae((X) => ({
                              ...X,
                              endDate,
                            }));
                          }}
                        />
                      </div>
                      <div className="srv-mini-time">
                        <TimeInput
                          id="srv-adj-end-time"
                          ariaLabel="账期结束时刻（UTC+8）"
                          value={E.endTime}
                          onChange={(endTime) => {
                            Ie.current = true;
                            ae((X) => ({
                              ...X,
                              endTime,
                            }));
                          }}
                        />
                      </div>
                    </div>
                  </FormField>
                </div>
                {Wt ? (
                  <div
                    className="srv-muted-note"
                    data-tone={Wt.tone}
                    data-billing-adjust-hint
                  >
                    {Wt.text}
                  </div>
                ) : pe.periodStart > 0 && pe.periodEnd > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 srv-muted-note">
                    <span data-billing-adjust-hint>
                      当前周期：{formatResetTime(pe.periodStart, dn, nn)} –{" "}
                      {formatResetTime(pe.periodEnd, dn, nn)}
                      {dn && nn
                        ? ` · ${nn}（下方时间默认按 UTC+8 填写）`
                        : "（UTC+8）"}
                      {Un ? ` · ${Un}` : ""}
                    </span>
                    {E.startDate !== pe.initialStartDate ||
                    E.startTime !== pe.initialStartTime ||
                    E.endDate !== pe.initialEndDate ||
                    E.endTime !== pe.initialEndTime ? (
                      <button
                        type="button"
                        className="srv-text-link"
                        onClick={() => {
                          Ie.current = false;
                          ae((m) => ({
                            ...m,
                            startDate: pe.initialStartDate,
                            startTime: pe.initialStartTime,
                            endDate: pe.initialEndDate,
                            endTime: pe.initialEndTime,
                          }));
                        }}
                      >
                        恢复本期边界
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <div>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={Je}
                    onClick={() => void Pt()}
                  >
                    {Je ? "正在添加…" : "添加调整"}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}
      {dialog}
    </div>
  );
}
const DELETE_RESULT_STATES = {
  deleted: {
    tone: "success",
    label: "已删除",
  },
  unknown: {
    tone: "warning",
    label: "结果未知",
  },
  failed: {
    tone: "danger",
    label: "失败",
  },
};
function DeleteServersDialog({
  targets,
  requireNameConfirm = false,
  onClose,
  onDeleted,
}) {
  const [o, f] = useState(true);
  const [c, b] = useState("");
  const [h, N] = useState("idle");
  const [S, M] = useState([]);
  const [B, R] = useState("");
  const [D, ne] = useState(false);
  const [U, j] = useState(null);
  const Z = useRef(0);
  const z = targets.length === 1;
  const A = z ? targets[0] : null;
  const J = useMemo(() => targets.map((Q) => Q.sid).join(","), [targets]);
  const $ = useCallback(async () => {
    if (!targets.length) {
      N("idle");
      return;
    }
    const Q = ++Z.current;
    N("loading");
    R("");
    M([]);
    try {
      const T = new Map();
      const se = [];
      let y = null;
      for (const P of targets) {
        try {
          const I = await fetchServerStats(P.sid);
          if (Q !== Z.current) {
            return;
          }
          for (const ee of Array.isArray(I.impact) ? I.impact : []) {
            const de = T.get(ee.key);
            if (de) {
              de.count += Number(ee.count) || 0;
            } else {
              T.set(ee.key, {
                key: ee.key,
                label: ee.label,
                count: Number(ee.count) || 0,
              });
            }
          }
        } catch (error) {
          if (Q !== Z.current) {
            return;
          }
          if (!y) {
            y = error;
          }
          se.push(P.name || P.sid);
        }
      }
      if (se.length > 0) {
        const P = d_2(y, "统计关联数据", {
          read: true,
          object: "节点关联数据",
        });
        const I =
          se.length > 1
            ? `（${se.slice(0, 3).join("、")}${se.length > 3 ? ` 等 ${se.length} 台` : ""}）`
            : "";
        R(`${P.message || "统计节点关联数据失败"}${I}`);
        N("error");
        return;
      }
      M(Array.from(T.values()));
      N("ready");
    } catch (error) {
      if (Q !== Z.current) {
        return;
      }
      const se = d_2(error, "统计关联数据", {
        read: true,
        object: "节点关联数据",
      });
      R(se.message || "统计关联数据失败");
      N("error");
    }
  }, [targets]);
  useEffect(() => {
    f(true);
    b("");
    j(null);
    if (!targets.length) {
      Z.current += 1;
      N("idle");
      M([]);
      R("");
      return;
    }
    $();
    return () => {
      Z.current += 1;
    };
  }, [J, $]);
  if (!targets.length) {
    return null;
  }
  const F = !!(requireNameConfirm && A && c.trim() !== A.name);
  const ge = !D && !F && h === "ready" && U === null;
  const Ae = async (Q) => {
    try {
      await deleteServer(Q.sid, o);
      return {
        sid: Q.sid,
        name: Q.name,
        status: "deleted",
        message: `已删除（历史账单已${o ? "保留" : "删除"}）`,
      };
    } catch (error) {
      const se = await c_1(error, `删除「${Q.name}」`, {
        method: "POST",
        overrides: {
          unknown: "未收到删除结果，节点可能已删除，请刷新列表确认",
        },
        readBack: async () => {
          try {
            await fetchServerStats(Q.sid);
            return false;
          } catch (err) {
            // 面板自己说没有了才算删了；面板重启那一会儿反向代理也会回 404
            const P = err?.status === 404 && !!err.payload?.errorCode;
            const I = String(err?.message || "");
            if (P || I.includes("不存在")) {
              return true;
            }
            return null;
          }
        },
      });
      if (se.kind === "done") {
        return {
          sid: Q.sid,
          name: Q.name,
          status: "deleted",
          message: `回查确认已删除（历史账单已${o ? "保留" : "删除"}）`,
        };
      }
      return {
        sid: Q.sid,
        name: Q.name,
        status: se.kind === "unknown" ? "unknown" : "failed",
        message:
          se.message ||
          (se.kind === "unknown"
            ? "未收到删除结果，节点可能已删除，请刷新列表确认"
            : `删除「${Q.name}」失败`),
      };
    }
  };
  const we = async () => {
    if (!ge) {
      return;
    }
    ne(true);
    const Q = [];
    try {
      for (const P of targets) {
        Q.push(await Ae(P));
      }
      const T = Q.filter((P) => P.status === "deleted").map((P) => P.sid);
      const se = Q.filter((P) => P.status === "failed").length;
      const y = Q.filter((P) => P.status === "unknown").length;
      if (T.length > 0) {
        onDeleted(T);
      }
      if (z) {
        const P = Q[0];
        if (P.status === "deleted") {
          n_2(
            `已删除「${P.name}」，历史账单已${o ? "保留" : "删除"}`,
            "success",
          );
          onClose();
          return;
        }
        n_2(P.message, P.status === "unknown" ? "warning" : "error");
        j(Q);
        return;
      }
      if (se === 0 && y === 0) {
        n_2(
          `已删除 ${T.length} 个节点，历史账单已${o ? "保留" : "删除"}`,
          "success",
        );
      } else {
        n_2(
          `删除完成：成功 ${T.length} 台${se ? `，失败 ${se} 台` : ""}${y ? `，结果未知 ${y} 台` : ""}`,
          T.length > 0 || y > 0 ? "warning" : "error",
        );
      }
      j(Q);
    } finally {
      ne(false);
    }
  };
  const _e = U !== null;
  return (
    <D_2
      title={
        _e
          ? "删除结果明细"
          : z
            ? `删除「${A.name}」？`
            : `删除选中的 ${targets.length} 个节点？`
      }
      busy={D}
      onClose={() => {
        if (!D) {
          onClose();
        }
      }}
      footer={
        _e ? (
          <Button variant="primary" onClick={onClose}>
            关闭
          </Button>
        ) : (
          <>
            <Button disabled={D} onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              tone="danger"
              loading={D}
              disabled={!ge}
              onClick={() => void we()}
            >
              {D ? "正在删除…" : "删除节点"}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3.5">
        {_e ? (
          <div
            className="srv-upgrade-list"
            role="region"
            aria-label="逐台删除结果"
          >
            {U.map((Q) => (
              <div className="srv-upgrade-item" key={Q.sid}>
                <div className="flex flex-col min-w-0">
                  <span className="srv-name-text">{Q.name}</span>
                  <span className="srv-sub-text">{Q.message}</span>
                </div>
                <Badge tone={DELETE_RESULT_STATES[Q.status].tone}>
                  {DELETE_RESULT_STATES[Q.status].label}
                </Badge>
              </div>
            ))}
          </div>
        ) : (
          <>
            <p className="srv-dialog-warn">
              {z
                ? `将移除节点「${A.name}」及面板中的关联数据，无法恢复；不会卸载节点上的 Agent。`
                : `将移除以下 ${targets.length} 个节点及面板中的关联数据，无法恢复；不会卸载节点上的 Agent。`}
            </p>
            {z ? null : (
              <div className="srv-impact-box">
                <div className="srv-impact-title">
                  本次删除目标（{targets.length}
                  {" 台）"}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {targets.map((Q) => (
                    <Badge tone="neutral" key={Q.sid}>
                      {Q.name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            <div className="srv-impact-box">
              <div className="srv-impact-title">关联数据统计</div>
              {h === "loading" ? (
                <CA_3 count={2} />
              ) : h === "error" ? (
                <Banner
                  tone="warning"
                  actions={
                    <Button size="sm" icon="refresh" onClick={() => void $()}>
                      重试统计
                    </Button>
                  }
                >
                  {B}，节点未删除。请重试统计确认影响范围后再提交。
                </Banner>
              ) : (
                <ul className="srv-impact-list">
                  <li>
                    节点基本信息与配置（{targets.length}
                    {" 台）"}
                  </li>
                  {S.map((Q) => (
                    <li key={Q.key}>
                      {Q.label}：{Q.count}
                      {" 条"}
                    </li>
                  ))}
                  <li>
                    历史账单与费用记录：
                    {o ? "保留在账单报告里" : "随节点一并永久删除"}
                  </li>
                  <li>通知记录：保留，到期后自动清理</li>
                </ul>
              )}
            </div>
            <fieldset className="flex flex-col gap-2 border-0 p-0 m-0">
              <legend className="srv-field-label mb-1">历史账单处理方式</legend>
              <ChoiceGroup
                name="srv-delete-billing"
                ariaLabel="历史账单"
                variant="inline"
                value={o ? "retain" : "delete"}
                onChange={(Q) => f(Q === "retain")}
                options={[
                  {
                    value: "retain",
                    label: "保留历史账单",
                  },
                  {
                    value: "delete",
                    label: "同时删除历史账单",
                  },
                ]}
              />
              <p className="srv-muted-note">
                {o
                  ? "删除节点后，已记录的历史费用与账单快照仍保留，便于后续财务对账。"
                  : "将同时永久删除所选节点的历史账单与费用记录，无法恢复。"}
              </p>
            </fieldset>
            {requireNameConfirm && A ? (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="srv-delete-name-confirm"
                  className="srv-field-label"
                >
                  输入节点名称「{A.name}」确认删除
                </label>
                <Input
                  id="srv-delete-name-confirm"
                  value={c}
                  placeholder={A.name}
                  onChange={(Q) => b(Q.target.value)}
                />
              </div>
            ) : null}
          </>
        )}
      </div>
    </D_2>
  );
}
const splitWords = (t) =>
  Array.from(
    new Set(
      String(t || "")
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  );
function reportServerSource(t) {
  const a = String(t?.source || "").trim();
  const n = String(t?.configured || "").trim(); // 手动填的
  const s = String(t?.selected || "").trim(); // 节点实际在统计的
  const o = !!t?.configuredUnresolved;
  const miss = String(t?.missing || "")
    .split(",")
    .join("、");
  if (n && a === "manual") {
    return {
      text: `手动: ${s.split(",").join(" + ")}${miss ? `（没找到 ${miss}）` : ""}`,
      tone: o ? "error" : "normal",
    };
  }
  if (n && a === "auto-fallback") {
    return {
      text: `没找到 ${miss || n}，先按${s ? `自动: ${s}` : "全部网卡"}统计`,
      tone: "error",
    };
  }
  if (n) {
    return {
      text: `已设为 ${n}，节点下次上报后生效`,
      tone: "normal",
    };
  }
  if (a === "auto" && s) {
    return {
      text: `自动: ${s}`,
      tone: "normal",
    };
  }
  if (a === "global" || !s) {
    return {
      text: "全网卡兜底",
      tone: o ? "error" : "normal",
    };
  }
  return {
    text: s ? `自动: ${s}` : "自动选择",
    tone: "normal",
  };
}
function TrafficDeviceField({
  id,
  sid = "",
  isEdit,
  value,
  saved = "",
  onChange,
}) {
  const [f, c] = useState(false);
  const [b, h] = useState(false);
  const [N, S] = useState(false);
  const [M, B] = useState(false);
  const [R, D] = useState(null);
  const ne =
    isEdit && splitWords(value).join(",") !== splitWords(saved).join(",");
  const [j, Z] = useState(false);
  const z = useRef(null);
  const A = useRef(null);
  const J = useRef(false);
  const $ = useRef("");
  const F = useRef("");
  const ge = useRef(0);
  useAnchoredPanel({
    open: f,
    anchor: z,
    panelRef: A,
    gap: 6,
    matchWidth: true,
    onClose: () => c(false),
  });
  const Ae = useCallback(
    async (I = false) => {
      if (!isEdit || !sid || J.current || (!I && $.current === sid)) {
        return;
      }
      const ee = ++ge.current;
      J.current = true;
      S(true);
      B(false);
      try {
        const de = await fetchNetworkInterfaces(sid);
        if (ee !== ge.current) {
          return;
        }
        D(de);
        h(true);
        $.current = sid;
      } catch {
        if (ee === ge.current) {
          B(true);
        }
      } finally {
        if (ee === ge.current) {
          J.current = false;
          S(false);
        }
      }
    },
    [isEdit, sid],
  );
  useEffect(() => {
    if (!(!isEdit || !sid || F.current === sid)) {
      if ($.current !== sid) {
        h(false);
        D(null);
      }
      B(false);
      F.current = sid;
      Ae(false);
    }
  }, [isEdit, sid, Ae]);
  // 保存后等节点按新设置上报一次，再看它实际统计的是哪块网卡
  const savedRef = useRef(saved);
  useEffect(() => {
    if (savedRef.current === saved) {
      return;
    }
    savedRef.current = saved;
    const I = window.setTimeout(() => void Ae(true), 5000);
    return () => window.clearTimeout(I);
  }, [saved, Ae]);
  const we = useMemo(() => new Set(splitWords(value)), [value]);
  const _e = useMemo(
    () => reportServerSource(R?.deviceSelection),
    [R?.deviceSelection],
  );
  const Q = useMemo(() => {
    if (!R) {
      return [];
    }
    const I = new Set(R.recommended || []);
    return (R.devices || []).filter((ee) => I.has(ee.name));
  }, [R]);
  const T = (name) => {
    const ee = splitWords(value);
    const de = ee.indexOf(name);
    if (de >= 0) {
      ee.splice(de, 1);
    } else {
      ee.push(name);
    }
    onChange(ee.join(", "));
  };
  const se = isEdit
    ? ne
      ? "未保存"
      : N
        ? "检测中…"
        : M
          ? "读取失败，可直接手填"
          : _e.text
    : "默认自动选择";
  const placeholder =
    !value.trim() && isEdit && b && _e.text && _e.text !== "全网卡兜底"
      ? _e.text
      : "eth0 / ens18（留空自动选择）";
  const P = (I) => {
    const ee = we.has(I.name);
    return (
      <button
        type="button"
        className="srv-device-option"
        aria-pressed={ee}
        onClick={() => T(I.name)}
        key={I.name}
      >
        <div className="flex items-center gap-2">
          <span
            className="srv-device-option-check"
            data-checked={ee ? "true" : "false"}
          >
            <I_2 name="selected" size="xs" tone="accent" />
          </span>
          <span className="srv-mono-text font-medium">{I.name}</span>
          <span className="srv-muted-note ml-auto">
            {formatBytes(I.totalBytes)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pl-6">
          <span className="srv-muted-note">
            {"In "}
            {formatBytes(I.inBytes)}
            {" / Out "}
            {formatBytes(I.outBytes)}
          </span>
          {I.isDefaultDevice ? <Badge tone="accent">默认路由</Badge> : null}
          {I.isRecommended ? <Badge tone="success">推荐</Badge> : null}
          {I.isVirtual ? <Badge tone="neutral">虚拟</Badge> : null}
        </div>
      </button>
    );
  };
  return (
    <FormField
      label="网络设备"
      htmlFor={id}
      labelAction={
        <span className="flex flex-wrap items-center gap-2">
          <span
            className={
              (_e.tone === "error" || M) && !ne
                ? "srv-danger-text text-xs"
                : "srv-muted-note"
            }
          >
            {se}
          </span>
          {isEdit && M && !N ? (
            <button
              type="button"
              className="srv-text-link"
              onClick={() => void Ae(true)}
            >
              重试
            </button>
          ) : null}
        </span>
      }
      hint="留空自动选择，支持逗号分隔多网卡合计"
    >
      <div ref={z} className="flex items-center gap-2">
        <Input
          id={id}
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(I) => onChange(I.target.value)}
        />
        {isEdit ? (
          <Button
            size="sm"
            aria-expanded={f}
            onClick={() => {
              const I = !f;
              c(I);
              if (I && !b && !M) {
                Ae(false);
              }
            }}
          >
            推荐
          </Button>
        ) : null}
      </div>
      {f &&
        isEdit &&
        createPortal(
          <div ref={A} className="ds-popover srv-device-popover">
            <div className="srv-device-popover-head">
              可多选，流量按所选网卡合计
            </div>
            {N ? (
              <div className="srv-device-popover-empty">正在检测网卡…</div>
            ) : M ? (
              <div className="srv-device-popover-empty flex flex-col gap-2">
                <span className="srv-danger-text">
                  网卡列表读取失败，可直接手动填写
                </span>
                <div>
                  <Button
                    size="sm"
                    icon="refresh"
                    onClick={() => void Ae(true)}
                  >
                    重试读取
                  </Button>
                </div>
              </div>
            ) : !R || R.devices.length === 0 ? (
              <div className="srv-device-popover-empty">暂无网卡记录</div>
            ) : (
              <>
                <div className="srv-device-popover-list">
                  {Q.length > 0 ? (
                    Q.map(P)
                  ) : (
                    <div className="srv-device-popover-empty">
                      暂无稳定推荐，可展开下方全部网卡选择
                    </div>
                  )}
                </div>
                <div className="srv-device-popover-all">
                  <button
                    type="button"
                    className="srv-device-all-toggle"
                    aria-expanded={j}
                    onClick={() => Z((I) => !I)}
                  >
                    <span>全部网卡（{R.devices.length}）</span>
                    <I_2
                      name={j ? "collapse" : "expand"}
                      size="xs"
                      tone="muted"
                    />
                  </button>
                  {j ? (
                    <div className="srv-device-popover-list">
                      {R.devices.map(P)}
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </div>,
          document.body,
        )}
    </FormField>
  );
}
const elementIds = {
  commandOutput: "srv-enroll-command-output",
  allowExec: "srv-enroll-allow-exec",
  snProxyUrl: "srv-sn-proxy-url",
  snCommandOutput: "srv-sn-command-output",
  validityInput: "srv-enroll-setting-validity",
  permanentCheckbox: "srv-enroll-setting-permanent",
  reportUrlInput: "srv-enroll-setting-report-url",
};
function InstallCommandPanel({
  groups,
  defaultReportServer,
  installScriptUrl,
  installContext,
  initialPlatform,
  onRetry,
  onSwitchToManual,
  onSettingsSaved,
  onGrantChanged,
  onSmartDownloadEnabled,
}) {
  const B = installContext?.setting?.autodiscovery;
  if (!B) {
    return (
      <Card title="一条命令接入">
        <S_3
          kind="error"
          title="接入设置加载失败"
          reason="未能读取节点接入设置，请重试或切换为手动 / SSH 配置"
          onRetry={onRetry}
        />
        <div className="admin-enroll-manual-row">
          <span className="admin-enroll-hint">
            不方便在服务器直接运行命令？
          </span>
          <Button
            variant="ghost"
            size="sm"
            icon="terminal"
            onClick={onSwitchToManual}
          >
            通过 SSH 由面板代装
          </Button>
        </div>
      </Card>
    );
  }
  const initialMode =
    B.defaultCommunicationMode === "passive" ? "passive" : "active";
  const initialAgentPort = Math.min(
    65535,
    Math.max(1, Math.trunc(Number(B.defaultAgentPort) || 9999)),
  );
  const initialValidityMinutes =
    B.enrollmentValidityMinutes === null
      ? null
      : Math.max(1, Math.trunc(Number(B.enrollmentValidityMinutes) || 30));
  const initialGroupId =
    B.defaultGroup && groups.some((j) => j.id === B.defaultGroup)
      ? B.defaultGroup
      : groups.find((j) => j.isDefault)?.id || groups[0]?.id || "default";
  return (
    <EnrollWorkbench
      variant="section"
      title="一条命令接入"
      groups={groups}
      defaultReportServer={defaultReportServer}
      installScriptUrl={installScriptUrl}
      initialMode={initialMode}
      initialAgentPort={initialAgentPort}
      initialValidityMinutes={initialValidityMinutes}
      initialGroupId={initialGroupId}
      initialRequireApproval={B.requireApproval !== false}
      initialReportServerUrl={String(B.reportServerUrl || "").trim()}
      initialActiveGrantId={String(B.currentEnrollmentGrantId || "").trim()}
      initialPlatform={initialPlatform === "windows" ? "windows" : "linux"}
      panelDownloadEnabled={
        installContext?.setting?.agent_download_mode !== "github"
      }
      verifyDownloadMode
      autoSaveSettings
      showSettings
      showSpecialNetwork
      showJoinStatus
      elementIds={elementIds}
      onSwitchToManual={onSwitchToManual}
      onSettingsSaved={onSettingsSaved}
      onGrantChanged={onGrantChanged}
      onSmartDownloadEnabled={onSmartDownloadEnabled}
    />
  );
}
function capabilityReport(result) {
  const a = [];
  const n = (s, body) => {
    if (body) {
      a.push(`  响应样本(${s}):`);
      for (const f of String(body).slice(0, 800).split(`
`)) {
        a.push(`    ${f}`);
      }
    }
  };
  for (const s of ["stat", "ping", "tcping"]) {
    const o = result[s];
    if (!o) {
      continue;
    }
    const f =
      s === "stat" && typeof o.reason === "string" && o.reason.includes("等待");
    a.push(`[${s}] ${o.available ? "可用" : "不可用"} - ${o.reason || "未知"}`);
    if (o.mode) {
      a.push(`  模式: ${o.mode === "active" ? "主动" : "被动"}`);
    }
    if (o.channelLabel) {
      a.push(`  检测方式: ${o.channelLabel}`);
    }
    if (f) {
      a.push("  说明: 主动模式需等待节点下一次有效上报才能确认通讯");
    }
    if (o.lastReportAt) {
      a.push(`  最后上报: ${formatAnyTime(o.lastReportAt)}`);
    }
    if (o.httpStatus) {
      a.push(`  HTTP状态: ${o.httpStatus}`);
    }
    n(s, o.body);
  }
  if (result.resolvedInfo) {
    const s = result.resolvedInfo;
    a.push("", "[地址解析]");
    a.push(`  目标地址: ${s.resolvedHost || "(空)"}`);
    a.push(`  完整 URL: ${s.resolvedUrl || "(空)"}`);
    a.push(`  地址来源: ${s.sourceLabel || "未知"}`);
    if (s.isLoopback) {
      a.push(
        "  注意: 目标是回环地址，除非节点与面板在同一台机器上，否则面板会访问到自己",
      );
    }
  }
  return a.join(`
`);
}
function CapabilityDialog({
  open,
  serverName,
  loading,
  error,
  result,
  onClose,
  onRecheck,
}) {
  const b = error
    ? error
    : result
      ? capabilityReport(result)
      : "";
  const h = (N) => {
    if (loading) {
      return <Badge tone="info">检测中…</Badge>;
    }
    if (error || !result) {
      return <Badge tone="neutral">—</Badge>;
    }
    const S = result[N];
    const M = S?.reason || "未知";
    if (S?.available) {
      return <Badge tone="success">可用</Badge>;
    }
    if (N === "stat" && M.includes("等待")) {
      return <Badge tone="warning">等待上报（{M}）</Badge>;
    }
    return <Badge tone="danger">不可用（{M}）</Badge>;
  };
  return (
    <Drawer
      open={open}
      size="normal"
      title="Agent 能力检测"
      description={serverName}
      onClose={onClose}
      footer={
        <>
          {onRecheck ? (
            <Button icon="refresh" disabled={loading} onClick={onRecheck}>
              重新检测
            </Button>
          ) : null}
          <Button variant="primary" onClick={onClose}>
            关闭
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5" data-capability-drawer>
        <div className="srv-panel flex flex-col gap-2">
          {["stat", "ping", "tcping"].map((N) => (
            <div className="flex items-center justify-between gap-2" key={N}>
              <span className="srv-mono-text">{N}</span>
              {h(N)}
            </div>
          ))}
        </div>
        {result?.resolvedInfo?.isLoopback ? (
          <Banner tone="warning">
            目标是回环地址（{result.resolvedInfo.resolvedHost}
            ），除非节点与面板同机，否则面板会请求到自己。
          </Banner>
        ) : null}
        {b ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="srv-field-label">可读明细</span>
              <Button
                size="sm"
                icon="copy"
                onClick={async () => {
                  const N = await copyText(b);
                  n_2(
                    N ? "已复制检测明细" : "复制失败",
                    N ? "success" : "warning",
                  );
                }}
              >
                复制明细
              </Button>
            </div>
            <pre className="srv-log-pre" data-capability-details>
              {b}
            </pre>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
function InstallProgressDrawer({ state, onClose, onRetry }) {
  const s = state?.phase === "running" || state?.phase === "verifying";
  const o = !!state?.title?.includes("卸载");
  const f = o
    ? "卸载可能需要几分钟，关闭抽屉不会中断后台卸载"
    : "安装可能需要几分钟，关闭抽屉不会中断后台安装";
  const description = state?.subtitle ? `${state.subtitle} · ${f}` : f;
  const [b, h] = useState(false);
  useEffect(() => {
    if (!state || !s) {
      h(false);
    }
  }, [state, s]);
  const N = () => {
    if (s) {
      h(true);
      return;
    }
    onClose();
  };
  return (
    <>
      <Drawer
        open={!!state}
        size="normal"
        title={state?.title || "SSH 运维进度"}
        description={description}
        onClose={N}
        footer={
          state ? (
            <>
              {state.log ? (
                <Button
                  icon="copy"
                  onClick={async () => {
                    const S = await copyText(state.log);
                    n_2(
                      S ? "已复制日志" : "复制失败",
                      S ? "success" : "warning",
                    );
                  }}
                >
                  复制日志
                </Button>
              ) : null}
              {state.phase === "error" && onRetry ? (
                <Button variant="primary" icon="refresh" onClick={onRetry}>
                  重试
                </Button>
              ) : null}
              <Button
                variant={
                  state.phase === "error" && onRetry ? "default" : "primary"
                }
                onClick={N}
              >
                关闭
              </Button>
            </>
          ) : null
        }
      >
        {state ? (
          <div
            className="flex flex-col gap-3.5"
            data-install-progress-phase={state.phase}
          >
            <div className="srv-panel flex items-center gap-2.5">
              {state.phase === "running" || state.phase === "verifying" ? (
                <>
                  <I_2 name="loading" size="sm" spin />
                  {state.phase === "verifying" ? (
                    <Badge tone="info">{state.badgeLabel || "核验中"}</Badge>
                  ) : null}
                </>
              ) : (
                <Badge
                  tone={
                    state.phase === "success"
                      ? "success"
                      : state.phase === "warning"
                        ? "warning"
                        : "danger"
                  }
                  dot
                >
                  {state.badgeLabel ||
                    (state.phase === "success"
                      ? "已完成"
                      : state.phase === "warning"
                        ? "待确认"
                        : "失败")}
                </Badge>
              )}
              <span className="srv-field-label">{state.statusText}</span>
            </div>
            {state.log ? (
              <pre className="srv-log-pre" data-install-progress-log>
                {state.log}
              </pre>
            ) : null}
          </div>
        ) : null}
      </Drawer>
      <ConfirmDialog
        open={b}
        title={o ? "卸载仍在进行中" : "安装仍在进行中"}
        message={
          o
            ? "关闭抽屉不会中断后台卸载，但会停止当前页面的日志更新。确认关闭？"
            : "关闭抽屉不会中断后台安装，但会停止当前页面的日志更新与上线核验。确认关闭？"
        }
        confirmLabel="仍然关闭"
        cancelLabel="继续查看"
        tone="danger"
        onCancel={() => h(false)}
        onConfirm={() => {
          h(false);
          onClose();
        }}
      />
    </>
  );
}
function SshAuthDialog({ request, onCancel, onSubmit }) {
  const [s, o] = useState("password");
  const [f, c] = useState("");
  const [b, h] = useState("");
  const [N, S] = useState("");
  const [M, B] = useState("");
  useEffect(() => {
    if (request) {
      o("password");
      c("");
      h("");
      S("");
      B("");
    }
  }, [request]);
  if (!request) {
    return null;
  }
  const R = () => {
    if (s === "privateKey") {
      const D = normalizePrivateKey(b);
      if (!D) {
        B("输入 SSH 私钥");
        return;
      }
      onSubmit({
        privateKey: D,
        ...(N.trim()
          ? {
              passphrase: N,
            }
          : {}),
      });
    } else {
      if (!f.trim()) {
        B("输入 SSH 密码");
        return;
      }
      onSubmit({
        password: f,
      });
    }
  };
  return (
    <D_2
      title={request.title || "一次性 SSH 认证"}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>取消</Button>
          <Button variant="primary" onClick={R}>
            {request.confirmLabel || "继续"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-onetime-ssh-dialog>
        <p className="srv-muted-note">
          {request.subtitle || "本次凭据仅用于当前操作，不会保存到服务器。"}
        </p>
        <div className="srv-panel srv-mono-text">
          {request.username || "root"}@{request.host || "未填主机"}:
          {request.port || 22}
        </div>
        <SegmentedControl
          role="group"
          ariaLabel="SSH 认证方式"
          value={s}
          options={[
            {
              value: "password",
              label: "密码",
            },
            {
              value: "privateKey",
              label: "私钥",
            },
          ]}
          onChange={(D) => {
            o(D);
            B("");
          }}
        />
        {s === "password" ? (
          <FormField label="SSH 密码" htmlFor="srv-onetime-password">
            <Input
              id="srv-onetime-password"
              type="password"
              autoComplete="off"
              value={f}
              onChange={(D) => {
                c(D.target.value);
                B("");
              }}
            />
          </FormField>
        ) : (
          <>
            <FormField label="SSH 私钥" htmlFor="srv-onetime-key">
              <Textarea
                id="srv-onetime-key"
                rows={4}
                mono
                value={b}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                onChange={(D) => {
                  h(D.target.value);
                  B("");
                }}
                onBlur={() => {
                  if (b.trim()) {
                    h(normalizePrivateKey(b));
                  }
                }}
                onPaste={(D) => {
                  const ne = D.clipboardData?.getData("text");
                  if (ne && ne.includes("BEGIN ")) {
                    D.preventDefault();
                    h(normalizePrivateKey(ne));
                    B("");
                  }
                }}
              />
            </FormField>
            <FormField
              label="私钥口令（选填）"
              htmlFor="srv-onetime-passphrase"
            >
              <Input
                id="srv-onetime-passphrase"
                type="password"
                autoComplete="off"
                value={N}
                onChange={(D) => S(D.target.value)}
              />
            </FormField>
          </>
        )}
        {M ? <Banner tone="danger">{M}</Banner> : null}
      </div>
    </D_2>
  );
}
function ModeSwitchDialog({
  open,
  fromMode,
  toMode,
  loading,
  result,
  reinstallCommand,
  onClose,
  onRecheck,
  onSshUpgrade,
  onCopyReinstallCmd,
}) {
  if (!open) {
    return null;
  }
  const S = fromMode === "active" ? "主动模式" : "被动模式";
  const M = toMode === "active" ? "主动模式" : "被动模式";
  const B = !!(
    result &&
    !result.ok &&
    result.checks.some(
      (R) => !R.ok && (R.key === "task_poll" || R.key === "agent_version"),
    )
  );
  return (
    <D_2
      title="通信模式切换预检"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button
            variant="primary"
            icon="refresh"
            disabled={loading}
            onClick={onRecheck}
          >
            {loading ? "正在检测…" : "重新检测"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-mode-switch-preflight>
        <p className="srv-muted-note">
          切换方向：
          <strong>
            {S}
            {" → "}
            {M}
          </strong>
        </p>
        {loading ? (
          <div className="srv-panel flex items-center gap-2">
            <I_2 name="loading" size="sm" spin />
            <span className="srv-field-label">正在获取 Agent 状态…</span>
          </div>
        ) : result ? (
          <>
            {result.checks.length > 0 ? (
              <div className="flex flex-col gap-2">
                {result.checks.map((R) => (
                  <div
                    className="srv-panel flex items-start justify-between gap-2"
                    key={R.key}
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="srv-field-label">
                        {R.label || R.title || R.key}
                      </span>
                      {R.message || R.detail ? (
                        <span className="srv-muted-note">
                          {R.message || R.detail}
                        </span>
                      ) : null}
                    </div>
                    <Badge tone={R.ok ? "success" : "danger"}>
                      {R.ok ? "通过" : "未通过"}
                    </Badge>
                  </div>
                ))}
              </div>
            ) : result.message ? (
              <Banner tone="warning">{result.message}</Banner>
            ) : null}
            {B ? (
              <div className="flex flex-col gap-2">
                {onSshUpgrade ? (
                  <div className="srv-panel flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="srv-field-label">
                        方案 1：通过 SSH 更新 Agent
                      </div>
                      <p className="srv-muted-note">
                        更新完成后点击「重新检测」即可继续保存
                      </p>
                    </div>
                    <Button size="sm" variant="primary" onClick={onSshUpgrade}>
                      SSH 更新 Agent
                    </Button>
                  </div>
                ) : null}
                {onCopyReinstallCmd ? (
                  <div className="srv-panel flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="srv-field-label">
                          方案 2：在节点上执行更新命令
                        </div>
                        <p className="srv-muted-note">
                          执行完成后点击「重新检测」，通过后自动继续保存
                        </p>
                      </div>
                      <Button
                        size="sm"
                        icon="copy"
                        onClick={onCopyReinstallCmd}
                      >
                        复制更新命令
                      </Button>
                    </div>
                    {reinstallCommand ? (
                      <Textarea
                        readOnly
                        mono
                        rows={3}
                        value={reinstallCommand}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </D_2>
  );
}
function UninstallConfirm({ open, serverName, onCancel, onConfirm }) {
  const [o, f] = useState("");
  useEffect(() => {
    if (open) {
      f("");
    }
  }, [open]);
  if (!open) {
    return null;
  }
  const c = o.trim() === "UNINSTALL";
  return (
    <D_2
      title="卸载 Agent？"
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>取消</Button>
          <Button tone="danger" disabled={!c} onClick={onConfirm}>
            卸载 Agent
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-uninstall-confirm-dialog>
        <p className="srv-dialog-warn">
          将通过服务器已保存的 SSH 连接卸载「{serverName || "该服务器"}」上的
          Agent。卸载后节点将停止监控上报，需重新安装才能恢复；面板中的节点记录和历史数据保留。
        </p>
        <FormField
          label="输入 UNINSTALL 确认卸载"
          htmlFor="srv-uninstall-confirm-input"
          required
        >
          <Input
            id="srv-uninstall-confirm-input"
            mono
            value={o}
            placeholder="UNINSTALL"
            onChange={(b) => f(b.target.value)}
            onKeyDown={(b) => {
              if (b.key === "Enter" && c) {
                b.preventDefault();
                onConfirm();
              }
            }}
          />
        </FormField>
      </div>
    </D_2>
  );
}
function ManualCommandDialog({ title, content, onClose }) {
  if (content) {
    return (
      <D_2
        title={title}
        onClose={onClose}
        footer={
          <>
            <Button
              icon="copy"
              onClick={async () => {
                const s = await copyText(content);
                n_2(
                  s
                    ? "已复制命令"
                    : "浏览器拦截了自动复制，请选中下方文本手动复制",
                  s ? "success" : "warning",
                );
              }}
            >
              再次尝试复制
            </Button>
            <Button variant="primary" onClick={onClose}>
              关闭
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2.5" data-manual-copy-dialog>
          <p className="srv-muted-note">
            自动复制未成功，请手动选中并复制下方命令：
          </p>
          <Textarea
            readOnly
            mono
            rows={4}
            value={content}
            onFocus={(s) => s.currentTarget.select()}
          />
        </div>
      </D_2>
    );
  }
  return null;
}
function useLocalVaultEnabled(t) {
  const [a, n] = useState(t);
  useEffect(() => {
    n(t);
  }, [t]);
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const s = (o) => {
      const o_detail = o.detail;
      if (o_detail && typeof o_detail["local-vault"] === "boolean") {
        n(o_detail["local-vault"]);
        if (!o_detail["local-vault"]) {
          lockVault();
        }
      }
    };
    document.addEventListener("ds:plugins-change", s);
    return () => document.removeEventListener("ds:plugins-change", s);
  }, []);
  return a;
}
function useSshAuthPrompt(t) {
  const [a, n] = useState(null);
  const [s, o] = useState("");
  const [f, c] = useState("");
  const [b, h] = useState(false);
  const N = useRef(null);
  const [request, M] = useState(null);
  const B = useRef(null);
  useEffect(
    () => () => {
      if (N.current) {
        N.current(false);
        N.current = null;
      }
      if (B.current) {
        B.current(null);
        B.current = null;
      }
    },
    [],
  );
  const R = useCallback(
    (z) =>
      new Promise((resolve) => {
        if (N.current) {
          N.current(false);
        }
        N.current = resolve;
        o("");
        c("");
        h(false);
        n({
          title: "解锁本地 SSH 保险箱",
          subtitle: z,
        });
      }),
    [],
  );
  const promptOneTimeAuth = useCallback(
    (z) =>
      new Promise((resolve) => {
        if (B.current) {
          B.current(null);
        }
        B.current = resolve;
        M(z);
      }),
    [],
  );
  const ne = useCallback((z) => {
    const N_current = N.current;
    N.current = null;
    n(null);
    o("");
    c("");
    h(false);
    N_current?.(z);
  }, []);
  const U = useCallback(async () => {
    if (!b) {
      if (!s.trim()) {
        c("输入保险箱口令");
        return;
      }
      h(true);
      c("");
      try {
        await unlockVault(s);
        ne(true);
      } catch (error) {
        if (
          error instanceof DOMException &&
          (error.name === "OperationError" || error.name === "DataError")
        ) {
          c("口令错误或本地保险箱数据已损坏");
        } else {
          c(
            error instanceof Error && error.message
              ? error.message
              : "口令错误或本地保险箱数据已损坏",
          );
        }
      } finally {
        h(false);
      }
    }
  }, [b, s, ne]);
  const resolveSshAuth = useCallback(
    async (z) => {
      const { purpose, sid = "", ctx, manual, saved, allowDraftFallback } = z;
      const we = manual?.password || "";
      const _e = manual?.privateKey?.trim()
        ? normalizePrivateKey(manual.privateKey)
        : "";
      const Q = manual?.passphrase || "";
      if (we || _e) {
        const I = {};
        if (we) {
          I.password = we;
        }
        if (_e) {
          I.privateKey = _e;
        }
        if (_e && Q) {
          I.passphrase = Q;
        }
        return {
          ok: true,
          source: "manual",
          override: I,
          testAuth: I,
        };
      }
      if (manual?.sshKeySourceSid) {
        return {
          ok: true,
          source: "manual",
          override: undefined,
          usesServerSavedKeySource: true,
          testAuth: {
            sshKeySourceSid: manual.sshKeySourceSid,
          },
        };
      }
      if (t) {
        await restoreVaultSession();
        const I = vaultState();
        if (
          I.supported &&
          hasVaultEntry(sid, ctx, {
            allowDraftFallback,
          })
        ) {
          if (
            !I.unlocked &&
            !(await R(
              purpose === "test"
                ? "当前节点已在本地保险箱保存 SSH 凭据，解锁后即可用于本次连接测试。"
                : "当前节点已在本地保险箱保存 SSH 凭据，解锁后将优先使用本地凭据执行安装。",
            ))
          ) {
            return {
              ok: false,
              canceled: true,
            };
          }
          const ee = readVaultEntry(sid, ctx, {
            allowDraftFallback,
          });
          const de = credentialPayload(ee);
          if (de) {
            return {
              ok: true,
              source: "vault",
              override: de,
              testAuth: de,
            };
          }
        }
      }
      const { saved: saved_1, passwordInvalidated } = reconcileSavedAuth(
        saved,
        z.savedTarget,
        ctx,
      );
      if (saved_1?.hasSavedPassword || saved_1?.hasSavedPrivateKey) {
        if (purpose === "test") {
          const testAuth = maskedCredentials(saved_1 || {}, Q);
          if (testAuth) {
            return {
              ok: true,
              source: "saved",
              testAuth,
            };
          }
        } else {
          return {
            ok: true,
            source: "saved",
            override: undefined,
          };
        }
      }
      const P = await promptOneTimeAuth({
        title: z.oneTimeTitle || "一次性 SSH 认证",
        subtitle: passwordInvalidated
          ? purpose === "test"
            ? "地址、端口或用户名已修改，请重新输入密码。本次仅用于测试连接，不会保存到服务器"
            : "地址、端口或用户名已修改，请重新输入密码。本次仅用于当前 SSH 安装，不会保存到服务器"
          : z.oneTimeSubtitle ||
            (purpose === "test"
              ? "本次凭据仅用于测试连接，不会保存到服务器。"
              : "本次凭据仅用于当前 SSH 安装，不会保存到服务器。"),
        host: ctx.host,
        port: ctx.port,
        username: ctx.username,
        confirmLabel:
          z.oneTimeConfirmLabel || (purpose === "test" ? "开始测试" : "继续"),
      });
      if (P) {
        return {
          ok: true,
          source: "onetime",
          override: P,
          testAuth: P,
        };
      }
      return {
        ok: false,
        canceled: true,
      };
    },
    [t, R, promptOneTimeAuth],
  );
  const dialogs = (
    <>
      {a ? (
        <D_2
          title={a.title}
          busy={b}
          onClose={() => ne(false)}
          footer={
            <>
              <Button disabled={b} onClick={() => ne(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                loading={b}
                disabled={!s.trim()}
                onClick={() => void U()}
              >
                {b ? "正在解锁…" : "解锁"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3" data-vault-unlock-dialog>
            <p className="srv-muted-note">{a.subtitle}</p>
            <FormField
              label="保险箱口令"
              htmlFor="srv-vault-unlock-passphrase"
              required
            >
              <Input
                id="srv-vault-unlock-passphrase"
                type="password"
                autoComplete="current-password"
                value={s}
                placeholder="输入保险箱口令"
                onChange={(z) => {
                  o(z.target.value);
                  c("");
                }}
                onKeyDown={(z) => {
                  if (z.key === "Enter") {
                    z.preventDefault();
                    U();
                  }
                }}
              />
            </FormField>
            {f ? <Banner tone="danger">{f}</Banner> : null}
          </div>
        </D_2>
      ) : null}
      <SshAuthDialog
        request={request}
        onCancel={() => {
          const B_current = B.current;
          B.current = null;
          M(null);
          B_current?.(null);
        }}
        onSubmit={(z) => {
          const B_current = B.current;
          B.current = null;
          M(null);
          B_current?.(z);
        }}
      />
    </>
  );
  return {
    resolveSshAuth,
    promptOneTimeAuth,
    dialogs,
  };
}
const ONLINE_WAIT_MS = 60000;
const ONLINE_POLL_MS = 3000;
function waitingOnlineText(desiredMode, a = {}) {
  const n = Math.round(
    (Number.isFinite(a.timeoutMs) ? Number(a.timeoutMs) : ONLINE_WAIT_MS) /
      1000,
  );
  if (desiredMode === "active") {
    const o = String(a.reportAddress || "").trim();
    return `Agent 已安装，但 ${n} 秒内未收到节点上报。检查节点能否访问上报地址${o ? `（${o}）` : ""}`;
  }
  const s = String(a.apiPort || "").trim();
  return `Agent 已安装，但面板 ${n} 秒内未能连接节点。检查防火墙是否放行 API 端口${s ? ` ${s}` : ""}`;
}
const DISABLED_INSTALL_NOTE =
  "Agent 已安装，但节点是停用状态，面板不接它的连接：先启用这台节点";
async function waitForOnline(t, a) {
  if (a.disabled) {
    return {
      state: "disabled",
      message: DISABLED_INSTALL_NOTE,
    };
  }
  const timeoutMs =
    Number.isFinite(a.timeoutMs) && Number(a.timeoutMs) > 0
      ? Number(a.timeoutMs)
      : ONLINE_WAIT_MS;
  const s =
    Number.isFinite(a.intervalMs) && Number(a.intervalMs) > 0
      ? Number(a.intervalMs)
      : ONLINE_POLL_MS;
  const o = Date.now() + timeoutMs;
  let f = false;
  let c = 0;
  while (true) {
    if (a.isAborted()) {
      return {
        state: "abandoned",
        message: "",
      };
    }
    try {
      const h = await fetchOnlineStatus();
      if (a.isAborted()) {
        return {
          state: "abandoned",
          message: "",
        };
      }
      c = 0;
      const N = h?.[t];
      if (
        N &&
        ((N.stat && typeof N.stat === "object" && !N.stat.offline) ||
          N.online === true)
      ) {
        return {
          state: "online",
          message: "Agent 已安装，节点已上线",
        };
      }
      f = true;
    } catch {
      if (a.isAborted()) {
        return {
          state: "abandoned",
          message: "",
        };
      }
      c += 1;
      if (c >= 3) {
        return {
          state: "unverified",
          message:
            "安装脚本已执行，未能核验节点状态，可在编辑页点击「Agent 检测」查看",
        };
      }
    }
    if (Date.now() >= o) {
      break;
    }
    const b = Math.min(o, Date.now() + s);
    while (Date.now() < b) {
      const h = Math.min(200, Math.max(10, b - Date.now()));
      await new Promise((resolve) => setTimeout(resolve, h));
      if (a.isAborted()) {
        return {
          state: "abandoned",
          message: "",
        };
      }
    }
  }
  if (f) {
    return {
      state: "timeout",
      message: waitingOnlineText(a.desiredMode, {
        reportAddress: a.reportAddress,
        apiPort: a.apiPort,
        timeoutMs,
      }),
    };
  }
  return {
    state: "unverified",
    message:
      "安装脚本已执行，未能核验节点状态，可在编辑页点击「Agent 检测」查看",
  };
}
function upgradeResultText(t) {
  const a = t.message || (t.ok ? "已发起升级" : "升级 Agent 失败");
  const n = t.details?.currentVersion;
  const s =
    t.details?.verification?.confirmedVersion || t.details?.targetVersion;
  if (n && s && !a.includes(s)) {
    return `${a}（${n} → ${s}）`;
  }
  if (s && !a.includes(s)) {
    return `${a}（目标版本 ${s}）`;
  }
  return a;
}
function SshSection({
  mode,
  sid = "",
  values,
  savedSshTarget,
  credentialPresence,
  credentialWarning,
  localVaultEnabled,
  hostOptional,
  onChange,
  onCredentialsCleared,
  onFocusPasswordRequired,
}) {
  const M = mode === "edit";
  const [B, R] = useState(false);
  const [D, ne] = useState(false);
  const [U, j] = useState(null);
  const [Z, z] = useState(null);
  const [A, J] = useState("");
  const [$, F] = useState(() => credentialPresence.hasSavedPrivateKey);
  const [ge, Ae] = useState([]);
  const [we, _e] = useState(false);
  const [Q, T] = useState(false);
  const [se, y] = useState(null);
  const [P, I] = useState(() => vaultState());
  const ee = useLocalVaultEnabled(localVaultEnabled);
  const [de, H] = useState(null);
  const [ke, He] = useState("");
  const [ye, l] = useState("");
  const [Ve, K] = useState(false);
  const Pe = useRef(null);
  const Ye = useRef(null);
  const { confirm, dialog } = useConfirm();
  const { withReauth, dialog: dialog_1 } = useReauthDialog();
  const { resolveSshAuth, dialogs } = useSshAuthPrompt(ee);
  useEffect(() => {
    if (!ee) {
      H(null);
      He("");
      l("");
      I(vaultState());
    }
  }, [ee]);
  useEffect(
    () =>
      subscribeVault(() => {
        I(vaultState());
      }),
    [],
  );
  useEffect(() => {
    j(null);
    z(null);
    R(false);
    ne(false);
  }, [sid]);
  useEffect(() => {
    if (!credentialPresence.hasSavedPassword) {
      j(null);
    }
  }, [credentialPresence.hasSavedPassword]);
  useEffect(() => {
    if (!credentialPresence.hasSavedPassphrase) {
      z(null);
    }
  }, [credentialPresence.hasSavedPassphrase]);
  useEffect(() => {
    _e(true);
    fetchSshKeySources(sid)
      .then(Ae)
      .catch(() => Ae([]))
      .finally(() => _e(false));
  }, [sid]);
  useEffect(() => {
    if (ee) {
      restoreVaultSession().then(() => {
        I(vaultState());
      });
    }
  }, [ee]);
  const Ue = {
    host: values.host,
    port: values.port,
    username: values.username,
  };
  const { saved, passwordInvalidated } = reconcileSavedAuth(
    M ? credentialPresence : undefined,
    M ? savedSshTarget : undefined,
    {
      host: values.host,
      port: values.port,
      username: values.username,
    },
  );
  const nt = !!saved?.hasSavedPassword;
  const vn =
    credentialPresence.hasSavedPassword ||
    credentialPresence.hasSavedPrivateKey;
  const ut = nt || credentialPresence.hasSavedPrivateKey;
  const Ke = passwordInvalidated && !values.password;
  const Xe = ee && hasVaultEntry(M ? sid : "", Ue);
  const vt = Xe ? "当前：本地" : ut ? "当前：数据库" : "当前：未配置";
  useEffect(() => {
    if (passwordInvalidated) {
      j(null);
      if (!values.password) {
        R(false);
      }
    }
  }, [passwordInvalidated, values.password]);
  useEffect(() => {
    if (!M || !sid || typeof window === "undefined") {
      return;
    }
    const Y = (Se) => {
      if (Se?.detail?.sid === sid) {
        j(null);
        z(null);
        R(false);
        ne(false);
      }
    };
    window.addEventListener("nodelux:server-saved", Y);
    return () => window.removeEventListener("nodelux:server-saved", Y);
  }, [M, sid]);
  const mt = async (Y) => {
    const Se = Y === "password";
    const Ee = Se ? B : D;
    const ct = Se ? values.password : values.passphrase;
    const yn = Se ? nt : credentialPresence.hasSavedPassphrase;
    if (Ee) {
      if (Se) {
        R(false);
      } else {
        ne(false);
      }
      return;
    }
    if (!ct && M && sid && yn) {
      if ((Se ? U : Z) !== null) {
        if (Se) {
          R(true);
        } else {
          ne(true);
        }
        return;
      }
      if (A) {
        return;
      }
      J(Y);
      try {
        const We = await withReauth(
          Se ? "查看已保存的 SSH 密码" : "查看已保存的私钥口令",
          () => revealSecret(sid, Y),
        );
        if (!We.ok) {
          return;
        }
        if (Se) {
          j(We.value);
          R(true);
        } else {
          z(We.value);
          ne(true);
        }
      } catch (error) {
        const ft = d_2(error, Se ? "读取密码" : "读取私钥口令", {
          method: "POST",
        });
        if (ft.message) {
          n_2(ft.message, "error");
        }
      } finally {
        J("");
      }
      return;
    }
    if (Se) {
      R(true);
    } else {
      ne(true);
    }
  };
  const kt = async () => {
    if (Q) {
      return;
    }
    if (!values.host.trim() || !values.username.trim()) {
      n_2("填写主机地址和用户名后测试连接", "warning");
      return;
    }
    const Y = await resolveSshAuth({
      purpose: "test",
      sid: M ? sid : "",
      ctx: {
        host: values.host.trim(),
        port: Number(values.port) || 22,
        username: values.username.trim(),
      },
      manual: {
        password: values.password,
        privateKey: values.privateKey,
        passphrase: values.passphrase,
        sshKeySourceSid: values.sshKeySourceSid,
      },
      saved: M ? credentialPresence : undefined,
      savedTarget: M ? savedSshTarget : undefined,
      oneTimeTitle: "一次性 SSH 认证",
      oneTimeSubtitle:
        "当前未填写或未保存 SSH 凭据，请输入本次测试使用的密码或私钥。",
      oneTimeConfirmLabel: "开始测试",
    });
    if (!Y.ok) {
      return;
    }
    T(true);
    y(null);
    let Se = false;
    try {
      const Ee = Y.testAuth || {};
      const ct = await runWithToast(
        () =>
          testSsh({
            host: values.host.trim(),
            port: Number(values.port) || 22,
            username: values.username.trim(),
            password: Ee.password,
            privateKey: Ee.privateKey,
            passphrase: Ee.passphrase,
            sshKeySourceSid: Ee.sshKeySourceSid,
            serverId: M ? sid : undefined,
          }),
        {
          action: "SSH 连接测试",
          silentError: true,
        },
      );
      if (ct.ok) {
        y({
          ok: true,
          text: ct.value,
        });
        n_2(ct.value, "success");
      } else {
        y({
          ok: false,
          text: ct.message,
          hostKeyChanged: M && hasErrorCode(ct.error, "SSH_HOST_KEY_CHANGED"),
        });
        n_2(ct.message, "error");
        Se = isPasswordRequiredError(ct.error);
      }
    } finally {
      T(false);
    }
    if (Se) {
      if (onFocusPasswordRequired) {
        onFocusPasswordRequired();
      } else {
        const Ee = document.getElementById("srv-ssh-password");
        Ee?.scrollIntoView?.({
          block: "center",
        });
        Ee?.focus();
        Ee?.select?.();
      }
    }
  };
  const trustHostKey = async () => {
    if (
      !(await confirm({
        title: "信任新的 SSH 指纹？",
        message:
          "只有确认这台服务器重装过系统、换过 SSH 密钥时才这样做。没动过服务器却提示指纹变了，可能有人在中间冒充它。",
        confirmLabel: "信任新指纹",
        tone: "danger",
      }))
    ) {
      return;
    }
    try {
      const Y = await withReauth("信任新的 SSH 指纹", () => trustNewHostKey(sid));
      if (!Y.ok) {
        return;
      }
      y(null);
      n_2("已清除旧指纹，正在重新测试", "success");
      await kt();
    } catch (error) {
      n_2(d_2(error, "清除旧指纹", { method: "DELETE" }).message || "清除旧指纹失败", "error");
    }
  };
  const Ge = async () => {
    if (
      !M ||
      !sid ||
      !(await confirm({
        title: "清除已保存 SSH 认证？",
        message:
          "清除后将移除面板数据库中该节点的 SSH 密码、私钥和口令，无法恢复。",
        confirmLabel: "清除认证",
        tone: "danger",
      }))
    ) {
      return;
    }
    if (
      (
        await runWithToast(() => clearSshCredentials(sid), {
          action: "清除已保存认证",
          method: "DELETE",
          successMessage: "已清除服务器保存的 SSH 认证",
        })
      ).ok
    ) {
      j(null);
      z(null);
      R(false);
      ne(false);
      onChange({
        password: "",
        privateKey: "",
        passphrase: "",
        sshKeySourceSid: "",
      });
      onCredentialsCleared?.();
    }
  };
  const bn = (Y) => {
    if (!Y) {
      return;
    }
    const fileReader = new FileReader();
    fileReader.onload = () => {
      const Ee = typeof fileReader.result === "string" ? fileReader.result : "";
      const ct = extractPrivateKey(Ee);
      if (ct) {
        onChange({
          privateKey: ct,
          sshKeySourceSid: "",
        });
        F(true);
        n_2("已读取私钥文件内容", "success");
      }
    };
    fileReader.readAsText(Y);
  };
  const O = () => {
    H(null);
    He("");
    l("");
  };
  const ve = (Y) => {
    const Se = vaultState();
    I(Se);
    if (!Se.supported) {
      n_2(Se.supportReason || "当前浏览器不支持本地加密保险箱", "warning");
      return;
    }
    if (Y === "save" && !values.password.trim() && !values.privateKey.trim()) {
      n_2("先填写 SSH 密码或私钥再保存到本地", "warning");
      return;
    }
    He("");
    l("");
    H(Y);
  };
  const De = !P.exists && de !== "unlock";
  const lt = de === "unlock" || !P.exists || !P.unlocked;
  const gt = De && ke.length > 0 && ke.length < MIN_VAULT_PASSPHRASE;
  const It = (Y) => {
    if (
      Y instanceof DOMException &&
      (Y.name === "OperationError" || Y.name === "DataError")
    ) {
      return "口令错误或本地保险箱数据已损坏";
    }
    // TypeError 是浏览器连不上面板时抛的，自带的说明是英文
    if (Y instanceof Error && !(Y instanceof TypeError) && Y.message && !("status" in Y)) {
      return Y.message;
    }
    return (
      d_2(Y, "本地保险箱操作", {
        method: "POST",
      }).message || "本地保险箱操作失败"
    );
  };
  const tn = async () => {
    if (!de || Ve) {
      return;
    }
    const Y = vaultState();
    I(Y);
    if (!Y.supported) {
      n_2(Y.supportReason || "当前浏览器不支持本地加密保险箱", "warning");
      return;
    }
    const Se = de === "unlock" || !Y.exists || !Y.unlocked;
    const Ee = !Y.exists && de !== "unlock";
    if (Se && !ke.trim()) {
      n_2("输入保险箱口令", "warning");
      return;
    }
    if (Ee && ke.length < MIN_VAULT_PASSPHRASE) {
      n_2(`保险箱口令至少 ${MIN_VAULT_PASSPHRASE} 个字符`, "warning");
      return;
    }
    if (Ee && ke !== ye) {
      n_2("两次输入的保险箱口令不一致", "warning");
      return;
    }
    K(true);
    try {
      const ct = Se ? ke : "";
      if (de === "unlock") {
        await unlockVault(ke);
        I(vaultState());
        O();
        n_2("本地 SSH 保险箱已解锁", "success");
        return;
      }
      const yn = M ? sid : "";
      if (de === "save") {
        if (!values.password.trim() && !values.privateKey.trim()) {
          n_2("先填写 SSH 密码或私钥再保存到本地", "warning");
          return;
        }
        await saveVaultEntry(
          ct,
          {
            sid: yn,
            host: values.host.trim(),
            port: Number(values.port) || 22,
            username: values.username.trim(),
            password: values.password || undefined,
            privateKey: values.privateKey.trim()
              ? normalizePrivateKey(values.privateKey)
              : undefined,
            passphrase: values.passphrase || undefined,
            updatedAt: new Date().toISOString(),
          },
          Ue,
        );
        I(vaultState());
        O();
        n_2("已保存到本地 SSH 保险箱", "success");
      } else if (de === "migrate" && sid) {
        const ie = await withReauth("导出服务器已保存的 SSH 凭据", () =>
          exportSshCredentials(sid),
        ).catch((error) => {
          // 这一步只是读出来，没成功就什么都没动
          const why = d_2(error, "读取服务器保存的 SSH 凭据", {
            read: true,
            object: "服务器保存的 SSH 凭据",
          }).message;
          throw new Error(why || "读取服务器保存的 SSH 凭据失败");
        });
        if (!ie.ok) {
          return;
        }
        await saveVaultEntry(
          ct,
          {
            sid,
            host: values.host.trim(),
            port: Number(values.port) || 22,
            username: values.username.trim(),
            ...ie.value,
            updatedAt: new Date().toISOString(),
          },
          Ue,
        );
        if (!(await deleteVaultEntry(sid, ct || undefined, Ue))) {
          throw new Error("本地保险箱写入校验失败，未清除服务器保存认证");
        }
        try {
          await clearSshCredentials(sid);
        } catch (error) {
          // 本地已经存好了，只差清掉面板上的那份：说清楚停在哪一步
          const why = d_2(error, "清除服务器保存的认证", {
            method: "DELETE",
          }).message;
          I(vaultState());
          O();
          n_2(
            `已存到本地保险箱，但服务器上的那份还没清掉（${why || "清除失败"}），请点「清除已保存认证」再试`,
            "warning",
          );
          return;
        }
        onChange({
          password: "",
          privateKey: "",
          passphrase: "",
        });
        onCredentialsCleared?.();
        I(vaultState());
        O();
        n_2("已迁移到本地保险箱并清除服务器保存认证", "success");
      }
    } catch (error) {
      I(vaultState());
      n_2(It(error), "error");
    } finally {
      K(false);
    }
  };
  const jn = () => {
    const Y = exportVault();
    if (!Y) {
      n_2("当前浏览器暂无本地保险箱数据", "info");
      return;
    }
    saveBlob(
      new Blob([Y], {
        type: "application/json",
      }),
      `nodelux-ssh-vault-${B_1.dateKey(Date.now())}.json`,
    );
    n_2("已导出本地保险箱备份", "success");
  };
  const Pt = (Y) => {
    if (!Y) {
      return;
    }
    const fileReader = new FileReader();
    fileReader.onload = async () => {
      const Ee = String(fileReader.result || "");
      if (
        await confirm({
          title: "导入本地 SSH 保险箱？",
          message:
            "导入将覆盖当前浏览器内已有的本地保险箱数据，原数据无法恢复，且导入后需重新解锁。",
          confirmLabel: "覆盖并导入",
          tone: "danger",
        })
      ) {
        try {
          importVault(Ee);
          I(vaultState());
          n_2("已导入本地保险箱备份，请重新输入口令解锁", "success");
        } catch (error) {
          n_2(error instanceof Error ? error.message : "导入失败", "error");
        }
      }
    };
    fileReader.readAsText(Y);
  };
  const _n = async () => {
    if (
      await confirm({
        title: "清空本地 SSH 保险箱？",
        message: "将删除当前浏览器内保存的全部本地 SSH 凭据，且无法恢复。",
        confirmLabel: "清空本地",
        tone: "danger",
      })
    ) {
      resetVault();
      I(vaultState());
      n_2("已清空本地保险箱", "success");
    }
  };
  return (
    <Card
      title="SSH 连接配置"
      subtitle="面板登录节点安装 Agent、使用网页终端时用的 SSH 连接"
      icon="plug"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            tone={Xe ? "info" : ut ? "success" : "neutral"}
            data-ssh-auth-source
          >
            {vt}
          </Badge>
          {ut ? (
            <Badge tone="success">
              {credentialPresence.hasSavedPrivateKey
                ? "已保存私钥"
                : "已保存密码"}
            </Badge>
          ) : null}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {credentialWarning ? (
          <Banner tone="warning">{credentialWarning}</Banner>
        ) : null}
        <div className="srv-form-grid-3">
          <FormField
            label="主机地址"
            htmlFor="srv-ssh-host"
            required={!hostOptional}
            hint={
              hostOptional
                ? "支持域名、IPv4 或 IPv6；探针主动上报的节点可留空，要用网页终端时再填"
                : "支持域名、IPv4 或 IPv6"
            }
          >
            <Input
              id="srv-ssh-host"
              value={values.host}
              placeholder="192.168.1.1 或 example.com"
              onChange={(Y) =>
                onChange({
                  host: Y.target.value,
                })
              }
            />
          </FormField>
          <FormField label="SSH 端口" htmlFor="srv-ssh-port">
            <NumberInput
              id="srv-ssh-port"
              min={1}
              max={65535}
              value={values.port}
              placeholder="22"
              onChange={(Y) =>
                onChange({
                  port: Y.target.value,
                })
              }
            />
          </FormField>
          <FormField label="用户名" htmlFor="srv-ssh-username">
            <Input
              id="srv-ssh-username"
              autoCapitalize="none"
              autoCorrect="off"
              value={values.username}
              placeholder="root"
              onChange={(Y) =>
                onChange({
                  username: Y.target.value,
                })
              }
            />
          </FormField>
          <FormField
            label="SSH 密码"
            htmlFor="srv-ssh-password"
            hint={
              Ke ? (
                <span
                  className="text-theme-warning"
                  role="status"
                  data-ssh-password-moved
                >
                  地址、端口或用户名已修改，请重新输入密码
                </span>
              ) : M && nt ? (
                "已脱敏保存，留空保持不变"
              ) : undefined
            }
          >
            <div className="flex items-center gap-2">
              <Input
                id="srv-ssh-password"
                type={B ? "text" : "password"}
                autoComplete="new-password"
                value={values.password || (B && U !== null ? U : "")}
                placeholder={M && nt ? "已保存，留空保持不变" : "输入 SSH 密码"}
                onChange={(Y) => {
                  if (U !== null) {
                    j(null);
                  }
                  onChange({
                    password: Y.target.value,
                  });
                }}
              />
              <IconButton
                size="sm"
                icon={
                  A === "password"
                    ? "loading"
                    : B
                      ? "hide-password"
                      : "show-password"
                }
                spin={A === "password"}
                disabled={!!A}
                label={B ? "隐藏密码" : "显示密码"}
                onClick={() => void mt("password")}
              />
            </div>
          </FormField>
          <FormField
            label="复用已有节点私钥"
            htmlFor="srv-ssh-key-source"
            hint={
              ge.length > 0
                ? "选择后保存时由服务端复制私钥，不经浏览器明文传输"
                : undefined
            }
          >
            <Select
              id="srv-ssh-key-source"
              ariaLabel="复用已有节点私钥"
              disabled={we}
              value={values.sshKeySourceSid}
              options={[
                {
                  value: "",
                  label: "不复用",
                },
                ...ge.map((Y) => ({
                  value: Y.sid,
                  label: Y.name,
                })),
              ]}
              onChange={(sshKeySourceSid) =>
                onChange({
                  sshKeySourceSid,
                  ...(sshKeySourceSid
                    ? {
                        privateKey: "",
                      }
                    : {}),
                })
              }
            />
          </FormField>
          <FormField label="私钥文件" htmlFor="srv-ssh-key-upload">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={Pe}
                id="srv-ssh-key-upload"
                type="file"
                hidden
                onChange={(Y) => {
                  bn(Y.target.files?.[0]);
                  Y.target.value = ""; // 再选同一个文件也要有反应
                }}
              />
              <Button
                size="sm"
                icon="upload"
                onClick={() => Pe.current?.click()}
              >
                上传私钥
              </Button>
              <Button
                size="sm"
                icon="key"
                aria-expanded={$}
                onClick={() => F((Y) => !Y)}
              >
                {$ ? "收起私钥框" : "手动粘贴私钥"}
              </Button>
            </div>
          </FormField>
        </div>
        {$ ? (
          <div className="srv-panel flex flex-col gap-3">
            <FormField
              label="SSH 私钥内容"
              htmlFor="srv-ssh-private-key"
              hint={
                M && credentialPresence.hasSavedPrivateKey
                  ? "已保存私钥不回显，留空保持不变；支持 RSA / ED25519 / PKCS8"
                  : "支持 RSA / ED25519 / PKCS8 格式"
              }
            >
              <Textarea
                id="srv-ssh-private-key"
                rows={4}
                mono
                value={values.privateKey}
                placeholder={
                  M && credentialPresence.hasSavedPrivateKey
                    ? "已保存，留空保持不变"
                    : "-----BEGIN OPENSSH PRIVATE KEY-----"
                }
                onChange={(Y) =>
                  onChange({
                    privateKey: Y.target.value,
                    sshKeySourceSid: "",
                  })
                }
                onBlur={() => {
                  if (values.privateKey.trim()) {
                    const Y = normalizePrivateKey(values.privateKey);
                    if (Y !== values.privateKey) {
                      onChange({
                        privateKey: Y,
                        sshKeySourceSid: "",
                      });
                    }
                  }
                }}
                onPaste={(Y) => {
                  const Se = Y.clipboardData?.getData("text");
                  if (Se && Se.includes("BEGIN ")) {
                    Y.preventDefault();
                    onChange({
                      privateKey: normalizePrivateKey(Se),
                      sshKeySourceSid: "",
                    });
                  }
                }}
              />
            </FormField>
            <FormField
              label="私钥口令"
              htmlFor="srv-ssh-passphrase"
              hint={
                M && credentialPresence.hasSavedPassphrase
                  ? "已保存，留空保持不变"
                  : undefined
              }
            >
              <div className="flex items-center gap-2">
                <Input
                  id="srv-ssh-passphrase"
                  type={D ? "text" : "password"}
                  autoComplete="new-password"
                  value={values.passphrase || (D && Z !== null ? Z : "")}
                  placeholder={
                    M && credentialPresence.hasSavedPassphrase
                      ? "已保存，留空保持不变"
                      : "如私钥有加密口令则填写"
                  }
                  onChange={(Y) => {
                    if (Z !== null) {
                      z(null);
                    }
                    onChange({
                      passphrase: Y.target.value,
                    });
                  }}
                />
                <IconButton
                  size="sm"
                  icon={
                    A === "passphrase"
                      ? "loading"
                      : D
                        ? "hide-password"
                        : "show-password"
                  }
                  spin={A === "passphrase"}
                  disabled={!!A}
                  label={D ? "隐藏私钥口令" : "显示私钥口令"}
                  onClick={() => void mt("passphrase")}
                />
              </div>
            </FormField>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            icon="test-connection"
            loading={Q}
            disabled={!values.host.trim()}
            onClick={() => void kt()}
          >
            {Q ? "正在测试…" : "测试 SSH 连接"}
          </Button>
          {se ? (
            <Badge tone={se.ok ? "success" : "danger"}>{se.text}</Badge>
          ) : null}
          {se?.hostKeyChanged ? (
            <Button size="sm" onClick={() => void trustHostKey()}>
              信任新指纹
            </Button>
          ) : null}
          {M && vn ? (
            <Button
              className="ml-auto"
              size="sm"
              tone="danger"
              icon="clear"
              onClick={() => void Ge()}
            >
              清除已保存认证
            </Button>
          ) : null}
        </div>
        {ee ? (
          <div className="srv-panel flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-sm">
                <I_2 name="lock" size="sm" tone="muted" />
                <span>本地 SSH 保险箱</span>
                <Badge
                  tone={
                    P.supported
                      ? P.unlocked
                        ? "success"
                        : "neutral"
                      : "warning"
                  }
                >
                  {P.supported
                    ? P.unlocked
                      ? `已解锁（${P.count}）`
                      : P.exists
                        ? `已锁定（${P.count}）`
                        : "未设置"
                    : "当前环境不支持"}
                </Badge>
              </div>
              <span
                className="srv-muted-note"
                data-tooltip="加密保存在当前浏览器本地存储中，口令无法找回"
              >
                仅存本浏览器
              </span>
            </div>
            {P.supported ? null : (
              <Banner tone="warning">
                {P.supportReason}；SSH 连接仍可正常使用
              </Banner>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {P.exists && !P.unlocked ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="key"
                  disabled={!P.supported}
                  onClick={() => ve("unlock")}
                >
                  解锁本地保险箱
                </Button>
              ) : null}
              <Button
                size="sm"
                icon="save"
                disabled={!P.supported}
                onClick={() => ve("save")}
              >
                保存到本地
              </Button>
              {M && vn ? (
                <Button
                  size="sm"
                  icon="backup"
                  disabled={!P.supported}
                  onClick={() => ve("migrate")}
                >
                  从服务器迁移到本地
                </Button>
              ) : null}
              <Button size="sm" icon="export" onClick={jn}>
                导出
              </Button>
              <input
                ref={Ye}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(Y) => {
                  Pt(Y.target.files?.[0]);
                  Y.target.value = "";
                }}
              />
              <Button
                size="sm"
                icon="import"
                onClick={() => Ye.current?.click()}
              >
                导入
              </Button>
              {P.unlocked ? (
                <Button
                  size="sm"
                  icon="lock"
                  onClick={() => {
                    lockVault();
                    I(vaultState());
                    n_2("已锁定本地保险箱", "info");
                  }}
                >
                  锁定
                </Button>
              ) : null}
              {P.exists ? (
                <Button
                  size="sm"
                  tone="danger"
                  icon="clear"
                  onClick={() => void _n()}
                >
                  清空本地
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {de ? (
        <D_2
          title={
            de === "unlock"
              ? "解锁本地 SSH 保险箱"
              : de === "migrate"
                ? "迁移 SSH 认证到本地保险箱"
                : De
                  ? "创建本地 SSH 保险箱"
                  : "保存到本地 SSH 保险箱"
          }
          busy={Ve}
          onClose={O}
          footer={
            <>
              <Button disabled={Ve} onClick={O}>
                取消
              </Button>
              <Button
                variant="primary"
                loading={Ve}
                disabled={
                  (lt && !ke.trim()) ||
                  (De && (ke.length < MIN_VAULT_PASSPHRASE || !ye.trim()))
                }
                onClick={() => void tn()}
              >
                {Ve ? "正在处理…" : "确认"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3.5">
            <p className="srv-dialog-warn">
              {de === "unlock"
                ? "输入本地保险箱口令解锁当前会话，后续 SSH 测试与安装将自动使用本地保存的凭据。"
                : lt
                  ? de === "migrate"
                    ? "迁移将把服务器保存的 SSH 凭据加密存入当前浏览器，校验落盘后再清除面板端保存的认证；口令无法找回。"
                    : De
                      ? `口令至少 ${MIN_VAULT_PASSPHRASE} 个字符，仅在本地生效且无法找回。`
                      : "输入本地保险箱口令进行加密保存；口令仅在本地生效且无法找回。"
                  : de === "migrate"
                    ? "将沿用当前已解锁的本地保险箱口令加密保存服务器凭据，回读校验通过后再清除面板端保存的认证。"
                    : "将沿用当前已解锁的本地保险箱口令加密保存当前表单中的 SSH 凭据。"}
            </p>
            {lt ? (
              <FormField
                label="保险箱口令"
                htmlFor="srv-vault-passphrase"
                required
                hint={
                  De ? `口令至少 ${MIN_VAULT_PASSPHRASE} 个字符` : undefined
                }
                error={
                  gt ? `口令至少 ${MIN_VAULT_PASSPHRASE} 个字符` : undefined
                }
              >
                <Input
                  id="srv-vault-passphrase"
                  type="password"
                  value={ke}
                  placeholder="输入保险箱口令"
                  onChange={(Y) => He(Y.target.value)}
                />
              </FormField>
            ) : null}
            {De ? (
              <FormField
                label="确认保险箱口令"
                htmlFor="srv-vault-passphrase-confirm"
                required
              >
                <Input
                  id="srv-vault-passphrase-confirm"
                  type="password"
                  value={ye}
                  placeholder="再次输入保险箱口令"
                  onChange={(Y) => l(Y.target.value)}
                />
              </FormField>
            ) : null}
          </div>
        </D_2>
      ) : null}
      {dialogs}
      {dialog}
      {dialog_1}
    </Card>
  );
}
const TAG_RESULT_STATES = {
  added: {
    tone: "success",
    label: "新增",
  },
  exists: {
    tone: "neutral",
    label: "已存在",
  },
  unknown: {
    tone: "warning",
    label: "结果未知",
  },
  failed: {
    tone: "danger",
    label: "失败",
  },
};
function TagsDrawer({ server = null, batchServers = [], onClose, onChanged }) {
  const o = !server && batchServers.length > 0;
  const [f, c] = useState(() => {
    if (server) {
      return server.tags;
    }
    return [];
  });
  const [b, h] = useState([]);
  const [N, S] = useState("");
  const [M, B] = useState(false);
  const [R, D] = useState(null);
  const ne = useMemo(
    () => batchServers.map((A) => A.sid).join(","),
    [batchServers],
  );
  useEffect(() => {
    if (server) {
      c(server.tags || []);
    }
    S("");
    D(null);
  }, [server?.sid, ne]);
  useEffect(() => {
    if (server) {
      c(server.tags || []);
    }
  }, [server]);
  useEffect(() => {
    if (!server && !o) {
      return;
    }
    const abortController = new AbortController();
    fetchTagCatalog(abortController.signal)
      .then(h)
      .catch(() => {});
    return () => abortController.abort();
  }, [server?.sid, o]);
  const U = useMemo(() => {
    if (!R) {
      return null;
    }
    const A = {
      added: 0,
      exists: 0,
      failed: 0,
      unknown: 0,
    };
    for (const J of R.items) {
      A[J.status] += 1;
    }
    return A;
  }, [R]);
  if (!server && !o) {
    return null;
  }
  const j = new Set(f.map((A) => A.name));
  const Z = async (A) => {
    const J = A.trim();
    if (!(!J || M)) {
      B(true);
      try {
        if (server) {
          if (j.has(J)) {
            n_2(`节点已包含标签「${J}」`, "info");
            return;
          }
          const T = await runWithToast(
            () =>
              addTag(server.sid, {
                name: J,
              }),
            {
              action: "添加标签",
            },
          );
          if (T.ok) {
            const se = [...f, T.value];
            c(se);
            S("");
            n_2(`已添加标签「${T.value.name}」`, "success");
            onChanged(se);
          }
          return;
        }
        const $ = [];
        for (const T of batchServers) {
          if (T.tags.some((se) => se.name === J)) {
            $.push({
              sid: T.sid,
              name: T.name,
              status: "exists",
              message: "已存在同名标签",
            });
            continue;
          }
          try {
            await addTag(T.sid, {
              name: J,
            });
            $.push({
              sid: T.sid,
              name: T.name,
              status: "added",
              message: "已新增",
            });
          } catch (error) {
            if (hasErrorCode(error, "TAG_EXISTS")) {
              $.push({
                sid: T.sid,
                name: T.name,
                status: "exists",
                message: "已存在同名标签",
              });
              continue;
            }
            const y = d_2(error, "添加标签", {
              method: "POST",
              overrides: {
                unknown: "未收到结果，标签可能已写入，请刷新确认",
              },
            });
            $.push({
              sid: T.sid,
              name: T.name,
              status: y.kind === "unknown" ? "unknown" : "failed",
              message:
                y.message ||
                (y.kind === "unknown"
                  ? "结果未知，请刷新确认"
                  : "添加标签失败"),
            });
          }
        }
        D({
          tagName: J,
          items: $,
        });
        if ($.every((T) => T.status === "added" || T.status === "exists")) {
          S(""); // 有没加上的就留着名称，再点一次就能补上
        }
        const F = $.filter((T) => T.status === "added").length;
        const ge = $.filter((T) => T.status === "exists").length;
        const Ae = $.filter((T) => T.status === "failed").length;
        const we = $.filter((T) => T.status === "unknown").length;
        const _e = [
          F > 0 && `新增 ${F} 台`,
          ge > 0 && `已存在 ${ge} 台`,
          Ae > 0 && `失败 ${Ae} 台`,
          we > 0 && `结果未知 ${we} 台`,
        ].filter(Boolean);
        const Q =
          Ae > 0 && F === 0 && we === 0
            ? "error"
            : Ae > 0 || we > 0
              ? "warning"
              : F > 0
                ? "success"
                : "info";
        n_2(`标签「${J}」：${_e.join("，")}`, Q);
        if (F > 0 || we > 0) {
          onChanged();
        }
      } finally {
        B(false);
      }
    }
  };
  const z = async (A) => {
    if (!(!server || M)) {
      B(true);
      try {
        if (
          (
            await runWithToast(() => removeTag(server.sid, A.id || A.name), {
              action: "删除标签",
              method: "DELETE",
              successMessage: `已删除标签「${A.name}」`,
            })
          ).ok
        ) {
          const $ = f.filter((F) => {
            if (A.id) {
              return F.id !== A.id;
            }
            return F.name !== A.name;
          });
          c($);
          onChanged($);
        }
      } finally {
        B(false);
      }
    }
  };
  return (
    <D_2
      title={
        server
          ? `编辑标签 · ${server.name}`
          : `批量添加标签（${batchServers.length} 个节点）`
      }
      busy={M}
      onClose={() => {
        if (!M) {
          onClose();
        }
      }}
      footer={
        <Button variant="primary" disabled={M} onClick={onClose}>
          完成
        </Button>
      }
    >
      <div className="flex flex-col gap-3.5">
        {o ? (
          <div className="srv-impact-box">
            <div className="srv-impact-title">
              本次目标节点（{batchServers.length}
              {" 台）"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {batchServers.map((A) => (
                <Badge tone="neutral" key={A.sid}>
                  {A.name}
                </Badge>
              ))}
            </div>
          </div>
        ) : null}
        {server ? (
          <div className="flex flex-col gap-2">
            <div className="srv-field-label">当前标签</div>
            {f.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {f.map((A) => (
                  <span className="srv-tag-chip" key={A.id || A.name}>
                    <span>{A.name}</span>
                    <button
                      type="button"
                      className="srv-tag-chip-del"
                      aria-label={`移除标签 ${A.name}`}
                      disabled={M}
                      onClick={() => void z(A)}
                    >
                      <I_2 name="close" size="xs" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="srv-muted-note">暂无标签</p>
            )}
          </div>
        ) : null}
        <form
          className="flex items-center gap-2"
          onSubmit={(A) => {
            A.preventDefault();
            Z(N);
          }}
        >
          <Input
            value={N}
            maxLength={20}
            placeholder="输入标签名称（区分大小写）"
            aria-label="标签名称"
            onChange={(A) => S(A.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            icon="add"
            disabled={M || !N.trim()}
          >
            添加
          </Button>
        </form>
        {b.length > 0 ? (
          <div className="flex flex-col gap-2">
            <div className="srv-field-label">已有标签</div>
            <div className="flex flex-wrap gap-1.5">
              {b.slice(0, 24).map((A) => (
                <Button
                  size="sm"
                  icon="tag"
                  disabled={M || (!o && j.has(A.name))}
                  onClick={() => void Z(A.name)}
                  key={A.name}
                >
                  {A.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {R && U ? (
          <div
            className="srv-impact-box"
            role="region"
            aria-label="批量标签结果"
          >
            <div className="srv-impact-title">标签「{R.tagName}」执行结果</div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <Badge tone="success">
                {"新增 "}
                {U.added}
              </Badge>
              <Badge tone="neutral">
                {"已存在 "}
                {U.exists}
              </Badge>
              {U.failed > 0 ? (
                <Badge tone="danger">
                  {"失败 "}
                  {U.failed}
                </Badge>
              ) : null}
              {U.unknown > 0 ? (
                <Badge tone="warning">
                  {"结果未知 "}
                  {U.unknown}
                </Badge>
              ) : null}
            </div>
            <div className="srv-upgrade-list">
              {R.items.map((A) => (
                <div className="srv-upgrade-item" key={A.sid}>
                  <div className="flex flex-col min-w-0">
                    <span className="srv-name-text">{A.name}</span>
                    <span className="srv-sub-text">{A.message}</span>
                  </div>
                  <Badge tone={TAG_RESULT_STATES[A.status].tone}>
                    {TAG_RESULT_STATES[A.status].label}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </D_2>
  );
}
const apiKey = "***MASKED***";
const maxLength = 1000;
const MAX_LISTED_ITEMS = 4;
const INSTALL_ONLINE_TIMEOUT_MS = 60000;
const INSTALL_POLL_MS = 3000;
const ROLLOUT_TIMEOUT_MS = 90000;
const OFFLINE_SWITCH_NOTE =
  "上报地址已保存，节点现在离线：连上后自动切换；旧地址已经不能用的，要到节点上重新运行安装命令";
const ROLLOUT_POLL_MS = 3000;
const LEAVE_SNOOZE_KEY = "nodelux_server_form_leave_snooze_until_v1";
const LEAVE_SNOOZE_MS = 720 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 3000;
const MAX_RETRIES = 10;
const AGENT_EXEC_STATES = {
  on: {
    label: "允许",
    tone: "success",
  },
  off: {
    label: "不允许",
    tone: "warning",
  },
  legacy: {
    label: "允许（Agent 版本较旧）",
    tone: "neutral",
  },
  unsupported: {
    label: "不支持",
    tone: "neutral",
  },
  unknown: {
    label: "未知",
    tone: "neutral",
  },
};
function agentExecDesc(t) {
  if (t.pendingOff) {
    return "已发出关闭要求，节点下次联系面板时生效";
  }
  switch (t.state) {
    case "on":
      return "面板可以在这台机器上运行定时任务的节点脚本";
    case "off":
      if (t.hasSsh) {
        return "面板不能在这台机器上运行脚本。要打开，点「经 SSH 打开」，或到节点上运行下面的命令";
      }
      return "面板不能在这台机器上运行脚本。要打开，到节点上运行下面的命令；存了 SSH 认证的，也可以在这里点「经 SSH 打开」";
    case "legacy":
      return "旧版 Agent 不受这个开关管，升级 Agent 后才能在本机关闭或远程关闭";
    case "unsupported":
      return "只有 Linux 节点支持面板运行脚本";
    default:
      return "还没收到这台机器的上报，节点在线后显示";
  }
}
function isLeaveSnoozed() {
  if (typeof localStorage === "undefined") {
    return false;
  }
  try {
    const t = Number(localStorage.getItem(LEAVE_SNOOZE_KEY) || "0");
    return Number.isFinite(t) && t > Date.now();
  } catch {
    return false;
  }
}
const PROTOCOL_OPTIONS = [
  {
    value: "none",
    label: "无",
  },
  {
    value: "ipv4",
    label: "v4",
  },
  {
    value: "ipv6",
    label: "v6",
  },
  {
    value: "dual",
    label: "双栈",
  },
  {
    value: "auto",
    label: "自动",
  },
];
// 切到被动模式要在节点上做的事：只有 Linux 上用 root 装的才有 nlxa 命令
const passiveHowTo = (port, hasNlxa) =>
  hasNlxa === false
    ? "复制安装命令，到那台机器重新运行一次"
    : `登录这台服务器运行 sudo nlxa mode passive ${port}（用普通账号装的没有这条命令，复制安装命令重新运行一次）`;
const ROTATE_KEY_NOTE =
  "保存后节点马上离线，要重新运行安装命令才能恢复，重启 Agent 没有用";
const DISABLED_NOTE = "监控、告警和前台展示会停，续费提醒和自动续期照常";
const VISIBILITY_OPTIONS = [
  {
    value: "1",
    label: "公开",
    description: "正常监控且对外展示",
    tone: "success",
  },
  {
    value: "2",
    label: "私有",
    description: "正常监控，仅后台可见",
    tone: "warning",
  },
  {
    value: "0",
    label: "停用",
    description: DISABLED_NOTE,
    tone: "danger",
  },
];
const API_MODE_OPTIONS = [
  {
    value: "active",
    label: "主动模式（推荐）",
    description: "被控 Agent 主动上报，无需放行端口 · 适合 NAT / 防火墙后",
  },
  {
    value: "passive",
    label: "被动模式",
    description:
      "面板连接节点 API 端口（默认 9999）获取监控数据并下发任务，需放行该端口；探针 0.3.8 起数据加密",
  },
];
function trimSlash(t) {
  return String(t || "")
    .trim()
    .replace(/\/+$/, "");
}
function isTaskRunning(t) {
  return !!(t && t !== "failed" && t !== "done" && t !== "completed");
}
function stableJson(t) {
  return JSON.stringify(t);
}
async function waitPageData(t, a) {
  const n = readInitialPageData();
  if (t(n)) {
    return n;
  }
  const s = pendingPageData();
  if (s) {
    try {
      const o = await s;
      if (t(o)) {
        return o;
      }
    } catch {}
  }
  return a();
}
function changedFields(t, a) {
  if (!t) {
    return [];
  }
  const n = [];
  if (t.apiMode !== a.apiMode) {
    n.push("通信模式");
  }
  if (t.apiKey !== a.apiKey || a.apiKeyRotated) {
    n.push("通信密钥");
  }
  if (t.apiPort.trim() !== a.apiPort.trim()) {
    n.push("API 端口");
  }
  if (t.apiHost.trim() !== a.apiHost.trim()) {
    n.push("被动自定义 API 地址");
  }
  if (trimSlash(t.reportServer) !== trimSlash(a.reportServer)) {
    n.push("上报地址");
  }
  if (t.reportInterval.trim() !== a.reportInterval.trim()) {
    n.push("上报间隔");
  }
  if (t.autoUpgradeEnabled !== a.autoUpgradeEnabled) {
    n.push("自动升级");
  }
  if (t.installPlatform !== a.installPlatform) {
    n.push("目标系统");
  }
  if (t.billing.device.trim() !== a.billing.device.trim()) {
    n.push("网络设备");
  }
  if (JSON.stringify(t.ssh) !== JSON.stringify(a.ssh)) {
    n.push("SSH 连接参数");
  }
  return n;
}
function emptyServerForm(reportServer = "", ctx = null) {
  return {
    name: "",
    status: 1,
    top: 0,
    groupIds: ["default"],
    installPlatform: "unix",
    protocolBadgeMode: "auto",
    protocolBadgeManual: "none",
    domainIpv6: false,
    landedIp: "",
    ipv6: "",
    locationManual: false,
    locationCode: "",
    locationNameZh: "",
    notes: "",
    recordOnlyMode: false,
    recordOnlyManual: false,
    apiMode: false,
    apiKey: "",
    apiKeyRotated: false,
    apiPort: "9999",
    apiHost: "",
    autoUpdateHostOnReport: false,
    autoUpdateIpv6OnReport: true,
    reportServer,
    reportInterval: String(ctx?.defaultReportInterval || 2),
    autoUpgradeEnabled: ctx?.defaultAutoUpgrade === true,
    allowRemoteExec: false,
    ssh: {
      host: "",
      port: "22",
      username: "root",
      password: "",
      privateKey: "",
      passphrase: "",
      sshKeySourceSid: "",
    },
    billing: {
      billingMode: "fixed",
      price: "",
      currency: "CNY",
      customCurrency: "",
      premiumAmount: "",
      premiumCurrency: "CNY",
      premiumCustomCurrency: "",
      manualRateCNY: "",
      cycle: "monthly",
      periodDays: "",
      startDate: "",
      expireDate: "",
      renewDay: 0,
      autoRenew: false,
      graceDays: "3",
      offlineAsNoRenew: false,
      overagePrice: "",
      paygoPrice: "",
      tieredRows: [],
      packageRows: [],
      packageAutoRenew: false,
      merchantId: "",
      affPublic: true,
      trafficLimit: "",
      trafficLimitUnit: "GB",
      trafficUnitBase: 1024,
      trafficDirection: "both",
      trafficRule: "monthly",
      trafficResetDay: "1",
      trafficResetTime: "",
      trafficCycle: "quarterly",
      trafficPeriodDays: "",
      trafficAnchorDate: "",
      trafficAlertPercent: "80",
      trafficCalibrationGb: "",
      device: "",
    },
    initialMuteMinutes: "",
  };
}
function formatResetMinute(resetMinute) {
  const a = Number(resetMinute);
  if (!Number.isInteger(a) || a < 0 || a >= 1440) {
    return "";
  }
  return `${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}
function parseResetMinute(trafficResetTime) {
  const a = /^(\d{1,2}):(\d{2})$/.exec(trafficResetTime.trim());
  if (!a) {
    return null;
  }
  const n = Number(a[1]);
  const s = Number(a[2]);
  if (n >= 0 && n <= 23 && s >= 0 && s <= 59) {
    return n * 60 + s;
  }
  return null;
}
// 单价存的是「分」，保留小数：每 GB 不到 1 分的单价也能存
function priceToCents(t) {
  if (String(t).trim() === "") {
    return null;
  }
  return Math.round(Number(t) * 1e6) / 1e4;
}
function centsToPrice(t) {
  if (t == null || t === "" || !(Number(t) >= 0)) {
    return "";
  }
  return String(Number((Number(t) / 100).toFixed(6)));
}
function tierRows(t, a) {
  const n = t.tiered?.tiers;
  if (!Array.isArray(n)) {
    return [];
  }
  const s = a ** 3;
  return n.map((o) => {
    const f = Number(o.upToBytes);
    const c = Number(o.upToGiB ?? o.upToGB);
    const h = Number(o.pricePerGiB ?? o.pricePerGB);
    return {
      upToGb:
        Number.isFinite(f) && f > 0
          ? String(Number((f / s).toFixed(2)))
          : Number.isFinite(c) && c > 0
            ? String(c)
            : "",
      pricePerGb:
        centsToPrice(o.pricePerGiBCents) ||
        (Number.isFinite(h) && h > 0 ? String(h) : ""),
    };
  });
}
function packageRows({ package: _package }, a) {
  const s = a ** 3;
  return {
    rows: Array.isArray(_package?.packages)
      ? _package.packages.map((f) => {
          const c = Number(f.sizeBytes);
          const b = Number(f.sizeGiB ?? f.sizeGB);
          const N = Number(f.price);
          return {
            sizeGb:
              Number.isFinite(c) && c > 0
                ? String(Number((c / s).toFixed(2)))
                : Number.isFinite(b) && b > 0
                  ? String(b)
                  : "",
            price:
              centsToPrice(f.priceCents ?? f.price_cents) ||
              (Number.isFinite(N) && N > 0 ? String(N) : ""),
          };
        })
      : [],
    autoRenew: _package?.autoRenewPackage !== false,
  };
}
function serverToForm(t) {
  const t_server = t.server;
  const n = t_server.data || {};
  const s = n.ssh || {};
  const o = n.api || {};
  const f = n.agentConfig || {};
  const c = n.billing || {};
  const b = n.traffic || {};
  const h = String(c.currency || "CNY").toUpperCase();
  const N = CURRENCIES.some((_e) => _e.code === h);
  const c_purchasePremium = c.purchasePremium;
  const M = c_purchasePremium?.currency || c.premiumCurrency || "CNY";
  const B = CURRENCIES.some((_e) => _e.code === M);
  const trafficUnitBase = Number(b.unitBase) === 1000 ? 1000 : 1024;
  const D = Number(t_server.traffic_limit || 0);
  let trafficLimit = "";
  let trafficLimitUnit = "GB";
  if (Number.isFinite(D) && D > 0) {
    const _e = D / trafficUnitBase ** 3;
    const tb = Number((_e / trafficUnitBase).toFixed(2));
    if (tb >= 1 && Math.abs(tb * trafficUnitBase - _e) < 0.005) {
      trafficLimit = String(tb);
      trafficLimitUnit = "TB";
    } else {
      trafficLimit = String(Number(_e.toFixed(2)));
    }
  }
  const j = String(b.cycle || "monthly");
  const trafficRule =
    String(b.cycleSource || "") === "billing"
      ? "follow"
      : j === "monthly"
        ? "monthly"
        : "independent";
  const z = !!(
    t.credentialPresence?.hasSavedPassword ||
    t.credentialPresence?.hasSavedPrivateKey
  );
  const groupIds =
    Array.isArray(t_server.group_ids) && t_server.group_ids.length > 0
      ? t_server.group_ids.map(String)
      : [String(t_server.group_id || "default")];
  const J = !!(
    t.credentialPresence?.hasAgentKey ||
    o._hasKey ||
    o.key === apiKey
  );
  const $ = String(c.billingMode || c.mode || "fixed");
  const billingMode = [
    "fixed",
    "overage",
    "paygo",
    "tiered",
    "package",
  ].includes($)
    ? $
    : "fixed";
  const ge = packageRows(c, trafficUnitBase);
  const Ae = c.overage?.pricePerGiBCents;
  const we = c.paygo?.pricePerGiBCents;
  return {
    name: String(t_server.name || ""),
    status: Number(t_server.status ?? 1),
    top: Number(t_server.top ?? 0) || 0,
    groupIds,
    installPlatform:
      n.installProfile?.platform === "windows" ? "windows" : "unix",
    protocolBadgeMode: n.protocolBadge?.mode === "manual" ? "manual" : "auto",
    protocolBadgeManual: String(n.protocolBadge?.manualValue || "none"),
    domainIpv6: s.domainIpv6 === true,
    landedIp: String(s.landed_ip || ""),
    ipv6: String(s.ipv6 || ""),
    locationManual: n.location?.manual === true,
    locationCode: String(n.location?.code || ""),
    locationNameZh: String(n.location?.name_zh || ""),
    notes: String(n.notes || ""),
    // 有主机地址的不算：以前没填 SSH 凭据添加的节点也被记成了仅记录
    recordOnlyMode: 
      (n.recordOnly === true && n.recordOnlyManual === true) ||
      (!s.host && !z && (n.recordOnly === true || !o.mode)),
    recordOnlyManual: n.recordOnlyManual === true,
    apiMode: o.mode === true,
    apiKey: String(o.key || (J ? apiKey : "")),
    apiKeyRotated: false,
    apiPort: String(o.port || 9999),
    apiHost: String(o.host || ""),
    autoUpdateHostOnReport: o.autoUpdateHostOnReport === true,
    autoUpdateIpv6OnReport: o.autoUpdateIpv6OnReport !== false,
    reportServer: String(f.reportServer || ""),
    reportInterval: String(f.reportInterval || 2),
    autoUpgradeEnabled: f.autoUpgradeEnabled === true,
    allowRemoteExec: false,
    ssh: {
      host: String(s.host || ""),
      port: String(s.port || 22),
      username: String(s.username || "root"),
      password: "",
      privateKey: "",
      passphrase: "",
      sshKeySourceSid: "",
    },
    billing: {
      billingMode,
      price: c.price != null && c.price !== "" ? String(c.price) : "",
      currency: N ? h : "CUSTOM",
      customCurrency: N ? "" : h,
      premiumAmount: String(c_purchasePremium?.amount ?? ""),
      premiumCurrency: B ? M : "CUSTOM",
      premiumCustomCurrency: B ? "" : M,
      manualRateCNY:
        c.manualRateCNY != null && c.manualRateCNY !== ""
          ? String(c.manualRateCNY)
          : "",
      cycle: String(c.cycle || "monthly"),
      periodDays: c.periodDays != null ? String(c.periodDays) : "",
      startDate: dateKeyOf(Number(c.startTime || 0) || null),
      expireDate: dateKeyOf(t_server.expire_time ?? null),
      renewDay: Number(c.renewDay) || 0,
      autoRenew: c.autoRenew === true,
      graceDays: c.graceDays != null ? String(c.graceDays) : "3",
      offlineAsNoRenew: c.offlineAsNoRenew === true,
      overagePrice: centsToPrice(Ae),
      paygoPrice: centsToPrice(we),
      tieredRows: tierRows(c, trafficUnitBase),
      packageRows: ge.rows,
      packageAutoRenew: ge.autoRenew,
      merchantId:
        t_server.merchant_id != null ? String(t_server.merchant_id) : "",
      affPublic: n.aff?.public !== false,
      trafficLimit,
      trafficLimitUnit,
      trafficUnitBase,
      trafficDirection: ["both", "out", "in", "max"].includes(
        String(t_server.traffic_direction),
      )
        ? String(t_server.traffic_direction)
        : "both",
      trafficRule,
      trafficResetDay: String(t_server.traffic_reset_day || 1),
      trafficResetTime: formatResetMinute(b.resetMinute),
      trafficCycle: j === "monthly" ? "quarterly" : j,
      trafficPeriodDays: b.periodDays != null ? String(b.periodDays) : "",
      trafficAnchorDate: dateKeyOf(Number(b.anchorTime || 0) || null),
      trafficAlertPercent: String(t_server.traffic_alert_percent || 80),
      trafficCalibrationGb: "",
      device: String(n.device || ""),
    },
    initialMuteMinutes: "",
  };
}
function ServerFormPage({ mode, sid = "" }) {
  const isEdit = mode === "edit";
  const s = useAdminBootstrap();
  const o = useAdminLocation();
  const { confirm, dialog } = useConfirm();
  const localVaultEnabled = useLocalVaultEnabled(
    s.plugins["local-vault"] !== false,
  );
  const { resolveSshAuth, dialogs } = useSshAuthPrompt(localVaultEnabled);
  const M = useMemo(() => {
    if (isEdit) {
      return "manual";
    }
    const i = new URLSearchParams(o.search).get("mode");
    if (i === "ssh" || i === "manual") {
      return "manual";
    }
    return "enroll";
  }, [isEdit, o.search]);
  const B = useMemo(() => {
    if (new URLSearchParams(o.search).get("platform") === "windows") {
      return "windows";
    }
    return "unix";
  }, [o.search]);
  const [R, D] = useState(M);
  const [initialPlatform, U] = useState(B);
  const [j, Z] = useState(() => {
    if (o.hash === "#billing") {
      return "billing";
    }
    if (o.hash === "#connection") {
      return "connection";
    }
    if (o.hash === "#advanced") {
      return "advanced";
    }
    return "basic";
  });
  const [z] = useState(() => {
    if (isEdit) {
      return null;
    }
    const ctx = readInitialPageData();
    if (ctx && Array.isArray(ctx.groups)) {
      return {
        ctx,
        fromCache: false,
        cacheAgeMs: 0,
      };
    }
    const d = readAddContextEntry();
    if (d) {
      return {
        ctx: d.data,
        fromCache: true,
        cacheAgeMs: Math.max(0, Date.now() - d.at),
      };
    }
    return null;
  });
  const A = z?.ctx ?? null;
  const [J] = useState(() => emptyServerForm("", A));
  const [$, F] = useState(() => {
    if (isEdit) {
      return true;
    }
    return !A;
  });
  const [ge, Ae] = useState(null);
  const [we, _e] = useState(() => A?.groups || []);
  const [Q, T] = useState(() => A?.merchants || []);
  const [se, y] = useState(() => A?.installScriptUrl || "");
  const [P, I] = useState(() => A?.pageDefaultReportServer || "");
  const [ee, de] = useState(() => A);
  const [H, ke] = useState(null);
  const [He, ye] = useState({
    hasSavedPassword: false,
    hasSavedPrivateKey: false,
    hasSavedPassphrase: false,
    hasAgentKey: false,
  });
  const [l, Ve] = useState(() => J);
  const [K, Pe] = useState(() => {
    if (!isEdit && A) {
      return J;
    }
    return null;
  });
  const latestAgent = useQuery(
    (signal) => fetchLatestAgentVersionQuiet(signal),
    [],
    {
      keepPrevious: true,
      cacheKey: "servers:latest-agent-version",
      staleTimeMs: 60000,
    },
  );
  const currentAgent = String(H?.server?.runtime?.agentVersion || "").trim();
  const agentStatus = agentVersionStatus(
    currentAgent,
    latestAgent.data,
    !latestAgent.loading,
  );
  const agentOutdated = agentStatus.key === "upgradeable";
  const [Ye, it] = useState(null);
  const [Je, Yt] = useState(null);
  const [pe, Ue] = useState("");
  const [Ie, pt] = useState(false);
  const [nt, vn] = useState(false);
  const [mt, kt] = useState(false);
  const [Ge, bn] = useState(null);
  const [O, ve] = useState("");
  const [De, lt] = useState(false);
  const [gt, It] = useState(false);
  const tn = useRef(0);
  const [jn, Pt] = useState(false);
  const [_n, Y] = useState(false);
  const Se = useRef(null);
  const [Ee, ct] = useState("");
  const [yn, ie] = useState(null);
  const [silenceRead, setSilenceRead] = useState("loading"); // 静默状态读到了没有
  const [We, ft] = useState(null);
  const [Sn, En] = useState("");
  const [dn, nn] = useState(false);
  const [muting, setMuting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [qn, Da] = useState("");
  const [wn, Dt] = useState(false);
  const [Wt, Un] = useState(false);
  const xt = useRef(false);
  const [La, Yn] = useState(0);
  const [xn, Ia] = useState(false);
  const [Cn, Aa] = useState("");
  const Wn = useRef(false);
  const [Gt, $n] = useState(null);
  const [Zn, m] = useState(null);
  const [X, Ce] = useState(null);
  const [ce, Oe] = useState(null);
  const [dt, Tt] = useState(null);
  const [bt, _t] = useState(null);
  const [le, ht] = useState(null);
  const [Nt, je] = useState("");
  const Nn = useRef(null);
  const [un, ga] = useState("");
  const [Zt, ha] = useState(false);
  const [va, Pa] = useState(false);
  const [ba, Ze] = useState("");
  const [Fn, An] = useState({
    open: false,
    loading: false,
    error: "",
    result: null,
  });
  const [Oa, yt] = useState(null);
  const [aa, Ba] = useState(null);
  const Rt = useRef(0);
  const Ua = useRef(0);
  const [ra, za] = useState(false);
  const [mn, Ma] = useState(null);
  const [$e, Qt] = useState(null);
  const et = useRef(true);
  const Ln = useRef(0);
  const sa = useRef(0);
  const Fa = useRef(0);
  const Xa = useRef(0);
  const Ha = useRef(new Set());
  const fn = useRef("");
  const kn = useRef(new Set());
  const ia = useRef("");
  const Le = useCallback((i) => {
    Ve((d) => ({
      ...d,
      ...i,
    }));
  }, []);
  const Jt = useMemo(
    () => K !== null && stableJson(l) !== stableJson(K),
    [l, K],
  );
  const er = useRef(Jt);
  er.current = Jt;
  const ya = useMemo(() => {
    if (isEdit && K) {
      return {
        host: K.ssh.host,
        port: K.ssh.port,
        username: K.ssh.username,
      };
    }
    return null;
  }, [isEdit, K]);
  const onFocusPasswordRequired = useCallback(() => {
    xt.current = true;
    Z("basic");
    Yn((i) => i + 1);
  }, []);
  useEffect(() => {
    if (!xt.current || j !== "basic" || wn || Wt || Cn) {
      return;
    }
    const srvSshPasswordElement = document.getElementById("srv-ssh-password");
    if (!(!srvSshPasswordElement || srvSshPasswordElement.disabled)) {
      xt.current = false;
      srvSshPasswordElement.scrollIntoView?.({
        block: "center",
      });
      srvSshPasswordElement.focus();
      srvSshPasswordElement.select?.();
    }
  }, [La, j, wn, Wt, Cn]);
  const Ds = useMemo(() => {
    if (!K) {
      return {
        basic: false,
        connection: false,
        billing: false,
        advanced: false,
      };
    }
    const i = (d, u) => JSON.stringify(d) === JSON.stringify(u);
    return {
      basic: !i(
        [
          l.name,
          l.status,
          l.top,
          l.groupIds,
          l.installPlatform,
          l.protocolBadgeMode,
          l.protocolBadgeManual,
          l.domainIpv6,
          l.landedIp,
          l.ipv6,
          l.locationManual,
          l.locationCode,
          l.recordOnlyMode,
          l.ssh,
        ],
        [
          K.name,
          K.status,
          K.top,
          K.groupIds,
          K.installPlatform,
          K.protocolBadgeMode,
          K.protocolBadgeManual,
          K.domainIpv6,
          K.landedIp,
          K.ipv6,
          K.locationManual,
          K.locationCode,
          K.recordOnlyMode,
          K.ssh,
        ],
      ),
      connection: !i(
        [
          l.apiMode,
          l.apiKey,
          l.apiKeyRotated,
          l.apiPort,
          l.apiHost,
          l.autoUpdateHostOnReport,
          l.autoUpdateIpv6OnReport,
          l.reportServer,
          l.reportInterval,
          l.autoUpgradeEnabled,
          l.billing.device,
        ],
        [
          K.apiMode,
          K.apiKey,
          K.apiKeyRotated,
          K.apiPort,
          K.apiHost,
          K.autoUpdateHostOnReport,
          K.autoUpdateIpv6OnReport,
          K.reportServer,
          K.reportInterval,
          K.autoUpgradeEnabled,
          K.billing.device,
        ],
      ),
      billing: !i(
        {
          ...l.billing,
          device: "",
        },
        {
          ...K.billing,
          device: "",
        },
      ),
      advanced: l.notes !== K.notes,
    };
  }, [K, l, isEdit]);
  useEffect(() => {
    _t(null);
  }, [isEdit, sid]);
  const la = K?.name.trim() ?? "";
  const ts = useMemo(() => window.location.pathname, [sid]);
  useEffect(() => {
    if (!(!isEdit || !la)) {
      emitPageTitle(ts, `${la} - 编辑服务器`);
    }
  }, [isEdit, la, ts]);
  const Qn = useCallback((i, d) => {
    Ha.current.add(i);
    Ve((u) => ({
      ...u,
      [i]: d,
    }));
  }, []);
  const sn = useCallback((i) => {
    Yt(i);
    const Ha_current = Ha.current;
    const u = i.reportServer || "";
    const w = i.reportInterval ? String(i.reportInterval) : "";
    const L = typeof i.autoUpgradeEnabled === "boolean";
    const me = i.autoUpgradeEnabled === true;
    Ve((Te) => ({
      ...Te,
      reportServer: !Ha_current.has("reportServer") && u ? u : Te.reportServer,
      reportInterval:
        !Ha_current.has("reportInterval") && w ? w : Te.reportInterval,
      autoUpgradeEnabled:
        !Ha_current.has("autoUpgradeEnabled") && L ? me : Te.autoUpgradeEnabled,
    }));
    Pe(
      (Te) =>
        Te && {
          ...Te,
          reportServer: u || Te.reportServer,
          reportInterval: w || Te.reportInterval,
          autoUpgradeEnabled: L ? me : Te.autoUpgradeEnabled,
        },
    );
  }, []);
  const Jn = useCallback(async () => {
    const i = ++Ln.current;
    const d = ++sa.current;
    const u = ++Fa.current;
    const w = ++Xa.current;
    setSilenceRead("loading");
    Ha.current.clear();
    Yt(null);
    fn.current = "";
    ga("");
    kn.current.clear();
    ia.current = "";
    F(true);
    Ae(null);
    try {
      if (isEdit) {
        const C = await waitPageData(
          (L) => !!(L && L.server?.sid === sid),
          () => fetchServerDetail(sid),
        );
        if (!et.current || i !== Ln.current) {
          return;
        }
        const re = serverToForm(C);
        ke(C);
        _e(C.groups || []);
        T(C.merchants || []);
        y(C.installScriptUrl || "");
        I(C.pageDefaultReportServer || "");
        ye(C.credentialPresence);
        Ve(re);
        Pe(re);
        if (typeof C.server?.runtime?.isOnline === "boolean") {
          it(C.server.runtime.isOnline);
        }
        fetchOnlineStatus()
          .then((L) => {
            if (!et.current || i !== Ln.current) {
              return;
            }
            const me = L?.[sid];
            if (me) {
              if (me.stat && typeof me.stat === "object") {
                it(!me.stat.offline);
              } else if (typeof me.online === "boolean") {
                it(me.online);
              } else if (me.stat === false || me.stat === 0 || me.stat === -1) {
                it(false);
              }
            }
          })
          .catch(() => {});
        fetchAgentConfig(sid)
          .then((L) => {
            if (!et.current || d !== sa.current) {
              return;
            }
            sn(L);
            const me = L.runtimeStatus?.reportServer;
            const Te = me?.rollout;
            if (me) {
              const tt = String(Te?.status || "").trim();
              if (isTaskRunning(tt)) {
                const Be = L.runtimeStatus?.controlPlane?.connected === false;
                _t({
                  kind: Be ? "offline" : "online",
                  target: trimSlash(
                    Te?.targetReportServer || me.configured || L.reportServer,
                  ),
                  previous: trimSlash(
                    Te?.previousReportServer ||
                      me.current ||
                      me.configured ||
                      "",
                  ),
                  reason: Be
                    ? "上报地址切换任务尚未完成，节点当前离线，请执行恢复命令"
                    : "上报地址切换任务进行中，请等待节点确认",
                });
              } else {
                _t((Be) => {
                  if (!Be || tt === "failed") {
                    return null;
                  }
                  const In = trimSlash(me.configured || L.reportServer);
                  const Bt = trimSlash(me.current);
                  const Xt = trimSlash(Be.target);
                  if (In && Xt && In === Xt && (!Bt || Bt === Xt)) {
                    return null;
                  }
                  return Be;
                });
              }
            }
          })
          .catch(() => {});
        lt(true);
        ve("");
        fetchAgentExec(sid)
          .then((L) => {
            if (et.current && i === Ln.current) {
              bn(L);
              ve("");
            }
          })
          .catch((L) => {
            if (et.current && i === Ln.current) {
              const me = d_2(L, "读取脚本权限状态", {
                read: true,
                object: "脚本权限状态",
              });
              bn(null);
              ve(me.message || "开关状态读取失败");
            }
          })
          .finally(() => {
            if (et.current && i === Ln.current) {
              lt(false);
            }
          });
        fetchNotifySilence(sid)
          .then((L) => {
            if (et.current && u === Fa.current && w === Xa.current) {
              ie(L);
              setSilenceRead("ready");
            }
          })
          .catch(() => {
            if (et.current && u === Fa.current && w === Xa.current) {
              setSilenceRead("failed");
            }
          });
        fetchNotifyRules()
          .then((L) => {
            if (et.current && u === Fa.current) {
              ft(L);
              En("");
            }
          })
          .catch((L) => {
            if (et.current && u === Fa.current) {
              const me = d_2(L, "读取通知规则", {
                read: true,
                object: "通知规则",
              });
              En(me.message || "读取通知规则失败");
            }
          });
      } else {
        const C = await waitPageData(
          (L) => !!(L && Array.isArray(L.groups)),
          fetchAddContext,
        );
        if (!et.current || i !== Ln.current) {
          return;
        }
        const re = emptyServerForm("", C);
        de(C);
        _e(C.groups || []);
        T(C.merchants || []);
        y(C.installScriptUrl || "");
        I(C.pageDefaultReportServer || "");
        Ve(re);
        Pe(re);
        kt(false);
      }
    } catch (error) {
      if (!et.current || i !== Ln.current) {
        return;
      }
      Ae(error);
    } finally {
      if (et.current && i === Ln.current) {
        F(false);
      }
    }
  }, [sn, isEdit, sid]);
  const tr = useCallback(async () => {
    if (!isEdit) {
      try {
        const i = await fetchAddContext();
        if (!et.current || !isAutodiscoveryOn(i)) {
          return;
        }
        de(i);
        _e(i.groups || []);
        T(i.merchants || []);
        y(i.installScriptUrl || "");
        I(i.pageDefaultReportServer || "");
      } catch {}
    }
  }, [isEdit]);
  const ns = useRef(!!(!isEdit && A));
  useEffect(() => {
    et.current = true;
    if (ns.current) {
      ns.current = false;
      if (z?.fromCache && z.cacheAgeMs >= 5000) {
        tr();
      }
    } else {
      Jn();
    }
    return () => {
      et.current = false;
    };
  }, [Jn, z, tr]);
  useEffect(() => {
    if (isEdit) {
      return;
    }
    const i = () => {
      tr();
    };
    window.addEventListener("nodelux:data-changed", i);
    return () => window.removeEventListener("nodelux:data-changed", i);
  }, [isEdit, tr]);
  const xr = useMemo(
    () => new URLSearchParams(o.search).get("from"),
    [o.search],
  );
  const nr = xr === "dashboard";
  const Ka = xr === "billing-report";
  const oa = Ka ? "返回账单报告" : nr ? "返回控制台" : "返回列表";
  const ar = Ka ? "返回账单报告" : nr ? "返回控制台" : "返回服务器列表";
  const Ot = useCallback(() => {
    if (Ka) {
      invalidatePageData("/admin/billing-report");
      navigate("/admin/billing-report", {
        bypassLeaveGuard: true,
      });
      return;
    }
    if (nr) {
      navigate("/admin/dashboard", {
        bypassLeaveGuard: true,
      });
      return;
    }
    invalidatePageData("/admin/servers");
    navigate("/admin/servers", {
      bypassLeaveGuard: true,
    });
  }, [Ka, nr]);
  const Ra = useCallback((i) => {
    ht(null);
    navigate(`/admin/servers/${encodeURIComponent(i)}`, {
      bypassLeaveGuard: true,
    });
  }, []);
  useEffect(
    () => () => {
      tn.current += 1;
      if (Se.current) {
        Se.current(false);
        Se.current = null;
      }
    },
    [],
  );
  const Hn = useCallback(() => {
    if (isLeaveSnoozed()) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      if (Se.current) {
        Se.current(false);
      }
      Se.current = resolve;
      Y(false);
      Pt(true);
    });
  }, []);
  const Xn = useCallback(async () => {
    if (!(Jt && !(await Hn()))) {
      Ot();
    }
  }, [Hn, Jt, Ot]);
  useEffect(() => {
    if (!Jt) {
      return;
    }
    const i = (d) => {
      d.preventDefault();
      d.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", i);
    return () => window.removeEventListener("beforeunload", i);
  }, [Jt]);
  useEffect(() => {
    if (Jt) {
      return addLeaveGuard(() => {
        if (er.current) {
          return Hn();
        }
        return true;
      });
    }
  }, [Hn, Jt]);
  const Cr = () => {
    const i = l.name.trim();
    if (!i) {
      n_2("填写服务器名称", "warning");
      Z("basic");
      return null;
    }
    const d = l.ssh.host.trim();
    const hostOptional =
      isEdit && (l.apiMode || !!l.apiHost.trim() || !!l.ipv6.trim()); // 主动模式不需要地址；被动模式有 API 地址或 IPv6 就能连
    if (!l.recordOnlyMode && l.installPlatform !== "windows" && !d && !hostOptional) {
      n_2("填写主机地址，或开启仅记录模式", "warning");
      Z("basic");
      return null;
    }
    const u = Number(l.ssh.port) || 22;
    if (u < 1 || u > 65535) {
      n_2("SSH 端口范围 1–65535", "warning");
      Z("basic");
      return null;
    }
    const w = Number(l.apiPort) || 9999;
    if (w < 1 || w > 65535) {
      n_2("API 端口范围 1–65535", "warning");
      Z("connection");
      return null;
    }
    const ssh = {
      port: u,
      username: l.ssh.username.trim() || "root",
      ipv6: l.ipv6.trim(),
      landed_ip: l.landedIp.trim(),
      domainIpv6: l.domainIpv6,
    };
    if (d) {
      ssh.host = d;
    } else if (isEdit && K?.ssh.host.trim()) {
      ssh.host = null;
    }
    if (l.ssh.password) {
      ssh.password = l.ssh.password;
    }
    if (l.ssh.privateKey.trim()) {
      ssh.privateKey = normalizePrivateKey(l.ssh.privateKey);
    }
    if (l.ssh.passphrase) {
      ssh.passphrase = l.ssh.passphrase;
    }
    if (l.ssh.sshKeySourceSid) {
      ssh.sshKeySourceSid = l.ssh.sshKeySourceSid;
    }
    const me = l.apiHost.trim();
    const api = {
      mode: l.apiMode,
      port: w,
      host: me,
      autoUpdateHostOnReport: l.autoUpdateHostOnReport,
      autoUpdateIpv6OnReport: l.autoUpdateIpv6OnReport,
    };
    if (isEdit && (l.apiKeyRotated || (l.apiKey && l.apiKey !== apiKey))) {
      const wt = l.apiKey.trim();
      if (wt && wt !== apiKey) {
        api.key = wt;
      }
    }
    const tt = isEdit
      ? trimSlash(
          Je?.reportServer ||
            Je?.runtimeStatus?.reportServer?.configured ||
            String(H?.server?.data?.agentConfig?.reportServer || ""),
        )
      : "";
    const Be = l.reportServer.trim();
    const In = (wt, en) => {
      const Er = wt.trim();
      if (!Er) {
        return {
          ok: false,
          message: `请填写${en}`,
        };
      }
      const Mn = Number(Er);
      if (!Number.isFinite(Mn)) {
        return {
          ok: false,
          message: `${en}需为数字`,
        };
      }
      const _i = Math.trunc(Mn);
      if (_i < 1) {
        return {
          ok: false,
          message: `${en}不能小于 1`,
        };
      }
      return {
        ok: true,
        value: _i,
      };
    };
    const Ha_current = Ha.current; // 改过的探针参数；没改过的不提交，继续跟随全局
    const ca =
      Ha_current.has("reportInterval")
        ? In(l.reportInterval, "上报间隔")
        : {
            ok: true,
            value: null,
          };
    if (!ca.ok) {
      n_2(ca.message, "warning");
      Z("connection");
      return null;
    }
    const On = {
      desiredMode: l.apiMode ? "active" : "passive",
      reportEnabled: l.apiMode,
      taskPollEnabled: l.apiMode,
      autoUpgradeEnabled: Ha_current.has("autoUpgradeEnabled")
        ? l.autoUpgradeEnabled
        : undefined,
    };
    if (ca.value !== null) {
      On.reportInterval = ca.value;
    }
    if (Be || tt) {
      On.reportServer = Be;
    }
    const trafficUnitBase = l.billing.trafficUnitBase;
    const wa = trafficUnitBase ** 3;
    const ss = Number(l.billing.trafficLimit);
    const Mi =
      Number.isFinite(ss) && ss > 0
        ? l.billing.trafficLimitUnit === "TB"
          ? ss * trafficUnitBase
          : ss
        : 0;
    const traffic_limit = Mi > 0 ? Math.round(Mi * wa) : 0;
    const traffic = {
      version: 1,
      unitBase: trafficUnitBase,
      cycleSource: l.billing.trafficRule === "follow" ? "billing" : "traffic",
      cycle:
        l.billing.trafficRule === "follow"
          ? l.billing.cycle
          : l.billing.trafficRule === "monthly"
            ? "monthly"
            : l.billing.trafficCycle,
    };
    if (
      l.billing.trafficRule === "monthly" ||
      (l.billing.trafficRule === "follow" && l.billing.cycle === "monthly")
    ) {
      traffic.resetMinute = parseResetMinute(l.billing.trafficResetTime);
    } else if (l.billing.trafficRule === "independent") {
      if (l.billing.trafficCycle === "custom") {
        const wt = Math.trunc(Number(l.billing.trafficPeriodDays) || 0);
        if (wt <= 0) {
          n_2("填写自定义流量周期天数", "warning");
          Z("billing");
          return null;
        }
        traffic.periodDays = wt;
      }
      if (l.billing.trafficCycle !== "one_time") {
        const wt = dateToTs(l.billing.trafficAnchorDate, false);
        if (!wt) {
          n_2("独立流量周期需填写起始日", "warning");
          Z("billing");
          return null;
        }
        traffic.anchorTime = wt;
      }
    }
    const Ri = H?.server?.data?.billing || {};
    let billing = Ri;
    {
      const wt =
        l.billing.currency === "CUSTOM"
          ? l.billing.customCurrency.trim().toUpperCase()
          : l.billing.currency;
      if (!/^[A-Z]{3,5}$/.test(wt)) {
        n_2("币种代码需为 3–5 位字母", "warning");
        Z("billing");
        return null;
      }
      if (l.billing.cycle === "custom" && !(Number(l.billing.periodDays) > 0)) {
        n_2("自定义账单周期需填写天数", "warning");
        Z("billing");
        return null;
      }
      const premiumCurrency =
        l.billing.premiumCurrency === "CUSTOM"
          ? l.billing.premiumCustomCurrency.trim().toUpperCase()
          : l.billing.premiumCurrency;
      const en = p_3(l.billing.premiumAmount, premiumCurrency);
      if (en.error) {
        n_2(en.error, "warning");
        Z("billing");
        return null;
      }
      const Er =
        l.billing.graceDays.trim() === "" ? NaN : Number(l.billing.graceDays);
      billing = {
        ...Ri,
        version: 1,
        billingMode: l.billing.billingMode,
        currency: wt,
        ...(en.value || isEdit || fn.current
          ? {
              purchasePremium: en.value,
            }
          : {}),
        // 金额留空时也记住选过的币种
        premiumCurrency,
        cycle: l.billing.cycle,
        periodDays:
          l.billing.cycle === "custom"
            ? Math.trunc(Number(l.billing.periodDays))
            : null,
        price:
          l.billing.billingMode === "fixed" ||
          l.billing.billingMode === "overage"
            ? l.billing.price.trim() === ""
              ? null
              : Number(l.billing.price)
            : null,
        manualRateCNY:
          wt !== "CNY" && l.billing.manualRateCNY.trim() !== ""
            ? Number(l.billing.manualRateCNY)
            : null,
        startTime: l.billing.startDate
          ? dateToTs(l.billing.startDate, false)
          : null,
        autoRenew: l.billing.cycle === "one_time" ? false : l.billing.autoRenew,
        graceDays: Math.min(
          14,
          Math.max(0, Number.isFinite(Er) ? Math.trunc(Er) : 3),
        ),
        offlineAsNoRenew: l.billing.offlineAsNoRenew,
      };
      if (l.billing.billingMode === "overage") {
        billing.overage = {
          pricePerGiBCents: priceToCents(l.billing.overagePrice),
        };
      }
      if (l.billing.billingMode === "paygo") {
        billing.paygo = {
          pricePerGiBCents: priceToCents(l.billing.paygoPrice),
        };
      }
      if (l.billing.billingMode === "tiered") {
        const Mn = l.billing.tieredRows.findIndex(
          (Zn) => Zn.upToGb.trim() !== "" && Zn.pricePerGb.trim() === "",
        );
        if (Mn >= 0) {
          n_2(`填写第 ${Mn + 1} 档的单价，免费的填 0`, "warning");
          Z("billing");
          return null;
        }
        billing.tiered = {
          currency: wt,
          tiers: l.billing.tieredRows
            .filter(
              (Mn) => Mn.pricePerGb.trim() !== "" && Number(Mn.pricePerGb) >= 0,
            )
            .map((Mn) => ({
              upToBytes:
                Number(Mn.upToGb) > 0
                  ? Math.round(Number(Mn.upToGb) * wa)
                  : null,
              pricePerGiBCents: priceToCents(Mn.pricePerGb),
            })),
        };
      }
      if (l.billing.billingMode === "package") {
        const Mn = l.billing.packageRows.findIndex(
          (Zn) => Zn.sizeGb.trim() !== "" && Zn.price.trim() === "",
        );
        if (Mn >= 0) {
          n_2(`填写规格 ${Mn + 1} 的价格，免费的填 0`, "warning");
          Z("billing");
          return null;
        }
        billing.package = {
          currency: wt,
          autoRenewPackage: l.billing.packageAutoRenew,
          packages: l.billing.packageRows
            .filter(
              (Mn) =>
                Number(Mn.sizeGb) > 0 &&
                Mn.price.trim() !== "" &&
                Number(Mn.price) >= 0,
            )
            .map((Mn) => ({
              sizeBytes: Math.round(Number(Mn.sizeGb) * wa),
              priceCents: Math.round(Number(Mn.price) * 100),
            })),
        };
      }
    }
    let agentConfig;
    if (!isEdit) {
      agentConfig = On;
    } else {
      const wt = !!(K && l.apiMode !== K.apiMode);
      if (Ha_current.size > 0 || wt) {
        const en = {};
        if (wt) {
          en.desiredMode = On.desiredMode;
          en.reportEnabled = On.reportEnabled;
          en.taskPollEnabled = On.taskPollEnabled;
        }
        if (Ha_current.has("reportInterval") && ca.value !== null) {
          en.reportInterval = ca.value;
        }
        if (Ha_current.has("autoUpgradeEnabled")) {
          en.autoUpgradeEnabled = On.autoUpgradeEnabled;
        }
        if (Ha_current.has("reportServer") && (Be || tt)) {
          en.reportServer = Be;
        }
        if (Object.keys(en).length > 0) {
          agentConfig = en;
        }
      }
    }
    const Ti = {
      ssh,
      api,
      ...(agentConfig
        ? {
            agentConfig,
          }
        : {}),
      device: l.billing.device.trim(),
      notes: l.notes,
      installProfile: {
        platform: l.installPlatform,
      },
      protocolBadge: {
        mode: l.protocolBadgeMode,
        manualValue:
          l.protocolBadgeMode === "manual" ? l.protocolBadgeManual : "none",
      },
      location: l.locationManual
        ? {
            manual: true,
            code: l.locationCode.trim().toUpperCase() || null,
          }
        : mt
          ? {
              manual: false,
              code: null,
            }
          : {
              manual: false,
            },
      traffic,
      billing,
      aff: {
        public: l.billing.affPublic,
      },
    };
    Ti.recordOnly = l.recordOnlyMode;
    Ti.recordOnlyManual = l.recordOnlyMode && l.recordOnlyManual;
    const _r = {
      name: i,
      status: l.status,
      top: l.top || 0,
      group_ids: l.groupIds.length > 0 ? l.groupIds : ["default"],
      data: Ti,
      traffic_limit,
      traffic_reset_day: Math.min(
        31,
        Math.max(1, Math.trunc(Number(l.billing.trafficResetDay) || 1)),
      ),
      traffic_direction: l.billing.trafficDirection,
      traffic_alert_percent: Math.min(
        100,
        Math.max(1, Math.trunc(Number(l.billing.trafficAlertPercent) || 80)),
      ),
    };
    {
      const { expireDate, renewDay } =
        !isEdit && autoExpireDate(l.billing)
          ? renewExpireDate(l.billing, "cycle")
          : l.billing;
      // 编辑时没改过的到期日、排序不提交：页面开着期间自动续期、拖动排序的结果不会被旧值盖回去；清空到期日传 0
      if (!isEdit || l.billing.expireDate !== K?.billing.expireDate) {
        _r.expire_time = dateToTs(expireDate, true) ?? 0;
        _r.renew_day = renewDay;
      }
      if (isEdit && l.top === K?.top) {
        delete _r.top;
      }
      if (isEdit) {
        _r.merchant_id = l.billing.merchantId
          ? Number(l.billing.merchantId)
          : null;
      }
    }
    if (isEdit && l.billing.trafficCalibrationGb.trim() !== "") {
      const wt = Number(l.billing.trafficCalibrationGb);
      if (Number.isFinite(wt) && wt >= 0) {
        _r.traffic_calibration_value = Math.round(wt * wa);
        _r.calibration_mode = "override";
      }
    }
    return _r;
  };
  const Ga = useCallback((detail) => {
    try {
      document.dispatchEvent(
        new CustomEvent("admin:servers:saved", {
          detail,
        }),
      );
      window.dispatchEvent(
        new CustomEvent("nodelux:servers-changed", {
          detail,
        }),
      );
    } catch {}
  }, []);
  // 保存、清除校准以后重新取一次详情，页面上「本期已校准」「适用的通知规则」才是新的。
  // sentIpv6 是刚提交的 IPv6：留空时面板可能填上了探针报的，输入框跟着换成存下来的（这时又在改的就不动）
  const reloadSaved = useCallback(
    async (sentIpv6) => {
      try {
        const d = await fetchServerDetail(sid);
        if (et.current && d?.server?.sid === sid) {
          ke(d);
          const ipv6 = String(d.server.data?.ssh?.ipv6 || "");
          const fill = (C) =>
            C && C.ipv6 === sentIpv6 ? { ...C, ipv6 } : C;
          if (typeof sentIpv6 === "string" && ipv6 !== sentIpv6) {
            Ve(fill);
            Pe(fill);
          }
        }
      } catch {}
    },
    [sid],
  );
  const Sa = useCallback(
    (i, d) => {
      sa.current += 1;
      const u = !!(
        i.ssh.password ||
        i.ssh.privateKey.trim() ||
        i.ssh.sshKeySourceSid
      );
      // 流量校准只生效一次：保存后清空，再次保存别的设置时不会又校准一遍
      const calib = i.billing.trafficCalibrationGb;
      if (isEdit && calib.trim() !== "") {
        i = {
          ...i,
          billing: {
            ...i.billing,
            trafficCalibrationGb: "",
          },
        };
        Ve((C) =>
          C.billing.trafficCalibrationGb === calib
            ? {
                ...C,
                billing: {
                  ...C.billing,
                  trafficCalibrationGb: "",
                },
              }
            : C,
        );
      }
      const w =
        isEdit && u
          ? {
              ...i,
              ssh: {
                ...i.ssh,
                password: "",
                privateKey: "",
                passphrase: "",
                sshKeySourceSid: "",
              },
            }
          : i;
      Pe(w);
      if (isEdit && u) {
        Ve((C) => ({
          ...C,
          ssh: {
            ...C.ssh,
            password: C.ssh.password === i.ssh.password ? "" : C.ssh.password,
            privateKey:
              C.ssh.privateKey === i.ssh.privateKey ? "" : C.ssh.privateKey,
            passphrase:
              C.ssh.passphrase === i.ssh.passphrase ? "" : C.ssh.passphrase,
            sshKeySourceSid:
              C.ssh.sshKeySourceSid === i.ssh.sshKeySourceSid
                ? ""
                : C.ssh.sshKeySourceSid,
          },
        }));
      }
      Ha.current.clear();
      Yt(
        (C) =>
          C && {
            ...C,
            desiredMode: i.apiMode ? "active" : "passive",
            port: Number(i.apiPort) || C.port,
            reportServer:
              i.reportServer.trim() || C.defaultReportServer || C.reportServer,
            reportInterval: Number(i.reportInterval) || C.reportInterval,
            autoUpgradeEnabled: i.autoUpgradeEnabled,
          },
      );
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("nodelux:server-saved", {
            detail: {
              sid: d,
            },
          }),
        );
      }
      if (u) {
        ye((C) => ({
          ...C,
          hasSavedPassword: C.hasSavedPassword || !!i.ssh.password,
          hasSavedPrivateKey:
            C.hasSavedPrivateKey ||
            !!(i.ssh.privateKey.trim() || i.ssh.sshKeySourceSid),
          hasSavedPassphrase:
            C.hasSavedPassphrase ||
            !!(i.ssh.privateKey.trim() && i.ssh.passphrase),
        }));
        if (localVaultEnabled && hasVaultEntry(d)) {
          n_2(
            "已保存新的服务器 SSH 凭据，本地保险箱中仍保留旧条目，如需使用请同步更新",
            "info",
          );
        }
      }
      kt(false);
      Ga({
        mode: "edit",
        sid: d,
      });
      if (isEdit) {
        void reloadSaved(w.ipv6);
      }
    },
    [Ga, isEdit, localVaultEnabled, reloadSaved],
  );
  const Ar = useCallback(() => {
    const savedDesiredMode =
      Je?.desiredMode ||
      (H?.server?.data?.api?.mode === false ? "passive" : "active");
    const nextReportServer = trimSlash(l.reportServer);
    const savedReportServer = trimSlash(
      Je?.reportServer ||
        Je?.runtimeStatus?.reportServer?.configured ||
        String(H?.server?.data?.agentConfig?.reportServer || ""),
    );
    return {
      savedDesiredMode,
      nextReportServer,
      savedReportServer,
      isOnlineConnected: Je?.runtimeStatus?.controlPlane?.connected === true,
      agentConfigLoaded: Je !== null,
    };
  }, [Je, H, l.reportServer]);
  const Pr = useCallback((i, d, u, w = "点击下方按钮生成并复制恢复命令") => {
    _t({
      kind: "offline",
      target: i,
      previous: d,
      reason: u,
    });
    Tt({
      nextReportServer: i,
      command: "",
      statusText: w,
      copying: false,
    });
  }, []);
  const Pn = useCallback((target, d, u) => {
    _t({
      kind: "online",
      target,
      previous: d,
      reason: u,
    });
    Oe({
      target,
      previous: d,
      status: "pending",
      reason: u,
    });
  }, []);
  const rr = useCallback(
    (i, d, u, w) => {
      const C = d || P || "当前地址";
      if (i.reportServerWaitingForNode?.nextReportServer) {
        const re = i.reportServerWaitingForNode.nextReportServer;
        Pr(re, C, OFFLINE_SWITCH_NOTE);
        return {
          blocked: true,
          kind: "offline",
          message: OFFLINE_SWITCH_NOTE,
        };
      }
      if (i.pendingNotice) {
        if (/上报地址切换/.test(i.pendingNotice) || !!(u && u !== d)) {
          Pn(
            u || l.reportServer.trim() || Je?.defaultReportServer || P,
            C,
            i.pendingNotice,
          );
          return {
            blocked: true,
            kind: "online",
            message: i.pendingNotice,
          };
        }
        if (!w) {
          return {
            blocked: true,
            kind: "online",
            message: `${i.pendingNotice}，请等待节点确认后再执行该操作`,
          };
        }
      }
      return null;
    },
    [P, Je, Pr, Pn, l.reportServer],
  );
  const sr = useCallback(
    (i = Je, d = false) => {
      if (!d) {
        if (bt) {
          return bt;
        }
        if (dt) {
          return {
            kind: "offline",
            target: dt.nextReportServer,
            previous: P || "当前地址",
            reason: "上报地址切换任务尚未完成，节点当前离线，请先执行恢复命令",
          };
        }
        if (ce && ce.status === "pending") {
          return {
            kind: "online",
            target: ce.target,
            previous: ce.previous,
            reason: ce.reason,
          };
        }
      }
      const u = i?.runtimeStatus?.reportServer;
      if (u) {
        const C = u.rollout;
        const re = String(C?.status || "").trim();
        const L = i?.runtimeStatus?.controlPlane?.connected === false;
        if (isTaskRunning(re)) {
          return {
            kind: L ? "offline" : "online",
            target:
              trimSlash(
                C?.targetReportServer || u.configured || l.reportServer,
              ) || l.reportServer.trim(),
            previous: trimSlash(
              C?.previousReportServer || u.current || u.configured || P,
            ),
            reason: L
              ? "上报地址切换任务尚未完成，节点当前离线，请先执行恢复命令"
              : "上报地址切换任务尚未确认完成，请等待节点切换确认后再执行运维操作",
          };
        }
        const target = trimSlash(u.configured);
        const Te = trimSlash(u.current);
        if (target && Te && target !== Te) {
          return {
            kind: L ? "offline" : "online",
            target,
            previous: Te,
            reason: L
              ? "节点目标上报地址与当前实际地址尚未一致，请先执行恢复命令完成切换"
              : "节点目标上报地址尚未核验生效，请等待切换确认后再执行运维操作",
          };
        }
        return null;
      }
      const w = H?.server?.data?.agentControl?.reportServerRollout;
      if (isTaskRunning(String(w?.status || "").trim())) {
        const C = Ye === false;
        return {
          kind: C ? "offline" : "online",
          target:
            trimSlash(w?.targetReportServer || l.reportServer) ||
            l.reportServer.trim(),
          previous: trimSlash(w?.previousReportServer || P),
          reason: C
            ? "上报地址切换任务尚未完成，节点当前离线，请先执行恢复命令"
            : "上报地址切换任务尚未确认完成，请等待节点切换确认后再执行运维操作",
        };
      }
      return null;
    },
    [Je, P, H, l.reportServer, dt, Ye, bt, ce],
  );
  const Ta = useCallback(async () => {
    const i = Ar();
    if (
      i.savedDesiredMode === "active" &&
      l.apiMode &&
      !!i.nextReportServer &&
      Ha.current.has("reportServer") && // 动过地址框就问后端要不要切：填的和原来一样，节点也可能还连着旧地址
      (i.isOnlineConnected || !i.agentConfigLoaded || Ye === true)
    ) {
      try {
        const u = await reportServerPreflight(sid, i.nextReportServer);
        const w = u.runtime?.controlPlane?.connected;
        const re =
          u.waitingForNode === true || w === false
            ? false
            : i.isOnlineConnected || w === true || u.waitingForNode === false;
        if (u.changed !== false && re) {
          return {
            needsConfirm: true,
            currentReportServer:
              (typeof u.currentReportServer === "string" &&
                u.currentReportServer.trim()) ||
              "当前地址",
            nextReportServer: i.nextReportServer,
          };
        }
      } catch (error) {
        if (i.isOnlineConnected) {
          throw error;
        }
      }
    }
    return {
      needsConfirm: false,
      savedReportServer: i.savedReportServer,
      nextReportServer: i.nextReportServer,
    };
  }, [l.apiMode, Ye, Ar, sid]);
  const Va = useCallback(() => {
    const i = l.reportServer.trim();
    return {
      desiredMode: "active",
      port: Number(l.apiPort) || 9999,
      reportEnabled: true,
      taskPollEnabled: true,
      ...(i
        ? {
            reportServer: i,
          }
        : {}),
      ...(Ha.current.has("reportInterval")
        ? {
            reportInterval: Math.trunc(Number(l.reportInterval)),
          }
        : {}),
      ...(Ha.current.has("autoUpgradeEnabled")
        ? {
            autoUpgradeEnabled: l.autoUpgradeEnabled,
          }
        : {}),
    };
  }, [l.apiPort, l.reportServer, l.reportInterval, l.autoUpgradeEnabled]);
  const ir = useCallback(
    async (i) => {
      const d = Number.parseInt(l.initialMuteMinutes.trim(), 10);
      if (Number.isFinite(d) && d > 0) {
        await updateNotifySilence(i, {
          mute_minutes: d,
        });
        ia.current = String(d);
      } else if (ia.current !== "") {
        await updateNotifySilence(i, {
          clear_mute: true,
        });
        ia.current = "";
      } else {
        return;
      }
      Pe(
        (u) =>
          u && {
            ...u,
            initialMuteMinutes: l.initialMuteMinutes,
          },
      );
    },
    [l.initialMuteMinutes],
  );
  const Vt = useCallback(
    async (i, d, u) => {
      const w = [];
      const C = new Set(d);
      let re = false;
      if (C.has("groups")) {
        if (u.initialGroupsFailureMessage) {
          re = true;
          w.push({
            key: "groups",
            label: "所属分组",
            message: u.initialGroupsFailureMessage,
          });
        } else {
          try {
            await updateServerGroups(
              i,
              l.groupIds.length > 0 ? l.groupIds : ["default"],
            );
            C.delete("groups");
          } catch (error) {
            re = true;
            w.push({
              key: "groups",
              label: "所属分组",
              message:
                d_2(error, "保存所属分组", {
                  method: "POST",
                }).message || "保存所属分组失败",
            });
          }
        }
      }
      if (!re && C.has("agentConfig")) {
        try {
          await saveAgentConfig(i, Va());
          C.delete("agentConfig");
        } catch (error) {
          w.push({
            key: "agentConfig",
            label: "主动模式配置",
            message:
              d_2(error, "保存主动模式配置", {
                method: "POST",
              }).message || "保存主动模式配置失败",
          });
        }
      }
      if (C.has("mute")) {
        try {
          await ir(i);
          C.delete("mute");
        } catch (error) {
          w.push({
            key: "mute",
            label: "创建后通知静默",
            message:
              d_2(error, "设置创建后通知静默", {
                method: "PUT",
              }).message || "创建后通知静默未生效",
          });
        }
      }
      kn.current = C;
      if (w.length > 0) {
        const L =
          re && C.has("agentConfig")
            ? " 分组补齐后将自动应用主动模式配置。"
            : "";
        ht({
          sid: i,
          name: l.name.trim(),
          desiredMode: l.apiMode ? "active" : "passive",
          reportServer: l.reportServer.trim() || P,
          apiPort: l.apiPort || "9999",
          allowRemoteExec: l.allowRemoteExec,
          canSshInstall: u.canSshInstall,
          installAuthSource: u.installAuthSource,
          stage: "issues",
          failures: w,
          pendingSteps: Array.from(C),
          statusText: `节点记录已创建，以下后续配置尚未完成，可逐项重试或前往编辑页处理。${L}`,
          installLog: "",
        });
        n_2(
          "节点已添加，但有后续步骤失败，请在本页重试或前往编辑页处理",
          "warning",
        );
        return;
      }
      if (u.canSshInstall) {
        ht({
          sid: i,
          name: l.name.trim(),
          desiredMode: l.apiMode ? "active" : "passive",
          reportServer: l.reportServer.trim() || P,
          apiPort: l.apiPort || "9999",
          allowRemoteExec: l.allowRemoteExec,
          canSshInstall: true,
          installAuthSource: u.installAuthSource,
          stage: "confirm_install",
          failures: [],
          pendingSteps: [],
          statusText:
            u.installAuthSource === "onetime"
              ? "节点已添加（未保存 SSH 凭据），可使用一次性 SSH 认证立即安装 Agent。"
              : u.fromCreate
                ? "节点已添加，可直接经 SSH 安装 Agent 并自动核验上线状态。"
                : "后续配置已全部补齐，现在可直接经 SSH 安装 Agent 并核验上线。",
          installLog: "",
        });
        n_2(
          u.fromCreate ? u.createMessage || "已添加服务器" : "已更新节点配置",
          "success",
        );
        return;
      }
      n_2(
        u.fromCreate
          ? u.effectiveRecordOnly
            ? "已添加服务器（仅记录模式）"
            : u.createMessage || "已添加服务器"
          : "已更新节点配置",
        "success",
      );
      Ot();
    },
    [
      ir,
      Va,
      P,
      l.allowRemoteExec,
      l.apiMode,
      l.apiPort,
      l.groupIds,
      l.name,
      l.reportServer,
      Ot,
    ],
  );
  const lr = useCallback(
    async (i) => {
      const addressTouched = Ha.current.has("reportServer");
      const d = await Ta();
      if (d.needsConfirm) {
        Ce({
          currentReportServer: d.currentReportServer,
          nextReportServer: d.nextReportServer,
          requestBody: i,
        });
        return;
      }
      const u = await editServer(sid, i);
      if (!u.ok && u.confirmation?.type === "passiveApiConnection") {
        $n({
          host: String(u.confirmation.host || l.ssh.host),
          port: Number(u.confirmation.port || l.apiPort || 9999),
          requestBody: i,
        });
        return;
      }
      Sa(l, sid);
      const w = rr(u, d.savedReportServer, d.nextReportServer, true);
      if (w) {
        n_2(w.message, "warning");
        return;
      }
      if (addressTouched) {
        // 不用切换也要更新「节点现在用的上报地址」那一行
        fetchAgentConfig(sid)
          .then((L) => {
            if (et.current) {
              sn(L);
            }
          })
          .catch(() => {});
      }
      n_2(
        u.warnings.length > 0 ? `${u.message}；${u.warnings[0]}` : u.message,
        u.warnings.length > 0 ? "warning" : "success",
      );
    },
    [Ta, l, rr, Ot, sid, Sa, sn],
  );
  const ja = useCallback(async () => {
    if (wn) {
      return;
    }
    const i = Cr();
    if (i) {
      if (isEdit) {
      }
      Dt(true);
      try {
        if (isEdit) {
          if (K && K.apiMode !== l.apiMode) {
            const fromMode = K.apiMode ? "active" : "passive";
            const u = l.apiMode ? "active" : "passive";
            try {
              const w = await modeSwitchPreflight(sid, {
                targetMode: u,
                port: Number(l.apiPort) || null,
                reportServer: l.reportServer.trim(),
              });
              if (!w.ok) {
                Qt({
                  fromMode,
                  toMode: u,
                  loading: false,
                  result: w,
                  payload: i,
                  reinstallCommand: "",
                });
                return;
              }
            } catch (error) {
              const C = d_2(error, "模式切换预检", {
                method: "POST",
              });
              Qt({
                fromMode,
                toMode: u,
                loading: false,
                result: {
                  ok: false,
                  message: C.message || "模式切换预检失败",
                  checks: [],
                  errors: [C.message || "模式切换预检失败"],
                },
                payload: i,
                reinstallCommand: "",
              });
              return;
            }
          }
          await lr(i);
        } else {
          const d = {
            host: l.ssh.host,
            port: l.ssh.port,
            username: l.ssh.username,
          };
          if (localVaultEnabled) {
            await restoreVaultSession();
          }
          const u = !!(localVaultEnabled && hasVaultEntry("", d));
          const w = !!(
            l.ssh.password ||
            l.ssh.privateKey.trim() ||
            l.ssh.sshKeySourceSid
          );
          const C = w || u;
          const re = !!(!l.recordOnlyMode && !C && l.ssh.host.trim());
          const L = !!(!l.recordOnlyMode && (C || re));
          const installAuthSource = w ? "saved" : u ? "vault" : "onetime";
          const effectiveRecordOnly = l.recordOnlyMode || !w;
          const tt = fn.current;
          if (tt) {
            const ca = Number.parseInt(l.initialMuteMinutes.trim(), 10);
            const Ea =
              (Number.isFinite(ca) && ca > 0 ? String(ca) : "") !== ia.current;
            if (
              K !== null &&
              stableJson({
                ...l,
                initialMuteMinutes: "",
              }) !==
                stableJson({
                  ...K,
                  initialMuteMinutes: "",
                })
            ) {
              const wa = await editServer(tt, i);
              if (!wa.ok && wa.confirmation?.type === "passiveApiConnection") {
                $n({
                  host: String(wa.confirmation.host || l.ssh.host),
                  port: Number(wa.confirmation.port || l.apiPort || 9999),
                  requestBody: i,
                });
                return;
              }
              Sa(
                {
                  ...l,
                  initialMuteMinutes: K?.initialMuteMinutes ?? "",
                },
                tt,
              );
            }
            const dr = new Set(kn.current);
            if (Ea) {
              dr.add("mute");
            }
            await Vt(tt, dr, {
              canSshInstall: !!(L && tt),
              installAuthSource,
              fromCreate: false,
              effectiveRecordOnly,
            });
            return;
          }
          const Be = await addServer(i);
          if (Be.sid) {
            fn.current = Be.sid;
            ga(Be.sid);
            if (typeof window !== "undefined") {
              window.dispatchEvent(
                new CustomEvent("nodelux:server-saved", {
                  detail: {
                    sid: Be.sid,
                  },
                }),
              );
            }
            if (localVaultEnabled && u) {
              await moveVaultEntry(d, Be.sid);
            }
          }
          const In = Number.parseInt(l.initialMuteMinutes.trim(), 10);
          const Bt = Number.isFinite(In) && In > 0;
          Pe(
            Bt
              ? {
                  ...l,
                  initialMuteMinutes: "",
                }
              : l,
          );
          Ga({
            mode: "add",
            sid: Be.sid,
          });
          const Xt = new Set();
          if (Be.partial) {
            Xt.add("groups");
          }
          if ((!l.recordOnlyMode || l.apiMode) && l.apiMode && Be.sid) {
            Xt.add("agentConfig");
          }
          if (Be.sid && Bt) {
            Xt.add("mute");
          }
          await Vt(Be.sid, Xt, {
            initialGroupsFailureMessage: Be.partial
              ? Be.partial.message || "节点已添加，所属分组未保存"
              : undefined,
            canSshInstall: !!(L && Be.sid),
            installAuthSource,
            fromCreate: true,
            createMessage: Be.message,
            effectiveRecordOnly: l.recordOnlyMode,
          });
        }
      } catch (error) {
        const w = d_2(error, isEdit || fn.current ? "保存修改" : "添加服务器", {
          method: "POST",
        });
        if (w.message) {
          n_2(w.message, "error");
        }
        if (isPasswordRequiredError(error)) {
          onFocusPasswordRequired();
        }
      } finally {
        Dt(false);
      }
    }
  }, [
    wn,
    isEdit,
    sid,
    l,
    K,
    localVaultEnabled,
    mt,
    confirm,
    lr,
    onFocusPasswordRequired,
    Sa,
    Vt,
    Ga,
    Ot,
  ]);
  useEffect(() => {
    if (!isEdit && R !== "manual") {
      return;
    }
    const i = (d) => {
      if ((d.ctrlKey || d.metaKey) && d.key.toLowerCase() === "s") {
        d.preventDefault();
        ja();
        return;
      }
      if (d.key === "Escape" && !d.defaultPrevented) {
        if (
          typeof document !== "undefined" &&
          (document.body.classList.contains("ds-dialog-open") ||
            document.querySelector(".ds-dialog, .ds-popover"))
        ) {
          return;
        }
        d.preventDefault();
        Xn();
      }
    };
    window.addEventListener("keydown", i);
    return () => window.removeEventListener("keydown", i);
  }, [isEdit, R, ja, Xn]);
  const Ls = async () => {
    if (!Gt || wn) {
      return;
    }
    const { requestBody } = Gt;
    const d = isEdit ? sid : fn.current;
    if (d) {
      $n(null);
      Dt(true);
      try {
        const u = await editServer(d, {
          ...requestBody,
          confirmPassiveConnectionFailure: true,
        });
        Sa(l, d);
        const w = Ar();
        const C = rr(u, w.savedReportServer, w.nextReportServer, true);
        if (C) {
          n_2(C.message, "warning");
          return;
        }
        n_2(u.message || "已保存", "success");
      } catch (error) {
        const w = d_2(error, "保存修改", {
          method: "POST",
        });
        if (w.message) {
          n_2(w.message, "error");
        }
        if (isPasswordRequiredError(error)) {
          onFocusPasswordRequired();
        }
      } finally {
        Dt(false);
      }
    }
  };
  const Is = async () => {
    if (!X || wn) {
      return;
    }
    const { currentReportServer, nextReportServer, requestBody } = X;
    Ce(null);
    Dt(true);
    try {
      const w = {
        ...requestBody,
      };
      const C =
        requestBody.data && typeof requestBody.data === "object"
          ? {
              ...requestBody.data,
            }
          : null;
      if (C?.agentConfig && typeof C.agentConfig === "object") {
        const Be = {
          ...C.agentConfig,
        };
        delete Be.reportServer;
        C.agentConfig = Be;
        w.data = C;
      }
      const re = await editServer(sid, w);
      if (!re.ok && re.confirmation?.type === "passiveApiConnection") {
        $n({
          host: String(re.confirmation.host || l.ssh.host),
          port: Number(re.confirmation.port || l.apiPort || 9999),
          requestBody: w,
        });
        return;
      }
      const L = await reportServerCommit(sid, nextReportServer);
      Sa(l, sid);
      const me = L;
      if (L && typeof L === "object" && Object.keys(L).length > 0) {
        Yt((Be) => ({
          ...(Be ?? {}),
          ...L,
        }));
      }
      const Te =
        me.runtimeStatus?.controlPlane?.connected === false ||
        me.waitingForNode === true ||
        me.online === false ||
        me.delivered === false;
      const tt =
        trimSlash(
          me.runtimeStatus?.reportServer?.rollout?.targetReportServer ||
            nextReportServer,
        ) || nextReportServer;
      if (Te) {
        it(false);
        Pr(
          tt,
          currentReportServer,
          OFFLINE_SWITCH_NOTE,
          "节点在确认期间已离线，点击下方按钮生成并复制恢复命令",
        );
        n_2(OFFLINE_SWITCH_NOTE, "warning");
        return;
      }
      Pn(
        tt,
        currentReportServer,
        "已向在线节点下发上报地址切换指令，正在等待节点验证新地址并回报结果…",
      );
    } catch (error) {
      const C = d_2(error, "切换上报地址", {
        method: "POST",
      });
      if (C.message) {
        n_2(C.message, "error");
      }
      if (isPasswordRequiredError(error)) {
        onFocusPasswordRequired();
      }
    } finally {
      Dt(false);
    }
  };
  // 上次没切成、或节点现在用的和设置的不一样时，再切一次
  const switchNow = async (target) => {
    if (wn || !target) {
      return;
    }
    Dt(true);
    try {
      const i = await reportServerCommit(sid, target);
      const previous = i.runtimeStatus?.reportServer?.connected || "当前地址";
      sn(i);
      if (i.waitingForNode === true) {
        Pr(target, previous, OFFLINE_SWITCH_NOTE);
      } else {
        Pn(
          target,
          previous,
          "已向在线节点下发上报地址切换指令，正在等待节点验证新地址并回报结果…",
        );
      }
      Ga({
        mode: "edit",
        sid,
      });
    } catch (error) {
      const i = d_2(error, "切换上报地址", {
        method: "POST",
      });
      if (i.message) {
        n_2(i.message, "error");
      }
    } finally {
      Dt(false);
    }
  };
  const cancelSwitch = async (failed) => {
    if (wn) {
      return;
    }
    Dt(true);
    try {
      sn(await cancelReportSwitch(sid));
      _t(null);
      Tt(null);
      Oe(null);
      n_2(failed ? "已清除，继续用原来的地址" : "已取消切换", "success");
      Ga({
        mode: "edit",
        sid,
      });
    } catch (error) {
      const i = d_2(error, "取消切换", {
        method: "POST",
      });
      if (i.message) {
        n_2(i.message, "error");
      }
    } finally {
      Dt(false);
    }
  };
  const or = useCallback(
    async (i, d) => {
      const u = () =>
        Oe((w) => {
          if (w) {
            return {
              ...w,
              status: "timeout",
              reason:
                "等待节点切换回执超时，可点击「刷新状态」或在编辑页核对节点运行状态",
            };
          }
          return null;
        });
      try {
        const w = await fetchAgentConfig(sid);
        if (!et.current) {
          return;
        }
        sn(w);
        const C = w.runtimeStatus?.reportServer;
        const re = C?.rollout;
        const L = trimSlash(C?.configured || w.reportServer);
        const me = trimSlash(i);
        if (re?.status === "failed") {
          _t(null);
          Oe((Te) => {
            if (Te) {
              return {
                ...Te,
                status: "failed",
                reason:
                  re.reason || "新上报地址无法连通，节点已自动保留原上报地址",
              };
            }
            return null;
          });
          return;
        }
        if (!re && L && L === me) {
          _t(null);
          Oe((Te) => {
            if (Te) {
              return {
                ...Te,
                status: "done",
                reason: `节点已成功切换至新上报地址：${me}`,
              };
            }
            return null;
          });
          return;
        }
        if (Date.now() - d >= ROLLOUT_TIMEOUT_MS) {
          u();
        }
      } catch {
        if (Date.now() - d >= ROLLOUT_TIMEOUT_MS) {
          u();
        }
      }
    },
    [sn, sid],
  );
  useEffect(() => {
    if (!isEdit || !ce || ce.status !== "pending") {
      return;
    }
    const { target } = ce;
    const d = Date.now();
    or(target, d);
    const u = window.setInterval(() => void or(target, d), ROLLOUT_POLL_MS);
    return () => window.clearInterval(u);
  }, [isEdit, ce?.status, ce?.target, or]);
  // 关掉切换进度、离线说明回到编辑页：还有没保存的修改时只更新节点状态。整页重读会把填好的内容冲掉
  const backToForm = () => {
    if (!er.current) {
      void Jn();
      return;
    }
    void reloadSaved();
    fetchAgentConfig(sid)
      .then((i) => {
        if (et.current) {
          sn(i);
        }
      })
      .catch(() => {});
  };
  const as = async (i) => {
    if (!(!dt || dt.copying)) {
      Tt((d) => {
        if (d) {
          return {
            ...d,
            copying: true,
            statusText: "正在生成恢复命令…",
          };
        }
        return null;
      });
      try {
        const d = await createEnrollment({
          targetSid: sid,
        });
        const command = buildInstallCommand({
          platform: i,
          token: d.token,
          panelUrl:
            d.panelUrl ||
            dt.nextReportServer ||
            P ||
            (typeof location !== "undefined" ? location.origin : ""),
          mode: d.communicationMode === "passive" ? "passive" : "active",
          port: Number(d.agentPort) > 0 ? Number(d.agentPort) : 9999,
          installScriptUrl: se,
        });
        const w = await copyText(command);
        Tt((C) => {
          if (C) {
            return {
              ...C,
              command,
              copying: false,
              statusText: w
                ? `已复制 ${i === "windows" ? "Windows" : "Linux / macOS"} 恢复命令`
                : "已生成恢复命令，请从下方手动复制",
            };
          }
          return null;
        });
        n_2(
          w ? "已复制恢复命令" : "已生成恢复命令，请手动复制",
          w ? "success" : "warning",
        );
      } catch (error) {
        const u = d_2(error, "生成恢复命令", {
          method: "POST",
        });
        Tt((w) => {
          if (w) {
            return {
              ...w,
              copying: false,
              statusText: u.message || "生成恢复命令失败",
            };
          }
          return null;
        });
        if (u.message) {
          n_2(u.message, "error");
        }
      }
    }
  };
  const qa = async (key) => {
    if (!le?.sid) {
      return;
    }
    const le_sid = le.sid;
    const u = new Set(le.failures.map((w) => w.key));
    ht((w) => {
      if (w) {
        return {
          ...w,
          failures: w.failures.map((C) => {
            if (C.key === key) {
              return {
                ...C,
                retrying: true,
              };
            }
            return C;
          }),
        };
      }
      return null;
    });
    try {
      const w = [];
      if (key === "groups") {
        await updateServerGroups(
          le_sid,
          l.groupIds.length > 0 ? l.groupIds : ["default"],
        );
        kn.current.delete("groups");
        if (kn.current.has("agentConfig") && !u.has("agentConfig")) {
          try {
            await saveAgentConfig(le_sid, Va());
            kn.current.delete("agentConfig");
          } catch (error) {
            w.push({
              key: "agentConfig",
              label: "主动模式配置",
              message:
                d_2(error, "保存主动模式配置", {
                  method: "POST",
                }).message || "保存主动模式配置失败",
            });
          }
        }
        if (kn.current.has("mute") && !u.has("mute")) {
          try {
            await ir(le_sid);
            kn.current.delete("mute");
          } catch (error) {
            w.push({
              key: "mute",
              label: "创建后通知静默",
              message:
                d_2(error, "设置创建后通知静默", {
                  method: "PUT",
                }).message || "创建后通知静默未生效",
            });
          }
        }
      } else {
        if (key === "mute") {
          await ir(le_sid);
          kn.current.delete("mute");
        } else if (key === "agentConfig") {
          await saveAgentConfig(le_sid, Va());
          kn.current.delete("agentConfig");
        }
      }
      n_2(
        w.length > 0 ? "分组已补齐，但后续配置失败，请继续重试" : "重试成功",
        w.length > 0 ? "warning" : "success",
      );
      const pendingSteps = Array.from(kn.current);
      ht((re) => {
        if (!re) {
          return null;
        }
        const L = [...re.failures.filter((me) => me.key !== key), ...w];
        if (L.length === 0 && pendingSteps.length === 0 && re.canSshInstall) {
          return {
            ...re,
            failures: [],
            pendingSteps: [],
            stage: "confirm_install",
            statusText:
              "后续配置已全部补齐，现在可直接经 SSH 安装 Agent 并核验上线。",
          };
        }
        return {
          ...re,
          failures: L,
          pendingSteps,
          statusText:
            L.length === 0 && pendingSteps.length === 0
              ? "后续配置已全部补齐，可返回服务器列表或前往节点编辑页。"
              : w.length > 0
                ? "所属分组已补齐，但后续配置未完成，请继续重试或前往编辑页处理。"
                : re.statusText,
        };
      });
    } catch (error) {
      const C = d_2(error, "重试配置", {
        method: "POST",
      });
      ht((re) => {
        if (re) {
          return {
            ...re,
            failures: re.failures.map((L) => {
              if (L.key === key) {
                return {
                  ...L,
                  retrying: false,
                  message: C.message || L.message,
                };
              }
              return L;
            }),
          };
        }
        return null;
      });
      if (C.message) {
        n_2(C.message, "error");
      }
    }
  };
  const Mr = async () => {
    if (!le?.sid || le.stage === "installing") {
      return;
    }
    const { sid, allowRemoteExec, installAuthSource } = le;
    const w = !!(
      l.ssh.password ||
      l.ssh.privateKey.trim() ||
      l.ssh.sshKeySourceSid
    );
    let sshAuthOverride;
    if (installAuthSource !== "saved" || !w) {
      const L = await resolveSshAuth({
        purpose: "install",
        sid,
        ctx: {
          host: l.ssh.host.trim(),
          port: Number(l.ssh.port) || 22,
          username: l.ssh.username.trim() || "root",
        },
        manual: {
          password: l.ssh.password,
          privateKey: l.ssh.privateKey,
          passphrase: l.ssh.passphrase,
          sshKeySourceSid: l.ssh.sshKeySourceSid,
        },
        saved: w
          ? {
              hasSavedPassword: !!l.ssh.password,
              hasSavedPrivateKey: !!(
                l.ssh.privateKey.trim() || l.ssh.sshKeySourceSid
              ),
            }
          : undefined,
        allowDraftFallback: true,
        oneTimeTitle: "一次性 SSH 认证",
        oneTimeSubtitle: "本次仅用于远程安装 Agent，不会保存到服务器。",
        oneTimeConfirmLabel: "开始安装",
      });
      if (!L.ok) {
        return;
      }
      sshAuthOverride = L.override;
    }
    const re = ++Ua.current;
    ht((L) => {
      if (L) {
        return {
          ...L,
          stage: "installing",
          statusText: "正在通过 SSH 连接节点并安装 Agent…",
          installLog: "",
        };
      }
      return null;
    });
    try {
      const L = await installAgentViaSsh(sid, {
        ...(allowRemoteExec
          ? {
              allowRemoteExec: true,
            }
          : {}),
        ...(sshAuthOverride
          ? {
              sshAuthOverride,
            }
          : {}),
      });
      if (!et.current || Ua.current !== re) {
        return;
      }
      ht((me) => {
        if (me) {
          return {
            ...me,
            stage: "verifying",
            installLog: L.log || "",
            statusText: "Agent 安装命令已执行，正在核验节点上线状态…",
          };
        }
        return null;
      });
    } catch (error) {
      if (!et.current || Ua.current !== re) {
        return;
      }
      const me = d_2(error, "SSH 安装 Agent", {
        method: "POST",
        overrides: {
          unknown:
            "与面板的连接中断，安装可能仍在节点上执行，稍后在编辑页点击「Agent 检测」查看",
        },
      });
      const Te = me.kind === "unknown" || isResultUnknown(error);
      const installLog = errorLog(error);
      const Be = dedupeFailPrefix(
        me.message || "SSH 安装 Agent 失败，请检查 SSH 连通性后重试",
        "SSH 安装 Agent",
      );
      ht((In) => {
        if (In) {
          return {
            ...In,
            stage: "install_failed",
            installLog,
            statusText: Be,
          };
        }
        return null;
      });
      n_2(Be, Te ? "warning" : "error");
    }
  };
  useEffect(() => {
    const i = le?.installLog || "";
    if (!i) {
      je("");
      return;
    }
    const d = i
      .split(
        `
`,
      )
      .slice(-500);
    if (d.length <= 1) {
      je(d[0] || "");
      return;
    }
    let u = 1;
    je(d[0] || "");
    const w = window.setInterval(() => {
      u += 1;
      je(
        d.slice(0, u).join(`
`),
      );
      if (u >= d.length) {
        window.clearInterval(w);
      }
    }, 80);
    return () => window.clearInterval(w);
  }, [le?.installLog]);
  useEffect(() => {
    const Nn_current = Nn.current;
    if (Nn_current) {
      Nn_current.scrollTop = Nn_current.scrollHeight;
    }
  }, [Nt]);
  useEffect(() => {
    if (!le || le.stage !== "verifying" || !le.sid) {
      return;
    }
    const { sid, desiredMode, reportServer, apiPort } = le;
    const C = Date.now();
    let re = 0;
    let L = false;
    const me = async () => {
      if (!(L || !et.current)) {
        try {
          const tt = await fetchOnlineStatus();
          if (L || !et.current) {
            return;
          }
          re = 0;
          const Be = tt?.[sid];
          if (
            Be &&
            ((Be.stat && typeof Be.stat === "object" && !Be.stat.offline) ||
              Be.online === true)
          ) {
            ht((Bt) => {
              if (Bt && Bt.sid === sid) {
                return {
                  ...Bt,
                  stage: "online",
                  statusText: "Agent 已安装，节点已上线",
                };
              }
              return Bt;
            });
            n_2("Agent 已安装，节点已上线", "success");
            return;
          }
          if (l.status === 0 || Date.now() - C >= INSTALL_ONLINE_TIMEOUT_MS) {
            const Bt =
              l.status === 0
                ? DISABLED_INSTALL_NOTE
                : desiredMode === "active"
                  ? `等待节点主动上报超时，请检查节点能否访问上报地址 ${reportServer || "面板地址"}`
                  : `等待面板直连超时，请检查节点防火墙是否放行 ${apiPort} 端口`;
            ht((Xt) => {
              if (Xt && Xt.sid === sid) {
                return {
                  ...Xt,
                  stage: "offline_timeout",
                  statusText: Bt,
                };
              }
              return Xt;
            });
          }
        } catch {
          if (L || !et.current) {
            return;
          }
          if (++re >= 3) {
            ht((tt) => {
              if (tt && tt.sid === sid) {
                return {
                  ...tt,
                  stage: "unverified",
                  statusText:
                    "连续读取节点在线状态失败，请前往列表或节点编辑页确认运行状态",
                };
              }
              return tt;
            });
          }
        }
      }
    };
    me();
    const Te = window.setInterval(() => void me(), INSTALL_POLL_MS);
    return () => {
      L = true;
      window.clearInterval(Te);
    };
  }, [le?.stage, le?.sid, le?.desiredMode, le?.reportServer, le?.apiPort]);
  const Os = async () => {
    if (Wt) {
      return;
    }
    if (!l.ssh.host.trim() || !l.ssh.username.trim()) {
      n_2("填写主机地址和用户名后测试连接", "warning");
      Z("basic");
      return;
    }
    const i = await resolveSshAuth({
      purpose: "test",
      sid: isEdit ? sid : "",
      ctx: {
        host: l.ssh.host.trim(),
        port: Number(l.ssh.port) || 22,
        username: l.ssh.username.trim(),
      },
      manual: {
        password: l.ssh.password,
        privateKey: l.ssh.privateKey,
        passphrase: l.ssh.passphrase,
        sshKeySourceSid: l.ssh.sshKeySourceSid,
      },
      saved: isEdit ? He : undefined,
      savedTarget: ya,
      oneTimeTitle: "一次性 SSH 认证",
      oneTimeSubtitle:
        "当前未填写或未保存 SSH 凭据，请输入本次测试使用的密码或私钥。",
      oneTimeConfirmLabel: "开始测试",
    });
    if (!i.ok) {
      return;
    }
    Un(true);
    let d = false;
    try {
      const u = i.testAuth || {};
      const w = await runWithToast(
        () =>
          testSsh({
            host: l.ssh.host.trim(),
            port: Number(l.ssh.port) || 22,
            username: l.ssh.username.trim(),
            password: u.password,
            privateKey: u.privateKey,
            passphrase: u.passphrase,
            sshKeySourceSid: u.sshKeySourceSid,
            serverId: isEdit ? sid : undefined,
          }),
        {
          action: "SSH 连接测试",
          method: "POST",
        },
      );
      if (w.ok) {
        n_2(w.value, "success");
      } else {
        d = isPasswordRequiredError(w.error);
      }
    } finally {
      Un(false);
    }
    if (d) {
      onFocusPasswordRequired();
    }
  };
  const cr = async (i = {}) => {
    if (i.keepAuto) {
      kt(true);
    }
    const d = l.landedIp.trim() || l.ssh.host.trim();
    if (!d) {
      if (!i.silentWhenNoHost) {
        n_2("填写主机地址或出口 IP 后识别地区", "warning");
      }
      return;
    }
    if (!xn) {
      Ia(true);
      try {
        const u = await runWithToast(() => lookupLocation(d), {
          action: "识别地区",
          method: "POST",
        });
        if (u.ok) {
          const w = String(u.value.code || "")
            .trim()
            .toUpperCase();
          const locationNameZh = u.value.name_zh || (w ? c_2(w) : "");
          if (i.keepAuto) {
            kt(true);
          }
          Ve((re) => ({
            ...re,
            locationManual: i.keepAuto ? false : re.locationManual,
            locationCode: w,
            locationNameZh,
          }));
          n_2(`已识别地区：${locationNameZh || w} (${w})`, "success");
        }
      } finally {
        Ia(false);
      }
    }
  };
  const Bs = async () => {
    if (!isEdit) {
      return;
    }
    setRotating(true);
    const i = await runWithToast(() => rotateApiKey(sid), {
      action: "轮换通信密钥",
      method: "POST",
    });
    setRotating(false);
    if (i.ok) {
      Le({
        apiKey: i.value,
        apiKeyRotated: true,
      });
      vn(true);
      n_2(`已生成新通信密钥。${ROTATE_KEY_NOTE}`, "warning");
    }
  };
  const Us = async () => {
    const i = l.apiKey.trim();
    if (!i) {
      n_2("无可复制的密钥", "warning");
      return;
    }
    if (i === apiKey) {
      n_2("当前密钥已脱敏保存，点击「轮换」生成新密钥后可复制", "info");
      return;
    }
    const d = await copyText(i);
    n_2(
      d ? "通信密钥已复制" : "复制失败，请手动复制",
      d ? "success" : "warning",
    );
  };
  const Rr = async () => {
    const i = Cr();
    if (!i) {
      return {
        ok: false,
        message: "表单校验未通过",
      };
    }
    try {
      const d = await Ta();
      if (d.needsConfirm) {
        Ce({
          currentReportServer: d.currentReportServer,
          nextReportServer: d.nextReportServer,
          requestBody: i,
        });
        return {
          ok: false,
          blocked: true,
          message: "修改在线节点上报地址需先确认切换，已中止本次运维操作",
        };
      }
      const u = await editServer(sid, i);
      if (!u.ok && u.confirmation?.type === "passiveApiConnection") {
        $n({
          host: String(u.confirmation.host || l.ssh.host),
          port: Number(u.confirmation.port || l.apiPort || 9999),
          requestBody: i,
        });
        return {
          ok: false,
          cancelled: true,
          message: "请先确认被动 API 连接提示",
        };
      }
      Sa(l, sid);
      const w = rr(u, d.savedReportServer, d.nextReportServer, false);
      if (w) {
        return {
          ok: false,
          blocked: true,
          message:
            w.kind === "online" && !w.message.includes("请等待节点确认")
              ? `${w.message}，请等待节点确认后再执行该操作`
              : w.message,
        };
      }
      if (u.warnings.length > 0) {
        return {
          ok: false,
          blocked: true,
          message: `${u.message}；${u.warnings[0]}`,
        };
      }
      return {
        ok: true,
        message: u.message || "已保存",
      };
    } catch (error) {
      if (isPasswordRequiredError(error)) {
        onFocusPasswordRequired();
      }
      return {
        ok: false,
        message:
          d_2(error, "保存配置", {
            method: "POST",
          }).message || "保存配置失败",
      };
    }
  };
  const Tr = async (action = "") => {
    let i = sr();
    if (isEdit && sid) {
      try {
        const d = await fetchAgentConfig(sid);
        if (d?.runtimeStatus?.reportServer) {
          sn(d);
          const u = d.runtimeStatus.reportServer;
          const w = String(u.rollout?.status || "").trim();
          const C = trimSlash(u.configured);
          const re = trimSlash(u.current);
          const L = sr(d, true);
          if (L) {
            i = L;
            _t(L);
          } else if (i) {
            const me = trimSlash(i.target);
            if (
              w === "done" ||
              w === "completed" ||
              w === "failed" ||
              (!!me && (!C || C === me) && re === me)
            ) {
              _t(null);
              Tt(null);
              Oe(null);
              return false;
            }
          } else {
            return false;
          }
        } else if (!i) {
          n_2(
            "无法核实节点上报地址切换状态，已中止本次操作，请稍后重试",
            "warning",
          );
          return true;
        }
      } catch {
        if (!i) {
          n_2(
            "核实节点上报地址切换状态失败，已中止本次操作，请稍后重试",
            "error",
          );
          return true;
        }
      }
    }
    if (i) {
      if (i.kind === "offline" && action.startsWith("reinstall")) {
        return false; // 离线时重装就是切到新地址的办法，不用拦
      }
      if (i.kind === "offline") {
        Tt({
          nextReportServer: i.target,
          command: "",
          statusText:
            "节点上报地址尚未完成切换，点击下方按钮生成并复制恢复命令",
          copying: false,
        });
        n_2(
          "节点仍有待确认的上报地址切换，请先执行恢复命令完成切换",
          "warning",
        );
      } else {
        Oe({
          target: i.target,
          previous: i.previous || P || "当前地址",
          status: "pending",
          reason:
            i.reason ||
            "节点仍有待确认的上报地址切换任务，请等待切换完成后再执行运维操作",
        });
        n_2(
          "节点仍有待确认的上报地址切换，请等待切换确认后再执行该操作",
          "warning",
        );
      }
      return true;
    }
    return false;
  };
  const r = async (override) => {
    const d = ++Rt.current;
    Ba("reinstall");
    yt({
      title: "SSH 重新安装 Agent",
      subtitle: l.name || sid,
      phase: "running",
      statusText: "正在通过 SSH 连接节点并安装 Agent…",
      log: "",
    });
    try {
      const u = await installAgentViaSsh(
        sid,
        override
          ? {
              sshAuthOverride: override,
            }
          : {},
      );
      if (!et.current) {
        return;
      }
      if (Rt.current !== d) {
        n_2(`${l.name || sid}：安装脚本已执行`, "info");
        return;
      }
      const w = u.mode?.desiredMode || (l.apiMode ? "active" : "passive");
      const C = u.log || "";
      const re = sid;
      const L = l.name || sid;
      const reportAddress = l.reportServer.trim() || P;
      const apiPort = l.apiPort || "9999";
      yt({
        title: "SSH 重新安装 Agent",
        subtitle: L,
        phase: "verifying",
        badgeLabel: "核验中",
        statusText: "安装脚本已执行，正在核验节点上线状态…",
        log: C,
      });
      n_2("安装脚本已执行，正在核验节点是否上线", "info");
      waitForOnline(re, {
        desiredMode: w,
        reportAddress,
        apiPort,
        disabled: K?.status === 0,
        isAborted: () => Rt.current !== d || !et.current,
      }).then((tt) => {
        if (!(tt.state === "abandoned" || Rt.current !== d || !et.current)) {
          if (tt.state === "online") {
            yt({
              title: "SSH 重新安装 Agent",
              subtitle: L,
              phase: "success",
              statusText: tt.message,
              log: C,
            });
            n_2(tt.message, "success");
            void refreshAgentVersion();
          } else {
            const Be = C
              ? `${C}
${tt.message}`
              : tt.message;
            yt({
              title: "SSH 重新安装 Agent",
              subtitle: L,
              phase: "warning",
              badgeLabel: "待确认",
              statusText: tt.message,
              log: Be,
            });
            n_2(tt.message, "warning");
          }
        }
      });
    } catch (error) {
      if (!et.current) {
        return;
      }
      const w = d_2(error, "SSH 安装 Agent", {
        method: "POST",
        overrides: {
          unknown:
            "与面板的连接中断，安装可能仍在节点上执行，稍后点击「Agent 检测」查看",
        },
      });
      const C = w.kind === "unknown" || isResultUnknown(error);
      const re = dedupeFailPrefix(
        w.message || "SSH 安装 Agent 失败",
        "SSH 安装 Agent",
      );
      if (Rt.current === d) {
        yt({
          title: "SSH 重新安装 Agent",
          subtitle: l.name || sid,
          phase: C ? "warning" : "error",
          badgeLabel: C ? "结果未知" : undefined,
          statusText: re,
          log: errorLog(error),
        });
      }
      n_2(re, C ? "warning" : "error");
    }
  };
  // 升级后只更新页面上的版本信息，不动正在编辑的表单；节点可能要几秒才重新连上
  const refreshAgentVersion = async () => {
    for (let n = 0; n < 5 && et.current; n++) {
      if (n > 0) {
        await new Promise((done) => setTimeout(done, 4000));
      }
      try {
        const detail = await fetchServerDetail(sid);
        const runtime =
          detail?.server?.sid === sid ? detail.server.runtime : null;
        if (!et.current || !runtime) {
          continue;
        }
        ke((old) =>
          old?.server?.sid === sid
            ? { ...old, server: { ...old.server, runtime } }
            : old,
        );
        if (!isOutdated(runtime.agentVersion, latestAgent.data)) {
          return;
        }
      } catch {}
    }
  };
  const p = async (i, d = {}) => {
    if (!(!isEdit || Cn || Wn.current)) {
      Wn.current = true;
      Aa(i);
      try {
        if (i !== "detect" && (await Tr(i))) {
          return;
        }
        if (i === "upgrade") {
          const changedLabels = changedFields(K, l);
          if (changedLabels.length > 0) {
            m({
              changedLabels,
            });
            return;
          }
        }
        if (i === "reinstall-cmd" || i === "reinstall-ssh") {
          if (Jt && !d.skipSave) {
            const u = await Rr();
            if (!u.ok) {
              const w =
                i === "reinstall-cmd" ? "未复制命令" : "未执行 SSH 安装";
              n_2(
                u.cancelled || u.blocked ? u.message : `${u.message}，${w}`,
                u.cancelled || u.blocked ? "warning" : "error",
              );
              return;
            }
          }
          if (i === "reinstall-cmd") {
            const u = await createEnrollment({
              targetSid: sid,
            });
            const w = buildInstallCommand({
              platform: l.installPlatform,
              token: u.token,
              panelUrl:
                u.panelUrl ||
                P ||
                (typeof location !== "undefined" ? location.origin : ""),
              mode: u.communicationMode === "passive" ? "passive" : "active",
              port: Number(u.agentPort) > 0 ? Number(u.agentPort) : 9999,
              installScriptUrl: se,
            });
            Ze(w);
            ct(u.expiresAt || "");
            if (await copyText(w)) {
              n_2("已复制重新安装命令", "success");
            } else {
              Ma({
                title: "手动复制重新安装命令",
                content: w,
              });
            }
          } else {
            const u = await resolveSshAuth({
              purpose: "install",
              sid,
              ctx: {
                host: l.ssh.host.trim(),
                port: Number(l.ssh.port) || 22,
                username: l.ssh.username.trim() || "root",
              },
              manual: {
                password: l.ssh.password,
                privateKey: l.ssh.privateKey,
                passphrase: l.ssh.passphrase,
                sshKeySourceSid: l.ssh.sshKeySourceSid,
              },
              saved: He,
              savedTarget: ya,
              oneTimeTitle: "一次性 SSH 认证",
              oneTimeSubtitle:
                "未检测到已保存或本地保险箱中的 SSH 凭据，请输入本次安装使用的密码或私钥。",
              oneTimeConfirmLabel: "开始安装",
            });
            if (!u.ok) {
              return;
            }
            await r(u.override);
          }
        } else if (i === "upgrade") {
          const u = await upgradeAgent(sid);
          const w = upgradeResultText(u);
          if (u.log) {
            Ba(null);
            yt({
              title: "升级 Agent",
              subtitle: l.name || sid,
              phase: u.ok ? "success" : u.resultUnknown ? "warning" : "error",
              badgeLabel: u.resultUnknown ? "结果未知" : undefined,
              statusText: w,
              log: u.log,
            });
          }
          n_2(w, u.ok ? "success" : "warning");
          if (u.ok) {
            void refreshAgentVersion();
          }
        } else {
          An({
            open: true,
            loading: true,
            error: "",
            result: null,
          });
          try {
            const u = await detectCapabilities(sid);
            An({
              open: true,
              loading: false,
              error: "",
              result: u,
            });
            const w = [
              `stat: ${u.stat?.available ? "可用" : u.stat?.reason || "不可用"}`,
              `ping: ${u.ping?.available ? "可用" : u.ping?.reason || "不可用"}`,
              `tcping: ${u.tcping?.available ? "可用" : u.tcping?.reason || "不可用"}`,
            ];
            n_2(
              `Agent 检测：${w.join("，")}`,
              u.stat?.available ? "success" : "warning",
            );
          } catch (error) {
            const w = d_2(error, "Agent 检测", {
              method: "POST",
            });
            An({
              open: true,
              loading: false,
              error: w.message || "Agent 检测失败",
              result: null,
            });
            if (w.message) {
              n_2(w.message, "error");
            }
          }
        }
      } catch (error) {
        const w = d_2(error, "执行运维操作", {
          method: "POST",
        });
        if (w.message) {
          n_2(w.message, "error");
        }
      } finally {
        Wn.current = false;
        Aa("");
      }
    }
  };
  const x = async () => {
    const i = ++Rt.current;
    Ba("uninstall");
    yt({
      title: "SSH 卸载 Agent",
      subtitle: l.name || sid,
      phase: "running",
      statusText: "正在通过已保存的 SSH 连接卸载 Agent…",
      log: "",
    });
    try {
      const d = await uninstallAgent(sid);
      if (!et.current) {
        return;
      }
      if (Rt.current === i) {
        yt({
          title: "SSH 卸载 Agent",
          subtitle: l.name || sid,
          phase: "success",
          statusText: d.message,
          log: d.log || "",
        });
      }
      n_2(d.message, "success");
    } catch (error) {
      if (!et.current) {
        return;
      }
      const u = d_2(error, "卸载 Agent", {
        method: "POST",
        overrides: {
          unknown: "未收到卸载结果，Agent 可能已卸载或仍在执行，请稍后刷新查看",
        },
      });
      const w = u.kind === "unknown" || isResultUnknown(error);
      const C = dedupeFailPrefix(u.message || "卸载 Agent 失败", "卸载 Agent");
      if (Rt.current === i) {
        yt({
          title: "SSH 卸载 Agent",
          subtitle: l.name || sid,
          phase: w ? "warning" : "error",
          badgeLabel: w ? "结果未知" : undefined,
          statusText: C,
          log: errorLog(error),
        });
      }
      n_2(C, w ? "warning" : "error");
    }
  };
  const _ = async () => {
    if (!(!$e || $e.loading)) {
      Qt((i) => {
        if (i) {
          return {
            ...i,
            loading: true,
          };
        }
        return null;
      });
      try {
        const i = await modeSwitchPreflight(sid, {
          targetMode: $e.toMode,
          port: Number(l.apiPort) || null,
          reportServer: l.reportServer.trim(),
        });
        if (i.ok) {
          const d = $e.payload;
          Qt(null);
          Dt(true);
          try {
            await lr(d);
          } catch (error) {
            const w = d_2(error, "保存修改", {
              method: "POST",
            });
            if (w.message) {
              n_2(w.message, "error");
            }
          } finally {
            Dt(false);
          }
          return;
        }
        Qt((d) => {
          if (d) {
            return {
              ...d,
              loading: false,
              result: i,
            };
          }
          return null;
        });
      } catch (error) {
        const d = d_2(error, "模式切换预检", {
          method: "POST",
        });
        Qt((u) => {
          if (u) {
            return {
              ...u,
              loading: false,
              result: {
                ok: false,
                message: d.message || "模式切换预检失败",
                checks: [],
                errors: [d.message || "模式切换预检失败"],
              },
            };
          }
          return null;
        });
      }
    }
  };
  const W = async () => {
    if (!(!Zn || Cn || Wn.current)) {
      m(null);
      Wn.current = true;
      Aa("upgrade");
      try {
        if (await Tr()) {
          return;
        }
        const i = await Rr();
        if (!i.ok) {
          n_2(
            i.cancelled || i.blocked ? i.message : `${i.message}，未升级`,
            i.cancelled || i.blocked ? "warning" : "error",
          );
          return;
        }
        const d = await upgradeAgent(sid);
        const w = upgradeResultText(d);
        if (d.log) {
          Ba(null);
          yt({
            title: "升级 Agent",
            subtitle: l.name || sid,
            phase: d.ok ? "success" : d.resultUnknown ? "warning" : "error",
            badgeLabel: d.resultUnknown ? "结果未知" : undefined,
            statusText: w,
            log: d.log,
          });
        }
        n_2(w, d.ok ? "success" : "warning");
        if (d.ok) {
          void refreshAgentVersion();
        }
      } catch (error) {
        const d = d_2(error, "升级 Agent", {
          method: "POST",
        });
        if (d.message) {
          n_2(d.message, "error");
        }
      } finally {
        Wn.current = false;
        Aa("");
      }
    }
  };
  const G = async (i) => {
    if (!le) {
      return;
    }
    if (le.stage === "installing" || le.stage === "verifying") {
      if (
        !(await confirm({
          title: "安装仍在进行中",
          message:
            "关闭抽屉不会中断后台安装，但会停止当前页面的日志更新与上线核验。确认关闭？",
          confirmLabel: i === "close" ? "仍然关闭" : "仍然离开",
          cancelLabel: "继续查看",
          tone: "danger",
        }))
      ) {
        return;
      }
      Ua.current += 1;
    }
    const le_sid = le.sid;
    ht(null);
    if (i === "edit" && le_sid) {
      Ra(le_sid);
    } else if (i === "list") {
      Ot();
    }
  };
  const Ne = () => {
    if (!(He.hasSavedPassword || He.hasSavedPrivateKey)) {
      n_2(
        "这里卸载要用保存在面板上的 SSH 认证，这台还没有。请先保存 SSH，或到服务器列表的「更多」里复制卸载命令",
        "warning",
      );
      return;
    }
    za(true);
  };
  const ue = async (i) => {
    if (!isEdit || muting) {
      return;
    }
    setMuting(true);
    const d = await runWithToast(() => updateNotifySilence(sid, i), {
      action: "更新静默设置",
      method: "PUT",
      successMessage: i.clear_mute
        ? "已取消静默"
        : i.muteForever
          ? "已设为一直静默"
          : "已更新静默设置",
    });
    setMuting(false);
    if (d.ok) {
      Xa.current += 1;
      ie(d.value);
      setSilenceRead("ready");
      nn(false); // 没存上时自定义那一栏留着，填的分钟数不丢
    }
  };
  const Re = async () => {
    const i = Number.parseInt(qn.trim(), 10);
    if (!Number.isFinite(i) || i <= 0 || i > 525600) {
      n_2("输入 1–525600 之间的静默分钟数", "warning");
      return;
    }
    await ue({
      mute_minutes: i,
    });
  };
  const xe = async () => {
    if (!(!isEdit || !sid)) {
      lt(true);
      ve("");
      try {
        const i = await fetchAgentExec(sid);
        if (et.current) {
          bn(i);
        }
      } catch (error) {
        if (et.current) {
          const d = d_2(error, "读取脚本权限状态", {
            read: true,
            object: "脚本权限状态",
          });
          ve(d.message || "开关状态读取失败");
        }
      } finally {
        if (et.current) {
          lt(false);
        }
      }
    }
  };
  const St = (i) => {
    const d = ++tn.current;
    (async () => {
      for (let u = 0; u < MAX_RETRIES; u += 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        if (!et.current || tn.current !== d) {
          return;
        }
        try {
          const w = await fetchAgentExec(sid);
          if (!et.current || tn.current !== d || (bn(w), i(w))) {
            return;
          }
        } catch {
          return;
        }
      }
    })();
  };
  const ze = async (i) => {
    if (!(!isEdit || gt)) {
      if (i === "open-ssh") {
        if (
          !(await confirm({
            title: "经 SSH 打开运行脚本？",
            message:
              "打开后，面板可以用已保存的 SSH 在这台机器上运行定时任务的节点脚本，不需要重启 Agent。",
            confirmLabel: "打开",
            cancelLabel: "取消",
          }))
        ) {
          return;
        }
      } else if (
        i === "disable" &&
        !(await confirm({
          title: "远程关闭运行脚本？",
          message:
            "关闭后，面板不能再在这台机器上运行定时任务的节点脚本，已有的节点脚本任务到点不再执行。要再打开，得在节点上运行 sudo nlxa exec on，或存了 SSH 认证后在这里点「经 SSH 打开」。",
          confirmLabel: "关闭",
          cancelLabel: "取消",
          tone: "danger",
        }))
      ) {
        return;
      }
      It(true);
      try {
        const d = await runWithToast(() => setAgentExec(sid, i), {
          action:
            i === "open-ssh"
              ? "打开脚本权限"
              : i === "disable"
                ? "发出关闭要求"
                : "取消关闭要求",
          method: "POST",
        });
        if (d.ok) {
          bn(d.value.data);
          ve("");
          n_2(d.value.message, "success");
          if (i === "open-ssh") {
            St((u) => u.state === "on");
          } else if (i === "disable" && d.value.data.pendingOff) {
            St((u) => !u.pendingOff);
          }
        }
      } finally {
        It(false);
      }
    }
  };
  const V = (i) => {
    Ve((d) => {
      const u = d.groupIds.includes(i);
      if (u && d.groupIds.length <= 1) {
        n_2("至少选择一个服务器分组", "warning");
        return d;
      }
      const w = u ? d.groupIds.filter((C) => C !== i) : [...d.groupIds, i];
      return {
        ...d,
        groupIds: w.length > 0 ? w : ["default"],
      };
    });
  };
  const qe = useCallback(
    (i) => {
      de((d) => {
        const u = d ?? {
          trafficTimeZone: "Asia/Shanghai",
          groups: we,
          merchants: Q,
          pageDefaultReportServer: P,
          installScriptUrl: se,
          installContext: null,
        };
        const w = u.installContext ?? {};
        const C = w.setting ?? {};
        return {
          ...u,
          installContext: {
            ...w,
            setting: {
              ...C,
              autodiscovery: {
                ...(C.autodiscovery ?? {}),
                ...i,
              },
            },
          },
        };
      });
    },
    [P, we, se, Q],
  );
  const onSettingsSaved = useCallback(
    (i) => {
      invalidatePageData("/admin/servers/add");
      invalidateServerData();
      qe({
        defaultCommunicationMode: i.defaultCommunicationMode,
        defaultAgentPort: i.defaultAgentPort,
        enrollmentValidityMinutes: i.enrollmentValidityMinutes,
        reportServerUrl: i.reportServerUrl,
        defaultGroup: i.defaultGroup,
        requireApproval: i.requireApproval,
        ...(i.currentEnrollmentGrantId !== undefined
          ? {
              currentEnrollmentGrantId: i.currentEnrollmentGrantId,
            }
          : {}),
      });
    },
    [qe],
  );
  const onGrantChanged = useCallback(
    (currentEnrollmentGrantId) => {
      invalidateServerData();
      qe({
        currentEnrollmentGrantId,
      });
    },
    [qe],
  );
  const onSmartDownloadEnabled = useCallback(() => {
    invalidateServerData();
    de((i) => {
      if (i?.installContext) {
        return {
          ...i,
          installContext: {
            ...i.installContext,
            setting: {
              ...(i.installContext.setting ?? {}),
              agent_download_mode: "smart",
            },
          },
        };
      }
      return i;
    });
  }, []);
  const _a = useMemo(() => {
    if (!isEdit) {
      return [];
    }
    const i = [];
    if (Ye !== null) {
      i.push({
        key: "online",
        text: Ye ? "在线" : "离线",
        online: Ye,
      });
    }
    i.push({
      key: "mode",
      text: l.apiMode ? "主动上报" : "被动拉取",
    });
    const d = String(H?.server?.runtime?.agentVersionDisplay || "").trim();
    if (d && d !== "—" && d !== "未检测") {
      i.push({
        key: "version",
        text: d,
      });
    }
    const u = expireStatus(l.billing.expireDate);
    const fill = isEdit ? "" : autoExpireDate(l.billing);
    i.push({
      key: "expire",
      text:
        u.days === null
          ? fill
            ? `${fill} 到期（自动填）`
            : "长期有效"
          : u.days > 0
            ? `${l.billing.expireDate} 到期（${u.days} 天后）`
            : u.days === 0
              ? "今天到期"
              : `已过期 ${-u.days} 天`,
    });
    if (
      (l.billing.billingMode === "fixed" ||
        l.billing.billingMode === "overage") &&
      Number(l.billing.price) > 0
    ) {
      const w =
        l.billing.currency === "CUSTOM"
          ? l.billing.customCurrency.trim().toUpperCase() || "CNY"
          : l.billing.currency || "CNY";
      i.push({
        key: "price",
        text: `${w} ${l.billing.price} / ${cycleLabel(l.billing.cycle, l.billing.periodDays)}`,
      });
    }
    return i;
  }, [H, l.apiMode, l.billing, isEdit, Ye]);
  const Kn = useMemo(() => {
    if (!isEdit) {
      return null;
    }
    const ver =
      String(H?.server?.runtime?.agentVersionDisplay || "未检测").trim() ||
      "未检测";
    const d = Je?.desiredMode || (l.apiMode ? "active" : "passive");
    const u = Je?.application || {};
    const w = Je?.runtimeStatus?.controlPlane?.connected === true;
    const C = (w && u.effectiveMode) || null;
    const re = l.apiMode ? "active" : "passive";
    const L = !!(w && u.status === "applied" && C === re);
    const port = Number(l.apiPort) || 9999;
    const nodePort = Number(u.observed?.apiPort) || 0; // 节点实际在监听的
    const why = l.recordOnlyMode ? "" : Je?.passiveError || "";
    let pillText = `${re === "active" ? "主动模式" : "被动模式"}${ver !== "未检测" ? ` · ${ver}` : ""}`;
    let pillTone = w ? "info" : "warning";
    if (L) {
      pillTone = "success";
      pillText = `运行中 · ${pillText}`;
    } else if (C && C !== re) {
      pillTone = "warning";
      pillText = `${d === re ? "等节点切换" : "待保存切换"}：${C === "active" ? "主动" : "被动"} → ${re === "active" ? "主动" : "被动"}`;
    } else if (C === "passive" && nodePort && nodePort !== port) {
      pillTone = "warning";
      pillText = `等节点改端口：${nodePort} → ${port}`;
    }
    const tt = {
      conflict: "节点配置记录冲突，核对并保存通信模式、端口和密钥",
      error:
        "Agent 配置写入失败，目标配置尚未生效，检查 Agent 日志及配置目录权限",
      unverified:
        "Agent 已确认配置版本，但此版本无法证明进程已生效，升级 Agent 后再核验",
      pending: "目标配置已保存，等待 Agent 应用并确认实际运行状态",
      applied:
        C === "passive"
          ? `节点正按被动模式运行，监听 ${nodePort} 端口`
          : "节点正按主动模式运行",
    };
    return {
      desiredLabel: d === "active" ? "主动" : "被动",
      effectiveLabel: C
        ? C === "active"
          ? "主动"
          : "被动"
        : Je
          ? "离线，连上后显示"
          : "—",
      ver,
      pillText,
      pillTone,
      hint: !Je
        ? "还没读到节点的运行状态"
        : re === "passive" && !L
          ? `${C === "passive" ? `节点还在用 ${nodePort} 端口。` : ""}为了安全，面板不能远程让探针开端口：${d !== "passive" ? "保存后请" : C ? "请" : "没在节点上切换过的，请"}${passiveHowTo(port, Je.hasNlxa)}`
          : !w && u.status !== "conflict"
            ? "节点离线，连上后才知道实际运行的模式"
            : tt[String(u.status || "pending")] || tt.pending,
      hintTone:
        u.status === "error" || u.status === "conflict"
          ? "danger"
          : L
            ? "success"
            : "warning",
      why: re === "passive" ? why : "",
    };
  }, [Je, H, l.apiMode, l.apiPort, l.recordOnlyMode, isEdit]);
  // 等节点切换模式、换地址或重新连上时，隔几秒看一次结果（只更新运行状态，不动正在填的内容）
  const waitingNode =
    isEdit &&
    j === "connection" &&
    !l.recordOnlyMode &&
    !!Je &&
    (Je.application?.status !== "applied" ||
      Je.runtimeStatus?.reportServer?.rollout?.status === "pending");
  useEffect(() => {
    if (!waitingNode) {
      return;
    }
    let live = true;
    const i = window.setInterval(() => {
      if (!document.hidden) {
        fetchAgentConfig(sid)
          .then((d) => live && Yt(d))
          .catch(() => {});
      }
    }, 5000);
    return () => {
      live = false;
      window.clearInterval(i);
    };
  }, [waitingNode, sid]);
  // 每次都传新数组的话，页面一刷新，删除弹窗里填到一半的内容就没了
  const deleteTargets = useMemo(
    () => (Zt && isEdit ? [{ sid, name: l.name || sid }] : []),
    [Zt, isEdit, sid, l.name],
  );
  const rs = useMemo(() => {
    if (!isEdit) {
      return "";
    }
    if (Sn) {
      return Sn;
    }
    if (We === null || !H?.server) {
      return "读取中…";
    }
    const d = {
      sid,
      groupIds: groupIdsOf(H.server),
      traffic_limit: H.server.traffic_limit,
      expire_time: H.server.expire_time,
      disabled: H.server.status === 0,
    };
    const C = We.filter((L) => ruleCoversServer(L, d));
    // 只列真的会提醒这台的：有更具体的同类规则负责的不算，缺上限、到期时间的在后面写明
    const i = C.filter((L) => ruleCoverage(L, We, [d]).sids.length > 0);
    const lack = Object.entries(RULE_NEEDS)
      .map(([type, L]) => {
        const re = C.filter((me) => me.type === type && !(d[L.field] > 0));
        return re.length > 0
          ? `。${re.map((me) => `「${me.name}」`).join("")}不会提醒：这台${L.lack}`
          : "";
      })
      .concat(d.disabled ? "。这台已停用，只有续费会提醒" : "")
      .join("");
    if (i.length === 0) {
      return `没有启用的规则覆盖这台服务器${lack}`;
    }
    const length = i.filter(
      (L) => (L.scope_json?.mode || "sids") === "sids",
    ).length;
    const u = i
      .slice(0, MAX_LISTED_ITEMS)
      .map((L) => L.name)
      .join("、");
    const w = i.length > MAX_LISTED_ITEMS ? ` 等 ${i.length} 条` : "";
    return `${u}${w}${length > 0 ? `；其中 ${length} 条单独指定了这台` : ""}${lack}`;
  }, [isEdit, We, Sn, sid, H?.server]);
  const zs = useMemo(() => {
    if (silenceRead !== "ready") {
      return {
        activeMode: "",
        statusText:
          silenceRead === "failed"
            ? "当前：没有读取到，刷新页面再试"
            : "当前：正在读取…",
      };
    }
    const i = Math.floor(Date.now() / 1000);
    const d = Number(yn?.mute_until || 0);
    if (yn?.muteForever) {
      return {
        activeMode: "forever",
        statusText: "当前：一直静默",
      };
    }
    if (d > i) {
      return {
        activeMode: "timed",
        statusText: `当前：静默中，还剩 ${formatMinutesLeft(d, i)}`,
      };
    }
    return {
      activeMode: "clear",
      statusText: "当前：未静默",
    };
  }, [yn, silenceRead]);
  const No = useMemo(() => {
    const i = pe.trim().toLowerCase();
    if (i) {
      return we.filter((d) => d.name.toLowerCase().includes(i));
    }
    return we;
  }, [pe, we]);
  const value =
    l.protocolBadgeMode === "auto" ? "auto" : l.protocolBadgeManual || "none";
  const Pi = !!(He.hasAgentKey || H?.server?.data?.api?._hasKey);
  const Fs = wn
    ? "正在保存…"
    : isEdit
      ? "保存修改"
      : un
        ? "继续处理已建节点"
        : "添加服务器";
  const xo =
    isEdit && H?.server
      ? {
          sid: H.server.sid,
          name: l.name || H.server.name,
          host: l.ssh.host,
          ipv6: l.ipv6,
          countryCode: l.locationCode,
          countryName: l.locationNameZh,
          platformInfo: "",
          port: Number(l.ssh.port) || 22,
          username: l.ssh.username,
          protocolBadge: "none",
          status: l.status,
          top: l.top,
          expire_time: H.server.expire_time ?? null,
          isOnline: Ye === true,
          lastReportTime: null,
          tags: Array.isArray(H.server.data?.tags) ? H.server.data.tags : [],
          group_id: l.groupIds[0] || "default",
          group_ids: l.groupIds,
          group_names: [],
          merchant_id: H.server.merchant_id ?? null,
          merchant_name: null,
          merchant_admin_url: null,
          apiMode: l.apiMode,
          agentMode: l.apiMode ? "主动" : "被动",
          agentVersion: H.server.runtime?.agentVersion || null,
          installProfile: {
            platform: l.installPlatform,
          },
          sshAuthState: He,
        }
      : null;
  const Co = useEmerge($);
  if ($) {
    return (
      <div
        className="admin-entry-stack srv-page"
        data-admin-page-view="servers"
      >
        <div className="srv-form-sticky-head">
          <PageHeader
            title={isEdit ? "编辑服务器" : "添加服务器"}
            subtitle={
              isEdit ? (
                <span className="srv-header-status" aria-hidden="true">
                  <span className="ds-skel-inline srv-header-status-skel" />
                </span>
              ) : undefined
            }
            actions={
              <>
                <Button size="sm" icon="back" onClick={() => void Xn()}>
                  {oa}
                </Button>
                {isEdit || R === "manual" ? (
                  <Button
                    variant="primary"
                    size="sm"
                    icon="save"
                    data-save-server-btn=""
                    disabled
                  >
                    {Fs}
                  </Button>
                ) : null}
              </>
            }
          >
            {isEdit ? null : (
              <SubTabs
                ariaLabel="添加方式"
                variant="pill"
                size="sm"
                value={R}
                onChange={() => {}}
                items={[
                  {
                    id: "enroll",
                    label: "一条命令接入",
                    disabled: R !== "enroll",
                  },
                  {
                    id: "manual",
                    label: "手动 / SSH 配置",
                    disabled: R !== "manual",
                  },
                ]}
              />
            )}
            {isEdit || R === "manual" ? (
              <SubTabs
                ariaLabel="服务器配置页签"
                variant="line"
                value={j}
                onChange={() => {}}
                items={[
                  {
                    id: "basic",
                    label: "基本信息",
                    disabled: j !== "basic",
                  },
                  {
                    id: "connection",
                    label: "连接方式",
                    disabled: j !== "connection",
                  },
                  {
                    id: "billing",
                    label: "账单与流量",
                    disabled: j !== "billing",
                  },
                  {
                    id: "advanced",
                    label: "高级与通知",
                    disabled: j !== "advanced",
                  },
                ]}
              />
            ) : null}
          </PageHeader>
        </div>
        <Card>
          <div
            className="admin-form-grid"
            data-form-loading="true"
            aria-busy="true"
          >
            {Array.from(
              {
                length: 6,
              },
              (i, d) => (
                <div className="srv-form-skel-field" aria-hidden="true" key={d}>
                  <span className="ds-skel-inline srv-form-skel-label" />
                  <span
                    className="ds-skel-inline srv-form-skel-input"
                    data-shape="control"
                  />
                </div>
              ),
            )}
          </div>
        </Card>
      </div>
    );
  }
  if (ge) {
    return (
      <div
        className="admin-entry-stack srv-page"
        data-admin-page-view="servers"
      >
        <PageHeader
          title={isEdit ? "编辑服务器" : "添加服务器"}
          actions={
            <Button size="sm" icon="back" onClick={() => void Xn()}>
              {oa}
            </Button>
          }
        />
        <Card>
          <R_2
            error={ge}
            fallbackTitle={isEdit ? "服务器信息加载失败" : "新增配置加载失败"}
            onRetry={() => void Jn()}
          />
        </Card>
      </div>
    );
  }
  return (
    <div className="admin-entry-stack srv-page" data-admin-page-view="servers">
      <div className="srv-form-sticky-head">
        <PageHeader
          title={isEdit ? l.name || "编辑服务器" : "添加服务器"}
          subtitle={
            isEdit && _a.length > 0 ? (
              <span className="srv-header-status" data-server-status-line>
                {_a.map((i, d) => (
                  <span
                    className="inline-flex items-center gap-1.5"
                    key={i.key}
                  >
                    {d > 0 ? (
                      <span
                        className="srv-header-status-sep"
                        aria-hidden="true"
                      >
                        ·
                      </span>
                    ) : null}
                    {i.key === "online" ? (
                      <span
                        className="srv-status-dot"
                        data-online={i.online ? "true" : "false"}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span>{i.text}</span>
                  </span>
                ))}
              </span>
            ) : undefined
          }
          actions={
            <>
              {isEdit ? (
                <Button size="sm" icon="tags" onClick={() => Pa(true)}>
                  编辑标签（{H?.server?.data?.tags?.length || 0}）
                </Button>
              ) : null}
              <Button size="sm" icon="back" onClick={() => void Xn()}>
                {oa}
              </Button>
              {isEdit ? (
                <a
                  className="ds-button"
                  data-size="sm"
                  href={`/stats/${encodeURIComponent(sid)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <I_2 name="chart-line" size="xs" />
                  <span>查看详情</span>
                </a>
              ) : null}
              {isEdit || R === "manual" ? (
                <Button
                  variant="primary"
                  size="sm"
                  icon="save"
                  data-save-server-btn=""
                  disabled={wn}
                  onClick={() => void ja()}
                >
                  {Fs}
                </Button>
              ) : null}
            </>
          }
        >
          {isEdit ? null : (
            <SubTabs
              ariaLabel="添加方式"
              variant="pill"
              size="sm"
              transition
              value={R}
              onChange={D}
              items={[
                {
                  id: "enroll",
                  label: "一条命令接入",
                },
                {
                  id: "manual",
                  label: "手动 / SSH 配置",
                },
              ]}
            />
          )}
          {isEdit || R === "manual" ? (
            <SubTabs
              ariaLabel="服务器配置页签"
              variant="line"
              transition
              value={j}
              onChange={Z}
              items={[
                {
                  id: "basic",
                  text: "基本信息",
                },
                {
                  id: "connection",
                  text: "连接方式",
                },
                {
                  id: "billing",
                  text: "账单与流量",
                },
                {
                  id: "advanced",
                  text: "高级与通知",
                },
              ].map((i) => ({
                id: i.id,
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <span>{i.text}</span>
                    {Ds[i.id] ? (
                      <span
                        className="srv-dot"
                        data-tone="warning"
                        data-tab-dirty={i.id}
                        aria-label="未保存修改"
                      />
                    ) : null}
                  </span>
                ),
              }))}
            />
          ) : null}
        </PageHeader>
      </div>
      <TabPanel
        tabKey={!isEdit && R === "enroll" ? "enroll" : `${R}:${j}`}
        className={`admin-entry-stack min-w-0${Co ? " ds-value-emerge" : ""}`}
      >
        {!isEdit && R === "enroll" ? (
          <InstallCommandPanel
            groups={we}
            defaultReportServer={P}
            installScriptUrl={se}
            installContext={ee?.installContext}
            initialPlatform={initialPlatform}
            onRetry={() => {
              invalidatePageData("/admin/servers/add");
              Jn();
            }}
            onSwitchToManual={() =>
              runTabTransition("forward", () => D("manual"))
            }
            onSettingsSaved={onSettingsSaved}
            onGrantChanged={onGrantChanged}
            onSmartDownloadEnabled={onSmartDownloadEnabled}
          />
        ) : (
          <>
            {!isEdit && un ? (
              <div data-locked-sid={un}>
                <Banner
                  tone="warning"
                  actions={
                    <Button size="sm" onClick={() => Ra(un)}>
                      前往编辑页
                    </Button>
                  }
                >
                  节点已创建，后续提交将更新该节点并补齐未完成配置，不会重复建档。
                </Banner>
              </div>
            ) : null}
            {j === "basic" ? (
              <div className="flex flex-col gap-4 min-w-0">
                <Card
                  title="基本信息"
                  subtitle="名称、分组、目标系统与出口地址"
                  icon="info"
                >
                  <div className="flex flex-col gap-4 min-w-0">
                    <div className="srv-form-grid-3">
                      <FormField
                        label="服务器名称"
                        htmlFor="srv-name"
                        required
                        labelAction={
                          <SegmentedControl
                            role="group"
                            className="srv-label-segment"
                            ariaLabel="协议徽标"
                            value={value}
                            options={PROTOCOL_OPTIONS}
                            onChange={(protocolBadgeManual) =>
                              Le(
                                protocolBadgeManual === "auto"
                                  ? {
                                      protocolBadgeMode: "auto",
                                      protocolBadgeManual: "none",
                                    }
                                  : {
                                      protocolBadgeMode: "manual",
                                      protocolBadgeManual,
                                    },
                              )
                            }
                          />
                        }
                      >
                        <div className="flex flex-col gap-2 min-w-0">
                          <Input
                            id="srv-name"
                            value={l.name}
                            placeholder="香港专线-01"
                            onChange={(i) =>
                              Le({
                                name: i.target.value,
                              })
                            }
                          />
                          {l.protocolBadgeMode === "auto" ? (
                            <Checkbox
                              className="srv-compact-checkbox"
                              checked={l.domainIpv6}
                              label="域名主机按 IPv6 单栈标记（未上报公网 IP 时生效）"
                              onChange={(domainIpv6) =>
                                Le({
                                  domainIpv6,
                                })
                              }
                            />
                          ) : null}
                        </div>
                      </FormField>
                      <FormField label="节点权限" htmlFor="srv-status">
                        <Select
                          id="srv-status"
                          ariaLabel="节点权限"
                          value={String(l.status)}
                          onChange={(i) =>
                            Le({
                              status: Number(i),
                            })
                          }
                          options={VISIBILITY_OPTIONS}
                        />
                      </FormField>
                      <FormField
                        label="目标系统"
                        labelAction={
                          <span className="srv-label-meta">
                            决定安装与接入方式
                          </span>
                        }
                        hint="Windows 走当前用户安装和 PowerShell 命令；Linux 支持终端命令或 SSH 代装；macOS 用终端命令"
                      >
                        <SegmentedControl
                          role="group"
                          className="srv-full-segment"
                          ariaLabel="目标系统"
                          value={l.installPlatform}
                          options={[
                            {
                              value: "unix",
                              label: "Linux / macOS",
                            },
                            {
                              value: "windows",
                              label: "Windows",
                            },
                          ]}
                          onChange={(installPlatform) => {
                            if (installPlatform === "windows" && !isEdit) {
                              U("windows");
                              runTabTransition("backward", () => D("enroll"));
                              n_2(
                                "Windows 节点不支持经 SSH 自动安装，已切换到一条命令接入（Windows）",
                                "info",
                              );
                              return;
                            }
                            Ze("");
                            Le({
                              installPlatform,
                            });
                          }}
                        />
                      </FormField>
                      <FormField
                        label="地区 / 国家"
                        htmlFor="srv-location-code"
                        labelAction={
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="world"
                            disabled={xn}
                            onClick={() =>
                              void cr({
                                keepAuto: true,
                              })
                            }
                          >
                            {xn ? "识别中…" : "自动识别"}
                          </Button>
                        }
                      >
                        <RegionPicker
                          id="srv-location-code"
                          mode="auto-manual"
                          className="w-full"
                          ariaLabel="地区 / 国家"
                          value={l.locationCode}
                          manual={l.locationManual}
                          autoPending={xn}
                          onManualChange={(locationManual) => {
                            kt(!locationManual);
                            Le({
                              locationManual,
                            });
                          }}
                          onAutoSelect={() => {
                            kt(true);
                            cr({
                              silentWhenNoHost: true,
                              keepAuto: true,
                            });
                          }}
                          onChange={(i) => {
                            const d = i.trim().toUpperCase();
                            kt(false);
                            Le({
                              locationManual: true,
                              locationCode: d,
                              locationNameZh: d ? c_2(d) : "",
                            });
                          }}
                        />
                      </FormField>
                      <FormField
                        label="出口 IP"
                        htmlFor="srv-landed-ip"
                        labelAction={
                          <span className="srv-label-meta">可选</span>
                        }
                        hint="仅中继节点出口与主机地址不同时填写，用于地区识别与 IP 信息查询"
                      >
                        <Input
                          id="srv-landed-ip"
                          value={l.landedIp}
                          placeholder="留空同主机地址"
                          onChange={(i) =>
                            Le({
                              landedIp: i.target.value,
                            })
                          }
                        />
                      </FormField>
                      <FormField
                        label="IPv6 地址"
                        htmlFor="srv-ipv6"
                        labelAction={
                          <span className="srv-label-meta">可选</span>
                        }
                        hint="仅用于记录和展示，不用于 SSH 或 Agent 连接；开启「自动更新 IPv6」后自动同步"
                      >
                        <Input
                          id="srv-ipv6"
                          value={l.ipv6}
                          placeholder="2001:db8::1"
                          onChange={(i) =>
                            Le({
                              ipv6: i.target.value,
                            })
                          }
                        />
                      </FormField>
                    </div>
                    <FormField
                      label="所属分组"
                      labelAction={
                        <span className="srv-label-meta">
                          {"已选 "}
                          {l.groupIds.length}
                          {" 个（至少 1 个）"}
                        </span>
                      }
                    >
                      <div className="flex flex-col gap-2 min-w-0">
                        {we.length > 6 ? (
                          <Input
                            type="search"
                            className="srv-group-search"
                            placeholder="搜索分组…"
                            aria-label="搜索分组"
                            value={pe}
                            onChange={(i) => Ue(i.target.value)}
                          />
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                          {No.map((i) => (
                            <Checkbox
                              className="srv-group-check-pill"
                              checked={l.groupIds.includes(i.id)}
                              label={i.name}
                              onChange={() => V(i.id)}
                              key={i.id}
                            />
                          ))}
                        </div>
                      </div>
                    </FormField>
                    <div className="srv-panel flex flex-wrap items-center gap-4">
                      <FormField
                        label="仅记录模式"
                        layout="inline"
                        hint={
                          isEdit && H?.server?.runtime?.agentVersion
                            ? "这台已经装了 Agent，打开后不会停止监控和掉线通知。只想留账单的，到「高级与通知」把静默设为「一直」（续费提醒照常发）"
                            : "开启后不要求 SSH 凭据与 Agent 接入，仅记录资产和账单"
                        }
                      >
                        <Switch
                          checked={l.recordOnlyMode}
                          label="开启仅记录模式"
                          onChange={(recordOnlyMode) =>
                            Le({
                              recordOnlyMode,
                              recordOnlyManual: recordOnlyMode,
                              ...(recordOnlyMode && !isEdit
                                ? {
                                    apiMode: false,
                                  }
                                : {}),
                            })
                          }
                        />
                      </FormField>
                    </div>
                  </div>
                </Card>
                {l.installPlatform !== "windows" && !l.recordOnlyMode ? (
                  <SshSection
                    mode={mode}
                    sid={sid}
                    values={l.ssh}
                    savedSshTarget={ya}
                    credentialPresence={He}
                    credentialWarning={H?.sshCredentialWarning}
                    localVaultEnabled={localVaultEnabled}
                    hostOptional={
                      isEdit &&
                      (l.apiMode || !!l.apiHost.trim() || !!l.ipv6.trim())
                    }
                    onChange={(i) =>
                      Ve((d) => ({
                        ...d,
                        ssh: {
                          ...d.ssh,
                          ...i,
                        },
                      }))
                    }
                    onCredentialsCleared={() =>
                      ye((i) => ({
                        ...i,
                        hasSavedPassword: false,
                        hasSavedPrivateKey: false,
                        hasSavedPassphrase: false,
                      }))
                    }
                    onFocusPasswordRequired={onFocusPasswordRequired}
                  />
                ) : null}
              </div>
            ) : null}
            {j === "connection" ? (
              <div className="flex flex-col gap-4 min-w-0">
                <Card
                  title="通信模式与连接参数"
                  icon="connect"
                  actions={
                    Kn ? (
                      <Badge tone={Kn.pillTone} dot>
                        {Kn.pillText}
                      </Badge>
                    ) : undefined
                  }
                >
                  <div className="flex flex-col gap-4 min-w-0">
                    {Kn ? (
                      <div
                        className="srv-panel flex flex-col gap-1.5"
                        data-runtime-panel
                      >
                        <div className="srv-runtime-facts">
                          <span>
                            已保存的目标模式：<strong>{Kn.desiredLabel}</strong>
                          </span>
                          <span>
                            节点实际运行：<strong>{Kn.effectiveLabel}</strong>
                          </span>
                          <span>
                            Agent 版本：<strong>{Kn.ver}</strong>
                          </span>
                        </div>
                        {Kn.why ? (
                          <p
                            className="srv-runtime-hint"
                            data-tone="danger"
                            data-passive-error
                          >
                            面板连不上这台节点：{Kn.why}
                          </p>
                        ) : null}
                        <p className="srv-runtime-hint" data-tone={Kn.hintTone}>
                          {Kn.hint}
                        </p>
                        {(() => {
                          const i = Je?.runtimeStatus?.reportServer;
                          const d = i?.rollout;
                          const online =
                            Je?.runtimeStatus?.controlPlane?.connected === true;
                          const connected = trimSlash(i?.connected); // 节点真正连着的，不是设置里填的
                          const wanted = trimSlash(i?.wanted);
                          const target = d?.targetReportServer || "";
                          const failed = !!target && d.status === "failed";
                          const text = target
                            ? failed
                              ? `没切到 ${target}：${d.reason || "连不上新地址"}`
                              : online
                                ? d.reason || `正在切到 ${target}，等节点确认`
                                : `节点离线，连上后自动切到 ${target}；旧地址已经不能用的，要到节点上重新运行安装命令`
                            : connected && wanted && connected !== wanted
                              ? `和设置的上报地址 ${wanted} 不一样，节点还没切过去`
                              : "";
                          return (
                            <>
                              <div
                                className="flex flex-wrap items-center gap-3 text-xs"
                                data-agent-runtime-sublines
                              >
                                {connected ||
                                H?.server?.runtime?.agentVersion ? (
                                  <span className="srv-runtime-hint">
                                    节点现在用的上报地址：
                                    <span className="srv-mono-text">
                                      {connected || "还不清楚，节点连上后显示"}
                                    </span>
                                  </span>
                                ) : null}
                                <span
                                  className="srv-runtime-hint"
                                  data-tone={online ? "success" : "warning"}
                                >
                                  {online ? "轮询：已连通" : "轮询：未连通"}
                                </span>
                              </div>
                              {text ? (
                                <div
                                  className="flex flex-wrap items-center gap-3 text-xs"
                                  data-report-switch-state
                                >
                                  <span
                                    className="srv-runtime-hint"
                                    data-tone={failed ? "danger" : "warning"}
                                  >
                                    {text}
                                  </span>
                                  {target && !failed ? null : (
                                    <button
                                      type="button"
                                      className="srv-text-link"
                                      disabled={wn || Jt}
                                      data-tooltip={
                                        Jt
                                          ? "先保存或撤销没保存的改动"
                                          : undefined
                                      }
                                      onClick={() =>
                                        void switchNow(target || wanted)
                                      }
                                    >
                                      {failed ? "再试一次" : "切换过去"}
                                    </button>
                                  )}
                                  {target ? (
                                    <button
                                      type="button"
                                      className="srv-text-link"
                                      disabled={wn}
                                      onClick={() => void cancelSwitch(failed)}
                                    >
                                      {failed ? "不再提示" : "取消切换"}
                                    </button>
                                  ) : null}
                                </div>
                              ) : null}
                            </>
                          );
                        })()}
                      </div>
                    ) : null}
                    <ChoiceGroup
                      variant="cards"
                      name="srv-comm-mode"
                      ariaLabel="通信模式"
                      value={l.apiMode ? "active" : "passive"}
                      onChange={(i) => {
                        if (i === "active") {
                          const d =
                            isEdit && K && !K.apiMode && !l.reportServer.trim()
                              ? Je?.defaultReportServer || P
                              : "";
                          Le({
                            apiMode: true,
                            recordOnlyMode: false,
                            ...(d
                              ? {
                                  reportServer: d,
                                }
                              : {}),
                          });
                        } else {
                          Le({
                            apiMode: false,
                          });
                        }
                      }}
                      options={API_MODE_OPTIONS}
                    />
                    {isEdit ? null : (
                      <div
                        className="srv-panel flex flex-col gap-1"
                        data-node-mode-help
                      >
                        <p className="srv-muted-note">
                          <strong className="srv-field-label">主动模式</strong>
                          ：被控 Agent
                          主动访问面板上报地址上报监控数据并领取任务，无需放行端口；节点需能访问上报地址，适合无公网地址或位于
                          NAT / 防火墙后的节点。
                        </p>
                        <p className="srv-muted-note">
                          <strong className="srv-field-label">被动模式</strong>
                          ：面板连接节点 API 端口（默认
                          9999）获取监控数据并下发任务，需放行该端口；探针 0.3.8 起数据加密。
                        </p>
                        <p className="srv-muted-note">
                          新增节点的默认模式：一条命令接入为主动模式（可在接入设置中修改），手动
                          / SSH 配置为被动模式。
                        </p>
                      </div>
                    )}
                    <div className="srv-form-grid-2">
                      {isEdit ? (
                        <FormField
                          label="Server ID"
                          htmlFor="srv-sid-readonly"
                          hint="节点唯一标识（只读）"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Input
                              id="srv-sid-readonly"
                              type={Ie ? "text" : "password"}
                              readOnly
                              className="srv-mono-text"
                              value={sid}
                            />
                            <IconButton
                              icon={Ie ? "hide-password" : "show-password"}
                              label={Ie ? "隐藏 Server ID" : "显示 Server ID"}
                              onClick={() => pt((i) => !i)}
                            />
                            <IconButton
                              icon="copy"
                              label="复制 Server ID"
                              onClick={async () => {
                                const i = await copyText(sid);
                                n_2(
                                  i ? "已复制 Server ID" : "复制失败",
                                  i ? "success" : "warning",
                                );
                              }}
                            />
                          </div>
                        </FormField>
                      ) : null}
                      {isEdit ? (
                        <FormField
                          label="通信密钥"
                          htmlFor="srv-api-key"
                          hint={
                            l.apiKeyRotated
                              ? ROTATE_KEY_NOTE
                              : l.apiKey === apiKey
                                ? "已脱敏保存；点击轮换可生成新密钥"
                                : undefined
                          }
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Input
                              id="srv-api-key"
                              type={nt ? "text" : "password"}
                              className="srv-mono-text"
                              value={l.apiKey}
                              placeholder={
                                Pi
                                  ? "已保存，点击轮换或输入新密钥"
                                  : "未配置，点击轮换生成"
                              }
                              onFocus={() => {
                                if (l.apiKey === apiKey) {
                                  Le({
                                    apiKey: "",
                                  });
                                }
                              }}
                              onBlur={() => {
                                if (
                                  !l.apiKey.trim() &&
                                  Pi &&
                                  !l.apiKeyRotated
                                ) {
                                  Le({
                                    apiKey,
                                  });
                                }
                              }}
                              onChange={(i) =>
                                Le({
                                  apiKey: i.target.value,
                                  apiKeyRotated: true,
                                })
                              }
                            />
                            <IconButton
                              icon={nt ? "hide-password" : "show-password"}
                              label={nt ? "隐藏通信密钥" : "显示通信密钥"}
                              onClick={() => {
                                if (!nt && l.apiKey === apiKey) {
                                  n_2(
                                    "当前密钥已脱敏保存，点击「轮换」可生成并查看新密钥",
                                    "info",
                                  );
                                }
                                vn((i) => !i);
                              }}
                            />
                            <IconButton
                              icon="copy"
                              label="复制通信密钥"
                              onClick={() => void Us()}
                            />
                            <Button
                              size="sm"
                              icon="rotate-key"
                              data-tooltip="生成新的通信密钥"
                              loading={rotating}
                              onClick={() => void Bs()}
                            >
                              轮换
                            </Button>
                          </div>
                        </FormField>
                      ) : (
                        <FormField label="通信密钥">
                          <div
                            className="srv-panel srv-muted-note"
                            data-add-api-key-note
                          >
                            安装 Agent
                            时由面板自动签发通信密钥，不用填写；以后可在编辑页轮换。
                          </div>
                        </FormField>
                      )}
                      <FormField
                        label="API 端口"
                        htmlFor="srv-api-port"
                        hint="被动模式下面板连接的 Agent 端口，默认 9999"
                      >
                        <NumberInput
                          id="srv-api-port"
                          min={1}
                          max={65535}
                          value={l.apiPort}
                          onChange={(i) =>
                            Le({
                              apiPort: i.target.value,
                            })
                          }
                        />
                      </FormField>
                      <TrafficDeviceField
                        id="srv-device-input"
                        sid={sid}
                        isEdit={isEdit}
                        value={l.billing.device}
                        saved={K?.billing.device}
                        onChange={(device) =>
                          Ve((d) => ({
                            ...d,
                            billing: {
                              ...d.billing,
                              device,
                            },
                          }))
                        }
                      />
                      {l.apiMode ? null : (
                        <FormField
                          label="被动自定义 API 地址"
                          htmlFor="srv-api-host"
                          labelAction={
                            <span className="srv-label-meta">选填</span>
                          }
                          hint="仅当 Agent 监听地址与 SSH 主机地址不同时填写"
                        >
                          <div className="flex flex-col gap-1.5">
                            <Input
                              id="srv-api-host"
                              value={l.apiHost}
                              placeholder="留空同 SSH 主机地址"
                              onChange={(i) =>
                                Le({
                                  apiHost: i.target.value,
                                })
                              }
                            />
                            {isLocalHost(l.apiHost) ? (
                              <div data-api-host-loopback-warning>
                                <Banner tone="warning">
                                  此地址为
                                  loopback，除非节点与主控同机，否则主控会请求自己
                                </Banner>
                              </div>
                            ) : null}
                          </div>
                        </FormField>
                      )}
                    </div>
                    {isEdit || l.apiMode ? (
                      <div
                        className="srv-panel flex flex-col gap-3"
                        data-agent-report-poll-section
                      >
                        <div className="flex flex-col gap-0.5">
                          <div className="srv-section-title">上报设置</div>
                          <p className="srv-muted-note">
                            {isEdit && !l.apiMode
                              ? "保存后马上下发给节点，一般保持默认"
                              : "保存后马上下发给节点，一般保持默认"}
                          </p>
                        </div>
                        <div className="srv-form-grid-3">
                          <FormField
                            label="上报地址"
                            htmlFor="srv-report-server"
                            hint={
                              l.reportServer.trim()
                                ? "Agent 访问面板的地址：主动模式在这里上报数据，被动模式只用它下载升级包"
                                : `Agent 访问面板的地址：主动模式在这里上报数据，被动模式只用它下载升级包；留空跟随全局默认地址${Je?.defaultReportServer || P ? `（${Je?.defaultReportServer || P}）` : ""}`
                            }
                            labelAction={
                              <Button
                                size="sm"
                                variant="ghost"
                                icon="reset"
                                onClick={() => {
                                  const i =
                                    Je?.defaultReportServer ||
                                    P ||
                                    (typeof location !== "undefined"
                                      ? location.origin
                                      : "");
                                  if (i) {
                                    Qn("reportServer", i);
                                    n_2("已填入默认上报地址", "success");
                                  }
                                }}
                              >
                                填入默认地址
                              </Button>
                            }
                          >
                            <Input
                              id="srv-report-server"
                              value={l.reportServer}
                              placeholder={
                                Je?.defaultReportServer ||
                                P ||
                                "https://example.com"
                              }
                              onChange={(i) =>
                                Qn("reportServer", i.target.value)
                              }
                            />
                          </FormField>
                          <FormField
                            label="上报间隔（秒）"
                            htmlFor="srv-report-interval"
                            hint={
                              isEdit && !l.apiMode
                                ? "1 到 60 秒，越小数据越实时，节点和面板负载越高"
                                : "1 到 60 秒，越小数据越实时，节点和面板负载越高"
                            }
                          >
                            <NumberInput
                              id="srv-report-interval"
                              min={1}
                              max={60}
                              value={l.reportInterval}
                              onChange={(i) =>
                                Qn("reportInterval", i.target.value)
                              }
                            />
                          </FormField>
                          <FormField
                            label="自动升级 Agent"
                            layout="inline"
                            hint={
                              <>
                                {isEdit && Je?.autoUpgradeByNode
                                  ? "这台节点在本机用 nlxa 设过，以节点为准：到节点上运行 sudo nlxa auto-upgrade on 或 off 修改"
                                  : "开启后接受面板自动下发的升级任务，关闭则只执行手动升级"}
                                {l.autoUpgradeEnabled &&
                                Je?.autoUpgradeNote?.text ? (
                                  <span
                                    className="srv-runtime-hint"
                                    data-tone={
                                      Je.autoUpgradeNote.bad
                                        ? "warning"
                                        : undefined
                                    }
                                    style={{
                                      display: "block",
                                    }}
                                    data-auto-upgrade-note
                                  >
                                    {Je.autoUpgradeNote.text}
                                  </span>
                                ) : null}
                              </>
                            }
                          >
                            <Switch
                              checked={l.autoUpgradeEnabled}
                              disabled={isEdit && !!Je?.autoUpgradeByNode}
                              label="启用自动升级 Agent"
                              onChange={(i) => Qn("autoUpgradeEnabled", i)}
                            />
                          </FormField>
                        </div>
                      </div>
                    ) : null}
                    {isEdit ? null : (
                      <div className="srv-panel">
                        <FormField
                          label="允许面板运行脚本"
                          layout="inline"
                          hint="通过 SSH 安装时一并开启节点脚本执行权限"
                        >
                          <Switch
                            checked={l.allowRemoteExec}
                            label="允许面板在这台机器上运行脚本"
                            onChange={(i) =>
                              Le({
                                allowRemoteExec: i,
                              })
                            }
                          />
                        </FormField>
                      </div>
                    )}
                    <div className="srv-panel flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="srv-field-label">
                            动态 IP 自动改写主机地址
                          </div>
                          <p className="srv-muted-note">
                            公网 IP 变更时，自动更新「基本信息」里的 SSH
                            主机地址
                          </p>
                          {l.autoUpdateHostOnReport &&
                          l.ssh.host.trim() &&
                          !/^\d+(\.\d+){3}$/.test(l.ssh.host.trim()) ? (
                            <p className="srv-runtime-hint" data-tone="warning">
                              主机填的是
                              {l.ssh.host.includes(":") ? " IPv6" : "域名"}
                              ，不会改写
                            </p>
                          ) : null}
                        </div>
                        <div className="shrink-0">
                          <Switch
                            checked={l.autoUpdateHostOnReport}
                            label="动态 IP 自动改写主机地址"
                            onChange={(autoUpdateHostOnReport) =>
                              Le({
                                autoUpdateHostOnReport,
                              })
                            }
                          />
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="srv-field-label">自动更新 IPv6</div>
                          <p className="srv-muted-note">
                            公网 IPv6 变更时，自动同步到「基本信息」里的 IPv6
                          </p>
                        </div>
                        <div className="shrink-0">
                          <Switch
                            checked={l.autoUpdateIpv6OnReport}
                            label="自动更新 IPv6"
                            onChange={(autoUpdateIpv6OnReport) =>
                              Le({
                                autoUpdateIpv6OnReport,
                              })
                            }
                          />
                        </div>
                      </div>
                      <p className="srv-muted-note">
                        变更提醒开关：
                        <button
                          type="button"
                          className="srv-text-link"
                          onClick={() =>
                            navigate(
                              "/admin/notification#tasks/builtin/system-notice",
                            )
                          }
                        >
                          通知管理 › 系统提醒
                        </button>
                      </p>
                      {l.apiMode ? null : (
                        <p className="srv-runtime-hint" data-tone="warning">
                          IP
                          会变的机器请用主动模式：被动模式下地址一变，面板就连不上节点，也收不到新地址。要用被动模式，请在「被动自定义
                          API 地址」填一个不会失效的地址
                        </p>
                      )}
                    </div>
                    {isEdit && H?.ddnsPluginActive ? (
                      <div className="srv-panel flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="srv-field-label">
                            域名解析（DDNS）
                          </div>
                          <p className="srv-muted-note">
                            公网 IP 变化时自动更新 Cloudflare A / AAAA 记录
                          </p>
                        </div>
                        <Button
                          size="sm"
                          onClick={() =>
                            navigate("/admin/plugins/nodelux-ddns/pages/main")
                          }
                        >
                          前往 DDNS 管理
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </Card>
                {isEdit ? (
                  <Card title="Agent 安装与维护" icon="tools">
                    <div className="flex flex-col gap-3 min-w-0">
                      <div
                        className={
                          l.installPlatform === "windows"
                            ? "flex flex-col gap-3"
                            : "srv-form-grid-2"
                        }
                      >
                        <div className="srv-panel flex flex-col justify-between gap-3">
                          <div className="flex flex-col gap-1 min-w-0">
                            <div className="srv-field-label">复制安装命令</div>
                            <p className="srv-muted-note">
                              {l.installPlatform === "windows"
                                ? "在节点的 PowerShell 里执行（Windows），沿用已保存配置"
                                : "在节点的终端里执行（Linux / macOS），沿用已保存配置"}
                            </p>
                            {l.installPlatform === "windows" ? (
                              <p
                                className="srv-muted-note"
                                data-windows-install-note
                              >
                                Windows 为当前用户级安装，登录后自动启动
                              </p>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="primary"
                              size="sm"
                              icon="copy"
                              disabled={!!Cn}
                              onClick={() => void p("reinstall-cmd")}
                            >
                              {Jt ? "保存并复制安装命令" : "复制安装命令"}
                            </Button>
                          </div>
                          {ba ? (
                            <div className="flex flex-col gap-1.5">
                              {Ee ? (
                                <span
                                  className="srv-muted-note"
                                  data-reinstall-cmd-expiry
                                >
                                  命令有效期至：{formatAnyTime(Ee)}
                                </span>
                              ) : null}
                              <Textarea
                                readOnly
                                mono
                                rows={3}
                                aria-label="重新安装命令"
                                value={ba}
                              />
                            </div>
                          ) : null}
                        </div>
                        {l.installPlatform !== "windows" ? (
                          <div className="srv-panel flex flex-col justify-between gap-3">
                            <div className="flex flex-col gap-1 min-w-0">
                              <div className="srv-field-label">
                                通过 SSH 由面板代装
                              </div>
                              <p className="srv-muted-note">
                                用已保存的 SSH 登录自动重装（会先保存当前表单）
                              </p>
                            </div>
                            <div>
                              <Button
                                size="sm"
                                icon="deploy"
                                disabled={!!Cn}
                                data-tooltip={
                                  Jt
                                    ? "将先保存当前表单，再通过 SSH 重新安装"
                                    : "需已配置可用 SSH"
                                }
                                onClick={() => void p("reinstall-ssh")}
                              >
                                {Jt ? "保存并 SSH 重新安装" : "SSH 重新安装"}
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                      <div className="srv-panel flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="srv-field-label flex flex-wrap items-center gap-2">
                            升级
                            {agentOutdated ? (
                              <Badge tone="warning">有新版本</Badge>
                            ) : agentStatus.key === "latest" ? (
                              <Badge tone="success">已是最新</Badge>
                            ) : null}
                          </div>
                          <p className="srv-muted-note" data-agent-version-note>
                            {agentOutdated
                              ? `当前 ${displayVersion(currentAgent)}，可升级到 ${displayVersion(latestAgent.data)}。`
                              : agentStatus.key === "latest"
                                ? `当前 ${displayVersion(currentAgent)}。`
                                : ""}
                            优先自动下发升级任务，不通时经 SSH 升级
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant={agentOutdated ? "primary" : "default"}
                          icon="upgrade"
                          disabled={!!Cn}
                          onClick={() => void p("upgrade")}
                        >
                          升级 Agent
                        </Button>
                      </div>
                      <div className="srv-panel flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="srv-field-label">检测</div>
                          <p className="srv-muted-note">
                            检查版本、通道与采集能力
                          </p>
                        </div>
                        <Button
                          size="sm"
                          icon="test"
                          disabled={!!Cn}
                          onClick={() => void p("detect")}
                        >
                          Agent 检测
                        </Button>
                      </div>
                      {l.installPlatform !== "windows" ? (
                        <div className="srv-panel flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div className="srv-field-label">卸载</div>
                            <p className="srv-muted-note">
                              经 SSH 卸载 Agent，保留面板记录与历史数据
                            </p>
                          </div>
                          <Button
                            size="sm"
                            tone="danger"
                            icon="unbind"
                            disabled={!!Cn}
                            onClick={() => void Ne()}
                          >
                            卸载 Agent
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </Card>
                ) : null}
              </div>
            ) : null}
            {j === "billing" ? (
              <BillingFields
                mode={mode}
                sid={sid}
                values={l.billing}
                merchants={Q}
                affClickTotal={H?.server?.aff_click_total || 0}
                savedCalibrationValue={Number(
                  H?.server?.traffic_calibration_value || 0,
                )}
                savedCalibrationDate={Number(
                  H?.server?.traffic_calibration_date || 0,
                )}
                savedTrafficUnitBase={
                  Number(H?.server?.data?.traffic?.unitBase) === 1000
                    ? 1000
                    : 1024
                }
                savedTrafficDirection={H?.server?.traffic_direction || "both"}
                autoRenewRuntime={H?.server?.data?.billing ?? null}
                onServerChanged={reloadSaved}
                onChange={(i) =>
                  Ve((d) => ({
                    ...d,
                    billing: {
                      ...d.billing,
                      ...i,
                    },
                  }))
                }
              />
            ) : null}
            {j === "advanced" ? (
              <div className="flex flex-col gap-4 min-w-0">
                <Card
                  title="通知"
                  subtitle="通知开关与渠道在通知管理中统一设置，此处可快速静默"
                  icon="bell-off"
                  actions={
                    <Button
                      size="sm"
                      icon="external-link"
                      onClick={() => navigate("/admin/notification#tasks")}
                    >
                      在通知管理查看
                    </Button>
                  }
                >
                  {isEdit ? (
                    <div className="flex flex-col gap-2 min-w-0">
                      <div className="srv-panel flex flex-col gap-1.5">
                        <div className="srv-field-label">适用的通知规则</div>
                        <p className="srv-muted-note" data-applicable-rules>
                          {rs}
                        </p>
                      </div>
                      <div className="srv-panel flex flex-col gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div className="srv-field-label">静默</div>
                            <p className="srv-muted-note">
                              {zs.statusText}
                              {" · 静默期间这台不发通知，续费提醒除外"}
                            </p>
                          </div>
                          <div
                            className="ds-segmented"
                            data-size="sm"
                            role="group"
                            aria-label="静默时长"
                          >
                            <button
                              type="button"
                              aria-pressed={!dn && zs.activeMode === "clear"}
                              disabled={muting}
                              onClick={() => {
                                ue({
                                  clear_mute: true,
                                });
                              }}
                            >
                              不静默
                            </button>
                            <button
                              type="button"
                              aria-pressed={false}
                              disabled={muting}
                              onClick={() => {
                                ue({
                                  mute_minutes: 60,
                                });
                              }}
                            >
                              1 小时
                            </button>
                            <button
                              type="button"
                              aria-pressed={false}
                              disabled={muting}
                              onClick={() => {
                                ue({
                                  mute_minutes: 1440,
                                });
                              }}
                            >
                              24 小时
                            </button>
                            <button
                              type="button"
                              aria-pressed={!dn && zs.activeMode === "forever"}
                              disabled={muting}
                              onClick={() => {
                                ue({
                                  muteForever: true,
                                });
                              }}
                            >
                              一直
                            </button>
                            <button
                              type="button"
                              aria-pressed={dn}
                              onClick={() => nn((i) => !i)}
                            >
                              自定义
                            </button>
                          </div>
                        </div>
                        {dn ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <NumberInput
                              id="srv-mute-custom-minutes"
                              min={1}
                              max={525600}
                              className="srv-mini-input-wide"
                              placeholder="如 120"
                              aria-label="自定义静默分钟数"
                              value={qn}
                              onChange={(i) => Da(i.target.value)}
                            />
                            <span className="srv-muted-note">分钟</span>
                            <Button
                              variant="primary"
                              size="sm"
                              loading={muting}
                              onClick={() => void Re()}
                            >
                              应用静默
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="srv-panel flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <label
                          htmlFor="srv-init-mute"
                          className="srv-field-label"
                        >
                          创建后静默（可选）
                        </label>
                        <p className="srv-muted-note">
                          新节点刚接入时状态不稳，可先静默一段时间
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <NumberInput
                          id="srv-init-mute"
                          min={1}
                          className="srv-mini-input-wide"
                          value={l.initialMuteMinutes}
                          placeholder="如 60"
                          aria-label="创建后静默分钟数"
                          onChange={(i) =>
                            Le({
                              initialMuteMinutes: i.target.value,
                            })
                          }
                        />
                        <span className="srv-muted-note">分钟</span>
                      </div>
                    </div>
                  )}
                </Card>
                <Card
                  title="备忘录"
                  subtitle="记录服务器的用途、维护记录和重要信息"
                  icon="file-text"
                >
                  <div className="flex flex-col gap-2 min-w-0">
                    <FormField
                      label="服务器备忘录"
                      htmlFor="srv-notes"
                      labelAction={
                        <span className="srv-label-meta">
                          {"可选，最多 "}
                          {maxLength}
                          {" 字符"}
                        </span>
                      }
                    >
                      <Textarea
                        id="srv-notes"
                        rows={5}
                        mono
                        maxLength={maxLength}
                        value={l.notes}
                        placeholder={`- 服务器用途：Web 应用服务器
- 特殊配置：SSL 证书到期 2026-12-31
- 维护记录：记录内核升级与变更说明
- 联系人：admin@example.com`}
                        onChange={(i) =>
                          Le({
                            notes: i.target.value.slice(0, maxLength),
                          })
                        }
                      />
                    </FormField>
                    <div className="flex items-center justify-between gap-2">
                      <span className="srv-muted-note">支持多行文本</span>
                      <span
                        className="srv-muted-note srv-mono-text"
                        data-memo-counter
                      >
                        {l.notes.length}/{maxLength}
                      </span>
                    </div>
                  </div>
                </Card>
                {isEdit ? (
                  <Card
                    title="允许面板运行脚本"
                    subtitle="定时任务的节点脚本只在这台机器允许时执行。面板能关；要打开，得在节点上运行命令，或存了 SSH 认证后点「经 SSH 打开」"
                    icon="key"
                  >
                    {O ? (
                      <div
                        className="flex flex-wrap items-center justify-between gap-2"
                        data-agent-exec-error
                      >
                        <div className="flex items-center gap-2">
                          <Badge tone="danger">读取失败</Badge>
                          <span className="srv-muted-note">{O}</span>
                        </div>
                        <Button
                          size="sm"
                          icon="refresh"
                          disabled={De}
                          onClick={() => void xe()}
                        >
                          重试
                        </Button>
                      </div>
                    ) : Ge ? (
                      (() => {
                        const i =
                          AGENT_EXEC_STATES[Ge.state] ||
                          AGENT_EXEC_STATES.unknown;
                        const d = Ge.openCommand || "sudo nlxa exec on";
                        return (
                          <div
                            className="flex flex-col gap-2.5 min-w-0"
                            data-agent-exec-card
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone={Ge.pendingOff ? "warning" : i.tone}>
                                {Ge.pendingOff
                                  ? `${i.label}（等待关闭）`
                                  : i.label}
                              </Badge>
                            </div>
                            <p
                              className="srv-muted-note"
                              data-agent-exec-detail
                            >
                              {agentExecDesc(Ge)}
                            </p>
                            {Ge.state === "off" && Ge.openCommand ? (
                              <div
                                className="flex flex-col gap-1.5"
                                data-agent-exec-command-row
                              >
                                <code
                                  className="srv-exec-command"
                                  data-agent-exec-command
                                >
                                  {d}
                                </code>
                              </div>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-2">
                              {Ge.state === "off" && Ge.canUseSsh ? (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  loading={gt}
                                  disabled={gt}
                                  onClick={() => void ze("open-ssh")}
                                >
                                  经 SSH 打开
                                </Button>
                              ) : null}
                              {(Ge.state === "on" || Ge.state === "unknown") &&
                              !Ge.pendingOff ? (
                                <Button
                                  size="sm"
                                  tone="danger"
                                  loading={gt}
                                  disabled={gt}
                                  onClick={() => void ze("disable")}
                                >
                                  远程关闭
                                </Button>
                              ) : null}
                              {Ge.pendingOff ? (
                                <Button
                                  size="sm"
                                  loading={gt}
                                  disabled={gt}
                                  onClick={() => void ze("cancel")}
                                >
                                  取消关闭要求
                                </Button>
                              ) : null}
                              {Ge.state === "off" && Ge.openCommand ? (
                                <Button
                                  size="sm"
                                  icon="copy"
                                  onClick={async () => {
                                    if (await copyText(d)) {
                                      n_2("已复制开启命令", "success");
                                    } else {
                                      Ma({
                                        title: "手动复制脚本开启命令",
                                        content: d,
                                      });
                                    }
                                  }}
                                >
                                  复制本机开启命令
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <span className="srv-muted-note">正在读取开关状态…</span>
                    )}
                  </Card>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </TabPanel>
      {isEdit ? (
        <Card title="危险操作" icon="warning">
          <div
            className="flex flex-wrap items-center justify-between gap-3"
            data-persistent-danger-zone
          >
            <span className="srv-muted-note">
              卸载 Agent 将停止节点监控上报；删除节点会移除关联记录且无法恢复。
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {l.installPlatform !== "windows" ? (
                <Button
                  tone="danger"
                  icon="unbind"
                  disabled={!!Cn}
                  onClick={() => void Ne()}
                >
                  卸载 Agent
                </Button>
              ) : null}
              <Button tone="danger" icon="delete" onClick={() => ha(true)}>
                删除节点
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      {isEdit || R === "manual" ? (
        <div className="srv-form-footer">
          <Button icon="back" onClick={() => void Xn()}>
            {ar}
          </Button>
          <span className="srv-muted-note srv-shortcut-hint">
            Ctrl+S 保存 · Esc 返回
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {!isEdit && l.installPlatform !== "windows" && !l.recordOnlyMode ? (
              <Button
                icon="test-connection"
                disabled={Wt || !l.ssh.host.trim()}
                onClick={() => void Os()}
              >
                {Wt ? "测试中…" : "测试连接"}
              </Button>
            ) : null}
            <Button
              id="save-server-btn"
              data-save-server-btn=""
              variant="primary"
              icon={isEdit || un ? "save" : "add"}
              disabled={wn}
              onClick={() => void ja()}
            >
              {Fs}
            </Button>
          </div>
        </div>
      ) : null}
      {Gt ? (
        <D_2
          title="无法连接新 Agent API 地址"
          onClose={() => $n(null)}
          footer={
            <>
              <Button onClick={() => $n(null)}>返回修改</Button>
              <Button variant="primary" onClick={() => void Ls()}>
                仍然保存
              </Button>
            </>
          }
        >
          <p className="srv-dialog-warn">
            {"当前无法连接 "}
            {Gt.host}:{Gt.port}，保存后节点可能离线。是否继续保存？
          </p>
        </D_2>
      ) : null}
      {Zn ? (
        <D_2
          title="保存并升级 Agent？"
          onClose={() => m(null)}
          footer={
            <>
              <Button onClick={() => m(null)}>取消</Button>
              <Button variant="primary" onClick={() => void W()}>
                保存并升级
              </Button>
            </>
          }
        >
          <p className="srv-dialog-warn">
            检测到未保存的连接配置改动（{Zn.changedLabels.join("、")}
            ）。升级前需先保存这些配置，确保升级通道与目标参数一致。
          </p>
        </D_2>
      ) : null}
      {X ? (
        <D_2
          title="确认切换在线节点上报地址？"
          onClose={() => Ce(null)}
          footer={
            <>
              <Button onClick={() => Ce(null)}>取消</Button>
              <Button variant="primary" disabled={wn} onClick={() => void Is()}>
                确认切换上报地址
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-2">
            <p className="srv-muted-note">
              节点当前在线，确认后将先保存其他表单改动，再向节点下发上报地址切换指令。节点会先校验新地址连通性；若新地址不可达，将自动保留原地址。
            </p>
            <div className="srv-panel flex flex-col gap-1.5">
              <div>
                <span className="srv-muted-note">原上报地址：</span>
                <span className="srv-mono-text">{X.currentReportServer}</span>
              </div>
              <div>
                <span className="srv-muted-note">新上报地址：</span>
                <span className="srv-mono-text">{X.nextReportServer}</span>
              </div>
            </div>
          </div>
        </D_2>
      ) : null}
      {ce ? (
        <D_2
          title="上报地址切换进度"
          onClose={() => {
            Oe(null);
            backToForm();
          }}
          footer={
            <>
              {ce.status === "pending" || ce.status === "timeout" ? (
                <Button onClick={() => void or(ce.target, Date.now())}>
                  刷新状态
                </Button>
              ) : null}
              <Button
                variant="primary"
                onClick={() => {
                  Oe(null);
                  backToForm();
                }}
              >
                完成
              </Button>
            </>
          }
        >
          <div
            className="flex flex-col gap-2"
            data-rollout-watch-status={ce.status}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                tone={
                  ce.status === "done"
                    ? "success"
                    : ce.status === "failed"
                      ? "danger"
                      : "warning"
                }
                dot
              >
                {ce.status === "pending"
                  ? "等待切换"
                  : ce.status === "done"
                    ? "已切换"
                    : ce.status === "failed"
                      ? "保留原地址"
                      : "等待超时"}
              </Badge>
              <span className="srv-mono-text">{ce.target}</span>
            </div>
            <p className="srv-muted-note">{ce.reason}</p>
            {ce.status === "failed" ? (
              <p className="srv-muted-note">
                当前保留原地址：
                <span className="srv-mono-text">{ce.previous}</span>
              </p>
            ) : null}
          </div>
        </D_2>
      ) : null}
      {dt ? (
        <D_2
          title="上报地址已保存，节点现在离线"
          onClose={() => {
            Tt(null);
            backToForm();
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  Tt(null);
                  backToForm();
                }}
              >
                留在编辑页
              </Button>
              <Button variant="primary" onClick={Ot}>
                {ar}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-2" data-offline-report-switch>
            <p className="srv-muted-note">
              目标上报地址已保存为{" "}
              <span className="srv-mono-text">{dt.nextReportServer}</span>
              。节点连上后会自动切换；旧地址已经不能用的，要到节点上运行下面的命令重新安装，历史数据不受影响。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                icon="copy"
                disabled={dt.copying}
                onClick={() => void as("unix")}
              >
                复制 Linux / macOS 恢复命令
              </Button>
              <Button
                size="sm"
                icon="copy"
                disabled={dt.copying}
                onClick={() => void as("windows")}
              >
                复制 Windows 恢复命令
              </Button>
            </div>
            <p className="srv-muted-note">{dt.statusText}</p>
            {dt.command ? (
              <Textarea
                readOnly
                mono
                rows={3}
                aria-label="离线节点上报地址恢复命令"
                value={dt.command}
              />
            ) : null}
          </div>
        </D_2>
      ) : null}
      {le ? (
        <D_2
          title={
            le.stage === "issues"
              ? "节点已创建（部分后续配置失败）"
              : le.stage === "online"
                ? "Agent 已安装，节点已上线"
                : le.stage === "verifying"
                  ? "正在核验节点上线"
                  : le.stage === "installing"
                    ? "正在通过 SSH 安装 Agent"
                    : "服务器已添加"
          }
          description={
            le.stage === "installing" || le.stage === "verifying"
              ? "安装可能需要几分钟，关闭不会中断后台安装"
              : undefined
          }
          onClose={() => void G("close")}
          footer={
            le.stage === "issues" ? (
              <>
                <Button onClick={() => ht(null)}>留在本页</Button>
                {le.sid ? (
                  <Button variant="primary" onClick={() => Ra(le.sid)}>
                    前往编辑页修复
                  </Button>
                ) : null}
              </>
            ) : le.stage === "confirm_install" ? (
              <>
                <Button
                  onClick={() => {
                    ht(null);
                    Ot();
                  }}
                >
                  暂不安装，返回列表
                </Button>
                <Button onClick={() => Ra(le.sid)}>前往编辑页</Button>
                <Button variant="primary" onClick={() => void Mr()}>
                  立即 SSH 安装
                </Button>
              </>
            ) : le.stage === "install_failed" ? (
              <>
                {le.installLog ? (
                  <Button
                    icon="copy"
                    onClick={async () => {
                      const i = await copyText(le.installLog);
                      n_2(
                        i ? "已复制日志" : "复制失败",
                        i ? "success" : "warning",
                      );
                    }}
                  >
                    复制日志
                  </Button>
                ) : null}
                <Button onClick={() => Ra(le.sid)}>前往编辑页</Button>
                <Button variant="primary" onClick={() => void Mr()}>
                  重试 SSH 安装
                </Button>
              </>
            ) : (
              <>
                {le.installLog ? (
                  <Button
                    icon="copy"
                    onClick={async () => {
                      const i = await copyText(le.installLog);
                      n_2(
                        i ? "已复制日志" : "复制失败",
                        i ? "success" : "warning",
                      );
                    }}
                  >
                    复制日志
                  </Button>
                ) : null}
                {le.sid ? (
                  <Button onClick={() => void G("edit")}>前往编辑页</Button>
                ) : null}
                <Button variant="primary" onClick={() => void G("list")}>
                  返回服务器列表
                </Button>
              </>
            )
          }
        >
          <div
            className="flex flex-col gap-2"
            data-post-create-stage={le.stage}
          >
            <p className="srv-muted-note">{le.statusText}</p>
            {le.stage === "issues" && le.failures.length > 0 ? (
              <div className="flex flex-col gap-2">
                {le.failures.map((i) => (
                  <div
                    className="srv-panel flex flex-wrap items-center justify-between gap-2"
                    key={i.key}
                  >
                    <div>
                      <div className="srv-field-label">{i.label}失败</div>
                      <p className="srv-muted-note">{i.message}</p>
                    </div>
                    <Button
                      size="sm"
                      disabled={i.retrying}
                      onClick={() => void qa(i.key)}
                    >
                      {i.retrying ? "重试中…" : "重试"}
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
            {le.stage === "confirm_install" ? (
              <div className="srv-panel flex flex-col gap-2">
                <div className="srv-muted-note">
                  {"节点 "}
                  <strong>{le.name}</strong>（
                  {le.desiredMode === "active" ? "主动模式" : "被动模式"}
                  ）已建档完成，
                  {le.installAuthSource === "vault"
                    ? "将使用本地保险箱中的 SSH 凭据远程安装 Agent。"
                    : le.installAuthSource === "onetime"
                      ? "未保存 SSH 凭据，可通过一次性 SSH 认证远程安装 Agent。"
                      : "将使用已保存的 SSH 凭据远程安装 Agent。"}
                </div>
                <Checkbox
                  checked={le.allowRemoteExec}
                  label="允许面板在这台机器上运行脚本"
                  onChange={(i) =>
                    ht((d) => {
                      if (d) {
                        return {
                          ...d,
                          allowRemoteExec: i,
                        };
                      }
                      return null;
                    })
                  }
                />
              </div>
            ) : null}
            {le.installLog ? (
              <pre
                ref={Nn}
                className="srv-log-pre"
                data-post-create-install-log
                aria-label="SSH 安装输出"
              >
                {Nt}
              </pre>
            ) : null}
          </div>
        </D_2>
      ) : null}
      <DeleteServersDialog
        targets={deleteTargets}
        requireNameConfirm
        onClose={() => ha(false)}
        onDeleted={Ot}
      />
      <TagsDrawer
        server={va ? xo : null}
        onClose={() => Pa(false)}
        onChanged={(tags) =>
          // 只换标签，表单里还没保存的修改保留
          ke(
            (i) =>
              i && {
                ...i,
                server: {
                  ...i.server,
                  data: {
                    ...i.server.data,
                    tags,
                  },
                },
              },
          )
        }
      />
      <CapabilityDialog
        open={Fn.open}
        serverName={l.name || sid}
        loading={Fn.loading}
        error={Fn.error}
        result={Fn.result}
        onClose={() =>
          An((i) => ({
            ...i,
            open: false,
          }))
        }
        onRecheck={() => void p("detect")}
      />
      <InstallProgressDrawer
        state={Oa}
        onClose={() => {
          Rt.current += 1;
          yt(null);
        }}
        onRetry={
          aa === "reinstall"
            ? () => void p("reinstall-ssh")
            : aa === "uninstall"
              ? () => Ne()
              : undefined
        }
      />
      <UninstallConfirm
        open={ra}
        serverName={l.name || sid}
        onCancel={() => za(false)}
        onConfirm={() => {
          za(false);
          x();
        }}
      />
      <ManualCommandDialog
        title={mn?.title || "手动复制命令"}
        content={mn?.content || null}
        onClose={() => Ma(null)}
      />
      {dialogs}
      <ModeSwitchDialog
        open={!!$e}
        fromMode={$e?.fromMode || "active"}
        toMode={$e?.toMode || "passive"}
        loading={!!$e?.loading}
        result={$e?.result || null}
        reinstallCommand={$e?.reinstallCommand || ""}
        onClose={() => Qt(null)}
        onRecheck={() => void _()}
        onSshUpgrade={
          l.installPlatform !== "windows"
            ? () => {
                p("reinstall-ssh", {
                  skipSave: true,
                });
              }
            : undefined
        }
        onCopyReinstallCmd={async () => {
          try {
            const i = await createEnrollment({
              targetSid: sid,
            });
            const reinstallCommand = buildInstallCommand({
              platform: l.installPlatform,
              token: i.token,
              panelUrl:
                i.panelUrl ||
                P ||
                (typeof location !== "undefined" ? location.origin : ""),
              mode: i.communicationMode === "passive" ? "passive" : "active",
              port: Number(i.agentPort) > 0 ? Number(i.agentPort) : 9999,
              installScriptUrl: se,
            });
            Qt((w) => {
              if (w) {
                return {
                  ...w,
                  reinstallCommand,
                };
              }
              return null;
            });
            const u = await copyText(reinstallCommand);
            n_2(
              u ? "已复制更新命令" : "已生成更新命令",
              u ? "success" : "warning",
            );
          } catch (error) {
            const d = d_2(error, "生成更新命令", {
              method: "POST",
            });
            if (d.message) {
              n_2(d.message, "error");
            }
          }
        }}
      />
      {jn ? (
        <D_2
          title="离开当前页面？"
          onClose={() => {
            Pt(false);
            const Se_current = Se.current;
            Se.current = null;
            Se_current?.(false);
          }}
          footer={
            <>
              <Button
                onClick={() => {
                  Pt(false);
                  const Se_current = Se.current;
                  Se.current = null;
                  Se_current?.(false);
                }}
              >
                继续编辑
              </Button>
              <Button
                tone="danger"
                onClick={() => {
                  if (_n && typeof localStorage !== "undefined") {
                    try {
                      localStorage.setItem(
                        LEAVE_SNOOZE_KEY,
                        String(Date.now() + LEAVE_SNOOZE_MS),
                      );
                    } catch {}
                  }
                  Pt(false);
                  const Se_current = Se.current;
                  Se.current = null;
                  Se_current?.(true);
                }}
              >
                放弃修改并返回
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3" data-leave-guard-dialog>
            <p className="srv-dialog-warn">
              当前表单有尚未保存的修改，离开后这些修改将丢失。
            </p>
            <Checkbox checked={_n} label="30 天内不再提醒" onChange={Y} />
          </div>
        </D_2>
      ) : null}
      {dialog}
    </div>
  );
}
const ACTIVE_PROBES_TAB = "active-probes";
function ActiveProbesTab({ onMutated, onRowsLoaded }) {
  const n = useQuery(async (E) => (await fetchActiveProbes(E)).servers, [], {
    keepPrevious: true,
    cacheKey: "servers:active-probes:status",
    staleTimeMs: 15000,
  });
  const s = n.data ?? [];
  const { loading, error } = n;
  const [c, b] = useState("");
  const [h, N] = useState(undefined);
  const [S, M] = useState("desc");
  const [B, R] = useState(() => readPageSize(ACTIVE_PROBES_TAB, 20));
  const [D, ne] = useState(1);
  const U = useQuery((E) => fetchProbeStrategy(E), [], {
    keepPrevious: true,
    cacheKey: "servers:active-probes:strategy",
    staleTimeMs: 15000,
  });
  const [j, Z] = useState(false);
  const [z, A] = useState(() => U.data ?? null);
  const [J, $] = useState(false);
  const [Ae, we] = useState("");
  const _e = useRef(onRowsLoaded);
  _e.current = onRowsLoaded;
  const { confirm, dialog } = useConfirm();
  const se = U.error ? "error" : U.data ? "ready" : "loading";
  // 数据刚到、本地副本还没填上的那一下也算加载中，不能当成读取失败
  const y = se === "loading" || (se === "ready" && !z);
  const P = useEmerge(y);
  const U_error = U.error;
  useEffect(() => {
    if (n.data) {
      _e.current?.(n.data);
    }
  }, [n.data]);
  useEffect(() => {
    if (U.error) {
      A(null);
      Z(false);
    } else if (U.data) {
      A(U.data);
    }
  }, [U.data, U.error]);
  const n_reload = n.reload;
  const U_reload = U.reload;
  const H = useMemo(() => {
    const E = c.trim().toLowerCase();
    const ae = E
      ? s.filter((Ue) =>
          [
            Ue.name,
            Ue.region,
            Ue.agentVersion || "",
            Ue.sid,
            Object.keys(Ue.queueByType || {}).join(" "),
          ]
            .join(" ")
            .toLowerCase()
            .includes(E),
        )
      : s;
    if (!h) {
      return ae;
    }
    const pe = S === "asc" ? 1 : -1;
    return [...ae].sort((Ue, Ie) => {
      switch (h) {
        case "name":
          return (
            (Ue.name || Ue.sid).localeCompare(Ie.name || Ie.sid, "zh-CN") * pe
          );
        case "online":
          return ((Ue.online ? 1 : 0) - (Ie.online ? 1 : 0)) * pe;
        case "queue": {
          const pt = Number(Ue.queueCount) || 0;
          const nt = Number(Ie.queueCount) || 0;
          if (pt !== nt) {
            return (pt - nt) * pe;
          }
          return (
            ((pollQueueStatus(Ue).healthy ? 0 : 1) -
              (pollQueueStatus(Ie).healthy ? 0 : 1)) *
            pe
          );
        }
        case "report": {
          const pt = Number(Ue.lastReportTime) || 0;
          const nt = Number(Ie.lastReportTime) || 0;
          if (!pt && !nt) {
            return 0;
          }
          if (pt) {
            if (nt) {
              return (pt - nt) * pe;
            }
            return -1;
          }
          return 1;
        }
        case "poll": {
          const pt = Number(Ue.lastPollAt) || 0;
          const nt = Number(Ie.lastPollAt) || 0;
          if (!pt && !nt) {
            return 0;
          }
          if (pt) {
            if (nt) {
              return (pt - nt) * pe;
            }
            return -1;
          }
          return 1;
        }
        default:
          return 0;
      }
    });
  }, [s, c, h, S]);
  const ke = B === "all" ? Math.max(1, H.length) : B;
  const He = Math.max(1, Math.ceil(H.length / ke));
  const ye = Math.min(D, He);
  const rows = useMemo(() => {
    const E = (ye - 1) * ke;
    return H.slice(E, E + ke);
  }, [H, ye, ke]);
  useEffect(() => {
    ne(1);
  }, [c, B, h, S]);
  const onSort = useCallback(
    (E) => {
      const ae = E;
      if (h === ae) {
        M((pe) => {
          if (pe === "asc") {
            return "desc";
          }
          return "asc";
        });
      } else {
        N(ae);
        M(ae === "name" ? "asc" : "desc");
      }
    },
    [h],
  );
  const K = async (E) => {
    if (!J) {
      $(true);
      try {
        const ae = await runWithToast(
          () =>
            saveProbeStrategy({
              reportServer: E.reportServer.trim(),
              reportInterval: Math.max(
                1,
                Math.trunc(Number(E.reportInterval) || 2),
              ),
              autoUpgradeEnabled: E.autoUpgradeEnabled,
            }),
          {
            action: "保存全局策略",
          },
        );
        if (ae.ok) {
          const pe =
            trimSlash(U.data?.reportServer) !==
            trimSlash(ae.value?.reportServer);
          n_2(
            pe
              ? "已保存。默认上报地址只对新装的节点生效，已有的节点请到服务器列表点「批量操作」，用「批量改组 / 配置」切换"
              : "已保存全局主动模式策略",
            pe ? "warning" : "success",
          );
          U.setData(ae.value);
          A(ae.value);
        }
      } finally {
        $(false);
      }
    }
  };
  const Pe = () => {
    if (!(J || se !== "ready" || !z)) {
      K(z);
    }
  };
  const Ye = async (E) => {
    if (!(
      Ae ||
      !(await confirm({
        title: `切换「${E.name}」为被动模式？`,
        message:
          "面板不能远程让节点开端口：保存后还要登录这台服务器运行 sudo nlxa mode passive <端口>（Windows、macOS 和用普通账号装的没有这条命令，复制安装命令重新运行一次），并在防火墙放行这个端口（建议只放行面板的 IP）。没运行之前，节点仍按主动模式上报。",
        confirmLabel: "切换为被动模式",
      }))
    )) {
      we(E.sid);
      try {
        const ae = await runWithToast(
          () =>
            saveAgentConfig(E.sid, {
              desiredMode: "passive",
            }),
          {
            action: "切换被动模式",
          },
        );
        if (ae.ok) {
          n_2(
            ae.value?.hasNlxa === false
              ? `已保存。请复制安装命令，到「${E.name}」上重新运行一次，运行后才会切换`
              : `已保存。请到「${E.name}」上运行 sudo nlxa mode passive ${Number(ae.value?.port) || 9999}，运行后才会切换`,
            "warning",
          );
          onMutated?.();
          await n_reload();
        }
      } finally {
        we("");
      }
    }
  };
  const it = async (E) => {
    if (!Ae) {
      we(E.sid);
      try {
        const ae = await runWithToast(() => upgradeAgent(E.sid), {
          action: "升级 Agent",
        });
        if (ae.ok) {
          n_2(ae.value.message, ae.value.ok ? "success" : "warning");
          await n_reload();
        }
      } finally {
        we("");
      }
    }
  };
  const Je = useMemo(() => {
    if (error) {
      return (
        d_2(error, "刷新主动模式节点状态", {
          read: true,
          object: "主动模式节点状态",
        }).message || "刷新主动模式节点状态失败，当前显示为上次读取结果"
      );
    }
    return "";
  }, [error]);
  const columns = useMemo(
    () => [
      {
        key: "name",
        title: "节点",
        sortable: true,
        mobileLabel: "节点",
        mobilePrimary: true,
        render: (E) => {
          const ae = E.name || E.sid;
          const pe = displayVersion(E.agentVersion);
          const Ue = [pe, `上报 ${relativeTime(E.lastReportTime)}`]
            .filter(Boolean)
            .join(" · ");
          const tooltip = `版本 ${pe || "—"} · 最近上报 ${formatAnyTime(E.lastReportTime)} · 最近领任务 ${formatAnyTime(E.lastPollAt)}`;
          return (
            <div className="flex flex-col min-w-0">
              <TruncatedText text={ae} className="srv-name-text" />
              {E.region ? (
                <TruncatedText text={E.region} className="srv-sub-text" />
              ) : null}
              <TruncatedText
                text={Ue}
                tooltip={tooltip}
                className="srv-sub-text admin-show-below-md"
              />
            </div>
          );
        },
      },
      {
        key: "version",
        title: "版本",
        width: "120px",
        ellipsis: true,
        hideBelow: "md",
        mobileLabel: "版本",
        render: (E) => {
          const ae = displayVersion(E.agentVersion);
          return (
            <TruncatedText
              text={ae || "—"}
              tooltip={E.agentVersion ? E.agentVersion : undefined}
              className="srv-mono-text"
            />
          );
        },
      },
      {
        key: "online",
        title: "在线",
        width: "76px",
        sortable: true,
        nowrap: true,
        mobileLabel: "在线",
        render: (E) => (
          <Badge tone={E.online ? "success" : "danger"} dot>
            {E.online ? "在线" : "离线"}
          </Badge>
        ),
      },
      {
        key: "queue",
        title: "队列 / 健康",
        width: "136px",
        sortable: true,
        mobileLabel: "队列 / 健康",
        render: (E) => {
          const ae = pollQueueStatus(E);
          const pe = Object.entries(E.queueByType || {})
            .filter(([, Ue]) => Number(Ue) > 0)
            .sort(([Ue], [Ie]) => Ue.localeCompare(Ie));
          return (
            <div className="flex flex-col gap-1 items-start">
              <Badge tone={ae.healthy ? "success" : "warning"}>
                {ae.label}
              </Badge>
              {pe.length > 0 ? (
                <div
                  className="flex flex-wrap gap-1"
                  aria-label="按任务类型队列分布"
                >
                  {pe.map(([Ue, Ie]) => (
                    <span className="srv-queue-type-chip" key={Ue}>
                      {Ue}:{Ie}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        key: "report",
        title: "最近上报",
        width: "96px",
        sortable: true,
        nowrap: true,
        hideBelow: "md",
        mobileLabel: "最近上报",
        render: (E) => {
          const ae = formatAnyTime(E.lastReportTime);
          return (
            <span
              className={ae !== "—" ? "admin-tip-target" : undefined}
              tabIndex={ae !== "—" ? 0 : undefined}
              data-tooltip={ae !== "—" ? ae : undefined}
            >
              {relativeTime(E.lastReportTime)}
            </span>
          );
        },
      },
      {
        key: "poll",
        title: "最近领任务",
        width: "104px",
        sortable: true,
        nowrap: true,
        hideBelow: "md",
        mobileLabel: "最近领任务",
        render: (E) => {
          const ae = formatAnyTime(E.lastPollAt);
          return (
            <span
              className={ae !== "—" ? "admin-tip-target" : undefined}
              tabIndex={ae !== "—" ? 0 : undefined}
              data-tooltip={ae !== "—" ? ae : undefined}
            >
              {relativeTime(E.lastPollAt)}
            </span>
          );
        },
      },
      {
        key: "actions",
        title: "操作",
        width: "196px",
        align: "right",
        nowrap: true,
        mobileLabel: "操作",
        render: (E) => (
          <div className="flex items-center justify-end flex-nowrap gap-1">
            <Button
              size="sm"
              onClick={() =>
                navigate(`/admin/servers/${encodeURIComponent(E.sid)}`)
              }
            >
              编辑
            </Button>
            <Button
              size="sm"
              disabled={Ae === E.sid}
              onClick={() => void it(E)}
            >
              升级
            </Button>
            <Button
              size="sm"
              disabled={Ae === E.sid}
              onClick={() => void Ye(E)}
            >
              转被动
            </Button>
          </div>
        ),
      },
    ],
    [Ae],
  );
  return (
    <div className="flex flex-col gap-4">
      <Card
        title="全局上报与轮询策略"
        subtitle="主动模式固定开启上报与轮询；没单独设置的节点跟着用这里的上报间隔和自动升级，默认上报地址只对新装的节点生效"
        icon="adjust"
        actions={
          se === "ready" && z && !U.loading ? (
            <>
              <Button
                size="sm"
                icon={j ? "collapse" : "expand"}
                aria-expanded={j}
                onClick={() => Z((E) => !E)}
              >
                {j ? "收起设置" : "展开设置"}
              </Button>
              {j ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon="save"
                  loading={J}
                  onClick={Pe}
                >
                  {J ? "正在保存…" : "保存策略"}
                </Button>
              ) : null}
            </>
          ) : null
        }
      >
        {y ? (
          <div
            className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-theme-secondary"
            aria-busy="true"
            data-strategy-loading="true"
          >
            <span className="inline-flex items-center">
              上报间隔：
              <span
                className="ds-skel-inline srv-strategy-skel"
                style={{
                  width: "36px",
                }}
                aria-hidden="true"
              />
            </span>
            <span className="inline-flex items-center">
              轮询间隔：
              <span
                className="ds-skel-inline srv-strategy-skel"
                style={{
                  width: "36px",
                }}
                aria-hidden="true"
              />
            </span>
            <span className="inline-flex items-center">
              单次上限：
              <span
                className="ds-skel-inline srv-strategy-skel"
                style={{
                  width: "40px",
                }}
                aria-hidden="true"
              />
            </span>
            <span className="inline-flex items-center">
              自动升级：
              <span
                className="ds-skel-inline srv-strategy-skel"
                style={{
                  width: "36px",
                }}
                aria-hidden="true"
              />
            </span>
            <span className="inline-flex items-center">
              上报地址：
              <span
                className="ds-skel-inline srv-strategy-skel"
                style={{
                  width: "88px",
                }}
                aria-hidden="true"
              />
            </span>
          </div>
        ) : se === "error" || !z ? (
          <R_2
            error={U_error}
            fallbackTitle="全局主动模式策略读取失败"
            onRetry={() =>
              void U_reload({
                reset: true,
              })
            }
          />
        ) : j ? (
          <div className="admin-form-grid">
            <FormField
              label="默认上报地址"
              htmlFor="ap-report-server"
              hint={
                z.enrollReportServer
                  ? `「接入设置」里填了 ${z.enrollReportServer}，安装命令用的是那个地址，这里填的不生效`
                  : "只对新装的节点生效；已有的节点请到服务器列表点「批量操作」，用「批量改组 / 配置」切换"
              }
            >
              <Input
                id="ap-report-server"
                value={z.reportServer}
                placeholder="https://example.com"
                onChange={(E) =>
                  A(
                    (ae) =>
                      ae && {
                        ...ae,
                        reportServer: E.target.value,
                      },
                  )
                }
              />
            </FormField>
            <FormField
              label="上报间隔（秒，1 到 60）"
              htmlFor="ap-report-interval"
            >
              <NumberInput
                id="ap-report-interval"
                min={1}
                max={60}
                value={z.reportInterval}
                onChange={(E) =>
                  A(
                    (ae) =>
                      ae && {
                        ...ae,
                        reportInterval: E.target.value,
                      },
                  )
                }
              />
            </FormField>
            <FormField label="自动升级" layout="inline">
              <Switch
                checked={z.autoUpgradeEnabled}
                label="启用主动节点自动升级"
                onChange={(autoUpgradeEnabled) =>
                  A(
                    (ae) =>
                      ae && {
                        ...ae,
                        autoUpgradeEnabled,
                      },
                  )
                }
              />
            </FormField>
          </div>
        ) : (
          <div
            className={`flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-theme-secondary${P ? " ds-value-emerge" : ""}`}
          >
            <span>上报间隔：{z.reportInterval}s</span>
            <span>自动升级：{z.autoUpgradeEnabled ? "开" : "关"}</span>
            <span>
              默认上报地址：
              {z.enrollReportServer
                ? `${z.enrollReportServer}（接入设置里填的）`
                : z.reportServer || "当前站点"}
            </span>
          </div>
        )}
      </Card>
      <Card padded={false}>
        <div className="srv-toolbar-wrap">
          <ListToolbar
            search={c}
            onSearchChange={b}
            searchPlaceholder="搜索主动节点名称、地区、版本或任务类型"
            searchAriaLabel="搜索主动模式节点"
            actions={
              <Button
                size="sm"
                icon="refresh"
                disabled={loading}
                onClick={() => void n_reload()}
              >
                刷新
              </Button>
            }
          />
          {error && s.length > 0 ? (
            <Banner
              tone="warning"
              actions={
                <Button
                  size="sm"
                  icon="refresh"
                  disabled={loading}
                  onClick={() => void n_reload()}
                >
                  重试
                </Button>
              }
            >
              {Je}（当前保留上次读取结果）
            </Banner>
          ) : null}
        </div>
        <DataTable
          layout="fixed"
          rows={rows}
          columns={columns}
          rowKey={(E) => E.sid}
          rowProps={(E) => ({
            "data-probe-sid": E.sid,
          })}
          sortKey={h}
          sortDir={S}
          onSort={onSort}
          loading={loading && n.data === undefined}
          error={error && s.length === 0 ? Je : undefined}
          errorTitle="主动模式节点加载失败"
          onRetry={() => void n_reload()}
          empty={{
            title: s.length === 0 ? "暂无主动模式节点" : "无匹配的主动模式节点",
            action:
              s.length === 0
                ? {
                    label: "添加服务器",
                    onClick: () => navigate("/admin/servers/add"),
                  }
                : {
                    label: "清空搜索",
                    onClick: () => b(""),
                  },
          }}
        />
        {H.length > 0 ? (
          <Pagination
            totalItems={H.length}
            currentPage={ye}
            pageSize={B}
            ariaLabel="主动模式节点分页"
            onPageChange={ne}
            onPageSizeChange={(E) => {
              R(E);
              savePageSize(ACTIVE_PROBES_TAB, E);
              ne(1);
            }}
          />
        ) : null}
      </Card>
      {dialog}
    </div>
  );
}
const UPGRADE_SKIP_REASONS = {
  disabled: "节点已停用",
  windows: "Windows 节点需手动更新",
  offline: "离线且无可用 SSH",
  latest: "已是最新版本",
  unknown: "当前版本未知",
};
const UPGRADE_STATE_TONES = {
  confirmed: "success",
  queued: "info",
  skipped: "warning",
  failed: "danger",
  pending: "neutral",
  running: "neutral",
};
function hasSshAuth(t) {
  if (
    !String(t.host || t.ipv6 || "").trim() ||
    !String(t.username || "").trim()
  ) {
    return false;
  }
  const t_sshAuthState = t.sshAuthState;
  return !!(
    t_sshAuthState?.hasSavedPassword ||
    (t_sshAuthState?.hasSavedPrivateKey &&
      t_sshAuthState.privateKeyStatus !== "failed")
  );
}
function upgradeStepText(t, message, n, s, o) {
  const f = n && s ? `v${n} → v${s}，` : s ? `目标 v${s}，` : "";
  switch (t) {
    case "queue_success":
      return {
        stage: "queued",
        badgeText: "等待入队",
        detail: `${f}${message || "已下发任务，待版本回报"}`,
        needsManualCmd: false,
      };
    case "ssh_success":
      return {
        stage: "confirmed",
        badgeText: "已确认",
        detail: o
          ? `${f}已确认 v${normalizeVersion(o) || o}`
          : `${f}${message || "SSH 升级成功"}`,
        needsManualCmd: false,
      };
    case "other_success":
      return {
        stage: "confirmed",
        badgeText: "已确认",
        detail: `${f}${message || "升级完成"}`,
        needsManualCmd: false,
      };
    case "skip_latest":
      return {
        stage: "skipped",
        badgeText: "跳过",
        detail: n ? `当前 v${n}，已是最新版本` : "已是最新版本",
        needsManualCmd: false,
      };
    case "skip_no_ssh":
      return {
        stage: "skipped",
        badgeText: "跳过 · 需手动更新",
        detail: message || "无可用 SSH，请复制更新命令手动升级",
        needsManualCmd: true,
      };
    case "ssh_verify_failed":
      return {
        stage: "failed",
        badgeText: "失败",
        detail: `${f}SSH 已执行，但未确认到目标版本`,
        needsManualCmd: true,
      };
    default:
      return {
        stage: "failed",
        badgeText: "失败",
        detail: message || "升级失败",
        needsManualCmd: true,
      };
  }
}
function BatchUpgradeDrawer({
  open,
  scopeLabel,
  targets,
  installScriptUrl,
  defaultReportServer,
  onClose,
  onCompleted,
}) {
  const [b, h] = useState("checking");
  const [N, S] = useState("");
  const [M, B] = useState("");
  const [R, D] = useState([]);
  const [ne, U] = useState([]);
  const [j, Z] = useState([]);
  const [z, A] = useState("");
  const J = useRef(0);
  const $ = useCallback(async () => {
    const T = ++J.current;
    h("checking");
    S("");
    D([]);
    U([]);
    Z([]);
    try {
      const [se, y, P] = await Promise.all([
        fetchLatestAgentVersion(),
        fetchOnlineStatus().catch(() => null),
        fetchActiveProbes().catch(() => null),
      ]);
      if (T !== J.current) {
        return;
      }
      const targetVersion = normalizeVersion(se);
      if (!targetVersion) {
        S("最新 Agent 版本号格式无效，暂不执行批量升级");
        h("check_error");
        return;
      }
      const ee = new Map();
      for (const ke of P?.servers ?? []) {
        if (ke.sid && ke.agentVersion) {
          ee.set(ke.sid, ke.agentVersion);
        }
      }
      const de = [];
      const H = [];
      for (const server of targets) {
        const He = y?.[server.sid];
        const ye = He
          ? He.online === true ||
            (typeof He.stat === "object" &&
              He.stat !== null &&
              !He.stat.offline)
          : server.isOnline;
        const currentVersion = normalizeVersion(
          ee.get(server.sid) || server.agentVersion || "",
        );
        const Ve = hasSshAuth(server);
        let skipReason;
        if (server.status === 0) {
          skipReason = "disabled";
        } else if (
          server.installProfile?.platform === "windows" &&
          (!ye || compareVersions(currentVersion, "0.3.5") === -1)
        ) {
          skipReason = "windows"; // 离线的、0.3.5 以前装的，要到那台机器上重装
        } else if (!ye && !Ve) {
          skipReason = "offline";
        } else if (!currentVersion) {
          skipReason = "unknown";
        } else {
          const Ye = compareVersions(currentVersion, targetVersion);
          if (Ye === null) {
            skipReason = "unknown";
          } else if (Ye >= 0) {
            skipReason = "latest";
          }
        }
        const Pe = {
          server,
          currentVersion,
          targetVersion,
          viaSshOffline: !ye && Ve && !skipReason,
          skipReason,
        };
        (skipReason ? H : de).push(Pe);
      }
      B(targetVersion);
      D(de);
      U(H);
      h("confirm");
    } catch (error) {
      if (T !== J.current) {
        return;
      }
      const y = d_2(error, "核查最新 Agent 版本", {
        read: true,
        object: "最新 Agent 版本",
      });
      S(y.message || "无法获取最新 Agent 版本，暂不执行批量升级");
      h("check_error");
    }
  }, [targets]);
  useEffect(() => {
    if (!open) {
      J.current += 1;
      return;
    }
    $();
  }, [open, $]);
  const F = useMemo(() => {
    const T = {
      disabled: 0,
      windows: 0,
      offline: 0,
      latest: 0,
      unknown: 0,
    };
    for (const se of ne) {
      if (se.skipReason) {
        T[se.skipReason] += 1;
      }
    }
    return T;
  }, [ne]);
  const ge = useMemo(() => {
    const T = {
      queued: 0,
      confirmed: 0,
      skipped: 0,
      failed: 0,
      pending: 0,
    };
    for (const se of j) {
      if (se.stage === "queued") {
        T.queued += 1;
      } else if (se.stage === "confirmed") {
        T.confirmed += 1;
      } else if (se.stage === "skipped") {
        T.skipped += 1;
      } else if (se.stage === "failed") {
        T.failed += 1;
      } else {
        T.pending += 1;
      }
    }
    return T;
  }, [j]);
  const Ae = async () => {
    if (b !== "confirm" || R.length === 0) {
      return;
    }
    const J_current = J.current;
    Z(
      R.map((P) => ({
        sid: P.server.sid,
        name: P.server.name,
        server: P.server,
        currentVersion: P.currentVersion,
        targetVersion: P.targetVersion,
        stage: "pending",
        badgeText: "等待执行",
        detail: `v${P.currentVersion} → v${P.targetVersion}`,
        needsManualCmd: false,
      })),
    );
    h("running");
    let se = 0;
    const y = async () => {
      while (se < R.length) {
        if (J_current !== J.current) {
          return;
        }
        const P = R[se++];
        const I = P.server.sid;
        Z((ee) =>
          ee.map((de) => {
            if (de.sid === I) {
              return {
                ...de,
                stage: "running",
                badgeText: "升级中…",
              };
            }
            return de;
          }),
        );
        try {
          const ee = await upgradeAgent(I);
          if (J_current !== J.current) {
            return;
          }
          const de = ee.resultUnknown // 可能还在升级，不能说失败
            ? {
                stage: "queued",
                badgeText: ee.ok ? "等待重新连上" : "结果未知",
                detail: ee.message || "稍后刷新查看版本",
                needsManualCmd: false,
              }
            : upgradeStepText(
                upgradeMethodText(ee),
                ee.message,
                normalizeVersion(ee.details?.currentVersion) ||
                  P.currentVersion,
                normalizeVersion(ee.details?.targetVersion) || P.targetVersion,
                ee.details?.verification?.confirmedVersion,
              );
          Z((H) =>
            H.map((ke) => {
              if (ke.sid === I) {
                return {
                  ...ke,
                  ...de,
                };
              }
              return ke;
            }),
          );
        } catch (error) {
          if (J_current !== J.current) {
            return;
          }
          const de = d_2(error, "升级 Agent", {
            method: "POST",
          });
          Z((H) =>
            H.map((ke) => {
              if (ke.sid === I) {
                return de.kind === "unknown"
                  ? {
                      ...ke,
                      stage: "queued",
                      badgeText: "结果未知",
                      detail: de.message || "稍后刷新查看版本",
                      needsManualCmd: false,
                    }
                  : {
                      ...ke,
                      stage: "failed",
                      badgeText: "失败",
                      detail: de.message || "升级失败",
                      needsManualCmd: true,
                    };
              }
              return ke;
            }),
          );
        }
      }
    };
    await Promise.all(
      Array.from(
        {
          length: Math.min(3, R.length),
        },
        () => y(),
      ),
    );
    if (J_current === J.current) {
      h("done");
      onCompleted();
    }
  };
  const we = async (server) => {
    if (!z) {
      A(server.sid);
      try {
        await runWithToast(
          async () => {
            const se = await createEnrollment({
              targetSid: server.sid,
            });
            const y = buildInstallCommand({
              platform:
                server.installProfile?.platform === "windows"
                  ? "windows"
                  : "unix",
              token: se.token,
              panelUrl: se.panelUrl || defaultReportServer || location.origin,
              mode:
                se.communicationMode || (server.apiMode ? "active" : "passive"),
              port: se.agentPort || 9999,
              installScriptUrl,
            });
            const P = await copyText(y);
            n_2(
              P
                ? `已复制「${server.name}」手动更新命令`
                : "复制失败，可在编辑页查看更新命令",
              P ? "success" : "warning",
            );
          },
          {
            action: "生成手动更新命令",
          },
        );
      } finally {
        A("");
      }
    }
  };
  if (!open) {
    return null;
  }
  const busy = b === "checking" || b === "running";
  const Q = {
    checking: "正在核查可升级节点",
    check_error: "无法核查 Agent 版本",
    confirm: `确认批量升级 Agent（${scopeLabel}）`,
    running: "正在批量升级 Agent",
    done: "批量升级结果",
  };
  return (
    <D_2
      title={Q[b]}
      size="wide"
      busy={busy}
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      footer={
        b === "check_error" ? (
          <>
            <Button onClick={onClose}>取消</Button>
            <Button variant="primary" icon="refresh" onClick={() => void $()}>
              重试核查
            </Button>
          </>
        ) : b === "confirm" ? (
          <>
            <Button onClick={onClose}>取消</Button>
            <Button
              variant="primary"
              icon="upgrade"
              disabled={R.length === 0}
              onClick={() => void Ae()}
            >
              确认升级（{R.length}
              {" 台）"}
            </Button>
          </>
        ) : b === "checking" ? (
          <Button onClick={onClose}>取消</Button>
        ) : (
          <Button
            variant="primary"
            disabled={b === "running"}
            onClick={onClose}
          >
            关闭
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3.5">
        {b === "checking" ? (
          <>
            <p className="srv-muted-note">
              正在核查「{scopeLabel}
              {"」（共 "}
              {targets.length}
              {" 台）的在线状态与最新 Agent 版本…"}
            </p>
            <CA_3 count={3} />
          </>
        ) : b === "check_error" ? (
          <Banner tone="warning">
            <div className="flex flex-col gap-1">
              <strong>{N}</strong>
              <span>
                为防止向全库或版本未知节点误发升级任务，已中止本次批量升级。请先重试获取最新版本。
              </span>
            </div>
          </Banner>
        ) : b === "confirm" ? (
          <>
            <div className="srv-panel flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="info">
                  {scopeLabel}
                  {"：共 "}
                  {targets.length}
                  {" 台"}
                </Badge>
                <Badge tone="accent">目标版本 v{M}</Badge>
                <Badge tone="success">
                  {"拟升级 "}
                  {R.length}
                  {" 台"}
                </Badge>
                <Badge tone="neutral">
                  {"将跳过 "}
                  {ne.length}
                  {" 台"}
                </Badge>
              </div>
              <p className="srv-muted-note">
                在线的直接升级，离线的用保存的 SSH
                重装；两样都不行的，结果里会给出手动升级命令。
              </p>
            </div>
            {R.length > 0 ? (
              <div className="srv-impact-box">
                <div className="srv-impact-title">
                  拟升级节点（{R.length}
                  {" 台）"}
                </div>
                <div className="srv-upgrade-list">
                  {R.map((T) => (
                    <div className="srv-upgrade-item" key={T.server.sid}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="srv-name-text">{T.server.name}</span>
                        {T.viaSshOffline ? (
                          <Badge tone="info">离线 · SSH 升级</Badge>
                        ) : null}
                      </div>
                      <span className="srv-mono-text">
                        {displayVersion(T.currentVersion)}
                        {" → v"}
                        {T.targetVersion}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="srv-dialog-warn">
                {scopeLabel}中没有符合条件的待升级节点。
              </p>
            )}
            {ne.length > 0 ? (
              <div className="srv-impact-box">
                <div className="srv-impact-title">
                  将跳过节点（{ne.length}
                  {" 台"}
                  {F.latest ? ` · 已最新 ${F.latest}` : ""}
                  {F.offline ? ` · 离线无 SSH ${F.offline}` : ""}
                  {F.unknown ? ` · 版本未知 ${F.unknown}` : ""}
                  {F.windows ? ` · Windows ${F.windows}` : ""}
                  {F.disabled ? ` · 停用 ${F.disabled}` : ""}）
                </div>
                <div className="srv-upgrade-list">
                  {ne.map((T) => (
                    <div className="srv-upgrade-item" key={T.server.sid}>
                      <div className="flex flex-col min-w-0">
                        <span className="srv-name-text">{T.server.name}</span>
                        <span className="srv-sub-text">
                          {T.currentVersion
                            ? `当前 v${T.currentVersion}`
                            : "当前版本未知"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            T.skipReason === "latest" ? "neutral" : "warning"
                          }
                        >
                          {T.skipReason
                            ? UPGRADE_SKIP_REASONS[T.skipReason]
                            : "跳过"}
                        </Badge>
                        {T.skipReason === "windows" ||
                        T.skipReason === "offline" ? (
                          <Button
                            size="sm"
                            icon="copy"
                            disabled={z === T.server.sid}
                            onClick={() => void we(T.server)}
                          >
                            复制更新命令
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {ge.queued > 0 ? (
                <Badge tone="info">
                  {"等待确认 "}
                  {ge.queued}
                  {" 台"}
                </Badge>
              ) : null}
              {ge.confirmed > 0 ? (
                <Badge tone="success">
                  {"已确认 "}
                  {ge.confirmed}
                  {" 台"}
                </Badge>
              ) : null}
              {ge.skipped > 0 ? (
                <Badge tone="warning">
                  {"跳过 "}
                  {ge.skipped}
                  {" 台"}
                </Badge>
              ) : null}
              {ge.failed > 0 ? (
                <Badge tone="danger">
                  {"失败 "}
                  {ge.failed}
                  {" 台"}
                </Badge>
              ) : null}
              {ne.length > 0 ? (
                <Badge tone="neutral">
                  {"升级前已跳过 "}
                  {ne.length}
                  {" 台"}
                </Badge>
              ) : null}
            </div>
            <div className="srv-upgrade-list">
              {j.map((T) => (
                <div className="srv-upgrade-item" key={T.sid}>
                  <div className="flex flex-col min-w-0">
                    <span className="srv-name-text">{T.name}</span>
                    <span className="srv-sub-text">{T.detail}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={UPGRADE_STATE_TONES[T.stage]}>
                      {T.badgeText}
                    </Badge>
                    {T.needsManualCmd ? (
                      <Button
                        size="sm"
                        icon="copy"
                        disabled={z === T.sid}
                        onClick={() => void we(T.server)}
                      >
                        {z === T.sid ? "生成中…" : "手动更新命令"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </D_2>
  );
}
const EMPTY_BULK_EDIT = {
  applyGroups: false,
  selectedGroups: [],
  sshPort: "",
  expireDate: "",
  price: "",
  currency: "",
  customCurrency: "",
  manualRate: "",
  cycle: "",
  periodDays: "",
  autoRenew: "",
  graceDays: "",
  offlineAsNoRenew: "",
  trafficUnitBase: "",
  agentReportServer: "",
  agentReportInterval: "",
  agentAutoUpgrade: "",
  notifyMute: "",
};
const TRI_STATE_OPTIONS = [
  {
    value: "",
    label: "留空不修改",
  },
  {
    value: "true",
    label: "开启",
  },
  {
    value: "false",
    label: "关闭",
  },
];
function BulkEditDrawer({ open, targets, groups, onClose, onSaved }) {
  const [c, b] = useState(EMPTY_BULK_EDIT);
  const [h, N] = useState(null);
  const [S, M] = useState(false);
  const { confirm, dialog } = useConfirm();
  const [D, ne] = useState(false);
  const [U, j] = useState(false);
  const [Z, z] = useState(null);
  const A = (y) =>
    b((P) => ({
      ...P,
      ...y,
    }));
  const J = useMemo(() => targets.map((y) => y.sid).join(","), [targets]);
  const $ = useMemo(
    () => new Map(targets.map((y) => [y.sid, y.name || y.sid])),
    [targets],
  );
  const F = useMemo(() => new Map(groups.map((y) => [y.id, y.name])), [groups]);
  useEffect(() => {
    if (open) {
      b(EMPTY_BULK_EDIT);
      N(null);
      M(false);
      ne(false);
      j(false);
      z(null);
    }
  }, [open, J]);
  const ge = useMemo(() => {
    if (c.currency === "CUSTOM") {
      const y = c.customCurrency.trim().toUpperCase();
      if (/^[A-Z]{3,5}$/.test(y)) {
        return y;
      }
      return "";
    }
    return c.currency;
  }, [c.currency, c.customCurrency]);
  useEffect(() => {
    if (!open || !ge || ge === "CNY") {
      N(null);
      M(false);
      ne(false);
      return;
    }
    const abortController = new AbortController();
    M(true);
    ne(false);
    fetchExchangeRate(ge, abortController.signal)
      .then((P) => {
        N(P.rate);
        ne(false);
      })
      .catch((P) => {
        if (P?.name !== "AbortError") {
          N(null);
          ne(true);
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          M(false);
        }
      });
    return () => abortController.abort();
  }, [open, ge]);
  const Ae = (y) =>
    b((P) => ({
      ...P,
      selectedGroups: P.selectedGroups.includes(y)
        ? P.selectedGroups.filter((I) => I !== y)
        : [...P.selectedGroups, y],
    }));
  const we = useMemo(() => {
    const y = [];
    if (c.applyGroups) {
      const P = c.selectedGroups.map((I) => F.get(I) || I);
      y.push(
        P.length > 0
          ? `所属分组 → ${P.join("、")}`
          : "所属分组（尚未勾选分组）",
      );
    }
    if (c.sshPort.trim()) {
      y.push(`SSH 端口 → ${c.sshPort.trim()}`);
    }
    if (c.trafficUnitBase === "1000" || c.trafficUnitBase === "1024") {
      y.push(`流量单位进制 → 1 TB = ${c.trafficUnitBase} GB`);
    }
    if (c.expireDate.trim()) {
      y.push(`到期日期 → ${c.expireDate.trim()}`);
    }
    if (c.price.trim()) {
      y.push(`价格 → ${c.price.trim()}`);
    }
    if (c.currency === "CUSTOM") {
      y.push(
        `币种 → ${c.customCurrency.trim().toUpperCase() || "自定义（待填写）"}`,
      );
    } else if (c.currency) {
      y.push(`币种 → ${c.currency}`);
    }
    if (c.currency && c.currency !== "CNY" && c.manualRate.trim()) {
      y.push(`手动汇率 → ${c.manualRate.trim()} CNY`);
    }
    if (c.cycle) {
      const P =
        BILLING_CYCLES.find((I) => I.value === c.cycle)?.label || c.cycle;
      y.push(
        c.cycle === "custom" && c.periodDays.trim()
          ? `账单周期 → ${P}（${c.periodDays.trim()} 天）`
          : `账单周期 → ${P}`,
      );
    }
    if (c.autoRenew === "true" || c.autoRenew === "false") {
      y.push(`自动续期 → ${c.autoRenew === "true" ? "开启" : "关闭"}`);
    }
    if (c.graceDays.trim()) {
      y.push(`宽限天数 → ${c.graceDays.trim()} 天`);
    }
    if (c.offlineAsNoRenew === "true" || c.offlineAsNoRenew === "false") {
      y.push(
        `离线视为未续期 → ${c.offlineAsNoRenew === "true" ? "开启" : "关闭"}`,
      );
    }
    if (c.agentReportServer.trim()) {
      y.push(`上报地址 → ${c.agentReportServer.trim()}`);
    }
    if (c.agentReportInterval.trim()) {
      y.push(`上报间隔 → ${c.agentReportInterval.trim()} 秒`);
    }
    if (c.agentAutoUpgrade === "true" || c.agentAutoUpgrade === "false") {
      y.push(`自动升级 → ${c.agentAutoUpgrade === "true" ? "开启" : "关闭"}`);
    }
    if (c.notifyMute) {
      const P = {
        clear: "取消静默",
        forever: "一直静默",
        60: "静默 1 小时",
        1440: "静默 24 小时",
      };
      y.push(`通知静默 → ${P[c.notifyMute] || c.notifyMute}`);
    }
    return y;
  }, [c, F]);
  const _e = async () => {
    if (U || targets.length === 0) {
      return;
    }
    const y = {};
    const P = (ye) => {
      n_2(ye, "warning");
      return null;
    };
    if (c.applyGroups) {
      if (c.selectedGroups.length === 0) {
        return void P("选择至少一个分组");
      }
      y.groupIds = c.selectedGroups;
    }
    if (c.sshPort.trim()) {
      const ye = Number(c.sshPort);
      if (!Number.isInteger(ye) || ye < 1 || ye > 65535) {
        return void P("SSH 端口范围 1–65535");
      }
      y.sshPort = ye;
    }
    if (c.trafficUnitBase === "1000" || c.trafficUnitBase === "1024") {
      y.trafficUnitBase = Number(c.trafficUnitBase);
    }
    if (c.expireDate.trim()) {
      y.expireDate = c.expireDate.trim();
    }
    if (c.price.trim()) {
      const ye = Number(c.price);
      if (!Number.isFinite(ye) || ye < 0) {
        return void P("价格不能为负数");
      }
      y.price = ye;
    }
    if (c.currency === "CUSTOM") {
      const ye = c.customCurrency.trim().toUpperCase();
      if (!/^[A-Z]{3,5}$/.test(ye)) {
        return void P("自定义币种需为 3–5 位字母");
      }
      y.currency = ye;
    } else {
      if (c.currency) {
        y.currency = c.currency;
      }
    }
    if (c.currency && c.currency !== "CNY" && c.manualRate.trim()) {
      const ye = Number(c.manualRate);
      if (!Number.isFinite(ye) || ye <= 0) {
        return void P("手动汇率需大于 0");
      }
      y.manualRateCNY = ye;
    }
    if (c.cycle) {
      y.cycle = c.cycle;
    }
    if (c.cycle === "custom") {
      if (!c.periodDays.trim()) {
        return void P("账单周期选「自定义」时要填天数");
      }
      const ye = Number(c.periodDays);
      if (!Number.isInteger(ye) || ye < 1 || ye > 3650) {
        return void P("自定义周期天数范围 1–3650");
      }
      y.periodDays = ye;
    }
    if (c.autoRenew === "true" || c.autoRenew === "false") {
      y.autoRenew = c.autoRenew === "true";
    }
    if (c.graceDays.trim()) {
      const ye = Number(c.graceDays);
      if (!Number.isInteger(ye) || ye < 0 || ye > 14) {
        return void P("宽限天数范围 0–14");
      }
      y.graceDays = ye;
    }
    if (c.offlineAsNoRenew === "true" || c.offlineAsNoRenew === "false") {
      y.offlineAsNoRenew = c.offlineAsNoRenew === "true";
    }
    if (c.agentReportServer.trim()) {
      y.agentReportServer = c.agentReportServer.trim();
    }
    const I = [
      [
        c.agentReportInterval,
        "agentReportInterval",
        "上报间隔需为大于等于 1 的整数",
      ],
    ];
    for (const [ye, l, Ve] of I) {
      if (ye.trim()) {
        const K = Number(ye);
        if (!Number.isInteger(K) || K < 1) {
          return void P(Ve);
        }
        y[l] = K;
      }
    }
    if (c.agentAutoUpgrade === "true" || c.agentAutoUpgrade === "false") {
      y.agentAutoUpgradeEnabled = c.agentAutoUpgrade === "true";
    }
    const ee = Object.keys(y).length > 0;
    if (!ee && !c.notifyMute) {
      return void P("填写至少一项要修改的字段");
    }
    const de = targets.map((ye) => ye.sid);
    j(true);
    const H = {};
    let ke = false;
    let succeededSids = [];
    try {
      if (ee) {
        try {
          const Pe = await bulkEditServers(de, y);
          const failures = (Pe.results || [])
            .filter((it) => !it.success)
            .map((it) => ({
              sid: it.sid,
              name: $.get(it.sid) || it.sid,
              message: it.message || it.errorCode || "更新失败",
            }));
          if (Array.isArray(Pe.results) && Pe.results.length > 0) {
            succeededSids = Pe.results
              .filter((it) => it.success)
              .map((it) => it.sid);
          } else if (Pe.failedCount === 0 && Pe.successCount > 0) {
            succeededSids = de;
          }
          H.config = {
            total: Pe.total,
            successCount: Pe.successCount,
            failedCount: Pe.failedCount,
            offlineSwitch: Pe.offlineSwitch,
            failures,
            message:
              Pe.message ||
              (Pe.failedCount === 0
                ? `已更新 ${Pe.successCount} 个节点`
                : Pe.successCount === 0
                  ? `${Pe.failedCount} 个节点更新失败`
                  : `已更新 ${Pe.successCount} 个节点，${Pe.failedCount} 个失败`),
          };
          if (Pe.successCount > 0) {
            ke = true;
          }
        } catch (error) {
          const Ye = d_2(error, "批量更新配置", {
            method: "POST",
            overrides: {
              unknown: "未收到结果，节点可能已部分修改，请刷新列表确认",
            },
          });
          H.configError = Ye.message || "批量更新配置失败";
        }
      }
      if (c.notifyMute) {
        const Pe =
          c.notifyMute === "clear"
            ? {
                clear_mute: true,
              }
            : c.notifyMute === "forever"
              ? {
                  muteForever: true,
                }
              : {
                  mute_minutes: Number(c.notifyMute),
                };
        try {
          const Ye = await bulkUpdateNotifySettings(de, Pe);
          H.notify = {
            ok: true,
            total: Ye.total,
            message: Ye.message || `已更新 ${Ye.total} 个节点的通知静默`,
          };
          ke = true;
        } catch (error) {
          const it = d_2(error, "批量更新通知静默", {
            method: "POST",
          });
          H.notify = {
            ok: false,
            total: 0,
            message: it.message || "批量更新通知静默失败",
          };
        }
      }
      const ye =
        !!H.configError ||
        !!(H.config && H.config.failedCount > 0 && H.config.successCount === 0);
      const l = !!(
        H.config &&
        H.config.failedCount > 0 &&
        H.config.successCount > 0
      );
      const Ve = !!(H.notify && !H.notify.ok);
      if (ye && (!H.notify || Ve)) {
        n_2(
          H.configError ||
            H.config?.message ||
            H.notify?.message ||
            "批量编辑失败",
          "error",
        );
      } else if (ye || l || Ve) {
        const Pe = [];
        if (H.config) {
          Pe.push(
            `配置成功 ${H.config.successCount} / 失败 ${H.config.failedCount}`,
          );
        } else if (H.configError) {
          Pe.push(H.configError);
        }
        if (H.notify) {
          Pe.push(
            H.notify.ok
              ? "通知静默已应用"
              : H.notify.message,
          );
        }
        n_2(Pe.join("；"), "warning");
      } else {
        const Pe = [];
        if (H.config) {
          Pe.push(H.config.message);
        }
        if (H.notify) {
          Pe.push(H.notify.message);
        }
        n_2(
          Pe.join("；") || `已批量更新 ${de.length} 个节点`,
          H.config?.offlineSwitch > 0 ? "warning" : "success",
        );
      }
      if (ke && !(ye || l || Ve)) {
        onSaved({
          succeededSids,
          patch: y,
          notifyUpdated: !!H.notify?.ok,
          hasFailures: false,
        });
        onClose();
      } else {
        z(H);
        if (ke) {
          onSaved({
            succeededSids,
            patch: y,
            notifyUpdated: !!H.notify?.ok,
            hasFailures: true,
          });
        }
      }
    } finally {
      j(false);
    }
  };
  const Q = useMemo(() => {
    if (!ge || ge === "CNY") {
      return null;
    }
    const y = Number(c.manualRate);
    const isManual = c.manualRate.trim() !== "" && Number.isFinite(y) && y > 0;
    const I = isManual ? y : h;
    const ee = Number(c.price);
    const de = c.price.trim() !== "" && Number.isFinite(ee) && ee >= 0;
    return {
      code: ge,
      rate: I,
      isManual,
      cnyAmount: de && I ? ee * I : null,
    };
  }, [ge, c.manualRate, h, c.price]);
  const T = async () => {
    const y = Z?.config?.failures || [];
    if (!y.length) {
      return;
    }
    const P = await copyText(
      y.map((I) => `${I.name}: ${I.message}`).join(`
`),
    );
    n_2(P ? "已复制失败明细" : "复制失败", P ? "success" : "warning");
  };
  const se = async () => {
    if (!(
      U ||
      (we.length > 0 &&
        !Z &&
        !(await confirm({
          title: "放弃未保存的批量修改？",
          message: `当前已填写 ${we.length} 项待修改字段，关闭后不会保存。`,
          confirmLabel: "放弃修改",
          cancelLabel: "继续编辑",
          tone: "danger",
        })))
    )) {
      onClose();
    }
  };
  return (
    <>
      <Drawer
        open={open}
        title={Z ? "批量编辑结果" : `批量编辑（${targets.length} 个节点）`}
        description={
          Z ? "核对配置更新与通知静默的执行结果" : "留空字段保持原值不变"
        }
        size="wide"
        busy={U}
        dirty={we.length > 0 && !Z}
        discardTitle="放弃未保存的批量修改？"
        discardMessage={`当前已填写 ${we.length} 项待修改字段，关闭后不会保存。`}
        registerRouteGuard={false}
        onClose={onClose}
        footer={
          Z ? (
            <Button variant="primary" onClick={onClose}>
              关闭
            </Button>
          ) : (
            <>
              <Button disabled={U} onClick={() => void se()}>
                取消
              </Button>
              <Button
                variant="primary"
                icon="save"
                loading={U}
                onClick={() => void _e()}
              >
                {U ? "正在保存…" : "保存"}
              </Button>
            </>
          )
        }
      >
        {Z ? (
          <div
            className="flex flex-col gap-4"
            role="region"
            aria-label="批量编辑结果明细"
          >
            {Z.config ? (
              <section className="srv-panel flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="srv-section-title">节点配置更新</span>
                  <Badge
                    tone={
                      Z.config.failedCount === 0
                        ? "success"
                        : Z.config.successCount === 0
                          ? "danger"
                          : "warning"
                    }
                  >
                    {"成功 "}
                    {Z.config.successCount}
                    {" / 失败 "}
                    {Z.config.failedCount}
                  </Badge>
                </div>
                <p className="srv-dialog-warn">{Z.config.message}</p>
                {Z.config.failures.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="srv-field-label">失败节点明细</span>
                      <Button size="sm" icon="copy" onClick={() => void T()}>
                        复制失败明细
                      </Button>
                    </div>
                    <div className="srv-upgrade-list">
                      {Z.config.failures.map((y) => (
                        <div className="srv-upgrade-item" key={y.sid}>
                          <span className="srv-name-text">{y.name}</span>
                          <Badge tone="danger">{y.message}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>
            ) : null}
            {Z.configError ? (
              <section className="srv-panel flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="srv-section-title">节点配置更新</span>
                  <Badge tone="danger">请求失败</Badge>
                </div>
                <p className="srv-dialog-warn">{Z.configError}</p>
              </section>
            ) : null}
            {Z.notify ? (
              <section className="srv-panel flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="srv-section-title">通知静默设置</span>
                  <Badge tone={Z.notify.ok ? "success" : "danger"}>
                    {Z.notify.ok ? `已应用 ${Z.notify.total} 台` : "失败"}
                  </Badge>
                </div>
                <p className="srv-dialog-warn">{Z.notify.message}</p>
              </section>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <section className="srv-impact-box">
              <div className="srv-impact-title">
                本次锁定目标（{targets.length}
                {" 台）"}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {targets.slice(0, 12).map((y) => (
                  <Badge tone="neutral" key={y.sid}>
                    {y.name}
                  </Badge>
                ))}
                {targets.length > 12 ? (
                  <Badge tone="neutral">
                    +{targets.length - 12}
                    {" 台"}
                  </Badge>
                ) : null}
              </div>
            </section>
            <section className="srv-panel">
              <Checkbox
                checked={c.applyGroups}
                label="替换所属分组"
                onChange={(applyGroups) =>
                  A({
                    applyGroups,
                  })
                }
              />
              {c.applyGroups ? (
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {groups.map((y) => (
                    <Checkbox
                      className="srv-group-check-pill"
                      checked={c.selectedGroups.includes(y.id)}
                      label={y.name}
                      onChange={() => Ae(y.id)}
                      key={y.id}
                    />
                  ))}
                </div>
              ) : null}
            </section>
            <div className="admin-form-grid">
              <FormField
                label="SSH 端口"
                htmlFor="bulk-ssh-port"
                hint="保存了 SSH 密码的节点不会被改端口，需在节点编辑页修改并重新填写密码"
              >
                <NumberInput
                  id="bulk-ssh-port"
                  min={1}
                  max={65535}
                  value={c.sshPort}
                  placeholder="留空不修改"
                  onChange={(y) =>
                    A({
                      sshPort: y.target.value,
                    })
                  }
                />
              </FormField>
              <FormField
                label="流量单位进制"
                htmlFor="bulk-traffic-unit"
                hint="商家按 1000 换算流量时选 1000；已填配额数字不变"
              >
                <Select
                  id="bulk-traffic-unit"
                  ariaLabel="流量单位进制"
                  value={c.trafficUnitBase}
                  onChange={(trafficUnitBase) =>
                    A({
                      trafficUnitBase,
                    })
                  }
                  options={[
                    {
                      value: "",
                      label: "留空不修改",
                    },
                    {
                      value: "1024",
                      label: "1 TB = 1024 GB",
                    },
                    {
                      value: "1000",
                      label: "1 TB = 1000 GB",
                    },
                  ]}
                />
              </FormField>
              {
                <>
                  <FormField label="到期日期" htmlFor="bulk-expire-date">
                    <DateInput
                      id="bulk-expire-date"
                      ariaLabel="到期日期"
                      value={c.expireDate}
                      timeZoneOffsetMinutes={480}
                      onChange={(y) =>
                        A({
                          expireDate: y,
                        })
                      }
                    />
                  </FormField>
                  <FormField label="价格" htmlFor="bulk-price">
                    <NumberInput
                      id="bulk-price"
                      min={0}
                      step="0.01"
                      value={c.price}
                      placeholder="留空不修改"
                      onChange={(y) =>
                        A({
                          price: y.target.value,
                        })
                      }
                    />
                  </FormField>
                  <FormField label="币种" htmlFor="bulk-currency">
                    <Select
                      id="bulk-currency"
                      ariaLabel="币种"
                      value={c.currency}
                      onChange={(y) =>
                        A({
                          currency: y,
                        })
                      }
                      options={[
                        {
                          value: "",
                          label: "留空不修改",
                        },
                        ...CURRENCIES.map((y) => ({
                          value: y.code,
                          label: y.label,
                        })),
                        {
                          value: "CUSTOM",
                          label: "自定义币种",
                        },
                      ]}
                    />
                  </FormField>
                  {c.currency === "CUSTOM" ? (
                    <FormField
                      label="自定义币种代码"
                      htmlFor="bulk-currency-custom"
                    >
                      <Input
                        id="bulk-currency-custom"
                        maxLength={5}
                        value={c.customCurrency}
                        placeholder="AUD"
                        onChange={(y) =>
                          A({
                            customCurrency: y.target.value,
                          })
                        }
                      />
                    </FormField>
                  ) : null}
                  {c.currency && c.currency !== "CNY" ? (
                    <FormField
                      label="手动汇率到 CNY"
                      htmlFor="bulk-manual-rate"
                    >
                      <NumberInput
                        id="bulk-manual-rate"
                        min={0}
                        step="0.0001"
                        value={c.manualRate}
                        placeholder="留空自动获取"
                        onChange={(y) =>
                          A({
                            manualRate: y.target.value,
                          })
                        }
                      />
                    </FormField>
                  ) : null}
                  <FormField
                    label="账单周期"
                    htmlFor="bulk-cycle"
                    hint="服务器设为「流量周期跟随账单」时，批量修改账单周期会影响流量周期"
                  >
                    <Select
                      id="bulk-cycle"
                      ariaLabel="账单周期"
                      value={c.cycle}
                      onChange={(y) =>
                        A({
                          cycle: y,
                        })
                      }
                      options={[
                        {
                          value: "",
                          label: "留空不修改",
                        },
                        ...BILLING_CYCLES.map((y) => ({
                          value: y.value,
                          label: y.label,
                        })),
                      ]}
                    />
                  </FormField>
                  {c.cycle === "custom" ? (
                    <FormField
                      label="自定义周期天数"
                      htmlFor="bulk-period-days"
                      required
                    >
                      <NumberInput
                        id="bulk-period-days"
                        min={1}
                        max={3650}
                        value={c.periodDays}
                        placeholder="填写天数"
                        onChange={(y) =>
                          A({
                            periodDays: y.target.value,
                          })
                        }
                      />
                    </FormField>
                  ) : null}
                  <FormField label="自动续期" htmlFor="bulk-auto-renew">
                    <Select
                      id="bulk-auto-renew"
                      ariaLabel="自动续期"
                      value={c.autoRenew}
                      onChange={(y) =>
                        A({
                          autoRenew: y,
                        })
                      }
                      options={TRI_STATE_OPTIONS}
                    />
                  </FormField>
                  <FormField label="宽限天数（0–14）" htmlFor="bulk-grace-days">
                    <NumberInput
                      id="bulk-grace-days"
                      min={0}
                      max={14}
                      value={c.graceDays}
                      placeholder="留空不修改"
                      onChange={(y) =>
                        A({
                          graceDays: y.target.value,
                        })
                      }
                    />
                  </FormField>
                  <FormField
                    label="离线视为未续期"
                    htmlFor="bulk-offline-no-renew"
                  >
                    <Select
                      id="bulk-offline-no-renew"
                      ariaLabel="离线视为未续期"
                      value={c.offlineAsNoRenew}
                      onChange={(y) =>
                        A({
                          offlineAsNoRenew: y,
                        })
                      }
                      options={TRI_STATE_OPTIONS}
                    />
                  </FormField>
                </>
              }
            </div>
            {Q ? (
              <div className="srv-fx-preview" role="status" aria-live="polite">
                <span className="srv-fx-preview-amount">
                  {Q.cnyAmount !== null
                    ? `折合人民币 ≈ ¥${Q.cnyAmount.toFixed(2)}`
                    : "折合人民币 ≈ —"}
                </span>
                <span className="srv-muted-note">
                  {Q.rate
                    ? `汇率：1 ${Q.code} = ${Q.rate.toFixed(4)} CNY（${Q.isManual ? "手动汇率" : "自动汇率"}）`
                    : S
                      ? `正在读取 ${Q.code} 参考汇率…`
                      : D
                        ? `未获取到 ${Q.code} 自动汇率，可填写手动汇率到 CNY`
                        : "填写价格后预览折合人民币金额"}
                </span>
              </div>
            ) : null}
            <details className="srv-panel">
              <summary className="srv-details-summary">上报设置覆盖</summary>
              <div className="admin-form-grid mt-3">
                <FormField
                  label="上报地址"
                  htmlFor="bulk-report-server"
                  hint="在线的节点会先试连新地址，连得上才切换，连不上就留在原来的地址；离线的等连上后再切"
                >
                  <Input
                    id="bulk-report-server"
                    value={c.agentReportServer}
                    placeholder="https://example.com"
                    onChange={(y) =>
                      A({
                        agentReportServer: y.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField
                  label="上报间隔（秒）"
                  htmlFor="bulk-report-interval"
                >
                  <NumberInput
                    id="bulk-report-interval"
                    min={1}
                    max={60}
                    value={c.agentReportInterval}
                    placeholder="留空不修改"
                    onChange={(y) =>
                      A({
                        agentReportInterval: y.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField label="自动升级" htmlFor="bulk-auto-upgrade">
                  <Select
                    id="bulk-auto-upgrade"
                    ariaLabel="自动升级"
                    value={c.agentAutoUpgrade}
                    onChange={(agentAutoUpgrade) =>
                      A({
                        agentAutoUpgrade,
                      })
                    }
                    options={TRI_STATE_OPTIONS}
                  />
                </FormField>
              </div>
            </details>
            <section className="srv-panel">
              <FormField
                label="通知静默"
                htmlFor="bulk-notify-mute"
                hint="静默期间这些服务器不发通知，续费提醒不受影响"
              >
                <Select
                  id="bulk-notify-mute"
                  ariaLabel="通知静默"
                  value={c.notifyMute}
                  onChange={(notifyMute) =>
                    A({
                      notifyMute,
                    })
                  }
                  options={[
                    {
                      value: "",
                      label: "不修改",
                    },
                    {
                      value: "60",
                      label: "静默 1 小时",
                    },
                    {
                      value: "1440",
                      label: "静默 24 小时",
                    },
                    {
                      value: "forever",
                      label: "一直静默",
                    },
                    {
                      value: "clear",
                      label: "取消静默",
                    },
                  ]}
                />
              </FormField>
            </section>
            {we.length > 0 ? (
              <section
                className="srv-impact-box"
                role="region"
                aria-label="本次将修改的字段摘要"
              >
                <div className="srv-impact-title">
                  {"本次将修改 "}
                  {we.length}
                  {" 项字段（作用于 "}
                  {targets.length}
                  {" 个节点）"}
                </div>
                <ul className="srv-impact-list">
                  {we.map((y) => (
                    <li key={y}>{y}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
const STATUS_OPTIONS = [
  {
    value: "1",
    label: "公开",
  },
  {
    value: "2",
    label: "私有",
  },
  {
    value: "0",
    label: "停用",
  },
];
function ServerManageDrawer({
  server,
  groups,
  defaultGroupName = "默认分组",
  focusGroup = false,
  latestAgentVersion,
  installScriptUrl,
  defaultReportServer,
  privacyMode,
  onClose,
  onRefresh,
  onOpenTags,
  onOpenRoutePlan,
  onRequestDelete,
}) {
  const R = useAdminBootstrap();
  const ne = useLocalVaultEnabled(R.plugins["local-vault"] !== false);
  const [U, j] = useState("");
  const [Z, z] = useState(false);
  const [A, J] = useState([]);
  const [$, F] = useState("");
  const [ge, Ae] = useState("");
  const [we, _e] = useState(null);
  const [Q, T] = useState({
    open: false,
    loading: false,
    error: "",
  });
  const [se, y] = useState(null);
  const [P, I] = useState(null);
  const ee = useRef(0);
  const de = useRef(true);
  useEffect(() => {
    de.current = true;
    return () => {
      de.current = false;
      ee.current += 1;
    };
  }, []);
  const [H, ke] = useState(false);
  const [He, ye] = useState(null);
  const [l, Ve] = useState(null);
  const [routeState, setRouteState] = useState("loading");
  const K = useRef(null);
  const { confirm, dialog } = useConfirm();
  const { resolveSshAuth, dialogs } = useSshAuthPrompt(ne);
  useEffect(() => {
    F(""); // 重新打开时以列表里的分组为准，别的地方可能改过
    J([]);
    _e(null);
    T({
      open: false,
      loading: false,
      error: "",
    });
    Ae("");
    Ve(null);
    setRouteState("loading");
    if (!server?.sid) {
      return;
    }
    const abortController = new AbortController();
    getMtrNodes(
      {
        search: server.sid,
        pageSize: 20,
      },
      abortController.signal,
    )
      .then((ve) => {
        if (abortController.signal.aborted) {
          return;
        }
        const De = ve.items.find((lt) => lt.sid === server.sid) ?? null;
        Ve(De);
        setRouteState("ready");
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          setRouteState("failed");
        }
      });
    return () => abortController.abort();
  }, [server?.sid]);
  useEffect(() => {
    if (server && focusGroup) {
      K.current?.scrollIntoView?.({
        block: "center",
      });
    }
  }, [server?.sid, focusGroup]);
  if (!server) {
    return null;
  }
  const Yt = $ === server.sid ? A : server.group_ids;
  const E = isOutdated(server.agentVersion, latestAgentVersion);
  const ae = displayVersion(server.agentVersion) || "未上报";
  const pe =
    server.sshAuthState.hasSavedPassword ||
    server.sshAuthState.hasSavedPrivateKey;
  const Ue = async (O, ve) => {
    if (!U) {
      j(O);
      try {
        await ve();
      } finally {
        j("");
      }
    }
  };
  const Ie = async (O) => {
    if (Z) {
      return;
    }
    const ve = $ === server.sid ? A : server.group_ids;
    const De = ve.includes(O) ? ve.filter((gt) => gt !== O) : [...ve, O];
    const lt = De.length > 0 ? De : ["default"];
    F(server.sid);
    J(lt);
    z(true);
    try {
      if (
        (
          await runWithToast(() => updateServerGroups(server.sid, lt), {
            action: "更新分组",
            successMessage: "分组已更新",
          })
        ).ok
      ) {
        onRefresh();
      } else {
        J(server.group_ids);
      }
    } finally {
      z(false);
    }
  };
  const pt = (O) =>
    Ue(`status-${O}`, async () => {
      if (
        (
          await runWithToast(() => setServerStatus(server, O), {
            action: "更新节点状态",
            successMessage: `已设为${statusLabel(O)}`,
          })
        ).ok
      ) {
        onRefresh();
      }
    });
  const nt = () =>
    Ue("upgrade", async () => {
      const O = await runWithToast(() => upgradeAgent(server.sid), {
        action: "升级 Agent",
      });
      if (O.ok) {
        const ve = upgradeResultText(O.value);
        if (O.value.log) {
          I(null);
          y({
            title: "升级 Agent",
            subtitle: server.name,
            phase: O.value.ok
              ? "success"
              : O.value.resultUnknown
                ? "warning"
                : "error",
            badgeLabel: O.value.resultUnknown ? "结果未知" : undefined,
            statusText: ve,
            log: O.value.log,
          });
        }
        n_2(ve, O.value.ok ? "success" : "warning");
        onRefresh();
      }
    });
  const vn = (override) =>
    Ue("deploy", async () => {
      const ve = ++ee.current;
      I("deploy");
      y({
        title: "SSH 部署 / 重启 Agent",
        subtitle: server.name,
        phase: "running",
        statusText: "正在通过 SSH 连接节点并部署 Agent…",
        log: "",
      });
      try {
        const De = override
          ? {
              sshAuthOverride: override,
            }
          : {};
        const lt = await installAgentViaSsh(server.sid, De);
        if (!de.current) {
          return;
        }
        if (ee.current !== ve) {
          n_2(`${server.name || server.sid}：安装脚本已执行`, "info");
          onRefresh();
          return;
        }
        const gt =
          lt.mode?.desiredMode || (server.apiMode ? "active" : "passive");
        const It = lt.log || "";
        const { sid, name } = server;
        y({
          title: "SSH 部署 / 重启 Agent",
          subtitle: name,
          phase: "verifying",
          badgeLabel: "核验中",
          statusText: "安装脚本已执行，正在核验节点上线状态…",
          log: It,
        });
        n_2("安装脚本已执行，正在核验节点是否上线", "info");
        onRefresh();
        waitForOnline(sid, {
          desiredMode: gt,
          reportAddress: server.reportServer || defaultReportServer,
          disabled: server.status === 0,
          isAborted: () => ee.current !== ve || !de.current,
        }).then((Pt) => {
          if (!(Pt.state === "abandoned" || ee.current !== ve || !de.current)) {
            if (Pt.state === "online") {
              y({
                title: "SSH 部署 / 重启 Agent",
                subtitle: name,
                phase: "success",
                statusText: Pt.message,
                log: It,
              });
              n_2(Pt.message, "success");
              onRefresh();
            } else {
              const _n = It
                ? `${It}
${Pt.message}`
                : Pt.message;
              y({
                title: "SSH 部署 / 重启 Agent",
                subtitle: name,
                phase: "warning",
                badgeLabel: "待确认",
                statusText: Pt.message,
                log: _n,
              });
              n_2(Pt.message, "warning");
              onRefresh();
            }
          }
        });
      } catch (error) {
        if (!de.current) {
          return;
        }
        const lt = d_2(error, "SSH 部署 Agent", {
          method: "POST",
          overrides: {
            unknown:
              "与面板的连接中断，安装可能仍在节点上执行，稍后在编辑页点击「Agent 检测」查看",
          },
        });
        const gt = lt.kind === "unknown" || isResultUnknown(error);
        const It = dedupeFailPrefix(
          lt.message || "SSH 部署 Agent 失败",
          "SSH 部署 Agent",
        );
        if (ee.current === ve) {
          y({
            title: "SSH 部署 / 重启 Agent",
            subtitle: server.name,
            phase: gt ? "warning" : "error",
            badgeLabel: gt ? "结果未知" : undefined,
            statusText: It,
            log: errorLog(error),
          });
        }
        n_2(It, gt ? "warning" : "error");
      }
    });
  const ut = async () => {
    const O = await resolveSshAuth({
      purpose: "install",
      sid: server.sid,
      ctx: {
        host: server.host,
        port: server.port,
        username: server.username,
      },
      saved: server.sshAuthState,
      oneTimeTitle: "一次性 SSH 认证",
      oneTimeSubtitle:
        "该节点未在数据库或本地保险箱保存 SSH 凭据，请输入本次部署使用的密码或私钥。",
      oneTimeConfirmLabel: "开始部署",
    });
    if (O.ok) {
      await vn(O.override);
    }
  };
  const Ke = () =>
    Ue("detect", async () => {
      T({
        open: true,
        loading: true,
        error: "",
      });
      try {
        const caps = await detectCapabilities(server.sid);
        _e({
          sid: server.sid,
          caps,
        });
        T({
          open: true,
          loading: false,
          error: "",
        });
        const ve = (It, tn) => {
          if (tn?.available) {
            return `${It}: 可用`;
          }
          return `${It}: 不可用（${tn?.reason || "未知"}）`;
        };
        const De = [
          ve("stat", caps.stat),
          ve("ping", caps.ping),
          ve("tcping", caps.tcping),
        ];
        const lt = !!(
          caps.stat?.available &&
          caps.ping?.available &&
          caps.tcping?.available
        );
        const gt = !!(
          caps.stat?.available ||
          caps.ping?.available ||
          caps.tcping?.available
        );
        n_2(
          `${lt ? "Agent 检测通过" : gt ? "Agent 部分可用" : "Agent 不可用"}：${De.join("，")}`,
          lt ? "success" : gt ? "warning" : "error",
        );
        onRefresh();
      } catch (error) {
        const ve = d_2(error, "Agent 检测", {
          read: true,
          object: "Agent 检测结果",
        });
        T({
          open: true,
          loading: false,
          error: ve.message || "Agent 检测失败",
        });
        if (ve.message) {
          n_2(ve.message, "error");
        }
      }
    });
  const Xe = async () => {
    const O = await copyText(serverInfoText(server, defaultGroupName));
    n_2(
      O ? "节点摘要已复制" : "复制失败，节点摘要未写入剪贴板",
      O ? "success" : "error",
    );
  };
  const vt = (O) =>
    Ue(`copy-install-${O}`, async () => {
      await runWithToast(
        async () => {
          const ve = await createEnrollment({
            targetSid: server.sid,
          });
          const De = buildInstallCommand({
            platform: O,
            token: ve.token,
            panelUrl: ve.panelUrl || defaultReportServer || location.origin,
            mode:
              ve.communicationMode || (server.apiMode ? "active" : "passive"),
            port: ve.agentPort || 9999,
            installScriptUrl,
          });
          if (await copyText(De)) {
            n_2("已复制安装/更新命令", "success");
          } else {
            ye({
              title: "手动复制安装/更新命令",
              content: De,
            });
          }
        },
        {
          action: "生成安装命令",
        },
      );
    });
  const mt = async (O) => {
    const ve = uninstallCommand(
      O,
      installScriptFrom(server.reportServer, installScriptUrl),
    );
    if (await copyText(ve)) {
      n_2("已复制卸载命令", "success");
    } else {
      ye({
        title: "手动复制卸载命令",
        content: ve,
      });
    }
  };
  const kt = async () => {
    if (
      await confirm({
        title: "重置通信密钥？",
        message:
          "重置后旧通信密钥马上失效，节点会离线，要到节点上重新运行安装命令（或经 SSH 重装）才能恢复。",
        confirmLabel: "重置密钥",
        tone: "danger",
      })
    ) {
      await Ue("rotate-key", async () => {
        if (
          (
            await runWithToast(
              async () => {
                const De = await rotateApiKey(server.sid);
                await editServer(server.sid, {
                  data: {
                    api: {
                      key: De,
                      mode: server.apiMode,
                    },
                  },
                });
              },
              {
                action: "重置通信密钥",
                successMessage:
                  "已重置通信密钥。节点马上离线，要重新运行安装命令才能恢复",
              },
            )
          ).ok
        ) {
          onRefresh();
        }
      });
    }
  };
  const Ge = () =>
    Ue("uninstall", async () => {
      const O = ++ee.current;
      I("uninstall");
      y({
        title: "SSH 卸载 Agent",
        subtitle: server.name,
        phase: "running",
        statusText: "正在通过已保存的 SSH 连接卸载 Agent…",
        log: "",
      });
      try {
        const ve = await uninstallAgent(server.sid);
        if (!de.current) {
          return;
        }
        if (ee.current === O) {
          y({
            title: "SSH 卸载 Agent",
            subtitle: server.name,
            phase: "success",
            statusText: ve.message,
            log: ve.log || "",
          });
        }
        n_2(ve.message, "success");
        onRefresh();
      } catch (error) {
        if (!de.current) {
          return;
        }
        const De = d_2(error, "卸载 Agent", {
          method: "POST",
          overrides: {
            unknown:
              "未收到卸载结果，Agent 可能已卸载或仍在执行，请稍后刷新查看",
          },
        });
        const lt = De.kind === "unknown" || isResultUnknown(error);
        const gt = dedupeFailPrefix(
          De.message || "卸载 Agent 失败",
          "卸载 Agent",
        );
        if (ee.current === O) {
          y({
            title: "SSH 卸载 Agent",
            subtitle: server.name,
            phase: lt ? "warning" : "error",
            badgeLabel: lt ? "结果未知" : undefined,
            statusText: gt,
            log: errorLog(error),
          });
        }
        n_2(gt, lt ? "warning" : "error");
      }
    });
  const bn = () => {
    if (!pe) {
      n_2(
        "卸载 Agent 仅支持通过服务器已保存的 SSH 凭据执行；该节点未在服务器保存 SSH 凭据，请先在编辑页保存凭据或使用手动卸载命令",
        "warning",
      );
      return;
    }
    ke(true);
  };
  return (
    <>
      <Drawer
        open={!!server}
        title={server.name || "管理服务器"}
        description={privacyMode ? "主机地址已隐藏" : server.host || server.sid}
        size="normal"
        busy={!!U}
        onClose={onClose}
      >
        <div className="flex flex-col gap-4">
          <section className="srv-panel srv-facts-grid">
            <div className="flex flex-col gap-1">
              <span className="srv-fact-label">在线</span>
              {
                <Badge tone={server.isOnline ? "success" : "danger"} dot>
                  {server.isOnline ? "在线" : "离线"}
                </Badge>
              }
            </div>
            <div className="flex flex-col gap-1">
              <span className="srv-fact-label">权限</span>
              <Badge tone={statusTone(server.status)}>
                {statusLabel(server.status)}
              </Badge>
            </div>
            <div className="flex flex-col gap-1">
              <span className="srv-fact-label">
                Agent（{server.apiMode ? "主动" : "被动"}）
              </span>
              <span className="srv-fact-val">
                {ae}
                {U === "detect" ? (
                  <Badge tone="info">检测中</Badge>
                ) : server.agentVersion ? (
                  E ? (
                    <Badge tone="warning">可更新</Badge>
                  ) : latestAgentVersion ? (
                    <Badge tone="success">最新</Badge>
                  ) : null
                ) : (
                  <Badge tone="neutral">未知</Badge>
                )}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="srv-fact-label">系统</span>
              <span className="srv-fact-val">
                {server.platformInfo || "未识别"}
              </span>
            </div>
          </section>
          <section className="srv-drawer-tiles" aria-label="常用操作">
            <button
              type="button"
              className="ds-button srv-drawer-tile"
              onClick={() => {
                onClose();
                navigate(`/admin/servers/${encodeURIComponent(server.sid)}`);
              }}
            >
              <I_2 name="edit" size="sm" tone="accent" />
              <span>编辑配置</span>
            </button>
            <a
              className="ds-button srv-drawer-tile"
              href={`/stats/${encodeURIComponent(server.sid)}#terminal`}
            >
              <I_2 name="terminal" size="sm" tone="accent" />
              <span>打开终端</span>
            </a>
            <a
              className="ds-button srv-drawer-tile"
              href={`/stats/${encodeURIComponent(server.sid)}`}
            >
              <I_2 name="list-details" size="sm" tone="accent" />
              <span>查看详情</span>
            </a>
          </section>
          <section className="srv-panel flex flex-col gap-3">
            <h3 className="srv-section-title">Agent 运维</h3>
            <div className="flex flex-col gap-2">
              <Button
                className="justify-start w-full"
                variant={E ? "primary" : "default"}
                icon="upgrade"
                loading={U === "upgrade"}
                disabled={!!U}
                onClick={() => void nt()}
              >
                {U === "upgrade" ? "正在升级…" : "升级 Agent"}
              </Button>
              <Button
                className="justify-start w-full"
                icon="deploy"
                loading={U === "deploy"}
                disabled={!!U}
                tooltip={
                  pe
                    ? "使用已保存 SSH 部署或重装 Agent"
                    : "需先配置 SSH 登录信息或使用本地保险箱/一次性认证"
                }
                onClick={() => void ut()}
              >
                {U === "deploy"
                  ? "正在部署…"
                  : server.agentVersion
                    ? "SSH 部署 / 重装 Agent"
                    : "SSH 部署 Agent"}
              </Button>
              <Button
                className="justify-start w-full"
                icon="test"
                loading={U === "detect"}
                disabled={!!U}
                onClick={() => void Ke()}
              >
                {U === "detect" ? "正在检测…" : "Agent 能力检测"}
              </Button>
              {we && we.sid === server.sid ? (
                <div
                  className="srv-impact-box"
                  role="status"
                  aria-label="Agent 能力检测明细"
                >
                  <div className="srv-impact-title">检测结果</div>
                  <ul className="srv-impact-list">
                    {["stat", "ping", "tcping"].map((O) => {
                      const ve = we.caps[O];
                      return (
                        <li key={O}>
                          <span className="srv-mono-text">{O}</span>：
                          {ve?.available
                            ? "可用"
                            : `不可用（${ve?.reason || "未知"}）`}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
              <Button
                className="justify-start w-full"
                icon="rotate-key"
                disabled={!!U}
                onClick={() => void kt()}
              >
                重置通信密钥
              </Button>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="srv-muted-note">复制安装/更新命令</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    disabled={!!U}
                    onClick={() => void vt("unix")}
                  >
                    Linux/macOS
                  </Button>
                  <Button
                    size="sm"
                    disabled={!!U}
                    onClick={() => void vt("windows")}
                  >
                    Windows
                  </Button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="srv-muted-note">复制卸载命令</span>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" onClick={() => void mt("unix")}>
                    Linux/macOS
                  </Button>
                  <Button size="sm" onClick={() => void mt("windows")}>
                    Windows
                  </Button>
                </div>
              </div>
            </div>
          </section>
          <section ref={K} className="srv-panel flex flex-col gap-3">
            <h3 className="srv-section-title">节点权限与分组</h3>
            <SegmentedControl
              role="group"
              ariaLabel="节点权限"
              value={String(server.status)}
              options={STATUS_OPTIONS.map((O) => ({
                ...O,
                disabled: !!U,
              }))}
              onChange={(O) => void pt(Number(O))}
            />
            <span className="srv-muted-note">停用后{DISABLED_NOTE}</span>
            {groups.length > 12 ? (
              <Input
                size="sm"
                type="search"
                placeholder="搜索分组…"
                aria-label="搜索分组"
                value={ge}
                onChange={(O) => Ae(O.target.value)}
              />
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {groups
                .filter((O) =>
                  O.name.toLowerCase().includes(ge.trim().toLowerCase()),
                )
                .map((O) => (
                  <Checkbox
                    className="srv-group-check-pill"
                    checked={Yt.includes(O.id)}
                    disabled={Z}
                    label={O.name}
                    onChange={() => void Ie(O.id)}
                    key={O.id}
                  />
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                className="ds-button"
                data-size="sm"
                href={`/admin/stats-share-tokens?sid=${encodeURIComponent(server.sid)}&from=servers-list`}
              >
                <I_2 name="share" size="xs" />
                <span>创建分享</span>
              </a>
              <Button size="sm" icon="copy" onClick={() => void Xe()}>
                复制节点摘要
              </Button>
              <Button size="sm" icon="tags" onClick={() => onOpenTags(server)}>
                管理标签（{server.tags.length}）
              </Button>
              {server.host ? (
                <Button
                  size="sm"
                  icon="copy"
                  onClick={async () => {
                    const O = await copyText(server.host);
                    n_2(
                      O ? "已复制主机地址" : "复制失败",
                      O ? "success" : "warning",
                    );
                  }}
                >
                  复制主机
                </Button>
              ) : null}
              {isValidMerchantUrl(server.merchant_admin_url) ? (
                <a
                  className="ds-button"
                  data-size="sm"
                  href={server.merchant_admin_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <I_2 name="merchant" size="xs" />
                  <span>{server.merchant_name || "商家后台"}</span>
                </a>
              ) : null}
            </div>
          </section>
          <section
            className="srv-panel flex flex-col gap-2.5"
            data-mtr-actions-section="true"
          >
            <h3 className="srv-section-title">路由检测</h3>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
              {l?.policies && l.policies.length > 0
                ? l.policies.map((O) => (
                    <button
                      type="button"
                      className="ds-button max-w-full min-w-0 overflow-hidden"
                      data-size="sm"
                      title={O.name}
                      onClick={() => {
                        onClose();
                        navigate(
                          `/admin/monitor?policy=${encodeURIComponent(O.id)}#monitor-route-detection`,
                        );
                      }}
                      key={O.id}
                    >
                      <span className="truncate">{O.name}</span>
                    </button>
                  ))
                : null}
              {(l?.standaloneScheduleCount ?? 0) > 0 ? (
                <Badge tone="info">{`独立计划 ${l.standaloneScheduleCount}`}</Badge>
              ) : null}
              {(!l?.policies || l.policies.length === 0) &&
              !(l?.standaloneScheduleCount ?? 0) ? (
                <span className="srv-muted-note">
                  {routeState === "ready"
                    ? "尚未配置路由检测"
                    : routeState === "failed"
                      ? "路由检测没有读取到，重新打开再试"
                      : "正在读取…"}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenRoutePlan ? (
                <Button
                  size="sm"
                  icon="route"
                  onClick={() => {
                    onClose();
                    onOpenRoutePlan(server);
                  }}
                >
                  配置方案
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onClose();
                  navigate(
                    `/admin/monitor?sid=${encodeURIComponent(server.sid)}&drawer=route#monitor-route-detection`,
                  );
                }}
              >
                查看路由
              </Button>
            </div>
          </section>
          <section className="srv-panel flex flex-col gap-3">
            <h3 className="srv-section-title srv-danger-text">危险操作</h3>
            <div className="flex flex-col gap-2">
              <Button
                className="justify-start w-full"
                tone="danger"
                icon="unbind"
                disabled={!!U}
                tooltip={
                  pe
                    ? "经 SSH 卸载 Agent，保留面板记录"
                    : "需先保存 SSH 登录信息"
                }
                onClick={() => void bn()}
              >
                SSH 卸载 Agent
              </Button>
              <Button
                className="justify-start w-full"
                tone="danger"
                icon="delete"
                disabled={!!U}
                onClick={() => {
                  onClose();
                  onRequestDelete(server);
                }}
              >
                删除节点
              </Button>
            </div>
          </section>
        </div>
      </Drawer>
      <CapabilityDialog
        open={Q.open}
        serverName={server.name}
        loading={Q.loading}
        error={Q.error}
        result={we?.sid === server.sid ? we.caps : null}
        onClose={() =>
          T((O) => ({
            ...O,
            open: false,
          }))
        }
        onRecheck={() => void Ke()}
      />
      <InstallProgressDrawer
        state={se}
        onClose={() => {
          ee.current += 1;
          y(null);
        }}
        onRetry={
          P === "deploy"
            ? () => void ut()
            : P === "uninstall"
              ? () => bn()
              : undefined
        }
      />
      <UninstallConfirm
        open={H}
        serverName={server.name || server.sid}
        onCancel={() => ke(false)}
        onConfirm={() => {
          ke(false);
          Ge();
        }}
      />
      <ManualCommandDialog
        title={He?.title || "手动复制命令"}
        content={He?.content || null}
        onClose={() => ye(null)}
      />
      {dialogs}
      {dialog}
    </>
  );
}
const RoutePlanAssignDrawer = lazy(() =>
  import("./monitor-kit")
    .then((t) => t.RoutePlanAssignDrawerModule)
    .then((t) => ({
      default: t.RoutePlanAssignDrawer,
    })),
);
const LIST_PAGE_KEY = "servers-list";
const SKELETON_ROWS = 5;
const SKELETON_W1 = ["68%", "54%", "74%", "60%", "66%"];
const SKELETON_W2 = ["78%", "64%", "82%", "70%", "74%"];
const SKELETON_W3 = ["62%", "50%", "68%", "56%", "60%"];
const SKELETON_W4 = ["56%", "46%", "64%", "52%", "58%"];
const SKELETON_W5 = ["58%", "48%", "66%", "52%", "60%"];
const SKELETON_W6 = ["54%", "44%", "62%", "48%", "56%"];
const SKELETON_W7 = ["64%", "52%", "70%", "58%", "62%"];
const SKELETON_W8 = ["52%", "42%", "60%", "48%", "54%"];
const SKELETON_PX = ["88px", "76px", "96px", "80px", "92px"];
const tabFromHash = (hash) => {
  if (hash === "#active-probes") {
    return "active-probes";
  }
  return "list";
};
const usageLevel = (val) => {
  if (val === null) {
    return undefined;
  }
  if (val >= 90) {
    return "critical";
  }
  if (val >= 80) {
    return "warning";
  }
};
const SORT_OPTIONS = [
  {
    key: "order",
    label: "全局序号",
    defaultDir: "asc",
  },
  {
    key: "name",
    label: "名称",
    defaultDir: "asc",
  },
  {
    key: "group",
    label: "所属分组",
    defaultDir: "asc",
  },
  {
    key: "status",
    label: "节点状态",
    defaultDir: "asc",
  },
  {
    key: "version",
    label: "Agent 版本",
    defaultDir: "asc",
  },
  {
    key: "expire",
    label: "到期时间",
    defaultDir: "asc",
  },
  {
    key: "cpu",
    label: "CPU",
    defaultDir: "desc",
  },
  {
    key: "mem",
    label: "内存",
    defaultDir: "desc",
  },
  {
    key: "disk",
    label: "硬盘",
    defaultDir: "desc",
  },
  {
    key: "traffic",
    label: "本周期流量",
    defaultDir: "desc",
  },
];
function sortLabel(t, a) {
  if (t === "name") {
    if (a === "asc") {
      return "排序：名称 A–Z";
    }
    return "排序：名称 Z–A";
  }
  return `排序：${SORT_OPTIONS.find((s) => s.key === t)?.label || t} ${a === "asc" ? "升序" : "降序"}`;
}
function ServersListPage() {
  const t = useAdminBootstrap();
  const a = useAdminLocation();
  const s = useMemo(() => parseListQuery(a.search), []);
  const [o, f] = useState(() => tabFromHash(a.hash));
  const [c, b] = useState(() => readInitialPageData());
  const [h, N] = useState(() => !readInitialPageData());
  const S = h && !c;
  const M = useEmerge(S);
  const [B, R] = useState(null);
  const [staleError, setStaleError] = useState(null); // 自动刷新没读到，列表里还是上一次的
  const [D, ne] = useState("");
  const [U, j] = useState(false);
  const [A, J] = useState([]);
  const [$, F] = useState(() => s.filters);
  const [ge, Ae] = useState(() => s.filters.query);
  const we = useRef(null);
  const [_e, Q] = useState(() => s.fromDashboard);
  const [T, se] = useState(() => s.locateSid);
  const [y, P] = useState(null);
  const [I, ee] = useState("");
  const [de, H] = useState(() => readWorkbenchOpen());
  const [ke, He] = useState(false);
  const ye = useRef(null);
  const l = useRef(null);
  const [Ve, K] = useState(false);
  const Pe = useRef(null);
  const Ye = useRef(null);
  const [it, Je] = useState(
    () =>
      typeof window !== "undefined" &&
      window.innerWidth > 0 &&
      window.innerWidth < 640,
  );
  const [Yt, E] = useState(false);
  const ae = useRef(null);
  const [pe, Ue] = useState(() => readOrganization());
  const [Ie, pt] = useState(() => {
    if (DESC_DEFAULT_KEYS.has(s.sortKey)) {
      return "resource";
    }
    return readListView();
  });
  const [nt, vn] = useState(() => new Set());
  const [ut, Ke] = useState(() => new Map());
  const [Xe, vt] = useState(s.sortKey);
  const [mt, kt] = useState(s.sortDir);
  const [Ge, bn] = useState(() => readPrivacyMode());
  const [O, ve] = useState(() => readDensity());
  const [De, lt] = useState(() => readColumns());
  const [gt, It] = useState("");
  const [tn, jn] = useState("");
  const [Pt, _n] = useState(() => readPageSize_(LIST_PAGE_KEY));
  const [Y, Se] = useState(1);
  const [Ee, ct] = useState(() => readPresets());
  const [yn, ie] = useState("");
  const [We, ft] = useState(null);
  const Sn = useRef(null);
  const searchInputRef = useRef(null);
  const dn = useRef(null);
  const { confirm, dialog } = useConfirm();
  const Da = useCallback(() => He(false), []);
  useAnchoredPanel({
    open: ke,
    anchor: ye,
    panelRef: l,
    onClose: Da,
    align: "right",
    gap: 6,
    edge: 8,
  });
  const wn = useCallback(() => K(false), []);
  useAnchoredPanel({
    open: Ve,
    anchor: Pe,
    panelRef: Ye,
    onClose: wn,
    align: "right",
    gap: 6,
    edge: 8,
  });
  const [Dt, Wt] = useState(false);
  const [Un, xt] = useState(null);
  const [La, Yn] = useState(null);
  const [xn, Ia] = useState(false);
  const Cn = useDragCleanup(xn);
  const [Aa, Wn] = useState(0);
  const [Gt, $n] = useState(false);
  const [Zn, m] = useState(() => new Set());
  const [X, Ce] = useState([]);
  const [ce, Oe] = useState(false);
  const [dt, Tt] = useState(null);
  const [bt, _t] = useState([]);
  const [le, ht] = useState(false);
  const [Nt, je] = useState(null);
  const [Nn, un] = useState(null);
  const [ga, Zt] = useState(null);
  const [ha, va] = useState(null);
  const [Pa, ba] = useState([]);
  const [Ze, at] = useState(null);
  const Mt = useRef(true);
  const Dn = useRef(a.search);
  const zn = useRef(0);
  const an = useRef(0);
  const Fn = useRef(0);
  const An = useRef(0);
  const Oa = useRef(new Map());
  const yt = useRef(new Map());
  const aa = useRef(null);
  const Ba = useRef(null);
  useEffect(() => () => Ba.current?.(), []);
  const Rt = useRef(c?.servers ?? []);
  const Ua = useRef({
    filters: $,
    pageSize: Pt,
  });
  useEffect(() => {
    f(tabFromHash(a.hash));
  }, [a.hash]);
  const ra = useCallback(() => {
    if (we.current !== null) {
      window.clearTimeout(we.current);
      we.current = null;
    }
  }, []);
  useEffect(() => {
    if (a.search === Dn.current) {
      return;
    }
    Dn.current = a.search;
    ra();
    const r = parseListQuery(a.search);
    Ae(r.filters.query);
    F(r.filters);
    vt(r.sortKey);
    kt(r.sortDir);
    if (DESC_DEFAULT_KEYS.has(r.sortKey)) {
      pt("resource");
    }
    Q(r.fromDashboard);
    if (r.locateSid) {
      se(r.locateSid);
    }
  }, [a.search, ra]);
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const r = buildListQuery(window.location.search, $, {
      sort: {
        key: Xe,
        dir: mt,
      },
    });
    if (r !== window.location.search) {
      Dn.current = r;
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + r + window.location.hash,
      );
    }
  }, [$, Xe, mt]);
  const za = useCallback((r, p) => {
    const Oa_current = Oa.current;
    const yt_current = yt.current;
    if (
      (Oa_current.size === 0 && yt_current.size === 0) ||
      !Array.isArray(r.servers) ||
      r.servers.length === 0
    ) {
      return r;
    }
    let W = false;
    const G = r.servers.map((Ne) => {
      const ue = String(Ne.sid);
      const Re = Oa_current.get(ue);
      const xe = yt_current.get(ue);
      const St =
        Re && Re.epoch > p && Ne.isOnline !== Re.isOnline
          ? Re.isOnline
          : undefined;
      const ze = xe && xe.epoch > p ? xe.tags : undefined;
      if (St === undefined && ze === undefined) {
        return Ne;
      }
      W = true;
      return {
        ...Ne,
        ...(St !== undefined
          ? {
              isOnline: St,
            }
          : {}),
        ...(ze !== undefined
          ? {
              tags: ze,
            }
          : {}),
      };
    });
    if (W) {
      return {
        ...r,
        servers: G,
      };
    }
    return r;
  }, []);
  const mn = useCallback(
    async (r = false, p = false, x) => {
      const _ = ++an.current;
      const An_current = An.current;
      if (r) {
        invalidatePageData(
          "/admin/servers",
          x?.preserveQueryCache
            ? {
                prefetchOnly: true,
              }
            : undefined,
        );
      }
      if (!p) {
        R(null);
      }
      if (!r && !p) {
        const G = pendingPageData();
        if (G) {
          try {
            const Ne = await G;
            if (!Mt.current || _ !== an.current) {
              return null;
            }
            if (Ne) {
              const ue = za(Ne, 0);
              b(ue);
              Rt.current = ue.servers ?? [];
              N(false);
              return ue;
            }
          } catch {
            if (!Mt.current || _ !== an.current) {
              return null;
            }
          }
        }
      }
      if (!p) {
        N(true);
        setStaleError(null);
      }
      try {
        const G = await fetchServersOverview();
        if (!Mt.current || _ !== an.current) {
          return null;
        }
        const Ne = za(G, An_current);
        setStaleError(null);
        b((old) => ({ ...old, ...Ne })); // 刷新只返回节点和分组，面板地址这些留着
        Rt.current = Ne.servers ?? [];
        return Ne;
      } catch (error) {
        if (!(!Mt.current || _ !== an.current || p)) {
          R(error);
          if (Rt.current.length > 0) {
            n_2(
              d_2(error, "刷新服务器列表", {
                read: true,
                object: "服务器列表",
              }).message || "刷新失败",
              "error",
            );
          }
        }
        // 没读到就在列表上面写一行，别让人把旧数据当成现在的；每 15 秒的自动刷新只写这一行，不弹窗
        if (Mt.current && _ === an.current) {
          setStaleError(error);
        }
        return null;
      } finally {
        if (Mt.current && _ === an.current && !p) {
          N(false);
        }
      }
    },
    [za],
  );
  const Ma = useCallback(async (r, p) => {
    const x = ++Fn.current;
    try {
      const _ = await fetchResourceStatus(p);
      if (!Mt.current || x !== Fn.current) {
        return;
      }
      const W = Math.floor(Date.now() / 1000);
      const G = new Map();
      const Ne = new Map(r.map((ue) => [ue.sid, ue]));
      for (const [ue, Re] of Object.entries(_)) {
        G.set(ue, serverMetrics(Re, Ne.get(ue), W));
      }
      for (const ue of r) {
        if (!G.has(ue.sid)) {
          G.set(ue.sid, serverMetrics(undefined, ue, W));
        }
      }
      Ke(G);
    } catch {}
  }, []);
  useEffect(() => {
    Mt.current = true;
    if (!c) {
      mn(false);
    }
    const abortController = new AbortController();
    fetchLatestAgentVersionQuiet(abortController.signal)
      .then((x) => {
        if (!(!Mt.current || abortController.signal.aborted)) {
          if (x) {
            ne(x);
          }
          j(true);
        }
      })
      .catch(() => {
        if (!(!Mt.current || abortController.signal.aborted)) {
          j(true);
        }
      });
    const p = readResourceCache("servers:active-probes:status");
    if (p && Date.now() - p.at < 15000) {
      J(p.data);
    } else {
      fetchActiveProbes(abortController.signal)
        .then((x) => {
          writeResourceCache("servers:active-probes:status", x.servers);
          if (Mt.current) {
            J(x.servers);
          }
        })
        .catch(() => {});
    }
    return () => {
      Mt.current = false;
      abortController.abort();
      if (aa.current) {
        clearTimeout(aa.current);
      }
    };
  }, [mn]);
  const $e = c?.servers ?? [];
  const Qt = c?.groups ?? [];
  Rt.current = $e;
  const et = useMemo(() => $e.map((r) => r.sid).join(","), [$e]);
  useEffect(() => {
    if (Ie !== "resource" || !et) {
      return;
    }
    const abortController = new AbortController();
    Ma(Rt.current, abortController.signal);
    return () => abortController.abort();
  }, [Ie, et, Ma]);
  const Ln = useDebouncedRun(100, 500);
  useEffect(() => {
    let r = null;
    const p = async (Re = false) => {
      if (!Re && document.hidden) {
        return;
      }
      const preserveQueryCache = !Re;
      if (o !== "list") {
        invalidatePageData(
          "/admin/servers",
          preserveQueryCache
            ? {
                prefetchOnly: true,
              }
            : undefined,
        );
        return;
      }
      const St = await mn(true, true, {
        preserveQueryCache,
      });
      if (Ie === "resource") {
        const ze = St?.servers ?? Rt.current;
        if (ze.length > 0) {
          await Ma(ze);
        }
      }
    };
    const x = () => {
      if (r) {
        clearInterval(r);
      }
      if (!document.hidden) {
        r = setInterval(() => void p(false), 15000);
      }
    };
    const _ = () => {
      if (document.hidden) {
        if (r) {
          clearInterval(r);
          r = null;
        }
      } else {
        p(false);
        x();
      }
    };
    const W = (Re) => {
      const xe = Re.detail?.tools;
      if (!(
        Array.isArray(xe) &&
        xe.length > 0 &&
        !xe.some((St) =>
          /(?:server|group|tag|node|agent|billing|merchant|autodiscovery)/i.test(
            String(St || ""),
          ),
        )
      )) {
        p(true);
      }
    };
    const G = () => void p(true);
    const Ne = (Re, data) => {
      const St = data
        .filter((ze) => !!(ze && typeof ze === "object"))
        .map((ze) => ({
          id: typeof ze.id === "string" ? ze.id : undefined,
          name: String(ze.name || "").trim(),
          color: typeof ze.color === "string" ? ze.color : undefined,
          icon: typeof ze.icon === "string" ? ze.icon : undefined,
          href: typeof ze.href === "string" ? ze.href : undefined,
        }))
        .filter((ze) => ze.name.length > 0);
      yt.current.set(Re, {
        tags: St,
        epoch: ++An.current,
      });
      invalidatePageData("/admin/servers", {
        prefetchOnly: true,
      });
      b((ze) => {
        if (!ze) {
          return ze;
        }
        let V = false;
        const qe = ze.servers.map((Ct) => {
          if (
            String(Ct.sid) !== Re ||
            JSON.stringify(Ct.tags || []) === JSON.stringify(St)
          ) {
            return Ct;
          }
          V = true;
          return {
            ...Ct,
            tags: St,
          };
        });
        if (V) {
          Rt.current = qe;
          return {
            ...ze,
            servers: qe,
          };
        }
        return ze;
      });
    };
    let ue = null;
    if (typeof WebSocket === "function") {
      try {
        ue = c_5({
          wsPath: `/ws/stats?view=${Ie === "resource" ? "resource" : "minimal"}`,
          fallbackUrl: "",
          fetchJSON: async () => ({}),
          onFrame: (Re, xe) => {
            if (xe !== "ws" || !Mt.current || !Re?.data) {
              return;
            }
            const Re_data = Re.data;
            const epoch = ++An.current;
            const V = new Set([
              ...Object.keys(Re_data),
              ...Rt.current.map((qe) => String(qe.sid)),
            ]);
            for (const qe of V) {
              const Ct = Re_data[qe];
              const Et = Ct && typeof Ct.stat === "object" ? Ct.stat : null;
              Oa.current.set(qe, {
                isOnline: !!(Et && !Et.offline),
                epoch,
              });
            }
            b((qe) => {
              if (!qe) {
                return qe;
              }
              let Ct = false;
              const Et = qe.servers.map(($t) => {
                const _a = Re_data[$t.sid];
                const Kn = _a && typeof _a.stat === "object" ? _a.stat : null;
                const rs = !!(Kn && !Kn.offline);
                if ($t.isOnline === rs) {
                  return $t;
                }
                Ct = true;
                return {
                  ...$t,
                  isOnline: rs,
                };
              });
              if (Ct) {
                Rt.current = Et;
                return {
                  ...qe,
                  servers: Et,
                };
              }
              return qe;
            });
            if (Ie === "resource" && Rt.current.length > 0) {
              Fn.current += 1;
              const qe = Math.floor(Date.now() / 1000);
              const Ct = new Map();
              const Et = new Map(Rt.current.map(($t) => [$t.sid, $t]));
              for (const [$t, _a] of Object.entries(Re_data)) {
                Ct.set($t, serverMetrics(_a, Et.get($t), qe));
              }
              for (const $t of Rt.current) {
                if (!Ct.has($t.sid)) {
                  Ct.set($t.sid, serverMetrics(undefined, $t, qe));
                }
              }
              Ke(Ct);
            }
          },
          onEvent: (Re) => {
            if (!(!Mt.current || !Re || typeof Re.type !== "string")) {
              if (Re.type === "plugins_change") {
                try {
                  document.dispatchEvent(
                    new CustomEvent("ds:plugins-change", {
                      detail: Re.data,
                    }),
                  );
                } catch {}
                return;
              }
              if (Re.type === "server_list_change") {
                return Ln(() => void p(true));
              }
              if (Re.type === "server_meta_change") {
                const xe = Re;
                if (xe.metaType === "tags") {
                  const St = typeof xe.sid === "string" ? xe.sid.trim() : "";
                  if (
                    St &&
                    Rt.current.some((ze) => String(ze.sid) === St) &&
                    Array.isArray(xe.data)
                  ) {
                    Ne(St, xe.data);
                  } else {
                    Ln(() => void p(true));
                  }
                }
              }
            }
          },
        });
        ue.start();
      } catch {
        ue = null;
      }
    }
    x();
    document.addEventListener("visibilitychange", _);
    window.addEventListener(D_3, W);
    window.addEventListener("nodelux:servers-changed", G);
    window.addEventListener("nodelux:groups-changed", G);
    window.addEventListener("nodelux:tags-changed", G);
    document.addEventListener(R_3, G);
    document.addEventListener("admin:servers:saved", G);
    return () => {
      if (r) {
        clearInterval(r);
      }
      ue?.stop();
      document.removeEventListener("visibilitychange", _);
      window.removeEventListener(D_3, W);
      window.removeEventListener("nodelux:servers-changed", G);
      window.removeEventListener("nodelux:groups-changed", G);
      window.removeEventListener("nodelux:tags-changed", G);
      document.removeEventListener(R_3, G);
      document.removeEventListener("admin:servers:saved", G);
    };
  }, [o, Ie, mn, Ma, Ln]);
  const sa = useMemo(() => {
    const r = new Map(Qt.map((p) => [p.id, p.name]));
    if (!r.has("default")) {
      r.set("default", c?.defaultGroupName || "默认分组");
    }
    return r;
  }, [Qt, c?.defaultGroupName]);
  const Fa = useMemo(() => new Map($e.map((r, p) => [r.sid, p + 1])), [$e]);
  const Xa = useMemo(() => {
    const map = new Map();
    for (const p of $e) {
      for (const x of p.tags) {
        if (x.name) {
          map.set(x.name, (map.get(x.name) || 0) + 1);
        }
      }
    }
    return Array.from(map.entries())
      .sort(([p], [x]) => p.localeCompare(x, "zh-CN"))
      .map(([p, count]) => ({
        name: p,
        count,
      }));
  }, [$e]);
  const codes = useMemo(() => {
    const set = new Set();
    for (const p of $e) {
      const x = p.countryCode.trim().toUpperCase();
      if (x) {
        set.add(x);
      }
    }
    return Array.from(set).sort(
      (p, x) => c_2(p).localeCompare(c_2(x), "zh-CN") || p.localeCompare(x),
    );
  }, [$e]);
  const fn = useMemo(() => {
    let online = 0;
    let offline = 0;
    let upgradeable = 0;
    let _ = 0;
    let activeMode = 0;
    const switching = {
      total: 0,
      switching: 0,
      offline: 0,
      failed: 0,
    };
    for (const G of $e) {
      if (G.isOnline) {
        online += 1;
      } else {
        offline += 1;
      }
      if (G.status === 0) {
        _ += 1;
      }
      if (G.apiMode && G.status !== 0) {
        activeMode += 1;
      }
      if (isOutdated(G.agentVersion, D)) {
        upgradeable += 1;
      }
      if (G.reportSwitch) {
        switching.total += 1;
        switching[G.reportSwitch.status] += 1;
      }
    }
    return {
      total: $e.length,
      online,
      offline,
      upgradeable,
      disabled: _,
      activeMode,
      switching,
    };
  }, [$e, D]);
  const kn = useMemo(() => {
    const r = new Set(
      $e.filter((p) => p.status !== 0 && p.apiMode !== false).map((p) => p.sid),
    );
    return A.filter((p) => r.has(p.sid));
  }, [A, $e]);
  const ia = useMemo(() => {
    const r = Date.now();
    return kn.filter((p) => !pollQueueStatus(p, r).healthy).length;
  }, [kn]);
  const Le = useMemo(
    () => sortServers(filterServers($e, $, D), Xe, mt, ut),
    [$e, $, D, Xe, mt, ut],
  );
  const Jt = useMemo(() => hasActiveFilters($), [$]);
  const er = Xe !== "order" || mt !== "asc";
  const ya = useMemo(() => filterChips($, sa), [$, sa]);
  const rn = useMemo(() => {
    if (!er) {
      return ya;
    }
    const r = sortLabel(Xe, mt);
    return [
      ...ya,
      {
        id: `sort:${Xe}:${mt}`,
        dimension: "sort",
        value: `${Xe}:${mt}`,
        label: r,
      },
    ];
  }, [ya, er, Xe, mt]);
  useEffect(() => {
    Ae($.query);
  }, [$.query]);
  useEffect(() => ra, [ra]);
  useEffect(() => {
    const ae_current = ae.current;
    const p = () => {
      const x = ae_current?.getBoundingClientRect().width || 0;
      const _ =
        x > 0 ? x : typeof window !== "undefined" ? window.innerWidth : 0;
      Je(_ > 0 && _ < 640);
    };
    p();
    if (ae_current && typeof ResizeObserver !== "undefined") {
      const x = new ResizeObserver(p);
      x.observe(ae_current);
      return () => x.disconnect();
    }
    window.addEventListener("resize", p);
    return () => window.removeEventListener("resize", p);
  }, []);
  const onSearchChange = (r, p) => {
    Ae(r);
    ra();
    if (!p?.composing) {
      we.current = window.setTimeout(() => {
        we.current = null;
        F((x) => {
          if (x.query === r) {
            return x;
          }
          return {
            ...x,
            query: r,
          };
        });
      }, 200);
    }
  };
  useEffect(() => {
    m((r) => {
      if (r.size === 0) {
        return r;
      }
      const p = new Set(Le.map((W) => W.sid));
      let x = false;
      const set = new Set();
      for (const W of r) {
        if (p.has(W)) {
          set.add(W);
        } else {
          x = true;
        }
      }
      if (x) {
        return set;
      }
      return r;
    });
  }, [Le]);
  const la = Pt === "all" ? Math.max(1, Le.length) : Pt;
  const ts = Math.max(1, Math.ceil(Le.length / la));
  const Qn = Math.min(Y, ts);
  const sn = useMemo(() => {
    const r = (Qn - 1) * la;
    return Le.slice(r, r + la);
  }, [Le, Qn, la]);
  useEffect(() => {
    const Ua_current = Ua.current;
    if (!(Ua_current.filters === $ && Ua_current.pageSize === Pt)) {
      Ua.current = {
        filters: $,
        pageSize: Pt,
      };
      if (!T) {
        Se(1);
      }
    }
  }, [$, Pt, T]);
  useEffect(() => {
    if (!T || !c) {
      return;
    }
    const r = T;
    se("");
    if (typeof window !== "undefined") {
      const _ = buildListQuery(window.location.search, $, {
        stripLocate: true,
        sort: {
          key: Xe,
          dir: mt,
        },
      });
      Dn.current = _;
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + _ + window.location.hash,
      );
    }
    const p = c.servers.find((_) => _.sid === r);
    if (!p) {
      P(null);
      return void n_2("未找到要定位的服务器，可能已删除", "warning");
    }
    const x = Le.findIndex((_) => _.sid === r);
    if (x < 0) {
      P(null);
      return void n_2(
        "要定位的服务器不在当前筛选结果中，清除筛选后可见",
        "info",
      );
    }
    if (pe === "grouped") {
      const _ = groupIdsOf(p);
      vn((W) => {
        let G = false;
        const Ne = new Set(W);
        for (const ue of _) {
          if (Ne.delete(ue)) {
            G = true;
          }
        }
        if (G) {
          return Ne;
        }
        return W;
      });
    }
    Se(Math.floor(x / la) + 1);
    P({
      sid: r,
      name: p.name || r,
    });
  }, [T, c, Le, la, $, pe]);
  useEffect(() => {
    if (!y) {
      return;
    }
    const { sid, name } = y;
    if (!Le.some((W) => W.sid === sid)) {
      return void P(null);
    }
    if (!sn.some((W) => W.sid === sid)) {
      return;
    }
    const x =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(sid)
        : sid.replace(/["\\]/g, "\\$&");
    const _ = document.querySelector(`tr.srv-row[data-server-sid="${x}"]`);
    if (_) {
      P(null);
      ee(sid);
      if (aa.current) {
        clearTimeout(aa.current);
      }
      aa.current = setTimeout(() => {
        if (Mt.current) {
          ee("");
        }
      }, 3000);
      _.scrollIntoView?.({
        block: "center",
      });
      n_2(`已定位到 ${name}`, "info");
    }
  }, [y, Le, sn, Qn, pe, nt]);
  const Jn = useMemo(() => {
    if (pe !== "grouped") {
      return [];
    }
    const r = new Map(
      Qt.map((x) => [
        x.id,
        {
          id: x.id,
          name: x.name,
          isDefault: x.isDefault,
          members: [],
          pageMembers: [],
        },
      ]),
    );
    const p = new Set(sn.map((x) => x.sid));
    for (const x of Le) {
      for (const id_1 of groupIdsOf(x)) {
        if (!r.has(id_1)) {
          r.set(id_1, {
            id: id_1,
            name: sa.get(id_1) || "默认分组",
            isDefault: id_1 === "default",
            members: [],
            pageMembers: [],
          });
        }
        const W = r.get(id_1);
        W.members.push(x);
        if (p.has(x.sid)) {
          W.pageMembers.push(x);
        }
      }
    }
    return Array.from(r.values()).filter((x) => x.pageMembers.length > 0);
  }, [pe, Qt, Le, sn, sa]);
  const server = useMemo(() => {
    if (ga) {
      return $e.find((r) => r.sid === ga.sid) ?? null;
    }
    return null;
  }, [ga, $e]);
  const ns = (r) => {
    f(r);
    const p = typeof window !== "undefined" ? window.location.search : "";
    navigate(
      `/admin/servers${p}${r === "active-probes" ? "#active-probes" : "#list"}`,
      {
        replace: true,
      },
    );
  };
  const xr = () => {
    ra();
    Ae("");
    F(emptyFilters());
    vt("order");
    kt("asc");
  };
  const nr = () =>
    bn((r) => {
      savePrivacyMode(!r);
      return !r;
    });
  const Ka = (r) => {
    if (Xe === r) {
      kt((p) => {
        if (p === "asc") {
          return "desc";
        }
        return "asc";
      });
    } else {
      const p = SORT_OPTIONS.find((x) => x.key === r)?.defaultDir ?? "asc";
      vt(r);
      kt(p);
    }
  };
  const oa = (r, p, x = false) => {
    const _ = Xe === r;
    return (
      <th aria-sort={_ ? (mt === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          className="admin-sort-trigger srv-th-sort"
          disabled={x}
          aria-label={`按${p}排序`}
          onClick={() => Ka(r)}
        >
          <span>{p}</span>
          <I_2
            name={_ ? (mt === "asc" ? "sort-asc" : "sort-desc") : "sort"}
            size="xs"
            tone={_ ? "accent" : "muted"}
          />
        </button>
      </th>
    );
  };
  const ar = (r) =>
    F((p) => {
      if (p.groupMode === "single") {
        const _ = p.groups.length === 1 && p.groups[0] === r;
        return {
          ...p,
          groups: _ ? [] : [r],
        };
      }
      const groups = p.groups.includes(r)
        ? p.groups.filter((_) => _ !== r)
        : [...p.groups, r];
      return {
        ...p,
        groups,
      };
    });
  const Ot = useMemo(() => {
    const groupHits = new Map();
    const tagHits = new Map();
    const x = {
      groupHits,
      tagHits,
      untaggedHits: 0,
      onlineHits: 0,
      offlineHits: 0,
      activeModeHits: 0,
      passiveModeHits: 0,
      upgradeableHits: 0,
      unknownVersionHits: 0,
    };
    if (!de) {
      return x;
    }
    const _ = filterServers(
      $e,
      {
        ...$,
        groups: [],
      },
      D,
    );
    for (const Et of _) {
      for (const $t of groupIdsOf(Et)) {
        groupHits.set($t, (groupHits.get($t) || 0) + 1);
      }
    }
    const W = filterServers(
      $e,
      {
        ...$,
        tags: [],
        untagged: false,
      },
      D,
    );
    let untaggedHits = 0;
    for (const Et of W) {
      if (Et.tags.length === 0) {
        untaggedHits += 1;
      }
      for (const $t of Et.tags) {
        tagHits.set($t.name, (tagHits.get($t.name) || 0) + 1);
      }
    }
    const Ne = filterServers(
      $e,
      {
        ...$,
        online: "",
      },
      D,
    );
    let onlineHits = 0;
    let offlineHits = 0;
    for (const Et of Ne) {
      if (Et.isOnline) {
        onlineHits += 1;
      } else {
        offlineHits += 1;
      }
    }
    const xe = filterServers(
      $e,
      {
        ...$,
        mode: "",
      },
      D,
    );
    let activeModeHits = 0;
    let passiveModeHits = 0;
    for (const Et of xe) {
      if (Et.apiMode) {
        activeModeHits += 1;
      } else {
        passiveModeHits += 1;
      }
    }
    const V = filterServers(
      $e,
      {
        ...$,
        version: "",
      },
      D,
    );
    let upgradeableHits = 0;
    let unknownVersionHits = 0;
    for (const Et of V) {
      if (Et.agentVersion) {
        if (isOutdated(Et.agentVersion, D)) {
          upgradeableHits += 1;
        }
      } else {
        unknownVersionHits += 1;
      }
    }
    return {
      groupHits,
      tagHits,
      untaggedHits,
      onlineHits,
      offlineHits,
      activeModeHits,
      passiveModeHits,
      upgradeableHits,
      unknownVersionHits,
    };
  }, [$, de, sa, D, $e]);
  const Ra = useCallback((r, p) => {
    ft((x) => {
      if (x === r) {
        Sn.current = null;
        return null;
      }
      if (p) {
        Sn.current = p;
      }
      return r;
    });
  }, []);
  useEffect(() => {
    if (!We) {
      return;
    }
    const r = (p) => {
      if (!(
        p.key !== "Escape" ||
        p.defaultPrevented ||
        document.querySelector(".ds-dialog")
      )) {
        ft(null);
        Sn.current?.focus();
      }
    };
    window.addEventListener("keydown", r);
    return () => window.removeEventListener("keydown", r);
  }, [We]);
  const Hn = useCallback(() => {
    if (dn.current !== null) {
      window.clearTimeout(dn.current);
      dn.current = null;
    }
  }, []);
  useEffect(() => Hn, [Hn]);
  const Xn = (r) =>
    F((p) => ({
      ...p,
      tags: p.tags.includes(r) ? p.tags.filter((x) => x !== r) : [...p.tags, r],
      untagged: false,
    }));
  const Cr = (dimension, p) => {
    if (dimension === "sort") {
      vt("order");
      kt("asc");
      searchInputRef.current?.focus({
        preventScroll: true,
      });
      return;
    }
    F((x) => {
      switch (dimension) {
        case "online":
          return {
            ...x,
            online: "",
          };
        case "disabledOnly":
          return {
            ...x,
            disabledOnly: false,
          };
        case "enabledOnly":
          return {
            ...x,
            enabledOnly: false,
          };
        case "mode":
          return {
            ...x,
            mode: "",
          };
        case "version":
          return {
            ...x,
            version: "",
          };
        case "group": {
          const _ = x.groups.filter((W) => W !== p);
          return {
            ...x,
            groups: _,
            groupMode: _.length > 1 ? "multiple" : "single",
          };
        }
        case "tag":
          return {
            ...x,
            tags: x.tags.filter((_) => _ !== p),
          };
        case "untagged":
          return {
            ...x,
            untagged: false,
          };
        case "regionCode":
          return {
            ...x,
            regionCode: "",
          };
        case "agentVersion":
          return {
            ...x,
            agentVersion: "",
          };
        case "targetVersion":
          return {
            ...x,
            targetVersion: "",
          };
        case "switching":
          return {
            ...x,
            switching: false,
          };
        default:
          return x;
      }
    });
    searchInputRef.current?.focus({
      preventScroll: true,
    });
  };
  const Ga = () => {
    const r = yn.trim();
    if (!r || r.length > 32) {
      return void n_2("输入 1–32 字的快捷视图名称", "warning");
    }
    if (Ee.error) {
      return void n_2("请先清理损坏的快捷视图记录", "warning");
    }
    if (Ee.items.length >= 10) {
      return void n_2("最多保存 10 个快捷视图，请先删除一个", "warning");
    }
    if (Ee.items.some((Ne) => Ne.name === r)) {
      return void n_2("已有同名快捷视图，请换一个名称", "warning");
    }
    if (we.current !== null) {
      ra();
      if (ge !== $.query) {
        F((Ne) => ({
          ...Ne,
          query: ge,
        }));
      }
    }
    const { query, ...rest } = $;
    const query_1 = ge;
    const groupNames = Object.fromEntries(
      $.groups.map((Ne) => [Ne, sa.get(Ne) || Ne]),
    );
    const G = [
      ...Ee.items,
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        name: r,
        snapshot: {
          query: query_1,
          filters: {
            ...rest,
            groups: [...rest.groups],
            tags: [...rest.tags],
          },
          sort: {
            key: Xe,
            direction: mt,
          },
          sortKey: Xe,
          sortDir: mt,
        },
        groupNames,
      },
    ];
    try {
      savePresets(G);
      ct({
        items: G,
        error: "",
      });
      ie("");
      n_2(`已保存快捷视图「${r}」`, "success");
    } catch (error) {
      n_2(
        error instanceof Error && error.message
          ? error.message
          : "浏览器未能保存快捷视图",
        "warning",
      );
    }
  };
  const Sa = (r) => {
    ra();
    const r_snapshot = r.snapshot;
    const x = r_snapshot.query || "";
    Ae(x);
    F({
      ...emptyFilters(),
      ...r_snapshot.filters,
      query: x,
      groups: [...(r_snapshot.filters.groups || [])],
      tags: [...(r_snapshot.filters.tags || [])],
    });
    const _ = readSort(r_snapshot);
    vt(_.key);
    kt(_.direction);
    if (DESC_DEFAULT_KEYS.has(_.key)) {
      pt("resource");
    }
    n_2(`已应用快捷视图「${r.name}」`, "info");
  };
  const Ar = async (r) => {
    const p = Ee.items.find((W) => W.id === r);
    if (
      !(await confirm({
        title: "删除快捷视图？",
        message: p ? `确认删除快捷视图「${p.name}」？` : "确认删除该快捷视图？",
        confirmLabel: "删除",
        tone: "danger",
      }))
    ) {
      return;
    }
    const _ = Ee.items.filter((W) => W.id !== r);
    try {
      savePresets(_);
      ct({
        items: _,
        error: "",
      });
    } catch {
      n_2("删除快捷视图失败", "error");
    }
  };
  const Pr = async () => {
    if (
      await confirm({
        title: "清理损坏记录？",
        message: "无法读取的快捷视图记录会从此浏览器清除。",
        confirmLabel: "清理记录",
        tone: "danger",
      })
    ) {
      clearPresets();
      ct({
        items: [],
        error: "",
      });
      n_2("已清理损坏的快捷视图记录", "info");
    }
  };
  const draggable = Dt && !Jt && Xe === "order" && mt === "asc" && !Gt;
  const rr = Dt && !Gt;
  const sr = async (r) => {
    if (!c || xn) {
      return;
    }
    const p = new Map(c.servers.map((G) => [G.sid, G]));
    const x = Date.now();
    const _ = r
      .map((G) => p.get(G))
      .filter((G) => !!G)
      .map((G, Ne) => ({
        ...G,
        top: x - Ne,
      }));
    if (_.length !== c.servers.length) {
      return;
    }
    const c_servers = c.servers;
    Cn();
    b({
      ...c,
      servers: _,
    });
    Ia(true);
    try {
      if (
        (
          await runWithToast(() => saveServerOrder(r), {
            action: "更新排序",
            successMessage: "已更新排序",
          })
        ).ok
      ) {
        invalidatePageData("/admin/servers");
      } else {
        b({
          ...c,
          servers: c_servers,
        });
      }
    } finally {
      Ia(false);
    }
  };
  const Ta = (sid, p) => {
    const x = $e.findIndex((G) => G.sid === sid);
    const _ = x + p;
    if (x < 0 || _ < 0 || _ >= $e.length) {
      return;
    }
    const W = $e.map((G) => G.sid);
    W.splice(_, 0, W.splice(x, 1)[0]);
    sr(W);
  };
  const Va = (r, p) => {
    const x = p.trim();
    const _ = Fa.get(r);
    if (!_) {
      return;
    }
    const W = Number(x);
    if (!x || !Number.isInteger(W) || W < 1 || W > $e.length) {
      n_2(`序号范围需在 1–${$e.length} 之间`, "warning");
      Wn((ue) => ue + 1);
      return;
    }
    if (W === _) {
      return;
    }
    const G = $e.map((ue) => ue.sid);
    const Ne = G.indexOf(r);
    if (!(Ne < 0)) {
      G.splice(W - 1, 0, G.splice(Ne, 1)[0]);
      sr(G);
    }
  };
  const ir = (sid) => {
    if (!Un || Un === sid || !draggable) {
      xt(null);
      Yn(null);
      return;
    }
    const p = $e.map((W) => W.sid);
    const x = p.indexOf(Un);
    const _ = p.indexOf(sid);
    xt(null);
    Yn(null);
    if (!(x < 0 || _ < 0)) {
      p.splice(_, 0, p.splice(x, 1)[0]);
      sr(p);
    }
  };
  const Vt = useMemo(() => Le.filter((r) => Zn.has(r.sid)), [Le, Zn]);
  const lr = useMemo(
    () =>
      sn.reduce((acc, item) => {
        if (Zn.has(item.sid)) {
          return acc + 1;
        }
        return acc;
      }, 0),
    [sn, Zn],
  );
  const ja = sn.length > 0 && lr === sn.length;
  const Ls = lr > 0 && !ja;
  const Is = (r) =>
    m((p) => {
      const x = new Set(p);
      sn.forEach((_) => {
        if (r) {
          return x.add(_.sid);
        }
        return x.delete(_.sid);
      });
      return x;
    });
  const or = (sid) =>
    m((p) => {
      const x = new Set(p);
      if (x.has(sid)) {
        x.delete(sid);
      } else {
        x.add(sid);
      }
      return x;
    });
  const as = (members) => {
    Wt(false);
    $n(true);
    m((p) => new Set([...p, ...members.map((x) => x.sid)]));
  };
  const qa = () => {
    $n(false);
    m(new Set());
  };
  const Mr = (mode) => {
    if (le || Vt.length === 0) {
      return;
    }
    const p = Vt.filter((x) => {
      if (mode === "enable") {
        return x.status === 0;
      }
      return x.status !== 0;
    });
    if (p.length === 0) {
      return void n_2(
        mode === "enable"
          ? "所选节点均未停用，无需批量启用（现有私有/公开权限保持不变）"
          : "所选节点均已停用",
        "info",
      );
    }
    je({
      mode,
      targets: p,
      skippedCount: Vt.length - p.length,
      restoreStatus: 2,
    });
  };
  const Os = async () => {
    if (!Nt || le) {
      return;
    }
    const { mode, targets, restoreStatus } = Nt;
    const _ = mode === "disable" ? 0 : restoreStatus;
    ht(true);
    let W = 0;
    let G = 0;
    const why = new Set();
    try {
      for (const ue of targets) {
        try {
          await setServerStatus(ue, _);
          W += 1;
        } catch (error) {
          G += 1;
          why.add(d_2(error, mode === "disable" ? "停用节点" : "启用节点", { method: "POST" }).message);
        }
      }
      const Ne =
        mode === "disable" ? "停用" : _ === 2 ? "恢复为私有" : "恢复为公开";
      n_2(
        G > 0 ? `已${Ne} ${W} 个节点，${G} 个没成功：${[...why].join("；")}` : `已${Ne} ${W} 个节点`,
        G > 0 ? "warning" : "success",
      );
      je(null);
      await mn(true);
    } finally {
      ht(false);
    }
  };
  const cr = async (r) => {
    const p = ++zn.current;
    at((x) => ({
      scanning: true,
      cleaning: false,
      statsOk: false,
      statsError: "",
      total: 0,
      breakdown: [],
      includeBilling: r,
      scannedIncludeBilling: x ? x.scannedIncludeBilling : false,
    }));
    try {
      const x = await scanOrphans(r);
      if (p !== zn.current) {
        return;
      }
      const breakdown = Object.entries(x)
        .filter(
          ([W, G]) => W !== "total" && W !== "includeBilling" && Number(G) > 0,
        )
        .map(([W, G]) => ({
          table: W,
          label: DATA_KIND_LABELS[W] || W,
          count: Number(G),
        }));
      at(
        (W) =>
          W && {
            ...W,
            scanning: false,
            statsOk: true,
            statsError: "",
            total: Number(x.total) || 0,
            breakdown,
            scannedIncludeBilling: r,
          },
      );
    } catch (error) {
      if (p !== zn.current) {
        return;
      }
      const _ = d_2(error, "扫描遗留数据", {
        read: true,
        object: "遗留数据统计",
      });
      at(
        (W) =>
          W && {
            ...W,
            scanning: false,
            statsOk: false,
            statsError: _.message || "扫描遗留数据失败，请重试",
            total: 0,
            breakdown: [],
          },
      );
    }
  };
  const Bs = async () => {
    if (
      !Ze ||
      Ze.cleaning ||
      Ze.scanning ||
      !Ze.statsOk ||
      Ze.scannedIncludeBilling !== Ze.includeBilling ||
      Ze.total <= 0
    ) {
      return;
    }
    at(
      (p) =>
        p && {
          ...p,
          cleaning: true,
        },
    );
    const r = await runWithToast(() => cleanupOrphans(Ze.includeBilling), {
      action: "清理遗留数据",
    });
    if (r.ok) {
      n_2(`已清理 ${Number(r.value.total) || 0} 条遗留数据`, "success");
      at(null);
    } else {
      at(
        (p) =>
          p && {
            ...p,
            cleaning: false,
          },
      );
    }
  };
  const Us = 4 + (De.quickGroup ? 1 : 0) + (De.status ? 1 : 0);
  const colSpan = (Gt || Dt ? 1 : 0) + (Ie === "resource" ? 5 : Us);
  const Tr = (r, p) => {
    const defaultValue = Fa.get(r.sid) || 1;
    const _ = agentVersionStatus(r.agentVersion, D, U);
    const W = displayVersion(r.agentVersion);
    const checked = Zn.has(r.sid);
    const Ne = `${p}:${r.sid}`;
    const ue = We === Ne;
    const Re = protocolLabel(r.protocolBadge);
    const rowIpv6 = !Ge && r.ipv6 && r.ipv6 !== r.host ? r.ipv6 : ""; // 隐藏地址时，上面那行「主机地址已隐藏」就够了
    const copyIpv6 = async () => {
      const copied = await copyText(r.ipv6);
      n_2(
        copied ? "已复制 IPv6 地址" : "复制失败",
        copied ? "success" : "warning",
      );
    };
    const xe = Ie === "resource" ? ut.get(r.sid) : undefined;
    const St = groupIdsOf(r);
    const ze =
      r.group_names.length > 0
        ? r.group_names.map((V, qe) => ({
            id: St[qe] || "",
            name: V,
          }))
        : [
            {
              id: St[0] || "default",
              name: c?.defaultGroupName || "默认分组",
            },
          ];
    return [
      <tr
        className={`srv-row${I === r.sid ? " srv-row-located" : ""}`}
        data-server-sid={r.sid}
        data-selected={checked ? "true" : undefined}
        data-dragging={Un === r.sid ? "true" : undefined}
        data-drop-target={La === r.sid ? "true" : undefined}
        draggable={draggable}
        onDragStart={() => draggable && xt(r.sid)}
        onDragOver={(V) => {
          if (draggable) {
            V.preventDefault();
            edgeAutoScroll(V.clientY, V.currentTarget);
            if (La !== r.sid) {
              Yn(r.sid);
            }
          }
        }}
        onDrop={(V) => {
          if (draggable) {
            V.preventDefault();
            ir(r.sid);
          }
        }}
        onDragEnd={() => {
          xt(null);
          Yn(null);
        }}
        onTouchStart={(V) => {
          if (Gt || Dt) {
            return;
          }
          if (V.touches.length !== 1) {
            Hn();
            return;
          }
          if (
            !V.target?.closest(
              "button, a, input, select, textarea, label, [role='button']",
            )
          ) {
            Hn();
            dn.current = window.setTimeout(() => {
              dn.current = null;
              Zt({
                sid: r.sid,
                focusGroup: false,
              });
            }, 500);
          }
        }}
        onTouchEnd={Hn}
        onTouchMove={Hn}
        onTouchCancel={Hn}
        key={Ne}
      >
        {Gt ? (
          <td className="srv-col-leading" data-label="选择">
            <Checkbox
              ariaLabel={`选择 ${r.name}`}
              checked={checked}
              onChange={() => or(r.sid)}
            />
          </td>
        ) : Dt ? (
          <td className="srv-col-leading" data-label="序号">
            <div className="flex items-center gap-1">
              <IconButton
                size="sm"
                variant="ghost"
                icon="drag"
                className="srv-drag-handle"
                disabled={!draggable || xn}
                label={`拖动排序 ${r.name}`}
                tooltip={
                  draggable
                    ? "拖动或使用上下方向键调整顺序"
                    : "清空筛选并按全局序号查看时可拖动"
                }
                onPointerDown={(event) => {
                  if (!(!draggable || xn)) {
                    Ba.current = startRowDrag({
                      event,
                      sourceId: r.sid,
                      rowSelector: "tr.srv-row[data-server-sid]",
                      idAttr: "data-server-sid",
                      onStart: (qe) => {
                        xt(qe);
                        Yn(qe);
                      },
                      onTargetChange: Yn,
                      onCommit: (qe, Ct) => {
                        const Et = Rt.current.findIndex(($t) => $t.sid === Ct);
                        if (Et >= 0) {
                          Va(qe, String(Et + 1));
                        }
                      },
                      onEnd: () => {
                        Ba.current = null;
                        xt(null);
                        Yn(null);
                      },
                    });
                  }
                }}
                onKeyDown={(V) => {
                  if (draggable) {
                    if (V.key === "ArrowUp") {
                      V.preventDefault();
                      Ta(r.sid, -1);
                    } else if (V.key === "ArrowDown") {
                      V.preventDefault();
                      Ta(r.sid, 1);
                    }
                  }
                }}
              />
              {draggable ? (
                <>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon="move-up"
                    disabled={xn || defaultValue <= 1}
                    label={`上移 ${r.name}`}
                    onClick={() => Ta(r.sid, -1)}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon="move-down"
                    disabled={xn || defaultValue >= $e.length}
                    label={`下移 ${r.name}`}
                    onClick={() => Ta(r.sid, 1)}
                  />
                </>
              ) : null}
              <input
                type="number"
                min={1}
                max={$e.length}
                className="srv-order-input"
                defaultValue={defaultValue}
                aria-label={`${r.name} 序号`}
                disabled={!rr || xn}
                onBlur={(V) =>
                  V.target.value.trim() !== String(defaultValue) &&
                  Va(r.sid, V.target.value)
                }
                onKeyDown={(V) => V.key === "Enter" && V.target.blur()}
                key={`${r.sid}-${defaultValue}-${Aa}`}
              />
            </div>
          </td>
        ) : null}
        <td data-label="服务器">
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <a
                className="srv-name-link"
                href={`/stats/${encodeURIComponent(r.sid)}`}
                data-tooltip={`查看 ${r.name} 监控详情`}
              >
                {r.name}
              </a>
              {Re ? (
                <span data-protocol-badge>
                  <Badge tone="info">{Re}</Badge>
                </span>
              ) : null}
              {r.countryCode ? (
                <span
                  className="srv-region-pill"
                  data-tooltip={`${r.countryName || c_2(r.countryCode)} (${r.countryCode.toUpperCase()})`}
                >
                  <CountryFlag code={r.countryCode} size="xs" />
                  <span>{r.countryName || c_2(r.countryCode)}</span>
                </span>
              ) : null}
            </div>
            <div className="srv-sub-text flex items-center gap-1.5">
              {r.host ? (
                <button
                  type="button"
                  className="srv-host-copy"
                  data-tooltip="点击复制主机地址"
                  aria-label={`复制 ${r.name} 主机地址`}
                  onClick={async () => {
                    const V = await copyText(r.host);
                    n_2(
                      V ? "已复制主机地址" : "复制失败",
                      V ? "success" : "warning",
                    );
                  }}
                >
                  {Ge ? "主机地址已隐藏" : r.host}
                </button>
              ) : (
                <span>{Ge ? "主机地址已隐藏" : r.sid}</span>
              )}
              {r.platformInfo ? (
                <span>
                  {"· "}
                  {r.platformInfo}
                </span>
              ) : null}
            </div>
            {rowIpv6 ? (
              <div className="srv-sub-text flex items-center gap-1.5">
                <button
                  type="button"
                  className="srv-host-copy"
                  data-row-ipv6
                  data-tooltip={`点击复制 ${rowIpv6}`}
                  aria-label={`复制 ${r.name} IPv6 地址`}
                  onClick={copyIpv6}
                >
                  {shortIpv6(rowIpv6)}
                </button>
              </div>
            ) : null}
            {r.reportSwitch ? (
              <div
                className="srv-muted-note flex flex-wrap items-center gap-1.5"
                style={{
                  maxWidth: "420px",
                  overflowWrap: "anywhere",
                }}
                data-report-switch={r.reportSwitch.status}
              >
                <Badge
                  tone={
                    r.reportSwitch.status === "failed" ? "danger" : "warning"
                  }
                >
                  {`上报地址${REPORT_SWITCH_LABELS[r.reportSwitch.status] || ""}`}
                </Badge>
                <span>{reportSwitchNote(r.reportSwitch)}</span>
              </div>
            ) : null}
          </div>
        </td>
        {Ie === "resource" ? (
          <>
            <td data-label="CPU / 内存 / 硬盘">
              <div className="flex flex-col gap-1 min-w-[160px]">
                {[
                  {
                    key: "cpu",
                    label: "CPU",
                    val: xe?.cpu ?? null,
                  },
                  {
                    key: "mem",
                    label: "内存",
                    val: xe?.mem ?? null,
                  },
                  {
                    key: "disk",
                    label: "硬盘",
                    val: xe?.disk ?? null,
                  },
                ].map((V) => {
                  const qe = `${(V.val !== null ? Math.max(0, Math.min(100, V.val)) : 0).toFixed(1)}%`;
                  return (
                    <div
                      className="srv-resource-metric"
                      data-level={usageLevel(V.val)}
                      key={V.key}
                    >
                      <span className="srv-resource-metric-label">
                        {V.label}
                      </span>
                      <span className="srv-resource-track">
                        <span
                          className="srv-resource-fill"
                          style={{
                            width: qe,
                          }}
                        />
                      </span>
                      <span className="srv-resource-val">
                        {V.val !== null ? `${Math.round(V.val)}%` : "—"}
                      </span>
                    </div>
                  );
                })}
                {xe?.diskDetail ? (
                  <span
                    className="srv-sub-text"
                    data-tooltip={xe.diskTip || undefined}
                  >
                    {xe.diskDetail}
                  </span>
                ) : null}
              </div>
            </td>
            <td data-label="本周期流量">
              {xe?.traffic ? (
                xe.traffic.failed ? (
                  <Badge tone="warning">读取失败</Badge>
                ) : xe.traffic.unlimited || xe.traffic.percent === null ? (
                  <div className="flex flex-col min-w-0">
                    <span className="srv-mono-text">
                      {t_3(xe.traffic.used, xe.traffic.unitBase)}
                    </span>
                    <span className="srv-sub-text">不限量</span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5 items-start">
                    <Badge
                      tone={
                        xe.traffic.percent >= 90
                          ? "danger"
                          : xe.traffic.percent >= 80
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {p_4(xe.traffic.percent)}
                    </Badge>
                    <span className="srv-sub-text">
                      {t_3(xe.traffic.used, xe.traffic.unitBase)}
                      {" /"} {t_3(xe.traffic.limit, xe.traffic.unitBase)}
                    </span>
                  </div>
                )
              ) : (
                <span className="srv-sub-text">—</span>
              )}
            </td>
            <td data-label="到期时间">
              {xe?.expire ? (
                <Badge
                  tone={
                    xe.expire.days < 999 && xe.expire.days <= 3
                      ? "danger"
                      : xe.expire.days < 999 && xe.expire.days <= 10
                        ? "warning"
                        : "neutral"
                  }
                >
                  {xe.expire.text}
                </Badge>
              ) : (
                <span className="srv-sub-text">—</span>
              )}
            </td>
          </>
        ) : (
          <>
            {De.quickGroup ? (
              <td data-label="分组">
                <div className="srv-group-cell">
                  <div className="srv-group-badges flex flex-wrap gap-1 min-w-0">
                    {ze.map((V) => (
                      <button
                        type="button"
                        className="inline-flex items-center p-0 border-0 bg-transparent cursor-pointer"
                        aria-label={`按分组 ${V.name} 筛选`}
                        onClick={() => V.id && ar(V.id)}
                        key={`${V.id}:${V.name}`}
                      >
                        <Badge>{V.name}</Badge>
                      </button>
                    ))}
                  </div>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon="edit"
                    label={`修改 ${r.name} 所属分组`}
                    tooltip="修改所属分组"
                    onClick={() =>
                      Zt({
                        sid: r.sid,
                        focusGroup: true,
                      })
                    }
                  />
                </div>
              </td>
            ) : null}
            {De.status ? (
              <td data-label="状态">
                <div className="srv-status-stack flex flex-wrap items-center gap-1.5">
                  {
                    <Badge tone={r.isOnline ? "success" : "danger"} dot>
                      {r.isOnline ? "在线" : "离线"}
                    </Badge>
                  }
                  <Badge tone={statusTone(r.status)}>
                    {statusLabel(r.status)}
                  </Badge>
                </div>
              </td>
            ) : null}
            <td data-label="Agent">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={r.apiMode ? "accent" : "neutral"}>
                  {r.apiMode ? "主动" : "被动"}
                </Badge>
                <span
                  className="srv-mono-text"
                  data-tooltip={
                    _.key === "missing" || _.key === "unknown"
                      ? _.tooltip
                      : undefined
                  }
                >
                  {W || "未上报"}
                </span>
                {_.label ? (
                  <Badge
                    tone={_.key === "upgradeable" ? "warning" : "neutral"}
                    data-agent-version-state={_.key}
                    data-tooltip={_.tooltip || undefined}
                  >
                    {_.label}
                  </Badge>
                ) : null}
              </div>
            </td>
            <td data-label="标签" className="srv-tags-col">
              <div className="flex flex-wrap items-center gap-1">
                {r.tags.slice(0, 3).map((V) => {
                  const qe = validColor(V.color);
                  const Ct = qe ? (
                    <span
                      className="srv-tag-color-dot"
                      style={{
                        "--tag-color": qe,
                      }}
                    />
                  ) : null;
                  if (V.href === `/go/${encodeURIComponent(r.sid)}`) {
                    return (
                      <a
                        className="inline-flex items-center no-underline"
                        href={V.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        key={V.id || V.name}
                      >
                        <Badge tone="accent">
                          {Ct}
                          {V.name}
                        </Badge>
                      </a>
                    );
                  }
                  return (
                    <button
                      type="button"
                      className="inline-flex items-center p-0 border-0 bg-transparent cursor-pointer"
                      aria-label={`按标签 ${V.name} 筛选`}
                      onClick={() => Xn(V.name)}
                      key={V.id || V.name}
                    >
                      <Badge>
                        {Ct}
                        {V.name}
                      </Badge>
                    </button>
                  );
                })}
                {r.tags.length > 3 ? (
                  <button
                    type="button"
                    className="inline-flex items-center p-0 border-0 bg-transparent cursor-pointer"
                    aria-label={`展开 ${r.name} 全部标签`}
                    onClick={(V) => Ra(Ne, V.currentTarget)}
                  >
                    <Badge>+{r.tags.length - 3}</Badge>
                  </button>
                ) : null}
                <IconButton
                  size="sm"
                  variant="ghost"
                  icon="tag"
                  label={`编辑 ${r.name} 标签`}
                  tooltip="编辑标签"
                  onClick={() => va(r)}
                />
              </div>
            </td>
          </>
        )}
        <td className="srv-col-actions" data-label="操作">
          <div className="srv-row-actions flex items-center justify-end gap-1">
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={ue}
              aria-label={`速览 ${r.name}`}
              onClick={(V) => Ra(Ne, V.currentTarget)}
            >
              速览
            </Button>
            <a
              className="ds-button"
              data-size="sm"
              data-variant="ghost"
              href={`/stats/${encodeURIComponent(r.sid)}`}
              aria-label={`查看 ${r.name} 详情`}
            >
              详情
            </a>
            <Button
              size="sm"
              onClick={() =>
                navigate(`/admin/servers/${encodeURIComponent(r.sid)}`)
              }
            >
              编辑
            </Button>
            <a
              className="ds-button"
              data-size="sm"
              data-shape="square"
              href={`/stats/${encodeURIComponent(r.sid)}#terminal`}
              aria-label={`打开 ${r.name} 终端`}
              data-tooltip="打开终端"
            >
              <I_2 name="terminal" size="xs" />
            </a>
            <IconButton
              size="sm"
              icon="more"
              label={`${r.name} 更多操作`}
              tooltip="更多操作"
              onClick={() =>
                Zt({
                  sid: r.sid,
                  focusGroup: false,
                })
              }
            />
          </div>
        </td>
      </tr>,
      ue ? (
        <tr className="srv-peek-row" key={`${Ne}:peek`}>
          <td colSpan={colSpan}>
            <section
              className="srv-peek-panel"
              aria-label={`${r.name} 行内速览`}
            >
              <div className="srv-peek-grid">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="srv-impact-title">身份与网络</div>
                    <span
                      data-peek-online={r.sid}
                      data-online={r.isOnline ? "true" : "false"}
                    >
                      <Badge tone={r.isOnline ? "success" : "danger"} dot>
                        {r.isOnline ? "在线" : "离线"}
                      </Badge>
                    </span>
                  </div>
                  <div className="srv-peek-kv">
                    <span className="srv-fact-label">系统</span>
                    <span data-peek-platform>
                      {r.platformInfo || "未知系统"}
                    </span>
                  </div>
                  <div className="srv-peek-kv">
                    <span className="srv-fact-label">SID</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="srv-mono-text">{r.sid}</code>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="copy"
                        aria-label={`复制 ${r.name} 完整 SID`}
                        onClick={async () => {
                          const V = await copyText(r.sid);
                          n_2(
                            V ? "已复制完整 SID" : "复制失败",
                            V ? "success" : "warning",
                          );
                        }}
                      >
                        复制 SID
                      </Button>
                    </div>
                  </div>
                  <div className="srv-peek-kv">
                    <span className="srv-fact-label">主机</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="srv-mono-text">
                        {Ge ? "主机地址已隐藏" : r.host || "—"}
                      </span>
                      {r.host ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="copy"
                          onClick={async () => {
                            const V = await copyText(r.host);
                            n_2(
                              V ? "已复制主机地址" : "复制失败",
                              V ? "success" : "warning",
                            );
                          }}
                        >
                          复制主机
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {r.ipv6 ? (
                    <div className="srv-peek-kv">
                      <span className="srv-fact-label">IPv6</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="srv-mono-text break-all">
                          {Ge ? "IPv6 地址已隐藏" : r.ipv6}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="copy"
                          onClick={copyIpv6}
                        >
                          复制 IPv6
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  <div className="srv-peek-kv">
                    <span className="srv-fact-label">协议</span>
                    <span>
                      {Re ? <Badge tone="info">{Re}</Badge> : "未标记"}
                    </span>
                  </div>
                  <div className="srv-peek-kv" data-peek-agent-runtime>
                    <span className="srv-fact-label">Agent</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={r.apiMode ? "accent" : "neutral"}>
                        {r.apiMode ? "主动" : "被动"}
                      </Badge>
                      <span
                        className="srv-mono-text"
                        data-tooltip={
                          _.key === "missing" || _.key === "unknown"
                            ? _.tooltip
                            : undefined
                        }
                      >
                        {W || "未上报"}
                      </span>
                      {_.label ? (
                        <Badge
                          tone={_.key === "upgradeable" ? "warning" : "neutral"}
                          data-tooltip={_.tooltip || undefined}
                        >
                          {_.label}
                        </Badge>
                      ) : null}
                      {r.lastReportTime ? (
                        <span className="srv-muted-note">
                          最近上报：{relativeTime(r.lastReportTime)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="srv-impact-title">
                    分组与全部标签（{r.tags.length}）
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {ze.map((V) => (
                      <button
                        type="button"
                        className="inline-flex items-center p-0 border-0 bg-transparent cursor-pointer"
                        onClick={() => V.id && ar(V.id)}
                        key={`${V.id}:${V.name}`}
                      >
                        <Badge tone="neutral">{V.name}</Badge>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {r.tags.length > 0 ? (
                      r.tags.map((V) => {
                        if (V.href === `/go/${encodeURIComponent(r.sid)}`) {
                          return (
                            <a
                              className="inline-flex items-center no-underline"
                              href={V.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              key={V.id || V.name}
                            >
                              <Badge tone="accent">{V.name}</Badge>
                            </a>
                          );
                        }
                        return (
                          <button
                            type="button"
                            className="inline-flex items-center p-0 border-0 bg-transparent cursor-pointer"
                            onClick={() => Xn(V.name)}
                            key={V.id || V.name}
                          >
                            <Badge tone="accent">{V.name}</Badge>
                          </button>
                        );
                      })
                    ) : (
                      <span className="srv-sub-text">暂无标签</span>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-3">
                <a
                  className="ds-button"
                  data-size="sm"
                  href={`/stats/${encodeURIComponent(r.sid)}`}
                >
                  查看详情
                </a>
                <a
                  className="ds-button"
                  data-size="sm"
                  href={`/stats/${encodeURIComponent(r.sid)}#terminal`}
                >
                  打开终端
                </a>
                <Button
                  size="sm"
                  onClick={() =>
                    navigate(`/admin/servers/${encodeURIComponent(r.sid)}`)
                  }
                >
                  编辑配置
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    Zt({
                      sid: r.sid,
                      focusGroup: false,
                    })
                  }
                >
                  管理与检测
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => {
                    ft(null);
                    Sn.current?.focus();
                  }}
                >
                  收起速览
                </Button>
              </div>
            </section>
          </td>
        </tr>
      ) : null,
    ];
  };
  return (
    <div className="admin-entry-stack srv-page" data-admin-page-view="servers">
      <PageHeader
        className="srv-page-header"
        title="服务器管理"
        actions={
          <>
            <button
              type="button"
              className="ds-button"
              data-size="sm"
              aria-label="升级 Agent"
              data-tooltip="对当前筛选范围内的落后节点进行升级核查与批量升级"
              onClick={() => {
                if (Le.length === 0) {
                  return void n_2("当前筛选结果中没有可处理的节点", "warning");
                }
                un({
                  scopeLabel: Jt ? "当前筛选范围" : "当前列表",
                  targets: [...Le],
                });
              }}
            >
              <I_2 name="upgrade" size="sm" />
              <span className="srv-header-label">升级 Agent</span>
              {fn.upgradeable > 0 ? (
                <Badge tone="warning">{fn.upgradeable}</Badge>
              ) : null}
            </button>
            <button
              ref={ye}
              type="button"
              className="ds-button"
              data-size="sm"
              aria-haspopup="menu"
              aria-expanded={ke}
              aria-label="维护"
              data-tooltip="维护"
              data-maintenance-trigger=""
              onClick={() => He((r) => !r)}
            >
              <I_2 name="more" size="sm" />
              <span className="srv-header-label">维护</span>
            </button>
            <Button
              size="sm"
              variant="primary"
              icon="add"
              aria-label="添加服务器"
              onClick={() => navigate("/admin/servers/add")}
            >
              <span className="srv-add-full">添加服务器</span>
              <span className="srv-add-short">新增</span>
            </Button>
          </>
        }
      >
        <SubTabs
          ariaLabel="服务器管理视图切换"
          variant="line"
          transition
          value={o}
          onChange={ns}
          items={[
            {
              id: "list",
              label: "服务器列表",
              count: S ? undefined : fn.total,
              countLoading: S,
            },
            {
              id: "active-probes",
              label:
                ia > 0 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span>主动模式节点</span>
                    <Badge tone="danger">
                      {ia}
                      {" 异常"}
                    </Badge>
                  </span>
                ) : (
                  "主动模式节点"
                ),
              count: ia > 0 || S ? undefined : kn.length || fn.activeMode,
              countLoading: ia === 0 && S,
            },
          ]}
        />
      </PageHeader>
      <TabPanel tabKey={o} className="admin-entry-stack min-w-0">
        {o === "list" && !S && fn.upgradeable > 0 ? (
          <Banner
            tone="info"
            icon="upgrade"
            actions={
              <>
                {$.version === "upgradeable" ? null : (
                  <Button
                    size="sm"
                    onClick={() => F((r) => ({ ...r, version: "upgradeable" }))}
                  >
                    查看
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    un({
                      scopeLabel: "全部落后节点",
                      targets: $e.filter((r) => isOutdated(r.agentVersion, D)),
                    })
                  }
                >
                  升级
                </Button>
              </>
            }
          >
            {`有 ${fn.upgradeable} 台节点的 Agent 可以升级到 ${displayVersion(D)}，升级不影响历史数据`}
          </Banner>
        ) : null}
        {o === "list" && !S && fn.switching.total > 0 ? (
          <Banner
            tone="warning"
            actions={
              $.switching ? null : (
                <Button
                  size="sm"
                  onClick={() => F((r) => ({ ...r, switching: true }))}
                >
                  查看
                </Button>
              )
            }
          >
            {`有 ${fn.switching.total} 台节点还没切到新地址（${[
              fn.switching.switching
                ? `${fn.switching.switching} 台切换中`
                : "",
              fn.switching.offline ? `${fn.switching.offline} 台离线` : "",
              fn.switching.failed ? `${fn.switching.failed} 台没切成` : "",
            ]
              .filter(Boolean)
              .join("，")}），全部切完前不要停用旧地址。${
              fn.switching.offline
                ? "离线的连上后自动切换；旧地址已经不能用的，要到节点上重新运行安装命令"
                : ""
            }`}
          </Banner>
        ) : null}
        {o === "active-probes" ? (
          <ActiveProbesTab onMutated={() => void mn(true)} onRowsLoaded={J} />
        ) : (
          <Card padded={false}>
            <div
              ref={ae}
              className="srv-toolbar-wrap"
              onKeyDown={(r) => {
                if (
                  r.target === searchInputRef.current &&
                  r.key === "Backspace" &&
                  !ge &&
                  !r.nativeEvent.isComposing &&
                  rn.length > 0
                ) {
                  r.preventDefault();
                  const p = rn[rn.length - 1];
                  Cr(p.dimension, p.value);
                }
              }}
            >
              <ListToolbar
                className="srv-toolbar-primary"
                search={ge}
                searchInputRef={searchInputRef}
                onSearchChange={onSearchChange}
                searchPlaceholder="搜索名称、主机、分组、标签或地区"
                searchAriaLabel="搜索服务器"
                filters={
                  <>
                    {_e ? (
                      <a
                        className="ds-button"
                        data-size="sm"
                        href="/admin/dashboard"
                        aria-label="返回控制台"
                      >
                        <I_2 name="layout-dashboard" size="xs" />
                        <span>返回控制台</span>
                      </a>
                    ) : null}
                    <RegionPicker
                      mode="select"
                      size="sm"
                      className="srv-toolbar-select"
                      ariaLabel="按地区筛选"
                      codes={codes}
                      allowEmpty
                      emptyLabel="全部地区"
                      value={$.regionCode}
                      onChange={(regionCode) =>
                        F((p) => ({
                          ...p,
                          regionCode,
                        }))
                      }
                    />
                    <Button
                      size="sm"
                      icon="filter"
                      aria-expanded={de}
                      onClick={() =>
                        H((r) => {
                          const p = !r;
                          saveWorkbenchOpen(p);
                          return p;
                        })
                      }
                    >
                      筛选
                      {ya.length > 0 ? (
                        <Badge tone="accent">{ya.length}</Badge>
                      ) : null}
                    </Button>
                    {Jt || er ? (
                      <Button size="sm" icon="clear-filter" onClick={xr}>
                        重置
                      </Button>
                    ) : null}
                  </>
                }
              />
              <div className="admin-toolbar srv-toolbar-secondary">
                <div className="admin-toolbar-left">
                  <div
                    className="ds-segmented srv-status-segmented"
                    data-size="sm"
                    role="group"
                    aria-label="状态筛选"
                  >
                    <button
                      type="button"
                      aria-pressed={
                        !$.online &&
                        !$.disabledOnly &&
                        !$.enabledOnly &&
                        !$.version &&
                        !$.switching
                      }
                      onClick={() =>
                        F((r) => ({
                          ...r,
                          online: "",
                          disabledOnly: false,
                          enabledOnly: false,
                          version: "",
                          switching: false,
                        }))
                      }
                    >
                      {"全部 "}
                      {fn.total}
                    </button>
                    <button
                      type="button"
                      aria-pressed={$.online === "online"}
                      onClick={() =>
                        F((r) => ({
                          ...r,
                          online: r.online === "online" ? "" : "online",
                        }))
                      }
                    >
                      {"在线 "}
                      {fn.online}
                    </button>
                    <button
                      type="button"
                      aria-pressed={$.online === "offline"}
                      onClick={() =>
                        F((r) => ({
                          ...r,
                          online: r.online === "offline" ? "" : "offline",
                        }))
                      }
                    >
                      {"离线 "}
                      {fn.offline}
                    </button>
                    <button
                      type="button"
                      aria-pressed={$.version === "upgradeable"}
                      onClick={() =>
                        F((r) => ({
                          ...r,
                          version:
                            r.version === "upgradeable" ? "" : "upgradeable",
                        }))
                      }
                    >
                      {"落后 "}
                      {fn.upgradeable}
                    </button>
                    <button
                      type="button"
                      aria-pressed={$.disabledOnly}
                      onClick={() =>
                        F((r) => ({
                          ...r,
                          disabledOnly: !r.disabledOnly,
                          enabledOnly: false,
                        }))
                      }
                    >
                      {"停用 "}
                      {fn.disabled}
                    </button>
                  </div>
                </div>
                <div className="admin-toolbar-actions">
                  <SegmentedControl
                    size="sm"
                    role="group"
                    ariaLabel="列表组织方式"
                    value={pe}
                    onChange={(r) => {
                      Ue(r);
                      saveOrganization(r);
                    }}
                    options={[
                      {
                        value: "flat",
                        label: "平铺",
                      },
                      {
                        value: "grouped",
                        label: "按组",
                      },
                    ]}
                  />
                  <Button
                    size="sm"
                    icon="selection-mode"
                    aria-pressed={Gt}
                    onClick={() => {
                      if (Gt) {
                        qa();
                      } else {
                        Wt(false);
                        $n(true);
                      }
                    }}
                  >
                    批量操作
                  </Button>
                  <Button
                    size="sm"
                    icon="sort-order"
                    aria-pressed={Dt}
                    tooltip={
                      Jt
                        ? "筛选态下可直接输入全局序号调序；清空筛选可拖动"
                        : "拖动或输入序号调整顺序"
                    }
                    onClick={() => {
                      if (!Dt) {
                        qa();
                        ft(null);
                        vt("order");
                        kt("asc");
                      }
                      Wt((r) => !r);
                    }}
                  >
                    调序
                  </Button>
                  <button
                    ref={Pe}
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    aria-haspopup="true"
                    aria-expanded={Ve}
                    aria-label="视图"
                    data-view-menu-trigger=""
                    onClick={() => K((r) => !r)}
                  >
                    <I_2 name="columns-3" size="sm" />
                    <span>视图</span>
                    <I_2 name="expand" size="xs" tone="muted" />
                  </button>
                </div>
              </div>
              {rn.length > 0 ? (
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="region"
                  aria-label="已生效筛选条件"
                >
                  {(it && !Yt && rn.length > 2 ? rn.slice(0, 2) : rn).map(
                    (r) => (
                      <span className="srv-condition-chip" key={r.id}>
                        <span>{r.label}</span>
                        <button
                          type="button"
                          className="srv-tag-chip-del"
                          aria-label={`移除条件 ${r.label}`}
                          onClick={() => Cr(r.dimension, r.value)}
                        >
                          <I_2 name="close" size="xs" />
                        </button>
                      </span>
                    ),
                  )}
                  {it && rn.length > 2 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      data-conditions-more
                      aria-expanded={Yt}
                      onClick={() => E((r) => !r)}
                    >
                      {Yt ? "收起条件" : `+${rn.length - 2} 条件`}
                    </Button>
                  ) : null}
                  <span className="srv-muted-note">
                    {"命中 "}
                    {Le.length}
                    {" 台"}
                  </span>
                </div>
              ) : null}
              {de ? (
                <div
                  className="srv-filter-workbench"
                  role="region"
                  aria-label="组合筛选与快捷视图"
                >
                  <div className="srv-filter-grid">
                    <div className="flex flex-col gap-2">
                      <span className="srv-field-label">
                        在线状态、上报模式与版本
                      </span>
                      <SegmentedControl
                        size="sm"
                        ariaLabel="分面在线状态筛选"
                        value={$.online}
                        onChange={(online) =>
                          F((p) => ({
                            ...p,
                            online,
                          }))
                        }
                        options={[
                          {
                            value: "",
                            label: "全部状态",
                          },
                          {
                            value: "online",
                            label: `在线 (${Ot.onlineHits})`,
                          },
                          {
                            value: "offline",
                            label: `离线 (${Ot.offlineHits})`,
                          },
                        ]}
                      />
                      <SegmentedControl
                        size="sm"
                        ariaLabel="上报模式筛选"
                        value={$.mode}
                        onChange={(mode) =>
                          F((p) => ({
                            ...p,
                            mode,
                          }))
                        }
                        options={[
                          {
                            value: "",
                            label: "全部模式",
                          },
                          {
                            value: "active",
                            label: `主动 (${Ot.activeModeHits})`,
                          },
                          {
                            value: "passive",
                            label: `被动 (${Ot.passiveModeHits})`,
                          },
                        ]}
                      />
                      <SegmentedControl
                        size="sm"
                        ariaLabel="Agent 版本筛选"
                        value={$.version}
                        onChange={(version) =>
                          F((p) => ({
                            ...p,
                            version,
                          }))
                        }
                        options={[
                          {
                            value: "",
                            label: "全部版本",
                          },
                          {
                            value: "upgradeable",
                            label: `版本落后 (${Ot.upgradeableHits})`,
                          },
                          {
                            value: "unknown",
                            label: `版本未知 (${Ot.unknownVersionHits})`,
                          },
                        ]}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="srv-field-label">分组筛选</span>
                          <SegmentedControl
                            size="sm"
                            role="group"
                            ariaLabel="分组选择模式"
                            value={$.groupMode}
                            onChange={(groupMode) =>
                              F((p) => ({
                                ...p,
                                groupMode,
                                groups:
                                  groupMode === "single" && p.groups.length > 1
                                    ? [p.groups[0]]
                                    : p.groups,
                              }))
                            }
                            options={[
                              {
                                value: "single",
                                label: "单选",
                              },
                              {
                                value: "multiple",
                                label: "多选",
                              },
                            ]}
                          />
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="refresh"
                            onClick={() => void mn(true)}
                          >
                            刷新分组
                          </Button>
                          {$.groups.length > 0 ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                F((r) => ({
                                  ...r,
                                  groups: [],
                                  groupMode: "single",
                                }))
                              }
                            >
                              清除分组
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {Qt.length > 12 ? (
                        <Input
                          size="sm"
                          type="search"
                          placeholder="搜索分组…"
                          aria-label="筛选分组列表"
                          value={gt}
                          onChange={(r) => It(r.target.value)}
                        />
                      ) : null}
                      <div className="flex flex-wrap gap-1.5">
                        {Qt.filter(
                          (r) =>
                            !gt.trim() ||
                            r.name
                              .toLowerCase()
                              .includes(gt.trim().toLowerCase()),
                        ).map((r) => {
                          const p = $.groups.includes(r.id);
                          const x = Ot.groupHits.get(r.id) ?? 0;
                          return (
                            <Button
                              size="sm"
                              variant={p ? "primary" : "default"}
                              aria-pressed={p}
                              onClick={() => ar(r.id)}
                              key={r.id}
                            >
                              {r.name}
                              {" ("}
                              {x})
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="srv-field-label">标签多选</span>
                        <SegmentedControl
                          size="sm"
                          ariaLabel="标签匹配模式"
                          value={$.tagMode}
                          onChange={(tagMode) =>
                            F((p) => ({
                              ...p,
                              tagMode,
                            }))
                          }
                          options={[
                            {
                              value: "or",
                              label: "任一",
                            },
                            {
                              value: "and",
                              label: "全部",
                            },
                          ]}
                        />
                        {$.tags.length > 0 || $.untagged ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              F((r) => ({
                                ...r,
                                tags: [],
                                untagged: false,
                              }))
                            }
                          >
                            清除标签
                          </Button>
                        ) : null}
                      </div>
                      {Xa.length > 12 ? (
                        <Input
                          size="sm"
                          type="search"
                          placeholder="搜索标签…"
                          aria-label="筛选标签列表"
                          value={tn}
                          onChange={(r) => jn(r.target.value)}
                        />
                      ) : null}
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant={$.untagged ? "primary" : "default"}
                          aria-pressed={$.untagged}
                          onClick={() =>
                            F((r) => ({
                              ...r,
                              untagged: !r.untagged,
                              tags: r.untagged ? r.tags : [],
                            }))
                          }
                        >
                          未加标签 ({Ot.untaggedHits})
                        </Button>
                        {Xa.filter(
                          (r) =>
                            !tn.trim() ||
                            r.name
                              .toLowerCase()
                              .includes(tn.trim().toLowerCase()),
                        ).map((r) => {
                          const p = $.tags.includes(r.name);
                          const x = Ot.tagHits.get(r.name) ?? r.count;
                          return (
                            <Button
                              size="sm"
                              variant={p ? "primary" : "default"}
                              aria-pressed={p}
                              onClick={() => Xn(r.name)}
                              key={r.name}
                            >
                              {r.name}
                              {" ("}
                              {x})
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="srv-presets-bar">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="srv-field-label">
                        快捷视图（{Ee.items.length}/10）
                      </span>
                      {Ee.items.map((r) => (
                        <span className="srv-condition-chip" key={r.id}>
                          <button
                            type="button"
                            className="srv-preset-apply"
                            onClick={() => Sa(r)}
                          >
                            {r.name}
                          </button>
                          <button
                            type="button"
                            className="srv-tag-chip-del"
                            aria-label={`删除快捷视图 ${r.name}`}
                            onClick={() => Ar(r.id)}
                          >
                            <I_2 name="close" size="xs" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        size="sm"
                        className="srv-preset-input"
                        maxLength={32}
                        value={yn}
                        placeholder="输入视图名称"
                        aria-label="快捷视图名称"
                        onChange={(r) => ie(r.target.value)}
                        onKeyDown={(r) => {
                          if (r.key === "Enter" && !r.nativeEvent.isComposing) {
                            r.preventDefault();
                            Ga();
                          }
                        }}
                      />
                      <Button size="sm" icon="save" onClick={Ga}>
                        保存当前
                      </Button>
                      {Ee.error ? (
                        <Button
                          size="sm"
                          tone="danger"
                          onClick={() => void Pr()}
                        >
                          清理损坏记录
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
              {Gt ? (
                <div
                  className="admin-batch-bar"
                  role="region"
                  aria-label="批量操作栏"
                >
                  <span className="admin-batch-count">
                    {"已选 "}
                    {Vt.length}
                    {" 个节点"}
                  </span>
                  <Button
                    size="sm"
                    onClick={() =>
                      m((r) => new Set([...r, ...sn.map((p) => p.sid)]))
                    }
                  >
                    全选本页
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => m(new Set(Le.map((r) => r.sid)))}
                  >
                    选中筛选结果（{Le.length}）
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={Vt.length === 0 || le}
                    onClick={() => {
                      Ce(
                        Vt.map((r) => ({
                          sid: r.sid,
                          name: r.name,
                        })),
                      );
                      Oe(true);
                    }}
                  >
                    批量改组 / 配置
                  </Button>
                  <Button
                    size="sm"
                    disabled={Vt.length === 0 || le}
                    onClick={() => _t([...Vt])}
                  >
                    批量标签
                  </Button>
                  <Button
                    size="sm"
                    disabled={Vt.length === 0 || le}
                    onClick={() =>
                      Tt(
                        Vt.map((r) => ({
                          sid: r.sid,
                          name: r.name || r.sid,
                          groupNames: r.group_names,
                          tags: r.tags.map((p) => p.name),
                        })),
                      )
                    }
                  >
                    路由检测
                  </Button>
                  <Button
                    size="sm"
                    disabled={Vt.length === 0 || le}
                    onClick={() =>
                      un({
                        scopeLabel: "已选节点",
                        targets: [...Vt],
                      })
                    }
                  >
                    批量升级 Agent
                  </Button>
                  <Button
                    size="sm"
                    disabled={Vt.length === 0 || le}
                    onClick={() => Mr("enable")}
                  >
                    批量启用
                  </Button>
                  <Button
                    size="sm"
                    disabled={Vt.length === 0 || le}
                    onClick={() => Mr("disable")}
                  >
                    批量停用
                  </Button>
                  <Button
                    size="sm"
                    tone="danger"
                    disabled={Vt.length === 0 || le}
                    onClick={() =>
                      ba(
                        Vt.map((r) => ({
                          sid: r.sid,
                          name: r.name,
                        })),
                      )
                    }
                  >
                    批量删除
                  </Button>
                  <Button size="sm" variant="ghost" onClick={qa}>
                    退出选择
                  </Button>
                </div>
              ) : null}
              {Dt && Jt ? (
                <Banner tone="info">
                  当前处于筛选状态：可直接修改全局序号调序；如需拖动排序，请先清空筛选条件。
                </Banner>
              ) : null}
              {staleError && c && !S ? (
                <Banner
                  tone="warning"
                  actions={
                    <Button size="sm" icon="retry" onClick={() => void mn(true)}>
                      重试
                    </Button>
                  }
                >
                  {`刷新失败，当前显示上次结果：${
                    d_2(staleError, "刷新服务器列表", {
                      read: true,
                      object: "服务器列表",
                    }).message || "请稍后重试"
                  }`}
                </Banner>
              ) : null}
            </div>
            {!S && B && !c ? (
              <div className="p-4">
                <R_2
                  error={B}
                  fallbackTitle="服务器列表加载失败"
                  onRetry={() => void mn(true)}
                />
              </div>
            ) : !S && Le.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title={$e.length === 0 ? "暂无服务器" : "无匹配服务器"}
                  action={
                    $e.length === 0
                      ? {
                          label: "添加服务器",
                          onClick: () => navigate("/admin/servers/add"),
                        }
                      : {
                          label: "重置筛选",
                          onClick: xr,
                        }
                  }
                />
              </div>
            ) : (
              <>
                <div
                  className="admin-table-wrap srv-table-wrap"
                  data-density={O}
                >
                  <table className="admin-table srv-table">
                    <thead>
                      <tr>
                        {Gt ? (
                          <th className="srv-col-leading">
                            <Checkbox
                              checked={!S && ja}
                              indeterminate={!S && Ls}
                              disabled={S}
                              ariaLabel="全选本页"
                              onChange={Is}
                            />
                          </th>
                        ) : Dt ? (
                          <th className="srv-col-leading">全局序号</th>
                        ) : null}
                        {oa("name", "服务器", S)}
                        {Ie === "resource" ? (
                          <>
                            <th>
                              <div className="flex items-center gap-1">
                                {[
                                  {
                                    key: "cpu",
                                    label: "CPU",
                                  },
                                  {
                                    key: "mem",
                                    label: "内存",
                                  },
                                  {
                                    key: "disk",
                                    label: "硬盘",
                                  },
                                ].map((r, p) => {
                                  const x = Xe === r.key;
                                  return (
                                    <span
                                      className="inline-flex items-center gap-1"
                                      key={r.key}
                                    >
                                      {p > 0 ? <span>/</span> : null}
                                      <button
                                        type="button"
                                        className="admin-sort-trigger srv-th-sort"
                                        disabled={S}
                                        aria-label={`按${r.label}排序`}
                                        onClick={() => Ka(r.key)}
                                      >
                                        <span>{r.label}</span>
                                        <I_2
                                          name={
                                            x
                                              ? mt === "asc"
                                                ? "sort-asc"
                                                : "sort-desc"
                                              : "sort"
                                          }
                                          size="xs"
                                          tone={x ? "accent" : "muted"}
                                        />
                                      </button>
                                    </span>
                                  );
                                })}
                              </div>
                            </th>
                            {oa("traffic", "本周期流量", S)}
                            {oa("expire", "到期时间", S)}
                          </>
                        ) : (
                          <>
                            {De.quickGroup ? oa("group", "分组", S) : null}
                            {De.status ? oa("status", "状态", S) : null}
                            {oa("version", "Agent", S)}
                            <th className="srv-tags-col">标签</th>
                          </>
                        )}
                        <th className="srv-col-actions">操作</th>
                      </tr>
                    </thead>
                    {S ? (
                      <tbody aria-busy="true" data-table-loading="true">
                        {Array.from(
                          {
                            length: SKELETON_ROWS,
                          },
                          (r, p) => (
                            <tr
                              className="admin-table-row admin-table-skel-row"
                              key={`srv-skel-${p}`}
                            >
                              {Gt ? (
                                <td
                                  className="srv-col-leading"
                                  data-label="选择"
                                  data-mobile-check="true"
                                >
                                  <span
                                    className="ds-skel-inline admin-table-skel-check"
                                    data-shape="control"
                                    aria-hidden="true"
                                  />
                                </td>
                              ) : Dt ? (
                                <td
                                  className="srv-col-leading"
                                  data-label="序号"
                                >
                                  <span
                                    className="ds-skel-inline admin-table-skel-bar"
                                    style={{
                                      width: "44px",
                                    }}
                                    aria-hidden="true"
                                  />
                                </td>
                              ) : null}
                              <td
                                className="admin-td-primary"
                                data-label="服务器"
                              >
                                <span
                                  className="ds-skel-inline admin-table-skel-bar"
                                  style={{
                                    width: SKELETON_W1[p],
                                  }}
                                  aria-hidden="true"
                                />
                              </td>
                              {Ie === "resource" ? (
                                <>
                                  <td data-label="CPU / 内存 / 硬盘">
                                    <span
                                      className="ds-skel-inline admin-table-skel-bar"
                                      style={{
                                        width: SKELETON_W2[p],
                                      }}
                                      aria-hidden="true"
                                    />
                                  </td>
                                  <td data-label="本周期流量">
                                    <span
                                      className="ds-skel-inline admin-table-skel-bar"
                                      style={{
                                        width: SKELETON_W3[p],
                                      }}
                                      aria-hidden="true"
                                    />
                                  </td>
                                  <td data-label="到期时间">
                                    <span
                                      className="ds-skel-inline admin-table-skel-bar"
                                      style={{
                                        width: SKELETON_W4[p],
                                      }}
                                      aria-hidden="true"
                                    />
                                  </td>
                                </>
                              ) : (
                                <>
                                  {De.quickGroup ? (
                                    <td data-label="分组">
                                      <span
                                        className="ds-skel-inline admin-table-skel-bar"
                                        style={{
                                          width: SKELETON_W5[p],
                                        }}
                                        aria-hidden="true"
                                      />
                                    </td>
                                  ) : null}
                                  {De.status ? (
                                    <td data-label="状态">
                                      <span
                                        className="ds-skel-inline admin-table-skel-bar"
                                        style={{
                                          width: SKELETON_W6[p],
                                        }}
                                        aria-hidden="true"
                                      />
                                    </td>
                                  ) : null}
                                  <td data-label="Agent">
                                    <span
                                      className="ds-skel-inline admin-table-skel-bar"
                                      style={{
                                        width: SKELETON_W7[p],
                                      }}
                                      aria-hidden="true"
                                    />
                                  </td>
                                  <td
                                    className="srv-tags-col"
                                    data-label="标签"
                                  >
                                    <span
                                      className="ds-skel-inline admin-table-skel-bar"
                                      style={{
                                        width: SKELETON_W8[p],
                                      }}
                                      aria-hidden="true"
                                    />
                                  </td>
                                </>
                              )}
                              <td
                                className="srv-col-actions admin-cell-right"
                                data-label="操作"
                              >
                                <span
                                  className="ds-skel-inline admin-table-skel-bar"
                                  style={{
                                    width: SKELETON_PX[p],
                                  }}
                                  aria-hidden="true"
                                />
                              </td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    ) : (
                      <tbody className={M ? "ds-value-emerge" : undefined}>
                        {pe === "grouped"
                          ? Jn.flatMap((r) => {
                              const p = nt.has(r.id);
                              const length = r.members.filter(
                                (ue) => ue.isOnline,
                              ).length;
                              const length_1 = r.members.filter((ue) =>
                                isOutdated(ue.agentVersion, D),
                              ).length;
                              const map = new Map();
                              for (const ue of r.members) {
                                for (const Re of ue.tags) {
                                  map.set(Re.name, (map.get(Re.name) || 0) + 1);
                                }
                              }
                              const G = Array.from(map.entries())
                                .sort(
                                  (ue, Re) =>
                                    Re[1] - ue[1] ||
                                    ue[0].localeCompare(Re[0], "zh-CN"),
                                )
                                .slice(0, 3);
                              const Ne = (
                                <tr
                                  className="srv-group-heading-row"
                                  data-member-group={r.id}
                                  key={`group-hdr:${r.id}`}
                                >
                                  <td colSpan={colSpan}>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        icon={p ? "expand" : "collapse"}
                                        aria-expanded={!p}
                                        onClick={() =>
                                          vn((ue) => {
                                            const Re = new Set(ue);
                                            if (Re.has(r.id)) {
                                              Re.delete(r.id);
                                            } else {
                                              Re.add(r.id);
                                            }
                                            return Re;
                                          })
                                        }
                                      >
                                        <span className="srv-name-text">
                                          {r.name}
                                        </span>
                                        {r.isDefault ? (
                                          <Badge tone="neutral">系统默认</Badge>
                                        ) : null}
                                      </Button>
                                      <span className="srv-muted-note">
                                        {"本页 "}
                                        {r.pageMembers.length}
                                        {" / 本组"} {r.members.length}
                                        {" 台 · 在线 "}
                                        {length}
                                        {" · 离线"} {r.members.length - length}
                                        {length_1 > 0
                                          ? ` · 落后 ${length_1}`
                                          : ""}
                                      </span>
                                      {G.length > 0 ? (
                                        <div
                                          className="flex flex-wrap items-center gap-1"
                                          data-group-common-tags
                                        >
                                          {G.map(([ue, Re]) => (
                                            <button
                                              type="button"
                                              className="inline-flex items-center p-0 border-0 bg-transparent cursor-pointer"
                                              onClick={() => Xn(ue)}
                                              key={ue}
                                            >
                                              <Badge tone="neutral">
                                                {ue}
                                                {" ("}
                                                {Re})
                                              </Badge>
                                            </button>
                                          ))}
                                        </div>
                                      ) : null}
                                      <div className="flex items-center gap-1.5 ml-auto">
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() =>
                                            F((ue) => ({
                                              ...ue,
                                              groups: [r.id],
                                              groupMode: "single",
                                            }))
                                          }
                                        >
                                          仅看本组
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => as(r.members)}
                                        >
                                          全选本组（{r.members.length}）
                                        </Button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              );
                              if (p) {
                                return [Ne];
                              }
                              return [
                                Ne,
                                ...r.pageMembers.flatMap((ue) => Tr(ue, r.id)),
                              ];
                            })
                          : sn.flatMap((r) => Tr(r, ""))}
                      </tbody>
                    )}
                  </table>
                </div>
                {S ? null : (
                  <Pagination
                    totalItems={Le.length}
                    currentPage={Qn}
                    pageSize={Pt}
                    ariaLabel="服务器列表分页"
                    onPageChange={Se}
                    onPageSizeChange={(r) => {
                      _n(r);
                      savePageSize(LIST_PAGE_KEY, r);
                      Se(1);
                    }}
                  />
                )}
              </>
            )}
          </Card>
        )}
      </TabPanel>
      <ServerManageDrawer
        server={server}
        groups={Qt}
        defaultGroupName={c?.defaultGroupName || "默认分组"}
        focusGroup={ga?.focusGroup ?? false}
        latestAgentVersion={D}
        installScriptUrl={c?.installScriptUrl || ""}
        defaultReportServer={c?.pageDefaultReportServer || ""}
        privacyMode={Ge}
        onClose={() => Zt(null)}
        onRefresh={() => void mn(true)}
        onOpenTags={va}
        onOpenRoutePlan={(r) =>
          Tt([
            {
              sid: r.sid,
              name: r.name || r.sid,
              groupNames: r.group_names,
              tags: r.tags.map((p) => p.name),
            },
          ])
        }
        onRequestDelete={(r) =>
          ba([
            {
              sid: r.sid,
              name: r.name,
            },
          ])
        }
      />
      {dt ? (
        <Suspense fallback={null}>
          <RoutePlanAssignDrawer
            open
            mode="bind-nodes"
            preselectedNodes={dt}
            onClose={() => Tt(null)}
            onSaved={() => {
              if (Gt) {
                qa();
              }
            }}
          />
        </Suspense>
      ) : null}
      <BulkEditDrawer
        open={ce}
        targets={X}
        groups={Qt}
        onClose={() => Oe(false)}
        onSaved={(r) => {
          qa();
          invalidatePageData("/admin/servers");
          const p = new Set(r.succeededSids);
          if (p.size > 0) {
            const x = new Map(Qt.map((G) => [G.id, G.name]));
            const group_ids = r.patch.groupIds;
            const group_names = group_ids
              ? group_ids.map((G) => x.get(G) || G)
              : null;
            b((G) => {
              if (!G) {
                return G;
              }
              const Ne = G.servers.map((ue) => {
                if (p.has(ue.sid)) {
                  return {
                    ...ue,
                    ...(group_ids && group_names
                      ? {
                          group_ids,
                          group_id: group_ids[0] || "default",
                          group_names,
                        }
                      : {}),
                    ...(r.patch.sshPort !== undefined
                      ? {
                          port: r.patch.sshPort,
                        }
                      : {}),
                  };
                }
                return ue;
              });
              Rt.current = Ne;
              return {
                ...G,
                servers: Ne,
              };
            });
          }
          mn(true, true);
        }}
      />
      <TagsDrawer
        server={ha}
        batchServers={ha ? [] : bt}
        onClose={() => {
          va(null);
          _t([]);
        }}
        onChanged={() => void mn(true)}
      />
      <DeleteServersDialog
        targets={Pa}
        onClose={() => ba([])}
        onDeleted={(r) => {
          m((p) => {
            const x = new Set(p);
            r.forEach((_) => x.delete(_));
            return x;
          });
          mn(true);
        }}
      />
      <BatchUpgradeDrawer
        open={!!Nn}
        scopeLabel={Nn?.scopeLabel || ""}
        targets={Nn?.targets || []}
        installScriptUrl={c?.installScriptUrl || ""}
        defaultReportServer={c?.pageDefaultReportServer || ""}
        onClose={() => un(null)}
        onCompleted={() => void mn(true)}
      />
      {Nt ? (
        <D_2
          title={
            Nt.mode === "enable"
              ? `批量启用 ${Nt.targets.length} 个停用节点？`
              : `批量停用 ${Nt.targets.length} 个节点？`
          }
          busy={le}
          onClose={() => !le && je(null)}
          footer={
            <>
              <Button disabled={le} onClick={() => je(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                tone={Nt.mode === "disable" ? "danger" : "default"}
                loading={le}
                onClick={() => void Os()}
              >
                {le
                  ? "正在提交…"
                  : Nt.mode === "enable"
                    ? Nt.restoreStatus === 2
                      ? "恢复为私有"
                      : "恢复为公开"
                    : "确认停用"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3.5">
            {Nt.mode === "enable" ? (
              <>
                <p className="srv-dialog-warn">
                  {"仅对已选中的 "}
                  <strong>{Nt.targets.length}</strong> 个「停用」节点恢复启用。
                  {Nt.skippedCount > 0
                    ? ` 其余 ${Nt.skippedCount} 个当前已启用（公开/私有）节点将自动跳过，原有访问权限不会被改动。`
                    : ""}
                </p>
                <div className="srv-impact-box">
                  <div className="srv-impact-title">
                    本次恢复目标（{Nt.targets.length}
                    {" 台停用节点）"}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Nt.targets.map((r) => (
                      <Badge tone="neutral" key={r.sid}>
                        {r.name}
                      </Badge>
                    ))}
                  </div>
                </div>
                <fieldset className="flex flex-col gap-2 border-0 p-0 m-0">
                  <legend className="srv-field-label mb-1">
                    恢复后的可见权限
                  </legend>
                  <ChoiceGroup
                    name="srv-batch-enable-visibility"
                    ariaLabel="恢复后的可见权限"
                    value={String(Nt.restoreStatus)}
                    onChange={(r) =>
                      je(
                        (p) =>
                          p && {
                            ...p,
                            restoreStatus: r === "1" ? 1 : 2,
                          },
                      )
                    }
                    options={[
                      {
                        value: "2",
                        label: "私有 — 仅后台可见，不向访客暴露",
                      },
                      {
                        value: "1",
                        label: "公开 — 恢复后访客页可直接看到这些节点",
                      },
                    ]}
                  />
                </fieldset>
              </>
            ) : (
              <>
                <p className="srv-dialog-warn">
                  {"确认停用以下 "}
                  <strong>{Nt.targets.length}</strong> 个节点？停用后
                  {DISABLED_NOTE}（不会卸载节点上的 Agent）。
                  {Nt.skippedCount > 0
                    ? ` 另有 ${Nt.skippedCount} 个已停用节点无需重复处理。`
                    : ""}
                </p>
                <div className="srv-impact-box">
                  <div className="srv-impact-title">
                    本次停用目标（{Nt.targets.length}
                    {" 台）"}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Nt.targets.map((r) => (
                      <Badge tone="neutral" key={r.sid}>
                        {r.name}
                      </Badge>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </D_2>
      ) : null}
      {Ze ? (
        <D_2
          title="清理遗留数据"
          busy={Ze.cleaning}
          onClose={() => !Ze.cleaning && at(null)}
          footer={
            <>
              <Button disabled={Ze.cleaning} onClick={() => at(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                tone="danger"
                loading={Ze.cleaning}
                disabled={
                  Ze.scanning ||
                  !Ze.statsOk ||
                  Ze.scannedIncludeBilling !== Ze.includeBilling ||
                  Ze.total === 0
                }
                onClick={() => void Bs()}
              >
                {Ze.cleaning ? "正在清理…" : "清理遗留数据"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3.5">
            {Ze.scanning ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                <span
                  className="ds-skel-inline srv-dialog-skel-line"
                  aria-hidden="true"
                />
                <span
                  className="ds-skel-inline srv-dialog-skel-line srv-dialog-skel-line-short"
                  aria-hidden="true"
                />
              </div>
            ) : Ze.statsError ? (
              <Banner
                tone="warning"
                actions={
                  <Button
                    size="sm"
                    icon="refresh"
                    onClick={() => void cr(Ze.includeBilling)}
                  >
                    重试扫描
                  </Button>
                }
              >
                {Ze.statsError}。当前勾选范围未完成统计，禁止提交清理。
              </Banner>
            ) : (
              <>
                <p className="srv-dialog-warn">
                  {Ze.total > 0
                    ? `检测到 ${Ze.total} 条已删除节点的残留记录${Ze.includeBilling ? "（含历史账单记录）" : ""}，清理后无法恢复。`
                    : "当前勾选范围内没有可清理的遗留数据。"}
                </p>
                {Ze.breakdown.length > 0 ? (
                  <div className="srv-impact-box" data-orphan-breakdown>
                    <div className="srv-impact-title">涉及数据表明细</div>
                    <ul className="srv-impact-list">
                      {Ze.breakdown.map((r) => (
                        <li key={r.table}>
                          {r.label}：{r.count}
                          {" 条"}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
            <Checkbox
              checked={Ze.includeBilling}
              disabled={Ze.scanning || Ze.cleaning}
              label="同时清理已删除节点的历史账单记录"
              onChange={(r) => void cr(r)}
            />
          </div>
        </D_2>
      ) : null}
      {ke && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={l}
              className="ds-menu admin-action-menu"
              data-open="true"
              role="menu"
              aria-label="维护"
            >
              <div className="ds-menu-body">
                <button
                  type="button"
                  className="ds-menu-item"
                  role="menuitem"
                  onClick={() => {
                    He(false);
                    navigate("/admin/groups");
                  }}
                >
                  <I_2 name="folder" size="sm" />
                  <span>分组管理</span>
                </button>
                {t.admin.websshEnabled ? (
                  <button
                    type="button"
                    className="ds-menu-item"
                    role="menuitem"
                    onClick={() => {
                      He(false);
                      navigate("/admin/ssh_scripts");
                    }}
                  >
                    <I_2 name="terminal" size="sm" />
                    <span>SSH 脚本</span>
                  </button>
                ) : null}
                <div className="ds-menu-divider" role="separator" />
                <button
                  type="button"
                  className="ds-menu-item"
                  role="menuitem"
                  onClick={() => {
                    He(false);
                    cr(false);
                  }}
                >
                  <I_2 name="eraser" size="sm" />
                  <span>清理遗留数据</span>
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
      {Ve && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={Ye}
              className="ds-menu admin-action-menu srv-view-menu"
              data-open="true"
              role="group"
              aria-label="视图与排序设置"
            >
              <div className="ds-menu-body srv-view-menu-body">
                <div className="srv-view-row">
                  <span className="srv-view-label">列表内容</span>
                  <SegmentedControl
                    size="sm"
                    role="group"
                    ariaLabel="列表内容视图"
                    value={Ie}
                    onChange={(r) => {
                      pt(r);
                      saveListView(r);
                      if (r === "manage" && DESC_DEFAULT_KEYS.has(Xe)) {
                        vt("order");
                        kt("asc");
                      }
                    }}
                    options={[
                      {
                        value: "manage",
                        label: "管理",
                      },
                      {
                        value: "resource",
                        label: "资源",
                      },
                    ]}
                  />
                </div>
                <div className="srv-view-row">
                  <span className="srv-view-label">密度</span>
                  <SegmentedControl
                    size="sm"
                    role="group"
                    ariaLabel="列表密度"
                    value={O}
                    onChange={(r) => {
                      ve(r);
                      saveDensity(r);
                    }}
                    options={[
                      {
                        value: "standard",
                        label: "标准",
                      },
                      {
                        value: "compact",
                        label: "紧凑",
                      },
                    ]}
                  />
                </div>
                <div className="srv-view-row">
                  <span className="srv-view-label">主机地址</span>
                  <SegmentedControl
                    size="sm"
                    role="group"
                    ariaLabel="主机地址显示"
                    value={Ge ? "hidden" : "visible"}
                    onChange={(r) => {
                      if ((r === "hidden") !== Ge) {
                        nr();
                      }
                    }}
                    options={[
                      {
                        value: "visible",
                        label: "显示",
                      },
                      {
                        value: "hidden",
                        label: "隐藏",
                      },
                    ]}
                  />
                </div>
                {Ie === "manage" ? (
                  <div className="srv-view-row" data-column-toggles>
                    <span className="srv-view-label">显示列</span>
                    <div className="flex items-center gap-2.5">
                      <Checkbox
                        checked={De.quickGroup}
                        label="所属分组"
                        onChange={(quickGroup) => {
                          const p = {
                            ...De,
                            quickGroup,
                          };
                          lt(p);
                          saveColumns(p);
                        }}
                      />
                      <Checkbox
                        checked={De.status}
                        label="节点状态"
                        onChange={(r) => {
                          const p = {
                            ...De,
                            status: r,
                          };
                          lt(p);
                          saveColumns(p);
                        }}
                      />
                    </div>
                  </div>
                ) : null}
                <div className="ds-menu-divider" role="separator" />
                <div className="srv-view-sort-section">
                  <div className="srv-view-row">
                    <span className="srv-view-label">显示排序</span>
                    <SegmentedControl
                      size="sm"
                      role="group"
                      ariaLabel="排序方向"
                      value={mt}
                      onChange={kt}
                      options={[
                        {
                          value: "asc",
                          label: "升序",
                        },
                        {
                          value: "desc",
                          label: "降序",
                        },
                      ]}
                    />
                  </div>
                  <div
                    className="srv-view-sort-grid"
                    role="group"
                    aria-label="排序字段"
                  >
                    {SORT_OPTIONS.map((r) => (
                      <button
                        type="button"
                        className="ds-button srv-view-sort-opt"
                        data-size="sm"
                        aria-pressed={Xe === r.key}
                        onClick={() => {
                          if (Xe !== r.key) {
                            vt(r.key);
                            kt(r.defaultDir);
                          }
                          if (DESC_DEFAULT_KEYS.has(r.key)) {
                            pt("resource");
                            saveListView("resource");
                          }
                        }}
                        key={r.key}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
      {dialog}
    </div>
  );
}
export function prefetch(t, a) {
  const n = matchAdminRoute(t.pathname);
  if (!n || n.page !== "servers") {
    return null;
  }
  if (n.view === "add") {
    if (readAddContext()) {
      return null;
    }
    return fetchAddContext().catch(() => null);
  }
  if (n.view === "detail" && n.sid) {
    return fetchServerDetail(n.sid).catch(() => null);
  }
  return fetchServersOverview().catch(() => null);
}
const weakSet = new WeakSet();
function ServersPage({ route }) {
  if (route.page === "servers") {
    if (route.view === "add") {
      return createElement(ServerFormPage, {
        mode: "add",
      });
    }
    if (route.view === "detail") {
      return createElement(ServerFormPage, {
        mode: "edit",
        sid: route.sid,
      });
    }
  }
  const a = readInitialPageData();
  if (a && !weakSet.has(a)) {
    weakSet.add(a);
    if (!readAddContext()) {
      cacheAddContext(a);
    }
  }
  return createElement(ServersListPage);
}
export { ServersPage as default };
