import { fetchJSON as a_1, HttpError as H, describeRequestError as d_1 } from "../app/http";
import {
  normalizeHttpUrl,
  normalizeInstallScriptUrl,
  publicPanelUrl,
  EnrollWorkbench,
} from "./EnrollWorkbench";
import { useState, useMemo, Fragment, useEffect, useRef, useCallback } from "react";
import { Dialog as D_1, toast as n_1 } from "../app/ui-core";
import { StateView as S_2, StateLines as CA_3 } from "../app/State";
import { useAdminBootstrap } from "./admin";
import {
  useEmerge,
  useAdminLocation,
  pendingPageData,
  invalidatePageData,
  invalidateResources,
  readInitialPageData,
} from "./admin-router";
import { Icon as I } from "../app/Icon";
import {
  SubTabs,
  TabPanel,
  Select,
  Checkbox,
  Badge,
  ListToolbar,
  Card,
  Pagination,
  FormField,
  Drawer,
  PageHeader,
} from "./admin-core";
import "../app/runtime";
import "../app/format";
import "../app/traffic-libs";
import "../app/shared-utils";
import "../app/shared-libs";
function serverId(n) {
  return String(n?._id || n?.id || "");
}
function serverName(n) {
  return n.name || n.hostname || "未命名节点";
}
function serverIp(n) {
  return n.data?.ssh?.host || n.ip || "未知 IP";
}
function serverSystem(n) {
  return n.data?.system || n.system || "未知";
}
function apiPort(n) {
  const a = n.api_port ?? n.data?.api?.port ?? null;
  if (typeof a === "number" && Number.isFinite(a)) {
    return a;
  }
  return null;
}
function isOnline(n) {
  return !!(n.stat && !n.stat.offline);
}
function isOffline(n) {
  return !!(n.stat && n.stat.offline === true && n.stat.unknown !== true);
}
function serverMatches(n, a) {
  const i = a.trim().toLowerCase();
  if (i) {
    return [n.name, n.hostname, n.ip, n.system, n.data?.system, n.data?.ssh?.host].some(
      (h) => !!(h && h.toLowerCase().includes(i)),
    );
  }
  return true;
}
function formatLastCheck(n, a = Date.now()) {
  if (!n) {
    return "从未检查";
  }
  const i = new Date(n * 1000);
  if (Number.isNaN(i.getTime())) {
    return "从未检查";
  }
  const o = Math.floor((a - i.getTime()) / 1000);
  if (o < 60) {
    return "刚刚";
  }
  if (o < 3600) {
    return `${Math.floor(o / 60)} 分钟前`;
  }
  if (o < 86400) {
    return `${Math.floor(o / 3600)} 小时前`;
  }
  if (o < 604800) {
    return `${Math.floor(o / 86400)} 天前`;
  }
  const h = String(i.getMonth() + 1).padStart(2, "0");
  const g = String(i.getDate()).padStart(2, "0");
  const v = String(i.getHours()).padStart(2, "0");
  const p = String(i.getMinutes()).padStart(2, "0");
  return `${h}-${g} ${v}:${p}`;
}
function formatDiscoveredAt(n) {
  if (!n) {
    return "未知";
  }
  const a = new Date(n);
  if (Number.isNaN(a.getTime())) {
    return "未知";
  }
  const i = a.getFullYear();
  const o = String(a.getMonth() + 1).padStart(2, "0");
  const h = String(a.getDate()).padStart(2, "0");
  const g = String(a.getHours()).padStart(2, "0");
  const v = String(a.getMinutes()).padStart(2, "0");
  return `${i}-${o}-${h} ${g}:${v}`;
}
function formatClock(n) {
  if (!n || !Number.isFinite(n)) {
    return "";
  }
  const a = new Date(n);
  if (Number.isNaN(a.getTime())) {
    return "";
  }
  const i = String(a.getHours()).padStart(2, "0");
  const o = String(a.getMinutes()).padStart(2, "0");
  const h = String(a.getSeconds()).padStart(2, "0");
  return `${i}:${o}:${h}`;
}
function mergePendingRows(n, a, i, o = {}) {
  const h = o.clearDone === true;
  const g = new Map(a.map((p) => [serverId(p), p]));
  const v = [];
  for (const p of n) {
    const w = serverId(p);
    const z = i.get(w)?.kind;
    if (g.has(w)) {
      v.push(g.get(w));
      g.delete(w);
    } else if (!h && (z === "approved" || z === "rejected" || z === "approving")) {
      v.push(p);
    }
  }
  for (const p of g.values()) {
    v.push(p);
  }
  return v;
}
function isOkResponse(n) {
  return !!(n && (n.success === true || n.code === 1));
}
function unwrapResponse(n, a, i = "GET") {
  if (!isOkResponse(n)) {
    throw new H(n?.message || n?.msg || a, 200, n, i);
  }
  return n?.data;
}
function noCache(n) {
  const a = n.includes("?") ? "&" : "?";
  return `${n}${a}t=${Date.now()}`;
}
function normalizeConfig(n) {
  const a = n && typeof n === "object" ? n : {};
  const defaultCommunicationMode = a.defaultCommunicationMode === "passive" ? "passive" : "active";
  const o = Number(a.defaultAgentPort);
  const defaultAgentPort = Number.isInteger(o) && o >= 1 && o <= 65535 ? o : 9999;
  const enrollmentValidityMinutes =
    a.enrollmentValidityMinutes === null
      ? null
      : Number.isInteger(Number(a.enrollmentValidityMinutes)) && Number(a.enrollmentValidityMinutes) > 0
        ? Number(a.enrollmentValidityMinutes)
        : 30;
  const defaultReportServer = normalizeHttpUrl(
    typeof a.defaultReportServer === "string" ? a.defaultReportServer : "",
  );
  const agentDownloadModeError =
    typeof a.agent_download_mode_error === "string"
      ? a.agent_download_mode_error.trim()
      : typeof a.agentDownloadModeError === "string"
        ? a.agentDownloadModeError.trim()
        : "";
  const w =
    typeof a.agent_download_mode === "string"
      ? a.agent_download_mode.trim().toLowerCase()
      : typeof a.agentDownloadMode === "string"
        ? a.agentDownloadMode.trim().toLowerCase()
        : "";
  const agentDownloadMode = agentDownloadModeError
    ? null
    : w === "smart" || w === "github" || w === "panel"
      ? w
      : null;
  const panelDownloadEnabled = agentDownloadModeError
    ? null
    : agentDownloadMode !== null
      ? agentDownloadMode !== "github"
      : typeof a.panelDownloadEnabled === "boolean"
        ? a.panelDownloadEnabled
        : null;
  return {
    defaultCommunicationMode,
    defaultAgentPort,
    enrollmentValidityMinutes,
    reportServerUrl: normalizeHttpUrl(typeof a.reportServerUrl === "string" ? a.reportServerUrl : ""),
    defaultGroup:
      typeof a.defaultGroup === "string" && a.defaultGroup.trim() ? a.defaultGroup.trim() : "default",
    requireApproval: a.requireApproval !== false,
    currentEnrollmentGrantId:
      typeof a.currentEnrollmentGrantId === "string" ? a.currentEnrollmentGrantId.trim() : "",
    installScriptUrl: normalizeInstallScriptUrl(
      typeof a.installScriptUrl === "string" ? a.installScriptUrl : "",
    ),
    agentDownloadMode,
    panelDownloadEnabled,
    ...(agentDownloadModeError
      ? {
          agentDownloadModeError,
        }
      : {}),
    ...(defaultReportServer
      ? {
          defaultReportServer,
        }
      : {}),
  };
}
function normalizeGroups(n) {
  if (!Array.isArray(n)) {
    return [];
  }
  const a = [];
  for (const i of n) {
    if (!i || typeof i !== "object") {
      continue;
    }
    const o = i;
    const id = String(o.id ?? o._id ?? "").trim();
    if (!id) {
      continue;
    }
    const name = String(o.name ?? "").trim() || id;
    a.push({
      id,
      name,
    });
  }
  return a;
}
async function fetchConfig(n) {
  const a = await a_1(noCache("/api/admin/autodiscovery/config"), {
    signal: n,
    cache: "no-store",
  });
  return normalizeConfig(unwrapResponse(a, "获取接入设置失败", "GET"));
}
async function fetchGroups(n) {
  const a = await a_1(noCache("/api/groups"), {
    signal: n,
    cache: "no-store",
  });
  return normalizeGroups(unwrapResponse(a, "获取分组列表失败", "GET"));
}
async function fetchPending(n) {
  const a = await a_1(noCache("/admin/autodiscovery/pending"), {
    signal: n,
    cache: "no-store",
  });
  const i = unwrapResponse(a, "读取待审核节点失败", "GET");
  if (Array.isArray(i)) {
    return i;
  }
  return [];
}
async function fetchDiscovered(n) {
  const a = await a_1(noCache("/admin/autodiscovery/discovered"), {
    signal: n,
    cache: "no-store",
  });
  const i = unwrapResponse(a, "读取已发现节点失败", "GET");
  if (Array.isArray(i)) {
    return i;
  }
  return [];
}
async function fetchPendingDetail(n, a) {
  const i = await a_1(noCache(`/admin/autodiscovery/pending/${encodeURIComponent(n)}`), {
    signal: a,
    cache: "no-store",
  });
  const o = unwrapResponse(i, "读取节点详情失败", "GET");
  if (!o) {
    throw new H("读取节点详情失败", 404, i, "GET");
  }
  return o;
}
async function fetchServerDetail(n, a) {
  const i = await a_1(noCache(`/admin/autodiscovery/server/${encodeURIComponent(n)}`), {
    signal: a,
    cache: "no-store",
  });
  const o = unwrapResponse(i, "读取节点详情失败", "GET");
  if (!o) {
    throw new H("读取节点详情失败", 404, i, "GET");
  }
  return o;
}
async function approveServer(n, a = {}) {
  const i = await a_1(`/admin/autodiscovery/approve/${encodeURIComponent(n)}`, {
    method: "POST",
    body: JSON.stringify({
      approved: true,
      ...a,
    }),
  });
  unwrapResponse(i, "批准节点失败", "POST");
}
async function rejectServer(n, a = {}) {
  const i = await a_1(`/admin/autodiscovery/reject/${encodeURIComponent(n)}`, {
    method: "POST",
    keepalive: a.keepalive,
  });
  unwrapResponse(i, "拒绝节点失败", "POST");
}
async function deleteServer(n) {
  const a = await a_1(`/admin/autodiscovery/delete/${encodeURIComponent(n)}`, {
    method: "POST",
  });
  unwrapResponse(a, "删除节点失败", "POST");
}
async function clearAllPending() {
  const n = await a_1("/admin/autodiscovery/clear-all-pending", {
    method: "POST",
  });
  if (!isOkResponse(n)) {
    throw new H(n?.message || "拒绝全部节点失败", 200, n, "POST");
  }
  return {
    count: Number(n.count ?? 0),
  };
}
async function clearOfflineDiscovered() {
  const n = await a_1("/admin/autodiscovery/clear-offline-discovered", {
    method: "POST",
  });
  if (!isOkResponse(n)) {
    throw new H(n?.message || "删除离线节点失败", 200, n, "POST");
  }
  return {
    count: Number(n.count ?? 0),
    notDeletedCount: Number(n.notDeletedCount ?? 0),
    message: typeof n.message === "string" ? n.message : "",
  };
}
async function checkApprovedElsewhere(n) {
  try {
    if ((await fetchPending()).some((o) => serverId(o) === n)) {
      return false;
    }
    if ((await fetchDiscovered()).some((o) => serverId(o) === n)) {
      return true;
    }
    return null;
  } catch {
    return null;
  }
}
async function isGoneFromDiscovered(n) {
  try {
    return !(await fetchDiscovered()).some((i) => serverId(i) === n);
  } catch {
    return null;
  }
}
async function fetchAll(n) {
  const [config, groups, pending, discovered] = await Promise.all([
    fetchConfig(n),
    fetchGroups(n),
    fetchPending(n),
    fetchDiscovered(n),
  ]);
  return {
    config,
    groups,
    pending,
    discovered,
  };
}
const PAGE_SIZES = [10, 20, 50, 100, "all"];
const PENDING_PAGE_SIZE_KEY = "nodelux.adminList.autodiscovery-pending.pageSize";
const DISCOVERED_PAGE_SIZE_KEY = "nodelux.adminList.autodiscovery-discovered.pageSize";
const LEGACY_PAGE_SIZE_KEY = "autodiscovery_page_size";
const SKELETON_ROWS = [
  {
    name: "62%",
    host: "48%",
    sys: "68%",
    time: "76%",
  },
  {
    name: "50%",
    host: "42%",
    sys: "56%",
    time: "68%",
  },
  {
    name: "70%",
    host: "54%",
    sys: "64%",
    time: "72%",
  },
  {
    name: "56%",
    host: "46%",
    sys: "60%",
    time: "70%",
  },
];
function parsePageSize(n) {
  if (!n) {
    return null;
  }
  if (n === "all") {
    return "all";
  }
  const a = Number(n);
  if (a === 10 || a === 20 || a === 50 || a === 100) {
    return a;
  }
  return null;
}
function loadPageSize(n, a) {
  if (typeof localStorage === "undefined") {
    return a;
  }
  try {
    if (n === DISCOVERED_PAGE_SIZE_KEY) {
      const o = localStorage.getItem(LEGACY_PAGE_SIZE_KEY);
      if (o && !localStorage.getItem(DISCOVERED_PAGE_SIZE_KEY)) {
        const h = parsePageSize(o);
        if (h !== null) {
          localStorage.setItem(DISCOVERED_PAGE_SIZE_KEY, String(h));
        }
      }
      if (o !== null) {
        localStorage.removeItem(LEGACY_PAGE_SIZE_KEY);
      }
    }
    const i = parsePageSize(localStorage.getItem(n));
    if (i !== null) {
      return i;
    }
  } catch {}
  return a;
}
function storePageSize(n, a) {
  if (!(typeof localStorage === "undefined")) {
    try {
      localStorage.setItem(n, String(a));
    } catch {}
  }
}
function isSelectablePending(n, pendingRowStates) {
  const i = pendingRowStates.get(n)?.kind;
  return !i || i === "failed";
}
function ListPagination({ total, page, pageSize, onPageChange }) {
  const pageSize_1 = pageSize === "all" ? Math.max(1, total) : pageSize;
  return (
    <Pagination
      totalItems={total}
      currentPage={page}
      pageSize={pageSize_1}
      ariaLabel="接入节点分页"
      onPageChange={onPageChange}
    />
  );
}
function AutodiscoveryLists({
  activeTab,
  pendingRows,
  pendingLoaded,
  pendingLoading,
  pendingError,
  pendingUpdatedAt,
  pendingRowStates,
  pendingSelected,
  pendingBatchRunning,
  pendingBatchProgress,
  discoveredRows,
  discoveredLoaded,
  discoveredLoading,
  discoveredError,
  discoveredUpdatedAt,
  onTabChange,
  onRefreshPending,
  onRefreshDiscovered,
  onTogglePendingSelection,
  onTogglePendingPageSelection,
  onClearPendingSelection,
  onApproveSingle,
  onRejectSingle,
  onUndoReject,
  onApproveBatch,
  onRejectBatch,
  onClearAllPending,
  onClearOfflineDiscovered,
  onDeleteDiscovered,
  onViewDetail,
}) {
  const [ze, Ee] = useState(1);
  const [J, qe] = useState(() => loadPageSize(PENDING_PAGE_SIZE_KEY, 20));
  const [Me, be] = useState(1);
  const [Z, ve] = useState(() => loadPageSize(DISCOVERED_PAGE_SIZE_KEY, 10));
  const [le, $e] = useState("");
  const ye = useMemo(
    () => pendingRows.map((l) => serverId(l)).filter((l) => isSelectablePending(l, pendingRowStates)),
    [pendingRows, pendingRowStates],
  );
  const He = J === "all" ? Math.max(1, pendingRows.length) : J;
  const Ge = Math.max(1, Math.ceil(pendingRows.length / He));
  const we = Math.min(ze, Ge);
  const je = useMemo(() => {
    if (J === "all") {
      return pendingRows;
    }
    const l = (we - 1) * J;
    return pendingRows.slice(l, l + J);
  }, [pendingRows, we, J]);
  const W = useMemo(
    () => je.map((l) => serverId(l)).filter((l) => isSelectablePending(l, pendingRowStates)),
    [je, pendingRowStates],
  );
  const Re = useMemo(() => W.filter((l) => pendingSelected.has(l)).length, [W, pendingSelected]);
  const checked = W.length > 0 && Re === W.length;
  const indeterminate = Re > 0 && Re < W.length;
  const L = useMemo(() => {
    if (le.trim()) {
      return discoveredRows.filter((l) => serverMatches(l, le));
    }
    return discoveredRows;
  }, [discoveredRows, le]);
  const st = Z === "all" ? Math.max(1, L.length) : Z;
  const Ye = Math.max(1, Math.ceil(L.length / st));
  const xe = Math.min(Me, Ye);
  const ke = useMemo(() => {
    if (Z === "all") {
      return L;
    }
    const l = (xe - 1) * Z;
    return L.slice(l, l + Z);
  }, [L, xe, Z]);
  const ot = pendingBatchRunning || pendingSelected.size > 0;
  const U = !pendingLoaded && pendingLoading;
  const E = !discoveredLoaded && discoveredLoading;
  const Ne = useEmerge(U);
  const lt = useEmerge(E);
  const items = useMemo(
    () => [
      {
        id: "pending",
        label: "待审核",
        count: pendingLoaded ? ye.length : undefined,
        countLoading: U,
      },
      {
        id: "discovered",
        label: "已发现",
        count: discoveredLoaded ? discoveredRows.length : undefined,
        countLoading: E,
      },
    ],
    [pendingLoaded, U, ye.length, discoveredLoaded, E, discoveredRows.length],
  );
  return (
    <Card title="接入节点">
      <div className="aud-nodes-wrap">
        <SubTabs
          variant="line"
          transition
          ariaLabel="节点状态"
          items={items}
          value={activeTab}
          onChange={onTabChange}
        />
        <TabPanel tabKey={activeTab}>
          {activeTab === "pending" ? (
            <div className="aud-node-panel" role="tabpanel" aria-label="待审核节点">
              <div className="aud-list-toolbar">
                <div className="aud-toolbar-left">
                  {ot ? (
                    <div className="aud-selection-bar" aria-live="polite">
                      <span className="aud-selection-count">
                        {pendingBatchRunning
                          ? pendingBatchProgress || "正在处理…"
                          : `已选 ${pendingSelected.size} 台`}
                      </span>
                      {pendingBatchRunning ? null : (
                        <div className="aud-selection-actions">
                          <button
                            type="button"
                            className="ds-button"
                            data-size="sm"
                            data-variant="primary"
                            onClick={() => onApproveBatch([...pendingSelected])}
                          >
                            批准所选
                          </button>
                          <button
                            type="button"
                            className="ds-button"
                            data-size="sm"
                            data-tone="danger"
                            onClick={() => onRejectBatch([...pendingSelected])}
                          >
                            拒绝所选
                          </button>
                          <button
                            type="button"
                            className="ds-button"
                            data-size="sm"
                            data-variant="ghost"
                            onClick={onClearPendingSelection}
                          >
                            取消选择
                          </button>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
                <div className="aud-toolbar-actions">
                  <Select
                    size="sm"
                    className="aud-page-size"
                    ariaLabel="每页显示条数"
                    value={String(J)}
                    options={PAGE_SIZES.map((l) => ({
                      value: String(l),
                      label: l === "all" ? "全部" : `${l} 条/页`,
                    }))}
                    onChange={(l) => {
                      const b = parsePageSize(l) ?? 20;
                      qe(b);
                      Ee(1);
                      storePageSize(PENDING_PAGE_SIZE_KEY, b);
                    }}
                  />
                  {ye.length > 0 ? (
                    <>
                      <button
                        type="button"
                        className="ds-button"
                        data-size="sm"
                        data-variant="primary"
                        disabled={pendingBatchRunning}
                        onClick={() => onApproveBatch(ye)}
                      >
                        <I name="approve-all" size="sm" />
                        <span>{`全部批准（${ye.length}）`}</span>
                      </button>
                      <button
                        type="button"
                        className="ds-button"
                        data-size="sm"
                        data-tone="danger"
                        disabled={pendingBatchRunning}
                        onClick={onClearAllPending}
                      >
                        <I name="reject" size="sm" />
                        <span>全部拒绝</span>
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    disabled={pendingLoading}
                    onClick={onRefreshPending}
                  >
                    <I name="refresh" size="sm" spin={pendingLoading} />
                    <span>刷新</span>
                  </button>
                </div>
              </div>
              {pendingLoaded && pendingError ? (
                <div className="aud-alert" data-tone="danger" role="alert">
                  <span className="aud-alert-text">
                    {`刷新待审核列表失败：${pendingError}`}
                    {formatClock(pendingUpdatedAt)
                      ? `（下方仍为 ${formatClock(pendingUpdatedAt)} 的上次结果）`
                      : "（下方仍为上次结果）"}
                  </span>
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    disabled={pendingLoading}
                    onClick={onRefreshPending}
                  >
                    <I name="refresh" size="xs" spin={pendingLoading} />
                    <span>重试</span>
                  </button>
                </div>
              ) : null}
              {!U && pendingError && !pendingLoaded ? (
                <S_2
                  kind="error"
                  title="待审核节点加载失败"
                  reason={pendingError}
                  onRetry={onRefreshPending}
                />
              ) : !U && pendingRows.length === 0 ? (
                <S_2 kind="empty" title="暂无待审核节点" reason="新设备运行安装命令后出现在此处" />
              ) : (
                <>
                  <div className="aud-table-wrap">
                    <table className="aud-table aud-table-pending">
                      <thead>
                        <tr>
                          <th scope="col" className="aud-col-check">
                            <Checkbox
                              ariaLabel="全选当前页"
                              checked={checked}
                              indeterminate={indeterminate}
                              disabled={U || W.length === 0 || pendingBatchRunning}
                              onChange={(l) => onTogglePendingPageSelection(W, l)}
                            />
                          </th>
                          <th scope="col">节点</th>
                          <th scope="col">系统</th>
                          <th scope="col">状态</th>
                          <th scope="col">发现时间</th>
                          <th scope="col" className="aud-col-actions">
                            <span className="sr-only">操作</span>
                          </th>
                        </tr>
                      </thead>
                      {U ? (
                        <tbody aria-busy="true" data-table-loading="true">
                          {SKELETON_ROWS.map((l, b) => (
                            <tr className="aud-table-row admin-table-skel-row" key={`pending-skel-${b}`}>
                              <td className="aud-col-check" data-label="选择">
                                <span
                                  className="ds-skel-inline admin-table-skel-check"
                                  data-shape="control"
                                  aria-hidden="true"
                                />
                              </td>
                              <td data-label="节点">
                                <div className="aud-skel-stack">
                                  <span
                                    className="ds-skel-inline admin-table-skel-bar"
                                    style={{
                                      width: l.name,
                                    }}
                                    aria-hidden="true"
                                  />
                                  <span
                                    className="ds-skel-inline aud-skel-sub"
                                    style={{
                                      width: l.host,
                                    }}
                                    aria-hidden="true"
                                  />
                                </div>
                              </td>
                              <td data-label="系统">
                                <span
                                  className="ds-skel-inline admin-table-skel-bar"
                                  style={{
                                    width: l.sys,
                                  }}
                                  aria-hidden="true"
                                />
                              </td>
                              <td data-label="状态">
                                <span
                                  className="ds-skel-inline aud-skel-badge"
                                  data-shape="pill"
                                  aria-hidden="true"
                                />
                              </td>
                              <td data-label="发现时间">
                                <span
                                  className="ds-skel-inline admin-table-skel-bar"
                                  style={{
                                    width: l.time,
                                  }}
                                  aria-hidden="true"
                                />
                              </td>
                              <td className="aud-col-actions" data-label="操作">
                                <div className="aud-row-actions">
                                  <span
                                    className="ds-skel-inline aud-skel-action"
                                    data-shape="control"
                                    aria-hidden="true"
                                  />
                                  <span
                                    className="ds-skel-inline aud-skel-action"
                                    data-shape="control"
                                    aria-hidden="true"
                                  />
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      ) : (
                        <tbody className={Ne ? "ds-value-emerge" : undefined}>
                          {je.map((l) => {
                            const b = serverId(l);
                            const m = serverName(l);
                            const A = serverIp(l);
                            const B = apiPort(l);
                            const $ = isOnline(l);
                            const N = pendingRowStates.get(b);
                            const ne = N?.kind;
                            const f = isSelectablePending(b, pendingRowStates);
                            const checked_1 = f && pendingSelected.has(b);
                            const F = ne === "approved" || ne === "rejected" || ne === "rejecting";
                            const disabled = ne === "approving" || pendingBatchRunning;
                            return (
                              <tr
                                className="aud-table-row"
                                data-selected={checked_1 ? "true" : undefined}
                                data-done={F ? "true" : undefined}
                                onClick={(j) => {
                                  if (!(F || j.target.closest("button, a, input, label"))) {
                                    onViewDetail(b, true);
                                  }
                                }}
                                key={b}
                              >
                                <td className="aud-col-check" data-label="选择">
                                  <Checkbox
                                    ariaLabel={`选择 ${m}`}
                                    checked={checked_1}
                                    disabled={!f || pendingBatchRunning}
                                    onChange={(j) => onTogglePendingSelection(b, j)}
                                  />
                                </td>
                                <td data-label="节点">
                                  <div className="aud-node-primary">
                                    <span className="aud-node-name">{m}</span>
                                    {B !== null && B !== 9999 ? <Badge tone="neutral">:{B}</Badge> : null}
                                  </div>
                                  <span className="aud-node-sub aud-mono">{A}</span>
                                </td>
                                <td data-label="系统">
                                  <span className="aud-cell-text">{serverSystem(l)}</span>
                                </td>
                                <td data-label="状态">
                                  {N?.kind === "approving" ? (
                                    <Badge tone="accent" dot>
                                      正在批准…
                                    </Badge>
                                  ) : N?.kind === "approved" ? (
                                    <div className="aud-status-stack">
                                      <Badge tone="success">已批准</Badge>
                                      {N.groupName ? (
                                        <span className="aud-node-sub">已加入「{N.groupName}」</span>
                                      ) : null}
                                    </div>
                                  ) : N?.kind === "failed" ? (
                                    <div className="aud-status-stack">
                                      <Badge tone="danger">未处理</Badge>
                                      <span className="aud-node-sub" data-tooltip={N.message}>
                                        {N.message}
                                      </span>
                                    </div>
                                  ) : N?.kind === "rejecting" || N?.kind === "rejected" ? (
                                    <Badge tone="neutral">已拒绝</Badge>
                                  ) : (
                                    <Badge tone={$ ? "success" : "neutral"} dot>
                                      {$ ? "在线" : "待批准"}
                                    </Badge>
                                  )}
                                </td>
                                <td data-label="发现时间">
                                  <span className="aud-mono aud-cell-muted">
                                    {formatDiscoveredAt(l.data?.discoveryTime)}
                                  </span>
                                </td>
                                <td className="aud-col-actions" data-label="操作">
                                  <div className="aud-row-actions">
                                    {N?.kind === "approved" ? (
                                      <a
                                        className="ds-button"
                                        data-size="sm"
                                        data-variant="ghost"
                                        href={`/stats/${encodeURIComponent(b)}`}
                                      >
                                        查看节点
                                      </a>
                                    ) : N?.kind === "rejecting" ? (
                                      <>
                                        <span className="aud-row-note">
                                          {N.left}
                                          {" 秒后移除"}
                                        </span>
                                        <button
                                          type="button"
                                          className="ds-button"
                                          data-size="sm"
                                          onClick={() => onUndoReject(b)}
                                        >
                                          撤销
                                        </button>
                                      </>
                                    ) : N?.kind === "rejected" ? (
                                      <span className="aud-row-note">已移除</span>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          className="ds-button"
                                          data-size="sm"
                                          disabled={disabled}
                                          onClick={() => onApproveSingle(b)}
                                        >
                                          {N?.kind === "failed" ? "重试批准" : "批准"}
                                        </button>
                                        <button
                                          type="button"
                                          className="ds-button"
                                          data-size="sm"
                                          data-variant="ghost"
                                          disabled={disabled}
                                          onClick={() => onRejectSingle(b)}
                                        >
                                          拒绝
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      )}
                    </table>
                  </div>
                  {U ? null : (
                    <ListPagination total={pendingRows.length} page={we} pageSize={J} onPageChange={Ee} />
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="aud-node-panel" role="tabpanel" aria-label="已发现节点">
              <ListToolbar
                search={le}
                onSearchChange={(l) => {
                  $e(l);
                  be(1);
                }}
                searchPlaceholder="搜索名称、主机或系统"
                searchAriaLabel="搜索已发现节点"
                actions={
                  <>
                    <Select
                      size="sm"
                      className="aud-page-size"
                      ariaLabel="每页显示条数"
                      value={String(Z)}
                      options={PAGE_SIZES.map((l) => ({
                        value: String(l),
                        label: l === "all" ? "全部" : `${l} 条/页`,
                      }))}
                      onChange={(l) => {
                        const b = parsePageSize(l) ?? 10;
                        ve(b);
                        be(1);
                        storePageSize(DISCOVERED_PAGE_SIZE_KEY, b);
                      }}
                    />
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      data-tone="danger"
                      onClick={onClearOfflineDiscovered}
                    >
                      <I name="clear" size="sm" />
                      <span>删除离线节点</span>
                    </button>
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      disabled={discoveredLoading}
                      onClick={onRefreshDiscovered}
                    >
                      <I name="refresh" size="sm" spin={discoveredLoading} />
                      <span>刷新</span>
                    </button>
                  </>
                }
              />
              {discoveredLoaded && discoveredError ? (
                <div className="aud-alert" data-tone="danger" role="alert">
                  <span className="aud-alert-text">
                    {`刷新已发现列表失败：${discoveredError}`}
                    {formatClock(discoveredUpdatedAt)
                      ? `（下方仍为 ${formatClock(discoveredUpdatedAt)} 的上次结果）`
                      : "（下方仍为上次结果）"}
                  </span>
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    disabled={discoveredLoading}
                    onClick={onRefreshDiscovered}
                  >
                    <I name="refresh" size="xs" spin={discoveredLoading} />
                    <span>重试</span>
                  </button>
                </div>
              ) : null}
              {!E && discoveredError && !discoveredLoaded ? (
                <S_2
                  kind="error"
                  title="已发现节点加载失败"
                  reason={discoveredError}
                  onRetry={onRefreshDiscovered}
                />
              ) : !E && L.length === 0 ? (
                discoveredRows.length > 0 ? (
                  <S_2
                    kind="empty"
                    title="无匹配节点"
                    action={{
                      label: "清空搜索",
                      onClick: () => {
                        $e("");
                        be(1);
                      },
                    }}
                  />
                ) : (
                  <S_2 kind="empty" title="暂无已发现节点" />
                )
              ) : (
                <>
                  <div className="aud-table-wrap">
                    <table className="aud-table">
                      <thead>
                        <tr>
                          <th scope="col">节点</th>
                          <th scope="col">系统</th>
                          <th scope="col">状态</th>
                          <th scope="col">发现时间</th>
                          <th scope="col" className="aud-col-actions">
                            <span className="sr-only">操作</span>
                          </th>
                        </tr>
                      </thead>
                      {E ? (
                        <tbody aria-busy="true" data-table-loading="true">
                          {SKELETON_ROWS.map((l, b) => (
                            <tr className="aud-table-row admin-table-skel-row" key={`discovered-skel-${b}`}>
                              <td data-label="节点">
                                <div className="aud-skel-stack">
                                  <span
                                    className="ds-skel-inline admin-table-skel-bar"
                                    style={{
                                      width: l.name,
                                    }}
                                    aria-hidden="true"
                                  />
                                  <span
                                    className="ds-skel-inline aud-skel-sub"
                                    style={{
                                      width: l.host,
                                    }}
                                    aria-hidden="true"
                                  />
                                </div>
                              </td>
                              <td data-label="系统">
                                <span
                                  className="ds-skel-inline admin-table-skel-bar"
                                  style={{
                                    width: l.sys,
                                  }}
                                  aria-hidden="true"
                                />
                              </td>
                              <td data-label="状态">
                                <span
                                  className="ds-skel-inline aud-skel-badge"
                                  data-shape="pill"
                                  aria-hidden="true"
                                />
                              </td>
                              <td data-label="发现时间">
                                <span
                                  className="ds-skel-inline admin-table-skel-bar"
                                  style={{
                                    width: l.time,
                                  }}
                                  aria-hidden="true"
                                />
                              </td>
                              <td className="aud-col-actions" data-label="操作">
                                <div className="aud-row-actions">
                                  <span
                                    className="ds-skel-inline aud-skel-action"
                                    data-shape="control"
                                    aria-hidden="true"
                                  />
                                  <span
                                    className="ds-skel-inline aud-skel-action"
                                    data-shape="control"
                                    aria-hidden="true"
                                  />
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      ) : (
                        <tbody className={lt ? "ds-value-emerge" : undefined}>
                          {ke.map((l) => {
                            const b = serverId(l);
                            const m = serverName(l);
                            const A = serverIp(l);
                            const B = apiPort(l);
                            const $ = isOnline(l);
                            const N = l.stat?.unknown === true;
                            return (
                              <tr
                                className="aud-table-row"
                                onClick={(ne) => {
                                  if (!ne.target.closest("button, a, input, label")) {
                                    onViewDetail(b, false);
                                  }
                                }}
                                key={b}
                              >
                                <td data-label="节点">
                                  <div className="aud-node-primary">
                                    <span className="aud-node-name">{m}</span>
                                    {B !== null && B !== 9999 ? <Badge tone="neutral">:{B}</Badge> : null}
                                  </div>
                                  <span className="aud-node-sub aud-mono">{A}</span>
                                </td>
                                <td data-label="系统">
                                  <span className="aud-cell-text">{serverSystem(l)}</span>
                                </td>
                                <td data-label="状态">
                                  <div className="aud-status-stack">
                                    <Badge tone={N ? "neutral" : $ ? "success" : "danger"} dot>
                                      {N ? "待确认" : $ ? "在线" : "离线"}
                                    </Badge>
                                    <span className="aud-node-sub">
                                      {l.last_check_time ? formatLastCheck(l.last_check_time) : "从未检查"}
                                    </span>
                                    {!$ && l.last_online_time ? (
                                      <span className="aud-node-sub">
                                        {"最后在线 "}
                                        {formatLastCheck(l.last_online_time)}
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                                <td data-label="发现时间">
                                  <span className="aud-mono aud-cell-muted">
                                    {formatDiscoveredAt(l.data?.discoveryTime)}
                                  </span>
                                </td>
                                <td className="aud-col-actions" data-label="操作">
                                  <div className="aud-row-actions">
                                    <button
                                      type="button"
                                      className="ds-button"
                                      data-size="sm"
                                      data-variant="ghost"
                                      onClick={() => onViewDetail(b, false)}
                                    >
                                      <I name="preview" size="sm" />
                                      <span>详情</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="ds-button"
                                      data-size="sm"
                                      data-variant="ghost"
                                      data-tone="danger"
                                      onClick={() => onDeleteDiscovered(l)}
                                    >
                                      <I name="delete" size="sm" />
                                      <span>删除</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      )}
                    </table>
                  </div>
                  {E ? null : <ListPagination total={L.length} page={xe} pageSize={Z} onPageChange={be} />}
                </>
              )}
            </div>
          )}
        </TabPanel>
      </div>
    </Card>
  );
}
function ServerDetailDrawer({
  open,
  loading,
  server,
  isPending,
  groups,
  groupsError = "",
  onRetryGroups,
  approving,
  onApprove,
  onReject,
  onClose,
}) {
  const [T, M] = useState("");
  const [G, ee] = useState("");
  const [q, H] = useState("");
  const [te, S] = useState("");
  useEffect(() => {
    if (!server) {
      return;
    }
    const k = String(server.group_id || "").trim();
    const oe = groups.some((ze) => ze.id === k) ? k : "";
    M(oe);
    const Ce = server.data?.api?.mode;
    ee(Ce === true ? "active" : Ce === false ? "passive" : "");
    const O = apiPort(server);
    H(O !== null ? String(O) : "");
    S("");
  }, [server, groups]);
  function onClick() {
    if (groupsError && groups.length === 0) {
      S("分组列表加载失败，重试加载后再批准");
      return;
    }
    if (!T || (G !== "active" && G !== "passive")) {
      S("选择通讯模式与分组");
      return;
    }
    const api_port = Number(q);
    if (!Number.isInteger(api_port) || api_port < 1 || api_port > 65535) {
      S("API 端口需为 1 到 65535 之间的整数");
      return;
    }
    S("");
    onApprove({
      group_id: T,
      api_mode: G === "active",
      api_port,
    });
  }
  const title = server ? serverName(server) : "节点详情";
  const Y = server ? isOnline(server) : false;
  const De = server?.stat?.unknown === true;
  const Te = (() => {
    if (!server) {
      return "默认";
    }
    if (server.group_name) {
      return server.group_name;
    }
    const k = groups.find((oe) => oe.id === String(server.group_id || "").trim());
    if (k) {
      return k.name;
    }
    if (server.group && server.group !== server.group_id) {
      return server.group;
    }
    return "默认";
  })();
  const se = server?.data?.api?.key || server?.api_key || "未知";
  const ge = apiPort(server ?? {});
  return (
    <Drawer
      open={open}
      title={title}
      size="wide"
      busy={approving}
      onClose={onClose}
      footer={
        <div className="aud-drawer-footer-split">
          {isPending && server ? (
            <button
              type="button"
              className="ds-button"
              data-tone="danger"
              disabled={approving}
              onClick={onReject}
            >
              <I name="reject" size="sm" />
              <span>拒绝</span>
            </button>
          ) : (
            <span />
          )}
          <div className="aud-drawer-footer-actions">
            <button type="button" className="ds-button" disabled={approving} onClick={onClose}>
              关闭
            </button>
            {isPending && server ? (
              <button
                type="button"
                className="ds-button"
                data-variant="primary"
                disabled={approving}
                onClick={onClick}
              >
                <I name="approve" size="sm" />
                <span>{approving ? "正在批准…" : "批准"}</span>
              </button>
            ) : null}
          </div>
        </div>
      }
    >
      {loading || !server ? (
        <CA_3 count={6} />
      ) : (
        <div className="aud-detail-stack">
          <dl className="aud-detail-grid">
            <div className="aud-detail-item">
              <dt>主机名</dt>
              <dd>{serverName(server)}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>分组</dt>
              <dd>{Te}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>IP 地址</dt>
              <dd className="aud-mono">{serverIp(server)}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>API 端口</dt>
              <dd className="aud-mono">{ge !== null ? ge : "未知"}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>系统</dt>
              <dd>{serverSystem(server)}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>网络设备</dt>
              <dd>{server.data?.device || server.device || "未知"}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>版本</dt>
              <dd className="aud-mono">{server.data?.version || server.version || "未知"}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>发现时间</dt>
              <dd className="aud-mono">{formatDiscoveredAt(server.data?.discoveryTime)}</dd>
            </div>
            <div className="aud-detail-item">
              <dt>状态</dt>
              <dd>
                <Badge tone={De ? "neutral" : Y ? "success" : "danger"} dot>
                  {De ? "待确认" : Y ? "在线" : "离线"}
                </Badge>
              </dd>
            </div>
            <div className="aud-detail-item">
              <dt>最后在线</dt>
              <dd className="aud-mono">
                {server.last_online_time ? formatLastCheck(server.last_online_time) : "未知"}
              </dd>
            </div>
          </dl>
          {isPending ? (
            <>
              <div className="aud-detail-panel">
                <div className="aud-detail-panel-head">
                  <I name="group" size="sm" tone="muted" />
                  <span>分组</span>
                </div>
                {groupsError ? (
                  <div className="aud-alert" data-tone="danger" role="alert">
                    <span className="aud-alert-text">分组列表加载失败：{groupsError}</span>
                    {onRetryGroups ? (
                      <button type="button" className="ds-button" data-size="sm" onClick={onRetryGroups}>
                        <I name="refresh" size="xs" />
                        <span>重试</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <FormField label="加入分组" htmlFor="aud-detail-group">
                  <Select
                    id="aud-detail-group"
                    value={T}
                    placeholder="选择分组"
                    options={groups.map((k) => ({
                      value: k.id,
                      label: k.name,
                    }))}
                    onChange={(k) => {
                      M(k);
                      S("");
                    }}
                  />
                </FormField>
              </div>
              <div className="aud-detail-panel">
                <div className="aud-detail-panel-head">
                  <I name="arrows-left-right" size="sm" tone="muted" />
                  <span>通讯模式与 API 端口</span>
                </div>
                <div className="aud-detail-mode-block">
                  <div className="ds-segmented" role="radiogroup" aria-label="通讯模式">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={G === "active"}
                      onClick={() => {
                        ee("active");
                        S("");
                      }}
                    >
                      主动模式
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={G === "passive"}
                      onClick={() => {
                        ee("passive");
                        S("");
                      }}
                    >
                      被动模式
                    </button>
                  </div>
                  <p className="aud-detail-hint">
                    主动模式由 Agent 上报，无需放行入站端口；被动模式由面板直连节点 API 端口取数
                  </p>
                  <FormField
                    label="API 端口"
                    htmlFor="aud-detail-port"
                    hint="被动模式下面板连接的 Agent 端口，默认 9999"
                    error={te || undefined}
                  >
                    <input
                      id="aud-detail-port"
                      type="number"
                      min={1}
                      max={65535}
                      className="aud-input aud-input-short"
                      value={q}
                      onChange={(k) => {
                        H(k.target.value);
                        S("");
                      }}
                    />
                  </FormField>
                </div>
              </div>
            </>
          ) : null}
          <div className="aud-detail-panel">
            <div className="aud-detail-panel-head">
              <I name="key" size="sm" tone="muted" />
              <span>通讯密钥</span>
            </div>
            <div className="aud-key-box">{se}</div>
          </div>
        </div>
      )}
    </Drawer>
  );
}
const REFRESH_MS = 30000;
const MAX_BATCH = 5;
const elementIds = {
  allowExec: "aud-allow-exec",
  snProxyUrl: "aud-sn-proxy-url",
  validityInput: "aud-validity-minutes",
  permanentCheckbox: "aud-validity-permanent",
  reportUrlInput: "aud-report-server-url",
};
const DEFAULT_CONFIG = normalizeConfig(null);
function isActionablePending(n, a) {
  const i = a.get(n)?.kind;
  return !i || i === "failed";
}
function AutodiscoveryPage(n) {
  const a = useAdminBootstrap();
  const i = useAdminLocation();
  const o = useMemo(() => readInitialPageData(), []);
  const initialPlatform = useMemo(() => {
    try {
      if (new URLSearchParams(i.search || "").get("platform") === "windows") {
        return "windows";
      }
      return "linux";
    } catch {
      return "linux";
    }
  }, [i.search]);
  const [g, v] = useState(() => o?.config ?? DEFAULT_CONFIG);
  const [p, w] = useState(() => !!o);
  const [downloadModeChecking, C] = useState(() => !o);
  const [T, M] = useState("");
  const [downloadModeError, ee] = useState(() => o?.config.agentDownloadModeError ?? "");
  const [q, H] = useState(() => o?.groups ?? []);
  const [te, S] = useState("");
  const [activeTab, onTabChange] = useState("pending");
  const [se, ge] = useState(() => o?.pending ?? []);
  const [pendingLoaded, oe] = useState(() => !!o);
  const [pendingLoading, O] = useState(() => !o);
  const [pendingError, Ee] = useState("");
  const [pendingUpdatedAt, qe] = useState(() => {
    if (o) {
      return Date.now();
    }
    return null;
  });
  const [Me, be] = useState(() => new Map());
  const [pendingSelected, ve] = useState(() => new Set());
  const [le, $e] = useState(false);
  const [pendingBatchProgress, He] = useState("");
  const [Ge, we] = useState(() => o?.discovered ?? []);
  const [discoveredLoaded, W] = useState(() => !!o);
  const [discoveredLoading, Ae] = useState(() => !o);
  const [discoveredError, L] = useState("");
  const [discoveredUpdatedAt, Ye] = useState(() => {
    if (o) {
      return Date.now();
    }
    return null;
  });
  const [open, ke] = useState(false);
  const [loading, U] = useState(false);
  const [E, Ne] = useState(null);
  const [isPending, dt] = useState(false);
  const [approving, b] = useState(false);
  const [m, A] = useState(null);
  const [B, $] = useState(false);
  const [N, ne] = useState("");
  const f = useRef(true);
  const saveSettingsRef = useRef(null);
  const F = useRef(se);
  F.current = se;
  const P = useRef(Me);
  P.current = Me;
  const j = useRef(le);
  j.current = le;
  const Le = useRef(new Set());
  const de = useRef(new Map());
  const Ue = useRef(0);
  const Je = useRef(Date.now());
  const Ze = useRef(null);
  const defaultReportServer = useMemo(() => {
    const t = publicPanelUrl(g.defaultReportServer);
    if (t) {
      return t;
    }
    const r = publicPanelUrl(a.site?.url);
    return r || (typeof window !== "undefined" ? publicPanelUrl(window.location.origin) : "");
  }, [a.site?.url, g.defaultReportServer]);
  const ct = useCallback(
    (t) => {
      const r = String(t || "").trim();
      return (r && q.find((s) => s.id === r)?.name) || "";
    },
    [q],
  );
  const I = useCallback((t, r) => {
    const s = de.current.get(t);
    if (s !== undefined && r?.kind !== "rejecting") {
      window.clearInterval(s);
      de.current.delete(t);
    }
    be((d) => {
      const c = new Map(d);
      if (r) {
        c.set(t, r);
      } else {
        c.delete(t);
      }
      P.current = c;
      return c;
    });
    if (r && r.kind !== "failed") {
      ve((d) => {
        if (!d.has(t)) {
          return d;
        }
        const c = new Set(d);
        c.delete(t);
        return c;
      });
    }
  }, []);
  const ce = useCallback(async (t = {}) => {
    if (!t.silent) {
      O(true);
    }
    try {
      const r = await fetchPending();
      if (!f.current) {
        return;
      }
      const s = mergePendingRows(F.current, r, P.current, {
        clearDone: t.clearDone,
      });
      F.current = s;
      ge(s);
      oe(true);
      Ee("");
      qe(Date.now());
      const d = new Set(s.map((c) => serverId(c)));
      be((c) => {
        let ue = false;
        const me = new Map(c);
        for (const he of c.keys()) {
          if (!d.has(he)) {
            const _t = de.current.get(he);
            if (_t !== undefined) {
              window.clearInterval(_t);
              de.current.delete(he);
            }
            me.delete(he);
            ue = true;
          }
        }
        if (ue) {
          P.current = me;
        }
        if (ue) {
          return me;
        }
        return c;
      });
      ve((c) => {
        let ue = false;
        const me = new Set(c);
        for (const he of c) {
          if (!d.has(he) || !isActionablePending(he, P.current)) {
            me.delete(he);
            ue = true;
          }
        }
        if (ue) {
          return me;
        }
        return c;
      });
    } catch (error) {
      if (!f.current) {
        return;
      }
      const s = d_1(error, "读取待审核节点", {
        read: true,
        object: "待审核节点",
        method: "GET",
      });
      if (s.kind !== "canceled") {
        Ee(s.message || "读取待审核节点失败");
      }
    } finally {
      if (f.current && !t.silent) {
        O(false);
      }
    }
  }, []);
  const R = useCallback(async (t = {}) => {
    if (!t.silent) {
      Ae(true);
    }
    try {
      const r = await fetchDiscovered();
      if (!f.current) {
        return;
      }
      we(r);
      W(true);
      L("");
      Ye(Date.now());
    } catch (error) {
      if (!f.current) {
        return;
      }
      const s = d_1(error, "读取已发现节点", {
        read: true,
        object: "已发现节点",
        method: "GET",
      });
      if (s.kind !== "canceled") {
        L(s.message || "读取已发现节点失败");
      }
    } finally {
      if (f.current && !t.silent) {
        Ae(false);
      }
    }
  }, []);
  const Be = useCallback(async () => {
    if (!f.current || (typeof document !== "undefined" && document.hidden)) {
      return;
    }
    if (Ze.current) {
      return Ze.current;
    }
    const t = (async () => {
      try {
        await Promise.all([
          ce({
            silent: true,
          }),
          R({
            silent: true,
          }),
        ]);
      } finally {
        Je.current = Date.now();
        Ze.current = null;
      }
    })();
    Ze.current = t;
    return t;
  }, [R, ce]);
  const Et = useCallback(async () => {
    S("");
    try {
      const t = await fetchGroups();
      if (!f.current) {
        return;
      }
      H(t);
      S("");
    } catch (error) {
      if (!f.current) {
        return;
      }
      const r = d_1(error, "获取分组列表", {
        read: true,
        object: "分组列表",
        method: "GET",
      });
      S(r.message || "分组列表加载失败");
    }
  }, []);
  const ut = useCallback(async () => {
    C(true);
    M("");
    S("");
    const [t, r] = await Promise.allSettled([fetchConfig(), fetchGroups()]);
    if (f.current) {
      if (t.status === "fulfilled") {
        v(t.value);
        w(true);
        M("");
        ee(t.value.agentDownloadModeError ?? "");
      } else {
        const d = d_1(t.reason, "读取接入设置", {
          read: true,
          object: "接入设置",
          method: "GET",
        });
        M(d.message || "读取接入设置失败");
      }
      C(false);
      if (r.status === "fulfilled") {
        H(r.value);
        S("");
      } else {
        const s = d_1(r.reason, "获取分组列表", {
          read: true,
          object: "分组列表",
          method: "GET",
        });
        S(s.message || "分组列表加载失败");
      }
    }
  }, []);
  useEffect(() => {
    f.current = true;
    let t = true;
    const r = (d) => {
      if (!t) {
        return;
      }
      const c = Date.now();
      v(d.config);
      w(true);
      C(false);
      M("");
      ee(d.config.agentDownloadModeError ?? "");
      H(d.groups);
      S("");
      F.current = d.pending;
      ge(d.pending);
      oe(true);
      O(false);
      Ee("");
      qe(c);
      we(d.discovered);
      W(true);
      Ae(false);
      L("");
      Ye(c);
      Je.current = c;
    };
    const s = async () => {
      await ut();
      if (t) {
        await Promise.all([ce(), R()]);
        Je.current = Date.now();
      }
    };
    if (!o) {
      const d = pendingPageData();
      if (d) {
        C(true);
        d.then((c) => {
          if (t) {
            if (c) {
              r(c);
            } else {
              s();
            }
          }
        }).catch(() => {
          if (t) {
            s();
          }
        });
      } else {
        s();
      }
    }
    return () => {
      t = false;
      f.current = false;
    };
  }, [o, R, ce, ut]);
  useEffect(() => {
    const t = (r) => {
      if (!(!(r.metaKey || r.ctrlKey) || r.altKey || r.key.toLowerCase() !== "s")) {
        r.preventDefault();
        if (!(!p || T)) {
          saveSettingsRef.current?.();
        }
      }
    };
    document.addEventListener("keydown", t);
    return () => document.removeEventListener("keydown", t);
  }, [T, p]);
  useEffect(() => {
    let t = null;
    const r = () => {
      if (t !== null) {
        window.clearInterval(t);
        t = null;
      }
    };
    const s = () => {
      r();
      if (!(typeof document !== "undefined" && document.hidden)) {
        t = window.setInterval(() => {
          if (typeof document !== "undefined" && document.hidden) {
            r();
            return;
          }
          Be();
        }, REFRESH_MS);
      }
    };
    const d = () => {
      if (document.hidden) {
        r();
        return;
      }
      if (Date.now() - Je.current >= REFRESH_MS) {
        Be();
      }
      s();
    };
    document.addEventListener("visibilitychange", d);
    s();
    return () => {
      r();
      document.removeEventListener("visibilitychange", d);
    };
  }, [Be]);
  const mt = useCallback(() => {
    for (const [t, r] of P.current.entries()) {
      if (r.kind !== "rejecting") {
        continue;
      }
      const s = de.current.get(t);
      if (s !== undefined) {
        window.clearInterval(s);
        de.current.delete(t);
      }
      rejectServer(t, {
        keepalive: true,
      }).catch(() => false);
    }
  }, []);
  useEffect(() => {
    const t = () => mt();
    window.addEventListener("pagehide", t);
    return () => {
      window.removeEventListener("pagehide", t);
      mt();
    };
  }, [mt]);
  useEffect(() => {
    const t = (r) => {
      const s = r.detail?.tools;
      if (!(
        !Array.isArray(s) ||
        !s.some((d) => d.includes("autodiscovery") || d.includes("node") || d.includes("server"))
      )) {
        invalidatePageData("/admin/autodiscovery");
        Be();
      }
    };
    window.addEventListener("nodelux:data-changed", t);
    return () => window.removeEventListener("nodelux:data-changed", t);
  }, [Be]);
  const We = useCallback(
    async (t, r = {}) => {
      if (Le.current.has(t)) {
        return false;
      }
      Le.current.add(t);
      I(t, {
        kind: "approving",
      });
      try {
        await approveServer(t, r);
        const s = F.current.find((d) => serverId(d) === t);
        I(t, {
          kind: "approved",
          groupName: ct(r.group_id || s?.group_id),
        });
        return true;
      } catch (error) {
        if (
          d_1(error, "批准节点", {
            method: "POST",
          }).kind === "unknown"
        ) {
          const c = await checkApprovedElsewhere(t);
          if (c === true) {
            const ue = F.current.find((me) => serverId(me) === t);
            I(t, {
              kind: "approved",
              groupName: ct(r.group_id || ue?.group_id),
            });
            return true;
          }
          I(t, {
            kind: "failed",
            message:
              c === false
                ? "未收到批准结果，节点仍在待审核，可重试"
                : "未收到批准结果，节点可能已批准，刷新列表确认",
          });
          return false;
        }
        I(t, {
          kind: "failed",
          message: error instanceof Error && error.message ? error.message : "批准失败",
        });
        return false;
      } finally {
        Le.current.delete(t);
      }
    },
    [ct, I],
  );
  const At = useCallback(
    async (t, r) => {
      if (!(Le.current.has(t) || j.current)) {
        if (r) {
          b(true);
        }
        try {
          const s = await We(t, r ?? {});
          if (!f.current) {
            return;
          }
          if (r && s) {
            ke(false);
            Ne(null);
          }
          if (s) {
            R({
              silent: true,
            });
          } else {
            const d = P.current.get(t);
            n_1(d?.kind === "failed" ? d.message : "批准节点失败", "error");
          }
        } finally {
          if (f.current && r) {
            b(false);
          }
        }
      }
    },
    [R, We],
  );
  const Qe = useCallback(
    async (t) => {
      try {
        await rejectServer(t);
        if (f.current) {
          I(t, {
            kind: "rejected",
          });
        }
        return true;
      } catch (error) {
        if (!f.current) {
          return false;
        }
        const s = d_1(error, "拒绝节点", {
          method: "POST",
        });
        I(t, {
          kind: "failed",
          message:
            s.kind === "unknown"
              ? "未收到拒绝结果，节点可能已拒绝，刷新列表确认"
              : error instanceof Error && error.message
                ? error.message
                : "拒绝失败",
        });
        return false;
      }
    },
    [I],
  );
  const onRejectSingle = useCallback(
    (t) => {
      if (!isActionablePending(t, P.current) || j.current) {
        return;
      }
      if (E && serverId(E) === t) {
        ke(false);
        Ne(null);
      }
      let left = MAX_BATCH;
      I(t, {
        kind: "rejecting",
        left,
      });
      const s = window.setInterval(() => {
        left -= 1;
        if (left > 0) {
          I(t, {
            kind: "rejecting",
            left,
          });
          return;
        }
        window.clearInterval(s);
        de.current.delete(t);
        Qe(t);
      }, 1000);
      de.current.set(t, s);
    },
    [Qe, E, I],
  );
  const onUndoReject = useCallback(
    (t) => {
      if (P.current.get(t)?.kind === "rejecting") {
        I(t, null);
      }
    },
    [I],
  );
  const Xe = useCallback(async (t, r, s) => {
    j.current = true;
    $e(true);
    try {
      for (const [d, c] of t.entries()) {
        if (isActionablePending(c, P.current)) {
          He(`${r} ${d + 1} / ${t.length}…`);
          await s(c);
        }
      }
    } finally {
      j.current = false;
      if (f.current) {
        $e(false);
        He("");
      }
    }
  }, []);
  const Ht = useCallback(
    async (t, group_id) => {
      A(null);
      let s = 0;
      let d = 0;
      await Xe(t, "正在批准", async (c) => {
        if (
          await We(
            c,
            group_id
              ? {
                  group_id,
                }
              : {},
          )
        ) {
          s += 1;
        } else {
          d += 1;
        }
      });
      if (f.current) {
        n_1(
          d > 0 ? `已批准 ${s} 台，${d} 台未批准，原因见列表` : `已批准 ${s} 台`,
          d > 0 ? "warning" : "success",
        );
        if (s > 0) {
          R({
            silent: true,
          });
        }
      }
    },
    [R, We, Xe],
  );
  const Yt = useCallback(
    async (t) => {
      A(null);
      let r = 0;
      let s = 0;
      await Xe(t, "正在拒绝", async (d) => {
        if (await Qe(d)) {
          r += 1;
        } else {
          s += 1;
        }
      });
      if (f.current) {
        n_1(
          s > 0 ? `已拒绝 ${r} 台，${s} 台失败，原因见列表` : `已拒绝 ${r} 台`,
          s > 0 ? "warning" : "success",
        );
      }
    },
    [Qe, Xe],
  );
  const Jt = useCallback(
    async (t) => {
      $(true);
      try {
        const r = await clearAllPending();
        if (!f.current) {
          return;
        }
        for (const s of F.current) {
          const d = serverId(s);
          const c = P.current.get(d)?.kind;
          if (!c || c === "failed" || c === "rejecting") {
            I(d, {
              kind: "rejected",
            });
          }
        }
        n_1(`已拒绝 ${r.count || t} 台`, "success");
        await ce({
          silent: true,
        });
      } catch (error) {
        if (!f.current) {
          return;
        }
        const s = d_1(error, "拒绝全部节点", {
          method: "POST",
          overrides: {
            unknown: "未收到结果，节点可能已被拒绝，刷新列表确认",
          },
        });
        if (s.message) {
          n_1(s.message, s.kind === "unknown" ? "warning" : "error");
        }
        await ce({
          silent: true,
        });
      } finally {
        if (f.current) {
          $(false);
          A(null);
        }
      }
    },
    [ce, I],
  );
  const Zt = useCallback(async (t) => {
    const r = serverId(t);
    $(true);
    const s = () => {
      we((d) => d.filter((c) => serverId(c) !== r));
    };
    try {
      await deleteServer(r);
      if (!f.current) {
        return;
      }
      s();
      n_1("已删除节点", "success");
    } catch (error) {
      if (!f.current) {
        return;
      }
      const c = d_1(error, "删除节点", {
        method: "POST",
      });
      if (c.kind === "unknown" && (await isGoneFromDiscovered(r)) === true) {
        s();
        n_1("已删除节点", "success");
      } else if (c.message) {
        n_1(c.message, c.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      if (f.current) {
        $(false);
        A(null);
      }
    }
  }, []);
  const Wt = useCallback(async () => {
    $(true);
    try {
      const t = await clearOfflineDiscovered();
      if (!f.current) {
        return;
      }
      n_1(t.message || `已删除 ${t.count} 个离线节点`, t.notDeletedCount > 0 ? "warning" : "success");
      await R({
        silent: true,
      });
    } catch (error) {
      if (!f.current) {
        return;
      }
      await R({
        silent: true,
      });
      const r = d_1(error, "删除离线节点", {
        method: "POST",
        overrides: {
          unknown: "未收到结果，离线节点可能已部分或全部删除，列表已刷新",
        },
      });
      if (r.message) {
        n_1(r.message, r.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      if (f.current) {
        $(false);
        A(null);
      }
    }
  }, [R]);
  const Qt = useCallback(async (t, r) => {
    const s = ++Ue.current;
    ke(true);
    U(true);
    dt(r);
    Ne(null);
    try {
      const d = r ? await fetchPendingDetail(t) : await fetchServerDetail(t);
      if (!f.current || s !== Ue.current) {
        return;
      }
      Ne(d);
    } catch (error) {
      if (!f.current || s !== Ue.current) {
        return;
      }
      ke(false);
      const c = d_1(error, "读取节点详情", {
        read: true,
        object: "节点详情",
        method: "GET",
      });
      if (c.message) {
        n_1(c.message, c.kind === "unknown" ? "warning" : "error");
      }
    } finally {
      if (f.current && s === Ue.current) {
        U(false);
      }
    }
  }, []);
  const onTogglePendingSelection = useCallback((t, r) => {
    if (isActionablePending(t, P.current)) {
      ve((s) => {
        const d = new Set(s);
        if (r) {
          d.add(t);
        } else {
          d.delete(t);
        }
        return d;
      });
    }
  }, []);
  const onTogglePendingPageSelection = useCallback((t, r) => {
    ve((s) => {
      const d = new Set(s);
      for (const c of t) {
        if (isActionablePending(c, P.current)) {
          if (r) {
            d.add(c);
          } else {
            d.delete(c);
          }
        }
      }
      return d;
    });
  }, []);
  const onApproveBatch = useCallback((t) => {
    const r = t.filter((s) => isActionablePending(s, P.current));
    if (!(!r.length || j.current)) {
      ne("");
      A({
        kind: "approve-batch",
        ids: r,
      });
    }
  }, []);
  const onRejectBatch = useCallback((t) => {
    const r = t.filter((s) => isActionablePending(s, P.current));
    if (!(!r.length || j.current)) {
      A({
        kind: "reject-batch",
        ids: r,
      });
    }
  }, []);
  const onClearAllPending = useCallback(() => {
    const t = F.current.map((r) => serverId(r)).filter((r) => isActionablePending(r, P.current));
    if (!(!t.length || j.current)) {
      A({
        kind: "clear-all-pending",
        count: t.length,
      });
    }
  }, []);
  const onClearOfflineDiscovered = useCallback(() => {
    const t = Ge.filter((r) => isOffline(r));
    if (!t.length) {
      n_1("当前没有离线节点", "info");
      return;
    }
    A({
      kind: "clear-offline",
      count: t.length,
    });
  }, [Ge]);
  return (
    <div className="admin-entry-stack aud-page" data-admin-page-view="autodiscovery">
      <PageHeader title="自动发现" />
      {(
        <>
          {!p && T ? (
            <Card title="安装被控 Agent">
              <S_2 kind="error" title="接入设置加载失败" reason={T} onRetry={() => void ut()} />
            </Card>
          ) : (
            <EnrollWorkbench
              variant="card"
              title="安装被控 Agent"
              groups={q}
              defaultReportServer={defaultReportServer}
              installScriptUrl={g.installScriptUrl}
              initialMode={g.defaultCommunicationMode}
              initialAgentPort={g.defaultAgentPort}
              initialValidityMinutes={g.enrollmentValidityMinutes}
              initialGroupId={g.defaultGroup || "default"}
              initialRequireApproval={g.requireApproval}
              initialReportServerUrl={g.reportServerUrl}
              initialActiveGrantId={g.currentEnrollmentGrantId}
              initialPlatform={initialPlatform}
              panelDownloadEnabled={g.panelDownloadEnabled}
              downloadModeChecking={downloadModeChecking}
              downloadModeError={downloadModeError}
              verifyDownloadMode
              autoSaveSettings
              showSettings
              showSpecialNetwork
              showJoinStatus={false}
              elementIds={elementIds}
              commandOutputClassName="aud-command-output"
              commandRowClassName="aud-command-row"
              saveSettingsRef={saveSettingsRef}
              onSettingsSaved={(t) => {
                v((r) => ({
                  ...r,
                  ...t,
                  currentEnrollmentGrantId: t.currentEnrollmentGrantId ?? r.currentEnrollmentGrantId,
                }));
                invalidatePageData("/admin/autodiscovery");
                invalidateResources("servers:add-context");
              }}
              onGrantChanged={(currentEnrollmentGrantId) => {
                v((r) => ({
                  ...r,
                  currentEnrollmentGrantId,
                }));
                invalidateResources("servers:add-context");
              }}
              onSmartDownloadEnabled={() => {
                invalidatePageData("/admin/autodiscovery");
                invalidateResources("servers:add-context");
              }}
            />
          )}
          {te ? (
            <div className="aud-alert" data-tone="danger" role="alert">
              <span className="aud-alert-text">分组列表加载失败：{te}</span>
              <button type="button" className="ds-button" data-size="sm" onClick={() => void Et()}>
                重试
              </button>
            </div>
          ) : null}
          <AutodiscoveryLists
            activeTab={activeTab}
            pendingRows={se}
            pendingLoaded={pendingLoaded}
            pendingLoading={pendingLoading}
            pendingError={pendingError}
            pendingUpdatedAt={pendingUpdatedAt}
            pendingRowStates={Me}
            pendingSelected={pendingSelected}
            pendingBatchRunning={le}
            pendingBatchProgress={pendingBatchProgress}
            discoveredRows={Ge}
            discoveredLoaded={discoveredLoaded}
            discoveredLoading={discoveredLoading}
            discoveredError={discoveredError}
            discoveredUpdatedAt={discoveredUpdatedAt}
            onTabChange={onTabChange}
            onRefreshPending={() =>
              void ce({
                clearDone: true,
              })
            }
            onRefreshDiscovered={() => void R()}
            onTogglePendingSelection={onTogglePendingSelection}
            onTogglePendingPageSelection={onTogglePendingPageSelection}
            onClearPendingSelection={() => ve(new Set())}
            onApproveSingle={(t) => void At(t)}
            onRejectSingle={onRejectSingle}
            onUndoReject={onUndoReject}
            onApproveBatch={onApproveBatch}
            onRejectBatch={onRejectBatch}
            onClearAllPending={onClearAllPending}
            onClearOfflineDiscovered={onClearOfflineDiscovered}
            onDeleteDiscovered={(server) =>
              A({
                kind: "delete-discovered",
                server,
              })
            }
            onViewDetail={(t, r) => void Qt(t, r)}
          />
          <ServerDetailDrawer
            open={open}
            loading={loading}
            server={E}
            isPending={isPending}
            groups={q}
            groupsError={te}
            onRetryGroups={() => void Et()}
            approving={approving}
            onApprove={(t) => {
              if (E) {
                At(serverId(E), t);
              }
            }}
            onReject={() => {
              if (E) {
                onRejectSingle(serverId(E));
              }
            }}
            onClose={() => {
              Ue.current += 1;
              ke(false);
              Ne(null);
            }}
          />
        </>
      )}
      {m ? (
        <D_1
          title={
            m.kind === "approve-batch"
              ? `批准 ${m.ids.length} 台节点`
              : m.kind === "reject-batch"
                ? `拒绝 ${m.ids.length} 台节点`
                : m.kind === "clear-all-pending"
                  ? `拒绝全部 ${m.count} 台节点`
                  : m.kind === "delete-discovered"
                    ? "删除节点？"
                    : "删除离线节点？"
          }
          busy={B}
          onClose={() => A(null)}
          footer={
            <>
              <button type="button" className="ds-button" disabled={B} onClick={() => A(null)}>
                取消
              </button>
              <button
                type="button"
                className="ds-button"
                data-variant={m.kind === "approve-batch" ? "primary" : undefined}
                data-tone={m.kind === "approve-batch" ? undefined : "danger"}
                disabled={B}
                onClick={() => {
                  if (m.kind === "approve-batch") {
                    Ht(m.ids, N);
                  } else if (m.kind === "reject-batch") {
                    Yt(m.ids);
                  } else if (m.kind === "clear-all-pending") {
                    Jt(m.count);
                  } else if (m.kind === "delete-discovered") {
                    Zt(m.server);
                  } else if (m.kind === "clear-offline") {
                    Wt();
                  }
                }}
              >
                {m.kind === "approve-batch"
                  ? `批准 ${m.ids.length} 台`
                  : m.kind === "reject-batch"
                    ? `拒绝 ${m.ids.length} 台`
                    : m.kind === "clear-all-pending"
                      ? "全部拒绝"
                      : m.kind === "delete-discovered"
                        ? "删除"
                        : `删除 ${m.count} 个节点`}
              </button>
            </>
          }
        >
          {m.kind === "approve-batch" ? (
            <div className="aud-confirm-body">
              <FormField
                label="加入分组"
                htmlFor="aud-batch-group"
                hint="通讯方式和端口沿用安装命令设置。超出授权节点上限的节点会留在待审核"
              >
                <Select
                  id="aud-batch-group"
                  value={N}
                  options={[
                    {
                      value: "",
                      label: "按各节点安装时的分组",
                    },
                    ...q.map((t) => ({
                      value: t.id,
                      label: t.name,
                    })),
                  ]}
                  onChange={ne}
                />
              </FormField>
            </div>
          ) : m.kind === "reject-batch" ? (
            <p className="aud-confirm-text">
              所选节点将从待审核列表中移除。需要时在节点上重新运行安装命令，即可再次出现
            </p>
          ) : m.kind === "clear-all-pending" ? (
            <p className="aud-confirm-text">
              全部待审核节点都会被移除。需要时在节点上重新运行安装命令，即可再次出现
            </p>
          ) : m.kind === "delete-discovered" ? (
            <p className="aud-confirm-text">
              将删除节点「{serverName(m.server)}」及其全部监控数据，无法恢复。节点上的 Agent 不会被卸载
            </p>
          ) : (
            <p className="aud-confirm-text">
              {"将删除 "}
              {m.count}{" "}
              个离线节点及其全部监控数据，无法恢复。执行时会再次核对状态，已恢复在线的节点会保留，节点上的
              Agent 不会被卸载
            </p>
          )}
        </D_1>
      ) : null}
    </div>
  );
}
export function prefetch() {
  return fetchAll().catch(() => null);
}
export { AutodiscoveryPage as default };
