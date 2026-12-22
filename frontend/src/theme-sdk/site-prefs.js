import { lazyModule, asModule } from "./interop";
const colorModeLib = lazyModule((Ge, j) => {
  "use strict";

  j.exports = {
    COLOR_MODE_KEY: "theme_mode",
  };
});
const sortLib = lazyModule((Ve, N) => {
  "use strict";

  var SORT_OPTIONS = Object.freeze(
    [
      {
        type: "default",
        label: "默认排序",
        flat: "默认",
        direction: "desc",
      },
      {
        type: "name",
        label: "名称",
        flat: "名称",
        direction: "asc",
      },
      {
        type: "total-traffic",
        label: "开机以来流量",
        flat: "开机以来",
        direction: "desc",
      },
      {
        type: "expiration",
        label: "到期时间",
        flat: "到期",
        direction: "asc",
      },
      {
        type: "uptime",
        label: "在线时间",
        flat: "在线",
        direction: "desc",
      },
      {
        type: "latency",
        label: "延迟",
        flat: "延迟",
        direction: "desc",
      },
      {
        type: "packet-loss",
        label: "丢包率",
        flat: "丢包",
        direction: "desc",
      },
      {
        type: "cpu",
        label: "CPU使用率",
        flat: "CPU",
        direction: "desc",
      },
      {
        type: "memory",
        label: "内存使用率",
        flat: "内存",
        direction: "desc",
      },
      {
        type: "disk-usage",
        label: "硬盘使用率",
        flat: "硬盘",
        direction: "desc",
      },
      {
        type: "download",
        label: "下载速度",
        flat: "下载",
        direction: "desc",
      },
      {
        type: "upload",
        label: "上传速度",
        flat: "上传",
        direction: "desc",
      },
      {
        type: "remaining-traffic",
        label: "剩余流量",
        flat: "剩余",
        direction: "asc",
      },
      {
        type: "today-traffic",
        label: "今日流量",
        flat: "今日",
        direction: "desc",
      },
    ].map((e) => Object.freeze(e)),
  );
  var SORT_TYPES = Object.freeze(SORT_OPTIONS.map((e) => e.type));
  function sortLabel(e) {
    let t = SORT_OPTIONS.find((r) => r.type === e);
    if (t) {
      return t.label;
    }
    return "";
  }
  N.exports = {
    SORT_OPTIONS,
    SORT_TYPES,
    sortLabel,
  };
});
const preferencesLib = lazyModule((We, B) => {
  "use strict";

  var { COLOR_MODE_KEY } = colorModeLib();
  var { SORT_TYPES } = sortLib();
  var MAX_VALUE_BYTES = 4096;
  var z = Object.freeze(["site", "account", "device"]);
  var g = (e) => !!e && typeof e === "object" && !Array.isArray(e);
  function se(e) {
    if (!g(e) || !SORT_TYPES.includes(e.type) || (e.direction !== "asc" && e.direction !== "desc")) {
      return null;
    }
    return {
      type: e.type,
      direction: e.direction,
    };
  }
  var builtin = Object.freeze({
    status: "active",
    mainlineCelebrated: false,
    pausedUntil: null,
    dismissedAt: null,
    milestones: Object.freeze({
      viewedNetworkQuality: false,
    }),
  });
  function le(e) {
    if (
      !g(e) ||
      !["active", "dismissed", "completed_dismissed"].includes(e.status) ||
      typeof e.mainlineCelebrated !== "boolean" ||
      typeof e.milestones?.viewedNetworkQuality !== "boolean"
    ) {
      return null;
    }
    for (let t of [e.pausedUntil, e.dismissedAt]) {
      if (t !== null && (typeof t !== "string" || !Number.isFinite(Date.parse(t)))) {
        return null;
      }
    }
    return {
      status: e.status,
      mainlineCelebrated: e.mainlineCelebrated,
      pausedUntil: e.pausedUntil,
      dismissedAt: e.dismissedAt,
      milestones: {
        viewedNetworkQuality: e.milestones.viewedNetworkQuality,
      },
    };
  }
  var h = Object.freeze({
    "admin.onboarding": Object.freeze({
      label: "新手引导",
      layers: Object.freeze(["account"]),
      builtin,
      app: false,
      normalize: le,
    }),
    "home.sort": Object.freeze({
      label: "首页排序",
      layers: z,
      builtin: Object.freeze({
        type: "default",
        direction: "desc",
      }),
      sitePath: Object.freeze(["viewSettings", "defaultSort"]),
      app: true,
      normalize: se,
    }),
    "home.network": Object.freeze({
      label: "首页网络读数",
      layers: Object.freeze(["site", "device"]),
      builtin: "aggregate",
      sitePath: Object.freeze(["viewSettings", "defaultNetwork"]),
      app: true,
      normalize: (e) => {
        if (e === "aggregate" || e === "isp") {
          return e;
        }
        return null;
      },
    }),
    "home.ispRoute": Object.freeze({
      label: "首页三网显示线路",
      layers: Object.freeze(["site"]),
      builtin: true,
      sitePath: Object.freeze(["viewSettings", "showIspRoutes"]),
      app: false,
      normalize: (e) => {
        if (typeof e === "boolean") {
          return e;
        }
        return null;
      },
    }),
  });
  function definition(e) {
    if (Object.prototype.hasOwnProperty.call(h, e)) {
      return h[e];
    }
    return null;
  }
  function keys(e) {
    return Object.keys(h).filter((t) => !e || e(h[t], t));
  }
  function allows(e, t) {
    let r = definition(e);
    return !!r && r.layers.includes(t);
  }
  function ue(e) {
    try {
      let t = JSON.stringify(e);
      return typeof t === "string" && t.length <= MAX_VALUE_BYTES;
    } catch {
      return false;
    }
  }
  function T(e, t) {
    let r = definition(e);
    if (!r || t === undefined || t === null) {
      return null;
    }
    let n = r.normalize(t);
    if (n !== null && ue(n)) {
      return n;
    }
    return null;
  }
  function builtinPref(e) {
    let t = definition(e);
    if (t) {
      return JSON.parse(JSON.stringify(t.builtin));
    }
    return null;
  }
  function siteValue(e, t) {
    let r = definition(e);
    if (!r || !r.sitePath) {
      return null;
    }
    let n = t;
    for (let o of r.sitePath) {
      if (!g(n)) {
        return null;
      }
      n = n[o];
    }
    return T(e, n);
  }
  function siteValues(e, t) {
    let r = {};
    for (let n of keys((o, l) => o.layers.includes("site") && (!t || t(o, l)))) {
      let o = siteValue(n, e);
      if (o !== null) {
        r[n] = o;
      }
    }
    return r;
  }
  function resolve(e, t, r) {
    let n = definition(e);
    if (!n) {
      return {
        value: null,
        source: "builtin",
      };
    }
    let o = g(t) ? t : {};
    let l =
      g(o.account) && Object.prototype.hasOwnProperty.call(o.account, "value") ? o.account.value : o.account;
    let i = r && r.admin ? ["account", "device", "site"] : ["device", "site"];
    for (let source of i) {
      if (!n.layers.includes(source)) {
        continue;
      }
      let c = T(e, source === "account" ? l : o[source]);
      if (c !== null) {
        return {
          value: c,
          source,
        };
      }
    }
    return {
      value: builtinPref(e),
      source: "builtin",
    };
  }
  var me = Object.freeze({
    pinned: {
      key: "nodelux-home-pinned",
      storage: "local",
      builtin: [],
      format: "json",
    },
    homeView: {
      key: "nodelux-home-view",
      storage: "local",
      builtin: "card",
      format: "raw",
    },
    homeNetwork: {
      key: "nodelux-home-network",
      storage: "local",
      builtin: "aggregate",
      format: "raw",
    },
    homeSort: {
      key: "sortConfig",
      storage: "local",
      builtin: builtinPref("home.sort"),
      format: "json",
    },
    homeRealtimeSort: {
      key: "realtimeSortEnabled",
      storage: "local",
      builtin: false,
      format: "json",
    },
    homeGroupSelection: {
      key: "dashboard-group-selection-mode",
      storage: "local",
      builtin: "single",
      format: "json",
    },
    homeToolbarPanel: {
      key: "dashboard-toolbar-panel",
      storage: "local",
      builtin: "sort",
      format: "json",
    },
    tcpingCount: {
      key: "nodelux-tcping-count",
      storage: "local",
      builtin: 8,
      format: "json",
    },
    tcpingTimeout: {
      key: "nodelux-tcping-timeout",
      storage: "local",
      builtin: 5,
      format: "json",
    },
    homeMemory: {
      key: null,
      storage: null,
      builtin: {
        value: "percent",
        detail: "memory",
      },
      format: "json",
    },
    assetDisplay: {
      key: null,
      storage: null,
      builtin: "remaining",
      format: "json",
    },
    networkView: {
      key: "nodelux-nq-view",
      storage: "local",
      builtin: "table",
      format: "raw",
    },
    networkGroupBy: {
      key: "nodelux-nq-columns",
      storage: "local",
      builtin: "isp",
      format: "raw",
    },
    networkDrawerSize: {
      key: "nodelux-nq-drawer",
      storage: "local",
      builtin: "auto",
      format: "raw",
    },
    networkSelection: {
      key: null,
      storage: null,
      builtin: {
        columns: null,
        targetIds: null,
        soloTargetId: null,
      },
      format: "json",
    },
    nodeNetworkGranularity: {
      key: "networkQuality.granularityPreference",
      storage: "local",
      builtin: "default",
      format: "raw",
      legacyKeys: ["networkQuality.granularityMode", "statNetworkQuality.granularityMode"],
    },
    nodeNetworkConnectNulls: {
      key: "networkQuality.connectNulls",
      storage: "local",
      builtin: true,
      format: "01",
    },
    nodeNetworkBandMode: {
      key: "networkQuality.bandMode",
      storage: "local",
      builtin: "steady",
      format: "raw",
    },
    nodeTab: {
      key: null,
      storage: "session",
      builtin: "status",
      format: "raw",
    },
    appearance: {
      key: null,
      storage: "local",
      builtin: {},
      format: "json",
    },
    colorMode: {
      key: COLOR_MODE_KEY,
      storage: "local",
      builtin: "system",
      format: "raw",
    },
  });
  function deviceDefinition(e, t = {}) {
    let r = me[e];
    if (r) {
      switch (e) {
        case "nodeTab":
          return {
            ...r,
            key: `unified-tab:${t.pathname}:stat`,
          };
        case "appearance":
          return {
            ...r,
            key: `nodelux_guest_ui_${(t.hostname || "").replace(/\./g, "_")}_${t.port || "80"}`,
          };
        default:
          return r;
      }
    }
    return null;
  }
  B.exports = {
    deviceDefinition,
    MAX_VALUE_BYTES,
    LAYERS: z,
    definition,
    keys,
    allows,
    normalize: T,
    builtin: builtinPref,
    siteValue,
    siteValues,
    resolve,
  };
});
function readJsonScript(e) {
  let t = document.getElementById(e);
  if (!t || !t.textContent) {
    return null;
  }
  try {
    return JSON.parse(t.textContent);
  } catch {
    return null;
  }
}
export { readJsonScript };
function readBootstrap() {
  let e = readJsonScript("ds-bootstrap");
  if (e && e.v === 1) {
    return e;
  }
  return null;
}
function resolveMode(savedMode, defaultMode, systemDark) {
  let preference = savedMode ?? defaultMode;
  return {
    preference,
    mode: preference === "dark" || (preference === "system" && systemDark) ? "dark" : "light",
  };
}
export { resolveMode };
const COLOR_PRESETS = [
  {
    id: "vercel-black",
    label: "Vercel 纯黑",
    brandColor: "#3b82f6",
    surfaceColor: "#ffffff",
    surfaceColorDark: "#0a0a0a",
  },
  {
    id: "graphite-gray",
    label: "石墨深灰",
    brandColor: "#8b949e",
    surfaceColor: "#f4f4f5",
    surfaceColorDark: "#171717",
  },
  {
    id: "classic-blue-black",
    label: "经典蓝黑",
    brandColor: "#3b82f6",
    surfaceColor: "#f8fafc",
    surfaceColorDark: "#0f172a",
  },
  {
    id: "warm-black",
    label: "暖黑",
    brandColor: "#f59e0b",
    surfaceColor: "#faf7f2",
    surfaceColorDark: "#1a1210",
  },
  {
    id: "cool-black",
    label: "冷黑",
    brandColor: "#06b6d4",
    surfaceColor: "#f3f8fb",
    surfaceColorDark: "#0b1820",
  },
];
function findPreset(e) {
  return COLOR_PRESETS.find((t) => t.id === e) ?? null;
}
function normalizeHex(dominantColor) {
  let t = String(dominantColor ?? "").trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t)) {
    if (t.length === 4) {
      return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toLowerCase();
    }
    return t.toLowerCase();
  }
  return "";
}
function devicePref(e, t, r, n) {
  let o = r ? e.device.mobile : e.device.desktop;
  let i =
    (t
      ? [o.nightUrl, e.nightUrl, o.dayUrl, e.dayUrl, e.url]
      : [o.dayUrl, e.dayUrl, e.url, o.nightUrl, e.nightUrl]
    )
      .map((f) => {
        if (typeof f === "string") {
          return f.trim();
        }
        return "";
      })
      .find(Boolean) ?? "";
  if (!i) {
    return null;
  }
  let a = safeImageUrl(i, e, t, n);
  let c = typeof e.url === "string" ? e.url.trim() : "";
  if (c && c !== i) {
    a.fallback = {
      ...safeImageUrl(c, e, t, n),
      prewarm: false,
    };
  }
  return a;
}
function safeImageUrl(url, t, r, n) {
  let o = url.startsWith("/") && !url.startsWith("//");
  if (!o) {
    try {
      o = new URL(url, n).origin === n;
    } catch {
      o = false;
    }
  }
  let daylight = false;
  let i = false;
  try {
    let f = new URL(url, n);
    daylight =
      f.origin === n &&
      /^\/(?:bgsvg\/day-(?:aurora|stream|arch)|assets\/bgsvg\/day-(?:aurora|stream|arch)\.[a-f\d]+)\.svg$/.test(
        f.pathname,
      );
    i =
      f.origin === n &&
      /^\/(?:bgsvg\/(?:day|night)-arch|assets\/bgsvg\/(?:day|night)-arch\.[a-f\d]+)\.svg$/.test(f.pathname);
  } catch {}
  let brightness = daylight ? 1 : Number.isFinite(t.brightness) ? t.brightness / 100 : 1;
  let c = i ? 4 : t.blur.enabled && t.blur.amount > 0 ? t.blur.amount : 0;
  return {
    url,
    video: /\.(mp4|webm|ogg)(\?.*)?$/i.test(url),
    random: t.sourceMode === "random-api",
    prewarm: t.sourceMode !== "random-api" && o && !url.startsWith("/api/wallpaper-proxy?"),
    fixed: t.fixed,
    size: t.size === "repeat" ? "auto" : t.size === "contain" ? "contain" : "cover",
    repeat: t.size === "repeat" ? "repeat" : "no-repeat",
    filter: `brightness(${brightness}) blur(${c}px)`,
    dominant: normalizeHex(t.dominantColor) || (r ? "#000000" : "#f8fafc"),
    brightness,
    daylight,
  };
}
function createStore(e, t = {}) {
  let r = e;
  let n = 0;
  let o = false;
  let l = false;
  let i = () => {
    for (let s of [...seen]) {
      if (seen.has(s)) {
        _(s);
      }
    }
  };
  let seen = new Set();
  let c = null;
  let d;
  let f;
  let C = t.equal ?? Object.is;
  let set = (s) => {
    if (!C(r, s)) {
      r = s;
      n++;
      if (o) {
        if (!l) {
          l = true;
          queueMicrotask(() => {
            l = false;
            i();
          });
        }
      } else {
        i();
      }
    }
  };
  function _(s) {
    if (s.revision !== n && ((s.revision = n), !(s.delivered && C(s.last, r)))) {
      s.last = r;
      s.delivered = true;
      try {
        s.fn(r, s.cancel);
      } catch (error) {
        console.error("[NodeluxTheme] subscriber", error);
      }
    }
  }
  let b = () => {
    clearTimeout(f);
    f = undefined;
    let s = c;
    c = null;
    s?.abort();
    let u = d;
    d = undefined;
    u?.();
  };
  let y = () => {
    let s = !!t.pauseWhenHidden && document.hidden;
    if (!seen.size || (s && (!c || !t.hiddenGraceMs))) {
      b();
      return;
    }
    if (s) {
      f ??= setTimeout(() => {
        f = undefined;
        if (document.hidden) {
          b();
        }
      }, t.hiddenGraceMs);
      return;
    }
    clearTimeout(f);
    f = undefined;
    if (c || !t.start) {
      return;
    }
    let abortController = new AbortController();
    c = abortController;
    try {
      o = true;
      let m = t.start({
        signal: abortController.signal,
        emit: (P) => {
          if (c === abortController && !abortController.signal.aborted) {
            set(P);
          }
        },
      });
      if (c === abortController) {
        d = m || undefined;
      } else {
        m?.();
      }
    } catch (error) {
      b();
      throw error;
    } finally {
      o = false;
    }
  };
  return {
    get: () => r,
    set,
    subscribe(fn) {
      let u = {
        fn,
        revision: -1,
        delivered: false,
        cancel: () => {
          seen.delete(u);
          if (!seen.size) {
            document.removeEventListener("visibilitychange", y);
            b();
          }
        },
      };
      seen.add(u);
      if (seen.size === 1 && t.pauseWhenHidden) {
        document.addEventListener("visibilitychange", y);
      }
      _(u);
      try {
        y();
      } catch (error) {
        seen.delete(u);
        if (!seen.size) {
          document.removeEventListener("visibilitychange", y);
        }
        throw error;
      }
      return u.cancel;
    },
  };
}
const preferencesModule = asModule(preferencesLib());
const sortModule = asModule(sortLib());
const Preferences = preferencesModule.default;
export { Preferences };
const SortOptions = sortModule.default;
const prefKey = (e) => Preferences.deviceDefinition(e, typeof location === "undefined" ? {} : location);
export { prefKey };
const HOME_VIEW_KEY = Preferences.deviceDefinition("homeView").key;
function homeViewFor(e) {
  if (e.views) {
    if (typeof navigator !== "undefined" && /Mobile|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      return e.views.mobile;
    }
    return e.views.desktop;
  }
  return e.view;
}
const THEMED_STAT_TABS = ["terminal", "manual-diagnosis"];
function isThemedStatPage(e) {
  if (
    !/^\/stats\/[^/]+\/?$/.test(e.pathname) ||
    e.searchParams.get("nlx_theme") === "off" ||
    !THEMED_STAT_TABS.includes(e.hash.slice(1).split("/")[0] ?? "")
  ) {
    return null;
  }
  let t = new URL(e.href);
  t.searchParams.set("nlx_theme", "off");
  return t.href;
}
export { isThemedStatPage };
function isShareLink(e, t) {
  return e.page === "stat" && !!t.searchParams.get("share_token")?.trim();
}
function decodeSid(e) {
  try {
    let n = decodeURIComponent(e);
    if (n && !n.includes("/")) {
      return n;
    }
    return null;
  } catch {
    return null;
  }
}
function pageOfPath(pathname) {
  let t = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (t === "/") {
    return {
      page: "home",
    };
  }
  if (t === "/access/passphrase") {
    return {
      page: "passphrase",
    };
  }
  if (t === "/service-status") {
    return {
      page: "service-status",
    };
  }
  if (t === "/network-quality") {
    return {
      page: "network-quality",
    };
  }
  let r = /^\/service-status\/services\/([^/]+)$/.exec(t);
  if (r) {
    let n = decodeSid(r[1]);
    if (n) {
      return {
        page: "service-detail",
        key: n,
      };
    }
    return null;
  }
  r = /^\/stats\/([^/]+)$/.exec(t);
  if (r) {
    let sid = decodeSid(r[1]);
    if (sid) {
      return {
        page: "stat",
        sid,
      };
    }
    return null;
  }
  return null;
}
function cleanUrl(e) {
  let t = pageOfPath(e.pathname);
  let r = new URL(e);
  for (let a of [...r.searchParams.keys()]) {
    if (/token|secret|password|api_?key|authorization/i.test(a)) {
      r.searchParams.delete(a);
    }
  }
  let query = {};
  for (let a of ["range", "view", "status", "expiry", "region", "group", "target"]) {
    let u = r.searchParams.get(a);
    if (u !== null) {
      Object.assign(query, {
        [a]: u,
      });
    }
  }
  let params = Object.keys(query).length
    ? {
        query,
      }
    : {};
  let l = r.hash.slice(1).split("/")[0];
  if (["status", "overview", "ip-info", "network-quality", "mtr-monitor"].includes(l ?? "")) {
    params.tab = l === "status" ? "overview" : l;
  }
  if (t?.page === "stat") {
    return {
      url: r.href,
      page: "node",
      params: {
        ...params,
        sid: t.sid,
      },
    };
  }
  if (t?.page === "home" || t?.page === "network-quality" || t?.page === "service-status") {
    return {
      url: r.href,
      page: t.page,
      params,
    };
  }
  if (t?.page === "service-detail") {
    return {
      url: r.href,
      page: "service-status",
      params: {
        ...params,
        key: t.key,
      },
    };
  }
  return {
    url: r.href,
    page: "other",
    params: {},
  };
}
function matchPage(e, t, r) {
  let n = cleanUrl(e);
  let o = pageOfPath(e.pathname);
  return (
    e.origin === r &&
    n.page !== "other" &&
    t.includes(n.page) &&
    e.searchParams.get("nlx_theme") !== "off" &&
    !(o && isShareLink(o, e)) &&
    !isThemedStatPage(e)
  );
}
const colorModeModule = asModule(colorModeLib());
const COLOR_MODE_KEY = colorModeModule.default.COLOR_MODE_KEY;
export { COLOR_MODE_KEY };
function readColorMode() {
  try {
    let e = localStorage.getItem(COLOR_MODE_KEY);
    if (e === "light" || e === "dark" || e === "system") {
      return e;
    }
    return null;
  } catch {
    return null;
  }
}
function saveColorMode(e) {
  try {
    localStorage.setItem(COLOR_MODE_KEY, e);
  } catch {}
}
const GUEST_PREFS_EVENT = "ds:guest-prefs-changed";
export { GUEST_PREFS_EVENT };
function appearanceKey() {
  return prefKey("appearance").key;
}
function readGuestAppearance(e) {
  if (e) {
    return {};
  }
  try {
    let t = localStorage.getItem(appearanceKey());
    let n = t ? JSON.parse(t) : null;
    if (!n || typeof n !== "object" || Array.isArray(n)) {
      return {};
    }
    let a = n;
    let o = {};
    if (typeof a.brandingPresetId === "string") {
      o.brandingPresetId = a.brandingPresetId;
    }
    if (typeof a.glass === "boolean") {
      o.glass = a.glass;
    }
    if (a.wallpaperOff === true || a.wallpaperOff === false) {
      o.wallpaperOff = a.wallpaperOff;
    }
    if (a.customCssOff === true || a.customCssOff === false) {
      o.customCssOff = a.customCssOff;
    }
    return o;
  } catch {
    return {};
  }
}
function setGuestAppearance(e, t) {
  try {
    let n = appearanceKey();
    let a = localStorage.getItem(n);
    let o = a ? JSON.parse(a) : {};
    if (t === undefined) {
      delete o[e];
    } else {
      o[e] = t;
    }
    if (Object.keys(o).length) {
      localStorage.setItem(n, JSON.stringify(o));
    } else {
      localStorage.removeItem(n);
    }
  } catch {}
  document.dispatchEvent(new CustomEvent(GUEST_PREFS_EVENT));
}
function clearGuestAppearance() {
  try {
    localStorage.removeItem(appearanceKey());
  } catch {}
  document.dispatchEvent(new CustomEvent(GUEST_PREFS_EVENT));
}
export {
  readBootstrap,
  COLOR_PRESETS,
  findPreset,
  devicePref,
  createStore,
  SortOptions,
  homeViewFor,
  cleanUrl,
  matchPage,
  readColorMode,
  saveColorMode,
  readGuestAppearance,
  setGuestAppearance,
  clearGuestAppearance,
};
