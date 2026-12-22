import { useState, useEffect, createContext, useContext, useRef, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { readJsonScript as r_1 } from "../app/ui-core";
const PREFETCH_TTL_MS = 15000;
const RESOURCE_CACHE_MAX = 64;
const RESOURCE_TTL_MS = 5 * 60000;
const pageLoaders = new Map();
const prefetchCache = new Map();
const resourceCache = new Map();
const resourceSubscribers = new Map();
let pageDataCache;
let bootstrapState = null;
let resourceCacheVersion = 0;
const routeKey = (pathname, search) => pathname + search;
const currentKey = () => {
  if (typeof location === "undefined") {
    return "";
  }
  return routeKey(location.pathname, location.search);
};
function readPageData() {
  if (pageDataCache === undefined) {
    pageDataCache = typeof document === "undefined" ? null : r_1("ds-page-data");
  }
  return pageDataCache;
}
function getPrefetch(e) {
  const t = prefetchCache.get(e);
  if (t) {
    if (Date.now() - t.at > PREFETCH_TTL_MS) {
      prefetchCache.delete(e);
      return null;
    }
    return t;
  }
  return null;
}
function readInitialPageData() {
  if (typeof document === "undefined") {
    return null;
  }
  const e = currentKey();
  const t = readPageData();
  if (t && t.path === e && t.data !== undefined) {
    return t.data;
  }
  const n = getPrefetch(e);
  if (n?.done && n.ok) {
    return n.data;
  }
  return null;
}
function pendingPageData() {
  const e = getPrefetch(currentKey());
  if (e && !e.done) {
    return e.promise;
  }
  return null;
}
function setBootstrap(e) {
  bootstrapState = e;
}
function getBootstrap() {
  return bootstrapState;
}
function registerPageLoader(e, t) {
  pageLoaders.set(e, t);
}
function prefetchPageData(e, t) {
  const n = routeKey(t.pathname, t.search);
  const a = getPrefetch(n);
  if (a) {
    return a.promise.catch(() => null);
  }
  const promise = bootstrapState ? pageLoaders.get(e.page)?.(e, t, bootstrapState) : null;
  if (!promise) {
    return null;
  }
  const o = {
    at: Date.now(),
    promise,
    done: false,
    ok: false,
  };
  promise.then(
    (i) => {
      o.done = true;
      o.ok = true;
      o.data = i;
    },
    () => {
      o.done = true;
      prefetchCache.delete(n);
    },
  );
  prefetchCache.set(n, o);
  return promise.catch(() => null);
}
function readResourceCache(e) {
  const t = resourceCache.get(e);
  if (t) {
    if (Date.now() - t.at > RESOURCE_TTL_MS) {
      resourceCache.delete(e);
      return null;
    }
    resourceCache.delete(e);
    resourceCache.set(e, t);
    return {
      at: t.at,
      data: t.data,
    };
  }
  return null;
}
function writeResourceCache(e, t) {
  if (resourceCache.has(e)) {
    resourceCache.delete(e);
  } else if (resourceCache.size >= RESOURCE_CACHE_MAX) {
    const a = resourceCache.keys().next().value;
    if (a !== undefined) {
      resourceCache.delete(a);
    }
  }
  resourceCache.set(e, {
    at: Date.now(),
    data: t,
  });
  const n = resourceSubscribers.get(e);
  if (n) {
    for (const a of Array.from(n)) {
      a(t);
    }
  }
}
function subscribeResource(e, t) {
  let n = resourceSubscribers.get(e);
  if (!n) {
    n = new Set();
    resourceSubscribers.set(e, n);
  }
  const a = t;
  n.add(a);
  return () => {
    const r = resourceSubscribers.get(e);
    if (r) {
      r.delete(a);
      if (r.size === 0) {
        resourceSubscribers.delete(e);
      }
    }
  };
}
function getResourceCacheVersion() {
  return resourceCacheVersion;
}
function invalidateResources(e) {
  resourceCacheVersion += 1;
  if (!e) {
    resourceCache.clear();
    return;
  }
  for (const t of resourceCache.keys()) {
    if (t === e || t.startsWith(e)) {
      resourceCache.delete(t);
    }
  }
}
function invalidatePageData(e, t) {
  if (!e) {
    resourceCacheVersion += 1;
    prefetchCache.clear();
    resourceCache.clear();
    return;
  }
  const n = e.length > 1 && e.endsWith("/") ? e.slice(0, -1) : e;
  const a = !!t?.prefetchOnly;
  for (const r of prefetchCache.keys()) {
    if (r === n || r.startsWith(`${n}?`) || (!a && r.startsWith(`${n}/`))) {
      prefetchCache.delete(r);
    }
  }
  if (!a) {
    const r = n.match(/^\/admin\/([^/?#]+)/)?.[1];
    if (r) {
      invalidateResources(`${r}:`);
    }
  }
}
function clearPageData() {
  pageDataCache = null;
}
function pageFromData() {
  const e = readPageData();
  if (e && e.path === currentKey() && typeof e.page === "string") {
    return e.page;
  }
  return null;
}
const TAB_TRANSITION_MAX_AGE = 400;
let activeViewTransition = null;
let viewTransitionSeq = 0;
let pendingTabTransition = null;
function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
function canViewTransition() {
  return (
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function" &&
    document.visibilityState === "visible" &&
    !prefersReducedMotion()
  );
}
function takeTabTransition() {
  if (!pendingTabTransition) {
    return null;
  }
  const e = pendingTabTransition;
  pendingTabTransition = null;
  if (Date.now() - e.ts > TAB_TRANSITION_MAX_AGE) {
    return null;
  }
  return e.direction;
}
function useTabTransition(e) {
  const [t, n] = useState(null);
  useEffect(() => {
    const a = takeTabTransition();
    if (!a) {
      n(null);
      return;
    }
    n(a);
    const r = window.setTimeout(() => n(null), 220);
    return () => window.clearTimeout(r);
  }, [e]);
  return t;
}
function runTabTransition(direction, t) {
  if (!canViewTransition()) {
    if (!prefersReducedMotion() && typeof document !== "undefined") {
      pendingTabTransition = {
        direction,
        ts: Date.now(),
      };
    }
    t();
    return;
  }
  try {
    activeViewTransition?.skipTransition?.();
  } catch {}
  const n = ++viewTransitionSeq;
  const document_documentElement = document.documentElement;
  document_documentElement.dataset.dsTabTransition = direction;
  let r = false;
  const o = () => {
    if (!r) {
      r = true;
      flushSync(t);
    }
  };
  let i;
  try {
    i = document.startViewTransition(o);
  } catch {
    if (viewTransitionSeq === n) {
      delete document_documentElement.dataset.dsTabTransition;
    }
    o();
    return;
  }
  activeViewTransition = i;
  i.ready?.catch(() => {});
  i.updateCallbackDone?.catch(() => {});
  const c = () => {
    if (viewTransitionSeq === n) {
      activeViewTransition = null;
      delete document_documentElement.dataset.dsTabTransition;
    }
  };
  i.finished.then(c, c);
}
const ADMIN_PAGES = [
  "dashboard",
  "scheduled-tasks",
  "groups",
  "merchants",
  "file-management",
  "ssh-scripts",
  "log-management",
  "audit",
  "autodiscovery",
  "plugins",
  "plugin-page",
  "analytics",
  "billing-report",
  "security-settings",
  "personalization",
  "notification",
  "monitor",
  "servers",
  "settings",
];
const ADMIN_PAGE_SET = new Set(ADMIN_PAGES);
const ROUTE_TABLE = {
  "/admin/dashboard": {
    page: "dashboard",
  },
  "/admin/scheduled-tasks": {
    page: "scheduled-tasks",
  },
  "/admin/groups": {
    page: "groups",
  },
  "/admin/merchants": {
    page: "merchants",
  },
  "/admin/file-management": {
    page: "file-management",
  },
  "/admin/ssh_scripts": {
    page: "ssh-scripts",
  },
  "/admin/log-management": {
    page: "log-management",
  },
  "/admin/audit": {
    page: "audit",
  },
  "/admin/autodiscovery": {
    page: "autodiscovery",
  },
  "/admin/plugins": {
    page: "plugins",
  },
  "/admin/analytics": {
    page: "analytics",
  },
  "/admin/billing-report": {
    page: "billing-report",
  },
  "/admin/security-settings": {
    page: "security-settings",
    subview: "main",
  },
  "/admin/access-control": {
    page: "security-settings",
    subview: "access-control",
  },
  "/admin/stats-share-tokens": {
    page: "security-settings",
    subview: "stats-share-tokens",
  },
  "/admin/change-password": {
    page: "security-settings",
    subview: "change-password",
  },
  "/admin/personalization": {
    page: "personalization",
  },
  "/admin/notification": {
    page: "notification",
  },
  "/admin/monitor": {
    page: "monitor",
  },
  "/admin/servers": {
    page: "servers",
    view: "list",
  },
  "/admin/servers/add": {
    page: "servers",
    view: "add",
  },
  "/admin/settings": {
    page: "settings",
  },
  "/admin/setting": {
    page: "settings",
  },
  "/admin/advanced-settings": {
    page: "settings",
    defaultTab: "tab-database",
  },
};
const PLUGIN_PAGE_RE = /^\/admin\/plugins\/([^/]+)\/pages\/([^/]+)$/;
const SERVER_DETAIL_RE = /^\/admin\/servers\/([^/]+)$/;
function safeDecode(e) {
  try {
    return decodeURIComponent(e);
  } catch {
    return e;
  }
}
function normalizePath(e) {
  const t = String(e || "")
    .split("#")[0]
    .split("?")[0];
  if (t.length > 1) {
    return t.replace(/\/+$/, "");
  }
  return t;
}
function matchAdminRoute(e) {
  const t = normalizePath(e);
  const n = ROUTE_TABLE[t];
  if (n) {
    return n;
  }
  const a = PLUGIN_PAGE_RE.exec(t);
  if (a) {
    return {
      page: "plugin-page",
      pluginId: safeDecode(a[1]),
      pageId: safeDecode(a[2]),
    };
  }
  const r = SERVER_DETAIL_RE.exec(t);
  if (r) {
    return {
      page: "servers",
      view: "detail",
      sid: safeDecode(r[1]),
    };
  }
  return null;
}
function routeFromPageData(page, t) {
  if (!page || !ADMIN_PAGE_SET.has(page)) {
    return null;
  }
  const n = typeof location !== "undefined" ? location.pathname : "";
  if (n) {
    const a = matchAdminRoute(n);
    if (a && a.page === page) {
      return a;
    }
  }
  switch (page) {
    case "servers":
      return {
        page: "servers",
        view: "list",
      };
    case "security-settings":
      return {
        page: "security-settings",
        subview: "main",
      };
    case "plugin-page":
      return {
        page: "plugin-page",
        pluginId: "",
        pageId: "",
      };
    default:
      return {
        page,
      };
  }
}
function chunkPage(page) {
  if (page === "not-found") {
    return null;
  }
  return page;
}
const NAV_WAIT_MS = 180;
const HOVER_DELAY = 60;
let routeEnabled = () => false;
let onRouteChange = null;
let onPopState = null;
let onHashChange = null;
let listenersInstalled = false;
const chunkLoaders = new Map();
function installHistoryListeners() {
  if (!(listenersInstalled || typeof window === "undefined")) {
    listenersInstalled = true;
    window.addEventListener("popstate", (e) => onPopState?.(e));
    window.addEventListener("hashchange", (e) => onHashChange?.(e));
  }
}
const leaveGuards = new Set();
let navSeq = 0;
let navIdSeq = Date.now();
let currentNavId = 0;
function readNavId(state) {
  const t = state?.dsAdminNavId;
  if (typeof t === "number" && Number.isFinite(t)) {
    return t;
  }
  return null;
}
function addLeaveGuard(e) {
  leaveGuards.add(e);
  return () => {
    leaveGuards.delete(e);
  };
}
function checkLeaveGuards(href) {
  if (leaveGuards.size === 0) {
    return true;
  }
  const t = Array.from(leaveGuards);
  for (let n = 0; n < t.length; n += 1) {
    const a = t[n](href);
    if (a === false) {
      return false;
    }
    if (a && typeof a.then === "function") {
      return (async () => {
        if (!(await a)) {
          return false;
        }
        for (let r = n + 1; r < t.length; r += 1) {
          if (!(await t[r](href))) {
            return false;
          }
        }
        return true;
      })();
    }
  }
  return true;
}
function prefetchRoute(e, t) {
  const n = chunkPage(e.page) ?? "";
  return Promise.all([Promise.resolve(chunkLoaders.get(n)?.()).catch(() => null), prefetchPageData(e, t)]);
}
function emitLocationChange(detail) {
  try {
    window.dispatchEvent(
      new CustomEvent("nodelux:location-change", {
        detail,
      }),
    );
  } catch {}
}
function commitNavigation(e, t, n, a) {
  const r = ++navSeq;
  const o = () => {
    if (r === navSeq) {
      onRouteChange?.(e, t, a);
      emitLocationChange(e);
    }
  };
  if (n) {
    o();
    return;
  }
  let i;
  const c = new URL(e.pathname + e.search + e.hash, location.href);
  Promise.race([
    prefetchRoute(e.route, c),
    new Promise((resolve) => {
      i = setTimeout(resolve, NAV_WAIT_MS);
    }),
  ]).then(() => {
    clearTimeout(i);
    o();
  });
}
function currentLocation() {
  const e = matchAdminRoute(location.pathname);
  if (e && routeEnabled(e)) {
    return {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      route: e,
    };
  }
  return null;
}
function readScrollY() {
  const e = history.state?.dsAdminScrollY;
  if (typeof e === "number") {
    return e;
  }
  return null;
}
function saveScrollY() {
  try {
    const e = history.state ?? {};
    history.replaceState(
      {
        ...e,
        dsAdminScrollY: window.scrollY,
        dsAdminNavId: e.dsAdminNavId ?? currentNavId,
      },
      "",
    );
  } catch {}
}
function isSpaHref(e) {
  if (typeof location === "undefined") {
    return false;
  }
  try {
    const t = new URL(e, location.href);
    if (t.origin !== location.origin) {
      return false;
    }
    const n = matchAdminRoute(t.pathname);
    return !!(n && routeEnabled(n));
  } catch {
    return false;
  }
}
function navigate(e, { replace = false, bypassLeaveGuard = false, tabTransition } = {}) {
  const r = new URL(e, location.href);
  if (!bypassLeaveGuard && r.href !== location.href) {
    const f = checkLeaveGuards(r.href);
    if (f === false) {
      return;
    }
    if (f !== true) {
      f.then((h) => {
        if (h) {
          navigate(e, {
            replace,
            bypassLeaveGuard: true,
            tabTransition,
          });
        }
      });
      return;
    }
  }
  const o = r.origin === location.origin ? matchAdminRoute(r.pathname) : null;
  if (!o || !routeEnabled(o) || !onRouteChange) {
    if (replace) {
      location.replace(r.href);
    } else {
      location.assign(r.href);
    }
    return;
  }
  const i = r.pathname === location.pathname;
  const d = i && r.search === location.search ? currentNavId : ++navIdSeq;
  const l = replace && i;
  const m = r.pathname + r.search + r.hash;
  if (replace) {
    history.replaceState(
      {
        ...(history.state ?? {}),
        dsAdminNavId: d,
      },
      "",
      m,
    );
  } else {
    saveScrollY();
    history.pushState(
      {
        dsAdminNavId: d,
      },
      "",
      m,
    );
  }
  commitNavigation(
    {
      pathname: r.pathname,
      search: r.search,
      hash: r.hash,
      route: o,
      navId: d,
    },
    l ? window.scrollY : null,
    i,
    tabTransition,
  );
}
function registerChunkLoader(e, t) {
  chunkLoaders.set(e, t);
}
function prefetchHref(e) {
  if (!(typeof location === "undefined")) {
    try {
      const t = new URL(e, location.href);
      if (t.origin !== location.origin) {
        return;
      }
      const n = matchAdminRoute(t.pathname);
      if (!n || !routeEnabled(n)) {
        return;
      }
      prefetchRoute(n, t);
    } catch {}
  }
}
function navigableClick(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return null;
  }
  const t = e.target?.closest?.("a[href]");
  if (
    !t ||
    t.hasAttribute("download") ||
    t.dataset.reload !== undefined ||
    (t.target && t.target !== "_self")
  ) {
    return null;
  }
  const n = new URL(t.href, location.href);
  if (
    n.origin !== location.origin ||
    (n.pathname === location.pathname && n.search === location.search && n.hash)
  ) {
    return null;
  }
  const a = matchAdminRoute(n.pathname);
  if (a && routeEnabled(a)) {
    return {
      anchor: t,
      url: n,
      route: a,
    };
  }
  return null;
}
function hoverTarget(e) {
  const t = e.target?.closest?.("a[href]");
  if (
    !t ||
    t.hasAttribute("download") ||
    t.dataset.reload !== undefined ||
    (t.target && t.target !== "_self")
  ) {
    return null;
  }
  const n = new URL(t.href, location.href);
  const a = n.origin === location.origin ? matchAdminRoute(n.pathname) : null;
  if (a && routeEnabled(a) && n.pathname !== location.pathname) {
    return {
      route: a,
      url: n,
      anchor: t,
    };
  }
  return null;
}
let hoverPrefetch = null;
function onDocumentClick(e) {
  const t = navigableClick(e);
  if (t) {
    e.preventDefault();
    navigate(t.url.pathname + t.url.search + t.url.hash);
  }
}
function onHoverIntent(e) {
  const t = hoverTarget(e);
  if (hoverPrefetch && hoverPrefetch.anchor !== t?.anchor) {
    clearTimeout(hoverPrefetch.timer);
    hoverPrefetch = null;
  }
  if (!t || hoverPrefetch) {
    return;
  }
  const n = chunkPage(t.route.page) ?? "";
  Promise.resolve(chunkLoaders.get(n)?.()).catch(() => null);
  hoverPrefetch = {
    anchor: t.anchor,
    timer: setTimeout(() => void prefetchPageData(t.route, t.url), HOVER_DELAY),
  };
}
function onPointerDown(e) {
  const t = hoverTarget(e);
  if (!t) {
    return;
  }
  const n = chunkPage(t.route.page) ?? "";
  if (e.pointerType === "touch") {
    Promise.resolve(chunkLoaders.get(n)?.()).catch(() => null);
  } else {
    prefetchRoute(t.route, t.url);
  }
}
const RouterContext = createContext(null);
function useAdminLocation() {
  const e = useContext(RouterContext);
  if (!e) {
    throw new Error("后台路由未就绪");
  }
  return e;
}
function AdminRouter({ pages, children }) {
  installHistoryListeners();
  const n = new Set(pages);
  routeEnabled = (m) => {
    const f = chunkPage(m.page);
    return f !== null && n.has(f);
  };
  const [a, r] = useState(() => {
    const m = readNavId(history.state) ?? ++navIdSeq;
    currentNavId = m;
    const f = routeFromPageData(pageFromData());
    const h =
      f && routeEnabled(f)
        ? {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
            route: f,
            navId: m,
          }
        : currentLocation();
    return {
      location: h
        ? {
            ...h,
            navId: h.navId ?? m,
          }
        : {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
            route: {
              page: "not-found",
            },
            navId: m,
          },
      restoreY: readScrollY(),
    };
  });
  const o = useRef(true);
  const i = useRef(a.location.pathname);
  const c = useRef(a.location.search);
  const d = useRef(a.location.hash);
  const l = useRef(a.location.pathname + a.location.search + a.location.hash);
  i.current = a.location.pathname;
  c.current = a.location.search;
  d.current = a.location.hash;
  l.current = a.location.pathname + a.location.search + a.location.hash;
  if (typeof a.location.navId === "number") {
    currentNavId = a.location.navId;
  }
  useEffect(() => {
    onRouteChange = (s, restoreY, p) => {
      const g = () => {
        clearPageData();
        if (typeof s.navId === "number") {
          currentNavId = s.navId;
        }
        i.current = s.pathname;
        c.current = s.search;
        d.current = s.hash;
        l.current = s.pathname + s.search + s.hash;
        r({
          location: s,
          restoreY,
        });
      };
      if (p) {
        runTabTransition(p, g);
      } else {
        g();
      }
    };
    history.scrollRestoration = "manual";
    let m = 0;
    let f = false;
    const h = () => {
      const s = currentLocation();
      if (!s) {
        location.reload();
        return;
      }
      const u = readNavId(history.state);
      const navId =
        u !== null
          ? u
          : s.pathname !== i.current || (s.hash === d.current && s.search !== c.current)
            ? ++navIdSeq
            : currentNavId;
      commitNavigation(
        {
          ...s,
          navId,
        },
        readScrollY() ?? 0,
        s.pathname === i.current,
      );
    };
    const P = (s) => {
      if (location.pathname + location.search + location.hash !== s) {
        try {
          history.pushState(null, "", s);
        } catch {}
      }
    };
    const L = (s) => {
      const u = ++m;
      f = false;
      const p = location.pathname + location.search + location.hash;
      const l_current = l.current;
      if (p !== l_current && leaveGuards.size > 0) {
        const R = checkLeaveGuards(location.href);
        if (R === false) {
          s.stopImmediatePropagation();
          P(l_current);
          return;
        }
        if (R !== true) {
          s.stopImmediatePropagation();
          f = true;
          R.then((be) => {
            if (u === m && ((f = false), l.current === l_current)) {
              if (!be) {
                P(l_current);
                return;
              }
              h();
            }
          });
          return;
        }
      }
      h();
    };
    const q = (s) => {
      if (f) {
        s.stopImmediatePropagation();
        return;
      }
      const u = currentLocation();
      if (!u) {
        return;
      }
      const p =
        leaveGuards.size === 0 &&
        u.pathname === "/admin/settings" &&
        (i.current === "/admin/advanced-settings" || i.current === "/admin/setting");
      if (u.pathname !== i.current && !p) {
        return;
      }
      const g = {
        ...u,
        navId: currentNavId,
      };
      i.current = g.pathname;
      c.current = g.search;
      d.current = g.hash;
      l.current = g.pathname + g.search + g.hash;
      r((R) => ({
        ...R,
        location: g,
      }));
      emitLocationChange(g);
    };
    onPopState = L;
    onHashChange = q;
    document.addEventListener("click", onDocumentClick);
    document.addEventListener("pointerover", onHoverIntent, {
      passive: true,
    });
    document.addEventListener("pointerdown", onPointerDown, {
      passive: true,
    });
    document.addEventListener("focusin", onHoverIntent);
    window.addEventListener("pagehide", saveScrollY);
    return () => {
      onRouteChange = null;
      routeEnabled = () => false;
      if (onPopState === L) {
        onPopState = null;
      }
      if (onHashChange === q) {
        onHashChange = null;
      }
      if (hoverPrefetch) {
        clearTimeout(hoverPrefetch.timer);
        hoverPrefetch = null;
      }
      document.removeEventListener("click", onDocumentClick);
      document.removeEventListener("pointerover", onHoverIntent);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onHoverIntent);
      window.removeEventListener("pagehide", saveScrollY);
    };
  }, []);
  useLayoutEffect(() => {
    const o_current = o.current;
    o.current = false;
    if (a.restoreY !== null) {
      window.scrollTo(0, a.restoreY);
      return;
    }
    if (o_current) {
      return;
    }
    const f = location.hash ? decodeURIComponent(location.hash.slice(1)) : "";
    const h = f ? document.getElementById(f) : null;
    if (h) {
      h.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  }, [a]);
  return <RouterContext.Provider value={a.location}>{children}</RouterContext.Provider>;
}
function startPolling(e, t, { immediate = true } = {}) {
  let a = immediate ? 0 : Date.now();
  let r = null;
  let o = false;
  const i = () => {
    if (o || r || document.hidden) {
      return;
    }
    const abortController = new AbortController();
    r = abortController;
    a = Date.now();
    e(abortController.signal)
      .catch(() => {})
      .finally(() => {
        if (r === abortController) {
          r = null;
        }
      });
  };
  const c = () => {
    if (!document.hidden && Date.now() - a >= t) {
      i();
    }
  };
  if (immediate) {
    i();
  }
  const d = setInterval(i, t);
  document.addEventListener("visibilitychange", c);
  return () => {
    o = true;
    clearInterval(d);
    document.removeEventListener("visibilitychange", c);
    r?.abort();
    r = null;
  };
}
const GLIDE_MEMORY_MS = 1500;
const glideMemory = new Map();
function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
function sameRect(e, t) {
  return (
    Math.abs(e.left - t.left) < 0.5 &&
    Math.abs(e.top - t.top) < 0.5 &&
    Math.abs(e.width - t.width) < 0.5 &&
    Math.abs(e.height - t.height) < 0.5
  );
}
function rectStyle(rect) {
  return {
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`,
  };
}
function measureActive(hostRef_current, activeSelector, insetX, height) {
  const r = hostRef_current.querySelector(activeSelector);
  if (!r) {
    return null;
  }
  const o = hostRef_current.getBoundingClientRect();
  const i = r.getBoundingClientRect();
  if (i.width <= 0 || i.height <= 0) {
    return null;
  }
  const c = i.left - o.left - hostRef_current.clientLeft + hostRef_current.scrollLeft;
  const top = i.top - o.top - hostRef_current.clientTop + hostRef_current.scrollTop;
  const width = Math.max(0, i.width - insetX * 2);
  if (height && height > 0) {
    return {
      left: c + insetX,
      top: top + i.height - height,
      width,
      height,
    };
  }
  return {
    left: c + insetX,
    top,
    width,
    height: i.height,
  };
}
function useGlideIndicator({ hostRef, activeSelector, deps, scopeKey, insetX = 0, lineHeight }) {
  const [i, c] = useState({
    ready: false,
    animate: false,
    rect: null,
  });
  const d = useRef(null);
  const l = useRef(null);
  useLayoutEffect(() => {
    const m = () => {
      if (l.current) {
        cancelAnimationFrame(l.current[0]);
        if (l.current[1]) {
          cancelAnimationFrame(l.current[1]);
        }
        l.current = null;
      }
    };
    m();
    const hostRef_current = hostRef.current;
    if (!hostRef_current) {
      return;
    }
    const h = measureActive(hostRef_current, activeSelector, insetX, lineHeight);
    if (!h) {
      d.current = null;
      c((u) => {
        if (u.ready) {
          return {
            ready: false,
            animate: false,
            rect: null,
          };
        }
        return u;
      });
      return;
    }
    const d_current = d.current;
    let L = null;
    if (!d_current && scopeKey) {
      const u = glideMemory.get(scopeKey);
      if (u && Date.now() - u.ts <= GLIDE_MEMORY_MS && !sameRect(u.rect, h)) {
        L = u.rect;
      }
    }
    d.current = h;
    if (scopeKey) {
      glideMemory.set(scopeKey, {
        rect: h,
        ts: Date.now(),
      });
    }
    if (reducedMotion()) {
      c({
        ready: true,
        animate: false,
        rect: h,
      });
    } else if (L) {
      c({
        ready: true,
        animate: false,
        rect: L,
      });
      const u = requestAnimationFrame(() => {
        const p = requestAnimationFrame(() => {
          l.current = null;
          c({
            ready: true,
            animate: true,
            rect: h,
          });
        });
        if (l.current) {
          l.current[1] = p;
        }
      });
      l.current = [u, 0];
    } else {
      if (d_current && !sameRect(d_current, h)) {
        c({
          ready: true,
          animate: true,
          rect: h,
        });
      } else {
        c({
          ready: true,
          animate: false,
          rect: h,
        });
      }
    }
    let s = null;
    if (typeof ResizeObserver !== "undefined") {
      s = new ResizeObserver(() => {
        const hostRef_current = hostRef.current;
        if (!hostRef_current) {
          return;
        }
        const p = measureActive(hostRef_current, activeSelector, insetX, lineHeight);
        if (p) {
          if (!(d.current && sameRect(d.current, p))) {
            d.current = p;
            if (scopeKey) {
              glideMemory.set(scopeKey, {
                rect: p,
                ts: Date.now(),
              });
            }
            c({
              ready: true,
              animate: false,
              rect: p,
            });
          }
        }
      });
      s.observe(hostRef_current);
    }
    return () => {
      m();
      s?.disconnect();
    };
  }, [hostRef, activeSelector, scopeKey, insetX, lineHeight, ...deps]);
  return {
    ready: i.ready,
    animate: i.animate,
    style: i.rect ? rectStyle(i.rect) : undefined,
  };
}
function GlideIndicator({ variant, indicator }) {
  return (
    <span
      className="ds-glide-indicator"
      data-variant={variant}
      data-ready={indicator.ready ? "true" : undefined}
      data-animate={indicator.animate ? "true" : undefined}
      style={indicator.style}
      aria-hidden="true"
    />
  );
}
function useEmerge(wasLoading) {
  const [t, n] = useState(() => ({
    wasLoading,
    emerge: false,
  }));
  if (wasLoading && (!t.wasLoading || t.emerge)) {
    n({
      wasLoading: true,
      emerge: false,
    });
  } else if (!wasLoading && t.wasLoading && !t.emerge) {
    n({
      wasLoading: false,
      emerge: true,
    });
  }
  return !wasLoading && t.emerge;
}
export {
  AdminRouter,
  prefetchPageData,
  getResourceCacheVersion,
  GlideIndicator,
  addLeaveGuard,
  invalidatePageData,
  startPolling,
  useEmerge,
  useTabTransition,
  prefetchHref,
  navigate,
  runTabTransition,
  readInitialPageData,
  setBootstrap,
  getBootstrap,
  registerChunkLoader,
  registerPageLoader,
  isSpaHref,
  pendingPageData,
  normalizePath,
  readResourceCache,
  subscribeResource,
  useAdminLocation,
  useGlideIndicator,
  invalidateResources,
  writeResourceCache,
  routeFromPageData,
  pageFromData,
  matchAdminRoute,
};
