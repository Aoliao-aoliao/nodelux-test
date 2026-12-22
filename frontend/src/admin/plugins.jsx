import { useState, useRef, useEffect, useMemo, useCallback, Fragment, createElement } from "react";
import {
  isSpaHref,
  navigate,
  useEmerge,
  pendingPageData,
  readInitialPageData,
  matchAdminRoute,
} from "./admin-router";
import {
  apiFetch as r_1,
  HttpError as H,
  requestErrors as R_1,
  describeRequestError as d_2,
  resolveRequestError as c_1,
} from "../app/http";
import {
  apiRequest,
  useQuery,
  readErrorMessage,
  Switch,
  Banner,
  Button,
  EmptyState,
  Checkbox,
  FormField,
  Select,
  NumberInput,
  Input,
  KeyValueGrid,
  Drawer,
  useConfirm,
  FormDrawerFooter,
  Badge,
  PageHeader,
  Card,
  SubTabs,
  TabPanel,
  ListToolbar,
  isReauthError,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { ICON_NAMES as S_3, Icon as I_2 } from "../app/Icon";
import { toast as n_2, Dialog as D_2 } from "../app/ui-core";
import { ADMIN_ICON_NAMES, refreshBootstrap, emitPageTitle } from "./admin";
import { StateLines as CA_2 } from "../app/State";
import { useReauthDialog } from "./AdminReauthDialog";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const _encodeURIComponent = encodeURIComponent;
async function pluginRequest(n, fallbackError, s = {}) {
  const c = (s.method || "GET").toUpperCase();
  const r = await apiRequest(n, {
    method: c,
    body: s.body,
    signal: s.signal,
    raw: true,
    fallbackError,
  });
  if (!r || !r.success) {
    throw new H(r?.message || fallbackError, 200, r, c);
  }
  return r;
}
async function pluginRequestData(n, a, s) {
  return (await pluginRequest(n, a, s)).data;
}
async function fetchPlugins(n) {
  const a = await pluginRequest("/api/admin/plugins/", "插件列表加载失败", {
    signal: n,
  });
  return {
    plugins: a.data || [],
    broken: a.broken || [],
  };
}
async function fetchMarket(n = false, a) {
  return (
    (await pluginRequestData(`/api/admin/packages/market${n ? "?refresh=1" : ""}`, "插件市场加载失败", {
      signal: a,
    })) || {
      url: null,
      syncedAt: null,
      warning: null,
      packages: [],
      updates: [],
    }
  );
}
async function fetchThemes(n) {
  const a = await pluginRequest("/api/admin/themes", "主题列表加载失败", {
    signal: n,
  });
  return {
    themes: a.data || [],
    broken: a.broken || [],
  };
}
async function fetchFrontendTheme(n) {
  return (
    (await pluginRequestData("/api/admin/frontend-theme", "前台主题状态加载失败", {
      signal: n,
    })) || {
      active: null,
      preview: null,
    }
  );
}
async function fetchDevMode(n) {
  return !!(
    await pluginRequestData("/api/admin/packages/dev-mode", "开发者模式状态加载失败", {
      signal: n,
    })
  )?.enabled;
}
async function fetchAllPluginData(n) {
  const [a, s, c, frontendTheme, devMode] = await Promise.all([
    fetchPlugins(n),
    fetchMarket(false, n)
      .then((data) => ({
        ok: true,
        data,
      }))
      .catch(() => ({
        ok: false,
        data: {
          url: null,
          syncedAt: null,
          warning: null,
          packages: [],
          updates: [],
        },
      })),
    fetchThemes(n).catch(() => ({
      themes: [],
      broken: [],
    })),
    fetchFrontendTheme(n).catch(() => ({
      active: null,
      preview: null,
    })),
    fetchDevMode(n).catch(() => false),
  ]);
  return {
    plugins: a.plugins,
    brokenPlugins: a.broken,
    themes: c.themes,
    brokenThemes: c.broken,
    market: s.data,
    frontendTheme,
    devMode,
    installEnabled: s.ok,
  };
}
const setPluginEnabled = (n, a) =>
  pluginRequestData(`/api/admin/plugins/${_encodeURIComponent(n)}`, a ? "启用插件失败" : "停用插件失败", {
    method: "PUT",
    body: {
      enabled: a,
    },
  });
const approvePlugin = (n, grants, s = false) =>
  pluginRequestData(`/api/admin/plugins/${_encodeURIComponent(n)}/approve`, "批准权限失败", {
    method: "PUT",
    body: s
      ? {
          grants,
          pending: true,
        }
      : {
          grants,
        },
  });
const fetchPluginSettings = (n, a) =>
  pluginRequestData(`/api/admin/plugins/${_encodeURIComponent(n)}/settings`, "设置加载失败", {
    signal: a,
  });
async function savePluginSettings(plugin_id, settings, s) {
  return (
    (await pluginRequestData(
      `/api/admin/plugins/${_encodeURIComponent(plugin_id)}/settings`,
      "保存设置失败",
      {
        method: "PUT",
        body: {
          settings,
          expectedRevision: s,
        },
      },
    )) || {
      revision: s + 1,
    }
  );
}
const fetchPluginData = (n, a) =>
  pluginRequestData(`/api/admin/plugins/${_encodeURIComponent(n)}/data`, "存储概览加载失败", {
    signal: a,
  });
async function clearPluginData(n) {
  await pluginRequest(`/api/admin/plugins/${_encodeURIComponent(n)}/data`, "清空数据失败", {
    method: "DELETE",
  });
}
async function fetchUsage(n) {
  return (
    (await pluginRequestData("/api/admin/plugins/usage", "资源消耗加载失败", {
      signal: n,
    })) || {
      plugins: {},
    }
  );
}
const installPackage = (body) =>
  pluginRequestData("/api/admin/packages/install", "安装失败", {
    method: "POST",
    body,
  });
async function uninstallPackage(n, a, s) {
  await pluginRequest(
    `/api/admin/packages/${_encodeURIComponent(n)}/${_encodeURIComponent(a)}?data=${_encodeURIComponent(s)}`,
    "卸载失败",
    {
      method: "DELETE",
    },
  );
}
async function setDevMode(n) {
  return (
    (await pluginRequestData(
      "/api/admin/packages/dev-mode",
      n ? "开启开发者模式失败" : "关闭开发者模式失败",
      {
        method: "PUT",
        body: {
          enabled: n,
        },
      },
    )) || {
      enabled: n,
    }
  );
}
async function fetchDevFolders(n = false, a) {
  return (
    (await pluginRequestData(
      "/api/admin/packages/dev-folders",
      n ? "重新扫描开发目录失败" : "开发目录加载失败",
      {
        method: n ? "POST" : "GET",
        signal: a,
      },
    )) || {
      folders: [],
    }
  );
}
function packageFormData(n, a = false) {
  const formData = new FormData();
  formData.append("package", n);
  if (a) {
    formData.append("acceptPermissions", "true");
  }
  return pluginRequestData("/api/admin/packages/dev-install", "安装开发包失败", {
    method: "POST",
    body: formData,
  });
}
const installFromDir = (dir, a = false) =>
  pluginRequestData("/api/admin/packages/dev-install", "从目录安装开发包失败", {
    method: "POST",
    body: a
      ? {
          dir,
          acceptPermissions: true,
        }
      : {
          dir,
        },
  });
const reloadDevPackage = (n, a = false) =>
  pluginRequestData(`/api/admin/packages/dev-reload/${_encodeURIComponent(n)}`, "重新加载开发包失败", {
    method: "POST",
    body: a
      ? {
          acceptPermissions: true,
        }
      : {},
  });
const fetchPageFrame = (n, a, s) =>
  pluginRequestData(
    `/api/admin/plugins/${_encodeURIComponent(n)}/pages/${_encodeURIComponent(a)}/frame`,
    "插件页面加载失败",
    {
      method: "POST",
      signal: s,
    },
  );
async function fetchPluginPageHtml(pluginId, id, s) {
  const c = `/admin/plugins/${_encodeURIComponent(pluginId)}/pages/${_encodeURIComponent(id)}`;
  const r = await r_1(c, {
    method: "GET",
    cache: "no-store",
    signal: s,
    headers: {
      Accept: "text/html, application/json",
    },
  });
  if (r.redirected && r.url) {
    try {
      const I = new URL(r.url, location.href);
      if (I.pathname === "/admin/plugins" && I.searchParams.has("plugin")) {
        return {
          plugin: {
            id: pluginId,
            name: pluginId,
          },
          page: {
            id,
            title: "插件页面",
          },
          frameSrc: null,
          redirectTo: I.pathname + I.search + I.hash,
        };
      }
    } catch {}
  }
  const b = (await r.text()).match(/<script[^>]*id=["']ds-page-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (b && b[1]) {
    try {
      const I = JSON.parse(b[1]);
      if (I && I.data && typeof I.data === "object") {
        return I.data;
      }
    } catch {}
  }
  if (r.status === 404) {
    return {
      plugin: {
        id: pluginId,
        name: pluginId,
      },
      page: {
        id,
        title: "页面不可用",
      },
      frameSrc: null,
      unavailableReason: "这个插件页面不可用或插件未启用",
    };
  }
  throw r.ok
    ? new H("插件页面上下文格式异常", r.status || 200, null, "GET")
    : new H("插件页面上下文加载失败", r.status, null, "GET");
}
async function setThemeActive(active) {
  return (
    (await pluginRequestData("/api/admin/frontend-theme", active ? "启用主题失败" : "停用主题失败", {
      method: "PUT",
      body: {
        id: active,
      },
    })) || {
      active,
      preview: null,
    }
  );
}
async function setThemePreview(preview) {
  return (
    (await pluginRequestData(
      "/api/admin/frontend-theme/preview",
      preview ? "开启主题预览失败" : "结束主题预览失败",
      {
        method: "PUT",
        body: {
          id: preview,
        },
      },
    )) || {
      active: null,
      preview,
    }
  );
}
function themeUploadFormData(n, a) {
  const formData = new FormData();
  formData.append("checkActive", "1");
  if (a) {
    formData.append("replaceActiveId", a);
  }
  formData.append("package", n);
  return pluginRequestData("/api/admin/frontend-theme/upload", "上传主题包失败", {
    method: "POST",
    body: formData,
  });
}
function fetchThemeSettings(n, a) {
  return pluginRequestData(
    `/api/admin/frontend-theme/${_encodeURIComponent(n)}/settings`,
    "加载主题设置失败",
    {
      signal: a,
    },
  );
}
async function saveThemeSettings(theme_id, a, s) {
  const c = await pluginRequestData(
    `/api/admin/frontend-theme/${_encodeURIComponent(theme_id)}/settings`,
    "保存主题设置失败",
    {
      method: "PUT",
      body: {
        settings: a,
        expectedRevision: s,
      },
    },
  );
  return {
    revision: Number(c?.revision) || s + 1,
    settings: c?.settings || a,
    resolved: c?.resolved || a,
  };
}
async function resetThemeSettings(n) {
  const a = await pluginRequestData(
    `/api/admin/frontend-theme/${_encodeURIComponent(n)}/settings`,
    "恢复默认设置失败",
    {
      method: "DELETE",
    },
  );
  return {
    revision: Number(a?.revision) || 0,
    settings: a?.settings || {},
    resolved: a?.resolved || {},
  };
}
const KNOWN_ICONS = new Set([...S_3, ...ADMIN_ICON_NAMES]);
function safeIcon(icon) {
  if (icon && KNOWN_ICONS.has(icon)) {
    return icon;
  }
  return "extension";
}
const STATE_LABELS = {
  enabled: "运行中",
  starting: "启动中",
  stopping: "停用中",
  "pending-approval": "待批准",
  disabled: "已停用",
};
const FAILURE_LABELS = {
  start: "启动失败",
  stop: "停用失败",
  exit: "运行中退出",
  limit: "超出资源限制",
};
function stateLabel(n, failure) {
  if (n === "failed") {
    return (failure && FAILURE_LABELS[failure]) || "运行失败";
  }
  return (n && STATE_LABELS[n]) || String(n || "已停用");
}
function stateTone(state) {
  if (state === "enabled") {
    return "success";
  }
  if (state === "pending-approval" || state === "starting" || state === "stopping") {
    return "warning";
  }
  if (state === "failed") {
    return "danger";
  }
  return "neutral";
}
function stateHint(n) {
  const n_state = n.state;
  if (n_state === "enabled") {
    return "";
  }
  if (n_state === "pending-approval") {
    return "插件待批准权限，批准后可使用";
  }
  if (n_state === "starting") {
    return "插件正在启动";
  }
  if (n_state === "stopping") {
    return "插件正在停用";
  }
  if (n.revoked) {
    return "插件已被官方撤回，可卸载或更新到新版本";
  }
  if (n_state === "disabled" && n.error) {
    return n.error;
  }
  if (n_state === "failed") {
    return `插件未运行：${stateLabel(n_state, n.failure)}，处理后可使用`;
  }
  return "插件已停用，启用后可使用";
}
function sourceBadge(n) {
  if (n.dev) {
    return "开发包";
  }
  if (n.source === "builtin") {
    return "内置";
  }
  if (n.official || n.source === "bundled") {
    return "官方";
  }
  if (n.installSource?.source === "market") {
    return "官方市场";
  }
  return "第三方";
}
function sourceDescription(plugin) {
  if (plugin.dev || plugin.installSource?.source === "dev") {
    if (plugin.installSource?.from === "dir" && plugin.installSource.dir) {
      return `开发包（未审核，目录 ${plugin.installSource.dir}）`;
    }
    if (plugin.installSource?.from === "upload") {
      return "开发包（未审核，上传）";
    }
    return "开发包（未审核）";
  }
  if (plugin.source === "builtin") {
    return "内置功能";
  }
  if (plugin.official || plugin.source === "bundled") {
    return "官方插件";
  }
  if (plugin.installSource?.source === "market") {
    return "官方市场（已审核）";
  }
  return "第三方插件";
}
function sourceLabel(n) {
  if (n.source === "builtin") {
    return "内置";
  }
  if (n.official || n.source === "bundled") {
    return "官方";
  }
  if (n.type === "theme") {
    return "前台主题";
  }
  return "社区·已审核";
}
function grantSummary(n, a = "list") {
  const s = Array.isArray(n?.high) ? n.high : [];
  const c = Number(n?.highCount) || s.length;
  let r = 0;
  const l = [];
  for (const A of s) {
    const B = Array.isArray(A.keys) ? A.keys : [];
    const T = B[0] ? String(B[0]) : "";
    let h = "";
    if (T.startsWith("net:outbound:")) {
      r += B.length;
    } else if (T === "secrets") {
      h = "保存密钥";
    } else if (T === "pages") {
      h = "后台页面";
    } else if (T === "http:admin") {
      h = "后台接口";
    } else if (T.startsWith("tools:write:")) {
      h = "MCP 写入工具";
    } else if (A.title) {
      h = String(A.title);
    }
    if (h && !l.includes(h)) {
      l.push(h);
    }
  }
  const b = [];
  if (r > 0) {
    b.push(`${r} 个外网域名`);
  }
  for (const A of l) {
    b.push(A);
  }
  const I = r > 1 || s.length > 3 || b.length > 2;
  const U =
    a === "drawer"
      ? "详见下方「权限与安全」"
      : a === "page"
        ? "批准后可打开此页面"
        : I
          ? "在详情查看完整清单"
          : "批准后启动";
  if (!b.length) {
    return `申请 ${c} 项高风险权限，${U}`;
  }
  if (I) {
    const A = b.length > 2 ? `含 ${b[0]}、${b[1]}等` : b.length === 2 ? `含 ${b[0]}与${b[1]}` : `含 ${b[0]}`;
    return `申请 ${c} 项高风险权限（${A}），${U}`;
  }
  return `申请 ${c} 项高风险权限（${b.join("、")}），${U}`;
}
function formatBytes(n) {
  const a = Number(n) || 0;
  if (a < 1024) {
    return `${a} B`;
  }
  const s = a / 1024;
  if (s < 1024) {
    return `${Math.round(s * 10) / 10} KB`;
  }
  return `${Math.round((s / 1024) * 10) / 10} MB`;
}
function categoryCounts(n) {
  const a = {
    all: n.length,
    official: 0,
    "网络与 DNS": 0,
    运维与安全: 0,
    通知与告警: 0,
    主题外观: 0,
  };
  for (const s of n) {
    if (s.official) {
      a.official += 1;
    }
    const c = s.type === "theme" ? "主题外观" : s.category;
    if (c && Object.hasOwn(a, c)) {
      a[c] += 1;
    }
  }
  return a;
}
function filterMarket(n, a, s) {
  const c = s.trim().toLowerCase();
  return n.filter((r) => {
    const l = r.type === "theme" ? "主题外观" : r.category || "";
    if (a === "all" || (a === "official" && !!r.official) || l === a) {
      if (c) {
        return `${r.name} ${r.id} ${r.description || ""} ${l} ${r.author || ""}`.toLowerCase().includes(c);
      }
      return true;
    }
    return false;
  });
}
function filterInstalledPlugins(n, a, s) {
  if (a === "theme") {
    return [];
  }
  const c = s.trim().toLowerCase();
  return n.filter((r) => {
    const l = r.source === "external" ? "external" : "builtin";
    if (a !== "all" && l !== a) {
      return false;
    }
    if (c) {
      return `${r.name} ${r.id} ${r.description || ""} ${r.group || ""}`.toLowerCase().includes(c);
    }
    return true;
  });
}
function filterInstalledThemes(n, a, s) {
  if (a !== "all" && a !== "theme") {
    return [];
  }
  const c = s.trim().toLowerCase();
  return n.filter((r) => {
    if (c) {
      return `${r.name} ${r.id} ${r.description || ""} 主题`.toLowerCase().includes(c);
    }
    return true;
  });
}
function errorCode(n) {
  const a = n?.payload;
  if (typeof a?.code === "string") {
    return a.code;
  }
  if (typeof a?.errorCode === "string") {
    return a.errorCode;
  }
  return "";
}
const FRAME_PROTOCOL_VERSION = 1;
const MIN_FRAME_HEIGHT = 120;
const MAX_FRAME_HEIGHT = 20000;
const THEME_TOKEN_MAP = {
  "--surface-bg": "--bg-color",
  "--inner-surface-bg": "--fill-1",
  "--inner-active-surface-bg": "--fill-3",
  "--small-element-surface-bg": "--fill-1",
  "--small-element-on-card-surface-bg": "--fill-1",
  "--small-element-hover-surface-bg": "--hover-bg-color",
  "--table-surface-bg": "--card-surface-bg",
  "--thead-surface-bg": "--fill-1",
  "--border-accent-color": "--accent-color",
  "--light-border-color": "--divider-color",
  "--dark-border-color": "--border-hover-color",
  "--accent-base-color": "--accent-color",
  "--accent-surface-color": "--accent-light-color",
  "--theme-transition-duration": "--transition-speed",
  "--transition-fast": {
    literal: "150ms",
  },
  "--transition-normal": {
    literal: "200ms",
  },
  "--progress-fill-color": "--accent-color",
  "--offline-overlay-bg": "--fill-1",
  "--offline-overlay-opacity": {
    literal: "0.6",
  },
  "--color-surface": "--bg-color",
  "--color-card-surface": "--card-surface-bg",
  "--color-inner-surface": "--fill-1",
  "--color-inner-active-surface": "--fill-3",
  "--color-overlay-surface": "--overlay-surface-bg",
  "--color-small-element-surface": "--fill-1",
  "--color-small-element-on-card-surface": "--fill-1",
  "--color-small-element-hover-surface": "--hover-bg-color",
  "--color-table-surface": "--card-surface-bg",
  "--color-thead-surface": "--fill-1",
  "--color-text-primary": "--text-color",
  "--color-text-secondary": "--secondary-text-color",
  "--color-border": "--border-color",
  "--color-border-accent": "--accent-color",
  "--color-accent": "--accent-color",
  "--color-accent-hover": "--accent-hover-color",
  "--color-accent-surface": "--accent-light-color",
  "--color-success": "--success-color",
  "--color-warning": "--warning-color",
  "--color-error": "--error-color",
  "--color-info": "--info-color",
  "--color-network-quality-no-data": "--quality-no-data",
  "--color-network-quality-good": "--quality-good",
  "--color-network-quality-warning": "--quality-warning",
  "--color-network-quality-critical": "--quality-critical",
  "--color-status-online": "--status-online-color",
  "--color-status-offline": "--status-offline-color",
  "--color-status-warning": "--status-warning-color",
};
function safeApiPath(path) {
  const a = String(path || "/");
  if (/[\\\u0000-\u001f\u007f]/.test(a) || /^[a-z][a-z0-9+.-]*:/i.test(a) || a.startsWith("//")) {
    return null;
  }
  const s = [];
  const c = a.split("?")[0].split("#")[0];
  for (const r of c.split("/")) {
    if (r === "" || r === ".") {
      continue;
    }
    let l;
    try {
      l = decodeURIComponent(r);
    } catch {
      return null;
    }
    if (l === ".." || l === "." || l.includes("/") || l.includes("\\")) {
      return null;
    }
    s.push(l);
  }
  return `/${s.map(encodeURIComponent).join("/")}`;
}
function safeNavigateHref(href) {
  const a = String(href || "");
  if (!a || /[\\\u0000-\u001f\u007f]/.test(a) || /^[a-z][a-z0-9+.-]*:/i.test(a)) {
    return null;
  }
  try {
    const s = new URL(a, window.location.origin);
    if (s.origin !== window.location.origin) {
      return null;
    }
    return s.pathname + s.search + s.hash;
  } catch {
    return null;
  }
}
function bridgeError(n, a, s, c) {
  const r = new Error(n);
  r.code = a;
  if (s !== undefined) {
    r.status = s;
  }
  if (c !== undefined) {
    r.details = c;
  }
  return r;
}
function toBridgeError(n, method) {
  const s = d_2(n, "操作", {
    method,
  });
  const s_kind = s.kind;
  const r =
    s_kind === "auth"
      ? "PLUGIN_UI_AUTH"
      : s_kind === "unknown" || s_kind === "network"
        ? "PLUGIN_UI_NETWORK"
        : "PLUGIN_UI_ERROR";
  const l = n?.status;
  return bridgeError(
    s.message || "请求已取消",
    r,
    typeof l === "number" && Number.isFinite(l) ? l : undefined,
    {
      kind: s_kind,
    },
  );
}
function connectPluginFrame(
  n,
  { pluginId, nonce, frameSrc, tokens, display, onRevoke, onCloseDrawer, onConfirm },
) {
  let B = null;
  let T = false;
  let h = 0;
  let H = 0;
  let C = false;
  const V = () => document.documentElement.classList.contains("dark");
  const q = (f) => {
    if (!(T || !B)) {
      B.postMessage({
        ...f,
        v: FRAME_PROTOCOL_VERSION,
      });
    }
  };
  const Q = () => {
    H = 0;
    const f = n.getBoundingClientRect();
    const window_visualViewport = window.visualViewport;
    const $ = window_visualViewport?.offsetTop || 0;
    const top = Math.max(0, Math.min(f.height, $ - f.top));
    const X = Math.min(f.height, $ + (window_visualViewport?.height || window.innerHeight) - f.top);
    q({
      t: "evt",
      name: "viewport.changed",
      data: {
        top,
        height: Math.max(0, X - top),
      },
    });
  };
  const v = () => {
    if (C && !H) {
      H = requestAnimationFrame(Q);
    }
  };
  const p = (f) => {
    if (C !== f) {
      C = f;
      if (f) {
        window.addEventListener("scroll", v, true);
        window.addEventListener("resize", v);
        window.visualViewport?.addEventListener("resize", v);
        window.visualViewport?.addEventListener("scroll", v);
        Q();
      } else {
        window.removeEventListener("scroll", v, true);
        window.removeEventListener("resize", v);
        window.visualViewport?.removeEventListener("resize", v);
        window.visualViewport?.removeEventListener("scroll", v);
        cancelAnimationFrame(H);
        H = 0;
      }
    }
  };
  const u = (f) => {
    if (!T) {
      T = true;
      p(false);
      if (B) {
        try {
          B.close();
        } catch {}
      }
      B = null;
      if (f) {
        onRevoke?.(f);
      }
    }
  };
  const D = () => {
    const f = getComputedStyle(document.documentElement);
    const tokens_1 = {};
    for (const P of tokens) {
      let X = f.getPropertyValue(P).trim();
      if (!X) {
        const ee = THEME_TOKEN_MAP[P];
        if (typeof ee === "string") {
          X = f.getPropertyValue(ee).trim();
        } else if (ee) {
          X = ee.literal;
        }
      }
      if (X) {
        tokens_1[P] = X;
      }
    }
    const dark = V();
    n.style.colorScheme = dark ? "dark" : "light";
    return {
      tokens: tokens_1,
      dark,
      glass: document.documentElement.getAttribute("data-glass") === "on",
    };
  };
  const R = (f) => {
    const g = Math.min(Math.max(MIN_FRAME_HEIGHT, Math.ceil(f)), MAX_FRAME_HEIGHT);
    n.style.height = `${g}px`;
    v();
    return g;
  };
  const ae = async (f) => {
    const g = safeApiPath(f.path);
    if (!g) {
      throw bridgeError("接口路径不合法", "PLUGIN_UI_BAD_PATH", 400);
    }
    const $ = String(f.method || "GET").toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes($)) {
      throw bridgeError("不支持的方法", "PLUGIN_UI_BAD_METHOD", 400);
    }
    const P = new URL(`/api/plugins/${encodeURIComponent(pluginId)}${g}`, window.location.origin);
    if (f.query && typeof f.query === "object") {
      for (const [re, W] of Object.entries(f.query)) {
        if (W != null) {
          P.searchParams.set(String(re).slice(0, 100), String(W).slice(0, 2000));
        }
      }
    }
    const X = {
      method: $,
      redirect: "manual",
      headers: {},
    };
    if ($ !== "GET" && f.body !== undefined && f.body !== null) {
      X.headers["Content-Type"] = "application/json";
      X.body = JSON.stringify(f.body);
    }
    let ee;
    let se;
    try {
      ee = await r_1(P.pathname + P.search, X);
      se = await ee.text();
    } catch (error) {
      throw toBridgeError(error, $);
    }
    let ne = null;
    if (se) {
      try {
        ne = JSON.parse(se);
      } catch {
        ne = {
          raw: se.slice(0, 4000),
        };
      }
    }
    if (
      !ee.ok &&
      ["unknown", "network"].includes(
        R_1.classify({
          method: $,
          status: ee.status,
          payload: ne,
        }),
      )
    ) {
      throw toBridgeError(
        Object.assign(new Error("gateway"), {
          status: ee.status,
          payload: ne,
        }),
        $,
      );
    }
    return {
      status: ee.status,
      json: ne,
    };
  };
  const N = async (f, g) => {
    switch (f) {
      case "api":
        return ae(g);
      case "theme.get":
        return D();
      case "resize": {
        const $ = Number(g.height);
        if (!Number.isFinite($)) {
          throw bridgeError("height 必须是数字", "PLUGIN_UI_BAD_HEIGHT");
        }
        return {
          height: R($),
        };
      }
      case "toast": {
        const $ = ["success", "error", "warning", "info"].includes(String(g.tone)) ? String(g.tone) : "info";
        n_2(String(g.text || "").slice(0, 500), $);
        return null;
      }
      case "confirm":
        if (onConfirm) {
          return onConfirm({
            title: String(g.title || "确认操作").slice(0, 100),
            content: String(g.content || "").slice(0, 1000),
            confirmText: String(g.confirmText || "确认").slice(0, 20),
            cancelText: String(g.cancelText || "取消").slice(0, 20),
            danger: g.danger === true,
          });
        }
        return false;
      case "navigate": {
        const $ = safeNavigateHref(g.href);
        if (!$) {
          throw bridgeError("只能跳转站内地址", "PLUGIN_UI_BAD_NAVIGATE");
        }
        if (isSpaHref($)) {
          navigate($);
        } else {
          window.location.assign($);
        }
        return null;
      }
      default:
        throw bridgeError(`未知方法 ${f}`, "PLUGIN_UI_UNKNOWN_METHOD");
    }
  };
  const O = async (f) => {
    if (T) {
      return;
    }
    const f_data = f.data;
    if (!(!f_data || f_data.v !== FRAME_PROTOCOL_VERSION)) {
      if (f_data.t === "evt") {
        if (f_data.name === "drawer.dismiss" && onCloseDrawer) {
          onCloseDrawer();
        }
        if (f_data.name === "modal.visible" && display !== "drawer") {
          const $ = f_data.data;
          p($?.open === true);
        }
        if (f_data.name === "resize") {
          const $ = f_data.data;
          if ($ && Number.isFinite(Number($.height))) {
            R(Number($.height));
          }
        }
        return;
      }
      if (!(f_data.t !== "req" || !Number.isInteger(f_data.id))) {
        try {
          const $ = await N(
            String(f_data.method || ""),
            f_data.params && typeof f_data.params === "object" ? f_data.params : {},
          );
          q({
            t: "res",
            id: f_data.id,
            result: $ === undefined ? null : $,
          });
        } catch (error) {
          const P = error;
          q({
            t: "res",
            id: f_data.id,
            error: {
              code: P?.code || "PLUGIN_UI_ERROR",
              message: P?.message || "请求失败",
              status: P?.status,
              details: P?.details,
            },
          });
        }
      }
    }
  };
  const j = (f) => {
    if (T || !n.contentWindow || f.source !== n.contentWindow) {
      return;
    }
    const f_data = f.data;
    if (
      !(!f_data || f_data.v !== FRAME_PROTOCOL_VERSION || f_data.t !== "evt" || f_data.name !== "ready") &&
      !(f_data.nonce !== nonce || !f.ports || !f.ports[0])
    ) {
      if (B) {
        u("插件页面已重新加载，与后台的连接已断开。");
        return;
      }
      B = f.ports[0];
      B.onmessage = ($) => {
        O($);
      };
      B.start();
    }
  };
  window.addEventListener("message", j);
  const z = new MutationObserver(() => {
    if (!T && B) {
      q({
        t: "evt",
        name: "theme.changed",
        data: D(),
      });
    }
  });
  z.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-glass", "data-wallpaper", "style"],
  });
  const K = () => {
    h += 1;
    if (h > 1) {
      u("插件页面已跳转，与后台的连接已断开。");
    }
  };
  n.addEventListener("load", K);
  R(MIN_FRAME_HEIGHT);
  n.style.colorScheme = V() ? "dark" : "light";
  n.src = `${frameSrc}#${nonce}${V() ? ";dark" : ""}${display === "drawer" ? ";drawer" : ""}`;
  return () => {
    u();
    z.disconnect();
    window.removeEventListener("message", j);
    n.removeEventListener("load", K);
  };
}
function ShowcaseSection({ showcase, onOpenShots }) {
  const s = showcase?.highlights || [];
  const c = (showcase?.screenshots || []).filter((r) => !!r?.src);
  return (
    <>
      {s.length > 0 ? (
        <div className="pm-drawer-section">
          <h3 className="pm-drawer-label">功能说明</h3>
          <div className="flex flex-col gap-2">
            {s.map((r, l) => (
              <div className="surface-tile pm-feature-item" key={`${r.title}-${l}`}>
                <div className="pm-feature-title">{r.title}</div>
                {r.desc ? <div className="pm-feature-desc">{r.desc}</div> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {c.length > 0 ? (
        <div className="pm-drawer-section">
          <div className="flex items-center justify-between gap-2">
            <h3 className="pm-drawer-label">界面预览</h3>
            <span className="pm-summary-text">点击放大查看</span>
          </div>
          <div className="pm-shots-grid">
            {c.map((r, l) => (
              <button
                type="button"
                className="pm-shot-card"
                onClick={() => onOpenShots(c, l)}
                key={`${r.src}-${l}`}
              >
                <img src={r.src} alt={r.title} className="pm-shot-img" />
                <span className="pm-shot-caption">
                  <span className="pm-feature-title">{r.title}</span>
                  {r.caption ? <span className="pm-feature-desc">{r.caption}</span> : null}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
function GrantsDisclosure({ grants, defaultOpen, showRuntimeNote, disclosureKey }) {
  if (!grants || grants.total <= 0) {
    return null;
  }
  return (
    <details
      className="surface-tile pm-disclosure"
      {...(defaultOpen
        ? {
            open: true,
          }
        : {})}
      key={disclosureKey}
    >
      <summary className="pm-disclosure-summary">
        <span>权限与安全</span>
        <span className="pm-disclosure-meta">
          {grants.highCount > 0
            ? `含 ${grants.highCount} 项高风险，共 ${grants.total} 项`
            : `常规权限 ${grants.total} 项`}
        </span>
      </summary>
      <div className="pm-disclosure-body">
        {grants.high.map((r, l) => (
          <div className="flex items-start justify-between gap-2.5" key={`${r.title}-${l}`}>
            <div>
              <div className="pm-feature-title">{r.title}</div>
              {r.desc ? <div className="pm-feature-desc">{r.desc}</div> : null}
            </div>
            <Badge tone="warning">高风险</Badge>
          </div>
        ))}
        {grants.normal.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {grants.normal.map((r, l) => (
              <span className="pm-grant-tag" key={`${r.title}-${l}`}>
                {r.title}
              </span>
            ))}
          </div>
        ) : null}
        {showRuntimeNote ? (
          <p className="pm-note">外部插件运行于独立工作进程，调用能力受主控白名单约束，并非系统级沙箱。</p>
        ) : null}
      </div>
    </details>
  );
}
function ScreenshotViewer({ items, index, onIndexChange, onClose }) {
  if (!items.length) {
    return null;
  }
  const r = ((index % items.length) + items.length) % items.length;
  const l = items[r];
  return (
    <D_2
      title={l.title || "界面预览"}
      description={l.caption || undefined}
      size="wide"
      onClose={onClose}
      footer={
        <div className="admin-drawer-foot">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              icon="previous"
              disabled={items.length <= 1}
              onClick={() => onIndexChange(r - 1)}
            >
              上一张
            </Button>
            <span className="pm-summary-text admin-mono">
              {r + 1}
              {" / "}
              {items.length}
            </span>
            <Button size="sm" icon="next" disabled={items.length <= 1} onClick={() => onIndexChange(r + 1)}>
              下一张
            </Button>
          </div>
          <Button size="sm" onClick={onClose}>
            关闭预览
          </Button>
        </div>
      }
    >
      <img src={l.src} alt={l.title} className="pm-shot-img pm-shot-img--viewer" />
    </D_2>
  );
}
function rangeHint(n) {
  const a = [];
  const s = typeof n.minimum === "number";
  const c = typeof n.maximum === "number";
  if (s && c) {
    a.push(`范围 ${n.minimum}–${n.maximum}`);
  } else if (s) {
    a.push(`不小于 ${n.minimum}`);
  } else if (c) {
    a.push(`不大于 ${n.maximum}`);
  }
  if (n.default !== undefined && n.default !== null) {
    a.push(`留空默认 ${String(n.default)}`);
  }
  return a.join("，");
}
function resolvedSettings(n) {
  const a = n.schema?.properties || {};
  const s = n.resolved || n.settings || {};
  const c = {};
  for (const [r, l] of Object.entries(a)) {
    c[r] = Object.prototype.hasOwnProperty.call(s, r) ? s[r] : l.default;
  }
  return c;
}
function settingsPayload(n, a) {
  const s = {};
  for (const [c, r] of Object.entries(n)) {
    if (r.type === "array" || r.type === "object") {
      continue;
    }
    const l = a[c];
    if (r.type === "boolean") {
      s[c] = !!l;
    } else if (r.type === "number" || r.type === "integer") {
      if (l !== "" && l !== undefined && l !== null) {
        s[c] = Number(l);
      }
    } else {
      s[c] = l == null ? "" : String(l);
    }
  }
  return s;
}
function PluginDrawer({
  plugin,
  installEnabled,
  busy,
  runtimeRefreshKey = 0,
  onClose,
  onToggle,
  onApprove,
  onClearData,
  onUninstall,
  onOpenEntry,
  onOpenShots,
}) {
  const [T, h] = useState(null);
  const [H, C] = useState({});
  const [V, q] = useState({});
  const [Q, v] = useState(false);
  const p = plugin?.id ?? "";
  const u = !!plugin?.hasSettingsSchema;
  const D = plugin?.source ?? "";
  const R = !!plugin?.enabled;
  const ae = plugin?.state ?? "";
  const N = useRef(p);
  N.current = p;
  const O = useQuery(
    async (w) => {
      const S = await fetchPluginSettings(p, w);
      if (!w.aborted) {
        h(S);
        const E = resolvedSettings(S);
        C(E);
        q(E);
      }
      return S;
    },
    [p, u],
    {
      enabled: !!(p && u),
    },
  );
  useEffect(() => {
    h(null);
    C({});
    q({});
  }, [p, u]);
  const j = useQuery(
    async (w) => {
      const S = p;
      const [E, x] = await Promise.allSettled([fetchPluginData(S, w), fetchUsage(w)]);
      return {
        pluginId: S,
        dataSummary: E.status === "fulfilled" ? E.value : null,
        dataError: E.status === "rejected",
        usagePayload: x.status === "fulfilled" ? x.value : null,
        usageError: x.status === "rejected",
      };
    },
    [p, D, R, ae, runtimeRefreshKey],
    {
      enabled: !!(p && D === "external"),
      keepPrevious: true,
    },
  );
  const z = j.data && j.data.pluginId === p ? j.data : null;
  const K = z ? z.dataSummary : (plugin?.data ?? null);
  const f = z?.dataError ?? false;
  const g = z?.usagePayload ?? null;
  const $ = z?.usageError ?? false;
  const P = useMemo(() => {
    const w = T?.schema?.properties;
    if (!w) {
      return false;
    }
    const S = settingsPayload(w, H);
    const E = settingsPayload(w, V);
    const x = new Set([...Object.keys(S), ...Object.keys(E)]);
    for (const M of x) {
      if (S[M] !== E[M]) {
        return true;
      }
    }
    return false;
  }, [T, H, V]);
  const X = useCallback(
    async (w) => {
      w.preventDefault();
      if (!plugin || !T || Q) {
        return;
      }
      const plugin_id = plugin.id;
      const E = T.revision || 0;
      const x = T.schema?.properties || {};
      const M = settingsPayload(x, H);
      v(true);
      try {
        const Re = await savePluginSettings(plugin_id, M, E);
        if (N.current !== plugin_id) {
          return;
        }
        h(
          (me) =>
            me && {
              ...me,
              revision: Re.revision,
              settings: M,
            },
        );
        q({
          ...H,
        });
        n_2("设置已保存", "success");
      } catch (error) {
        if (N.current !== plugin_id) {
          return;
        }
        if (errorCode(error) === "PLUGIN_SETTINGS_CONFLICT") {
          n_2("设置已在别处修改，已载入最新值，本次修改未保存", "warning");
          O.reload();
        } else {
          let me = null;
          const ie = await c_1(error, "保存设置", {
            method: "PUT",
            readBack: async () => {
              me = await fetchPluginSettings(plugin_id);
              if ((Number(me.revision) || 0) <= E) {
                return false;
              }
              const ce = me.settings || {};
              if (
                Object.entries(x).every(([Pe, Me]) => {
                  if (Me.type === "array" || Me.type === "object") {
                    return true;
                  }
                  return ce[Pe] === M[Pe];
                })
              ) {
                return true;
              }
              return null;
            },
          });
          if (N.current !== plugin_id) {
            return;
          }
          if (ie.kind === "done" && me) {
            const ce = me;
            const ge = resolvedSettings(ce);
            h(ce);
            C(ge);
            q(ge);
            n_2("设置已保存", "success");
          } else {
            if (ie.message) {
              n_2(ie.message, ie.kind === "unknown" ? "warning" : "error");
            }
          }
        }
      } finally {
        v(false);
      }
    },
    [plugin, T, H, Q, O.reload],
  );
  const ee = useMemo(() => {
    if (!plugin) {
      return [];
    }
    const w = new Set(plugin.primaryAction?.href ? [plugin.primaryAction.href] : []);
    const S = [];
    for (const E of plugin.pages || []) {
      const href = `/admin/plugins/${plugin.id}/pages/${E.id}`;
      if (!w.has(href)) {
        w.add(href);
        S.push({
          title: E.title,
          href,
          label: "打开",
        });
      }
    }
    for (const E of plugin.details?.settings || []) {
      if (!E.href || !w.has(E.href)) {
        if (E.href) {
          w.add(E.href);
        }
        S.push({
          title: E.title,
          desc: E.desc,
          href: E.href,
          label: E.label || "打开",
        });
      }
    }
    return S;
  }, [plugin]);
  if (!plugin) {
    return null;
  }
  const se = !!plugin.enabled && plugin.state === "enabled";
  const ne = stateHint(plugin);
  const re = plugin.showcase?.overview || plugin.description;
  const plugin_grantGroups = plugin.grantGroups;
  const ye = !!(plugin_grantGroups && plugin_grantGroups.total > 0);
  const showRuntimeNote = plugin.source === "external";
  const ve = plugin.details?.whenDisabled || [];
  const Y = g?.plugins?.[plugin.id] ?? null;
  const Ce = g?.runner ?? null;
  const Xe = K?.onUninstall || plugin.data?.onUninstall || "keep";
  const we = busy || Q;
  const Ae = O.error ? readErrorMessage(O.error, "设置") : "";
  const G = [
    {
      key: "mem",
      label: "内存",
      value: $ ? "读取失败" : Y?.memoryMb != null ? `${Y.memoryMb} MB` : "未运行",
    },
    {
      key: "cpu",
      label: "CPU",
      value: Y?.cpuPercent != null ? `${Y.cpuPercent}%` : "—",
    },
    {
      key: "calls",
      label: "近 1 小时调用",
      value: Y?.hour ? `${Y.hour.calls} 次 · ${formatBytes(Y.hour.bytes)}` : "—",
    },
    {
      key: "fetches",
      label: "近 1 小时出站",
      value: Y?.hour ? `${Y.hour.fetches} 次` : "—",
    },
    {
      key: "storage",
      label: "存储占用",
      value: f ? "读取失败" : K ? `${K.records} 条（${formatBytes(K.bytes)} / ${K.quotaMb} MB）` : "—",
    },
    {
      key: "secrets",
      label: "已保存密钥",
      value: f
        ? "读取失败"
        : K?.secrets?.length
          ? K.secrets.map((w) => `${w.name}${w.last4 ? `（末 4 位 ${w.last4}）` : ""}`).join("、")
          : "无",
    },
  ];
  return (
    <Drawer
      open={!!plugin}
      title={plugin.name}
      description={sourceDescription(plugin)}
      size="wide"
      busy={we}
      dirty={P}
      onClose={onClose}
      footer={({ requestClose }) => (
        <div className="admin-drawer-foot">
          {plugin.source === "external" && installEnabled ? (
            <div className="admin-drawer-foot-left">
              <Button size="sm" tone="danger" disabled={we} onClick={() => onUninstall(plugin, Xe)}>
                卸载
              </Button>
            </div>
          ) : null}
          <div className="admin-drawer-foot-actions">
            <Button size="sm" disabled={we} onClick={requestClose}>
              关闭
            </Button>
            {plugin.primaryAction ? (
              <span data-tooltip={se ? undefined : ne}>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!se}
                  onClick={() => onOpenEntry(plugin, plugin.primaryAction.href, plugin.primaryAction.label)}
                >
                  {plugin.primaryAction.detailLabel || plugin.primaryAction.label}
                </Button>
              </span>
            ) : null}
          </div>
        </div>
      )}
    >
      <div className="flex flex-col gap-4 min-w-0">
        <div className="surface-tile pm-drawer-statebar">
          <div className="pm-drawer-state">
            <span className="admin-dot" data-tone={stateTone(plugin.state)} />
            <span>{stateLabel(plugin.state, plugin.failure)}</span>
            <span className="pm-summary-text">· v{plugin.version}</span>
          </div>
          <div className="inline-flex items-center gap-2 pm-summary-text">
            <span>启用状态</span>
            <Switch
              checked={plugin.enabled}
              busy={busy}
              label={`启用或停用 ${plugin.name}`}
              onChange={(w) => onToggle(plugin, w)}
            />
          </div>
        </div>
        {plugin.state === "pending-approval" ? (
          <Banner
            tone="warning"
            actions={
              <Button variant="primary" size="sm" disabled={busy} onClick={() => onApprove(plugin)}>
                批准并启用
              </Button>
            }
          >
            {grantSummary(plugin_grantGroups, "drawer")}
          </Banner>
        ) : null}
        {plugin.state === "failed" && plugin.error ? <Banner tone="danger">{plugin.error}</Banner> : null}
        {re ? <p className="pm-drawer-summary">{re}</p> : null}
        <ShowcaseSection showcase={plugin.showcase} onOpenShots={onOpenShots} />
        {plugin.hasSettingsSchema ? (
          <div className="pm-drawer-section">
            <h3 className="pm-drawer-label">运行参数设置</h3>
            <div className="surface-tile p-3 flex flex-col gap-3">
              {O.loading ? (
                <CA_2 count={2} />
              ) : Ae ? (
                <EmptyState kind="error" title={Ae} size="compact" onRetry={() => void O.reload()} />
              ) : T?.schema?.properties ? (
                <form className="admin-form-stack" onSubmit={X}>
                  {Object.entries(T.schema.properties).map(([w, S]) => {
                    if (S.type === "array" || S.type === "object") {
                      return null;
                    }
                    const E = `pm-setting-${plugin.id}-${w}`;
                    const x = H[w];
                    if (S.type === "boolean") {
                      return (
                        <div className="pm-settings-bool" key={w}>
                          <div>
                            <div className="pm-feature-title">{S.title || w}</div>
                            {S.description ? <div className="pm-feature-desc">{S.description}</div> : null}
                          </div>
                          <Checkbox
                            id={E}
                            ariaLabel={S.title || w}
                            checked={!!x}
                            onChange={(ie) =>
                              C((ce) => ({
                                ...ce,
                                [w]: ie,
                              }))
                            }
                          />
                        </div>
                      );
                    }
                    const M = S.type === "number" || S.type === "integer";
                    const me = [M ? rangeHint(S) : "", S.description].filter(Boolean).join(" · ");
                    return (
                      <FormField label={S.title || w} htmlFor={E} hint={me || undefined} key={w}>
                        {Array.isArray(S.enum) ? (
                          <Select
                            id={E}
                            value={x == null ? "" : String(x)}
                            options={S.enum.map((ie) => ({
                              value: String(ie),
                              label: String(ie),
                            }))}
                            onChange={(ie) =>
                              C((ce) => ({
                                ...ce,
                                [w]: ie,
                              }))
                            }
                          />
                        ) : M ? (
                          <NumberInput
                            id={E}
                            min={typeof S.minimum === "number" ? S.minimum : undefined}
                            max={typeof S.maximum === "number" ? S.maximum : undefined}
                            step={S.type === "integer" ? 1 : "any"}
                            value={x == null ? "" : String(x)}
                            onChange={(ie) =>
                              C((ce) => ({
                                ...ce,
                                [w]: ie.target.value,
                              }))
                            }
                          />
                        ) : (
                          <Input
                            id={E}
                            value={x == null ? "" : String(x)}
                            onChange={(ie) =>
                              C((ce) => ({
                                ...ce,
                                [w]: ie.target.value,
                              }))
                            }
                          />
                        )}
                      </FormField>
                    );
                  })}
                  <div className="admin-dialog-actions">
                    <Button type="submit" variant="primary" size="sm" disabled={Q}>
                      保存设置
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          </div>
        ) : null}
        {ee.length > 0 ? (
          <div className="pm-drawer-section">
            <h3 className="pm-drawer-label">功能入口</h3>
            <div className="flex flex-col gap-2">
              {ee.map((w) => (
                <div
                  className="surface-tile pm-feature-item pm-feature-item--row"
                  key={`${w.title}-${w.href || ""}`}
                >
                  <div>
                    <div className="pm-feature-title">{w.title}</div>
                    {w.desc ? <div className="pm-feature-desc">{w.desc}</div> : null}
                  </div>
                  {w.href ? (
                    <span data-tooltip={se ? undefined : ne}>
                      <Button size="sm" disabled={!se} onClick={() => onOpenEntry(plugin, w.href, w.title)}>
                        {w.label}
                      </Button>
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {ye || showRuntimeNote || ve.length > 0 ? (
          <div className="pm-drawer-section">
            <h3 className="pm-drawer-label">运行与管理</h3>
            <div className="flex flex-col gap-2">
              <GrantsDisclosure
                grants={plugin_grantGroups}
                defaultOpen={plugin.state === "pending-approval"}
                showRuntimeNote={showRuntimeNote}
                disclosureKey={`${plugin.id}-grants-${plugin.state === "pending-approval" ? "open" : "closed"}`}
              />
              {showRuntimeNote ? (
                <details className="surface-tile pm-disclosure">
                  <summary className="pm-disclosure-summary">
                    <span>运行状态与数据</span>
                    <span className="pm-disclosure-meta">
                      {K ? `存储 ${formatBytes(K.bytes)}` : "查看资源与存储"}
                    </span>
                  </summary>
                  <div className="pm-disclosure-body">
                    <KeyValueGrid items={G} />
                    {Ce ? (
                      <p className="pm-note">
                        {Ce.running
                          ? `插件运行进程共占用 ${Ce.usedMb} MB，预算 ${Ce.budgetMb ?? "—"} MB`
                          : "插件运行进程未启动"}
                      </p>
                    ) : null}
                    <div className="pm-data-foot">
                      <span className="pm-summary-text admin-mono">{plugin.id}</span>
                      <Button size="sm" tone="danger" disabled={busy} onClick={() => onClearData(plugin)}>
                        清空数据
                      </Button>
                    </div>
                  </div>
                </details>
              ) : null}
              {ve.length > 0 ? (
                <details className="surface-tile pm-disclosure">
                  <summary className="pm-disclosure-summary">
                    <span>停用后影响</span>
                    <span className="pm-disclosure-meta">{ve[0]?.title}</span>
                  </summary>
                  <div className="pm-disclosure-body">
                    {ve.map((w, S) => (
                      <p className="pm-note" key={`${w.title}-${S}`}>
                        <strong>{w.title}：</strong>
                        {w.desc}
                      </p>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
function MarketPackageDrawer({ pkg, busy, onClose, onInstall, onOpenShots }) {
  if (!pkg) {
    return null;
  }
  const l =
    pkg.type === "theme"
      ? pkg.official
        ? "官方主题"
        : "前台主题"
      : pkg.source === "bundled"
        ? "官方随附包"
        : pkg.official
          ? "官方插件"
          : "社区插件（已审核）";
  const children =
    pkg.relation === "upgrade" ? `已安装 v${pkg.installedVersion}` : pkg.installed ? "已安装" : "未安装";
  const I =
    pkg.relation === "upgrade"
      ? `可更新至 v${pkg.version}`
      : `v${(pkg.installed && pkg.installedVersion) || pkg.version}`;
  const submitDisabled = busy || pkg.compatible === false || !!pkg.revoked;
  const A = pkg.revoked
    ? "已被官方撤回"
    : pkg.compatible === false
      ? "主控版本不兼容"
      : pkg.relation === "new"
        ? pkg.approvalRequired
          ? "批准并安装"
          : "安装"
        : pkg.relation === "upgrade"
          ? pkg.approvalRequired
            ? `批准并更新到 v${pkg.version}`
            : `更新到 v${pkg.version}`
          : "重新安装";
  const B = pkg.showcase?.overview || pkg.description;
  const pkg_grantGroups = pkg.grantGroups;
  const h = [
    {
      key: "cat",
      label: "分类",
      value: pkg.category || "扩展",
    },
    {
      key: "author",
      label: "作者",
      value: pkg.author || "Nodelux 官方",
    },
    {
      key: "engine",
      label: "版本要求",
      value: pkg.engines?.nodelux || "通用",
    },
    {
      key: "id",
      label: "包标识",
      value: pkg.id,
      mono: true,
    },
  ];
  return (
    <Drawer
      open={!!pkg}
      title={pkg.name}
      description={l}
      size="wide"
      busy={busy}
      onClose={onClose}
      footer={
        <FormDrawerFooter
          onCancel={onClose}
          cancelLabel="关闭"
          submitLabel={A}
          submittingLabel={A}
          submitDisabled={submitDisabled}
          submitIcon={undefined}
          busy={busy}
          onSubmit={() => onInstall(pkg)}
        />
      }
    >
      <div className="flex flex-col gap-4 min-w-0">
        <div className="surface-tile pm-drawer-statebar">
          <div className="pm-drawer-state">
            <span className="admin-dot" data-tone={pkg.installed ? "success" : "neutral"} />
            <span>{children}</span>
            <span className="pm-summary-text">
              {"· "}
              {I}
            </span>
          </div>
          <span className="pm-summary-text">{pkg.category || "扩展"}</span>
        </div>
        {pkg.revoked ? <Banner tone="danger">该版本已被官方撤回：{pkg.revoked.reason}</Banner> : null}
        {B ? <p className="pm-drawer-summary">{B}</p> : null}
        <ShowcaseSection showcase={pkg.showcase} onOpenShots={onOpenShots} />
        <div className="pm-drawer-section">
          <h3 className="pm-drawer-label">运行与管理</h3>
          <div className="flex flex-col gap-2">
            <GrantsDisclosure
              grants={pkg_grantGroups}
              defaultOpen={!!(pkg_grantGroups && (pkg_grantGroups.highCount > 0 || pkg.approvalRequired))}
              showRuntimeNote
            />
            <details className="surface-tile pm-disclosure" open>
              <summary className="pm-disclosure-summary">
                <span>包信息</span>
                <span className="pm-disclosure-meta">
                  {pkg.author || "Nodelux 官方"}
                  {" · "}
                  {pkg.id}
                </span>
              </summary>
              <div className="pm-disclosure-body">
                <KeyValueGrid items={h} />
                <p className="pm-note">安装前主控会核对官方签名与摘要（SHA-256）。</p>
              </div>
            </details>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
function InstallDrawer({ open, busy, onClose, onInstallZip, onInstallDir, onDiscoveryChanged }) {
  const [b, I] = useState(null);
  const [U, A] = useState("");
  const [B, T] = useState("");
  const [h, H] = useState("");
  const C = useRef(null);
  const V = useRef(false);
  const q = useRef(false);
  const Q = useQuery(
    async (N) => {
      const V_current = V.current;
      V.current = false;
      q.current = V_current;
      const j = await fetchDevFolders(V_current, N);
      if (V_current && !N.aborted) {
        onDiscoveryChanged();
      }
      return j;
    },
    [open],
    {
      enabled: open,
    },
  );
  const v = useCallback(() => {
    I(null);
    T("");
    A("");
    H("");
    if (C.current) {
      C.current.value = "";
    }
  }, []);
  useEffect(() => {
    if (!open) {
      v();
      return;
    }
    A("");
    H("");
  }, [open, v]);
  const p = !!(b || B.trim());
  const u = Q.data ?? null;
  const D = Q.error
    ? q.current
      ? d_2(Q.error, "重新扫描开发目录", {
          read: false,
          method: "POST",
          object: "开发目录",
        }).message || "重新扫描开发目录失败"
      : readErrorMessage(Q.error, "开发目录")
    : "";
  const R = async (N) => {
    N.preventDefault();
    if (!b) {
      A("先选择 .zip 文件");
      return;
    }
    A("");
    try {
      if (await onInstallZip(b)) {
        I(null);
        if (C.current) {
          C.current.value = "";
        }
      }
    } catch (error) {
      A(
        d_2(error, "安装开发包", {
          method: "POST",
        }).message || "安装开发包失败",
      );
    }
  };
  const ae = async (N) => {
    N.preventDefault();
    const O = B.trim();
    if (!O) {
      H("输入插件目录绝对路径");
      return;
    }
    H("");
    try {
      if (await onInstallDir(O)) {
        T("");
      }
    } catch (error) {
      H(
        d_2(error, "从目录安装开发包", {
          method: "POST",
        }).message || "从目录安装开发包失败",
      );
    }
  };
  return (
    <Drawer
      open={open}
      title="安装开发包"
      description="未经官方审核，仅在开发者模式开启时运行"
      size="wide"
      busy={busy}
      dirty={p}
      discardTitle="放弃未提交的安装信息？"
      discardMessage="关闭后已选安装包或目录路径将会清空。"
      onClose={() => {
        v();
        onClose();
      }}
      footer={({ requestClose }) => (
        <FormDrawerFooter cancelLabel="关闭" busy={busy} onCancel={requestClose} />
      )}
    >
      <div className="flex flex-col gap-4 min-w-0">
        <div className="pm-drawer-section">
          <div className="flex items-center justify-between gap-2">
            <h3 className="pm-drawer-label">开发目录（自动发现）</h3>
            <Button
              size="sm"
              icon="refresh"
              disabled={Q.loading || busy}
              onClick={() => {
                V.current = true;
                Q.reload();
              }}
            >
              重新扫描
            </Button>
          </div>
          <div className="surface-tile p-3 flex flex-col gap-3">
            <p className="pm-note">无需填写路径，将插件文件夹放入以下目录即可自动安装</p>
            <div className="pm-dev-path">{"data/dev-plugins/<插件 id>/"}</div>
            <p className="pm-note">
              Docker 部署对应宿主机数据目录；文件夹名须与 manifest.json 中的 id 一致，修改代码后自动重载
            </p>
            {Q.loading ? (
              <CA_2 count={2} />
            ) : D ? (
              <EmptyState
                kind="error"
                title={D}
                size="compact"
                onRetry={() => {
                  V.current = false;
                  Q.reload();
                }}
              />
            ) : (
              <div className="flex flex-col gap-2">
                {u?.warning ? <Banner tone="warning">{u.warning}</Banner> : null}
                {u?.folders?.length ? (
                  u.folders.map((N) => (
                    <div className="pm-dev-folder-item" key={N.name}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="pm-feature-title admin-mono">{N.name}</span>
                        <Badge tone={N.state ? stateTone(N.state) : N.message ? "danger" : "neutral"}>
                          {N.state ? stateLabel(N.state, N.failure) : N.message ? "无法加载" : "已发现"}
                        </Badge>
                      </div>
                      {N.message ? <p className="pm-note">{N.message}</p> : null}
                    </div>
                  ))
                ) : u?.warning ? null : (
                  <EmptyState kind="empty" title="暂无开发包目录" size="compact" />
                )}
              </div>
            )}
          </div>
        </div>
        <div className="pm-drawer-section">
          <h3 className="pm-drawer-label">其他安装方式</h3>
          <div className="flex flex-col gap-2">
            <details className="surface-tile pm-disclosure">
              <summary className="pm-disclosure-summary">
                <span>上传 .zip 包</span>
                <span className="pm-disclosure-meta">单次安装，不自动重载</span>
              </summary>
              <div className="pm-disclosure-body">
                <form className="admin-form-stack" onSubmit={R}>
                  <input
                    ref={C}
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(N) => {
                      I(N.target.files?.[0] ?? null);
                      A("");
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" icon="upload" onClick={() => C.current?.click()}>
                      选择 .zip 文件
                    </Button>
                    <span className="pm-summary-text">
                      {b ? `${b.name}（${formatBytes(b.size)}）` : "未选择文件"}
                    </span>
                    {b ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="remove"
                        aria-label="移除已选文件"
                        onClick={() => {
                          I(null);
                          if (C.current) {
                            C.current.value = "";
                          }
                        }}
                      />
                    ) : null}
                  </div>
                  <div>
                    <Button type="submit" variant="primary" size="sm" disabled={!b || busy}>
                      上传并安装
                    </Button>
                  </div>
                  {U ? (
                    <p className="admin-field-error" role="alert">
                      {U}
                    </p>
                  ) : null}
                </form>
              </div>
            </details>
            <details className="surface-tile pm-disclosure">
              <summary className="pm-disclosure-summary">
                <span>指定主控目录路径</span>
                <span className="pm-disclosure-meta">非 Docker 部署，修改代码后自动重载</span>
              </summary>
              <div className="pm-disclosure-body">
                <form className="admin-form-stack" onSubmit={ae}>
                  <FormField label="主控本机插件目录绝对路径" htmlFor="pm-dev-dir-input">
                    <Input
                      id="pm-dev-dir-input"
                      mono
                      value={B}
                      onChange={(N) => T(N.target.value)}
                      placeholder="/path/to/my-plugin"
                    />
                  </FormField>
                  <div>
                    <Button type="submit" variant="primary" size="sm" disabled={busy}>
                      从目录安装
                    </Button>
                  </div>
                  {h ? (
                    <p className="admin-field-error" role="alert">
                      {h}
                    </p>
                  ) : null}
                </form>
              </div>
            </details>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
function pageLoadError(error) {
  const a = d_2(error, "读取插件页面", {
    read: true,
    object: "插件页面",
  });
  const s = error?.payload;
  const serverMsg = typeof s?.message === "string" ? s.message.trim() : "";
  const r = error?.status;
  return {
    kind: a.kind,
    status: typeof r === "number" && Number.isFinite(r) ? r : undefined,
    serverMsg,
    fallbackMsg: a.message || "插件页面不可用",
  };
}
function pageErrorKind(n, plugin) {
  const s = n.serverMsg || n.fallbackMsg;
  if (n.kind === "auth" || n.status === 401) {
    return "auth";
  }
  if (n.kind === "network" || n.kind === "unknown" || (typeof n.status === "number" && n.status >= 500)) {
    return "network";
  }
  if (s.includes("独立页面")) {
    return "standalone";
  }
  if (s.includes("找不到插件页面文件") || s.includes("文件缺失")) {
    return "missing-file";
  }
  if (plugin?.state === "pending-approval" || s.includes("待批准")) {
    return "pending-approval";
  }
  if (plugin?.revoked || s.includes("撤回")) {
    return "revoked";
  }
  if (plugin?.state === "stopping" || s.includes("正在停用")) {
    return "stopping";
  }
  if (plugin?.state === "starting" || s.includes("正在启动")) {
    return "starting";
  }
  if (plugin?.state === "failed" || s.includes("未运行：") || s.includes("启动失败")) {
    return "failed";
  }
  if (plugin?.state === "disabled" || s.includes("已停用")) {
    return "disabled";
  }
  return "generic";
}
function PluginPageFrame({
  target,
  plugin = null,
  busy = false,
  onEnablePlugin,
  onApprovePlugin,
  onOpenDetail,
  onClose,
}) {
  const [I, U] = useState("");
  const [A, B] = useState(0);
  const [T, h] = useState(false);
  const H = useRef(null);
  const C = useRef(false);
  const V = useRef(onClose);
  V.current = onClose;
  const { confirm, dialog } = useConfirm();
  const v = target?.pluginId ?? "";
  const p = target?.pageId ?? "";
  const u = useQuery((P) => fetchPageFrame(v, p, P), [v, p, A], {
    enabled: !!(v && p),
  });
  useEffect(() => {
    U("");
  }, [v, p, A]);
  const D = useCallback(
    async (P) => {
      C.current = true;
      try {
        return await confirm({
          title: P.title,
          message: P.content,
          confirmLabel: P.confirmText,
          cancelLabel: P.cancelText,
          tone: P.danger ? "danger" : "primary",
        });
      } finally {
        C.current = false;
      }
    },
    [confirm],
  );
  const R = u.data ?? null;
  useEffect(() => {
    const H_current = H.current;
    if (!(!H_current || !R?.frameSrc || !R.nonce || !v || !p)) {
      return connectPluginFrame(H_current, {
        pluginId: R.plugin.id || v,
        nonce: R.nonce,
        frameSrc: R.frameSrc,
        tokens: Array.isArray(R.tokens) ? R.tokens : [],
        display: "drawer",
        onRevoke: (X) => U(X),
        onCloseDrawer: () => {
          if (!C.current) {
            V.current();
          }
        },
        onConfirm: D,
      });
    }
  }, [R, v, p, A, D]);
  if (!target) {
    return null;
  }
  const ae = plugin?.pages?.find((P) => P.id === target.pageId);
  const N = R?.page?.title || target.title || ae?.title || "插件页面";
  const O = R?.plugin?.name ? R.plugin : plugin;
  const j = O?.name ? `${O.name}${O.version ? ` v${O.version}` : ""}` : undefined;
  const z = u.error ? pageLoadError(u.error) : null;
  const K = z ? pageErrorKind(z, plugin) : "generic";
  const f = busy || T;
  const g = async (P) => {
    if (!(!plugin || f)) {
      h(true);
      try {
        if (await P(plugin)) {
          B((X) => X + 1);
        }
      } finally {
        h(false);
      }
    }
  };
  const $ = () => {
    if (!z) {
      return null;
    }
    const P = z.serverMsg || z.fallbackMsg;
    const X = () => B((Ce) => Ce + 1);
    const ee = {
      label: "关闭",
      onClick: () => V.current(),
    };
    const onClick =
      plugin && onOpenDetail
        ? () => {
            V.current();
            onOpenDetail(plugin.id);
          }
        : null;
    const ne = onClick
      ? {
          label: "查看详情",
          onClick,
        }
      : undefined;
    let kind = "error";
    let W = "页面不可用";
    let reason = P || "插件页面当前不可用";
    let onRetry = X;
    let action;
    let Y = ne;
    switch (K) {
      case "auth":
        W = "登录已失效";
        reason = z.fallbackMsg;
        onRetry = undefined;
        action = {
          label: "刷新页面",
          onClick: () => window.location.reload(),
        };
        Y = undefined;
        break;
      case "network":
        W = "页面加载失败";
        reason = z.fallbackMsg;
        Y = ee;
        break;
      case "standalone":
        kind = "empty";
        W = "需在独立页面打开";
        reason = P;
        onRetry = undefined;
        action = {
          label: "打开独立页面",
          onClick: () => {
            V.current();
            navigate(
              `/admin/plugins/${encodeURIComponent(target.pluginId)}/pages/${encodeURIComponent(target.pageId)}`,
            );
          },
        };
        Y = ee;
        break;
      case "starting":
      case "stopping":
        kind = "empty";
        W = K === "stopping" ? "插件正在停用" : "插件正在启动";
        reason = "状态变更完成后可重新打开此页面";
        Y = ee;
        break;
      case "pending-approval":
        kind = "empty";
        W = "插件待批准权限";
        reason =
          plugin?.grantGroups && plugin.grantGroups.highCount > 0
            ? grantSummary(plugin.grantGroups, "page")
            : z.serverMsg || "需先批准高风险权限后才能打开此页面";
        onRetry = undefined;
        action =
          plugin && onApprovePlugin
            ? {
                label: f ? "正在批准…" : "批准并启用",
                onClick: () => {
                  if (!f) {
                    g(onApprovePlugin);
                  }
                },
              }
            : ne;
        Y = plugin && onApprovePlugin ? ne : undefined;
        break;
      case "disabled":
        kind = "empty";
        W = "插件已停用";
        reason = z.serverMsg || "启用插件后即可打开此页面";
        onRetry = undefined;
        action =
          plugin && onEnablePlugin
            ? {
                label: f ? "正在启用…" : "启用并打开",
                onClick: () => {
                  if (!f) {
                    g(onEnablePlugin);
                  }
                },
              }
            : ne;
        Y = plugin && onEnablePlugin ? ne : undefined;
        break;
      case "missing-file":
      case "revoked":
      case "failed":
        W =
          K === "missing-file"
            ? "页面文件缺失"
            : K === "revoked"
              ? "插件已被官方撤回"
              : plugin?.state === "failed"
                ? `插件${stateLabel("failed", plugin.failure)}`
                : "插件未运行";
        reason =
          K === "revoked"
            ? z.serverMsg || "该版本已被官方撤回，可卸载或更新到新版本"
            : K === "failed"
              ? z.serverMsg || plugin?.error || "插件未运行，无法打开页面"
              : P;
        if (K === "revoked") {
          onRetry = undefined;
          action = ne;
          Y = undefined;
        }
        break;
    }
    return (
      <div className="admin-form-stack">
        <EmptyState kind={kind} title={W} reason={reason} size="compact" onRetry={onRetry} action={action} />
        {Y ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button size="sm" onClick={Y.onClick}>
              {Y.label}
            </Button>
          </div>
        ) : null}
      </div>
    );
  };
  return (
    <>
      <Drawer
        open={!!target}
        title={N}
        description={j}
        size="wide"
        onClose={() => {
          if (!C.current) {
            V.current();
          }
        }}
      >
        <div className="admin-form-stack">
          {u.loading ? (
            <CA_2 count={4} />
          ) : z ? (
            $()
          ) : R?.frameSrc ? (
            <>
              {R.dev ? <Banner tone="warning">开发包未经官方审核，仅在开发者模式开启时运行。</Banner> : null}
              {I ? (
                <Banner
                  tone="warning"
                  role="alert"
                  className="pm-alert"
                  actions={
                    <Button size="sm" onClick={() => B((P) => P + 1)}>
                      重新加载页面
                    </Button>
                  }
                >
                  {I}
                </Banner>
              ) : null}
              <iframe
                ref={H}
                data-plugin-frame
                tabIndex={0}
                title={N}
                aria-label={N}
                sandbox="allow-scripts allow-forms allow-popups"
                referrerPolicy="no-referrer"
                className="pm-frame"
                loading="eager"
                key={`${target.pluginId}:${target.pageId}:${R.nonce}:${A}`}
              />
            </>
          ) : null}
        </div>
      </Drawer>
      {dialog}
    </>
  );
}
function ThemeSettingsDrawer({ theme, onClose }) {
  const [s, c] = useState(null);
  const [r, l] = useState({});
  const [b, I] = useState({});
  const [U, A] = useState(false);
  const { confirm, dialog } = useConfirm();
  const h = theme?.id ?? "";
  const H = !!theme?.hasSettingsSchema;
  const C = useQuery(
    async (p) => {
      if (!h || !H) {
        return null;
      }
      return fetchThemeSettings(h, p);
    },
    [h, H],
    {
      enabled: !!(h && H),
    },
  );
  useEffect(() => {
    const C_data = C.data;
    if (!C_data) {
      c(null);
      l({});
      I({});
      return;
    }
    const u = resolvedSettings(C_data);
    c(C_data);
    l(u);
    I(settingsPayload(C_data.schema?.properties || {}, u));
  }, [C.data]);
  const V = useMemo(() => {
    const p = s?.schema?.properties;
    if (p) {
      return JSON.stringify(settingsPayload(p, r)) !== JSON.stringify(b);
    }
    return false;
  }, [s, r, b]);
  const q = async (p) => {
    p.preventDefault();
    if (!theme || !s || U) {
      return;
    }
    const u = s.schema?.properties || {};
    const D = settingsPayload(u, r);
    const s_revision = s.revision;
    const theme_id = theme.id;
    A(true);
    try {
      const N = await saveThemeSettings(theme_id, D, s_revision);
      const O = {
        ...s,
        settings: N.settings,
        resolved: N.resolved,
        revision: N.revision,
      };
      const j = resolvedSettings(O);
      c(O);
      l(j);
      I(settingsPayload(u, j));
      n_2("已保存主题设置", "success");
    } catch (error) {
      const O = errorCode(error);
      if (O === "THEME_SETTINGS_CONFLICT") {
        n_2("设置已被其他操作更新，已重新加载最新内容", "warning");
        C.reload();
        return;
      }
      if (O === "THEME_SETTINGS_INVALID" || O === "THEME_SETTINGS_TOO_LARGE") {
        n_2(readErrorMessage(error, "保存主题设置失败"), "error");
        return;
      }
      let j = null;
      const z = await c_1(error, "保存主题设置", {
        method: "PUT",
        readBack: async () => {
          j = await fetchThemeSettings(theme_id);
          if ((Number(j.revision) || 0) <= s_revision) {
            return false;
          }
          const K = j.settings || {};
          if (
            Object.entries(u).every(([g, $]) => {
              if ($.type === "array" || $.type === "object") {
                return true;
              }
              return K[g] === D[g];
            })
          ) {
            return true;
          }
          return null;
        },
      });
      if (z.kind === "done" && j) {
        const K = j;
        const f = resolvedSettings(K);
        c(K);
        l(f);
        I(settingsPayload(u, f));
        n_2("已保存主题设置", "success");
      } else {
        if (z.message) {
          n_2(z.message, z.kind === "unknown" ? "warning" : "error");
        }
      }
    } finally {
      A(false);
    }
  };
  const Q = async () => {
    if (!(
      !theme ||
      !s ||
      U ||
      !(await confirm({
        title: "恢复默认设置",
        message: `将清除「${theme.name}」的自定义参数，恢复为默认值。`,
        confirmLabel: "恢复默认",
        tone: "danger",
      }))
    )) {
      A(true);
      try {
        const u = await resetThemeSettings(theme.id);
        const D = {
          ...s,
          settings: u.settings,
          resolved: u.resolved,
          revision: u.revision,
        };
        const R = s.schema?.properties || {};
        const ae = resolvedSettings(D);
        c(D);
        l(ae);
        I(settingsPayload(R, ae));
        n_2("已恢复默认设置", "success");
      } catch (error) {
        n_2(readErrorMessage(error, "恢复默认设置失败"), "error");
      } finally {
        A(false);
      }
    }
  };
  const v = C.error ? d_2(C.error, "加载主题设置").message : null;
  return (
    <>
      <Drawer
        open={!!theme}
        onClose={onClose}
        title={theme ? `${theme.name} 设置` : "主题设置"}
        description={theme ? `前台主题 v${theme.version}` : undefined}
        size="normal"
        busy={U}
        dirty={V}
        footer={({ requestClose }) => (
          <div className="admin-drawer-foot">
            <div className="admin-drawer-foot-actions">
              <Button size="sm" disabled={U} onClick={requestClose}>
                关闭
              </Button>
            </div>
          </div>
        )}
      >
        {theme ? (
          <div className="admin-form-stack">
            <Banner tone="info">此处参数随页面下发给访客，勿填写密钥或私密信息。</Banner>
            <div className="surface-tile p-3 flex flex-col gap-3">
              {C.loading ? (
                <CA_2 count={3} />
              ) : v ? (
                <EmptyState kind="error" title={v} size="compact" onRetry={() => void C.reload()} />
              ) : s?.schema?.properties ? (
                <form className="admin-form-stack" onSubmit={q}>
                  {Object.entries(s.schema.properties).map(([p, u]) => {
                    if (u.type === "array" || u.type === "object") {
                      return null;
                    }
                    const D = `pm-theme-setting-${theme.id}-${p}`;
                    const R = r[p];
                    if (u.type === "boolean") {
                      return (
                        <div className="pm-settings-bool" key={p}>
                          <div>
                            <div className="pm-feature-title">{u.title || p}</div>
                            {u.description ? <div className="pm-feature-desc">{u.description}</div> : null}
                          </div>
                          <Checkbox
                            id={D}
                            ariaLabel={u.title || p}
                            checked={!!R}
                            onChange={(j) =>
                              l((z) => ({
                                ...z,
                                [p]: j,
                              }))
                            }
                          />
                        </div>
                      );
                    }
                    const ae = u.type === "number" || u.type === "integer";
                    const O = [ae ? rangeHint(u) : "", u.description].filter(Boolean).join(" · ");
                    return (
                      <FormField label={u.title || p} htmlFor={D} hint={O || undefined} key={p}>
                        {Array.isArray(u.enum) ? (
                          <Select
                            id={D}
                            value={R == null ? "" : String(R)}
                            options={u.enum.map((j) => ({
                              value: String(j),
                              label: String(j),
                            }))}
                            onChange={(j) =>
                              l((z) => ({
                                ...z,
                                [p]: j,
                              }))
                            }
                          />
                        ) : ae ? (
                          <NumberInput
                            id={D}
                            min={typeof u.minimum === "number" ? u.minimum : undefined}
                            max={typeof u.maximum === "number" ? u.maximum : undefined}
                            step={u.type === "integer" ? 1 : "any"}
                            value={R == null ? "" : String(R)}
                            onChange={(j) =>
                              l((z) => ({
                                ...z,
                                [p]: j.target.value,
                              }))
                            }
                          />
                        ) : (
                          <Input
                            id={D}
                            placeholder={u.format === "color" ? "#RRGGBB" : undefined}
                            value={R == null ? "" : String(R)}
                            onChange={(j) =>
                              l((z) => ({
                                ...z,
                                [p]: j.target.value,
                              }))
                            }
                          />
                        )}
                      </FormField>
                    );
                  })}
                  <div className="admin-dialog-actions">
                    <Button type="button" size="sm" disabled={U} onClick={() => void Q()}>
                      恢复默认
                    </Button>
                    <Button type="submit" variant="primary" size="sm" disabled={U}>
                      保存设置
                    </Button>
                  </div>
                </form>
              ) : (
                <EmptyState kind="empty" title="该主题未声明可配置项" size="compact" />
              )}
            </div>
          </div>
        ) : null}
      </Drawer>
      {dialog}
    </>
  );
}
const COLLAPSED_ALERTS = 2;
const MAX_STATE_POLLS = 8;
const SKELETON_CARDS = [
  {
    title: "pm-skel-title--wide",
    desc: "pm-skel-desc--wide",
    meta: "pm-skel-meta--wide",
  },
  {
    title: "pm-skel-title--mid",
    desc: "pm-skel-desc--mid",
    meta: "pm-skel-meta--mid",
  },
  {
    title: "pm-skel-title--short",
    desc: "pm-skel-desc--wide",
    meta: "pm-skel-meta--short",
  },
  {
    title: "pm-skel-title--mid",
    desc: "pm-skel-desc--wide",
    meta: "pm-skel-meta--wide",
  },
  {
    title: "pm-skel-title--wide",
    desc: "pm-skel-desc--mid",
    meta: "pm-skel-meta--short",
  },
  {
    title: "pm-skel-title--short",
    desc: "pm-skel-desc--wide",
    meta: "pm-skel-meta--mid",
  },
];
let STATE_POLL_MS = 1500;
async function findPlugin(n) {
  return (await fetchPlugins()).plugins.find((s) => s.id === n) ?? null;
}
async function waitForStableState(n, a) {
  let s = a ?? (await findPlugin(n));
  for (let c = 0; s && (s.state === "starting" || s.state === "stopping") && c < MAX_STATE_POLLS; c += 1) {
    await new Promise((resolve) => setTimeout(resolve, STATE_POLL_MS));
    s = await findPlugin(n);
  }
  return s;
}
function initialTab() {
  if (typeof location === "undefined") {
    return "market";
  }
  if (new URLSearchParams(location.search).get("themeSettings")?.trim()) {
    return "installed";
  }
  const a = location.hash.replace(/^#/, "");
  if (a === "installed" || a === "updates") {
    return a;
  }
  return "market";
}
function notifyPluginState(n) {
  const a = `「${n.name}」`;
  if (n.state === "failed") {
    n_2(`${a}${stateLabel("failed", n.failure)}：${n.error || "未返回失败原因"}`, "error");
  } else if (n.state === "pending-approval") {
    n_2(`${a}需批准高风险权限后才能启用`, "info");
  } else if (n.state === "starting") {
    n_2(`${a}正在启动`, "info");
  } else if (n.state === "stopping") {
    n_2(`${a}正在停用`, "info");
  } else if (n.enabled) {
    n_2(`已启用${a}`, "success");
  } else {
    const s =
      n.stopped && Number(n.stopped.canceledQueued) > 0
        ? `，已取消 ${n.stopped.canceledQueued} 个排队中的检测`
        : "";
    n_2(`已停用${a}${s}，数据已保留`, "success");
  }
}
function PackageCard({
  cardId,
  icon,
  title,
  onTitleClick,
  badge,
  headerRight,
  description,
  alerts,
  meta,
  actions,
}) {
  return (
    <article className="surface-tile pm-card" data-plugin-card={cardId}>
      <div className="flex flex-col gap-2 min-w-0">
        <div className="flex items-start justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="icon-first-line">
              <I_2 name={icon} size="lg" tone="accent" />
            </span>
            <div className="flex items-center flex-wrap gap-1.5 min-w-0">
              {onTitleClick ? (
                <button type="button" className="pm-card-name pm-card-name-trigger" onClick={onTitleClick}>
                  {title}
                </button>
              ) : (
                <span className="pm-card-name">{title}</span>
              )}
              {badge}
            </div>
          </div>
          {headerRight}
        </div>
        {description ? <p className="pm-card-desc">{description}</p> : null}
        {alerts}
      </div>
      <div className="pm-card-foot">
        <span className="pm-card-meta">{meta}</span>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">{actions}</div>
      </div>
    </article>
  );
}
function PluginsManager(n) {
  const a = useMemo(() => readInitialPageData(), []);
  const [s, c] = useState(null);
  const [r, l] = useState(false);
  const [b, I] = useState(false);
  const [U, A] = useState(initialTab);
  const [B, T] = useState("all");
  const [h, H] = useState("");
  const [C, V] = useState("all");
  const [q, Q] = useState("");
  const [v, p] = useState(false);
  const [u, D] = useState(null);
  const [R, ae] = useState(null);
  const [N, O] = useState(null);
  const [runtimeRefreshKey, z] = useState(0);
  const [K, f] = useState(null);
  const [open, $] = useState(false);
  const [P, X] = useState(null);
  const [ee, se] = useState(null);
  const [ne, re] = useState(null);
  const { confirm, dialog } = useConfirm();
  const { reauth, dialog: dialog_1 } = useReauthDialog();
  const Y = useRef(null);
  const Ce = useRef(false);
  const Xe = useRef(false);
  const we = useQuery(
    async (t) => {
      if (!Xe.current) {
        Xe.current = true;
        const i = pendingPageData();
        if (i) {
          try {
            const o = await i;
            if (o) {
              return o;
            }
          } catch {}
        }
      }
      return fetchAllPluginData(t);
    },
    [],
    {
      initialData: a ?? undefined,
      keepPrevious: true,
    },
  );
  const Ae = we.data ?? null;
  const G = s && s.base === Ae ? s.value : Ae;
  const w = useRef(G);
  w.current = G;
  const S = useRef(Ae);
  S.current = Ae;
  const E = useCallback((t) => {
    c((i) => {
      const o = i && i.base === S.current ? i.value : S.current;
      if (o) {
        return {
          base: S.current,
          value: t(o),
        };
      }
      return i;
    });
  }, []);
  const x = useCallback(() => we.reload(), [we.reload]);
  const countLoading = !G && we.loading;
  const Re = useEmerge(countLoading);
  const me = !G && we.error ? readErrorMessage(we.error, "插件列表") : "";
  const ie = G && we.error ? readErrorMessage(we.error, "插件列表") : "";
  useEffect(() => {
    if (typeof location === "undefined") {
      return;
    }
    const t = () => {
      const i = new URLSearchParams(location.search);
      const o = i.get("plugin");
      const pageId = i.get("page");
      if (o && pageId) {
        X({
          pluginId: o,
          pageId,
        });
      }
      const m = i.get("themeSettings")?.trim();
      if (m) {
        A("installed");
        O(m);
      }
    };
    t();
    window.addEventListener("nodelux:location-change", t);
    window.addEventListener("popstate", t);
    return () => {
      window.removeEventListener("nodelux:location-change", t);
      window.removeEventListener("popstate", t);
    };
  }, []);
  useEffect(() => {
    if (!N || !G) {
      return;
    }
    const t = G.themes.find((i) => i.id === N && i.hasSettingsSchema);
    if (t) {
      ae(t.id);
    }
    O(null);
    if (typeof location !== "undefined" && typeof history !== "undefined") {
      const i = new URL(location.href);
      if (i.searchParams.has("themeSettings")) {
        i.searchParams.delete("themeSettings");
        i.hash = "#installed";
        try {
          history.replaceState(history.state, "", i.pathname + i.search + i.hash);
          window.dispatchEvent(new Event("nodelux:location-change"));
        } catch {}
      }
    }
  }, [N, G]);
  useEffect(() => {
    if (!G || Ce.current) {
      return;
    }
    const G_market = G.market;
    if (G_market.url && (!G_market.syncedAt || Date.now() - G_market.syncedAt > 1440 * 60 * 1000)) {
      Ce.current = true;
      fetchMarket(true)
        .then((market) =>
          E((o) => ({
            ...o,
            market,
          })),
        )
        .catch(() => {});
    }
  }, [G, E]);
  const onChange = useCallback((t) => {
    A(t);
    if (typeof history !== "undefined" && typeof location !== "undefined") {
      const i = location.pathname + location.search + (t === "market" ? "" : `#${t}`);
      try {
        history.replaceState(history.state, "", i);
      } catch {}
    }
  }, []);
  const ge = useCallback(
    (t) => {
      E((i) => ({
        ...i,
        plugins: i.plugins.map((o) => {
          if (o.id === t.id) {
            return {
              ...o,
              ...t,
            };
          }
          return o;
        }),
        market: {
          ...i.market,
          packages: i.market.packages.map((o) => {
            if (o.type === "plugin" && o.id === t.id) {
              return {
                ...o,
                enabled: t.enabled,
                state: t.state,
                failure: t.failure ?? null,
              };
            }
            return o;
          }),
        },
      }));
    },
    [E],
  );
  const Pe = useCallback(
    async (t, i) => {
      ge(i);
      if (i.state !== "starting" && i.state !== "stopping") {
        return i;
      }
      const o = await waitForStableState(t, i).catch(() => null);
      if (o) {
        ge(o);
        return o;
      }
      return i;
    },
    [ge],
  );
  const Me = useCallback(async () => {
    if (!b) {
      I(true);
      try {
        const market = await fetchMarket(true);
        E((i) => ({
          ...i,
          market,
        }));
        if (market.warning) {
          n_2(`同步失败：${market.warning}，当前显示本地目录`, "warning");
        } else {
          n_2("已同步插件市场目录", "success");
        }
      } catch (error) {
        const i = d_2(error, "同步插件市场目录", {
          read: true,
        });
        if (i.message) {
          n_2(i.message, "error");
        }
      } finally {
        I(false);
      }
    }
  }, [b, E]);
  const Ve = useCallback(
    async (t, i) => {
      if (r) {
        return false;
      }
      l(true);
      const o = `${i ? "启用" : "停用"}插件「${t.name}」`;
      try {
        const d = await Pe(t.id, await setPluginEnabled(t.id, i));
        notifyPluginState(d);
        refreshBootstrap();
        return d.state === "enabled" && d.enabled === i;
      } catch (error) {
        let m = null;
        const L = await c_1(error, o, {
          method: "PUT",
          readBack: async () => {
            m = await waitForStableState(t.id);
            if (m) {
              return m.enabled === i;
            }
            return null;
          },
        });
        if (m && L.kind === "done") {
          const F = m;
          ge(F);
          notifyPluginState(F);
          refreshBootstrap();
          return F.state === "enabled" && F.enabled === i;
        }
        if (L.message) {
          n_2(L.message, L.kind === "unknown" ? "warning" : "error");
        }
        return false;
      } finally {
        l(false);
      }
    },
    [r, ge, Pe],
  );
  const un = useCallback((t) => {
    if (t.state === "enabled") {
      n_2(`已批准并启用「${t.name}」`, "success");
      return true;
    }
    if (t.state === "failed") {
      n_2(`已批准「${t.name}」，启动失败：${t.error || "未返回失败原因"}`, "error");
    } else if (t.state === "starting") {
      n_2(`已批准「${t.name}」，插件正在启动`, "info");
    } else {
      n_2(`已批准「${t.name}」，插件未启用`, "info");
    }
    return false;
  }, []);
  const onApprovePlugin = useCallback(
    async (t) => {
      if (r) {
        return false;
      }
      l(true);
      const i = `批准「${t.name}」的权限`;
      try {
        const o = await Pe(t.id, await approvePlugin(t.id, t.grants || [], false));
        refreshBootstrap();
        return un(o);
      } catch (error) {
        let d = null;
        const m = await c_1(error, i, {
          method: "PUT",
          readBack: async () => {
            d = await waitForStableState(t.id);
            if (d) {
              return d.state !== "pending-approval";
            }
            return null;
          },
        });
        if (d && m.kind === "done") {
          const L = d;
          ge(L);
          refreshBootstrap();
          return un(L);
        }
        if (m.message) {
          n_2(m.message, m.kind === "unknown" ? "warning" : "error");
        }
        return false;
      } finally {
        l(false);
      }
    },
    [r, ge, Pe, un],
  );
  const pt = useCallback(
    async (t) => {
      if (r) {
        return;
      }
      l(true);
      const i = t.relation === "upgrade";
      const o = `${i ? "更新" : "安装"}「${t.name}」`;
      try {
        if (t.type === "plugin" && Array.isArray(t.grants) && t.grants.length > 0) {
          try {
            await approvePlugin(t.id, t.grants, true);
          } catch (error) {
            const F = d_2(error, `批准「${t.name}」的权限`, {
              method: "PUT",
            });
            if (F.message) {
              n_2(`${F.message}，未${i ? "更新" : "安装"}`, F.kind === "unknown" ? "warning" : "error");
            }
            return;
          }
        }
        const d =
          t.source === "bundled"
            ? {
                bundled: t.id,
                acceptPermissions: true,
              }
            : {
                market: t.id,
                type: t.type,
                version: t.version,
                sha256: t.sha256,
                acceptPermissions: true,
              };
        const m = await installPackage(d);
        n_2(
          m.action === "upgraded"
            ? `已更新「${m.name}」到 v${m.version}`
            : `已安装「${m.name}」v${m.version}`,
          "success",
        );
        f(null);
        await x();
        refreshBootstrap();
      } catch (error) {
        const m = await c_1(error, o, {
          method: "POST",
          readBack: async () => {
            const F = (await fetchMarket(false)).packages.find((Z) => Z.id === t.id && Z.type === t.type);
            return !!(F?.installed && F.installedVersion === t.version);
          },
        });
        if (m.kind === "done") {
          n_2(i ? `已更新「${t.name}」到 v${t.version}` : `已安装「${t.name}」v${t.version}`, "success");
          f(null);
          await x();
          refreshBootstrap();
        } else if (m.message) {
          n_2(m.message, m.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        l(false);
      }
    },
    [r, x],
  );
  const vt = useCallback(
    async (t, i) => {
      if (!r) {
        l(true);
        try {
          let o = false;
          if (i) {
            try {
              const d = await Pe(t.id, await setPluginEnabled(t.id, false));
              if (d.enabled || d.state === "enabled") {
                n_2(`停用插件「${t.name}」未完成，数据未清空`, "warning");
                return;
              }
              o = true;
              refreshBootstrap();
            } catch (error) {
              let m = null;
              const L = await c_1(error, `停用插件「${t.name}」`, {
                method: "PUT",
                readBack: async () => {
                  m = await waitForStableState(t.id);
                  if (m) {
                    return !m.enabled && m.state !== "enabled";
                  }
                  return null;
                },
              });
              if (m && L.kind === "done") {
                ge(m);
                o = true;
                refreshBootstrap();
              } else {
                if (L.message) {
                  n_2(`${L.message}；数据未清空`, L.kind === "unknown" ? "warning" : "error");
                }
                return;
              }
            }
          }
          try {
            await clearPluginData(t.id);
            n_2(
              o ? `已停用「${t.name}」，并清空存储记录与密钥` : `已清空「${t.name}」的存储记录与密钥`,
              "success",
            );
            z((d) => d + 1);
            await x();
          } catch (error) {
            if (errorCode(error) === "PLUGIN_DATA_CLEAR_PARTIAL") {
              const L = error?.payload?.message || "存储记录已清空，密钥清除失败，可再次清空";
              n_2(o ? `已停用「${t.name}」，${L}` : L, "warning");
              z((F) => F + 1);
              await x();
              return;
            }
            const m = await c_1(error, "清空数据", {
              method: "DELETE",
              readBack: async () => {
                const L = await fetchPluginData(t.id);
                return L.records === 0 && (!L.secrets || L.secrets.length === 0);
              },
            });
            z((L) => L + 1);
            if (m.kind === "done") {
              n_2(
                o ? `已停用「${t.name}」，并清空存储记录与密钥` : `已清空「${t.name}」的存储记录与密钥`,
                "success",
              );
              await x();
            } else if (m.message) {
              n_2(m.message, m.kind === "unknown" ? "warning" : "error");
            }
          }
        } finally {
          l(false);
        }
      }
    },
    [r, ge, Pe, x],
  );
  const en = useCallback(
    async (t, i, o, d) => {
      if (r) {
        return;
      }
      l(true);
      const m = t === "theme" ? "主题" : "插件";
      const L = `卸载${m}「${o}」`;
      try {
        await uninstallPackage(t, i, d);
        n_2(
          `已卸载${m}「${o}」${t === "plugin" ? (d === "delete" ? "，数据已删除" : "，数据已保留") : ""}`,
          "success",
        );
        if (u === i) {
          D(null);
        }
        await x();
        refreshBootstrap();
      } catch (error) {
        const Z = await c_1(error, L, {
          method: "DELETE",
          readBack: async () => {
            if (t === "theme") {
              const be = await fetchThemes();
              return ![...be.themes, ...be.broken].some((Ke) => Ke.id === i);
            }
            const $e = await fetchPlugins();
            return ![...$e.plugins, ...$e.broken].some((be) => be.id === i);
          },
        });
        if (Z.kind === "done") {
          n_2(`已卸载${m}「${o}」`, "success");
          if (u === i) {
            D(null);
          }
          await x();
          refreshBootstrap();
        } else if (Z.message) {
          n_2(Z.message, Z.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        l(false);
      }
    },
    [r, u, x],
  );
  const Tn = useCallback(
    async (t, i, o) => {
      if (
        await confirm({
          title: `卸载主题「${i}」`,
          message: o
            ? "该主题正在使用，卸载后访客立即改看官方前端。"
            : "卸载后需重新上传或从市场安装才能再次使用。",
          confirmLabel: "卸载",
          tone: "danger",
        })
      ) {
        en("theme", t, i, "keep");
      }
    },
    [confirm, en],
  );
  const fn = useCallback(
    async (t) => {
      if (r) {
        return;
      }
      let i;
      l(true);
      const o = t ? "开启开发者模式" : "关闭开发者模式";
      try {
        await setDevMode(t);
        n_2(t ? "开发者模式已开启" : "开发者模式已关闭，开发包已停止", "success");
        await x();
        refreshBootstrap();
      } catch (error) {
        if (isReauthError(error)) {
          i = error.methods;
        } else if (errorCode(error) === "REAUTH_REQUIRED") {
          i = error?.payload?.methods ?? null;
        } else {
          const m = await c_1(error, o, {
            method: "PUT",
            readBack: async () => (await fetchDevMode()) === t,
          });
          if (m.kind === "done") {
            n_2(t ? "开发者模式已开启" : "开发者模式已关闭，开发包已停止", "success");
            await x();
            refreshBootstrap();
          } else if (m.message) {
            n_2(m.message, m.kind === "unknown" ? "warning" : "error");
          }
        }
      } finally {
        l(false);
      }
      if (i !== undefined && (await reauth("开启插件开发者模式", i))) {
        fn(true);
      }
    },
    [r, x, reauth],
  );
  const hn = useCallback(
    async (t, i) => {
      l(true);
      try {
        const o = await t(false);
        n_2(`${i.successPrefix}「${o.name}」v${o.version}`, "success");
        $(false);
        await x();
        refreshBootstrap();
        return true;
      } catch (error) {
        if (errorCode(error) === "PLUGIN_PERMISSIONS_CHANGED") {
          const d = error?.payload;
          const m = Array.isArray(d?.details?.addedTitles) ? d.details.addedTitles : [];
          l(false);
          if (
            !(await confirm({
              title: "接受新增权限",
              message: m.length ? `新版本新增权限：${m.join("、")}。` : d?.message || "新版本新增了权限。",
              confirmLabel: i.confirmLabel,
              tone: "danger",
            }))
          ) {
            return false;
          }
          l(true);
          try {
            const F = await t(true);
            n_2(`${i.successPrefix}「${F.name}」v${F.version}`, "success");
            $(false);
            await x();
            refreshBootstrap();
            return true;
          } catch (err) {
            const Z = d_2(err, i.successPrefix, {
              method: "POST",
            });
            if (Z.message) {
              n_2(Z.message, Z.kind === "unknown" ? "warning" : "error");
            }
            return false;
          }
        }
        throw error;
      } finally {
        l(false);
      }
    },
    [confirm, x],
  );
  const onClose = useCallback(() => {
    X(null);
    if (typeof location !== "undefined" && typeof history !== "undefined") {
      const t = new URL(location.href);
      if (t.searchParams.has("plugin") && t.searchParams.has("page")) {
        t.searchParams.delete("plugin");
        t.searchParams.delete("page");
        try {
          history.replaceState(history.state, "", t.pathname + t.search + t.hash);
        } catch {}
      }
    }
  }, []);
  const onEnablePlugin = useCallback((t) => Ve(t, true), [Ve]);
  const onOpenDetail = useCallback((t) => {
    D(t);
  }, []);
  const onOpenEntry = useCallback((t, i, o) => {
    if (!t.enabled || t.state !== "enabled") {
      return;
    }
    const d = (t.pages || []).find(
      (m) => m.display === "drawer" && i === `/admin/plugins/${t.id}/pages/${m.id}`,
    );
    if (d) {
      D(null);
      X({
        pluginId: t.id,
        pageId: d.id,
        title: d.title || o,
      });
      return;
    }
    const target = safeNavigateHref(i); // 地址来自插件清单，只允许站内页面
    if (!target) {
      return;
    }
    if (isSpaHref(target)) {
      navigate(target);
    } else {
      window.location.assign(target);
    }
  }, []);
  const Cn = useCallback(
    async (t, i) => {
      if (r) {
        return;
      }
      l(true);
      const active = i ? t.id : null;
      const d = `${i ? "启用" : "停用"}主题「${t.name}」`;
      const m = i ? `已启用「${t.name}」，访客刷新后生效` : "已停用前台主题，访客将看到官方前端";
      try {
        const L = await setThemeActive(active);
        E((F) => ({
          ...F,
          frontendTheme: {
            ...F.frontendTheme,
            ...L,
          },
        }));
        n_2(m, "success");
      } catch (error) {
        let F = null;
        const Z = await c_1(error, d, {
          method: "PUT",
          readBack: async () => {
            F = await fetchFrontendTheme();
            return F.active === active;
          },
        });
        if (Z.kind === "done") {
          const $e = F;
          E((be) => ({
            ...be,
            frontendTheme: $e ?? {
              ...be.frontendTheme,
              active,
            },
          }));
          n_2(m, "success");
        } else {
          if (Z.message) {
            n_2(Z.message, Z.kind === "unknown" ? "warning" : "error");
          }
        }
      } finally {
        l(false);
      }
    },
    [r, E],
  );
  const bt = useCallback(
    async (t) => {
      const w_current = w.current;
      if (r || !w_current) {
        return;
      }
      const preview = w_current.frontendTheme.preview === t.id ? null : t.id;
      const d = preview ? "开启主题预览" : "结束主题预览";
      let m = null;
      if (preview) {
        try {
          m = window.open("", "_blank");
        } catch {
          m = null;
        }
      }
      let L = false;
      const F = (Z) => {
        if (m && Z) {
          try {
            m.opener = null;
            m.location.href = "/";
            L = true;
          } catch {
            L = false;
          }
        }
        n_2(
          Z
            ? `已开启预览，仅本次浏览会话有效${L ? "" : "；可点「打开预览」查看"}`
            : "已结束预览，刷新前台后恢复",
          "success",
        );
      };
      l(true);
      try {
        const Z = await setThemePreview(preview);
        E(($e) => ({
          ...$e,
          frontendTheme: {
            ...$e.frontendTheme,
            ...Z,
          },
        }));
        F(Z.preview);
      } catch (error) {
        let $e = null;
        const be = await c_1(error, d, {
          method: "PUT",
          readBack: async () => {
            $e = await fetchFrontendTheme();
            return $e.preview === preview;
          },
        });
        if (be.kind === "done") {
          const Ke = $e;
          E((Mn) => ({
            ...Mn,
            frontendTheme: Ke ?? {
              ...Mn.frontendTheme,
              preview,
            },
          }));
          F(Ke ? Ke.preview : preview);
        } else {
          if (be.message) {
            n_2(be.message, be.kind === "unknown" ? "warning" : "error");
          }
        }
      } finally {
        if (m && !L) {
          try {
            m.close();
          } catch {}
        }
        l(false);
      }
    },
    [r, E],
  );
  const kt = useCallback(
    async (t) => {
      if (!r) {
        l(true);
        try {
          const i = await themeUploadFormData(t).catch(async (o) => {
            if (errorCode(o) !== "THEME_ACTIVE_CONFIRM_REQUIRED") {
              throw o;
            }
            const { message, details } = o.payload;
            if (
              await confirm({
                title: "替换使用中的主题？",
                message,
                confirmLabel: "替换并生效",
                tone: "danger",
              })
            ) {
              return themeUploadFormData(t, details.id);
            }
            return null;
          });
          if (!i) {
            return;
          }
          n_2(`已${i.action === "installed" ? "安装" : "更新"}主题「${i.name}」v${i.version}`, "success");
          await x();
        } catch (error) {
          const o = d_2(error, "上传主题包", {
            method: "POST",
          });
          if (o.kind === "unknown") {
            n_2("未收到结果，主题包可能已安装，正在刷新列表", "warning");
            x();
          } else if (o.message) {
            n_2(o.message, "error");
          }
        } finally {
          l(false);
        }
      }
    },
    [r, confirm, x],
  );
  const Ne = G?.plugins ?? [];
  const Pn = G?.brokenPlugins ?? [];
  const Ue = G?.themes ?? [];
  const En = G?.brokenThemes ?? [];
  const Le = G?.market.packages ?? [];
  const qe = G?.market.updates ?? [];
  const nn = G?.frontendTheme.active ?? null;
  const Nt = G?.frontendTheme.preview ?? null;
  const theme = useMemo(() => Ue.find((t) => t.id === R) || null, [Ue, R]);
  const vn = Ne.length + Ue.length;
  const Ln = useMemo(() => Ne.filter((t) => t.source === "external").length, [Ne]);
  const St = Ne.length - Ln;
  const Be = useMemo(() => {
    const t = [];
    for (const plugin_1 of Ne) {
      if (plugin_1.state === "pending-approval" || plugin_1.state === "failed") {
        t.push({
          kind: "plugin",
          plugin: plugin_1,
        });
      }
    }
    for (const i of Pn) {
      t.push({
        kind: "broken-plugin",
        id: i.id,
        message: i.error.message,
      });
    }
    for (const i of En) {
      t.push({
        kind: "broken-theme",
        id: i.id,
        message: i.error.message,
      });
    }
    return t;
  }, [Ne, Pn, En]);
  const Oe = useMemo(() => categoryCounts(Le), [Le]);
  const In = useMemo(() => filterMarket(Le, B, h), [Le, B, h]);
  const An = useMemo(() => filterInstalledPlugins(Ne, C, q), [Ne, C, q]);
  const Rn = useMemo(() => filterInstalledThemes(Ue, C, q), [Ue, C, q]);
  const plugin = useMemo(() => {
    if (u) {
      return Ne.find((t) => t.id === u) ?? null;
    }
    return null;
  }, [u, Ne]);
  const pkg = useMemo(() => {
    if (K) {
      return Le.find((t) => `${t.type}:${t.id}` === K) ?? null;
    }
    return null;
  }, [K, Le]);
  const Ct = [
    {
      id: "market",
      label: "插件市场",
      count: countLoading ? undefined : Le.length,
      countLoading,
    },
    {
      id: "installed",
      label: "已安装",
      count: countLoading ? undefined : vn,
      countLoading,
    },
    {
      id: "updates",
      label: "可更新",
      count: countLoading ? undefined : qe.length,
      countLoading,
    },
  ];
  const Dn = [
    {
      id: "all",
      label: "全部",
      count: countLoading ? undefined : Oe.all,
      countLoading,
    },
    {
      id: "official",
      label: "官方精选",
      count: countLoading ? undefined : Oe.official,
      countLoading,
    },
    {
      id: "网络与 DNS",
      label: "网络与 DNS",
      count: countLoading ? undefined : Oe["网络与 DNS"],
      countLoading,
    },
    {
      id: "运维与安全",
      label: "运维与安全",
      count: countLoading ? undefined : Oe.运维与安全,
      countLoading,
    },
    {
      id: "通知与告警",
      label: "通知与告警",
      count: countLoading ? undefined : Oe.通知与告警,
      countLoading,
    },
    {
      id: "主题外观",
      label: "主题外观",
      count: countLoading ? undefined : Oe.主题外观,
      countLoading,
    },
  ];
  const zn = [
    {
      id: "all",
      label: "全部",
      count: countLoading ? undefined : vn,
      countLoading,
    },
    {
      id: "external",
      label: "外部插件",
      count: countLoading ? undefined : Ln,
      countLoading,
    },
    {
      id: "builtin",
      label: "内置功能",
      count: countLoading ? undefined : St,
      countLoading,
    },
    {
      id: "theme",
      label: "主题",
      count: countLoading ? undefined : Ue.length,
      countLoading,
    },
  ];
  return (
    <div className="min-w-0 admin-entry-stack" data-admin-page-view="plugins">
      <PageHeader
        title="插件"
        actions={
          G?.installEnabled ? (
            <div className="flex flex-wrap items-center gap-2.5">
              {G.devMode ? (
                <Button size="sm" icon="code" onClick={() => $(true)}>
                  安装开发包
                </Button>
              ) : null}
              <span className="inline-flex items-center gap-2 pm-summary-text whitespace-nowrap">
                <span>开发者模式</span>
                <Switch
                  checked={G.devMode}
                  busy={r}
                  label="开发者模式"
                  onChange={(t) => {
                    if (!t) {
                      fn(false);
                      return;
                    }
                    confirm({
                      title: "开启开发者模式",
                      message:
                        "开启后会自动安装数据目录 dev-plugins 中的插件。这些插件未经官方审核，关闭开发者模式会停止所有开发包并保留数据。",
                      confirmLabel: "开启",
                      tone: "danger",
                    }).then((i) => {
                      if (i) {
                        fn(true);
                      }
                    });
                  }}
                />
              </span>
            </div>
          ) : undefined
        }
      />
      {me ? (
        <Card>
          <EmptyState kind="error" title={me} onRetry={() => void x()} />
        </Card>
      ) : (
        <>
          {ie ? (
            <Banner
              tone="danger"
              role="alert"
              actions={
                <Button size="sm" onClick={() => void x()}>
                  重试
                </Button>
              }
            >
              {ie}
            </Banner>
          ) : null}
          {Be.length > 0 ? (
            <Card
              title="需要处理"
              icon="warning"
              actions={
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="warning">
                    {Be.length}
                    {" 项"}
                  </Badge>
                  {Be.length > COLLAPSED_ALERTS ? (
                    <Button variant="ghost" size="sm" onClick={() => p((t) => !t)}>
                      {v ? "收起" : `展开全部 ${Be.length} 项`}
                    </Button>
                  ) : null}
                </div>
              }
            >
              <div className="flex flex-col gap-2">
                {(v ? Be : Be.slice(0, COLLAPSED_ALERTS)).map((t) => {
                  if (t.kind === "plugin") {
                    const o = t.plugin;
                    const d = o.state === "pending-approval";
                    return (
                      <div className="surface-tile pm-attention-row" key={`att-${o.id}`}>
                        <div className="flex flex-col gap-1 min-w-0 flex-1 basis-[220px]">
                          <div className="pm-attention-title">
                            <span>{o.name}</span>
                            <Badge tone={d ? "warning" : "danger"}>
                              {d ? "待批准权限" : stateLabel(o.state, o.failure)}
                            </Badge>
                          </div>
                          <p className="pm-attention-desc" data-tone={d ? undefined : "danger"}>
                            {d ? grantSummary(o.grantGroups, "list") : o.error || "未返回失败原因"}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {d ? (
                            <Button size="sm" disabled={r} onClick={() => void onApprovePlugin(o)}>
                              批准并启用
                            </Button>
                          ) : (
                            <Button size="sm" disabled={r} onClick={() => void Ve(o, o.failure !== "stop")}>
                              {o.failure === "stop" ? "再次停用" : "重新启用"}
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" onClick={() => D(o.id)}>
                            详情
                          </Button>
                        </div>
                      </div>
                    );
                  }
                  const i = t.kind === "broken-theme";
                  return (
                    <div className="surface-tile pm-attention-row" key={`broken-${t.kind}-${t.id}`}>
                      <div className="flex flex-col gap-1 min-w-0 flex-1 basis-[220px]">
                        <div className="pm-attention-title">
                          <span className="admin-mono">{t.id}</span>
                          <Badge tone="danger">无法加载</Badge>
                        </div>
                        <p className="pm-attention-desc" data-tone="danger">
                          {t.message}
                        </p>
                      </div>
                      {G?.installEnabled ? (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            tone="danger"
                            disabled={r}
                            onClick={() => {
                              if (i) {
                                Tn(t.id, t.id, nn === t.id);
                              } else {
                                re({
                                  id: t.id,
                                  name: t.id,
                                  onUninstall: "keep",
                                });
                              }
                            }}
                          >
                            卸载
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}
          <Card>
            <div className="admin-form-stack min-w-0">
              <SubTabs
                items={Ct}
                value={U}
                onChange={onChange}
                variant="line"
                transition
                ariaLabel="插件工作台"
              />
              <TabPanel tabKey={U} className="admin-form-stack min-w-0">
                {countLoading ? (
                  <div className="admin-form-stack min-w-0" key="loading">
                    {U === "market" ? (
                      <>
                        <SubTabs
                          items={Dn}
                          value={B}
                          onChange={T}
                          variant="pill"
                          size="sm"
                          ariaLabel="插件市场分类"
                        />
                        <ListToolbar
                          search={h}
                          onSearchChange={H}
                          searchPlaceholder="搜索名称、描述或作者"
                          searchAriaLabel="搜索插件市场"
                          actions={
                            <Button size="sm" icon="refresh" disabled>
                              同步目录
                            </Button>
                          }
                        />
                      </>
                    ) : U === "installed" ? (
                      <>
                        <SubTabs
                          items={zn}
                          value={C}
                          onChange={V}
                          variant="pill"
                          size="sm"
                          ariaLabel="已安装分类"
                        />
                        <ListToolbar
                          search={q}
                          onSearchChange={Q}
                          searchPlaceholder="搜索已安装扩展"
                          searchAriaLabel="搜索已安装扩展"
                        />
                      </>
                    ) : null}
                    <div className="pm-grid" data-plugins-loading="true" aria-busy="true">
                      {SKELETON_CARDS.map((t, i) => (
                        <article className="surface-tile pm-card" aria-hidden="true" key={`skel-${i}`}>
                          <div className="flex flex-col gap-2 min-w-0">
                            <div className="flex items-start justify-between gap-2.5 min-w-0">
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className="ds-skel-inline pm-skel-thumb" data-shape="control" />
                                <span className={`ds-skel-inline pm-skel-title ${t.title}`} />
                              </div>
                            </div>
                            <div className="flex flex-col gap-1.5">
                              <span className={`ds-skel-inline pm-skel-desc ${t.desc}`} />
                              <span className="ds-skel-inline pm-skel-desc pm-skel-desc--short" />
                            </div>
                          </div>
                          <div className="pm-card-foot">
                            <span className={`ds-skel-inline pm-skel-meta ${t.meta}`} />
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="ds-skel-inline pm-skel-action" data-shape="control" />
                              <span
                                className="ds-skel-inline pm-skel-action pm-skel-action--wide"
                                data-shape="control"
                              />
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className={`admin-form-stack min-w-0${Re ? " ds-value-emerge" : ""}`} key="ready">
                    {U === "market" ? (
                      <div className="admin-form-stack min-w-0">
                        <SubTabs
                          items={Dn}
                          value={B}
                          onChange={T}
                          variant="pill"
                          size="sm"
                          ariaLabel="插件市场分类"
                        />
                        <ListToolbar
                          search={h}
                          onSearchChange={H}
                          searchPlaceholder="搜索名称、描述或作者"
                          searchAriaLabel="搜索插件市场"
                          actions={
                            <Button size="sm" icon="refresh" loading={b} onClick={() => void Me()}>
                              同步目录
                            </Button>
                          }
                        />
                        {Le.length === 0 ? (
                          <EmptyState
                            kind="empty"
                            title="暂无可安装的扩展"
                            action={{
                              label: "同步目录",
                              onClick: () => void Me(),
                            }}
                          />
                        ) : In.length === 0 ? (
                          <EmptyState
                            kind="empty"
                            title="没有匹配的扩展"
                            action={{
                              label: "清除筛选",
                              onClick: () => {
                                T("all");
                                H("");
                              },
                            }}
                          />
                        ) : (
                          <div className="pm-grid">
                            {In.map((t) => {
                              const i = `${t.type}:${t.id}`;
                              const o = sourceLabel(t);
                              const d =
                                t.installed && t.type === "plugin"
                                  ? (Ne.find((F) => F.id === t.id) ?? null)
                                  : null;
                              const m = !!(d?.enabled && d.state === "enabled");
                              const L = d ? stateHint(d) : "";
                              return (
                                <PackageCard
                                  icon={safeIcon(t.icon)}
                                  title={t.name}
                                  onTitleClick={() => {
                                    if (d) {
                                      D(d.id);
                                    } else {
                                      f(i);
                                    }
                                  }}
                                  description={t.description}
                                  alerts={
                                    t.revoked ? (
                                      <p className="pm-card-alert" data-tone="danger">
                                        已被官方撤回：{t.revoked.reason}
                                      </p>
                                    ) : null
                                  }
                                  meta={
                                    t.installed && t.type === "theme" ? (
                                      <>
                                        <span
                                          className="admin-dot"
                                          data-tone={t.id === nn ? "success" : "neutral"}
                                        />
                                        <span>{t.id === nn ? "使用中" : "未启用"}</span>
                                        <span>·</span>
                                        <span>前台主题 v{t.version}</span>
                                      </>
                                    ) : t.installed ? (
                                      <>
                                        <span className="admin-dot" data-tone={stateTone(t.state)} />
                                        <span>{stateLabel(t.state, t.failure)}</span>
                                        <span>·</span>
                                        <span>
                                          {o}
                                          {" v"}
                                          {t.version}
                                        </span>
                                      </>
                                    ) : (
                                      <span>
                                        {o}
                                        {" · v"}
                                        {t.version}
                                      </span>
                                    )
                                  }
                                  actions={
                                    d ? (
                                      <>
                                        <Button size="sm" onClick={() => D(d.id)}>
                                          详情
                                        </Button>
                                        {t.relation === "upgrade" && !t.revoked ? (
                                          <Button variant="primary" size="sm" onClick={() => f(i)}>
                                            更新 v{t.version}
                                          </Button>
                                        ) : d.primaryAction ? (
                                          <span data-tooltip={m ? undefined : L}>
                                            <Button
                                              variant="primary"
                                              size="sm"
                                              disabled={!m}
                                              onClick={() =>
                                                onOpenEntry(d, d.primaryAction.href, d.primaryAction.label)
                                              }
                                            >
                                              {d.primaryAction.label}
                                            </Button>
                                          </span>
                                        ) : null}
                                      </>
                                    ) : (
                                      <>
                                        <Button size="sm" onClick={() => f(i)}>
                                          详情
                                        </Button>
                                        {!t.revoked && t.relation === "new" ? (
                                          <Button variant="primary" size="sm" onClick={() => f(i)}>
                                            安装
                                          </Button>
                                        ) : !t.revoked && t.relation === "upgrade" ? (
                                          <Button variant="primary" size="sm" onClick={() => f(i)}>
                                            更新 v{t.version}
                                          </Button>
                                        ) : null}
                                      </>
                                    )
                                  }
                                  key={i}
                                />
                              );
                            })}
                          </div>
                        )}
                        <div className="pm-market-note">
                          插件市场中的插件均经官方审核并签名，安装前主控会核对签名。
                        </div>
                      </div>
                    ) : null}
                    {U === "installed" ? (
                      <div className="admin-form-stack min-w-0">
                        <SubTabs
                          items={zn}
                          value={C}
                          onChange={V}
                          variant="pill"
                          size="sm"
                          ariaLabel="已安装分类"
                        />
                        <ListToolbar
                          search={q}
                          onSearchChange={Q}
                          searchPlaceholder="搜索已安装扩展"
                          searchAriaLabel="搜索已安装扩展"
                        />
                        {vn === 0 ? (
                          <EmptyState
                            kind="empty"
                            title="暂无已安装的扩展"
                            action={{
                              label: "前往插件市场",
                              onClick: () => onChange("market"),
                            }}
                          />
                        ) : An.length === 0 &&
                          Rn.length === 0 &&
                          !(C === "theme" && G?.installEnabled && !q.trim()) ? (
                          <EmptyState
                            kind="empty"
                            title="没有匹配的扩展"
                            action={{
                              label: "清除筛选",
                              onClick: () => {
                                V("all");
                                Q("");
                              },
                            }}
                          />
                        ) : (
                          <div className="pm-grid">
                            {An.map((t) => {
                              const i = !!(t.enabled && t.state === "enabled");
                              const o = stateHint(t);
                              const d = !!t.error && (t.state === "failed" || t.dev === true || !!t.revoked);
                              return (
                                <PackageCard
                                  cardId={t.id}
                                  icon={safeIcon(t.icon)}
                                  title={t.name}
                                  onTitleClick={() => D(t.id)}
                                  headerRight={
                                    <Switch
                                      checked={t.enabled}
                                      busy={r}
                                      label={t.name}
                                      onChange={(m) => void Ve(t, m)}
                                    />
                                  }
                                  description={t.description}
                                  alerts={
                                    <>
                                      {t.state === "pending-approval" ? (
                                        <p className="pm-card-alert">{grantSummary(t.grantGroups, "list")}</p>
                                      ) : null}
                                      {d ? (
                                        <p
                                          className="pm-card-alert"
                                          data-tone={t.state === "failed" ? "danger" : undefined}
                                        >
                                          {t.error}
                                        </p>
                                      ) : null}
                                    </>
                                  }
                                  meta={
                                    <>
                                      <span className="admin-dot" data-tone={stateTone(t.state)} />
                                      <span>{stateLabel(t.state, t.failure)}</span>
                                      <span>·</span>
                                      <span>
                                        {sourceBadge(t)}
                                        {" v"}
                                        {t.version}
                                      </span>
                                    </>
                                  }
                                  actions={
                                    <>
                                      {t.state === "pending-approval" ? (
                                        <Button
                                          variant="primary"
                                          size="sm"
                                          disabled={r}
                                          onClick={() => void onApprovePlugin(t)}
                                        >
                                          批准并启用
                                        </Button>
                                      ) : null}
                                      {t.dev && G?.devMode && t.installSource?.from === "dir" ? (
                                        <Button
                                          size="sm"
                                          disabled={r}
                                          tooltip={
                                            t.installSource.dir
                                              ? `修改代码后，按 ${t.installSource.dir} 重新安装`
                                              : "修改代码后重新安装"
                                          }
                                          onClick={() => {
                                            hn((m) => reloadDevPackage(t.id, m), {
                                              successPrefix: "已重新加载",
                                              confirmLabel: "接受并重新加载",
                                            }).catch((m) => {
                                              const L = d_2(m, `重新加载开发包「${t.name}」`, {
                                                method: "POST",
                                              });
                                              if (L.message) {
                                                n_2(L.message, L.kind === "unknown" ? "warning" : "error");
                                              }
                                            });
                                          }}
                                        >
                                          重新加载
                                        </Button>
                                      ) : null}
                                      <Button size="sm" onClick={() => D(t.id)}>
                                        详情
                                      </Button>
                                      {t.primaryAction ? (
                                        <span data-tooltip={i ? undefined : o}>
                                          <Button
                                            variant="primary"
                                            size="sm"
                                            disabled={!i}
                                            onClick={() =>
                                              onOpenEntry(t, t.primaryAction.href, t.primaryAction.label)
                                            }
                                          >
                                            {t.primaryAction.label}
                                          </Button>
                                        </span>
                                      ) : null}
                                    </>
                                  }
                                  key={t.id}
                                />
                              );
                            })}
                            {Rn.map((t) => {
                              const i = t.id === nn;
                              const o = t.id === Nt;
                              return (
                                <PackageCard
                                  icon="color-swatch"
                                  title={t.name}
                                  headerRight={
                                    G?.installEnabled ? (
                                      <Button
                                        size="sm"
                                        tone="danger"
                                        disabled={r}
                                        onClick={() => void Tn(t.id, t.name, i)}
                                      >
                                        卸载
                                      </Button>
                                    ) : null
                                  }
                                  description={
                                    t.description || (t.targetsText ? `适用：${t.targetsText}` : "")
                                  }
                                  meta={
                                    <>
                                      <span className="admin-dot" data-tone={i ? "success" : "neutral"} />
                                      <span>{i ? "使用中" : "未启用"}</span>
                                      <span>·</span>
                                      <span>前台主题 v{t.version}</span>
                                    </>
                                  }
                                  actions={
                                    <>
                                      <Button
                                        variant={i ? "default" : "primary"}
                                        size="sm"
                                        disabled={r}
                                        onClick={() => {
                                          if (i) {
                                            Cn(t, false);
                                            return;
                                          }
                                          confirm({
                                            title: "启用前台主题",
                                            message: `访客访问的前台页面将改用「${t.name}」，未接管的页面仍为官方界面；登录与后台不受影响，可随时停用。`,
                                            confirmLabel: "启用",
                                            tone: "primary",
                                          }).then((d) => {
                                            if (d) {
                                              Cn(t, true);
                                            }
                                          });
                                        }}
                                      >
                                        {i ? "停用" : "启用"}
                                      </Button>
                                      <Button size="sm" disabled={r} onClick={() => void bt(t)}>
                                        {o ? "结束预览" : "预览"}
                                      </Button>
                                      {t.hasSettingsSchema ? (
                                        <Button size="sm" disabled={r} onClick={() => ae(t.id)}>
                                          设置
                                        </Button>
                                      ) : null}
                                      {o ? (
                                        <a
                                          className="ds-button"
                                          data-size="sm"
                                          href="/"
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        >
                                          打开预览
                                        </a>
                                      ) : null}
                                    </>
                                  }
                                  key={`theme-${t.id}`}
                                />
                              );
                            })}
                            {G?.installEnabled && (C === "all" || C === "theme") && !q.trim() ? (
                              <PackageCard
                                icon="cloud-upload"
                                title="上传自制主题"
                                description="上传前台主题包（zip，含 manifest.json 与 dist/）。停用后恢复官方前端。"
                                meta="自制主题未经审核"
                                actions={
                                  <>
                                    <input
                                      ref={Y}
                                      type="file"
                                      accept=".zip,application/zip"
                                      className="hidden"
                                      onChange={(t) => {
                                        const i = t.target.files?.[0];
                                        t.target.value = "";
                                        if (i) {
                                          kt(i);
                                        }
                                      }}
                                    />
                                    <Button size="sm" disabled={r} onClick={() => Y.current?.click()}>
                                      选择 zip 包
                                    </Button>
                                  </>
                                }
                              />
                            ) : null}
                          </div>
                        )}
                      </div>
                    ) : null}
                    {U === "updates" ? (
                      <div className="admin-form-stack min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="pm-summary-text">
                            {qe.length > 0 ? `当前有 ${qe.length} 个扩展可更新` : ""}
                          </span>
                          <Button size="sm" icon="refresh" loading={b} onClick={() => void Me()}>
                            同步目录
                          </Button>
                        </div>
                        {qe.length === 0 ? (
                          <EmptyState kind="empty" title="已安装扩展均为最新版本" />
                        ) : (
                          <div className="pm-grid">
                            {qe.map((t) => {
                              const i = `${t.type}:${t.id}`;
                              return (
                                <PackageCard
                                  icon={safeIcon(t.icon)}
                                  title={t.name}
                                  badge={
                                    <Badge tone="warning">
                                      v{t.installedVersion}
                                      {" → v"}
                                      {t.version}
                                    </Badge>
                                  }
                                  description={t.description}
                                  meta={`${t.official ? "官方" : "社区·已审核"} · ${t.category || "扩展"}`}
                                  actions={
                                    <Button variant="primary" size="sm" onClick={() => f(i)}>
                                      更新 v{t.version}
                                    </Button>
                                  }
                                  key={i}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}
              </TabPanel>
            </div>
          </Card>
          {G?.installEnabled && G.devMode ? (
            <Banner
              tone="warning"
              actions={
                <Button size="sm" onClick={() => $(true)}>
                  安装开发包
                </Button>
              }
            >
              开发者模式已开启：可安装未经审核的开发包，仅在开发者模式开启时运行；关闭后所有开发包立即停止。
            </Banner>
          ) : null}
        </>
      )}
      <PluginDrawer
        plugin={plugin}
        installEnabled={!!G?.installEnabled}
        busy={r}
        runtimeRefreshKey={runtimeRefreshKey}
        onClose={() => D(null)}
        onToggle={(t, i) => void Ve(t, i)}
        onApprove={(t) => void onApprovePlugin(t)}
        onClearData={(t) => {
          const i = t.state === "enabled" || t.state === "starting" || t.state === "stopping";
          confirm({
            title: i ? "停用并清空插件数据" : "清空插件数据",
            message: i
              ? `将先停用「${t.name}」，再删除存储记录与密钥（设置保留）。数据无法恢复，停用后需手动启用。`
              : `将删除「${t.name}」的存储记录与密钥（设置保留）。数据无法恢复。`,
            confirmLabel: i ? "停用并清空数据" : "清空数据",
            tone: "danger",
          }).then((o) => {
            if (o) {
              vt(t, i);
            }
          });
        }}
        onUninstall={(t, onUninstall) =>
          re({
            id: t.id,
            name: t.name,
            onUninstall,
          })
        }
        onOpenEntry={onOpenEntry}
        onOpenShots={(t, i) =>
          se({
            items: t,
            index: i,
          })
        }
      />
      <ThemeSettingsDrawer theme={theme} onClose={() => ae(null)} />
      <MarketPackageDrawer
        pkg={pkg}
        busy={r}
        onClose={() => f(null)}
        onInstall={(t) => void pt(t)}
        onOpenShots={(t, i) =>
          se({
            items: t,
            index: i,
          })
        }
      />
      <InstallDrawer
        open={open}
        busy={r}
        onClose={() => $(false)}
        onInstallZip={(t) =>
          hn((i) => packageFormData(t, i), {
            successPrefix: "已安装开发包",
            confirmLabel: "接受并更新",
          })
        }
        onInstallDir={(t) =>
          hn((i) => installFromDir(t, i), {
            successPrefix: "已安装开发包",
            confirmLabel: "接受并更新",
          })
        }
        onDiscoveryChanged={() => void x()}
      />
      {P ? (
        <PluginPageFrame
          target={P}
          plugin={G?.plugins.find((t) => t.id === P.pluginId) ?? null}
          busy={r}
          onEnablePlugin={onEnablePlugin}
          onApprovePlugin={onApprovePlugin}
          onOpenDetail={onOpenDetail}
          onClose={onClose}
          key={`${P.pluginId}:${P.pageId}`}
        />
      ) : null}
      {ee ? (
        <ScreenshotViewer
          items={ee.items}
          index={ee.index}
          onIndexChange={(t) =>
            se((i) => {
              if (i) {
                return {
                  ...i,
                  index: t,
                };
              }
              return null;
            })
          }
          onClose={() => se(null)}
        />
      ) : null}
      {dialog_1}
      {dialog}
      {ne ? (
        <D_2
          title={`卸载插件「${ne.name}」`}
          busy={r}
          onClose={() => re(null)}
          footer={
            <div className="admin-dialog-actions">
              <Button disabled={r} onClick={() => re(null)}>
                取消
              </Button>
              {ne.onUninstall !== "delete" ? (
                <Button
                  variant="primary"
                  disabled={r}
                  onClick={() => {
                    const t = ne;
                    re(null);
                    en("plugin", t.id, t.name, "keep");
                  }}
                >
                  仅卸载
                </Button>
              ) : null}
              <Button
                tone="danger"
                disabled={r}
                onClick={() => {
                  const t = ne;
                  re(null);
                  en("plugin", t.id, t.name, "delete");
                }}
              >
                卸载并删除数据
              </Button>
            </div>
          }
        >
          <p className="admin-confirm-text">
            {ne.onUninstall === "delete"
              ? "该插件声明卸载时删除数据：设置、存储记录与密钥将一并删除，无法恢复。卸载后重新安装需重新批准权限。"
              : "仅卸载：移除程序文件，保留设置、存储记录与密钥，重新安装后恢复。卸载并删除数据：同时删除设置、存储记录与密钥，无法恢复。卸载后重新安装需重新批准权限。"}
          </p>
        </D_2>
      ) : null}
    </div>
  );
}
function pageHeaderBadge(n) {
  const a = n.plugin.version ? ` v${n.plugin.version}` : "";
  if (n.dev) {
    return `开发包·未审核${a}`;
  }
  if (n.plugin.source === "builtin") {
    return `内置插件${a}`;
  }
  if (n.plugin.official) {
    return `官方插件${a}`;
  }
  return `外部插件${a}`;
}
function PluginPageView({ pluginId, pageId }) {
  const s = useMemo(() => {
    const v = readInitialPageData();
    if (
      !v ||
      typeof v !== "object" ||
      (pluginId && v.plugin?.id && v.plugin.id !== pluginId) ||
      (pageId && v.page?.id && v.page.id !== pageId)
    ) {
      return null;
    }
    return v;
  }, [pluginId, pageId]);
  const [c, r] = useState("");
  const [l, b] = useState(0);
  const I = useRef(null);
  const U = useRef(false);
  const { confirm, dialog } = useConfirm();
  const T = useQuery(
    async (v) => {
      if (!pluginId || !pageId) {
        return {
          plugin: {
            id: pluginId || "",
            name: pluginId || "插件",
          },
          page: {
            id: pageId || "",
            title: "页面不可用",
          },
          frameSrc: null,
          unavailableReason: "缺少插件页面参数",
        };
      }
      let p = null;
      if (!U.current) {
        U.current = true;
        const u = pendingPageData();
        if (u) {
          try {
            const D = await u;
            if (D && typeof D === "object") {
              p = D;
            }
          } catch {}
        }
      }
      if (!p) {
        p = await fetchPluginPageHtml(pluginId, pageId, v);
      }
      if (v.aborted) {
        return null;
      }
      if (p.redirectTo) {
        navigate(p.redirectTo, {
          replace: true,
        });
        return null;
      }
      return p;
    },
    [pluginId, pageId],
    {
      initialData: s ?? undefined,
    },
  );
  const h = T.data ?? null;
  const T_loading = T.loading;
  const C = useEmerge(T_loading);
  const V = useMemo(() => {
    if (!T.error) {
      return null;
    }
    const v = d_2(T.error, "读取插件页面", {
      read: true,
      object: "插件页面",
    });
    return {
      kind: v.kind,
      title: v.kind === "auth" ? "登录已失效" : "页面加载失败",
      reason: v.message || "插件页面上下文加载失败",
    };
  }, [T.error]);
  const q = useCallback(
    (v) =>
      confirm({
        title: v.title,
        message: v.content,
        confirmLabel: v.confirmText,
        cancelLabel: v.cancelText,
        tone: v.danger ? "danger" : "primary",
      }),
    [confirm],
  );
  useEffect(() => {
    const I_current = I.current;
    if (!(!I_current || !h?.frameSrc || !h.nonce)) {
      r("");
      return connectPluginFrame(I_current, {
        pluginId: h.plugin.id || pluginId,
        nonce: h.nonce,
        frameSrc: h.frameSrc,
        tokens: Array.isArray(h.tokens) ? h.tokens : [],
        display: h.display || "page",
        onRevoke: (p) => r(p),
        onConfirm: q,
      });
    }
  }, [h, pluginId, l, q]);
  const Q = h?.page?.title || h?.plugin?.name || "插件页面";
  useEffect(() => {
    if (typeof location === "undefined") {
      return;
    }
    const v = h?.page?.title || h?.plugin?.name || null;
    if (v) {
      emitPageTitle(location.pathname, v);
    }
  }, [h?.page?.title, h?.plugin?.name]);
  return (
    <div className="min-w-0 admin-entry-stack" data-admin-page-view="plugin-page">
      <PageHeader
        title={Q}
        badge={
          h?.plugin?.name ? (
            <Badge tone={h.dev ? "warning" : "neutral"}>
              {h.plugin.name}
              {" · "}
              {pageHeaderBadge(h)}
            </Badge>
          ) : undefined
        }
        actions={
          <Button variant="ghost" size="sm" icon="back" onClick={() => navigate("/admin/plugins")}>
            返回插件
          </Button>
        }
      />
      <Card>
        {T_loading ? (
          <div className="pm-subpage-skel" data-plugin-subpage-loading="true" aria-busy="true">
            <span className="ds-skel-inline pm-subpage-skel-title" aria-hidden="true" />
            <span
              className="ds-skel-inline pm-subpage-skel-line pm-subpage-skel-line--wide"
              aria-hidden="true"
            />
            <span
              className="ds-skel-inline pm-subpage-skel-line pm-subpage-skel-line--mid"
              aria-hidden="true"
            />
            <span
              className="ds-skel-inline pm-subpage-skel-line pm-subpage-skel-line--short"
              aria-hidden="true"
            />
          </div>
        ) : V ? (
          <EmptyState
            kind="error"
            title={V.title}
            reason={V.reason}
            action={
              V.kind === "auth"
                ? {
                    label: "刷新页面",
                    onClick: () => window.location.reload(),
                  }
                : undefined
            }
            onRetry={V.kind === "auth" ? undefined : () => void T.reload()}
          />
        ) : h?.frameSrc ? (
          <div className={`admin-form-stack min-w-0${C ? " ds-value-emerge" : ""}`}>
            {h.dev ? (
              <Banner tone="warning">开发中的插件未经官方审核，仅在开发者模式开启时运行。</Banner>
            ) : null}
            {c ? (
              <Banner
                tone="warning"
                role="alert"
                className="pm-alert"
                actions={
                  <Button
                    size="sm"
                    onClick={() => {
                      U.current = true;
                      r("");
                      b((v) => v + 1);
                      T.reload({
                        reset: true,
                      });
                    }}
                  >
                    重新加载页面
                  </Button>
                }
              >
                {c}
              </Banner>
            ) : null}
            <iframe
              ref={I}
              data-plugin-frame
              tabIndex={0}
              title={Q}
              aria-label={Q}
              sandbox="allow-scripts allow-forms allow-popups"
              referrerPolicy="no-referrer"
              className="pm-frame"
              loading="eager"
              key={`${h.plugin.id}:${h.page.id}:${h.nonce}:${l}`}
            />
          </div>
        ) : (
          <EmptyState
            kind="empty"
            title={h?.unavailableReason || "插件页面不可用"}
            action={{
              label: "返回插件",
              onClick: () => navigate("/admin/plugins"),
            }}
          />
        )}
      </Card>
      {dialog}
    </div>
  );
}
export function prefetch(n, a) {
  const s = matchAdminRoute(n.pathname);
  if (s?.page === "plugin-page") {
    return fetchPluginPageHtml(s.pluginId, s.pageId).catch(() => null);
  }
  return fetchAllPluginData().catch(() => null);
}
function PluginsPage(n) {
  if (n.route.page === "plugin-page") {
    return createElement(PluginPageView, {
      pluginId: n.route.pluginId,
      pageId: n.route.pageId,
    });
  }
  return createElement(PluginsManager, n);
}
export { PluginsPage as default };
