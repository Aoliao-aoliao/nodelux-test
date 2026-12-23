// Orbit 大屏入口：全球节点态势（地球 + 概况 + 异常列表）。
import "./orbit.css";
import { countryName } from "../app/country-names";
import { flagUrl } from "../app/flag-assets";
import { setSpeedUnitBytes } from "../app/format";
import { COUNTRY_COORDINATES } from "./country-coordinates";
import { buildModel, createChangeLog, groupByCountry } from "./model";
import { createLiveData } from "./live-data";
import { canShowGlobe, createGlobeScene } from "./globe-scene";
import { createDirector } from "./director";
import { createCardView, createRailView, createSummaryView, renderNav } from "./views";
import { bindTooltips } from "./tooltip";

const MAX_TRAFFIC_SAMPLES = 60;
const REFRESH_MS = 15 * 1000; // 没有新数据时也定时重算（离线时长、过期的网络质量）

function readJson(id, fallback) {
  const el = document.getElementById(id);
  if (!el) return fallback;
  try {
    const v = JSON.parse(el.textContent || "");
    return v && typeof v === "object" ? v : fallback;
  } catch {
    return fallback;
  }
}

function coordinatesOf(code) {
  const pos = code !== "LO" ? COUNTRY_COORDINATES[code] : null; // LO 是「本地网络」，不上地球
  if (!pos) return null;
  const [lat, lng] = pos;
  return Math.abs(lat) + Math.abs(lng) > 0.5 ? { lat, lng } : null;
}

/** 后台设置的强调色（#rrggbb）→ 页面上的 --orbit-accent-rgb */
function applyAccent(page, hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return;
  const n = parseInt(m[1], 16);
  page.style.setProperty("--orbit-accent-rgb", (n >> 16) + ", " + ((n >> 8) & 255) + ", " + (n & 255));
}

function startOrbit(page) {
  const settings = readJson("orbit-theme-settings", {});
  applyAccent(page, settings.appearance && settings.appearance.accentColor);
  const site = settings.site || {};
  setSpeedUnitBytes(site.speedUnit);
  renderNav(page, site);
  let stats = readJson("orbit-initial-stats", {});
  let quality = {};
  let qualityReady = false;
  const samples = [];
  const helpers = {
    countryName: (code) => countryName(code),
    flagUrl: (code) => flagUrl(code) || "",
  };
  const changeLog = createChangeLog();
  const detailLinks = site.nodeDetail === true;
  const wide = window.matchMedia("(min-width: 1024px)");
  let scene = null;
  let director = null;
  let model = buildModel(stats, quality, Date.now(), helpers);
  let countries = new Map();
  let refreshQueued = false;

  const summary = createSummaryView(page);
  const rail = createRailView(page, {
    onChange: () => refresh(),
    onShowNode(id) {
      if (director && wide.matches) director.showNode(id);
      else if (detailLinks) window.location.assign("/stats/" + encodeURIComponent(id) + "/");
    },
    onTogglePatrol() {
      if (director && wide.matches) director.togglePatrol(model.offlineRecent.concat(model.live).map((n) => n.id));
    },
  });
  // 同一轮里多次触发只重算一次
  const refreshSoon = () => {
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refresh();
    });
  };

  function refresh({ sampleTraffic = false } = {}) {
    const now = Date.now();
    model = buildModel(stats, quality, now, helpers);
    if (sampleTraffic) {
      samples.push({ up: model.traffic.up, down: model.traffic.down });
      if (samples.length > MAX_TRAFFIC_SAMPLES) samples.shift();
    }
    if (qualityReady) changeLog.update(model.nodes, now);
    const groups = groupByCountry(model.nodes, coordinatesOf);
    countries = new Map(groups.map((c) => [c.code, c]));
    if (scene) scene.setCountries(groups);
    if (director) director.observe(model, now, qualityReady);
    summary.render(model, samples);
    rail.render(model, changeLog.list(), now, {
      focusedId: director ? director.focusedNodeId() : null,
      patrolling: director ? director.isPatrolling() : false,
      patrolCount: director ? model.offlineRecent.length + model.live.length : 0,
      staleSince: live.staleSince(),
    });
  }

  const live = createLiveData({
    initialStats: stats,
    onStats(data) {
      stats = data;
      refresh({ sampleTraffic: true });
    },
    onQuality(data) {
      if (data) quality = data;
      qualityReady = true;
      refresh();
    },
  });

  rail.tick(Date.now());
  refresh({ sampleTraffic: true });
  live.start();

  if (canShowGlobe()) {
    createGlobeScene({
      root: page,
      stage: page.querySelector('[data-orbit="stage"]'),
      material: settings.globe && settings.globe.material,
      countries: groupByCountry(model.nodes, coordinatesOf),
      onMarkerClick: (code) => director && director.showCountry(code),
      onBackgroundClick: () => director && director.isActive() && director.close(),
    })
      .then((s) => {
        scene = s;
        s.setCountries(groupByCountry(model.nodes, coordinatesOf));
        director = createDirector({
          scene: s,
          cardView: createCardView(page.querySelector('[data-orbit="hud"]'), {
            detailLinks,
            onClose: () => director.close(),
            onShowNode: (id) => director.showNode(id),
            onShowCountry: (code) => director.showCountry(code),
          }),
          getModel: () => model,
          getCountries: () => countries,
          onChange: refreshSoon,
        });
        page.dataset.orbitGlobe = "on";
        refresh();
      })
      .catch(() => {
        page.dataset.orbitGlobe = "off";
      });
  } else {
    page.dataset.orbitGlobe = "off";
  }

  const clockTimer = setInterval(() => {
    rail.tick(Date.now());
    if (director && wide.matches) director.tick(Date.now());
  }, 1000);
  ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"].forEach((type) => {
    window.addEventListener(type, () => director && director.noteActivity(), { capture: true, passive: true });
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && director && director.isActive()) director.close();
  });
  wide.addEventListener("change", () => {
    if (!wide.matches && director && director.isActive()) director.close();
  });
  const refreshTimer = setInterval(() => refresh(), REFRESH_MS);

  const fullscreen = page.querySelector('[data-orbit-action="fullscreen"]');
  if (fullscreen && !document.fullscreenEnabled) {
    fullscreen.remove(); // iPhone 上网页不能全屏
  } else if (fullscreen) {
    fullscreen.addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    });
  }
  window.addEventListener("pagehide", (e) => {
    if (e.persisted) return;
    clearInterval(clockTimer);
    clearInterval(refreshTimer);
    live.stop();
    if (director) director.destroy();
    if (scene) scene.destroy();
  });
}

bindTooltips();
const page = document.querySelector('[data-orbit-root="1"]');
if (page) startOrbit(page);
