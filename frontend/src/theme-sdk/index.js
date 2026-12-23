import {
  readJsonScript,
  readBootstrap,
  resolveMode,
  devicePref,
  createStore,
  homeViewFor,
  cleanUrl,
  matchPage,
  COLOR_MODE_KEY,
  readColorMode,
  saveColorMode,
} from "./site-prefs";
import { SdkError, toSdkError, createRequest } from "./errors";
function freezeSettings(themeSettings) {
  if (themeSettings && typeof themeSettings === "object" && !Array.isArray(themeSettings)) {
    return Object.freeze({
      ...themeSettings,
    });
  }
  return Object.freeze({});
}
function emptyContext() {
  return {
    site: {
      name: "",
      url: "/",
      logoUrl: null,
      iconUrl: null,
      version: "",
    },
    navigation: {
      items: [],
      logoHref: "/",
      scroll: "fixed",
    },
    footer: {
      showFooter: true,
      customText: "",
      links: [],
      showGithub: false,
      githubUrl: null,
      showVersion: false,
    },
    branding: {
      showNodeluxLink: true,
      href: "https://www.cccw.xyz",
      text: "Nodelux",
    },
    appearance: {
      defaultMode: "system",
      brandColor: "",
      surfaceColor: "",
      surfaceColorDark: "",
      darkAccentOverride: null,
      brandingPresetId: null,
      glass: {
        enabled: false,
        blurPx: 0,
        lightOpacity: 100,
        darkOpacity: 100,
        saturationRatio: 1,
        dayAutoLift: true,
      },
      pageTransitions: false,
      customCss: null,
      wallpaper: {
        enabled: false,
        url: null,
        brightness: 100,
        blurPx: 0,
        fixed: true,
        size: "cover",
        dominantColor: "",
      },
    },
    home: {
      nodesEnabled: false,
      networkHasTargets: false,
      defaultView: "card",
      views: {
        desktop: "card",
        mobile: "card",
      },
      listStyle: "framed",
      metricPill: "auto",
      region: {
        enabled: false,
      },
      speedUnit: "bits",
      offlineNodesLast: false,
      tagsVisible: false,
      ispRouteEnabled: true,
      fields: {
        latency: false,
        packetLoss: false,
        expireTime: false,
        uptime: false,
        resourceValues: false,
      },
      regionMap: {
        enabled: false,
        view: "2d",
        showMap: false,
        hideMobile: false,
        flags: false,
        speed: false,
        arcs: false,
      },
      assetPreview: {
        visible: false,
        valueDisplayMode: "remaining",
        digits: 2,
        animation: false,
      },
      networkEnabled: false,
    },
    nodePage: {
      ipInfo: false,
      networkQuality: false,
      tabs: [],
    },
    pages: [],
    viewer: {
      signedIn: false,
      canLogin: false,
      loginHref: "/login",
      logoutHref: "/logout",
      adminHref: "/admin",
      access: {
        kind: "public",
        sid: null,
      },
    },
    networkQuality: {
      availability: "unsupported",
      reason: null,
      defaultNodeScope: "all",
      maxCurves: 0,
      tooltipLimit: 6,
      curvePriority: "default",
    },
    serviceStatus: {
      standalone: false,
      siteName: "",
    },
    pageAccess: {
      home: {
        availability: "unsupported",
        reason: null,
      },
      node: {
        availability: "unsupported",
        reason: null,
      },
      "network-quality": {
        availability: "unsupported",
        reason: null,
      },
      "service-status": {
        availability: "unsupported",
        reason: null,
      },
    },
    preview: {
      active: false,
      themeId: null,
      isolated: false,
      dataMode: "live",
      mock: null,
    },
    themeSettings: Object.freeze({}),
  };
}
function buildContext(e, u, dark, matches, origin) {
  if (!e) {
    return emptyContext();
  }
  let wallpaper = e.theme.wallpaper;
  let c = devicePref(wallpaper, dark, matches, origin);
  let pages = (u?.pages ?? []).filter((t) =>
    ["home", "node", "network-quality", "service-status"].includes(t),
  );
  let footer = e.site.footer;
  let denied = (page) => e.app.denied?.page === page || !!e.app.deniedPages?.includes(page);
  return {
    site: {
      name: e.site.name,
      url: e.site.url,
      logoUrl: e.site.logoUrl || null,
      iconUrl: e.site.iconUrl || null,
      version: e.site.version,
    },
    navigation: {
      scroll: e.site.nav.scroll,
      logoHref: e.site.navigation.logoHref,
      items: e.site.navigation.items.map((t) => {
        let m = new URL(t.href, origin);
        return {
          id: t.id,
          label: t.label,
          href: t.href,
          icon: t.icon,
          newWindow: t.newWindow,
          kind: t.kind === "link" ? "link" : "builtin",
          themeRoute: matchPage(m, pages, origin) && cleanUrl(m).page !== "other",
        };
      }),
    },
    footer: {
      showFooter: footer.showFooter !== false,
      customText: footer.customText,
      links: footer.customLinks,
      showGithub: footer.showGithub,
      showVersion: footer.showVersion,
      githubUrl: footer.githubUrl ?? null,
    },
    branding: {
      showNodeluxLink: footer.showNodeluxLink,
      href: footer.nodeluxUrl || "https://www.cccw.xyz",
      text: "Nodelux",
    },
    appearance: {
      defaultMode: e.theme.defaultMode,
      brandColor: e.theme.brandColor,
      surfaceColor: e.theme.surfaceColor,
      surfaceColorDark: e.theme.surfaceColorDark,
      darkAccentOverride: e.theme.darkAccentOverride || null,
      brandingPresetId: null,
      glass: {
        enabled: e.theme.glass.enabled,
        blurPx: e.theme.glass.blur,
        lightOpacity: e.theme.glass.lightOpacity * 100,
        darkOpacity: e.theme.glass.darkOpacity * 100,
        saturationRatio: e.theme.glass.saturation / 100,
        dayAutoLift: e.theme.glass.dayAutoLift,
      },
      pageTransitions: e.theme.pageTransitions,
      customCss: e.theme.customCssOff ? null : e.theme.customCss, // 关着的只有管理员能拿到，自制主题里不套用
      wallpaper: {
        enabled: wallpaper.enabled,
        url: c?.url ?? null,
        brightness: (c?.brightness ?? wallpaper.brightness / 100) * 100,
        blurPx: Number(c?.filter.match(/blur\(([\d.]+)px\)/)?.[1] ?? 0),
        fixed: wallpaper.fixed,
        size: wallpaper.size,
        dominantColor: c?.dominant ?? wallpaper.dominantColor,
      },
    },
    home: {
      nodesEnabled: e.home.nodesEnabled,
      networkHasTargets: e.home.networkHasTargets === true,
      defaultView: homeViewFor(e.home),
      views: e.home.views ?? {
        desktop: e.home.view,
        mobile: e.home.view,
      },
      listStyle: e.home.listStyle,
      metricPill: e.home.metricPill,
      region: {
        enabled: e.home.region.enabled,
      },
      speedUnit: e.home.speedUnit,
      offlineNodesLast: e.home.offlineNodesLast,
      tagsVisible: e.home.tagsVisible,
      ispRouteEnabled: e.preferences?.site?.["home.ispRoute"] !== false,
      fields: {
        ...e.home.fields,
      },
      regionMap: {
        enabled:
          e.home.region.enabled && e.home.region.showGlobe && !(matches && e.home.region.hideMobileGlobe),
        view: e.home.region.mapView,
        showMap: e.home.region.showGlobe,
        hideMobile: e.home.region.hideMobileGlobe,
        flags: e.home.region.mapFlags,
        speed: e.home.region.mapSpeed,
        arcs: e.home.region.mapArcs,
      },
      assetPreview: {
        visible: e.home.assetPreview.visible,
        valueDisplayMode: e.home.assetPreview.valueDisplayMode,
        digits: e.home.assetPreview.decimalPlaces,
        animation: e.home.assetPreview.enableAnimation,
      },
      networkEnabled: e.home.networkEnabled,
    },
    nodePage: {
      ipInfo: e.site.navigation.nodeInfoAllowed["ip-info"],
      networkQuality: e.site.navigation.nodeInfoAllowed["network-quality"],
      tabs: [
        ...new Set(
          [...e.stat.tabs.visible, ...e.stat.tabs.allowed].map((t) => {
            if (t === "status") {
              return "overview";
            }
            return t;
          }),
        ),
      ]
        .filter((t) => ["overview", "network-quality", "ip-info", "mtr-monitor"].includes(t))
        .map((id) => ({
          id,
          label: {
            overview: "概况",
            "network-quality": "网络质量",
            "ip-info": "IP 信息",
            "mtr-monitor": "路由监控",
          }[id],
          visible: e.stat.tabs.visible.includes(id === "overview" ? "status" : id),
          availability: e.stat.tabs.allowed.includes(id === "overview" ? "status" : id) ? "ok" : "denied",
        })),
    },
    networkQuality: {
      availability: e.networkQuality.locked ? "unsupported" : "ok",
      reason: e.networkQuality.locked ? "FEATURE_NOT_IN_PLAN" : null,
      defaultNodeScope: e.networkQuality.defaultNodeScope,
      maxCurves: e.networkQuality.maxCurves ?? 0,
      tooltipLimit: e.networkQuality.tooltipLimit ?? 6,
      curvePriority: e.networkQuality.curvePriority ?? "default",
    },
    serviceStatus: e.serviceStatus,
    pageAccess: {
      home: {
        availability: e.app.denied?.page === "home" ? "denied" : "ok",
        reason: null,
      },
      node: {
        availability:
          e.app.denied?.page === "stat" || (e.stat.guestDetailEnabled === false && !e.viewer.admin) ? "denied" : "ok",
        reason: null,
      },
      "network-quality": {
        availability: denied("network-quality") ? "denied" : "ok",
        reason: denied("network-quality") ? "NAV_ADMIN_ONLY" : null,
      },
      "service-status": {
        availability: denied("service-status") ? "denied" : "ok",
        reason: denied("service-status") ? "NAV_ADMIN_ONLY" : null,
      },
    },
    preview: e.preview ?? {
      active: false,
      themeId: null,
      isolated: false,
      dataMode: "live",
      mock: null,
    },
    themeSettings: freezeSettings(e.themeSettings),
    pages,
    viewer: {
      signedIn: e.viewer.admin === true,
      canLogin: e.viewer.canLogin,
      loginHref: "/login",
      logoutHref: "/logout",
      adminHref: "/admin",
      access: e.viewer.access ?? {
        kind: "public",
        sid: null,
      },
    },
  };
}
function createContextStore() {
  let e = readBootstrap();
  let u = readJsonScript("ds-theme");
  let a = window.matchMedia("(max-width: 768px)");
  let dark = document.documentElement.dataset.colorMode === "dark";
  let l = () => buildContext(e, u, dark, a.matches, location.origin);
  let store = createStore(l(), {
    equal: (c, h) => JSON.stringify(c) === JSON.stringify(h),
  });
  let request = createRequest(() => e);
  let source = createStore(e);
  let environmentStore = createStore(
    {
      dark,
      mobile: a.matches,
    },
    {
      equal: (c, h) => c.dark === h.dark && c.mobile === h.mobile,
    },
  );
  let t = () => {
    source.set(e);
    store.set(l());
    environmentStore.set({
      dark,
      mobile: a.matches,
    });
  };
  a.addEventListener("change", t);
  function m(c) {
    if (!c || c.v !== 1 || !c.home || !c.site || !c.theme || !c.viewer || !c.stat) {
      throw {
        code: "INVALID_DATA",
        message: "",
      };
    }
  }
  let g = () => {
    let c = cleanUrl(new URL(location.href));
    return `/api/public/bootstrap${c.page === "node" && c.params.sid ? `?sid=${encodeURIComponent(c.params.sid)}` : ""}`;
  };
  let d;
  return {
    store,
    source,
    environmentStore,
    request,
    themeId: u?.id ?? "static",
    bootstrap: () => e,
    environment: () => ({
      dark,
      mobile: a.matches,
    }),
    setDark(c) {
      dark = c;
      t();
    },
    async refresh(c) {
      let h = await request(g(), {
        signal: c,
      });
      if (c?.aborted) {
        throw {
          code: "ABORTED",
          message: "",
        };
      }
      m(h);
      e = { ...h, preview: e?.preview ?? h.preview }; // 是不是在预览，打开页面时就定了；这个接口里总是写「没有」
      t();
      return store.get();
    },
    updatePlugins(c) {
      if (e && c && typeof c === "object") {
        e = {
          ...e,
          plugins: {
            ...e.plugins,
            ...c,
          },
        };
        t();
      }
    },
    initialize() {
      return (d ??= (async () => {
        if (!e) {
          if (document.hidden) {
            await new Promise((resolve) => {
              let p = () => {
                if (!document.hidden) {
                  document.removeEventListener("visibilitychange", p);
                  resolve();
                }
              };
              document.addEventListener("visibilitychange", p);
            });
          }
          let c = await request("/api/public/bootstrap");
          m(c);
          e = c;
          t();
        }
        return store.get();
      })().catch((c) => {
        d = undefined;
        throw toSdkError(c);
      }));
    },
    dispose() {
      a.removeEventListener("change", t);
    },
  };
}
const MUTE_ATTR = "data-ds-theme-mute";
const MUTE_CSS = "*,*::before,*::after{transition:none!important}";
function createColorMode(e) {
  let u = window.matchMedia("(prefers-color-scheme: dark)");
  let a = readColorMode();
  let i = null;
  let l = null;
  let s = null;
  let c = null;
  let p = () => {
    if (l !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(l);
    }
    if (s !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(s);
    }
    if (c !== null) {
      clearTimeout(c);
    }
    l = null;
    s = null;
    c = null;
    if (i) {
      document.documentElement.offsetHeight;
      i.remove();
      i = null;
    }
  };
  let r = () => {
    if (!(typeof document === "undefined" || !document.head)) {
      if (l !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(l);
      }
      if (s !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(s);
      }
      if (c !== null) {
        clearTimeout(c);
      }
      l = null;
      s = null;
      if (!i || !i.isConnected) {
        i = document.head.querySelector(`style[${MUTE_ATTR}]`);
        if (!i) {
          i = document.createElement("style");
          i.setAttribute(MUTE_ATTR, "");
          i.textContent = MUTE_CSS;
          document.head.appendChild(i);
        }
      }
      if (typeof requestAnimationFrame === "function") {
        l = requestAnimationFrame(() => {
          l = null;
          s = requestAnimationFrame(() => {
            s = null;
            p();
          });
        });
      }
      c = setTimeout(p, 80);
    }
  };
  let t = () => resolveMode(a, e, u.matches);
  let m = createStore(t(), {
    equal: (o, h) => o.mode === h.mode && o.preference === h.preference,
  });
  let g = () => {
    let o = t();
    let colorMode = document.documentElement.dataset.colorMode;
    if (colorMode && colorMode !== o.mode) {
      r();
    }
    document.documentElement.dataset.colorMode = o.mode;
    m.set(o);
  };
  let d = (o) => {
    if (o.key === COLOR_MODE_KEY || o.key === null) {
      a = readColorMode();
      g();
    }
  };
  u.addEventListener("change", g);
  window.addEventListener("storage", d);
  g();
  return {
    api: {
      get: m.get,
      subscribe: m.subscribe,
      set(o) {
        a = o;
        saveColorMode(o);
        g();
      },
    },
    setDefault(o) {
      e = o;
      g();
    },
    dispose() {
      u.removeEventListener("change", g);
      window.removeEventListener("storage", d);
      p();
    },
  };
}
function createStorage(themeId) {
  let u = `ds-theme:${themeId}:`;
  let map = new Map();
  let i = false;
  let l = (r) => {
    if (!i) {
      try {
        return localStorage.getItem(u + r);
      } catch {
        i = true;
      }
    }
    return map.get(r) ?? null;
  };
  let s = (r, t) => {
    try {
      if (r === null) {
        return t;
      }
      return JSON.parse(r);
    } catch {
      return t;
    }
  };
  let cache = new Map();
  let p = (r) => {
    let t = cache.get(r);
    if (!t) {
      t = createStore(l(r), {
        start({ emit }) {
          let g = (d) => {
            if (!(d.storageArea && d.storageArea !== localStorage) && (d.key === u + r || d.key === null)) {
              let n = d.key === null ? null : d.newValue;
              map.set(r, n);
              emit(n);
            }
          };
          window.addEventListener("storage", g);
          return () => {
            window.removeEventListener("storage", g);
            cache.delete(r);
          };
        },
      });
      cache.set(r, t);
    }
    return t;
  };
  return {
    get: (r, t) => s(l(r), t),
    set(r, t) {
      let m = JSON.stringify(t);
      if (m === undefined) {
        throw new TypeError("偏好值必须可序列化为 JSON");
      }
      map.set(r, m);
      if (!i) {
        try {
          if (localStorage.getItem(u + r) !== m) {
            localStorage.setItem(u + r, m);
          }
        } catch {
          i = true;
        }
      }
      cache.get(r)?.set(m);
    },
    subscribe(r, t, m) {
      return p(r).subscribe((g, d) => m(s(g, t), d));
    },
  };
}
function createDom() {
  let e = null;
  let u = [];
  return {
    text(a, i) {
      if (a.textContent !== i) {
        a.textContent = i;
      }
    },
    batch(a) {
      u.push(a);
      if (e === null) {
        e = requestAnimationFrame(() => {
          e = null;
          let i = u;
          u = [];
          for (let l of i) {
            try {
              l();
            } catch (error) {
              console.error("[NodeluxTheme] DOM batch", error);
            }
          }
        });
      }
    },
  };
}
function createSparkline() {
  let weakMap = new WeakMap();
  return (u, a) => {
    let i = u.filter((n) => n !== null && Number.isFinite(n));
    if (!i.length || a.width <= 0 || a.height <= 0) {
      return "";
    }
    let l = Infinity;
    let s = -Infinity;
    for (let n of i) {
      l = Math.min(l, n);
      s = Math.max(s, n);
    }
    let c = (s - l || Math.abs(s) || 1) * 0.1;
    let p = weakMap.get(a);
    let r = a.min ?? (p && l >= p[0] ? p[0] : l - c);
    let t = a.max ?? (p && s <= p[1] ? p[1] : s + c);
    weakMap.set(a, [r, t]);
    let m = t - r || 1;
    let g = "";
    let d = false;
    u.forEach((n, o) => {
      if (n === null || !Number.isFinite(n)) {
        d = false;
        return;
      }
      let h = u.length > 1 ? (o * a.width) / (u.length - 1) : a.width / 2;
      let x = a.height * (1 - Math.max(0, Math.min(1, (n - r) / m)));
      g += `${d ? "L" : "M"}${+h.toFixed(2)},${+x.toFixed(2)}`;
      let A = u[o + 1];
      if (!d && (A == null || !Number.isFinite(A))) {
        let j = h + 1 <= a.width ? h + 1 : Math.max(0, h - 1);
        g += `L${+j.toFixed(2)},${+x.toFixed(2)}`;
      }
      d = true;
    });
    return g;
  };
}
const context = createContextStore();
const colorMode = createColorMode(context.store.get().appearance.defaultMode);
colorMode.api.subscribe((e) => context.setDark(e.mode === "dark"));
context.store.subscribe((e) => colorMode.setDefault(e.appearance.defaultMode));
let readyAt = null;
let runtime = null;
let initPromise = null;
const requireRuntime = () => {
  if (!runtime) {
    throw new SdkError("INIT_REQUIRED");
  }
  return runtime;
};
const isDevMode = () => document.querySelector('meta[name="nodelux-theme-dev"][content="1"]') !== null;
async function initRuntime() {
  let [e] = await Promise.all([import("./runtime"), context.initialize()]);
  runtime = e.createRuntime(context);
  if (!context.store.get().pages.length) {
    console.warn(
      '[NodeluxTheme] config.pages 为空：请注入 <script id="ds-theme" type="application/json">，包含主题 id 与 pages；否则路由不会接管页面。',
    );
  }
}
const capabilities = [
  "config",
  "configuration",
  "color-mode",
  "storage",
  "preferences",
  "router",
  "format",
  "dom",
  "sparkline",
  "assets",
  "connection",
  "nodes",
  "overview",
  "network",
  "node",
  "asset-preview",
  "features",
  "home-query",
  "network-quality",
  "appearance",
  "service-status",
  "theme-settings",
  "map",
  "icons",
  "preview",
];
const CAPABILITY_SET = new Set(capabilities);
const NodeluxTheme = Object.freeze({
  version: "1.1.0",
  contract: "1.0",
  capabilities,
  hasCapability(e) {
    return typeof e === "string" && CAPABILITY_SET.has(e);
  },
  init() {
    return (initPromise ??= initRuntime().catch((e) => {
      initPromise = null;
      throw toSdkError(e);
    }));
  },
  get config() {
    requireRuntime();
    return context.store.get();
  },
  get configuration() {
    return requireRuntime().configuration;
  },
  get connection() {
    return requireRuntime().connection;
  },
  get nodes() {
    return requireRuntime().nodes;
  },
  get overview() {
    return requireRuntime().overview;
  },
  get network() {
    return requireRuntime().network;
  },
  get assetPreview() {
    return requireRuntime().assetPreview;
  },
  get features() {
    return requireRuntime().features;
  },
  get appearance() {
    return requireRuntime().appearance;
  },
  get preferences() {
    return requireRuntime().preferences;
  },
  get homeQuery() {
    return requireRuntime().homeQuery;
  },
  node(e) {
    return requireRuntime().node(e);
  },
  get networkQuality() {
    return requireRuntime().networkQuality;
  },
  get serviceStatus() {
    return requireRuntime().serviceStatus;
  },
  get experimental() {
    return requireRuntime().experimental;
  },
  load(e) {
    return requireRuntime().load(e);
  },
  get format() {
    return requireRuntime().format;
  },
  colorMode: colorMode.api,
  storage: createStorage(context.themeId),
  get router() {
    return requireRuntime().router;
  },
  dom: createDom(),
  sparkline: createSparkline(),
  get assets() {
    return requireRuntime().assets;
  },
  get readyAt() {
    return readyAt;
  },
  ready() {
    if (readyAt === null) {
      readyAt = Date.now();
      window.dispatchEvent(new Event("ds-theme-ready"));
      let e = runtime;
      if (e && (context.store.get().preview.active || isDevMode())) {
        import("./self-check").then((u) => {
          u.startSelfCheck({
            config: context.store,
            route: e.router.route,
            href: e.router.href,
          });
        });
      }
    }
  },
});
window.NodeluxTheme = NodeluxTheme;
