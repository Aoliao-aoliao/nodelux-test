import { HttpError as H, describeRequestError as d_1 } from "../app/http";
import {
  pad2,
  apiRequest,
  apiMessage,
  useDraft,
  useAsyncAction,
  useQuery,
  FormField,
  Switch,
  SegmentedControl,
  FormDrawerFooter,
  Drawer,
  FormFields,
  Button,
  Badge,
  formatRelativeTime,
  useConfirm,
  readErrorMessage,
  Input,
  Textarea,
  Select,
  Banner,
  Card,
  Checkbox,
  runWithToast,
  useListTable,
  SubTabs,
  ListToolbar,
  DataTable,
  Pagination,
  formatDateTime,
  TruncatedText,
  IconButton,
  CopyButton,
  KeyValueGrid,
  NumberInput,
  formatBytesOr,
  QueryView,
  MoreMenu,
  PageHeader,
  TabPanel,
} from "./admin-core";
import "../app/format";
import "../app/shared-utils";
import { useEffect, useState, useMemo, useRef, useCallback, useLayoutEffect } from "react";
import { Icon as I_2 } from "../app/Icon";
import {
  navigate,
  useEmerge,
  invalidateResources,
  invalidatePageData,
  useAdminLocation,
  readInitialPageData,
  pendingPageData,
  addLeaveGuard,
} from "./admin-router";
import { toast as n_2, Dialog as D_2 } from "../app/ui-core";
import { StateLines as CA_2, ErrorState as R_2, StateView as S_3 } from "../app/State";
import { TimeInput } from "./AdminDateTimeInput";
import {
  RULE_NEEDS,
  inRuleScope,
  ruleApplies,
  ruleCoverage,
  ruleTopics,
  sameTopic,
  scopePriority,
} from "./rule-scope";
import { copyText as c_1 } from "../app/clipboard";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const CHANNEL_KEYS = ["telegram", "email", "webhook"];
const CHANNEL_LABELS = {
  telegram: "Telegram",
  email: "邮件",
  webhook: "Webhook",
};
const SKIP_REASONS = {
  NO_RECIPIENTS: "无收件人",
  MUTED: "节点通知已静默",
  DND: "免打扰时段，结束后补发",
  NOT_NOTIFIED: "告警时没有通知到人，恢复不再通知",
  GROUP_SKIPPED: "安全通知只发私聊，不发到群和频道",
  PANEL_RESTARTED: "面板重启，没有发完",
  DEDUP: "重复通知，已合并",
  QUIET_HOURS: "处于静默时段",
  MAINTENANCE: "处于维护时段",
  NOTIFICATION_UNAVAILABLE: "渠道没有配好或没有启用",
  EMAIL_NOT_CONFIGURED: "邮件没有配好或没有启用",
  WEBHOOK_NOT_CONFIGURED: "没有启用的 Webhook 端点",
  RATE_LIMITED: "触发频率限制",
  TIMEOUT: "请求超时",
  PROVIDER_ERROR: "通道调用失败",
};
function toEventList(e) {
  return e.map(([n, s]) => ({
    key: n,
    label: s,
  }));
}
const BUILTIN_RULES = {
  "node-status": {
    key: "node-status",
    name: "掉线与恢复",
    group: "节点",
    icon: "disconnect",
    description: "节点离线达设定时长后通知，恢复时成对发送",
    events: toEventList([["serverOffline", "掉线与恢复"]]),
    params: {
      offlineDelaySec: 120,
      offlineDelayActiveSec: 120,
    },
    scope: true,
  },
  "node-onboarding": {
    key: "node-onboarding",
    name: "新服务器接入",
    group: "节点",
    icon: "server",
    description: "自动发现新服务器、服务器通过审批",
    events: toEventList([
      ["newServerDiscovered", "发现新服务器"],
      ["serverApproved", "服务器通过审批"],
    ]),
    params: {},
    scope: false,
  },
  "service-status": {
    key: "service-status",
    name: "服务异常",
    group: "探测",
    icon: "world-www",
    description: "HTTP 服务在所有监测节点上都持续失败后通知，恢复时成对发送",
    events: toEventList([["httpAvailability", "服务异常与恢复"]]),
    params: {
      failureMinutes: 5,
    },
    scope: true,
    scopeSubject: "service",
  },
  "status-summary": {
    key: "status-summary",
    name: "状态汇总",
    group: "系统",
    icon: "report",
    description: "按设定时间发送全部节点的在线情况",
    events: toEventList([["statusSummary", "状态汇总"]]),
    params: {
      times: ["09:00"],
    },
    scope: false,
  },
  security: {
    key: "security",
    name: "登录与安全",
    group: "安全",
    icon: "shield-lock",
    description: "登录、MCP 授权、2FA 与通行密钥变更、敏感数据导出；Telegram 只发私聊",
    events: toEventList([
      ["loginSuccess", "登录成功"],
      ["loginFailure", "登录失败"],
      ["accountLocked", "账户锁定"],
      ["loginPathChange", "登录入口变更"],
      ["mcpCredentialCreated", "新 MCP 授权"],
      ["mcpCredentialReplayed", "凭证重复使用"],
      ["mcpTokenNewNetwork", "令牌新网段"],
      ["twoFactorChange", "2FA 设置变更"],
      ["sensitiveExport", "下载数据库、查看 SSH 密码"],
    ]),
    params: {
      loginFailureDebounceWindow: 300000,
      loginFailureDebounceThreshold: 3,
    },
    scope: false,
  },
  "system-notice": {
    key: "system-notice",
    name: "系统提醒",
    group: "系统",
    icon: "database",
    description: "数据库容量与增长、定时备份失败、主机地址更新、插件故障",
    events: toEventList([
      ["storageCapacity", "数据库容量"],
      ["storageGrowth", "数据库增长"],
      ["backupFailed", "定时备份失败"],
      ["hostAddressChange", "主机地址自动更新"],
      ["pluginStatus", "插件故障"],
    ]),
    params: {
      warningThresholdMb: 500,
      growthWarningMbPerDay: 50,
    },
    scope: true,
  },
  "route-policy": {
    key: "route-policy",
    name: "线路变更",
    group: "探测",
    icon: "route",
    description: "路由监控方案打开「线路变更时通知」后，连续两次测到同一条新线路时通知",
    events: toEventList([["routeChange", "线路变更"]]),
    params: {},
    scope: true,
  },
  "inbound-webhook": {
    key: "inbound-webhook",
    name: "接收消息",
    group: "接收",
    icon: "inbox",
    description: "外部系统经接收入口推送的消息、告警与恢复",
    events: toEventList([["inboundMessage", "消息、告警与恢复"]]),
    params: {},
    scope: false,
  },
  "inbound-heartbeat": {
    key: "inbound-heartbeat",
    name: "心跳超时",
    group: "接收",
    icon: "heartbeat",
    description: "心跳入口在截止加宽限内未收到上报时通知，恢复时成对发送",
    events: toEventList([["heartbeatMissed", "超时与恢复"]]),
    params: {},
    scope: false,
  },
};
const SERVICE_DOWN_HINT = "所有监测节点都失败才算异常，只要有一个节点能打开就不通知";
const PARAM_LABELS = {
  offlineDelaySec: {
    label: "被动模式离线判定（秒，5–300）",
    name: "被动模式离线判定",
    unit: "秒",
    scale: 1,
  },
  offlineDelayActiveSec: {
    label: "主动模式离线判定（秒，0–300）",
    name: "主动模式离线判定",
    unit: "秒",
    scale: 1,
  },
  failureMinutes: {
    label: "异常判定时长（分钟，1–60）",
    name: "异常判定时长",
    unit: "分钟",
    scale: 1,
    hint: SERVICE_DOWN_HINT,
  },
  times: {
    label: "每日发送时间（UTC+8，HH:MM，逗号分隔，最多 10 个）",
    name: "每日发送时间",
    unit: "",
    scale: 1,
  },
  loginFailureDebounceWindow: {
    label: "登录失败防抖窗口（分钟，1–60）",
    name: "登录失败防抖窗口",
    unit: "分钟",
    scale: 60000,
  },
  loginFailureDebounceThreshold: {
    label: "登录失败防抖阈值（次，1–100）",
    name: "登录失败防抖阈值",
    unit: "次",
    scale: 1,
  },
  warningThresholdMb: {
    label: "数据库容量预警线（MB，100–10000）",
    name: "数据库容量预警线",
    unit: "MB",
    scale: 1,
  },
  growthWarningMbPerDay: {
    label: "日增长预警线（MB/天，10–500）",
    name: "日增长预警线",
    unit: "MB/天",
    scale: 1,
  },
};
const PARAM_RANGES = {
  offlineDelaySec: [5, 300],
  offlineDelayActiveSec: [0, 300],
  loginFailureDebounceWindow: [60000, 3600000],
  loginFailureDebounceThreshold: [1, 100],
  warningThresholdMb: [100, 10000],
  growthWarningMbPerDay: [10, 500],
  failureMinutes: [1, 60],
};
const COMBO_METRICS = {
  cpu: {
    label: "CPU 使用率",
    unit: "%",
    max: 100,
  },
  mem: {
    label: "内存使用率",
    unit: "%",
    max: 100,
  },
  disk: {
    label: "硬盘使用率",
    unit: "%",
    max: 100,
  },
  connections_total: {
    label: "连接数",
    unit: "个",
    max: 1000000,
  },
  bandwidth: {
    label: "网络带宽",
    unit: "Mbps",
    max: 100000,
  },
};
const DEFAULT_NOISE_FIELDS = ["hits", "cooldown", "dedup"];
function ruleType(e) {
  const noiseFields = e.noiseFields ?? DEFAULT_NOISE_FIELDS;
  return {
    unit: "",
    metric: null,
    defaultThresholds: [],
    noiseFields,
    savedNoiseFields: e.savedNoiseFields ?? noiseFields,
    noiseDefaults: {
      hits: 1,
      cooldown: 0,
      dedup: 0,
    },
    quietHours: false,
    advanced: false,
    ...e,
  };
}
const RULE_TYPES = [
  ruleType({
    id: "stats-cpu",
    label: "CPU",
    group: "性能",
    description: "CPU 使用率持续超过阈值",
    icon: "cpu",
    unit: "%",
    apiType: "stats",
    metric: "cpu",
    defaultThresholds: [90],
    defaultSustain: 5,
    defaultName: "CPU使用率告警",
    thresholdMax: 100,
  }),
  ruleType({
    id: "stats-mem",
    label: "内存",
    group: "性能",
    description: "内存使用率持续超过阈值",
    icon: "memory",
    unit: "%",
    apiType: "stats",
    metric: "mem",
    defaultThresholds: [90],
    defaultSustain: 5,
    defaultName: "内存使用率告警",
    thresholdMax: 100,
  }),
  ruleType({
    id: "stats-disk",
    label: "硬盘",
    group: "性能",
    description: "任一块硬盘使用率超过阈值",
    icon: "disk",
    unit: "%",
    apiType: "stats",
    metric: "disk",
    defaultThresholds: [90],
    defaultSustain: 10,
    noiseFields: [],
    savedNoiseFields: ["hits", "cooldown", "dedup"],
    noiseDefaults: {
      hits: 1,
      cooldown: 0,
      dedup: 60,
    },
    defaultName: "硬盘使用率告警",
    thresholdMax: 100,
  }),
  ruleType({
    id: "stats-connections-total",
    label: "连接数",
    group: "性能",
    description: "连接总数超过阈值",
    icon: "connections",
    unit: "连接",
    apiType: "stats",
    metric: "connections_total",
    defaultThresholds: [],
    defaultSustain: 5,
    noiseDefaults: {
      hits: 1,
      cooldown: 0,
      dedup: 300,
    },
    defaultName: "连接数告警",
    thresholdMax: 1000000,
  }),
  ruleType({
    id: "stats-bandwidth",
    label: "网络带宽",
    group: "性能",
    description: "平均带宽超过阈值",
    icon: "arrows-transfer-up-down",
    unit: "Mbps",
    apiType: "stats",
    metric: "bandwidth",
    defaultThresholds: [800],
    noiseFields: [],
    quietHours: true,
    advanced: true,
    defaultName: "网络带宽告警",
    thresholdMax: 1000000,
  }),
  ruleType({
    id: "stats-combo",
    label: "组合条件",
    group: "性能",
    description: "多项指标同时超标",
    icon: "stack-2",
    apiType: "stats",
    metric: "combo",
    defaultSustain: 5,
    defaultName: "组合条件告警",
  }),
  ruleType({
    id: "traffic-threshold",
    label: "流量",
    group: "流量",
    description: "周期已用流量达到比例",
    icon: "traffic-quota",
    unit: "%",
    apiType: "traffic-threshold",
    metric: "traffic.ratio",
    defaultThresholds: [80],
    noiseFields: [],
    quietHours: true,
    advanced: true,
    defaultName: "流量阈值告警",
    thresholdMax: 100,
  }),
  ruleType({
    id: "service-status",
    label: "服务状态",
    group: "探测",
    description: "指定 HTTP 服务单独设置判定与渠道，所有监测节点都失败才算异常",
    icon: "world-www",
    apiType: "service-status",
    metric: "http.availability",
    noiseFields: [],
    defaultName: "服务状态告警",
    scopeSubject: "service",
  }),
  ruleType({
    id: "monitor-tcping",
    label: "TCPing",
    group: "探测",
    description: "探测延迟或失败率超标",
    icon: "network",
    unit: "ms",
    apiType: "monitor",
    metric: "avg_time",
    defaultThresholds: [200],
    defaultSustain: 5,
    defaultName: "探测延迟告警",
  }),
  ruleType({
    id: "mtr-route-change",
    label: "MTR 路由",
    group: "探测",
    description: "路由或运营商变化",
    icon: "git-branch",
    apiType: "mtr-route-change",
    noiseFields: ["cooldown"],
    defaultName: "MTR 路由变化告警",
  }),
  ruleType({
    id: "server-renewal",
    label: "续费",
    group: "续费",
    description: "到期提醒与自动续费结果",
    icon: "calendar-repeat",
    apiType: "server-renewal",
    metric: "renewal.event",
    noiseFields: [],
    savedNoiseFields: ["cooldown", "dedup"],
    noiseDefaults: {
      hits: 1,
      cooldown: 0,
      dedup: 3600,
    },
    defaultName: "续费提醒",
  }),
];
const RULE_TYPE_MAP = new Map(RULE_TYPES.map((e) => [e.id, e]));
const THRESHOLD_TYPES = new Set(["stats-cpu", "stats-mem", "stats-disk", "stats-connections-total"]);
const SUSTAIN_TYPES = new Set([...THRESHOLD_TYPES, "monitor-tcping", "stats-combo"]);
const RENEWAL_EVENTS = ["reminder", "success", "failed", "grace"];
const RENEWAL_EVENT_LABELS = {
  reminder: "到期前提醒",
  success: "自动续期顺延与确认",
  failed: "自动续期失败",
  grace: "宽限期提醒",
};
function uniqueStrings(e) {
  if (Array.isArray(e)) {
    return [...new Set(e.map((n) => String(n ?? "").trim()).filter(Boolean))];
  }
  return [];
}
function isPlainObject(e) {
  return !!e && typeof e === "object" && !Array.isArray(e);
}
const asObject = (e) => {
  if (isPlainObject(e)) {
    return e;
  }
  return {};
};
function builtinKeyOf(e) {
  if (!e || String(e.type || "").trim() !== "builtin") {
    return null;
  }
  return String(e.signal_json?.builtin || "").trim() || null;
}
const dynamicRuleCache = new Map();
function setDynamicBuiltinRules(dynamicBuiltinRules) {
  if (isPlainObject(dynamicBuiltinRules)) {
    dynamicRuleCache.clear();
    for (const [n, s] of Object.entries(dynamicBuiltinRules)) {
      if (n && isPlainObject(s)) {
        dynamicRuleCache.set(n, s);
      }
    }
  }
}
function dynamicBuiltinDef(e) {
  const n = dynamicRuleCache.get(e);
  const s = globalThis.DS_DYNAMIC_BUILTIN_RULES?.[e];
  const i = isPlainObject(n) ? n : s;
  if (!isPlainObject(i)) {
    return null;
  }
  const l = (Array.isArray(i.events) ? i.events : [])
    .filter((o) => isPlainObject(o) && !!o.key)
    .map((o) => ({
      key: String(o.key),
      label: String(o.label || o.title || o.key),
    }));
  return {
    key: e,
    name: String(i.name || e),
    group: String(i.group || "系统"),
    icon: "extension",
    description: String(i.description || i.name || e),
    events: l,
    params: isPlainObject(i.params)
      ? {
          ...i.params,
        }
      : {},
    scope: !!i.scope,
    ...(i.scopeSubject === "service"
      ? {
          scopeSubject: "service",
        }
      : {}),
  };
}
function resolveBuiltinDef(e, n) {
  if (!e) {
    return null;
  }
  if (BUILTIN_RULES[e]) {
    return BUILTIN_RULES[e];
  }
  const s = dynamicBuiltinDef(e);
  if (s) {
    return s;
  }
  if (n && "events" in n && Array.isArray(n.events)) {
    return n;
  }
  const i = n;
  const a = isPlainObject(i?.condition_json?.events)
    ? Object.keys(i.condition_json.events).map((o) => ({
        key: o,
        label: o,
      }))
    : [];
  const l = asObject(i?.scope_json);
  return {
    key: e,
    name: i?.name || e,
    group: "系统",
    icon: "extension",
    description: i?.name || e,
    events: a,
    params: isPlainObject(i?.condition_json?.params)
      ? {
          ...i.condition_json.params,
        }
      : {},
    scope: !!(l.mode || Array.isArray(l.excludeSids) || Array.isArray(l.excludeTargetIds)),
    ...(Array.isArray(l.excludeTargetIds)
      ? {
          scopeSubject: "service",
        }
      : {}),
  };
}
function ruleBuiltinDef(e) {
  const n = builtinKeyOf(e);
  if (n) {
    return resolveBuiltinDef(n, e);
  }
  return null;
}
function ruleUiType(e) {
  const n = String(e?.type || "").trim();
  if (n === "builtin") {
    return `builtin:${String(e?.signal_json?.builtin || "").trim()}`;
  }
  if (n === "traffic-threshold" || n === "traffic") {
    return "traffic-threshold";
  }
  if (n === "server-renewal" || n === "service-status" || n === "mtr-route-change") {
    return n;
  }
  if (n === "monitor") {
    return "monitor-tcping";
  }
  if (n === "stats") {
    const s = String(e?.signal_json?.metric || e?.condition_json?.metric || "")
      .trim()
      .toLowerCase();
    return (
      {
        bandwidth: "stats-bandwidth",
        cpu: "stats-cpu",
        disk: "stats-disk",
        connections_total: "stats-connections-total",
        combo: "stats-combo",
      }[s] || "stats-mem"
    );
  }
  return "traffic-threshold";
}
const GROUP_CATEGORIES = {
  节点: "node",
  探测: "probe",
  安全: "security",
  系统: "system",
  接收: "system",
  插件: "system",
};
function ruleCategory(e) {
  const n = ruleBuiltinDef(e);
  if (n) {
    return GROUP_CATEGORIES[n.group] || "system";
  }
  const s = String(e.type || "").trim();
  if (s === "traffic-threshold" || s === "traffic") {
    return "traffic";
  }
  if (s === "stats") {
    return "performance";
  }
  if (s === "monitor" || s === "service-status" || s === "mtr-route-change") {
    return "probe";
  }
  if (s === "server-renewal") {
    return "renewal";
  }
  return "system";
}
const TYPE_TONES = {
  "traffic-threshold": "info",
  "service-status": "success",
  "server-renewal": "warning",
  "mtr-route-change": "accent",
  "stats-bandwidth": "info",
  "stats-cpu": "warning",
  "stats-mem": "accent",
  "stats-disk": "danger",
  "stats-connections-total": "info",
  "stats-combo": "warning",
  "monitor-tcping": "success",
};
function ruleTypeBadge(e) {
  const n = ruleBuiltinDef(e);
  if (n) {
    return {
      label: n.group === "节点" ? "节点状态" : n.group === "探测" ? "服务状态" : n.group,
      icon: n.icon,
      tone: "neutral",
    };
  }
  const s = ruleUiType(e);
  const i = RULE_TYPE_MAP.get(s);
  if (i) {
    return {
      label: i.label,
      icon: i.icon,
      tone: TYPE_TONES[s] || "neutral",
    };
  }
  return {
    label: e.type || "规则",
    icon: "bell",
    tone: "neutral",
  };
}
function ruleSourceLabel(e) {
  const n = String(e.source_type || "").trim();
  if (n === "system") {
    return "系统内置";
  }
  if (n === "monitor_target") {
    return "监控目标";
  }
  if (n === "server") {
    return "服务器自动";
  }
  if (n) {
    return "系统生成";
  }
  return "手工创建";
}
const PREVIEWABLE_TYPES = new Set(["traffic-threshold", "server-renewal", "mtr-route-change"]);
const isSystemRule = (e) => !!(e && (String(e.source_type || "").trim() === "system" || ruleBuiltinDef(e)));
const isUserRule = (e) => !!(e && !isSystemRule(e));
const canPreview = (e) => !!(e && PREVIEWABLE_TYPES.has(String(e.type || "").trim()));
const canTest = (e) => !!e;
const isEditableCustomRule = (editingRule) => !!(editingRule && !ruleBuiltinDef(editingRule));
function parseDelivery(e) {
  const n = asObject(e);
  const s = String(n.channelMode || "default");
  const i = s === "add" || s === "only" ? s : "default";
  const channels = i === "default" ? [] : uniqueStrings(n.channels).filter((o) => CHANNEL_KEYS.includes(o));
  const l = isPlainObject(n.webhook) ? n.webhook : null;
  return {
    mode: i,
    channels,
    eventOverrideCount: Object.keys(asObject(n.eventOverrides)).length,
    webhookOnly: l && l.mode === "only" ? uniqueStrings(l.ids) : null,
    clearEventOverrides: false,
  };
}
// 现在用不了的渠道和原因；配置还没读到的不算
function channelProblems(overview) {
  const n = channelFilled(overview);
  const s = {};
  for (const e of CHANNEL_KEYS) {
    if (isSlotLoaded(overview, e === "webhook" ? "webhooks" : e) && !overview.availability[e]) {
      s[e] = n[e] ? "未启用" : "未配置";
    }
  }
  return s;
}
const channelNames = (e, problems = {}) =>
  e.map((n) => `${CHANNEL_LABELS[n] || n}${problems[n] ? `（${problems[n]}）` : ""}`).join("、");
function deliveryLabel(e, n = [], problems = {}) {
  const s = (i) => channelNames(i, problems);
  if (e.mode === "only") {
    if (e.channels.length) {
      return `只发 ${s(e.channels)}`;
    }
    return "未选渠道";
  }
  if (e.mode === "add") {
    const i = e.channels.filter((a) => !n.includes(a));
    if (i.length) {
      return `默认 + ${s(i)}`;
    }
    return "跟随默认";
  }
  return "跟随默认";
}
// 规则列表里「发到哪」那一行：单独选的渠道用不了就标出来，一个能用的都没有就写明发不出去
function deliveryState(rule, overview) {
  const e = parseDelivery(rule.actions_json);
  const n = overview.policy.defaultChannels || [];
  const problems = channelProblems(overview);
  const own = e.mode === "only" ? e.channels : e.channels.filter((c) => !n.includes(c));
  const levels = asObject(asObject(rule.suppression_json).escalation).enabled
    ? asObject(rule.actions_json).escalationLevels
    : null;
  const later = (Array.isArray(levels) ? levels : []).flatMap((c) => uniqueStrings(c?.channels));
  const all = [...(e.mode === "only" ? [] : n), ...own, ...later];
  const dead = (e.mode === "only" || isSlotLoaded(overview, "policy")) && all.every((c) => problems[c]);
  let text = deliveryLabel(e, n, problems);
  if (dead) {
    // 默认渠道选的不全时写出是哪几个，不然看不出为什么
    text = `${!own.length && n.length && n.length < CHANNEL_KEYS.length ? `默认只发 ${channelNames(n, problems)}` : text}，发不出去`;
  }
  return {
    text,
    tone: dead || own.some((c) => problems[c]) ? "warning" : undefined,
  };
}
function formatSeconds(e) {
  const n = Math.max(0, Number(e) || 0);
  if (n >= 3600 && n % 3600 === 0) {
    return `${n / 3600} 小时`;
  }
  if (n >= 60 && n % 60 === 0) {
    return `${n / 60} 分钟`;
  }
  return `${n} 秒`;
}
function thresholdText(e, n) {
  if (!Array.isArray(e) || !e.length) {
    return "";
  }
  const s = e.map(Number).filter(Number.isFinite);
  if (!s.length) {
    return "";
  }
  const i = s.slice(0, 3).map((a) => `${a}${n}`);
  if (s.length > 3) {
    i.push(`+${s.length - 3}`);
  }
  return i.join(" / ");
}
function comboText(e) {
  if (!e || !Array.isArray(e.items) || !e.items.length) {
    return "组合条件";
  }
  const n = e.combine === "any" ? " 或 " : " 且 ";
  return e.items
    .map((s) => {
      if (!isPlainObject(s)) {
        return "";
      }
      const i = COMBO_METRICS[String(s.metric || "")];
      if (!i) {
        return "";
      }
      const a = Number(s.value);
      return `${i.label} ${s.op === "lte" ? "≤" : "≥"} ${i.unit === "%" ? `${a}%` : `${a} ${i.unit}`}`;
    })
    .filter(Boolean)
    .join(n);
}
function ruleConditionText(e) {
  const n = ruleBuiltinDef(e);
  if (n) {
    const p = asObject(e.condition_json?.params);
    const g = asObject(e.condition_json?.events);
    if (n.key === "node-status") {
      const h = Number(p.offlineDelaySec ?? 120);
      const S = Number(p.offlineDelayActiveSec ?? h);
      return {
        primary:
          h === S
            ? `离线 ${formatSeconds(h)}后通知`
            : `主动 ${formatSeconds(S)} · 被动 ${formatSeconds(h)}`,
        secondary: "恢复时成对发送",
      };
    }
    if (n.key === "status-summary") {
      return {
        primary: `每天 ${(Array.isArray(p.times) ? p.times : []).join("、") || "—"} 发送`,
        secondary: "全部节点在线情况",
      };
    }
    if (n.key === "service-status") {
      return {
        primary: `连续失败约 ${Number(p.failureMinutes ?? 5)} 分钟后通知`,
        secondary: "所有监测节点都失败才算，恢复时成对发送",
      };
    }
    const r = n.events.filter((h) => g[h.key] !== false);
    return {
      primary:
        r.length === n.events.length
          ? n.description
          : r.length
            ? r.map((h) => h.label).join("、")
            : "未勾选通知项",
      secondary: `${r.length}/${n.events.length} 项`,
    };
  }
  const s = ruleUiType(e);
  const i = asObject(e.condition_json);
  const a = asObject(e.signal_json);
  const l = asObject(e.suppression_json);
  const o = Array.isArray(i.thresholds) ? i.thresholds : [];
  if (s === "service-status") {
    return {
      primary: `连续失败约 ${Number(i.failureMinutes ?? 5)} 分钟后通知`,
      secondary: "所有监测节点都失败才算，恢复时成对发送",
    };
  }
  if (s === "stats-bandwidth") {
    return {
      primary: `${a.direction === "in" ? "入站" : a.direction === "out" ? "出站" : "任一方向"}近 ${Math.round(Number(a.windowSec || 300) / 60)} 分钟平均 ≥ ${o[0] ?? "—"} Mbps`,
      secondary: `低于 ${i.recoveryMbps ?? "—"} Mbps 恢复`,
    };
  }
  const c = [];
  const u = Math.max(0, Number(l.sustainSec) || 0);
  const m = Math.max(1, Number(l.consecutiveHits) || 1);
  const b = Math.max(0, Number(l.cooldownSec) || 0);
  if (u > 0) {
    c.push(`持续 ${formatSeconds(u)}`);
  } else if (m > 1) {
    c.push(`连续 ${m} 次`);
  }
  if (b > 0) {
    c.push(`冷却 ${formatSeconds(b)}`);
  }
  if (s === "traffic-threshold") {
    const p = i.forecast !== false && a.period !== "daily" ? "含 3 天耗尽预测" : "";
    if (a.thresholdSource === "server") {
      return {
        primary: "按各服务器流量预警阈值触发",
        secondary: p || "跟随服务器设置",
      };
    }
    const g = thresholdText(o, "%");
    return {
      primary: g ? `流量使用率 ≥ ${g}` : "流量阈值未配置",
      secondary: p,
    };
  }
  if (s === "stats-cpu" || s === "stats-mem" || s === "stats-disk") {
    const p = s === "stats-cpu" ? "CPU 使用率" : s === "stats-disk" ? "硬盘使用率" : "内存使用率";
    const g = thresholdText(o, "%");
    return {
      primary: g ? `${p} ≥ ${g}` : `${p}阈值未配置`,
      secondary: c.join(" · "),
    };
  }
  if (s === "stats-connections-total") {
    const p = thresholdText(o, "");
    return {
      primary: p ? `连接数 ≥ ${p}` : "连接数阈值未配置",
      secondary: c.join(" · "),
    };
  }
  if (s === "stats-combo") {
    return {
      primary: comboText(i),
      secondary: c.join(" · "),
    };
  }
  if (s === "monitor-tcping") {
    const p = [];
    const g = thresholdText(o, " ms");
    if (g) {
      p.push(`延迟 ≥ ${g}`);
    }
    const r = Number(i.failureRateThresholdPct ?? i.timeoutThreshold);
    if (Number.isFinite(r) && r > 0) {
      p.push(`失败率 ≥ ${r}%`);
    }
    return {
      primary: p.join(" · ") || "TCPing 探测阈值",
      secondary: c.join(" · "),
    };
  }
  if (s === "mtr-route-change") {
    const p = String(a.targetHost || a.target_host || "").trim();
    if (p) {
      c.unshift(`目标 ${p}`);
    }
    return {
      primary: "路由或运营商变化",
      secondary: c.join(" · "),
    };
  }
  if (s === "server-renewal") {
    const p = Array.isArray(i.events) && i.events.length ? i.events : [...RENEWAL_EVENTS];
    const g = Array.isArray(i.reminderDays) && i.reminderDays.length ? i.reminderDays : [7, 3, 1];
    const r = [p.includes("success") && "顺延与确认", p.includes("failed") && "失败"].filter(Boolean);
    const h = [
      r.length ? `自动续期${r.join("、")}` : "",
      p.includes("grace") ? `宽限期每 ${Number(i.graceIntervalHours) || 24} 小时` : "",
    ].filter(Boolean);
    return {
      primary: p.includes("reminder") ? `到期前 ${g.join(" / ")} 天提醒` : h.shift() || "续费事件",
      secondary: [...h, ...c].join(" · "),
    };
  }
  return {
    primary: "按已配置条件触发",
    secondary: c.join(" · "),
  };
}
function ruleScopeText(e, servers, groups, httpTargets, rules, l) {
  const o = ruleBuiltinDef(e);
  const c = asObject(e.scope_json);
  if (e.type === "service-status") {
    const S = uniqueStrings(c.targetIds);
    if (!S.length) {
      return "未选服务";
    }
    if (l?.monitorTargetsLoaded === false) {
      return `服务：${S.length} 个（名称暂不可用）`;
    }
    const U = S.map((_) => httpTargets.find((A) => A.id === _)?.name || _)
      .slice(0, 2)
      .join("、");
    if (S.length > 2) {
      return `服务：${U} 等 ${S.length} 个`;
    }
    return `服务：${U}`;
  }
  if (o?.scopeSubject === "service") {
    const S = uniqueStrings(c.excludeTargetIds);
    if (l?.monitorTargetsLoaded === false) {
      return S.length ? `全部服务（排除 ${S.length} 个）` : "全部服务";
    }
    const C = new Set(S);
    const U = new Set(
      (rules || [])
        .filter((k) => k?.type === "service-status" && k.enabled)
        .flatMap((k) => uniqueStrings(asObject(k.scope_json).targetIds)),
    );
    const _ = httpTargets.filter((k) => U.has(k.id) && !C.has(k.id)).length;
    const A = [`${httpTargets.length} 个`];
    if (S.length) {
      A.push(`排除 ${S.length} 个`);
    }
    if (_ > 0) {
      A.push(`${_} 个由「服务状态」规则接管`);
    }
    const k = httpTargets.filter((L) => L.alertEnabled === false && !U.has(L.id) && !C.has(L.id)).length;
    if (k > 0) {
      A.push(`${k} 个关了告警`);
    }
    return `全部服务（${A.join("，")}）`;
  }
  if (o && !o.scope) {
    return "全局生效";
  }
  const u = String(
    c.mode ||
      (Array.isArray(c.groupIds) && c.groupIds.length
        ? "groups"
        : Array.isArray(c.sids) && c.sids.length
          ? "sids"
          : "all"),
  );
  const m = uniqueStrings(c.excludeSids);
  const b = ruleCoverage(e, rules || [], servers);
  const p = RULE_NEEDS[e.type];
  const notes = [
    m.length && `排除 ${m.length} 台`,
    b.lacking && u !== "all" && `${b.lacking} 台${p.lack}`,
    b.disabled && `${b.disabled} 台已停用`,
    b.takenOver && `${b.takenOver} 台由单独的规则负责`,
  ].filter(Boolean);
  if (u === "all") {
    const S = p ? p.all : "全部服务器";
    const U = l?.serversLoaded === false ? notes : [`${b.inRange - b.lacking} 台`, ...notes];
    return U.length ? `${S}（${U.join("，")}）` : S;
  }
  if (u === "groups") {
    const S = uniqueStrings(c.groupIds);
    const C = l?.groupsLoaded === false ? "分组名称暂不可用" : "已删分组";
    const _ = `分组：${S.map((k) => groups.find((L) => L.id === k)?.name || C)
      .slice(0, 2)
      .join("、")}${S.length > 2 ? ` 等 ${S.length} 组` : ""}`;
    const A = l?.serversLoaded === false ? notes : [`${b.inRange} 台`, ...notes];
    return A.length ? `${_}（${A.join("，")}）` : _;
  }
  const g = uniqueStrings(c.sids);
  if (!g.length) {
    return "未选服务器";
  }
  const r = g.map((S) => servers.find((C) => C.sid === S)?.name || S);
  const h =
    g.length === 1
      ? `服务器：${r[0]}`
      : g.length === 2
        ? `服务器：${r[0]}、${r[1]}`
        : `服务器：${r.slice(0, 2).join("、")} 等 ${g.length} 台`;
  return notes.length ? `${h}（${notes.join("，")}）` : h;
}
const EMPTY_SCOPE_TEXT = "范围里没有服务器，不会提醒";
// 规则开着也不会提醒的原因：范围里没有服务器，或者没填它要看的那一项。没有问题返回空
function ruleIdleReason(e, servers) {
  const n = ruleBuiltinDef(e);
  if (!servers.length || e.type === "service-status" || (n && (!n.scope || n.scopeSubject === "service"))) {
    return "";
  }
  const s = servers.filter((o) => inRuleScope(e, o));
  if (!s.length) {
    return EMPTY_SCOPE_TEXT;
  }
  if (s.some((o) => ruleApplies(e, o))) {
    return "";
  }
  const i = RULE_NEEDS[e.type];
  if (!i || s.some((o) => o[i.field] > 0)) {
    return "范围里的服务器都停用了，不会提醒";
  }
  return s.length === servers.length ? i.none : `范围里的服务器都${i.lack}，不会提醒`;
}
function overlapWarning(e, editingRule, s, allRules, servers) {
  if (e.uiType === "service-status") {
    return null;
  }
  if (e.builtinKey) {
    const A = resolveBuiltinDef(e.builtinKey, e.builtinDef);
    if (!A?.scope || A.scopeSubject === "service") {
      return null;
    }
    const k = {
      type: "builtin",
      signal_json: {
        builtin: e.builtinKey,
      },
      scope_json: {
        mode: "all",
        excludeSids: e.scope.excludeSids,
      },
    };
    const L = ruleCoverage(k, [], servers).sids;
    return {
      count: L.length,
      takenOver: 0,
      lacking: 0,
      disabled: 0,
      candidates: new Set(servers.map((M) => M.sid)),
      effectiveSids: L,
      idle: ruleIdleReason(k, servers),
      replaced: [],
    };
  }
  const l = draftToPayload(e, editingRule, s);
  const o = !!(editingRule && !s);
  const c = o ? String(editingRule.id) : "__draft__";
  const u = {
    id: c,
    name: String(l.name || ""),
    type: String(l.type || ""),
    enabled: true,
    scope_json: asObject(l.scope),
    signal_json: asObject(l.signal),
    condition_json: asObject(l.condition),
    source_type: o ? editingRule.source_type : null,
    source_id: o ? editingRule.source_id : null,
  };
  const m = allRules.filter((A) => String(A.id) !== c);
  const b = ruleCoverage(u, m, servers);
  const p = ruleTopics(u);
  // 范围没它具体、盯的事又有重叠的同类规则，会被它代替
  const replaced = m
    .filter((A) => A.type === u.type && A.enabled !== false && scopePriority(A) < scopePriority(u))
    .map((rule) => {
      const A = ruleTopics(rule);
      const topics = A.filter((k) => p.some((L) => sameTopic(L, k)));
      return {
        rule,
        topics,
        partial: topics.length < A.length,
      };
    })
    .filter((A) => A.topics.length > 0);
  const U = {
    ...u,
    scope_json: {
      ...u.scope_json,
      excludeSids: [],
    },
  };
  return {
    count: servers.length ? b.sids.length : e.scope.sids.length,
    takenOver: b.takenOver,
    lacking: b.lacking,
    disabled: b.disabled,
    candidates:
      e.scope.mode === "sids"
        ? null
        : new Set(
            servers
              .filter((A) => inRuleScope(U, A) && ruleApplies(U, { ...A, disabled: false }))
              .map((A) => A.sid),
          ),
    effectiveSids: b.sids,
    idle: ruleIdleReason(u, servers),
    replaced,
  };
}
function monitorLinkInfo(e, monitorTargets) {
  if (e.type !== "monitor") {
    return null;
  }
  const s = e.monitorLink?.kind === "monitor" ? e.monitorLink.targets : null;
  if (Array.isArray(s) && s.length > 0) {
    const b = s.filter((S) => !S.missing);
    const p = s.length - b.length;
    if (b.length === 0) {
      return {
        text: `监测：已删除目标（${p} 项）`,
        names: s.map((S) => S.name || S.id),
        missingOnly: true,
        hasMissing: true,
      };
    }
    const g = b
      .slice(0, 2)
      .map((S) => S.name)
      .join("、");
    const r = b.length > 2 ? ` 等 ${b.length} 项` : "";
    const h = p > 0 ? `（另有 ${p} 项已删除）` : "";
    return {
      text: `监测：${g}${r}${h}`,
      names: b.map((S) => S.name),
      missingOnly: false,
      hasMissing: p > 0,
    };
  }
  const i = asObject(e.signal_json);
  const a = asObject(e.scope_json);
  const l = i.targetIds || a.targetIds || (i.targetId ? [i.targetId] : []);
  const o = uniqueStrings(Array.isArray(l) ? l : [l]);
  if (!o.length) {
    return {
      text: "监测：未选择目标",
      names: [],
      missingOnly: true,
      hasMissing: true,
    };
  }
  const c = new Map(monitorTargets.map((b) => [String(b.id), b.name]));
  const names = o.map((b) => c.get(b) || b);
  const m = names.slice(0, 2).join("、");
  return {
    text: o.length > 2 ? `监测：${m} 等 ${o.length} 项` : `监测：${m}`,
    names,
    missingOnly: false,
    hasMissing: false,
  };
}
function bindingLabel(e) {
  if (e.bindingMode === "all") {
    return {
      label: "全部节点",
      empty: false,
    };
  }
  if (e.bindingMode === "online") {
    return {
      label: "在线节点",
      empty: false,
    };
  }
  const n = e.bindingNodeIds?.length ?? 0;
  if (n > 0) {
    return {
      label: `已绑 ${n} 台`,
      empty: false,
    };
  }
  return {
    label: "未绑节点",
    empty: true,
  };
}
const ALERT_SWITCH_NAME = "「服务异常告警」";
// 「服务状态」规则选的监测里，哪些现在不会通知
function serviceIssues(ids, httpTargets) {
  const n = new Map(httpTargets.map((i) => [String(i.id), i]));
  const s = {
    found: 0,
    missing: 0,
    paused: [],
    unbound: [],
    muted: [],
  };
  for (const i of ids) {
    const a = n.get(i);
    if (!a) {
      s.missing += 1;
      continue;
    }
    s.found += 1;
    if (a.enabled === false) {
      s.paused.push(a.name);
    } else if (a.bindingMode === "manual" && (a.bindingNodeIds?.length ?? 0) === 0) {
      s.unbound.push(a.name);
    }
    if (a.alertEnabled === false) {
      s.muted.push(a.name);
    }
  }
  return s;
}
// 规则列表里「服务状态」规则的提示，都正常时返回空
function serviceRuleIssue(e, metadata) {
  if (e.type !== "service-status" || metadata.monitorTargetsLoaded === false) {
    return "";
  }
  const n = serviceIssues(uniqueStrings(asObject(e.scope_json).targetIds), metadata.httpTargets);
  const s = [
    n.missing && `${n.missing} 个监测已删除`,
    n.paused.length && `${n.paused.length} 个监测已暂停`,
    n.unbound.length && `${n.unbound.length} 个监测没有绑定节点`,
    n.muted.length && `${n.muted.length} 个监测关了${ALERT_SWITCH_NAME}`,
  ].filter(Boolean);
  return s.length ? `${s.join("，")}，不会通知` : "";
}
function coverageHint(e, n, servers, monitorTargets, httpTargets, monitorTargetsLoaded, o) {
  if (e.builtinKey) {
    return null;
  }
  if (e.uiType === "monitor-tcping") {
    if (monitorTargetsLoaded === false) {
      return {
        tone: "info",
        headline: "规则仅监听已有监控，不会自动新增探测任务",
        detail: "目标列表暂不可用，保存前请确认目标已在「网络监控」中绑定至目标服务器。",
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "查看网络监控",
      };
    }
    const c = uniqueStrings(e.target.split(","));
    if (monitorTargets.length === 0) {
      return {
        tone: "warning",
        headline: "暂无可关联的 TCPing / Ping 监控目标",
        detail: "告警规则不会自动创建监测任务，需先在「网络监控」新建目标并绑定探测服务器。",
        recommendedSids: null,
        actionHref: "/admin/monitor?open=1#monitor-targets",
        actionLabel: "去新建监控目标",
      };
    }
    if (c.length === 0) {
      return {
        tone: "info",
        headline: "规则仅监听已有监控，不会自动新增探测任务",
        detail: "请先在上方勾选监控目标，系统将自动核对所选服务器是否已绑定该监控。",
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "管理监控目标",
      };
    }
    const u = new Map(monitorTargets.map(($) => [String($.id), $]));
    const m = ($) => {
      if ($.bindingMode === "all" || $.bindingMode === "online") {
        return $.bindingMode;
      }
      return `manual:${[...($.bindingNodeIds || [])].sort().join(",")}`;
    };
    const b = new Map();
    for (const $ of monitorTargets) {
      if (!$.dualParentId) {
        continue;
      }
      const F = u.get($.dualParentId);
      if (!F || m(F) !== m($)) {
        continue;
      }
      const G = b.get($.dualParentId) || [];
      G.push($);
      b.set($.dualParentId, G);
    }
    const p = c.map(($) => u.get($)).filter(($) => !!$);
    const g = c.length - p.length;
    if (p.length === 0) {
      return {
        tone: "danger",
        headline: "所选监控目标已删除，保存后不会触发",
        detail: "请改选现有监控目标，或前往「网络监控」重新创建。",
        recommendedSids: null,
        actionHref: "/admin/monitor?open=1#monitor-targets",
        actionLabel: "前往网络监控",
      };
    }
    const r = new Map(servers.map(($) => [$.sid, $]));
    const h = ($, F) => {
      if ($.bindingMode === "all" || $.bindingMode === "online") {
        return true;
      }
      return !!$.bindingNodeIds?.includes(F);
    };
    const S = ($, F) => {
      if (h($, F)) {
        return true;
      }
      return (b.get($.id) || []).some((ae) => h(ae, F));
    };
    const C = ($) => p.some((F) => S(F, $));
    const recommendedSids = servers.map(($) => $.sid).filter(($) => C($));
    if (recommendedSids.length === 0) {
      return {
        tone: "danger",
        headline: "所选监控目标尚未绑定任何服务器",
        detail: "规则只监听已有监控，不会自动新增探测。请先去「网络监控」为该目标绑定探测服务器。",
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "去绑定监测节点",
      };
    }
    const _ = n?.effectiveSids || [];
    if (_.length === 0) {
      return {
        tone: "warning",
        headline: "当前适用范围内没有生效服务器",
        detail: `所选监控已绑定 ${recommendedSids.length} 台服务器，可直接切换为这批服务器。`,
        recommendedSids,
        recommendedLabel: `改选已绑定的 ${recommendedSids.length} 台`,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "查看网络监控",
      };
    }
    const A = _.filter(($) => C($));
    const k = _.filter(($) => !C($));
    const L = k
      .slice(0, 3)
      .map(($) => r.get($)?.name || $)
      .join("、");
    const M = k.length > 3 ? ` 等 ${k.length} 台` : "";
    if (A.length === 0) {
      return {
        tone: "danger",
        headline: "当前规则不会触发：范围内服务器均未绑定所选监控",
        detail: `规则不会自动新增监测。所选目标实际绑定在 ${recommendedSids.length} 台其他服务器上，可一键改选或去「网络监控」补绑。`,
        recommendedSids,
        recommendedLabel: `改选已绑定的 ${recommendedSids.length} 台`,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "去调整节点绑定",
      };
    }
    const O = p.filter(($) => !_.some((F) => S($, F)));
    if (k.length > 0 || O.length > 0 || g > 0) {
      const $ = [];
      if (k.length > 0) {
        $.push(`${k.length} 台未绑定所选监控（${L}${M}），这些节点不会触发`);
      }
      if (O.length > 0) {
        const F = O.slice(0, 2)
          .map((ae) => ae.name)
          .join("、");
        const G = O.length > 2 ? ` 等 ${O.length} 个` : "";
        $.push(`目标「${F}${G}」未在当前范围内服务器上绑定，不会触发`);
      }
      if (g > 0) {
        $.push(`另有 ${g} 个已选目标已删除`);
      }
      return {
        tone: "warning",
        headline:
          k.length > 0
            ? `监测覆盖 ${A.length}/${_.length} 台服务器`
            : `部分监控目标未在范围内生效（${p.length - O.length}/${p.length}）`,
        detail: `${$.join("；")}。`,
        recommendedSids: k.length > 0 && A.length > 0 ? A : null,
        recommendedLabel: k.length > 0 && A.length > 0 ? `仅保留已绑定的 ${A.length} 台` : undefined,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "去补绑节点",
      };
    }
    return {
      tone: "success",
      headline: `监测联动正常：${p.length} 个目标 · ${A.length}/${_.length} 台均已监测`,
      detail: "规则只监听已有监控，当前范围内全部服务器都已绑定对应探测任务。",
      recommendedSids: null,
      actionHref: "/admin/monitor#monitor-targets",
      actionLabel: "查看网络监控",
    };
  }
  if (e.uiType === "service-status") {
    const c = uniqueStrings(e.scope.sids);
    if (monitorTargetsLoaded === false) {
      return {
        tone: "info",
        headline: "规则仅监听已有监控，不会自动新增探测任务",
        detail: "HTTP 监控服务暂不可用，保存前请确认服务已在「网络监控」中添加。",
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "查看网络监控",
      };
    }
    if (httpTargets.length === 0) {
      return {
        tone: "warning",
        headline: "暂无可关联的 HTTP 监控服务",
        detail: "请先在「网络监控」新建 HTTP 探测目标。",
        recommendedSids: null,
        actionHref: "/admin/monitor?open=1#monitor-targets",
        actionLabel: "去新建 HTTP 监控",
      };
    }
    if (c.length === 0) {
      return null;
    }
    const { found, missing, paused, unbound, muted } = serviceIssues(c, httpTargets);
    if (found === 0) {
      return {
        tone: "danger",
        headline: "所选 HTTP 监测已删除，保存后不会触发",
        detail: "请改选现有 HTTP 监控服务，或前往「网络监控」重新创建。",
        recommendedSids: null,
        actionHref: "/admin/monitor?open=1#monitor-targets",
        actionLabel: "前往网络监控",
      };
    }
    const u = [];
    if (paused.length > 0) {
      u.push(`${paused.slice(0, 2).join("、")} 已暂停探测`);
    }
    if (unbound.length > 0) {
      u.push(`${unbound.slice(0, 2).join("、")} 未绑定探测节点`);
    }
    if (missing > 0) {
      u.push(`${missing} 个已选服务已删除`);
    }
    const m = u.length > 0 ? `${u.join("；")}。规则不会自动恢复或分配监测节点。` : "";
    if (muted.length > 0) {
      const b = muted.length > 2 ? ` 等 ${muted.length} 个` : "";
      return {
        tone: "warning",
        headline: `${muted.length} 个监测关了${ALERT_SWITCH_NAME}，不会通知`,
        detail: `「${muted.slice(0, 2).join("、")}${b}」的告警开关在「网络监控」里是关着的，这条规则也不会发，打开后才会通知。${m}`,
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "去网络监控打开",
      };
    }
    if (m) {
      return {
        tone: "warning",
        headline: "部分所选 HTTP 监测当前不会产生数据",
        detail: m,
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-targets",
        actionLabel: "去网络监控处理",
      };
    }
    return {
      tone: "success",
      headline: `已联动 ${found} 个运行中的 HTTP 监测`,
      detail: "规则仅监听已有 HTTP 监测，不自动新增探测任务。",
      recommendedSids: null,
      actionHref: "/admin/monitor#monitor-targets",
      actionLabel: "查看网络监控",
    };
  }
  if (e.uiType === "mtr-route-change") {
    if (o && o.kind === "mtr-route-change") {
      return {
        tone: o.status === "ok" ? "success" : o.status === "unbound" ? "danger" : "warning",
        headline: o.summary || "检测计划正常",
        detail: "MTR 路由变化告警仅监听「网络监控 → 路由监控」中已开启的定时 MTR 计划，不会自动新建计划。",
        recommendedSids: null,
        actionHref: "/admin/monitor#monitor-route-detection",
        actionLabel: "管理 MTR 计划",
      };
    }
    return {
      tone: "info",
      headline: "规则仅监听已开启的定时 MTR 计划",
      detail: "保存后不会自动创建路由探测，请确保范围内服务器已在「网络监控 → 路由监控」开启对应计划。",
      recommendedSids: null,
      actionHref: "/admin/monitor#monitor-route-detection",
      actionLabel: "查看路由监控",
    };
  }
  return null;
}
function usedServiceTargets(allRules, n) {
  const map = new Map();
  for (const i of allRules) {
    if (!(!i || i.type !== "service-status" || !i.enabled) && !(n && String(i.id) === String(n))) {
      for (const a of uniqueStrings(asObject(i.scope_json).targetIds)) {
        if (!map.has(a)) {
          map.set(a, i.name || "其他服务状态规则");
        }
      }
    }
  }
  return map;
}
function newRuleDraft(e) {
  const n = RULE_TYPE_MAP.get(e);
  return {
    uiType: e,
    name: "",
    scope: {
      mode: n.scopeSubject === "service" ? "sids" : "all",
      sids: [],
      groupIds: [],
      excludeSids: [],
    },
    delivery: {
      mode: "default",
      channels: [],
      eventOverrideCount: 0,
      webhookOnly: null,
      clearEventOverrides: false,
    },
    events: {},
    params: {},
    lockedParams: {},
    thresholds: n.defaultThresholds.map(String),
    sustain: String(n.defaultSustain ?? 0),
    recoveryBelow: "",
    diskScope: "all",
    diskExclusions: [],
    direction: "either",
    window: e === "stats-bandwidth" ? 300 : 60,
    recoveryMbps: "720",
    bandwidthAutoRecovery: e === "stats-bandwidth",
    notifyRecovery: true,
    combine: "all",
    comboItems: [
      {
        metric: "cpu",
        op: "gte",
        value: 90,
      },
      {
        metric: "bandwidth",
        op: "gte",
        value: 100,
      },
    ],
    forecast: true,
    notifyPeriodReset: true,
    failureMinutes: "5",
    target: "",
    latency: "200",
    failures: "",
    host: "",
    schedule: "",
    renewalEvents: [...RENEWAL_EVENTS],
    renewalDays: "7, 3, 1",
    graceHours: "24",
    hits: String(n.noiseDefaults.hits),
    cooldown: String(n.noiseDefaults.cooldown),
    dedup: String(n.noiseDefaults.dedup),
    quiet: [],
    repeat: false,
    repeatEvery: "14400",
    repeatMax: "100",
    escalate: false,
    escalateEvery: "14400",
    levels: [],
    message: {},
  };
}
const MESSAGE_FIELDS = ["icon", "title", "body"];
function normalizeMessage(message) {
  const n = {};
  if (!isPlainObject(message)) {
    return n;
  }
  for (const [s, i] of Object.entries(message)) {
    if (!isPlainObject(i)) {
      continue;
    }
    const a = {};
    for (const l of MESSAGE_FIELDS) {
      if (typeof i[l] === "string" && i[l]) {
        a[l] = i[l];
      }
    }
    if (Object.keys(a).length > 0) {
      n[s] = a;
    }
  }
  return n;
}
function messagePatch(message, n) {
  const s = asObject(n);
  const i = new Set([...Object.keys(message || {}), ...Object.keys(s)]);
  if (!i.size) {
    return;
  }
  const a = {};
  let l = false;
  for (const o of i) {
    const c = {};
    for (const u of MESSAGE_FIELDS) {
      const m = message?.[o]?.[u];
      c[u] = typeof m === "string" && m.trim() ? m.trim() : null;
    }
    if (MESSAGE_FIELDS.some((u) => c[u] !== null)) {
      a[o] = c;
      l = true;
    } else {
      a[o] = null;
    }
  }
  if (l) {
    return a;
  }
  if (Object.keys(s).length > 0) {
    return null;
  }
}
function parseQuietWindows(e) {
  if (!e) {
    return [];
  }
  const n = Array.isArray(e) ? e : isPlainObject(e) && Array.isArray(e.windows) ? e.windows : [e];
  const s = [];
  for (const i of n) {
    if (!isPlainObject(i)) {
      continue;
    }
    const start = String(i.start ?? i.startTime ?? "");
    const end = String(i.end ?? i.endTime ?? "");
    const o = Array.isArray(i.days)
      ? i.days
      : Array.isArray(i.weekdays)
        ? i.weekdays
        : i.day !== undefined
          ? [i.day]
          : [0, 1, 2, 3, 4, 5, 6];
    const c = [...new Set(o.map(Number).filter((u) => Number.isInteger(u) && u >= 0 && u <= 6))].sort(
      (u, m) => u - m,
    );
    if (start && end) {
      s.push({
        days: c.length ? c : [0, 1, 2, 3, 4, 5, 6],
        start,
        end,
        timezone: "Asia/Shanghai",
      });
    }
  }
  return s;
}
function ruleToDraft(e) {
  const n = ruleUiType(e);
  const s = asObject(e.signal_json);
  const i = asObject(e.condition_json);
  const a = asObject(e.suppression_json);
  const l = asObject(e.actions_json);
  const o = asObject(e.scope_json);
  const delivery = parseDelivery(l);
  const builtinDef = ruleBuiltinDef(e);
  if (builtinDef) {
    const h = newRuleDraft("traffic-threshold");
    const S = {};
    const C = asObject(i.events);
    for (const $ of builtinDef.events) {
      S[$.key] = $.key in C ? C[$.key] === true : true;
    }
    const U = {
      ...builtinDef.params,
    };
    const _ = asObject(i.params);
    for (const $ of Object.keys(builtinDef.params)) {
      if ($ in _) {
        U[$] = _[$];
      }
    }
    const lockedParams = isPlainObject(e.lockedParams)
      ? {
          ...e.lockedParams,
        }
      : {};
    const k = e.effectiveCondition?.events || {};
    const L = e.effectiveCondition?.params || {};
    for (const $ of Object.keys(lockedParams)) {
      const [F, G] = $.split(".");
      if (F === "params" && G && G in L) {
        U[G] = L[G];
      }
      if (F === "events" && G && G in k) {
        S[G] = k[G] === true;
      }
    }
    const excludeSids = uniqueStrings(
      builtinDef.scopeSubject === "service" ? o.excludeTargetIds : o.excludeSids,
    );
    const readOnlyLogSpace = isPlainObject(e.readOnlyParams?.logSpace) ? e.readOnlyParams.logSpace : null;
    return {
      ...h,
      uiType: n,
      name: e.name || builtinDef.name,
      builtinKey: builtinDef.key,
      builtinDef,
      readOnlyLogSpace,
      scope: {
        mode: "all",
        sids: [],
        groupIds: [],
        excludeSids,
      },
      delivery,
      events: S,
      params: U,
      lockedParams,
      message: normalizeMessage(l.message),
    };
  }
  const m = newRuleDraft(n);
  m.name = String(e.name || "").trim();
  m.delivery = delivery;
  m.message = normalizeMessage(l.message);
  if (n === "service-status") {
    m.scope = {
      mode: "sids",
      sids: uniqueStrings(o.targetIds),
      groupIds: [],
      excludeSids: [],
    };
  } else if (o.mode === "all") {
    m.scope = {
      mode: "all",
      sids: [],
      groupIds: [],
      excludeSids: uniqueStrings(o.excludeSids),
    };
  } else if (o.mode === "groups" || (Array.isArray(o.groupIds) && o.groupIds.length > 0)) {
    m.scope = {
      mode: "groups",
      sids: [],
      groupIds: uniqueStrings(o.groupIds),
      excludeSids: uniqueStrings(o.excludeSids),
    };
  } else {
    const h = uniqueStrings(o.sids ?? (o.sid ? [o.sid] : []));
    m.scope = {
      mode: h.length ? "sids" : "all",
      sids: h,
      groupIds: [],
      excludeSids: [],
    };
  }
  if (n === "service-status") {
    m.failureMinutes = String(i.failureMinutes ?? 5);
  } else if (n === "stats-bandwidth") {
    m.thresholds = Array.isArray(i.thresholds) && i.thresholds.length ? [String(i.thresholds[0])] : ["800"];
    m.direction = s.direction === "in" || s.direction === "out" ? s.direction : "either";
    m.window = Number(s.windowSec) || 300;
    m.recoveryMbps = String(i.recoveryMbps ?? 720);
    m.bandwidthAutoRecovery = i.recoveryMbps === undefined;
    m.notifyRecovery = i.notifyRecovery !== false;
  } else if (n === "monitor-tcping") {
    m.target = uniqueStrings(s.targetIds).join(",");
    m.latency = Array.isArray(i.thresholds) && i.thresholds.length ? String(i.thresholds[0]) : "200";
    const h = i.failureRateThresholdPct ?? i.timeoutThreshold;
    m.failures = h == null ? "" : String(h);
  } else if (n === "mtr-route-change") {
    m.host = String(s.targetHost || s.target_host || "").trim();
    m.schedule = String(s.scheduleId || s.schedule_id || "").trim();
  } else if (n === "server-renewal") {
    m.renewalCondition = JSON.parse(JSON.stringify(i));
    const h = Array.isArray(i.events)
      ? i.events.map((C) => String(C).toLowerCase()).filter((C) => RENEWAL_EVENTS.includes(C))
      : [];
    m.renewalEvents = h.length ? h : [...RENEWAL_EVENTS];
    const S = Array.isArray(i.reminderDays) && i.reminderDays.length ? i.reminderDays : [7, 3, 1];
    m.renewalDays = S.join(", ");
    m.graceHours = String(i.graceIntervalHours ?? 24);
  } else if (n === "stats-combo") {
    m.combine = i.combine === "any" ? "any" : "all";
    const h = (Array.isArray(i.items) ? i.items : [])
      .filter((S) => isPlainObject(S) && String(S.metric || "") in COMBO_METRICS)
      .slice(0, 4)
      .map((S) => ({
        metric: String(S.metric),
        op: S.op === "lte" ? "lte" : "gte",
        value: Number(S.value ?? 0),
      }));
    if (h.length) {
      m.comboItems = h;
    }
  } else {
    m.thresholds = Array.isArray(i.thresholds) ? i.thresholds.map(String) : [];
  }
  if (n === "traffic-threshold") {
    const h = String(s.period || "").trim();
    if (h) {
      m.trafficPeriod = h;
    }
    const S = String(s.thresholdSource || "").trim();
    if (S) {
      m.thresholdSource = S;
    }
    m.forecast = i.forecast !== false;
    m.notifyPeriodReset = i.notifyPeriodReset !== false;
  }
  if (SUSTAIN_TYPES.has(n)) {
    // TCPing 的旧规则把持续时长存在 signal 里
    const sustainSec = a.sustainSec ?? (n === "monitor-tcping" ? s.durationSec : 0) ?? 0;
    m.sustain = String(Math.round((Number(sustainSec) / 60) * 100) / 100);
    if (THRESHOLD_TYPES.has(n)) {
      m.recoveryBelow =
        i.recoveryBelow === null || i.recoveryBelow === undefined ? "" : String(i.recoveryBelow);
    }
  }
  if (n === "stats-disk" || n === "stats-combo") {
    m.diskScope = i.diskScope === "system" ? "system" : "all";
    m.diskExclusions = Array.isArray(i.diskExclusions)
      ? i.diskExclusions
          .filter((h) => isPlainObject(h) && !!h.mount)
          .map((h) => ({
            sid: String(h.sid || ""),
            mount: String(h.mount || ""),
          }))
      : [];
  }
  if (n !== "stats-disk") {
    if (a.consecutiveHits !== undefined) {
      m.hits = String(a.consecutiveHits);
    }
    if (a.cooldownSec !== undefined) {
      m.cooldown = String(a.cooldownSec);
    }
    if (a.dedupSec !== undefined) {
      m.dedup = String(a.dedupSec);
    }
  }
  m.quiet = parseQuietWindows(a.quietHours || a.silenceWindows || null);
  if (Object.prototype.hasOwnProperty.call(a, "maintenanceWindows") && a.maintenanceWindows !== undefined) {
    m.maintenanceWindows = JSON.parse(JSON.stringify(a.maintenanceWindows));
  }
  if (isPlainObject(a.aggregation)) {
    m.aggregation = JSON.parse(JSON.stringify(a.aggregation));
  }
  const b = isPlainObject(a.repeat) ? a.repeat : null;
  if (b && (b.enabled === true || (b.enabled === undefined && Number(b.intervalSec) > 0))) {
    m.repeat = true;
    m.repeatEvery = b.intervalSec !== undefined && b.intervalSec !== null ? String(b.intervalSec) : "";
    m.repeatMax = String(b.maxCount ?? 10);
  }
  const p = isPlainObject(a.escalation) ? a.escalation : null;
  const g = Array.isArray(l.escalationLevels) ? l.escalationLevels : null;
  const r = g?.length ? g : p && Array.isArray(p.levels) ? p.levels : [];
  m.levels = r
    .filter((h) => isPlainObject(h))
    .map((h) => ({
      channels: uniqueStrings(h.channels).filter((S) => CHANNEL_KEYS.includes(S)),
      after: h.afterSec === undefined || h.afterSec === null ? "" : String(h.afterSec),
    }));
  m.escalate = !!(
    (p &&
      (p.enabled === true || (p.enabled === undefined && (Number(p.afterSec) > 0 || m.levels.length > 0)))) ||
    (!p && m.levels.length > 0)
  );
  if (m.escalate) {
    m.escalateEvery = p && p.afterSec !== undefined && p.afterSec !== null ? String(p.afterSec) : "";
  }
  return m;
}
function parseRenewalDays(renewalDays) {
  const n = String(renewalDays || "")
    .split(/[,，、\s]+/)
    .map((i) => i.trim())
    .filter(Boolean);
  if (!n.length || n.length > 10) {
    return null;
  }
  const s = n.map((i) => {
    if (/^\d+$/.test(i)) {
      return Number(i);
    }
    return NaN;
  });
  if (s.some((i) => !Number.isInteger(i) || i < 1 || i > 365)) {
    return null;
  }
  return [...new Set(s)].sort((i, a) => a - i);
}
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function applyDiskScope(e, condition) {
  condition.diskScope = e.diskScope;
  condition.diskExclusions = e.diskExclusions
    .filter((s) => s.mount.trim())
    .map((s) => ({
      sid: s.sid || null,
      mount: s.mount.trim(),
    }));
}
function validateDraft(e) {
  const n = [];
  if (e.builtinKey) {
    const s = resolveBuiltinDef(e.builtinKey, e.builtinDef);
    if (s) {
      if (s.events.length > 1 && !s.events.some((i) => e.events[i.key] === true)) {
        n.push("至少勾选一项事件，或直接停用规则");
      }
      for (const i of Object.keys(s.params)) {
        if (e.lockedParams[`params.${i}`]) {
          continue;
        }
        if (i === "times") {
          const o = Array.isArray(e.params.times) ? e.params.times : [];
          if (!o.length || o.length > 10 || o.some((c) => !HHMM_RE.test(String(c)))) {
            n.push("发送时间需为 1–10 个 HH:MM");
          }
          continue;
        }
        const a = PARAM_RANGES[i];
        const l = Number(e.params[i]);
        if (a && (!Number.isFinite(l) || l < a[0] || l > a[1])) {
          const o = PARAM_LABELS[i];
          const c = o?.scale || 1;
          const u = Math.round((a[0] / c) * 1000) / 1000;
          const m = Math.round((a[1] / c) * 1000) / 1000;
          const b = o?.unit ? (o.unit === "%" ? "%" : ` ${o.unit}`) : "";
          n.push(`${o?.name || `参数 ${i}`}需在 ${u}–${m}${b} 之间`);
        }
      }
    }
  } else {
    const s = e.uiType;
    if (s === "service-status") {
      if (!e.scope.sids.length) {
        n.push("至少选择 1 个服务");
      }
      const l = Number(e.failureMinutes);
      if (!Number.isInteger(l) || l < 1 || l > 60) {
        n.push("异常判定时长需为 1–60 分钟");
      }
    } else {
      if (e.scope.mode === "groups" && !e.scope.groupIds.length) {
        n.push("至少选择 1 个分组");
      }
      if (e.scope.mode === "sids" && !e.scope.sids.length) {
        n.push("至少选择 1 台服务器");
      }
    }
    const i = RULE_TYPE_MAP.get(s);
    const a = s === "traffic-threshold" && e.thresholdSource === "server";
    if (i?.thresholdMax && s !== "stats-combo" && !a) {
      const l =
        s === "stats-bandwidth"
          ? `阈值需大于 0 且不超过 ${i.thresholdMax}${i.unit}`
          : `阈值需在 1–${i.thresholdMax}${i.unit} 之间`;
      const o = e.thresholds.map((c) => c.trim());
      if (!o.length || o.every((c) => !c)) {
        n.push("至少填写 1 个有效阈值");
      } else if (
        o.some((c) => !c) ||
        o.map(Number).some((u) => !Number.isFinite(u) || u <= 0 || u > i.thresholdMax)
      ) {
        n.push(l);
      }
    }
    if (s === "stats-bandwidth") {
      const l = Number(e.thresholds[0]);
      const o = Number(e.recoveryMbps);
      if (!(o > 0) || o > l) {
        n.push("恢复门槛需大于 0，且不能比告警阈值高");
      }
    }
    if (THRESHOLD_TYPES.has(s) && e.recoveryBelow.trim() !== "") {
      const l = Number(e.recoveryBelow);
      const o = Math.min(...e.thresholds.map(Number).filter((c) => c > 0));
      if (!(l > 0)) {
        n.push("恢复线需填大于 0 的数字");
      } else if (l > o) {
        n.push(`恢复线不能比告警阈值（${o}${i.unit === "%" ? "%" : ` ${i.unit}`}）高`);
      }
    }
    if (s === "stats-combo") {
      if (!e.comboItems.length || e.comboItems.length > 4) {
        n.push("组合条件需 1–4 项");
      } else {
        for (const l of e.comboItems) {
          const o = COMBO_METRICS[l.metric];
          const c = Number(l.value);
          if (!o || !Number.isFinite(c) || c < 0 || c > o.max) {
            n.push(`组合指标数值超出范围（0–${o?.max ?? ""}）`);
            break;
          }
        }
      }
    }
    if (
      s === "monitor-tcping" &&
      (e.target
        .split(",")
        .map((l) => l.trim())
        .filter(Boolean).length || n.push("填写或选择监控目标"),
      (!Number.isFinite(Number(e.latency)) || Number(e.latency) <= 0) && n.push("延迟阈值需大于 0"),
      e.failures.trim())
    ) {
      const l = Number(e.failures);
      if (!Number.isFinite(l) || l <= 0 || l > 100) {
        n.push("失败率阈值需在 1–100 之间");
      }
    }
    if (s === "mtr-route-change") {
      const l = e.host.trim();
      if (l) {
        if (l.includes("://") || /[\/\\?#\s]/.test(l)) {
          n.push("目标主机不含协议与路径");
        }
      } else {
        n.push("填写目标主机");
      }
      if (e.schedule.trim() && e.scope.mode !== "sids") {
        n.push("限定计划 ID 时范围需选「指定服务器」");
      }
    }
    if (
      s === "server-renewal" &&
      (e.renewalEvents.length || n.push("至少勾选一种续费事件"),
      e.renewalEvents.includes("reminder") &&
        !parseRenewalDays(e.renewalDays) &&
        n.push("提前天数需为 1–365 的整数，最多 10 个"),
      e.renewalEvents.includes("grace"))
    ) {
      const l = Number(e.graceHours);
      if (!Number.isInteger(l) || l < 1 || l > 168) {
        n.push("宽限期提醒间隔需为 1–168 小时");
      }
    }
    if (SUSTAIN_TYPES.has(s)) {
      const l = Number(e.sustain);
      if (!Number.isFinite(l) || l < 0 || l > 1440) {
        n.push("持续时长需在 0–1440 分钟之间");
      }
    }
    if (i?.quietHours) {
      for (const l of e.quiet) {
        if (!l.days.length) {
          n.push("静默时段至少选择一天");
        }
        if (!HHMM_RE.test(l.start) || !HHMM_RE.test(l.end) || l.start === l.end) {
          n.push("静默时段起止时间需为不同 HH:MM");
          break;
        }
      }
    }
    if (i?.advanced && e.repeat) {
      const l = Number(e.repeatEvery);
      const o = Number(e.repeatMax);
      if (!Number.isInteger(l) || l < 60 || l > 86400) {
        n.push("重复间隔需为 60–86400 秒");
      }
      if (!Number.isInteger(o) || o < 1 || o > 100) {
        n.push("最大重复次数需为 1–100");
      }
    }
    if (i?.advanced && e.escalate) {
      const l = Number(e.escalateEvery);
      if (!Number.isInteger(l) || l < 60 || l > 86400) {
        n.push("升级间隔需为 60–86400 秒");
      }
      if (e.levels.length > 5) {
        n.push("升级级别最多 5 级");
      }
      if (e.levels.some((o) => !o.channels.length)) {
        n.push("每个升级级别至少选一个渠道");
      }
    }
  }
  if (e.delivery.mode === "add" && !e.delivery.channels.length) {
    n.push("选择要加发的渠道，或改为跟随默认");
  } else if (e.delivery.mode === "only" && !e.delivery.channels.length) {
    n.push("至少选择一个渠道，或改为跟随默认");
  }
  return n;
}
function draftToPayload(e, n, s = false) {
  const i = !!n && !s;
  const a = () => {
    const g = {
      channelMode: e.delivery.mode,
      channels: e.delivery.mode === "default" ? [] : e.delivery.channels,
    };
    if (i && e.delivery.clearEventOverrides) {
      g.eventOverrides = null;
    }
    const r = messagePatch(e.message, i ? n?.actions_json?.message : null);
    if (r !== undefined) {
      g.message = r;
    }
    return g;
  };
  if (e.builtinKey) {
    const g = resolveBuiltinDef(e.builtinKey, e.builtinDef);
    const r = g
      ? Object.fromEntries(g.events.map((C) => [C.key, e.events[C.key] === true]))
      : {
          ...e.events,
        };
    const h = {};
    for (const C of Object.keys(g ? g.params : e.params)) {
      if (!e.lockedParams[`params.${C}`]) {
        h[C] =
          C === "times"
            ? [...new Set((Array.isArray(e.params.times) ? e.params.times : []).map(String))]
            : Number(e.params[C]);
      }
    }
    const S = {
      condition: {
        events: r,
        params: h,
      },
      actions: a(),
    };
    if (g?.scope) {
      S.scope =
        g.scopeSubject === "service"
          ? {
              mode: "all",
              excludeTargetIds: uniqueStrings(e.scope.excludeSids),
            }
          : {
              mode: "all",
              excludeSids: uniqueStrings(e.scope.excludeSids),
            };
    }
    return S;
  }
  const e_uiType = e.uiType;
  const o = RULE_TYPE_MAP.get(e_uiType);
  const signal = {};
  const condition = {};
  const suppression = {};
  if (e_uiType === "service-status") {
    signal.metric = "http.availability";
    condition.failureMinutes = Number(e.failureMinutes);
  } else if (e_uiType === "stats-bandwidth") {
    signal.metric = "bandwidth";
    signal.direction = e.direction;
    signal.windowSec = Number(e.window);
    condition.thresholds = [Number(e.thresholds[0])];
    condition.recoveryMbps = Number(e.recoveryMbps);
    condition.notifyRecovery = e.notifyRecovery;
  } else if (e_uiType === "traffic-threshold") {
    signal.metric = "traffic.ratio";
    const g = e.trafficPeriod || String(n?.signal_json?.period || "").trim();
    if (!g || g === "monthly" || g === "billing") {
      signal.period = "billing";
      if (i && n?.signal_json && "resetDay" in n.signal_json) {
        signal.resetDay = null;
      }
    } else {
      signal.period = g;
    }
    if (i && e.thresholdSource === "server") {
      signal.thresholdSource = "server";
      const h = Array.isArray(n?.condition_json?.thresholds) ? n.condition_json.thresholds : [80];
      condition.thresholds = h;
    } else {
      condition.thresholds = [
        ...new Set(
          e.thresholds
            .map((h) => h.trim())
            .filter(Boolean)
            .map(Number)
            .filter(Number.isFinite),
        ),
      ].sort((h, S) => h - S);
    }
    condition.forecast = e.forecast;
    condition.notifyPeriodReset = e.notifyPeriodReset;
  } else if (THRESHOLD_TYPES.has(e_uiType)) {
    const g = String(n?.signal_json?.metric || "")
      .trim()
      .toLowerCase();
    signal.metric = i && e_uiType === "stats-mem" && g === "memory" ? "memory" : o.metric;
    condition.thresholds = [
      ...new Set(
        e.thresholds
          .map((r) => r.trim())
          .filter(Boolean)
          .map(Number)
          .filter(Number.isFinite),
      ),
    ].sort((r, h) => r - h);
    if (e_uiType === "stats-disk") {
      applyDiskScope(e, condition);
    }
  } else if (e_uiType === "stats-combo") {
    signal.metric = "combo";
    condition.combine = e.combine;
    condition.items = e.comboItems.map((g) => ({
      metric: g.metric,
      op: g.op,
      value: Number(g.value),
    }));
    if (e.comboItems.some((g) => g.metric === "disk")) {
      applyDiskScope(e, condition);
    }
  } else if (e_uiType === "monitor-tcping") {
    signal.metric = "avg_time";
    signal.targetIds = uniqueStrings(e.target.split(","));
    signal.durationSec = Math.round(Number(e.sustain || 0) * 60);
    condition.thresholds = [Number(e.latency)];
    const g = !!(i && n?.condition_json && "timeoutThreshold" in n.condition_json);
    if (e.failures.trim()) {
      condition.failureRateThresholdPct = Number(e.failures);
      if (g) {
        condition.timeoutThreshold = null;
      }
    } else if (i) {
      condition.failureRateThresholdPct = null;
      if (g) {
        condition.timeoutThreshold = null;
      }
    }
  } else if (e_uiType === "mtr-route-change") {
    signal.targetHost = e.host.trim();
    const g = !!(i && n?.signal_json && "schedule_id" in n.signal_json);
    if (e.schedule.trim()) {
      signal.scheduleId = e.schedule.trim();
      if (g) {
        signal.schedule_id = null;
      }
    } else if (i) {
      signal.scheduleId = null;
      if (g) {
        signal.schedule_id = null;
      }
    }
    condition.mode = "any_change";
  } else {
    if (e_uiType === "server-renewal") {
      signal.metric = "renewal.event";
      if (e.renewalCondition && isPlainObject(e.renewalCondition)) {
        Object.assign(condition, JSON.parse(JSON.stringify(e.renewalCondition)));
      }
      condition.events = e.renewalEvents;
      condition.reminderDays = parseRenewalDays(e.renewalDays) || [7, 3, 1];
      condition.graceIntervalHours = Number(e.graceHours) || 24;
    }
  }
  for (const g of o.savedNoiseFields) {
    if (g === "hits") {
      suppression.consecutiveHits = Number(e.hits) || 1;
    }
    if (g === "cooldown") {
      suppression.cooldownSec = Number(e.cooldown) || 0;
    }
    if (g === "dedup") {
      suppression.dedupSec = Number(e.dedup) || 0;
    }
  }
  if (SUSTAIN_TYPES.has(e_uiType)) {
    const g = Math.round(Number(e.sustain || 0) * 60);
    if (g > 0 || i) {
      suppression.sustainSec = g;
    }
    if (THRESHOLD_TYPES.has(e_uiType)) {
      if (e.recoveryBelow.trim() !== "") {
        condition.recoveryBelow = Number(e.recoveryBelow);
      } else if (i) {
        condition.recoveryBelow = null;
      }
    }
  }
  if (o.quietHours) {
    if (e.quiet.length) {
      suppression.quietHours = {
        timezone: "Asia/Shanghai",
        windows: e.quiet.map((g) => ({
          days: [...new Set(g.days)].sort((r, h) => r - h),
          start: g.start,
          end: g.end,
          timezone: "Asia/Shanghai",
        })),
      };
      if (i && n?.suppression_json?.silenceWindows) {
        suppression.silenceWindows = null;
      }
    } else if (i) {
      if (n?.suppression_json?.silenceWindows) {
        suppression.quietHours = {
          windows: [],
        };
        suppression.silenceWindows = null;
      } else {
        suppression.quietHours = null;
      }
    }
  }
  if (
    (e_uiType === "stats-bandwidth" || e_uiType === "traffic-threshold") &&
    e.maintenanceWindows !== undefined &&
    e.maintenanceWindows !== null
  ) {
    suppression.maintenanceWindows = JSON.parse(JSON.stringify(e.maintenanceWindows));
  }
  if (o.advanced) {
    if (e.aggregation && isPlainObject(e.aggregation)) {
      suppression.aggregation = JSON.parse(JSON.stringify(e.aggregation));
    }
    if (e.repeat) {
      suppression.repeat = {
        enabled: true,
        intervalSec: Number(e.repeatEvery),
        maxCount: Number(e.repeatMax),
      };
    } else if (i) {
      suppression.repeat = null;
    }
    if (e.escalate) {
      suppression.escalation = {
        enabled: true,
        afterSec: Number(e.escalateEvery),
      };
    } else if (i) {
      suppression.escalation = null;
    }
  }
  const actions = a();
  if (o.advanced) {
    if (e.escalate && e.levels.length) {
      actions.escalationLevels = e.levels.map((g) => {
        const afterSec = Number(g.after);
        return {
          channels: g.channels,
          ...(Number.isInteger(afterSec) && afterSec >= 60
            ? {
                afterSec,
              }
            : {}),
        };
      });
    } else if (i) {
      actions.escalationLevels = null;
    }
  }
  const scope =
    e_uiType === "service-status"
      ? {
          targetIds: uniqueStrings(e.scope.sids),
        }
      : e.scope.mode === "all"
        ? {
            mode: "all",
            excludeSids: uniqueStrings(e.scope.excludeSids),
          }
        : e.scope.mode === "groups"
          ? {
              mode: "groups",
              groupIds: uniqueStrings(e.scope.groupIds),
              excludeSids: uniqueStrings(e.scope.excludeSids),
            }
          : {
              sids: uniqueStrings(e.scope.sids),
            };
  return {
    name: e.name.trim() || (i ? n?.name : "") || o.defaultName,
    type: i && n?.type ? n.type : o.apiType,
    scope,
    signal,
    condition,
    suppression,
    actions,
    ...(i
      ? {}
      : {
          enabled: true,
        }),
  };
}
const TEMPLATE_VAR_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const ICON_CHOICES = ["🚨", "⚠️", "🔥", "📈", "🟢", "✅", "🔔", "💡"];
const FORECAST_TYPES = new Set([
  "stats-cpu",
  "stats-mem",
  "stats-disk",
  "stats-connections-total",
  "stats-combo",
  "monitor-tcping",
  "traffic-threshold",
]);
function visibleSlots(uiType, n, s) {
  return n.filter(({ slot }) => {
    if (uiType === "traffic-threshold") {
      if (slot === "forecast") {
        return s.forecast !== false && s.trafficPeriod !== "daily";
      }
      if (slot === "period_reset") {
        return s.notifyPeriodReset !== false;
      }
    }
    if (uiType === "stats-bandwidth") {
      if (slot === "recovered") {
        return s.notifyRecovery !== false;
      }
      if (slot === "repeated") {
        return !!s.repeat;
      }
      if (slot === "escalated") {
        return !!s.escalate;
      }
    }
    if (uiType === "server-renewal") {
      return s.renewalEvents.includes(slot);
    }
    return true;
  });
}
function varKey(e, n) {
  if (Object.prototype.hasOwnProperty.call(n, e)) {
    return e;
  }
  return Object.keys(n).find((s) => n[s] === e);
}
function renameTemplateVars(e, n) {
  return String(e || "").replace(TEMPLATE_VAR_RE, (s, i) => {
    if (Object.prototype.hasOwnProperty.call(n, i)) {
      return `{{${n[i]}}}`;
    }
    return s;
  });
}
function unknownTemplateVars(e, n, vars, i) {
  const a = [];
  for (const l of [e, n]) {
    for (const o of String(l || "").matchAll(TEMPLATE_VAR_RE)) {
      const c = o[1];
      const u = varKey(c, i);
      if ((!u || !vars.includes(u)) && !a.includes(c)) {
        a.push(c);
      }
    }
  }
  return a;
}
function MessagePreview({ catalog, slot, draft, sample }) {
  const l = draft.message?.[slot.slot] || {};
  const o = l.icon?.trim() ? l.icon : undefined;
  const c = l.title?.trim() ? l.title : undefined;
  const u = l.body?.trim() ? l.body : undefined;
  const m = !!(o || c || u);
  const b = catalog.variables || {};
  const p = o ?? slot.icon ?? "";
  const g = sample === "batch" && slot.batch ? slot.batch : null;
  const r = m ? null : g ? g.defaultCopy : slot.defaultCopy;
  const h = {
    ...(catalog.examples || {}),
    ...(catalog.kindExamples?.[draft.uiType] || {}),
    ...(draft.uiType === "stats-disk" && draft.diskScope === "system"
      ? {
          mount: "/",
          metric: "硬盘（/）",
        }
      : {}),
    ...(g?.vars || {}),
    type: slot.type,
    stage: "触发",
  };
  const S = (k) =>
    String(k || "").replace(TEMPLATE_VAR_RE, (L, M) => {
      const O = varKey(M, b);
      if (O && Object.prototype.hasOwnProperty.call(h, O)) {
        return String(h[O]);
      }
      return L;
    });
  const C = c ?? renameTemplateVars(slot.title || catalog.defaultTitle, b);
  const U = u ?? renameTemplateVars(slot.body, b);
  const _ = (r?.headline || S(C)).replace(/\s+/g, " ").trim();
  const A =
    r?.body ||
    [S(U).trim(), g?.suffix].filter(Boolean).join(`
`);
  return {
    headline: `${p ? `${p} ` : ""}${_}`.trim(),
    body: A,
  };
}
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_LABELS = {
  0: "周日",
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
};
function dayPreset(days, custom) {
  if (custom) {
    return "custom";
  }
  const s = [...new Set(days.map(Number))].sort((i, a) => i - a).join(",");
  switch (s) {
    case "0,1,2,3,4,5,6":
      return "all";
    case "1,2,3,4,5":
      return "workdays";
    case "0,6":
      return "weekend";
    default:
      return "custom";
  }
}
const TZ_OFFSET_MS = 480 * 60 * 1000;
const DAY_MS = 1440 * 60 * 1000;
const parseHHMM = (e) => {
  if (e && HHMM_RE.test(e)) {
    return Number(e.slice(0, 2)) * 60 + Number(e.slice(3));
  }
  return null;
};
const formatHHMM = (e) => {
  const n = Math.max(0, Math.min(1440, Math.floor(e)));
  return `${pad2(Math.floor(n / 60))}:${pad2(n % 60)}`;
};
function quietTimeline(quiet, n, s = new Date()) {
  const i = Array.isArray(n) ? n : n ? [n] : [];
  const a = Math.floor((s.getTime() + TZ_OFFSET_MS) / DAY_MS) * DAY_MS - TZ_OFFSET_MS;
  const l = [];
  for (let o = 0; o < 7; o += 1) {
    const c = a + o * DAY_MS;
    const u = new Date(c + TZ_OFFSET_MS);
    const m = u.getUTCDay();
    const segments = [];
    for (const r of quiet) {
      const h = parseHHMM(r.start);
      const S = parseHHMM(r.end);
      if (h !== null && S !== null && h !== S && r.days.map(Number).includes(m)) {
        segments.push(`静默 ${r.start}–${h > S ? "次日 " : ""}${r.end}`);
      }
    }
    const p = c / 1000;
    const g = p + 86400;
    for (const r of i) {
      const h = Math.max(Number(r?.startAt), p);
      const S = Math.min(Number(r?.endAt), g);
      if (Number.isFinite(h) && Number.isFinite(S) && S > h) {
        segments.push(`维护 ${formatHHMM(Math.floor((h - p) / 60))}–${formatHHMM(Math.ceil((S - p) / 60))}`);
      }
    }
    if (segments.length > 0) {
      l.push({
        date: `${u.getUTCMonth() + 1}/${u.getUTCDate()} ${WEEKDAY_LABELS[m] || ""} · UTC+8`,
        segments,
      });
    }
  }
  return l;
}
function formatSustain(sustain) {
  const n = Number(sustain);
  if (!Number.isFinite(n) || n <= 0) {
    return "";
  }
  if (n >= 60 && n % 60 === 0) {
    return `${n / 60} 小时`;
  }
  return `${n} 分钟`;
}
function draftSummary(e, metadata, s = []) {
  const i = e.builtinKey ? resolveBuiltinDef(e.builtinKey, e.builtinDef) : null;
  const a = i ? null : RULE_TYPE_MAP.get(e.uiType) || null;
  let main = "";
  if (i) {
    if (i.key === "node-status") {
      const r = Number(e.params.offlineDelaySec ?? 120);
      const h = Number(e.params.offlineDelayActiveSec ?? r);
      main =
        r === h
          ? `离线 ${formatSeconds(r)}后通知，恢复时成对发送`
          : `主动模式离线 ${formatSeconds(h)} / 被动模式 ${formatSeconds(r)}后通知，恢复时成对发送`;
    } else if (i.key === "status-summary") {
      main = `每天 ${(Array.isArray(e.params.times) ? e.params.times : []).join("、") || "—"} 发送全部节点在线汇总`;
    } else if (i.key === "service-status") {
      main = `HTTP 服务在所有监测节点上连续失败约 ${e.params.failureMinutes ?? 5} 分钟后通知，恢复时成对发送`;
    } else {
      const r = i.events.filter((h) => e.events[h.key] === true);
      main = r.length
        ? `${r
            .map((h) => h.label)
            .slice(0, 3)
            .join("、")}${r.length > 3 ? ` 等 ${r.length} 项` : ""}触发时通知`
        : "未勾选通知事件";
    }
  } else if (e.uiType === "service-status") {
    main = `所选服务在所有监测节点上连续失败约 ${e.failureMinutes || "—"} 分钟后通知，恢复时成对发送`;
  } else if (e.uiType === "stats-bandwidth") {
    main = `${e.direction === "in" ? "入站" : e.direction === "out" ? "出站" : "入站或出站"}近 ${Math.round(e.window / 60)} 分钟平均带宽达到 ${e.thresholds[0] || "—"} Mbps 时通知；低于 ${e.recoveryMbps || "—"} Mbps ${e.notifyRecovery ? "时通知恢复" : "时恢复"}`;
  } else if (THRESHOLD_TYPES.has(e.uiType)) {
    const r = e.uiType === "stats-connections-total" ? "连接数" : `${a?.label || ""}使用率`;
    const h = a?.unit === "%" ? "%" : "";
    const S = e.thresholds.map((k) => k.trim()).filter(Boolean);
    const C = formatSustain(e.sustain);
    const U = S.map(Number).filter((k) => Number.isFinite(k) && k > 0);
    const _ = U.length ? Math.min(...U) : NaN;
    const A =
      e.recoveryBelow.trim() !== ""
        ? Number(e.recoveryBelow)
        : autoRecoverLine(e.uiType, _);
    main = S.length
      ? `${r}达到 ${S.map((k) => `${k}${h}`).join(" / ")}${C ? ` 并持续 ${C}` : ""}时通知${Number.isFinite(A) ? `；低于 ${A}${h} ${C ? `并保持 ${C} 才恢复` : "时恢复"}` : ""}`
      : "填写告警阈值";
  } else if (e.uiType === "traffic-threshold") {
    const r = e.forecast && e.trafficPeriod !== "daily";
    if (e.thresholdSource === "server") {
      main = `已用流量达到各服务器的预警比例时通知，用完再通知一次${r ? "；预计 3 天内耗尽提前预警" : ""}`;
    } else {
      const h = e.thresholds.map((S) => S.trim()).filter(Boolean);
      main = h.length
        ? `已用流量达到 ${h.map((S) => `${S}%`).join(" / ")} 时通知，用完再通知一次${r ? "；预计 3 天内耗尽提前预警" : ""}`
        : "填写流量阈值";
    }
  } else if (e.uiType === "stats-combo") {
    const r = formatSustain(e.sustain);
    main = `${comboText({
      combine: e.combine,
      items: e.comboItems,
    })}${r ? ` 并持续 ${r}` : ""}时通知`;
  } else if (e.uiType === "monitor-tcping") {
    const r = formatSustain(e.sustain);
    main = `探测延迟达到 ${e.latency || "—"} ms${e.failures.trim() ? `，或失败率达到 ${e.failures.trim()}%` : ""}${r ? ` 并持续 ${r}` : ""}时通知`;
  } else if (e.uiType === "mtr-route-change") {
    main = `${e.host.trim() || "目标主机"}的路由或运营商变化时通知`;
  } else if (e.uiType === "server-renewal") {
    const r = [];
    if (e.renewalEvents.includes("reminder")) {
      r.push(`到期前 ${e.renewalDays || "7, 3, 1"} 天提醒`);
    }
    if (e.renewalEvents.includes("success")) {
      r.push("自动续期顺延通知");
    }
    if (e.renewalEvents.includes("failed")) {
      r.push("续期失败通知");
    }
    if (e.renewalEvents.includes("grace")) {
      r.push(`宽限期每 ${e.graceHours || "24"} 小时提醒`);
    }
    main = r.join(" · ") || "至少勾选一种续费事件";
  }
  const o = e.uiType === "service-status" || i?.scopeSubject === "service";
  const length = e.scope.excludeSids.length;
  // 没读到服务器列表时不写台数，不然会写成「全部 0 台」
  const unread = metadata.serversLoaded === false;
  const allServers = unread
    ? `全部服务器${length ? `（排除 ${length} 台）` : ""}`
    : `全部 ${metadata.servers.length} 台服务器`;
  let u = "";
  if (o) {
    u = i
      ? length
        ? `全部服务（排除 ${length} 个）`
        : metadata.monitorTargetsLoaded === false
          ? "全部服务"
          : `全部 ${metadata.httpTargets.length} 个服务`
      : e.scope.sids.length
        ? `指定 ${e.scope.sids.length} 个服务`
        : "未选服务";
  } else if (i) {
    u = i.scope
      ? length && !unread
        ? `覆盖 ${Math.max(0, metadata.servers.length - length)} 台（排除 ${length} 台）`
        : allServers
      : "全局生效";
  } else if (e.scope.mode === "all") {
    u =
      length && !unread
        ? `全部 ${Math.max(0, metadata.servers.length - length)} 台（排除 ${length} 台）`
        : allServers;
  } else if (e.scope.mode === "groups") {
    const r = e.scope.groupIds.map((h) => metadata.groups.find((S) => S.id === h)?.name || h);
    u = r.length ? `分组：${r.join("、")}${length ? `（排除 ${length} 台）` : ""}` : "未选分组";
  } else {
    u = e.scope.sids.length ? `指定 ${e.scope.sids.length} 台服务器` : "未选服务器";
  }
  const m = deliveryLabel(e.delivery, s);
  const b = s.map((r) => CHANNEL_LABELS[r]).join("、");
  const p = m === "跟随默认" && b ? `跟随默认（${b}）` : m;
  const g = [u, p];
  if (a?.noiseFields.includes("cooldown") && Number(e.cooldown) > 0) {
    g.push(`冷却 ${formatSeconds(Number(e.cooldown))}`);
  }
  if (a?.quietHours && e.quiet.length > 0) {
    g.push(`${e.quiet.length} 段静默`);
  }
  if (a?.advanced && e.repeat && Number(e.repeatEvery) > 0) {
    g.push(`每 ${formatSeconds(Number(e.repeatEvery))} 重复提醒`);
  }
  return {
    main,
    meta: g.filter(Boolean).join(" · "),
  };
}
const NOTIFICATION_API = "/api/admin/v1/notification";
const NOTIFICATIONS_API = "/api/admin/v1/notifications";
function unwrapResponse(e, fallbackError, s = "GET") {
  if (e == null) {
    throw new H(fallbackError, 200, e, s);
  }
  if (typeof e === "object" && !Array.isArray(e)) {
    const i = e;
    if (
      !(typeof i.success === "boolean" ? i.success : typeof i.status === "number" ? i.status === 1 : true)
    ) {
      const l =
        i.fieldErrors && typeof i.fieldErrors === "object"
          ? Object.values(i.fieldErrors).find((u) => typeof u === "string" && u.trim())
          : undefined;
      const o = Array.isArray(i.errors) ? i.errors.find((u) => typeof u === "string" && u.trim()) : undefined;
      const c = l?.trim() || apiMessage(i, "") || o?.trim() || fallbackError;
      throw new H(c, 200, i, s);
    }
    if ("data" in i) {
      return i.data;
    }
  }
  return e;
}
async function notifyRequest(method, n, fallbackError, i, signal) {
  const l = await apiRequest(n, {
    method,
    body: i,
    signal,
    raw: true,
    fallbackError,
  });
  return unwrapResponse(l, fallbackError, method);
}
const notifyGet = (e, n, s) => notifyRequest("GET", e, n, undefined, s);
const notifyPost = (e, n, s) => notifyRequest("POST", e, n, s);
const _encodeURIComponent = encodeURIComponent;
function channelAvailability(e) {
  const n = e.telegram || {};
  const s = e.email || {};
  const i = Array.isArray(e.webhooks) ? e.webhooks : [];
  return {
    telegram: !!(n.enabled && (n.hasToken || n.token) && Array.isArray(n.chatIds) && n.chatIds.length > 0),
    email: !!(s.enabled && s.host && s.from_address && Array.isArray(s.default_to) && s.default_to.length > 0),
    webhook: i.some((l) => !!l.enabled),
  };
}
// 填好了没有，和有没有启用分开看：填好却没启用，告警发不出去，要单独提醒
function channelFilled({ telegram, email, webhooks }) {
  return {
    telegram: !!((telegram.hasToken || telegram.token) && telegram.chatIds?.length),
    email: !!(email.host && email.from_address && email.default_to?.length),
    webhook: webhooks.length > 0,
  };
}
const TEST_ONLY_HINT = "没打开时只能发测试，真正的告警不会发";
function webhookTested(status, enabled) {
  const n = `测试成功${status ? `（HTTP ${status}）` : ""}`;
  n_2(enabled ? n : `${n}，但「启用此端点」没打开，告警还不会发`, enabled ? "success" : "warning");
}
const fetchPolicy = (e) =>
  notifyGet(`${NOTIFICATION_API}/policy`, "读取通知策略失败", e).then((n) => n || {});
const savePolicy = (e) => notifyPost(`${NOTIFICATION_API}/policy`, "保存通知策略失败", e).then((n) => n || e);
const fetchTelegramConfig = (e) =>
  notifyGet(`${NOTIFICATION_API}/telegram/config`, "读取 Telegram 配置失败", e).then((n) => n || {});
const saveTelegramConfig = (e) =>
  notifyPost(`${NOTIFICATION_API}/telegram/config`, "保存 Telegram 配置失败", e).then((n) => n || {});
const testTelegram = (chatIds) =>
  notifyPost(
    `${NOTIFICATION_API}/telegram/actions/test`,
    "发送 Telegram 测试失败",
    chatIds?.length
      ? {
          chatIds,
        }
      : {},
  );
let dropCodeWarning = null;
// 两步验证正用着这个渠道、改完收不到验证码了，保存接口会带一句提醒；一直留着，到用户关掉或改好为止
function codeWarning(e) {
  dropCodeWarning?.();
  dropCodeWarning = e?.warning
    ? n_2(e.warning, "warning", {
        sticky: true,
      })
    : null;
}
const fetchEmailConfig = (e) =>
  notifyGet(`${NOTIFICATION_API}/email/config`, "读取邮件配置失败", e).then((n) => n || {});
const saveEmailConfig = (e) =>
  notifyPost(`${NOTIFICATION_API}/email/config`, "保存邮件配置失败", e).then((n) => n || {});
const testEmail = () => notifyPost(`${NOTIFICATION_API}/email/test`, "发送测试邮件失败");
const fetchWebhooks = (e) =>
  notifyGet(`${NOTIFICATION_API}/webhook/configs`, "读取 Webhook 列表失败", e).then((n) => {
    if (Array.isArray(n)) {
      return n;
    }
    return [];
  });
const fetchWebhook = (e, n) =>
  notifyGet(`${NOTIFICATION_API}/webhook/config/${_encodeURIComponent(e)}`, "读取 Webhook 配置失败", n);
const saveWebhook = (e) => notifyPost(`${NOTIFICATION_API}/webhook/config`, "保存 Webhook 配置失败", e);
const deleteWebhook = (e) =>
  notifyRequest(
    "DELETE",
    `${NOTIFICATION_API}/webhook/config/${_encodeURIComponent(e)}`,
    "删除 Webhook 配置失败",
  ).then(() => {});
const testWebhook = (e) =>
  notifyPost(`${NOTIFICATION_API}/webhook/test`, "测试 Webhook 失败", e).then((n) => n || {});
async function fetchOverview(e, n) {
  const [s, i, a, l] = await Promise.allSettled([
    fetchPolicy(n),
    fetchTelegramConfig(n),
    fetchEmailConfig(n),
    fetchWebhooks(n),
  ]);
  const c = {};
  const u = {};
  function m(S, C, U, _) {
    if (C.status === "fulfilled") {
      c[S] = true;
      return C.value;
    }
    if (e?.loaded?.[S] && U !== undefined) {
      c[S] = true;
      return U;
    }
    c[S] = false;
    u[S] = C.reason;
    return _;
  }
  const policy = m("policy", s, e?.policy, {});
  const telegram = m("telegram", i, e?.telegram, {});
  const email = m("email", a, e?.email, {});
  const webhooks = m("webhooks", l, e?.webhooks, []);
  return {
    policy,
    telegram,
    email,
    webhooks,
    availability: channelAvailability({
      telegram,
      email,
      webhooks,
    }),
    loaded: c,
    errors: u,
  };
}
async function fetchAllRules(e) {
  const s = [];
  for (let i = 0; ;) {
    const a = await notifyGet(`${NOTIFICATION_API}/alert-rules?limit=200&offset=${i}`, "读取通知规则失败", e);
    const l = Array.isArray(a) ? a : [];
    s.push(...l);
    if (l.length < 200) {
      break;
    }
    i += l.length;
  }
  return s;
}
const createRule = (e) => notifyPost(`${NOTIFICATION_API}/alert-rules`, "创建规则失败", e);
const updateRule = (e, n) =>
  notifyRequest("PUT", `${NOTIFICATION_API}/alert-rules/${_encodeURIComponent(e)}`, "保存规则失败", n);
const deleteRule = (e) =>
  notifyRequest("DELETE", `${NOTIFICATION_API}/alert-rules/${_encodeURIComponent(e)}`, "删除规则失败").then(
    () => {},
  );
const setRuleEnabled = (e, n) =>
  notifyPost(
    `${NOTIFICATION_API}/alert-rules/${_encodeURIComponent(e)}/actions/${n ? "enable" : "disable"}`,
    n ? "启用规则失败" : "停用规则失败",
  );
const previewRule = (e, n = {}) =>
  notifyPost(`${NOTIFICATION_API}/alert-rules/${_encodeURIComponent(e)}/actions/preview`, "预览规则失败", n);
const testRule = (e, n = {}) =>
  notifyPost(`${NOTIFICATION_API}/alert-rules/${_encodeURIComponent(e)}/actions/test`, "测试发送失败", n);
async function fetchRuntimeTargets(e, n) {
  const s = await notifyGet(
    `${NOTIFICATION_API}/alert-rules/${_encodeURIComponent(e)}/runtime-targets`,
    "读取超限节点失败",
    n,
  );
  if (Array.isArray(s)) {
    return s;
  }
  if (s && Array.isArray(s.targets)) {
    return s.targets;
  }
  return [];
}
const fetchInboundSources = (e) =>
  notifyGet(`${NOTIFICATION_API}/inbound/sources`, "读取接收来源失败", e).then((n) => {
    if (Array.isArray(n)) {
      return n;
    }
    return [];
  });
const fetchInboundEndpoints = (e) =>
  notifyGet(`${NOTIFICATION_API}/inbound/endpoints`, "读取接收入口失败", e).then((n) => {
    if (Array.isArray(n)) {
      return n;
    }
    return [];
  });
const fetchInboundEndpoint = (e, n) =>
  notifyGet(`${NOTIFICATION_API}/inbound/endpoints/${_encodeURIComponent(e)}`, "读取接收入口详情失败", n);
const createInboundEndpoint = (e) =>
  notifyPost(`${NOTIFICATION_API}/inbound/endpoints`, "创建接收入口失败", e);
const updateInboundEndpoint = (e, n) =>
  notifyRequest(
    "PATCH",
    `${NOTIFICATION_API}/inbound/endpoints/${_encodeURIComponent(e)}`,
    "保存接收入口失败",
    n,
  );
const deleteInboundEndpoint = (e) =>
  notifyRequest(
    "DELETE",
    `${NOTIFICATION_API}/inbound/endpoints/${_encodeURIComponent(e)}`,
    "删除接收入口失败",
  ).then(() => {});
const regenerateInboundToken = (e) =>
  notifyPost(
    `${NOTIFICATION_API}/inbound/endpoints/${_encodeURIComponent(e)}/actions/regenerate-token`,
    "重新生成地址失败",
  );
async function fetchIncidents(e = "7d", n) {
  const s = await notifyGet(
    `${NOTIFICATIONS_API}/incidents?range=${_encodeURIComponent(e)}`,
    "读取通知记录失败",
    n,
  );
  return {
    range: s?.range || e,
    truncated: !!s?.truncated,
    summary: s?.summary || {
      alerts: 0,
      firing: 0,
      failedDeliveries: 0,
    },
    channels: Array.isArray(s?.channels) ? s.channels : [],
    incidents: Array.isArray(s?.incidents) ? s.incidents : [],
  };
}
async function fetchEventDeliveries(e, n) {
  const s = await notifyGet(`${NOTIFICATIONS_API}/events/${_encodeURIComponent(e)}`, "读取投递记录失败", n);
  return {
    event: s?.event || {
      id: e,
    },
    deliveries: Array.isArray(s?.deliveries) ? s.deliveries : [],
    attempts: Array.isArray(s?.attempts) ? s.attempts : [],
  };
}
const fetchLogMode = (e) => notifyGet(`${NOTIFICATION_API}/logs/mode`, "读取日志设置失败", e);
const saveLogMode = (e) => notifyPost(`${NOTIFICATION_API}/logs/mode`, "更新日志设置失败", e);
function normalizeServers(data) {
  if (Array.isArray(data)) {
    return data
      .filter((n) => !!(n && typeof n === "object"))
      .map((n) => {
        const s = String(n.sid ?? n.id ?? "").trim();
        const i =
          Array.isArray(n.group_ids) && n.group_ids.length
            ? n.group_ids
            : Array.isArray(n.groupIds) && n.groupIds.length
              ? n.groupIds
              : [n.group_id || "default"];
        return {
          id: s,
          sid: s,
          name: String(n.name ?? "").trim(),
          groupIds: i.map(String).filter(Boolean),
          traffic_limit: typeof n.traffic_limit === "number" ? n.traffic_limit : null,
          expire_time: typeof n.expire_time === "number" ? n.expire_time : null,
          disabled: n.status === 0,
        };
      })
      .filter((n) => !!(n.sid && n.name));
  }
  return [];
}
function normalizeGroups(data) {
  return (
    Array.isArray(data)
      ? data
      : data && typeof data === "object" && Array.isArray(data.groups)
        ? data.groups
        : []
  )
    .filter((s) => !!(s && typeof s === "object"))
    .map((s) => ({
      id: String(s.id ?? "").trim(),
      name: String(s.name ?? "").trim(),
    }))
    .filter((s) => !!s.id);
}
function readBindingNodeIds(e) {
  const n = e.binding_node_ids ?? e.node_id ?? e.nodeId;
  if (Array.isArray(n)) {
    return Array.from(new Set(n.map((s) => String(s ?? "").trim()).filter(Boolean)));
  }
  if (typeof n === "string" && n.trim()) {
    try {
      const s = JSON.parse(n);
      if (Array.isArray(s)) {
        return Array.from(new Set(s.map((i) => String(i ?? "").trim()).filter(Boolean)));
      }
      return [String(s ?? "").trim()].filter(Boolean);
    } catch {
      return [n.trim()];
    }
  }
  return [];
}
function readBindingMode(e) {
  const n = String(e.binding_mode || "")
    .trim()
    .toLowerCase();
  if (n === "all" || n === "online" || n === "manual") {
    return n;
  }
  const s = String(e.auto_assign || "")
    .trim()
    .toLowerCase();
  const i = String(e.mode || "")
    .trim()
    .toLowerCase();
  if (s === "online" || i === "online") {
    return "online";
  }
  if (s === "all" || i === "all") {
    return "all";
  }
  return "manual";
}
function isProbeEnabled({ probe_config }) {
  if (!probe_config) {
    return true;
  }
  if (typeof probe_config === "string") {
    try {
      return JSON.parse(probe_config)?.enabled !== false;
    } catch {
      return true;
    }
  }
  if (typeof probe_config === "object") {
    return probe_config.enabled !== false;
  }
  return true;
}
function splitTargets(data) {
  const httpTargets = [];
  const monitorTargets = [];
  for (const i of Array.isArray(data) ? data : []) {
    if (!i || typeof i !== "object") {
      continue;
    }
    const a = i;
    const l = String(a.id ?? "").trim();
    if (!l) {
      continue;
    }
    const o = String(a.name || l);
    const testType = String(a.test_type || "tcping").toLowerCase();
    const bindingMode = readBindingMode(a);
    const bindingNodeIds = bindingMode === "manual" ? readBindingNodeIds(a) : [];
    if (testType === "http") {
      httpTargets.push({
        id: l,
        name: o,
        enabled: isProbeEnabled(a),
        alertEnabled: a.alert_enabled !== false,
        bindingMode,
        bindingNodeIds,
      });
    } else if (testType === "tcping" || testType === "ping") {
      const detail = [
        a.address_family === "ipv6" ? "IPv6" : a.address_family === "ipv4" ? "IPv4" : "自动",
        a.host,
        a.port,
      ]
        .filter((r) => r != null && r !== "")
        .join(" · ");
      const dualParentId = (a.dual_parent_id && String(a.dual_parent_id).trim()) || null;
      monitorTargets.push({
        id: l,
        name: o,
        detail,
        testType,
        bindingMode,
        bindingNodeIds,
        dualParentId,
      });
    }
  }
  return {
    httpTargets,
    monitorTargets,
  };
}
function normalizeSourceSite(sourceSite) {
  if (!sourceSite || typeof sourceSite !== "object" || Array.isArray(sourceSite)) {
    return null;
  }
  const n = sourceSite;
  const s = String(n.name || "").trim();
  const i = String(n.url || "").trim();
  if (s && i) {
    return {
      name: s,
      url: i,
    };
  }
  return null;
}
async function fetchMessageCatalog(e) {
  try {
    const n = await notifyGet(`${NOTIFICATION_API}/alert-rules/message-catalog`, "读取通知内容目录失败", e);
    if (
      n &&
      typeof n === "object" &&
      (n.dynamicBuiltinRules &&
        typeof n.dynamicBuiltinRules === "object" &&
        setDynamicBuiltinRules(n.dynamicBuiltinRules),
      n.kinds)
    ) {
      return {
        ...n,
        sourceSite: normalizeSourceSite(n.sourceSite),
        siteName: String(n.sourceSite?.name || "").trim(),
      };
    }
  } catch {}
  if (typeof document !== "undefined") {
    try {
      const n = document.getElementById("message-catalog-json");
      if (n?.textContent) {
        const s = JSON.parse(n.textContent);
        if (s?.kinds) {
          return s;
        }
      }
    } catch {}
  }
  return null;
}
async function fetchMetadata(e) {
  const [n, s, i, a] = await Promise.all([
    notifyGet("/admin/notification/servers", "读取服务器失败", e).then(
      (c) => ({
        ok: true,
        data: c,
      }),
      () => ({
        ok: false,
        data: [],
      }),
    ),
    notifyGet("/api/admin/v1/groups", "读取分组失败", e).then(
      (c) => ({
        ok: true,
        data: c,
      }),
      () => ({
        ok: false,
        data: [],
      }),
    ),
    notifyGet("/api/admin/monitor/targets", "读取监控目标失败", e).then(
      (c) => ({
        ok: true,
        data: c,
      }),
      () => ({
        ok: false,
        data: [],
      }),
    ),
    fetchMessageCatalog(e),
  ]);
  const { httpTargets, monitorTargets } = splitTargets(i.data);
  return {
    servers: normalizeServers(n.data),
    groups: normalizeGroups(s.data),
    httpTargets,
    monitorTargets,
    messageCatalog: a,
    sourceSite: a ? normalizeSourceSite(a.sourceSite) : undefined,
    siteName: a?.siteName,
    serversLoaded: n.ok,
    groupsLoaded: s.ok,
    monitorTargetsLoaded: i.ok,
  };
}
async function fetchPageData(e) {
  const [overview, s, i, metadata] = await Promise.all([
    fetchOverview(undefined, e),
    fetchAllRules(e).then(
      (l) => ({
        data: l,
        error: null,
      }),
      (l) => ({
        data: [],
        error: l,
      }),
    ),
    fetchIncidents("7d", e).then(
      (l) => ({
        data: l,
        error: null,
      }),
      (l) => ({
        data: null,
        error: l,
      }),
    ),
    fetchMetadata(e),
  ]);
  return {
    overview,
    rules: s.data,
    rulesError: s.error,
    incidents: i.data,
    incidentsError: i.error,
    metadata,
  };
}
const JSON_HEADERS = {
  "Content-Type": "application/json",
};
function webhookPreset(e, shortLabel, s, urlStructure, bodyTemplate, help, headers = JSON_HEADERS) {
  return {
    key: e,
    shortLabel,
    name: s,
    urlStructure,
    method: "POST",
    headers,
    bodyTemplate,
    help,
  };
}
const WEBHOOK_PRESET_KEYS = [
  "dingtalk",
  "wecom",
  "serverchan",
  "bark",
  "pushdeer",
  "notifyx",
  "slack",
  "generic",
];
const WEBHOOK_PRESETS = {
  dingtalk: webhookPreset(
    "dingtalk",
    "钉钉",
    "钉钉机器人",
    {
      type: "query",
      baseUrl: "https://oapi.dingtalk.com/robot/send",
      keyLabel: "Access Token",
      queryParam: "access_token",
    },
    {
      msgtype: "text",
      text: {
        content: `{{title}}

{{message}}

{{site.name}}`,
      },
    },
    "填写钉钉机器人地址中的 access_token。安全设置用「自定义关键词」时，关键词填站点名称",
  ),
  wecom: webhookPreset(
    "wecom",
    "企业微信",
    "企业微信机器人",
    {
      type: "query",
      baseUrl: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send",
      keyLabel: "Webhook Key",
      queryParam: "key",
    },
    {
      msgtype: "text",
      text: {
        content: `{{title}}

{{message}}`,
      },
    },
    "填写企业微信机器人地址中的 key",
  ),
  serverchan: webhookPreset(
    "serverchan",
    "Server酱",
    "Server酱",
    {
      type: "path",
      baseUrl: "https://sctapi.ftqq.com/",
      keyLabel: "SendKey",
      keySuffix: ".send",
    },
    {
      title: "[{{site.name}}] {{title}}",
      desp: `{{message}}

时间：{{time}}（北京时间）`,
    },
    "填写在 Server酱 获取的 SendKey",
  ),
  bark: webhookPreset(
    "bark",
    "Bark",
    "Bark",
    {
      type: "path",
      baseUrl: "https://api.day.app/",
      keyLabel: "Device Key",
      keySuffix: "",
    },
    {
      title: "{{title}}",
      body: "{{message}}",
      group: "{{site.name}}",
    },
    "填写 Device Key；自建服务可解锁修改 Base URL",
  ),
  pushdeer: webhookPreset(
    "pushdeer",
    "PushDeer",
    "PushDeer",
    {
      type: "query",
      baseUrl: "https://api2.pushdeer.com/message/push",
      keyLabel: "PushKey",
      queryParam: "pushkey",
      bodyPrefix: true,
    },
    "text={{title}}&desp={{message}}%0A%0A{{time}}（北京时间）&type=markdown",
    "填写在 PushDeer 获取的 PushKey",
    {
      "Content-Type": "application/x-www-form-urlencoded",
    },
  ),
  notifyx: webhookPreset(
    "notifyx",
    "NotifyX",
    "NotifyX",
    {
      type: "path",
      baseUrl: "https://www.notifyx.cn/api/v1/send/",
      keyLabel: "API Key",
      keySuffix: "",
    },
    {
      title: "[{{site.name}}] {{title}}",
      content: "{{content}}",
      description: "{{time}}（北京时间）",
    },
    "填写 NotifyX 的 API Key",
  ),
  slack: webhookPreset(
    "slack",
    "Slack",
    "Slack Incoming Webhook",
    {
      type: "full",
      baseUrl: "",
      keyLabel: "Webhook URL",
    },
    {
      text: `*{{title}}*
{{message}}
_{{time}}（北京时间）_`,
    },
    "粘贴 Slack Incoming Webhook 完整地址",
  ),
  generic: webhookPreset(
    "generic",
    "通用",
    "通用 JSON",
    {
      type: "custom",
      baseUrl: "",
      keyLabel: "Webhook 地址",
    },
    {
      message: "{{message}}",
      time: "{{time}}",
      title: "{{title}}",
    },
    "填写接收通知的完整 HTTP/HTTPS 地址（可用于飞书、Gotify 等自定义端点）",
  ),
};
function sampleTemplateData(siteName) {
  const url = typeof window !== "undefined" ? window.location.origin : "https://status.example.com";
  // 和实际发出去的一样，用北京时间
  const n = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19).replace("T", " ");
  const site = {
    name: siteName || "Nodelux",
    url,
  };
  const i = (a, l, o) => ({
    key: a,
    name: l,
    data: {
      time: n,
      site,
      ...o,
    },
  });
  return [
    i("simple", "简单测试", {
      type: "test",
      title: "测试通知",
      message: `这是一条来自 ${site.name} 的测试消息`,
    }),
    i("offline", "服务器离线", {
      type: "serverOffline",
      title: "服务器离线告警",
      message: "服务器已离线超过 5 分钟",
      serverName: "api-server-01",
      server: "api-server-01",
      status: "离线",
    }),
    i("online", "服务器恢复", {
      type: "serverOnline",
      title: "服务器恢复在线",
      message: "服务器已恢复在线，离线时长 15 分钟",
      serverName: "api-server-01",
      server: "api-server-01",
      status: "在线",
    }),
    i("traffic", "流量告警", {
      type: "trafficAlert",
      title: "流量使用告警",
      message: "服务器流量使用已达 85%（850 GB / 1000 GB）",
      serverName: "cdn-server-02",
      server: "cdn-server-02",
      status: "告警",
    }),
    i("full", "完整示例", {
      type: "fullExample",
      title: "完整变量示例",
      message: "包含全部可用模板变量的测试消息",
      content: "content 字段示例",
      serverName: "test-server",
      server: "test-server",
      status: "测试中",
    }),
  ];
}
function parseWebhookUrl(e) {
  const n = String(e || "").trim();
  if (!n) {
    throw new Error("地址不能为空");
  }
  let s;
  try {
    s = new URL(n);
  } catch {
    throw new Error("地址格式不正确");
  }
  if (!["http:", "https:"].includes(s.protocol) || !s.hostname) {
    throw new Error("只支持 http:// 或 https:// 地址");
  }
  return s;
}
function maskWebhookUrl(masked_url) {
  const n = String(masked_url || "").trim();
  if (!n) {
    return "—";
  }
  if (n.includes("/•••")) {
    return n;
  }
  try {
    const s = parseWebhookUrl(n);
    return `${s.protocol}//${s.host}/•••`;
  } catch {
    return n;
  }
}
function toText(e) {
  if (e == null) {
    return "";
  }
  if (typeof e === "string") {
    return e;
  }
  try {
    return JSON.stringify(e, null, 2);
  } catch {
    return String(e);
  }
}
function sortKeysDeep(e) {
  if (Array.isArray(e)) {
    return e.map(sortKeysDeep);
  }
  if (!e || typeof e !== "object") {
    return e;
  }
  const n = e;
  const s = {};
  for (const i of Object.keys(n).sort()) {
    s[i] = sortKeysDeep(n[i]);
  }
  return s;
}
function canonicalJson(e) {
  const n = toText(e).trim();
  try {
    return JSON.stringify(sortKeysDeep(JSON.parse(n)));
  } catch {
    return n;
  }
}
function stripKeyPrefix(e, n) {
  if (!n.urlStructure.bodyPrefix) {
    return e;
  }
  const s = (n.urlStructure.queryParam || "key").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return e.replace(new RegExp(`^(?:${s}=[^&]*&)+`), "");
}
// 以前存的模板时间后面没有「（北京时间）」，一样认得出来
function isPresetBody(body_template, n) {
  const plain = (e) => canonicalJson(toText(e).replaceAll("（北京时间）", ""));
  return plain(stripKeyPrefix(toText(body_template), n)) === plain(n.bodyTemplate);
}
function detectPreset(e) {
  const n = String(e.url || "").trim();
  const s = toText(e.body_template);
  let i;
  try {
    i = parseWebhookUrl(n);
  } catch {
    return "generic";
  }
  if (i.hostname === "hooks.slack.com" || isPresetBody(e.body_template, WEBHOOK_PRESETS.slack)) {
    return "slack";
  }
  const a = /^\s*[\[{]/.test(s);
  if (
    /^pushkey=[^&]*&/.test(s) ||
    (!a &&
      (n.startsWith(WEBHOOK_PRESETS.pushdeer.urlStructure.baseUrl) ||
        isPresetBody(e.body_template, WEBHOOK_PRESETS.pushdeer)))
  ) {
    return "pushdeer";
  }
  const l = ["serverchan", "bark", "notifyx", "dingtalk", "wecom"];
  const o =
    l.find((c) => n.startsWith(WEBHOOK_PRESETS[c].urlStructure.baseUrl)) ||
    l.find((c) => isPresetBody(e.body_template, WEBHOOK_PRESETS[c]));
  // 以前存的钉钉正文和企业微信一样，走反代地址时靠地址里的 access_token 区分
  if (o === "wecom" && i.searchParams.has("access_token")) {
    return "dingtalk";
  }
  return o || "generic";
}
function newWebhookDraft(e, n = "", id = "") {
  const i = WEBHOOK_PRESETS[e];
  return {
    id,
    presetKey: e,
    name: n,
    baseUrl: i.urlStructure.baseUrl,
    key: "",
    url: "",
    method: i.method,
    timeout: "10000",
    headers: JSON.stringify(i.headers, null, 2),
    bodyTemplate: toText(i.bodyTemplate),
    enabled: true,
  };
}
function webhookToDraft(data) {
  const n = detectPreset(data);
  const s = WEBHOOK_PRESETS[n];
  const i = String(data.url || "").trim();
  let baseUrl = s.urlStructure.baseUrl;
  let l = "";
  let o = i;
  let bodyTemplate = toText(data.body_template);
  try {
    const u = parseWebhookUrl(i);
    const m = s.urlStructure;
    if (m.type === "path") {
      const b = m.keySuffix || "";
      const p = u.pathname.split("/").filter(Boolean);
      const g = p.pop() || "";
      l = decodeURIComponent(b && g.endsWith(b) ? g.slice(0, -b.length) : g);
      baseUrl = `${u.origin}${p.length ? `/${p.join("/")}` : ""}/${u.search}`;
    } else if (m.type === "query") {
      const b = m.queryParam || "key";
      if (m.bodyPrefix) {
        const p = bodyTemplate.match(new RegExp(`^${b}=([^&]*)&`));
        if (p) {
          l = decodeURIComponent(p[1]);
        }
        baseUrl = i || m.baseUrl;
        bodyTemplate = stripKeyPrefix(bodyTemplate, s);
      } else {
        l = u.searchParams.get(b) || "";
        u.searchParams.delete(b);
        u.hash = "";
        baseUrl = u.toString();
      }
    } else {
      if (m.type === "full") {
        l = i;
      }
    }
  } catch {
    o = i;
  }
  return {
    id: data.id,
    presetKey: n,
    name: data.name || "",
    baseUrl,
    key: l,
    url: o,
    method: data.method === "PUT" ? "PUT" : "POST",
    timeout: String(data.timeout || 10000),
    headers: JSON.stringify(data.headers || JSON_HEADERS, null, 2),
    bodyTemplate,
    enabled: !!data.enabled,
    ...(typeof data.retry_count === "number" && Number.isFinite(data.retry_count)
      ? {
          retryCount: data.retry_count,
        }
      : {}),
    ...(typeof data.rate_limit === "number" && Number.isFinite(data.rate_limit)
      ? {
          rateLimit: data.rate_limit,
        }
      : {}),
  };
}
// 没填恢复线时的默认值，和后端 recoverLine 的算法一致
function autoRecoverLine(uiType, line) {
  if (!Number.isFinite(line)) {
    return NaN;
  }
  if (uiType === "stats-connections-total") {
    return Math.floor(line * 0.9);
  }
  return line > 20 ? line - 10 : line / 2;
}
function buildWebhookUrl(e, n = false) {
  const urlStructure = WEBHOOK_PRESETS[e.presetKey].urlStructure;
  if (urlStructure.type === "custom" || urlStructure.type === "full") {
    try {
      const a = parseWebhookUrl(urlStructure.type === "custom" ? e.url : e.key);
      return {
        ok: true,
        url: n ? `${a.protocol}//${a.host}/•••` : a.toString(),
      };
    } catch (error) {
      return {
        ok: false,
        url: "",
        error: error instanceof Error ? error.message : "URL 格式不正确",
        errorField: urlStructure.type === "custom" ? "url" : "key",
      };
    }
  }
  const i = e.key.trim();
  if (!i) {
    return {
      ok: false,
      url: "",
      error: `填写 ${urlStructure.keyLabel}`,
      errorField: "key",
    };
  }
  if (urlStructure.type === "path" && /[?#]/.test(i)) {
    return {
      ok: false,
      url: "",
      error: `${urlStructure.keyLabel} 不能包含 ? 或 #`,
      errorField: "key",
    };
  }
  if (urlStructure.type === "query" && /[&#]/.test(i)) {
    return {
      ok: false,
      url: "",
      error: `${urlStructure.keyLabel} 不能包含 & 或 #`,
      errorField: "key",
    };
  }
  try {
    const a = parseWebhookUrl(e.baseUrl || urlStructure.baseUrl);
    if (urlStructure.type === "path") {
      const o = n ? "••••••" : encodeURIComponent(i);
      return {
        ok: true,
        url: `${a.origin}${a.pathname.replace(/\/+$/, "")}/${o}${urlStructure.keySuffix || ""}${a.search}`,
      };
    }
    if (urlStructure.bodyPrefix) {
      return {
        ok: true,
        url: a.toString(),
      };
    }
    const l = urlStructure.queryParam || "key";
    a.hash = "";
    if (n) {
      a.searchParams.delete(l);
      const o = a.searchParams.toString();
      return {
        ok: true,
        url: `${a.origin}${a.pathname}?${o ? `${o}&` : ""}${l}=••••••`,
      };
    }
    a.searchParams.set(l, i);
    return {
      ok: true,
      url: a.toString(),
    };
  } catch (error) {
    return {
      ok: false,
      url: "",
      error: error instanceof Error ? error.message : "Base URL 格式不正确",
      errorField: "baseUrl",
    };
  }
}
function validateWebhookDraft(draft, n) {
  const s = {};
  const i = draft.name.trim();
  if (n.requireName) {
    if (i) {
      if (i.length > 100) {
        s.name = "名称不超过 100 字符";
      }
    } else {
      s.name = "填写名称";
    }
  }
  const a = WEBHOOK_PRESETS[draft.presetKey];
  const l = buildWebhookUrl(draft, false);
  if (!l.ok) {
    const m = l.errorField || (a.urlStructure.type === "custom" ? "url" : "key");
    s[m] = l.error || "地址格式不正确";
  }
  const timeout = Number.parseInt(draft.timeout || "10000", 10);
  if (!Number.isFinite(timeout) || timeout < 1000 || timeout > 120000) {
    s.timeout = "超时范围为 1000–120000 毫秒";
  }
  let headers = {};
  if (draft.headers.trim()) {
    try {
      const m = JSON.parse(draft.headers);
      if (!m || typeof m !== "object" || Array.isArray(m)) {
        s.headers = "请求头需为 JSON 对象";
      } else {
        headers = m;
      }
    } catch {
      s.headers = "请求头不是合法 JSON";
    }
  }
  let e_bodyTemplate = draft.bodyTemplate;
  // 以变量（{{title}}）、「[告警]」这类文字开头的是纯文本，不是没写对的 JSON
  if (/^\s*(?:\{(?!\{)|\[\s*(?:\{(?!\{)|["[\]]))/.test(e_bodyTemplate)) {
    try {
      JSON.parse(e_bodyTemplate);
    } catch {
      s.bodyTemplate = "消息体模板不是合法 JSON";
    }
  }
  if (a.urlStructure.bodyPrefix && draft.key.trim()) {
    e_bodyTemplate = `${a.urlStructure.queryParam || "key"}=${encodeURIComponent(draft.key.trim())}&${stripKeyPrefix(e_bodyTemplate, a).replace(/^&+/, "")}`;
  }
  if (Object.keys(s).length > 0) {
    return {
      ok: false,
      errors: s,
    };
  }
  return {
    ok: true,
    payload: {
      ...(draft.id
        ? {
            id: draft.id,
          }
        : {}),
      ...(n.requireName
        ? {
            name: i,
          }
        : {}),
      enabled: draft.enabled,
      url: l.url,
      method: draft.method,
      headers,
      body_template: e_bodyTemplate,
      timeout,
      ...(n.requireName && typeof draft.retryCount === "number"
        ? {
            retry_count: draft.retryCount,
          }
        : {}),
      ...(n.requireName && typeof draft.rateLimit === "number"
        ? {
            rate_limit: draft.rateLimit,
          }
        : {}),
    },
  };
}
function extractPresetKey(e, presetKey) {
  const s = String(e || "").trim();
  if (!/^https?:\/\//i.test(s)) {
    return null;
  }
  const i = WEBHOOK_PRESETS[presetKey];
  if (!i || (i.urlStructure.type !== "path" && i.urlStructure.type !== "query")) {
    return null;
  }
  let a;
  try {
    a = new URL(s);
  } catch {
    return null;
  }
  if (a.protocol !== "http:" && a.protocol !== "https:") {
    return null;
  }
  if (i.urlStructure.type === "path") {
    const c = i.urlStructure.keySuffix || "";
    const u = a.pathname.split("/").filter(Boolean);
    if (!u.length) {
      return null;
    }
    let m = u.pop();
    if (c) {
      if (!m.endsWith(c)) {
        return null;
      }
      m = m.slice(0, -c.length);
    }
    if (!m) {
      return null;
    }
    const b = u.length ? `/${u.join("/")}/` : "/";
    return {
      baseUrl: `${a.origin}${b}${a.search}`,
      key: decodeURIComponent(m),
    };
  }
  const l = i.urlStructure.queryParam || "key";
  const o = a.searchParams.get(l);
  if (o) {
    a.searchParams.delete(l);
    a.hash = "";
    return {
      baseUrl: a.toString(),
      key: o,
    };
  }
  return null;
}
function renderTemplate(bodyTemplate, data) {
  return String(bodyTemplate || "").replace(/\{\{([^}]+)\}\}/g, (s, i) => {
    let a = data;
    for (const l of i.trim().split(".")) {
      if (a && typeof a === "object" && l in a) {
        a = a[l];
      } else {
        return "";
      }
    }
    if (a == null) {
      return "";
    }
    return String(a);
  });
}
const QUIET_DAY_PRESETS = [
  {
    id: "0,1,2,3,4,5,6",
    label: "每天",
    value: [0, 1, 2, 3, 4, 5, 6],
  },
  {
    id: "1,2,3,4,5",
    label: "工作日",
    value: [1, 2, 3, 4, 5],
  },
  {
    id: "0,6",
    label: "周末",
    value: [0, 6],
  },
];
const SOURCE_DISPLAY_OPTIONS = [
  {
    value: "name_url",
    label: "名称和网址",
  },
  {
    value: "name",
    label: "只显示名称",
  },
  {
    value: "none",
    label: "不显示",
  },
];
const CHANNEL_CARDS = [
  {
    key: "telegram",
    slot: "telegram",
    label: "Telegram",
    icon: "brand-telegram",
    actionLabel: "配置",
  },
  {
    key: "webhook",
    slot: "webhooks",
    label: "Webhook",
    icon: "webhook",
    actionLabel: "管理",
  },
  {
    key: "email",
    slot: "email",
    label: "邮件",
    icon: "mail",
    actionLabel: "配置",
  },
];
const EMAIL_FIELDS = [
  {
    key: "enabled",
    label: "启用邮件通知",
    kind: "switch",
  },
  {
    key: "host",
    label: "SMTP 主机",
    kind: "text",
    placeholder: "smtp.example.com",
  },
  {
    key: "port",
    label: "端口",
    kind: "number",
    min: 1,
    max: 65535,
    placeholder: "465",
  },
  {
    key: "secure",
    label: "SSL/TLS 安全连接",
    kind: "switch",
  },
  {
    key: "authUser",
    label: "用户名",
    kind: "text",
    autoComplete: "off",
  },
  {
    key: "authPass",
    label: "密码",
    kind: "password",
    autoComplete: "new-password",
    hint: "服务器和账号不变时留空保持原密码",
    placeholder: "••••••",
  },
  {
    key: "fromName",
    label: "发件人名称",
    kind: "text",
  },
  {
    key: "fromAddress",
    label: "发件人邮箱",
    kind: "text",
    required: true,
    placeholder: "noreply@example.com",
  },
  {
    key: "toList",
    label: "收件人（逗号分隔）",
    kind: "text",
    placeholder: "a@example.com,b@example.com",
  },
  {
    key: "ccList",
    label: "抄送（逗号分隔）",
    kind: "text",
  },
  {
    key: "bccList",
    label: "密送（逗号分隔）",
    kind: "text",
  },
  {
    key: "rateLimit",
    label: "每分钟限速（封）",
    kind: "number",
    min: 1,
    max: 600,
  },
];
const WEBHOOK_ADVANCED_FIELDS = [
  [
    {
      key: "method",
      label: "HTTP 方法",
      kind: "select",
      options: [
        {
          value: "POST",
          label: "POST",
        },
        {
          value: "PUT",
          label: "PUT",
        },
      ],
    },
    {
      key: "timeout",
      label: "超时（毫秒，1000–120000）",
      kind: "number",
      min: 1000,
      max: 120000,
    },
  ],
  [
    {
      key: "retryCount",
      label: "失败重试次数",
      kind: "number",
      min: 1,
      max: 10,
    },
  ],
];
const isEmail = (e) => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e);
const splitList = (e) =>
  String(e || "")
    .split(/[,，;；、\s]+/)
    .filter(Boolean);
const isSlotLoaded = (e, n) => {
  if (e.loaded) {
    return e.loaded[n] !== false;
  }
  return true;
};
const slotError = (overview, n) => {
  if (overview.loaded?.[n] === false) {
    return overview.errors?.[n] ?? new Error("配置读取失败");
  }
  return null;
};
function useChannelSlot({ open, slot, overview, fetcher, onSlotLoaded, onHydrate }) {
  const [ready, c] = useState(false);
  const [u, m] = useState(false);
  const b = useRef(overview);
  b.current = overview;
  const p = useRef(onSlotLoaded);
  p.current = onSlotLoaded;
  const g = useRef(onHydrate);
  g.current = onHydrate;
  const r = useQuery(
    async (h) => {
      const S = await fetcher(h);
      if (!h.aborted) {
        g.current?.(S);
        c(true);
        p.current?.(slot, S);
      }
      return S;
    },
    [],
    {
      enabled: open && u,
    },
  );
  useEffect(() => {
    if (!open) {
      c(false);
      m(false);
      return;
    }
    const b_current = b.current;
    if (isSlotLoaded(b_current, slot)) {
      g.current?.(b_current[slot]);
      c(true);
      m(false);
    } else {
      c(false);
      m(true);
    }
  }, [open, slot]);
  return {
    ready,
    loading: u && r.loading,
    error: u ? r.error : null,
    reload: r.reload,
  };
}
function webhookTestError(e) {
  const n = e?.payload;
  const s = n?.data;
  if (s && (s.status || s.reason || s.body)) {
    const a = s.status ? `HTTP ${s.status}` : "";
    const l = s.reason || n?.message || "测试失败";
    const o = typeof s.body === "string" ? s.body.trim().replace(/\s+/g, " ").slice(0, 120) : "";
    return {
      kind: "error",
      message: `${a ? `${a}：` : ""}${l}${o ? ` - ${o}` : ""}`,
    };
  }
  const i = d_1(e, "测试 Webhook", {
    method: "POST",
  });
  return {
    kind: i.kind === "unknown" ? "warning" : "error",
    message: i.message || "测试 Webhook 失败",
  };
}
function webhookFieldErrors(e, draft_presetKey) {
  const s = e?.payload?.fieldErrors;
  if (!s || typeof s !== "object") {
    return null;
  }
  const urlStructure = WEBHOOK_PRESETS[draft_presetKey].urlStructure;
  const a = {};
  for (const [l, o] of Object.entries(s)) {
    if (!(typeof o !== "string" || !o.trim())) {
      switch (l) {
        case "body_template":
          a.bodyTemplate = o;
          break;
        case "url":
          a[urlStructure.type === "custom" ? "url" : urlStructure.type === "full" ? "key" : "baseUrl"] = o;
          break;
        default:
          a[l] = o;
      }
    }
  }
  if (Object.keys(a).length > 0) {
    return a;
  }
  return null;
}
function ChannelPicker({ selected, availability, problems, disableUnavailable = false, onToggle }) {
  return (
    <div className="flex flex-wrap gap-2">
      {CHANNEL_KEYS.map((a) => {
        const l = availability ? availability[a] : true;
        const checked = selected.includes(a);
        const disabled = disableUnavailable && !l && !checked;
        return (
          <span
            className="inline-flex"
            data-tooltip={
              l
                ? undefined
                : problems?.[a] === "未启用"
                  ? `${CHANNEL_LABELS[a]}已填好，还没打开「启用」`
                  : `请先在通知渠道中配置${CHANNEL_LABELS[a]}`
            }
            key={a}
          >
            <Checkbox
              className={l ? "notif-check-chip" : "notif-check-chip notif-check-chip--unavailable"}
              checked={checked}
              disabled={disabled}
              onChange={() => onToggle(a)}
              label={
                <>
                  <span>{CHANNEL_LABELS[a]}</span>
                  {l ? null : <span className="notif-chip-note">{problems?.[a] || "未配置"}</span>}
                </>
              }
            />
          </span>
        );
      })}
    </div>
  );
}
function ChannelsPanel({
  overview,
  overviewLoading = false,
  incidents,
  incidentsLoading = false,
  onOpenDrawer,
  onReload,
}) {
  const [l, o] = useState(null);
  const c = useRef(null);
  const u = useRef(true);
  useEffect(() => {
    u.current = true;
    return () => {
      u.current = false;
    };
  }, []);
  const m = async (key) => {
    if (!c.current) {
      c.current = key;
      o(key);
      try {
        if (key === "email") {
          await runWithToast(() => testEmail(), {
            action: "发送测试邮件",
            successMessage: "测试邮件已发送",
          });
        } else if (key === "telegram") {
          await runWithToast(() => testTelegram(), {
            action: "发送 Telegram 测试",
            successMessage: "测试消息已发送",
          });
        }
      } finally {
        c.current = null;
        if (u.current) {
          o(null);
        }
      }
    }
  };
  const b = new Set(overview.policy.defaultChannels || []);
  const p = new Map((incidents?.channels || []).map((k) => [k.channel, k]));
  const g = incidents?.range === "24h" ? "近 24 小时" : incidents?.range === "30d" ? "近 30 天" : "近 7 天";
  const r = useMemo(() => {
    if (!incidents) {
      return "";
    }
    const { alerts, firing, failedDeliveries } = incidents.summary;
    const O = incidents.channels
      .filter((X) => X.failed > 0)
      .sort((X, se) => se.failed - X.failed)
      .map((X) => `${CHANNEL_LABELS[X.channel] || X.channel} ${X.failed} 次`)
      .join("、");
    const $ =
      alerts === 0
        ? "无告警"
        : `${alerts} 次告警，${firing > 0 ? `${firing} 次告警尚未解除` : "目前没有仍在告警的"}`;
    const F = incidents.channels.reduce((acc, channel) => acc + channel.success, 0);
    const G = incidents.channels.reduce((acc, channel) => acc + channel.skipped + channel.pending, 0);
    const ae =
      failedDeliveries > 0
        ? `通知发送失败 ${failedDeliveries} 次${O ? `（${O}）` : ""}`
        : incidents.channels.length
          ? G > 0
            ? `通知送达 ${F} 次，另有 ${G} 次跳过、暂存或待发`
            : "通知全部送达"
          : "无通知发送";
    return `${g}：${$}；${ae}`;
  }, [incidents, g]);
  const h = (key, slot) => {
    if (!isSlotLoaded(overview, slot) && slotError(overview, slot)) {
      return {
        text: "读取失败",
        tone: "danger",
      };
    }
    if (channelAvailability(overview)[key]) {
      return {
        text:
          key === "webhook" ? `${overview.webhooks.filter((O) => O.enabled).length} 个端点` : "已启用",
        tone: "success",
      };
    }
    if (channelFilled(overview)[key]) {
      return {
        text: "已填好，未启用",
        tone: "warning",
      };
    }
    return {
      text: "未配置",
      tone: "neutral",
    };
  };
  const S = !!(incidentsLoading && !incidents);
  const C = !!overviewLoading && CHANNEL_CARDS.some((k) => !isSlotLoaded(overview, k.slot));
  const noChannel =
    CHANNEL_CARDS.every((k) => isSlotLoaded(overview, k.slot)) &&
    !Object.values(channelAvailability(overview)).some(Boolean);
  const U = useEmerge(C);
  const _ = useEmerge(S);
  return (
    <Card
      title="通知渠道"
      subtitle={
        S ? (
          <span className="ds-skel-inline notif-overview-subtitle-skel" aria-hidden="true" />
        ) : r ? (
          <span className={_ ? "ds-value-emerge" : undefined}>{r}</span>
        ) : undefined
      }
      actions={
        <>
          {onReload && CHANNEL_CARDS.some((k) => slotError(overview, k.slot)) ? (
            <Button size="sm" icon="retry" loading={!!overviewLoading} onClick={onReload}>
              重试
            </Button>
          ) : null}
          <Button size="sm" icon="settings" onClick={() => onOpenDrawer("policy")}>
            通知设置
          </Button>
        </>
      }
    >
      {noChannel ? (
        <Banner tone="warning" className="mb-3">
          {Object.values(channelFilled(overview)).some(Boolean)
            ? "渠道已填好，但没有启用，告警发不出去。点「配置」打开启用开关并保存"
            : "还没有通知渠道，告警发不出去。任选一个渠道配好即可"}
        </Banner>
      ) : null}
      <div className="notif-channels-grid" role="list" aria-label="通知渠道">
        {CHANNEL_CARDS.map((k) => {
          const L = !!overviewLoading && !isSlotLoaded(overview, k.slot);
          const M = h(k.key, k.slot);
          const O = p.get(k.key);
          const $ = O ? O.success + O.failed : 0;
          const F = $ > 0 ? Math.floor((O.success / $) * 100) : null;
          const G = F === null ? undefined : F < 70 ? "danger" : F < 95 ? "warning" : undefined;
          const ae = O?.topReason ? SKIP_REASONS[O.topReason] || O.topReason : "";
          const X = $
            ? O.failed > 0
              ? `失败 ${O.failed} 次`
              : `送达 ${O.success} 次`
            : O?.skipped
              ? `跳过 ${O.skipped} 次`
              : `${g}未发送`;
          return (
            <div
              className="notif-channel-tile"
              role="listitem"
              data-notif-channel={k.key}
              aria-busy={L || S ? "true" : undefined}
              key={k.key}
            >
              <div className="notif-channel-tile-head">
                <span className="inline-flex items-center gap-1.5 min-w-0 notif-rule-name">
                  <I_2 name={k.icon} size="sm" tone="muted" />
                  <span>{k.label}</span>
                  {!L && b.has(k.key) ? (
                    <Badge tone="accent" className={U ? "ds-value-emerge" : undefined}>
                      默认
                    </Badge>
                  ) : null}
                </span>
                {S ? (
                  <span className="ds-skel-inline notif-channel-rate-skel" aria-hidden="true" />
                ) : (
                  <span
                    className={`notif-channel-rate${_ ? " ds-value-emerge" : ""}`}
                    data-tone={G}
                    data-tooltip={`${g}送达率`}
                  >
                    {F === null ? "—" : `${F}%`}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {L ? (
                    <span
                      className="ds-skel-inline notif-channel-badge-skel"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                  ) : (
                    <Badge tone={M.tone} dot className={U ? "ds-value-emerge" : undefined}>
                      {M.text}
                    </Badge>
                  )}
                  {S ? (
                    <span className="ds-skel-inline notif-channel-note-skel" aria-hidden="true" />
                  ) : (
                    <span
                      className={`notif-muted-text${_ ? " ds-value-emerge" : ""}`}
                      data-tone={O?.failed ? "danger" : undefined}
                      data-tooltip={ae ? `主要原因：${ae}` : undefined}
                    >
                      {X}
                    </span>
                  )}
                </div>
                <div className="inline-flex items-center gap-1.5 shrink-0">
                  <Button size="sm" data-open-channel-drawer={k.key} onClick={() => onOpenDrawer(k.key)}>
                    {k.actionLabel}
                  </Button>
                  {(k.key === "email" || k.key === "telegram") && overview.availability[k.key] ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={l === k.key}
                      disabled={l !== null}
                      data-quick-test-channel={k.key}
                      aria-label={`测试${k.label}通知`}
                      onClick={() => void m(k.key)}
                    >
                      测试
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {incidents?.truncated ? (
        <Banner tone="info" className="mt-3">
          当前时段记录超过 2000 条，列表只显示最近 2000 条
        </Banner>
      ) : null}
    </Card>
  );
}
const EMPTY_POLICY = {
  defaultChannels: [],
  dndEnabled: false,
  dndStart: "23:00",
  dndEnd: "08:00",
  dndDays: [0, 1, 2, 3, 4, 5, 6],
  sourceDisplay: "name_url",
};
function policyToDraft(e) {
  const n = e.doNotDisturb || {};
  return {
    defaultChannels: Array.isArray(e.defaultChannels) ? e.defaultChannels : [],
    dndEnabled: !!n.enabled,
    dndStart: n.start || "23:00",
    dndEnd: n.end || "08:00",
    dndDays: Array.isArray(n.days) && n.days.length ? n.days : [0, 1, 2, 3, 4, 5, 6],
    sourceDisplay: e.sourceDisplay === "name" || e.sourceDisplay === "none" ? e.sourceDisplay : "name_url",
  };
}
function PolicyDrawer({ open, overview, sourceSite, onClose, onSaved, onSlotLoaded, onDirtyChange }) {
  const { draft, isDirty, setField, reset } = useDraft(EMPTY_POLICY, {
    active: open,
    isEqual: (_, A) => JSON.stringify(_) === JSON.stringify(A),
  });
  const p = useAsyncAction();
  const g = useChannelSlot({
    open,
    slot: "policy",
    overview,
    fetcher: fetchPolicy,
    onSlotLoaded,
    onHydrate: (_) => reset(policyToDraft(_ || {})),
  });
  const r = useQuery(fetchMessageCatalog, [], {
    enabled: open && sourceSite === undefined,
  });
  useEffect(() => {
    onDirtyChange?.(open && g.ready && isDirty);
    return () => onDirtyChange?.(false);
  }, [open, g.ready, isDirty, onDirtyChange]);
  const h = async () => {
    if (!g.ready || g.loading || g.error) {
      return;
    }
    const _ = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (draft.dndEnabled && (!_.test(draft.dndStart) || !_.test(draft.dndEnd))) {
      n_2("免打扰时间格式需为 HH:MM", "warning");
      return;
    }
    if (draft.dndEnabled && draft.dndStart === draft.dndEnd) {
      n_2("免打扰的开始和结束时间不能相同", "warning");
      return;
    }
    const A = await p.run(
      async () => {
        const k = await fetchPolicy();
        return savePolicy({
          ...k,
          defaultChannels: draft.defaultChannels,
          sourceDisplay: draft.sourceDisplay,
          doNotDisturb: {
            enabled: draft.dndEnabled,
            start: draft.dndStart,
            end: draft.dndEnd,
            days: draft.dndDays,
          },
        });
      },
      {
        action: "保存通知设置",
        successMessage: "通知设置已保存",
      },
    );
    if (A.ok) {
      reset(policyToDraft(A.value));
      onSaved(A.value);
      onClose();
    }
  };
  const S = sourceSite !== undefined ? sourceSite : (r.data?.sourceSite ?? null);
  const C =
    draft.sourceDisplay === "none"
      ? "（不附带来源行）"
      : !S?.name || !S?.url
        ? "未填写站点名称和网址，可在「系统设置 → 常规设置」填写"
        : draft.sourceDisplay === "name"
          ? `来源：${S.name}`
          : `来源：${S.name} (${S.url})`;
  const U = [...draft.dndDays].sort((_, A) => _ - A).join(",");
  return (
    <Drawer
      open={open}
      title="通知设置"
      size="normal"
      busy={p.busy}
      dirty={open && g.ready && isDirty}
      discardTitle="未保存更改"
      discardMessage="关闭后本次修改不会保存。"
      onClose={onClose}
      footer={
        <FormDrawerFooter
          submitLabel="保存策略"
          busy={p.busy}
          submitDisabled={!g.ready || g.loading || !!g.error}
          onCancel={onClose}
          onSubmit={() => void h()}
        />
      }
    >
      {g.loading ? (
        <CA_2 count={4} />
      ) : g.error ? (
        <R_2 error={g.error} fallbackTitle="通知设置读取失败" onRetry={() => void g.reload()} />
      ) : (
        <div className="admin-form-stack">
          <FormField
            label="默认发到"
            hint={draft.defaultChannels.length === 0 ? "未选渠道时，跟随默认的规则不会发送" : undefined}
          >
            <ChannelPicker
              selected={draft.defaultChannels}
              availability={overview.availability}
              problems={channelProblems(overview)}
              onToggle={(_) =>
                setField(
                  "defaultChannels",
                  draft.defaultChannels.includes(_)
                    ? draft.defaultChannels.filter((A) => A !== _)
                    : [...draft.defaultChannels, _],
                )
              }
            />
          </FormField>
          <FormField
            label="免打扰时段"
            layout="inline"
            hint="期间告警暂存，结束汇总发一条；掉线与安全提醒照常"
          >
            <Switch
              checked={draft.dndEnabled}
              onChange={(_) => setField("dndEnabled", _)}
              label="启用免打扰时段"
            />
          </FormField>
          <div className="notif-box" data-disabled={draft.dndEnabled ? undefined : "true"}>
            <div className="admin-form-grid">
              <FormField label="开始时间（UTC+8）" htmlFor="notif-dnd-start">
                <TimeInput
                  id="notif-dnd-start"
                  ariaLabel="免打扰开始时间"
                  value={draft.dndStart}
                  disabled={!draft.dndEnabled}
                  onChange={(_) => setField("dndStart", _)}
                />
              </FormField>
              <FormField label="结束时间（UTC+8）" htmlFor="notif-dnd-end">
                <TimeInput
                  id="notif-dnd-end"
                  ariaLabel="免打扰结束时间"
                  value={draft.dndEnd}
                  disabled={!draft.dndEnabled}
                  onChange={(_) => setField("dndEnd", _)}
                />
              </FormField>
            </div>
            <SegmentedControl
              role="group"
              ariaLabel="免打扰生效日"
              value={U}
              options={QUIET_DAY_PRESETS.map((_) => ({
                value: _.id,
                label: _.label,
                disabled: !draft.dndEnabled,
              }))}
              onChange={(_) => {
                const A = QUIET_DAY_PRESETS.find((k) => k.id === _);
                if (A) {
                  setField("dndDays", [...A.value]);
                }
              }}
            />
            <span className="notif-muted-text">
              {draft.dndEnabled ? "按 UTC+8，跨午夜的时段算开始那天" : "需先开启免打扰时段"}
            </span>
          </div>
          <FormField label="消息末尾显示来源">
            <SegmentedControl
              role="group"
              ariaLabel="末尾显示来源"
              value={draft.sourceDisplay}
              options={SOURCE_DISPLAY_OPTIONS}
              onChange={(_) => setField("sourceDisplay", _)}
            />
          </FormField>
          <div className="notif-box">
            <div className="notif-section-label">消息末尾预览</div>
            <div className="notif-rule-cond-primary">节点「示例节点」已恢复在线（离线 2 分钟）</div>
            <div className="notif-muted-text admin-mono">{C}</div>
          </div>
        </div>
      )}
    </Drawer>
  );
}
const EMPTY_TELEGRAM = {
  enabled: false,
  token: "",
  chatIds: "",
  mode: "polling",
  baseApiUrl: "https://api.telegram.org",
};
function telegramToDraft(e) {
  return {
    enabled: !!e.enabled,
    token: "",
    chatIds: (e.chatIds || []).join(","),
    mode: e.webhook ? "webhook" : "polling",
    baseApiUrl: e.baseApiUrl || "https://api.telegram.org",
  };
}
function TelegramDrawer({ open, overview, onClose, onSaved, onSlotLoaded, onDirtyChange }) {
  const { draft, isDirty, setField, reset } = useDraft(EMPTY_TELEGRAM, {
    active: open,
  });
  const [b, p] = useState(null);
  const g = useAsyncAction();
  const r = useAsyncAction();
  const h = useChannelSlot({
    open,
    slot: "telegram",
    overview,
    fetcher: fetchTelegramConfig,
    onSlotLoaded,
    onHydrate: (F) => {
      p(F || {});
      reset(telegramToDraft(F || {}));
    },
  });
  useEffect(() => {
    if (!open) {
      p(null);
    }
  }, [open]);
  useEffect(() => {
    onDirtyChange?.(open && h.ready && isDirty);
    return () => onDirtyChange?.(false);
  }, [open, h.ready, isDirty, onDirtyChange]);
  const S = b || overview.telegram;
  const C = !!(S.hasToken || S.token);
  const baseApiUrl = draft.baseApiUrl.trim() || EMPTY_TELEGRAM.baseApiUrl;
  const _ = baseApiUrl !== (S.baseApiUrl?.trim() || EMPTY_TELEGRAM.baseApiUrl);
  const A = C && !_;
  const k = useMemo(
    () => [
      {
        key: "enabled",
        label: "启用 Telegram 通知",
        kind: "switch",
        hint: draft.enabled ? undefined : TEST_ONLY_HINT,
      },
      {
        key: "token",
        label: "Bot Token",
        kind: "password",
        autoComplete: "new-password",
        mono: true,
        hint: A ? "已配置，留空保持原值" : C ? "更改 API 基础地址后，请重新填写 Bot Token" : undefined,
        placeholder: A ? "••••••（留空不修改）" : "输入 Bot Token",
      },
      {
        key: "chatIds",
        label: "Chat ID（多个用逗号分隔）",
        kind: "text",
        mono: true,
        hint: "登录、授权等安全通知只发私聊，不发群和频道",
        placeholder: "123456789,-100987654",
      },
      {
        key: "baseApiUrl",
        label: "API 基础地址",
        kind: "text",
        mono: true,
        hint: "默认使用官方 API。可填写反向代理地址，如 https://tg.example.com",
        placeholder: "https://api.telegram.org",
      },
    ],
    [C, A, draft.enabled],
  );
  const L = async () => {
    if (!h.ready || h.loading || h.error) {
      return false;
    }
    if (C && _ && !draft.token.trim()) {
      n_2("更改 API 基础地址后，请重新填写 Bot Token", "warning");
      return false;
    }
    const F = {
      enabled: draft.enabled,
      chatIds: splitList(draft.chatIds),
      webhook: false,
      baseApiUrl,
    };
    if (draft.token.trim()) {
      F.token = draft.token.trim();
    } else if (A) {
      F.keepToken = true;
    }
    const G = await g.run(() => saveTelegramConfig(F), {
      action: "保存 Telegram 设置",
      successMessage: "Telegram 设置已保存",
    });
    if (G.ok) {
      codeWarning(G.value);
      p((ae) => ({
        ...(ae || {}),
        enabled: draft.enabled,
        hasToken: C || !!draft.token.trim(),
        chatIds: splitList(draft.chatIds),
        webhook: false,
        baseApiUrl,
      }));
      reset({
        ...draft,
        token: "",
      });
      onSaved();
      return true;
    }
    return false;
  };
  const M = async () => {
    if (!(!h.ready || h.loading || h.error || (isDirty && !(await L())))) {
      const { ok } = await r.run(() => testTelegram(splitList(draft.chatIds)), {
        action: "发送测试通知",
        successMessage: draft.enabled ? "测试通知已发送" : undefined,
      });
      if (ok && !draft.enabled) {
        n_2("测试通知已发送，但「启用 Telegram 通知」没打开，告警还不会发", "warning");
      }
    }
  };
  const O = g.busy || r.busy;
  const $ = !h.ready || h.loading || !!h.error;
  return (
    <Drawer
      open={open}
      title="Telegram 通知设置"
      size="normal"
      busy={O}
      dirty={open && h.ready && isDirty}
      discardTitle="未保存更改"
      discardMessage="关闭后本次修改不会保存。"
      onClose={onClose}
      footer={
        <FormDrawerFooter
          extra={
            <Button icon="send" disabled={O || $} onClick={() => void M()}>
              发送测试
            </Button>
          }
          submitLabel="保存设置"
          busy={g.busy}
          submitDisabled={r.busy || $}
          onCancel={onClose}
          onSubmit={async () => {
            if (await L()) {
              onClose();
            }
          }}
        />
      }
    >
      {h.loading ? (
        <CA_2 count={4} />
      ) : h.error ? (
        <R_2 error={h.error} fallbackTitle="Telegram 配置读取失败" onRetry={() => void h.reload()} />
      ) : (
        <div className="admin-form-stack">
          <FormFields
            idPrefix="notif-tg"
            fields={k}
            values={draft}
            disabled={O}
            onChange={(F, G) => setField(F, G)}
          />
        </div>
      )}
    </Drawer>
  );
}
const EMPTY_EMAIL = {
  enabled: false,
  host: "",
  port: "465",
  secure: true,
  authUser: "",
  authPass: "",
  fromName: "",
  fromAddress: "",
  toList: "",
  ccList: "",
  bccList: "",
  rateLimit: "60",
};
function emailToDraft(e) {
  return {
    enabled: !!e.enabled,
    host: e.host || "",
    port: e.port ? String(e.port) : "",
    secure: !!e.secure,
    authUser: e.auth_user || "",
    authPass: "",
    fromName: e.from_name || "",
    fromAddress: e.from_address || "",
    toList: (e.default_to || []).join(","),
    ccList: (e.default_cc || []).join(","),
    bccList: (e.default_bcc || []).join(","),
    rateLimit: String(e.rate_limit_per_min || 60),
  };
}
function EmailDrawer({ open, overview, onClose, onSaved, onSlotLoaded, onDirtyChange }) {
  const { draft, isDirty, setField, reset } = useDraft(EMPTY_EMAIL, {
    active: open,
  });
  const [errors, p] = useState({});
  const g = useAsyncAction();
  const r = useAsyncAction();
  const h = useChannelSlot({
    open,
    slot: "email",
    overview,
    fetcher: fetchEmailConfig,
    onSlotLoaded,
    onHydrate: (k) => {
      reset(emailToDraft(k || {}));
      p({});
    },
  });
  useEffect(() => {
    onDirtyChange?.(open && h.ready && isDirty);
    return () => onDirtyChange?.(false);
  }, [open, h.ready, isDirty, onDirtyChange]);
  const S = () => {
    const k = {};
    if (!isEmail(draft.fromAddress.trim())) {
      k.fromAddress = "发件人邮箱格式无效";
    }
    for (const [L, M] of [
      ["toList", "收件人"],
      ["ccList", "抄送"],
      ["bccList", "密送"],
    ]) {
      const O = splitList(draft[L]).find(($) => !isEmail($));
      if (O) {
        k[L] = `${M}格式无效：${O}`;
      }
    }
    return k;
  };
  const C = async () => {
    if (!h.ready || h.loading || h.error) {
      return false;
    }
    const k = S();
    p(k);
    if (Object.keys(k).length > 0) {
      n_2("修正邮箱格式后再保存", "error");
      return false;
    }
    const L = await g.run(
      () =>
        saveEmailConfig({
          enabled: draft.enabled,
          host: draft.host.trim(),
          port: Number.parseInt(draft.port || "0", 10) || null,
          secure: draft.secure,
          auth_user: draft.authUser.trim(),
          auth_pass: draft.authPass.trim(),
          from_name: draft.fromName.trim(),
          from_address: draft.fromAddress.trim(),
          default_to: splitList(draft.toList),
          default_cc: splitList(draft.ccList),
          default_bcc: splitList(draft.bccList),
          rate_limit_per_min: Number.parseInt(draft.rateLimit || "60", 10) || 60,
        }),
      {
        action: "保存邮件设置",
        successMessage: "邮件设置已保存",
      },
    );
    if (L.ok) {
      codeWarning(L.value);
      reset({
        ...draft,
        authPass: "",
      });
      onSaved();
      return true;
    }
    return false;
  };
  const U = async () => {
    if (!(!h.ready || h.loading || h.error || (isDirty && !(await C())))) {
      const { ok } = await r.run(() => testEmail(), {
        action: "发送测试邮件",
        successMessage: draft.enabled ? "测试邮件已发送" : undefined,
      });
      if (ok && !draft.enabled) {
        n_2("测试邮件已发送，但「启用邮件通知」没打开，告警还不会发", "warning");
      }
    }
  };
  const _ = g.busy || r.busy;
  const A = !h.ready || h.loading || !!h.error;
  return (
    <Drawer
      open={open}
      title="邮件通知设置"
      size="normal"
      busy={_}
      dirty={open && h.ready && isDirty}
      discardTitle="未保存更改"
      discardMessage="关闭后本次修改不会保存。"
      onClose={onClose}
      footer={
        <FormDrawerFooter
          extra={
            <Button icon="send" disabled={_ || A} onClick={() => void U()}>
              发送测试
            </Button>
          }
          submitLabel="保存设置"
          busy={g.busy}
          submitDisabled={r.busy || A}
          onCancel={onClose}
          onSubmit={async () => {
            if (await C()) {
              onClose();
            }
          }}
        />
      }
    >
      {h.loading ? (
        <CA_2 count={5} />
      ) : h.error ? (
        <R_2 error={h.error} fallbackTitle="邮件配置读取失败" onRetry={() => void h.reload()} />
      ) : (
        <FormFields
          idPrefix="notif-email"
          fields={EMAIL_FIELDS.map((k) =>
            k.key === "enabled" && !draft.enabled ? { ...k, hint: TEST_ONLY_HINT } : k,
          )}
          values={draft}
          errors={errors}
          disabled={_}
          onChange={(k, L) => setField(k, L)}
        />
      )}
    </Drawer>
  );
}
const EMPTY_WEBHOOK = newWebhookDraft("generic");
function WebhookDrawer({ open, overview, siteName, onClose, onSaved, onSlotLoaded, onDirtyChange }) {
  const [o, c] = useState(false);
  const { draft, isDirty, patch, setDraft, reset } = useDraft(EMPTY_WEBHOOK, {
    active: open && o,
  });
  const [r, h] = useState(false);
  const [S, C] = useState(false);
  const [U, _] = useState(false);
  const [A, k] = useState({});
  const [L, M] = useState("title");
  const [O, $] = useState("message");
  const [F, onChange] = useState("simple");
  const [ae, X] = useState(null);
  const [se, Te] = useState(null);
  const [fe, ce] = useState(null);
  const Ee = useAsyncAction();
  const Me = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const Ie = useChannelSlot({
    open,
    slot: "webhooks",
    overview,
    fetcher: fetchWebhooks,
    onSlotLoaded,
  });
  const ne = useQuery((T) => fetchWebhook(fe, T), [fe], {
    enabled: open && !!fe,
  });
  const R = useMemo(() => sampleTemplateData(siteName), [siteName]);
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);
  useEffect(() => {
    if (!open) {
      ce(null);
      c(false);
      k({});
      X(null);
    }
  }, [open]);
  const Ne = (T, Q = true) => {
    c(true);
    if (Q) {
      reset(T);
    } else {
      setDraft(T);
    }
    h(false);
    C(false);
    _(false);
    k({});
    X(null);
  };
  useEffect(() => {
    if (fe) {
      if (ne.data && ne.data.id === fe) {
        Ne(webhookToDraft(ne.data));
        ce(null);
      } else if (ne.error) {
        n_2(readErrorMessage(ne.error, "Webhook 配置"), "error");
        ce(null);
      }
    }
  }, [fe, ne.data, ne.error]);
  const onCancel = () => {
    c(false);
    reset(EMPTY_WEBHOOK);
  };
  const Re = (T, Q) => {
    try {
      patch({
        [T]: JSON.stringify(JSON.parse(draft[T] || "{}"), null, 2),
      });
    } catch {
      n_2(Q, "warning");
    }
  };
  const Ce = (requireName) => {
    const Q = validateWebhookDraft(draft, {
      requireName,
    });
    if (Q.ok) {
      k({});
      return Q.payload;
    }
    k(Q.errors);
    n_2(Object.values(Q.errors)[0] || "检查表单项", "error");
    return null;
  };
  const De = async (T, Q) => {
    Te(T);
    try {
      await Q();
    } finally {
      Te(null);
    }
  };
  const me = () => Ne(newWebhookDraft("generic"));
  const be = (T) => ce(T.id);
  const ie = (T) =>
    De(T.id, async () => {
      try {
        const Q = await testWebhook({
          webhook_id: T.id,
        });
        webhookTested(Q.status, T.enabled);
      } catch (error) {
        const re = webhookTestError(error);
        n_2(re.message, re.kind);
      }
    });
  const Le = async (T) => {
    if (
      await confirm({
        title: "删除 Webhook",
        message: `删除「${T.name}」后无法恢复，关联规则将不再推送至该端点（${maskWebhookUrl(T.masked_url)}）。`,
        confirmLabel: "确认删除",
        tone: "danger",
      })
    ) {
      await De(T.id, async () => {
        if (
          (
            await runWithToast(() => deleteWebhook(T.id), {
              action: "删除 Webhook",
              method: "DELETE",
              successMessage: "Webhook 已删除",
            })
          ).ok
        ) {
          onSaved();
        }
      });
    }
  };
  const H = async (T) => {
    if (
      !o ||
      T === draft.presetKey ||
      !(await confirm({
        title: "切换服务预设",
        message: `切换到「${WEBHOOK_PRESETS[T]?.name || T}」将替换当前的地址/密钥、请求头与消息体模板，原有启用状态保持不变。若只需还原当前预设模板，可在高级配置中使用「重置模板」。`,
        confirmLabel: "切换预设",
        tone: "danger",
      }))
    ) {
      return;
    }
    const re = newWebhookDraft(T, draft.name, draft.id);
    Ne(
      {
        ...re,
        enabled: draft.enabled,
        timeout: draft.timeout,
        ...(draft.retryCount !== undefined
          ? {
              retryCount: draft.retryCount,
            }
          : {}),
        ...(draft.rateLimit !== undefined
          ? {
              rateLimit: draft.rateLimit,
            }
          : {}),
      },
      false,
    );
  };
  const $e = async () => {
    const T = WEBHOOK_PRESETS[draft.presetKey];
    if (
      !T ||
      !(await confirm({
        title: "重置预设模板",
        message: `将「${T.name}」的请求头和消息体模板恢复为预设默认，地址与密钥保持不变。`,
        confirmLabel: "重置模板",
        tone: "danger",
      }))
    ) {
      return;
    }
    const re = newWebhookDraft(draft.presetKey, draft.name, draft.id);
    patch({
      method: re.method,
      headers: re.headers,
      bodyTemplate: re.bodyTemplate,
    });
    k(({ headers, bodyTemplate, ...rest }) => rest);
    X(null);
    n_2("已恢复预设请求头与消息体模板", "success");
  };
  const Ae = async () => {
    const T = Ce(true);
    if (!T) {
      return;
    }
    const draft_presetKey = draft.presetKey;
    if (
      (
        await Ee.run(() => saveWebhook(T), {
          action: "保存 Webhook",
          successMessage: "Webhook 已保存",
          onError: (ye) => {
            const w = webhookFieldErrors(ye, draft_presetKey);
            if (w) {
              k(w);
            }
          },
        })
      ).ok
    ) {
      onCancel();
      onSaved();
    }
  };
  const tt = async () => {
    const T = Ce(false);
    if (!T) {
      return;
    }
    const draft_presetKey = draft.presetKey;
    const re = R.find((w) => w.key === F) || R[0];
    const ye = await Me.run(
      () =>
        testWebhook({
          ...T,
          test_data: re.data,
        }),
      {
        action: "测试 Webhook",
        silentError: true,
        onError: (w) => {
          const P = webhookFieldErrors(w, draft_presetKey);
          if (P) {
            k(P);
          }
          const B = webhookTestError(w);
          n_2(B.message, B.kind);
        },
      },
    );
    if (ye.ok) {
      webhookTested(ye.value.status, draft.enabled);
    }
  };
  const ue = o ? WEBHOOK_PRESETS[draft.presetKey] : null;
  const Qe = o ? buildWebhookUrl(draft, !U) : null;
  const Pe = Ee.busy || Me.busy;
  return (
    <>
      <Drawer
        open={open}
        title="Webhook 端点管理"
        size="wide"
        busy={Pe}
        dirty={isDirty}
        discardTitle="未保存更改"
        discardMessage="关闭后本次修改不会保存。"
        onClose={onClose}
        footer={
          o ? (
            <FormDrawerFooter
              extra={
                <Button icon="send" disabled={Pe} onClick={() => void tt()}>
                  发送测试
                </Button>
              }
              cancelLabel="返回列表"
              submitLabel="保存端点"
              busy={Ee.busy}
              submitDisabled={Me.busy}
              onCancel={onCancel}
              onSubmit={() => void Ae()}
            />
          ) : undefined
        }
      >
        {o ? (
          <div className="admin-form-stack">
            <FormField label="服务预设">
              <div className="notif-preset-grid" role="group" aria-label="Webhook 服务预设">
                {WEBHOOK_PRESET_KEYS.map((T) => (
                  <button
                    type="button"
                    className="ds-button notif-preset-item w-full"
                    data-size="sm"
                    aria-pressed={draft.presetKey === T}
                    onClick={() => void H(T)}
                    key={T}
                  >
                    {WEBHOOK_PRESETS[T].shortLabel}
                  </button>
                ))}
              </div>
            </FormField>
            <FormField label="名称" htmlFor="notif-wh-name" required error={A.name}>
              <Input
                id="notif-wh-name"
                value={draft.name}
                placeholder={`例：${ue?.shortLabel || "Webhook"}通知`}
                onChange={(T) =>
                  patch({
                    name: T.target.value,
                  })
                }
              />
            </FormField>
            {ue && (ue.urlStructure.type === "path" || ue.urlStructure.type === "query") ? (
              <>
                <FormField
                  label="Base URL"
                  htmlFor="notif-wh-base-url"
                  error={A.baseUrl}
                  labelAction={
                    <Button size="sm" variant="ghost" onClick={() => h((T) => !T)}>
                      {r ? "锁定" : "修改"}
                    </Button>
                  }
                >
                  <Input
                    id="notif-wh-base-url"
                    mono
                    value={draft.baseUrl}
                    readOnly={!r}
                    onChange={(T) =>
                      patch({
                        baseUrl: T.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField
                  label={ue.urlStructure.keyLabel}
                  htmlFor="notif-wh-key"
                  required
                  hint={draft.presetKey === "dingtalk" && siteName ? `${ue.help}「${siteName}」` : ue.help}
                  error={A.key}
                  labelAction={
                    <Button size="sm" variant="ghost" onClick={() => C((T) => !T)}>
                      {S ? "隐藏" : "显示"}
                    </Button>
                  }
                >
                  <Input
                    id="notif-wh-key"
                    type={S ? "text" : "password"}
                    autoComplete="new-password"
                    mono
                    value={draft.key}
                    onChange={(T) => {
                      const value = T.target.value;
                      const re = extractPresetKey(value, draft.presetKey);
                      if (re) {
                        patch({
                          baseUrl: re.baseUrl,
                          key: re.key,
                        });
                        if (ue.urlStructure.baseUrl && re.baseUrl !== ue.urlStructure.baseUrl) {
                          h(true);
                        }
                        n_2("已自动拆分 Base URL 与密钥", "success");
                        return;
                      }
                      patch({
                        key: value,
                      });
                    }}
                  />
                </FormField>
                {Qe?.ok ? (
                  <FormField
                    label="地址预览"
                    labelAction={
                      <Button size="sm" variant="ghost" onClick={() => _((T) => !T)}>
                        {U ? "脱敏显示" : "显示完整地址"}
                      </Button>
                    }
                  >
                    <div className="notif-code-line">{Qe.url}</div>
                  </FormField>
                ) : null}
              </>
            ) : ue?.urlStructure.type === "full" ? (
              <FormField
                label={ue.urlStructure.keyLabel}
                htmlFor="notif-wh-full-url"
                required
                hint={ue.help}
                error={A.key}
                labelAction={
                  <Button size="sm" variant="ghost" onClick={() => C((T) => !T)}>
                    {S ? "隐藏" : "显示"}
                  </Button>
                }
              >
                <Input
                  id="notif-wh-full-url"
                  type={S ? "text" : "password"}
                  autoComplete="new-password"
                  mono
                  value={draft.key}
                  placeholder="https://hooks.slack.com/services/..."
                  onChange={(T) =>
                    patch({
                      key: T.target.value,
                    })
                  }
                />
              </FormField>
            ) : (
              <FormField label="Webhook 地址" htmlFor="notif-wh-url" required hint={ue?.help} error={A.url}>
                <Input
                  id="notif-wh-url"
                  mono
                  value={draft.url}
                  placeholder="https://example.com/webhook"
                  onChange={(T) =>
                    patch({
                      url: T.target.value,
                    })
                  }
                />
              </FormField>
            )}
            {draft.presetKey === "dingtalk" && !/\{\{\s*site\.name\s*\}\}/.test(draft.bodyTemplate) ? (
              <Banner tone="warning">
                {`正文里没有站点名称：钉钉的安全设置用「自定义关键词」时，测试能收到，真正的告警会被钉钉拒收。在「高级配置」的消息体模板里加上 {{site.name}}（或点「重置模板」），关键词填站点名称${siteName ? `「${siteName}」` : ""}`}
              </Banner>
            ) : null}
            <FormField label="启用此端点" layout="inline" hint={draft.enabled ? undefined : TEST_ONLY_HINT}>
              <Switch
                checked={draft.enabled}
                onChange={(T) =>
                  patch({
                    enabled: T,
                  })
                }
                label="启用此端点"
              />
            </FormField>
            <details className="notif-details">
              <summary className="notif-details-summary">高级配置（HTTP 方法、重试次数、请求头、消息体模板）</summary>
              <div className="notif-details-body">
                <FormFields
                  idPrefix="notif-wh"
                  fields={WEBHOOK_ADVANCED_FIELDS}
                  values={{
                    method: draft.method,
                    timeout: draft.timeout,
                    retryCount: draft.retryCount === "" ? "" : draft.retryCount || 2,
                  }}
                  errors={A}
                  onChange={(T, Q) =>
                    patch(
                      T === "method"
                        ? {
                            method: Q === "PUT" ? "PUT" : "POST",
                          }
                        : T === "retryCount"
                          ? {
                              retryCount: Q === "" ? "" : Number(Q) || 0,
                            }
                          : {
                              timeout: String(Q),
                            },
                    )
                  }
                />
                <FormField
                  label="请求头（JSON）"
                  htmlFor="notif-wh-headers"
                  error={A.headers}
                  labelAction={
                    <Button size="sm" variant="ghost" onClick={() => Re("headers", "请求头不是合法 JSON")}>
                      格式化
                    </Button>
                  }
                >
                  <Textarea
                    id="notif-wh-headers"
                    rows={3}
                    mono
                    value={draft.headers}
                    onChange={(T) =>
                      patch({
                        headers: T.target.value,
                      })
                    }
                  />
                </FormField>
                <div className="notif-form-grid-3">
                  <FormField label="标题字段" htmlFor="notif-wh-tf">
                    <Input id="notif-wh-tf" value={L} onChange={(T) => M(T.target.value)} />
                  </FormField>
                  <FormField label="正文字段" htmlFor="notif-wh-mf">
                    <Input id="notif-wh-mf" value={O} onChange={(T) => $(T.target.value)} />
                  </FormField>
                  <div className="flex items-end">
                    <Button
                      size="sm"
                      onClick={() =>
                        patch({
                          bodyTemplate: JSON.stringify(
                            {
                              [L.trim() || "title"]: "{{title}}",
                              [O.trim() || "message"]: "{{message}}",
                              time: "{{time}}",
                            },
                            null,
                            2,
                          ),
                        })
                      }
                    >
                      生成模板
                    </Button>
                  </div>
                </div>
                <FormField
                  label="消息体模板"
                  htmlFor="notif-wh-body"
                  error={A.bodyTemplate}
                  hint="可用变量：{{type}} {{title}} {{message}} {{time}} {{serverName}} {{site.name}}，{{time}} 是北京时间"
                  labelAction={
                    <div className="inline-flex items-center gap-1.5">
                      {draft.presetKey !== "generic" ? (
                        <Button size="sm" variant="ghost" onClick={() => void $e()}>
                          重置模板
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => Re("bodyTemplate", "模板不是合法 JSON")}
                      >
                        格式化
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const T = R.find((Q) => Q.key === F) || R[0];
                          X(renderTemplate(draft.bodyTemplate, T.data));
                        }}
                      >
                        预览
                      </Button>
                    </div>
                  }
                >
                  <Textarea
                    id="notif-wh-body"
                    rows={5}
                    mono
                    value={draft.bodyTemplate}
                    onChange={(T) =>
                      patch({
                        bodyTemplate: T.target.value,
                      })
                    }
                  />
                </FormField>
                {ae !== null ? (
                  <div className="notif-box">
                    <div className="flex items-center justify-between gap-2">
                      <span className="notif-section-label">示例渲染结果</span>
                      <Button size="sm" variant="ghost" onClick={() => X(null)}>
                        收起
                      </Button>
                    </div>
                    <pre className="notif-pre">{ae}</pre>
                  </div>
                ) : null}
              </div>
            </details>
            <FormField label="测试场景" htmlFor="notif-wh-scenario">
              <Select
                id="notif-wh-scenario"
                ariaLabel="测试场景"
                value={F}
                options={R.map((T) => ({
                  value: T.key,
                  label: T.name,
                }))}
                onChange={onChange}
              />
            </FormField>
          </div>
        ) : Ie.loading ? (
          <CA_2 count={3} />
        ) : Ie.error ? (
          <R_2 error={Ie.error} fallbackTitle="Webhook 列表读取失败" onRetry={() => void Ie.reload()} />
        ) : (
          <div className="admin-form-stack">
            <div className="flex items-center justify-between gap-2.5">
              <div className="inline-flex items-center gap-2">
                <span className="notif-section-label">已配置端点</span>
                <Badge
                  tone={overview.webhooks.some((T) => T.enabled) ? "success" : "neutral"}
                >{`${overview.webhooks.length} 个`}</Badge>
              </div>
              <Button variant="primary" size="sm" icon="add" onClick={me}>
                添加端点
              </Button>
            </div>
            {overview.webhooks.length === 0 ? (
              <S_3
                kind="empty"
                size="compact"
                title="暂无 Webhook 端点"
                action={{
                  label: "添加端点",
                  onClick: me,
                }}
              />
            ) : (
              <div className="flex flex-col gap-2" role="list">
                {overview.webhooks.map((T) => (
                  <div className="notif-row-box" role="listitem" key={T.id}>
                    <div className="min-w-0 flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <span className="notif-rule-name">{T.name || "未命名端点"}</span>
                        <Badge tone={T.enabled ? "success" : "neutral"}>
                          {T.enabled ? "已启用" : "已停用"}
                        </Badge>
                      </div>
                      <div className="notif-muted-text admin-mono truncate">
                        {maskWebhookUrl(T.masked_url)}
                      </div>
                    </div>
                    <div className="inline-flex items-center gap-2 shrink-0">
                      <Button size="sm" disabled={se === T.id || fe === T.id} onClick={() => void ie(T)}>
                        测试
                      </Button>
                      <Button size="sm" disabled={se === T.id || fe === T.id} onClick={() => be(T)}>
                        编辑
                      </Button>
                      <Button
                        size="sm"
                        tone="danger"
                        disabled={se === T.id || fe === T.id}
                        onClick={() => void Le(T)}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
const EVENT_CATEGORIES = {
  alert: {
    label: "告警通知",
    icon: "warning",
  },
  availability: {
    label: "离线通知",
    icon: "disconnect",
  },
  summary: {
    label: "状态汇总",
    icon: "report-analytics",
  },
  billing: {
    label: "续费提醒",
    icon: "receipt",
  },
  security: {
    label: "安全通知",
    icon: "shield-lock",
  },
  other: {
    label: "其他通知",
    icon: "bell",
  },
};
const EVENT_STAGES = {
  triggered: "触发",
  escalated: "升级",
  repeated: "重复提醒",
  recovered: "恢复",
  notice: "发送通知",
};
const DELIVERY_STATUS = {
  success: "已送达",
  failed: "失败",
  skipped: "已跳过",
  queued: "排队中",
  retrying: "等待重试",
  held: "免打扰暂存",
  accepted: "已受理",
};
const RANGE_OPTIONS = [
  {
    value: "24h",
    label: "近 24 小时",
  },
  {
    value: "7d",
    label: "近 7 天",
  },
  {
    value: "30d",
    label: "近 30 天",
  },
];
const CATEGORY_OPTIONS = [
  {
    value: "",
    label: "全部类型",
  },
  ...Object.entries(EVENT_CATEGORIES).map(([e, n]) => ({
    value: e,
    label: n.label,
  })),
];
const CHANNEL_OPTIONS = [
  {
    value: "",
    label: "全部渠道",
  },
  {
    value: "telegram",
    label: "Telegram",
  },
  {
    value: "webhook",
    label: "Webhook",
  },
  {
    value: "email",
    label: "邮件",
  },
];
const LOG_MODE_FIELDS = [
  {
    key: "ch",
    label: "作用渠道",
    kind: "select",
    options: [
      {
        value: "all",
        label: "邮件与 Webhook",
      },
      {
        value: "email",
        label: "仅邮件",
      },
      {
        value: "webhook",
        label: "仅 Webhook",
      },
    ],
  },
  {
    key: "mode",
    label: "记录方式",
    kind: "select",
    hint: "全文仅写入服务端日志，到期自动恢复摘要",
    options: [
      {
        value: "summary",
        label: "摘要",
      },
      {
        value: "full",
        label: "全文（限时）",
      },
    ],
  },
  {
    key: "ttl",
    label: "全文持续（分钟，1–60）",
    kind: "number",
    min: 1,
    max: 60,
  },
];
const NAME_COLLATOR = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});
const channelName = (channel) => CHANNEL_LABELS[channel] || channel;
const formatShortTime = (e) => {
  if (e) {
    return formatDateTime(e, {
      seconds: false,
    }).slice(5);
  }
  return "—";
};
function eventCategory(e) {
  if (e.category === "traffic") {
    return "alert";
  }
  if (e.category && e.category in EVENT_CATEGORIES) {
    return e.category;
  }
  return "other";
}
function formatDurationSec(e) {
  const n = Math.max(1, Number(e) || 0);
  if (n < 60) {
    return `${Math.round(n)} 秒`;
  }
  if (n < 3600) {
    return `${Math.round(n / 60)} 分钟`;
  }
  if (n < 86400) {
    return `${(n / 3600).toFixed(1).replace(/\.0$/, "")} 小时`;
  }
  return `${(n / 86400).toFixed(1).replace(/\.0$/, "")} 天`;
}
function eventTarget(e) {
  if (e.node) {
    if (e.mount) {
      return `${e.node} · ${e.mount}`;
    }
    return e.node;
  }
  if (eventCategory(e) === "summary") {
    return "全部节点";
  }
  return e.title || "通知事件";
}
function eventTitle(e) {
  const n = eventCategory(e);
  const s = n === "alert" && e.title && e.title !== "告警" ? ` · ${e.title}` : "";
  return `${EVENT_CATEGORIES[n].label}${s}`;
}
function deliveryStatusText(e) {
  return DELIVERY_STATUS[e.status] || e.status;
}
function deliveryReason(e) {
  if (e.status === "success") {
    return "";
  }
  return e.reason_text || (e.reason_code && SKIP_REASONS[e.reason_code]) || e.reason_code || "";
}
function incidentDuration(e, n) {
  if (e.state === "firing" && e.observation?.confirmed !== false) {
    return Math.max(0, n - e.startedAt);
  }
  if (e.state === "resolved" && !e.startBeforeWindow && e.endedAt) {
    return Math.max(0, e.endedAt - e.startedAt);
  }
  return null;
}
function incidentRank(e) {
  if (e.state === "firing") {
    if (e.observation?.confirmed === false) {
      return 3;
    }
    if (e.severity === "critical") {
      return 0;
    }
    if (e.severity === "warning") {
      return 1;
    }
    return 2;
  }
  if (e.state === "resolved") {
    return 4;
  }
  if (e.state === "ended") {
    return 5;
  }
  return 6;
}
function compare(e, n, s, i) {
  const a = i === "desc" ? -1 : 1;
  if (s === "time") {
    return ((e.startedAt || 0) - (n.startedAt || 0)) * a;
  }
  if (s === "name") {
    const u = NAME_COLLATOR.compare(eventTarget(e), eventTarget(n));
    return (u !== 0 ? u : NAME_COLLATOR.compare(eventTitle(e), eventTitle(n))) * a;
  }
  if (s === "state") {
    const u = incidentRank(e) - incidentRank(n);
    if (u !== 0) {
      return u * a;
    }
    return (n.startedAt || 0) - (e.startedAt || 0);
  }
  const l = Date.now() / 1000;
  const o = incidentDuration(e, l);
  const c = incidentDuration(n, l);
  if (o === null && c === null) {
    return (n.startedAt || 0) - (e.startedAt || 0);
  }
  if (o === null) {
    return 1;
  }
  if (c === null) {
    return -1;
  }
  return (o - c) * a;
}
function incidentBadge(e) {
  if (e.state === "firing") {
    if (e.observation?.confirmed === false) {
      return <Badge tone="neutral">告警中 · 未确认</Badge>;
    }
    if (e.severity === "critical") {
      return (
        <Badge tone="danger" dot>
          严重 · 告警中
        </Badge>
      );
    }
    if (e.severity === "warning") {
      return (
        <Badge tone="warning" dot>
          警告 · 告警中
        </Badge>
      );
    }
    return (
      <Badge tone="info" dot>
        告警中
      </Badge>
    );
  }
  if (e.state === "ended") {
    return <Badge tone="neutral">已结束</Badge>;
  }
  if (e.state === "notice") {
    return <Badge tone="neutral">仅通知</Badge>;
  }
  return <Badge tone="success">已恢复</Badge>;
}
function deliveryBadge(e) {
  const n = e.channels || [];
  if (!n.length) {
    return <Badge tone="neutral">未发送</Badge>;
  }
  const s = n.filter((c) => c.status === "success");
  const i = n.filter((c) => c.status === "failed");
  const a = n.filter((c) => c.status === "queued" || c.status === "retrying");
  const l = n.filter((c) => c.status === "held");
  const o = n.map((c) => `${channelName(c.channel)}：${DELIVERY_STATUS[c.status] || c.status}`).join("；");
  return (
    <span className="inline-flex flex-wrap gap-1.5" data-tooltip={o}>
      {s.length > 0 ? (
        <Badge tone="success">
          {`已送达 ${s.length}`}
        </Badge>
      ) : null}
      {i.length > 0 ? (
        <Badge tone="danger">
          {s.length === 0
            ? "全部失败"
            : i.length === 1
              ? `${channelName(i[0].channel)} 失败`
              : `${i.length} 个失败`}
        </Badge>
      ) : null}
      {s.length === 0 && i.length === 0 && a.length > 0 ? <Badge tone="info">发送中</Badge> : null}
      {s.length === 0 && i.length === 0 && a.length === 0 && l.length > 0 ? (
        <Badge tone="warning">免打扰暂存</Badge>
      ) : null}
      {s.length === 0 && i.length === 0 && a.length === 0 && l.length === 0 ? (
        <Badge tone="neutral">已跳过</Badge>
      ) : null}
    </span>
  );
}
const INCIDENT_STATES = {
  firing: "告警中",
  resolved: "已恢复",
  ended: "已结束（未发送恢复通知）",
  notice: "通知",
};
function incidentTimeText(e) {
  if (e.historicalOnly) {
    return `${formatShortTime(e.startedAt)} 记录，当前状态无法确认`;
  }
  if (e.state === "notice") {
    return formatShortTime(e.startedAt);
  }
  if (e.state === "firing") {
    if (e.observation?.confirmed === false) {
      return `${formatShortTime(e.startedAt)} 触发，当前状态无法确认`;
    }
    return `${formatShortTime(e.startedAt)} 触发，告警尚未解除`;
  }
  if (e.state === "ended") {
    return `${formatShortTime(e.startedAt)} 触发，这次告警已结束`;
  }
  if (e.startBeforeWindow) {
    return `${formatShortTime(e.endedAt)} 恢复`;
  }
  if (e.endedAt) {
    return `${formatShortTime(e.startedAt)} 触发，持续 ${formatDurationSec(e.endedAt - e.startedAt)}后恢复`;
  }
  return formatShortTime(e.startedAt);
}
function EventsTab({
  incidentsData,
  rules,
  loading,
  loadError,
  range,
  viewFilter,
  ruleIdFilter,
  pendingEventId,
  onRangeChange,
  onViewFilterChange,
  onClearRuleFilter,
  onClearPendingEventId,
  onRefresh,
  onJumpToRule,
}) {
  const [S, C] = useState("");
  const [U, _] = useState("");
  const [A, k] = useState("");
  const [L, M] = useState(null);
  const [O, $] = useState(null);
  const [F, G] = useState("");
  const [ae, X] = useState(false);
  const [se, Te] = useState("all");
  const [fe, ce] = useState("summary");
  const [Ee, Me] = useState("30");
  const de = useAsyncAction();
  const _e = useRef("");
  const Ie = useRef([]);
  const ne = incidentsData?.incidents || [];
  const R = useQuery(
    (w) =>
      Promise.all(
        Ie.current.map(async (step) => {
          const B = await fetchEventDeliveries(step.eventId, w);
          return {
            step,
            event: B.event,
            deliveries: B.deliveries || [],
            attempts: B.attempts || [],
          };
        }),
      ),
    [],
    {
      enabled: false,
    },
  );
  const Ne = useQuery((w) => fetchEventDeliveries(F, w), [F], {
    enabled: !!F,
  });
  useEffect(() => {
    if (F) {
      if (Ne.data) {
        const event = Ne.data.event;
        const P = event.created_at || Math.floor(Date.now() / 1000);
        const B = {
          title: event.title || "通知事件",
          state: "notice",
          historicalOnly: true,
          startedAt: P,
          failedCount: 0,
          channels: [],
          steps: [
            {
              eventId: event.id,
              phase: "notice",
              at: P,
            },
          ],
        };
        $([
          {
            step: B.steps[0],
            event,
            deliveries: Ne.data.deliveries || [],
            attempts: Ne.data.attempts || [],
          },
        ]);
        M(B);
        G("");
      } else if (Ne.error) {
        const w = Number(Ne.error?.status);
        n_2(
          w === 404 ? "这条通知不存在或已清理，当前状态无法确认" : "通知记录加载失败，当前状态无法确认",
          "warning",
        );
        G("");
      }
    }
  }, [F, Ne.data, Ne.error]);
  const Fe = useQuery(fetchLogMode, [], {
    enabled: ae,
  });
  const Re = useCallback(() => {
    Ie.current = [];
    M(null);
    $(null);
    G("");
    R.reload();
  }, [R.reload]);
  const onRowClick = useCallback(
    (w) => {
      Ie.current = w.steps || [];
      $(null);
      G("");
      M(w);
      R.reload();
    },
    [R.reload],
  );
  useEffect(() => {
    if (!pendingEventId) {
      _e.current = "";
      return;
    }
    if (loading || (!incidentsData && !loadError) || _e.current === pendingEventId) {
      return;
    }
    _e.current = pendingEventId;
    const w = pendingEventId;
    onClearPendingEventId();
    const P = ne.find((B) => B.steps.some((f) => f.eventId === w));
    if (P) {
      if (!P.previousEpisodeEndedAt) {
        onRowClick(P);
        return;
      }
      const B = P.steps.find((N) => N.eventId === w);
      if (!B) {
        onRowClick(P);
        return;
      }
      const f = B.at < P.previousEpisodeEndedAt;
      const steps = f ? [B] : P.steps.filter((N) => N.at >= P.previousEpisodeEndedAt);
      const y = steps[0] || B;
      onRowClick({
        ...P,
        id: y.eventId,
        startedAt: y.at,
        steps,
        ...(f
          ? {
              state: "ended",
              endedAt: P.previousEpisodeEndedAt,
              observation: null,
            }
          : {}),
      });
      return;
    }
    G(w);
  }, [pendingEventId, loading, incidentsData, loadError, ne, onClearPendingEventId, onRowClick]);
  const De = useMemo(() => {
    const w = A.trim().toLowerCase();
    return ne.filter((P) => {
      if (
        (ruleIdFilter && P.ruleId !== ruleIdFilter) ||
        (S && eventCategory(P) !== S) ||
        (U && !P.channels.some((B) => B.channel === U))
      ) {
        return false;
      }
      if (w) {
        return [P.title, P.node, P.ruleName, ...(P.recipients || [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(w);
      }
      return true;
    });
  }, [ne, ruleIdFilter, S, U, A]);
  const me = useMemo(() => {
    let firing = 0;
    let failed = 0;
    for (const B of De) {
      if (B.state === "firing") {
        firing += 1;
      }
      if (B.failedCount > 0) {
        failed += 1;
      }
    }
    return {
      all: De.length,
      firing,
      failed,
    };
  }, [De]);
  const be = useMemo(() => {
    switch (viewFilter) {
      case "firing":
        return De.filter((w) => w.state === "firing");
      case "failed":
        return De.filter((w) => w.failedCount > 0);
      default:
        return De;
    }
  }, [De, viewFilter]);
  const ie = useListTable({
    items: be,
    storageKey: "notif-events",
    defaultPageSize: 20,
    defaultSortKey: "time",
    defaultSortDir: "desc",
    compare,
    filterVersion: `${viewFilter}|${S}|${U}|${A}|${ruleIdFilter}|${range}`,
  });
  const onSort = (w) => {
    const P = w;
    if (ie.sortKey === P) {
      ie.setSortDir(ie.sortDir === "asc" ? "desc" : "asc");
    } else {
      ie.setSortKey(P);
      ie.setSortDir(P === "time" || P === "duration" ? "desc" : "asc");
    }
    ie.setPage(1);
  };
  const H = useMemo(() => {
    if (!ruleIdFilter) {
      return "";
    }
    const w = ne.find((P) => P.ruleId === ruleIdFilter);
    if (w?.ruleName || w?.title) {
      return w.ruleName || w.title;
    }
    return rules?.find((P) => P.id === ruleIdFilter)?.name || "所选规则";
  }, [ruleIdFilter, ne, rules]);
  const $e = async () => {
    const w = Math.min(Math.max(Number.parseInt(Ee, 10) || 30, 1), 60);
    if (
      (
        await de.run(
          () =>
            saveLogMode({
              channel: se,
              mode: fe,
              ttlSeconds: w * 60,
            }),
          {
            action: "更新日志设置",
            successMessage: "日志记录方式已更新",
          },
        )
      ).ok
    ) {
      await Fe.reload();
    }
  };
  const Ae = O ?? R.data ?? [];
  const tt = !O && R.loading;
  const title = !O && R.error ? readErrorMessage(R.error, "投递记录") : "";
  const Qe = useMemo(() => {
    const w = [];
    for (const P of Ae) {
      const B = w[w.length - 1];
      if (B && B.phase === P.step.phase) {
        B.deliveries.push(...P.deliveries);
        B.attempts.push(...P.attempts);
      } else {
        w.push({
          phase: P.step.phase,
          at: P.step.at,
          deliveries: [...P.deliveries],
          attempts: [...P.attempts],
        });
      }
    }
    return w;
  }, [Ae]);
  const Pe = useMemo(() => {
    const w = Ae.find((P) => P.step.phase !== "recovered") || Ae[0];
    return w?.event?.body || w?.event?.summary || "";
  }, [Ae]);
  const T = async () => {
    if (!L) {
      return;
    }
    const w = [
      `事件：${eventTarget(L)} · ${eventTitle(L)}`,
      `状态：${INCIDENT_STATES[L.state] || L.state}`,
      `开始：${formatShortTime(L.startedAt)}${L.endedAt ? `，恢复：${formatShortTime(L.endedAt)}` : ""}`,
    ];
    for (const B of Ae) {
      w.push(
        "",
        `${EVENT_STAGES[B.step.phase] || B.step.phase} ${formatShortTime(B.step.at)}（eventId=${B.step.eventId}）`,
      );
      if (B.event.troubleshooting_text) {
        w.push(String(B.event.troubleshooting_text).trim());
      }
      for (const f of B.deliveries) {
        const x = deliveryReason(f);
        w.push(
          `- ${channelName(f.channel)} ${f.recipient_display || ""} ${deliveryStatusText(f)}${x ? `：${x}` : ""}${f.latency_ms != null ? `（${f.latency_ms} ms）` : ""}`,
        );
      }
    }
    const P = await c_1(
      w
        .join(
          `
`,
        )
        .trim(),
      null,
    );
    n_2(P ? "已复制排障信息" : "复制失败", P ? "success" : "error");
  };
  const Q = [
    {
      key: "time",
      title: "时间",
      width: "130px",
      sortable: true,
      nowrap: true,
      cellClassName: "admin-mono notif-muted-text",
      render: (w) => formatShortTime(w.startedAt),
    },
    {
      key: "name",
      title: "事件",
      sortable: true,
      mobilePrimary: true,
      render: (w) => {
        const P = EVENT_CATEGORIES[eventCategory(w)];
        const B = eventTarget(w);
        return (
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="notif-rule-thumb">
              <I_2 name={P.icon} size="sm" tone="muted" />
            </span>
            <div className="min-w-0">
              <div className="notif-rule-name admin-ellipsis admin-tip-target" tabIndex={0} data-tooltip={B}>
                {B}
              </div>
              <div className="notif-muted-text truncate">{eventTitle(w)}</div>
            </div>
          </div>
        );
      },
    },
    {
      key: "state",
      title: "当前状态",
      width: "136px",
      sortable: true,
      nowrap: true,
      render: incidentBadge,
    },
    {
      key: "duration",
      title: "持续时间",
      width: "104px",
      sortable: true,
      nowrap: true,
      cellClassName: "admin-mono",
      render: (w) => {
        const P =
          w.state === "firing" && w.observation?.confirmed !== false
            ? formatDurationSec(Date.now() / 1000 - w.startedAt)
            : w.state === "resolved" && !w.startBeforeWindow && w.endedAt
              ? formatDurationSec(w.endedAt - w.startedAt)
              : "—";
        return (
          <span className="notif-event-duration" data-active={w.state === "firing" ? "true" : undefined}>
            {P}
          </span>
        );
      },
    },
    {
      key: "delivery",
      title: "送达",
      width: "24%",
      render: deliveryBadge,
    },
  ];
  const Fe_data = Fe.data;
  const ye = loading && !incidentsData && !loadError;
  return (
    <div className="flex flex-col gap-4">
      <Card
        title="通知记录"
        actions={
          <Button size="sm" icon="settings" onClick={() => X(true)}>
            记录设置
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <SubTabs
              variant="pill"
              size="sm"
              ariaLabel="记录状态筛选"
              value={viewFilter}
              onChange={onViewFilterChange}
              items={[
                {
                  id: "all",
                  label: "全部",
                  count: ye ? undefined : me.all,
                  countLoading: ye,
                },
                {
                  id: "firing",
                  label: "告警中",
                  count: ye ? undefined : me.firing,
                  countLoading: ye,
                },
                {
                  id: "failed",
                  label: "发送失败",
                  count: ye ? undefined : me.failed,
                  countLoading: ye,
                },
              ]}
            />
            {ruleIdFilter ? (
              <div className="notif-rule-pill">
                <span>规则：{H}</span>
                <Button size="sm" variant="ghost" onClick={onClearRuleFilter}>
                  清除
                </Button>
              </div>
            ) : null}
          </div>
          <ListToolbar
            search={A}
            onSearchChange={k}
            searchPlaceholder="搜索节点、规则或收件人"
            searchAriaLabel="搜索通知记录"
            filters={
              <>
                <Select
                  size="sm"
                  className="notif-filter-select"
                  ariaLabel="时间范围"
                  value={range}
                  options={RANGE_OPTIONS}
                  onChange={(w) => onRangeChange(w)}
                />
                <Select
                  size="sm"
                  className="notif-filter-select"
                  ariaLabel="事件类型"
                  value={S}
                  options={CATEGORY_OPTIONS}
                  onChange={(w) => C(w)}
                />
                <Select
                  size="sm"
                  className="notif-filter-select"
                  ariaLabel="发送渠道"
                  value={U}
                  options={CHANNEL_OPTIONS}
                  onChange={_}
                />
              </>
            }
            actions={
              <Button size="sm" icon="refresh" disabled={loading} onClick={() => void onRefresh()}>
                刷新
              </Button>
            }
          />
          {loadError && !loading && !incidentsData ? (
            <R_2 error={loadError} fallbackTitle="通知记录读取失败" onRetry={() => void onRefresh()} />
          ) : (
            <>
              <DataTable
                layout="fixed"
                rows={ie.pageRows}
                columns={Q}
                rowKey={(w, P) => w.id || `${w.startedAt}-${P}`}
                tableClassName="notif-events-table"
                rowClassName="notif-event-row"
                rowProps={(w) => ({
                  tabIndex: 0,
                  onKeyDown: (P) => {
                    if (P.key === "Enter" || P.key === " ") {
                      P.preventDefault();
                      onRowClick(w);
                    }
                  },
                })}
                onRowClick={onRowClick}
                sortKey={ie.sortKey}
                sortDir={ie.sortDir}
                onSort={onSort}
                loading={loading && !incidentsData}
                skeletonCount={5}
                ariaLabel="通知记录列表"
                empty={
                  ne.length > 0
                    ? {
                        title: "没有匹配的记录",
                        action: {
                          label: "清除筛选",
                          onClick: () => {
                            k("");
                            C("");
                            _("");
                            onViewFilterChange("all");
                            onClearRuleFilter();
                          },
                        },
                      }
                    : {
                        title: "暂无通知记录",
                        action: {
                          label: "刷新",
                          onClick: () => void onRefresh(),
                        },
                      }
                }
              />
              {ie.totalItems > 0 ? (
                <Pagination
                  totalItems={ie.totalItems}
                  currentPage={ie.page}
                  pageSize={ie.pageSize}
                  ariaLabel="通知记录分页"
                  onPageChange={ie.setPage}
                  onPageSizeChange={ie.setPageSize}
                />
              ) : null}
            </>
          )}
        </div>
      </Card>
      <Drawer
        open={!!L}
        title={L ? `${eventTarget(L)} · ${eventTitle(L)}` : "事件详情"}
        description={L ? incidentTimeText(L) : undefined}
        size="wide"
        onClose={Re}
      >
        {tt ? (
          <CA_2 count={5} />
        ) : title ? (
          <S_3 kind="error" size="compact" title={title} />
        ) : L ? (
          <div className="admin-form-stack">
            <div className="flex flex-wrap items-center gap-2">
              {L.sid ? (
                <a className="ds-button" data-size="sm" href={`/stats/${encodeURIComponent(L.sid)}`}>
                  <I_2 name="server" size="xs" />
                  <span>查看节点</span>
                </a>
              ) : null}
              {L.ruleId && !L.ruleDeleted ? (
                <Button
                  size="sm"
                  icon="adjust"
                  onClick={() => {
                    const L_ruleId = L.ruleId;
                    Re();
                    onJumpToRule(L_ruleId);
                  }}
                >
                  查看规则
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" icon="copy" onClick={T}>
                复制排障信息
              </Button>
            </div>
            <section className="admin-form-stack">
              <h3 className="notif-section-label">处理过程与投递回执</h3>
              <div className="flex flex-col gap-2.5">
                {Qe.map((w, P) => (
                  <div className="notif-box" key={`${w.phase}-${w.at}-${P}`}>
                    <div className="flex items-center justify-between gap-2.5 notif-rule-name">
                      <span>{EVENT_STAGES[w.phase] || w.phase}</span>
                      <span className="notif-muted-text">{formatShortTime(w.at)}</span>
                    </div>
                    {w.deliveries.length === 0 ? (
                      <div className="notif-muted-text">无通知发送</div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {w.deliveries.map((B, f) => {
                          const x = deliveryReason(B);
                          const y = w.attempts.filter((K) => K.channel === B.channel);
                          const tone =
                            B.status === "success"
                              ? "success"
                              : B.status === "failed"
                                ? "danger"
                                : B.status === "held" || B.status === "retrying"
                                  ? "warning"
                                  : "neutral";
                          return (
                            <div className="notif-receipt-row" key={B.id || `${B.channel}-${f}`}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="notif-rule-cond-primary">
                                  {channelName(B.channel)}
                                  {B.recipient_display ? ` · ${B.recipient_display}` : ""}
                                </span>
                                <span className="inline-flex items-center gap-2">
                                  <Badge tone={tone}>{deliveryStatusText(B)}</Badge>
                                  {B.status !== "skipped" && B.latency_ms != null ? (
                                    <span className="notif-muted-text">
                                      {B.latency_ms}
                                      {" ms"}
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                              {x ? <div className="notif-text-danger">{x}</div> : null}
                              {y.length === 0 && Number(B.attempt_count) > 1 ? (
                                <div className="notif-muted-text">{`共发送 ${B.attempt_count} 次`}</div>
                              ) : null}
                              {(B.status === "failed" || Number(B.attempt_count) > 1) && y.length > 0 ? (
                                <div className="notif-attempt-list">
                                  {y.map((K) => (
                                    <div className="notif-muted-text admin-mono" key={K.attempt_no}>
                                      {"第 "}
                                      {K.attempt_no}
                                      {" 次 ·"} {DELIVERY_STATUS[K.status] || K.status}
                                      {K.error_text || K.error_code
                                        ? ` · ${K.error_text || K.error_code}`
                                        : ""}
                                      {K.latency_ms != null ? ` · ${K.latency_ms} ms` : ""}
                                    </div>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
                {L.state === "firing" ? (
                  <div className="notif-box" data-firing-observation="true">
                    <div className="notif-event-duration" data-active="true">
                      {L.observation?.confirmed === false
                        ? "没有可用的新检测，当前状态无法确认"
                        : "告警尚未解除"}
                      {L.observation?.at ? `，最近检测 ${formatShortTime(L.observation.at)}` : ""}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
            {Pe ? (
              <section className="admin-form-stack">
                <h3 className="notif-section-label">通知正文</h3>
                <pre className="notif-pre">{Pe}</pre>
              </section>
            ) : null}
          </div>
        ) : null}
      </Drawer>
      <Drawer
        open={ae}
        title="投递日志设置"
        size="normal"
        busy={de.busy}
        onClose={() => X(false)}
        footer={
          <FormDrawerFooter
            cancelLabel="关闭"
            submitLabel="应用设置"
            busy={de.busy}
            onCancel={() => X(false)}
            onSubmit={() => void $e()}
          />
        }
      >
        <div className="admin-form-stack">
          {Fe.error ? (
            <Banner tone="danger">{readErrorMessage(Fe.error, "日志设置")}</Banner>
          ) : Fe_data ? (
            <Banner tone="info">
              当前状态：邮件{" "}
              {Fe_data.email.mode === "full"
                ? `全文（剩余 ${Math.ceil(Fe_data.email.remainingSec / 60)} 分钟）`
                : "摘要"}{" "}
              · Webhook{" "}
              {Fe_data.webhook.mode === "full"
                ? `全文（剩余 ${Math.ceil(Fe_data.webhook.remainingSec / 60)} 分钟）`
                : "摘要"}
            </Banner>
          ) : null}
          <FormFields
            idPrefix="notif-log"
            fields={LOG_MODE_FIELDS.map((w) => {
              if (w.key === "ttl") {
                return {
                  ...w,
                  disabled: fe !== "full",
                };
              }
              return w;
            })}
            values={{
              ch: se,
              mode: fe,
              ttl: Ee,
            }}
            onChange={(w, P) => {
              switch (w) {
                case "ch":
                  Te(P);
                  break;
                case "mode":
                  ce(P === "full" ? "full" : "summary");
                  break;
                default:
                  if (w === "ttl") {
                    Me(String(P));
                  }
              }
            }}
          />
          <div className="notif-row-box">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="notif-rule-cond-primary">日志保留时长</span>
              <span className="notif-muted-text">在「系统设置 → 数据与存储」统一管理</span>
            </div>
            <Button
              size="sm"
              onClick={() => {
                X(false);
                navigate("/admin/settings#tab-storage");
              }}
            >
              前往设置
            </Button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
const HEARTBEAT_STATES = {
  pending: {
    tone: "info",
    label: "等待首条",
  },
  ok: {
    tone: "success",
    label: "正常",
  },
  missed: {
    tone: "danger",
    label: "超时",
  },
  paused: {
    tone: "warning",
    label: "暂停判定",
  },
  disabled: {
    tone: "neutral",
    label: "已停用",
  },
};
const INBOUND_DELIVERY_STATES = {
  accepted: {
    tone: "info",
    label: "处理中",
  },
  queued: {
    tone: "info",
    label: "发送中",
  },
  delivered: {
    tone: "success",
    label: "已投递",
  },
  held: {
    tone: "warning",
    label: "勿扰暂存",
  },
  failed: {
    tone: "danger",
    label: "发送失败",
  },
  dropped: {
    tone: "danger",
    label: "已拒收",
  },
  merged: {
    tone: "neutral",
    label: "已合并",
  },
  ignored: {
    tone: "neutral",
    label: "已忽略",
  },
  canceled: {
    tone: "neutral",
    label: "已取消",
  },
  skipped: {
    tone: "neutral",
    label: "未发送",
  },
  received: {
    tone: "success",
    label: "已上报",
  },
};
const INBOUND_KINDS = {
  message: "消息",
  firing: "告警",
  resolved: "恢复",
  heartbeat: "上报",
  missed: "超时",
  recovered: "恢复",
};
const INBOUND_SKIP_REASONS = {
  ...SKIP_REASONS,
  duplicate: "1 分钟内重复，已合并",
  incident_open: "同一 key 告警仍在进行，已合并",
  no_open_incident: "无对应告警，恢复未发送",
  resolved_before_delivery: "告警发出前已恢复",
  firing_not_notified: "告警未送达，恢复未发送",
  too_large: "请求超过 64 KB",
  invalid_json: "不是合法 JSON",
  invalid_payload: "缺少标题或内容",
  BUILTIN_RULE_DISABLED: "内置规则已停用",
  BUILTIN_EVENT_DISABLED: "内置事件已关闭",
  NO_CHANNELS: "无可用渠道",
  NO_RECIPIENTS: "渠道无接收方",
  endpoint_disabled: "入口已停用",
  retries_exhausted: "重试已用尽",
  partial: "部分渠道失败",
  late: "迟到",
  ontime: "按时",
  too_many_open_keys: "活跃 key 过多，按单条发送",
};
const GRACE_OPTIONS = [
  {
    value: "300",
    label: "5 分钟",
  },
  {
    value: "900",
    label: "15 分钟",
  },
  {
    value: "1800",
    label: "30 分钟",
  },
  {
    value: "3600",
    label: "1 小时",
  },
  {
    value: "21600",
    label: "6 小时",
  },
];
const INTERVAL_PRESETS = [
  [3600, "每 1 小时"],
  [21600, "每 6 小时"],
  [43200, "每 12 小时"],
  [259200, "每 3 天"],
  [604800, "每 7 天"],
];
const INTERVAL_OPTIONS = INTERVAL_PRESETS.map(([e, n]) => ({
  value: String(e),
  label: n,
}));
const HEARTBEAT_MODES = [
  {
    value: "daily",
    label: "每天固定时间",
  },
  {
    value: "interval",
    label: "每隔固定周期",
  },
];
const DEFAULT_SOURCES = [
  {
    id: "json",
    label: "通用 JSON",
    kind: "webhook",
  },
  {
    id: "baota",
    label: "宝塔",
    kind: "webhook",
  },
  {
    id: "heartbeat",
    label: "心跳",
    kind: "heartbeat",
  },
];
const SOURCE_META = {
  json: {
    icon: "code",
    desc: "任意可发送 JSON 的系统",
  },
  baota: {
    icon: "server",
    desc: "宝塔告警通知",
  },
  heartbeat: {
    icon: "heartbeat",
    desc: "超时未上报即告警",
  },
};
const formatShortTime2 = (e) => {
  if (e) {
    return formatDateTime(e, {
      seconds: false,
    }).slice(5);
  }
  return "—";
};
function intervalOptionsFor(everySec) {
  if (INTERVAL_PRESETS.some(([n]) => n === everySec)) {
    return INTERVAL_OPTIONS;
  }
  return [
    {
      value: String(everySec),
      label: `每 ${Math.max(1, Math.round(Number(everySec || 3600) / 3600))} 小时`,
    },
    ...INTERVAL_OPTIONS,
  ];
}
function scheduleText(schedule) {
  if (!schedule) {
    return "—";
  }
  if (schedule.type === "daily") {
    return `每天 ${schedule.time || "02:30"}`;
  }
  const n = INTERVAL_PRESETS.find(([s]) => s === Number(schedule.everySec));
  if (n) {
    return n[1];
  }
  return `每 ${Math.max(1, Math.round(Number(schedule.everySec || 3600) / 3600))} 小时`;
}
function deliveryChannelsText({ channels }) {
  if (channels) {
    if (channels.allowed) {
      return channels.channels.map((s) => CHANNEL_LABELS[s] || s).join("、") || "无渠道";
    }
    return (channels.reason && INBOUND_SKIP_REASONS[channels.reason]) || "未发送";
  }
  return "—";
}
function nextDeadlineText(e, n, s) {
  if (!e.enabled) {
    return "入口已停用，不再计算下次截止";
  }
  const i = n ? `「${n}」` : "";
  if (e.status === "paused" || e.hbState === "paused" || e.hbState === "waiting" || e.hbState === "regrace") {
    if (e.hbState === "paused") {
      return `关联服务器${i}已掉线，暂停超时判定`;
    }
    if (e.hbState === "waiting") {
      return `关联服务器${i}在线状态未知，暂缓超时判定`;
    }
    if (e.hbState === "regrace") {
      return `服务器${i}刚恢复，宽限等待中`;
    }
    return "当前暂停超时判定";
  }
  if (e.status === "missed") {
    return "已超时，收到下一次上报后重新计算截止时间";
  }
  if (e.dueAt) {
    return `下一次截止：${s}`;
  }
  return "收到首次上报后按计划计算截止时间";
}
const DEFAULT_HEARTBEAT = {
  sid: "",
  mode: "daily",
  time: "02:30",
  everySec: 86400,
  graceSec: 900,
};
const EMPTY_ENDPOINT = {
  name: "",
  ...DEFAULT_HEARTBEAT,
};
const toSchedule = (e) => {
  if (e.mode === "interval") {
    return {
      type: "interval",
      everySec: e.everySec,
    };
  }
  return {
    type: "daily",
    time: e.time,
  };
};
const endpointToDraft = (e) => {
  const e_schedule = e.schedule;
  return {
    name: e.name || "",
    sid: e.sid || "",
    mode: e_schedule?.type === "interval" ? "interval" : "daily",
    time: e_schedule?.type === "daily" && e_schedule.time ? e_schedule.time : "02:30",
    everySec: e_schedule?.type === "interval" && e_schedule.everySec ? Number(e_schedule.everySec) : 86400,
    graceSec: Number(e.graceSec) || 900,
  };
};
function EndpointAddress({ detail }) {
  return (
    <>
      <FormField
        label="专属接收地址"
        labelAction={
          detail.address ? (
            <CopyButton text={detail.address} label="复制" successMessage="接收地址已复制" />
          ) : null
        }
      >
        <div className="notif-code-line">{detail.address || "地址暂不可用（凭据主密钥不可用）"}</div>
      </FormField>
      {detail.kind === "heartbeat" && detail.reportCommand ? (
        <FormField
          label="上报命令"
          labelAction={
            <CopyButton text={detail.reportCommand} label="复制" successMessage="上报命令已复制" />
          }
        >
          <div className="notif-code-line">{detail.reportCommand}</div>
        </FormField>
      ) : null}
    </>
  );
}
function HeartbeatFields({ idPrefix, value, serverOptions, dueAt, onChange }) {
  const l = useMemo(() => intervalOptionsFor(value.everySec), [value.everySec]);
  return (
    <>
      <div className="admin-form-grid">
        <FormField label="关联服务器" htmlFor={`${idPrefix}-sid`} hint="该服务器掉线期间暂停超时判定">
          <Select
            id={`${idPrefix}-sid`}
            ariaLabel="关联服务器"
            value={value.sid}
            options={serverOptions}
            onChange={(o) =>
              onChange({
                sid: o,
              })
            }
          />
        </FormField>
        <FormField label="超时宽限" htmlFor={`${idPrefix}-grace`}>
          <Select
            id={`${idPrefix}-grace`}
            ariaLabel="超时宽限"
            value={String(value.graceSec)}
            options={GRACE_OPTIONS}
            onChange={(o) =>
              onChange({
                graceSec: Number(o),
              })
            }
          />
        </FormField>
      </div>
      <div className="admin-form-grid">
        <FormField
          label="截止方式"
          htmlFor={`${idPrefix}-sched-mode`}
          hint={
            dueAt ? `下次截止 ${formatShortTime2(dueAt)} · 到点前必须收到一次上报` : "到点前必须收到一次上报"
          }
        >
          <Select
            id={`${idPrefix}-sched-mode`}
            ariaLabel="截止方式"
            value={value.mode}
            options={HEARTBEAT_MODES}
            onChange={(o) =>
              onChange({
                mode: o === "interval" ? "interval" : "daily",
              })
            }
          />
        </FormField>
        {value.mode === "daily" ? (
          <FormField label="截止时间（UTC+8）" htmlFor={`${idPrefix}-sched-time`}>
            <TimeInput
              id={`${idPrefix}-sched-time`}
              ariaLabel="截止时间"
              value={value.time}
              onChange={(o) =>
                onChange({
                  time: o,
                })
              }
            />
          </FormField>
        ) : (
          <FormField label="上报间隔" htmlFor={`${idPrefix}-sched-every`}>
            <Select
              id={`${idPrefix}-sched-every`}
              ariaLabel="上报间隔"
              value={String(value.everySec)}
              options={l}
              onChange={(o) =>
                onChange({
                  everySec: Number(o),
                })
              }
            />
          </FormField>
        )}
      </div>
    </>
  );
}
const cacheKey = "notification:inbound-endpoints";
const staleTimeMs = 15000;
function InboundTab({ active, servers, serversLoaded }) {
  const [i, a] = useState("all");
  const [l, o] = useState("");
  const [c, u] = useState(null);
  const [m, b] = useState(false);
  const [p, g] = useState({
    sourceId: "json",
    kind: "webhook",
    name: "",
    hb: DEFAULT_HEARTBEAT,
  });
  const [r, h] = useState(null);
  const S = useAsyncAction();
  const [C, U] = useState(null);
  const [_, A] = useState(null);
  const { draft, isDirty, patch, reset } = useDraft(EMPTY_ENDPOINT, {
    active: !!C,
  });
  const [$, F] = useState(() => new Set());
  const G = useAsyncAction();
  const ae = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const Te = useRef(false);
  const fe = useRef(false);
  const ce = useQuery(
    async (f) => {
      try {
        const x = await fetchInboundEndpoints(f);
        if (!f.aborted) {
          fe.current = true;
        }
        return x;
      } catch (error) {
        if (!f.aborted && (Te.current || fe.current)) {
          n_2(readErrorMessage(error, "接收入口"), "error");
        }
        throw error;
      } finally {
        Te.current = false;
      }
    },
    [],
    {
      enabled: active,
      keepPrevious: true,
      cacheKey,
      staleTimeMs,
    },
  );
  const Ee = useQuery(fetchInboundSources, [], {
    enabled: m,
  });
  const Me = useQuery((f) => fetchInboundEndpoint(r.id, f), [r?.id], {
    enabled: !!(m && r && !r.lastReceivedAt),
    pollMs: (f) => {
      if (f?.lastReceivedAt) {
        return 0;
      }
      return 3000;
    },
  });
  const de = useQuery((f) => fetchInboundEndpoint(C, f), [C], {
    enabled: !!C,
  });
  const _e = ce.data || [];
  const Ie = ce.data !== undefined;
  const ne = Ee.data || [];
  const detail = _ ?? de.data ?? null;
  useEffect(() => {
    if (Ee.error) {
      n_2(readErrorMessage(Ee.error, "接收来源"), "error");
    }
  }, [Ee.error]);
  useEffect(() => {
    if (m && ne.length > 0 && !ne.some((f) => f.id === "json")) {
      g((f) => {
        if (f.sourceId === "json") {
          return {
            ...f,
            sourceId: ne[0].id,
            kind: ne[0].kind,
          };
        }
        return f;
      });
    }
  }, [m, ne]);
  useEffect(() => {
    const Me_data = Me.data;
    if (Me_data?.lastReceivedAt && r && Me_data.id === r.id) {
      h(Me_data);
      ce.reload();
    }
  }, [Me.data, r, ce.reload]);
  useEffect(() => {
    if (C) {
      if (de.data && de.data.id === C) {
        A(de.data);
        reset(endpointToDraft(de.data));
      } else if (de.error) {
        n_2(readErrorMessage(de.error, "入口详情"), "error");
        U(null);
      }
    }
  }, [C, de.data, de.error, reset]);
  const dirty = !!(m && !r && p.name.trim());
  useEffect(() => {
    const f = (x) => {
      if (!(!dirty && !(C && isDirty))) {
        x.preventDefault();
        x.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", f);
    return () => window.removeEventListener("beforeunload", f);
  }, [dirty, C, isDirty]);
  const Fe = useMemo(() => new Map(servers.map((f) => [f.sid, f.name])), [servers]);
  const serverOptions = useMemo(
    () => [
      {
        value: "",
        label: "不关联",
      },
      ...servers.map((f) => ({
        value: f.sid,
        label: f.name,
      })),
    ],
    [servers],
  );
  const Ce = useMemo(() => {
    let webhook = 0;
    let heartbeat = 0;
    for (const y of _e) {
      if (y.kind === "webhook") {
        webhook += 1;
      } else if (y.kind === "heartbeat") {
        heartbeat += 1;
      }
    }
    return {
      all: _e.length,
      webhook,
      heartbeat,
    };
  }, [_e]);
  const De = useMemo(() => {
    const f = l.trim().toLowerCase();
    return _e.filter((x) => {
      if (i !== "all" && x.kind !== i) {
        return false;
      }
      if (!f) {
        return true;
      }
      const y = (x.sid && Fe.get(x.sid)) || "";
      return `${x.name} ${x.sourceLabel} ${y}`.toLowerCase().includes(f);
    });
  }, [_e, i, l, Fe]);
  const me = useListTable({
    items: De,
    storageKey: "notification-inbound",
    defaultPageSize: 20,
    filterVersion: `${i}|${l}`,
  });
  const be = useCallback(
    (f = false) => {
      Te.current = f;
      invalidateResources(cacheKey);
      return ce.reload();
    },
    [ce.reload],
  );
  const ie = async (f, x) => {
    u(f);
    try {
      await x();
    } finally {
      u(null);
    }
  };
  const Le = (f) =>
    ie(`copy:${f}`, async () => {
      const x = await runWithToast(() => fetchInboundEndpoint(f), {
        action: "读取接收地址",
        method: "GET",
      });
      if (!x.ok) {
        return;
      }
      if (!x.value.address) {
        n_2("地址暂不可用", "warning");
        return;
      }
      const y = await c_1(x.value.address, null);
      n_2(y ? "接收地址已复制" : "复制失败", y ? "success" : "error");
    });
  const H = (f, x) =>
    ie(`toggle:${f.id}`, async () => {
      if (
        (
          await runWithToast(
            () =>
              updateInboundEndpoint(f.id, {
                enabled: x,
              }),
            {
              action: x ? "启用入口" : "停用入口",
              method: "PATCH",
              successMessage: x ? "入口已启用" : "入口已停用",
            },
          )
        ).ok
      ) {
        invalidateResources(cacheKey);
        await ce.reload();
      }
    });
  const $e = () => {
    h(null);
    g({
      sourceId: "json",
      kind: "webhook",
      name: "",
      hb: DEFAULT_HEARTBEAT,
    });
    b(true);
  };
  const Ae = async () => {
    if (!p.name.trim()) {
      n_2("填写入口名称", "error");
      return;
    }
    const f =
      p.kind === "webhook"
        ? {
            name: p.name.trim(),
            kind: "webhook",
            source: p.sourceId,
          }
        : {
            name: p.name.trim(),
            kind: "heartbeat",
            sid: p.hb.sid || null,
            schedule: toSchedule(p.hb),
            graceSec: p.hb.graceSec,
          };
    const x = await S.run(() => createInboundEndpoint(f), {
      action: "创建接收入口",
      successMessage: "接收入口已创建",
    });
    if (x.ok) {
      h(x.value);
      invalidateResources(cacheKey);
      ce.reload();
    }
  };
  const tt = (f) => {
    A(f);
    reset(endpointToDraft(f));
  };
  const ue = useCallback(() => {
    U(null);
    A(null);
    reset(EMPTY_ENDPOINT);
  }, [reset]);
  const Qe = (f) => {
    A(null);
    reset(EMPTY_ENDPOINT);
    F(new Set());
    U(f);
  };
  const Pe = async () => {
    if (!detail) {
      return;
    }
    if (!draft.name.trim()) {
      n_2("填写入口名称", "error");
      return;
    }
    const f =
      detail.kind === "heartbeat"
        ? {
            name: draft.name.trim(),
            sid: draft.sid || null,
            schedule: toSchedule(draft),
            graceSec: draft.graceSec,
          }
        : {
            name: draft.name.trim(),
          };
    const x = await G.run(() => updateInboundEndpoint(detail.id, f), {
      action: "保存接收入口",
      method: "PATCH",
      successMessage: "入口设置已保存",
    });
    if (x.ok) {
      tt(x.value);
      invalidateResources(cacheKey);
      ce.reload();
    }
  };
  const T = async () => {
    if (
      !detail ||
      !(await confirm({
        title: "重新生成接收地址",
        message: `原地址立即失效，对方系统需更新为新地址后才能继续推送（${detail.name}）。`,
        confirmLabel: "确认重新生成",
        tone: "danger",
      }))
    ) {
      return;
    }
    const x = await ae.run(() => regenerateInboundToken(detail.id), {
      action: "重新生成地址",
      successMessage: "地址已重新生成，原地址立即失效",
    });
    if (x.ok) {
      invalidateResources(cacheKey);
      A(x.value); // 只换地址，还没保存的改动留着
    }
  };
  const Q = async (f) => {
    if (
      await confirm({
        title: "删除接收入口",
        message: `删除「${f.name}」后地址立即失效，已收到的消息记录一并删除。`,
        confirmLabel: "确认删除",
        tone: "danger",
      })
    ) {
      await ie(`delete:${f.id}`, async () => {
        if (
          (
            await runWithToast(() => deleteInboundEndpoint(f.id), {
              action: "删除接收入口",
              method: "DELETE",
              successMessage: "入口已删除",
            })
          ).ok
        ) {
          invalidateResources(cacheKey);
          if (detail?.id === f.id) {
            ue();
          }
          await ce.reload();
        }
      });
    }
  };
  const re = [
    {
      key: "name",
      title: "入口",
      mobilePrimary: true,
      render: (f) => {
        const x = f.sid ? Fe.get(f.sid) || (serversLoaded === false ? f.sid : "服务器已删除") : "";
        const y =
          f.kind === "heartbeat"
            ? f.lastReceivedAt
              ? `${formatShortTime2(f.lastReceivedAt)} 已上报`
              : "尚未上报"
            : f.lastMessage
              ? `${formatRelativeTime(f.lastMessage.receivedAt, Date.now(), "—")} · ${f.lastMessage.title || INBOUND_KINDS[f.lastMessage.kind] || "消息"}`
              : "等待首条消息";
        return (
          <div className="notif-rule-main">
            <span className="notif-rule-thumb">
              <I_2 name={f.kind === "heartbeat" ? "heartbeat" : "webhook"} size="base" tone="muted" />
            </span>
            <div className="min-w-0 flex-1 flex flex-col gap-1">
              <div className="notif-rule-name">{f.name || "未命名入口"}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="info">{f.kind === "heartbeat" ? "心跳" : "Webhook"}</Badge>
                <Badge tone="neutral">{f.sourceLabel || f.source}</Badge>
                {x ? <span className="notif-muted-text">{x}</span> : null}
              </div>
              <TruncatedText as="div" text={y} tooltip={y} className="notif-muted-text admin-show-below-md" />
            </div>
          </div>
        );
      },
    },
    {
      key: "activity",
      title: "最近活动",
      width: "24%",
      hideBelow: "md",
      render: (f) => {
        const x =
          f.kind === "heartbeat"
            ? f.lastReceivedAt
              ? `${formatShortTime2(f.lastReceivedAt)} 已上报`
              : "尚未上报"
            : f.lastMessage
              ? `${formatRelativeTime(f.lastMessage.receivedAt, Date.now(), "—")} · ${f.lastMessage.title || INBOUND_KINDS[f.lastMessage.kind] || "消息"}`
              : "等待首条消息";
        const y =
          f.kind === "heartbeat"
            ? `截止：${scheduleText(f.schedule)}`
            : f.messageCount > 0
              ? `累计 ${f.messageCount} 条`
              : "";
        return (
          <div className="min-w-0 flex flex-col gap-0.5">
            <div className="notif-rule-cond-primary">{x}</div>
            {y ? <div className="notif-muted-text">{y}</div> : null}
          </div>
        );
      },
    },
    {
      key: "status",
      title: "状态与推送",
      width: "22%",
      render: (f) => {
        const x = HEARTBEAT_STATES[f.status] || HEARTBEAT_STATES.pending;
        return (
          <div className="min-w-0 flex flex-col gap-1">
            <div>
              <Badge tone={x.tone} dot>
                {x.label}
              </Badge>
            </div>
            <div className="notif-muted-text truncate">{deliveryChannelsText(f)}</div>
          </div>
        );
      },
    },
    {
      key: "actions",
      title: "操作",
      align: "right",
      width: "260px",
      nowrap: true,
      render: (f) => (
        <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap">
          <Switch
            checked={f.enabled}
            busy={c === `toggle:${f.id}`}
            label={`${f.enabled ? "停用" : "启用"}入口 ${f.name}`}
            onChange={(x) => void H(f, x)}
          />
          <Button size="sm" icon="copy" disabled={c === `copy:${f.id}`} onClick={() => void Le(f.id)}>
            复制地址
          </Button>
          <Button size="sm" onClick={() => Qe(f.id)}>
            详情
          </Button>
          <IconButton icon="delete" tone="danger" label={`删除 ${f.name}`} onClick={() => void Q(f)} />
        </div>
      ),
    },
  ];
  const ye = (f, x) => {
    const y = INBOUND_DELIVERY_STATES[f.status] || {
      tone: "neutral",
      label: f.status,
    };
    const N = x && $.has(f.id);
    const K =
      f.kind === "heartbeat"
        ? `${formatShortTime2(f.receivedAt)} 上报`
        : f.title || INBOUND_KINDS[f.kind] || "消息";
    const Z =
      f.kind === "heartbeat"
        ? (f.statusReason && INBOUND_SKIP_REASONS[f.statusReason]) || ""
        : `${formatShortTime2(f.receivedAt)}${f.summary ? ` · ${f.summary}` : ""}`;
    return (
      <div className="notif-box" key={f.id}>
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex flex-col gap-0.5">
            <div className="notif-rule-cond-primary">{K}</div>
            {Z ? <div className="notif-muted-text">{Z}</div> : null}
          </div>
          <div className="inline-flex items-center gap-2 shrink-0">
            <Badge tone={y.tone}>{f.statusReason === "late" ? "迟到" : y.label}</Badge>
            {x ? (
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={N}
                onClick={() =>
                  F((ee) => {
                    const nt = new Set(ee);
                    if (nt.has(f.id)) {
                      nt.delete(f.id);
                    } else {
                      nt.add(f.id);
                    }
                    return nt;
                  })
                }
              >
                {N ? "收起" : "详情"}
              </Button>
            ) : null}
          </div>
        </div>
        {N ? (
          <div className="notif-inbound-msg-body">
            <KeyValueGrid
              items={[
                {
                  key: "kind",
                  label: "类型",
                  value: INBOUND_KINDS[f.kind] || f.kind,
                },
                {
                  key: "level",
                  label: "级别",
                  value: f.level || "—",
                },
                {
                  key: "bizKey",
                  label: "业务 Key",
                  value: f.bizKey || "—",
                  mono: true,
                },
                {
                  key: "reason",
                  label: "说明",
                  value: (f.statusReason && INBOUND_SKIP_REASONS[f.statusReason]) || f.statusReason || "—",
                },
                {
                  key: "at",
                  label: "接收时间",
                  value: formatShortTime2(f.receivedAt),
                  mono: true,
                },
                ...(f.lastError
                  ? [
                      {
                        key: "err",
                        label: "错误",
                        value: <span className="notif-text-danger">{f.lastError}</span>,
                        fullWidth: true,
                      },
                    ]
                  : []),
              ]}
            />
            {f.extra && Object.keys(f.extra).length > 0 ? (
              <div className="flex flex-col gap-1">
                <div className="notif-muted-text">其余字段</div>
                <pre className="notif-pre">{JSON.stringify(f.extra, null, 2)}</pre>
              </div>
            ) : null}
            {detail && detail.lastMessageId === f.id && detail.sample ? (
              <div className="flex flex-col gap-1">
                <div className="notif-muted-text">原文样本</div>
                <pre className="notif-pre">{detail.sample}</pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };
  const w = () => b(false);
  const P = G.busy || ae.busy;
  const B = ce.loading && !Ie && !ce.error;
  return (
    <div className="flex flex-col gap-4">
      <Card
        title="接收入口"
        subtitle="外部系统把消息推到专属地址，按「接收消息」「心跳超时」规则发出"
        actions={
          <Button variant="primary" size="sm" icon="add" onClick={$e}>
            新建入口
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <SubTabs
            variant="pill"
            size="sm"
            ariaLabel="接收入口类型"
            value={i}
            onChange={a}
            items={[
              {
                id: "all",
                label: "全部",
                count: B ? undefined : Ce.all,
                countLoading: B,
              },
              {
                id: "webhook",
                label: "Webhook",
                count: B ? undefined : Ce.webhook,
                countLoading: B,
              },
              {
                id: "heartbeat",
                label: "心跳",
                count: B ? undefined : Ce.heartbeat,
                countLoading: B,
              },
            ]}
          />
          <ListToolbar
            search={l}
            onSearchChange={o}
            searchPlaceholder="搜索入口名称、来源或服务器"
            searchAriaLabel="搜索接收入口"
            actions={
              <Button size="sm" icon="refresh" disabled={ce.loading} onClick={() => void be(true)}>
                刷新
              </Button>
            }
          />
          {ce.error && !Ie && !ce.loading ? (
            <R_2 error={ce.error} fallbackTitle="接收入口读取失败" onRetry={() => void ce.reload()} />
          ) : (
            <>
              <DataTable
                layout="fixed"
                rows={me.pageRows}
                columns={re}
                rowKey={(f) => f.id}
                loading={ce.loading && !Ie}
                skeletonCount={4}
                ariaLabel="接收入口列表"
                empty={
                  _e.length > 0
                    ? {
                        title: "没有匹配的入口",
                        action: {
                          label: "清除筛选",
                          onClick: () => {
                            o("");
                            a("all");
                          },
                        },
                      }
                    : {
                        title: "暂无接收入口",
                        action: {
                          label: "新建入口",
                          onClick: $e,
                        },
                      }
                }
              />
              {me.totalItems > 0 ? (
                <Pagination
                  totalItems={me.totalItems}
                  currentPage={me.page}
                  pageSize={me.pageSize}
                  ariaLabel="接收入口分页"
                  onPageChange={me.setPage}
                  onPageSizeChange={me.setPageSize}
                />
              ) : null}
            </>
          )}
        </div>
      </Card>
      <Drawer
        open={m}
        title={r ? "入口已创建" : "新建接收入口"}
        size="normal"
        busy={S.busy}
        dirty={dirty}
        discardTitle="未保存更改"
        discardMessage="关闭后当前填写的入口信息不会保留。"
        onClose={w}
        footer={
          r ? (
            <FormDrawerFooter submitLabel="完成" submitIcon="success" onSubmit={w} />
          ) : (
            <FormDrawerFooter
              cancelLabel="取消"
              submitLabel="创建入口"
              busy={S.busy}
              onCancel={w}
              onSubmit={() => void Ae()}
            />
          )
        }
      >
        {r ? (
          <div className="admin-form-stack">
            <EndpointAddress detail={r} />
            <div className="notif-row-box">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="notif-rule-cond-primary">
                  {r.lastReceivedAt ? "已接收首条消息" : "等待首条消息"}
                </span>
                <span className="notif-muted-text">
                  {r.lastReceivedAt
                    ? formatRelativeTime(r.lastReceivedAt, Date.now(), "—")
                    : r.kind === "heartbeat"
                      ? "在目标机器执行上报命令后自动更新"
                      : "向该地址推送一条测试消息后自动更新"}
                </span>
              </div>
              <Badge tone={r.lastReceivedAt ? "success" : "info"} dot>
                {r.lastReceivedAt ? "已接收" : "等待中"}
              </Badge>
            </div>
          </div>
        ) : (
          <div className="admin-form-stack">
            <FormField label="接收类型" required>
              <div className="flex flex-col gap-3">
                {[
                  {
                    kind: "webhook",
                    label: "Webhook",
                    items: (ne.length > 0 ? ne : DEFAULT_SOURCES).filter((f) => f.kind === "webhook"),
                  },
                  {
                    kind: "heartbeat",
                    label: "心跳",
                    items: (ne.length > 0 ? ne : DEFAULT_SOURCES).filter((f) => f.kind === "heartbeat"),
                  },
                ]
                  .filter((f) => f.items.length > 0)
                  .map((f) => (
                    <div className="flex flex-col gap-2" data-inbound-source-group={f.kind} key={f.kind}>
                      <div className="notif-section-label">{f.label}</div>
                      <div className="notif-picker-grid">
                        {f.items.map((x) => {
                          const y = SOURCE_META[x.id];
                          const N = y?.icon || (x.kind === "heartbeat" ? "heartbeat" : "webhook");
                          const K = y?.desc || "";
                          const Z = p.sourceId === x.id && p.kind === x.kind;
                          return (
                            <button
                              type="button"
                              className="notif-type-tile notif-preset-item"
                              aria-pressed={Z}
                              onClick={() =>
                                g((ee) => ({
                                  ...ee,
                                  sourceId: x.id,
                                  kind: x.kind,
                                }))
                              }
                              key={`${x.kind}:${x.id}`}
                            >
                              <span className="notif-rule-thumb">
                                <I_2 name={N} size="base" tone="muted" />
                              </span>
                              <span className="min-w-0 flex flex-col gap-0.5">
                                <span className="notif-rule-name">{x.label}</span>
                                {K ? <span className="notif-muted-text">{K}</span> : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
              </div>
            </FormField>
            <FormField label="入口名称" htmlFor="notif-in-name" required>
              <Input
                id="notif-in-name"
                maxLength={64}
                value={p.name}
                placeholder="如 生产备份任务"
                onChange={(f) =>
                  g((x) => ({
                    ...x,
                    name: f.target.value,
                  }))
                }
              />
            </FormField>
            {p.kind === "heartbeat" ? (
              <HeartbeatFields
                idPrefix="notif-in"
                value={p.hb}
                serverOptions={serverOptions}
                onChange={(f) =>
                  g((x) => ({
                    ...x,
                    hb: {
                      ...x.hb,
                      ...f,
                    },
                  }))
                }
              />
            ) : null}
          </div>
        )}
      </Drawer>
      <Drawer
        open={!!C}
        title={detail ? detail.name : "接收入口详情"}
        size="wide"
        busy={P}
        dirty={isDirty}
        discardTitle="未保存更改"
        discardMessage="关闭后本次修改不会保存。"
        onClose={ue}
        footer={
          detail ? (
            <FormDrawerFooter
              left={
                <Button tone="danger" disabled={P} onClick={() => void Q(detail)}>
                  删除入口
                </Button>
              }
              extra={
                <Button icon="rotate-key" disabled={P} onClick={() => void T()}>
                  重新生成地址
                </Button>
              }
              submitLabel="保存修改"
              busy={G.busy}
              submitDisabled={!isDirty || ae.busy}
              onSubmit={() => void Pe()}
            />
          ) : undefined
        }
      >
        {de.loading && !detail ? (
          <CA_2 count={5} />
        ) : detail ? (
          <div className="admin-form-stack">
            {detail.kind === "heartbeat"
              ? (() => {
                  const f = HEARTBEAT_STATES[detail.status] || {
                    tone: "neutral",
                    label: detail.status,
                  };
                  const x = detail.sid ? servers.find((K) => K.sid === detail.sid) : null;
                  const y = detail.dueAt ? formatShortTime2(detail.dueAt) : "—";
                  const N =
                    detail.status === "paused" ||
                    detail.hbState === "paused" ||
                    detail.hbState === "waiting" ||
                    detail.hbState === "regrace";
                  return (
                    <div
                      className="notif-row-box"
                      data-heartbeat-status-bar="true"
                      data-hb-state={detail.hbState || undefined}
                    >
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="inline-flex items-center gap-2 notif-rule-cond-primary">
                          <span>当前状态</span>
                          <Badge tone={f.tone} dot>
                            {f.label}
                          </Badge>
                        </span>
                        <span className="notif-muted-text">
                          {nextDeadlineText(detail, x?.name || null, y)}
                        </span>
                      </div>
                      {!N && detail.enabled && detail.dueAt && detail.status !== "missed" ? (
                        <span className="notif-muted-text">
                          {"下次截止 "}
                          {y}
                        </span>
                      ) : null}
                    </div>
                  );
                })()
              : null}
            {detail.status === "missed" ? (
              <Banner tone="danger">
                {scheduleText(detail.schedule)}
                {" 截止前未收到上报"}
              </Banner>
            ) : null}
            {detail.enabled ? null : <Banner tone="warning">入口已停用，原地址当前不接收消息</Banner>}
            <EndpointAddress detail={detail} />
            <FormField label="名称" htmlFor="notif-ind-name">
              <Input
                id="notif-ind-name"
                maxLength={64}
                value={draft.name}
                onChange={(f) =>
                  patch({
                    name: f.target.value,
                  })
                }
              />
            </FormField>
            {detail.kind === "heartbeat" ? (
              <HeartbeatFields
                idPrefix="notif-ind"
                value={draft}
                serverOptions={serverOptions}
                dueAt={detail.dueAt}
                onChange={patch}
              />
            ) : null}
            {detail.kind === "webhook" ? (
              <div className="notif-row-box" data-webhook-field-mapping="true">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="notif-rule-cond-primary">字段映射</span>
                  <span className="notif-muted-text admin-mono">
                    {detail.source === "json"
                      ? "title · content/message/msg · level · key · status"
                      : detail.sourceLabel}
                  </span>
                </div>
                <span className="notif-muted-text">{detail.sourceLabel}</span>
              </div>
            ) : null}
            <div className="notif-row-box">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="notif-rule-cond-primary">当前投递渠道</span>
                <span className="notif-muted-text">
                  由「{detail.kind === "heartbeat" ? "心跳超时" : "接收消息"}
                  」内置规则控制
                </span>
              </div>
              <span className="notif-muted-text">{deliveryChannelsText(detail)}</span>
            </div>
            {detail.kind === "heartbeat" ? (
              <>
                <div className="notif-section-label">最近 7 次上报</div>
                {(detail.recentHeartbeats || []).length === 0 ? (
                  <S_3 kind="empty" size="compact" title="尚未收到上报" />
                ) : (
                  <div className="flex flex-col gap-2">
                    {(detail.recentHeartbeats || []).map((f) => ye(f, false))}
                  </div>
                )}
              </>
            ) : null}
            <div className="notif-section-label">
              {detail.kind === "heartbeat" ? "超时与恢复记录" : "最近接收消息"}
            </div>
            {(detail.recentMessages || []).length === 0 ? (
              <S_3 kind="empty" size="compact" title="暂无接收消息" />
            ) : (
              <div className="flex flex-col gap-2">
                {(detail.recentMessages || []).map((f) => ye(f, true))}
              </div>
            )}
          </div>
        ) : null}
      </Drawer>
      {dialog}
    </div>
  );
}
const QUIET_DAY_SETS = {
  all: [0, 1, 2, 3, 4, 5, 6],
  workdays: [1, 2, 3, 4, 5],
  weekend: [0, 6],
};
const QUIET_DAY_OPTIONS = [
  {
    value: "all",
    label: "每天",
  },
  {
    value: "workdays",
    label: "工作日",
  },
  {
    value: "weekend",
    label: "周末",
  },
  {
    value: "custom",
    label: "自定义",
  },
];
const COOLDOWN_PRESETS = [
  {
    value: "0",
    label: "不限制",
  },
  {
    value: "600",
    label: "10 分钟",
  },
  {
    value: "1800",
    label: "30 分钟",
  },
  {
    value: "3600",
    label: "1 小时",
  },
];
const REPEAT_PRESETS = [
  {
    value: "3600",
    label: "1 小时",
  },
  {
    value: "14400",
    label: "4 小时",
  },
  {
    value: "43200",
    label: "12 小时",
  },
  {
    value: "86400",
    label: "24 小时",
  },
];
const ESCALATE_PRESETS = [
  {
    value: "900",
    label: "15 分钟",
  },
  {
    value: "1800",
    label: "30 分钟",
  },
  {
    value: "3600",
    label: "1 小时",
  },
];
const BANDWIDTH_FIELDS = [
  {
    key: "dir",
    label: "流量方向",
    kind: "select",
    options: [
      {
        value: "either",
        label: "任一方向",
      },
      {
        value: "in",
        label: "仅入站",
      },
      {
        value: "out",
        label: "仅出站",
      },
    ],
  },
  {
    key: "win",
    label: "统计窗口",
    kind: "select",
    options: [
      {
        value: "60",
        label: "1 分钟",
      },
      {
        value: "180",
        label: "3 分钟",
      },
      {
        value: "300",
        label: "5 分钟",
      },
    ],
  },
  {
    key: "th",
    label: "告警阈值（Mbps）",
    kind: "number",
    required: true,
    min: 0.001,
    max: 1000000,
    step: "any",
  },
  {
    key: "rec",
    label: "恢复门槛（Mbps）",
    kind: "number",
    required: true,
    min: 0,
    step: "any",
  },
  {
    key: "notifyRecovery",
    label: "恢复时发送通知",
    kind: "switch",
  },
];
const MTR_FIELDS = [
  {
    key: "host",
    label: "目标主机（域名或 IP）",
    kind: "text",
    required: true,
    mono: true,
    placeholder: "1.1.1.1",
  },
  {
    key: "schedule",
    label: "计划 ID（可选）",
    kind: "text",
    mono: true,
  },
];
const SERVICE_FIELDS = [
  {
    key: "failureMinutes",
    label: "连续失败判定时长（分钟，1–60）",
    kind: "number",
    required: true,
    min: 1,
    max: 60,
    hint: SERVICE_DOWN_HINT,
  },
];
const COMBO_METRIC_OPTIONS = Object.entries(COMBO_METRICS).map(([e, n]) => ({
  value: e,
  label: `${n.label}（${n.unit}）`,
}));
const COMPARE_OPTIONS = [
  {
    value: "gte",
    label: "≥",
  },
  {
    value: "lte",
    label: "≤",
  },
];
const DISK_SCOPE_OPTIONS = [
  {
    value: "all",
    label: "全部挂载点",
  },
  {
    value: "system",
    label: "仅系统盘",
  },
];
const COMBINE_OPTIONS = [
  {
    value: "all",
    label: "全部满足（且）",
  },
  {
    value: "any",
    label: "任一满足（或）",
  },
];
const SCOPE_MODE_OPTIONS = [
  {
    value: "all",
    label: "全部服务器",
  },
  {
    value: "groups",
    label: "选分组",
  },
  {
    value: "sids",
    label: "指定服务器",
  },
];
const DELIVERY_MODE_OPTIONS = [
  {
    value: "default",
    label: "跟随默认",
  },
  {
    value: "add",
    label: "默认并加发",
  },
  {
    value: "only",
    label: "只发指定",
  },
];
const PREVIEW_MODES = [
  {
    value: "single",
    label: "单台",
  },
  {
    value: "batch",
    label: "多台同时",
  },
];
const PICKER_GROUPS = ["性能", "流量", "探测", "续费"];
const QUICK_THRESHOLD_TYPES = new Set([
  "stats-cpu",
  "stats-mem",
  "stats-disk",
  "stats-connections-total",
  "traffic-threshold",
]);
const toggleItem = (e, n) => {
  if (e.includes(n)) {
    return e.filter((s) => s !== n);
  }
  return [...e, n];
};
function PresetNumberField({
  id,
  label,
  groupAriaLabel,
  inputAriaLabel,
  presets,
  value,
  min,
  max,
  labelAction,
  onChange,
}) {
  const [b, p] = useState(() => !presets.some((g) => g.value === value));
  useEffect(() => {
    if (!presets.some((g) => g.value === value)) {
      p(true);
    }
  }, [presets, value]);
  return (
    <FormField label={label} htmlFor={id} labelAction={labelAction}>
      <div className="flex flex-col gap-2">
        <SegmentedControl
          role="group"
          ariaLabel={groupAriaLabel}
          value={b ? "__custom__" : value}
          options={[
            ...presets,
            {
              value: "__custom__",
              label: "自定义",
            },
          ]}
          onChange={(g) => {
            if (g === "__custom__") {
              p(true);
            } else {
              p(false);
              onChange(g);
            }
          }}
        />
        {b ? (
          <NumberInput
            id={id}
            min={min}
            max={max}
            aria-label={inputAriaLabel}
            value={value}
            onChange={(g) => onChange(g.target.value)}
          />
        ) : null}
      </div>
    </FormField>
  );
}
function ServerPicker({
  servers,
  allServers,
  query,
  placeholder,
  ariaLabel,
  selected,
  selectedPrefix = "已选",
  onQueryChange,
  onToggle,
}) {
  const m = useMemo(() => {
    const map = new Map();
    for (const p of allServers || servers) {
      map.set(p.sid, p.name);
    }
    return map;
  }, [allServers, servers]);
  return (
    <div className="flex flex-col gap-2">
      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label={`${selectedPrefix}列表`}>
          <span className="notif-muted-text">
            {selectedPrefix} {selected.length}
            {" 台："}
          </span>
          {selected.map((b) => {
            const p = m.get(b) || b;
            return (
              <span className="notif-rule-pill" key={b}>
                <span>{p}</span>
                <IconButton icon="close" label={`移除 ${p}`} onClick={() => onToggle(b)} />
              </span>
            );
          })}
        </div>
      ) : null}
      <Input
        type="search"
        value={query}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(b) => onQueryChange(b.target.value)}
      />
      <div className="notif-server-picker-list">
        {servers.length === 0 ? (
          <span className="notif-muted-text">没有匹配的服务器</span>
        ) : (
          servers.map((b) => (
            <Checkbox
              className="notif-check-chip"
              checked={selected.includes(b.sid)}
              label={b.name}
              onChange={() => onToggle(b.sid)}
              key={b.sid}
            />
          ))
        )}
      </div>
    </div>
  );
}
function DiskScopeField({ diskScope, diskExclusions, servers, onScopeChange, onExclusionsChange }) {
  const l = useMemo(
    () => [
      {
        value: "",
        label: "全部服务器",
      },
      ...servers.map((o) => ({
        value: o.sid,
        label: o.name,
      })),
    ],
    [servers],
  );
  return (
    <div className="admin-form-stack">
      <FormField label="硬盘范围">
        <SegmentedControl
          role="group"
          ariaLabel="硬盘范围"
          value={diskScope}
          options={DISK_SCOPE_OPTIONS}
          onChange={onScopeChange}
        />
      </FormField>
      <FormField
        label="排除硬盘"
        hint="填写不参与告警的挂载点路径（如 /boot、/data）"
        labelAction={
          <Button
            size="sm"
            variant="ghost"
            icon="add"
            onClick={() =>
              onExclusionsChange([
                ...diskExclusions,
                {
                  sid: "",
                  mount: "",
                },
              ])
            }
          >
            添加排除项
          </Button>
        }
      >
        {diskExclusions.length === 0 ? (
          <span className="notif-muted-text">未配置排除硬盘</span>
        ) : (
          <div className="flex flex-col gap-2">
            {diskExclusions.map((o, c) => (
              <div className="notif-disk-ex-row" key={c}>
                <Select
                  ariaLabel={`排除服务器 ${c + 1}`}
                  value={o.sid}
                  options={l}
                  onChange={(u) => {
                    const m = [...diskExclusions];
                    m[c] = {
                      ...o,
                      sid: u,
                    };
                    onExclusionsChange(m);
                  }}
                />
                <Input
                  mono
                  aria-label={`排除挂载点 ${c + 1}`}
                  placeholder="/data"
                  value={o.mount}
                  onChange={(u) => {
                    const m = [...diskExclusions];
                    m[c] = {
                      ...o,
                      mount: u.target.value,
                    };
                    onExclusionsChange(m);
                  }}
                />
                <IconButton
                  icon="close"
                  label="删除排除项"
                  onClick={() => onExclusionsChange(diskExclusions.filter((u, m) => m !== c))}
                />
              </div>
            ))}
          </div>
        )}
      </FormField>
    </div>
  );
}
// 指定服务器时，哪些事只按这条规则判断；没列出的是整个指标
const OWN_SCOPE_TEXT = {
  "stats-combo": "和其他组合条件规则互不影响",
  "monitor-tcping": "所选服务器到这些目标只按本规则判断，别的目标不受影响",
  "mtr-route-change": "所选服务器到这台主机只按本规则判断，别的主机不受影响",
  "server-renewal": "所选服务器的这几类提醒只按本规则发，没勾的不受影响",
};
function RuleDrawer({
  open,
  editingRule,
  allRules = [],
  overview,
  metadata,
  draftCacheRef,
  onDraftCacheChange,
  onClose,
  onSaved,
}) {
  const [m, b] = useState("pick");
  const [p, g] = useState(false);
  const [r, h] = useState(null);
  const [S, C] = useState(null);
  const [U, _] = useState("");
  const [A, k] = useState("");
  const [L, M] = useState("");
  const [O, $] = useState(false);
  const [F, G] = useState(false);
  const [ae, X] = useState([]);
  const se = useAsyncAction();
  const { confirm, dialog } = useConfirm();
  const [ce, Ee] = useState(false);
  const [Me, de] = useState("");
  const [_e, Ie] = useState("body");
  const [ne, R] = useState("single");
  const Ne = useRef(null);
  const Fe = useRef(null);
  const Re = useRef(null);
  const Ce = useRef(false);
  const De = useRef(new Map());
  const me = draftCacheRef ?? De;
  const be = useRef("");
  const ie = useRef("new");
  const Le = useRef(false);
  const H = (d) =>
    h(
      (v) =>
        v && {
          ...v,
          ...d,
        },
    );
  const $e = (d) =>
    h(
      (v) =>
        v && {
          ...v,
          scope: {
            ...v.scope,
            ...d,
          },
        },
    );
  const Ae = (d) =>
    h(
      (v) =>
        v && {
          ...v,
          delivery: {
            ...v.delivery,
            ...d,
          },
        },
    );
  const tt = (d) =>
    h(
      (v) =>
        v && {
          ...v,
          events: {
            ...v.events,
            ...d,
          },
        },
    );
  const ue = (d) =>
    h(
      (v) =>
        v && {
          ...v,
          params: {
            ...v.params,
            ...d,
          },
        },
    );
  const Qe = useQuery(fetchMessageCatalog, [], {
    enabled: open && !metadata.messageCatalog,
  });
  const catalog = metadata.messageCatalog || Qe.data || null;
  const T = (d) => {
    const v = d && Array.isArray(d.params.times) ? d.params.times : [];
    _(v.join(", "));
  };
  const Q = useRef(editingRule);
  Q.current = editingRule;
  const re = useRef(p);
  re.current = p;
  const ye = useRef(false);
  const w = editingRule ? String(editingRule.id) : null;
  useEffect(() => {
    if (!open) {
      ye.current = false;
      return;
    }
    const d = !ye.current;
    ye.current = true;
    if (!d && re.current) {
      return;
    }
    const Q_current = Q.current;
    X([]);
    k("");
    M("");
    g(false);
    $(false);
    Ee(false);
    de("");
    Ie("body");
    R("single");
    const E = Q_current ? String(Q_current.id) : "new";
    ie.current = E;
    const j = me.current.get(E);
    if (j) {
      Le.current = !!(j.draft.escalate && j.draft.escalateEvery !== j.draft.repeatEvery);
      be.current = j.baseline;
      h(j.draft);
      T(j.draft);
      C(E);
      b("edit");
      G(true);
      return;
    }
    G(false);
    if (Q_current) {
      const V = ruleToDraft(Q_current);
      Le.current = !!(V.escalate && V.escalateEvery !== V.repeatEvery);
      be.current = JSON.stringify(V);
      h(V);
      T(V);
      C(E);
      b("edit");
    } else {
      Le.current = false;
      be.current = "";
      h(null);
      _("");
      C(null);
      b("pick");
    }
  }, [open, w, me]);
  useEffect(() => {
    if (!open) {
      C(null);
    }
  }, [open]);
  useEffect(() => {
    if (!open || !r || m !== "edit") {
      return;
    }
    const d = p ? "new" : editingRule ? String(editingRule.id) : "new";
    if (S !== d) {
      return;
    }
    const v = JSON.stringify(r);
    const E = me.current.has(d);
    if (be.current && v === be.current) {
      me.current.delete(d);
      if (E) {
        onDraftCacheChange?.();
      }
    } else {
      me.current.set(d, {
        draft: r,
        baseline: be.current,
      });
      if (!E) {
        onDraftCacheChange?.();
      }
    }
  }, [open, r, S, m, p, editingRule, me, onDraftCacheChange]);
  const P = () => {
    me.current.delete(p ? "new" : ie.current);
    onDraftCacheChange?.();
    G(false);
    X([]);
    Ee(false);
    if (editingRule && !p) {
      const d = ruleToDraft(editingRule);
      be.current = JSON.stringify(d);
      h(d);
      T(d);
      C(String(editingRule.id));
      b("edit");
    } else {
      be.current = "";
      g(false);
      h(null);
      _("");
      C(null);
      b("pick");
    }
  };
  const B = useMemo(() => CHANNEL_KEYS.some((d) => overview.availability[d]), [overview.availability]);
  const servers_1 = useMemo(() => {
    const d = A.trim().toLowerCase();
    if (d) {
      return metadata.servers.filter(
        (v) => v.name.toLowerCase().includes(d) || v.sid.toLowerCase().includes(d),
      );
    }
    return metadata.servers;
  }, [metadata.servers, A]);
  const x = !!r?.builtinKey;
  const y = r?.builtinKey ? resolveBuiltinDef(r.builtinKey, r.builtinDef) : null;
  const N = (r && !x && RULE_TYPE_MAP.get(r.uiType)) || null;
  const K = r?.uiType === "service-status" || y?.scopeSubject === "service";
  const Z = useMemo(() => {
    if (r) {
      return overlapWarning(r, editingRule, p, allRules, metadata.servers);
    }
    return null;
  }, [r, editingRule, p, allRules, metadata.servers]);
  const ee = useMemo(() => {
    if (!r) {
      return null;
    }
    let d = editingRule && !p ? editingRule.monitorLink : null;
    if (r.uiType === "mtr-route-change" && editingRule && !p && d) {
      const v = editingRule.signal_json || {};
      const E = editingRule.scope_json || {};
      const j = String(v.targetHost ?? v.target_host ?? "").trim();
      const V = String(v.scheduleId ?? v.schedule_id ?? "").trim();
      const z = String(E.mode || (Array.isArray(E.sids) && E.sids.length ? "sids" : "all")) === r.scope.mode;
      const Y =
        JSON.stringify([...(Array.isArray(E.sids) ? E.sids.map(String) : [])].sort()) ===
        JSON.stringify([...r.scope.sids].sort());
      const rt =
        JSON.stringify([...(Array.isArray(E.groupIds) ? E.groupIds.map(String) : [])].sort()) ===
        JSON.stringify([...r.scope.groupIds].sort());
      const ct =
        JSON.stringify([...(Array.isArray(E.excludeSids) ? E.excludeSids.map(String) : [])].sort()) ===
        JSON.stringify([...r.scope.excludeSids].sort());
      if (r.host.trim() !== j || r.schedule.trim() !== V || !z || !Y || !rt || !ct) {
        d = null;
      }
    }
    return coverageHint(
      r,
      Z,
      metadata.servers,
      metadata.monitorTargets,
      metadata.httpTargets,
      metadata.monitorTargetsLoaded,
      d,
    );
  }, [
    r,
    Z,
    metadata.servers,
    metadata.monitorTargets,
    metadata.httpTargets,
    metadata.monitorTargetsLoaded,
    editingRule,
    p,
  ]);
  const nt = useMemo(
    () => usedServiceTargets(allRules, editingRule && !p ? editingRule.id : null),
    [allRules, editingRule, p],
  );
  const servers = useMemo(() => {
    if (!r) {
      return servers_1;
    }
    const d = Z?.candidates;
    if (!d) {
      return servers_1;
    }
    const v = new Set(r.scope.excludeSids);
    return servers_1.filter((E) => d.has(E.sid) || v.has(E.sid));
  }, [r, Z, servers_1]);
  const xt = (d) => {
    const v = newRuleDraft(d);
    be.current = "";
    h(v);
    _("");
    C("new");
    G(false);
    Ee(false);
    de("");
    X([]);
    Ce.current = true;
    b("edit");
  };
  useLayoutEffect(() => {
    if (!(!open || m !== "edit" || !Ce.current)) {
      Ce.current = false;
      Re.current?.focus({
        preventScroll: true,
      });
    }
  }, [open, m]);
  const je = async () => {
    if (
      !r ||
      (me.current.has("new") &&
        !(await confirm({
          title: "替换新建草稿？",
          message: "当前未保存的新规则将被替换。",
          confirmLabel: "替换",
          cancelLabel: "保留草稿",
          tone: "danger",
        })))
    ) {
      return;
    }
    const d = {
      ...r,
      name: `${r.name || N?.defaultName || ""}（副本）`,
      thresholdSource: undefined,
      thresholds:
        r.uiType === "traffic-threshold" && (!r.thresholds.length || r.thresholdSource === "server")
          ? ["80"]
          : r.thresholds,
    };
    be.current = "";
    g(true);
    h(d);
    C("new");
    G(false);
  };
  const ze = async () => {
    if (!r) {
      return;
    }
    const d = validateDraft(r);
    if (d.length > 0) {
      X(d);
      n_2(d[0], "error");
      return;
    }
    X([]);
    const v = draftToPayload(r, editingRule, p);
    const E = !!editingRule && !p;
    const j = await se.run(
      () => {
        if (E && editingRule) {
          return updateRule(editingRule.id, v);
        }
        return createRule(v);
      },
      {
        action: E ? "保存规则" : "创建规则",
        method: E ? "PUT" : "POST",
        successMessage: E ? "规则已保存" : undefined,
      },
    );
    if (j.ok) {
      const V = j.value;
      const z =
        V?.rule && typeof V.rule === "object" && "id" in V.rule
          ? V.rule
          : j.value && typeof j.value === "object" && "id" in j.value
            ? j.value
            : null;
      if (!E) {
        if (V?.operation === "merged") {
          n_2(`已合并到「${V.rule?.name || String(v.name || "")}」`, "success");
        } else if (V?.operation === "noop") {
          n_2("所选服务器已在规则中", "info");
        } else {
          n_2("规则已创建", "success");
        }
      }
      me.current.delete(p ? "new" : ie.current);
      onDraftCacheChange?.();
      G(false);
      onSaved(z);
      onClose();
    } else {
      if (
        d_1(j.error, E ? "保存规则" : "创建规则", {
          method: E ? "PUT" : "POST",
        }).kind === "unknown"
      ) {
        onSaved(null, true);
      }
    }
  };
  const We = useMemo(() => {
    if (r && catalog?.kinds) {
      return catalog.kinds[r.uiType] || [];
    }
    return [];
  }, [r, catalog]);
  const I = useMemo(() => {
    if (r) {
      return visibleSlots(r.uiType, We, r);
    }
    return [];
  }, [r, We]);
  const J = useMemo(() => I.find((d) => d.slot === Me) || I[0] || null, [I, Me]);
  const pe = (d) => {
    const v = catalog?.variables || {};
    return {
      icon: d.icon || "",
      title: renameTemplateVars(d.title || catalog?.defaultTitle || "{{type}} | {{server}}", v),
      body: renameTemplateVars(d.body, v),
    };
  };
  const Ve = (d, v) => r?.message?.[d.slot]?.[v] ?? pe(d)[v];
  const Ue = (slot) => {
    const v = r?.message?.[slot];
    return !!(v && (v.icon?.trim() || v.title?.trim() || v.body?.trim()));
  };
  const pt = (slot) => {
    const v = r?.message?.[slot];
    return !!(v && (v.icon !== undefined || v.title !== undefined || v.body !== undefined));
  };
  const Tt = (d, v, E) => {
    const j = pe(d);
    h((V) => {
      if (!V) {
        return V;
      }
      const z = {
        ...(V.message || {}),
      };
      const Y = {
        ...(z[d.slot] || {}),
      };
      if (E === j[v]) {
        delete Y[v];
      } else {
        Y[v] = E;
      }
      if (Object.keys(Y).length > 0) {
        z[d.slot] = Y;
      } else {
        delete z[d.slot];
      }
      return {
        ...V,
        message: z,
      };
    });
  };
  const Ti = (slot) => {
    h((v) => {
      if (!v) {
        return v;
      }
      const E = {
        ...(v.message || {}),
      };
      delete E[slot];
      return {
        ...v,
        message: E,
      };
    });
  };
  const $i = (slot, v) => {
    const E = _e === "title" ? "title" : "body";
    const j = E === "title" ? Ne.current : Fe.current;
    const V = Ve(slot, E);
    const z = `{{${v}}}`;
    const Y = j?.selectionStart ?? V.length;
    const rt = j?.selectionEnd ?? Y;
    Tt(slot, E, V.slice(0, Y) + z + V.slice(rt));
    if (j) {
      window.requestAnimationFrame(() => {
        j.focus();
        j.selectionStart = j.selectionEnd = Y + z.length;
      });
    }
  };
  const Yn = useMemo(() => {
    if (r) {
      return draftSummary(r, metadata, overview.policy.defaultChannels || []);
    }
    return null;
  }, [r, metadata, overview.policy.defaultChannels]);
  const Gn = useMemo(() => {
    if (!r || !N?.quietHours) {
      return [];
    }
    const r_maintenanceWindows = r.maintenanceWindows;
    return quietTimeline(r.quiet, r_maintenanceWindows);
  }, [r, N?.quietHours]);
  const title =
    editingRule && !p
      ? `编辑规则：${editingRule.name || y?.name || ""}`
      : p
        ? "复制为新规则"
        : "新建通知规则";
  const Qn =
    r?.builtinKey === "system-notice"
      ? "排除服务器仅对主机地址自动更新生效"
      : r?.uiType === "stats-disk"
        ? "每块硬盘单独判断，通知写明挂载点"
        : "";
  const hint = (() => {
    if (!r) {
      return "";
    }
    if (K) {
      const count =
        x && metadata.monitorTargetsLoaded === false
          ? ""
          : `生效 ${x ? metadata.httpTargets.filter((z) => !r.scope.excludeSids.includes(z.id)).length : r.scope.sids.length} 个，`;
      return `${count}${x ? "新加的服务自动包含" : "所选服务只按本规则判断，「服务异常」不再重复通知"}`;
    }
    const d = y?.name || N?.label || "同类";
    const needs = RULE_NEEDS[N?.apiType];
    const picked = r.scope.mode === "sids";
    const v =
      r.scope.mode === "all"
        ? "新加的服务器自动包含"
        : r.scope.mode === "groups"
          ? "新加入这些分组的服务器自动包含"
          : (OWN_SCOPE_TEXT[r.uiType] ??
            `所选服务器只按本规则判断，不再受全部/分组里${r.uiType === "stats-bandwidth" ? "同方向" : ""}的${d}规则约束`);
    const E = needs && !picked ? `，只含${needs.all}` : "";
    if (!Z) {
      return `${v}${E}`;
    }
    const V = picked
      ? []
      : Z.replaced.map(({ rule, topics, partial }) => {
          const Y = topics.map(
            (rt) =>
              RENEWAL_EVENT_LABELS[rt] || metadata.monitorTargets.find((ct) => ct.id === rt)?.name || rt,
          );
          const z = asObject(rule.signal_json).thresholdSource === "server" ? "（按各服务器的预警比例）" : "";
          return `${isSystemRule(rule) ? "内置的" : ""}「${rule.name}」${partial ? `里的${Y.join("、")}` : ""}${z}`;
        });
    const j = [
      V.length > 0 && `；会代替${V.slice(0, 3).join("、")}${V.length > 3 ? ` 等 ${V.length} 条规则` : ""}`,
      picked && Z.lacking > 0 && Z.count > 0 && `；另有 ${Z.lacking} 台${needs.lack}，不会提醒`,
      picked && Z.disabled > 0 && Z.count > 0 && `；另有 ${Z.disabled} 台已停用，不会提醒`,
      Z.takenOver > 0 && ` · ${Z.takenOver} 台另有专属${d}规则，按专属规则判断`,
    ]
      .filter(Boolean)
      .join("");
    if (metadata.serversLoaded === false) {
      return `${v}${E}${j}`;
    }
    // 还没选服务器、分组时先不提示
    const chosen = picked ? r.scope.sids : r.scope.mode === "groups" ? r.scope.groupIds : [""];
    const idle = chosen.length > 0 && Z.idle;
    return (
      <>
        {idle ? (
          <span className="notif-muted-text" data-tone="warning">
            {idle}
          </span>
        ) : (
          `生效 ${Z.count} 台`
        )}
        {`，${v}${E}${j}`}
      </>
    );
  })();
  return (
    <>
      <Drawer
        open={open}
        title={title}
        size="wide"
        busy={se.busy}
        onClose={onClose}
        footer={
          m === "edit" && r ? (
            <FormDrawerFooter
              left={
                <div className="min-w-0" data-rule-summary="true">
                  <div className="notif-rule-cond-primary">{Yn?.main || ""}</div>
                  <div className="notif-muted-text">{Yn?.meta || ""}</div>
                </div>
              }
              extra={
                editingRule && isEditableCustomRule(editingRule) && !p ? (
                  <Button size="sm" disabled={se.busy} onClick={() => void je()}>
                    复制新规则
                  </Button>
                ) : null
              }
              submitLabel={editingRule && !p ? "保存修改" : "创建规则"}
              busy={se.busy}
              onCancel={onClose}
              onSubmit={() => void ze()}
            />
          ) : undefined
        }
      >
        {m === "pick" ? (
          <div className="admin-form-stack">
            <p className="notif-muted-text" data-picker-builtin-hint>
              掉线、新服务器接入等系统规则已默认开启，在规则列表里编辑即可
            </p>
            {PICKER_GROUPS.map((d) => (
              <section className="flex flex-col gap-2" key={d}>
                <h3 className="notif-section-label">{d}</h3>
                <div className="notif-picker-grid">
                  {RULE_TYPES.filter((v) => v.group === d).map((v) => (
                    <button type="button" className="notif-type-tile" onClick={() => xt(v.id)} key={v.id}>
                      <span className="notif-rule-thumb">
                        <I_2 name={v.icon} size="base" tone="muted" />
                      </span>
                      <span className="min-w-0 flex flex-col gap-0.5">
                        <span className="notif-rule-name">{v.label}</span>
                        <span className="notif-muted-text">{v.description}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : r ? (
          <div className="admin-form-stack">
            {F ? (
              <Banner
                tone="info"
                actions={
                  <Button size="sm" variant="ghost" onClick={P}>
                    {editingRule && !p ? "放弃未保存更改" : "重新开始"}
                  </Button>
                }
              >
                已恢复上次未保存的草稿
              </Banner>
            ) : null}
            {ae.length > 0 ? <Banner tone="danger">{ae.join("；")}</Banner> : null}
            <div className="notif-row-box">
              <div className="min-w-0 flex flex-col gap-0.5">
                <div className="inline-flex items-center gap-2 notif-rule-name">
                  <I_2 name={y?.icon || N?.icon || "bell"} size="base" tone="accent" />
                  <span>{y?.name || N?.label || r.uiType}</span>
                  {x ? <Badge tone="neutral">系统内置</Badge> : null}
                </div>
                {Qn ? <span className="notif-muted-text">{Qn}</span> : null}
              </div>
              {editingRule ? null : (
                <Button size="sm" variant="ghost" onClick={() => b("pick")}>
                  更换指标
                </Button>
              )}
            </div>
            {x && y ? (
              <div className="admin-form-stack">
                {y.events.length > 1 ? (
                  <FormField label="触发事件">
                    <div className="flex flex-wrap gap-2">
                      {y.events.map((d) => {
                        const v = !!r.lockedParams[`events.${d.key}`];
                        return (
                          <span
                            className="inline-flex"
                            data-tooltip={
                              v ? `由环境变量 ${r.lockedParams[`events.${d.key}`]} 锁定` : undefined
                            }
                            key={d.key}
                          >
                            <Checkbox
                              className="notif-check-chip"
                              checked={r.events[d.key] === true}
                              disabled={v}
                              label={d.label}
                              onChange={(E) =>
                                tt({
                                  [d.key]: E,
                                })
                              }
                            />
                          </span>
                        );
                      })}
                    </div>
                  </FormField>
                ) : null}
                {Object.keys(y.params).map((d) => {
                  const v = r.lockedParams[`params.${d}`];
                  const E = PARAM_LABELS[d];
                  const j = E?.label || d;
                  if (d === "times") {
                    return (
                      <FormField
                        label={j}
                        htmlFor={`notif-bp-${d}`}
                        hint="格式 HH:MM，多个用逗号分隔"
                        key={d}
                      >
                        <Input
                          id={`notif-bp-${d}`}
                          mono
                          value={U}
                          placeholder="09:00, 21:00"
                          onChange={(ct) => {
                            const value = ct.target.value;
                            _(value);
                            ue({
                              times: value
                                .split(/[,，、\s]+/)
                                .map(($t) => $t.trim())
                                .filter(Boolean),
                            });
                          }}
                        />
                      </FormField>
                    );
                  }
                  const V = PARAM_RANGES[d];
                  const z = E?.scale || 1;
                  const Y = r.params[d];
                  const rt =
                    Y === "" || Y === undefined || Y === null
                      ? ""
                      : z !== 1 && Number.isFinite(Number(Y))
                        ? String(Math.round((Number(Y) / z) * 1000) / 1000)
                        : String(Y);
                  return (
                    <FormField
                      label={j}
                      htmlFor={`notif-bp-${d}`}
                      hint={v ? `由环境变量 ${v} 锁定` : E?.hint}
                      key={d}
                    >
                      <NumberInput
                        id={`notif-bp-${d}`}
                        step="1"
                        min={V ? Math.round((V[0] / z) * 1000) / 1000 : undefined}
                        max={V ? Math.round((V[1] / z) * 1000) / 1000 : undefined}
                        disabled={!!v}
                        value={rt}
                        onChange={(ct) => {
                          const value = ct.target.value;
                          const $t =
                            value === ""
                              ? ""
                              : z !== 1 && Number.isFinite(Number(value))
                                ? Math.round(Number(value) * z * 1000000) / 1000000
                                : value;
                          ue({
                            [d]: $t,
                          });
                        }}
                      />
                    </FormField>
                  );
                })}
                {r.builtinKey === "system-notice" && r.readOnlyLogSpace ? (
                  <Banner tone="info">
                    日志空间提醒线：
                    {[r.readOnlyLogSpace.warning, r.readOnlyLogSpace.critical]
                      .filter((d) => typeof d === "number" && Number.isFinite(d) && d > 0)
                      .map((d) => formatBytesOr(d))
                      .join(" / ") || "按部署配置"}
                    ，由部署配置（LOG_DISK_WARNING、LOG_DISK_CRITICAL）决定
                  </Banner>
                ) : null}
              </div>
            ) : null}
            {!x && QUICK_THRESHOLD_TYPES.has(r.uiType) ? (
              <div className="admin-form-stack">
                {r.uiType === "traffic-threshold" && r.thresholdSource === "server" ? (
                  <Banner tone="info">
                    已用流量达到各服务器的「流量预警阈值」时提醒，用完时再提醒一次。月周期跟随各服务器的「周期流量」设置（UTC+8）。比例在服务器编辑页设置，改了立即生效；某台要单独设置时，新建一条指定该服务器的流量规则即可接管它。
                  </Banner>
                ) : (
                  <>
                    <FormField
                      label={`告警阈值（${N?.unit || ""}）`}
                      required
                      hint={
                        r.uiType === "traffic-threshold"
                          ? r.trafficPeriod === "daily"
                            ? "当日零点起（UTC+8）；用完时再提醒一次"
                            : r.trafficPeriod === "weekly"
                              ? "本周一零点起（UTC+8）；用完时再提醒一次"
                              : "月周期跟随各服务器的「周期流量」设置（UTC+8）；用完时再提醒一次"
                          : undefined
                      }
                      labelAction={
                        r.thresholds.length < 5 ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="add"
                            onClick={() =>
                              H({
                                thresholds: [...(r.thresholds.length ? r.thresholds : [""]), ""],
                              })
                            }
                          >
                            添加阈值
                          </Button>
                        ) : null
                      }
                    >
                      <div className="flex flex-wrap gap-2">
                        {(r.thresholds.length ? r.thresholds : [""]).map((d, v) => (
                          <div className="notif-threshold-item" key={v}>
                            <NumberInput
                              min={1}
                              max={N?.thresholdMax}
                              value={d}
                              placeholder={N?.unit || "数值"}
                              aria-label={`阈值 ${v + 1}`}
                              onChange={(E) => {
                                const thresholds = r.thresholds.length ? [...r.thresholds] : [""];
                                thresholds[v] = E.target.value;
                                H({
                                  thresholds,
                                });
                              }}
                            />
                            {r.thresholds.length > 1 ? (
                              <IconButton
                                icon="close"
                                label="删除阈值"
                                onClick={() =>
                                  H({
                                    thresholds: r.thresholds.filter((E, j) => j !== v),
                                  })
                                }
                              />
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </FormField>
                  </>
                )}
                {r.uiType === "traffic-threshold" ? (
                  <div className="flex flex-wrap gap-2">
                    {r.trafficPeriod !== "daily" ? (
                      <Checkbox
                        className="notif-check-chip"
                        checked={r.forecast}
                        label="预计 3 天内耗尽提前预警"
                        onChange={(forecast) =>
                          H({
                            forecast,
                          })
                        }
                      />
                    ) : null}
                    <Checkbox
                      className="notif-check-chip"
                      checked={r.notifyPeriodReset}
                      label="新周期重置通知"
                      onChange={(notifyPeriodReset) =>
                        H({
                          notifyPeriodReset,
                        })
                      }
                    />
                  </div>
                ) : null}
                {r.uiType === "stats-disk" ? (
                  <DiskScopeField
                    diskScope={r.diskScope}
                    diskExclusions={r.diskExclusions}
                    servers={metadata.servers}
                    onScopeChange={(d) =>
                      H({
                        diskScope: d,
                      })
                    }
                    onExclusionsChange={(d) =>
                      H({
                        diskExclusions: d,
                      })
                    }
                  />
                ) : null}
              </div>
            ) : null}
            {!x && r.uiType === "stats-bandwidth" ? (
              <FormFields
                idPrefix="notif-bw"
                fields={BANDWIDTH_FIELDS}
                values={{
                  dir: r.direction,
                  win: String(r.window),
                  th: r.thresholds[0] || "",
                  rec: r.recoveryMbps,
                  notifyRecovery: r.notifyRecovery,
                }}
                onChange={(d, v) => {
                  if (d === "dir") {
                    H({
                      direction: v === "in" || v === "out" ? v : "either",
                    });
                  } else if (d === "win") {
                    H({
                      window: Number(v),
                    });
                  } else if (d === "th") {
                    const E = String(v);
                    const recoveryMbps = r.bandwidthAutoRecovery
                      ? E.trim() === ""
                        ? ""
                        : Number.isFinite(Number(E))
                          ? String(Math.round(Number(E) * 90) / 100)
                          : r.recoveryMbps
                      : r.recoveryMbps;
                    H({
                      thresholds: [E],
                      ...(r.bandwidthAutoRecovery
                        ? {
                            recoveryMbps,
                          }
                        : {}),
                    });
                  } else {
                    if (d === "rec") {
                      H({
                        recoveryMbps: String(v),
                        bandwidthAutoRecovery: false,
                      });
                    } else if (d === "notifyRecovery") {
                      H({
                        notifyRecovery: !!v,
                      });
                    }
                  }
                }}
              />
            ) : null}
            {!x && r.uiType === "stats-combo" ? (
              <div className="admin-form-stack">
                <FormField
                  label="组合方式"
                  labelAction={
                    r.comboItems.length < 4 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="add"
                        onClick={() =>
                          H({
                            comboItems: [
                              ...r.comboItems,
                              {
                                metric: "mem",
                                op: "gte",
                                value: 85,
                              },
                            ],
                          })
                        }
                      >
                        添加条件
                      </Button>
                    ) : null
                  }
                >
                  <SegmentedControl
                    role="group"
                    ariaLabel="组合方式"
                    value={r.combine}
                    options={COMBINE_OPTIONS}
                    onChange={(combine) =>
                      H({
                        combine,
                      })
                    }
                  />
                </FormField>
                <div className="flex flex-col gap-2">
                  {r.comboItems.map((d, v) => (
                    <div className="notif-combo-row" key={v}>
                      <Select
                        ariaLabel={`指标 ${v + 1}`}
                        value={d.metric}
                        options={COMBO_METRIC_OPTIONS}
                        onChange={(metric) => {
                          const j = [...r.comboItems];
                          j[v] = {
                            ...d,
                            metric,
                          };
                          H({
                            comboItems: j,
                          });
                        }}
                      />
                      <Select
                        ariaLabel={`比较 ${v + 1}`}
                        value={d.op}
                        options={COMPARE_OPTIONS}
                        popoverMinWidth={96}
                        onChange={(E) => {
                          const j = [...r.comboItems];
                          j[v] = {
                            ...d,
                            op: E === "lte" ? "lte" : "gte",
                          };
                          H({
                            comboItems: j,
                          });
                        }}
                      />
                      <NumberInput
                        min={0}
                        step="any"
                        aria-label={`数值 ${v + 1}`}
                        value={String(d.value)}
                        onChange={(E) => {
                          const j = [...r.comboItems];
                          j[v] = {
                            ...d,
                            value: E.target.value,
                          };
                          H({
                            comboItems: j,
                          });
                        }}
                      />
                      {r.comboItems.length > 1 ? (
                        <IconButton
                          icon="close"
                          label="删除条件"
                          onClick={() =>
                            H({
                              comboItems: r.comboItems.filter((E, j) => j !== v),
                            })
                          }
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
                {r.comboItems.some((d) => d.metric === "disk") ? (
                  <DiskScopeField
                    diskScope={r.diskScope}
                    diskExclusions={r.diskExclusions}
                    servers={metadata.servers}
                    onScopeChange={(d) =>
                      H({
                        diskScope: d,
                      })
                    }
                    onExclusionsChange={(d) =>
                      H({
                        diskExclusions: d,
                      })
                    }
                  />
                ) : null}
              </div>
            ) : null}
            {!x && r.uiType === "service-status" ? (
              <FormFields
                idPrefix="notif-svc"
                fields={SERVICE_FIELDS}
                values={{
                  failureMinutes: r.failureMinutes,
                }}
                onChange={(d, v) =>
                  H({
                    failureMinutes: String(v),
                  })
                }
              />
            ) : null}
            {!x && r.uiType === "monitor-tcping"
              ? (() => {
                  const d = r.target
                    .split(",")
                    .map((Y) => Y.trim())
                    .filter(Boolean);
                  const metadata_monitorTargets = metadata.monitorTargets;
                  const E = new Map(metadata_monitorTargets.map((Y) => [Y.id, Y]));
                  const j = d
                    .filter((Y) => !E.has(Y))
                    .map((Y) => ({
                      id: Y,
                      name: metadata.monitorTargetsLoaded === false ? "目标名称暂不可用" : "已删除的目标",
                      detail: Y,
                    }));
                  const V = L.trim().toLowerCase();
                  const z = [...metadata_monitorTargets, ...j].filter(
                    (Y) => !V || `${Y.name} ${Y.detail || ""}`.toLowerCase().includes(V),
                  );
                  return (
                    <div className="admin-form-stack">
                      <FormField
                        label="监控目标"
                        required
                        hint={
                          metadata.monitorTargetsLoaded === false
                            ? "目标列表暂不可用（需网络质量权限或服务异常），可直接填写目标 ID"
                            : d.length > 0
                              ? `已选：${d.map((Y) => E.get(Y)?.name || Y).join("、")}`
                              : "勾选要监控的 TCPing / Ping 目标"
                        }
                      >
                        {metadata_monitorTargets.length > 0 || j.length > 0 ? (
                          <div className="flex flex-col gap-2">
                            <Input
                              type="search"
                              value={L}
                              placeholder="搜索监控目标名称或地址"
                              aria-label="搜索监控目标"
                              onChange={(Y) => M(Y.target.value)}
                            />
                            <div className="notif-server-picker-list">
                              {z.length === 0 ? (
                                <span className="notif-muted-text">没有匹配的监控目标</span>
                              ) : (
                                z.map((Y) => {
                                  const ct = E.has(Y.id)
                                    ? bindingLabel(Y)
                                    : {
                                        label:
                                          metadata.monitorTargetsLoaded === false ? "暂不可用" : "已删除",
                                        empty: true,
                                      };
                                  return (
                                    <span className="inline-flex" data-tooltip={Y.detail} key={Y.id}>
                                      <Checkbox
                                        className="notif-check-chip"
                                        checked={d.includes(Y.id)}
                                        label={
                                          <>
                                            <span>{Y.name}</span>
                                            <span
                                              className="notif-chip-note"
                                              data-tone={ct.empty ? "warning" : undefined}
                                            >
                                              {ct.label}
                                            </span>
                                          </>
                                        }
                                        onChange={() =>
                                          H({
                                            target: toggleItem(d, Y.id).join(","),
                                          })
                                        }
                                      />
                                    </span>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        ) : metadata.monitorTargetsLoaded === false ? (
                          <Input
                            id="notif-tcping-target"
                            mono
                            value={r.target}
                            placeholder="target-1,target-2"
                            onChange={(Y) =>
                              H({
                                target: Y.target.value,
                              })
                            }
                          />
                        ) : (
                          <div className="notif-row-box">
                            <span className="notif-muted-text">
                              暂无 TCPing / Ping 监控目标。告警规则仅监听已有监控，不会自动新增探测。
                            </span>
                            <a
                              className="ds-button"
                              data-variant="primary"
                              data-size="sm"
                              href="/admin/monitor?open=1#monitor-targets"
                            >
                              去新建监控目标
                            </a>
                          </div>
                        )}
                      </FormField>
                      <div className="admin-form-grid">
                        <FormField label="延迟阈值（ms）" htmlFor="notif-tcping-lat" required>
                          <NumberInput
                            id="notif-tcping-lat"
                            min={1}
                            value={r.latency}
                            onChange={(Y) =>
                              H({
                                latency: Y.target.value,
                              })
                            }
                          />
                        </FormField>
                        <FormField label="失败率阈值（%，留空不启用）" htmlFor="notif-tcping-fail">
                          <NumberInput
                            id="notif-tcping-fail"
                            min={1}
                            max={100}
                            value={r.failures}
                            placeholder="如 20"
                            onChange={(Y) =>
                              H({
                                failures: Y.target.value,
                              })
                            }
                          />
                        </FormField>
                      </div>
                    </div>
                  );
                })()
              : null}
            {!x && r.uiType === "mtr-route-change" ? (
              <FormFields
                idPrefix="notif-mtr"
                fields={MTR_FIELDS}
                values={{
                  host: r.host,
                  schedule: r.schedule,
                }}
                onChange={(d, v) =>
                  H({
                    [d]: String(v),
                  })
                }
              />
            ) : null}
            {!x && r.uiType === "server-renewal" ? (
              <div className="admin-form-stack">
                <FormField label="到期前提醒" hint="适用于已填到期时间的服务器">
                  <Checkbox
                    className="notif-check-chip"
                    checked={r.renewalEvents.includes("reminder")}
                    label={RENEWAL_EVENT_LABELS.reminder}
                    onChange={() =>
                      H({
                        renewalEvents: toggleItem(r.renewalEvents, "reminder"),
                      })
                    }
                  />
                </FormField>
                {r.renewalEvents.includes("reminder") ? (
                  <FormField label="提前提醒天数（逗号分隔，1–365）" htmlFor="notif-ren-days">
                    <Input
                      id="notif-ren-days"
                      value={r.renewalDays}
                      placeholder="7, 3, 1"
                      onChange={(d) =>
                        H({
                          renewalDays: d.target.value,
                        })
                      }
                    />
                  </FormField>
                ) : null}
                <FormField label="自动续费事件" hint="仅开启「到期自动续一期」的服务器生效">
                  <div className="flex flex-wrap gap-2">
                    {["success", "failed", "grace"].map((d) => (
                      <Checkbox
                        className="notif-check-chip"
                        checked={r.renewalEvents.includes(d)}
                        label={RENEWAL_EVENT_LABELS[d]}
                        onChange={() =>
                          H({
                            renewalEvents: toggleItem(r.renewalEvents, d),
                          })
                        }
                        key={d}
                      />
                    ))}
                  </div>
                </FormField>
                {r.renewalEvents.includes("grace") ? (
                  <FormField label="宽限期提醒间隔（小时，1–168）" htmlFor="notif-ren-grace">
                    <NumberInput
                      id="notif-ren-grace"
                      min={1}
                      max={168}
                      value={r.graceHours}
                      onChange={(d) =>
                        H({
                          graceHours: d.target.value,
                        })
                      }
                    />
                  </FormField>
                ) : null}
              </div>
            ) : null}
            {!x && SUSTAIN_TYPES.has(r.uiType)
              ? (() => {
                  const d = Number(r.sustain);
                  const v = THRESHOLD_TYPES.has(r.uiType);
                  const E = r.thresholds.map(Number).filter((z) => Number.isFinite(z) && z > 0);
                  const j = E.length ? Math.min(...E) : NaN;
                  const V = Number.isFinite(j) ? autoRecoverLine(r.uiType, j) : "";
                  return (
                    <div className="admin-form-stack">
                      <div className="admin-form-grid">
                        <FormField label="持续超标时长（分钟，0 为立即）" htmlFor="notif-sustain">
                          <NumberInput
                            id="notif-sustain"
                            min={0}
                            max={1440}
                            value={r.sustain}
                            onChange={(z) =>
                              H({
                                sustain: z.target.value,
                              })
                            }
                          />
                        </FormField>
                        {v ? (
                          <FormField
                            label={`恢复线（${N?.unit || ""}，可选）`}
                            htmlFor="notif-rec-below"
                            hint={d > 0 ? `低于它并保持 ${d} 分钟，才通知恢复` : "低于它就通知恢复"}
                          >
                            <NumberInput
                              id="notif-rec-below"
                              min={0}
                              value={r.recoveryBelow}
                              placeholder={V !== "" ? `自动 ${V}` : "留空自动计算"}
                              onChange={(z) =>
                                H({
                                  recoveryBelow: z.target.value,
                                })
                              }
                            />
                          </FormField>
                        ) : null}
                      </div>
                    </div>
                  );
                })()
              : null}
            {K ? (
              <FormField label={x ? "排除 HTTP 服务" : "生效 HTTP 服务"} required={!x} hint={hint}>
                {metadata.monitorTargetsLoaded === false ? (
                  <span className="notif-muted-text">HTTP 监控服务没有读取到，刷新页面再试</span>
                ) : metadata.httpTargets.length === 0 ? (
                  <div className="notif-row-box">
                    <span className="notif-muted-text">暂无 HTTP 监控服务</span>
                    <a
                      className="ds-button"
                      data-variant="ghost"
                      data-size="sm"
                      href="/admin/monitor?open=1#monitor-targets"
                    >
                      去新建 HTTP 监控
                    </a>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {metadata.httpTargets.map((d) => {
                      const v = x ? r.scope.excludeSids : r.scope.sids;
                      const E = x ? undefined : nt.get(d.id);
                      const j = !!(E && !v.includes(d.id));
                      const V = d.enabled === false;
                      const z = !V && d.bindingMode === "manual" && (d.bindingNodeIds?.length ?? 0) === 0;
                      return (
                        <Checkbox
                          className={
                            j ? "notif-check-chip notif-check-chip--unavailable" : "notif-check-chip"
                          }
                          checked={v.includes(d.id)}
                          disabled={j}
                          label={
                            <>
                              <span>{d.name}</span>
                              {E ? (
                                <span className="notif-chip-note">已属于「{E}」</span>
                              ) : V ? (
                                <span className="notif-chip-note" data-tone="warning">
                                  已暂停
                                </span>
                              ) : z ? (
                                <span className="notif-chip-note" data-tone="warning">
                                  未绑节点
                                </span>
                              ) : d.alertEnabled === false ? (
                                <span className="notif-chip-note" data-tone="warning">
                                  已关闭告警
                                </span>
                              ) : null}
                            </>
                          }
                          onChange={() =>
                            $e(
                              x
                                ? {
                                    excludeSids: toggleItem(v, d.id),
                                  }
                                : {
                                    sids: toggleItem(v, d.id),
                                  },
                            )
                          }
                          key={d.id}
                        />
                      );
                    })}
                  </div>
                )}
              </FormField>
            ) : !x || y?.scope ? (
              <FormField label={x ? "排除服务器" : "适用范围"} hint={hint}>
                <div className="flex flex-col gap-2">
                  {x ? null : (
                    <SegmentedControl
                      role="group"
                      ariaLabel="适用范围"
                      value={r.scope.mode}
                      options={SCOPE_MODE_OPTIONS}
                      onChange={(mode) =>
                        $e({
                          mode,
                        })
                      }
                    />
                  )}
                  {!x && r.scope.mode === "groups"
                    ? (() => {
                        const d = metadata.groupsLoaded === false ? "分组名称暂不可用" : "已删除的分组";
                        const v = [
                          ...metadata.groups,
                          ...r.scope.groupIds
                            .filter((E) => !metadata.groups.some((j) => j.id === E))
                            .map((E) => ({
                              id: E,
                              name: `${d} (${E})`,
                            })),
                        ];
                        return (
                          <div className="flex flex-wrap gap-2">
                            {v.length === 0 ? (
                              <span className="notif-muted-text">
                                {metadata.groupsLoaded === false
                                  ? "分组没有读取到，刷新页面再试"
                                  : "暂无分组"}
                              </span>
                            ) : (
                              v.map((E) => (
                                <Checkbox
                                  className="notif-check-chip"
                                  checked={r.scope.groupIds.includes(E.id)}
                                  label={E.name}
                                  onChange={() =>
                                    $e({
                                      groupIds: toggleItem(r.scope.groupIds, E.id),
                                    })
                                  }
                                  key={E.id}
                                />
                              ))
                            )}
                          </div>
                        );
                      })()
                    : null}
                  {metadata.servers.length > 0 ? (
                    !x && r.scope.mode === "sids" ? (
                      <ServerPicker
                        servers={servers_1}
                        allServers={metadata.servers}
                        query={A}
                        placeholder="搜索并勾选目标服务器"
                        ariaLabel="筛选服务器"
                        selected={r.scope.sids}
                        selectedPrefix="已选"
                        onQueryChange={k}
                        onToggle={(d) =>
                          $e({
                            sids: toggleItem(r.scope.sids, d),
                          })
                        }
                      />
                    ) : (
                      <div className="notif-box">
                        <div className="flex items-center justify-between gap-2">
                          <span className="notif-muted-text">
                            {"排除服务器（已排除 "}
                            {r.scope.excludeSids.length}
                            {" 台）"}
                          </span>
                          <Button size="sm" variant="ghost" aria-expanded={O} onClick={() => $((d) => !d)}>
                            {O ? "收起" : "展开排除列表"}
                          </Button>
                        </div>
                        {O ? (
                          <ServerPicker
                            servers={servers}
                            allServers={metadata.servers}
                            query={A}
                            placeholder="搜索并勾选需排除的服务器"
                            ariaLabel="筛选排除服务器"
                            selected={r.scope.excludeSids}
                            selectedPrefix="已排除"
                            onQueryChange={k}
                            onToggle={(d) =>
                              $e({
                                excludeSids: toggleItem(r.scope.excludeSids, d),
                              })
                            }
                          />
                        ) : null}
                      </div>
                    )
                  ) : metadata.serversLoaded === false && (x || r.scope.mode === "sids") ? (
                    <span className="notif-muted-text">服务器没有读取到，刷新页面再试</span>
                  ) : null}
                </div>
              </FormField>
            ) : null}
            {ee ? (
              <Banner
                tone={ee.tone}
                actions={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ee.recommendedSids && ee.recommendedSids.length > 0 ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          $e({
                            mode: "sids",
                            sids: ee.recommendedSids,
                            groupIds: [],
                            excludeSids: [],
                          })
                        }
                      >
                        {ee.recommendedLabel || "改选已绑定服务器"}
                      </Button>
                    ) : null}
                    <a className="ds-button" data-variant="ghost" data-size="sm" href={ee.actionHref}>
                      {ee.actionLabel}
                    </a>
                  </div>
                }
              >
                <div className="flex flex-col gap-0.5">
                  <div className="notif-link-check-title">{ee.headline}</div>
                  <div className="notif-link-check-detail">{ee.detail}</div>
                </div>
              </Banner>
            ) : null}
            <FormField label="发送渠道" hint={B ? undefined : "需先配置至少一个通知渠道"}>
              <div className="flex flex-col gap-2">
                <SegmentedControl
                  role="group"
                  ariaLabel="发送渠道方式"
                  value={r.delivery.mode}
                  options={DELIVERY_MODE_OPTIONS}
                  onChange={(d) =>
                    Ae({
                      mode: d,
                      channels: d === "default" ? [] : r.delivery.channels,
                    })
                  }
                />
                {r.delivery.mode !== "default" ? (
                  <ChannelPicker
                    selected={r.delivery.channels}
                    availability={overview.availability}
                    problems={channelProblems(overview)}
                    disableUnavailable
                    onToggle={(d) =>
                      Ae({
                        channels: toggleItem(r.delivery.channels, d),
                      })
                    }
                  />
                ) : null}
                {r.delivery.eventOverrideCount > 0 && !r.delivery.clearEventOverrides ? (
                  <div className="notif-row-box">
                    <span className="notif-muted-text">
                      {"已存在 "}
                      {r.delivery.eventOverrideCount}
                      {" 项分事件渠道覆盖"}
                    </span>
                    <Button
                      size="sm"
                      onClick={() =>
                        Ae({
                          clearEventOverrides: true,
                        })
                      }
                    >
                      清除覆盖
                    </Button>
                  </div>
                ) : null}
                {r.delivery.webhookOnly && r.delivery.webhookOnly.length > 0 ? (
                  <span className="notif-muted-text">
                    {"Webhook 仅发往指定的 "}
                    {r.delivery.webhookOnly.length}
                    {" 个端点"}
                  </span>
                ) : null}
              </div>
            </FormField>
            {We.length > 0 && catalog
              ? (() => {
                  const d = We.filter((ge) => Ue(ge.slot));
                  const v = catalog.variables || {};
                  const E = [...new Set(We.flatMap((ge) => ge.vars))].filter((ge) => ge !== "type");
                  const j = ["server", "value", "threshold"].every((ge) => E.includes(ge))
                    ? ["server", "value", "threshold"]
                    : E.slice(0, 3);
                  const V = j.length ? `可插入 ${j.map((ge) => v[ge] || ge).join("、")} 等变量` : "";
                  const slot = J;
                  const Y = slot ? Ve(slot, "title") : "";
                  const rt = slot ? Ve(slot, "body") : "";
                  const ct = slot ? Ve(slot, "icon") : "";
                  const dt = slot ? unknownTemplateVars(Y, rt, slot.vars, v) : [];
                  const $t = slot
                    ? MessagePreview({
                        catalog,
                        slot,
                        draft: r,
                        sample: ne,
                      })
                    : null;
                  const Zn =
                    slot?.slot === "triggered" && FORECAST_TYPES.has(r.uiType)
                      ? "升到更高一档时也用这份，可插入「阶段」区分"
                      : "";
                  return (
                    <FormField label="通知内容">
                      {ce ? (
                        slot ? (
                          <div className="notif-box" data-content-editor="true">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              {I.length > 1 ? (
                                <SegmentedControl
                                  role="group"
                                  ariaLabel="通知阶段"
                                  value={slot.slot}
                                  options={I.map((ge) => ({
                                    value: ge.slot,
                                    label: ge.label,
                                  }))}
                                  onChange={de}
                                />
                              ) : (
                                <span className="notif-rule-name">{slot.label}</span>
                              )}
                              <div className="inline-flex items-center gap-1.5">
                                {pt(slot.slot) ? (
                                  <Button size="sm" variant="ghost" onClick={() => Ti(slot.slot)}>
                                    恢复默认
                                  </Button>
                                ) : null}
                                <Button size="sm" variant="ghost" onClick={() => Ee(false)}>
                                  收起
                                </Button>
                              </div>
                            </div>
                            {Zn ? <span className="notif-muted-text">{Zn}</span> : null}
                            <FormField label="图标与标题" htmlFor="notif-msg-title">
                              <div className="notif-content-title-row">
                                <Input
                                  id="notif-msg-icon"
                                  maxLength={16}
                                  aria-label="通知图标"
                                  className="text-center"
                                  value={ct}
                                  onChange={(ge) => Tt(slot, "icon", ge.target.value)}
                                />
                                <Input
                                  ref={Ne}
                                  id="notif-msg-title"
                                  maxLength={80}
                                  aria-label="通知标题"
                                  placeholder="留空使用系统默认"
                                  value={Y}
                                  onFocus={() => Ie("title")}
                                  onChange={(ge) => Tt(slot, "title", ge.target.value)}
                                />
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1.5" role="group" aria-label="常用图标">
                                {ICON_CHOICES.map((ge) => (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`使用图标 ${ge}`}
                                    onClick={() => Tt(slot, "icon", ge)}
                                    key={ge}
                                  >
                                    {ge}
                                  </Button>
                                ))}
                              </div>
                            </FormField>
                            <FormField label="正文" htmlFor="notif-msg-body">
                              <Textarea
                                ref={Fe}
                                id="notif-msg-body"
                                rows={3}
                                maxLength={1000}
                                aria-label="通知正文"
                                placeholder="留空使用系统默认"
                                value={rt}
                                onFocus={() => Ie("body")}
                                onChange={(ge) => Tt(slot, "body", ge.target.value)}
                              />
                            </FormField>
                            <div className="flex flex-col gap-1.5 notif-content-vars">
                              <span className="notif-muted-text">
                                插入到{_e === "title" ? "标题" : "正文"}：
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {slot.vars.map((ge) => {
                                  const es = v[ge] || ge;
                                  return (
                                    <Button size="sm" onClick={() => $i(slot, es)} key={ge}>
                                      {es}
                                    </Button>
                                  );
                                })}
                              </div>
                            </div>
                            {dt.length > 0 ? (
                              <Banner tone="warning">
                                「{dt.join("」「")}
                                」不是可用变量，改用上方列出的变量
                              </Banner>
                            ) : null}
                            <div className="notif-box">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="notif-section-label">预览（示例数据）</span>
                                {slot.batch ? (
                                  <SegmentedControl
                                    role="group"
                                    ariaLabel="预览情形"
                                    value={ne}
                                    options={PREVIEW_MODES}
                                    onChange={R}
                                  />
                                ) : null}
                              </div>
                              {$t ? (
                                <div className="flex flex-col gap-1" data-content-preview="true">
                                  <div className="notif-rule-name">{$t.headline}</div>
                                  <div className="notif-rule-cond-primary whitespace-pre-wrap">{$t.body}</div>
                                  <div className="notif-muted-text">发送时间、来源由系统追加{r.uiType === "service-status" ? "" : "；Telegram 里还有服务器资料和按钮"}</div>
                                </div>
                              ) : null}
                              {ne === "batch" && slot.batch ? (
                                <span className="notif-muted-text">
                                  多台同时掉线或恢复时合并成一条，「服务器」换成“N
                                  台服务器：名单”，末尾由系统补一行提示
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : null
                      ) : (
                        <div className="notif-row-box">
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span className="notif-rule-cond-primary">
                              {d.length > 0 ? `已自定义：${d.map((ge) => ge.label).join("、")}` : "系统默认"}
                            </span>
                            {V ? <span className="notif-muted-text">{V}</span> : null}
                          </div>
                          <Button size="sm" onClick={() => Ee(true)}>
                            {d.length > 0 ? "修改内容" : "自定义内容"}
                          </Button>
                        </div>
                      )}
                    </FormField>
                  );
                })()
              : null}
            {x ? null : (
              <FormField label="规则名称" htmlFor="notif-rule-name">
                <Input
                  ref={Re}
                  id="notif-rule-name"
                  value={r.name}
                  placeholder={N?.defaultName || "规则名称"}
                  onChange={(d) =>
                    H({
                      name: d.target.value,
                    })
                  }
                  onKeyDown={(d) => {
                    if (!(d.key !== "Enter" || d.nativeEvent.isComposing || d.keyCode === 229)) {
                      d.preventDefault();
                      if (!(d.repeat || se.busy)) {
                        if (!(!editingRule && !r.name.trim())) {
                          ze();
                        }
                      }
                    }
                  }}
                />
              </FormField>
            )}
            {!x && N && (N.noiseFields.length > 0 || N.quietHours || N.advanced) ? (
              <details className="notif-details">
                <summary className="notif-details-summary">高级设置（冷却、静默时段、重复与升级）</summary>
                <div className="notif-details-body">
                  {N.noiseFields.includes("cooldown") ? (
                    <PresetNumberField
                      id="notif-cooldown"
                      label="最短告警间隔（冷却）"
                      groupAriaLabel="常用告警间隔"
                      inputAriaLabel="自定义冷却秒数"
                      presets={COOLDOWN_PRESETS}
                      value={r.cooldown}
                      min={0}
                      max={86400}
                      onChange={(cooldown) =>
                        H({
                          cooldown,
                        })
                      }
                      key={`cd-${S}`}
                    />
                  ) : null}
                  {N.noiseFields.includes("hits") || N.noiseFields.includes("dedup") ? (
                    <div className="admin-form-grid">
                      {N.noiseFields.includes("hits") ? (
                        <FormField
                          label="连续命中（次）"
                          htmlFor="notif-hits"
                          hint="连续几次检查都超标才通知"
                        >
                          <NumberInput
                            id="notif-hits"
                            min={1}
                            max={1000}
                            value={r.hits}
                            onChange={(d) =>
                              H({
                                hits: d.target.value,
                              })
                            }
                          />
                        </FormField>
                      ) : null}
                      {N.noiseFields.includes("dedup") ? (
                        <FormField
                          label="去重（秒）"
                          htmlFor="notif-dedup"
                          hint="这段时间内同样的告警只发一次"
                        >
                          <NumberInput
                            id="notif-dedup"
                            min={0}
                            max={86400}
                            value={r.dedup}
                            onChange={(d) =>
                              H({
                                dedup: d.target.value,
                              })
                            }
                          />
                        </FormField>
                      ) : null}
                    </div>
                  ) : null}
                  {N.quietHours ? (
                    <FormField
                      label="规则静默时段（UTC+8）"
                      labelAction={
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="add"
                          onClick={() =>
                            H({
                              quiet: [
                                ...r.quiet,
                                {
                                  days: [0, 1, 2, 3, 4, 5, 6],
                                  start: "23:00",
                                  end: "08:00",
                                },
                              ],
                            })
                          }
                        >
                          添加时段
                        </Button>
                      }
                    >
                      <div className="flex flex-col gap-2">
                        {r.quiet.map((d, v) => {
                          const E = dayPreset(d.days, d.custom);
                          const j = (V) => {
                            const quiet = [...r.quiet];
                            quiet[v] = {
                              ...d,
                              ...V,
                            };
                            H({
                              quiet,
                            });
                          };
                          return (
                            <div className="notif-box" key={v}>
                              <div className="notif-quiet-row">
                                <TimeInput
                                  className="notif-quiet-time"
                                  ariaLabel="静默开始"
                                  value={d.start}
                                  onChange={(start) =>
                                    j({
                                      start,
                                    })
                                  }
                                />
                                <span>至</span>
                                <TimeInput
                                  className="notif-quiet-time"
                                  ariaLabel="静默结束"
                                  value={d.end}
                                  onChange={(end) =>
                                    j({
                                      end,
                                    })
                                  }
                                />
                                <Select
                                  className="notif-quiet-days"
                                  ariaLabel="静默生效日"
                                  value={E}
                                  options={QUIET_DAY_OPTIONS}
                                  onChange={(V) =>
                                    j(
                                      V === "custom"
                                        ? {
                                            custom: true,
                                          }
                                        : {
                                            days: [...(QUIET_DAY_SETS[V] || QUIET_DAY_SETS.all)],
                                            custom: false,
                                          },
                                    )
                                  }
                                />
                                <IconButton
                                  icon="close"
                                  label="删除时段"
                                  onClick={() =>
                                    H({
                                      quiet: r.quiet.filter((V, z) => z !== v),
                                    })
                                  }
                                />
                              </div>
                              {E === "custom" ? (
                                <div
                                  className="flex flex-wrap gap-2"
                                  role="group"
                                  aria-label="自定义静默星期"
                                >
                                  {WEEK_ORDER.map((V) => (
                                    <Checkbox
                                      className="notif-check-chip"
                                      checked={d.days.includes(V)}
                                      label={WEEKDAY_LABELS[V]}
                                      onChange={(z) =>
                                        j({
                                          days: z
                                            ? [...new Set([...d.days, V])].sort((Y, rt) => Y - rt)
                                            : d.days.filter((Y) => Y !== V),
                                          custom: true,
                                        })
                                      }
                                      key={V}
                                    />
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                      <div className="notif-box mt-2" data-quiet-preview="true">
                        <div className="notif-section-label">未来 7 天静默与维护预览</div>
                        {Gn.length === 0 ? (
                          <span className="notif-muted-text">未来 7 天无静默或维护时段</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {Gn.map((d) => (
                              <div
                                className="flex items-center justify-between gap-2.5 notif-rule-cond-primary"
                                key={d.date}
                              >
                                <span className="notif-muted-text">{d.date}</span>
                                <span>{d.segments.join("；")}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </FormField>
                  ) : null}
                  {N.advanced ? (
                    <>
                      <FormField label="重复提醒" layout="inline">
                        <Switch
                          checked={r.repeat}
                          onChange={(repeat) =>
                            H({
                              repeat,
                            })
                          }
                          label="启用重复提醒"
                        />
                      </FormField>
                      {r.repeat ? (
                        <div className="admin-form-stack">
                          <PresetNumberField
                            id="notif-rep-every"
                            label="重复间隔"
                            groupAriaLabel="常用重复提醒间隔"
                            inputAriaLabel="自定义重复间隔（秒）"
                            presets={REPEAT_PRESETS}
                            value={r.repeatEvery}
                            min={60}
                            max={86400}
                            onChange={(d) =>
                              H({
                                repeatEvery: d,
                                ...(!Le.current && r.escalate && r.levels.length <= 1 && Number(d) >= 60
                                  ? {
                                      escalateEvery: d,
                                    }
                                  : {}),
                              })
                            }
                            key={`rep-${S}`}
                          />
                          <FormField label="最多重复次数（1–100）" htmlFor="notif-rep-max">
                            <NumberInput
                              id="notif-rep-max"
                              min={1}
                              max={100}
                              value={r.repeatMax}
                              onChange={(d) =>
                                H({
                                  repeatMax: d.target.value,
                                })
                              }
                            />
                          </FormField>
                        </div>
                      ) : null}
                      <FormField label="升级通知" layout="inline">
                        <Switch
                          checked={r.escalate}
                          onChange={(escalate) =>
                            H({
                              escalate,
                              ...(escalate &&
                              r.repeat &&
                              !Le.current &&
                              r.levels.length <= 1 &&
                              Number(r.repeatEvery) >= 60
                                ? {
                                    escalateEvery: r.repeatEvery,
                                  }
                                : {}),
                            })
                          }
                          label="启用升级通知"
                        />
                      </FormField>
                      {r.escalate ? (
                        <div className="admin-form-stack">
                          <PresetNumberField
                            id="notif-esc-every"
                            label="默认升级间隔"
                            groupAriaLabel="常用升级间隔"
                            inputAriaLabel="自定义升级间隔（秒）"
                            presets={ESCALATE_PRESETS}
                            value={r.escalateEvery}
                            min={60}
                            max={86400}
                            labelAction={
                              r.levels.length < 5 ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon="add"
                                  onClick={() =>
                                    H({
                                      levels: [
                                        ...r.levels,
                                        {
                                          channels: ["telegram"],
                                          after: "",
                                        },
                                      ],
                                    })
                                  }
                                >
                                  添加升级级别
                                </Button>
                              ) : null
                            }
                            onChange={(escalateEvery) => {
                              Le.current = true;
                              H({
                                escalateEvery,
                              });
                            }}
                            key={`esc-${S}`}
                          />
                          {r.levels.map((d, v) => (
                            <div className="notif-box" key={v}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="notif-rule-name">
                                  L{v + 1}
                                  {" 升级渠道"}
                                </span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    H({
                                      levels: r.levels.filter((E, j) => j !== v),
                                    })
                                  }
                                >
                                  移除
                                </Button>
                              </div>
                              <ChannelPicker
                                selected={d.channels}
                                availability={overview.availability}
                                problems={channelProblems(overview)}
                                disableUnavailable
                                onToggle={(E) => {
                                  const levels = [...r.levels];
                                  levels[v] = {
                                    ...d,
                                    channels: toggleItem(d.channels, E),
                                  };
                                  H({
                                    levels,
                                  });
                                }}
                              />
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}
      </Drawer>
      {dialog}
    </>
  );
}
function formatValue(e) {
  if (e == null || e === "") {
    return "—";
  }
  const n = Number(e);
  if (Number.isFinite(n)) {
    if (Number.isInteger(n)) {
      return String(n);
    }
    return String(Number(n.toFixed(2)));
  }
  return String(e);
}
const TEST_RESULT_STATES = {
  success: ["已发送", "success"],
  accepted: ["已发送", "success"],
  queued: ["发送中", "info"],
  retrying: ["发送中", "info"],
  skipped: ["跳过", "neutral"],
  failed: ["失败", "danger"],
};
// 「测试发送」的结果：等几秒让各渠道发完，再按渠道列出来
function TestResult({ eventId, enabled, custom }) {
  const query = useQuery(
    async (signal) => {
      await new Promise((n) => setTimeout(n, 4000));
      return (await fetchEventDeliveries(eventId, signal)).deliveries;
    },
    [eventId],
  );
  return (
    <div className="admin-form-stack">
      {enabled ? null : <Banner tone="warning">规则现在是停用的，测试能收到，真正触发时不会发</Banner>}
      {query.loading && !query.data ? (
        <span className="notif-muted-text">正在等各渠道返回结果，大约 4 秒</span>
      ) : null}
      <QueryView query={query} errorTitle="投递结果读取失败" size="compact">
        {(n) => (
          <>
            {n.map((s, i) => {
              const [a, tone] = TEST_RESULT_STATES[s.status] || [s.status, "neutral"];
              const l = channelName(s.channel);
              const o = deliveryReason(s);
              return (
                <div className="notif-row-box" key={s.id || i}>
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div className="notif-rule-name">
                      {l}
                      {s.recipient_display && s.recipient_display !== l ? ` · ${s.recipient_display}` : ""}
                    </div>
                    {o ? <div className="notif-muted-text">{o}</div> : null}
                  </div>
                  <Badge tone={tone}>{a}</Badge>
                </div>
              );
            })}
            {n.some((s) => s.status === "queued" || s.status === "retrying") ? (
              <Button size="sm" loading={query.loading} onClick={() => void query.reload()}>
                再看一次
              </Button>
            ) : null}
          </>
        )}
      </QueryView>
      {custom ? <span className="notif-muted-text">测试发的是固定文字，不套用自定义的通知内容</span> : null}
    </div>
  );
}
function RuntimeTargetsDialog({ state, onClose }) {
  const s = state?.kind === "runtime" ? state.ruleId : null;
  const query = useQuery((l) => fetchRuntimeTargets(s, l), [s], {
    enabled: !!s,
  });
  const a = useMemo(() => {
    if (!state || state.kind !== "json") {
      return "";
    }
    try {
      return JSON.stringify(state.payload, null, 2);
    } catch {
      return String(state.payload ?? "");
    }
  }, [state]);
  return (
    <Drawer
      open={!!state}
      title={state?.kind === "runtime" ? `当前超限：${state.ruleName}` : state?.title || "执行结果"}
      size="normal"
      onClose={onClose}
      footer={
        state?.kind === "json" ? (
          <FormDrawerFooter
            extra={<CopyButton text={a} label="复制结果" successMessage="已复制" variant="default" />}
            submitLabel="关闭"
            submitIcon="close"
            onSubmit={onClose}
          />
        ) : undefined
      }
    >
      {state?.kind === "json" ? (
        <pre className="notif-pre">{a}</pre>
      ) : state?.kind === "test" ? (
        <TestResult eventId={state.eventId} enabled={state.enabled} custom={state.custom} />
      ) : state?.kind === "runtime" ? (
        <QueryView query={query} errorTitle="超限节点读取失败" lines={4} size="compact">
          {(l) => {
            if (l.length === 0) {
              return <S_3 kind="empty" size="compact" title="当前没有仍处于超限状态的节点" />;
            }
            return (
              <div className="admin-form-stack">
                <div className="notif-muted-text">
                  {l.length}
                  {" 台节点仍处于超限状态，点击节点名称查看详情"}
                </div>
                <div className="flex flex-col gap-2">
                  {l.map((o, c) => {
                    const u = o.name || o.serverName || o.sid || o.targetKey || "未知节点";
                    const m = Array.isArray(o.indicators) ? o.indicators : [];
                    if (m.length > 0) {
                      return (
                        <details
                          className="notif-details"
                          open={l.length <= 3}
                          key={o.targetKey || o.sid || o.name || c}
                        >
                          <summary className="notif-details-summary">{u}</summary>
                          <div className="notif-details-body">
                            {m.map((b, p) => {
                              const g = b.text
                                ? `${b.label}：${b.text}`
                                : `${b.label}：${formatValue(b.currentValue)}${b.unit ? ` ${b.unit}` : ""}${b.threshold !== undefined ? `（阈值 ${formatValue(b.threshold)}${b.unit ? ` ${b.unit}` : ""}）` : ""}`;
                              return (
                                <div className="flex flex-col gap-0.5" key={p}>
                                  <div className="notif-rule-cond-primary">{g}</div>
                                  {b.observedAt ? (
                                    <div className="notif-muted-text">
                                      {b.timeLabel || "采样时间"}：{formatDateTime(b.observedAt)}
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      );
                    }
                    return (
                      <div className="notif-row-box" key={o.targetKey || o.sid || o.name || c}>
                        <div className="min-w-0 flex flex-col gap-0.5">
                          <div className="notif-rule-name">{u}</div>
                          <div className="notif-muted-text">
                            {[
                              o.value !== undefined ? `当前 ${o.value}${o.unit || ""}` : "",
                              o.threshold !== undefined ? `阈值 ${o.threshold}${o.unit || ""}` : "",
                              o.detail || "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        <Badge tone="danger">{o.state || "超限"}</Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }}
        </QueryView>
      ) : null}
    </Drawer>
  );
}
const RULE_FILTERS = [
  {
    id: "all",
    label: "全部",
  },
  {
    id: "node",
    label: "节点",
  },
  {
    id: "traffic",
    label: "流量",
  },
  {
    id: "performance",
    label: "性能",
  },
  {
    id: "probe",
    label: "探测",
  },
  {
    id: "renewal",
    label: "续费",
  },
  {
    id: "security",
    label: "安全",
  },
  {
    id: "system",
    label: "系统",
  },
];
const RULE_FILTER_LABELS = new Map(RULE_FILTERS.map((e) => [e.id, e.label]));
function coverageSids(rule) {
  if (Array.isArray(rule.coverage?.sids)) {
    return rule.coverage.sids.map(String).filter(Boolean);
  }
  const n = rule.scope_json?.sids;
  if (Array.isArray(n)) {
    return n.map(String).filter(Boolean);
  }
  return [];
}
function RulesTab({
  overview,
  overviewLoading = false,
  onReloadOverview,
  incidents,
  incidentsLoading = false,
  rules,
  loading,
  loadError,
  metadata,
  ruleDraftCacheRef,
  onDraftCacheChange,
  pendingEditRule,
  onClearPendingEdit,
  pendingOpenNewRule = false,
  onClearPendingOpenNewRule,
  onOpenChannelDrawer,
  onRefreshRules,
  onRulesChanged,
  onJumpToRuleEvents,
}) {
  const [_, A] = useState("all");
  const [k, L] = useState("all");
  const [M, O] = useState("");
  const $ = useAsyncAction();
  const [F, G] = useState(() => new Set());
  const [ae, X] = useState(null);
  const [se, Te] = useState(false);
  const [fe, ce] = useState(null);
  const [state, Me] = useState(null);
  const [de, _e] = useState(null);
  const [Ie, ne] = useState("");
  const R = useRef(null);
  const [Ne, Fe] = useState({});
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    if (pendingEditRule && (!se || fe?.id !== pendingEditRule.id)) {
      ce(pendingEditRule);
      Te(true);
    }
  }, [pendingEditRule, se, fe?.id]);
  useEffect(() => {
    if (pendingOpenNewRule) {
      ce(null);
      Te(true);
      onClearPendingOpenNewRule?.();
    }
  }, [pendingOpenNewRule, onClearPendingOpenNewRule]);
  const editingRule = fe || pendingEditRule;
  const open = se || !!pendingEditRule;
  const be = useMemo(() => new Map(metadata.servers.map((y) => [y.sid, y.name])), [metadata.servers]);
  const ie = useMemo(
    () => new Map(metadata.httpTargets.map((y) => [String(y.id), y.name])),
    [metadata.httpTargets],
  );
  const Le = useMemo(
    () => ({
      serversLoaded: metadata.serversLoaded,
      groupsLoaded: metadata.groupsLoaded,
      monitorTargetsLoaded: metadata.monitorTargetsLoaded,
    }),
    [metadata.serversLoaded, metadata.groupsLoaded, metadata.monitorTargetsLoaded],
  );
  const H = useMemo(() => {
    const y = {
      all: rules.length,
      node: 0,
      traffic: 0,
      performance: 0,
      probe: 0,
      renewal: 0,
      security: 0,
      system: 0,
    };
    for (const N of rules) {
      const K = ruleCategory(N);
      if (K in y) {
        y[K] += 1;
      }
    }
    return y;
  }, [rules]);
  const $e = useMemo(() => {
    const y = M.trim().toLowerCase();
    return rules.filter((N) => {
      const K = ruleCategory(N);
      if (_ !== "all" && K !== _) {
        return false;
      }
      if (!y) {
        return true;
      }
      const Z = ruleTypeBadge(N);
      const ee = ruleScopeText(N, metadata.servers, metadata.groups, metadata.httpTargets, rules, Le);
      const nt = new Set([
        ...(Array.isArray(N.coverage?.sids) ? N.coverage.sids.map(String) : []),
        ...(Array.isArray(N.scope_json?.sids) ? N.scope_json.sids.map(String) : []),
        ...(Array.isArray(N.scope_json?.excludeSids) ? N.scope_json.excludeSids.map(String) : []),
      ]);
      const Nt = Array.from(nt).flatMap((ze) => {
        const We = be.get(ze);
        if (We) {
          return [ze, We];
        }
        return [ze];
      });
      const xt = [
        ...(Array.isArray(N.coverage?.targetIds) ? N.coverage.targetIds : []),
        ...(Array.isArray(N.scope_json?.targetIds) ? N.scope_json.targetIds : []),
      ].map((ze) => ie.get(String(ze)) || String(ze));
      const je = monitorLinkInfo(N, metadata.monitorTargets);
      return [
        N.id,
        N.name,
        Z.label,
        RULE_FILTER_LABELS.get(K) || "",
        ruleSourceLabel(N),
        ee,
        ...(je ? [je.text, ...je.names] : []),
        ...(N.monitorLink?.summary ? [N.monitorLink.summary] : []),
        ...Nt,
        ...xt,
      ]
        .join(" ")
        .toLowerCase()
        .includes(y);
    });
  }, [rules, _, M, metadata, Le, be, ie]);
  const Ae = useMemo(() => {
    const length = $e.filter((N) => N.enabled).length;
    return [
      {
        value: "all",
        label: `全部状态（${$e.length}）`,
      },
      {
        value: "enabled",
        label: `已启用（${length}）`,
      },
      {
        value: "disabled",
        label: `已禁用（${$e.length - length}）`,
      },
    ];
  }, [$e]);
  const tt = useMemo(() => {
    switch (k) {
      case "enabled":
        return $e.filter((y) => y.enabled);
      case "disabled":
        return $e.filter((y) => !y.enabled);
      default:
        return $e;
    }
  }, [$e, k]);
  const ue = useListTable({
    items: tt,
    storageKey: "alert-rules",
    defaultPageSize: 20,
    filterVersion: `${_}|${k}|${M}`,
  });
  const Pe = async (y, N) => {
    if (F.has(y.id)) {
      return;
    }
    G((Z) => new Set(Z).add(y.id));
    onRulesChanged((Z) =>
      Z.map((ee) => {
        if (ee.id === y.id) {
          return {
            ...ee,
            enabled: N,
          };
        }
        return ee;
      }),
    );
    if (
      (
        await runWithToast(() => setRuleEnabled(y.id, N), {
          action: N ? "启用规则" : "停用规则",
          successMessage: N ? "规则已启用" : "规则已停用",
        })
      ).ok
    ) {
      onRefreshRules({
        silent: true,
      });
    } else {
      onRulesChanged((Z) =>
        Z.map((ee) => {
          if (ee.id === y.id) {
            return {
              ...ee,
              enabled: !N,
            };
          }
          return ee;
        }),
      );
    }
    G((Z) => {
      const ee = new Set(Z);
      ee.delete(y.id);
      return ee;
    });
  };
  const T = async (kind, rule, K = {}) => {
    X(`${kind}:${rule.id}`);
    try {
      const Z = {};
      if (K.sid) {
        Z.sid = K.sid;
      }
      if (kind === "test" && K.stage) {
        Z.stage = K.stage;
      }
      const ee = await runWithToast(
        () => {
          if (kind === "preview") {
            return previewRule(rule.id, Z);
          }
          return testRule(rule.id, Z);
        },
        kind === "preview"
          ? {
              action: "预览规则",
            }
          : {
              action: "测试发送",
            },
      );
      if (ee.ok) {
        Me(
          kind === "preview"
            ? {
                kind: "json",
                title: `预览结果：${rule.name}`,
                payload: ee.value,
              }
            : {
                kind: "test",
                title: `测试结果：${rule.name}`,
                eventId: ee.value?.eventId,
                enabled: rule.enabled,
                custom: Object.keys(normalizeMessage(rule.actions_json?.message)).length > 0,
              },
        );
      }
    } finally {
      X(null);
    }
  };
  const Q = (kind, rule, stage) => {
    const Z = coverageSids(rule);
    if (Z.length > 1) {
      ne("");
      _e({
        kind,
        rule,
        stage,
        sids: Z,
      });
      return;
    }
    T(kind, rule, {
      stage,
    });
  };
  const re = () => {
    if (!de) {
      return;
    }
    const { kind, rule, stage } = de;
    const Z = Ie || undefined;
    _e(null);
    T(kind, rule, {
      sid: Z,
      stage,
    });
  };
  const ye = async (y) => {
    if (
      !(await confirm({
        title: "删除通知规则",
        message: `删除「${y.name}」后不可恢复，关联告警不再触发。`,
        confirmLabel: "确认删除",
        tone: "danger",
      }))
    ) {
      return;
    }
    if (
      (
        await runWithToast(() => deleteRule(y.id), {
          action: "删除规则",
          method: "DELETE",
          successMessage: "规则已删除",
        })
      ).ok
    ) {
      ruleDraftCacheRef?.current.delete(String(y.id));
      onDraftCacheChange?.();
      await onRefreshRules();
    }
  };
  const w = (y) => {
    onClearPendingEdit();
    ce(y);
    Te(true);
  };
  const P = () => {
    onClearPendingEdit();
    Te(false);
    ce(null);
  };
  const B = (y) => {
    const N = [
      {
        key: "events",
        label: "查看通知记录",
        onSelect: () => onJumpToRuleEvents(y.id),
      },
    ];
    if (canPreview(y)) {
      N.push({
        key: "preview",
        label: "预览规则",
        disabled: ae !== null,
        onSelect: () => Q("preview", y),
      });
    }
    if (canTest(y)) {
      if (
        y.type === "stats" &&
        String(y.signal_json?.metric || y.condition_json?.metric || "").toLowerCase() === "disk"
      ) {
        N.push(
          {
            key: "test-disk-firing",
            label: "测试硬盘超线通知",
            disabled: ae !== null,
            onSelect: () => Q("test", y),
          },
          {
            key: "test-disk-recovered",
            label: "测试硬盘恢复通知",
            disabled: ae !== null,
            onSelect: () => Q("test", y, "recovered"),
          },
        );
      } else {
        N.push({
          key: "test",
          label: "测试发送",
          disabled: ae !== null,
          onSelect: () => Q("test", y),
        });
      }
    }
    if (isUserRule(y)) {
      N.push({
        key: "delete",
        label: "删除规则",
        danger: true,
        dividerBefore: true,
        onSelect: () => void ye(y),
      });
    }
    return N;
  };
  const f = [
    {
      key: "info",
      title: "规则信息",
      mobilePrimary: true,
      render: (y) => {
        const N = ruleTypeBadge(y);
        return (
          <div className="notif-rule-main">
            <span className="notif-rule-thumb">
              <I_2 name={N.icon} size="base" tone="muted" />
            </span>
            <div className="min-w-0 flex flex-col gap-1">
              <div className="notif-rule-name">{y.name || N.label}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={N.tone}>{N.label}</Badge>
                <Badge tone="neutral">{ruleSourceLabel(y)}</Badge>
              </div>
            </div>
          </div>
        );
      },
    },
    {
      key: "condition",
      title: "条件与范围",
      width: "30%",
      render: (y) => {
        const N = ruleConditionText(y);
        const K = monitorLinkInfo(y, metadata.monitorTargets);
        const Z = ruleScopeText(y, metadata.servers, metadata.groups, metadata.httpTargets, rules, Le);
        return (
          <div className="min-w-0 flex flex-col gap-0.5">
            <div className="notif-rule-cond-primary">{N.primary}</div>
            {N.secondary ? <div className="notif-muted-text">{N.secondary}</div> : null}
            {K ? (
              <div
                className="notif-muted-text truncate"
                data-tone={K.missingOnly ? "danger" : K.hasMissing ? "warning" : undefined}
                title={K.names.join("、") || K.text}
              >
                {K.text}
              </div>
            ) : null}
            <div className="notif-muted-text truncate" title={Z}>
              {Z}
            </div>
          </div>
        );
      },
    },
    {
      key: "status",
      title: "状态与渠道",
      width: "26%",
      render: (y) => {
        const N = ruleTypeBadge(y);
        const K = deliveryState(y, overview);
        const Z = Number(y.runtime?.firing ?? y.runtime?.firingCount ?? y.runtime?.activeCount ?? 0);
        const ee = !!(y.enabled && Z > 0);
        const nt = String(y.runtime?.summary || "").trim();
        const Nt = String(y.runtime?.notice || "").trim();
        const xt = ee ? Nt : nt;
        const je = y.monitorLink || null;
        const ze = je?.status;
        const We = ze === "unbound" || ze === "no_targets" || ze === "paused" || ze === "no_nodes";
        const I = ze === "partial";
        // 范围里没有服务器、没填要看的那一项，或者选的监测关了告警：开着也不会提醒
        const idle = metadata.serversLoaded === false ? "" : ruleIdleReason(y, metadata.servers);
        const muted = serviceRuleIssue(y, metadata);
        const [href, link] = idle
          ? RULE_NEEDS[y.type] && idle !== EMPTY_SCOPE_TEXT
            ? ["/admin/servers", "去服务器管理"]
            : []
          : muted || We || I
            ? [
                je?.kind === "mtr-route-change"
                  ? "/admin/monitor#monitor-route-detection"
                  : "/admin/monitor#monitor-targets",
                "去网络监控",
              ]
            : [];
        const pe = idle || muted || xt || (je ? je.summary : "");
        const Ve = idle || muted ? "warning" : We ? "danger" : I ? "warning" : undefined;
        const Ue =
          !idle && je?.uncoveredSample && je.uncoveredSample.length > 0
            ? `未绑定：${je.uncoveredSample.join("、")}${je.uncoveredNodeCount > je.uncoveredSample.length ? ` 等 ${je.uncoveredNodeCount} 台` : ""}`
            : pe;
        return (
          <div className="min-w-0 flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={y.enabled ? "success" : "neutral"} dot>
                {y.enabled ? "已启用" : "已禁用"}
              </Badge>
              {ee ? (
                <Button
                  size="sm"
                  variant="ghost"
                  tone="danger"
                  onClick={() =>
                    Me({
                      kind: "runtime",
                      ruleId: y.id,
                      ruleName: y.name || N.label,
                    })
                  }
                >
                  {nt || `${Z} 台超限`}
                </Button>
              ) : null}
            </div>
            <div
              className="notif-muted-text truncate"
              data-tone={y.enabled ? K.tone : undefined}
              title={K.text}
            >
              {K.text}
            </div>
            {y.enabled && pe ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="notif-muted-text" data-tone={Ve} title={Ue || undefined}>
                  {pe}
                </span>
                {link ? (
                  <a className="notif-inline-link" href={href}>
                    {link}
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "actions",
      title: "操作",
      align: "right",
      width: "156px",
      nowrap: true,
      render: (y) => (
        <div className="inline-flex items-center justify-end flex-nowrap gap-1.5 whitespace-nowrap">
          <Switch
            checked={!!y.enabled}
            busy={F.has(y.id)}
            label={`${y.enabled ? "停用" : "启用"}规则 ${y.name}`}
            onChange={(N) => Pe(y, N)}
          />
          <Button size="sm" onClick={() => w(y)}>
            编辑
          </Button>
          <span
            className="inline-flex"
            onClickCapture={() => {
              const R_current = R.current;
              R.current = y.id;
              if (R_current && R_current !== y.id) {
                Fe((K) => ({
                  ...K,
                  [R_current]: (K[R_current] || 0) + 1,
                }));
              }
            }}
          >
            <MoreMenu
              items={B(y)}
              ariaLabel={`更多操作 ${y.name}`}
              menuAriaLabel={`${y.name} 操作菜单`}
              key={Ne[y.id] || 0}
            />
          </span>
        </div>
      ),
    },
  ];
  const x = loading && rules.length === 0 && !loadError;
  return (
    <div className="flex flex-col gap-4">
      <ChannelsPanel
        overview={overview}
        overviewLoading={overviewLoading}
        incidents={incidents}
        incidentsLoading={incidentsLoading}
        onOpenDrawer={onOpenChannelDrawer}
        onReload={onReloadOverview}
      />
      <Card
        title="通知规则"
        subtitle="内置规则可以停用、修改，不能删除"
        actions={
          <Button variant="primary" size="sm" icon="add" onClick={() => w(null)}>
            新建规则
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <SubTabs
            variant="pill"
            size="sm"
            ariaLabel="规则分类"
            value={_}
            onChange={A}
            items={RULE_FILTERS.map((y) => ({
              id: y.id,
              label: y.label,
              count: x ? undefined : H[y.id],
              countLoading: x,
            }))}
          />
          <ListToolbar
            search={M}
            onSearchChange={O}
            searchPlaceholder="搜索规则名称、类型或服务器"
            searchAriaLabel="搜索通知规则"
            filters={
              <Select
                size="sm"
                className="notif-filter-select"
                ariaLabel="筛选状态"
                value={k}
                options={Ae}
                onChange={(y) => L(y)}
              />
            }
            actions={
              <Button
                size="sm"
                icon="refresh"
                disabled={$.busy}
                aria-label="刷新通知规则"
                onClick={() =>
                  void $.run(
                    () =>
                      onRefreshRules({
                        notifyOnError: true,
                      }),
                    {
                      action: "刷新通知规则",
                      method: "GET",
                    },
                  )
                }
              >
                刷新
              </Button>
            }
          />
          {loadError && !loading && rules.length === 0 ? (
            <R_2 error={loadError} fallbackTitle="通知规则读取失败" onRetry={onRefreshRules} />
          ) : (
            <>
              {loadError && !loading && rules.length > 0 ? (
                <Banner
                  tone="warning"
                  actions={
                    <Button
                      size="sm"
                      icon="retry"
                      onClick={() =>
                        void onRefreshRules({
                          notifyOnError: true,
                        })
                      }
                    >
                      重试
                    </Button>
                  }
                >{`刷新失败，当前显示上次结果：${readErrorMessage(loadError, "通知规则")}`}</Banner>
              ) : null}
              <DataTable
                layout="fixed"
                rows={ue.pageRows}
                columns={f}
                rowKey={(y) => y.id}
                rowClassName="notif-rule-row"
                rowProps={(y) => ({
                  "data-rule-id": y.id,
                })}
                loading={loading && rules.length === 0}
                skeletonCount={5}
                ariaLabel="通知规则列表"
                empty={
                  rules.length > 0
                    ? {
                        title: "没有匹配的规则",
                        action: {
                          label: "清除筛选",
                          onClick: () => {
                            O("");
                            A("all");
                            L("all");
                          },
                        },
                      }
                    : {
                        title: "暂无通知规则",
                        action: {
                          label: "新建规则",
                          onClick: () => w(null),
                        },
                      }
                }
              />
              {ue.totalItems > 0 ? (
                <Pagination
                  totalItems={ue.totalItems}
                  currentPage={ue.page}
                  pageSize={ue.pageSize}
                  ariaLabel="通知规则分页"
                  onPageChange={ue.setPage}
                  onPageSizeChange={ue.setPageSize}
                />
              ) : null}
            </>
          )}
        </div>
      </Card>
      <RuleDrawer
        open={open}
        editingRule={editingRule}
        allRules={rules}
        overview={overview}
        metadata={metadata}
        draftCacheRef={ruleDraftCacheRef}
        onDraftCacheChange={onDraftCacheChange}
        onClose={P}
        onSaved={(y, N) => {
          invalidatePageData("/admin/notification");
          if (y && !N && !(loadError && rules.length === 0)) {
            onRulesChanged((K) => {
              const Z = K.findIndex((ee) => ee.id === y.id);
              if (Z >= 0) {
                const ee = [...K];
                ee[Z] = y;
                return ee;
              }
              return [y, ...K];
            });
          }
          onRefreshRules(
            N
              ? {
                  silent: true,
                }
              : undefined,
          );
        }}
      />
      <RuntimeTargetsDialog state={state} onClose={() => Me(null)} />
      {de ? (
        <D_2
          title={de.kind === "preview" ? "选择预览目标服务器" : "选择测试目标服务器"}
          description={
            de.kind === "preview"
              ? "该规则覆盖多个服务器，可指定单台服务器，或留空按全部目标执行。"
              : "可以指定一台服务器；留空只发一条通用的测试消息。"
          }
          onClose={() => _e(null)}
          footer={
            <div className="admin-dialog-actions">
              <Button onClick={() => _e(null)}>取消</Button>
              <Button variant="primary" onClick={re}>
                {de.kind === "preview" ? "开始预览" : "发送测试"}
              </Button>
            </div>
          }
        >
          <FormField label="目标服务器" htmlFor="notif-target-picker">
            <Select
              id="notif-target-picker"
              ariaLabel="目标服务器"
              value={Ie}
              options={[
                {
                  value: "",
                  label: "全部目标（默认）",
                },
                ...de.sids.map((y) => ({
                  value: y,
                  label: be.get(y) ? `${be.get(y)} (${y})` : y,
                })),
              ]}
              onChange={ne}
            />
          </FormField>
        </D_2>
      ) : null}
      {dialog}
    </div>
  );
}
const EMPTY_OVERVIEW = {
  policy: {},
  telegram: {},
  email: {},
  webhooks: [],
  availability: {
    telegram: false,
    email: false,
    webhook: false,
  },
  loaded: {
    policy: false,
    telegram: false,
    email: false,
    webhooks: false,
  },
  errors: {},
};
const EMPTY_METADATA = {
  servers: [],
  groups: [],
  httpTargets: [],
  monitorTargets: [],
};
const CHANNEL_DRAWERS = new Set(["policy", "telegram", "email", "webhook"]);
function updateUrl(e, n) {
  try {
    const s = new URL(window.location.href);
    e(s.searchParams);
    const i = n !== undefined ? n : s.hash;
    const a = `${s.pathname}${s.search}${i}`;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== a) {
      window.history.replaceState(null, "", a);
    }
  } catch {}
}
function parseLocation(hash, search) {
  const s = String(hash || "").replace(/^#/, "");
  const i = new URLSearchParams(search || "");
  const eventId = i.get("eventId") || "";
  const l = i.get("view");
  let builtinRuleKey = i.get("builtinRule") || "";
  let channelDrawer = null;
  let tab = eventId ? "events" : "tasks";
  if (s === "inbound") {
    tab = "inbound";
  } else if (s === "events" || s === "deliveries") {
    tab = "events";
  } else if (s.startsWith("tasks/builtin/")) {
    tab = "tasks";
    builtinRuleKey = s.slice(14);
  } else if (s === "tasks") {
    tab = "tasks";
  } else {
    const m = s.startsWith("channels/") ? s.slice(9) : s;
    if (CHANNEL_DRAWERS.has(m)) {
      tab = "tasks";
      channelDrawer = m;
    }
  }
  return {
    tab,
    channelDrawer,
    builtinRuleKey,
    ruleIdToEdit: i.get("rule") || "",
    openNewRule: i.get("open") === "1",
    eventsView: s === "deliveries" ? "failed" : l === "firing" || l === "failed" ? l : null,
    eventsRuleId: i.get("ruleId") || "",
    eventId,
  };
}
function NotificationPage(e) {
  const n = useAdminLocation();
  const s = useMemo(() => {
    const I = readInitialPageData();
    if (I?.metadata?.messageCatalog?.dynamicBuiltinRules) {
      setDynamicBuiltinRules(I.metadata.messageCatalog.dynamicBuiltinRules);
    }
    return I;
  }, []);
  const i = useMemo(() => parseLocation(n.hash, n.search), []);
  const [a, l] = useState(i.tab);
  const [o, c] = useState(i.channelDrawer);
  const [u, m] = useState(null);
  const [b, p] = useState({});
  const [g, r] = useState(null);
  const [h, S] = useState(undefined);
  const [C, U] = useState(s?.incidents?.range || "7d");
  const [_, A] = useState(null);
  const [k, L] = useState(undefined);
  const [viewFilter, O] = useState(i.eventsView || "all");
  const [ruleIdFilter, F] = useState(i.eventsRuleId);
  const [pendingEventId, ae] = useState(i.eventId);
  const [X, se] = useState(i.builtinRuleKey);
  const [Te, fe] = useState(i.ruleIdToEdit);
  const [pendingOpenNewRule, Ee] = useState(i.openNewRule);
  const ruleDraftCacheRef = useRef(new Map());
  const [de, _e] = useState(false);
  const onDraftCacheChange = useCallback(() => {
    _e(ruleDraftCacheRef.current.size > 0);
  }, []);
  const [ne, R] = useState(false);
  const { confirm, dialog } = useConfirm();
  useEffect(() => {
    const I = (J) => {
      if (!(!ne && ruleDraftCacheRef.current.size === 0)) {
        J.preventDefault();
        J.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", I);
    return () => window.removeEventListener("beforeunload", I);
  }, [ne, de]);
  useEffect(() => {
    if (de) {
      return addLeaveGuard(() => {
        if (ruleDraftCacheRef.current.size === 0) {
          return true;
        }
        return confirm({
          title: "未保存更改",
          message: "离开当前页面后未保存的规则草稿将会丢失。",
          confirmLabel: "离开页面",
          cancelLabel: "继续编辑",
          tone: "danger",
        });
      });
    }
  }, [de, confirm]);
  useEffect(() => {
    const I = () => {
      const J = parseLocation(window.location.hash, window.location.search);
      l(J.tab);
      if (J.channelDrawer) {
        c(J.channelDrawer);
      }
      if (J.builtinRuleKey) {
        se(J.builtinRuleKey);
      }
      if (J.ruleIdToEdit) {
        fe(J.ruleIdToEdit);
      }
      if (J.openNewRule) {
        Ee(true);
      }
      if (J.eventsView) {
        O(J.eventsView);
      }
      if (J.eventsRuleId) {
        F(J.eventsRuleId);
      }
      if (J.eventId) {
        ae(J.eventId);
      }
    };
    I();
    window.addEventListener("hashchange", I);
    return () => window.removeEventListener("hashchange", I);
  }, [n.hash, n.search]);
  const onChange = useCallback(
    (I) => {
      const J = () => {
        l(I);
        try {
          if (window.location.hash !== `#${I}`) {
            window.history.replaceState(
              null,
              "",
              `${window.location.pathname}${window.location.search}#${I}`,
            );
            window.dispatchEvent(new HashChangeEvent("hashchange"));
          }
        } catch {
          window.location.hash = `#${I}`;
        }
      };
      if (!ne) {
        J();
        return;
      }
      confirm({
        title: "未保存更改",
        message: "切换页签后当前未保存的渠道配置不会保留。",
        confirmLabel: "放弃修改",
        cancelLabel: "继续编辑",
        tone: "danger",
      }).then((pe) => {
        if (pe) {
          R(false);
          c(null);
          J();
        }
      });
    },
    [ne, confirm],
  );
  const Ce = useRef({});
  const De = useRef({
    range: s?.incidents?.range || "7d",
  });
  const me = useQuery(
    async (I) => {
      const J = pendingPageData();
      let pe = null;
      if (J) {
        try {
          pe = await J;
        } catch {}
      }
      if (!pe) {
        pe = await fetchPageData(I);
      }
      if (!I.aborted && pe.metadata?.messageCatalog?.dynamicBuiltinRules) {
        setDynamicBuiltinRules(pe.metadata.messageCatalog.dynamicBuiltinRules);
      }
      return pe;
    },
    [],
    {
      enabled: !s,
      keepPrevious: true,
    },
  );
  const be = s ?? me.data ?? null;
  const overview = useMemo(() => {
    const I = u ?? be?.overview ?? EMPTY_OVERVIEW;
    const J = Object.entries(b);
    if (!J.length) {
      return I;
    }
    const pe = {
      ...(I.loaded || {}),
    };
    const Ve = {
      ...(I.errors || {}),
    };
    const Ue = {
      ...I,
      loaded: pe,
      errors: Ve,
    };
    for (const [pt, Tt] of J) {
      Ue[pt] = Tt;
      pe[pt] = true;
      Ve[pt] = undefined;
    }
    Ue.availability = channelAvailability({
      telegram: Ue.telegram,
      email: Ue.email,
      webhooks: Ue.webhooks,
    });
    return Ue;
  }, [u, be?.overview, b]);
  const metadata = be?.metadata ?? EMPTY_METADATA;
  const rules = g ?? be?.rules ?? [];
  const $e = h !== undefined ? h : (be?.rulesError ?? null);
  const Ae = _ ?? be?.incidents ?? null;
  const tt = k !== undefined ? k : (be?.incidentsError ?? null);
  const ue = useRef(overview);
  ue.current = overview;
  const Qe = useRef(rules);
  Qe.current = rules;
  const Pe = useRef(Ae);
  Pe.current = Ae;
  const onRulesChanged = useCallback((I) => {
    r((J) => {
      const pe = J ?? Qe.current;
      if (typeof I === "function") {
        return I(pe);
      }
      return I;
    });
  }, []);
  const Q = useQuery(
    async (I) => {
      const J = await fetchOverview(ue.current, I);
      if (!I.aborted) {
        m(J);
        p({});
      }
      return J;
    },
    [],
    {
      enabled: false,
      keepPrevious: true,
    },
  );
  const re = useCallback(() => Q.reload(), [Q.reload]);
  const onSlotLoaded = useCallback((I, J) => {
    p((pe) => ({
      ...pe,
      [I]: J,
    }));
  }, []);
  const w = useQuery(
    async (I) => {
      try {
        const J = await fetchAllRules(I);
        if (!I.aborted) {
          r(J);
          S(null);
        }
        return J;
      } catch (error) {
        if (!I.aborted) {
          S(error);
          const pe = Ce.current;
          if (!pe.silent && (pe.notifyOnError || Qe.current.length > 0)) {
            n_2(readErrorMessage(error, "通知规则"), "error");
          }
        }
        throw error;
      }
    },
    [],
    {
      enabled: false,
      keepPrevious: true,
    },
  );
  const onRefreshRules = useCallback(
    (I = {}) => {
      Ce.current = I;
      if (!I.silent) {
        S(null);
      }
      return w.reload();
    },
    [w.reload],
  );
  const B = useQuery(
    async (I) => {
      const { range, silent, notifyOnError } = De.current;
      try {
        const Ue = await fetchIncidents(range, I);
        if (!I.aborted) {
          A(Ue);
          L(null);
        }
        return Ue;
      } catch (error) {
        if (!I.aborted) {
          L(error);
          const pt = Pe.current;
          if (pt) {
            U(pt.range);
          }
          if (!silent && (notifyOnError || pt)) {
            n_2(readErrorMessage(error, "通知记录"), "error");
          }
        }
        throw error;
      }
    },
    [],
    {
      enabled: false,
      keepPrevious: true,
    },
  );
  const f = useCallback(
    (range = C, J = {}) => {
      De.current = {
        range,
        ...J,
      };
      if (!J.silent) {
        L(null);
      }
      return B.reload();
    },
    [C, B.reload],
  );
  const overviewLoading = me.loading || Q.loading;
  const loading = me.loading || (w.loading && !Ce.current.silent);
  const N = me.loading || (B.loading && !De.current.silent);
  useEffect(() => {
    const I = (J) => {
      const pe = J.detail?.tools;
      if (Array.isArray(pe)) {
        if (pe.some((Ve) => /^notification_(channel|webhook)_/.test(Ve))) {
          re();
        }
        if (pe.some((Ve) => Ve.startsWith("alert_rule_"))) {
          onRefreshRules({
            silent: true,
          });
        }
      }
    };
    window.addEventListener("nodelux:data-changed", I);
    return () => window.removeEventListener("nodelux:data-changed", I);
  }, [re, onRefreshRules]);
  const pendingEditRule = useMemo(() => {
    if (rules.length) {
      if (X) {
        return rules.find((I) => I.source_id === `${X}:builtin`) || null;
      }
      return (Te && rules.find((I) => I.id === Te)) || null;
    }
    return null;
  }, [rules, X, Te]);
  const onClearPendingEdit = useCallback(() => {
    se("");
    fe("");
    updateUrl(
      (I) => {
        I.delete("rule");
        I.delete("builtinRule");
      },
      window.location.hash.startsWith("#tasks/builtin/") ? "#tasks" : undefined,
    );
  }, []);
  const onJumpToRuleEvents = useCallback(
    (I) => {
      F(I);
      O("all");
      updateUrl((J) => {
        J.set("ruleId", I);
        J.delete("view");
      });
      onChange("events");
    },
    [onChange],
  );
  const onClearRuleFilter = useCallback(() => {
    F("");
    updateUrl((I) => {
      I.delete("ruleId");
    });
  }, []);
  const onViewFilterChange = useCallback((I) => {
    O(I);
    updateUrl((J) => {
      if (I === "all") {
        J.delete("view");
      } else {
        J.set("view", I);
      }
    });
  }, []);
  const onJumpToRule = useCallback(
    (I) => {
      fe(I);
      onChange("tasks");
    },
    [onChange],
  );
  const onClearPendingEventId = useCallback(() => {
    ae("");
    updateUrl((I) => {
      I.delete("eventId");
    });
  }, []);
  const onClearPendingOpenNewRule = useCallback(() => {
    Ee(false);
    updateUrl((I) => {
      I.delete("open");
    });
  }, []);
  const We = useCallback(() => {
    c(null);
    const I = window.location.hash.replace(/^#/, "");
    const J = I.startsWith("channels/") ? I.slice(9) : I;
    if (CHANNEL_DRAWERS.has(J)) {
      updateUrl(() => {}, "#tasks");
    }
  }, []);
  return (
    <div className="admin-entry-stack min-w-0" data-admin-page-view="notification">
      <PageHeader title="通知管理">
        <SubTabs
          variant="line"
          ariaLabel="通知管理页签"
          value={a}
          onChange={onChange}
          transition={!ne}
          items={[
            {
              id: "tasks",
              label: "通知规则",
              count: rules.length > 0 ? rules.length : undefined,
              countLoading: loading && rules.length === 0 && !$e,
            },
            {
              id: "inbound",
              label: "接收入口",
            },
            {
              id: "events",
              label: "通知记录",
              count: Ae ? Ae.incidents.length : undefined,
              countLoading: N && !Ae && !tt,
            },
          ]}
        />
      </PageHeader>
      <TabPanel tabKey={a} className="admin-entry-stack min-w-0">
        {a === "tasks" ? (
          <RulesTab
            overview={overview}
            overviewLoading={overviewLoading}
            onReloadOverview={() => void re()}
            incidents={Ae}
            incidentsLoading={N}
            rules={rules}
            loading={loading}
            loadError={$e}
            metadata={metadata}
            ruleDraftCacheRef={ruleDraftCacheRef}
            onDraftCacheChange={onDraftCacheChange}
            pendingEditRule={pendingEditRule}
            onClearPendingEdit={onClearPendingEdit}
            pendingOpenNewRule={pendingOpenNewRule}
            onClearPendingOpenNewRule={onClearPendingOpenNewRule}
            onOpenChannelDrawer={c}
            onRefreshRules={onRefreshRules}
            onRulesChanged={onRulesChanged}
            onJumpToRuleEvents={onJumpToRuleEvents}
          />
        ) : null}
        {a === "inbound" ? (
          <InboundTab
            active={a === "inbound"}
            servers={metadata.servers}
            serversLoaded={metadata.serversLoaded}
          />
        ) : null}
        {a === "events" ? (
          <EventsTab
            incidentsData={Ae}
            rules={rules}
            loading={N}
            loadError={tt}
            range={C}
            viewFilter={viewFilter}
            ruleIdFilter={ruleIdFilter}
            pendingEventId={pendingEventId}
            onRangeChange={(I) => {
              U(I);
              f(I, {
                notifyOnError: true,
              });
            }}
            onViewFilterChange={onViewFilterChange}
            onClearRuleFilter={onClearRuleFilter}
            onClearPendingEventId={onClearPendingEventId}
            onRefresh={() =>
              f(C, {
                notifyOnError: true,
              })
            }
            onJumpToRule={onJumpToRule}
          />
        ) : null}
      </TabPanel>
      <PolicyDrawer
        open={o === "policy"}
        overview={overview}
        sourceSite={metadata.sourceSite}
        onClose={We}
        onSaved={(I) => onSlotLoaded("policy", I)}
        onSlotLoaded={onSlotLoaded}
        onDirtyChange={R}
      />
      <TelegramDrawer
        open={o === "telegram"}
        overview={overview}
        onClose={We}
        onSaved={() => void re()}
        onSlotLoaded={onSlotLoaded}
        onDirtyChange={R}
      />
      <EmailDrawer
        open={o === "email"}
        overview={overview}
        onClose={We}
        onSaved={() => void re()}
        onSlotLoaded={onSlotLoaded}
        onDirtyChange={R}
      />
      <WebhookDrawer
        open={o === "webhook"}
        overview={overview}
        siteName={metadata.siteName}
        onClose={We}
        onSaved={() => void re()}
        onSlotLoaded={onSlotLoaded}
        onDirtyChange={R}
      />
      {dialog}
    </div>
  );
}
export function prefetch(e, n) {
  return fetchPageData().catch(() => null);
}
export { NotificationPage as default, prefetch as prefetchNotificationData };
