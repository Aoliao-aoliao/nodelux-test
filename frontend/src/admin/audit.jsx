import { HttpError as H, apiFetch as r_1 } from "../app/http";
import {
  apiGet,
  Badge,
  KeyValueGrid,
  Button,
  FormDrawerFooter,
  Drawer,
  useAsyncAction,
  useQuery,
  readErrorMessage,
  PageHeader,
  Card,
  SubTabs,
  ListToolbar,
  Select,
  TabPanel,
  Banner,
  EmptyState,
  DataTable,
  Pagination,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { useMemo, useState, useRef, useEffect, Fragment } from "react";
import { Icon as I_2 } from "../app/Icon";
import { useAdminLocation, readInitialPageData, pendingPageData } from "./admin-router";
import { BusinessTime as B } from "../app/business-time";
import { ErrorState as R_1 } from "../app/State";
import "./admin";
import { copyText as c_1 } from "../app/clipboard";
import { toast as n_2 } from "../app/ui-core";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const EVENT_LABELS = {
  // 登录与认证
  login_success: "登录成功",
  login_failure: "登录失败",
  login_rate_limited: "登录失败太多，暂停登录",
  login: "Telegram 确认后登录",
  logout: "退出登录",
  reauth_failed: "再次验证身份失败",
  password_changed: "修改密码",
  password_login: "开关密码登录",
  passkey_login: "通行密钥登录",
  passkey_login_failed: "通行密钥登录失败",
  passkey_added: "添加通行密钥",
  passkey_add_failed: "添加通行密钥失败",
  passkey_deleted: "删除通行密钥",
  "2fa_enabled": "开启两步验证",
  "2fa_disabled": "关闭两步验证",
  "2fa_login_policy": "修改登录时验证",
  "2fa_trusted_cleared": "清除已记住的浏览器",
  "2fa_backup_regenerated": "重新生成备用码",
  telegram_login_confirm: "在 Telegram 确认登录",
  telegram_login_denied: "在 Telegram 拒绝登录",
  github_login: "GitHub 登录",
  github_login_denied: "拒绝 GitHub 登录",
  github_bind: "绑定 GitHub 账号",
  github_unbind: "解绑 GitHub 账号",
  github_config: "修改 GitHub 登录配置",
  github_trust2fa: "修改是否信任 GitHub 两步验证",
  send_login_path: "发送登录入口",
  login_path_changed: "修改登录入口",
  session_revoked: "踢出登录会话",
  captcha_settings: "修改人机验证设置",
  // 远程操作
  webssh_connect: "打开终端",
  webssh_execute: "终端执行命令",
  webssh_tmux_install: "安装 tmux",
  sftp_upload: "上传文件",
  sftp_download: "下载文件",
  sftp_delete: "删除文件",
  sftp_rename: "重命名文件",
  sftp_mkdir: "新建文件夹",
  ssh_script_created: "新增脚本",
  ssh_script_updated: "修改脚本",
  ssh_script_deleted: "删除脚本",
  mcp_exec: "远程 MCP 执行命令",
  mcp_file_write: "远程 MCP 写文件",
  mcp_secure_input_filled: "填写远程 MCP 要的密码",
  agent_install_ssh: "经 SSH 安装 Agent",
  agent_uninstall_ssh: "经 SSH 卸载 Agent",
  agent_upgrade: "升级 Agent",
  agent_exec_disable: "禁止节点运行脚本",
  agent_exec_cancel: "取消禁止节点运行脚本",
  agent_exec_open_ssh: "允许节点运行脚本",
  plugin_tool: "远程 MCP 调用插件工具",
  tcping_diagnose: "TCPing 诊断",
  iperf3_diagnose: "iperf3 测速",
  mtr_diagnose: "路由检测",
  // 安全与设置变更
  access_mode_changed: "修改访问模式",
  access_passphrase_changed: "修改访问口令",
  access_passphrase_cleared: "清除访问口令",
  site_token_created: "创建临时访问令牌",
  share_link_created: "创建分享链接",
  share_link_revoked: "撤销分享链接",
  revoke_all: "一键收回权限",
  http_security_updated: "修改 HTTP 安全设置",
  csp_domains_updated: "修改安全策略白名单",
  domain_split_save: "保存前后台域名",
  domain_split_enable: "开启前后台域名分离",
  domain_split_disable: "关闭前后台域名分离",
  ssh_secret_revealed: "查看已保存的 SSH 密码",
  ssh_credentials_exported: "导出 SSH 凭据到本地保险箱",
  ssh_credentials_cleared: "清除服务器保存的 SSH 凭据",
  ssh_host_key_reset: "重置 SSH 主机指纹",
  mcp_settings: "修改远程 MCP 设置",
  mcp_token_create: "创建 MCP Token",
  mcp_token_revoke: "撤销 MCP Token",
  mcp_credential_tool_groups: "修改 MCP 凭证权限",
  mcp_credential_replayed: "MCP 凭证被重复使用",
  mcp_oauth_grant: "授权 MCP 客户端",
  mcp_oauth_denied: "拒绝 MCP 客户端",
  mcp_oauth_revoke: "撤销 MCP 客户端授权",
  mcp_new_network: "MCP 从新网络连入",
  agent_key_rotated: "更换节点密钥",
  agent_mode_change: "切换节点连接模式",
  agent_report_server_change: "修改节点上报地址",
  agent_strategy_updated: "修改 Agent 安装与升级设置",
  autodiscovery_config_updated: "修改自动发现设置",
  autodiscovery_approved: "通过待审核节点",
  autodiscovery_rejected: "拒绝待审核节点",
  autodiscovery_deleted: "删除自动发现的节点",
  autodiscovery_clear_pending: "清空待审核节点",
  autodiscovery_clear_offline: "清理离线节点",
  server_added: "新增服务器",
  server_updated: "修改服务器",
  server_deleted: "删除服务器",
  servers_bulk_updated: "批量修改服务器",
  server_renewed: "节点续费",
  server_auto_renewed: "节点自动续期",
  settings_updated: "修改系统设置",
  personalization_updated: "修改个性化设置",
  public_file_uploaded: "上传公开素材",
  public_file_deleted: "删除公开素材",
  frontend_theme: "切换主题",
  frontend_theme_upload: "安装主题",
  frontend_theme_delete: "删除主题",
  frontend_theme_settings: "修改主题设置",
  frontend_theme_settings_reset: "主题恢复默认设置",
  plugin_install: "安装插件",
  plugin_uninstall: "卸载插件",
  plugin_toggle: "启用或停用插件",
  plugin_approve: "授予插件权限",
  plugin_settings: "修改插件设置",
  plugin_data_clear: "清空插件数据",
  plugin_dev_mode: "开关插件开发模式",
  plugin_dev_install: "安装开发中的插件",
  mtr_policy_created: "新增路由监控方案",
  mtr_policy_updated: "修改路由监控方案",
  mtr_policy_deleted: "删除路由监控方案",
  mtr_policy_bind_nodes: "路由监控方案绑定节点",
  mtr_schedule_created: "新增路由检测计划",
  mtr_schedules_batch: "批量修改路由检测计划",
  streaming_plan_saved: "保存流媒体检测计划",
  scheduled_task_created: "新增定时任务",
  scheduled_task_updated: "修改定时任务",
  scheduled_task_deleted: "删除定时任务",
  scheduled_task_run: "手动运行定时任务",
  notification_inbound_endpoint_created: "新增通知接收入口",
  notification_inbound_endpoint_updated: "更新通知接收入口",
  notification_inbound_endpoint_deleted: "删除通知接收入口",
  notification_inbound_token_regenerated: "重置通知接收令牌",
  notification_webhook_config_upserted: "保存 Webhook 通知配置",
  notification_webhook_config_deleted: "删除 Webhook 通知配置",
  notification_logs_mode_updated: "切换投递日志记录方式",
  database_backup_created: "立即备份",
  database_backup_deleted: "删除备份",
  database_backup_downloaded: "下载备份",
  database_backups_pruned: "清理旧备份",
  database_exported: "导出数据库",
  database_restored: "恢复数据库",
  database_pg_config_saved: "保存 PostgreSQL 连接",
  database_switch_started: "切换数据库",
  database_switch_failed: "切换数据库失败",
  retention_updated: "修改数据保留时间",
  storage_cleanup: "清理历史数据",
  storage_optimize: "整理数据库",
  expired_records_cleaned: "清理过期记录",
  orphans_cleaned: "清理遗留数据",
  admin_logs_changed: "日志文件操作",
  admin_logs_exported: "下载或导出日志",
};
const DETAIL_KEY_LABELS = {
  source: "来源",
  method: "方式",
  result: "结果",
  reason: "原因",
  action: "操作",
  file: "文件",
  username: "用户",
  user: "账号",
  keep: "保留份数",
  deleted: "删除数",
  removed: "移除数",
  created: "新增数",
  updated: "修改数",
  count: "数量",
  total: "总数",
  nodes: "节点数",
  sid: "节点 ID",
  server: "节点",
  host: "地址",
  port: "端口",
  command: "命令",
  via: "途径",
  mcpClient: "MCP 客户端",
  client: "客户端",
  credential: "凭证",
  network: "网段",
  cancelledJobs: "取消的命令数",
  mode: "模式",
  ok: "结果",
  exitCode: "退出码",
  path: "文件路径",
  backup: "原文件备份",
  backupPath: "原文件备份",
  size: "大小（字节）",
  dir: "是文件夹",
  recursive: "连同里面的内容",
  from: "原来",
  to: "改为",
  expiresAt: "到期时间",
  keepCurrent: "保留本浏览器",
  self: "本浏览器",
  name: "名称",
  id: "编号",
  kind: "类型",
  enabled: "启用",
  disabled: "停用",
  provider: "验证服务",
  policy: "登录时验证",
  trust: "信任",
  public: "前台域名",
  admin: "后台域名",
  hsts: "HSTS",
  forceHttps: "强制 HTTPS",
  secureCookies: "强制 Secure Cookie",
  database: "数据库",
  error: "错误",
  version: "版本",
  plugin: "插件",
  active: "使用的主题",
  data: "数据",
  reset: "恢复默认",
  period: "周期",
  format: "格式",
  field: "查看内容",
  authSource: "SSH 登录方式",
  requireApproval: "需要审核",
  defaultGroup: "默认分组",
  autoUpgrade: "自动升级",
  allowExec: "允许运行脚本",
  reportServer: "上报地址",
  includeBilling: "包含账单",
  retainHistory: "保留历史",
  saved: "已保存",
  cron: "时间表",
};
const ACCESS_MODE_LABELS = {
  public: "公开模式",
  passphrase: "口令模式",
  private: "严格私有",
  sqlite: "SQLite",
  postgresql: "PostgreSQL",
};
const DETAIL_VALUE_LABELS = {
  via: {
    mcp: "远程 MCP",
  },
  from: ACCESS_MODE_LABELS,
  to: ACCESS_MODE_LABELS,
  method: {
    password: "密码",
    passkey: "通行密钥",
    totp: "动态码",
    email: "邮箱",
    telegram: "Telegram",
    telegram_confirm: "Telegram 确认",
    manual: "手动",
    random: "随机生成",
    enabled: "开启",
    disabled: "关闭",
    ssh: "SSH",
    agent: "Agent 自己升级",
  },
  mode: {
    active: "主动模式",
    passive: "被动模式",
    direct: "直接连接",
    tmux: "tmux",
  },
  policy: {
    every: "每次登录",
    new_device: "仅新设备",
  },
  file: {
    audit: "审计日志",
    "support-bundle": "排障信息",
  },
  action: {
    rotate: "轮转",
    clean: "清空",
    installed: "安装",
    reinstalled: "重新安装",
    upgraded: "升级",
    updated: "更新",
  },
  authSource: {
    session: "临时填写",
    server: "已保存的密码或密钥",
  },
};
const EVENT_GROUPS = [
  {
    id: "important",
    label: "常用记录",
  },
  {
    id: "ai",
    label: "远程操作",
  },
  {
    id: "auth",
    label: "登录与认证",
  },
  {
    id: "security",
    label: "安全与设置变更",
  },
  {
    id: "all",
    label: "全部（含系统内部）",
  },
];
const TIME_RANGES = [
  {
    value: "24h",
    label: "最近 24 小时",
  },
  {
    value: "7d",
    label: "最近 7 天",
  },
  {
    value: "30d",
    label: "最近 30 天",
  },
  {
    value: "all",
    label: "全部时间",
  },
];
const PAGE_SIZES = [10, 20, 50, 100];
const HIDDEN_DETAIL_KEYS =
  /digest|token|secret|password|userAgent|ip$|actorId|cols|rows|closeCode|cookieAction|responseState|sha256|execId|timeoutMs|forwardedFor|^tool$|^sessionId$|^timestamp$|^socketIp$|^reportedClientIp$/i;
const COMMAND_EVENTS = new Set(["webssh_execute", "mcp_exec", "mcp_file_write"]);
const COMMAND_HIDDEN_KEYS = new Set(["username", "via", "mcpClient"]);
const COMMAND_KEY_ORDER = ["server", "exitCode", "ok", "path", "backup"];
const GROUP_IDS = new Set(["important", "ai", "auth", "security", "all"]);
function isCommandEvent(e) {
  return COMMAND_EVENTS.has(e);
}
function eventTitle(e) {
  return EVENT_LABELS[e] || e || "-";
}
function eventTone(e, t) {
  const r = t ?? {};
  const i = String(e || "");
  if (
    /failure|failed|denied|rate_limited|replayed/.test(i) ||
    r.ok === false
  ) {
    return "danger";
  }
  if (/disable|revoke|clear|pruned|changed|updated|delete|regenerated|unbind|rejected|reset|uninstall|new_network/.test(i)) {
    return "warning";
  }
  if (isCommandEvent(i)) {
    return "info";
  }
  if (/login_success|^login$|(passkey|github)_login$|login_confirm|enable|approved|restored/.test(i)) {
    return "success";
  }
  return "neutral";
}
function actorText(e, t, r) {
  const i = t ?? {};
  if (i.mcpClient) {
    return `远程 MCP · ${i.mcpClient}`;
  }
  return i.username || r?.user_id || "系统 / 自动";
}
function clientIp(e, t) {
  const r = e ?? {};
  return t?.ip_address || t?.ipAddress || r.ip || r.clientIP || "";
}
function formatAuditTime(e) {
  if (!e) {
    return "-";
  }
  const t = Number(e);
  const r = Number.isFinite(t) ? t : new Date(String(e)).getTime();
  if (!Number.isFinite(r)) {
    return String(e);
  }
  const i = B.parts(r);
  const c = (s) => String(s).padStart(2, "0");
  return `${i.year}/${c(i.month0 + 1)}/${c(i.day)} ${c(i.hour)}:${c(i.minute)}:${c(i.second)}`;
}
function formatDuration(e) {
  const t = Number(e);
  if (Number.isFinite(t)) {
    if (t < 1000) {
      return `${t} ms`;
    }
    return `${(t / 1000).toFixed(t < 10000 ? 1 : 0)} 秒`;
  }
  return String(e);
}
function formatDetailValue(e, t) {
  if (e === "durationMs") {
    return formatDuration(t);
  }
  if (e === "expiresAt" && t) {
    return formatAuditTime(t < 1e12 ? t * 1000 : t);
  }
  if (e === "ok" && typeof t === "boolean") {
    if (t) {
      return "成功";
    }
    return "失败";
  }
  const r = typeof t === "string" ? DETAIL_VALUE_LABELS[e]?.[t] : undefined;
  if (r) {
    return r;
  }
  if (t === true) {
    return "是";
  }
  if (t === false) {
    return "否";
  }
  if (t && typeof t === "object") {
    if (e === "target") {
      const i = t;
      return i.name || i.sid || JSON.stringify(t);
    }
    return JSON.stringify(t);
  }
  return String(t);
}
function detailRows(e, t) {
  if (!e || typeof e !== "object") {
    return [];
  }
  const r = isCommandEvent(t);
  const i = [];
  const c = r
    ? [
        ...COMMAND_KEY_ORDER.filter((o) => o in e),
        ...Object.keys(e).filter((o) => !COMMAND_KEY_ORDER.includes(o)),
      ]
    : Object.keys(e);
  const s = r && typeof e.status === "string" && ["running", "queued", "canceling"].includes(e.status);
  const g = e.status !== undefined && e.status !== null && e.status !== "";
  for (const o of c) {
    if (o === "commandPreview" || o === "command" || o === "params" || (o === "ok" && (s || g))) {
      continue;
    }
    const u = e[o];
    if (!(r && COMMAND_HIDDEN_KEYS.has(o)) && !(u == null || u === "" || HIDDEN_DETAIL_KEYS.test(o))) {
      if (o === "target" && typeof u === "object") {
        const h = u;
        i.push({
          label: "目标节点",
          value: h.name || h.sid || "-",
        });
        continue;
      }
      if (typeof u !== "object") {
        i.push({
          label: DETAIL_KEY_LABELS[o] || o,
          value: formatDetailValue(o, u),
        });
      }
    }
  }
  return i;
}
function rangeStartMs(timeRange, t = Date.now()) {
  switch (timeRange) {
    case "24h":
      return t - 24 * 3600 * 1000;
    case "7d":
      return t - 168 * 3600 * 1000;
    case "30d":
      return t - 720 * 3600 * 1000;
    default:
      return null;
  }
}
function buildQuery(e) {
  const urlSearchParams = new URLSearchParams();
  if (e.group) {
    urlSearchParams.set("eventGroup", e.group);
  }
  const r = rangeStartMs(e.timeRange, e.nowMs);
  if (r) {
    urlSearchParams.set("startTime", String(r));
  }
  const kw = e.keyword.trim();
  if (kw) {
    urlSearchParams.set("keyword", kw);
    // 页面上显示的是中文名，搜的时候换成事件代号
    const types = Object.keys(EVENT_LABELS).filter((k) => EVENT_LABELS[k].toLowerCase().includes(kw.toLowerCase()));
    if (types.length) {
      urlSearchParams.set("keywordTypes", types.join(","));
    }
  }
  if (!e.forExport) {
    urlSearchParams.set("page", String(e.page ?? 1));
    urlSearchParams.set("pageSize", String(e.pageSize ?? 20));
    if (e.includeCounts) {
      urlSearchParams.set("includeCounts", "1");
    }
  }
  return urlSearchParams;
}
function parseFilters(e) {
  const t = new URLSearchParams(e);
  const r = t.get("eventGroup");
  return {
    group: r && GROUP_IDS.has(r) ? r : "important",
    keyword: t.get("keyword") || "",
  };
}
function rowView(row) {
  const details = row.event_data ?? {};
  const eventType = row.event_type || row.eventType || "";
  return {
    time: formatAuditTime(row.timestamp),
    event: eventTitle(eventType, details),
    eventType,
    operator: actorText(eventType, details, row),
    ip: clientIp(details, row) || null,
    userAgent: row.user_agent || row.userAgent || null,
    details,
  };
}
const PAGE_SIZE_KEY = "nodelux.adminList.auditLogs.pageSize";
const LEGACY_PAGE_SIZE_KEY = "ds-page-size:auditLogs";
function parsePageSize(e) {
  if (e === null) {
    return null;
  }
  const t = Number(e);
  if (PAGE_SIZES.includes(t)) {
    return t;
  }
  return null;
}
function loadPageSize(e = 20) {
  if (typeof window === "undefined") {
    return e;
  }
  try {
    const t = parsePageSize(window.localStorage.getItem(PAGE_SIZE_KEY));
    if (t !== null) {
      return t;
    }
    const r = parsePageSize(window.localStorage.getItem(LEGACY_PAGE_SIZE_KEY));
    if (r !== null) {
      return r;
    }
    return e;
  } catch {
    return e;
  }
}
function savePageSizePref(e) {
  if (!(typeof window === "undefined")) {
    try {
      window.localStorage.setItem(PAGE_SIZE_KEY, String(e));
      window.localStorage.removeItem(LEGACY_PAGE_SIZE_KEY);
    } catch {}
  }
}
function sameFilters(e, t) {
  if (!e || !t) {
    return false;
  }
  return (
    e.group === t.group &&
    e.timeRange === t.timeRange &&
    e.keyword.trim() === t.keyword.trim() &&
    e.page === t.page &&
    e.pageSize === t.pageSize
  );
}
function filterSummary(e) {
  const t = EVENT_GROUPS.find((s) => s.id === e.group)?.label ?? e.group;
  const r = TIME_RANGES.find((s) => s.value === e.timeRange)?.label ?? e.timeRange;
  const i = [t, r];
  const c = e.keyword.trim();
  if (c) {
    i.push(`关键词「${c}」`);
  }
  return i.join(" · ");
}
const AUDIT_API = "/api/admin/audit";
async function fetchAuditLogs(e, signal) {
  const r = buildQuery({
    group: e.group,
    timeRange: e.timeRange,
    keyword: e.keyword,
    page: e.page,
    pageSize: e.pageSize,
    includeCounts: e.includeCounts,
    forExport: false,
  });
  const i = await apiGet(`${AUDIT_API}/logs?${r.toString()}`, {
    signal,
    raw: true,
    fallbackError: "审计日志加载失败",
  });
  if (!i || i.success === false) {
    throw new H(i?.message || "审计日志加载失败", 200, i, "GET");
  }
  return {
    logs: Array.isArray(i.logs) ? i.logs : [],
    pagination: i.pagination ?? {
      page: e.page,
      pageSize: e.pageSize,
      total: 0,
      totalPages: 0,
    },
    groupCounts: i.groupCounts,
  };
}
function filenameFromDisposition(e, t) {
  if (!e) {
    return t;
  }
  const r = e.match(/filename\*=UTF-8''([^;]+)/i);
  if (r?.[1]) {
    try {
      return decodeURIComponent(r[1]);
    } catch {
      return r[1];
    }
  }
  const i = e.match(/filename="?([^";]+)"?/i);
  if (i?.[1]) {
    try {
      return decodeURIComponent(i[1]);
    } catch {
      return i[1];
    }
  }
  return t;
}
async function exportAuditLogs(e) {
  const t = buildQuery({
    group: e.group,
    timeRange: e.timeRange,
    keyword: e.keyword,
    forExport: true,
  });
  t.set("format", e.format);
  const r = await r_1(`${AUDIT_API}/export?${t.toString()}`, {
    headers: {
      Accept: "*/*",
    },
  });
  if (!r.ok) {
    let u = null;
    try {
      u = await r.json();
    } catch {
      u = null;
    }
    throw new H(u?.message || `请求失败：${r.status}`, r.status, u, "GET");
  }
  const i = `audit-logs-${Date.now()}.${e.format}`;
  const c = filenameFromDisposition(r.headers.get("Content-Disposition"), i);
  const s = await r.blob();
  const g = URL.createObjectURL(s);
  const aElement = document.createElement("a");
  aElement.href = g;
  aElement.download = c;
  document.body.appendChild(aElement);
  aElement.click();
  aElement.remove();
  window.setTimeout(() => URL.revokeObjectURL(g), 1000);
}
function AuditDetailDrawer({ row, onClose }) {
  const r = row?.event_data ?? {};
  const i = (row && (row.event_type || row.eventType)) || "";
  const c = row ? eventTitle(i, r) : "";
  const tone = row ? eventTone(i, r) : "neutral";
  const g = row ? actorText(i, r, row) : "";
  const o = row ? clientIp(r, row) || "本地 / 内部会话" : "";
  const u = row ? row.user_agent || row.userAgent || r.userAgent || "未记录" : "";
  const h = row ? detailRows(r, i) : [];
  const w = r.commandPreview || r.command || "";
  let r_params = r.params;
  if (typeof r_params === "string" && r_params.trim().startsWith("{")) {
    try {
      r_params = JSON.parse(r_params);
    } catch {}
  }
  const _ =
    r_params &&
    typeof r_params === "object" &&
    !Array.isArray(r_params) &&
    Object.keys(r_params).length === 1 &&
    "sid" in r_params &&
    !!r.target;
  const A =
    r_params && !_ ? (typeof r_params === "string" ? r_params : JSON.stringify(r_params, null, 2)) : "";
  const R = [r.stdoutPreview, r.stderrPreview].filter(Boolean).join(`
`);
  const T =
    row && row.event_data && Object.keys(row.event_data).length > 0
      ? JSON.stringify(row?.event_data, null, 2)
      : "";
  const O = async () => {
    if (!row) {
      return;
    }
    const p = await c_1(JSON.stringify(rowView(row), null, 2), null);
    n_2(p ? "已复制详情" : "复制失败，请手动复制", p ? "success" : "error");
  };
  const f = async () => {
    if (!w) {
      return;
    }
    const p = await c_1(w, null);
    n_2(p ? "已复制命令" : "复制失败，请手动复制", p ? "success" : "error");
  };
  return (
    <Drawer
      open={!!row}
      title={c}
      description={row ? `发生时间：${formatAuditTime(row.timestamp)}` : undefined}
      size="wide"
      footer={
        <FormDrawerFooter
          extra={
            <Button icon="copy" onClick={() => void O()}>
              复制详情
            </Button>
          }
          cancelLabel="关闭"
          onCancel={onClose}
        />
      }
      onClose={onClose}
    >
      {row ? (
        <div className="flex flex-col gap-3.5">
          <div className="flex items-center gap-2">
            <Badge tone={tone}>{c}</Badge>
          </div>
          <div className="surface-tile au-drawer-meta-grid">
            <div className="min-w-0">
              <div className="text-xs text-theme-secondary mb-1">操作者</div>
              <div className="text-13 font-medium text-theme-main break-all">{g}</div>
            </div>
            <div className="min-w-0">
              <div className="text-xs text-theme-secondary mb-1">来源 IP</div>
              <div className="text-13 font-medium text-theme-main font-mono break-all">{o}</div>
            </div>
            <div className="min-w-0">
              <div className="text-xs text-theme-secondary mb-1">事件代号</div>
              <div className="text-13 font-medium text-theme-main font-mono break-all">{i}</div>
            </div>
          </div>
          {h.length > 0 ? (
            <section className="flex flex-col gap-1.5">
              <h3 className="m-0 text-xs font-semibold text-theme-secondary">事件详情</h3>
              <KeyValueGrid
                className="surface-tile px-3.5 py-2 border border-theme-light"
                items={h.map((p, D) => ({
                  key: `${p.label}-${D}`,
                  label: p.label,
                  value: p.value,
                }))}
              />
            </section>
          ) : null}
          {w ? (
            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-xs font-semibold text-theme-secondary">执行命令</h3>
                <Button size="sm" variant="ghost" icon="copy" onClick={() => void f()}>
                  复制命令
                </Button>
              </div>
              <pre className="surface-tile au-drawer-code">{w}</pre>
            </section>
          ) : null}
          {A ? (
            <section className="flex flex-col gap-1.5">
              <h3 className="m-0 text-xs font-semibold text-theme-secondary">操作参数</h3>
              <pre className="surface-tile au-drawer-code">{A}</pre>
            </section>
          ) : null}
          {R ? (
            <section className="flex flex-col gap-1.5">
              <h3 className="m-0 text-xs font-semibold text-theme-secondary">终端输出摘要</h3>
              <pre className="surface-tile au-drawer-code">{R}</pre>
            </section>
          ) : null}
          {T ? (
            <section className="flex flex-col gap-1.5">
              <details open className="flex flex-col gap-1.5">
                <summary className="m-0 text-xs font-semibold text-theme-secondary cursor-pointer select-none">
                  结构化事件数据（JSON）
                </summary>
                <pre className="surface-tile au-drawer-code">{T}</pre>
              </details>
            </section>
          ) : null}
          <section className="flex flex-col gap-1.5">
            <h3 className="m-0 text-xs font-semibold text-theme-secondary">客户端标识（User-Agent）</h3>
            <pre className="surface-tile au-drawer-code">{u}</pre>
          </section>
        </div>
      ) : null}
    </Drawer>
  );
}
function $(e) {
  if (e) {
    return EVENT_GROUPS.every((t) => Number.isFinite(Number(e[t.id])));
  }
  return false;
}
function toListState(e, applied) {
  const logs = Array.isArray(e.logs) ? e.logs : [];
  return {
    logs,
    total: Number.isFinite(Number(e.pagination?.total)) ? Number(e.pagination.total) : logs.length,
    applied: {
      group: applied.group,
      timeRange: applied.timeRange,
      keyword: applied.keyword,
      page: Number(e.pagination?.page ?? applied.page) || applied.page,
      pageSize: Number(e.pagination?.pageSize ?? applied.pageSize) || applied.pageSize,
    },
  };
}
function AuditPage(e) {
  const t = useAdminLocation();
  const r = useMemo(() => parseFilters(t.search || ""), [t.search]);
  const [i, c] = useState(r.group);
  const [s, g] = useState("7d");
  const [o, u] = useState(r.keyword);
  const [h, w] = useState(r.keyword);
  const [m, _] = useState(1);
  const [A, R] = useState(() => loadPageSize(20));
  const P = useRef(null);
  const T = useRef(null);
  const O = useRef(false);
  if (!O.current) {
    O.current = true;
    const a = readInitialPageData();
    P.current = a;
    T.current = a ? null : pendingPageData();
  }
  const [f, p] = useState(() => P.current?.groupCounts ?? null);
  const [D, ne] = useState("");
  const [row, z] = useState(null);
  const F = useAsyncAction();
  const ae = useRef(t.search || "");
  const G = useRef(f);
  G.current = f;
  const V = useRef($(P.current?.groupCounts) ? `7d\0${r.keyword}` : null);
  const j = useRef(false);
  const M = useRef(null);
  const d = useQuery(
    async (a) => {
      const applied = {
        group: i,
        timeRange: s,
        keyword: o,
        page: m,
        pageSize: A,
      };
      if (M.current) {
        const S = M.current;
        M.current = null;
        return S;
      }
      const P_current = P.current;
      if (P_current) {
        P.current = null;
        return toListState(P_current, applied);
      }
      const T_current = T.current;
      if (T_current) {
        T.current = null;
        try {
          const S = await T_current;
          if (a.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          if (S) {
            if (S.groupCounts) {
              G.current = S.groupCounts;
              if ($(S.groupCounts)) {
                V.current = `${s}\0${o}`;
              }
              p(S.groupCounts);
            }
            return toListState(S, applied);
          }
        } catch {
          if (a.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
        }
      }
      const C = `${s}\0${o}`;
      const H = !$(G.current) || V.current !== C;
      const includeCounts = j.current || H;
      j.current = false;
      const k = await fetchAuditLogs(
        {
          group: i,
          timeRange: s,
          keyword: o,
          page: m,
          pageSize: A,
          includeCounts,
        },
        a,
      );
      if (a.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (k.groupCounts) {
        G.current = k.groupCounts;
        if ($(k.groupCounts)) {
          V.current = C;
        }
        p(k.groupCounts);
      }
      return {
        logs: k.logs,
        total: Number.isFinite(Number(k.pagination?.total)) ? Number(k.pagination.total) : k.logs.length,
        applied,
      };
    },
    [i, s, o, m, A],
    {
      keepPrevious: true,
    },
  );
  useEffect(() => {
    const a = t.search || "";
    if (a === ae.current) {
      return;
    }
    ae.current = a;
    const l = parseFilters(a);
    j.current = true;
    c(l.group);
    u(l.keyword);
    w(l.keyword);
    _(1);
    z(null);
  }, [t.search]);
  useEffect(() => {
    if (h === o) {
      return;
    }
    const a = window.setTimeout(() => {
      u(h);
      _(1);
    }, 260);
    return () => window.clearTimeout(a);
  }, [h, o]);
  const Y = () => {
    j.current = true;
    d.reload();
  };
  const onChange = (a) => {
    c(a);
    _(1);
  };
  const Re = (a) => {
    g(a);
    _(1);
  };
  const Le = (a) => {
    R(a);
    _(1);
    savePageSizePref(a);
  };
  const onClick = () => {
    const d_data = d.data;
    if (d_data) {
      M.current = d_data;
      c(d_data.applied.group);
      g(d_data.applied.timeRange);
      u(d_data.applied.keyword);
      w(d_data.applied.keyword);
      _(d_data.applied.page);
      R(d_data.applied.pageSize);
    }
  };
  const re = async (format) => {
    if (!F.busy) {
      ne(format);
      try {
        await F.run(
          () =>
            exportAuditLogs({
              group: i,
              timeRange: s,
              keyword: o,
              format,
            }),
          {
            action: "导出审计日志",
            method: "GET",
            successMessage: format === "csv" ? "已导出 CSV" : "已导出 JSON",
          },
        );
      } finally {
        ne("");
      }
    }
  };
  const rows = d.data?.logs ?? [];
  const totalItems = d.data?.total ?? 0;
  const b = d.data?.applied ?? null;
  const E = !!d.data || !!d.error || !d.loading;
  const Q = d.error ? readErrorMessage(d.error, "审计日志") : "";
  const countLoading = !$(f) && !d.error && (d.loading || !E);
  const items = EVENT_GROUPS.map((a) => ({
    id: a.id,
    label: a.label,
    count: f && Number.isFinite(Number(f[a.id])) ? Number(f[a.id]) : undefined,
    countLoading,
  }));
  const oe = {
    group: i,
    timeRange: s,
    keyword: o,
    page: m,
    pageSize: A,
  };
  const B = !!(b && !sameFilters(b, oe));
  const pageSize = b?.pageSize ?? A;
  const ze = b?.page ?? m;
  const Fe = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.max(1, Math.min(ze, Fe));
  const ce = f && Number(f.all) === 0 && !(b?.keyword ?? o).trim() && (b?.timeRange ?? s) === "all";
  const columns = useMemo(
    () => [
      {
        key: "time",
        title: "时间",
        mobileLabel: "时间",
        width: "160px",
        nowrap: true,
        cellClassName: "au-cell-time",
        render: (a) => formatAuditTime(a.timestamp),
      },
      {
        key: "event",
        title: "事件",
        mobileLabel: "事件",
        width: "156px",
        nowrap: true,
        render: (a) => {
          const l = a.event_data ?? {};
          const y = a.event_type || a.eventType || "";
          return <Badge tone={eventTone(y, l)}>{eventTitle(y, l)}</Badge>;
        },
      },
      {
        key: "actor",
        title: "操作者 / 来源 IP",
        mobileLabel: "操作者 / IP",
        width: "168px",
        render: (a) => {
          const l = a.event_data ?? {};
          const y = a.event_type || a.eventType || "";
          const v = actorText(y, l, a);
          const C = clientIp(l, a) || "本地 / 内部会话";
          return (
            <div className="min-w-0">
              <div className="au-actor-main admin-tip-target" tabIndex={0} data-tooltip={v}>
                {v}
              </div>
              <div className="au-actor-ip admin-tip-target" tabIndex={0} data-tooltip={C}>
                {C}
              </div>
            </div>
          );
        },
      },
      {
        key: "summary",
        title: "详情摘要",
        mobilePrimary: true,
        render: (a) => {
          const l = a.event_data ?? {};
          const y = a.event_type || a.eventType || "";
          const C =
            detailRows(l, y)
              .map((U) => `${U.label}：${U.value}`)
              .join(" · ") || "—";
          const H = l.commandPreview || l.command || "";
          return (
            <div className="min-w-0 max-w-full">
              <div className="au-summary-text">{C}</div>
              {H ? (
                <div className="au-summary-cmd" data-tooltip="点击行查看并复制完整命令">
                  {H}
                </div>
              ) : null}
            </div>
          );
        },
      },
    ],
    [],
  );
  return (
    <div className="admin-entry-stack min-w-0" data-admin-page-view="audit">
      <PageHeader
        title="审计日志"
        actions={
          <>
            <a href="/admin/security-settings" className="ds-button">
              <I_2 name="back" size="sm" />
              <span>返回安全与访问</span>
            </a>
            <Button icon="download" disabled={F.busy} onClick={() => void re("csv")}>
              {D === "csv" ? "导出中…" : "导出 CSV"}
            </Button>
            <Button icon="download" disabled={F.busy} onClick={() => void re("json")}>
              {D === "json" ? "导出中…" : "导出 JSON"}
            </Button>
          </>
        }
      />
      <Card padded={false}>
        <div className="admin-card-toolbar">
          <SubTabs items={items} value={i} onChange={onChange} ariaLabel="审计日志分类" transition />
        </div>
        <div className="admin-card-toolbar">
          <ListToolbar
            search={h}
            onSearchChange={w}
            searchPlaceholder="搜索事件、操作者、IP、节点或命令"
            searchAriaLabel="搜索审计记录"
            filters={
              <>
                <Select
                  size="sm"
                  ariaLabel="时间范围"
                  className="au-select"
                  value={s}
                  options={TIME_RANGES.map((a) => ({
                    value: a.value,
                    label: a.label,
                  }))}
                  onChange={(a) => Re(a || "7d")}
                />
                <Select
                  size="sm"
                  ariaLabel="每页条数"
                  className="au-select"
                  value={String(A)}
                  options={PAGE_SIZES.map((a) => ({
                    value: String(a),
                    label: `${a} 条/页`,
                  }))}
                  onChange={(a) => Le(Number(a) || 20)}
                />
              </>
            }
            actions={
              <Button size="sm" icon="refresh" loading={d.loading} aria-label="刷新" onClick={Y}>
                刷新
              </Button>
            }
          />
        </div>
        <TabPanel tabKey={i} className="min-w-0">
          {d.error && b && rows.length > 0 ? (
            <Banner
              tone="danger"
              className="rounded-none border-x-0 border-t-0"
              actions={
                <>
                  {B ? (
                    <Button variant="ghost" size="sm" onClick={onClick}>
                      恢复上次条件
                    </Button>
                  ) : null}
                  <Button size="sm" icon="refresh" loading={d.loading} onClick={Y}>
                    重试
                  </Button>
                </>
              }
            >
              <div className="font-medium text-theme-error">
                {B
                  ? `筛选查询失败（${filterSummary(oe)}）：${Q || "请求失败"}`
                  : `刷新失败：${Q || "审计日志加载失败"}`}
              </div>
              <div className="text-xs text-theme-secondary mt-0.5">
                {B
                  ? `下方仍展示上次已生效结果：${filterSummary(b)}（第 ${b.page} 页）`
                  : "下方仍展示上次成功加载的记录，请点击重试获取最新数据。"}
              </div>
            </Banner>
          ) : null}
          {E && d.error && (!b || rows.length === 0) ? (
            <div className="px-4 py-5">
              <R_1 error={d.error} fallbackTitle={Q || "审计日志加载失败"} onRetry={Y} />
            </div>
          ) : E && rows.length === 0 ? (
            <div className="px-4 py-5">
              <EmptyState
                kind="empty"
                title={ce ? "暂无审计记录" : "没有匹配的审计记录"}
                action={
                  !ce && (i !== "all" || s !== "all" || o.trim())
                    ? {
                        label: "查看全部",
                        onClick: () => {
                          c("all");
                          g("all");
                          u("");
                          w("");
                          _(1);
                        },
                      }
                    : undefined
                }
              />
            </div>
          ) : (
            <>
              <div
                className="au-table-wrap"
                data-stale={d.error && B ? "true" : undefined}
                data-loading={d.loading && E ? "true" : undefined}
              >
                <DataTable
                  layout="fixed"
                  rows={rows}
                  columns={columns}
                  rowKey={(a, l) => `${a.id ?? a.timestamp}-${l}`}
                  loading={!E}
                  skeletonCount={5}
                  onRowClick={(a) => z(a)}
                  rowProps={(a) => {
                    const l = a.event_data ?? {};
                    return {
                      tabIndex: 0,
                      "aria-label": `查看 ${eventTitle(a.event_type || a.eventType || "", l)} 详情`,
                      onKeyDown: (v) => {
                        if (v.key === "Enter" || v.key === " ") {
                          v.preventDefault();
                          z(a);
                        }
                      },
                    };
                  }}
                />
              </div>
              {E && rows.length > 0 ? (
                <Pagination
                  totalItems={totalItems}
                  currentPage={currentPage}
                  pageSize={pageSize}
                  disabled={d.loading}
                  ariaLabel="审计日志分页"
                  onPageChange={(a) => _(a)}
                />
              ) : null}
            </>
          )}
        </TabPanel>
      </Card>
      <AuditDetailDrawer row={row} onClose={() => z(null)} />
    </div>
  );
}
export function prefetch(e, t) {
  const { group, keyword } = parseFilters(e.search);
  return fetchAuditLogs({
    group,
    timeRange: "7d",
    keyword,
    page: 1,
    pageSize: loadPageSize(20),
    includeCounts: true,
  }).catch(() => null);
}
export { AuditPage as default };
