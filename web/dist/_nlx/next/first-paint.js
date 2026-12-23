// 首帧脚本：应用挂载前先套上主题、配色和壁纸，避免闪一下
"use strict";
(() => {
  function h(e, t, r) {
    let n = e ?? t;
    return {
      preference: n,
      mode: n === "dark" || (n === "system" && r) ? "dark" : "light",
    };
  }
  var O = "dsThemeVars";
  function D(e, t = document.documentElement) {
    let r = (t.dataset[O] ?? "").split(",").filter(Boolean);
    (t.classList.toggle("dark", e.dark),
      (t.style.colorScheme = e.dark ? "dark" : "light"),
      (t.dataset.glass = e.glass ? "on" : "off"));
    let n = { ...e.vars },
      o = e.wallpaper;
    o
      ? ((n["--wallpaper-dominant"] = o.dominant),
        o.video ||
          ((n["--wallpaper-size"] = o.size),
          (n["--wallpaper-repeat"] = o.repeat),
          (n["--wallpaper-filter"] = o.filter),
          (n["--wallpaper-position"] = o.fixed ? "fixed" : "absolute"),
          (n["--wallpaper-height"] = o.fixed
            ? typeof CSS < "u" && CSS.supports?.("height", "100lvh")
              ? "100lvh"
              : "100vh"
            : "100%")),
        o.prewarm && !o.video
          ? ((n["--wallpaper-image"] =
              `url("${o.url.replace(/["\\]/g, "\\$&")}")`),
            (t.dataset.wallpaper = "image"))
          : delete t.dataset.wallpaper)
      : delete t.dataset.wallpaper;
    for (let s of r) s in n || t.style.removeProperty(s);
    for (let [s, a] of Object.entries(n)) t.style.setProperty(s, a);
    ((t.dataset[O] = Object.keys(n).join(",")), (t.dataset.dsThemeReady = "1"));
  }
  var le = "ds:theme:v1";
  function y(e) {
    let t = document.getElementById(e);
    if (!t || !t.textContent) return null;
    try {
      return JSON.parse(t.textContent);
    } catch {
      return null;
    }
  }
  function T() {
    let e = y("ds-bootstrap");
    return e && e.v === 1 ? e : null;
  }
  function H() {
    try {
      let e = localStorage.getItem(le);
      return e ? JSON.parse(e) : null;
    } catch {
      return null;
    }
  }
  function B(e) {
    try {
      let t = decodeURIComponent(e);
      return t && !t.includes("/") ? t : null;
    } catch {
      return null;
    }
  }
  function E(e) {
    let t = e.length > 1 ? e.replace(/\/+$/, "") : e;
    if (t === "/") return { page: "home" };
    if (t === "/access/passphrase") return { page: "passphrase" };
    if (t === "/service-status") return { page: "service-status" };
    if (t === "/network-quality") return { page: "network-quality" };
    let r = /^\/service-status\/services\/([^/]+)$/.exec(t);
    if (r) {
      let n = B(r[1]);
      return n ? { page: "service-detail", key: n } : null;
    }
    if (((r = /^\/stats\/([^/]+)$/.exec(t)), r)) {
      let n = B(r[1]);
      return n ? { page: "stat", sid: n } : null;
    }
    return null;
  }
  function F(e) {
    switch (e) {
      case "home":
      case "login":
      case "passphrase":
      case "service-status":
      case "network-quality":
        return { page: e };
      default:
        return null;
    }
  }
  var G = {
      homeView: "nodelux-home-view",
      homeNetwork: "nodelux-home-network",
      homeToolbarPanel: "dashboard-toolbar-panel",
    },
    p = {
      deviceDefinition(e, t = {}) {
        return e === "appearance"
          ? {
              key:
                "nodelux_guest_ui_" +
                (t.hostname || "").replace(/\./g, "_") +
                "_" +
                (t.port || "80"),
            }
          : e === "nodeTab"
            ? { key: "unified-tab:" + t.pathname + ":stat" }
            : e in G
              ? { key: G[e] }
              : null;
      },
    },
    k = (e) => p.deviceDefinition(e, typeof location > "u" ? {} : location);
  var ce = p.deviceDefinition("homeView").key,
    ue = (e) => e === "card" || e === "list";
  function U(e) {
    return e.views
      ? typeof navigator < "u" &&
        /Mobile|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
        ? e.views.mobile
        : e.views.desktop
      : e.view;
  }
  function K(e) {
    try {
      let t = localStorage.getItem(ce);
      if (ue(t)) return t;
    } catch {}
    return e;
  }
  var de = p.deviceDefinition("homeNetwork").key;
  function V(e) {
    try {
      let t = localStorage.getItem(de);
      if (t === "isp" || t === "aggregate") return t;
    } catch {}
    return e === "isp" ? "isp" : "aggregate";
  }
  function W() {
    let e =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--app-inset-right",
        ),
      ) || 0;
    return Math.max(0, window.innerWidth - e);
  }
  var ze = k("homeToolbarPanel").key;
  var me = "dashboard-toolbar-expanded";
  function j() {
    try {
      let e = localStorage.getItem(me);
      if (e !== null) return !!JSON.parse(e);
    } catch {}
    return W() >= 768;
  }
  function pe(e, t) {
    let r = e.replace(/^#/, "").split("/")[0];
    return r && t.includes(r) ? r : null;
  }
  function $(e) {
    if (location.hash) return pe(location.hash, e) ?? "status";
    let t = null;
    try {
      t = sessionStorage.getItem(
        p.deviceDefinition("nodeTab", { pathname: location.pathname }).key,
      );
    } catch {}
    return t && e.includes(t) ? t : "status";
  }
  function fe(e, t) {
    let r = t?.app?.denied;
    if (
      (r &&
        (e?.page === r.page ||
          (e?.page === "service-detail" && r.page === "service-status"))) ||
      (e?.page === "network-quality" && t?.networkQuality.locked)
    )
      return null;
    switch (e?.page) {
      case "home":
      case "stat":
      case "network-quality":
      case "service-status":
      case "service-detail":
      case "login":
      case "passphrase":
        return e.page;
      default:
        return null;
    }
  }
  function ge(e, t) {
    let r = K(e ? U(e.home) : "card"),
      n = j(),
      o =
        V(e?.preferences?.site?.["home.network"]) === "isp" &&
        !e?.app?.deniedPages?.includes("network-quality") &&
        (!e || e.home.fields.latency || e.home.fields.packetLoss);
    if (!e)
      return {
        view: r,
        listStyle: "framed",
        nodes: !0,
        network: !0,
        asset: !1,
        tags: !0,
        map: !0,
        mobileMap: !0,
        globe: !1,
        toolbarFlat: n,
        networkIsp: o,
      };
    let {
      nodesEnabled: s,
      networkEnabled: a,
      assetPreview: i,
      region: l,
      listStyle: c,
    } = e.home;
    return {
      view: r,
      listStyle: c,
      nodes: s,
      network: a,
      asset: i.visible,
      tags: l.enabled,
      map: l.enabled && l.showGlobe,
      mobileMap: !l.hideMobileGlobe,
      globe: l.mapView === "3d",
      toolbarFlat: n,
      networkIsp: o,
      empty: !!t?.data && Object.keys(t.data).length === 0,
      admin: e.viewer?.admin === !0,
    };
  }
  function be(e) {
    let t = e ? $([...e.stat.tabs.allowed, ...e.stat.tabs.tools]) : "status";
    return t === "status" || t === "ip-info" || t === "network-quality"
      ? t
      : "tool";
  }
  function q(e, t, r, n) {
    let o = fe(t, r);
    if (!o) return;
    let s = e.dataset;
    if (((s.skel = o), o === "home")) {
      let a = ge(r, n);
      (e.querySelectorAll?.("[data-home-skeleton-nodes]").forEach((i) => {
        i.hidden = a.empty === !0;
      }),
        e.querySelectorAll?.("[data-home-skeleton-empty]").forEach((i) => {
          i.hidden =
            !a.empty ||
            i.dataset.homeSkeletonEmpty !== (a.admin ? "admin" : "guest");
        }),
        (s.skelView = a.view),
        a.listStyle === "split" && (s.skelListSplit = ""),
        !a.nodes && !a.network
          ? (s.skelNoCards = "")
          : a.nodes
            ? a.network || (s.skelNoNetwork = "")
            : (s.skelNoNodes = ""),
        a.tags || (s.skelNoTags = ""),
        a.map ? a.mobileMap || (s.skelNoMobileMap = "") : (s.skelNoMap = ""),
        a.globe && (s.skelGlobe = ""),
        a.toolbarFlat && (s.skelToolbarFlat = ""),
        a.networkIsp && (s.skelNetIsp = ""));
    }
    (o === "stat" && (s.skelTab = be(r)),
      (o === "service-status" || o === "service-detail") &&
        r?.serviceStatus.standalone &&
        (s.skelNochrome = ""));
  }
  var he = "ds_wallpaper_luma";
  function J(e, t, r) {
    if (e === null) return 1.2;
    if (r >= 0.86) return 1;
    let n = e * t;
    if (!(n > 0)) return 1.6;
    let o = (0.86 - r) / (1 - r) / n;
    return Math.round(Math.min(1.6, Math.max(1, o)) * 100) / 100;
  }
  var ye = (e) => typeof e == "number" && e >= 0 && e <= 1;
  function z() {
    try {
      let e = JSON.parse(localStorage.getItem(he) || "{}");
      return !e || typeof e != "object" || Array.isArray(e)
        ? {}
        : Object.fromEntries(Object.entries(e).filter(([, t]) => ye(t)));
    } catch {
      return {};
    }
  }
  var Y = { COLOR_MODE_KEY: "theme_mode" };
  var X = Y.COLOR_MODE_KEY;
  function M() {
    try {
      let e = localStorage.getItem(X);
      return e === "light" || e === "dark" || e === "system" ? e : null;
    } catch {
      return null;
    }
  }
  function ke() {
    return k("appearance").key;
  }
  function Q(e) {
    if (e) return {};
    try {
      let t = localStorage.getItem(ke()),
        r = t ? JSON.parse(t) : null;
      if (!r || typeof r != "object" || Array.isArray(r)) return {};
      let n = r,
        o = {};
      return (
        typeof n.brandingPresetId == "string" &&
          (o.brandingPresetId = n.brandingPresetId),
        typeof n.glass == "boolean" && (o.glass = n.glass),
        (n.wallpaperOff === !0 || n.wallpaperOff === !1) &&
          (o.wallpaperOff = n.wallpaperOff),
        (n.customCssOff === !0 || n.customCssOff === !1) &&
          (o.customCssOff = n.customCssOff),
        o
      );
    } catch {
      return {};
    }
  }
  function f(e) {
    let t = String(e ?? "").trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t)
      ? t.length === 4
        ? `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toLowerCase()
        : t.toLowerCase()
      : "";
  }
  function S(e) {
    let t = f(e);
    return t
      ? [
          parseInt(t.slice(1, 3), 16),
          parseInt(t.slice(3, 5), 16),
          parseInt(t.slice(5, 7), 16),
        ]
      : null;
  }
  function g(e) {
    return (
      "#" +
      e
        .map((t) =>
          Math.max(0, Math.min(255, Math.round(t)))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  }
  function v(e) {
    return e.map((t) => Math.round(t)).join(", ");
  }
  function Se([e, t, r]) {
    let n = e / 255,
      o = t / 255,
      s = r / 255,
      a = Math.max(n, o, s),
      i = Math.min(n, o, s),
      l = (a + i) / 2,
      c = 0,
      d = 0;
    if (a !== i) {
      let u = a - i;
      ((d = l > 0.5 ? u / (2 - a - i) : u / (a + i)),
        a === n
          ? (c = (o - s) / u + (o < s ? 6 : 0))
          : a === o
            ? (c = (s - n) / u + 2)
            : (c = (n - o) / u + 4),
        (c /= 6));
    }
    return { h: c * 360, s: d * 100, l: l * 100 };
  }
  function L(e, t, r) {
    let n = r;
    return (
      n < 0 && (n += 1),
      n > 1 && (n -= 1),
      n < 1 / 6
        ? e + (t - e) * 6 * n
        : n < 1 / 2
          ? t
          : n < 2 / 3
            ? e + (t - e) * (2 / 3 - n) * 6
            : e
    );
  }
  function ve({ h: e, s: t, l: r }) {
    let n = (((e % 360) + 360) % 360) / 360,
      o = Math.max(0, Math.min(100, t)) / 100,
      s = Math.max(0, Math.min(100, r)) / 100;
    if (o === 0) return [s * 255, s * 255, s * 255];
    let a = s < 0.5 ? s * (1 + o) : s + o - s * o,
      i = 2 * s - a;
    return [
      L(i, a, n + 1 / 3) * 255,
      L(i, a, n) * 255,
      L(i, a, n - 1 / 3) * 255,
    ];
  }
  var xe = {
    light: { minL: 92, maxL: 100, maxS: 55 },
    dark: { minL: 4, maxL: 18, maxS: 50 },
  };
  function P(e, t) {
    let r = S(String(e ?? ""));
    if (!r) return "";
    let n = xe[t],
      o = Se(r);
    return (
      (o.l = Math.min(Math.max(o.l, n.minL), n.maxL)),
      (o.s = Math.min(o.s, n.maxS)),
      g(ve(o))
    );
  }
  function C(e) {
    let t = (n) => {
        let o = n / 255;
        return o <= 0.04045 ? o / 12.92 : ((o + 0.055) / 1.055) ** 2.4;
      },
      r = 0.2126 * t(e[0]) + 0.7152 * t(e[1]) + 0.0722 * t(e[2]);
    return r > 216 / 24389 ? 116 * Math.cbrt(r) - 16 : (24389 / 27) * r;
  }
  function x(e, t, r) {
    let n = Math.max(0, Math.min(1, r));
    return [0, 1, 2].map((o) => e[o] * n + t[o] * (1 - n));
  }
  var we = [
      {
        id: "vercel-black",
        label: "Vercel \u7EAF\u9ED1",
        brandColor: "#3b82f6",
        surfaceColor: "#ffffff",
        surfaceColorDark: "#0a0a0a",
      },
      {
        id: "graphite-gray",
        label: "\u77F3\u58A8\u6DF1\u7070",
        brandColor: "#8b949e",
        surfaceColor: "#f4f4f5",
        surfaceColorDark: "#171717",
      },
      {
        id: "classic-blue-black",
        label: "\u7ECF\u5178\u84DD\u9ED1",
        brandColor: "#3b82f6",
        surfaceColor: "#f8fafc",
        surfaceColorDark: "#0f172a",
      },
      {
        id: "warm-black",
        label: "\u6696\u9ED1",
        brandColor: "#f59e0b",
        surfaceColor: "#faf7f2",
        surfaceColorDark: "#1a1210",
      },
      {
        id: "cool-black",
        label: "\u51B7\u9ED1",
        brandColor: "#06b6d4",
        surfaceColor: "#f3f8fb",
        surfaceColorDark: "#0b1820",
      },
    ],
    Z = "__site_default__";
  function ee(e) {
    return we.find((t) => t.id === e) ?? null;
  }
  var Ee = "#3b82f6",
    Me = [10, 10, 10],
    I = [0, 0, 0],
    Le = 0.26,
    Pe = 0.7,
    Ce = 1.5,
    Ie = [15, 23, 42],
    Re = 0.03;
  function Ae(e, t) {
    let r = {},
      n = P(e, "light"),
      o = S(n);
    n &&
      o &&
      ((r["--ds-surface"] = n),
      (r["--ds-surface-rgb"] = v(o)),
      (r["--ds-bg-light"] = g(x(Ie, o, Re))));
    let s = S(P(t, "dark"));
    if (!o && !s) return r;
    let a = s ?? x(o, Me, Le),
      i = s ? x(s, I, Pe) : I,
      l = C(a) - C(i) >= Ce ? i : I;
    return (
      (r["--ds-surface-dark"] = g(a)),
      (r["--ds-surface-dark-rgb"] = v(a)),
      (r["--ds-bg-dark"] = g(l)),
      (r["--ds-bg-dark-rgb"] = v(l)),
      r
    );
  }
  function Ne(e, t, r, n) {
    let o = r ? e.device.mobile : e.device.desktop,
      a =
        (t
          ? [o.nightUrl, e.nightUrl, o.dayUrl, e.dayUrl, e.url]
          : [o.dayUrl, e.dayUrl, e.url, o.nightUrl, e.nightUrl]
        )
          .map((c) => (typeof c == "string" ? c.trim() : ""))
          .find(Boolean) ?? "";
    if (!a) return null;
    let i = te(a, e, t, n),
      l = typeof e.url == "string" ? e.url.trim() : "";
    return (
      l && l !== a && (i.fallback = { ...te(l, e, t, n), prewarm: !1 }),
      i
    );
  }
  function te(e, t, r, n) {
    let o = e.startsWith("/") && !e.startsWith("//");
    if (!o)
      try {
        o = new URL(e, n).origin === n;
      } catch {
        o = !1;
      }
    let s = !1,
      a = !1;
    try {
      let c = new URL(e, n);
      ((s =
        c.origin === n &&
        /^\/(?:bgsvg\/day-(?:aurora|stream|arch)|assets\/bgsvg\/day-(?:aurora|stream|arch)\.[a-f\d]+)\.svg$/.test(
          c.pathname,
        )),
        (a =
          c.origin === n &&
          /^\/(?:bgsvg\/(?:day|night)-arch|assets\/bgsvg\/(?:day|night)-arch\.[a-f\d]+)\.svg$/.test(
            c.pathname,
          )));
    } catch {}
    let i = s ? 1 : Number.isFinite(t.brightness) ? t.brightness / 100 : 1,
      l = a ? 4 : t.blur.enabled && t.blur.amount > 0 ? t.blur.amount : 0;
    return {
      url: e,
      video: /\.(mp4|webm|ogg)(\?.*)?$/i.test(e),
      random: t.sourceMode === "random-api",
      prewarm:
        t.sourceMode !== "random-api" &&
        o &&
        !e.startsWith("/api/wallpaper-proxy?"),
      fixed: t.fixed,
      size:
        t.size === "repeat"
          ? "auto"
          : t.size === "contain"
            ? "contain"
            : "cover",
      repeat: t.size === "repeat" ? "repeat" : "no-repeat",
      filter: `brightness(${i}) blur(${l}px)`,
      dominant: f(t.dominantColor) || (r ? "#000000" : "#f8fafc"),
      brightness: i,
      daylight: s,
    };
  }
  function ne(e, t, r, n) {
    let o = h(r.savedMode, e.defaultMode, r.systemDark),
      s = o.preference,
      a = o.mode === "dark",
      i =
        t.brandingPresetId && t.brandingPresetId !== Z
          ? ee(t.brandingPresetId)
          : null,
      l = f(i?.brandColor ?? e.brandColor),
      d = {
        "--ds-accent": (a && f(e.darkAccentOverride)) || l || Ee,
        ...Ae(
          i?.surfaceColor ?? e.surfaceColor,
          i?.surfaceColorDark ?? e.surfaceColorDark,
        ),
      };
    a &&
      f(e.darkAccentOverride) &&
      Object.assign(d, {
        "--ds-bg-dark": "#050505",
        "--ds-bg-dark-rgb": "5, 5, 5",
        "--ds-surface-dark": "#12070a",
        "--ds-surface-dark-rgb": "18, 7, 10",
        "--border-color":
          "color-mix(in srgb, var(--accent-color) 42%, rgba(255, 255, 255, 0.05))",
      });
    let u = e.glass,
      R =
        !r.glassDisabledByUrl &&
        (typeof t.glass == "boolean" ? t.glass : u.enabled);
    ((d["--glass-blur"] = `${Math.max(0, u.blur)}px`),
      (d["--glass-saturation"] = `${u.saturation}%`),
      (d["--glass-light-opacity"] = String(u.lightOpacity)),
      (d["--glass-dark-opacity"] = String(u.darkOpacity)));
    let b = (
        typeof t.wallpaperOff == "boolean"
          ? !t.wallpaperOff
          : e.wallpaper.enabled
      )
        ? Ne(e.wallpaper, a, r.mobile, n)
        : null,
      m = b?.fallback && b.url === r.failedWallpaper ? b.fallback : b,
      A = null;
    if (!a && R && u.dayAutoLift && m && !m.daylight) {
      let w = 1.2;
      if (!m.video) {
        let N = r.wallpaperLuma?.[m.url];
        ((w = J(N ?? null, m.brightness, u.lightOpacity)),
          (N === void 0 || m.random) && (A = m.url));
      }
      w !== 1 && (d["--glass-brightness"] = String(w));
    }
    let ae =
      e.customCss && !e.customCssOff && t.customCssOff !== !0
        ? e.customCss
        : null;
    return {
      mode: s,
      dark: a,
      glass: R,
      vars: d,
      wallpaper: m,
      customCss: ae,
      pendingLuma: A,
    };
  }
  function re() {
    let e = !1;
    try {
      let r = new URLSearchParams(location.search);
      e = r.get("noglass") === "1" || r.get("gl") === "0";
    } catch {}
    let t = (r) => {
      try {
        return window.matchMedia(r).matches;
      } catch {
        return !1;
      }
    };
    return {
      savedMode: M(),
      systemDark: t("(prefers-color-scheme: dark)"),
      mobile: t("(max-width: 768px)"),
      glassDisabledByUrl: e,
      wallpaperLuma: z(),
    };
  }
  function _e() {
    let e = E(location.pathname)?.page,
      t = e ? y("ds-page-assets")?.[e] : null;
    if (!t) return;
    let r = (n, o, s) => {
      let a = document.createElement("link");
      ((a.rel = n),
        (a.href = o),
        s && ((a.as = s), s === "style" && (a.crossOrigin = "anonymous")),
        document.head.appendChild(a));
    };
    for (let n of t.css) r("preload", n, "style");
    for (let n of t.js) r("modulepreload", n);
  }
  function oe() {
    let e = T(),
      t = e ? e.theme : H(),
      r = document.documentElement;
    if (
      (r.style.removeProperty("--app-inset-right"), !t)
    ) {
      let o = re();
      r.classList.toggle(
        "dark",
        h(o.savedMode, "system", o.systemDark).mode === "dark",
      );
      return;
    }
    let n = e ? e.viewer.admin : !1;
    D(ne(t, Q(n), re(), location.origin), r);
  }
  try {
    _e();
  } catch {}
  try {
    (oe(),
      window.addEventListener("pageshow", (e) => {
        e.persisted && oe();
      }));
  } catch {}
  try {
    let e = () =>
      q(
        document.documentElement,
        location.pathname === "/login" ? F("login") : E(location.pathname),
        T(),
        y("ds-snapshot"),
      );
    (e(),
      document.addEventListener(
        "DOMContentLoaded",
        () => {
          document.documentElement.dataset.skel && e();
        },
        { once: !0 },
      ));
  } catch {}
})();
