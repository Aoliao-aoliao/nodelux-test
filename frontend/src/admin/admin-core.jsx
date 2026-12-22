import {
  useMemo,
  useState,
  useRef,
  useCallback,
  useEffect,
  Fragment,
  createContext,
  useContext,
  useId,
  Suspense,
  lazy,
  forwardRef,
} from "react";
import { createPortal } from "react-dom";
import { Icon as I_1 } from "../app/Icon";
import { usePopoverPosition as u_2, toast as n_1, Dialog as D_2 } from "../app/ui-core";
import {
  readResourceCache,
  addLeaveGuard,
  readInitialPageData,
  pendingPageData,
  invalidatePageData,
  startPolling,
  subscribeResource,
  writeResourceCache,
  useGlideIndicator,
  GlideIndicator,
  useEmerge,
  useTabTransition,
  prefetchHref,
  navigate,
  runTabTransition,
} from "./admin-router";
import { StateView as S_3, StateLines as CA_2, ErrorState as R_1 } from "../app/State";
import { copyText as c_2 } from "../app/clipboard";
import {
  HttpError as H,
  apiFetch as r_2,
  requestErrors as R_2,
  fetchJSON as a_3,
  describeRequestError as d_3,
} from "../app/http";
import { formatBytes as b_2 } from "../app/format";
import "../app/shared-utils";
import { BusinessTime as B_1 } from "../app/business-time";
class ReauthRequiredError extends Error {
  constructor(n = "需要再次验证身份", a = null) {
    super(n || "需要再次验证身份");
    this.name = "ReauthRequiredError";
    this.methods = a;
  }
}
export { ReauthRequiredError };
function reauthMethodsOf(e) {
  if (!e || typeof e !== "object") {
    return null;
  }
  const n = e;
  const a = n.data && typeof n.data === "object" ? n.data.methods : null;
  const r = Array.isArray(a) ? a : Array.isArray(n.methods) ? n.methods : null;
  if (r) {
    return r.filter((i) => typeof i === "string");
  }
  return null;
}
export { reauthMethodsOf };
function isReauthPayload(e) {
  if (!e || typeof e !== "object") {
    return false;
  }
  return String(e.errorCode || "") === "REAUTH_REQUIRED";
}
function isReauthError(e) {
  if (e instanceof ReauthRequiredError) {
    return true;
  }
  return e instanceof H && isReauthPayload(e.payload);
}
function isApiSuccess(e) {
  if (!e || typeof e !== "object") {
    return false;
  }
  if (e.success === true) {
    return true;
  }
  return e.status === 1 || e.code === 1;
}
export { isApiSuccess };
function apiMessage(e, n = "请求失败") {
  if (!e || typeof e !== "object") {
    return n;
  }
  if (typeof e.message === "string" && e.message.trim()) {
    return e.message.trim();
  }
  if (typeof e.msg === "string" && e.msg.trim()) {
    return e.msg.trim();
  }
  if (typeof e.error === "string" && e.error.trim()) {
    return e.error.trim();
  }
  if (typeof e.data === "string" && e.data.trim()) {
    return e.data.trim();
  }
  return n;
}
export { apiMessage };
function unwrapApi(e, n = "GET", a = "请求失败") {
  if (isReauthPayload(e)) {
    throw new ReauthRequiredError(apiMessage(e, "需要再次验证身份"), reauthMethodsOf(e));
  }
  if (!isApiSuccess(e)) {
    throw new H(apiMessage(e, a), 200, e, n);
  }
  return e.data;
}
function withCacheBust(e) {
  const n = e.includes("?") ? "&" : "?";
  return `${e}${n}_=${Date.now()}`;
}
export { withCacheBust };
function bodyInit(e) {
  if (e) {
    if (e.rawBody !== undefined) {
      return {
        body: e.rawBody,
      };
    }
    if (e.body === undefined) {
      return {};
    }
    if (
      typeof e.body === "string" ||
      e.body instanceof FormData ||
      e.body instanceof URLSearchParams ||
      e.body instanceof Blob
    ) {
      return {
        body: e.body,
      };
    }
    return {
      body: JSON.stringify(e.body),
    };
  }
  return {};
}
async function fetchWithTimeout(e, n = {}, a = 15000) {
  const abortController = new AbortController();
  const n_signal = n.signal;
  const s = () => abortController.abort(n_signal?.reason);
  if (n_signal) {
    if (n_signal.aborted) {
      abortController.abort(n_signal.reason);
    } else {
      n_signal.addEventListener("abort", s, {
        once: true,
      });
    }
  }
  const o =
    a > 0 ? setTimeout(() => abortController.abort(new DOMException("timeout", "TimeoutError")), a) : null;
  try {
    return await a_3(e, {
      ...n,
      signal: abortController.signal,
    });
  } finally {
    if (o !== null) {
      clearTimeout(o);
    }
    if (n_signal) {
      n_signal.removeEventListener("abort", s);
    }
  }
}
async function apiRequest(e, n = {}) {
  const method = (n.method || "GET").toUpperCase();
  const { body, rawBody, raw, timeoutMs, fallbackError, ...rest } = n;
  const c = {
    cache: "no-store",
    ...rest,
    method,
    ...bodyInit(n),
  };
  let u;
  let p = null;
  let m = null;
  let d = null;
  if (timeoutMs && timeoutMs > 0) {
    const h = new AbortController();
    m = c.signal;
    d = () => h.abort(m?.reason);
    if (m) {
      if (m.aborted) {
        h.abort(m.reason);
      } else {
        m.addEventListener("abort", d, {
          once: true,
        });
      }
    }
    p = setTimeout(() => h.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
    c.signal = h.signal;
  }
  let g = {};
  try {
    u = await r_2(e, c);
    if (!u.ok) {
      try {
        g = await u.json();
      } catch {
        g = {};
      }
      throw isReauthPayload(g)
        ? new ReauthRequiredError(apiMessage(g, "需要再次验证身份"), reauthMethodsOf(g))
        : new H(apiMessage(g, fallbackError || `请求失败：${u.status}`), u.status, g, method);
    }
    try {
      g = await u.json();
    } catch (error) {
      throw R_2.annotate(error, {
        method,
        signal: c.signal,
      });
    }
  } finally {
    if (p !== null) {
      clearTimeout(p);
    }
    if (m && d) {
      m.removeEventListener("abort", d);
    }
  }
  if (isReauthPayload(g)) {
    throw new ReauthRequiredError(apiMessage(g, "需要再次验证身份"), reauthMethodsOf(g));
  }
  if (raw) {
    return g;
  }
  return unwrapApi(g, method, fallbackError);
}
function apiGet(e, n = {}) {
  return apiRequest(e, {
    ...n,
    method: "GET",
  });
}
function apiPost(e, n, a = {}) {
  return apiRequest(e, {
    ...a,
    method: "POST",
    body: n,
  });
}
function apiPut(e, n, a = {}) {
  return apiRequest(e, {
    ...a,
    method: "PUT",
    body: n,
  });
}
function apiPatch(e, n, a = {}) {
  return apiRequest(e, {
    ...a,
    method: "PATCH",
    body: n,
  });
}
export { apiPatch };
function apiDelete(e, n = {}) {
  return apiRequest(e, {
    ...n,
    method: "DELETE",
  });
}
async function getReauthMethods() {
  const e = await apiGet("/api/admin/v1/auth/reauth", {
    fallbackError: "获取验证方式失败",
  });
  const n = (Array.isArray(e?.methods) ? e.methods : []).filter((a) => typeof a === "string");
  return {
    fresh: !!e?.fresh,
    methods: n.length ? n : ["password"],
    expiresAt: e?.expiresAt ?? null,
  };
}
export { getReauthMethods };
async function startReauth(channel) {
  const n = await apiPost(
    "/api/admin/v1/auth/reauth/start",
    {
      channel,
    },
    {
      fallbackError: "发送验证消息失败",
    },
  );
  return {
    expiresAt: String(n?.expiresAt || ""),
  };
}
export { startReauth };
async function getReauthStatus() {
  const e = await apiPost(
    "/api/admin/v1/auth/reauth/status",
    {},
    {
      fallbackError: "查询验证状态失败",
    },
  );
  return {
    state: String(e?.state || "pending"),
    expiresAt: e?.expiresAt,
  };
}
export { getReauthStatus };
async function submitReauth(secret) {
  await apiPost(
    "/api/admin/v1/auth/reauth",
    {
      secret,
    },
    {
      fallbackError: "身份验证未通过",
    },
  );
}
export { submitReauth };
async function getPasskeyReauthOptions() {
  const e = await apiPost(
    "/api/admin/v1/auth/reauth/passkey/options",
    {},
    {
      fallbackError: "无法启动通行密钥验证",
    },
  );
  return e?.options ?? e ?? {};
}
export { getPasskeyReauthOptions };
async function submitPasskeyReauth(response) {
  await apiPost(
    "/api/admin/v1/auth/reauth/passkey",
    {
      response,
    },
    {
      fallbackError: "通行密钥验证未通过",
    },
  );
}
export { submitPasskeyReauth };
function normalizeEnrollment(e) {
  const n = e && typeof e === "object" ? e : {};
  const a = String(n.token ?? n.registrationKey ?? "").trim();
  const r =
    String(n.communicationMode ?? "")
      .trim()
      .toLowerCase() === "passive"
      ? "passive"
      : "active";
  return {
    id: String(n.id ?? "").trim(),
    token: a,
    registrationKey: a,
    panelUrl: typeof n.panelUrl === "string" ? n.panelUrl : undefined,
    communicationMode: n.communicationMode ? r : undefined,
    agentPort: typeof n.agentPort === "number" ? n.agentPort : undefined,
    validityMinutes:
      n.validityMinutes === null
        ? null
        : typeof n.validityMinutes === "number"
          ? n.validityMinutes
          : undefined,
    permanent: !!(n.permanent || n.validityMinutes === null),
    expiresAt:
      typeof n.expiresAt === "string" || typeof n.expiresAt === "number" ? String(n.expiresAt) : null,
    groupName: typeof n.groupName === "string" ? n.groupName : undefined,
  };
}
async function createEnrollment(e = {}) {
  const n = await apiPost("/api/admin/v1/node-enrollments", e, {
    fallbackError: "生成安装授权失败",
  });
  const a = normalizeEnrollment(n);
  if (!a.token) {
    throw new H("未返回安装授权令牌", 200, n, "POST");
  }
  return a;
}
export { createEnrollment };
async function revokeEnrollment(e) {
  await apiDelete(`/api/admin/v1/node-enrollments/${encodeURIComponent(e)}`, {
    fallbackError: "撤销安装授权失败",
  });
}
export { revokeEnrollment };
async function getEnrollmentNodes(e, n) {
  const a = await apiGet(withCacheBust(`/api/admin/v1/node-enrollments/${encodeURIComponent(e)}/nodes`), {
    signal: n,
    fallbackError: "读取接入状态失败",
  });
  return {
    nodes: Array.isArray(a?.nodes) ? a.nodes : [],
    grant: a?.grant ?? null,
  };
}
export { getEnrollmentNodes };
async function getEnrollment(e, n) {
  return (
    (await apiGet(withCacheBust(`/api/admin/v1/node-enrollments/${encodeURIComponent(e)}`), {
      signal: n,
      fallbackError: "确认安装授权状态失败",
    })) ?? {}
  );
}
export { getEnrollment };
async function getAutodiscoveryConfig(e) {
  return (
    (await apiGet("/api/admin/autodiscovery/config", {
      signal: e,
      fallbackError: "读取接入设置失败",
    })) ?? {}
  );
}
export { getAutodiscoveryConfig };
async function saveAutodiscoveryConfig(e) {
  return (
    (await apiPost("/api/admin/autodiscovery/config", e, {
      fallbackError: "保存接入设置失败",
    })) ?? {}
  );
}
export { saveAutodiscoveryConfig };
async function resetAgentDownloadMode() {
  await apiPost(
    "/admin/setting",
    {
      agent_download_mode: "smart",
    },
    {
      fallbackError: "改回智能下载失败",
    },
  );
}
export { resetAgentDownloadMode };
async function approveDiscoveredNode(e) {
  await apiPost(
    `/admin/autodiscovery/approve/${encodeURIComponent(e)}`,
    {
      approved: true,
    },
    {
      fallbackError: "批准节点接入失败",
    },
  );
}
export { approveDiscoveredNode };
const LIST_STORAGE_PREFIX = "nodelux.adminList.";
function normalizePageSize(e, n = 20) {
  if (e === "all") {
    return "all";
  }
  const a = Number(e);
  if (a === 10 || a === 20 || a === 50 || a === 100) {
    return a;
  }
  return n;
}
function readPageSize(e, n = 20, a) {
  if (!e || typeof window === "undefined") {
    return n;
  }
  try {
    const r =
      window.localStorage.getItem(`${LIST_STORAGE_PREFIX}${e}.pageSize`) ??
      (a ? window.localStorage.getItem(`${LIST_STORAGE_PREFIX}${a}.pageSize`) : null);
    return normalizePageSize(r, n);
  } catch {
    return n;
  }
}
export { readPageSize };
function savePageSize(e, n) {
  if (!(!e || typeof window === "undefined")) {
    try {
      window.localStorage.setItem(`${LIST_STORAGE_PREFIX}${e}.pageSize`, String(n));
    } catch {}
  }
}
function useAnchoredPanel({
  open,
  anchor,
  panelRef,
  focusReturnRef,
  onClose,
  align = "left",
  preferTop = false,
  gap = 4,
  edge = 8,
  matchWidth = false,
  leftBoundary,
}) {
  u_2(open, anchor, panelRef, {
    align,
    preferTop,
    gap,
    edge,
    matchWidth,
    leftBoundary,
  });
  const p = useRef(onClose);
  p.current = onClose;
  useEffect(() => {
    if (!open) {
      return;
    }
    const m = () => {
      if (anchor && "current" in anchor) {
        return anchor.current;
      }
      return anchor;
    };
    const d = (h) => {
      const h_target = h.target;
      if (!(h_target && (panelRef.current?.contains(h_target) || m()?.contains(h_target)))) {
        p.current(false);
      }
    };
    const g = (h) => {
      if (h.key !== "Escape") {
        return;
      }
      h.preventDefault();
      h.stopPropagation();
      p.current(true);
      (focusReturnRef?.current ?? m())?.focus?.();
    };
    document.addEventListener("pointerdown", d);
    document.addEventListener("keydown", g, true);
    return () => {
      document.removeEventListener("pointerdown", d);
      document.removeEventListener("keydown", g, true);
    };
  }, [open, anchor, panelRef, focusReturnRef]);
}
function usePageResource({
  fetcher,
  normalize,
  initialData,
  pathname,
  objectLabel,
  actionLabel,
  reloadOnAiTools,
}) {
  const f = useMemo(() => {
    const R = readInitialPageData();
    if (R === null) {
      return null;
    }
    if (normalize) {
      return normalize(R);
    }
    return R;
  }, [normalize]);
  const [data, u] = useState(() => f ?? initialData);
  const [loaded, m] = useState(() => !!f);
  const [refreshing, g] = useState(() => !f);
  const [loadError, y] = useState("");
  const C = useRef(true);
  const $ = useRef(!!f);
  const k = useRef(0);
  const D = useRef(fetcher);
  D.current = fetcher;
  const P = useRef(normalize);
  P.current = normalize;
  const G = useRef(reloadOnAiTools);
  G.current = reloadOnAiTools;
  const z = useCallback(
    async (R = {}) => {
      if (R.invalidate && pathname) {
        invalidatePageData(pathname);
      }
      const K = ++k.current;
      g(true);
      if (!$.current) {
        y("");
      }
      try {
        const E = await D.current();
        if (!C.current || K !== k.current) {
          return;
        }
        u(E);
        $.current = true;
        m(true);
        y("");
      } catch (error) {
        if (!C.current || K !== k.current) {
          return;
        }
        const B = d_3(error, actionLabel || `读取${objectLabel}`, {
          read: true,
          method: "GET",
          object: objectLabel,
        });
        if (B.kind !== "canceled") {
          const N = B.message || `${objectLabel}加载失败`;
          y(N);
          if (!R.silent) {
            n_1(N, B.kind === "unknown" ? "warning" : "error");
          }
        }
      } finally {
        if (C.current && K === k.current) {
          g(false);
        }
      }
    },
    [pathname, actionLabel, objectLabel],
  );
  useEffect(() => {
    C.current = true;
    let R = true;
    if (!$.current) {
      const K = pendingPageData();
      if (K) {
        g(true);
        K.then((E) => {
          if (!R) {
            return;
          }
          const B = E != null ? (P.current ? P.current(E) : E) : null;
          if (B !== null) {
            u(B);
            $.current = true;
            m(true);
            y("");
            g(false);
          } else {
            z({
              silent: true,
            });
          }
        }).catch(() => {
          if (R) {
            z({
              silent: true,
            });
          }
        });
      } else {
        z({
          silent: true,
        });
      }
    }
    return () => {
      R = false;
      C.current = false;
    };
  }, [z]);
  useEffect(() => {
    if (!G.current) {
      return;
    }
    const R = (K) => {
      const E = K.detail?.tools;
      if (!(!Array.isArray(E) || !G.current?.(E))) {
        if (pathname) {
          invalidatePageData(pathname);
        }
        z({
          silent: true,
        });
      }
    };
    window.addEventListener("nodelux:data-changed", R);
    return () => window.removeEventListener("nodelux:data-changed", R);
  }, [pathname, z]);
  return {
    data,
    setData: u,
    loaded,
    refreshing,
    loadError,
    reload: z,
  };
}
async function runWithToast(e, n) {
  try {
    const value = await e();
    if (n.successMessage) {
      n_1(n.successMessage, "success");
    }
    return {
      ok: true,
      value,
    };
  } catch (error) {
    const r = d_3(error, n.action, {
      method: n.method ?? "POST",
    });
    const message = r.message || `${n.action}失败`;
    if (!n.silentError && r.message) {
      n_1(r.message, r.kind === "unknown" ? "warning" : "error");
    }
    n.onError?.(error, message);
    return {
      ok: false,
      error,
      message,
    };
  }
}
function readErrorMessage(e, object) {
  const a = `读取${object}`;
  return (
    d_3(e, a, {
      read: true,
      method: "GET",
      object,
    }).message || `${a}失败`
  );
}
function useAsyncAction() {
  const [e, n] = useState(false);
  const a = useRef(true);
  useEffect(() => {
    a.current = true;
    return () => {
      a.current = false;
    };
  }, []);
  const run = useCallback(
    async (i, s) => {
      if (e) {
        return {
          ok: false,
          error: new Error("busy"),
          message: "",
        };
      }
      n(true);
      try {
        return await runWithToast(i, s);
      } finally {
        if (a.current) {
          n(false);
        }
      }
    },
    [e],
  );
  return {
    busy: e,
    run,
  };
}
function useDebouncedRun(e, n) {
  const a = useRef(null);
  useEffect(
    () => () => {
      if (a.current) {
        clearTimeout(a.current.timer);
      }
      a.current = null;
    },
    [],
  );
  return useCallback(
    (r) => {
      const i = Date.now();
      const startedAt = a.current?.startedAt ?? i;
      if (a.current) {
        clearTimeout(a.current.timer);
      }
      const o = Math.max(0, Math.min(e, startedAt + n - i));
      const timer = setTimeout(() => {
        a.current = null;
        r();
      }, o);
      a.current = {
        timer,
        startedAt,
      };
    },
    [e, n],
  );
}
export { useDebouncedRun };
function shallowEqual(e, n) {
  if (Object.is(e, n)) {
    return true;
  }
  if (!e || !n || typeof e !== "object" || typeof n !== "object") {
    return false;
  }
  const a = Object.keys(e);
  const r = Object.keys(n);
  if (a.length !== r.length) {
    return false;
  }
  return a.every((i) => Object.is(e[i], n[i]));
}
function useDraft(e, { active = true, leaveGuard = false, isEqual = shallowEqual } = {}) {
  const [s, o] = useState(e);
  const [l, f] = useState(e);
  const reset = useCallback((d) => {
    f(d);
    o(d);
  }, []);
  const patch = useCallback((d) => {
    o((g) => ({
      ...g,
      ...d,
    }));
  }, []);
  const setField = useCallback((d, g) => {
    o((h) => {
      if (Object.is(h[d], g)) {
        return h;
      }
      return {
        ...h,
        [d]: g,
      };
    });
  }, []);
  const isDirty = active && !isEqual(s, l);
  useEffect(() => {
    if (!(!isDirty || leaveGuard === false)) {
      return addLeaveGuard((d) => leaveGuard(d));
    }
  }, [isDirty, leaveGuard]);
  return {
    draft: s,
    baseline: l,
    isDirty,
    setDraft: o,
    patch,
    setField,
    reset,
  };
}
function useListTable({
  items,
  storageKey,
  defaultPageSize = 20,
  defaultSortKey,
  defaultSortDir = "asc",
  getRowId,
  filter,
  filterVersion,
  selectionScope = "all",
  onSelectionPruned,
  matchSearch,
  compare,
}) {
  const [m, d] = useState("");
  const [g, h] = useState(defaultSortKey);
  const [y, S] = useState(defaultSortDir);
  const [A, C] = useState(() => {
    if (storageKey) {
      return readPageSize(storageKey, defaultPageSize);
    }
    return defaultPageSize;
  });
  const [$, k] = useState(1);
  const [D, P] = useState(() => new Set());
  const G = useRef(getRowId);
  G.current = getRowId;
  const z = useRef(onSelectionPruned);
  z.current = onSelectionPruned;
  const R = useRef(D);
  R.current = D;
  const K = useRef(null);
  const keyword = m.trim().toLowerCase();
  const filtered = useMemo(() => {
    let w = filter ? items.filter(filter) : [...items];
    if (keyword && matchSearch) {
      w = w.filter((F) => matchSearch(F, keyword));
    }
    if (compare && g !== undefined) {
      w = [...w].sort((F, J) => compare(F, J, g, y));
    }
    return w;
  }, [items, filter, keyword, matchSearch, compare, g, y]);
  const N = A === "all" ? Math.max(1, filtered.length) : A;
  const totalPages = Math.max(1, Math.ceil(filtered.length / N));
  const page = Math.min(Math.max(1, $), totalPages);
  const offset = (page - 1) * N;
  const pageRows = useMemo(() => filtered.slice(offset, offset + N), [filtered, offset, N]);
  const Q = useRef([]);
  Q.current = getRowId ? pageRows.map(getRowId) : [];
  useEffect(() => {
    if ($ !== page) {
      k(page);
    }
  }, [$, page]);
  useEffect(() => {
    const G_current = G.current;
    if (!G_current || D.size === 0) {
      return;
    }
    const F = new Set(items.map(G_current));
    P((J) => {
      let j = false;
      const set = new Set();
      for (const Y of J) {
        if (F.has(Y)) {
          set.add(Y);
        } else {
          j = true;
        }
      }
      if (j) {
        return set;
      }
      return J;
    });
  }, [items, D.size]);
  const W = useRef({
    keyword,
    filterVersion,
  });
  useEffect(() => {
    const W_current = W.current;
    const F = !Object.is(W_current.filterVersion, filterVersion);
    const J = W_current.keyword !== keyword;
    W.current = {
      keyword,
      filterVersion,
    };
    if (F) {
      k(1);
    }
    if ((!F && !J) || selectionScope !== "filtered") {
      return;
    }
    const G_current = G.current;
    const R_current = R.current;
    if (!G_current || R_current.size === 0) {
      return;
    }
    const Y = new Set(filtered.map(G_current));
    const set = new Set();
    let se = 0;
    for (const be of R_current) {
      if (Y.has(be)) {
        set.add(be);
      } else {
        se += 1;
      }
    }
    if (se > 0) {
      P(set);
      z.current?.(se, "filter");
    }
  }, [keyword, filterVersion, selectionScope, filtered]);
  const reconcileSelectedWithFiltered = useCallback(() => {
    const G_current = G.current;
    const R_current = R.current;
    if (!G_current || R_current.size === 0) {
      return {
        keptIds: Array.from(R_current),
        removedCount: 0,
      };
    }
    const J = new Set(filtered.map(G_current));
    const set = new Set();
    let removedCount = 0;
    for (const Y of R_current) {
      if (J.has(Y)) {
        set.add(Y);
      } else {
        removedCount += 1;
      }
    }
    if (removedCount > 0) {
      P(set);
      z.current?.(removedCount, "filter");
    }
    return {
      keptIds: Array.from(set),
      removedCount,
    };
  }, [filtered]);
  const setSearch = useCallback((w) => {
    d(w);
    k(1);
  }, []);
  const setPageSize = useCallback(
    (w) => {
      C(w);
      if (storageKey) {
        savePageSize(storageKey, w);
      }
      k(1);
    },
    [storageKey],
  );
  const toggleSort = useCallback((w) => {
    h((F) => {
      if (F === w) {
        S((J) => {
          if (J === "asc") {
            return "desc";
          }
          return "asc";
        });
        return F;
      }
      S("asc");
      return w;
    });
    k(1);
  }, []);
  const toggleSelect = useCallback((w, F) => {
    P((J) => {
      const j = new Set(J);
      const K_current = K.current;
      const Q_current = Q.current;
      if (F?.shiftKey && K_current && Q_current.length > 0) {
        const le = Q_current.indexOf(K_current);
        const se = Q_current.indexOf(w);
        if (le !== -1 && se !== -1) {
          const be = !J.has(w);
          const [it, st] = le < se ? [le, se] : [se, le];
          for (let we = it; we <= st; we += 1) {
            const Ne = Q_current[we];
            if (Ne !== undefined) {
              if (be) {
                j.add(Ne);
              } else {
                j.delete(Ne);
              }
            }
          }
          K.current = w;
          return j;
        }
      }
      if (j.has(w)) {
        j.delete(w);
      } else {
        j.add(w);
      }
      K.current = w;
      return j;
    });
  }, []);
  const clearSelection = useCallback(() => {
    K.current = null;
    P(new Set());
  }, []);
  const { selectedInPageCount, selectedOtherPageCount, selectedHiddenCount } = useMemo(() => {
    const G_current = G.current;
    if (!G_current || D.size === 0) {
      return {
        selectedInPageCount: 0,
        selectedOtherPageCount: 0,
        selectedHiddenCount: 0,
      };
    }
    const F = new Set(pageRows.map(G_current));
    const J = new Set(filtered.map(G_current));
    let selectedInPageCount_1 = 0;
    let X = 0;
    for (const Y of D) {
      if (F.has(Y)) {
        selectedInPageCount_1 += 1;
      }
      if (J.has(Y)) {
        X += 1;
      }
    }
    return {
      selectedInPageCount: selectedInPageCount_1,
      selectedOtherPageCount: Math.max(0, X - selectedInPageCount_1),
      selectedHiddenCount: Math.max(0, D.size - X),
    };
  }, [D, pageRows, filtered]);
  return {
    search: m,
    keyword,
    isSearching: keyword.length > 0,
    setSearch,
    sortKey: g,
    sortDir: y,
    setSortKey: h,
    setSortDir: S,
    toggleSort,
    pageSize: A,
    setPageSize,
    page,
    setPage: k,
    totalItems: filtered.length,
    totalPages,
    offset,
    filtered,
    pageRows,
    selectedIds: D,
    setSelectedIds: P,
    toggleSelect,
    clearSelection,
    reconcileSelectedWithFiltered,
    selectedInPageCount,
    selectedOtherPageCount,
    selectedHiddenCount,
  };
}
function useQuery(
  e,
  n,
  { enabled = true, keepPrevious = false, initialData, pollMs, cacheKey, staleTimeMs = 0 } = {},
) {
  const f = initialData !== undefined;
  const c = useRef(0);
  const u = useRef(enabled);
  const p = useRef(n);
  const m = useRef(cacheKey);
  const d = useRef(f && enabled);
  const g = useRef(true);
  const h = p.current.length !== n.length || n.some((N, L) => !Object.is(N, p.current[L]));
  const clearPreviousOnError = !Object.is(m.current, cacheKey);
  const S = !u.current && enabled;
  const A = u.current && !enabled;
  if (h || clearPreviousOnError || S || (!keepPrevious && A)) {
    c.current += 1;
    d.current = false;
    g.current = !(h && !clearPreviousOnError);
  }
  u.current = enabled;
  p.current = n;
  m.current = cacheKey;
  const [C, $] = useState(() => {
    if (f) {
      return {
        data: initialData,
        dataEpoch: 0,
        dataCacheKey: cacheKey,
        error: null,
        loading: false,
        epoch: 0,
      };
    }
    const N = enabled && cacheKey ? readResourceCache(cacheKey) : null;
    if (N) {
      return {
        data: N.data,
        dataEpoch: 0,
        dataCacheKey: cacheKey,
        error: null,
        loading: false,
        epoch: 0,
      };
    }
    return {
      data: undefined,
      dataEpoch: -1,
      dataCacheKey: undefined,
      error: null,
      loading: enabled,
      epoch: 0,
    };
  });
  const k = useRef(e);
  k.current = e;
  const D = useRef(cacheKey);
  D.current = cacheKey;
  const P = useRef(null);
  const G = useCallback(async (N, L = {}) => {
    P.current?.abort();
    const abortController = new AbortController();
    P.current = abortController;
    const D_current = D.current;
    const {
      reset = false,
      keepError = false,
      seedData,
      preservePrevious = false,
      clearPreviousOnError = false,
    } = L;
    $((M) => {
      if (seedData !== undefined) {
        return {
          data: seedData,
          dataEpoch: N,
          dataCacheKey: D_current,
          error: null,
          loading: true,
          epoch: N,
        };
      }
      if (reset) {
        return {
          data: undefined,
          dataEpoch: -1,
          dataCacheKey: undefined,
          error: keepError ? M.error : null,
          loading: true,
          epoch: N,
        };
      }
      if (M.dataEpoch === N) {
        return {
          data: M.data,
          dataEpoch: M.dataEpoch,
          dataCacheKey: M.dataCacheKey,
          error: keepError ? M.error : null,
          loading: true,
          epoch: N,
        };
      }
      const ee = M.epoch === N && M.dataEpoch !== N;
      if ((preservePrevious || ee) && M.data !== undefined) {
        const te =
          clearPreviousOnError ||
          ee ||
          M.dataEpoch !== M.epoch ||
          (D_current !== undefined && M.dataCacheKey !== D_current);
        return {
          data: M.data,
          dataEpoch: te ? M.dataEpoch : N,
          dataCacheKey: M.dataCacheKey,
          error: null,
          loading: true,
          epoch: N,
        };
      }
      return {
        data: undefined,
        dataEpoch: -1,
        dataCacheKey: undefined,
        error: keepError ? M.error : null,
        loading: true,
        epoch: N,
      };
    });
    try {
      const M = await k.current(abortController.signal);
      if (!abortController.signal.aborted && P.current === abortController && c.current === N) {
        if (D_current) {
          writeResourceCache(D_current, M);
        }
        $({
          data: M,
          dataEpoch: N,
          dataCacheKey: D_current,
          error: null,
          loading: false,
          epoch: N,
        });
      }
    } catch (error) {
      if (!abortController.signal.aborted && P.current === abortController && c.current === N) {
        $((ee) => {
          const te = ee.dataEpoch === N;
          return {
            data: te ? ee.data : undefined,
            dataEpoch: te ? ee.dataEpoch : -1,
            dataCacheKey: te ? ee.dataCacheKey : undefined,
            error,
            loading: false,
            epoch: N,
          };
        });
      }
    } finally {
      if (P.current === abortController) {
        P.current = null;
      }
    }
  }, []);
  const z = useCallback(
    (N) => {
      const L = N?.reset ? ++c.current : c.current;
      return G(L, {
        reset: !!N?.reset,
        keepError: !!N?.keepError,
      });
    },
    [G],
  );
  const setData = useCallback((N) => {
    P.current?.abort();
    P.current = null;
    const c_current = c.current;
    const D_current = D.current;
    $((I) => {
      const T = I.dataEpoch === c_current ? I.data : undefined;
      const Q = typeof N === "function" ? N(T) : N;
      if (D_current && Q !== undefined) {
        writeResourceCache(D_current, Q);
      }
      return {
        data: Q,
        dataEpoch: Q !== undefined ? c_current : -1,
        dataCacheKey: Q !== undefined ? D_current : undefined,
        error: null,
        loading: false,
        epoch: c_current,
      };
    });
  }, []);
  useEffect(() => {
    const N = () => {
      P.current?.abort();
      P.current = null;
    };
    if (!enabled) {
      N();
      const epoch = c.current;
      $((T) => {
        if (keepPrevious && T.epoch === epoch) {
          if (T.loading) {
            return {
              ...T,
              loading: false,
            };
          }
          return T;
        }
        if (T.data === undefined && T.error === null && !T.loading && T.epoch === epoch) {
          return T;
        }
        return {
          data: undefined,
          dataEpoch: -1,
          dataCacheKey: undefined,
          error: null,
          loading: false,
          epoch,
        };
      });
      return;
    }
    const c_current = c.current;
    if (d.current) {
      d.current = false;
      return N;
    }
    const b = cacheKey && g.current ? readResourceCache(cacheKey) : null;
    if (b) {
      if (staleTimeMs > 0 && Date.now() - b.at < staleTimeMs) {
        N();
        $((I) => {
          if (
            I.epoch === c_current &&
            I.dataEpoch === c_current &&
            Object.is(I.data, b.data) &&
            I.error === null &&
            !I.loading
          ) {
            return I;
          }
          return {
            data: b.data,
            dataEpoch: c_current,
            dataCacheKey: cacheKey,
            error: null,
            loading: false,
            epoch: c_current,
          };
        });
        return N;
      }
      G(c_current, {
        seedData: b.data,
      });
      return N;
    }
    G(c_current, {
      reset: !keepPrevious,
      preservePrevious: keepPrevious,
      clearPreviousOnError,
    });
    return N;
  }, [enabled, cacheKey, ...n]);
  const K = C.epoch !== c.current;
  let E;
  if (K) {
    if (!enabled) {
      E = {
        data: undefined,
        error: null,
        loading: false,
        isPreviousData: false,
      };
    } else {
      const N = cacheKey && g.current ? readResourceCache(cacheKey) : null;
      if (N) {
        E = {
          data: N.data,
          error: null,
          loading: false,
          isPreviousData: false,
        };
      } else if (keepPrevious && C.data !== undefined) {
        E = {
          data: C.data,
          error: null,
          loading: true,
          isPreviousData: true,
        };
      } else {
        E = {
          data: undefined,
          error: null,
          loading: true,
          isPreviousData: false,
        };
      }
    }
  } else {
    E = {
      data: C.data,
      error: C.error,
      loading: C.loading,
      isPreviousData: C.data !== undefined && C.dataEpoch !== c.current && C.loading,
    };
  }
  const B = enabled ? pollMs?.(E.data) : undefined;
  useEffect(() => {
    if (B) {
      return startPolling(
        () => {
          if (P.current) {
            return Promise.resolve();
          }
          return z({
            keepError: true,
          });
        },
        B,
        {
          immediate: false,
        },
      );
    }
  }, [B, z]);
  useEffect(() => {
    if (!(!enabled || !cacheKey)) {
      return subscribeResource(cacheKey, (N) => {
        if (D.current !== cacheKey) {
          return;
        }
        const c_current = c.current;
        P.current?.abort();
        P.current = null;
        $((b) => {
          if (
            b.epoch === c_current &&
            b.dataEpoch === c_current &&
            Object.is(b.data, N) &&
            b.error === null &&
            !b.loading
          ) {
            return b;
          }
          return {
            data: N,
            dataEpoch: c_current,
            dataCacheKey: cacheKey,
            error: null,
            loading: false,
            epoch: c_current,
          };
        });
      });
    }
  }, [enabled, cacheKey]);
  return {
    ...E,
    reload: z,
    setData,
  };
}
function useListState(e, n, { defaultPageSize = 20, legacyStorageKey } = {}) {
  const [i, s] = useState("");
  const [o, l] = useState(e);
  const [f, c] = useState(1);
  const [u, p] = useState(() => readPageSize(n, defaultPageSize, legacyStorageKey));
  const pageSize = u === "all" ? 100 : u;
  const search = i.trim();
  return {
    params: useMemo(
      () => ({
        ...o,
        search,
        page: f,
        pageSize,
      }),
      [o, search, f, pageSize],
    ),
    search: i,
    filters: o,
    page: f,
    setPage: c,
    pageSize,
    isFiltering: i !== "" || Object.keys(e).some((h) => o[h] !== e[h]),
    setSearch(h) {
      s(h);
      c(1);
    },
    setFilter(h, y) {
      l((S) => ({
        ...S,
        [h]: y,
      }));
      c(1);
    },
    setPageSize(h) {
      p(h);
      savePageSize(n, h);
      c(1);
    },
    clear() {
      s("");
      l(e);
      c(1);
    },
  };
}
export { useListState };
function MoreMenu({
  items,
  ariaLabel = "更多操作",
  menuAriaLabel,
  triggerLabel,
  disabled = false,
  align = "right",
  menuClassName = "",
  triggerClassName = "",
}) {
  const [f, c] = useState(false);
  const u = useRef(null);
  const p = useRef(null);
  const onClose = useCallback(() => c(false), []);
  useAnchoredPanel({
    open: f,
    anchor: u,
    panelRef: p,
    onClose,
    align,
    gap: 6,
    edge: 8,
  });
  return (
    <>
      <button
        ref={u}
        type="button"
        className={`ds-button${triggerClassName ? ` ${triggerClassName}` : ""}`}
        data-variant="ghost"
        data-size="sm"
        data-shape={triggerLabel ? undefined : "square"}
        aria-haspopup="menu"
        aria-expanded={f}
        aria-label={ariaLabel}
        data-tooltip={triggerLabel ? undefined : ariaLabel}
        disabled={disabled}
        onClick={(d) => {
          d.stopPropagation();
          c((g) => !g);
        }}
      >
        {triggerLabel || <I_1 name="more" size="sm" />}
      </button>
      {f && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={p}
              className={`ds-menu admin-action-menu${menuClassName ? ` ${menuClassName}` : ""}`}
              data-open="true"
              role="menu"
              aria-label={menuAriaLabel || ariaLabel}
              onClick={(d) => d.stopPropagation()}
            >
              <div className="ds-menu-body">
                {items.map((d) => (
                  <Fragment key={d.key}>
                    {d.dividerBefore ? <div className="ds-menu-divider" role="separator" /> : null}
                    <button
                      type="button"
                      className={`ds-menu-item${d.danger ? " admin-menu-danger" : ""}`}
                      role="menuitem"
                      disabled={d.disabled}
                      data-tooltip={d.tooltip}
                      onClick={() => {
                        if (!d.disabled) {
                          c(false);
                          d.onSelect();
                        }
                      }}
                    >
                      {d.icon ? (
                        <I_1
                          name={d.icon}
                          size="sm"
                          tone={d.danger ? (d.disabled ? "muted" : "danger") : undefined}
                        />
                      ) : null}
                      <span>{d.label}</span>
                    </button>
                  </Fragment>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
function Badge({
  tone = "neutral",
  dot = false,
  tooltip,
  "data-tooltip": data_tooltip,
  children,
  className = "",
  ...rest
}) {
  const l = data_tooltip ?? tooltip;
  return (
    <span
      {...rest}
      className={`admin-badge${className ? ` ${className}` : ""}`}
      data-tone={tone}
      data-tooltip={l}
    >
      {dot ? <span className="admin-badge-dot" aria-hidden="true" /> : null}
      <span>{children}</span>
    </span>
  );
}
function Button({
  type = "button",
  variant = "default",
  tone = "default",
  size = "md",
  icon,
  loading = false,
  tooltip,
  disabled,
  className = "",
  children,
  ...rest
}) {
  return (
    <button
      type={type}
      className={`ds-button${className ? ` ${className}` : ""}`}
      data-variant={variant === "default" ? undefined : variant}
      data-tone={tone === "default" ? undefined : tone}
      data-size={size === "sm" ? "sm" : undefined}
      data-tooltip={tooltip}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <I_1 name="loading" size="sm" spin /> : icon ? <I_1 name={icon} size="sm" /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}
function IconButton({
  icon,
  label,
  variant = "ghost",
  tone = "default",
  size = "sm",
  iconSize = "sm",
  spin = false,
  tooltip,
  className = "",
  ...rest
}) {
  return (
    <button
      type="button"
      className={`ds-button${className ? ` ${className}` : ""}`}
      data-variant={variant === "default" ? undefined : variant}
      data-tone={tone === "default" ? undefined : tone}
      data-size={size === "sm" ? "sm" : undefined}
      data-shape="square"
      aria-label={label}
      data-tooltip={tooltip ?? label}
      {...rest}
    >
      <I_1 name={icon} size={iconSize} spin={spin} />
    </button>
  );
}
function CopyButton({
  text,
  label = "复制",
  copiedLabel = "已复制",
  successMessage,
  failMessage = "复制失败，请手动复制",
  variant = "ghost",
  size = "sm",
  iconOnly = false,
  disabled = false,
  fallbackEl = null,
  className = "",
  onCopied,
}) {
  const [m, d] = useState(false);
  const g = useRef(null);
  useEffect(
    () => () => {
      if (g.current) {
        clearTimeout(g.current);
      }
    },
    [],
  );
  const h = async () => {
    if (!text || disabled) {
      return;
    }
    if (await c_2(text, fallbackEl)) {
      d(true);
      if (successMessage) {
        n_1(successMessage, "success");
      }
      onCopied?.();
      if (g.current) {
        clearTimeout(g.current);
      }
      g.current = setTimeout(() => d(false), 2000);
    } else if (failMessage) {
      n_1(failMessage, "warning");
    }
  };
  if (iconOnly) {
    return (
      <IconButton
        icon={m ? "success" : "copy"}
        label={m ? copiedLabel : label}
        variant={variant}
        size={size}
        disabled={disabled || !text}
        className={className}
        onClick={() => void h()}
      />
    );
  }
  return (
    <Button
      icon={m ? "success" : "copy"}
      variant={variant}
      size={size}
      disabled={disabled || !text}
      className={className}
      onClick={() => void h()}
    >
      {m ? copiedLabel : label}
    </Button>
  );
}
function SegmentedControl({
  value,
  options,
  onChange,
  size = "md",
  role = "radiogroup",
  ariaLabel,
  className = "",
}) {
  const l = useRef(null);
  const f = useGlideIndicator({
    hostRef: l,
    activeSelector:
      '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], [data-active="true"]',
    deps: [value, options.length, size],
  });
  const role_1 = role === "tablist" ? "tab" : role === "radiogroup" ? "radio" : undefined;
  return (
    <div
      ref={l}
      className={`ds-segmented ds-glide-host${className ? ` ${className}` : ""}`}
      data-size={size === "sm" ? "sm" : undefined}
      data-glide-ready={f.ready ? "true" : undefined}
      role={role}
      aria-label={ariaLabel}
    >
      <GlideIndicator variant="segment" indicator={f} />
      {options.map((u) => {
        const p = u.value === value;
        return (
          <button
            type="button"
            role={role_1}
            aria-checked={role === "radiogroup" ? p : undefined}
            aria-selected={role === "tablist" ? p : undefined}
            aria-pressed={role === "group" ? p : undefined}
            disabled={u.disabled}
            aria-disabled={u.blocked || undefined}
            data-tooltip={u.tooltip}
            onClick={() => {
              if (!u.blocked) {
                onChange(u.value);
              }
            }}
            key={u.value}
          >
            <span>{u.label}</span>
          </button>
        );
      })}
    </div>
  );
}
function Card({ title, subtitle, icon, actions, padded = true, className = "", children }) {
  const l = !!(title || subtitle || actions);
  return (
    <section className={`admin-card glass-card${className ? ` ${className}` : ""}`}>
      {l ? (
        <header className="admin-card-head">
          <div className="admin-card-head-main">
            {icon && title ? (
              <span className="admin-card-head-icon">
                <I_1 name={icon} size="base" tone="muted" />
              </span>
            ) : null}
            <div className="admin-card-title-group">
              {title ? <h2 className="admin-card-title">{title}</h2> : null}
              {subtitle ? <p className="admin-card-subtitle">{subtitle}</p> : null}
            </div>
          </div>
          {actions ? <div className="admin-card-actions">{actions}</div> : null}
        </header>
      ) : null}
      <div className={padded ? "admin-card-body" : "admin-card-body-flush"}>{children}</div>
    </section>
  );
}
function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  description,
  disabled = false,
  id,
  name,
  ariaLabel,
  className = "",
}) {
  const u = useRef(null);
  useEffect(() => {
    if (u.current) {
      u.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);
  return (
    <label
      className={`admin-checkbox${className ? ` ${className}` : ""}`}
      data-checked={checked ? "true" : undefined}
      data-indeterminate={indeterminate ? "true" : undefined}
      data-disabled={disabled ? "true" : undefined}
    >
      <input
        ref={u}
        id={id}
        name={name}
        type="checkbox"
        className="sr-only admin-sr-only admin-checkbox-input"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-checked={indeterminate ? "mixed" : checked}
        onChange={(p) => {
          if (!disabled) {
            onChange(p.target.checked);
          }
        }}
      />
      <span className="admin-checkbox-box" aria-hidden="true">
        {indeterminate ? (
          <span className="admin-checkbox-dash" />
        ) : checked ? (
          <I_1 name="selected" size="xs" />
        ) : null}
      </span>
      {label !== undefined || description ? (
        <span className="admin-checkbox-text">
          {label !== undefined ? <span className="admin-checkbox-label">{label}</span> : null}
          {description ? <span className="admin-checkbox-desc">{description}</span> : null}
        </span>
      ) : null}
    </label>
  );
}
function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "danger",
  confirmVariant,
  busy = false,
  onConfirm,
  onCancel,
}) {
  if (open) {
    return (
      <D_2
        title={title}
        busy={busy}
        onClose={onCancel}
        footer={
          <div className="admin-dialog-actions">
            <Button disabled={busy} onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button
              variant={confirmVariant ?? (tone === "primary" ? "primary" : "default")}
              tone={tone === "danger" ? "danger" : "default"}
              loading={busy}
              onClick={() => void onConfirm()}
            >
              {confirmLabel}
            </Button>
          </div>
        }
      >
        {typeof message === "string" ? <p className="admin-confirm-text">{message}</p> : message}
      </D_2>
    );
  }
  return null;
}
function useConfirm() {
  const [e, n] = useState(null);
  const a = useRef(null);
  a.current = e;
  useEffect(
    () => () => {
      a.current?.resolve(false);
    },
    [],
  );
  const confirm = useCallback(
    (u) =>
      new Promise((resolve) => {
        if (a.current) {
          a.current.resolve(false);
        }
        n({
          ...u,
          resolve,
        });
      }),
    [],
  );
  const i = useCallback((u) => {
    const a_current = a.current;
    n(null);
    a_current?.resolve(u);
  }, []);
  const [s, o] = useState(null);
  const l = useRef(null);
  const onConfirm = useCallback(async () => {
    const a_current = a.current;
    if (!(!a_current || l.current === a_current)) {
      if (a_current.run) {
        l.current = a_current;
        o(a_current);
        const p = await a_current.run().catch(() => false);
        l.current = null;
        o(null);
        if (!p || a.current !== a_current) {
          return;
        }
      }
      i(true);
    }
  }, [i]);
  const dialog = e ? (
    <ConfirmDialog
      open
      title={e.title}
      message={e.message}
      confirmLabel={e.confirmLabel}
      cancelLabel={e.cancelLabel}
      tone={e.tone ?? "danger"}
      busy={s === e}
      onConfirm={onConfirm}
      onCancel={() => i(false)}
    />
  ) : null;
  return {
    confirm,
    dialog,
  };
}
function EmptyState({ kind = "empty", title, reason, onRetry, action, size, className = "" }) {
  return (
    <S_3
      kind={kind}
      title={title}
      reason={reason}
      onRetry={onRetry}
      action={action}
      size={size}
      className={className}
    />
  );
}
function TruncatedText({ text, tooltip, className = "", as: CAs = "span" }) {
  const i = tooltip ?? (text && text !== "—" && text !== "--" ? text : undefined);
  return (
    <CAs
      className={["admin-ellipsis", i ? "admin-tip-target" : "", className].filter(Boolean).join(" ")}
      tabIndex={i ? 0 : undefined}
      data-tooltip={i}
    >
      {text}
    </CAs>
  );
}
const SKELETON_WIDTHS_PRIMARY = ["66%", "52%", "74%", "58%", "70%"];
const SKELETON_WIDTHS_RIGHT = ["54%", "44%", "62%", "48%", "58%"];
const SKELETON_WIDTHS = ["58%", "46%", "68%", "50%", "62%"];
function skeletonWidth(e, n, a, r) {
  const i =
    e.mobilePrimary || a === 0
      ? SKELETON_WIDTHS_PRIMARY
      : e.align === "right" || a === r - 1
        ? SKELETON_WIDTHS_RIGHT
        : SKELETON_WIDTHS;
  return i[(n + a) % i.length] ?? "58%";
}
function DataTable({
  rows,
  columns,
  rowKey,
  rowClassName,
  rowProps,
  onRowClick,
  sortKey,
  sortDir = "asc",
  onSort,
  selectable = false,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  batchBar,
  loading = false,
  stale = false,
  skeletonCount = 4,
  error,
  errorTitle = "列表加载失败",
  onRetry,
  empty,
  ariaLabel,
  layout = "auto",
  tableClassName = "",
  containerClassName = "",
}) {
  const z = useRef(false);
  const R = loading && rows.length === 0;
  const K = useEmerge(R);
  if (error && rows.length === 0) {
    return (
      <div className="admin-table-state">
        <EmptyState kind="error" title={errorTitle} reason={error} onRetry={onRetry} />
      </div>
    );
  }
  if (!R && rows.length === 0 && empty) {
    return (
      <div
        className={`admin-list-container${containerClassName ? ` ${containerClassName}` : ""}`}
        data-stale={stale ? "true" : undefined}
      >
        {batchBar ? <div className="admin-batch-bar">{batchBar}</div> : null}
        <EmptyState {...empty} />
      </div>
    );
  }
  const E = selectable ? rows.map((b, I) => rowKey(b, I)) : [];
  const B = selectable && selectedIds ? E.filter((b) => selectedIds.has(b)).length : 0;
  const N = selectable && E.length > 0 && B === E.length;
  const indeterminate = selectable && B > 0 && !N;
  return (
    <div
      className={`admin-list-container${containerClassName ? ` ${containerClassName}` : ""}`}
      data-stale={stale ? "true" : undefined}
    >
      {batchBar ? <div className="admin-batch-bar">{batchBar}</div> : null}
      <div className="admin-table-scroll">
        <table
          className={["admin-table", layout === "fixed" ? "admin-table-fixed" : "", tableClassName]
            .filter(Boolean)
            .join(" ")}
          aria-label={ariaLabel}
        >
          <thead>
            <tr>
              {selectable ? (
                <th scope="col" className="admin-th-check">
                  <Checkbox
                    checked={N}
                    indeterminate={indeterminate}
                    disabled={R}
                    ariaLabel="全选当前页"
                    onChange={(b) => onToggleSelectAll?.(b)}
                  />
                </th>
              ) : null}
              {columns.map((b) => {
                const I = b.sortable && sortKey === b.key;
                const T =
                  b.align === "right" ? "admin-cell-right" : b.align === "center" ? "admin-cell-center" : "";
                const Q = b.hideBelow ? `admin-col-hide-${b.hideBelow}` : "";
                const W = [b.headerClassName ?? "", T, Q].filter(Boolean).join(" ");
                return (
                  <th
                    scope="col"
                    className={W || undefined}
                    style={
                      b.width
                        ? {
                            width: b.width,
                          }
                        : undefined
                    }
                    aria-sort={I ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                    key={b.key}
                  >
                    {b.sortable && onSort ? (
                      <button
                        type="button"
                        className={`admin-sort-trigger${b.sortButtonClassName ? ` ${b.sortButtonClassName}` : ""}`}
                        disabled={R}
                        aria-label={
                          b.sortAriaLabel || `按${typeof b.title === "string" ? b.title : b.key}排序`
                        }
                        onClick={() => onSort(b.key)}
                      >
                        <span>{b.title}</span>
                        <I_1
                          name={I ? (sortDir === "asc" ? "sort-asc" : "sort-desc") : "sort"}
                          size="xs"
                          tone={I ? "accent" : "muted"}
                        />
                      </button>
                    ) : (
                      b.title
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          {R ? (
            <tbody aria-busy="true" data-table-loading="true">
              {Array.from(
                {
                  length: Math.max(1, skeletonCount),
                },
                (b, I) => (
                  <tr className="admin-table-row admin-table-skel-row" aria-hidden="true" key={`skel-${I}`}>
                    {selectable ? (
                      <td className="admin-td-check" data-mobile-check="true">
                        <span className="ds-skel-inline admin-table-skel-check" data-shape="control" />
                      </td>
                    ) : null}
                    {columns.map((T, Q) => {
                      const re = [
                        T.align === "right"
                          ? "admin-cell-right"
                          : T.align === "center"
                            ? "admin-cell-center"
                            : "",
                        T.hideBelow ? `admin-col-hide-${T.hideBelow}` : "",
                        T.mobilePrimary ? "admin-td-primary" : "",
                        T.mobileHidden ? "admin-td-mobile-hidden" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      const width = skeletonWidth(T, I, Q, columns.length);
                      return (
                        <td
                          className={re || undefined}
                          data-label={T.mobileLabel ?? (typeof T.title === "string" ? T.title : undefined)}
                          key={T.key}
                        >
                          <span
                            className="ds-skel-inline admin-table-skel-bar"
                            style={{
                              width,
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ),
              )}
            </tbody>
          ) : (
            <tbody className={K ? "ds-value-emerge" : undefined}>
              {rows.map((b, I) => {
                const T = rowKey(b, I);
                const Q = rowProps ? rowProps(b, I) : undefined;
                const W = typeof rowClassName === "function" ? rowClassName(b, I) : rowClassName || "";
                const re = ["admin-table-row", onRowClick ? "is-clickable" : "", W, Q?.className || ""]
                  .filter(Boolean)
                  .join(" ");
                const { className, onClick, ...rest } = Q ?? {};
                const te = !!(selectable && selectedIds?.has(T));
                return (
                  <tr
                    {...rest}
                    className={re}
                    data-selected={te ? "true" : undefined}
                    onClick={(O) => {
                      onClick?.(O);
                      if (!O.defaultPrevented && onRowClick) {
                        onRowClick(b, I);
                      }
                    }}
                    key={T}
                  >
                    {selectable ? (
                      <td
                        className="admin-td-check"
                        data-mobile-check="true"
                        onClickCapture={(O) => {
                          z.current = O.shiftKey;
                        }}
                        onClick={(O) => O.stopPropagation()}
                      >
                        <Checkbox
                          checked={te}
                          ariaLabel="选择当前行"
                          onChange={() => {
                            const z_current = z.current;
                            z.current = false;
                            onToggleSelect?.(
                              T,
                              z_current
                                ? {
                                    shiftKey: true,
                                  }
                                : undefined,
                            );
                          }}
                        />
                      </td>
                    ) : null}
                    {columns.map((O) => {
                      const oe =
                        typeof O.cellClassName === "function" ? O.cellClassName(b, I) : O.cellClassName || "";
                      const v =
                        O.align === "right"
                          ? "admin-cell-right"
                          : O.align === "center"
                            ? "admin-cell-center"
                            : "";
                      const _ = [
                        oe,
                        v,
                        O.nowrap ? "admin-cell-nowrap" : "",
                        O.ellipsis ? "admin-cell-ellipsis" : "",
                        O.hideBelow ? `admin-col-hide-${O.hideBelow}` : "",
                        O.mobilePrimary ? "admin-td-primary" : "",
                        O.mobileHidden ? "admin-td-mobile-hidden" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <td
                          className={_ || undefined}
                          data-label={O.mobileLabel ?? (typeof O.title === "string" ? O.title : undefined)}
                          key={O.key}
                        >
                          {O.render(b, I)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          )}
        </table>
      </div>
    </div>
  );
}
const DrawerContext = createContext(null);
function useDrawerClose() {
  return useContext(DrawerContext)?.requestClose ?? null;
}
function useDrawerGuard() {
  return useContext(DrawerContext)?.guardAction ?? null;
}
function Drawer({
  open,
  title,
  description,
  size = "wide",
  busy = false,
  dirty = false,
  discardTitle = "放弃未保存的修改？",
  discardMessage = "关闭后当前未保存的修改将会丢失。",
  registerRouteGuard = true,
  footer,
  header,
  className = "",
  panelRef,
  returnFocus,
  onClose,
  children,
}) {
  const [y, S] = useState(null);
  const A = useRef(null);
  const C = useRef(null);
  useEffect(() => {
    if (!open || !dirty) {
      S(null);
      C.current = null;
      if (A.current) {
        A.current(true);
        A.current = null;
      }
    }
  }, [open, dirty]);
  useEffect(() => {
    if (!open || !dirty) {
      return;
    }
    const z = (R) => {
      R.preventDefault();
      R.returnValue = "";
    };
    window.addEventListener("beforeunload", z);
    return () => window.removeEventListener("beforeunload", z);
  }, [open, dirty]);
  useEffect(() => {
    if (!(!open || !dirty || !registerRouteGuard)) {
      return addLeaveGuard(() => {
        if (busy) {
          return false;
        }
        return new Promise((resolve) => {
          if (A.current) {
            A.current(false);
          }
          A.current = resolve;
          S("route");
        });
      });
    }
  }, [open, dirty, busy, registerRouteGuard]);
  useEffect(
    () => () => {
      if (A.current) {
        A.current(false);
        A.current = null;
      }
    },
    [],
  );
  const $ = useCallback(() => {
    if (!busy) {
      if (dirty) {
        C.current = null;
        S("close");
        return;
      }
      onClose();
    }
  }, [busy, dirty, onClose]);
  const guardAction = useCallback(
    (z) => {
      if (!busy) {
        if (dirty) {
          C.current = z === $ ? onClose : z;
          S("close");
          return;
        }
        z();
      }
    },
    [busy, dirty, $, onClose],
  );
  const D = useCallback(() => {
    S(null);
    C.current = null;
    if (A.current) {
      A.current(false);
      A.current = null;
    }
  }, []);
  const onClick = useCallback(() => {
    const z = y;
    const C_current = C.current;
    S(null);
    C.current = null;
    if (z === "route" && A.current) {
      const K = A.current;
      A.current = null;
      onClose();
      K(true);
      return;
    }
    if (C_current) {
      C_current();
    } else {
      onClose();
    }
  }, [y, onClose]);
  if (!open) {
    return null;
  }
  const footer_1 =
    typeof footer === "function"
      ? footer({
          requestClose: $,
        })
      : footer;
  return (
    <DrawerContext.Provider
      value={{
        requestClose: $,
        guardAction,
      }}
    >
      <D_2
        title={title}
        description={description}
        variant="drawer"
        size={size}
        busy={busy}
        footer={footer_1}
        header={header}
        className={className}
        panelRef={panelRef}
        returnFocus={returnFocus}
        onClose={$}
      >
        {children}
      </D_2>
      {y ? (
        <D_2
          title={discardTitle}
          onClose={D}
          footer={
            <div className="admin-dialog-actions">
              <button type="button" className="ds-button" onClick={D}>
                继续编辑
              </button>
              <button type="button" className="ds-button" data-tone="danger" onClick={onClick}>
                放弃修改
              </button>
            </div>
          }
        >
          <p className="admin-confirm-text">{discardMessage}</p>
        </D_2>
      ) : null}
    </DrawerContext.Provider>
  );
}
function FormField({
  label,
  htmlFor,
  required = false,
  hint,
  error,
  labelAction,
  layout = "vertical",
  className = "",
  children,
}) {
  return (
    <div
      className={`admin-form-field${className ? ` ${className}` : ""}`}
      data-layout={layout}
      data-invalid={error ? "true" : undefined}
    >
      <div className="admin-form-field-head">
        <label className="admin-form-field-label" htmlFor={htmlFor}>
          <span>{label}</span>
          {required ? (
            <span className="admin-form-field-required" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
        {labelAction ? <div className="admin-form-field-action">{labelAction}</div> : null}
      </div>
      <div className="admin-form-field-control">{children}</div>
      {error ? (
        <p className="admin-form-field-error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="admin-form-field-hint">{hint}</p>
      ) : null}
    </div>
  );
}
const LazyCountryFlag = lazy(() =>
  import("./CountryFlag").then((e) => ({
    default: e.CountryFlag,
  })),
);
function nextEnabledIndex(e, n, a) {
  const e_length = e.length;
  if (e_length === 0) {
    return -1;
  }
  for (let i = 1; i <= e_length; i += 1) {
    const s = (n + a * i + e_length) % e_length;
    if (!e[s]?.disabled) {
      return s;
    }
  }
  return -1;
}
function edgeEnabledIndex(e, n) {
  if (n) {
    for (let a = e.length - 1; a >= 0; a -= 1) {
      if (!e[a]?.disabled) {
        return a;
      }
    }
    return -1;
  }
  for (let a = 0; a < e.length; a += 1) {
    if (!e[a]?.disabled) {
      return a;
    }
  }
  return -1;
}
function Select({
  id,
  value,
  onChange,
  options,
  placeholder = "请选择",
  disabled = false,
  size = "md",
  searchable,
  searchPlaceholder = "搜索选项",
  emptyText = "未找到匹配项",
  ariaLabel,
  className = "",
  popoverClassName = "",
  listClassName = "",
  optionClassName = "",
  filterOption,
  optionDataAttr,
  renderOptionLeading,
  popoverMinWidth,
  align = "left",
  matchWidth = true,
  renderTrigger,
}) {
  const P = `${useId()}-listbox`;
  const G = useRef(null);
  const z = useRef(null);
  const R = useRef(null);
  const K = useRef([]);
  const [E, B] = useState(false);
  const [N, L] = useState("");
  const [b, I] = useState(-1);
  const T = searchable ?? options.length >= 10;
  const Q = useMemo(() => options.find((v) => v.value === value) ?? null, [options, value]);
  const W = useMemo(() => {
    const v = N.trim().toLowerCase();
    if (v) {
      if (filterOption) {
        return options.filter((_) => filterOption(_, v));
      }
      return options.filter((_) =>
        `${_.label} ${_.description ?? ""} ${_.value} ${_.group ?? ""}`.toLowerCase().includes(v),
      );
    }
    return options;
  }, [options, N, filterOption]);
  const re = useMemo(() => {
    const v = [];
    const map = new Map();
    W.forEach((opt, F) => {
      const group = opt.group?.trim() || "";
      if (!group) {
        const X = v[v.length - 1];
        if (X && X.group === null) {
          X.items.push({
            opt,
            index: F,
          });
        } else {
          v.push({
            group: null,
            items: [
              {
                opt,
                index: F,
              },
            ],
          });
        }
        return;
      }
      let items = map.get(group);
      if (!items) {
        items = [];
        map.set(group, items);
        v.push({
          group,
          items,
        });
      }
      items.push({
        opt,
        index: F,
      });
    });
    return v;
  }, [W]);
  const Z = useCallback((v) => {
    B(false);
    L("");
    if (v) {
      G.current?.focus();
    }
  }, []);
  useAnchoredPanel({
    open: E,
    anchor: G,
    panelRef: z,
    onClose: Z,
    align,
    gap: 4,
    edge: 8,
    matchWidth,
  });
  const M = useCallback(
    (v = false) => {
      if (disabled) {
        return;
      }
      L("");
      const _ = options.findIndex((w) => w.value === value && !w.disabled);
      I(_ >= 0 ? _ : edgeEnabledIndex(options, v));
      B(true);
    },
    [disabled, options, value],
  );
  const ee = useCallback(
    (v) => {
      if (!v.disabled) {
        onChange(v.value);
        Z(true);
      }
    },
    [onChange, Z],
  );
  useEffect(() => {
    if (!E) {
      return;
    }
    const v = W.findIndex((_) => _.value === value && !_.disabled);
    I(v >= 0 ? v : edgeEnabledIndex(W, false));
  }, [E, W, value]);
  useEffect(() => {
    if (!E || !T) {
      return;
    }
    const v = requestAnimationFrame(() => R.current?.focus());
    return () => cancelAnimationFrame(v);
  }, [E, T]);
  useEffect(() => {
    if (!(!E || b < 0)) {
      K.current[b]?.scrollIntoView?.({
        block: "nearest",
      });
    }
  }, [E, b]);
  const te = useCallback(
    (v, _) => {
      if (!E) {
        if (v.key === "Enter" || v.key === " " || v.key === "ArrowDown") {
          v.preventDefault();
          M(false);
        } else if (v.key === "ArrowUp") {
          v.preventDefault();
          M(true);
        }
        return;
      }
      if (v.key === "ArrowDown") {
        v.preventDefault();
        I((w) => {
          if (w < 0) {
            return edgeEnabledIndex(W, false);
          }
          return nextEnabledIndex(W, w, 1);
        });
      } else if (v.key === "ArrowUp") {
        v.preventDefault();
        I((w) => {
          if (w < 0) {
            return edgeEnabledIndex(W, true);
          }
          return nextEnabledIndex(W, w, -1);
        });
      } else if (v.key === "Home") {
        if (_ && N.length > 0) {
          return;
        }
        v.preventDefault();
        I(edgeEnabledIndex(W, false));
      } else if (v.key === "End") {
        if (_ && N.length > 0) {
          return;
        }
        v.preventDefault();
        I(edgeEnabledIndex(W, true));
      } else if (v.key === "Enter" || (v.key === " " && !_)) {
        v.preventDefault();
        const w = W[b];
        if (w && !w.disabled) {
          ee(w);
        }
      } else {
        if (v.key === "Escape") {
          v.preventDefault();
          Z(true);
        } else if (v.key === "Tab") {
          Z(false);
        }
      }
    },
    [E, M, W, b, ee, Z, N],
  );
  const O = E && b >= 0 ? `${P}-opt-${b}` : undefined;
  const oe = (v) => {
    if (!v) {
      return null;
    }
    if (renderOptionLeading) {
      const _ = renderOptionLeading(v);
      if (_ != null) {
        return _;
      }
    }
    if (v.flagCode) {
      return (
        <Suspense fallback={null}>
          <LazyCountryFlag code={v.flagCode} size="xs" />
        </Suspense>
      );
    }
    if (v.icon) {
      return <I_1 name={v.icon} size="sm" />;
    }
    if (v.tone && v.tone !== "neutral") {
      return <span className="admin-select-tone-dot" data-tone={v.tone} aria-hidden="true" />;
    }
    return null;
  };
  return (
    <>
      {renderTrigger ? (
        renderTrigger({
          open: E,
          listboxId: P,
          triggerRef: G,
          toggle: () => {
            if (E) {
              return Z(false);
            }
            return M(false);
          },
          close: Z,
          onKeyDown: (v) => te(v, false),
        })
      ) : (
        <button
          ref={G}
          id={id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={E}
          aria-controls={E ? P : undefined}
          aria-activedescendant={O}
          aria-label={ariaLabel}
          disabled={disabled}
          data-size={size}
          data-open={E ? "true" : undefined}
          data-placeholder={Q ? undefined : "true"}
          className={`admin-select-trigger${className ? ` ${className}` : ""}`}
          onClick={() => {
            if (E) {
              return Z(false);
            }
            return M(false);
          }}
          onKeyDown={(v) => te(v, false)}
        >
          <span className="admin-select-value">
            {oe(Q)}
            <span className="admin-select-value-text">{Q ? Q.label : placeholder}</span>
            {Q?.codeBadge ? <span className="admin-country-trigger-code">{Q.codeBadge}</span> : null}
          </span>
          <I_1
            name="expand"
            size="xs"
            tone="muted"
            className={`admin-select-chevron${E ? " is-open" : ""}`}
          />
        </button>
      )}
      {E &&
        createPortal(
          <div
            ref={z}
            className={`admin-select-popover ds-popover${popoverClassName ? ` ${popoverClassName}` : ""}`}
            style={
              popoverMinWidth
                ? {
                    minWidth: `${popoverMinWidth}px`,
                  }
                : undefined
            }
            onKeyDown={(v) => te(v, v.target === R.current)}
          >
            {T ? (
              <div className="admin-select-search">
                <I_1 name="search" size="xs" tone="muted" />
                <input
                  ref={R}
                  type="search"
                  className="admin-select-search-input admin-search-own-clear"
                  value={N}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  autoComplete="off"
                  onChange={(v) => L(v.target.value)}
                />
                {N ? (
                  <button
                    type="button"
                    className="admin-select-search-clear"
                    aria-label="清空搜索"
                    onClick={() => {
                      L("");
                      R.current?.focus();
                    }}
                  >
                    <I_1 name="clear-input" size="xs" />
                  </button>
                ) : null}
              </div>
            ) : null}
            <div
              id={P}
              role="listbox"
              aria-label={ariaLabel || placeholder}
              className={`admin-select-list${listClassName ? ` ${listClassName}` : ""}`}
            >
              {W.length === 0 ? (
                <div className="admin-select-empty">{emptyText}</div>
              ) : (
                re.map((v, _) => (
                  <div className="admin-select-group" key={v.group ?? `ungrouped-${_}`}>
                    {v.group ? (
                      <div className="admin-select-group-title" role="presentation">
                        {v.group}
                      </div>
                    ) : null}
                    {v.items.map(({ opt, index }) => {
                      const J = opt.value === value;
                      const j = index === b;
                      const X = optionDataAttr
                        ? {
                            [`data-${optionDataAttr}`]: opt.value,
                          }
                        : {};
                      return (
                        <button
                          ref={(Y) => {
                            K.current[index] = Y;
                          }}
                          id={`${P}-opt-${index}`}
                          type="button"
                          role="option"
                          aria-selected={J}
                          aria-disabled={opt.disabled || undefined}
                          disabled={opt.disabled}
                          data-selected={J ? "true" : undefined}
                          data-highlighted={j ? "true" : undefined}
                          data-tone={opt.tone}
                          {...X}
                          className={`admin-select-option${optionClassName ? ` ${optionClassName}` : ""}`}
                          onMouseEnter={() => {
                            if (!opt.disabled) {
                              I(index);
                            }
                          }}
                          onClick={() => ee(opt)}
                          key={`${opt.value}-${index}`}
                        >
                          {oe(opt)}
                          <span className="admin-select-option-body">
                            <span className="admin-select-option-label">{opt.label}</span>
                            {opt.description ? (
                              <span className="admin-select-option-desc">{opt.description}</span>
                            ) : null}
                          </span>
                          {opt.codeBadge ? (
                            <span className="admin-country-option-code">{opt.codeBadge}</span>
                          ) : null}
                          {J ? <I_1 name="selected" size="xs" tone="accent" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
function Switch({ checked, onChange, label, disabled = false, busy = false, id, className = "" }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className={`ds-switch${className ? ` ${className}` : ""}`}
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={() => {
        if (!disabled && !busy) {
          onChange(!checked);
        }
      }}
    />
  );
}
const Input = forwardRef(function ({ size = "md", mono = false, className = "", type = "text", ...rest }, o) {
  const l = ["admin-input", size === "sm" ? "admin-input-sm" : "", mono ? "admin-mono" : "", className]
    .filter(Boolean)
    .join(" ");
  return <input ref={o} type={type} className={l} {...rest} />;
});
function numericInputMode(min, step) {
  if (min === undefined || min === "" || !(Number(min) >= 0)) {
    return undefined;
  }
  if (step === "any" || (step !== undefined && !Number.isInteger(Number(step)))) {
    return "decimal";
  }
  return "numeric";
}
const NumberInput = forwardRef(function (
  { size = "md", short = false, className = "", min, step, ...rest },
  l,
) {
  const f = [
    "admin-input",
    "admin-mono",
    size === "sm" ? "admin-input-sm" : "",
    short ? "admin-input-short" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <input
      ref={l}
      type="number"
      inputMode={numericInputMode(min, step)}
      min={min}
      step={step}
      className={f}
      {...rest}
    />
  );
});
const Textarea = forwardRef(function ({ mono = false, className = "", ...rest }, i) {
  const s = ["admin-textarea", mono ? "admin-mono" : "", className].filter(Boolean).join(" ");
  return <textarea ref={i} className={s} {...rest} />;
});
export { Textarea };
function SettingRow({ title, description, icon, badge, disabled = false, onClick, control, className = "" }) {
  return (
    <div
      className={`admin-setting-row${onClick ? " is-interactive" : ""}${className ? ` ${className}` : ""}`}
      data-disabled={disabled ? "true" : undefined}
      role={onClick ? "button" : undefined}
      tabIndex={onClick && !disabled ? 0 : undefined}
      onClick={onClick && !disabled ? onClick : undefined}
      onKeyDown={
        onClick && !disabled
          ? (f) => {
              if (f.key === "Enter" || f.key === " ") {
                f.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className="admin-setting-row-main">
        {icon ? <I_1 name={icon} size="base" tone="muted" /> : null}
        <div className="admin-setting-row-text">
          <div className="admin-setting-row-title">
            <span>{title}</span>
            {badge}
          </div>
          {description ? <div className="admin-setting-row-desc">{description}</div> : null}
        </div>
      </div>
      {control ? <div className="admin-setting-row-control">{control}</div> : null}
    </div>
  );
}
function KeyValueGrid({ items, columns = 2, className = "" }) {
  return (
    <dl className={`admin-kv${columns === 1 ? " admin-kv-single" : ""}${className ? ` ${className}` : ""}`}>
      {items.map((r) => (
        <div className={`admin-kv-item${r.fullWidth ? " admin-kv-full" : ""}`} key={r.key}>
          <dt className="admin-kv-label">{r.label}</dt>
          <dd className={`admin-kv-value${r.mono ? " admin-mono" : ""}`}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
function FormDrawerFooter({
  onCancel,
  cancelGuard = true,
  cancelLabel = "取消",
  submitLabel = "保存",
  submittingLabel = "正在保存…",
  formId,
  onSubmit,
  busy = false,
  submitDisabled = false,
  submitTone = "primary",
  submitIcon = "save",
  left,
  extra,
}) {
  const d = useDrawerGuard();
  return (
    <div className="admin-drawer-foot">
      {left ? <div className="admin-drawer-foot-left">{left}</div> : null}
      <div className="admin-drawer-foot-actions">
        {extra}
        {onCancel ? (
          <Button
            disabled={busy}
            onClick={() => {
              if (onCancel) {
                if (cancelGuard && d) {
                  d(onCancel);
                } else {
                  onCancel();
                }
              }
            }}
          >
            {cancelLabel}
          </Button>
        ) : null}
        {formId || onSubmit ? (
          <Button
            type={formId ? "submit" : "button"}
            form={formId}
            variant={submitTone === "primary" ? "primary" : "default"}
            tone={submitTone === "danger" ? "danger" : "default"}
            icon={submitIcon}
            loading={busy}
            disabled={submitDisabled}
            onClick={formId ? undefined : onSubmit}
          >
            {busy ? submittingLabel : submitLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
function Banner({
  tone = "warning",
  icon,
  children,
  actions,
  role = tone === "danger" || tone === "warning" ? "alert" : "status",
  className = "",
}) {
  const o =
    tone === "danger" ? "error" : tone === "success" ? "success" : tone === "warning" ? "warning" : "info";
  const tone_1 =
    tone === "danger" ? "danger" : tone === "success" ? "success" : tone === "warning" ? "warning" : "accent";
  return (
    <div className={`admin-banner${className ? ` ${className}` : ""}`} data-tone={tone} role={role}>
      <I_1 name={icon ?? o} size="sm" tone={tone_1} />
      <div className="admin-banner-body">{children}</div>
      {actions ? <div className="admin-banner-actions">{actions}</div> : null}
    </div>
  );
}
function FormFields({ fields, values, errors, disabled = false, idPrefix = "field", onChange }) {
  const o = (l) => {
    if (l.visible && !l.visible(values)) {
      return null;
    }
    const id = `${idPrefix}-${l.key}`;
    const c = values[l.key];
    const disabled_1 = disabled || l.disabled;
    const error = errors?.[l.key];
    if (l.kind === "switch") {
      return (
        <FormField label={l.label} hint={l.hint} error={error} layout="inline" key={l.key}>
          <Switch checked={!!c} disabled={disabled_1} label={l.label} onChange={(m) => onChange(l.key, m)} />
        </FormField>
      );
    }
    if (l.kind === "checkbox") {
      return (
        <Checkbox
          id={id}
          checked={!!c}
          disabled={disabled_1}
          label={l.label}
          description={typeof l.hint === "string" ? l.hint : undefined}
          onChange={(m) => onChange(l.key, m)}
          key={l.key}
        />
      );
    }
    return (
      <FormField
        label={l.label}
        htmlFor={l.kind === "segmented" ? undefined : id}
        hint={l.hint}
        error={error}
        required={l.required}
        key={l.key}
      >
        {l.kind === "segmented" ? (
          <SegmentedControl
            ariaLabel={l.ariaLabel ?? l.label}
            value={String(c ?? "")}
            options={l.options ?? []}
            onChange={(m) => onChange(l.key, m)}
          />
        ) : l.kind === "select" ? (
          <Select
            id={id}
            ariaLabel={l.ariaLabel ?? l.label}
            value={String(c ?? "")}
            options={l.options ?? []}
            disabled={disabled_1}
            onChange={(m) => onChange(l.key, m)}
          />
        ) : l.kind === "textarea" ? (
          <Textarea
            id={id}
            value={String(c ?? "")}
            placeholder={l.placeholder}
            rows={l.rows ?? 4}
            mono={l.mono}
            disabled={disabled_1}
            onChange={(m) => onChange(l.key, m.target.value)}
          />
        ) : l.kind === "number" ? (
          <NumberInput
            id={id}
            value={c == null ? "" : String(c)}
            min={l.min}
            max={l.max}
            step={l.step}
            placeholder={l.placeholder}
            disabled={disabled_1}
            onChange={(m) => onChange(l.key, m.target.value)}
          />
        ) : (
          <>
            <Input
              id={id}
              type={l.kind}
              value={String(c ?? "")}
              placeholder={l.placeholder}
              mono={l.mono}
              required={l.required}
              disabled={disabled_1}
              autoComplete={l.autoComplete ?? (l.kind === "password" ? "new-password" : undefined)}
              list={l.suggestions ? `${id}-list` : undefined}
              onChange={(m) => onChange(l.key, m.target.value)}
            />
            {l.suggestions ? (
              <datalist id={`${id}-list`}>
                {l.suggestions.map((m) => (
                  <option value={m.value} key={m.value}>
                    {m.label}
                  </option>
                ))}
              </datalist>
            ) : null}
          </>
        )}
      </FormField>
    );
  };
  return (
    <div className="admin-form-stack">
      {fields.map((l) => {
        if ("key" in l) {
          return o(l);
        }
        return (
          <div
            className={`grid grid-cols-1 ${l.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"} gap-3 items-start`}
            key={l[0]?.key}
          >
            {l.map(o)}
          </div>
        );
      })}
    </div>
  );
}
export { FormFields };
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100, "all"];
function pageSizeLabels(pageSizeOptions) {
  return pageSizeOptions.map((n) => ({
    value: String(n),
    label: n === "all" ? "全部" : `${n} 条/页`,
  }));
}
function pageNumbers(e, length) {
  if (length <= 7) {
    return Array.from(
      {
        length,
      },
      (s, o) => o + 1,
    );
  }
  const a = [1];
  const r = Math.max(2, e - 1);
  const i = Math.min(length - 1, e + 1);
  if (r > 2) {
    a.push("ellipsis-left");
  }
  for (let s = r; s <= i; s += 1) {
    a.push(s);
  }
  if (i < length - 1) {
    a.push("ellipsis-right");
  }
  a.push(length);
  return a;
}
function Pagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  disabled = false,
  ariaLabel = "列表分页",
  showJump = true,
  className = "",
}) {
  const u = useId();
  const p = pageSize === "all" ? Math.max(1, totalItems) : Math.max(1, pageSize);
  const m = Math.max(1, Math.ceil(totalItems / p));
  const d = Math.min(Math.max(1, currentPage), m);
  const g = totalItems === 0 ? 0 : (d - 1) * p + 1;
  const h = Math.min(d * p, totalItems);
  const [y, S] = useState(String(d));
  useEffect(() => {
    S(String(d));
  }, [d]);
  const options = useMemo(() => pageSizeLabels(pageSizeOptions), [pageSizeOptions]);
  const C = useMemo(() => pageNumbers(d, m), [d, m]);
  if (totalItems <= 0) {
    return null;
  }
  const onSubmit = (k) => {
    k.preventDefault();
    if (disabled) {
      return;
    }
    const D = Math.trunc(Number(y.trim()));
    if (!Number.isFinite(D) || D < 1) {
      S(String(d));
      return;
    }
    const P = Math.min(m, Math.max(1, D));
    S(String(P));
    if (P !== d) {
      onPageChange(P);
    }
  };
  return (
    <div className={`admin-pagination${className ? ` ${className}` : ""}`} data-list-role="footer">
      <div className="admin-pagination-info">
        <span data-list-role="range">{`${g}–${h} / ${totalItems}`}</span>
        <span aria-hidden="true">·</span>
        <span data-list-role="summary">{`第 ${d} / ${m} 页`}</span>
      </div>
      <div className="admin-pagination-controls">
        {onPageSizeChange ? (
          <div className="admin-pagination-size">
            <Select
              size="sm"
              value={String(pageSize)}
              options={options}
              searchable={false}
              disabled={disabled}
              ariaLabel="每页条数"
              popoverMinWidth={112}
              className="admin-page-size-select"
              onChange={(k) => onPageSizeChange(normalizePageSize(k))}
            />
          </div>
        ) : null}
        {m > 1 ? (
          <>
            <nav className="admin-pagination-actions" aria-label={ariaLabel}>
              <button
                type="button"
                className="ds-button"
                data-variant="ghost"
                data-size="sm"
                data-shape="square"
                aria-label="首页"
                data-tooltip="首页"
                disabled={disabled || d <= 1}
                onClick={() => onPageChange(1)}
              >
                <I_1 name="first-page" size="xs" />
              </button>
              <button
                type="button"
                className="ds-button"
                data-variant="ghost"
                data-size="sm"
                data-shape="square"
                aria-label="上一页"
                data-tooltip="上一页"
                disabled={disabled || d <= 1}
                onClick={() => onPageChange(Math.max(1, d - 1))}
              >
                <I_1 name="previous" size="xs" />
                <span className="sr-only">上一页</span>
              </button>
              <div className="admin-pagination-pages" role="group" aria-label="页码">
                {C.map((k) => {
                  if (typeof k === "number") {
                    return (
                      <button
                        type="button"
                        className="ds-button admin-page-num"
                        data-variant={k === d ? "primary" : "ghost"}
                        data-size="sm"
                        aria-label={`第 ${k} 页`}
                        aria-current={k === d ? "page" : undefined}
                        disabled={disabled || k === d}
                        onClick={() => onPageChange(k)}
                        key={k}
                      >
                        {k}
                      </button>
                    );
                  }
                  return (
                    <span className="admin-page-ellipsis" aria-hidden="true" key={k}>
                      …
                    </span>
                  );
                })}
              </div>
              <button
                type="button"
                className="ds-button"
                data-variant="ghost"
                data-size="sm"
                data-shape="square"
                aria-label="下一页"
                data-tooltip="下一页"
                disabled={disabled || d >= m}
                onClick={() => onPageChange(Math.min(m, d + 1))}
              >
                <I_1 name="next" size="xs" />
                <span className="sr-only">下一页</span>
              </button>
              <button
                type="button"
                className="ds-button"
                data-variant="ghost"
                data-size="sm"
                data-shape="square"
                aria-label="末页"
                data-tooltip="末页"
                disabled={disabled || d >= m}
                onClick={() => onPageChange(m)}
              >
                <I_1 name="last-page" size="xs" />
              </button>
            </nav>
            {showJump ? (
              <form className="admin-pagination-jump" data-list-role="jump-wrap" onSubmit={onSubmit}>
                <label className="admin-jump-label" htmlFor={u}>
                  跳转到
                </label>
                <input
                  id={u}
                  type="text"
                  inputMode="numeric"
                  className="admin-input admin-input-sm admin-jump-input"
                  data-list-role="jump-input"
                  aria-label="跳转到页码"
                  value={y}
                  disabled={disabled}
                  onChange={(k) => S(k.target.value.replace(/[^\d]/g, ""))}
                />
                <button
                  type="submit"
                  className="ds-button"
                  data-size="sm"
                  data-list-role="jump"
                  disabled={disabled}
                >
                  跳转
                </button>
              </form>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
function ListToolbar({
  search = "",
  onSearchChange,
  searchPlaceholder = "搜索",
  searchAriaLabel = "搜索",
  searchInputRef,
  filters,
  actions,
  children,
  className = "",
}) {
  const c = useRef(false);
  return (
    <div className={`admin-toolbar${className ? ` ${className}` : ""}`}>
      <div className="admin-toolbar-left">
        {onSearchChange ? (
          <div className="admin-toolbar-search">
            <I_1 name="search" size="sm" tone="muted" className="admin-toolbar-search-icon" />
            <input
              ref={searchInputRef}
              type="search"
              className="admin-toolbar-search-input admin-search-own-clear"
              value={search}
              placeholder={searchPlaceholder}
              aria-label={searchAriaLabel}
              onCompositionStart={(u) => {
                c.current = true;
                onSearchChange(u.currentTarget.value, {
                  composing: true,
                });
              }}
              onCompositionEnd={(u) => {
                c.current = false;
                onSearchChange(u.currentTarget.value, {
                  composing: false,
                });
              }}
              onChange={(u) => {
                const composing = c.current || !!(u.isComposing || u.nativeEvent?.isComposing);
                onSearchChange(u.target.value, {
                  composing,
                });
              }}
            />
            {search ? (
              <button
                type="button"
                className="admin-toolbar-search-clear"
                aria-label="清空搜索"
                onClick={() => {
                  c.current = false;
                  onSearchChange("", {
                    composing: false,
                  });
                }}
              >
                <I_1 name="clear-input" size="xs" />
              </button>
            ) : null}
          </div>
        ) : null}
        {filters ? <div className="admin-toolbar-filters">{filters}</div> : null}
        {children}
      </div>
      {actions ? <div className="admin-toolbar-actions">{actions}</div> : null}
    </div>
  );
}
function ListView({
  list,
  searchPlaceholder,
  searchAriaLabel,
  filters = [],
  filterClassName,
  staleBanner,
  errorBlock,
  extraActions,
  emptyTitle,
  filteredEmptyTitle,
  paginationLabel,
  onRefresh,
  totalItems,
  pageSizeOptions,
  loading,
  ...rest
}) {
  useEffect(() => {
    if (loading || errorBlock) {
      return;
    }
    const S = Math.max(1, Math.ceil(totalItems / Math.max(1, list.pageSize)));
    if (list.page > S) {
      list.setPage(S);
    }
  }, [loading, errorBlock, totalItems, list.page, list.pageSize, list.setPage]);
  const y = !!(errorBlock && rest.rows.length === 0 && !loading);
  return (
    <>
      <ListToolbar
        search={list.search}
        onSearchChange={list.setSearch}
        searchPlaceholder={searchPlaceholder}
        searchAriaLabel={searchAriaLabel}
        filters={filters.map((S) => (
          <Select
            size="sm"
            className={filterClassName}
            ariaLabel={S.ariaLabel}
            value={list.filters[S.key] ?? ""}
            options={S.options}
            onChange={(A) => list.setFilter(S.key, A)}
            key={S.key}
          />
        ))}
        actions={
          <>
            {extraActions}
            <Button size="sm" icon="refresh" onClick={onRefresh}>
              刷新
            </Button>
          </>
        }
      />
      {staleBanner}
      {y ? (
        <div className="admin-table-state">{errorBlock}</div>
      ) : (
        <>
          <DataTable
            {...rest}
            loading={loading}
            empty={
              list.isFiltering
                ? {
                    title: filteredEmptyTitle,
                    action: {
                      label: "清空筛选",
                      onClick: list.clear,
                    },
                  }
                : {
                    title: emptyTitle,
                    action: {
                      label: "刷新",
                      onClick: onRefresh,
                    },
                  }
            }
          />
          <Pagination
            totalItems={totalItems}
            currentPage={list.page}
            pageSize={list.pageSize}
            pageSizeOptions={pageSizeOptions}
            ariaLabel={paginationLabel}
            onPageChange={list.setPage}
            onPageSizeChange={list.setPageSize}
          />
        </>
      )}
    </>
  );
}
export { ListView };
function PageHeader({ title, subtitle, description, badge, actions, children, className = "" }) {
  const l = subtitle ?? description;
  return (
    <header className={`admin-page-header glass-card${className ? ` ${className}` : ""}`}>
      <div className="admin-page-header-row">
        <div className="admin-page-header-main">
          <div className="admin-page-header-title-wrap">
            <h1 className="admin-page-header-title">{title}</h1>
            {badge ? <div className="admin-page-header-badge">{badge}</div> : null}
          </div>
          {l ? <p className="admin-page-header-desc">{l}</p> : null}
        </div>
        {actions ? <div className="admin-page-header-actions">{actions}</div> : null}
      </div>
      {children ? <div className="admin-page-header-extra">{children}</div> : null}
    </header>
  );
}
function QueryView({ query, errorTitle, lines = 3, size, children }) {
  if (query.data !== undefined) {
    return <>{children(query.data)}</>;
  }
  if (query.loading || !query.error) {
    return <CA_2 count={lines} />;
  }
  return (
    <R_1 error={query.error} fallbackTitle={errorTitle} onRetry={() => void query.reload()} size={size} />
  );
}
export { QueryView };
function ChoiceGroup({
  value,
  onChange,
  options,
  variant = "inline",
  name,
  ariaLabel,
  className = "",
  disabled = false,
}) {
  const f = useRef([]);
  const c = options.findIndex((h) => !disabled && !h.disabled);
  const u = options.findIndex((h) => h.value === value && !disabled && !h.disabled);
  const p = u >= 0 ? u : c;
  const m = useCallback(
    (h, y) => {
      const options_length = options.length;
      if (options_length === 0) {
        return;
      }
      let A = -1;
      if (y === "first") {
        A = options.findIndex(($) => !disabled && !$.disabled);
      } else if (y === "last") {
        for (let $ = options_length - 1; $ >= 0; $ -= 1) {
          if (!disabled && !options[$]?.disabled) {
            A = $;
            break;
          }
        }
      } else {
        for (let $ = 1; $ <= options_length; $ += 1) {
          const k = (h + y * $ + options_length) % options_length;
          if (!disabled && !options[k]?.disabled) {
            A = k;
            break;
          }
        }
      }
      if (A < 0) {
        return;
      }
      const C = options[A];
      if (C) {
        f.current[A]?.focus();
        if (C.value !== value) {
          onChange(C.value);
        }
      }
    },
    [disabled, options, value, onChange],
  );
  const d = useCallback(
    (h, y) => {
      if (h.key === "ArrowRight" || h.key === "ArrowDown") {
        h.preventDefault();
        m(y, 1);
      } else if (h.key === "ArrowLeft" || h.key === "ArrowUp") {
        h.preventDefault();
        m(y, -1);
      } else if (h.key === "Home") {
        h.preventDefault();
        m(y, "first");
      } else if (h.key === "End") {
        h.preventDefault();
        m(y, "last");
      }
    },
    [m],
  );
  const g =
    variant === "segmented"
      ? `ds-segmented admin-radio-group admin-radio-group-segmented${className ? ` ${className}` : ""}`
      : `admin-radio-group admin-radio-group-${variant}${className ? ` ${className}` : ""}`;
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      data-name={name}
      data-variant={variant}
      className={g}
    >
      {options.map((h, y) => {
        const S = h.value === value;
        const A = disabled || !!h.disabled;
        const tabIndex = A ? -1 : y === p ? 0 : -1;
        if (variant === "segmented") {
          return (
            <button
              ref={($) => {
                f.current[y] = $;
              }}
              type="button"
              role="radio"
              aria-checked={S}
              aria-disabled={A || undefined}
              disabled={A}
              tabIndex={tabIndex}
              data-active={S ? "true" : undefined}
              onClick={() => {
                if (!A && h.value !== value) {
                  onChange(h.value);
                }
              }}
              onKeyDown={($) => d($, y)}
              key={h.value}
            >
              {h.label}
            </button>
          );
        }
        return (
          <button
            ref={($) => {
              f.current[y] = $;
            }}
            type="button"
            role="radio"
            aria-checked={S}
            aria-disabled={A || undefined}
            disabled={A}
            tabIndex={tabIndex}
            data-checked={S ? "true" : undefined}
            className="admin-radio-option"
            onClick={() => {
              if (!A && h.value !== value) {
                onChange(h.value);
              }
            }}
            onKeyDown={($) => d($, y)}
            key={h.value}
          >
            <span className="admin-radio-indicator" aria-hidden="true">
              <span className="admin-radio-dot" />
            </span>
            <span className="admin-radio-body">
              <span className="admin-radio-label">{h.label}</span>
              {h.description ? <span className="admin-radio-desc">{h.description}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
export { ChoiceGroup };
const SETTINGS_DOMAINS = [
  {
    id: "general",
    label: "常规设置",
    href: "/admin/settings#basic",
  },
  {
    id: "appearance",
    label: "外观与前台",
    href: "/admin/personalization",
  },
  {
    id: "security",
    label: "安全与访问",
    href: "/admin/security-settings",
  },
  {
    id: "data",
    label: "数据与存储",
    href: "/admin/settings#tab-database",
  },
];
const SETTINGS_DOMAIN_LABELS = {
  general: "常规设置",
  appearance: "外观与前台",
  security: "安全与访问",
  data: "数据与存储",
};
const SETTINGS_INDEX = [
  {
    id: "site-url",
    domain: "general",
    title: "站点网址",
    description: "用于通知链接、分享页与被控 Agent 接入命令",
    href: "/admin/settings#basic",
    keywords: "域名 url 网址 链接 callback",
  },
  {
    id: "performance-mode",
    domain: "general",
    title: "采集与刷新频率",
    description: "调节节能、平衡、高性能三档轮询与推送间隔",
    href: "/admin/settings#basic",
    keywords: "性能 档位 轮询 推送 频率 刷新 节能",
  },
  {
    id: "agent-link",
    domain: "general",
    title: "Agent 长连接",
    description: "WebSocket 实时上报与远程控制通道",
    href: "/admin/settings#basic",
    keywords: "websocket ws 长连接 探针 agent 通道",
  },
  {
    id: "ip-location",
    domain: "general",
    title: "IP 归属查询",
    description: "节点地区、ASN 与运营商解析数据源策略",
    href: "/admin/settings#basic",
    keywords: "geoip 地区 国家 归属地 运营商 ipdata proxycheck",
  },
  {
    id: "panel-version",
    domain: "general",
    title: "面板版本与通道",
    description: "查看主控更新并切换正式、开发或内测通道",
    href: "/admin/settings#basic",
    keywords: "升级 更新 版本 通道 stable dev alpha 镜像",
  },
  {
    id: "onboarding-guide",
    domain: "general",
    title: "新手引导",
    description: "在控制台重新显示初次配置引导",
    href: "/admin/settings#basic",
    keywords: "向导 引导 onboarding",
  },
  {
    id: "debug-legacy",
    domain: "general",
    title: "调试模式",
    description: "输出详细排障日志",
    href: "/admin/settings#basic",
    keywords: "debug 调试 日志",
  },
  {
    id: "color-scheme",
    domain: "appearance",
    title: "默认明暗",
    description: "访客首次进入时的日间、夜间或跟随系统主题",
    href: "/admin/personalization",
    keywords: "主题 暗黑 浅色 日间 夜间 明暗",
  },
  {
    id: "brand-theme",
    domain: "appearance",
    title: "站点名称、品牌与配色",
    description: "修改站点名称、页头 Logo、配色包与自定义颜色",
    href: "/admin/personalization#brand",
    keywords: "站点名称 标题 logo 图标 favicon 配色 品牌 主题色",
  },
  {
    id: "wallpaper",
    domain: "appearance",
    title: "背景壁纸",
    description: "选择预设壁纸、静态图片、动态视频或随机 API",
    href: "/admin/personalization#wallpaper",
    keywords: "壁纸 背景 图片 视频 素材 亮度 模糊",
  },
  {
    id: "glassmorphism",
    domain: "appearance",
    title: "毛玻璃效果",
    description: "调节卡片模糊度、饱和度、透明度与日间自动提亮",
    href: "/admin/personalization#glass",
    keywords: "毛玻璃 玻璃 透明 模糊 饱和度",
  },
  {
    id: "page-transitions",
    domain: "appearance",
    title: "页面切换动画",
    description: "控制前台页面切换时的过渡动效",
    href: "/admin/personalization",
    keywords: "动画 动效 切换 过渡",
  },
  {
    id: "screen-theme",
    domain: "appearance",
    title: "大屏主题（Orbit）",
    description: "配置独立全屏观测大屏风格、地球纹理与强调色",
    href: "/admin/personalization#screen",
    keywords: "大屏 tron orbit 3d 地球 展示",
  },
  {
    id: "home-fields",
    domain: "appearance",
    title: "服务器列表与默认视图",
    description: "卡片或列表视图、排序规则、三网延迟与字段显示",
    href: "/admin/personalization#fields",
    keywords: "卡片 列表 视图 排序 三网 延迟 丢包 流量 到期",
  },
  {
    id: "home-stats",
    domain: "appearance",
    title: "首页节点统计与网络统计",
    description: "控制首页顶部节点概况与实时总带宽卡片显隐",
    href: "/admin/personalization",
    keywords: "统计 概况 带宽 流量 节点 首页",
  },
  {
    id: "asset-preview",
    domain: "appearance",
    title: "资产预览",
    description: "控制首页资产统计卡片、价值口径、小数位与滚动动画",
    href: "/admin/personalization#asset",
    keywords: "资产 金额 价值 价格 汇总 费用 溢价 总溢价",
  },
  {
    id: "region-map",
    domain: "appearance",
    title: "地区分布与地图",
    description: "按地区筛选节点并控制 2D / 3D 地图及手机显隐",
    href: "/admin/personalization#region",
    keywords: "地图 地球 地区 国家 国旗 筛选",
  },
  {
    id: "nav-public",
    domain: "appearance",
    title: "前台导航与顶部导航行为",
    description: "设置顶栏固定或随滚动隐藏、导航排序与自定义外链",
    href: "/admin/personalization#nav-public",
    keywords: "导航 菜单 顶栏 外链",
  },
  {
    id: "nav-node",
    domain: "appearance",
    title: "节点详情标签",
    description: "调整节点详情页信息标签和管理员工具显示顺序",
    href: "/admin/personalization#nav-node",
    keywords: "节点 详情 标签 终端 路由",
  },
  {
    id: "nav-admin",
    domain: "appearance",
    title: "后台菜单定制",
    description: "调整左侧管理菜单项显隐与插件子菜单排序",
    href: "/admin/personalization#nav-admin",
    keywords: "后台 菜单 侧边栏 排序",
  },
  {
    id: "footer",
    domain: "appearance",
    title: "页脚与版权声明",
    description: "配置页脚推广码、内建项、自定义外链与备案文字",
    href: "/admin/personalization#footer",
    keywords: "页脚 版权 备案 链接 推广码",
  },
  {
    id: "custom-css",
    domain: "appearance",
    title: "自定义 CSS 与恢复默认外观",
    description: "向访客前台注入自定义样式，或一键恢复默认外观",
    href: "/admin/personalization#advanced",
    keywords: "css 样式 代码 重置 恢复 默认",
  },
  {
    id: "two-factor",
    domain: "security",
    title: "双重认证（2FA）",
    description: "配置动态码 App（TOTP）、Telegram 确认、邮件验证与备用码",
    href: "/admin/security-settings#totp",
    keywords: "2fa 两步验证 totp 验证码 备用码 telegram 邮件",
  },
  {
    id: "login-entry",
    domain: "security",
    title: "动态登录入口",
    description: "启用自定义随机管理登录路径以减少探测扫描",
    href: "/admin/security-settings#login-entry",
    keywords: "登录 路径 入口 动态 地址",
  },
  {
    id: "captcha",
    domain: "security",
    title: "人机验证（Captcha）",
    description: "配置 Cap 或 Cloudflare Turnstile 防自动化登录验证",
    href: "/admin/security-settings#captcha",
    keywords: "captcha 人机验证 turnstile cap 验证码",
  },
  {
    id: "github-auth",
    domain: "security",
    title: "GitHub 登录与密码登录",
    description: "配置 GitHub OAuth 绑定、禁用密码登录与 2FA 信任",
    href: "/admin/security-settings#github",
    keywords: "github oauth 登录 禁用密码",
  },
  {
    id: "passkeys",
    domain: "security",
    title: "通行密钥（Passkey）",
    description: "管理指纹、面容或硬件安全密钥免密登录",
    href: "/admin/security-settings#passkeys",
    keywords: "passkey webauthn 生物 硬件 指纹 免密",
  },
  {
    id: "change-password",
    domain: "security",
    title: "修改管理员密码",
    description: "更新管理后台登录密码",
    href: "/admin/security-settings#change-password",
    keywords: "密码 改密 账号 口令",
  },
  {
    id: "sessions",
    domain: "security",
    title: "活跃会话管理",
    description: "查看已登录浏览器会话并踢出其他设备或全部下线",
    href: "/admin/security-settings#sessions",
    keywords: "会话 设备 登录 下线 踢出",
  },
  {
    id: "remote-ops",
    domain: "security",
    title: "网页终端与远程 MCP",
    description: "统一管理 WebSSH 与 MCP 令牌",
    href: "/admin/security-settings#security-group-remote",
    keywords: "webssh 终端 mcp 远程 令牌",
  },
  {
    id: "site-access",
    domain: "security",
    title: "站点访问模式与口令",
    description: "切换公开、口令访问或严格私有模式并签发临时访问令牌",
    href: "/admin/access-control",
    keywords: "公开 私有 口令 访客 访问控制 权限",
  },
  {
    id: "guest-visibility",
    domain: "security",
    title: "游客可见范围",
    description: "设置访客能否查看节点详情、服务器标签、资产金额和收机溢价",
    href: "/admin/security-settings#security-group-guest",
    keywords: "游客 隐私 可见 价格 费用 标签 详情 隐藏 收机 溢价",
  },
  {
    id: "share-tokens",
    domain: "security",
    title: "节点分享链接",
    description: "创建带过期时间的单节点公开分享链接并查看访问日志",
    href: "/admin/stats-share-tokens",
    keywords: "分享 链接 token 外链",
  },
  {
    id: "http-network-security",
    domain: "security",
    title: "HTTPS、域名分离、CSP 与 SSH 凭据加密",
    description: "安全响应头、前后台分域、外部脚本白名单与凭据密钥轮转",
    href: "/admin/security-settings#security-access",
    keywords: "https hsts csp 白名单 域名分离 ssh 加密 轮转",
  },
  {
    id: "db-engine",
    domain: "data",
    title: "数据库引擎与 PostgreSQL 切换",
    description: "查看数据库占用、增长趋势或一键迁移至 PostgreSQL",
    href: "/admin/settings#tab-database",
    keywords: "数据库 sqlite postgres pg 迁移 切换 容量 存储",
  },
  {
    id: "db-backup",
    domain: "data",
    title: "数据库备份、恢复与 WebDAV",
    description: "立即备份、上传热恢复、保护副本管理与 WebDAV 远程同步",
    href: "/admin/settings#tab-database",
    keywords: "备份 恢复 webdav 导出 上传 快照",
  },
  {
    id: "storage-retention",
    domain: "data",
    title: "存储保留策略与数据清理",
    description: "按分类配置网络、负载、日志保留天数，执行清理与空间压缩",
    href: "/admin/settings#tab-database",
    keywords: "保留 清理 压缩 wal vacuum 日志 历史",
  },
];
function searchSettings(e) {
  const n = e.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (n.length === 0) {
    return [];
  }
  return SETTINGS_INDEX.filter((a) => {
    const r = SETTINGS_DOMAIN_LABELS[a.domain];
    const i = `${a.title} ${a.description} ${a.keywords} ${r}`.toLowerCase();
    return n.every((s) => i.includes(s));
  });
}
function SettingsStripItem({ item, index }) {
  const a = !!item.loading;
  const r = useEmerge(a);
  const style =
    r && index > 0
      ? {
          "--ds-emerge-delay": `${Math.min(index * 24, 72)}ms`,
        }
      : undefined;
  const s = (
    <>
      <div className="admin-settings-strip-top">
        <span className="admin-settings-strip-label">
          {item.dot || a ? (
            <span className="admin-settings-dot" data-tone={a ? "neutral" : item.dot} aria-hidden="true" />
          ) : null}
          <span>{item.label}</span>
        </span>
        {item.actionLabel && !a ? (
          <span className="admin-settings-strip-action">{item.actionLabel}</span>
        ) : null}
      </div>
      <div className={`admin-settings-strip-value${r ? " ds-value-emerge" : ""}`} style={style}>
        {a ? <span className="ds-skel-inline admin-sg-skel-strip-val" aria-hidden="true" /> : item.value}
      </div>
      {a || item.meta ? (
        <div className={`admin-settings-strip-meta${r ? " ds-value-emerge" : ""}`} style={style}>
          {a ? <span className="ds-skel-inline admin-sg-skel-strip-meta" aria-hidden="true" /> : item.meta}
        </div>
      ) : null}
    </>
  );
  if (item.onClick && !a) {
    return (
      <button
        type="button"
        className="admin-settings-strip-cell is-interactive"
        data-active={item.active ? "true" : undefined}
        onClick={item.onClick}
      >
        {s}
      </button>
    );
  }
  return (
    <div
      className="admin-settings-strip-cell"
      data-active={item.active ? "true" : undefined}
      aria-busy={a || undefined}
    >
      {s}
    </div>
  );
}
function SettingsStrip({ items, className = "" }) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div
      className={`admin-settings-strip glass-card${className ? ` ${className}` : ""}`}
      data-cols={items.length}
      data-vt-slot="strip"
    >
      <div className="admin-settings-strip-inner">
        {items.map((item, r) => (
          <SettingsStripItem item={item} index={r} key={item.key} />
        ))}
      </div>
    </div>
  );
}
function SettingsSection({ id, title, description, action, highlight = false, className = "", children }) {
  return (
    <section
      id={id}
      className={`admin-sg-section${highlight ? " is-highlighted" : ""}${className ? ` ${className}` : ""}`}
    >
      <div className="admin-sg-section-head">
        <div className="admin-sg-section-titles">
          <h2 className="admin-sg-section-title">{title}</h2>
          {description ? <p className="admin-sg-section-desc">{description}</p> : null}
        </div>
        {action ? <div className="admin-sg-section-action">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
export { SettingsSection };
function SettingsGrid({ columns = 2, className = "", children }) {
  return (
    <div className={`admin-sg-grid glass-card${className ? ` ${className}` : ""}`} data-cols={columns}>
      <div className="admin-sg-grid-inner">{children}</div>
    </div>
  );
}
export { SettingsGrid };
function SettingsCell({
  id,
  title,
  description,
  badge,
  leading,
  summary,
  summaryDot,
  control,
  expandedContent,
  expanded = false,
  disabled = false,
  loading = false,
  loadingSlot = "action",
  descriptionLoading = false,
  span = "auto",
  onClick,
  className = "",
}) {
  const S = useEmerge(loading);
  const A = useEmerge(descriptionLoading);
  const C = !!onClick && !disabled && !loading;
  const $ = span === "full" || (!loading && expanded && !!expandedContent);
  const k = loadingSlot === "switch" ? "pill" : loadingSlot === "summary" ? undefined : "control";
  return (
    <div
      id={id}
      className={`admin-sg-cell${C ? " is-interactive" : ""}${$ ? " is-full" : ""}${className ? ` ${className}` : ""}`}
      data-disabled={disabled && !loading ? "true" : undefined}
      data-expanded={!loading && expanded ? "true" : undefined}
      aria-busy={loading || undefined}
    >
      <div
        className="admin-sg-cell-row"
        role={C ? "button" : undefined}
        tabIndex={C ? 0 : undefined}
        onClick={C ? onClick : undefined}
        onKeyDown={
          C
            ? (D) => {
                if (D.key === "Enter" || D.key === " ") {
                  D.preventDefault();
                  onClick?.();
                }
              }
            : undefined
        }
      >
        <div className="admin-sg-cell-main">
          {leading ? <div className="admin-sg-cell-leading">{leading}</div> : null}
          <div className="admin-sg-cell-text">
            <div className="admin-sg-cell-title">
              <span>{title}</span>
              {!loading && badge ? (
                S ? (
                  <span className="inline-flex items-center ds-value-emerge">{badge}</span>
                ) : (
                  badge
                )
              ) : null}
            </div>
            {descriptionLoading ? (
              <div className="admin-sg-cell-desc">
                <span className="ds-skel-inline admin-sg-skel-desc" aria-hidden="true" />
              </div>
            ) : description ? (
              <div className={`admin-sg-cell-desc${A ? " ds-value-emerge" : ""}`}>{description}</div>
            ) : null}
          </div>
        </div>
        <div
          className={`admin-sg-cell-right${S ? " ds-value-emerge" : ""}`}
          onClick={
            C && control
              ? (D) => {
                  if (
                    D.target?.closest(
                      "button, input, select, textarea, a, [role='switch'], [role='radiogroup']",
                    )
                  ) {
                    D.stopPropagation();
                  }
                }
              : undefined
          }
        >
          {loading ? (
            <span
              className={`ds-skel-inline admin-sg-skel-slot admin-sg-skel-slot--${loadingSlot}`}
              data-shape={k}
              aria-hidden="true"
            />
          ) : (
            <>
              {summary != null ? (
                <span className="admin-sg-cell-summary">
                  {summaryDot ? (
                    <span className="admin-settings-dot" data-tone={summaryDot} aria-hidden="true" />
                  ) : null}
                  <span className="admin-sg-cell-summary-text">{summary}</span>
                  {C ? <I_1 name="open" size="xs" tone="muted" /> : null}
                </span>
              ) : C && !control ? (
                <I_1 name="open" size="xs" tone="muted" />
              ) : null}
              {control ? <div className="admin-sg-cell-control">{control}</div> : null}
            </>
          )}
        </div>
      </div>
      {!loading && expanded && expandedContent ? (
        <div className="admin-sg-cell-expand">{expandedContent}</div>
      ) : null}
    </div>
  );
}
export { SettingsCell };
function SettingsLayout({
  activeDomain,
  title = "系统设置",
  onSelectDomain,
  onLocalSearchNavigate,
  statusSlot,
  actions,
  subbar,
  strip,
  showSearch = true,
  className = "",
  children,
}) {
  const [p, m] = useState("");
  const d = useTabTransition(activeDomain);
  const g = useRef(null);
  const h = useRef(null);
  const y = p.trim();
  const S = useMemo(() => {
    if (y) {
      return searchSettings(y);
    }
    return [];
  }, [y]);
  const A = useGlideIndicator({
    hostRef: h,
    activeSelector: '.admin-settings-tab[data-active="true"]',
    deps: [activeDomain, !!y],
    scopeKey: "admin-settings-domains",
  });
  useEffect(() => {
    m("");
  }, [activeDomain]);
  const C = (k, href) => {
    const P = !!y;
    m("");
    if (k === activeDomain && !P) {
      return;
    }
    const G = SETTINGS_DOMAINS.findIndex((K) => K.id === activeDomain);
    const tabTransition = SETTINGS_DOMAINS.findIndex((K) => K.id === k) >= G ? "forward" : "backward";
    if (onSelectDomain?.(k, href, tabTransition) !== true) {
      navigate(href, {
        tabTransition,
      });
    }
  };
  const $ = (k) => {
    m("");
    if (onLocalSearchNavigate?.(k) !== true) {
      navigate(k.href);
    }
  };
  return (
    <div className={`admin-settings-shell${className ? ` ${className}` : ""}`}>
      <header className="admin-settings-header">
        <div className="admin-settings-header-left">
          <h1 className="admin-settings-title">{title}</h1>
          <nav
            ref={h}
            className="admin-settings-tabs ds-glide-host"
            role="tablist"
            aria-label="系统设置分区"
            data-glide-ready={A.ready ? "true" : undefined}
          >
            <GlideIndicator variant="tab" indicator={A} />
            {SETTINGS_DOMAINS.map((k) => {
              const D = !y && k.id === activeDomain;
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={D}
                  className="admin-settings-tab"
                  data-active={D ? "true" : undefined}
                  onPointerEnter={() => {
                    if (!D) {
                      prefetchHref(k.href);
                    }
                  }}
                  onFocus={() => {
                    if (!D) {
                      prefetchHref(k.href);
                    }
                  }}
                  onClick={() => C(k.id, k.href)}
                  key={k.id}
                >
                  {k.label}
                </button>
              );
            })}
          </nav>
        </div>
        <div className="admin-settings-header-right">
          {statusSlot ? <div className="admin-settings-status">{statusSlot}</div> : null}
          {actions ? <div className="admin-settings-actions">{actions}</div> : null}
          {showSearch ? (
            <div className="admin-settings-search">
              <span className="admin-settings-search-icon" aria-hidden="true">
                <I_1 name="search" size="xs" tone="muted" />
              </span>
              <Input
                ref={g}
                size="sm"
                type="search"
                className="admin-settings-search-input"
                value={p}
                aria-label="搜索全站设置"
                placeholder="搜索设置：密码、壁纸、三网"
                onChange={(k) => m(k.currentTarget.value)}
                onKeyDown={(k) => {
                  if (k.key === "Escape" && p) {
                    k.preventDefault();
                    m("");
                  }
                }}
              />
              {p ? (
                <button
                  type="button"
                  className="admin-settings-search-clear"
                  aria-label="清空搜索"
                  onClick={() => {
                    m("");
                    g.current?.focus();
                  }}
                >
                  <I_1 name="close" size="xs" tone="muted" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>
      {!y && subbar ? (
        <div className="admin-settings-subbar" data-vt-slot="subbar">
          {subbar}
        </div>
      ) : null}
      {!y && strip && strip.length > 0 ? <SettingsStrip items={strip} /> : null}
      {y ? (
        S.length === 0 ? (
          <div className="admin-sg-grid glass-card">
            <EmptyState kind="empty" title={`没有找到与「${y}」相关的设置项`} size="compact" />
          </div>
        ) : (
          <SettingsSection title={`全站设置匹配结果（${S.length} 项）`}>
            <SettingsGrid columns={2}>
              {S.map((k) => (
                <SettingsCell
                  title={k.title}
                  description={k.description}
                  badge={<Badge tone="neutral">{SETTINGS_DOMAIN_LABELS[k.domain]}</Badge>}
                  summary="前往"
                  onClick={() => $(k)}
                  key={k.id}
                />
              ))}
            </SettingsGrid>
          </SettingsSection>
        )
      ) : (
        <div className="admin-settings-body" data-vt-slot="body" data-tab-enter={d ?? undefined}>
          {children}
        </div>
      )}
    </div>
  );
}
export { SettingsLayout };
const SETTINGS_STRIPS = {
  general: {
    stripLabels: ["运行版本", "数据与存储", "Agent 长连接"],
    sections: [
      {
        title: "站点与运行",
        columns: 2,
        cells: [
          {
            title: "站点网址",
            description: "通知、分享链接和接入命令里用的面板地址",
            slot: "input",
          },
          {
            title: "采集与刷新频率",
            slot: "segmented",
          },
          {
            title: "Agent 长连接",
            slot: "switch",
          },
          {
            title: "新手引导",
            slot: "action",
          },
        ],
      },
      {
        title: "接入与版本",
        columns: 2,
        cells: [
          {
            title: "Agent 安装源",
            slot: "summary",
          },
          {
            title: "IP 归属",
            slot: "summary",
          },
          {
            title: "数据库与存储",
            description: "容量占用、PostgreSQL 切换、备份热恢复与保留策略",
            slot: "summary",
          },
          {
            title: "面板版本",
            slot: "action",
            span: "full",
          },
        ],
      },
    ],
  },
  appearance: {
    stripLabels: ["品牌与配色", "壁纸与毛玻璃", "首页默认视图", "大屏主题"],
    sections: [
      {
        title: "外观与品牌",
        columns: 2,
        cells: [
          {
            title: "默认明暗",
            description: "新访客首次进入时的模式",
            slot: "segmented",
          },
          {
            title: "站点品牌与配色",
            description: "名称、配色包、底色、Logo",
            slot: "summary",
          },
          {
            title: "壁纸",
            description: "背景图片、视频或动态预设",
            slot: "wide",
          },
          {
            title: "毛玻璃",
            description: "半透明磨砂卡片，可与壁纸独立开关",
            slot: "wide",
          },
          {
            title: "页面切换动画",
            description: "控制访客前台页面切换时的过渡动效",
            slot: "switch",
          },
          {
            title: "大屏主题",
            description: "独立全屏展示页，抽屉内支持封面预览与新标签页直达",
            slot: "summary",
          },
        ],
      },
      {
        title: "首页内容",
        columns: 2,
        cells: [
          {
            title: "服务器列表",
            description: "访客默认视图、排序与字段",
            slot: "wide",
          },
          {
            title: "节点统计",
            description: "顶部在线与离线数量",
            slot: "switch",
          },
          {
            title: "网络统计",
            description: "顶部实时速度与周期流量",
            slot: "switch",
          },
          {
            title: "资产预览",
            description: "剩余价值与月均成本",
            slot: "wide",
          },
        ],
      },
    ],
  },
  security: {
    stripLabels: ["安全评分", "双重认证 2FA", "活跃会话", "今日登录"],
    sections: [
      {
        title: "2FA（两步验证）",
        columns: 2,
        cells: [
          {
            title: "动态码 App（TOTP）",
            description: "Authenticator 等应用生成的 6 位动态码",
            slot: "switch",
          },
          {
            title: "Telegram 私聊确认",
            slot: "switch",
          },
          {
            title: "邮件验证码",
            slot: "switch",
          },
          {
            title: "登录时验证",
            slot: "segmented",
          },
        ],
      },
      {
        title: "登录后台",
        columns: 2,
        cells: [
          {
            title: "登录入口",
            slot: "wide",
          },
          {
            title: "人机验证（Captcha）",
            slot: "action",
          },
          {
            title: "GitHub 登录与密码登录",
            slot: "action",
          },
          {
            title: "通行密钥（Passkey）",
            slot: "action",
          },
        ],
      },
    ],
  },
  data: {
    stripLabels: ["运行版本", "数据与存储", "Agent 长连接"],
    sections: [
      {
        title: "容量与备份",
        columns: 2,
        cells: [
          {
            title: "数据库占用",
            slot: "wide",
          },
          {
            title: "最近备份",
            slot: "wide",
          },
        ],
      },
      {
        title: "存储占用与保留策略",
        columns: 1,
        cells: [
          {
            title: "网络质量数据",
            slot: "wide",
          },
          {
            title: "节点任务数据",
            slot: "wide",
          },
          {
            title: "负载监控数据",
            slot: "wide",
          },
          {
            title: "审计与通知日志",
            slot: "wide",
          },
        ],
      },
    ],
  },
};
const SECURITY_SUBTAB_LABELS = ["安全设置", "站点访问", "分享链接", "修改密码"];
function SecuritySubTabs({ domain }) {
  const n = SETTINGS_STRIPS[domain];
  const strip = n.stripLabels.map((label, s) => ({
    key: `${domain}-strip-${s}`,
    label,
    dot: "neutral",
    loading: true,
  }));
  const subbar =
    domain === "security" ? (
      <div className="admin-subtabs admin-subtabs-line" role="tablist" aria-label="安全访问子视图">
        {SECURITY_SUBTAB_LABELS.map((i, s) => (
          <button
            type="button"
            role="tab"
            className="admin-subtab"
            aria-selected={s === 0}
            data-active={s === 0 ? "true" : undefined}
            tabIndex={-1}
            key={i}
          >
            <span className="admin-subtab-label">{i}</span>
          </button>
        ))}
      </div>
    ) : undefined;
  return (
    <div className="admin-entry-stack min-w-0 max-w-full" aria-busy="true">
      <SettingsLayout activeDomain={domain} subbar={subbar} strip={strip}>
        {n.sections.map((i) => (
          <SettingsSection title={i.title} key={i.title}>
            <SettingsGrid columns={i.columns}>
              {i.cells.map((s) => (
                <SettingsCell
                  title={s.title}
                  description={s.description}
                  descriptionLoading={!s.description}
                  span={s.span}
                  loading
                  loadingSlot={s.slot}
                  key={s.title}
                />
              ))}
            </SettingsGrid>
          </SettingsSection>
        ))}
      </SettingsLayout>
    </div>
  );
}
function StatCard({
  label,
  value,
  meta,
  icon,
  tone = "neutral",
  active = false,
  loading = false,
  reserveMeta = false,
  surface = "glass",
  onClick,
  className = "",
}) {
  const p = useEmerge(loading);
  const g = (
    <>
      <div className="admin-stat-card-top">
        <span className="admin-stat-card-label">
          {icon ? <I_1 name={icon} size="sm" tone={tone === "neutral" ? "muted" : tone} /> : null}
          <span>{label}</span>
        </span>
        {onClick ? (
          <I_1 name="arrow-up-right" size="sm" tone="muted" className="admin-stat-card-arrow" />
        ) : null}
      </div>
      {loading ? (
        <div className="admin-stat-card-value">
          <span className="ds-skel-inline admin-stat-skel-value" aria-hidden="true" />
        </div>
      ) : (
        <div className={`admin-stat-card-value${p ? " ds-value-emerge" : ""}`}>{value}</div>
      )}
      {(loading ? meta !== undefined || reserveMeta : !!meta) ? (
        loading ? (
          <div className="admin-stat-card-meta">
            <span className="ds-skel-inline admin-stat-skel-meta" aria-hidden="true" />
          </div>
        ) : (
          <div className={`admin-stat-card-meta${p ? " ds-value-emerge" : ""}`}>{meta}</div>
        )
      ) : null}
    </>
  );
  const y = `admin-stat-card ${surface === "tile" ? "surface-tile" : "glass-card"}${onClick ? " is-interactive" : ""}${className ? ` ${className}` : ""}`;
  if (onClick) {
    return (
      <button
        type="button"
        className={y}
        data-tone={tone}
        data-active={active ? "true" : undefined}
        data-loading={loading ? "true" : undefined}
        aria-pressed={active || undefined}
        aria-busy={loading || undefined}
        disabled={loading}
        onClick={onClick}
      >
        {g}
      </button>
    );
  }
  return (
    <div
      className={y}
      data-tone={tone}
      data-active={active ? "true" : undefined}
      data-loading={loading ? "true" : undefined}
      aria-busy={loading || undefined}
    >
      {g}
    </div>
  );
}
function SubTabs({
  items,
  value,
  onChange,
  ariaLabel = "切换视图",
  variant = "pill",
  size = "md",
  scopeKey,
  transition = false,
  className = "",
}) {
  const c = useRef(null);
  const u = items.map((d) => `${d.id}:${d.count ?? ""}:${d.countLoading ? "1" : "0"}`).join("|");
  const p = useGlideIndicator({
    hostRef: c,
    activeSelector: '.admin-subtab[aria-selected="true"]',
    deps: [value, items.length, u, variant, size],
    scopeKey,
    insetX: variant === "line" ? (size === "sm" ? 10 : 12) : 0,
    lineHeight: variant === "line" ? 2 : undefined,
  });
  const m =
    variant === "pill"
      ? `ds-segmented ds-glide-host admin-subtabs${className ? ` ${className}` : ""}`
      : `admin-subtabs admin-subtabs-line ds-glide-host${className ? ` ${className}` : ""}`;
  return (
    <div
      ref={c}
      className={m}
      role="tablist"
      aria-label={ariaLabel}
      data-size={size === "sm" ? "sm" : undefined}
      data-variant={variant}
      data-glide-ready={p.ready ? "true" : undefined}
    >
      <GlideIndicator variant={variant === "line" ? "line" : "segment"} indicator={p} />
      {items.map((d) => {
        const g = d.id === value;
        return (
          <button
            type="button"
            role="tab"
            className="admin-subtab"
            aria-selected={g}
            aria-disabled={d.disabled || undefined}
            data-active={g ? "true" : undefined}
            data-tooltip={d.tooltip}
            disabled={d.disabled}
            onClick={() => {
              if (!(d.disabled || d.id === value)) {
                if (transition) {
                  const h = items.findIndex((A) => A.id === value);
                  const y = items.findIndex((A) => A.id === d.id);
                  const S = h >= 0 && y >= 0 && y < h ? "backward" : "forward";
                  runTabTransition(S, () => onChange(d.id));
                  return;
                }
                onChange(d.id);
              }
            }}
            key={d.id}
          >
            <span className="admin-subtab-label">{d.label}</span>
            {typeof d.count === "number" ? (
              <span className="admin-subtab-count">{d.count}</span>
            ) : d.countLoading ? (
              <span
                className="admin-subtab-count admin-subtab-count-skel ds-skel-inline"
                data-shape="pill"
                aria-hidden="true"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
function TabPanel({ tabKey, className = "", children }) {
  const r = useTabTransition(tabKey);
  return (
    <div className={className || undefined} data-vt-slot="body" data-tab-enter={r ?? undefined}>
      {children}
    </div>
  );
}
function pad2(e) {
  return String(Math.trunc(e)).padStart(2, "0");
}
function toEpochMs(e) {
  if (e == null || e === "") {
    return null;
  }
  if (e instanceof Date) {
    const r = e.getTime();
    if (Number.isFinite(r)) {
      return r;
    }
    return null;
  }
  if (typeof e === "number") {
    if (!Number.isFinite(e) || e <= 0) {
      return null;
    }
    if (e < 1000000000000) {
      return e * 1000;
    }
    return e;
  }
  const n = Number(e);
  if (Number.isFinite(n) && n > 0 && /^\d+(\.\d+)?$/.test(e.trim())) {
    if (n < 1000000000000) {
      return n * 1000;
    }
    return n;
  }
  const a = Date.parse(e);
  if (Number.isFinite(a)) {
    return a;
  }
  return null;
}
function formatDateTime(e, { seconds = true, fallback = "—" } = {}) {
  const i = toEpochMs(e);
  if (i === null) {
    return fallback;
  }
  const s = B_1.parts(i);
  const o = `${String(s.year).padStart(4, "0")}-${pad2(s.month0 + 1)}-${pad2(s.day)} ${pad2(s.hour)}:${pad2(s.minute)}`;
  if (seconds) {
    return `${o}:${pad2(s.second)}`;
  }
  return o;
}
export { formatDateTime };
function formatBytesOr(e, n = 1024, a = "—") {
  if (e == null || !Number.isFinite(e)) {
    return a;
  }
  return b_2(e, n);
}
function formatRelativeTime(e, n = Date.now(), a = "从未") {
  const r = toEpochMs(e);
  if (r === null) {
    return a;
  }
  const i = Math.floor((n - r) / 1000);
  if (i < 60) {
    return "刚刚";
  }
  if (i < 3600) {
    return `${Math.floor(i / 60)} 分钟前`;
  }
  if (i < 86400) {
    return `${Math.floor(i / 3600)} 小时前`;
  }
  if (i < 604800) {
    return `${Math.floor(i / 86400)} 天前`;
  }
  return B_1.monthDayTime(r);
}
export { formatRelativeTime };
export {
  SegmentedControl,
  SecuritySubTabs,
  unwrapApi,
  FormField,
  Input,
  useConfirm,
  usePageResource,
  useListTable,
  ListToolbar,
  Banner,
  DataTable,
  Pagination,
  MoreMenu,
  runWithToast,
  apiPut,
  useDraft,
  KeyValueGrid,
  SettingRow,
  NumberInput,
  TabPanel,
  apiRequest,
  savePageSize,
  normalizePageSize,
  ConfirmDialog,
  isReauthError,
  TruncatedText,
  CopyButton,
  SETTINGS_DOMAINS,
  formatBytesOr,
  SETTINGS_INDEX,
  SETTINGS_DOMAIN_LABELS,
  apiPost,
  apiDelete,
  useAsyncAction,
  useQuery,
  Button,
  IconButton,
  Badge,
  Card,
  readErrorMessage,
  StatCard,
  Select,
  EmptyState,
  pad2,
  FormDrawerFooter,
  fetchWithTimeout,
  Switch,
  Checkbox,
  useAnchoredPanel,
  Drawer,
  useDrawerClose,
  SubTabs,
  PageHeader,
  apiGet,
};
