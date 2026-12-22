import { fetchJSON as a, HttpError as H, apiFetch as r_1, describeRequestError as d_1 } from "../app/http";
import {
  apiGet,
  apiPost,
  unwrapApi,
  isApiSuccess,
  apiPut,
  apiRequest,
  apiDelete,
  useDraft,
  useAsyncAction,
  QueryView,
  Badge,
  Banner,
  Switch,
  FormField,
  Input,
  Button,
  IconButton,
  NumberInput,
  KeyValueGrid,
  Drawer,
  FormFields,
  EmptyState,
  FormDrawerFooter,
  runWithToast,
  readErrorMessage,
  SettingsSection,
  SettingsGrid,
  Select,
  ChoiceGroup,
  Checkbox,
  CopyButton,
  SettingsCell,
  SegmentedControl,
  isReauthError,
  ReauthRequiredError,
  reauthMethodsOf,
  Textarea,
  usePageResource,
  useQuery,
  useConfirm,
  SettingsLayout,
  getReauthMethods,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { useRef, useCallback, useEffect, useMemo, useState } from "react";
import { Icon as I_2 } from "../app/Icon";
import { useEmerge, navigate, addLeaveGuard, isSpaHref, runTabTransition } from "./admin-router";
import { toast as n_2, Dialog as D_2 } from "../app/ui-core";
import { StateLines as CA_3, StateView as S_2 } from "../app/State";
import { clearOnboardingDismiss } from "./admin";
import { useReauthDialog } from "./AdminReauthDialog";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const fetchOverview = (t) =>
  apiGet("/api/admin/settings/overview", {
    signal: t,
    fallbackError: "设置中心概览读取失败",
  });
const saveSetting = (t) =>
  apiPost("/admin/setting", t, {
    fallbackError: "保存设置失败",
  }).then(() => {});
const fetchPerformanceMode = (t) =>
  apiGet("/api/settings/performance-mode", {
    signal: t,
    fallbackError: "性能档位读取失败",
  });
const setPerformanceMode = (mode) =>
  apiPut(
    "/api/settings/performance-mode",
    {
      mode,
    },
    {
      fallbackError: "切换性能档位失败",
    },
  );
const fetchAgentReleases = (t) =>
  apiGet("/admin/settings/agent-releases", {
    signal: t,
    fallbackError: "Agent 版本列表读取失败",
  });
const fetchIpLocation = (t) =>
  apiGet("/admin/advanced-settings/ip-location", {
    signal: t,
    fallbackError: "IP 归属配置读取失败",
  });
const saveIpLocation = (t) =>
  apiPost("/admin/advanced-settings/ip-location", t, {
    fallbackError: "保存 IP 归属配置失败",
  }).then(() => {});
const fetchPanelUpdate = (t) =>
  apiGet("/api/admin/panel-update", {
    signal: t,
    fallbackError: "面板更新状态读取失败",
  });
const checkPanelUpdate = (t) =>
  a("/api/version/check-update", {
    method: "GET",
    cache: "no-store",
    signal: t,
  });
const triggerPanelUpdate = (t) => {
  const n = t?.targetChannel
    ? {
        targetChannel: t.targetChannel,
        ...(t.targetChannel === "alpha"
          ? {
              ackAlphaRisk: !!t.ackAlphaRisk,
            }
          : {}),
      }
    : {};
  return apiPost("/api/admin/panel-update", n, {
    fallbackError: t?.targetChannel ? "切换未开始" : "更新未开始",
  });
};
async function checkHealth() {
  try {
    const t = await r_1("/health", {
      method: "GET",
      cache: "no-store",
      recoverAuth: false,
    });
    const n = await t.json().catch(() => null);
    if (t.status === 503 && (n?.status === "upgrade-blocked" || n?.status === "downgrade-blocked")) {
      return {
        ok: false,
        upgradeBlocked: true,
      };
    }
    return {
      ok: !!(t.ok && n?.status === "ok"),
      upgradeBlocked: false,
    };
  } catch {
    return {
      ok: false,
      upgradeBlocked: false,
    };
  }
}
const fetchOnboarding = (t) =>
  apiGet("/api/admin/v1/onboarding", {
    signal: t,
    fallbackError: "新手引导状态读取失败",
  });
const postOnboarding = () =>
  apiPost(
    "/api/admin/v1/onboarding",
    {
      action: "restart",
    },
    {
      fallbackError: "重新开启新手引导失败",
    },
  ).then(() => {});
async function fetchDbCapabilities(t) {
  return (
    (
      await apiGet("/api/system/capabilities", {
        signal: t,
        fallbackError: "数据库能力读取失败",
      })
    )?.database || {
      type: "sqlite",
    }
  );
}
const fetchPostgresStatus = (t) =>
  apiGet("/admin/postgresql-status", {
    signal: t,
    fallbackError: "数据库状态读取失败",
  });
async function savePostgresConfig(t) {
  const n = await apiPost("/admin/postgresql-config", t, {
    fallbackError: t.testOnly ? "连接测试失败" : "保存连接信息失败",
  });
  return {
    message:
      (typeof n?.message === "string" && n.message) ||
      (t.testOnly ? "连接测试通过，连接信息未保存" : "已保存连接信息"),
    needRestart: !!n?.needRestart,
    currentMode: n?.currentMode,
  };
}
async function switchDatabase(targetMode) {
  const n = await apiPost(
    "/admin/database-switch",
    {
      targetMode,
    },
    {
      fallbackError: "启动数据库切换失败",
    },
  );
  return {
    message: (typeof n?.message === "string" && n.message) || "数据库切换已开始",
  };
}
const fetchMigrationProgress = () =>
  apiGet("/admin/migration-progress", {
    fallbackError: "迁移进度查询失败",
  });
const fetchStorageStatus = (t = false, n) =>
  apiGet(t ? "/api/storage/status?statsOnly=1" : "/api/storage/status", {
    signal: n,
    fallbackError: "存储状态读取失败",
  });
const fetchStorageThresholds = (t) =>
  apiGet("/api/storage/thresholds", {
    signal: t,
    fallbackError: "容量告警阈值读取失败",
  });
async function fetchStorageHistory(t) {
  const n = await apiGet("/api/storage/history?limit=10", {
    signal: t,
    fallbackError: "维护历史读取失败",
  });
  if (Array.isArray(n?.entries)) {
    return n.entries;
  }
  return [];
}
const saveRetention = (domains) =>
  apiPut(
    "/api/storage/retention",
    {
      domains,
    },
    {
      fallbackError: "保存保留策略失败",
    },
  );
const runCleanup = (dryRun) =>
  apiPost(
    "/api/storage/cleanup",
    {
      dryRun,
    },
    {
      fallbackError: dryRun ? "启动清理预估失败" : "启动按策略清理失败",
    },
  );
const optimizeDatabase = () =>
  apiPost("/api/storage/optimize", undefined, {
    fallbackError: "启动数据库压缩失败",
  });
const checkpointDatabase = () =>
  apiPost("/api/storage/checkpoint", undefined, {
    fallbackError: "回收临时文件空间失败",
  }).then(() => {});
const startTcpingFill = () =>
  apiPost("/api/storage/tcping-fill", undefined, {
    fallbackError: "启动补齐任务失败",
  });
const fetchStorageJob = (t) =>
  apiGet(`/api/storage/jobs/${encodeURIComponent(t)}`, {
    fallbackError: "任务状态查询失败",
  });
async function cleanupExpired() {
  const t = await apiRequest("/api/admin/cleanup-expired", {
    method: "POST",
    raw: true,
    fallbackError: "清理过期记录失败",
  });
  unwrapApi(t, "POST", "清理过期记录失败");
  return {
    message: typeof t.message === "string" && t.message ? t.message : "已完成过期记录清理",
    deletedCount: Number(t.deletedCount || 0),
  };
}
async function fetchConfigHealth() {
  const t = await apiGet("/api/admin/config/health", {
    raw: true,
    fallbackError: "配置健康检查失败",
  });
  unwrapApi(t, "GET", "配置健康检查失败");
  return t.health || t.data || {};
}
async function fetchBackups(t) {
  const n = await apiGet("/api/admin/database-backups", {
    signal: t,
    fallbackError: "备份列表读取失败",
  });
  return {
    backups: Array.isArray(n?.backups) ? n.backups : [],
    webdav: n?.webdav || {
      enabled: false,
      error: null,
    },
  };
}
async function fetchBackupProtection(t) {
  const n = await apiGet("/api/admin/database-backups/protection", {
    signal: t,
    fallbackError: "保护副本读取失败",
  });
  return {
    backups: Array.isArray(n?.backups) ? n.backups : [],
    limit: n?.limit,
    spaceShort: n?.spaceShort,
    notice: n?.notice || null,
  };
}
async function fetchBackupTask(t) {
  const n = await apiGet("/api/admin/scheduled-tasks", {
    signal: t,
    fallbackError: "定时备份任务读取失败",
  });
  return {
    task:
      (Array.isArray(n) ? n : n && typeof n === "object" && Array.isArray(n.tasks) ? n.tasks : []).find(
        (s) => s && s.type === "database_backup",
      ) || null,
  };
}
async function createBackup() {
  const t = await apiPost("/api/admin/database-backups", undefined, {
    raw: true,
    fallbackError: "创建备份失败",
  });
  return {
    ...(unwrapApi(t, "POST", "创建备份失败") || {}),
    message: typeof t.message === "string" ? t.message : undefined,
  };
}
const fetchBackupJob = (t) =>
  apiGet(`/api/admin/database-backups/jobs/${encodeURIComponent(t)}`, {
    fallbackError: "备份任务查询失败",
  });
async function syncBackupWebdav(t) {
  return (
    (await apiPost(`/api/admin/database-backups/${encodeURIComponent(t)}/sync-webdav`, undefined, {
      fallbackError: "同步到 WebDAV 失败",
    })) || {}
  );
}
const deleteBackup = (t) =>
  apiDelete(`/api/admin/database-backups/${encodeURIComponent(t)}`, {
    fallbackError: "删除备份失败",
  }).then(() => {});
async function pruneBackups(keep) {
  const n = await apiPost(
    "/api/admin/database-backups/actions/prune",
    {
      keep,
    },
    {
      fallbackError: "清理旧备份失败",
    },
  );
  return {
    deleted: Array.isArray(n?.deleted) ? n.deleted : [],
    freedBytes: Number(n?.freedBytes || 0),
    failed: Array.isArray(n?.failed) ? n.failed : [],
  };
}
const fetchExportPreflight = (t = []) => {
  const n = t.length ? `?oldHostnames=${encodeURIComponent(t.join(","))}` : "";
  return apiGet(`/api/admin/db/export-preflight${n}`, {
    fallbackError: "数据库导出前预检失败",
  });
};
function responseError(t) {
  if (!t || typeof t !== "object") {
    return "";
  }
  const n = t;
  const n_data = n.data;
  if (n_data && typeof n_data === "object") {
    const s = n_data;
    if (typeof s.message === "string" && s.message.trim()) {
      return s.message.trim();
    }
    if (typeof s.error === "string" && s.error.trim()) {
      return s.error.trim();
    }
  }
  if (typeof n.message === "string" && n.message.trim()) {
    return n.message.trim();
  }
  if (typeof n.msg === "string" && n.msg.trim()) {
    return n.msg.trim();
  }
  if (typeof n.error === "string" && n.error.trim()) {
    return n.error.trim();
  }
  if (typeof n_data === "string" && n_data.trim()) {
    return n_data.trim();
  }
  return "";
}
async function handleExportPreflight(action, oldHostnames = []) {
  try {
    const a = await apiPost(
      "/api/admin/db/export-preflight/handle",
      {
        action,
        oldHostnames,
      },
      {
        raw: true,
        fallbackError: "处理导出预检项失败",
      },
    );
    if (isApiSuccess(a)) {
      const s = a && typeof a === "object" && "data" in a ? a.data : undefined;
      if (s && typeof s === "object") {
        return s;
      }
      return {};
    }
    throw new H(responseError(a) || "处理导出预检项失败", 200, a, "POST");
  } catch (error) {
    if (error instanceof H) {
      const s = responseError(error.payload);
      if (s && s !== error.message) {
        throw new H(s, error.status, error.payload, "POST");
      }
    }
    throw error;
  }
}
const fetchUploadStatus = (t, signal) =>
  a(`/admin/db/restore/upload/status?uploadId=${encodeURIComponent(t)}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });
async function initRestoreUpload(filename, size, signal) {
  const s = await a("/admin/db/restore/upload/init", {
    method: "POST",
    body: JSON.stringify({
      filename,
      size,
    }),
    signal,
  });
  if (!s?.success || !s.uploadId) {
    throw new H(s?.error || "初始化上传失败", 200, s, "POST");
  }
  return {
    uploadId: s.uploadId,
    chunkSize: Number(s.chunkSize || 8 * 1024 * 1024),
  };
}
async function uploadRestoreChunk(t, n, body, signal) {
  const r = await r_1(`/admin/db/restore/upload/chunk?uploadId=${encodeURIComponent(t)}&index=${n}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
    },
    body,
    signal,
  });
  const l = await r.json().catch(() => null);
  if (!r.ok || !l?.success) {
    throw new H(l?.error || `分片上传失败：HTTP ${r.status}`, r.status, l, "POST");
  }
}
const abortRestoreUpload = (uploadId) =>
  r_1("/admin/db/restore/upload/abort", {
    method: "POST",
    body: JSON.stringify({
      uploadId,
    }),
  })
    .catch(() => null)
    .then(() => {});
async function restoreFromBackup(t) {
  const n = await a("/admin/db/restore/from-backup", {
    method: "POST",
    body: JSON.stringify(t),
  });
  if (!n?.success || !n.jobId) {
    throw new H(n?.error || "准备恢复失败", 200, n, "POST");
  }
  return {
    jobId: n.jobId,
  };
}
const fetchRestoreJob = (jobId) =>
  a(`/admin/db/restore/from-backup/${encodeURIComponent(jobId)}`, {
    method: "GET",
    cache: "no-store",
  });
const cancelRestoreJob = (t) =>
  r_1(`/admin/db/restore/from-backup/${encodeURIComponent(t)}`, {
    method: "DELETE",
  })
    .catch(() => null)
    .then(() => {});
function confirmRestore(probeCode, n) {
  const formData = new FormData();
  formData.append("probeCode", probeCode);
  formData.append("confirm", "继续");
  formData.append("restoreId", n);
  return a("/admin/db/restore", {
    method: "POST",
    body: formData,
  });
}
async function fetchRestoreTask(t) {
  try {
    const n = await a(`/admin/db/restore/task/${encodeURIComponent(t)}`, {
      method: "GET",
      cache: "no-store",
      recoverAuth: false,
    });
    if (n?.success) {
      return n;
    }
    return null;
  } catch {
    return null;
  }
}
async function fetchRestoreStatus(t) {
  try {
    return await a(`/api/db/restore-status?restoreId=${encodeURIComponent(t)}`, {
      method: "GET",
      cache: "no-store",
      recoverAuth: false,
    });
  } catch {
    return null;
  }
}
const AGENT_LATEST_URL = "https://github.com/Aoliao-aoliao/nodelux/releases/download/agent-latest";
const DEFAULT_WEBDAV_ROOT = "/nodelux/database-backups";
const DEFAULT_KEEP_BACKUPS = 3;
const DOWNLOAD_MODE_LABELS = {
  smart: "智能",
  github: "只用 GitHub",
  panel: "只用面板",
};
const BUILTIN_PROXIES = ["https://gh-proxy.com/", "https://ghfast.top/"];
const LEGACY_PROXY_HOSTS = new Set(["hub.gitmirror.com"]);
const PROXIED_RELEASE_RE =
  /^https:\/\/([^/]+)\/(https:\/\/github\.com\/Aoliao-aoliao\/nodelux\/releases\/download\/[^/]+)$/i;
const SETTINGS_PATHS = new Set(["/admin/settings", "/admin/setting", "/admin/advanced-settings"]);
const SETTINGS_HASHES = new Set([
  "tab-database",
  "tab-storage",
  "tab-maintenance",
  "advanced",
  "database",
  "storage",
  "maintenance",
]);
const TAB_IDS = new Set(["database", "advanced", "storage", "maintenance"]);
const ANCHOR_HASHES = new Set(["basic", "directory", "tab-database", "tab-storage", "tab-maintenance"]);
function normalizePath(t) {
  const n = String(t || "")
    .split("#")[0]
    .split("?")[0];
  if (n.length > 1) {
    return n.replace(/\/+$/, "");
  }
  return n;
}
function isSettingsPath(t) {
  return SETTINGS_PATHS.has(normalizePath(t));
}
function parseSettingsHash(t, n) {
  const a = String(t || "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase();
  if (a && SETTINGS_HASHES.has(a)) {
    return "tab-database";
  }
  if (
    a === "basic" ||
    a === "directory" ||
    a === "tab-basic" ||
    a === "tab-system" ||
    a === "tab-connections"
  ) {
    return "basic";
  }
  const s = String(n || "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase();
  if (s && SETTINGS_HASHES.has(s)) {
    return "tab-database";
  }
  return "basic";
}
function hashForTab(t) {
  if (t === "tab-database") {
    return "#tab-database";
  }
  return "#basic";
}
function maintenanceTab(t) {
  const n = String(t || "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase();
  if (n === "tab-maintenance" || n === "maintenance") {
    return "maintenance";
  }
  return null;
}
function resolveSettingsRoute(pathname, n = "", a = "", s) {
  const r = normalizePath(pathname);
  if (!SETTINGS_PATHS.has(r)) {
    return null;
  }
  const l = String(a || "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase();
  if (r === "/admin/advanced-settings" || r === "/admin/setting") {
    const c = parseSettingsHash(a, s || (r === "/admin/advanced-settings" ? "tab-database" : undefined));
    const m = l && !TAB_IDS.has(l) && ANCHOR_HASHES.has(l) ? `#${l}` : hashForTab(c);
    return {
      url: `/admin/settings${n}${m}`,
      hash: m,
      tab: c,
    };
  }
  if (l && TAB_IDS.has(l)) {
    return {
      url: `/admin/settings${n}#tab-database`,
      hash: "#tab-database",
      tab: "tab-database",
    };
  }
  return null;
}
function tabFromHash(hash, n = "", pathname) {
  if (pathname !== undefined && !isSettingsPath(pathname)) {
    return null;
  }
  const s = String(hash || "")
    .trim()
    .replace(/^#/, "")
    .toLowerCase();
  const r = String(n || "").trim();
  const l = new URLSearchParams(r.startsWith("?") ? r.slice(1) : r);
  if (s === "mcp" || s === "change-password") {
    const m = l.toString();
    if (m) {
      return `/admin/security-settings?${m}#${s}`;
    }
    return `/admin/security-settings#${s}`;
  }
  return null;
}
function formatIntervalSec(t) {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) {
    return "";
  }
  return `${(n / 1000).toFixed(1).replace(/\.0$/, "")} 秒`;
}
function isFatalStatus(t) {
  const n = Number(t?.status);
  return n === 401 || n === 403 || n === 404;
}
const FIELD_LABELS = {
  url: "站点网址",
  debug: "调试选项",
};
const BASIC_FIELDS = ["url", "debug"];
function onboardingToggleState(onboarding) {
  const n = onboarding?.reason || null;
  if (n === "demo") {
    return {
      text: "演示环境默认不显示",
      disabled: true,
    };
  }
  if (n === "dismissed") {
    return {
      text: "已关闭，重新开启后将在控制台显示",
      disabled: false,
    };
  }
  if (n === "completed") {
    return {
      text: "已完成基础配置，重新开启后将在控制台显示",
      disabled: false,
    };
  }
  if (n === "existingInstance") {
    return {
      text: "当前实例未自动开启，可手动在控制台显示",
      disabled: false,
    };
  }
  if (n === "paused") {
    return {
      text: "已暂停提醒，重新开启后将在控制台显示",
      disabled: false,
    };
  }
  if (onboarding?.phase === "mainline") {
    return {
      text: "进行中：等待接入第一台服务器",
      disabled: false,
    };
  }
  if (onboarding?.phase === "celebrate") {
    return {
      text: "进行中：第一台服务器已上线",
      disabled: false,
    };
  }
  if (onboarding?.phase === "checklist") {
    const a = Number(onboarding.pendingCount) || 0;
    return {
      text: a > 0 ? `进行中：还有 ${a} 项可选配置` : "已完成基础配置",
      disabled: false,
    };
  }
  return {
    text: "在控制台重新显示引导",
    disabled: false,
  };
}
function basicSaveState(t, n = null) {
  const a = BASIC_FIELDS.map((l) => t[l]);
  if (a.includes("saving")) {
    return {
      state: "saving",
      text: "保存中…",
      canRetry: false,
    };
  }
  const s = BASIC_FIELDS.filter((l) => t[l] === "invalid");
  const r = BASIC_FIELDS.filter((l) => t[l] === "failed");
  if (s.length > 0 || r.length > 0) {
    const l = n && t[n] === "saved" ? `${FIELD_LABELS[n]}已保存，` : "";
    if (r.length > 0 && s.length > 0) {
      const c = r.map((m) => FIELD_LABELS[m]).join("、");
      return {
        state: "failed",
        text: `${l}${c}保存失败，另有未通过校验字段`,
        canRetry: true,
      };
    }
    if (r.length > 0) {
      const c = r.map((m) => FIELD_LABELS[m]).join("、");
      return {
        state: "failed",
        text: `${l}${c}保存失败`,
        canRetry: true,
      };
    }
    const d = s.length === 1 ? `${FIELD_LABELS[s[0]]}未通过校验` : `${s.length} 项字段未通过校验`;
    return {
      state: "failed",
      text: `${l}${d}`,
      canRetry: false,
    };
  }
  if (a.includes("dirty")) {
    return {
      state: "dirty",
      text: "按回车或离开输入框保存",
      canRetry: false,
    };
  }
  if (a.includes("saved")) {
    return {
      state: "saved",
      text: "已保存",
      canRetry: false,
    };
  }
  return {
    state: "saved",
    text: "修改自动保存",
    canRetry: false,
  };
}
function isHttpUrl(t) {
  try {
    const n = new URL(t);
    return (n.protocol === "http:" || n.protocol === "https:") && !!n.hostname;
  } catch {
    return false;
  }
}
function formatSize(t) {
  const n = Number(t) || 0;
  const a = 1024 * 1024;
  if (n >= 1024 * a) {
    return `${Number((n / 1024 / a).toFixed(2))} GB`;
  }
  if (n >= a) {
    return `${Number((n / a).toFixed(1))} MB`;
  }
  if (n >= 1024) {
    return `${Math.max(1, Math.round(n / 1024))} KB`;
  }
  return `${Math.max(0, Math.round(n))} B`;
}
function formatDays(t) {
  const n = Number(t);
  if (Number.isFinite(n)) {
    if (n >= 365 && n % 365 === 0) {
      return `${n / 365} 年`;
    }
    return `${n} 天`;
  }
  return "-";
}
function formatDateTime(t) {
  if (t == null || t === "") {
    return "-";
  }
  const n = Number(t);
  const a = Number.isFinite(n) ? new Date(n > 100000000000 ? n : n * 1000) : new Date(t);
  if (Number.isNaN(a.getTime())) {
    return "-";
  }
  const s = (r) => String(r).padStart(2, "0");
  return `${s(a.getMonth() + 1)}-${s(a.getDate())} ${s(a.getHours())}:${s(a.getMinutes())}`;
}
function formatShortDateTime(t) {
  if (t == null || t === "") {
    return "--";
  }
  const n = Number(t);
  const a = Number.isFinite(n) ? new Date(n > 100000000000 ? n : n * 1000) : new Date(t);
  if (Number.isNaN(a.getTime())) {
    return "--";
  }
  const s = (r) => String(r).padStart(2, "0");
  return `${a.getFullYear()}-${s(a.getMonth() + 1)}-${s(a.getDate())} ${s(a.getHours())}:${s(a.getMinutes())}`;
}
function formatMbPair(t, n) {
  const s = Math.max(t, n) < 10485760 ? 1 : 0;
  const r = (t / 1048576).toFixed(s);
  if (n > 0) {
    return `${r} / ${(n / 1048576).toFixed(s)} MB`;
  }
  return `${r} MB`;
}
function maskHost(host) {
  const n = String(host || "").trim();
  if (!n) {
    return "";
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(n)) {
    const a = n.split(".");
    return `${a[0]}.${a[1]}.*.*`;
  }
  if (n.length <= 5) {
    return `${n}****`;
  }
  return `${n.slice(0, 5)}****`;
}
function parsePostgresUrl(connStr) {
  const n = String(connStr || "").trim();
  if (!n) {
    throw new Error("输入连接字符串");
  }
  if (!n.startsWith("postgresql://") && !n.startsWith("postgres://")) {
    throw new Error("连接字符串必须以 postgresql:// 开头");
  }
  let a;
  try {
    a = new URL(n);
  } catch {
    throw new Error("连接字符串格式不正确");
  }
  return {
    host: a.hostname || "",
    port: a.port ? Number(a.port) : 5432,
    database: (a.pathname || "").replace(/^\//, "") || "postgres",
    username: decodeURIComponent(a.username || "postgres"),
    password: decodeURIComponent(a.password || ""),
  };
}
function normalizeSiteUrl(t) {
  let n = String(t || "").trim();
  if (!n) {
    return "";
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(n)) {
    n = `https://${n.replace(/^\/+/, "")}`;
  }
  try {
    const a = new URL(n);
    if (
      a.protocol !== "https:" ||
      a.username ||
      a.password ||
      a.search ||
      a.hash ||
      !a.hostname ||
      /^(https?)$/i.test(a.hostname) ||
      a.pathname !== "/" ||
      LEGACY_PROXY_HOSTS.has(a.hostname.toLowerCase())
    ) {
      return "";
    }
    return `${a.origin}/`;
  } catch {
    return "";
  }
}
function normalizeGithubReleaseUrl(t) {
  const n = String(t || "")
    .trim()
    .replace(/\/+$/g, "");
  if (!n) {
    return "";
  }
  try {
    const a = new URL(n);
    if (
      a.protocol !== "https:" ||
      a.hostname !== "github.com" ||
      a.username ||
      a.password ||
      a.search ||
      a.hash ||
      !/^\/Aoliao-aoliao\/nodelux\/releases\/download\/[^/]+$/i.test(a.pathname)
    ) {
      return "";
    }
    return `https://github.com${a.pathname}`;
  } catch {
    return "";
  }
}
function isBuiltinProxyUrl(t) {
  const n = String(t || "")
    .trim()
    .replace(/\/+$/g, "");
  return n.startsWith("https://gh-proxy.com/") || n.startsWith("https://ghfast.top/");
}
function splitProxyUrl(t) {
  const n = String(t || "")
    .trim()
    .replace(/\/+$/g, "");
  if (!n || isBuiltinProxyUrl(n)) {
    return {
      prefix: "",
      github: "",
    };
  }
  const a = PROXIED_RELEASE_RE.exec(n);
  if (!a) {
    return {
      prefix: "",
      github: "",
    };
  }
  const github = normalizeGithubReleaseUrl(a[2] || "");
  const prefix = normalizeSiteUrl(`https://${a[1]}/`);
  if (!github || !prefix) {
    return {
      prefix: "",
      github: "",
    };
  }
  return {
    prefix,
    github,
  };
}
function githubUrlOf(t) {
  const n = normalizeGithubReleaseUrl(t);
  if (n) {
    return n;
  }
  let a = String(t || "")
    .trim()
    .replace(/\/+$/g, "");
  if (!a) {
    return "";
  }
  const s = splitProxyUrl(a);
  if (s.github) {
    return s.github;
  }
  a = a
    .replace(/^https:\/\/gh-proxy\.com\//, "")
    .replace(/^https:\/\/ghfast\.top\//, "")
    .replace(/^https:\/\/ghps\.cc\//, "")
    .replace(/^https?:\/\/runn\.i\.ng\//, "https://github.com/");
  return normalizeGithubReleaseUrl(a) || a;
}
function proxyInfo(t) {
  const n = String(t || "")
    .trim()
    .replace(/\/+$/g, "");
  if (!n || n === normalizeGithubReleaseUrl(n)) {
    return {
      proxyUrl: "",
      proxyType: "",
      custom: false,
    };
  }
  if (n.startsWith("https://gh-proxy.com/")) {
    return {
      proxyUrl: "https://gh-proxy.com/",
      proxyType: "prefix",
      custom: false,
    };
  }
  if (n.startsWith("https://ghfast.top/")) {
    return {
      proxyUrl: "https://ghfast.top/",
      proxyType: "prefix",
      custom: false,
    };
  }
  const a = splitProxyUrl(n);
  if (a.prefix) {
    return {
      proxyUrl: a.prefix,
      proxyType: "prefix",
      custom: true,
    };
  }
  return {
    proxyUrl: "",
    proxyType: "",
    custom: false,
  };
}
function proxiedUrl(t, n) {
  const a = githubUrlOf(t);
  if (a) {
    if (n) {
      return `${n}${a}`;
    }
    return a;
  }
  return "";
}
function isLatestUrl(t) {
  return githubUrlOf(t) === AGENT_LATEST_URL;
}
function validateDownloadUrl(t, n = AGENT_LATEST_URL) {
  const a = String(t || "")
    .trim()
    .replace(/\/+$/g, "");
  if (!a) {
    return {
      ok: true,
      value: n,
    };
  }
  const s = githubUrlOf(a);
  if (!normalizeGithubReleaseUrl(s)) {
    return {
      ok: false,
      message: "下载链接仅支持 GitHub Release 官方地址或允许的代理地址",
    };
  }
  const r = normalizeGithubReleaseUrl(a);
  if (r) {
    return {
      ok: true,
      value: r,
    };
  }
  if (a.startsWith("https://runn.i.ng/")) {
    const d = normalizeGithubReleaseUrl(s);
    if (d) {
      return {
        ok: true,
        value: d,
      };
    }
  }
  for (const d of BUILTIN_PROXIES) {
    if (a.startsWith(d)) {
      const c = normalizeGithubReleaseUrl(a.slice(d.length));
      if (c) {
        return {
          ok: true,
          value: d + c,
        };
      }
    }
  }
  const l = splitProxyUrl(a);
  if (l.prefix && l.github) {
    return {
      ok: true,
      value: l.prefix + l.github,
    };
  }
  return {
    ok: false,
    message: "下载链接仅支持 GitHub Release 官方地址或允许的代理地址",
  };
}
function proxyLabel(t) {
  if (t.custom) {
    return "自定义加速";
  }
  if (t.proxyUrl) {
    if (t.proxyUrl.includes("gh-proxy.com")) {
      return "gh-proxy";
    }
    if (t.proxyUrl.includes("ghfast.top")) {
      return "ghfast";
    }
    return "第三方加速";
  }
  return "";
}
function installSourceSummary(agent_download_mode, neko_status_url, agentReleases) {
  const s = DOWNLOAD_MODE_LABELS[agent_download_mode] || DOWNLOAD_MODE_LABELS.smart;
  const r = String(neko_status_url || "").trim();
  if (!r) {
    return `${s} · 未配置下载地址`;
  }
  const l = proxyLabel(proxyInfo(r));
  const d = (b) => [s, b, l].filter(Boolean).join(" · ");
  if (isLatestUrl(r)) {
    return d("跟随最新");
  }
  const c = githubUrlOf(r);
  const m = agentReleases.find((b) => b.url === c);
  if (m?.tag) {
    return d(m.tag);
  }
  const p = c.match(/\/download\/([^/]+)$/i);
  if (p?.[1]) {
    return d(p[1]);
  }
  return d("自定义下载地址");
}
const CHANNELS = ["stable", "dev"];
const CHANNEL_RANK = {
  stable: 0,
  dev: 1,
  alpha: 2,
};
const CHANNEL_LABELS = {
  stable: "稳定版",
  dev: "开发版",
  alpha: "内测版",
};
const CHANNEL_CODES = {
  stable: "Stable",
  dev: "Dev",
  alpha: "Alpha",
};
const UPDATE_COMMAND = "nlx update";
const LEGACY_VERSION_RE = /^v?(2)\.(\d{2})\.(\d{2})\.(\d{3})(?:\.((dev|alpha|stable)-(\d+)|beta))?$/i;
const SHORT_VERSION_RE = /^v?(\d{2})\.(\d{2})\.(\d{3})(?:[.-](dev|alpha|stable)(?:-(\d+))?)?$/i;
const CHANNEL_VERSION_RE = /^v?(2)\.(\d{2})\.(\d{2})\.(\d{3})-(dev|alpha|stable)(?:-(\d+))?$/i;
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-(alpha|dev|beta)\.(\d+))?$/i;
const MRL_RE = /^m(\d+)\.r(\d+)\.l(\d+)$/i;
const PRE_CHANNEL_RANK = {
  alpha: 0,
  dev: 1,
  beta: 1,
};
function isValidYearMonth(t, n, a) {
  const s = Number(t);
  const r = Number(n);
  return s >= 20 && s <= 99 && r >= 1 && r <= 12 && a.length === 3;
}
function parseVersion(t) {
  if (typeof t !== "string") {
    return null;
  }
  const n = t.trim();
  if (!n) {
    return null;
  }
  let a = LEGACY_VERSION_RE.exec(n);
  if (a) {
    const s = `2.${a[2]}.${a[3]}.${a[4]}`;
    const r = a[5] || null;
    const l = a[6] ? a[6].toLowerCase() : r && r.toLowerCase() === "beta" ? "dev" : null;
    const d = l === "dev" || l === "alpha" || l === "stable" ? l : "stable";
    const c = r ? r.toLowerCase() : null;
    const m = a[7] ? Number(a[7]) : null;
    return {
      format: "calver",
      version: c ? `${s}.${c}` : s,
      baseVersion: s,
      nums: [2, Number(a[2]), Number(a[3]), Number(a[4])],
      channel: d,
      tag: c,
      preChannel: d === "stable" ? null : d,
      preNum: d === "stable" ? null : m,
    };
  }
  a = CHANNEL_VERSION_RE.exec(n);
  if (a) {
    const s = `2.${a[2]}.${a[3]}.${a[4]}`;
    const r = a[5].toLowerCase();
    const l = a[6] ? Number(a[6]) : null;
    const d = l !== null ? `${r}-${l}` : r;
    return {
      format: "calver",
      version: `${s}.${d}`,
      baseVersion: s,
      nums: [2, Number(a[2]), Number(a[3]), Number(a[4])],
      channel: r,
      tag: d,
      preChannel: r === "stable" ? null : r,
      preNum: r === "stable" ? null : l,
    };
  }
  a = SHORT_VERSION_RE.exec(n);
  if (a && isValidYearMonth(a[1], a[2], a[3])) {
    const s = `2.${a[1]}.${a[2]}.${a[3]}`;
    const r = a[4] ? a[4].toLowerCase() : "stable";
    const l = a[5] ? Number(a[5]) : null;
    const d = a[4] ? (l !== null ? `${r}-${l}` : r) : null;
    return {
      format: "calver",
      version: d ? `${s}.${d}` : s,
      baseVersion: s,
      nums: [2, Number(a[1]), Number(a[2]), Number(a[3])],
      channel: r,
      tag: d,
      preChannel: r === "stable" ? null : r,
      preNum: r === "stable" ? null : l,
    };
  }
  a = SEMVER_RE.exec(n);
  if (a) {
    const s = Number(a[1]);
    const r = Number(a[2]);
    const l = Number(a[3]);
    const d = `${s}.${r}.${l}`;
    const preChannel = a[4] ? a[4].toLowerCase() : null;
    const preNum = a[5] !== undefined ? Number(a[5]) : null;
    const channel =
      preChannel === "alpha" ? "alpha" : preChannel === "dev" || preChannel === "beta" ? "dev" : "stable";
    const b = preChannel ? `${d}-${preChannel}.${preNum}` : d;
    return {
      format: "semver",
      version: b,
      baseVersion: d,
      nums: [s, r, l, 0],
      channel,
      tag: b,
      preChannel,
      preNum,
    };
  }
  return null;
}
function compareParts(nums, n) {
  for (let a = 0; a < 4; a += 1) {
    if (nums[a] !== n[a]) {
      if (nums[a] > n[a]) {
        return 1;
      }
      return -1;
    }
  }
  return 0;
}
function versionInfo(t) {
  const n = parseVersion(t);
  if (n) {
    return {
      channel: n.channel,
      tag: n.tag,
      base: n.baseVersion,
    };
  }
  const a = /\.((dev|alpha|stable)-\d+)$/i.exec(String(t || ""));
  if (a) {
    return {
      channel: a[2].toLowerCase(),
      tag: a[1].toLowerCase(),
      base: String(t).slice(0, a.index),
    };
  }
  return {
    channel: "stable",
    tag: null,
    base: String(t || ""),
  };
}
function channelLabel(currentVersion) {
  const { channel } = versionInfo(currentVersion);
  return CHANNEL_LABELS[channel];
}
function baseVersion(t) {
  if (typeof t !== "string") {
    return null;
  }
  const n = parseVersion(t);
  if (n) {
    return n.baseVersion;
  }
  const a = t
    .trim()
    .replace(/-(?:dev|alpha|beta)\.\d+$/i, "")
    .replace(/\.(?:dev|alpha|stable|beta)(?:-\d+)?$/i, "")
    .replace(/-(?:dev|alpha|stable)$/i, "");
  if (!a || a === t.trim()) {
    return null;
  }
  const s = parseVersion(a);
  if (s) {
    return s.baseVersion;
  }
  return null;
}
function compareVersions(t, n) {
  const a = parseVersion(t);
  const s = parseVersion(n);
  if (!a || !s) {
    return null;
  }
  const r = compareParts(a.nums, s.nums);
  if (r !== 0) {
    return r;
  }
  const l = !!a.preChannel;
  const d = !!s.preChannel;
  if (l !== d) {
    if (l) {
      return -1;
    }
    return 1;
  }
  if (!l && !d) {
    return 0;
  }
  const c = PRE_CHANNEL_RANK[a.preChannel] ?? 0;
  const m = PRE_CHANNEL_RANK[s.preChannel] ?? 0;
  if (c !== m) {
    if (c > m) {
      return 1;
    }
    return -1;
  }
  if (a.preNum !== null && s.preNum !== null && a.preNum !== s.preNum) {
    if (a.preNum > s.preNum) {
      return 1;
    }
    return -1;
  }
  return 0;
}
function parseMrl(t) {
  if (!t) {
    return null;
  }
  if (typeof t === "string") {
    const n = MRL_RE.exec(t.trim());
    if (n) {
      return {
        nqMinute: Number(n[1]),
        nqRollup: Number(n[2]),
        nqLog: Number(n[3]),
      };
    }
    return null;
  }
  if (typeof t === "object" && !Array.isArray(t)) {
    const n = t;
    const nqMinute = Number(n.nqMinute);
    const nqRollup = Number(n.nqRollup);
    const nqLog = Number(n.nqLog);
    if (
      Number.isInteger(nqMinute) &&
      nqMinute >= 0 &&
      Number.isInteger(nqRollup) &&
      nqRollup >= 0 &&
      Number.isInteger(nqLog) &&
      nqLog >= 0
    ) {
      return {
        nqMinute,
        nqRollup,
        nqLog,
      };
    }
  }
  return null;
}
function parseCompat(t) {
  if (!t || typeof t !== "object") {
    return null;
  }
  const schemaVersion =
    t.schemaVersion !== null &&
    t.schemaVersion !== undefined &&
    Number.isInteger(Number(t.schemaVersion)) &&
    Number(t.schemaVersion) >= 0
      ? Number(t.schemaVersion)
      : null;
  const dataCompat = parseMrl(t.dataCompat ?? t.dataCompatTag);
  if (schemaVersion === null && !dataCompat) {
    return null;
  }
  return {
    schemaVersion,
    dataCompat,
  };
}
function compatStatus(t, n) {
  if (!n) {
    return "compatible";
  }
  let a = false;
  if (n.schemaVersion !== null && n.schemaVersion > 0) {
    if (!t || t.schemaVersion === null) {
      return "unknown";
    }
    if (t.schemaVersion < n.schemaVersion) {
      a = true;
    }
  }
  if (n.dataCompat && (n.dataCompat.nqMinute > 0 || n.dataCompat.nqRollup > 0 || n.dataCompat.nqLog > 0)) {
    if (!t || !t.dataCompat) {
      if (a) {
        return "behind";
      }
      return "unknown";
    }
    if (
      t.dataCompat.nqMinute < n.dataCompat.nqMinute ||
      t.dataCompat.nqRollup < n.dataCompat.nqRollup ||
      t.dataCompat.nqLog < n.dataCompat.nqLog
    ) {
      a = true;
    }
  }
  if (a) {
    return "behind";
  }
  return "compatible";
}
function channelRelease(t, n) {
  if (!n) {
    return null;
  }
  const a = n.channels?.[t];
  if (a) {
    const s = parseVersion(a.version);
    if (s && s.format === "semver") {
      return s.version;
    }
    const r = baseVersion(a.baseVersion);
    if (r) {
      return r;
    }
    if (s) {
      return s.baseVersion;
    }
    if ("baseVersion" in a) {
      return null;
    }
  }
  if (t === "stable") {
    const s = parseVersion(n.latestStable);
    if (s) {
      if (s.format === "semver") {
        return s.version;
      }
      return s.baseVersion;
    }
    return null;
  }
  return null;
}
function channelLatestSemver(t, versionCheck) {
  if (!versionCheck) {
    return null;
  }
  const a = versionCheck.channels?.[t];
  const s = parseVersion(a?.version);
  if (s && s.format === "semver") {
    return s.version;
  }
  if (t === "stable") {
    return (
      baseVersion(a?.baseVersion) ||
      baseVersion(a?.version) ||
      baseVersion(versionCheck.latestStable) ||
      a?.version ||
      versionCheck.latestStable ||
      null
    );
  }
  if (t === "dev") {
    return a?.version || versionCheck.latestDev || null;
  }
  return a?.version || versionCheck.latestAlpha || null;
}
function buildUpdateInfo(currentVersion, n, versionCheck, s, r) {
  const l = versionInfo(currentVersion);
  const currentChannel = s ?? l.channel;
  const currentBaseVersion = baseVersion(currentVersion);
  const m = channelRelease(n, versionCheck);
  const targetBaseVersion = m ? baseVersion(m) : null;
  const b = currentChannel === n;
  const $ = CHANNEL_RANK[n] < CHANNEL_RANK[currentChannel];
  if (b) {
    return {
      currentChannel,
      targetChannel: n,
      isSameChannel: true,
      isDowngrade: false,
      allowed: false,
      locked: false,
      reason: "same-channel",
      currentBaseVersion,
      targetBaseVersion,
    };
  }
  if (!$) {
    return {
      currentChannel,
      targetChannel: n,
      isSameChannel: false,
      isDowngrade: false,
      allowed: true,
      locked: false,
      reason: null,
      currentBaseVersion,
      targetBaseVersion,
    };
  }
  const S = parseCompat(r);
  const E = versionCheck?.channels?.[n];
  const v = !!(E && ("schemaVersion" in E || "dataCompat" in E || "dataCompatTag" in E));
  if (S && (v || versionCheck?.compatEnforced === true)) {
    const h = E
      ? parseCompat({
          schemaVersion: E.schemaVersion ?? null,
          dataCompat: parseMrl(E.dataCompat ?? E.dataCompatTag),
        })
      : null;
    const f = compatStatus(h, S);
    if (f === "behind" || f === "unknown") {
      return {
        currentChannel,
        targetChannel: n,
        isSameChannel: false,
        isDowngrade: true,
        allowed: false,
        locked: true,
        reason: f === "behind" ? "compat-behind" : "compat-unknown",
        currentBaseVersion,
        targetBaseVersion,
      };
    }
  }
  if (!currentBaseVersion || !m) {
    return {
      currentChannel,
      targetChannel: n,
      isSameChannel: false,
      isDowngrade: true,
      allowed: false,
      locked: true,
      reason: "version-unknown",
      currentBaseVersion,
      targetBaseVersion: null,
    };
  }
  const M = compareVersions(m, currentVersion);
  if (M === null || M < 0) {
    return {
      currentChannel,
      targetChannel: n,
      isSameChannel: false,
      isDowngrade: true,
      allowed: false,
      locked: true,
      reason: "behind",
      currentBaseVersion,
      targetBaseVersion,
    };
  }
  return {
    currentChannel,
    targetChannel: n,
    isSameChannel: false,
    isDowngrade: true,
    allowed: true,
    locked: false,
    reason: null,
    currentBaseVersion,
    targetBaseVersion,
  };
}
function updateCommandFor(t, panelUpdate) {
  return panelUpdate?.commandByChannel?.[t] || `${UPDATE_COMMAND} --image-tag=${t}`;
}
function latestVersionFor(t, n) {
  const a = versionInfo(t);
  const s = n
    ? a.channel === "dev"
      ? (n.channels?.dev?.version ?? n.latestDev ?? null)
      : a.channel === "alpha"
        ? (n.channels?.alpha?.version ?? n.latestAlpha ?? null)
        : (n.channels?.stable?.version ?? n.latestStable ?? null)
    : null;
  if (!s) {
    return {
      latest: null,
      hasUpdate: null,
    };
  }
  const latest = String(s);
  if (/^(dev|stable|alpha)-\d+$/i.test(latest)) {
    const d = parseVersion(t);
    const c =
      d?.format === "semver" && d.preChannel && d.preNum !== null ? `${d.channel}-${d.preNum}` : a.tag;
    return {
      latest,
      hasUpdate: c ? c !== latest.toLowerCase() : null,
    };
  }
  const l = compareVersions(latest, t);
  if (l === null) {
    return {
      latest,
      hasUpdate: null,
    };
  }
  return {
    latest,
    hasUpdate: l > 0,
  };
}
function updateStatusText(t) {
  const n = t?.status;
  if (!n || !n.updatedAt || Date.now() / 1000 - n.updatedAt > 24 * 3600) {
    return "";
  }
  if (n.state === "failed") {
    if (/^(更新|升级)/.test(n.message)) {
      return `；上次${n.message}`;
    }
    return `；上次更新失败：${n.message}`;
  }
  if (n.state === "succeeded" && n.fromVersion && n.toVersion && n.fromVersion !== n.toVersion) {
    return `；已从 ${n.fromVersion} 更新`;
  }
  return "";
}
function validateUrlField(url, n, enabled) {
  const s = String(url || "").trim();
  if (!s) {
    if (!enabled) {
      return "";
    }
    throw new Error(`${n}不能为空`);
  }
  let r;
  try {
    r = new URL(s);
  } catch {
    throw new Error(`${n}格式不正确`);
  }
  if (r.protocol !== "http:" && r.protocol !== "https:") {
    throw new Error(`${n}仅支持 http 或 https`);
  }
  if (r.username || r.password) {
    throw new Error(`${n}不能包含用户名或密码，请使用独立字段配置`);
  }
  r.hash = "";
  r.search = "";
  return r.toString().replace(/\/+$/, "");
}
function normalizeWebdavRoot(root) {
  const s = (String(root || "").trim() || DEFAULT_WEBDAV_ROOT).replace(/\\/g, "/").split("/").filter(Boolean);
  if (s.some((r) => r === "." || r === ".." || r.includes("\0"))) {
    throw new Error("WebDAV 远程根目录非法");
  }
  if (s.length) {
    return `/${s.join("/")}`;
  }
  return "/";
}
function webdavStatus(webdavRuntime, backups) {
  if (!webdavRuntime || !webdavRuntime.enabled) {
    return {
      key: "off",
      tone: "neutral",
      badgeText: "未启用",
      summary: "未启用，备份仅存于本机",
    };
  }
  if (webdavRuntime.error) {
    const s = webdavRuntime.cache?.updatedAt || backups.find((d) => d?.storage?.webdav)?.mtime || null;
    const r = s ? `最近成功 ${formatDateTime(s)}` : "尚无成功记录";
    return {
      key: "error",
      tone: "danger",
      badgeText: "连接失败",
      summary: "连接失败",
      errorDetail: `${String(webdavRuntime.error).trim()} · ${r}`,
    };
  }
  if (webdavRuntime.cache?.stale) {
    return {
      key: "checking",
      tone: "neutral",
      badgeText: "检查中",
      summary: "状态检查中",
    };
  }
  const a = backups.find((s) => s?.storage?.local);
  if (a && !a.storage?.webdav) {
    return {
      key: "unsynced",
      tone: "warning",
      badgeText: "未同步",
      summary: "最近一次备份未同步",
    };
  }
  return {
    key: "ok",
    tone: "success",
    badgeText: "已启用",
    summary: "已启用",
  };
}
function parseCount(t) {
  const n = Number(String(t || "").replace(/,/g, ""));
  if (Number.isFinite(n)) {
    return n;
  }
  return 0;
}
function parseCleanupPreview(t, n) {
  const a = String(t || "");
  const map = new Map();
  const r =
    /📊 清理 (.+?) \(([\w.]+)\)\s*\n\s*保留期限:[^\n]*\n\s*待删除记录: ([\d,]+)[^\n]*(?:\n\s*表内记录: ([\d,]+))?/g;
  let l = 0;
  let d = true;
  let c;
  while ((c = r.exec(a)) !== null) {
    const T = c[1].trim();
    const u = parseCount(c[3]);
    const P = c[4] ? parseCount(c[4]) : 0;
    const I = n ? n.get(c[2]) : undefined;
    const te = P > 0 && Number.isFinite(I) ? Math.round(I * Math.min(1, u / P)) : null;
    if (te === null) {
      d = false;
    } else {
      l += te;
    }
    const G = map.get(T) || {
      count: 0,
      bytes: 0,
      bytesKnown: true,
    };
    G.count += u;
    if (te === null) {
      G.bytesKnown = false;
    } else {
      G.bytes += te;
    }
    map.set(T, G);
  }
  const m = /\[通知历史清理\] (?:候选|删除): (\{[^\n]*\})/.exec(a);
  if (m?.[1]) {
    try {
      const count = Object.values(JSON.parse(m[1]))
        .filter((P) => typeof P === "number")
        .reduce((acc, item) => acc + item, 0);
      if (count > 0) {
        map.set("通知记录", {
          count,
          bytes: 0,
          bytesKnown: false,
        });
      }
    } catch {}
  }
  const p = /候选记录总数: ([\d,]+)/.exec(a);
  const b = /(?:删除记录总数|总删除记录数): ([\d,]+)/.exec(a);
  let step = "";
  const S = Array.from(a.matchAll(/📊 清理 (.+?) \(/g));
  if (S.length) {
    step = S[S.length - 1][1].trim();
  }
  const E = Array.from(a.matchAll(/⏳ 压缩进度 (\d+)\/(\d+)/g));
  if (E.length) {
    const T = E[E.length - 1];
    step = `压缩第 ${T[1]}/${T[2]} 张表`;
  } else {
    if (/🔧 (?:优化数据库|压缩数据表)/.test(a) && !/✅ (?:数据库优化完成|压缩完成)/.test(a)) {
      step = "回收磁盘空间";
    }
  }
  const v = /✅ 压缩完成：(.+?) → (.+?)，回收 ([^\n]+)/.exec(a);
  const M = /优化前总占用: ([\d.]+) MB/.exec(a);
  const h = /优化后总占用: ([\d.]+) MB/.exec(a);
  let space = "";
  if (v) {
    space = `${v[1]} → ${v[2]}，回收 ${v[3]}`;
  } else if (M && h) {
    space = `${M[1]} MB → ${h[1]} MB`;
  }
  return {
    items: Array.from(map.entries())
      .filter(([, T]) => T.count > 0)
      .map(([T, u]) => ({
        name: T,
        ...u,
      }))
      .sort((T, u) => u.bytes - T.bytes || u.count - T.count),
    bytes: d || l > 0 ? l : null,
    candidates: p ? parseCount(p[1]) : null,
    deleted: b ? parseCount(b[1]) : null,
    step,
    space,
  };
}
function randomToken(t = 12) {
  const n = new Uint8Array(t);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(n);
  } else {
    for (let a = 0; a < n.length; a += 1) {
      n[a] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(n, (a) => a.toString(16).padStart(2, "0")).join("");
}
function useBeforeUnloadGuard(t) {
  useEffect(() => {
    if (!t) {
      return;
    }
    const n = (a) => {
      a.preventDefault();
      a.returnValue = "";
    };
    window.addEventListener("beforeunload", n);
    return () => window.removeEventListener("beforeunload", n);
  }, [t]);
}
function useDrawerForm(t, n, a, s, r) {
  const l = useDraft(s, {
    active: t && n,
  });
  const { busy, run } = useAsyncAction();
  const m = useRef(null);
  const [foldSession, b] = useState(0);
  const $ = useRef(a);
  $.current = a;
  const S = useRef(r?.onSeed);
  S.current = r?.onSeed;
  const E = r?.seedKey ?? true;
  useEffect(() => {
    if (!t) {
      m.current = null;
      return;
    }
    if (!(!n || m.current === E)) {
      m.current = E;
      l.reset($.current());
      b((v) => v + 1);
      S.current?.();
    }
  }, [t, n, E, l.reset]);
  useBeforeUnloadGuard(l.isDirty);
  return {
    ...l,
    saving: busy,
    run,
    foldSession,
  };
}
function Collapsible({ title, summaryRight, defaultOpen = false, resetKey, children }) {
  const [l, d] = useState(defaultOpen);
  const c = useRef(null);
  useEffect(() => {
    if (c.current !== resetKey) {
      c.current = resetKey;
      d(defaultOpen);
    }
  }, [resetKey, defaultOpen]);
  return (
    <details className="st-fold" open={l} onToggle={(m) => d(m.currentTarget.open)}>
      <summary className="st-fold-summary">
        <span>{title}</span>
        {summaryRight ? <span className="text-xs text-theme-secondary">{summaryRight}</span> : null}
      </summary>
      <div className="st-fold-body flex flex-col gap-3 min-w-0">{children}</div>
    </details>
  );
}
function ProgressBar({ percent, tone, className = "" }) {
  const width = `${Math.min(100, Math.max(0, percent)).toFixed(1)}%`;
  return (
    <span className={`st-bar-track${className ? ` ${className}` : ""}`} aria-hidden="true">
      <span
        className="st-bar-fill"
        data-tone={tone && tone !== "accent" && tone !== "neutral" ? tone : undefined}
        style={{
          width,
        }}
      />
    </span>
  );
}
function useTimers() {
  const t = useRef(new Map());
  const n = useRef(new Set());
  const a = useRef(new Map());
  const s = useRef(true);
  const stop = useCallback((m) => {
    const p = t.current.get(m);
    if (p) {
      clearTimeout(p);
      t.current.delete(m);
    }
    n.current.delete(m);
    a.current.set(m, (a.current.get(m) ?? 0) + 1);
  }, []);
  const stopAll = useCallback(() => {
    for (const m of t.current.values()) {
      clearTimeout(m);
    }
    t.current.clear();
    n.current.clear();
    for (const m of a.current.keys()) {
      a.current.set(m, (a.current.get(m) ?? 0) + 1);
    }
  }, []);
  useEffect(() => {
    s.current = true;
    return () => {
      s.current = false;
      stopAll();
    };
  }, [stopAll]);
  const start = useCallback(
    (m, { intervalMs, maxConsecutiveErrors = 3, tick, onErrorStop }) => {
      stop(m);
      const E = a.current.get(m) ?? 0;
      n.current.add(m);
      let v = 0;
      const M = () => s.current && a.current.get(m) === E;
      const h = () => {
        if (a.current.get(m) === E) {
          t.current.delete(m);
          n.current.delete(m);
        }
      };
      const f = async () => {
        if (M()) {
          try {
            const L = await tick(M);
            v = 0;
            if (L || !M()) {
              h();
              return;
            }
          } catch (error) {
            if (!M()) {
              return;
            }
            v += 1;
            if (isFatalStatus(error) || v >= maxConsecutiveErrors) {
              h();
              onErrorStop?.(error);
              return;
            }
          }
          if (M()) {
            t.current.set(
              m,
              setTimeout(() => {
                f();
              }, intervalMs),
            );
          }
        }
      };
      f();
    },
    [stop],
  );
  const isRunning = useCallback((m) => n.current.has(m), []);
  return useMemo(
    () => ({
      start,
      stop,
      stopAll,
      isRunning,
    }),
    [start, stop, stopAll, isRunning],
  );
}
const DB_TYPE_LABELS = {
  sqlite: "SQLite",
  postgresql: "PostgreSQL",
};
const EMPTY_PG_FORM = {
  enabled: false,
  connStr: "",
  host: "",
  port: "5432",
  database: "",
  username: "",
  password: "",
};
function DatabaseDrawer({ open, capabilities, postgresQuery, onAskConfirm, onRefresh, onClose }) {
  const postgresQuery_data = postgresQuery.data;
  const [c, m] = useState(false);
  const [p, b] = useState(false);
  const [$, S] = useState(false);
  const [E, v] = useState(null);
  const [M, h] = useState({
    visible: false,
    progress: 0,
    message: "",
    details: "",
    done: false,
    error: "",
  });
  const f = useDrawerForm(
    open,
    !!postgresQuery_data,
    () => {
      const w = postgresQuery_data?.config;
      return {
        enabled: !!w?.enabled,
        connStr: "",
        host: w?.host || "",
        port: String(w?.port || 5432),
        database: w?.database || "",
        username: w?.username || "",
        password: "",
      };
    },
    EMPTY_PG_FORM,
    {
      onSeed: () => {
        m(false);
        b(false);
        S(false);
      },
    },
  );
  const L = useTimers();
  const T = useRef(null);
  const u = useRef(false);
  const P = useRef(false);
  const I = useCallback(() => {
    if (T.current) {
      clearTimeout(T.current);
      T.current = null;
    }
  }, []);
  const te = useCallback(
    async (w, W = true) => {
      if (u.current) {
        return;
      }
      u.current = true;
      const ee = DB_TYPE_LABELS[w] || "目标数据库";
      let y = Date.now();
      let k = false;
      while (u.current && Date.now() - y < 180 * 1000) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!u.current) {
          return;
        }
        if (!(await checkHealth()).ok) {
          k = true;
          continue;
        }
        let _e = null;
        try {
          _e = (await fetchPostgresStatus())?.switch_guide?.currentMode || null;
        } catch {
          _e = null;
        }
        if (!u.current) {
          return;
        }
        if ((_e && _e === w) || (W && !_e && k)) {
          const je = `已切换到 ${ee}，面板已重新启动，页面将自动刷新`;
          h((Ie) => ({
            ...Ie,
            progress: 100,
            message: je,
            done: true,
          }));
          n_2(je, "success");
          I();
          T.current = setTimeout(() => window.location.reload(), 2500);
          return;
        }
        if (!W && _e) {
          const je = await fetchMigrationProgress().catch(() => null);
          if (!u.current) {
            return;
          }
          const Ie = je?.message || "";
          if (Ie.includes("失败")) {
            u.current = false;
            h((Ye) => ({
              ...Ye,
              message: "迁移失败",
              error: Ie,
            }));
            n_2(Ie, "error");
            return;
          }
          const it = Number(je?.progress || 0);
          if (Ie && Ie !== "切换尚未开始" && it < 100) {
            y = Date.now();
            h((Ye) => ({
              ...Ye,
              progress: it,
              message: Ie,
            }));
          }
        }
      }
      if (!u.current) {
        return;
      }
      u.current = false;
      const ne = W
        ? `数据库已复制到 ${ee}，面板未在 3 分钟内重启。请检查容器或进程状态`
        : "3 分钟内没能确认切换结果。请刷新页面查看当前使用的数据库；面板打不开时检查容器或进程状态";
      h((pe) => ({
        ...pe,
        message: ne,
      }));
      n_2(ne, "warning");
    },
    [I],
  );
  const G = useCallback(
    (w) => {
      L.start("migration", {
        intervalMs: 2000,
        maxConsecutiveErrors: 5,
        tick: async (W) => {
          const ee = await fetchMigrationProgress();
          if (!W()) {
            return true;
          }
          const y = Math.min(100, Math.max(0, Number(ee.progress || 0)));
          const k = ee.message || "";
          const details = ee.details || "";
          if (y >= 100 || k.includes("数据库切换完成") || k.includes("准备重启")) {
            v((pe) => {
              if (pe === "switch") {
                return null;
              }
              return pe;
            });
            if (k.includes("准备重启")) {
              const pe = "数据库已复制，面板正在重启";
              h({
                visible: true,
                progress: 100,
                message: pe,
                details,
                done: true,
                error: "",
              });
              n_2(pe, "info");
              te(w);
            } else {
              h({
                visible: true,
                progress: 100,
                message: k || "数据库切换完成",
                details,
                done: true,
                error: "",
              });
              n_2(k || "数据库切换完成", "success");
              onRefresh();
            }
            return true;
          }
          if (k.includes("失败")) {
            v((pe) => {
              if (pe === "switch") {
                return null;
              }
              return pe;
            });
            h({
              visible: true,
              progress: y,
              message: "迁移失败",
              details,
              done: false,
              error: k,
            });
            n_2(k, "error");
            return true;
          }
          h({
            visible: true,
            progress: y,
            message: k || "数据库切换中",
            details,
            done: false,
            error: "",
          });
          return false;
        },
        onErrorStop: (W) => {
          v((y) => {
            if (y === "switch") {
              return null;
            }
            return y;
          });
          const ee = Number(W?.status);
          if (ee === 401 || ee === 403) {
            const y = readErrorMessage(W, "切换进度");
            h((k) => ({
              ...k,
              visible: true,
              done: false,
              error: y,
            }));
            n_2(y, "error");
            return;
          }
          h((y) => ({
            ...y,
            visible: true,
            message: "未收到迁移进度，面板可能正在重启，正在等待服务恢复",
            error: "",
          }));
          te(w, false);
        },
      });
    },
    [L, te, onRefresh],
  );
  useEffect(() => {
    if (!open) {
      P.current = false;
      L.stop("migration");
      I();
      u.current = false;
      return;
    }
    const w = postgresQuery_data?.switch_guide?.switchState;
    if (w?.isSwitching && !P.current && !L.isRunning("migration") && !u.current) {
      P.current = true;
      const W = postgresQuery_data?.switch_guide?.currentMode || capabilities?.type || "sqlite";
      const ee =
        postgresQuery_data?.switch_guide?.suggestedTargetMode ||
        (W === "postgresql" ? "sqlite" : "postgresql");
      h({
        visible: true,
        progress: Number(w.progress || 0),
        message: w.message || "正在切换数据库",
        details: w.details || "",
        done: false,
        error: "",
      });
      G(ee);
    }
  }, [open, postgresQuery_data, capabilities?.type, L, I, G]);
  useEffect(
    () => () => {
      I();
      u.current = false;
    },
    [I],
  );
  const { enabled, connStr, host, port, database, username, password } = f.draft;
  const H = postgresQuery_data?.switch_guide;
  const ie = H?.currentMode || capabilities?.type || "sqlite";
  const K = H?.suggestedTargetMode || (ie === "postgresql" ? "sqlite" : "postgresql");
  const ce = !!H?.envControlled;
  const D = E === "switch" || !!H?.switchState?.isSwitching;
  const X = DB_TYPE_LABELS[K] || K;
  const le = DB_TYPE_LABELS[ie] || ie;
  const _ = postgresQuery_data?.config;
  const R = H?.lastSwitchRecord || null;
  const ve = !!_?.password;
  const he = () => {
    try {
      const w = parsePostgresUrl(connStr);
      f.patch({
        host: w.host,
        port: String(w.port || 5432),
        database: w.database,
        username: w.username,
        password: w.password || password,
        connStr: "",
      });
      m(true);
      n_2("已解析连接字符串", "success");
    } catch (error) {
      n_2(error.message || "连接字符串格式不正确", "warning");
    }
  };
  const fe = async () => {
    if (!host.trim() || !port.trim() || !database.trim() || !username.trim()) {
      n_2("填写主机、端口、数据库名和用户名（密码留空沿用已保存密码）", "warning");
      return;
    }
    v("test");
    const w = await runWithToast(
      () =>
        savePostgresConfig({
          testOnly: true,
          enabled: true,
          host: host.trim(),
          port: parseInt(port, 10) || 5432,
          database: database.trim(),
          username: username.trim(),
          password,
        }),
      {
        action: "连接测试",
      },
    );
    if (w.ok) {
      n_2(w.value.message, "success");
    }
    v(null);
  };
  const g = async () => {
    if (!postgresQuery_data) {
      return;
    }
    v("save");
    const host_1 = host.trim();
    const port_1 = parseInt(port, 10) || 5432;
    const database_1 = database.trim();
    const username_1 = username.trim();
    const k = await runWithToast(
      () =>
        savePostgresConfig({
          enabled,
          host: host_1,
          port: port_1,
          database: database_1,
          username: username_1,
          password,
        }),
      {
        action: "保存连接信息",
      },
    );
    if (k.ok) {
      n_2(k.value.message, k.value.needRestart ? "warning" : "success");
      f.reset({
        enabled,
        connStr: "",
        host: host_1,
        port: String(port_1),
        database: database_1,
        username: username_1,
        password: "",
      });
      await onRefresh();
    }
    v(null);
  };
  const ge = async () => {
    if (ce) {
      n_2("当前部署由环境变量 DB_TYPE 接管，网页无法切换", "warning");
      return;
    }
    if (
      !(await onAskConfirm({
        title: "开始切换数据库",
        message: `将把数据从 ${le} 复制到 ${X} 并改用 ${X}。切换前自动备份当前数据库；期间暂停写入，完成后面板自动重启。AI 对话记录会保留，正在进行的对话会中断。`,
        confirmLabel: "开始切换",
        tone: "danger",
      }))
    ) {
      return;
    }
    v("switch");
    h({
      visible: true,
      progress: 0,
      message: "准备切换",
      details: "",
      done: false,
      error: "",
    });
    const W = await runWithToast(() => switchDatabase(K), {
      action: "开始切换数据库",
    });
    if (W.ok) {
      P.current = true;
      n_2(W.value.message, "success");
      G(K);
    } else {
      v(null);
      h((ee) => ({
        ...ee,
        visible: false,
      }));
    }
  };
  return (
    <Drawer
      open={open}
      title="数据库引擎与切换"
      busy={E === "save" || E === "switch"}
      dirty={f.isDirty}
      onClose={onClose}
    >
      <QueryView query={postgresQuery} errorTitle="数据库状态读取失败" lines={4} size="compact">
        {() => (
          <div className="admin-form-stack">
            <div className="surface-tile flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div>
                <div className="text-xs text-theme-secondary">当前数据库</div>
                <div className="text-sm font-semibold text-theme-main">
                  {ie === "postgresql" ? "PostgreSQL（独立服务）" : "SQLite（本地文件）"}
                </div>
              </div>
              <Badge tone={ie === "postgresql" ? "accent" : "neutral"} dot>
                {ie === "postgresql" ? "PostgreSQL" : "SQLite"}
              </Badge>
            </div>
            {ce ? (
              <Banner tone="warning">
                数据库类型由部署配置（环境变量
                DB_TYPE）指定，网页上无法切换。可在此测试连接；如需切换，修改部署配置后重启面板。
              </Banner>
            ) : null}
            <section className="flex flex-col gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-sm font-semibold text-theme-main">1. PostgreSQL 连接信息</h3>
                <Switch
                  checked={enabled}
                  onChange={(w) => f.setField("enabled", w)}
                  label="启用 PostgreSQL 连接"
                />
              </div>
              {enabled ? (
                <div className="surface-tile p-3.5 admin-form-stack">
                  <FormField label="连接字符串快速填入" htmlFor="st-pg-conn-str">
                    <div className="admin-inline-row">
                      <Input
                        id="st-pg-conn-str"
                        mono
                        value={connStr}
                        onChange={(w) => f.setField("connStr", w.target.value)}
                        placeholder="postgresql://username:password@host:port/database"
                      />
                      <Button size="sm" icon="code" onClick={he}>
                        解析填入
                      </Button>
                    </div>
                  </FormField>
                  <div className="admin-form-grid">
                    <FormField label="主机地址" htmlFor="st-pg-host">
                      <div className="admin-inline-row">
                        <Input
                          id="st-pg-host"
                          mono
                          value={c ? host : maskHost(host)}
                          onFocus={() => m(true)}
                          onChange={(w) => {
                            m(true);
                            f.setField("host", w.target.value);
                          }}
                          placeholder="127.0.0.1"
                        />
                        <IconButton
                          variant="default"
                          size="md"
                          icon={c ? "visible" : "hidden"}
                          label={c ? "隐藏完整地址" : "显示完整地址"}
                          onClick={() => m((w) => !w)}
                        />
                      </div>
                    </FormField>
                    <FormField label="端口" htmlFor="st-pg-port">
                      <NumberInput
                        id="st-pg-port"
                        min={1}
                        max={65535}
                        value={port}
                        onChange={(w) => f.setField("port", w.target.value)}
                        placeholder="5432"
                      />
                    </FormField>
                    <FormField label="数据库名" htmlFor="st-pg-database">
                      <Input
                        id="st-pg-database"
                        value={database}
                        onChange={(w) => f.setField("database", w.target.value)}
                        placeholder="nodelux"
                      />
                    </FormField>
                    <FormField label="用户名" htmlFor="st-pg-username">
                      <Input
                        id="st-pg-username"
                        value={username}
                        onChange={(w) => f.setField("username", w.target.value)}
                        placeholder="nodelux"
                      />
                    </FormField>
                  </div>
                  <FormField
                    label="密码"
                    htmlFor="st-pg-password"
                    hint={ve ? "已保存密码（不回显），留空沿用已保存密码" : "保存前需填写密码"}
                  >
                    <div className="admin-inline-row">
                      <Input
                        id="st-pg-password"
                        type={p ? "text" : "password"}
                        value={password}
                        autoComplete="new-password"
                        placeholder="留空沿用已保存密码"
                        onChange={(w) => f.setField("password", w.target.value)}
                      />
                      <IconButton
                        variant="default"
                        size="md"
                        icon={p ? "visible" : "hidden"}
                        label={p ? "隐藏密码" : "显示密码"}
                        onClick={() => b((w) => !w)}
                      />
                    </div>
                  </FormField>
                </div>
              ) : null}
            </section>
            <section className="flex flex-col gap-2 min-w-0">
              <h3 className="m-0 text-sm font-semibold text-theme-main">2. 测试并保存</h3>
              <div className="flex flex-wrap items-center gap-2">
                {enabled ? (
                  <Button
                    icon="test-connection"
                    loading={E === "test"}
                    disabled={E !== null}
                    onClick={() => void fe()}
                  >
                    {E === "test" ? "测试中…" : "测试连接"}
                  </Button>
                ) : null}
                <Button
                  variant="primary"
                  icon="save"
                  loading={E === "save"}
                  disabled={E !== null}
                  onClick={() => void g()}
                >
                  {E === "save" ? "保存中…" : "保存连接"}
                </Button>
              </div>
              {ie === "postgresql" ? (
                <p className="text-xs text-theme-secondary">
                  修改 PostgreSQL 连接保存后，需重启主控才改用新连接，数据不会自动迁移。
                </p>
              ) : null}
            </section>
            <section className="flex flex-col gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-sm font-semibold text-theme-main">3. 执行切换</h3>
                <Button
                  variant="primary"
                  icon="transfer-total"
                  disabled={ce || D}
                  tooltip={ce ? "当前部署由环境变量接管，一键切换不可用" : undefined}
                  onClick={() => void ge()}
                >
                  {D ? "切换进行中" : `切换到 ${X}`}
                </Button>
              </div>
              <Banner tone="warning">
                切换期间暂停写入新数据，复制前自动备份当前数据库，复制完成后面板自动重启。
              </Banner>
              {M.visible ? (
                <div className="surface-tile p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-theme-main">{M.message || "切换中"}</span>
                    <span className="tabular-nums text-theme-accent">{M.progress}%</span>
                  </div>
                  <ProgressBar percent={M.progress} />
                  {M.details ? <div className="text-xs text-theme-secondary">{M.details}</div> : null}
                  {M.error ? <Banner tone="danger">{M.error}</Banner> : null}
                </div>
              ) : null}
              <div className="surface-tile p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-medium text-theme-main">连接状态</div>
                  <KeyValueGrid
                    columns={1}
                    items={[
                      {
                        key: "target",
                        label: "切换目标",
                        value: X,
                      },
                      {
                        key: "cfg",
                        label: "PG 配置",
                        value: _?.enabled ? "已启用" : "已停用",
                      },
                      ...(_?.enabled && _.host
                        ? [
                            {
                              key: "host",
                              label: "目标主机",
                              value: (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="admin-mono">
                                    {$ ? _.host : maskHost(_.host)}:{_.port || 5432}
                                  </span>
                                  <IconButton
                                    icon={$ ? "visible" : "hidden"}
                                    iconSize="xs"
                                    label={$ ? "隐藏目标主机" : "显示目标主机"}
                                    onClick={() => S((w) => !w)}
                                  />
                                </span>
                              ),
                            },
                          ]
                        : []),
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="text-xs font-medium text-theme-main">最近一次切换</div>
                  {R?.status ? (
                    <>
                      <KeyValueGrid
                        columns={1}
                        items={[
                          {
                            key: "st",
                            label: "状态",
                            value: R.status,
                          },
                          {
                            key: "dir",
                            label: "方向",
                            value: `${R.sourceMode || "-"} → ${R.targetMode || "-"}`,
                          },
                        ]}
                      />
                      {R.errorSummary ? (
                        <div className="text-xs text-theme-error">{R.errorSummary}</div>
                      ) : null}
                    </>
                  ) : (
                    <div className="text-xs text-theme-secondary">暂无切换记录</div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </QueryView>
    </Drawer>
  );
}
const PROTECTION_REASONS = {
  restore: "恢复数据库之前",
  "switch-database": "切换数据库之前",
  reinstall: "重装面板之前",
  "reset-password": "重置密码之前",
};
function BackupRow({
  timeText,
  subtitle,
  subtitleMono,
  size,
  badges,
  backupDbType,
  currentDbType,
  onRestore,
  downloadUrl,
  onDownload,
  extraActions,
}) {
  const $ = !!(currentDbType && backupDbType && backupDbType !== currentDbType);
  const tooltip = $
    ? `${DB_TYPE_LABELS[backupDbType] || backupDbType} 备份，当前为 ${DB_TYPE_LABELS[currentDbType] || currentDbType}`
    : "恢复";
  return (
    <div className="flex items-center flex-wrap gap-x-3 gap-y-2 px-3 py-2.5 border-b border-theme-light last:border-b-0 min-w-0">
      <div className="min-w-0 flex-1">
        <div className="text-sm tabular-nums text-theme-main">{timeText}</div>
        <div className={`text-xs text-theme-secondary truncate${subtitleMono ? " admin-mono" : ""}`}>
          {subtitle}
        </div>
      </div>
      <span className="text-xs text-theme-secondary tabular-nums">{formatSize(size)}</span>
      <div className="inline-flex items-center gap-1.5">{badges}</div>
      <div className="inline-flex items-center gap-1">
        <IconButton
          icon="history"
          label="恢复"
          tooltip={tooltip}
          aria-disabled={$ || undefined}
          onClick={() => {
            if (!$) {
              onRestore();
            }
          }}
        />
        {extraActions}
        {downloadUrl ? (
          <IconButton icon="download" label="下载" onClick={() => void onDownload(downloadUrl)} />
        ) : null}
      </div>
    </div>
  );
}
function BackupDrawer({
  open,
  focusWebDav,
  currentDbType,
  liteSupported,
  webdavConfig,
  backups,
  backupsLoading = false,
  backupsError,
  webdavRuntime,
  backupJobs,
  protection,
  keepCount,
  backupTaskError,
  onWebDavConfigSaved,
  onRefreshBackups,
  onAskConfirm,
  onDownloadHistory,
  onDownloadCurrent,
  onRestoreFromBackup,
  onStartUploadRestore,
  onOpenSchedule,
  onSyncJobStarted,
  onClose,
}) {
  const te = () => ({
    enabled: webdavConfig.enabled,
    url: webdavConfig.baseUrl,
    user: webdavConfig.username,
    pass: "",
    root: webdavConfig.rootPath || DEFAULT_WEBDAV_ROOT,
  });
  const G = useDrawerForm(open, true, te, te());
  const { saving, run, foldSession } = G;
  const [q, J] = useState(null);
  const [C, F] = useState(false);
  const H = useMemo(() => webdavStatus(webdavRuntime, backups), [webdavRuntime, backups]);
  const fields = useMemo(
    () => [
      {
        key: "enabled",
        label: "启用 WebDAV 备份同步",
        kind: "switch",
      },
      {
        key: "url",
        label: "WebDAV 地址",
        kind: "url",
        placeholder: "https://example.com/dav",
        autoComplete: "off",
      },
      [
        {
          key: "user",
          label: "用户名",
          kind: "text",
          autoComplete: "username",
        },
        {
          key: "pass",
          label: "密码",
          kind: "password",
          placeholder: "留空沿用已保存密码",
          hint: webdavConfig.hasPassword ? "不回显已保存密码，留空沿用" : "需填写访问密码",
        },
      ],
      {
        key: "root",
        label: "远程根目录",
        kind: "text",
        mono: true,
        placeholder: DEFAULT_WEBDAV_ROOT,
      },
    ],
    [webdavConfig.hasPassword],
  );
  const K = useMemo(() => backups.filter((g) => g.storage?.local), [backups]);
  const ce = useMemo(() => K.reduce((acc, item) => acc + (Number(item.size) || 0), 0), [K]);
  const D = keepCount !== null && K.length > keepCount;
  const X = async () => {
    const { enabled, url, user, pass, root } = G.draft;
    let y;
    let k;
    try {
      y = validateUrlField(url, "WebDAV 地址", enabled);
      k = normalizeWebdavRoot(root);
    } catch (error) {
      n_2(error.message || "WebDAV 配置不正确", "warning");
      return;
    }
    const ne = {
      "database_backups_storage.webdav.enabled": enabled,
      "database_backups_storage.webdav.base_url": y,
      "database_backups_storage.webdav.username": user.trim(),
      "database_backups_storage.webdav.root_path": k,
    };
    if (pass) {
      ne["database_backups_storage.webdav.password"] = pass;
    }
    if (
      (
        await run(() => saveSetting(ne), {
          action: "保存 WebDAV 设置",
          successMessage: "已保存 WebDAV 设置",
        })
      ).ok
    ) {
      G.reset({
        enabled,
        url: y,
        user: user.trim(),
        pass: "",
        root: k,
      });
      onWebDavConfigSaved({
        enabled,
        baseUrl: y,
        username: user.trim(),
        hasPassword: !!pass || webdavConfig.hasPassword,
        rootPath: k,
      });
      await onRefreshBackups();
    }
  };
  const le = async (name) => {
    if (
      !(await onAskConfirm({
        title: "删除备份",
        message: `将删除 ${name}，WebDAV 上的同名副本一并删除，删除后无法恢复。`,
        confirmLabel: "删除",
        tone: "danger",
      }))
    ) {
      return;
    }
    J(name);
    if (
      (
        await runWithToast(() => deleteBackup(name), {
          action: "删除备份",
          method: "DELETE",
          successMessage: "已删除备份",
        })
      ).ok
    ) {
      await onRefreshBackups();
    }
    J(null);
  };
  const _ = async (name) => {
    J(name);
    const ge = await runWithToast(() => syncBackupWebdav(name), {
      action: "同步 WebDAV",
    });
    if (ge.ok) {
      if (ge.value.jobId) {
        n_2("已开始同步 WebDAV", "success");
        onSyncJobStarted(ge.value.jobId, ge.value.job);
      } else {
        n_2("已同步到 WebDAV", "success");
        await onRefreshBackups();
      }
    }
    J(null);
  };
  const R = async () => {
    if (keepCount === null) {
      return;
    }
    const g = K.slice(keepCount);
    if (!g.length) {
      return;
    }
    const ge = g.reduce((acc, item) => acc + (Number(item.size) || 0), 0);
    if (
      !(await onAskConfirm({
        title: `仅保留最近 ${keepCount} 份备份`,
        message: `将删除本机较早的 ${g.length} 份备份，释放 ${formatSize(ge)}。WebDAV 上的远程副本不受影响，删除后无法恢复。`,
        confirmLabel: "删除",
        tone: "danger",
      }))
    ) {
      return;
    }
    F(true);
    const W = await runWithToast(() => pruneBackups(keepCount), {
      action: "清理备份",
    });
    if (W.ok) {
      n_2(`已删除 ${W.value.deleted.length} 份备份，释放 ${formatSize(W.value.freedBytes)}`, "success");
      if (W.value.failed.length) {
        n_2(`${W.value.failed.length} 份备份删除失败`, "warning");
      }
      await onRefreshBackups();
    }
    F(false);
  };
  const ve = (g) => {
    if (g.category === "pre-upgrade") {
      if (g.fromVersion && g.fromVersion !== "unknown") {
        return `${g.fromVersion} → ${g.toVersion || "新版本"}`;
      }
      return `升级到 ${g.toVersion || "新版本"} 之前`;
    }
    return (g.reason && PROTECTION_REASONS[g.reason]) || "操作之前";
  };
  const he = protection?.backups || [];
  const fe =
    protection?.notice?.kind === "unprotected"
      ? `最近一次更新未建立升级前保护副本：${protection.notice.message || ""}`
      : protection?.spaceShort
        ? `磁盘空间不足，仅保留 ${he.length} 份保护副本，腾出空间后下次升级恢复为 ${protection.limit || 3} 份`
        : "";
  return (
    <Drawer open={open} title="备份管理" busy={saving || C} dirty={G.isDirty} onClose={onClose}>
      <div className="admin-form-stack">
        <section className="flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-sm font-semibold text-theme-main">远程副本（WebDAV）</h3>
            <Badge tone={H.tone} dot>
              {H.badgeText}
            </Badge>
          </div>
          {H.key === "error" && webdavRuntime?.error ? (
            <Banner tone="danger">
              连接失败：{webdavRuntime.error}
              {webdavRuntime.cache?.updatedAt
                ? ` · 最近成功 ${formatDateTime(webdavRuntime.cache.updatedAt)}`
                : ""}
            </Banner>
          ) : null}
          <Collapsible
            title="WebDAV 连接设置"
            summaryRight={G.draft.enabled ? G.draft.url || "未填写地址" : "未启用"}
            defaultOpen={focusWebDav || H.key === "error"}
            resetKey={foldSession}
          >
            <FormFields
              idPrefix="st-webdav"
              fields={fields}
              values={G.draft}
              onChange={(g, ge) => G.setField(g, ge)}
            />
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs text-theme-secondary">保存后立即检测连接并刷新远程备份列表</span>
              <Button variant="primary" size="sm" icon="save" loading={saving} onClick={() => void X()}>
                {saving ? "保存中…" : "保存并检测"}
              </Button>
            </div>
          </Collapsible>
        </section>
        <section className="flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-sm font-semibold text-theme-main">备份文件</h3>
            <div className="inline-flex items-center gap-2">
              <Button variant="ghost" size="sm" icon="refresh" onClick={() => void onRefreshBackups()}>
                刷新
              </Button>
              <Button variant="ghost" size="sm" icon="calendar-time" onClick={onOpenSchedule}>
                自动备份计划
              </Button>
            </div>
          </div>
          {backupTaskError ? (
            <Banner tone="warning">
              定时备份配置读取失败（{backupTaskError}
              ），已暂停按份数清理旧备份。
            </Banner>
          ) : null}
          {D ? (
            <Banner
              tone="warning"
              actions={
                <Button size="sm" loading={C} onClick={() => void R()}>
                  {"仅保留最近 "}
                  {keepCount}
                  {" 份"}
                </Button>
              }
            >
              {"本机共 "}
              {K.length}
              {" 份备份，占用 "}
              {formatSize(ce)}
            </Banner>
          ) : null}
          {backupJobs.map((g) => (
            <div className="surface-tile p-3 flex flex-col gap-1.5" key={g.id}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span>{g.description || "数据库备份任务"}</span>
                <Badge
                  tone={g.status === "failed" ? "danger" : g.status === "completed" ? "success" : "accent"}
                >
                  {g.status === "completed"
                    ? "已完成"
                    : g.status === "failed"
                      ? "失败"
                      : g.message || "执行中"}
                </Badge>
              </div>
              <ProgressBar percent={Number(g.progress || 0)} />
            </div>
          ))}
          {backupsError && backups.length > 0 ? (
            <Banner tone="warning">刷新失败（{backupsError}），当前显示上次结果</Banner>
          ) : null}
          {backupsError && backups.length === 0 ? (
            <EmptyState
              kind="error"
              title="备份列表读取失败"
              reason={backupsError}
              size="compact"
              onRetry={() => void onRefreshBackups()}
            />
          ) : backupsLoading && backups.length === 0 ? (
            <CA_3 count={3} />
          ) : backups.length === 0 ? (
            <EmptyState kind="empty" title="暂无备份，可点击「立即备份」创建" size="compact" />
          ) : (
            <div className="st-category-list">
              {backups.map((g) => {
                const ge = !!g.storage?.local;
                const w = !!g.storage?.webdav;
                const W = !!(webdavRuntime?.enabled && ge && !w);
                const disabled = q === g.name;
                return (
                  <BackupRow
                    timeText={formatShortDateTime(g.mtime)}
                    subtitle={g.name}
                    subtitleMono
                    size={g.size}
                    backupDbType={g.dbType}
                    currentDbType={currentDbType}
                    downloadUrl={g.downloadUrl}
                    onDownload={onDownloadHistory}
                    onRestore={() => {
                      onClose();
                      onRestoreFromBackup("backup", g.name);
                    }}
                    badges={
                      <>
                        {ge ? <Badge>本地</Badge> : null}
                        {w ? <Badge tone="accent">WebDAV</Badge> : null}
                      </>
                    }
                    extraActions={
                      <>
                        {W ? (
                          <IconButton
                            icon="cloud-upload"
                            label="同步到 WebDAV"
                            disabled={disabled}
                            onClick={() => void _(g.name)}
                          />
                        ) : null}
                        <IconButton
                          icon="delete"
                          label="删除"
                          tone="danger"
                          disabled={disabled}
                          onClick={() => void le(g.name)}
                        />
                      </>
                    }
                    key={g.name}
                  />
                );
              })}
            </div>
          )}
        </section>
        <section className="flex flex-col gap-2 min-w-0">
          <h3 className="m-0 text-sm font-semibold text-theme-main">升级与操作前的保护副本</h3>
          <p className="text-xs text-theme-secondary">
            {"自动保留最多 "}
            {protection?.limit || 3}
            {" 份，仅存于本机"}
          </p>
          {fe ? <Banner tone="warning">{fe}</Banner> : null}
          {he.length === 0 ? (
            <EmptyState kind="empty" title="暂无保护副本" size="compact" />
          ) : (
            <div className="st-category-list">
              {he.map((g) => (
                <BackupRow
                  timeText={formatShortDateTime(Number(g.createdAt || 0) * 1000)}
                  subtitle={ve(g)}
                  size={g.size}
                  backupDbType={g.dbType || (g.format === "sql" ? "postgresql" : "sqlite")}
                  currentDbType={currentDbType}
                  downloadUrl={g.downloadUrl}
                  onDownload={onDownloadHistory}
                  onRestore={() => {
                    onClose();
                    onRestoreFromBackup("protection", g.name);
                  }}
                  badges={
                    <Badge tone={g.category === "pre-upgrade" ? "accent" : "neutral"}>
                      {g.category === "pre-upgrade" ? "升级前" : "操作前"}
                    </Badge>
                  }
                  key={g.name}
                />
              ))}
            </div>
          )}
        </section>
        <section className="flex flex-col gap-2 min-w-0">
          <h3 className="m-0 text-sm font-semibold text-theme-main">下载与上传恢复</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon="download" onClick={() => void onDownloadCurrent("gz")}>
              压缩备份
            </Button>
            <Button size="sm" icon="download" onClick={() => void onDownloadCurrent("full")}>
              完整备份
            </Button>
            {liteSupported ? (
              <Button
                size="sm"
                icon="database-minus"
                tooltip="清空监控数据，仅保留表结构与业务配置"
                onClick={() => void onDownloadCurrent("lite")}
              >
                轻量备份
              </Button>
            ) : null}
            <Button
              size="sm"
              icon="upload"
              onClick={() => {
                onClose();
                onStartUploadRestore();
              }}
            >
              {currentDbType === "postgresql" ? "恢复 PostgreSQL 备份" : "上传备份恢复"}
            </Button>
          </div>
          <p className="text-xs text-theme-secondary">
            下载仅保存到浏览器；写入备份列表或同步 WebDAV 使用「立即备份」
          </p>
        </section>
      </div>
    </Drawer>
  );
}
function retentionField(domain, key, a, min, max, unit, estimateTables, c) {
  return {
    domain,
    key,
    label: a,
    min,
    max,
    unit,
    range: c || `${min}–${max} ${unit}`,
    estimateTables,
  };
}
const RETENTION_CATEGORIES = {
  network: {
    title: "网络质量数据",
    fields: [
      retentionField(
        "tcping",
        "minute_days",
        "分钟级",
        1,
        30,
        "天",
        ["tcping_m"],
        "网络质量图表的最高精度 · 1–30 天",
      ),
      retentionField(
        "tcping",
        "minute_5m_days",
        "5 分钟级",
        7,
        60,
        "天",
        ["tcping_5m"],
        "近两周走势 · 7–60 天",
      ),
      retentionField("tcping", "hour_days", "小时级", 7, 365, "天", ["tcping_h"], "近一个月走势 · 7–365 天"),
      retentionField("tcping", "day_days", "日级", 30, 365, "天", ["tcping_d"], "长期走势 · 30–365 天"),
      retentionField(
        "tcping",
        "month_days",
        "月级",
        365,
        1095,
        "天",
        ["tcping_month"],
        "按月对比 · 365–1095 天",
      ),
    ],
  },
  tasks: {
    title: "节点任务数据",
    fields: [
      retentionField(
        "agentTasks",
        "agent_task_raw_hours",
        "原始结果",
        1,
        24,
        "小时",
        ["agent_task_results", "agent_tasks"],
        "单次任务明细，用于排查 · 1–24 小时",
      ),
      retentionField(
        "agentTasks",
        "agent_task_rollup_days",
        "小时汇总",
        1,
        30,
        "天",
        ["agent_task_results_rollup_h", "agent_tasks_rollup_h", "agent_task_result_dedup"],
        "成功率与趋势统计 · 1–30 天",
      ),
    ],
  },
  load: {
    title: "负载监控数据",
    fields: [
      retentionField(
        "load",
        "load_archive_hours",
        "实时数据",
        1,
        168,
        "小时",
        ["load_archive"],
        "节点详情实时曲线 · 1–168 小时",
      ),
      retentionField("load", "load_minute_days", "分钟级", 1, 30, "天", ["load_m"], "近期负载曲线 · 1–30 天"),
      retentionField("load", "load_hour_days", "小时级", 7, 365, "天", ["load_h"], "长期负载趋势 · 7–365 天"),
    ],
  },
  logs: {
    title: "审计与通知日志",
    fields: [
      retentionField(
        "audit",
        "audit_log_days",
        "审计日志",
        7,
        365,
        "天",
        undefined,
        "登录与配置变更记录 · 7–365 天",
      ),
      retentionField("notificationLogs", "notification_event_days", "告警事件", 7, 365, "天"),
      retentionField("notificationLogs", "notification_delivery_days", "通知投递记录", 7, 365, "天"),
      retentionField("notificationLogs", "email_log_days", "邮件发送记录", 7, 365, "天"),
      retentionField("notificationLogs", "webhook_log_days", "Webhook 发送记录", 7, 365, "天"),
      retentionField("ipQuality", "ip_quality_days", "IP 质量报告", 7, 365, "天"),
    ],
  },
  history: {
    title: "状态事件与磁盘历史",
    fields: [
      retentionField(
        "statusEvents",
        "status_event_days",
        "在线状态事件保留",
        0,
        3650,
        "天",
        undefined,
        "1–3650 天，0 表示永久",
      ),
    ],
  },
};
function RetentionDrawer({ category, status, onSaved, onStartTcpingFill, onClose }) {
  const [l, d] = useState({});
  const c = category ? RETENTION_CATEGORIES[category] : null;
  const m = !!status?.retentionDomains;
  const p = useDrawerForm(
    !!(category && c),
    m,
    () => {
      const status_retentionDomains = status.retentionDomains;
      const L = {};
      const T = {};
      for (const u of c.fields) {
        const I = (status_retentionDomains[u.domain] || {})[u.key];
        L[u.key] = I != null ? String(I) : "";
        if (Number.isFinite(Number(I))) {
          T[u.key] = Number(I);
        }
      }
      d(T);
      return L;
    },
    {},
    {
      seedKey: category || "",
    },
  );
  const { saving, run } = p;
  const S = useMemo(
    () =>
      (category &&
        status?.storageCategories &&
        status.storageCategories.categories.find((f) => f.id === category)) ||
      null,
    [category, status],
  );
  const E = useMemo(() => {
    if (!S || !c) {
      return "";
    }
    let f = 0;
    let L = false;
    for (const u of c.fields) {
      if (!u.estimateTables?.length) {
        continue;
      }
      const P = l[u.key];
      const I = Number(p.draft[u.key]);
      if (P === undefined || !Number.isFinite(P) || P <= 0 || !Number.isFinite(I) || I <= 0) {
        continue;
      }
      L = true;
      const te = u.estimateTables.reduce(
        (acc, estimateTable) => acc + (Number(S.tables?.[estimateTable]) || 0),
        0,
      );
      f += te * (I / P - 1);
    }
    if (!L || Math.abs(f) < 0.5 * 1024 * 1024) {
      return "";
    }
    const T = Math.max(0, S.sizeBytes + f);
    return `预计占用 ${formatSize(S.sizeBytes)} → 约 ${formatSize(T)}（${f < 0 ? "减少" : "增加"} ${formatSize(Math.abs(f))}）`;
  }, [S, c, l, p.draft]);
  if (!category || !c) {
    return null;
  }
  const v = status?.recommendationDomains?.tcping || status?.recommendation || null;
  const M = () => {
    if (!v) {
      n_2("未获取到推荐策略", "warning");
      return;
    }
    const f = {};
    for (const [L, T] of Object.entries(v)) {
      if (T !== undefined) {
        f[L] = String(T);
      }
    }
    p.patch(f);
    n_2("已填入推荐值，保存后生效", "info");
  };
  const onSubmit = async (f) => {
    f.preventDefault();
    const L = {};
    for (const u of c.fields) {
      const P = Number(p.draft[u.key]);
      if (!Number.isSafeInteger(P) || P < u.min || P > u.max) {
        n_2(`${u.label}需填写 ${u.min}–${u.max} 的整数`, "warning");
        return;
      }
      if (!L[u.domain]) {
        L[u.domain] = {};
      }
      L[u.domain][u.key] = P;
    }
    if (
      (
        await run(() => saveRetention(L), {
          action: "保存保留策略",
          method: "PUT",
          successMessage: "已更新保留策略",
        })
      ).ok
    ) {
      p.reset({
        ...p.draft,
      });
      await onSaved();
      onClose();
    }
  };
  return (
    <Drawer
      open
      title={c.title}
      description={S ? `当前占用 ${formatSize(S.sizeBytes)}` : undefined}
      size="normal"
      busy={saving}
      dirty={p.isDirty}
      onClose={onClose}
      footer={
        <FormDrawerFooter
          onCancel={onClose}
          formId="st-retention-form"
          submitLabel="保存"
          submittingLabel="保存中…"
          busy={saving}
          submitDisabled={!m}
        />
      }
    >
      <form id="st-retention-form" className="admin-form-stack" onSubmit={onSubmit}>
        {category === "network" && v ? (
          <Banner
            tone="info"
            actions={
              <Button size="sm" onClick={M}>
                填入推荐值
              </Button>
            }
          >
            {Number.isFinite(status?.serverCount) ? `按 ${status?.serverCount} 台节点推荐：` : "推荐："}
            {"分钟 "}
            {v.minute_days}
            {"d / 5分 "}
            {v.minute_5m_days}d / 小时 {v.hour_days}
            {"d / 日 "}
            {v.day_days}
            {"d / 月 "}
            {v.month_days}d
          </Banner>
        ) : null}
        <div className="surface-tile p-3.5 admin-form-stack">
          {c.fields.map((f) => (
            <div className="flex items-center justify-between gap-3 min-w-0" key={f.key}>
              <label htmlFor={`st-ret-${f.key}`} className="min-w-0 flex-1">
                <span className="block text-sm text-theme-main">{f.label}</span>
                <span className="block text-xs text-theme-secondary">{f.range}</span>
              </label>
              <div className="inline-flex items-center gap-2 shrink-0">
                <NumberInput
                  id={`st-ret-${f.key}`}
                  short
                  min={f.min}
                  max={f.max}
                  required
                  value={p.draft[f.key] ?? ""}
                  onChange={(L) => p.setField(f.key, L.target.value)}
                />
                <span className="text-xs text-theme-secondary">{f.unit}</span>
              </div>
            </div>
          ))}
        </div>
        {category === "history" ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-theme-secondary">
              掉线、恢复和重启记录用于时间线、在线率、节点图表
              与运行周报。永久保留时，系统不会按时间删除这些记录。
            </p>
            <div className="flex justify-end">
              <Button size="sm" onClick={() => p.setField("status_event_days", "0")}>
                永久保留
              </Button>
            </div>
          </div>
        ) : null}
        {category === "network" ? (
          <div className="flex items-center justify-between flex-wrap gap-2 pt-3 border-t border-theme-light">
            <span className="text-xs text-theme-secondary">5 分钟或小时数据有缺口时，可用分钟级补齐</span>
            <Button
              variant="ghost"
              size="sm"
              icon="wand"
              onClick={() => {
                onClose();
                onStartTcpingFill();
              }}
            >
              补齐缺口
            </Button>
          </div>
        ) : null}
        {E ? <p className="text-xs text-theme-secondary">{E}</p> : null}
        <p className="text-xs text-theme-secondary">
          缩短保留时长后，超出范围的数据将在下次自动清理时删除且无法恢复
        </p>
      </form>
    </Drawer>
  );
}
function cleanupModeLabel(mode) {
  switch (mode) {
    case "dry-run":
      return "预估可清理量";
    case "optimize-only":
      return "压缩数据库";
    case "checkpoint":
      return "回收临时文件空间";
    default:
      return "按保留策略清理";
  }
}
function CleanupProgress({ state }) {
  if (state.status === "idle") {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      {state.status === "failed" ? (
        <Banner tone="danger">{state.text}</Banner>
      ) : (
        <div className="inline-flex items-center gap-2 text-xs text-theme-main">
          {state.status === "running" ? <I_2 name="loading" size="sm" spin tone="accent" /> : null}
          {state.status === "completed" ? <I_2 name="success" size="sm" tone="success" /> : null}
          <span>{state.text}</span>
        </div>
      )}
      {state.items.length > 0 ? (
        <details className="text-xs text-theme-secondary">
          <summary className="cursor-pointer">查看明细</summary>
          <ul className="mt-2 p-0 list-none flex flex-col gap-1">
            {state.items.map((n) => (
              <li className="flex items-center justify-between gap-2" key={n.name}>
                <span>{n.name}</span>
                <span className="tabular-nums">
                  {n.bytesKnown ? `约 ${formatSize(n.bytes)} · ` : ""}
                  {n.count.toLocaleString("zh-CN")}
                  {" 条"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
function MaintenanceDrawer({ open, capabilities, status, history, onAskConfirm, onRefresh, onClose }) {
  const [c, m] = useState({
    status: "idle",
    text: "",
    items: [],
  });
  const [p, b] = useState({
    status: "idle",
    text: "",
    items: [],
  });
  const [$, S] = useState(null);
  const [E, v] = useState(null);
  const [resetKey, h] = useState(0);
  const f = useRef(false);
  const L = useTimers();
  useEffect(() => {
    if (!open) {
      f.current = false;
      return;
    }
    if (!f.current) {
      f.current = true;
      h((C) => C + 1);
    }
  }, [open]);
  const T = useMemo(() => {
    const map = new Map();
    for (const F of status?.storageCategories?.categories || []) {
      for (const [H, ie] of Object.entries(F.tables || {})) {
        map.set(H, Number(ie) || 0);
      }
    }
    return map;
  }, [status]);
  const u = (C, F, H) => {
    const ie = Date.now();
    const K = F === "dryRun" ? "预估可清理量" : F === "optimize" ? "压缩数据库" : "按保留策略清理";
    const ce = F === "dryRun" ? "正在统计" : F === "optimize" ? "正在压缩" : "正在清理";
    L.start(F === "optimize" ? "optimize" : "cleanup", {
      intervalMs: 2500,
      maxConsecutiveErrors: 3,
      tick: async (D) => {
        const X = await fetchStorageJob(C);
        if (!D()) {
          return true;
        }
        const le = parseCleanupPreview(X.output || "", T);
        if (X.status === "running" || X.status === "queued") {
          const R = Math.max(0, Math.round((Date.now() - ie) / 1000));
          const ve = X.status === "queued" ? "排队中" : `${ce}${le.step ? `：${le.step}` : "…"}`;
          H({
            status: "running",
            text: `${ve} · 耗时 ${R} 秒`,
            items: [],
          });
          return false;
        }
        if (X.status !== "completed") {
          const R =
            String(X.errorOutput || "")
              .trim()
              .split(
                `
`,
              )
              .filter(Boolean)
              .pop() || "未返回原因";
          H({
            status: "failed",
            text: `${K}失败：${R}`,
            items: [],
          });
          n_2(`${K}失败`, "error");
          return true;
        }
        let _ = `${K}已完成`;
        if (F === "dryRun") {
          const R = le.candidates ?? le.items.reduce((acc, item) => acc + item.count, 0);
          _ =
            R <= 0
              ? "无超出保留时长的数据"
              : le.bytes !== null
                ? `预计可释放约 ${formatSize(le.bytes)}（${R.toLocaleString("zh-CN")} 条）`
                : `预计可清理 ${R.toLocaleString("zh-CN")} 条`;
        } else if (F === "optimize") {
          _ = le.space ? `压缩完成：${le.space}` : "压缩完成";
        } else {
          const R = le.deleted ?? 0;
          _ =
            R <= 0
              ? le.space
                ? `无过期数据；数据库 ${le.space}`
                : "无超出保留时长的数据"
              : le.space
                ? `数据库 ${le.space}（清理 ${R.toLocaleString("zh-CN")} 条）`
                : `已清理 ${R.toLocaleString("zh-CN")} 条过期数据`;
        }
        H({
          status: "completed",
          text: _,
          items: le.items,
        });
        n_2(_, "success");
        await onRefresh();
        return true;
      },
      onErrorStop: (D) => {
        const X = readErrorMessage(D, "任务状态");
        H({
          status: "failed",
          text: X,
          items: [],
        });
        n_2(X, "error");
      },
    });
  };
  const P = async (C, F, H, ie, K) => {
    if (!(K && !(await onAskConfirm(K)))) {
      ie({
        status: "running",
        text: "正在启动…",
        items: [],
      });
      try {
        const ce = await H();
        const D = ce.jobId || ce.id || "";
        if (D) {
          u(D, C, ie);
        }
      } catch (error) {
        const D = d_1(error, F, {
          method: "POST",
        });
        ie({
          status: "failed",
          text: D.message || "启动失败",
          items: [],
        });
      }
    }
  };
  const I = (C) =>
    P(
      C ? "dryRun" : "cleanup",
      C ? "预估清理量" : "执行清理",
      () => runCleanup(C),
      m,
      C
        ? undefined
        : {
            title: "按保留策略清理",
            message: "将删除超出保留时长的数据并压缩数据库，删除后无法恢复。",
            confirmLabel: "立即清理",
            tone: "danger",
          },
    );
  const te = () =>
    P("optimize", "压缩数据库", () => optimizeDatabase(), b, {
      title: "压缩数据库",
      message: "不删除数据，仅回收已删除数据占用的磁盘空间。数据量大时期间响应可能变慢，并需临时空闲磁盘。",
      confirmLabel: "开始压缩",
      tone: "primary",
    });
  const G = async () => {
    S("checkpoint");
    if (
      (
        await runWithToast(() => checkpointDatabase(), {
          action: "回收临时文件空间",
          successMessage: "已回收临时文件空间",
        })
      ).ok
    ) {
      await onRefresh();
    }
    S(null);
  };
  const Y = async () => {
    if (
      !(await onAskConfirm({
        title: "清理过期系统记录",
        message: "将清理过期限速记录、过期审计日志及 90 天前已撤销的 API 令牌记录，清理后无法恢复。",
        confirmLabel: "立即清理",
        tone: "danger",
      }))
    ) {
      return;
    }
    S("expired");
    const F = await runWithToast(() => cleanupExpired(), {
      action: "清理过期系统记录",
    });
    if (F.ok) {
      n_2(F.value.message, "success");
    }
    S(null);
  };
  const Z = async () => {
    S("health");
    const C = await runWithToast(() => fetchConfigHealth(), {
      action: "健康诊断",
      method: "GET",
    });
    if (C.ok) {
      v(C.value);
    }
    S(null);
  };
  const A = capabilities?.capabilities?.vacuum !== false;
  const q = capabilities?.capabilities?.wal_checkpoint === true;
  const J = E?.security?.checks ? Object.entries(E.security.checks) : [];
  return (
    <Drawer open={open} title="清理、优化与诊断" size="normal" onClose={onClose}>
      <div className="admin-form-stack">
        <section className="surface-tile p-3.5 flex flex-col gap-2">
          <div className="text-sm font-semibold text-theme-main">按保留策略清理</div>
          <p className="text-xs text-theme-secondary">删除超出保留时长的数据并压缩数据库，删除后无法恢复</p>
          <div className="admin-dialog-actions">
            <Button variant="ghost" size="sm" disabled={c.status === "running"} onClick={() => void I(true)}>
              预估可清理量
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon="eraser"
              disabled={c.status === "running"}
              onClick={() => void I(false)}
            >
              立即清理
            </Button>
          </div>
          <CleanupProgress state={c} />
        </section>
        <section className="surface-tile p-3.5 flex flex-col gap-2">
          <div className="text-sm font-semibold text-theme-main">压缩数据库</div>
          <p className="text-xs text-theme-secondary">
            回收已删除数据占用的磁盘空间；数据量大时耗时较长，需预留空闲磁盘
          </p>
          <div className="admin-dialog-actions">
            {q ? (
              <Button size="sm" loading={$ === "checkpoint"} onClick={() => void G()}>
                {$ === "checkpoint" ? "执行中…" : "回收 WAL 空间"}
              </Button>
            ) : null}
            <Button
              size="sm"
              icon="database-cog"
              disabled={!A || p.status === "running"}
              tooltip={A ? undefined : "仅 SQLite 支持 VACUUM 压缩"}
              onClick={() => void te()}
            >
              开始压缩
            </Button>
          </div>
          <CleanupProgress state={p} />
        </section>
        <section className="surface-tile p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-sm font-semibold text-theme-main">系统记录清理与健康诊断</span>
            <div className="inline-flex items-center gap-2">
              <Button size="sm" loading={$ === "expired"} onClick={() => void Y()}>
                {$ === "expired" ? "清理中…" : "清理过期记录"}
              </Button>
              <Button size="sm" icon="stethoscope" loading={$ === "health"} onClick={() => void Z()}>
                {$ === "health" ? "检查中…" : "健康诊断"}
              </Button>
            </div>
          </div>
          {J.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {J.map(([C, F]) => {
                const H = F.secure !== false && F.valid !== false;
                return (
                  <div className="flex items-center justify-between gap-2 text-xs" key={C}>
                    <span className="admin-mono text-theme-secondary">{C}</span>
                    <Badge tone={H ? "success" : "warning"}>{F.message || (H ? "正常" : "异常")}</Badge>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
        <Collapsible
          title="最近维护记录"
          summaryRight={`${history.length} 条`}
          defaultOpen={history.length > 0}
          resetKey={resetKey}
        >
          {history.length === 0 ? (
            <div className="text-xs text-theme-secondary">暂无维护记录</div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {history.slice(0, 8).map((C, F) => {
                const H = C.timestamp ? formatDateTime(C.timestamp) : C.time || "-";
                const ie =
                  typeof C.freedMb === "number" && C.freedMb > 0 ? `回收 ${C.freedMb.toFixed(1)} MB` : "";
                const ce =
                  [Number(C.deleted) > 0 ? `删除 ${Number(C.deleted).toLocaleString("zh-CN")} 条` : "", ie]
                    .filter(Boolean)
                    .join("，") || "无变化";
                return (
                  <div className="flex items-center justify-between gap-2 text-xs" key={`${H}-${F}`}>
                    <span>
                      {H}
                      {" · "}
                      {cleanupModeLabel(C.mode)}
                    </span>
                    <span className="text-theme-secondary tabular-nums">{ce}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Collapsible>
      </div>
    </Drawer>
  );
}
const STORAGE_CATEGORIES = {
  network: {
    label: "网络质量数据",
    icon: "network-quality",
    editable: "network",
  },
  tasks: {
    label: "节点任务数据",
    icon: "checklist",
    editable: "tasks",
  },
  load: {
    label: "负载监控数据",
    icon: "load",
    editable: "load",
  },
  probes: {
    label: "主动探测与路由数据",
    icon: "route",
    readonlyNote: "随探测任务配置自动清理",
  },
  logs: {
    label: "审计与通知日志",
    icon: "file-text",
    editable: "logs",
  },
  history: {
    label: "状态事件与磁盘历史",
    icon: "history",
    editable: "history",
  },
};
function StorageSection({
  capabilities,
  postgresStatus,
  storageStatus,
  storageLoading = false,
  thresholds,
  history,
  backups,
  webdavRuntime,
  backupsError,
  backupTask,
  backupTaskError,
  keepCount,
  creatingBackup,
  onRetryStorage,
  onCreateBackup,
  onOpenDbSwitch,
  onOpenBackups,
  onOpenMaintenance,
  onOpenRetention,
  onStartUploadRestore,
  onOpenSchedule,
}) {
  const I = thresholds?.warningThresholdMb ?? storageStatus?.warningThresholdMb ?? 0;
  const te = Number(I || 0) * 1048576;
  const G = Number(storageStatus?.dbSizeBytes ?? 0);
  const Y = te > 0 ? (G / te) * 100 : 0;
  const tone = Y >= 100 ? "danger" : Y >= 80 ? "warning" : storageStatus ? "success" : "neutral";
  const A = Y >= 100 ? "超出告警线" : Y >= 80 ? "接近告警线" : storageStatus ? "正常" : "读取中";
  const q = useMemo(() => {
    if (storageStatus?.growthPerDayMb == null) {
      return "";
    }
    const y = Number(storageStatus.growthPerDayMb);
    if (Number.isFinite(y)) {
      if (y < -1) {
        return "趋势：下降";
      }
      if (y > 1) {
        return `趋势：每日增长约 ${y.toFixed(0)} MB`;
      }
      return "趋势：平稳";
    }
    return "";
  }, [storageStatus?.growthPerDayMb]);
  const J = useMemo(() => {
    if (!storageStatus && !thresholds) {
      return "容量告警：读取中";
    }
    const y = `超过 ${formatSize(te)}${thresholds?.growthWarningMbPerDay ? ` 或单日增长超过 ${thresholds.growthWarningMbPerDay} MB` : ""}`;
    const k = Number(thresholds?.warningCooldownMinutes);
    const ne = Number.isFinite(k) && k > 0 ? (k % 60 === 0 ? `间隔 ${k / 60} 小时` : `间隔 ${k} 分钟`) : "";
    return `容量告警：${y}${ne ? ` · ${ne}` : ""}`;
  }, [storageStatus, thresholds, te]);
  const C =
    capabilities?.type || postgresStatus?.switch_guide?.currentMode || storageStatus?.storageBackend || "";
  const F = !!postgresStatus?.switch_guide?.envControlled;
  const H = C === "postgresql" ? "PostgreSQL（独立服务）" : C ? "SQLite（本地文件）" : "读取中";
  const ie = useMemo(() => history.find((y) => y && y.mode !== "dry-run") || null, [history]);
  const K = useMemo(() => {
    if (!ie) {
      return "上次清理：暂无记录";
    }
    const y = Number(ie.freedMb);
    const k = Number.isFinite(y) && y > 0 ? ` · 释放 ${formatSize(y * 1048576)}` : "";
    return `上次${ie.mode === "optimize-only" ? "压缩" : "清理"}：${formatDateTime(ie.timestamp)}${k}`;
  }, [ie, 1048576]);
  const ce = backups[0] || null;
  const D = useMemo(() => backups.filter((y) => y.storage?.local), [backups]);
  const X = useMemo(() => D.reduce((acc, item) => acc + (Number(item.size) || 0), 0), [D]);
  const le = keepCount !== null && D.length > keepCount;
  const _ = useMemo(() => webdavStatus(webdavRuntime, backups), [webdavRuntime, backups]);
  const R = useMemo(() => {
    if (backupsError || backupTaskError) {
      return {
        tone: "danger",
        text: "读取失败",
      };
    }
    if (backupTask === undefined) {
      return {
        tone: "neutral",
        text: "读取中",
      };
    }
    if (!backupTask || !backupTask.enabled) {
      return {
        tone: "neutral",
        text: "未启用自动备份",
      };
    }
    if (backupTask.lastStatus === "failed") {
      return {
        tone: "danger",
        text: "上次备份失败",
      };
    }
    if (_.key === "error" || _.key === "unsynced") {
      return {
        tone: "warning",
        text: "远程同步异常",
      };
    }
    return {
      tone: "success",
      text: "自动备份正常",
    };
  }, [backupsError, backupTaskError, backupTask, _.key]);
  const ve = useMemo(() => {
    if (backupTaskError) {
      return "自动备份：读取失败";
    }
    if (backupTask === undefined) {
      return "自动备份：读取中";
    }
    if (!backupTask || !backupTask.enabled) {
      return "自动备份：未启用";
    }
    const y = String(backupTask.cronExpr || "").match(/^(\d+) (\d+) \* \* \*$/);
    const k = y ? `每天 ${y[2].padStart(2, "0")}:${y[1].padStart(2, "0")}` : "按计划执行";
    const ne =
      backupTask.params?.retention?.mode === "count"
        ? ` · 保留 ${backupTask.params.retention.keepCount} 份`
        : "";
    const pe = backupTask.params?.syncWebDav ? " · 同步 WebDAV" : "";
    return `自动备份：${k}${ne}${pe}`;
  }, [backupTask, backupTaskError]);
  const he = (y) => {
    const k = storageStatus?.retentionDomains || {};
    if (y === "network" && k.tcping) {
      const ne = k.tcping;
      return `分钟 ${formatDays(ne.minute_days)} · 5分 ${formatDays(ne.minute_5m_days)} · 小时 ${formatDays(ne.hour_days)} · 日 ${formatDays(ne.day_days)} · 月 ${formatDays(ne.month_days)}`;
    }
    if (y === "tasks" && k.agentTasks) {
      return `原始结果 ${k.agentTasks.agent_task_raw_hours} 小时 · 小时汇总 ${formatDays(k.agentTasks.agent_task_rollup_days)}`;
    }
    if (y === "load" && k.load) {
      return `实时 ${k.load.load_archive_hours} 小时 · 分钟 ${formatDays(k.load.load_minute_days)} · 小时 ${formatDays(k.load.load_hour_days)}`;
    }
    if (y === "logs") {
      return `审计 ${formatDays(k.audit?.audit_log_days)} · 告警 ${formatDays(k.notificationLogs?.notification_event_days)} · 发送记录 ${formatDays(k.notificationLogs?.webhook_log_days)}`;
    }
    if (y === "history") {
      const ne = k.statusEvents?.status_event_days;
      return `状态事件 ${ne === 0 ? "永久保留" : formatDays(ne)} · 磁盘小时级 30 天`;
    }
    return STORAGE_CATEGORIES[y]?.readonlyNote || "";
  };
  const fe = storageStatus?.storageCategories || null;
  const g = fe?.totalBytes || 0;
  const ge = fe && g > 0 ? (fe.otherBytes / g) * 100 : 0;
  const w = useEmerge(storageLoading);
  const W = backupTask === undefined && !backupsError && !backupTaskError && backups.length === 0;
  const ee = useEmerge(W);
  return (
    <div className="flex flex-col gap-6 min-w-0">
      <SettingsSection title="容量与备份">
        <SettingsGrid columns={2}>
          <div className="admin-sg-cell st-db-overview-cell" aria-busy={storageLoading || undefined}>
            <div className="flex flex-col gap-3 h-full">
              <div className="flex items-center justify-between flex-wrap gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="text-xs text-theme-secondary">数据库占用</div>
                  <div className="flex items-baseline flex-wrap gap-2 mt-0.5">
                    {storageLoading ? (
                      <span className="ds-skel-inline inline-block w-24 h-7" aria-hidden="true" />
                    ) : (
                      <span
                        className={`text-2xl font-semibold leading-tight text-theme-main tabular-nums${w ? " ds-value-emerge" : ""}`}
                      >
                        {storageStatus?.dbSizeBytes != null ? formatSize(storageStatus.dbSizeBytes) : "--"}
                      </span>
                    )}
                    {!storageLoading && q ? (
                      <span className={`text-xs text-theme-secondary${w ? " ds-value-emerge" : ""}`}>
                        {q}
                      </span>
                    ) : null}
                  </div>
                </div>
                {storageLoading ? (
                  <span className="ds-skel-inline w-14 h-5" data-shape="pill" aria-hidden="true" />
                ) : (
                  <span className={w ? "ds-value-emerge" : undefined}>
                    <Badge tone={tone} dot>
                      {A}
                    </Badge>
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1.5 min-w-0 text-xs text-theme-secondary">
                <ProgressBar percent={storageLoading ? 0 : Math.max(1, Y)} tone={tone} />
                <div className="flex items-center justify-between flex-wrap gap-2">
                  {storageLoading ? (
                    <span className="ds-skel-inline admin-sg-skel-desc" aria-hidden="true" />
                  ) : (
                    <span className={w ? "ds-value-emerge" : undefined}>{J}</span>
                  )}
                  <a
                    href="/admin/notification#tasks/builtin/system-notice"
                    className="text-link font-medium"
                    data-tooltip="容量告警在通知管理的「系统提醒」里设置"
                    onClick={(y) => {
                      y.preventDefault();
                      navigate("/admin/notification#tasks/builtin/system-notice");
                    }}
                  >
                    在通知管理设置
                  </a>
                </div>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span>
                    数据库引擎：
                    {storageLoading && !C ? (
                      <span className="ds-skel-inline w-24 h-3" aria-hidden="true" />
                    ) : (
                      <span className={w ? "ds-value-emerge" : undefined}>
                        {H}
                        {F ? " · DB_TYPE 指定" : ""}
                      </span>
                    )}
                  </span>
                  <Button variant="ghost" size="sm" onClick={onOpenDbSwitch}>
                    {F ? "查看说明" : "切换数据库"}
                  </Button>
                </div>
              </div>
              <div className="st-summary-foot">
                <span className="text-xs text-theme-secondary">{K}</span>
                <Button size="sm" icon="eraser" onClick={onOpenMaintenance}>
                  清理与优化
                </Button>
              </div>
            </div>
          </div>
          <div className="admin-sg-cell st-db-overview-cell" aria-busy={W || undefined}>
            <div className="flex flex-col gap-3 h-full">
              <div className="flex items-center justify-between flex-wrap gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="text-xs text-theme-secondary">最近备份</div>
                  <div className="flex items-baseline flex-wrap gap-2 mt-0.5">
                    {W ? (
                      <span className="ds-skel-inline inline-block w-28 h-7" aria-hidden="true" />
                    ) : (
                      <span
                        className={`text-2xl font-semibold leading-tight text-theme-main tabular-nums${ee ? " ds-value-emerge" : ""}`}
                      >
                        {ce ? formatDateTime(ce.mtime) : "暂无"}
                      </span>
                    )}
                    {!W && ce ? (
                      <span className={`text-xs text-theme-secondary${ee ? " ds-value-emerge" : ""}`}>
                        {formatSize(ce.size)}
                        {" ·"} {ce.storage?.webdav ? "已同步 WebDAV" : "仅本地"}
                      </span>
                    ) : null}
                  </div>
                </div>
                {W ? (
                  <span className="ds-skel-inline w-20 h-5" data-shape="pill" aria-hidden="true" />
                ) : (
                  <span className={ee ? "ds-value-emerge" : undefined}>
                    <Badge tone={R.tone} dot>
                      {R.text}
                    </Badge>
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1.5 min-w-0 text-xs text-theme-secondary">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  {W ? (
                    <span className="ds-skel-inline admin-sg-skel-desc" aria-hidden="true" />
                  ) : (
                    <span className={ee ? "ds-value-emerge" : undefined}>{ve}</span>
                  )}
                  <Button variant="ghost" size="sm" onClick={onOpenSchedule}>
                    修改计划
                  </Button>
                </div>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span>远程副本（WebDAV）：{_.summary}</span>
                  <Button variant="ghost" size="sm" onClick={() => onOpenBackups(true)}>
                    设置
                  </Button>
                </div>
                {_.key === "error" && _.errorDetail ? (
                  <div
                    className="text-theme-error break-words"
                    data-webdav-error="true"
                    title={_.errorDetail}
                  >
                    {_.errorDetail}
                  </div>
                ) : null}
                {le ? (
                  <div className="text-theme-warning">
                    {"本机共 "}
                    {D.length}
                    {" 份备份（"}
                    {formatSize(X)}），超出保留份数需手动清理
                  </div>
                ) : null}
              </div>
              <div className="st-summary-foot justify-end">
                <Button variant="ghost" size="sm" onClick={() => onOpenBackups(false)}>
                  备份管理（{backups.length}）
                </Button>
                <Button size="sm" icon="history" onClick={onStartUploadRestore}>
                  恢复
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  icon="backup"
                  loading={creatingBackup}
                  onClick={onCreateBackup}
                >
                  {creatingBackup ? "备份中…" : "立即备份"}
                </Button>
              </div>
            </div>
          </div>
        </SettingsGrid>
      </SettingsSection>
      <SettingsSection title="存储占用与保留策略">
        <SettingsGrid columns={1}>
          {fe ? (
            <>
              {fe.categories.map((y) => {
                const k = STORAGE_CATEGORIES[y.id] || {
                  label: y.id,
                  icon: "database",
                };
                const ne = g > 0 ? (y.sizeBytes / g) * 100 : 0;
                const pe = (
                  <>
                    <I_2 name={k.icon} size="base" tone="muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-theme-main">{k.label}</span>
                      <span
                        className={`block text-xs text-theme-secondary truncate${w ? " ds-value-emerge" : ""}`}
                      >
                        {he(y.id)}
                      </span>
                    </span>
                    <ProgressBar percent={Math.max(0.5, ne)} className="st-category-bar" />
                    <span
                      className={`text-xs text-theme-secondary tabular-nums st-category-size${w ? " ds-value-emerge" : ""}`}
                    >
                      {formatSize(y.sizeBytes)}
                    </span>
                    {k.editable ? (
                      <I_2 name="open" size="sm" tone="muted" />
                    ) : (
                      <span className="w-3.5 shrink-0" />
                    )}
                  </>
                );
                if (k.editable) {
                  const _e = k.editable;
                  return (
                    <button
                      type="button"
                      className="admin-sg-cell st-category-row is-interactive"
                      aria-label={`设置${k.label}保留时长`}
                      onClick={() => onOpenRetention(_e)}
                      key={y.id}
                    >
                      {pe}
                    </button>
                  );
                }
                return (
                  <div className="admin-sg-cell st-category-row" key={y.id}>
                    {pe}
                  </div>
                );
              })}
              <div className="admin-sg-cell st-category-row">
                <I_2 name="more" size="base" tone="muted" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-theme-main">其他数据</span>
                  <span className="block text-xs text-theme-secondary truncate">
                    节点、配置与业务数据，不自动清理
                  </span>
                </span>
                <ProgressBar percent={Math.max(0.5, ge)} className="st-category-bar" />
                <span className="text-xs text-theme-secondary tabular-nums st-category-size">
                  {formatSize(fe.otherBytes)}
                </span>
                <span className="w-3.5 shrink-0" />
              </div>
            </>
          ) : storageLoading ? (
            Object.entries(STORAGE_CATEGORIES).map(([y, k]) => (
              <div className="admin-sg-cell st-category-row" aria-busy="true" key={y}>
                <I_2 name={k.icon} size="base" tone="muted" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-theme-main">{k.label}</span>
                  <span className="block mt-1">
                    <span className="ds-skel-inline admin-sg-skel-desc" aria-hidden="true" />
                  </span>
                </span>
                <span className="ds-skel-inline st-category-bar h-2" data-shape="pill" aria-hidden="true" />
                <span className="ds-skel-inline st-category-size h-3.5" aria-hidden="true" />
                <span className="w-3.5 shrink-0" />
              </div>
            ))
          ) : (
            <div className="admin-sg-cell flex flex-col items-center gap-2 py-6 text-xs text-theme-secondary">
              {storageStatus?.tableStatsState === "pending" ? (
                <span>正在统计各表占用…</span>
              ) : (
                <>
                  <span>数据占用统计读取失败</span>
                  <Button size="sm" onClick={onRetryStorage}>
                    重试
                  </Button>
                </>
              )}
            </div>
          )}
        </SettingsGrid>
      </SettingsSection>
    </div>
  );
}
const options = [
  {
    value: "smart",
    label: "智能（推荐）",
    description: "国内先加速，海外先 GitHub，慢时自动切面板",
  },
  {
    value: "github",
    label: "只用 GitHub",
    description: "直连 GitHub，不经面板（纯内网节点不可用）",
  },
  {
    value: "panel",
    label: "只用面板",
    description: "面板缓存一次再分发，适合内网或统一出口",
  },
];
const PROXY_OPTIONS = [
  {
    label: "不使用",
    proxy: "",
  },
  {
    label: "gh-proxy",
    proxy: "https://gh-proxy.com/",
  },
  {
    label: "ghfast",
    proxy: "https://ghfast.top/",
  },
];
function toInstallSourceForm(t, n) {
  const a = t || AGENT_LATEST_URL;
  const s = proxyInfo(a);
  return {
    url: a,
    mode: n || "smart",
    followLatest: isLatestUrl(a),
    customProxySelected: s.custom,
    customPrefix: s.custom ? s.proxyUrl : "",
  };
}
function InstallSourceDrawer({
  open,
  initialUrl,
  initialMode,
  releases,
  latestUrl,
  latestTag,
  onSaved,
  onClose,
}) {
  const [m, p] = useState(null);
  const b = useDrawerForm(
    open,
    true,
    () => toInstallSourceForm(initialUrl, initialMode),
    toInstallSourceForm(initialUrl, initialMode),
    {
      onSeed: () => p(null),
    },
  );
  const { saving, run, foldSession } = b;
  const { url, mode, followLatest, customProxySelected, customPrefix } = b.draft;
  const T = useMemo(() => {
    const A = githubUrlOf(latestUrl || AGENT_LATEST_URL);
    if (!A || releases.some((q) => q.url === A)) {
      return releases;
    }
    return [
      {
        tag: latestTag || "agent-latest",
        url: A,
        alias: true,
      },
      ...releases,
    ];
  }, [releases, latestUrl, latestTag]);
  const u = useMemo(() => proxyInfo(url), [url]);
  const P = useMemo(() => {
    const A = githubUrlOf(url);
    return T.find((q) => q.url === A)?.tag || "";
  }, [url, T]);
  const I = (A) => {
    if (A) {
      const q = githubUrlOf(latestUrl || AGENT_LATEST_URL) || AGENT_LATEST_URL;
      b.patch({
        followLatest: true,
        url: proxiedUrl(q, u.proxyUrl),
      });
    } else {
      b.setField("followLatest", false);
    }
  };
  const te = (A) => {
    if (followLatest || !A) {
      return;
    }
    const q = T.find((J) => J.tag === A);
    if (q?.url) {
      b.setField("url", proxiedUrl(q.url, u.proxyUrl));
    }
  };
  const G = (proxy) => {
    p(null);
    const q = followLatest
      ? AGENT_LATEST_URL
      : normalizeGithubReleaseUrl(githubUrlOf(url)) ||
        githubUrlOf(latestUrl || AGENT_LATEST_URL) ||
        AGENT_LATEST_URL;
    b.patch({
      url: proxiedUrl(q, proxy),
      customProxySelected: false,
    });
  };
  const Y = () => {
    const customPrefix_1 = normalizeSiteUrl(customPrefix);
    if (!customPrefix_1) {
      let C = "输入有效的 HTTPS 代理根地址，例如 https://mirror.example.com:60000/";
      if (/^http:\/\//i.test(customPrefix.trim())) {
        C = "不支持 HTTP 代理，需使用 HTTPS 地址";
      } else {
        try {
          if (new URL(customPrefix.trim()).pathname !== "/") {
            C = "仅支持代理根地址，移除路径后重试";
          }
        } catch {}
      }
      p({
        text: C,
        tone: "danger",
      });
      return null;
    }
    const q = followLatest ? AGENT_LATEST_URL : normalizeGithubReleaseUrl(githubUrlOf(url));
    if (!q) {
      p({
        text: "先选择版本或修正下载链接",
        tone: "danger",
      });
      return null;
    }
    const J = proxiedUrl(q, customPrefix_1);
    b.patch({
      url: J,
      customPrefix: customPrefix_1,
    });
    p({
      text: "已应用到下载链接，保存后生效",
      tone: "info",
    });
    return J;
  };
  const Z = async () => {
    let A = url;
    if (customProxySelected) {
      const C = Y();
      if (!C) {
        return;
      }
      A = C;
    }
    if (followLatest) {
      const C = proxyInfo(A);
      const F = githubUrlOf(latestUrl || AGENT_LATEST_URL) || AGENT_LATEST_URL;
      A = proxiedUrl(F, C.proxyUrl);
    }
    const q = validateDownloadUrl(A, latestUrl || AGENT_LATEST_URL);
    if (!q.ok) {
      n_2(q.message, "error");
      return;
    }
    if (
      (
        await run(
          () =>
            saveSetting({
              neko_status_url: q.value,
              agent_download_mode: mode,
            }),
          {
            action: "保存 Agent 安装源",
            successMessage: "已保存 Agent 安装源",
          },
        )
      ).ok
    ) {
      b.reset(toInstallSourceForm(q.value, mode));
      onSaved(q.value, mode);
      onClose();
    }
  };
  return (
    <Drawer
      open={open}
      title="Agent 安装源"
      busy={saving}
      dirty={b.isDirty}
      onClose={onClose}
      footer={
        <FormDrawerFooter
          onCancel={onClose}
          onSubmit={() => void Z()}
          submitLabel="保存"
          submittingLabel="保存中…"
          busy={saving}
        />
      }
    >
      <div className="admin-form-stack">
        <div className="surface-tile flex items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="text-sm font-medium text-theme-main">跟随最新版本</span>
          <Switch checked={followLatest} onChange={I} label="跟随最新版本" />
        </div>
        <FormField
          label="下载链接"
          htmlFor="st-agent-download-url"
          hint={
            followLatest
              ? "始终指向最新正式版，安装脚本按架构自动匹配文件"
              : "仅支持 GitHub Release 官方地址或 HTTPS 代理前缀"
          }
        >
          <Input
            id="st-agent-download-url"
            mono
            value={url}
            readOnly={followLatest}
            onChange={(A) => b.setField("url", A.target.value)}
            placeholder={AGENT_LATEST_URL}
          />
        </FormField>
        <FormField
          label="固定版本"
          htmlFor="st-agent-version-select"
          hint={
            followLatest
              ? "关闭「跟随最新版本」后可指定版本"
              : T.length > 1
                ? `已获取 ${releases.length} 个公开版本`
                : "可直接在上方输入完整 Release 地址"
          }
        >
          <Select
            id="st-agent-version-select"
            disabled={followLatest}
            value={P}
            placeholder="指定版本填入下载地址"
            options={[
              {
                value: "",
                label: "指定版本填入下载地址",
              },
              ...T.map((A) => ({
                value: A.tag,
                label: `${A.prerelease ? `${A.tag}（预发布）` : A.tag}${A.alias ? " · 最新正式版" : A.publishedAt ? ` · ${String(A.publishedAt).slice(0, 10)}` : ""}`,
              })),
            ]}
            onChange={te}
          />
        </FormField>
        <FormField label="下载来源">
          <ChoiceGroup
            variant="cards"
            ariaLabel="下载来源"
            value={mode}
            options={options}
            onChange={(A) => b.setField("mode", A)}
          />
        </FormField>
        <Collapsible
          title="高级：第三方加速"
          summaryRight={customProxySelected ? "自定义加速" : proxyLabel(u) || "不使用"}
          defaultOpen={customProxySelected || !!u.proxyUrl}
          resetKey={foldSession}
        >
          <p className="admin-setting-row-desc">开启后优先走加速站，慢或失败时自动回退上面的来源</p>
          <div className="flex flex-wrap items-center gap-2">
            {PROXY_OPTIONS.map((A) => (
              <Button
                size="sm"
                aria-pressed={!customProxySelected && u.proxyUrl === A.proxy}
                onClick={() => G(A.proxy)}
                key={A.label}
              >
                {A.label}
              </Button>
            ))}
            <Button
              size="sm"
              aria-pressed={customProxySelected}
              onClick={() => {
                b.setField("customProxySelected", true);
                p(null);
              }}
            >
              自定义
            </Button>
          </div>
          {customProxySelected ? (
            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="admin-inline-row">
                <Input
                  type="url"
                  mono
                  value={customPrefix}
                  onChange={(A) => {
                    b.setField("customPrefix", A.target.value);
                    p(null);
                  }}
                  placeholder="https://mirror.example.com:60000/"
                  aria-label="自定义代理地址"
                />
                <Button size="sm" onClick={() => void Y()}>
                  应用
                </Button>
              </div>
              <p className="admin-setting-row-desc">支持 HTTPS 地址和自定义端口；保存时会应用当前输入</p>
              {m ? <Banner tone={m.tone}>{m.text}</Banner> : null}
            </div>
          ) : null}
        </Collapsible>
        <div className="surface-tile px-3.5 py-2.5 flex flex-col gap-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-theme-main">
            <I_2 name="cpu" size="sm" tone="muted" />
            <span>支持系统与架构</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-theme-secondary">
            <div>系统：darwin, linux, freebsd, openbsd, netbsd, dragonfly</div>
            <div>架构：amd64, 386, arm64, arm5/6/7, mips系列, ppc64le, riscv64, s390x, universal</div>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
const DEFAULT_IP_LOCATION = {
  useCustomKey: false,
  geoPolicy: "weighted-majority",
  geoPrimaryProvider: "auto",
  ipdataKey: "",
  proxycheckKey: "",
};
function IpLocationDrawer({ open, query, onAskConfirm, onClose }) {
  const query_data = query.data;
  const [l, d] = useState({
    ipdata: false,
    proxycheck: false,
  });
  const c = useDrawerForm(
    open,
    !!query_data,
    () => ({
      useCustomKey: !!query_data?.useCustomKey,
      geoPolicy: query_data?.geoPolicy || "weighted-majority",
      geoPrimaryProvider: query_data?.geoPrimaryProvider || "auto",
      ipdataKey: "",
      proxycheckKey: "",
    }),
    DEFAULT_IP_LOCATION,
    {
      onSeed: () =>
        d({
          ipdata: false,
          proxycheck: false,
        }),
    },
  );
  const { saving, run } = c;
  const { useCustomKey, geoPolicy, geoPrimaryProvider, ipdataKey, proxycheckKey } = c.draft;
  const M = !!query_data?.providers?.ipdata?.hasApiKey;
  const h = !!query_data?.providers?.proxycheck?.hasApiKey;
  const f = async (key) => {
    const P = key === "ipdata" ? "ipdata.co" : "proxycheck.io";
    if (
      !(await onAskConfirm({
        title: "清空 API Key",
        message: `将清空 ${P} 已保存的 API Key。`,
        confirmLabel: "清空",
        tone: "danger",
      }))
    ) {
      return;
    }
    if (
      (
        await run(
          () =>
            saveIpLocation(
              key === "ipdata"
                ? {
                    ipdataApiKey: "",
                  }
                : {
                    proxycheckApiKey: "",
                  },
            ),
          {
            action: "清空 API Key",
            successMessage: `已清空 ${P} Key`,
          },
        )
      ).ok
    ) {
      await query.reload();
    }
  };
  const L = async () => {
    if (!query_data) {
      return;
    }
    const u = {
      useCustomKey,
      geoPolicy,
      geoPrimaryProvider,
    };
    if (useCustomKey) {
      if (ipdataKey.trim()) {
        u.ipdataApiKey = ipdataKey.trim();
      }
      if (proxycheckKey.trim()) {
        u.proxycheckApiKey = proxycheckKey.trim();
      }
    }
    if (
      (
        await run(() => saveIpLocation(u), {
          action: "保存 IP 归属配置",
          successMessage: "已保存 IP 归属配置",
        })
      ).ok
    ) {
      c.reset({
        useCustomKey,
        geoPolicy,
        geoPrimaryProvider,
        ipdataKey: "",
        proxycheckKey: "",
      });
      await query.reload();
      onClose();
    }
  };
  const T = [
    {
      key: "ipdata",
      label: "ipdata.co",
      inputId: "st-ip-ipdata-key",
      fieldKey: "ipdataKey",
      hasKey: M,
      emptyLabel: "未保存",
    },
    {
      key: "proxycheck",
      label: "proxycheck.io",
      inputId: "st-ip-proxycheck-key",
      fieldKey: "proxycheckKey",
      hasKey: h,
      emptyLabel: "未保存（匿名可用）",
    },
  ];
  return (
    <Drawer
      open={open}
      title="IP 归属"
      size="normal"
      busy={saving}
      dirty={c.isDirty}
      onClose={onClose}
      footer={
        <FormDrawerFooter
          onCancel={onClose}
          onSubmit={() => void L()}
          submitLabel="保存配置"
          submittingLabel="保存中…"
          busy={saving}
          submitDisabled={!query_data}
        />
      }
    >
      <QueryView query={query} errorTitle="IP 归属配置读取失败" size="compact">
        {() => (
          <div className="admin-form-stack">
            <FormField label="服务模式">
              <ChoiceGroup
                variant="cards"
                ariaLabel="服务模式"
                value={useCustomKey ? "custom" : "free"}
                options={[
                  {
                    value: "free",
                    label: "使用免费额度",
                  },
                  {
                    value: "custom",
                    label: "使用自定义 Key",
                  },
                ]}
                onChange={(u) => c.setField("useCustomKey", u === "custom")}
              />
            </FormField>
            <div className="surface-tile px-3.5 py-2.5 flex flex-col gap-2">
              {T.map((u) => (
                <div className="flex items-center justify-between gap-2 text-xs" key={u.key}>
                  <div>
                    <span className="font-medium text-theme-main">{u.label}</span>
                    <span className="text-theme-secondary">
                      {" · "}
                      {u.hasKey ? (useCustomKey ? "已保存（已启用）" : "已保存（未启用）") : u.emptyLabel}
                    </span>
                  </div>
                  {u.hasKey ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      tone="danger"
                      disabled={saving}
                      onClick={() => void f(u.key)}
                    >
                      清空 Key
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
            {useCustomKey ? (
              <div className="admin-form-stack">
                {T.map((u) => {
                  const P = l[u.key];
                  return (
                    <FormField
                      label={`${u.label} API Key`}
                      htmlFor={u.inputId}
                      hint="不回显原值，留空保持不变"
                      key={u.key}
                    >
                      <div className="admin-inline-row">
                        <Input
                          id={u.inputId}
                          type={P ? "text" : "password"}
                          mono
                          value={c.draft[u.fieldKey]}
                          autoComplete="new-password"
                          placeholder="留空不修改"
                          onChange={(I) => c.setField(u.fieldKey, I.target.value)}
                        />
                        <IconButton
                          variant="default"
                          size="md"
                          icon={P ? "hide-password" : "show-password"}
                          label={P ? "隐藏密钥" : "显示密钥"}
                          onClick={() =>
                            d((I) => ({
                              ...I,
                              [u.key]: !I[u.key],
                            }))
                          }
                        />
                      </div>
                    </FormField>
                  );
                })}
              </div>
            ) : null}
            <div className="admin-form-grid">
              <FormField label="聚合策略" htmlFor="st-ip-geo-policy">
                <Select
                  id="st-ip-geo-policy"
                  value={geoPolicy}
                  options={[
                    {
                      value: "weighted-majority",
                      label: "多数一致（默认）",
                    },
                    {
                      value: "prefer-primary",
                      label: "主源优先",
                    },
                    {
                      value: "strict-primary",
                      label: "严格主源",
                    },
                  ]}
                  onChange={(u) => c.setField("geoPolicy", u)}
                />
              </FormField>
              <FormField label="主源（平局兜底）" htmlFor="st-ip-geo-primary">
                <Select
                  id="st-ip-geo-primary"
                  value={geoPrimaryProvider}
                  options={[
                    {
                      value: "auto",
                      label: "自动",
                    },
                    {
                      value: "ipdata",
                      label: "ipdata",
                    },
                    {
                      value: "proxycheck",
                      label: "proxycheck",
                    },
                    {
                      value: "ipinfo",
                      label: "ipinfo",
                    },
                  ]}
                  onChange={(u) => c.setField("geoPrimaryProvider", u)}
                />
              </FormField>
            </div>
          </div>
        )}
      </QueryView>
    </Drawer>
  );
}
const CHANNEL_DESCS = {
  stable: "经过完整验证，适合正式环境长期运行",
  dev: "包含最新功能与修复，适合提前体验",
  alpha: "前沿测试构建，界面与功能改动频繁",
};
const ALPHA_WARNINGS = [
  "界面与功能改动较大，可能不稳定",
  "不建议用于正式环境或关键告警监控",
  "切回低通道需等版本号追平，不支持直接降级",
];
function ChannelSwitchDrawer({
  open,
  currentVersion,
  panelUpdate,
  versionCheck,
  busy = false,
  onTriggerSwitch,
  onClose,
}) {
  const c = panelUpdate?.currentChannel ?? versionInfo(currentVersion).channel;
  const m = panelUpdate?.mode ?? "unsupported";
  const p = !!(m === "web" && panelUpdate?.canSwitchChannel);
  const [b, $] = useState(c);
  const [S, E] = useState(false);
  const [v, M] = useState(false);
  const [h, f] = useState(null);
  const [L, T] = useState(false);
  useEffect(() => {
    if (open) {
      $(c);
      E(false);
      M(false);
      f(null);
      T(false);
    }
  }, [open, c]);
  const u = panelUpdate?.localCompat ?? null;
  const P = {
    stable: buildUpdateInfo(currentVersion, "stable", versionCheck, c, u),
    dev: buildUpdateInfo(currentVersion, "dev", versionCheck, c, u),
    alpha: buildUpdateInfo(currentVersion, "alpha", versionCheck, c, u),
  };
  const I = CHANNELS.some((D) => P[D].locked);
  const te = P[b];
  const G = b === c;
  const Y = b === "alpha" && !G;
  const Z = S && v;
  const A = h !== null && h === b;
  const q = !busy && !L && !G && !te.locked && (!Y || Z);
  const J = (D) => {
    if (!(P[D].locked || L || busy)) {
      $(D);
      f(null);
      if (D !== "alpha") {
        E(false);
        M(false);
      }
    }
  };
  const C = async () => {
    if (q) {
      if (!p) {
        f(b);
        return;
      }
      T(true);
      try {
        if (await onTriggerSwitch(b, Y ? Z : false)) {
          onClose();
        }
      } finally {
        T(false);
      }
    }
  };
  const F = CHANNEL_LABELS[b];
  const H = G ? `当前已是${CHANNEL_LABELS[c]}` : L ? "切换中…" : `切换到${F}`;
  const ie = h ? updateCommandFor(h, panelUpdate) : "";
  const K = h ? `ghcr.io/aoliao-aoliao/nodelux:${h}` : "";
  const ce = m === "web" && !p;
  return (
    <Drawer
      open={open}
      title="切换版本通道"
      size="normal"
      busy={L}
      onClose={onClose}
      footer={
        <div className="admin-drawer-foot">
          <div className="admin-drawer-foot-actions">
            <Button disabled={L} onClick={onClose}>
              {A ? "关闭" : "取消"}
            </Button>
            {A ? null : (
              <Button
                variant="primary"
                tone={Y ? "danger" : "default"}
                loading={L}
                disabled={!q}
                onClick={() => void C()}
              >
                {H}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="st-channel-drawer-stack">
        <div className="st-channel-summary">
          <span className="text-xs text-theme-secondary">当前版本</span>
          <div className="flex items-center flex-wrap gap-2 min-w-0">
            <code className="admin-mono text-xs text-theme-main">{currentVersion}</code>
            <span className="st-channel-pill" data-channel={c}>
              <span className="st-channel-dot" data-channel={c} aria-hidden="true" />
              <span>{CHANNEL_LABELS[c]}</span>
            </span>
          </div>
        </div>
        <div className="st-channel-list" role="radiogroup" aria-label="版本通道">
          {CHANNELS.map((D) => {
            const X = P[D];
            const le = D === c;
            const _ = b === D;
            const X_locked = X.locked;
            const ve = channelLatestSemver(D, versionCheck);
            const he = CHANNEL_LABELS[D];
            const fe =
              X.reason === "compat-behind"
                ? `当前数据库结构或数据格式高于目标${he}，暂不可切回`
                : X.reason === "compat-unknown"
                  ? `暂未确认目标${he}的数据格式兼容性`
                  : X.currentBaseVersion
                    ? `需等${he}追平至 ${X.currentBaseVersion} 及以上才可切回`
                    : `需等${he}追平当前版本及以上才可切回`;
            const g =
              X.reason === "compat-behind"
                ? `需等${he}发布包含新格式的版本后再切回`
                : X.reason === "compat-unknown"
                  ? "点击「检查更新」刷新后再试"
                  : X.targetBaseVersion
                    ? `当前最新${he}：${X.targetBaseVersion}`
                    : "暂未查到目标通道版本，请稍后重试";
            return (
              <button
                type="button"
                role="radio"
                className="st-channel-item"
                aria-checked={_}
                aria-disabled={X_locked || undefined}
                data-channel={D}
                data-selected={_ ? "true" : undefined}
                data-locked={X_locked ? "true" : undefined}
                onClick={() => J(D)}
                key={D}
              >
                <div className="st-channel-item-main">
                  <div className="st-channel-item-head">
                    <span className="st-channel-dot" data-channel={D} aria-hidden="true" />
                    <span className="st-channel-item-name">{he}</span>
                    <span className="st-channel-item-code">{CHANNEL_CODES[D]}</span>
                    {le ? <span className="st-channel-current-tag">当前</span> : null}
                    {ve ? <span className="st-channel-item-ver admin-mono">{ve}</span> : null}
                  </div>
                  {X_locked ? (
                    <div className="st-channel-lock-lines">
                      <div>{fe}</div>
                      <div>{g}</div>
                    </div>
                  ) : (
                    <div className="st-channel-item-desc">{CHANNEL_DESCS[D]}</div>
                  )}
                </div>
                <span className="st-channel-item-mark" aria-hidden="true">
                  {X_locked ? (
                    <I_2 name="lock" size="sm" tone="muted" />
                  ) : _ ? (
                    <I_2 name="selected" size="sm" tone="accent" />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
        {!G && !te.locked && b === "stable" ? (
          <div className="st-channel-notice" data-tone="neutral">
            <div className="st-channel-notice-lines">
              <div>稳定版已兼容当前版本与数据库结构，可安全切回</div>
              <div>切换前自动备份数据库，期间面板短暂离线</div>
            </div>
          </div>
        ) : null}
        {!G && !te.locked && b === "dev" ? (
          <div className="st-channel-notice" data-tone="warning" role="status">
            <div className="st-channel-notice-lines">
              <div>开发版包含最新功能与修复，可能存在小幅变动</div>
              <div>切换前自动备份数据库，期间面板短暂离线</div>
              <div>切回稳定版需等稳定版版本号追平，不支持直接降级</div>
            </div>
          </div>
        ) : null}
        {Y && !te.locked ? (
          <div className="st-channel-notice" data-tone="danger" role="alert">
            <div className="st-channel-notice-title">
              <I_2 name="warning" size="sm" tone="danger" />
              <span>高风险：即将切换到内测版（Alpha）</span>
            </div>
            <ul className="st-channel-risk-list">
              {ALPHA_WARNINGS.map((D) => (
                <li key={D}>{D}</li>
              ))}
            </ul>
            <div className="st-channel-ack-list">
              <Checkbox
                id="st-channel-ack-unstable"
                checked={S}
                disabled={L || busy}
                label="已知晓内测版可能不稳定，仅用于测试环境"
                onChange={(D) => {
                  E(D);
                  if (!D) {
                    f(null);
                  }
                }}
              />
              <Checkbox
                id="st-channel-ack-no-downgrade"
                checked={v}
                disabled={L || busy}
                label="已知晓需等低通道追平版本后才可切回"
                onChange={(D) => {
                  M(D);
                  if (!D) {
                    f(null);
                  }
                }}
              />
            </div>
          </div>
        ) : null}
        {A && m === "synology" ? (
          <div className="st-channel-guide" data-guide-mode="synology">
            <div className="st-channel-guide-title">群晖 Container Manager 切换到{CHANNEL_LABELS[h]}</div>
            <div className="admin-inline-row">
              <code className="admin-code truncate flex-1 min-w-0">{K}</code>
              <CopyButton
                text={K}
                variant="default"
                size="sm"
                label="复制镜像"
                successMessage="已复制镜像地址"
              />
            </div>
            <div className="st-channel-guide-steps">
              <div>1. 在 Container Manager 的「项目」中打开面板项目并停止运行</div>
              <div>
                {"2. 在「YAML 配置」中将镜像修改为 "}
                <code className="admin-mono">{K}</code>
                {"，并确认包含 "}
                <code className="admin-mono">pull_policy: always</code>
              </div>
              <div>3. 保存配置后执行「操作 → 构建」拉取新镜像并重建容器</div>
            </div>
            <a
              href="https://docs.cccw.xyz/synology#升级"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link text-xs font-medium"
            >
              查看群晖升级说明
            </a>
          </div>
        ) : null}
        {A && m !== "synology" ? (
          <div className="st-channel-guide" data-guide-mode="command">
            <div className="st-channel-guide-title">在服务器执行命令切换到{CHANNEL_LABELS[h]}</div>
            <div className="st-channel-guide-desc">
              {ce
                ? "当前宿主机更新助手版本较旧，执行一次下方命令完成切换后，宿主机助手会自动升级支持网页切换"
                : "用安装脚本部署的，在服务器执行下方命令即可切换，数据和设置会保留"}
            </div>
            <div className="admin-inline-row">
              <code className="admin-code truncate flex-1 min-w-0">{ie}</code>
              <CopyButton
                text={ie}
                variant="default"
                size="sm"
                label="复制"
                successMessage="已复制切换命令"
              />
            </div>
            <div className="st-channel-guide-desc">
              用 Docker Compose 自行部署的，将镜像修改为 <code className="admin-mono">{K}</code>
              {" 后拉取并重建容器"}
            </div>
          </div>
        ) : null}
        {I ? (
          <div className="st-channel-fallback-note">
            <div>如需立即退回旧版本，无法在网页直接降级</div>
            <div>每次切换前均会自动备份，可按文档使用备份恢复</div>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
const PERF_MODE_OPTIONS = [
  {
    value: "eco",
    label: "节能",
    tooltip: "降低资源占用，适合轻量环境",
  },
  {
    value: "balanced",
    label: "平衡",
    tooltip: "日常监控推荐档位",
  },
  {
    value: "performance",
    label: "高性能",
    tooltip: "提高刷新频率，适合实时性要求高的场景",
  },
];
function geoPolicyLabel(geoPolicy) {
  switch (geoPolicy) {
    case "prefer-primary":
      return "主源优先";
    case "strict-primary":
      return "严格主源";
    default:
      return "多数聚合";
  }
}
const fieldSaveChains = {
  url: Promise.resolve(),
};
const fieldDirty = {
  url: false,
};
const fieldPendingValues = {};
const fieldSaving = {
  url: false,
};
const fieldSaveSeq = {
  url: 0,
};
const fieldAckSeq = {
  url: 0,
};
function SettingsOverview({
  overview,
  perfData,
  perfError,
  agentReleases,
  ipLocation,
  ipLocationError,
  panelUpdate,
  versionCheck,
  onboarding,
  openChannelSignal = 0,
  onOverviewChange,
  onPerfDataChange,
  onRetryPerf,
  onRefreshPanelUpdate,
  onOpenAgentDrawer,
  onOpenIpLocationDrawer,
  onSwitchToDatabase,
  onAskConfirm,
  onAskReauth,
}) {
  const u = !overview;
  const [P, I] = useState({
    url: overview?.site.url || "",
  });
  const [te, G] = useState({});
  const [Y, Z] = useState({
    url: "idle",
    debug: "idle",
  });
  const [A, q] = useState(null);
  const [J, C] = useState(null);
  const [F, H] = useState(false);
  const [ie, K] = useState(null);
  const [ce, D] = useState(null);
  const [X, le] = useState(false);
  useEffect(() => {
    if (openChannelSignal > 0) {
      le(true);
    }
  }, [openChannelSignal]);
  useEffect(() => {
    D(null);
  }, [panelUpdate]);
  const _ = ce ?? panelUpdate;
  const R = useRef(true);
  const ve = useRef(null);
  const he = useRef(false);
  useEffect(() => {
    R.current = true;
    return () => {
      R.current = false;
      if (ve.current) {
        clearTimeout(ve.current);
        ve.current = null;
      }
    };
  }, []);
  const fe = useRef({
    ...P,
  });
  const g = useRef({
    url: overview?.site.url || "",
  });
  const ge = useRef({
    url: 0,
    debug: 0,
  });
  const w = useRef({
    url: Promise.resolve(),
  });
  const W = useRef({
    url: false,
  });
  const ee = useRef({
    url: null,
  });
  const y = useRef({
    url: null,
  });
  const k = useRef(null);
  const ne = basicSaveState(Y, A);
  const pe = perfData?.mode ?? null;
  const _e = Y.url === "dirty" || Y.url === "invalid" || Y.url === "failed";
  const je = _e || Y.url === "saving" || Y.debug === "saving";
  useBeforeUnloadGuard(je);
  useEffect(() => {
    if (_e) {
      return addLeaveGuard((o) => {
        try {
          if (isSettingsPath(new URL(o, window.location.href).pathname)) {
            return true;
          }
        } catch {}
        return onAskConfirm({
          title: "放弃未保存的修改？",
          message: "基础设置存在未保存或未通过校验的修改，离开后将会丢失。",
          confirmLabel: "放弃修改",
          cancelLabel: "继续编辑",
          tone: "danger",
        });
      });
    }
  }, [_e, onAskConfirm]);
  useEffect(() => {
    if (!overview || W.current.url || fieldDirty.url) {
      return;
    }
    const o = overview.site.url || "";
    const url = g.current.url;
    g.current.url = o;
    if (fe.current.url === url || fe.current.url.trim() === o) {
      fe.current.url = o;
      I({
        url: o,
      });
    }
  }, [overview]);
  const Ie = (o, de) => {
    const Q = de.trim();
    const be = Q && !isHttpUrl(Q) ? "站点网址需以 http:// 或 https:// 开头" : "";
    if (be) {
      y.current[o] = null;
      G((ae) => ({
        ...ae,
        [o]: be,
      }));
      Z((ae) => ({
        ...ae,
        [o]: "invalid",
      }));
      q(null);
      return Promise.resolve();
    }
    G((ae) => {
      if (ae[o]) {
        return {
          ...ae,
          [o]: undefined,
        };
      }
      return ae;
    });
    if (!W.current[o]) {
      const ae = fieldDirty[o];
      const Le = fieldSaving[o];
      const ue = fieldPendingValues[o] !== undefined && ae ? fieldPendingValues[o] : g.current[o];
      if (!ae && !Le && Q === ue) {
        y.current[o] = null;
        Z((Ke) => {
          if (Ke[o] === "saved") {
            return Ke;
          }
          return {
            ...Ke,
            [o]: "idle",
          };
        });
        return Promise.resolve();
      }
      y.current[o] = Q;
      W.current[o] = true;
      fieldDirty[o] = true;
      const Me = fieldSaveChains[o];
      const Ct = "保存站点网址";
      Z((Ke) => ({
        ...Ke,
        [o]: "saving",
      }));
      let Pe;
      Pe = (async () => {
        let Ke = false;
        try {
          for (
            ae &&
            (await Me.catch(() => {}),
            fieldPendingValues[o] !== undefined && (g.current[o] = fieldPendingValues[o]));
            y.current[o] !== null;
          ) {
            const Ee = y.current[o];
            y.current[o] = null;
            if (!Ke && !fieldSaving[o] && Ee === g.current[o]) {
              if (R.current) {
                if (fe.current[o].trim() === Ee) {
                  fe.current[o] = Ee;
                  I((se) => ({
                    ...se,
                    [o]: Ee,
                  }));
                  Z((se) => {
                    if (se[o] === "saved") {
                      return se;
                    }
                    return {
                      ...se,
                      [o]: "idle",
                    };
                  });
                } else {
                  Z((se) => {
                    if (se[o] === "invalid") {
                      return se;
                    }
                    return {
                      ...se,
                      [o]: "dirty",
                    };
                  });
                }
              }
              continue;
            }
            const It = ++fieldSaveSeq[o];
            ge.current[o] = It;
            ee.current[o] = Ee;
            if (R.current) {
              Z((se) => ({
                ...se,
                [o]: "saving",
              }));
            }
            try {
              await saveSetting({
                site: {
                  [o]: Ee,
                },
              });
              Ke = false;
              fieldSaving[o] = false;
              if (It > fieldAckSeq[o]) {
                fieldAckSeq[o] = It;
                fieldPendingValues[o] = Ee;
                g.current[o] = Ee;
                onOverviewChange((se) => ({
                  ...se,
                  site: {
                    ...se.site,
                    [o]: Ee,
                  },
                }));
              }
              ee.current[o] = null;
              if (y.current[o] !== null) {
                continue;
              }
              if (R.current) {
                if (fe.current[o].trim() === Ee) {
                  fe.current[o] = Ee;
                  I((se) => ({
                    ...se,
                    [o]: Ee,
                  }));
                  Z((se) => ({
                    ...se,
                    [o]: "saved",
                  }));
                  q(o);
                } else {
                  Z((se) => {
                    if (se[o] === "invalid") {
                      return se;
                    }
                    return {
                      ...se,
                      [o]: "dirty",
                    };
                  });
                }
              }
            } catch (error) {
              ee.current[o] = null;
              const $t = d_1(error, Ct, {
                method: "POST",
              });
              Ke = $t.kind === "unknown";
              if (Ke) {
                fieldSaving[o] = true;
              }
              if (y.current[o] !== null) {
                continue;
              }
              if (R.current) {
                if (fe.current[o].trim() === Ee) {
                  Z((st) => ({
                    ...st,
                    [o]: "failed",
                  }));
                  q(null);
                } else {
                  Z((st) => {
                    if (st[o] === "invalid") {
                      return st;
                    }
                    return {
                      ...st,
                      [o]: "dirty",
                    };
                  });
                }
                if ($t.message) {
                  n_2($t.message, $t.kind === "unknown" ? "warning" : "error");
                }
              }
            }
          }
        } finally {
          ee.current[o] = null;
          W.current[o] = false;
          if (fieldSaveChains[o] === Pe) {
            fieldDirty[o] = false;
          }
        }
      })();
      fieldSaveChains[o] = Pe;
      w.current[o] = Pe;
      return Pe;
    }
    if (ee.current[o] !== Q || y.current[o] !== null) {
      y.current[o] = Q;
    }
    Z((ae) => ({
      ...ae,
      [o]: "saving",
    }));
    return w.current[o];
  };
  const it = async (o) => {
    if (!overview) {
      return;
    }
    const de = o.debug ?? overview.debug;
    const Q = de ? (o.legacy_frontend ?? overview.legacy_frontend) : false;
    const be =
      o.debug !== undefined
        ? {
            debug: de,
            legacy_frontend: Q,
          }
        : {
            legacy_frontend: Q,
          };
    const ae = ++ge.current.debug;
    Z((ue) => ({
      ...ue,
      debug: "saving",
    }));
    const Le = await runWithToast(() => saveSetting(be), {
      action: "保存调试选项",
    });
    if (!(ae !== ge.current.debug || !R.current)) {
      if (Le.ok) {
        k.current = null;
        onOverviewChange((ue) => ({
          ...ue,
          debug: de,
          legacy_frontend: Q,
        }));
        Z((ue) => ({
          ...ue,
          debug: "saved",
        }));
        q("debug");
      } else {
        k.current = o;
        Z((ue) => ({
          ...ue,
          debug: "failed",
        }));
        q(null);
      }
    }
  };
  const Ye = async () => {
    if (Y.url === "failed" || fe.current.url.trim() !== g.current.url) {
      await Ie("url", fe.current.url);
    }
    if (Y.debug === "failed" && k.current) {
      await it(k.current);
    }
  };
  const pn = async (o) => {
    if (J === "perf" || o === pe) {
      return;
    }
    C("perf");
    const de = PERF_MODE_OPTIONS.find((be) => be.value === o)?.label || o;
    const Q = await runWithToast(() => setPerformanceMode(o), {
      action: "切换性能档位",
      method: "PUT",
      successMessage: `性能档位已切换为${de}`,
    });
    if (Q.ok) {
      onPerfDataChange({
        mode: Q.value?.mode || o,
        config: Q.value?.config ?? perfData?.modes?.[o] ?? perfData?.config,
        modes: Q.value?.modes ?? perfData?.modes,
      });
    }
    if (R.current) {
      C(null);
    }
  };
  const bt = async (o) => {
    if (
      !o &&
      !(await onAskConfirm({
        title: "关闭 Agent 长连接",
        message:
          "关闭后，Agent 改用 HTTP 上报与领任务，已连上的会在 2 分钟内陆续切换；被动节点改由主控直连其端口取数，端口不通的会显示离线。重新开启后自动连回。",
        confirmLabel: "关闭",
        tone: "danger",
      }))
    ) {
      return;
    }
    C("agentLink");
    if (
      (
        await runWithToast(
          () =>
            saveSetting({
              agent_link_enabled: o,
            }),
          {
            action: o ? "开启 Agent 长连接" : "关闭 Agent 长连接",
            successMessage: o ? "已开启 Agent 长连接" : "已关闭 Agent 长连接",
          },
        )
      ).ok
    ) {
      onOverviewChange((Q) => ({
        ...Q,
        agentLinkStatus: {
          ...Q.agentLinkStatus,
          enabled: o,
        },
      }));
    }
    if (R.current) {
      C(null);
    }
  };
  const currentVersion = _?.currentVersion || versionCheck?.currentVersion || "未知";
  const Rt = _?.currentChannel ?? versionInfo(currentVersion).channel;
  const Je = !!(_?.demoMode || onboarding?.reason === "demo");
  const nt = latestVersionFor(currentVersion, versionCheck);
  const ze = _?.mode || "unsupported";
  const yt = nt.hasUpdate !== false && !!nt.latest;
  const Xe = (() => {
    if (ie) {
      return ie;
    }
    if (_?.running || _?.pending) {
      return `当前 ${currentVersion}；正在更新…`;
    }
    let o = `当前 ${currentVersion}`;
    if (nt.hasUpdate === true) {
      o += `，有新的${channelLabel(currentVersion)} ${nt.latest}`;
      if (ze === "command") {
        o += "（需在服务器执行更新命令）";
      } else if (ze === "synology") {
        o += "（在 Container Manager 中更新）";
      }
    } else if (nt.hasUpdate === false) {
      o += "，已是最新";
    } else if (!nt.latest) {
      o += "，最新版本未检出";
    }
    return o + updateStatusText(_);
  })();
  const Bt = async (o, currentVersion, Q) => {
    const be = Q?.previousStartedAt ?? null;
    let ae = !!Q?.initialPickedUp;
    for (let Le = 1; Le <= 120; Le += 1) {
      await new Promise((resolve) => {
        ve.current = setTimeout(() => {
          ve.current = null;
          resolve();
        }, 3000);
      });
      if (!R.current) {
        return;
      }
      let ue = null;
      try {
        ue = await fetchPanelUpdate();
      } catch {
        if (!R.current) {
          return;
        }
        const Pe = await checkHealth();
        if (!R.current) {
          return;
        }
        if (Pe.upgradeBlocked) {
          window.location.reload();
          return;
        }
        ae = true;
        continue;
      }
      if (!R.current) {
        return;
      }
      const Me = ue.status;
      const Ct = !!(Me?.startedAt && Me.startedAt >= o - 5 && (be === null || Me.startedAt > be));
      if (ue.running || Ct) {
        ae = true;
      }
      if (!ae && Le >= 30) {
        const Pe = "更新未开始：服务器上的更新程序没有响应，面板未改动。可 SSH 登录服务器后执行 nlx update";
        D({
          ...ue,
          pending: false,
        });
        K(ue.pending ? Pe : null);
        n_2(Pe, "error");
        if (!ue.pending) {
          onRefreshPanelUpdate?.();
        }
        return;
      }
      if (Me && !ue.running && Me.updatedAt && Ct && Me.state !== "running") {
        if (Me.state === "failed") {
          D(ue);
          K(null);
          n_2(Me.message || "更新失败", "error");
          onRefreshPanelUpdate?.();
          return;
        }
        if (ue.currentVersion && ue.currentVersion !== currentVersion) {
          window.location.reload();
          return;
        }
        D(ue);
        K(null);
        n_2("已是最新版本", "success");
        onRefreshPanelUpdate?.();
        return;
      }
    }
    if (R.current) {
      K("未收到更新结果，刷新页面查看");
      onRefreshPanelUpdate?.();
    }
  };
  useEffect(() => {
    if (he.current || F || !panelUpdate || (!panelUpdate.running && !panelUpdate.pending)) {
      return;
    }
    he.current = true;
    H(true);
    const o = Math.floor(Date.now() / 1000);
    const de = panelUpdate.running ? panelUpdate.status?.startedAt || o - 3600 : o - 120;
    const previousStartedAt = panelUpdate.running ? null : (panelUpdate.status?.startedAt ?? null);
    Bt(de, currentVersion, {
      previousStartedAt,
      initialPickedUp: !!panelUpdate.running,
    }).finally(() => {
      if (R.current) {
        H(false);
      }
    });
  }, [panelUpdate?.running, panelUpdate?.pending]);
  const St = async () => {
    if (
      F ||
      !(await onAskConfirm({
        title: "更新面板",
        message: `更新到${nt.latest ? `${channelLabel(currentVersion)} ${nt.latest}` : "最新版本"}。先自动备份数据库，更新期间面板离线几分钟，监控与告警暂停。`,
        confirmLabel: "更新",
        tone: "primary",
      }))
    ) {
      return;
    }
    H(true);
    he.current = true;
    const de = Math.floor(Date.now() / 1000);
    try {
      if (
        !(await (async () => {
          try {
            await triggerPanelUpdate();
            return true;
          } catch (error) {
            if (isReauthError(error)) {
              const Le =
                error instanceof ReauthRequiredError ? error.methods : reauthMethodsOf(error?.payload);
              if (await onAskReauth("更新面板", Le)) {
                await triggerPanelUpdate();
                return true;
              }
              return false;
            }
            throw error;
          }
        })()) ||
        !R.current
      ) {
        return;
      }
      K("正在更新…面板会短暂离线，完成后自动刷新");
      await Bt(de, currentVersion, {
        previousStartedAt: _?.status?.startedAt ?? null,
      });
    } catch (error) {
      if (!R.current) {
        return;
      }
      K(null);
      const be = d_1(error, "更新面板", {
        method: "POST",
      });
      if (be.message) {
        n_2(be.message, be.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      if (R.current) {
        H(false);
      }
    }
  };
  const onTriggerSwitch = async (o, ackAlphaRisk) => {
    if (F || Je) {
      return false;
    }
    H(true);
    he.current = true;
    const Q = Math.floor(Date.now() / 1000);
    const be = {
      targetChannel: o,
      ...(o === "alpha"
        ? {
            ackAlphaRisk,
          }
        : {}),
    };
    try {
      if (
        !(await (async () => {
          try {
            await triggerPanelUpdate(be);
            return true;
          } catch (error) {
            if (isReauthError(error)) {
              const Me =
                error instanceof ReauthRequiredError ? error.methods : reauthMethodsOf(error?.payload);
              if (await onAskReauth("切换版本通道", Me)) {
                await triggerPanelUpdate(be);
                return true;
              }
              return false;
            }
            throw error;
          }
        })()) ||
        !R.current
      ) {
        he.current = false;
        if (R.current) {
          H(false);
        }
        return false;
      }
      K(`正在切换到${CHANNEL_LABELS[o]}…面板会短暂离线，完成后自动刷新`);
      Bt(Q, currentVersion, {
        previousStartedAt: _?.status?.startedAt ?? null,
      }).finally(() => {
        if (R.current) {
          H(false);
        }
      });
      return true;
    } catch (error) {
      he.current = false;
      if (R.current) {
        H(false);
        K(null);
        const Le = d_1(error, "切换版本通道", {
          method: "POST",
        });
        if (Le.message) {
          n_2(Le.message, Le.kind === "unknown" ? "warning" : "error");
        }
      }
      return false;
    }
  };
  const gn = async () => {
    if (J === "onboarding" || onboarding?.reason === "demo") {
      return;
    }
    C("onboarding");
    if (
      (
        await runWithToast(() => postOnboarding(), {
          action: "重新开启新手引导",
          successMessage: "已重新开启新手引导",
        })
      ).ok
    ) {
      clearOnboardingDismiss();
      navigate("/admin/dashboard");
    }
    if (R.current) {
      C(null);
    }
  };
  const De = overview
    ? installSourceSummary(overview.agent_download_mode, overview.neko_status_url, agentReleases)
    : "";
  const Xt = ipLocation
    ? `${ipLocation.useCustomKey ? "自定义 Key" : "免费额度"} · ${geoPolicyLabel(ipLocation.geoPolicy)}`
    : ipLocationError
      ? "配置读取失败，点击重试"
      : "查询服务与多源策略";
  const Ce = (() => {
    const o = perfData?.config ?? (pe ? perfData?.modes?.[pe] : undefined);
    const de = formatIntervalSec(o?.polling_interval);
    const Q = formatIntervalSec(o?.websocket_interval);
    return [de ? `轮询 ${de}` : "", Q ? `推送 ${Q}` : ""].filter(Boolean).join(" · ");
  })();
  const vt = overview
    ? overview.agentLinkStatus.enabled
      ? `WebSocket · 已连接 ${overview.agentLinkStatus.connected} 台`
      : overview.agentLinkStatus.connected > 0
        ? `已关闭，${overview.agentLinkStatus.connected} 台正在切回 HTTP`
        : "已关闭，Agent 使用 HTTP"
    : "";
  const wt = onboardingToggleState(onboarding);
  const te_url = te.url;
  const ct = u && !_ && !versionCheck;
  const at = u && !perfData && !perfError;
  const xt = (ze === "command" && yt && _?.command) || (ze === "synology" && yt);
  return (
    <div className="flex flex-col gap-6 min-w-0">
      <SettingsSection
        title="站点与运行"
        action={
          <span className="st-save-status" data-state={ne.state} role="status" aria-live="polite">
            <I_2
              name={
                ne.state === "saving"
                  ? "loading"
                  : ne.state === "failed"
                    ? "error"
                    : ne.state === "dirty"
                      ? "cloud-upload"
                      : "cloud-check"
              }
              size="xs"
              spin={ne.state === "saving"}
            />
            <span>{ne.text}</span>
            {ne.canRetry ? (
              <Button variant="ghost" size="sm" onClick={() => void Ye()}>
                重试
              </Button>
            ) : null}
          </span>
        }
      >
        <SettingsGrid columns={2}>
          <SettingsCell
            title="站点网址"
            description="通知、分享链接和接入命令里用的面板地址"
            loading={u}
            loadingSlot="input"
            control={
              <div className="flex flex-col items-stretch sm:items-end gap-1 w-full sm:w-72 min-w-0">
                <Input
                  id="st-site-url"
                  type="url"
                  size="sm"
                  aria-label="站点网址"
                  value={P.url}
                  placeholder="https://status.example.com"
                  autoComplete="url"
                  aria-invalid={te_url ? "true" : undefined}
                  aria-describedby={te_url ? "st-site-url-error" : undefined}
                  onChange={(o) => {
                    const value = o.target.value;
                    fe.current.url = value;
                    y.current.url = null;
                    I({
                      url: value,
                    });
                    G((Q) => {
                      if (Q.url) {
                        return {
                          ...Q,
                          url: undefined,
                        };
                      }
                      return Q;
                    });
                    Z((Q) => ({
                      ...Q,
                      url: value.trim() === g.current.url && !W.current.url ? "idle" : "dirty",
                    }));
                  }}
                  onBlur={(o) => void Ie("url", o.currentTarget.value)}
                  onKeyDown={(o) => {
                    if (o.key === "Enter") {
                      o.preventDefault();
                      Ie("url", o.currentTarget.value);
                    }
                  }}
                />
                {te_url ? (
                  <span id="st-site-url-error" className="admin-field-error" role="alert">
                    {te_url}
                  </span>
                ) : null}
              </div>
            }
          />
          <SettingsCell
            title="采集与刷新频率"
            loading={at}
            loadingSlot="segmented"
            descriptionLoading={at}
            badge={
              pe === "custom" ? (
                <span data-tooltip="当前配置未匹配预设，选择预设可恢复默认值">
                  <Badge tone="warning">自定义</Badge>
                </span>
              ) : null
            }
            description={
              perfError && !perfData ? (
                <Button variant="ghost" size="sm" tooltip={perfError} onClick={onRetryPerf}>
                  性能档位读取失败，重试
                </Button>
              ) : (
                <span className="tabular-nums" data-perf-intervals="true">
                  {Ce || "按档位自动调节轮询与推送间隔"}
                </span>
              )
            }
            control={
              <SegmentedControl
                size="sm"
                role="group"
                ariaLabel="性能档位"
                value={pe ?? ""}
                options={PERF_MODE_OPTIONS.map((o) => ({
                  ...o,
                  disabled: J === "perf",
                }))}
                onChange={(o) => void pn(o)}
              />
            }
          />
          <SettingsCell
            title="Agent 长连接"
            description={vt}
            loading={u}
            loadingSlot="switch"
            descriptionLoading={u}
            control={
              <Switch
                checked={!!overview?.agentLinkStatus.enabled}
                busy={J === "agentLink"}
                label="Agent 长连接"
                onChange={(o) => void bt(o)}
              />
            }
          />
          <SettingsCell
            title="新手引导"
            description={wt.text}
            loading={u}
            loadingSlot="action"
            descriptionLoading={u && !onboarding}
            control={
              <Button size="sm" disabled={J === "onboarding" || wt.disabled} onClick={() => void gn()}>
                重新开启引导
              </Button>
            }
          />
        </SettingsGrid>
      </SettingsSection>
      <SettingsSection title="接入与版本">
        <SettingsGrid columns={2}>
          <SettingsCell
            title="Agent 安装源"
            description={De}
            loading={u}
            loadingSlot="summary"
            descriptionLoading={u}
            summary="配置"
            onClick={onOpenAgentDrawer}
          />
          <SettingsCell
            title="IP 归属"
            description={Xt}
            loading={u}
            loadingSlot="summary"
            descriptionLoading={u && !ipLocation && !ipLocationError}
            summary="配置"
            onClick={onOpenIpLocationDrawer}
          />
          <SettingsCell
            title="数据库与存储"
            description="容量占用、PostgreSQL 切换、备份热恢复与保留策略"
            loading={u}
            loadingSlot="summary"
            summary="进入"
            onClick={onSwitchToDatabase}
          />
          <SettingsCell
            span="full"
            title="面板版本"
            loading={ct}
            loadingSlot="action"
            descriptionLoading={ct}
            badge={
              <span className="st-channel-pill" data-channel={Rt}>
                <span className="st-channel-dot" data-channel={Rt} aria-hidden="true" />
                <span>{CHANNEL_LABELS[Rt]}</span>
              </span>
            }
            description={<span aria-live="polite">{Xe}</span>}
            control={
              <div className="flex items-center gap-2 shrink-0">
                {ze !== "unsupported" ? (
                  <Button
                    size="sm"
                    disabled={Je || F || !!(_?.running || _?.pending)}
                    tooltip={Je ? "演示环境不支持切换版本通道" : undefined}
                    onClick={() => le(true)}
                  >
                    切换通道
                  </Button>
                ) : null}
                {ze === "web" && yt ? (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={Je || F || !!(_?.running || _?.pending)}
                    tooltip={Je ? "演示环境不支持更新面板" : undefined}
                    onClick={() => void St()}
                  >
                    {F ? "更新中…" : "更新"}
                  </Button>
                ) : null}
              </div>
            }
            expanded={!!xt}
            expandedContent={
              xt ? (
                <div className="flex flex-col gap-2 min-w-0">
                  {ze === "command" && yt && _?.command ? (
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <p className="text-xs text-theme-secondary">
                        用安装脚本部署的，在服务器上执行下面的命令更新，数据和设置会保留
                      </p>
                      <div className="admin-inline-row">
                        <code className="admin-code truncate flex-1 min-w-0">{_.command}</code>
                        <CopyButton
                          text={_.command}
                          variant="default"
                          size="sm"
                          label="复制"
                          successMessage="已复制更新命令"
                        />
                      </div>
                      <p className="text-xs text-theme-secondary">
                        用 Docker Compose 等方式自行部署的，每次更新需拉取新镜像并重建容器，如在部署目录执行{" "}
                        <code className="admin-mono">docker compose pull && docker compose up -d</code>
                      </p>
                    </div>
                  ) : null}
                  {ze === "synology" && yt ? (
                    <div className="flex flex-col gap-1 text-xs text-theme-secondary">
                      <div>
                        项目的「YAML 配置」需含 <code className="admin-mono">pull_policy: always</code>
                        ，否则构建不会下载新版本。{" "}
                        <a
                          href="https://docs.cccw.xyz/synology#升级"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-link font-medium"
                        >
                          查看说明
                        </a>
                      </div>
                      <div>在 Container Manager 的「项目」中打开面板项目，停止后再执行「操作 → 构建」。</div>
                    </div>
                  ) : null}
                </div>
              ) : null
            }
          />
        </SettingsGrid>
      </SettingsSection>
      <SettingsSection title="调试">
        <SettingsGrid columns={2}>
          <SettingsCell
            title="调试模式"
            description="输出更详细的运行日志"
            loading={u}
            loadingSlot="switch"
            control={
              <Switch
                checked={!!overview?.debug}
                label="调试模式"
                onChange={(o) =>
                  void it({
                    debug: o,
                    legacy_frontend: false,
                  })
                }
              />
            }
          />
        </SettingsGrid>
      </SettingsSection>
      <ChannelSwitchDrawer
        open={X}
        currentVersion={currentVersion}
        panelUpdate={_}
        versionCheck={versionCheck}
        busy={F || !!(_?.running || _?.pending)}
        onTriggerSwitch={onTriggerSwitch}
        onClose={() => le(false)}
      />
    </div>
  );
}
const MAX_PREFLIGHT_ITEMS = 50;
const CREDENTIAL_STATES = {
  broken: "异常",
  plain: "明文",
  legacy: "旧加密",
  stable: "已稳定",
  empty: "空",
};
const SECRET_KIND_LABELS = {
  password: "密码",
  passphrase: "口令",
  privateKey: "私钥",
};
function ExportPreflightDrawer({ open, preflight, statusText, busy, onRefresh, onAction, onClose }) {
  const [c, m] = useState("");
  useEffect(() => {
    if (!open) {
      m("");
    }
  }, [open]);
  if (!open || !preflight) {
    return null;
  }
  const p = () =>
    Array.from(
      new Set(
        c
          .split(",")
          .map((h) => h.trim())
          .filter(Boolean),
      ),
    );
  const b = Array.isArray(preflight.blockingIssues) ? preflight.blockingIssues : [];
  const $ = Array.isArray(preflight.warnings) ? preflight.warnings : [];
  const S = Array.isArray(preflight.actions) ? preflight.actions : [];
  const E = S.some((h) => !!h?.requiresOldHostnames);
  const v = preflight.sshEncryption?.stats;
  const M = (Array.isArray(preflight.sshEncryption?.details) ? preflight.sshEncryption.details : [])
    .slice(0, MAX_PREFLIGHT_ITEMS)
    .map((h) => {
      if (!h || typeof h !== "object") {
        return null;
      }
      const f = typeof h.name === "string" ? h.name : "";
      const sid = typeof h.sid === "string" ? h.sid : "";
      const category = typeof h.category === "string" && CREDENTIAL_STATES[h.category] ? h.category : "";
      const reason = typeof h.reason === "string" ? h.reason : "";
      const P = h.fields && typeof h.fields === "object" ? h.fields : null;
      const fieldParts = ["password", "passphrase", "privateKey"]
        .map((te) => {
          const G = P?.[te];
          if (typeof G === "string" && G !== "empty" && CREDENTIAL_STATES[G]) {
            return `${SECRET_KIND_LABELS[te]} ${CREDENTIAL_STATES[G]}`;
          }
          return "";
        })
        .filter(Boolean);
      if (!f && !sid && !category && !reason && fieldParts.length === 0) {
        return null;
      }
      return {
        name: f,
        sid,
        category,
        reason,
        fieldParts,
      };
    })
    .filter((h) => h !== null);
  return (
    <D_2
      title="数据库导出前预检"
      description="发现可能影响恢复后登录或 SSH 解密的风险，需先处理"
      size="wide"
      busy={busy}
      onClose={onClose}
      footer={
        <div className="admin-dialog-actions">
          <Button disabled={busy} onClick={onClose}>
            关闭
          </Button>
          <Button variant="primary" icon="refresh" disabled={busy} onClick={() => onRefresh(p())}>
            重新预检
          </Button>
        </div>
      }
    >
      <div className="admin-form-stack">
        {b.length > 0 ? (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="text-sm font-medium text-theme-main">阻断项</div>
            {b.map((h, f) => (
              <Banner tone="danger" key={h.key || f}>
                {h.message || h.key || "存在未处理的阻断项"}
              </Banner>
            ))}
          </div>
        ) : null}
        {$.length > 0 ? (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="text-sm font-medium text-theme-main">风险提醒</div>
            {$.map((h, f) => (
              <Banner tone="warning" key={h.key || f}>
                {h.message || h.key || "存在待确认项"}
              </Banner>
            ))}
          </div>
        ) : null}
        {v ? (
          <div className="surface-tile px-3.5 py-2.5 text-xs text-theme-secondary">
            {"SSH 凭据状态：已稳定 "}
            {Number(v.stable) || 0}
            {" / 旧加密"} {Number(v.legacy) || 0}
            {" / 明文 "}
            {Number(v.plain) || 0}
            {" / 异常"} {(Number(v.broken) || 0) + (Number(v.dataParseError) || 0)}
          </div>
        ) : null}
        {M.length > 0 ? (
          <div className="flex flex-col gap-2 min-w-0" data-ssh-detail-list="true">
            <div className="text-sm font-medium text-theme-main">SSH 异常节点</div>
            {M.map((h, f) => (
              <div
                className="surface-tile px-3.5 py-2.5 flex flex-col gap-1 min-w-0"
                data-ssh-detail-item="true"
                key={h.sid || f}
              >
                <div className="text-sm font-medium text-theme-main">{h.name || "未命名节点"}</div>
                {h.sid || h.category ? (
                  <div className="text-xs text-theme-secondary">
                    {[h.sid ? `编号 ${h.sid}` : "", h.category ? CREDENTIAL_STATES[h.category] : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                ) : null}
                {h.reason ? <div className="text-xs text-theme-secondary">{h.reason}</div> : null}
                {h.fieldParts.length > 0 ? (
                  <div className="text-xs text-theme-secondary">字段：{h.fieldParts.join("，")}</div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {E ? (
          <FormField
            label="迁移前主机名（逗号分隔）"
            htmlFor="st-preflight-old-hosts"
            hint="迁移容器或变更过主机名时填写，用于尝试解密旧凭据"
          >
            <Textarea
              id="st-preflight-old-hosts"
              rows={2}
              value={c}
              onChange={(h) => m(h.target.value)}
              placeholder="old-host-1, old-host-2"
            />
          </FormField>
        ) : null}
        {S.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {S.map((h) => {
              const f = !!h.disabled;
              return (
                <Button
                  disabled={busy || (f && !h.disabledReason)}
                  aria-disabled={f ? "true" : undefined}
                  tooltip={h.disabledReason || undefined}
                  onClick={() => {
                    if (!(busy || f)) {
                      onAction(h.type, p());
                    }
                  }}
                  key={h.type}
                >
                  {h.label}
                </Button>
              );
            })}
          </div>
        ) : null}
        {statusText ? <p className="text-xs text-theme-secondary">{statusText}</p> : null}
      </div>
    </D_2>
  );
}
function restoreSourceLabel(t) {
  if (t) {
    if (t.kind === "backup") {
      if (t.storage === "webdav") {
        return "备份列表 · WebDAV";
      }
      return "备份列表";
    }
    if (t.kind === "protection") {
      if (t.category === "pre-upgrade") {
        return "保护副本 · 升级前";
      }
      return "保护副本 · 操作前";
    }
    return "本地文件";
  }
  return "本地文件";
}
function RestoreConfirm({ state, onConfirmRestore, onCancel, onCloseResult }) {
  if (!state.open) {
    return null;
  }
  if (state.phase === "prepare" || state.phase === "restoring") {
    const busy = state.phase === "restoring";
    return (
      <D_2
        title={busy ? "恢复数据库" : state.title}
        busy={busy}
        onClose={busy ? () => {} : onCancel}
        footer={
          busy ? undefined : (
            <div className="admin-dialog-actions">
              <Button onClick={onCancel}>取消</Button>
            </div>
          )
        }
      >
        <div className="surface-tile flex items-center gap-3 p-3">
          <I_2 name="loading" size="base" spin tone="accent" />
          <div className="flex flex-col gap-1 min-w-0">
            <div className="text-sm text-theme-main">{state.content}</div>
            <div className="text-xs text-theme-secondary tabular-nums">{state.label}</div>
          </div>
        </div>
      </D_2>
    );
  }
  if (state.phase === "confirm") {
    const { preview } = state;
    const l = preview.source || null;
    const d = "";
    const items = [
      {
        key: "source",
        label: "来源",
        value: restoreSourceLabel(l),
      },
      ...(l?.createdAt
        ? [
            {
              key: "time",
              label: "备份时间",
              value: formatShortDateTime(l.createdAt),
              mono: true,
            },
          ]
        : []),
      ...(l?.fromVersion && l.fromVersion !== "unknown"
        ? [
            {
              key: "ver",
              label: "数据版本",
              value: l.fromVersion,
              mono: true,
            },
          ]
        : []),
      ...(preview.file && Number.isFinite(preview.file.size)
        ? [
            {
              key: "size",
              label: "大小",
              value: formatSize(preview.file.size),
              mono: true,
            },
          ]
        : []),
      ...(preview.tableCountsPreview && Number.isFinite(preview.tableCountsPreview.servers)
        ? [
            {
              key: "servers",
              label: "节点",
              value: String(preview.tableCountsPreview.servers),
              mono: true,
            },
          ]
        : []),
    ];
    return (
      <D_2
        title="恢复数据库"
        onClose={onCancel}
        footer={
          <div className="admin-dialog-actions">
            <Button onClick={onCancel}>取消</Button>
            <Button tone="danger" data-dialog-autofocus onClick={onConfirmRestore}>
              恢复
            </Button>
          </div>
        }
      >
        <div className="admin-form-stack">
          <Banner tone="danger">
            当前数据库将不可逆替换为所选备份，恢复前自动备份当前数据库，完成后服务自动重启。正在进行的 AI
            对话会中断。
            {d ? ` ${d}` : ""}
          </Banner>
          <KeyValueGrid items={items} columns={1} />
          {l?.versionNote ? <Banner tone="warning">{l.versionNote}</Banner> : null}
          {preview.warning && preview.restoreMode !== "postgresql" ? (
            <Banner tone="warning">{preview.warning}</Banner>
          ) : null}
        </div>
      </D_2>
    );
  }
  return (
    <D_2
      title={state.title}
      onClose={() => onCloseResult(state.shouldReload)}
      footer={
        <div className="admin-dialog-actions">
          <Button variant="primary" data-dialog-autofocus onClick={() => onCloseResult(state.shouldReload)}>
            {state.isError ? "关闭" : "完成"}
          </Button>
        </div>
      }
    >
      <Banner tone={state.isError ? "danger" : "success"}>
        <div className="whitespace-pre-line">{state.content}</div>
      </Banner>
    </D_2>
  );
}
function RestoreLogDialog({ open, title, status, logText, onClose }) {
  if (open) {
    return (
      <D_2
        title={title}
        size="wide"
        onClose={onClose}
        footer={
          <div className="admin-dialog-actions">
            <Button onClick={onClose}>关闭</Button>
          </div>
        }
      >
        <div className="admin-form-stack">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <Badge tone={status === "failed" ? "danger" : status === "completed" ? "success" : "accent"} dot>
              {status === "queued"
                ? "排队中…"
                : status === "completed"
                  ? "已完成"
                  : status === "failed"
                    ? "失败"
                    : "运行中…"}
            </Badge>
            {status === "running" || status === "queued" ? (
              <span className="text-xs text-theme-secondary">关闭窗口不影响任务后台执行</span>
            ) : null}
          </div>
          <pre className="st-log-box admin-mono">{logText || "等待任务输出…"}</pre>
        </div>
      </D_2>
    );
  }
  return null;
}
const RESTORE_POLL_MS = 2000;
const MAX_RESTORE_POLLS = 60;
const RESTORE_EXTENSIONS = [".db", ".db.db", ".db.gz", ".db.db.gz", ".zip", ".tar.gz", ".dsbak"];
function triggerDownload(t, n) {
  const aElement = document.createElement("a");
  aElement.href = t;
  aElement.rel = "noopener";
  aElement.style.display = "none";
  document.body.appendChild(aElement);
  aElement.click();
  aElement.remove();
  if (n) {
    n_2(n, "success");
  }
}
function friendlyError(t) {
  const n = String(t || "未知错误").trim();
  if (/未改动/.test(n)) {
    if (/[。」]$/.test(n)) {
      return n;
    }
    return `${n}。`;
  }
  return `${n}，当前数据库未改动。`;
}
function normalize(t) {
  if (t && t.site) {
    return t;
  }
  return null;
}
function SettingsPage({ route }) {
  const n = route.page === "settings" ? route.defaultTab : undefined;
  const a = usePageResource({
    fetcher: () => fetchOverview(),
    normalize,
    initialData: null,
    pathname: "/admin/settings",
    objectLabel: "设置中心",
    actionLabel: "读取设置中心",
  });
  const a_data = a.data;
  const [r, l] = useState(() => {
    const i = typeof window !== "undefined" ? window.location.hash : "";
    return parseSettingsHash(i, n || a_data?.defaultTab);
  });
  const d = useQuery((i) => fetchPerformanceMode(i), []);
  const [c, m] = useState(null);
  const perfData = c ?? d.data ?? null;
  const perfError = d.error && !perfData ? readErrorMessage(d.error, "性能档位") : "";
  const $ = useQuery((i) => fetchAgentReleases(i), []);
  const query = useQuery((i) => fetchIpLocation(i), []);
  const v = useQuery((i) => fetchPanelUpdate(i), []);
  const M = useQuery((i) => checkPanelUpdate(i), []);
  const h = useQuery((i) => fetchOnboarding(i), []);
  const f = Array.isArray($.data?.releases) ? $.data.releases : [];
  const latestUrl = $.data?.latestUrl || $.data?.defaultUrl || AGENT_LATEST_URL;
  const latestTag = $.data?.latestTag || "agent-latest";
  const P = v.data ?? a_data?.panelUpdate ?? null;
  const [I, te] = useState(false);
  const [G, Y] = useState(false);
  const [enabled, A] = useState(() => r === "tab-database");
  useEffect(() => {
    if (r === "tab-database") {
      A(true);
    }
  }, [r]);
  const q = useQuery((i) => fetchDbCapabilities(i), [], {
    enabled,
  });
  const postgresQuery = useQuery((i) => fetchPostgresStatus(i), [], {
    enabled,
  });
  const C = useQuery((i) => fetchStorageThresholds(i), [], {
    enabled,
  });
  const F = useQuery((i) => fetchStorageHistory(i), [], {
    enabled,
  });
  const H = useQuery((i) => fetchBackups(i), [], {
    enabled,
  });
  const ie = useQuery((i) => fetchBackupProtection(i), [], {
    enabled,
  });
  const K = useQuery((i) => fetchBackupTask(i), [], {
    enabled,
  });
  const ce = useRef(null);
  const D = useRef(0);
  const X = useQuery(
    async (i) => {
      const ce_current = ce.current;
      const B = ce_current?.tableStatsState === "pending" && D.current > 0;
      if (B && D.current >= MAX_RESTORE_POLLS) {
        const N = {
          ...ce_current,
          tableStatsState: "unavailable",
          storageCategories: null,
        };
        ce.current = N;
        return N;
      }
      try {
        const N = await fetchStorageStatus(B, i);
        const V =
          B && ce_current
            ? {
                ...ce_current,
                ...N,
              }
            : N;
        ce.current = V;
        D.current = V.tableStatsState === "pending" ? D.current + 1 : 0;
        return V;
      } catch (error) {
        if (B && ce_current && isFatalStatus(error)) {
          const V = {
            ...ce_current,
            tableStatsState: "unavailable",
            storageCategories: null,
          };
          ce.current = V;
          return V;
        }
        throw error;
      }
    },
    [],
    {
      enabled,
      keepPrevious: true,
      pollMs: (i) => {
        if (r === "tab-database" && i?.tableStatsState === "pending") {
          return RESTORE_POLL_MS;
        }
        return 0;
      },
    },
  );
  const le = useCallback(async () => {
    D.current = 0;
    ce.current = null;
    await Promise.all([X.reload(), C.reload(), F.reload()]);
  }, [X.reload, C.reload, F.reload]);
  const onRefreshBackups = useCallback(async () => {
    await Promise.all([
      H.reload({
        keepError: true,
      }),
      ie.reload({
        keepError: true,
      }),
    ]);
  }, [H.reload, ie.reload]);
  const onRefresh = useCallback(async () => {
    await Promise.all([q.reload(), postgresQuery.reload(), K.reload(), le(), onRefreshBackups()]);
  }, [q.reload, postgresQuery.reload, K.reload, le, onRefreshBackups]);
  const [backupJobs, he] = useState([]);
  const { busy, run } = useAsyncAction();
  const [ge, w] = useState(false);
  const [W, ee] = useState(false);
  const [focusWebDav, k] = useState(false);
  const [ne, pe] = useState(() => {
    const i = typeof window !== "undefined" ? window.location.hash : "";
    return maintenanceTab(i) === "maintenance";
  });
  const [category, je] = useState(null);
  const [openChannelSignal, it] = useState(0);
  const { confirm, dialog } = useConfirm();
  const { reauth, dialog: dialog_1 } = useReauthDialog();
  const [Rt, Je] = useState(false);
  const [preflight, ze] = useState(null);
  const [statusText, Xe] = useState("");
  const [busy_1, St] = useState(false);
  const ot = useRef(null);
  const [state, De] = useState({
    open: false,
  });
  const ref = useRef(null);
  const Ce = useRef(0);
  const vt = useRef(null);
  const wt = useRef(null);
  const lt = useRef(null);
  const ct = useRef(null);
  const at = useRef(null);
  const [xt, o] = useState({
    open: false,
    title: "",
    status: "queued",
    log: "",
  });
  const de = useTimers();
  const Q = useRef(false);
  const be = useCallback(
    async (i, x) => {
      try {
        const B = await getReauthMethods();
        if (B.fresh) {
          return true;
        }
        return reauth(i, x || B.methods);
      } catch {
        return reauth(i, x ?? null);
      }
    },
    [reauth],
  );
  useEffect(() => {
    let i = true;
    const x = (url, tab, hash, oldURL) => {
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== url) {
        return;
      }
      let Te = false;
      const ft = () => {
        Te = true;
      };
      window.addEventListener("nodelux:location-change", ft);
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
        window.removeEventListener("nodelux:location-change", ft);
      }
      if (!Te) {
        window.dispatchEvent(new CustomEvent("nodelux:location-change"));
      }
    };
    const B = (V = false) => {
      const { pathname, hash, search } = window.location;
      if (!isSettingsPath(pathname)) {
        return;
      }
      const Te = tabFromHash(hash, search, pathname);
      if (Te) {
        if (Q.current) {
          return;
        }
        const Lt = () => {
          if (!(Q.current || !isSettingsPath(window.location.pathname))) {
            Q.current = true;
            navigate(Te, {
              replace: true,
            });
          }
        };
        if (V) {
          queueMicrotask(() => i && Lt());
        } else {
          Lt();
        }
        return;
      }
      if (maintenanceTab(hash) === "maintenance") {
        pe(true);
      }
      const Ue = resolveSettingsRoute(pathname, search, hash, n);
      if (Ue) {
        l(Ue.tab);
        const Lt = window.location.href;
        const nn = () => {
          if (isSpaHref("/admin/settings")) {
            navigate(Ue.url, {
              replace: true,
              bypassLeaveGuard: true,
            });
            window.dispatchEvent(
              new CustomEvent("tab:changed", {
                detail: {
                  tab: Ue.tab,
                  hash: Ue.hash,
                },
              }),
            );
          } else {
            window.history.replaceState(window.history.state, "", Ue.url);
            x(Ue.url, Ue.tab, Ue.hash, Lt);
          }
        };
        if (V) {
          queueMicrotask(() => i && nn());
        } else {
          nn();
        }
        return;
      }
      l(parseSettingsHash(hash, n));
    };
    const N = () => B(false);
    B(true);
    window.addEventListener("hashchange", N);
    window.addEventListener("popstate", N);
    window.addEventListener("nodelux:location-change", N);
    return () => {
      i = false;
      window.removeEventListener("hashchange", N);
      window.removeEventListener("popstate", N);
      window.removeEventListener("nodelux:location-change", N);
    };
  }, [n]);
  const ae = useCallback(
    (i, x) => {
      if (x && i !== r) {
        runTabTransition(x, () => l(i));
      } else {
        l(i);
      }
      if (typeof window === "undefined") {
        return;
      }
      const B = hashForTab(i);
      const N = `/admin/settings${window.location.search}${B}`;
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== N) {
        if (isSpaHref("/admin/settings")) {
          navigate(N);
        } else {
          window.history.pushState({}, "", N);
          window.dispatchEvent(
            new CustomEvent("tab:changed", {
              detail: {
                tab: i,
                hash: B,
              },
            }),
          );
          window.dispatchEvent(new CustomEvent("nodelux:location-change"));
        }
      }
    },
    [r],
  );
  const Le = useCallback((i, x) => {
    if (typeof window === "undefined" || !i.includes(window.location.hash.toLowerCase())) {
      return;
    }
    const B = `/admin/settings${window.location.search}${hashForTab(x)}`;
    if (isSpaHref("/admin/settings")) {
      navigate(B, {
        replace: true,
        bypassLeaveGuard: true,
      });
    } else {
      window.history.replaceState(window.history.state, "", B);
      window.dispatchEvent(new CustomEvent("nodelux:location-change"));
    }
  }, []);
  useEffect(
    () => () => {
      Ce.current += 1;
      if (at.current) {
        clearTimeout(at.current);
        at.current = null;
      }
      vt.current?.abort();
    },
    [],
  );
  const onSyncJobStarted = useCallback(
    (i, x) => {
      if (x) {
        he((N) => [x, ...N.filter((V) => V.id !== x.id)].slice(0, 3));
      }
      const B = `backup:${i}`;
      if (!de.isRunning(B)) {
        de.start(B, {
          intervalMs: 1500,
          maxConsecutiveErrors: 3,
          tick: async (N) => {
            const V = await fetchBackupJob(i);
            if (N()) {
              he((re) => [V, ...re.filter((O) => O.id !== V.id)].slice(0, 3));
              if (V.status === "completed") {
                n_2("备份已完成", "success");
                await onRefreshBackups();
                return true;
              }
              if (V.status === "failed") {
                n_2(V.error || V.message || "备份失败", "error");
                return true;
              }
              return false;
            }
            return true;
          },
        });
      }
    },
    [de, onRefreshBackups],
  );
  const Me = async () => {
    const i = await run(() => createBackup(), {
      action: "创建备份",
    });
    if (i.ok) {
      if (i.value.jobId) {
        n_2("已开始备份", "success");
        onSyncJobStarted(i.value.jobId, i.value.job);
      } else if (i.value.backup?.webdav?.enabled && !i.value.backup.webdav.synced) {
        n_2(`已创建备份，WebDAV 同步失败：${i.value.backup.webdav.error || "未知错误"}`, "warning");
        await onRefreshBackups();
      } else {
        n_2(i.value.message || "已创建备份", "success");
        await onRefreshBackups();
      }
    }
  };
  const onDownloadHistory = async (i) => {
    if (!(!i || i === "#")) {
      if (await be("下载数据库备份")) {
        triggerDownload(i);
      }
    }
  };
  const Pe = async (i, successMessage, B = false) => {
    ot.current = {
      url: i,
      successMessage,
    };
    try {
      const N = await fetchExportPreflight();
      if (N.passed) {
        triggerDownload(i, successMessage);
        return;
      }
      ze(N);
      Xe("");
      Je(true);
    } catch (error) {
      if (isReauthError(error) && !B) {
        const re = error instanceof ReauthRequiredError ? error.methods : reauthMethodsOf(error?.payload);
        if (await reauth("下载数据库备份", re)) {
          await Pe(i, successMessage, true);
        }
        return;
      }
      const V = error?.payload?.data?.preflight;
      if (V) {
        ze(V);
        Xe("");
        Je(true);
        return;
      }
      n_2(readErrorMessage(error, "预检结果"), "error");
    }
  };
  const onDownloadCurrent = async (i) => {
    const x = {
      gz: {
        url: "/admin/db/backup.gz",
        msg: "压缩备份下载已开始",
      },
      full: {
        url: "/admin/db/backup",
        msg: "完整备份下载已开始",
      },
      lite: {
        url: "/admin/db/backup-lite",
        msg: "轻量备份下载已开始",
      },
    };
    await Pe(x[i].url, x[i].msg);
  };
  const Ee = async (i) => {
    St(true);
    Xe("正在重新预检…");
    try {
      const x = await fetchExportPreflight(i);
      if (x.passed && ot.current) {
        Je(false);
        triggerDownload(ot.current.url, ot.current.successMessage);
        return;
      }
      ze(x);
      Xe("");
    } catch (error) {
      Xe(readErrorMessage(error, "预检结果"));
    } finally {
      St(false);
    }
  };
  const It = async (i, x) => {
    St(true);
    Xe("正在处理…");
    try {
      const B = await handleExportPreflight(i, x);
      n_2(B.message || "处理完成", "success");
      if (B.preflight?.passed && ot.current) {
        Je(false);
        triggerDownload(ot.current.url, ot.current.successMessage);
        return;
      }
      if (B.preflight) {
        ze(B.preflight);
      }
      Xe("");
    } catch (error) {
      const N = error?.payload?.data?.preflight;
      if (N) {
        ze(N);
      }
      const V = d_1(error, "处理预检项", {
        method: "POST",
      });
      if (V.kind === "unknown") {
        Xe("未收到处理结果，正在重新预检当前状态…");
        n_2("未收到处理结果，正在重新预检当前状态", "warning");
        await Ee(x);
        return;
      }
      Xe(V.message || "处理失败");
      if (V.message) {
        n_2(V.message, "error");
      }
    } finally {
      St(false);
    }
  };
  const se = useCallback((i, title = "恢复失败") => {
    De({
      open: true,
      phase: "result",
      title,
      content: i,
      isError: true,
    });
  }, []);
  const $t = useCallback(async () => {
    Ce.current += 1;
    De({
      open: false,
    });
    ct.current = null;
    const lt_current = lt.current;
    lt.current = null;
    if (lt_current) {
      await cancelRestoreJob(lt_current);
    }
    vt.current?.abort();
    vt.current = null;
    const wt_current = wt.current;
    wt.current = null;
    if (wt_current) {
      await abortRestoreUpload(wt_current);
    }
  }, []);
  const st = useCallback(async (i, x, B) => {
    const { jobId } = await restoreFromBackup(x);
    if (Ce.current !== i) {
      await cancelRestoreJob(jobId);
      return null;
    }
    lt.current = jobId;
    const V = {
      download: "正在从 WebDAV 下载备份",
      copy: "正在复制备份",
      extract: "正在解压",
      check: "正在检查完整性",
    };
    while (true) {
      if (Ce.current !== i) {
        return null;
      }
      const re = await fetchRestoreJob(jobId);
      if (Ce.current !== i) {
        return null;
      }
      if (!re?.success) {
        throw new Error(re?.error || "准备任务不存在或已过期");
      }
      if (re.status === "failed") {
        throw new Error(re.error || re.message || "准备失败");
      }
      if (re.status === "ready" && re.preview) {
        return re.preview;
      }
      const O = re.progress;
      const me = O && O.total > 0 ? formatMbPair(O.done, O.total) : "处理中";
      B((re.stage && V[re.stage]) || re.message || "正在准备备份", me);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }, []);
  const Va = useCallback(
    async (source, x) => {
      const B = ++Ce.current;
      ct.current = null;
      De({
        open: true,
        phase: "prepare",
        title: "准备恢复",
        content: "正在准备备份",
        label: "处理中",
      });
      try {
        const N = await st(
          B,
          {
            source,
            name: x,
          },
          (V, re) =>
            De({
              open: true,
              phase: "prepare",
              title: "准备恢复",
              content: V,
              label: re,
            }),
        );
        if (!N || Ce.current !== B) {
          return;
        }
        ct.current = N;
        De({
          open: true,
          phase: "confirm",
          preview: N,
        });
      } catch (error) {
        if (Ce.current === B) {
          se(friendlyError(error.message || String(error)));
        }
      }
    },
    [st, se],
  );
  const capabilities = q.data ?? null;
  const onStartUploadRestore = useCallback(() => {
    const Xt_current = ref.current;
    if (!Xt_current) {
      return;
    }
    const x = capabilities?.maintenance?.restore?.extensions?.length
      ? capabilities.maintenance.restore.extensions
      : RESTORE_EXTENSIONS;
    Xt_current.accept = Array.from(new Set([...x, ".gz"])).join(",");
    Xt_current.value = "";
    Xt_current.click();
  }, [capabilities]);
  const Ua = useCallback(
    async (i) => {
      const x = capabilities?.maintenance?.restore?.extensions?.length
        ? capabilities.maintenance.restore.extensions
        : RESTORE_EXTENSIONS;
      const B = (i.name || "").toLowerCase().trim();
      if (!x.some((O) => B.endsWith(O.toLowerCase()))) {
        se(`仅支持 ${x.join(" / ")} 文件。`);
        return;
      }
      if (i.size === 0) {
        se("文件为空。");
        return;
      }
      const N = ++Ce.current;
      ct.current = null;
      const abortController = new AbortController();
      vt.current = abortController;
      const re = (O, me) =>
        De({
          open: true,
          phase: "prepare",
          title: "准备恢复",
          content: O,
          label: me,
        });
      re("正在上传备份", formatMbPair(0, i.size));
      try {
        let uploadId = "";
        let me = 8388608;
        let Te = 0;
        const ft = localStorage.getItem("restore_upload_id");
        const Ue = localStorage.getItem("restore_upload_name");
        const Lt = Number(localStorage.getItem("restore_upload_size") || "0");
        if (ft && Ue === i.name && Lt === i.size) {
          try {
            const ke = await fetchUploadStatus(ft, abortController.signal);
            if (ke?.success && ke.uploadId) {
              uploadId = ke.uploadId;
              me = Number(ke.chunkSize || me);
              Te =
                ke.done && Number.isFinite(Number(ke.totalChunks))
                  ? Number(ke.totalChunks)
                  : Number(ke.nextIndex || 0);
            }
          } catch {}
        }
        if (!uploadId) {
          const ke = await initRestoreUpload(i.name, i.size, abortController.signal);
          uploadId = ke.uploadId;
          me = ke.chunkSize;
          localStorage.setItem("restore_upload_id", uploadId);
          localStorage.setItem("restore_upload_name", i.name);
          localStorage.setItem("restore_upload_size", String(i.size));
        }
        wt.current = uploadId;
        const nn = Math.ceil(i.size / me);
        for (let ke = Te; ke < nn; ke += 1) {
          if (Ce.current !== N) {
            return;
          }
          const vn = ke * me;
          const Qn = Math.min(i.size, vn + me);
          re("正在上传备份", formatMbPair(vn, i.size));
          await uploadRestoreChunk(uploadId, ke, i.slice(vn, Qn), abortController.signal);
          re("正在上传备份", formatMbPair(Qn, i.size));
        }
        re("正在检查完整性", formatMbPair(i.size, i.size));
        const yn = await st(
          N,
          {
            source: "upload",
            uploadId,
          },
          (ke) => re(ke, formatMbPair(i.size, i.size)),
        );
        if (!yn || Ce.current !== N) {
          return;
        }
        localStorage.removeItem("restore_upload_id");
        localStorage.removeItem("restore_upload_name");
        localStorage.removeItem("restore_upload_size");
        wt.current = null;
        vt.current = null;
        ct.current = yn;
        De({
          open: true,
          phase: "confirm",
          preview: yn,
        });
      } catch (error) {
        if (error?.name === "AbortError" || Ce.current !== N) {
          return;
        }
        se(friendlyError(error.message || String(error)));
      }
    },
    [capabilities, st, se],
  );
  const Ha = useCallback(async () => {
    const ct_current = ct.current;
    if (!ct_current?.probeCode) {
      se("预检结果已失效，重新选择备份，当前数据库未改动。");
      return;
    }
    if (!(await be("恢复数据库"))) {
      return;
    }
    const x = ++Ce.current;
    lt.current = null;
    const B = randomToken(12);
    De({
      open: true,
      phase: "restoring",
      content: "正在检查备份文件",
      label: "处理中",
    });
    let N = null;
    try {
      const O = await confirmRestore(ct_current.probeCode, B);
      if (!O?.success) {
        se(friendlyError(O?.data || O?.error || "恢复请求未受理"));
        return;
      }
      N = O.runtime || null;
    } catch (error) {
      const me = Number(error?.status);
      if (me && ![502, 503, 504, 524].includes(me)) {
        se(friendlyError(`恢复请求被拒绝（HTTP ${me}）`));
        return;
      }
    }
    let V = false;
    let re = null;
    while (true) {
      if (Ce.current !== x) {
        return;
      }
      if (!V) {
        const O = await fetchRestoreTask(B);
        if (Ce.current !== x) {
          return;
        }
        if (O?.status === "failed") {
          const me =
            O.rollback && O.rollback !== "none"
              ? String(O.error || "")
              : friendlyError(O.error || "恢复失败");
          se(me);
          return;
        }
        if (O?.status === "done") {
          V = true;
          re = Date.now();
          N = O.runtime || N;
          De({
            open: true,
            phase: "restoring",
            content: "数据库已恢复，服务正在重启",
            label: "等待服务重新启动",
          });
        } else if (O?.status === "running") {
          re = null;
          De({
            open: true,
            phase: "restoring",
            content: O.message || "正在恢复",
            label: "处理中",
          });
        } else if (re === null) {
          re = Date.now();
          De({
            open: true,
            phase: "restoring",
            content: "未收到结果，正在确认恢复状态",
            label: "等待服务重新启动",
          });
        }
      }
      if (re !== null) {
        if ((await checkHealth()).ok) {
          const me = await fetchRestoreStatus(B);
          if (me?.success && me.found && me.restoreId === B && me.restarted === true) {
            const Te = ct_current.source;
            const ft =
              !Te || Te.kind === "upload"
                ? "已恢复所选文件"
                : Te.createdAt
                  ? `已恢复到 ${formatShortDateTime(Te.createdAt)} 的备份`
                  : "已恢复所选备份";
            const Ue = me.preOpBackup === false ? "" : "恢复前的数据已存为操作前保护副本。";
            De({
              open: true,
              phase: "result",
              title: "数据库已恢复",
              content: [`${ft}，服务已重新启动。`, Ue, "页面即将刷新。"].filter(Boolean).join(`
`),
              isError: false,
              shouldReload: true,
            });
            if (at.current) {
              clearTimeout(at.current);
            }
            at.current = setTimeout(() => {
              at.current = null;
              window.location.reload();
            }, 5000);
            return;
          }
        }
        if (Date.now() - re > 120000) {
          const me =
            N?.kind === "pm2"
              ? `检查进程状态（pm2 status、pm2 logs ${N.name || "<进程名>"}）`
              : N?.kind === "process"
                ? "未检测到守护进程（Docker 或 PM2），需手动启动服务"
                : `检查容器状态（docker ps、docker logs <容器名>）${N?.hostname ? `，主机名 ${N.hostname}` : ""}`;
          se(
            `${V ? "数据库已恢复" : "未收到结果，数据库可能已恢复"}，服务未在 2 分钟内重新启动。${me}`,
            V ? "服务未重新启动" : "恢复结果未确认",
          );
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }, [be, se]);
  const onStartTcpingFill = async () => {
    const i = await runWithToast(() => startTcpingFill(), {
      action: "启动补齐任务",
      successMessage: "补齐任务已加入队列",
    });
    if (!i.ok) {
      return;
    }
    const x = i.value.jobId || i.value.id || "";
    if (x) {
      o({
        open: true,
        title: "TCPing 5m 补齐（自动范围）",
        status: i.value.status || "queued",
        log: "等待任务输出…",
      });
      de.start("tcping-fill", {
        intervalMs: 2500,
        maxConsecutiveErrors: 3,
        tick: async (B) => {
          const N = await fetchStorageJob(x);
          if (B()) {
            o((V) => ({
              ...V,
              status: N.status,
              log: N.output || N.errorOutput || "（无输出）",
            }));
            if (N.status === "running" || N.status === "queued") {
              return false;
            }
            if (N.status === "completed") {
              n_2("TCPing 5m 补齐已完成", "success");
              await le();
            } else {
              n_2("TCPing 5m 补齐失败", "error");
            }
            return true;
          }
          return true;
        },
        onErrorStop: (B) => {
          const N = readErrorMessage(B, "任务状态");
          o((V) => ({
            ...V,
            status: "failed",
            log: V.log
              ? `${V.log}
${N}`
              : N,
          }));
          n_2(N, "error");
        },
      });
    }
  };
  const onOpenSchedule = () => {
    navigate("/admin/scheduled-tasks?type=database_backup&open=1&from=maintenance");
  };
  const backups = H.data?.backups ?? [];
  const webdavRuntime = H.data?.webdav ?? null;
  const backupsError = H.error ? readErrorMessage(H.error, "备份列表") : "";
  const backupTask = K.data ? K.data.task : undefined;
  const backupTaskError = K.error && !K.data ? readErrorMessage(K.error, "定时备份任务") : "";
  const keepCount =
    backupTaskError || backupTask === undefined
      ? null
      : backupTask?.params?.retention?.mode === "count" && Number(backupTask.params.retention.keepCount) > 0
        ? Number(backupTask.params.retention.keepCount)
        : DEFAULT_KEEP_BACKUPS;
  const onSelectDomain = (i, x, B) => {
    switch (i) {
      case "general":
        ae("basic", B);
        return true;
      case "data":
        ae("tab-database", B);
        return true;
      default:
        return false;
    }
  };
  const onLocalSearchNavigate = (i) => {
    if (i.domain === "general") {
      ae("basic");
      if (i.id === "ip-location") {
        Y(true);
        if (!query.data && !query.loading) {
          query.reload();
        }
      } else if (i.id === "panel-version") {
        it((x) => x + 1);
      }
      return true;
    }
    if (i.domain === "data") {
      ae("tab-database");
      if (i.id === "db-engine") {
        w(true);
        if (!postgresQuery.data && !postgresQuery.loading) {
          postgresQuery.reload();
        }
      } else if (i.id === "db-backup") {
        k(false);
        ee(true);
        onRefreshBackups();
      }
      return true;
    }
    return false;
  };
  const en = P?.currentVersion || M.data?.currentVersion || "";
  const At = P?.currentChannel || versionInfo(en).channel;
  const Wa = At === "alpha" ? "danger" : At === "dev" ? "warning" : "success";
  const Wn = !!(P && P.mode !== "unsupported" && !P.demoMode);
  const _t = X.data?.dbSizeBytes;
  const Gn = (C.data?.warningThresholdMb || 500) * 1024 * 1024;
  const tn = latestVersionFor(en, M.data ?? null);
  const meta =
    tn.hasUpdate === true && tn.latest
      ? `${CHANNEL_LABELS[At]} · 可升 ${tn.latest}`
      : tn.hasUpdate === false
        ? `${CHANNEL_LABELS[At]} · 已是最新`
        : CHANNEL_LABELS[At];
  const loading = !a_data;
  const strip = [
    {
      key: "version",
      label: "运行版本",
      dot: loading ? "neutral" : Wa,
      loading: loading && !en,
      value: en || CHANNEL_LABELS[At],
      meta,
      actionLabel: Wn ? "切换 →" : undefined,
      onClick: Wn
        ? () => {
            ae("basic");
            it((i) => i + 1);
          }
        : undefined,
    },
    {
      key: "storage",
      label: "数据与存储",
      dot: _t != null ? (_t >= Gn * 2 ? "danger" : _t >= Gn ? "warning" : "success") : "neutral",
      loading: loading && _t == null,
      value: _t != null ? formatSize(_t) : a_data?.webdav?.enabled ? "已配 WebDAV" : "管理与备份",
      meta: X.data
        ? `${capabilities?.type === "postgresql" ? "PostgreSQL" : "SQLite"} · ${backups.length} 份备份`
        : "容量占用、备份与保留策略",
      actionLabel: "管理 →",
      active: r === "tab-database",
      onClick: () => ae("tab-database", "forward"),
    },
    {
      key: "agent-link",
      label: "Agent 长连接",
      dot: a_data?.agentLinkStatus.enabled ? "success" : "neutral",
      loading,
      value: a_data?.agentLinkStatus.enabled ? `已连接 ${a_data.agentLinkStatus.connected} 台` : "已关闭",
      meta: a_data?.agentLinkStatus.enabled ? "WebSocket 实时通道" : "被控使用 HTTP 上报",
      actionLabel: r === "basic" ? undefined : "查看 →",
      active: r === "basic",
      onClick: r === "basic" ? undefined : () => ae("basic", "backward"),
    },
  ];
  return (
    <div className="admin-entry-stack min-w-0 max-w-full" data-admin-page-view="settings">
      <SettingsLayout
        activeDomain={r === "tab-database" ? "data" : "general"}
        onSelectDomain={onSelectDomain}
        onLocalSearchNavigate={onLocalSearchNavigate}
        strip={strip}
      >
        {a.loadError && !a_data ? (
          <div className="glass-card">
            <S_2
              kind="error"
              title="设置中心加载失败"
              reason={a.loadError}
              action={{
                label: "重试",
                onClick: () => void a.reload(),
              }}
            />
          </div>
        ) : r === "basic" ? (
          <SettingsOverview
            overview={a_data}
            perfData={perfData}
            perfError={perfError}
            agentReleases={f}
            ipLocation={query.data ?? null}
            ipLocationError={query.error && !query.data ? readErrorMessage(query.error, "IP 归属配置") : ""}
            panelUpdate={P}
            versionCheck={M.data ?? null}
            onboarding={h.data ?? null}
            openChannelSignal={openChannelSignal}
            onOverviewChange={(i) => a.setData((x) => x && i(x))}
            onPerfDataChange={(i) => m(i)}
            onRetryPerf={() => {
              m(null);
              d.reload();
            }}
            onRefreshPanelUpdate={() => void v.reload()}
            onOpenAgentDrawer={() => te(true)}
            onOpenIpLocationDrawer={() => {
              Y(true);
              if (!query.data && !query.loading) {
                query.reload();
              }
            }}
            onSwitchToDatabase={() => ae("tab-database", "forward")}
            onAskConfirm={confirm}
            onAskReauth={reauth}
          />
        ) : (
          <StorageSection
            capabilities={capabilities}
            postgresStatus={postgresQuery.data ?? null}
            storageStatus={X.data ?? null}
            storageLoading={X.loading && !X.data}
            thresholds={C.data ?? null}
            history={F.data ?? []}
            backups={backups}
            webdavRuntime={webdavRuntime}
            backupsError={backupsError}
            backupTask={backupTask}
            backupTaskError={backupTaskError}
            keepCount={keepCount}
            creatingBackup={busy}
            onRetryStorage={() => void le()}
            onCreateBackup={() => void Me()}
            onOpenDbSwitch={() => {
              w(true);
              if (!postgresQuery.data && !postgresQuery.loading) {
                postgresQuery.reload();
              }
            }}
            onOpenBackups={(i = false) => {
              k(i);
              ee(true);
              onRefreshBackups();
              if (backupTaskError) {
                K.reload();
              }
            }}
            onOpenMaintenance={() => pe(true)}
            onOpenRetention={(i) => je(i)}
            onStartUploadRestore={onStartUploadRestore}
            onOpenSchedule={onOpenSchedule}
          />
        )}
      </SettingsLayout>
      <input
        ref={ref}
        type="file"
        className="hidden"
        aria-label="选择数据库备份文件"
        onChange={(i) => {
          const x = i.target.files?.[0];
          if (x) {
            Ua(x);
          }
        }}
      />
      {a_data ? (
        <>
          <InstallSourceDrawer
            open={I}
            initialUrl={a_data.neko_status_url}
            initialMode={a_data.agent_download_mode}
            releases={f}
            latestUrl={latestUrl}
            latestTag={latestTag}
            onSaved={(neko_status_url, agent_download_mode) =>
              a.setData(
                (B) =>
                  B && {
                    ...B,
                    neko_status_url,
                    agent_download_mode,
                  },
              )
            }
            onClose={() => te(false)}
          />
          <IpLocationDrawer open={G} query={query} onAskConfirm={confirm} onClose={() => Y(false)} />
          <DatabaseDrawer
            open={ge}
            capabilities={capabilities}
            postgresQuery={postgresQuery}
            onAskConfirm={confirm}
            onRefresh={onRefresh}
            onClose={() => w(false)}
          />
          <BackupDrawer
            open={W}
            focusWebDav={focusWebDav}
            currentDbType={capabilities?.type || postgresQuery.data?.switch_guide?.currentMode || null}
            liteSupported={capabilities?.maintenance?.backup?.liteSupported !== false}
            webdavConfig={a_data.webdav}
            backups={backups}
            backupsLoading={H.loading && !H.data}
            backupsError={backupsError}
            webdavRuntime={webdavRuntime}
            backupJobs={backupJobs}
            protection={ie.data ?? null}
            keepCount={keepCount}
            backupTaskError={backupTaskError}
            onWebDavConfigSaved={(webdav) =>
              a.setData(
                (x) =>
                  x && {
                    ...x,
                    webdav,
                  },
              )
            }
            onRefreshBackups={onRefreshBackups}
            onAskConfirm={confirm}
            onDownloadHistory={onDownloadHistory}
            onDownloadCurrent={onDownloadCurrent}
            onRestoreFromBackup={(i, x) => void Va(i, x)}
            onStartUploadRestore={onStartUploadRestore}
            onOpenSchedule={onOpenSchedule}
            onSyncJobStarted={onSyncJobStarted}
            onClose={() => ee(false)}
          />
          <RetentionDrawer
            category={category}
            status={X.data ?? null}
            onSaved={le}
            onStartTcpingFill={onStartTcpingFill}
            onClose={() => je(null)}
          />
          <MaintenanceDrawer
            open={ne}
            capabilities={capabilities}
            status={X.data ?? null}
            history={F.data ?? []}
            onAskConfirm={confirm}
            onRefresh={le}
            onClose={() => {
              pe(false);
              Le(["#maintenance", "#tab-maintenance"], "tab-database");
            }}
          />
        </>
      ) : null}
      {dialog}
      {dialog_1}
      <ExportPreflightDrawer
        open={Rt}
        preflight={preflight}
        statusText={statusText}
        busy={busy_1}
        onRefresh={(i) => void Ee(i)}
        onAction={(i, x) => void It(i, x)}
        onClose={() => Je(false)}
      />
      <RestoreConfirm
        state={state}
        onConfirmRestore={() => void Ha()}
        onCancel={() => void $t()}
        onCloseResult={(i) => {
          De({
            open: false,
          });
          if (i) {
            window.location.reload();
          }
        }}
      />
      <RestoreLogDialog
        open={xt.open}
        title={xt.title}
        status={xt.status}
        logText={xt.log}
        onClose={() =>
          o((i) => ({
            ...i,
            open: false,
          }))
        }
      />
    </div>
  );
}
export function prefetch(t, n) {
  return fetchOverview().catch(() => null);
}
export { SettingsPage as default };
