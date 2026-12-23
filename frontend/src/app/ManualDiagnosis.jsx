import {
  useState,
  useEffect,
  useSyncExternalStore,
  useId,
  useRef,
  Fragment,
  Suspense,
  lazy,
} from "react";
import { createPortal } from "react-dom";
import { prefKey } from "./runtime";
import { SkelFill, SkelPlotFill } from "./app";
import { Icon } from "./Icon";
import { usePopoverPosition, Dialog } from "./ui-core";
import {
  createDiagnosisTask,
  EMPTY_CAPABILITIES,
  fetchCapabilities,
} from "./diagnosis-task";
import { effectiveFamily, AddressFamilyToggle } from "./AddressFamilyToggle";
function usePageVisible() {
  const [n, r] = useState(() => !document.hidden);
  useEffect(() => {
    const e = () => r(!document.hidden);
    document.addEventListener("visibilitychange", e);
    return () => document.removeEventListener("visibilitychange", e);
  }, []);
  return n;
}
function useCapabilities(sid, r, active) {
  const [a, s] = useState(null);
  useEffect(() => {
    const h = createDiagnosisTask(sid, r);
    s(h);
    return () => h.dispose();
  }, [sid, r]);
  const o = usePageVisible();
  useEffect(() => {
    a?.setActive(active && o);
    return () => a?.setActive(false);
  }, [a, active, o]);
  return {
    ...useSyncExternalStore(a?.subscribe ?? noop, a?.getState ?? idleTask),
    start: (h) => a?.start(h),
    cancel: () => a?.cancel(),
    clearError: () => a?.clearError(),
    ready: !!a,
  };
}
const IDLE_TASK = {
  busy: false,
  canceling: false,
  taskId: "",
  status: "未开始",
  error: "",
  errorCode: "",
  result: null,
  durationMs: undefined,
};
const idleTask = () => IDLE_TASK;
const noop = () => () => {};
const asObject = (n) => {
  if (n && typeof n === "object" && !Array.isArray(n)) {
    return n;
  }
  return {};
};
function pick(n, ...r) {
  const e = asObject(n);
  for (const a of r) {
    if (Object.hasOwn(e, a)) {
      return e[a];
    }
  }
}
function toNumber(n) {
  if (n == null || n === "") {
    return null;
  }
  const r = Number(n);
  if (Number.isFinite(r)) {
    return r;
  }
  return null;
}
function round(n, r = 1) {
  const e = toNumber(n);
  if (e === null) {
    return "--";
  }
  return String(Math.round(e * 10 ** r) / 10 ** r);
}
function formatMbps(n) {
  const r = toNumber(n);
  if (r === null) {
    return "--";
  }
  const e = r >= 1024 ** 3 ? 3 : r >= 1024 ** 2 ? 2 : r >= 1024 ? 1 : 0;
  return `${round(Math.max(0, r) / 1024 ** e, e ? 2 : 0)} ${["B", "KB", "MB", "GB"][e]}`;
}
function formatDuration(durationMs) {
  const r = toNumber(durationMs);
  if (r === null) {
    return "--";
  }
  if (r < 1000) {
    return `${Math.round(r)} ms`;
  }
  if (r < 60000) {
    return `${round(r / 1000, 2)} 秒`;
  }
  if (r < 3600000) {
    return `${round(r / 60000, 2)} 分钟`;
  }
  return `${round(r / 3600000, 2)} 小时`;
}
function ipFamilyOf(n) {
  const r = n.trim().replace(/^\[(.*)\]$/, "$1");
  const e = r.indexOf("%");
  const a = e > 0 ? r.slice(0, e) : r;
  if (
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(
      a,
    )
  ) {
    return "ipv4";
  }
  if (
    /^[0-9a-f:.]+$/i.test(a) &&
    (a.match(/:/g)?.length ?? 0) >= 2 &&
    a.split("::").length <= 2
  ) {
    return "ipv6";
  }
  return "";
}
const hostPort = (n, r) => {
  if (r === null) {
    return n;
  }
  return `${n.includes(":") ? `[${n}]` : n}:${r}`;
};
const TCP_ERROR_RULES = [
  [/lookup |no such host/i, "dns"],
  [/timeout|timed out|did not properly respond|deadline exceeded/i, "timeout"],
  [/refused/i, "refused"],
  [/network is unreachable|unreachable network/i, "network"],
  [/no route to host|unreachable host/i, "host"],
];
function tcpErrorKind(raw, timeout) {
  const text = raw.trim();
  if (!text) {
    return {
      kind: "failed",
      text: "连接失败",
    };
  }
  if (/[一-鿿]/.test(text)) {
    return {
      kind: "failed",
      text,
    };
  }
  const kind = TCP_ERROR_RULES.find(([o]) => o.test(text))?.[1];
  const s = {
    dns: "域名解析失败",
    timeout: `连接超时（${timeout} 秒）`,
    refused: "连接被拒绝",
    network: "网络不可达",
    host: "主机不可达",
  };
  if (kind) {
    return {
      kind,
      text: s[kind],
    };
  }
  return {
    kind: "failed",
    text: `连接失败：${text}`,
  };
}
function tcpingRows(result, r) {
  const e = asObject(result);
  const a = pick(e, "results", "Results");
  const s = String(pick(e, "host", "Host") ?? "").trim() || r.host;
  const o = toNumber(pick(e, "port", "Port")) ?? r.port;
  const l = String(pick(e, "family") ?? "").toLowerCase();
  const h = ipFamilyOf(s);
  const family = l === "ipv4" || l === "ipv6" ? l : h;
  const f = String(pick(e, "address") ?? "").trim();
  const attempts = (Array.isArray(a) ? a : []).map((i, T) => {
    const d = asObject(i);
    const ok = pick(d, "success", "Success") === true;
    const U = toNumber(pick(d, "time", "Time"));
    const Q = toNumber(pick(d, "dial_time", "DialTime"));
    const synRetrans = Math.max(
      0,
      Math.trunc(toNumber(pick(d, "syn_retrans", "SynRetrans")) ?? 0),
    );
    const raw = String(pick(d, "error", "Error") ?? "");
    const ut = ok
      ? synRetrans > 0
        ? {
            kind: "retrans",
            text: synRetrans > 1 ? `SYN 重传 ×${synRetrans}` : "SYN 重传",
          }
        : {
            kind: "ok",
            text: "",
          }
      : tcpErrorKind(raw, r.timeout);
    return {
      seq: toNumber(pick(d, "seq", "Seq")) ?? T + 1,
      ok,
      synRetrans,
      time: U === null || (synRetrans > 0 && U <= 0) ? "--" : U.toFixed(1),
      dialTime: Q === null ? null : Q.toFixed(1),
      raw,
      ...ut,
    };
  });
  const executed = toNumber(pick(e, "count", "Count")) ?? attempts.length;
  const successful =
    toNumber(pick(e, "successful", "Successful")) ??
    attempts.filter((i) => i.ok).length;
  const S = toNumber(pick(e, "retrans_attempts", "RetransAttempts"));
  const k = toNumber(pick(e, "retrans_rate", "RetransRate"));
  const M = S !== null || k !== null || attempts.some((i) => i.synRetrans > 0);
  const retransAttempts = M
    ? Math.max(
        0,
        Math.trunc(S ?? attempts.filter((i) => i.synRetrans > 0).length),
      )
    : null;
  const retransTotal = M
    ? Math.max(
        retransAttempts ?? 0,
        Math.trunc(
          toNumber(pick(e, "retrans_total", "RetransTotal")) ??
            attempts.reduce((acc, attempt) => acc + attempt.synRetrans, 0),
        ),
      )
    : null;
  const retransSource = String(
    pick(e, "retrans_source", "RetransSource") ?? "",
  ).trim();
  const hardFailCount = Math.max(0, executed - successful);
  const cleanSuccessful = Math.max(0, successful - (retransAttempts ?? 0));
  const F =
    retransSource === "heuristic" &&
    retransAttempts !== null &&
    retransAttempts >= successful;
  const $ = (...i) => {
    const T = toNumber(pick(e, ...i));
    if (successful <= 0 || T === null || (F && T === 0)) {
      return "--";
    }
    return T.toFixed(1);
  };
  const P = (...i) => {
    const T = toNumber(pick(e, ...i));
    if (successful > 0 && T !== null) {
      return T.toFixed(1);
    }
    return null;
  };
  const A = h ? null : toNumber(pick(e, "resolve_ms"));
  const connectOnly = !!pick(e, "requested_family") || !!h;
  const L = hardFailCount + (retransAttempts ?? 0);
  return {
    family,
    target: hostPort(s, o),
    address: f ? hostPort(f, o) : "",
    showArrow:
      !!f && f.toLowerCase() !== s.replace(/^\[(.*)\]$/, "$1").toLowerCase(),
    resolveMs: A === null ? null : round(A),
    resolvedTo: h ? "" : f,
    connectOnly,
    partial: pick(e, "partial") === true,
    requested: toNumber(pick(e, "requested_count")) ?? executed,
    executed,
    successful,
    cleanSuccessful,
    hardFailCount,
    retransAttempts,
    retransTotal,
    retransSource,
    dialAvg: P("dial_avg_time", "DialAvgTime"),
    dialMax: P("dial_max_time", "DialMaxTime"),
    avg: $("avg_time", "AvgTime", "avgTime"),
    min: $("min_time", "MinTime", "minTime"),
    max: $("max_time", "MaxTime", "maxTime"),
    loss: executed > 0 ? round((Math.min(executed, L) / executed) * 100) : "--",
    attempts,
    allFailed: executed > 0 && successful === 0,
    allTimeout:
      attempts.length > 0 &&
      attempts.length === executed &&
      attempts.every((i) => i.kind === "timeout"),
  };
}
function isDualResult(result) {
  const r = result;
  return !!r && r.dual === true && !!r.ipv4 && !!r.ipv6;
}
function parseIperf(n) {
  const r = pick(n, "total", "Total");
  const e = pick(n, "stats", "Stats");
  const rows = (Array.isArray(e) ? e : []).map((m, b) => {
    const interval = String(pick(m, "interval", "Interval") ?? "--");
    const S = interval.match(/^\s*[0-9.]+\s*-\s*([0-9.]+)\s*$/);
    return {
      interval,
      end: S ? Number(S[1]) : b + 1,
      bitrate: toNumber(pick(m, "bitrate", "Bitrate")),
      transfer: pick(m, "transfer", "Transfer"),
    };
  });
  const s = rows.flatMap((m) => {
    if (m.bitrate === null) {
      return [];
    }
    return [m.bitrate];
  });
  const bitrate = toNumber(pick(r, "bitrate", "Bitrate"));
  const unit =
    Math.max(0, bitrate ?? 0, ...s) >= 1000
      ? {
          label: "Gbps",
          factor: 1000,
        }
      : {
          label: "Mbps",
          factor: 1,
        };
  const formatRate = (m) => {
    if (toNumber(m) === null) {
      return "--";
    }
    return `${round(Number(m) / unit.factor, unit.factor === 1 ? 1 : 2)} ${unit.label}`;
  };
  const avg = s.length
    ? s.reduce((acc, item) => acc + item, 0) / s.length
    : null;
  return {
    rows,
    unit,
    formatRate,
    avg,
    min: s.length ? Math.min(...s) : null,
    max: s.length ? Math.max(...s) : null,
    bitrate,
    success: !!pick(n, "success", "Success"),
    interval: pick(r, "interval", "Interval"),
    transfer: pick(r, "transfer", "Transfer"),
    retr: pick(r, "retr", "Retr"),
  };
}
function cleanHost(n) {
  const r = n.trim();
  if (!r || ["*", "???", "unknown"].includes(r)) {
    return r;
  }
  const e = r.startsWith("[") && r.endsWith("]") ? r.slice(1, -1) : r;
  if (e.includes(":") && !/^\d{1,5}$/.test(e)) {
    if (e.split(":").filter(Boolean).length <= 2) {
      return "x";
    }
    return e
      .split(":")
      .map((o, l) => {
        if (l < 2) {
          return o;
        }
        if (o) {
          return "x";
        }
        return "";
      })
      .join(":");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(e)) {
    return `${e.split(".").slice(0, 2).join(".")}.x.x`;
  }
  const a = e.split(".").filter(Boolean);
  if (a.length >= 3) {
    return [...a.slice(0, -2).map(() => "x"), ...a.slice(-2)].join(".");
  }
  const s = (o) => {
    if (o.length <= 2) {
      return "x";
    }
    return `${o[0]}***${o.at(-1)}`;
  };
  if (a.length === 2) {
    return `${s(a[0])}.${a[1]}`;
  }
  return s(e);
}
function toolFromHash(hash) {
  if (/^#manual-diagnosis\/iperf3$/i.test(hash)) {
    return "iperf3";
  }
  return "tcping";
}
const TCPING_HISTORY_KEY = "nodelux:nq:tcping:customHistory:v1";
const TCPING_PRESETS = [
  ...["baidu.com", "cloud.tencent.com", "ecs.aliyun.com"].flatMap((host, r) =>
    [80, 443].map((port) => ({
      host,
      port,
      label: ["百度", "腾讯云", "阿里云"][r],
    })),
  ),
  {
    host: "dns.google",
    port: 53,
    label: "Google DNS",
  },
  {
    host: "one.one.one.one",
    port: 53,
    label: "Cloudflare DNS",
  },
];
const targetKey = (n) => `${n.host.toLowerCase()}:${n.port}`;
function parseTarget(n) {
  const r = n.trim();
  const e = r.match(/^\[([^\]]+)\]:(\d{1,5})$/);
  const a = r.split(":");
  const s = e?.[1] ?? (a.length === 2 ? a[0] : undefined);
  const o = e?.[2] ?? (a.length === 2 ? a[1]?.trim() : undefined);
  const l = Number(o);
  if (s?.trim() && /^\d{1,5}$/.test(o || "") && l >= 1 && l <= 65535) {
    return {
      host: s.trim(),
      port: l,
    };
  }
  return {
    host: r,
    port: null,
  };
}
function sortHistory(n) {
  return n
    .slice()
    .sort(
      (r, e) =>
        (e.useCount || 0) - (r.useCount || 0) ||
        (e.lastUsedAt || 0) - (r.lastUsedAt || 0) ||
        r.host.toLowerCase().localeCompare(e.host.toLowerCase()) ||
        r.port - e.port,
    )
    .slice(0, 10);
}
function readHistory() {
  try {
    const n = JSON.parse(localStorage.getItem(TCPING_HISTORY_KEY) || "null");
    const r = Array.isArray(n) ? n : Array.isArray(n?.items) ? n.items : [];
    return sortHistory(
      r.flatMap((e) => {
        if (!e || typeof e !== "object") {
          return [];
        }
        const a = e;
        const s = Math.trunc(Number(a.port));
        const o = String(a.host || "").trim();
        if (o && s >= 1 && s <= 65535) {
          return [
            {
              host: o,
              port: s,
              useCount: Number.isFinite(Number(a.useCount))
                ? Math.max(1, Math.trunc(Number(a.useCount) || 1))
                : 1,
              lastUsedAt: Number.isFinite(Number(a.lastUsedAt))
                ? Math.max(0, Math.trunc(Number(a.lastUsedAt) || 0))
                : 0,
            },
          ];
        }
        return [];
      }),
    );
  } catch {
    return [];
  }
}
function writeHistory(n) {
  const items = sortHistory(n);
  try {
    localStorage.setItem(
      TCPING_HISTORY_KEY,
      JSON.stringify({
        v: 1,
        items,
      }),
    );
  } catch {}
  return items;
}
function rememberTarget(n, r, lastUsedAt = Date.now()) {
  if (TCPING_PRESETS.some((s) => targetKey(s) === targetKey(r))) {
    return n;
  }
  const a = n.find((s) => targetKey(s) === targetKey(r));
  return writeHistory([
    ...n.filter((s) => targetKey(s) !== targetKey(r)),
    {
      host: r.host,
      port: r.port,
      useCount: (a?.useCount || 0) + 1,
      lastUsedAt,
    },
  ]);
}
function matchesTarget(n, host) {
  const e = parseTarget(host);
  const a = e.host.toLowerCase().split(/\s+/).filter(Boolean);
  return n.filter(
    (s) =>
      (e.port === null || s.port === e.port) &&
      a.every((o) => targetKey(s).includes(o)),
  );
}
function TargetPicker({
  host,
  onHost,
  onSelect,
  history,
  onRemove,
  onClear,
  onSubmit,
  disabled,
}) {
  const [g, f] = useState(false);
  const id = useId();
  const b = useRef(null);
  const y = useRef(null);
  usePopoverPosition(g && !disabled, b, y, {
    gap: 0,
    matchWidth: true,
  });
  function onBlur(c) {
    if (
      !b.current?.contains(c.relatedTarget) &&
      !y.current?.contains(c.relatedTarget)
    ) {
      f(false);
    }
  }
  function k(c) {
    if (c.key === "Escape" && g) {
      c.preventDefault();
      c.stopPropagation();
      b.current?.querySelector("input")?.focus();
      f(false);
    }
    if (c.key === "ArrowDown") {
      c.preventDefault();
      f(true);
      requestAnimationFrame(() =>
        y.current?.querySelector(".md-target-choice")?.focus(),
      );
    }
  }
  const M = matchesTarget(history, host);
  const C = matchesTarget(TCPING_PRESETS, host);
  const R = (c, _) => (
    <div className="md-target-row" key={`${c.host}:${c.port}:${_}`}>
      <button
        type="button"
        className="md-target-choice"
        onClick={() => {
          onSelect(c);
          f(false);
        }}
      >
        <span>
          {c.host}:{c.port}
        </span>
        {c.label && (
          <small className="text-11 text-theme-secondary">{c.label}</small>
        )}
      </button>
      {!c.label && (
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-variant="ghost"
          onClick={() => onRemove(c)}
        >
          删除
        </button>
      )}
    </div>
  );
  return (
    <div ref={b} className="md-target" onBlur={onBlur} onKeyDown={k}>
      <input
        id={id}
        className="md-target-input"
        autoCapitalize="none"
        autoCorrect="off"
        aria-label="目标域名或 IP"
        value={host}
        onChange={(c) => {
          onHost(c.target.value);
          f(true);
        }}
        onFocus={() => f(true)}
        onClick={() => f(true)}
        onKeyDown={(c) => {
          if (
            c.key === "Enter" &&
            !c.nativeEvent.isComposing &&
            c.keyCode !== 229
          ) {
            c.preventDefault();
            f(false);
            onSubmit();
          }
        }}
        disabled={disabled}
        placeholder="域名或 IP，支持 host:port"
        autoComplete="off"
        aria-expanded={g}
        aria-controls={`${id}-choices`}
      />
      <button
        type="button"
        className="ds-button"
        data-variant="ghost"
        data-size="sm"
        data-shape="square"
        aria-label="预设与历史目标"
        data-tooltip="预设与历史目标"
        aria-expanded={g}
        aria-controls={`${id}-choices`}
        disabled={disabled}
        onMouseDown={takeFocus}
        onClick={() => f((c) => !c)}
      >
        <Icon name={g ? "collapse" : "expand"} />
      </button>
      {g &&
        !disabled &&
        createPortal(
          <fieldset
            ref={y}
            aria-label="预设与历史目标"
            id={`${id}-choices`}
            className="md-target-menu"
            onMouseDown={keepFocus}
            onBlur={onBlur}
            onKeyDown={k}
          >
            {M.length > 0 && (
              <div className="md-target-group">
                <span>最近使用</span>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-variant="ghost"
                  data-tone="danger"
                  onClick={() => {
                    f(false);
                    onClear();
                  }}
                >
                  清空历史
                </button>
              </div>
            )}
            {M.map(R)}
            {C.length > 0 && (
              <div className="md-target-group">
                <span>预设目标</span>
              </div>
            )}
            {C.map(R)}
            {!M.length && !C.length && (
              <p className="md-target-empty">没有匹配项</p>
            )}
          </fieldset>,
          document.body,
        )}
    </div>
  );
}
// Safari 里点按钮，焦点不会到按钮上，输入框先失去焦点，菜单没等点到就关了；让焦点留在输入框
const keepFocus = (c) => c.preventDefault();
// 列表靠失去焦点来收起，所以点箭头时让箭头拿到焦点；谁都没有焦点的话，点别处、按 ESC 都收不起来
const takeFocus = (c) => {
  c.preventDefault();
  c.currentTarget.focus();
};
const IperfChart = lazy(() => import("./IperfChart"));
function MetricRow({ values }) {
  return (
    <div className="md-metrics">
      {values.map(([r, children]) => (
        <div key={r}>
          <span className="text-xs text-theme-secondary">{r}</span>
          <strong>{children}</strong>
        </div>
      ))}
    </div>
  );
}
function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  placeholder,
  disabled = false,
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        placeholder={placeholder}
        value={value}
        onChange={(h) => onChange(h.target.value)}
        disabled={disabled}
      />
    </label>
  );
}
function inRange(n, r, e) {
  return (
    n.trim() !== "" &&
    Number.isFinite(Number(n)) &&
    Number(n) >= r &&
    Number(n) <= e
  );
}
function useStoredNumber(n, r) {
  const e = prefKey(n);
  const a = (l) =>
    typeof l === "number" && Number.isInteger(l) && l >= 1 && l <= r;
  const [s, o] = useState(() => {
    try {
      const l = JSON.parse(localStorage.getItem(e.key) || "null");
      if (a(l)) {
        return String(l);
      }
    } catch {}
    return String(e.builtin);
  });
  return [
    s,
    (l) => {
      o(l);
      const h = Number(l);
      if (!(!l.trim() || !a(h))) {
        try {
          const g = JSON.stringify(h);
          if (localStorage.getItem(e.key) !== g) {
            localStorage.setItem(e.key, g);
          }
        } catch {}
      }
    },
  ];
}
function TcpingResult({ view, durationMs }) {
  const e = view.partial
    ? "单次任务时长达上限，提前收尾"
    : view.allTimeout
      ? `${view.executed} 次全部连接超时`
      : "";
  return (
    <div className="md-tcp-result">
      <div className="md-tcp-head">
        <span className="md-tcp-endpoint">
          {view.family && (
            <span className="diag-family-tag" data-family={view.family}>
              {view.family === "ipv6" ? "IPv6" : "IPv4"}
            </span>
          )}
          {view.showArrow ? (
            <>
              <span>{view.target}</span>
              <span className="md-sep" aria-hidden="true">
                →
              </span>
              <code>{view.address}</code>
            </>
          ) : (
            <code>{view.address || view.target}</code>
          )}
        </span>
        <span className="md-tcp-meta">
          {view.partial && (
            <span>
              {"请求 "}
              {view.requested}
              {" 次、完成 "}
              {view.executed}
              {" 次"}
            </span>
          )}
          {view.resolveMs !== null && (
            <span>
              {"解析 "}
              {view.resolveMs}
              {" ms"}
            </span>
          )}
          {durationMs != null && (
            <span>
              {"总耗时 "}
              {formatDuration(durationMs)}
            </span>
          )}
        </span>
      </div>
      <div className="md-tcp-metrics">
        <div className="surface-tile">
          <span>平均延迟</span>
          <strong>
            {view.avg}
            {" ms"}
          </strong>
          {view.retransAttempts ? (
            <small data-tooltip="已剥离首包 SYN 重传等待，括号内为含重传的平均建连耗时">
              {"真实 RTT · 建连 "}
              {view.dialAvg ?? "--"}
              {" ms"}
            </small>
          ) : view.connectOnly ? (
            <small>仅 TCP 建连</small>
          ) : (
            <small data-tooltip="Agent 版本过旧，每次连接都含域名解析耗时，升级后只计 TCP 建连">
              含域名解析
            </small>
          )}
        </div>
        <div className="surface-tile">
          <span>最低 / 最高</span>
          <strong>
            {view.min}
            {" / "}
            {view.max}
            {" ms"}
          </strong>
          {view.retransAttempts && view.dialMax ? (
            <small>
              {"建连峰值 "}
              {view.dialMax}
              {" ms"}
            </small>
          ) : null}
        </div>
        <div className="surface-tile">
          <span>{view.retransAttempts !== null ? "有效丢包" : "丢包"}</span>
          <strong>{view.loss}%</strong>
          {view.retransAttempts ? (
            <small>
              {"SYN 重传 "}
              {view.retransAttempts}
              {" 次 · 超时 "}
              {view.hardFailCount}
              {" 次"}
            </small>
          ) : null}
        </div>
        <div className="surface-tile">
          <span>成功 / 完成</span>
          <strong>
            {view.successful}
            {" / "}
            {view.executed}
          </strong>
          {e && <small>{e}</small>}
        </div>
      </div>
      <details
        className="md-tcp-details"
        open={view.allFailed || view.partial || (view.retransAttempts ?? 0) > 0}
      >
        <summary>
          探测明细（{view.attempts.length}
          {" 次"}
          {view.retransAttempts ? ` · SYN 重传 ${view.retransAttempts} 次` : ""}
          {view.resolveMs !== null ? ` · 域名解析 ${view.resolveMs} ms` : ""}）
        </summary>
        <ol className="md-tcp-attempts">
          {view.resolveMs !== null && view.resolvedTo && (
            <li>
              <span>解析</span>
              <span>{view.resolvedTo}（不计入建连延迟）</span>
              <span>
                {view.resolveMs}
                {" ms"}
              </span>
            </li>
          )}
          {view.attempts.map((a) => (
            <li
              data-state={a.ok ? (a.synRetrans > 0 ? "warn" : "ok") : "fail"}
              key={a.seq}
            >
              <span>#{a.seq}</span>
              <span
                data-tooltip={a.raw && a.raw !== a.text ? a.raw : undefined}
              >
                {a.ok ? (a.synRetrans > 0 ? a.text : "成功") : a.text}
              </span>
              <span>
                {a.ok
                  ? a.synRetrans > 0
                    ? `${a.time === "--" ? "RTT --" : `RTT ${a.time} ms`}${a.dialTime ? ` / 建连 ${a.dialTime} ms` : ""}`
                    : `${a.time} ms`
                  : "--"}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
function EmptyResult({ family, side, submitted }) {
  if (side.result != null) {
    return (
      <TcpingResult
        view={tcpingRows(side.result, submitted)}
        durationMs={side.durationMs ?? undefined}
      />
    );
  }
  return (
    <div className="md-tcp-result">
      <div role="alert" className="diag-error-bar">
        <span className="diag-error-main">
          <span className="diag-family-tag" data-family={family}>
            {family === "ipv6" ? "IPv6" : "IPv4"}
          </span>
          <span>{side.error || "没有返回结果"}</span>
        </span>
      </div>
    </div>
  );
}
function TcpingTool({ sid, active }) {
  const e = useCapabilities(sid, "tcping", active);
  const [a, s] = useState("");
  const [o, l] = useState("");
  const [h, g] = useStoredNumber("tcpingCount", 20);
  const [f, m] = useStoredNumber("tcpingTimeout", 10);
  const [b, y] = useState(readHistory);
  const [S, k] = useState(false);
  const [M, C] = useState("");
  const [R, c] = useState("auto");
  const [_, D] = useState({
    sid,
    ipv6: EMPTY_CAPABILITIES,
  });
  const caps = _.sid === sid ? _.ipv6 : EMPTY_CAPABILITIES;
  const $ = effectiveFamily(R, caps);
  const P = useRef({
    host: "",
    port: 0,
    timeout: 5,
  });
  const A = isDualResult(e.result) ? e.result : null;
  const view = e.result == null || A ? null : tcpingRows(e.result, P.current);
  useEffect(() => {
    if (!active) {
      k(false);
    }
  }, [active]);
  useEffect(() => {
    if (!active) {
      return;
    }
    const abortController = new AbortController();
    fetchCapabilities(sid, "tcping", abortController.signal).then(
      (ipv6) => {
        if (!abortController.signal.aborted) {
          D({
            sid,
            ipv6,
          });
        }
      },
      () => {
        if (!abortController.signal.aborted) {
          D({
            sid,
            ipv6: EMPTY_CAPABILITIES,
          });
        }
      },
    );
    return () => abortController.abort();
  }, [active, sid]);
  function L() {
    if (e.busy) {
      return;
    }
    const d = parseTarget(a);
    const x = {
      host: a.trim(),
      port: Number(o),
    };
    if (d.port !== null) {
      x.host = d.host;
      x.port = d.port;
      s(x.host);
      l(String(x.port));
    }
    const U = x.host
      ? inRange(String(x.port), 1, 65535)
        ? inRange(h, 1, 20)
          ? inRange(f, 1, 10)
            ? ""
            : "超时需为 1–10 秒的整数"
          : "次数需为 1–20 的整数"
        : "端口需为 1–65535 的整数"
      : "填写检测目标";
    C(U);
    if (!U) {
      x.port = Math.trunc(x.port);
      y(rememberTarget(b, x));
      P.current = {
        ...x,
        timeout: Math.trunc(Number(f)),
      };
      e.start({
        ...x,
        count: Math.trunc(Number(h)),
        timeout: P.current.timeout,
        addressFamily: ipFamilyOf(x.host) ? "auto" : $,
      });
    }
  }
  const i = (d) => {
    if (d.key === "Enter") {
      d.preventDefault();
      L();
    }
  };
  const T = M || e.error;
  return (
    <section className="card glass-card md-card" aria-label="TCPing">
      <header className="md-header">
        <div>
          <Icon name="diagnosis" tone="accent" />
          <h3>TCPing</h3>
        </div>
      </header>
      <div className="md-body md-tcp">
        <div className="md-tcp-cmd">
          <div className="md-tcp-endpoint-field">
            <TargetPicker
              host={a}
              onHost={s}
              onSelect={(d) => {
                s(d.host);
                l(String(d.port));
              }}
              history={b}
              onRemove={(d) =>
                y(writeHistory(b.filter((x) => targetKey(x) !== targetKey(d))))
              }
              onClear={() => k(true)}
              onSubmit={L}
              disabled={e.busy}
            />
            <span className="md-tcp-colon" aria-hidden="true">
              :
            </span>
            <input
              className="md-tcp-port"
              type="number"
              aria-label="端口"
              placeholder="端口"
              min={1}
              max={65535}
              value={o}
              disabled={e.busy}
              onChange={(d) => l(d.target.value)}
              onKeyDown={i}
            />
          </div>
          <AddressFamilyToggle
            dual
            value={$}
            caps={caps}
            disabled={e.busy}
            literal={ipFamilyOf(parseTarget(a).host)}
            onChange={(d) => {
              c(d);
              if (e.errorCode === "TCPING_TARGET_FAMILY_UNAVAILABLE") {
                e.clearError();
              }
            }}
          />
          <label
            className="md-tcp-num"
            data-tooltip="探测次数（1–20），每次间隔 500 ms"
          >
            <input
              type="number"
              aria-label="探测次数"
              min={1}
              max={20}
              value={h}
              disabled={e.busy}
              onChange={(d) => g(d.target.value)}
              onKeyDown={i}
            />
            <span>次</span>
          </label>
          <label className="md-tcp-num" data-tooltip="单次连接超时（1–10 秒）">
            <input
              type="number"
              aria-label="连接超时"
              min={1}
              max={10}
              value={f}
              disabled={e.busy}
              onChange={(d) => m(d.target.value)}
              onKeyDown={i}
            />
            <span>秒</span>
          </label>
          <span className="md-tcp-actions">
            {e.taskId && (
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                disabled={e.canceling}
                onClick={() => void e.cancel()}
              >
                终止任务
              </button>
            )}
            <button
              type="button"
              className="ds-button"
              data-variant="primary"
              disabled={!e.ready || e.busy}
              onClick={L}
            >
              <Icon name="start" />
              {e.busy ? "正在测试…" : "开始测试"}
            </button>
          </span>
        </div>
        {(e.busy || (!T && !["未开始", "完成"].includes(e.status))) && (
          <p role="status" className="text-xs text-theme-secondary">
            {e.status}
          </p>
        )}
        {T && (
          <div role="alert" className="diag-error-bar">
            <span className="diag-error-main">
              <span className="diag-error-dot" aria-hidden="true" />
              <span>{T}</span>
            </span>
            {!M &&
              e.errorCode === "TCPING_TARGET_FAMILY_UNAVAILABLE" &&
              $ !== "auto" && (
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  onClick={() => {
                    c("auto");
                    e.clearError();
                  }}
                >
                  改用自动
                </button>
              )}
          </div>
        )}
        {view && <TcpingResult view={view} durationMs={e.durationMs} />}
        {A && (
          <div className="md-tcp-dual">
            {["ipv4", "ipv6"].map((family) => (
              <EmptyResult
                family={family}
                side={A[family]}
                submitted={P.current}
                key={family}
              />
            ))}
          </div>
        )}
      </div>
      {S && (
        <Dialog
          title="清空自定义历史？"
          onClose={() => k(false)}
          footer={
            <>
              <button
                type="button"
                className="ds-button"
                onClick={() => k(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                onClick={() => {
                  y(writeHistory([]));
                  k(false);
                }}
              >
                清空
              </button>
            </>
          }
        >
          将清空已保存的自定义目标记录，无法恢复
        </Dialog>
      )}
    </section>
  );
}
function IperfTool({ sid, active }) {
  const e = useCapabilities(sid, "iperf3", active);
  const a = usePageVisible();
  const [s, o] = useState("");
  const [l, h] = useState("5201");
  const [g, f] = useState("10");
  const [m, b] = useState("1");
  const [y, S] = useState("tcp");
  const [k, M] = useState(false);
  const [C, R] = useState(false);
  const [c, _] = useState(false);
  const [D, F] = useState(false);
  const [$, P] = useState("");
  const A = useRef({
    protocol: "tcp",
    count: 10,
  });
  const p = e.result === null ? null : parseIperf(e.result);
  function onClick() {
    const i = s.trim()
      ? inRange(l, 1, 65535)
        ? inRange(g, 1, 3600)
          ? Number(g) > 60 && !C
            ? "超过 60 秒的测试需要二次确认"
            : inRange(m, 1, 10)
              ? ""
              : "并行不合法（范围 1-10）"
          : "时长不合法（范围 1-3600 秒）"
        : "端口不合法（范围 1-65535）"
      : "请先填写 host（iperf3 服务器地址）";
    P(i);
    if (!i) {
      A.current = {
        protocol: y,
        count: Math.trunc(Number(g)),
      };
      e.start({
        host: s.trim(),
        port: Math.trunc(Number(l)),
        count: Math.trunc(Number(g)),
        time: Math.trunc(Number(g)),
        parallel: Math.trunc(Number(m)),
        protocol: y,
        reverse: k,
        confirmLong: C,
      });
    }
  }
  return (
    <section className="card glass-card md-card" aria-label="iperf3">
      <header className="md-header">
        <div>
          <Icon name="dashboard" tone="accent" />
          <h3>iperf3</h3>
          <span className="text-xs text-theme-secondary">
            带宽测试（当前节点作为客户端）
          </span>
        </div>
        <div className="md-actions">
          {e.taskId && (
            <button
              type="button"
              className="ds-button"
              data-tone="danger"
              disabled={e.canceling}
              onClick={() => void e.cancel()}
            >
              终止任务
            </button>
          )}
          <button
            type="button"
            className="ds-button"
            data-variant="primary"
            disabled={!e.ready || e.busy}
            onClick={onClick}
          >
            {e.busy ? "正在测试" : "开始测试"}
          </button>
        </div>
      </header>
      <div className="md-body">
        <div className="md-fields md-iperf-fields">
          <label className="md-host">
            服务器（host）
            <span className="md-host-input">
              <input
                value={c ? cleanHost(s) : s}
                readOnly={c}
                onChange={(i) => o(i.target.value)}
                placeholder="example.com"
                autoComplete="off"
              />
              <button
                type="button"
                className="ds-button"
                data-shape="square"
                aria-label="隐藏/显示 host"
                data-tooltip="隐藏/显示 host"
                aria-pressed={c}
                onClick={() => _((i) => !i)}
              >
                <Icon name={c ? "hidden" : "visible"} />
              </button>
            </span>
          </label>
          <NumberField
            label="端口"
            value={l}
            onChange={h}
            min={1}
            max={65535}
          />
          <NumberField
            label="时长（秒，默认 10）"
            value={g}
            onChange={(i) => {
              f(i);
              if (Number(i) <= 60) {
                R(false);
              }
            }}
            min={1}
            max={3600}
          />
          <NumberField
            label="并行（1-10）"
            value={m}
            onChange={b}
            min={1}
            max={10}
          />
          <label>
            协议
            <select value={y} onChange={(i) => S(i.target.value)}>
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
            </select>
          </label>
        </div>
        <div className="md-checks">
          <label>
            <input
              type="checkbox"
              checked={k}
              onChange={(i) => M(i.target.checked)}
            />
            reverse
          </label>
          {Number(g) > 60 && (
            <label>
              <input
                type="checkbox"
                checked={C}
                onChange={(i) => R(i.target.checked)}
              />
              确认进行长时间测试（超过 60 秒）
            </label>
          )}
        </div>
        <p role="status">{e.status}</p>
        {($ || e.error) && (
          <p role="alert" className="text-theme-error">
            {$ || e.error}
          </p>
        )}
        <MetricRow
          values={[
            ["是否成功", p ? (p.success ? "成功" : "失败") : "--"],
            ["总带宽", p?.formatRate(p.bitrate) ?? "--"],
            ["协议", p ? A.current.protocol.toUpperCase() : "--"],
            [
              "总区间",
              p ? String(p.interval ?? `0.00-${A.current.count}.00`) : "--",
            ],
            ["总传输", formatMbps(p?.transfer)],
            [
              "重传次数",
              p && A.current.protocol !== "udp" && toNumber(p.retr) !== null
                ? `${Math.trunc(Number(p.retr)).toLocaleString("en-US")} 次`
                : "--",
            ],
            ["耗时", formatDuration(e.durationMs)],
          ]}
        />
        <div className="md-header">
          <span
            className="ds-segmented"
            data-size="sm"
            role="group"
            aria-label="结果视图"
          >
            <button type="button" aria-pressed={!D} onClick={() => F(false)}>
              图表
            </button>
            <button type="button" aria-pressed={D} onClick={() => F(true)}>
              Raw
            </button>
          </span>
        </div>
        {D ? (
          <div className="md-details">
            <h4>Raw</h4>
            <pre>
              {e.result === null ? "--" : JSON.stringify(e.result, null, 2)}
            </pre>
          </div>
        ) : (
          <>
            {p ? (
              <Suspense
                fallback={
                  <div className="md-chart">
                    <SkelFill fill>
                      <SkelPlotFill />
                    </SkelFill>
                  </div>
                }
              >
                <IperfChart result={e.result} active={active && a} />
              </Suspense>
            ) : (
              <div className="md-chart" />
            )}
            <p className="text-xs text-theme-secondary">
              {"min/avg/max： "}
              {p
                ? `${p.formatRate(p.min)} / ${p.formatRate(p.avg)} / ${p.formatRate(p.max)}`
                : "-- / -- / --"}
            </p>
            <div className="md-details">
              <h4>明细</h4>
              <div className="md-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>区间</th>
                      <th>速率</th>
                      <th>传输量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p?.rows.length ? (
                      p.rows.map((i, T) => (
                        <tr key={T}>
                          <td>{i.interval}</td>
                          <td>{p.formatRate(i.bitrate)}</td>
                          <td>{formatMbps(i.transfer)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={3}>--</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
function ManualDiagnosis({ sid, active }) {
  const [e, a] = useState(() => toolFromHash(location.hash));
  const [s, o] = useState(() => new Set([toolFromHash(location.hash)]));
  useEffect(() => {
    const l = () => {
      if (location.hash.startsWith("#manual-diagnosis")) {
        a(toolFromHash(location.hash));
      }
    };
    window.addEventListener("hashchange", l);
    return () => window.removeEventListener("hashchange", l);
  }, []);
  useEffect(() => {
    o((l) => new Set([...l, e]));
  }, [e]);
  useEffect(() => {
    if (active) {
      history.replaceState(
        history.state,
        "",
        `${location.pathname + location.search}#manual-diagnosis/${e}`,
      );
    }
  }, [active, e]);
  return (
    <div className="md-root" id="manual-diagnosis-root">
      <header className="card glass-card md-title">
        <Icon name="diagnosis" tone="accent" />
        <div>
          <h1>手动诊断</h1>
          <p className="text-xs text-theme-secondary">
            管理员专用：通过当前节点的被控 Agent 发起 TCPing / iperf3 测试
          </p>
        </div>
      </header>
      <div className="md-layout">
        <aside className="card glass-card md-sidebar">
          <nav aria-label="手动诊断">
            {["tcping", "iperf3"].map((l) => (
              <button
                type="button"
                className="md-nav"
                aria-current={e === l ? "true" : undefined}
                onClick={() => a(l)}
                key={l}
              >
                <Icon name={l === "tcping" ? "test-connection" : "dashboard"} />
                <span>
                  {l === "tcping" ? "TCPing" : "iperf3"}
                  <small className="text-11">
                    {l === "tcping" ? "端口连通性" : "带宽测试"}
                  </small>
                </span>
              </button>
            ))}
          </nav>
        </aside>
        <div className="md-content">
          <div hidden={e !== "tcping"}>
            {(s.has("tcping") || e === "tcping") && (
              <TcpingTool sid={sid} active={active && e === "tcping"} />
            )}
          </div>
          <div hidden={e !== "iperf3"}>
            {(s.has("iperf3") || e === "iperf3") && (
              <IperfTool sid={sid} active={active && e === "iperf3"} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
const ManualDiagnosisModule = Object.freeze(
  Object.defineProperty(
    {
      __proto__: null,
      default: ManualDiagnosis,
    },
    Symbol.toStringTag,
    {
      value: "Module",
    },
  ),
);
export { ManualDiagnosisModule, formatMbps, parseIperf };
