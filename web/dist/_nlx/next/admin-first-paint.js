// 后台首屏脚本（同步执行，在页面代码加载前先套上主题、侧栏折叠状态和骨架屏，避免闪烁）
"use strict";
(() => {
  function x(e) {
    let t = document.getElementById(e);
    if (!t || !t.textContent) return null;
    try {
      return JSON.parse(t.textContent);
    } catch {
      return null;
    }
  }
  var _ = "dsThemeVars";
  function O(e, t = document.documentElement) {
    let a = (t.dataset[_] ?? "").split(",").filter(Boolean);
    (t.classList.toggle("dark", e.dark),
      (t.style.colorScheme = e.dark ? "dark" : "light"),
      (t.dataset.glass = e.glass ? "on" : "off"));
    let n = { ...e.vars },
      r = e.wallpaper;
    r
      ? ((n["--wallpaper-dominant"] = r.dominant),
        r.video ||
          ((n["--wallpaper-size"] = r.size),
          (n["--wallpaper-repeat"] = r.repeat),
          (n["--wallpaper-filter"] = r.filter),
          (n["--wallpaper-position"] = r.fixed ? "fixed" : "absolute"),
          (n["--wallpaper-height"] = r.fixed
            ? typeof CSS < "u" && CSS.supports?.("height", "100lvh")
              ? "100lvh"
              : "100vh"
            : "100%")),
        r.prewarm && !r.video
          ? ((n["--wallpaper-image"] =
              `url("${r.url.replace(/["\\]/g, "\\$&")}")`),
            (t.dataset.wallpaper = "image"))
          : delete t.dataset.wallpaper)
      : delete t.dataset.wallpaper;
    for (let o of a) o in n || t.style.removeProperty(o);
    for (let [o, s] of Object.entries(n)) t.style.setProperty(o, s);
    ((t.dataset[_] = Object.keys(n).join(",")), (t.dataset.dsThemeReady = "1"));
  }
  var V = "ds_wallpaper_luma";
  function D(e, t, a) {
    if (e === null) return 1.2;
    if (a >= 0.86) return 1;
    let n = e * t;
    if (!(n > 0)) return 1.6;
    let r = (0.86 - a) / (1 - a) / n;
    return Math.round(Math.min(1.6, Math.max(1, r)) * 100) / 100;
  }
  var Y = (e) => typeof e == "number" && e >= 0 && e <= 1;
  function N() {
    try {
      let e = JSON.parse(localStorage.getItem(V) || "{}");
      return !e || typeof e != "object" || Array.isArray(e)
        ? {}
        : Object.fromEntries(Object.entries(e).filter(([, t]) => Y(t)));
    } catch {
      return {};
    }
  }
  function b(e, t, a) {
    let n = e ?? t;
    return {
      preference: n,
      mode: n === "dark" || (n === "system" && a) ? "dark" : "light",
    };
  }
  var B = { COLOR_MODE_KEY: "theme_mode" };
  var F = B.COLOR_MODE_KEY;
  function k() {
    try {
      let e = localStorage.getItem(F);
      return e === "light" || e === "dark" || e === "system" ? e : null;
    } catch {
      return null;
    }
  }
  function m(e) {
    let t = String(e ?? "").trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t)
      ? t.length === 4
        ? `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toLowerCase()
        : t.toLowerCase()
      : "";
  }
  function h(e) {
    let t = m(e);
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
  function y(e) {
    return e.map((t) => Math.round(t)).join(", ");
  }
  function q([e, t, a]) {
    let n = e / 255,
      r = t / 255,
      o = a / 255,
      s = Math.max(n, r, o),
      i = Math.min(n, r, o),
      d = (s + i) / 2,
      c = 0,
      l = 0;
    if (s !== i) {
      let u = s - i;
      ((l = d > 0.5 ? u / (2 - s - i) : u / (s + i)),
        s === n
          ? (c = (r - o) / u + (r < o ? 6 : 0))
          : s === r
            ? (c = (o - n) / u + 2)
            : (c = (n - r) / u + 4),
        (c /= 6));
    }
    return { h: c * 360, s: l * 100, l: d * 100 };
  }
  function A(e, t, a) {
    let n = a;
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
  function X({ h: e, s: t, l: a }) {
    let n = (((e % 360) + 360) % 360) / 360,
      r = Math.max(0, Math.min(100, t)) / 100,
      o = Math.max(0, Math.min(100, a)) / 100;
    if (r === 0) return [o * 255, o * 255, o * 255];
    let s = o < 0.5 ? o * (1 + r) : o + r - o * r,
      i = 2 * o - s;
    return [
      A(i, s, n + 1 / 3) * 255,
      A(i, s, n) * 255,
      A(i, s, n - 1 / 3) * 255,
    ];
  }
  var Q = {
    light: { minL: 92, maxL: 100, maxS: 55 },
    dark: { minL: 4, maxL: 18, maxS: 50 },
  };
  function E(e, t) {
    let a = h(String(e ?? ""));
    if (!a) return "";
    let n = Q[t],
      r = q(a);
    return (
      (r.l = Math.min(Math.max(r.l, n.minL), n.maxL)),
      (r.s = Math.min(r.s, n.maxS)),
      g(X(r))
    );
  }
  function w(e) {
    let t = (n) => {
        let r = n / 255;
        return r <= 0.04045 ? r / 12.92 : ((r + 0.055) / 1.055) ** 2.4;
      },
      a = 0.2126 * t(e[0]) + 0.7152 * t(e[1]) + 0.0722 * t(e[2]);
    return a > 216 / 24389 ? 116 * Math.cbrt(a) - 16 : (24389 / 27) * a;
  }
  function S(e, t, a) {
    let n = Math.max(0, Math.min(1, a));
    return [0, 1, 2].map((r) => e[r] * n + t[r] * (1 - n));
  }
  var Z = [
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
    U = "__site_default__";
  function G(e) {
    return Z.find((t) => t.id === e) ?? null;
  }
  var te = "#3b82f6",
    ne = [10, 10, 10],
    M = [0, 0, 0],
    ae = 0.26,
    re = 0.7,
    se = 1.5,
    oe = [15, 23, 42],
    ie = 0.03;
  function le(e, t) {
    let a = {},
      n = E(e, "light"),
      r = h(n);
    n &&
      r &&
      ((a["--ds-surface"] = n),
      (a["--ds-surface-rgb"] = y(r)),
      (a["--ds-bg-light"] = g(S(oe, r, ie))));
    let o = h(E(t, "dark"));
    if (!r && !o) return a;
    let s = o ?? S(r, ne, ae),
      i = o ? S(o, M, re) : M,
      d = w(s) - w(i) >= se ? i : M;
    return (
      (a["--ds-surface-dark"] = g(s)),
      (a["--ds-surface-dark-rgb"] = y(s)),
      (a["--ds-bg-dark"] = g(d)),
      (a["--ds-bg-dark-rgb"] = y(d)),
      a
    );
  }
  function ce(e, t, a, n) {
    let r = a ? e.device.mobile : e.device.desktop,
      s =
        (t
          ? [r.nightUrl, e.nightUrl, r.dayUrl, e.dayUrl, e.url]
          : [r.dayUrl, e.dayUrl, e.url, r.nightUrl, e.nightUrl]
        )
          .map((c) => (typeof c == "string" ? c.trim() : ""))
          .find(Boolean) ?? "";
    if (!s) return null;
    let i = H(s, e, t, n),
      d = typeof e.url == "string" ? e.url.trim() : "";
    return (
      d && d !== s && (i.fallback = { ...H(d, e, t, n), prewarm: !1 }),
      i
    );
  }
  function H(e, t, a, n) {
    let r = e.startsWith("/") && !e.startsWith("//");
    if (!r)
      try {
        r = new URL(e, n).origin === n;
      } catch {
        r = !1;
      }
    let o = !1,
      s = !1;
    try {
      let c = new URL(e, n);
      ((o =
        c.origin === n &&
        /^\/(?:bgsvg\/day-(?:aurora|stream|arch)|assets\/bgsvg\/day-(?:aurora|stream|arch)\.[a-f\d]+)\.svg$/.test(
          c.pathname,
        )),
        (s =
          c.origin === n &&
          /^\/(?:bgsvg\/(?:day|night)-arch|assets\/bgsvg\/(?:day|night)-arch\.[a-f\d]+)\.svg$/.test(
            c.pathname,
          )));
    } catch {}
    let i = o ? 1 : Number.isFinite(t.brightness) ? t.brightness / 100 : 1,
      d = s ? 4 : t.blur.enabled && t.blur.amount > 0 ? t.blur.amount : 0;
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
        t.size === "repeat"
          ? "auto"
          : t.size === "contain"
            ? "contain"
            : "cover",
      repeat: t.size === "repeat" ? "repeat" : "no-repeat",
      filter: `brightness(${i}) blur(${d}px)`,
      dominant: m(t.dominantColor) || (a ? "#000000" : "#f8fafc"),
      brightness: i,
      daylight: o,
    };
  }
  function j(e, t, a, n) {
    let r = b(a.savedMode, e.defaultMode, a.systemDark),
      o = r.preference,
      s = r.mode === "dark",
      i =
        t.brandingPresetId && t.brandingPresetId !== U
          ? G(t.brandingPresetId)
          : null,
      d = m(i?.brandColor ?? e.brandColor),
      l = {
        "--ds-accent": (s && m(e.darkAccentOverride)) || d || te,
        ...le(
          i?.surfaceColor ?? e.surfaceColor,
          i?.surfaceColorDark ?? e.surfaceColorDark,
        ),
      };
    s &&
      m(e.darkAccentOverride) &&
      Object.assign(l, {
        "--ds-bg-dark": "#050505",
        "--ds-bg-dark-rgb": "5, 5, 5",
        "--ds-surface-dark": "#12070a",
        "--ds-surface-dark-rgb": "18, 7, 10",
        "--border-color":
          "color-mix(in srgb, var(--accent-color) 42%, rgba(255, 255, 255, 0.05))",
      });
    let u = e.glass,
      C =
        !a.glassDisabledByUrl &&
        (typeof t.glass == "boolean" ? t.glass : u.enabled);
    ((l["--glass-blur"] = `${Math.max(0, u.blur)}px`),
      (l["--glass-saturation"] = `${u.saturation}%`),
      (l["--glass-light-opacity"] = String(u.lightOpacity)),
      (l["--glass-dark-opacity"] = String(u.darkOpacity)));
    let f = (
        typeof t.wallpaperOff == "boolean"
          ? !t.wallpaperOff
          : e.wallpaper.enabled
      )
        ? ce(e.wallpaper, s, a.mobile, n)
        : null,
      p = f?.fallback && f.url === a.failedWallpaper ? f.fallback : f,
      L = null;
    if (!s && C && u.dayAutoLift && p && !p.daylight) {
      let v = 1.2;
      if (!p.video) {
        let P = a.wallpaperLuma?.[p.url];
        ((v = D(P ?? null, p.brightness, u.lightOpacity)),
          (P === void 0 || p.random) && (L = p.url));
      }
      v !== 1 && (l["--glass-brightness"] = String(v));
    }
    let K =
      e.customCss && !e.customCssOff && t.customCssOff !== !0
        ? e.customCss
        : null;
    return {
      mode: o,
      dark: s,
      glass: C,
      vars: l,
      wallpaper: p,
      customCss: K,
      pendingLuma: L,
    };
  }
  var de = [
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
      "ai-settings",
      "notification",
      "monitor",
      "servers",
      "settings",
    ],
    je = new Set(de),
    ue = {
      "/admin/dashboard": { page: "dashboard" },
      "/admin/scheduled-tasks": { page: "scheduled-tasks" },
      "/admin/groups": { page: "groups" },
      "/admin/merchants": { page: "merchants" },
      "/admin/file-management": { page: "file-management" },
      "/admin/ssh_scripts": { page: "ssh-scripts" },
      "/admin/log-management": { page: "log-management" },
      "/admin/audit": { page: "audit" },
      "/admin/autodiscovery": { page: "autodiscovery" },
      "/admin/plugins": { page: "plugins" },
      "/admin/analytics": { page: "analytics" },
      "/admin/billing-report": { page: "billing-report" },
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
      "/admin/personalization": { page: "personalization" },
      "/admin/ai-settings": { page: "ai-settings" },
      "/admin/notification": { page: "notification" },
      "/admin/monitor": { page: "monitor" },
      "/admin/servers": { page: "servers", view: "list" },
      "/admin/servers/add": { page: "servers", view: "add" },
      "/admin/settings": { page: "settings" },
      "/admin/setting": { page: "settings" },
      "/admin/advanced-settings": {
        page: "settings",
        defaultTab: "tab-database",
      },
    },
    pe = /^\/admin\/plugins\/([^/]+)\/pages\/([^/]+)$/,
    me = /^\/admin\/servers\/([^/]+)$/;
  function T(e) {
    try {
      return decodeURIComponent(e);
    } catch {
      return e;
    }
  }
  function ge(e) {
    let t = String(e || "")
      .split("#")[0]
      .split("?")[0];
    return t.length > 1 ? t.replace(/\/+$/, "") : t;
  }
  function I(e) {
    let t = ge(e),
      a = ue[t];
    if (a) return a;
    let n = pe.exec(t);
    if (n) return { page: "plugin-page", pluginId: T(n[1]), pageId: T(n[2]) };
    let r = me.exec(t);
    return r ? { page: "servers", view: "detail", sid: T(r[1]) } : null;
  }
  function fe() {
    let e = x("ds-admin-bootstrap");
    return e && e.v === 1 && e.viewer?.admin === !0 ? e : null;
  }
  function W() {
    let e = (t) => {
      try {
        return window.matchMedia(t).matches;
      } catch {
        return !1;
      }
    };
    return {
      savedMode: k(),
      systemDark: e("(prefers-color-scheme: dark)"),
      mobile: e("(max-width: 768px)"),
      glassDisabledByUrl: !1,
      wallpaperLuma: N(),
    };
  }
  function he(e) {
    let t = parseFloat(e.style.getPropertyValue("--app-inset-right")) || 0,
      a = Math.max(0, window.innerWidth - t);
    (e.classList.toggle("app-narrow", a < 1024),
      e.classList.toggle("app-compact", a >= 1024 && a < 1280),
      e.classList.toggle("app-small", a < 768),
      e.classList.toggle("app-tiny", a < 640));
  }
  function ye(e) {
    let t = !1,
      a = !1;
    try {
      let c = localStorage.getItem("admin-sidebar-state");
      if (c) {
        let l = JSON.parse(c);
        l &&
          (l.collapsePreferenceSet === !0 ||
            (l.collapsePreferenceSet === void 0 &&
              typeof l.collapsed == "boolean")) &&
          ((t = l.collapsed === !0), (a = !0));
      }
      if (!a) {
        let l = localStorage.getItem("sidebarCollapsed");
        l !== null && ((t = l === "true"), (a = !0));
      }
    } catch {}
    let n = !e.classList.contains("app-narrow"),
      r = e.classList.contains("app-compact"),
      o = parseFloat(e.style.getPropertyValue("--app-inset-right")) || 0,
      i = (r && o > 0) || (a ? t : r),
      d = n && i;
    (e.classList.toggle("admin-sidebar-precollapsed", d),
      d
        ? (e.dataset.adminSidebarCollapsed = "true")
        : delete e.dataset.adminSidebarCollapsed);
  }
  function Se() {
    try {
      if (!/(?:^|;\s*)nodelux_logged_out=1(?:;|$)/.test(document.cookie || ""))
        return;
      document.cookie = "nodelux_logged_out=; Path=/; Max-Age=0; SameSite=Lax";
      try {
        for (let a = sessionStorage.length - 1; a >= 0; a -= 1) {
          let n = sessionStorage.key(a);
          n && n.startsWith("ds:admin-swr:v1:") && sessionStorage.removeItem(n);
        }
      } catch {}
      let e = { type: "logout", ts: Date.now(), source: "server-logout" };
      if (typeof BroadcastChannel == "function")
        try {
          let t = new BroadcastChannel("nodelux-auth-state");
          (t.postMessage(e), t.close());
        } catch {}
      try {
        localStorage.setItem("nodelux:auth-state:v1", JSON.stringify(e));
      } catch {}
    } catch {}
  }
  function z() {
    let e = document.documentElement,
      t = fe();
    if (
      (he(e),
      ye(e),
      !t?.theme)
    ) {
      let a = W();
      e.classList.toggle(
        "dark",
        b(a.savedMode, "system", a.systemDark).mode === "dark",
      );
      return;
    }
    O(j(t.theme, {}, W(), location.origin), e);
  }
  try {
    Se();
  } catch {}
  try {
    (z(),
      window.addEventListener("pageshow", (e) => {
        e.persisted && z();
      }));
  } catch {}
  try {
    let e = I(location.pathname)?.page;
    e && (document.documentElement.dataset.adminSkel = e);
  } catch {}
})();
