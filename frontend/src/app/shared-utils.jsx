import {
  MoneyFormat as MoneyFormat_,
  NodeMetrics as NodeMetrics_,
  PlatformInfo,
  UptimeFormat,
  MetricFormatter,
} from "./shared-libs";
import { TrafficNote as TrafficNote_ } from "./traffic-libs";
const sensitiveTextModule = {
  exports: {},
};
((o) => {
  const MASK = "••••";
  const R = /^DSREF_[A-Za-z0-9]{8}$/;
  const M = /(^|[^A-Za-z0-9_])DSREF_[A-Za-z0-9]{8}(?![A-Za-z0-9_])/;
  const $ = /[A-Za-z0-9_-]/;
  const L = "\\u3000-\\u303f\\u4e00-\\u9fff\\uff00-\\uffef";
  const D =
    "(?:[A-Za-z0-9]+[_-])*(?:password|passwd|passphrase|pwd|token|secret|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret)";
  const P = "(?:私钥口令|密码|口令|密钥|秘钥|令牌)";
  const _ = `(?:"([^"\\r\\n]{1,512})"|'([^'\\r\\n]{1,512})'|([^\\s"'\`，,;；。、${L}]{1,512}))`;
  const H = new RegExp(
    `(^|[^A-Za-z0-9_])(${D})(?![A-Za-z0-9])(["']?[ \\t]*[:=：][ \\t]*|[ \\t]+)${_}`,
    "gi",
  );
  const U = new RegExp(`()(${P})((?:是|为)?[ \\t]*[:=：]?[ \\t]*)${_}`, "g");
  const V = new RegExp(`(^|[^A-Za-z0-9_])(sshpass[ \\t]+-p)([ \\t]*)${_}`, "g");
  const y =
    /(^|[^A-Za-z0-9_])([a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:)([^\s@/'"]+)@/gi;
  const v =
    /-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----[\s\S]*?(?:-----END(?: [A-Z0-9]+)? PRIVATE KEY-----|$)/g;
  const O = /^-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----/;
  const K = [
    /sk-ant-[A-Za-z0-9_-]{20,}/g,
    /sk-[A-Za-z0-9_-]{20,}/g,
    /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
    /gh[pousr]_[A-Za-z0-9]{30,}/g,
    /github_pat_[A-Za-z0-9_]{30,}/g,
    /glpat-[A-Za-z0-9_-]{20,}/g,
    /xox[baprs]-[A-Za-z0-9-]{10,}/g,
    /(?:AKIA|ASIA)[0-9A-Z]{16}/g,
    /AIza[0-9A-Za-z_-]{35}/g,
    /hf_[A-Za-z0-9]{30,}/g,
    /[0-9]{8,10}:AA[A-Za-z0-9_-]{33}/g,
  ];
  const G = new Set([
    "null",
    "none",
    "nil",
    "undefined",
    "true",
    "false",
    "empty",
    "required",
    "optional",
    "example",
    "placeholder",
    "redacted",
    "password",
    "passwd",
    "secret",
    "token",
    "string",
    "xxxx",
  ]);
  const F = new Set(["passwd", "pwd"]);
  function A(t) {
    let e = 0;
    if (/[a-z]/.test(t)) {
      e += 1;
    }
    if (/[A-Z]/.test(t)) {
      e += 1;
    }
    if (/[0-9]/.test(t)) {
      e += 1;
    }
    if (/[^A-Za-z0-9]/.test(t)) {
      e += 1;
    }
    return e;
  }
  function isCode(t) {
    return R.test(t);
  }
  function E(t) {
    const e = String(t || "");
    const r = e.toLowerCase();
    return !!(
      G.has(r) ||
      /^your[_-]?/i.test(e) ||
      /^[-$<{%~]/.test(e) ||
      /^\.{0,2}\//.test(e) ||
      /^[a-z][a-z0-9+.-]*:\/\//i.test(e) ||
      /^(.)\1+$/.test(e) ||
      /[([]$/.test(e) ||
      /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(e) ||
      M.test(e)
    );
  }
  function Y(t) {
    if (t.length < 4 || E(t)) {
      return false;
    }
    return A(t) >= 2 || t.length >= 8 || /^[0-9]{6,}$/.test(t);
  }
  function b(t) {
    return t.length >= 6 && !E(t) && A(t) >= 2;
  }
  function q(t) {
    return t.replace(/[.)\]}]+$/, "");
  }
  function m(t, e, r, kind, { checkSeparator = false } = {}) {
    e.lastIndex = 0;
    let n;
    while ((n = e.exec(t)) !== null) {
      const l = n[1] || "";
      const p = n[2];
      const S = n[3];
      const k = n[4] !== undefined ? n[4] : n[5];
      let d = k !== undefined ? k : q(n[6] || "");
      const I = n.index + l.length;
      const w = I + p.length + S.length + (k !== undefined ? 1 : 0);
      if (n[0].length === 0) {
        e.lastIndex += 1;
      }
      if (!d) {
        continue;
      }
      if (checkSeparator && !/[:=：]/.test(S)) {
        if (F.has(p.toLowerCase()) || !b(d)) {
          continue;
        }
      } else if (!Y(d)) {
        continue;
      }
      r.push({
        kind,
        start: I,
        valueStart: w,
        valueEnd: w + d.length,
        key: `${p}${S}`,
      });
    }
  }
  function B(t, e) {
    y.lastIndex = 0;
    let r;
    while ((r = y.exec(t)) !== null) {
      const s = r[3];
      if (s.length < 4 || E(s)) {
        continue;
      }
      const u = r.index + r[1].length;
      const n = u + r[2].length;
      e.push({
        kind: "url",
        start: u,
        valueStart: n,
        valueEnd: n + s.length,
        key: r[2],
      });
    }
  }
  function Q(t, e) {
    v.lastIndex = 0;
    let r;
    while ((r = v.exec(t)) !== null) {
      const s = r[0];
      const u = (s.match(O) || [""])[0];
      if (
        s
          .slice(u.length)
          .replace(/-----END[\s\S]*$/, "")
          .replace(/\s+/g, "").length < 20
      ) {
        continue;
      }
      const n = s.replace(/\s+$/, "");
      e.push({
        kind: "private_key",
        start: r.index,
        valueStart: r.index,
        valueEnd: r.index + n.length,
        key: u,
      });
    }
  }
  function W(t, e) {
    for (const r of K) {
      r.lastIndex = 0;
      let s;
      while ((s = r.exec(t)) !== null) {
        const u = s.index;
        const valueEnd = u + s[0].length;
        if (!(
          (u > 0 && $.test(t[u - 1])) ||
          (valueEnd < t.length && $.test(t[valueEnd])) ||
          A(s[0]) < 2
        )) {
          e.push({
            kind: "token",
            start: u,
            valueStart: u,
            valueEnd,
            key: "",
          });
        }
      }
    }
  }
  function detect(t) {
    const e = String(t ?? "");
    if (!e) {
      return [];
    }
    const r = [];
    Q(e, r);
    B(e, r);
    m(e, V, r, "pair");
    m(e, H, r, "pair", {
      checkSeparator: true,
    });
    m(e, U, r, "pair");
    W(e, r);
    const s = (n) => {
      if (n.kind === "private_key") {
        return 0;
      }
      return 1;
    };
    r.sort(
      (n, l) =>
        s(n) - s(l) ||
        n.valueStart - l.valueStart ||
        l.valueEnd - l.valueStart - (n.valueEnd - n.valueStart),
    );
    const u = [];
    for (const n of r) {
      const l = e.slice(n.valueStart, n.valueEnd);
      if (!(
        !l ||
        l.length > 20480 ||
        isCode(l) ||
        u.some((p) => n.valueStart < p.valueEnd && p.valueStart < n.valueEnd)
      )) {
        u.push({
          ...n,
          value: l,
        });
      }
    }
    return u.sort((n, l) => n.valueStart - l.valueStart);
  }
  function maskHit(t) {
    if (!t) {
      return "";
    }
    const e = String(t.key || "")
      .replace(/["']/g, "")
      .replace(/\s+/g, " ");
    const r = e.length > 40 ? `…${e.slice(-40)}` : e;
    if (t.kind === "private_key") {
      return `${r}${MASK}`;
    }
    return `${r}${String(t.value || "").slice(0, 4)}${MASK}`;
  }
  function describe(t) {
    const e = Array.isArray(t) ? t : [];
    if (e.length) {
      if (e.length > 1) {
        return `${maskHit(e[0])} 等 ${e.length} 处`;
      }
      return maskHit(e[0]);
    }
    return "";
  }
  function uniqueValues(t) {
    return Array.from(new Set((t || []).map((e) => e.value)));
  }
  function N(t, e, r) {
    let s = String(t ?? "");
    const u = (e || []).slice().sort((n, l) => l.valueStart - n.valueStart);
    for (const n of u) {
      s = s.slice(0, n.valueStart) + r(n) + s.slice(n.valueEnd);
    }
    return s;
  }
  function substitute(t, e, r) {
    const s = uniqueValues(e);
    const u = new Map(s.map((n, l) => [n, r[l]]));
    return N(t, e, (n) => u.get(n.value) || n.value);
  }
  function redact(t) {
    const e = String(t ?? "");
    const r = detect(e);
    if (r.length) {
      return N(e, r, (s) => {
        if (s.kind === "private_key") {
          return "<REDACTED:PRIVATE_KEY>";
        }
        return "<REDACTED>";
      });
    }
    return e;
  }
  const T = Object.freeze({
    MASK,
    detect,
    maskHit,
    describe,
    uniqueValues,
    substitute,
    redact,
    isCode,
  });
  if (
    typeof sensitiveTextModule !== "undefined" &&
    sensitiveTextModule.exports
  ) {
    sensitiveTextModule.exports = T;
  } else if (o) {
    o.SensitiveText = T;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined);
const g_exports = sensitiveTextModule.exports;
const temperatureModule = {
  exports: {},
};
function sensorKind(o) {
  if (!o) {
    return {
      kind: "generic",
      priority: 50,
    };
  }
  if (/\(gpu\)$/i.test(o) || /^gpu(?:[_\s-]|$)/i.test(o)) {
    return {
      kind: "gpu",
      priority: 20,
    };
  }
  if (
    /(?:^|_)packageid\d+_input$/i.test(o) ||
    /cpu[_\s-]*package/i.test(o) ||
    /^cpu_thermal$/i.test(o) ||
    /^TC\d+[A-Z]?$/i.test(o)
  ) {
    return {
      kind: "cpu-package",
      priority: 0,
    };
  }
  const i = o.match(/(?:^|_)core(\d+)_input$/i);
  if (i) {
    return {
      kind: "cpu-core",
      priority: 10,
      core: Number.parseInt(i[1], 10),
    };
  }
  if (o === "thermal_state") {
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
function sensorLabel(o, i) {
  if (i.kind === "cpu-package") {
    return "CPU Package";
  }
  if (i.kind === "cpu-core") {
    return `CPU Core ${i.core}`;
  }
  if (i.kind === "gpu") {
    return "GPU";
  }
  if (i.kind === "status") {
    return "热状态";
  }
  return (
    o
      .replace(/^coretemp_/i, "")
      .replace(/_input$/i, "")
      .replace(/[_-]+/g, " ")
      .trim() || "温度传感器"
  );
}
function primaryTemperatureValue(o) {
  const i = (o && Array.isArray(o.items) ? o.items : [])
    .map((a) => {
      const c = String((a && a.sensor_key) ?? "").trim();
      if (
        !c ||
        /(?:_crit|_max)$/i.test(c) ||
        typeof a.temperature_c !== "number" ||
        a.temperature_c <= 0
      ) {
        return null;
      }
      const f = sensorKind(c);
      return {
        ...f,
        t: a.temperature_c,
        name: sensorLabel(c, f),
      };
    })
    .filter(Boolean)
    .sort((a, c) => {
      if (a.priority !== c.priority) {
        return a.priority - c.priority;
      }
      if (a.kind === "cpu-core" && c.kind === "cpu-core") {
        return (a.core ?? 0) - (c.core ?? 0);
      }
      if (a.kind === "generic" && c.kind === "generic") {
        return a.name.localeCompare(c.name);
      }
      return c.t - a.t;
    });
  if (i.length) {
    return (
      i.find((a) => a.kind === "cpu-package") ||
      i.find((a) => a.kind === "cpu-core") ||
      i[0]
    );
  }
  return null;
}
function loadAverages(o) {
  const i = o && o.cpu;
  if (!i || i.state !== "supported" || typeof i.detail !== "string") {
    return null;
  }
  const a = i.detail.match(/Load\s*Avg[:\s]*([0-9.,\s]+)/i);
  if (!a) {
    return null;
  }
  const c = a[1]
    .trim()
    .split(/[,\s]+/)
    .map(Number);
  if (
    c.length >= 3 &&
    c.slice(0, 3).every((f) => Number.isFinite(f) && f >= 0)
  ) {
    return c.slice(0, 3);
  }
  return null;
}
temperatureModule.exports = {
  primaryTemperatureValue,
  loadAverages,
};
const TemperatureModule = temperatureModule.exports;
const NodeMetrics = NodeMetrics_;
const formatUptime = UptimeFormat.formatUptime;
const computePlatformInfo = PlatformInfo.computePlatformInfo;
const formatCompactCount = MetricFormatter.formatCompactCount;
const MoneyFormat = MoneyFormat_;
const SensitiveText = g_exports;
const TrafficNote = TrafficNote_;
TrafficNote.trafficNote;
const Temperature = TemperatureModule;
export {
  MoneyFormat,
  SensitiveText,
  TrafficNote,
  Temperature,
  formatUptime,
  computePlatformInfo,
  formatCompactCount,
  TemperatureModule,
  NodeMetrics,
};
