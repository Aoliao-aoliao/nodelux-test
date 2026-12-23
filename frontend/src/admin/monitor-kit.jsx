import { useId, useRef, useState, useMemo, useEffect, Fragment } from "react";
import { createPortal } from "react-dom";
import { usePopoverPosition as u_2, toast as n_1 } from "../app/ui-core";
import { StateLines as CA_1 } from "../app/State";
import { HttpError as H_1 } from "../app/http";
import "../app/format";
import "../app/shared-utils";
import {
  apiGet,
  apiPost,
  apiPatch,
  apiPut,
  apiDelete,
  unwrapApi,
  pad2,
  Input,
  Select,
  Button,
  useAsyncAction,
  useQuery,
  Banner,
  SegmentedControl,
  Badge,
  EmptyState,
  Checkbox,
  FormField,
  Textarea,
  IconButton,
  NumberInput,
  Switch,
  FormDrawerFooter,
  Drawer,
  useConfirm,
} from "./admin-core";
import { invalidateResources } from "./admin-router";
import { Icon as I_2 } from "../app/Icon";
import "./admin";
import {
  loadMtrCatalog,
  getMtrPlans,
  updateMtrPlan,
  createMtrPlan,
  updateNodePlanBinding,
  emitDataChanged,
  planNotes,
} from "./mtr-api";
import { countryName as c_2 } from "../app/country-names";
import { NetworkTargetIsp as i_2 } from "../app/network-target-isp";
import { BusinessTime } from "../app/business-time";
function unwrapGet(e, t = "请求失败") {
  return unwrapApi(e, "GET", t);
}
function toQueryString(e) {
  const urlSearchParams = new URLSearchParams();
  for (const [s, l] of Object.entries(e)) {
    if (l != null && l !== "") {
      urlSearchParams.set(s, String(l));
    }
  }
  const n = urlSearchParams.toString();
  if (n) {
    return `?${n}`;
  }
  return "";
}
const _encodeURIComponent = encodeURIComponent;
const getMonitorTargets = async () => {
  const e = await apiGet("/api/admin/monitor/targets", {
    fallbackError: "读取监控目标失败",
  });
  if (Array.isArray(e)) {
    return e;
  }
  return [];
};
const getMonitorTarget = (e, t) =>
  apiGet(`/api/admin/monitor/targets/${_encodeURIComponent(e)}`, {
    signal: t,
    fallbackError: "读取监控目标详情失败",
  });
const getMonitorGroups = async () => {
  const e = await apiGet("/api/admin/monitor/regions", {
    fallbackError: "读取监控分组失败",
  });
  if (Array.isArray(e)) {
    return e;
  }
  return [];
};
export { getMonitorGroups };
const getProbeNodes = async () => {
  const e = await apiGet("/api/monitor/nodes", {
    fallbackError: "读取探测节点失败",
  });
  if (Array.isArray(e)) {
    return e;
  }
  return [];
};
export { getProbeNodes };
const getServerGroups = async () => {
  const e = await apiGet("/api/groups", {
    fallbackError: "读取分组列表失败",
  });
  if (Array.isArray(e)) {
    return e;
  }
  return [];
};
export { getServerGroups };
const getNodeOnlineStatus = async () => {
  const e = await apiGet("/api/allnode_status?view=minimal", {
    fallbackError: "读取节点在线状态失败",
  });
  if (e && typeof e === "object") {
    return e;
  }
  return {};
};
export { getNodeOnlineStatus };
async function loadMonitorBundle() {
  const [targets, regions, n, s, l] = await Promise.all([
    getMonitorTargets(),
    getMonitorGroups(),
    getProbeNodes().then(
      (i) => ({
        ok: true,
        value: i,
      }),
      (i) => ({
        ok: false,
        error: i,
      }),
    ),
    getServerGroups().then(
      (i) => ({
        ok: true,
        value: i,
      }),
      () => ({
        ok: false,
        value: [],
      }),
    ),
    getNodeOnlineStatus().then(
      (i) => ({
        ok: true,
        value: i,
      }),
      (i) => ({
        ok: false,
        error: i,
      }),
    ),
  ]);
  return {
    targets,
    regions,
    nodes: n.ok ? n.value : [],
    groups: s.ok ? s.value : [],
    nodeStatus: l.ok ? l.value : {},
    nodesError: n.ok ? null : n.error,
    nodeStatusError: l.ok ? null : l.error,
  };
}
export { loadMonitorBundle };
const getTargetPresets = async () =>
  (await apiGet("/api/admin/v1/monitor/target-catalog", {
    fallbackError: "读取预设目标目录失败",
  })) ?? {};
const createMonitorTarget = (e) =>
  apiPost("/api/admin/monitor/targets", e, {
    fallbackError: "创建监控目标失败",
  });
const updateMonitorTarget = (e, t) =>
  apiPut(`/api/admin/monitor/targets/${_encodeURIComponent(e)}`, t, {
    fallbackError: "更新监控目标失败",
  });
const deleteMonitorTarget = async (e) => {
  await apiDelete(`/api/admin/monitor/targets/${_encodeURIComponent(e)}`, {
    fallbackError: "删除监控目标失败",
  });
};
export { deleteMonitorTarget };
// 有没删掉的就当失败抛出来；partial 时把个数交给调用的地方自己说
async function batchDeleteTargets(e, { partial = false } = {}) {
  const t = await apiPost(
    "/api/admin/monitor/targets/batch-delete",
    {
      ids: e,
    },
    {
      raw: true,
      fallbackError: "批量删除失败",
    },
  );
  if (t.success !== true && t.status !== 1) {
    throw new H_1(t.message || "批量删除失败", 200, t);
  }
  const failed = Number(t.failed) || 0;
  if (failed > 0 && !partial) {
    throw new H_1(`有 ${failed} 个没有删除，请刷新后重试`, 200, t);
  }
  return {
    deleted: Number(t.deleted) || 0,
    failed,
  };
}
const saveTargetOrder = (e) =>
  apiPut("/api/admin/v1/monitor/targets/order", e, {
    fallbackError: "保存目标顺序失败",
  });
export { saveTargetOrder };
async function batchCreateTargetsWithSummary(e) {
  const t = await apiPost("/api/admin/monitor/targets/batch", e, {
    raw: true,
    fallbackError: "批量创建监控目标失败",
  });
  const n = unwrapGet(t, "批量创建监控目标失败") ?? {};
  const s = t.summary || {};
  return {
    created: Array.isArray(n.created) ? n.created : [],
    failed: Array.isArray(n.failed) ? n.failed : [],
    skipped: Array.isArray(n.skipped) ? n.skipped : [],
    summary: {
      total: Number(s.total) || 0,
      created: Number(s.created) || 0,
      failed: Number(s.failed) || 0,
      skipped: Number(s.skipped) || 0,
    },
  };
}
export { batchCreateTargetsWithSummary };
const batchCreateTargets = (e) =>
  apiPost("/api/admin/v1/monitor/targets/batch-custom", e, {
    fallbackError: "批量创建监控目标失败",
  });
const bindTarget = async (e, t) => {
  const n = await apiPost(
    `/api/admin/monitor/targets/${_encodeURIComponent(e)}/nodes/bind`,
    {
      node_id: t,
    },
    {
      fallbackError: "绑定目标失败",
    },
  );
  return {
    node_ids: Array.isArray(n?.node_ids) ? n.node_ids : [],
  };
};
export { bindTarget };
const unbindTarget = async (e, t) => {
  const n = await apiPost(
    `/api/admin/monitor/targets/${_encodeURIComponent(e)}/nodes/unbind`,
    {
      node_id: t,
    },
    {
      fallbackError: "解除绑定失败",
    },
  );
  return {
    node_ids: Array.isArray(n?.node_ids) ? n.node_ids : [],
  };
};
export { unbindTarget };
const runTargetTest = async (e) =>
  (await apiPost("/api/admin/monitor/http-test", e, {
    fallbackError: "HTTP 即时测试失败",
  })) ?? {};
const getDiagnosisTask = async (e, t) =>
  (await apiGet(
    `/api/admin/v1/servers/${_encodeURIComponent(e)}/manual-diagnosis/tasks/${_encodeURIComponent(t)}`,
    {
      fallbackError: "查询诊断任务失败",
    },
  )) ?? {};
async function waitDiagnosisTask(e, t, n = {}) {
  const s = n.intervalMs ?? 1000;
  const l = n.timeoutMs ?? 60000;
  const i = n.label ?? "测试";
  const o = n.expireAt && n.expireAt > 0 ? Math.min(n.expireAt * 1000, Date.now() + l) : Date.now() + l;
  while (Date.now() < o) {
    await new Promise((resolve) => window.setTimeout(resolve, s));
    const f = await getDiagnosisTask(e, t);
    const u = String(f.status || "").toLowerCase();
    if (u === "done" || (n.allowFailedResult && u === "failed")) {
      if (f.result && typeof f.result === "object") {
        return f.result;
      }
      throw new Error(f.error || `Agent 未返回${i}结果`);
    }
    if (u === "failed" || u === "expired" || u === "canceled") {
      throw new Error(
        f.error || (u === "expired" ? `${i}任务已过期` : u === "canceled" ? `${i}任务已取消` : `${i}未完成`),
      );
    }
  }
  throw new Error(`等待 Agent ${i}结果超时`);
}
export { waitDiagnosisTask };
const getHttpHistory = async (e, range = "7d", n) =>
  (await apiGet(
    `/api/admin/monitor/targets/${_encodeURIComponent(e)}/http-history${toQueryString({
      range,
    })}`,
    {
      signal: n,
      fallbackError: "读取 HTTP 历史失败",
    },
  )) ?? {};
export { getHttpHistory };
const createMonitorGroup = (e) =>
  apiPost("/api/admin/monitor/regions", e, {
    fallbackError: "新增分组失败",
  });
const updateMonitorGroup = (e, t) =>
  apiPut(`/api/admin/monitor/regions/${_encodeURIComponent(e)}`, t, {
    fallbackError: "更新分组失败",
  });
const deleteMonitorGroup = async (e) => {
  await apiDelete(`/api/admin/monitor/regions/${_encodeURIComponent(e)}`, {
    fallbackError: "删除分组失败",
  });
};
async function getStreamingNodes(e) {
  const t = await apiGet("/api/admin/streaming-unlock/nodes", {
    signal: e,
    fallbackError: "读取流媒体检测状态失败",
  });
  return {
    nodes: Array.isArray(t?.nodes) ? t.nodes : [],
    groups: Array.isArray(t?.groups) ? t.groups : [],
    timezone: t?.timezone || "UTC",
  };
}
export { getStreamingNodes };
async function getStreamingReports(e, t) {
  const n = await apiGet(`/api/admin/streaming-unlock/nodes/${_encodeURIComponent(e)}/reports`, {
    signal: t,
    fallbackError: "读取流媒体完整报告失败",
  });
  if (Array.isArray(n)) {
    return n;
  }
  return [];
}
export { getStreamingReports };
class StreamingBatchPartialError extends Error {
  constructor(t, n, s) {
    super(t);
    this.name = "StreamingBatchPartialError";
    this.succeededCount = n;
    this.failedCount = s.length;
    this.failedItems = s;
    this.failedIds = s.map((l) => String(l.sid)).filter(Boolean);
  }
}
function batchResultMessage(e, t) {
  const n = Array.isArray(e) ? e : [];
  const s = n.filter((u) => u && u.success === false);
  if (s.length === 0) {
    return;
  }
  const l = n.length - s.length;
  const i = s
    .slice(0, 3)
    .map((u) => `${t ? t(String(u.sid)) : String(u.sid)}：${u.error || "操作失败"}`)
    .join("；");
  const o = s.length > 3 ? ` 等 ${s.length} 台` : "";
  const f = l > 0 ? `已完成 ${l} 个，未完成 ${s.length} 个。${i}${o}` : `未完成（${s.length} 个）：${i}${o}`;
  throw new StreamingBatchPartialError(f, l, s);
}
async function saveStreamingPlan(e, plan, remove = []) {
  const n = await apiPost(
    "/api/admin/streaming-unlock/plans",
    {
      ids: e,
      plan,
      remove,
    },
    {
      fallbackError: "保存流媒体检测配置失败",
    },
  );
  if (Array.isArray(n)) {
    return n;
  }
  return [];
}
async function setStreamingAutoCheck(e, enabled) {
  const n = await apiPatch(
    "/api/admin/streaming-unlock/enabled",
    {
      ids: e,
      enabled,
    },
    {
      fallbackError: "切换流媒体自动检测失败",
    },
  );
  if (Array.isArray(n)) {
    return n;
  }
  return [];
}
async function updateStreamingBlacklist(changes) {
  if (!changes.length) {
    return [];
  }
  const t = await apiPatch(
    "/api/admin/streaming-unlock/blacklist",
    {
      changes,
    },
    {
      fallbackError: "保存黑名单失败",
    },
  );
  if (Array.isArray(t)) {
    return t;
  }
  return [];
}
export { updateStreamingBlacklist };
const submitStreamingCheck = (e) =>
  apiPost(
    `/api/admin/streaming-unlock/nodes/${_encodeURIComponent(e)}/run`,
    {},
    {
      fallbackError: "提交检测任务失败",
    },
  );
export { submitStreamingCheck };
async function batchSubmitStreamingChecks(e) {
  const t = await apiPost(
    "/api/admin/streaming-unlock/runs",
    {
      ids: e,
    },
    {
      fallbackError: "批量提交检测任务失败",
    },
  );
  if (Array.isArray(t)) {
    return t;
  }
  return [];
}
const previewCron = (cronExpr) =>
  apiGet(
    `/api/admin/streaming-unlock/schedule-preview${toQueryString({
      cronExpr,
    })}`,
    {
      fallbackError: "计算执行时间失败",
    },
  );
async function withConflictRetry(e) {
  try {
    return await e();
  } catch (error) {
    if (error instanceof H_1 && error.status === 409) {
      return (
        error.payload ?? {
          success: false,
          message: error.message,
        }
      );
    }
    throw error;
  }
}
async function getMtrSchedules(e, t) {
  const n = await apiGet(`/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/schedules`, {
    signal: t,
    fallbackError: "读取路由检测计划失败",
  });
  return {
    schedules: Array.isArray(n?.schedules) ? n.schedules : [],
    quota: n?.quota ?? null,
  };
}
export { getMtrSchedules };
const getDefaultDisplayTarget = async (e, t) =>
  (await apiGet(`/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/default-target`, {
    signal: t,
    fallbackError: "读取默认展示目标失败",
  })) ?? {};
export { getDefaultDisplayTarget };
const setDefaultDisplayTarget = async (e, targetHost) => {
  await apiPut(
    `/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/default-target`,
    {
      targetHost,
    },
    {
      fallbackError: "设置默认展示目标失败",
    },
  );
};
export { setDefaultDisplayTarget };
const createMtrSchedule = (e, t) =>
  withConflictRetry(() =>
    apiPost(`/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/schedules`, t, {
      raw: true,
      fallbackError: "创建路由检测计划失败",
    }),
  );
export { createMtrSchedule };
const updateMtrSchedule = (e, t, n) =>
  withConflictRetry(() =>
    apiPut(`/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/schedules/${_encodeURIComponent(t)}`, n, {
      raw: true,
      fallbackError: "更新路由检测计划失败",
    }),
  );
export { updateMtrSchedule };
const deleteMtrSchedule = async (e, t) => {
  await apiDelete(
    `/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/schedules/${_encodeURIComponent(t)}?retainHistory=true`,
    {
      fallbackError: "删除路由检测计划失败",
    },
  );
};
export { deleteMtrSchedule };
const runMtrCheck = async (e, t) =>
  (await apiPost(`/api/admin/v1/servers/${_encodeURIComponent(e)}/mtr/diagnose`, t, {
    fallbackError: "发起路由检测失败",
  })) ?? {};
const getStatusPageSettings = (e) =>
  apiGet("/api/admin/monitor/status-page-settings", {
    signal: e,
    fallbackError: "读取状态页设置失败",
  });
const saveStatusPageSettings = (e) =>
  apiPut("/api/admin/monitor/status-page-settings", e, {
    fallbackError: "保存状态页设置失败",
  });
const getConcurrencySettings = (e) =>
  apiGet("/api/admin/monitor/scheduler-settings", {
    signal: e,
    fallbackError: "读取并发保护设置失败",
  });
const saveConcurrencySettings = (e) =>
  apiPut("/api/admin/monitor/scheduler-settings", e, {
    fallbackError: "保存并发保护设置失败",
  });
const getProbeSchedule = (e) =>
  apiGet("/api/admin/monitor/schedule-config", {
    signal: e,
    fallbackError: "读取探测调度参数失败",
  });
const saveProbeSchedule = (e) =>
  apiPut("/api/admin/monitor/schedule-config", e, {
    fallbackError: "保存探测调度参数失败",
  });
const getServiceAlertOwner = () =>
  apiGet("/api/admin/monitor/alert-owner", {
    fallbackError: "读取通知规则失败",
  });
export { getServiceAlertOwner };
// 告警由哪条规则通知；规则停用或没有包含时写黄字
function RuleOwner({ owner, on }) {
  if (!owner?.ruleId) {
    return null;
  }
  let off = "";
  if (on && !owner.enabled) {
    off = "规则已停用，现在不会通知";
  } else if (on && owner.excluded) {
    off = "规则排除了这项服务，现在不会通知";
  } else if (on && owner.excludedCount > 0) {
    off = `规则没有包含其中 ${owner.excludedCount} 台节点，这些不会通知`;
  }
  return (
    <a
      className={off ? "text-xs text-theme-warning" : "mon-link"}
      href={`/admin/notification?rule=${encodeURIComponent(owner.ruleId)}#tasks`}
    >
      {off
        ? `「${owner.name}」${off}`
        : `由「${owner.name}」规则通知${owner.failureMinutes ? ` · 连续失败约 ${owner.failureMinutes} 分钟` : ""}`}
    </a>
  );
}
export { RuleOwner };
const getCurveSettings = (e) =>
  apiGet("/admin/advanced-settings/network-quality", {
    signal: e,
    fallbackError: "读取曲线配置失败",
  });
async function saveCurveSettings(e) {
  await apiPost("/admin/advanced-settings/network-quality", e, {
    fallbackError: "保存曲线配置失败",
  });
  return e;
}
const getIspDisplayTargets = (e) =>
  apiGet("/api/admin/monitor/isp-display-targets", {
    signal: e,
    fallbackError: "读取三网展示目标失败",
  });
const saveIspDisplayTargets = (e) =>
  apiPut("/api/admin/monitor/isp-display-targets", e, {
    fallbackError: "保存三网展示目标失败",
  });
const clearIspLocks = async () =>
  apiPost(
    "/api/admin/monitor/isp-display-targets/clear-overrides",
    {},
    {
      fallbackError: "清除单台三网锁定失败",
    },
  );
const getNodeIspConfig = (e) =>
  apiGet(`/api/admin/servers/${_encodeURIComponent(e)}/isp-targets`, {
    fallbackError: "读取节点三网配置失败",
  });
const saveNodeIspConfig = (e, t) =>
  apiPut(`/api/admin/servers/${_encodeURIComponent(e)}/isp-targets`, t, {
    fallbackError: "保存节点三网配置失败",
  });
const getSystemHealth = (e) =>
  apiGet("/api/admin/v1/monitor/health/overview", {
    signal: e,
    fallbackError: "读取系统健康概览失败",
  });
const i_2_1 = i_2;
function toggleInSet(e, t) {
  const n = new Set(e);
  if (n.has(t)) {
    n.delete(t);
  } else {
    n.add(t);
  }
  return n;
}
export { toggleInSet };
function setMembership(e, t, n) {
  const s = new Set(e);
  for (const l of t) {
    if (n) {
      s.add(l);
    } else {
      s.delete(l);
    }
  }
  return s;
}
export { setMembership };
function toggleMembership(e, t) {
  const n = new Set(e);
  for (const s of t) {
    if (n.has(s)) {
      n.delete(s);
    } else {
      n.add(s);
    }
  }
  return n;
}
export { toggleMembership };
const MONITOR_TABS = ["monitor-targets", "monitor-nodes", "monitor-settings", "monitor-observability"];
const MONITOR_TAB_SET = new Set(MONITOR_TABS);
const TAB_ALIASES = {
  targets: "monitor-targets",
  "monitor-list": "monitor-targets",
  list: "monitor-targets",
  nodes: "monitor-nodes",
  settings: "monitor-settings",
  observability: "monitor-observability",
  status: "monitor-observability",
};
function hasDeepLinkQuery(e) {
  const t =
    e !== undefined
      ? String(e || "")
      : typeof window !== "undefined"
        ? String(window.location.search || "")
        : "";
  if (!t) {
    return false;
  }
  const n = new URLSearchParams(t);
  return !!(
    (n.get("sid") || "").trim() ||
    (n.get("policy") || "").trim() ||
    (n.get("target") || "").trim() ||
    (n.get("drawer") || "").trim()
  );
}
function splitHashPath(e, t) {
  const n = String(e || "")
    .replace(/^#/, "")
    .trim();
  const s = n.indexOf("/");
  const l = s >= 0 ? n.slice(0, s) : n;
  const i = s >= 0 ? n.slice(s) : "";
  const o = l.toLowerCase();
  if (o === "monitor-streaming" || o === "streaming") {
    return {
      tab: "monitor-nodes",
      isAlias: true,
      normalizedHash: `#monitor-nodes${i}`,
      intent: {
        nodesSubView: "streaming",
      },
    };
  }
  if (o === "monitor-route-detection" || o === "route-detection") {
    if (hasDeepLinkQuery(t)) {
      return {
        tab: "monitor-nodes",
        isAlias: true,
        normalizedHash: `#monitor-nodes${i}`,
        intent: {
          nodesSubView: "route",
        },
      };
    }
    return {
      tab: "monitor-targets",
      isAlias: true,
      normalizedHash: `#monitor-targets${i}`,
      intent: {
        listMethodFilter: "mtr",
      },
    };
  }
  if (MONITOR_TAB_SET.has(o)) {
    const f = o;
    return {
      tab: f,
      isAlias: l !== f,
      normalizedHash: `#${f}${i}`,
    };
  }
  if (Object.prototype.hasOwnProperty.call(TAB_ALIASES, o)) {
    const f = TAB_ALIASES[o];
    return {
      tab: f,
      isAlias: true,
      normalizedHash: `#${f}${i}`,
    };
  }
  return {
    tab: "monitor-targets",
    isAlias: false,
    normalizedHash: "#monitor-targets",
  };
}
export { splitHashPath };
i_2_1.LABELS;
const COUNTRY_OPTIONS = i_2_1.CODES.map((e) => ({
  value: e,
  label: i_2_1.label(e),
}));
const DUAL_STACK_HOSTS = [
  {
    ipv4: "1.1.1.1",
    ipv6: "2606:4700:4700::1111",
  },
  {
    ipv4: "8.8.8.8",
    ipv6: "2001:4860:4860::8888",
  },
  {
    ipv4: "9.9.9.9",
    ipv6: "2620:fe::fe",
  },
  {
    ipv4: "223.5.5.5",
    ipv6: "2400:3200::1",
  },
];
const ZSTATIC_HOST_RE = /^([a-z]{2})-(cu|cm|ct)-v([46])\.ip\.zstaticcdn\.com$/;
function normalizeHost(e) {
  const t = String(e ?? "")
    .trim()
    .replace(/^\[(.*)\]$/, "$1");
  const n = t.indexOf("%");
  return (n > 0 ? t.slice(0, n) : t).toLowerCase();
}
function hostFamily(e) {
  const t = normalizeHost(e);
  if (/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(t)) {
    return "ipv4";
  }
  if (/^[0-9a-f:.]+$/.test(t) && (t.match(/:/g) || []).length >= 2) {
    return "ipv6";
  }
  return "";
}
function validateDualHost(e) {
  const t = String(e ?? "").trim();
  const n = normalizeHost(t);
  if (!n) {
    return {
      ok: false,
      code: "DUAL_EMPTY",
    };
  }
  const s = n.match(ZSTATIC_HOST_RE);
  if (s) {
    const ipv4Host = `${s[1]}-${s[2]}-v4.ip.zstaticcdn.com`;
    if (s[3] === "4") {
      return {
        ok: true,
        ipv4Host,
        ipv6Host: `${s[1]}-${s[2]}-v6.ip.zstaticcdn.com`,
        ipv6Family: "ipv6",
      };
    }
    return {
      ok: false,
      code: "DUAL_IPV6_SIDE",
      ipv4Host,
    };
  }
  const family = hostFamily(n);
  if (family) {
    const i = DUAL_STACK_HOSTS.find((o) => o[family] === n);
    if (i) {
      if (family === "ipv4") {
        return {
          ok: true,
          ipv4Host: i.ipv4,
          ipv6Host: i.ipv6,
          ipv6Family: "ipv6",
        };
      }
      return {
        ok: false,
        code: "DUAL_IPV6_SIDE",
        ipv4Host: i.ipv4,
      };
    }
    return {
      ok: false,
      code: "DUAL_LITERAL",
      family,
    };
  }
  return {
    ok: true,
    ipv4Host: t,
    ipv6Host: t,
    ipv6Family: "ipv6",
  };
}
function dualStackError(e) {
  if (e.ok) {
    return "";
  }
  if (e.code === "DUAL_IPV6_SIDE") {
    return `双栈主线需填 IPv4 地址：${e.ipv4Host}，IPv6 线自动配对`;
  }
  if (e.code === "DUAL_LITERAL") {
    return `${e.family === "ipv6" ? "IPv6" : "IPv4"} 地址仅有单一协议，双栈需填域名`;
  }
  return "填写目标地址后可开启双栈";
}
function swapHostFamily(e, t, n) {
  const s = String(e ?? "").trim();
  const l = normalizeHost(s);
  if (!l) {
    return {
      swapped: false,
      host: s,
      item: null,
    };
  }
  const i = n?.ipv6Targets ?? [];
  const o = n?.targets ?? [];
  const f = t === "ipv6";
  const u = f ? i : o;
  const g = i.find((w) => w?.ipv4Host && normalizeHost(f ? w.ipv4Host : w.host) === l);
  if (g) {
    const w = String(f ? g.host : g.ipv4Host || "");
    if (w && normalizeHost(w) !== l) {
      const item = f
        ? g
        : (o.find((L) => normalizeHost(L.host) === normalizeHost(w)) ?? {
            host: w,
            tcpPort: g.tcpPort,
            label: g.label,
            displayLabel: g.displayLabel,
            isp: g.isp,
          });
      return {
        swapped: true,
        host: w,
        item,
      };
    }
  }
  const y = l.match(ZSTATIC_HOST_RE);
  const W = f ? "6" : "4";
  if (y && y[3] !== W) {
    const w = `${y[1]}-${y[2]}-v${W}.ip.zstaticcdn.com`;
    return {
      swapped: true,
      host: w,
      item: u.find((U) => normalizeHost(U.host) === w) ?? null,
    };
  }
  const B = DUAL_STACK_HOSTS.find((w) => {
    if (f) {
      return w.ipv4 === l;
    }
    return w.ipv6 === l;
  });
  if (B) {
    const w = f ? B.ipv6 : B.ipv4;
    return {
      swapped: true,
      host: w,
      item: u.find((U) => normalizeHost(U.host) === normalizeHost(w)) ?? null,
    };
  }
  return {
    swapped: false,
    host: s,
    item: null,
  };
}
function familyMismatchMessage(e, t) {
  const n = normalizeHost(e);
  if (!n) {
    return "";
  }
  const s = hostFamily(n);
  const l = n.match(ZSTATIC_HOST_RE);
  if (t === "ipv6") {
    if (s === "ipv4") {
      return "当前填写的是 IPv4 地址，无法仅测 IPv6，请更换为 IPv6 地址或域名";
    }
    if (l?.[3] === "4") {
      return "当前填写的是 IPv4 专用域名，请选择对应的 IPv6 地址";
    }
  }
  if (t === "ipv4") {
    if (s === "ipv6") {
      return "当前填写的是 IPv6 地址，无法仅测 IPv4，请更换为 IPv4 地址或域名";
    }
    if (l?.[3] === "6") {
      return "当前填写的是 IPv6 专用域名，请选择对应的 IPv4 地址";
    }
  }
  if (t === "dual") {
    const i = validateDualHost(n);
    if (!i.ok) {
      return dualStackError(i);
    }
  }
  return "";
}
function toNodeIdList(node_id) {
  if (Array.isArray(node_id)) {
    return Array.from(new Set(node_id.map((t) => String(t ?? "").trim()).filter(Boolean)));
  }
  if (typeof node_id === "string") {
    const t = node_id.trim();
    if (!t) {
      return [];
    }
    try {
      const n = JSON.parse(t);
      if (Array.isArray(n)) {
        return Array.from(new Set(n.map((s) => String(s ?? "").trim()).filter(Boolean)));
      }
      if (n) {
        return [String(n).trim()].filter(Boolean);
      }
      return [];
    } catch {
      return [t];
    }
  }
  return [];
}
function bindingKey(e) {
  const t = bindingModeOf(e);
  if (t === "online" || t === "all") {
    return t;
  }
  const n = Array.isArray(e.binding_node_ids) ? e.binding_node_ids : toNodeIdList(e.node_id);
  return `manual:${Array.from(new Set(n.map(String)))
    .sort()
    .join(",")}`;
}
function testTypeOf(e) {
  const t = String(e.test_type || "tcping")
    .trim()
    .toLowerCase();
  if (t === "ping" || t === "http") {
    return t;
  }
  return "tcping";
}
function groupDualTargets(e) {
  const t = Array.isArray(e) ? e : [];
  const n = new Map(t.filter((o) => o?.id != null).map((o) => [String(o.id), o]));
  const map = new Map();
  const map_1 = new Map();
  const i = t.filter((o) => !!o.dual_parent_id).sort((o, f) => String(o.id).localeCompare(String(f.id)));
  for (const o of i) {
    const f = String(o.dual_parent_id || "").trim();
    const u = n.get(f);
    if (
      !u ||
      map.has(f) ||
      String(u.id) === String(o.id) ||
      testTypeOf(u) !== "tcping" ||
      testTypeOf(o) !== "tcping" ||
      u.dual_parent_id
    ) {
      continue;
    }
    const g = String(u.address_family || "auto").toLowerCase();
    if (g !== "ipv4" && !(g === "auto" && hostFamily(u.host) === "ipv4")) {
      continue;
    }
    const y = validateDualHost(u.host);
    if (!y.ok) {
      continue;
    }
    const W = String(o.address_family || "auto").toLowerCase();
    if (
      normalizeHost(o.host) === normalizeHost(y.ipv6Host) &&
      Number(o.port) === Number(u.port) &&
      W === y.ipv6Family &&
      bindingKey(o) === bindingKey(u)
    ) {
      map.set(f, o);
      map_1.set(String(o.id), u);
    }
  }
  return t
    .filter((o) => !map_1.has(String(o.id)))
    .map((o) => ({
      ...o,
      dual_companion: map.get(String(o.id)) ?? null,
    }));
}
function withDualCompanions(e, t) {
  const n = new Map(t.map((s) => [String(s.id), s]));
  return e.flatMap((s) => {
    const l = n.get(String(s))?.dual_companion;
    if (l) {
      return [String(s), String(l.id)];
    }
    return [String(s)];
  });
}
export { withDualCompanions };
function getNodeStatus(e, t, n = false) {
  if (n) {
    return "unknown";
  }
  const s = t[e];
  if (!s || s.stat === undefined || s.stat === null) {
    return "unknown";
  }
  if (s.stat === false || s.stat === 0 || s.stat === -1 || (typeof s.stat === "object" && s.stat.offline)) {
    return "offline";
  }
  if (s.stat) {
    return "online";
  }
  return "unknown";
}
const isNodeOnline = (e, t) => getNodeStatus(e, t) === "online";
export { isNodeOnline };
function toLatency(e) {
  if (e == null) {
    return null;
  }
  const t = Number(e);
  if (Number.isFinite(t) && t >= 0) {
    return t;
  }
  return null;
}
function probeStateFor(e, t) {
  const n = String(t);
  const s = e.node_probe_states?.[n];
  if (s) {
    const o = String(s.status || "")
      .trim()
      .toLowerCase();
    const f = s.successRate == null || Number(s.successRate) > 0;
    const u = toLatency(s.avgTime);
    if ((o === "" || o === "completed") && f && u !== null) {
      return u;
    }
  }
  const e_node_avg_times = e.node_avg_times;
  if (e_node_avg_times && Object.prototype.hasOwnProperty.call(e_node_avg_times, n)) {
    const o = toLatency(e_node_avg_times[n]);
    if (o !== null) {
      return o;
    }
  }
  const i = e.latest_by_agent?.find((o) => String(o.sid) === n);
  if (i && i.fresh !== false) {
    const o = String(i.result_status || i.status || "")
      .trim()
      .toLowerCase();
    const f = toLatency(i.latency_ms);
    if ((o === "" || o === "online") && f !== null) {
      return f;
    }
  }
  return null;
}
function probeStatesFor(e, t) {
  const n = [];
  for (const s of t) {
    const l = probeStateFor(s, e);
    if (l !== null) {
      n.push(l);
    }
    const i = s.dual_companion ? probeStateFor(s.dual_companion, e) : null;
    if (i !== null) {
      n.push(i);
    }
  }
  if (n.length) {
    return n.reduce((acc, item) => acc + item, 0) / n.length;
  }
  return null;
}
export { probeStatesFor };
function bindingModeOf(e) {
  const t = String(e.binding_mode || "")
    .trim()
    .toLowerCase();
  if (t === "manual" || t === "all" || t === "online") {
    return t;
  }
  const n = String(e.auto_assign || "")
    .trim()
    .toLowerCase();
  const s = String(e.mode || "")
    .trim()
    .toLowerCase();
  if (n === "online" || s === "online") {
    return "online";
  }
  if (n === "all" || s === "all") {
    return "all";
  }
  return "manual";
}
const bindingNodeIds = (e) => {
  if (Array.isArray(e.binding_node_ids)) {
    return e.binding_node_ids.map(String);
  }
  return toNodeIdList(e.node_id);
};
function bindingLabel(e) {
  const t = bindingModeOf(e);
  if (t === "all") {
    return "所有节点";
  }
  if (t === "online") {
    return "仅在线节点";
  }
  const n = typeof e.binding_node_count === "number" ? e.binding_node_count : bindingNodeIds(e).length;
  if (n > 0) {
    return `${n} 台节点`;
  }
  return "未绑定";
}
function displayStatusOf(e) {
  const t = String(e.display_status || "")
    .trim()
    .toLowerCase();
  if (t === "online" || t === "warning" || t === "offline" || t === "unknown") {
    return t;
  }
  const n = String(e.runtime_status || "")
    .trim()
    .toLowerCase();
  if (n === "ready") {
    return "online";
  }
  if (n === "no_executable_nodes" || n === "no_configured_nodes") {
    return "warning";
  }
  return "unknown";
}
function displayStatusBadge(e) {
  const t = displayStatusOf(e);
  const n = String(e.display_text || "").trim();
  switch (t) {
    case "online":
      return {
        label: n || "正常",
        tone: "success",
      };
    case "warning":
      return {
        label: n || "异常",
        tone: "warning",
      };
    case "offline":
      return {
        label: n || "不可达",
        tone: "danger",
      };
    default:
      return {
        label: n || "检测中",
        tone: "neutral",
      };
  }
}
export { displayStatusBadge };
function parseJsonObject(e) {
  if (!e) {
    return {};
  }
  if (typeof e === "string") {
    try {
      const t = JSON.parse(e);
      if (t && typeof t === "object") {
        return t;
      }
      return {};
    } catch {
      return {};
    }
  }
  return e;
}
const OBSERVER_ERRORS = {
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
};
function observerErrorText(e) {
  const t = String(e || "").trim();
  if (t) {
    return OBSERVER_ERRORS[t] || t;
  }
  return "";
}
function errorText(e, t = "") {
  if (e != null && e !== "") {
    if (typeof e === "object") {
      const n = e.message;
      if (typeof n === "string" && n.trim()) {
        return n.trim();
      }
    } else {
      const n = String(e).trim();
      if (n.startsWith("{")) {
        try {
          const s = JSON.parse(n);
          if (s && typeof s.message === "string" && s.message.trim()) {
            return s.message.trim();
          }
        } catch {}
      }
      if (n) {
        return n;
      }
    }
  }
  return String(t || "").trim();
}
export { errorText };
function httpMethodOf(e) {
  if (testTypeOf(e) !== "http") {
    return null;
  }
  const t = parseJsonObject(e.probe_config);
  return String(t.method || "GET")
    .trim()
    .toUpperCase();
}
export { httpMethodOf };
function legacyAgentNote(e) {
  const t = Number(e.legacy_agent_count ?? 0);
  if (!Number.isFinite(t) || t <= 0) {
    return "";
  }
  const n =
    String(e.address_family || "")
      .trim()
      .toLowerCase() === "ipv6"
      ? "IPv6"
      : "IPv4";
  return `${t} 台旧版 Agent 按系统默认地址检测，实际类型未知，升级 Agent 后只测 ${n}`;
}
function httpTargetLabel(e) {
  if (testTypeOf(e) === "http") {
    const n = parseJsonObject(e.probe_config);
    if (n.url) {
      try {
        const s = new URL(n.url);
        return `${s.origin}${s.pathname || "/"}`;
      } catch {
        return n.url;
      }
    }
    return e.host || "—";
  }
  const t = String(e.host || "").trim();
  if (t) {
    if (testTypeOf(e) === "tcping" && e.port) {
      if (t.includes(":") && !t.startsWith("[")) {
        return `[${t}]:${e.port}`;
      }
      return `${t}:${e.port}`;
    }
    return t;
  }
  return "—";
}
export { httpTargetLabel };
function bindingSummaryLines(e) {
  const t = bindingModeOf(e);
  const s = [
    `执行范围：${t === "all" ? "所有节点" : t === "online" ? "仅在线节点" : "指定节点"}（${bindingLabel(e)}）`,
  ];
  const l = String(e.display_message || e.runtime_message || "").trim();
  if (l) {
    s.push(l);
  }
  if ((e.not_applicable_count ?? 0) > 0 && !l.includes("台不适用")) {
    s.push(`${e.not_applicable_count} 台不适用：${e.not_applicable_message || "当前节点无法探测该目标"}`);
  }
  const i = legacyAgentNote(e);
  if (i) {
    s.push(i);
  }
  if (e.latest_addresses?.length) {
    s.push(`最近实测：${e.latest_addresses.join(" · ")}`);
  }
  const o = String(e.execution_status || "")
    .trim()
    .toLowerCase();
  const f = String(e.failure_kind || "").trim();
  const u = String(e.runtime_status || "")
    .trim()
    .toLowerCase();
  const g = displayStatusOf(e);
  if (u === "no_configured_nodes") {
    s.push("未选择监控节点");
  } else if (u === "no_executable_nodes") {
    s.push("节点离线或配置错误");
  } else if (o === "observer_failed") {
    if (f) {
      s.push(`失败类型：${observerErrorText(f)}`);
    }
    s.push("当前结果未知，不计为目标超时");
  } else if (o === "config_failed") {
    if (f) {
      s.push(`失败类型：${observerErrorText(f)}`);
    }
    s.push("配置错误不计为服务宕机");
  } else if (o === "not_applicable") {
    s.push("这些节点测不了这个目标，不计为目标失败");
  } else if (o === "no_data") {
    s.push("当前结果未知，不计为目标失败");
  } else if (g === "unknown") {
    s.push("等待检测");
  }
  return s.join(`
`);
}
export { bindingSummaryLines };
function isNodeBound(e, t) {
  const n = bindingModeOf(e);
  switch (n) {
    case "all":
      return true;
    case "online":
      if (Array.isArray(e.runtime_node_ids)) {
        return e.runtime_node_ids.includes(t);
      }
      return true;
    default:
      return bindingNodeIds(e).includes(t);
  }
}
export { isNodeBound };
function groupIdsOf(e) {
  const set = new Set();
  const n = (s) => {
    const l = String(s ?? "").trim();
    if (l) {
      set.add(l);
    }
  };
  e.group_ids?.forEach(n);
  e.groups?.forEach(n);
  e.data?.group_ids?.forEach(n);
  if (e.group_id) {
    n(e.group_id);
  }
  return Array.from(set);
}
function nodeCountryCode(e, t) {
  const n = t?.[String(e.id)]?.data;
  const s = e.country || e.country_code || n?.location?.code || n?.country || "";
  return String(s).trim().toUpperCase();
}
export { nodeCountryCode };
function collectTagNames(e, t) {
  if (Array.isArray(e)) {
    for (const n of e) {
      if (n && typeof n === "object" && "name" in n) {
        const s = String(n.name ?? "").trim();
        if (s) {
          t.add(s);
        }
      } else {
        const s = String(n ?? "").trim();
        if (s) {
          t.add(s);
        }
      }
    }
  } else if (typeof e === "string") {
    for (const n of e.split(/[,，\s]+/)) {
      const s = n.trim();
      if (s) {
        t.add(s);
      }
    }
  }
}
function nodeTags(e, t) {
  const set = new Set();
  collectTagNames(e.tags, set);
  collectTagNames(t?.[String(e.id)]?.data?.tags, set);
  return Array.from(set);
}
function nodeLocationParts(e, t) {
  const n = [];
  const s = nodeCountryCode(e, t);
  const l = s ? c_2(s) : String(e.region || "").trim();
  if (l) {
    n.push(l);
  }
  const i = nodeTags(e, t);
  if (i.length > 0) {
    n.push(i.slice(0, 3).join(" · "));
  }
  return n.join(" · ");
}
export { nodeLocationParts };
function normalizeMtrOptions(e) {
  const t = Math.max(1, Number(e.probeCount) || 8);
  const n = Math.max(1, Number(e.probeTimeoutSec) || 5);
  const e_probeIntervalMs = e.probeIntervalMs;
  const l =
    e_probeIntervalMs != null && Number.isFinite(Number(e_probeIntervalMs))
      ? Math.max(0, Number(e_probeIntervalMs))
      : 200;
  const i = Math.max(60, Number(e.intervalSec) || 60);
  const estimatedSec = Math.ceil((t * n * 1000 + Math.max(0, t - 1) * l) / 1000);
  return {
    estimatedSec,
    passiveTimeoutSec: Math.min(180, Math.max(15, estimatedSec + 10)),
    overInterval: estimatedSec >= i,
  };
}
function groupScopeLabel(e, t) {
  const n = Array.isArray(e) ? e : [];
  if (!n.length) {
    return "未配置";
  }
  if (t.length > 0 && n.length === t.length) {
    return `全部 ${t.length} 组`;
  }
  const s = t.filter((l) => n.includes(l.id)).map((l) => l.label);
  if (s.length) {
    return s.join(" + ");
  }
  return `${n.length} 组`;
}
function cronLabel(e) {
  const t = String(e || "")
    .trim()
    .split(/\s+/);
  if (t.length < 5) {
    return e || "—";
  }
  const [n, s, , , l] = t;
  if (s?.startsWith("*/")) {
    return `每 ${s.slice(2)} 小时`;
  }
  const i = `${pad2(Number(s) || 0)}:${pad2(Number(n) || 0)}`;
  if (l === "*") {
    return `每天 ${i}`;
  }
  return `每周${["日", "一", "二", "三", "四", "五", "六"][Number(l)] ?? l} ${i}`;
}
function parseCronPreset(e) {
  const t = String(e || "0 */6 * * *")
    .trim()
    .split(/\s+/);
  const minute = Math.min(59, Math.max(0, Number(t[0]) || 0));
  const s = t[1] || "*/6";
  const l = t[4] || "*";
  if (s.startsWith("*/")) {
    return {
      preset: "interval",
      intervalHours: Number(s.slice(2)) || 6,
      weekday: 1,
      hour: 3,
      minute: 0,
    };
  }
  const hour = /^\d+$/.test(s) ? Math.min(23, Number(s)) : 3;
  if (l !== "*") {
    return {
      preset: "weekly",
      intervalHours: 6,
      weekday: /^\d+$/.test(l) ? Number(l) % 7 : 1,
      hour,
      minute,
    };
  }
  return {
    preset: "daily",
    intervalHours: 6,
    weekday: 1,
    hour,
    minute,
  };
}
function buildCron(e) {
  if (e.preset === "interval") {
    return `0 */${e.intervalHours} * * *`;
  }
  const t = Math.min(23, Math.max(0, Math.floor(e.hour)));
  const n = Math.min(59, Math.max(0, Math.floor(e.minute)));
  if (e.preset === "weekly") {
    return `${n} ${t} * * ${e.weekday}`;
  }
  return `${n} ${t} * * *`;
}
const UNLOCK_STATUS = {
  unlocked: {
    label: "可用",
    tone: "success",
  },
  restricted: {
    label: "受限",
    tone: "warning",
  },
  blocked: {
    label: "未解锁",
    tone: "neutral",
  },
  banned: {
    label: "被封禁",
    tone: "danger",
  },
  failed: {
    label: "检测失败",
    tone: "danger",
  },
  ipv6_unsupported: {
    label: "不支持 IPv6",
    tone: "neutral",
  },
  unexpected: {
    label: "响应异常",
    tone: "warning",
  },
  network_error: {
    label: "网络错误",
    tone: "warning",
  },
};
const statusMeta = (e) =>
  UNLOCK_STATUS[e] ?? {
    label: "未知",
    tone: "warning",
  };
export { statusMeta };
let regionNamesCache = null;
function sanitizeRegionName(e) {
  if (!e) {
    return "—";
  }
  const t = String(e).trim();
  if (!/^[\p{L}\p{M}\s()/-]{1,80}$/u.test(t)) {
    return "—";
  }
  if (/^[a-z]{2}$/i.test(t)) {
    try {
      regionNamesCache ??= new Intl.DisplayNames(["zh-CN"], {
        type: "region",
      });
      return regionNamesCache.of(t.toUpperCase()) || t.toUpperCase();
    } catch {
      return t.toUpperCase();
    }
  }
  return t;
}
export { sanitizeRegionName };
function formatMs(e) {
  const t = toLatency(e);
  if (t === null) {
    return "—";
  }
  return `${Math.round(t)} ms`;
}
function formatPercentAuto(e) {
  if (e == null || !Number.isFinite(Number(e))) {
    return "—";
  }
  const t = Number(e);
  return `${(t > 1 ? t : t * 100).toFixed(1)}%`;
}
function formatRatioPercent(e) {
  if (e == null || !Number.isFinite(Number(e))) {
    return "—";
  }
  return `${(Number(e) * 100).toFixed(1)}%`;
}
function formatDurationSec(e) {
  if (e == null || !Number.isFinite(Number(e))) {
    return "—";
  }
  const t = Number(e);
  if (t < 60) {
    return `${t.toFixed(t > 0 && t < 10 ? 1 : 0)} 秒`;
  }
  if (t < 3600) {
    return `${Math.floor(t / 60)} 分钟`;
  }
  return `${Math.floor(t / 3600)} 小时 ${Math.floor((t % 3600) / 60)} 分钟`;
}
function formatTimestamp(e, timeZone = BusinessTime.ZONE) {
  if (e == null || e === "") {
    return "—";
  }
  const n = typeof e === "number" ? (e < 1000000000000 ? e * 1000 : e) : Date.parse(String(e));
  if (!Number.isFinite(n)) {
    return "—";
  }
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).format(new Date(n));
  } catch {
    return BusinessTime.monthDayTime(n);
  }
}
const MAX_SUGGESTIONS = 160;
const MAX_SELECT_FILTERED = 24;
const CARRIER_ORDER = {
  cu: 0,
  cm: 1,
  ct: 2,
};
function presetLabel(e) {
  const t = String(e.label || "").trim();
  if (t) {
    return t.replace(/([\u4e00-\u9fa5])\s+([\u4e00-\u9fa5])/g, "$1$2");
  }
  const n = String(e.provinceName || e.province || "").trim();
  const s = String(e.carrierName || e.isp || "").trim();
  if (n && s) {
    return `${n}${s}`;
  }
  return String(e.host || "").trim();
}
function groupProvinces(items) {
  const map = new Map();
  const map_1 = new Map();
  for (const i of items) {
    const o = String(i.provinceCode || "")
      .trim()
      .toLowerCase();
    const f = String(i.provinceName || i.province || "").trim();
    if (o && f) {
      const y = map.get(o);
      if (y) {
        y.count += 1;
      } else {
        map.set(o, {
          code: o,
          name: f,
          count: 1,
        });
      }
    }
    const u = String(i.carrierCode || "")
      .trim()
      .toLowerCase();
    const g = String(i.carrierName || i.isp || "").trim();
    if (u && g) {
      const y = map_1.get(u);
      if (y) {
        y.count += 1;
      } else {
        map_1.set(u, {
          code: u,
          name: g,
          count: 1,
        });
      }
    }
  }
  const provinces = Array.from(map.values()).sort((i, o) => i.code.localeCompare(o.code, "en"));
  const carriers = Array.from(map_1.values()).sort((i, o) => {
    const f = CARRIER_ORDER[i.code] ?? 99;
    const u = CARRIER_ORDER[o.code] ?? 99;
    if (f !== u) {
      return f - u;
    }
    return i.code.localeCompare(o.code, "en");
  });
  return {
    provinces,
    carriers,
  };
}
function targetMatches(e, t) {
  if (t) {
    return [
      e.host,
      e.label,
      e.displayLabel,
      e.provinceName,
      e.provinceCode,
      e.province,
      e.carrierName,
      e.carrierCode,
      e.isp,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(t);
  }
  return true;
}
function PresetTargetPicker({
  id,
  value,
  items,
  placeholder,
  required,
  disabled,
  multiSelect = false,
  selectedHosts,
  onChange,
  onSelect,
  onToggleSelect,
  onSelectFiltered,
  onSubmitCustom,
}) {
  const id_1 = useId();
  const U = useRef(null);
  const L = useRef(null);
  const X = useRef(null);
  const H = useRef(false);
  const Q = useRef(false);
  const [A, le] = useState(false);
  const [z, ee] = useState("");
  const [$, M] = useState("");
  const te = (m = false) => {
    le(false);
    if (multiSelect && Q.current) {
      Q.current = false;
      onChange("");
    }
    if (m) {
      H.current = true;
      L.current?.focus();
    }
  };
  u_2(A && items.length > 0, L, X, {
    align: "left",
    gap: 4,
    edge: 8,
    matchWidth: true,
  });
  const P = useMemo(() => groupProvinces(items), [items]);
  const j = P.provinces.length > 0 || P.carriers.length > 0;
  useEffect(() => {
    if (z && !P.provinces.some((m) => m.code === z)) {
      ee("");
    }
    if ($ && !P.carriers.some((m) => m.code === $)) {
      M("");
    }
  }, [P, z, $]);
  useEffect(() => {
    if (!A) {
      return;
    }
    const m = (x) => {
      const x_target = x.target;
      if (x_target instanceof Node) {
        if (!(
          U.current?.contains(x_target) ||
          X.current?.contains(x_target) ||
          (x_target instanceof Element && x_target.closest(".admin-select-popover"))
        )) {
          te(false);
        }
      }
    };
    document.addEventListener("mousedown", m);
    return () => document.removeEventListener("mousedown", m);
  }, [A, multiSelect, onChange]);
  const Oe = useMemo(
    () => [
      {
        value: "",
        label: "全部省份",
      },
      ...P.provinces.map((m) => ({
        value: m.code,
        label: `${m.name} (${m.count})`,
      })),
    ],
    [P.provinces],
  );
  const Ae = useMemo(
    () => [
      {
        value: "",
        label: "全部运营商",
      },
      ...P.carriers.map((m) => ({
        value: m.code,
        label: `${m.name} (${m.count})`,
      })),
    ],
    [P.carriers],
  );
  const V = value.trim().toLowerCase();
  const D = useMemo(() => {
    const m = [];
    for (const x of items) {
      const _ = String(x.provinceCode || "")
        .trim()
        .toLowerCase();
      const ae = String(x.carrierCode || "")
        .trim()
        .toLowerCase();
      if (
        !(z && _ !== z) &&
        !($ && ae !== $) &&
        targetMatches(x, V) &&
        (m.push(x), m.length >= MAX_SUGGESTIONS)
      ) {
        break;
      }
    }
    return m;
  }, [items, z, $, V]);
  const Z = () => {
    if (!(disabled || items.length === 0)) {
      le(true);
    }
  };
  const Te = (m) => {
    if (multiSelect) {
      Q.current = true;
      if (onToggleSelect) {
        onToggleSelect(m);
      } else if (onSelect) {
        onSelect(m);
      }
      return;
    }
    if (onSelect) {
      onSelect(m);
    } else {
      onChange(m.host);
    }
    le(false);
    H.current = true;
    L.current?.focus();
  };
  const ne = useMemo(() => {
    if (!multiSelect || !selectedHosts) {
      return D;
    }
    return D.filter((m) => !selectedHosts.has(m.host.trim().toLowerCase()));
  }, [multiSelect, selectedHosts, D]);
  const Me =
    multiSelect && !!onSelectFiltered && D.length > 0 && D.length <= MAX_SELECT_FILTERED && ne.length > 0;
  return (
    <div
      ref={U}
      className="mon-catalog-field"
      data-catalog-open={A ? "true" : undefined}
      onKeyDown={(m) => {
        if (m.key === "Escape" && A && !m.defaultPrevented) {
          m.preventDefault();
          m.stopPropagation();
          te(true);
        }
      }}
    >
      <Input
        ref={L}
        id={id}
        mono
        autoComplete="off"
        role="combobox"
        aria-expanded={A}
        aria-controls={A ? id_1 : undefined}
        aria-autocomplete="list"
        value={value}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        onFocus={() => {
          if (H.current) {
            H.current = false;
            return;
          }
          Z();
        }}
        onClick={() => {
          if (!A) {
            Z();
          }
        }}
        onKeyDown={(m) => {
          if (m.key === "Escape" && A) {
            m.preventDefault();
            m.stopPropagation();
            te(false);
            return;
          }
          if (m.key === "ArrowDown" && !A) {
            m.preventDefault();
            Z();
            return;
          }
          if (m.key === "Enter" && multiSelect && onSubmitCustom && value.trim()) {
            const x = value.trim();
            if (x.includes(".") || x.includes(":") || x.toLowerCase() === "localhost") {
              m.preventDefault();
              Q.current = false;
              onSubmitCustom(x);
            }
          }
        }}
        onChange={(m) => {
          const value = m.target.value;
          if (multiSelect) {
            Q.current = false;
          }
          onChange(value);
          if (!A && items.length > 0) {
            le(true);
          }
        }}
      />
      {A && items.length > 0
        ? createPortal(
            <div
              ref={X}
              id={id_1}
              role="listbox"
              aria-label="预设目标列表"
              aria-multiselectable={multiSelect ? "true" : undefined}
              className="mon-catalog-popover ds-popover"
              data-catalog-popover="true"
              onKeyDown={(m) => {
                if (m.key === "Escape" && !m.defaultPrevented) {
                  m.preventDefault();
                  m.stopPropagation();
                  te(true);
                }
              }}
            >
              {j ? (
                <div className="mon-catalog-filters">
                  <Select size="sm" ariaLabel="按省份筛选预设目标" value={z} options={Oe} onChange={ee} />
                  <Select size="sm" ariaLabel="按运营商筛选预设目标" value={$} options={Ae} onChange={M} />
                </div>
              ) : null}
              <div className="mon-catalog-list">
                {D.length === 0 ? (
                  <div className="mon-catalog-empty">没有匹配目标</div>
                ) : (
                  D.map((m) => {
                    const x = presetLabel(m);
                    const _ = [m.provinceName || m.province, m.carrierName || m.isp]
                      .filter(Boolean)
                      .join(" / ");
                    const ae = m.host.trim().toLowerCase();
                    const ve = multiSelect ? !!selectedHosts?.has(ae) : ae === V;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={ve}
                        className="mon-catalog-item"
                        data-catalog-option={m.host}
                        data-picked={multiSelect ? (ve ? "true" : "false") : undefined}
                        onMouseDown={(re) => re.preventDefault()}
                        onClick={() => Te(m)}
                        key={m.id || m.host}
                      >
                        {multiSelect ? (
                          <span className="mon-catalog-check" aria-hidden="true">
                            {ve ? <I_2 name="selected" size="xs" /> : null}
                          </span>
                        ) : null}
                        <span className="mon-catalog-item-main">
                          <span className="mon-catalog-item-title">{x}</span>
                          <span className="mon-catalog-item-host admin-mono">{m.host}</span>
                        </span>
                        <span className="mon-catalog-item-meta">{_ || "内置"}</span>
                      </button>
                    );
                  })
                )}
              </div>
              {multiSelect ? (
                <div className="mon-catalog-footer" data-catalog-footer="true">
                  <span className="mon-catalog-footer-meta tabular-nums">
                    {selectedHosts && selectedHosts.size > 0
                      ? `已选 ${selectedHosts.size} 项`
                      : `匹配 ${D.length} 项`}
                  </span>
                  <div className="inline-flex items-center gap-1.5">
                    {Me ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-catalog-select-all="true"
                        onMouseDown={(m) => m.preventDefault()}
                        onClick={() => {
                          Q.current = true;
                          onSelectFiltered?.(ne);
                        }}
                      >{`全选当前 (${ne.length})`}</Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="default"
                      data-catalog-done="true"
                      onMouseDown={(m) => m.preventDefault()}
                      onClick={() => te(true)}
                    >
                      完成
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
const SCHEDULE_INTERVALS = [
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
const FAMILY_OPTIONS = [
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
];
const NODE_SCOPE_OPTIONS = [
  {
    value: "all",
    label: "全部节点",
  },
  {
    value: "dynamic",
    label: "动态范围",
  },
  {
    value: "sids",
    label: "指定节点",
  },
];
const TAG_MATCH_OPTIONS = [
  {
    value: "any",
    label: "满足任一标签",
  },
  {
    value: "all",
    label: "同时满足全部",
  },
];
const INTERVAL_LABELS = {
  hourly: "每小时",
  daily: "每天",
  weekly: "每周",
};
function stripHostPort(e) {
  const t = e.trim();
  if (!t) {
    return "";
  }
  const n = t.match(/^\[([^\]]+)\](?::\d+)?$/);
  let s = n ? String(n[1] || "").trim() : t;
  if ((s.match(/:/g) || []).length === 1 && /:\d+$/.test(s)) {
    s = s.replace(/:\d+$/, "");
  }
  return s;
}
function parseTargetLines(e) {
  const t = [];
  const n = e.split(/\r?\n/);
  for (const s of n) {
    const l = s.trim();
    if (!l || l.startsWith("#")) {
      continue;
    }
    if (/[,;，；]/.test(l)) {
      for (const o of l.split(/[,;，；]+/)) {
        const f = stripHostPort(o);
        if (f) {
          t.push({
            host: f,
          });
        }
      }
      continue;
    }
    const i = l.split(/\s+/).filter(Boolean);
    if (i.length === 1) {
      const o = stripHostPort(i[0]);
      if (o) {
        t.push({
          host: o,
        });
      }
    } else if (i.length >= 2) {
      const o = /^[a-zA-Z0-9.:[\]-]+$/.test(i[0]) && /[.:]/.test(i[0]);
      if (/^[a-zA-Z0-9.:[\]-]+$/.test(i[i.length - 1]) && /[.:]/.test(i[i.length - 1]) && !o) {
        const u = stripHostPort(i[i.length - 1]);
        const g = i.slice(0, -1).join(" ").trim();
        if (u) {
          t.push({
            host: u,
            label: g,
          });
        }
      } else {
        const u = stripHostPort(i[0]);
        const g = i.slice(1).join(" ").trim();
        if (u) {
          t.push({
            host: u,
            label: g,
          });
        }
      }
    }
  }
  return t;
}
function dedupeTargets(e) {
  const set = new Set();
  const n = [];
  for (const s of e) {
    const l = stripHostPort(s.host);
    if (!l) {
      continue;
    }
    const i = `${l.toLowerCase()}|${s.addressFamily}`;
    if (!set.has(i)) {
      set.add(i);
      n.push({
        host: l,
        label: s.label?.trim() || undefined,
        addressFamily: s.addressFamily,
        sourceMonitorTargetId: s.sourceMonitorTargetId ?? null,
      });
    }
  }
  return n;
}
const NO_NODES = [];
const MAX_TARGETS = 20; // 一个方案最多几个检测目标，和后端一致
// 节点、监控目标没读到时照实说，不写成「没有」
function CatalogUnread({ what, query }) {
  return (
    <div className="flex items-center justify-between gap-2" role="alert">
      <span className="mon-meta-text">{`${what}读取失败`}</span>
      <Button size="sm" icon="retry" loading={query.loading} onClick={() => void query.reload()}>
        重试
      </Button>
    </div>
  );
}
function RoutePlanAssignDrawer({
  open,
  mode,
  editingPolicy = null,
  initialDraft = null,
  preselectedNodes = NO_NODES,
  presets,
  onClose,
  onSaved,
}) {
  const u = mode === "bind-nodes";
  const g = useMemo(
    () => Array.from(new Set(preselectedNodes.map((a) => a.sid).filter(Boolean))).join("\0"),
    [preselectedNodes],
  );
  const sids = useMemo(() => {
    if (g) {
      return g.split("\0");
    }
    return [];
  }, [g]);
  const W = editingPolicy?.id ?? "";
  const B = useRef(editingPolicy);
  B.current = editingPolicy;
  const w = useRef(initialDraft);
  w.current = initialDraft;
  const U = useMemo(() => {
    if (initialDraft) {
      return JSON.stringify(initialDraft);
    }
    return "";
  }, [initialDraft]);
  const [L, X] = useState("existing");
  const [H, Q] = useState([]);
  const [A, le] = useState("");
  const [z, ee] = useState("");
  const [$, M] = useState([]);
  const [te, P] = useState("");
  const [j, Oe] = useState("auto");
  const [Ae, V] = useState("daily");
  const [D, Z] = useState("10");
  const [Te, ne] = useState(true);
  const [Me, m] = useState(false);
  const [x, _] = useState("none");
  const [ae, ve] = useState("");
  const [re, nt] = useState([]);
  const [yt, at] = useState("");
  const [ce, He] = useState("all");
  const [be, je] = useState([]);
  const [de, Be] = useState([]);
  const [rt, Ue] = useState("any");
  const [ye, qe] = useState([]);
  const [Ee, ue] = useState([]);
  const [q, Ie] = useState([]);
  const [Ge, Le] = useState(false);
  const me = 25;
  const [Pe, st] = useState("");
  const [De, wt] = useState("");
  const [Re, Nt] = useState("");
  const [an, we] = useState(1);
  const [St, Ke] = useState(false);
  const [xt, it] = useState("");
  const [kt, v] = useState("");
  const [G, ze] = useState(null);
  const [rn, We] = useState(false);
  const Qe = useRef(0);
  const Ve = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const ot = useQuery(loadMtrCatalog, [], {
    enabled: open,
    keepPrevious: true,
    cacheKey: "mtr:route-plan-catalog-bundle",
    staleTimeMs: 30000,
  });
  const lt = useQuery(getTargetPresets, [], {
    enabled: open,
    keepPrevious: true,
    cacheKey: "monitor:target-catalog",
    staleTimeMs: 300000,
  });
  const se = useQuery(
    (a) =>
      getMtrPlans(
        {
          limit: 100,
        },
        a,
      ),
    [],
    {
      enabled: open && (u || !presets || presets.length === 0),
      keepPrevious: true,
      cacheKey: "mtr:policies:drawer",
      staleTimeMs: 15000,
    },
  );
  const Ct = useMemo(() => {
    if (presets && presets.length > 0) {
      return presets;
    }
    return se.data?.presets ?? [];
  }, [presets, se.data?.presets]);
  const J = se.data?.items ?? [];
  const ot_data = ot.data;
  useEffect(() => {
    if (!open) {
      return;
    }
    v("");
    _("none");
    ve("");
    nt([]);
    at("");
    st("");
    wt("");
    Nt("");
    we(1);
    Ke(false);
    it("");
    P("");
    Oe("auto");
    le("");
    Q([]);
    ze(null);
    const B_current = B.current;
    const w_current = w.current;
    const c = g ? g.split("\0") : [];
    if (u) {
      X("existing");
      ee("");
      M([]);
      V("daily");
      Z("10");
      ne(true);
      m(false);
      He("sids");
      je([]);
      Be([]);
      Ue("any");
      qe([]);
      ue(c);
      Ie([]);
      Le(false);
      return;
    }
    if (B_current) {
      ee(B_current.name || "");
      M(dedupeTargets(B_current.targets || []));
      V(B_current.intervalType || "daily");
      Z(String(B_current.mtrCount || 10));
      ne(B_current.enabled !== false);
      m(!!B_current.alertOnChange);
      He(B_current.scope?.mode || "sids");
      je(B_current.scope?.groupIds || []);
      Be(B_current.scope?.tags || []);
      Ue(B_current.scope?.tagMatch === "all" ? "all" : "any");
      qe(B_current.scope?.countries || []);
      ue(B_current.scope?.sids || []);
      Ie(B_current.scope?.excludeSids || []);
      Le((B_current.scope?.excludeSids || []).length > 0);
      return;
    }
    ee(w_current?.name ?? "");
    M(dedupeTargets(w_current?.targets ?? []));
    V(w_current?.intervalType ?? "daily");
    Z(String(w_current?.mtrCount ?? 10));
    ne(w_current?.enabled ?? true);
    m(w_current?.alertOnChange ?? false);
    He(w_current?.scopeMode ?? (c.length > 0 ? "sids" : "all"));
    je(w_current?.groupIds ?? []);
    Be(w_current?.tags ?? []);
    Ue(w_current?.tagMatch ?? "any");
    qe(w_current?.countries ?? []);
    ue(w_current?.sids ?? c);
    Ie(w_current?.excludeSids ?? []);
    Le((w_current?.excludeSids?.length ?? 0) > 0);
  }, [open, u, W, U, g]);
  useEffect(() => {
    if (open && u && se.data && !se.loading && J.length === 0) {
      X("new");
    }
  }, [open, u, se.data, se.loading, J.length]);
  const mode_1 = u ? "sids" : ce;
  const Ze = u ? sids : Ee;
  const ct = !u || L === "new";
  const $t = (dryRun) => {
    if ($.length === 0) {
      return null;
    }
    const mtrCount = Number.parseInt(D, 10);
    if (
      !Number.isInteger(mtrCount) ||
      mtrCount < 1 ||
      mtrCount > 20 ||
      (mode_1 === "dynamic" && be.length === 0 && de.length === 0 && ye.length === 0) ||
      (mode_1 === "sids" && Ze.length === 0)
    ) {
      return null;
    }
    return {
      name: z.trim() || undefined,
      targets: $.map((c) => ({
        host: c.host,
        label: c.label,
        addressFamily: c.addressFamily,
        sourceMonitorTargetId: c.sourceMonitorTargetId ?? null,
      })),
      intervalType: Ae,
      mtrCount,
      enabled: Te,
      alertOnChange: Me,
      scope: {
        mode: mode_1,
        groupIds: mode_1 === "dynamic" ? be : [],
        tags: mode_1 === "dynamic" ? de : [],
        tagMatch: mode_1 === "dynamic" ? rt : "any",
        countries: mode_1 === "dynamic" ? ye : [],
        sids: mode_1 === "sids" ? Ze : [],
        excludeSids: mode_1 === "sids" ? [] : q,
      },
      dryRun,
    };
  };
  useEffect(() => {
    if (!open || !ct) {
      ze(null);
      We(false);
      return;
    }
    const a = $t(true);
    if (!a) {
      ze(null);
      We(false);
      return;
    }
    const d = ++Qe.current;
    const abortController = new AbortController();
    We(true);
    const p = window.setTimeout(() => {
      (editingPolicy
        ? updateMtrPlan(editingPolicy.id, a, abortController.signal)
        : createMtrPlan(a, abortController.signal)
      )
        .then((T) => {
          if (d === Qe.current && !abortController.signal.aborted) {
            ze(T);
          }
        })
        .catch(() => {
          if (d === Qe.current && !abortController.signal.aborted) {
            ze(null);
          }
        })
        .finally(() => {
          if (d === Qe.current && !abortController.signal.aborted) {
            We(false);
          }
        });
    }, 300);
    return () => {
      window.clearTimeout(p);
      abortController.abort();
    };
  }, [open, ct, editingPolicy?.id, z, $, Ae, D, Te, Me, mode_1, be, de, rt, ye, Ze, q]);
  const items = useMemo(() => (j === "ipv6" ? lt.data?.ipv6Targets : lt.data?.targets) ?? [], [lt.data, j]);
  const selectedHosts = useMemo(
    () => new Set($.map((a) => a.host.trim().toLowerCase()).filter(Boolean)),
    [$],
  );
  const onToggleSelect = (a) => {
    const d = stripHostPort(a.host);
    if (!d) {
      return;
    }
    const c = d.toLowerCase();
    if (selectedHosts.has(c)) {
      M((T) => T.filter((Ne) => Ne.host.trim().toLowerCase() !== c));
      return;
    }
    const p = familyMismatchMessage(d, j);
    if (p) {
      v(p);
      return;
    }
    v("");
    const C = presetLabel(a);
    M((T) => {
      const Ne = dedupeTargets([
        ...T,
        {
          host: d,
          label: C,
          addressFamily: j,
        },
      ]);
      if (Ne.length > MAX_TARGETS) {
        v(`单个方案最多包含 ${MAX_TARGETS} 个检测目标`);
        return T;
      }
      return Ne;
    });
  };
  const onSelectFiltered = (a) => {
    const d = [];
    for (const c of a) {
      const p = stripHostPort(c.host);
      if (p) {
        if (!familyMismatchMessage(p, j)) {
          d.push({
            host: p,
            label: presetLabel(c),
            addressFamily: j,
          });
        }
      }
    }
    if (d.length) {
      v("");
      M((c) => {
        const p = dedupeTargets([...c, ...d]);
        if (p.length > MAX_TARGETS) {
          v(`单个方案最多包含 ${MAX_TARGETS} 个检测目标`);
          return c;
        }
        return p;
      });
    }
  };
  const At = (a, d) => {
    const c = stripHostPort(a ?? te);
    if (!c) {
      v("请输入有效的域名或 IP");
      return;
    }
    const p = familyMismatchMessage(c, j);
    if (p) {
      v(p);
      return;
    }
    v("");
    M((C) => {
      const T = dedupeTargets([
        ...C,
        {
          host: c,
          label: undefined,
          addressFamily: j,
        },
      ]);
      if (T.length > MAX_TARGETS) {
        v(`单个方案最多包含 ${MAX_TARGETS} 个检测目标`);
        return C;
      }
      return T;
    });
    P("");
  };
  const cn = (a) => {
    v("");
    M(dedupeTargets(a.targets));
    if (!z.trim()) {
      ee(a.name);
    }
    V(a.intervalType || "daily");
    Z(String(a.mtrCount || 10));
    n_1(`已填入「${a.name}」的 ${a.targets.length} 个目标`, "info");
  };
  // 加进目标列表，放不下的不加，按实际加了几个来提示
  const addTargets = (list, verb, noun) => {
    const all = dedupeTargets([...$, ...list]);
    const next = all.slice(0, MAX_TARGETS);
    const cut = all.length - next.length;
    M(next);
    n_1(
      `已${verb} ${next.length - $.length} 个${noun}${cut > 0 ? `，${cut} 个没加：单个方案最多 ${MAX_TARGETS} 个` : ""}`,
      cut > 0 ? "warning" : "success",
    );
  };
  const dn = () => {
    if (!ot_data || re.length === 0) {
      return;
    }
    const a = new Set(re);
    const d = ot_data.monitorTargets
      .filter((c) => a.has(c.id))
      .map((c) => ({
        host: c.host,
        label: c.name,
        addressFamily: c.addressFamily,
        sourceMonitorTargetId: c.id,
      }));
    addTargets(d, "导入", "网络质量监控目标");
    nt([]);
    _("none");
  };
  const un = () => {
    const a = parseTargetLines(yt);
    if (a.length === 0) {
      v("未识别到有效的域名或 IP，请每行输入一个目标");
      return;
    }
    const d = [];
    const c = [];
    for (const p of a) {
      if (familyMismatchMessage(p.host, "auto")) {
        d.push(p.host);
      } else {
        c.push({
          host: p.host,
          label: p.label,
          addressFamily: "auto",
        });
      }
    }
    if (c.length === 0) {
      v(`粘贴内容均不合法（例如 ${d[0]}）`);
      return;
    }
    v(d.length > 0 ? `已忽略 ${d.length} 条格式不合法的目标` : "");
    addTargets(c, "添加", "检测目标");
    at("");
    _("none");
  };
  const fe = (a, d, c) => {
    c(a.includes(d) ? a.filter((p) => p !== d) : [...a, d]);
  };
  const O = useMemo(() => {
    const a = ot_data?.nodes ?? [];
    const d = Pe.trim().toLowerCase();
    return a.filter(
      (c) =>
        !(
          (De && !c.groupIds.includes(De)) ||
          (Re && !c.tags.includes(Re)) ||
          (d &&
            ![c.name, c.sid, ...c.groupNames, ...c.tags, c.countryCode, c.countryName]
              .join(" ")
              .toLowerCase()
              .includes(d))
        ),
    );
  }, [ot_data?.nodes, Pe, De, Re]);
  useEffect(() => {
    we(1);
  }, [Pe, De, Re, ce, Ge]);
  const pe = Math.max(1, Math.ceil(O.length / me));
  const ge = Math.min(an, pe);
  const he = (ge - 1) * me;
  const Tt = useMemo(() => O.slice(he, he + me), [O, he]);
  const pickable = O.filter((a) => !a.windows); // Windows 探针测不了路由
  const windowsCount = (ot_data?.nodes ?? []).filter((a) => a.windows).length;
  const nodesUnread = !!ot_data?.nodesUnread;
  const mn = () => {
    const a = xt
      .split(/[\r\n,，;；]+/)
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    if (a.length === 0) {
      return;
    }
    const d = ot_data?.nodes ?? [];
    const set = new Set();
    for (const p of a) {
      for (const C of d) {
        if (
          C.sid.toLowerCase() === p ||
          C.sid.toLowerCase().startsWith(p) ||
          C.name.toLowerCase() === p ||
          C.name.toLowerCase().includes(p)
        ) {
          set.add(C.sid);
        }
      }
    }
    if (set.size === 0) {
      v(
        !ot_data || nodesUnread
          ? "节点列表还没读到，先点「重试」再匹配"
          : "未在节点列表中匹配到粘贴的名称或 SID",
      );
      return;
    }
    v("");
    ue((p) => Array.from(new Set([...p, ...set])));
    it("");
    Ke(false);
    n_1(`已勾选匹配的 ${set.size} 台节点`, "success");
  };
  const Mt = useMemo(() => {
    const a = ot_data?.monitorTargets ?? [];
    const d = ae.trim().toLowerCase();
    if (d) {
      return a.filter((c) => c.name.toLowerCase().includes(d) || c.host.toLowerCase().includes(d));
    }
    return a;
  }, [ot_data?.monitorTargets, ae]);
  const Et = useMemo(() => {
    const a = A.trim().toLowerCase();
    if (a) {
      return J.filter(
        (d) =>
          d.name.toLowerCase().includes(a) ||
          d.targets.some(
            (c) => c.host.toLowerCase().includes(a) || (c.label && c.label.toLowerCase().includes(a)),
          ),
      );
    }
    return J;
  }, [J, A]);
  const onSubmit = () => {
    v("");
    if (u && L === "existing") {
      if (H.length === 0) {
        v("请至少选择 1 个路由监控方案");
        return;
      }
      if (sids.length === 0) {
        v("当前未选中任何节点");
        return;
      }
      Ve.run(
        async () => {
          const plan = {
            policyIds: H,
            sids,
            mode: "add",
          };
          const preview = await updateNodePlanBinding({
            ...plan,
            dryRun: true,
          });
          const fixed = (preview.results ?? [])
            .filter((C) => C.becomesFixed)
            .map((C) => J.find((T) => T.id === C.policyId)?.name || C.policyId);
          if (
            fixed.length > 0 &&
            !(await confirm({
              title: "方案会改成固定名单",
              message: `「${fixed.join("」「")}」现在按分组、标签或地区选节点，选中的节点不在这个范围里。加入后会改成固定名单，以后新加进分组的节点不会自动加入。`,
              confirmLabel: "仍然加入",
              tone: "primary",
            }))
          ) {
            return;
          }
          const c = await updateNodePlanBinding(plan);
          if (c.updatedPolicies === 0) {
            const C = c.results?.find((T) => !T.ok)?.reason;
            v(
              C === "POLICY_NOT_FOUND"
                ? "所选方案不存在或已被删除，刷新列表后重新选择"
                : "未更新任何方案，请检查所选节点与方案状态",
            );
            return;
          }
          invalidateResources("mtr:policies:");
          emitDataChanged("mtr_policy_upsert");
          const p = c.sync?.created ?? 0;
          const notes = planNotes(c);
          n_1(
            `已将 ${c.nodeCount} 台节点加入 ${c.updatedPolicies} 个方案（新增 ${p} 条计划）${notes ? `。${notes}` : ""}`,
            notes ? "warning" : "success",
          );
          await onSaved?.();
          onClose();
        },
        {
          action: "绑定节点到方案",
          silentError: true,
          onError: (c, p) => v(p),
        },
      );
      return;
    }
    if ($.length === 0) {
      v("请至少添加 1 个检测目标，或点击上方快捷预设一键填充");
      return;
    }
    const a = Number.parseInt(D, 10);
    if (!Number.isInteger(a) || a < 1 || a > 20) {
      v("发包次数必须在 1 到 20 之间");
      return;
    }
    if (mode_1 === "dynamic" && be.length === 0 && de.length === 0 && ye.length === 0) {
      v("动态范围请至少选择一个分组、标签或国家/地区");
      return;
    }
    if (mode_1 === "sids" && Ze.length === 0) {
      v("指定节点范围请至少选择一台服务器");
      return;
    }
    const d = $t(false);
    if (d) {
      Ve.run(
        async () => {
          const c = editingPolicy ? await updateMtrPlan(editingPolicy.id, d) : await createMtrPlan(d);
          invalidateResources("mtr:policies:");
          emitDataChanged("mtr_policy_upsert");
          const p = c.sync?.created ?? 0;
          const C = c.sync?.updated ?? 0;
          const T = c.sync?.removed ?? 0;
          const notes = planNotes(c);
          n_1(
            `${editingPolicy ? "方案已更新" : "方案已创建"}：覆盖 ${c.matchedNodeCount} 台节点（新增 ${p} · 更新 ${C} · 移除 ${T}）${notes ? `。${notes}` : ""}`,
            notes ? "warning" : "success",
          );
          await onSaved?.();
          onClose();
        },
        {
          action: editingPolicy ? "更新路由监控方案" : "创建路由监控方案",
          method: editingPolicy ? "PUT" : "POST",
          silentError: true,
          onError: (c, p) => v(p),
        },
      );
    }
  };
  const title = u
    ? `为 ${sids.length} 台节点配置路由检测`
    : editingPolicy
      ? `编辑路由监控方案 · ${editingPolicy.name}`
      : "新建路由监控方案";
  const gn = (() => {
    if (u && L === "existing") {
      if (H.length > 0) {
        return `将 ${sids.length} 台节点加入已选的 ${H.length} 个方案`;
      }
      return "勾选要加入的方案，或切换至「以此范围新建方案」";
    }
    if (rn) {
      return "正在计算覆盖节点与计划变更...";
    }
    if (!G) {
      if ($.length === 0) {
        return "添加至少 1 个目标后自动预览覆盖影响";
      }
      return "请完善适用节点范围以预览覆盖影响";
    }
    const a = [
      `覆盖 ${G.matchedNodeCount} 台节点${G.windowsNodeCount > 0 ? `（不含 Windows ${G.windowsNodeCount} 台）` : ""}`,
      `${G.totalTargets ?? $.length} 个目标`,
      `预计新增 ${G.willCreate ?? 0}`,
    ];
    if ((G.willUpdate ?? 0) > 0) {
      a.push(`更新 ${G.willUpdate}`);
    }
    if ((G.willRemove ?? 0) > 0) {
      a.push(`移除 ${G.willRemove}`);
    }
    return a.join(" · ");
  })();
  return (
    <Drawer
      open={open}
      title={title}
      size="wide"
      busy={Ve.busy}
      onClose={onClose}
      footer={
        <FormDrawerFooter
          left={<span className="mon-meta-text">{gn}</span>}
          onCancel={onClose}
          submitLabel={u && L === "existing" ? "确认加入方案" : editingPolicy ? "保存方案" : "创建并生效"}
          submittingLabel="处理中"
          busy={Ve.busy}
          onSubmit={onSubmit}
        />
      }
    >
      <div className="flex flex-col gap-4 min-w-0">
        {kt ? <Banner tone="danger">{kt}</Banner> : null}
        {u ? (
          <section className="mon-form-section">
            <div className="surface-block p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-13 font-medium">
                  已选节点（{sids.length}
                  {" 台）"}
                </span>
                <SegmentedControl
                  ariaLabel="节点配置方式"
                  value={L}
                  options={[
                    {
                      value: "existing",
                      label: se.data ? `加入已有方案 (${J.length})` : "加入已有方案",
                    },
                    {
                      value: "new",
                      label: "以此范围新建方案",
                    },
                  ]}
                  onChange={(a) => {
                    v("");
                    X(a);
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {preselectedNodes.slice(0, 6).map((a) => (
                  <Badge tone="neutral" key={a.sid}>
                    {a.name || a.sid}
                  </Badge>
                ))}
                {preselectedNodes.length > 6 ? (
                  <Badge tone="info">
                    +{preselectedNodes.length - 6}
                    {" 台"}
                  </Badge>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}
        {u && L === "existing" ? (
          <section className="mon-form-section">
            <Input
              type="search"
              value={A}
              onChange={(a) => le(a.target.value)}
              placeholder="搜索已有方案名称或目标主机"
              aria-label="搜索已有方案"
            />
            {se.loading && J.length === 0 ? (
              <CA_1 count={3} />
            ) : se.error && !se.data ? (
              <CatalogUnread what="路由监控方案" query={se} />
            ) : Et.length === 0 ? (
              <EmptyState
                title={J.length === 0 ? "尚无路由监控方案" : "没有匹配的方案"}
                reason={
                  J.length === 0
                    ? "切换到「以此范围新建方案」，一键为选中节点创建可复用方案"
                    : "更换关键词或直接新建方案"
                }
                size="compact"
                action={{
                  label: "以此范围新建方案",
                  onClick: () => X("new"),
                }}
              />
            ) : (
              <div className="flex flex-col gap-2">
                {Et.map((a) => {
                  const checked = H.includes(a.id);
                  return (
                    <label
                      className="surface-block p-3 flex items-start justify-between gap-3 cursor-pointer"
                      key={a.id}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Checkbox
                          checked={checked}
                          onChange={() => fe(H, a.id, Q)}
                          ariaLabel={`选择方案 ${a.name}`}
                        />
                        <div className="flex flex-col gap-1 min-w-0">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <strong className="text-13 font-medium">{a.name}</strong>
                            {a.enabled ? null : <Badge tone="neutral">已暂停</Badge>}
                            <Badge tone="info">
                              {INTERVAL_LABELS[a.intervalType] || a.intervalType}
                              {" · "}
                              {a.mtrCount}
                              {" 次"}
                            </Badge>
                          </div>
                          <span className="mon-meta-text truncate">
                            {a.targets
                              .slice(0, 4)
                              .map((c) => c.label || c.host)
                              .join("、")}
                            {a.targets.length > 4 ? ` 等 ${a.targets.length} 个目标` : ""}
                          </span>
                        </div>
                      </div>
                      <span className="mon-meta-text whitespace-nowrap">
                        {"已覆盖 "}
                        {a.matchedNodeCount}
                        {" 台"}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}
        {ct ? (
          <>
            <section className="mon-form-section">
              {Ct.length > 0 && !editingPolicy ? (
                <div className="flex flex-col gap-1.5">
                  <span className="mon-form-section-title">快捷预设（一键填入三网回程或常用出口）</span>
                  <div className="flex flex-wrap gap-1.5">
                    {Ct.map((a) => (
                      <Button
                        size="sm"
                        onClick={() => cn(a)}
                        data-preset-id={a.id}
                        key={a.id}
                      >{`${a.name} (${a.targets.length})`}</Button>
                    ))}
                  </div>
                </div>
              ) : null}
              <FormField
                label="方案名称"
                htmlFor="mtr-policy-name"
                hint="可留空，系统将根据首个目标和检测周期自动生成"
              >
                <Input
                  id="mtr-policy-name"
                  value={z}
                  maxLength={80}
                  placeholder="例如：北上广三网回程、CN2 核心节点日检"
                  onChange={(a) => ee(a.target.value)}
                />
              </FormField>
            </section>
            <section className="mon-form-section">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="mon-form-section-title">
                  检测目标（{$.length}
                  {` / ${MAX_TARGETS}）`}
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={x === "import"}
                    onClick={() =>
                      _((a) => {
                        if (a === "import") {
                          return "none";
                        }
                        return "import";
                      })
                    }
                  >
                    复用监控目标
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={x === "paste"}
                    onClick={() =>
                      _((a) => {
                        if (a === "paste") {
                          return "none";
                        }
                        return "paste";
                      })
                    }
                  >
                    批量粘贴
                  </Button>
                </div>
              </div>
              <div className="flex items-center flex-wrap gap-2">
                <div className="flex-1 min-w-0">
                  <PresetTargetPicker
                    id="mtr-policy-target-input"
                    value={te}
                    items={items}
                    multiSelect
                    selectedHosts={selectedHosts}
                    placeholder="搜索省份 / 运营商多选，或输入域名 / IP 后添加"
                    onChange={P}
                    onToggleSelect={onToggleSelect}
                    onSelectFiltered={onSelectFiltered}
                    onSubmitCustom={(a) => At(a)}
                  />
                </div>
                <Select
                  size="sm"
                  ariaLabel="新增目标地址类型"
                  value={j}
                  options={FAMILY_OPTIONS}
                  onChange={(a) => Oe(a)}
                />
                <Button size="sm" variant="primary" icon="add" onClick={() => At()}>
                  添加
                </Button>
              </div>
              {x === "import" ? (
                <div className="surface-block p-3 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-13 font-medium">从现有网络质量目标导入（自动过滤 HTTP 目标）</span>
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={re.length === 0}
                        onClick={dn}
                      >{`导入已选 (${re.length})`}</Button>
                      <Button size="sm" variant="ghost" onClick={() => _("none")}>
                        收起
                      </Button>
                    </div>
                  </div>
                  <Input
                    type="search"
                    value={ae}
                    onChange={(a) => ve(a.target.value)}
                    placeholder="筛选监控目标名称或主机"
                    aria-label="筛选监控目标"
                  />
                  {ot.loading && !ot_data ? (
                    <CA_1 count={2} />
                  ) : ot_data?.targetsUnread ? (
                    <CatalogUnread what="监控目标" query={ot} />
                  ) : Mt.length === 0 ? (
                    <span className="mon-meta-text">暂无可复用的 TCPing / Ping 监控目标</span>
                  ) : (
                    <div className="flex flex-col gap-1 max-h-44 overflow-y-auto">
                      {Mt.map((a) => (
                        <label
                          className="flex items-center justify-between gap-2 px-2 py-1.5 cursor-pointer"
                          key={a.id}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Checkbox checked={re.includes(a.id)} onChange={() => fe(re, a.id, nt)} />
                            <span className="text-13 truncate">{a.name}</span>
                            <code className="admin-code">{a.host}</code>
                          </div>
                          <Badge tone="neutral">{a.protocol}</Badge>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
              {x === "paste" ? (
                <div className="surface-block p-3 flex flex-col gap-2.5">
                  <span className="text-13 font-medium">
                    每行一个目标（支持「主机」或「备注 主机」，也支持逗号分隔）
                  </span>
                  <Textarea
                    rows={4}
                    mono
                    value={yt}
                    onChange={(a) => at(a.target.value)}
                    placeholder={`北京电信 bj-ct-v4.ip.zstaticcdn.com
1.1.1.1
8.8.8.8`}
                    aria-label="批量粘贴路由目标"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => _("none")}>
                      取消
                    </Button>
                    <Button size="sm" variant="primary" onClick={un}>
                      解析并加入列表
                    </Button>
                  </div>
                </div>
              ) : null}
              {$.length === 0 ? (
                <div className="surface-block p-3 mon-meta-text">
                  尚未添加目标。可点击上方快捷预设，或输入域名 / IP 后点击「添加」。
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
                  {$.map((a, d) => (
                    <div
                      className="surface-block px-3 py-2 flex items-center justify-between gap-2"
                      key={`${a.host}|${a.addressFamily}|${d}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-13 font-medium truncate">{a.label || a.host}</span>
                        {a.label && a.label !== a.host ? (
                          <code className="admin-code truncate">{a.host}</code>
                        ) : null}
                      </div>
                      <div className="inline-flex items-center gap-1.5 shrink-0">
                        <Select
                          size="sm"
                          ariaLabel={`${a.host} 地址类型`}
                          value={a.addressFamily}
                          options={FAMILY_OPTIONS}
                          onChange={(c) => {
                            const addressFamily = c;
                            M((C) =>
                              dedupeTargets(
                                C.map((T, Ne) => {
                                  if (Ne === d) {
                                    return {
                                      ...T,
                                      addressFamily,
                                    };
                                  }
                                  return T;
                                }),
                              ),
                            );
                          }}
                        />
                        <IconButton
                          icon="delete"
                          iconSize="xs"
                          tone="danger"
                          label={`移除目标 ${a.host}`}
                          onClick={() => M((c) => c.filter((p, C) => C !== d))}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="mon-form-section">
              <span className="mon-form-section-title">检测参数与通知</span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                <FormField label="检测周期">
                  <SegmentedControl
                    ariaLabel="方案检测周期"
                    value={Ae}
                    options={SCHEDULE_INTERVALS}
                    onChange={(a) => V(a)}
                  />
                </FormField>
                <FormField label="每次发包数 (1–20)" htmlFor="mtr-policy-count">
                  <NumberInput
                    id="mtr-policy-count"
                    min={1}
                    max={20}
                    value={D}
                    onChange={(a) => Z(a.target.value)}
                  />
                </FormField>
              </div>
              <div className="flex items-center flex-wrap gap-6">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <Switch checked={Te} onChange={ne} label="启用方案" />
                  <span className="text-13">启用此方案</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <Switch checked={Me} onChange={m} label="路由变化时发送告警" />
                  <span className="text-13">路由变化时发送告警</span>
                  <span className="mon-meta-text">（在通知规则中统一管理送达渠道）</span>
                </label>
                <RuleOwner owner={G?.alertOwner} on={Me} />
              </div>
            </section>
            {u ? null : (
              <section className="mon-form-section">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="mon-form-section-title">适用节点范围</span>
                  <SegmentedControl
                    ariaLabel="适用节点范围模式"
                    value={ce}
                    options={NODE_SCOPE_OPTIONS}
                    onChange={(a) => He(a)}
                  />
                </div>
                {nodesUnread && ce !== "sids" ? <CatalogUnread what="节点、分组和标签" query={ot} /> : null}
                {ce === "all" ? (
                  <div className="surface-block p-3 flex flex-col gap-2">
                    <span className="text-13">{`自动覆盖当前及未来新增的所有节点${ot_data && !nodesUnread ? `（共 ${ot_data.nodes.length - windowsCount} 台${windowsCount > 0 ? `，不含 Windows ${windowsCount} 台：Windows 探针暂不支持路由检测` : ""}）` : ""}。`}</span>
                    <div>
                      <Button size="sm" variant="ghost" onClick={() => Le((a) => !a)}>
                        {Ge ? "收起排除列表" : `排除特定节点${q.length ? ` (已排除 ${q.length})` : ""}`}
                      </Button>
                    </div>
                  </div>
                ) : null}
                {ce === "dynamic" ? (
                  <div className="surface-block p-3 flex flex-col gap-3">
                    <span className="mon-meta-text">
                      已选维度之间取交集；节点加入对应分组或打上标签后自动纳管，无需重复维护。
                    </span>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-12 font-medium">按分组（可多选）</span>
                      <div className="flex flex-wrap gap-1.5">
                        {(ot_data?.groups ?? []).map((a) => (
                          <Button
                            size="sm"
                            aria-pressed={be.includes(a.id)}
                            onClick={() => fe(be, a.id, je)}
                            key={a.id}
                          >
                            {a.name}
                          </Button>
                        ))}
                        {ot_data?.groups.length === 0 && !nodesUnread ? (
                          <span className="mon-meta-text">暂无分组</span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-12 font-medium">按标签（可多选）</span>
                        {de.length > 1 ? (
                          <SegmentedControl
                            ariaLabel="标签匹配方式"
                            value={rt}
                            options={TAG_MATCH_OPTIONS}
                            onChange={(a) => Ue(a)}
                          />
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(ot_data?.tags ?? []).map((a) => (
                          <Button
                            size="sm"
                            aria-pressed={de.includes(a)}
                            onClick={() => fe(de, a, Be)}
                            key={a}
                          >
                            {a}
                          </Button>
                        ))}
                        {ot_data?.tags.length === 0 && !nodesUnread ? (
                          <span className="mon-meta-text">尚未给节点设置标签</span>
                        ) : null}
                      </div>
                    </div>
                    {(ot_data?.countries.length ?? 0) > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-12 font-medium">按国家 / 地区（可多选）</span>
                        <div className="flex flex-wrap gap-1.5">
                          {(ot_data?.countries ?? []).map((a) => (
                            <Button
                              size="sm"
                              aria-pressed={ye.includes(a.code)}
                              onClick={() => fe(ye, a.code, qe)}
                              key={a.code}
                            >{`${a.name} (${a.count})`}</Button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    <div>
                      <Button size="sm" variant="ghost" onClick={() => Le((a) => !a)}>
                        {Ge ? "收起排除列表" : `排除特定节点${q.length ? ` (已排除 ${q.length})` : ""}`}
                      </Button>
                    </div>
                  </div>
                ) : null}
                {ce !== "sids" && Ge ? (
                  <div className="surface-block p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-12 font-medium">
                        {"排除节点（已排除 "}
                        {q.length}
                        {" 台）"}
                      </span>
                      {q.length > 0 ? (
                        <Button size="sm" variant="ghost" onClick={() => Ie([])}>
                          清空排除
                        </Button>
                      ) : null}
                    </div>
                    <Input
                      type="search"
                      value={Pe}
                      onChange={(a) => st(a.target.value)}
                      placeholder="搜索要排除的节点"
                      aria-label="搜索要排除的节点"
                    />
                    <div className="flex flex-col gap-1 max-h-40 overflow-y-auto">
                      {Tt.map((a) => (
                        <label
                          data-picker-sid={a.sid}
                          className="flex items-center justify-between gap-2 px-2 py-1 cursor-pointer"
                          key={a.sid}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Checkbox checked={q.includes(a.sid)} onChange={() => fe(q, a.sid, Ie)} />
                            <span className="text-13 truncate">{a.name}</span>
                          </div>
                          <span className="mon-meta-text truncate">
                            {a.groupNames.join("、") || "默认分组"}
                          </span>
                        </label>
                      ))}
                    </div>
                    {O.length > me ? (
                      <div className="flex items-center justify-between gap-2 pt-1 text-12 text-muted">
                        <span>{`${he + 1}–${Math.min(O.length, he + me)} / ${O.length}`}</span>
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={ge <= 1}
                            onClick={() => we((a) => Math.max(1, a - 1))}
                          >
                            上一页
                          </Button>
                          <span>{`第 ${ge} / ${pe} 页`}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={ge >= pe}
                            onClick={() => we((a) => Math.min(pe, a + 1))}
                          >
                            下一页
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {ce === "sids" ? (
                  <div className="surface-block p-3 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-12 font-medium">
                        {"已选 "}
                        {Ee.length}
                        {" 台节点"}
                      </span>
                      <div className="inline-flex items-center flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            ue((a) => Array.from(new Set([...a, ...pickable.map((d) => d.sid)])))
                          }
                        >
                          全选当前筛选 ({pickable.length})
                        </Button>
                        {Ee.length > 0 ? (
                          <Button size="sm" variant="ghost" onClick={() => ue([])}>
                            清空
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" aria-pressed={St} onClick={() => Ke((a) => !a)}>
                          批量粘贴节点
                        </Button>
                      </div>
                    </div>
                    {St ? (
                      <div className="flex flex-col gap-2">
                        <Textarea
                          rows={3}
                          value={xt}
                          onChange={(a) => it(a.target.value)}
                          placeholder="每行粘贴一个节点名称或 SID（支持逗号分隔）"
                          aria-label="批量粘贴节点名称或 SID"
                        />
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="ghost" onClick={() => Ke(false)}>
                            取消
                          </Button>
                          <Button size="sm" variant="primary" onClick={mn}>
                            匹配并勾选
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    <div className="flex items-center flex-wrap gap-2">
                      <div className="flex-1 min-w-0">
                        <Input
                          type="search"
                          value={Pe}
                          onChange={(a) => st(a.target.value)}
                          placeholder="搜索节点名称、分组或标签"
                          aria-label="筛选节点列表"
                        />
                      </div>
                      <Select
                        size="sm"
                        ariaLabel="按分组筛选节点"
                        value={De}
                        options={[
                          {
                            value: "",
                            label: "全部分组",
                          },
                          ...(ot_data?.groups ?? []).map((a) => ({
                            value: a.id,
                            label: a.name,
                          })),
                        ]}
                        onChange={wt}
                      />
                      {(ot_data?.tags.length ?? 0) > 0 ? (
                        <Select
                          size="sm"
                          ariaLabel="按标签筛选节点"
                          value={Re}
                          options={[
                            {
                              value: "",
                              label: "全部标签",
                            },
                            ...(ot_data?.tags ?? []).map((a) => ({
                              value: a,
                              label: a,
                            })),
                          ]}
                          onChange={Nt}
                        />
                      ) : null}
                    </div>
                    {ot.loading && !ot_data ? (
                      <CA_1 count={3} />
                    ) : nodesUnread ? (
                      <CatalogUnread what="节点列表" query={ot} />
                    ) : O.length === 0 ? (
                      <span className="mon-meta-text">没有匹配的节点</span>
                    ) : (
                      <>
                        <div className="flex flex-col gap-1 max-h-56 overflow-y-auto">
                          {Tt.map((a) => (
                            <label
                              data-picker-sid={a.sid}
                              className="flex items-center justify-between gap-2 px-2 py-1.5 cursor-pointer"
                              key={a.sid}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Checkbox
                                  checked={Ee.includes(a.sid)}
                                  disabled={a.windows && !Ee.includes(a.sid)}
                                  onChange={() => fe(Ee, a.sid, ue)}
                                />
                                <span className="text-13 truncate">{a.name}</span>
                                {a.windows ? <Badge tone="neutral">Windows 不支持</Badge> : null}
                                {a.tags.slice(0, 2).map((d) => (
                                  <Badge tone="neutral" key={d}>
                                    {d}
                                  </Badge>
                                ))}
                              </div>
                              <span className="mon-meta-text whitespace-nowrap">
                                {a.groupNames.join("、") || "默认分组"}
                              </span>
                            </label>
                          ))}
                        </div>
                        {O.length > me ? (
                          <div className="flex items-center justify-between gap-2 pt-1 text-12 text-muted">
                            <span>{`${he + 1}–${Math.min(O.length, he + me)} / ${O.length}`}</span>
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={ge <= 1}
                                onClick={() => we((a) => Math.max(1, a - 1))}
                              >
                                上一页
                              </Button>
                              <span>{`第 ${ge} / ${pe} 页`}</span>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={ge >= pe}
                                onClick={() => we((a) => Math.min(pe, a + 1))}
                              >
                                下一页
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </section>
            )}
            {G?.capacityWarning ? (
              <Banner tone="warning">
                <span className="text-12">{G.capacityWarning.message}</span>
              </Banner>
            ) : null}
          </>
        ) : null}
      </div>
      {dialog}
    </Drawer>
  );
}
export { RoutePlanAssignDrawer };
const RoutePlanAssignDrawerModule = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      RoutePlanAssignDrawer: RoutePlanAssignDrawer,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export { RoutePlanAssignDrawerModule };
export {
  familyMismatchMessage,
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
  presetLabel,
  COUNTRY_OPTIONS,
  swapHostFamily,
  runTargetTest,
  saveStreamingPlan,
  batchResultMessage,
  PresetTargetPicker,
  batchSubmitStreamingChecks,
  StreamingBatchPartialError,
  updateMonitorTarget,
  batchDeleteTargets,
  batchCreateTargets,
  createMonitorTarget,
  validateDualHost,
  formatRatioPercent,
  setStreamingAutoCheck,
  runMtrCheck,
  formatDurationSec,
  formatTimestamp,
  getStatusPageSettings,
  getProbeSchedule,
  getSystemHealth,
  getConcurrencySettings,
  getIspDisplayTargets,
  getCurveSettings,
  normalizeMtrOptions,
  deleteMonitorGroup,
  saveIspDisplayTargets,
  clearIspLocks,
  saveCurveSettings,
  createMonitorGroup,
  saveProbeSchedule,
  saveConcurrencySettings,
  getNodeIspConfig,
  saveStatusPageSettings,
  saveNodeIspConfig,
  updateMonitorGroup,
  groupDualTargets,
  testTypeOf,
  parseJsonObject,
  cronLabel,
  groupScopeLabel,
};
