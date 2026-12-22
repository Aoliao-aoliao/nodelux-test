// Orbit 大屏的 3D 地球：国家标记、扩散光圈、镜头转动、四种地球材质。
import nightTextureUrl from "./assets/earth-night.jpg?url";
import countriesUrl from "./assets/countries-orbit.json?url";
import { fetchJSON } from "../app/http";
import { groupHealth } from "./model";
import { closeTooltip } from "./tooltip";

const OVERVIEW_LAT = 20;
const OVERVIEW_ALTITUDE = 1.35;
const FOCUS_ALTITUDE = 1.05;
const AUTO_ROTATE_SPEED = 0.2;
const RESUME_ROTATE_MS = 12000;
const GLOBE_RADIUS = 100;

// 地球材质：质感、环境光、主光强度、透明度
const MATERIALS = Object.freeze({
  matte: { body: "matte", shininess: 2, ambient: 1, key: 0.6, opacity: 1 },
  obsidian: { body: "obsidian", shininess: 26, ambient: 0.55, key: 0.9, opacity: 1 },
  night: { body: "night", shininess: 4, ambient: 0.85, key: 0.55, opacity: 1 },
  glass: { body: "glass", shininess: 8, ambient: 1, key: 0.6, opacity: 0.2 },
});

/** 只在大屏幕、能用 WebGL 时显示地球 */
export function canShowGlobe() {
  if (!window.matchMedia("(min-width: 1024px)").matches) return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function loadCountryShapes() {
  return fetchJSON(countriesUrl)
    .then((d) => (d && Array.isArray(d.features) ? d.features : null))
    .catch(() => null);
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 读页面上 --orbit-xxx 颜色变量（读过就缓存） */
function cssColors(el) {
  const style = getComputedStyle(el);
  const cache = new Map();
  return (name) => {
    if (!cache.has(name)) cache.set(name, style.getPropertyValue("--orbit-" + name).trim());
    return cache.get(name);
  };
}

/** 夜景贴图转成灰度、提亮 */
async function grayTexture(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  ctx.filter = "grayscale(1) contrast(1.35) brightness(1.25)";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.86);
}

function createMarker(country) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "orbit-marker";
  el.dataset.code = country.code;
  el.innerHTML = '<span class="orbit-marker-body"><span class="orbit-marker-ring"></span><b></b></span>';
  if (country.flag) {
    const img = document.createElement("img");
    img.className = "orbit-marker-flag";
    img.alt = "";
    img.addEventListener("error", () => img.remove());
    img.src = country.flag;
    el.appendChild(img);
  }
  return el;
}

function markerLabel(country) {
  const { counts } = country;
  return (
    country.name +
    " · " +
    country.nodes.length +
    " 台" +
    (counts.warn ? " · " + counts.warn + " 台有异常" : "") +
    (counts.off ? " · " + counts.off + " 台离线" : "")
  );
}

export async function createGlobeScene({ root, stage, material, countries, onMarkerClick, onBackgroundClick }) {
  const [{ default: Globe }, shapes] = await Promise.all([import("globe.gl"), loadCountryShapes()]);
  const color = cssColors(root);
  const cleanups = [];
  const listen = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };
  let destroyed = false;

  const globe = Globe({ animateIn: false })(stage)
    .backgroundColor(color("globe-clear"))
    .width(window.innerWidth)
    .height(window.innerHeight)
    .showGraticules(true)
    .showAtmosphere(true)
    .atmosphereColor(color("globe-atmosphere"))
    .atmosphereAltitude(0.1);
  const scene = globe.scene();
  const camera = globe.camera();
  const controls = globe.controls();

  // 半透明的层不写深度，按透明度排先后，避免互相挡住闪烁
  function fixLayers() {
    if (destroyed) return;
    camera.near = 30;
    camera.far = 1500;
    camera.updateProjectionMatrix();
    scene.traverse((obj) => {
      if (!obj.material) return;
      (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((m) => {
        if (m.type === "MeshPhongMaterial") return;
        if (obj.type === "Mesh" && m.type === "MeshBasicMaterial" && m.transparent) {
          if (m.opacity === 0) {
            m.visible = false;
            return;
          }
          m.depthWrite = false;
          obj.renderOrder = m.opacity > 0.08 ? 2 : 1;
        } else if ((obj.type === "LineSegments" || obj.type === "Line") && m.transparent) {
          m.depthWrite = false;
          obj.renderOrder = 3;
        }
      });
    });
  }
  const fixLayersSoon = () => [300, 1200, 3500].forEach((ms) => setTimeout(fixLayers, ms));

  // 主光跟着镜头走，地球正面一直是亮的
  const lights = { ambient: null, key: null, ambientBase: 1, keyBase: 1 };
  scene.traverse((obj) => {
    if (obj.isDirectionalLight) lights.key = obj;
    else if (obj.isAmbientLight) lights.ambient = obj;
  });
  if (lights.key) {
    scene.add(camera);
    camera.add(lights.key);
    lights.key.position.set(-170, 200, 30);
    lights.keyBase = lights.key.intensity;
  }
  if (lights.ambient) lights.ambientBase = lights.ambient.intensity;

  // 地球背后的暗影，大小跟着镜头远近变
  const shade = document.createElement("div");
  shade.className = "orbit-globe-shade";
  stage.appendChild(shade);
  const halfFov = Math.tan(((camera.fov || 50) * Math.PI) / 360);
  let fogOn = false;
  (function followCamera() {
    if (destroyed) return;
    const size = Math.round(
      (window.innerHeight * Math.tan(Math.asin(1 / (1 + globe.pointOfView().altitude)))) / halfFov,
    );
    shade.style.width = size + "px";
    shade.style.height = size + "px";
    if (fogOn && scene.fog) {
      const dist = camera.position.length();
      scene.fog.near = Math.sqrt(Math.max(1, dist * dist - GLOBE_RADIUS * GLOBE_RADIUS)) * 0.97;
      scene.fog.far = dist + 70;
    }
    requestAnimationFrame(followCamera);
  })();

  // ---------- 材质 ----------
  const baseColor = globe.globeMaterial().color.clone();
  const fogColor = baseColor.clone().set(color("globe-fog"));
  let currentMaterial = "";
  let nightTexture = null;

  async function setMaterial(name) {
    const spec = MATERIALS[name] || MATERIALS.glass;
    const key = MATERIALS[name] ? name : "glass";
    currentMaterial = key;
    stage.dataset.material = key;
    if (key === "night") {
      try {
        if (!nightTexture) nightTexture = await grayTexture(nightTextureUrl);
      } catch {
        nightTexture = null;
      }
      if (destroyed || currentMaterial !== "night") return;
      if (nightTexture) {
        globe.globeImageUrl(nightTexture);
        for (let waited = 0; waited < 1500 && !globe.globeMaterial().map; waited += 50) await sleep(50);
        if (destroyed || currentMaterial !== "night") return;
      }
    } else {
      globe.globeImageUrl(null);
    }
    const apply = () => {
      if (destroyed || currentMaterial !== key) return;
      const mat = globe.globeMaterial();
      if (key !== "night") mat.map = null;
      if (!mat.color) mat.color = baseColor.clone();
      mat.color.set(color("globe-body-" + spec.body));
      if (mat.specular) mat.specular.set(color("globe-sheen"));
      mat.shininess = spec.shininess;
      mat.transparent = spec.opacity < 1;
      mat.opacity = spec.opacity;
      mat.depthWrite = spec.opacity >= 1;
      mat.needsUpdate = true;
      if (lights.ambient) lights.ambient.intensity = lights.ambientBase * spec.ambient;
      if (lights.key) lights.key.intensity = lights.keyBase * spec.key;
      globe.showAtmosphere(key !== "glass");
      // 玻璃材质：背面用雾遮一下，看起来是透的而不是穿帮
      const wantFog = key === "glass";
      if (wantFog !== fogOn) {
        fogOn = wantFog;
        scene.fog = wantFog ? { isFog: true, color: fogColor, near: 200, far: 320 } : null;
        scene.traverse((obj) => {
          if (!obj.material) return;
          (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((m) => {
            m.needsUpdate = true;
          });
        });
      }
      fixLayers();
    };
    apply();
    [500, 1500].forEach((ms) => setTimeout(apply, ms));
  }

  // ---------- 国家轮廓 ----------
  let litCountries = new Set();
  const hasShapes = !!shapes;
  if (hasShapes) globe.polygonsTransitionDuration(0).polygonsData(shapes);
  const isLit = (feature) => litCountries.has(feature.properties.iso);
  function paintShapes() {
    if (!hasShapes) return;
    globe
      .polygonAltitude((f) => (isLit(f) ? 0.006 : 0.004))
      .polygonCapColor((f) => color(isLit(f) ? "land-fill-lit" : "land-fill"))
      .polygonSideColor(() => color("land-side"))
      .polygonStrokeColor((f) => color(isLit(f) ? "land-line-lit" : "land-line"));
    fixLayersSoon();
  }

  // ---------- 标记和光圈 ----------
  const markers = new Map();
  let focusCode = null;
  let markerKeys = null;
  let ringKeys = "";
  globe.htmlLat("lat").htmlLng("lng").htmlAltitude(0.012).htmlElement((d) => d.el);
  globe
    .ringLat("lat")
    .ringLng("lng")
    .ringMaxRadius((d) => (d.health === "warn" ? 3.6 : 2.6))
    .ringPropagationSpeed((d) => (d.health === "warn" ? 1.5 : 0.9))
    .ringRepeatPeriod((d) => (d.health === "warn" ? 1400 : d.period))
    .ringColor((d) => (d.health === "warn" ? [color("ring-warn"), color("ring-warn-end")] : [color("ring-ok"), color("ring-ok-end")]));

  function paintMarker(marker) {
    const { counts } = marker.country;
    const total = marker.country.nodes.length;
    const el = marker.el;
    el.style.setProperty("--orbit-marker-ok", ((counts.ok / total) * 100).toFixed(1) + "%");
    el.style.setProperty("--orbit-marker-warn", (((counts.ok + counts.warn) / total) * 100).toFixed(1) + "%");
    el.dataset.health = groupHealth(counts);
    el.dataset.single = total === 1 ? "true" : "false";
    el.dataset.focus = focusCode ? (marker.country.code === focusCode ? "self" : "other") : "none";
    el.querySelector("b").textContent = total > 1 ? String(total) : "";
    const label = markerLabel(marker.country);
    el.setAttribute("aria-label", label);
    el.dataset.tooltip = label;
  }

  function setCountries(list) {
    const keys = list
      .map((c) => c.code)
      .sort()
      .join(",");
    if (keys !== markerKeys) {
      markerKeys = keys;
      const codes = new Set(list.map((c) => c.code));
      Array.from(markers.keys()).forEach((code) => {
        if (!codes.has(code)) markers.delete(code);
      });
      list.forEach((c) => {
        if (!markers.has(c.code)) markers.set(c.code, { el: createMarker(c), lat: c.lat, lng: c.lng, country: c });
      });
      globe.htmlElementsData(Array.from(markers.values()));
      litCountries = codes;
      paintShapes();
    }
    list.forEach((c) => {
      const marker = markers.get(c.code);
      marker.country = c;
      paintMarker(marker);
    });
    const rings = list
      .map((c) => c.code + groupHealth(c.counts))
      .sort()
      .join(",");
    if (rings !== ringKeys) {
      ringKeys = rings;
      globe.ringsData(
        list
          .filter((c) => groupHealth(c.counts) !== "off")
          .map((c, i) => ({ lat: c.lat, lng: c.lng, health: groupHealth(c.counts), period: 2800 + ((i * 397) % 2000) })),
      );
    }
  }

  function setFocus(code) {
    focusCode = code || null;
    markers.forEach(paintMarker);
  }

  // 转到地球背面的标记藏起来
  const hideBackMarkers = setInterval(() => {
    const pov = globe.pointOfView();
    const rad = Math.PI / 180;
    const horizon = 1 / (1 + pov.altitude) + 0.04;
    markers.forEach((m) => {
      const facing =
        Math.sin(pov.lat * rad) * Math.sin(m.lat * rad) +
        Math.cos(pov.lat * rad) * Math.cos(m.lat * rad) * Math.cos((pov.lng - m.lng) * rad);
      if (facing < horizon) m.el.dataset.hidden = "true";
      else if (facing > horizon + 0.06) m.el.dataset.hidden = "false";
    });
  }, 100);

  // ---------- 镜头 ----------
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let rotationHeld = false;
  let resumeTimer = null;
  controls.enableZoom = false;
  controls.autoRotateSpeed = AUTO_ROTATE_SPEED;
  controls.autoRotate = !reducedMotion;
  globe.pointOfView({ lat: OVERVIEW_LAT, lng: 118, altitude: OVERVIEW_ALTITUDE }, 0);

  function holdRotation(hold) {
    rotationHeld = hold;
    clearTimeout(resumeTimer);
    controls.autoRotate = !hold && !reducedMotion;
  }
  // 手动拖动时停转，松手 12 秒后再继续转
  const onDragStart = () => {
    clearTimeout(resumeTimer);
    controls.autoRotate = false;
  };
  const onDragEnd = () => {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (!destroyed && !rotationHeld) controls.autoRotate = !reducedMotion;
    }, RESUME_ROTATE_MS);
  };
  controls.addEventListener("start", onDragStart);
  controls.addEventListener("end", onDragEnd);
  cleanups.push(() => {
    controls.removeEventListener("start", onDragStart);
    controls.removeEventListener("end", onDragEnd);
  });

  function flyToCountry(code, ms) {
    const marker = markers.get(code);
    if (!marker) return false;
    globe.pointOfView({ lat: marker.lat, lng: marker.lng, altitude: FOCUS_ALTITUDE }, ms);
    return true;
  }
  function flyToOverview(ms) {
    globe.pointOfView({ lat: OVERVIEW_LAT, lng: globe.pointOfView().lng, altitude: OVERVIEW_ALTITUDE }, ms);
  }

  // ---------- 点击 ----------
  listen(stage, "click", (e) => {
    const marker = e.target.closest(".orbit-marker");
    if (!marker) return;
    closeTooltip();
    if (typeof onMarkerClick === "function") onMarkerClick(marker.dataset.code);
  });
  // 点空白处（没拖动）算点背景
  let downAt = null;
  listen(
    stage,
    "pointerdown",
    (e) => {
      downAt = e.target.tagName === "CANVAS" ? [e.clientX, e.clientY] : null;
    },
    true,
  );
  listen(
    stage,
    "pointerup",
    (e) => {
      const moved = downAt ? Math.abs(e.clientX - downAt[0]) + Math.abs(e.clientY - downAt[1]) : Infinity;
      downAt = null;
      if (moved < 5 && typeof onBackgroundClick === "function") onBackgroundClick();
    },
    true,
  );
  listen(window, "resize", () => {
    globe.width(window.innerWidth).height(window.innerHeight);
    fixLayers();
  });
  listen(document, "visibilitychange", () => {
    if (document.hidden) globe.pauseAnimation();
    else globe.resumeAnimation();
  });

  // 等材质、贴图都上好了再显示，避免闪一下白球
  fixLayers();
  setCountries(Array.isArray(countries) ? countries : []);
  await setMaterial(material);
  await nextFrame();
  await nextFrame();
  await sleep(350);
  fixLayers();
  await nextFrame();

  return {
    setCountries,
    setFocus,
    setMaterial,
    holdRotation,
    flyToCountry,
    flyToOverview,
    hasCountry: (code) => markers.has(code),
    destroy() {
      destroyed = true;
      clearInterval(hideBackMarkers);
      clearTimeout(resumeTimer);
      cleanups.forEach((fn) => fn());
      if (typeof globe._destructor === "function") globe._destructor();
      shade.remove();
    },
  };
}
