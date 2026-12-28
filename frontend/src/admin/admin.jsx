import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useLayoutEffect,
  Suspense,
} from "react";
import { createPortal } from "react-dom";
import { createRoot as c_1 } from "react-dom/client";
import {
  createLazyComponent as c_2,
  useTheme as u_2,
  themeStore as t_1,
  THEME_MODES as T_2,
  COLOR_PRESETS as B,
  ErrorBoundary as CA_1,
  startChunkReloadGuard as e,
  LOGO_BLACK_URL as l,
  LOGO_WHITE_URL as b_1,
  initScrollbars as s_1,
  configureRuntime as d_2,
} from "../app/runtime";
import {
  fetchJSON as a_2,
  apiFetch as r_1,
  refreshAuth as b_2,
  HttpError as H,
  describeRequestError as d_3,
  setCsrfToken as s_2,
  wsUrl as w_1,
  getWsTicket as g_1,
} from "../app/http";
import {
  readJsonScript as r_2,
  Dialog as D,
  toast as n_1,
  usePopoverPosition as u_3,
  Toasts as N,
  TooltipLayer as T_3,
} from "../app/ui-core";
import {
  setBootstrap,
  getBootstrap,
  registerChunkLoader,
  registerPageLoader,
  navigate,
  isSpaHref,
  normalizePath,
  prefetchHref,
  useAdminLocation,
  invalidatePageData,
  invalidateResources,
  readInitialPageData,
  AdminRouter,
  routeFromPageData,
  pageFromData,
  matchAdminRoute,
  prefetchPageData,
} from "./admin-router";
import { APP_INSET_EVENT as I_1 } from "../app/available-width";
import { StateView as S_2 } from "../app/State";
import {
  Icon as I_2,
  registerIcons as r_3,
  unlockStatusIcon as a_3,
  login as b_4,
  upload as c_3,
  fallbackSvg as d_4,
  bestResultIcon as e_2,
  settings as f_2,
  error as g_3,
  warning as h_2,
  shieldLockIcon as i_2,
  collapse as j_2,
  refresh as k_1,
  close as l_2,
  carrierEnterpriseIcon as m_1,
  wallpaper as n_3,
  offline as o_2,
  peakHoursIcon as p,
  chartLineIcon as q_3,
  processes as s_3,
  targets as t_3,
  connectGapsIcon as u_4,
  expandToolbarIcon as v_2,
  load as w_2,
  start as x_3,
  server as y_1,
  memory as z_3,
  disk as A_3,
  customCssIcon as B_2,
  testConnectionIcon as connect,
  selected as D_2,
  assetValueIcon as coin,
  trafficTotalOutIcon as F,
  trafficTotalInIcon as G,
  trafficQuotaIcon as H_2,
  expiringAssetsIcon as J_1,
  expiry as calendar,
  merchant as L,
  chevronRightIcon as M,
  checkCircleIcon as N_2,
  compare as O,
  packetLossIcon as P_2,
} from "../app/Icon";
import {
  useAnchoredPanel,
  SecuritySubTabs,
  SETTINGS_DOMAINS,
  SETTINGS_INDEX,
  SETTINGS_DOMAIN_LABELS,
  Badge,
  Banner,
  IconButton,
} from "./admin-core";
import { zoneNote } from "../app/business-time";
import "../app/format";
import "../app/traffic-libs";
import "../app/shared-utils";
import "../app/shared-libs";
const BOOTSTRAP_CHANGED_EVENT = "nodelux:admin-bootstrap-changed";
const PAGE_TITLE_EVENT = "nodelux:admin-page-title-changed";
const BootstrapContext = createContext(null);
const bootstrapListeners = new Set();
let bootstrapRefreshSeq = 0;
let appliedBootstrapSeq = 0;
function emitPageTitle(pathname, title) {
  if (!(typeof window === "undefined")) {
    try {
      window.dispatchEvent(
        new CustomEvent(PAGE_TITLE_EVENT, {
          detail: {
            pathname,
            title,
          },
        }),
      );
    } catch {}
  }
}
function mergeBootstrap(a, t) {
  const site = t.site
    ? {
        ...a.site,
        ...t.site,
      }
    : a.site;
  const admin = t.admin
    ? {
        ...a.admin,
        ...(Array.isArray(t.admin.menu)
          ? {
              menu: t.admin.menu,
            }
          : {}),
        ...(Array.isArray(t.admin.bottomItems)
          ? {
              bottomItems: t.admin.bottomItems,
            }
          : {}),
        ...(typeof t.admin.websshEnabled === "boolean"
          ? {
              websshEnabled: t.admin.websshEnabled,
            }
          : {}),
      }
    : a.admin;
  const plugins = t.plugins
    ? {
        ...t.plugins,
      }
    : a.plugins;
  const theme = t.theme
    ? {
        ...a.theme,
        ...t.theme,
      }
    : a.theme;
  return {
    ...a,
    site,
    admin,
    plugins,
    theme,
  };
}
function applyBootstrapPatch(patch) {
  if (!patch || typeof patch !== "object" || !!!(patch.site || patch.admin || patch.plugins || patch.theme)) {
    return false;
  }
  const n = getBootstrap();
  if (n) {
    setBootstrap(mergeBootstrap(n, patch));
  }
  for (const o of bootstrapListeners) {
    o(patch);
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent(BOOTSTRAP_CHANGED_EVENT, {
          detail: {
            patch,
          },
        }),
      );
    } catch {}
  }
  return true;
}
const BOOTSTRAP_PROBE_PAGES = [
  {
    page: "plugins",
    path: "/admin/plugins",
  },
  {
    page: "file-management",
    path: "/admin/file-management",
  },
  {
    page: "audit",
    path: "/admin/audit",
  },
  {
    page: "log-management",
    path: "/admin/log-management",
  },
  {
    page: "settings",
    path: "/admin/settings",
  },
];
function parseBootstrapFromHtml(a) {
  const t = /<script[^>]*\bid=["']ds-admin-bootstrap["'][^>]*>([\s\S]*?)<\/script>/i.exec(a);
  if (!t?.[1]) {
    return null;
  }
  try {
    const n = JSON.parse(t[1]);
    if (!n || n.v !== 1 || n.viewer?.admin !== true) {
      return null;
    }
    return n;
  } catch {
    return null;
  }
}
async function refreshBootstrap(a) {
  if (typeof fetch !== "function") {
    return null;
  }
  const t = ++bootstrapRefreshSeq;
  const n = getBootstrap();
  const o = new Set(n?.admin?.pages ?? []);
  let i = "";
  if (!i) {
    i =
      BOOTSTRAP_PROBE_PAGES.find((l) => o.has(l.page))?.path ||
      (typeof location !== "undefined" ? location.pathname : "/admin/plugins");
  }
  try {
    const d = await fetch(i, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "text/html",
      },
    });
    if (!d.ok) {
      return null;
    }
    const l = await d.text();
    if (t < appliedBootstrapSeq) {
      return null;
    }
    const s = parseBootstrapFromHtml(l);
    if (s) {
      appliedBootstrapSeq = t;
      applyBootstrapPatch({
        site: s.site,
        admin: {
          menu: s.admin.menu,
          bottomItems: s.admin.bottomItems,
          websshEnabled: s.admin.websshEnabled,
        },
        plugins: s.plugins,
        theme: {
          publicCustomCssAvailable: s.theme.publicCustomCssAvailable,
          publicCustomCssEnabled: s.theme.publicCustomCssEnabled,
        },
      });
      return s;
    }
    return null;
  } catch {
    return null;
  }
}
function readBootstrap() {
  if (typeof document === "undefined") {
    return null;
  }
  const a = r_2("ds-admin-bootstrap");
  if (!a || a.v !== 1 || a.viewer?.admin !== true) {
    return null;
  }
  return a;
}
function BootstrapProvider({ value, children }) {
  const [value_1, o] = useState(value);
  useEffect(() => {
    o(value);
    setBootstrap(value);
  }, [value]);
  useEffect(() => {
    const d = (l) => {
      o((s) => mergeBootstrap(s, l));
    };
    bootstrapListeners.add(d);
    return () => {
      bootstrapListeners.delete(d);
    };
  }, []);
  return <BootstrapContext.Provider value={value_1}>{children}</BootstrapContext.Provider>;
}
function useAdminBootstrap() {
  const a = useContext(BootstrapContext);
  if (!a) {
    throw new Error("管理后台启动配置未就绪");
  }
  return a;
}
const AUTH_CHANNEL_NAME = "nodelux-auth-state";
const AUTH_STATE_KEY = "nodelux:auth-state:v1";
const AUTH_EVENT = "nodelux:auth-state";
const LOGIN_PATH = "/login";
function parseAuthMessage(a) {
  if (!a) {
    return null;
  }
  let t = a;
  if (typeof a === "string") {
    try {
      t = JSON.parse(a);
    } catch {
      return null;
    }
  }
  if (!t || typeof t !== "object") {
    return null;
  }
  const n = t;
  if (n.type !== "logout") {
    return null;
  }
  const ts_1 = Number(n.ts);
  if (Number.isFinite(ts_1)) {
    return {
      type: "logout",
      ts: ts_1,
      ...(typeof n.source === "string"
        ? {
            source: n.source,
          }
        : {}),
    };
  }
  return null;
}
function clearSessionData() {
  try {
    sessionStorage.removeItem("nodelux_ssh_vault_unlock_v1");
    for (let t = sessionStorage.length - 1; t >= 0; t -= 1) {
      const n = sessionStorage.key(t);
      if (n && n.startsWith("ds:admin-swr:v1:")) {
        sessionStorage.removeItem(n);
      }
    }
  } catch {}
}
function hasLoggedOutCookie() {
  if (
    typeof document === "undefined" ||
    !/(?:^|;\s*)nodelux_logged_out=1(?:;|$)/.test(document.cookie || "")
  ) {
    return false;
  }
  document.cookie = "nodelux_logged_out=; Path=/; Max-Age=0; SameSite=Lax";
  clearSessionData();
  return true;
}
function sameOriginPath(a) {
  if (!a || typeof location === "undefined") {
    return "";
  }
  try {
    const t = new URL(a, location.href);
    if (t.origin === location.origin) {
      return t.pathname;
    }
    return "";
  } catch {
    return "";
  }
}
function createAuthSync(a = {}) {
  const t = Date.now();
  let n = false;
  let o = false;
  let i = null;
  let d = null;
  const set = new Set();
  const s = (m) => {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.hidden = m;
    }
  };
  const c = (m) => {
    try {
      window.dispatchEvent(
        new CustomEvent(AUTH_EVENT, {
          detail: m,
        }),
      );
    } catch {}
    for (const w of set) {
      try {
        w(m);
      } catch {}
    }
  };
  const b = () => {
    if (!(o || typeof location === "undefined") && location.pathname !== LOGIN_PATH) {
      o = true;
      clearSessionData();
      if (a.onRedirect) {
        a.onRedirect(LOGIN_PATH);
        return;
      }
      location.replace(LOGIN_PATH);
    }
  };
  const y = (m) => {
    if (!n) {
      n = true;
      c(m);
    }
    if (typeof document !== "undefined" && document.prerendering) {
      document.addEventListener("prerenderingchange", b, {
        once: true,
      });
      return;
    }
    b();
  };
  const k = () => {
    if (n) {
      return true;
    }
    try {
      const m = parseAuthMessage(localStorage.getItem(AUTH_STATE_KEY));
      if (m && m.ts >= t) {
        y(m);
        return true;
      }
    } catch {}
    return false;
  };
  const notifyLogout = (m) => {
    const w = {
      type: "logout",
      ts: Date.now(),
      ...(m?.source
        ? {
            source: m.source,
          }
        : {}),
    };
    n = true;
    clearSessionData();
    c(w);
    if (d) {
      try {
        d.postMessage(w);
      } catch {}
    }
    try {
      localStorage.setItem(AUTH_STATE_KEY, JSON.stringify(w));
    } catch {}
  };
  const revalidateSession = (m) => {
    if (k()) {
      s(true);
      return Promise.resolve(false);
    }
    if (a.revalidate === false) {
      return Promise.resolve(true);
    }
    if (i) {
      return i;
    }
    s(true);
    const w =
      a.fetchSession ??
      ((S, r) =>
        r_1(S, {
          ...r,
          recoverAuth: false,
        }));
    i = Promise.resolve()
      .then(() =>
        w("/me", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
          },
        }),
      )
      .then(async (S) => {
        if (!S || !S.ok) {
          return false;
        }
        const r = await S.json().catch(() => null);
        const h = r && typeof r.data === "object" && r.data ? r.data : r;
        return !!(h && h.authenticated === true && h.admin === true);
      })
      .catch(() => false)
      .then((S) => {
        i = null;
        if (!S || n || k()) {
          s(true);
          y({
            type: "logout",
            ts: Date.now(),
            source: m || "session-revalidation",
          });
          return false;
        }
        s(false);
        return true;
      });
    return i;
  };
  const A = (m) => {
    const w = parseAuthMessage(m.data);
    if (w) {
      y(w);
    }
  };
  const u = (m) => {
    if (m.key !== AUTH_STATE_KEY || !m.newValue) {
      return;
    }
    const w = parseAuthMessage(m.newValue);
    if (w) {
      y(w);
    }
  };
  const g = (m) => {
    if (m.persisted) {
      revalidateSession("bfcache-revalidation");
    }
  };
  const L = (m) => {
    if (m.defaultPrevented || m.button !== 0 || m.metaKey || m.ctrlKey || m.shiftKey || m.altKey) {
      return;
    }
    const w = m.target?.closest?.("a[href]");
    if (w && sameOriginPath(w.getAttribute("href")) === "/logout") {
      notifyLogout({
        source: "logout-link",
      });
    }
  };
  const T = (m) => {
    if (m.defaultPrevented) {
      return;
    }
    const w = m.target?.closest?.("form[action]");
    if (w && sameOriginPath(w.getAttribute("action")) === "/logout") {
      notifyLogout({
        source: "logout-form",
      });
    }
  };
  const M = () => {
    revalidateSession("prerender-revalidation");
  };
  if (typeof BroadcastChannel === "function") {
    try {
      d = new BroadcastChannel(AUTH_CHANNEL_NAME);
      d.addEventListener("message", A);
    } catch {
      d = null;
    }
  }
  if (typeof window !== "undefined") {
    window.addEventListener("storage", u);
    window.addEventListener("pageshow", g);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("click", L, true);
    document.addEventListener("submit", T, true);
    if (document.prerendering) {
      document.addEventListener("prerenderingchange", M, {
        once: true,
      });
    }
  }
  if (hasLoggedOutCookie()) {
    notifyLogout({
      source: "server-logout",
    });
    b();
  }
  return {
    notifyLogout,
    revalidateSession,
    onAuthInvalidated(m) {
      set.add(m);
      return () => {
        set.delete(m);
      };
    },
    isInvalidated: () => n,
    destroy() {
      if (d) {
        try {
          d.removeEventListener("message", A);
          d.close();
        } catch {}
        d = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", u);
        window.removeEventListener("pageshow", g);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("click", L, true);
        document.removeEventListener("submit", T, true);
        document.removeEventListener("prerenderingchange", M);
      }
      set.clear();
    },
  };
}
let authSync = null;
function getAuthSync(a) {
  if (!authSync) {
    authSync = createAuthSync(a);
  }
  return authSync;
}
function logout(source = "admin-topbar") {
  if (authSync) {
    authSync.notifyLogout({
      source,
    });
  } else {
    clearSessionData();
    const t = {
      type: "logout",
      ts: Date.now(),
      source,
    };
    if (typeof BroadcastChannel === "function") {
      try {
        const n = new BroadcastChannel(AUTH_CHANNEL_NAME);
        n.postMessage(t);
        n.close();
      } catch {}
    }
    try {
      localStorage.setItem(AUTH_STATE_KEY, JSON.stringify(t));
    } catch {}
  }
}
const PAGE_LOADERS = {
  dashboard: () => import("./dashboard").then((a) => a.DashboardModule),
  "scheduled-tasks": () => import("./scheduled-tasks"),
  groups: () => import("./groups"),
  merchants: () => import("./merchants"),
  "file-management": () => import("./file-management"),
  "ssh-scripts": () => import("./ssh-scripts"),
  "log-management": () => import("./log-management"),
  audit: () => import("./audit"),
  autodiscovery: () => import("./autodiscovery"),
  plugins: () => import("./plugins"),
  "plugin-page": () => import("./plugins"),
  analytics: () => import("./analytics").then((a) => a.AnalyticsModule),
  "billing-report": () => import("./billing-report"),
  "security-settings": () => import("./security-settings"),
  personalization: () => import("./personalization"),
  notification: () => import("./notification"),
  monitor: () => import("./monitor"),
  servers: () => import("./servers"),
  settings: () => import("./settings"),
};
function onAuthInvalid() {
  clearSessionData();
  if (typeof location !== "undefined" && location.pathname !== LOGIN_PATH) {
    location.replace(LOGIN_PATH);
  }
}
function lazyPage(a) {
  const t = c_2({
    load: PAGE_LOADERS[a],
    extractComponent: (n) => n.default,
    recoverAuth: b_2,
    onAuthInvalid,
  });
  registerChunkLoader(a, t.preload);
  registerPageLoader(a, (n, o, i) => {
    const d = t.getLoaded();
    if (d) {
      if (d.prefetch) {
        return d.prefetch(o, i);
      }
      return null;
    }
    return t.preload().then((l) => {
      if (l.prefetch) {
        return l.prefetch(o, i);
      }
      return null;
    });
  });
  return t;
}
const DashboardLazy = lazyPage("dashboard");
const ScheduledTasksLazy = lazyPage("scheduled-tasks");
const GroupsLazy = lazyPage("groups");
const MerchantsLazy = lazyPage("merchants");
const FileManagementLazy = lazyPage("file-management");
const SshScriptsLazy = lazyPage("ssh-scripts");
const LogManagementLazy = lazyPage("log-management");
const AuditLazy = lazyPage("audit");
const AutodiscoveryLazy = lazyPage("autodiscovery");
const PluginsLazy = lazyPage("plugins");
const PluginPageLazy = lazyPage("plugin-page");
const AnalyticsLazy = lazyPage("analytics");
const BillingReportLazy = lazyPage("billing-report");
const SecuritySettingsLazy = lazyPage("security-settings");
const PersonalizationLazy = lazyPage("personalization");
const NotificationLazy = lazyPage("notification");
const MonitorLazy = lazyPage("monitor");
const ServersLazy = lazyPage("servers");
const SettingsLazy = lazyPage("settings");
function NotFoundPage(a) {
  return (
    <div className="admin-not-found glass-card">
      <S_2
        kind="empty"
        title="未找到该后台页面"
        reason="页面不存在或已改名，可以返回控制台继续操作。"
        action={{
          label: "返回控制台",
          onClick: () => navigate("/admin/dashboard"),
        }}
      />
    </div>
  );
}
const PAGES = {
  dashboard: {
    title: "控制台",
    component: DashboardLazy,
  },
  "scheduled-tasks": {
    title: "定时任务",
    component: ScheduledTasksLazy,
  },
  groups: {
    title: "分组管理",
    component: GroupsLazy,
  },
  merchants: {
    title: "商家管理",
    component: MerchantsLazy,
  },
  "file-management": {
    title: "公开素材",
    component: FileManagementLazy,
  },
  "ssh-scripts": {
    title: "SSH 脚本",
    component: SshScriptsLazy,
  },
  "log-management": {
    title: "日志管理",
    component: LogManagementLazy,
  },
  audit: {
    title: "审计日志",
    component: AuditLazy,
  },
  autodiscovery: {
    title: "自动发现",
    component: AutodiscoveryLazy,
  },
  plugins: {
    title: "插件",
    component: PluginsLazy,
  },
  "plugin-page": {
    title: "插件页面",
    component: PluginPageLazy,
  },
  analytics: {
    title: "高级分析",
    component: AnalyticsLazy,
  },
  "billing-report": {
    title: "账单报告",
    component: BillingReportLazy,
  },
  "security-settings": {
    title: "安全与访问",
    component: SecuritySettingsLazy,
  },
  personalization: {
    title: "个性化",
    component: PersonalizationLazy,
  },
  notification: {
    title: "通知管理",
    component: NotificationLazy,
  },
  monitor: {
    title: "网络监控",
    component: MonitorLazy,
  },
  servers: {
    title: "服务器管理",
    component: ServersLazy,
  },
  settings: {
    title: "系统设置",
    component: SettingsLazy,
  },
  "not-found": {
    title: "页面不存在",
    component: NotFoundPage,
  },
};
function preloadPage(page) {
  const component = PAGES[page].component;
  if (component.preload) {
    return component.preload().catch(() => null);
  }
  return Promise.resolve();
}
const COLOR_PRESETS = [
  "#3B82F6",
  "#2563EB",
  "#0EA5E9",
  "#06B6D4",
  "#14B8A6",
  "#10B981",
  "#22C55E",
  "#84CC16",
  "#EAB308",
  "#F59E0B",
  "#F97316",
  "#EF4444",
  "#F43F5E",
  "#EC4899",
  "#D946EF",
  "#A855F7",
  "#8B5CF6",
  "#6366F1",
  "#475569",
  "#1E293B",
];
function normalizeHex(a) {
  const t = String(a ?? "")
    .trim()
    .replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(t)) {
    return `#${t
      .split("")
      .map((o) => o + o)
      .join("")
      .toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(t)) {
    return `#${t.toUpperCase()}`;
  }
  return null;
}
function hexToHsl(a) {
  const t = normalizeHex(a);
  if (!t) {
    return {
      h: 217,
      s: 91,
      l: 60,
    };
  }
  const n = parseInt(t.slice(1, 3), 16) / 255;
  const o = parseInt(t.slice(3, 5), 16) / 255;
  const i = parseInt(t.slice(5, 7), 16) / 255;
  const d = Math.max(n, o, i);
  const l = Math.min(n, o, i);
  const s = (d + l) / 2;
  let c = 0;
  let b = 0;
  if (d !== l) {
    const y = d - l;
    b = s > 0.5 ? y / (2 - d - l) : y / (d + l);
    if (d === n) {
      c = ((o - i) / y + (o < i ? 6 : 0)) / 6;
    } else if (d === o) {
      c = ((i - n) / y + 2) / 6;
    } else {
      c = ((n - o) / y + 4) / 6;
    }
  }
  return {
    h: Math.round(c * 360),
    s: Math.round(b * 100),
    l: Math.round(s * 100),
  };
}
function hslToHex(a, t, n) {
  const o = ((a % 360) + 360) % 360;
  const i = Math.max(0, Math.min(100, t)) / 100;
  const d = Math.max(0, Math.min(100, n)) / 100;
  const l = (1 - Math.abs(2 * d - 1)) * i;
  const s = l * (1 - Math.abs(((o / 60) % 2) - 1));
  const c = d - l / 2;
  let b = 0;
  let y = 0;
  let k = 0;
  if (o < 60) {
    [b, y, k] = [l, s, 0];
  } else if (o < 120) {
    [b, y, k] = [s, l, 0];
  } else if (o < 180) {
    [b, y, k] = [0, l, s];
  } else if (o < 240) {
    [b, y, k] = [0, s, l];
  } else if (o < 300) {
    [b, y, k] = [s, 0, l];
  } else {
    [b, y, k] = [l, 0, s];
  }
  const v = (f) =>
    Math.round((f + c) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${v(b)}${v(y)}${v(k)}`;
}
const HUE_STOPS = [0, 60, 120, 180, 240, 300].map((a) => hslToHex(a, 100, 50));
function ColorPicker({
  id,
  value,
  onChange,
  presets = COLOR_PRESETS,
  disabled = false,
  ariaLabel = "选择颜色",
  className = "",
}) {
  const s = useRef(null);
  const c = useRef(null);
  const b = useRef(null);
  const children = normalizeHex(value) ?? COLOR_PRESETS[0];
  const [k, v] = useState(false);
  const [f, A] = useState(children);
  const [u, g] = useState(() => hexToHsl(children));
  useEffect(() => {
    const r = normalizeHex(value);
    if (r) {
      A(r);
      g(hexToHsl(r));
    } else {
      A(value);
    }
  }, [value]);
  const onClose = useCallback((r) => {
    v(false);
    if (r) {
      c.current?.focus();
    }
  }, []);
  useAnchoredPanel({
    open: k,
    anchor: s,
    panelRef: b,
    focusReturnRef: c,
    onClose,
    align: "left",
    gap: 4,
    edge: 8,
  });
  const T = useCallback(
    (r) => {
      const h = normalizeHex(r);
      if (h) {
        A(h);
        g(hexToHsl(h));
        onChange(h);
      }
    },
    [onChange],
  );
  const M = useCallback(
    (r) => {
      const h = {
        ...u,
        ...r,
      };
      g(h);
      const p = hslToHex(h.h, h.s, h.l);
      A(p);
      onChange(p);
    },
    [u, onChange],
  );
  const m = useMemo(() => presets.map((r) => normalizeHex(r)).filter((r) => !!r), [presets]);
  const w = useMemo(
    () => ({
      "--picker-h-0": HUE_STOPS[0],
      "--picker-h-1": HUE_STOPS[1],
      "--picker-h-2": HUE_STOPS[2],
      "--picker-h-3": HUE_STOPS[3],
      "--picker-h-4": HUE_STOPS[4],
      "--picker-h-5": HUE_STOPS[5],
      "--picker-s-start": hslToHex(u.h, 0, u.l),
      "--picker-s-end": hslToHex(u.h, 100, u.l),
      "--picker-l-start": hslToHex(u.h, u.s, 0),
      "--picker-l-mid": hslToHex(u.h, u.s, 50),
      "--picker-l-end": hslToHex(u.h, u.s, 100),
    }),
    [u.h, u.s, u.l],
  );
  const S = {
    "--admin-swatch-bg": children,
  };
  return (
    <>
      <div
        ref={s}
        className={`admin-color-field${className ? ` ${className}` : ""}`}
        data-open={k ? "true" : undefined}
        data-disabled={disabled ? "true" : undefined}
      >
        <button
          ref={c}
          type="button"
          className="admin-color-swatch-trigger"
          aria-label={ariaLabel}
          aria-expanded={k}
          aria-haspopup="true"
          disabled={disabled}
          data-color={children}
          onClick={() => {
            if (!disabled) {
              v((r) => !r);
            }
          }}
        >
          <span className="admin-color-swatch-chip" style={S} />
        </button>
        <input
          id={id}
          type="text"
          className="admin-color-hex-input"
          value={f}
          disabled={disabled}
          aria-label={`${ariaLabel}十六进制值`}
          placeholder="输入十六进制色值"
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          onChange={(r) => {
            const value = r.target.value;
            A(value);
            if (/^#?[0-9a-fA-F]{6}$/.test(value.trim())) {
              const p = normalizeHex(value);
              if (p) {
                g(hexToHsl(p));
                onChange(p);
              }
            }
          }}
          onBlur={() => {
            const r = normalizeHex(f);
            if (r) {
              A(r);
              g(hexToHsl(r));
              if (r !== children) {
                onChange(r);
              }
            } else {
              A(children);
            }
          }}
        />
      </div>
      {k &&
        createPortal(
          <div
            ref={b}
            role="region"
            aria-label={ariaLabel}
            className="admin-color-popover ds-popover"
            style={w}
          >
            <div className="admin-color-popover-head">
              <span className="admin-color-popover-preview" style={S} />
              <span className="admin-color-popover-hex">{children}</span>
            </div>
            <div className="admin-color-presets" role="group" aria-label="预设主题色">
              {m.map((r) => {
                const h = r === children;
                return (
                  <button
                    type="button"
                    className="admin-color-preset"
                    data-color={r}
                    data-selected={h ? "true" : undefined}
                    aria-label={r}
                    aria-pressed={h}
                    style={{
                      "--admin-swatch-bg": r,
                    }}
                    onClick={() => T(r)}
                    key={r}
                  >
                    {h ? <I_2 name="selected" size="xs" /> : null}
                  </button>
                );
              })}
            </div>
            <div className="admin-color-sliders">
              <label className="admin-color-slider-row">
                <span className="admin-color-slider-meta">
                  <span>色相</span>
                  <span className="admin-color-slider-val">{u.h}°</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={360}
                  value={u.h}
                  aria-label="色相"
                  className="admin-color-range admin-color-range-hue"
                  onChange={(r) =>
                    M({
                      h: Number(r.target.value),
                    })
                  }
                />
              </label>
              <label className="admin-color-slider-row">
                <span className="admin-color-slider-meta">
                  <span>饱和度</span>
                  <span className="admin-color-slider-val">{u.s}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={u.s}
                  aria-label="饱和度"
                  className="admin-color-range admin-color-range-sat"
                  onChange={(r) =>
                    M({
                      s: Number(r.target.value),
                    })
                  }
                />
              </label>
              <label className="admin-color-slider-row">
                <span className="admin-color-slider-meta">
                  <span>亮度</span>
                  <span className="admin-color-slider-val">{u.l}%</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={u.l}
                  aria-label="亮度"
                  className="admin-color-range admin-color-range-light"
                  onChange={(r) =>
                    M({
                      l: Number(r.target.value),
                    })
                  }
                />
              </label>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
function settingsDomainOf(page) {
  if (page === "personalization") {
    return "appearance";
  }
  if (page === "security-settings") {
    return "security";
  }
  if (page === "settings") {
    const t = typeof window !== "undefined" ? window.location.hash.toLowerCase() : "";
    if (t.startsWith("#tab-database") || t.startsWith("#tab-storage") || t.startsWith("#tab-maintenance")) {
      return "data";
    }
    return "general";
  }
  return null;
}
function PageSkeleton({ page }) {
  const domain = settingsDomainOf(page);
  if (domain) {
    return <SecuritySubTabs domain={domain} />;
  }
  return (
    <div className="ds-admin-live-skel" aria-hidden="true" data-page={page}>
      {page === "dashboard" ? <div className="ds-admin-skel-pulse" /> : null}
      <div className="ds-admin-skel-kpis">
        <div className="ds-admin-skel-card" />
        <div className="ds-admin-skel-card" />
        <div className="ds-admin-skel-card" />
        <div className="ds-admin-skel-card" />
      </div>
      {page === "dashboard" ? (
        <div className="ds-admin-skel-grid-2">
          <div className="ds-admin-skel-panel" />
          <div className="ds-admin-skel-panel" />
        </div>
      ) : (
        <div className="ds-admin-skel-table">
          <div className="ds-admin-skel-row" />
          <div className="ds-admin-skel-row" />
          <div className="ds-admin-skel-row" />
          <div className="ds-admin-skel-row" />
        </div>
      )}
    </div>
  );
}
const ONBOARDING_START_SENT_KEY = "nodelux.admin.onboarding.startSent:v1";
const ONBOARDING_HIDDEN_KEY = "nodelux.admin.onboarding.hidden:v1";
const ONBOARDING_DEMO_HIDDEN_KEY = "nodelux.admin.onboarding.demoHidden:v1";
const ONBOARDING_HIDE_MS = 7 * 86400 * 1000;
const ONBOARDING_HIDE_REASONS = new Set(["existingInstance", "dismissed", "completed"]);
function readOnboardingDismissed(a, t) {
  if (a) {
    return "demo";
  }
  try {
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(ONBOARDING_DEMO_HIDDEN_KEY) === "1") {
      return "demo";
    }
    if (typeof localStorage === "undefined") {
      return null;
    }
    const n = localStorage.getItem(ONBOARDING_HIDDEN_KEY);
    if (!n) {
      return null;
    }
    const o = JSON.parse(n);
    const i = typeof o?.reason === "string" ? o.reason : "";
    const d = Number(o?.ts ?? o?.at);
    const l = Date.now() - d;
    if (
      !ONBOARDING_HIDE_REASONS.has(i) ||
      !Number.isFinite(d) ||
      d <= 0 ||
      l < 0 ||
      l >= ONBOARDING_HIDE_MS ||
      (t === 0 && (i === "existingInstance" || i === "completed"))
    ) {
      localStorage.removeItem(ONBOARDING_HIDDEN_KEY);
      return null;
    }
    return i;
  } catch {
    return null;
  }
}
function dismissOnboarding(reason) {
  try {
    if (reason === "demo") {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(ONBOARDING_DEMO_HIDDEN_KEY, "1");
      }
    } else if (ONBOARDING_HIDE_REASONS.has(reason) && typeof localStorage !== "undefined") {
      localStorage.setItem(
        ONBOARDING_HIDDEN_KEY,
        JSON.stringify({
          reason,
          ts: Date.now(),
        }),
      );
    }
  } catch {}
}
function clearOnboardingDismiss() {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(ONBOARDING_HIDDEN_KEY);
    }
  } catch {}
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(ONBOARDING_DEMO_HIDDEN_KEY);
      sessionStorage.removeItem(ONBOARDING_START_SENT_KEY);
    }
  } catch {}
}
const SECOND_FACTOR_REMINDER_API = "/api/admin/v1/auth/second-factor/reminder";
const SECOND_FACTOR_CHECKED_KEY = "nodelux_2fa_reminder_checked";
const ONBOARDING_STEP_ORDER = [
  "/admin/security-settings",
  "/admin/change-password",
  "/admin/access-control",
  "/admin/stats-share-tokens",
  "/admin/servers/add",
  "/admin/autodiscovery",
];
const ONBOARDING_STEPS = {
  billing: {
    eyebrow: "可选配置",
    title: "填写到期时间与价格",
    detail: "填入每期价格和到期时间并保存后，控制台会自动算出每月费用和续费日历。",
    actionLabel: "前往服务器管理",
    targetPath: "/admin/servers",
    ctaLabel: "知道了",
    ctaAction: "dismiss",
    anchorSelectors: [
      "#srv-billing-price",
      "#srv-billing-expire-date",
      "#billing-panel #billing_price",
      "#billing-tab",
      '[data-admin-page-view="servers"] tr.srv-row a[href^="/admin/servers/"]',
    ],
    dismissSelectors: ["#save-server-btn", "[data-save-server-btn]"],
    doneKey: "billing",
  },
  notification: {
    eyebrow: "可选配置",
    title: "启用一个通知渠道",
    detail: "配置 Telegram、邮件或 Webhook 渠道后，离线与到期告警会及时送达。",
    actionLabel: "前往通知管理",
    targetPath: "/admin/notification",
    ctaLabel: "配置 Telegram",
    ctaAction: "clickSelector",
    ctaSelectors: [
      '[data-notif-channel="telegram"] button[data-open-channel-drawer="telegram"]',
      '[data-notif-channel="telegram"] button',
      '#notif-events-health button[data-open-channel-drawer="telegram"]',
    ],
    anchorSelectors: ['[data-notif-channel="telegram"]', "#notif-events-health"],
    dismissSelectors: [
      '[data-notif-channel="telegram"] button',
      '[data-notif-channel="email"] button',
      '[data-notif-channel="webhook"] button',
    ],
    doneKey: "notification",
  },
  "2fa": {
    eyebrow: "可选配置",
    title: "开启两步验证",
    detail: "开启 Telegram 确认或动态码 App 后，新设备登录和查看敏感信息会增加二次确认。",
    actionLabel: "前往安全与访问",
    targetPath: "/admin/security-settings#totp",
    ctaLabel: "知道了",
    ctaAction: "dismiss",
    anchorSelectors: ["#security-section-totp", "#totp", "#sf-totp-row"],
    dismissSelectors: ['#security-section-totp button[role="switch"]'],
    doneKey: "twoFactor",
  },
};
function firstVisible(a) {
  for (const t of a) {
    try {
      const n = document.querySelector(t);
      if (!n || n.hidden) {
        continue;
      }
      const o = n.getBoundingClientRect();
      if (o.width === 0 && o.height === 0 && !n.isConnected) {
        continue;
      }
      return n;
    } catch {}
  }
  return null;
}
function isOverlayOpen() {
  return !!(
    document.body.classList.contains("ds-dialog-open") ||
    document.querySelector('.ds-dialog, .admin-overlay[data-open="true"], .admin-drawer[data-open="true"]')
  );
}
function guidePlacement(a, t, n) {
  const o = window.innerWidth || 1280;
  const i = window.innerHeight || 720;
  if (!a || o < 768) {
    return {
      docked: true,
      placement: "bottom",
      left: 0,
      top: 0,
      arrowX: 24,
    };
  }
  const d = a.getBoundingClientRect();
  if (d.width === 0 && d.height === 0) {
    return {
      docked: true,
      placement: "bottom",
      left: 0,
      top: 0,
      arrowX: 24,
    };
  }
  const l = 12;
  const s = 12;
  const c = t;
  const b = n;
  const placement = d.bottom + l + b + s <= i || d.top - l - b < s ? "bottom" : "top";
  const v = placement === "bottom" ? d.bottom + l : d.top - l - b;
  const f = Math.max(s, Math.min(v, Math.max(s, i - b - s)));
  const A = d.left + d.width / 2;
  const u = A - c / 2;
  const g = Math.max(s, Math.min(u, Math.max(s, o - c - s)));
  const arrowX = Math.max(20, Math.min(c - 20, Math.round(A - g)));
  return {
    docked: false,
    placement,
    left: Math.round(g),
    top: Math.round(f),
    arrowX,
  };
}
async function queryOnboardingState() {
  try {
    const a = {
      promise: null,
    };
    document.dispatchEvent(
      new CustomEvent("nodelux:onboarding:query", {
        detail: a,
      }),
    );
    if (a.promise) {
      return (await a.promise)?.suppress ?? {};
    }
    return {};
  } catch {
    return {};
  }
}
function guideFromSearch(search) {
  if (!search) {
    return null;
  }
  try {
    const t = new URL(location.href);
    const n = t.searchParams.get("guide");
    if (!n || !Object.hasOwn(ONBOARDING_STEPS, n)) {
      return null;
    }
    t.searchParams.delete("guide");
    const o = t.pathname + (t.searchParams.toString() ? `?${t.searchParams.toString()}` : "") + t.hash;
    history.replaceState(history.state, "", o);
    return n;
  } catch {
    return null;
  }
}
function isOnboardingHidden(demoMode) {
  return readOnboardingDismissed(demoMode, null) !== null;
}
function DemoBanner({ demoMode }) {
  if (demoMode) {
    return (
      <div className="admin-demo-banner glass-card" role="status" data-admin-demo-banner="true">
        <I_2 name="info" size="sm" tone="warning" />
        <span>官方演示环境：可随意浏览，修改不会保存；终端、命令执行等功能已关闭</span>
      </div>
    );
  }
  return null;
}
const UPDATE_NOTE_KEY = "nodelux.admin.update:v1";
function readUpdateNote() {
  try {
    return JSON.parse(localStorage.getItem(UPDATE_NOTE_KEY)) || {};
  } catch {
    return {};
  }
}
// 面板有新版本时，后台每一页顶上都提示；点叉关掉后，这个版本不再提示。
function UpdateBanner({ version, demoMode }) {
  const [note, setNote] = useState(readUpdateNote); // 先用上次查到的，页面一打开就在，不会过一会儿才冒出来把内容往下推
  const save = (change) => {
    const next = { ...readUpdateNote(), ...change };
    setNote(next);
    try {
      localStorage.setItem(UPDATE_NOTE_KEY, JSON.stringify(next));
    } catch {}
  };
  useEffect(() => {
    if (demoMode) {
      return;
    }
    let alive = true;
    a_2("/api/version/check-update")
      .then((e) => {
        if (alive && e?.latestStable) {
          save({ from: e.currentVersion, to: e.newVersion || "" });
        }
      })
      .catch(() => {}); // 没查到就沿用上次的结果
    return () => {
      alive = false;
    };
  }, [demoMode]);
  if (demoMode || !note.to || note.from !== version || note.closed === note.to) {
    return null;
  }
  return (
    <Banner
      tone="info"
      className="mb-4"
      actions={
        <>
          <a
            href="/admin/settings#panel-version"
            className="ds-button"
            data-variant="primary"
            data-size="sm"
            onClick={(e) => {
              const cell = document.getElementById("panel-version");
              if (cell) {
                e.preventDefault(); // 已经在设置页：直接滚过去。交给浏览器的话，手机上会停在顶栏底下被盖住
                cell.scrollIntoView({ block: "center" });
              }
            }}
          >
            怎么更新
          </a>
          <IconButton icon="close" label="这个版本不再提示" onClick={() => save({ closed: note.to })} />
        </>
      }
    >
      面板有新版本 {note.to}，现在是 {version}
    </Banner>
  );
}
function OnboardingGuide({ pathname, search, demoMode }) {
  const [o, i] = useState(null);
  const [d, l] = useState(false);
  const [s, c] = useState(null);
  const [b, y] = useState({
    docked: true,
    placement: "bottom",
    left: 0,
    top: 0,
    arrowX: 24,
  });
  const k = useRef(null);
  const v = useRef(null);
  const f = s ? ONBOARDING_STEPS[s] : null;
  const A = (f && f.targetPath.split("#")[0]) || "";
  const u = !!(
    f &&
    (pathname === A ||
      (s === "billing" && pathname.startsWith("/admin/servers/") && pathname !== "/admin/servers/add"))
  );
  const g = useCallback(() => {
    v.current?.classList.remove("ds-guide-target");
    v.current = null;
    c(null);
  }, []);
  useEffect(() => {
    const w = guideFromSearch(search);
    if (!(!w || isOnboardingHidden(demoMode))) {
      c(w);
    }
  }, [pathname, search, demoMode]);
  useEffect(() => {
    if (!s || !u) {
      return;
    }
    const M = ONBOARDING_STEPS[s];
    if (!M?.doneKey) {
      return;
    }
    let m = false;
    const abortController = new AbortController();
    const S = window.setTimeout(() => abortController.abort(), 1500);
    a_2("/api/admin/v1/onboarding", {
      cache: "no-store",
      signal: abortController.signal,
    })
      .then((r) => {
        if (!(m || !r?.success || !r.data)) {
          if (r.data.phase === "hidden" || r.data.items?.[M.doneKey]?.done === true) {
            g();
          }
        }
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(S));
    return () => {
      m = true;
      window.clearTimeout(S);
      abortController.abort();
    };
  }, [s, u, g]);
  useEffect(() => {
    if (!s || !u) {
      return;
    }
    const M = ONBOARDING_STEPS[s];
    if (!M) {
      return;
    }
    const set = new Set();
    const w = () => {
      if (isOverlayOpen()) {
        g();
        return;
      }
      const h = firstVisible(M.anchorSelectors);
      if (v.current !== h) {
        v.current?.classList.remove("ds-guide-target");
        v.current = h;
        h?.classList.add("ds-guide-target");
      }
      if (Array.isArray(M.dismissSelectors)) {
        for (const N of M.dismissSelectors) {
          try {
            const I = document.querySelectorAll(N);
            for (const E of I) {
              if (!set.has(E)) {
                set.add(E);
                E.addEventListener("click", g, {
                  once: true,
                });
              }
            }
          } catch {}
        }
      }
      const k_current = k.current;
      y(guidePlacement(h, k_current?.offsetWidth || 324, k_current?.offsetHeight || 180));
    };
    w();
    const S = typeof MutationObserver !== "undefined" ? new MutationObserver(w) : null;
    S?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "data-open"],
    });
    window.addEventListener("resize", w);
    window.addEventListener("scroll", w, true);
    const r = window.setTimeout(w, 300);
    return () => {
      window.clearTimeout(r);
      S?.disconnect();
      window.removeEventListener("resize", w);
      window.removeEventListener("scroll", w, true);
      for (const h of set) {
        h.removeEventListener("click", g);
      }
      v.current?.classList.remove("ds-guide-target");
      v.current = null;
    };
  }, [s, u, g]);
  useEffect(() => {
    if (!s) {
      return;
    }
    const M = (S) => {
      if (S.key === "Escape" && !S.defaultPrevented && !isOverlayOpen()) {
        g();
      }
    };
    const m = () => g();
    const w = () => {
      if (s === "billing") {
        g();
      }
    };
    window.addEventListener("keydown", M);
    window.addEventListener("nodelux:data-changed", m);
    window.addEventListener("nodelux:server-saved", w);
    return () => {
      window.removeEventListener("keydown", M);
      window.removeEventListener("nodelux:data-changed", m);
      window.removeEventListener("nodelux:server-saved", w);
    };
  }, [s, g]);
  useEffect(() => {
    if (ONBOARDING_STEP_ORDER.some((w) => pathname.startsWith(w))) {
      return;
    }
    let M = false;
    const m = window.setTimeout(() => {
      (async () => {
        const w = await queryOnboardingState();
        if (!(M || w.twoFactorReminder === true)) {
          try {
            if (sessionStorage.getItem(SECOND_FACTOR_CHECKED_KEY)) {
              return;
            }
          } catch {}
          if (!isOverlayOpen()) {
            try {
              sessionStorage.setItem(SECOND_FACTOR_CHECKED_KEY, "1");
            } catch {}
            try {
              const S = await a_2(SECOND_FACTOR_REMINDER_API, {
                cache: "no-store",
              });
              if (!M && S?.success && S.data?.show === true) {
                i({
                  telegramAvailable: S.data.telegramAvailable === true,
                });
              }
            } catch {}
          }
        }
      })();
    }, 1500);
    return () => {
      M = true;
      window.clearTimeout(m);
    };
  }, [pathname]);
  const L = async () => {
    if (!d) {
      l(true);
      try {
        const M = await a_2(`${SECOND_FACTOR_REMINDER_API}/actions/snooze`, {
          method: "POST",
        });
        if (!M || M.success === false) {
          throw new H(M?.message || "暂停提醒失败", 200, M, "POST");
        }
        i(null);
      } catch (error) {
        const m = d_3(error, "暂停 2FA 提醒", {
          method: "POST",
        });
        if (m.message) {
          n_1(m.message, m.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        l(false);
      }
    }
  };
  const T = () => {
    if (f && (g(), f.ctaAction === "clickSelector" && f.ctaSelectors?.length)) {
      const M =
        firstVisible(f.ctaSelectors) || f.ctaSelectors.map((m) => document.querySelector(m)).find((m) => !!m);
      if (M && typeof M.click === "function") {
        M.click();
      }
    }
  };
  return (
    <>
      {f && u
        ? createPortal(
            <section
              ref={k}
              className="ds-popover ds-guide-popover"
              role="region"
              aria-labelledby="ds-guide-target-title"
              data-admin-guide-bar={s}
              data-guide-popover={s}
              data-placement={b.placement}
              data-docked={b.docked ? "true" : "false"}
              style={
                b.docked
                  ? undefined
                  : {
                      left: `${b.left}px`,
                      top: `${b.top}px`,
                      "--ds-guide-arrow-x": `${b.arrowX}px`,
                    }
              }
            >
              {b.docked ? null : <div className="ds-guide-arrow" aria-hidden="true" />}
              <div className="ds-guide-head">
                <span className="ds-guide-eyebrow">{f.eyebrow}</span>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="ghost"
                  data-shape="square"
                  aria-label="关闭引导"
                  onClick={g}
                >
                  <I_2 name="close" size="sm" />
                </button>
              </div>
              <h3 className="ds-guide-title" id="ds-guide-target-title">
                {f.title}
              </h3>
              <p className="ds-guide-desc">{f.detail}</p>
              <div className="ds-guide-foot">
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="ghost"
                  onClick={() => {
                    g();
                    navigate("/admin/dashboard?guide=checklist");
                  }}
                >
                  返回控制台清单
                </button>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="primary"
                  data-guide-action="target-cta"
                  onClick={T}
                >
                  {f.ctaLabel}
                </button>
              </div>
            </section>,
            document.body,
          )
        : f && (
            <aside className="admin-guide-bar glass-card" role="status" data-admin-guide-bar={s}>
              <div className="admin-guide-copy">
                <I_2 name="tip" size="base" tone="accent" />
                <div className="admin-guide-text">
                  <strong>{f.title}</strong>
                  <span>{f.detail}</span>
                </div>
              </div>
              <div className="admin-guide-actions">
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="ghost"
                  onClick={() => {
                    g();
                    navigate("/admin/dashboard?guide=checklist");
                  }}
                >
                  返回控制台清单
                </button>
                <a
                  href={f.targetPath}
                  className="ds-button"
                  data-size="sm"
                  data-variant="primary"
                  data-reload={isSpaHref(f.targetPath) ? undefined : ""}
                  onClick={g}
                >
                  {f.actionLabel}
                </a>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="ghost"
                  data-shape="square"
                  aria-label="关闭引导"
                  onClick={g}
                >
                  <I_2 name="close" size="sm" />
                </button>
              </div>
            </aside>
          )}
      {o && (
        <D
          title="建议开启 2FA（两步验证）"
          busy={d}
          onClose={() => i(null)}
          footer={
            <div className="admin-dialog-actions">
              <button type="button" className="ds-button" disabled={d} onClick={() => void L()}>
                7 天内不再提醒
              </button>
              <button
                type="button"
                className="ds-button"
                data-variant="primary"
                disabled={d}
                onClick={() => {
                  const M = o.telegramAvailable ? "telegram" : "totp";
                  i(null);
                  navigate(`/admin/security-settings?sf-enable=${M}#totp`);
                }}
              >
                {o.telegramAvailable ? "开启 Telegram 确认" : "设置动态码 App"}
              </button>
            </div>
          }
        >
          <div className="admin-reminder-body">
            <p>
              当前只凭管理员密码即可登录后台、查看服务器保存的 SSH 密码。开启 2FA
              后，新设备登录和查看敏感信息时需要额外确认。
            </p>
            <p className="text-theme-secondary">
              {o.telegramAvailable ? (
                <>
                  已绑定 Telegram 私聊，可直接开启私聊确认；也可以{" "}
                  <a
                    href="/admin/security-settings?sf-enable=totp#totp"
                    className="text-link"
                    data-reload={isSpaHref("/admin/security-settings") ? undefined : ""}
                    onClick={() => i(null)}
                  >
                    改用动态码 App
                  </a>
                  。
                </>
              ) : (
                "开启动态码 App：用手机扫码绑定后，新设备登录时输入 6 位动态码。"
              )}
            </p>
          </div>
        </D>
      )}
    </>
  );
}
const SIDEBAR_STATE_KEY = "admin-sidebar-state";
const SIDEBAR_COLLAPSED_KEY = "sidebarCollapsed";
const SIDEBAR_GROUPS_KEY = "admin-sidebar-open-groups:v2";
const SIDEBAR_SCROLL_KEY = "admin-sidebar-scroll:v1";
function readSidebarCollapsed() {
  try {
    const a = localStorage.getItem(SIDEBAR_STATE_KEY);
    if (a) {
      const n = JSON.parse(a);
      if (
        n &&
        (n.collapsePreferenceSet === true ||
          (n.collapsePreferenceSet === undefined && typeof n.collapsed === "boolean"))
      ) {
        return {
          collapsed: n.collapsed === true,
          collapsePreferenceSet: true,
        };
      }
    }
    const t = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (t !== null) {
      return {
        collapsed: t === "true",
        collapsePreferenceSet: true,
      };
    }
  } catch {}
  return {
    collapsed: false,
    collapsePreferenceSet: false,
  };
}
function saveSidebarCollapsed(collapsed) {
  try {
    localStorage.setItem(
      SIDEBAR_STATE_KEY,
      JSON.stringify({
        collapsed,
        collapsePreferenceSet: true,
      }),
    );
  } catch {}
}
function readOpenGroups() {
  try {
    const a = localStorage.getItem(SIDEBAR_GROUPS_KEY);
    if (!a) {
      return [];
    }
    const t = JSON.parse(a);
    if (Array.isArray(t)) {
      return t.filter((n) => typeof n === "string" && n.length > 0).slice(0, 1);
    }
    return [];
  } catch {
    return [];
  }
}
function saveOpenGroups(a) {
  try {
    const t = a.filter((n) => typeof n === "string" && n.length > 0).slice(0, 1);
    localStorage.setItem(SIDEBAR_GROUPS_KEY, JSON.stringify(t));
  } catch {}
}
function menuHasItem(a, t) {
  if (!t) {
    return false;
  }
  for (const n of a) {
    for (const o of n.items) {
      if (o.id === t) {
        return Array.isArray(o.children) && o.children.length > 0;
      }
    }
  }
  return false;
}
function initialOpenGroups(menu, activeItemId, n) {
  if (activeItemId && menuHasItem(menu, activeItemId)) {
    return [activeItemId];
  }
  return n.filter((o) => typeof o === "string" && o.length > 0).slice(0, 1);
}
function toggleOpenGroup(a, t) {
  if (t) {
    if (a.includes(t)) {
      return [];
    }
    return [t];
  }
  return [];
}
function readSidebarScroll() {
  try {
    const a = localStorage.getItem(SIDEBAR_SCROLL_KEY);
    const t = Number(a);
    if (Number.isFinite(t) && t >= 0) {
      return t;
    }
    return 0;
  } catch {
    return 0;
  }
}
function saveSidebarScroll(scrollTop) {
  try {
    localStorage.setItem(SIDEBAR_SCROLL_KEY, String(Math.max(0, Math.round(scrollTop))));
  } catch {}
}
function layoutWidth(a, t) {
  const insetRight = Number.isFinite(t) && t > 0 ? t : 0;
  const width = Math.max(0, a - insetRight);
  return {
    width,
    insetRight,
    narrow: width < 1024,
    compact: width >= 1024 && width < 1280,
    small: width < 768,
    tiny: width < 640,
  };
}
function currentLayoutWidth() {
  if (typeof window === "undefined") {
    return layoutWidth(1440, 0);
  }
  const a = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-inset-right")) || 0;
  return layoutWidth(window.innerWidth, a);
}
function shouldAutoCollapse(a, t) {
  if (t.narrow) {
    return false;
  }
  if (t.compact && t.insetRight > 0) {
    return true;
  }
  if (a.collapsePreferenceSet) {
    return a.collapsed;
  }
  return t.compact;
}
function splitPath(path) {
  const t = path.indexOf("#");
  if (t === -1) {
    return {
      pathname: normalizePath(path),
      hash: "",
    };
  }
  return {
    pathname: normalizePath(path.slice(0, t)),
    hash: path.slice(t + 1),
  };
}
const PLUGIN_PAGE_PATH = /^\/admin\/plugins\/[^/]+\/pages\/[^/]+$/;
function activeMenuState(menu, pathname, n, items = []) {
  const i =
    items.length > 0
      ? [
          ...menu,
          {
            id: "__bottom__",
            section: "",
            items,
          },
        ]
      : menu;
  const d = normalizePath(pathname);
  const l = d === "/admin/setting" || d === "/admin/advanced-settings" ? "/admin/settings" : d;
  const s = n.replace(/^#/, "");
  const c = !s && d === "/admin/advanced-settings" ? "tab-database" : s;
  const b = c.indexOf("/");
  const y = b >= 0 ? c.slice(0, b) : c;
  let k = null;
  let v = null;
  let f = null;
  let A = 0;
  const u = (path, M) => {
    const m = normalizePath(path);
    if (m.length > A && l.startsWith(`${m}/`)) {
      f = M;
      A = m.length;
    }
  };
  for (const T of i) {
    for (const M of T.items) {
      const m = normalizePath(M.path);
      const w = (M.activePaths ?? []).some((h) => normalizePath(h) === l);
      const S = M.children ?? [];
      const r = S.filter((h) => splitPath(h.path).pathname === l);
      if (r.length > 0) {
        const h = (p) => {
          if (p) {
            return r.find((N) => !!(splitPath(N.path).hash === p || N.activeHashes?.includes(p)));
          }
        };
        k = M;
        v =
          h(c) ??
          (y !== c ? h(y) : undefined) ??
          r.find((p) => p.id === M.defaultChildId) ??
          r.find((p) => !splitPath(p.path).hash) ??
          r[0] ??
          null;
        break;
      }
      if (m === l || w) {
        k = M;
        v = m === l ? (S.find((h) => h.id === M.defaultChildId) ?? null) : null;
        break;
      }
      u(M.path, M);
      for (const h of S) {
        u(h.path, M);
      }
    }
    if (k) {
      break;
    }
  }
  const g = k ?? f;
  if (!g) {
    return {
      item: null,
      child: null,
      context: null,
    };
  }
  const context =
    g.children && g.children.length > 0
      ? {
          id: g.id,
          path: g.path,
          icon: g.icon,
          text: g.text,
          children: g.children,
          activeChild: v,
        }
      : null;
  return {
    item: g,
    child: v,
    context,
  };
}
function pageTitleFor(route, t, title) {
  if (route.page === "personalization") {
    return "外观与前台";
  }
  if (route.page === "security-settings") {
    if (route.subview === "stats-share-tokens") {
      return "节点分享链接";
    }
    if (route.subview === "change-password") {
      return "修改密码";
    }
    return "安全与访问";
  }
  if (route.page === "servers") {
    if (route.view === "add") {
      return "添加服务器";
    }
    if (route.view === "detail") {
      return "编辑服务器";
    }
  }
  const { item, child } = t;
  if (item && child && normalizePath(child.path) !== normalizePath(item.path)) {
    return child.text;
  }
  return item?.text || title;
}
function activeMenuId(item, pathname, n, currentMenuId) {
  if (item) {
    return item.id;
  }
  const i = normalizePath(pathname);
  if (PLUGIN_PAGE_PATH.test(i)) {
    return "plugins";
  }
  if (i === normalizePath(n)) {
    return currentMenuId;
  }
  return null;
}
function FlyoutMenu({ item, anchor, activeChildId, onEnter, onLeave, onSelect }) {
  const l = useRef(null);
  u_3(!!anchor, anchor, l, {
    align: "left",
    gap: 6,
    edge: 8,
  });
  if (!anchor || !item.children?.length) {
    return null;
  }
  return createPortal(
    <div ref={l} className="admin-flyout-panel ds-popover" onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="admin-flyout-title">{item.text}</div>
      <div className="admin-flyout-list">
        {item.children.map((s) => {
          const c = isSpaHref(s.path);
          return (
            <a
              href={s.path}
              className="admin-flyout-link"
              data-reload={c ? undefined : ""}
              aria-current={activeChildId === s.id ? "page" : undefined}
              onClick={onSelect}
              key={s.id}
            >
              <span>{s.text}</span>
            </a>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
function Sidebar({
  siteName,
  siteUrl,
  menu,
  bottomItems = [],
  activeItemId,
  activeChildId,
  collapsed,
  isMobile,
  onNavigateDone,
  onOpenCommandPalette,
}) {
  const y = useRef(null);
  const [k, v] = useState(() => initialOpenGroups(menu, activeItemId, readOpenGroups()));
  const [f, A] = useState(null);
  const u = useRef(0);
  const g = useMemo(() => new Set(k), [k]);
  const L = useMemo(() => menuHasItem(menu, activeItemId), [menu, activeItemId]);
  const T = useRef(activeItemId);
  useEffect(() => {
    const r = T.current !== activeItemId;
    T.current = activeItemId;
    if (!(!r || !activeItemId || !L)) {
      v((h) => {
        if (h.length === 1 && h[0] === activeItemId) {
          return h;
        }
        const p = [activeItemId];
        saveOpenGroups(p);
        return p;
      });
    }
  }, [activeItemId, L]);
  useEffect(() => {
    const y_current = y.current;
    if (!y_current || isMobile) {
      return;
    }
    const h = readSidebarScroll();
    if (h > 0) {
      y_current.scrollTop = h;
    }
  }, [isMobile]);
  useEffect(() => () => window.clearTimeout(u.current), []);
  const M = useCallback((r) => {
    v((h) => {
      const p = toggleOpenGroup(h, r);
      saveOpenGroups(p);
      return p;
    });
  }, []);
  const onLeave = useCallback(() => {
    window.clearTimeout(u.current);
    u.current = window.setTimeout(() => A(null), 160);
  }, []);
  const onEnter = useCallback(() => {
    window.clearTimeout(u.current);
  }, []);
  const S = (r) => {
    const h = isSpaHref(r.path);
    const p = activeChildId === r.id;
    return (
      <a
        href={r.path}
        className="admin-subnav-link"
        data-reload={h ? undefined : ""}
        aria-current={p ? "page" : undefined}
        onPointerEnter={h ? () => prefetchHref(r.path) : undefined}
        onClick={onNavigateDone}
        key={r.id}
      >
        <span className="admin-subnav-label">{r.text}</span>
      </a>
    );
  };
  return (
    <div className="admin-sidebar-inner" data-collapsed={collapsed ? "true" : undefined}>
      {!isMobile && (
        <div className="admin-sidebar-brand-row">
          <a
            href={siteUrl || "/"}
            className="admin-sidebar-brand"
            data-reload=""
            data-tooltip={collapsed ? siteName : undefined}
          >
            <span className="admin-brand-mark ds-brand-logo" aria-hidden="true" />
            {!collapsed && <span className="admin-sidebar-brand-name">{siteName}</span>}
          </a>
        </div>
      )}
      <div className="admin-sidebar-search-wrap">
        <button
          type="button"
          className="ds-button admin-sidebar-search"
          data-size="sm"
          aria-label="快速搜索与命令面板"
          data-tooltip={collapsed ? "快速跳转 (⌘K)" : undefined}
          onClick={() => {
            onNavigateDone?.();
            onOpenCommandPalette();
          }}
        >
          <I_2 name="search" size="sm" />
          {!collapsed && (
            <>
              <span className="admin-sidebar-search-text">快速跳转…</span>
              <kbd className="admin-kbd">⌘K</kbd>
            </>
          )}
        </button>
      </div>
      <nav
        ref={y}
        className="admin-sidebar-scroll"
        aria-label="后台导航"
        onScroll={(r) => {
          if (!isMobile) {
            saveSidebarScroll(r.currentTarget.scrollTop);
          }
        }}
      >
        {menu.map((r) => (
          <div className="admin-nav-section" data-section-id={r.id} key={r.id}>
            {!collapsed && <div className="admin-nav-section-title">{r.section}</div>}
            <ul className="admin-nav-list">
              {r.items.map((h) => {
                const p = Array.isArray(h.children) && h.children.length > 0;
                const N = activeItemId === h.id;
                const I = g.has(h.id);
                const E = isSpaHref(h.path);
                const B = h.icon || "dashboard";
                if (p && !collapsed) {
                  return (
                    <li className="admin-nav-group" data-active={N ? "true" : undefined} key={h.id}>
                      <button
                        type="button"
                        className="admin-nav-item admin-nav-group-trigger"
                        aria-expanded={I}
                        data-active={N ? "true" : undefined}
                        onClick={() => M(h.id)}
                      >
                        <I_2 name={B} size="base" />
                        <span className="admin-nav-label">{h.text}</span>
                        {h.badge && <span className="admin-nav-badge">{h.badge}</span>}
                        <I_2 name="expand" size="xs" className={`admin-nav-chevron${I ? " is-open" : ""}`} />
                      </button>
                      {I && <div className="admin-subnav-list">{h.children.map(S)}</div>}
                    </li>
                  );
                }
                return (
                  <li
                    className="admin-nav-entry"
                    onMouseEnter={
                      collapsed && p
                        ? (Y) => {
                            onEnter();
                            A({
                              item: h,
                              anchor: Y.currentTarget,
                            });
                          }
                        : undefined
                    }
                    onMouseLeave={collapsed && p ? onLeave : undefined}
                    key={h.id}
                  >
                    <a
                      href={h.path}
                      className="admin-nav-item"
                      data-reload={E ? undefined : ""}
                      data-active={N ? "true" : undefined}
                      aria-current={N && !p ? "page" : undefined}
                      data-tooltip={collapsed && !p ? h.text : undefined}
                      onPointerEnter={E ? () => prefetchHref(h.path) : undefined}
                      onClick={onNavigateDone}
                    >
                      <I_2 name={B} size="base" />
                      {!collapsed && <span className="admin-nav-label">{h.text}</span>}
                      {!collapsed && h.badge && <span className="admin-nav-badge">{h.badge}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {bottomItems.length > 0 ? (
          <div className="admin-nav-section admin-nav-bottom" data-section-id="bottom">
            <div className="admin-nav-bottom-divider" role="separator" />
            <ul className="admin-nav-list">
              {bottomItems.map((r) => {
                const h = activeItemId === r.id;
                const p = isSpaHref(r.path);
                const N = r.icon || "dashboard";
                return (
                  <li className="admin-nav-entry" key={r.id}>
                    <a
                      href={r.path}
                      className="admin-nav-item"
                      data-reload={p ? undefined : ""}
                      data-active={h ? "true" : undefined}
                      aria-current={h ? "page" : undefined}
                      data-tooltip={collapsed ? r.text : undefined}
                      onPointerEnter={p ? () => prefetchHref(r.path) : undefined}
                      onClick={onNavigateDone}
                    >
                      <I_2 name={N} size="base" />
                      {!collapsed && <span className="admin-nav-label">{r.text}</span>}
                      {!collapsed && r.badge && <span className="admin-nav-badge">{r.badge}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </nav>
      {collapsed && f && (
        <FlyoutMenu
          item={f.item}
          anchor={f.anchor}
          activeChildId={activeChildId}
          onEnter={onEnter}
          onLeave={onLeave}
          onSelect={() => A(null)}
        />
      )}
    </div>
  );
}
function MobileNavDrawer({
  siteName,
  siteUrl,
  menu,
  bottomItems,
  activeItemId,
  activeChildId,
  collapsed,
  narrow,
  mobileOpen,
  onCloseMobile,
  onOpenCommandPalette,
}) {
  if (narrow) {
    if (mobileOpen) {
      return (
        <D title={siteName} variant="drawer" className="admin-mobile-nav-drawer" onClose={onCloseMobile}>
          <Sidebar
            siteName={siteName}
            siteUrl={siteUrl}
            menu={menu}
            bottomItems={bottomItems}
            activeItemId={activeItemId}
            activeChildId={activeChildId}
            collapsed={false}
            isMobile
            onNavigateDone={onCloseMobile}
            onOpenCommandPalette={onOpenCommandPalette}
          />
        </D>
      );
    }
    return null;
  }
  return (
    <aside
      className="admin-sidebar"
      data-collapsed={collapsed ? "true" : undefined}
      aria-label="管理后台侧边栏"
    >
      <Sidebar
        siteName={siteName}
        siteUrl={siteUrl}
        menu={menu}
        bottomItems={bottomItems}
        activeItemId={activeItemId}
        activeChildId={activeChildId}
        collapsed={collapsed}
        isMobile={false}
        onOpenCommandPalette={onOpenCommandPalette}
      />
    </aside>
  );
}
function swatchColors(a, dark) {
  return [dark ? a.surfaceColorDark : a.surfaceColor, "var(--bg-color)", a.brandColor];
}
function swatchStyle(a) {
  return {
    "--swatch-color": a,
  };
}
function saveWithToast(a, t, n) {
  return a.then(
    (done) => n && done !== false && n_1(n, "success"),
    (o) => {
      const i = d_3(o, `保存${t}`);
      if (i.message) {
        n_1(i.message, i.kind === "unknown" ? "warning" : "error");
      }
    },
  );
}
function markStatsConnectionActive() {
  try {
    localStorage.setItem(
      "stats_connection_state",
      JSON.stringify({
        active: "true",
        timestamp: String(Date.now()),
      }),
    );
    localStorage.removeItem("stats_first_data_received");
    const a = localStorage.getItem("network_data_cache");
    if (a) {
      const t = JSON.parse(a);
      if (t && typeof t === "object") {
        t.timestamp = Date.now();
        localStorage.setItem("network_data_cache", JSON.stringify(t));
      }
    }
  } catch {}
}
function ThemePanel({ themeConfig }) {
  const { state, input, saving } = u_2();
  const [i, d] = useState(false);
  const [l, s] = useState(themeConfig.publicCustomCssEnabled);
  const [c, b] = useState(false);
  const [y, k] = useState(false);
  useEffect(() => {
    s(themeConfig.publicCustomCssEnabled);
  }, [themeConfig.publicCustomCssEnabled]);
  useEffect(() => {
    if (!i) {
      b(false);
    }
  }, [i]);
  const v = useRef(null);
  const f = useRef(null);
  const A = useRef(0);
  const u = useRef(0);
  u_3(i, v, f, {
    align: "right",
    gap: 6,
    edge: 8,
  });
  useEffect(
    () => () => {
      window.clearTimeout(A.current);
      cancelAnimationFrame(u.current);
    },
    [],
  );
  useEffect(() => {
    if (!i) {
      return;
    }
    const p = (I) => {
      const I_target = I.target;
      if (!v.current?.contains(I_target) && !f.current?.contains(I_target)) {
        d(false);
      }
    };
    const N = (I) => {
      if (I.key === "Escape") {
        d(false);
        v.current?.focus();
      }
    };
    document.addEventListener("pointerdown", p);
    document.addEventListener("keydown", N);
    return () => {
      document.removeEventListener("pointerdown", p);
      document.removeEventListener("keydown", N);
    };
  }, [i]);
  const g = t_1.activePresetId();
  const L = state.mode === "system" ? "theme-system" : state.dark ? "theme-dark" : "theme-light";
  const T = !!(
    input.wallpaper.url ||
    input.wallpaper.dayUrl ||
    input.wallpaper.nightUrl ||
    input.wallpaper.device.desktop.dayUrl ||
    input.wallpaper.device.desktop.nightUrl ||
    input.wallpaper.device.mobile.dayUrl ||
    input.wallpaper.device.mobile.nightUrl
  );
  const M = (mode) => {
    t_1.setMode(mode);
    try {
      window.dispatchEvent(
        new CustomEvent("theme:changed", {
          detail: {
            mode,
          },
        }),
      );
    } catch {}
    d(false);
  };
  const m = () => {
    if (y) {
      return;
    }
    const p = l;
    const N = !p;
    b(true);
    s(N);
    k(true);
    a_2("/admin/personalization", {
      method: "POST",
      body: JSON.stringify({
        personalization: {
          publicUserCustomCss: {
            enabled: N,
          },
        },
      }),
    })
      .then((I) => {
        if (!I || I.code !== 1) {
          throw new Error(I?.msg || I?.message || "保存失败");
        }
        applyBootstrapPatch({
          theme: {
            publicCustomCssEnabled: N,
          },
        });
      })
      .catch((I) => {
        s(p);
        const E = d_3(I, "保存自定义样式");
        if (E.message) {
          n_1(E.message, E.kind === "unknown" ? "warning" : "error");
        }
      })
      .finally(() => k(false));
  };
  const w = (p) => {
    const N = Array.from(f.current?.querySelectorAll("[data-mode]") ?? []);
    if (!N.length) {
      return;
    }
    const I = N.indexOf(document.activeElement);
    N[(I + p + N.length) % N.length]?.focus();
  };
  const S = (p) => {
    if (p.key === "Escape" && i) {
      p.preventDefault();
      d(false);
      v.current?.focus();
    } else if (p.key === "ArrowDown") {
      p.preventDefault();
      if (!i) {
        d(true);
      }
      cancelAnimationFrame(u.current);
      u.current = requestAnimationFrame(() => w(document.activeElement === v.current ? 0 : 1));
    } else if (p.key === "ArrowUp" && i) {
      p.preventDefault();
      w(-1);
    }
  };
  const onMouseEnter = () => window.clearTimeout(A.current);
  const onMouseLeave = () => {
    if (i) {
      A.current = window.setTimeout(() => d(false), 300);
    }
  };
  return (
    <div onKeyDown={S} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      <button
        id="theme-dropdown-toggle"
        ref={v}
        type="button"
        className="ds-button"
        data-variant="ghost"
        data-shape="square"
        aria-label="主题与外观"
        data-tooltip="主题与外观"
        aria-haspopup="menu"
        aria-expanded={i}
        onClick={() => d((p) => !p)}
      >
        <I_2 name={L} size="base" />
      </button>
      {i &&
        createPortal(
          <div
            id="theme-dropdown-menu"
            ref={f}
            className="admin-theme-panel ds-popover"
            role="menu"
            onKeyDown={S}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
          >
            <div className="ds-menu-body">
              {T_2.map((p) => (
                <button
                  type="button"
                  role="menuitemradio"
                  data-mode={p.mode}
                  className="ds-menu-item"
                  aria-checked={state.mode === p.mode}
                  onClick={() => M(p.mode)}
                  key={p.mode}
                >
                  <I_2 name={p.icon} />
                  <span>{p.label}</span>
                </button>
              ))}
              <div className="ds-menu-divider" />
              <div className="admin-theme-section">
                <div className="admin-theme-label">
                  <I_2 name="appearance" size="sm" />
                  <span>配色预设</span>
                </div>
                <div
                  id="appbar-branding-swatches"
                  className="admin-theme-swatches"
                  role="radiogroup"
                  aria-label="配色预设"
                  aria-busy={saving.has("branding") || undefined}
                >
                  {B.map((p) => (
                    <button
                      type="button"
                      role="radio"
                      className="ds-swatch"
                      aria-checked={g === p.id}
                      aria-disabled={saving.has("branding") || undefined}
                      aria-label={p.label}
                      title={p.label}
                      onClick={() => saveWithToast(t_1.setPreset(p), "配色", "配色已更新为全站默认")}
                      key={p.id}
                    >
                      {swatchColors(p, state.dark).map((N, I) => (
                        <span style={swatchStyle(N)} key={I} />
                      ))}
                    </button>
                  ))}
                </div>
              </div>
              {themeConfig.publicCustomCssAvailable && (themeConfig.publicCustomCssEnabled || c) && (
                <div className="ds-menu-row">
                  <span className="admin-theme-row-label">
                    <I_2 name="custom-css" size="sm" />
                    <span>自定义样式</span>
                  </span>
                  <button
                    id="appbar-custom-css-toggle"
                    type="button"
                    role="switch"
                    className="ds-switch"
                    aria-checked={l}
                    aria-busy={y || undefined}
                    aria-label="自定义样式"
                    onClick={m}
                  />
                </div>
              )}
              {T && (
                <div className="ds-menu-row">
                  <span className="admin-theme-row-label">
                    <I_2 name="wallpaper" size="sm" />
                    <span>壁纸</span>
                  </span>
                  <button
                    id="appbar-wallpaper-toggle"
                    type="button"
                    role="switch"
                    className="ds-switch"
                    aria-checked={state.wallpaper !== null}
                    aria-busy={saving.has("wallpaper") || undefined}
                    aria-label="壁纸"
                    onClick={() => saveWithToast(t_1.setWallpaper(state.wallpaper === null), "壁纸设置")}
                  />
                </div>
              )}
              <div className="ds-menu-row">
                <span className="admin-theme-row-label">
                  <I_2 name="glass-effect" size="sm" />
                  <span>毛玻璃</span>
                </span>
                <button
                  id="glassmorphism-toggle"
                  type="button"
                  role="switch"
                  className="ds-switch"
                  aria-checked={state.glass}
                  aria-busy={saving.has("glass") || undefined}
                  aria-label="毛玻璃"
                  onClick={() => saveWithToast(t_1.setGlass(!state.glass), "玻璃效果")}
                />
              </div>
              <p className="m-0 px-3 py-2 text-xs text-theme-secondary">壁纸和玻璃改动对所有访客生效</p>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
function Topbar({
  siteName,
  pageTitle,
  menuContext,
  themeConfig,
  narrow,
  collapsed,
  onToggleDesktopSidebar,
  onOpenMobileSidebar,
  onOpenCommandPalette,
}) {
  const zone = zoneNote();
  return (
    <header className="admin-topbar">
      <div className="admin-topbar-left">
        {narrow ? (
          <button
            id="mobile-toggle-sidebar"
            type="button"
            className="ds-button"
            data-variant="ghost"
            data-shape="square"
            aria-label="打开导航菜单"
            onClick={onOpenMobileSidebar}
          >
            <I_2 name="menu" size="base" />
          </button>
        ) : (
          <button
            id="desktop-toggle-sidebar"
            type="button"
            className="ds-button"
            data-variant="ghost"
            data-shape="square"
            aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
            data-tooltip={collapsed ? "展开侧栏" : "收起侧栏"}
            onClick={onToggleDesktopSidebar}
          >
            <I_2 name={collapsed ? "sidebar-expand" : "sidebar-collapse"} size="base" />
          </button>
        )}
        {narrow && (
          <a href="/" className="admin-topbar-brand" data-reload="" aria-label={siteName}>
            <span className="admin-brand-mark ds-brand-logo" aria-hidden="true" />
          </a>
        )}
        <div className="admin-topbar-context" data-admin-appbar-context="">
          {menuContext && (menuContext.activeChild || (pageTitle && pageTitle !== menuContext.text)) ? (
            <>
              <I_2 name={menuContext.icon || "dashboard"} size="sm" tone="muted" />
              <span className="admin-topbar-parent">{menuContext.text}</span>
              <I_2 name="breadcrumb-separator" size="xs" tone="muted" />
              <span className="admin-topbar-current">
                {menuContext.activeChild ? menuContext.activeChild.text : pageTitle}
              </span>
            </>
          ) : (
            <span className="admin-topbar-current">{pageTitle}</span>
          )}
          {zone ? <Badge className="admin-topbar-zone" tooltip={zone}>北京时间</Badge> : null}
        </div>
      </div>
      <div className="admin-topbar-right">
        <button
          type="button"
          className="ds-button admin-topbar-cmd"
          data-size="sm"
          aria-label="打开快速命令面板"
          onClick={onOpenCommandPalette}
        >
          <I_2 name="search" size="sm" />
          <span className="admin-topbar-cmd-text">跳转</span>
          <kbd className="admin-kbd">⌘K</kbd>
        </button>
        <ThemePanel themeConfig={themeConfig} />
        <a
          href="/"
          className="ds-button"
          data-variant="ghost"
          data-size="sm"
          data-reload=""
          data-admin-shell-return="true"
          onClick={markStatsConnectionActive}
        >
          <I_2 name="home" size="sm" />
          <span className="admin-topbar-action-label">返回前台</span>
        </a>
        <a
          href="/logout"
          className="ds-button"
          data-variant="ghost"
          data-size="sm"
          data-reload=""
          onClick={() => logout("admin-topbar")}
        >
          <I_2 name="logout" size="sm" />
          <span className="admin-topbar-action-label">退出</span>
        </a>
      </div>
    </header>
  );
}
const SETTINGS_KEYWORDS = {
  general: {
    icon: "settings",
    keywords: "常规设置 设置中心 设置总览 站点 版本 采集 刷新",
  },
  appearance: {
    icon: "appearance",
    keywords: "外观与前台 个性化 品牌 配色 壁纸 毛玻璃 大屏 导航 页脚",
  },
  security: {
    icon: "shield-lock",
    keywords: "安全与访问 安全访问 2FA 登录 密码 访客 通行密钥 会话 MCP",
  },
  data: {
    icon: "database",
    keywords: "数据与存储 数据库 备份 恢复 WebDAV PostgreSQL 保留 清理",
  },
};
function buildCommandItems(menu, t) {
  const n = [];
  const set = new Set();
  const set_1 = new Set();
  let d = false;
  const l = (s) => {
    if (set.has(s.id)) {
      return;
    }
    const c = s.href ? `${s.label}::${s.href}` : "";
    if (!(c && set_1.has(c))) {
      set.add(s.id);
      if (c) {
        set_1.add(c);
      }
      n.push(s);
    }
  };
  for (const s of menu) {
    for (const c of s.items) {
      if (c.id === "settings-center") {
        d = true;
      }
      const icon = c.icon || "dashboard";
      const y = c.id === "settings-center" ? ` ${SETTINGS_KEYWORDS.general.keywords}` : "";
      l({
        id: `nav:${c.id}`,
        group: s.section,
        label: c.text,
        hint: c.path,
        icon,
        keywords: `${s.section} ${c.text} ${c.path} ${c.id}${y}`.toLowerCase(),
        href: c.path,
        run: () => {
          t.onClose();
          navigate(c.path);
        },
      });
      const k = new Set();
      for (const v of c.children ?? []) {
        k.add(v.path);
        l({
          id: `nav:${c.id}:${v.id}`,
          group: c.text,
          label: `${c.text} › ${v.text}`,
          hint: v.path,
          icon,
          isChild: true,
          keywords: `${s.section} ${c.text} ${v.text} ${v.path} ${v.id}`.toLowerCase(),
          href: v.path,
          run: () => {
            t.onClose();
            navigate(v.path);
          },
        });
      }
      if (c.id === "settings-center") {
        for (const v of SETTINGS_DOMAINS) {
          if (v.id === "general" || k.has(v.href)) {
            continue;
          }
          const f = SETTINGS_KEYWORDS[v.id];
          l({
            id: `nav:${c.id}:${v.id}`,
            group: c.text,
            label: `${c.text} › ${v.label}`,
            hint: v.href,
            icon: f.icon,
            isChild: true,
            keywords: `${s.section} ${c.text} ${v.label} ${v.href} ${f.keywords}`.toLowerCase(),
            href: v.href,
            run: () => {
              t.onClose();
              navigate(v.href);
            },
          });
        }
      }
    }
  }
  for (const s of [
    {
      id: "action:add-server",
      group: "快捷操作",
      label: "添加服务器",
      hint: "/admin/servers/add",
      icon: "add",
      keywords: "添加 新建 新增 服务器 节点 接入 安装 add server node",
      href: "/admin/servers/add",
      run: () => {
        t.onClose();
        navigate("/admin/servers/add");
      },
    },
    {
      id: "action:new-monitor-target",
      group: "快捷操作",
      label: "新建监控目标",
      hint: "/admin/monitor?open=1#monitor-targets",
      icon: "target",
      keywords: "新建 添加 监控 目标 网络 tcping ping http monitor target",
      href: "/admin/monitor?open=1#monitor-targets",
      run: () => {
        t.onClose();
        navigate("/admin/monitor?open=1#monitor-targets");
      },
    },
    {
      id: "action:new-notification-rule",
      group: "快捷操作",
      label: "新建通知规则",
      hint: "/admin/notification?open=1#tasks",
      icon: "bell",
      keywords: "新建 添加 通知 告警 规则 alert notification rule",
      href: "/admin/notification?open=1#tasks",
      run: () => {
        t.onClose();
        navigate("/admin/notification?open=1#tasks");
      },
    },
    {
      id: "action:new-scheduled-task",
      group: "快捷操作",
      label: "新建定时任务",
      hint: "/admin/scheduled-tasks?open=1",
      icon: "calendar-plus",
      keywords: "新建 定时任务 cron backup script scheduled-tasks",
      href: "/admin/scheduled-tasks?open=1",
      run: () => {
        t.onClose();
        navigate("/admin/scheduled-tasks?open=1");
      },
    },
    {
      id: "action:theme-light",
      group: "快捷操作",
      label: "切换为日间模式",
      hint: "浅色主题",
      icon: "theme-light",
      keywords: "主题 浅色 日间 light theme",
      run: () => {
        t_1.setMode("light");
        t.onClose();
      },
    },
    {
      id: "action:theme-dark",
      group: "快捷操作",
      label: "切换为夜间模式",
      hint: "深色主题",
      icon: "theme-dark",
      keywords: "主题 深色 夜间 dark theme",
      run: () => {
        t_1.setMode("dark");
        t.onClose();
      },
    },
    {
      id: "action:theme-system",
      group: "快捷操作",
      label: "主题跟随系统",
      hint: "自动适配",
      icon: "theme-system",
      keywords: "主题 系统 自动 system theme",
      run: () => {
        t_1.setMode("system");
        t.onClose();
      },
    },
  ]) {
    l(s);
  }
  l({
    id: "action:return-home",
    group: "快捷操作",
    label: "返回前台首页",
    hint: "/",
    icon: "home",
    keywords: "前台 首页 home public",
    run: () => {
      t.onClose();
      markStatsConnectionActive();
      location.assign("/");
    },
  });
  l({
    id: "action:logout",
    group: "快捷操作",
    label: "退出管理后台",
    hint: "/logout",
    icon: "logout",
    keywords: "退出 登出 logout signout",
    run: () => {
      t.onClose();
      logout("command-palette");
      location.assign("/logout");
    },
  });
  if (d) {
    for (const s of SETTINGS_INDEX) {
      const c = SETTINGS_DOMAIN_LABELS[s.domain];
      const b = SETTINGS_KEYWORDS[s.domain];
      l({
        id: `setting:${s.id}`,
        group: `设置 · ${c}`,
        label: s.title,
        hint: s.href,
        icon: b.icon,
        isChild: true,
        keywords:
          `系统设置 设置 ${c} ${s.title} ${s.description} ${s.keywords} ${s.href} ${s.id}`.toLowerCase(),
        href: s.href,
        run: () => {
          t.onClose();
          navigate(s.href);
        },
      });
    }
  }
  return n;
}
function commandScore(a, t, n) {
  const o = a.label.toLowerCase();
  if (o === t) {
    return 0;
  }
  if (o.startsWith(t)) {
    return 1;
  }
  if (n.every((i) => o.includes(i))) {
    return 2;
  }
  if (n.some((i) => o.includes(i))) {
    return 3;
  }
  return 4;
}
function filterCommands(a, t) {
  const n = t.trim().toLowerCase();
  const o = n.split(/\s+/).filter(Boolean);
  if (o.length) {
    return a
      .filter((i) => {
        const d = `${i.label} ${i.keywords}`.toLowerCase();
        return o.every((l) => d.includes(l));
      })
      .sort((i, d) => commandScore(i, n, o) - commandScore(d, n, o));
  }
  return a;
}
function showCommandResults(open, t, n) {
  return open && (n || t.trim().length > 0);
}
function CommandPalette({ open, menu, onClose }) {
  const [d, l] = useState("");
  const [s, c] = useState(0);
  const [b, y] = useState(false);
  const ref = useRef(null);
  const v = useMemo(
    () =>
      buildCommandItems(menu, {
        onClose,
      }),
    [menu, onClose],
  );
  const f = useMemo(() => filterCommands(v, d), [v, d]);
  useEffect(() => {
    if (open) {
      l("");
      c(0);
      y(false);
    }
  }, [open]);
  useEffect(() => {
    c(0);
  }, [d]);
  useEffect(() => {
    if (!showCommandResults(open, d, b)) {
      return;
    }
    const u = f[s];
    if (u?.href && isSpaHref(u.href)) {
      prefetchHref(u.href);
    }
  }, [open, d, b, f, s]);
  if (!open) {
    return null;
  }
  const A = (u) => {
    if (u.key === "ArrowDown") {
      u.preventDefault();
      y(true);
      if (f.length > 0) {
        c((g) => (g + 1) % f.length);
      }
    } else if (u.key === "ArrowUp") {
      u.preventDefault();
      y(true);
      if (f.length > 0) {
        c((g) => (g - 1 + f.length) % f.length);
      }
    } else if (u.key === "Enter") {
      u.preventDefault();
      f[s]?.run();
    }
  };
  return (
    <D
      title="快速跳转与命令"
      className="admin-cmd-dialog"
      onClose={onClose}
      header={(u) => (
        <div className="admin-cmd-head">
          <h2 id={u} className="sr-only">
            快速跳转与命令
          </h2>
          <I_2 name="search" size="base" tone="muted" />
          <input
            type="text"
            className="admin-cmd-input"
            data-dialog-autofocus=""
            placeholder="搜索页面、设置项或快捷操作…"
            value={d}
            onInput={(g) => l(g.target.value)}
            onKeyDown={A}
            aria-label="搜索后台页面或快捷操作"
          />
          <kbd className="admin-kbd">Esc</kbd>
        </div>
      )}
    >
      <div ref={ref} className="admin-cmd-list" role="listbox" aria-label="命令结果">
        {f.length === 0 ? (
          <div className="admin-cmd-empty">未找到匹配的页面或操作</div>
        ) : (
          f.map((u, g) => {
            const L = g === s;
            return (
              <button
                type="button"
                role="option"
                aria-selected={L}
                className="admin-cmd-item"
                data-selected={L ? "true" : undefined}
                onMouseEnter={() => {
                  y(true);
                  c(g);
                }}
                onClick={u.run}
                key={u.id}
              >
                <span className="admin-cmd-item-lead">
                  {u.isChild ? (
                    <span className="admin-cmd-child-dot" aria-hidden="true" />
                  ) : (
                    <I_2 name={u.icon} size="base" tone={L ? "accent" : "muted"} />
                  )}
                </span>
                <span className="admin-cmd-item-label">{u.label}</span>
                <span className="admin-cmd-item-group">{u.group}</span>
                <span className="admin-cmd-item-hint">{u.hint}</span>
              </button>
            );
          })
        )}
      </div>
    </D>
  );
}
const WIDE_PAGES = new Set(["servers", "settings", "monitor"]);
const SETTINGS_PAGES = new Set(["settings", "security-settings", "personalization", "plugins"]);
function applyLayoutClasses(a, t) {
  const document_documentElement = document.documentElement;
  document_documentElement.classList.toggle("app-narrow", a.narrow);
  document_documentElement.classList.toggle("app-compact", a.compact);
  document_documentElement.classList.toggle("app-small", a.small);
  document_documentElement.classList.toggle("app-tiny", a.tiny);
  document_documentElement.classList.toggle("admin-sidebar-precollapsed", !a.narrow && t);
  if (!a.narrow && t) {
    document_documentElement.dataset.adminSidebarCollapsed = "true";
  } else {
    delete document_documentElement.dataset.adminSidebarCollapsed;
  }
}
function AdminShell() {
  const a = useAdminBootstrap();
  const t = useAdminLocation();
  const [n, o] = useState(() => readSidebarCollapsed());
  const [i, d] = useState(() => currentLayoutWidth());
  const [mobileOpen, s] = useState(false);
  const [open, b] = useState(false);
  const [y, k] = useState(() => t.hash);
  const [v, f] = useState(null);
  const [A] = useState(() => normalizePath(t.pathname));
  const u = useRef(t.route.page);
  const g = shouldAutoCollapse(n, i);
  useLayoutEffect(() => {
    delete document.documentElement.dataset.adminSkel;
  }, []);
  useLayoutEffect(() => {
    applyLayoutClasses(i, g);
  }, [i, g]);
  useEffect(() => {
    const I = () => d(currentLayoutWidth());
    const E = (B) => {
      if (B.key === "admin-sidebar-state" || B.key === "sidebarCollapsed") {
        o(readSidebarCollapsed());
      }
    };
    window.addEventListener("resize", I);
    window.addEventListener(I_1, I);
    window.addEventListener("storage", E);
    return () => {
      window.removeEventListener("resize", I);
      window.removeEventListener(I_1, I);
      window.removeEventListener("storage", E);
    };
  }, []);
  useEffect(() => {
    if (!i.narrow) {
      s(false);
    }
  }, [i.narrow]);
  useEffect(() => {
    s(false);
    k(t.hash);
    const I = normalizePath(t.pathname);
    f((E) => {
      if (E && E.pathname === I) {
        return E;
      }
      return null;
    });
  }, [t.pathname, t.search, t.hash]);
  useEffect(() => {
    const u_current = u.current;
    const page = t.route.page;
    u.current = page;
    if (u_current !== page && (SETTINGS_PAGES.has(u_current) || u_current === "notification")) {
      // 预取的内容会留 15 秒：不清掉的话，存完马上离开又回来，拿到的是存之前的，再改一项就把刚存的冲掉了
      invalidatePageData(`/admin/${u_current}`);
    }
    if (u_current !== page && SETTINGS_PAGES.has(u_current)) {
      if (u_current === "settings") {
        invalidatePageData("/admin/servers/add");
        invalidateResources("servers:add-context");
      }
      refreshBootstrap();
    }
  }, [t.route.page]);
  useEffect(() => {
    const I = (Y) => {
      const Y_detail = Y.detail;
      const F = Y_detail?.hash || Y_detail?.tab;
      if (typeof F === "string" && F) {
        k(F.startsWith("#") ? F : `#${F}`);
      }
    };
    const E = (Y) => {
      const Y_detail = Y.detail;
      const pathname = Y_detail?.pathname ? normalizePath(Y_detail.pathname) : "";
      if (!pathname) {
        return;
      }
      const title = typeof Y_detail?.title === "string" ? Y_detail.title.trim() : "";
      f(
        title
          ? {
              pathname,
              title,
            }
          : null,
      );
    };
    const B = () => {
      invalidatePageData();
      refreshBootstrap();
    };
    window.addEventListener("tab:changed", I);
    window.addEventListener(PAGE_TITLE_EVENT, E);
    window.addEventListener("nodelux:data-changed", B);
    return () => {
      window.removeEventListener("tab:changed", I);
      window.removeEventListener(PAGE_TITLE_EVENT, E);
      window.removeEventListener("nodelux:data-changed", B);
    };
  }, []);
  const L = useMemo(() => {
    if (t.route.page !== "security-settings" || t.route.subview !== "change-password") {
      return false;
    }
    const I = readInitialPageData();
    return !!(I?.forceChange || I?.skipCurrentPassword);
  }, [t.route]);
  useEffect(() => {
    if (L) {
      return;
    }
    const I = (E) => {
      if ((E.metaKey || E.ctrlKey) && !E.altKey && E.key.toLowerCase() === "k") {
        E.preventDefault();
        b((B) => !B);
      }
    };
    window.addEventListener("keydown", I);
    return () => window.removeEventListener("keydown", I);
  }, [L]);
  const T = useMemo(
    () => activeMenuState(a.admin.menu, t.pathname, y, a.admin.bottomItems),
    [a.admin.menu, a.admin.bottomItems, t.pathname, y],
  );
  const M = PAGES[t.route.page];
  const M_component = M.component;
  const w = normalizePath(t.pathname);
  const r = (v && v.pathname === w ? v.title : null) || pageTitleFor(t.route, T, M.title);
  const resetKey = WIDE_PAGES.has(t.route.page) ? t.pathname : `${t.pathname}@${t.navId ?? 0}`;
  useLayoutEffect(() => {
    document.title = `${r} - ${a.site.name}`;
    try {
      window.dispatchEvent(
        new CustomEvent("nodelux:page-context-changed", {
          detail: {
            pathname: t.pathname,
            title: r,
          },
        }),
      );
    } catch {}
  }, [r, a.site.name, t.pathname]);
  const onToggleDesktopSidebar = useCallback(() => {
    o((I) => {
      const E = !shouldAutoCollapse(I, i);
      saveSidebarCollapsed(E);
      return {
        collapsed: E,
        collapsePreferenceSet: true,
      };
    });
  }, [i]);
  if (L) {
    return (
      <div className="admin-shell" data-admin-shell="true" data-forced-change-password="true">
        <div className="admin-main-column">
          <main className="admin-workspace flex items-center justify-center">
            <CA_1 name="修改默认密码" resetKey={t.pathname}>
              <Suspense fallback={<PageSkeleton page={t.route.page} />}>
                <M_component route={t.route} key={t.pathname} />
              </Suspense>
            </CA_1>
          </main>
        </div>
        <N />
        <T_3 />
      </div>
    );
  }
  return (
    <div className="admin-shell" data-admin-shell="true">
      <MobileNavDrawer
        siteName={a.site.name}
        siteUrl={a.site.url}
        menu={a.admin.menu}
        bottomItems={a.admin.bottomItems}
        activeItemId={activeMenuId(T.item, t.pathname, A, a.admin.currentMenuId)}
        activeChildId={T.child?.id ?? null}
        collapsed={g}
        narrow={i.narrow}
        mobileOpen={mobileOpen}
        onCloseMobile={() => s(false)}
        onOpenCommandPalette={() => b(true)}
      />
      <div className="admin-main-column">
        <Topbar
          siteName={a.site.name}
          pageTitle={r}
          menuContext={T.context}
          themeConfig={a.theme}
          narrow={i.narrow}
          collapsed={g}
          onToggleDesktopSidebar={onToggleDesktopSidebar}
          onOpenMobileSidebar={() => s(true)}
          onOpenCommandPalette={() => b(true)}
        />
        <main className="admin-workspace">
          <DemoBanner demoMode={a.viewer.demoMode} />
          <UpdateBanner version={a.site.version} demoMode={a.viewer.demoMode} />
          <OnboardingGuide pathname={t.pathname} search={t.search} demoMode={a.viewer.demoMode} />
          <CA_1 name="后台页面" resetKey={resetKey}>
            <Suspense fallback={<PageSkeleton page={t.route.page} />}>
              <M_component route={t.route} key={resetKey} />
            </Suspense>
          </CA_1>
        </main>
      </div>
      <CommandPalette open={open} menu={a.admin.menu} onClose={() => b(false)} />
      <N />
      <T_3 />
    </div>
  );
}
function AdminApp() {
  const { admin } = useAdminBootstrap();
  return (
    <AdminRouter pages={admin.pages}>
      <AdminShell />
    </AdminRouter>
  );
}
const activityHeartbeatIcon = '<path d="M3 12h4.5l1.5 -6l4 12l2 -9l1.5 3h4.5" />';
const addHomeScreenIcon =
  '<path d="M9 12h6" /> <path d="M12 9v6" /> <path d="M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14z" />';
const alignLeftIcon = '<path d="M4 6l16 0" /> <path d="M4 12l10 0" /> <path d="M4 18l14 0" />';
const appWindowIcon =
  '<path d="M3 5m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" /> <path d="M6 8h.01" /> <path d="M9 8h.01" />';
const approveAllIcon = '<path d="M7 12l5 5l10 -10" /> <path d="M2 12l5 5m5 -5l5 -5" />';
const appsIcon =
  '<path d="M4 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M4 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M14 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M14 7l6 0" /> <path d="M17 4l0 6" />';
const archiveIcon =
  '<path d="M3 4m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v0a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" /> <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-10" /> <path d="M10 12l4 0" />';
const arrowBarToDownIcon =
  '<path d="M4 20l16 0" /> <path d="M12 14l0 -10" /> <path d="M12 14l4 -4" /> <path d="M12 14l-4 -4" />';
const arrowUpCircleIcon =
  '<path d="M12 17v-14" /> <path d="M15 6l-3 -3l-3 3" /> <path d="M12 17a2 2 0 1 0 0 4a2 2 0 0 0 0 -4" />';
const arrowsHorizontalIcon = '<path d="M7 8l-4 4l4 4" /> <path d="M17 8l4 4l-4 4" /> <path d="M3 12l18 0" />';
const arrowsLeftRightIcon =
  '<path d="M21 17l-18 0" /> <path d="M6 10l-3 -3l3 -3" /> <path d="M3 7l18 0" /> <path d="M18 20l3 -3l-3 -3" />';
const arrowsTransferUpDownIcon =
  '<path d="M7 21v-6" /> <path d="M20 6l-3 -3l-3 3" /> <path d="M10 18l-3 3l-3 -3" /> <path d="M7 3v2" /> <path d="M7 9v2" /> <path d="M17 3v6" /> <path d="M17 21v-2" /> <path d="M17 15v-2" />';
const aspectRatioIcon =
  '<path d="M3 5m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" /> <path d="M7 12v-3h3" /> <path d="M17 12v3h-3" />';
const backupIcon =
  '<path d="M4 6c0 1.657 3.582 3 8 3s8 -1.343 8 -3s-3.582 -3 -8 -3s-8 1.343 -8 3" /> <path d="M4 6v6c0 1.657 3.582 3 8 3c1.118 0 2.183 -.086 3.15 -.241" /> <path d="M20 12v-6" /> <path d="M4 12v6c0 1.657 3.582 3 8 3c.157 0 .312 -.002 .466 -.005" /> <path d="M16 19h6" /> <path d="M19 16l3 3l-3 3" />';
const badgeIcon = '<path d="M17 17v-13l-5 3l-5 -3v13l5 3z" />';
const bellIcon =
  '<path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6" /> <path d="M9 17v1a3 3 0 0 0 6 0v-1" />';
const bellOffIcon =
  '<path d="M9.346 5.353c.21 -.129 .428 -.246 .654 -.353a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3m-1 3h-13a4 4 0 0 0 2 -3v-3a6.996 6.996 0 0 1 1.273 -3.707" /> <path d="M9 17v1a3 3 0 0 0 6 0v-1" /> <path d="M3 3l18 18" />';
const blurIcon =
  '<path d="M12 21a9.01 9.01 0 0 0 2.32 -.302a9 9 0 0 0 1.74 -16.733a9 9 0 1 0 -4.06 17.035z" /> <path d="M12 3v17" /> <path d="M12 12h9" /> <path d="M12 9h8" /> <path d="M12 6h6" /> <path d="M12 18h6" /> <path d="M12 15h8" />';
const bracketsContainIcon =
  '<path d="M7 4h-4v16h4" /> <path d="M17 4h4v16h-4" /> <path d="M8 16h.01" /> <path d="M12 16h.01" /> <path d="M16 16h.01" />';
const brainIcon =
  '<path d="M15.5 13a3.5 3.5 0 0 0 -3.5 3.5v1a3.5 3.5 0 0 0 7 0v-1.8" /> <path d="M8.5 13a3.5 3.5 0 0 1 3.5 3.5v1a3.5 3.5 0 0 1 -7 0v-1.8" /> <path d="M17.5 16a3.5 3.5 0 0 0 0 -7h-.5" /> <path d="M19 9.3v-2.8a3.5 3.5 0 0 0 -7 0" /> <path d="M6.5 16a3.5 3.5 0 0 1 0 -7h.5" /> <path d="M5 9.3v-2.8a3.5 3.5 0 0 1 7 0v10" />';
const brandCloudflareIcon =
  '<path d="M13.031 7.007c2.469 -.007 3.295 1.293 3.969 2.993c4 0 4.994 3.825 5 6h-20c-.001 -1.64 1.36 -2.954 3 -3c0 -1.5 1 -3 3 -3c.66 -1.942 2.562 -2.986 5.031 -2.993z" /> <path d="M12 13h6" /> <path d="M17 10l-2.5 6" />';
const brandGoogleIcon =
  '<path d="M20.945 11a9 9 0 1 1 -3.284 -5.997l-2.655 2.392a5.5 5.5 0 1 0 2.119 6.605h-4.125v-3h7.945z" />';
const brandTelegramIcon = '<path d="M15 10l-4 4l6 6l4 -16l-18 7l4 2l2 6l3 -4" />';
const brandUbuntuIcon =
  '<path d="M12 5m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M17.723 7.41a7.992 7.992 0 0 0 -3.74 -2.162m-3.971 0a7.993 7.993 0 0 0 -3.789 2.216m-1.881 3.215a8 8 0 0 0 -.342 2.32c0 .738 .1 1.453 .287 2.132m1.96 3.428a7.993 7.993 0 0 0 3.759 2.19m4 0a7.993 7.993 0 0 0 3.747 -2.186m1.962 -3.43a8.008 8.008 0 0 0 .287 -2.131c0 -.764 -.107 -1.503 -.307 -2.203" /> <path d="M5 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />';
const brandWindowsIcon =
  '<path d="M17.8 20l-12 -1.5c-1 -.1 -1.8 -.9 -1.8 -1.9v-9.2c0 -1 .8 -1.8 1.8 -1.9l12 -1.5c1.2 -.1 2.2 .8 2.2 1.9v12.1c0 1.2 -1.1 2.1 -2.2 1.9z" /> <path d="M12 5l0 14" /> <path d="M4 12l16 0" />';
const brightnessHalfIcon =
  '<path d="M12 9a3 3 0 0 0 0 6v-6z" /> <path d="M6 6h3.5l2.5 -2.5l2.5 2.5h3.5v3.5l2.5 2.5l-2.5 2.5v3.5h-3.5l-2.5 2.5l-2.5 -2.5h-3.5v-3.5l-2.5 -2.5l2.5 -2.5z" />';
const bugIcon =
  '<path d="M9 9v-1a3 3 0 0 1 6 0v1" /> <path d="M8 9h8a6 6 0 0 1 1 3v3a5 5 0 0 1 -10 0v-3a6 6 0 0 1 1 -3" /> <path d="M3 13l4 0" /> <path d="M17 13l4 0" /> <path d="M12 20l0 -6" /> <path d="M4 19l3.35 -2" /> <path d="M20 19l-3.35 -2" /> <path d="M4 7l3.75 2.4" /> <path d="M20 7l-3.75 2.4" />';
const calendarCogIcon =
  '<path d="M12 21h-6a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v5" /> <path d="M16 3v4" /> <path d="M8 3v4" /> <path d="M4 11h16" /> <path d="M19.001 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19.001 15.5v1.5" /> <path d="M19.001 21v1.5" /> <path d="M22.032 17.25l-1.299 .75" /> <path d="M17.27 20l-1.3 .75" /> <path d="M15.97 17.25l1.3 .75" /> <path d="M20.733 20l1.3 .75" />';
const calendarEventIcon =
  '<path d="M4 5m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M16 3l0 4" /> <path d="M8 3l0 4" /> <path d="M4 11l16 0" /> <path d="M8 15h2v2h-2z" />';
const calendarPlusIcon =
  '<path d="M12.5 21h-6.5a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v5" /> <path d="M16 3v4" /> <path d="M8 3v4" /> <path d="M4 11h16" /> <path d="M16 19h6" /> <path d="M19 16v6" />';
const calendarRepeatIcon =
  '<path d="M12.5 21h-6.5a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v3" /> <path d="M16 3v4" /> <path d="M8 3v4" /> <path d="M4 11h12" /> <path d="M20 14l2 2h-3" /> <path d="M20 18l2 -2" /> <path d="M19 16a3 3 0 1 0 2 5.236" />';
const calendarTimeIcon =
  '<path d="M11.795 21h-6.795a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v4" /> <path d="M18 18m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" /> <path d="M15 3v4" /> <path d="M7 3v4" /> <path d="M3 11h16" /> <path d="M18 16.496v1.504l1 1" />';
const calendarWeekIcon =
  '<path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12z" /> <path d="M16 3v4" /> <path d="M8 3v4" /> <path d="M4 11h16" /> <path d="M7 14h.013" /> <path d="M10.01 14h.005" /> <path d="M13.01 14h.005" /> <path d="M16.015 14h.005" /> <path d="M13.015 17h.005" /> <path d="M7.01 17h.005" /> <path d="M10.01 17h.005" />';
const categoryIcon =
  '<path d="M4 4h6v6h-6z" /> <path d="M14 4h6v6h-6z" /> <path d="M4 14h6v6h-6z" /> <path d="M17 17m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />';
const chartArrowsIcon =
  '<path d="M3 18l14 0" /> <path d="M9 9l3 3l-3 3" /> <path d="M14 15l3 3l-3 3" /> <path d="M3 3l0 18" /> <path d="M3 12l9 0" /> <path d="M18 3l3 3l-3 3" /> <path d="M3 6l18 0" />';
const chartDotsIcon =
  '<path d="M3 3v18h18" /> <path d="M9 9m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M14 15m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M10.16 10.62l2.34 2.88" /> <path d="M15.088 13.328l2.837 -4.586" />';
const chartDots3Icon =
  '<path d="M5 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M16 15m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M18 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /> <path d="M6 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /> <path d="M9 17l5 -1.5" /> <path d="M6.5 8.5l7.81 5.37" /> <path d="M7 7l8 -1" />';
const checklistIcon =
  '<path d="M9.615 20h-2.615a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8" /> <path d="M14 19l2 2l4 -4" /> <path d="M9 8h4" /> <path d="M9 12h2" />';
const clearFilterIcon =
  '<path d="M8 4h12v2.172a2 2 0 0 1 -.586 1.414l-3.914 3.914m-.5 3.5v4l-6 2v-8.5l-4.48 -4.928a2 2 0 0 1 -.52 -1.345v-2.227" /> <path d="M3 3l18 18" />';
const clipboardTextIcon =
  '<path d="M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2" /> <path d="M9 3m0 2a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v0a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z" /> <path d="M9 12h6" /> <path d="M9 16h6" />';
const clockExclamationIcon =
  '<path d="M20.986 12.502a9 9 0 1 0 -5.973 7.98" /> <path d="M12 7v5l3 3" /> <path d="M19 16v3" /> <path d="M19 22v.01" />';
const clockHour4Icon =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M12 12l3 2" /> <path d="M12 7v5" />';
const clockOffIcon =
  '<path d="M5.633 5.64a9 9 0 1 0 12.735 12.72m1.674 -2.32a9 9 0 0 0 -12.082 -12.082" /> <path d="M12 7v1" /> <path d="M3 3l18 18" />';
const cloudIcon =
  '<path d="M6.657 18c-2.572 0 -4.657 -2.007 -4.657 -4.483c0 -2.475 2.085 -4.482 4.657 -4.482c.393 -1.762 1.794 -3.2 3.675 -3.773c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 1.927 -1.551 3.487 -3.465 3.487h-11.878" />';
const cloudCheckIcon =
  '<path d="M11 18.004h-4.343c-2.572 -.004 -4.657 -2.011 -4.657 -4.487c0 -2.475 2.085 -4.482 4.657 -4.482c.393 -1.762 1.794 -3.2 3.675 -3.773c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.388 0 2.585 .82 3.138 2.007" /> <path d="M15 19l2 2l4 -4" />';
const cloudOffIcon =
  '<path d="M9.58 5.548c.24 -.11 .492 -.207 .752 -.286c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 .957 -.383 1.824 -1.003 2.454m-2.997 1.033h-11.343c-2.572 -.004 -4.657 -2.011 -4.657 -4.487c0 -2.475 2.085 -4.482 4.657 -4.482c.13 -.582 .37 -1.128 .7 -1.62" /> <path d="M3 3l18 18" />';
const colorSwatchIcon =
  '<path d="M19 3h-4a2 2 0 0 0 -2 2v12a4 4 0 0 0 8 0v-12a2 2 0 0 0 -2 -2" /> <path d="M13 7.35l-2 -2a2 2 0 0 0 -2.828 0l-2.828 2.828a2 2 0 0 0 0 2.828l9 9" /> <path d="M7.3 13h-2.3a2 2 0 0 0 -2 2v4a2 2 0 0 0 2 2h12" /> <path d="M17 17l0 .01" />';
const columns3Icon =
  '<path d="M3 3m0 1a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1zm6 -1v18m6 -18v18" />';
const currencyYuanIcon = '<path d="M12 19v-7l-5 -7" /> <path d="M17 5l-5 7" /> <path d="M8 13h8" />';
const databaseCogIcon =
  '<path d="M4 6c0 1.657 3.582 3 8 3s8 -1.343 8 -3s-3.582 -3 -8 -3s-8 1.343 -8 3" /> <path d="M4 6v6c0 1.657 3.582 3 8 3c.21 0 .42 -.003 .626 -.01" /> <path d="M20 11.5v-5.5" /> <path d="M4 12v6c0 1.657 3.582 3 8 3" /> <path d="M19.001 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19.001 15.5v1.5" /> <path d="M19.001 21v1.5" /> <path d="M22.032 17.25l-1.299 .75" /> <path d="M17.27 20l-1.3 .75" /> <path d="M15.97 17.25l1.3 .75" /> <path d="M20.733 20l1.3 .75" />';
const databaseMinusIcon =
  '<path d="M4 6c0 1.657 3.582 3 8 3s8 -1.343 8 -3s-3.582 -3 -8 -3s-8 1.343 -8 3" /> <path d="M4 6v6c0 1.657 3.582 3 8 3s8 -1.343 8 -3v-6" /> <path d="M4 12v6c0 1.657 3.582 3 8 3c.164 0 .328 -.002 .49 -.006" /> <path d="M20 15v-3" /> <path d="M16 19h6" />';
const deployIcon =
  '<path d="M4 13a8 8 0 0 1 7 7a6 6 0 0 0 3 -5a9 9 0 0 0 6 -8a3 3 0 0 0 -3 -3a9 9 0 0 0 -8 6a6 6 0 0 0 -5 3" /> <path d="M7 14a6 6 0 0 0 -3 6a6 6 0 0 0 6 -3" /> <path d="M15 9m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const deviceLaptopIcon =
  '<path d="M3 19l18 0" /> <path d="M5 6m0 1a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1z" />';
const deviceMobileIcon =
  '<path d="M6 5a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2v-14z" /> <path d="M11 4h2" /> <path d="M12 17v.01" />';
const deviceMobileMessageIcon =
  '<path d="M11 3h10v8h-3l-4 2v-2h-3z" /> <path d="M15 16v4a1 1 0 0 1 -1 1h-8a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1h2" /> <path d="M10 18v.01" />';
const devicesIcon =
  '<path d="M13 9a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1v-10z" /> <path d="M18 8v-3a1 1 0 0 0 -1 -1h-13a1 1 0 0 0 -1 1v12a1 1 0 0 0 1 1h9" /> <path d="M16 9h2" />';
const disableIcon =
  '<path d="M5 5m0 2a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2z" />';
const discIcon =
  '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /> <path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M7 12a5 5 0 0 1 5 -5" /> <path d="M12 17a5 5 0 0 0 5 -5" />';
const disconnectIcon =
  '<path d="M20 16l-4 4" /> <path d="M7 12l5 5l-1.5 1.5a3.536 3.536 0 1 1 -5 -5l1.5 -1.5z" /> <path d="M17 12l-5 -5l1.5 -1.5a3.536 3.536 0 1 1 5 5l-1.5 1.5z" /> <path d="M3 21l2.5 -2.5" /> <path d="M18.5 5.5l2.5 -2.5" /> <path d="M10 11l-2 2" /> <path d="M13 14l-2 2" /> <path d="M16 16l4 4" />';
const dragIcon =
  '<path d="M9 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M9 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M9 19m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M15 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M15 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M15 19m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const dragHorizontalIcon =
  '<path d="M5 9m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M5 15m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 9m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 15m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M19 9m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M19 15m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const emptyDataIcon =
  '<path d="M12.983 8.978c3.955 -.182 7.017 -1.446 7.017 -2.978c0 -1.657 -3.582 -3 -8 -3c-1.661 0 -3.204 .19 -4.483 .515m-2.783 1.228c-.471 .382 -.734 .808 -.734 1.257c0 1.22 1.944 2.271 4.734 2.74" /> <path d="M4 6v6c0 1.657 3.582 3 8 3c.986 0 1.93 -.067 2.802 -.19m3.187 -.82c1.251 -.53 2.011 -1.228 2.011 -1.99v-6" /> <path d="M4 12v6c0 1.657 3.582 3 8 3c3.217 0 5.991 -.712 7.261 -1.74m.739 -3.26v-4" /> <path d="M3 3l18 18" />';
const emptySearchIcon =
  '<path d="M5.039 5.062a7 7 0 0 0 9.91 9.89m1.584 -2.434a7 7 0 0 0 -9.038 -9.057" /> <path d="M3 3l18 18" />';
const emptyServerIcon =
  '<path d="M12 12h-6a3 3 0 0 1 -3 -3v-2c0 -1.083 .574 -2.033 1.435 -2.56m3.565 -.44h10a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-2" /> <path d="M16 12h2a3 3 0 0 1 3 3v2m-1.448 2.568a2.986 2.986 0 0 1 -1.552 .432h-12a3 3 0 0 1 -3 -3v-2a3 3 0 0 1 3 -3h6" /> <path d="M7 8v.01" /> <path d="M7 16v.01" /> <path d="M3 3l18 18" />';
const emptyTagsIcon =
  '<path d="M16.296 12.296l-5.71 -5.71" /> <path d="M6 6h-1a2 2 0 0 0 -2 2v4.172a2 2 0 0 0 .586 1.414l5.71 5.71a2.41 2.41 0 0 0 3.408 0l3.278 -3.278" /> <path d="M18 19l.496 -.496" /> <path d="M20.384 16.367a4.822 4.822 0 0 0 -.792 -5.775l-4.592 -4.592" /> <path d="M7 10h-.01" /> <path d="M3 3l18 18" />';
const emptyTargetIcon =
  '<path d="M11.286 11.3a1 1 0 0 0 1.41 1.419" /> <path d="M8.44 8.49a5 5 0 0 0 7.098 7.044m1.377 -2.611a5 5 0 0 0 -5.846 -5.836" /> <path d="M5.649 5.623a9 9 0 1 0 12.698 12.758m1.683 -2.313a9 9 0 0 0 -12.076 -12.11" /> <path d="M3 3l18 18" />';
const eraserIcon =
  '<path d="M19 20h-10.5l-4.21 -4.3a1 1 0 0 1 0 -1.41l10 -10a1 1 0 0 1 1.41 0l5 5a1 1 0 0 1 0 1.41l-9.2 9.3" /> <path d="M18 13.3l-6.3 -6.3" />';
const exchangeIcon =
  '<path d="M5 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M19 8v5a5 5 0 0 1 -5 5h-3l3 -3m0 6l-3 -3" /> <path d="M5 16v-5a5 5 0 0 1 5 -5h3l-3 -3m0 6l3 -3" />';
const exportIcon =
  '<path d="M14 3v4a1 1 0 0 0 1 1h4" /> <path d="M11.5 21h-4.5a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v5m-5 6h7m-3 -3l3 3l-3 3" />';
const extensionIcon =
  '<path d="M4 7h3a1 1 0 0 0 1 -1v-1a2 2 0 0 1 4 0v1a1 1 0 0 0 1 1h3a1 1 0 0 1 1 1v3a1 1 0 0 0 1 1h1a2 2 0 0 1 0 4h-1a1 1 0 0 0 -1 1v3a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-1a2 2 0 0 0 -4 0v1a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h1a2 2 0 0 0 0 -4h-1a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1" />';
const filesIcon =
  '<path d="M15 3v4a1 1 0 0 0 1 1h4" /> <path d="M18 17h-7a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h4l5 5v7a2 2 0 0 1 -2 2z" /> <path d="M16 17v2a2 2 0 0 1 -2 2h-7a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h2" />';
const filterIcon =
  '<path d="M4 4h16v2.172a2 2 0 0 1 -.586 1.414l-4.414 4.414v7l-6 2v-8.5l-4.48 -4.928a2 2 0 0 1 -.52 -1.345v-2.227z" />';
const firstPageIcon = '<path d="M11 7l-5 5l5 5" /> <path d="M17 7l-5 5l5 5" />';
const folderOpenIcon =
  '<path d="M5 19l2.757 -7.351a1 1 0 0 1 .936 -.649h12.307a1 1 0 0 1 .986 1.164l-.996 5.211a2 2 0 0 1 -1.964 1.625h-14.026a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v2" />';
const foldersIcon =
  '<path d="M9 3h3l2 2h5a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2" /> <path d="M17 16v2a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2h2" />';
const gitBranchIcon =
  '<path d="M7 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M7 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M17 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M7 8l0 8" /> <path d="M9 18h6a2 2 0 0 0 2 -2v-5" /> <path d="M14 14l3 -3l3 3" />';
const heartIcon = '<path d="M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572" />';
const heartRateMonitorIcon =
  '<path d="M3 4m0 1a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1z" /> <path d="M7 20h10" /> <path d="M9 16v4" /> <path d="M15 16v4" /> <path d="M7 10h2l2 3l2 -6l1 3h3" />';
const hourglassIcon =
  '<path d="M6.5 7h11" /> <path d="M6.5 17h11" /> <path d="M6 20v-2a6 6 0 1 1 12 0v2a1 1 0 0 1 -1 1h-10a1 1 0 0 1 -1 -1z" /> <path d="M6 4v2a6 6 0 1 0 12 0v-2a1 1 0 0 0 -1 -1h-10a1 1 0 0 0 -1 1z" />';
const hourglassLowIcon =
  '<path d="M6.5 17h11" /> <path d="M6 20v-2a6 6 0 1 1 12 0v2a1 1 0 0 1 -1 1h-10a1 1 0 0 1 -1 -1z" /> <path d="M6 4v2a6 6 0 1 0 12 0v-2a1 1 0 0 0 -1 -1h-10a1 1 0 0 0 -1 1z" />';
const idIcon =
  '<path d="M3 4m0 3a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v10a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3z" /> <path d="M9 10m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M15 8l2 0" /> <path d="M15 12l2 0" /> <path d="M7 16l10 0" />';
const importIcon =
  '<path d="M14 3v4a1 1 0 0 0 1 1h4" /> <path d="M5 13v-8a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2h-5.5m-9.5 -2h7m-3 -3l3 3l-3 3" />';
const inboxIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M4 13h3l3 3h4l3 -3h3" />';
const keyIcon =
  '<path d="M16.555 3.843l3.602 3.602a2.877 2.877 0 0 1 0 4.069l-2.643 2.643a2.877 2.877 0 0 1 -4.069 0l-.301 -.301l-6.558 6.558a2 2 0 0 1 -1.239 .578l-.175 .008h-1.172a1 1 0 0 1 -.993 -.883l-.007 -.117v-1.172a2 2 0 0 1 .467 -1.284l.119 -.13l.414 -.414h2v-2h2v-2l2.144 -2.144l-.301 -.301a2.877 2.877 0 0 1 0 -4.069l2.643 -2.643a2.877 2.877 0 0 1 4.069 0z" /> <path d="M15 9h.01" />';
const keyOffIcon =
  '<path d="M10.17 6.159l2.316 -2.316a2.877 2.877 0 0 1 4.069 0l3.602 3.602a2.877 2.877 0 0 1 0 4.069l-2.33 2.33" /> <path d="M14.931 14.948a2.863 2.863 0 0 1 -1.486 -.79l-.301 -.302l-6.558 6.558a2 2 0 0 1 -1.239 .578l-.175 .008h-1.172a1 1 0 0 1 -.993 -.883l-.007 -.117v-1.172a2 2 0 0 1 .467 -1.284l.119 -.13l.414 -.414h2v-2h2v-2l2.144 -2.144l-.301 -.301a2.863 2.863 0 0 1 -.794 -1.504" /> <path d="M15 9h.01" /> <path d="M3 3l18 18" />';
const keyboardIcon =
  '<path d="M2 6m0 2a2 2 0 0 1 2 -2h16a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2z" /> <path d="M6 10l0 .01" /> <path d="M10 10l0 .01" /> <path d="M14 10l0 .01" /> <path d="M18 10l0 .01" /> <path d="M6 14l0 .01" /> <path d="M18 14l0 .01" /> <path d="M10 14l4 .01" />';
const lastPageIcon = '<path d="M7 7l5 5l-5 5" /> <path d="M13 7l5 5l-5 5" />';
const layoutBottombarIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M4 15l16 0" />';
const layoutDashboardIcon =
  '<path d="M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1" /> <path d="M5 16h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1" /> <path d="M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1" /> <path d="M15 4h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1" />';
const layoutSidebarRightIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M15 4l0 16" />';
const linkPlusIcon =
  '<path d="M9 15l6 -6" /> <path d="M11 6l.463 -.536a5 5 0 0 1 7.072 0a4.993 4.993 0 0 1 -.001 7.072" /> <path d="M12.603 18.534a5.07 5.07 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463" /> <path d="M16 19h6" /> <path d="M19 16v6" />';
const listCheckIcon =
  '<path d="M3.5 5.5l1.5 1.5l2.5 -2.5" /> <path d="M3.5 11.5l1.5 1.5l2.5 -2.5" /> <path d="M3.5 17.5l1.5 1.5l2.5 -2.5" /> <path d="M11 6l9 0" /> <path d="M11 12l9 0" /> <path d="M11 18l9 0" />';
const lockAccessIcon =
  '<path d="M4 8v-2a2 2 0 0 1 2 -2h2" /> <path d="M4 16v2a2 2 0 0 0 2 2h2" /> <path d="M16 4h2a2 2 0 0 1 2 2v2" /> <path d="M16 20h2a2 2 0 0 0 2 -2v-2" /> <path d="M8 11m0 1a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1v3a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1z" /> <path d="M10 11v-2a2 2 0 1 1 4 0v2" />';
const lockOffIcon =
  '<path d="M15 11h2a2 2 0 0 1 2 2v2m0 4a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6a2 2 0 0 1 2 -2h4" /> <path d="M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0" /> <path d="M8 11v-3m.719 -3.289a4 4 0 0 1 7.281 2.289v4" /> <path d="M3 3l18 18" />';
const mailIcon =
  '<path d="M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10z" /> <path d="M3 7l9 6l9 -6" />';
const missingTagIcon =
  '<path d="M7.149 7.144a.498 .498 0 0 0 .351 .856a.498 .498 0 0 0 .341 -.135" /> <path d="M3.883 3.875a2.99 2.99 0 0 0 -.883 2.125v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l2.796 -2.796m2.005 -2.005l.79 -.79a2.41 2.41 0 0 0 0 -3.41l-7.71 -7.71a2 2 0 0 0 -1.412 -.585h-4.173" /> <path d="M3 3l18 18" />';
const moneybagIcon =
  '<path d="M9.5 3h5a1.5 1.5 0 0 1 1.5 1.5a3.5 3.5 0 0 1 -3.5 3.5h-1a3.5 3.5 0 0 1 -3.5 -3.5a1.5 1.5 0 0 1 1.5 -1.5" /> <path d="M4 17v-1a8 8 0 1 1 16 0v1a4 4 0 0 1 -4 4h-8a4 4 0 0 1 -4 -4" />';
const moreMenuIcon =
  '<path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 19m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M12 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />';
const navigationIcon =
  '<path d="M12 18.5l7.265 2.463c.196 .077 .42 .032 .57 -.116a.548 .548 0 0 0 .134 -.572l-7.969 -17.275l-7.97 17.275c-.07 .2 -.017 .424 .135 .572c.15 .148 .374 .193 .57 .116l7.265 -2.463" />';
const noteIcon =
  '<path d="M13 20l7 -7" /> <path d="M13 20v-6a1 1 0 0 1 1 -1h6v-7a2 2 0 0 0 -2 -2h-12a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7" />';
const notesIcon =
  '<path d="M5 3m0 2a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2z" /> <path d="M9 7l6 0" /> <path d="M9 11l6 0" /> <path d="M9 15l4 0" />';
const packageExportIcon =
  '<path d="M12 21l-8 -4.5v-9l8 -4.5l8 4.5v4.5" /> <path d="M12 12l8 -4.5" /> <path d="M12 12v9" /> <path d="M12 12l-8 -4.5" /> <path d="M15 18h7" /> <path d="M19 15l3 3l-3 3" />';
const paperclipIcon =
  '<path d="M15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3l6.5 -6.5a3 3 0 0 0 -6 -6l-6.5 6.5a4.5 4.5 0 0 0 9 9l6.5 -6.5" />';
const percentageIcon =
  '<path d="M17 17m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M7 7m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M6 18l12 -12" />';
const photoScanIcon =
  '<path d="M15 8h.01" /> <path d="M6 13l2.644 -2.644a1.21 1.21 0 0 1 1.712 0l3.644 3.644" /> <path d="M13 13l1.644 -1.644a1.21 1.21 0 0 1 1.712 0l1.644 1.644" /> <path d="M4 8v-2a2 2 0 0 1 2 -2h2" /> <path d="M4 16v2a2 2 0 0 0 2 2h2" /> <path d="M16 4h2a2 2 0 0 1 2 2v2" /> <path d="M16 20h2a2 2 0 0 0 2 -2v-2" />';
const photoSearchIcon =
  '<path d="M15 8h.01" /> <path d="M11.5 21h-5.5a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v5.5" /> <path d="M18 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" /> <path d="M20.2 20.2l1.8 1.8" /> <path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l2 2" />';
const photoUpIcon =
  '<path d="M15 8h.01" /> <path d="M12.5 21h-6.5a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v6.5" /> <path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l3.5 3.5" /> <path d="M14 14l1 -1c.679 -.653 1.473 -.829 2.214 -.526" /> <path d="M19 22v-6" /> <path d="M22 19l-3 -3l-3 3" />';
const photoVideoIcon =
  '<path d="M9 15h-3a3 3 0 0 1 -3 -3v-6a3 3 0 0 1 3 -3h6a3 3 0 0 1 3 3v3" /> <path d="M9 9m0 3a3 3 0 0 1 3 -3h6a3 3 0 0 1 3 3v6a3 3 0 0 1 -3 3h-6a3 3 0 0 1 -3 -3z" /> <path d="M3 12l2.296 -2.296a2.41 2.41 0 0 1 3.408 0l.296 .296" /> <path d="M14 13.5v3l2.5 -1.5z" /> <path d="M7 6v.01" />';
const pinIcon =
  '<path d="M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4" /> <path d="M9 15l-4.5 4.5" /> <path d="M14.5 4l5.5 5.5" />';
const plugIcon =
  '<path d="M9.785 6l8.215 8.215l-2.054 2.054a5.81 5.81 0 1 1 -8.215 -8.215l2.054 -2.054z" /> <path d="M4 20l3.5 -3.5" /> <path d="M15 4l-3.5 3.5" /> <path d="M20 9l-3.5 3.5" />';
const qrcodeIcon =
  '<path d="M4 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M7 17l0 .01" /> <path d="M14 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M7 7l0 .01" /> <path d="M4 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M17 7l0 .01" /> <path d="M14 14l3 0" /> <path d="M20 14l0 .01" /> <path d="M14 14l0 3" /> <path d="M14 20l3 0" /> <path d="M17 17l3 0" /> <path d="M20 17l0 3" />';
const radarIcon =
  '<path d="M21 12h-8a1 1 0 1 0 -1 1v8a9 9 0 0 0 9 -9" /> <path d="M16 9a5 5 0 1 0 -7 7" /> <path d="M20.486 9a9 9 0 1 0 -11.482 11.495" />';
const radar2Icon =
  '<path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /> <path d="M15.51 15.56a5 5 0 1 0 -3.51 1.44" /> <path d="M18.832 17.86a9 9 0 1 0 -6.832 3.14" /> <path d="M12 12v9" />';
const randomizeIcon =
  '<path d="M18 4l3 3l-3 3" /> <path d="M18 20l3 -3l-3 -3" /> <path d="M3 7h3a5 5 0 0 1 5 5a5 5 0 0 0 5 5h5" /> <path d="M21 7h-5a4.978 4.978 0 0 0 -3 1m-4 8a4.984 4.984 0 0 1 -3 1h-3" />';
const rebootIcon = '<path d="M7 6a7.75 7.75 0 1 0 10 0" /> <path d="M12 4l0 8" />';
const receiptIcon =
  '<path d="M5 21v-16a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v16l-3 -2l-2 2l-2 -2l-2 2l-2 -2l-3 2m4 -14h6m-6 4h6m-2 4h2" />';
const removeSelectionIcon =
  '<path d="M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14z" /> <path d="M9 9l6 6m0 -6l-6 6" />';
const repeatIcon =
  '<path d="M4 12v-3a3 3 0 0 1 3 -3h13m-3 -3l3 3l-3 3" /> <path d="M20 12v3a3 3 0 0 1 -3 3h-13m3 3l-3 -3l3 -3" />';
const replaceIcon =
  '<path d="M3 3m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M15 15m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M21 11v-3a2 2 0 0 0 -2 -2h-6l3 3m0 -6l-3 3" /> <path d="M3 13v3a2 2 0 0 0 2 2h6l-3 -3m0 6l3 -3" />';
const reportAnalyticsIcon =
  '<path d="M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2" /> <path d="M9 3m0 2a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v0a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z" /> <path d="M9 17v-5" /> <path d="M12 17v-1" /> <path d="M15 17v-3" />';
const robotIcon =
  '<path d="M6 4m0 2a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2z" /> <path d="M12 2v2" /> <path d="M9 12v9" /> <path d="M15 12v9" /> <path d="M5 16l4 -2" /> <path d="M15 14l4 2" /> <path d="M9 18h6" /> <path d="M10 8v.01" /> <path d="M14 8v.01" />';
const rotateKeyIcon = '<path d="M19.95 11a8 8 0 1 0 -.5 4m.5 5v-5h-5" />';
const routeAltLeftIcon =
  '<path d="M8 3h-5v5" /> <path d="M16 3h5v5" /> <path d="M3 3l7.536 7.536a5 5 0 0 1 1.464 3.534v6.93" /> <path d="M18 6.01v-.01" /> <path d="M16 8.02v-.01" /> <path d="M14 10v.01" />';
const routeLossIcon =
  '<path d="M6 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M18 5m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M12 19h4.5c.71 0 1.372 -.212 1.924 -.576m1.545 -2.459a3.5 3.5 0 0 0 -3.469 -3.965h-.499m-4 0h-3.501a3.5 3.5 0 0 1 -2.477 -5.972m2.477 -1.028h3.5" /> <path d="M3 3l18 18" />';
const saveIcon =
  '<path d="M6 4h10l4 4v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2" /> <path d="M12 14m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M14 4l0 4l-6 0l0 -4" />';
const selectRangeIcon =
  '<path d="M8 8m0 1a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1z" /> <path d="M12 20v.01" /> <path d="M16 20v.01" /> <path d="M8 20v.01" /> <path d="M4 20v.01" /> <path d="M4 16v.01" /> <path d="M4 12v.01" /> <path d="M4 8v.01" /> <path d="M4 4v.01" /> <path d="M8 4v.01" /> <path d="M12 4v.01" /> <path d="M16 4v.01" /> <path d="M20 4v.01" /> <path d="M20 8v.01" /> <path d="M20 12v.01" /> <path d="M20 16v.01" /> <path d="M20 20v.01" />';
const selectionModeIcon =
  '<path d="M9 11l3 3l8 -8" /> <path d="M20 12v6a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h9" />';
const selectorIcon = '<path d="M8 9l4 -4l4 4" /> <path d="M16 15l-4 4l-4 -4" />';
const serverCogIcon =
  '<path d="M3 4m0 3a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3z" /> <path d="M12 20h-6a3 3 0 0 1 -3 -3v-2a3 3 0 0 1 3 -3h10.5" /> <path d="M18 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M18 14.5v1.5" /> <path d="M18 20v1.5" /> <path d="M21.032 16.25l-1.299 .75" /> <path d="M16.27 19l-1.3 .75" /> <path d="M14.97 16.25l1.3 .75" /> <path d="M19.733 19l1.3 .75" /> <path d="M7 8v.01" /> <path d="M7 16v.01" />';
const severityDangerIcon =
  '<path d="M12.802 2.165l5.575 2.389c.48 .206 .863 .589 1.07 1.07l2.388 5.574c.22 .512 .22 1.092 0 1.604l-2.389 5.575c-.206 .48 -.589 .863 -1.07 1.07l-5.574 2.388c-.512 .22 -1.092 .22 -1.604 0l-5.575 -2.389a2.036 2.036 0 0 1 -1.07 -1.07l-2.388 -5.574a2.036 2.036 0 0 1 0 -1.604l2.389 -5.575c.206 -.48 .589 -.863 1.07 -1.07l5.574 -2.388a2.036 2.036 0 0 1 1.604 0z" /> <path d="M12 8v4" /> <path d="M12 16h.01" />';
const shieldIcon =
  '<path d="M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3" />';
const shieldExclamationIcon =
  '<path d="M15.04 19.745c-.942 .551 -1.964 .976 -3.04 1.255a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3a12 12 0 0 0 8.5 3a12 12 0 0 1 .195 6.015" /> <path d="M19 16v3" /> <path d="M19 22v.01" />';
const shieldOffIcon =
  '<path d="M17.67 17.667a12 12 0 0 1 -5.67 3.333a12 12 0 0 1 -8.5 -15c.794 .036 1.583 -.006 2.357 -.124m3.128 -.926a11.997 11.997 0 0 0 3.015 -1.95a12 12 0 0 0 8.5 3a12 12 0 0 1 -1.116 9.376" /> <path d="M3 3l18 18" />';
const shieldXIcon =
  '<path d="M13.252 20.601c-.408 .155 -.826 .288 -1.252 .399a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3a12 12 0 0 0 8.5 3a12 12 0 0 1 -.19 7.357" /> <path d="M22 22l-5 -5" /> <path d="M17 22l5 -5" />';
const shoppingCartIcon =
  '<path d="M6 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M17 19m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M17 17h-11v-14h-2" /> <path d="M6 5l14 1l-1 7h-13" />';
const sidebarCollapseIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M9 4v16" /> <path d="M15 10l-2 2l2 2" />';
const sidebarExpandIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M9 4v16" /> <path d="M14 10l2 2l-2 2" />';
const signRightIcon =
  '<path d="M8 21h4" /> <path d="M10 21v-10" /> <path d="M10 6v-3" /> <path d="M6 6h10l2 2.5l-2 2.5h-10z" />';
const sortOrderIcon =
  '<path d="M11 6h9" /> <path d="M11 12h9" /> <path d="M12 18h8" /> <path d="M4 16a2 2 0 1 1 4 0c0 .591 -.5 1 -1 1.5l-3 2.5h4" /> <path d="M6 10v-6l-2 2" />';
const stack2Icon =
  '<path d="M12 4l-8 4l8 4l8 -4l-8 -4" /> <path d="M4 12l8 4l8 -4" /> <path d="M4 16l8 4l8 -4" />';
const starsIcon =
  '<path d="M17.8 19.817l-2.172 1.138a.392 .392 0 0 1 -.568 -.41l.415 -2.411l-1.757 -1.707a.389 .389 0 0 1 .217 -.665l2.428 -.352l1.086 -2.193a.392 .392 0 0 1 .702 0l1.086 2.193l2.428 .352a.39 .39 0 0 1 .217 .665l-1.757 1.707l.414 2.41a.39 .39 0 0 1 -.567 .411l-2.172 -1.138z" /> <path d="M6.2 19.817l-2.172 1.138a.392 .392 0 0 1 -.568 -.41l.415 -2.411l-1.757 -1.707a.389 .389 0 0 1 .217 -.665l2.428 -.352l1.086 -2.193a.392 .392 0 0 1 .702 0l1.086 2.193l2.428 .352a.39 .39 0 0 1 .217 .665l-1.757 1.707l.414 2.41a.39 .39 0 0 1 -.567 .411l-2.172 -1.138z" /> <path d="M12 9.817l-2.172 1.138a.392 .392 0 0 1 -.568 -.41l.415 -2.411l-1.757 -1.707a.389 .389 0 0 1 .217 -.665l2.428 -.352l1.086 -2.193a.392 .392 0 0 1 .702 0l1.086 2.193l2.428 .352a.39 .39 0 0 1 .217 .665l-1.757 1.707l.414 2.41a.39 .39 0 0 1 -.567 .411l-2.172 -1.138z" />';
const stethoscopeIcon =
  '<path d="M6 4h-1a2 2 0 0 0 -2 2v3.5h0a5.5 5.5 0 0 0 11 0v-3.5a2 2 0 0 0 -2 -2h-1" /> <path d="M8 15a6 6 0 1 0 12 0v-3" /> <path d="M11 3v2" /> <path d="M6 3v2" /> <path d="M20 10m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />';
const sunMoonIcon =
  '<path d="M9.173 14.83a4 4 0 1 1 5.657 -5.657" /> <path d="M11.294 12.707l.174 .247a7.5 7.5 0 0 0 8.845 2.492a9 9 0 0 1 -14.671 2.914" /> <path d="M3 12h1" /> <path d="M12 3v1" /> <path d="M5.6 5.6l.7 .7" /> <path d="M3 21l18 -18" />';
const templateIcon =
  '<path d="M4 4m0 1a1 1 0 0 1 1 -1h14a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-14a1 1 0 0 1 -1 -1z" /> <path d="M4 12m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" /> <path d="M14 12l6 0" /> <path d="M14 16l6 0" /> <path d="M14 20l6 0" />';
const testIcon =
  '<path d="M20 8.04l-12.122 12.124a2.857 2.857 0 1 1 -4.041 -4.04l12.122 -12.124" /> <path d="M7 13h8" /> <path d="M19 15l1.5 1.6a2 2 0 1 1 -3 0l1.5 -1.6z" /> <path d="M15 3l6 6" />';
const timelineEventIcon =
  '<path d="M12 20m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" /> <path d="M10 20h-6" /> <path d="M14 20h6" /> <path d="M12 15l-2 -2h-3a1 1 0 0 1 -1 -1v-8a1 1 0 0 1 1 -1h10a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-3l-2 2z" />';
const tipIcon =
  '<path d="M3 12h1m8 -9v1m8 8h1m-15.4 -6.4l.7 .7m12.1 -.7l-.7 .7" /> <path d="M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0 -1 3a2 2 0 0 1 -4 0a3.5 3.5 0 0 0 -1 -3" /> <path d="M9.7 17l4.6 0" />';
const toolsIcon =
  '<path d="M3 21h4l13 -13a1.5 1.5 0 0 0 -4 -4l-13 13v4" /> <path d="M14.5 5.5l4 4" /> <path d="M12 8l-5 -5l-4 4l5 5" /> <path d="M7 8l-1.5 1.5" /> <path d="M16 12l5 5l-4 4l-5 -5" /> <path d="M16 17l-1.5 1.5" />';
const transitionRightIcon =
  '<path d="M18 3a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3" /> <path d="M3 18v-12a3 3 0 1 1 6 0v12a3 3 0 0 1 -6 0z" /> <path d="M9 12h8" /> <path d="M14 15l3 -3l-3 -3" />';
const trendingDownIcon = '<path d="M3 7l6 6l4 -4l8 8" /> <path d="M21 10l0 7l-7 0" />';
const trendingUpIcon = '<path d="M3 17l6 -6l4 4l8 -8" /> <path d="M14 7l7 0l0 7" />';
const unbindIcon =
  '<path d="M17 22v-2" /> <path d="M9 15l6 -6" /> <path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464" /> <path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463" /> <path d="M20 17h2" /> <path d="M2 7h2" /> <path d="M7 2v2" />';
const unselectedIcon =
  '<path d="M3 3m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z" />';
const userIcon =
  '<path d="M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0" /> <path d="M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2" />';
const usersIcon =
  '<path d="M9 7m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" /> <path d="M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2" /> <path d="M16 3.13a4 4 0 0 1 0 7.75" /> <path d="M21 21v-2a4 4 0 0 0 -3 -3.85" />';
const variableIcon =
  '<path d="M5 4c-2.5 5 -2.5 10 0 16m14 -16c2.5 5 2.5 10 0 16m-10 -11h1c1 0 1 1 2.016 3.527c.984 2.473 .984 3.473 1.984 3.473h1" /> <path d="M8 16c1.5 0 3 -2 4 -3.5s2.5 -3.5 4 -3.5" />';
const videoIcon =
  '<path d="M15 10l4.553 -2.276a1 1 0 0 1 1.447 .894v6.764a1 1 0 0 1 -1.447 .894l-4.553 -2.276v-4z" /> <path d="M3 6m0 2a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2z" />';
const viewColumnsIcon =
  '<path d="M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z" /> <path d="M12 4l0 16" />';
const viewGlobeIcon =
  '<path d="M6 17.6l-2 -1.1v-2.5" /> <path d="M4 10v-2.5l2 -1.1" /> <path d="M10 4.1l2 -1.1l2 1.1" /> <path d="M18 6.4l2 1.1v2.5" /> <path d="M20 14v2.5l-2 1.12" /> <path d="M14 19.9l-2 1.1l-2 -1.1" /> <path d="M12 12l2 -1.1" /> <path d="M18 8.6l2 -1.1" /> <path d="M12 12l0 2.5" /> <path d="M12 18.5l0 2.5" /> <path d="M12 12l-2 -1.12" /> <path d="M6 8.6l-2 -1.1" />';
const wandIcon =
  '<path d="M6 21l15 -15l-3 -3l-15 15l3 3" /> <path d="M15 6l3 3" /> <path d="M9 3a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2" /> <path d="M19 13a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2" />';
const webhookIcon =
  '<path d="M4.876 13.61a4 4 0 1 0 6.124 3.39h6" /> <path d="M15.066 20.502a4 4 0 1 0 1.934 -7.502c-.706 0 -1.424 .179 -2 .5l-3 -5.5" /> <path d="M16 8a4 4 0 1 0 -8 0c0 1.506 .77 2.818 2 3.5l-3 5.5" />';
const wifiOffIcon =
  '<path d="M12 18l.01 0" /> <path d="M9.172 15.172a4 4 0 0 1 5.656 0" /> <path d="M6.343 12.343a7.963 7.963 0 0 1 3.864 -2.14m4.163 .155a7.965 7.965 0 0 1 3.287 2" /> <path d="M3.515 9.515a12 12 0 0 1 3.544 -2.455m3.101 -.92a12 12 0 0 1 10.325 3.374" /> <path d="M3 3l18 18" />';
const worldOffIcon =
  '<path d="M5.657 5.615a9 9 0 1 0 12.717 12.739m1.672 -2.322a9 9 0 0 0 -12.066 -12.084" /> <path d="M3.6 9h5.4m4 0h7.4" /> <path d="M3.6 15h11.4m4 0h1.4" /> <path d="M11.5 3a17.001 17.001 0 0 0 -1.493 3.022m-.847 3.145c-.68 4.027 .1 8.244 2.34 11.833" /> <path d="M12.5 3a16.982 16.982 0 0 1 2.549 8.005m-.207 3.818a16.979 16.979 0 0 1 -2.342 6.177" /> <path d="M3 3l18 18" />';
const worldWwwIcon =
  '<path d="M19.5 7a9 9 0 0 0 -7.5 -4a8.991 8.991 0 0 0 -7.484 4" /> <path d="M11.5 3a16.989 16.989 0 0 0 -1.826 4" /> <path d="M12.5 3a16.989 16.989 0 0 1 1.828 4" /> <path d="M19.5 17a9 9 0 0 1 -7.5 4a8.991 8.991 0 0 1 -7.484 -4" /> <path d="M11.5 21a16.989 16.989 0 0 1 -1.826 -4" /> <path d="M12.5 21a16.989 16.989 0 0 0 1.828 -4" /> <path d="M2 10l1 4l1.5 -4l1.5 4l1 -4" /> <path d="M17 10l1 4l1.5 -4l1.5 4l1 -4" /> <path d="M9.5 10l1 4l1.5 -4l1.5 4l1 -4" />';
const ADMIN_ICON_NAMES = [
  "activity-heartbeat",
  "add-home-screen",
  "align-left",
  "antenna-bars-off",
  "app-window",
  "approve",
  "approve-all",
  "apps",
  "archive",
  "arrow-bar-to-down",
  "arrow-up-circle",
  "arrows-diff",
  "arrows-horizontal",
  "arrows-left-right",
  "arrows-transfer-up-down",
  "aspect-ratio",
  "auto-renew",
  "available",
  "backup",
  "backup-category",
  "badge",
  "bell",
  "bell-off",
  "bind",
  "blur",
  "bolt",
  "brackets-contain",
  "brain",
  "brand-cloudflare",
  "brand-google",
  "brand-telegram",
  "brand-ubuntu",
  "brand-windows",
  "breadcrumb-separator",
  "brightness-half",
  "bug",
  "building-store",
  "calendar",
  "calendar-cog",
  "calendar-dollar",
  "calendar-event",
  "calendar-plus",
  "calendar-repeat",
  "calendar-time",
  "calendar-week",
  "cancel",
  "category",
  "chart-arrows",
  "chart-dots",
  "chart-dots-3",
  "chart-pie",
  "checklist",
  "clear-filter",
  "clear-input",
  "clipboard-text",
  "clock-exclamation",
  "clock-hour-4",
  "clock-off",
  "cloud",
  "cloud-check",
  "cloud-download",
  "cloud-off",
  "cloud-upload",
  "code",
  "coin",
  "color-swatch",
  "columns-3",
  "confirm",
  "connect",
  "currency-yuan",
  "custom-script",
  "database",
  "database-cog",
  "database-minus",
  "deploy",
  "device-laptop",
  "device-mobile",
  "device-mobile-message",
  "device-sd-card",
  "devices",
  "disable",
  "disc",
  "disconnect",
  "drag",
  "drag-horizontal",
  "empty-data",
  "empty-search",
  "empty-server",
  "empty-tags",
  "empty-target",
  "enable",
  "eraser",
  "exchange",
  "execution-node",
  "exit-selection",
  "export",
  "extension",
  "files",
  "filter",
  "first-page",
  "folder-open",
  "folders",
  "follow",
  "gauge",
  "git-branch",
  "heart",
  "heart-rate-monitor",
  "hourglass",
  "hourglass-low",
  "id",
  "import",
  "inbox",
  "key",
  "key-off",
  "keyboard",
  "last-page",
  "latency-warning",
  "layout-bottombar",
  "layout-dashboard",
  "layout-navbar",
  "layout-sidebar-right",
  "link",
  "link-plus",
  "list",
  "list-check",
  "list-details",
  "lock-access",
  "lock-off",
  "mail",
  "missing-tag",
  "moneybag",
  "monitoring",
  "moon-stars",
  "more-menu",
  "navigation",
  "not-installed",
  "note",
  "notes",
  "package-export",
  "paperclip",
  "percentage",
  "photo",
  "photo-scan",
  "photo-search",
  "photo-up",
  "photo-video",
  "pin",
  "plug",
  "qrcode",
  "quick-actions",
  "radar",
  "radar-2",
  "randomize",
  "reboot",
  "receipt",
  "reject",
  "remove",
  "remove-selection",
  "repeat",
  "replace",
  "report-analytics",
  "restore-backup",
  "retry",
  "robot",
  "rocket",
  "rotate-key",
  "route-alt-left",
  "route-loss",
  "route-off",
  "save",
  "scroll-top",
  "security",
  "select-all",
  "select-range",
  "selection-mode",
  "selector",
  "server-cog",
  "severity-danger",
  "severity-elevated",
  "severity-warning",
  "shield",
  "shield-exclamation",
  "shield-off",
  "shield-x",
  "shopping-cart",
  "sidebar-collapse",
  "sidebar-expand",
  "sign-right",
  "sort-order",
  "stack-2",
  "stars",
  "stethoscope",
  "stop",
  "sun-moon",
  "system-maintenance",
  "template",
  "test",
  "timeline-event",
  "tip",
  "tools",
  "transition-right",
  "trending-down",
  "trending-up",
  "trophy",
  "unbind",
  "unknown",
  "unselected",
  "upgrade",
  "user",
  "user-circle",
  "users",
  "variable",
  "video",
  "view-columns",
  "view-globe",
  "wand",
  "webhook",
  "wifi-off",
  "world-check",
  "world-off",
  "world-www",
];
const ADMIN_ICONS = {
  "activity-heartbeat": activityHeartbeatIcon,
  "add-home-screen": addHomeScreenIcon,
  "align-left": alignLeftIcon,
  "antenna-bars-off": P_2,
  "app-window": appWindowIcon,
  approve: D_2,
  "approve-all": approveAllIcon,
  apps: appsIcon,
  archive: archiveIcon,
  "arrow-bar-to-down": arrowBarToDownIcon,
  "arrow-up-circle": arrowUpCircleIcon,
  "arrows-diff": O,
  "arrows-horizontal": arrowsHorizontalIcon,
  "arrows-left-right": arrowsLeftRightIcon,
  "arrows-transfer-up-down": arrowsTransferUpDownIcon,
  "aspect-ratio": aspectRatioIcon,
  "auto-renew": k_1,
  available: N_2,
  backup: backupIcon,
  "backup-category": archiveIcon,
  badge: badgeIcon,
  bell: bellIcon,
  "bell-off": bellOffIcon,
  bind: u_4,
  blur: blurIcon,
  bolt: m_1,
  "brackets-contain": bracketsContainIcon,
  brain: brainIcon,
  "brand-cloudflare": brandCloudflareIcon,
  "brand-google": brandGoogleIcon,
  "brand-telegram": brandTelegramIcon,
  "brand-ubuntu": brandUbuntuIcon,
  "brand-windows": brandWindowsIcon,
  "breadcrumb-separator": M,
  "brightness-half": brightnessHalfIcon,
  bug: bugIcon,
  "building-store": L,
  calendar,
  "calendar-cog": calendarCogIcon,
  "calendar-dollar": J_1,
  "calendar-event": calendarEventIcon,
  "calendar-plus": calendarPlusIcon,
  "calendar-repeat": calendarRepeatIcon,
  "calendar-time": calendarTimeIcon,
  "calendar-week": calendarWeekIcon,
  cancel: l_2,
  category: categoryIcon,
  "chart-arrows": chartArrowsIcon,
  "chart-dots": chartDotsIcon,
  "chart-dots-3": chartDots3Icon,
  "chart-pie": H_2,
  checklist: checklistIcon,
  "clear-filter": clearFilterIcon,
  "clear-input": l_2,
  "clipboard-text": clipboardTextIcon,
  "clock-exclamation": clockExclamationIcon,
  "clock-hour-4": clockHour4Icon,
  "clock-off": clockOffIcon,
  cloud: cloudIcon,
  "cloud-check": cloudCheckIcon,
  "cloud-download": G,
  "cloud-off": cloudOffIcon,
  "cloud-upload": F,
  code: B_2,
  coin,
  "color-swatch": colorSwatchIcon,
  "columns-3": columns3Icon,
  confirm: D_2,
  connect,
  "currency-yuan": currencyYuanIcon,
  "custom-script": B_2,
  database: A_3,
  "database-cog": databaseCogIcon,
  "database-minus": databaseMinusIcon,
  deploy: deployIcon,
  "device-laptop": deviceLaptopIcon,
  "device-mobile": deviceMobileIcon,
  "device-mobile-message": deviceMobileMessageIcon,
  "device-sd-card": z_3,
  devices: devicesIcon,
  disable: disableIcon,
  disc: discIcon,
  disconnect: disconnectIcon,
  drag: dragIcon,
  "drag-horizontal": dragHorizontalIcon,
  "empty-data": emptyDataIcon,
  "empty-search": emptySearchIcon,
  "empty-server": emptyServerIcon,
  "empty-tags": emptyTagsIcon,
  "empty-target": emptyTargetIcon,
  enable: x_3,
  eraser: eraserIcon,
  exchange: exchangeIcon,
  "execution-node": y_1,
  "exit-selection": l_2,
  export: exportIcon,
  extension: extensionIcon,
  files: filesIcon,
  filter: filterIcon,
  "first-page": firstPageIcon,
  "folder-open": folderOpenIcon,
  folders: foldersIcon,
  follow: x_3,
  gauge: w_2,
  "git-branch": gitBranchIcon,
  heart: heartIcon,
  "heart-rate-monitor": heartRateMonitorIcon,
  hourglass: hourglassIcon,
  "hourglass-low": hourglassLowIcon,
  id: idIcon,
  import: importIcon,
  inbox: inboxIcon,
  key: keyIcon,
  "key-off": keyOffIcon,
  keyboard: keyboardIcon,
  "last-page": lastPageIcon,
  "latency-warning": clockExclamationIcon,
  "layout-bottombar": layoutBottombarIcon,
  "layout-dashboard": layoutDashboardIcon,
  "layout-navbar": v_2,
  "layout-sidebar-right": layoutSidebarRightIcon,
  link: u_4,
  "link-plus": linkPlusIcon,
  list: t_3,
  "list-check": listCheckIcon,
  "list-details": s_3,
  "lock-access": lockAccessIcon,
  "lock-off": lockOffIcon,
  mail: mailIcon,
  "missing-tag": missingTagIcon,
  moneybag: moneybagIcon,
  monitoring: q_3,
  "moon-stars": p,
  "more-menu": moreMenuIcon,
  navigation: navigationIcon,
  "not-installed": o_2,
  note: noteIcon,
  notes: notesIcon,
  "package-export": packageExportIcon,
  paperclip: paperclipIcon,
  percentage: percentageIcon,
  photo: n_3,
  "photo-scan": photoScanIcon,
  "photo-search": photoSearchIcon,
  "photo-up": photoUpIcon,
  "photo-video": photoVideoIcon,
  pin: pinIcon,
  plug: plugIcon,
  qrcode: qrcodeIcon,
  "quick-actions": m_1,
  radar: radarIcon,
  "radar-2": radar2Icon,
  randomize: randomizeIcon,
  reboot: rebootIcon,
  receipt: receiptIcon,
  reject: l_2,
  remove: l_2,
  "remove-selection": removeSelectionIcon,
  repeat: repeatIcon,
  replace: replaceIcon,
  "report-analytics": reportAnalyticsIcon,
  "restore-backup": importIcon,
  retry: k_1,
  robot: robotIcon,
  rocket: deployIcon,
  "rotate-key": rotateKeyIcon,
  "route-alt-left": routeAltLeftIcon,
  "route-loss": routeLossIcon,
  "route-off": routeLossIcon,
  save: saveIcon,
  "scroll-top": j_2,
  security: i_2,
  "select-all": approveAllIcon,
  "select-range": selectRangeIcon,
  "selection-mode": selectionModeIcon,
  selector: selectorIcon,
  "server-cog": serverCogIcon,
  "severity-danger": severityDangerIcon,
  "severity-elevated": h_2,
  "severity-warning": g_3,
  shield: shieldIcon,
  "shield-exclamation": shieldExclamationIcon,
  "shield-off": shieldOffIcon,
  "shield-x": shieldXIcon,
  "shopping-cart": shoppingCartIcon,
  "sidebar-collapse": sidebarCollapseIcon,
  "sidebar-expand": sidebarExpandIcon,
  "sign-right": signRightIcon,
  "sort-order": sortOrderIcon,
  "stack-2": stack2Icon,
  stars: starsIcon,
  stethoscope: stethoscopeIcon,
  stop: disableIcon,
  "sun-moon": sunMoonIcon,
  "system-maintenance": f_2,
  template: templateIcon,
  test: testIcon,
  "timeline-event": timelineEventIcon,
  tip: tipIcon,
  tools: toolsIcon,
  "transition-right": transitionRightIcon,
  "trending-down": trendingDownIcon,
  "trending-up": trendingUpIcon,
  trophy: e_2,
  unbind: unbindIcon,
  unknown: d_4,
  unselected: unselectedIcon,
  upgrade: c_3,
  user: userIcon,
  "user-circle": b_4,
  users: usersIcon,
  variable: variableIcon,
  video: videoIcon,
  "view-columns": viewColumnsIcon,
  "view-globe": viewGlobeIcon,
  wand: wandIcon,
  webhook: webhookIcon,
  "wifi-off": wifiOffIcon,
  "world-check": a_3,
  "world-off": worldOffIcon,
  "world-www": worldWwwIcon,
};
let iconsRegistered = false;
function registerAdminIcons() {
  if (!iconsRegistered) {
    iconsRegistered = true;
    r_3(ADMIN_ICONS);
  }
}
function cssUrl(a) {
  return `url("${a.replace(/["\\]/g, "\\$&")}")`;
}
async function startAdmin() {
  const a = readBootstrap();
  if (!a) {
    location.replace("/login");
    return;
  }
  e();
  registerAdminIcons();
  getAuthSync();
  s_2(a.viewer.csrfToken);
  setBootstrap(a);
  d_2({
    fetchJSON: a_2,
    wsUrl: w_1,
    wsTicket: g_1,
  });
  const t = routeFromPageData(pageFromData()) ?? matchAdminRoute(location.pathname);
  if (t && readInitialPageData() === null) {
    prefetchPageData(t, new URL(location.href));
  }
  if (t) {
    await preloadPage(t.page);
  }
  const document_documentElement = document.documentElement;
  document_documentElement.style.setProperty("--ds-logo-light", cssUrl(a.site.logoUrl || l));
  document_documentElement.style.setProperty("--ds-logo-dark", cssUrl(a.site.logoUrl || b_1));
  t_1.start(a.theme, true);
  s_1();
  const dsAdminRootElement = document.getElementById("ds-admin-root");
  if (!dsAdminRootElement) {
    throw new Error("Missing #ds-admin-root mount element");
  }
  c_1(dsAdminRootElement).render(
    <>
      <BootstrapProvider value={a}>
        <AdminApp />
      </BootstrapProvider>
    </>,
  );
}
startAdmin().catch((a) => {
  console.error("[Nodelux Admin] 启动失败", a);
  const dsAdminRootElement = document.getElementById("ds-admin-root");
  if (dsAdminRootElement) {
    dsAdminRootElement.textContent = "管理后台初始化失败，刷新页面重试";
  }
});
export {
  ADMIN_ICON_NAMES,
  ONBOARDING_START_SENT_KEY,
  SIDEBAR_STATE_KEY,
  refreshBootstrap,
  clearOnboardingDismiss,
  emitPageTitle,
  ColorPicker,
  BOOTSTRAP_CHANGED_EVENT,
  readOnboardingDismissed,
  logout,
  useAdminBootstrap,
  dismissOnboarding,
};
