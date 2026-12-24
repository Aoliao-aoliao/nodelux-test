import { HttpError as H_1 } from "../app/http";
import {
  fetchWithTimeout,
  apiPost,
  apiDelete,
  pad2,
  useAsyncAction,
  useQuery,
  Button,
  IconButton,
  Badge,
  Card,
  readErrorMessage,
} from "./admin-core";
import { useRef, useState, useEffect, useMemo, useCallback, Suspense, lazy } from "react";
import {
  clearOnboardingDismiss,
  ONBOARDING_START_SENT_KEY,
  dismissOnboarding,
  readOnboardingDismissed,
  useAdminBootstrap,
} from "./admin";
import "../app/format";
import { jsx as u_1 } from "react/jsx-runtime";
import { MoneyFormat as M_1 } from "../app/shared-utils";
import { useEmerge, useGlideIndicator, GlideIndicator, readInitialPageData } from "./admin-router";
import { Icon as I_1 } from "../app/Icon";
import { StateView as S_3, ErrorState as R, StateNote, staleText } from "../app/State";
import { BusinessTime as B } from "../app/business-time";
import { toast as n } from "../app/ui-core";
import { LazyChart as C_1, ChartTooltip as CA_1, lineSeriesStyle as b_1 } from "../app/chart-base";
const CACHE_TTL_MS = 30000;
const FRESH_MS = 3000; // 这么短时间内重复读，直接用刚才的
const SWR_MAX_AGE_MS = 60000;
const REQUEST_TIMEOUT_MS = 12000;
const SINCE_TOLERANCE_SEC = 120;
const SWR_KEY_PREFIX = "ds:admin:dashboard:swr:v1:";
const CACHE_KEY_IGNORED_PARAMS = new Set(["since"]);
const SWR_BLOCKS = new Set(["cost", "idle", "disk-forecast", "versions", "trends", "timeline"]);
const EDITED_BLOCKS = new Set(["cost", "idle", "disk-forecast", "versions"]); // 改了节点就会变的几块
const SWR_APIS = new Set(["/api/admin/v1/notifications/stats", "/api/admin/v1/notifications/deliveries"]);
const memoryCache = new Map();
const inflightRequests = new Map();
const snapshotBlocks = new Map();
const snapshotApis = new Map();
const revalidating = new Set();
const changeListeners = new Set();
let snapshotReleases = null;
let lastSnapshot = null;
let pulseCache = null;
let pulseInflight = null;
let cacheGeneration = 0;
const blockGenerations = new Map();
function generationOf(e) {
  return Math.max(cacheGeneration, e ? (blockGenerations.get(e) ?? 0) : 0);
}
function cacheKey(e, t, a) {
  if (!t) {
    return e;
  }
  const urlSearchParams = new URLSearchParams();
  for (const r of Object.keys(t).sort()) {
    if (a?.has(r)) {
      continue;
    }
    const l = t[r];
    if (l != null && l !== "") {
      urlSearchParams.set(r, String(l));
    }
  }
  const i = urlSearchParams.toString();
  if (i) {
    return `${e}?${i}`;
  }
  return e;
}
function sinceMatches(e, since) {
  if (e === null) {
    return true;
  }
  return Number.isFinite(e) && since != null && Math.abs(e - since) <= SINCE_TOLERANCE_SEC;
}
function withAbort(e, t) {
  if (t) {
    if (t.aborted) {
      return Promise.reject(t.reason ?? new DOMException("aborted", "AbortError"));
    }
    return new Promise((resolve, reject) => {
      const i = () => reject(t.reason ?? new DOMException("aborted", "AbortError"));
      t.addEventListener("abort", i, {
        once: true,
      });
      e.then(
        (r) => {
          t.removeEventListener("abort", i);
          resolve(r);
        },
        (r) => {
          t.removeEventListener("abort", i);
          reject(r);
        },
      );
    });
  }
  return e;
}
function readSwr(e) {
  if (typeof sessionStorage === "undefined") {
    return null;
  }
  try {
    const t = sessionStorage.getItem(SWR_KEY_PREFIX + e);
    if (!t) {
      return null;
    }
    const a = JSON.parse(t);
    if (typeof a?.at !== "number" || Date.now() - a.at > SWR_MAX_AGE_MS || !a.data) {
      sessionStorage.removeItem(SWR_KEY_PREFIX + e);
      return null;
    }
    return {
      at: a.at,
      data: a.data,
    };
  } catch {
    return null;
  }
}
function writeSwr(e, t) {
  if (!(typeof sessionStorage === "undefined")) {
    try {
      sessionStorage.setItem(
        SWR_KEY_PREFIX + e,
        JSON.stringify({
          at: Date.now(),
          data: t,
        }),
      );
    } catch {}
  }
}
function readMemory(e, t = null) {
  const a = memoryCache.get(e);
  if (a) {
    if (a.expiresAt <= Date.now()) {
      memoryCache.delete(e);
      return null;
    }
    if (sinceMatches(t, a.since)) {
      return a.payload;
    }
    return null;
  }
  return null;
}
function writeMemory(e, t, a = {}) {
  memoryCache.set(e, {
    at: Date.now(),
    expiresAt: Date.now() + CACHE_TTL_MS,
    payload: t,
    since: a.since,
  });
  if (a.swr) {
    writeSwr(e, a.swrData ?? t);
  }
}
function unwrapData(e, t) {
  if (!e || e.success !== true) {
    throw new H_1(e?.message || t, 500, e, "GET");
  }
  return e.data;
}
const fetchJson = (e, t = {}) =>
  fetchWithTimeout(
    e,
    {
      signal: t.signal,
    },
    t.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
function subscribeDashboardChanges(e) {
  changeListeners.add(e);
  return () => changeListeners.delete(e);
}
function hasReleaseInfo(data) {
  if (!data || typeof data !== "object") {
    return false;
  }
  return !!(
    String(data.latestVersion || "").trim() ||
    (Array.isArray(data.releases) && data.releases.length > 0)
  );
}
function seedFromSnapshot(snapshot) {
  if (!(!snapshot || snapshot === lastSnapshot)) {
    lastSnapshot = snapshot;
    for (const [t, a] of Object.entries(snapshot.blocks ?? {})) {
      if (a?.success === true) {
        snapshotBlocks.set(t, a);
      }
    }
    for (const [t, a] of Object.entries(snapshot.apis ?? {})) {
      if (a?.payload?.success === true) {
        snapshotApis.set(t, {
          since: typeof a.since === "number" ? a.since : null,
          match: a.match || {},
          payload: a.payload,
        });
      }
    }
    if (snapshot.agentReleases?.success === true && hasReleaseInfo(snapshot.agentReleases.data)) {
      snapshotReleases = snapshot.agentReleases;
    }
  }
}
function invalidateDashboard(e) {
  if (!e) {
    cacheGeneration += 1;
    memoryCache.clear();
    inflightRequests.clear();
    revalidating.clear();
    pulseInflight = null;
    snapshotBlocks.clear();
    snapshotApis.clear();
    snapshotReleases = null;
    if (pulseCache) {
      pulseCache = {
        at: 0,
        pulse: pulseCache.pulse,
      };
    }
  } else {
    blockGenerations.set(e, Math.max(cacheGeneration, blockGenerations.get(e) ?? 0) + 1);
    const t = `block:${e}`;
    for (const a of memoryCache.keys()) {
      if (a.startsWith(t)) {
        memoryCache.delete(a);
      }
    }
    for (const a of inflightRequests.keys()) {
      if (a.startsWith(t)) {
        inflightRequests.delete(a);
      }
    }
    for (const a of revalidating.keys()) {
      if (a.startsWith(t)) {
        revalidating.delete(a);
      }
    }
    for (const a of snapshotBlocks.keys()) {
      if (a.startsWith(e)) {
        snapshotBlocks.delete(a);
      }
    }
  }
  if (!(typeof sessionStorage === "undefined")) {
    try {
      const t = [];
      for (let a = 0; a < sessionStorage.length; a += 1) {
        const s = sessionStorage.key(a);
        if (
          s?.startsWith(SWR_KEY_PREFIX) &&
          (!e || s.slice(SWR_KEY_PREFIX.length).startsWith(`block:${e}`))
        ) {
          t.push(s);
        }
      }
      for (const a of t) {
        sessionStorage.removeItem(a);
      }
    } catch {}
  }
}
function rememberPulse(pulse) {
  if (pulse) {
    pulseCache = {
      at: Date.now(),
      pulse,
    };
    writeSwr("pulse", pulse);
  }
}
function cachedPulse() {
  if (pulseCache) {
    return pulseCache.pulse;
  }
  const e = readSwr("pulse");
  if (e?.data && typeof e.data.total === "number") {
    pulseCache = {
      at: e.at,
      pulse: e.data,
    };
    return e.data;
  }
  return null;
}
function isOfflineStatus(e) {
  if (!e || typeof e !== "object") {
    return true;
  }
  const e_stat = e.stat;
  if (e_stat === false || e_stat === 0 || e_stat === -1 || e_stat == null) {
    return true;
  }
  return typeof e_stat === "object" && e_stat.offline === true;
}
async function fetchPulse(e, t = false) {
  if (!t && pulseCache && Date.now() - pulseCache.at < FRESH_MS) {
    return pulseCache.pulse;
  }
  if (!t && pulseInflight) {
    return withAbort(pulseInflight, e);
  }
  const a = generationOf();
  const s = (async () => {
    const [i, r] = await Promise.all([
      fetchJson("/api/admin/nodes/stats", {
        signal: t ? e : undefined,
        timeoutMs: 8000,
      }),
      fetchJson("/api/allnode_status?view=minimal", {
        signal: t ? e : undefined,
        timeoutMs: 8000,
      }),
    ]);
    const total = Math.max(0, Number(i?.data?.total) || 0);
    const o = Math.max(0, (Number(i?.data?.active) || 0) + (Number(i?.data?.private) || 0)); // 启用的：公开 + 私有
    const m = Object.values(r?.data && typeof r.data === "object" ? r.data : {});
    const statsPending = m.length === 0 && o > 0;
    const online = statsPending ? 0 : Math.min(o, m.filter((g) => !isOfflineStatus(g)).length);
    const f = {
      total,
      enabled: o,
      online,
      offline: statsPending ? 0 : Math.max(0, o - online),
      abnormal: Math.max(0, Number(i?.data?.abnormal) || 0),
      statsPending,
    };
    if (a === generationOf()) {
      rememberPulse(f);
    }
    return f;
  })();
  if (!t) {
    pulseInflight = s;
    const i = () => {
      if (pulseInflight === s) {
        pulseInflight = null;
      }
    };
    s.then(i, i);
    return withAbort(s, e);
  }
  return s;
}
function revalidateBlock(e, t, a, data) {
  const i = `block:${a}`;
  if (revalidating.has(i)) {
    return;
  }
  const r = generationOf(e);
  revalidating.add(i);
  fetchJson(cacheKey(`/api/admin/v1/dashboard/${e}`, t))
    .then((l) => {
      if (l?.success !== true || r !== generationOf(e)) {
        return;
      }
      writeMemory(i, l, {
        swr: SWR_BLOCKS.has(e),
      });
      let o = true;
      try {
        o = JSON.stringify(l) !== JSON.stringify(data);
      } catch {
        o = true;
      }
      if (o) {
        for (const m of changeListeners) {
          m({
            kind: "block",
            key: a,
          });
        }
      }
    })
    .catch(() => null)
    .finally(() => revalidating.delete(i));
}
async function fetchBlock(e, t, a = {}) {
  const s = cacheKey(e, t);
  const i = `block:${s}`;
  const r = `读取 ${e} 失败`;
  const l = SWR_BLOCKS.has(e);
  const o = snapshotBlocks.get(s);
  if (o) {
    snapshotBlocks.delete(s);
    writeMemory(i, o, {
      swr: l,
    });
    return unwrapData(o, r);
  }
  if (!a.bypassCache) {
    const g = readMemory(i);
    if (g) {
      if (EDITED_BLOCKS.has(e) && Date.now() - memoryCache.get(i).at > FRESH_MS) {
        revalidateBlock(e, t, s, g); // 可能刚在别的页面改过节点：先显示旧的，核对出不一样再换上
      }
      return unwrapData(g, r);
    }
    if (l) {
      const M = readSwr(i);
      if (M?.data.success === true) {
        writeMemory(i, M.data);
        revalidateBlock(e, t, s, M.data);
        return unwrapData(M.data, r);
      }
    }
    const y = inflightRequests.get(i);
    if (y) {
      return unwrapData(await withAbort(y, a.signal), r);
    }
  }
  const m = generationOf(e);
  const u = !a.bypassCache;
  const d = u
    ? {
        timeoutMs: a.timeoutMs,
      }
    : a;
  const f = fetchJson(cacheKey(`/api/admin/v1/dashboard/${e}`, t), d).then((g) => {
    if (g?.success === true && m === generationOf(e)) {
      writeMemory(i, g, {
        swr: l,
      });
    }
    return g;
  });
  if (u) {
    inflightRequests.set(i, f);
    const g = () => {
      if (inflightRequests.get(i) === f) {
        inflightRequests.delete(i);
      }
    };
    f.then(g, g);
    return unwrapData(await withAbort(f, a.signal), r);
  }
  return unwrapData(await f, r);
}
async function fetchApi(e, t, a = {}) {
  const s = `api:${cacheKey(e, t, CACHE_KEY_IGNORED_PARAMS)}`;
  const i = t?.since != null && t.since !== "" ? Number(t.since) : null;
  const r = SWR_APIS.has(e);
  const l = snapshotApis.get(e);
  if (
    l &&
    Object.entries(l.match).every(([u, d]) => String(t?.[u] ?? "") === String(d)) &&
    sinceMatches(i, l.since)
  ) {
    snapshotApis.delete(e);
    writeMemory(s, l.payload, {
      swr: r,
      swrData: {
        since: i,
        payload: l.payload,
      },
      since: i,
    });
    return unwrapData(l.payload, "请求失败");
  }
  if (!a.bypassCache && r) {
    const u = readMemory(s, i);
    if (u) {
      return unwrapData(u, "请求失败");
    }
    const d = readSwr(s);
    if (d?.data.payload?.success === true && sinceMatches(i, d.data.since)) {
      writeMemory(s, d.data.payload, {
        since: d.data.since,
      });
      return unwrapData(d.data.payload, "请求失败");
    }
  }
  const o = generationOf();
  const m = await fetchJson(cacheKey(e, t), a);
  if (m?.success === true && r && o === generationOf()) {
    writeMemory(s, m, {
      swr: true,
      swrData: {
        since: i,
        payload: m,
      },
      since: i,
    });
  }
  return unwrapData(m, "请求失败");
}
async function fetchAgentReleases(e = {}) {
  if (snapshotReleases) {
    const i = snapshotReleases;
    snapshotReleases = null;
    writeMemory("releases", i);
    if (i.success) {
      return i.data;
    }
    return null;
  }
  const t = readMemory("releases");
  if (t) {
    return t.data ?? null;
  }
  const a = generationOf();
  const s = await fetchJson("/admin/settings/agent-releases", {
    signal: e.signal,
    timeoutMs: e.timeoutMs ?? 5000,
  });
  if (s?.success === true) {
    if (a === generationOf() && hasReleaseInfo(s.data)) {
      writeMemory("releases", s);
    }
    return s.data;
  }
  return null;
}
const fetchCostSummary = (e, t) =>
  fetchBlock(
    "cost",
    {
      scope: "summary",
    },
    {
      signal: e,
      bypassCache: t,
    },
  );
const fetchCostCalendar = (e, t) =>
  fetchBlock(
    "cost",
    {
      scope: "calendar",
    },
    {
      signal: e,
      bypassCache: t,
    },
  );
const fetchFailedStats = (e, t, a) =>
  fetchApi(
    "/api/admin/v1/notifications/stats",
    {
      since: e,
      status: "failed",
    },
    {
      signal: t,
      bypassCache: a,
    },
  );
const getFailedDeliveries = (e, offset = 0, limit = 20, s, i) =>
  fetchApi(
    "/api/admin/v1/notifications/deliveries",
    {
      since: e,
      status: "failed",
      limit,
      offset,
    },
    {
      signal: s,
      bypassCache: i,
    },
  );
const getIdleNodes = (e = 1, t = 20, a, s) =>
  fetchBlock(
    "idle",
    {
      page: e,
      pageSize: t,
    },
    {
      signal: a,
      bypassCache: s,
    },
  );
async function addIdleIgnore(sid) {
  const t = await apiPost(
    "/api/admin/v1/dashboard/idle-ignores",
    {
      sid,
    },
    {
      fallbackError: "添加闲置忽略失败",
    },
  );
  invalidateDashboard("idle");
  return t;
}
async function restoreIdleCheck(e) {
  const t = await apiDelete(`/api/admin/v1/dashboard/idle-ignores/${encodeURIComponent(e)}`, {
    fallbackError: "恢复闲置检测失败",
  });
  invalidateDashboard("idle");
  return t;
}
const getDiskForecast = (e = 1, t = 20, a, s) =>
  fetchBlock(
    "disk-forecast",
    {
      page: e,
      pageSize: t,
    },
    {
      signal: a,
      bypassCache: s,
    },
  );
const fetchVersions = (e, t) =>
  fetchBlock("versions", undefined, {
    signal: e,
    bypassCache: t,
  });
const fetchTrends = (metric, range, a, s) =>
  fetchBlock(
    "trends",
    {
      metric,
      range,
    },
    {
      signal: a,
      bypassCache: s,
    },
  );
const getTimelineLanes = (e, t, a) =>
  fetchBlock(
    "timeline",
    {
      view: "lanes",
      ...e,
    },
    {
      signal: t,
      bypassCache: a,
    },
  );
async function fetchOnboarding(e) {
  const t = await fetchWithTimeout(
    "/api/admin/v1/onboarding",
    {
      signal: e,
      cache: "no-store",
    },
    3000,
  );
  if (t?.success) {
    return t.data;
  }
  return null;
}
async function fetchInstallContext(e) {
  const t = await fetchWithTimeout(
    "/api/admin/v1/servers/add-context",
    {
      signal: e,
      cache: "no-store",
    },
    8000,
  );
  if (t?.success) {
    return t.data?.installContext ?? null;
  }
  return null;
}
async function postOnboardingAction(action, t) {
  const a = await apiPost(
    "/api/admin/v1/onboarding",
    {
      action,
    },
    {
      raw: true,
      ...(t?.keepalive
        ? {
            keepalive: true,
          }
        : {}),
    },
  );
  if (a?.success) {
    return a.data;
  }
  return null;
}
function prefetch() {
  const a = [
    fetchPulse().catch(() => null),
    fetchTrends("traffic_usage", "30d").catch(() => null),
    fetchVersions().catch(() => null),
    getDiskForecast(1, 20).catch(() => null),
    fetchCostSummary().catch(() => null),
    getIdleNodes(1, 20).catch(() => null),
  ];
  return Promise.all(a);
}
const DAY_SEC = 86400;
const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const CHANNEL_LABELS = {
  telegram: "Telegram",
  email: "邮件",
  webhook: "Webhook",
};
const DISK_STATE_ORDER = {
  forecast: 0,
  stale: 1,
  accumulating: 2,
  healthy: 3,
};
function toNumber(e) {
  if (e == null || e === "") {
    return null;
  }
  const t = Number(e);
  if (Number.isFinite(t)) {
    return t;
  }
  return null;
}
function secParts(e, t = false) {
  const a = toNumber(e);
  if (a === null || (t && a <= 0)) {
    return null;
  }
  return B.parts(a * 1000);
}
function parseMonth(e) {
  const t = /^(\d{4})-(\d{2})$/.exec(String(e || ""));
  if (t) {
    return [Number(t[1]), Number(t[2])];
  }
  return null;
}
function formatBytes(e) {
  const t = toNumber(e);
  if (t === null || t < 0) {
    return "—";
  }
  const a = ["B", "KB", "MB", "GB", "TB", "PB"];
  let s = t;
  let i = 0;
  while (s >= 1024 && i < a.length - 1) {
    s /= 1024;
    i += 1;
  }
  return `${s.toFixed(i === 0 || s >= 100 ? 0 : s >= 10 ? 1 : 2)} ${a[i]}`;
}
function formatRate(e) {
  const t = toNumber(e);
  if (t === null || t < 0) {
    return "—";
  }
  return `${formatBytes(t)}/s`;
}
function formatPercent(e) {
  const t = toNumber(e);
  if (t === null) {
    return "—";
  }
  return `${t.toFixed(1)}%`;
}
function formatSlashDate(e) {
  const t = secParts(e, true);
  if (t) {
    return `${t.year}/${pad2(t.month0 + 1)}/${pad2(t.day)}`;
  }
  return "";
}
const dateOrUnknown = (e) => formatSlashDate(e) || "日期未知";
function timeOrUnknown(e) {
  const t = secParts(e, true);
  if (t) {
    return `${pad2(t.month0 + 1)}/${pad2(t.day)} ${pad2(t.hour)}:${pad2(t.minute)}`;
  }
  return "时间未知";
}
function formatDayKey(e) {
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(e || ""));
  if (t) {
    return `${Number(t[2])}/${Number(t[3])}`;
  }
  return "";
}
function pointDayKey(e) {
  const t = String(e?.day ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    return t;
  }
  const a = toNumber(e?.t);
  if (a === null) {
    return "";
  }
  return B.dateKey(a * 1000);
}
function formatFeeTotal(e, t) {
  const a = e.currency || t || M_1.DISPLAY_CURRENCY;
  const s = toNumber(e.totalFeeCents);
  const i = toNumber(e.totalFeeCnyCents);
  const r = M_1.formatMoney(s === null ? null : s / 100, a);
  const l = M_1.formatReference(i === null ? null : i / 100, a);
  if (r && l) {
    return `${r}（${l}）`;
  }
  return r;
}
function monthlyCostLabel(e) {
  const t = toNumber(e.monthlyCostCents);
  const a = toNumber(e.monthlyCostCnyCents);
  const s =
    String(e.currency || M_1.DISPLAY_CURRENCY)
      .trim()
      .toUpperCase() || M_1.DISPLAY_CURRENCY;
  const i = M_1.formatMoney(t === null ? null : t / 100, s) || "—";
  const r = M_1.formatDisplay(a === null ? null : a / 100);
  if (!r || s === M_1.DISPLAY_CURRENCY) {
    return `${i}/月（参考）`;
  }
  return `${r}/月（${i}，参考）`;
}
function dayLabel(e, t) {
  const a = toNumber(e);
  if (a === null || a < 0) {
    return "—";
  }
  const s = t === 1000 ? 1000 : 1024;
  const i = s === 1000 ? "" : "i";
  if (a >= s * s * s) {
    return `${(a / (s * s * s)).toFixed(2)} G${i}B/日`;
  }
  return `${Math.round(a / s / s)} M${i}B/日`;
}
function gapLabel(e, t) {
  const a = toNumber(e);
  if (a === null) {
    if (t) {
      return "缺口";
    }
    return "—";
  }
  const s = a.toLocaleString("zh-CN", {
    maximumFractionDigits: 2,
  });
  if (t) {
    return `${s} · 缺口`;
  }
  return s;
}
function expiringWithin30d(e, t) {
  const a = t + 30 * DAY_SEC;
  return (Array.isArray(e) ? e : [])
    .filter((s) => {
      const i = toNumber(s?.expireTime);
      return i !== null && i >= t && i <= a;
    })
    .sort((s, i) => Number(s.expireTime) - Number(i.expireTime));
}
function usedPercent(e) {
  const t = toNumber(e.usedPct);
  if (t !== null) {
    return Math.max(0, Math.min(100, t));
  }
  const a = toNumber(e.usedBytes);
  const s = toNumber(e.totalBytes);
  if (a !== null && s !== null && s > 0) {
    return Math.max(0, Math.min(100, (a / s) * 100));
  }
  return null;
}
function nodeCountLabel(e) {
  const t = e.name || e.sid || "节点";
  if (e.mount) {
    return `${t} ${String(e.mount)}`;
  }
  return t;
}
function sortDiskForecast(e) {
  return (Array.isArray(e) ? e : [])
    .slice()
    .sort(
      (t, a) =>
        (DISK_STATE_ORDER[t.state] ?? 9) - (DISK_STATE_ORDER[a.state] ?? 9) ||
        (toNumber(t.daysToFull) ?? Infinity) - (toNumber(a.daysToFull) ?? Infinity),
    );
}
function parseFilterToken(e) {
  const display = String(e ?? "").trim();
  if (!display) {
    return {
      kind: "",
      filterKey: "",
      display: "",
    };
  }
  const filterKey = display.replace(/^agent-v/i, "").replace(/^v/i, "");
  if (/^\d+\.\d+\.\d+$/.test(filterKey)) {
    return {
      kind: "semver",
      filterKey,
      display,
    };
  }
  const s = /^(agent-(?:dev-)?latest)\+([A-Za-z0-9._-]+)$/.exec(display);
  if (s) {
    const i = `${s[1]}+${s[2]}`;
    return {
      kind: "rolling",
      filterKey: i,
      display: i,
    };
  }
  return {
    kind: "",
    filterKey: "",
    display,
  };
}
function compareSemver(version, filterKey) {
  const a = parseFilterToken(version);
  const s = parseFilterToken(filterKey);
  if (a.kind !== "semver" || s.kind !== "semver") {
    return null;
  }
  const i = a.filterKey.split(".").map(Number);
  const r = s.filterKey.split(".").map(Number);
  for (let l = 0; l < 3; l += 1) {
    if (i[l] !== r[l]) {
      if (i[l] > r[l]) {
        return 1;
      }
      return -1;
    }
  }
  return 0;
}
function outdatedCount(data, latestVersion) {
  const a = parseFilterToken(latestVersion);
  if (a.kind !== "semver") {
    return null;
  }
  return (Array.isArray(data?.buckets) ? data.buckets : []).reduce((acc, item) => {
    if (compareSemver(item.version, a.filterKey) === -1) {
      return acc + Math.max(0, Number(item.count) || 0);
    }
    return acc;
  }, 0);
}
function unknownVersionCount(data) {
  const t = Math.max(0, Number(data?.unknownCount) || 0);
  const a = (Array.isArray(data?.buckets) ? data.buckets : []).reduce((acc, item) => {
    if (parseFilterToken(item.version).kind !== "semver") {
      return acc + Math.max(0, Number(item.count) || 0);
    }
    return acc;
  }, 0);
  return t + a;
}
function serverListQuery(e = {}) {
  const urlSearchParams = new URLSearchParams();
  if (e.online === "online" || e.online === "offline") {
    urlSearchParams.set("online", e.online);
    urlSearchParams.set("enabled", "1");
  }
  if (e.outdatedTargetVersion) {
    const a = parseFilterToken(e.outdatedTargetVersion);
    if (a.kind === "semver") {
      urlSearchParams.set("versionStatus", "outdated");
      urlSearchParams.set("targetVersion", a.filterKey);
    }
  }
  if (e.agentVersion) {
    const a = e.agentVersion === "unknown" ? "unknown" : parseFilterToken(e.agentVersion).filterKey;
    if (a) {
      urlSearchParams.set("agentVersion", a);
    }
  }
  urlSearchParams.set("from", "dashboard");
  return `/admin/servers?${urlSearchParams.toString()}`;
}
function reportFreshnessText(e) {
  const t = Math.max(0, Number(e.count) || 0);
  const a = toNumber(e.freshCount);
  const s = toNumber(e.staleCount);
  if (a !== null && s !== null && a + s === t) {
    return `近 48h 有上报 ${a} 台 · 更早 ${s} 台`;
  }
  if (e.freshness == null) {
    return "";
  }
  if (e.freshness === "stale") {
    return "超过 48 小时未更新";
  }
  return "最近 48 小时内有版本上报";
}
const channelLabel = (e) => {
  const t = String(e || "未知渠道");
  return CHANNEL_LABELS[t] || t;
};
function monthLabel(month) {
  const t = parseMonth(month);
  if (t) {
    return `${t[0]}年${t[1]}月`;
  }
  return String(month || "");
}
function formatChineseDate(e) {
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(e || ""));
  if (t) {
    return `${t[1]}年${Number(t[2])}月${Number(t[3])}日`;
  }
  return String(e || "");
}
function daysInMonth(e) {
  const t = parseMonth(e);
  if (t) {
    return new Date(Date.UTC(t[0], t[1], 0)).getUTCDate();
  }
  return 31;
}
function firstWeekdayOffset(e) {
  const t = parseMonth(e);
  if (t) {
    return (new Date(Date.UTC(t[0], t[1] - 1, 1)).getUTCDay() + 6) % 7;
  }
  return 0;
}
function formatDurationHMS(e) {
  const t = toNumber(e);
  if (t === null) {
    return "—";
  }
  const a = Math.max(0, Math.round(t));
  const s = Math.floor(a / 3600);
  const i = Math.floor((a % 3600) / 60);
  if (s) {
    return `${s}小时${i ? `${i}分` : ""}`;
  }
  if (i) {
    return `${i}分`;
  }
  return `${a}秒`;
}
function formatDurationDHM(e) {
  const t = toNumber(e);
  if (t === null) {
    return "—";
  }
  const a = Math.max(0, Math.floor(t / 60));
  const s = Math.floor(a / 1440);
  const i = Math.floor((a % 1440) / 60);
  const r = a % 60;
  if (s) {
    return `${s}天${i ? `${i}小时` : ""}`;
  }
  if (i) {
    return `${i}小时${r ? `${r}分` : ""}`;
  }
  if (r) {
    return `${r}分`;
  }
  return "不足1分";
}
function formatMonthDayTime(e) {
  const t = secParts(e);
  if (t) {
    return `${pad2(t.month0 + 1)}/${pad2(t.day)} ${pad2(t.hour)}:${pad2(t.minute)}`;
  }
  return "—";
}
function formatMonthDay(e) {
  const t = toNumber(e);
  if (t === null) {
    return "—";
  }
  return B.dateKey(t * 1000).slice(5);
}
function formatHourMinute(e) {
  const t = secParts(e);
  if (t) {
    return `${pad2(t.hour)}:${pad2(t.minute)}`;
  }
  return "—";
}
function weekdayLabel(e) {
  const t = secParts(e);
  if (t) {
    return WEEKDAY_NAMES[t.weekday] ?? "";
  }
  return "";
}
function recoveryLabel(e) {
  const t = toNumber(e?.dur) ?? 0;
  if (e?.openEnd) {
    if (t > 0) {
      return `${formatDurationHMS(t)}·未恢复`;
    }
    return "未恢复";
  }
  if (t === 0) {
    return "瞬间";
  }
  return formatDurationHMS(t);
}
function checklistItem(key, t, title, desc, i, actionLabel, l = {}) {
  return {
    key,
    title,
    desc,
    done: t?.done === true,
    doneLabel: l.doneLabel ?? "已完成",
    actionLabel,
    actionType: l.actionType ?? "link",
    href: t?.href || i,
  };
}
function onboardingView(e, t = {}) {
  if (!e || e.phase === "hidden") {
    return {
      mode: "none",
    };
  }
  if (e.phase === "mainline") {
    const o = Number(e.servers?.total) || 0;
    const m = o > 0 && (Number(e.servers?.online) || 0) === 0;
    return {
      mode: "mainline",
      eyebrow: "开始使用",
      title: "接入第一台服务器",
      desc: "在目标服务器上运行一条安装命令，上线后监控数据会自动同步到控制台",
      pendingText: m ? `已添加 ${o} 台服务器，等待 Agent 上线` : "",
      primaryLabel: "添加第一台服务器",
      openDrawer: !m && !!t.hasFirstServerDrawer,
      primaryHref: "/admin/servers/add",
      sshHref: "/admin/servers/add?mode=ssh",
    };
  }
  if (e.phase === "celebrate") {
    const o = e.firstOnlineNode;
    return {
      mode: "celebrate",
      nodeName: o?.name ? String(o.name) : "服务器",
      nodeHref: o?.sid ? `/stats/${encodeURIComponent(String(o.sid))}/` : "/",
      pendingCount: Number(e.pendingCount) || 0,
    };
  }
  const pendingCount = Number(e.pendingCount) || 0;
  if (e.phase !== "checklist" || pendingCount <= 0) {
    return {
      mode: "none",
    };
  }
  const s = e.items || {};
  return {
    mode: "checklist",
    expanded: t.guideIntent === "checklist",
    pendingCount,
    groups: {
      basic: [
        checklistItem(
          "billing",
          s.billing,
          "填写到期时间与价格",
          "记下到期日和费用，到期前自动提醒，控制台会算出每月费用和续费日历",
          "/admin/servers",
          "去填写",
        ),
        checklistItem(
          "notification",
          s.notification,
          "配置通知渠道",
          "接入 Telegram、邮件或 Webhook，节点掉线或即将到期时及时通知",
          "/admin/notification?guide=notification#tasks",
          "去配置",
        ),
        checklistItem(
          "backup",
          s.backup,
          "开启自动备份",
          "默认不会自动备份，建一个定时任务，每天自动备份一次数据库",
          "/admin/scheduled-tasks?type=database_backup&open=1",
          "去开启",
        ),
        checklistItem(
          "twoFactor",
          s.twoFactor,
          "开启两步验证",
          "新设备登录和查看 SSH 密码时增加二次确认，降低密码泄露风险",
          "/admin/security-settings?sf-enable=totp&guide=2fa#totp",
          s.twoFactor?.preferredMethod === "telegram" ? "开启 Telegram 确认" : "去开启",
        ),
        checklistItem(
          "networkQuality",
          s.networkQuality,
          "查看网络质量",
          "查看三网延迟与丢包变化，快速分辨节点线路表现",
          "/network-quality",
          "去查看",
          {
            actionType: "networkQuality",
          },
        ),
      ],
      advanced: [],
    },
  };
}
function failedDeliveryCount(data) {
  const t = (Array.isArray(data?.totalsByStatus) ? data.totalsByStatus : []).find(
    (s) => s?.status === "failed",
  );
  const a = Number(t?.count);
  if (Number.isFinite(a)) {
    return Math.max(0, Math.floor(a));
  }
  return 0;
}
function BriefCards({
  cost,
  deliveryStats,
  idle,
  disk,
  versions,
  latestVersion,
  latestVersionState,
  onOpenDrawer,
}) {
  const u = useEmerge(cost.loading);
  const d = useEmerge(deliveryStats.loading);
  const f = useEmerge(idle.loading);
  const g = useEmerge(disk.loading);
  const y = useEmerge(versions.loading);
  const M = Math.floor(Date.now() / 1000);
  const E = cost.data ? expiringWithin30d(cost.data.nodes, M) : [];
  const w = deliveryStats.data ? failedDeliveryCount(deliveryStats.data) : 0;
  const noChannel = deliveryStats.data?.channelReady === false;
  const unsent = Math.max(0, Number(deliveryStats.data?.unsentEvents) || 0); // 当时没有可用渠道，一个地方都没发到的
  const $ = [
    {
      detail: "expirations",
      title: "节点到期",
      sub: "未来 30 天",
      value: cost.error
          ? "节点到期读取失败"
          : E.length > 0
            ? `${E.length} 台节点到期`
            : "无节点到期",
      tone: cost.error || E.length > 0 ? "warning" : "neutral",
      loading: cost.loading,
      emerging: u,
    },
    {
      detail: "deliveries",
      title: "告警投递",
      sub: "最近 24 小时",
      value: deliveryStats.error
        ? "通知投递读取失败"
        : w > 0
          ? `${w} 次投递失败`
          : noChannel
            ? "没有可用的通知渠道"
            : unsent > 0
              ? `${unsent} 条没有发出去`
              : "无投递失败",
      tone: w > 0 ? "danger" : deliveryStats.error || noChannel || unsent > 0 ? "warning" : "neutral",
      loading: deliveryStats.loading,
      emerging: d,
    },
  ];
  const A = Math.max(0, Number(idle.data?.total) || 0);
  const T = Math.max(0, Number(idle.data?.ignoredCount) || 0);
  const meta = idle.error
      ? idle.error
      : T > 0
        ? `近 30 天低负载 · 已忽略 ${T} 台`
        : A > 0
          ? "近 30 天双低负载"
          : "未发现持续低负载";
  const L = sortDiskForecast(disk.data?.items);
  const p = L.find((v) => v.state === "forecast" && Number.isFinite(Number(v.daysToFull)));
  let c = "—";
  let C = "近期无风险";
  let O = "neutral";
  if (disk.error) {
    C = disk.error;
    O = "warning";
  } else if (p) {
    const v = Math.max(0, Math.round(Number(p.daysToFull)));
    c = `${v} 天`;
    C = "最快预计写满";
    O = v <= 14 ? "danger" : v <= 30 ? "warning" : "neutral";
  } else {
    if (L.some((v) => v.state === "stale")) {
      C = "数据过期";
      O = "warning";
    } else if (L.some((v) => v.state === "accumulating") || disk.data?.state === "accumulating") {
      C = "数据积累中";
      O = "muted";
    }
  }
  const I = Array.isArray(versions.data?.buckets) ? versions.data.buckets : [];
  const h = Math.max(0, Number(versions.data?.unknownCount) || 0);
  const N = outdatedCount(versions.data, latestVersion);
  const P = unknownVersionCount(versions.data);
  let R = "—";
  let D = "尚未识别 Agent 版本";
  let W = "muted";
  if (versions.error) {
    D = versions.error;
    W = "warning";
  } else if (I.length > 0) {
    R = `${I.length} 个版本`;
    D =
      N === null
        ? latestVersionState === "loading"
          ? "核对最新版中"
          : "最新版未知"
        : P > 0
          ? `${N} 台落后 · ${P} 台未核对`
          : `${N} 台落后`;
    W = N !== null && N > 0 ? "warning" : "neutral";
  } else if (h > 0) {
    R = "未知版本";
    D = `${h} 台`;
  }
  const J = [
    {
      block: "idle",
      detail: "idle",
      drawer: "idle",
      icon: "hourglass",
      label: "疑似闲置",
      loading: idle.loading,
      emerging: f,
      value: idle.error ? "—" : String(A),
      meta,
      tone: A > 0 ? "warning" : "neutral",
      stateAttr: !idle.loading && A === 0 ? "empty" : "ready",
    },
    {
      block: "disk-forecast",
      detail: "diskForecast",
      drawer: "disk",
      icon: "disk",
      label: "硬盘容量",
      loading: disk.loading,
      emerging: g,
      value: c,
      meta: C,
      tone: O,
    },
    {
      block: "versions",
      detail: "versions",
      drawer: "versions",
      icon: "package",
      label: "Agent 版本",
      loading: versions.loading,
      emerging: y,
      value: R,
      meta: D,
      tone: W,
    },
  ];
  return (
    <div className="admin-stat-grid" data-dashboard-region="brief">
      <article
        className="admin-stat-card glass-card justify-between"
        data-dashboard-block="recentItems"
        aria-busy={cost.loading || deliveryStats.loading || undefined}
      >
        <div className="admin-stat-card-top">
          <span className="admin-stat-card-label">
            <I_1 name="bell" size="sm" tone="muted" />
            <span>近期事项</span>
          </span>
          <I_1 name="arrow-up-right" size="sm" tone="muted" className="admin-stat-card-arrow" />
        </div>
        <div className="flex flex-col gap-1.5">
          {$.map((v) => (
            <button
              type="button"
              className="surface-tile hover:bg-theme-hover flex items-center justify-between gap-2 w-full px-2.5 py-1.5 border-0 cursor-pointer text-left transition-colors"
              data-dashboard-detail={v.detail}
              onClick={() =>
                onOpenDrawer({
                  kind: v.detail,
                })
              }
              key={v.detail}
            >
              <span className="flex flex-col min-w-0">
                <strong className="text-xs font-semibold text-theme-main leading-tight">{v.title}</strong>
                <small className="text-11 text-theme-tertiary leading-tight">{v.sub}</small>
              </span>
              {v.loading ? (
                <span className="ds-skel-inline dash-brief-row-skel" aria-hidden="true" />
              ) : (
                <span
                  className={`dash-tone text-xs font-semibold whitespace-nowrap tabular-nums text-theme-main${v.emerging ? " ds-value-emerge" : ""}`}
                  data-tone={v.tone}
                >
                  {v.value}
                </span>
              )}
            </button>
          ))}
        </div>
      </article>
      {J.map((v) => (
        <button
          type="button"
          className="admin-stat-card glass-card is-interactive justify-between"
          data-dashboard-block={v.block}
          data-dashboard-detail={v.detail}
          data-state={v.stateAttr}
          data-tone={v.tone === "muted" ? "neutral" : v.tone}
          aria-busy={v.loading || undefined}
          onClick={() =>
            onOpenDrawer({
              kind: v.drawer,
            })
          }
          key={v.block}
        >
          <span className="admin-stat-card-top w-full">
            <span className="admin-stat-card-label">
              <I_1 name={v.icon} size="sm" tone="muted" />
              <span>{v.label}</span>
            </span>
            <I_1 name="arrow-up-right" size="sm" tone="muted" className="admin-stat-card-arrow" />
          </span>
          <span className="flex flex-col gap-1 min-w-0 w-full">
            {v.loading ? (
              <>
                <span className="admin-stat-card-value">
                  <span className="ds-skel-inline admin-stat-skel-value" aria-hidden="true" />
                </span>
                <span className="admin-stat-card-meta">
                  <span className="ds-skel-inline admin-stat-skel-meta" aria-hidden="true" />
                </span>
              </>
            ) : (
              <>
                <strong
                  className={`admin-stat-card-value dash-tone${v.emerging ? " ds-value-emerge" : ""}`}
                  data-tone={v.tone}
                >
                  {v.value}
                </strong>
                <span className={`admin-stat-card-meta truncate${v.emerging ? " ds-value-emerge" : ""}`}>
                  {v.meta}
                </span>
              </>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}
function scrollRoot(e) {
  for (let t = e.parentElement; t && t !== document.body; t = t.parentElement) {
    const a = window.getComputedStyle(t).overflowY;
    if (a === "auto" || a === "scroll") {
      return t;
    }
  }
  return null;
}
function useInView(e, t = false, rootMargin = "200px 0px") {
  const [s, i] = useState(t);
  useEffect(() => {
    if (s) {
      return;
    }
    const e_current = e.current;
    if (!e_current || typeof IntersectionObserver === "undefined") {
      i(true);
      return;
    }
    const l = new IntersectionObserver(
      (o) => {
        if (o.some((m) => m.isIntersecting)) {
          i(true);
          l.disconnect();
        }
      },
      {
        root: scrollRoot(e_current),
        rootMargin,
      },
    );
    l.observe(e_current);
    return () => l.disconnect();
  }, [s, e, rootMargin]);
  return [s, () => i(true)];
}
function LinkButton({ variant = "default", icon, trailingIcon, className = "", children, ...rest }) {
  return (
    <a
      className={`ds-button${className ? ` ${className}` : ""}`}
      data-size="sm"
      data-variant={variant === "default" ? undefined : variant}
      {...rest}
    >
      {icon ? <I_1 name={icon} size="sm" /> : null}
      <span>{children}</span>
      {trailingIcon ? <I_1 name={trailingIcon} size="sm" /> : null}
    </a>
  );
}
function Segmented({ value, options, ariaLabel, itemAttr, groupAttr, onChange }) {
  const l = useRef(null);
  const indicator = useGlideIndicator({
    hostRef: l,
    activeSelector: 'button[aria-pressed="true"]',
    deps: [value, options.length],
  });
  return (
    <div
      ref={l}
      className="ds-segmented ds-glide-host"
      data-size="sm"
      data-glide-ready={indicator.ready ? "true" : undefined}
      role="group"
      aria-label={ariaLabel}
      {...(groupAttr
        ? {
            [groupAttr]: "true",
          }
        : {})}
    >
      <GlideIndicator variant="segment" indicator={indicator} />
      {options.map((m) =>
        u_1(
          "button",
          {
            type: "button",
            [itemAttr]: m.value,
            "aria-pressed": value === m.value,
            onClick: () => onChange(m.value),
            children: m.label,
          },
          m.value,
        ),
      )}
    </div>
  );
}
const SKELETON_CARDS = [
  {
    key: "overview",
    primary: true,
    hasMeta: true,
  },
  {
    key: "offline",
    label: "当前离线",
    primary: false,
    hasMeta: true,
  },
  {
    key: "downtime",
    label: "累计离线",
    primary: false,
    hasMeta: false,
  },
  {
    key: "reboots",
    label: "重启次数",
    primary: false,
    hasMeta: false,
  },
  {
    key: "flapping",
    label: "抖动主机",
    primary: false,
    hasMeta: false,
  },
];
const SKELETON_DISK_ROWS = [
  {
    hostWidth: "68%",
    trackWidth: "94%",
  },
  {
    hostWidth: "56%",
    trackWidth: "88%",
  },
  {
    hostWidth: "74%",
    trackWidth: "92%",
  },
  {
    hostWidth: "62%",
    trackWidth: "86%",
  },
];
function OverviewPanel({ range = "7d", deferred = false }) {
  const a = `${range === "7d" ? "7 天" : range === "90d" ? "90 天" : "30 天"}全局概览`;
  return (
    <div
      className="flex flex-col gap-3"
      data-timeline-loading="true"
      data-timeline-deferred={deferred ? "true" : undefined}
      aria-busy="true"
    >
      <div className="dash-tl-summary">
        {SKELETON_CARDS.map((s) => (
          <div
            className={`surface-tile px-3 py-2.5 flex flex-col gap-0.5 min-w-0${s.primary ? " dash-tl-sum-primary" : ""}`}
            key={s.key}
          >
            <span className="text-11 font-medium text-theme-secondary">{s.primary ? a : s.label}</span>
            <span className="ds-skel-inline dash-tl-sum-val" aria-hidden="true" />
            {s.hasMeta ? <span className="ds-skel-inline dash-tl-sum-meta" aria-hidden="true" /> : null}
          </div>
        ))}
      </div>
      <div className="dash-tl-info flex items-center px-3 py-2 rounded-md" aria-hidden="true">
        <span className="ds-skel-inline dash-tl-info-skel" />
      </div>
      <div className="dash-tl-viewport" data-scroll-state="locked" aria-hidden="true">
        <div className="dash-tl-matrix">
          <div className="dash-tl-head-row">
            <div className="dash-tl-corner">主机</div>
            <div className="dash-tl-timehead">
              <div className="dash-tl-skel-ticks">
                <span className="ds-skel-inline dash-tl-tick-skel" data-shape="pill" />
                <span className="ds-skel-inline dash-tl-tick-skel" data-shape="pill" />
                <span className="ds-skel-inline dash-tl-tick-skel" data-shape="pill" />
                <span className="ds-skel-inline dash-tl-tick-skel" data-shape="pill" />
              </div>
            </div>
          </div>
          <div>
            {SKELETON_DISK_ROWS.map((s, i) => (
              <div className="dash-tl-skel-row" key={i}>
                <div className="dash-tl-skel-host">
                  <span
                    className="ds-skel-inline dash-tl-host-skel"
                    style={{
                      width: s.hostWidth,
                    }}
                  />
                </div>
                <div className="dash-tl-skel-track-cell">
                  <span
                    className="ds-skel-inline dash-tl-track-skel"
                    style={{
                      width: s.trackWidth,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
function isOnboardingState(e) {
  if (!e || typeof e !== "object") {
    return false;
  }
  const e_phase = e.phase;
  return e_phase === "hidden" || e_phase === "mainline" || e_phase === "celebrate" || e_phase === "checklist";
}
function applyOnboardingPhase(e) {
  if (!(!e || e.cached || !isOnboardingState(e))) {
    if (e.phase === "hidden") {
      if (e.reason) {
        dismissOnboarding(e.reason);
      }
      return;
    }
    clearOnboardingDismiss();
  }
}
function GuideBanner({ banner, label, left, actions, children }) {
  return (
    <section className="glass-card px-4 py-3.5" data-guide-banner={banner} aria-label={label}>
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="min-w-0 flex-[1_1_16rem]">{left}</div>
        <div className="flex items-center flex-wrap gap-2 max-w-full">{actions}</div>
      </div>
      {children}
    </section>
  );
}
function OnboardingSection({
  demoMode,
  serverTotal = null,
  initialStatus,
  initialBanner,
  hasFirstServerDrawer,
  onOpenFirstServerDrawer,
  onStatusChange,
  onVisibilityChange,
}) {
  const [m] = useState(() => {
    if (typeof location !== "undefined") {
      return new URLSearchParams(location.search).get("guide");
    }
    return null;
  });
  const [u, d] = useState(() => {
    if (initialStatus) {
      return initialStatus;
    }
    if (!initialBanner) {
      const reason = readOnboardingDismissed(demoMode, serverTotal);
      if (reason) {
        return {
          phase: "hidden",
          reason,
          cached: true,
        };
      }
    }
    return null;
  });
  const [f, g] = useState(false);
  const [y, M] = useState(
    () => m === "checklist" || (initialBanner?.mode === "checklist" && initialBanner.expanded),
  );
  const E = useAsyncAction();
  const S = useRef(false);
  const w = useRef(u);
  w.current = u;
  useEffect(() => {
    if (m !== "checklist" || typeof location === "undefined" || typeof history === "undefined") {
      return;
    }
    const c = new URL(location.href);
    if (c.searchParams.get("guide") === "checklist") {
      c.searchParams.delete("guide");
      history.replaceState(null, "", `${c.pathname}${c.search}${c.hash}`);
    }
  }, [m]);
  useEffect(() => {
    applyOnboardingPhase(u);
  }, [u]);
  useEffect(() => {
    if (serverTotal === 0 && u?.cached && (u.reason === "existingInstance" || u.reason === "completed")) {
      clearOnboardingDismiss();
      d(null);
    }
  }, [serverTotal, u]);
  const $ = useQuery((c) => fetchOnboarding(c), [], {
    enabled: !demoMode && !initialStatus && !initialBanner && !u,
  });
  useEffect(() => {
    if (isOnboardingState($.data)) {
      d($.data);
      onStatusChange?.($.data);
    }
  }, [$.data, onStatusChange]);
  useEffect(() => {
    const c = (C) => {
      const C_detail = C.detail;
      if (C_detail && typeof C_detail === "object") {
        C_detail.promise = Promise.resolve(w.current);
      }
    };
    document.addEventListener("nodelux:onboarding:query", c);
    return () => document.removeEventListener("nodelux:onboarding:query", c);
  }, []);
  const b = useMemo(() => {
    if (demoMode || f) {
      return {
        mode: "none",
      };
    }
    if (u) {
      return onboardingView(u, {
        hasFirstServerDrawer,
        guideIntent: m,
      });
    }
    return (
      initialBanner ?? {
        mode: "none",
      }
    );
  }, [demoMode, f, u, initialBanner, hasFirstServerDrawer, m]);
  const A = b.mode !== "none";
  useEffect(() => {
    onVisibilityChange?.(A);
  }, [A, onVisibilityChange]);
  useEffect(() => {
    if (b.mode === "mainline") {
      try {
        if (sessionStorage.getItem(ONBOARDING_START_SENT_KEY) === "1") {
          return;
        }
        sessionStorage.setItem(ONBOARDING_START_SENT_KEY, "1");
      } catch {}
      postOnboardingAction("start").catch(() => null);
    }
  }, [b.mode]);
  useEffect(() => {
    if (!(!u || u.phase !== "checklist" || S.current)) {
      if ((u.pendingCount ?? 0) === 0) {
        S.current = true;
        postOnboardingAction("complete").catch(() => null);
      }
    }
  }, [u]);
  const T = useCallback(
    async (c, C = {}) => {
      await E.run(
        async () => {
          const O = await postOnboardingAction(c);
          const I = isOnboardingState(O) ? O : null;
          if (I) {
            d(I);
            onStatusChange?.(I);
          } else if (c === "dismiss") {
            const N = {
              phase: "hidden",
              reason: "dismissed",
            };
            d(N);
            onStatusChange?.(N);
          } else if (c === "pause") {
            const N = {
              phase: "hidden",
              reason: "paused",
              suppress: w.current?.suppress,
            };
            d(N);
            onStatusChange?.(N);
          }
          if (c === "dismiss") {
            dismissOnboarding("dismissed");
          }
          const h = I?.pendingCount ?? C.celebratePendingHint ?? 0;
          if (C.expandChecklist) {
            if (h <= 0) {
              g(true);
              n("基础配置已全部完成", "success");
            } else {
              M(true);
            }
          } else if (C.collapseChecklist) {
            if (I?.phase === "checklist" && h > 0) {
              M(false);
              n("已收起至控制台顶部，随时可点「接下来可以做」按需配置", "info");
            } else {
              g(true);
              if (h > 0) {
                n("已收起至控制台顶部，随时可点「接下来可以做」按需配置", "info");
              }
            }
          } else if (C.hideAfter) {
            g(true);
          }
          if (C.toast) {
            n(C.toast, "info");
          }
        },
        {
          action: "更新引导状态",
          method: "POST",
        },
      );
    },
    [E, onStatusChange],
  );
  useEffect(() => {
    if (b.mode === "none") {
      return;
    }
    const c = (C) => {
      if (!(
        C.key !== "Escape" ||
        C.defaultPrevented ||
        document.querySelector(
          '.admin-drawer[data-open="true"], .ds-dialog, .ds-dialog-backdrop, .ds-dialog-open',
        )
      )) {
        if (b.mode === "mainline") {
          C.preventDefault();
          T("pause", {
            hideAfter: true,
            toast: "已暂停指引，24 小时后自动恢复",
          });
        } else if (b.mode === "celebrate") {
          C.preventDefault();
          T("celebrate", {
            collapseChecklist: true,
            celebratePendingHint: b.pendingCount,
          });
        } else if (b.mode === "checklist" && y) {
          C.preventDefault();
          M(false);
        }
      }
    };
    document.addEventListener("keydown", c);
    return () => document.removeEventListener("keydown", c);
  }, [b, y, T]);
  if (b.mode === "none") {
    return null;
  }
  const E_busy = E.busy;
  const L = () =>
    void T("dismiss", {
      hideAfter: true,
      toast: "已关闭新手指引，可在「系统设置 → 常规设置」重新开启",
    });
  function p(c) {
    return (
      <div
        className={`surface-tile flex items-start gap-2.5 px-3 py-2.5${c.done ? " opacity-75" : ""}`}
        data-guide-item={c.key}
        key={c.key}
      >
        <span className={`dash-guide-check${c.done ? " is-done" : ""}`} aria-hidden="true">
          {c.done ? <I_1 name="confirm" size="xs" tone="success" /> : null}
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-13 font-semibold text-theme-main leading-snug">{c.title}</div>
          <div className="mt-0.5 text-xs text-theme-secondary leading-snug">{c.desc}</div>
        </div>
        <div className="shrink-0 self-center">
          {c.done && c.doneLabel ? (
            <Badge tone="success">{c.doneLabel}</Badge>
          ) : c.actionType === "networkQuality" ? (
            <LinkButton
              href={c.href}
              data-guide-action="network-quality"
              onClick={() =>
                void postOnboardingAction("viewNetworkQuality", {
                  keepalive: true,
                }).catch(() => null)
              }
            >
              {c.actionLabel}
            </LinkButton>
          ) : (
            <LinkButton href={c.href}>{c.actionLabel}</LinkButton>
          )}
        </div>
      </div>
    );
  }
  if (b.mode === "mainline") {
    return (
      <GuideBanner
        banner="mainline"
        label="新手接入引导"
        left={
          <div className="flex flex-col gap-1">
            <div className="flex items-center flex-wrap gap-2">
              <Badge tone={b.pendingText ? "warning" : "accent"} dot>
                {b.eyebrow}
              </Badge>
              <h2 className="m-0 text-sm font-semibold text-theme-main">{b.title}</h2>
              {b.pendingText ? <Badge tone="warning">{b.pendingText}</Badge> : null}
            </div>
            <p className="m-0 text-xs text-theme-secondary">{b.desc}</p>
          </div>
        }
        actions={
          <>
            <LinkButton variant="ghost" icon="terminal" href={b.sshHref}>
              通过 SSH 代装
            </LinkButton>
            <Button size="sm" variant="ghost" disabled={E_busy} data-guide-action="dismiss" onClick={L}>
              跳过指引
            </Button>
            {b.openDrawer ? (
              <Button
                size="sm"
                variant="primary"
                icon="add"
                data-guide-action="open-drawer"
                onClick={onOpenFirstServerDrawer}
              >
                {b.primaryLabel}
              </Button>
            ) : (
              <LinkButton variant="primary" icon="add" href={b.primaryHref}>
                {b.primaryLabel}
              </LinkButton>
            )}
            <IconButton
              icon="close"
              label="暂停 24 小时"
              disabled={E_busy}
              data-guide-action="pause"
              onClick={() =>
                void T("pause", {
                  hideAfter: true,
                  toast: "已暂停指引，24 小时后自动恢复",
                })
              }
            />
          </>
        }
      />
    );
  }
  if (b.mode === "celebrate") {
    return (
      <GuideBanner
        banner="celebrate"
        label="首台服务器已上线"
        left={
          <div className="flex flex-col gap-1">
            <div className="flex items-center flex-wrap gap-2">
              <Badge tone="success" dot>
                已跑通
              </Badge>
              <h2 className="m-0 text-sm font-semibold text-theme-main">第一台服务器已上线</h2>
              <Badge tone="neutral" dot>
                {b.nodeName}
                {" · 在线"}
              </Badge>
            </div>
            <p className="m-0 text-xs text-theme-secondary">
              {b.nodeName}
              {" 正在上报 CPU、内存与流量，可以直接查看实时数据。其余配置按需完成即可"}
            </p>
          </div>
        }
        actions={
          <>
            <Button
              size="sm"
              disabled={E_busy}
              data-guide-action="celebrate-checklist"
              onClick={() =>
                void T("celebrate", {
                  expandChecklist: true,
                  celebratePendingHint: b.pendingCount,
                })
              }
            >
              看看接下来可以做
            </Button>
            <LinkButton
              variant="primary"
              href={b.nodeHref}
              data-guide-action="celebrate-view-node"
              onClick={() =>
                void postOnboardingAction("celebrate", {
                  keepalive: true,
                }).catch(() => null)
              }
            >
              查看节点实时数据
            </LinkButton>
            <IconButton
              icon="close"
              label="收起"
              disabled={E_busy}
              data-guide-action="celebrate-close"
              onClick={() =>
                void T("celebrate", {
                  collapseChecklist: true,
                  celebratePendingHint: b.pendingCount,
                })
              }
            />
          </>
        }
      />
    );
  }
  return (
    <GuideBanner
      banner="checklist"
      label="可选配置清单"
      left={
        <div className="flex items-center flex-wrap gap-2">
          <I_1 name="checklist" size="base" tone="accent" />
          <h2 className="m-0 text-sm font-semibold text-theme-main">接下来可以做</h2>
          <Badge tone="accent">
            {b.pendingCount}
            {" 项待配置"}
          </Badge>
          <span className="text-xs text-theme-secondary">以下为可选配置，按需完成即可</span>
        </div>
      }
      actions={
        <>
          <Button size="sm" variant="ghost" disabled={E_busy} data-guide-action="dismiss" onClick={L}>
            不再显示
          </Button>
          <Button
            size="sm"
            icon={y ? "collapse" : "expand"}
            aria-expanded={y}
            data-guide-action="toggle"
            onClick={() => M((c) => !c)}
          >
            {y ? "收起" : "展开清单"}
          </Button>
        </>
      }
    >
      {y ? (
        <div className="mt-3.5 pt-3.5 border-t border-theme-light flex flex-col gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">{b.groups.basic.map(p)}</div>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={E_busy} data-guide-action="dismiss" onClick={L}>
              不再显示
            </Button>
            <Button size="sm" variant="ghost" data-guide-action="collapse" onClick={() => M(false)}>
              收起
            </Button>
          </div>
        </div>
      ) : null}
    </GuideBanner>
  );
}
const PULSE_LABELS = ["在线", "离线", "异常", "总数"];
function PulseCard({ pulse, loading = false, hideEmpty = false, onRefreshAll, refreshing = false, error, onRetry }) {
  const r = !pulse && loading;
  const l = useEmerge(r);
  if (r) {
    if (hideEmpty) {
      return null;
    }
    return (
      <section
        className="glass-card px-4 py-3.5 flex flex-col gap-3"
        aria-label="节点状态统计"
        data-pulse-loading="true"
        aria-busy="true"
      >
        <div className="flex items-center justify-between flex-wrap gap-2.5">
          <div className="inline-flex items-center flex-wrap gap-2">
            <I_1 name="heartbeat" size="base" tone="accent" />
            <span className="text-sm font-semibold text-theme-main">节点状态</span>
            <span className="ds-skel-inline dash-pulse-badge-skel" data-shape="pill" aria-hidden="true" />
          </div>
          <div className="flex items-center gap-1.5">
            {onRefreshAll ? (
              <Button size="sm" variant="ghost" icon="refresh" disabled aria-label="刷新控制台数据">
                刷新
              </Button>
            ) : null}
            <LinkButton href="/admin/servers" trailingIcon="arrow-up-right">
              服务器管理
            </LinkButton>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {PULSE_LABELS.map((d) => (
            <div
              className="dash-pulse-cell surface-tile flex items-center justify-between gap-2 px-3.5 py-2.5"
              key={d}
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-theme-secondary">
                <span className="admin-dot" data-tone="muted" aria-hidden="true" />
                <span>{d}</span>
              </span>
              <span className="ds-skel-inline dash-pulse-val-skel" aria-hidden="true" />
            </div>
          ))}
        </div>
      </section>
    );
  }
  // 没读到就说没读到，不能说成「暂无服务器」
  if (error && !hideEmpty && !(pulse?.total > 0)) {
    return (
      <section className="glass-card p-4" aria-label="节点状态" data-pulse-error="true">
        <R error={error} fallbackTitle="节点状态读取失败" onRetry={onRetry} size="compact" />
      </section>
    );
  }
  if (!pulse || pulse.total === 0) {
    if (hideEmpty) {
      return null;
    }
    return (
      <section
        className="glass-card p-4 flex items-center justify-between flex-wrap gap-3"
        aria-label="节点状态"
        data-pulse-empty="true"
      >
        <div className="flex flex-col gap-1">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-theme-main">
            <I_1 name="server" size="base" tone="muted" />
            <span>暂无服务器</span>
          </div>
          <p className="m-0 text-xs text-theme-secondary">
            在要监控的服务器上运行一条安装命令，接入后会实时汇总节点状态
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LinkButton variant="ghost" icon="terminal" href="/admin/servers/add?mode=ssh">
            SSH 代装
          </LinkButton>
          <LinkButton variant="primary" icon="add" href="/admin/servers/add">
            添加服务器
          </LinkButton>
        </div>
      </section>
    );
  }
  const o = pulse.statsPending === true;
  const m = o
    ? {
        tone: "accent",
        text: `状态同步中（启用 ${pulse.enabled} 台）`,
      }
    : pulse.enabled <= 0
      ? {
          tone: "neutral",
          text: "无启用节点",
        }
      : pulse.offline > 0
        ? {
            tone: "danger",
            text: `${pulse.offline} 台离线`,
          }
        : {
            tone: "success",
            text: "启用节点全部在线",
          };
  const u = [
    {
      label: "在线",
      value: o ? "—" : pulse.online,
      tone: !o && pulse.online > 0 ? "success" : "muted",
      href: serverListQuery({
        online: "online",
      }),
    },
    {
      label: "离线",
      value: o ? "—" : pulse.offline,
      tone: !o && pulse.offline > 0 ? "danger" : "muted",
      href: serverListQuery({
        online: "offline",
      }),
    },
    {
      label: "异常",
      value: pulse.abnormal,
      tone: pulse.abnormal > 0 ? "warning" : "muted",
    },
    {
      label: "总数",
      value: pulse.total,
      tone: "neutral",
      href: serverListQuery(),
    },
  ];
  return (
    <section
      className="glass-card px-4 py-3.5 flex flex-col gap-3"
      aria-label="节点状态统计"
      data-pulse-pending={o ? "true" : "false"}
    >
      <div className="flex items-center justify-between flex-wrap gap-2.5">
        <div className="inline-flex items-center flex-wrap gap-2">
          <I_1 name="heartbeat" size="base" tone="accent" />
          <span className="text-sm font-semibold text-theme-main">节点状态</span>
          <Badge tone={m.tone} dot className={l ? "ds-value-emerge" : undefined}>
            {m.text}
          </Badge>
          <StateNote
            note={error ? "failed" : null}
            subject="节点状态"
            failedText={staleText(error)}
            onRetry={onRetry}
          />
        </div>
        <div className="flex items-center gap-1.5">
          {onRefreshAll ? (
            <Button
              size="sm"
              variant="ghost"
              icon="refresh"
              disabled={refreshing}
              aria-label="刷新控制台数据"
              tooltip="刷新全部区块"
              onClick={onRefreshAll}
            >
              刷新
            </Button>
          ) : null}
          <LinkButton href="/admin/servers" trailingIcon="arrow-up-right">
            服务器管理
          </LinkButton>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5" role="group" aria-label="节点数量汇总">
        {u.map((d) => {
          const className =
            "dash-pulse-cell surface-tile flex items-baseline justify-between gap-2 px-3.5 py-2.5 no-underline transition-colors";
          const children = (
            <>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-theme-secondary">
                <span className="admin-dot" data-tone={d.tone} aria-hidden="true" />
                <span>{d.label}</span>
              </span>
              <strong
                className={`dash-pulse-val dash-tone text-2xl font-semibold leading-tight tabular-nums text-theme-main${l ? " ds-value-emerge" : ""}`}
                data-tone={d.tone}
              >
                {d.value}
              </strong>
            </>
          );
          if (d.href) {
            return (
              <a className={`${className} hover:bg-theme-hover`} href={d.href} key={d.label}>
                {children}
              </a>
            );
          }
          return (
            <div className={className} key={d.label}>
              {children}
            </div>
          );
        })}
      </div>
    </section>
  );
}
const WEEKDAY_SHORT = ["一", "二", "三", "四", "五", "六", "日"];
function CostCalendar({ refreshToken, onOpenDayDrawer }) {
  const s = useRef(null);
  const [i] = useInView(s);
  const [r, l] = useState("");
  const [o, m] = useState(null);
  const u = useQuery(async (h) => (await fetchCostCalendar(h))?.renewalCalendar ?? null, [refreshToken], {
    enabled: i,
  });
  useEffect(() => subscribeDashboardChanges((h) => h.key.startsWith("cost") && u.reload()), [u.reload]);
  const f = !i || (u.loading && !u.data);
  const g = useEmerge(f);
  const y = useMemo(() => B.monthKey(Date.now()), []);
  const M = firstWeekdayOffset(y);
  const E = daysInMonth(y);
  const S = u.data ?? null;
  const w = useMemo(() => (S?.months || []).map((h) => h.month).filter(Boolean), [S]);
  const month = useMemo(() => {
    if (r && w.includes(r)) {
      return r;
    }
    const h = S?.today ? S.today.slice(0, 7) : w[0] || "";
    if (w.includes(h)) {
      return h;
    }
    return w[0] || h;
  }, [r, w, S]);
  const b = w.indexOf(month);
  const A = b > 0 ? w[b - 1] : "";
  const T = b >= 0 && b < w.length - 1 ? w[b + 1] : "";
  const _ = useMemo(
    () =>
      (S?.months || []).find((h) => h.month === month) || {
        month,
        days: [],
      },
    [S, month],
  );
  const L = useMemo(() => {
    const map = new Map();
    for (const N of _.days || []) {
      if (N?.date) {
        map.set(N.date, N);
      }
    }
    return map;
  }, [_]);
  const p = useMemo(() => {
    let totalEvents = 0;
    let totalCny = 0;
    let hasMissingFx = false;
    for (const R of S?.months || []) {
      for (const D of R.days || []) {
        if (D.count > 0) {
          totalEvents += D.count;
        }
        if (D.reference_cny !== null && Number.isFinite(Number(D.reference_cny))) {
          totalCny += Number(D.reference_cny);
        }
        if (Number(D.missing_fx_count) > 0) {
          hasMissingFx = true;
        }
      }
    }
    return {
      totalEvents,
      totalCny,
      hasMissingFx,
    };
  }, [S]);
  const c = o ? (L.get(o) ?? null) : null;
  const C = month ? daysInMonth(month) : 30;
  const O = month ? firstWeekdayOffset(month) : 0;
  const I = (h) => {
    if (h) {
      l(h);
      m(null);
    }
  };
  return (
    <div ref={s} data-dashboard-block="renewalCalendar" data-dashboard-region="renewal-calendar">
      <Card
        title="续费日历"
        subtitle="未来 360 天续费现金流（参考）"
        icon="calendar-dollar"
        className="h-full flex flex-col"
        actions={
          f ? (
            <span className="ds-skel-inline dash-cal-overview-skel" data-shape="pill" aria-hidden="true" />
          ) : S && p.totalEvents > 0 ? (
            <Badge tone="accent" className={g ? "ds-value-emerge" : undefined}>
              {"360 天 "}
              {p.totalEvents}
              {" 笔 · ¥"}
              {gapLabel(p.totalCny, p.hasMissingFx)}
            </Badge>
          ) : (
            <span className="dash-cal-overview-empty" aria-hidden="true" />
          )
        }
      >
        {f ? (
          <div className="flex flex-col gap-2.5" data-calendar-loading="true" aria-busy="true">
            <div className="flex items-center justify-between gap-2">
              <Button size="sm" variant="ghost" icon="previous" disabled aria-label="上个月">
                上个月
              </Button>
              <span className="ds-skel-inline dash-cal-month-skel" aria-hidden="true" />
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-variant="ghost"
                disabled
                aria-label="下个月"
              >
                <span>下个月</span>
                <I_1 name="next" size="sm" />
              </button>
            </div>
            <div
              className="dash-cal-grid text-center text-theme-tertiary text-11 font-medium"
              aria-hidden="true"
            >
              {WEEKDAY_SHORT.map((h) => (
                <span key={h}>{h}</span>
              ))}
            </div>
            <div className="dash-cal-grid">
              {Array.from(
                {
                  length: M,
                },
                (h, N) => (
                  <div className="min-h-11" aria-hidden="true" key={`skel-pad-${N}`} />
                ),
              )}
              {Array.from(
                {
                  length: E,
                },
                (h, N) => (
                  <div className="dash-cal-day" aria-hidden="true" key={`skel-day-${N}`}>
                    <span className="ds-skel-inline dash-cal-day-skel" />
                  </div>
                ),
              )}
            </div>
          </div>
        ) : u.error ? (
          <R
            error={u.error}
            fallbackTitle="续费日历读取失败"
            reason={readErrorMessage(u.error, "续费日历")}
            onRetry={() => {
              invalidateDashboard("cost");
              u.reload();
            }}
            size="compact"
          />
        ) : S ? (
          <div className="flex flex-col gap-2.5" data-month={month}>
            <div className="flex items-center justify-between gap-2">
              <Button
                size="sm"
                variant="ghost"
                icon="previous"
                data-renewal-calendar-prev="true"
                disabled={!A}
                aria-label="上个月"
                onClick={() => I(A)}
              >
                上个月
              </Button>
              <strong
                className={`text-sm font-semibold text-theme-main tabular-nums${g ? " ds-value-emerge" : ""}`}
              >
                {monthLabel(month)}
              </strong>
              <button
                type="button"
                className="ds-button"
                data-size="sm"
                data-variant="ghost"
                data-renewal-calendar-next="true"
                disabled={!T}
                aria-label="下个月"
                onClick={() => I(T)}
              >
                <span>下个月</span>
                <I_1 name="next" size="sm" />
              </button>
            </div>
            <div
              className="dash-cal-grid text-center text-theme-tertiary text-11 font-medium"
              aria-hidden="true"
            >
              {WEEKDAY_SHORT.map((h) => (
                <span key={h}>{h}</span>
              ))}
            </div>
            <div className={`dash-cal-grid${g ? " ds-value-emerge" : ""}`}>
              {Array.from(
                {
                  length: O,
                },
                (h, N) => (
                  <div className="min-h-11" aria-hidden="true" key={`pad-${N}`} />
                ),
              )}
              {Array.from(
                {
                  length: C,
                },
                (h, N) => {
                  const P = N + 1;
                  const R = `${month}-${String(P).padStart(2, "0")}`;
                  const D = L.get(R);
                  const W = S.today === R;
                  const J = o === R;
                  if (!D || D.count <= 0) {
                    return (
                      <div className={`dash-cal-day${W ? " is-today" : ""}`} key={R}>
                        <span className="text-xs font-semibold leading-tight">{P}</span>
                      </div>
                    );
                  }
                  const v = Number(D.missing_fx_count) > 0;
                  const Ee = D.count >= 3 ? "high" : D.count === 2 ? "mid" : "low";
                  const ge = `${monthLabel(month)}${P}日 ${D.count} 台 ${gapLabel(D.reference_cny, v)}`;
                  return (
                    <button
                      type="button"
                      className={`dash-cal-day is-event${W ? " is-today" : ""}${J ? " is-selected" : ""}`}
                      data-date={R}
                      data-heat={Ee}
                      aria-label={ge}
                      aria-pressed={J}
                      data-tooltip={ge}
                      onClick={() => {
                        m(R);
                        onOpenDayDrawer(D);
                      }}
                      key={R}
                    >
                      <span className="text-xs font-semibold leading-tight">{P}</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="dash-cal-dot" data-heat={Ee} aria-hidden="true" />
                        <span className="text-11 font-medium leading-none">{D.count}台</span>
                      </span>
                      <span className="dash-cal-cny">{gapLabel(D.reference_cny, v)}</span>
                    </button>
                  );
                },
              )}
            </div>
            {p.totalEvents === 0 ? (
              <p className="m-0 text-center text-xs text-theme-tertiary">未来 360 天无续费事件</p>
            ) : _.days.length === 0 ? (
              <p className="m-0 text-center text-xs text-theme-tertiary">本月无续费事件</p>
            ) : null}
            {c ? (
              <div
                className="surface-tile px-3 py-2.5 flex flex-col gap-1.5 text-xs"
                data-cal-inline-detail={c.date}
              >
                <div className="flex items-center justify-between gap-2 text-theme-secondary">
                  <strong className="font-semibold text-theme-main">{formatChineseDate(c.date)}</strong>
                  <span>
                    {c.count}
                    {" 台 · "}
                    {c.reference_cny !== null ? "¥" : ""}
                    {gapLabel(c.reference_cny, Number(c.missing_fx_count) > 0)}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  {(c.events || []).slice(0, 3).map((h, N) => (
                    <div
                      className="flex items-center justify-between gap-2"
                      key={`${h.sid || h.name || N}-${N}`}
                    >
                      <span className="text-theme-main min-w-0 truncate">
                        {h.name || "节点"}
                        {h.overdue ? "（过期）" : ""}
                      </span>
                      <span className="text-theme-secondary tabular-nums whitespace-nowrap">
                        {M_1.formatMoney(h.amount, h.currency) || "—"}
                        {h.overdue && h.original_due_sec ? ` · 原到期 ${formatSlashDate(h.original_due_sec)}` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <S_3 kind="empty" title="续费日历暂不可用" size="compact" />
        )}
      </Card>
    </div>
  );
}
const options_1 = [
  {
    value: "traffic_usage",
    label: "流量",
  },
  {
    value: "bandwidth",
    label: "带宽",
  },
  {
    value: "resource",
    label: "资源",
  },
];
const options = [
  {
    value: "7d",
    label: "7天",
  },
  {
    value: "30d",
    label: "30天",
  },
  {
    value: "90d",
    label: "90天",
  },
];
const SKELETON_TREND_BARS = [34, 52, 44, 68, 58, 76, 48, 84, 62, 72, 54, 66];
async function fetchTrendData(e, t, a) {
  if (e === "traffic_usage") {
    return {
      usage: await fetchTrends("traffic_usage", t, a),
    };
  }
  if (e === "bandwidth") {
    return {
      bandwidth: await fetchTrends("traffic", t, a),
    };
  }
  const [load, uptime] = await Promise.all([fetchTrends("load", t, a), fetchTrends("uptime", t, a)]);
  return {
    load,
    uptime,
  };
}
function pointsByDay(e) {
  const map = new Map();
  for (const a of e || []) {
    const s = pointDayKey(a);
    if (s) {
      map.set(s, a);
    }
  }
  return map;
}
function mergeSeries(e, t) {
  const a = pointsByDay(e?.points);
  const s = pointsByDay(t?.points);
  const days = Array.from(new Set([...a.keys(), ...s.keys()])).sort();
  return {
    days,
    cpu: days.map((r) => toNumber(a.get(r)?.cpuPct)),
    mem: days.map((r) => toNumber(a.get(r)?.memPct)),
    uptime: days.map((r) => {
      const l = toNumber(s.get(r)?.rate);
      if (l === null) {
        return null;
      }
      return l * 100;
    }),
  };
}
function hasTrendData(e, t) {
  if (!t) {
    return false;
  }
  if (e === "traffic_usage") {
    return (t.usage?.points || []).some((s) => !!(s && !s.missing && toNumber(s.totalBytes) !== null));
  }
  if (e === "bandwidth") {
    return (t.bandwidth?.points || []).some(
      (s) => toNumber(s?.inBps) !== null || toNumber(s?.outBps) !== null,
    );
  }
  const a = mergeSeries(t.load, t.uptime);
  return [...a.cpu, ...a.mem, ...a.uptime].some((s) => s !== null);
}
function average(e) {
  const t = e.filter((a) => a !== null);
  if (t.length) {
    return t.reduce((acc, item) => acc + item, 0) / t.length;
  }
  return null;
}
function trendView(e, t, a) {
  if (e === "traffic_usage") {
    const r = a?.usage?.points || [];
    const l = r
      .map((d, f) => {
        const g = d && !d.missing ? toNumber(d.totalBytes) : null;
        if (g === null) {
          return null;
        }
        return {
          value: g,
          index: f,
        };
      })
      .filter((d) => d !== null);
    if (!l.length) {
      return [
        {
          label: "区间累计",
          value: "—",
          meta: "",
        },
        {
          label: "日均流量",
          value: "—",
          meta: "",
        },
        {
          label: "最高流量日",
          value: "—",
          meta: "",
        },
      ];
    }
    const o = l.reduce((acc, item) => acc + item.value, 0) / l.length;
    const m = l.reduce((acc, item) => {
      if (item.value > acc.value) {
        return item;
      }
      return acc;
    }, l[0]);
    const u = r.reduce((acc, item) => {
      if (item && !item.missing) {
        return toNumber(item.cumulativeBytes) ?? acc;
      }
      return acc;
    }, 0);
    return [
      {
        label: "区间累计",
        value: formatBytes(u),
        meta: t === "7d" ? "近 7 天" : t === "90d" ? "近 90 天" : "近 30 天",
      },
      {
        label: "日均流量",
        value: formatBytes(o),
        meta: "按有数据的逻辑日",
      },
      {
        label: "最高流量日",
        value: formatBytes(m.value),
        meta: formatDayKey(pointDayKey(r[m.index])),
      },
    ];
  }
  if (e === "bandwidth") {
    const r = a?.bandwidth?.points || [];
    const l = r.reduce((acc, item, index) => {
      const d = toNumber(item?.inBps);
      const f = toNumber(item?.outBps);
      const g = toNumber(item?.totalBps) ?? (d === null && f === null ? null : (d || 0) + (f || 0));
      if (g !== null && (!acc || g > acc.value)) {
        return {
          value: g,
          index,
        };
      }
      return acc;
    }, null);
    return [
      {
        label: "平均入站",
        value: formatRate(average(r.map((o) => toNumber(o?.inBps)))),
        meta: "节点日均速率汇总",
      },
      {
        label: "平均出站",
        value: formatRate(average(r.map((o) => toNumber(o?.outBps)))),
        meta: "节点日均速率汇总",
      },
      {
        label: "最高日均带宽",
        value: l ? formatRate(l.value) : "—",
        meta: l ? formatDayKey(pointDayKey(r[l.index])) : "",
      },
    ];
  }
  const s = mergeSeries(a?.load, a?.uptime);
  const i = a?.uptime?.state;
  return [
    {
      label: "平均 CPU",
      value: formatPercent(average(s.cpu)),
      meta: "全节点日均",
    },
    {
      label: "平均内存",
      value: formatPercent(average(s.mem)),
      meta: "全节点日均",
    },
    {
      label: "平均在线率",
      value: formatPercent(average(s.uptime)),
      meta:
        i === "unavailable" ? "事件量超过安全上限" : i === "accumulating" ? "数据积累中" : "按监控判定窗口",
    },
  ];
}
function trendChartOption(e, t) {
  return (a) => {
    const s = a.color("--chart-text-secondary");
    const i = a.color("--chart-split-line");
    const r = {
      backgroundColor: "transparent",
      animation: !a.reducedMotion,
      animationDuration: 240,
      animationDurationUpdate: 180,
      grid: {
        top: 32,
        left: 8,
        right: 8,
        bottom: 4,
        containLabel: true,
      },
      legend: {
        show: true,
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 10,
        itemGap: 14,
        textStyle: {
          color: s,
          fontSize: 11,
        },
      },
    };
    const l = (y, boundaryGap) => ({
      type: "category",
      ...(boundaryGap !== undefined
        ? {
            boundaryGap,
          }
        : {}),
      data: y,
      axisPointer: {
        show: true,
        lineStyle: {
          color: a.alpha(a.color("--accent-color"), 0.75),
          width: 1.5,
          type: "dashed",
        },
      },
      axisLine: {
        lineStyle: {
          color: a.color("--chart-axis-line"),
        },
      },
      axisTick: {
        show: false,
      },
      axisLabel: {
        color: s,
        fontSize: 11,
        hideOverlap: true,
      },
    });
    const o = (y = {}) => ({
      type: "value",
      axisLine: {
        show: false,
      },
      axisTick: {
        show: false,
      },
      splitLine: {
        lineStyle: {
          color: i,
        },
      },
      ...y,
    });
    const m = (name, M, E) => ({
      name,
      type: "line",
      showSymbol: false,
      data: M,
      ...b_1(a.color(E), a, {
        multi: true,
        width: 1.8,
      }),
    });
    const u = (y, M, E) => (S, w) => {
      if (S >= 0 && S < y) {
        return <CA_1 title={M(S)} rows={E(S).filter(($) => w[$.name] !== false)} />;
      }
      return null;
    };
    if (e === "traffic_usage") {
      const y = t.usage?.points || [];
      const M = y.map((p) => formatDayKey(pointDayKey(p)));
      const E = y.map((p) => {
        if (p && !p.missing) {
          return toNumber(p.inBytes);
        }
        return null;
      });
      const S = y.map((p) => {
        if (p && !p.missing) {
          return toNumber(p.outBytes);
        }
        return null;
      });
      const w = y.map((p) => {
        if (p && !p.missing) {
          return toNumber(p.cumulativeBytes);
        }
        return null;
      });
      const $ = y
        .map((p, c) => {
          const C = p && !p.missing ? toNumber(p.totalBytes) : null;
          if (C === null) {
            return null;
          }
          return {
            value: C,
            index: c,
          };
        })
        .filter((p) => p !== null);
      const b = $.length ? $.reduce((acc, item) => acc + item.value, 0) / $.length : 0;
      const A = $.reduce((acc, item) => {
        if (!acc || item.value > acc.value) {
          return item;
        }
        return acc;
      }, null);
      const T = !!(A && b > 0 && A.value >= b * 1.5);
      const axisLabel = {
        color: s,
        fontSize: 11,
        formatter: (p) => formatBytes(p),
      };
      const L = a.color("--chart-line-3");
      return {
        option: {
          ...r,
          xAxis: l(M),
          yAxis: [
            o({
              position: "left",
              axisLabel,
            }),
            o({
              position: "right",
              axisLabel,
              splitLine: {
                show: false,
              },
            }),
          ],
          series: [
            {
              name: "入站",
              type: "bar",
              stack: "daily-traffic",
              barMaxWidth: 18,
              data: E,
              itemStyle: {
                color: a.color("--success-color"),
              },
            },
            {
              name: "出站",
              type: "bar",
              stack: "daily-traffic",
              barMaxWidth: 18,
              data: S,
              itemStyle: {
                color: a.color("--accent-color"),
                borderRadius: [3, 3, 0, 0],
              },
              ...(T && A
                ? {
                    markLine: {
                      silent: true,
                      symbol: ["none", "circle"],
                      symbolSize: 6,
                      lineStyle: {
                        color: a.color("--warning-color"),
                        type: "dashed",
                        width: 1.2,
                      },
                      label: {
                        formatter: "高峰",
                        color: a.color("--warning-color"),
                        fontSize: 11,
                      },
                      data: [
                        {
                          xAxis: A.index,
                        },
                      ],
                    },
                  }
                : {}),
            },
            {
              name: "累计",
              type: "line",
              yAxisIndex: 1,
              smooth: 0.25,
              showSymbol: false,
              connectNulls: false,
              data: w,
              lineStyle: {
                width: 2,
                color: L,
              },
              itemStyle: {
                color: L,
              },
            },
          ],
        },
        tip: u(
          y.length,
          (p) => `${M[p] || ""}${T && A?.index === p ? " · 高峰" : ""}`,
          (p) => [
            {
              name: "入站",
              value: formatBytes(E[p]),
              token: "--success-color",
            },
            {
              name: "出站",
              value: formatBytes(S[p]),
              token: "--accent-color",
            },
            {
              name: "累计",
              value: formatBytes(w[p]),
              token: "--chart-line-3",
            },
          ],
        ),
      };
    }
    if (e === "bandwidth") {
      const y = t.bandwidth?.points || [];
      const M = y.map((w) => formatDayKey(pointDayKey(w)));
      const E = y.map((w) => toNumber(w?.inBps));
      const S = y.map((w) => toNumber(w?.outBps));
      return {
        option: {
          ...r,
          xAxis: l(M, false),
          yAxis: o({
            min: 0,
            axisLabel: {
              color: s,
              fontSize: 11,
              formatter: (w) => formatRate(w),
            },
          }),
          series: [m("入站", E, "--success-color"), m("出站", S, "--accent-color")],
        },
        tip: u(
          y.length,
          (w) => M[w] || "",
          (w) => [
            {
              name: "入站",
              value: formatRate(E[w]),
              token: "--success-color",
            },
            {
              name: "出站",
              value: formatRate(S[w]),
              token: "--accent-color",
            },
          ],
        ),
      };
    }
    const d = mergeSeries(t.load, t.uptime);
    const f = d.days.map(formatDayKey);
    const g = a.color("--success-color");
    return {
      option: {
        ...r,
        xAxis: l(f, false),
        yAxis: o({
          min: 0,
          max: 100,
          axisLabel: {
            color: s,
            fontSize: 11,
            formatter: "{value}%",
          },
        }),
        series: [
          m("CPU", d.cpu, "--progress-cpu-color"),
          m("内存", d.mem, "--chart-load-memory"),
          {
            name: "在线率",
            type: "line",
            showSymbol: false,
            smooth: 0.25,
            connectNulls: false,
            data: d.uptime,
            lineStyle: {
              width: 1.8,
              type: "dashed",
              color: g,
            },
            itemStyle: {
              color: g,
            },
          },
        ],
      },
      tip: u(
        f.length,
        (y) => f[y] || "",
        (y) => [
          {
            name: "CPU",
            value: formatPercent(d.cpu[y]),
            token: "--progress-cpu-color",
          },
          {
            name: "内存",
            value: formatPercent(d.mem[y]),
            token: "--chart-load-memory",
          },
          {
            name: "在线率",
            value: formatPercent(d.uptime[y]),
            token: "--success-color",
          },
        ],
      ),
    };
  };
}
function TrendsCard({ refreshToken }) {
  const [t, a] = useState("traffic_usage");
  const [s, i] = useState("30d");
  const r = useQuery((g) => fetchTrendData(t, s, g), [t, s, refreshToken]);
  const l = r.data ?? null;
  const r_loading = r.loading;
  const m = useEmerge(r_loading);
  const u = useMemo(() => hasTrendData(t, l), [t, l]);
  const d = useMemo(() => trendView(t, s, u ? l : null), [t, s, u, l]);
  const build = useMemo(() => {
    if (u && l) {
      return trendChartOption(t, l);
    }
    return null;
  }, [u, t, l]);
  return (
    <Card
      title="趋势"
      icon="chart-line"
      className="h-full flex flex-col"
      actions={
        <div className="flex items-center flex-wrap gap-2">
          <Segmented
            value={t}
            options={options_1}
            ariaLabel="趋势类型"
            itemAttr="data-mode"
            groupAttr="data-trends-mode"
            onChange={a}
          />
          <Segmented
            value={s}
            options={options}
            ariaLabel="趋势时间范围"
            itemAttr="data-range"
            groupAttr="data-trends-range"
            onChange={i}
          />
        </div>
      }
    >
      <div id="trends-panel" className="flex flex-col gap-3.5" data-dashboard-region="trends">
        <div
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          data-loading={r_loading ? "true" : "false"}
          aria-busy={r_loading || undefined}
        >
          {d.map((g) => (
            <div className="surface-tile px-3 py-2.5 flex flex-col gap-0.5 min-w-0" key={g.label}>
              <span className="text-11 font-medium text-theme-secondary">{g.label}</span>
              {r_loading ? (
                <>
                  <span className="ds-skel-inline dash-trend-kpi-val" aria-hidden="true" />
                  <span className="ds-skel-inline dash-trend-kpi-meta" aria-hidden="true" />
                </>
              ) : (
                <>
                  <strong
                    className={`text-base font-semibold leading-snug text-theme-main tabular-nums${m ? " ds-value-emerge" : ""}`}
                  >
                    {g.value}
                  </strong>
                  <span
                    className={`dash-trend-kpi-meta-text text-11 text-theme-tertiary truncate${m ? " ds-value-emerge" : ""}`}
                  >
                    {g.meta}
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="min-h-64 flex flex-col justify-center">
          {r_loading ? (
            <div className="dash-trend-chart-skel" aria-hidden="true">
              <div className="dash-trend-chart-grid">
                <span className="dash-trend-chart-gridline" />
                <span className="dash-trend-chart-gridline" />
                <span className="dash-trend-chart-gridline" />
                <span className="dash-trend-chart-gridline" />
              </div>
              <div className="dash-trend-chart-bars">
                {SKELETON_TREND_BARS.map((g, y) => (
                  <span
                    className="ds-skel-inline dash-trend-bar-skel"
                    style={{
                      height: `${g}%`,
                    }}
                    key={y}
                  />
                ))}
              </div>
            </div>
          ) : r.error ? (
            <R
              error={r.error}
              fallbackTitle="趋势数据读取失败"
              reason={readErrorMessage(r.error, "趋势数据")}
              onRetry={() => {
                invalidateDashboard("trends");
                r.reload();
              }}
              size="compact"
            />
          ) : !u || !build ? (
            <S_3
              kind="empty"
              title="暂无趋势数据"
              reason="所选时间范围内尚未积累足够采样数据"
              size="compact"
            />
          ) : (
            <C_1
              active
              build={build}
              className={`dash-trend-chart${m ? " ds-value-emerge" : ""}`}
              label={`控制台趋势图：${options_1.find((g) => g.value === t)?.label ?? ""}`}
            />
          )}
        </div>
      </div>
    </Card>
  );
}
const BriefDrawersLazy = lazy(() =>
  import("./BriefDrawers").then((e) => ({
    default: e.BriefDrawers,
  })),
);
const FirstServerGuideLazy = lazy(() =>
  import("./FirstServerGuideDrawer").then((e) => ({
    default: e.FirstServerGuideDrawer,
  })),
);
const TimelineCardLazy = lazy(() =>
  import("./TimelineCard").then((e) => ({
    default: e.TimelineCard,
  })),
);
function TimelineSection({ refreshToken }) {
  const t = useRef(null);
  const [a, s] = useInView(t, typeof location !== "undefined" && location.hash === "#timeline", "0px 0px");
  useEffect(() => {
    const i = () => {
      if (location.hash === "#timeline") {
        s();
      }
    };
    window.addEventListener("hashchange", i);
    return () => window.removeEventListener("hashchange", i);
  }, [s]);
  if (a) {
    return (
      <Suspense
        fallback={
          <div id="timeline" data-dashboard-region="timeline">
            <Card title="在线状态" subtitle="主机掉线、重启与可用率时间轴" icon="timeline-event">
              <OverviewPanel deferred />
            </Card>
          </div>
        }
      >
        <TimelineCardLazy refreshToken={refreshToken} />
      </Suspense>
    );
  }
  return (
    <div ref={t} id="timeline" data-dashboard-region="timeline">
      <Card title="在线状态" subtitle="主机掉线、重启与可用率时间轴" icon="timeline-event">
        <OverviewPanel deferred />
      </Card>
    </div>
  );
}
const SINCE_WINDOW_SEC = 86400;
function useBriefQuery(e, t, { enabled = true, label }) {
  const r = useQuery(e, t, {
    enabled,
    keepPrevious: true,
  });
  return {
    state: {
      loading: enabled && r.loading && r.data === undefined,
      data: r.data ?? null,
      error: r.error ? readErrorMessage(r.error, label) : null,
      reload: r.reload,
    },
    reload: r.reload,
    loading: enabled && r.loading,
  };
}
function DashboardPage(e) {
  const t = useAdminBootstrap();
  const demoMode = t.viewer.demoMode;
  const [i] = useState(() => {
    const k = readInitialPageData();
    if (k?.snapshot) {
      seedFromSnapshot(k.snapshot);
    }
    if (k?.pulse) {
      rememberPulse(k.pulse);
    }
    return k;
  });
  const [r, l] = useState(() => Math.floor(Date.now() / 1000) - SINCE_WINDOW_SEC);
  const [o, m] = useState(null);
  const [u, d] = useState(false);
  const [f, g] = useState(0);
  const [y, M] = useState(() => i?.snapshot?.onboarding?.servers?.total ?? null);
  const [E, onVisibilityChange] = useState(() => {
    if (demoMode) {
      return false;
    }
    if (i?.snapshot?.onboarding) {
      return onboardingView(i.snapshot.onboarding).mode !== "none";
    }
    return !!(i?.onboardingBanner && i.onboardingBanner.mode !== "none");
  });
  const w = useQuery((k) => fetchPulse(k, f > 0), [f], {
    enabled: !i?.pulse || f > 0,
    keepPrevious: true,
  });
  const $ = w.data ?? i?.pulse ?? cachedPulse();
  const loading = !$ && w.loading;
  const serverTotal = $?.total ?? y;
  const T = f === 0 ? (i?.installContext ?? null) : null;
  const _ = !demoMode && serverTotal === 0 && !T;
  const L = useQuery((k) => fetchInstallContext(k), [f], {
    enabled: _,
    keepPrevious: true,
  });
  const onStatusChange = useCallback((k) => {
    if (typeof k?.servers?.total === "number") {
      M(k.servers.total);
    }
  }, []);
  const c = useBriefQuery((k) => fetchCostSummary(k), [f], {
    label: "节点到期",
  });
  const C = useBriefQuery((k) => fetchFailedStats(r, k), [r, f], {
    label: "通知投递统计",
  });
  const O = useBriefQuery((k) => getFailedDeliveries(r, 0, 20, k), [r, f], {
    label: "通知投递明细",
  });
  const I = useBriefQuery((k) => getIdleNodes(1, 20, k), [f], {
    label: "闲置节点",
  });
  const h = useBriefQuery((k) => getDiskForecast(1, 20, k), [f], {
    label: "硬盘容量预测",
  });
  const N = useBriefQuery((k) => fetchVersions(k), [f], {
    label: "Agent 版本分布",
  });
  const P = useQuery(
    (k) =>
      fetchAgentReleases({
        signal: k,
        timeoutMs: 5000,
      }),
    [f],
    {
      keepPrevious: true,
    },
  );
  const filterKey = parseFilterToken(P.data?.latestVersion).filterKey;
  const latestVersionState =
    P.loading && P.data === undefined ? "loading" : filterKey ? "ready" : "unavailable";
  const W = useCallback(() => {
    invalidateDashboard();
    l(Math.floor(Date.now() / 1000) - SINCE_WINDOW_SEC);
    g((k) => k + 1);
  }, []);
  useEffect(() => {
    const k = () => d(true);
    const Be = () => {
      const hash = window.location.hash;
      const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      if (hash === "#timeline") {
        document.getElementById("timeline")?.scrollIntoView({
          behavior,
          block: "start",
        });
      } else if (hash === "#trends") {
        window.scrollTo({
          top: 0,
          behavior,
        });
      }
    };
    const Pt = subscribeDashboardChanges((ne) => {
      if (ne.key.startsWith("cost")) {
        c.reload();
      } else if (ne.key.startsWith("idle")) {
        I.reload();
      } else if (ne.key.startsWith("disk-forecast")) {
        h.reload();
      } else if (ne.key.startsWith("versions")) {
        N.reload();
      }
    });
    Be();
    window.addEventListener("hashchange", Be);
    window.addEventListener("nodelux:data-changed", W);
    document.addEventListener("nodelux:onboarding:open-first-server", k);
    return () => {
      window.removeEventListener("hashchange", Be);
      window.removeEventListener("nodelux:data-changed", W);
      document.removeEventListener("nodelux:onboarding:open-first-server", k);
      Pt();
    };
  }, [W, c.reload, I.reload, h.reload, N.reload]);
  const refreshing =
    f > 0 && (w.loading || c.loading || C.loading || O.loading || I.loading || h.loading || N.loading);
  const onRefreshAll = useCallback(() => {
    if (!refreshing) {
      W();
    }
  }, [refreshing, W]);
  const onIdleMutated = useCallback(async () => {
    await I.reload();
  }, [I.reload]);
  const ge = {
    cost: c.state,
    deliveryStats: C.state,
    deliveries: O.state,
    idle: I.state,
    disk: h.state,
    versions: N.state,
  };
  const installContext = T ?? (serverTotal === 0 ? (L.data ?? null) : null);
  const loading_1 = _ && installContext === null && (L.loading || (L.data === undefined && !L.error));
  const hasFirstServerDrawer = !demoMode && serverTotal === 0 && (!!installContext || loading_1);
  return (
    <div className="flex flex-col gap-4" id="admin-dashboard-root" data-admin-page-view="dashboard">
      <OnboardingSection
        demoMode={demoMode}
        serverTotal={serverTotal}
        initialStatus={i?.snapshot?.onboarding ?? null}
        initialBanner={i?.onboardingBanner ?? null}
        hasFirstServerDrawer={hasFirstServerDrawer}
        onOpenFirstServerDrawer={() => d(true)}
        onStatusChange={onStatusChange}
        onVisibilityChange={onVisibilityChange}
      />
      <PulseCard
        pulse={$ ?? null}
        loading={loading}
        hideEmpty={serverTotal === 0 && E}
        onRefreshAll={onRefreshAll}
        refreshing={refreshing}
        error={w.error}
        onRetry={() => void w.reload()}
      />
      <BriefCards
        {...ge}
        latestVersion={filterKey}
        latestVersionState={latestVersionState}
        onOpenDrawer={m}
      />
      <div className="dash-mid-pair" data-dashboard-region="mid">
        <TrendsCard refreshToken={f} />
        <CostCalendar
          refreshToken={f}
          onOpenDayDrawer={(day) =>
            m({
              kind: "renewal-day",
              day,
            })
          }
        />
      </div>
      <TimelineSection refreshToken={f} />
      {o ? (
        <Suspense fallback={null}>
          <BriefDrawersLazy
            active={o}
            onClose={() => m(null)}
            {...ge}
            deliveriesSince={r}
            latestVersion={filterKey}
            onIdleMutated={onIdleMutated}
          />
        </Suspense>
      ) : null}
      {!demoMode && serverTotal === 0 && u ? (
        <Suspense fallback={null}>
          <FirstServerGuideLazy
            open={u}
            installContext={installContext}
            loading={loading_1}
            onRetry={() => void L.reload()}
            onClose={(k) => {
              d(false);
              if (k) {
                window.location.reload();
              }
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
const DashboardModule = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      default: DashboardPage,
      prefetch,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export {
  formatDurationHMS,
  formatHourMinute,
  recoveryLabel,
  weekdayLabel,
  DashboardModule,
  LinkButton,
  Segmented,
  OverviewPanel,
  getIdleNodes,
  getDiskForecast,
  channelLabel,
  usedPercent,
  nodeCountLabel,
  getFailedDeliveries,
  expiringWithin30d,
  formatFeeTotal,
  dateOrUnknown,
  timeOrUnknown,
  dayLabel,
  formatSlashDate,
  monthlyCostLabel,
  parseFilterToken,
  reportFreshnessText,
  serverListQuery,
  gapLabel,
  formatChineseDate,
  sortDiskForecast,
  addIdleIgnore,
  restoreIdleCheck,
  useInView,
  getTimelineLanes,
  formatMonthDay,
  formatMonthDayTime,
  formatDurationDHM,
};
