import { HttpError as H, apiFetch as r_1, describeRequestError as d_1 } from "../app/http";
import {
  apiRequest,
  savePageSize,
  normalizePageSize,
  useQuery,
  Button,
  Badge,
  Banner,
  readErrorMessage,
  EmptyState,
  Drawer,
  SubTabs,
  ListToolbar,
  Select,
  DataTable,
  Pagination,
  Card,
  PageHeader,
  TabPanel,
  ConfirmDialog,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { Fragment, useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  useEmerge,
  useAdminLocation,
  readInitialPageData,
  pendingPageData,
  invalidatePageData,
} from "./admin-router";
import { toast as n_2 } from "../app/ui-core";
import "./admin";
import { StateLines as CA, ErrorState as R } from "../app/State";
import { copyText as c_1 } from "../app/clipboard";
import { BusinessTime as B } from "../app/business-time";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const LOGS_API = "/api/admin/v1/logs";
async function logsRequest(n, t = {}) {
  const method = (t.method || "GET").toUpperCase();
  const r = await apiRequest(n, {
    method,
    body: t.body,
    signal: t.signal,
    raw: true,
    fallbackError: "请求失败",
  });
  if (!r || r.success === false) {
    throw new H(r?.message || "请求失败", 200, r, method);
  }
  return r.data;
}
const fetchLogStats = (n) =>
  logsRequest(`${LOGS_API}/stats`, {
    signal: n,
  });
function fetchProblems(n, t) {
  const a = new URLSearchParams({
    hours: String(n.hours),
  });
  if (n.source) {
    a.set("source", n.source);
  }
  if (n.q) {
    a.set("q", n.q);
  }
  return logsRequest(`${LOGS_API}/problems?${a}`, {
    signal: t,
  });
}
function fetchEntries(n, t) {
  const a = new URLSearchParams({
    hours: String(n.hours),
    levels: n.levels,
    limit: String(n.limit),
  });
  if (n.source) {
    a.set("source", n.source);
  }
  if (n.q) {
    a.set("q", n.q);
  }
  if (n.problem) {
    a.set("problem", n.problem);
  }
  return logsRequest(`${LOGS_API}/entries?${a}`, {
    signal: t,
  });
}
async function fetchFileContent(path, limit = 300, a) {
  const r = await logsRequest(`${LOGS_API}/file-content`, {
    method: "POST",
    body: {
      filePath: path,
      limit,
    },
    signal: a,
  });
  if (Array.isArray(r)) {
    return r;
  }
  return [];
}
const rotateLogFile = (path) =>
  logsRequest(`${LOGS_API}/actions/rotate`, {
    method: "POST",
    body: {
      filePath: path,
    },
  }).then(() => {});
const cleanLogs = () =>
  logsRequest(`${LOGS_API}/actions/clean`, {
    method: "POST",
    body: {},
  }).then(() => {});
function filenameFromDisposition(n, t) {
  if (!n) {
    return t;
  }
  const a = n.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? n.match(/filename="?([^";]+)"?/i)?.[1];
  if (!a) {
    return t;
  }
  try {
    return decodeURIComponent(a);
  } catch {
    return a;
  }
}
async function downloadFile(n, t) {
  const a = await r_1(n, {
    headers: {
      Accept: "*/*",
    },
  });
  if (!a.ok) {
    let f = null;
    try {
      f = await a.json();
    } catch {
      f = null;
    }
    throw new H(f?.message || `请求失败：${a.status}`, a.status, f, "GET");
  }
  const r = filenameFromDisposition(a.headers.get("Content-Disposition"), t);
  const m = await a.blob();
  const i = URL.createObjectURL(m);
  const aElement = document.createElement("a");
  aElement.href = i;
  aElement.download = r;
  document.body.appendChild(aElement);
  aElement.click();
  aElement.remove();
  window.setTimeout(() => URL.revokeObjectURL(i), 1000);
}
const downloadLogFile = (name) =>
  downloadFile(`${LOGS_API}/files/download?name=${encodeURIComponent(name)}`, name);
const downloadSupportBundle = (n = 24) =>
  downloadFile(`${LOGS_API}/support-bundle?hours=${encodeURIComponent(String(n))}`, "nodelux-排障.txt");
const PREFETCH_TTL_MS = 15000;
let prefetchCache = null;
function readPrefetch() {
  if (prefetchCache) {
    if (Date.now() - prefetchCache.at > PREFETCH_TTL_MS) {
      prefetchCache = null;
      return null;
    }
    return prefetchCache;
  }
  return null;
}
function prefetchLogs() {
  const n = fetchLogStats().catch(() => null);
  const problems = fetchProblems({
    hours: 24,
  }).catch(() => null);
  prefetchCache = {
    at: Date.now(),
    stats: n,
    problems,
  };
  return Promise.all([n, problems]).then(([stats, problems]) => ({
    stats,
    problems,
  }));
}
function takePrefetchedStats() {
  const n = readPrefetch();
  if (!n?.stats) {
    return null;
  }
  const n_stats = n.stats;
  n.stats = null;
  return n_stats;
}
function takePrefetchedProblems() {
  const n = readPrefetch();
  if (!n?.problems) {
    return null;
  }
  const n_problems = n.problems;
  n.problems = null;
  return n_problems;
}
function clearPrefetch() {
  prefetchCache = null;
}
const LEVEL_LABELS = {
  ERROR: "错误",
  WARN: "警告",
  INFO: "信息",
  DEBUG: "调试",
};
const LEVEL_TONES = {
  ERROR: "danger",
  WARN: "warning",
  INFO: "info",
  DEBUG: "neutral",
};
const SOURCE_LABELS = {
  error: "错误",
  system: "系统",
  access: "接口",
  notification: "通知",
  performance: "性能",
};
const WRITE_MODE_STATUS = {
  all: {
    tone: "success",
    text: "正常记录中",
  },
  "warn-error": {
    tone: "warning",
    text: "空间不足，只记警告和错误",
  },
  off: {
    tone: "danger",
    text: "空间超限，已停止记录",
  },
};
const HOUR_OPTIONS = [
  {
    value: 1,
    label: "最近 1 小时",
  },
  {
    value: 24,
    label: "最近 24 小时",
  },
  {
    value: 168,
    label: "最近 7 天",
  },
  {
    value: 720,
    label: "最近 30 天",
  },
];
const LEVEL_OPTIONS = [
  {
    value: "ERROR,WARN,INFO",
    label: "错误、警告、信息",
  },
  {
    value: "ERROR",
    label: "只看错误",
  },
  {
    value: "WARN",
    label: "只看警告",
  },
  {
    value: "ERROR,WARN",
    label: "错误和警告",
  },
  {
    value: "ERROR,WARN,INFO,DEBUG",
    label: "全部（含调试）",
  },
];
const PAGE_SIZES = [10, 20, 50, 100, "all"];
function pageSizeLabel(n) {
  if (n === "all") {
    return "全部";
  }
  return `${n} 条/页`;
}
function normalizeSize(n, t) {
  return normalizePageSize(n, t);
}
function paginate(items, t, a) {
  if (a === "all") {
    return {
      items,
      totalPages: 1,
      safePage: 1,
    };
  }
  const r = Math.max(1, a);
  const totalPages = Math.max(1, Math.ceil(items.length / r));
  const safePage = Math.min(Math.max(1, t), totalPages);
  const u = (safePage - 1) * r;
  return {
    items: items.slice(u, u + r),
    totalPages,
    safePage,
  };
}
function refreshErrorText(n) {
  const t = n.trim();
  if (t) {
    return `刷新失败：${t}，当前显示上次结果`;
  }
  return "刷新失败，当前显示上次结果";
}
function formatLogTime(n) {
  if (!n) {
    return "-";
  }
  const t = typeof n === "number" ? n : Date.parse(String(n));
  if (!Number.isFinite(t)) {
    return "-";
  }
  const a = B.parts(t);
  const r = (m) => String(m).padStart(2, "0");
  return `${r(a.month0 + 1)}-${r(a.day)} ${r(a.hour)}:${r(a.minute)}:${r(a.second)}`;
}
function formatAgo(n) {
  if (!n) {
    return "-";
  }
  const t = Date.parse(n);
  if (!Number.isFinite(t)) {
    return "-";
  }
  const a = (Date.now() - t) / 1000;
  if (Number.isFinite(a)) {
    if (a < 60) {
      return "刚刚";
    }
    if (a < 3600) {
      return `${Math.floor(a / 60)} 分钟前`;
    }
    if (a < 86400) {
      return `${Math.floor(a / 3600)} 小时前`;
    }
    return `${Math.floor(a / 86400)} 天前`;
  }
  return "-";
}
function formatFileSize(n) {
  const t = Number(n) || 0;
  if (t < 1024) {
    return `${t} B`;
  }
  if (t < 1024 * 1024) {
    return `${Number((t / 1024).toFixed(1))} KB`;
  }
  if (t < 1024 * 1024 * 1024) {
    return `${Number((t / 1024 / 1024).toFixed(1))} MB`;
  }
  return `${Number((t / 1024 / 1024 / 1024).toFixed(2))} GB`;
}
function isActiveLogFile(name, t = Date.now()) {
  if (/\.\d+\.log$/.test(name)) {
    return false;
  }
  const a = (name.match(/(\d{4}-\d{2})/) || [])[1];
  if (!a) {
    return true;
  }
  const r = B.parts(t);
  return a === `${r.year}-${String(r.month0 + 1).padStart(2, "0")}`;
}
function unescapeJsonString(n) {
  try {
    return JSON.parse(`"${n}"`);
  } catch {
    return n.replace(/\\"/g, '"').replace(/\\n/g, " ").replace(/\\\\/g, "\\");
  }
}
function problemTitleText(title) {
  const t = String(title || "").trim();
  if (!t) {
    return "";
  }
  const a = t.indexOf("{");
  if (a >= 0 && (a === 0 || /^[\[\]0-9T:.Z+\-\sA-Z_]+[:\-\s]+$/.test(t.slice(0, a)))) {
    const r = t.slice(a).trim();
    if (r.endsWith("}")) {
      try {
        const i = JSON.parse(r);
        if (i && typeof i === "object" && !Array.isArray(i)) {
          const u =
            (typeof i.message === "string" && i.message.trim()) ||
            (typeof i.msg === "string" && i.msg.trim()) ||
            (typeof i.summary === "string" && i.summary.trim()) ||
            (typeof i.reason === "string" && i.reason.trim()) ||
            "";
          const f =
            typeof i.error === "string"
              ? i.error.trim()
              : i.error && typeof i.error === "object" && typeof i.error.message === "string"
                ? String(i.error.message).trim()
                : typeof i.err === "string"
                  ? i.err.trim()
                  : "";
          if (u && f && !u.includes(f)) {
            return `${u}：${f}`;
          }
          if (u) {
            return u;
          }
          if (f) {
            return f;
          }
        }
      } catch {}
    }
    const m = r.match(/"(?:message|msg|error|reason|summary)"\s*:\s*"((?:\\.|[^"\\])+)"/);
    if (m?.[1]) {
      const i = unescapeJsonString(m[1]).trim();
      if (i) {
        return i;
      }
    }
  }
  return t;
}
function problemMatches(n, t) {
  const a = t.trim();
  if (!a) {
    return true;
  }
  const r = a.toLowerCase();
  return (
    n.title.toLowerCase().includes(r) ||
    problemTitleText(n.title).toLowerCase().includes(r) ||
    n.source.toLowerCase().includes(r) ||
    n.nodes.some((m) => m.name.toLowerCase().includes(r)) ||
    n.samples.some((m) => m.message.toLowerCase().includes(r))
  );
}
function filterProblems(n, problemsStatus, problemsSearch) {
  return n.filter((r) => {
    if ((problemsStatus === "live" && !r.live) || (problemsStatus === "stopped" && r.live)) {
      return false;
    }
    return problemMatches(r, problemsSearch);
  });
}
function filterFiles(n, filesKind, filesSearch, r = Date.now()) {
  const m = filesSearch.trim().toLowerCase();
  return n.filter((i) => {
    const u = isActiveLogFile(i.name, r);
    if ((filesKind === "history" && u) || (filesKind === "active" && !u)) {
      return false;
    }
    return !m || i.name.toLowerCase().includes(m);
  });
}
function highlightParts(text, query) {
  const a = query.trim();
  if (!a) {
    return [
      {
        text,
        match: false,
      },
    ];
  }
  const r = text.toLowerCase();
  const m = a.toLowerCase();
  const i = [];
  let u = 0;
  while (u < text.length) {
    const f = r.indexOf(m, u);
    if (f < 0) {
      i.push({
        text: text.slice(u),
        match: false,
      });
      break;
    }
    if (f > u) {
      i.push({
        text: text.slice(u, f),
        match: false,
      });
    }
    i.push({
      text: text.slice(f, f + a.length),
      match: true,
    });
    u = f + a.length;
  }
  if (i.length) {
    return i;
  }
  return [
    {
      text,
      match: false,
    },
  ];
}
const LIST_PREF_PREFIX = "nodelux.adminList.";
const LEGACY_PAGE_SIZE_PREFIX = "ds-page-size:";
function parsePageSize(n) {
  if (n === null) {
    return null;
  }
  if (n === "all") {
    return "all";
  }
  const t = Number(n);
  if (t === 10 || t === 20 || t === 50 || t === 100) {
    return t;
  }
  return null;
}
function loadPageSize(n, t) {
  if (!n || typeof window === "undefined") {
    return t;
  }
  try {
    const a = parsePageSize(window.localStorage.getItem(`${LIST_PREF_PREFIX}${n}.pageSize`));
    if (a !== null) {
      return a;
    }
    const r = parsePageSize(window.localStorage.getItem(`${LEGACY_PAGE_SIZE_PREFIX}${n}`));
    if (r !== null) {
      return r;
    }
    return t;
  } catch {
    return t;
  }
}
function storePageSize(n, t) {
  if (!(!n || typeof window === "undefined")) {
    savePageSize(n, t);
    try {
      window.localStorage.removeItem(`${LEGACY_PAGE_SIZE_PREFIX}${n}`);
    } catch {}
  }
}
function parseViewHash(n) {
  const t = String(n || "")
    .replace(/^#/, "")
    .split("/")[0]
    ?.trim();
  if (t === "query" || t === "space") {
    return t;
  }
  return "";
}
function viewStorageKey() {
  return `unified-tab:${typeof window !== "undefined" ? window.location.pathname : "/admin/log-management"}:log-management`;
}
function isReloadNavigation() {
  if (typeof window === "undefined" || typeof performance === "undefined") {
    return false;
  }
  try {
    const t = performance.getEntriesByType?.("navigation")?.[0]?.type;
    if (t) {
      return t === "reload" || t === "back_forward";
    }
    const a = performance.navigation?.type;
    return a === 1 || a === 2;
  } catch {
    return false;
  }
}
function initialView(hash) {
  if (typeof window === "undefined") {
    return "query";
  }
  const t = parseViewHash(hash ?? window.location.hash);
  if (t) {
    return t;
  }
  if (isReloadNavigation()) {
    try {
      const a = parseViewHash(window.sessionStorage.getItem(viewStorageKey()));
      if (a) {
        return a;
      }
    } catch {}
  }
  return "query";
}
function rememberView(n, t = {}) {
  if (!(typeof window === "undefined")) {
    try {
      window.sessionStorage.setItem(viewStorageKey(), n);
    } catch {}
    if (t.updateHash !== false && window.history?.replaceState) {
      const a = `#${n}`;
      if (window.location.hash !== a) {
        try {
          window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${a}`);
          window.dispatchEvent(
            typeof HashChangeEvent === "function"
              ? new HashChangeEvent("hashchange")
              : new Event("hashchange"),
          );
        } catch {}
      }
    }
  }
}
function HighlightText({ text, query = "", className = "" }) {
  const r = highlightParts(text, query);
  return (
    <span className={className}>
      {r.map((m, i) => {
        if (m.match) {
          return (
            <mark className="lm-highlight" key={i}>
              {m.text}
            </mark>
          );
        }
        return <Fragment key={i}>{m.text}</Fragment>;
      })}
    </span>
  );
}
function LogDetailDrawer({ target, hours, searchQuery, onShowProblemEntries, onClose }) {
  const c = target?.kind === "problem" ? target.group : null;
  const w = target?.kind === "entry" ? target.entry : null;
  const C = target?.kind === "file" ? target.file : null;
  const T = useQuery((o) => fetchFileContent(C.path, 300, o), [C?.path], {
    enabled: !!C,
  });
  const H = async (o) => {
    const d = await c_1(o, null);
    n_2(d ? "已复制" : "复制失败，请手动复制", d ? "success" : "error");
  };
  let title = "";
  let description = "";
  if (c) {
    title = c.title;
    description = `问题详情 · ${c.source}`;
  } else if (w) {
    title =
      w.message
        .split(
          `
`,
        )[0]
        ?.slice(0, 80) || "日志全文";
    description = `日志全文 · ${w.source}`;
  } else if (C) {
    title = C.name;
    description = `${SOURCE_LABELS[C.type] || "其他"} · ${formatFileSize(C.size)}`;
  }
  const O = T.data ?? [];
  const footer = target ? (
    <div className="admin-drawer-foot">
      <div className="admin-drawer-foot-left">
        {c ? (
          <>
            <Button
              size="sm"
              icon="list"
              onClick={() => {
                onClose();
                onShowProblemEntries(c);
              }}
            >
              查看同类全部原文
            </Button>
            <Button
              size="sm"
              icon="copy"
              onClick={() =>
                void H(
                  c.samples.map((o) => `${o.timestamp} ${o.message}`).join(`
`),
                )
              }
            >
              复制
            </Button>
          </>
        ) : w ? (
          <Button
            size="sm"
            icon="copy"
            onClick={() => void H(`${w.timestamp} [${w.level}] [${w.source}] ${w.message}`)}
          >
            复制
          </Button>
        ) : C ? (
          <>
            <Button
              size="sm"
              icon="download"
              onClick={() => {
                downloadLogFile(C.name).catch((o) => {
                  const d = d_1(o, "下载日志文件", {
                    read: true,
                    overrides: {
                      network: "无法连接主控，日志文件未下载",
                    },
                  });
                  if (d.kind !== "canceled") {
                    n_2(d.message, "error");
                  }
                });
              }}
            >
              下载
            </Button>
            {O.length > 0 ? (
              <Button
                size="sm"
                icon="copy"
                onClick={() =>
                  void H(
                    O.map(
                      (o) =>
                        `${o.timestamp || ""} [${String(o.level || o.type || "INFO").toUpperCase()}] ${o.message || ""}`,
                    ).join(`
`),
                  )
                }
              >
                复制预览
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      <div className="admin-drawer-foot-actions">
        <Button size="sm" onClick={onClose}>
          关闭
        </Button>
      </div>
    </div>
  ) : undefined;
  return (
    <Drawer
      open={!!target}
      title={title}
      description={description}
      size="wide"
      footer={footer}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {c ? (
          <>
            <div className="lm-drawer-meta">
              <Badge tone={LEVEL_TONES[c.level] || "neutral"}>{LEVEL_LABELS[c.level] || c.level}</Badge>
              {c.live ? (
                <Badge tone="danger">仍在发生</Badge>
              ) : (
                <Badge tone="neutral">{formatAgo(c.lastAt)}已停止</Badge>
              )}
              <span>
                {"共 "}
                {c.count}
                {" 次"}
              </span>
              <span>·</span>
              <span>
                {"首次 "}
                {formatLogTime(c.firstAt)}
              </span>
              <span>·</span>
              <span>
                {"最近 "}
                {formatLogTime(c.lastAt)}
              </span>
              <span>·</span>
              <span>
                {"来源 "}
                {c.source}
              </span>
            </div>
            {c.nodes.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h3 className="lm-drawer-section-title">涉及节点（{c.nodes.length}）</h3>
                <div className="flex flex-wrap gap-1.5">
                  {c.nodes.map((o) => (
                    <a href={`/stats/${encodeURIComponent(o.sid)}`} className="no-underline" key={o.sid}>
                      <Badge tone="neutral">{o.name}</Badge>
                    </a>
                  ))}
                </div>
              </section>
            ) : null}
            <section className="flex flex-col gap-2">
              <h3 className="lm-drawer-section-title">最近的原文</h3>
              <div className="flex flex-col gap-2.5">
                {c.samples.map((o, d) => (
                  <div className="flex flex-col gap-1" key={`${o.timestamp}-${d}`}>
                    <div className="lm-table-time">{formatLogTime(o.timestamp)}</div>
                    <div className="surface-tile lm-mono-box">
                      <pre className="lm-mono">
                        <HighlightText text={o.message} query={searchQuery} />
                      </pre>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        ) : null}
        {w ? (
          <>
            <div className="lm-drawer-meta">
              <Badge tone={LEVEL_TONES[w.level] || "neutral"}>{LEVEL_LABELS[w.level] || w.level}</Badge>
              <span className="lm-table-time">{formatLogTime(w.timestamp)}</span>
              <span>·</span>
              <span>
                {"来源 "}
                {w.source}
              </span>
              <span>·</span>
              <span>{SOURCE_LABELS[w.type] || w.type}日志</span>
            </div>
            <div className="surface-tile lm-mono-box">
              <pre className="lm-mono">
                <HighlightText text={w.message} query={searchQuery} />
              </pre>
            </div>
          </>
        ) : null}
        {C ? (
          <>
            <div className="lm-drawer-meta">
              <Badge tone={isActiveLogFile(C.name) ? "success" : "neutral"}>
                {isActiveLogFile(C.name) ? "正在写入" : "历史"}
              </Badge>
              <span>
                {"最后写入 "}
                {formatLogTime(C.modified)}
              </span>
              <span>·</span>
              <span>
                {"最近 "}
                {O.length}
                {" 条"}
              </span>
            </div>
            {T.loading ? (
              <CA count={6} />
            ) : T.error ? (
              <R
                error={T.error}
                fallbackTitle={readErrorMessage(T.error, "日志文件")}
                onRetry={() => void T.reload()}
              />
            ) : O.length === 0 ? (
              <EmptyState kind="empty" title="该文件无日志记录" size="compact" />
            ) : (
              <div className="surface-tile lm-mono-box lm-file-preview-box">
                {O.map((o, d) => {
                  const children = String(o.level || o.type || "INFO").toUpperCase();
                  return (
                    <div className="lm-preview-line" data-level={children} key={d}>
                      <span className="lm-preview-time">{formatLogTime(o.timestamp)}</span>
                      <span className="lm-preview-level" data-level={children}>
                        {children}
                      </span>
                      <span className="lm-preview-msg">{o.message}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Drawer>
  );
}
const HOUR_SELECT_OPTIONS = HOUR_OPTIONS.map((n) => ({
  value: String(n.value),
  label: n.label,
}));
const LEVEL_SELECT_OPTIONS = LEVEL_OPTIONS.map((n) => ({
  value: n.value,
  label: n.label,
}));
const PAGE_SIZE_OPTIONS = PAGE_SIZES.map((n) => ({
  value: String(n),
  label: pageSizeLabel(n),
}));
function RefreshAlert({ message, onRetry }) {
  return (
    <div className="lm-refresh-alert">
      <output>{refreshErrorText(message)}</output>
      <Button size="sm" onClick={onRetry}>
        重试
      </Button>
    </div>
  );
}
function QueryView({
  view,
  onViewChange,
  hours,
  onHoursChange,
  source,
  onSourceChange,
  sources,
  writeMode,
  problemsData,
  problemsLoading,
  problemsError,
  problemsErrorMessage,
  problemsSearch,
  onProblemsSearchChange,
  problemsStatus,
  onProblemsStatusChange,
  problemsPage,
  problemsPageSize,
  onProblemsPageChange,
  onProblemsPageSizeChange,
  onRefreshProblems,
  onOpenProblem,
  entriesData,
  entriesLoading,
  entriesError,
  entriesErrorMessage,
  entriesSearch,
  entriesSearchDraft,
  onEntriesSearchDraftChange,
  levels,
  onLevelsChange,
  problemKey,
  problemTitle,
  onClearProblemFilter,
  onClearEntriesFilters,
  entriesPage,
  entriesPageSize,
  onEntriesPageChange,
  onEntriesPageSizeChange,
  following,
  onToggleFollow,
  autoScroll,
  onToggleAutoScroll,
  onRefreshEntries,
  onOpenEntry,
}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!(!following || !autoScroll || view !== "entries")) {
      if (ref.current) {
        ref.current.scrollTop = 0;
      }
    }
  }, [entriesData?.items, following, autoScroll, view]);
  const ke = problemsData?.groups ?? [];
  const Pe = useMemo(
    () => filterProblems(ke, problemsStatus, problemsSearch),
    [ke, problemsStatus, problemsSearch],
  );
  const { items, safePage } = useMemo(
    () => paginate(Pe, problemsPage, problemsPageSize),
    [Pe, problemsPage, problemsPageSize],
  );
  const re = entriesData?.items ?? [];
  const { items: items_1, safePage: safePage_1 } = useMemo(
    () => paginate(re, entriesPage, entriesPageSize),
    [re, entriesPage, entriesPageSize],
  );
  const M = useMemo(
    () => [
      {
        value: "",
        label: "全部来源",
      },
      ...sources.map((s) => ({
        value: s,
        label: s,
      })),
    ],
    [sources],
  );
  const Ue = view === "problems" ? !!problemsData?.truncated : !!entriesData?.truncated;
  const I = problemsData?.liveCount ?? 0;
  const se = entriesData?.matched;
  const Le = writeMode && writeMode !== "all" ? WRITE_MODE_STATUS[writeMode] : null;
  const items_2 = [
    {
      id: "problems",
      label: "问题",
      count: problemsData ? ke.length : undefined,
      countLoading: problemsLoading && !problemsData,
    },
    {
      id: "entries",
      label: "原始记录",
      count: typeof se === "number" ? se : undefined,
      countLoading: entriesLoading && !entriesData && view === "entries",
    },
  ];
  const x = [
    {
      key: "title",
      title: "问题",
      mobilePrimary: true,
      render: (s) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Badge tone={LEVEL_TONES[s.level] || "neutral"}>{LEVEL_LABELS[s.level] || s.level}</Badge>
            <span className="lm-cell-title">
              <HighlightText text={problemTitleText(s.title)} query={problemsSearch} />
            </span>
          </div>
          <span className="lm-cell-meta">
            {s.source}
            {" · 首次 "}
            {formatLogTime(s.firstAt)}
          </span>
        </div>
      ),
    },
    {
      key: "nodes",
      title: "涉及节点",
      width: "180px",
      render: (s) => {
        if (s.nodes.length === 0) {
          return <span className="lm-muted">—</span>;
        }
        return (
          <div className="lm-node-list">
            <Badge tone="neutral">{s.nodes[0]?.name}</Badge>
            {s.nodes.length > 1 ? <Badge tone="neutral">+{s.nodes.length - 1}</Badge> : null}
          </div>
        );
      },
    },
    {
      key: "spark",
      title: "时间分布",
      width: "132px",
      mobileHidden: true,
      render: (s) => {
        const A = Math.max(1, ...s.buckets);
        return (
          <div className="lm-spark" role="img" data-level={s.level} aria-label="时间分布">
            {s.buckets.map((ie, fe) => {
              const Ke = ie ? Math.max(20, Math.round((ie / A) * 100)) : 10;
              return (
                <span
                  className="lm-spark-bar"
                  style={{
                    height: `${Ke}%`,
                  }}
                  data-hit={ie ? "true" : undefined}
                  key={fe}
                />
              );
            })}
          </div>
        );
      },
    },
    {
      key: "count",
      title: "次数",
      width: "72px",
      align: "right",
      cellClassName: "lm-cell-count",
      render: (s) => s.count,
    },
    {
      key: "state",
      title: "状态",
      width: "118px",
      render: (s) => {
        if (s.live) {
          return <Badge tone="danger">仍在发生</Badge>;
        }
        return <span className="lm-muted">{formatAgo(s.lastAt)}已停止</span>;
      },
    },
  ];
  const pe = [
    {
      key: "time",
      title: "时间",
      width: "140px",
      render: (s) => <span className="lm-table-time">{formatLogTime(s.timestamp)}</span>,
    },
    {
      key: "level",
      title: "级别",
      width: "78px",
      render: (s) => (
        <Badge tone={LEVEL_TONES[s.level] || "neutral"}>{LEVEL_LABELS[s.level] || s.level}</Badge>
      ),
    },
    {
      key: "source",
      title: "来源",
      width: "140px",
      render: (s) => <span className="lm-cell-source">{s.source}</span>,
    },
    {
      key: "message",
      title: "内容",
      mobilePrimary: true,
      render: (s) => (
        <span className="lm-entry-msg">
          <HighlightText
            text={
              s.message.split(`
`)[0] || ""
            }
            query={entriesSearch}
          />
        </span>
      ),
    },
  ];
  return (
    <Card padded={false}>
      <div className="lm-subtabs-row">
        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <SubTabs items={items_2} value={view} onChange={onViewChange} ariaLabel="日志视图" />
          {I > 0 ? (
            <Badge tone="danger" dot>
              {I}
              {" 仍在发生"}
            </Badge>
          ) : null}
        </div>
      </div>
      {Ue ? (
        <div className="px-4 pt-3">
          <Banner tone="info">日志量过大，仅读取了最近一部分。缩短时间范围可查看全部</Banner>
        </div>
      ) : null}
      {view === "problems" ? (
        <div>
          <div className="lm-toolbar-wrap">
            <ListToolbar
              search={problemsSearch}
              onSearchChange={onProblemsSearchChange}
              searchPlaceholder="搜索问题内容或节点名"
              searchAriaLabel="搜索问题"
              filters={
                <>
                  <Select
                    size="sm"
                    ariaLabel="时间范围"
                    className="lm-select"
                    value={String(hours)}
                    options={HOUR_SELECT_OPTIONS}
                    onChange={(s) => onHoursChange(Number(s) || 24)}
                  />
                  <Select
                    size="sm"
                    ariaLabel="来源"
                    className="lm-select"
                    value={source}
                    options={M}
                    onChange={onSourceChange}
                  />
                  <Select
                    size="sm"
                    ariaLabel="状态"
                    className="lm-select"
                    value={problemsStatus}
                    options={[
                      {
                        value: "",
                        label: "全部状态",
                      },
                      {
                        value: "live",
                        label: "仍在发生",
                      },
                      {
                        value: "stopped",
                        label: "已停止",
                      },
                    ]}
                    onChange={(s) => onProblemsStatusChange(s)}
                  />
                  <Select
                    size="sm"
                    ariaLabel="每页条数"
                    className="lm-select"
                    value={String(problemsPageSize)}
                    options={PAGE_SIZE_OPTIONS}
                    onChange={(s) => onProblemsPageSizeChange(normalizeSize(s, 20))}
                  />
                </>
              }
              actions={
                <Button
                  size="sm"
                  icon="refresh"
                  aria-label="刷新问题"
                  data-tooltip="刷新"
                  onClick={onRefreshProblems}
                >
                  刷新
                </Button>
              }
            />
          </div>
          {problemsError && !problemsData && !problemsLoading ? (
            <div className="p-5">
              <R
                error={problemsError}
                fallbackTitle={problemsErrorMessage || "问题归类加载失败"}
                onRetry={onRefreshProblems}
              />
            </div>
          ) : (
            <>
              {problemsError && problemsData ? (
                <RefreshAlert message={problemsErrorMessage} onRetry={onRefreshProblems} />
              ) : null}
              <DataTable
                rows={items}
                columns={x}
                rowKey={(s) => s.key}
                tableClassName="lm-fixed-table"
                rowClassName="lm-row"
                rowProps={(s) => ({
                  tabIndex: 0,
                  onKeyDown: (A) => {
                    if (A.key === "Enter" || A.key === " ") {
                      A.preventDefault();
                      onOpenProblem(s);
                    }
                  },
                })}
                onRowClick={onOpenProblem}
                loading={problemsLoading && !problemsData}
                skeletonCount={5}
                ariaLabel="问题归类列表"
                empty={
                  ke.length > 0
                    ? {
                        title: "没有符合条件的问题",
                        action: {
                          label: "清除筛选",
                          onClick: () => {
                            onProblemsSearchChange("");
                            onProblemsStatusChange("");
                          },
                        },
                      }
                    : Le
                      ? {
                          title: "这段时间没有错误和警告记录",
                          reason: `日志记录已受限（${Le.text}），记录可能不完整`,
                        }
                      : {
                          title: "这段时间没有错误和警告",
                        }
                }
              />
              {Pe.length > 0 ? (
                <Pagination
                  totalItems={Pe.length}
                  currentPage={safePage}
                  pageSize={problemsPageSize}
                  ariaLabel="日志分页"
                  onPageChange={onProblemsPageChange}
                />
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div>
          <div className="lm-toolbar-wrap">
            <ListToolbar
              search={entriesSearchDraft}
              onSearchChange={onEntriesSearchDraftChange}
              searchPlaceholder="搜索日志内容"
              searchAriaLabel="搜索日志"
              filters={
                <>
                  <Select
                    size="sm"
                    ariaLabel="时间范围"
                    className="lm-select"
                    value={String(hours)}
                    options={HOUR_SELECT_OPTIONS}
                    onChange={(s) => onHoursChange(Number(s) || 24)}
                  />
                  <Select
                    size="sm"
                    ariaLabel="来源"
                    className="lm-select"
                    value={source}
                    options={M}
                    onChange={onSourceChange}
                  />
                  <Select
                    size="sm"
                    ariaLabel="级别"
                    className="lm-select"
                    value={levels}
                    options={LEVEL_SELECT_OPTIONS}
                    onChange={onLevelsChange}
                  />
                  <Select
                    size="sm"
                    ariaLabel="每页条数"
                    className="lm-select"
                    value={String(entriesPageSize)}
                    options={PAGE_SIZE_OPTIONS}
                    onChange={(s) => onEntriesPageSizeChange(normalizeSize(s, 50))}
                  />
                </>
              }
              actions={
                <>
                  <Button
                    size="sm"
                    icon={following ? "pause" : "follow"}
                    aria-pressed={following}
                    data-tooltip="每 5 秒取一次最新记录"
                    onClick={onToggleFollow}
                  >
                    {following ? "跟随中" : "跟随最新"}
                  </Button>
                  {following ? (
                    <Button
                      size="sm"
                      icon="scroll-top"
                      aria-pressed={autoScroll}
                      data-tooltip="新记录到达时自动滚动到顶部"
                      onClick={onToggleAutoScroll}
                    >
                      自动滚动
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    icon="refresh"
                    aria-label="刷新日志"
                    data-tooltip="刷新"
                    onClick={onRefreshEntries}
                  >
                    刷新
                  </Button>
                </>
              }
            />
            {problemKey ? (
              <div className="lm-problem-filter">
                <span className="lm-muted">只看这一类：</span>
                <span className="lm-filter-text">{problemTitle}</span>
                <Button variant="ghost" size="sm" onClick={onClearProblemFilter}>
                  看全部
                </Button>
              </div>
            ) : null}
          </div>
          {entriesError && !entriesData && (following || !entriesLoading) ? (
            <div className="p-5">
              <R
                error={entriesError}
                fallbackTitle={entriesErrorMessage || "日志记录加载失败"}
                onRetry={onRefreshEntries}
              />
            </div>
          ) : (
            <>
              {entriesError && entriesData ? (
                <RefreshAlert message={entriesErrorMessage} onRetry={onRefreshEntries} />
              ) : null}
              <div ref={ref} className="lm-entries-scroll">
                <DataTable
                  rows={items_1}
                  columns={pe}
                  rowKey={(s, A) => `${s.timestamp}-${A}`}
                  tableClassName="lm-fixed-table"
                  rowClassName="lm-row"
                  rowProps={(s) => ({
                    "data-level": s.level,
                    tabIndex: 0,
                    onKeyDown: (A) => {
                      if (A.key === "Enter" || A.key === " ") {
                        A.preventDefault();
                        onOpenEntry(s);
                      }
                    },
                  })}
                  onRowClick={onOpenEntry}
                  loading={entriesLoading && !entriesData}
                  skeletonCount={5}
                  ariaLabel="原始日志列表"
                  empty={{
                    title: "没有符合条件的记录",
                    action:
                      entriesSearch || source || problemKey || levels !== "ERROR,WARN,INFO"
                        ? {
                            label: "清除筛选",
                            onClick: () => {
                              onEntriesSearchDraftChange("");
                              onClearEntriesFilters();
                            },
                          }
                        : undefined,
                  }}
                />
              </div>
              {entriesData && entriesData.matched > re.length ? (
                <p className="lm-limit-note">
                  {"仅显示最新 "}
                  {re.length}
                  {" 条，共 "}
                  {entriesData.matched} 条。缩短时间范围或添加关键词可查看更早记录。
                </p>
              ) : null}
              {re.length > 0 ? (
                <Pagination
                  totalItems={re.length}
                  currentPage={safePage_1}
                  pageSize={entriesPageSize}
                  ariaLabel="日志分页"
                  onPageChange={onEntriesPageChange}
                />
              ) : null}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
function SpaceView({
  stats,
  statsLoaded,
  statsError,
  statsErrorMessage,
  actionBusy = false,
  filesSearch,
  onFilesSearchChange,
  filesKind,
  onFilesKindChange,
  filesPage,
  filesPageSize,
  onFilesPageChange,
  onFilesPageSizeChange,
  onRefreshStats,
  onPreviewFile,
  onDownloadFile,
  onRequestRotate,
  onRequestClean,
}) {
  const $ = useMemo(
    () => (stats?.files ?? []).slice().sort((G, ue) => Date.parse(ue.modified) - Date.parse(G.modified)),
    [stats?.files],
  );
  const v = useMemo(() => filterFiles($, filesKind, filesSearch), [$, filesKind, filesSearch]);
  const { items, safePage } = useMemo(
    () => paginate(v, filesPage, filesPageSize),
    [v, filesPage, filesPageSize],
  );
  const o = stats?.lifecycle ?? {};
  const d = o.thresholds ?? {};
  const N = stats?.fileOutput?.mode;
  const Z = N && N in WRITE_MODE_STATUS ? N : "all";
  const U = WRITE_MODE_STATUS[Z];
  const D = d.hardCap || 0;
  const K = stats?.totalSize ?? 0;
  const te = D ? Math.min(100, Math.max(1, (K / D) * 100)) : 0;
  const Se = K >= (d.critical ?? Infinity) ? "critical" : K >= (d.warning ?? Infinity) ? "warning" : "normal";
  const le = [
    {
      value: d.warning,
      label: "自动删过期日志",
    },
    {
      value: d.critical,
      label: "只记警告和错误",
    },
    {
      value: d.hardCap,
      label: "停止记录",
    },
  ].filter((h) => !!(D && h.value));
  const X = o.retentionDays ?? {};
  const de = X.system
    ? `系统、错误 ${X.system} 天 · 通知、接口 ${X.notification} 天 · 性能 ${X.performance} 天`
    : "-";
  const ze = o.maxFileSize
    ? `单个文件满 ${formatFileSize(o.maxFileSize)} 自动归档，归档文件按保留天数清理`
    : "-";
  const o_lastCleanup = o.lastCleanup;
  const Y = o_lastCleanup
    ? `${formatAgo(o_lastCleanup.at)}，删除 ${o_lastCleanup.deletedCount} 个文件，释放 ${formatFileSize(o_lastCleanup.freedSpace)}`
    : "主控启动后每小时检查一次，尚未到检查时间";
  const W = [
    {
      key: "name",
      title: "文件",
      mobilePrimary: true,
      render: (h) => {
        const G = isActiveLogFile(h.name);
        return (
          <div className="flex items-center gap-2 min-w-0">
            <span className="lm-cell-title lm-file-name">{h.name}</span>
            <Badge tone={G ? "success" : "neutral"}>{G ? "正在写入" : "历史"}</Badge>
          </div>
        );
      },
    },
    {
      key: "type",
      title: "类型",
      width: "76px",
      render: (h) => SOURCE_LABELS[h.type] || "其他",
    },
    {
      key: "size",
      title: "大小",
      width: "96px",
      align: "right",
      cellClassName: "lm-cell-size",
      render: (h) => formatFileSize(h.size),
    },
    {
      key: "modified",
      title: "最后写入",
      width: "146px",
      render: (h) => <span className="lm-table-time">{formatLogTime(h.modified)}</span>,
    },
    {
      key: "actions",
      title: <span className="sr-only">操作</span>,
      width: "260px",
      align: "right",
      cellClassName: "text-right",
      render: (h) => {
        const G = isActiveLogFile(h.name);
        return (
          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
            <Button
              variant="ghost"
              size="sm"
              icon="preview"
              data-tooltip="查看日志原文"
              onClick={() => onPreviewFile(h)}
            >
              查看
            </Button>
            <Button size="sm" icon="download" onClick={() => onDownloadFile(h)}>
              下载
            </Button>
            {G ? (
              <Button
                size="sm"
                icon="archive"
                disabled={actionBusy}
                data-tooltip="当前内容存为 .1，之后写入新文件"
                onClick={() => onRequestRotate(h)}
              >
                归档
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];
  const me = !!(statsError && !stats);
  const Ce = !!(statsError && stats);
  const k = !statsLoaded && !me;
  const B = useEmerge(k);
  return (
    <div className="flex flex-col gap-4">
      <Card
        title="占用空间"
        subtitle="系统自动归档和清理，通常无需手动处理"
        icon="database"
        actions={
          stats ? (
            <Badge tone={U.tone}>{U.text}</Badge>
          ) : statsLoaded ? null : (
            <Badge tone="neutral">读取中</Badge>
          )
        }
      >
        {me ? (
          <R
            error={statsError}
            fallbackTitle={statsErrorMessage || "日志统计加载失败"}
            onRetry={onRefreshStats}
          />
        ) : (
          <>
            {Ce ? (
              <div className="lm-refresh-alert lm-refresh-alert--card">
                <output>{refreshErrorText(statsErrorMessage)}</output>
                <Button size="sm" onClick={onRefreshStats}>
                  重试
                </Button>
              </div>
            ) : null}
            <div className="surface-tile lm-space-overview" aria-busy={k || undefined}>
              <div className="flex items-baseline gap-2.5 flex-wrap">
                {k ? (
                  <>
                    <span className="ds-skel-inline lm-space-skel-total" aria-hidden="true" />
                    <span className="ds-skel-inline lm-space-skel-count" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <span className={`lm-space-total${B ? " ds-value-emerge" : ""}`}>
                      {formatFileSize(stats?.totalSize)}
                    </span>
                    <span className={`lm-muted${B ? " ds-value-emerge" : ""}`}>
                      {stats?.totalFiles ?? 0}
                      {" 个文件"}
                    </span>
                  </>
                )}
              </div>
              <div className="lm-space-meter">
                <div className="lm-space-meter-track">
                  {k ? (
                    <span
                      className="ds-skel-inline lm-space-skel-meter"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className={`lm-space-meter-fill${B ? " ds-value-emerge" : ""}`}
                      data-level={Se}
                      style={{
                        width: `${te}%`,
                      }}
                    />
                  )}
                </div>
                {k ? (
                  <ol className="lm-space-meter-marks" aria-hidden="true">
                    <li
                      style={{
                        left: "25%",
                      }}
                    >
                      <span className="ds-skel-inline lm-space-skel-mark" />
                    </li>
                    <li
                      style={{
                        left: "50%",
                      }}
                    >
                      <span className="ds-skel-inline lm-space-skel-mark" />
                    </li>
                    <li
                      style={{
                        left: "100%",
                      }}
                    >
                      <span className="ds-skel-inline lm-space-skel-mark" />
                    </li>
                  </ol>
                ) : le.length > 0 ? (
                  <ol
                    className={`lm-space-meter-marks${B ? " ds-value-emerge" : ""}`}
                    aria-label="自动处理的阈值"
                  >
                    {le.map((h) => (
                      <li
                        style={{
                          left: `${(h.value / D) * 100}%`,
                        }}
                        key={h.label}
                      >
                        <span>
                          {formatFileSize(h.value)} {h.label}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
              <dl className="lm-space-dl">
                <div>
                  <dt>保留时间</dt>
                  <dd className={B ? "ds-value-emerge" : undefined}>
                    {k ? <span className="ds-skel-inline lm-space-skel-dd" aria-hidden="true" /> : de}
                  </dd>
                </div>
                <div>
                  <dt>自动归档</dt>
                  <dd className={B ? "ds-value-emerge" : undefined}>
                    {k ? <span className="ds-skel-inline lm-space-skel-dd" aria-hidden="true" /> : ze}
                  </dd>
                </div>
                <div>
                  <dt>最近一次自动清理</dt>
                  <dd className={B ? "ds-value-emerge" : undefined}>
                    {k ? <span className="ds-skel-inline lm-space-skel-dd" aria-hidden="true" /> : Y}
                  </dd>
                </div>
              </dl>
            </div>
          </>
        )}
      </Card>
      <Card title="日志文件" subtitle="下载或查看单个日志文件原文" icon="files" padded={false}>
        <div className="lm-toolbar-wrap">
          <ListToolbar
            search={filesSearch}
            onSearchChange={onFilesSearchChange}
            searchPlaceholder="搜索文件名"
            searchAriaLabel="搜索日志文件"
            filters={
              <>
                <Select
                  size="sm"
                  ariaLabel="文件状态"
                  className="lm-select"
                  value={filesKind}
                  options={[
                    {
                      value: "",
                      label: "全部文件",
                    },
                    {
                      value: "active",
                      label: "正在写入",
                    },
                    {
                      value: "history",
                      label: "历史文件",
                    },
                  ]}
                  onChange={(h) => onFilesKindChange(h)}
                />
                <Select
                  size="sm"
                  ariaLabel="每页条数"
                  className="lm-select"
                  value={String(filesPageSize)}
                  options={PAGE_SIZES.map((h) => ({
                    value: String(h),
                    label: pageSizeLabel(h),
                  }))}
                  onChange={(h) => onFilesPageSizeChange(normalizeSize(h, 20))}
                />
              </>
            }
            actions={
              <Button
                size="sm"
                icon="refresh"
                aria-label="刷新文件"
                data-tooltip="刷新"
                onClick={onRefreshStats}
              >
                刷新
              </Button>
            }
          />
        </div>
        {me ? (
          <div className="p-5">
            <R
              error={statsError}
              fallbackTitle={statsErrorMessage || "日志统计加载失败"}
              onRetry={onRefreshStats}
            />
          </div>
        ) : (
          <>
            {Ce ? (
              <div className="lm-refresh-alert">
                <output>{refreshErrorText(statsErrorMessage)}</output>
                <Button size="sm" onClick={onRefreshStats}>
                  重试
                </Button>
              </div>
            ) : null}
            <DataTable
              rows={items}
              columns={W}
              rowKey={(h) => h.path || h.name}
              rowClassName="lm-row"
              loading={!statsLoaded}
              skeletonCount={4}
              ariaLabel="日志文件列表"
              empty={{
                title: $.length ? "没有符合条件的文件" : "没有日志文件",
                action:
                  filesSearch || filesKind
                    ? {
                        label: "清除筛选",
                        onClick: () => {
                          onFilesSearchChange("");
                          onFilesKindChange("");
                        },
                      }
                    : undefined,
              }}
            />
            {v.length > 0 ? (
              <Pagination
                totalItems={v.length}
                currentPage={safePage}
                pageSize={filesPageSize}
                ariaLabel="日志文件分页"
                onPageChange={onFilesPageChange}
              />
            ) : null}
          </>
        )}
      </Card>
      <Card
        title="清空全部日志"
        subtitle="删除所有归档和往月日志，并清空本月日志。删除后无法恢复，正在排查的问题会丢失线索"
        icon="clear"
        actions={
          <Button size="sm" tone="danger" icon="clear" disabled={actionBusy} onClick={onRequestClean}>
            清空日志
          </Button>
        }
      >
        {null}
      </Card>
    </div>
  );
}
const LIVE_POLL_MS = 5000;
function LogManagementPage(n) {
  const t = useAdminLocation();
  const a = useMemo(() => readInitialPageData(), []);
  const r = useMemo(() => pendingPageData(), []);
  const [m, i] = useState(() => initialView(t.hash));
  const [u, f] = useState("problems");
  const [y, onHoursChange] = useState(24);
  const [c, w] = useState("");
  const [sources, E] = useState(() => {
    const set = new Set();
    for (const g of a?.problems?.groups ?? []) {
      if (g.source) {
        set.add(g.source);
      }
    }
    return [...set].sort();
  });
  const [T, z] = useState("");
  const [problemsStatus, F] = useState("");
  const [problemsPage, v] = useState(1);
  const [problemsPageSize, J] = useState(() => loadPageSize("log-problems", 20));
  const [o, d] = useState("");
  const [N, Z] = useState("");
  const [U, D] = useState("ERROR,WARN,INFO");
  const [K, te] = useState("");
  const [problemTitle, le] = useState("");
  const [entriesPage, de] = useState(1);
  const [entriesPageSize, ae] = useState(() => loadPageSize("log-entries", 50));
  const [Y, W] = useState(false);
  const [autoScroll, Ce] = useState(true);
  const [filesSearch, B] = useState("");
  const [filesKind, G] = useState("");
  const [filesPage, he] = useState(1);
  const [filesPageSize, ke] = useState(() => loadPageSize("log-files", 20));
  const [target, Ee] = useState(null);
  const [Oe, He] = useState(false);
  const [M, Ue] = useState(false);
  const [I, se] = useState(null);
  const [Le, rn] = useState(0);
  const x = useRef(null);
  const pe = useRef(m);
  pe.current = m;
  const s = useRef(N);
  s.current = N;
  const A = useRef(!!a?.stats);
  const ie = useRef(!!a?.problems);
  useEffect(() => {
    if (a) {
      clearPrefetch();
    }
  }, [a]);
  const fe = useCallback(() => {
    A.current = true;
    ie.current = true;
    clearPrefetch();
  }, []);
  const [Ke, We] = useState(() => {
    if (a?.problems) {
      return {
        key: "24||0",
        data: a.problems,
      };
    }
    return null;
  });
  const [Rn, Re] = useState(null);
  const [$n, Ge] = useState(null);
  const [xn, ge] = useState(null);
  const sn = useCallback((l) => {
    E((g) => {
      const b = new Set(g);
      let _ = false;
      for (const V of l) {
        if (V.source && !b.has(V.source)) {
          b.add(V.source);
          _ = true;
        }
      }
      if (_) {
        return [...b].sort();
      }
      return g;
    });
  }, []);
  const oe = useQuery(
    async (l) => {
      if (!A.current) {
        A.current = true;
        const g = takePrefetchedStats();
        if (g) {
          const b = await g.catch(() => null);
          if (b) {
            return b;
          }
        } else if (r) {
          try {
            const b = await r;
            if (b?.stats) {
              return b.stats;
            }
          } catch {}
        }
      }
      return fetchLogStats(l);
    },
    [],
    {
      initialData: a?.stats ?? undefined,
      keepPrevious: true,
    },
  );
  const De = oe.data ?? null;
  const statsLoaded = !!De || (!oe.loading && !!oe.error);
  const oe_error = oe.error;
  const statsErrorMessage = oe_error ? readErrorMessage(oe_error, "日志统计") : "";
  const be = `${y}|${c}|${Le}`;
  const Ve = m === "query" && u === "problems";
  const Tn = Ke?.key === be;
  const In = useQuery(
    async (l) => {
      const g = be;
      try {
        if (!ie.current && Le === 0 && y === 24 && c === "") {
          ie.current = true;
          const _ = takePrefetchedProblems();
          const V = _
            ? await _.catch(() => null)
            : r
              ? await r.then((xe) => xe?.problems ?? null).catch(() => null)
              : null;
          if (!l.aborted && V) {
            sn(V.groups ?? []);
            We({
              key: g,
              data: V,
            });
            Re(null);
            return V;
          }
        }
        const b = await fetchProblems(
          {
            hours: y,
            source: c,
          },
          l,
        );
        if (!l.aborted) {
          sn(b.groups ?? []);
          We({
            key: g,
            data: b,
          });
          Re(null);
        }
        return b;
      } catch (error) {
        if (!l.aborted) {
          Re({
            key: g,
            error,
          });
        }
        throw error;
      }
    },
    [be],
    {
      enabled: Ve && !Tn,
      keepPrevious: true,
    },
  );
  useEffect(() => {
    v(1);
  }, [y, c]);
  useEffect(() => {
    if (!Ve) {
      We((l) => {
        if (l && l.key !== be) {
          return null;
        }
        return l;
      });
      Re((l) => {
        if (l && l.key !== be) {
          return null;
        }
        return l;
      });
    }
  }, [Ve, be]);
  const problemsData = Tn ? Ke.data : null;
  const problemsError = Rn?.key === be ? Rn.error : null;
  const problemsErrorMessage = problemsError ? readErrorMessage(problemsError, "问题归类") : "";
  const problemsLoading = In.loading || (Ve && !problemsData && !problemsError);
  const we = `${y}|${U}|${c}|${o}|${K}|${Le}`;
  const $e = m === "query" && u === "entries";
  const dn = $n?.key === we;
  const Qe = useQuery(
    async (l) => {
      const g = we;
      try {
        const b = await fetchEntries(
          {
            hours: y,
            levels: U,
            source: c,
            q: o,
            problem: K,
            limit: 1000,
          },
          l,
        );
        if (!l.aborted) {
          sn(b.items ?? []);
          Ge({
            key: g,
            data: b,
          });
          ge(null);
        }
        return b;
      } catch (error) {
        if (!l.aborted) {
          ge({
            key: g,
            error,
          });
        }
        throw error;
      }
    },
    [we],
    {
      enabled: $e && (!dn || Y),
      keepPrevious: true,
      pollMs: () => {
        if (Y) {
          return LIVE_POLL_MS;
        }
        return 0;
      },
    },
  );
  useEffect(() => {
    de(1);
  }, [y, U, c, o, K]);
  useEffect(() => {
    if (!$e) {
      Ge((l) => {
        if (l && l.key !== we) {
          return null;
        }
        return l;
      });
      ge((l) => {
        if (l && l.key !== we) {
          return null;
        }
        return l;
      });
    }
  }, [$e, we]);
  const entriesData = dn ? $n.data : null;
  const entriesError = xn?.key === we ? xn.error : null;
  const entriesErrorMessage = entriesError ? readErrorMessage(entriesError, "日志记录") : "";
  const entriesLoading = Qe.loading || ($e && !entriesData && !entriesError);
  const mn = useCallback(() => {
    if (x.current !== null) {
      window.clearTimeout(x.current);
      x.current = null;
    }
    d(s.current);
  }, []);
  useEffect(() => {
    if (!$e || N === o) {
      return;
    }
    const l = window.setTimeout(() => {
      x.current = null;
      d(N);
    }, 260);
    x.current = l;
    return () => {
      window.clearTimeout(l);
      if (x.current === l) {
        x.current = null;
      }
    };
  }, [$e, N, o]);
  useEffect(() => {
    rememberView(pe.current, {
      updateHash: false,
    });
  }, []);
  const un = useCallback(
    (l, g = {}) => {
      mn();
      pe.current = l;
      i(l);
      rememberView(l, g);
      if (l !== "query") {
        W(false);
      }
      if (l === "space") {
        fe();
        oe.reload();
      }
    },
    [fe, mn, oe.reload],
  );
  const hn = useRef(un);
  hn.current = un;
  useEffect(() => {
    const l = parseViewHash(t.hash);
    if (l && l !== pe.current) {
      hn.current(l, {
        updateHash: false,
      });
    }
  }, [t.hash]);
  useEffect(() => {
    const l = () => {
      const g = parseViewHash(window.location.hash);
      if (g && g !== pe.current) {
        hn.current(g, {
          updateHash: false,
        });
      }
    };
    window.addEventListener("hashchange", l);
    return () => window.removeEventListener("hashchange", l);
  }, []);
  const onViewChange = (l) => {
    mn();
    f(l);
    if (l !== "entries") {
      W(false);
    }
  };
  const onEntriesSearchChange = useCallback((l) => {
    if (x.current !== null) {
      window.clearTimeout(x.current);
      x.current = null;
    }
    Z(l);
    d(l);
  }, []);
  const onShowProblemEntries = (l) => {
    Ge(null);
    ge(null);
    te(l.key);
    le(l.title);
    D("ERROR,WARN");
    i("query");
    rememberView("query", {
      updateHash: true,
    });
    f("entries");
  };
  const onClearEntriesFilters = useCallback(() => {
    if (x.current !== null) {
      window.clearTimeout(x.current);
      x.current = null;
    }
    Z("");
    d("");
    w("");
    D("ERROR,WARN,INFO");
    te("");
    le("");
  }, []);
  const ot = async () => {
    if (!Oe) {
      He(true);
      n_2("正在生成排障文件…", "info");
      try {
        await downloadSupportBundle(y);
        n_2("排障文件已下载", "success");
      } catch (error) {
        const g = d_1(error, "生成排障文件", {
          read: true,
          overrides: {
            network: "无法连接主控，排障文件未生成",
          },
        });
        if (g.kind !== "canceled") {
          n_2(g.message || "生成排障文件失败", "error");
        }
      } finally {
        He(false);
      }
    }
  };
  const onDownloadFile = (l) => {
    downloadLogFile(l.name).catch((g) => {
      const b = d_1(g, "下载日志文件", {
        read: true,
        overrides: {
          network: "无法连接主控，日志文件未下载",
        },
      });
      if (b.kind !== "canceled") {
        n_2(b.message || "下载日志文件失败", "error");
      }
    });
  };
  const dt = useCallback(() => {
    ie.current = true;
    clearPrefetch();
    invalidatePageData("/admin/log-management");
    We(null);
    Re(null);
    Ge(null);
    ge(null);
    rn((l) => l + 1);
  }, []);
  const mt = async () => {
    if (!I || M) {
      return;
    }
    const l = I.kind === "clean";
    const g = l ? "清空日志" : "归档日志文件";
    const b = l ? "日志已清空" : "已归档";
    const _ = async () => {
      fe();
      if (l) {
        dt();
      } else {
        invalidatePageData("/admin/log-management");
      }
      await oe.reload();
    };
    Ue(true);
    try {
      if (l) {
        await cleanLogs();
      } else {
        await rotateLogFile(I.file.path);
      }
      n_2(b, "success");
      se(null);
      await _();
    } catch (error) {
      const xe = d_1(error, g);
      if (xe.kind !== "canceled") {
        n_2(xe.message, xe.kind === "unknown" ? "warning" : "error");
      }
      if (xe.kind === "unknown") {
        se(null);
        await _();
      }
    } finally {
      Ue(false);
    }
  };
  const onRequestRotate = (l) => {
    if (!M) {
      se({
        kind: "rotate",
        file: l,
      });
    }
  };
  const onRequestClean = () => {
    if (!M) {
      se({
        kind: "clean",
      });
    }
  };
  const pn = De?.fileOutput?.mode;
  const writeMode = pn && pn in WRITE_MODE_STATUS ? pn : De ? "all" : "";
  const badge = writeMode ? (
    <Badge tone={WRITE_MODE_STATUS[writeMode].tone} dot>
      {WRITE_MODE_STATUS[writeMode].text}
    </Badge>
  ) : statsLoaded ? null : (
    <Badge tone="neutral">读取中</Badge>
  );
  return (
    <div className="admin-entry-stack min-w-0" data-admin-page-view="log-management">
      <PageHeader
        title="日志管理"
        badge={badge}
        actions={
          <Button
            variant="primary"
            icon="package-export"
            disabled={Oe}
            data-tooltip="含版本、运行环境、问题汇总和错误原文，已去掉密钥与 IP，可发给作者排查"
            onClick={() => void ot()}
          >
            {Oe ? "正在生成…" : "下载排障文件"}
          </Button>
        }
      >
        <SubTabs
          variant="line"
          transition
          items={[
            {
              id: "query",
              label: "查日志",
            },
            {
              id: "space",
              label: "空间与文件",
            },
          ]}
          value={m}
          onChange={(l) =>
            un(l, {
              updateHash: true,
            })
          }
          ariaLabel="日志管理视图"
        />
      </PageHeader>
      <TabPanel tabKey={m} className="admin-entry-stack min-w-0">
        {m === "query" ? (
          <QueryView
            view={u}
            onViewChange={onViewChange}
            hours={y}
            onHoursChange={onHoursChange}
            source={c}
            onSourceChange={w}
            sources={sources}
            writeMode={writeMode}
            problemsData={problemsData}
            problemsLoading={problemsLoading}
            problemsError={problemsError}
            problemsErrorMessage={problemsErrorMessage}
            problemsSearch={T}
            onProblemsSearchChange={(l) => {
              z(l);
              v(1);
            }}
            problemsStatus={problemsStatus}
            onProblemsStatusChange={(l) => {
              F(l);
              v(1);
            }}
            problemsPage={problemsPage}
            problemsPageSize={problemsPageSize}
            onProblemsPageChange={v}
            onProblemsPageSizeChange={(l) => {
              J(l);
              v(1);
              storePageSize("log-problems", l);
            }}
            onRefreshProblems={() => {
              fe();
              Re(null);
              In.reload();
            }}
            onOpenProblem={(group) =>
              Ee({
                kind: "problem",
                group,
              })
            }
            entriesData={entriesData}
            entriesLoading={entriesLoading}
            entriesError={entriesError}
            entriesErrorMessage={entriesErrorMessage}
            entriesSearch={o}
            entriesSearchDraft={N}
            onEntriesSearchDraftChange={Z}
            onEntriesSearchChange={onEntriesSearchChange}
            levels={U}
            onLevelsChange={D}
            problemKey={K}
            problemTitle={problemTitle}
            onClearProblemFilter={() => {
              te("");
              le("");
            }}
            onClearEntriesFilters={onClearEntriesFilters}
            entriesPage={entriesPage}
            entriesPageSize={entriesPageSize}
            onEntriesPageChange={de}
            onEntriesPageSizeChange={(l) => {
              ae(l);
              de(1);
              storePageSize("log-entries", l);
            }}
            following={Y}
            onToggleFollow={() => {
              const l = !Y;
              W(l);
              if (l && !dn && !Qe.loading) {
                ge(null);
                Qe.reload();
              }
            }}
            autoScroll={autoScroll}
            onToggleAutoScroll={() => Ce((l) => !l)}
            onRefreshEntries={() => {
              ge(null);
              Qe.reload();
            }}
            onOpenEntry={(entry) =>
              Ee({
                kind: "entry",
                entry,
              })
            }
          />
        ) : (
          <SpaceView
            stats={De}
            statsLoaded={statsLoaded}
            statsError={oe_error}
            statsErrorMessage={statsErrorMessage}
            actionBusy={M}
            filesSearch={filesSearch}
            onFilesSearchChange={(l) => {
              B(l);
              he(1);
            }}
            filesKind={filesKind}
            onFilesKindChange={(l) => {
              G(l);
              he(1);
            }}
            filesPage={filesPage}
            filesPageSize={filesPageSize}
            onFilesPageChange={he}
            onFilesPageSizeChange={(l) => {
              ke(l);
              he(1);
              storePageSize("log-files", l);
            }}
            onRefreshStats={() => {
              fe();
              oe.reload({
                keepError: !De,
              });
            }}
            onPreviewFile={(l) =>
              Ee({
                kind: "file",
                file: l,
              })
            }
            onDownloadFile={onDownloadFile}
            onRequestRotate={onRequestRotate}
            onRequestClean={onRequestClean}
          />
        )}
      </TabPanel>
      <LogDetailDrawer
        target={target}
        hours={y}
        searchQuery={u === "problems" ? T : o}
        onShowProblemEntries={onShowProblemEntries}
        onClose={() => Ee(null)}
      />
      <ConfirmDialog
        open={!!I}
        title={I?.kind === "clean" ? "清空全部日志" : "立即归档"}
        message={
          I?.kind === "clean"
            ? "会删除所有归档和往月日志，并清空本月日志。删除后无法恢复，正在排查的问题会丢失线索。"
            : I?.kind === "rotate"
              ? `把「${I.file.name}」当前内容存为归档文件，之后的日志写入新文件`
              : ""
        }
        confirmLabel={I?.kind === "clean" ? (M ? "清空中…" : "确认清空") : M ? "归档中…" : "确认归档"}
        tone="danger"
        busy={M}
        onCancel={() => {
          if (!M) {
            se(null);
          }
        }}
        onConfirm={() => void mt()}
      />
    </div>
  );
}
export function prefetch(n, t) {
  return prefetchLogs();
}
export { LogManagementPage as default };
