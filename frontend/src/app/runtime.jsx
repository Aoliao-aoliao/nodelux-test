import { requestErrors, fetchJSON, describeRequestError } from "./http";
import {
  useState,
  useSyncExternalStore,
  Component,
  useRef,
  useEffect,
  Fragment,
} from "react";
import { saveThemeCache, toast } from "./ui-core";
import { Icon } from "./Icon";
const LOGO_WHITE_URL = "/_nlx/assets/logo-white-DTkQ4Bpl-n2.svg";
const LOGO_BLACK_URL = "/_nlx/assets/logo-black-DEiHt-yQ-n2.svg";
async function defaultFetchJSON(e, t = {}) {
  const headers = new Headers(t.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (typeof t.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const method = String(t.method || "GET").toUpperCase();
  let r;
  try {
    r = await fetch(e, {
      credentials: "same-origin",
      ...t,
      headers,
    });
  } catch (error) {
    throw requestErrors.annotate(error, {
      method,
    });
  }
  if (!r.ok) {
    let payload = null;
    try {
      payload = await r.clone().json();
    } catch {}
    const s = new Error(`请求失败：${r.status}`);
    Object.assign(s, {
      status: r.status,
      payload,
    });
    throw requestErrors.annotate(s, {
      method,
      status: r.status,
      payload,
    });
  }
  return await r.json();
}
function defaultWsUrl(e) {
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${e}`;
}
let fetchJsonImpl = defaultFetchJSON;
let wsUrlImpl = defaultWsUrl;
let wsTicketImpl = null;
let statsChannelImpl = null;
function configureRuntime(e) {
  if (e.fetchJSON) {
    fetchJsonImpl = e.fetchJSON;
  }
  if (e.wsUrl) {
    wsUrlImpl = e.wsUrl;
  }
  if (e.wsTicket) {
    wsTicketImpl = e.wsTicket;
  }
  if (e.statsChannel) {
    statsChannelImpl = e.statsChannel;
  }
}
const getStatsChannel = () => statsChannelImpl;
const getWsTicketFn = () => wsTicketImpl;
const runtimeFetchJSON = (e, t) => fetchJsonImpl(e, t);
const runtimeWsUrl = (e) => wsUrlImpl(e);
const CHUNK_RELOAD_KEY = "ds:chunk-reload:v1";
const CHUNK_RELOAD_WINDOW = 15000;
const CHUNK_RELOAD_GAP = 5000;
const STALE_CHUNK_RE =
  /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|failed to load module script|unable to preload css|loading chunk\b|chunkloaderror|outdated optimize dep/i;
let lastChunkReload = 0;
function isStaleChunkError(e) {
  if (!e) {
    return false;
  }
  if (typeof e === "string") {
    return STALE_CHUNK_RE.test(e);
  }
  if (typeof e === "object") {
    const t = e;
    if (
      t.name === "ChunkLoadError" ||
      (typeof t.message === "string" && STALE_CHUNK_RE.test(t.message))
    ) {
      return true;
    }
  }
  return false;
}
// 正在离开这个页面时，没下完的脚本会被浏览器掐断，和「更新后旧脚本没了」分不出来；
// 这时重新打开当前网址，会把人拉回刚点走的页面
let leavingAt = 0;
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    leavingAt = Date.now();
  });
  window.addEventListener("pagehide", () => {
    leavingAt = Infinity;
  });
  window.addEventListener("pageshow", () => {
    leavingAt = 0;
  });
}
function pageLeaving() {
  return leavingAt > 0 && Date.now() - leavingAt < 15000; // 点的是下载链接时页面还在，过一会照常
}
function reloadForStaleChunk(e = {}) {
  if (pageLeaving()) {
    return false;
  }
  if (typeof location === "undefined" && !e.targetUrl) {
    return false;
  }
  const t =
    e.storage !== undefined
      ? e.storage
      : typeof sessionStorage !== "undefined"
        ? sessionStorage
        : null;
  if (!t) {
    return false;
  }
  const n = e.targetUrl ?? location.href;
  let target;
  try {
    const s = new URL(
      n,
      typeof location !== "undefined" ? location.href : "http://localhost",
    );
    target = s.pathname + s.search;
  } catch {
    target =
      typeof location !== "undefined" ? location.pathname + location.search : n;
  }
  const at_1 = e.now ?? Date.now();
  try {
    const s = t.getItem(CHUNK_RELOAD_KEY);
    if (s) {
      const i = JSON.parse(s);
      if (
        i &&
        i.target === target &&
        typeof i.at === "number" &&
        at_1 - i.at >= 0 &&
        at_1 - i.at < CHUNK_RELOAD_WINDOW
      ) {
        return false;
      }
    }
    t.setItem(
      CHUNK_RELOAD_KEY,
      JSON.stringify({
        target,
        at: at_1,
      }),
    );
  } catch {
    return false;
  }
  (e.navigate ?? ((s) => location.assign(s)))(n);
  return true;
}
let chunkGuardStarted = false;
function watchStaleChunks(e = () => reloadForStaleChunk()) {
  if (typeof window === "undefined") {
    return () => {};
  }
  const t = (n) => {
    if (!(lastChunkReload > 0)) {
      if (e()) {
        n.preventDefault();
      }
    }
  };
  window.addEventListener("vite:preloadError", t);
  return () => {
    window.removeEventListener("vite:preloadError", t);
  };
}
function startChunkReloadGuard() {
  if (!chunkGuardStarted) {
    chunkGuardStarted = true;
    watchStaleChunks();
  }
}
function createLazyComponent({
  load,
  extractComponent,
  recoverAuth,
  onAuthInvalid,
  reloadOnStaleChunk = () => reloadForStaleChunk(),
}) {
  let s = null;
  let i = null;
  let c = 0;
  let f = 0;
  let u = null;
  async function d() {
    lastChunkReload += 1;
    try {
      return await load();
    } finally {
      lastChunkReload -= 1;
    }
  }
  function x(passive) {
    if (s) {
      return Promise.resolve(s);
    }
    const m = {};
    const y = () => {
      if (i?.promise === m.promise) {
        i = null;
      }
    };
    const promise = (async () => {
      try {
        const v = await d();
        s = v;
        y();
        return v;
      } catch (error) {
        if (!isStaleChunkError(error)) {
          y();
          throw error;
        }
        let te = error;
        if (recoverAuth && Date.now() - c >= CHUNK_RELOAD_GAP) {
          const ne = await recoverAuth();
          if (ne === "invalid") {
            y();
            if (!passive && onAuthInvalid) {
              onAuthInvalid();
              return new Promise(() => {});
            }
            throw error;
          }
          if (ne === "recovered") {
            c = Date.now();
            try {
              const A = await d();
              s = A;
              y();
              return A;
            } catch (err) {
              te = err;
              if (!isStaleChunkError(err)) {
                y();
                throw err;
              }
            }
          }
        }
        y();
        if (!passive && reloadOnStaleChunk()) {
          return new Promise(() => {});
        }
        throw te;
      }
    })();
    m.promise = promise;
    i = {
      promise,
      passive,
    };
    return promise;
  }
  const ee = () => {
    if (s) {
      return Promise.resolve(s);
    }
    if (i) {
      return i.promise;
    }
    return x(true);
  };
  async function T() {
    if (s) {
      return s;
    }
    if (i) {
      const h = i;
      try {
        return await h.promise;
      } catch (error) {
        if (s) {
          return s;
        }
        if (!h.passive) {
          throw error;
        }
      }
    }
    return x(false);
  }
  function CB(h) {
    if (s) {
      const CW = extractComponent(s);
      return <CW {...h} />;
    }
    if (u) {
      const { error, token } = u;
      u = null;
      if (token === f) {
        throw error;
      }
    }
    const token = ++f;
    throw T().then(
      () => {},
      (error) => {
        if (token === f) {
          u = {
            error,
            token,
          };
          Promise.resolve()
            .then(() => Promise.resolve())
            .then(() => {
              if (u?.token === token) {
                u = null;
              }
            });
        }
      },
    );
  }
  function L(h) {
    const [CM] = useState(() => {
      if (s) {
        return extractComponent(s);
      }
      return null;
    });
    if (CM) {
      return <CM {...h} />;
    }
    return <CB {...h} />;
  }
  L.preload = ee;
  L.getLoaded = () => s;
  return L;
}
const CLASSIC_SCROLLBAR_CLASS = "ds-scrollbar-classic";
const SCROLLING_CLASS = "is-scrolling";
const SCROLL_IDLE_MS = 700;
function hasClassicScrollbars() {
  const divElement = document.createElement("div");
  divElement.style.cssText =
    "position:absolute;top:-200px;width:100px;height:100px;overflow:scroll";
  document.documentElement.appendChild(divElement);
  const t = divElement.offsetWidth - divElement.clientWidth;
  divElement.remove();
  return t > 0;
}
function initScrollbars() {
  document.documentElement.classList.toggle(
    CLASSIC_SCROLLBAR_CLASS,
    hasClassicScrollbars(),
  );
  const weakMap = new WeakMap();
  document.addEventListener(
    "scroll",
    (t) => {
      const n = t.target === document ? document.documentElement : t.target;
      if (n instanceof Element) {
        n.classList.add(SCROLLING_CLASS);
        window.clearTimeout(weakMap.get(n));
        weakMap.set(
          n,
          window.setTimeout(
            () => n.classList.remove(SCROLLING_CLASS),
            SCROLL_IDLE_MS,
          ),
        );
      }
    },
    {
      capture: true,
      passive: true,
    },
  );
}
const THEME_VARS_KEY = "dsThemeVars";
const THEME_MUTE_ATTR = "data-ds-theme-mute";
const NO_TRANSITION_CSS = "*,*::before,*::after{transition:none!important}";
const CUSTOM_CSS_ID = "ds-custom-css";
let muteStyle = null;
let unmuteFrame = null;
let unmuteFrame2 = null;
let unmuteTimer = null;
function cancelUnmute() {
  if (unmuteFrame !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(unmuteFrame);
  }
  if (unmuteFrame2 !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(unmuteFrame2);
  }
  if (unmuteTimer !== null) {
    clearTimeout(unmuteTimer);
  }
  unmuteFrame = null;
  unmuteFrame2 = null;
  unmuteTimer = null;
  if (muteStyle) {
    typeof document !== "undefined" && document.documentElement.offsetHeight;
    muteStyle.remove();
    muteStyle = null;
  }
}
function muteTransitions() {
  if (!(typeof document === "undefined" || !document.head)) {
    if (unmuteFrame !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(unmuteFrame);
    }
    if (unmuteFrame2 !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(unmuteFrame2);
    }
    if (unmuteTimer !== null) {
      clearTimeout(unmuteTimer);
    }
    unmuteFrame = null;
    unmuteFrame2 = null;
    if (!muteStyle || !muteStyle.isConnected) {
      muteStyle = document.head.querySelector(`style[${THEME_MUTE_ATTR}]`);
      if (!muteStyle) {
        muteStyle = document.createElement("style");
        muteStyle.setAttribute(THEME_MUTE_ATTR, "");
        muteStyle.textContent = NO_TRANSITION_CSS;
        document.head.appendChild(muteStyle);
      }
    }
    if (typeof requestAnimationFrame === "function") {
      unmuteFrame = requestAnimationFrame(() => {
        unmuteFrame = null;
        unmuteFrame2 = requestAnimationFrame(() => {
          unmuteFrame2 = null;
          cancelUnmute();
        });
      });
    }
    unmuteTimer = setTimeout(cancelUnmute, 80);
  }
}
function applyThemeState(state, t = document.documentElement) {
  if (
    t.dataset.dsThemeReady === "1" &&
    typeof document !== "undefined" &&
    t === document.documentElement &&
    (t.classList.contains("dark") !== state.dark ||
      Object.entries(state.vars).some(
        ([a, r]) => t.style.getPropertyValue(a) !== r,
      ))
  ) {
    muteTransitions();
  }
  applyThemeVars(state, t);
}
function applyThemeVars(e, t = document.documentElement) {
  const n = (t.dataset[THEME_VARS_KEY] ?? "").split(",").filter(Boolean);
  t.classList.toggle("dark", e.dark);
  t.style.colorScheme = e.dark ? "dark" : "light";
  t.dataset.glass = e.glass ? "on" : "off";
  const a = {
    ...e.vars,
  };
  const e_wallpaper = e.wallpaper;
  if (e_wallpaper) {
    a["--wallpaper-dominant"] = e_wallpaper.dominant;
    if (!e_wallpaper.video) {
      a["--wallpaper-size"] = e_wallpaper.size;
      a["--wallpaper-repeat"] = e_wallpaper.repeat;
      a["--wallpaper-filter"] = e_wallpaper.filter;
      a["--wallpaper-position"] = e_wallpaper.fixed ? "fixed" : "absolute";
      a["--wallpaper-height"] = e_wallpaper.fixed
        ? typeof CSS !== "undefined" && CSS.supports?.("height", "100lvh")
          ? "100lvh"
          : "100vh"
        : "100%";
    }
    if (e_wallpaper.prewarm && !e_wallpaper.video) {
      a["--wallpaper-image"] =
        `url("${e_wallpaper.url.replace(/["\\]/g, "\\$&")}")`;
      t.dataset.wallpaper = "image";
    } else {
      delete t.dataset.wallpaper;
    }
  } else {
    delete t.dataset.wallpaper;
  }
  for (const o of n) {
    if (!(o in a)) {
      t.style.removeProperty(o);
    }
  }
  for (const [o, s] of Object.entries(a)) {
    t.style.setProperty(o, s);
  }
  t.dataset[THEME_VARS_KEY] = Object.keys(a).join(",");
  t.dataset.dsThemeReady = "1";
}
function applyCustomCss(customCss, t) {
  let n = document.getElementById(CUSTOM_CSS_ID);
  if (!customCss) {
    if (n) {
      n.disabled = true;
    }
    return;
  }
  if (!n) {
    n = document.createElement("style");
    n.id = CUSTOM_CSS_ID;
    n.textContent = customCss;
    document.body.appendChild(n);
  }
  n.disabled = !t;
}
const DARK_DIM = 0.86;
const MAX_BRIGHTNESS = 1.6;
const DEFAULT_BRIGHTNESS = 1.2;
const WALLPAPER_LUMA_KEY = "ds_wallpaper_luma";
const LUMA_SAMPLE = 8;
const LUMA_GRID = 16;
function wallpaperBrightness(e, brightness, lightOpacity) {
  if (e === null) {
    return DEFAULT_BRIGHTNESS;
  }
  if (lightOpacity >= DARK_DIM) {
    return 1;
  }
  const a = e * brightness;
  if (!(a > 0)) {
    return MAX_BRIGHTNESS;
  }
  const r = (DARK_DIM - lightOpacity) / (1 - lightOpacity) / a;
  return Math.round(Math.min(MAX_BRIGHTNESS, Math.max(1, r)) * 100) / 100;
}
const isUnit = (e) => typeof e === "number" && e >= 0 && e <= 1;
function readLumaCache() {
  try {
    const e = JSON.parse(localStorage.getItem(WALLPAPER_LUMA_KEY) || "{}");
    if (!e || typeof e !== "object" || Array.isArray(e)) {
      return {};
    }
    return Object.fromEntries(Object.entries(e).filter(([, t]) => isUnit(t)));
  } catch {
    return {};
  }
}
function dropLumaCache(e, t) {
  try {
    const n = readLumaCache();
    delete n[e];
    n[e] = t;
    const a = Object.keys(n);
    for (const r of a.slice(0, Math.max(0, a.length - LUMA_SAMPLE))) {
      delete n[r];
    }
    localStorage.setItem(WALLPAPER_LUMA_KEY, JSON.stringify(n));
  } catch {}
}
async function measureLuma(src) {
  try {
    const t = new Image();
    t.decoding = "async";
    t.src = src;
    await t.decode();
    let n = t;
    let a = null;
    try {
      a = await createImageBitmap(t, {
        resizeWidth: LUMA_GRID,
        resizeHeight: LUMA_GRID,
        resizeQuality: "low",
      });
      n = a;
    } catch {}
    const r = document.createElement("canvas");
    r.width = r.height = LUMA_GRID;
    const o = r.getContext("2d", {
      willReadFrequently: true,
    });
    if (!o) {
      return null;
    }
    o.drawImage(n, 0, 0, LUMA_GRID, LUMA_GRID);
    a?.close();
    const s = o.getImageData(0, 0, LUMA_GRID, LUMA_GRID).data;
    let i = 0;
    for (let c = 0; c < s.length; c += 4) {
      i += 0.2126 * s[c] + 0.7152 * s[c + 1] + 0.0722 * s[c + 2];
    }
    return Math.round((i / (LUMA_GRID * LUMA_GRID) / 255) * 1000) / 1000;
  } catch {
    return null;
  }
}
const colorModeModule = {
  exports: {},
};
colorModeModule.exports = {
  COLOR_MODE_KEY: "theme_mode",
};
const De_exports = colorModeModule.exports;
const homeSortModule = {
  exports: {},
};
const SORT_OPTIONS = Object.freeze(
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
const SORT_TYPES_1 = Object.freeze(SORT_OPTIONS.map((e) => e.type));
function sortLabel(e) {
  const t = SORT_OPTIONS.find((n) => n.type === e);
  if (t) {
    return t.label;
  }
  return "";
}
homeSortModule.exports = {
  SORT_OPTIONS,
  SORT_TYPES: SORT_TYPES_1,
  sortLabel,
};
const _e_exports = homeSortModule.exports;
const prefsModule = {
  exports: {},
};
const { COLOR_MODE_KEY } = De_exports;
const { SORT_TYPES } = _e_exports;
const MAX_VALUE_BYTES = 4096;
const PREF_SCOPES = Object.freeze(["site", "account", "device"]);
const isPlainObject = (e) => !!e && typeof e === "object" && !Array.isArray(e);
function normalizeSort(e) {
  if (
    !isPlainObject(e) ||
    !SORT_TYPES.includes(e.type) ||
    (e.direction !== "asc" && e.direction !== "desc")
  ) {
    return null;
  }
  return {
    type: e.type,
    direction: e.direction,
  };
}
const builtin = Object.freeze({
  status: "active",
  mainlineCelebrated: false,
  pausedUntil: null,
  dismissedAt: null,
  milestones: Object.freeze({
    viewedNetworkQuality: false,
  }),
});
function normalizeOnboarding(e) {
  if (
    !isPlainObject(e) ||
    !["active", "dismissed", "completed_dismissed"].includes(e.status) ||
    typeof e.mainlineCelebrated !== "boolean" ||
    typeof e.milestones?.viewedNetworkQuality !== "boolean"
  ) {
    return null;
  }
  for (const t of [e.pausedUntil, e.dismissedAt]) {
    if (
      t !== null &&
      (typeof t !== "string" || !Number.isFinite(Date.parse(t)))
    ) {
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
const PREF_DEFINITIONS = Object.freeze({
  "admin.onboarding": Object.freeze({
    label: "新手引导",
    layers: Object.freeze(["account"]),
    builtin,
    app: false,
    normalize: normalizeOnboarding,
  }),
  "home.sort": Object.freeze({
    label: "首页排序",
    layers: PREF_SCOPES,
    builtin: Object.freeze({
      type: "default",
      direction: "desc",
    }),
    sitePath: Object.freeze(["viewSettings", "defaultSort"]),
    app: true,
    normalize: normalizeSort,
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
  if (Object.prototype.hasOwnProperty.call(PREF_DEFINITIONS, e)) {
    return PREF_DEFINITIONS[e];
  }
  return null;
}
function keys(e) {
  return Object.keys(PREF_DEFINITIONS).filter(
    (t) => !e || e(PREF_DEFINITIONS[t], t),
  );
}
function allows(e, t) {
  const n = definition(e);
  return !!n && n.layers.includes(t);
}
function fitsValueLimit(e) {
  try {
    const t = JSON.stringify(e);
    return typeof t === "string" && t.length <= MAX_VALUE_BYTES;
  } catch {
    return false;
  }
}
function normalizePref(e, t) {
  const n = definition(e);
  if (!n || t === undefined || t === null) {
    return null;
  }
  const a = n.normalize(t);
  if (a !== null && fitsValueLimit(a)) {
    return a;
  }
  return null;
}
function builtin_1(e) {
  const t = definition(e);
  if (t) {
    return JSON.parse(JSON.stringify(t.builtin));
  }
  return null;
}
function siteValue(e, t) {
  const n = definition(e);
  if (!n || !n.sitePath) {
    return null;
  }
  let a = t;
  for (const r of n.sitePath) {
    if (!isPlainObject(a)) {
      return null;
    }
    a = a[r];
  }
  return normalizePref(e, a);
}
function siteValues(e, t) {
  const n = {};
  for (const a of keys(
    (r, o) => r.layers.includes("site") && (!t || t(r, o)),
  )) {
    const r = siteValue(a, e);
    if (r !== null) {
      n[a] = r;
    }
  }
  return n;
}
function resolve(e, t, n) {
  const a = definition(e);
  if (!a) {
    return {
      value: null,
      source: "builtin",
    };
  }
  const r = isPlainObject(t) ? t : {};
  const o =
    isPlainObject(r.account) &&
    Object.prototype.hasOwnProperty.call(r.account, "value")
      ? r.account.value
      : r.account;
  const s = n && n.admin ? ["account", "device", "site"] : ["device", "site"];
  for (const source of s) {
    if (!a.layers.includes(source)) {
      continue;
    }
    const c = normalizePref(e, source === "account" ? o : r[source]);
    if (c !== null) {
      return {
        value: c,
        source,
      };
    }
  }
  return {
    value: builtin_1(e),
    source: "builtin",
  };
}
const STORAGE_KEYS = Object.freeze({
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
    builtin: builtin_1("home.sort"),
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
    legacyKeys: [
      "networkQuality.granularityMode",
      "statNetworkQuality.granularityMode",
    ],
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
  const n = STORAGE_KEYS[e];
  if (n) {
    switch (e) {
      case "nodeTab":
        return {
          ...n,
          key: `unified-tab:${t.pathname}:stat`,
        };
      case "appearance":
        return {
          ...n,
          key: `nodelux_guest_ui_${(t.hostname || "").replace(/\./g, "_")}_${t.port || "80"}`,
        };
      default:
        return n;
    }
  }
  return null;
}
prefsModule.exports = {
  deviceDefinition,
  MAX_VALUE_BYTES,
  LAYERS: PREF_SCOPES,
  definition,
  keys,
  allows,
  normalize: normalizePref,
  builtin: builtin_1,
  siteValue,
  siteValues,
  resolve,
};
const Ue_exports = prefsModule.exports;
const Preferences = Ue_exports;
const HomeSort = _e_exports;
const prefKey = (e) =>
  Preferences.deviceDefinition(
    e,
    typeof location === "undefined" ? {} : location,
  );
const Pe_COLOR_MODE_KEY = De_exports.COLOR_MODE_KEY;
function readColorMode() {
  try {
    const e = localStorage.getItem(Pe_COLOR_MODE_KEY);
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
    localStorage.setItem(Pe_COLOR_MODE_KEY, e);
  } catch {}
}
const GUEST_PREFS_EVENT = "ds:guest-prefs-changed";
function appearanceKey() {
  return prefKey("appearance").key;
}
function emptyAppearance(e) {
  if (e) {
    return {};
  }
  try {
    const t = localStorage.getItem(appearanceKey());
    const n = t ? JSON.parse(t) : null;
    if (!n || typeof n !== "object" || Array.isArray(n)) {
      return {};
    }
    const a = n;
    const r = {};
    if (typeof a.brandingPresetId === "string") {
      r.brandingPresetId = a.brandingPresetId;
    }
    if (typeof a.glass === "boolean") {
      r.glass = a.glass;
    }
    if (a.wallpaperOff === true || a.wallpaperOff === false) {
      r.wallpaperOff = a.wallpaperOff;
    }
    if (a.customCssOff === true || a.customCssOff === false) {
      r.customCssOff = a.customCssOff;
    }
    return r;
  } catch {
    return {};
  }
}
function readAppearance(e, t) {
  try {
    const n = appearanceKey();
    const a = localStorage.getItem(n);
    const r = a ? JSON.parse(a) : {};
    if (t === undefined) {
      delete r[e];
    } else {
      r[e] = t;
    }
    if (Object.keys(r).length) {
      localStorage.setItem(n, JSON.stringify(r));
    } else {
      localStorage.removeItem(n);
    }
  } catch {}
  document.dispatchEvent(new CustomEvent(GUEST_PREFS_EVENT));
}
function clearAppearance() {
  try {
    localStorage.removeItem(appearanceKey());
  } catch {}
  document.dispatchEvent(new CustomEvent(GUEST_PREFS_EVENT));
}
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
const SITE_DEFAULT = "__site_default__";
function findPreset(brandingPresetId) {
  return COLOR_PRESETS.find((t) => t.id === brandingPresetId) ?? null;
}
function resolveMode(savedMode, defaultMode, systemDark) {
  const preference = savedMode ?? defaultMode;
  return {
    preference,
    mode:
      preference === "dark" || (preference === "system" && systemDark)
        ? "dark"
        : "light",
  };
}
function normalizeHex(e) {
  const t = String(e ?? "").trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t)) {
    if (t.length === 4) {
      return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toLowerCase();
    }
    return t.toLowerCase();
  }
  return "";
}
function hexToRgb(e) {
  const t = normalizeHex(e);
  if (t) {
    return [
      parseInt(t.slice(1, 3), 16),
      parseInt(t.slice(3, 5), 16),
      parseInt(t.slice(5, 7), 16),
    ];
  }
  return null;
}
function rgbToHex(e) {
  return `#${e
    .map((t) =>
      Math.max(0, Math.min(255, Math.round(t)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
function rgbList(e) {
  return e.map((t) => Math.round(t)).join(", ");
}
function rgbToHsl([e, t, n]) {
  const a = e / 255;
  const r = t / 255;
  const o = n / 255;
  const s = Math.max(a, r, o);
  const i = Math.min(a, r, o);
  const c = (s + i) / 2;
  let f = 0;
  let u = 0;
  if (s !== i) {
    const d = s - i;
    u = c > 0.5 ? d / (2 - s - i) : d / (s + i);
    if (s === a) {
      f = (r - o) / d + (r < o ? 6 : 0);
    } else if (s === r) {
      f = (o - a) / d + 2;
    } else {
      f = (a - r) / d + 4;
    }
    f /= 6;
  }
  return {
    h: f * 360,
    s: u * 100,
    l: c * 100,
  };
}
function hueToRgb(e, t, n) {
  let a = n;
  if (a < 0) {
    a += 1;
  }
  if (a > 1) {
    a -= 1;
  }
  if (a < 1 / 6) {
    return e + (t - e) * 6 * a;
  }
  if (a < 1 / 2) {
    return t;
  }
  if (a < 2 / 3) {
    return e + (t - e) * (2 / 3 - a) * 6;
  }
  return e;
}
function hslToRgb({ h, s: s_1, l }) {
  const a = (((h % 360) + 360) % 360) / 360;
  const r = Math.max(0, Math.min(100, s_1)) / 100;
  const o = Math.max(0, Math.min(100, l)) / 100;
  if (r === 0) {
    return [o * 255, o * 255, o * 255];
  }
  const s = o < 0.5 ? o * (1 + r) : o + r - o * r;
  const i = 2 * o - s;
  return [
    hueToRgb(i, s, a + 1 / 3) * 255,
    hueToRgb(i, s, a) * 255,
    hueToRgb(i, s, a - 1 / 3) * 255,
  ];
}
const SURFACE_LIMITS = {
  light: {
    minL: 92,
    maxL: 100,
    maxS: 55,
  },
  dark: {
    minL: 4,
    maxL: 18,
    maxS: 50,
  },
};
function surfaceFor(e, t) {
  const n = hexToRgb(String(e ?? ""));
  if (!n) {
    return "";
  }
  const a = SURFACE_LIMITS[t];
  const r = rgbToHsl(n);
  r.l = Math.min(Math.max(r.l, a.minL), a.maxL);
  r.s = Math.min(r.s, a.maxS);
  return rgbToHex(hslToRgb(r));
}
function luminance(e) {
  const t = (a) => {
    const r = a / 255;
    if (r <= 0.04045) {
      return r / 12.92;
    }
    return ((r + 0.055) / 1.055) ** 2.4;
  };
  const n = 0.2126 * t(e[0]) + 0.7152 * t(e[1]) + 0.0722 * t(e[2]);
  if (n > 216 / 24389) {
    return 116 * Math.cbrt(n) - 16;
  }
  return (24389 / 27) * n;
}
function mixRgb(e, t, n) {
  const a = Math.max(0, Math.min(1, n));
  return [0, 1, 2].map((r) => e[r] * a + t[r] * (1 - a));
}
const DEFAULT_BRAND = "#3b82f6";
const DARK_BASE = [10, 10, 10];
const BLACK = [0, 0, 0];
const GLASS_ALPHA = 0.26;
const GLASS_BLUR = 0.7;
const GLASS_SAT = 1.5;
const SLATE = [15, 23, 42];
const TINT_ALPHA = 0.03;
function brandVars(e, t) {
  const n = {};
  const a = surfaceFor(e, "light");
  const r = hexToRgb(a);
  if (a && r) {
    n["--ds-surface"] = a;
    n["--ds-surface-rgb"] = rgbList(r);
    n["--ds-bg-light"] = rgbToHex(mixRgb(SLATE, r, TINT_ALPHA));
  }
  const o = hexToRgb(surfaceFor(t, "dark"));
  if (!r && !o) {
    return n;
  }
  const s = o ?? mixRgb(r, DARK_BASE, GLASS_ALPHA);
  const i = o ? mixRgb(o, BLACK, GLASS_BLUR) : BLACK;
  const c = luminance(s) - luminance(i) >= GLASS_SAT ? i : BLACK;
  n["--ds-surface-dark"] = rgbToHex(s);
  n["--ds-surface-dark-rgb"] = rgbList(s);
  n["--ds-bg-dark"] = rgbToHex(c);
  n["--ds-bg-dark-rgb"] = rgbList(c);
  return n;
}
function devicePref(e, t, n, a) {
  const r = n ? e.device.mobile : e.device.desktop;
  const s =
    (t
      ? [r.nightUrl, e.nightUrl, r.dayUrl, e.dayUrl, e.url]
      : [r.dayUrl, e.dayUrl, e.url, r.nightUrl, e.nightUrl]
    )
      .map((f) => {
        if (typeof f === "string") {
          return f.trim();
        }
        return "";
      })
      .find(Boolean) ?? "";
  if (!s) {
    return null;
  }
  const i = safeImageUrl(s, e, t, a);
  const c = typeof e.url === "string" ? e.url.trim() : "";
  if (c && c !== s) {
    i.fallback = {
      ...safeImageUrl(c, e, t, a),
      prewarm: false,
    };
  }
  return i;
}
function safeImageUrl(e, t, n, a) {
  let r = e.startsWith("/") && !e.startsWith("//");
  if (!r) {
    try {
      r = new URL(e, a).origin === a;
    } catch {
      r = false;
    }
  }
  let daylight = false;
  let s = false;
  try {
    const f = new URL(e, a);
    daylight =
      f.origin === a &&
      /^\/(?:bgsvg\/day-(?:aurora|stream|arch)|assets\/bgsvg\/day-(?:aurora|stream|arch)\.[a-f\d]+)\.svg$/.test(
        f.pathname,
      );
    s =
      f.origin === a &&
      /^\/(?:bgsvg\/(?:day|night)-arch|assets\/bgsvg\/(?:day|night)-arch\.[a-f\d]+)\.svg$/.test(
        f.pathname,
      );
  } catch {}
  const brightness = daylight
    ? 1
    : Number.isFinite(t.brightness)
      ? t.brightness / 100
      : 1;
  const c = s ? 4 : t.blur.enabled && t.blur.amount > 0 ? t.blur.amount : 0;
  return {
    url: e,
    video: /\.(mp4|webm|ogg)(\?.*)?$/i.test(e),
    random: t.sourceMode === "random-api",
    prewarm:
      t.sourceMode !== "random-api" &&
      r &&
      !e.startsWith("/api/wallpaper-proxy?"),
    fixed: t.fixed,
    size:
      t.size === "repeat" ? "auto" : t.size === "contain" ? "contain" : "cover",
    repeat: t.size === "repeat" ? "repeat" : "no-repeat",
    filter: `brightness(${brightness}) blur(${c}px)`,
    dominant: normalizeHex(t.dominantColor) || (n ? "#000000" : "#f8fafc"),
    brightness,
    daylight,
  };
}
function computeTheme(input, prefs, n, origin) {
  const r = resolveMode(n.savedMode, input.defaultMode, n.systemDark);
  const r_preference = r.preference;
  const dark = r.mode === "dark";
  const i =
    prefs.brandingPresetId && prefs.brandingPresetId !== SITE_DEFAULT
      ? findPreset(prefs.brandingPresetId)
      : null;
  const c = normalizeHex(i?.brandColor ?? input.brandColor);
  const vars = {
    "--ds-accent":
      (dark && normalizeHex(input.darkAccentOverride)) || c || DEFAULT_BRAND,
    ...brandVars(
      i?.surfaceColor ?? input.surfaceColor,
      i?.surfaceColorDark ?? input.surfaceColorDark,
    ),
  };
  if (dark && normalizeHex(input.darkAccentOverride)) {
    Object.assign(vars, {
      "--ds-bg-dark": "#050505",
      "--ds-bg-dark-rgb": "5, 5, 5",
      "--ds-surface-dark": "#12070a",
      "--ds-surface-dark-rgb": "18, 7, 10",
      "--border-color":
        "color-mix(in srgb, var(--accent-color) 42%, rgba(255, 255, 255, 0.05))",
    });
  }
  const e_glass = input.glass;
  const glass =
    !n.glassDisabledByUrl &&
    (typeof prefs.glass === "boolean" ? prefs.glass : e_glass.enabled);
  vars["--glass-blur"] = `${Math.max(0, e_glass.blur)}px`;
  vars["--glass-saturation"] = `${e_glass.saturation}%`;
  vars["--glass-light-opacity"] = String(e_glass.lightOpacity);
  vars["--glass-dark-opacity"] = String(e_glass.darkOpacity);
  const T = (
    typeof prefs.wallpaperOff === "boolean"
      ? !prefs.wallpaperOff
      : input.wallpaper.enabled
  )
    ? devicePref(input.wallpaper, dark, n.mobile, origin)
    : null;
  const wallpaper = T?.fallback && T.url === n.failedWallpaper ? T.fallback : T;
  let pendingLuma = null;
  if (
    !dark &&
    glass &&
    e_glass.dayAutoLift &&
    wallpaper &&
    !wallpaper.daylight
  ) {
    let m = DEFAULT_BRIGHTNESS;
    if (!wallpaper.video) {
      const y = n.wallpaperLuma?.[wallpaper.url];
      m = wallpaperBrightness(
        y ?? null,
        wallpaper.brightness,
        e_glass.lightOpacity,
      );
      if (y === undefined || wallpaper.random) {
        pendingLuma = wallpaper.url;
      }
    }
    if (m !== 1) {
      vars["--glass-brightness"] = String(m);
    }
  }
  const customCss =
    input.customCss && !input.customCssOff && prefs.customCssOff !== true
      ? input.customCss
      : null;
  return {
    mode: r_preference,
    dark,
    glass,
    vars,
    wallpaper,
    customCss,
    pendingLuma,
  };
}
const rootEl = () => document.documentElement;
const imageCache = new Map();
function sameOriginUrl(e) {
  try {
    const t = new URL(e, location.origin);
    if (t.origin === location.origin) {
      return t.toString();
    }
    if (t.protocol === "http:" || t.protocol === "https:") {
      return `/api/wallpaper-proxy?u=${encodeURIComponent(t.toString())}`;
    }
  } catch {}
  return e;
}
function preloadImage(url) {
  let t = imageCache.get(url);
  if (!t) {
    let n = url;
    try {
      const a = new URL(url, location.origin);
      n =
        a.origin === location.origin
          ? a.toString()
          : `/api/wallpaper-proxy?u=${encodeURIComponent(a.toString())}&mode=random-api`;
    } catch {}
    t = fetch(n, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then((a) => {
        if (!a.ok) {
          throw new Error(String(a.status));
        }
        return a.blob();
      })
      .then((a) => URL.createObjectURL(a));
    t.catch(() => imageCache.delete(url));
    imageCache.set(url, t);
  }
  return t;
}
function cssUrl(e) {
  return `url("${e.replace(/["\\]/g, "\\$&")}")`;
}
function saveDataMode() {
  const navigator_connection = navigator.connection;
  if (navigator_connection) {
    return (
      !!navigator_connection.saveData ||
      navigator_connection.effectiveType === "slow-2g" ||
      navigator_connection.effectiveType === "2g"
    );
  }
  return false;
}
function videoSource(url) {
  const src = sameOriginUrl(url);
  const n =
    /\.(3840x2160|2560x1440|1920x1080|1280x720|720p|1080p|4k)\.(mp4|webm|ogg)/i;
  if (src.includes("/api/wallpaper-proxy") || !n.test(src)) {
    return {
      src,
      poster: "",
    };
  }
  const navigator_connection = navigator.connection;
  const r = src.replace(n, ".$2");
  const poster = src.replace(n, "-poster.jpg");
  const s =
    navigator_connection?.effectiveType === "4g" &&
    (navigator_connection.downlink ?? 10) > 5;
  const i = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const c = navigator_connection?.saveData
    ? "720p"
    : s || !i
      ? "1080p"
      : "720p";
  return {
    src: r.replace(/\.(mp4|webm|ogg)$/i, `.${c}.$1`),
    poster,
  };
}
function setWallpaperImage(e) {
  rootEl().style.setProperty("--wallpaper-image", cssUrl(e));
  rootEl().dataset.wallpaper = "image";
}
function decodeImage(e) {
  const image = new Image();
  image.src = e;
  if (typeof image.decode === "function") {
    return image.decode();
  }
  return new Promise((resolvePromise, rejectPromise) => {
    image.onload = () => resolvePromise();
    image.onerror = () => rejectPromise(new Error("wallpaper load failed"));
  });
}
function applyWallpaperImage(e, t) {
  if (saveDataMode()) {
    rootEl().style.setProperty(
      "--wallpaper-image",
      "radial-gradient(circle at 18% 0%, color-mix(in srgb, var(--accent-color) 20%, transparent), transparent 34%), linear-gradient(180deg, var(--bg-color), var(--bg-color))",
    );
    rootEl().dataset.wallpaper = "image";
    return () => {
      rootEl().style.removeProperty("--wallpaper-image");
      delete rootEl().dataset.wallpaper;
    };
  }
  const { src, poster } = videoSource(e.url);
  const videoElement = document.createElement("video");
  videoElement.className = "ds-wallpaper-video";
  videoElement.muted = true;
  videoElement.loop = true;
  videoElement.playsInline = true;
  videoElement.setAttribute("aria-hidden", "true");
  videoElement.preload = "auto";
  if (poster) {
    videoElement.poster = poster;
  }
  videoElement.style.objectFit = e.size === "contain" ? "contain" : "cover";
  const o = /blur\((\d+(?:\.\d+)?)px\)/.exec(e.filter)?.[1];
  if (o && Number(o) > 0) {
    videoElement.style.filter = `blur(${o}px)`;
  }
  const s = () => {
    rootEl().dataset.wallpaper = "video";
  };
  const i = () => {
    if (rootEl().dataset.wallpaper === "video") {
      delete rootEl().dataset.wallpaper;
    }
    t?.();
  };
  videoElement.addEventListener("loadeddata", s, {
    once: true,
  });
  videoElement.addEventListener("error", i, {
    once: true,
  });
  videoElement.src = src;
  document.body.prepend(videoElement);
  const c = () => {
    if (document.hidden) {
      videoElement.pause();
    } else {
      videoElement.play().catch(() => {});
    }
  };
  document.addEventListener("visibilitychange", c);
  c();
  return () => {
    document.removeEventListener("visibilitychange", c);
    videoElement.removeEventListener("loadeddata", s);
    videoElement.removeEventListener("error", i);
    videoElement.pause();
    videoElement.removeAttribute("src");
    videoElement.remove();
    delete rootEl().dataset.wallpaper;
  };
}
function applyWallpaper(wallpaper, t, n) {
  if (!wallpaper) {
    return () => {};
  }
  if (wallpaper.video) {
    return applyWallpaperImage(wallpaper, n);
  }
  let a = false;
  if (wallpaper.prewarm) {
    decodeImage(wallpaper.url)
      .then(() => {
        if (!a) {
          t?.(wallpaper.url);
        }
      })
      .catch(() => {
        if (!a) {
          if (rootEl().dataset.wallpaper === "image") {
            delete rootEl().dataset.wallpaper;
          }
          n?.();
        }
      });
    return () => {
      a = true;
    };
  }
  const r = (c) => {
    decodeImage(c)
      .then(() => {
        if (!a) {
          setWallpaperImage(c);
          t?.(c);
        }
      })
      .catch(() => {
        if (!a) {
          n?.();
        }
      });
  };
  const o = () => {
    if (!a) {
      if (wallpaper.random) {
        preloadImage(wallpaper.url)
          .then((c) => {
            if (!a) {
              r(c);
            }
          })
          .catch(() => {
            if (!a) {
              n?.();
            }
          });
      } else {
        r(sameOriginUrl(wallpaper.url));
      }
    }
  };
  const _window = window;
  const i = _window.requestIdleCallback
    ? _window.requestIdleCallback(o, {
        timeout: 1500,
      })
    : window.setTimeout(o, 350);
  return () => {
    a = true;
    if (_window.cancelIdleCallback) {
      _window.cancelIdleCallback(i);
    } else {
      clearTimeout(i);
    }
    rootEl().style.removeProperty("--wallpaper-image");
    delete rootEl().dataset.wallpaper;
  };
}
function mediaQuery(e) {
  try {
    return window.matchMedia(e);
  } catch {
    return null;
  }
}
class ThemeStore {
  constructor() {
    this.admin = false;
    this.prefs = {};
    this.savedMode = null;
    this.saving = new Set();
    this.listeners = new Set();
    this.stopWallpaper = null;
    this.wallpaperKey = "";
    this.failedWallpaper = "";
    this.shownImage = null;
    this.sampledUrl = "";
    this.sessionLuma = new Map();
    this.dark = mediaQuery("(prefers-color-scheme: dark)");
    this.mobile = mediaQuery("(max-width: 768px)");
    this.subscribe = (t) => {
      this.listeners.add(t);
      return () => this.listeners.delete(t);
    };
    this.getSnapshot = () => this.snapshot;
  }
  start(t, n) {
    this.input = t;
    this.admin = n;
    this.prefs = emptyAppearance(n);
    this.savedMode = readColorMode();
    saveThemeCache(t);
    this.dark?.addEventListener("change", () => this.update());
    this.mobile?.addEventListener("change", () => this.update());
    window.addEventListener("storage", () => {
      this.prefs = emptyAppearance(this.admin);
      this.savedMode = readColorMode();
      this.update();
    });
    window.addEventListener("pageshow", (a) => {
      if (a.persisted) {
        this.update();
      }
    });
    this.update();
  }
  env() {
    let glassDisabledByUrl = false;
    try {
      const n = new URLSearchParams(location.search);
      glassDisabledByUrl = n.get("noglass") === "1" || n.get("gl") === "0";
    } catch {}
    return {
      savedMode: this.savedMode,
      systemDark: !!this.dark?.matches,
      mobile: !!this.mobile?.matches,
      glassDisabledByUrl,
      wallpaperLuma: {
        ...readLumaCache(),
        ...Object.fromEntries(this.sessionLuma),
      },
      failedWallpaper: this.failedWallpaper,
    };
  }
  update() {
    const state = computeTheme(
      this.input,
      this.prefs,
      this.env(),
      location.origin,
    );
    const n = JSON.stringify(state.wallpaper);
    const a = n !== this.wallpaperKey;
    if (a) {
      this.stopWallpaper?.();
      this.stopWallpaper = null;
      this.shownImage = null;
      this.sampledUrl = "";
    }
    applyThemeState(state);
    applyCustomCss(this.input.customCss, state.customCss !== null);
    if (a) {
      this.wallpaperKey = n;
      const r = state.wallpaper?.url ?? "";
      const o = state.wallpaper?.fallback
        ? () => {
            this.failedWallpaper = r;
            this.update();
          }
        : undefined;
      this.stopWallpaper = applyWallpaper(
        state.wallpaper,
        (src) => {
          this.shownImage = {
            url: r,
            src,
          };
          this.sampleWallpaper();
        },
        o,
      );
    }
    this.snapshot = {
      state,
      input: this.input,
      prefs: this.prefs,
      admin: this.admin,
      saving: new Set(this.saving),
    };
    this.listeners.forEach((r) => r());
    this.sampleWallpaper();
  }
  sampleWallpaper() {
    const t = this.snapshot?.state.pendingLuma;
    const shownImage = this.shownImage;
    if (!t || !shownImage || shownImage.url !== t || this.sampledUrl === t) {
      return;
    }
    this.sampledUrl = t;
    const a = () => {
      measureLuma(shownImage.src).then((o) => {
        if (!(o === null || this.shownImage !== shownImage)) {
          this.sessionLuma.set(t, o);
          dropLumaCache(t, o);
          this.update();
        }
      });
    };
    const _window = window;
    if (_window.requestIdleCallback) {
      _window.requestIdleCallback(a, {
        timeout: 2000,
      });
    } else {
      window.setTimeout(a, 500);
    }
  }
  setMode(t) {
    this.savedMode = t;
    saveColorMode(t);
    this.update();
  }
  setGuest(t, n) {
    readAppearance(t, n);
    this.prefs = emptyAppearance(false);
    this.update();
  }
  // 上一次还没存完时不再发，返回 false
  async saveSite(t, personalization, a) {
    if (this.saving.has(t)) {
      return false;
    }
    const input = this.input;
    this.input = a(input);
    this.saving.add(t);
    this.update();
    try {
      const o = await fetchJSON("/admin/personalization", {
        method: "POST",
        body: JSON.stringify({
          personalization,
        }),
      });
      if (!o || o.code !== 1) {
        throw Object.assign(new Error(o?.msg || o?.message || ""), {
          kind: "failed",
        });
      }
      saveThemeCache(this.input);
    } catch (error) {
      this.input = input;
      throw error;
    } finally {
      this.saving.delete(t);
      this.update();
    }
  }
  setPreset(t) {
    if (!this.admin) {
      this.setGuest("brandingPresetId", t.id);
      return Promise.resolve();
    }
    const branding = {
      brandColor: t.brandColor,
      surfaceColor: t.surfaceColor,
      surfaceColorDark: t.surfaceColorDark,
    };
    return this.saveSite(
      "branding",
      {
        branding,
      },
      (a) => ({
        ...a,
        ...branding,
      }),
    );
  }
  setGlass(t) {
    if (this.admin) {
      return this.saveSite(
        "glass",
        {
          glassmorphism: {
            enabled: t,
          },
        },
        (n) => ({
          ...n,
          glass: {
            ...n.glass,
            enabled: t,
          },
        }),
      );
    }
    this.setGuest("glass", t);
    return Promise.resolve();
  }
  setWallpaper(t) {
    if (this.admin) {
      return this.saveSite(
        "wallpaper",
        {
          wallpaper: {
            enabled: t,
          },
        },
        (n) => ({
          ...n,
          wallpaper: {
            ...n.wallpaper,
            enabled: t,
          },
        }),
      );
    }
    this.setGuest("wallpaperOff", !t);
    return Promise.resolve();
  }
  setCustomCss(t) {
    if (this.admin) {
      return this.saveSite(
        "customCss",
        {
          publicUserCustomCss: {
            enabled: t,
          },
        },
        (n) => ({
          ...n,
          customCssOff: !t,
        }),
      );
    }
    this.setGuest("customCssOff", !t);
    return Promise.resolve();
  }
  syncSiteTheme(t) {
    if (this.input) {
      this.input = t;
      this.failedWallpaper = "";
      saveThemeCache(this.input);
      this.update();
    }
  }
  resetGuest() {
    clearAppearance();
    this.prefs = {};
    this.update();
  }
  activePresetId() {
    if (!this.admin) {
      return this.prefs.brandingPresetId ?? SITE_DEFAULT;
    }
    const { brandColor, surfaceColor, surfaceColorDark } = this.input;
    return (
      COLOR_PRESETS.find(
        (o) =>
          o.brandColor === brandColor.toLowerCase() &&
          o.surfaceColor === surfaceColor.toLowerCase() &&
          o.surfaceColorDark === surfaceColorDark.toLowerCase(),
      )?.id ?? SITE_DEFAULT
    );
  }
}
const themeStore = new ThemeStore();
function useTheme() {
  return useSyncExternalStore(themeStore.subscribe, themeStore.getSnapshot);
}
class ErrorBoundary extends Component {
  constructor() {
    super(...arguments);
    this.state = {
      failed: false,
    };
  }
  static getDerivedStateFromError() {
    return {
      failed: true,
    };
  }
  componentDidUpdate(t) {
    if (this.state.failed && t.resetKey !== this.props.resetKey) {
      this.setState({
        failed: false,
      });
    }
  }
  componentDidCatch(t) {
    console.error(`[web] ${this.props.name} 出错`, t);
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="text-xs text-theme-secondary px-3 py-2">
          <span>{this.props.name}暂时无法显示，</span>
          <button
            type="button"
            className="text-link cursor-pointer bg-transparent border-0 p-0"
            onClick={() => location.reload()}
          >
            刷新页面重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
const THEME_MODES = [
  {
    mode: "light",
    icon: "theme-light",
    label: "日间模式",
    short: "日间",
  },
  {
    mode: "dark",
    icon: "theme-dark",
    label: "夜间模式",
    short: "夜间",
  },
  {
    mode: "system",
    icon: "theme-system",
    label: "系统适配",
    short: "系统",
  },
];
function Switch({ on, busy, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      className="ds-switch"
      aria-checked={on}
      aria-busy={busy || undefined}
      aria-label={label}
      onClick={() => !busy && onChange(!on)}
    />
  );
}
function swatchColors(e, dark) {
  return [
    dark ? e.surfaceColorDark : e.surfaceColor,
    "var(--bg-color)",
    e.brandColor,
  ];
}
function saveWithToast(e, t, n) {
  return e.then(
    (done) => n && done !== false && toast(n, "success"),
    (a) => {
      const r = describeRequestError(a, `保存${t}`);
      if (r.message) {
        toast(r.message, r.kind === "unknown" ? "warning" : "error");
      }
    },
  );
}
function ColorPresetMenu() {
  const { state, input, prefs, admin, saving } = useTheme();
  const o = themeStore.activePresetId();
  const s = !admin && Object.keys(prefs).length > 0;
  return (
    <>
      <div className="px-3 py-2">
        <div className="flex items-center gap-2 mb-2 text-xs text-theme-secondary">
          <Icon name="appearance" size="sm" />
          <span>配色</span>
        </div>
        <div
          className="flex items-center gap-1.5 flex-wrap"
          role="radiogroup"
          aria-label="配色预设"
          aria-busy={saving.has("branding") || undefined}
        >
          {COLOR_PRESETS.map((i) => (
            <button
              type="button"
              role="radio"
              className="ds-swatch"
              aria-checked={o === i.id}
              aria-disabled={saving.has("branding") || undefined}
              aria-label={i.label}
              title={i.label}
              onClick={() =>
                saveWithToast(
                  themeStore.setPreset(i),
                  "配色",
                  admin ? "配色已更新为全站默认" : undefined,
                )
              }
              key={i.id}
            >
              {swatchColors(i, state.dark).map((c, f) => (
                <span
                  style={{
                    "--swatch-color": c,
                  }}
                  key={f}
                />
              ))}
            </button>
          ))}
        </div>
      </div>
      {input.customCss && (
        <div className="ds-menu-row">
          <span className="flex items-center gap-2">
            <Icon name="custom-css" />
            自定义样式
          </span>
          <Switch
            on={state.customCss !== null}
            busy={saving.has("customCss")}
            label="自定义样式"
            onChange={(i) =>
              saveWithToast(themeStore.setCustomCss(i), "自定义样式")
            }
          />
        </div>
      )}
      {input.wallpaper.url && (
        <div className="ds-menu-row">
          <span className="flex items-center gap-2">
            <Icon name="wallpaper" />
            壁纸
          </span>
          <Switch
            on={state.wallpaper !== null}
            busy={saving.has("wallpaper")}
            label="壁纸"
            onChange={(i) =>
              saveWithToast(themeStore.setWallpaper(i), "壁纸设置")
            }
          />
        </div>
      )}
      <div className="ds-menu-row">
        <span className="flex items-center gap-2">
          <Icon name="glass-effect" />
          玻璃
        </span>
        <Switch
          on={state.glass}
          busy={saving.has("glass")}
          label="玻璃"
          onChange={(i) => saveWithToast(themeStore.setGlass(i), "玻璃效果")}
        />
      </div>
      {admin && (
        <p className="m-0 px-3 py-2 text-xs text-theme-secondary">
          壁纸和玻璃改动对所有访客生效
        </p>
      )}
      {s && (
        <>
          <div className="ds-menu-divider" />
          <button
            type="button"
            className="ds-menu-reset"
            onClick={() => themeStore.resetGuest()}
          >
            <Icon name="reset" />
            <span>恢复站点默认</span>
          </button>
        </>
      )}
    </>
  );
}
function ThemeMenu() {
  const { state } = useTheme();
  const [t, n] = useState(false);
  const a = useRef(null);
  const r = useRef(null);
  const o = useRef(0);
  const s = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(o.current);
      cancelAnimationFrame(s.current);
    },
    [],
  );
  useEffect(() => {
    if (!t) {
      return;
    }
    const u = (d) => {
      if (a.current && !a.current.contains(d.target)) {
        n(false);
      }
    };
    document.addEventListener("pointerdown", u);
    return () => document.removeEventListener("pointerdown", u);
  }, [t]);
  const name =
    state.mode === "system"
      ? "theme-system"
      : state.dark
        ? "theme-dark"
        : "theme-light";
  const c = (u) => {
    const d = Array.from(a.current?.querySelectorAll("[data-mode]") ?? []);
    const x = d.indexOf(document.activeElement);
    d[(x + u + d.length) % d.length]?.focus();
  };
  return (
    <div
      className="relative"
      ref={a}
      onKeyDown={(u) => {
        if (u.key === "Escape" && t) {
          u.preventDefault();
          n(false);
          r.current?.focus();
        } else if (u.key === "ArrowDown") {
          u.preventDefault();
          if (!t) {
            n(true);
          }
          cancelAnimationFrame(s.current);
          s.current = requestAnimationFrame(() =>
            c(document.activeElement === r.current ? 0 : 1),
          );
        } else if (u.key === "ArrowUp" && t) {
          u.preventDefault();
          c(-1);
        }
      }}
      onMouseEnter={() => window.clearTimeout(o.current)}
      onMouseLeave={() => {
        if (t) {
          o.current = window.setTimeout(() => n(false), 300);
        }
      }}
    >
      <button
        ref={r}
        type="button"
        className="ds-nav-link ds-nav-link--theme"
        aria-label="主题与外观"
        data-tooltip="主题"
        aria-haspopup="true"
        aria-expanded={t}
        onClick={() => n((u) => !u)}
      >
        <span className="inline-flex items-center gap-1.5 @[40rem]:gap-2">
          <Icon name={name} size="lg" />
          <span className="hidden @5xl:inline-block text-xs @[40rem]:text-sm font-medium leading-none">
            主题
          </span>
          <Icon
            name="expand"
            size="base"
            className={`hidden @5xl:inline-block transition-transform duration-200${t ? " rotate-180" : ""}`}
          />
        </span>
      </button>
      <div className="ds-menu" data-open={t} role="menu">
        <div className="ds-menu-body">
          {THEME_MODES.map((u) => (
            <button
              type="button"
              role="menuitemradio"
              data-mode={u.mode}
              className="ds-menu-item"
              aria-checked={state.mode === u.mode}
              onClick={() => {
                themeStore.setMode(u.mode);
                n(false);
              }}
              key={u.mode}
            >
              <Icon name={u.icon} />
              <span>{u.label}</span>
            </button>
          ))}
          <div className="ds-menu-divider" />
          <ColorPresetMenu />
        </div>
      </div>
    </div>
  );
}
export {
  COLOR_PRESETS,
  HomeSort,
  Preferences,
  THEME_MODES,
  ErrorBoundary,
  LOGO_WHITE_URL,
  createLazyComponent,
  configureRuntime,
  startChunkReloadGuard,
  ColorPresetMenu,
  ThemeMenu,
  prefKey,
  runtimeFetchJSON,
  getStatsChannel,
  runtimeWsUrl,
  LOGO_BLACK_URL,
  devicePref,
  initScrollbars,
  themeStore,
  useTheme,
  getWsTicketFn,
};
