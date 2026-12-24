import { fetchJSON as a_1, HttpError as H_1, describeRequestError as d_1 } from "../app/http";
import { useState, useRef, useMemo, useEffect, Fragment, useCallback } from "react";
import { createPortal } from "react-dom";
import { usePopoverPosition as u_1, toast as n_1, Dialog as D_1 } from "../app/ui-core";
import { Icon as I } from "../app/Icon";
import { StateLines, StateNote } from "../app/State";
import {
  useEmerge,
  useAdminLocation,
  readInitialPageData,
  pendingPageData,
  invalidatePageData,
} from "./admin-router";
import {
  StatCard,
  Select,
  Badge,
  EmptyState,
  FormDrawerFooter,
  Button,
  Switch,
  Checkbox,
  Drawer,
  useDrawerClose,
  SubTabs,
  PageHeader,
} from "./admin-core";
import "./admin";
import { BusinessTime as B } from "../app/business-time";
import { copyText as c_1 } from "../app/clipboard";
import "../app/format";
import "../app/traffic-libs";
import "../app/shared-utils";
import "../app/shared-libs";
import "../app/runtime";
const TASKS_API = "/api/admin/scheduled-tasks";
function unwrapResponse(t, n) {
  if (!t || t.status !== 1) {
    const a =
      (typeof t?.message === "string" && t.message) ||
      (typeof t?.msg === "string" && t.msg) ||
      (typeof t?.data === "string" && t.data) ||
      "请求失败";
    throw new H_1(a, 200, t, n);
  }
  return t.data;
}
function normalizeTasksResponse(t) {
  return {
    tasks: Array.isArray(t?.tasks) ? t.tasks : [],
    runStats: {
      completed: Number(t?.runStats?.completed) || 0,
      failed: Number(t?.runStats?.failed) || 0,
      more: t?.runStats?.more === true,
    },
    taskTypes:
      Array.isArray(t?.taskTypes) && t.taskTypes.length
        ? t.taskTypes
        : [
            {
              type: "database_backup",
              label: "数据库备份",
            },
            {
              type: "agent_script",
              label: "节点脚本",
            },
          ],
    taskTypeOptions: t?.taskTypeOptions && typeof t.taskTypeOptions === "object" ? t.taskTypeOptions : {},
    scheduler: t?.scheduler && typeof t.scheduler === "object" ? t.scheduler : null,
    timezone: typeof t?.timezone === "string" ? t.timezone : "",
  };
}
async function fetchTasks(n) {
  const a = await a_1(`${TASKS_API}?runLimit=1`, {
    cache: "no-store",
    signal: n,
  });
  return normalizeTasksResponse(unwrapResponse(a, "GET"));
}
// 运行记录按任务单独读：从所有任务最近的几百条里挑，跑得勤的会把别的挤没
async function fetchRuns(t, n) {
  const a = await a_1(`${TASKS_API}/runs?taskId=${encodeURIComponent(t)}`, {
    cache: "no-store",
    signal: n,
  });
  const s = unwrapResponse(a, "GET");
  return (Array.isArray(s?.runs) ? s.runs : []).map((r) => ({
    ...r,
    backupFileName: r.result?.backup,
  }));
}
async function createTask(t) {
  const n = await a_1(TASKS_API, {
    method: "POST",
    body: JSON.stringify(t),
  });
  return unwrapResponse(n, "POST");
}
async function updateTask(t, n) {
  const a = await a_1(`${TASKS_API}/${encodeURIComponent(t)}`, {
    method: "PATCH",
    body: JSON.stringify(n),
  });
  return unwrapResponse(a, "PATCH");
}
async function deleteTask(t) {
  const n = await a_1(`${TASKS_API}/${encodeURIComponent(t)}`, {
    method: "DELETE",
  });
  return unwrapResponse(n, "DELETE");
}
async function runTaskNow(t) {
  const n = await a_1(`${TASKS_API}/${encodeURIComponent(t)}/run-now`, {
    method: "POST",
  });
  return unwrapResponse(n, "POST");
}
async function fetchJob(t, n) {
  const a = await a_1(`${TASKS_API}/jobs/${encodeURIComponent(t)}`, {
    cache: "no-store",
    signal: n,
  });
  return unwrapResponse(a, "GET");
}
async function fetchRun(t) {
  const n = await a_1(`${TASKS_API}/runs/${encodeURIComponent(t)}`, {
    cache: "no-store",
  });
  return unwrapResponse(n, "GET");
}
async function validateCron(expr, signal) {
  const a = await a_1(`${TASKS_API}/cron/validate?expr=${encodeURIComponent(expr)}`, {
    cache: "no-store",
    signal,
  });
  return unwrapResponse(a, "GET");
}
const DAY_SEC = 1440 * 60;
const OVERDUE_GRACE_SEC = 300;
const MAX_ALERTS = 4;
const MAX_SCRIPT_BYTES = 32 * 1024;
const DEFAULT_TIMEOUT_SEC = 120;
const MAX_TIMEOUT_SEC = 600;
const BUILTIN_TASK_TYPES = [
  {
    type: "database_backup",
    label: "数据库备份",
  },
  {
    type: "agent_script",
    label: "节点脚本",
  },
];
const TYPE_HINTS = {
  database_backup: {
    createStatus: "默认每天 03:00 创建数据库备份",
    editStatus: "正在编辑数据库定时备份任务",
  },
  agent_script: {
    createStatus: "新建节点脚本默认停用，保存后可先立即执行验证",
    editStatus: "正在编辑节点定时脚本",
  },
};
class DraftValidationError extends Error {
  constructor(n) {
    super(n);
    this.isValidationError = true;
    this.name = "DraftValidationError";
  }
}
function pad2(t) {
  return String(t).padStart(2, "0");
}
function clampInt(t, n, a, s) {
  const r = typeof t === "number" ? Math.trunc(t) : Number.parseInt(String(t), 10);
  if (Number.isFinite(r)) {
    return Math.max(n, Math.min(a, r));
  }
  return s;
}
// 输入框里正在打的数字：删空了就先空着（按默认值算），不然删不掉旧数字
const typedInt = (t, max) => (t === "" ? "" : clampInt(t, 0, max, ""));
function formatDateTime(t) {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) {
    return "—";
  }
  const a = B.parts(n * 1000);
  return `${a.year}/${pad2(a.month0 + 1)}/${pad2(a.day)} ${pad2(a.hour)}:${pad2(a.minute)}:${pad2(a.second)}`;
}
function formatTime(time) {
  const n = Number(time);
  if (!Number.isFinite(n) || n <= 0) {
    return "—";
  }
  const a = B.parts(n * 1000);
  return `${pad2(a.month0 + 1)}-${pad2(a.day)} ${pad2(a.hour)}:${pad2(a.minute)}`;
}
function formatRelative(t, n = Math.floor(Date.now() / 1000)) {
  const a = Number(t);
  if (!Number.isFinite(a) || a <= 0) {
    return "";
  }
  const s = a - n;
  const r = Math.abs(s);
  if (r < 60) {
    if (s >= 0) {
      return "1 分钟内";
    }
    return "刚刚";
  }
  if (r < 3600) {
    const m = Math.round(r / 60);
    if (s >= 0) {
      return `${m} 分钟后`;
    }
    return `${m} 分钟前`;
  }
  if (r < DAY_SEC) {
    const m = Math.round(r / 3600);
    if (s >= 0) {
      return `${m} 小时后`;
    }
    return `${m} 小时前`;
  }
  const i = Math.round(r / DAY_SEC);
  if (s >= 0) {
    return `${i} 天后`;
  }
  return `${i} 天前`;
}
function formatRunDuration(startedAt, finishedAt) {
  const a = Number(startedAt);
  const s = Number(finishedAt);
  if (!Number.isFinite(a) || !Number.isFinite(s) || a <= 0 || s < a) {
    return "";
  }
  const r = Math.round(s - a);
  if (r < 1) {
    return "<1 秒";
  }
  if (r < 60) {
    return `${r} 秒`;
  }
  const i = Math.floor(r / 60);
  const m = r % 60;
  if (m > 0) {
    return `${i} 分 ${m} 秒`;
  }
  return `${i} 分钟`;
}
function byteLength(t) {
  return new TextEncoder().encode(String(t || "")).length;
}
function formatBytes(t) {
  if (t < 1024) {
    return `${t} B`;
  }
  return `${(t / 1024).toFixed(1)} KiB`;
}
const WEEKDAY_LABELS = {
  0: "周日",
  7: "周日",
  1: "周一",
  2: "周二",
  3: "周三",
  4: "周四",
  5: "周五",
  6: "周六",
};
function weekdayLabel(t) {
  return WEEKDAY_LABELS[String(t)] ?? "周一";
}
function describeCron(cronExpr) {
  const n = String(cronExpr || "").trim();
  if (!n) {
    return "自定义周期";
  }
  const a = n.split(/\s+/);
  if (a.length !== 5) {
    return n;
  }
  const [s = "", r = "", i = "", m = "", o = ""] = a;
  if (/^\d+$/.test(s) && /^\d+$/.test(r) && i === "*" && m === "*" && o === "*") {
    return `每天 ${pad2(r)}:${pad2(s)}`;
  }
  if (/^\d+$/.test(s) && /^\d+$/.test(r) && i === "*" && m === "*" && WEEKDAY_LABELS[o]) {
    return `每${WEEKDAY_LABELS[o]} ${pad2(r)}:${pad2(s)}`;
  }
  if (/^\d+$/.test(s) && /^\d+$/.test(r) && /^\d+$/.test(i) && m === "*" && o === "*") {
    return `每月 ${i} 日 ${pad2(r)}:${pad2(s)}`;
  }
  const p = r.match(/^\*\/(\d+)$/);
  if (/^\d+$/.test(s) && p && i === "*" && m === "*" && o === "*") {
    return `每隔 ${p[1]} 小时`;
  }
  const d = s.match(/^\*\/(\d+)$/);
  if (d && r === "*" && i === "*" && m === "*" && o === "*") {
    return `每隔 ${d[1]} 分钟`;
  }
  return "自定义周期";
}
function parseSchedule(t, n) {
  const a = {
    preset: "custom",
    hour: n?.hour ?? 3,
    minute: n?.minute ?? 0,
    weekday: n?.weekday ?? "1",
    monthDay: n?.monthDay ?? 1,
    interval: n?.interval ?? 6,
  };
  const s = String(t || "")
    .trim()
    .split(/\s+/);
  if (s.length !== 5) {
    return a;
  }
  const [r = "", i = "", m = "", o = "", p = ""] = s;
  if (/^\d+$/.test(r) && /^\d+$/.test(i) && m === "*" && o === "*" && p === "*") {
    return {
      ...a,
      preset: "daily",
      hour: clampInt(i, 0, 23, 3),
      minute: clampInt(r, 0, 59, 0),
    };
  }
  if (/^\d+$/.test(r) && /^\d+$/.test(i) && m === "*" && o === "*" && /^[0-7]$/.test(p)) {
    return {
      ...a,
      preset: "weekly",
      hour: clampInt(i, 0, 23, 3),
      minute: clampInt(r, 0, 59, 0),
      weekday: p === "7" ? "0" : p,
    };
  }
  if (/^\d+$/.test(r) && /^\d+$/.test(i) && /^\d+$/.test(m) && o === "*" && p === "*") {
    return {
      ...a,
      preset: "monthly",
      hour: clampInt(i, 0, 23, 3),
      minute: clampInt(r, 0, 59, 0),
      monthDay: clampInt(m, 1, 31, 1),
    };
  }
  const d = i.match(/^\*\/(\d+)$/);
  if (r === "0" && d && m === "*" && o === "*" && p === "*") {
    return {
      ...a,
      preset: "interval",
      interval: clampInt(d[1] ?? "6", 1, 23, 6),
    };
  }
  return a;
}
function scheduleToCron(t) {
  const n = clampInt(t.hour, 0, 23, 3);
  const a = clampInt(t.minute, 0, 59, 0);
  const s = `${pad2(n)}:${pad2(a)}`;
  const r = String(clampInt(t.weekday, 0, 6, 1));
  const i = clampInt(t.monthDay, 1, 31, 1);
  const m = clampInt(t.interval, 1, 23, 6);
  if (t.preset === "daily") {
    return {
      cronExpr: `${a} ${n} * * *`,
      summary: `每天 ${s} 执行`,
    };
  }
  if (t.preset === "weekly") {
    return {
      cronExpr: `${a} ${n} * * ${r}`,
      summary: `每${weekdayLabel(r)} ${s} 执行`,
    };
  }
  if (t.preset === "monthly") {
    return {
      cronExpr: `${a} ${n} ${i} * *`,
      summary: `每月 ${i} 号 ${s} 执行`,
    };
  }
  if (t.preset === "interval") {
    return {
      cronExpr: `0 */${m} * * *`,
      summary: `每隔 ${m} 小时执行`,
    };
  }
  return {
    cronExpr: "",
    summary: "自定义 Cron 表达式",
  };
}
function parseCronNumber(t, n, a, s) {
  if (!/^\d+$/.test(t)) {
    return null;
  }
  const r = Number(t);
  if (!Number.isInteger(r) || r < n || r > a) {
    return null;
  }
  if (s && r === 7) {
    return 0;
  }
  return r;
}
function parseCronField(t, n, a, s) {
  const set = new Set();
  const i = String(t || "").trim();
  if (!i) {
    return null;
  }
  for (const m of i.split(",")) {
    const [o = "", p] = m.trim().split("/");
    const d = p == null ? 1 : Number(p);
    if (!Number.isInteger(d) || d < 1) {
      return null;
    }
    let b;
    let x;
    if (o === "*") {
      b = n;
      x = a;
    } else if (o.includes("-")) {
      const c = o.split("-");
      if (
        c.length !== 2 ||
        ((b = parseCronNumber(c[0] ?? "", n, a, false)),
        (x = parseCronNumber(c[1] ?? "", n, a, false)),
        b == null || x == null || b > x)
      ) {
        return null;
      }
    } else {
      b = parseCronNumber(o, n, a, s);
      x = d > 1 ? a : b;
      if (b == null || x == null) {
        return null;
      }
    }
    for (let c = b; c <= x; c += d) {
      set.add(s && c === 7 ? 0 : c);
    }
  }
  if (set.size) {
    return set;
  }
  return null;
}
function parseCron(t) {
  const n = String(t || "")
    .trim()
    .replace(/\s+/g, " ")
    .split(" ");
  if (n.length !== 5) {
    return null;
  }
  const minute = parseCronField(n[0] ?? "", 0, 59, false);
  const hour = parseCronField(n[1] ?? "", 0, 23, false);
  const day = parseCronField(n[2] ?? "", 1, 31, false);
  const month = parseCronField(n[3] ?? "", 1, 12, false);
  const weekday = parseCronField(n[4] ?? "", 0, 7, true);
  if (!minute || !hour || !day || !month || !weekday) {
    return null;
  }
  return {
    minute,
    hour,
    day,
    month,
    weekday,
    anyDay: n[2] === "*" || n[4] === "*",
  };
}
function dayMatches(t, a) {
  const d = t.day.has(a.day);
  const w = t.weekday.has(a.weekday);
  return t.anyDay ? d && w : d || w; // 日期和星期都填了，满足一个就执行
}
function cronMatches(t, n) {
  const a = B.parts(n);
  return (
    t.minute.has(a.minute) &&
    t.hour.has(a.hour) &&
    t.month.has(a.month0 + 1) &&
    dayMatches(t, a)
  );
}
function nextRunTimes(t, n = 5, nextRunAt, s = Math.floor(Date.now() / 1000)) {
  const r = parseCron(t);
  const i = [];
  if (Number.isFinite(Number(nextRunAt)) && Number(nextRunAt) > 0) {
    i.push(Number(nextRunAt));
  }
  if (!r || i.length >= n) {
    return i.slice(0, n);
  }
  const m = i.length ? i[i.length - 1] : s;
  let o = Math.floor((m * 1000) / 60000) * 60000 + 60000;
  const p = o + 6 * 366 * DAY_SEC * 1000;
  while (o <= p && i.length < n) {
    const d = B.parts(o);
    if (!r.month.has(d.month0 + 1) || !dayMatches(r, d)) {
      const b = (23 - d.hour) * 60 + (60 - d.minute);
      o += b * 60000;
      continue;
    }
    if (!r.hour.has(d.hour)) {
      o += (60 - d.minute) * 60000;
      continue;
    }
    if (r.minute.has(d.minute)) {
      i.push(Math.floor(o / 1000));
    }
    o += 60000;
  }
  return i;
}
function isEnabled(t) {
  return !!(t && t.enabled !== false);
}
function isLastRunFailed(t) {
  const n = String(t?.lastStatus || "").toLowerCase();
  return n === "failed" || n === "timeout" || n === "error";
}
function taskTypeLabel(t, n = BUILTIN_TASK_TYPES) {
  const a = String(t || "").trim();
  const s = n.find((r) => r.type === a) || BUILTIN_TASK_TYPES.find((r) => r.type === a);
  if (s) {
    return s.label;
  }
  return a || "定时任务";
}
function taskTitle(t, n) {
  return t?.name || t?.typeLabel || taskTypeLabel(t?.type, n) || "定时任务";
}
function nodeLabel(t, n) {
  const a = String(t || "").trim();
  if (!a) {
    return "";
  }
  const r = (Array.isArray(n?.agent_script?.nodes) ? n.agent_script.nodes : []).find(
    (o) => String(o.sid || "") === a,
  );
  const i = String(r?.name || "").trim();
  if (i) {
    if (r?.execDisabled) {
      return `${i}（${r.reason || "未允许运行脚本"}）`;
    }
    return i;
  }
  const m = String(n?.agent_script?.serverNames?.[a] || "").trim();
  if (m) {
    return `${m}（暂不可用）`;
  }
  return "节点已删除";
}
// WebDAV 没启用（选项还没读到时当作启用）
function webdavOff(taskTypeOptions) {
  return taskTypeOptions?.database_backup?.webdavEnabled === false;
}
function taskSubtitle(t, taskTypes, taskTypeOptions) {
  const s = t.typeLabel || taskTypeLabel(t.type, taskTypes);
  if (t.type === "agent_script") {
    const r = typeof t.params?.sid === "string" ? t.params.sid : "";
    const i = Number(t.params?.timeoutSec) || DEFAULT_TIMEOUT_SEC;
    return `${s} · ${nodeLabel(r, taskTypeOptions) || "未选择节点"} · 超时 ${i} 秒`;
  }
  if (t.type === "database_backup") {
    const r = t.params || {};
    const i = [s];
    i.push(
      r.syncWebDav === false
        ? "仅本地备份"
        : webdavOff(taskTypeOptions)
          ? "只存本机（WebDAV 未启用）"
          : "同步 WebDAV",
    );
    if (r.retention?.mode === "none") {
      i.push("不自动清理");
    } else {
      i.push(`保留 ${r.retention?.keepCount || 7} 份`);
    }
    return i.join(" · ");
  }
  return s;
}
function lastStatusLabel(lastStatus) {
  const n = {
    completed: "最近成功",
    success: "最近成功",
    failed: "最近失败",
    waiting: "等待节点",
    running: "执行中",
    timeout: "执行超时",
    skipped: "已跳过",
    unavailable: "结果已清理",
  };
  const a = String(lastStatus || "").toLowerCase();
  return n[a] || lastStatus || "未执行";
}
function runStatusLabel(t) {
  const n = {
    completed: "执行成功",
    success: "执行成功",
    failed: "执行失败",
    waiting: "等待节点",
    running: "执行中",
    timeout: "执行超时",
    skipped: "已跳过",
    unavailable: "结果已清理",
  };
  const a = String(t || "").toLowerCase();
  return n[a] || t || "未执行";
}
function statusTone(t) {
  const n = String(t || "").toLowerCase();
  if (n === "completed" || n === "success") {
    return "success";
  }
  if (n === "failed" || n === "timeout" || n === "error") {
    return "danger";
  }
  if (n === "running") {
    return "info";
  }
  if (n === "waiting" || n === "queued" || n === "skipped") {
    return "warning";
  }
  return "neutral";
}
function triggerLabel(triggerSource) {
  const n = String(triggerSource || "").toLowerCase();
  if (n === "manual" || n === "run_now") {
    return "手动执行";
  }
  if (n === "schedule" || n === "cron") {
    return "定时触发";
  }
  if (triggerSource) {
    return String(triggerSource);
  }
  return "定时触发";
}
function upcomingRuns(t, n, a, s) {
  const time = Number(t?.nextRunAt);
  if (!isEnabled(t) || !Number.isFinite(time) || time <= 0 || time > a) {
    return [];
  }
  const i = parseCron(t.cronExpr);
  const name = taskTitle(t, s);
  if (!i) {
    if (time >= n && time <= a) {
      return [
        {
          time,
          name,
          taskId: t.id,
        },
      ];
    }
    return [];
  }
  const o = [];
  const p = Math.max(n, time);
  let d = Math.floor((p * 1000) / 60000) * 60000;
  for (Math.floor(d / 1000) < p && (d += 60000); Math.floor(d / 1000) <= a;) {
    if (cronMatches(i, d)) {
      o.push({
        time: Math.floor(d / 1000),
        name,
        taskId: t.id,
      });
    }
    d += 60000;
  }
  return o;
}
function buildAlerts(tasks, scheduler, s, taskTypes) {
  const i = [];
  const set = new Set();
  const o = tasks.filter(isEnabled);
  const p = (d, b) => {
    if (!set.has(d)) {
      set.add(d);
      i.push(b);
    }
  };
  if (o.length > 0 && scheduler?.running === false) {
    p("scheduler-stopped", "调度器未运行");
  }
  for (const d of o) {
    const b = Number(d.nextRunAt);
    if (Number.isFinite(b) && b > 0 && b < s - OVERDUE_GRACE_SEC) {
      p(`overdue:${d.id || d.type}`, `${taskTitle(d, taskTypes)} 已错过`);
    }
    if (isLastRunFailed(d)) {
      p(`failed:${d.id || d.type}`, `${taskTitle(d, taskTypes)} 最近失败`);
    }
  }
  return {
    count: i.length,
    text: i.length ? i[0] : "无需操作",
  };
}
function upcomingSchedule(tasks, n, taskTypes) {
  const s = n + DAY_SEC;
  const items = tasks
    .filter(isEnabled)
    .flatMap((d) => upcomingRuns(d, n, s, taskTypes))
    .sort((d, b) => d.time - b.time || d.name.localeCompare(b.name, "zh-CN"));
  const r_length = items.length;
  const m = items[0] ?? null;
  const o = Math.max(0, r_length - 1);
  const nearestText = m ? `${formatTime(m.time)} · ${m.name}${o ? ` · 另 ${o} 次` : ""}` : "暂无计划";
  return {
    count: r_length,
    nearestText,
    items,
  };
}
function jobStats(t, scheduler) {
  let queuedJobs = 0;
  let s = 0;
  for (const m of t) {
    if (!(m.status === "completed" || m.status === "failed")) {
      if (m.status === "queued") {
        queuedJobs += 1;
      } else {
        s += 1;
      }
    }
  }
  const runningCount = Math.max(s, Number(scheduler?.inFlightTasks || 0));
  const meta =
    queuedJobs > 0 ? `排队 ${queuedJobs} 个` : scheduler?.running === false ? "调度器未运行" : "调度器运行中";
  return {
    runningCount,
    queuedJobs,
    meta,
  };
}
function execDisabledNote(t, agentSid) {
  const a = t.filter((o) => o.execDisabled === true);
  if (!a.length) {
    return "";
  }
  const s = a.find((o) => String(o.sid || "") === String(agentSid || ""));
  const off = (s ? [s] : a).filter((o) => o.openGuide?.command); // 关着开关的；离线、版本旧等原因写在节点名后面
  const how = off.length
    ? `到节点上运行 ${off[0].openGuide.command} 打开${off.some((o) => o.openGuide.canUseSsh) ? "；存了 SSH 的节点也可以在服务器编辑页「高级与通知」里打开" : ""}`
    : "";
  if (s) {
    return `所选节点现在不能运行脚本（${s.reason || "未允许运行脚本"}），到点不会执行。${how}`;
  }
  return how && `标「未允许运行脚本」的节点，${how}`;
}
function toDraft(t, n, taskTypeOptions) {
  const s = String(t?.type || n || "database_backup").trim() || "database_backup";
  const r = s === "agent_script";
  const i = t?.params || {};
  const m = i.retention && typeof i.retention === "object" ? i.retention : {};
  const p =
    (Array.isArray(taskTypeOptions?.agent_script?.nodes) ? taskTypeOptions.agent_script.nodes : []).find(
      (b) => !b.execDisabled,
    )?.sid || "";
  const d = typeof i.sid === "string" ? i.sid.trim() : "";
  return {
    id: t?.id || "",
    type: s,
    name: t?.name || (r ? "节点定时脚本" : "数据库定时备份"),
    enabled: t ? t.enabled !== false : !r,
    cronExpr: t?.cronExpr || "0 3 * * *",
    syncWebDav: i.syncWebDav !== false,
    retentionEnabled: m.mode !== "none",
    retentionCount: String(m.keepCount || 7),
    agentSid: t ? d : d || p,
    agentTimeout: String(i.timeoutSec || DEFAULT_TIMEOUT_SEC),
    agentScript: typeof i.script === "string" ? i.script : "",
  };
}
function draftSnapshot(t) {
  return JSON.stringify(t);
}
function draftToPayload(t) {
  const n = String(t.type || "database_backup").trim() || "database_backup";
  const a = t.name.trim();
  if (!a) {
    throw new DraftValidationError("输入任务名称");
  }
  const cronExpr = t.cronExpr.trim();
  if (!cronExpr) {
    throw new DraftValidationError("输入 Cron 表达式");
  }
  let params = {};
  if (n === "database_backup") {
    const i = Number.parseInt(t.retentionCount || "7", 10);
    params = {
      syncWebDav: !!t.syncWebDav,
      retention: t.retentionEnabled
        ? {
            mode: "count",
            keepCount: Number.isFinite(i) && i > 0 ? i : 7,
            cleanupWebDav: true,
          }
        : {
            mode: "none",
          },
    };
  } else if (n === "agent_script") {
    const sid = t.agentSid.trim();
    const script = t.agentScript;
    const timeoutSec = Number(t.agentTimeout || DEFAULT_TIMEOUT_SEC);
    if (!sid) {
      throw new DraftValidationError("选择执行脚本的 Linux 节点");
    }
    if (!script.trim()) {
      throw new DraftValidationError("输入需要执行的节点脚本");
    }
    if (byteLength(script) > MAX_SCRIPT_BYTES) {
      throw new DraftValidationError("节点脚本不能超过 32 KiB");
    }
    if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > MAX_TIMEOUT_SEC) {
      throw new DraftValidationError("脚本超时必须是 1–600 秒的整数");
    }
    params = {
      sid,
      script,
      timeoutSec,
    };
  }
  return {
    id: t.id.trim(),
    type: n,
    name: a,
    enabled: !!t.enabled,
    cronExpr,
    params,
  };
}
function taskMatches(t, type, a, s, r) {
  if (type !== "all" && t.type !== type) {
    return false;
  }
  if (a) {
    return [
      t.name,
      t.typeLabel || taskTypeLabel(t.type, s),
      t.cronExpr,
      describeCron(t.cronExpr),
      t.type === "agent_script" ? nodeLabel(typeof t.params?.sid === "string" ? t.params.sid : "", r) : "",
    ]
      .join(" ")
      .toLowerCase()
      .includes(a);
  }
  return true;
}
function matchesStatus(t, status) {
  switch (status) {
    case "enabled":
      return isEnabled(t);
    case "disabled":
      return !isEnabled(t);
    case "failed":
      return isLastRunFailed(t);
    default:
      return true;
  }
}
function filterTasks(tasks, n, taskTypes, taskTypeOptions) {
  const r = n.search.trim().toLowerCase();
  return tasks.filter(
    (i) => taskMatches(i, n.type, r, taskTypes, taskTypeOptions) && matchesStatus(i, n.status),
  );
}
function statusCounts(tasks, n, taskTypes, taskTypeOptions) {
  const r = n.search.trim().toLowerCase();
  const i = tasks.filter((d) => taskMatches(d, n.type, r, taskTypes, taskTypeOptions));
  let m = 0;
  let disabled = 0;
  let p = 0;
  for (const d of i) {
    if (isEnabled(d)) {
      m += 1;
    } else {
      disabled += 1;
    }
    if (isLastRunFailed(d)) {
      p += 1;
    }
  }
  return {
    all: i.length,
    enabled: m,
    disabled,
    failed: p,
  };
}
function TasksOverview({
  tasks,
  runStats: F,
  scheduler,
  taskTypes,
  activeJobs,
  loaded,
  initialSettled = loaded,
  loadError = "",
  statusFilter,
  onToggleFailedFilter,
}) {
  const [b, x] = useState(false);
  const c = useRef(null);
  const h = useRef(null);
  const v = Math.floor(Date.now() / 1000);
  const S = useMemo(
    () => buildAlerts(tasks, scheduler, v, taskTypes),
    [tasks, scheduler, v, taskTypes],
  );
  const E = useMemo(() => upcomingSchedule(tasks, v, taskTypes), [tasks, v, taskTypes]);
  const P = useMemo(() => jobStats(activeJobs.values(), scheduler), [activeJobs, scheduler]);
  const H = loaded && E.items.length > 1;
  const M = b && H;
  u_1(M, c, h, {
    align: "left",
    gap: 8,
    edge: 12,
    matchWidth: true,
  });
  useEffect(() => {
    if (!M) {
      return;
    }
    const K = (ne) => {
      const ne_target = ne.target;
      if (!c.current?.contains(ne_target) && !h.current?.contains(ne_target)) {
        x(false);
      }
    };
    const L = (ne) => {
      if (ne.key === "Escape") {
        x(false);
      }
    };
    document.addEventListener("pointerdown", K);
    document.addEventListener("keydown", L);
    return () => {
      document.removeEventListener("pointerdown", K);
      document.removeEventListener("keydown", L);
    };
  }, [M]);
  const loading = !initialSettled;
  const C = !loading && !loaded && !!loadError;
  const V = E.items.slice(0, MAX_ALERTS);
  const J = Math.max(0, E.items.length - V.length);
  return (
    <section
      className="admin-stat-grid"
      aria-label="调度状态概览"
      aria-busy={loading || undefined}
      aria-live={!loading && !C ? "polite" : undefined}
    >
      <StatCard
        label="需处理"
        loading={loading}
        reserveMeta
        value={C ? "—" : String(S.count)}
        meta={
          C ? (
            "读取失败，暂不可用"
          ) : (
            <span className="st-stat-meta">
              <span className="st-dot" data-tone={S.count > 0 ? "danger" : "success"} aria-hidden="true" />
              <span className="st-truncate" data-tooltip={S.text}>
                {S.text}
              </span>
            </span>
          )
        }
        icon={loading ? "healthy" : C || S.count > 0 ? "severity-danger" : "healthy"}
        tone={loading ? "neutral" : C || S.count > 0 ? "danger" : "success"}
        active={!loading && !C && statusFilter === "failed"}
        onClick={C ? undefined : onToggleFailedFilter}
      />
      <div ref={c} className="st-stat-slot">
        <StatCard
          label="未来 24 小时"
          loading={loading}
          reserveMeta
          value={C ? "—" : String(E.count)}
          meta={
            C ? (
              "等待重试"
            ) : (
              <span className="st-truncate" data-tooltip={E.nearestText}>
                {E.nearestText}
              </span>
            )
          }
          icon="calendar-time"
          tone={loading || C ? "neutral" : E.count > 0 ? "accent" : "neutral"}
          active={!loading && !C && M}
          onClick={!loading && !C && H ? () => x((K) => !K) : undefined}
        />
        {!loading && !C && M && typeof document !== "undefined"
          ? createPortal(
              <div ref={h} className="st-upcoming-popover ds-popover" aria-label="未来 24 小时执行预览">
                <div className="st-upcoming-popover-head">
                  <I name="calendar-time" size="sm" tone="accent" />
                  <span>未来 24 小时执行预览</span>
                </div>
                <div className="st-upcoming-popover-list">
                  {V.map((K, L) => (
                    <div className="st-upcoming-popover-row" key={`${K.taskId}-${K.time}-${L}`}>
                      <span className="st-upcoming-popover-time">{formatTime(K.time)}</span>
                      <span className="st-upcoming-popover-name">{K.name}</span>
                    </div>
                  ))}
                </div>
                {J > 0 ? (
                  <div className="st-upcoming-popover-more">
                    {"+ "}
                    {J}
                    {" 次"}
                  </div>
                ) : null}
              </div>,
              document.body,
            )
          : null}
      </div>
      <StatCard
        label="最近 24 小时"
        loading={loading}
        reserveMeta
        value={C ? "—" : `${F.completed + F.failed}${F.more ? "+" : ""}`}
        meta={
          C ? (
            "等待重试"
          ) : (
            <span className="st-stat-meta">
              {F.failed > 0 || F.completed > 0 ? (
                <span className="st-dot" data-tone={F.failed > 0 ? "danger" : "success"} aria-hidden="true" />
              ) : null}
              <span
                data-tooltip={F.more ? "每个任务只留最近 200 次记录，跑得勤的实际次数比这个多" : undefined}
              >{`成功 ${F.completed} · 失败 ${F.failed}`}</span>
            </span>
          )
        }
        icon="history"
        tone={loading || C ? "neutral" : F.failed > 0 ? "danger" : F.completed > 0 ? "success" : "neutral"}
      />
      <StatCard
        label="当前执行"
        loading={loading}
        reserveMeta
        value={C ? "—" : String(P.runningCount)}
        meta={
          C ? (
            "等待重试"
          ) : (
            <span className="st-stat-meta">
              {P.runningCount > 0 || scheduler?.running === false ? (
                <span
                  className="st-dot"
                  data-tone={P.runningCount > 0 ? "info" : "warning"}
                  aria-hidden="true"
                />
              ) : null}
              <span>{P.meta}</span>
            </span>
          )
        }
        icon="activity"
        tone={
          loading || C
            ? "neutral"
            : P.runningCount > 0
              ? "info"
              : scheduler?.running === false
                ? "warning"
                : "neutral"
        }
      />
    </section>
  );
}
const SCHEDULE_PRESETS = [
  {
    value: "daily",
    label: "每天",
  },
  {
    value: "weekly",
    label: "每周",
  },
  {
    value: "monthly",
    label: "每月",
  },
  {
    value: "interval",
    label: "每隔",
  },
  {
    value: "custom",
    label: "自定义",
  },
];
const options = [
  {
    value: "1",
    label: "周一",
  },
  {
    value: "2",
    label: "周二",
  },
  {
    value: "3",
    label: "周三",
  },
  {
    value: "4",
    label: "周四",
  },
  {
    value: "5",
    label: "周五",
  },
  {
    value: "6",
    label: "周六",
  },
  {
    value: "0",
    label: "周日",
  },
];
function ScheduleEditor({ cronExpr, disabled = false, onChange }) {
  const [s, r] = useState(() => parseSchedule(cronExpr));
  const i = useRef(cronExpr);
  useEffect(() => {
    if (cronExpr !== i.current) {
      i.current = cronExpr;
      r((c) => parseSchedule(cronExpr, c));
    }
  }, [cronExpr]);
  const m = useMemo(() => {
    const c = scheduleToCron(s);
    if (s.preset === "custom") {
      return "自定义 Cron 表达式";
    }
    return c.summary;
  }, [s]);
  const [o, p] = useState({
    status: "idle",
    expr: "",
    upcoming: [],
    error: "",
  });
  useEffect(() => {
    const expr = cronExpr.trim();
    if (!expr) {
      p({
        status: "invalid",
        expr: "",
        upcoming: [],
        error: "请输入 5 段 Cron 表达式",
      });
      return;
    }
    const abortController = new AbortController();
    p((S) => ({
      ...S,
      status: "checking",
      expr,
      error: "",
    }));
    const v = window.setTimeout(() => {
      validateCron(expr, abortController.signal)
        .then((S) => {
          if (abortController.signal.aborted) {
            return;
          }
          const upcoming = nextRunTimes(S.expr || expr, 5, S.nextRunAt);
          p({
            status: "valid",
            expr: S.expr || expr,
            upcoming,
            error: "",
          });
        })
        .catch((S) => {
          if (abortController.signal.aborted) {
            return;
          }
          const E = d_1(S, "校验 Cron 表达式", {
            read: true,
            method: "GET",
          });
          if (E.kind !== "canceled") {
            p({
              status: "invalid",
              expr,
              upcoming: [],
              error: E.message || "Cron 表达式格式有误",
            });
          }
        });
    }, 220);
    return () => {
      window.clearTimeout(v);
      abortController.abort();
    };
  }, [cronExpr]);
  const d = (c) => {
    const h = {
      ...s,
      ...c,
    };
    r(h);
    if (h.preset !== "custom") {
      const v = scheduleToCron(h);
      if (v.cronExpr) {
        i.current = v.cronExpr;
        onChange(v.cronExpr);
      }
    }
  };
  const b = (c) => {
    i.current = c;
    onChange(c);
    r((h) => parseSchedule(c, h));
  };
  const x = s.preset === "daily" || s.preset === "weekly" || s.preset === "monthly";
  return (
    <div className="st-cron-panel surface-tile" data-schedule-quick-picker="true">
      <div className="st-cron-head">
        <span className="st-field-label">执行周期</span>
        <span className="st-cron-summary" data-schedule-picker-summary="true">
          {m}
        </span>
      </div>
      <div className="st-cron-presets">
        <div className="ds-segmented" data-size="sm" role="group" aria-label="快速设定执行周期">
          {SCHEDULE_PRESETS.map((c) => (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={s.preset === c.value}
              onClick={() =>
                d({
                  preset: c.value,
                })
              }
              key={c.value}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>
      {s.preset !== "custom" ? (
        <div className="st-cron-controls">
          {s.preset === "weekly" ? (
            <div className="st-cron-control-item">
              <span className="st-cron-control-label">星期</span>
              <Select
                ariaLabel="星期"
                value={s.weekday}
                disabled={disabled}
                options={options}
                onChange={(weekday) =>
                  d({
                    weekday,
                  })
                }
              />
            </div>
          ) : null}
          {s.preset === "monthly" ? (
            <label className="st-cron-control-item">
              <span className="st-cron-control-label">日期（1–31）</span>
              <input
                type="number"
                className="st-input"
                min={1}
                max={31}
                inputMode="numeric"
                disabled={disabled}
                value={s.monthDay}
                onChange={(c) =>
                  d({
                    monthDay: typedInt(c.target.value, 31),
                  })
                }
              />
            </label>
          ) : null}
          {x ? (
            <>
              <label className="st-cron-control-item">
                <span className="st-cron-control-label">小时（0–23）</span>
                <input
                  type="number"
                  className="st-input"
                  min={0}
                  max={23}
                  inputMode="numeric"
                  disabled={disabled}
                  value={s.hour}
                  onChange={(c) =>
                    d({
                      hour: typedInt(c.target.value, 23),
                    })
                  }
                />
              </label>
              <label className="st-cron-control-item">
                <span className="st-cron-control-label">分钟（0–59）</span>
                <input
                  type="number"
                  className="st-input"
                  min={0}
                  max={59}
                  inputMode="numeric"
                  disabled={disabled}
                  value={s.minute}
                  onChange={(c) =>
                    d({
                      minute: typedInt(c.target.value, 59),
                    })
                  }
                />
              </label>
            </>
          ) : null}
          {s.preset === "interval" ? (
            <label className="st-cron-control-item">
              <span className="st-cron-control-label">间隔小时（1–23）</span>
              <input
                type="number"
                className="st-input"
                min={1}
                max={23}
                inputMode="numeric"
                disabled={disabled}
                value={s.interval}
                onChange={(c) =>
                  d({
                    interval: typedInt(c.target.value, 23),
                  })
                }
              />
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="st-field">
        <div className="st-field-head">
          <label htmlFor="st-cron-expr-input" className="st-field-sublabel">
            Cron 表达式
          </label>
          {o.status === "valid" ? (
            <Badge tone="success" dot>
              表达式有效
            </Badge>
          ) : o.status === "invalid" ? (
            <Badge tone="danger" dot>
              校验未通过
            </Badge>
          ) : null}
        </div>
        <input
          id="st-cron-expr-input"
          type="text"
          className="st-input st-input--mono"
          value={cronExpr}
          disabled={disabled}
          placeholder="0 3 * * *"
          spellCheck={false}
          autoComplete="off"
          onChange={(c) => b(c.target.value)}
        />
        <p className="st-field-hint">标准 5 段 Cron：分钟 小时 日期 月份 星期（UTC+8）</p>
      </div>
      {o.status === "invalid" && o.error ? (
        <div className="st-cron-error" role="alert">
          <I name="error" size="sm" tone="danger" />
          <span>{o.error}</span>
        </div>
      ) : null}
      {o.status === "valid" && o.upcoming.length > 0 ? (
        <div className="st-cron-preview" aria-label={`未来 ${o.upcoming.length} 次触发时间`}>
          <div className="st-cron-preview-title">
            <I name="clock" size="xs" tone="muted" />
            <span>{`未来 ${o.upcoming.length} 次触发时间（UTC+8）`}</span>
          </div>
          <ol className="st-cron-preview-list">
            {o.upcoming.map((c, h) => (
              <li className="st-cron-preview-item" key={`${c}-${h}`}>
                <span className="st-cron-preview-index">{h + 1}</span>
                <span className="st-cron-preview-time">{formatDateTime(c)}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
const OUTPUT_PREVIEW_CHARS = 180;
function isLongOutput(t) {
  return (
    t.includes(`
`) || t.length > OUTPUT_PREVIEW_CHARS
  );
}
function firstLine(t) {
  const n = t.trim();
  if (!n) {
    return "";
  }
  const a = n.split(/\r?\n/, 1)[0] ?? n;
  if (a.length <= OUTPUT_PREVIEW_CHARS) {
    return a;
  }
  return `${a.slice(0, OUTPUT_PREVIEW_CHARS)}…`;
}
function hasRunDetail(t) {
  const n = t.agentRun || null;
  const a = (n?.error || t.error || "").trim();
  return !!(n?.output || n?.hasOutput || n?.truncated || n?.timedOut || n?.message || (a && isLongOutput(a)));
}
const NO_RUNS = {
  id: "",
  runs: [],
  loaded: false,
  error: "",
};
// 一个任务自己的运行记录，on 时才读；任务又跑过一次就重新读
function useTaskRuns(task, on) {
  const id = task?.id ?? "";
  const key = task ? `${task.lastRunAt}|${task.lastStatus}|${task.runCount}` : "";
  const [state, setState] = useState(NO_RUNS);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on || !id) {
      return;
    }
    const abortController = new AbortController();
    fetchRuns(id, abortController.signal).then(
      (runs) =>
        setState({
          id,
          runs,
          loaded: true,
          error: "",
        }),
      (error) => {
        const k = d_1(error, "读取运行记录", {
          read: true,
          method: "GET",
          object: "运行记录",
        });
        if (k.kind !== "canceled") {
          setState((v) => ({
            ...(v.id === id ? v : NO_RUNS),
            id,
            error: k.message || "读取运行记录失败",
          }));
        }
      },
    );
    return () => abortController.abort();
  }, [on, id, key, n]);
  return {
    ...(state.id === id ? state : NO_RUNS),
    reload: () => setN((v) => v + 1),
  };
}
function RunHistory({ task, runs, loaded, error, onRetry }) {
  const a = runs.slice(0, 30);
  const s = task?.id ?? "";
  const r = a.find(hasRunDetail)?.id ?? "";
  const [i, m] = useState(() => {
    if (r) {
      return new Set([r]);
    }
    return new Set();
  });
  const o = useRef(s);
  const p = useRef(!!r);
  const d = useRef(false);
  useEffect(() => {
    if (o.current !== s) {
      o.current = s;
      d.current = false;
      const c = runs.slice(0, 30).find(hasRunDetail);
      p.current = !!c;
      m(c ? new Set([c.id]) : new Set());
      return;
    }
    if (!p.current && !d.current) {
      const c = runs.slice(0, 30).find(hasRunDetail);
      if (c) {
        p.current = true;
        m(new Set([c.id]));
      }
    }
  }, [s, runs]);
  const [outputs, setOutputs] = useState({}); // 输出可能很大，列表里没带，展开时才读
  useEffect(() => {
    for (const { id, agentRun } of a) {
      if (!i.has(id) || !agentRun?.hasOutput || outputs[id]) {
        continue;
      }
      const put = (v) =>
        setOutputs((h) => ({
          ...h,
          [id]: v,
        }));
      put({
        note: "正在读取输出…",
      });
      fetchRun(id).then(
        (v) =>
          put({
            text: v?.agentRun?.output || "",
          }),
        (error) =>
          put({
            failed: true,
            note:
              d_1(error, "读取输出日志", {
                read: true,
                method: "GET",
                object: "输出日志",
              }).message || "读取输出日志失败",
          }),
      );
    }
  }, [i, runs, outputs]);
  const b = (c) => {
    d.current = true;
    if (outputs[c]?.failed) {
      setOutputs((h) => ({
        ...h,
        [c]: undefined,
      }));
    }
    m((h) => {
      const v = new Set(h);
      if (v.has(c)) {
        v.delete(c);
      } else {
        v.add(c);
      }
      return v;
    });
  };
  const x = async (c) => {
    if (await c_1(c, null)) {
      n_1("已复制输出日志", "success");
    } else {
      n_1("复制失败，请手动选中文本复制", "warning");
    }
  };
  return (
    <div className="st-runs-panel">
      {task ? (
        <div className="st-runs-summary surface-tile">
          <div className="st-runs-summary-top">
            <span className="st-runs-summary-name">{task.name}</span>
            <code className="st-cron-pill">{task.cronExpr}</code>
          </div>
          <div className="st-runs-summary-meta">
            <span>{`周期：${describeCron(task.cronExpr)}`}</span>
            <span aria-hidden="true">·</span>
            <span>{`下次执行：${isEnabled(task) ? formatDateTime(task.nextRunAt) : "已停用"}`}</span>
          </div>
        </div>
      ) : null}
      {loaded && error ? <StateNote note="failed" subject="运行记录" onRetry={onRetry} /> : null}
      {task && !loaded ? (
        error ? (
          <EmptyState
            kind="error"
            size="compact"
            title="运行记录加载失败"
            reason={error}
            onRetry={onRetry}
          />
        ) : (
          <StateLines />
        )
      ) : a.length ? (
        <ol className="st-runs-timeline" aria-label="任务运行记录列表">
          {a.map((c) => {
            const h = c.displayStatus || c.status || "";
            const v = statusTone(h);
            const S = c.agentRun || null;
            const E = (S?.error || c.error || "").trim();
            const F = !!(E && isLongOutput(E));
            const P = E ? firstLine(E) : "";
            const H = formatRunDuration(c.startedAt, c.finishedAt);
            const M = hasRunDetail(c);
            const $ = i.has(c.id);
            const O = outputs[c.id];
            const T = S?.output || O?.text || "";
            const C = [T, E].filter(Boolean).join(`
`);
            return (
              <li className="st-run-item surface-tile" key={c.id}>
                <div className="st-run-item-head">
                  <div className="st-run-item-badges">
                    <Badge tone={v} dot>{`${runStatusLabel(h)}${S?.skipped ? " · 本次跳过" : ""}`}</Badge>
                    <Badge tone="neutral">{triggerLabel(c.triggerSource)}</Badge>
                    {H ? <span className="st-run-duration">{H}</span> : null}
                  </div>
                  <span className="st-mono-time">{formatDateTime(c.createdAt)}</span>
                </div>
                {c.backupFileName || (S && S.exitCode != null) ? (
                  <div className="st-run-item-facts">
                    {c.backupFileName ? (
                      <span className="st-run-fact" data-tooltip={c.backupFileName}>
                        <I name="archive" size="xs" tone="muted" />
                        <code className="st-truncate">{c.backupFileName}</code>
                      </span>
                    ) : null}
                    {S && S.exitCode != null ? (
                      <span className="st-run-fact">
                        <I name="terminal" size="xs" tone="muted" />
                        <code>{`退出码：${S.exitCode}`}</code>
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {c.result?.note ? (
                  <div className="st-run-log-note" data-tone="warning">
                    <I name="warning" size="xs" tone="warning" />
                    <span>{c.result.note}</span>
                  </div>
                ) : null}
                {P ? (
                  <div className="st-run-inline-err" role="alert" data-tooltip={F ? E : undefined}>
                    <I name="error" size="xs" tone="danger" />
                    <span className="st-run-inline-err-text">{P}</span>
                  </div>
                ) : null}
                {M ? (
                  <div className="st-run-log-wrap">
                    <div className="st-run-log-bar">
                      <button
                        type="button"
                        className="ds-button"
                        data-variant="ghost"
                        data-size="sm"
                        aria-expanded={$}
                        onClick={() => b(c.id)}
                      >
                        <I name={$ ? "collapse" : "expand"} size="xs" />
                        <span>{$ ? "收起输出日志" : "展开输出日志"}</span>
                      </button>
                      {$ && C ? (
                        <button
                          type="button"
                          className="ds-button"
                          data-variant="ghost"
                          data-size="sm"
                          onClick={() => void x(C)}
                        >
                          <I name="copy" size="xs" />
                          <span>复制输出</span>
                        </button>
                      ) : null}
                    </div>
                    {$ ? (
                      <div className="st-run-log-body">
                        {T ? <pre className="st-run-log-pre">{T}</pre> : null}
                        {O?.note ? (
                          <div className="st-run-log-note" data-tone={O.failed ? "warning" : undefined}>
                            <span>{O.note}</span>
                          </div>
                        ) : null}
                        {S?.timedOut ? (
                          <div className="st-run-log-note" data-tone="warning">
                            <I name="warning" size="xs" tone="warning" />
                            <span>{S.message || "脚本执行超时"}</span>
                          </div>
                        ) : null}
                        {S?.truncated ? (
                          <div className="st-run-log-note">
                            <I name="info" size="xs" tone="muted" />
                            <span>输出已在 64 KiB 处截断</span>
                          </div>
                        ) : null}
                        {S?.message && !S.timedOut ? (
                          <div className="st-run-log-note">
                            <I name="info" size="xs" tone="muted" />
                            <span>{S.message}</span>
                          </div>
                        ) : null}
                        {F ? (
                          <pre className="st-run-log-err" role="alert">
                            {E}
                          </pre>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyState
          kind="empty"
          size="compact"
          title="暂无运行记录"
          reason="任务触发执行后，将在此展示每次执行时间、状态与输出日志"
        />
      )}
    </div>
  );
}
function DrawerCloseButton({ disabled, autofocus = false }) {
  const a = useDrawerClose();
  return (
    <button
      type="button"
      className="ds-dialog-button"
      aria-label="关闭"
      disabled={disabled}
      data-dialog-autofocus={autofocus ? "" : undefined}
      onClick={() => a?.()}
    >
      <I name="close" />
    </button>
  );
}
function TaskDrawer({
  open,
  view,
  task,
  initialType,
  allTasks,
  taskTypes,
  taskTypeOptions,
  saving,
  onViewChange,
  onSave,
  onRunNow,
  onClose,
}) {
  const [h, v] = useState(() =>
    toDraft(open && view === "config" ? task : null, initialType, taskTypeOptions),
  );
  const [S, E] = useState(() => {
    if (open && view === "config") {
      return draftSnapshot(h);
    }
    return "";
  });
  const [F, P] = useState("");
  const M = `${task?.id ?? ""}|${initialType}`;
  const $ = useRef(open && view === "config" ? M : "");
  useEffect(() => {
    if (!open) {
      $.current = "";
      return;
    }
    if (view !== "config" || $.current === M) {
      return;
    }
    $.current = M;
    const f = toDraft(task, initialType, taskTypeOptions);
    v(f);
    E(draftSnapshot(f));
    const l = !!f.id;
    const N = TYPE_HINTS[f.type];
    const w = taskTypeLabel(f.type, taskTypes);
    P(l ? N?.editStatus || `正在编辑${w}定时任务` : N?.createStatus || `默认创建${w}定时任务`);
  }, [open, view, M]);
  const C = open && $.current === M;
  const V = !!h.id;
  const J = !!task?.id;
  const dirty = C && S !== "" && draftSnapshot(h) !== S;
  const L = useMemo(() => {
    if (open && view === "config" && Array.isArray(taskTypeOptions?.agent_script?.nodes)) {
      return taskTypeOptions.agent_script.nodes;
    }
    return [];
  }, [open, view, taskTypeOptions]);
  const ne = useMemo(() => {
    if (!open || view !== "config") {
      return [];
    }
    const f = h.agentSid.trim();
    const l = L.some((w) => String(w.sid || "") === f);
    const N = L.map((w) => ({
      value: String(w.sid || ""),
      label: `${String(w.name || "").trim() || "未命名节点"}${w.execDisabled ? `（${w.reason || "未允许运行脚本"}）` : ""}`,
      disabled: w.execDisabled === true && String(w.sid || "") !== f,
    }));
    if (f && !l) {
      N.unshift({
        value: f,
        label: "当前不可用",
        disabled: false,
      });
    }
    if (!N.some((w) => !w.disabled)) {
      N.unshift({
        value: "",
        label: "暂无可用 Linux 节点",
        disabled: true,
      });
    }
    return N;
  }, [open, view, L, h.agentSid]);
  const Q = useMemo(() => {
    if (open && view === "config") {
      return execDisabledNote(L, h.agentSid);
    }
    return "";
  }, [open, view, L, h.agentSid]);
  const q = useMemo(() => {
    if (open && view === "config") {
      return byteLength(h.agentScript);
    }
    return 0;
  }, [open, view, h.agentScript]);
  const ae = q > MAX_SCRIPT_BYTES;
  const G = !ae && q > MAX_SCRIPT_BYTES * 0.85;
  const oe = (f) => {
    if (J || saving || h.type === f) {
      return;
    }
    const l = f === "database_backup" ? (allTasks.find((j) => j.type === "database_backup") ?? null) : null;
    const N = toDraft(l, f, taskTypeOptions);
    v(N);
    E(draftSnapshot(N));
    const w = TYPE_HINTS[f];
    const re = taskTypeLabel(f, taskTypes);
    P(l ? w?.editStatus || `正在编辑${re}定时任务` : w?.createStatus || `默认创建${re}定时任务`);
  };
  const de = async (f) => {
    f.preventDefault();
    if (!saving) {
      try {
        const l = draftToPayload(h);
        P("正在保存…");
        await onSave(l);
      } catch (error) {
        if (error instanceof DraftValidationError) {
          P(error.message);
          n_1(error.message, "warning");
          return;
        }
        const N = h.type === "agent_script" ? "保存节点脚本任务" : "保存定时任务";
        const w = d_1(error, N, {
          method: h.id ? "PATCH" : "POST",
        });
        if (w.kind !== "canceled") {
          P(w.message || `${N}失败`);
          n_1(w.message || `${N}失败`, w.kind === "unknown" ? "warning" : "error");
        }
      }
    }
  };
  const Y =
    view === "runs" ? (task ? `${task.name} · 运行记录` : "运行记录") : V ? "编辑定时任务" : "新建定时任务";
  const X = task ?? (C && h.id ? (allTasks.find((f) => f.id === h.id) ?? null) : null);
  const { runs, loaded, error, reload } = useTaskRuns(X, open && view === "runs");
  const runCount = Math.max(Number(X?.runCount) || 0, runs.length);
  const footer =
    view === "config" ? (
      <FormDrawerFooter
        left={<span className="st-drawer-status">{F}</span>}
        onCancel={onClose}
        formId="st-task-editor-form"
        submitLabel="保存任务"
        submittingLabel="正在保存…"
        busy={saving}
      />
    ) : (
      <FormDrawerFooter
        left={
          <span className="st-drawer-status">
            {X && !loaded
              ? ""
              : !runs.length
                ? "尚未产生执行记录"
                : runCount > runs.length
                  ? `显示最近 ${runs.length} 条，共保留 ${runCount} 条`
                  : `共 ${runs.length} 条记录`}
          </span>
        }
        extra={
          X ? (
            <Button icon="start" onClick={() => onRunNow(X)}>
              立即执行
            </Button>
          ) : null
        }
        cancelLabel="关闭"
        onCancel={onClose}
      />
    );
  return (
    <Drawer
      open={open}
      title={Y}
      size="wide"
      busy={saving}
      dirty={dirty}
      discardTitle="放弃未保存修改？"
      discardMessage="定时任务的修改尚未保存，放弃后将丢失。"
      onClose={onClose}
      footer={footer}
      header={(id) => (
        <header className="ds-dialog-header st-drawer-header">
          <div className="st-drawer-header-main">
            <div className="st-drawer-title-row">
              <h2 id={id} className="st-drawer-title">
                {Y}
              </h2>
              {dirty ? (
                <Badge tone="warning" dot>
                  未保存
                </Badge>
              ) : null}
            </div>
            {X ? (
              <div className="ds-segmented" data-size="sm" role="tablist" aria-label="任务抽屉视图">
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "config"}
                  onClick={() => onViewChange("config")}
                >
                  任务配置
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "runs"}
                  onClick={() => onViewChange("runs")}
                >
                  <span>运行记录</span>
                  {runCount > 0 ? <span className="st-tab-count">{runCount}</span> : null}
                </button>
              </div>
            ) : (
              <p className="st-drawer-subtitle">选择内置任务类型并设置执行周期</p>
            )}
          </div>
          <DrawerCloseButton disabled={saving} autofocus={view === "runs"} />
        </header>
      )}
    >
      {view === "runs" ? (
        <RunHistory task={X} runs={runs} loaded={loaded} error={error} onRetry={reload} />
      ) : (
        <form id="st-task-editor-form" className="st-form" onSubmit={(f) => void de(f)}>
          <div className="st-field">
            <span className="st-field-label">任务类型</span>
            <div className="st-type-grid" role="group" aria-label="任务类型">
              <button
                type="button"
                className="st-type-card surface-tile"
                data-selected={h.type === "database_backup" ? "true" : undefined}
                aria-pressed={h.type === "database_backup"}
                disabled={J || saving}
                onClick={() => oe("database_backup")}
              >
                <span className="st-type-card-icon">
                  <I name="backup" size="base" tone={h.type === "database_backup" ? "accent" : "muted"} />
                </span>
                <span className="st-type-card-copy">
                  <span className="st-type-card-title">数据库备份</span>
                  <span className="st-type-card-desc">
                    定时生成主控数据库快照，可选同步 WebDAV 与自动清理
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="st-type-card surface-tile"
                data-selected={h.type === "agent_script" ? "true" : undefined}
                aria-pressed={h.type === "agent_script"}
                disabled={J || saving}
                onClick={() => oe("agent_script")}
              >
                <span className="st-type-card-icon">
                  <I name="terminal" size="base" tone={h.type === "agent_script" ? "accent" : "muted"} />
                </span>
                <span className="st-type-card-copy">
                  <span className="st-type-card-title">节点脚本</span>
                  <span className="st-type-card-desc">
                    在指定在线 Linux 节点的被控 Agent 上定时运行 Shell 脚本
                  </span>
                </span>
              </button>
            </div>
          </div>
          <div className="st-grid-2">
            <div className="st-field">
              <label htmlFor="st-task-name-input" className="st-field-label">
                任务名称
                <span className="st-required" aria-hidden="true">
                  *
                </span>
              </label>
              <input
                id="st-task-name-input"
                type="text"
                className="st-input"
                value={h.name}
                disabled={saving}
                data-dialog-autofocus=""
                placeholder="输入任务名称"
                onChange={(f) =>
                  v((l) => ({
                    ...l,
                    name: f.target.value,
                  }))
                }
              />
            </div>
            <div className="st-field">
              <span className="st-field-label">启用状态</span>
              <div className="st-switch-box surface-tile">
                <span className="st-switch-box-label">启用定时调度</span>
                <Switch
                  id="st-task-enabled-switch"
                  checked={h.enabled}
                  disabled={saving}
                  label="启用定时调度"
                  onChange={(f) =>
                    v((l) => ({
                      ...l,
                      enabled: f,
                    }))
                  }
                />
              </div>
            </div>
          </div>
          <ScheduleEditor
            cronExpr={h.cronExpr}
            disabled={saving}
            onChange={(cronExpr) =>
              v((l) => ({
                ...l,
                cronExpr,
              }))
            }
          />
          {h.type === "database_backup" ? (
            <div className="st-section-stack" data-task-type-section="database_backup">
              <div className="st-grid-2">
                <Checkbox
                  id="st-webdav-input"
                  className="st-option-card surface-tile"
                  checked={h.syncWebDav}
                  disabled={saving}
                  label="同步 WebDAV"
                  description={
                    webdavOff(taskTypeOptions) ? (
                      <>
                        WebDAV 还没启用：现在只存在本机，启用后会自动同步。
                        <a href="/admin/settings#tab-database" className="text-link">
                          去启用
                        </a>
                      </>
                    ) : (
                      "沿用数据维护页的 WebDAV 配置"
                    )
                  }
                  onChange={(syncWebDav) =>
                    v((l) => ({
                      ...l,
                      syncWebDav,
                    }))
                  }
                />
                <Checkbox
                  id="st-retention-enabled-input"
                  className="st-option-card surface-tile"
                  checked={h.retentionEnabled}
                  disabled={saving}
                  label="自动保留最近备份"
                  description={
                    h.syncWebDav
                      ? "只清理由本定时任务生成的备份，WebDAV 上的也会一起清理"
                      : "只清理由本定时任务生成的备份"
                  }
                  onChange={(retentionEnabled) =>
                    v((l) => ({
                      ...l,
                      retentionEnabled,
                    }))
                  }
                />
              </div>
              <div className="st-field">
                <label htmlFor="st-retention-count-input" className="st-field-label">
                  保留份数
                </label>
                <input
                  id="st-retention-count-input"
                  type="number"
                  className="st-input"
                  min={1}
                  max={365}
                  inputMode="numeric"
                  disabled={saving || !h.retentionEnabled}
                  value={h.retentionCount}
                  onChange={(f) =>
                    v((l) => ({
                      ...l,
                      retentionCount: f.target.value,
                    }))
                  }
                />
                <p className="st-field-hint">范围 1–365 份，关闭自动保留时不会清理历史备份</p>
              </div>
            </div>
          ) : null}
          {h.type === "agent_script" ? (
            <div className="st-section-stack" data-task-type-section="agent_script">
              <div className="st-grid-2">
                <div className="st-field">
                  <label htmlFor="st-agent-sid-input" className="st-field-label">
                    执行节点
                    <span className="st-required" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <Select
                    id="st-agent-sid-input"
                    value={h.agentSid}
                    disabled={saving}
                    options={ne.map((f) => ({
                      value: f.value,
                      label: f.label,
                      disabled: f.disabled,
                    }))}
                    onChange={(agentSid) =>
                      v((l) => ({
                        ...l,
                        agentSid,
                      }))
                    }
                  />
                  <p className="st-field-hint">只列 Linux 节点，灰色的现在不能运行脚本；主动和被动模式均支持</p>
                </div>
                <div className="st-field">
                  <label htmlFor="st-agent-timeout-input" className="st-field-label">
                    超时秒数
                  </label>
                  <input
                    id="st-agent-timeout-input"
                    type="number"
                    className="st-input"
                    min={1}
                    max={600}
                    inputMode="numeric"
                    disabled={saving}
                    value={h.agentTimeout}
                    onChange={(f) =>
                      v((l) => ({
                        ...l,
                        agentTimeout: f.target.value,
                      }))
                    }
                  />
                  <p className="st-field-hint">默认 120 秒，上限 600 秒，超时后自动终止脚本进程组</p>
                </div>
              </div>
              {Q ? (
                <div className="st-exec-hint" role="note">
                  <I name="warning" size="sm" tone="warning" className="icon-first-line" />
                  <span>{Q}</span>
                </div>
              ) : null}
              <div className="st-field">
                <div className="st-field-head">
                  <label htmlFor="st-agent-script-input" className="st-field-label">
                    Shell 脚本
                    <span className="st-required" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <span
                    className="st-byte-counter"
                    data-tone={ae ? "danger" : G ? "warning" : "neutral"}
                  >{`${formatBytes(q)} / 32 KiB`}</span>
                </div>
                <textarea
                  id="st-agent-script-input"
                  className="st-textarea st-input--mono"
                  rows={8}
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  disabled={saving}
                  value={h.agentScript}
                  placeholder="printf 'hello\n'"
                  onChange={(f) =>
                    v((l) => ({
                      ...l,
                      agentScript: f.target.value,
                    }))
                  }
                />
                <p className="st-field-hint">
                  使用 bash（节点没装就用 sh）非交互执行，UTF-8 编码大小上限 32 KiB。到点时面板没在运行，超过 5 分钟就跳过这次，不补跑
                </p>
                <p className="st-field-hint">
                  执行失败不会发通知。重要任务请到「通知管理 → 接收入口」建一个心跳入口，脚本最后请求一次它的地址，没按时收到就会提醒
                </p>
              </div>
            </div>
          ) : null}
        </form>
      )}
    </Drawer>
  );
}
const TYPE_FILTERS = [
  {
    value: "all",
    label: "全部",
  },
  {
    value: "enabled",
    label: "已启用",
  },
  {
    value: "disabled",
    label: "已停用",
  },
  {
    value: "failed",
    label: "最近失败",
  },
];
const SKELETON_ROWS = [
  {
    name: "56%",
    sub: "38%",
    status: "76%",
    cron: "78%",
    lastRun: "74%",
    nextRun: "72%",
    actions: "148px",
  },
  {
    name: "48%",
    sub: "32%",
    status: "68%",
    cron: "66%",
    lastRun: "62%",
    nextRun: "64%",
    actions: "136px",
  },
  {
    name: "64%",
    sub: "44%",
    status: "80%",
    cron: "84%",
    lastRun: "80%",
    nextRun: "78%",
    actions: "156px",
  },
  {
    name: "52%",
    sub: "36%",
    status: "72%",
    cron: "70%",
    lastRun: "68%",
    nextRun: "66%",
    actions: "140px",
  },
  {
    name: "60%",
    sub: "40%",
    status: "74%",
    cron: "74%",
    lastRun: "76%",
    nextRun: "74%",
    actions: "152px",
  },
];
function TaskRowMenu({ menu, toggling, onClose, onEdit, onToggle, onViewRuns, onDelete }) {
  const o = useRef(null);
  const p = isEnabled(menu.task);
  u_1(true, menu.anchor, o, {
    align: "right",
    gap: 6,
    edge: 8,
  });
  useEffect(() => {
    const d = (x) => {
      const x_target = x.target;
      if (!o.current?.contains(x_target) && !menu.anchor.contains(x_target)) {
        onClose();
      }
    };
    const b = (x) => {
      if (x.key === "Escape") {
        onClose();
        menu.anchor.focus();
      }
    };
    document.addEventListener("pointerdown", d);
    document.addEventListener("keydown", b);
    return () => {
      document.removeEventListener("pointerdown", d);
      document.removeEventListener("keydown", b);
    };
  }, [menu.anchor, onClose]);
  if (typeof document === "undefined") {
    return null;
  }
  return createPortal(
    <div
      ref={o}
      className="ds-menu st-row-menu"
      data-open="true"
      role="menu"
      aria-label={`${menu.task.name} 更多操作`}
    >
      <div className="ds-menu-body">
        <button
          type="button"
          className="ds-menu-item"
          role="menuitem"
          onClick={() => {
            onClose();
            onEdit();
          }}
        >
          <I name="edit" size="sm" />
          <span>编辑</span>
        </button>
        <button
          type="button"
          className="ds-menu-item"
          role="menuitem"
          disabled={toggling}
          onClick={() => {
            onClose();
            onToggle();
          }}
        >
          <I name={p ? "pause" : "enable"} size="sm" />
          <span>{p ? "停用" : "启用"}</span>
        </button>
        <button
          type="button"
          className="ds-menu-item"
          role="menuitem"
          onClick={() => {
            onClose();
            onViewRuns();
          }}
        >
          <I name="history" size="sm" />
          <span>{menu.runCount > 0 ? `运行记录（${menu.runCount}）` : "运行记录"}</span>
        </button>
        <div className="ds-menu-divider" role="separator" />
        <button
          type="button"
          className="ds-menu-item st-menu-item-danger"
          role="menuitem"
          onClick={() => {
            onClose();
            onDelete();
          }}
        >
          <I name="delete" size="sm" tone="danger" />
          <span>删除</span>
        </button>
      </div>
    </div>,
    document.body,
  );
}
function TaskList({
  tasks,
  taskTypes,
  taskTypeOptions,
  loaded,
  initialSettled = loaded,
  refreshing = false,
  loadError,
  statusFilter,
  typeFilter,
  searchQuery,
  searchInputRef,
  activeJobs,
  inFlightToggles,
  startingRunIds,
  onStatusFilterChange,
  onTypeFilterChange,
  onSearchChange,
  onClearFilters,
  onRetry,
  onCreate,
  onEdit,
  onViewRuns,
  onToggleEnabled,
  onRunNow,
  onRequestDelete,
}) {
  const [L, ne] = useState(null);
  const Q = useMemo(
    () =>
      statusCounts(
        tasks,
        {
          type: typeFilter,
          search: searchQuery,
        },
        taskTypes,
        taskTypeOptions,
      ),
    [tasks, typeFilter, searchQuery, taskTypes, taskTypeOptions],
  );
  const q = useMemo(
    () =>
      filterTasks(
        tasks,
        {
          status: statusFilter,
          type: typeFilter,
          search: searchQuery,
        },
        taskTypes,
        taskTypeOptions,
      ),
    [tasks, statusFilter, typeFilter, searchQuery, taskTypes, taskTypeOptions],
  );
  const G = useMemo(() => {
    const map = new Map();
    for (const N of activeJobs.values()) {
      const w = String(N.taskId || "");
      if (w && N.status !== "completed" && N.status !== "failed") {
        map.set(w, N);
      }
    }
    return map;
  }, [activeJobs]);
  const oe = statusFilter !== "all" || typeFilter !== "all" || searchQuery.trim().length > 0;
  const de = Math.floor(Date.now() / 1000);
  const countLoading = !initialSettled || (!loaded && refreshing);
  const X = useEmerge(countLoading);
  const items = useMemo(
    () =>
      TYPE_FILTERS.map((l) => ({
        id: l.value,
        label: l.label,
        count: loaded ? Q[l.value] : undefined,
        countLoading,
      })),
    [loaded, Q, countLoading],
  );
  const we = (l, N) => {
    if (!l.target?.closest("button, a, input, select, textarea, label, [role='switch'], [role='menu']")) {
      onEdit(N);
    }
  };
  const f = (l, N) => {
    if (l.target === l.currentTarget && (l.key === "Enter" || l.key === " ")) {
      l.preventDefault();
      onEdit(N);
    }
  };
  return (
    <section className="admin-card glass-card" aria-label="定时任务列表">
      <div className="st-toolbar">
        <SubTabs
          variant="pill"
          ariaLabel="任务状态筛选"
          className="st-status-tabs"
          items={items}
          value={statusFilter}
          onChange={onStatusFilterChange}
        />
        <div className="st-toolbar-controls">
          <div className="st-search-box">
            <I name="search" size="sm" tone="muted" className="st-search-icon" />
            <label className="sr-only" htmlFor="st-task-search">
              搜索定时任务
            </label>
            <input
              ref={searchInputRef}
              id="st-task-search"
              type="search"
              inputMode="search"
              autoComplete="off"
              className="st-search-input admin-search-own-clear"
              placeholder="搜索任务名称、Cron 或节点"
              value={searchQuery}
              onChange={(l) => onSearchChange(l.target.value)}
            />
            {searchQuery ? (
              <button
                type="button"
                className="ds-button st-search-clear"
                data-variant="ghost"
                data-size="sm"
                data-shape="square"
                aria-label="清除搜索"
                onClick={() => {
                  onSearchChange("");
                  searchInputRef.current?.focus();
                }}
              >
                <I name="clear-input" size="xs" />
              </button>
            ) : (
              <kbd className="admin-kbd st-search-kbd" aria-hidden="true">
                /
              </kbd>
            )}
          </div>
          <label className="sr-only" htmlFor="st-task-type-filter">
            任务类型筛选
          </label>
          <Select
            id="st-task-type-filter"
            size="sm"
            className="st-type-select"
            ariaLabel="任务类型筛选"
            value={typeFilter}
            options={[
              {
                value: "all",
                label: "全部类型",
              },
              {
                value: "database_backup",
                label: "数据库备份",
              },
              {
                value: "agent_script",
                label: "节点脚本",
              },
            ]}
            onChange={(l) => onTypeFilterChange(l)}
          />
        </div>
      </div>
      {!countLoading && loadError && !loaded ? (
        <div className="st-state-wrap">
          <EmptyState kind="error" title="定时任务列表加载失败" reason={loadError} onRetry={onRetry} />
        </div>
      ) : !countLoading && tasks.length === 0 ? (
        <div className="st-state-wrap">
          <EmptyState
            kind="empty"
            title="暂无定时任务"
            reason="支持按 Cron 周期自动执行数据库备份或节点脚本"
            action={{
              label: "新建任务",
              onClick: onCreate,
            }}
          />
        </div>
      ) : !countLoading && q.length === 0 ? (
        <div className="st-state-wrap">
          <EmptyState
            kind="empty"
            title="没有匹配的定时任务"
            reason={oe ? "当前筛选条件下没有匹配结果" : "当前暂无可展示的任务"}
            action={
              oe
                ? {
                    label: "清除筛选",
                    onClick: onClearFilters,
                  }
                : undefined
            }
          />
        </div>
      ) : (
        <div className="st-table-wrap">
          <table className="st-table">
            <thead>
              <tr>
                <th>任务名称</th>
                <th>状态</th>
                <th>执行周期</th>
                <th>上次执行</th>
                <th>下次执行</th>
                <th className="st-col-actions">操作</th>
              </tr>
            </thead>
            {countLoading ? (
              <tbody aria-busy="true" data-table-loading="true">
                {SKELETON_ROWS.map((l, N) => (
                  <tr className="st-row admin-table-row admin-table-skel-row" key={`skel-${N}`}>
                    <td className="st-cell-primary" data-label="任务名称">
                      <div className="st-primary">
                        <span
                          className="ds-skel-inline admin-table-skel-bar"
                          style={{
                            width: l.name,
                          }}
                          aria-hidden="true"
                        />
                        <span
                          className="ds-skel-inline admin-table-skel-bar st-skel-sub"
                          style={{
                            width: l.sub,
                          }}
                          aria-hidden="true"
                        />
                      </div>
                    </td>
                    <td data-label="状态">
                      <span
                        className="ds-skel-inline admin-table-skel-bar"
                        style={{
                          width: l.status,
                        }}
                        aria-hidden="true"
                      />
                    </td>
                    <td data-label="执行周期">
                      <span
                        className="ds-skel-inline admin-table-skel-bar"
                        style={{
                          width: l.cron,
                        }}
                        aria-hidden="true"
                      />
                    </td>
                    <td data-label="上次执行">
                      <span
                        className="ds-skel-inline admin-table-skel-bar"
                        style={{
                          width: l.lastRun,
                        }}
                        aria-hidden="true"
                      />
                    </td>
                    <td data-label="下次执行">
                      <span
                        className="ds-skel-inline admin-table-skel-bar"
                        style={{
                          width: l.nextRun,
                        }}
                        aria-hidden="true"
                      />
                    </td>
                    <td className="st-col-actions" data-label="操作">
                      <div className="st-row-actions">
                        <span
                          className="ds-skel-inline admin-table-skel-bar"
                          style={{
                            width: l.actions,
                          }}
                          aria-hidden="true"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            ) : (
              <tbody className={X ? "ds-value-emerge" : undefined}>
                {q.map((l) => {
                  const checked = isEnabled(l);
                  const busy = inFlightToggles.has(l.id);
                  const re = startingRunIds.has(l.id);
                  const j = G.get(l.id) ?? null;
                  const ee = j?.progress == null ? null : Math.max(0, Math.min(100, Number(j.progress) || 0)); // 后台没给进度就不显示百分比
                  const runCount = Number(l.runCount) || 0;
                  const he = l.typeLabel || taskTypeLabel(l.type, taskTypes);
                  const $e = taskSubtitle(l, taskTypes, taskTypeOptions);
                  const _e = statusTone(l.lastStatus);
                  const B = lastStatusLabel(l.lastStatus);
                  const te = formatRelative(l.lastRunAt, de);
                  const Ae = checked ? formatRelative(l.nextRunAt, de) : "";
                  const Se = !!(j || re);
                  return (
                    <tr
                      className="st-row"
                      data-task-id={l.id}
                      tabIndex={0}
                      onClick={(ce) => we(ce, l)}
                      onKeyDown={(ce) => f(ce, l)}
                      key={l.id}
                    >
                      <td className="st-cell-primary" data-label="任务名称">
                        <div className="st-primary">
                          <div className="st-primary-head">
                            <span className="st-primary-name" data-tooltip={l.name}>
                              {l.name}
                            </span>
                            <Badge tone={l.type === "database_backup" ? "accent" : "neutral"}>{he}</Badge>
                          </div>
                          <div className="st-primary-sub" data-tooltip={$e}>
                            {$e}
                          </div>
                          {l.lastError ? (
                            <div className="st-primary-err" data-tooltip={l.lastError}>
                              <span className="st-dot" data-tone="danger" aria-hidden="true" />
                              <span className="st-truncate">{l.lastError}</span>
                            </div>
                          ) : null}
                          {j ? (
                            <div className="st-progress-wrap">
                              <div className="st-progress-head">
                                <span className="st-truncate">{j.message || "正在执行"}</span>
                                {ee === null ? null : <span className="st-mono-num">{`${ee}%`}</span>}
                              </div>
                              {ee === null ? null : (
                                <div className="st-progress-track">
                                  <div
                                    className="st-progress-fill"
                                    style={{
                                      width: `${ee}%`,
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td data-label="状态">
                        <div className="st-status-cell">
                          <Switch
                            checked={checked}
                            busy={busy}
                            label={`${checked ? "停用" : "启用"} ${l.name}`}
                            onChange={(ce) => onToggleEnabled(l, ce)}
                          />
                          <span className="st-dot-label" data-muted={!checked || undefined}>
                            <span
                              className="st-dot"
                              data-tone={checked ? "success" : "neutral"}
                              aria-hidden="true"
                            />
                            <span>{checked ? "已启用" : "已停用"}</span>
                          </span>
                        </div>
                      </td>
                      <td data-label="执行周期">
                        <div className="st-schedule-cell">
                          <span className="st-schedule-human">{describeCron(l.cronExpr)}</span>
                          <code className="st-cron-pill">{l.cronExpr}</code>
                        </div>
                      </td>
                      <td data-label="上次执行">
                        <div className="st-time-cell">
                          <div className="st-time-main">
                            <Badge tone={_e} dot>
                              {B}
                            </Badge>
                            {te ? <span className="st-time-rel">{te}</span> : null}
                          </div>
                          <span className="st-mono-time">{formatDateTime(l.lastRunAt)}</span>
                        </div>
                      </td>
                      <td data-label="下次执行">
                        <div className="st-time-cell">
                          <span className="st-mono-time">{checked ? formatDateTime(l.nextRunAt) : "—"}</span>
                          {Ae ? <span className="st-time-rel">{Ae}</span> : null}
                        </div>
                      </td>
                      <td className="st-col-actions" data-label="操作">
                        <div className="st-row-actions">
                          <button
                            type="button"
                            className="ds-button"
                            data-size="sm"
                            disabled={Se}
                            onClick={() => onRunNow(l)}
                          >
                            <I name={Se ? "loading" : "start"} size="xs" spin={Se} />
                            <span>{Se ? "执行中" : "立即执行"}</span>
                          </button>
                          <button
                            type="button"
                            className="ds-button"
                            data-variant="ghost"
                            data-size="sm"
                            onClick={() => onViewRuns(l)}
                          >
                            <I name="history" size="xs" />
                            <span>运行记录</span>
                          </button>
                          <button
                            type="button"
                            className="ds-button"
                            data-variant="ghost"
                            data-size="sm"
                            data-shape="square"
                            aria-label={`${l.name} 更多操作`}
                            aria-haspopup="menu"
                            aria-expanded={L?.task.id === l.id}
                            onClick={(ce) => {
                              const ce_currentTarget = ce.currentTarget;
                              ne((ke) => {
                                if (ke?.task.id === l.id) {
                                  return null;
                                }
                                return {
                                  task: l,
                                  runCount,
                                  anchor: ce_currentTarget,
                                };
                              });
                            }}
                          >
                            <I name="more-menu" size="sm" />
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
      )}
      {L ? (
        <TaskRowMenu
          menu={L}
          toggling={inFlightToggles.has(L.task.id)}
          onClose={() => ne(null)}
          onEdit={() => onEdit(L.task)}
          onToggle={() => onToggleEnabled(L.task, !isEnabled(L.task))}
          onViewRuns={() => onViewRuns(L.task)}
          onDelete={() => onRequestDelete(L.task)}
        />
      ) : null}
    </section>
  );
}
const JOB_POLL_MS = 1500;
const SILENT_RELOAD_DELAY_MS = 2000;
const MAX_JOB_POLL_FAILURES = 3;
function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const t_tagName = target.tagName;
  return t_tagName === "INPUT" || t_tagName === "TEXTAREA" || t_tagName === "SELECT";
}
function ScheduledTasksPage(t) {
  const n = useAdminLocation();
  const a = useMemo(() => readInitialPageData(), []);
  const [s, r] = useState(() => normalizeTasksResponse(a));
  const [i, m] = useState(() => !!a);
  const [initialSettled, p] = useState(() => !!a);
  const [d, b] = useState(false);
  const [x, c] = useState("");
  const [statusFilter, v] = useState("all");
  const [typeFilter, E] = useState("all");
  const [searchQuery, P] = useState("");
  const [H, M] = useState(false);
  const [view, C] = useState("config");
  const [V, J] = useState("");
  const [initialType, L] = useState("database_backup");
  const [saving, Q] = useState(false);
  const [q, ae] = useState(null);
  const [G, oe] = useState(false);
  const [de, Y] = useState(() => new Set());
  const [X, se] = useState(() => new Set());
  const [activeJobs, f] = useState(() => new Map());
  const searchInputRef = useRef(null);
  const N = useRef(new Map());
  const w = useRef(new Map());
  const re = useRef(new Set());
  const j = useRef(new Map());
  const ee = useRef(null);
  const pe = useRef(0);
  const he = useRef(null);
  const $e = useRef("");
  const _e = useRef(!!a);
  const B = useRef(true);
  const te = useMemo(() => new URLSearchParams(n.search || ""), [n.search]);
  // 数据库备份只能有一个：已经有了，「新建」就默认节点脚本，免得把原来的备份任务改掉
  const defaultType = () =>
    s.tasks.some((t) => t.type === "database_backup") ? "agent_script" : "database_backup";
  const [Ae, Se] = useState(() => te.get("from") === "maintenance");
  useEffect(() => {
    if (te.get("from") === "maintenance") {
      Se(true);
    }
  }, [te]);
  const ce = Ae || te.get("from") === "maintenance";
  const D = useCallback(async (u = {}) => {
    he.current?.abort();
    const abortController = new AbortController();
    he.current = abortController;
    const T = ++pe.current;
    b(true);
    try {
      const y = await fetchTasks(abortController.signal);
      if (!B.current || T !== pe.current) {
        return null;
      }
      r(y);
      m(true);
      p(true);
      c("");
      return y;
    } catch (error) {
      if (!B.current || T !== pe.current) {
        return null;
      }
      const k = d_1(error, "读取定时任务", {
        read: true,
        method: "GET",
        object: "定时任务列表",
      });
      if (k.kind !== "canceled") {
        const _ = k.message || "读取定时任务失败";
        c(_);
        p(true);
        if (!u.silent) {
          n_1(_, k.kind === "unknown" ? "warning" : "error");
        }
      }
      return null;
    } finally {
      if (B.current && T === pe.current) {
        he.current = null;
        b(false);
      }
    }
  }, []);
  useEffect(() => {
    B.current = true;
    let u = true;
    if (!_e.current) {
      _e.current = true;
      const g = pendingPageData();
      if (g) {
        g.then((T) => {
          if (u) {
            if (T) {
              r(normalizeTasksResponse(T));
              m(true);
              p(true);
              c("");
            } else {
              D({
                silent: true,
              });
            }
          }
        }).catch(() => {
          if (u) {
            D({
              silent: true,
            });
          }
        });
      } else {
        D({
          silent: true,
        });
      }
    }
    return () => {
      u = false;
      B.current = false;
      pe.current += 1;
      he.current?.abort();
      he.current = null;
      for (const g of N.current.values()) {
        window.clearInterval(g);
      }
      N.current.clear();
      w.current.clear();
      re.current.clear();
      j.current.clear();
      if (ee.current !== null) {
        window.clearTimeout(ee.current);
        ee.current = null;
      }
    };
  }, [D]);
  useEffect(() => {
    const u = () => {
      if (ee.current !== null) {
        window.clearTimeout(ee.current);
        ee.current = null;
      }
    };
    u();
    if (
      !s.tasks.some((k) => String(k.lastStatus || "").toLowerCase() === "running")
    ) {
      return;
    }
    (() => {
      u();
      if (!document.hidden) {
        ee.current = window.setTimeout(() => {
          ee.current = null;
          if (!document.hidden) {
            D({
              silent: true,
            });
          }
        }, SILENT_RELOAD_DELAY_MS);
      }
    })();
    const y = () => {
      if (document.hidden) {
        u();
      } else {
        D({
          silent: true,
        });
      }
    };
    document.addEventListener("visibilitychange", y);
    return () => {
      u();
      document.removeEventListener("visibilitychange", y);
    };
  }, [s.tasks, D]);
  useEffect(() => {
    const u = (g) => {
      const T = g.detail?.tools;
      if (!(!Array.isArray(T) || !T.some((y) => y.startsWith("scheduled_task_")))) {
        invalidatePageData("/admin/scheduled-tasks");
        D({
          silent: true,
        });
      }
    };
    window.addEventListener("nodelux:data-changed", u);
    return () => window.removeEventListener("nodelux:data-changed", u);
  }, [D]);
  useEffect(() => {
    if (!i || !(te.get("open") === "1" || te.has("type"))) {
      return;
    }
    const n_search = n.search;
    if ($e.current === n_search) {
      return;
    }
    $e.current = n_search;
    const T = te.get("type") || defaultType(); // 网址里没写类型：新建
    const y = te.get("type") ? (s.tasks.find((k) => k.type === T) ?? null) : null;
    L(T);
    J(y?.id ?? "");
    C("config");
    M(true);
    try {
      const k = new URLSearchParams(window.location.search || "");
      k.delete("open");
      k.delete("type");
      k.delete("from");
      const _ = k.toString();
      const ue = window.location.pathname + (_ ? `?${_}` : "") + (window.location.hash || "");
      window.history.replaceState(window.history.state, "", ue);
    } catch {}
  }, [i, te, n.search, s.tasks]);
  const ke = useCallback(() => {
    L(defaultType());
    J("");
    C("config");
    M(true);
  }, [s.tasks]);
  const onEdit = useCallback((u) => {
    L(u.type);
    J(u.id);
    C("config");
    M(true);
  }, []);
  const onViewRuns = useCallback((u) => {
    L(u.type);
    J(u.id);
    C("runs");
    M(true);
  }, []);
  useEffect(() => {
    const u = (g) => {
      if (!(
        g.defaultPrevented ||
        g.metaKey ||
        g.ctrlKey ||
        g.altKey ||
        H ||
        q ||
        document.body.classList.contains("ds-dialog-open") ||
        isEditableTarget(g.target)
      )) {
        if (g.key === "/") {
          g.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        } else if (g.key === "n" || g.key === "N") {
          g.preventDefault();
          ke();
        }
      }
    };
    document.addEventListener("keydown", u);
    return () => document.removeEventListener("keydown", u);
  }, [H, q, ke]);
  useEffect(() => {
    const u = () => {
      if (!document.hidden) {
        for (const g of w.current.values()) {
          g();
        }
      }
    };
    document.addEventListener("visibilitychange", u);
    return () => document.removeEventListener("visibilitychange", u);
  }, []);
  const Ie = useCallback((u) => {
    const g = N.current.get(u);
    if (g !== undefined) {
      window.clearInterval(g);
      N.current.delete(u);
    }
    w.current.delete(u);
    re.current.delete(u);
    j.current.delete(u);
  }, []);
  const Xe = useCallback(
    (u) => {
      if (!u || N.current.has(u)) {
        return;
      }
      const g = async () => {
        if (!(!B.current || document.hidden || re.current.has(u))) {
          re.current.add(u);
          try {
            const y = await fetchJob(u);
            j.current.delete(u);
            if (!B.current) {
              return;
            }
            if (y?.id) {
              f((k) => {
                const _ = new Map(k);
                _.set(y.id, y);
                return _;
              });
            }
            if (y.status === "completed" || y.status === "failed") {
              Ie(u);
              f((k) => {
                const _ = new Map(k);
                _.delete(u);
                return _;
              });
              const note = y.status === "completed" && y.result?.note;
              n_1(
                note
                  ? `已完成，但${note}`
                  : y.status === "completed"
                    ? "已完成任务执行"
                    : y.error || "任务执行失败",
                note ? "warning" : y.status === "completed" ? "success" : "error",
              );
              invalidatePageData("/admin/scheduled-tasks");
              D({
                silent: true,
              });
            }
          } catch (error) {
            if (!B.current) {
              return;
            }
            const k = error instanceof H_1 && error.status === 404;
            const _ = (j.current.get(u) ?? 0) + 1;
            j.current.set(u, _);
            if (k || _ >= MAX_JOB_POLL_FAILURES) {
              Ie(u);
              f((xe) => {
                const Ze = new Map(xe);
                Ze.delete(u);
                return Ze;
              });
              const ue = d_1(error, "查询任务执行进度", {
                read: true,
                method: "GET",
                object: "任务进度",
              });
              if (ue.kind !== "canceled") {
                n_1(
                  ue.message || "任务执行进度查询失败，请刷新列表确认状态",
                  ue.kind === "unknown" ? "warning" : "error",
                );
              }
              D({
                silent: true,
              });
            }
          } finally {
            re.current.delete(u);
          }
        }
      };
      w.current.set(u, g);
      const T = window.setInterval(() => {
        g();
      }, JOB_POLL_MS);
      N.current.set(u, T);
    },
    [D, Ie],
  );
  const St = useCallback(
    async (u, g) => {
      if (de.has(u.id)) {
        return;
      }
      const T = u.enabled !== false;
      Y((y) => {
        const k = new Set(y);
        k.add(u.id);
        return k;
      });
      r((y) => ({
        ...y,
        tasks: y.tasks.map((k) => {
          if (k.id === u.id) {
            return {
              ...k,
              enabled: g,
            };
          }
          return k;
        }),
      }));
      try {
        const y = await updateTask(u.id, {
          enabled: g,
        });
        if (B.current && y?.task) {
          r((k) => ({
            ...k,
            tasks: k.tasks.map((_) => {
              if (_.id === u.id) {
                return {
                  ..._,
                  ...y.task,
                };
              }
              return _;
            }),
          }));
        }
        n_1(g ? "已启用定时任务" : "已停用定时任务", "success");
        invalidatePageData("/admin/scheduled-tasks");
        await D({
          silent: true,
        });
      } catch (error) {
        const _ = d_1(error, g ? "启用定时任务" : "停用定时任务", {
          method: "PATCH",
        });
        if (B.current) { // 没收到结果时也先退回原来的样子，下面再读一次面板里真正的状态
          r((ue) => ({
            ...ue,
            tasks: ue.tasks.map((xe) => {
              if (xe.id === u.id) {
                return {
                  ...xe,
                  enabled: T,
                };
              }
              return xe;
            }),
          }));
        }
        if (_.message) {
          n_1(_.message, _.kind === "unknown" ? "warning" : "error");
        }
        if (_.kind === "unknown") {
          D({
            silent: true,
          });
        }
      } finally {
        if (B.current) {
          Y((y) => {
            const k = new Set(y);
            k.delete(u.id);
            return k;
          });
        }
      }
    },
    [de, D],
  );
  const je = useCallback(
    async (u) => {
      if (!X.has(u.id)) {
        se((g) => {
          const T = new Set(g);
          T.add(u.id);
          return T;
        });
        try {
          const g = await runTaskNow(u.id);
          n_1(
            u.type === "agent_script" ? "正在提交脚本任务" : "已启动任务执行",
            u.type === "agent_script" ? "info" : "success",
          );
          if (g.job && B.current) {
            f((T) => {
              const y = new Map(T);
              y.set(g.jobId, g.job);
              return y;
            });
          }
          Xe(g.jobId);
        } catch (error) {
          const T = u.type === "agent_script" ? "启动脚本任务" : "启动任务";
          const y = d_1(error, T, {
            method: "POST",
          });
          if (y.message) {
            n_1(y.message, y.kind === "unknown" ? "warning" : "error");
          }
        } finally {
          if (B.current) {
            se((g) => {
              const T = new Set(g);
              T.delete(u.id);
              return T;
            });
          }
        }
      }
    },
    [X, Xe],
  );
  const onSave = useCallback(
    async (u) => {
      Q(true);
      try {
        if (u.id) {
          await updateTask(u.id, u);
        } else {
          await createTask(u);
        }
        n_1(u.type === "agent_script" ? "已保存节点脚本任务" : "已保存定时任务", "success");
        M(false);
        invalidatePageData("/admin/scheduled-tasks");
        await D({
          silent: true,
        });
      } finally {
        if (B.current) {
          Q(false);
        }
      }
    },
    [D],
  );
  const Ct = useCallback(async () => {
    if (!q || G) {
      return;
    }
    const u = q;
    oe(true);
    try {
      await deleteTask(u.id);
      n_1("已删除定时任务", "success");
      ae(null);
      if (H && V === u.id) {
        M(false);
      }
      invalidatePageData("/admin/scheduled-tasks");
      await D({
        silent: true,
      });
    } catch (error) {
      const T = d_1(error, "删除定时任务", {
        method: "DELETE",
      });
      if (T.message) {
        n_1(T.message, T.kind === "unknown" ? "warning" : "error");
      }
      if (T.kind === "unknown") {
        ae(null);
        D({
          silent: true,
        });
      }
    } finally {
      if (B.current) {
        oe(false);
      }
    }
  }, [q, G, H, V, D]);
  const task = useMemo(() => {
    if (V) {
      return s.tasks.find((u) => u.id === V) ?? null;
    }
    return null;
  }, [s.tasks, V]);
  return (
    <div className="admin-entry-stack st-page" data-admin-page-view="scheduled-tasks">
      <PageHeader
        title="定时任务"
        description="自动备份与节点定时脚本调度管理"
        badge={
          <Badge tone={!i && x ? "danger" : "accent"}>
            {i ? `${s.tasks.length} 项任务` : x ? "加载失败" : "同步中"}
          </Badge>
        }
        actions={
          <>
            {ce ? (
              <a href="/admin/settings#tab-maintenance" className="ds-button" data-variant="ghost">
                <I name="back" size="sm" />
                <span>返回数据维护</span>
              </a>
            ) : null}
            <button type="button" className="ds-button" disabled={d} onClick={() => void D()}>
              <I name="refresh" size="sm" spin={d} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              className="ds-button"
              data-variant="primary"
              onClick={() => ke()}
            >
              <I name="add" size="sm" />
              <span>新建任务</span>
              <kbd className="st-action-kbd" aria-hidden="true">
                N
              </kbd>
            </button>
          </>
        }
      />
      <TasksOverview
        tasks={s.tasks}
        runStats={s.runStats}
        scheduler={s.scheduler}
        taskTypes={s.taskTypes}
        activeJobs={activeJobs}
        loaded={i}
        initialSettled={initialSettled}
        loadError={x}
        statusFilter={statusFilter}
        onToggleFailedFilter={() =>
          v((u) => {
            if (u === "failed") {
              return "all";
            }
            return "failed";
          })
        }
      />
      <TaskList
        tasks={s.tasks}
        taskTypes={s.taskTypes}
        taskTypeOptions={s.taskTypeOptions}
        loaded={i}
        initialSettled={initialSettled}
        refreshing={d}
        loadError={x}
        statusFilter={statusFilter}
        typeFilter={typeFilter}
        searchQuery={searchQuery}
        searchInputRef={searchInputRef}
        activeJobs={activeJobs}
        inFlightToggles={de}
        startingRunIds={X}
        onStatusFilterChange={v}
        onTypeFilterChange={E}
        onSearchChange={P}
        onClearFilters={() => {
          v("all");
          E("all");
          P("");
        }}
        onRetry={() => void D()}
        onCreate={() => ke()}
        onEdit={onEdit}
        onViewRuns={onViewRuns}
        onToggleEnabled={(u, g) => void St(u, g)}
        onRunNow={(u) => void je(u)}
        onRequestDelete={ae}
      />
      <TaskDrawer
        open={H}
        view={view}
        task={task}
        initialType={initialType}
        allTasks={s.tasks}
        taskTypes={s.taskTypes}
        taskTypeOptions={s.taskTypeOptions}
        saving={saving}
        onViewChange={C}
        onSave={onSave}
        onRunNow={(u) => void je(u)}
        onClose={() => M(false)}
      />
      {q ? (
        <D_1
          title="删除定时任务？"
          busy={G}
          onClose={() => {
            if (!G) {
              ae(null);
            }
          }}
          footer={
            <div className="admin-dialog-actions">
              <button type="button" className="ds-button" disabled={G} onClick={() => ae(null)}>
                取消
              </button>
              <button
                type="button"
                className="ds-button"
                data-tone="danger"
                disabled={G}
                onClick={() => void Ct()}
              >
                <I name={G ? "loading" : "delete"} size="sm" spin={G} />
                <span>{G ? "正在删除…" : "删除任务"}</span>
              </button>
            </div>
          }
        >
          <p className="st-confirm-text">
            {q.type === "database_backup"
              ? `将删除定时任务「${q.name}」和它的运行记录，已生成的备份文件不会被删除。`
              : `将删除定时任务「${q.name}」和它的运行记录。`}
          </p>
        </D_1>
      ) : null}
    </div>
  );
}
export function prefetch(t, n) {
  return fetchTasks().catch(() => null);
}
export { ScheduledTasksPage as default, prefetch as prefetchScheduledTasksData };
