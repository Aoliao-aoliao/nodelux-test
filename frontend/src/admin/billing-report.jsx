import { HttpError as H, resolveRequestError as c } from "../app/http";
import {
  apiGet,
  apiDelete,
  apiPost,
  TruncatedText,
  Badge,
  DataTable,
  Card,
  useConfirm,
  MoreMenu,
  Button,
  Banner,
  useQuery,
  readErrorMessage,
  PageHeader,
  StatCard,
} from "./admin-core";
import "../app/format";
import { MoneyFormat as M } from "../app/shared-utils";
import { createElement, useMemo, useState, useRef, useCallback, Fragment, useEffect } from "react";
import { Icon as I_1 } from "../app/Icon";
import {
  useGlideIndicator,
  GlideIndicator,
  invalidatePageData,
  useEmerge,
  pendingPageData,
  readInitialPageData,
} from "./admin-router";
import { ChartTooltip as a_1, lineSeriesStyle as b_2, LazyChart as C_1 } from "../app/chart-base";
import { StateView as S_3, StateNote as CB_3, staleText as r, ErrorState as R } from "../app/State";
import { CountryFlag } from "./CountryFlag";
import { countryName as c_2 } from "../app/country-names";
import { BusinessTime as B } from "../app/business-time";
import { toast as n } from "../app/ui-core";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
async function fetchSummary(t) {
  return (
    (await apiGet("/api/admin/billing-report/summary", {
      signal: t,
      fallbackError: "读取账单汇总失败",
    })) ?? {}
  );
}
async function fetchHistory(t) {
  const n = await apiGet("/api/admin/billing-report/history", {
    signal: t,
    fallbackError: "读取已删除节点历史失败",
  });
  return (Array.isArray(n?.items) ? n.items : [])
    .filter((a) => !!(a && a.isDeleted === true))
    .map((a) => {
      const r = a.billingSummary || {};
      return {
        ...a,
        serverName: a.name,
        latestPeriodStart: r.period_start,
        latestPeriodEnd: r.period_end,
        totalsByCurrency:
          r.total_fee_cents == null
            ? {}
            : {
                [normalizeCurrency(r.currency)]: r.total_fee_cents,
              },
      };
    });
}
function deleteHistory(sid) {
  return apiDelete(`/api/admin/billing-report/history/${encodeURIComponent(sid)}`, {
    fallbackError: "删除历史账单失败",
  });
}
function renewServer(sid, period) {
  return apiPost(
    `/api/admin/servers/${encodeURIComponent(sid)}/renew`,
    {
      period,
    },
    {
      fallbackError: "续费失败",
    },
  );
}
function clearDeletedHistory() {
  return apiPost("/api/admin/billing-report/history/clear-deleted", undefined, {
    fallbackError: "清空已删除节点账单失败",
  });
}
const DAY_SEC = 86400;
function toPositiveSec(t) {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) {
    return null;
  }
  if (n > 1000000000000) {
    return Math.floor(n / 1000);
  }
  return Math.floor(n);
}
function normalizeCurrency(t) {
  return (
    String(t ?? "CNY")
      .trim()
      .toUpperCase() || "CNY"
  );
}
function formatCny(t) {
  const n = Number(t);
  return (Number.isFinite(n) && M.formatDisplay(n)) || "—";
}
function formatAmount(t) {
  const n = Number(t);
  if (Number.isFinite(n)) {
    return new Intl.NumberFormat("zh-CN", {
      maximumFractionDigits: 2,
    }).format(n);
  }
  return "—";
}
const TZ_OFFSET_MS = 8 * 3600 * 1000;
const DAY_MS = DAY_SEC * 1000;
const pad2 = (t) => String(t).padStart(2, "0");
function dateToMs(t) {
  const n = new Date(0);
  n.setUTCFullYear(t.year, t.month0, t.day ?? 1);
  n.setUTCHours(0, 0, 0, 0);
  return n.getTime() - TZ_OFFSET_MS;
}
function startOfDay(t) {
  return Math.floor((t + TZ_OFFSET_MS) / DAY_MS) * DAY_MS - TZ_OFFSET_MS;
}
function startOfWeek(t) {
  return startOfDay(t) - ((B.parts(t).weekday + 6) % 7) * DAY_MS;
}
function formatDateTime(t, n = false) {
  const r = B.parts(t);
  const a = `${r.year}/${pad2(r.month0 + 1)}/${pad2(r.day)}`;
  const i = n ? `${pad2(r.hour)}:${pad2(r.minute)}:${pad2(r.second)}` : `${pad2(r.hour)}:${pad2(r.minute)}`;
  return `${a} ${i}`;
}
function formatSecDate(t) {
  const n = toPositiveSec(t);
  if (n) {
    return formatDateTime(n * 1000, false);
  }
  return "—";
}
function cycleLabel(cycle, periodDays) {
  switch (String(cycle || "").toLowerCase()) {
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
    case "custom":
      if (periodDays) {
        return `/${periodDays}天`;
      }
      return "自定义";
    case "one_time":
      return "一次性";
    default:
      return "月付";
  }
}
function dimensionLabel(dimension) {
  switch (dimension) {
    case "region":
      return "地区";
    case "currency":
      return "币种";
    default:
      return "分组";
  }
}
function normalizeRegion(t) {
  const n =
    String(t || "UNKNOWN")
      .trim()
      .toUpperCase() || "UNKNOWN";
  const r = c_2(n);
  if (r && r !== n && n !== "UNKNOWN" && n !== "--") {
    return `${r} (${n})`;
  }
  return r || n;
}
function isOffline(t) {
  const n = t?.stat;
  return !!(n === false || n === 0 || n === -1 || (n && typeof n === "object" && n.offline === true));
}
function toRate(t) {
  if (t == null) {
    return null;
  }
  if (typeof t === "number") {
    if (Number.isFinite(t) && t > 0) {
      return {
        rate: t,
        source: "snapshot",
      };
    }
    return null;
  }
  const n = Number(t.rate);
  if (!Number.isFinite(n) || n <= 0) {
    return null;
  }
  return {
    rate: n,
    source: t.source || "snapshot",
  };
}
function lookupRate(t, rates) {
  if (rates) {
    if (rates instanceof Map) {
      return toRate(rates.get(t)) ?? toRate(rates.get(`${t}::0`));
    }
    return toRate(rates[t]);
  }
  return null;
}
function convertPrice(price, n, r = {}) {
  const a = normalizeCurrency(n);
  if (price == null || price === "") {
    return {
      amount: null,
      currency: a,
      amountCny: null,
      fx: null,
      fxSource: null,
      excludedFromCny: true,
    };
  }
  const i = Number(price);
  if (!Number.isFinite(i)) {
    return {
      amount: null,
      currency: a,
      amountCny: null,
      fx: null,
      fxSource: null,
      excludedFromCny: true,
    };
  }
  if (a === "CNY") {
    return {
      amount: i,
      currency: a,
      amountCny: i,
      fx: 1,
      fxSource: "cny",
      excludedFromCny: false,
    };
  }
  const d = Number(r.manualRateCNY);
  if (Number.isFinite(d) && d > 0) {
    return {
      amount: i,
      currency: a,
      amountCny: i * d,
      fx: d,
      fxSource: "manual",
      excludedFromCny: false,
    };
  }
  const o = lookupRate(a, r.rates);
  if (o) {
    return {
      amount: i,
      currency: a,
      amountCny: i * o.rate,
      fx: o.rate,
      fxSource: o.source,
      excludedFromCny: false,
    };
  }
  return {
    amount: i,
    currency: a,
    amountCny: null,
    fx: null,
    fxSource: "missing",
    excludedFromCny: true,
  };
}
function cycleStep(cycle, periodDays) {
  const r = String(cycle || "").toLowerCase();
  switch (r) {
    case "quarterly":
      return {
        type: "months",
        value: 3,
      };
    case "semiannual":
      return {
        type: "months",
        value: 6,
      };
    case "yearly":
      return {
        type: "months",
        value: 12,
      };
    case "two_yearly":
      return {
        type: "months",
        value: 24,
      };
    case "three_yearly":
      return {
        type: "months",
        value: 36,
      };
    case "custom":
      return {
        type: "days",
        value: Number(periodDays) >= 1 ? Number(periodDays) : 30, // 没填天数的按 30 天，和续期一样
      };
    case "one_time":
      return {
        type: "one_time",
        value: 1,
      };
    default:
      return {
        type: "months",
        value: 1,
      };
  }
}
function addMonthsSec(t, n) {
  const r = toPositiveSec(t);
  if (r) {
    return Math.floor(B.addMonths(r * 1000, n) / 1000);
  }
  return 0;
}
// 第 k 次续费的日子：从现在的到期日直接挪 k 个周期。31 日到期的遇到 2 月停在 28 日，3 月还回到 31 日（renewDay 是原来的到期日），和自动续期一样
function dueSecAt(expireTime, step, renewDay, k) {
  if (step.type === "days") {
    return expireTime + k * step.value * DAY_SEC;
  }
  const at = expireTime * 1000;
  const { year, month0, day } = B.parts(at);
  const dueDay = day < B.daysInMonth(year, month0) ? day : Math.max(day, renewDay);
  return (B.monthBoundary(year, month0 + k * step.value, dueDay) + at - B.dayStart(at)) / 1000;
}
// 从现在到 horizonEndSec 要续几次；过期没续的算欠一次
function renewalsInRange({ expireTime, cycle, periodDays, renewDay, nowSec, horizonEndSec }) {
  const step = cycleStep(cycle, periodDays);
  if (!expireTime || step.type === "one_time" || !(step.value > 0)) {
    return 0;
  }
  const due = (k) => dueSecAt(expireTime, step, renewDay, k);
  let k = 0;
  while (due(k) <= nowSec && k < 500) {
    k += 1;
  }
  let count = k > 0 ? 1 : 0;
  while (due(k) < horizonEndSec && k < 500) {
    k += 1;
    count += 1;
  }
  return count;
}
const MONTH_DAYS = 365 / 12; // 按天数付的摊到每个月：一年 365 天，乘 12 正好是一年的钱
function computeNodes(t) {
  const groupsMap = new Map();
  for (const o of t.groups || []) {
    groupsMap.set(String(o.id), String(o.name));
  }
  if (!groupsMap.has("default")) {
    groupsMap.set("default", "默认分组");
  }
  const nowSec = toPositiveSec(t.nowSec) ?? Math.floor(Date.now() / 1000);
  const i = {
    billedNodes: 0,
    one_time_nodes: 0,
    missingStartTime: 0,
  };
  const computedNodes = [];
  for (const o of t.nodes || []) {
    const billingSummary = o?.billingSummary || null;
    const c = !!billingSummary;
    const m = o?.data?.billing || null;
    const N = normalizeCurrency(billingSummary?.currency || m?.currency || "CNY");
    const cycle = String(billingSummary?.cycle || m?.cycle || "monthly").toLowerCase();
    const periodDays = Number(billingSummary?.period_days ?? m?.periodDays) || 0;
    const manualRateCNY = m?.manualRateCNY;
    const price = c ? (Number(billingSummary?.total_fee_cents) || 0) / 100 : Number(m?.price);
    const F = billingSummary?.include_in_spent === true;
    const x = billingSummary?.include_in_forecast === true;
    const E = billingSummary?.include_in_history === true;
    const isOneTime = billingSummary?.is_one_time === true || cycle === "one_time";
    const y = !!m;
    const k = c && billingSummary?.available === true && billingSummary?.supported !== false;
    const M = c ? k && Number.isFinite(price) && price >= 0 : Number.isFinite(price) && price > 0;
    const offline = o?.online === false || isOffline(o);
    const expireTime = toPositiveSec(o?.expire_time);
    const S = toPositiveSec(m?.startTime);
    let U = null;
    let fxSource = null;
    let A = null;
    let recurringCNY = null; // 每期都要付的：基础 + 流量，不含一次性的调整
    if (y && M) {
      i.billedNodes = (i.billedNodes || 0) + 1;
      if (c && !S && !isOneTime) {
        i.missingStartTime = (i.missingStartTime || 0) + 1;
      }
      if (isOneTime) {
        i.one_time_nodes = (i.one_time_nodes || 0) + 1;
      }
      const g = convertPrice(price, N, {
        manualRateCNY,
        rates: t.rates,
      });
      if (!g.excludedFromCny || N === "CNY") {
        U = g.fx;
        fxSource = g.fxSource;
        A = g.amountCny;
        recurringCNY = c
          ? (((Number(billingSummary.base_fee_cents) || 0) + (Number(billingSummary.traffic_fee_cents) || 0)) /
              100) *
            g.fx
          : A;
      }
    }
    const $ = cycleStep(cycle, periodDays);
    let monthlyCNY = null;
    let dailyCNY = null;
    let excludedFromMonthly = false;
    if (recurringCNY != null && Number.isFinite(recurringCNY) && recurringCNY >= 0) {
      if (isOneTime) {
        excludedFromMonthly = true;
      } else if ($.type === "months") {
        monthlyCNY = recurringCNY / ($.value || 1);
        dailyCNY = monthlyCNY / MONTH_DAYS;
      } else if ($.type === "days" && $.value > 0) {
        monthlyCNY = recurringCNY * (MONTH_DAYS / $.value);
        dailyCNY = monthlyCNY / MONTH_DAYS;
      } else {
        excludedFromMonthly = true;
      }
    }
    const groupId = String(o?.group_id || "default");
    const groupName = String(
      o?.groupName || groupsMap.get(groupId) || (groupId === "default" ? "默认分组" : groupId),
    );
    const regionCode = String(
      o?.data?.location?.code || o?.data?.location?.country?.code || o?.regionCode || o?.region || "UNKNOWN",
    ).toUpperCase();
    const tags = Array.isArray(o?.data?.tags) ? o.data.tags.filter(Boolean).map(String) : [];
    computedNodes.push({
      sid: String(o?.sid || o?.id || ""),
      name: String(o?.name || o?.sid || ""),
      createdAt: c ? null : toPositiveSec(o?.top),
      online: !offline,
      offline,
      groupId,
      groupName,
      regionCode,
      tags,
      expireTime,
      historyStartTime: S,
      historyEligible: c ? E : !!S,
      spentEligible: c ? F : true,
      forecastEligible: c ? x : !isOneTime,
      isOneTime,
      billingSummary,
      billing: y
        ? {
            price,
            currency: N,
            cycle,
            periodDays,
            manualRateCNY,
            startTime: S,
            autoRenew: !!m?.autoRenew,
            renewDay: Number(m?.renewDay) || 0,
            fx: U,
            fxSource,
            priceCNY: A,
            cycleLabel: cycleLabel(cycle, periodDays),
          }
        : null,
      costs: {
        monthlyCNY,
        dailyCNY,
        excludedFromMonthly,
        currentPeriodCNY: A,
        recurringCNY,
      },
    });
  }
  return {
    nowSec,
    computedNodes,
    groupsMap,
    quality: t.quality || i,
  };
}
function splitSpentNodes(t) {
  const spent = t.computedNodes.filter((i) => {
    if (i.billing) {
      if (i.billingSummary) {
        return i.spentEligible;
      }
      return Number.isFinite(i.billing.price) && i.billing.price > 0;
    }
    return false;
  });
  const forecast = spent.filter((i) => i.forecastEligible);
  const history = spent.filter((i) => i.historyEligible);
  return {
    spent,
    forecast,
    history,
  };
}
// 外币又没有汇率，折算不出人民币，各项合计里都没有它
function missingRate(t) {
  if (t.costs.currentPeriodCNY != null) {
    return false;
  }
  const n = t.billingSummary;
  return !n || [n.base_fee_cents, n.traffic_fee_cents, n.total_fee_cents].some((i) => Number(i)); // 0 元的不用汇率
}
// 按流量收钱的，这期还没用到流量也不算免费
function isMetered(t) {
  return ["paygo", "tiered", "package"].includes(t.billingSummary?.billing_mode);
}
// 每期要付的钱（一次性付款的就是那一次）
function payCost(t) {
  return Number(t.isOneTime ? t.costs.currentPeriodCNY : t.costs.recurringCNY) || 0;
}
// 要花钱续的才需要填到期时间；免费的、一次性付款的，没填就是长期有效
function lacksExpiry(t) {
  return !t.expireTime && !t.isOneTime && (missingRate(t) || isMetered(t) || payCost(t) > 0);
}
// 比谁花得多：年付的摊到每个月再比。一次性付款的摊不了，不参加；全是一次性付款的，才按付的钱比
function rankNodes(spent) {
  const pick = (key) =>
    spent
      .map((node) => ({
        node,
        cost: Number(node.costs[key]) || 0,
      }))
      .filter((item) => item.cost > 0)
      .sort((a, i) => i.cost - a.cost);
  const byMonth = pick("monthlyCNY");
  const monthly = byMonth.length > 0;
  const items = monthly ? byMonth : pick("currentPeriodCNY");
  return {
    monthly,
    items,
    total: items.reduce((acc, item) => acc + item.cost, 0),
  };
}
// 从现在到 horizonEndSec 这台要续几次
function renewalCount(t, nowSec, horizonEndSec) {
  const t_billing = t.billing;
  if (!t_billing || !t.forecastEligible || t_billing.cycle === "one_time") {
    return 0;
  }
  return renewalsInRange({
    expireTime: t.expireTime,
    cycle: t_billing.cycle,
    periodDays: t_billing.periodDays,
    renewDay: t_billing.renewDay,
    nowSec,
    horizonEndSec,
  });
}
function forecastForRange(t, nowSec, horizonEndSec) {
  return (Number(t.costs.recurringCNY) || 0) * renewalCount(t, nowSec, horizonEndSec);
}
const PAY_LABELS = {
  1: ["月付", "月"],
  3: ["季付", "季"],
  6: ["半年付", "半年"],
  12: ["年付", "年"],
  24: ["两年付", "两年"],
  36: ["三年付", "三年"],
};
// 按怎么付分开加：月付的每月多少，年付的每年多少。各付一次混在一起加，看不出是多久的钱
function payTotals(nodes) {
  const groups = new Map();
  const totals = {
    monthly: 0,
    oneTime: 0,
    free: 0,
    noRate: 0,
  };
  for (const node of nodes) {
    if (missingRate(node)) {
      totals.noRate += 1;
      continue;
    }
    const step = cycleStep(node.isOneTime ? "one_time" : node.billing?.cycle, node.billing?.periodDays);
    const once = step.type === "one_time";
    const cost = payCost(node);
    if (!(cost > 0)) {
      totals.free += isMetered(node) ? 0 : 1;
      continue;
    }
    if (once) {
      totals.oneTime += cost;
    } else {
      totals.monthly += Number(node.costs.monthlyCNY) || 0;
    }
    const key = `${step.type}-${step.value}`;
    const [label, unit] = once
      ? ["一次性付款", ""]
      : step.type === "days"
        ? [`每 ${step.value} 天付`, `${step.value} 天`]
        : PAY_LABELS[step.value];
    const group = groups.get(key) || {
      key,
      label,
      unit,
      count: 0,
      cost: 0,
      order: once ? Infinity : step.type === "days" ? step.value / 30 : step.value,
    };
    group.count += 1;
    group.cost += cost;
    groups.set(key, group);
  }
  return {
    ...totals,
    groups: Array.from(groups.values()).sort((a, i) => a.order - i.order),
  };
}
// 明细最下面的合计：怎么付的各占一格，和上面的指标一个样子
function PayTotals({ rows }) {
  const totals = useMemo(() => payTotals(rows), [rows]);
  const money = (cost, unit) => (
    <>
      {formatCny(cost)}
      {unit ? <span className="br-pay-unit">{` / ${unit}`}</span> : null}
    </>
  );
  const notes = [
    `每月平均 ${formatCny(totals.monthly)}`,
    `共 ${rows.length} 台${totals.free > 0 ? `，免费 ${totals.free} 台` : ""}`,
    totals.oneTime > 0 ? "不含一次性付款" : "",
    totals.noRate > 0 ? `${totals.noRate} 台没有汇率，没算进来` : "",
  ];
  const withTotal = totals.monthly > 0 || totals.groups.length === 0;
  return (
    <div className="br-total-grid mt-2" data-billing-total="true">
      {totals.groups.map((s) => (
        <StatCard
          key={s.key}
          surface="tile"
          label={s.label}
          value={money(s.cost, s.unit)}
          meta={`${s.count} 台`}
        />
      ))}
      {withTotal ? (
        <StatCard
          surface="tile"
          tone="accent"
          label="合计"
          value={money(totals.monthly * 12, "年")}
          meta={notes.filter(Boolean).join(" · ")}
        />
      ) : (
        <div className="br-pay-unit">{[notes[1], notes[3]].filter(Boolean).join(" · ")}</div>
      )}
    </div>
  );
}
function buildOverview(t, nowSec) {
  const { spent, forecast } = splitSpentNodes(t);
  const d = toPositiveSec(nowSec) ?? t.nowSec;
  const o = d + 30 * DAY_SEC;
  const totals = payTotals(spent);
  const forecast30d = forecast.reduce((acc, item) => acc + forecastForRange(item, d, o), 0);
  const due30dCount = forecast.filter((f) => renewalCount(f, d, o) > 0).length;
  const counted = spent.filter((f) => !missingRate(f));
  const ranked = rankNodes(spent);
  const _ = ranked.items[0];
  const overdue = forecast.filter((f) => !!(f.expireTime && f.expireTime < d));
  const upcoming = forecast.filter((f) => !!(f.expireTime && f.expireTime >= d && f.expireTime <= o));
  const y = overdue.length ? overdue : upcoming;
  const k = Array.from(new Set(y.map((f) => f.name || f.sid))).slice(0, 2);
  const M = `${k.join("、")}${y.length > k.length ? ` 等 ${y.length} 个节点` : ""}`;
  const riskMessage = y.length
    ? overdue.length
      ? `${M}已过期，需尽快处理续费`
      : `${M}将在 30 天内到期`
    : "";
  return {
    updatedAtText: formatDateTime(d * 1000, true),
    monthlyTotal: totals.monthly,
    oneTimeTotal: totals.oneTime,
    spentCount: counted.length,
    noRateCount: spent.length - counted.length,
    forecast30d,
    due30dCount,
    highestNode: _
      ? {
          name: _.node.name || _.node.sid,
          cost: _.cost,
          sharePct: (_.cost / ranked.total) * 100,
          monthly: ranked.monthly,
        }
      : null,
    overdue,
    upcoming,
    riskMessage,
    riskTone: overdue.length > 0 ? "danger" : "warning",
  };
}
function dataQuality(t) {
  const n = t.quality || {};
  const { spent } = splitSpentNodes(t); // 台数只算填了价格的，举的例子也只从这些里挑
  const noExpiry = spent.filter(lacksExpiry);
  const missingExpire = noExpiry.length;
  const missingStart = Number(n.missing_start_time ?? n.missingStartTime) || 0;
  const spentNodes = Number(n.spent_nodes ?? n.billedNodes) || 0;
  const d = Number(n.forecast_nodes) || 0;
  const oneTime = Math.max(0, spentNodes - d);
  const missingForecast = oneTime + missingExpire; // 没填到期时间的，续费预计里也没有它
  const noRate = spent.filter(missingRate);
  const l = [];
  if (noRate.length > 0) {
    l.push(`没有汇率 ${noRate.length}`);
  }
  if (missingExpire > 0) {
    l.push(`缺到期 ${missingExpire}`);
  }
  if (missingStart > 0) {
    l.push(`缺开始日 ${missingStart}`);
  }
  if (oneTime > 0) {
    l.push(`未入续费 ${oneTime}`);
  }
  const c = (m) =>
    m
      .slice(0, 2)
      .map((N) => N.name || N.sid)
      .filter(Boolean)
      .join("、");
  return {
    spentNodes: Math.max(0, spentNodes - noRate.length),
    noRate: noRate.length,
    missingExpire,
    missingStart,
    missingForecast,
    gapSummary: l.length ? `数据缺口：${l.join(" · ")}` : "数据缺口：无",
    hasGaps: l.length > 0,
    rateSample: c(noRate),
    expireSample: c(noExpiry),
    startSample: c(spent.filter((m) => !m.historyStartTime)),
  };
}
function buildStructure(items, structureDimension) {
  const map = new Map();
  for (const { node: a, cost: i } of items) {
    const d =
      structureDimension === "region"
        ? String(a.regionCode || "UNKNOWN")
            .trim()
            .toUpperCase() || "UNKNOWN"
        : undefined;
    const o =
      structureDimension === "region"
        ? normalizeRegion(d)
        : structureDimension === "currency"
          ? a.billing?.currency || "CNY"
          : a.groupName || "默认分组";
    const l = map.get(o);
    if (l) {
      l.value += i;
    } else {
      map.set(o, {
        value: i,
        regionCode: d,
      });
    }
  }
  return Array.from(map.entries())
    .map(([key, i]) => {
      if (i.regionCode !== undefined) {
        return {
          key,
          value: i.value,
          regionCode: i.regionCode,
        };
      }
      return {
        key,
        value: i.value,
      };
    })
    .sort((a, i) => i.value - a.value);
}
function historyBuckets(t, n) {
  const edges = [];
  if (t === "30d") {
    const o = Math.floor(startOfDay(n * 1000) / 1000) - 29 * DAY_SEC;
    for (let l = 0; l <= 30; l += 1) {
      edges.push(o + l * DAY_SEC);
    }
    return {
      mode: "day",
      edges,
      labels: edges.slice(0, -1).map((l) => B.dateKey(l * 1000).slice(5)),
    };
  }
  if (t === "quarter") {
    const o = Math.floor(startOfWeek(n * 1000) / 1000) - 84 * DAY_SEC;
    for (let l = 0; l <= 13; l += 1) {
      edges.push(o + l * 7 * DAY_SEC);
    }
    return {
      mode: "week",
      edges,
      labels: edges.slice(0, -1).map((l) => B.dateKey(l * 1000).slice(5)),
    };
  }
  const a = B.parts(n * 1000);
  const i = Math.floor(
    dateToMs({
      year: a.year,
      month0: a.month0,
      day: 1,
    }) / 1000,
  );
  for (let d = 11; d >= 0; d -= 1) {
    edges.push(addMonthsSec(i, -d));
  }
  edges.push(addMonthsSec(i, 1) || n);
  return {
    mode: "month",
    edges,
    labels: edges.slice(0, -1).map((d) => B.dateKey(d * 1000).slice(0, 7)),
  };
}
function buildHistory(t, historyRange, nowSec) {
  const { history } = splitSpentNodes(t);
  const i = toPositiveSec(nowSec) ?? t.nowSec;
  const { mode, edges, labels } = historyBuckets(historyRange, i);
  const c = Array.from(
    {
      length: labels.length,
    },
    () => 0,
  );
  const m = edges[0] ?? 0;
  const N = i;
  for (const h of history) {
    const w = h.billing;
    if (!w) {
      continue;
    }
    if (h.isOneTime) {
      const y = toPositiveSec(w.startTime) || 0;
      if (!y || y < m || y >= N) {
        continue;
      }
      for (let k = 0; k < edges.length - 1; k += 1) {
        if (y >= edges[k] && y < edges[k + 1]) {
          c[k] = (c[k] ?? 0) + (Number(h.costs.currentPeriodCNY) || 0);
          break;
        }
      }
      continue;
    }
    const _ =
      mode === "month"
        ? Number(h.costs.monthlyCNY) || 0
        : mode === "week"
          ? (Number(h.costs.dailyCNY) || 0) * 7
          : Number(h.costs.dailyCNY) || 0;
    if (!Number.isFinite(_) || _ <= 0) {
      continue;
    }
    const C = toPositiveSec(w.startTime) || 0;
    const F = toPositiveSec(h.historyStartTime || h.createdAt) || 0;
    const x = Math.max(m, C || F);
    if (x >= N) {
      continue;
    }
    let E = N;
    const b = toPositiveSec(h.expireTime) || 0;
    if (b > 0 && b < E && !w.autoRenew) {
      E = b;
    }
    if (!(E <= x)) {
      for (let y = 0; y < edges.length - 1; y += 1) {
        const k = edges[y];
        const M = edges[y + 1];
        if (M <= x) {
          continue;
        }
        if (k >= E) {
          break;
        }
        const p = Math.max(x, k);
        const S = Math.min(E, M, N) - p;
        const U = Math.max(1, M - k);
        if (!(S <= 0)) {
          c[y] = (c[y] ?? 0) + _ * (S / U);
        }
      }
    }
  }
  return {
    labels,
    values: c.map((h) => {
      if (Number.isFinite(h)) {
        return Number(h.toFixed(2));
      }
      return 0;
    }),
  };
}
function moneyTexts(t) {
  const cnyText = !t || t.cny == null ? "—" : formatCny(t.cny);
  const r = Array.isArray(t?.currencies) ? t.currencies : [];
  const origText = r.length
    ? r
        .map((i) => M.formatMoney(i.amount, i.currency))
        .filter(Boolean)
        .join(" · ")
    : "";
  return {
    cnyText,
    origText,
  };
}
function networkQualityBadge({ network_quality }) {
  const r = network_quality?.status === "unavailable";
  const a = !!(
    network_quality &&
    !r &&
    network_quality.hasData === true &&
    Number.isFinite(Number(network_quality.score))
  );
  const i = a ? Number(network_quality.score) : null;
  const d = String(Math.max(0, Math.floor(Number(network_quality?.scored_nodes) || 0)));
  const o = String(Math.max(0, Math.floor(Number(network_quality?.missing_nodes) || 0)));
  let level = "no-data";
  if (a && i !== null) {
    level = i >= 90 ? "good" : i >= 70 ? "warning" : "critical";
  }
  return {
    level,
    valueText: r
      ? "暂不可用"
      : a && i !== null
        ? `${Number(i.toFixed(1))} · ${i >= 90 ? "优" : i >= 80 ? "良" : i >= 70 ? "一般" : "风险"}`
        : "无数据",
    tooltip: r
      ? `近 30 天网络质量读取暂不可用，涉及 ${o} 台节点；账单成本不受影响`
      : a
        ? `近 30 天有数据节点平均分（有数据 ${d} 台，缺数据 ${o} 台）；丢包越多、延迟越高，分数越低`
        : `近 30 天无有效网络质量样本（缺数据 ${o} 台）`,
  };
}
function hasMoney(t) {
  if (t) {
    return Number(t.cny) > 0 || (Array.isArray(t.currencies) && t.currencies.some((n) => Number(n.amount) > 0));
  }
  return false;
}
function merchantRanking(merchants) {
  const monthly = merchants.some((d) => hasMoney(d.monthly)); // 和上面的节点一样按每月平均比；全是一次性付款的，才按付的钱比
  const n = merchants
    .map((d) => ({
      ...d,
      spend: monthly ? d.monthly : d.current_period,
    }))
    .sort((d, o) => {
      const l = Number(d.spend?.cny);
      const c = Number(o.spend?.cny);
      const m = d.spend?.cny != null && Number.isFinite(l);
      const N = o.spend?.cny != null && Number.isFinite(c);
      if (m !== N) {
        if (m) {
          return -1;
        }
        return 1;
      }
      if (m && l !== c) {
        return c - l;
      }
      return String(d.name || "").localeCompare(String(o.name || ""), "zh");
    });
  const visible = n.filter((d) => hasMoney(d.current_period) || hasMoney(d.renewal_30d));
  const totalSpend = visible.reduce(
    (acc, item) => acc + (Number.isFinite(Number(item.spend?.cny)) ? Number(item.spend?.cny) : 0),
    0,
  );
  const totalRenewal30d = visible.reduce(
    (acc, item) => acc + (Number.isFinite(Number(item.renewal_30d?.cny)) ? Number(item.renewal_30d?.cny) : 0),
    0,
  );
  return {
    allCount: n.length,
    visible,
    spendLabel: monthly ? "每月平均" : "本期费用",
    totalSpend,
    totalRenewal30d,
  };
}
function matchesStructureFilter(t, structureFilter) {
  if (structureFilter) {
    if (structureFilter.dimension === "group") {
      return t.groupName === structureFilter.key;
    }
    if (structureFilter.dimension === "region") {
      return normalizeRegion(t.regionCode) === structureFilter.key;
    }
    if (structureFilter.dimension === "currency") {
      return (t.billing?.currency || "CNY") === structureFilter.key;
    }
    return true;
  }
  return true;
}
function statusCounts(spentNodes, n) {
  const r = spentNodes.filter((c) => matchesStructureFilter(c, n.structureFilter));
  const a = (c) => (c.expireTime ? c.expireTime <= n.nowSec + 30 * DAY_SEC : lacksExpiry(c));
  const counts = {
    all: r.length,
    online: r.filter((c) => c.online).length,
    offline: r.filter((c) => c.offline).length,
    risk: r.filter(a).length,
  };
  const d = r.filter((c) => {
    if (n.statusFilter === "online") {
      return c.online;
    }
    if (n.statusFilter === "offline") {
      return c.offline;
    }
    if (n.statusFilter === "risk") {
      return a(c);
    }
    return true;
  });
  const o = n.sortDir === "asc" ? 1 : -1;
  return {
    rows: [...d].sort((c, m) => {
      if (n.sortKey === "monthly") {
        return ((c.costs.monthlyCNY ?? -1) - (m.costs.monthlyCNY ?? -1)) * o;
      }
      if (n.sortKey === "expire") {
        const N = c.expireTime ?? Number.MAX_SAFE_INTEGER;
        const h = m.expireTime ?? Number.MAX_SAFE_INTEGER;
        return (N - h) * o;
      }
      return ((c.costs.currentPeriodCNY ?? 0) - (m.costs.currentPeriodCNY ?? 0)) * o;
    }),
    counts,
  };
}
function truncateLabel(t, n = 10) {
  const r = String(t);
  if (r.length > n) {
    return `${r.slice(0, n - 1)}…`;
  }
  return r;
}
function historyChartOption(labels, values) {
  return (r) => {
    const a = r.color("--chart-text-secondary");
    const i = r.color("--chart-axis-line");
    const d = r.color("--chart-split-line");
    const o = r.color("--accent-color");
    const l = r.color("--success-color");
    const c = labels.reduce((acc, label) => Math.max(acc, String(label || "").length), 0);
    const m = Number.isFinite(r.width) && r.width > 0 ? r.width : r.mobile ? 320 : 640;
    const right = Math.max(28, Math.ceil(c * 3.8) + 8);
    const h = Math.max(120, m - 62 - right);
    const w = Math.max(58, c * 7.5 + 16);
    const _ = Math.max(2, Math.floor(h / w));
    const C = labels.length > _ ? Math.ceil((labels.length - 1) / Math.max(1, _ - 1)) : 1;
    const interval =
      C <= 1
        ? 0
        : (x) =>
            x === 0 ||
            x === labels.length - 1 ||
            (x % C === 0 && labels.length - 1 - x >= Math.ceil(C * 0.6));
    return {
      option: {
        backgroundColor: "transparent",
        animation: !r.reducedMotion,
        animationDuration: 240,
        legend: {
          show: false,
        },
        grid: {
          top: 18,
          left: 10,
          right,
          bottom: 8,
          containLabel: true,
        },
        xAxis: {
          type: "category",
          boundaryGap: false,
          data: labels,
          axisPointer: {
            show: true,
            lineStyle: {
              color: r.alpha(o, 0.75),
              width: 1.5,
              type: "dashed",
            },
          },
          axisLine: {
            lineStyle: {
              color: i,
            },
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: a,
            fontSize: 11,
            interval,
            hideOverlap: true,
            alignMinLabel: "left",
            alignMaxLabel: "right",
          },
        },
        yAxis: {
          type: "value",
          min: 0,
          splitNumber: r.mobile ? 3 : 4,
          axisLine: {
            show: false,
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: a,
            fontSize: 11,
            formatter: (x) => {
              if (Math.abs(x) >= 1000) {
                return `${(x / 1000).toFixed(x % 1000 === 0 ? 0 : 1)}k`;
              }
              return formatAmount(x);
            },
          },
          splitLine: {
            lineStyle: {
              color: d,
            },
          },
        },
        series: [
          {
            name: "历史费用",
            type: "line",
            showSymbol: false,
            data: values,
            ...b_2(l, r, {
              width: 2,
            }),
          },
        ],
      },
      tip: (x) => {
        if (x < 0 || x >= labels.length) {
          return null;
        }
        return createElement(a_1, {
          title: labels[x],
          rows: [
            {
              name: "费用",
              value: formatCny(values[x]),
              token: "--success-color",
            },
          ],
        });
      },
    };
  };
}
function merchantChartOption(visible, totalSpend, spendLabel) {
  const r = visible.slice(0, 10);
  return (a) => {
    const i = a.color("--chart-text-secondary");
    const d = a.color("--chart-axis-line");
    const o = a.color("--chart-split-line");
    const l = a.color("--accent-color");
    return {
      option: {
        backgroundColor: "transparent",
        animation: !a.reducedMotion,
        animationDuration: 240,
        legend: {
          show: false,
        },
        grid: {
          top: 16,
          left: 10,
          right: 14,
          bottom: 8,
          containLabel: true,
        },
        xAxis: {
          type: "category",
          data: r.map((c) =>
            truncateLabel(c.key === "ungrouped" ? "未关联商家" : c.name || "未关联商家", a.mobile ? 6 : 10),
          ),
          axisPointer: {
            show: true,
            type: "shadow",
            shadowStyle: {
              color: a.alpha(l, 0.08),
            },
          },
          axisLine: {
            lineStyle: {
              color: d,
            },
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: i,
            fontSize: 11,
            hideOverlap: true,
            interval: 0,
          },
        },
        yAxis: {
          type: "value",
          min: 0,
          splitNumber: 4,
          axisLine: {
            show: false,
          },
          axisTick: {
            show: false,
          },
          axisLabel: {
            color: i,
            fontSize: 11,
            formatter: (c) => {
              if (Math.abs(c) >= 1000) {
                return `${(c / 1000).toFixed(c % 1000 === 0 ? 0 : 1)}k`;
              }
              return formatAmount(c);
            },
          },
          splitLine: {
            lineStyle: {
              color: o,
            },
          },
        },
        series: [
          {
            name: spendLabel,
            type: "bar",
            barMaxWidth: 28,
            data: r.map((c) => {
              const m = Number(c.spend?.cny);
              if (Number.isFinite(m)) {
                return Number(m.toFixed(2));
              }
              return 0;
            }),
            itemStyle: {
              color: l,
              borderRadius: [4, 4, 0, 0],
            },
          },
        ],
      },
      tip: (c) => {
        const m = r[c];
        if (!m) {
          return null;
        }
        const N = m.key === "ungrouped" ? "未关联商家" : m.name || "未关联商家";
        const h = moneyTexts(m.spend);
        const w = moneyTexts(m.renewal_30d);
        const _ = networkQualityBadge(m);
        const C = Number(m.spend?.cny ?? Number.NaN); // 只有一次性付款的商家没有每月平均，不写 0%
        const value = totalSpend > 0 && Number.isFinite(C) ? `${formatAmount((C / totalSpend) * 100)}%` : "—";
        return createElement(a_1, {
          title: `${N} · ${m.node_count} 台`,
          rows: [
            {
              name: spendLabel,
              value: h.cnyText !== "—" ? h.cnyText : h.origText || "—",
              token: "--accent-color",
            },
            {
              name: "占比",
              value,
              token: "--chart-line-2",
            },
            {
              name: "30 天内续费",
              value: w.cnyText !== "—" ? w.cnyText : w.origText || "—",
              token: "--warning-color",
            },
            {
              name: "网络质量",
              value: _.valueText,
              token: "--success-color",
            },
          ],
        });
      },
    };
  };
}
function levelTone(level) {
  switch (level) {
    case "good":
      return "success";
    case "warning":
      return "warning";
    case "critical":
      return "danger";
    default:
      return "neutral";
  }
}
function MerchantSpendCard({ merchants }) {
  const { allCount, visible, spendLabel, totalSpend, totalRenewal30d } = useMemo(
    () => merchantRanking(merchants),
    [merchants],
  );
  const d = useMemo(() => {
    if (visible.length > 0 && totalSpend > 0) {
      return merchantChartOption(visible, totalSpend, spendLabel);
    }
    return null;
  }, [visible, totalSpend, spendLabel]);
  const o = useMemo(
    () => [
      {
        key: "merchant",
        title: "商家",
        mobilePrimary: true,
        render: (l) => {
          const c = l.key === "ungrouped" ? "未关联商家" : l.name || "未关联商家";
          const m = moneyTexts(l.spend);
          const N = Array.isArray(l.spend?.currencies) ? l.spend.currencies : [];
          const h =
            N.length === 1 &&
            String(N[0]?.currency || "")
              .trim()
              .toUpperCase() === "CNY";
          const w = m.origText && !h ? m.origText : "";
          return (
            <div className="min-w-0">
              <TruncatedText as="div" text={c} className="font-semibold text-theme-main" />
              {w ? <div className="text-11 text-theme-secondary break-words">{w}</div> : null}
            </div>
          );
        },
      },
      {
        key: "node_count",
        title: "节点数",
        width: "80px",
        align: "right",
        nowrap: true,
        cellClassName: "tabular-nums",
        render: (l) => l.node_count,
      },
      {
        key: "current",
        title: spendLabel,
        width: "120px",
        align: "right",
        nowrap: true,
        cellClassName: "font-semibold tabular-nums",
        render: (l) => {
          const c = moneyTexts(l.spend);
          if (c.cnyText !== "—") {
            return c.cnyText;
          }
          return c.origText || "—";
        },
      },
      {
        key: "share",
        title: "占比",
        width: "76px",
        align: "right",
        nowrap: true,
        cellClassName: "tabular-nums",
        render: (l) => {
          const c = Number(l.spend?.cny ?? Number.NaN);
          if (totalSpend > 0 && Number.isFinite(c)) {
            return `${formatAmount((c / totalSpend) * 100)}%`;
          }
          return "—";
        },
      },
      {
        key: "renewal_30d",
        title: "30 天内续费",
        width: "124px",
        align: "right",
        nowrap: true,
        cellClassName: "tabular-nums",
        render: (l) => {
          const c = moneyTexts(l.renewal_30d);
          if (c.cnyText !== "—") {
            return c.cnyText;
          }
          return c.origText || "—";
        },
      },
      {
        key: "nq",
        title: "网络质量",
        width: "112px",
        nowrap: true,
        render: (l) => {
          const c = networkQualityBadge(l);
          return (
            <span data-tooltip={c.tooltip}>
              <Badge tone={levelTone(c.level)}>{c.valueText}</Badge>
            </span>
          );
        },
      },
    ],
    [totalSpend, spendLabel],
  );
  if (allCount === 0) {
    return null;
  }
  return (
    <Card
      title="商家费用对比"
      icon="building-store"
      actions={
        visible.length > 0 ? (
          <span className="text-xs text-theme-secondary tabular-nums">
            {"30 天内续费合计 "}
            {formatCny(totalRenewal30d)}
          </span>
        ) : null
      }
    >
      {visible.length === 0 ? (
        <S_3
          kind="empty"
          size="compact"
          title="暂无商家费用记录"
          reason="为节点配置费用与所属商家后显示对比"
        />
      ) : (
        <div className="flex flex-col gap-4">
          {d ? <C_1 active build={d} className="br-chart-box" label={`各商家${spendLabel}对比`} /> : null}
          <DataTable
            layout="fixed"
            rows={visible}
            columns={o}
            rowKey={(l) => l.key}
            rowProps={(l) => ({
              "data-merchant-row": l.key,
            })}
            ariaLabel="商家费用对比"
          />
        </div>
      )}
    </Card>
  );
}
const RENEW_PERIODS = [
  {
    period: "1m",
    label: "续费 1 个月",
  },
  {
    period: "3m",
    label: "续费 3 个月",
  },
  {
    period: "1y",
    label: "续费 1 年",
  },
];
const STATUS_FILTERS = [
  {
    value: "all",
    label: "全部",
  },
  {
    value: "online",
    label: "在线",
  },
  {
    value: "offline",
    label: "离线",
  },
  {
    value: "risk",
    label: "有风险",
  },
];
const SORT_KEYS = [
  {
    key: "current",
    label: "当期费用",
  },
  {
    key: "monthly",
    label: "月均成本",
  },
  {
    key: "expire",
    label: "到期时间",
  },
];
function expiryBadge(node, nowSec) {
  const { expireTime } = node;
  if (!expireTime) {
    if (lacksExpiry(node)) {
      return {
        label: "没填到期时间",
        tone: "warning",
        hint: "点「编辑账单」填上，才会提醒续费、算进续费预计",
      };
    }
    return {
      label: "长期有效",
      tone: "success",
    };
  }
  const day = (t) => Math.floor((t + 28800) / 86400); // 按北京时间的日历日算
  const r = day(expireTime) - day(nowSec);
  if (r < 0) {
    return {
      label: `已过期 ${Math.abs(r)} 天`,
      tone: "danger",
    };
  }
  if (r === 0) {
    return {
      label: "今天到期",
      tone: "warning",
    };
  }
  if (r <= 30) {
    return {
      label: `剩 ${r} 天`,
      tone: "warning",
    };
  }
  return {
    label: "正常",
    tone: "success",
  };
}
function periodCostText({ billingSummary, billing }) {
  const a = String(billingSummary?.currency || billing?.currency || "CNY").toUpperCase();
  const periodText = billingSummary
    ? `${a} ${formatAmount((Number(billingSummary.total_fee_cents) || 0) / 100)}`
    : billing
      ? `${billing.currency} ${formatAmount(billing.price)}`
      : "—";
  const breakdown = billingSummary
    ? `基础 ${formatAmount((Number(billingSummary.base_fee_cents) || 0) / 100)} / 流量 ${formatAmount((Number(billingSummary.traffic_fee_cents) || 0) / 100)} / 调整 ${formatAmount((Number(billingSummary.adjustment_cents) || 0) / 100)}`
    : "—";
  const fxNote =
    billing && billing.currency !== "CNY"
      ? billing.fx
        ? billingSummary
          ? ""
          : `≈ ${formatCny(billing.priceCNY)}`
        : "无汇率，未计入"
      : "";
  return {
    periodText,
    fxNote,
    breakdown,
  };
}
function formatCurrencyTotals(totalsByCurrency) {
  const n = Object.entries(totalsByCurrency || {});
  if (n.length) {
    return n.map(([r, a]) => `${r} ${formatAmount((Number(a) || 0) / 100)}`).join(" / ");
  }
  return "—";
}
function latestPeriodRange(latestPeriodStart, latestPeriodEnd) {
  const r = Number(latestPeriodStart) || 0;
  const a = Number(latestPeriodEnd) || 0;
  if (r > 0 && a > 0) {
    return {
      start: formatSecDate(r),
      end: `~ ${formatSecDate(a)}`,
    };
  }
  if (a > 0) {
    return {
      start: `~ ${formatSecDate(a)}`,
      end: "",
    };
  }
  return {
    start: "—",
    end: "",
  };
}
function NodeBillingTable({
  spentNodes,
  nowSec,
  statusFilter,
  onStatusFilterChange,
  sortKey,
  sortDir,
  onSortChange,
  structureFilter,
  onClearStructureFilter,
  deletedHistory,
  deletedHistoryPending,
  deletedHistoryError = "",
  onRefreshDeletedHistory,
  onNodeRenewed,
}) {
  const [C, F] = useState("current");
  const [x, E] = useState("desc");
  const sortKey_1 = sortKey ?? C;
  const sortDir_1 = sortDir ?? x;
  const [k, M] = useState(false);
  const [p, f] = useState(null);
  const { confirm, dialog } = useConfirm();
  const q = useRef(null);
  const A = useRef(null);
  const { rows, counts } = useMemo(
    () =>
      statusCounts(spentNodes, {
        structureFilter,
        statusFilter,
        sortKey: sortKey_1,
        sortDir: sortDir_1,
        nowSec,
      }),
    [spentNodes, structureFilter, statusFilter, sortKey_1, sortDir_1, nowSec],
  );
  const P = useGlideIndicator({
    hostRef: q,
    activeSelector: 'button[aria-pressed="true"]',
    deps: [statusFilter, counts.all, counts.online, counts.offline, counts.risk],
  });
  const W = useGlideIndicator({
    hostRef: A,
    activeSelector: 'button[aria-pressed="true"]',
    deps: [sortKey_1, sortDir_1],
  });
  const Q = (key) => {
    const v = sortKey_1 === key ? (sortDir_1 === "desc" ? "asc" : "desc") : key === "expire" ? "asc" : "desc";
    if (onSortChange) {
      onSortChange(key, v);
    } else {
      F(key);
      E(v);
    }
  };
  const K = useCallback(
    async (s) => {
      if (!(
        k ||
        !(await confirm({
          title: s.kind === "single" ? "删除已删除节点账单" : "清空全部已删除节点账单",
          message:
            s.kind === "single"
              ? `删除节点「${s.name}」保留的历史账单后不可恢复，当前在线费用统计不变。`
              : `将清空 ${s.count} 台已删除节点保留的历史账单，删除后不可恢复，当前在线费用统计不变。`,
          confirmLabel: "删除",
          cancelLabel: "保留",
          tone: "danger",
        }))
      )) {
        M(true);
        try {
          if (s.kind === "single") {
            await deleteHistory(s.sid);
            n("已删除该节点历史账单", "success");
          } else {
            await clearDeletedHistory();
            n("已清空已删除节点历史账单", "success");
          }
          await onRefreshDeletedHistory();
        } catch (error) {
          const I = await c(error, s.kind === "single" ? "删除历史账单" : "清空历史账单", {
            method: s.kind === "single" ? "DELETE" : "POST",
            readBack: async () => {
              const z = await fetchHistory();
              if (s.kind === "single") {
                return !z.some((G) => G.sid === s.sid);
              }
              return z.length === 0;
            },
          });
          if (I.kind === "done") {
            n(s.kind === "single" ? "已删除该节点历史账单" : "已清空已删除节点历史账单", "success");
            await onRefreshDeletedHistory();
          } else {
            if (I.message) {
              n(I.message, I.kind === "unknown" ? "warning" : "error");
            }
            if (I.kind === "unknown" || (error instanceof H && error.status === 404)) {
              await onRefreshDeletedHistory();
            }
          }
        } finally {
          M(false);
        }
      }
    },
    [confirm, k, onRefreshDeletedHistory],
  );
  const V = useCallback(
    async (s, v) => {
      if (p) {
        return;
      }
      const T = RENEW_PERIODS.find((z) => z.period === v)?.label || "续费";
      const I = Number(s.expireTime) || 0;
      f(s.sid);
      try {
        const z = await renewServer(s.sid, v);
        onNodeRenewed?.(s.sid, z.expire_time);
        n(z.expire_date ? `已${T}，到期至 ${z.expire_date}` : `已${T}`, "success");
      } catch (error) {
        let G = 0;
        const ce = await c(error, T, {
          method: "POST",
          readBack: async () => {
            const nt = ((await fetchSummary()).nodes || []).find((rt) => rt.sid === s.sid);
            const Te = Number(nt?.expire_time) || 0;
            if (Te > I) {
              G = Te;
              return true;
            }
            return false;
          },
        });
        if (ce.kind === "done") {
          if (G > 0) {
            onNodeRenewed?.(s.sid, G);
          }
          n(`已${T}`, "success");
        } else if (ce.message) {
          n(ce.message, ce.kind === "unknown" ? "warning" : "error");
        }
      } finally {
        f(null);
      }
    },
    [onNodeRenewed, p],
  );
  const re = useMemo(
    () => [
      {
        key: "node",
        title: "节点",
        mobilePrimary: true,
        render: (s) => {
          const v = s.name || s.sid;
          const T = [s.online ? "在线" : "离线", s.groupName].filter((I) => I && I !== "—").join(" · ");
          return (
            <div className="flex flex-col gap-0.5 min-w-0">
              <a
                href={`/stats/${encodeURIComponent(s.sid)}`}
                className="text-link font-medium admin-ellipsis"
                data-tooltip={v}
              >
                {v}
              </a>
              {T ? (
                <TruncatedText
                  text={T}
                  tooltip={T}
                  className="text-11 text-theme-secondary admin-show-below-md"
                />
              ) : null}
            </div>
          );
        },
      },
      {
        key: "group",
        title: "分组",
        width: "92px",
        ellipsis: true,
        hideBelow: "md",
        render: (s) => <TruncatedText text={s.groupName || "—"} />,
      },
      {
        key: "status",
        title: "状态",
        width: "68px",
        nowrap: true,
        hideBelow: "md",
        render: (s) => <Badge tone={s.online ? "success" : "neutral"}>{s.online ? "在线" : "离线"}</Badge>,
      },
      {
        key: "current",
        title: "当期费用",
        width: "108px",
        align: "right",
        nowrap: true,
        cellClassName: "tabular-nums",
        render: (s) => {
          const { periodText, fxNote, breakdown } = periodCostText(s);
          const z = s.costs.monthlyCNY != null && s.costs.monthlyCNY > 0 ? formatCny(s.costs.monthlyCNY) : "";
          const G = breakdown !== "—" ? `费用构成：${breakdown}` : undefined;
          return (
            <div className={G ? "admin-tip-target" : undefined} tabIndex={G ? 0 : undefined} data-tooltip={G}>
              <div className="font-semibold text-theme-main">{periodText}</div>
              {fxNote ? <div className="text-11 text-theme-secondary">{fxNote}</div> : null}
              {z ? (
                <div className="text-11 text-theme-secondary admin-show-below-md">{`月均 ${z}`}</div>
              ) : null}
            </div>
          );
        },
      },
      {
        key: "breakdown",
        title: "构成（基础 / 流量 / 调整）",
        width: "176px",
        hideBelow: "lg",
        mobileHidden: true,
        ellipsis: true,
        cellClassName: "text-xs text-theme-secondary",
        render: (s) => <TruncatedText text={periodCostText(s).breakdown} />,
      },
      {
        key: "monthly",
        title: "月均成本",
        width: "92px",
        align: "right",
        nowrap: true,
        hideBelow: "md",
        cellClassName: "font-semibold tabular-nums",
        render: (s) => {
          if (s.costs.monthlyCNY != null && s.costs.monthlyCNY > 0) {
            return formatCny(s.costs.monthlyCNY);
          }
          return "—";
        },
      },
      {
        key: "expire",
        title: "到期时间",
        width: "136px",
        nowrap: true,
        render: (s) => {
          const v = expiryBadge(s, nowSec);
          return (
            <div className="flex flex-col items-start gap-1">
              <span className="tabular-nums whitespace-nowrap">{formatSecDate(s.expireTime)}</span>
              <Badge tone={v.tone} tooltip={v.hint}>
                {v.label}
              </Badge>
            </div>
          );
        },
      },
      {
        key: "actions",
        title: "操作",
        width: "208px",
        align: "right",
        nowrap: true,
        render: (s) => {
          const v = p === s.sid;
          return (
            <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap text-xs">
              {s.isOneTime || !s.expireTime ? null : (
                <MoreMenu
                  triggerLabel={v ? "续费中…" : "续费"}
                  ariaLabel={`续费 ${s.name || s.sid}`}
                  menuAriaLabel={`${s.name || s.sid} 续费选项`}
                  disabled={!!p}
                  items={RENEW_PERIODS.map((T) => ({
                    key: T.period,
                    label: T.label,
                    onSelect: () => void V(s, T.period),
                  }))}
                />
              )}
              <a
                href={`/admin/servers/${encodeURIComponent(s.sid)}?from=billing-report#billing`}
                className="text-link"
              >
                编辑账单
              </a>
              <a href={`/stats/${encodeURIComponent(s.sid)}`} className="text-link">
                查看节点
              </a>
            </div>
          );
        },
      },
    ],
    [V, nowSec, p],
  );
  const ae = useMemo(
    () => [
      {
        key: "node",
        title: "节点",
        mobilePrimary: true,
        cellClassName: "font-semibold text-theme-main",
        render: (s) => {
          const v = s.serverName || s.sid;
          return (
            <div className="flex flex-col gap-0.5 min-w-0">
              <TruncatedText text={v} />
              <span className="text-11 font-normal text-theme-secondary admin-show-below-md">已删除</span>
            </div>
          );
        },
      },
      {
        key: "period",
        title: "最近周期",
        width: "156px",
        nowrap: true,
        mobileLabel: "最近周期",
        cellClassName: "tabular-nums",
        render: (s) => {
          const { start, end } = latestPeriodRange(s.latestPeriodStart, s.latestPeriodEnd);
          if (end) {
            return (
              <div className="flex flex-col gap-0.5 leading-snug">
                <span>{start}</span>
                <span className="text-xs text-theme-secondary">{end}</span>
              </div>
            );
          }
          return start;
        },
      },
      {
        key: "totals",
        title: "最近一期费用",
        width: "24%",
        cellClassName: "tabular-nums break-words",
        render: (s) => formatCurrencyTotals(s.totalsByCurrency),
      },
      {
        key: "status",
        title: "状态",
        width: "84px",
        nowrap: true,
        hideBelow: "md",
        render: () => <Badge tone="warning">已删除</Badge>,
      },
      {
        key: "actions",
        title: "操作",
        width: "84px",
        align: "right",
        nowrap: true,
        render: (s) => (
          <Button
            size="sm"
            tone="danger"
            disabled={k}
            onClick={() =>
              void K({
                kind: "single",
                sid: s.sid,
                name: s.serverName || s.sid,
              })
            }
          >
            删除
          </Button>
        ),
      },
    ],
    [k, K],
  );
  const u = spentNodes.length > 0 && rows.length === 0;
  const g = rows.length === 0 && (u || (deletedHistory.length === 0 && !deletedHistoryPending));
  return (
    <div id="billing-node-workspace">
      <Card
        title="节点费用明细"
        icon="list-details"
        actions={
          <>
            <fieldset
              ref={q}
              className="ds-segmented ds-glide-host"
              data-size="sm"
              data-glide-ready={P.ready ? "true" : undefined}
              aria-label="节点状态筛选"
            >
              <GlideIndicator variant="segment" indicator={P} />
              {STATUS_FILTERS.map((s) => (
                <button
                  type="button"
                  data-status-filter={s.value}
                  aria-pressed={statusFilter === s.value}
                  onClick={() => onStatusFilterChange(s.value)}
                  key={s.value}
                >
                  <span>{s.label}</span>
                  <span className="text-11 text-theme-tertiary tabular-nums">{counts[s.value]}</span>
                </button>
              ))}
            </fieldset>
            <fieldset
              ref={A}
              className="ds-segmented ds-glide-host"
              data-size="sm"
              data-glide-ready={W.ready ? "true" : undefined}
              aria-label="明细排序"
            >
              <GlideIndicator variant="segment" indicator={W} />
              {SORT_KEYS.map((s) => {
                const v = sortKey_1 === s.key;
                return (
                  <button
                    type="button"
                    data-sort-key={s.key}
                    aria-pressed={v}
                    onClick={() => Q(s.key)}
                    key={s.key}
                  >
                    <span>{s.label}</span>
                    {v ? <I_1 name={sortDir_1 === "asc" ? "sort-asc" : "sort-desc"} size="xs" /> : null}
                  </button>
                );
              })}
            </fieldset>
            {structureFilter ? (
              <div className="br-filter-active inline-flex items-center gap-1.5">
                <Badge tone="accent">
                  {structureFilter.dimension === "region" && structureFilter.regionCode ? (
                    <CountryFlag code={structureFilter.regionCode} size="xs" />
                  ) : null}
                  <span>
                    {dimensionLabel(structureFilter.dimension)}：{structureFilter.key}
                  </span>
                </Badge>
                <Button size="sm" variant="ghost" icon="clear" onClick={onClearStructureFilter}>
                  清除筛选
                </Button>
              </div>
            ) : null}
          </>
        }
      >
        {g ? (
          <S_3
            kind="empty"
            size="compact"
            title={u ? "无匹配节点" : "暂无账单记录"}
            reason={u ? undefined : "在服务器管理中配置节点价格、币种与账单周期"}
            action={
              u
                ? {
                    label: "重置筛选",
                    onClick: () => {
                      onStatusFilterChange("all");
                      onClearStructureFilter();
                    },
                  }
                : undefined
            }
          />
        ) : rows.length > 0 ? (
          <div className="flex flex-col gap-2">
            <DataTable
              layout="fixed"
              rows={rows}
              columns={re}
              rowKey={(s) => s.sid}
              rowProps={(s) => ({
                "data-billing-node-row": s.sid,
              })}
              ariaLabel="节点费用明细"
            />
            <PayTotals rows={rows} />
          </div>
        ) : null}
        {deletedHistory.length > 0 || deletedHistoryError ? (
          <div className="br-deleted-block mt-5 pt-4 border-t border-theme-light flex flex-col gap-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center flex-wrap gap-2">
                <I_1 name="archive" size="sm" tone="muted" />
                <h3 className="m-0 text-sm font-semibold text-theme-main">已删除节点历史</h3>
                <span className="text-xs text-theme-secondary">仅保留数据库记录</span>
              </div>
              {deletedHistory.length > 0 ? (
                <Button
                  size="sm"
                  tone="danger"
                  icon="delete"
                  disabled={k}
                  onClick={() =>
                    void K({
                      kind: "all",
                      count: deletedHistory.length,
                    })
                  }
                >
                  全部清除
                </Button>
              ) : null}
            </div>
            {deletedHistoryError ? (
              <Banner
                tone="danger"
                className="br-deleted-error"
                actions={
                  <Button
                    size="sm"
                    disabled={deletedHistoryPending}
                    onClick={() => void onRefreshDeletedHistory()}
                  >
                    重试
                  </Button>
                }
              >
                {deletedHistory.length > 0
                  ? `刷新已删除节点历史失败：${deletedHistoryError}（下方仍显示上次结果）`
                  : `已删除节点历史加载失败：${deletedHistoryError}`}
              </Banner>
            ) : null}
            {deletedHistory.length > 0 ? (
              <DataTable
                layout="fixed"
                rows={deletedHistory}
                columns={ae}
                rowKey={(s) => s.sid}
                ariaLabel="已删除节点历史账单"
              />
            ) : null}
          </div>
        ) : null}
      </Card>
      {dialog}
    </div>
  );
}
const VIEW_STATE_KEY = "ds:admin:billing-report:view-state:v1";
const HISTORY_RANGES = [
  {
    value: "year",
    label: "近 12 月",
  },
  {
    value: "quarter",
    label: "近 13 周",
  },
  {
    value: "30d",
    label: "近 30 天",
  },
];
const STRUCTURE_DIMENSIONS = [
  {
    value: "group",
    label: "按分组",
  },
  {
    value: "region",
    label: "按地区",
  },
  {
    value: "currency",
    label: "按币种",
  },
];
const SKELETON_BAR_HEIGHTS = [42, 58, 50, 68, 62, 78, 70, 86, 74, 82];
const SKELETON_RANK_ROWS = [
  {
    num: "01",
    name: "64%",
    sub: "42%",
  },
  {
    num: "02",
    name: "56%",
    sub: "38%",
  },
  {
    num: "03",
    name: "72%",
    sub: "46%",
  },
  {
    num: "04",
    name: "48%",
    sub: "34%",
  },
  {
    num: "05",
    name: "60%",
    sub: "40%",
  },
];
const barWidthStyle = (t) => ({
  width: `${Math.max(3, Math.min(100, t))}%`,
});
function GlideSegmented({ ariaLabel, role = "group", activeValue, children }) {
  const hostRef = useRef(null);
  const d = useGlideIndicator({
    hostRef,
    activeSelector: role === "tablist" ? 'button[aria-selected="true"]' : 'button[aria-pressed="true"]',
    deps: [activeValue],
  });
  if (role === "tablist") {
    return (
      <div
        ref={(o) => {
          hostRef.current = o;
        }}
        className="ds-segmented ds-glide-host"
        data-size="sm"
        data-glide-ready={d.ready ? "true" : undefined}
        role="tablist"
        aria-label={ariaLabel}
      >
        <GlideIndicator variant="segment" indicator={d} />
        {children}
      </div>
    );
  }
  return (
    <fieldset
      ref={(o) => {
        hostRef.current = o;
      }}
      className="ds-segmented ds-glide-host"
      data-size="sm"
      data-glide-ready={d.ready ? "true" : undefined}
      aria-label={ariaLabel}
    >
      <GlideIndicator variant="segment" indicator={d} />
      {children}
    </fieldset>
  );
}
function loadViewState() {
  const t = {
    historyRange: "year",
    structureDimension: "group",
    structureFilter: null,
    statusFilter: "all",
    sortKey: "current",
    sortDir: "desc",
  };
  if (typeof window === "undefined") {
    return t;
  }
  try {
    const n = window.sessionStorage.getItem(VIEW_STATE_KEY);
    if (!n) {
      return t;
    }
    const r = JSON.parse(n);
    if (!r || typeof r !== "object") {
      return t;
    }
    const a = r.structureFilter;
    const i = (d) => d === "group" || d === "region" || d === "currency";
    return {
      historyRange:
        r.historyRange === "year" || r.historyRange === "quarter" || r.historyRange === "30d"
          ? r.historyRange
          : t.historyRange,
      structureDimension: i(r.structureDimension) ? r.structureDimension : t.structureDimension,
      structureFilter:
        a && typeof a === "object" && i(a.dimension) && typeof a.key === "string" && a.key
          ? {
              dimension: a.dimension,
              key: a.key,
              regionCode: typeof a.regionCode === "string" ? a.regionCode : undefined,
            }
          : null,
      statusFilter:
        r.statusFilter === "all" ||
        r.statusFilter === "online" ||
        r.statusFilter === "offline" ||
        r.statusFilter === "risk"
          ? r.statusFilter
          : t.statusFilter,
      sortKey:
        r.sortKey === "current" || r.sortKey === "monthly" || r.sortKey === "expire" ? r.sortKey : t.sortKey,
      sortDir: r.sortDir === "asc" || r.sortDir === "desc" ? r.sortDir : t.sortDir,
    };
  } catch {
    return t;
  }
}
function BillingReportPage(t) {
  const [a] = useState(() => readInitialPageData());
  const [i, d] = useState(loadViewState);
  const [o, l] = useState(0);
  const c = useCallback(
    (u) =>
      d((g) => ({
        ...g,
        ...u,
      })),
    [],
  );
  useEffect(() => {
    try {
      window.sessionStorage.setItem(VIEW_STATE_KEY, JSON.stringify(i));
    } catch {}
  }, [i]);
  const m = useQuery(
    async (u) => {
      if (o === 0 && !a) {
        const g = pendingPageData();
        const s = g ? await g.catch(() => null) : null;
        if (s) {
          return s;
        }
      }
      return fetchSummary(u);
    },
    [o],
    {
      enabled: !a || o > 0,
      keepPrevious: true,
    },
  );
  const h = m.data ?? a;
  const error = m.error;
  const disabled = !h && m.loading;
  const C = !!(h && m.loading);
  const F = useQuery((u) => fetchHistory(u), [o], {
    enabled: !!h,
    keepPrevious: true,
  });
  const x = useCallback(() => {
    l((u) => u + 1);
  }, []);
  const onNodeRenewed = useCallback(
    (u, expire_time) => {
      invalidatePageData("/admin/billing-report");
      invalidatePageData("/admin/servers");
      m.setData((s) => {
        const v = s ?? a;
        if (v) {
          return {
            ...v,
            nodes: (v.nodes || []).map((T) => {
              if (T.sid === u) {
                return {
                  ...T,
                  expire_time,
                };
              }
              return T;
            }),
          };
        }
        return s;
      });
      m.reload();
    },
    [a, m.reload, m.setData],
  );
  useEffect(() => {
    const u = (g) => {
      const s = g.detail?.tools;
      if (Array.isArray(s) && s.some((v) => /^(server_|servers_|merchant_)/.test(v))) {
        x();
      }
    };
    window.addEventListener("nodelux:data-changed", u);
    return () => window.removeEventListener("nodelux:data-changed", u);
  }, [x]);
  const b = useMemo(() => {
    if (h) {
      return computeNodes({
        nodes: h.nodes || [],
        groups: h.groups || [],
        rates: h.fx_rates || {},
        quality: h.quality || null,
        nowSec: h.generated_at,
      });
    }
    return null;
  }, [h]);
  const y = disabled && !b;
  const k = useEmerge(y);
  const M = useMemo(() => {
    if (b) {
      return splitSpentNodes(b);
    }
    return {
      spent: [],
      forecast: [],
      history: [],
    };
  }, [b]);
  const p = useMemo(() => {
    if (b) {
      return buildOverview(b, b.nowSec);
    }
    return null;
  }, [b]);
  const f = useMemo(() => {
    if (b) {
      return dataQuality(b);
    }
    return null;
  }, [b]);
  const S = useMemo(() => {
    if (b && M.history.length > 0) {
      return buildHistory(b, i.historyRange, b.nowSec);
    }
    return null;
  }, [b, M.history.length, i.historyRange]);
  const U = useMemo(() => {
    if (S) {
      return historyChartOption(S.labels, S.values);
    }
    return null;
  }, [S]);
  const q = useMemo(() => rankNodes(M.spent), [M.spent]);
  const A = useMemo(() => buildStructure(q.items, i.structureDimension), [q, i.structureDimension]);
  const $ = q.total;
  const note = C ? "updating" : error && h ? "failed" : null;
  const W = S?.values.length ? S.values[S.values.length - 1] : null;
  const ne = A.slice(0, 6);
  const Q = A.slice(6);
  const K = Q.reduce((acc, item) => acc + item.value, 0);
  const deletedHistoryError = F.error ? readErrorMessage(F.error, "已删除节点历史") : "";
  const re = (statusFilter) => {
    if (statusFilter) {
      c({
        statusFilter,
      });
    }
    document.getElementById("billing-node-workspace")?.scrollIntoView?.({
      behavior: "smooth",
      block: "start",
    });
  };
  const ae = (key, regionCode) => {
    d((s) => ({
      ...s,
      structureFilter:
        s.structureFilter?.dimension === s.structureDimension && s.structureFilter.key === key
          ? null
          : {
              dimension: s.structureDimension,
              key,
              regionCode,
            },
    }));
  };
  return (
    <div className="admin-entry-stack br-page" data-admin-page-view="billing-report">
      <PageHeader
        title="账单报告"
        actions={
          <div className="flex items-center flex-wrap gap-2">
            <CB_3 note={note} subject="账单报告" failedText={r(error)} onRetry={x} />
            <Button size="sm" icon="refresh" loading={C} disabled={disabled} onClick={x}>
              刷新
            </Button>
          </div>
        }
      />
      {error && !b ? (
        <Card title="费用指标" icon="asset-value">
          <R
            error={error}
            fallbackTitle="账单报告读取失败"
            reason={readErrorMessage(error, "账单报告")}
            onRetry={() => void m.reload()}
            size="compact"
          />
        </Card>
      ) : y || (b && p && f) ? (
        <>
          <Card
            title="费用指标"
            icon="asset-value"
            actions={
              y ? (
                <span className="ds-skel-inline br-meta-skel" aria-hidden="true" />
              ) : p ? (
                <span className={`text-xs text-theme-secondary tabular-nums${k ? " ds-value-emerge" : ""}`}>
                  {"统一折算 CNY · 更新于 "}
                  {p.updatedAtText}
                  {" · 非正式参考"}
                </span>
              ) : null
            }
          >
            <div
              className="admin-stat-grid"
              data-billing-loading={y ? "true" : undefined}
              aria-busy={y || undefined}
            >
              <StatCard
                surface="tile"
                loading={y}
                reserveMeta
                label="每月平均（CNY）"
                icon="asset-value"
                tone="accent"
                value={p ? formatCny(p.monthlyTotal) : undefined}
                meta={
                  p
                    ? `${p.spentCount} 个节点${p.noRateCount > 0 ? ` · ${p.noRateCount} 个没有汇率，没算进来` : ""}`
                    : undefined
                }
              />
              <StatCard
                surface="tile"
                loading={y}
                reserveMeta
                label="一年花费（CNY）"
                icon="calendar-dollar"
                value={p ? formatCny(p.monthlyTotal * 12) : undefined}
                meta={
                  p
                    ? `每月平均 × 12${p.oneTimeTotal > 0 ? ` · 另有一次性付款 ${formatCny(p.oneTimeTotal)}` : ""}`
                    : undefined
                }
              />
              <StatCard
                surface="tile"
                loading={y}
                reserveMeta
                label="30 天续费预计（CNY）"
                icon="calendar"
                tone={p && p.due30dCount > 0 ? "warning" : "neutral"}
                value={p ? formatCny(p.forecast30d) : undefined}
                meta={p ? `${p.due30dCount} 台要续费` : undefined}
              />
              <StatCard
                surface="tile"
                loading={y}
                reserveMeta
                label="最高花费节点"
                icon="trophy"
                value={p ? (p.highestNode ? p.highestNode.name : "—") : undefined}
                meta={
                  p
                    ? p.highestNode
                      ? `${p.highestNode.monthly ? "每月平均" : "一次付"} ${formatCny(p.highestNode.cost)} · 占比 ${formatAmount(p.highestNode.sharePct)}%`
                      : "暂无可用费用记录"
                    : undefined
                }
              />
            </div>
            <section
              className="br-quality-bar mt-3.5 pt-3 border-t border-theme-light flex items-center justify-between flex-wrap gap-x-4 gap-y-2.5"
              aria-label="数据完整度"
              aria-busy={y || undefined}
            >
              {y ? (
                <>
                  <div className="flex items-center flex-wrap gap-x-4 gap-y-2 text-xs text-theme-secondary">
                    <span className="text-theme-tertiary font-semibold">数据完整度</span>
                    <span
                      className="ds-skel-inline br-quality-skel br-quality-skel--a"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                    <span
                      className="ds-skel-inline br-quality-skel br-quality-skel--b"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                    <span
                      className="ds-skel-inline br-quality-skel br-quality-skel--c"
                      data-shape="pill"
                      aria-hidden="true"
                    />
                  </div>
                  <span
                    className="ds-skel-inline br-quality-summary-skel"
                    data-shape="pill"
                    aria-hidden="true"
                  />
                </>
              ) : f ? (
                <>
                  <div
                    className={`flex items-center flex-wrap gap-x-4 gap-y-2 text-xs text-theme-secondary${k ? " ds-value-emerge" : ""}`}
                  >
                    <span className="text-theme-tertiary font-semibold">数据完整度</span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="admin-dot" data-tone="success" aria-hidden="true" />
                      <strong className="text-theme-main tabular-nums">{f.spentNodes}</strong>
                      <span>纳入统计</span>
                    </span>
                    {f.noRate > 0 ? (
                      <span
                        className="inline-flex items-center gap-1.5"
                        data-tooltip={`没有汇率，折算不出人民币，上面的金额都没算：${f.rateSample}`}
                      >
                        <span className="admin-dot" data-tone="warning" aria-hidden="true" />
                        <strong className="text-theme-main tabular-nums">{f.noRate}</strong>
                        <span>没有汇率</span>
                      </span>
                    ) : null}
                    <span
                      className="inline-flex items-center gap-1.5"
                      data-tooltip={f.expireSample ? `缺到期时间：${f.expireSample}` : undefined}
                    >
                      <span className="admin-dot" data-tone="warning" aria-hidden="true" />
                      <strong className="text-theme-main tabular-nums">{f.missingExpire}</strong>
                      <span>缺到期时间</span>
                    </span>
                    <span
                      className="inline-flex items-center gap-1.5"
                      data-tooltip={f.startSample ? `缺账单开始日：${f.startSample}` : undefined}
                    >
                      <span className="admin-dot" data-tone="warning" aria-hidden="true" />
                      <strong className="text-theme-main tabular-nums">{f.missingStart}</strong>
                      <span>缺账单开始日</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="admin-dot" aria-hidden="true" />
                      <strong className="text-theme-main tabular-nums">{f.missingForecast}</strong>
                      <span>未纳入预测</span>
                    </span>
                  </div>
                  <div className={`flex items-center flex-wrap gap-2${k ? " ds-value-emerge" : ""}`}>
                    <span className="text-xs text-theme-secondary tabular-nums">{f.gapSummary}</span>
                    {f.hasGaps ? (
                      <Button size="sm" variant="ghost" onClick={() => re()}>
                        核对明细
                      </Button>
                    ) : null}
                  </div>
                </>
              ) : null}
            </section>
          </Card>
          {y ? (
            <div className="br-analysis-grid" data-billing-loading="true" aria-busy="true">
              <Card
                title="历史费用趋势"
                icon="chart-line"
                actions={
                  <span
                    className="ds-skel-inline br-chart-action-skel"
                    data-shape="control"
                    aria-hidden="true"
                  />
                }
              >
                <div className="br-chart-box" aria-hidden="true">
                  <div className="br-chart-grid">
                    <span className="br-chart-gridline" />
                    <span className="br-chart-gridline" />
                    <span className="br-chart-gridline" />
                    <span className="br-chart-gridline" />
                  </div>
                  <div className="br-chart-bars">
                    {SKELETON_BAR_HEIGHTS.map((u, g) => (
                      <span
                        className="ds-skel-inline br-chart-bar-skel"
                        style={{
                          height: `${u}%`,
                        }}
                        key={g}
                      />
                    ))}
                  </div>
                </div>
              </Card>
              <Card
                title="Top 5 节点每月平均"
                icon="chart-bar"
                actions={<span className="text-xs text-theme-secondary">占比</span>}
              >
                <div className="flex flex-col gap-2" aria-hidden="true">
                  {SKELETON_RANK_ROWS.map((u) => (
                    <div className="surface-tile br-top5-skel-row" key={u.num}>
                      <span className="text-11 font-semibold text-theme-tertiary tabular-nums">{u.num}</span>
                      <span className="flex flex-col min-w-0">
                        <span
                          className="ds-skel-inline br-top5-name-skel"
                          style={{
                            width: u.name,
                          }}
                        />
                        <span
                          className="ds-skel-inline br-top5-sub-skel"
                          style={{
                            width: u.sub,
                          }}
                        />
                      </span>
                      <span className="flex flex-col items-end">
                        <span className="ds-skel-inline br-top5-cost-skel" />
                        <span className="ds-skel-inline br-top5-pct-skel" />
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          ) : b && p && f ? (
            <>
              {p.overdue.length > 0 || p.upcoming.length > 0 ? (
                <Banner
                  tone={p.riskTone === "danger" ? "danger" : "warning"}
                  className={k ? "ds-value-emerge" : undefined}
                  actions={
                    <Button size="sm" onClick={() => re("risk")}>
                      查看明细
                    </Button>
                  }
                >
                  <div className="flex items-center flex-wrap gap-2">
                    <strong className="text-13 font-semibold text-theme-main">{p.riskMessage}</strong>
                    <Badge tone="danger">
                      {"已过期 · "}
                      {p.overdue.length}
                    </Badge>
                    <Badge tone="warning">
                      {"30 天内到期 · "}
                      {p.upcoming.length}
                    </Badge>
                  </div>
                </Banner>
              ) : null}
              {U || q.items.length > 0 ? (
                <div className={`br-analysis-grid${k ? " ds-value-emerge" : ""}`}>
                  {U ? (
                    <Card
                      title="历史费用趋势"
                      icon="chart-line"
                      actions={
                        <div className="flex items-center flex-wrap gap-2">
                          <span
                            className="inline-flex items-center cursor-default"
                            data-tooltip="仅统计已配置账单开始日的节点"
                            role="img"
                            aria-label="仅统计已配置账单开始日的节点"
                          >
                            <I_1 name="info" size="xs" tone="muted" />
                          </span>
                          <strong className="text-sm font-semibold text-theme-main tabular-nums">
                            {W == null ? "—" : formatCny(W)}
                          </strong>
                          <GlideSegmented ariaLabel="历史时间窗" activeValue={i.historyRange}>
                            {HISTORY_RANGES.map((u) => (
                              <button
                                type="button"
                                data-history-range={u.value}
                                aria-pressed={i.historyRange === u.value}
                                onClick={() =>
                                  c({
                                    historyRange: u.value,
                                  })
                                }
                                key={u.value}
                              >
                                {u.label}
                              </button>
                            ))}
                          </GlideSegmented>
                        </div>
                      }
                    >
                      <C_1 active build={U} className="br-chart-box" label="历史费用趋势" />
                    </Card>
                  ) : null}
                  {q.items.length > 0 ? (
                    <Card
                      title={q.monthly ? "Top 5 节点每月平均" : "Top 5 节点费用"}
                      icon="chart-bar"
                      actions={<span className="text-xs text-theme-secondary">占比</span>}
                    >
                      <div className="flex flex-col gap-2">
                        {q.items.slice(0, 5).map(({ node, cost }, s) => {
                          const v = q.total > 0 ? (cost / q.total) * 100 : 0;
                          return (
                            <a
                              href={`/stats/${encodeURIComponent(node.sid)}`}
                              className="surface-tile hover:bg-theme-hover grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2.5 px-2.5 py-2 text-theme-main no-underline transition-colors"
                              key={node.sid}
                            >
                              <span className="text-11 font-semibold text-theme-tertiary tabular-nums">
                                {String(s + 1).padStart(2, "0")}
                              </span>
                              <span className="flex flex-col min-w-0">
                                <strong className="text-13 font-semibold truncate">
                                  {node.name || node.sid}
                                </strong>
                                <span className="text-11 text-theme-secondary truncate">
                                  {node.groupName || "默认分组"}
                                </span>
                              </span>
                              <span className="flex flex-col items-end tabular-nums">
                                <strong className="text-13 font-semibold">{formatCny(cost)}</strong>
                                <span className="text-11 text-theme-secondary">{formatAmount(v)}%</span>
                              </span>
                            </a>
                          );
                        })}
                      </div>
                    </Card>
                  ) : null}
                </div>
              ) : null}
              <MerchantSpendCard merchants={h?.merchants || []} />
              {$ > 0 ? (
                <Card
                  title="成本结构"
                  icon="chart-pie"
                  actions={
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="text-xs text-theme-secondary">
                        {q.monthly ? "按每月平均" : "按付的钱"}
                      </span>
                      <GlideSegmented
                        ariaLabel="成本结构维度"
                        role="tablist"
                        activeValue={i.structureDimension}
                      >
                        {STRUCTURE_DIMENSIONS.map((u) => (
                          <button
                            type="button"
                            role="tab"
                            data-structure-tab={u.value}
                            aria-selected={i.structureDimension === u.value}
                            onClick={() =>
                              c({
                                structureDimension: u.value,
                                structureFilter: null,
                              })
                            }
                            key={u.value}
                          >
                            {u.label}
                          </button>
                        ))}
                      </GlideSegmented>
                    </div>
                  }
                >
                  <div className={`flex flex-col gap-2${k ? " ds-value-emerge" : ""}`}>
                    {ne.map((u) => {
                      const g = $ > 0 ? (u.value / $) * 100 : 0;
                      const s =
                        i.structureFilter?.dimension === i.structureDimension &&
                        i.structureFilter.key === u.key;
                      return (
                        <button
                          type="button"
                          className="br-structure-row"
                          data-active={s ? "true" : undefined}
                          aria-pressed={s}
                          onClick={() => ae(u.key, u.regionCode)}
                          key={u.key}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0 text-13 font-medium">
                            {i.structureDimension === "region" && u.regionCode ? (
                              <CountryFlag code={u.regionCode} size="xs" />
                            ) : null}
                            <span className="min-w-0 truncate">{u.key}</span>
                          </span>
                          <div className="br-structure-bar">
                            <span className="br-structure-fill" style={barWidthStyle(g)} />
                          </div>
                          <span className="text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                            {formatCny(u.value)}
                          </span>
                          <span className="text-right text-xs text-theme-secondary tabular-nums whitespace-nowrap">
                            {formatAmount(g)}%
                          </span>
                        </button>
                      );
                    })}
                    {K > 0 ? (
                      <div className="br-structure-row br-structure-row-muted">
                        <span className="inline-flex items-center gap-1.5 min-w-0 text-13 font-medium">
                          {"其他 "}
                          {Q.length}
                          {" 项"}
                        </span>
                        <div className="br-structure-bar">
                          <span className="br-structure-fill" style={barWidthStyle((K / $) * 100)} />
                        </div>
                        <span className="text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                          {formatCny(K)}
                        </span>
                        <span className="text-right text-xs text-theme-secondary tabular-nums whitespace-nowrap">
                          {formatAmount((K / $) * 100)}%
                        </span>
                      </div>
                    ) : null}
                  </div>
                </Card>
              ) : null}
              <NodeBillingTable
                spentNodes={M.spent}
                nowSec={b.nowSec}
                statusFilter={i.statusFilter}
                onStatusFilterChange={(statusFilter) =>
                  c({
                    statusFilter,
                  })
                }
                sortKey={i.sortKey}
                sortDir={i.sortDir}
                onSortChange={(sortKey, sortDir) =>
                  c({
                    sortKey,
                    sortDir,
                  })
                }
                structureFilter={i.structureFilter}
                onClearStructureFilter={() =>
                  c({
                    structureFilter: null,
                  })
                }
                deletedHistory={F.data ?? []}
                deletedHistoryPending={F.loading}
                deletedHistoryError={deletedHistoryError}
                onRefreshDeletedHistory={F.reload}
                onNodeRenewed={onNodeRenewed}
              />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
export function prefetch() {
  return fetchSummary().catch(() => null);
}
export { BillingReportPage as default };
