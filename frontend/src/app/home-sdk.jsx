import { useState, useLayoutEffect, useMemo, useEffect } from "react";
import {
  sortNodes,
  orderGroups,
  nodeGroupIds,
  tagCounts,
  nodeTags,
  sortSpec,
  matchesFilters,
  SORT_TYPES,
  sortChoices,
  groupsFromNodes,
  matchesSearch,
} from "./catalog";
import {
  classifyLatency,
  classifyPacketLoss,
  getWorstLevel,
  normalizeMeasurement,
  normalizeRegion,
  regionName,
  regionView,
  createNodeViewCache,
  tagViews,
} from "./node-view";
import { readBootstrap, readJsonScript } from "./ui-core";
import { devicePref, prefKey, Preferences, getStatsChannel } from "./runtime";
import {
  matchRoute,
  isShareLink,
  homeViewFor,
  createShadowStatsChannel,
} from "./app";
import { NetworkTargetIsp } from "./nq-board";
import {
  finiteOrNull,
  severityFromQuality,
  readState,
  isNodeOnline,
  nodeRegion,
  nodeStat,
  cpuPercent,
  usagePercent,
  nonNegative,
} from "./node-numbers";
import { calendarDaysLeft, daysUntilExpiry } from "./format";
import { BusinessTime } from "./business-time";
import { summarizePremium } from "./purchase-premium";
import { HIDDEN_PAUSE_MS, createStatsSocket } from "./stats-socket";
import { normalizeGranularity } from "./network-archive";
import { leaveIfShut } from "./http";
import "./traffic-libs";
import "./network-target-isp";
const STATUS_TEXT = {
  loading: "获取中…",
  no_data: "暂无",
  stale: "--",
  refresh_failed: "失败",
};
function probeStatus({ online, refreshFailed, ageSec } = {}) {
  if (online === false) {
    return "节点已离线";
  }
  if (refreshFailed === true) {
    return "刷新失败，暂无最新探测";
  }
  if (typeof ageSec === "number" && Number.isFinite(ageSec) && ageSec >= 60) {
    if (ageSec < 3600) {
      return `已 ${Math.floor(ageSec / 60)} 分钟未收到新探测`;
    }
    if (ageSec < 86400) {
      return `已 ${Math.floor(ageSec / 3600)} 小时未收到新探测`;
    }
    return `已 ${Math.floor(ageSec / 86400)} 天未收到新探测`;
  }
  return "暂未收到新探测";
}
function emptyNetworkView() {
  return {
    scope: {
      mode: "aggregate",
      targetName: "全部目标",
    },
    current: {
      latencyMs: null,
      packetLossPct: null,
    },
    targetStatuses: [],
    trend24h: [],
    freshness: {
      state: "no_data",
    },
    readStatus: {
      current: "loading",
      probe: "loading",
      history24h: "loading",
    },
  };
}
function networkReadState(e) {
  const t = String(e.readStatus?.current || "ok");
  if (t === "loading") {
    return "loading";
  }
  const r = String(e.freshness?.state || "no_data");
  if (r === "stale") {
    return "stale";
  }
  if (t === "error" || t === "timeout" || e.freshness?.refreshFailed === true) {
    return "refresh_failed";
  }
  if (r === "no_data") {
    return "no_data";
  }
  return r;
}
function parseNetworkView(e, receivedAtMs) {
  if (!e) {
    const u = emptyNetworkView();
    u.readStatus = {
      current: "error",
      probe: "error",
      history24h: "error",
    };
    u.freshness = {
      state: "no_data",
      refreshFailed: true,
      usingLastSuccess: false,
    };
    return u;
  }
  const r = JSON.parse(JSON.stringify(e.payload));
  const n = Math.floor((receivedAtMs - e.receivedAtMs) / 1000);
  const s = (r.freshness = {
    ...(r.freshness || {}),
  });
  const i =
    typeof s.staleAfterSec === "number" ? Math.max(0, s.staleAfterSec) : 180;
  const a = freshnessOf(s.state, s.ageSec, n, i);
  s.ageSec = a.ageSec;
  s.refreshFailed = true;
  s.usingLastSuccess = true;
  r.readStatus = {
    ...(r.readStatus || {}),
    current: "error",
  };
  r.targetStatuses = (r.targetStatuses || []).map((u) => {
    const l = typeof u.ageSec === "number" ? u.ageSec : null;
    const o = l === null ? null : l + n;
    const m = n >= 0 && l !== null && l >= 0 && o !== null && o <= i;
    const f = typeof u.statusAgeSec === "number" ? u.statusAgeSec : l;
    const statusAgeSec = f === null ? null : f + n;
    const c =
      n >= 0 &&
      f !== null &&
      f >= 0 &&
      statusAgeSec !== null &&
      statusAgeSec <= i;
    return {
      ...u,
      latencyMs: m ? u.latencyMs : null,
      packetLossPct: m ? u.packetLossPct : null,
      ageSec: o,
      statusAgeSec,
      state: c ? "refresh_failed" : u.sampledAt == null ? "no_data" : "stale",
    };
  });
  if (a.expired) {
    const u = {
      ...(r.current || {}),
      latencyMs: null,
      packetLossPct: null,
    };
    delete u.unresponsive;
    r.current = u;
    s.state = "stale";
  }
  if (r.isps) {
    r.isps = Object.fromEntries(
      Object.entries(r.isps).map(([u, l]) => {
        const o = freshnessOf(l.state, l.ageSec, n, i);
        if (!o.expired) {
          return [
            u,
            {
              ...l,
              ageSec: o.ageSec,
            },
          ];
        }
        const m = {
          ...l,
          ageSec: o.ageSec,
          latencyMs: null,
          packetLossPct: null,
          state: "stale",
        };
        delete m.unresponsive;
        return [u, m];
      }),
    );
  }
  return r;
}
function freshnessOf(state, ageSec, r, n) {
  const s = typeof ageSec === "number" ? ageSec : null;
  const i = s === null ? null : s + r;
  const expired =
    state !== "no_data" &&
    (r < 0 || (s !== null && s < 0) || i === null || i < 0 || i > n);
  return {
    ageSec: i,
    expired,
  };
}
function hourTrend(e, t) {
  const r = Math.floor((t * 1000) / 3600000) * 3600;
  const n = (e.trend24h || []).filter((a) => Number(a.bucketAt) > 0);
  const latency = [];
  const loss = [];
  for (let a = 0; a < 24; a++) {
    const u = r - (24 - a) * 3600;
    const l = n.find((o) => Math.floor(Number(o.bucketAt) / 3600) * 3600 === u);
    latency.push(l && l.latencyMs != null ? Number(l.latencyMs) : null);
    loss.push(l && l.packetLossPct != null ? Number(l.packetLossPct) : null);
  }
  return {
    latency,
    loss,
  };
}
function hourWindow(e, t) {
  const start = Math.floor((e * 1000) / 3600000) * 3600 - (24 - t) * 3600;
  return {
    start,
    end: start + 3600,
  };
}
function createStore(e, t = {}) {
  let r = e;
  let n = 0;
  let s = false;
  let i = false;
  const a = () => {
    for (const d of [...set]) {
      if (set.has(d)) {
        c(d);
      }
    }
  };
  const set = new Set();
  let l = null;
  let o;
  let m;
  const f = t.equal ?? Object.is;
  const g = (d) => {
    if (!f(r, d)) {
      r = d;
      n++;
      if (s) {
        if (!i) {
          i = true;
          queueMicrotask(() => {
            i = false;
            a();
          });
        }
      } else {
        a();
      }
    }
  };
  function c(d) {
    if (
      d.revision !== n &&
      ((d.revision = n), !(d.delivered && f(d.last, r)))
    ) {
      d.last = r;
      d.delivered = true;
      try {
        d.fn(r, d.cancel);
      } catch (error) {
        console.error("[NodeluxTheme] subscriber", error);
      }
    }
  }
  const h = () => {
    clearTimeout(m);
    m = undefined;
    const d = l;
    l = null;
    d?.abort();
    const y = o;
    o = undefined;
    y?.();
  };
  const p = () => {
    const d = !!t.pauseWhenHidden && document.hidden;
    if (!set.size || (d && (!l || !t.hiddenGraceMs))) {
      h();
      return;
    }
    if (d) {
      m ??= setTimeout(() => {
        m = undefined;
        if (document.hidden) {
          h();
        }
      }, t.hiddenGraceMs);
      return;
    }
    clearTimeout(m);
    m = undefined;
    if (l || !t.start) {
      return;
    }
    const abortController = new AbortController();
    l = abortController;
    try {
      s = true;
      const S = t.start({
        signal: abortController.signal,
        emit: (P) => {
          if (l === abortController && !abortController.signal.aborted) {
            g(P);
          }
        },
      });
      if (l === abortController) {
        o = S || undefined;
      } else {
        S?.();
      }
    } catch (error) {
      h();
      throw error;
    } finally {
      s = false;
    }
  };
  return {
    get: () => r,
    set: g,
    subscribe(fn) {
      const y = {
        fn,
        revision: -1,
        delivered: false,
        cancel: () => {
          set.delete(y);
          if (!set.size) {
            document.removeEventListener("visibilitychange", p);
            h();
          }
        },
      };
      set.add(y);
      if (set.size === 1 && t.pauseWhenHidden) {
        document.addEventListener("visibilitychange", p);
      }
      c(y);
      try {
        p();
      } catch (error) {
        set.delete(y);
        if (!set.size) {
          document.removeEventListener("visibilitychange", p);
        }
        throw error;
      }
      return y.cancel;
    },
  };
}
const SDK_ERRORS = {
  INIT_REQUIRED: "请先 await NodeluxTheme.init()",
  DENIED: "不允许",
  NOT_FOUND: "不存在或不可见",
  INVALID_URL: "只能请求本站地址",
  INVALID_DATA: "响应数据不可用",
  INVALID_JSON: "响应不是有效 JSON",
  NETWORK_ERROR: "网络请求失败",
  ABORTED: "请求已取消",
  TIMEOUT: "请求超时",
  UNSUPPORTED: "当前能力不支持",
  MAP_UNAVAILABLE: "地图加载失败",
};
class SdkError extends Error {
  constructor(t) {
    super(SDK_ERRORS[t] ?? `读取失败（${t}）`);
    this.name = "NodeluxThemeError";
    this.code = t;
  }
  toJSON() {
    return {
      code: this.code,
      message: this.message,
    };
  }
}
function toSdkError(e) {
  if (e instanceof SdkError) {
    return e;
  }
  const t = e;
  const r =
    typeof t?.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(t.code)
      ? t.code
      : t?.name === "AbortError"
        ? "ABORTED"
        : "NETWORK_ERROR";
  return new SdkError(r);
}
let refreshPromise = null;
let sessionExpired = false;
function refreshSession(e) {
  refreshPromise ??= fetch("/api/auth/refresh", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(e
        ? {
            "X-CSRF-Token": e,
          }
        : {}),
    },
  })
    .then(
      (t) => {
        if (t.status === 401 || t.status === 403) {
          sessionExpired = true;
        }
        return t.ok;
      },
      () => false,
    )
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}
async function retryAfterCsrf(e, t) {
  if (e.status !== 403) {
    return null;
  }
  const r = await e
    .clone()
    .json()
    .catch(() => null);
  const n =
    r?.errorCode === "CSRF_TOKEN_INVALID" && typeof r.csrfToken === "string"
      ? r.csrfToken
      : "";
  if (/^[0-9a-f]{64}$/i.test(n) && n !== t) {
    return n;
  }
  return null;
}
function createRequester(e) {
  let t = null;
  const r = () => {
    const n = e()?.viewer.csrfToken ?? "";
    if (t && t.stale === n) {
      return t.token;
    }
    return n;
  };
  return async (s, i = {}) => {
    try {
      const a = new URL(s, location.href);
      if (
        !s.startsWith("/") ||
        s.startsWith("//") ||
        a.origin !== location.origin
      ) {
        throw {
          code: "INVALID_URL",
          message: "只能请求本站地址",
        };
      }
      const headers = new Headers(i.headers);
      headers.set("Accept", "application/json");
      headers.set("X-Nodelux-View", "sdk");
      const method = (i.method ?? "GET").toUpperCase();
      if (typeof i.body === "string" && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      const o = method !== "GET" && method !== "HEAD";
      const { envelope, ...rest } = i;
      const g = () => {
        if (o && r()) {
          headers.set("X-CSRF-Token", r());
        }
        return fetch(a.pathname + a.search, {
          ...rest,
          method,
          headers,
          credentials: "same-origin",
        });
      };
      let c = await g();
      const token = o
        ? await retryAfterCsrf(c, headers.get("X-CSRF-Token") ?? "")
        : null;
      if (token) {
        t = {
          stale: e()?.viewer.csrfToken ?? "",
          token,
        };
        c = await g();
      }
      if (
        e()?.viewer.admin === true &&
        !sessionExpired &&
        (c.ok
          ? c.headers.get("X-Auth-State") === "expired"
          : c.status === 401) &&
        (await refreshSession(r()))
      ) {
        c = await g();
      }
      let p;
      try {
        p = await c.json();
      } catch {
        throw {
          code: c.ok ? "INVALID_JSON" : `HTTP_${c.status}`,
          message: `响应无法解析（${c.status}）`,
        };
      }
      const d = p !== null && typeof p === "object" ? p : null;
      if (
        !c.ok ||
        d?.success === false ||
        d?.status === false ||
        d?.status === "error" ||
        d?.status === "fail"
      ) {
        const P = d?.error;
        // 面板自己回的 401、403、404 都带 errorCode，没带的是反向代理、防护页给的
        const foreign =
          [401, 403, 404].includes(c.status) &&
          typeof d?.errorCode !== "string";
        throw {
          code:
            (foreign
              ? `HTTP_${c.status}`
              : c.status === 404
                ? "NOT_FOUND"
                : undefined) ??
            d?.code ??
            d?.errorCode ??
            (typeof d?.error === "string" &&
            /^[A-Z][A-Z0-9_]{0,63}$/.test(d.error)
              ? d.error
              : undefined) ??
            P?.code ??
            (c.ok ? "REQUEST_FAILED" : `HTTP_${c.status}`),
          message: d?.message ?? P?.message ?? "请求失败",
        };
      }
      const y =
        method === "GET" &&
        (a.pathname === "/api/allnode_status" ||
          /^\/stats\/[^/]+\/latest$/.test(a.pathname));
      const S = d?.type === "stats" || y;
      if (d?.error && !("success" in d)) {
        throw {
          code: c.status === 404 ? "NOT_FOUND" : "REQUEST_FAILED",
          message: "",
        };
      }
      if (
        !envelope &&
        d &&
        !S &&
        ("success" in d || "status" in d || Object.keys(d).length === 1) &&
        "data" in d
      ) {
        return d.data;
      }
      return p;
    } catch (error) {
      throw toSdkError(error);
    }
  };
}
const STAT_TABS = ["terminal", "manual-diagnosis"];
function isThemedStatPage(e) {
  if (
    !/^\/stats\/[^/]+\/?$/.test(e.pathname) ||
    e.searchParams.get("nlx_theme") === "off" ||
    !STAT_TABS.includes(e.hash.slice(1).split("/")[0] ?? "")
  ) {
    return null;
  }
  const t = new URL(e.href);
  t.searchParams.set("nlx_theme", "off");
  return t.href;
}
function cleanUrl(e) {
  const t = matchRoute(e.pathname);
  const r = new URL(e);
  for (const a of [...r.searchParams.keys()]) {
    if (/token|secret|password|api_?key|authorization/i.test(a)) {
      r.searchParams.delete(a);
    }
  }
  const query = {};
  for (const a of [
    "range",
    "view",
    "status",
    "expiry",
    "region",
    "group",
    "target",
  ]) {
    const u = r.searchParams.get(a);
    if (u !== null) {
      Object.assign(query, {
        [a]: u,
      });
    }
  }
  const params = Object.keys(query).length
    ? {
        query,
      }
    : {};
  const i = r.hash.slice(1).split("/")[0];
  if (
    [
      "status",
      "overview",
      "ip-info",
      "network-quality",
      "mtr-monitor",
    ].includes(i ?? "")
  ) {
    params.tab = i === "status" ? "overview" : i;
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
  if (
    t?.page === "home" ||
    t?.page === "network-quality" ||
    t?.page === "service-status"
  ) {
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
function matchPage(e, pages, r) {
  const n = cleanUrl(e);
  const s = matchRoute(e.pathname);
  return (
    e.origin === r &&
    n.page !== "other" &&
    pages.includes(n.page) &&
    e.searchParams.get("nlx_theme") !== "off" &&
    !(s && isShareLink(s, e)) &&
    !isThemedStatPage(e)
  );
}
function freezeSettings(themeSettings) {
  if (
    themeSettings &&
    typeof themeSettings === "object" &&
    !Array.isArray(themeSettings)
  ) {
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
function buildContext(e, t, dark, matches, origin) {
  if (!e) {
    return emptyContext();
  }
  const wallpaper = e.theme.wallpaper;
  const a = devicePref(wallpaper, dark, matches, origin);
  const pages = (t?.pages ?? []).filter((o) =>
    ["home", "node", "network-quality", "service-status"].includes(o),
  );
  const footer = e.site.footer;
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
      items: e.site.navigation.items.map((o) => {
        const m = new URL(o.href, origin);
        return {
          id: o.id,
          label: o.label,
          href: o.href,
          icon: o.icon,
          newWindow: o.newWindow,
          kind: o.kind === "link" ? "link" : "builtin",
          themeRoute:
            matchPage(m, pages, origin) && cleanUrl(m).page !== "other",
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
      customCss: e.theme.customCss,
      customCssOff: e.theme.customCssOff === true, // 管理员关掉以后还能在外观菜单里再打开
      wallpaper: {
        enabled: wallpaper.enabled,
        url: a?.url ?? null,
        brightness: (a?.brightness ?? wallpaper.brightness / 100) * 100,
        blurPx: Number(a?.filter.match(/blur\(([\d.]+)px\)/)?.[1] ?? 0),
        fixed: wallpaper.fixed,
        size: wallpaper.size,
        dominantColor: a?.dominant ?? wallpaper.dominantColor,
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
          e.home.region.enabled &&
          e.home.region.showGlobe &&
          !(matches && e.home.region.hideMobileGlobe),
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
          [...e.stat.tabs.visible, ...e.stat.tabs.allowed].map((o) => {
            if (o === "status") {
              return "overview";
            }
            return o;
          }),
        ),
      ]
        .filter((o) =>
          ["overview", "network-quality", "ip-info", "mtr-monitor"].includes(o),
        )
        .map((o) => ({
          id: o,
          label: {
            overview: "概况",
            "network-quality": "网络质量",
            "ip-info": "IP 信息",
            "mtr-monitor": "路由监控",
          }[o],
          visible: e.stat.tabs.visible.includes(
            o === "overview" ? "status" : o,
          ),
          availability: e.stat.tabs.allowed.includes(
            o === "overview" ? "status" : o,
          )
            ? "ok"
            : "denied",
        })),
    },
    networkQuality: {
      availability: "ok",
      reason: null,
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
          e.app.denied?.page === "stat" ||
          (e.stat.guestDetailEnabled === false && !e.viewer.admin)
            ? "denied"
            : "ok",
        reason: null,
      },
      "network-quality": {
        availability:
          e.app.denied?.page === "network-quality" ? "denied" : "ok",
        reason:
          e.app.denied?.page === "network-quality" ? "NAV_ADMIN_ONLY" : null,
      },
      "service-status": {
        availability: e.app.denied?.page === "service-status" ? "denied" : "ok",
        reason: null,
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
  const t = readJsonScript("ds-theme");
  const r = window.matchMedia("(max-width: 768px)");
  let dark = document.documentElement.dataset.colorMode === "dark";
  const s = () => buildContext(e, t, dark, r.matches, location.origin);
  const i = createStore(s(), {
    equal: (c, h) => JSON.stringify(c) === JSON.stringify(h),
  });
  const request = createRequester(() => e);
  const source = createStore(e);
  const environmentStore = createStore(
    {
      dark,
      mobile: r.matches,
    },
    {
      equal: (c, h) => c.dark === h.dark && c.mobile === h.mobile,
    },
  );
  const o = () => {
    source.set(e);
    i.set(s());
    environmentStore.set({
      dark,
      mobile: r.matches,
    });
  };
  r.addEventListener("change", o);
  function m(c) {
    if (
      !c ||
      c.v !== 1 ||
      !c.home ||
      !c.site ||
      !c.theme ||
      !c.viewer ||
      !c.stat
    ) {
      throw {
        code: "INVALID_DATA",
        message: "",
      };
    }
  }
  const f = () => {
    const c = cleanUrl(new URL(location.href));
    return `/api/public/bootstrap${c.page === "node" && c.params.sid ? `?sid=${encodeURIComponent(c.params.sid)}` : ""}`;
  };
  let g;
  return {
    store: i,
    source,
    environmentStore,
    request,
    themeId: t?.id ?? "static",
    bootstrap: () => e,
    environment: () => ({
      dark,
      mobile: r.matches,
    }),
    setDark(c) {
      dark = c;
      o();
    },
    async refresh(c) {
      const h = await request(f(), {
        signal: c,
      });
      if (c?.aborted) {
        throw {
          code: "ABORTED",
          message: "",
        };
      }
      m(h);
      e = h;
      o();
      return i.get();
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
        o();
      }
    },
    initialize() {
      return (g ??= (async () => {
        if (!e) {
          if (document.hidden) {
            await new Promise((resolve) => {
              const p = () => {
                if (!document.hidden) {
                  document.removeEventListener("visibilitychange", p);
                  resolve();
                }
              };
              document.addEventListener("visibilitychange", p);
            });
          }
          const c = await request("/api/public/bootstrap");
          m(c);
          e = c;
          o();
        }
        return i.get();
      })().catch((c) => {
        g = undefined;
        throw toSdkError(c);
      }));
    },
    dispose() {
      r.removeEventListener("change", o);
    },
  };
}
const loadingResource = (availability = "ok") => ({
  data: null,
  phase: availability === "ok" ? "loading" : "ready",
  freshness: "stale",
  availability,
  error: null,
  receivedAt: null,
});
const readyResource = (e, t = Date.now() / 1000) => ({
  data: e,
  phase: "ready",
  freshness: "live",
  availability: "ok",
  error: null,
  receivedAt: t,
});
// 只看面板自己写明的原因。HTTP_404 这类是没有原因的网页（面板重启时反向代理给的、防护页），过一会就好，不能当成没有权限、以后都不再读
function availabilityOf(code) {
  if (code === "UNSUPPORTED") {
    return "unsupported";
  }
  if (
    code === "TIME_RANGE_EXCEEDED" ||
    code === "NAV_ACCESS_DENIED" ||
    code === "NAV_ADMIN_ONLY" ||
    code === "NOT_FOUND" ||
    code === "DENIED"
  ) {
    return "denied";
  }
  if (code === "DISABLED" || code === "PLUGIN_DISABLED") {
    return "disabled";
  }
  if (code === "LOCKED") {
    return "locked";
  }
  return "ok";
}
function createResource(e) {
  let t = null;
  let r = null;
  let n = false;
  let s;
  let i;
  let a = 0;
  let u = null;
  const l = () => e.gate?.get() ?? "ok";
  const o = createStore(e.initial ?? loadingResource(l()), {
    start() {
      n = true;
      document.addEventListener("visibilitychange", f);
      const c = e.gate?.subscribe(f);
      f();
      return () => {
        n = false;
        c?.();
        if (!a) {
          document.removeEventListener("visibilitychange", f);
          cancel();
        }
      };
    },
  });
  function cancel() {
    clearTimeout(s);
    s = undefined;
    clearTimeout(i);
    i = undefined;
    const c = r;
    r = null;
    t = null;
    c?.abort();
  }
  function f() {
    if (document.hidden || l() !== "ok") {
      cancel();
      if (l() !== "ok") {
        o.set(loadingResource(l()));
      }
      return;
    }
    if (!(n || a)) {
      return;
    }
    const c =
      o.get().receivedAt === null
        ? Infinity
        : Date.now() / 1000 - o.get().receivedAt;
    if (!e.freshFor || c >= e.freshFor) {
      g();
    } else if (n && e.interval && !s && !t) {
      s = setTimeout(
        () => {
          s = undefined;
          g();
        },
        Math.max(0, e.interval - c * 1000),
      );
    }
  }
  function g() {
    if (t) {
      return t;
    }
    if (l() !== "ok" || u) {
      if (l() !== "ok") {
        o.set(loadingResource(l()));
      }
      return Promise.resolve(o.get());
    }
    const abortController = new AbortController();
    r = abortController;
    clearTimeout(s);
    const h = setTimeout(() => abortController.abort(), 15000);
    i = h;
    o.set({
      ...o.get(),
      phase: "loading",
      error: null,
    });
    t = Promise.resolve()
      .then(() => {
        if (abortController.signal.aborted) {
          throw {
            code: "ABORTED",
            message: "",
          };
        }
        return e.load(abortController.signal);
      })
      .then(
        (p) => {
          if (r === abortController && !abortController.signal.aborted) {
            o.set(readyResource(p));
          }
        },
        (p) => {
          if (r !== abortController) {
            return;
          }
          const d = toSdkError(p);
          const y = availabilityOf(d.code);
          if (y !== "ok") {
            u = y;
          }
          o.set(
            y === "ok"
              ? {
                  ...o.get(),
                  phase: "ready",
                  freshness: "stale",
                  error: d,
                }
              : {
                  ...loadingResource(y),
                  error: d,
                },
          );
        },
      )
      .finally(() => {
        clearTimeout(h);
        if (i === h) {
          i = undefined;
        }
        if (r === abortController) {
          if (abortController.signal.aborted && o.get().phase === "loading") {
            o.set({
              ...o.get(),
              phase: "ready",
              freshness: "stale",
              error: {
                code: "TIMEOUT",
                message: "",
              },
            });
          }
          r = null;
          t = null;
          if (
            n &&
            !document.hidden &&
            e.interval &&
            o.get().availability === "ok"
          ) {
            s = setTimeout(() => void g(), e.interval);
          }
        }
      })
      .then(() => o.get());
    return t;
  }
  return {
    get() {
      const c = l();
      if (c !== "ok" && o.get().availability !== c) {
        cancel();
        o.set(loadingResource(c));
      }
      return o.get();
    },
    subscribe: o.subscribe,
    cancel,
    async refresh(c) {
      if (c?.aborted) {
        return o.get();
      }
      a++;
      if (a === 1) {
        document.addEventListener("visibilitychange", f);
      }
      let h;
      const p = new Promise((resolve) => {
        h = resolve;
        c?.addEventListener("abort", h, {
          once: true,
        });
      });
      const d = e.gate?.subscribe(() => {
        if (l() !== "ok") {
          f();
        }
      });
      let y;
      try {
        do {
          if (document.hidden) {
            await Promise.race([
              p,
              new Promise((resolve) => {
                y = () => {
                  if (!document.hidden) {
                    resolve();
                  }
                };
                document.addEventListener("visibilitychange", y);
              }),
            ]);
          }
          if (y) {
            document.removeEventListener("visibilitychange", y);
            y = undefined;
          }
          if (c?.aborted) {
            return o.get();
          }
          await Promise.race([g(), p]);
        } while (document.hidden && !c?.aborted && l() === "ok" && !u);
        return o.get();
      } finally {
        if (y) {
          document.removeEventListener("visibilitychange", y);
        }
        if (h) {
          c?.removeEventListener("abort", h);
        }
        d?.();
        a--;
        if (!n && !a) {
          document.removeEventListener("visibilitychange", f);
          cancel();
        }
      }
    },
  };
}
function derived(e, t) {
  let r;
  let n;
  let s;
  let i = null;
  const a = () => {
    const l = e.get();
    if (l !== r) {
      if (l.data !== s) {
        s = l.data;
        i = s === null ? null : t(s);
      }
      r = l;
      n = {
        ...l,
        data: i,
      };
    }
    return n;
  };
  const u = createStore(a(), {
    start: ({ emit }) => e.subscribe(() => emit(a())),
  });
  return {
    get: a,
    subscribe(l) {
      u.set(a());
      return u.subscribe(l);
    },
    async refresh() {
      await e.refresh();
      u.set(a());
      return a();
    },
  };
}
function select(e, t) {
  let r = e.get();
  let n = t(r);
  const s = () => {
    const a = e.get();
    if (a !== r) {
      r = a;
      const u = t(a);
      if (JSON.stringify(n) !== JSON.stringify(u)) {
        n = u;
      }
    }
    return n;
  };
  const i = createStore(s(), {
    start: ({ emit }) => e.subscribe(() => emit(s())),
  });
  return {
    get: s,
    subscribe(a) {
      i.set(s());
      return i.subscribe(a);
    },
  };
}
function combine(e, t, r) {
  let n = [];
  let s;
  const i = () => {
    const u = e.map((l) => l.get());
    if (!s || u.some((l, o) => l !== n[o])) {
      n = u;
      const l = t();
      if (
        !s ||
        l.data !== s.data ||
        l.phase !== s.phase ||
        l.freshness !== s.freshness ||
        l.availability !== s.availability ||
        l.error !== s.error ||
        l.receivedAt !== s.receivedAt
      ) {
        s = l;
      }
    }
    return s;
  };
  const a = createStore(i(), {
    start: ({ emit }) => {
      const l = e.map((o) => o.subscribe(() => emit(i())));
      return () => l.forEach((o) => o());
    },
  });
  return {
    get: i,
    subscribe(u) {
      a.set(i());
      return a.subscribe(u);
    },
    async refresh() {
      await r();
      a.set(i());
      return i();
    },
  };
}
function createRefCache() {
  const map = new Map();
  const map_1 = new Map();
  const r = new FinalizationRegistry(({ key, ref }) => {
    if (map.get(key) === ref) {
      map.delete(key);
    }
  });
  return (n, s) => {
    const i = map_1.get(n) ?? map.get(n)?.deref();
    if (i) {
      return i;
    }
    const a = s();
    const ref = new WeakRef(a);
    map.set(n, ref);
    r.register(a, {
      key: n,
      ref,
    });
    const l = a;
    if (l.subscribe && l.refresh) {
      let o = 0;
      const m = () => {
        o++;
        map_1.set(n, a);
      };
      const f = () => {
        if (--o === 0) {
          map_1.delete(n);
        }
      };
      const g = l.subscribe.bind(a);
      const c = l.refresh.bind(a);
      l.subscribe = (h) => {
        m();
        let p = false;
        let d;
        const y = () => {
          if (!p) {
            p = true;
            d?.();
            f();
          }
        };
        try {
          d = g((S, P) => {
            if (p) {
              return P();
            }
            h(S, y);
            if (p) {
              P();
            }
          });
        } catch (error) {
          y();
          throw error;
        }
        if (p) {
          d();
        }
        return y;
      };
      l.refresh = (...h) => {
        m();
        return c(...h).finally(f);
      };
    }
    return a;
  };
}
function stableKey(e) {
  if (Array.isArray(e)) {
    return `[${e.map(stableKey).join(",")}]`;
  }
  if (e && typeof e === "object") {
    return `{${Object.entries(e)
      .filter(([, t]) => t !== undefined)
      .sort(([t], [r]) => t.localeCompare(r))
      .map(([t, r]) => `${JSON.stringify(t)}:${stableKey(r)}`)
      .join(",")}}`;
  }
  return JSON.stringify(e);
}
function phaseOf(e) {
  return (
    {
      loading: "loading",
      fresh: "fresh",
      partial: "partial",
      stale: "stale",
      no_data: "no-data",
      observer_failed: "observer-failed",
      refresh_failed: "refresh-failed",
    }[String(e)] ?? "no-data"
  );
}
function normalizeProbe(e) {
  const t =
    e.state &&
    ["fresh", "stale", "observer_failed", "no_data", "refresh_failed"].includes(
      e.state,
    )
      ? e.state
      : "no_data";
  const r = t === "fresh" || t === "refresh_failed";
  const latencySeverity = r ? classifyLatency(e.latencyMs) : "no-data";
  const packetLossSeverity = r
    ? classifyPacketLoss(e.packetLossPct)
    : "no-data";
  let i = getWorstLevel([latencySeverity, packetLossSeverity]);
  const ispCode = e.isp && NetworkTargetIsp.isCode(e.isp) ? e.isp : null;
  if (t === "observer_failed" || t === "refresh_failed") {
    i = i === "critical" ? "critical" : "warning";
  }
  return {
    value: {
      targetId:
        e.targetId ||
        `public-name:${encodeURIComponent(String(e.targetName || "监控目标"))}`,
      name: String(e.targetName || "监控目标"),
      isp: ispCode ? NetworkTargetIsp.label(ispCode) : null,
      ispCode,
      selected: e.selected === true,
      state: phaseOf(t),
      latencyMs: normalizeMeasurement(e.latencyMs),
      lossPct: normalizeMeasurement(e.packetLossPct),
      sampledAt: finiteOrNull(e.sampledAt),
      ageSec: finiteOrNull(e.ageSec),
      statusAgeSec: finiteOrNull(e.statusAgeSec),
      severity: severityFromQuality(i),
    },
    state: t,
    latencySeverity,
    packetLossSeverity,
    targetSeverity: i === "good" ? "no-data" : i,
  };
}
const ISPS = ["telecom", "unicom", "mobile"];
const HIDDEN_LABEL_RE =
  /^(?:\*\.\*\.\*\.\*|\*:\*:\*:\*|<REDACTED>|<链接已隐藏>|监控目标|已删除目标)$/i;
function targetLabel(e, t) {
  const r = typeof t?.label === "string" ? t.label.trim() : "";
  if (r) {
    return r;
  }
  if (
    (t?.source === "override" || t?.source === "global") &&
    Array.isArray(t.targetNames)
  ) {
    const n = t.targetNames
      .map((s) => String(s || "").trim())
      .filter((s) => s && !HIDDEN_LABEL_RE.test(s));
    if (n.length === 1) {
      return n[0];
    }
  }
  return NetworkTargetIsp.label(e);
}
function trendOf(e, t) {
  const r = hourTrend(
    {
      trend24h: e,
    },
    t,
  );
  return r.latency.map((n, s) => {
    const i = r.loss[s] ?? null;
    const a = hourWindow(t, s);
    return {
      startAt: a.start,
      endAt: a.end,
      latencyMs: n,
      lossPct: i,
      state: n !== null ? "measured" : i === 100 ? "unresponsive" : "no-data",
      severity: severityFromQuality(
        getWorstLevel([classifyLatency(n), classifyPacketLoss(i)]),
      ),
    };
  });
}
function ispSummaries(e, targets, r) {
  return ISPS.map((n) => {
    const s = e.isps?.[n];
    const i = normalizeMeasurement(s?.latencyMs);
    const a = normalizeMeasurement(s?.packetLossPct);
    const u = networkReadState({
      readStatus: e.readStatus,
      freshness: {
        state: s?.state ?? "no_data",
        refreshFailed: e.freshness?.refreshFailed,
      },
    });
    return {
      code: n,
      isp: targetLabel(n, s),
      state: phaseOf(u),
      latencyMs: i,
      lossPct: a,
      ...(s?.unresponsive === true
        ? {
            unresponsive: true,
          }
        : {}),
      sampledAt: finiteOrNull(s?.sampledAt),
      latencySeverity: severityFromQuality(classifyLatency(i)),
      lossSeverity: severityFromQuality(classifyPacketLoss(a)),
      targetCount: s?.eligibleTargetCount ?? 0,
      freshTargetCount: s?.freshTargetCount ?? 0,
      targetIds: Array.isArray(s?.targetIds)
        ? s.targetIds
        : targets.filter((l) => l.ispCode === n).map((l) => l.targetId),
      ...(s?.source
        ? {
            source: s.source,
          }
        : {}),
      ...(Array.isArray(s?.targetNames)
        ? {
            targetNames: s.targetNames,
          }
        : {}),
      ...(s?.route && s.route.label
        ? {
            route: {
              label: s.route.label,
              short: s.route.short || s.route.label,
              tier: s.route.tier || "standard",
              source: s.route.source || "auto",
              ...(s.route.tag
                ? {
                    tag: s.route.tag,
                  }
                : {}),
              ...(typeof s.route.sampledAt === "number"
                ? {
                    sampledAt: s.route.sampledAt,
                  }
                : {}),
              ...(typeof s.route.candidateCount === "number"
                ? {
                    candidateCount: s.route.candidateCount,
                  }
                : {}),
              ...(Array.isArray(s.route.candidates)
                ? {
                    candidates: s.route.candidates,
                  }
                : {}),
            },
          }
        : {}),
      trend24h: trendOf(s?.trend24h, r),
    };
  });
}
function networkReading(e, t, r = false) {
  const n = networkReadState(e);
  const { freshness, scope } = e;
  const a = classifyLatency(e.current?.latencyMs);
  const u = classifyPacketLoss(e.current?.packetLossPct);
  const l = trendOf(e.trend24h, t);
  const map = new Map();
  const current = readState(e.readStatus?.current || "ok");
  const targets = (e.targetStatuses ?? []).map((c) => {
    const value = normalizeProbe(c).value;
    if (!c.targetId) {
      const p = value.targetId;
      const d = map.get(p) ?? 0;
      map.set(p, d + 1);
      value.targetId += `:${d}`;
    }
    return value;
  });
  const scope_1 = {
    mode:
      scope?.mode === "preferred" || scope?.mode === "target"
        ? "target"
        : "aggregate",
    ...(scope?.sourceMode === "target_probers"
      ? {
          sourceMode: "target_probers",
        }
      : {}),
    requestedTargetId: scope?.requestedTargetId ?? null,
    targetId: scope?.targetId ?? null,
    targetName: scope?.targetName ?? null,
  };
  return {
    ...current,
    state: phaseOf(n),
    latencyMs: normalizeMeasurement(e.current?.latencyMs),
    lossPct: normalizeMeasurement(e.current?.packetLossPct),
    ...(e.current?.unresponsive === true
      ? {
          unresponsive: true,
        }
      : {}),
    sampledAt: finiteOrNull(e.current?.sampledAt),
    latencySeverity: severityFromQuality(a),
    lossSeverity: severityFromQuality(u),
    scope: scope_1,
    freshness: {
      ageSec: finiteOrNull(freshness?.ageSec),
      staleAfterSec: finiteOrNull(freshness?.staleAfterSec),
      refreshFailed: freshness?.refreshFailed === true,
      usingLastSuccess: freshness?.usingLastSuccess === true,
      freshTargetCount: freshness?.freshTargetCount ?? 0,
      eligibleTargetCount: freshness?.eligibleTargetCount ?? 0,
    },
    readStatus: {
      current,
      probe: readState(e.readStatus?.probe || "ok"),
      history24h: readState(e.readStatus?.history24h || "ok"),
    },
    targets,
    isps: r ? ispSummaries(e, targets, t) : [],
    avg24h: e.summary24h
      ? {
          latencyMs: normalizeMeasurement(e.summary24h.avgLatencyMs),
          lossPct: normalizeMeasurement(e.summary24h.avgPacketLossPct),
        }
      : null,
    trend24h: l,
  };
}
function networkReadingFor(e, t, r, n = false) {
  const s = networkReading(emptyNetworkView(), r, n);
  if (e === "ok" && !t) {
    return s;
  }
  const i = {
    ...readState(t ? "error" : "no_data", e),
    error: t,
  };
  return {
    ...s,
    ...i,
    state: "no-data",
    isps: s.isps.map((a) => ({
      ...a,
      state: "no-data",
    })),
    readStatus: {
      current: i,
      probe: i,
      history24h: i,
    },
  };
}
function pinnedFirst(e, t) {
  if (t.size) {
    return e.filter((r) => t.has(r)).concat(e.filter((r) => !t.has(r)));
  }
  return e;
}
function createClock(e = 0) {
  let t = null;
  let r = -Infinity;
  return {
    order(n, s, i, a, u, l, o, m, f = new Set()) {
      const g = n.slice().sort().join("|");
      const c =
        (i.type === "latency" || i.type === "packet-loss") &&
        Object.values(o.bySid).some(
          (d) =>
            d.current?.latencyMs != null || d.current?.packetLossPct != null,
        );
      const h = JSON.stringify([
        i,
        l,
        g,
        u,
        c,
        f.size ? n.filter((d) => f.has(d)) : null,
      ]);
      let order;
      if ((a && m * 1000 - r >= e) || !t || t.key !== h) {
        order = sortNodes(n, s, i, u, o.bySid, m);
        t = {
          key: h,
          order,
        };
        r = m * 1000;
      } else {
        order = t.order.filter((d) => s[d]);
      }
      if (u && !a) {
        const d = order.filter((S) => isNodeOnline(s[S]));
        const y = order.filter((S) => !isNodeOnline(s[S]));
        order = d.concat(y);
      }
      return pinnedFirst(order, f);
    },
  };
}
function expiryBucket(e, nowSec) {
  const r = {
    all: "",
    expired: "expired",
    within3d: "3",
    within7d: "7",
    within30d: "30",
  };
  const n = {
    all: "ALL",
    online: "ONLINE",
    offline: "OFFLINE",
  };
  const s = {
    groupIds: e.groups ?? [],
    status: n[e.status ?? "all"],
    expiry: r[e.expiry ?? "all"],
    region: "",
    tags: e.tags ?? [],
  };
  const i = e.regions?.map(normalizeRegion) ?? [];
  const a = e.search?.trim().toLowerCase();
  return (u, l) =>
    matchesFilters(u, s, nowSec) &&
    (!e.health?.length || (l !== undefined && e.health.includes(l))) &&
    (!i.length || i.includes(normalizeRegion(nodeRegion(u)))) &&
    (!a ||
      String(u.name || "")
        .toLowerCase()
        .includes(a));
}
function filterNodes(e, t, r, n) {
  const s = Object.entries(e);
  const map = new Map();
  const a = (v, A, H) => {
    let R = map.get(A);
    if (!R) {
      R = expiryBucket(A, n.nowSec);
      map.set(A, R);
    }
    return R(v, t[H].health.level);
  };
  const u = s.filter(([v, A]) => a(A, r, v)).map(([v]) => v);
  const l = sortNodes_(u, e, r, n);
  const o = (v, A) => s.filter(([H, R]) => v(R) && a(R, A, H)).length;
  const m = {
    ...r,
    status: "all",
  };
  const f = s.filter(([v, A]) => a(A, m, v));
  const g = {
    ok: 0,
    warn: 0,
    critical: 0,
    offline: 0,
  };
  const c = {
    ...r,
    health: [],
  };
  for (const [v, A] of s) {
    if (a(A, c, v)) {
      g[t[v].health.level]++;
    }
  }
  const h = new Set(n.pinned);
  const length = f.filter(([, v]) => isNodeOnline(v)).length;
  const d = {
    all: 0,
    expired: 0,
    within3d: 0,
    within7d: 0,
    within30d: 0,
  };
  const y = {
    ...r,
    expiry: "all",
  };
  for (const [v, A] of s) {
    if (!a(A, y, v)) {
      continue;
    }
    const H = daysUntilExpiry(A.expire_time, A.days_until_expiry, n.nowSec);
    d.all++;
    if (H < 0) {
      d.expired++;
    } else {
      if (H >= 0) {
        if (H <= 3) {
          d.within3d++;
        }
        if (H <= 7) {
          d.within7d++;
        }
        if (H <= 30) {
          d.within30d++;
        }
      }
    }
  }
  const groups = orderGroups(n.groups).map((v, order) => ({
    id: v.id,
    name: v.name,
    isDefault: !!v.is_default || v.id === "default",
    order,
    catalogCount: o((H) => nodeGroupIds(H).includes(v.id), {}),
    matchedCount: o((H) => nodeGroupIds(H).includes(v.id), {
      ...r,
      groups: [],
    }),
  }));
  const tags = tagCounts(e, r.tags ?? []).map((v) => ({
    id: v.name,
    name: v.name,
    catalogCount: v.count,
    matchedCount: o((A) => nodeTags(A).includes(v.name), {
      ...r,
      tags: [],
    }),
  }));
  const E = [
    ...new Set(
      s
        .map(([, v]) => normalizeRegion(nodeRegion(v)))
        .filter((v) => v && v !== "UNKNOWN"),
    ),
  ]
    .map((v) => ({
      id: v,
      name: regionName(v),
      catalogCount: o((A) => normalizeRegion(nodeRegion(A)) === v, {}),
      matchedCount: o((A) => normalizeRegion(nodeRegion(A)) === v, {
        ...r,
        regions: [],
      }),
    }))
    .sort(
      (v, A) => A.catalogCount - v.catalogCount || v.id.localeCompare(A.id),
    );
  return {
    list: l.map((v) => t[v]).filter((v) => !!v),
    counts: {
      status: {
        all: f.length,
        online: length,
        offline: f.length - length,
      },
      health: g,
      expiry: d,
      pinned: u.filter((v) => h.has(v)).length,
    },
    groups,
    regions: E,
    tags,
  };
}
function hideTags(e, bySid, tagsVisible) {
  if (tagsVisible) {
    return e;
  }
  return Object.fromEntries(
    Object.entries(e).map(([n, s]) => [
      n,
      {
        ...s,
        data: {
          ...s.data,
          tags:
            bySid[n]?.tags.map((i) => ({
              name: i.name,
            })) ?? [],
        },
      },
    ]),
  );
}
function sortNodes_(e, t, r, n) {
  const s = sortSpec(r.sort ?? n.sort);
  const i = new Set(r.pinnedFirst ? n.pinned : []);
  if (n.sorter) {
    return n.sorter.order(
      e,
      t,
      s,
      !!r.realtimeSort,
      n.offlineLast,
      JSON.stringify(r),
      {
        bySid: n.network,
      },
      n.nowSec,
      i,
    );
  }
  return pinnedFirst(sortNodes(e, t, s, n.offlineLast, n.network, n.nowSec), i);
}
function createSorter() {
  let e = null;
  let t = null;
  let r = null;
  let n = [];
  let s;
  const map = new Map();
  return (a, u, l, o) => {
    const m = Object.keys(a);
    let f =
      !e ||
      t !== l ||
      r !== o.groups ||
      s !== o.pinned ||
      map.size !== m.length;
    let g = false;
    for (const c of m) {
      const h = u[c];
      const p = map.get(c);
      const d = l.expiry && l.expiry !== "all" ? h.expiry.daysLeft : null;
      if (
        !p ||
        p.name !== h.name ||
        p.online !== h.online ||
        p.groups !== h.groups ||
        p.tags !== h.tags ||
        p.region !== h.region.code ||
        p.expiry !== d
      ) {
        f = true;
        map.set(c, {
          name: h.name,
          online: h.online,
          health: h.health.level,
          groups: h.groups,
          tags: h.tags,
          region: h.region.code,
          expiry: d,
        });
      } else if (p.health !== h.health.level) {
        p.health = h.health.level;
        g = true;
        if (l.health?.length) {
          f = true;
        }
      }
    }
    if (f) {
      for (const h of map.keys()) {
        if (!u[h]) {
          map.delete(h);
        }
      }
      t = l;
      r = o.groups;
      s = o.pinned;
      e = filterNodes(a, u, l, o);
      const c = new Set(e.list.map((h) => h.sid));
      n = m.filter((h) => c.has(h));
    } else {
      e = {
        ...e,
        list: sortNodes_(n, a, l, o)
          .map((c) => u[c])
          .filter(Boolean),
      };
      if (g) {
        const c = {
          ok: 0,
          warn: 0,
          critical: 0,
          offline: 0,
        };
        for (const h of n) {
          c[u[h].health.level]++;
        }
        e.counts = {
          ...e.counts,
          health: c,
        };
      }
    }
    return e;
  };
}
function countNodes(e, nowSec) {
  const r = {
    nodes: 0,
    online: 0,
    offline: 0,
    download: 0,
    upload: 0,
    downloadTotal: 0,
    uploadTotal: 0,
    expired: 0,
    expiring3: 0,
    expiring7: 0,
    expiring30: 0,
  };
  for (const n of Object.values(e)) {
    r.nodes++;
    if (isNodeOnline(n)) {
      r.online++;
      const s = nodeStat(n)?.net;
      if (s) {
        r.download += Math.max(0, Number(s.delta?.in) || 0);
        r.upload += Math.max(0, Number(s.delta?.out) || 0);
        r.downloadTotal += Math.max(0, Number(s.total?.in) || 0);
        r.uploadTotal += Math.max(0, Number(s.total?.out) || 0);
      }
    } else {
      r.offline++;
    }
    if (n.name && n.expire_time) {
      const s = daysUntilExpiry(n.expire_time, n.days_until_expiry, nowSec);
      if (s < 0) {
        r.expired++;
      } else if (s <= 30) {
        r.expiring30++;
        if (s <= 7) {
          r.expiring7++;
        }
        if (s <= 3) {
          r.expiring3++;
        }
      }
    }
  }
  return r;
}
function trafficTotals(e) {
  const t = {
    used: 0,
    limit: 0,
    hot: 0,
    count: 0,
  };
  for (const r of Object.values(e)) {
    const n = r?.traffic_stats;
    const s = Number(n?.limit);
    if (!(
      !n ||
      !(s > 0) ||
      n.unlimited ||
      n.used == null ||
      !Number.isFinite(Number(n.used))
    )) {
      t.count++;
      t.limit += s;
      t.used += Math.max(0, Number(n.used) || 0);
      if ((Number(n.ratio) || 0) >= 80) {
        t.hot++;
      }
    }
  }
  return t;
}
function loadTotals(e) {
  let t = 0;
  let r = 0;
  let n = 0;
  let s = 0;
  let cpuHot = 0;
  let memHot = 0;
  for (const u of Object.values(e)) {
    if (!isNodeOnline(u)) {
      continue;
    }
    const l = nodeStat(u);
    const o = cpuPercent(l);
    const m = usagePercent(l?.mem?.virtual);
    if (o !== null) {
      t += o;
      r++;
      if (o >= 80) {
        cpuHot++;
      }
    }
    if (m !== null) {
      n += m;
      s++;
      if (m >= 80) {
        memHot++;
      }
    }
  }
  return {
    cpu: r ? t / r : null,
    mem: s ? n / s : null,
    cpuHot,
    memHot,
  };
}
function hotSummary(e) {
  return {
    count: Math.max(e.cpuHot, e.memHot),
    sort: e.cpuHot >= e.memHot ? "cpu" : "memory",
  };
}
function groupIndex(e) {
  const map = new Map();
  for (const [r, n] of Object.entries(e)) {
    if (!n || !n.name) {
      continue;
    }
    const s = normalizeRegion(nodeRegion(n));
    if (!s || s === "UNKNOWN") {
      continue;
    }
    let i = map.get(s);
    if (!i) {
      i = {
        code: s,
        name: regionName(s),
        total: 0,
        online: 0,
        down: 0,
        up: 0,
        sids: [],
      };
      map.set(s, i);
    }
    i.total++;
    i.sids.push(r);
    if (isNodeOnline(n)) {
      i.online++;
      const a = nodeStat(n)?.net?.delta;
      i.down += Math.max(0, Number(a?.in) || 0);
      i.up += Math.max(0, Number(a?.out) || 0);
    }
  }
  return Array.from(map.values()).sort(
    (r, n) => n.total - r.total || r.code.localeCompare(n.code),
  );
}
function onlineState(e) {
  if (e.online === e.total) {
    return "ok";
  }
  if (e.online === 0) {
    return "down";
  }
  return "partial";
}
function isCountryCode(e) {
  return /^[A-Z]{2}$/.test(e) && e !== "LO" && e !== "OT";
}
function regionStats(e, network, code) {
  const n = e.find((l) => l.code === code);
  let s = 0;
  let i = 0;
  let a = 0;
  let u = 0;
  for (const l of n?.sids ?? []) {
    const o = network[l]?.current;
    if (o?.latencyMs != null && Number.isFinite(o.latencyMs)) {
      s += o.latencyMs;
      i++;
    }
    if (o?.packetLossPct != null && Number.isFinite(o.packetLossPct)) {
      a += o.packetLossPct;
      u++;
    }
  }
  return {
    latencyMs: i ? s / i : null,
    lossPct: u ? a / u : null,
  };
}
function withSeverity(e) {
  return {
    ...e,
    latencySeverity: severityFromQuality(classifyLatency(e.latencyMs)),
    lossSeverity: severityFromQuality(classifyPacketLoss(e.lossPct)),
  };
}
function regionNetwork(e, network, r = Object.entries(e)) {
  let n = 0;
  let s = 0;
  let i = 0;
  let a = 0;
  for (const [u, l] of r) {
    const o = network[u];
    if (
      !isNodeOnline(l) ||
      (o?.readStatus?.current && o.readStatus.current !== "ok")
    ) {
      continue;
    }
    const m = normalizeMeasurement(o?.current?.latencyMs);
    const f = normalizeMeasurement(o?.current?.packetLossPct);
    if (m !== null) {
      n += m;
      s++;
    }
    if (f !== null) {
      i += f;
      a++;
    }
  }
  return withSeverity({
    latencyMs: s ? n / s : null,
    lossPct: a ? i / a : null,
  });
}
function networkTotals(e, t, r = Object.entries(e)) {
  let n = 0;
  let s = 0;
  let i = 0;
  let a = 0;
  let u = false;
  let top = null;
  for (const [m, f] of r) {
    const g = t[m];
    const c = g?.traffic;
    if (
      !c ||
      (u || (u = c.readState === "error"),
      c.readState !== "ok" || c.availability !== "ok")
    ) {
      continue;
    }
    const h = normalizeMeasurement(
      f.traffic_stats?.used ?? f.traffic_stats?.monthlyUsed,
    );
    const used = normalizeMeasurement(
      f.traffic_stats?.today_used ?? f.traffic_stats?.today?.used,
    );
    if (h !== null) {
      i += h;
      a++;
    }
    if (used !== null) {
      n += used;
      s++;
      if (!top || used > top.used) {
        top = {
          sid: m,
          name: g.name,
          used,
        };
      }
    }
  }
  const o = (m, nodeCount) => ({
    readState: nodeCount || !r.length ? "ok" : u ? "error" : "no-data",
    used: nodeCount || !r.length ? m : null,
    nodeCount,
  });
  return {
    todayTraffic: {
      ...o(n, s),
      top,
    },
    periodUsedAll: o(i, a),
  };
}
function summarize(e, t, r) {
  const n = countNodes(e, r.nowSec);
  const s = trafficTotals(e);
  const i = loadTotals(e);
  const a = hotSummary(i);
  const u = Object.entries(e);
  const healthCounts = {
    ok: 0,
    warn: 0,
    critical: 0,
    offline: 0,
  };
  for (const [d, y] of u) {
    healthCounts[
      t[d]?.health.level ?? (isNodeOnline(y) ? "warn" : "offline")
    ]++;
  }
  const o = (d, y) =>
    u.some(
      ([, S]) =>
        isNodeOnline(S) && nonNegative(nodeStat(S)?.net?.[d]?.[y]) !== null,
    );
  const m = (d, y, S) => {
    if (u.length === 0 || o(y, S)) {
      return d;
    }
    return null;
  };
  const f = groupIndex(e).map((d) => ({
    ...regionView(d.code, r.assets),
    sids: d.sids,
    total: d.total,
    online: d.online,
    health: onlineState(d),
    speed: {
      in: d.down,
      out: d.up,
    },
    network: withSeverity(regionStats([d], r.network, d.code)),
  }));
  const length = u.filter(
    ([, d]) =>
      d.traffic_stats &&
      ["error", "no_data"].includes(d.traffic_stats.readState ?? ""),
  ).length;
  const c = u.length === 0 || s.count > 0 || length === 0;
  const expiringSoon = u
    .filter(([, d]) => !!d.name && !!d.expire_time)
    .map(([sid, y]) => ({
      sid,
      name: y.name,
      daysLeft: daysUntilExpiry(y.expire_time, y.days_until_expiry, r.nowSec),
    }))
    .filter((d) => d.daysLeft >= 0 && d.daysLeft <= 7)
    .sort((d, y) => d.daysLeft - y.daysLeft);
  const baselineBytesPerSecond =
    r.baselineBps === null ? null : r.baselineBps / 8;
  return {
    total: n.nodes,
    online: n.online,
    offline: n.offline,
    healthCounts,
    network: regionNetwork(e, r.network, u),
    ...networkTotals(e, t, u),
    speed: {
      in: m(n.download, "delta", "in"),
      out: m(n.upload, "delta", "out"),
    },
    traffic: {
      in: m(n.downloadTotal, "total", "in"),
      out: m(n.uploadTotal, "total", "out"),
    },
    speedScale: {
      baselineBytesPerSecond,
      ratio:
        baselineBytesPerSecond && baselineBytesPerSecond > 0
          ? Math.min(1, Math.max(n.download, n.upload) / baselineBytesPerSecond)
          : null,
    },
    expiryCounts: {
      expired: n.expired,
      within3d: n.expiring3,
      within7d: n.expiring7,
      within30d: n.expiring30,
    },
    expiringSoon,
    periodTraffic: {
      readState: c
        ? "ok"
        : u.some(([, d]) => d.traffic_stats?.readState === "error")
          ? "error"
          : "no-data",
      used: c ? s.used : null,
      limit: c ? s.limit : null,
      nodeCount: s.count,
      unreadableCount: length,
      highUsageCount: s.hot,
      suggestedSort: "remainingTraffic",
    },
    resources: {
      cpuAvg: i.cpu,
      memoryAvg: i.mem,
      cpuHighCount: i.cpuHot,
      memoryHighCount: i.memHot,
      highLoadDisplayCount: a.count,
      suggestedSort: a.sort,
    },
    regions: f,
    groups: r.groups.map((d) => {
      const y = u.filter(([S]) => t[S]?.groups.some((P) => P.id === d.id));
      return {
        id: d.id,
        name: d.name,
        total: y.length,
        online: y.filter(([, S]) => isNodeOnline(S)).length,
      };
    }),
  };
}
function summarizeFor(e, bySid, r, n, s) {
  const i = summarize(e, bySid, {
    ...r,
    baselineBps: null,
  });
  const a = n.update((i.speed.in ?? 0) * 8, (i.speed.out ?? 0) * 8, s);
  i.speedScale = {
    baselineBytesPerSecond: a / 8,
    ratio: Math.min(1, (Math.max(i.speed.in ?? 0, i.speed.out ?? 0) * 8) / a),
  };
  return i;
}
const GBPS = 1000 * 1000 * 1000;
const SPEED_STEPS = [
  1 * GBPS,
  2.5 * GBPS,
  10 * GBPS,
  25 * GBPS,
  40 * GBPS,
  100 * GBPS,
];
const SPEED_TIERS = [
  [100 * GBPS, "100G"],
  [40 * GBPS, "40G"],
  [25 * GBPS, "25G"],
  [10 * GBPS, "10G"],
  [2.5 * GBPS, "2.5G"],
  [1 * GBPS, "1G"],
];
const COUNTER_TICK_MS = 2000;
const COUNTER_SYNC_MS = 60000;
const SMOOTHING = 0.3;
function speedStep(e) {
  return SPEED_STEPS.find((t) => e <= t) ?? SPEED_STEPS[SPEED_STEPS.length - 1];
}
function speedTierLabel(e) {
  return SPEED_TIERS.find(([t]) => e >= t)?.[1] ?? "1G";
}
function tierHint(e) {
  const t = SPEED_STEPS.find((n) => n > e);
  if (!t) {
    return `当前档位: ${speedTierLabel(e)}`;
  }
  const r = t / GBPS;
  return `→ ${speedTierLabel(t)} | 阈值 ${r >= 1 ? `${r} Gbps` : `${t / 1000000} Mbps`}`;
}
function baselineOf(e) {
  if (typeof e === "number" && Number.isFinite(e)) {
    return Math.max(e, GBPS);
  }
  return GBPS;
}
function speedScale(e) {
  const t = {
    baseline: baselineOf(e),
    upSince: 0,
    downSince: 0,
  };
  return {
    update(r, n, s) {
      const i = Math.max(r, n);
      if (i >= t.baseline) {
        t.downSince = 0;
        if (!t.upSince) {
          t.upSince = s;
        }
        if (s - t.upSince >= COUNTER_TICK_MS) {
          const a = speedStep(i);
          if (a > t.baseline) {
            t.baseline = a;
          }
          t.upSince = 0;
        }
      } else {
        if (i <= t.baseline * SMOOTHING && t.baseline > GBPS) {
          t.upSince = 0;
          if (!t.downSince) {
            t.downSince = s;
          }
          if (s - t.downSince >= COUNTER_SYNC_MS) {
            t.baseline = Math.max(GBPS, speedStep(Math.max(i * 1.5, GBPS)));
            t.downSince = 0;
          }
        } else {
          t.upSince = 0;
          t.downSince = 0;
        }
      }
      return t.baseline;
    },
  };
}
const STATUS_ORDER = ["ok", "warn", "critical", "offline"];
function normalizeStatuses(e) {
  if (Array.isArray(e)) {
    return STATUS_ORDER.filter((t) => e.includes(t));
  }
  return [];
}
function normalizeIds(e) {
  if (
    !Array.isArray(e) ||
    e.some((r) => typeof r !== "string" || !r.trim() || r.length > 256)
  ) {
    return null;
  }
  const t = [...new Set(e)].sort();
  if (t.length <= 1000 && JSON.stringify(t).length <= 65536) {
    return t;
  }
  return null;
}
function toggleId(e, t) {
  if (normalizeIds([t])) {
    return (
      normalizeIds(e.includes(t) ? e.filter((r) => r !== t) : [...e, t]) ?? e
    );
  }
  return e;
}
function normalizeFilter(e, t, r) {
  const n = (s) => [...new Set(s ?? [])].filter(Boolean).sort();
  return {
    search: e.search?.trim().toLowerCase() ?? "",
    groups: n(e.groups),
    regions: n(e.regions?.map(normalizeRegion)),
    status: e.status ?? "all",
    health: normalizeStatuses(e.health),
    pinnedFirst: e.pinnedFirst === true,
    tags: n(e.tags),
    expiry: e.expiry ?? "all",
    sort: e.sort ?? t,
    realtimeSort: e.realtimeSort ?? r,
  };
}
const EXPIRY_CODES = {
  "": "all",
  expired: "expired",
  3: "within3d",
  7: "within7d",
  30: "within30d",
};
function createFilterStore(e, t, r, n) {
  const s = e;
  let i = {};
  const a = (u) => {
    switch (u) {
      case "ONLINE":
        return "online";
      case "OFFLINE":
        return "offline";
      default:
        return "all";
    }
  };
  if (s && n - (s.timestamp ?? 0) <= 1800000 && (!s.view || s.view === t)) {
    i = {
      groups: Array.isArray(s.groupIds)
        ? s.groupIds.map(String)
        : s.group && s.group !== "all"
          ? [s.group]
          : [],
      status: a(s.status),
      health: normalizeStatuses(s.health),
      pinnedFirst: s.pinnedFirst === true,
      expiry: EXPIRY_CODES[s.expiry ?? ""] ?? "all",
      regions: s.region ? [normalizeRegion(s.region)] : [],
      tags: Array.isArray(s.tags) ? s.tags.map(String) : [],
    };
  }
  if (r.has("status")) {
    i.status = a(r.get("status"));
  }
  if (r.has("health")) {
    i.health = normalizeStatuses(r.get("health").split(","));
  }
  if (r.has("pinnedFirst")) {
    i.pinnedFirst = r.get("pinnedFirst") === "1";
  }
  if (r.has("expiry")) {
    i.expiry = EXPIRY_CODES[r.get("expiry")] ?? "all";
  }
  if (r.has("region")) {
    i.regions = r.get("region") ? [normalizeRegion(r.get("region"))] : [];
  }
  if (r.has("group")) {
    i.groups =
      r.get("group") === "all" || !r.get("group") ? [] : [r.get("group")];
  }
  return i;
}
function filterSnapshot(e, view, timestamp) {
  const expiry =
    Object.keys(EXPIRY_CODES).find((s) => EXPIRY_CODES[s] === e.expiry) ?? "";
  return {
    view,
    group: e.groups?.length === 1 ? e.groups[0] : "all",
    groupIds: e.groups ?? [],
    status:
      e.status === "online"
        ? "ONLINE"
        : e.status === "offline"
          ? "OFFLINE"
          : "ALL",
    health: normalizeStatuses(e.health),
    pinnedFirst: e.pinnedFirst === true,
    expiry,
    region: e.regions?.[0] ?? "",
    tags: e.tags ?? [],
    timestamp,
  };
}
function filterChanged(e, t) {
  const r = filterSnapshot(e, "card", 0);
  for (const n of ["group", "status", "expiry", "region"]) {
    const s = r[n];
    if (s && s !== "all" && s !== "ALL") {
      t.searchParams.set(n, String(s));
    } else {
      t.searchParams.delete(n);
    }
  }
  if (r.health.length) {
    t.searchParams.set("health", r.health.join(","));
  } else {
    t.searchParams.delete("health");
  }
  if (r.pinnedFirst) {
    t.searchParams.set("pinnedFirst", "1");
  } else {
    t.searchParams.delete("pinnedFirst");
  }
  return t;
}
const CYCLE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
  two_yearly: 24,
  three_yearly: 36,
};
function cycleMonths(e, t) {
  const r = String(e.cycle || "monthly");
  if (r === "one_time") {
    const s = Number(e.startTime) || 0; // 一次性付款按开始日到到期日算，没填开始日的算不出来
    return s > 0 && t > s ? t - s : 0;
  }
  if (r === "custom") {
    const s = Number(e.periodDays) || 0;
    return Math.max(1, (s > 0 ? s : 30) * 86400);
  }
  const n = CYCLE_MONTHS[r] ?? 0;
  if (n > 0 && t > 0) {
    const s = Math.floor(BusinessTime.addMonths(t * 1000, -n) / 1000);
    return Math.max(1, t - s);
  }
  return 30 * 86400;
}
// 一个月占一期的几分之几；一次性付款没有月费
function monthShare(e) {
  const r = String(e.cycle || "monthly");
  if (r === "one_time") {
    return 0;
  }
  if (r === "custom") {
    return 365 / 12 / (Number(e.periodDays) > 0 ? Number(e.periodDays) : 30); // 和账单报告一样，一年 365 天
  }
  return 1 / (CYCLE_MONTHS[r] ?? 1);
}
function currencies(e) {
  const set = new Set();
  for (const r of e) {
    const n = r?.data?.billing;
    const s = n?.purchasePremium?.currency;
    if (s && s !== "CNY") {
      set.add(s);
    }
    if (!n || n.manualRateCNY) {
      continue;
    }
    const i = String(n.currency || "")
      .trim()
      .toUpperCase();
    if (/^[A-Z]{3,5}$/.test(i) && i !== "CNY") {
      set.add(i);
    }
  }
  return [...set];
}
function toCny(e, t) {
  const r = String(e.currency || "CNY")
    .trim()
    .toUpperCase();
  if (r === "CNY") {
    return 1;
  }
  if (e.manualRateCNY && e.manualRateCNY > 0) {
    return Number(e.manualRateCNY);
  }
  const n = Number(t.get(r));
  if (Number.isFinite(n) && n > 0) {
    return n;
  }
  return null;
}
function convertTotals(e, t, r) {
  let convertedNodeCount = 0;
  let missingRateNodeCount = 0;
  let invalidNodeCount = 0;
  const stats = {
    remain: 0,
    created: 0,
    billingNodes: 0,
    monthlyCost: 0,
    monthlyNodes: 0,
    expiringSoon: 0,
    expired: 0,
    ratePerSecond: 0,
  };
  for (const m of e) {
    const f = m?.data?.billing;
    const g = Number(m?.expire_time) || 0;
    const share = f && f.price ? Number(f.price) * toCny(f, t) * monthShare(f) : 0;
    if (share > 0) {
      stats.monthlyCost += share; // 每月花多少和哪天到期没关系，没填到期时间的也算
      stats.monthlyNodes++;
    }
    if (f && f.price && g) {
      stats.billingNodes++;
      const c = toCny(f, t);
      if (c !== null) {
        const h = cycleMonths(f, g);
        const p = Number(f.price) * c;
        if (h > 0 && Number.isFinite(p)) {
          convertedNodeCount++;
          const d = p / h;
          const y = d * Math.max(0, g - r);
          stats.remain += y;
          stats.created += Math.max(0, p - y); // 预付了好几期的，已用掉的最少是 0
          if (g > r) {
            stats.ratePerSecond += d;
          }
        } else {
          invalidNodeCount++;
        }
      } else {
        missingRateNodeCount++;
      }
    }
    if (g > 0) {
      const c = calendarDaysLeft(g, r);
      if (c < 0) {
        stats.expired++;
      } else if (c <= 3) {
        stats.expiringSoon++;
      }
    }
  }
  const coverage =
    stats.billingNodes === 0
      ? "empty"
      : convertedNodeCount === 0
        ? "unavailable"
        : convertedNodeCount < stats.billingNodes
          ? "partial"
          : "complete";
  const l = coverage === "empty" || convertedNodeCount > 0;
  const o = (m) => {
    if (l && Number.isFinite(m)) {
      return m;
    }
    return null;
  };
  return {
    stats,
    value: {
      ...readState(l ? "ok" : "no_data"),
      remaining: o(stats.remain),
      created: o(stats.created),
      monthlyCost30d: stats.monthlyNodes > 0 ? stats.monthlyCost : o(stats.monthlyCost),
      purchasePremium: summarizePremium(e, t),
      currency: "CNY",
      billingNodeCount: stats.billingNodes,
      convertedNodeCount,
      missingRateNodeCount,
      invalidNodeCount,
      coverage,
      renewal: {
        expired: stats.expired,
        dueSoon: stats.expiringSoon,
        total: stats.expired + stats.expiringSoon,
      },
      ratePerSecond: o(stats.ratePerSecond),
      calculatedAt: l ? r : null,
    },
  };
}
function convertedTotal(e, t, r) {
  return convertTotals(e, t, r).value;
}
function projectCounter(e, t, r) {
  const n = (r - t) / 1000;
  return {
    remain: Math.max(0, e.remain - e.ratePerSecond * n),
    created: e.created + e.ratePerSecond * n,
  };
}
function createStream(e) {
  let t = 0;
  let r = "connecting";
  let n;
  const s = () => {
    n?.stop();
    n = undefined;
    e.onActive?.(false);
  };
  const i = (f) =>
    !!f?.data &&
    typeof f.data === "object" &&
    !Array.isArray(f.data) &&
    Object.values(f.data).every(
      (g) => g !== null && typeof g === "object" && !Array.isArray(g),
    );
  const initial =
    e.gate.get() === "ok"
      ? i(e.initial)
        ? readyResource(e.initial)
        : loadingResource()
      : loadingResource(e.gate.get());
  const u = (f, g = true) => {
    if (!i(f)) {
      o.set({
        ...o.get(),
        phase: "ready",
        freshness: "stale",
        error: {
          code: "INVALID_DATA",
          message: "",
        },
      });
      return;
    }
    if (e.requiredSid && !f.data?.[e.requiredSid]) {
      o.set({
        ...loadingResource("denied"),
        error: {
          code: "NOT_FOUND",
          message: "",
        },
      });
      s();
      return;
    }
    const c = o.get();
    if (!(f.timestamp && c.data?.timestamp && f.timestamp < c.data.timestamp)) {
      o.set({
        ...readyResource(f),
        freshness: g ? "live" : "stale",
      });
    }
  };
  const l = createResource({
    initial,
    gate: e.gate,
    load: e.load,
  });
  const o = createStore(initial, {
    pauseWhenHidden: true,
    hiddenGraceMs: HIDDEN_PAUSE_MS,
    start({ signal }) {
      t++;
      const g = () => {
        if (e.gate.get() !== "ok" || o.get().availability !== "ok") {
          s();
          if (e.gate.get() !== "ok") {
            o.set(loadingResource(e.gate.get()));
          }
          return;
        }
        if (!n) {
          e.onActive?.(true);
          n = createStatsSocket({
            wsPath: e.wsPath,
            fallbackUrl: "",
            cancelFallbackOnStats: true,
            channel: e.channel,
            fetchJSON: async (h, p) => {
              o.set({
                ...o.get(),
                phase: "loading",
                error: null,
              });
              const d = await l.refresh(p.signal ?? undefined);
              if (p.signal?.aborted) {
                throw {
                  code: "ABORTED",
                  message: "",
                };
              }
              if (d.error || d.data === null) {
                o.set(d);
                if (d.availability !== "ok") {
                  s();
                }
                throw (
                  d.error ?? {
                    code: "INVALID_DATA",
                    message: "",
                  }
                );
              }
              return d.data;
            },
            onFrame(h, p) {
              u(h);
              e.onState(p === "http" ? "fallback-http" : "live", true);
            },
            onClose(h) {
              if (h === 1008) {
                refresh(signal);
              }
            },
            onState(h) {
              r = h;
              e.onState(h);
              if (h !== "live" && h !== "fallback-http") {
                o.set({
                  ...o.get(),
                  freshness: "stale",
                });
              }
            },
            onEvent: e.onEvent,
          });
          n.start();
        }
      };
      const c = e.gate.subscribe(g);
      g();
      return () => {
        t++;
        c();
        s();
        e.onActive?.(false);
        l.cancel();
        o.set({
          ...o.get(),
          freshness: "stale",
        });
      };
    },
  });
  async function refresh(f) {
    if (o.get().availability !== "ok") {
      return o.get();
    }
    const g = t;
    o.set({
      ...o.get(),
      phase: "loading",
      error: null,
    });
    const c = await l.refresh(f);
    if (g !== t) {
      return o.get();
    }
    if (c.data && !c.error) {
      u(c.data);
      r = n && r === "live" ? "live" : "fallback-http";
      e.onState(r, true);
    } else {
      const h = toSdkError(c.error);
      const p = availabilityOf(h.code);
      o.set(
        p === "ok"
          ? {
              ...o.get(),
              phase: "ready",
              freshness: "stale",
              error: h,
            }
          : {
              ...loadingResource(p),
              error: h,
            },
      );
      if (p !== "ok") {
        s();
      }
      e.onState("offline");
    }
    return o.get();
  }
  return {
    get() {
      const f = e.gate.get();
      if (f !== "ok" && o.get().availability !== f) {
        s();
        o.set(loadingResource(f));
      }
      return o.get();
    },
    subscribe: o.subscribe,
    refresh,
  };
}
const currentHour = () => Math.floor(Date.now() / 3600000) * 3600;
const PROBE_TTL = 900;
function createNetworkStore(e, t, { isp = false, probeIsp = false } = {}) {
  let isp_1 = isp;
  const ispAvailable = createStore(null);
  let a = false;
  const map = new Map();
  const l = (isps) =>
    Object.entries(isps ?? {})
      .sort(([T], [O]) => T.localeCompare(O))
      .map(
        ([T, O]) =>
          `${T}:${(O?.targetIds ?? []).join(",")}|${(O?.targetNames ?? []).join(",")}`,
      )
      .join(";");
  const o = (b, T) => {
    const O = map.get(b);
    return (
      !O || O.window !== T || (!O.settled && Date.now() / 1000 < T + PROBE_TTL)
    );
  };
  const map_1 = new Map();
  const map_2 = new Map();
  const shut = new Set(); // 面板写明不给看的节点，不再去读
  const g = Object.create(null);
  const values = createStore({});
  const h = createRefCache();
  let p = null;
  let d = null;
  let y;
  let S;
  let P = 0;
  function C() {
    P++;
    const b = p;
    p = null;
    d = null;
    b?.abort();
    clearTimeout(y);
  }
  function E() {
    C();
    if (t.get() !== "ok") {
      for (const b of Object.keys(g)) {
        delete g[b];
      }
      map_2.clear();
      shut.clear();
      values.set(
        Object.fromEntries(
          [...map_1.keys()].map((b) => [b, loadingResource(t.get())]),
        ),
      );
    } else {
      if (!document.hidden && map_1.size) {
        queueMicrotask(() => {
          if (map_1.size && !document.hidden) {
            load();
          }
        });
      }
    }
  }
  function load() {
    if (d) {
      return d;
    }
    if (document.hidden || !map_1.size || t.get() !== "ok") {
      return Promise.resolve();
    }
    const abortController = new AbortController();
    p = abortController;
    const T = P;
    const O = [...map_1.keys()].filter((M) => !shut.has(M)).sort();
    if (O.length) {
      clearTimeout(y);
      d = (async () => {
        for (let M = 0; M < O.length; M += 100) {
          const serverIds = O.slice(M, M + 100).filter((I) => map_1.has(I));
          if (!serverIds.length || abortController.signal.aborted) {
            break;
          }
          const B = new AbortController();
          let Q;
          const ae = () => {
            clearTimeout(Q);
            B.abort();
          };
          abortController.signal.addEventListener("abort", ae, {
            once: true,
          });
          Q = setTimeout(() => B.abort(), 15000);
          let X = null;
          let q = "ok";
          const Y = currentHour();
          const ue = isp_1;
          const _e = ue && serverIds.some((I) => o(I, Y));
          const ye = !ue && probeIsp && !a;
          const We = ue
            ? {
                serverIds,
                isp: true,
                ...(_e
                  ? {
                      ispTrend: true,
                    }
                  : {}),
              }
            : ye
              ? {
                  serverIds,
                  isp: true,
                }
              : {
                  serverIds,
                };
          try {
            X = await e("/api/monitor/batch-network-summary", {
              method: "POST",
              body: JSON.stringify(We),
              signal: B.signal,
            });
          } catch (error) {
            q = availabilityOf(toSdkError(error).code);
          } finally {
            clearTimeout(Q);
            abortController.signal.removeEventListener("abort", ae);
          }
          if (T !== P) {
            return;
          }
          // 一台都没回来是这次没读到，看不出有没有三网数据
          if (X && (ue || ye) && serverIds.some((I) => X[I])) {
            const I = Object.values(X).some(
              (te) => Object.keys(te?.isps ?? {}).length > 0,
            );
            if (I || ispAvailable.get() === null) {
              ispAvailable.set(I || ispAvailable.get() === true);
            }
          }
          const receivedAtMs = Date.now();
          const be = {
            ...values.get(),
          };
          for (const I of serverIds) {
            if (!map_1.has(I)) {
              continue;
            }
            const te = X?.[I];
            if (q !== "ok" || (X && !te)) {
              delete g[I];
              map_2.delete(I);
              be[I] = loadingResource(q !== "ok" ? q : "denied");
              // 只是没带回这一台的，下次照样读：数据库断一下也会这样，读到了就接着显示
              if (q !== "ok") {
                shut.add(I);
              }
              continue;
            }
            const ge =
              !te ||
              te.readStatus?.current === "error" ||
              te.readStatus?.current === "timeout";
            const payload = ge
              ? parseNetworkView(map_2.get(I) ?? null, receivedAtMs)
              : ue
                ? A(I, te, _e, Y)
                : te;
            g[I] = payload;
            if (!ge) {
              map_2.set(I, {
                payload,
                receivedAtMs,
              });
            }
            be[I] = {
              ...readyResource(
                networkReading(payload, receivedAtMs / 1000, ue),
                receivedAtMs / 1000,
              ),
              receivedAt: ge
                ? (map_2.get(I)?.receivedAtMs ?? 0) / 1000 || null
                : receivedAtMs / 1000,
              freshness: ge ? "stale" : "live",
              error: ge
                ? {
                    code: "NETWORK_ERROR",
                    message: "",
                  }
                : null,
            };
          }
          values.set(be);
        }
      })().finally(() => {
        if (!abortController.signal.aborted && ispAvailable.get() !== null) {
          a = true;
        }
        if (
          p === abortController &&
          ((p = null),
          (d = null),
          map_1.size && !document.hidden && t.get() === "ok")
        ) {
          const M = [...map_1.keys()].some(
            (D) => !O.includes(D) && !values.get()[D],
          );
          y = setTimeout(() => void load(), M ? 0 : 60000);
        }
      });
      return d;
    }
    p = null;
    return Promise.resolve();
  }
  function A(b, T, O, window) {
    const targetSig = l(T.isps);
    if (O) {
      const trends = Object.fromEntries(
        Object.entries(T.isps ?? {}).map(([X, q]) => [X, q.trend24h ?? []]),
      );
      const settled = Object.entries(T.isps ?? {}).every(
        ([X, q]) =>
          !(q.state === "fresh" || q.state === "partial") ||
          trends[X].some((Y) => Y.bucketAt === window - 3600),
      );
      map.set(b, {
        window,
        trends,
        settled,
        targetSig,
      });
      return T;
    }
    const B = map.get(b);
    if (!B || B.window !== window || !T.isps) {
      return T;
    }
    if (B.targetSig !== targetSig) {
      map.delete(b);
      return T;
    }
    return {
      ...T,
      isps: Object.fromEntries(
        Object.entries(T.isps).map(([Q, ae]) => [
          Q,
          {
            ...ae,
            trend24h: B.trends[Q] ?? [],
          },
        ]),
      ),
    };
  }
  function setIsp(b) {
    if (b !== isp_1) {
      isp_1 = b;
      if (!b) {
        map.clear();
      }
      C();
      if (map_1.size && !document.hidden && t.get() === "ok") {
        load();
      }
    }
  }
  function retain(b) {
    const T = map_1.size === 0;
    map_1.set(b, (map_1.get(b) ?? 0) + 1);
    if (T) {
      document.addEventListener("visibilitychange", E);
      S = t.subscribe(E);
    }
    if (!d) {
      queueMicrotask(() => {
        if (map_1.has(b)) {
          load();
        }
      });
    }
    return () => {
      const O = (map_1.get(b) ?? 1) - 1;
      if (O) {
        map_1.set(b, O);
      } else {
        map_1.delete(b);
        delete g[b];
        map_2.delete(b);
        shut.delete(b);
        map.delete(b);
        const M = {
          ...values.get(),
        };
        delete M[b];
        values.set(M);
      }
      if (!map_1.size) {
        C();
        S?.();
        S = undefined;
        document.removeEventListener("visibilitychange", E);
      }
    };
  }
  function node(b) {
    return h(b, () => {
      const T = () => values.get()[b] ?? loadingResource(t.get());
      const O = createStore(T(), {
        start({ emit }) {
          const D = values.subscribe(() => emit(T()));
          const B = retain(b);
          return () => {
            D();
            B();
          };
        },
      });
      return {
        get: () => values.get()[b] ?? O.get(),
        subscribe: O.subscribe,
        async refresh() {
          const M = retain(b);
          try {
            if (document.hidden) {
              await new Promise((resolve) => {
                const Q = () => {
                  if (!document.hidden) {
                    document.removeEventListener("visibilitychange", Q);
                    resolve();
                  }
                };
                document.addEventListener("visibilitychange", Q);
              });
            }
            await load();
            const D = T();
            O.set(D);
            return D;
          } finally {
            M();
          }
        },
      };
    });
  }
  function invalidateIspTrends(b) {
    if (b) {
      map.delete(b);
    } else {
      map.clear();
    }
  }
  async function refresh() {
    if (document.hidden) {
      await new Promise((resolve) => {
        const T = () => {
          if (!document.hidden) {
            document.removeEventListener("visibilitychange", T);
            resolve();
          }
        };
        document.addEventListener("visibilitychange", T);
      });
    }
    await load();
  }
  return {
    node,
    raw: () => g,
    values,
    retain,
    load,
    stop: C,
    refresh,
    setIsp,
    invalidateIspTrends,
    ispAvailable,
    get isp() {
      return isp_1;
    },
  };
}
function persistedValue(e, t, r, n = JSON.stringify, s = false, i) {
  let a = null;
  const u = () => {
    if (e) {
      try {
        const f = localStorage.getItem(e);
        return (f === null ? a : r(s ? f : JSON.parse(f))) ?? t();
      } catch {}
    }
    return a ?? t();
  };
  let l = u();
  const o = () => {
    const f = u();
    if (JSON.stringify(f) !== JSON.stringify(l)) {
      l = f;
    }
    return l;
  };
  const m = createStore(o(), {
    equal: (f, g) => JSON.stringify(f) === JSON.stringify(g),
    start({ emit }) {
      const g = (h) => {
        if (h.key === e || h.key === null) {
          a = null;
          emit(o());
        }
      };
      window.addEventListener("storage", g);
      const c = i?.subscribe(() => emit(o()));
      return () => {
        c?.();
        window.removeEventListener("storage", g);
      };
    },
  });
  return {
    get: o,
    subscribe(f) {
      m.set(o());
      return m.subscribe(f);
    },
    set(f) {
      const g = r(f);
      if (g !== null) {
        a = g;
        if (e) {
          try {
            const c = n(g);
            if (localStorage.getItem(e) !== c) {
              localStorage.setItem(e, c);
            }
          } catch {}
        }
        l = g;
        m.set(g);
      }
    },
    reset() {
      a = null;
      if (e) {
        try {
          localStorage.removeItem(e);
        } catch {}
      }
      l = t();
      m.set(l);
    },
  };
}
function createViewPrefs(e) {
  const t = persistedValue(
    prefKey("networkView").key,
    () => prefKey("networkView").builtin,
    (g) => {
      if (g === "cards") {
        return "cards";
      }
      return "table";
    },
    (g) => g,
    true,
  );
  const r = persistedValue(
    prefKey("networkGroupBy").key,
    () => prefKey("networkGroupBy").builtin,
    (g) => {
      if (g === "line") {
        return "line";
      }
      return "isp";
    },
    (g) => g,
    true,
  );
  const n = createStore(prefKey("networkSelection").builtin);
  const s = () => ({
    ...n.get(),
    view: t.get(),
    groupBy: r.get() === "line" ? "target" : "isp",
  });
  const i = createStore(s(), {
    equal: (g, c) => JSON.stringify(g) === JSON.stringify(c),
    start({ emit }) {
      const c = () => emit(s());
      const h = [t.subscribe(c), r.subscribe(c), n.subscribe(c)];
      return () => h.forEach((p) => p());
    },
  });
  const networkQuality = {
    get() {
      const g = s();
      i.set(g);
      return i.get();
    },
    subscribe: i.subscribe,
    set(g) {
      if (g) {
        t.set(g.view);
        r.set(g.groupBy === "target" ? "line" : "isp");
        n.set({
          columns:
            Number.isInteger(g.columns) && g.columns > 0 ? g.columns : null,
          targetIds: Array.isArray(g.targetIds)
            ? [...new Set(g.targetIds.filter((c) => typeof c === "string"))]
            : null,
          soloTargetId:
            typeof g.soloTargetId === "string" ? g.soloTargetId : null,
        });
        i.set(s());
      }
    },
    reset() {
      t.reset();
      r.reset();
      n.set(prefKey("networkSelection").builtin);
      i.set(s());
    },
  };
  const u = prefKey("nodeNetworkGranularity");
  const nodeNetworkGranularity = persistedValue(
    u.key,
    () => {
      for (const g of u.legacyKeys ?? []) {
        try {
          const c = localStorage.getItem(g);
          if (c) {
            return normalizeGranularity(c);
          }
        } catch {}
      }
      return normalizeGranularity(String(u.builtin));
    },
    (g) => normalizeGranularity(typeof g === "string" ? g : null),
    (g) => g,
    true,
  );
  const o = prefKey("nodeNetworkConnectNulls");
  const nodeNetworkConnectNulls = persistedValue(
    o.key,
    () => o.builtin,
    (g) => {
      if (typeof g === "boolean") {
        return g;
      }
      return g === null || g === "" || g === "1";
    },
    (g) => {
      if (g) {
        return "1";
      }
      return "0";
    },
    true,
  );
  const f = createRefCache();
  return {
    networkQuality,
    nodeNetworkGranularity,
    nodeNetworkConnectNulls,
    nodeTab: (g) =>
      f(g, () => {
        const pathname = `/stats/${encodeURIComponent(g)}`;
        const key = Preferences.deviceDefinition("nodeTab", {
          pathname,
        }).key;
        let p = null;
        const d = () =>
          e.store
            .get()
            .nodePage.tabs.filter((C) => C.availability === "ok")
            .map((C) => C.id);
        const y = (C) => {
          const E = C === "status" ? "overview" : C;
          if (d().includes(E)) {
            return E;
          }
          return null;
        };
        const S = () => {
          if (location.pathname === pathname && location.hash) {
            return (
              y(location.hash.slice(1).split("/")[0]) ?? d()[0] ?? "overview"
            );
          }
          let C = p;
          try {
            C = sessionStorage.getItem(key) ?? p;
          } catch {}
          return y(C) ?? d()[0] ?? "overview";
        };
        const P = createStore(S(), {
          start({ emit }) {
            const E = () => emit(S());
            window.addEventListener("hashchange", E);
            window.addEventListener("popstate", E);
            const v = e.store.subscribe(E);
            return () => {
              v();
              window.removeEventListener("hashchange", E);
              window.removeEventListener("popstate", E);
            };
          },
        });
        return {
          get: S,
          subscribe(C) {
            P.set(S());
            return P.subscribe(C);
          },
          set(C) {
            const E = y(C);
            if (E) {
              p = E === "overview" ? "status" : E;
              try {
                sessionStorage.setItem(key, p);
              } catch {}
              if (location.pathname === pathname) {
                history.replaceState(
                  history.state,
                  "",
                  pathname +
                    location.search +
                    (E === "overview" ? "" : `#${E}`),
                );
              }
              P.set(S());
            }
          },
          reset() {
            p = null;
            try {
              sessionStorage.removeItem(key);
            } catch {}
            if (location.pathname === pathname) {
              history.replaceState(
                history.state,
                "",
                pathname + location.search,
              );
            }
            P.set(S());
          },
        };
      }),
  };
}
const builtin = Preferences.deviceDefinition("homeMemory").builtin;
let metricPrefs = {
  primary: builtin.value,
  detail: builtin.detail,
};
const metricListeners = new Set();
const homeState = {
  get: () => metricPrefs,
  set(e) {
    metricPrefs = {
      ...metricPrefs,
      ...e,
    };
    metricListeners.forEach((t) => t());
  },
  subscribe(e) {
    metricListeners.add(e);
    return () => {
      metricListeners.delete(e);
    };
  },
};
function createPreferences(e) {
  const t = (key, u, l, o = JSON.stringify, m = false) =>
    persistedValue(key, u, l, o, m, e.source);
  const r = (a) => (u) => {
    if (typeof u === "string" && a.includes(u)) {
      return u;
    }
    return null;
  };
  const n = (a) => {
    if (typeof a === "boolean") {
      return a;
    }
    return null;
  };
  const s = (a) => {
    const u = a;
    if (u?.by && u.by in SORT_TYPES && (u.dir === "asc" || u.dir === "desc")) {
      return u;
    }
    const l = Preferences.normalize("home.sort", a);
    const by = Object.keys(SORT_TYPES).find((m) => SORT_TYPES[m] === l?.type);
    if (by && l) {
      return {
        by,
        dir: l.direction,
      };
    }
    return null;
  };
  const homeSort = t(
    prefKey("homeSort").key,
    () =>
      s(e.bootstrap()?.preferences?.site["home.sort"]) ??
      s(prefKey("homeSort").builtin),
    s,
    (a) => JSON.stringify(sortSpec(a)),
  );
  return {
    ...createViewPrefs(e),
    pinned: (() => {
      const a = t(prefKey("pinned").key, () => [], normalizeIds);
      return {
        ...a,
        toggle(u) {
          a.set(toggleId(a.get(), u));
        },
      };
    })(),
    homeView: t(
      prefKey("homeView").key,
      () => {
        if (e.bootstrap()) {
          return homeViewFor(e.bootstrap().home);
        }
        return prefKey("homeView").builtin;
      },
      r(["card", "list"]),
      (a) => a,
      true,
    ),
    homeSort,
    homeNetwork: t(
      prefKey("homeNetwork").key,
      () =>
        Preferences.normalize(
          "home.network",
          e.bootstrap()?.preferences?.site["home.network"],
        ) ?? prefKey("homeNetwork").builtin,
      // 「网络质量」只给管理员看时，访客拿不到三网明细，本机选过三网也按综合显示
      (a) =>
        r(
          e.bootstrap()?.app?.deniedPages?.includes("network-quality")
            ? ["aggregate"]
            : ["aggregate", "isp"],
        )(a),
      (a) => a,
      true,
    ),
    homeRealtimeSort: t(
      prefKey("homeRealtimeSort").key,
      () => prefKey("homeRealtimeSort").builtin,
      n,
    ),
    homeMemory: (() => {
      const a = createStore(homeState.get(), {
        start: ({ emit }) => homeState.subscribe(() => emit(homeState.get())),
      });
      return {
        ...select(
          {
            get: homeState.get,
            subscribe: a.subscribe,
          },
          (l) => ({
            value: l.primary,
            detail: l.detail,
          }),
        ),
        set(l) {
          if (
            ["percent", "used"].includes(l.value) &&
            ["memory", "swap"].includes(l.detail)
          ) {
            homeState.set({
              primary: l.value,
              detail: l.detail,
            });
          }
        },
        reset() {
          const builtin = prefKey("homeMemory").builtin;
          homeState.set({
            primary: builtin.value,
            detail: builtin.detail,
          });
        },
      };
    })(),
    homeGroupSelection: t(
      prefKey("homeGroupSelection").key,
      () => prefKey("homeGroupSelection").builtin,
      r(["single", "multiple"]),
    ),
    assetDisplay: t(
      prefKey("assetDisplay").key,
      () => e.store.get().home.assetPreview.valueDisplayMode,
      r(["remaining", "created"]),
    ),
  };
}
function migrateLegacyFilter(nodes, preferences) {
  let r = null;
  try {
    r = JSON.parse(localStorage.getItem("dashboard_filter_state_v2") ?? "null");
  } catch {}
  const n = createStore(
    {
      ...createFilterStore(
        r,
        preferences.homeView.get(),
        new URLSearchParams(location.search),
        Date.now(),
      ),
      sort: preferences.homeSort.get(),
      realtimeSort: preferences.homeRealtimeSort.get(),
    },
    {
      start() {
        const o = preferences.homeSort.subscribe((f) => {
          if (JSON.stringify(f) !== JSON.stringify(n.get().sort)) {
            n.set({
              ...n.get(),
              sort: f,
            });
          }
        });
        const m = preferences.homeRealtimeSort.subscribe((f) => {
          if (f !== n.get().realtimeSort) {
            n.set({
              ...n.get(),
              realtimeSort: f,
            });
          }
        });
        return () => {
          o();
          m();
        };
      },
    },
  );
  const s = () => {
    const o = preferences.homeSort.get();
    const m = preferences.homeRealtimeSort.get();
    if (
      JSON.stringify(o) !== JSON.stringify(n.get().sort) ||
      m !== n.get().realtimeSort
    ) {
      n.set({
        ...n.get(),
        sort: o,
        realtimeSort: m,
      });
    }
    return n.get();
  };
  let i = nodes.query(n.get());
  const a = createStore(i.get(), {
    start({ emit }) {
      let m;
      const f = () => {
        const c = nodes.query(n.get());
        if (c === i && m) {
          return;
        }
        const h = m;
        i = c;
        m = i.subscribe(emit);
        h?.();
      };
      const g = n.subscribe(f);
      return () => {
        g();
        m?.();
      };
    },
  });
  const results = {
    get: () => nodes.query(s()).get(),
    subscribe(o) {
      a.set(nodes.query(n.get()).get());
      return a.subscribe(o);
    },
    refresh: () => nodes.query(s()).refresh(),
  };
  function l(o) {
    const m = {
      ...s(),
      ...o,
    };
    if (o.sort) {
      preferences.homeSort.set(o.sort);
    }
    if (o.realtimeSort !== undefined) {
      preferences.homeRealtimeSort.set(o.realtimeSort);
    }
    n.set(m);
    try {
      localStorage.setItem(
        "dashboard_filter_state_v2",
        JSON.stringify(
          filterSnapshot(m, preferences.homeView.get(), Date.now()),
        ),
      );
    } catch {}
    const f = filterChanged(m, new URL(location.href));
    history.replaceState(history.state, "", f.pathname + f.search + f.hash);
  }
  return {
    get: s,
    subscribe(o) {
      s();
      return n.subscribe(o);
    },
    results,
    set: l,
    reset() {
      l({
        search: "",
        groups: [],
        regions: [],
        tags: [],
        status: "all",
        health: [],
        expiry: "all",
      });
    },
  };
}
const COUNTRY_CODES = [
  "AD",
  "AE",
  "AF",
  "AG",
  "AI",
  "AL",
  "AM",
  "AO",
  "AQ",
  "AR",
  "AS",
  "AT",
  "AU",
  "AW",
  "AX",
  "AZ",
  "BA",
  "BB",
  "BD",
  "BE",
  "BF",
  "BG",
  "BH",
  "BI",
  "BJ",
  "BL",
  "BM",
  "BN",
  "BO",
  "BQ",
  "BR",
  "BS",
  "BT",
  "BV",
  "BW",
  "BY",
  "BZ",
  "CA",
  "CC",
  "CD",
  "CF",
  "CG",
  "CH",
  "CI",
  "CK",
  "CL",
  "CM",
  "CN",
  "CO",
  "CP",
  "CR",
  "CU",
  "CV",
  "CW",
  "CX",
  "CY",
  "CZ",
  "DE",
  "DG",
  "DJ",
  "DK",
  "DM",
  "DO",
  "DZ",
  "EC",
  "EE",
  "EG",
  "EH",
  "ER",
  "ES",
  "ET",
  "EU",
  "FI",
  "FJ",
  "FK",
  "FM",
  "FO",
  "FR",
  "GA",
  "GB",
  "GD",
  "GE",
  "GF",
  "GG",
  "GH",
  "GI",
  "GL",
  "GM",
  "GN",
  "GP",
  "GQ",
  "GR",
  "GS",
  "GT",
  "GU",
  "GW",
  "GY",
  "HK",
  "HM",
  "HN",
  "HR",
  "HT",
  "HU",
  "IC",
  "ID",
  "IE",
  "IL",
  "IM",
  "IN",
  "IO",
  "IQ",
  "IR",
  "IS",
  "IT",
  "JE",
  "JM",
  "JO",
  "JP",
  "KE",
  "KG",
  "KH",
  "KI",
  "KM",
  "KN",
  "KP",
  "KR",
  "KW",
  "KY",
  "KZ",
  "LA",
  "LB",
  "LC",
  "LI",
  "LK",
  "LR",
  "LS",
  "LT",
  "LU",
  "LV",
  "LY",
  "MA",
  "MC",
  "MD",
  "ME",
  "MF",
  "MG",
  "MH",
  "MK",
  "ML",
  "MM",
  "MN",
  "MO",
  "MP",
  "MQ",
  "MR",
  "MS",
  "MT",
  "MU",
  "MV",
  "MW",
  "MX",
  "MY",
  "MZ",
  "NA",
  "NC",
  "NE",
  "NF",
  "NG",
  "NI",
  "NL",
  "NO",
  "NP",
  "NR",
  "NU",
  "NZ",
  "OM",
  "PA",
  "PC",
  "PE",
  "PF",
  "PG",
  "PH",
  "PK",
  "PL",
  "PM",
  "PN",
  "PR",
  "PS",
  "PT",
  "PW",
  "PY",
  "QA",
  "RE",
  "RO",
  "RS",
  "RU",
  "RW",
  "SA",
  "SB",
  "SC",
  "SD",
  "SE",
  "SG",
  "SH",
  "SI",
  "SJ",
  "SK",
  "SL",
  "SM",
  "SN",
  "SO",
  "SR",
  "SS",
  "ST",
  "SV",
  "SX",
  "SY",
  "SZ",
  "TC",
  "TD",
  "TF",
  "TG",
  "TH",
  "TJ",
  "TK",
  "TL",
  "TM",
  "TN",
  "TO",
  "TR",
  "TT",
  "TV",
  "TW",
  "TZ",
  "UA",
  "UG",
  "UM",
  "UN",
  "US",
  "UY",
  "UZ",
  "VA",
  "VC",
  "VE",
  "VG",
  "VI",
  "VN",
  "VU",
  "WF",
  "WS",
  "XK",
  "XX",
  "YE",
  "YT",
  "ZA",
  "ZM",
  "ZW",
];
const COUNTRY_SET = new Set(COUNTRY_CODES);
const countryHelpers = {
  flag(e) {
    const t = e?.trim().toUpperCase();
    if (t && !["LO", "OT"].includes(t) && COUNTRY_SET.has(t)) {
      return `/img/flags/${t}.SVG`;
    }
    return null;
  },
};
function createBillingStore() {
  const map = new Map();
  const t = createStore({
    state: "idle",
    since: Date.now() / 1000,
    lastReceivedAt: null,
    paused: true,
  });
  const r = (n = false) => {
    const s = t.get();
    const i = [...map.values()];
    const a =
      ["live", "fallback-http", "connecting", "reconnecting", "offline"].find(
        (m) => i.includes(m),
      ) ?? "idle";
    const u =
      s.lastReceivedAt === null && (a === "reconnecting" || a === "offline")
        ? "connecting"
        : a;
    const l = Date.now() / 1000;
    const paused = !map.size;
    if (!(u === s.state && paused === s.paused && !n)) {
      t.set({
        state: u,
        since: u === s.state ? s.since : l,
        lastReceivedAt: n ? l : s.lastReceivedAt,
        paused,
      });
    }
  };
  return {
    store: t,
    transport() {
      const n = {};
      return {
        onActive(s) {
          if (s) {
            map.set(n, "connecting");
          } else {
            map.delete(n);
          }
          r();
        },
        onState(s, i = false) {
          if (map.has(n)) {
            map.set(n, s);
          }
          r(i);
        },
      };
    },
  };
}
const BILLING_TTL = 300000;
function createHomeSdk(
  e,
  { networkIsp = false, networkIspProbe = false } = {},
) {
  const e_request = e.request;
  const s = readJsonScript("ds-host");
  const channel =
    getStatsChannel() ??
    (s?.v === 1 && s.kind === "showcase" && s.ws.startsWith("/__shadow/")
      ? createShadowStatsChannel(s.ws, {
          idleCloseMs: 0,
        })
      : undefined);
  const connections = createBillingStore();
  const a_store = connections.store;
  const preferences = createPreferences(e);
  const o = select(e.store, (w) => w.pageAccess.home.availability);
  const m = select(e.store, () => "ok");
  const networkSource = createNetworkStore(e_request, m, {
    isp: networkIsp,
    probeIsp: networkIspProbe,
  });
  const g = readJsonScript("ds-page-data");
  const initial =
    readJsonScript("ds-snapshot") ?? (g?.path === "/" ? g.data : null);
  const homeFrame = createStream({
    initial,
    gate: o,
    wsPath: "/ws/stats?view=home",
    channel,
    ...connections.transport(),
    onEvent: (w) => {
      if (w.type === "plugins_change") {
        e.updatePlugins(w.data);
      }
    },
    load: async (w) => {
      try {
        return await e_request("/api/allnode_status?view=home", {
          signal: w,
        });
      } catch (error) {
        // 首页开着时站点改成了口令或私有：转过去，不要一直停在旧数据上
        if (location.pathname === "/") {
          leaveIfShut(error.code);
        }
        throw error;
      }
    },
  });
  const p = createResource({
    freshFor: 30,
    load: async (w) => {
      const k = await e_request("/api/groups", {
        signal: w,
      });
      if (!Array.isArray(k)) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      return orderGroups(k);
    },
  });
  const d = () =>
    p.get().data ?? groupsFromNodes(homeFrame.get().data?.data ?? {});
  let y = loadingResource(m.get());
  let S;
  let P;
  let C;
  let E = [];
  let v = "";
  function A() {
    const w = homeFrame.get();
    const k = networkSource.values.get();
    if (w !== C) {
      C = w;
      E = Object.keys(w.data?.data ?? {});
      v = `${w.availability}|${w.data ? E.join("|") : `${w.phase}:${w.error?.code}`}`;
    }
    const N = E;
    const L = v;
    const j = m.get();
    const _ = j !== "ok" ? j : w.availability;
    if (L !== S || k !== P || y.availability !== _) {
      S = L;
      P = k;
      if (_ !== "ok") {
        y = loadingResource(_);
      } else if (!w.data) {
        y = {
          ...w,
          data: null,
        };
      } else {
        const K = Object.create(null);
        for (const F of N) {
          const W = k[F];
          K[F] =
            W?.data ??
            networkReadingFor(
              W?.availability ?? "ok",
              W?.error ?? null,
              w.data.timestamp ?? Date.now() / 1000,
              networkSource.isp,
            );
        }
        const J = N.every((F) => k[F]?.phase === "ready");
        const se = N.some(
          (F) => k[F]?.error || (k[F] && k[F].availability !== "ok"),
        );
        const re = N.length
          ? N.reduce(
              (acc, item) => Math.max(acc, k[item]?.receivedAt ?? 0),
              0,
            ) || null
          : w.receivedAt;
        y = {
          ...readyResource(K),
          receivedAt: re,
          phase: J ? "ready" : "loading",
          freshness: J && !se ? "live" : "stale",
          error: se
            ? {
                code: "PARTIAL_FAILURE",
                message: "",
              }
            : null,
        };
      }
    }
    return y;
  }
  const H = createStore(A(), {
    start({ emit }) {
      const map = new Map();
      const N = () => {
        const K = new Set(Object.keys(homeFrame.get().data?.data ?? {}));
        for (const [J, se] of map) {
          if (!K.has(J)) {
            map.delete(J);
            se();
          }
        }
        for (const J of K) {
          if (!map.has(J)) {
            map.set(J, networkSource.retain(J));
          }
        }
        emit(A());
      };
      const L = homeFrame.subscribe(N);
      const j = networkSource.values.subscribe(() => emit(A()));
      const _ = m.subscribe(() => emit(A()));
      return () => {
        L();
        j();
        _();
        for (const K of map.values()) {
          K();
        }
      };
    },
  });
  const network = {
    get: A,
    subscribe(w) {
      H.set(A());
      return H.subscribe(w);
    },
    async refresh() {
      if (!homeFrame.get().data) {
        await homeFrame.refresh();
      }
      const w = H.subscribe(() => {});
      try {
        await networkSource.refresh();
        return A();
      } finally {
        w();
      }
    },
  };
  const assets = {
    flag: countryHelpers.flag,
    os: (w) => `/img/os-logos/streamline/${w}.svg`,
  };
  const Ie = createNodeViewCache();
  const modelOptions = () => ({
    groups: d(),
    assets,
    showRegularTags: e.store.get().home.tagsVisible,
    enabled: {
      latency: e.store.get().home.fields.latency,
      loss: e.store.get().home.fields.packetLoss,
    },
  });
  let b = null;
  let T = false;
  let O = [];
  let M;
  let D;
  let B = null;
  let Q;
  let ae;
  let X;
  const q = () => {
    if (b && (b.added.length || b.changed.length || b.removed.length)) {
      b = {
        ...b,
        added: [],
        changed: [],
        removed: [],
      };
    }
    return b;
  };
  const nodeData = combine(
    [homeFrame, e.store, p, network],
    () => {
      const w = homeFrame.get();
      const error = p.get().error;
      const N = error
        ? {
            ...w,
            error: w.error ?? error,
            freshness: "stale",
          }
        : w;
      const N_data = N.data;
      if (!N_data) {
        return {
          ...N,
          data: null,
        };
      }
      if (
        N_data === B &&
        Q === e.store.get() &&
        ae === p.get().data &&
        X === network.get().data &&
        b
      ) {
        const x = M === w && D === N.error ? b : q();
        M = w;
        D = N.error;
        return {
          ...N,
          data: x,
        };
      }
      const j = B === N_data;
      M = w;
      D = N.error;
      B = N_data;
      Q = e.store.get();
      ae = p.get().data;
      X = network.get().data;
      const _ = N_data.timestamp || Date.now() / 1000;
      const data = network.get().data;
      const J = {
        ...modelOptions(),
        nowSec: _,
        detailAvailability: e.store.get().pageAccess.node.availability,
        network: undefined,
      };
      const se = N_data.data ?? {};
      const re = Object.keys(se);
      const bySid = Object.create(null);
      const changed = [];
      const Z = [];
      let ie = false;
      for (const x of re) {
        J.network = data?.[x];
        J.detailAvailability =
          e.store.get().viewer.access.kind === "share" &&
          e.store.get().viewer.access.sid === x
            ? "ok"
            : e.store.get().pageAccess.node.availability;
        const $ = Ie.project(x, se[x], J);
        const le = b?.bySid[x];
        bySid[x] =
          le &&
          le.cpu.usage === $.cpu.usage &&
          le.net.inSpeed === $.net.inSpeed &&
          le.net.outSpeed === $.net.outSpeed &&
          shallowEqual(le, $)
            ? le
            : $;
        if (bySid[x] !== le) {
          changed.push(x);
        }
        if (!le) {
          Z.push(x);
        }
        if (le?.online !== $.online) {
          ie = true;
        }
      }
      const removed =
        b && !Z.length && b.list.length === re.length
          ? []
          : Object.keys(b?.bySid ?? {}).filter((x) => !bySid[x]);
      if (removed.length) {
        Ie.retain(new Set(re));
      }
      const Re = !b || Z.length > 0 || removed.length > 0;
      if (Re) {
        O = (b ? O : (N_data.order ?? re)).filter(($) => bySid[$]);
        const x = new Set(O);
        for (const $ of re) {
          if (!x.has($)) {
            O.push($);
          }
        }
      }
      const offlineNodesLast = e.store.get().home.offlineNodesLast;
      let list;
      if (Re || ie || offlineNodesLast !== T) {
        list = O.map((x) => bySid[x]);
        if (offlineNodesLast) {
          list.sort((x, $) => Number($.online) - Number(x.online));
        }
      } else {
        list = changed.length ? b.list.map((x) => bySid[x.sid]) : b.list;
      }
      T = offlineNodesLast;
      if (
        b &&
        !changed.length &&
        !removed.length &&
        b.timestamp === _ &&
        b.list.every((x, $) => x === list[$])
      ) {
        return {
          ...N,
          data: j ? b : q(),
        };
      }
      b = {
        list,
        bySid,
        changed,
        added: Z,
        removed,
        timestamp: _,
      };
      return {
        ...N,
        data: b,
      };
    },
    async () => {
      await Promise.all([
        homeFrame.refresh(),
        p.get().error || !p.get().data ? p.refresh() : Promise.resolve(),
      ]);
    },
  );
  const ue = createRefCache();
  const _e = createRefCache();
  const nodes = {
    ...nodeData,
    sortOptions: sortChoices(),
    subscribe(w) {
      let k = true;
      return nodeData.subscribe((N, L) => {
        const j = k;
        k = false;
        if (j && N.data) {
          const _ = N.data.list.map((K) => K.sid);
          w(
            {
              ...N,
              data: {
                ...N.data,
                added: _,
                changed: [..._],
                removed: [],
              },
            },
            L,
          );
        } else {
          w(N, L);
        }
      });
    },
    query(w) {
      const k = normalizeFilter(
        w,
        preferences.homeSort.get(),
        preferences.homeRealtimeSort.get(),
      );
      return ue(stableKey(k), () => {
        const N = createSorter();
        const L = createStore(0);
        let sorter = createClock(10000);
        let _ = 0;
        let K;
        let J;
        let se;
        let re = null;
        const F = combine(
          [nodeData, preferences.pinned, network, L],
          () => {
            const W = nodeData.get();
            const W_data = W.data;
            const pinned = preferences.pinned.get();
            const data = network.get().data;
            if (W_data !== K || pinned !== J || data !== se) {
              K = W_data;
              J = pinned;
              se = data;
              re = W_data
                ? N(
                    hideTags(
                      homeFrame.get().data?.data ?? {},
                      W_data.bySid,
                      e.store.get().home.tagsVisible,
                    ),
                    W_data.bySid,
                    k,
                    {
                      nowSec: W_data.timestamp,
                      groups: d(),
                      sort: k.sort,
                      offlineLast: e.store.get().home.offlineNodesLast,
                      network: networkSource.raw(),
                      sorter,
                      pinned,
                    },
                  )
                : null;
            }
            return {
              ...W,
              data: re,
            };
          },
          () => nodeData.refresh(),
        );
        return {
          ...F,
          subscribe(W) {
            if (_++ === 0) {
              sorter = createClock(10000);
              K = undefined;
              L.set(L.get() + 1);
            }
            let Z = true;
            const ie = () => {
              if (Z) {
                Z = false;
                _--;
              }
            };
            const oe = F.subscribe((Re, ke) =>
              W(Re, () => {
                ie();
                ke();
              }),
            );
            return () => {
              ie();
              oe();
            };
          },
        };
      });
    },
    queryOptions(w = {}) {
      return _e(stableKey(w), () =>
        derived(nodes.query({}), (k) => ({
          groups: k.groups.filter((N) => matchesSearch(N.name, w.groups ?? "")),
          tags: k.tags.filter((N) => matchesSearch(N.name, w.tags ?? "")),
        })),
      );
    },
  };
  const We = speedScale(null);
  let de;
  let be;
  let I = null;
  const overview = combine(
    [nodeData, network],
    () => {
      const w = nodeData.get();
      const w_data = w.data;
      const data = network.get().data;
      if (w_data !== de || data !== be) {
        de = w_data;
        be = data;
        I = w_data
          ? summarizeFor(
              homeFrame.get().data?.data ?? {},
              w_data.bySid,
              {
                nowSec: w_data.timestamp,
                groups: d(),
                assets: modelOptions().assets,
                network: networkSource.raw(),
              },
              We,
              Date.now(),
            )
          : null;
      }
      return {
        ...w,
        data: I,
      };
    },
    () => nodeData.refresh(),
  );
  const ge = select(e.store, (w) => {
    if (w.home.assetPreview.visible) {
      return "ok";
    }
    return "denied";
  });
  const Se = createRefCache();
  const rates = (w) =>
    Se([...new Set(w)].sort().join(","), () =>
      createResource({
        load: async (k) => {
          const N = {};
          const L = [...new Set(w)].sort();
          for (let j = 0; j < L.length; j += 20) {
            const _ = await e_request(
              `/api/exchange/cny/table?bases=${encodeURIComponent(L.slice(j, j + 20).join(","))}`,
              {
                signal: k,
              },
            );
            Object.assign(N, _.rates);
          }
          return N;
        },
      }),
    );
  let xe = null;
  const assetPreview = createResource({
    gate: ge,
    interval: 60000,
    load: async (w) => {
      const k = await e_request("/api/servers/billing", {
        signal: w,
      });
      if (!Array.isArray(k)) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      if (w.aborted) {
        throw {
          code: "ABORTED",
          message: "",
        };
      }
      const N = currencies(k);
      const L = [...new Set(N)].sort().join(",");
      let table = {};
      if (xe?.key === L && Date.now() - xe.at < BILLING_TTL) {
        table = xe.table;
      } else if (N.length) {
        const _ = await rates(N).refresh(w);
        if (!_.error && _.data) {
          table = _.data;
          xe = {
            key: L,
            at: Date.now(),
            table,
          };
        }
      }
      return convertedTotal(
        k,
        new Map(Object.entries(table).filter((_) => _[1] !== null)),
        Date.now() / 1000,
      );
    },
  });
  return {
    homeFrame,
    connection: a_store,
    nodes,
    overview,
    network,
    assetPreview,
    preferences,
    homeQuery: migrateLegacyFilter(nodes, preferences),
    internal: {
      channel,
      connections,
      networkSource,
      rates,
      modelOptions,
      nodeData,
    },
  };
}
function shallowEqual(e, t) {
  if (Object.is(e, t)) {
    return true;
  }
  if (!e || !t || typeof e !== "object" || typeof t !== "object") {
    return false;
  }
  const r = Object.keys(e);
  const n = Object.keys(t);
  if (r.length !== n.length) {
    return false;
  }
  return r.every(
    (s) =>
      Object.prototype.hasOwnProperty.call(t, s) && shallowEqual(e[s], t[s]),
  );
}
let sdkInstance = null;
function homeSdk() {
  if (!sdkInstance) {
    sdkInstance = createHomeSdk(createContextStore(), {
      networkIspProbe: true,
    });
    sdkInstance.internal.networkSource.setIsp(
      sdkInstance.preferences.homeNetwork.get() === "isp",
    );
    document.addEventListener("network-target-preference:changed", (e) => {
      const e_detail = e.detail;
      if (e_detail?.scope === "isp") {
        sdkInstance?.internal.networkSource.invalidateIspTrends(e_detail.sid);
      }
      // 正在读的那次可能还是改之前的目标，丢掉重新读，不然要等下一轮才变
      sdkInstance?.internal.networkSource.stop();
      sdkInstance?.network.refresh();
    });
  }
  return sdkInstance;
}
function useHomeNetworkMode() {
  const e = homeSdk();
  const t = useStore(e.preferences.homeNetwork);
  useEffect(() => e.internal.networkSource.setIsp(t === "isp"), [e, t]);
  return t;
}
function setHomeNetworkMode(e) {
  homeSdk().preferences.homeNetwork.set(e);
}
function useNetworkIspAvailable() {
  return useStore(homeSdk().internal.networkSource.ispAvailable);
}
function useStore(e) {
  const [t, r] = useState(() => ({
    store: e,
    value: e.get(),
  }));
  useLayoutEffect(
    () =>
      e.subscribe((n) =>
        r((s) => {
          if (s.store === e && Object.is(s.value, n)) {
            return s;
          }
          return {
            store: e,
            value: n,
          };
        }),
      ),
    [e],
  );
  if (t.store === e) {
    return t.value;
  }
  return e.get();
}
const SORT_KEYS = Object.fromEntries(
  Object.entries(SORT_TYPES).map(([e, t]) => [t, e]),
);
function sortValue(e) {
  return {
    by: SORT_KEYS[e.type] ?? "default",
    dir: e.direction,
  };
}
const EXPIRY_FILTERS = {
  "": "all",
  expired: "expired",
  3: "within3d",
  7: "within7d",
  30: "within30d",
};
const STATUS_FILTERS = {
  ALL: "all",
  ONLINE: "online",
  OFFLINE: "offline",
};
function homeQueryOf(e, t, realtimeSort) {
  return {
    groups: e.groupIds,
    regions: e.region ? [e.region] : [],
    status: STATUS_FILTERS[e.status],
    tags: e.tags,
    expiry: EXPIRY_FILTERS[e.expiry],
    sort: sortValue(t),
    realtimeSort,
  };
}
function useHomeResults(e, t, r) {
  const n = homeSdk();
  const s = JSON.stringify([e, t, r]);
  const i = useMemo(() => n.nodes.query(homeQueryOf(e, t, r)), [s]);
  return useStore(i);
}
function adminMerchant(e) {
  const t = homeSdk().homeFrame.get().data?.data?.[e]?.merchant;
  if (!t || typeof t !== "object") {
    return null;
  }
  try {
    const r = new URL(String(t.admin_url || "").trim());
    if (
      (r.protocol !== "http:" && r.protocol !== "https:") ||
      r.username ||
      r.password
    ) {
      return null;
    }
    const n = String(t.name || "").trim();
    return {
      url: r.href,
      label: n ? `打开商家后台：${n}` : "打开商家后台",
    };
  } catch {
    return null;
  }
}
function adminTags(e, t) {
  const r = homeSdk().homeFrame.get().data?.data?.[e]?.data?.tags;
  if (Array.isArray(r)) {
    return tagViews(r, true, e);
  }
  return t;
}
const HomeSdkApi = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      adminMerchant,
      adminTags,
      homeQueryOf,
      homeSdk,
      setHomeNetworkMode,
      sortValue,
      useHomeNetworkMode,
      useHomeResults,
      useNetworkIspAvailable,
      useStore,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export {
  STATUS_TEXT,
  adminMerchant,
  hourWindow,
  adminTags,
  speedScale,
  homeSdk,
  projectCounter,
  speedTierLabel,
  homeState,
  useHomeNetworkMode,
  useNetworkIspAvailable,
  setHomeNetworkMode,
  useHomeResults,
  isCountryCode,
  tierHint,
  HomeSdkApi,
  onlineState,
  probeStatus,
  useStore,
};
