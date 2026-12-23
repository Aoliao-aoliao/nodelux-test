const requestErrorsModule = {
  exports: {},
};
((n) => {
  const KINDS = Object.freeze([
    "unknown",
    "network",
    "auth",
    "rejected",
    "failed",
    "canceled",
  ]);
  const a = new Set(KINDS);
  const o = new Set([502, 503, 504, 520, 521, 522, 523, 524]);
  const i = new Set([
    "AUTH_REQUIRED",
    "AUTH_EXPIRED",
    "AUTH_INVALID",
    "TOKEN_EXPIRED",
  ]);
  const d = new Set(["需要管理员权限", "未授权", "未授权的访问"]);
  const E = "AUTH_UNAVAILABLE";
  const READ_FAILURE_CODE = "DB_READ_FAILED";
  const READ_FAILURE_TEXT_1 = "读取失败，可重试";
  const READ_FAILURE_STALE_TEXT_1 = "读取失败，可重试，显示上次结果";
  const f = new Set(["CSRF_TOKEN_INVALID", "CSRF_UNAVAILABLE"]);
  const S = "CSRF token validation failed";
  const C = "安全校验未通过，请刷新页面后重试";
  const x = "文件过大，被反向代理拦截（如 Nginx 需调大上传大小限制）";
  const Y = new Set(["AbortError", "TimeoutError", "SyntaxError"]);
  const H = new RegExp(
    [
      "failed to fetch",
      "networkerror",
      "network error",
      "network request failed",
      "load failed",
      "fetch failed",
      "timed out",
      "timeout",
      "aborted",
      "cancelled",
      "econn",
      "enotfound",
      "socket hang up",
      "offline",
      "network connection was lost",
      "internet connection",
      "could not connect",
      "hostname could not be found",
      "connection abort",
      "nsurlerrordomain",
      "unexpected (?:token|end)",
      "is not valid json",
      "json parse",
      "网络",
      "超时",
      "断开",
    ].join("|"),
    "i",
  );
  const Z = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;
  const ee = /^(?:请求失败|登录已失效)[:：（(]\s*\d{3}[）)]?$/;
  // 后端只说「保存失败」、没写原因时，前面已经有「xx失败」了，不再重复一遍
  const BARE = /^(?:保存|操作|删除|更新|添加|新增|创建|提交|设置|修改)失败(?:[：:]\s*|$)/;
  const X = 120;
  function u(e) {
    return !!e && typeof e === "object";
  }
  function isWrite(e) {
    const t = String(e || "").toUpperCase();
    return !(t === "GET" || t === "HEAD" || t === "OPTIONS");
  }
  function w(e) {
    if (u(e)) {
      return String(e.errorCode || e.code || "").toUpperCase();
    }
    return "";
  }
  function v(e) {
    let t = String(e).replace(/\s+/g, " ").trim();
    if (!t || t.charAt(0) === "<") {
      return "";
    }
    t = t.replace(/[。.!！;；]+$/, "");
    if (t.length > X) {
      return `${t.slice(0, X)}…`;
    }
    return t;
  }
  function M(e) {
    if (typeof e === "string") {
      return v(e);
    }
    if (!u(e)) {
      return "";
    }
    const e_error = e.error;
    const s = [
      e.message,
      e.msg,
      e_error,
      u(e_error) ? e_error.message : "",
      e.data,
    ];
    for (const c of s) {
      if (typeof c === "string" && c.trim()) {
        return v(c);
      }
    }
    return "";
  }
  function te(e, payload) {
    const s = w(payload);
    if (f.has(s)) {
      return true;
    }
    return e === 403 && !s && u(payload) && payload.message === S;
  }
  function ne(e, t) {
    if (e !== 401 && e !== 403) {
      return false;
    }
    const s = w(t);
    if (s) {
      return i.has(s);
    }
    const c = u(t) ? String(t.message || t.msg || "") : "";
    return (e === 401 && !c) || d.has(c);
  }
  function re(e) {
    return u(e) && (e.success === false || !!w(e)) && !!M(e);
  }
  function se(reason) {
    return !!reason && reason.name === "TimeoutError";
  }
  function oe(e) {
    if (typeof e.canceled === "boolean") {
      return e.canceled;
    }
    if (e.timedOut) {
      return false;
    }
    const e_signal = e.signal;
    if (e_signal && e_signal.aborted) {
      return !se(e_signal.reason);
    }
    const e_error = e.error;
    return !e_signal && u(e_error) && e_error.name === "AbortError";
  }
  function classify(e) {
    e = e || {};
    const t = isWrite(e.method) ? "unknown" : "network";
    const s = Number(e.status);
    if (!Number.isFinite(s) || s <= 0) {
      if (oe(e)) {
        return "canceled";
      }
      return t;
    }
    const c = u(e.payload) ? e.payload : null;
    if (w(c) === E || ne(s, c)) {
      return "auth";
    }
    if (s < 400) {
      return "failed";
    }
    if (s < 500) {
      return "rejected";
    }
    if (o.has(s) && !re(c)) {
      return t;
    }
    return "failed";
  }
  function annotate(error, t) {
    if ((!u(error) && typeof error !== "function") || a.has(error.kind)) {
      return error;
    }
    try {
      error.kind = classify(
        Object.assign({}, t, {
          error,
        }),
      );
    } catch {}
    return error;
  }
  function ie(e) {
    if (typeof e === "string") {
      return H.test(e);
    }
    if (u(e)) {
      return Y.has(e.name) || H.test(String(e.message || ""));
    }
    return false;
  }
  function ce(e, method) {
    const s = u(e) ? Number(e.status) : NaN;
    if (Number.isFinite(s) && s > 0) {
      return classify({
        method,
        status: s,
        payload: e.payload,
      });
    }
    if (ie(e)) {
      return classify({
        method,
        error: u(e) ? e : undefined,
      });
    }
    return "failed";
  }
  function ue(e, t) {
    let s = u(e) && a.has(e.kind) ? e.kind : ce(e, t.method);
    if (t.read === true && s === "unknown") {
      s = "network";
    } else if (t.read === false && s === "network") {
      s = "unknown";
    }
    return s;
  }
  function reason(e) {
    if (!u(e)) {
      return "";
    }
    const t = Number(e.status);
    const s = Number.isFinite(t) && t > 0;
    if (s && te(t, e.payload)) {
      return C;
    }
    const c = M(e.payload);
    if (c) {
      return c;
    }
    if (s && t === 413) {
      return x;
    }
    if (s && t >= 400) {
      return "";
    }
    const h = typeof e.message === "string" ? e.message.trim() : "";
    if (!h || !Z.test(h) || ee.test(h)) {
      return "";
    }
    return v(h);
  }
  function k(e) {
    if (typeof e === "string") {
      return e.trim();
    }
    return "";
  }
  function _(e) {
    if (/[A-Za-z0-9)]$/.test(e)) {
      return `${e} `;
    }
    return e;
  }
  function fe(e) {
    if (/^[A-Za-z0-9(]/.test(e)) {
      return ` ${e}`;
    }
    return e;
  }
  function describe_1(e, t, s) {
    s = s || {};
    const c = k(t) || "操作";
    const h = k(s.object) || "数据";
    const kind = ue(e, s);
    let message = "";
    if (kind === "unknown") {
      message = `未收到结果，${_(c)}可能已完成，请刷新后查看`;
    } else if (kind === "network") {
      message = `无法连接主控，${h}未加载`;
    } else if (kind === "auth") {
      message =
        w(u(e) ? e.payload : null) === E
          ? `无法确认登录状态，${_(c)}未执行，请稍后重试`
          : `登录已失效，${_(c)}未执行，请重新登录`;
    } else if (kind === "rejected" || kind === "failed") {
      const W = reason(e).replace(BARE, "");
      message = W ? `${_(c)}失败：${W}` : `${_(c)}失败`;
    }
    const K = s.overrides && s.overrides[kind];
    if (typeof K === "string" && kind !== "canceled") {
      message = K;
    }
    return {
      kind,
      message,
    };
  }
  async function resolve_1(e, t, s) {
    s = s || {};
    const c = describe_1(e, t, s);
    if (c.kind !== "unknown" || typeof s.readBack !== "function") {
      return c;
    }
    const h = k(t);
    try {
      const A = await s.readBack();
      if (A === true) {
        return {
          kind: "done",
          message: h ? `已${fe(h)}` : "操作已完成",
        };
      }
      if (A === false) {
        return {
          kind: "failed",
          message: `没收到面板的回应，${h ? _(h) : "操作"}没有完成，请重试`,
        };
      }
    } catch {}
    return c;
  }
  function de(e) {
    if (!u(e)) {
      return "";
    }
    const t = w(e.payload);
    return t || String(e.errorCode || e.code || "").toUpperCase();
  }
  function isReadFailure_1(e) {
    if (!u(e)) {
      return false;
    }
    const t = de(e);
    if (t === E) {
      return false;
    }
    if (t === READ_FAILURE_CODE) {
      return true;
    }
    const s = Number(e.status);
    return Number.isFinite(s) && s >= 500 && s < 600;
  }
  function readFailureText_1(e, t) {
    if (isReadFailure_1(e)) {
      return READ_FAILURE_TEXT_1;
    }
    return k(t) || "加载失败";
  }
  function readFailureStaleText(e, t) {
    if (isReadFailure_1(e)) {
      return READ_FAILURE_STALE_TEXT_1;
    }
    return k(t) || "更新失败，显示上次结果";
  }
  const B = Object.freeze({
    KINDS,
    READ_FAILURE_CODE,
    READ_FAILURE_TEXT: READ_FAILURE_TEXT_1,
    READ_FAILURE_STALE_TEXT: READ_FAILURE_STALE_TEXT_1,
    isWrite,
    classify,
    annotate,
    isReadFailure: isReadFailure_1,
    readFailureText: readFailureText_1,
    readFailureStaleText,
    reason,
    describe: describe_1,
    resolve: resolve_1,
  });
  if (
    typeof requestErrorsModule !== "undefined" &&
    requestErrorsModule.exports
  ) {
    requestErrorsModule.exports = B;
  }
  if (n) {
    n.RequestFailure = B;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined);
const O_exports = requestErrorsModule.exports;
const requestErrors = O_exports;
const {
  describe: describeRequestError,
  resolve: resolveRequestError,
  isReadFailure,
  READ_FAILURE_TEXT,
  READ_FAILURE_STALE_TEXT,
  readFailureText,
} = requestErrors;
requestErrors.readFailureStaleText;
class HttpError extends Error {
  constructor(r, a, payload, i) {
    super(r);
    this.status = a;
    this.payload = payload;
    this.kind = requestErrors.classify({
      method: i,
      status: a,
      payload,
    });
  }
}
const navDeniedListeners = new Set();
function onNavDenied(listener) {
  navDeniedListeners.add(listener);
  return () => {
    navDeniedListeners.delete(listener);
  };
}
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
let csrfToken = "";
let refreshPromise = null;
let authInvalid = false;
let redirecting = false;
function accessRedirectFor(status, payload) {
  const needPassphrase =
    status === 401 && payload?.errorCode === "PASSPHRASE_REQUIRED";
  const privateMode = status === 403 && payload?.errorCode === "PRIVATE_MODE";
  if (needPassphrase) {
    return "/access/passphrase";
  }
  if (privateMode) {
    return "/login";
  }
  return null;
}
function redirectTo(target) {
  if (!target) {
    return false;
  }
  if (!redirecting && location.pathname.replace(/\/+$/, "") !== target) {
    redirecting = true;
    const current = location.pathname + location.search + location.hash;
    location.assign(
      target === "/access/passphrase"
        ? `${target}?return=${encodeURIComponent(current)}`
        : target,
    );
  }
  return true;
}
// 首页的实时数据不走 apiFetch，被拒绝时用它转去输口令或登录
function leaveIfShut(errorCode) {
  return redirectTo(
    accessRedirectFor(errorCode === "PRIVATE_MODE" ? 403 : 401, { errorCode }),
  );
}
function setCsrfToken(token) {
  csrfToken = token || "";
}
async function readJsonSafe(response) {
  try {
    const data = await response.clone().json();
    if (data && typeof data === "object") {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}
function isCsrfInvalid(status, payload) {
  const code = String(payload?.errorCode ?? payload?.code ?? "").toUpperCase();
  return (
    status === 403 &&
    (code === "CSRF_TOKEN_INVALID" ||
      (!code && payload?.message === "CSRF token validation failed"))
  );
}
function isAuthFailure(status, payload) {
  if (status !== 401 && status !== 403) {
    return false;
  }
  const code = String(payload?.errorCode ?? payload?.code ?? "").toUpperCase();
  if (status === 401 && !code) {
    return true;
  }
  if (code) {
    return (
      code === "AUTH_REQUIRED" ||
      code === "AUTH_EXPIRED" ||
      code === "TOKEN_EXPIRED"
    );
  }
  const message = payload?.message ?? payload?.msg;
  return (
    message === "需要管理员权限" ||
    message === "未授权" ||
    message === "未授权的访问"
  );
}
function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = apiFetch("/api/auth/refresh", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      recoverAuth: false,
    })
      .then((n) => {
        if (n.ok) {
          authInvalid = false;
          return "recovered";
        }
        if (n.status === 401) {
          authInvalid = true;
          return "invalid";
        }
        return "unavailable";
      })
      .catch(() => "unavailable")
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}
function refreshAuth() {
  return refreshSession();
}
function authUnavailableResponse(message = "登录状态确认失败") {
  return new Response(
    JSON.stringify({
      success: false,
      errorCode: "AUTH_UNAVAILABLE",
      message,
    }),
    {
      status: 503,
      headers: {
        "Content-Type": "application/json",
      },
    },
  );
}
function abortReason(signal) {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  return Object.assign(new Error("The operation was aborted."), {
    name: "AbortError",
  });
}
function throwIfAborted(signal, method) {
  if (signal?.aborted) {
    throw requestErrors.annotate(abortReason(signal), {
      method: method,
      signal: signal,
    });
  }
}
function raceAbort(promise, signal, method) {
  if (signal) {
    if (signal.aborted) {
      Promise.resolve(promise).catch(() => {});
      return Promise.reject(
        requestErrors.annotate(abortReason(signal), {
          method: method,
          signal: signal,
        }),
      );
    }
    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => {
        rejectPromise(
          requestErrors.annotate(abortReason(signal), {
            method: method,
            signal: signal,
          }),
        );
      };
      signal.addEventListener("abort", onAbort, {
        once: true,
      });
      Promise.resolve(promise).then(
        (E) => {
          signal.removeEventListener("abort", onAbort);
          resolvePromise(E);
        },
        (E) => {
          signal.removeEventListener("abort", onAbort);
          rejectPromise(E);
        },
      );
    });
  }
  return Promise.resolve(promise);
}
async function rawFetch(url, rest, headers, method) {
  throwIfAborted(rest.signal, method);
  try {
    return await raceAbort(
      fetch(url, {
        credentials: "same-origin",
        ...rest,
        headers,
      }),
      rest.signal,
      method,
    );
  } catch (error) {
    throw requestErrors.annotate(error, {
      method: method,
      signal: rest.signal,
    });
  }
}
// 正在发的写请求，每个地址记最后发的那个。网络慢时连点两次，第二次等第一次的结果，不再发一遍，免得多建一条、多执行一次；
// 中间改成过别的（开、关、又开）就照发，不然服务器上最后留下的是「关」
const sending = new Map();
async function apiFetch(url, options = {}) {
  const { method = "GET", body, signal, keepalive } = options;
  if (!WRITE_METHODS.has(String(method).toUpperCase())) {
    return sendRequest(url, options);
  }
  const key =
    !signal &&
    !keepalive && // 离开页面时补发的要照发，前一个可能已经断了
    (body == null || typeof body === "string")
      ? `${method} ${body ?? ""}`
      : "";
  const target = String(url);
  const last = sending.get(target);
  if (key && last?.key === key) {
    return (await last.job).clone();
  }
  const entry = { key, job: sendRequest(url, options) };
  sending.set(target, entry);
  const done = () => {
    if (sending.get(target) === entry) {
      sending.delete(target);
    }
  };
  entry.job.then(done, done);
  return key ? (await entry.job).clone() : entry.job;
}
async function sendRequest(n, { recoverAuth = true, ...rest } = {}) {
  const method = String(rest.method ?? "GET").toUpperCase();
  const isWrite = WRITE_METHODS.has(method);
  let csrfRetried = false;
  let authRetried = false;
  while (true) {
    const headers = new Headers(rest.headers);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    if (typeof rest.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const sentToken = isWrite ? csrfToken : "";
    if (isWrite && sentToken) {
      headers.set("X-CSRF-Token", sentToken);
    }
    const response = await rawFetch(n, rest, headers, method);
    if (
      recoverAuth &&
      response.ok &&
      response.headers.get("X-Auth-State") === "expired" &&
      !authRetried &&
      !authInvalid
    ) {
      authRetried = true;
      throwIfAborted(rest.signal, method);
      if (
        (await raceAbort(refreshSession(), rest.signal, method)) === "recovered"
      ) {
        continue;
      }
      return response;
    }
    if (
      authRetried &&
      response.ok &&
      response.headers.get("X-Auth-State") !== "expired"
    ) {
      authInvalid = false;
    }
    if (response.status !== 401 && response.status !== 403) {
      return response;
    }
    throwIfAborted(rest.signal, method);
    const payload = await raceAbort(
      readJsonSafe(response),
      rest.signal,
      method,
    );
    const redirect = accessRedirectFor(response.status, payload);
    if (
      recoverAuth &&
      redirect &&
      !authRetried &&
      response.headers.get("X-Auth-State") === "expired"
    ) {
      authRetried = true;
      throwIfAborted(rest.signal, method);
      if (
        (await raceAbort(refreshSession(), rest.signal, method)) ===
        "unavailable"
      ) {
        return authUnavailableResponse();
      }
      if (
        typeof ReadableStream !== "undefined" &&
        rest.body instanceof ReadableStream
      ) {
        return authUnavailableResponse("重试此操作");
      }
      continue;
    }
    if (recoverAuth && redirectTo(redirect)) {
      return response;
    }
    if (
      isWrite &&
      !csrfRetried &&
      isCsrfInvalid(response.status, payload) &&
      payload?.errorCode !== "CSRF_UNAVAILABLE" &&
      typeof payload?.csrfToken === "string" &&
      /^[0-9a-f]{64}$/i.test(payload.csrfToken) &&
      !(
        typeof ReadableStream !== "undefined" &&
        rest.body instanceof ReadableStream
      ) &&
      (csrfToken === sentToken && setCsrfToken(payload.csrfToken),
      csrfToken && csrfToken !== sentToken)
    ) {
      csrfRetried = true;
      continue;
    }
    if (!(
      recoverAuth &&
      !authRetried &&
      isAuthFailure(response.status, payload) &&
      ((authRetried = true),
      throwIfAborted(rest.signal, method),
      (await raceAbort(refreshSession(), rest.signal, method)) === "recovered")
    )) {
      return response;
    }
  }
}
async function fetchJSON(path, r) {
  const method = String(r?.method ?? "GET").toUpperCase();
  const response = await apiFetch(path, r);
  if (!response.ok) {
    throwIfAborted(r?.signal, method);
    const payload = await raceAbort(readJsonSafe(response), r?.signal, method);
    if (
      response.status === 403 &&
      (payload?.errorCode ?? payload?.code) === "NAV_ADMIN_ONLY"
    ) {
      for (const E of navDeniedListeners) {
        E({
          path,
          canLogin: payload.canLogin !== false,
        });
      }
    }
    const message =
      payload?.message || payload?.msg || `请求失败：${response.status}`;
    throw new HttpError(message, response.status, payload, method);
  }
  throwIfAborted(r?.signal, method);
  try {
    return await raceAbort(response.json(), r?.signal, method);
  } catch (error) {
    throw requestErrors.annotate(error, {
      method: method,
      signal: r?.signal,
    });
  }
}
let wsTicketPromise = null;
function getWsTicket() {
  if (wsTicketPromise) {
    return wsTicketPromise;
  }
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), 5000);
  wsTicketPromise = (async () => {
    try {
      const response = await apiFetch("/api/admin/v1/auth/ws-ticket", {
        cache: "no-store",
        signal: abortController.signal,
        recoverAuth: false,
      });
      throwIfAborted(abortController.signal, "GET");
      const ticket = (
        response.ok
          ? await raceAbort(response.json(), abortController.signal, "GET")
          : null
      )?.data?.ticket;
      if (typeof ticket === "string") {
        return ticket;
      }
      return "";
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    wsTicketPromise = null;
  });
  return wsTicketPromise;
}
function wsUrl(path) {
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${path}`;
}
export {
  HttpError,
  requestErrors,
  fetchJSON,
  refreshAuth,
  resolveRequestError,
  describeRequestError,
  READ_FAILURE_TEXT,
  READ_FAILURE_STALE_TEXT,
  getWsTicket,
  readFailureText,
  isReadFailure,
  onNavDenied,
  leaveIfShut,
  apiFetch,
  setCsrfToken,
  wsUrl,
};
