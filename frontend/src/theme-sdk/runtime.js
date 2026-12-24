import {
  readJsonScript,
  COLOR_PRESETS,
  findPreset,
  devicePref,
  createStore,
  Preferences,
  SortOptions,
  prefKey,
  homeViewFor,
  isThemedStatPage,
  cleanUrl,
  matchPage,
  GUEST_PREFS_EVENT,
  readGuestAppearance,
  setGuestAppearance,
  clearGuestAppearance,
} from "./site-prefs";
import { SdkError, toSdkError } from "./errors";
import { lazyModule, asModule, defineField } from "./interop";
const requestFailureLib = lazyModule((po, lr) => {
  "use strict";

  ((e) => {
    let KINDS = Object.freeze(["unknown", "network", "auth", "rejected", "failed", "canceled"]);
    let r = new Set(KINDS);
    let n = new Set([502, 503, 504, 520, 521, 522, 523, 524]);
    let o = new Set(["AUTH_REQUIRED", "AUTH_EXPIRED", "AUTH_INVALID", "TOKEN_EXPIRED"]);
    let i = new Set(["需要管理员权限", "未授权", "未授权的访问"]);
    let a = "AUTH_UNAVAILABLE";
    let READ_FAILURE_CODE = "DB_READ_FAILED";
    let READ_FAILURE_TEXT = "读取失败，可重试";
    let READ_FAILURE_STALE_TEXT = "读取失败，可重试，显示上次结果";
    let m = new Set(["CSRF_TOKEN_INVALID", "CSRF_UNAVAILABLE"]);
    let c = "CSRF token validation failed";
    let d = "安全校验未通过，请刷新页面后重试";
    let f = "文件过大，被反向代理拦截（如 Nginx 需调大上传大小限制）";
    let h = new Set(["AbortError", "TimeoutError", "SyntaxError"]);
    let p = new RegExp(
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
    let y = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/;
    let w = /^(?:请求失败|登录已失效)[:：（(]\s*\d{3}[）)]?$/;
    let P = 120;
    function k(x) {
      return !!x && typeof x === "object";
    }
    function isWrite(x) {
      let g = String(x || "").toUpperCase();
      return !(g === "GET" || g === "HEAD" || g === "OPTIONS");
    }
    function R(x) {
      if (k(x)) {
        return String(x.errorCode || x.code || "").toUpperCase();
      }
      return "";
    }
    function T(x) {
      let g = String(x).replace(/\s+/g, " ").trim();
      if (!g || g.charAt(0) === "<") {
        return "";
      }
      g = g.replace(/[。.!！;；]+$/, "");
      if (g.length > P) {
        return `${g.slice(0, P)}…`;
      }
      return g;
    }
    function M(x) {
      if (typeof x === "string") {
        return T(x);
      }
      if (!k(x)) {
        return "";
      }
      let x_error = x.error;
      let b = [x.message, x.msg, x_error, k(x_error) ? x_error.message : "", x.data];
      for (let V of b) {
        if (typeof V === "string" && V.trim()) {
          return T(V);
        }
      }
      return "";
    }
    function B(x, payload) {
      let b = R(payload);
      if (m.has(b)) {
        return true;
      }
      return x === 403 && !b && k(payload) && payload.message === c;
    }
    function U(x, g) {
      if ((x !== 401 && x !== 403) || (k(g) && g.requiredFeature)) {
        return false;
      }
      let b = R(g);
      if (b) {
        return o.has(b);
      }
      let V = k(g) ? String(g.message || g.msg || "") : "";
      return (x === 401 && !V) || i.has(V);
    }
    function j(x) {
      return k(x) && (x.success === false || !!R(x)) && !!M(x);
    }
    function N(reason) {
      return !!reason && reason.name === "TimeoutError";
    }
    function v(x) {
      if (typeof x.canceled === "boolean") {
        return x.canceled;
      }
      if (x.timedOut) {
        return false;
      }
      let x_signal = x.signal;
      if (x_signal && x_signal.aborted) {
        return !N(x_signal.reason);
      }
      let x_error = x.error;
      return !x_signal && k(x_error) && x_error.name === "AbortError";
    }
    function classify(x) {
      x = x || {};
      let g = isWrite(x.method) ? "unknown" : "network";
      let b = Number(x.status);
      if (!Number.isFinite(b) || b <= 0) {
        if (v(x)) {
          return "canceled";
        }
        return g;
      }
      let V = k(x.payload) ? x.payload : null;
      if (R(V) === a || U(b, V)) {
        return "auth";
      }
      if (b < 400) {
        return "failed";
      }
      if (b < 500) {
        return "rejected";
      }
      if (n.has(b) && !j(V)) {
        return g;
      }
      return "failed";
    }
    function annotate(x, g) {
      if ((!k(x) && typeof x !== "function") || r.has(x.kind)) {
        return x;
      }
      try {
        x.kind = classify(
          Object.assign({}, g, {
            error: x,
          }),
        );
      } catch {}
      return x;
    }
    function D(x) {
      if (typeof x === "string") {
        return p.test(x);
      }
      if (k(x)) {
        return h.has(x.name) || p.test(String(x.message || ""));
      }
      return false;
    }
    function O(x, method) {
      let status = k(x) ? Number(x.status) : NaN;
      if (Number.isFinite(status) && status > 0) {
        return classify({
          method,
          status,
          payload: x.payload,
        });
      }
      if (D(x)) {
        return classify({
          method,
          error: k(x) ? x : undefined,
        });
      }
      return "failed";
    }
    function A(x, g) {
      let b = k(x) && r.has(x.kind) ? x.kind : O(x, g.method);
      if (g.read === true && b === "unknown") {
        b = "network";
      } else if (g.read === false && b === "network") {
        b = "unknown";
      }
      return b;
    }
    function reason(x) {
      if (!k(x)) {
        return "";
      }
      let g = Number(x.status);
      let b = Number.isFinite(g) && g > 0;
      if (b && B(g, x.payload)) {
        return d;
      }
      let V = M(x.payload);
      if (V) {
        return V;
      }
      if (b && g === 413) {
        return f;
      }
      if (b && g >= 400) {
        return "";
      }
      let K = typeof x.message === "string" ? x.message.trim() : "";
      if (!K || !y.test(K) || w.test(K)) {
        return "";
      }
      return T(K);
    }
    function _(x) {
      if (typeof x === "string") {
        return x.trim();
      }
      return "";
    }
    function E(x) {
      if (/[A-Za-z0-9)]$/.test(x)) {
        return `${x} `;
      }
      return x;
    }
    function G(x) {
      if (/^[A-Za-z0-9(]/.test(x)) {
        return ` ${x}`;
      }
      return x;
    }
    function describe(x, g, b) {
      b = b || {};
      let V = _(g) || "操作";
      let K = _(b.object) || "数据";
      let Z = A(x, b);
      let message = "";
      if (Z === "unknown") {
        message = `\u672A\u6536\u5230\u7ED3\u679C\uFF0C${E(V)}\u53EF\u80FD\u5DF2\u5B8C\u6210\uFF0C\u8BF7\u5237\u65B0\u540E\u67E5\u770B`;
      } else if (Z === "network") {
        message = `\u65E0\u6CD5\u8FDE\u63A5\u4E3B\u63A7\uFF0C${K}\u672A\u52A0\u8F7D`;
      } else if (Z === "auth") {
        message =
          R(k(x) ? x.payload : null) === a
            ? `\u65E0\u6CD5\u786E\u8BA4\u767B\u5F55\u72B6\u6001\uFF0C${E(V)}\u672A\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5`
            : `\u767B\u5F55\u5DF2\u5931\u6548\uFF0C${E(V)}\u672A\u6267\u884C\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55`;
      } else if (Z === "rejected" || Z === "failed") {
        let F = reason(x);
        message = F ? `${E(V)}\u5931\u8D25\uFF1A${F}` : `${E(V)}\u5931\u8D25`;
      }
      let mt = b.overrides && b.overrides[Z];
      if (typeof mt === "string" && Z !== "canceled") {
        message = mt;
      }
      return {
        kind: Z,
        message,
      };
    }
    async function Y(x, g, b) {
      b = b || {};
      let V = describe(x, g, b);
      if (V.kind !== "unknown" || typeof b.readBack !== "function") {
        return V;
      }
      let K = _(g);
      try {
        let Z = await b.readBack();
        if (Z === true) {
          return {
            kind: "done",
            message: K ? `\u5DF2${G(K)}` : "操作已完成",
          };
        }
        if (Z === false) {
          return {
            kind: "failed",
            message: K ? `${E(K)}\u672A\u5B8C\u6210` : "操作未完成",
          };
        }
      } catch {}
      return V;
    }
    function Se(x) {
      if (!k(x)) {
        return "";
      }
      let g = R(x.payload);
      return g || String(x.errorCode || x.code || "").toUpperCase();
    }
    function isReadFailure(x) {
      if (!k(x)) {
        return false;
      }
      let g = Se(x);
      if (g === a) {
        return false;
      }
      if (g === READ_FAILURE_CODE) {
        return true;
      }
      let b = Number(x.status);
      return Number.isFinite(b) && b >= 500 && b < 600;
    }
    function readFailureText(x, g) {
      if (isReadFailure(x)) {
        return READ_FAILURE_TEXT;
      }
      return _(g) || "加载失败";
    }
    function readFailureStaleText(x, g) {
      if (isReadFailure(x)) {
        return READ_FAILURE_STALE_TEXT;
      }
      return _(g) || "更新失败，显示上次结果";
    }
    let ye = Object.freeze({
      KINDS,
      READ_FAILURE_CODE,
      READ_FAILURE_TEXT,
      READ_FAILURE_STALE_TEXT,
      isWrite,
      classify,
      annotate,
      isReadFailure,
      readFailureText,
      readFailureStaleText,
      reason,
      describe,
      resolve: Y,
    });
    if (typeof lr !== "undefined" && lr.exports) {
      lr.exports = ye;
    }
    if (e) {
      e.RequestFailure = ye;
    }
  })(typeof globalThis !== "undefined" ? globalThis : po);
});
const sensorLib = lazyModule((Qc, Ko) => {
  "use strict";

  function al(e) {
    if (!e) {
      return {
        kind: "generic",
        priority: 50,
      };
    }
    if (/\(gpu\)$/i.test(e) || /^gpu(?:[_\s-]|$)/i.test(e)) {
      return {
        kind: "gpu",
        priority: 20,
      };
    }
    if (
      /(?:^|_)packageid\d+_input$/i.test(e) ||
      /cpu[_\s-]*package/i.test(e) ||
      /^cpu_thermal$/i.test(e) ||
      /^TC\d+[A-Z]?$/i.test(e)
    ) {
      return {
        kind: "cpu-package",
        priority: 0,
      };
    }
    let t = e.match(/(?:^|_)core(\d+)_input$/i);
    if (t) {
      return {
        kind: "cpu-core",
        priority: 10,
        core: Number.parseInt(t[1], 10),
      };
    }
    if (e === "thermal_state") {
      return {
        kind: "status",
        priority: 60,
      };
    }
    return {
      kind: "generic",
      priority: 40,
    };
  }
  function sl(e, t) {
    if (t.kind === "cpu-package") {
      return "CPU Package";
    }
    if (t.kind === "cpu-core") {
      return `CPU Core ${t.core}`;
    }
    if (t.kind === "gpu") {
      return "GPU";
    }
    if (t.kind === "status") {
      return "热状态";
    }
    return (
      e
        .replace(/^coretemp_/i, "")
        .replace(/_input$/i, "")
        .replace(/[_-]+/g, " ")
        .trim() || "温度传感器"
    );
  }
  function primaryTemperatureValue(e) {
    let t = (e && Array.isArray(e.items) ? e.items : [])
      .map((r) => {
        let n = String((r && r.sensor_key) ?? "").trim();
        if (!n || /(?:_crit|_max)$/i.test(n) || typeof r.temperature_c !== "number" || r.temperature_c <= 0) {
          return null;
        }
        let o = al(n);
        return {
          ...o,
          t: r.temperature_c,
          name: sl(n, o),
        };
      })
      .filter(Boolean)
      .sort((r, n) => {
        if (r.priority !== n.priority) {
          return r.priority - n.priority;
        }
        if (r.kind === "cpu-core" && n.kind === "cpu-core") {
          return (r.core ?? 0) - (n.core ?? 0);
        }
        if (r.kind === "generic" && n.kind === "generic") {
          return r.name.localeCompare(n.name);
        }
        return n.t - r.t;
      });
    if (t.length) {
      return t.find((r) => r.kind === "cpu-package") || t.find((r) => r.kind === "cpu-core") || t[0];
    }
    return null;
  }
  function loadAverages(e) {
    let t = e && e.cpu;
    if (!t || t.state !== "supported" || typeof t.detail !== "string") {
      return null;
    }
    let r = t.detail.match(/Load\s*Avg[:\s]*([0-9.,\s]+)/i);
    if (!r) {
      return null;
    }
    let n = r[1]
      .trim()
      .split(/[,\s]+/)
      .map(Number);
    if (n.length >= 3 && n.slice(0, 3).every((o) => Number.isFinite(o) && o >= 0)) {
      return n.slice(0, 3);
    }
    return null;
  }
  Ko.exports = {
    primaryTemperatureValue: primaryTemperatureValue,
    loadAverages,
  };
});
const trafficBaseLib = lazyModule((oi, gr) => {
  ((e, t) => {
    let r = t();
    if (typeof gr !== "undefined" && gr.exports) {
      gr.exports = r;
    }
    if (e) {
      e.TrafficBase = r;
    }
  })(typeof globalThis !== "undefined" ? globalThis : oi, () => {
    "use strict";

    let normalize = (l) => {
      if (Number(l) === 1000) {
        return 1000;
      }
      return 1024;
    };
    function of(l) {
      return normalize(l && typeof l === "object" ? (l.data?.traffic?.unitBase ?? l.unit_base) : l);
    }
    let gigabyte = (l) => normalize(l) ** 3;
    function quotaParts(l, u) {
      let s = normalize(u);
      let m = Number(l);
      if (!Number.isFinite(m) || m <= 0) {
        return {
          value: 0,
          unit: "GB",
        };
      }
      let c = m / s ** 4;
      if (c >= 1 && Math.abs(c * 100 - Math.round(c * 100)) < 0.000001) {
        return {
          value: Math.round(c * 100) / 100,
          unit: "TB",
        };
      }
      return {
        value: m / s ** 3,
        unit: "GB",
      };
    }
    function rebaseQuota(l, u, s) {
      let m = normalize(u);
      let c = normalize(s);
      if (!(Number(l) > 0) || m === c) {
        return l;
      }
      let { value, unit } = quotaParts(l, m);
      return Math.round(value * c ** (unit === "TB" ? 4 : 3));
    }
    return Object.freeze({
      BINARY: 1024,
      DECIMAL: 1000,
      normalize,
      of,
      gigabyte,
      quotaParts,
      rebaseQuota,
    });
  });
});
const businessTimeLib = lazyModule((si, hr) => {
  ((e, t) => {
    let r = t();
    if (typeof hr !== "undefined" && hr.exports) {
      hr.exports = r;
    }
    if (e) {
      e.BusinessTime = r;
    }
  })(typeof globalThis !== "undefined" ? globalThis : si, () => {
    "use strict";

    let n = "Etc/GMT-8";
    function o(N) {
      let v = new Date(Number(N) + 28800000);
      if (!Number.isFinite(v.getTime())) {
        throw new RangeError("INVALID_BUSINESS_TIME");
      }
      return {
        year: v.getUTCFullYear(),
        month0: v.getUTCMonth(),
        day: v.getUTCDate(),
        hour: v.getUTCHours(),
        minute: v.getUTCMinutes(),
        second: v.getUTCSeconds(),
        millisecond: v.getUTCMilliseconds(),
        weekday: v.getUTCDay(),
      };
    }
    function fromParts(N) {
      let v = new Date(0);
      v.setUTCFullYear(N.year, N.month0 ?? 0, N.day ?? 1);
      v.setUTCHours(N.hour ?? 0, N.minute ?? 0, N.second ?? 0, N.millisecond ?? 0);
      return v.getTime() - 28800000;
    }
    function daysInMonth(N, v) {
      return o(
        fromParts({
          year: N,
          month0: v + 1,
          day: 0,
        }),
      ).day;
    }
    function dayStart(N) {
      return Math.floor((Number(N) + 28800000) / 86400000) * 86400000 - 28800000;
    }
    function hourStart(N) {
      return Math.floor((Number(N) + 28800000) / 3600000) * 3600000 - 28800000;
    }
    function monthStart(N) {
      let v = o(N);
      return fromParts({
        year: v.year,
        month0: v.month0,
      });
    }
    function weekStart(N) {
      return dayStart(N) - ((o(N).weekday + 6) % 7) * 86400000;
    }
    function addMonths(N, v) {
      let S = o(N);
      let I = o(
        fromParts({
          year: S.year,
          month0: S.month0 + v,
        }),
      );
      return fromParts({
        ...S,
        year: I.year,
        month0: I.month0,
        day: Math.min(S.day, daysInMonth(I.year, I.month0)),
      });
    }
    function monthBoundary(N, month0, S = 1, I = 0) {
      if (!Number.isInteger(S) || S < 1 || S > 31 || !Number.isInteger(I) || I < 0 || I >= 1440) {
        throw new RangeError("INVALID_BUSINESS_MONTH_BOUNDARY");
      }
      let D = o(
        fromParts({
          year: N,
          month0,
        }),
      );
      return fromParts({
        year: D.year,
        month0: D.month0,
        day: Math.min(S, daysInMonth(D.year, D.month0)),
        hour: Math.floor(I / 60),
        minute: I % 60,
      });
    }
    function monthlyWindow(N, v = 1, S = 0) {
      let I = o(N);
      let D = monthBoundary(I.year, I.month0, v, S);
      if (N >= D) {
        return {
          start: D,
          end: monthBoundary(I.year, I.month0 + 1, v, S),
        };
      }
      return {
        start: monthBoundary(I.year, I.month0 - 1, v, S),
        end: D,
      };
    }
    let h = (N) => String(N).padStart(2, "0");
    function monthDayTime(N) {
      let v = o(N);
      return `${h(v.month0 + 1)}/${h(v.day)} ${h(v.hour)}:${h(v.minute)}`;
    }
    function dateKey(N) {
      let v = o(N);
      return `${String(v.year).padStart(4, "0")}-${h(v.month0 + 1)}-${h(v.day)}`;
    }
    function monthKey(N) {
      return dateKey(N).slice(0, 7);
    }
    function dateTimeKey(N) {
      let v = o(N);
      return `${dateKey(N)}T${h(v.hour)}:${h(v.minute)}`;
    }
    function parseDate(N, v = 0) {
      if (
        typeof N !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(N) ||
        !Number.isInteger(v) ||
        v < 0 ||
        v >= 1440
      ) {
        return NaN;
      }
      let [S, I, D] = N.split("-").map(Number);
      if (I < 1 || I > 12 || D < 1 || D > daysInMonth(S, I - 1)) {
        return NaN;
      }
      return fromParts({
        year: S,
        month0: I - 1,
        day: D,
        hour: Math.floor(v / 60),
        minute: v % 60,
      });
    }
    function parseDateTime(N) {
      if (typeof N !== "string") {
        return NaN;
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(N)) {
        return parseDate(N);
      }
      if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(N)) {
        return Date.parse(N);
      }
      let v = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(N);
      if (!v || Number(v[2]) > 23 || Number(v[3]) > 59 || Number(v[4] || 0) > 59) {
        return NaN;
      }
      return (
        parseDate(v[1], Number(v[2]) * 60 + Number(v[3])) +
        Number(v[4] || 0) * 1000 +
        Number((v[5] || "").padEnd(3, "0"))
      );
    }
    let R = ["", "month,day", "year,month,day"];
    let T = ["", "hour,minute", "hour,minute,second", "minute,second"];
    let M = {
      year: ["numeric"],
      month: ["numeric", "2-digit"],
      day: ["numeric", "2-digit"],
      hour: ["2-digit"],
      minute: ["numeric", "2-digit"],
      second: ["numeric", "2-digit"],
      hourCycle: ["h23"],
    };
    function B(N, v) {
      for (let [E, G] of Object.entries(v)) {
        if (G !== undefined && !(M[E] || []).includes(G)) {
          return null;
        }
      }
      let S = (E) => v[E] !== undefined;
      let I = ["year", "month", "day"].filter(S).join(",");
      let D = ["hour", "minute", "second"].filter(S).join(",");
      if (!R.includes(I) || !T.includes(D) || (!I && !D)) {
        return null;
      }
      let O = o(N);
      let A = (E, G) => {
        if (v[E] === "numeric") {
          return String(G);
        }
        return h(G);
      };
      let L = I
        ? [...(S("year") ? [String(O.year)] : []), A("month", O.month0 + 1), A("day", O.day)].join("/")
        : "";
      let _ = D
        ? [...(S("hour") ? [h(O.hour)] : []), h(O.minute), ...(S("second") ? [h(O.second)] : [])].join(":")
        : "";
      return [L, _].filter(Boolean).join(" ");
    }
    function format(N, v = {}) {
      if (!Number.isFinite(Number(N))) {
        return "—";
      }
      let S = {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        ...v,
      };
      delete S.timeZone;
      let I = B(Number(N), S);
      if (I !== null) {
        return I;
      }
      return new Intl.DateTimeFormat("zh-CN", {
        ...S,
        timeZone: n,
      }).format(new Date(N));
    }
    function scheduleRule(rule) {
      if (typeof rule === "string") {
        return {
          rule,
          tz: n,
        };
      }
      return {
        ...rule,
        tz: n,
      };
    }
    return Object.freeze({
      ZONE: n,
      LABEL: "UTC+8",
      VERSION: 1,
      OFFSET_MS: 28800000,
      HOUR_MS: 3600000,
      DAY_MS: 86400000,
      parts: o,
      fromParts,
      daysInMonth,
      dayStart,
      hourStart,
      monthStart,
      weekStart,
      addMonths,
      monthBoundary,
      monthlyWindow,
      dateKey,
      monthKey,
      dateTimeKey,
      monthDayTime,
      parseDate,
      parseDateTime,
      format,
      scheduleRule,
    });
  });
});
const trafficNotesLib = lazyModule((Zc, ci) => {
  "use strict";

  var li = businessTimeLib();
  var PRECISION_FALLBACK_LABELS_1 = Object.freeze({
    "offline-no-data": "节点离线，无数据",
    "awaiting-report": "还没收到流量上报",
    "data-unavailable": "流量数据暂不可用",
    "time-zone-changed": "主控时区已改变，请重新保存重置时间",
    "boundary-estimated": "部分时段未统计",
    "history-incomplete": "部分时段未统计",
    "billing-expired": "账单已到期，暂按每月统计",
    "billing-missing": "未设置到期日，暂按每月统计",
    "reset-scheduled": "新的重置时间待生效",
  });
  var gl = new Set(["offline_no_data", "awaiting_report", "data_error", "time_zone_changed"]);
  var hl = new Set([
    "inconsistent_carry",
    "boundary_bucket_missing",
    "inconsistent_checkpoint",
    "traffic_read_failed",
  ]);
  var yl = new Set(["awaiting_boundary_sample", "no_traffic_record"]);
  function trafficPrecisionCategory(e) {
    if (!e || typeof e !== "object") {
      return null;
    }
    let t = e.precision && typeof e.precision === "object" ? e.precision : null;
    if (t && gl.has(t.category)) {
      return t.category;
    }
    if (t && t.reason === "time_zone_changed") {
      return "time_zone_changed";
    }
    if ((t && hl.has(t.reason)) || e.readState === "error") {
      return "data_error";
    }
    if ((t && yl.has(t.reason)) || (t && t.state === "pending")) {
      return "awaiting_report";
    }
    if (t && t.boundary_quality === "degraded") {
      return "degraded";
    }
    if (e.readState === "no_data") {
      return "awaiting_report";
    }
    return null;
  }
  function trafficPrimaryMessage(e) {
    if (!e || typeof e !== "object") {
      return "";
    }
    let t = e.precision && typeof e.precision === "object" ? e.precision : null;
    if (t && typeof t.message === "string" && t.message.trim()) {
      return t.message.trim();
    }
    let r = trafficPrecisionCategory(e);
    switch (r) {
      case "offline_no_data":
        return PRECISION_FALLBACK_LABELS_1["offline-no-data"];
      case "awaiting_report":
        return PRECISION_FALLBACK_LABELS_1["awaiting-report"];
      case "data_error":
        return PRECISION_FALLBACK_LABELS_1["data-unavailable"];
      case "time_zone_changed":
        return PRECISION_FALLBACK_LABELS_1["time-zone-changed"];
      case "degraded":
        if (t && t.mode === "carry") {
          return PRECISION_FALLBACK_LABELS_1["history-incomplete"];
        }
        return PRECISION_FALLBACK_LABELS_1["boundary-estimated"];
      default:
        return "";
    }
  }
  function trafficPrecisionTone(e) {
    if (!e || typeof e !== "object") {
      return null;
    }
    let t = trafficPrecisionCategory(e);
    if (t === "data_error") {
      return "error";
    }
    if (t === "time_zone_changed" || t === "degraded") {
      return "warning";
    }
    if (t === "offline_no_data" || t === "awaiting_report") {
      return "muted";
    }
    if (e.period_fallback === "billing_expired" || e.period_fallback === "billing_missing") {
      return "warning";
    }
    let r = e.precision && typeof e.precision === "object" ? e.precision : null;
    if (r && r.effective_at != null && Number.isFinite(Number(r.effective_at))) {
      let n = r.requested_reset_day !== e.reset_day;
      let o = (r.requested_reset_minute ?? 0) !== (e.reset_minute ?? 0);
      if (n || o) {
        return "warning";
      }
    }
    if (r && typeof r.message === "string" && r.message.trim()) {
      return "muted";
    }
    return null;
  }
  function trafficStateShortLabel(e) {
    let t = trafficPrecisionCategory(e);
    if ((e && e.readState === "error") || t === "data_error") {
      return "失败";
    }
    return "暂无";
  }
  function trafficNote(e, { includePrimary = true } = {}) {
    if (!e || typeof e !== "object") {
      return "";
    }
    let r = [];
    let n = includePrimary && trafficPrimaryMessage(e);
    if (n) {
      r.push(n);
    }
    if (e.period_fallback === "billing_expired") {
      r.push(PRECISION_FALLBACK_LABELS_1["billing-expired"]);
    } else if (e.period_fallback === "billing_missing") {
      r.push(PRECISION_FALLBACK_LABELS_1["billing-missing"]);
    }
    if (
      e.precision &&
      e.precision.effective_at != null &&
      Number.isFinite(Number(e.precision.effective_at))
    ) {
      let o = e.precision.requested_reset_day !== e.reset_day;
      let i = (e.precision.requested_reset_minute ?? 0) !== (e.reset_minute ?? 0);
      if (o || i) {
        r.push(
          `\u65B0\u7684\u91CD\u7F6E\u65F6\u95F4\u81EA ${li.monthDayTime(Number(e.precision.effective_at) * 1000)} \u8D77\u751F\u6548`,
        );
      }
    }
    return r.join("；");
  }
  function detailTrafficNotes(e) {
    let t = e?.precision;
    if (
      e?.readState === "ok" &&
      t?.boundary_quality === "degraded" &&
      t.mode !== "carry" &&
      Number.isFinite(e.period_start) &&
      Number.isFinite(t.captured_at) &&
      t.captured_at > e.period_start
    ) {
      let r = li.parts(t.captured_at * 1000);
      return {
        since: `${r.month0 + 1}\u6708${r.day}\u65E5\u8D77`,
        notice: trafficNote(e, {
          includePrimary: false,
        }),
      };
    }
    return {
      since: "",
      notice: trafficNote(e),
    };
  }
  ci.exports = {
    PRECISION_FALLBACK_LABELS: PRECISION_FALLBACK_LABELS_1,
    trafficPrecisionCategory: trafficPrecisionCategory,
    trafficPrimaryMessage: trafficPrimaryMessage,
    trafficPrecisionTone: trafficPrecisionTone,
    trafficStateShortLabel: trafficStateShortLabel,
    trafficNote: trafficNote,
    detailTrafficNotes: detailTrafficNotes,
  };
});
const nqSeverityLib = lazyModule((wi, Sr) => {
  ((e, t) => {
    let r = t();
    e.NetworkQualitySeverity = r;
    if (typeof Sr !== "undefined" && Sr.exports) {
      Sr.exports = r;
    }
  })(typeof globalThis !== "undefined" ? globalThis : wi, () => {
    "use strict";

    let LEVELS = Object.freeze({
      NO_DATA: "no-data",
      GOOD: "good",
      WARNING: "warning",
      CRITICAL: "critical",
    });
    let THRESHOLDS = Object.freeze({
      latencyMs: Object.freeze({
        warning: 200,
        critical: 400,
      }),
      packetLossPct: Object.freeze({
        warning: 3,
        critical: 10,
      }),
    });
    let SPIKE_RULE_1 = Object.freeze({
      ratio: 2,
      minMs: 30,
    });
    let n = Object.freeze({
      [LEVELS.NO_DATA]: -1,
      [LEVELS.GOOD]: 0,
      [LEVELS.WARNING]: 1,
      [LEVELS.CRITICAL]: 2,
    });
    let LEVEL_TOKENS = Object.freeze({
      [LEVELS.NO_DATA]: "--color-network-quality-no-data",
      [LEVELS.GOOD]: "--color-network-quality-good",
      [LEVELS.WARNING]: "--color-network-quality-warning",
      [LEVELS.CRITICAL]: "--color-network-quality-critical",
    });
    function normalizeMeasurement(p) {
      if (p == null || p === "") {
        return null;
      }
      let y = Number(p);
      if (!Number.isFinite(y) || y < 0) {
        return null;
      }
      return y;
    }
    function a(p, y) {
      let w = normalizeMeasurement(p);
      if (w === null) {
        return LEVELS.NO_DATA;
      }
      if (w < y.warning) {
        return LEVELS.GOOD;
      }
      if (w < y.critical) {
        return LEVELS.WARNING;
      }
      return LEVELS.CRITICAL;
    }
    function classifyLatency(p) {
      return a(p, THRESHOLDS.latencyMs);
    }
    function classifyPacketLoss(p) {
      return a(p, THRESHOLDS.packetLossPct);
    }
    function getWorstLevel(p) {
      let y = Array.isArray(p) ? p : Array.from(arguments);
      let e_NO_DATA = LEVELS.NO_DATA;
      for (let P = 0; P < y.length; P += 1) {
        let k = y[P];
        if (Object.prototype.hasOwnProperty.call(n, k) && n[k] > n[e_NO_DATA]) {
          e_NO_DATA = k;
        }
      }
      return e_NO_DATA;
    }
    function classifyCombined(p, y) {
      return getWorstLevel([classifyLatency(p), classifyPacketLoss(y)]);
    }
    let LATENCY_GOOD_TIERS_MS = Object.freeze([60, 120]);
    function latencyTier(p) {
      let y = normalizeMeasurement(p);
      if (y === null) {
        return -1;
      }
      if (y < LATENCY_GOOD_TIERS_MS[0]) {
        return 0;
      }
      if (y < LATENCY_GOOD_TIERS_MS[1]) {
        return 1;
      }
      if (y < THRESHOLDS.latencyMs.warning) {
        return 2;
      }
      if (y < THRESHOLDS.latencyMs.critical) {
        return 3;
      }
      return 4;
    }
    function packetLossTier(p) {
      let y = normalizeMeasurement(p);
      if (y === null) {
        return -1;
      }
      if (y >= THRESHOLDS.packetLossPct.critical) {
        return 4;
      }
      if (y >= THRESHOLDS.packetLossPct.warning) {
        return 3;
      }
      return 0;
    }
    function getToken(p) {
      return LEVEL_TOKENS[p] || LEVEL_TOKENS[LEVELS.NO_DATA];
    }
    return Object.freeze({
      LEVELS,
      THRESHOLDS,
      SPIKE_RULE: SPIKE_RULE_1,
      LEVEL_TOKENS,
      normalizeMeasurement: normalizeMeasurement,
      classifyLatency: classifyLatency,
      classifyPacketLoss: classifyPacketLoss,
      classifyCombined,
      getWorstLevel: getWorstLevel,
      getToken,
      LATENCY_GOOD_TIERS_MS,
      latencyTier: latencyTier,
      packetLossTier: packetLossTier,
    });
  });
});
const ispLib = lazyModule((Ni, kr) => {
  ((e, t) => {
    let r = t();
    e.NetworkTargetIsp = r;
    if (typeof kr !== "undefined" && kr.exports) {
      kr.exports = r;
    }
  })(typeof globalThis !== "undefined" ? globalThis : Ni, () => {
    "use strict";

    let CODES = Object.freeze(["telecom", "unicom", "mobile", "edu", "intl", "other"]);
    let LABELS = Object.freeze({
      telecom: "电信",
      unicom: "联通",
      mobile: "移动",
      edu: "教育网",
      intl: "海外",
      other: "其他",
    });
    let r = Object.freeze([
      ["telecom", /电信|cn2|ctg|chinanet/i],
      ["unicom", /联通|9929|10099|cuii|unicom/i],
      ["mobile", /移动|cmi|cmin2|cmnet/i],
      ["edu", /教育网|cernet/i],
    ]);
    let n = Object.freeze([
      ["telecom", /(^|[-_.])(ct|telecom|chinanet)(?=[-_.\d]|$)/i],
      ["unicom", /(^|[-_.])(cu|unicom)(?=[-_.\d]|$)/i],
      ["mobile", /(^|[-_.])(cm|cmcc|mobile)(?=[-_.\d]|$)/i],
    ]);
    function isCode(s) {
      return typeof s === "string" && CODES.indexOf(s) !== -1;
    }
    function detect(s, m) {
      let c = String(s || "");
      for (let f = 0; f < r.length; f += 1) {
        if (r[f][1].test(c)) {
          return r[f][0];
        }
      }
      let d = String(m || "");
      for (let f = 0; f < n.length; f += 1) {
        if (n[f][1].test(d)) {
          return n[f][0];
        }
      }
      return null;
    }
    function a(s) {
      let m = s && s.isp;
      if (isCode(m)) {
        return {
          isp: m,
          source: "manual",
        };
      }
      return {
        isp: detect(s && s.name, s && s.host) || "other",
        source: "auto",
      };
    }
    function normalizeInput(s) {
      if (s === undefined) {
        return {
          ok: true,
          value: undefined,
        };
      }
      if (s === null || s === "" || s === "auto") {
        return {
          ok: true,
          value: null,
        };
      }
      if (isCode(s)) {
        return {
          ok: true,
          value: s,
        };
      }
      return {
        ok: false,
      };
    }
    function label(s) {
      return LABELS[s] || LABELS.other;
    }
    return Object.freeze({
      CODES,
      LABELS,
      isCode,
      detect,
      resolve: a,
      normalizeInput,
      label,
    });
  });
});
const purchasePremiumLib = lazyModule((ra, Mr) => {
  "use strict";

  ((e) => {
    function readPurchasePremium(i) {
      let amount = i?.amount;
      let l = typeof i?.currency === "string" ? i.currency.trim().toUpperCase() : "";
      if (!Number.isFinite(amount) || amount <= 0 || !/^[A-Z]{3,5}$/.test(l)) {
        return null;
      }
      let u = Math.round(amount * 100);
      if (!Number.isSafeInteger(u) || u / 100 !== amount) {
        return null;
      }
      return {
        amount,
        currency: l,
      };
    }
    function parseInput(i, a) {
      let l = i.trim();
      if (!l) {
        return {
          value: null,
        };
      }
      if (!/^[A-Z]{3,5}$/.test(a)) {
        return {
          error: "收机溢价币种需为 3 至 5 位字母",
        };
      }
      let u = readPurchasePremium({
        amount: Number(l),
        currency: a,
      });
      if (!u || !/^(?:\d+|\d*\.\d{1,2})$/.test(l)) {
        return {
          error: "收机溢价须为正数，最多两位小数。留空可清除。",
        };
      }
      return {
        value: u,
      };
    }
    function summarize(i, a) {
      let l = 0;
      let missing = 0;
      let map = new Map();
      for (let d of i) {
        let f = d?.data?.billing?.purchasePremium;
        if (!f) {
          continue;
        }
        l++;
        let h = f.currency === "CNY" ? 1 : a.get(f.currency);
        if (!Number.isFinite(h) || h <= 0) {
          missing++;
          continue;
        }
        let p = BigInt(Math.round(f.amount * 100));
        map.set(h, (map.get(h) || 0n) + p);
      }
      if (!l) {
        return null;
      }
      let m = 0n;
      let c = 2;
      for (let [d, f] of map) {
        let [h, p] = d.toExponential().split("e");
        let y = h.replace(".", "");
        let w = 2 + y.length - 1 - Number(p);
        if (w > c) {
          m *= 10n ** BigInt(w - c);
          c = w;
        }
        m += f * BigInt(y) * 10n ** BigInt(c - w);
      }
      return {
        count: l,
        missing,
        totalCny: missing === l ? null : +`${m}e-${c}`,
      };
    }
    let o = Object.freeze({
      readPurchasePremium,
      parseInput: parseInput,
      summarize: summarize,
    });
    if (typeof Mr !== "undefined" && Mr.exports) {
      Mr.exports = o;
    } else {
      e.PurchasePremium = o;
    }
  })(typeof globalThis !== "undefined" ? globalThis : ra);
});
const requestFailureModule = asModule(requestFailureLib());
const ho_default = requestFailureModule.default;
async function defaultFetchJSON(e, t = {}) {
  let headers = new Headers(t.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (typeof t.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  let method = String(t.method || "GET").toUpperCase();
  let o;
  try {
    o = await fetch(e, {
      credentials: "same-origin",
      ...t,
      headers,
    });
  } catch (error) {
    throw ho_default.annotate(error, {
      method,
    });
  }
  if (!o.ok) {
    let i = null;
    try {
      i = await o.clone().json();
    } catch {}
    let a = new Error(`\u8BF7\u6C42\u5931\u8D25\uFF1A${o.status}`);
    Object.assign(a, {
      status: o.status,
      payload: i,
    });
    throw ho_default.annotate(a, {
      method,
      status: o.status,
      payload: i,
    });
  }
  return await o.json();
}
function defaultWsUrl(e) {
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${e}`;
}
let fetchJSONImpl = defaultFetchJSON;
let wsUrlImpl = defaultWsUrl;
let wsTicketProvider = null;
let statsChannelProvider = null;
function configureRuntime(e) {
  if (e.fetchJSON) {
    fetchJSONImpl = e.fetchJSON;
  }
  if (e.wsUrl) {
    wsUrlImpl = e.wsUrl;
  }
  if (e.wsTicket) {
    wsTicketProvider = e.wsTicket;
  }
  if (e.statsChannel) {
    statsChannelProvider = e.statsChannel;
  }
}
const runtimeFetch = (e, t) => fetchJSONImpl(e, t);
const runtimeWsUrl = (e) => wsUrlImpl(e);
function notFoundSnapshot(e) {
  let t = readJsonScript("ds-page-data");
  if (t?.page !== "notFound" || t.path.split("?")[0] !== e.pathname) {
    return null;
  }
  return {
    code: t.data?.error?.code === "DENIED" ? "DENIED" : "NOT_FOUND",
    message: "",
  };
}
function restoreScroll(e, t) {
  let r;
  let n;
  let o = false;
  let i = ["wheel", "touchstart", "keydown", "pointerdown"];
  let a = () => {
    o = true;
    r?.disconnect();
    clearTimeout(n);
    for (let u of i) {
      window.removeEventListener(u, a, true);
    }
  };
  let l = () => {
    if (!o && document.documentElement.scrollHeight - window.innerHeight >= t - 1) {
      window.scrollTo(e, t);
      a();
    }
  };
  if (typeof ResizeObserver !== "undefined") {
    r = new ResizeObserver(l);
    r.observe(document.body);
  }
  n = setTimeout(() => {
    if (!o) {
      window.scrollTo(e, t);
    }
    a();
  }, 2000);
  for (let u of i) {
    window.addEventListener(u, a, {
      capture: true,
      passive: true,
    });
  }
  l();
  return a;
}
function scrollToHash(hash) {
  let t;
  try {
    t = decodeURIComponent(hash.slice(1));
  } catch {
    t = hash.slice(1);
  }
  let r = document.getElementById(t) ?? document.getElementsByName(t)[0];
  if (r) {
    r.scrollIntoView();
  } else if (!t) {
    window.scrollTo(0, 0);
  }
}
const ROUTER_STATE_KEY = "dsThemeRouter";
const PAGE_TITLES = {
  home: "首页",
  node: "节点详情",
  "network-quality": "网络质量",
  "service-status": "服务状态",
};
function linkClickTarget(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return null;
  }
  let r = e.target?.closest?.("a[href]");
  if (
    !r ||
    r.hasAttribute("target") ||
    r.hasAttribute("download") ||
    r.relList.contains("external") ||
    r.dataset.reload !== undefined
  ) {
    return null;
  }
  let n = r.getAttribute("href");
  let o = new URL(n.startsWith("#") ? n : r.href, location.href);
  if (o.origin === location.origin) {
    return o;
  }
  return null;
}
function createRouter(get) {
  let t = (N) => ({
    ...N,
    layout: N.page === "service-status" && get().serviceStatus.standalone ? "standalone" : "site",
  });
  let route = createStore(t(cleanUrl(new URL(location.href))), {
    equal: (N, v) => N.url === v.url && N.layout === v.layout,
  });
  let n = (N) => {
    let v = t(N);
    let document_documentElement = document.documentElement;
    if (v.layout === "standalone") {
      document_documentElement.dataset.dsLayout = "standalone";
    } else {
      delete document_documentElement.dataset.dsLayout;
    }
    route.set(v);
  };
  let o = null;
  let i;
  let a;
  let l;
  let u = "";
  let s = 0;
  let m = 0;
  let c = false;
  let d = null;
  let f = null;
  let map = new Map();
  let p = () => [window.scrollX, window.scrollY];
  let y = () => history.state?.[ROUTER_STATE_KEY];
  let w = (position) =>
    history.replaceState(
      {
        ...history.state,
        [ROUTER_STATE_KEY]: {
          id: u,
          position,
          index: s,
        },
      },
      "",
    );
  let P = () => {
    map.set(u, p());
    if (map.size > 100) {
      map.delete(map.keys().next().value);
    }
  };
  let k = (N, v) => {
    let S = y();
    u = S?.id ?? `${Date.now()}-${++m}`;
    s = v ?? S?.index ?? s;
    w(N);
  };
  let C = () => {
    a?.();
    a = undefined;
    let N = i;
    i = undefined;
    N?.();
  };
  let R = (N) => {
    let v = d;
    if (v) {
      d = null;
      f?.skipTransition();
      if (N) {
        v();
      }
    }
  };
  let T = () =>
    c &&
    get().appearance.pageTransitions &&
    typeof document.startViewTransition === "function" &&
    document.visibilityState === "visible" &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let M = (N, v, S) => {
    let document_documentElement = document.documentElement;
    d = N;
    let D = document.startViewTransition(() => {
      if (d !== N) {
        return;
      }
      d = null;
      document_documentElement.dataset.dsNav = v;
      N();
      let window_scrollY = window.scrollY;
      if (typeof queueMicrotask === "function") {
        return new Promise((resolve) => {
          queueMicrotask(() => {
            if (S && f === D && window.scrollY !== window_scrollY && window.scrollY > 0) {
              window.scrollTo(0, 0);
            }
            resolve();
          });
        });
      }
    });
    f = D;
    let O = D;
    O.ready?.catch(() => {});
    O.updateCallbackDone?.catch(() => {});
    let A = () => {
      if (f === D) {
        f = null;
        delete document_documentElement.dataset.dsNav;
      }
    };
    D.finished.then(A, A);
  };
  let B = (N, v, S = false, I = "forward") => {
    let D = () => {
      C();
      let O = cleanUrl(N);
      let A = notFoundSnapshot(N)
        ? {
            ...O,
            page: "other",
          }
        : O;
      n(A);
      let L =
        A.page === "other"
          ? "页面未找到"
          : (get().navigation.items.find((E) => cleanUrl(new URL(E.href, location.origin)).page === A.page)
              ?.label ?? PAGE_TITLES[A.page]);
      document.title = A.page === "home" ? get().site.name : `${L} - ${get().site.name}`;
      let _ = A.page === "other" ? o?.notFound : (o?.[A.page] ?? o?.notFound);
      if (_) {
        i = _({
          params: A.params,
          url: new URL(A.url),
        });
      } else {
        let E = new URL(A.url);
        E.searchParams.set("nlx_theme", "off");
        location.replace(E.href);
      }
      if (v) {
        a = restoreScroll(...v);
      } else if (N.hash) {
        scrollToHash(N.hash);
      } else if (!S) {
        window.scrollTo(0, 0);
      }
    };
    if (S || !T()) {
      D();
    } else {
      M(D, I, !v && !N.hash);
    }
  };
  let navigate = (N, { replace = false } = {}) => {
    let S = new URL(N, location.href);
    if (!o || !matchPage(S, get().pages, location.origin)) {
      let D = isThemedStatPage(S) ?? S.href;
      if (replace) {
        location.replace(D);
      } else {
        location.assign(D);
      }
      return;
    }
    let I = S.pathname === location.pathname && S.search === location.search;
    R(I);
    P();
    w(p());
    if (replace) {
      history.replaceState({}, "", S.href);
    } else {
      history.pushState({}, "", S.href);
    }
    k(undefined, replace ? s : s + 1);
    if (I) {
      a?.();
      n(cleanUrl(S));
      scrollToHash(S.hash);
    } else {
      B(S);
    }
  };
  let dispose = () => {
    R(false);
    l?.();
    l = undefined;
    C();
    o = null;
    map.clear();
    delete document.documentElement.dataset.dsLayout;
  };
  return {
    route,
    navigate,
    dispose,
    relayout() {
      if (o && t(route.get()).layout !== route.get().layout) {
        n(route.get());
      }
    },
    href(N, v) {
      if (N === "node" && !v?.sid) {
        throw new TypeError("node 路由需要 sid");
      }
      let S =
        N === "node"
          ? `/stats/${encodeURIComponent(v.sid)}`
          : N === "service-status"
            ? v?.key
              ? `/service-status/services/${encodeURIComponent(v.key)}`
              : "/service-status"
            : N === "home"
              ? "/"
              : "/network-quality";
      let I = new URL(S, location.origin);
      let D = ["range", "view", "status", "expiry", "region", "group", "target"];
      for (let O of D) {
        let A = v?.query?.[O];
        if (typeof A === "string") {
          I.searchParams.set(O, A);
        }
      }
      if (v?.tab && N === "node") {
        I.hash = v.tab === "overview" ? "status" : v.tab;
      }
      if (v?.sid && N === "network-quality") {
        I.searchParams.set("sid", v.sid);
      }
      return I.pathname + I.search + I.hash;
    },
    start(N, { viewTransition = false } = {}) {
      dispose();
      o = N;
      c = viewTransition;
      let S = y()?.position;
      k(S);
      let history_scrollRestoration = history.scrollRestoration;
      history.scrollRestoration = "manual";
      let D = (_) => {
        let E = linkClickTarget(_);
        if (!(!E || (!matchPage(E, get().pages, location.origin) && !isThemedStatPage(E)))) {
          _.preventDefault();
          navigate(E.href);
        }
      };
      let O = () => {
        R(false);
        P();
        let _ = new URL(location.href);
        if (!matchPage(_, get().pages, location.origin)) {
          location.reload();
          return;
        }
        let E = y();
        let G = (E && map.get(E.id)) ?? E?.position ?? [0, 0];
        let Q = E?.index !== undefined && E.index > s ? "forward" : "back";
        let Y = new URL(route.get().url);
        k(G);
        if (Y.pathname === _.pathname && Y.search === _.search) {
          a?.();
          n(cleanUrl(_));
          a = restoreScroll(...G);
        } else {
          B(_, G, false, Q);
        }
      };
      let A = () => {
        R(false);
        P();
        k(p());
        C();
      };
      let L = (_) => {
        if (_.persisted) {
          B(new URL(location.href), y()?.position, true);
        }
      };
      document.addEventListener("click", D);
      window.addEventListener("popstate", O);
      window.addEventListener("pagehide", A);
      window.addEventListener("pageshow", L);
      l = () => {
        document.removeEventListener("click", D);
        window.removeEventListener("popstate", O);
        window.removeEventListener("pagehide", A);
        window.removeEventListener("pageshow", L);
        history.scrollRestoration = history_scrollRestoration;
      };
      B(new URL(location.href), S, true);
    },
  };
}
const FLAG_SIZES = {
  AD: {
    width: 640,
    height: 480,
  },
  AE: {
    width: 640,
    height: 480,
  },
  AF: {
    width: 640,
    height: 480,
  },
  AG: {
    width: 640,
    height: 480,
  },
  AI: {
    width: 640,
    height: 480,
  },
  AL: {
    width: 640,
    height: 480,
  },
  AM: {
    width: 640,
    height: 480,
  },
  AO: {
    width: 640,
    height: 480,
  },
  AQ: {
    width: 640,
    height: 480,
  },
  AR: {
    width: 640,
    height: 480,
  },
  AS: {
    width: 640,
    height: 480,
  },
  AT: {
    width: 640,
    height: 480,
  },
  AU: {
    width: 640,
    height: 480,
  },
  AW: {
    width: 640,
    height: 480,
  },
  AX: {
    width: 640,
    height: 480,
  },
  AZ: {
    width: 640,
    height: 480,
  },
  BA: {
    width: 640,
    height: 480,
  },
  BB: {
    width: 640,
    height: 480,
  },
  BD: {
    width: 640,
    height: 480,
  },
  BE: {
    width: 640,
    height: 480,
  },
  BF: {
    width: 640,
    height: 480,
  },
  BG: {
    width: 640,
    height: 480,
  },
  BH: {
    width: 640,
    height: 480,
  },
  BI: {
    width: 640,
    height: 480,
  },
  BJ: {
    width: 640,
    height: 480,
  },
  BL: {
    width: 640,
    height: 480,
  },
  BM: {
    width: 640,
    height: 480,
  },
  BN: {
    width: 640,
    height: 480,
  },
  BO: {
    width: 640,
    height: 480,
  },
  BQ: {
    width: 640,
    height: 480,
  },
  BR: {
    width: 640,
    height: 480,
  },
  BS: {
    width: 640,
    height: 480,
  },
  BT: {
    width: 640,
    height: 480,
  },
  BV: {
    width: 640,
    height: 480,
  },
  BW: {
    width: 640,
    height: 480,
  },
  BY: {
    width: 640,
    height: 480,
  },
  BZ: {
    width: 640,
    height: 480,
  },
  CA: {
    width: 640,
    height: 480,
  },
  CC: {
    width: 640,
    height: 480,
  },
  CD: {
    width: 640,
    height: 480,
  },
  CF: {
    width: 640,
    height: 480,
  },
  CG: {
    width: 640,
    height: 480,
  },
  CH: {
    width: 640,
    height: 480,
  },
  CI: {
    width: 640,
    height: 480,
  },
  CK: {
    width: 640,
    height: 480,
  },
  CL: {
    width: 640,
    height: 480,
  },
  CM: {
    width: 640,
    height: 480,
  },
  CN: {
    width: 640,
    height: 480,
  },
  CO: {
    width: 640,
    height: 480,
  },
  CP: {
    width: 640,
    height: 480,
  },
  CR: {
    width: 640,
    height: 480,
  },
  CU: {
    width: 640,
    height: 480,
  },
  CV: {
    width: 640,
    height: 480,
  },
  CW: {
    width: 640,
    height: 480,
  },
  CX: {
    width: 640,
    height: 480,
  },
  CY: {
    width: 640,
    height: 480,
  },
  CZ: {
    width: 640,
    height: 480,
  },
  DE: {
    width: 640,
    height: 480,
  },
  DG: {
    width: 640,
    height: 480,
  },
  DJ: {
    width: 640,
    height: 480,
  },
  DK: {
    width: 640,
    height: 480,
  },
  DM: {
    width: 640,
    height: 480,
  },
  DO: {
    width: 640,
    height: 480,
  },
  DZ: {
    width: 640,
    height: 480,
  },
  EC: {
    width: 640,
    height: 480,
  },
  EE: {
    width: 640,
    height: 480,
  },
  EG: {
    width: 640,
    height: 480,
  },
  EH: {
    width: 640,
    height: 480,
  },
  ER: {
    width: 640,
    height: 480,
  },
  ES: {
    width: 640,
    height: 480,
  },
  ET: {
    width: 640,
    height: 480,
  },
  EU: {
    width: 640,
    height: 480,
  },
  FI: {
    width: 640,
    height: 480,
  },
  FJ: {
    width: 640,
    height: 480,
  },
  FK: {
    width: 640,
    height: 480,
  },
  FM: {
    width: 640,
    height: 480,
  },
  FO: {
    width: 640,
    height: 480,
  },
  FR: {
    width: 640,
    height: 480,
  },
  GA: {
    width: 640,
    height: 480,
  },
  GB: {
    width: 640,
    height: 480,
  },
  GD: {
    width: 640,
    height: 480,
  },
  GE: {
    width: 640,
    height: 480,
  },
  GF: {
    width: 640,
    height: 480,
  },
  GG: {
    width: 640,
    height: 480,
  },
  GH: {
    width: 640,
    height: 480,
  },
  GI: {
    width: 640,
    height: 480,
  },
  GL: {
    width: 640,
    height: 480,
  },
  GM: {
    width: 640,
    height: 480,
  },
  GN: {
    width: 640,
    height: 480,
  },
  GP: {
    width: 640,
    height: 480,
  },
  GQ: {
    width: 640,
    height: 480,
  },
  GR: {
    width: 640,
    height: 480,
  },
  GS: {
    width: 640,
    height: 480,
  },
  GT: {
    width: 640,
    height: 480,
  },
  GU: {
    width: 640,
    height: 480,
  },
  GW: {
    width: 640,
    height: 480,
  },
  GY: {
    width: 640,
    height: 480,
  },
  HK: {
    width: 640,
    height: 480,
  },
  HM: {
    width: 640,
    height: 480,
  },
  HN: {
    width: 640,
    height: 480,
  },
  HR: {
    width: 640,
    height: 480,
  },
  HT: {
    width: 640,
    height: 480,
  },
  HU: {
    width: 640,
    height: 480,
  },
  IC: {
    width: 640,
    height: 480,
  },
  ID: {
    width: 640,
    height: 480,
  },
  IE: {
    width: 640,
    height: 480,
  },
  IL: {
    width: 640,
    height: 480,
  },
  IM: {
    width: 640,
    height: 480,
  },
  IN: {
    width: 640,
    height: 480,
  },
  IO: {
    width: 640,
    height: 480,
  },
  IQ: {
    width: 640,
    height: 480,
  },
  IR: {
    width: 640,
    height: 480,
  },
  IS: {
    width: 640,
    height: 480,
  },
  IT: {
    width: 640,
    height: 480,
  },
  JE: {
    width: 640,
    height: 480,
  },
  JM: {
    width: 640,
    height: 480,
  },
  JO: {
    width: 640,
    height: 480,
  },
  JP: {
    width: 640,
    height: 480,
  },
  KE: {
    width: 640,
    height: 480,
  },
  KG: {
    width: 640,
    height: 480,
  },
  KH: {
    width: 640,
    height: 480,
  },
  KI: {
    width: 640,
    height: 480,
  },
  KM: {
    width: 640,
    height: 480,
  },
  KN: {
    width: 640,
    height: 480,
  },
  KP: {
    width: 640,
    height: 480,
  },
  KR: {
    width: 640,
    height: 480,
  },
  KW: {
    width: 640,
    height: 480,
  },
  KY: {
    width: 640,
    height: 480,
  },
  KZ: {
    width: 640,
    height: 480,
  },
  LA: {
    width: 640,
    height: 480,
  },
  LB: {
    width: 640,
    height: 480,
  },
  LC: {
    width: 640,
    height: 480,
  },
  LI: {
    width: 640,
    height: 480,
  },
  LK: {
    width: 640,
    height: 480,
  },
  LR: {
    width: 640,
    height: 480,
  },
  LS: {
    width: 640,
    height: 480,
  },
  LT: {
    width: 640,
    height: 480,
  },
  LU: {
    width: 640,
    height: 480,
  },
  LV: {
    width: 640,
    height: 480,
  },
  LY: {
    width: 640,
    height: 480,
  },
  MA: {
    width: 640,
    height: 480,
  },
  MC: {
    width: 640,
    height: 480,
  },
  MD: {
    width: 640,
    height: 480,
  },
  ME: {
    width: 640,
    height: 480,
  },
  MF: {
    width: 640,
    height: 480,
  },
  MG: {
    width: 640,
    height: 480,
  },
  MH: {
    width: 640,
    height: 480,
  },
  MK: {
    width: 640,
    height: 480,
  },
  ML: {
    width: 640,
    height: 480,
  },
  MM: {
    width: 640,
    height: 480,
  },
  MN: {
    width: 640,
    height: 480,
  },
  MO: {
    width: 640,
    height: 480,
  },
  MP: {
    width: 640,
    height: 480,
  },
  MQ: {
    width: 640,
    height: 480,
  },
  MR: {
    width: 640,
    height: 480,
  },
  MS: {
    width: 640,
    height: 480,
  },
  MT: {
    width: 640,
    height: 480,
  },
  MU: {
    width: 640,
    height: 480,
  },
  MV: {
    width: 640,
    height: 480,
  },
  MW: {
    width: 640,
    height: 480,
  },
  MX: {
    width: 640,
    height: 480,
  },
  MY: {
    width: 640,
    height: 480,
  },
  MZ: {
    width: 640,
    height: 480,
  },
  NA: {
    width: 640,
    height: 480,
  },
  NC: {
    width: 640,
    height: 480,
  },
  NE: {
    width: 640,
    height: 480,
  },
  NF: {
    width: 640,
    height: 480,
  },
  NG: {
    width: 640,
    height: 480,
  },
  NI: {
    width: 640,
    height: 480,
  },
  NL: {
    width: 640,
    height: 480,
  },
  NO: {
    width: 640,
    height: 480,
  },
  NP: {
    width: 640,
    height: 480,
  },
  NR: {
    width: 640,
    height: 480,
  },
  NU: {
    width: 640,
    height: 480,
  },
  NZ: {
    width: 640,
    height: 480,
  },
  OM: {
    width: 640,
    height: 480,
  },
  PA: {
    width: 640,
    height: 480,
  },
  PC: {
    width: 640,
    height: 480,
  },
  PE: {
    width: 640,
    height: 480,
  },
  PF: {
    width: 640,
    height: 480,
  },
  PG: {
    width: 640,
    height: 480,
  },
  PH: {
    width: 640,
    height: 480,
  },
  PK: {
    width: 640,
    height: 480,
  },
  PL: {
    width: 640,
    height: 480,
  },
  PM: {
    width: 640,
    height: 480,
  },
  PN: {
    width: 640,
    height: 480,
  },
  PR: {
    width: 640,
    height: 480,
  },
  PS: {
    width: 640,
    height: 480,
  },
  PT: {
    width: 640,
    height: 480,
  },
  PW: {
    width: 640,
    height: 480,
  },
  PY: {
    width: 640,
    height: 480,
  },
  QA: {
    width: 640,
    height: 480,
  },
  RE: {
    width: 640,
    height: 480,
  },
  RO: {
    width: 640,
    height: 480,
  },
  RS: {
    width: 640,
    height: 480,
  },
  RU: {
    width: 640,
    height: 480,
  },
  RW: {
    width: 640,
    height: 480,
  },
  SA: {
    width: 640,
    height: 480,
  },
  SB: {
    width: 640,
    height: 480,
  },
  SC: {
    width: 640,
    height: 480,
  },
  SD: {
    width: 640,
    height: 480,
  },
  SE: {
    width: 640,
    height: 480,
  },
  SG: {
    width: 640,
    height: 480,
  },
  SH: {
    width: 640,
    height: 480,
  },
  SI: {
    width: 640,
    height: 480,
  },
  SJ: {
    width: 640,
    height: 480,
  },
  SK: {
    width: 640,
    height: 480,
  },
  SL: {
    width: 640,
    height: 480,
  },
  SM: {
    width: 640,
    height: 480,
  },
  SN: {
    width: 640,
    height: 480,
  },
  SO: {
    width: 640,
    height: 480,
  },
  SR: {
    width: 640,
    height: 480,
  },
  SS: {
    width: 640,
    height: 480,
  },
  ST: {
    width: 640,
    height: 480,
  },
  SV: {
    width: 640,
    height: 480,
  },
  SX: {
    width: 640,
    height: 480,
  },
  SY: {
    width: 640,
    height: 480,
  },
  SZ: {
    width: 640,
    height: 480,
  },
  TC: {
    width: 640,
    height: 480,
  },
  TD: {
    width: 640,
    height: 480,
  },
  TF: {
    width: 640,
    height: 480,
  },
  TG: {
    width: 640,
    height: 480,
  },
  TH: {
    width: 640,
    height: 480,
  },
  TJ: {
    width: 640,
    height: 480,
  },
  TK: {
    width: 640,
    height: 480,
  },
  TL: {
    width: 640,
    height: 480,
  },
  TM: {
    width: 640,
    height: 480,
  },
  TN: {
    width: 640,
    height: 480,
  },
  TO: {
    width: 640,
    height: 480,
  },
  TR: {
    width: 640,
    height: 480,
  },
  TT: {
    width: 640,
    height: 480,
  },
  TV: {
    width: 640,
    height: 480,
  },
  TW: {
    width: 640,
    height: 480,
  },
  TZ: {
    width: 640,
    height: 480,
  },
  UA: {
    width: 640,
    height: 480,
  },
  UG: {
    width: 640,
    height: 480,
  },
  UM: {
    width: 640,
    height: 480,
  },
  UN: {
    width: 640,
    height: 480,
  },
  US: {
    width: 640,
    height: 480,
  },
  UY: {
    width: 640,
    height: 480,
  },
  UZ: {
    width: 640,
    height: 480,
  },
  VA: {
    width: 640,
    height: 480,
  },
  VC: {
    width: 640,
    height: 480,
  },
  VE: {
    width: 640,
    height: 480,
  },
  VG: {
    width: 640,
    height: 480,
  },
  VI: {
    width: 640,
    height: 480,
  },
  VN: {
    width: 640,
    height: 480,
  },
  VU: {
    width: 640,
    height: 480,
  },
  WF: {
    width: 640,
    height: 480,
  },
  WS: {
    width: 640,
    height: 480,
  },
  XK: {
    width: 640,
    height: 480,
  },
  XX: {
    width: 640,
    height: 480,
  },
  YE: {
    width: 640,
    height: 480,
  },
  YT: {
    width: 640,
    height: 480,
  },
  ZA: {
    width: 640,
    height: 480,
  },
  ZM: {
    width: 640,
    height: 480,
  },
  ZW: {
    width: 640,
    height: 480,
  },
};
const OS_LOGO_SIZES = {
  almalinux: {
    width: 24,
    height: 24,
  },
  alpinelinux: {
    width: 24,
    height: 24,
  },
  android: {
    width: 24,
    height: 24,
  },
  apple: {
    width: 24,
    height: 24,
  },
  archlinux: {
    width: 24,
    height: 24,
  },
  centos: {
    width: 24,
    height: 24,
  },
  debian: {
    width: 24,
    height: 24,
  },
  docker: {
    width: 24,
    height: 24,
  },
  elementary: {
    width: 24,
    height: 24,
  },
  fedora: {
    width: 24,
    height: 24,
  },
  freebsd: {
    width: 24,
    height: 24,
  },
  gentoo: {
    width: 24,
    height: 24,
  },
  kalilinux: {
    width: 24,
    height: 24,
  },
  linux: {
    width: 24,
    height: 24,
  },
  linuxmint: {
    width: 24,
    height: 24,
  },
  manjaro: {
    width: 24,
    height: 24,
  },
  openbsd: {
    width: 24,
    height: 24,
  },
  opensuse: {
    width: 24,
    height: 24,
  },
  popos: {
    width: 24,
    height: 24,
  },
  redhat: {
    width: 24,
    height: 24,
  },
  rockylinux: {
    width: 24,
    height: 24,
  },
  ubuntu: {
    width: 24,
    height: 24,
  },
  windows: {
    width: 256,
    height: 256,
  },
};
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
const WALLPAPER_PRESETS = [
  {
    id: "starry-night",
    name: "星空",
    url: "/bgsvg/starry-night.svg",
  },
  {
    id: "monitor-dashboard",
    name: "晨曦 / 极光",
    url: "/bgsvg/monitor-dashboard.svg",
  },
  {
    id: "night-arch",
    name: "光影",
    url: "/bgsvg/night-arch.svg",
  },
  {
    id: "deep-space",
    name: "云脉 / 流线",
    url: "/bgsvg/deep-space.svg",
  },
];
const COUNTRY_CODE_SET = new Set(COUNTRY_CODES);
const OS_ALIASES = {
  alpine: "alpinelinux",
  rocky: "rockylinux",
  alma: "almalinux",
  arch: "archlinux",
  darwin: "apple",
  macos: "apple",
  osx: "apple",
  raspbian: "raspberrypi",
  suse: "opensuse",
};
function osLogoName(e) {
  let t = e?.trim().toLowerCase() ?? "";
  if (!t) {
    return "";
  }
  let r = t.replace(/[^a-z0-9-]+/g, "");
  if (Object.hasOwn(OS_LOGO_SIZES, r)) {
    return r;
  }
  if (OS_ALIASES[r] && Object.hasOwn(OS_LOGO_SIZES, OS_ALIASES[r])) {
    return OS_ALIASES[r];
  }
  let n = t.split(/[\s/_-]+/)[0]?.replace(/[^a-z0-9]+/g, "") ?? "";
  if (n && Object.hasOwn(OS_LOGO_SIZES, n)) {
    return n;
  }
  if (n && OS_ALIASES[n] && Object.hasOwn(OS_LOGO_SIZES, OS_ALIASES[n])) {
    return OS_ALIASES[n];
  }
  return "";
}
var siteAssets = {
  flag(e) {
    let t = e?.trim().toUpperCase();
    if (t && !["LO", "OT"].includes(t) && COUNTRY_CODE_SET.has(t)) {
      return `/img/flags/${t}.SVG`;
    }
    return null;
  },
  flagDimensions(e) {
    let t = e?.trim().toUpperCase();
    let r = t && siteAssets.flag(t) ? FLAG_SIZES[t] : null;
    if (r) {
      return {
        ...r,
      };
    }
    return null;
  },
  osDimensions(e) {
    let t = osLogoName(e) || "linux";
    return {
      ...(OS_LOGO_SIZES[t] ?? OS_LOGO_SIZES.linux),
    };
  },
  os(e) {
    let t = osLogoName(e);
    if (t) {
      return `/img/os-logos/streamline/${t}.svg`;
    }
    return null;
  },
  brandingPresets: () =>
    COLOR_PRESETS.map((e) => ({
      id: e.id,
      name: e.label,
      brandColor: e.brandColor,
      surfaceColor: e.surfaceColor,
      surfaceColorDark: e.surfaceColorDark,
    })),
  wallpaperPresets: () =>
    WALLPAPER_PRESETS.map((e) => ({
      ...e,
    })),
};
const lazyLoads = {};
function load(e) {
  switch (e) {
    case "map":
      return (lazyLoads.map ??= import("./route-map")
        .then((t) => t.map)
        .catch((t) => {
          delete lazyLoads.map;
          throw toSdkError(t);
        }));
    case "icons":
      return (lazyLoads.icons ??= import("./icons")
        .then((t) => t.icons)
        .catch((t) => {
          delete lazyLoads.icons;
          throw toSdkError(t);
        }));
    default:
      return Promise.reject(new SdkError("UNSUPPORTED"));
  }
}
function sameOriginUrl(e) {
  try {
    let t = new URL(e, location.origin);
    if (t.origin === location.origin) {
      return t.toString();
    }
    if (t.protocol === "http:" || t.protocol === "https:") {
      return `/api/wallpaper-proxy?u=${encodeURIComponent(t.toString())}`;
    }
  } catch {}
  return e;
}
function saveDataMode() {
  let navigator_connection = navigator.connection;
  if (navigator_connection) {
    return (
      !!navigator_connection.saveData ||
      navigator_connection.effectiveType === "slow-2g" ||
      navigator_connection.effectiveType === "2g"
    );
  }
  return false;
}
function videoSource(url) {
  let src = sameOriginUrl(url);
  let r = /\.(3840x2160|2560x1440|1920x1080|1280x720|720p|1080p|4k)\.(mp4|webm|ogg)/i;
  if (src.includes("/api/wallpaper-proxy") || !r.test(src)) {
    return {
      src,
      poster: "",
    };
  }
  let navigator_connection = navigator.connection;
  let o = src.replace(r, ".$2");
  let i = src.replace(r, "-poster.jpg");
  let a = navigator_connection?.effectiveType === "4g" && (navigator_connection.downlink ?? 10) > 5;
  let l = /Android|iPhone|iPad/i.test(navigator.userAgent);
  let u = navigator_connection?.saveData ? "720p" : a || !l ? "1080p" : "720p";
  return {
    src: o.replace(/\.(mp4|webm|ogg)$/i, `.${u}.$1`),
    poster: i,
  };
}
function createAppearance(config) {
  let t = {};
  let r = null;
  let n = "";
  let o = "";
  let i = false;
  let a;
  let l = null;
  let u = null;
  let s = null;
  let m = () => {
    let k = config.store.get();
    let C = {
      ...readGuestAppearance(false),
      ...t,
    };
    let R = config.environment();
    let T = findPreset(C.brandingPresetId);
    let wallpaper = k.appearance.wallpaper;
    let B = config.bootstrap();
    let enabled = typeof C.wallpaperOff === "boolean" ? !C.wallpaperOff : wallpaper.enabled;
    let primary = B ? devicePref(B.theme.wallpaper, R.dark, R.mobile, location.origin) : null;
    let resolved = primary?.fallback && primary.url === o ? primary.fallback : primary;
    let v = COLOR_PRESETS.find(
      (I) =>
        I.brandColor.toLowerCase() === k.appearance.brandColor.toLowerCase() &&
        I.surfaceColor.toLowerCase() === k.appearance.surfaceColor.toLowerCase() &&
        I.surfaceColorDark.toLowerCase() === k.appearance.surfaceColorDark.toLowerCase(),
    );
    return {
      result: {
        mode: R.dark ? "dark" : "light",
        brandColor: T?.brandColor ?? k.appearance.brandColor,
        surfaceColor: T?.surfaceColor ?? k.appearance.surfaceColor,
        surfaceColorDark: T?.surfaceColorDark ?? k.appearance.surfaceColorDark,
        darkAccentOverride: k.appearance.darkAccentOverride,
        brandingPresetId: T?.id ?? k.appearance.brandingPresetId ?? v?.id ?? null,
        glass: {
          ...k.appearance.glass,
          enabled: C.glass ?? k.appearance.glass.enabled,
        },
        customCss: k.appearance.customCss,
        customCssOff: C.customCssOff === true,
        pageTransitions: k.appearance.pageTransitions,
        wallpaper: {
          ...wallpaper,
          enabled,
          kind: enabled && resolved ? (resolved.video ? "video" : "image") : "none",
          state: enabled && resolved ? "loading" : "disabled",
          readyUrl: null,
          poster: null,
        },
      },
      resolved,
      primary,
    };
  };
  let c = () => {
    if (s) {
      s.onload = null;
      s.onerror = null;
      s.onloadeddata = null;
      s.removeAttribute("src");
      if (s instanceof HTMLVideoElement) {
        s.pause();
        s.load();
      }
      s = null;
    }
  };
  let d = () => {
    clearTimeout(a);
    l?.abort();
    l = null;
    c();
  };
  let f = () => {
    if (u) {
      URL.revokeObjectURL(u);
      u = null;
    }
  };
  let h = () => {
    let { result } = m();
    let C = JSON.stringify([result.wallpaper, config.bootstrap()?.theme.wallpaper.sourceMode]);
    if (C !== n) {
      d();
      f();
      n = C;
      r = null;
    }
    return {
      ...result,
      wallpaper: r
        ? {
            ...result.wallpaper,
            ...r,
          }
        : result.wallpaper,
    };
  };
  let p = createStore(h(), {
    equal: (k, C) => JSON.stringify(k) === JSON.stringify(C),
    start() {
      i = true;
      let k = () => {
        p.set(h());
        w();
      };
      let C = () => {
        t = {};
        k();
      };
      let R = config.store.subscribe(k);
      let T = config.environmentStore.subscribe(k);
      document.addEventListener(GUEST_PREFS_EVENT, k);
      window.addEventListener("storage", C);
      document.addEventListener("visibilitychange", y);
      k();
      return () => {
        i = false;
        R();
        T();
        document.removeEventListener(GUEST_PREFS_EVENT, k);
        window.removeEventListener("storage", C);
        document.removeEventListener("visibilitychange", y);
        d();
        f();
        r = null;
      };
    },
  });
  let y = () => {
    if (document.hidden) {
      d();
      if (r?.state === "loading") {
        r = null;
      }
    } else {
      w();
    }
  };
  async function w() {
    if (!i || document.hidden || l) {
      return;
    }
    let k = h();
    let { resolved, primary } = m();
    if (!resolved || !k.wallpaper.enabled || r?.state === "ready" || r?.state === "error") {
      return;
    }
    let abortController = new AbortController();
    l = abortController;
    let M = n;
    let B = (U, readyUrl, N = null) => {
      if (!(abortController.signal.aborted || M !== n)) {
        clearTimeout(a);
        l = null;
        c();
        if (U === "error" && primary?.fallback && resolved === primary) {
          o = primary.url;
          r = null;
          p.set(h());
          w();
          return;
        }
        r = {
          ...k.wallpaper,
          state: U,
          readyUrl,
          poster: N,
        };
        p.set(h());
      }
    };
    a = setTimeout(() => {
      B("error", null);
      abortController.abort();
    }, 15000);
    try {
      let U = new URL(resolved.url, location.origin);
      if (!["http:", "https:"].includes(U.protocol)) {
        throw new Error("invalid wallpaper");
      }
      let j = U.origin === location.origin ? U.href : `/api/wallpaper-proxy?u=${encodeURIComponent(U.href)}`;
      if (resolved.random) {
        if (U.origin !== location.origin) {
          j += "&mode=random-api";
        }
        let N = await fetch(j, {
          signal: abortController.signal,
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!N.ok) {
          throw new Error("wallpaper");
        }
        let v = await N.blob();
        if (abortController.signal.aborted) {
          return;
        }
        u = URL.createObjectURL(v);
        j = u;
      }
      if (resolved.video) {
        if (saveDataMode()) {
          d();
          r = {
            ...k.wallpaper,
            kind: "none",
            state: "disabled",
            readyUrl: null,
            poster: null,
          };
          p.set(h());
          return;
        }
        let N = videoSource(resolved.url);
        j = N.src;
        let v = document.createElement("video");
        s = v;
        v.preload = "auto";
        v.muted = true;
        v.onloadeddata = () => {
          B("ready", j, N.poster || null);
        };
        v.onerror = () => B("error", null);
        v.src = j;
      } else {
        let N = new Image();
        s = N;
        N.onload = () => B("ready", j);
        N.onerror = () => B("error", null);
        N.src = j;
      }
    } catch {
      B("error", null);
    }
  }
  let P = {
    brandingPresetId: "brandingPresetId",
    wallpaperEnabled: "wallpaperOff",
    glassEnabled: "glass",
    customCssOff: "customCssOff",
  };
  return {
    get() {
      p.set(h());
      return p.get();
    },
    subscribe: p.subscribe,
    setPreferences(k) {
      for (let [C, R] of Object.entries(k)) {
        if (!(C in P)) {
          continue;
        }
        let T = P[C];
        if (
          (C === "brandingPresetId" && R !== null && !findPreset(R)) ||
          (C !== "brandingPresetId" && R !== null && typeof R !== "boolean")
        ) {
          continue;
        }
        let M = R === null ? undefined : C === "wallpaperEnabled" ? !R : R;
        let B = {
          ...readGuestAppearance(false),
          ...t,
        };
        if (!Object.is(B[T], M)) {
          Object.assign(t, {
            [T]: M,
          });
          setGuestAppearance(T, M);
        }
      }
      p.set(h());
      w();
    },
    resetPreferences() {
      t = {};
      clearGuestAppearance();
      p.set(h());
      w();
    },
  };
}
function textOr(e, t = "") {
  if (typeof e === "string" && e.trim()) {
    return e.trim();
  }
  return t;
}
function toNumber(e) {
  if (e == null || e === "") {
    return null;
  }
  let t = Number(e);
  if (Number.isFinite(t)) {
    return t;
  }
  return null;
}
function normalizeOverall(e) {
  let t = textOr(e, "unknown").toLowerCase();
  if (["operational", "degraded", "outage", "unknown"].includes(t)) {
    return t;
  }
  return "unknown";
}
function normalizeQuality(quality) {
  let t = textOr(quality, "no_data").toLowerCase();
  if (["stable", "degraded", "critical", "no_data"].includes(t)) {
    return t;
  }
  return "no_data";
}
function isHot(e) {
  let t = toNumber(e);
  return t !== null && t >= 80;
}
const STATUS_RANGES = ["24h", "7d", "90d"];
const RANGE_SECONDS = {
  "24h": 86400,
  "7d": 7 * 86400,
  "90d": 90 * 86400,
};
function normalizeRange(e) {
  if (STATUS_RANGES.includes(e)) {
    return e;
  }
  return "7d";
}
function summarizeStatus(e) {
  let services = Array.isArray(e.services) ? e.services : [];
  let current =
    e.current_incident && typeof e.current_incident === "object" && Object.keys(e.current_incident).length
      ? e.current_incident
      : null;
  let recent = Array.isArray(e.recent_incidents) ? e.recent_incidents : [];
  return {
    services,
    current,
    recent,
    state: normalizeOverall(e.overall?.state),
    rep: isHot(e.summary?.coverage_90d),
    more: Math.max(0, (e.recent_incident_total ?? recent.length) - recent.length),
  };
}
function countNotableIncidents(e, t, r) {
  let n = (e.generated_at ?? r) - RANGE_SECONDS[t];
  return (e.incidents ?? []).filter((i) => !i.brief && (i.started_at ?? 0) >= n).length;
}
const toPercent = (e) => {
  let t = toNumber(e);
  if (t === null) {
    return null;
  }
  return Math.max(0, Math.min(100, t));
};
function parseWindow(e, t) {
  let r = toNumber(e.start_at) ?? 0;
  return {
    startAt: r,
    endAt: toNumber(e.end_at) ?? r + t,
    state: normalizeOverall(e.state),
    quality: normalizeQuality(e.quality).replace("_", "-"),
    availabilityPct: toPercent(e.availability),
    coveragePct: toPercent(e.coverage),
    latencyMs: toNumber(e.avg_latency_ms),
  };
}
function parseServiceItem(e) {
  let t = normalizeOverall(e.state);
  let r = textOr(e.public_key);
  return {
    key: r,
    name: textOr(e.name, "未命名服务"),
    description: textOr(e.description),
    state: t,
    statusReason:
      e.state_reason ??
      (t === "operational"
        ? "normal"
        : t === "outage"
          ? "unreachable"
          : t === "degraded"
            ? "partial-failure"
            : "awaiting-data"),
    href: `/service-status/services/${encodeURIComponent(r)}`,
    availabilityPct: toPercent(e.availability_90d),
    coveragePct: toPercent(e.coverage_90d),
    checkedAt: toNumber(e.checked_at),
    latencyMs: toNumber(e.latency_ms),
    avgLatency90d: toNumber(e.avg_latency_90d),
    history: (e.history ?? []).slice(-90).map((n) => parseWindow(n, 86400)),
  };
}
function parseIncident(e, t, r) {
  let startedAt = toNumber(e.started_at) ?? 0;
  let resolvedAt = toNumber(e.resolved_at);
  let i = e.status === "ongoing";
  return {
    serviceKey: textOr(e.public_key, r?.key),
    serviceName: textOr(e.service_name, r?.name),
    status: i ? "ongoing" : "resolved",
    kind: "outage",
    startedAt,
    resolvedAt,
    duration: i
      ? Math.max(0, t - startedAt)
      : Math.max(0, toNumber(e.duration_seconds) ?? (resolvedAt === null ? 0 : resolvedAt - startedAt)),
    brief: e.brief === true,
  };
}
function parseServiceSummary(e) {
  let t = summarizeStatus(e);
  let coveragePct = toPercent(e.summary?.coverage_90d);
  let n = toNumber(e.generated_at) ?? 0;
  return {
    siteName: textOr(e.site?.name),
    state: t.state,
    serviceCount: t.services.length,
    operationalCount: t.services.filter((o) => normalizeOverall(o.state) === "operational").length,
    availabilityPct: toPercent(e.summary?.availability_90d),
    coveragePct,
    representative: t.rep,
    coverageState: t.rep
      ? "representative"
      : coveragePct !== null && coveragePct > 0
        ? "accumulating"
        : "no-data",
    services: t.services.map(parseServiceItem),
    currentIncident: t.current ? parseIncident(t.current, n) : null,
    recentIncidents: t.recent.map((o) => parseIncident(o, n)),
    recentIncidentTotal: t.recent.length + t.more,
    intervalSec: toNumber(e.interval_sec),
    generatedAt: n,
  };
}
function parseServiceHistory(e, t) {
  let r = normalizeRange(e.range ?? t);
  let n = toNumber(e.generated_at) ?? 0;
  let o = (e.granularity ? e.granularity === "day" : r === "90d") ? 86400 : 3600;
  let i = (e.history ?? []).map((f) => parseWindow(f, o));
  let a = i[0]?.startAt ?? n - RANGE_SECONDS[r];
  let l = i.at(-1)?.endAt ?? n;
  let service = parseServiceItem(e.service ?? {});
  let incidents = (e.incidents ?? []).map((f) => parseIncident(f, n, service));
  let m = [];
  let c = [];
  let d = new Map(i.map((f) => [f.startAt, f]));
  for (let f = a; f < l; f += o) {
    m.push(f * 1000);
    c.push(d.get(f)?.latencyMs ?? null);
  }
  return {
    service,
    range: r,
    startAt: a,
    endAt: l,
    summary: {
      availabilityPct: toPercent(e.summary?.availability),
      coveragePct: toPercent(e.summary?.coverage),
      latencyMs: toNumber(e.summary?.avg_latency_ms),
      representative: isHot(e.summary?.coverage),
      incidentCount: countNotableIncidents(e, r, n),
    },
    history: i,
    latencySeries: {
      t: m,
      step: o,
      startAt: a,
      endAt: l,
      latencyMs: c,
    },
    incidents,
    notableIncidents: incidents.filter((f) => !f.brief),
    briefIncidentCount: incidents.filter((f) => f.brief).length,
    generatedAt: n,
  };
}
const loadingResource = (availability = "ok") => ({
  data: null,
  phase: availability === "ok" ? "loading" : "ready",
  freshness: "stale",
  availability: availability,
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
function featureAvailability(code) {
  if (code === "FEATURE_LOCKED" || code === "UNSUPPORTED") {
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
  let o;
  let i;
  let a = 0;
  let l = null;
  let u = () => e.gate?.get() ?? "ok";
  let s = createStore(e.initial ?? loadingResource(u()), {
    start() {
      n = true;
      document.addEventListener("visibilitychange", c);
      let f = e.gate?.subscribe(c);
      c();
      return () => {
        n = false;
        f?.();
        if (!a) {
          document.removeEventListener("visibilitychange", c);
          cancel();
        }
      };
    },
  });
  function cancel() {
    clearTimeout(o);
    o = undefined;
    clearTimeout(i);
    i = undefined;
    let f = r;
    r = null;
    t = null;
    f?.abort();
  }
  function c() {
    if (document.hidden || u() !== "ok") {
      cancel();
      if (u() !== "ok") {
        s.set(loadingResource(u()));
      }
      return;
    }
    if (!(n || a)) {
      return;
    }
    let f = s.get().receivedAt === null ? Infinity : Date.now() / 1000 - s.get().receivedAt;
    if (!e.freshFor || f >= e.freshFor) {
      d();
    } else if (n && e.interval && !o && !t) {
      o = setTimeout(
        () => {
          o = undefined;
          d();
        },
        Math.max(0, e.interval - f * 1000),
      );
    }
  }
  function d() {
    if (t) {
      return t;
    }
    if (u() !== "ok" || l) {
      if (u() !== "ok") {
        s.set(loadingResource(u()));
      }
      return Promise.resolve(s.get());
    }
    let abortController = new AbortController();
    r = abortController;
    clearTimeout(o);
    let h = setTimeout(() => abortController.abort(), 15000);
    i = h;
    s.set({
      ...s.get(),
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
            s.set(readyResource(p));
          }
        },
        (p) => {
          if (r !== abortController) {
            return;
          }
          let y = toSdkError(p);
          let w = featureAvailability(y.code);
          if (w !== "ok") {
            l = w;
          }
          s.set(
            w === "ok"
              ? {
                  ...s.get(),
                  phase: "ready",
                  freshness: "stale",
                  error: y,
                }
              : {
                  ...loadingResource(w),
                  error: y,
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
          if (abortController.signal.aborted && s.get().phase === "loading") {
            s.set({
              ...s.get(),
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
          if (n && !document.hidden && e.interval && s.get().availability === "ok") {
            o = setTimeout(() => void d(), e.interval);
          }
        }
      })
      .then(() => s.get());
    return t;
  }
  return {
    get() {
      let f = u();
      if (f !== "ok" && s.get().availability !== f) {
        cancel();
        s.set(loadingResource(f));
      }
      return s.get();
    },
    subscribe: s.subscribe,
    cancel,
    async refresh(f) {
      if (f?.aborted) {
        return s.get();
      }
      a++;
      if (a === 1) {
        document.addEventListener("visibilitychange", c);
      }
      let h;
      let p = new Promise((resolve) => {
        h = resolve;
        f?.addEventListener("abort", h, {
          once: true,
        });
      });
      let y = e.gate?.subscribe(() => {
        if (u() !== "ok") {
          c();
        }
      });
      let w;
      try {
        do {
          if (document.hidden) {
            await Promise.race([
              p,
              new Promise((resolve) => {
                w = () => {
                  if (!document.hidden) {
                    resolve();
                  }
                };
                document.addEventListener("visibilitychange", w);
              }),
            ]);
          }
          if (w) {
            document.removeEventListener("visibilitychange", w);
            w = undefined;
          }
          if (f?.aborted) {
            return s.get();
          }
          await Promise.race([d(), p]);
        } while (document.hidden && !f?.aborted && u() === "ok" && !l);
        return s.get();
      } finally {
        if (w) {
          document.removeEventListener("visibilitychange", w);
        }
        if (h) {
          f?.removeEventListener("abort", h);
        }
        y?.();
        a--;
        if (!n && !a) {
          document.removeEventListener("visibilitychange", c);
          cancel();
        }
      }
    },
  };
}
function derived(e, t) {
  let r;
  let n;
  let o;
  let i = null;
  let a = () => {
    let u = e.get();
    if (u !== r) {
      if (u.data !== o) {
        o = u.data;
        i = o === null ? null : t(o);
      }
      r = u;
      n = {
        ...u,
        data: i,
      };
    }
    return n;
  };
  let l = createStore(a(), {
    start: ({ emit }) => e.subscribe(() => emit(a())),
  });
  return {
    get: a,
    subscribe(u) {
      l.set(a());
      return l.subscribe(u);
    },
    async refresh() {
      await e.refresh();
      l.set(a());
      return a();
    },
  };
}
function select(e, t) {
  let r = e.get();
  let n = t(r);
  let o = () => {
    let a = e.get();
    if (a !== r) {
      r = a;
      let u = t(a);
      if (JSON.stringify(n) !== JSON.stringify(u)) {
        n = u;
      }
    }
    return n;
  };
  let i = createStore(o(), {
    start: ({ emit }) => e.subscribe(() => emit(o())),
  });
  return {
    get: o,
    subscribe(a) {
      i.set(o());
      return i.subscribe(a);
    },
  };
}
function combine(e, t, r) {
  let n = [];
  let o;
  let i = () => {
    let l = e.map((u) => u.get());
    if (!o || l.some((u, s) => u !== n[s])) {
      n = l;
      let u = t();
      if (
        !o ||
        u.data !== o.data ||
        u.phase !== o.phase ||
        u.freshness !== o.freshness ||
        u.availability !== o.availability ||
        u.error !== o.error ||
        u.receivedAt !== o.receivedAt
      ) {
        o = u;
      }
    }
    return o;
  };
  let a = createStore(i(), {
    start: ({ emit }) => {
      let l = e.map((s) => s.subscribe(() => emit(i())));
      return () => l.forEach((s) => s());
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
function gateByAvailability(e, t) {
  let r;
  let n = () => {
    let i = t.get();
    if (i === "ok") {
      return e.get();
    }
    if (!r || r.availability !== i) {
      r = loadingResource(i);
    }
    return r;
  };
  let o = createStore(n(), {
    start({ emit }) {
      let a;
      let l = t.subscribe((u) => {
        if (u !== "ok") {
          a?.();
          a = undefined;
          emit(n());
        } else if (!a) {
          a = e.subscribe(() => emit(n()));
        }
      });
      return () => {
        l();
        a?.();
      };
    },
  });
  return {
    get: n,
    subscribe(i) {
      o.set(n());
      return o.subscribe(i);
    },
    async refresh() {
      if (t.get() === "ok") {
        await e.refresh();
      }
      return n();
    },
  };
}
function createRefCache() {
  let map = new Map();
  let cache = new Map();
  let r = new FinalizationRegistry(({ key, ref }) => {
    if (map.get(key) === ref) {
      map.delete(key);
    }
  });
  return (n, s) => {
    let i = cache.get(n) ?? map.get(n)?.deref();
    if (i) {
      return i;
    }
    let a = s();
    let ref = new WeakRef(a);
    map.set(n, ref);
    r.register(a, {
      key: n,
      ref,
    });
    let l = a;
    if (l.subscribe && l.refresh) {
      let o = 0;
      let m = () => {
        o++;
        cache.set(n, a);
      };
      let c = () => {
        if (--o === 0) {
          cache.delete(n);
        }
      };
      let g = l.subscribe.bind(a);
      let f = l.refresh.bind(a);
      l.subscribe = (h) => {
        m();
        let p = false;
        let d;
        let y = () => {
          if (!p) {
            p = true;
            d?.();
            c();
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
        return f(...h).finally(c);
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
function createServiceStatus(config) {
  let t = select(config.store, (l) => l.pageAccess["service-status"].availability);
  let r = readJsonScript("ds-page-data");
  let n = r?.path.split("?")[0] === "/service-status" && Array.isArray(r.data?.services) ? r.data : null;
  let o = createResource({
    gate: t,
    interval: 60000,
    freshFor: 60,
    initial: n ? readyResource(parseServiceSummary(n)) : undefined,
    load: async (l) => {
      let u = await config.request("/api/service-status", {
        signal: l,
      });
      if (!Array.isArray(u?.services)) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      return parseServiceSummary(u);
    },
  });
  let weakMap = new WeakMap();
  let a = createRefCache();
  return {
    overview: o,
    service: (l) =>
      a(l, () => {
        let u = createRefCache();
        let s = {
          history: (m = "7d") =>
            u(m, () => {
              let c = `/service-status/services/${encodeURIComponent(l)}`;
              let d = r?.path.split("?")[0] === c && r.data?.range === m ? r.data : null;
              let f = createResource({
                gate: t,
                freshFor: 60,
                initial: d ? readyResource(parseServiceHistory(d, m)) : undefined,
                load: async (h) => {
                  let p = await config.request(
                    `/api/service-status/services/${encodeURIComponent(l)}?range=${encodeURIComponent(m)}`,
                    {
                      signal: h,
                    },
                  );
                  if (p?.service?.public_key !== l || p.range !== m || !Array.isArray(p.history)) {
                    throw {
                      code: "INVALID_DATA",
                      message: "",
                    };
                  }
                  return parseServiceHistory(p, m);
                },
              });
              weakMap.set(f, s);
              return f;
            }),
        };
        return s;
      }),
  };
}
const NULL_KEY = "\0null";
const STATS_WS_PATH = /^\/ws\/stats(?:\/([^/?#]+))?\/?(?:\?.*)?$/;
const isPlainObject = (e) => e !== null && typeof e === "object" && !Array.isArray(e);
const isSafeKey = (e) => e !== "__proto__" && e !== "constructor" && e !== "prototype";
function decodeNulls(e) {
  if (e === NULL_KEY) {
    return null;
  }
  if (Array.isArray(e)) {
    return e.map(decodeNulls);
  }
  if (isPlainObject(e)) {
    let n = {};
    for (let s of Object.keys(e)) {
      if (isSafeKey(s)) {
        n[s] = decodeNulls(e[s]);
      }
    }
    return n;
  }
  return e;
}
function mergePatch(e, t) {
  let r = isPlainObject(e)
    ? {
        ...e,
      }
    : {};
  for (let a of Object.keys(t)) {
    if (!isSafeKey(a)) {
      continue;
    }
    let o = t[a];
    if (o === null) {
      delete r[a];
    } else if (isPlainObject(o)) {
      r[a] = mergePatch(r[a], o);
    } else {
      r[a] = decodeNulls(o);
    }
  }
  return r;
}
async function decodeFrame(data) {
  if (typeof data === "string") {
    return JSON.parse(data);
  }
  let t = new Uint8Array(data);
  if (t[0] !== 1) {
    return null;
  }
  let r = new Blob([t.subarray(1)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(r).text());
}
function createStatsSocket(e, t = {}) {
  let r = t.WebSocket ?? WebSocket;
  let n = t.url ?? ((R) => `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${R}`);
  let o = typeof DecompressionStream === "function";
  let set = new Set();
  let a = null;
  let l = -1;
  let u = null;
  let s = true;
  let m = 0;
  let c;
  let d = Promise.resolve();
  let f = 0;
  let seen = new Set();
  class p {
    constructor(T) {
      this.sid = T;
      defineField(this, "readyState", 0);
      defineField(this, "binaryType", "arraybuffer");
      defineField(this, "onframe", null);
      defineField(this, "onclose", null);
      defineField(this, "onerror", null);
      defineField(this, "onmessage", null);
    }
    send() {}
    close() {
      if (this.readyState !== 3) {
        this.readyState = 3;
        set.delete(this);
        if (!set.size) {
          clearTimeout(c);
          if (t.idleCloseMs === 0) {
            w();
          } else {
            c = setTimeout(w, t.idleCloseMs ?? 5000);
          }
        }
        setTimeout(
          () =>
            this.onclose?.({
              code: 1000,
            }),
          0,
        );
      }
    }
    drop(T) {
      if (this.readyState !== 3) {
        this.readyState = 3;
        set.delete(this);
        this.onclose?.({
          code: T,
        });
      }
    }
    emit() {
      if (this.readyState !== 1 || !u) {
        return;
      }
      let T = isPlainObject(u.nodes) ? u.nodes : {};
      let M = {
        type: "stats",
        timestamp: Number(u.timestamp) || Math.floor(Date.now() / 1000),
        pushIntervalMs: Number(u.pushIntervalMs) || undefined,
      };
      if (this.sid) {
        if (!(this.sid in T)) {
          return;
        }
        M.node_id = this.sid;
        M.data = {
          [this.sid]: T[this.sid],
        };
      } else {
        M.data = T;
        M.totalServers = u.totalServers;
      }
      this.onframe?.(M, s);
    }
  }
  function y() {
    if (a || Date.now() < m) {
      return;
    }
    let R = new r(n(e + (o ? "" : "?enc=json")));
    R.binaryType = "arraybuffer";
    a = R;
    R.onmessage = (T) => {
      d = d
        .then(() => decodeFrame(T.data))
        .then((M) => {
          if (a === R && M) {
            P(M);
          }
        })
        .catch(() => {});
    };
    R.onerror = () => R.close();
    R.onclose = (T) => {
      if (a === R) {
        a = null;
        l = -1;
        if (T.code === 4010) {
          m = Date.now() + 60000;
        }
        for (let M of [...set]) {
          M.drop(T.code === 4010 ? 1008 : T.code);
        }
      }
    };
  }
  function w() {
    if (set.size || !a) {
      return;
    }
    let R = a;
    a = null;
    l = -1;
    R.onclose = null;
    R.close();
  }
  function P(R) {
    if (R.type === "status") {
      s = R.online !== false;
      if (Number(R.lastUpdate) > 0) {
        f = Number(R.lastUpdate);
      }
      for (let T of seen) {
        T(s, f);
      }
      if (!s) {
        for (let T of set) {
          T.emit();
        }
      }
      return;
    }
    if (R.type === "snapshot" && isPlainObject(R.data)) {
      u = R.data;
      l = Number(R.seq);
    } else if (R.type === "delta" && isPlainObject(R.patch)) {
      if (!u || R.base !== l) {
        return;
      }
      u = mergePatch(u, R.patch);
      l = Number(R.seq);
    } else {
      return;
    }
    if (Number(R.ts) > 0) {
      f = Number(R.ts);
    }
    for (let T of set) {
      T.emit();
    }
  }
  function k(R) {
    let T = STATS_WS_PATH.exec(R);
    let M = new p(T && T[1] ? decodeURIComponent(T[1]) : null);
    clearTimeout(c);
    if (Date.now() < m) {
      setTimeout(() => M.drop(1008), 0);
      return M;
    }
    set.add(M);
    y();
    setTimeout(() => {
      if (M.readyState === 0) {
        M.readyState = 1;
        M.emit();
      }
    }, 0);
    return M;
  }
  function onStatus(R) {
    seen.add(R);
    return () => seen.delete(R);
  }
  return Object.assign(k, {
    onStatus,
  });
}
const COUNTRY_NAMES = {
  CN: "中国",
  HK: "香港",
  MO: "澳门",
  TW: "台湾",
  JP: "日本",
  KR: "韩国",
  KP: "朝鲜",
  MN: "蒙古",
  SG: "新加坡",
  MY: "马来西亚",
  TH: "泰国",
  VN: "越南",
  ID: "印度尼西亚",
  PH: "菲律宾",
  BN: "文莱",
  KH: "柬埔寨",
  LA: "老挝",
  MM: "缅甸",
  TL: "东帝汶",
  IN: "印度",
  PK: "巴基斯坦",
  BD: "孟加拉国",
  LK: "斯里兰卡",
  NP: "尼泊尔",
  BT: "不丹",
  MV: "马尔代夫",
  AF: "阿富汗",
  KZ: "哈萨克斯坦",
  KG: "吉尔吉斯斯坦",
  TJ: "塔吉克斯坦",
  UZ: "乌兹别克斯坦",
  TM: "土库曼斯坦",
  AE: "阿联酋",
  SA: "沙特阿拉伯",
  QA: "卡塔尔",
  BH: "巴林",
  OM: "阿曼",
  KW: "科威特",
  IR: "伊朗",
  IQ: "伊拉克",
  IL: "以色列",
  JO: "约旦",
  LB: "黎巴嫩",
  YE: "也门",
  SY: "叙利亚",
  PS: "巴勒斯坦",
  GB: "英国",
  UK: "英国",
  IE: "爱尔兰",
  FR: "法国",
  DE: "德国",
  NL: "荷兰",
  BE: "比利时",
  LU: "卢森堡",
  CH: "瑞士",
  AT: "奥地利",
  LI: "列支敦士登",
  DK: "丹麦",
  NO: "挪威",
  SE: "瑞典",
  FI: "芬兰",
  IS: "冰岛",
  EE: "爱沙尼亚",
  LV: "拉脱维亚",
  LT: "立陶宛",
  PL: "波兰",
  CZ: "捷克",
  SK: "斯洛伐克",
  HU: "匈牙利",
  RO: "罗马尼亚",
  BG: "保加利亚",
  HR: "克罗地亚",
  SI: "斯洛文尼亚",
  RS: "塞尔维亚",
  BA: "波黑",
  ME: "黑山",
  MK: "北马其顿",
  XK: "科索沃",
  AL: "阿尔巴尼亚",
  GR: "希腊",
  CY: "塞浦路斯",
  TR: "土耳其",
  IT: "意大利",
  ES: "西班牙",
  PT: "葡萄牙",
  SM: "圣马力诺",
  VA: "梵蒂冈",
  AD: "安道尔",
  MC: "摩纳哥",
  GI: "直布罗陀",
  MT: "马耳他",
  US: "美国",
  CA: "加拿大",
  MX: "墨西哥",
  GL: "格陵兰",
  BM: "百慕大",
  PM: "圣皮埃尔和密克隆",
  BZ: "伯利兹",
  CR: "哥斯达黎加",
  GT: "危地马拉",
  HN: "洪都拉斯",
  NI: "尼加拉瓜",
  PA: "巴拿马",
  SV: "萨尔瓦多",
  PR: "波多黎各",
  VI: "美属维尔京群岛",
  VG: "英属维尔京群岛",
  KY: "开曼群岛",
  BS: "巴哈马",
  BB: "巴巴多斯",
  JM: "牙买加",
  TT: "特立尼达和多巴哥",
  GD: "格林纳达",
  LC: "圣卢西亚",
  VC: "圣文森特",
  DM: "多米尼克",
  AG: "安提瓜",
  KN: "圣基茨",
  HT: "海地",
  DO: "多米尼加",
  CU: "古巴",
  AW: "阿鲁巴",
  AI: "安圭拉",
  GP: "瓜德罗普",
  MQ: "马提尼克",
  BL: "圣巴泰勒米",
  BQ: "荷属加勒比",
  CW: "库拉索",
  MF: "法属圣马丁",
  MS: "蒙特塞拉特",
  SX: "荷属圣马丁",
  TC: "特克斯和凯科斯群岛",
  AR: "阿根廷",
  BR: "巴西",
  CL: "智利",
  BO: "玻利维亚",
  PE: "秘鲁",
  EC: "厄瓜多尔",
  UY: "乌拉圭",
  PY: "巴拉圭",
  CO: "哥伦比亚",
  VE: "委内瑞拉",
  GY: "圭亚那",
  SR: "苏里南",
  GF: "法属圭亚那",
  FK: "福克兰群岛",
  EG: "埃及",
  LY: "利比亚",
  TN: "突尼斯",
  DZ: "阿尔及利亚",
  MA: "摩洛哥",
  EH: "西撒哈拉",
  SD: "苏丹",
  SS: "南苏丹",
  ET: "埃塞俄比亚",
  ER: "厄立特里亚",
  SO: "索马里",
  DJ: "吉布提",
  UG: "乌干达",
  KE: "肯尼亚",
  TZ: "坦桑尼亚",
  RW: "卢旺达",
  BI: "布隆迪",
  CD: "刚果（金）",
  CG: "刚果（布）",
  CM: "喀麦隆",
  CF: "中非",
  TD: "乍得",
  NG: "尼日利亚",
  NE: "尼日尔",
  BJ: "贝宁",
  TG: "多哥",
  GH: "加纳",
  CI: "科特迪瓦",
  BF: "布基纳法索",
  ML: "马里",
  MR: "毛里塔尼亚",
  SN: "塞内加尔",
  GM: "冈比亚",
  GN: "几内亚",
  GW: "几内亚比绍",
  SL: "塞拉利昂",
  LR: "利比里亚",
  CV: "佛得角",
  ZA: "南非",
  NA: "纳米比亚",
  BW: "博茨瓦纳",
  ZW: "津巴布韦",
  ZM: "赞比亚",
  LS: "莱索托",
  SZ: "斯威士兰",
  MW: "马拉维",
  MZ: "莫桑比克",
  AO: "安哥拉",
  GA: "加蓬",
  GQ: "赤道几内亚",
  ST: "圣多美",
  KM: "科摩罗",
  MG: "马达加斯加",
  SC: "塞舌尔",
  MU: "毛里求斯",
  YT: "马约特",
  RE: "留尼汪",
  SH: "圣赫勒拿",
  AU: "澳大利亚",
  NZ: "新西兰",
  PG: "巴布亚新几内亚",
  FJ: "斐济",
  TO: "汤加",
  WS: "萨摩亚",
  TV: "图瓦卢",
  VU: "瓦努阿图",
  SB: "所罗门群岛",
  KI: "基里巴斯",
  NR: "瑙鲁",
  MH: "马绍尔群岛",
  FM: "密克罗尼西亚",
  PW: "帕劳",
  NC: "新喀里多尼亚",
  PF: "法属波利尼西亚",
  WF: "瓦利斯",
  CK: "库克群岛",
  NU: "纽埃",
  TK: "托克劳",
  PN: "皮特凯恩",
  NF: "诺福克岛",
  CC: "科科斯群岛",
  CX: "圣诞岛",
  IM: "马恩岛",
  JE: "泽西岛",
  GG: "根西岛",
  FO: "法罗群岛",
  AX: "奥兰群岛",
  SJ: "斯瓦尔巴",
  BV: "布韦岛",
  HM: "赫德岛",
  TF: "法属南部领地",
  IO: "英属印度洋领地",
  GS: "南乔治亚",
  UM: "美国本土外小岛屿",
  AQ: "南极洲",
  AS: "美属萨摩亚",
  MP: "北马里亚纳群岛",
  GU: "关岛",
  RU: "俄罗斯",
  UA: "乌克兰",
  BY: "白俄罗斯",
  AM: "亚美尼亚",
  AZ: "阿塞拜疆",
  GE: "格鲁吉亚",
  MD: "摩尔多瓦",
  "--": "未知地区",
  UNKNOWN: "未知地区",
  LO: "本地网络",
  OT: "其他地区",
};
const COMMON_REGIONS = ["CN", "HK", "TW", "JP", "SG", "KR", "US", "GB", "DE", "NL", "FR", "CA", "AU", "RU"];
const KNOWN_REGION_CODES = new Set(["--", "UNKNOWN", "UK", "LO", "OT", ...COMMON_REGIONS]);
function normalizeRegionCode(e) {
  let t = String(e ?? "")
    .trim()
    .toUpperCase();
  return COUNTRY_NAMES[t] ?? t;
}
const ISO3_TO_ISO2 = {
  UK: "GB",
  UAE: "AE",
  GBR: "GB",
  ARE: "AE",
  EL: "GR",
  FX: "FR",
  KO: "XK",
  FIN: "FI",
  HKG: "HK",
  TWN: "TW",
  SGP: "SG",
  FRA: "FR",
  CHN: "CN",
  USA: "US",
  DEU: "DE",
  JPN: "JP",
  KOR: "KR",
  IND: "IN",
  AUS: "AU",
  CAN: "CA",
  BRA: "BR",
  RUS: "RU",
  ITA: "IT",
  ESP: "ES",
  NLD: "NL",
  CHE: "CH",
  SWE: "SE",
  NOR: "NO",
  ISL: "IS",
  DNK: "DK",
  POL: "PL",
  BEL: "BE",
  AUT: "AT",
  PRT: "PT",
  GRC: "GR",
  TUR: "TR",
  SAU: "SA",
  ISR: "IL",
  THA: "TH",
  VNM: "VN",
  MYS: "MY",
  IDN: "ID",
  PHL: "PH",
  MEX: "MX",
  ARG: "AR",
  CHL: "CL",
  COL: "CO",
  PER: "PE",
  VEN: "VE",
  ZAF: "ZA",
  EGY: "EG",
  NGA: "NG",
  KEN: "KE",
  MAR: "MA",
  NZL: "NZ",
  IRL: "IE",
  UKR: "UA",
  CZE: "CZ",
  ROU: "RO",
  HRV: "HR",
  SRB: "RS",
  SVK: "SK",
  SVN: "SI",
  BGR: "BG",
  LTU: "LT",
  LVA: "LV",
  EST: "EE",
  HUN: "HU",
  LUX: "LU",
  MLT: "MT",
  CYP: "CY",
  BIH: "BA",
  MNE: "ME",
  MKD: "MK",
  ALB: "AL",
  BLR: "BY",
  MDA: "MD",
  ARM: "AM",
  AZE: "AZ",
  GEO: "GE",
  KAZ: "KZ",
  UZB: "UZ",
  PAK: "PK",
  BGD: "BD",
  MMR: "MM",
  LKA: "LK",
  KHM: "KH",
  LAO: "LA",
  NPL: "NP",
  MNG: "MN",
  QAT: "QA",
  KWT: "KW",
  JOR: "JO",
  IRQ: "IQ",
  IRN: "IR",
  LBN: "LB",
  SYR: "SY",
  AFG: "AF",
  DZA: "DZ",
  TUN: "TN",
  ETH: "ET",
  SDN: "SD",
  SSD: "SS",
  COD: "CD",
  AGO: "AO",
  MOZ: "MZ",
  MDG: "MG",
  ZMB: "ZM",
  ZWE: "ZW",
  BOL: "BO",
  URY: "UY",
  PRY: "PY",
  ECU: "EC",
  DOM: "DO",
  GTM: "GT",
  HND: "HN",
  SLV: "SV",
  CRI: "CR",
  PAN: "PA",
  CUB: "CU",
  JAM: "JM",
  TTO: "TT",
  FJI: "FJ",
  PNG: "PG",
};
function normalizeRegion(e) {
  let t = e == null ? "" : String(e).trim().toUpperCase();
  if (!t || t === "ALL") {
    return "";
  }
  return ISO3_TO_ISO2[t] || t;
}
function regionLabel(e) {
  if (e === "LO") {
    return "本地网络";
  }
  if (e === "OT") {
    return "其他地区";
  }
  let t = normalizeRegionCode(e);
  if (t === e) {
    return `\u672A\u77E5(${e})`;
  }
  return t;
}
const REGION_SHORT_NAMES = {
  LO: "本地",
  OT: "其他",
  MY: "马来",
  ID: "印尼",
  AU: "澳洲",
  SA: "沙特",
  AQ: "南极",
  BD: "孟加拉",
};
function regionShortName(code) {
  let t = String(code ?? "")
    .trim()
    .toUpperCase();
  if (REGION_SHORT_NAMES[t]) {
    return REGION_SHORT_NAMES[t];
  }
  return normalizeRegionCode(t);
}
const sensorModule = asModule(sensorLib());
function nonNegative(e) {
  if (typeof e === "number" && Number.isFinite(e) && e >= 0) {
    return e;
  }
  return null;
}
function nodeStat(e) {
  if (e.stat && typeof e.stat === "object") {
    return e.stat;
  }
  return null;
}
function isOnline(e) {
  let t = nodeStat(e);
  return !!t && t.offline !== true;
}
function cpuPercent(e) {
  let t = nonNegative(e?.cpu?.multi);
  if (t === null) {
    return null;
  }
  return t * 100;
}
function usagePercent(e) {
  if (!e) {
    return null;
  }
  let t = nonNegative(e.used);
  let r = nonNegative(e.total);
  if (r === 0) {
    return null;
  }
  if (t !== null && r !== null) {
    return (t / r) * 100;
  }
  return nonNegative(e.usedPercent);
}
function cpuCores(e) {
  let t = Math.max(0, parseInt(String(e?.cpu?.cores ?? 0), 10) || 0);
  let r = Array.isArray(e?.cpu?.single) ? e.cpu.single.length : 0;
  if (t > 0) {
    return t;
  }
  return r;
}
function diskSummary(e) {
  let t = e?.diskSummary;
  if (t && Number(t.total) > 0) {
    return {
      used: Number(t.used) || 0,
      total: Number(t.total),
      free: t.free,
    };
  }
  return null;
}
function diskPercent(e) {
  return (
    nonNegative(e?.fullestDisk?.percent) ??
    nonNegative(e?.diskSummary?.usedPercent) ??
    usagePercent(e?.diskSummary)
  );
}
const KNOWN_DISTROS = [
  "ubuntu",
  "debian",
  "centos",
  "fedora",
  "redhat",
  "rhel",
  "suse",
  "opensuse",
  "arch",
  "alpine",
  "rocky",
  "alma",
  "mint",
  "windows",
  "darwin",
  "macos",
  "android",
  "docker",
  "freebsd",
  "openbsd",
];
function platformLabel(e) {
  let t = e?.host?.platform ? String(e.host.platform).trim() : "";
  let r = e?.host?.platformVersion ? String(e.host.platformVersion).trim() : "";
  if (r) {
    let a = r.toLowerCase();
    if (KNOWN_DISTROS.some((o) => a.includes(o))) {
      return r;
    }
    if (t && t.toLowerCase() !== "linux") {
      return `${t} ${r}`;
    }
    return r;
  }
  return t;
}
const OS_ICON_RULES = [
  ["ubuntu", ["ubuntu"]],
  ["debian", ["debian"]],
  ["redhat", ["red hat", "redhat", "rhel"]],
  ["centos", ["centos"]],
  ["fedora", ["fedora"]],
  ["opensuse", ["opensuse", "suse"]],
  ["archlinux", ["arch linux", "arch"]],
  ["alpinelinux", ["alpine linux", "alpine"]],
  ["rockylinux", ["rocky linux", "rocky"]],
  ["almalinux", ["alma linux", "alma"]],
  ["linuxmint", ["linux mint", "mint"]],
  ["freebsd", ["freebsd"]],
  ["openbsd", ["openbsd"]],
  ["windows", ["windows server", "windows"]],
  ["apple", ["darwin", "macos", "mac", "osx", "apple"]],
  ["android", ["android"]],
  ["docker", ["docker"]],
  ["linux", ["linux"]],
];
function osIconKey(e) {
  if (!e) {
    return null;
  }
  let t = e.toLowerCase();
  for (let [r, a] of OS_ICON_RULES) {
    if (a.some((o) => t.includes(o))) {
      return r;
    }
  }
  return null;
}
function nodeRegion(e) {
  let t = e.data?.location;
  return (t && (t.code || t.country?.code)) || "UNKNOWN";
}
const primaryTemperatureValue = sensorModule.default.primaryTemperatureValue;
function calendarDaysLeft(e, r) {
  return Math.floor((e + 28800) / 86400) - Math.floor((r + 28800) / 86400);
}
function daysUntilExpiry(e, t, r) {
  if (typeof t === "number") {
    return t;
  }
  if (!e || e <= 0) {
    return 999;
  }
  let n = calendarDaysLeft(e, r);
  if (n < 0) {
    return -1;
  }
  return n;
}
function expiryState(expire_time, days_until_expiry, nowSec) {
  let n = daysUntilExpiry(expire_time, days_until_expiry, nowSec);
  if (expire_time === undefined && days_until_expiry == null) {
    return {
      state: "unset",
      at: null,
      daysLeft: null,
      severity: "unknown",
    };
  }
  if ((!expire_time || expire_time <= 0) && (days_until_expiry == null || days_until_expiry === 999)) {
    return {
      state: "permanent",
      at: null,
      daysLeft: null,
      severity: "ok",
    };
  }
  return {
    state: n < 0 ? "expired" : n === 0 ? "today" : "active",
    at: typeof expire_time === "number" && expire_time > 0 ? expire_time : null,
    daysLeft: n,
    severity: n < 0 ? "critical" : n <= 7 ? "warn" : "ok",
  };
}
function offlineSince(last_online, online, nowSec) {
  if (online || !last_online) {
    return null;
  }
  return Math.max(0, nowSec - last_online);
}
function daysAtLeastOne(e) {
  return Math.max(1, Math.floor(e / 86400));
}
const clampPercent = (e) => Math.min(100, Math.max(0, e ?? 0));
const LOAD_THRESHOLDS = {
  cpuMem: {
    warn: 60,
    danger: 80,
  },
  disk: {
    warn: 80,
    danger: 90,
  },
};
function thresholdLevel(e, t) {
  if (e !== null) {
    if (t === LOAD_THRESHOLDS.disk) {
      if (e >= t.danger) {
        return "danger";
      }
      if (e >= t.warn) {
        return "warn";
      }
      return undefined;
    }
    if (e > t.danger) {
      return "danger";
    }
    if (e > t.warn) {
      return "warn";
    }
    return undefined;
  }
}
function nodeNumbers(e, nowSec) {
  let r = nodeStat(e);
  let online = isOnline(e);
  let cpu = cpuPercent(r);
  let i = usagePercent(r?.mem?.virtual);
  let mem = i === null ? null : clampPercent(i);
  let memUsed = nonNegative(r?.mem?.virtual?.used);
  let memTotal = nonNegative(r?.mem?.virtual?.total);
  let swapTotal = nonNegative(r?.mem?.swap?.total);
  let m = diskSummary(r);
  let c = m
    ? {
        used: m.used,
        total: m.total,
        free: typeof m.free === "number" ? m.free : Math.max(0, m.total - m.used),
      }
    : null;
  let d = daysUntilExpiry(e.expire_time, e.days_until_expiry, nowSec);
  return {
    online,
    region: nodeRegion(e),
    groupIds:
      Array.isArray(e.group_ids) && e.group_ids.length
        ? e.group_ids.map(String)
        : e.group_id
          ? [String(e.group_id)]
          : ["default"],
    cpu,
    cores: cpuCores(r),
    mem,
    memUsed,
    memTotal,
    memAvailable:
      typeof r?.mem?.virtual?.available === "number"
        ? r.mem.virtual.available
        : memTotal !== null && memUsed !== null
          ? Math.max(0, memTotal - memUsed)
          : null,
    swapUsed: nonNegative(r?.mem?.swap?.used),
    swapTotal,
    hasSwap: (swapTotal ?? 0) > 0,
    disk: c,
    diskPct: diskPercent(r),
    netIn: nonNegative(r?.net?.delta?.in),
    netOut: nonNegative(r?.net?.delta?.out),
    totalIn: nonNegative(r?.net?.total?.in),
    totalOut: nonNegative(r?.net?.total?.out),
    daysLeft: d,
    expireLevel: d < 0 ? "error" : d <= 7 ? "warning" : null,
  };
}
const READ_STATES = {
  ok: "ok",
  loading: "loading",
  pending: "pending",
  no_data: "no-data",
  "no-data": "no-data",
  error: "error",
  timeout: "error",
  unsupported: "unsupported",
};
const weakCache = new Map();
function readState(e, t = "ok") {
  let r = READ_STATES[String(e)] ?? "no-data";
  let n = `${r}:${t}`;
  let o = weakCache.get(n);
  if (!o) {
    o = Object.freeze({
      readState: r,
      availability: t,
      error:
        r === "error"
          ? Object.freeze({
              code: "READ_FAILED",
              message: "",
            })
          : null,
    });
    weakCache.set(n, o);
  }
  return o;
}
function severityFromQuality(e) {
  switch (e) {
    case "no-data":
      return "unknown";
    case "good":
      return "ok";
    case "warning":
      return "warn";
    default:
      return "critical";
  }
}
function finiteOrNull(e) {
  if (typeof e === "number" && Number.isFinite(e)) {
    return e;
  }
  return null;
}
const trafficBaseModule = asModule(trafficBaseLib());
const ai_default = trafficBaseModule.default;
const trafficNotesModule = asModule(trafficNotesLib());
const mi_default = trafficNotesModule.default;
const {
  PRECISION_FALLBACK_LABELS,
  trafficPrecisionCategory,
  trafficPrimaryMessage,
  trafficPrecisionTone,
  trafficStateShortLabel,
  trafficNote,
  detailTrafficNotes,
} = mi_default;
const CYCLES = {
  monthly: "monthly",
  quarterly: "quarterly",
  semiannual: "semiannual",
  yearly: "yearly",
  two_yearly: "two-yearly",
  three_yearly: "three-yearly",
  custom: "custom",
  one_time: "one-time",
  once: "one-time",
};
function cycleKind(e) {
  return CYCLES[String(e)] ?? "unknown";
}
function trafficPeriod(e) {
  if (!e) {
    return null;
  }
  let t = cycleKind(e.period_type);
  return {
    kind:
      t === "monthly"
        ? "monthly"
        : t === "custom"
          ? "custom"
          : t === "one-time"
            ? "one-time"
            : t !== "unknown" || e.period_type === "billing"
              ? "billing"
              : "unknown",
    billingCycle: t === "unknown" ? null : t,
    days: e.period_days ?? null,
    resetDay: e.reset_day ?? null,
    resetMinute: e.reset_minute ?? null,
    timeZone: e.reset_timezone ?? null,
    startAt: e.period_start && e.period_start > 0 ? e.period_start : null,
    endAt: e.period_end && e.period_end > 0 ? e.period_end : null,
  };
}
function trafficPrecision(e) {
  let t = e?.precision;
  if (!t && !e?.period_fallback) {
    return null;
  }
  let r = ["exact", "pending", "scheduled", "degraded", "legacy"];
  let n =
    t?.state === "ready"
      ? t.boundary_quality === "degraded"
        ? "degraded"
        : t.boundary_quality === "legacy"
          ? "legacy"
          : ["exact", "aligned"].includes(t.boundary_quality ?? "")
            ? "exact"
            : "unknown"
      : (r.find((l) => l === t?.state) ?? "unknown");
  let boundaryQuality =
    t?.boundary_quality === "aligned"
      ? "exact"
      : (["exact", "degraded", "legacy"].find((l) => l === t?.boundary_quality) ?? "unknown");
  let i = trafficPrecisionCategory(e);
  let category =
    i === "offline_no_data"
      ? "offline-no-data"
      : i === "awaiting_report"
        ? "awaiting-report"
        : i === "data_error"
          ? "data-error"
          : i === "time_zone_changed"
            ? "time-zone-changed"
            : null;
  let message = typeof t?.message === "string" && t.message.trim() ? t.message.trim() : null;
  let notices = [];
  switch (category) {
    case "time-zone-changed":
      notices.push("time-zone-changed");
      break;
    case "data-error":
      notices.push("data-unavailable");
      break;
    case "offline-no-data":
      notices.push("offline-no-data");
      break;
    case "awaiting-report":
      notices.push("awaiting-report");
      break;
    default:
      if (boundaryQuality === "degraded" || n === "degraded") {
        notices.push(t?.mode === "carry" ? "history-incomplete" : "boundary-estimated");
      }
  }
  if (e?.period_fallback === "billing_expired") {
    notices.push("billing-expired");
  } else if (e?.period_fallback === "billing_missing") {
    notices.push("billing-missing");
  }
  let effectiveAt =
    t?.effective_at != null && Number.isFinite(Number(t.effective_at)) ? Number(t.effective_at) : null;
  if (
    effectiveAt !== null &&
    (t?.requested_reset_day !== e?.reset_day || (t?.requested_reset_minute ?? 0) !== (e?.reset_minute ?? 0))
  ) {
    notices.push("reset-scheduled");
  }
  return {
    state: n,
    boundaryQuality,
    category,
    message,
    effectiveAt,
    notices,
    countedSince: boundaryQuality === "degraded" && t?.mode !== "carry" ? (t?.captured_at ?? null) : null,
  };
}
function usageLevel(e) {
  if (e >= 90) {
    return "error";
  }
  if (e >= 80) {
    return "warning";
  }
  return "normal";
}
function trafficUsage(e) {
  let t = String(e?.readState || "ok");
  let failed = !!e && (t === "error" || t === "no_data");
  let n = Number(e?.used || e?.monthlyUsed || 0);
  let o = Number(e?.limit || 0);
  let i = !!e && (e.unlimited === true || o === 0 || e.remaining === -1);
  let barPercent = i ? 100 : o > 0 ? Math.min(100, (n / o) * 100) : 0;
  let l = e ? e.today_used != null || e.today?.used != null : false;
  let usedIn = e?.used_in != null && Number.isFinite(Number(e.used_in)) ? Number(e.used_in) : null;
  let usedOut = e?.used_out != null && Number.isFinite(Number(e.used_out)) ? Number(e.used_out) : null;
  return {
    missing: !e,
    readState: t,
    failed,
    used: n,
    limit: o,
    unlimited: i,
    ratio: Math.round(Number(e?.ratio || 0)),
    barPercent,
    level: i ? "unlimited" : usageLevel(barPercent),
    todayUsed: l ? Math.max(0, Number(e.today_used ?? e.today.used) || 0) : null,
    usedIn,
    usedOut,
  };
}
function detailTrafficUsage(e) {
  let t = e.remaining === -1 && e.limit === 0;
  let used = Math.max(0, Number(e.used) || 0);
  let limit = Math.max(0, Number(e.limit) || 0);
  let ratio = t
    ? 0
    : Number(
        (e.limit && e.limit > 0 ? Math.max(0, Math.min(100, (Number(e.used) / e.limit) * 100)) : 0).toFixed(
          0,
        ),
      );
  return {
    unlimited: t,
    used,
    limit,
    ratio: ratio,
  };
}
function trafficReading(e, t = "home", r = "ok") {
  let n = trafficUsage(e);
  let o = t === "detail" && e ? detailTrafficUsage(e) : null;
  let i = !!e && (t === "home" ? !n.failed : !e.readState || e.readState === "ok");
  let a = e ? (t === "home" ? n.unlimited : o.unlimited) : null;
  let l = i ? (t === "home" ? n.used : o.used) : null;
  let u = !e || a ? null : t === "home" ? n.limit : o.limit;
  let usedToLimitRatio = l !== null && u !== null && u > 0 ? l / u : null;
  let m =
    usedToLimitRatio === null
      ? null
      : t === "home"
        ? Math.min(100, usedToLimitRatio * 100)
        : Number.isFinite(o.ratio)
          ? o.ratio
          : null;
  let c = m === null ? null : usageLevel(m);
  return {
    unitBase: ai_default.normalize(e?.unit_base),
    ...readState(e ? e.readState || "ok" : "no_data", r),
    used: l,
    limit: u,
    remaining: l !== null && u !== null ? Math.max(0, u - l) : null,
    usage: m,
    usedToLimitRatio,
    overLimit: usedToLimitRatio === null ? null : usedToLimitRatio > 1,
    unlimited: a,
    inUsed: i ? n.usedIn : null,
    outUsed: i ? n.usedOut : null,
    todayUsed: i ? n.todayUsed : null,
    period: trafficPeriod(e),
    resetAt: e?.next_reset || null,
    resetTimeZone: e?.reset_timezone || null,
    precision: trafficPrecision(e),
    severity: i
      ? a
        ? "ok"
        : c === "error"
          ? "critical"
          : c === "warning"
            ? "warn"
            : c === "normal"
              ? "ok"
              : "unknown"
      : "unknown",
  };
}
function tagIconName(icon) {
  if (typeof icon !== "string") {
    return "tag";
  }
  let t = icon.trim().toLowerCase();
  return (t && t.replace(/^ti\s*-/, "").replace(/_/g, "-")) || "tag";
}
function tagColor(color) {
  let t = typeof color === "string" ? color.trim() : "";
  if (/^#[0-9A-Fa-f]{6}$/.test(t)) {
    return t;
  }
  return "#6b7280";
}
function safeLink(e) {
  if (typeof e !== "string") {
    return null;
  }
  let href = e.trim();
  if (!href) {
    return null;
  }
  if (href.startsWith("/")) {
    if (href.includes("//") || href.includes("\\") || href.includes(":")) {
      return null;
    }
    if (/^\/go\/[^/?#\s]+$/.test(href)) {
      return {
        href,
        external: false,
      };
    }
    return null;
  }
  try {
    let r = new URL(href);
    if ((r.protocol !== "http:" && r.protocol !== "https:") || r.username || r.password) {
      return null;
    }
    return {
      href: r.href,
      external: true,
    };
  } catch {
    return null;
  }
}
function toNamed(e) {
  if (typeof e === "string") {
    return {
      name: e,
    };
  }
  return e;
}
function tagView(e, t) {
  let r = toNamed(e);
  let n = safeLink(r.href);
  return {
    name: r.name != null ? String(r.name) : "",
    color: tagColor(r.color),
    icon: tagIconName(r.icon),
    href: n?.href ?? null,
    newWindow: !!(n && (n.external || n.href.startsWith("/go/"))),
    kind: t !== undefined && r.href === t ? "purchase" : "normal",
  };
}
function tagViews(e, t, r) {
  return (Array.isArray(e) ? e : [])
    .map((n) => tagView(n, `/go/${encodeURIComponent(r)}`))
    .filter((n) => t || n.kind === "purchase");
}
function purchaseInfo(e) {
  let t = e.aff && typeof e.aff === "object" ? e.aff : null;
  let r = safeLink(t?.goPath);
  if (!t || !r || r.external) {
    return null;
  }
  let n = nodeStat(e);
  let o = t.price == null || t.price === "" ? null : Number(t.price);
  let i = nodeSpecs(e, n);
  return {
    href: r.href,
    merchantName: t.merchantName || null,
    price: o !== null && Number.isFinite(o) ? o : null,
    currency: t.currency || null,
    cycle: cycleKind(t.cycle),
    periodDays: t.periodDays ?? null,
    referencePrices: Array.isArray(t.referencePrices) ? t.referencePrices : [],
    specs: {
      cores: i.cores || null,
      memory: nonNegative(i.memory),
      disk: nonNegative(i.disk),
      trafficLimit: nonNegative(i.trafficLimit),
      trafficUnlimited: e.traffic_stats?.unlimited ?? null,
    },
    stableFor: n && n.offline !== true ? nonNegative(n.host?.uptime) : null,
  };
}
function nodeSpecs(e, t) {
  let cores = t?.cpu?.cores_logical || (Array.isArray(t?.cpu?.single) ? t.cpu.single.length : 0);
  let n = t?.host?.uptime || 0;
  return {
    cores,
    memory: t?.mem?.virtual?.total,
    disk: t?.diskSummary?.total,
    trafficLimit: e.traffic_limit,
    days: Math.floor(n / 86400),
    hours: Math.floor(n / 3600),
  };
}
function usageSeverity(e, t) {
  let r = thresholdLevel(e, t);
  if (e === null) {
    return "unknown";
  }
  if (r === "danger") {
    return "critical";
  }
  if (r === "warn") {
    return "warn";
  }
  return "ok";
}
function regionView(e, t) {
  let r = normalizeRegion(e);
  let n =
    r === "LO" ? "local" : r === "OT" ? "other" : !r || r === "UNKNOWN" || r === "--" ? "unknown" : "country";
  return {
    kind: n,
    code: n === "unknown" ? null : r,
    name: n === "unknown" ? null : regionLabel(r),
    flagUrl: n === "country" ? t.flag(r) : null,
    icon: n === "local" ? "home" : n === "other" ? "world" : n === "unknown" ? "help" : null,
  };
}
function health(e, reasons) {
  reasons.forEach(Object.freeze);
  Object.freeze(reasons);
  return Object.freeze({
    level: e,
    reasons,
  });
}
const HEALTH_OK = health("ok", []);
const HEALTH_OFFLINE = health("offline", [
  {
    kind: "offline",
    level: "offline",
    targetId: null,
    value: null,
  },
]);
const HEALTH_UNMEASURED = health("warn", [
  {
    kind: "measurement-unavailable",
    level: "warn",
    targetId: null,
    value: null,
  },
]);
const EMPTY_HARDWARE = Object.freeze({
  readState: readState("no_data"),
  temperature: null,
  fan: null,
});
function nodeHealth(online, t) {
  if (!online) {
    return HEALTH_OFFLINE;
  }
  let r;
  let n;
  let o = false;
  for (let l of t) {
    if (!o) {
      o = l.severity !== "unknown";
    }
    if (l.severity === "critical" || l.severity === "warn") {
      let m = {
        kind: l.kind,
        level: l.severity,
        targetId: null,
        value: l.value,
      };
      if (l.severity === "critical") {
        (r ??= []).push(m);
      } else {
        (n ??= []).push(m);
      }
    }
  }
  if (!r && !n) {
    if (o) {
      return HEALTH_OK;
    }
    return HEALTH_UNMEASURED;
  }
  return {
    level: r ? "critical" : "warn",
    reasons: r && n ? r.concat(n) : (r ?? n),
  };
}
function buildNodeView(e, t, r, n = {}) {
  let o = nodeStat(t);
  let i = n.os ? "" : platformLabel(o);
  let a = osIconKey(i);
  let region = n.region ?? regionView(nodeRegion(t), r.assets);
  let osName = n.os ?? {
    platform: o?.host?.platform ?? null,
    version: o?.host?.platformVersion ?? null,
    iconUrl: a ? r.assets.os(a) : null,
  };
  let s = nodeNumbers(t, r.nowSec);
  let m = usageSeverity(s.cpu, LOAD_THRESHOLDS.cpuMem);
  let c = usageSeverity(s.mem, LOAD_THRESHOLDS.cpuMem);
  let d = usageSeverity(s.diskPct, LOAD_THRESHOLDS.disk);
  let memory =
    n.memory !== undefined
      ? n.memory
      : o?.mem?.virtual && (s.mem !== null || s.memTotal !== null) // 没上报过的节点也带着空的内存数据
        ? {
            used: s.memUsed,
            total: s.memTotal,
            usage: s.mem,
            available: s.memAvailable,
            free: nonNegative(o.mem.virtual.free),
            severity: c,
          }
        : null;
  let swap =
    n.swap !== undefined
      ? n.swap
      : s.hasSwap
        ? {
            used: s.swapUsed,
            total: s.swapTotal,
            usage: usagePercent(o?.mem?.swap),
            available: nonNegative(o?.mem?.swap?.available),
            free: nonNegative(o?.mem?.swap?.free),
            severity: "unknown",
          }
        : null;
  let p =
    n.disk !== undefined
      ? n.disk
      : s.disk
        ? {
            used: s.disk.used,
            total: s.disk.total,
            usage: o?.diskSummary?.usedPercent ?? usagePercent(o?.diskSummary),
            available: s.disk.free,
            free: s.disk.free,
            severity: usageSeverity(
              o?.diskSummary?.usedPercent ?? usagePercent(o?.diskSummary),
              LOAD_THRESHOLDS.disk,
            ),
          }
        : null;
  let y = primaryTemperatureValue(o?.diagnostics?.temperature_sensors);
  let w = o?.diagnostics?.fan_sensors;
  let P = w?.state === "supported" ? w.items?.find((O) => typeof O.rpm === "number" && O.rpm > 0) : null;
  let k = o?.diagnostics?.load_status?.cpu;
  let C =
    k?.state === "supported" && typeof k.detail === "string"
      ? k.detail
          .match(/Load\s*Avg[:\s]*([0-9.,\s]+)/i)?.[1]
          ?.trim()
          .split(/[,\s]+/)
          .map(Number)
      : null;
  let R = o?.load ?? C;
  let T = n.groups ? null : new Map(r.groups.map((O) => [O.id, O]));
  let M = n.groups ?? [
    ...r.groups.filter((O) => s.groupIds.includes(O.id)).map(({ id, name }) => ({ id, name })),
    ...s.groupIds
      .filter((O) => !T.has(O))
      .map((id) => ({
        id: id,
        name: id === "default" ? "默认分组" : (t.group_name ?? ""),
      })),
  ];
  let B = t.group_id ? String(t.group_id) : s.groupIds[0];
  let U = n.groups ?? [...M.filter((O) => O.id === B), ...M.filter((O) => O.id !== B)];
  let r_network = r.network;
  let N = n.healthInputs ?? [];
  let v = 0;
  let S = (O, A, V) => {
    if (r.enabled?.[O] !== false) {
      let _ =
        N[v] ??
        (N[v] = {
          kind: O,
          value: A,
          severity: V,
        });
      _.kind = O;
      _.value = A;
      _.severity = V;
      v++;
    }
  };
  S("cpu", s.cpu, m);
  S("memory", s.mem, c);
  S("disk", s.diskPct, d);
  S("latency", r_network?.latencyMs ?? null, r_network?.latencySeverity ?? "unknown");
  S("loss", r_network?.lossPct ?? null, r_network?.lossSeverity ?? "unknown");
  N.length = v;
  let I = nodeHealth(s.online, N);
  let D = String(t.protocolBadge || "")
    .trim()
    .toLowerCase();
  return {
    sid: e,
    name: String(t.name || ""),
    detailAvailability: r.detailAvailability,
    groups: U,
    region,
    online: s.online,
    lastOnlineAt: nonNegative(t.last_online) || null, // 0 是从没上线过
    offlineFor: offlineSince(t.last_online, s.online, r.nowSec),
    health: I,
    os: osName,
    protocol: D === "ipv4" || D === "ipv6" || D === "dual" ? D : null,
    cpu: {
      usage: s.cpu,
      cores: s.cores || null,
      logicalCores: o?.cpu?.cores_logical || (Array.isArray(o?.cpu?.single) ? o.cpu.single.length : null),
      model: o?.cpu?.model?.trim() || null,
      perCore: Array.isArray(o?.cpu?.single)
        ? o.cpu.single.map((O) => {
            if (nonNegative(O) === null) {
              return null;
            }
            return O * 100;
          })
        : null,
      severity: m,
    },
    memory,
    swap,
    swapState: s.hasSwap ? "available" : s.swapTotal === 0 ? "disabled" : "unknown",
    disk: p,
    fullestDisk: o?.fullestDisk
      ? {
          mount: o.fullestDisk.mount,
          percent: o.fullestDisk.percent,
          used: nonNegative(o.fullestDisk.used),
          total: nonNegative(o.fullestDisk.total),
        }
      : null,
    load: R && R.length >= 3 && R.slice(0, 3).every(Number.isFinite) ? [R[0], R[1], R[2]] : null,
    loadState: readState(R ? "ok" : k?.state === "unsupported" ? "unsupported" : "no_data"),
    diagnostics:
      !y && !P
        ? EMPTY_HARDWARE
        : {
            readState: readState(y || P ? "ok" : "no_data"),
            temperature: y
              ? {
                  valueC: y.t,
                  kind: y.kind === "gpu" ? "other" : "cpu",
                  name: y.name,
                }
              : null,
            fan: P?.rpm
              ? {
                  rpm: P.rpm,
                }
              : null,
          },
    net: n.net ?? {
      inSpeed: s.netIn,
      outSpeed: s.netOut,
      inTotal: s.totalIn,
      outTotal: s.totalOut,
    },
    uptime: nonNegative(o?.host?.uptime),
    traffic: n.traffic ?? trafficReading(t.traffic_stats),
    expiry: expiryState(t.expire_time, t.days_until_expiry, r.nowSec),
    tags: n.tags ?? tagViews(t.data?.tags, r.showRegularTags !== false, e),
    purchase: purchaseInfo(t),
  };
}
function createNodeViewCache() {
  let map = new Map();
  let healthInputs = [];
  let r;
  let n = "";
  let o = 0;
  return {
    project(l, m, d) {
      let f = nodeStat(m);
      if (r !== d.groups) {
        r = d.groups;
        let O = JSON.stringify(r);
        if (O !== n) {
          n = O;
          o++;
        }
      }
      let metadata = JSON.stringify([
        o,
        d.showRegularTags,
        m.group_id,
        m.group_ids,
        m.group_name,
        m.data,
        f?.host?.platform,
        f?.host?.platformVersion,
      ]);
      let traffic = JSON.stringify(m.traffic_stats) ?? "";
      let i = map.get(l);
      let p = {
        healthInputs,
      };
      if (i?.metadata === metadata && i.assets === d.assets) {
        p.groups = i.view.groups;
        p.region = i.view.region;
        p.os = i.view.os;
        p.tags = i.view.tags;
      }
      if (i?.traffic === traffic) {
        p.traffic = i.view.traffic;
      }
      if (i) {
        if (sameUsage(i.memory?.virtual, f?.mem?.virtual) && sameUsage(i.memory?.swap, f?.mem?.swap)) {
          p.memory = i.view.memory;
          p.swap = i.view.swap;
        }
        if (sameUsage(i.disk, f?.diskSummary)) {
          p.disk = i.view.disk;
        }
        if (
          i.net?.delta?.in === f?.net?.delta?.in &&
          i.net?.delta?.out === f?.net?.delta?.out &&
          i.net?.total?.in === f?.net?.total?.in &&
          i.net?.total?.out === f?.net?.total?.out
        ) {
          p.net = i.view.net;
        }
      }
      let view = buildNodeView(l, m, d, p);
      if (i) {
        i.metadata = metadata;
        i.traffic = traffic;
        i.assets = d.assets;
        i.view = view;
        i.memory = f?.mem;
        i.disk = f?.diskSummary;
        i.net = f?.net;
      } else {
        map.set(l, {
          metadata,
          traffic,
          assets: d.assets,
          view: view,
          memory: f?.mem,
          disk: f?.diskSummary,
          net: f?.net,
        });
      }
      return view;
    },
    retain(l) {
      for (let m of map.keys()) {
        if (!l.has(m)) {
          map.delete(m);
        }
      }
    },
  };
}
function sameUsage(e, t) {
  return (
    e?.used === t?.used &&
    e?.total === t?.total &&
    e?.usedPercent === t?.usedPercent &&
    e?.available === t?.available &&
    e?.free === t?.free
  );
}
const nqSeverityModule = asModule(nqSeverityLib());
const ki_default = nqSeverityModule.default;
const NQ_THRESHOLDS = {
  latency: ki_default.THRESHOLDS.latencyMs,
  loss: ki_default.THRESHOLDS.packetLossPct,
};
const { normalizeMeasurement, classifyLatency, classifyPacketLoss, latencyTier, packetLossTier } = ki_default;
const { getWorstLevel, SPIKE_RULE } = ki_default;
const ispModule = asModule(ispLib());
const Severity = {
  THRESHOLDS: {
    latencyMs: NQ_THRESHOLDS.latency,
    packetLossPct: NQ_THRESHOLDS.loss,
  },
  latencyTier,
  packetLossTier,
};
const Ai_default = ispModule.default;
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
  let t = String(e.readStatus?.current || "ok");
  if (t === "loading") {
    return "loading";
  }
  let r = String(e.freshness?.state || "no_data");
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
    let u = emptyNetworkView();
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
  let r = JSON.parse(JSON.stringify(e.payload));
  let n = Math.floor((receivedAtMs - e.receivedAtMs) / 1000);
  let o = (r.freshness = {
    ...(r.freshness || {}),
  });
  let i = typeof o.staleAfterSec === "number" ? Math.max(0, o.staleAfterSec) : 180;
  let a = freshnessOf(o.state, o.ageSec, n, i);
  o.ageSec = a.ageSec;
  o.refreshFailed = true;
  o.usingLastSuccess = true;
  r.readStatus = {
    ...(r.readStatus || {}),
    current: "error",
  };
  r.targetStatuses = (r.targetStatuses || []).map((l) => {
    let u = typeof l.ageSec === "number" ? l.ageSec : null;
    let s = u === null ? null : u + n;
    let m = n >= 0 && u !== null && u >= 0 && s !== null && s <= i;
    let c = typeof l.statusAgeSec === "number" ? l.statusAgeSec : u;
    let statusAgeSec = c === null ? null : c + n;
    let f = n >= 0 && c !== null && c >= 0 && statusAgeSec !== null && statusAgeSec <= i;
    return {
      ...l,
      latencyMs: m ? l.latencyMs : null,
      packetLossPct: m ? l.packetLossPct : null,
      ageSec: s,
      statusAgeSec,
      state: f ? "refresh_failed" : l.sampledAt == null ? "no_data" : "stale",
    };
  });
  if (a.expired) {
    let u = {
      ...(r.current || {}),
      latencyMs: null,
      packetLossPct: null,
    };
    delete u.unresponsive;
    r.current = u;
    o.state = "stale";
  }
  if (r.isps) {
    r.isps = Object.fromEntries(
      Object.entries(r.isps).map(([l, u]) => {
        let s = freshnessOf(u.state, u.ageSec, n, i);
        if (!s.expired) {
          return [
            l,
            {
              ...u,
              ageSec: s.ageSec,
            },
          ];
        }
        let m = {
          ...u,
          ageSec: s.ageSec,
          latencyMs: null,
          packetLossPct: null,
          state: "stale",
        };
        delete m.unresponsive;
        return [l, m];
      }),
    );
  }
  return r;
}
function freshnessOf(state, ageSec, r, n) {
  let o = typeof ageSec === "number" ? ageSec : null;
  let i = o === null ? null : o + r;
  let expired = state !== "no_data" && (r < 0 || (o !== null && o < 0) || i === null || i < 0 || i > n);
  return {
    ageSec: i,
    expired,
  };
}
function hourTrend(e, t) {
  let r = Math.floor((t * 1000) / 3600000) * 3600;
  let n = (e.trend24h || []).filter((a) => Number(a.bucketAt) > 0);
  let latency = [];
  let i = [];
  for (let a = 0; a < 24; a++) {
    let l = r - (24 - a) * 3600;
    let u = n.find((o) => Math.floor(Number(o.bucketAt) / 3600) * 3600 === l);
    latency.push(u && u.latencyMs != null ? Number(u.latencyMs) : null);
    i.push(u && u.packetLossPct != null ? Number(u.packetLossPct) : null);
  }
  return {
    latency,
    loss: i,
  };
}
function hourWindow(e, t) {
  let n = Math.floor((e * 1000) / 3600000) * 3600 - (24 - t) * 3600;
  return {
    start: n,
    end: n + 3600,
  };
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
  let t =
    e.state && ["fresh", "stale", "observer_failed", "no_data", "refresh_failed"].includes(e.state)
      ? e.state
      : "no_data";
  let r = t === "fresh" || t === "refresh_failed";
  let latencySeverity = r ? classifyLatency(e.latencyMs) : "no-data";
  let packetLossSeverity = r ? classifyPacketLoss(e.packetLossPct) : "no-data";
  let i = getWorstLevel([latencySeverity, packetLossSeverity]);
  let ispCode = e.isp && Ai_default.isCode(e.isp) ? e.isp : null;
  if (t === "observer_failed" || t === "refresh_failed") {
    i = i === "critical" ? "critical" : "warning";
  }
  return {
    value: {
      targetId: e.targetId || `public-name:${encodeURIComponent(String(e.targetName || "监控目标"))}`,
      name: String(e.targetName || "监控目标"),
      isp: ispCode ? Ai_default.label(ispCode) : null,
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
const ISP_ORDER = ["telecom", "unicom", "mobile"];
const HIDDEN_TARGET_RE = /^(?:\*\.\*\.\*\.\*|\*:\*:\*:\*|<REDACTED>|<链接已隐藏>|监控目标|已删除目标)$/i;
function targetLabel(e, t) {
  let r = typeof t?.label === "string" ? t.label.trim() : "";
  if (r) {
    return r;
  }
  if ((t?.source === "override" || t?.source === "global") && Array.isArray(t.targetNames)) {
    let n = t.targetNames.map((s) => String(s || "").trim()).filter((s) => s && !HIDDEN_TARGET_RE.test(s));
    if (n.length === 1) {
      return n[0];
    }
  }
  return Ai_default.label(e);
}
function trendOf(e, t) {
  let r = hourTrend(
    {
      trend24h: e,
    },
    t,
  );
  return r.latency.map((n, s) => {
    let i = r.loss[s] ?? null;
    let a = hourWindow(t, s);
    return {
      startAt: a.start,
      endAt: a.end,
      latencyMs: n,
      lossPct: i,
      state: n !== null ? "measured" : i === 100 ? "unresponsive" : "no-data",
      severity: severityFromQuality(getWorstLevel([classifyLatency(n), classifyPacketLoss(i)])),
    };
  });
}
function ispSummaries(e, t, r) {
  return ISP_ORDER.map((n) => {
    let s = e.isps?.[n];
    let i = normalizeMeasurement(s?.latencyMs);
    let a = normalizeMeasurement(s?.packetLossPct);
    let u = networkReadState({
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
        : t.filter((l) => l.ispCode === n).map((l) => l.targetId),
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
function networkSnapshot(e, t, r = false) {
  let n = networkReadState(e);
  let e_freshness = e.freshness;
  let e_scope = e.scope;
  let a = classifyLatency(e.current?.latencyMs);
  let l = classifyPacketLoss(e.current?.packetLossPct);
  let u = trendOf(e.trend24h, t);
  let map = new Map();
  let m = readState(e.readStatus?.current || "ok");
  let c = (e.targetStatuses ?? []).map((d) => {
    let value = normalizeProbe(d).value;
    if (!d.targetId) {
      let h = value.targetId;
      let p = map.get(h) ?? 0;
      map.set(h, p + 1);
      value.targetId += `:${p}`;
    }
    return value;
  });
  return {
    ...m,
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
    lossSeverity: severityFromQuality(l),
    scope: {
      mode: e_scope?.mode === "preferred" || e_scope?.mode === "target" ? "target" : "aggregate",
      requestedTargetId: e_scope?.requestedTargetId ?? null,
      targetId: e_scope?.targetId ?? null,
      targetName: e_scope?.targetName ?? null,
    },
    freshness: {
      ageSec: finiteOrNull(e_freshness?.ageSec),
      staleAfterSec: finiteOrNull(e_freshness?.staleAfterSec),
      refreshFailed: e_freshness?.refreshFailed === true,
      usingLastSuccess: e_freshness?.usingLastSuccess === true,
      freshTargetCount: e_freshness?.freshTargetCount ?? 0,
      eligibleTargetCount: e_freshness?.eligibleTargetCount ?? 0,
    },
    readStatus: {
      current: m,
      probe: readState(e.readStatus?.probe || "ok"),
      history24h: readState(e.readStatus?.history24h || "ok"),
    },
    targets: c,
    isps: r ? ispSummaries(e, c, t) : [],
    avg24h: e.summary24h
      ? {
          latencyMs: normalizeMeasurement(e.summary24h.avgLatencyMs),
          lossPct: normalizeMeasurement(e.summary24h.avgPacketLossPct),
        }
      : null,
    trend24h: u,
  };
}
function networkReadingFor(e, t, r, n = false) {
  let o = networkSnapshot(emptyNetworkView(), r, n);
  if (e === "ok" && !t) {
    return o;
  }
  let i = {
    ...readState(t ? "error" : "no_data", e),
    error: t,
  };
  return {
    ...o,
    ...i,
    state: "no-data",
    isps: o.isps.map((a) => ({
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
function nodeGroupIds(e) {
  if (Array.isArray(e.group_ids) && e.group_ids.length) {
    return e.group_ids.map((t) => String(t).trim()).filter(Boolean);
  }
  if (e.group_id !== undefined && e.group_id !== null && String(e.group_id).trim()) {
    return [String(e.group_id).trim()];
  }
  return ["default"];
}
function nodeTags(e) {
  return (e.data?.tags || [])
    .map((t) => {
      if (typeof t === "string") {
        return t.trim();
      }
      if (t && t.name) {
        return String(t.name).trim();
      }
      return "";
    })
    .filter(Boolean);
}
function matchesFilters(e, t, r) {
  if (
    (t.groupIds.length && !nodeGroupIds(e).some((n) => t.groupIds.includes(n))) ||
    (t.status !== "ALL" && (isOnline(e) ? "ONLINE" : "OFFLINE") !== t.status)
  ) {
    return false;
  }
  if (t.expiry) {
    let n = daysUntilExpiry(e.expire_time, e.days_until_expiry, r);
    if (t.expiry === "expired" ? !(n < 0) : !(n >= 0 && n <= Number(t.expiry))) {
      return false;
    }
  }
  if (t.region && normalizeRegion(nodeRegion(e)) !== t.region) {
    return false;
  }
  if (t.tags.length) {
    let n = nodeTags(e);
    if (!t.tags.some((o) => n.includes(o))) {
      return false;
    }
  }
  return true;
}
function sortValue(e, type, r, n) {
  let o = nodeStat(e);
  switch (type) {
    case "latency":
      if (isOnline(e)) {
        return normalizeMeasurement(r?.current?.latencyMs);
      }
      return null;
    case "packet-loss":
      if (isOnline(e)) {
        return normalizeMeasurement(r?.current?.packetLossPct);
      }
      return null;
    case "remaining-traffic": {
      let i = e.traffic_stats;
      let s = Number(i?.limit) || 0;
      let l = Number(i?.used ?? i?.monthlyUsed);
      if (
        !i ||
        i.unlimited ||
        i.remaining === -1 ||
        !(s > 0) ||
        !Number.isFinite(l) ||
        i.readState === "error" ||
        i.readState === "no_data"
      ) {
        return null;
      }
      return (Math.max(0, s - l) / s) * 100;
    }
    case "today-traffic": {
      let i = e.traffic_stats;
      let s = i?.today_used ?? i?.today?.used;
      if (s == null || !Number.isFinite(Number(s))) {
        return null;
      }
      return Math.max(0, Number(s));
    }
    case "default":
      return Number(e.top || 0);
    case "cpu": {
      let i = cpuPercent(o);
      if (i === null) {
        return 0;
      }
      return Number(i.toFixed(2));
    }
    case "memory": {
      let i = usagePercent(o?.mem?.virtual);
      if (i === null) {
        return 0;
      }
      return Number(Math.max(0, Math.min(100, i)).toFixed(2));
    }
    case "download":
      return Number(o?.net?.delta?.in) || 0;
    case "upload":
      return Number(o?.net?.delta?.out) || 0;
    case "expiration":
      return daysUntilExpiry(e.expire_time, e.days_until_expiry, n);
    case "name":
      return String(e.name || "")
        .trim()
        .toLowerCase();
    case "total-traffic":
      return (Number(o?.net?.total?.in) || 0) + (Number(o?.net?.total?.out) || 0);
    case "disk-usage":
      return diskPercent(o) ?? 0;
    case "uptime":
      return Number(o?.host?.uptime) || 0;
  }
}
function sortNodes(e, t, r, n, o, i) {
  return e.slice().sort((a, l) => {
    let f = t[a];
    let m = t[l];
    if (n) {
      let g = isOnline(f);
      let h = isOnline(m);
      if (g !== h) {
        if (g) {
          return -1;
        }
        return 1;
      }
    }
    let u = sortValue(f, r.type, o[a], i);
    let c = sortValue(m, r.type, o[l], i);
    if (u === c) {
      return Number(m.top || 0) - Number(f.top || 0);
    }
    if (u === null) {
      return 1;
    }
    if (c === null) {
      return -1;
    }
    let d =
      typeof u === "string" || typeof c === "string"
        ? String(u).localeCompare(String(c), undefined, {
            numeric: true,
            sensitivity: "base",
          })
        : u - c;
    if (r.direction === "asc") {
      return d;
    }
    return -d;
  });
}
const SORT_TYPES = {
  default: "default",
  name: "name",
  cpu: "cpu",
  memory: "memory",
  disk: "disk-usage",
  inSpeed: "download",
  outSpeed: "upload",
  traffic: "total-traffic",
  expiry: "expiration",
  uptime: "uptime",
  latency: "latency",
  loss: "packet-loss",
  remainingTraffic: "remaining-traffic",
  todayTraffic: "today-traffic",
};
function sortSpecOf(e) {
  return {
    type: SORT_TYPES[e.by],
    direction: e.dir,
  };
}
const i_1_SORT_OPTIONS = SortOptions.SORT_OPTIONS;
function sortChoices() {
  return i_1_SORT_OPTIONS.map((e) => {
    let t = Object.keys(SORT_TYPES).find((a) => SORT_TYPES[a] === e.type);
    if (!t) {
      throw new Error(`Unmapped official sort: ${e.type}`);
    }
    return {
      key: t,
      defaultDirection: e.direction,
    };
  });
}
function orderGroups(e) {
  let t = Array.isArray(e) ? e : [];
  let r = t.find((o) => o && (o.is_default || o.id === "default")) || {
    id: "default",
    name: "默认分组",
  };
  let n = t
    .filter((o) => o && o.id !== r.id)
    .sort((o, i) => (i.top || 0) - (o.top || 0) || String(o.name || "").localeCompare(String(i.name || "")));
  return [r, ...n];
}
function tagCounts(e, t) {
  let map = new Map();
  for (let n of Object.values(e)) {
    new Set(nodeTags(n)).forEach((r) => map.set(r, (map.get(r) || 0) + 1));
  }
  t.forEach((n) => !map.has(n) && map.set(n, 0));
  return Array.from(map, ([name, count]) => ({
    name,
    count,
  })).sort((n, r) => r.count - n.count || n.name.localeCompare(r.name, "zh-CN"));
}
function matchesSearch(name, t) {
  let r = t.trim().toLowerCase();
  return !r || name.toLowerCase().includes(r);
}
function groupsFromNodes(e) {
  let map = new Map();
  for (let a of Object.values(e)) {
    let n = a.group_ids?.length ? a.group_ids : [a.group_id || "default"];
    for (let id of n) {
      if (!map.has(id)) {
        map.set(id, {
          id: id,
          name: id === "default" ? a.group_name || "默认分组" : a.group_name || "",
        });
      }
    }
  }
  return orderGroups([...map.values()]);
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
    order(n, o, i, a, l, u, s, m, c = new Set()) {
      let g = n.slice().sort().join("|");
      let f =
        (i.type === "latency" || i.type === "packet-loss") &&
        Object.values(s.bySid).some((d) => d.current?.latencyMs != null || d.current?.packetLossPct != null);
      let h = JSON.stringify([i, u, g, l, f, c.size ? n.filter((d) => c.has(d)) : null]);
      let order;
      if ((a && m * 1000 - r >= e) || !t || t.key !== h) {
        order = sortNodes(n, o, i, l, s.bySid, m);
        t = {
          key: h,
          order: order,
        };
        r = m * 1000;
      } else {
        order = t.order.filter((d) => o[d]);
      }
      if (l && !a) {
        let d = order.filter((S) => isOnline(o[S]));
        let y = order.filter((S) => !isOnline(o[S]));
        order = d.concat(y);
      }
      return pinnedFirst(order, c);
    },
  };
}
function expiryBucket(e, nowSec) {
  let r = {
    all: "",
    expired: "expired",
    within3d: "3",
    within7d: "7",
    within30d: "30",
  };
  let n = {
    all: "ALL",
    online: "ONLINE",
    offline: "OFFLINE",
  };
  let o = {
    groupIds: e.groups ?? [],
    status: n[e.status ?? "all"],
    expiry: r[e.expiry ?? "all"],
    region: "",
    tags: e.tags ?? [],
  };
  let i = e.regions?.map(normalizeRegion) ?? [];
  let a = e.search?.trim().toLowerCase();
  return (l, u) =>
    matchesFilters(l, o, nowSec) &&
    (!e.health?.length || (u !== undefined && e.health.includes(u))) &&
    (!i.length || i.includes(normalizeRegion(nodeRegion(l)))) &&
    (!a ||
      String(l.name || "")
        .toLowerCase()
        .includes(a));
}
function filterNodes(e, t, r, n) {
  let o = Object.entries(e);
  let map = new Map();
  let a = (v, A, B) => {
    let U = map.get(A);
    if (!U) {
      U = expiryBucket(A, n.nowSec);
      map.set(A, U);
    }
    return U(v, t[B].health.level);
  };
  let l = o.filter(([v, A]) => a(A, r, v)).map(([v]) => v);
  let u = sortNodeList(l, e, r, n);
  let s = (v, A) => o.filter(([B, U]) => v(U) && a(U, A, B)).length;
  let m = {
    ...r,
    status: "all",
  };
  let c = o.filter(([v, A]) => a(A, m, v));
  let d = {
    ok: 0,
    warn: 0,
    critical: 0,
    offline: 0,
  };
  let f = {
    ...r,
    health: [],
  };
  for (let [v, A] of o) {
    if (a(A, f, v)) {
      d[t[v].health.level]++;
    }
  }
  let h = new Set(n.pinned);
  let length = c.filter(([, v]) => isOnline(v)).length;
  let y = {
    all: 0,
    expired: 0,
    within3d: 0,
    within7d: 0,
    within30d: 0,
  };
  let w = {
    ...r,
    expiry: "all",
  };
  for (let [v, A] of o) {
    if (!a(A, w, v)) {
      continue;
    }
    let B = daysUntilExpiry(A.expire_time, A.days_until_expiry, n.nowSec);
    y.all++;
    if (B < 0) {
      y.expired++;
    } else {
      if (B >= 0) {
        if (B <= 3) {
          y.within3d++;
        }
        if (B <= 7) {
          y.within7d++;
        }
        if (B <= 30) {
          y.within30d++;
        }
      }
    }
  }
  let P = orderGroups(n.groups).map((v, order) => ({
    id: v.id,
    name: v.name,
    isDefault: !!v.is_default || v.id === "default",
    order: order,
    catalogCount: s((B) => nodeGroupIds(B).includes(v.id), {}),
    matchedCount: s((B) => nodeGroupIds(B).includes(v.id), {
      ...r,
      groups: [],
    }),
  }));
  let tags = tagCounts(e, r.tags ?? []).map((v) => ({
    id: v.name,
    name: v.name,
    catalogCount: v.count,
    matchedCount: s((A) => nodeTags(A).includes(v.name), {
      ...r,
      tags: [],
    }),
  }));
  let R = [...new Set(o.map(([, v]) => normalizeRegion(nodeRegion(v))).filter((v) => v && v !== "UNKNOWN"))]
    .map((v) => ({
      id: v,
      name: regionLabel(v),
      catalogCount: s((A) => normalizeRegion(nodeRegion(A)) === v, {}),
      matchedCount: s((A) => normalizeRegion(nodeRegion(A)) === v, {
        ...r,
        regions: [],
      }),
    }))
    .sort((v, A) => A.catalogCount - v.catalogCount || v.id.localeCompare(A.id));
  return {
    list: u.map((v) => t[v]).filter((v) => !!v),
    counts: {
      status: {
        all: c.length,
        online: length,
        offline: c.length - length,
      },
      health: d,
      expiry: y,
      pinned: l.filter((v) => h.has(v)).length,
    },
    groups: P,
    regions: R,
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
function sortNodeList(e, t, r, n) {
  let o = sortSpecOf(r.sort ?? n.sort);
  let i = new Set(r.pinnedFirst ? n.pinned : []);
  if (n.sorter) {
    return n.sorter.order(
      e,
      t,
      o,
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
  return pinnedFirst(sortNodes(e, t, o, n.offlineLast, n.network, n.nowSec), i);
}
function createSorter() {
  let e = null;
  let t = null;
  let r = null;
  let n = [];
  let o;
  let map = new Map();
  return (a, l, u, s) => {
    let m = Object.keys(a);
    let c = !e || t !== u || r !== s.groups || o !== s.pinned || map.size !== m.length;
    let g = false;
    for (let f of m) {
      let h = l[f];
      let p = map.get(f);
      let d = u.expiry && u.expiry !== "all" ? h.expiry.daysLeft : null;
      if (
        !p ||
        p.name !== h.name ||
        p.online !== h.online ||
        p.groups !== h.groups ||
        p.tags !== h.tags ||
        p.region !== h.region.code ||
        p.expiry !== d
      ) {
        c = true;
        map.set(f, {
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
        if (u.health?.length) {
          c = true;
        }
      }
    }
    if (c) {
      for (let h of map.keys()) {
        if (!l[h]) {
          map.delete(h);
        }
      }
      t = u;
      r = s.groups;
      o = s.pinned;
      e = filterNodes(a, l, u, s);
      let f = new Set(e.list.map((h) => h.sid));
      n = m.filter((h) => f.has(h));
    } else {
      e = {
        ...e,
        list: sortNodeList(n, a, u, s)
          .map((f) => l[f])
          .filter(Boolean),
      };
      if (g) {
        let f = {
          ok: 0,
          warn: 0,
          critical: 0,
          offline: 0,
        };
        for (let h of n) {
          f[l[h].health.level]++;
        }
        e.counts = {
          ...e.counts,
          health: f,
        };
      }
    }
    return e;
  };
}
function countNodes(e, nowSec) {
  let r = {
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
  for (let n of Object.values(e)) {
    r.nodes++;
    if (isOnline(n)) {
      r.online++;
      let s = nodeStat(n)?.net;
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
      let s = daysUntilExpiry(n.expire_time, n.days_until_expiry, nowSec);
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
  let t = {
    used: 0,
    limit: 0,
    hot: 0,
    count: 0,
  };
  for (let r of Object.values(e)) {
    let n = r?.traffic_stats;
    let s = Number(n?.limit);
    if (!(!n || !(s > 0) || n.unlimited || n.used == null || !Number.isFinite(Number(n.used)))) {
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
  let o = 0;
  let cpuHot = 0;
  let memHot = 0;
  for (let l of Object.values(e)) {
    if (!isOnline(l)) {
      continue;
    }
    let u = nodeStat(l);
    let s = cpuPercent(u);
    let m = usagePercent(u?.mem?.virtual);
    if (s !== null) {
      t += s;
      r++;
      if (s >= 80) {
        cpuHot++;
      }
    }
    if (m !== null) {
      n += m;
      o++;
      if (m >= 80) {
        memHot++;
      }
    }
  }
  return {
    cpu: r ? t / r : null,
    mem: o ? n / o : null,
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
  let map = new Map();
  for (let [r, n] of Object.entries(e)) {
    if (!n || !n.name) {
      continue;
    }
    let s = normalizeRegion(nodeRegion(n));
    if (!s || s === "UNKNOWN") {
      continue;
    }
    let i = map.get(s);
    if (!i) {
      i = {
        code: s,
        name: regionLabel(s),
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
    if (isOnline(n)) {
      i.online++;
      let a = nodeStat(n)?.net?.delta;
      i.down += Math.max(0, Number(a?.in) || 0);
      i.up += Math.max(0, Number(a?.out) || 0);
    }
  }
  return Array.from(map.values()).sort((r, n) => n.total - r.total || r.code.localeCompare(n.code));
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
function regionStats(e, network, code) {
  let n = e.find((u) => u.code === code);
  let o = 0;
  let i = 0;
  let a = 0;
  let l = 0;
  for (let u of n?.sids ?? []) {
    let s = network[u]?.current;
    if (s?.latencyMs != null && Number.isFinite(s.latencyMs)) {
      o += s.latencyMs;
      i++;
    }
    if (s?.packetLossPct != null && Number.isFinite(s.packetLossPct)) {
      a += s.packetLossPct;
      l++;
    }
  }
  return {
    latencyMs: i ? o / i : null,
    lossPct: l ? a / l : null,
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
  let o = 0;
  let i = 0;
  let a = 0;
  for (let [l, u] of r) {
    let s = network[l];
    if (!isOnline(u) || (s?.readStatus?.current && s.readStatus.current !== "ok")) {
      continue;
    }
    let m = normalizeMeasurement(s?.current?.latencyMs);
    let f = normalizeMeasurement(s?.current?.packetLossPct);
    if (m !== null) {
      n += m;
      o++;
    }
    if (f !== null) {
      i += f;
      a++;
    }
  }
  return withSeverity({
    latencyMs: o ? n / o : null,
    lossPct: a ? i / a : null,
  });
}
function networkTotals(e, t, r = Object.entries(e)) {
  let n = 0;
  let o = 0;
  let i = 0;
  let a = 0;
  let l = false;
  let top = null;
  for (let [m, c] of r) {
    let g = t[m];
    let f = g?.traffic;
    if (!f || (l || (l = f.readState === "error"), f.readState !== "ok" || f.availability !== "ok")) {
      continue;
    }
    let h = normalizeMeasurement(c.traffic_stats?.used ?? c.traffic_stats?.monthlyUsed);
    let used = normalizeMeasurement(c.traffic_stats?.today_used ?? c.traffic_stats?.today?.used);
    if (h !== null) {
      i += h;
      a++;
    }
    if (used !== null) {
      n += used;
      o++;
      if (!top || used > top.used) {
        top = {
          sid: m,
          name: g.name,
          used: used,
        };
      }
    }
  }
  let s = (m, nodeCount) => ({
    readState: nodeCount || !r.length ? "ok" : l ? "error" : "no-data",
    used: nodeCount || !r.length ? m : null,
    nodeCount,
  });
  return {
    todayTraffic: {
      ...s(n, o),
      top,
    },
    periodUsedAll: s(i, a),
  };
}
function buildOverview(e, t, r) {
  let n = countNodes(e, r.nowSec);
  let o = trafficTotals(e);
  let i = loadTotals(e);
  let a = hotSummary(i);
  let l = Object.entries(e);
  let healthCounts = {
    ok: 0,
    warn: 0,
    critical: 0,
    offline: 0,
  };
  for (let [d, y] of l) {
    healthCounts[t[d]?.health.level ?? (isOnline(y) ? "warn" : "offline")]++;
  }
  let s = (d, y) => l.some(([, S]) => isOnline(S) && nonNegative(nodeStat(S)?.net?.[d]?.[y]) !== null);
  let m = (d, y, S) => {
    if (l.length === 0 || s(y, S)) {
      return d;
    }
    return null;
  };
  let c = groupIndex(e).map((d) => ({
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
  let length = l.filter(
    ([, d]) => d.traffic_stats && ["error", "no_data"].includes(d.traffic_stats.readState ?? ""),
  ).length;
  let f = l.length === 0 || o.count > 0 || length === 0;
  let expiringSoon = l
    .filter(([, d]) => !!d.name && !!d.expire_time)
    .map(([sid, y]) => ({
      sid: sid,
      name: y.name,
      daysLeft: daysUntilExpiry(y.expire_time, y.days_until_expiry, r.nowSec),
    }))
    .filter((d) => d.daysLeft >= 0 && d.daysLeft <= 7)
    .sort((d, y) => d.daysLeft - y.daysLeft);
  let baselineBytesPerSecond = r.baselineBps === null ? null : r.baselineBps / 8;
  return {
    total: n.nodes,
    online: n.online,
    offline: n.offline,
    healthCounts,
    network: regionNetwork(e, r.network, l),
    ...networkTotals(e, t, l),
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
      readState: f ? "ok" : l.some(([, d]) => d.traffic_stats?.readState === "error") ? "error" : "no-data",
      used: f ? o.used : null,
      limit: f ? o.limit : null,
      nodeCount: o.count,
      unreadableCount: length,
      highUsageCount: o.hot,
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
    regions: c,
    groups: r.groups.map((d) => {
      let y = l.filter(([S]) => t[S]?.groups.some((P) => P.id === d.id));
      return {
        id: d.id,
        name: d.name,
        total: y.length,
        online: y.filter(([, S]) => isOnline(S)).length,
      };
    }),
  };
}
function summarizeFor(e, bySid, r, n, o) {
  let i = buildOverview(e, bySid, {
    ...r,
    baselineBps: null,
  });
  let a = n.update((i.speed.in ?? 0) * 8, (i.speed.out ?? 0) * 8, o);
  i.speedScale = {
    baselineBytesPerSecond: a / 8,
    ratio: Math.min(1, (Math.max(i.speed.in ?? 0, i.speed.out ?? 0) * 8) / a),
  };
  return i;
}
const LINK_SPEEDS = [1000000000, 2500000000, 10000000000, 25000000000, 40000000000, 100000000000];
const LINK_SPEED_LABELS = [
  [100 * 1000000000, "100G"],
  [40 * 1000000000, "40G"],
  [25 * 1000000000, "25G"],
  [10 * 1000000000, "10G"],
  [2.5 * 1000000000, "2.5G"],
  [1 * 1000000000, "1G"],
];
const SPEED_SAMPLE_MS = 2000;
const SPEED_WINDOW_MS = 60000;
const SPEED_DECAY = 0.3;
function linkSpeedFor(e) {
  return LINK_SPEEDS.find((t) => e <= t) ?? LINK_SPEEDS[LINK_SPEEDS.length - 1];
}
function baselineSpeed(e) {
  if (typeof e === "number" && Number.isFinite(e)) {
    return Math.max(e, 1000000000);
  }
  return 1000000000;
}
function createSpeedTracker(e) {
  let t = {
    baseline: baselineSpeed(e),
    upSince: 0,
    downSince: 0,
  };
  return {
    update(r, n, o) {
      let i = Math.max(r, n);
      if (i >= t.baseline) {
        t.downSince = 0;
        if (!t.upSince) {
          t.upSince = o;
        }
        if (o - t.upSince >= SPEED_SAMPLE_MS) {
          let a = linkSpeedFor(i);
          if (a > t.baseline) {
            t.baseline = a;
          }
          t.upSince = 0;
        }
      } else {
        if (i <= t.baseline * SPEED_DECAY && t.baseline > 1000000000) {
          t.upSince = 0;
          if (!t.downSince) {
            t.downSince = o;
          }
          if (o - t.downSince >= SPEED_WINDOW_MS) {
            t.baseline = Math.max(1000000000, linkSpeedFor(Math.max(i * 1.5, 1000000000)));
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
const HEALTH_LEVELS = ["ok", "warn", "critical", "offline"];
function normalizeLevels(e) {
  if (Array.isArray(e)) {
    return HEALTH_LEVELS.filter((t) => e.includes(t));
  }
  return [];
}
function normalizeIds(e) {
  if (!Array.isArray(e) || e.some((r) => typeof r !== "string" || !r.trim() || r.length > 256)) {
    return null;
  }
  let t = [...new Set(e)].sort();
  if (t.length <= 1000 && JSON.stringify(t).length <= 65536) {
    return t;
  }
  return null;
}
function toggleId(e, t) {
  if (normalizeIds([t])) {
    return normalizeIds(e.includes(t) ? e.filter((r) => r !== t) : [...e, t]) ?? e;
  }
  return e;
}
function normalizeFilter(e, t, r) {
  let n = (s) => [...new Set(s ?? [])].filter(Boolean).sort();
  return {
    search: e.search?.trim().toLowerCase() ?? "",
    groups: n(e.groups),
    regions: n(e.regions?.map(normalizeRegion)),
    status: e.status ?? "all",
    health: normalizeLevels(e.health),
    pinnedFirst: e.pinnedFirst === true,
    tags: n(e.tags),
    expiry: e.expiry ?? "all",
    sort: e.sort ?? t,
    realtimeSort: e.realtimeSort ?? r,
  };
}
const EXPIRY_FILTERS = {
  "": "all",
  expired: "expired",
  3: "within3d",
  7: "within7d",
  30: "within30d",
};
function createFilterStore(e, t, r, n) {
  let o = e;
  let i = {};
  let a = (u) => {
    switch (u) {
      case "ONLINE":
        return "online";
      case "OFFLINE":
        return "offline";
      default:
        return "all";
    }
  };
  if (o && n - (o.timestamp ?? 0) <= 1800000 && (!o.view || o.view === t)) {
    i = {
      groups: Array.isArray(o.groupIds)
        ? o.groupIds.map(String)
        : o.group && o.group !== "all"
          ? [o.group]
          : [],
      status: a(o.status),
      health: normalizeLevels(o.health),
      pinnedFirst: o.pinnedFirst === true,
      expiry: EXPIRY_FILTERS[o.expiry ?? ""] ?? "all",
      regions: o.region ? [normalizeRegion(o.region)] : [],
      tags: Array.isArray(o.tags) ? o.tags.map(String) : [],
    };
  }
  if (r.has("status")) {
    i.status = a(r.get("status"));
  }
  if (r.has("health")) {
    i.health = normalizeLevels(r.get("health").split(","));
  }
  if (r.has("pinnedFirst")) {
    i.pinnedFirst = r.get("pinnedFirst") === "1";
  }
  if (r.has("expiry")) {
    i.expiry = EXPIRY_FILTERS[r.get("expiry")] ?? "all";
  }
  if (r.has("region")) {
    i.regions = r.get("region") ? [normalizeRegion(r.get("region"))] : [];
  }
  if (r.has("group")) {
    i.groups = r.get("group") === "all" || !r.get("group") ? [] : [r.get("group")];
  }
  return i;
}
function filterSnapshot(e, view, timestamp) {
  let expiry = Object.keys(EXPIRY_FILTERS).find((s) => EXPIRY_FILTERS[s] === e.expiry) ?? "";
  return {
    view,
    group: e.groups?.length === 1 ? e.groups[0] : "all",
    groupIds: e.groups ?? [],
    status: e.status === "online" ? "ONLINE" : e.status === "offline" ? "OFFLINE" : "ALL",
    health: normalizeLevels(e.health),
    pinnedFirst: e.pinnedFirst === true,
    expiry,
    region: e.regions?.[0] ?? "",
    tags: e.tags ?? [],
    timestamp,
  };
}
function filterChanged(e, t) {
  let r = filterSnapshot(e, "card", 0);
  for (let n of ["group", "status", "expiry", "region"]) {
    let s = r[n];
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
const businessTimeModule = asModule(businessTimeLib());
const ta_default = businessTimeModule.default;
const purchasePremiumModule = asModule(purchasePremiumLib());
const parseInput = purchasePremiumModule.default.parseInput;
const summarize = purchasePremiumModule.default.summarize;
const CYCLE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
  two_yearly: 24,
  three_yearly: 36,
};
function cycleMonths(e, t) {
  let r = String(e.cycle || "monthly");
  if (r === "one_time") {
    let s = Number(e.startTime) || 0; // 一次性付款按开始日到到期日算，没填开始日的算不出来
    return s > 0 && t > s ? t - s : 0;
  }
  if (r === "custom") {
    let s = Number(e.periodDays) || 0;
    return Math.max(1, (s > 0 ? s : 30) * 86400);
  }
  let n = CYCLE_MONTHS[r] ?? 0;
  if (n > 0 && t > 0) {
    let s = Math.floor(ta_default.addMonths(t * 1000, -n) / 1000);
    return Math.max(1, t - s);
  }
  return 30 * 86400;
}
// 一个月占一期的几分之几；一次性付款没有月费
function monthShare(e) {
  let r = String(e.cycle || "monthly");
  if (r === "one_time") {
    return 0;
  }
  if (r === "custom") {
    return 30 / (Number(e.periodDays) > 0 ? Number(e.periodDays) : 30);
  }
  return 1 / (CYCLE_MONTHS[r] ?? 1);
}
function currencies(e) {
  let set = new Set();
  for (let r of e) {
    let n = r?.data?.billing;
    let s = n?.purchasePremium?.currency;
    if (s && s !== "CNY") {
      set.add(s);
    }
    if (!n || n.manualRateCNY) {
      continue;
    }
    let i = String(n.currency || "")
      .trim()
      .toUpperCase();
    if (/^[A-Z]{3,5}$/.test(i) && i !== "CNY") {
      set.add(i);
    }
  }
  return [...set];
}
function toCny(e, t) {
  let r = String(e.currency || "CNY")
    .trim()
    .toUpperCase();
  if (r === "CNY") {
    return 1;
  }
  if (e.manualRateCNY && e.manualRateCNY > 0) {
    return Number(e.manualRateCNY);
  }
  let n = Number(t.get(r));
  if (Number.isFinite(n) && n > 0) {
    return n;
  }
  return null;
}
function convertTotals(e, t, r) {
  let convertedNodeCount = 0;
  let missingRateNodeCount = 0;
  let invalidNodeCount = 0;
  let stats = {
    remain: 0,
    created: 0,
    billingNodes: 0,
    monthlyCost: 0,
    expiringSoon: 0,
    expired: 0,
    ratePerSecond: 0,
  };
  for (let m of e) {
    let c = m?.data?.billing;
    let g = Number(m?.expire_time) || 0;
    if (c && c.price && g) {
      stats.billingNodes++;
      let f = toCny(c, t);
      if (f !== null) {
        let h = cycleMonths(c, g);
        let p = Number(c.price) * f;
        if (h > 0 && Number.isFinite(p)) {
          convertedNodeCount++;
          let d = p / h;
          let y = d * Math.max(0, g - r);
          stats.remain += y;
          stats.created += Math.max(0, p - y); // 预付了好几期的，已用掉的最少是 0
          stats.monthlyCost += p * monthShare(c);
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
      let f = calendarDaysLeft(g, r);
      if (f < 0) {
        stats.expired++;
      } else if (f <= 3) {
        stats.expiringSoon++;
      }
    }
  }
  let coverage =
    stats.billingNodes === 0
      ? "empty"
      : convertedNodeCount === 0
        ? "unavailable"
        : convertedNodeCount < stats.billingNodes
          ? "partial"
          : "complete";
  let u = coverage === "empty" || convertedNodeCount > 0;
  let s = (m) => {
    if (u && Number.isFinite(m)) {
      return m;
    }
    return null;
  };
  return {
    stats,
    value: {
      ...readState(u ? "ok" : "no_data"),
      remaining: s(stats.remain),
      created: s(stats.created),
      monthlyCost30d: s(stats.monthlyCost),
      purchasePremium: summarize(e, t),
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
      ratePerSecond: s(stats.ratePerSecond),
      calculatedAt: u ? r : null,
    },
  };
}
function convertedValue(e, t, r) {
  return convertTotals(e, t, r).value;
}
const DEADLINE_MS = 30000;
const MAX_INTERVAL_MS = 30000;
const PING_DELAY_MS = 1200;
const HEARTBEAT_MS = 1000;
const PONG_GRACE_MS = 5000;
const RETRY_LIMIT_MS = 8000;
const FAILS_BEFORE_SLOW = 3;
const SLOW_RETRY_MS = 300000;
const hiddenGraceMs = 30000;
const RETRY_BASE_MS = 30000;
const POLICY_CLOSE_CODE = 1008;
const WS_OPEN = 1;
const appendQuery = (e, t) => e + (e.includes("?") ? "&" : "?") + t;
function inflate(e) {
  let t = new Blob([e]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Response(t).text();
}
function createChannel(e) {
  let t = null;
  let r = 0;
  let n = 0;
  let o = 0;
  let i = false;
  let a = 0;
  let l = 0;
  let u = 5000;
  let s = 0;
  let m = false;
  let c = true;
  let d = null;
  let f;
  let h = 0;
  let p = false;
  let y = false;
  let w;
  let P;
  let k;
  let C;
  let R;
  let T = Promise.resolve();
  let M = 0;
  let B = (g) => {
    if (m !== g) {
      m = g;
      e.onLive?.(g);
    }
  };
  let U = (pushIntervalMs) => {
    let b = Number(pushIntervalMs);
    if (Number.isFinite(b) && b >= 1000 && b <= MAX_INTERVAL_MS) {
      u = b;
    }
  };
  let j = () => !!t && t.readyState === WS_OPEN && n > 0 && Date.now() - n < Math.max(MAX_INTERVAL_MS, u * 3);
  let N = () => o > 0 && Date.now() - o < Math.max(MAX_INTERVAL_MS, u * 3);
  let v = () => {
    clearTimeout(P);
    P = undefined;
  };
  let S = () => {
    if (!(N() || P || c || p)) {
      P = setTimeout(() => {
        P = undefined;
        if (!(c || p || j() || N())) {
          e.onState?.("reconnecting");
        }
      }, RETRY_LIMIT_MS);
    }
  };
  let I = async () => {
    if (d || c) {
      return;
    }
    let abortController = new AbortController();
    d = abortController;
    let b = false;
    let V = setTimeout(() => {
      b = true;
      abortController.abort();
    }, 8000);
    f = V;
    try {
      let K = await (e.fetchJSON ?? runtimeFetch)(e.fallbackUrl, {
        cache: "no-store",
        signal: abortController.signal,
      });
      if (
        !c &&
        !abortController.signal.aborted &&
        d === abortController &&
        K &&
        K.data &&
        typeof K.data === "object"
      ) {
        o = Date.now();
        v();
        U(K.pushIntervalMs);
        e.onFrame(K, "http");
        e.onState?.("fallback-http");
      }
    } catch {
      if (!c && (!abortController.signal.aborted || b)) {
        o = 0;
        v();
        e.onState?.("offline");
      }
    } finally {
      clearTimeout(V);
      if (d === abortController) {
        d = null;
        f = undefined;
      }
    }
  };
  let D = (g) => {
    clearTimeout(w);
    if (c || p) {
      return;
    }
    let b;
    if (!i && a >= FAILS_BEFORE_SLOW && N()) {
      b = SLOW_RETRY_MS;
    } else {
      let V = Math.min(30000, 1000 * 2 ** s++);
      b = g ? RETRY_BASE_MS * (1 + Math.random()) : V / 2 + (Math.random() * V) / 2;
    }
    w = setTimeout(_, b);
  };
  let O = (g, b) => {
    if (t !== g) {
      return;
    }
    let V;
    try {
      V = JSON.parse(b);
    } catch {
      return;
    }
    A(g, V, true);
  };
  let A = (g, b, V) => {
    if (t === g) {
      if (b.type && b.type !== "stats") {
        e.onEvent?.(b);
        return;
      }
      if (!(b.type !== "stats" || !b.data || typeof b.data !== "object" || Array.isArray(b.data))) {
        if (e.cancelFallbackOnStats && d) {
          let K = d;
          d = null;
          clearTimeout(f);
          f = undefined;
          K.abort();
        }
        if (!V) {
          y = true;
          v();
          e.onFrame(b, "ws");
          e.onState?.("offline");
          B(false);
          return;
        }
        y = false;
        i = true;
        a = 0;
        n = Date.now();
        s = 0;
        v();
        U(b.pushIntervalMs);
        e.onFrame(b, "ws");
        e.onState?.("live");
        B(true);
      }
    }
  };
  let L = 0;
  function _() {
    if (c || p) {
      return;
    }
    let g = typeof DecompressionStream === "function" ? appendQuery(e.wsPath, "enc=deflate") : e.wsPath;
    let b = e.guest ? null : wsTicketProvider;
    if (!b) {
      return E(g);
    }
    let V = ++L;
    b()
      .catch(() => "")
      .then((K) => {
        if (!(V !== L || c || p || t)) {
          E(K ? appendQuery(g, `ds_ws_ticket=${encodeURIComponent(K)}`) : g);
        }
      });
  }
  function E(g) {
    let b = e.channel ?? statsChannelProvider;
    if (b) {
      return G(b(g));
    }
    let V = new WebSocket((e.wsUrl ?? runtimeWsUrl)(g));
    V.binaryType = "arraybuffer";
    t = V;
    r = Date.now();
    n = 0;
    l = r + DEADLINE_MS;
    V.onmessage = (K) => {
      if (t !== V) {
        return;
      }
      let K_data = K.data;
      if (typeof K_data === "string" && M === 0) {
        return O(V, K_data);
      }
      M++;
      T = T.then(async () => {
        try {
          O(V, typeof K_data === "string" ? K_data : await inflate(K_data));
        } catch {
        } finally {
          M--;
        }
      });
    };
    V.onerror = () => V.close();
    V.onclose = (K) => {
      if (t === V) {
        if (!i) {
          a++;
        }
        t = null;
        B(false);
        e.onClose?.(K?.code);
        S();
        D(K?.code === POLICY_CLOSE_CODE);
      }
    };
  }
  function G(g) {
    t = g;
    y = false;
    r = Date.now();
    n = 0;
    l = r + DEADLINE_MS;
    g.onframe = (b, V) => A(g, b, V);
    g.onerror = () => g.close();
    g.onclose = (b) => {
      if (t === g) {
        if (!i) {
          a++;
        }
        t = null;
        B(false);
        e.onClose?.(b?.code);
        S();
        D(b?.code === POLICY_CLOSE_CODE);
      }
    };
  }
  function Q() {
    if (c || (y && t)) {
      return;
    }
    let g = t;
    if (g) {
      let timestamp = Date.now();
      if (n ? timestamp - n >= Math.max(MAX_INTERVAL_MS, u * 3) : timestamp - r >= MAX_INTERVAL_MS) {
        g.close();
      } else if (g.readyState === WS_OPEN && timestamp >= l) {
        l = timestamp + DEADLINE_MS;
        try {
          g.send(
            JSON.stringify({
              type: "heartbeat",
              timestamp,
            }),
          );
        } catch {
          g.close();
        }
      }
    }
    if (!j() && Date.now() >= h && !document.hidden) {
      h = Date.now() + Math.max(PONG_GRACE_MS, u);
      I();
    }
  }
  function Y() {
    s = 0;
    v();
    e.onState?.("connecting");
    _();
    k = setTimeout(() => {
      if (!n) {
        I();
      }
    }, PING_DELAY_MS);
    h = Date.now() + PING_DELAY_MS + PONG_GRACE_MS;
    R = setInterval(Q, HEARTBEAT_MS);
  }
  function Se() {
    L++;
    o = 0;
    v();
    clearTimeout(w);
    clearTimeout(k);
    clearInterval(R);
    clearTimeout(f);
    f = undefined;
    let g = d;
    d = null;
    g?.abort();
    let b = t;
    t = null;
    if (b) {
      b.onmessage = null;
      b.onclose = null;
      b.onerror = null;
      if ("onframe" in b) {
        b.onframe = null;
      }
      b.close();
    }
    B(false);
  }
  let Re = () => {
    if (!(c || p)) {
      p = true;
      Se();
    }
  };
  let Be = () => {
    clearTimeout(C);
    if (!(c || !p)) {
      p = false;
      Y();
    }
  };
  let $e = () => {
    clearTimeout(C);
    if (document.hidden) {
      if (e.hiddenPauseMs === 0) {
        Re();
      } else {
        C = setTimeout(Re, e.hiddenPauseMs ?? hiddenGraceMs);
      }
    } else {
      Be();
    }
  };
  let ye = (g) => {
    if (g.persisted) {
      Re();
    }
  };
  let x = (g) => {
    if (g.persisted && !document.hidden) {
      Be();
    }
  };
  return {
    start() {
      if (c) {
        c = false;
        p = false;
        Y();
        document.addEventListener("visibilitychange", $e);
        window.addEventListener("pagehide", ye);
        window.addEventListener("pageshow", x);
        if (document.hidden) {
          $e();
        }
      }
    },
    stop() {
      c = true;
      p = false;
      clearTimeout(C);
      document.removeEventListener("visibilitychange", $e);
      window.removeEventListener("pagehide", ye);
      window.removeEventListener("pageshow", x);
      Se();
    },
  };
}
function createStream(e) {
  let t = 0;
  let r = "connecting";
  let n;
  let o = () => {
    n?.stop();
    n = undefined;
    e.onActive?.(false);
  };
  let i = (f) =>
    !!f?.data &&
    typeof f.data === "object" &&
    !Array.isArray(f.data) &&
    Object.values(f.data).every((g) => g !== null && typeof g === "object" && !Array.isArray(g));
  let initial =
    e.gate.get() === "ok"
      ? i(e.initial)
        ? readyResource(e.initial)
        : loadingResource()
      : loadingResource(e.gate.get());
  let l = (c, g = true) => {
    if (!i(c)) {
      s.set({
        ...s.get(),
        phase: "ready",
        freshness: "stale",
        error: {
          code: "INVALID_DATA",
          message: "",
        },
      });
      return;
    }
    if (e.requiredSid && !c.data?.[e.requiredSid]) {
      s.set({
        ...loadingResource("denied"),
        error: {
          code: "NOT_FOUND",
          message: "",
        },
      });
      o();
      return;
    }
    let f = s.get();
    if (!(c.timestamp && f.data?.timestamp && c.timestamp < f.data.timestamp)) {
      s.set({
        ...readyResource(c),
        freshness: g ? "live" : "stale",
      });
    }
  };
  let u = createResource({
    initial,
    gate: e.gate,
    load: e.load,
  });
  let s = createStore(initial, {
    pauseWhenHidden: true,
    hiddenGraceMs,
    start({ signal }) {
      t++;
      let g = () => {
        if (e.gate.get() !== "ok" || s.get().availability !== "ok") {
          o();
          if (e.gate.get() !== "ok") {
            s.set(loadingResource(e.gate.get()));
          }
          return;
        }
        if (!n) {
          e.onActive?.(true);
          n = createChannel({
            wsPath: e.wsPath,
            fallbackUrl: "",
            cancelFallbackOnStats: true,
            channel: e.channel,
            fetchJSON: async (h, p) => {
              s.set({
                ...s.get(),
                phase: "loading",
                error: null,
              });
              let d = await u.refresh(p.signal ?? undefined);
              if (p.signal?.aborted) {
                throw {
                  code: "ABORTED",
                  message: "",
                };
              }
              if (d.error || d.data === null) {
                s.set(d);
                if (d.availability !== "ok") {
                  o();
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
              l(h);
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
                s.set({
                  ...s.get(),
                  freshness: "stale",
                });
              }
            },
            onEvent: e.onEvent,
          });
          n.start();
        }
      };
      let c = e.gate.subscribe(g);
      g();
      return () => {
        t++;
        c();
        o();
        e.onActive?.(false);
        u.cancel();
        s.set({
          ...s.get(),
          freshness: "stale",
        });
      };
    },
  });
  async function refresh(c) {
    if (s.get().availability !== "ok") {
      return s.get();
    }
    let g = t;
    s.set({
      ...s.get(),
      phase: "loading",
      error: null,
    });
    let f = await u.refresh(c);
    if (g !== t) {
      return s.get();
    }
    if (f.data && !f.error) {
      l(f.data);
      r = n && r === "live" ? "live" : "fallback-http";
      e.onState(r, true);
    } else {
      let h = toSdkError(f.error);
      let p = featureAvailability(h.code);
      s.set(
        p === "ok"
          ? {
              ...s.get(),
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
        o();
      }
      e.onState("offline");
    }
    return s.get();
  }
  return {
    get() {
      let f = e.gate.get();
      if (f !== "ok" && s.get().availability !== f) {
        o();
        s.set(loadingResource(f));
      }
      return s.get();
    },
    subscribe: s.subscribe,
    refresh,
  };
}
const currentHourStart = () => Math.floor(Date.now() / 3600000) * 3600;
const SETTLE_GRACE_SEC = 900;
function createNetworkStore(e, t, { isp = false, probeIsp = false } = {}) {
  let o = isp;
  let ispAvailable = createStore(null);
  let a = false;
  let map = new Map();
  let u = (isps) =>
    Object.entries(isps ?? {})
      .sort(([T], [O]) => T.localeCompare(O))
      .map(([T, O]) => `${T}:${(O?.targetIds ?? []).join(",")}|${(O?.targetNames ?? []).join(",")}`)
      .join(";");
  let s = (S, T) => {
    let O = map.get(S);
    return !O || O.window !== T || (!O.settled && Date.now() / 1000 < T + SETTLE_GRACE_SEC);
  };
  let cache = new Map();
  let inflight = new Map();
  let shut = new Set(); // 面板写明不给看的节点，不再去读
  let d = Object.create(null);
  let f = createStore({});
  let h = createRefCache();
  let p = null;
  let y = null;
  let w;
  let P;
  let k = 0;
  function C() {
    k++;
    let S = p;
    p = null;
    y = null;
    S?.abort();
    clearTimeout(w);
  }
  function R() {
    C();
    if (t.get() !== "ok") {
      for (let S of Object.keys(d)) {
        delete d[S];
      }
      inflight.clear();
      shut.clear();
      f.set(Object.fromEntries([...cache.keys()].map((S) => [S, loadingResource(t.get())])));
    } else {
      if (!document.hidden && cache.size) {
        queueMicrotask(() => {
          if (cache.size && !document.hidden) {
            loadValue();
          }
        });
      }
    }
  }
  function loadValue() {
    if (y) {
      return y;
    }
    if (document.hidden || !cache.size || t.get() !== "ok") {
      return Promise.resolve();
    }
    let abortController = new AbortController();
    p = abortController;
    let T = k;
    let D = [...cache.keys()].filter((O) => !shut.has(O)).sort();
    if (D.length) {
      clearTimeout(w);
      y = (async () => {
        for (let O = 0; O < D.length; O += 100) {
          let serverIds = D.slice(O, O + 100).filter((I) => cache.has(I));
          if (!serverIds.length || abortController.signal.aborted) {
            break;
          }
          let B = new AbortController();
          let Q;
          let ae = () => {
            clearTimeout(Q);
            B.abort();
          };
          abortController.signal.addEventListener("abort", ae, {
            once: true,
          });
          Q = setTimeout(() => B.abort(), 15000);
          let X = null;
          let q = "ok";
          let Y = currentHourStart();
          let ue = o;
          let _e = ue && serverIds.some((I) => s(I, Y));
          let ye = !ue && probeIsp && !a;
          let We = ue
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
            q = featureAvailability(toSdkError(error).code);
          } finally {
            clearTimeout(Q);
            abortController.signal.removeEventListener("abort", ae);
          }
          if (T !== k) {
            return;
          }
          // 一台都没回来是这次没读到，看不出有没有三网数据
          if (X && (ue || ye) && serverIds.some((I) => X[I])) {
            let I = Object.values(X).some((te) => Object.keys(te?.isps ?? {}).length > 0);
            if (I || ispAvailable.get() === null) {
              ispAvailable.set(I || ispAvailable.get() === true);
            }
          }
          let receivedAtMs = Date.now();
          let be = {
            ...f.get(),
          };
          for (let I of serverIds) {
            if (!cache.has(I)) {
              continue;
            }
            let te = X?.[I];
            if (q !== "ok" || (X && !te)) {
              delete d[I];
              inflight.delete(I);
              be[I] = loadingResource(q !== "ok" ? q : "denied");
              // 只是没带回这一台的，下次照样读：数据库断一下也会这样，读到了就接着显示
              if (q !== "ok") {
                shut.add(I);
              }
              continue;
            }
            let ge = !te || te.readStatus?.current === "error" || te.readStatus?.current === "timeout";
            let payload = ge
              ? parseNetworkView(inflight.get(I) ?? null, receivedAtMs)
              : ue
                ? M(I, te, _e, Y)
                : te;
            d[I] = payload;
            if (!ge) {
              inflight.set(I, {
                payload: payload,
                receivedAtMs,
              });
            }
            be[I] = {
              ...readyResource(networkSnapshot(payload, receivedAtMs / 1000, ue), receivedAtMs / 1000),
              receivedAt: ge ? (inflight.get(I)?.receivedAtMs ?? 0) / 1000 || null : receivedAtMs / 1000,
              freshness: ge ? "stale" : "live",
              error: ge
                ? {
                    code: "NETWORK_ERROR",
                    message: "",
                  }
                : null,
            };
          }
          f.set(be);
        }
      })().finally(() => {
        if (!abortController.signal.aborted && ispAvailable.get() !== null) {
          a = true;
        }
        if (
          p === abortController &&
          ((p = null), (y = null), cache.size && !document.hidden && t.get() === "ok")
        ) {
          let O = [...cache.keys()].some((A) => !D.includes(A) && !f.get()[A]);
          w = setTimeout(() => void loadValue(), O ? 0 : 60000);
        }
      });
      return y;
    }
    p = null;
    return Promise.resolve();
  }
  function M(S, T, O, window) {
    let targetSig = u(T.isps);
    if (O) {
      let trends = Object.fromEntries(Object.entries(T.isps ?? {}).map(([X, q]) => [X, q.trend24h ?? []]));
      let settled = Object.entries(T.isps ?? {}).every(
        ([X, q]) =>
          !(q.state === "fresh" || q.state === "partial") ||
          trends[X].some((Y) => Y.bucketAt === window - 3600),
      );
      map.set(S, {
        window,
        trends,
        settled,
        targetSig,
      });
      return T;
    }
    let B = map.get(S);
    if (!B || B.window !== window || !T.isps) {
      return T;
    }
    if (B.targetSig !== targetSig) {
      map.delete(S);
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
  function setIsp(S) {
    if (S !== o) {
      o = S;
      if (!S) {
        map.clear();
      }
      C();
      if (cache.size && !document.hidden && t.get() === "ok") {
        loadValue();
      }
    }
  }
  function retain(S) {
    let T = cache.size === 0;
    cache.set(S, (cache.get(S) ?? 0) + 1);
    if (T) {
      document.addEventListener("visibilitychange", R);
      P = t.subscribe(R);
    }
    if (!y) {
      queueMicrotask(() => {
        if (cache.has(S)) {
          loadValue();
        }
      });
    }
    return () => {
      let O = (cache.get(S) ?? 1) - 1;
      if (O) {
        cache.set(S, O);
      } else {
        cache.delete(S);
        delete d[S];
        inflight.delete(S);
        shut.delete(S);
        map.delete(S);
        let O = {
          ...f.get(),
        };
        delete O[S];
        f.set(O);
      }
      if (!cache.size) {
        C();
        P?.();
        P = undefined;
        document.removeEventListener("visibilitychange", R);
      }
    };
  }
  function node(S) {
    return h(S, () => {
      let T = () => f.get()[S] ?? loadingResource(t.get());
      let D = createStore(T(), {
        start({ emit }) {
          let A = f.subscribe(() => emit(T()));
          let B = retain(S);
          return () => {
            A();
            B();
          };
        },
      });
      return {
        get: () => f.get()[S] ?? D.get(),
        subscribe: D.subscribe,
        async refresh() {
          let O = retain(S);
          try {
            if (document.hidden) {
              await new Promise((resolve) => {
                let Q = () => {
                  if (!document.hidden) {
                    document.removeEventListener("visibilitychange", Q);
                    resolve();
                  }
                };
                document.addEventListener("visibilitychange", Q);
              });
            }
            await loadValue();
            let A = T();
            D.set(A);
            return A;
          } finally {
            O();
          }
        },
      };
    });
  }
  function invalidateIspTrends(S) {
    if (S) {
      map.delete(S);
    } else {
      map.clear();
    }
  }
  async function refresh() {
    if (document.hidden) {
      await new Promise((resolve) => {
        let T = () => {
          if (!document.hidden) {
            document.removeEventListener("visibilitychange", T);
            resolve();
          }
        };
        document.addEventListener("visibilitychange", T);
      });
    }
    await loadValue();
  }
  return {
    node,
    raw: () => d,
    values: f,
    retain,
    load: loadValue,
    refresh,
    setIsp,
    invalidateIspTrends,
    ispAvailable,
    get isp() {
      return o;
    },
  };
}
function persistedValue(e, t, r, n = JSON.stringify, o = false, i) {
  let a = null;
  let l = () => {
    if (e) {
      try {
        let f = localStorage.getItem(e);
        return (f === null ? a : r(o ? f : JSON.parse(f))) ?? t();
      } catch {}
    }
    return a ?? t();
  };
  let u = l();
  let s = () => {
    let f = l();
    if (JSON.stringify(f) !== JSON.stringify(u)) {
      u = f;
    }
    return u;
  };
  let m = createStore(s(), {
    equal: (f, g) => JSON.stringify(f) === JSON.stringify(g),
    start({ emit }) {
      let g = (h) => {
        if (h.key === e || h.key === null) {
          a = null;
          emit(s());
        }
      };
      window.addEventListener("storage", g);
      let c = i?.subscribe(() => emit(s()));
      return () => {
        c?.();
        window.removeEventListener("storage", g);
      };
    },
  });
  return {
    get: s,
    subscribe(f) {
      m.set(s());
      return m.subscribe(f);
    },
    set(f) {
      let g = r(f);
      if (g !== null) {
        a = g;
        if (e) {
          try {
            let c = n(g);
            if (localStorage.getItem(e) !== c) {
              localStorage.setItem(e, c);
            }
          } catch {}
        }
        u = g;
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
      u = t();
      m.set(u);
    },
  };
}
const strongCache = new Map();
function dateFormatter(e, t = "zh-CN") {
  let r = t + JSON.stringify(e);
  let n = strongCache.get(r);
  if (!n) {
    n = new Intl.DateTimeFormat(t, e);
    strongCache.set(r, n);
  }
  return n;
}
function formatDate(e, t) {
  return dateFormatter(t).format(new Date(e * 1000));
}
function scaleUnits(e, t, r) {
  let n = 0;
  while (e >= r && n < t.length - 1) {
    e /= r;
    n++;
  }
  return {
    value: e,
    unit: t[n],
    index: n,
  };
}
function speedUnitSpec(speedUnit) {
  if (speedUnit === "bytes") {
    return {
      factor: 1,
      threshold: 1024,
      units: ["B/s", "KB/s", "MB/s", "GB/s", "TB/s"],
    };
  }
  return {
    factor: 8,
    threshold: 1000,
    units: ["bps", "Kbps", "Mbps", "Gbps", "Tbps"],
  };
}
const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
function formatBytes(e) {
  if (!e || Number.isNaN(e)) {
    return "--";
  }
  return `${daysAtLeastOne(e)}\u5929`;
}
const DEFAULT_ZONE = "Asia/Shanghai";
function lastSeenText(e, t = Date.now()) {
  if (!e) {
    return "离线";
  }
  let r = new Date(e * 1000);
  let n = t - r.getTime();
  let o = Math.floor(n / 60000);
  let i = Math.floor(n / 3600000);
  let a = Math.floor(n / 86400000);
  if (a > 30) {
    return dateFormatter({
      timeZone: DEFAULT_ZONE,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(r);
  }
  if (a > 0) {
    return `${a}\u5929\u524D\u79BB\u7EBF`;
  }
  if (i > 0) {
    return `${i}\u5C0F\u65F6\u524D\u79BB\u7EBF`;
  }
  if (o > 0) {
    return `${o}\u5206\u949F\u524D\u79BB\u7EBF`;
  }
  return "刚刚离线";
}
function cycleLabel(e) {
  switch (String(e || "monthly").trim()) {
    case "monthly":
    case "":
      return "月度";
    case "quarterly":
      return "季度";
    case "semiannual":
      return "半年";
    case "yearly":
      return "年度";
    case "two_yearly":
      return "两年";
    case "three_yearly":
      return "三年";
    case "custom":
      return "自定义";
    case "one_time":
      return "一次性";
    default:
      return "周期";
  }
}
function formatPercent(e) {
  if (e <= 0) {
    return "0";
  }
  if (e >= 100) {
    return "100";
  }
  let t = e.toFixed(1);
  switch (t) {
    case "0.0":
      return "<0.1";
    case "100.0":
      return "99.9";
    default:
      return t;
  }
}
const NQ_RANGES = ["1h", "6h", "24h", "7d", "30d"];
const GRANULARITY_LABELS = {
  default: "默认",
  m: "1分钟",
  "5m": "5分钟",
  h: "小时",
  d: "天",
  month: "月",
};
const NQ_RANGE_SECONDS = {
  "1h": 3600,
  "6h": 21600,
  "24h": 86400,
  "7d": 604800,
  "30d": 2592000,
};
const DEFAULT_GRANULARITY = {
  "1h": "m",
  "6h": "5m",
  "24h": "5m",
  "7d": "h",
  "30d": "h",
};
const GRANULARITY_PREF_KEY = prefKey("nodeNetworkGranularity").key;
const CONNECT_NULLS_PREF_KEY = prefKey("nodeNetworkConnectNulls").key;
const BAND_MODE_PREF_KEY = prefKey("nodeNetworkBandMode").key;
function normalizeGranularity(e) {
  let t = e?.trim().toLowerCase();
  if (t === "minute") {
    return "m";
  }
  if (t && t in GRANULARITY_LABELS) {
    return t;
  }
  return "default";
}
function granularityChoices(e) {
  switch (e) {
    case "7d":
      return ["default", "h"];
    case "30d":
      return ["default", "d"];
    default:
      return ["default", "m", "5m"];
  }
}
function validGranularity(e, t) {
  if (granularityChoices(e).includes(t)) {
    return t;
  }
  return "default";
}
function resolveGranularity(e, t) {
  let r = validGranularity(e, t);
  if (r === "default") {
    return DEFAULT_GRANULARITY[e];
  }
  return r;
}
function flattenTests(e, t) {
  return e.flatMap((r, n) => {
    let o = String(r.test_type || "")
      .trim()
      .toLowerCase();
    if (o === "http") {
      return [];
    }
    return [
      {
        id: String(r.id),
        name: r.name || (t ? r.address : null) || String(r.id),
        testType: o === "ping" ? "ping" : "tcping",
        order: Number.isInteger(r.order) ? r.order : n,
      },
    ];
  });
}
const lossFromSuccess = (success) => {
  if (success === null) {
    return null;
  }
  return Math.max(0, Math.min(100, (1 - success) * 100));
};
const isFailedPoint = (point) =>
  !!point && point.success === 0 && !(typeof point.retrans === "number" && point.retrans > 0);
const mean = (e) => {
  let t = e.filter((n) => n !== null && Number.isFinite(n));
  if (t.length) {
    return t.reduce((acc, item) => acc + item, 0) / t.length;
  }
  return null;
};
function buildArchive(e, t, range, requested, o = {}) {
  let i = o.granularity || resolveGranularity(range, requested);
  let a =
    i === "m" && Number(o.expectedBucketSizeSec) >= 60
      ? Number(o.expectedBucketSizeSec)
      : ({
          m: 60,
          "5m": 300,
          h: 3600,
          d: 86400,
        }[i] ?? 60);
  let map = new Map();
  for (let s of e) {
    if (s.target_id == null || !Number.isFinite(Number(s.created_at))) {
      continue;
    }
    let c = String(s.target_id);
    let f = Number(s.created_at);
    let h = map.get(c) ?? new Map();
    map.set(c, h);
    let m = h.get(f) ?? {
      time: f,
      lat: [],
      min: [],
      max: [],
      success: [],
      retrans: [],
    };
    h.set(f, m);
    let y =
      typeof s.retrans_rate === "number" && Number.isFinite(s.retrans_rate)
        ? Math.max(0, Math.min(1, s.retrans_rate))
        : null;
    let g = s.success_rate === 0 && !(y !== null && y > 0) ? null : normalizeMeasurement(s.avg_time);
    let P = normalizeMeasurement(s.min_time);
    let w = normalizeMeasurement(s.max_time);
    if (g !== null) {
      m.lat.push(g);
    }
    if (g !== null && P !== null) {
      m.min.push(P);
    }
    if (g !== null && w !== null) {
      m.max.push(w);
    }
    if (typeof s.success_rate === "number" && Number.isFinite(s.success_rate)) {
      m.success.push(s.success_rate);
    }
    if (y !== null) {
      m.retrans.push(y);
    }
  }
  let u = (s) => {
    let success = s.success.length ? mean(s.success) : null;
    let f = s.retrans.length ? mean(s.retrans) * 100 : null;
    let h = success === null ? 100 : Math.max(0, (1 - success) * 100);
    let retrans = f === null ? undefined : Math.round(Math.min(h, Math.max(0, f)) * 10) / 10;
    return {
      time: s.time,
      latency: s.lat.length ? Math.round(mean(s.lat)) : null,
      min: s.min.length ? Math.round(Math.min(...s.min)) : null,
      max: s.max.length ? Math.round(Math.max(...s.max)) : null,
      success,
      ...(retrans !== undefined
        ? {
            retrans,
          }
        : {}),
    };
  };
  let set = new Set();
  return {
    lines: t.map((s) => {
      let points = [];
      for (let f of [...(map.get(s.id)?.values() ?? [])].sort((h, m) => h.time - m.time).map(u)) {
        let h = points.at(-1);
        if (h && f.time - h.time > a * 1.5) {
          let m = h.time + a;
          points.push({
            time: m,
            latency: null,
            min: null,
            max: null,
            success: null,
          });
          set.add(m);
        }
        points.push(f);
        set.add(f.time);
      }
      return {
        ...s,
        points: points,
      };
    }),
    timestamps: [...set].sort((s, c) => s - c),
  };
}
function jitterOf(points) {
  let t = [];
  let r = null;
  for (let l of points) {
    if (l.latency === null) {
      r = null;
      continue;
    }
    if (r !== null) {
      t.push(Math.abs(l.latency - r));
    }
    r = l.latency;
  }
  return mean(t);
}
function statsOf({ points }) {
  return {
    latency: mean(points.map((n) => n.latency)),
    jitter: jitterOf(points),
    loss: mean(points.map((n) => lossFromSuccess(n.success))),
    success: mean(
      points.map((n) => {
        if (n.success === null) {
          return null;
        }
        return Math.max(0, Math.min(1, n.success)) * 100;
      }),
    ),
  };
}
function overallStats(e) {
  let t = e.map(statsOf);
  return {
    latency: mean(t.map((n) => n.latency)),
    jitter: mean(t.map((n) => n.jitter)),
    loss: mean(t.map((n) => n.loss)),
    success: mean(t.map((n) => n.success)),
  };
}
function badness(e) {
  let t = e.points.filter((l) => l.success !== null);
  let r = t.length ? t.filter((l) => l.success === 0).length / t.length : 0;
  return (mean(e.points.map((l) => l.latency)) ?? 999) + (statsOf(e).loss ?? 0) * 25 + r * 100 * 15;
}
function worstTen(e) {
  return [...e].sort((t, r) => badness(r) - badness(t)).slice(0, 10);
}
const hasSamples = (e) => e.points.some((t) => t.latency !== null || t.success !== null);
function sampleStep(e, t) {
  let r = e
    .slice(1)
    .map((a, i) => a - e[i])
    .filter((a) => a > 0);
  let n = (e.at(-1) ?? 0) + (r.length ? Math.min(...r) : 0);
  return {
    start: n - NQ_RANGE_SECONDS[t],
    end: n,
    step: NQ_RANGE_SECONDS[t] / 24,
  };
}
function hourBuckets(e, timestamps, range) {
  let n = sampleStep(timestamps, range);
  let o = Array.from(
    {
      length: 24,
    },
    () => [],
  );
  for (let r of e.points) {
    if (!(r.time < n.start || r.time > n.end)) {
      o[Math.min(23, Math.floor((r.time - n.start) / n.step))].push(r);
    }
  }
  return o.map((r, i) => ({
    start: n.start + i * n.step,
    end: n.start + (i + 1) * n.step,
    latency: mean(r.map((l) => l.latency)),
    loss: mean(r.map((l) => lossFromSuccess(l.success))),
  }));
}
function quantile(e, t) {
  if (!e.length) {
    return null;
  }
  let r = (e.length - 1) * t;
  let n = Math.floor(r);
  let o = Math.ceil(r);
  return e[n] * (1 - (r - n)) + e[o] * (r - n);
}
function latencyPercentiles(e, t) {
  let r = e
    .flatMap((o) =>
      o.points.flatMap((d) => {
        if (d.latency !== null) {
          return [d.latency];
        }
        return [];
      }),
    )
    .sort((o, d) => o - d);
  let percentiles = {
    p50: quantile(r, 0.5),
    p95: quantile(r, 0.95),
    p99: quantile(r, 0.99),
    count: r.length,
  };
  let high = null;
  let lossy = null;
  let failure = null;
  for (let line of e) {
    let d = new Map(line.points.map((s) => [s.time, s]));
    let count = 0;
    let start = 0;
    for (let s of t) {
      let point = d.get(s);
      if (point?.latency != null && (!high || point.latency > high.point.latency)) {
        high = {
          line,
          point,
        };
      }
      let loss = point ? lossFromSuccess(point.success) : null;
      if (point && loss !== null && (!lossy || loss > lossy.loss)) {
        lossy = {
          line,
          point,
          loss: loss,
        };
      }
      if (isFailedPoint(point)) {
        if (!count) {
          start = s;
        }
        count++;
        if (!failure || count > failure.count) {
          failure = {
            line,
            start: start,
            end: s,
            count: count,
          };
        }
      } else {
        count = 0;
      }
    }
  }
  return {
    high,
    lossy,
    failure,
    percentiles,
    values: r,
  };
}
function createViewPrefs(e) {
  let t = persistedValue(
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
  let r = persistedValue(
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
  let n = createStore(prefKey("networkSelection").builtin);
  let o = () => ({
    ...n.get(),
    view: t.get(),
    groupBy: r.get() === "line" ? "target" : "isp",
  });
  let i = createStore(o(), {
    equal: (g, f) => JSON.stringify(g) === JSON.stringify(f),
    start({ emit }) {
      let f = () => emit(o());
      let h = [t.subscribe(f), r.subscribe(f), n.subscribe(f)];
      return () => h.forEach((p) => p());
    },
  });
  let networkQuality = {
    get() {
      let g = o();
      i.set(g);
      return i.get();
    },
    subscribe: i.subscribe,
    set(g) {
      if (g) {
        t.set(g.view);
        r.set(g.groupBy === "target" ? "line" : "isp");
        n.set({
          columns: Number.isInteger(g.columns) && g.columns > 0 ? g.columns : null,
          targetIds: Array.isArray(g.targetIds)
            ? [...new Set(g.targetIds.filter((f) => typeof f === "string"))]
            : null,
          soloTargetId: typeof g.soloTargetId === "string" ? g.soloTargetId : null,
        });
        i.set(o());
      }
    },
    reset() {
      t.reset();
      r.reset();
      n.set(prefKey("networkSelection").builtin);
      i.set(o());
    },
  };
  let l = prefKey("nodeNetworkGranularity");
  let nodeNetworkGranularity = persistedValue(
    l.key,
    () => {
      for (let g of l.legacyKeys ?? []) {
        try {
          let f = localStorage.getItem(g);
          if (f) {
            return normalizeGranularity(f);
          }
        } catch {}
      }
      return normalizeGranularity(String(l.builtin));
    },
    (g) => normalizeGranularity(typeof g === "string" ? g : null),
    (g) => g,
    true,
  );
  let s = prefKey("nodeNetworkConnectNulls");
  let nodeNetworkConnectNulls = persistedValue(
    s.key,
    () => s.builtin,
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
  let c = createRefCache();
  return {
    networkQuality,
    nodeNetworkGranularity,
    nodeNetworkConnectNulls,
    nodeTab: (g) =>
      c(g, () => {
        let pathname = `/stats/${encodeURIComponent(g)}`;
        let key = Preferences.deviceDefinition("nodeTab", {
          pathname,
        }).key;
        let p = null;
        let d = () =>
          e.store
            .get()
            .nodePage.tabs.filter((C) => C.availability === "ok")
            .map((C) => C.id);
        let y = (C) => {
          let E = C === "status" ? "overview" : C;
          if (d().includes(E)) {
            return E;
          }
          return null;
        };
        let S = () => {
          if (location.pathname === pathname && location.hash) {
            return y(location.hash.slice(1).split("/")[0]) ?? d()[0] ?? "overview";
          }
          let C = p;
          try {
            C = sessionStorage.getItem(key) ?? p;
          } catch {}
          return y(C) ?? d()[0] ?? "overview";
        };
        let P = createStore(S(), {
          start({ emit }) {
            let E = () => emit(S());
            window.addEventListener("hashchange", E);
            window.addEventListener("popstate", E);
            let v = e.store.subscribe(E);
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
            let E = y(C);
            if (E) {
              p = E === "overview" ? "status" : E;
              try {
                sessionStorage.setItem(key, p);
              } catch {}
              if (location.pathname === pathname) {
                history.replaceState(
                  history.state,
                  "",
                  pathname + location.search + (E === "overview" ? "" : `#${E}`),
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
              history.replaceState(history.state, "", pathname + location.search);
            }
            P.set(S());
          },
        };
      }),
  };
}
const builtin = Preferences.deviceDefinition("homeMemory").builtin;
let memoryPref = {
  primary: builtin.value,
  detail: builtin.detail,
};
const memoryListeners = new Set();
const homeState = {
  get: () => memoryPref,
  set(e) {
    memoryPref = {
      ...memoryPref,
      ...e,
    };
    memoryListeners.forEach((t) => t());
  },
  subscribe(e) {
    memoryListeners.add(e);
    return () => {
      memoryListeners.delete(e);
    };
  },
};
function createPreferences(e) {
  let t = (key, l, u, s = JSON.stringify, m = false) => persistedValue(key, l, u, s, m, e.source);
  let r = (a) => (u) => {
    if (typeof u === "string" && a.includes(u)) {
      return u;
    }
    return null;
  };
  let n = (a) => {
    if (typeof a === "boolean") {
      return a;
    }
    return null;
  };
  let o = (a) => {
    let l = a;
    if (l?.by && l.by in SORT_TYPES && (l.dir === "asc" || l.dir === "desc")) {
      return l;
    }
    let u = Preferences.normalize("home.sort", a);
    let by = Object.keys(SORT_TYPES).find((m) => SORT_TYPES[m] === u?.type);
    if (by && u) {
      return {
        by,
        dir: u.direction,
      };
    }
    return null;
  };
  let homeSort = t(
    prefKey("homeSort").key,
    () => o(e.bootstrap()?.preferences?.site["home.sort"]) ?? o(prefKey("homeSort").builtin),
    o,
    (a) => JSON.stringify(sortSpecOf(a)),
  );
  return {
    ...createViewPrefs(e),
    pinned: (() => {
      let a = t(prefKey("pinned").key, () => [], normalizeIds);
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
        Preferences.normalize("home.network", e.bootstrap()?.preferences?.site["home.network"]) ??
        prefKey("homeNetwork").builtin,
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
    homeRealtimeSort: t(prefKey("homeRealtimeSort").key, () => prefKey("homeRealtimeSort").builtin, n),
    homeMemory: (() => {
      let a = createStore(homeState.get(), {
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
          if (["percent", "used"].includes(l.value) && ["memory", "swap"].includes(l.detail)) {
            homeState.set({
              primary: l.value,
              detail: l.detail,
            });
          }
        },
        reset() {
          let builtin = prefKey("homeMemory").builtin;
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
function migrateLegacyFilter(e, preferences) {
  let r = null;
  try {
    r = JSON.parse(localStorage.getItem("dashboard_filter_state_v2") ?? "null");
  } catch {}
  let n = createStore(
    {
      ...createFilterStore(r, preferences.homeView.get(), new URLSearchParams(location.search), Date.now()),
      sort: preferences.homeSort.get(),
      realtimeSort: preferences.homeRealtimeSort.get(),
    },
    {
      start() {
        let s = preferences.homeSort.subscribe((f) => {
          if (JSON.stringify(f) !== JSON.stringify(n.get().sort)) {
            n.set({
              ...n.get(),
              sort: f,
            });
          }
        });
        let m = preferences.homeRealtimeSort.subscribe((f) => {
          if (f !== n.get().realtimeSort) {
            n.set({
              ...n.get(),
              realtimeSort: f,
            });
          }
        });
        return () => {
          s();
          m();
        };
      },
    },
  );
  let o = () => {
    let s = preferences.homeSort.get();
    let m = preferences.homeRealtimeSort.get();
    if (JSON.stringify(s) !== JSON.stringify(n.get().sort) || m !== n.get().realtimeSort) {
      n.set({
        ...n.get(),
        sort: s,
        realtimeSort: m,
      });
    }
    return n.get();
  };
  let i = e.query(n.get());
  let a = createStore(i.get(), {
    start({ emit }) {
      let m;
      let f = () => {
        let c = e.query(n.get());
        if (c === i && m) {
          return;
        }
        let h = m;
        i = c;
        m = i.subscribe(emit);
        h?.();
      };
      let g = n.subscribe(f);
      return () => {
        g();
        m?.();
      };
    },
  });
  let results = {
    get: () => e.query(o()).get(),
    subscribe(s) {
      a.set(e.query(n.get()).get());
      return a.subscribe(s);
    },
    refresh: () => e.query(o()).refresh(),
  };
  function set(s) {
    let m = {
      ...o(),
      ...s,
    };
    if (s.sort) {
      preferences.homeSort.set(s.sort);
    }
    if (s.realtimeSort !== undefined) {
      preferences.homeRealtimeSort.set(s.realtimeSort);
    }
    n.set(m);
    try {
      localStorage.setItem(
        "dashboard_filter_state_v2",
        JSON.stringify(filterSnapshot(m, preferences.homeView.get(), Date.now())),
      );
    } catch {}
    let f = filterChanged(m, new URL(location.href));
    history.replaceState(history.state, "", f.pathname + f.search + f.hash);
  }
  return {
    get: o,
    subscribe(s) {
      o();
      return n.subscribe(s);
    },
    results,
    set,
    reset() {
      set({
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
const GROUP_LABELS = {
  globe: "全球平台",
  tw: "台湾",
  hk: "香港",
  jp: "日本",
  kr: "韩国",
  na: "北美",
  sa: "南美",
  eu: "欧洲",
  afr: "非洲",
  sea: "东南亚",
  oce: "大洋洲",
  ai: "AI 服务",
};
const POPULAR_SERVICES = [
  ["globe:9", "Netflix", "netflix"],
  ["globe:6", "Disney+", "disney"],
  ["globe:1", "Prime Video", "prime"],
  ["globe:21", "YouTube Premium", "youtube"],
  ["globe:12", "Spotify", "spotify"],
  ["globe:14", "TikTok", "tiktok"],
  ["sea:1", "Max", "max"],
  ["globe:16", "Viu", "viu"],
  ["na:17", "Hulu", "hulu"],
  ["globe:13", "Steam", "steam"],
  ["ai:1", "ChatGPT", "openai"],
  ["ai:2", "Claude", "claude"],
  ["ai:4", "Gemini", "gemini"],
  ["ai:3", "Copilot", "copilot"],
];
const SERVICE_INFO = new Map(
  POPULAR_SERVICES.map(([e, title, brand], popular) => [
    e,
    {
      title,
      brand,
      popular,
    },
  ]),
);
const regionNames = new Intl.DisplayNames(["zh-CN"], {
  type: "region",
});
const statusTone = (status) => {
  if (status === "unlocked") {
    return "ok";
  }
  if (["blocked", "banned", "ipv6_unsupported"].includes(status || "")) {
    return "no";
  }
  if (status === "restricted") {
    return "partial";
  }
  return "unknown";
};
function countryLabel(region) {
  if (!region) {
    return "—";
  }
  let t = String(region).trim();
  if (/^[\p{L}\p{M}\s()/-]{1,80}$/u.test(t)) {
    return (/^[a-z]{2}$/i.test(t) && regionNames.of(t.toUpperCase())) || t;
  }
  return "—";
}
function riskScore(e) {
  if (!e || (e.riskLevel === "unknown" && !e.confidence)) {
    return null;
  }
  let e_riskScore = e.riskScore;
  if (
    typeof e_riskScore === "number" &&
    Number.isFinite(e_riskScore) &&
    e_riskScore >= 0 &&
    e_riskScore <= 100
  ) {
    return e_riskScore;
  }
  return null;
}
function countStatuses(e) {
  let t = {
    ok: 0,
    no: 0,
    partial: 0,
    unknown: 0,
  };
  for (let r of e) {
    t[statusTone(r.status)]++;
  }
  return t;
}
function reportShape(e) {
  return JSON.stringify([e.family, [...(e.groups || [])].sort(), e.services.map((t) => t.id).sort()]);
}
function serviceChange(e) {
  if (!e.previous) {
    return {
      kind: "same",
      changed: false,
      text: "暂无可比记录",
    };
  }
  let status = e.current.status;
  let statusValue = e.previous.status;
  if (status === statusValue) {
    return {
      kind: "same",
      changed: false,
      text: "保持不变",
    };
  }
  if (status === "unlocked") {
    return {
      kind: "gain",
      changed: true,
      text:
        statusTone(statusValue) === "unknown"
          ? "已确认可用"
          : statusValue === "restricted"
            ? "限制已解除"
            : "恢复可用",
    };
  }
  if (statusValue === "unlocked" && statusTone(status) === "no") {
    return {
      kind: "loss",
      changed: true,
      text: "变为不可用",
    };
  }
  return {
    kind: "shift",
    changed: true,
    text: statusTone(status) === "unknown" ? "本次未确定" : "状态变化",
  };
}
function buildProfileView({ location = null, streaming = null, ...rest } = {}) {
  let report = streaming?.report || null;
  let o = report ? [report, ...(streaming?.history || []).filter((n) => n.id !== report.id)].slice(0, 7) : [];
  let comparable = report ? o.filter((n) => reportShape(n) === reportShape(report)) : [];
  let samples = [...comparable].reverse();
  let rows = (report?.services || []).map((current) => {
    let i = SERVICE_INFO.get(current.id);
    return {
      id: current.id,
      title: i?.title || current.name,
      brand: i?.brand,
      popular: i?.popular ?? -1,
      group: current.group,
      groupTitle: GROUP_LABELS[current.group] || current.group,
      current: current,
      previous: comparable[1]?.services.find((u) => u.id === current.id) || null,
      history: samples.map((u) => ({
        at: u.checkedAt,
        service: u.services.find((d) => d.id === current.id),
      })),
    };
  });
  let popular = rows.filter((n) => n.popular >= 0).sort((n, i) => n.popular - i.popular);
  return {
    ...rest,
    location,
    report,
    history: o,
    comparable,
    samples,
    rows,
    popular,
    hasComparison: comparable.length > 1,
    changes: rows.filter((n) => serviceChange(n).changed),
    counts: countStatuses(report?.services || []),
    commonCounts: countStatuses(popular.map((n) => n.current)),
    lastAttempt: streaming?.lastAttempt || null,
    ipHistory: [...(location?.history || [])].reverse(),
  };
}
function previousQuery(e) {
  let t = [...(e?.history ?? [])].reverse();
  let r = t.at(-1);
  return t.at(
    r && Math.floor(Number(r.queriedAt) / 1000) === Math.floor(Number(e?.queriedAt) / 1000) ? -2 : -1,
  );
}
const popularRank = (e) => SERVICE_INFO.get(e)?.popular ?? -1;
const toSeconds = (e) => {
  let t = finiteOrNull(e);
  if (t !== null && t > 0) {
    return t / 1000;
  }
  return null;
};
const statusCounts = (e) => {
  let t = countStatuses(e);
  return {
    total: e.length,
    available: t.ok,
    restricted: t.partial,
    unavailable: t.no,
    unknown: t.unknown,
  };
};
const UNLOCK_ORDER = [
  "unlocked",
  "restricted",
  "blocked",
  "banned",
  "failed",
  "unexpected",
  "network-error",
  "error",
  "unknown",
];
function serviceRow(e, t) {
  let r = e.status.replace("_", "-");
  let n = countryLabel(e.region);
  return {
    checkedAt: toSeconds(t),
    status: UNLOCK_ORDER.includes(r) ? r : "unknown",
    kind: statusTone(e.status),
    region: n === "—" ? null : n,
  };
}
function familyRow(e) {
  let t = e.family.toLowerCase();
  return {
    id: String(e.id),
    checkedAt: toSeconds(e.checkedAt) ?? 0,
    family: ["ipv4", "ipv6", "dual"].includes(t) ? t : "unknown",
    groups: e.groups ?? [],
    platformIds: e.services.map((r) => r.id),
    counts: statusCounts(e.services),
  };
}
const KNOWN_UNLOCK_STATUSES = new Set([
  "unlocked",
  "restricted",
  "blocked",
  "banned",
  "failed",
  "unexpected",
  "network_error",
  "error",
  "unknown",
]);
const normalizeServices = (e) => {
  if (e.services.every((t) => KNOWN_UNLOCK_STATUSES.has(t.status))) {
    return e;
  }
  return {
    ...e,
    services: e.services.map((t) => {
      if (KNOWN_UNLOCK_STATUSES.has(t.status)) {
        return t;
      }
      return {
        ...t,
        status: "unknown",
      };
    }),
  };
};
const streamingRows = (e) =>
  e.rows.map((t) => ({
    id: t.id,
    name: t.title,
    brand: t.brand ?? null,
    group: t.group,
    groupName: t.groupTitle,
    popular: t.popular >= 0,
    ai: t.group === "ai",
    current: serviceRow(t.current, e.report.checkedAt),
    previous: t.previous ? serviceRow(t.previous, e.comparable[1].checkedAt) : null,
    change: t.previous
      ? {
          same: "same",
          gain: "gained",
          loss: "lost",
          shift: "other",
        }[serviceChange(t).kind]
      : "incomparable",
    timeline: t.history
      .map((r) => ({
        checkedAt: toSeconds(r.at) ?? 0,
        result: r.service ? serviceRow(r.service, r.at) : null,
      }))
      .sort((r, n) => r.checkedAt - n.checkedAt),
  }));
function buildStreaming(e) {
  let t = buildProfileView({
    streaming: {
      ...e,
      report: e.report && normalizeServices(e.report),
      history: e.history?.map(normalizeServices),
    },
  });
  let r = streamingRows(t);
  let families =
    Array.isArray(e.families) && e.families.length > 0
      ? e.families.map((i) => {
          let a = buildProfileView({
            streaming: {
              report: i.report ? normalizeServices(i.report) : null,
              history: i.history?.map(normalizeServices),
            },
          });
          let l = String(i.family || "").toLowerCase();
          return {
            family: ["ipv4", "ipv6", "dual"].includes(l) ? l : "unknown",
            report: a.report ? familyRow(a.report) : null,
            platforms: streamingRows(a),
            counts: statusCounts(a.report?.services ?? []),
            popularCounts: statusCounts(a.popular.map((u) => u.current)),
            skipped: !!i.skipped,
          };
        })
      : undefined;
  let t_lastAttempt = t.lastAttempt;
  return {
    ...readState(
      t.report
        ? "ok"
        : t_lastAttempt?.status === "failed"
          ? "error"
          : ["running", "queued"].includes(t_lastAttempt?.status ?? "")
            ? "pending"
            : "no-data",
    ),
    report: t.report ? familyRow(t.report) : null,
    platforms: r,
    counts: statusCounts(t.report?.services ?? []),
    popularCounts: statusCounts(t.popular.map((i) => i.current)),
    ...(families
      ? {
          families,
        }
      : {}),
    comparison: {
      available: t.hasComparison,
      changes: t.hasComparison ? t.changes.length : null,
      gained: t.hasComparison ? r.filter((i) => i.change === "gained").length : null,
      lost: t.hasComparison ? r.filter((i) => i.change === "lost").length : null,
      other: t.hasComparison ? r.filter((i) => i.change === "other").length : null,
    },
    history: t.history.map(familyRow).sort((i, a) => i.checkedAt - a.checkedAt),
    comparableHistory: t.comparable.map(familyRow).sort((i, a) => i.checkedAt - a.checkedAt),
    lastAttempt: t_lastAttempt
      ? {
          state:
            t_lastAttempt.status === "queued"
              ? "running"
              : ["running", "completed", "failed", "cancelled"].includes(t_lastAttempt.status)
                ? t_lastAttempt.status
                : "unknown",
          finishedAt: toSeconds(t_lastAttempt.finishedAt),
        }
      : null,
  };
}
function filterStreaming(e, t) {
  let r = t.category ?? "popular";
  let n = t.status ?? "all";
  let o = t.search?.trim().toLocaleLowerCase() ?? "";
  let i = ["popular", "all", "ai", "changes"];
  let a = ["all", "ok", "partial", "no", "unknown"];
  let l = (m, c) =>
    c === "all" ||
    (c === "popular" ? m.popular : c === "ai" ? m.ai : !["same", "incomparable"].includes(m.change));
  let u = e.platforms.filter(
    (m) => !o || `${m.name} ${m.current.region ?? ""}`.toLocaleLowerCase().includes(o),
  );
  let s = u.filter((m) => l(m, r) && (n === "all" || m.current.kind === n));
  if (r === "popular") {
    s.sort((m, c) => popularRank(m.id) - popularRank(c.id));
  }
  return {
    platforms: s,
    categoryCounts: Object.fromEntries(
      i.map((m) => [m, u.filter((c) => l(c, m) && (n === "all" || c.current.kind === n)).length]),
    ),
    statusCounts: Object.fromEntries(
      a.map((m) => [m, u.filter((c) => l(c, r) && (m === "all" || c.current.kind === m)).length]),
    ),
    report: e.report,
  };
}
function hasCoordinates(e) {
  return (
    typeof e?.latitude === "number" &&
    Number.isFinite(e.latitude) &&
    Math.abs(e.latitude) <= 90 &&
    typeof e.longitude === "number" &&
    Number.isFinite(e.longitude) &&
    Math.abs(e.longitude) <= 180
  );
}
const isGeoConflict = (e) => e?.geoStatus === "conflict";
const queriedSeconds = (queriedAt) => {
  let t = finiteOrNull(queriedAt);
  if (t !== null && t > 0) {
    return t / 1000;
  }
  return null;
};
const confidenceOrNull = (confidence) => {
  let t = finiteOrNull(confidence);
  if (t !== null && t >= 0 && t <= 100) {
    return t;
  }
  return null;
};
const riskEntry = (e) => ({
  queriedAt: queriedSeconds(e.queriedAt),
  score: riskScore(e),
  confidence: confidenceOrNull(e.confidence),
  level: ["low", "medium", "high"].includes(e.riskLevel ?? "") ? e.riskLevel : "unknown",
});
const RISK_FLAGS = {
  datacenter: ["isDatacenter"],
  hosting: ["isHosting"],
  proxy: ["isProxy"],
  vpn: ["isVpn"],
  tor: ["isTor"],
  anonymous: ["isAnonymous"],
  threat: ["isThreat", "isCompromised"],
  attacker: ["isKnownAttacker"],
  abuser: ["isKnownAbuser"],
};
function buildIpRisk(e, t) {
  let history = [...(e.history ?? [])]
    .reverse()
    .map(riskEntry)
    .sort((u, s) => (u.queriedAt ?? 0) - (s.queriedAt ?? 0));
  let n = riskEntry({
    ...e.aggregatedScores,
    queriedAt: e.queriedAt,
  });
  let o = riskScore(previousQuery(e));
  let countryCode = /^[a-z]{2}$/i.test(e.countryCode ?? "") ? e.countryCode.toUpperCase() : null;
  let a = hasCoordinates(e);
  let l = isGeoConflict(e);
  return {
    ...readState("ok"),
    queriedAt: queriedSeconds(e.queriedAt),
    location: {
      countryCode,
      countryName: e.countryNameZh || e.country || null,
      region: e.region || null,
      city: e.city || null,
      latitude: a ? e.latitude : null,
      longitude: a ? e.longitude : null,
      state: l ? "unconfirmed" : a ? "confirmed" : "unknown",
      canPlot: a && !l,
      matchesNodeRegion:
        countryCode && t && /^[a-z]{2}$/i.test(t) && !["LO", "OT"].includes(t.toUpperCase())
          ? countryCode === t.toUpperCase()
          : null,
      timezone: e.timezone?.name || null,
    },
    attributions: (e.attributions ?? [])
      .filter((u) => u.attribution)
      .map((u) => ({
        text: u.attribution,
        href: u.attributionUrl && /^https:\/\//.test(u.attributionUrl) ? u.attributionUrl : null,
      })),
    risk: {
      ...n,
      state: n.score === null ? "unknown" : "known",
      history,
      deltaFromPrevious: n.score !== null && o !== null ? n.score - o : null,
    },
    signals: Object.entries(RISK_FLAGS).map(([kind, s]) => ({
      kind,
      state: s.some((m) => e.threat?.[m] === true)
        ? "detected"
        : s.every((m) => e.threat?.[m] === false)
          ? "not-detected"
          : "unknown",
    })),
    hasConflict: typeof e.divergence?.hasConflict === "boolean" ? e.divergence.hasConflict : null,
  };
}
function createIpInfo(requiredSid, config, r, n) {
  let o = combine(
    [config.source, config.store, r],
    () =>
      readyResource({
        detail: r.get(),
        ip: config.store.get().nodePage.ipInfo,
        streaming: config.bootstrap()?.plugins?.["streaming-unlock"] === true,
      }),
    async () => {},
  );
  let i = select(o, (p) => {
    if (p.data.detail !== "ok") {
      return p.data.detail;
    }
    if (p.data.ip) {
      return "ok";
    }
    return "denied";
  });
  let a = select(o, (p) => {
    if (p.data.detail !== "ok") {
      return p.data.detail;
    }
    if (p.data.ip) {
      if (p.data.streaming) {
        return "ok";
      }
      return "unsupported";
    }
    return "denied";
  });
  let l = select(config.store, (p) => {
    if (p.nodePage.ipInfo) {
      return "ok";
    }
    return "denied";
  });
  let u = select(config.source, () => {
    if (config.store.get().nodePage.ipInfo) {
      if (config.bootstrap()?.plugins?.["streaming-unlock"] === true) {
        return "ok";
      }
      return "unsupported";
    }
    return "denied";
  });
  let s = `/api/servers/${encodeURIComponent(requiredSid)}`;
  let m = createResource({
    gate: i,
    interval: 30000,
    freshFor: 30,
    load: async (p) => {
      let y = await config.request(`${s}/ip-info`, {
        signal: p,
      });
      if (!y || y.success === false) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      return buildIpRisk(y, n());
    },
  });
  let c = createResource({
    gate: a,
    interval: 30000,
    freshFor: 30,
    load: async (p) => {
      let y = await config.request(`${s}/streaming-unlock`, {
        signal: p,
      });
      if (!y || !Object.hasOwn(y, "report")) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      return buildStreaming(y);
    },
  });
  let d = createRefCache();
  let f = gateByAvailability(c, u);
  let streamingUnlock = {
    ...f,
    query: (p) => d(stableKey(p), () => derived(f, (y) => filterStreaming(y, p))),
  };
  return {
    ipInfo: gateByAvailability(m, l),
    streamingUnlock,
  };
}
function maskName(e, t) {
  if (t || !e) {
    return e;
  }
  if (e.length <= 2) {
    return "***";
  }
  return `${e.slice(0, 2)}***`;
}
const VIRTUAL_IFACE_PREFIXES = [
  "lo",
  "docker",
  "veth",
  "cni",
  "flannel",
  "br-",
  "virbr",
  "tun",
  "tap",
  "wg",
  "tailscale",
  "zt",
  "dummy",
  "ovs",
];
function isVirtualIface(e) {
  let t = String(e || "")
    .trim()
    .toLowerCase();
  return !!t && VIRTUAL_IFACE_PREFIXES.some((s) => t.startsWith(s));
}
function parseNetworkSelection(e, t) {
  let r = String(e?.source || "").trim();
  let selected = String(e?.selected || "")
    .split(/[\s,]+/)
    .filter(Boolean);
  let o = selected.map((i) => maskName(i, t)).join(" + ");
  if (r === "manual" && o) {
    return {
      label: `\u624B\u52A8: ${o}`,
      level: e?.configuredUnresolved ? "warning" : "success",
      selected,
    };
  }
  if (r === "auto-fallback" && o) {
    return {
      label: `\u81EA\u52A8: ${o}`,
      level: "warning",
      selected,
    };
  }
  if (o) {
    return {
      label: `\u81EA\u52A8: ${o}`,
      level: "success",
      selected,
    };
  }
  return {
    label: "全网卡兜底",
    level: "warning",
    selected: [],
  };
}
function hashString(e) {
  let t = 2166136261;
  for (let r = 0; r < e.length; r++) {
    t = Math.imul(t ^ e.charCodeAt(r), 16777619);
  }
  return `device-${(t >>> 0).toString(16)}`;
}
function interfaceTraffic(e, t) {
  let r = parseNetworkSelection(t, false);
  let items = Object.entries(e ?? {}).map(([a, l]) => {
    let inTotal = l.total?.in ?? null;
    let outTotal = l.total?.out ?? null;
    return {
      id: hashString(a),
      displayName: maskName(a, false),
      inTotal,
      outTotal,
      total: inTotal === null || outTotal === null ? null : inTotal + outTotal,
      isVirtual: isVirtualIface(a),
      selected: r.selected.includes(a),
    };
  });
  let o = items.filter((a) => !a.isVirtual);
  let i = items.filter((a) => a.isVirtual);
  return {
    items,
    physicalIds: o.map((a) => a.id),
    virtualIds: i.map((a) => a.id),
    physicalCount: o.length,
    virtualCount: i.length,
    readState: readState(e ? "ok" : "no_data"),
    selection: {
      mode: t?.source === "manual" ? "manual" : t?.source?.startsWith("auto") ? "auto" : "unknown",
      displayNames: r.selected.map((a) => maskName(a, false)),
      state: t?.configuredUnresolved
        ? "unresolved"
        : t?.source === "auto-fallback" || !r.selected.length
          ? "fallback"
          : "selected",
    },
  };
}
const LOAD_METRICS = ["cpu", "mem", "swap"];
const BANDWIDTH_METRICS = ["ibw", "obw"];
const ALL_METRICS = [...LOAD_METRICS, ...BANDWIDTH_METRICS];
function parseTime(e) {
  if (e == null || e === "") {
    return null;
  }
  let t = Number(e);
  if (Number.isFinite(t) && t > 0) {
    return Math.floor(t >= 1000000000000 ? t : t * 1000);
  }
  let r = typeof e === "string" ? Date.parse(e) : NaN;
  if (Number.isFinite(r) && r > 0) {
    return r;
  }
  return null;
}
function nonNegativeOrNull(e) {
  if (typeof e === "number" && Number.isFinite(e) && e >= 0) {
    return e;
  }
  return null;
}
function percentOrNull(e) {
  let t = nonNegativeOrNull(e);
  if (t === null) {
    return null;
  }
  return Number(t.toFixed(1));
}
function statHistoryPoints(e) {
  let map = new Map();
  (e.timestamps ?? []).forEach((i, n) => {
    let time = parseTime(i);
    if (time === null) {
      return;
    }
    let values = Object.fromEntries(
      ALL_METRICS.map((s) => [
        s,
        LOAD_METRICS.includes(s) ? percentOrNull(e[s]?.[n]) : speedValue(e[s]?.[n], s),
      ]),
    );
    map.set(time, {
      time: time,
      values,
    });
  });
  return [...map.values()].sort((i, n) => i.time - n.time);
}
function speedValue(e, t) {
  let r = Number(e && typeof e === "object" ? e[t] || 0 : e || 0);
  if (Number.isFinite(r) && r >= 0) {
    return r;
  }
  return 0;
}
function mergeByTime(e, t, r) {
  let map = new Map();
  for (let a of [...e, ...t]) {
    map.set(a.time, a);
  }
  let o = [...map.values()].sort((a, l) => a.time - l.time);
  let i = (o.at(-1)?.time ?? 0) - r;
  return o.filter((a) => a.time >= i);
}
function appendPoint(e, t, r) {
  let n = e.at(-1);
  if (
    (n && t.time < n.time) ||
    (n?.time === t.time && ALL_METRICS.every((o) => t.values[o] === n.values[o]))
  ) {
    return e;
  }
  return mergeByTime(e, [t], r);
}
function seriesPoints(e, t, r = 15000, n = true) {
  let o = [];
  let bridges = [];
  e.forEach((s, l) => {
    let a = e[l - 1];
    let c = a ? s.time - a.time : 0;
    if (n && a && c > Math.max(22500, r * 1.5)) {
      o.push([(a.time + s.time) / 2, null]);
      if (c <= 60000 && a.values[t] !== null && s.values[t] !== null) {
        bridges.push([a.time, a.values[t]], [s.time, s.values[t]], [s.time, null]);
      }
    }
    o.push([s.time, s.values[t]]);
  });
  return {
    points: o,
    bridges,
  };
}
function speedMbps(inSpeed, outSpeed, r) {
  let n = Math.max(0, Number(inSpeed) || 0) + Math.max(0, Number(outSpeed) || 0);
  if (r === "bytes") {
    return n / 1048576;
  }
  return (n * 8) / 1000000;
}
function speedAxisFloor(e, t) {
  if (t === "bytes") {
    if (e > 100) {
      return 1250;
    }
    if (e > 10) {
      return 125;
    }
    return 12.5;
  }
  if (e > 800) {
    return 10000;
  }
  if (e > 80) {
    return 1000;
  }
  return 100;
}
function trafficHistory(e, t) {
  let r = e?.history?.[t];
  if (Array.isArray(r)) {
    return r
      .filter((n) => {
        let o = n;
        return !!o && Number.isFinite(o.start) && Number.isFinite(o.end) && o.end > o.start;
      })
      .map((n) => ({
        ...n,
        in: n.in == null || !Number.isFinite(Number(n.in)) ? null : Number(n.in),
        out: n.out == null || !Number.isFinite(Number(n.out)) ? null : Number(n.out),
      }));
  }
  return [];
}
function mergeNode(e, t) {
  let r = {
    ...e,
    ...t,
  };
  r.aff = e.aff;
  if (t.data !== undefined) {
    r.data = {
      ...(e.data ?? {}),
      ...(t.data ?? {}),
    };
    if (e.data?.billing?.purchasePremium && t.data?.billing) {
      r.data.billing = {
        purchasePremium: e.data.billing.purchasePremium,
        ...t.data.billing,
      };
    }
  }
  let n = e.stat && typeof e.stat === "object" ? e.stat : null;
  let o = t.stat && typeof t.stat === "object" ? t.stat : null;
  if (n && o) {
    r.stat = {
      ...o,
      net: {
        ...(n.net ?? {}),
        ...(o.net ?? {}),
      },
      disksContainerLike: o.disksContainerLike ?? n.disksContainerLike,
    };
  }
  return r;
}
function usageTone(e) {
  if (e >= 90) {
    return "critical";
  }
  if (e >= 80) {
    return "warn";
  }
  return "ok";
}
function usageView(e, t = false) {
  let r =
    "percent" in e && typeof e.percent === "number"
      ? e.percent
      : typeof e.used === "number" && typeof e.total === "number" && e.total > 0
        ? (e.used / e.total) * 100
        : null;
  let n = r !== null && Number.isFinite(r) ? r : null;
  let o = "inodes" in e ? e.inodes : undefined;
  let total = nonNegative(o?.total);
  let a = nonNegative(o?.used);
  let l = n === null ? null : usageTone(n);
  return {
    ...(e.mountId
      ? {
          mountId: e.mountId,
        }
      : {}),
    mount: e.mount ?? "",
    filesystem: e.fstype ?? null,
    pool: "pool" in e ? (e.pool ?? null) : null,
    kind: e.kind ?? (t ? "other" : "main"),
    alert: "isAlert" in e && !!e.isAlert,
    used: nonNegative(e.used),
    total: nonNegative(e.total),
    usage: n,
    available: nonNegative(e.free),
    free: nonNegative(e.free),
    severity:
      l === null ? "unknown" : l === "critical" ? "critical" : l === "high" || l === "warn" ? "warn" : "ok",
    inodes: o
      ? {
          total,
          used: a,
          usage: nonNegative(o.used_percent) ?? (total && a !== null ? (a / total) * 100 : null),
        }
      : null,
    showInodeWarning: "isAlert" in e && !!e.isAlert && total !== null && total > 0,
  };
}
function withNodeData(e) {
  return {
    ...e,
    data: {
      ...e.data,
      location: e.data?.location ?? e.location ?? undefined,
    },
  };
}
function buildNodeDetail(requiredSid, node, r, speedUnit) {
  let o = node.stat || null;
  let i = buildNodeView(requiredSid, withNodeData(node), r);
  let a =
    ai_default.normalize(node.data?.traffic?.unitBase) === ai_default.DECIMAL
      ? {
          ...i,
          traffic: {
            ...i.traffic,
            unitBase: ai_default.DECIMAL,
          },
        }
      : i;
  let disks = (o?.disksDisplay ?? []).map((h) => usageView(h));
  let otherDisks = (o?.disksOther ?? []).map((h) => usageView(h, true));
  let otherDiskCounts = {};
  for (let h of otherDisks) {
    otherDiskCounts[h.kind] = (otherDiskCounts[h.kind] ?? 0) + 1;
  }
  let m = o?.diskio?.delta;
  let c = o?.net?.connections;
  let d = speedMbps(a.net.inSpeed, a.net.outSpeed, speedUnit);
  let f = speedUnit === "bytes" ? 1048576 : 1000000 / 8;
  return {
    view: a,
    disks,
    principalDisk: disks[0] ?? null,
    otherDisks,
    otherDiskCounts,
    containerLike: !!o?.disksContainerLike,
    diskIo: {
      ...readState(m ? "ok" : "no_data"),
      readSpeed: nonNegative(m?.read_bytes_per_sec),
      writeSpeed: nonNegative(m?.write_bytes_per_sec),
      iops: nonNegative(m?.iops),
      awaitMs: nonNegative(m?.await_ms),
    },
    networkDevices: interfaceTraffic(o?.net?.devices, o?.net?.deviceSelection),
    connections: {
      tcp: nonNegative(c?.tcp_total),
      udp: nonNegative(c?.udp_total),
      tcpEstablished: nonNegative(c?.tcp_established),
      tcpListen: nonNegative(c?.tcp_listen),
    },
    networkGauge: {
      value: a.net.inSpeed === null && a.net.outSpeed === null ? null : d * f,
      max: speedAxisFloor(d, speedUnit) * f,
      unit: "B/s",
    },
  };
}
function principalMount(e, t) {
  if (t.view.online) {
    return t.principalDisk?.mount ?? null;
  }
  return e ?? t.principalDisk?.mount ?? null;
}
function billingCycle(e, t) {
  let r = e.data?.traffic ?? {};
  let n = e.data?.billing ?? {};
  let o = Number(e.expire_time) || 0;
  if (r.cycleSource === "billing") {
    let a = typeof n.cycle === "string" ? n.cycle : "";
    if (!a || a === "monthly") {
      return false;
    }
    if (a === "one_time") {
      return true;
    }
    return o > 0;
  }
  let i = typeof r.cycle === "string" ? r.cycle : "";
  if (!i || i === "monthly") {
    return false;
  }
  if (i === "one_time") {
    return true;
  }
  return (Number(r.anchorTime) || 0) > 0;
}
function trafficView({ data }, t) {
  if (!data) {
    return {
      view: t,
      summary: null,
    };
  }
  let n = !!data.period && data.period.period_type !== "monthly";
  let o = t === "period" && n ? "period" : "monthly";
  return {
    view: o,
    summary: data[o] ?? null,
  };
}
function trafficMode(e, t, r) {
  let n = billingCycle(e, r);
  if (t === "period" && n) {
    return "period";
  }
  if (t === "monthly") {
    return "monthly";
  }
  if (n) {
    return "period";
  }
  return "monthly";
}
function buildTraffic(node, t, r, n) {
  let o = billingCycle(node, n);
  let i = trafficMode(node, r, n);
  let todayUsed = t.data?.today?.used;
  let l = (u) => {
    let s = trafficReading(u, "detail");
    if (typeof todayUsed === "number" && Number.isFinite(todayUsed) && todayUsed >= 0) {
      return {
        ...s,
        todayUsed,
      };
    }
    return s;
  };
  return {
    monthly: l(t.data?.monthly),
    period: l(t.data?.period),
    availableViews: o ? ["monthly", "period"] : ["monthly"],
    defaultView: o ? "period" : "monthly",
    effectiveView: trafficView(t, i).view,
  };
}
function cycleSeconds(e, t) {
  let r = String(e.cycle || "monthly");
  let n = (i) => Math.max(1, t - Math.floor(ta_default.addMonths(t * 1000, -i) / 1000));
  if (r === "custom" && e.periodDays) {
    return ((Number(e.periodDays) || 0) > 0 ? Number(e.periodDays) : 30) * 86400;
  }
  if (r === "quarterly") {
    return n(3);
  }
  if (r === "semiannual") {
    return n(6);
  }
  if (r === "yearly") {
    return n(12);
  }
  if (r === "two_yearly") {
    return n(24);
  }
  if (r === "three_yearly") {
    return n(36);
  }
  if (r === "monthly") {
    return n(1);
  }
  if (r === "one_time") {
    let i = Number(e.startTime) || 0;
    return i > 0 && t > i ? t - i : 0;
  }
  return 30 * 86400;
}
function remaining(e, t) {
  return Math.max(0, e - t);
}
function costPerSecond(e, t, r) {
  return (Number(e.price) * r) / Math.max(1, cycleSeconds(e, t));
}
function buildBilling(e, expire_time, r, calculatedAt) {
  let o = {
    ...readState("no_data"),
    currency: "CNY",
    remaining: null,
    ratePerSecond: null,
    calculatedAt: null,
  };
  if (!e || !e.price || !expire_time) {
    return {
      ...o,
      state: "no-billing",
    };
  }
  if (r === null || !Number.isFinite(r) || r <= 0) {
    return {
      ...o,
      state: "missing-rate",
    };
  }
  let i = costPerSecond(e, expire_time, r);
  if (!Number.isFinite(i) || !cycleSeconds(e, expire_time)) {
    return {
      ...o,
      state: "invalid-period",
    };
  }
  let a = remaining(expire_time, calculatedAt);
  return {
    ...readState("ok"),
    state: "ready",
    remaining: remainingCost(i, expire_time, calculatedAt),
    currency: "CNY",
    ratePerSecond: a > 0 ? i : 0,
    calculatedAt,
  };
}
function remainingCost(e, t, calculatedAt) {
  return e * remaining(t, calculatedAt);
}
function withGaps(e, t, r = 15000) {
  let { bridges } = seriesPoints(e, t, r);
  return e.flatMap((o, i) => {
    let a = e[i - 1];
    if (!a || o.time - a.time <= Math.max(22500, r * 1.5)) {
      return [];
    }
    return [
      {
        from: a.time,
        to: o.time,
        bridgeAllowed: bridges.some((l) => l[0] === a.time && l[1] !== null),
      },
    ];
  });
}
function trafficBuckets(e, granularity, r) {
  let buckets = trafficHistory(
    e,
    {
      hour: "hs",
      day: "ds",
      month: "ms",
    }[granularity],
  ).map((i) => ({
    startAt: i.start / 1000,
    endAt: i.end / 1000,
    in: i.in,
    out: i.out,
    timeZone: i.timeZone ?? null,
    current: i.current === true,
    state:
      i.status === "error"
        ? "error"
        : i.status === "pending"
          ? "pending"
          : i.status === "partial"
            ? "partial"
            : i.status === "no_data" || (i.in === null && i.out === null)
              ? "no-data"
              : i.in === null || i.out === null
                ? "partial"
                : "ok",
  }));
  return {
    ...readState(r),
    granularity,
    buckets,
  };
}
const WINDOW_SECONDS = {
  "10min": 600,
  "1h": 3600,
  "24h": 86400,
  "7d": 604800,
  "30d": 2592000,
  "60d": 5184000,
};
const BUCKET_SECONDS = {
  "10min": 15,
  "1h": 60,
  "24h": 3600,
  "7d": 3600,
  "30d": 86400,
  "60d": 86400,
};
function bucketRange(e, t, r, offset = 0) {
  let n = Math.ceil((e + offset) / r) * r - offset;
  let o = Math.max(0, Math.min(10000, Math.ceil((t - n) / r)));
  return {
    startAt: n,
    endAt: t,
    step: r,
    t: Array.from(
      {
        length: o,
      },
      (i, a) => (n + a * r) * 1000,
    ),
  };
}
function loadWindow(e, t, r, n, sampleIntervalMs = null) {
  let i = BUCKET_SECONDS[t];
  let windowSeconds = WINDOW_SECONDS[t];
  let offset = i === 86400 ? 28800 : 0; // 按天的格子从北京时间零点开始
  let slotOf = (m) => Math.floor((m + offset) / i) * i - offset;
  let l = bucketRange(slotOf(n) - windowSeconds + i, slotOf(n) + i, i, offset);
  let map = new Map();
  for (let m of e) {
    let c = slotOf(m.time / 1000) * 1000;
    map.set(c, [...(map.get(c) ?? []), m.values]);
  }
  // 一格里有多个采样时取平均
  let s = (m) =>
    l.t.map((c) => {
      let d = (map.get(c) ?? []).map((f) => f[m]).filter((f) => f != null);
      return d.length ? d.reduce((f, h) => f + h, 0) / d.length : null;
    });
  return {
    ...l,
    range: t,
    kind: r,
    inSpeed: r === "speed" ? s("ibw") : null,
    outSpeed: r === "speed" ? s("obw") : null,
    cpu: r === "load" ? s("cpu") : null,
    memory: r === "load" ? s("mem") : null,
    swap: r === "load" ? s("swap") : null,
    meta: {
      windowSeconds,
      sampleIntervalMs,
      lastSampleAt: e.at(-1)?.time ? e.at(-1).time / 1000 : null,
    },
    gaps: withGaps(e, r === "speed" ? "ibw" : "cpu", sampleIntervalMs ?? i * 1000),
  };
}
function diskHistory(data, principalMount, principalMountId) {
  let n = data.series.flatMap((s) => s.points).filter((s) => Number.isFinite(s.t));
  let o = data.granularity === "hourly" ? 3600 : 86400;
  let i = n[0]?.t ?? 0;
  let a = i;
  for (let s of n) {
    i = Math.min(i, s.t);
    a = Math.max(a, s.t);
  }
  let l = n.length ? a + o : 0;
  let u = bucketRange(Math.floor(i / o) * o, l, o);
  return {
    ...u,
    principalMount,
    principalMountId,
    series: data.series.map((s) => {
      let m = new Map(s.points.map((c) => [Math.floor(c.t / o) * o * 1000, c]));
      return {
        mount: s.mount,
        mountId: s.mountId,
        usage: u.t.map((c) => m.get(c)?.usedPct ?? null),
        total: u.t.map((c) => m.get(c)?.totalBytes ?? null),
        available: u.t.map((c) => m.get(c)?.availableBytes ?? null),
        legacyCalculation: u.t.map((c) => m.get(c)?.legacyCalculation ?? null),
        gaps: s.points.flatMap((c, d) => {
          let f = s.points[d + 1];
          if (c.gapAfter && f) {
            return [
              {
                from: c.t * 1000,
                to: f.t * 1000,
                bridgeAllowed:
                  data.granularity === "hourly" &&
                  f.t - c.t <= 86400 &&
                  c.usedPct !== null &&
                  f.usedPct !== null &&
                  Number.isFinite(c.totalBytes) &&
                  c.totalBytes > 0 &&
                  c.totalBytes === f.totalBytes,
              },
            ];
          }
          return [];
        }),
      };
    }),
  };
}
function liveSample(node, timestamp) {
  if (
    !node.stat ||
    !isOnline({
      stat: node.stat,
    })
  ) {
    return null;
  }
  let r = parseTime(node.sampleUpdatedAt !== undefined ? node.sampleUpdatedAt : timestamp);
  if (r === null) {
    return null;
  }
  return {
    time: r,
    values: {
      cpu: percentOrNull(cpuPercent(node.stat)),
      mem: percentOrNull(usagePercent(node.stat.mem?.virtual)),
      swap: percentOrNull(usagePercent(node.stat.mem?.swap)),
      ibw: nonNegativeOrNull(node.stat.net?.delta?.in),
      obw: nonNegativeOrNull(node.stat.net?.delta?.out),
    },
  };
}
const HOURS = 24;
function slotCount(e) {
  let t = e?.slots;
  if (typeof t === "number" && Number.isFinite(t) && t >= 1) {
    return Math.floor(t);
  }
  let r = e?.nodes?.find((n) => typeof n.h === "string" && n.h.length > 0)?.h?.length;
  if (r && r > 0) {
    return r;
  }
  return HOURS;
}
function slotEnd(e, t) {
  return Math.min(e.start + (t + 1) * e.slotSec, e.end);
}
const warning = Severity.THRESHOLDS.packetLossPct.warning;
const EMPTY_CELL = {
  avg: null,
  loss: null,
  jit: null,
  max: null,
};
function parseBoard(board) {
  let t = slotCount(board);
  let r = board.nodes.map((n, order) => {
    let cells = new Map();
    for (let [l, u, s, f, max, m, p, E, C] of n.c) {
      cells.set(l, {
        all: {
          avg: u,
          loss: s,
          jit: f,
          max,
        },
        peak: {
          avg: m,
          loss: p,
          jit: E,
          max: null,
        },
        health: Array.from(
          {
            length: t,
          },
          (X, A) => {
            let P = C[A];
            if (P === undefined || P === "-") {
              return null;
            }
            return Number(P);
          },
        ),
      });
    }
    let a = Array.from(
      {
        length: t,
      },
      (l, u) => {
        let s = n.h[u];
        if (s === undefined || s === "-") {
          return null;
        }
        return Number(s);
      },
    );
    return {
      id: n.id,
      name: n.name,
      group: n.group,
      country: n.country,
      online: n.online,
      order: order,
      cells,
      health: a,
    };
  });
  return {
    board,
    targets: board.targets,
    nodes: r,
    byId: new Map(r.map((n) => [n.id, n])),
  };
}
function indexById(e) {
  return new Map(e.map((t, r) => [t.id, r]));
}
function targetLines(e, t) {
  let r = indexById(t);
  return e.lines.flatMap((n) => {
    let ti = r.get(n.id);
    if (ti === undefined) {
      return [];
    }
    return [
      {
        ti: ti,
        lat: n.lat,
        loss: n.loss,
        ...(n.retrans
          ? {
              retrans: n.retrans,
            }
          : {}),
        ...(n.skip
          ? {
              skip: n.skip,
            }
          : {}),
      },
    ];
  });
}
function sameBoardWindow(e, t) {
  if (
    e.range !== t.range ||
    e.start !== t.start ||
    e.slotSec !== t.slotSec ||
    (e.slots !== undefined && e.slots !== slotCount(t))
  ) {
    return null;
  }
  let r = indexById(t.targets);
  let map = new Map();
  for (let o of e.nodes) {
    let i = new Map();
    for (let [a, l, u, s] of o.c) {
      let f = r.get(a);
      if (f !== undefined) {
        i.set(f, {
          avg: l,
          loss: u,
          jit: s,
        });
      }
    }
    map.set(o.id, i);
  }
  return map;
}
function cellValue(e, t, r, n) {
  let o = e.cells.get(t);
  if (!o) {
    return null;
  }
  if (r.kind === "all") {
    return o.all;
  }
  if (r.kind === "peak") {
    return o.peak;
  }
  if (!n) {
    return;
  }
  let i = n.get(e.id)?.get(t);
  if (i) {
    return {
      avg: i.avg[r.k] ?? null,
      loss: i.loss[r.k] ?? null,
      jit: i.jit[r.k] ?? null,
      max: null,
    };
  }
  return EMPTY_CELL;
}
const average = (e) => {
  if (e.length) {
    return e.reduce((acc, item) => acc + item, 0) / e.length;
  }
  return null;
};
const numbersOnly = (e) => e.filter((t) => typeof t === "number");
function median(e) {
  let t = numbersOnly(e).sort((n, o) => n - o);
  if (!t.length) {
    return null;
  }
  let r = Math.floor(t.length / 2);
  if (t.length % 2) {
    return t[r];
  }
  return (t[r - 1] + t[r]) / 2;
}
function combineCells(e, t, r, n) {
  let o = t.map((u) => cellValue(e, u, r, n));
  let i = o.filter((u) => u !== null);
  if (!i.length) {
    return null;
  }
  if (i.some((u) => u === undefined)) {
    return;
  }
  let a = i;
  let l = numbersOnly(a.map((u) => u.loss));
  return {
    avg: average(numbersOnly(a.map((u) => u.avg))),
    loss: average(l),
    jit: average(numbersOnly(a.map((u) => u.jit))),
    max: null,
    worst: l.length ? Math.max(...l) : null,
    parts: o,
  };
}
function cellLevel(e, t) {
  if (e === null && t === null) {
    return -1;
  }
  return Math.max(Severity.latencyTier(e), Severity.packetLossTier(t));
}
function isAllLost(e) {
  return !!e && e.avg === null && e.loss !== null;
}
function cellScore(e) {
  if (isAllLost(e)) {
    return 4400;
  }
  if (!e || e.avg === null) {
    return Infinity;
  }
  return Math.min(e.avg, 400) + (e.loss ?? 0) * 40;
}
function isLossy(e) {
  return !!e && e.loss !== null && e.loss >= warning;
}
function cellKeys(e) {
  return [...e.cells.keys()].sort((t, r) => t - r);
}
function avgScore(e, t, r) {
  let n = cellKeys(e)
    .map((o) => cellScore(cellValue(e, o, t, r)))
    .filter(Number.isFinite);
  if (n.length) {
    return n.reduce((acc, item) => acc + item, 0) / n.length;
  }
  return Infinity;
}
function lossyCells(e, t, r) {
  return cellKeys(e).filter((n) => isLossy(cellValue(e, n, t, r)));
}
function lastBadSlot(e) {
  for (let n = e.health.length - 1; n >= 0; n--) {
    if ((e.health[n] ?? -1) >= 2) {
      return n;
    }
  }
  return null;
}
const COLUMN_PRESETS = [
  {
    key: "x:all",
    label: "综合",
    sub: "全部线路均值",
    front: true,
  },
  {
    key: "x:last",
    label: "最近丢包",
    sub: `\u4E22\u5305 \u2265${warning}%`,
    front: false,
  },
  {
    key: "x:jit",
    label: "抖动",
    sub: "相邻两次差值",
    front: false,
  },
];
const ispLabel = (e) => Ai_default.label(e);
function buildColumns(targets, t) {
  let r = targets.map((l, u) => u).filter((l) => !t.group || (targets[l].group || "未分组") === t.group);
  let byIsp = t.mode === "isp";
  let o = (l, nested) => {
    let s = targets[l];
    return {
      kind: "line",
      key: `t:${s.id}`,
      ti: l,
      label: s.name,
      sub: nested ? s.group || "未分组" : `${s.group || "未分组"} \xB7 ${ispLabel(s.isp)}`,
      nested,
    };
  };
  if (!byIsp) {
    return {
      byIsp,
      cols: r.map((l) => o(l, false)),
      lineCount: r.length,
    };
  }
  let i = [];
  for (let l of r) {
    if (!i.includes(targets[l].isp)) {
      i.push(targets[l].isp);
    }
  }
  let cols = [];
  for (let l of i) {
    let tis = r.filter((s) => targets[s].isp === l);
    cols.push({
      kind: "isp",
      key: `isp:${l}`,
      isp: l,
      label: ispLabel(l),
      tis,
    });
    if (t.expanded.has(l)) {
      for (let s of tis) {
        cols.push(o(s, true));
      }
    }
  }
  return {
    byIsp,
    cols,
    lineCount: r.length,
  };
}
function healthSummary(nodes, t) {
  let r = t ?? nodes[0]?.health.length ?? HOURS;
  let n = nodes.filter((u) => u.online);
  let o = Array.from(
    {
      length: r,
    },
    (u, d) => {
      let m = n.map((v) => v.health[d]).filter((v) => v != null);
      return {
        n: m.length,
        bad: m.filter((v) => v >= 2).length,
        spike: m.filter((v) => v === 1).length,
      };
    },
  );
  let i = o
    .filter((u) => u.n)
    .map((u) => u.bad)
    .sort((u, d) => u - d);
  let base = i[Math.floor(i.length / 2)] ?? 0;
  let l = Math.max(1, ...o.map((u) => u.bad));
  return o.map((u) => {
    let d = u.bad - base;
    let level = u.n
      ? d >= Math.max(2, u.n * 0.1)
        ? 3
        : d >= 1 || u.spike >= Math.max(2, u.n * 0.15)
          ? 1
          : 0
      : null;
    return {
      ...u,
      base,
      level: level,
      height: u.n ? 0.3 + 0.7 * (u.bad / l) : 0.3,
    };
  });
}
const ISP_LIST = ["telecom", "unicom", "mobile"];
function targetRows(e, targets, r, n) {
  let o = cellKeys(e)
    .map((s) => ({
      ti: s,
      r: cellValue(e, s, r, n),
    }))
    .filter((s) => !!s.r);
  let i = o.filter((s) => s.r.avg !== null);
  let issues = o
    .filter((s) => isLossy(s.r))
    .map((s) => ({
      ti: s.ti,
      loss: s.r.loss,
    }))
    .sort((s, m) => m.loss - s.loss);
  let l = ISP_LIST.map((s) => ({
    isp: s,
    avg: average(i.filter((m) => targets[m.ti]?.isp === s).map((m) => m.r.avg)),
  }))
    .filter((s) => s.avg !== null)
    .sort((s, m) => s.avg - m.avg);
  let u = i.slice().sort((s, m) => s.r.avg - m.r.avg)[0];
  return {
    issues,
    isps: l,
    fastest: u
      ? {
          ti: u.ti,
          avg: u.r.avg,
        }
      : null,
  };
}
function winCounts(e, t, r, n) {
  let common = t.filter((c) => e.every((l) => (cellValue(l, c, r, n)?.avg ?? null) !== null));
  let wins = new Map(e.map((c) => [c.id, 0]));
  for (let c of common) {
    let l = e[0];
    for (let i of e) {
      if (cellScore(cellValue(i, c, r, n)) < cellScore(cellValue(l, c, r, n))) {
        l = i;
      }
    }
    wins.set(l.id, (wins.get(l.id) ?? 0) + 1);
  }
  return {
    common,
    wins,
  };
}
const targetInfo = (e, t) => ({
  id: e.id,
  name: e.name,
  group: e.group || null,
  isp: ispLabel(e.isp),
  probeType: "unknown",
  order: typeof e.order === "number" ? e.order : t,
});
function cellReading(e) {
  let t = finiteOrNull(e?.avg);
  let r = finiteOrNull(e?.loss);
  let n = r === null ? null : Math.max(0, Math.min(100, r));
  return {
    state: t !== null ? "measured" : n !== null ? "unresponsive" : "no-data",
    latencyMs: t,
    lossPct: n,
    jitterMs: finiteOrNull(e?.jit),
    maxLatencyMs: finiteOrNull(e?.max),
    latencySeverity: severityFromQuality(classifyLatency(t)),
    lossSeverity: severityFromQuality(classifyPacketLoss(n)),
    latencyTier: latencyTier(t),
    lossTier: packetLossTier(n),
    score: finiteOrNull(cellScore(e)),
    scoreDirection: "lower",
    tier: cellLevel(t, n),
  };
}
const levelOf = (e) => {
  if (e == null) {
    return "no-data";
  }
  if (e >= 3) {
    return "loss-critical";
  }
  if (e === 2) {
    return "loss-warning";
  }
  if (e === 1) {
    return "latency-spike";
  }
  return "ok";
};
const severityOfLevel = (level) => {
  if (level === null) {
    return "unknown";
  }
  if (level >= 3) {
    return "critical";
  }
  if (level >= 1) {
    return "warn";
  }
  return "ok";
};
const healthSlots = (health, board) =>
  Array.from(
    {
      length: slotCount(board),
    },
    (r, n) => ({
      startAt: board.start + n * board.slotSec,
      endAt: slotEnd(board, n),
      state: levelOf(health[n]),
    }),
  );
function columnFilter(
  e = {
    kind: "all",
  },
) {
  if (e.kind === "slot") {
    return {
      kind: "slot",
      k: e.index,
    };
  }
  return e;
}
function summarizeTargets(e, t, r, n, flag) {
  let i = {};
  let targetHealth = {};
  for (let c of cellKeys(e)) {
    let d = t.targets[c];
    if (d) {
      i[d.id] = cellReading(cellValue(e, c, r, n));
      targetHealth[d.id] = healthSlots(e.cells.get(c).health, t.board);
    }
  }
  let l = targetRows(e, t.targets, r, n);
  let u = lastBadSlot(e);
  let reading = cellReading(combineCells(e, cellKeys(e), r, n));
  reading.score = finiteOrNull(avgScore(e, r, n));
  let m = l.isps.map(({ isp }) => {
    let d = cellKeys(e).filter((h) => t.targets[h]?.isp === isp);
    let f = combineCells(e, d, r, n);
    return {
      isp: ispLabel(isp),
      reading: cellReading(
        f && {
          ...f,
          loss: f.worst,
        },
      ),
    };
  });
  return {
    sid: e.id,
    name: e.name,
    online: e.online,
    region: regionView(e.country?.code, {
      flag,
      os: () => null,
    }),
    groups: e.group
      ? [
          {
            id: e.group,
            name: e.group,
          },
        ]
      : [],
    readState: readState(e.cells.size ? "ok" : "no-data"),
    readings: i,
    health: healthSlots(e.health, t.board),
    targetHealth,
    summary: {
      reading,
      lastIssueAt: u === null ? null : t.board.start + u * t.board.slotSec,
      issues: l.issues.flatMap(({ ti }) => {
        if (t.targets[ti]) {
          return [t.targets[ti].id];
        }
        return [];
      }),
      isps: m,
      fastestTarget: l.fastest ? (t.targets[l.fastest.ti]?.id ?? null) : null,
    },
  };
}
function boardStats(nodes, t, r) {
  let n = nodes.filter((o) => o.online);
  return {
    total: nodes.length,
    online: n.length,
    offline: nodes.length - n.length,
    lineCount: nodes.reduce((acc, node) => acc + node.cells.size, 0),
    issueLineCount: n.reduce((acc, item) => acc + lossyCells(item, t, r).length, 0),
  };
}
function buildBoard(
  e,
  t,
  r = {
    kind: "all",
  },
  n = null,
) {
  let e_board = e.board;
  let groupsByIsp = buildColumns(e.targets, {
    mode: "isp",
    group: null,
    expanded: new Set(),
  }).cols.flatMap((a) => {
    if (a.kind === "isp") {
      return [
        {
          id: a.key,
          name: a.label,
          targetIds: a.tis.map((l) => e.targets[l].id),
        },
      ];
    }
    return [];
  });
  return {
    range: e_board.range,
    startAt: e_board.start,
    endAt: e_board.end,
    generatedAt: e_board.at / 1000,
    slotSeconds: e_board.slotSec,
    refreshSec: finiteOrNull(e_board.refreshSec),
    dataAsOf: finiteOrNull(e_board.dataAsOf),
    targets: e.targets.map(targetInfo),
    nodes: e.nodes.map((a) => summarizeTargets(a, e, r, n, t)),
    groupsByIsp,
    peak: {
      supported: e_board.peakSupported !== false,
      hours: [20, 24],
      timeZone: "Asia/Shanghai",
      reason: e_board.peakSupported === false ? "insufficient-hourly-history" : null,
    },
    summary: boardStats(e.nodes, r, n),
    fleetTrend: healthSummary(e.nodes, slotCount(e_board)).map((a, l) => ({
      startAt: e_board.start + l * e_board.slotSec,
      endAt: slotEnd(e_board, l),
      state: levelOf(a.level),
      onlineCount: a.n,
      lossCount: a.bad,
      spikeCount: a.spike,
      baselineMs: null,
      base: finiteOrNull(a.base),
      height: a.height,
      severity: severityOfLevel(a.level),
    })),
  };
}
function filterColumns(e, t, r, n, o, i, a) {
  let l = t.trim().toLowerCase();
  let u = o
    ? e.targets
        .map((d, m) => {
          if ((d.group || "未分组") === o) {
            return m;
          }
          return -1;
        })
        .filter((d) => d >= 0)
    : null;
  return e.nodes.filter((d) => {
    if (
      (!r && !d.online) ||
      (u && !u.some((m) => d.cells.has(m))) ||
      (n && !(d.online && lossyCells(d, i, a).length))
    ) {
      return false;
    }
    return (
      !l ||
      d.name.toLowerCase().includes(l) ||
      d.group.toLowerCase().includes(l) ||
      [...d.cells.keys()].some(
        (m) =>
          e.targets[m].name.toLowerCase().includes(l) || (e.targets[m].group || "").toLowerCase().includes(l),
      )
    );
  });
}
function buildBoardView(e, t, r, flag, defaultNodeScope) {
  let i = columnFilter(t.mode);
  let a = t.status ?? defaultNodeScope;
  let l = filterColumns(
    e,
    t.search ?? "",
    a !== "online",
    !!t.issuesOnly,
    t.targetGroup ?? null,
    i,
    r,
  ).filter((d) => (a !== "offline" || !d.online) && (!t.sids || t.sids.includes(d.id)));
  let u = buildBoard(
    {
      ...e,
      nodes: l,
    },
    flag,
    i,
    r,
  );
  let cols = buildColumns(e.targets, {
    mode: t.groupBy === "isp" ? "isp" : "line",
    group: t.targetGroup ?? null,
    expanded: new Set(),
  }).cols;
  let columnReadings = {};
  for (let d of l) {
    columnReadings[d.id] = {};
    for (let f of cols) {
      if (f.kind === "info") {
        continue;
      }
      let h = f.kind === "line" ? cellValue(d, f.ti, i, r) : combineCells(d, f.tis, i, r);
      if (h) {
        columnReadings[d.id][f.kind === "line" ? e.targets[f.ti].id : f.key] = cellReading(
          "worst" in h
            ? {
                ...h,
                loss: finiteOrNull(h.worst),
              }
            : h,
        );
      }
    }
  }
  let t_sort = t.sort;
  if (t_sort) {
    let d = (f) => {
      if (t_sort.by === "name") {
        return f.name;
      }
      if (t_sort.by === "lastIssue") {
        return f.summary.lastIssueAt;
      }
      return (
        (t_sort.id ? (columnReadings[f.sid]?.[t_sort.id] ?? f.readings[t_sort.id]) : f.summary.reading)?.[
          t_sort.by === "latency"
            ? "latencyMs"
            : t_sort.by === "loss"
              ? "lossPct"
              : t_sort.by === "jitter"
                ? "jitterMs"
                : "score"
        ] ?? null
      );
    };
    u.nodes.sort((f, h) => {
      if (f.online !== h.online) {
        if (f.online) {
          return -1;
        }
        return 1;
      }
      let p = d(f);
      let y = d(h);
      if (p === null || y === null) {
        return +(p === null) - +(y === null);
      }
      return (
        (typeof p === "string" ? p.localeCompare(String(y), "zh-CN") : p - Number(y)) *
        (t_sort.dir === "asc" ? 1 : -1)
      );
    });
  }
  return {
    ...u,
    mode: t.mode ?? {
      kind: "all",
    },
    columns: cols.flatMap((d) => {
      if (d.kind === "info") {
        return [];
      }
      return [
        {
          id: d.kind === "line" ? e.targets[d.ti].id : d.key,
          name: d.label,
          targetIds: (d.kind === "line" ? [d.ti] : d.tis).map((f) => e.targets[f].id),
        },
      ];
    }),
    columnReadings,
  };
}
function mergeBoard(e, t) {
  let r = parseBoard(t);
  let n = sameBoardWindow(e, t);
  if (!n || e.end !== t.end) {
    throw {
      code: "WINDOW_MISMATCH",
      message: "",
    };
  }
  return {
    range: t.range,
    startAt: t.start,
    endAt: t.end,
    step: t.slotSec,
    slots: Array.from(
      {
        length: slotCount(t),
      },
      (o, slot) => {
        let a = {};
        for (let l of r.nodes) {
          a[l.id] = {};
          for (let u of cellKeys(l)) {
            if (r.targets[u]) {
              a[l.id][r.targets[u].id] = cellReading(
                cellValue(
                  l,
                  u,
                  {
                    kind: "slot",
                    k: slot,
                  },
                  n,
                ),
              );
            }
          }
        }
        return {
          startAt: t.start + slot * t.slotSec,
          endAt: slotEnd(t, slot),
          readings: a,
        };
      },
    ),
  };
}
const nodeTarget = (e, t) => ({
  id: e.id,
  name: e.name,
  group: null,
  isp: null,
  probeType: e.testType,
  order: t,
});
function overallReading(e, timestamps) {
  let r = overallStats(e);
  return {
    latencyMs: r.latency,
    lossPct: r.loss,
    successPct: r.success,
    jitterMs: r.jitter,
    percentiles: latencyPercentiles(e, timestamps).percentiles,
  };
}
function buildNodeNetwork(e, t, r, n, o) {
  let requested = r.granularity ?? "default";
  let a = buildArchive(e, t, r.range, requested, n);
  let l = r.targetId
    ? a.lines.filter((P) => P.id === r.targetId)
    : r.targets?.length
      ? a.lines.filter((P) => r.targets.includes(P.id))
      : r.worst
        ? worstTen(a.lines.filter(hasSamples))
        : a.lines;
  let effective =
    n.granularity && ["m", "5m", "h", "d", "month"].includes(n.granularity)
      ? n.granularity
      : resolveGranularity(r.range, requested);
  let s =
    effective === "m" && Number(n.expectedBucketSizeSec) >= 60
      ? Number(n.expectedBucketSizeSec)
      : {
          m: 60,
          "5m": 300,
          h: 3600,
          d: 86400,
          month: 2592000,
          default: 60,
        }[effective];
  let m = sampleStep(a.timestamps, r.range);
  let endAt = a.timestamps.length ? m.end : o;
  let d = a.timestamps.length ? m.start : o - (m.end - m.start);
  let f = a.timestamps[0] ?? d;
  let h = Array.from(
    {
      length: a.timestamps.length ? Math.floor((a.timestamps.at(-1) - f) / s) + 1 : 0,
    },
    (P, k) => (f + k * s) * 1000,
  );
  let p = l.map((P) => {
    let summary = overallReading([P], a.timestamps);
    let map = new Map();
    for (let M of P.points) {
      let B = Math.floor((M.time - f) / s);
      let U = map.get(B) ?? [];
      U.push(M);
      map.set(B, U);
    }
    let R = (M) =>
      h.map((B, U) => {
        let j = mean((map.get(U) ?? []).map((N) => N[M]));
        if (M === "success" && j !== null) {
          return Math.max(0, Math.min(1, j)) * 100;
        }
        return j;
      });
    let T = cellReading({
      avg: summary.latencyMs,
      loss: summary.lossPct,
      jit: summary.jitterMs,
      max: null,
    });
    return {
      target: nodeTarget(
        P,
        t.findIndex((M) => M.id === P.id),
      ),
      state: T.state,
      latencyMs: R("latency"),
      successPct: R("success"),
      minLatencyMs: R("min"),
      maxLatencyMs: R("max"),
      summary,
      buckets: hourBuckets(P, a.timestamps, r.range).map((M) => ({
        startAt: a.timestamps.length ? M.start : M.start + o,
        endAt: a.timestamps.length ? M.end : M.end + o,
        latencyMs: M.latency,
        lossPct: M.loss,
        state: cellReading({
          avg: M.latency,
          loss: M.loss,
          jit: null,
          max: null,
        }).state,
        severity: severityFromQuality(
          getWorstLevel([classifyLatency(M.latency), classifyPacketLoss(M.loss)]),
        ),
      })),
    };
  });
  let y = latencyPercentiles(l, a.timestamps);
  let anomalies = [];
  if (y.high) {
    anomalies.push({
      kind: "max-latency",
      targetId: y.high.line.id,
      startAt: y.high.point.time,
      endAt: y.high.point.time + s,
      value: y.high.point.latency,
    });
  }
  if (y.lossy) {
    anomalies.push({
      kind: "max-loss",
      targetId: y.lossy.line.id,
      startAt: y.lossy.point.time,
      endAt: y.lossy.point.time + s,
      value: y.lossy.loss,
    });
  }
  if (y.failure) {
    anomalies.push({
      kind: "consecutive-failure",
      targetId: y.failure.line.id,
      startAt: y.failure.start,
      endAt: y.failure.end + s,
      value: y.failure.count,
    });
  }
  return {
    range: r.range,
    startAt: d,
    endAt,
    step: s,
    t: h,
    targets: p,
    summary: overallReading(l, a.timestamps),
    anomalies,
    granularity: {
      requested,
      available: granularityChoices(r.range),
      effective,
      requestedAvailable: granularityChoices(r.range).includes(requested),
    },
  };
}
function readyWithError(e, t = "ok") {
  let r = {
    ...loadingResource(t),
    phase: "ready",
    error: {
      code: e,
      message: "",
    },
  };
  let n = createStore(r);
  return {
    get: n.get,
    subscribe: n.subscribe,
    refresh: async () => n.get(),
  };
}
function createPoller(e, t, r = false) {
  let n;
  let o;
  let i;
  let a;
  let l;
  let u = () => {
    let c = e.get();
    if (c.data !== n || c.availability !== "ok") {
      n = c.data;
      o = c.availability === "ok" && n !== null ? t(n) : undefined;
    }
    return o;
  };
  let s = () => {
    let c = u()?.get();
    let d = e.get();
    if (d !== i || c !== a || !l) {
      i = d;
      a = c;
      l = c
        ? {
            ...c,
            phase: d.phase === "loading" ? "loading" : c.phase,
            error: c.error ?? d.error,
            freshness: d.error ? "stale" : c.freshness,
          }
        : {
            ...d,
            data: null,
          };
    }
    return l;
  };
  let m = createStore(s(), {
    start({ emit }) {
      let d;
      let f;
      let h = () => {
        let y = u();
        if (y !== d) {
          f?.();
          f = undefined;
          d = y;
          f = y?.subscribe(() => emit(s()));
        }
        emit(s());
      };
      let p = e.subscribe(h);
      return () => {
        p();
        f?.();
      };
    },
  });
  return {
    get: s,
    subscribe(c) {
      m.set(s());
      return m.subscribe(c);
    },
    async refresh() {
      try {
        if (!e.get().data || e.get().availability !== "ok" || (r && u()?.get().availability === "ok")) {
          await e.refresh();
        }
        await u()?.refresh();
        m.set(s());
        return s();
      } catch (error) {
        let d = {
          ...s(),
          phase: "ready",
          freshness: "stale",
          error: toSdkError(error),
        };
        m.set(d);
        return d;
      }
    },
  };
}
function createNodeStore(node_id, config) {
  let r = encodeURIComponent(node_id);
  let n = notFoundSnapshot(new URL(`/stats/${r}`, location.origin));
  let o = createStore(
    n
      ? {
          availability: "denied",
          code: n.code,
        }
      : null,
  );
  let i = select(config.store, (d) => {
    if (
      d.pageAccess.node.availability !== "ok" &&
      !(d.viewer.access.kind === "share" && d.viewer.access.sid === node_id)
    ) {
      return d.pageAccess.node.availability;
    }
    return d.nodePage.tabs.find((f) => f.id === "network-quality")?.availability ?? "unsupported";
  });
  let a = select(
    combine(
      [i, o],
      () => ({
        data: o.get()?.availability ?? i.get(),
        availability: "ok",
        phase: "ready",
        freshness: "live",
        error: null,
        receivedAt: null,
      }),
      async () => {},
    ),
    (d) => d.data,
  );
  let l = createResource({
    gate: a,
    freshFor: 60,
    load: async (d) => {
      try {
        let f = await config.request(`/api/monitor/targets?node_id=${r}`, {
          signal: d,
        });
        if (!Array.isArray(f)) {
          throw {
            code: "INVALID_DATA",
            message: "",
          };
        }
        return flattenTests(f, false);
      } catch (error) {
        let h = toSdkError(error);
        if (["NOT_FOUND", "DENIED", "NAV_ADMIN_ONLY", "FEATURE_LOCKED"].includes(h.code)) {
          o.set({
            availability: h.code === "FEATURE_LOCKED" ? "unsupported" : "denied",
            code: h.code,
          });
        }
        throw h;
      }
    },
  });
  let u = combine(
    [l, config.store, o],
    () => {
      let d = l.get();
      if (d.availability === "ok") {
        return d;
      }
      return {
        ...d,
        phase: "ready",
        error: {
          code: o.get()?.code ?? (d.availability === "denied" ? "NAV_ADMIN_ONLY" : "UNSUPPORTED"),
          message: "",
        },
      };
    },
    l.refresh,
  );
  let s = derived(u, (d) => d.map(nodeTarget));
  let m = createRefCache();
  let c = createRefCache();
  return {
    targets: s,
    history(d) {
      let f = {
        ...d,
        targets: d.targets ? [...new Set(d.targets)].sort() : undefined,
      };
      return c(stableKey(f), () => {
        if (
          !NQ_RANGES.includes(f.range) ||
          (f.targets?.length ?? 0) > 3 ||
          (f.targetId && f.targets?.length)
        ) {
          return readyWithError("INVALID_QUERY");
        }
        return createPoller(
          u,
          (h) => {
            if (
              (f.targetId && !h.some((w) => w.id === f.targetId)) ||
              f.targets?.some((w) => !h.some((P) => P.id === w))
            ) {
              return readyWithError("NOT_FOUND", "denied");
            }
            if (!h.length) {
              let w = buildNodeNetwork([], [], f, {}, Date.now() / 1000);
              return createResource({
                initial: {
                  data: w,
                  availability: "ok",
                  phase: "ready",
                  freshness: "live",
                  error: null,
                  receivedAt: Date.now() / 1000,
                },
                freshFor: 60,
                gate: a,
                load: async () => w,
              });
            }
            let p = validGranularity(f.range, f.granularity ?? "default");
            let y = m(stableKey([f.range, p, f.targetId]), () =>
              createResource({
                gate: a,
                freshFor: 60,
                load: async (w) => {
                  let P = new URLSearchParams({
                    type: "archive",
                    time_range: f.range,
                    node_id,
                    detail_level: f.range === "30d" ? "day" : "detailed",
                    sampling_rate: "1",
                  });
                  if (p !== "default") {
                    P.set("granularity", p);
                  }
                  if (f.targetId) {
                    P.set("target_id", f.targetId);
                  }
                  let k = await config.request(`/api/monitor/data?${P}`, {
                    signal: w,
                    envelope: true,
                  });
                  if (!Array.isArray(k?.data)) {
                    throw {
                      code: "INVALID_DATA",
                      message: "",
                    };
                  }
                  return {
                    rows: k.data,
                    metadata: k.metadata ?? {},
                    at: Date.now() / 1000,
                  };
                },
              }),
            );
            return derived(y, (w) => buildNodeNetwork(w.rows, h, f, w.metadata, w.at));
          },
          true,
        );
      });
    },
  };
}
function createNodeApi(e) {
  let t = createRefCache();
  let weakMap = new WeakMap();
  return (requiredSid) =>
    t(requiredSid, () => {
      let o;
      let i = createRefCache();
      let a = [];
      let l = (g, b) => {
        let V = i(g, () => ({
          get: b.get,
          subscribe: b.subscribe,
          refresh: b.refresh,
        }));
        if (o) {
          weakMap.set(V, o);
        } else {
          a.push(V);
        }
        return V;
      };
      let { config, modelOptions, networkSource } = e;
      let config_request = config.request;
      let d = encodeURIComponent(requiredSid);
      let f = readJsonScript("ds-page-data");
      let h = notFoundSnapshot(new URL(`/stats/${d}`, location.origin));
      let p = !h && f?.data?.sid === requiredSid && f.data.node ? f.data : null;
      let y = select(config.store, (g) => {
        if (h) {
          return "denied";
        }
        if (g.viewer.access.kind === "share" && g.viewer.access.sid === requiredSid) {
          return "ok";
        }
        return g.pageAccess.node.availability;
      });
      let w = createResource({
        initial: h
          ? {
              ...loadingResource("denied"),
              error: h,
            }
          : p
            ? readyResource(p)
            : undefined,
        freshFor: 60,
        gate: y,
        load: async (g) => {
          let b = await config_request(`/api/stats/${d}/detail`, {
            signal: g,
          });
          if (b?.sid !== requiredSid || !b.node) {
            throw {
              code: "INVALID_DATA",
              message: "",
            };
          }
          return b;
        },
      });
      let P = select(w, (g) => {
        if (g.availability === "ok") {
          return y.get();
        }
        return g.availability;
      });
      let k = createStream({
        initial: p
          ? {
              data: {
                [requiredSid]: p.node,
              },
            }
          : null,
        gate: P,
        requiredSid,
        wsPath: `/ws/stats/${d}`,
        channel: e.channel,
        ...e.connection(),
        load: (g) =>
          config_request(`/stats/${d}/latest`, {
            signal: g,
          }),
        onEvent: (g) => {
          if (g.type === "plugins_change") {
            config.updatePlugins(g.data);
          }
        },
      });
      let C = null;
      let R;
      let T = p?.node ?? null;
      let M = combine(
        [w, k],
        () => {
          let g = w.get();
          let b = k.get();
          if (g.availability !== "ok" || b.availability !== "ok") {
            T = null;
            return {
              ...loadingResource(g.availability !== "ok" ? g.availability : b.availability),
              error: h ?? g.error ?? b.error,
            };
          }
          if (g.data) {
            if (g.data !== C) {
              C = g.data;
              T = g.data.node;
              R = null;
            }
            if (b.data !== R && b.data?.data?.[requiredSid]) {
              T = mergeNode(T, b.data.data[requiredSid]);
              R = b.data;
            }
            return {
              ...g,
              freshness: b.freshness,
              error: b.error ?? g.error,
              data: {
                node: T,
                timestamp: b.data?.timestamp || g.receivedAt || Date.now() / 1000,
              },
            };
          }
          return {
            ...g,
            data: null,
          };
        },
        async () => {
          await w.refresh();
        },
      );
      let B = select(M, (g) => g.availability);
      let U = gateByAvailability(networkSource.node(requiredSid), B);
      let j = null;
      let N = null;
      let v = combine(
        [M, config.store, U],
        () => {
          let g = M.get();
          let b = g.data
            ? buildNodeDetail(
                requiredSid,
                g.data.node,
                {
                  ...modelOptions(),
                  nowSec: g.data.timestamp,
                  detailAvailability: g.availability,
                  network: U.get().data,
                },
                config.store.get().home.speedUnit,
              )
            : null;
          if (b) {
            j = principalMount(j, b);
          }
          if (b?.view.online) {
            N = b.principalDisk?.mountId ?? null;
          }
          if (g.availability !== "ok") {
            j = null;
            N = null;
          }
          return {
            ...g,
            data: b,
          };
        },
        M.refresh,
      );
      let S = gateByAvailability(
        M,
        select(config.store, (g) => {
          if (g.home.assetPreview.visible) {
            return "ok";
          }
          return "denied";
        }),
      );
      let I = select(S, (g) => g.availability);
      let D = createResource({
        gate: I,
        interval: 60000,
        load: async (g) => {
          let b = S.get().data ? S.get() : await S.refresh();
          if (!b.data || b.error) {
            throw (
              b.error ?? {
                code: "INVALID_DATA",
                message: "",
              }
            );
          }
          let node = b.data.node;
          let K = node.data?.billing;
          let Z = K?.currency?.trim().toUpperCase() ?? "CNY";
          let he = Z !== "CNY" && !K?.manualRateCNY ? await e.rates([Z]).refresh(g) : null;
          if (g.aborted) {
            throw {
              code: "ABORTED",
              message: "",
            };
          }
          return buildBilling(
            K,
            node.expire_time,
            Z === "CNY" ? 1 : (K?.manualRateCNY ?? (he?.error ? null : (he?.data?.[Z] ?? null))),
            Date.now() / 1000,
          );
        },
      });
      let O = createResource({
        gate: B,
        interval: 60000,
        load: async (g) => {
          let b = await config_request(`/stats/${d}/traffic?includeToday=1`, {
            signal: g,
          });
          if (!b?.monthly || !b.period) {
            throw {
              code: "INVALID_DATA",
              message: "",
            };
          }
          return b;
        },
      });
      let A = new URL(location.href).searchParams.get("view");
      let L = createStore(A === "monthly" || A === "period" ? A : null);
      let _ = Object.assign(
        combine(
          [M, O, L],
          () => {
            let g = O.get();
            let b = M.get();
            return {
              ...g,
              availability: b.availability !== "ok" ? b.availability : g.availability,
              data:
                g.data && b.data && b.availability === "ok"
                  ? buildTraffic(
                      b.data.node,
                      {
                        data: g.data,
                      },
                      L.get(),
                      Date.now() / 1000,
                    )
                  : null,
            };
          },
          O.refresh,
        ),
        {
          setView(g) {
            if (g !== "monthly" && g !== "period") {
              return;
            }
            L.set(g);
            let b = new URL(location.href);
            if (g === "period") {
              b.searchParams.set("view", g);
            } else {
              b.searchParams.delete("view");
            }
            history.replaceState(history.state, "", b.pathname + b.search + b.hash);
          },
        },
      );
      let E = createRefCache();
      let G = createRefCache();
      let Q = (g) =>
        E(g, () =>
          createResource({
            gate: B,
            freshFor: 60,
            load: async (b) => {
              let V = await config_request(
                `/api/stats/${d}/bandwidth/history?range=${encodeURIComponent(g)}&fields=cpu,mem,swap,ibw,obw`,
                {
                  signal: b,
                },
              );
              if (!Array.isArray(V?.timestamps)) {
                throw {
                  code: "INVALID_DATA",
                  message: "",
                };
              }
              return V;
            },
          }),
        );
      let Y = [];
      let Se;
      let Re = derived(M, (g) => {
        if (g !== Se) {
          Se = g;
          let b = liveSample(g.node, g.timestamp);
          if (b) {
            Y = appendPoint(Y, b, 600000);
          }
        }
        return Y;
      });
      let Be = createRefCache();
      let $e = createRefCache();
      let ye = createIpInfo(
        requiredSid,
        config,
        select(w, (g) => g.availability),
        () => v.get().data?.view.region.code ?? e.homeView(requiredSid).data?.region.code ?? null,
      );
      let x = createNodeStore(requiredSid, config);
      o = {
        view: l(
          "view",
          combine(
            [v],
            () => {
              let g = v.get();
              if (g.data) {
                return {
                  ...g,
                  data: g.data.view,
                };
              }
              if (g.availability !== "ok") {
                return {
                  ...g,
                  data: null,
                };
              }
              let b = e.homeView(requiredSid);
              return {
                ...g,
                data: b.data,
                receivedAt: b.receivedAt,
                freshness: g.error ? "stale" : b.freshness,
              };
            },
            v.refresh,
          ),
        ),
        detail: l("detail", v),
        network: l(
          "network",
          combine(
            [M, U],
            () => {
              if (M.get().availability !== "ok") {
                return loadingResource(M.get().availability);
              }
              return U.get();
            },
            U.refresh,
          ),
        ),
        value: l("value", D),
        traffic: Object.assign(l("traffic", _), {
          setView: _.setView,
        }),
        history(g, b) {
          return l(
            `history:${g}:${b}`,
            G(`${g}:${b}`, () => {
              let V = Q(g);
              let K = null;
              let Z = [];
              return combine(
                g === "10min" ? [V, Re] : [V],
                () => {
                  let he = V.get();
                  if (he.data !== K) {
                    K = he.data;
                    Z = K ? statHistoryPoints(K) : [];
                  }
                  let mt = g === "10min" ? mergeByTime(Z, Re.get().data ?? [], 600000) : Z;
                  return {
                    ...he,
                    data: he.data
                      ? loadWindow(
                          mt,
                          g,
                          b,
                          Math.max(
                            he.receivedAt ?? 0,
                            g === "10min" ? (M.get().data?.timestamp ?? 0) : 0,
                            (mt.at(-1)?.time ?? 0) / 1000,
                          ),
                          g === "10min" ? (M.get().data?.node.sampleIntervalMs ?? null) : null,
                        )
                      : null,
                  };
                },
                V.refresh,
              );
            }),
          );
        },
        trafficHistory(g) {
          return l(
            `traffic:${g}`,
            $e(g, () => derived(O, (b) => trafficBuckets(b, g, "ok"))),
          );
        },
        diskHistory(g) {
          return l(
            `disk:${g}`,
            Be(g, () => {
              let b = createResource({
                gate: B,
                freshFor: 60,
                load: async (V) => {
                  let K = await config_request(`/stats/${d}/disk-history?range=${encodeURIComponent(g)}`, {
                    signal: V,
                  });
                  if (!Array.isArray(K?.series)) {
                    throw {
                      code: "INVALID_DATA",
                      message: "",
                    };
                  }
                  return K;
                },
              });
              return combine(
                [b, v],
                () => ({
                  ...b.get(),
                  data: b.get().data ? diskHistory(b.get().data, j, N) : null,
                }),
                b.refresh,
              );
            }),
          );
        },
        networkQuality: {
          targets: l("network-quality:targets", x.targets),
          history(g) {
            return l(`network-quality:${stableKey(g)}`, x.history(g));
          },
        },
        ipInfo: l("ipInfo", ye.ipInfo),
        streamingUnlock: Object.assign(l("streamingUnlock", ye.streamingUnlock), {
          query: (g) => l(`streaming-query:${stableKey(g)}`, ye.streamingUnlock.query(g)),
        }),
      };
      for (let g of a) {
        weakMap.set(g, o);
      }
      a.length = 0;
      return o;
    });
}
function experimentalApi() {
  return {
    experimental: {
      routeMonitor: (e) => ({
        availability: "unsupported",
        contract: null,
      }),
    },
  };
}
function createBillingStore() {
  let map = new Map();
  let store = createStore({
    state: "idle",
    since: Date.now() / 1000,
    lastReceivedAt: null,
    paused: true,
  });
  let r = (n = false) => {
    let s = store.get();
    let i = [...map.values()];
    let a =
      ["live", "fallback-http", "connecting", "reconnecting", "offline"].find((m) => i.includes(m)) ?? "idle";
    let l = s.lastReceivedAt === null && (a === "reconnecting" || a === "offline") ? "connecting" : a;
    let u = Date.now() / 1000;
    let paused = !map.size;
    if (!(l === s.state && paused === s.paused && !n)) {
      store.set({
        state: l,
        since: l === s.state ? s.since : u,
        lastReceivedAt: n ? u : s.lastReceivedAt,
        paused,
      });
    }
  };
  return {
    store,
    transport() {
      let n = {};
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
const ROUTE_RANGES = ["1h", "6h", "24h", "7d", "30d"];
const { ratio, minMs } = SPIKE_RULE;
function medianOf(e) {
  if (!e.length) {
    return null;
  }
  let t = [...e].sort((s, n) => s - n);
  return t[Math.floor(t.length / 2)];
}
function targetSeries(e, targets, r) {
  let map = new Map();
  for (let o of targetLines(e, targets)) {
    if (r.cells.has(o.ti)) {
      map.set(o.ti, {
        lat: o.lat,
        loss: o.loss,
        ...(o.retrans
          ? {
              retrans: o.retrans,
            }
          : {}),
        ...(o.skip
          ? {
              skip: o.skip,
            }
          : {}),
        usual: medianOf(numbersOnly(o.lat)),
      });
    }
  }
  return map;
}
const isLatencySpike = (lat, usual) =>
  usual !== null && typeof lat === "number" && lat > usual * ratio && lat - usual >= minMs;
function lossBands(e, t) {
  let { warning, critical } = Severity.THRESHOLDS.packetLossPct;
  let o = e.step * 1000;
  let i = [];
  let a = null;
  e.t.forEach((u, r) => {
    for (let [l, f] of t) {
      let c = f.loss[r];
      let lat = f.lat[r];
      let p = typeof c === "number" && c >= warning;
      let E = !p && isLatencySpike(lat, f.usual);
      if (!(!p && !E)) {
        if (!a || r - a.last > 2) {
          a = {
            first: r,
            last: r,
            tis: new Set(),
            worstLoss: null,
            spike: null,
          };
          i.push(a);
        }
        a.last = r;
        a.tis.add(l);
        if (p) {
          a.worstLoss = Math.max(a.worstLoss ?? 0, c);
        } else if (!a.spike || lat - f.usual > a.spike.lat - a.spike.usual) {
          a.spike = {
            ti: l,
            lat,
            usual: f.usual,
          };
        }
      }
    }
  });
  return i
    .map((u) => ({
      from: e.t[u.first] * 1000,
      to: e.t[u.last] * 1000 + o,
      tis: [...u.tis].sort((r, l) => r - l),
      level: u.worstLoss !== null ? (u.worstLoss >= critical ? "crit" : "warn") : "spike",
      worstLoss: u.worstLoss,
      spike: u.worstLoss !== null ? null : u.spike,
    }))
    .reverse();
}
function emptySlots(e, t) {
  return Array.from(
    {
      length: t,
    },
    (r, n) => average(numbersOnly(e.map((o) => o[n]))),
  );
}
function parseSeries(e, t) {
  if (!(e.step > 0) || !Number.isFinite(e.step)) {
    throw {
      code: "INVALID_DATA",
      message: "",
    };
  }
  let e_start = e.start;
  let e_end = e.end;
  let o = Math.max(0, Math.ceil((e_end - e_start) / e.step));
  if (!Number.isFinite(o) || o > 100000) {
    throw {
      code: "INVALID_DATA",
      message: "",
    };
  }
  let i = Array.from(
    {
      length: o,
    },
    (p, y) => (e_start + y * e.step) * 1000,
  );
  let a = new Map(e.t.map((p, y) => [p, y]));
  let l = (p, y = false) =>
    i.map((w) => {
      let P = a.get(w / 1000);
      let k = P === undefined ? null : (p?.[P] ?? null);
      if (typeof k === "number" && Number.isFinite(k)) {
        if (y) {
          return Math.max(0, Math.min(100, k));
        }
        return k;
      }
      return null;
    });
  let u = new Map(t.targets.map((p) => [p.id, p]));
  let lines = e.lines
    .filter((p) => u.has(p.id))
    .map((p) => ({
      targetId: p.id,
      latencyMs: l(p.lat),
      lossPct: l(p.loss, true),
      minLatencyMs: p.min ? l(p.min) : null,
      maxLatencyMs: p.max ? l(p.max) : null,
      lossPeakPct: l(p.lossPeak, true),
      retransPct: p.retrans ? l(p.retrans, true) : null,
      peakLossPct: p.peakLoss == null ? null : Math.min(100, Math.max(0, p.peakLoss)),
      lastLossAt: p.lastLossAt ?? null,
    }));
  let ispLines = [...new Set(t.targets.map((p) => p.isp))].flatMap((p) => {
    let y = lines.filter((k) => u.get(k.targetId)?.isp === p);
    if (!y.length) {
      return [];
    }
    let w = (k) =>
      emptySlots(
        y.map((C) => C[k] ?? []),
        i.length,
      );
    let P = (k) => {
      let C = numbersOnly(k);
      if (C.length) {
        return Math.max(...C);
      }
      return null;
    };
    return [
      {
        targetId: `isp:${p}`,
        isp: ispLabel(p),
        targetIds: y.map((k) => k.targetId),
        latencyMs: w("latencyMs"),
        lossPct: w("lossPct"),
        minLatencyMs: y.some((k) => k.minLatencyMs) ? w("minLatencyMs") : null,
        maxLatencyMs: y.some((k) => k.maxLatencyMs) ? w("maxLatencyMs") : null,
        lossPeakPct: i.map((k, C) => P(y.map((R) => R.lossPeakPct[C] ?? null))),
        retransPct: y.some((k) => k.retransPct)
          ? i.map((k, C) => P(y.map((R) => R.retransPct?.[C] ?? null)))
          : null,
        peakLossPct: P(y.map((k) => k.peakLossPct)),
        lastLossAt: P(y.map((k) => k.lastLossAt)),
      },
    ];
  });
  let d = t.byId.get(e.sid);
  let incidents = [...(d ? targetSeries(e, t.targets, d) : new Map())]
    .flatMap(([p, y]) =>
      lossBands(e, new Map([[p, y]])).flatMap((w) => {
        let P = t.targets[p];
        if (!P) {
          return [];
        }
        let k = e.t.flatMap((T, M) => {
          if (T * 1000 >= w.from && T * 1000 < w.to) {
            return [M];
          }
          return [];
        });
        let C = numbersOnly(k.map((T) => y.lat[T]));
        let R = k.length > 0 && k.every((T) => y.lat[T] === null && y.loss[T] === 100);
        return [
          {
            startAt: w.from / 1000,
            endAt: w.to / 1000,
            kind: R ? "unresponsive" : w.level === "spike" ? "latency-spike" : "loss",
            targetId: P.id,
            worstLossPct: w.worstLoss === null ? null : Math.min(100, w.worstLoss),
            baselineMs: y.usual,
            maxLatencyMs: C.length ? Math.max(...C) : null,
          },
        ];
      }),
    )
    .sort((p, y) => y.startAt - p.startAt);
  return {
    sid: e.sid,
    range: e.range,
    startAt: e_start,
    endAt: e_end,
    step: e.step,
    t: i,
    lines,
    ispLines,
    incidents,
  };
}
const hasReading = (e) => !!e && (e.avg !== null || e.loss !== null);
function buildBoardModel(
  e,
  t,
  r,
  n,
  o = {
    key: "score",
    asc: false,
  },
) {
  return e.nodes
    .filter((c) => c.cells.has(t))
    .map((c) => ({
      node: c,
      r: cellValue(c, t, r, n),
    }))
    .sort((c, l) => {
      let i = Number(hasReading(l.r)) - Number(hasReading(c.r));
      if (i) {
        return i;
      }
      if (!hasReading(c.r)) {
        return c.node.order - l.node.order;
      }
      let d = (g) => {
        if (o.key === "score") {
          return cellScore(g);
        }
        if (o.key === "avg" && isAllLost(g)) {
          return Infinity;
        }
        return g?.[o.key] ?? null;
      };
      let u = d(c.r);
      let v = d(l.r);
      if (u === null || v === null) {
        return +(u === null) - +(v === null) || c.node.order - l.node.order;
      }
      return (
        (o.key === "score" ? Number(isAllLost(l.r)) - Number(isAllLost(c.r)) : 0) ||
        (u === v ? 0 : (u < v ? -1 : 1) * (o.asc ? 1 : -1)) ||
        c.node.order - l.node.order
      );
    });
}
function pickTargets(e, t, r, flag) {
  let o = t.flatMap((u) => {
    if (e.byId.get(u)) {
      return [e.byId.get(u)];
    }
    return [];
  });
  let { common, wins } = winCounts(
    o,
    e.targets.map((u, s) => s),
    {
      kind: "all",
    },
    null,
  );
  let l = [...o].sort((u, s) => (wins.get(s.id) ?? 0) - (wins.get(u.id) ?? 0));
  return {
    startAt: e.board.start,
    endAt: e.board.end,
    commonTargets: common.map((u) => targetInfo(e.targets[u], u)),
    nodes: l.map((u) => ({
      node: summarizeTargets(
        u,
        e,
        {
          kind: "all",
        },
        null,
        flag,
      ),
      wins: wins.get(u.id) ?? 0,
      series: r[u.id],
    })),
  };
}
function targetSeriesOf(e, t, r) {
  let n = e.targets.findIndex((a) => a.id === t);
  if (n < 0) {
    throw {
      code: "NOT_FOUND",
      message: "",
    };
  }
  let o = buildBoardModel(
    e,
    n,
    {
      kind: "all",
    },
    null,
  );
  let i = o.filter(({ r }) => hasReading(r));
  return {
    startAt: e.board.start,
    endAt: e.board.end,
    target: targetInfo(e.targets[n], n),
    median: cellReading({
      avg: median(i.map(({ r }) => r.avg)),
      loss: median(i.map(({ r }) => r.loss)),
      jit: median(i.map(({ r }) => r.jit)),
      max: median(i.map(({ r }) => r.max)),
    }),
    nodes: o.map(({ node, r: cell }) => ({
      sid: node.id,
      name: node.name,
      reading: cellReading(cell),
      series: r[node.id],
    })),
  };
}
const NODES_OVERVIEW_PATH = "/api/network-quality/nodes-overview";
function createOverviewLoader(request, t) {
  let r = [];
  let set = new Set();
  let o = () => ({
    code: "ABORTED",
    message: "",
  });
  function i() {
    for (
      r = r.filter((a) => {
        if (a.signal.aborted) {
          a.reject(o());
          return false;
        }
        return true;
      });
      set.size < 2 && r.length;
    ) {
      let a = r[0];
      let l = r.filter((d) => d.range === a.range && d.end === a.end).slice(0, 12);
      let u = new Set(l);
      r = r.filter((d) => !u.has(d));
      let s = new AbortController();
      set.add(s);
      let m = () => {
        if (l.every((d) => d.signal.aborted)) {
          s.abort();
        }
      };
      for (let d of l) {
        d.signal.addEventListener("abort", m);
      }
      let c = new URLSearchParams({
        view: "series",
        timeRange: a.range,
        end: String(a.end),
        fields: "range",
        sids: [...new Set(l.map((d) => d.sid))].sort().join(","),
      });
      request(`${NODES_OVERVIEW_PATH}?${c}`, {
        signal: s.signal,
      })
        .then((d) => {
          if (!Array.isArray(d?.nodes) || !Array.isArray(d.t) || d.end !== a.end || d.range !== a.range) {
            throw {
              code: "INVALID_DATA",
              message: "",
            };
          }
          let f = new Map(d.nodes.map((h) => [h.sid, h]));
          for (let h of l) {
            let p = f.get(h.sid);
            if (h.signal.aborted) {
              h.reject(o());
            } else if (!p || !Array.isArray(p.lines)) {
              h.reject({
                code: "PARTIAL_FAILURE",
                message: "",
              });
            } else {
              h.resolve({
                v: d.v,
                range: d.range,
                sid: p.sid,
                lines: p.lines,
                step: d.step,
                start: d.start,
                end: d.end,
                t: d.t,
              });
            }
          }
        })
        .catch((d) => {
          t?.(d, a.range);
          for (let f of l) {
            f.reject(d);
          }
        })
        .finally(() => {
          for (let d of l) {
            d.signal.removeEventListener("abort", m);
          }
          set.delete(s);
          i();
        });
    }
  }
  return (a, range, end, s) =>
    new Promise((resolve, reject) => {
      if (s.aborted) {
        reject(o());
        return;
      }
      let d = {
        sid: a,
        range,
        end,
        signal: s,
        resolve,
        reject,
      };
      r.push(d);
      let f = () => {
        let p = r.indexOf(d);
        if (p >= 0) {
          r.splice(p, 1);
          reject(o());
        }
      };
      s.addEventListener("abort", f, {
        once: true,
      });
      let h = () => s.removeEventListener("abort", f);
      d.resolve = (p) => {
        h();
        resolve(p);
      };
      d.reject = (p) => {
        h();
        reject(p);
      };
      queueMicrotask(i);
    });
}
function createNetworkQuality(config) {
  let t = readJsonScript("ds-page-data");
  let r = t?.path === "/network-quality" ? t.data : null;
  let n = createStore(
    r?.rangeDenied
      ? {
          [r.range]: "TIME_RANGE_EXCEEDED",
        }
      : {},
  );
  let o = createStore(null);
  let i = select(config.store, (A) => {
    if (A.pageAccess["network-quality"].availability !== "ok") {
      return A.pageAccess["network-quality"].availability;
    }
    return A.networkQuality.availability;
  });
  let a = () => {
    let A = o.get()?.availability ?? i.get();
    let L =
      o.get()?.reason ??
      config.store.get().pageAccess["network-quality"].reason ??
      config.store.get().networkQuality.reason ??
      "UNSUPPORTED";
    return {
      available: ROUTE_RANGES.filter((_) => A === "ok" && !n.get()[_]),
      denied: ROUTE_RANGES.flatMap((_) => {
        if (A !== "ok" || n.get()[_]) {
          return [
            {
              range: _,
              availability: A !== "ok" ? A : "denied",
              reason: n.get()[_] ?? L,
            },
          ];
        }
        return [];
      }),
    };
  };
  let ranges = select(
    combine(
      [config.store, n, o],
      () => readyResource(a()),
      async () => {},
    ),
    (A) => A.data,
  );
  let u = (A) => select(ranges, (L) => L.denied.find((_) => _.range === A)?.availability ?? "ok");
  let s = (A, L) => {
    let _ = toSdkError(A);
    if (_.code === "TIME_RANGE_EXCEEDED") {
      n.set({
        ...n.get(),
        [L]: _.code,
      });
    } else if (["NAV_ADMIN_ONLY", "DENIED", "FEATURE_LOCKED"].includes(_.code)) {
      o.set({
        availability: _.code === "FEATURE_LOCKED" ? "unsupported" : "denied",
        reason: _.code,
      });
    }
  };
  let m = async (A, L, _) => {
    try {
      return await config.request(A, {
        signal: _,
      });
    } catch (error) {
      s(error, L);
      throw toSdkError(error);
    }
  };
  let weakMap = new WeakMap();
  let d = (A) => {
    let L = weakMap.get(A);
    if (!L) {
      L = parseBoard(A);
      weakMap.set(A, L);
    }
    return L;
  };
  let map = new Map();
  let h = (A) => {
    map.set(`${A.range}:${A.end}`, new WeakRef(A));
    if (map.size > 30) {
      map.delete(map.keys().next().value);
    }
    return A;
  };
  if (r?.board) {
    h(r.board);
  }
  let p = createRefCache();
  let y = createRefCache();
  let w = createRefCache();
  let P = createRefCache();
  let k = createRefCache();
  let C = createRefCache();
  let R = createRefCache();
  let T = createRefCache();
  let M = createRefCache();
  let B = createOverviewLoader(config.request, s);
  let U = (A) => ROUTE_RANGES.includes(A);
  let j = (A) => {
    switch (A) {
      case "7d":
        return 28;
      case "30d":
        return 30;
      default:
        return HOURS;
    }
  };
  let N = (A, L) =>
    p(stableKey([A, L]), () => {
      if (!U(A) || (L !== undefined && (!Number.isInteger(L) || L < 0))) {
        return readyWithError("INVALID_QUERY");
      }
      let _ = L === undefined ? (r?.board?.range === A ? r.board : undefined) : map.get(`${A}:${L}`)?.deref();
      if (L !== undefined && !_) {
        return readyWithError("BOARD_WINDOW_UNSUPPORTED", "unsupported");
      }
      let E = createResource({
        initial: _ ? readyResource(_) : undefined,
        gate: u(A),
        freshFor: 60,
        interval: L === undefined ? 60000 : undefined,
        load: async (G) => {
          if (L !== undefined) {
            return _;
          }
          let Q = await m(`/api/network-quality/nodes-overview?view=board&timeRange=${A}`, A, G);
          if (
            Q?.v !== 1 ||
            !Array.isArray(Q.nodes) ||
            !Array.isArray(Q.targets) ||
            Q.range !== A ||
            !(Q.slotSec > 0)
          ) {
            throw {
              code: "INVALID_DATA",
              message: "",
            };
          }
          return h(Q);
        },
      });
      return combine(
        [E, ranges],
        () => {
          let G = E.get();
          let Q = ranges.get().denied.find((Y) => Y.range === A);
          if (Q) {
            return {
              ...G,
              data: null,
              phase: "ready",
              availability: Q.availability,
              error: {
                code: Q.reason,
                message: "",
              },
            };
          }
          return G;
        },
        E.refresh,
      );
    });
  let v = (A) =>
    w(`${A.range}:${A.end}`, () =>
      createResource({
        gate: u(A.range),
        freshFor: 60,
        load: async (L) => {
          let _ = await m(
            `/api/network-quality/nodes-overview?view=slots&timeRange=${A.range}&end=${A.end}`,
            A.range,
            L,
          );
          if (!Array.isArray(_?.nodes) || _.end !== A.end || !sameBoardWindow(_, A)) {
            throw {
              code: "WINDOW_MISMATCH",
              message: "",
            };
          }
          return _;
        },
      }),
    );
  let S = (A, L) =>
    k(stableKey([A, L.range, L.end, "range"]), () => {
      if (d(L).byId.has(A)) {
        return createResource({
          gate: u(L.range),
          freshFor: 60,
          load: async (_) => {
            let E = await B(A, L.range, L.end, _);
            if (E.start !== L.start) {
              throw {
                code: "WINDOW_MISMATCH",
                message: "",
              };
            }
            return parseSeries(E, d(L));
          },
        });
      }
      return readyWithError("NOT_FOUND", "denied");
    });
  let I = (A, L, _) => {
    let E = L.map((G) => S(G, A));
    return combine(
      E,
      () => readyResource(_(Object.fromEntries(L.map((G, Q) => [G, E[Q].get()])))),
      async () => {
        await Promise.all(E.map((G) => G.refresh()));
      },
    );
  };
  let api = {
    ranges,
    board(A, L) {
      return y(stableKey([A, L]), () => derived(N(A, L), (_) => buildBoard(d(_), siteAssets.flag)));
    },
    slots(A, L) {
      return P(stableKey([A, L]), () => createPoller(N(A, L), (_) => derived(v(_), (E) => mergeBoard(E, _))));
    },
    series(A, L, _) {
      return C(stableKey([A, L, _]), () => createPoller(N(L, _), (E) => S(A, E)));
    },
    query(A, L) {
      let _ = {
        ...L,
        sids: L.sids ? [...new Set(L.sids)].sort() : undefined,
      };
      return R(stableKey([A, _]), () => {
        let __mode = _.mode;
        if (
          __mode?.kind === "slot" &&
          (!Number.isInteger(__mode.index) || __mode.index < 0 || __mode.index >= j(A))
        ) {
          return readyWithError("INVALID_QUERY");
        }
        return createPoller(
          N(A, __mode?.kind === "slot" ? __mode.endAt : undefined),
          (G) => {
            if (__mode?.kind === "slot" && __mode.index >= slotCount(G)) {
              return readyWithError("INVALID_QUERY");
            }
            if (__mode?.kind === "peak" && G.peakSupported === false) {
              return readyWithError("PEAK_UNSUPPORTED", "unsupported");
            }
            let Q = (Y) =>
              buildBoardView(
                d(G),
                _,
                Y ? sameBoardWindow(Y, G) : null,
                siteAssets.flag,
                config.store.get().networkQuality.defaultNodeScope,
              );
            if (__mode?.kind === "slot") {
              return derived(v(G), Q);
            }
            return {
              ...createStore(readyResource(Q(null))),
              refresh: async () => readyResource(Q(null)),
            };
          },
          __mode?.kind !== "slot",
        );
      });
    },
    compare(A, L, _) {
      let E = [...new Set(A)];
      return T(stableKey([E, L, _]), () => {
        if (!E.length || E.length > 6) {
          return readyWithError("INVALID_QUERY");
        }
        return createPoller(N(L, _), (G) => {
          if (E.some((Q) => !d(G).byId.has(Q))) {
            return readyWithError("NOT_FOUND", "denied");
          }
          return I(G, E, (Q) => pickTargets(d(G), E, Q, siteAssets.flag));
        });
      });
    },
    target(A, L, _) {
      return M(stableKey([A, L, _]), () =>
        createPoller(N(L, _), (E) => {
          let G = E.targets.findIndex((Y) => Y.id === A);
          if (G < 0) {
            return readyWithError("NOT_FOUND", "denied");
          }
          let Q = d(E)
            .nodes.filter((Y) => Y.cells.has(G))
            .map((Y) => Y.id);
          return I(E, Q, (Y) => targetSeriesOf(d(E), A, Y));
        }),
      );
    },
  };
  let feature = select(
    combine(
      [config.store, o],
      () =>
        readyResource(
          o.get() ?? {
            availability: i.get(),
            reason:
              config.store.get().pageAccess["network-quality"].reason ??
              config.store.get().networkQuality.reason,
          },
        ),
      async () => {},
    ),
    (A) => A.data,
  );
  return {
    api,
    feature,
  };
}
const REFRESH_MS = 300000;
function createHomeApi(config, { networkIsp = false, networkIspProbe = false } = {}) {
  let e_request = config.request;
  let o = readJsonScript("ds-host");
  let channel =
    statsChannelProvider ??
    (o?.v === 1 && o.kind === "showcase" && o.ws.startsWith("/__shadow/")
      ? createStatsSocket(o.ws, {
          idleCloseMs: 0,
        })
      : undefined);
  let connections = createBillingStore();
  let a_store = connections.store;
  let preferences = createPreferences(config);
  let s = select(config.store, (F) => F.pageAccess.home.availability);
  let m = select(config.store, () => "ok");
  let networkSource = createNetworkStore(e_request, m, {
    isp: networkIsp,
    probeIsp: networkIspProbe,
  });
  let d = readJsonScript("ds-page-data");
  let initial = readJsonScript("ds-snapshot") ?? (d?.path === "/" ? d.data : null);
  let homeFrame = createStream({
    initial,
    gate: s,
    wsPath: "/ws/stats?view=home",
    channel,
    ...connections.transport(),
    onEvent: (F) => {
      if (F.type === "plugins_change") {
        config.updatePlugins(F.data);
      }
    },
    load: (F) =>
      e_request("/api/allnode_status?view=home", {
        signal: F,
      }),
  });
  let p = createResource({
    freshFor: 30,
    load: async (F) => {
      let W = await e_request("/api/groups", {
        signal: F,
      });
      if (!Array.isArray(W)) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      return orderGroups(W);
    },
  });
  let y = () => p.get().data ?? groupsFromNodes(homeFrame.get().data?.data ?? {});
  let w = loadingResource(m.get());
  let P;
  let k;
  let C;
  let R = [];
  let T = "";
  function M() {
    let F = homeFrame.get();
    let W = networkSource.values.get();
    if (F !== C) {
      C = F;
      R = Object.keys(F.data?.data ?? {});
      T = `${F.availability}|${F.data ? R.join("|") : `${F.phase}:${F.error?.code}`}`;
    }
    let J = R;
    let ie = T;
    let pe = m.get();
    let ce = pe !== "ok" ? pe : F.availability;
    if (ie !== P || W !== k || w.availability !== ce) {
      P = ie;
      k = W;
      if (ce !== "ok") {
        w = loadingResource(ce);
      } else if (!F.data) {
        w = {
          ...F,
          data: null,
        };
      } else {
        let Me = Object.create(null);
        for (let ge of J) {
          let Pe = W[ge];
          Me[ge] =
            Pe?.data ??
            networkReadingFor(
              Pe?.availability ?? "ok",
              Pe?.error ?? null,
              F.data.timestamp ?? Date.now() / 1000,
              networkSource.isp,
            );
        }
        let ke = J.every((ge) => W[ge]?.phase === "ready");
        let Ke = J.some((ge) => W[ge]?.error || (W[ge] && W[ge].availability !== "ok"));
        let Qe = J.length
          ? J.reduce((acc, item) => Math.max(acc, W[item]?.receivedAt ?? 0), 0) || null
          : F.receivedAt;
        w = {
          ...readyResource(Me),
          receivedAt: Qe,
          phase: ke ? "ready" : "loading",
          freshness: ke && !Ke ? "live" : "stale",
          error: Ke
            ? {
                code: "PARTIAL_FAILURE",
                message: "",
              }
            : null,
        };
      }
    }
    return w;
  }
  let B = createStore(M(), {
    start({ emit }) {
      let map = new Map();
      let J = () => {
        let Me = new Set(Object.keys(homeFrame.get().data?.data ?? {}));
        for (let [ke, Ke] of map) {
          if (!Me.has(ke)) {
            map.delete(ke);
            Ke();
          }
        }
        for (let ke of Me) {
          if (!map.has(ke)) {
            map.set(ke, networkSource.retain(ke));
          }
        }
        emit(M());
      };
      let ie = homeFrame.subscribe(J);
      let pe = networkSource.values.subscribe(() => emit(M()));
      let ce = m.subscribe(() => emit(M()));
      return () => {
        ie();
        pe();
        ce();
        for (let Me of map.values()) {
          Me();
        }
      };
    },
  });
  let network = {
    get: M,
    subscribe(F) {
      B.set(M());
      return B.subscribe(F);
    },
    async refresh() {
      if (!homeFrame.get().data) {
        await homeFrame.refresh();
      }
      let F = B.subscribe(() => {});
      try {
        await networkSource.refresh();
        return M();
      } finally {
        F();
      }
    },
  };
  let assets = {
    flag: siteAssets.flag,
    os: (F) => `/img/os-logos/streamline/${F}.svg`,
  };
  let N = createNodeViewCache();
  let modelOptions = () => ({
    groups: y(),
    assets,
    showRegularTags: config.store.get().home.tagsVisible,
    enabled: {
      latency: config.store.get().home.fields.latency,
      loss: config.store.get().home.fields.packetLoss,
    },
  });
  let S = null;
  let I = false;
  let D = [];
  let O;
  let A;
  let L = null;
  let _;
  let E;
  let G;
  let Q = () => {
    if (S && (S.added.length || S.changed.length || S.removed.length)) {
      S = {
        ...S,
        added: [],
        changed: [],
        removed: [],
      };
    }
    return S;
  };
  let nodeData = combine(
    [homeFrame, config.store, p, network],
    () => {
      let F = homeFrame.get();
      let error = p.get().error;
      let J = error
        ? {
            ...F,
            error: F.error ?? error,
            freshness: "stale",
          }
        : F;
      let J_data = J.data;
      if (!J_data) {
        return {
          ...J,
          data: null,
        };
      }
      if (J_data === L && _ === config.store.get() && E === p.get().data && G === network.get().data && S) {
        let de = O === F && A === J.error ? S : Q();
        O = F;
        A = J.error;
        return {
          ...J,
          data: de,
        };
      }
      let pe = L === J_data;
      O = F;
      A = J.error;
      L = J_data;
      _ = config.store.get();
      E = p.get().data;
      G = network.get().data;
      let ce = J_data.timestamp || Date.now() / 1000;
      let data = network.get().data;
      let ke = {
        ...modelOptions(),
        nowSec: ce,
        detailAvailability: config.store.get().pageAccess.node.availability,
        network: undefined,
      };
      let Ke = J_data.data ?? {};
      let Qe = Object.keys(Ke);
      let bySid = Object.create(null);
      let changed = [];
      let Le = [];
      let qe = false;
      for (let de of Qe) {
        ke.network = data?.[de];
        ke.detailAvailability =
          config.store.get().viewer.access.kind === "share" && config.store.get().viewer.access.sid === de
            ? "ok"
            : config.store.get().pageAccess.node.availability;
        let _e = N.project(de, Ke[de], ke);
        let Xe = S?.bySid[de];
        bySid[de] =
          Xe &&
          Xe.cpu.usage === _e.cpu.usage &&
          Xe.net.inSpeed === _e.net.inSpeed &&
          Xe.net.outSpeed === _e.net.outSpeed &&
          shallowEqual(Xe, _e)
            ? Xe
            : _e;
        if (bySid[de] !== Xe) {
          changed.push(de);
        }
        if (!Xe) {
          Le.push(de);
        }
        if (Xe?.online !== _e.online) {
          qe = true;
        }
      }
      let removed =
        S && !Le.length && S.list.length === Qe.length
          ? []
          : Object.keys(S?.bySid ?? {}).filter((de) => !bySid[de]);
      if (removed.length) {
        N.retain(new Set(Qe));
      }
      let ir = !S || Le.length > 0 || removed.length > 0;
      if (ir) {
        D = (S ? D : (J_data.order ?? Qe)).filter((_e) => bySid[_e]);
        let de = new Set(D);
        for (let _e of Qe) {
          if (!de.has(_e)) {
            D.push(_e);
          }
        }
      }
      let offlineNodesLast = config.store.get().home.offlineNodesLast;
      let list;
      if (ir || qe || offlineNodesLast !== I) {
        list = D.map((de) => bySid[de]);
        if (offlineNodesLast) {
          list.sort((de, _e) => Number(_e.online) - Number(de.online));
        }
      } else {
        list = changed.length ? S.list.map((de) => bySid[de.sid]) : S.list;
      }
      I = offlineNodesLast;
      if (
        S &&
        !changed.length &&
        !removed.length &&
        S.timestamp === ce &&
        S.list.every((de, _e) => de === list[_e])
      ) {
        return {
          ...J,
          data: pe ? S : Q(),
        };
      }
      S = {
        list,
        bySid,
        changed,
        added: Le,
        removed,
        timestamp: ce,
      };
      return {
        ...J,
        data: S,
      };
    },
    async () => {
      await Promise.all([
        homeFrame.refresh(),
        p.get().error || !p.get().data ? p.refresh() : Promise.resolve(),
      ]);
    },
  );
  let Se = createRefCache();
  let Re = createRefCache();
  let Be = {
    ...nodeData,
    sortOptions: sortChoices(),
    subscribe(F) {
      let W = true;
      return nodeData.subscribe((J, ie) => {
        let pe = W;
        W = false;
        if (pe && J.data) {
          let ce = J.data.list.map((Me) => Me.sid);
          F(
            {
              ...J,
              data: {
                ...J.data,
                added: ce,
                changed: [...ce],
                removed: [],
              },
            },
            ie,
          );
        } else {
          F(J, ie);
        }
      });
    },
    query(F) {
      let W = normalizeFilter(F, preferences.homeSort.get(), preferences.homeRealtimeSort.get());
      return Se(stableKey(W), () => {
        let J = createSorter();
        let ie = createStore(0);
        let sorter = createClock(10000);
        let ce = 0;
        let Me;
        let ke;
        let Ke;
        let Qe = null;
        let ge = combine(
          [nodeData, preferences.pinned, network, ie],
          () => {
            let Pe = nodeData.get();
            let Pe_data = Pe.data;
            let pinned = preferences.pinned.get();
            let data = network.get().data;
            if (Pe_data !== Me || pinned !== ke || data !== Ke) {
              Me = Pe_data;
              ke = pinned;
              Ke = data;
              Qe = Pe_data
                ? J(
                    hideTags(
                      homeFrame.get().data?.data ?? {},
                      Pe_data.bySid,
                      config.store.get().home.tagsVisible,
                    ),
                    Pe_data.bySid,
                    W,
                    {
                      nowSec: Pe_data.timestamp,
                      groups: y(),
                      sort: W.sort,
                      offlineLast: config.store.get().home.offlineNodesLast,
                      network: networkSource.raw(),
                      sorter,
                      pinned,
                    },
                  )
                : null;
            }
            return {
              ...Pe,
              data: Qe,
            };
          },
          () => nodeData.refresh(),
        );
        return {
          ...ge,
          subscribe(Pe) {
            if (ce++ === 0) {
              sorter = createClock(10000);
              Me = undefined;
              ie.set(ie.get() + 1);
            }
            let Le = true;
            let qe = () => {
              if (Le) {
                Le = false;
                ce--;
              }
            };
            let Ze = ge.subscribe((ir, Ot) =>
              Pe(ir, () => {
                qe();
                Ot();
              }),
            );
            return () => {
              qe();
              Ze();
            };
          },
        };
      });
    },
    queryOptions(F = {}) {
      return Re(stableKey(F), () =>
        derived(Be.query({}), (W) => ({
          groups: W.groups.filter((J) => matchesSearch(J.name, F.groups ?? "")),
          tags: W.tags.filter((J) => matchesSearch(J.name, F.tags ?? "")),
        })),
      );
    },
  };
  let $e = createSpeedTracker(null);
  let ye;
  let x;
  let g = null;
  let b = combine(
    [nodeData, network],
    () => {
      let F = nodeData.get();
      let F_data = F.data;
      let data = network.get().data;
      if (F_data !== ye || data !== x) {
        ye = F_data;
        x = data;
        g = F_data
          ? summarizeFor(
              homeFrame.get().data?.data ?? {},
              F_data.bySid,
              {
                nowSec: F_data.timestamp,
                groups: y(),
                assets: modelOptions().assets,
                network: networkSource.raw(),
              },
              $e,
              Date.now(),
            )
          : null;
      }
      return {
        ...F,
        data: g,
      };
    },
    () => nodeData.refresh(),
  );
  let V = select(config.store, (F) => {
    if (F.home.assetPreview.visible) {
      return "ok";
    }
    return "denied";
  });
  let K = createRefCache();
  let rates = (F) =>
    K([...new Set(F)].sort().join(","), () =>
      createResource({
        load: async (W) => {
          let J = {};
          let ie = [...new Set(F)].sort();
          for (let pe = 0; pe < ie.length; pe += 20) {
            let ce = await e_request(
              `/api/exchange/cny/table?bases=${encodeURIComponent(ie.slice(pe, pe + 20).join(","))}`,
              {
                signal: W,
              },
            );
            Object.assign(J, ce.rates);
          }
          return J;
        },
      }),
    );
  let he = null;
  let assetPreview = createResource({
    gate: V,
    interval: 60000,
    load: async (F) => {
      let W = await e_request("/api/servers/billing", {
        signal: F,
      });
      if (!Array.isArray(W)) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      if (F.aborted) {
        throw {
          code: "ABORTED",
          message: "",
        };
      }
      let J = currencies(W);
      let ie = [...new Set(J)].sort().join(",");
      let table = {};
      if (he?.key === ie && Date.now() - he.at < REFRESH_MS) {
        table = he.table;
      } else if (J.length) {
        let ce = await rates(J).refresh(F);
        if (!ce.error && ce.data) {
          table = ce.data;
          he = {
            key: ie,
            at: Date.now(),
            table,
          };
        }
      }
      return convertedValue(
        W,
        new Map(Object.entries(table).filter((ce) => ce[1] !== null)),
        Date.now() / 1000,
      );
    },
  });
  return {
    homeFrame,
    connection: a_store,
    nodes: Be,
    overview: b,
    network,
    assetPreview,
    preferences,
    homeQuery: migrateLegacyFilter(Be, preferences),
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
function createThemeApi(options) {
  let {
    internal: { channel, connections, networkSource, rates, modelOptions, nodeData },
    ...rest
  } = createHomeApi(options, {
    networkIsp: true,
  });
  let appearance = createAppearance(options);
  let s = createNetworkQuality(options);
  let m = combine(
    [options.store, options.source, s.feature, appearance],
    () =>
      readyResource({
        config: options.store.get(),
        network: s.feature.get(),
      }),
    async () => {},
  );
  let features = select(m, (h) => {
    let config = h.data.config;
    let y = appearance.get();
    let w = (k) => ({
      availability: k ? "ok" : "disabled",
      reason: null,
    });
    let P = {
      availability: "unsupported",
      reason: null,
    };
    return {
      "asset-preview": {
        availability: config.home.assetPreview.visible ? "ok" : "denied",
        reason: null,
      },
      tags: w(config.home.tagsVisible),
      "ip-info": {
        availability: config.nodePage.ipInfo ? "ok" : "denied",
        reason: null,
      },
      "streaming-unlock": {
        availability: config.nodePage.ipInfo
          ? options.bootstrap()?.plugins?.["streaming-unlock"]
            ? "ok"
            : "unsupported"
          : "denied",
        reason: null,
      },
      "network-quality": h.data.network,
      "service-status": config.pageAccess["service-status"],
      "nodes-overview": w(config.home.nodesEnabled),
      "network-overview": w(config.home.networkEnabled),
      region: w(config.home.region.enabled),
      "region-map": w(config.home.regionMap.enabled),
      "route-monitor": P,
      wallpaper: w(y.wallpaper.enabled),
      glass: w(y.glass.enabled),
      "custom-css": w(!!y.customCss && !y.customCssOff),
      "page-transitions": w(y.pageTransitions),
    };
  });
  let d = createNodeApi({
    config: options,
    modelOptions,
    networkSource,
    channel,
    connection: connections.transport,
    rates,
    homeView(h) {
      let p = nodeData.get();
      return {
        ...p,
        data: p.data?.bySid[h] ?? null,
      };
    },
  });
  return {
    ...rest,
    appearance,
    features,
    node: (h) => d(h),
    ...experimentalApi(),
    networkQuality: s.api,
    serviceStatus: createServiceStatus(options),
  };
}
function shallowEqual(e, t) {
  if (Object.is(e, t)) {
    return true;
  }
  if (!e || !t || typeof e !== "object" || typeof t !== "object") {
    return false;
  }
  let r = Object.keys(e);
  let n = Object.keys(t);
  if (r.length !== n.length) {
    return false;
  }
  return r.every((s) => Object.prototype.hasOwnProperty.call(t, s) && shallowEqual(e[s], t[s]));
}
const ipSignal = {
  datacenter: "数据中心",
  hosting: "数据中心",
  proxy: "代理",
  vpn: "VPN",
  tor: "Tor",
  anonymous: "匿名",
  threat: "威胁 / 受控主机",
  attacker: "攻击记录",
  abuser: "滥用记录",
};
const RISK_LABELS = {
  ok: "未检出",
  no: "已检出",
  unknown: "未确定",
};
const ipSignalState = {
  detected: RISK_LABELS.no,
  "not-detected": RISK_LABELS.ok,
  unknown: RISK_LABELS.unknown,
};
const RISK_GROUPS = [
  {
    summary: "代理识别",
    detail: [ipSignal.vpn, ipSignal.proxy, ipSignal.tor].join(" / "),
    fields: ["isVpn", "isProxy", "isTor"],
  },
  {
    summary: ipSignal.abuser,
    detail: `滥用 / ${ipSignal.attacker}`,
    fields: ["isKnownAbuser", "isKnownAttacker"],
  },
  {
    summary: "威胁记录",
    detail: ipSignal.threat,
    fields: ["isThreat", "isCompromised"],
  },
];
const read = {
  ok: "正常",
  loading: "加载中",
  pending: "等待数据",
  "no-data": "暂无数据",
  error: "读取失败",
  unsupported: "不支持",
};
const LABEL_TABLES = {
  read,
  ipSignal,
  ipSignalState,
  severity: {
    ok: "正常",
    warn: "警告",
    critical: "严重",
    unknown: "未知",
  },
  network: {
    loading: "加载中",
    fresh: "正常",
    partial: "部分可用",
    stale: "未更新",
    "no-data": "无数据",
    "observer-failed": "探测失败",
    "refresh-failed": "刷新失败",
  },
  networkTier: {
    "-1": "无数据",
    0: "优秀",
    1: "良好",
    2: "一般",
    3: "较差",
    4: "严重",
  },
  assetCoverage: {
    complete: "完整",
    partial: "部分",
    unavailable: "不可用",
    empty: "暂无资产",
  },
  risk: {
    low: "低风险",
    medium: "中风险",
    high: "高风险",
    unknown: "未知",
  },
  platform: {
    unlocked: "解锁",
    restricted: "受限",
    blocked: "不可用",
    banned: "封禁",
    failed: "失败",
    unexpected: "结果异常",
    "network-error": "网络错误",
    unsupported: "不支持",
    unknown: "未知",
    error: "检测失败",
  },
  serviceQuality: {
    stable: "正常",
    degraded: "波动",
    critical: "故障",
    "no-data": "无数据",
  },
  health: {
    ok: "正常",
    warn: "警告",
    critical: "严重",
    offline: "离线",
    unknown: "未知",
  },
  swap: {
    available: "已开启",
    disabled: "未开启 Swap",
    unknown: "未知",
  },
};
function longestLabel(e) {
  return Object.values(LABEL_TABLES[e]).reduce((acc, item) => {
    if (acc.length >= item.length) {
      return acc;
    }
    return item;
  }, "");
}
function labelOf(e, t) {
  return LABEL_TABLES[e]?.[String(t)] ?? "未知";
}
function serviceState(e) {
  if (e.state === "outage") {
    return {
      label: "服务异常",
      message: "多数观测点无法访问",
    };
  }
  if (e.state === "degraded") {
    if (e.statusReason === "confirming-failure") {
      return {
        label: "异常确认中",
        message: "正在等待下一轮可靠结果",
      };
    }
    if (e.statusReason === "recovering") {
      return {
        label: "恢复确认中",
        message: "正在等待下一轮可靠恢复",
      };
    }
    return {
      label: "局部异常",
      message: "部分观测结果异常，服务仍可访问",
    };
  }
  if (e.state === "operational") {
    return {
      label: "运行正常",
      message: "最近一轮可靠观测正常",
    };
  }
  return {
    label: "等待数据",
    message: "正在等待可靠探测结果",
  };
}
function serviceBadge(e) {
  let t = serviceState({
    state: e.state,
    statusReason: "normal",
  });
  if (e.serviceCount) {
    return {
      title: e.state === "operational" ? "所有服务运行正常" : t.label,
      message: t.message,
    };
  }
  return {
    title: "尚未公开服务",
    message: "请在 HTTP 监控目标中开启公开状态。",
  };
}
const PRECISION_LABELS = PRECISION_FALLBACK_LABELS;
const QUIET_NOTICES = new Set([
  "offline-no-data",
  "awaiting-report",
  "data-unavailable",
  "time-zone-changed",
  "boundary-estimated",
  "history-incomplete",
]);
function trafficNoteTexts(e) {
  if (e) {
    return e.notices
      .map((t) => {
        if (QUIET_NOTICES.has(t) && e.message) {
          return e.message;
        }
        if (t === "boundary-estimated" && e.countedSince !== null) {
          let r = ta_default.parts(e.countedSince * 1000);
          return `${r.month0 + 1}\u6708${r.day}\u65E5\u8D77\u7EDF\u8BA1`;
        }
        if (t === "reset-scheduled" && e.effectiveAt !== null) {
          return `\u65B0\u7684\u91CD\u7F6E\u65F6\u95F4\u81EA ${ta_default.monthDayTime(e.effectiveAt * 1000)} \u8D77\u751F\u6548`;
        }
        return PRECISION_LABELS[t];
      })
      .join("；");
  }
  return "";
}
function cycleName(e) {
  switch (e.cycle) {
    case "monthly":
      return "月付";
    case "quarterly":
      return "季付";
    case "semiannual":
      return "半年付";
    case "yearly":
      return "年付";
    case "two_yearly":
      return "两年付";
    case "three_yearly":
      return "三年付";
    case "once":
    case "one_time":
      return "一次性";
    case "custom":
      return `\u81EA\u5B9A\u4E49${e.periodDays ? ` ${e.periodDays} \u5929` : ""}`;
    default:
      if (e.cycle) {
        return String(e.cycle);
      }
      return "";
  }
}
const OVERALL_STATUS = {
  operational: {
    label: "运行正常",
  },
  degraded: {
    label: "部分异常",
  },
  outage: {
    label: "服务中断",
  },
  unknown: {
    label: "待确认",
  },
};
function formatInZone(e, t) {
  return formatDate(e, {
    timeZone: ta_default.ZONE,
    ...t,
  });
}
function formatServiceTime(e, t = true) {
  let r = toNumber(e);
  if (r === null) {
    return "时间未知";
  }
  return formatInZone(r, {
    month: "numeric",
    day: "numeric",
    ...(t
      ? {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }
      : {}),
  });
}
function formatServiceDay(e) {
  let t = toNumber(e);
  if (t === null) {
    return "--";
  }
  return formatInZone(t, {
    month: "numeric",
    day: "numeric",
  });
}
function formatClock(e) {
  return formatInZone(e, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
function durationBetween(startedAt, resolvedAt) {
  let r = toNumber(startedAt);
  if (r === null) {
    return "时间未知";
  }
  let n = toNumber(resolvedAt);
  if (n === null) {
    return `${formatClock(r)} \u8D77`;
  }
  return `${formatClock(r)} \u81F3 ${formatServiceDay(r) === formatServiceDay(n) ? formatClock(n) : formatServiceTime(n)}`;
}
function formatDuration(duration) {
  let t = Math.max(0, toNumber(duration) || 0);
  if (t < 60) {
    return "不到 1 分钟";
  }
  if (t < 3600) {
    return `${Math.floor(t / 60)} \u5206\u949F`;
  }
  if (t < 86400) {
    return `${Math.floor(t / 3600)} \u5C0F\u65F6 ${Math.floor((t % 3600) / 60)} \u5206\u949F`;
  }
  return `${Math.floor(t / 86400)} \u5929 ${Math.floor((t % 86400) / 3600)} \u5C0F\u65F6`;
}
const isNumber = (e) => typeof e === "number" && Number.isFinite(e);
const valueParts = (num, unit = "") => ({
  num,
  unit,
  text: unit ? `${num} ${unit}` : num,
});
const textValue = (e, t = "", r = false, n = t) => {
  let o = valueParts(e, t);
  let i = e.length > 24 ? `${e.slice(0, 23)}…` : e;
  return {
    ...valueParts(i, t),
    fullText: o.text,
    placeholder: valueParts(e, n),
  };
};
const emptyValue = (e = true, t = "") => textValue("--", "", e, t);
const clampDigits = (e) => Math.max(0, Math.min(5, Math.trunc(e) || 0));
const threeSignificant = (e) => {
  let t = Number(e.toPrecision(3));
  if (t === 0) {
    return "0.00";
  }
  if (Math.abs(t) >= 1000000000 || Math.abs(t) < 0.000001) {
    return e.toExponential(2);
  }
  return t.toFixed(Math.max(0, 2 - Math.floor(Math.log10(Math.abs(t)))));
};
const compactNumber = (e) => {
  if (Math.abs(e) >= 1000000000) {
    return e.toExponential(2);
  }
  if (Math.abs(e) >= 100) {
    return String(Math.round(e));
  }
  return e.toFixed(1);
};
const plainNumber = (e) => {
  if (Math.abs(e) >= 1000000000) {
    return e.toExponential(2);
  }
  if (Math.abs(e) >= 100) {
    return String(Math.round(e));
  }
  return String(Math.round(e * 10) / 10);
};
const groupThousands = (e) => {
  let t = Math.round(e);
  return (t < 0 ? "-" : "") + String(Math.abs(t)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
};
function bigNumber(e) {
  let t = Math.abs(e);
  if (t < 100000) {
    return groupThousands(e);
  }
  for (let [r, n] of [
    [1000, "k"],
    [1000000, "M"],
    [1000000000, "B"],
    [1000000000000, "T"],
  ]) {
    let o = Number((t / r).toPrecision(3));
    if (o < 1000) {
      return (e < 0 ? "-" : "") + threeSignificant(o) + n;
    }
  }
  return e.toExponential(2);
}
function formatSeries(e, t, r, n) {
  let o = r.at(-1);
  if (!isNumber(e)) {
    return emptyValue(true, o);
  }
  let i = e * t;
  if (!Number.isFinite(i)) {
    return textValue(`${((e / n ** (r.length - 1)) * t).toExponential(2)}`, o, true);
  }
  let { value, index, unit } = scaleUnits(Math.abs(i), r, n);
  if (Number(threeSignificant(value)) >= Math.min(1000, n) && index < r.length - 1) {
    value = Math.max(1, value / n);
    unit = r[++index];
  }
  return textValue(threeSignificant(i < 0 ? -value : value), unit, true, o);
}
function createFormat(get) {
  let t = (i, a, l) => {
    if (isNumber(i)) {
      return textValue(
        Math.abs(i) >= 1000000000
          ? i.toExponential(2)
          : l === undefined
            ? threeSignificant(i)
            : i.toFixed(clampDigits(l)),
        a,
        true,
      );
    }
    return emptyValue(true, a);
  };
  let map = new Map();
  let n = {
    bytes: (i, a) => formatSeries(i, 1, BYTE_UNITS.slice(0, 5), a === 1000 ? 1000 : 1024),
    speed(i) {
      let a = speedUnitSpec(get().home.speedUnit);
      return formatSeries(i, a.factor, a.units, a.threshold);
    },
    percent: (i, a) => {
      if (a === undefined) {
        if (isNumber(i)) {
          return textValue(compactNumber(i), "%", true);
        }
        return emptyValue(true, "%");
      }
      return t(i, "%", a);
    },
    ratio: (i, a) => {
      if (isNumber(i) && !Number.isFinite(i * 100)) {
        return textValue(
          i.toExponential(2).replace(/e([+-]?\d+)/, (l, u) => `e+${Number(u) + 2}`),
          "%",
          true,
        );
      }
      return t(isNumber(i) ? i * 100 : null, "%", a);
    },
    latency: (i) => {
      if (isNumber(i)) {
        return textValue(plainNumber(i), "ms", true);
      }
      return emptyValue(true, "ms");
    },
    loss: (i) => {
      if (isNumber(i)) {
        return textValue(formatPercent(i), "%", true);
      }
      return emptyValue(true, "%");
    },
    duration(i) {
      if (!isNumber(i) || i < 0) {
        return emptyValue(false);
      }
      let a = Math.floor(i);
      let l = [];
      for (let [u, s] of [
        [86400, "天"],
        [3600, "小时"],
        [60, "分钟"],
        [1, "秒"],
      ]) {
        let m = Math.floor(a / u);
        a %= u;
        if (m || (!l.length && u === 1)) {
          l.push(`${m >= 1000000000 ? m.toExponential(2) : m} ${s}`);
        }
        if (l.length === 2) {
          break;
        }
      }
      return textValue(l.join(" "));
    },
    relative: (i) => {
      if (isNumber(i) && i > 0) {
        return textValue(lastSeenText(i).replace(/离线$/, ""));
      }
      return emptyValue(false);
    },
    dateTime(i, a = "datetime", l = ta_default.ZONE) {
      if (!isNumber(i) || !Number.isFinite(new Date(i * 1000).getTime())) {
        return emptyValue(false);
      }
      try {
        return textValue(
          dateFormatter({
            timeZone: l,
            hour12: false,
            ...(a !== "time"
              ? {
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                }
              : {}),
            ...(a !== "date"
              ? {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                }
              : {}),
          }).format(new Date(i * 1000)),
        );
      } catch {
        return emptyValue(false);
      }
    },
    dateTimeRange(i, a, l = ta_default.ZONE) {
      if (!isNumber(i) || !isNumber(a)) {
        return emptyValue(false);
      }
      try {
        let u = dateFormatter({
          timeZone: l,
          hour12: false,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        });
        let s = (w) => Object.fromEntries(u.formatToParts(new Date(w * 1000)).map((P) => [P.type, P.value]));
        let m = s(i);
        let c = s(a);
        let d = (w) => `${w.year}/${w.month}/${w.day}`;
        let f = (w) => `${w.hour}:${w.minute}`;
        let h = m.year === c.year;
        let p = h && m.month === c.month && m.day === c.day;
        let fullText = `${d(m)} ${f(m)}${p ? "–" : " – "}${p ? "" : `${h ? `${c.month}/${c.day}` : d(c)} `}${f(c)}`;
        return {
          ...valueParts(fullText),
          fullText,
          placeholder: valueParts(fullText),
        };
      } catch {
        return emptyValue(false);
      }
    },
    offline: (i) => {
      if (isNumber(i) && i > 0) {
        return textValue(lastSeenText(i));
      }
      return emptyValue(false);
    },
    uptime: (i, a) => {
      if (a.style === "home") {
        return textValue(formatBytes(i));
      }
      return n.duration(i);
    },
    expiry(i, a = "remaining") {
      if (i.state === "unset") {
        return emptyValue(false);
      }
      if (i.state === "permanent") {
        return textValue("永久");
      }
      if (a === "date") {
        return n.dateTime(i.at, "date");
      }
      return textValue(
        i.state === "expired" ? "已过期" : i.state === "today" ? "今日到期" : `${i.daysLeft}\u5929`,
      );
    },
    money(i, a, l = get().home.assetPreview.digits) {
      if (!isNumber(i)) {
        return emptyValue();
      }
      let u = clampDigits(l);
      try {
        return textValue(
          new Intl.NumberFormat("zh-CN", {
            style: "currency",
            currency: a,
            minimumFractionDigits: u,
            maximumFractionDigits: u,
            ...(Math.abs(i) >= 1000000000000
              ? {
                  notation: "scientific",
                }
              : {}),
          }).format(i),
          "",
          true,
        );
      } catch {
        return textValue(`${i.toExponential(2)} ${a.slice(0, 5)}`, "", true);
      }
    },
    billingCycle: (i, a) =>
      textValue(
        i === "unknown"
          ? "未知周期"
          : cycleName({
              cycle: i.replaceAll("-", "_"),
              periodDays: a ?? undefined,
            }),
      ),
    priceReference: (i) =>
      textValue(
        `${i.approximate ? "≈ " : ""}${n.money(i.amount, i.currency).text}${
          {
            year: "/年",
            "reference-month": "/月",
            day: "/天",
            "one-time": "",
          }[i.period]
        }`,
      ),
    trafficPeriod(i, a = "short") {
      if (!i || i.kind === "unknown") {
        return emptyValue(false);
      }
      let l = i.billingCycle?.replaceAll("-", "_") ?? (i.kind === "one-time" ? "one_time" : i.kind);
      let u = cycleLabel(l);
      return textValue(
        a === "description" && i.kind === "monthly" && i.resetDay
          ? `\u6BCF\u6708 ${i.resetDay} \u65E5\u91CD\u7F6E`
          : a === "description" && i.days
            ? `${i.days} \u5929\u5468\u671F`
            : u,
      );
    },
    trafficReset: (i) =>
      n.dateTime(i.resetAt, i.resetTimeZone ? "datetime" : "date", i.resetTimeZone ?? ta_default.ZONE),
    trafficPrecision: (i) => textValue(trafficNoteTexts(i)),
    trafficState: (i) =>
      textValue(
        i.availability !== "ok"
          ? n.availability(i.availability).text
          : i.readState !== "ok"
            ? labelOf("read", i.readState)
            : i.unlimited
              ? "不限量"
              : "正常",
      ),
    os: (i) =>
      textValue(
        platformLabel({
          host: {
            platform: i.platform ?? undefined,
            platformVersion: i.version ?? undefined,
          },
        }) || "未知系统",
      ),
    region: (i, a = "full") => {
      if (a === "short") {
        if (i.kind === "local") {
          return textValue("本地");
        }
        if (i.kind === "other") {
          return textValue("其他");
        }
        if (i.code) {
          return textValue(regionShortName(i.code));
        }
      }
      return textValue(
        i.name ??
          {
            local: "本地",
            other: "其他",
            unknown: "未知地区",
            country: "未知地区",
          }[i.kind],
      );
    },
    protocol: (i) => textValue(i === "dual" ? "双栈" : i === "ipv4" ? "IPv4" : i === "ipv6" ? "IPv6" : ""),
    temperature: (i) => t(i, "℃", 1),
    rpm: (i) => t(i, "RPM", 0),
    count: (i, a) => {
      if (isNumber(i)) {
        return textValue(bigNumber(i), a === "iops" ? "iops" : "", true);
      }
      return emptyValue(true, a === "iops" ? "iops" : "");
    },
    load: (i) => {
      if (i) {
        return textValue(
          i
            .map((a) => {
              if (isNumber(a)) {
                return t(a, "", 2).num;
              }
              return "--";
            })
            .join(" / "),
        );
      }
      return emptyValue(false);
    },
    healthReason: (i) =>
      textValue(
        {
          offline: "节点离线",
          cpu: "CPU 使用率偏高",
          memory: "内存使用率偏高",
          disk: "硬盘使用率偏高",
          latency: "延迟偏高",
          loss: "丢包偏高",
          "measurement-unavailable": "暂无有效测量",
        }[i.kind],
      ),
    sort: (i) => textValue(SortOptions.sortLabel(SORT_TYPES[i])),
    disk: (i) =>
      textValue(
        i.pool
          ? `ZFS \u6C60 ${i.pool}`
          : {
              main: i.filesystem ?? "",
              boot: "启动分区",
              image: "硬盘映像",
              small: "小分区",
              dataset: "数据集",
              other: "其他",
            }[i.kind],
      ),
    networkAnomaly: (i) =>
      textValue(
        {
          "max-latency": "最高延迟",
          "max-loss": "最高丢包",
          "consecutive-failure": "连续失败",
        }[i.kind],
      ),
    historyRange: (i) =>
      textValue(
        {
          "10min": "10 分钟",
          "1h": "1 小时",
          "24h": "24 小时",
          "7d": "7 天",
          "30d": "30 天",
          "60d": "60 天",
        }[i],
      ),
    networkRange: (i) =>
      textValue(
        {
          "1h": "1 小时",
          "6h": "6 小时",
          "24h": "24 小时",
          "7d": "7 天",
          "30d": "30 天",
        }[i] ?? i,
      ),
    networkGranularity: (i) =>
      textValue(
        {
          default: "默认",
          m: "1 分钟",
          "5m": "5 分钟",
          h: "1 小时",
          d: "1 天",
          month: "1 月",
        }[i] ?? i,
      ),
    state: (i, a) => textValue(labelOf(i, a)),
    availability: (i, a) => {
      let l = {
        NAV_ADMIN_ONLY: "仅管理员可见",
        FEATURE_LOCKED: "当前版本未开放此功能",
        BOARD_WINDOW_UNSUPPORTED: "该历史窗口暂不可用",
        PEAK_UNSUPPORTED: "当前档位暂不支持峰值视图",
      };
      if (i !== "ok" && a && Object.hasOwn(l, a)) {
        return textValue(l[a]);
      }
      return textValue(
        {
          ok: "可用",
          disabled: "已关闭",
          denied: "无权查看",
          locked: "暂未开放",
          unsupported: "当前主控不支持",
        }[i],
      );
    },
    error: (i) =>
      textValue(
        i
          ? ({
              NOT_FOUND: "不存在或不可见",
              DENIED: "无权查看",
              TIMEOUT: "请求超时",
              NETWORK_ERROR: "网络连接失败",
              INVALID_DATA: "数据不可用",
              INVALID_JSON: "数据不可用",
              ABORTED: "请求已取消",
            }[i.code] ?? "读取失败")
          : "",
      ),
    serviceState: (i) => textValue(OVERALL_STATUS[i].label),
    serviceStatus: (i, a = "label") => textValue(serviceState(i)[a]),
    serviceOverall: (i, a) => textValue(serviceBadge(i)[a]),
    serviceIncident: (i, a = "title") =>
      textValue(
        a === "span"
          ? durationBetween(i.startedAt, i.resolvedAt)
          : a === "message"
            ? i.status === "resolved"
              ? "已自动恢复"
              : "尚未恢复"
            : `${a === "short" ? "服务" : `${i.serviceName} `}\u4E2D\u65AD ${formatDuration(i.duration)}`,
      ),
  };
  let o = {
    percent: "100.0",
    ratio: "1000000",
    latency: "9999",
    loss: "99.9",
    temperature: "-273.1",
    rpm: "99999",
    count: "99,999",
    dateTimeRange: "9998/12/31 23:59 – 9999/12/31 23:59",
    duration: "999 天 59 分钟",
    relative: "12/31 23:59",
    offline: "12/31 23:59",
    uptime: "999 天 59 分钟",
    expiry: "99999天",
    billingCycle: "自定义 999 天",
    trafficPeriod: "每月 31 日重置",
    trafficState: "当前主控不支持",
    trafficPrecision: textValue(
      `${PRECISION_LABELS["awaiting-report"]}；${PRECISION_LABELS["time-zone-changed"]}`,
    ).num,
    protocol: "IPv4",
    healthReason: "CPU 使用率偏高",
    sort: "剩余流量",
    networkAnomaly: "连续失败",
    historyRange: "10 分钟",
    networkRange: "24 小时",
    networkGranularity: "5 分钟",
    availability: "当前主控不支持",
    error: "不存在或不可见",
    serviceState: "运行正常",
    load: "999.99 / 999.99 / 999.99",
  };
  for (let i of Object.keys(n)) {
    let a = n[i];
    n[i] = (...l) => {
      let u = a(...l);
      let s = o[i];
      let u_unit = u.unit;
      if (i === "bytes" || i === "speed") {
        s = "1.00";
        u_unit = i === "bytes" ? "TB" : speedUnitSpec(get().home.speedUnit).units.at(-1);
      }
      if (["percent", "ratio", "latency", "loss", "temperature", "rpm", "count"].includes(i)) {
        u_unit = {
          percent: "%",
          ratio: "%",
          latency: "ms",
          loss: "%",
          temperature: "℃",
          rpm: "RPM",
          count: l[1] === "iops" ? "iops" : "",
        }[i];
        if ((i === "percent" || i === "ratio") && l[1] !== undefined) {
          s = (i === "percent" ? 100 : 1000000).toFixed(clampDigits(l[1]));
        }
      }
      if (i === "state") {
        s = longestLabel(l[0]);
      }
      if (i === "sort") {
        s = SortOptions.SORT_OPTIONS.reduce((acc, item) => {
          if (acc.length >= item.label.length) {
            return acc;
          }
          return item.label;
        }, "");
      }
      if (i === "uptime" && l[1]?.style === "home") {
        s = "999天";
      }
      if (i === "expiry" && l[1] === "date") {
        s = "9999/12/31";
      }
      if (i === "trafficPeriod" && l[1] !== "description") {
        s = "自定义";
      }
      if (i === "serviceStatus") {
        s = l[1] === "message" ? "部分观测结果异常，服务仍可访问" : "异常确认中";
      }
      if (i === "serviceOverall") {
        s = l[1] === "message" ? "请在 HTTP 监控目标中开启公开状态。" : "所有服务运行正常";
      }
      if (i === "serviceIncident" && (!l[1] || l[1] === "title" || l[1] === "short")) {
        s = textValue(`${l[1] === "short" ? "服务" : `${l[0].serviceName} `}中断 99 天 23 小时`).num;
      }
      if (i === "serviceIncident" && l[1] === "message") {
        s = "已自动恢复";
      }
      if (i === "serviceIncident" && l[1] === "span") {
        s = "23:59 至 12/31 23:59";
      }
      if (i === "priceReference") {
        s = `≈ ${n.money(null, l[0].currency).placeholder.text}/年`;
      }
      if (i === "money") {
        let d = clampDigits(l[2] ?? get().home.assetPreview.digits);
        let f = `${l[1]}:${d}`;
        s = map.get(f);
        if (!s) {
          s = a(-999999.99, l[1], d).fullText;
          if (map.size >= 32) {
            map.clear();
          }
          map.set(f, s);
        }
      }
      if (i === "dateTime" || i === "trafficReset") {
        let d = i === "dateTime" ? (l[1] ?? "datetime") : l[0].resetTimeZone ? "datetime" : "date";
        s = d === "time" ? "23:59:59" : d === "date" ? "9999/12/31" : "9999/12/31 23:59:59";
      }
      let placeholder = valueParts(s ?? u.num, u_unit);
      return {
        ...u,
        placeholder,
      };
    };
  }
  return n;
}
export function createRuntime(e) {
  if (e.bootstrap()?.viewer.admin && !wsTicketProvider) {
    configureRuntime({
      wsTicket: () =>
        e
          .request("/api/admin/v1/auth/ws-ticket", {
            signal: AbortSignal.timeout(5000),
          })
          .then(
            (o) => {
              if (typeof o?.ticket === "string") {
                return o.ticket;
              }
              return "";
            },
            () => "",
          ),
    });
  }
  let t = createResource({
    initial: readyResource(e.store.get()),
    freshFor: 60,
    interval: 60000, // 有人订阅时每分钟看一次，后台改了设置，开着的页面也会跟着变
    load: (o) => e.refresh(o),
  });
  let configuration = combine(
    [t, e.store],
    () => ({
      ...t.get(),
      data: t.get().data ? e.store.get() : null,
    }),
    t.refresh,
  );
  let router = createRouter(e.store.get);
  e.store.subscribe(() => router.relayout());
  return {
    ...createThemeApi(e),
    router,
    assets: siteAssets,
    load,
    configuration,
    format: createFormat(e.store.get),
  };
}
