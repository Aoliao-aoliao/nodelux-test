import { useRef, useState, useEffect } from "react";
import { filterActions } from "./filters";
import { shortSpeed, splitSpeed, formatPercent } from "./format";
import { tooltip } from "./ui-core";
import { flagUrl } from "./flag-assets";
import { isCountryCode, onlineState } from "./home-sdk";
import { loadWorldOutline, useGeoFocus, geoFocusStore } from "./HomePage";
import { COUNTRY_COORDINATES } from "../orbit/country-coordinates";
import "./node-view";
import "./shared-utils";
import "./shared-libs";
import "./traffic-libs";
import "./runtime";
import "./http";
import "./app";
import "./network-target-isp";
import "./purchase-premium";
import "./world-map";
const LAT_TOP = 76;
const LAT_BOTTOM = -50;
function flatLayout(n, t) {
  const scale = Math.min(n / 360, (t * 0.96) / (LAT_TOP - LAT_BOTTOM));
  return {
    scale,
    ox: (n - 360 * scale) / 2,
    oy: (t - (LAT_TOP - LAT_BOTTOM) * scale) / 2,
  };
}
function flatProject(flat, t, s) {
  return [
    flat.ox + (t + 180) * flat.scale,
    flat.oy + (LAT_TOP - s) * flat.scale,
  ];
}
function flatUnproject(flat, t, s) {
  return [
    (t - flat.ox) / flat.scale - 180,
    LAT_TOP - (s - flat.oy) / flat.scale,
  ];
}
const DEG = Math.PI / 180;
function toVector(n, t) {
  const s = t * DEG;
  const e = n * DEG;
  return [Math.cos(s) * Math.sin(e), Math.sin(s), Math.cos(s) * Math.cos(e)];
}
function globeTrig(n) {
  return {
    sinL: Math.sin(n.lng0 * DEG),
    cosL: Math.cos(n.lng0 * DEG),
    sinP: Math.sin(n.lat0 * DEG),
    cosP: Math.cos(n.lat0 * DEG),
  };
}
function globeProject(globe, t, s, e, i) {
  const r = s * t.cosL - i * t.sinL;
  const o = s * t.sinL + i * t.cosL;
  const l = e * t.cosP - o * t.sinP;
  const a = e * t.sinP + o * t.cosP;
  return [globe.cx + globe.r * r, globe.cy - globe.r * l, a];
}
function globeUnproject(globe, t, s) {
  const e = (t - globe.cx) / globe.r;
  const i = (globe.cy - s) / globe.r;
  const r = e * e + i * i;
  if (r > 1) {
    return null;
  }
  const o = Math.sqrt(1 - r);
  const l = globeTrig(globe);
  const a = i * l.cosP + o * l.sinP;
  const h = -i * l.sinP + o * l.cosP;
  const p = e * l.cosL + h * l.sinL;
  const u = -e * l.sinL + h * l.cosL;
  const c = Math.asin(Math.max(-1, Math.min(1, a))) / DEG;
  return [Math.atan2(p, u) / DEG, c];
}
function wrapLng(n) {
  return ((((n + 180) % 360) + 360) % 360) - 180;
}
function slerp(n, t, s) {
  const e = Math.max(-1, Math.min(1, n[0] * t[0] + n[1] * t[1] + n[2] * t[2]));
  const i = Math.acos(e);
  if (i < 0.000001) {
    return n;
  }
  const r = Math.sin(i);
  const o = Math.sin((1 - s) * i) / r;
  const l = Math.sin(s * i) / r;
  return [n[0] * o + t[0] * l, n[1] * o + t[1] * l, n[2] * o + t[2] * l];
}
const FRAME_MS = 1000 / 24;
const AUTO_SPIN = 0.006;
const lat0 = 18;
const MAX_ZOOM = 7;
const MIN_ZOOM = 0.5;
const ZOOM_STEP = 0.25;
const DOT_STYLE = {
  dark: {
    back: 0.12,
    dot: 0.5,
    spread: 2.5,
  },
  light: {
    back: 0.22,
    dot: 0.42,
    spread: 3,
  },
};
const LAND_STYLE = {
  dark: {
    back: 0.35,
    fill: 0.14,
    border: 0.72,
  },
  light: {
    back: 0.45,
    fill: 0.11,
    border: 0.65,
  },
  borderWidth: 0.75,
};
function monoColor(n, t) {
  if (n === "W") {
    return `rgba(255, 255, 255, ${t})`;
  }
  return `rgba(0, 0, 0, ${t})`;
}
const GLOBE_LINES = {
  backLandShrink: 0.92,
  graticuleClipInset: 1.5,
  graticuleMajorWidth: 0.75,
  graticuleMinorWidth: 0.55,
  rimLineWidth: 1.1,
  rimRadiusOffset: 0.5,
  edgeLineWidth: 1,
  edgeRadiusOffset: 0.5,
};
const GLOBE_STYLE = {
  light: {
    backLandMul: 0.85,
    backLandBands: [
      {
        min: -0.95,
        max: -0.52,
        alpha: 0.09,
        scale: 0.68,
      },
      {
        min: -0.52,
        max: -0.15,
        alpha: 0.05,
        scale: 0.58,
      },
    ],
    dome: [
      [0, "W", 0.3],
      [0.38, "W", 0.07],
      [0.72, "K", 0],
      [0.9, "K", 0.04],
      [1, "W", 0.1],
    ],
    fresnel: [
      [0, "W", 0],
      [0.55, "W", 0],
      [0.84, "K", 0.025],
      [0.95, "W", 0.14],
      [1, "W", 0.3],
    ],
    specRing: [
      [0, "W", 0],
      [0.32, "W", 0.08],
      [0.66, "W", 0.22],
      [0.84, "W", 0.42],
      [0.95, "W", 0.16],
      [1, "W", 0],
    ],
    specMask: [
      [0, 1],
      [0.28, 0.42],
      [0.52, 0],
      [0.78, 0.06],
      [1, 0.45],
    ],
    rim: [
      [0, "W", 0.62],
      [0.32, "W", 0.3],
      [0.68, "W", 0],
      [1, "W", 0.34],
    ],
    edgeAlpha: 0.12,
    graticule: [
      [0, 0.095],
      [0.55, 0.055],
      [0.88, 0.025],
      [1, 0.01],
    ],
    graticuleAlpha: {
      major: 1,
      minor: 0.78,
    },
    graticuleFallbackAlpha: 0.05,
  },
  dark: {
    backLandMul: 1,
    backLandBands: [
      {
        min: -0.95,
        max: -0.52,
        alpha: 0.09,
        scale: 0.68,
      },
      {
        min: -0.52,
        max: -0.15,
        alpha: 0.05,
        scale: 0.58,
      },
    ],
    dome: [
      [0, "W", 0.05],
      [0.35, "W", 0.015],
      [0.7, "K", 0],
      [0.9, "K", 0.14],
      [1, "W", 0.04],
    ],
    fresnel: [
      [0, "W", 0],
      [0.55, "W", 0.012],
      [0.84, "W", 0.042],
      [0.95, "W", 0.1],
      [1, "W", 0.22],
    ],
    specRing: [
      [0, "W", 0],
      [0.32, "W", 0.025],
      [0.66, "W", 0.1],
      [0.84, "W", 0.19],
      [0.95, "W", 0.08],
      [1, "W", 0],
    ],
    specMask: [
      [0, 1],
      [0.28, 0.42],
      [0.52, 0],
      [0.78, 0.06],
      [1, 0.45],
    ],
    rim: [
      [0, "W", 0.5],
      [0.3, "W", 0.18],
      [0.65, "W", 0.08],
      [1, "W", 0.24],
    ],
    edgeAlpha: 0,
    graticule: [
      [0, 0.105],
      [0.55, 0.06],
      [0.88, 0.028],
      [1, 0.01],
    ],
    graticuleAlpha: {
      major: 1,
      minor: 0.78,
    },
    graticuleFallbackAlpha: 0.05,
  },
};
const ZOOM_TIERS = [
  {
    min: 0,
    max: 0.2,
    scale: 0.76,
    landK: 0.22,
    regionK: 0.3,
  },
  {
    min: 0.2,
    max: 0.4,
    scale: 0.86,
    landK: 0.44,
    regionK: 0.54,
  },
  {
    min: 0.4,
    max: 0.6,
    scale: 0.93,
    landK: 0.68,
    regionK: 0.76,
  },
  {
    min: 0.6,
    max: 0.78,
    scale: 0.99,
    landK: 0.88,
    regionK: 0.92,
  },
  {
    min: 0.78,
    max: Infinity,
    scale: 1.05,
    landK: 1.04,
    regionK: 1,
  },
];
function buildGraticule() {
  const n = [];
  for (let t = -60; t <= 60; t += 30) {
    const s = [];
    for (let e = -180; e <= 180; e += 4) {
      s.push(toVector(e, t));
    }
    n.push({
      pts: s,
      major: t === 0,
    });
  }
  for (let t = -180; t < 180; t += 30) {
    const s = [];
    for (let e = -75; e <= 75; e += 4) {
      s.push(toVector(t, e));
    }
    n.push({
      pts: s,
      major: t === 0 || Math.abs(t) === 180,
    });
  }
  return n;
}
const GRATICULE = buildGraticule();
const LIGHT_DIR = [-0.36, 0.4, 0.84];
function dotShade(n, t, s, e, i, r) {
  const o = 1 / Math.max(1, s);
  const l = (e - n) * o;
  const a = (t - i) * o;
  const h = Math.max(0, LIGHT_DIR[0] * l + LIGHT_DIR[1] * a + LIGHT_DIR[2] * r);
  return r ** 0.78 * (0.28 + 0.72 * h ** 1.15);
}
function drawDot(n, t, s, e, i, r, o) {
  const l = Math.abs(r);
  if (l > 0.92) {
    n.moveTo(e + o, i);
    n.arc(e, i, o, 0, Math.PI * 2);
    return;
  }
  const a = o * Math.max(0.3, l);
  const h = Math.atan2(i - s, e - t);
  n.moveTo(e + a * Math.cos(h), i + a * Math.sin(h));
  n.ellipse(e, i, a, o, h, 0, Math.PI * 2);
}
let rgbCache = null;
function parseRgb(n) {
  if (!n) {
    return null;
  }
  if (!rgbCache) {
    const e = document.createElement("canvas");
    e.width = 1;
    e.height = 1;
    rgbCache = e.getContext("2d");
  }
  if (!rgbCache) {
    return null;
  }
  rgbCache.fillStyle = "transparent";
  rgbCache.fillStyle = n.trim();
  const I_fillStyle = rgbCache.fillStyle;
  if (I_fillStyle === "rgba(0, 0, 0, 0)") {
    return null;
  }
  if (I_fillStyle.startsWith("#") && I_fillStyle.length === 7) {
    return [
      parseInt(I_fillStyle.slice(1, 3), 16),
      parseInt(I_fillStyle.slice(3, 5), 16),
      parseInt(I_fillStyle.slice(5, 7), 16),
    ];
  }
  const s = I_fillStyle.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (s) {
    return [parseInt(s[1], 10), parseInt(s[2], 10), parseInt(s[3], 10)];
  }
  return null;
}
const cssVar = (n) =>
  getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function readPalette() {
  const base = cssVar("--secondary-text-color");
  const t = cssVar("--text-color");
  return {
    base,
    dot: t,
    ok: cssVar("--status-online-color"),
    partial: cssVar("--warning-color"),
    down: cssVar("--status-offline-color"),
    accent: cssVar("--accent-color"),
    text: t,
    surface: cssVar("--bg-color"),
    label: cssVar("--card-surface-bg") || cssVar("--card-bg-color"),
    down2: cssVar("--success-color"),
    up2: cssVar("--accent-color"),
    dark: document.documentElement.classList.contains("dark"),
    baseRgb: parseRgb(base),
    textRgb: parseRgb(t),
  };
}
const clampLat = (n) => Math.max(-55, Math.min(65, n));
const MAX_DOT = 6;
const MIN_DOT = 1;
function arcDistance(n, t) {
  const s = toVector(n[0], n[1]);
  const e = toVector(t[0], t[1]);
  return Math.acos(
    Math.max(-1, Math.min(1, s[0] * e[0] + s[1] * e[1] + s[2] * e[2])),
  );
}
class GeoRenderer {
  constructor(t, s, e, i) {
    this.canvas = t;
    this.zone = s;
    this.world = e;
    this.cb = i;
    this.base = document.createElement("canvas");
    this.baseDirty = true;
    this.palette = readPalette();
    this.regions = [];
    this.byCode = new Map();
    this.mode = "2d";
    this.opts = {
      flags: true,
      speed: false,
      arcs: false,
    };
    this.selected = null;
    this.hover = null;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.flat = {
      scale: 1,
      ox: 0,
      oy: 0,
    };
    this.globe = {
      cx: 0,
      cy: 0,
      r: 1,
      lng0: 100,
      lat0,
    };
    this.globeByCode = new Map();
    this.glassBack = document.createElement("canvas");
    this.glassFront = document.createElement("canvas");
    this.glassKey = "";
    this.flags = new Map();
    this.raf = 0;
    this.lastFrame = 0;
    this.onScreen = true;
    this.drag = null;
    this.inertia = null;
    this.target = null;
    this.resumeAt = 0;
    this.suppressClick = false;
    this.flights = [];
    this.nextFlight = 0;
    this.reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.cleanup = [];
    this.ctx = t.getContext("2d");
    const r = e.globe.codes.length;
    this.gx = new Float32Array(r);
    this.gy = new Float32Array(r);
    this.gz = new Float32Array(r);
    this.gShade = new Float32Array(r);
    e.globe.codes.forEach((o, l) => {
      const a = this.globeByCode.get(o);
      if (a) {
        a.push(l);
      } else {
        this.globeByCode.set(o, [l]);
      }
    });
    this.io = new IntersectionObserver((o) => {
      this.onScreen = o.some((l) => l.isIntersecting);
      this.schedule();
    });
    this.io.observe(t);
    this.themeWatch = new MutationObserver(() => {
      this.palette = readPalette();
      this.invalidate();
    });
    this.themeWatch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });
    this.listen(document, "visibilitychange", () => this.schedule());
    this.listen(t, "pointerdown", (o) => this.onDown(o));
    this.listen(t, "pointermove", (o) => this.onMove(o));
    this.listen(t, "pointerup", (o) => this.onUp(o));
    this.listen(t, "pointercancel", () => this.endDrag());
    this.listen(t, "pointerleave", () => {
      if (!this.drag) {
        this.setHoverInternal(null, null);
      }
    });
    this.listen(t, "click", (o) => this.onClick(o));
  }
  listen(t, s, e) {
    t.addEventListener(s, e);
    this.cleanup.push(() => t.removeEventListener(s, e));
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    this.io.disconnect();
    this.themeWatch.disconnect();
    for (const t of this.cleanup) {
      t();
    }
    this.glassBack.width = 0;
    this.glassBack.height = 0;
    this.glassFront.width = 0;
    this.glassFront.height = 0;
    this.glassKey = "";
  }
  setData(t) {
    this.regions = t.filter(
      (s) => isCountryCode(s.code) && this.world.anchor.has(s.code),
    );
    this.byCode = new Map(this.regions.map((s) => [s.code, s]));
    this.invalidate();
  }
  setOptions(t) {
    this.opts = t;
    if (!t.arcs) {
      this.flights = [];
    }
    this.invalidate();
  }
  setMode(t) {
    if (t !== this.mode) {
      this.mode = t;
      this.canvas.style.cursor = t === "3d" ? "grab" : "default";
      this.resize();
    }
  }
  setSelected(t) {
    if (t === this.selected) {
      return;
    }
    this.selected = t;
    const s = t ? this.byCode.get(t) : null;
    if (s && this.mode === "3d") {
      const [lng, i] = this.world.anchor.get(s.code);
      this.target = {
        lng,
        lat: clampLat(i * 0.7),
      };
      this.inertia = null;
    }
    this.invalidate();
  }
  focus(t) {
    if (t !== this.hover) {
      this.hover = t;
      this.invalidate();
    }
  }
  resize() {
    const t = this.canvas.getBoundingClientRect();
    this.w = t.width;
    this.h = t.height;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const s = Math.round(this.w * this.dpr);
    const e = Math.round(this.h * this.dpr);
    const i = this.canvas.width !== s || this.canvas.height !== e;
    if (i) {
      this.canvas.width = s;
      this.canvas.height = e;
    }
    this.flat = flatLayout(this.w, this.h);
    const r = this.zone.getBoundingClientRect();
    const o = this.h > r.height + 24;
    this.globe.cx = this.w / 2;
    if (o) {
      this.globe.r = Math.max(60, Math.min(this.w * 0.46, this.h * 0.6, 240));
      this.globe.cy = Math.max(this.globe.r + 4, this.h / 2);
    } else {
      this.globe.r = Math.max(50, Math.min(this.w * 0.46, this.h / 2 - 6));
      this.globe.cy = this.h / 2;
    }
    this.invalidate();
    if (i) {
      this.draw(performance.now());
    }
  }
  invalidate() {
    this.baseDirty = true;
    if (!this.raf) {
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }
  }
  animating() {
    if (!this.onScreen || document.hidden) {
      return false;
    }
    if (this.mode === "3d" && (this.drag || this.inertia || this.target)) {
      return true;
    }
    if (this.reduceMotion.matches) {
      return false;
    }
    if (this.opts.arcs && this.regions.length > 1) {
      return true;
    }
    return this.mode === "3d" && !this.hover;
  }
  schedule() {
    if (!this.raf && this.animating()) {
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }
  }
  frame(t) {
    this.raf = 0;
    if (
      this.animating() &&
      this.lastFrame &&
      t - this.lastFrame < FRAME_MS &&
      !this.baseDirty
    ) {
      this.raf = requestAnimationFrame((i) => this.frame(i));
      return;
    }
    const e = this.lastFrame ? Math.min(100, t - this.lastFrame) : FRAME_MS;
    this.lastFrame = t;
    if (this.mode === "3d") {
      this.step(t, e);
    }
    this.draw(t);
    if (this.animating()) {
      this.raf = requestAnimationFrame((i) => this.frame(i));
    } else {
      this.lastFrame = 0;
    }
  }
  step(t, s) {
    const globe = this.globe;
    if (!this.drag) {
      if (this.inertia) {
        globe.lng0 += this.inertia.vx * s;
        globe.lat0 = clampLat(globe.lat0 + this.inertia.vy * s);
        this.inertia.vx *= 0.9;
        this.inertia.vy *= 0.9;
        if (Math.abs(this.inertia.vx) + Math.abs(this.inertia.vy) < 0.002) {
          this.inertia = null;
          this.resumeAt = t + 1800;
        }
      } else if (this.target) {
        const i = wrapLng(this.target.lng - globe.lng0);
        globe.lng0 += i * 0.18;
        globe.lat0 += (this.target.lat - globe.lat0) * 0.18;
        if (Math.abs(i) < 0.3 && Math.abs(this.target.lat - globe.lat0) < 0.3) {
          this.target = null;
        }
      } else {
        if (!this.hover && !this.reduceMotion.matches && t >= this.resumeAt) {
          globe.lng0 -= s * AUTO_SPIN;
          globe.lat0 += (lat0 - globe.lat0) * 0.01;
        }
      }
    }
  }
  colorOf(t) {
    const s = onlineState(t);
    switch (s) {
      case "ok":
        return this.palette.ok;
      case "down":
        return this.palette.down;
      default:
        return this.palette.partial;
    }
  }
  glow(t) {
    const s = this.regions[0]?.total || 1;
    return 0.55 + 0.4 * Math.min(1, Math.sqrt(t.total) / Math.sqrt(s));
  }
  alphaOf(t) {
    if (this.selected && this.selected !== t.code) {
      return 0.3;
    }
    if (this.hover === t.code || this.selected === t.code) {
      return 1;
    }
    return this.glow(t);
  }
  isSmall(t) {
    if (this.mode === "3d") {
      return (this.globeByCode.get(t)?.length ?? 0) < 4;
    }
    return (this.world.span.get(t) ?? 0) * this.flat.scale < MAX_ZOOM;
  }
  anchorXY(t) {
    const s = this.world.anchor.get(t);
    if (!s) {
      return null;
    }
    if (this.mode === "2d") {
      return [...flatProject(this.flat, s[0], s[1]), 1];
    }
    const e = toVector(s[0], s[1]);
    return globeProject(this.globe, globeTrig(this.globe), e[0], e[1], e[2]);
  }
  draw(t) {
    if (
      Math.round(this.w * this.dpr) < 1 ||
      Math.round(this.h * this.dpr) < 1
    ) {
      return;
    }
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.mode === "2d") {
      if (this.baseDirty) {
        this.paintFlatBase();
      }
      ctx.drawImage(this.base, 0, 0, this.w, this.h);
      if (this.opts.arcs) {
        this.paintArcs(ctx, t);
      }
    } else {
      this.paintGlobe(ctx);
      if (this.opts.arcs) {
        this.paintArcs(ctx, t);
      }
      this.paintOverlays(ctx);
    }
    this.baseDirty = false;
  }
  paintFlatBase() {
    const t = Math.round(this.w * this.dpr);
    const s = Math.round(this.h * this.dpr);
    if (this.base.width !== t || this.base.height !== s) {
      this.base.width = t;
      this.base.height = s;
    }
    const e = this.base.getContext("2d");
    e.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    e.clearRect(0, 0, this.w, this.h);
    const palette = this.palette;
    const flat = this.flat;
    const o = palette.dark ? LAND_STYLE.dark : LAND_STYLE.light;
    const { lineJoin, lineCap } = e;
    e.lineJoin = "round";
    e.lineCap = "round";
    e.beginPath();
    for (const [h, p] of this.world.rings) {
      if (!this.byCode.has(h)) {
        for (const u of p) {
          const c = u.pts;
          for (let d = 0; d < c.length; d += 2) {
            const [m, f] = flatProject(flat, c[d], c[d + 1]);
            if (d === 0) {
              e.moveTo(m, f);
            } else {
              e.lineTo(m, f);
            }
          }
          e.closePath();
        }
      }
    }
    e.fillStyle = palette.surface;
    e.globalAlpha = o.back;
    e.fill();
    e.fillStyle = palette.dot;
    e.globalAlpha = o.fill;
    e.fill();
    e.lineWidth = LAND_STYLE.borderWidth;
    e.strokeStyle = palette.surface;
    e.globalAlpha = o.border;
    e.stroke();
    for (const h of this.regions) {
      if (!this.isSmall(h.code)) {
        e.beginPath();
        for (const p of this.world.rings.get(h.code) ?? []) {
          const u = p.pts;
          for (let c = 0; c < u.length; c += 2) {
            const [d, m] = flatProject(flat, u[c], u[c + 1]);
            if (c === 0) {
              e.moveTo(d, m);
            } else {
              e.lineTo(d, m);
            }
          }
          e.closePath();
        }
        e.globalAlpha = this.alphaOf(h);
        e.fillStyle = this.colorOf(h);
        e.fill("evenodd");
        e.globalAlpha = o.border;
        e.lineWidth = LAND_STYLE.borderWidth;
        e.strokeStyle = palette.surface;
        e.stroke();
      }
    }
    for (const h of this.regions) {
      if (!(
        this.isSmall(h.code) ||
        (this.hover !== h.code && this.selected !== h.code)
      )) {
        e.beginPath();
        for (const p of this.world.rings.get(h.code) ?? []) {
          const u = p.pts;
          for (let c = 0; c < u.length; c += 2) {
            const [d, m] = flatProject(flat, u[c], u[c + 1]);
            if (c === 0) {
              e.moveTo(d, m);
            } else {
              e.lineTo(d, m);
            }
          }
          e.closePath();
        }
        e.globalAlpha = 1;
        e.lineWidth = 1;
        e.strokeStyle = palette.text;
        e.stroke();
      }
    }
    e.lineJoin = lineJoin;
    e.lineCap = lineCap;
    this.paintMarkers(e);
    this.paintOverlays(e);
    e.globalAlpha = 1;
  }
  landFill(t, s, e) {
    const palette = this.palette;
    const r = palette.dark ? DOT_STYLE.dark : DOT_STYLE.light;
    const t_lineJoin = t.lineJoin;
    t.lineJoin = "round";
    t.lineWidth = Math.max(r.spread, s * 2.8);
    t.strokeStyle = palette.surface;
    t.fillStyle = palette.surface;
    t.globalAlpha = r.back * e;
    t.fill();
    t.stroke();
    t.lineJoin = t_lineJoin;
    t.fillStyle = palette.dot;
    t.globalAlpha = r.dot * e;
    t.fill();
  }
  ensureGlassLayers(t, s) {
    const e = `${this.w}|${this.h}|${this.dpr}|${t.cx.toFixed(1)}|${t.cy.toFixed(1)}|${t.r.toFixed(1)}|${s.dark ? "1" : "0"}|${s.surface}|${s.base}|${s.text}`;
    if (this.glassKey === e) {
      return;
    }
    const i = Math.round(this.w * this.dpr);
    const r = Math.round(this.h * this.dpr);
    if (this.glassBack.width !== i || this.glassBack.height !== r) {
      this.glassBack.width = i;
      this.glassBack.height = r;
    }
    if (this.glassFront.width !== i || this.glassFront.height !== r) {
      this.glassFront.width = i;
      this.glassFront.height = r;
    }
    const { cx, cy, r: r_1 } = t;
    const h = s.dark ? GLOBE_STYLE.dark : GLOBE_STYLE.light;
    const p = this.glassBack.getContext("2d");
    p.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    p.clearRect(0, 0, this.w, this.h);
    p.save();
    p.beginPath();
    p.arc(cx, cy, r_1, 0, Math.PI * 2);
    p.clip();
    const u = p.createRadialGradient(
      cx - r_1 * 0.3,
      cy - r_1 * 0.32,
      r_1 * 0.04,
      cx,
      cy,
      r_1,
    );
    for (const [b, M, x] of h.dome) {
      u.addColorStop(b, monoColor(M, x));
    }
    p.fillStyle = u;
    p.fillRect(cx - r_1, cy - r_1, r_1 * 2, r_1 * 2);
    p.restore();
    const c = this.glassFront.getContext("2d");
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    c.save();
    c.beginPath();
    c.arc(cx, cy, r_1, 0, Math.PI * 2);
    c.clip();
    const d = c.createRadialGradient(cx, cy, r_1 * 0.8, cx, cy, r_1);
    for (const [b, M, x] of h.fresnel) {
      d.addColorStop(b, monoColor(M, x));
    }
    c.fillStyle = d;
    c.fillRect(cx - r_1, cy - r_1, r_1 * 2, r_1 * 2);
    const canvasElement = document.createElement("canvas");
    canvasElement.width = i;
    canvasElement.height = r;
    const f = canvasElement.getContext("2d");
    f.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const g = f.createRadialGradient(cx, cy, r_1 * 0.4, cx, cy, r_1);
    for (const [b, M, x] of h.specRing) {
      g.addColorStop(b, monoColor(M, x));
    }
    f.fillStyle = g;
    f.fillRect(cx - r_1, cy - r_1, r_1 * 2, r_1 * 2);
    f.globalCompositeOperation = "destination-in";
    const y = f.createLinearGradient(
      cx - r_1 * 0.88,
      cy - r_1 * 0.88,
      cx + r_1 * 0.88,
      cy + r_1 * 0.88,
    );
    for (const [b, M] of h.specMask) {
      y.addColorStop(b, monoColor("K", M));
    }
    f.fillStyle = y;
    f.fillRect(cx - r_1, cy - r_1, r_1 * 2, r_1 * 2);
    c.drawImage(canvasElement, 0, 0, this.w, this.h);
    c.restore();
    c.beginPath();
    c.arc(cx, cy, r_1, 0, Math.PI * 2);
    c.lineWidth = 1 + MIN_ZOOM * 2;
    c.strokeStyle = s.surface;
    c.globalAlpha = ZOOM_STEP * 0.6;
    c.stroke();
    const w = c.createLinearGradient(
      cx - r_1 * 0.85,
      cy - r_1 * 0.85,
      cx + r_1 * 0.85,
      cy + r_1 * 0.85,
    );
    for (const [b, M, x] of h.rim) {
      w.addColorStop(b, monoColor(M, x));
    }
    c.globalAlpha = 1;
    c.lineWidth = GLOBE_LINES.rimLineWidth;
    c.strokeStyle = w;
    c.beginPath();
    c.arc(cx, cy, r_1 - GLOBE_LINES.rimRadiusOffset, 0, Math.PI * 2);
    c.stroke();
    if (h.edgeAlpha > 0) {
      c.globalAlpha = h.edgeAlpha;
      c.lineWidth = GLOBE_LINES.edgeLineWidth;
      c.strokeStyle = s.base;
      c.beginPath();
      c.arc(cx, cy, r_1 - GLOBE_LINES.edgeRadiusOffset, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }
    this.glassKey = e;
  }
  paintGlassGraticule(t, s) {
    const globe = this.globe;
    const palette = this.palette;
    const r = palette.dark ? GLOBE_STYLE.dark : GLOBE_STYLE.light;
    t.save();
    t.beginPath();
    t.arc(
      globe.cx,
      globe.cy,
      globe.r - GLOBE_LINES.graticuleClipInset,
      0,
      Math.PI * 2,
    );
    t.clip();
    const o = t.createRadialGradient(
      globe.cx - globe.r * 0.22,
      globe.cy - globe.r * 0.22,
      globe.r * 0.05,
      globe.cx,
      globe.cy,
      globe.r,
    );
    const l = palette.dark ? palette.textRgb : palette.baseRgb;
    const a = palette.dark ? palette.text : palette.base;
    if (l) {
      for (const [h, p] of r.graticule) {
        o.addColorStop(h, `rgba(${l[0]}, ${l[1]}, ${l[2]}, ${p})`);
      }
      t.strokeStyle = o;
    } else {
      t.strokeStyle = a;
    }
    for (const { pts, major } of GRATICULE) {
      t.lineWidth = major
        ? GLOBE_LINES.graticuleMajorWidth
        : GLOBE_LINES.graticuleMinorWidth;
      const u = major ? r.graticuleAlpha.major : r.graticuleAlpha.minor;
      t.globalAlpha = l ? u : u * r.graticuleFallbackAlpha;
      t.beginPath();
      let c = false;
      for (const m of pts) {
        const [f, g, y] = globeProject(globe, s, m[0], m[1], m[2]);
        if (y <= 0.04) {
          c = false;
          continue;
        }
        if (c) {
          t.lineTo(f, g);
        } else {
          t.moveTo(f, g);
        }
        c = true;
      }
      t.stroke();
    }
    t.restore();
  }
  paintGlobe(t) {
    const palette = this.palette;
    const globe = this.globe;
    const i = globeTrig(globe);
    const unit = this.world.globe.unit;
    const codes = this.world.globe.codes;
    const l = Math.max(0.7, globe.r / 110);
    const a = this.gx;
    const h = this.gy;
    const p = this.gz;
    const gShade = this.gShade;
    const c = palette.dark ? GLOBE_STYLE.dark : GLOBE_STYLE.light;
    for (let d = 0; d < codes.length; d++) {
      const [m, f, g] = globeProject(
        globe,
        i,
        unit[d * 3],
        unit[d * 3 + 1],
        unit[d * 3 + 2],
      );
      a[d] = m;
      h[d] = f;
      p[d] = g;
      gShade[d] = g > 0 ? dotShade(globe.cx, globe.cy, globe.r, m, f, g) : g;
    }
    this.ensureGlassLayers(globe, palette);
    t.globalAlpha = 1;
    t.drawImage(this.glassBack, 0, 0, this.w, this.h);
    t.fillStyle = palette.dot;
    for (const d of c.backLandBands) {
      const m = l * d.scale;
      t.beginPath();
      for (let f = 0; f < codes.length; f++) {
        const g = p[f];
        if (g <= d.min || g > d.max) {
          continue;
        }
        const y = globe.cx + (a[f] - globe.cx) * GLOBE_LINES.backLandShrink;
        const w = globe.cy + (h[f] - globe.cy) * GLOBE_LINES.backLandShrink;
        drawDot(t, globe.cx, globe.cy, y, w, g, m);
      }
      t.globalAlpha = c.backLandMul * d.alpha;
      t.fill();
    }
    this.paintGlassGraticule(t, i);
    for (const d of ZOOM_TIERS) {
      const m = l * d.scale;
      t.beginPath();
      let f = false;
      for (let g = 0; g < codes.length; g++) {
        const y = p[g];
        if (y <= 0.02 || this.byCode.has(codes[g])) {
          continue;
        }
        const w = gShade[g];
        if (!(w <= d.min || w > d.max)) {
          drawDot(t, globe.cx, globe.cy, a[g], h[g], y, m);
          f = true;
        }
      }
      if (f) {
        this.landFill(t, m, d.landK);
      }
    }
    t.globalAlpha = 1;
    t.drawImage(this.glassFront, 0, 0, this.w, this.h);
    for (const d of this.regions) {
      const m = this.globeByCode.get(d.code);
      if (!m) {
        continue;
      }
      const f = l * (this.hover === d.code ? 1.7 : 1.4);
      const g = this.alphaOf(d);
      const y = this.colorOf(d);
      t.fillStyle = y;
      for (const w of ZOOM_TIERS) {
        const b = f * w.scale;
        t.beginPath();
        let M = false;
        for (const x of m) {
          const k = p[x];
          if (k <= 0.02) {
            continue;
          }
          const v = gShade[x];
          if (!(v <= w.min || v > w.max)) {
            drawDot(t, globe.cx, globe.cy, a[x], h[x], k, b);
            M = true;
          }
        }
        if (M) {
          t.globalAlpha = g * w.regionK;
          t.fill();
        }
      }
    }
    this.paintMarkers(t);
    t.globalAlpha = 1;
  }
  paintMarkers(t) {
    for (const s of this.regions) {
      if (!this.isSmall(s.code)) {
        continue;
      }
      const e = this.anchorXY(s.code);
      if (!(!e || e[2] <= 0)) {
        t.globalAlpha = this.selected && this.selected !== s.code ? 0.3 : 1;
        t.fillStyle = this.colorOf(s);
        t.beginPath();
        t.arc(e[0], e[1], this.hover === s.code ? 4.5 : 3.5, 0, Math.PI * 2);
        t.fill();
        t.lineWidth = 1.5;
        t.strokeStyle = this.palette.surface;
        t.stroke();
      }
    }
  }
  flagImage(t) {
    if (!this.flags.has(t)) {
      const s = flagUrl(t);
      const e = s ? new Image() : null;
      if (e) {
        e.onload = () => this.invalidate();
        e.src = s;
      }
      this.flags.set(t, e);
    }
    return this.flags.get(t);
  }
  paintOverlays(t) {
    const { flags, speed } = this.opts;
    if (!flags && !speed) {
      return;
    }
    const palette = this.palette;
    const r = [];
    for (const o of this.regions) {
      const l = this.anchorXY(o.code);
      if (!l || l[2] <= 0.15) {
        continue;
      }
      const [a, h, p] = l;
      const u = this.mode === "3d" ? 0.65 + 0.35 * p : 0.8;
      const c = 16 * u;
      const d = 11 * u;
      const m = speed && o.online > 0;
      const f = Math.round(10 * u);
      t.font = `600 ${f}px ui-monospace,SFMono-Regular,Menlo,monospace`;
      const g = m ? t.measureText("↓ 999.9M").width + 10 : 24;
      const y = [
        a - g / 2,
        h - d - 9 * u,
        g,
        d + 9 * u + (m ? 5 * u + (f + 3) * 2 + 4 : 0),
      ];
      if (
        r.some(
          (b) =>
            y[0] < b[0] + b[2] &&
            y[0] + y[2] > b[0] &&
            y[1] < b[1] + b[3] &&
            y[1] + y[3] > b[1],
        )
      ) {
        continue;
      }
      r.push(y);
      const w = this.selected && this.selected !== o.code ? 0.25 : 1;
      t.globalAlpha = w * Math.min(1, p * 1.4);
      if (flags) {
        const b = this.flagImage(o.code);
        if (b?.complete && b.naturalWidth) {
          const M = a - c / 2;
          const x = h - d - 7 * u;
          const k = t.globalAlpha;
          t.globalAlpha = k * 0.9;
          t.fillStyle = palette.label;
          t.beginPath();
          t.roundRect(M - 1.5, x - 1.5, c + 3, d + 3, 2.5);
          t.fill();
          t.globalAlpha = k;
          t.drawImage(b, M, x, c, d);
        }
      }
      if (m) {
        const b = f + 3;
        const M = b * 2 + 4;
        const x = a - g / 2;
        const k = h + 5 * u;
        const v = t.globalAlpha;
        t.globalAlpha = v * 0.88;
        t.fillStyle = palette.label;
        t.beginPath();
        t.roundRect(x, k, g, M, 4);
        t.fill();
        t.globalAlpha = v;
        t.textBaseline = "top";
        [
          ["↓", o.down, palette.down2],
          ["↑", o.up, palette.up2],
        ].forEach(([ct, dt, ft], ut) => {
          const N = k + 3 + ut * b;
          t.textAlign = "left";
          t.fillStyle = ft;
          t.fillText(ct, x + 5, N);
          t.textAlign = "right";
          t.fillStyle = palette.text;
          t.fillText(shortSpeed(dt), x + g - 5, N);
        });
      }
    }
    t.globalAlpha = 1;
  }
  paintArcs(t, s) {
    const e = this.regions.filter((i) => i.online > 0);
    if (e.length < 2) {
      this.flights = [];
      return;
    }
    t.strokeStyle = this.palette.accent;
    t.fillStyle = this.palette.accent;
    t.lineCap = "round";
    if (this.reduceMotion.matches) {
      for (let i = 1; i < Math.min(e.length, MAX_DOT + 1); i++) {
        this.strokePath(t, this.arcPoints(e[i - 1].code, e[i].code), 0.25);
      }
    } else {
      this.spawnFlight(e, s);
      this.flights = this.flights.filter(
        (i) => s >= i.start && s < i.start + i.dur,
      );
      for (const i of this.flights) {
        this.paintFlight(t, i, (s - i.start) / i.dur);
      }
    }
    t.globalAlpha = 1;
    t.lineCap = "butt";
  }
  spawnFlight(t, start) {
    if (
      this.flights.length >= Math.min(MAX_DOT, t.length) ||
      start < this.nextFlight
    ) {
      return;
    }
    const e = Math.max(1, ...t.map((f) => f.down + f.up));
    const i = (f) => Math.sqrt((f.down + f.up) / e);
    const r = t.map((f) => Math.sqrt(f.online) + 2 * i(f));
    let o = Math.random() * r.reduce((acc, item) => acc + item, 0);
    const l = t.find((f, g) => (o -= r[g]) <= 0) ?? t[t.length - 1];
    const a = this.world.anchor.get(l.code);
    const h = t.filter(
      (f) =>
        f !== l &&
        !this.flights.some((g) => g.from === l.code && g.to === f.code),
    );
    if (!h.length) {
      return;
    }
    const p = h.filter(
      (f) => arcDistance(a, this.world.anchor.get(f.code)) > MIN_DOT,
    );
    const u = h.filter((f) => !p.includes(f));
    const c = (Math.random() < 0.5 && p.length) || !u.length ? p : u;
    const d = c[Math.floor(Math.random() * c.length)];
    const m = arcDistance(a, this.world.anchor.get(d.code)) / Math.PI;
    this.flights.push({
      from: l.code,
      to: d.code,
      start,
      dur: 2200 + 1800 * m,
      k: (i(l) + i(d)) / 2,
    });
    this.nextFlight = start + 300 + Math.random() * 400;
  }
  paintFlight(t, s, e) {
    const i = this.arcPoints(s.from, s.to);
    if (i.length < 2) {
      return;
    }
    const r = i.length - 1;
    const o = Math.min(1, e / 0.65) * r;
    const l = Math.max(0, (e - 0.35) / 0.65) * r;
    this.strokePath(t, i, 0.3 * (1 - Math.max(0, (e - 0.75) / 0.25)));
    for (const [p, u] of [
      [6, 0.16],
      [2.2, 1],
    ]) {
      for (let c = Math.floor(l); c < Math.ceil(o) && c < r; c++) {
        const d = i[c];
        const m = i[c + 1];
        if (!d[2] || !m[2]) {
          continue;
        }
        const f = (c - l) / Math.max(1, o - l);
        t.globalAlpha = u * (0.2 + 0.8 * f) * (0.7 + 0.3 * s.k);
        t.lineWidth = p * (0.5 + 0.5 * f);
        t.beginPath();
        t.moveTo(d[0], d[1]);
        t.lineTo(m[0], m[1]);
        t.stroke();
      }
    }
    const a = i[Math.min(r, Math.floor(o))];
    if (e < 0.65 && a[2]) {
      t.globalAlpha = 0.3;
      t.beginPath();
      t.arc(a[0], a[1], 6, 0, Math.PI * 2);
      t.fill();
      t.globalAlpha = 1;
      t.beginPath();
      t.arc(a[0], a[1], 2.4, 0, Math.PI * 2);
      t.fill();
    }
    const h = (p, u) => {
      if (p[2]) {
        t.globalAlpha = 0.8 * (1 - u);
        t.lineWidth = 2;
        t.beginPath();
        t.arc(p[0], p[1], 3 + 14 * u, 0, Math.PI * 2);
        t.stroke();
      }
    };
    if (e < 0.25) {
      h(i[0], e / 0.25);
    }
    if (e > 0.62 && e < 0.97) {
      h(i[r], (e - 0.62) / 0.35);
    }
  }
  strokePath(t, s, e) {
    t.globalAlpha = e;
    t.lineWidth = 1.2;
    t.beginPath();
    let i = false;
    for (const [r, o, l] of s) {
      if (!l) {
        i = false;
        continue;
      }
      if (i) {
        t.lineTo(r, o);
      } else {
        t.moveTo(r, o);
      }
      i = true;
    }
    t.stroke();
  }
  arcPoints(t, s) {
    const e = this.world.anchor.get(t);
    const i = this.world.anchor.get(s);
    if (!e || !i) {
      return [];
    }
    const r = 48;
    const o = [];
    if (this.mode === "2d") {
      const [c, d] = flatProject(this.flat, e[0], e[1]);
      const [m, f] = flatProject(this.flat, i[0], i[1]);
      const g = Math.min(this.h * 0.42, Math.hypot(m - c, f - d) * 0.38);
      const y = (c + m) / 2;
      const w = (d + f) / 2 - g;
      for (let b = 0; b <= r; b++) {
        const M = b / r;
        o.push([
          (1 - M) * (1 - M) * c + 2 * (1 - M) * M * y + M * M * m,
          (1 - M) * (1 - M) * d + 2 * (1 - M) * M * w + M * M * f,
          true,
        ]);
      }
      return o;
    }
    const l = toVector(e[0], e[1]);
    const a = toVector(i[0], i[1]);
    const h = 0.06 + (0.34 * arcDistance(e, i)) / Math.PI;
    const p = globeTrig(this.globe);
    const globe = this.globe;
    for (let c = 0; c <= r; c++) {
      const d = c / r;
      const m = slerp(l, a, d);
      const f = 1 + Math.sin(Math.PI * d) * h;
      const [g, y, w] = globeProject(globe, p, m[0] * f, m[1] * f, m[2] * f);
      const b = (g - globe.cx) / globe.r;
      const M = (globe.cy - y) / globe.r;
      o.push([g, y, w >= 0 || b * b + M * M > 1]);
    }
    return o;
  }
  hitTest(t, s) {
    for (const r of this.regions) {
      const o = this.anchorXY(r.code);
      if (
        !(!o || o[2] <= 0.15) &&
        ((this.isSmall(r.code) && Math.hypot(o[0] - t, o[1] - s) <= 9) ||
          (this.opts.flags &&
            Math.abs(o[0] - t) <= 10 &&
            o[1] - s >= 0 &&
            o[1] - s <= 22))
      ) {
        return r.code;
      }
    }
    const e =
      this.mode === "3d"
        ? globeUnproject(this.globe, t, s)
        : flatUnproject(this.flat, t, s);
    if (!e) {
      return null;
    }
    const i = this.world.lookup(wrapLng(e[0]), e[1]);
    if (i && this.byCode.has(i)) {
      return i;
    }
    return null;
  }
  local(t) {
    const s = this.canvas.getBoundingClientRect();
    return [t.clientX - s.left, t.clientY - s.top];
  }
  setHoverInternal(t, s) {
    if (t !== this.hover) {
      this.hover = t;
      this.canvas.style.cursor = t
        ? "pointer"
        : this.mode === "3d"
          ? "grab"
          : "default";
      this.invalidate();
    }
    this.cb.onHover(t, s);
  }
  onDown(t) {
    if (this.mode !== "3d") {
      return;
    }
    const [s, e] = this.local(t);
    if (globeUnproject(this.globe, s, e)) {
      this.inertia = null;
      this.target = null;
      this.drag = {
        x: t.clientX,
        y: t.clientY,
        lng0: this.globe.lng0,
        lat0: this.globe.lat0,
        lx: t.clientX,
        ly: t.clientY,
        lt: performance.now(),
        vx: 0,
        vy: 0,
        moved: false,
      };
      this.canvas.setPointerCapture(t.pointerId);
      this.canvas.style.cursor = "grabbing";
    }
  }
  onMove(t) {
    const drag = this.drag;
    if (drag) {
      const r = 90 / this.globe.r;
      const o = t.clientX - drag.x;
      const l = t.pointerType === "touch" ? 0 : t.clientY - drag.y;
      if (Math.hypot(o, l) > 3) {
        drag.moved = true;
      }
      this.globe.lng0 = drag.lng0 - o * r;
      this.globe.lat0 = clampLat(drag.lat0 + l * r);
      const a = performance.now();
      const h = Math.max(1, a - drag.lt);
      drag.vx = (-(t.clientX - drag.lx) * r) / h;
      drag.vy = t.pointerType === "touch" ? 0 : ((t.clientY - drag.ly) * r) / h;
      drag.lx = t.clientX;
      drag.ly = t.clientY;
      drag.lt = a;
      this.cb.onHover(null, null);
      this.invalidate();
      return;
    }
    if (t.pointerType === "touch") {
      return;
    }
    const [e, i] = this.local(t);
    this.setHoverInternal(this.hitTest(e, i), t);
    this.schedule();
  }
  onUp(t) {
    const drag = this.drag;
    this.endDrag();
    if (drag?.moved) {
      if (performance.now() - drag.lt < 80) {
        this.inertia = {
          vx: drag.vx,
          vy: drag.vy,
        };
      }
      this.resumeAt = performance.now() + 1800;
      this.suppressClick = true;
      setTimeout(() => (this.suppressClick = false), 0);
    }
    if (t.pointerType !== "touch") {
      this.canvas.style.cursor = "grab";
    }
    this.schedule();
  }
  endDrag() {
    this.drag = null;
  }
  onClick(t) {
    t.stopPropagation();
    if (this.suppressClick) {
      return;
    }
    const [s, e] = this.local(t);
    const i = this.hitTest(s, e);
    this.cb.onSelect(i);
    if (i) {
      this.cb.onHover(i, t);
    }
  }
}
const FLAT_TOP = 80;
const FLAT_BOTTOM = -58;
const LABEL_SCALE = 2.2;
function reverseRing(n) {
  const t = new Float32Array(n.length);
  for (let s = 0, e = n.length - 2; s < n.length; s += 2, e -= 2) {
    t[s] = n[e];
    t[s + 1] = n[e + 1];
  }
  return t;
}
function ringArea(n) {
  let t = 0;
  for (let s = 0, e = n.length - 2; s < n.length; e = s, s += 2) {
    t += (n[e] - n[s]) * (n[e + 1] + n[s + 1]);
  }
  return t;
}
function decodeOutline(n) {
  const t = n.q || 100;
  const s = n.iso ?? [];
  const e = [];
  for (const i of n.rings ?? []) {
    if (!Array.isArray(i) || i.length < 9 || i.length % 2 === 0) {
      continue;
    }
    const r = (i.length - 5) / 2;
    let o = new Float32Array(r * 2);
    let l = i[5];
    let a = i[6];
    o[0] = l / t;
    o[1] = a / t;
    for (let h = 1; h < r; h++) {
      l += i[5 + h * 2];
      a += i[6 + h * 2];
      o[h * 2] = l / t;
      o[h * 2 + 1] = a / t;
    }
    if (ringArea(o) > 0) {
      o = reverseRing(o);
    }
    e.push({
      code: s[i[0]] ?? "",
      west: i[1] / t,
      south: i[2] / t,
      east: i[3] / t,
      north: i[4] / t,
      pts: o,
    });
  }
  return e;
}
function pointInRing({ pts }, t, s) {
  let i = false;
  for (let r = 0, o = pts.length - 2; r < pts.length; o = r, r += 2) {
    const l = pts[r];
    const a = pts[r + 1];
    const h = pts[o];
    const p = pts[o + 1];
    if (a > s != p > s && t < ((h - l) * (s - a)) / (p - a) + l) {
      i = !i;
    }
  }
  return i;
}
function ringCentroid(n) {
  const n_pts = n.pts;
  let s = 0;
  let e = 0;
  let i = 0;
  for (let r = 0, o = n_pts.length - 2; r < n_pts.length; o = r, r += 2) {
    const l = n_pts[o] * n_pts[r + 1] - n_pts[r] * n_pts[o + 1];
    s += l;
    e += (n_pts[o] + n_pts[r]) * l;
    i += (n_pts[o + 1] + n_pts[r + 1]) * l;
  }
  if (Math.abs(s) < 1e-9) {
    return [(n.west + n.east) / 2, (n.south + n.north) / 2];
  }
  return [e / (3 * s), i / (3 * s)];
}
function indexRings(n) {
  const rings = new Map();
  for (const a of n) {
    if (!a.code) {
      continue;
    }
    const h = rings.get(a.code);
    if (h) {
      h.push(a);
    } else {
      rings.set(a.code, [a]);
    }
  }
  const span = new Map();
  const anchor = new Map();
  for (const [a, h] of rings) {
    let p = h[0];
    let u = -1;
    let c = 0;
    for (const d of h) {
      const m = d.east - d.west;
      const f = d.north - d.south;
      c = Math.max(c, m, f);
      if (m * f > u) {
        u = m * f;
        p = d;
      }
    }
    span.set(a, c);
    anchor.set(a, ringCentroid(p));
  }
  // 轮廓文件里没有的小地区（澳门、马耳他等）用固定坐标，只标一个点
  for (const [a, [h, p]] of Object.entries(COUNTRY_COORDINATES)) {
    if (isCountryCode(a) && !anchor.has(a)) {
      anchor.set(a, [p, h]);
    }
  }
  const i = n.slice();
  for (const a of i) {
    if (a.code) {
      for (const h of i) {
        if (
          !(!h.code || a.code === h.code) &&
          h.west > a.west &&
          h.east < a.east &&
          h.south > a.south &&
          h.north < a.north
        ) {
          let p = true;
          for (let u = 0; u < h.pts.length; u += 2) {
            if (!pointInRing(a, h.pts[u], h.pts[u + 1])) {
              p = false;
              break;
            }
          }
          if (p) {
            const u = {
              ...h,
              code: a.code,
              pts: reverseRing(h.pts),
            };
            n.push(u);
            rings.get(a.code)?.push(u);
          }
        }
      }
    }
  }
  const lookup = (a, h) => {
    const map = new Map();
    for (const u of n) {
      if (!(
        a < u.west ||
        a > u.east ||
        h < u.south ||
        h > u.north ||
        !u.code
      )) {
        if (pointInRing(u, a, h)) {
          map.set(u.code, !map.get(u.code));
        }
      }
    }
    for (const [u, c] of map) {
      if (c) {
        return u;
      }
    }
    return null;
  };
  const o = [];
  const codes = [];
  for (let a = FLAT_TOP; a >= FLAT_BOTTOM; a -= LABEL_SCALE) {
    const h = Math.max(
      8,
      Math.round((360 / LABEL_SCALE) * Math.cos((a * Math.PI) / 180)),
    );
    for (let p = 0; p < h; p++) {
      const u = -180 + (360 * p) / h;
      const c = lookup(u, a);
      if (c !== null) {
        o.push(...toVector(u, a));
        codes.push(c);
      }
    }
  }
  return {
    rings,
    span,
    anchor,
    globe: {
      unit: Float32Array.from(o),
      codes,
    },
    lookup,
  };
}
function prepareOutline(n) {
  return indexRings(decodeOutline(n));
}
let outlinePromise = null;
function loadOutline() {
  if (!outlinePromise) {
    outlinePromise = loadWorldOutline()
      .then((n) => prepareOutline(n))
      .catch((n) => {
        outlinePromise = null;
        throw n;
      });
  }
  return outlinePromise;
}
function regionTooltip(n, t, s) {
  const e = splitSpeed(n.down);
  const i = splitSpeed(n.up);
  return {
    variant: "metric",
    heading: n.name,
    primary: `${n.total} 台`,
    details: [
      {
        label: "在线 / 离线",
        value: `${n.online} / ${n.total - n.online}`,
      },
      {
        label: "实时 ↓ / ↑",
        value: `${e.value} ${e.unit} / ${i.value} ${i.unit}`,
      },
      {
        label: "平均延迟 / 丢包",
        value: `${t.latencyMs == null ? "—" : `${Math.round(t.latencyMs)} ms`} / ${t.lossPct == null ? "—" : `${formatPercent(t.lossPct)}%`}`,
      },
    ],
    footer: {
      label: "点击",
      value: s ? "取消筛选" : "只看这个地区",
    },
  };
}
function GeoMap({ regions, options, mode, selected, qualityOf }) {
  const r = useRef(null);
  const o = useRef(null);
  const l = useRef(null);
  const [a, h] = useState(false);
  const [p, u] = useState(false);
  const c = useGeoFocus();
  const d = useRef({
    regions,
    selected,
    qualityOf,
    options,
    mode,
  });
  d.current = {
    regions,
    selected,
    qualityOf,
    options,
    mode,
  };
  useEffect(() => {
    let m = true;
    const o_current = o.current;
    const r_current = r.current;
    const y = new ResizeObserver(() => l.current?.resize());
    loadOutline()
      .then((w) => {
        if (!m) {
          return;
        }
        const b = new GeoRenderer(o_current, r_current, w, {
          onHover(x, k) {
            geoFocusStore.set(x);
            const v = x ? d.current.regions.find((X) => X.code === x) : null;
            if (v && k) {
              tooltip.show(
                o_current,
                k,
                regionTooltip(
                  v,
                  d.current.qualityOf(v.code),
                  d.current.selected === v.code,
                ),
                {
                  followCursor: true,
                },
              );
            } else {
              tooltip.close(o_current);
            }
          },
          onSelect(x) {
            const selected = d.current.selected;
            if (x) {
              filterActions.toggleRegion(x);
            } else if (selected) {
              filterActions.toggleRegion(selected);
            }
          },
        });
        l.current = b;
        const d_current = d.current;
        b.setOptions(d_current.options);
        b.setData(d_current.regions);
        b.setSelected(d_current.selected || null);
        b.setMode(d_current.mode);
        b.resize();
        y.observe(r_current);
        y.observe(o_current);
        u(true);
      })
      .catch(() => m && h(true));
    return () => {
      m = false;
      y.disconnect();
      l.current?.destroy();
      l.current = null;
      tooltip.close(o_current);
      geoFocusStore.set(null);
    };
  }, []);
  useEffect(() => l.current?.setData(regions), [regions]);
  useEffect(
    () => l.current?.setOptions(options),
    [options.flags, options.speed, options.arcs],
  );
  useEffect(() => l.current?.setSelected(selected || null), [selected]);
  useEffect(() => l.current?.focus(c), [c]);
  useEffect(() => l.current?.setMode(mode), [mode]);
  if (a) {
    return null;
  }
  return (
    <div
      ref={r}
      className="ov-map"
      data-view={mode}
      data-drawn={p ? "" : undefined}
    >
      <div className="ov-map-canvas">
        <canvas
          ref={o}
          data-tooltip-manual="true"
          aria-label="节点地区分布图"
          role="img"
        />
      </div>
      <div className="ov-map-ui">
        <span
          className="ov-map-help"
          tabIndex={0}
          data-tooltip={`亮起的地区有节点，节点越多越亮。绿色全部在线，橙色部分离线，红色全部离线。悬停查看详情，点击仅看该地区${mode === "3d" ? "；3D 可拖动旋转" : ""}。`}
          data-tooltip-placement="bottom"
        >
          ?
        </span>
      </div>
    </div>
  );
}
export { GeoMap as default };
