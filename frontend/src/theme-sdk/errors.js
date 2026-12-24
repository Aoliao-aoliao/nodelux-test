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
export { SdkError };
function toSdkError(e) {
  if (e instanceof SdkError) {
    return e;
  }
  let t = e;
  let r =
    typeof t?.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(t.code)
      ? t.code
      : t?.name === "AbortError"
        ? "ABORTED"
        : "NETWORK_ERROR";
  return new SdkError(r);
}
export { toSdkError };
let refreshPromise = null;
let redirecting = false;
function refreshSession(n) {
  refreshPromise ??= fetch("/api/auth/refresh", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(n
        ? {
            "X-CSRF-Token": n,
          }
        : {}),
    },
  })
    .then(
      (t) => {
        if (t.status === 401 || t.status === 403) {
          redirecting = true;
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
async function retryAfterCsrf(n, t) {
  if (n.status !== 403) {
    return null;
  }
  let o = await n
    .clone()
    .json()
    .catch(() => null);
  let r = o?.errorCode === "CSRF_TOKEN_INVALID" && typeof o.csrfToken === "string" ? o.csrfToken : "";
  if (/^[0-9a-f]{64}$/i.test(r) && r !== t) {
    return r;
  }
  return null;
}
function createRequest(n) {
  let t = null;
  let o = () => {
    let r = n()?.viewer.csrfToken ?? "";
    if (t && t.stale === r) {
      return t.token;
    }
    return r;
  };
  return async (f, u = {}) => {
    try {
      let a = new URL(f, location.href);
      if (!f.startsWith("/") || f.startsWith("//") || a.origin !== location.origin) {
        throw {
          code: "INVALID_URL",
          message: "只能请求本站地址",
        };
      }
      let headers = new Headers(u.headers);
      headers.set("Accept", "application/json");
      headers.set("X-Nodelux-View", "sdk");
      let method = (u.method ?? "GET").toUpperCase();
      if (typeof u.body === "string" && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      let h = method !== "GET" && method !== "HEAD";
      let { envelope, ...rest } = u;
      let p = () => {
        if (h && o()) {
          headers.set("X-CSRF-Token", o());
        }
        return fetch(a.pathname + a.search, {
          ...rest,
          method,
          headers,
          credentials: "same-origin",
        });
      };
      let s = await p();
      let token = h ? await retryAfterCsrf(s, headers.get("X-CSRF-Token") ?? "") : null;
      if (token) {
        t = {
          stale: n()?.viewer.csrfToken ?? "",
          token,
        };
        s = await p();
      }
      if (
        n()?.viewer.admin === true &&
        !redirecting &&
        (s.ok ? s.headers.get("X-Auth-State") === "expired" : s.status === 401) &&
        (await refreshSession(o()))
      ) {
        s = await p();
      }
      let c;
      try {
        c = await s.json();
      } catch {
        throw {
          code: s.ok ? "INVALID_JSON" : `HTTP_${s.status}`,
          message: `\u54CD\u5E94\u65E0\u6CD5\u89E3\u6790\uFF08${s.status}\uFF09`,
        };
      }
      let e = c !== null && typeof c === "object" ? c : null;
      if (
        !s.ok ||
        e?.success === false ||
        e?.status === false ||
        e?.status === "error" ||
        e?.status === "fail"
      ) {
        let g = e?.error;
        // 面板自己回的 401、403、404 都带 errorCode，没带的是反向代理、防护页给的
        let foreign = [401, 403, 404].includes(s.status) && typeof e?.errorCode !== "string";
        throw {
          code:
            (foreign ? `HTTP_${s.status}` : s.status === 404 ? "NOT_FOUND" : undefined) ??
            e?.code ??
            e?.errorCode ??
            (typeof e?.error === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(e.error) ? e.error : undefined) ??
            g?.code ??
            (s.ok ? "REQUEST_FAILED" : `HTTP_${s.status}`),
          message: e?.message ?? g?.message ?? "请求失败",
        };
      }
      let k =
        method === "GET" &&
        (a.pathname === "/api/allnode_status" || /^\/stats\/[^/]+\/latest$/.test(a.pathname));
      let A = e?.type === "stats" || k;
      if (e?.error && !("success" in e)) {
        throw {
          code: s.status === 404 ? "NOT_FOUND" : "REQUEST_FAILED",
          message: "",
        };
      }
      if (
        !envelope &&
        e &&
        !A &&
        ("success" in e || "status" in e || Object.keys(e).length === 1) &&
        "data" in e
      ) {
        return e.data;
      }
      return c;
    } catch (error) {
      throw toSdkError(error);
    }
  };
}
export { createRequest };
