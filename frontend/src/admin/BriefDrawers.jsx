import { useState, useEffect, useMemo, useCallback, Fragment } from "react";
import { LazyChart as C, ChartTooltip as CA } from "../app/chart-base";
import { toast as n } from "../app/ui-core";
import { Icon as I } from "../app/Icon";
import { StateView as S_1, StateLines as CA_1 } from "../app/State";
import "../app/http";
import "../app/format";
import { MoneyFormat as M } from "../app/shared-utils";
import {
  useAsyncAction,
  useQuery,
  readErrorMessage,
  Badge,
  Button,
  FormDrawerFooter,
  Drawer,
} from "./admin-core";
import "./admin";
import "./admin-router";
import {
  getFailedDeliveries,
  getIdleNodes,
  getDiskForecast,
  expiringWithin30d,
  channelLabel,
  sortDiskForecast,
  usedPercent,
  nodeCountLabel,
  formatFeeTotal,
  dateOrUnknown,
  timeOrUnknown,
  LinkButton,
  dayLabel,
  formatSlashDate,
  monthlyCostLabel,
  parseFilterToken,
  reportFreshnessText,
  serverListQuery,
  gapLabel,
  formatChineseDate,
  addIdleIgnore,
  restoreIdleCheck,
} from "./dashboard";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const limit = 20;
const SERIES_COLORS = [
  "--chart-line-1",
  "--chart-line-2",
  "--chart-line-3",
  "--chart-line-5",
  "--chart-line-6",
  "--chart-line-7",
  "--chart-line-9",
  "--chart-line-10",
];
function barChartOption(r, x, { horizontal = false, max, tipRowName } = {}) {
  return (M) => {
    const color = M.color("--chart-text-secondary");
    const h = horizontal ? r.slice().reverse() : r;
    const f = {
      type: "value",
      ...(horizontal
        ? {
            min: 0,
            ...(max !== undefined
              ? {
                  max,
                }
              : {}),
          }
        : {
            minInterval: 1,
          }),
      axisLine: {
        show: false,
      },
      axisTick: {
        show: false,
      },
      axisLabel: {
        color,
        fontSize: 11,
        ...(horizontal
          ? {
              formatter: `{value}${x}`,
            }
          : {}),
      },
      splitLine: {
        lineStyle: {
          color: M.color("--chart-split-line"),
        },
      },
    };
    const _ = {
      type: "category",
      data: h.map((m) => m.label),
      axisLine: horizontal
        ? {
            show: false,
          }
        : {
            lineStyle: {
              color: M.color("--chart-axis-line"),
            },
          },
      axisTick: {
        show: false,
      },
      axisLabel: {
        color,
        fontSize: 11,
        ...(horizontal
          ? {
              width: 140,
              overflow: "truncate",
            }
          : {}),
      },
    };
    return {
      option: {
        backgroundColor: "transparent",
        legend: {
          show: false,
        },
        animation: !M.reducedMotion,
        animationDuration: 240,
        grid: horizontal
          ? {
              top: 8,
              right: 44,
              bottom: 8,
              left: 8,
              containLabel: true,
            }
          : {
              top: 18,
              right: 12,
              bottom: 26,
              left: 36,
              containLabel: false,
            },
        xAxis: horizontal ? f : _,
        yAxis: horizontal ? _ : f,
        series: [
          {
            name: horizontal ? "数值" : "数量",
            type: "bar",
            barMaxWidth: horizontal ? 16 : 32,
            data: h.map((m, d) => {
              const A = horizontal ? h.length - 1 - d : d;
              const s =
                horizontal && max === 100
                  ? m.value >= 90
                    ? "--error-color"
                    : m.value >= 75
                      ? "--warning-color"
                      : "--accent-color"
                  : SERIES_COLORS[A % SERIES_COLORS.length];
              return {
                value: m.value,
                itemStyle: {
                  color: M.color(s),
                  borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0],
                },
              };
            }),
            label: {
              show: true,
              position: horizontal ? "right" : "top",
              color,
              fontSize: 11,
              formatter: `{c}${x}`,
            },
          },
        ],
      },
      ...(tipRowName
        ? {
            tip: (m) => {
              if (r[m]) {
                return (
                  <CA
                    title={r[m].label}
                    rows={[
                      {
                        name: tipRowName,
                        value: `${r[m].value}${x}`,
                        token: SERIES_COLORS[m % SERIES_COLORS.length],
                      },
                    ]}
                  />
                );
              }
              return null;
            },
          }
        : {}),
    };
  };
}
const className = "text-xs font-semibold text-theme-main tabular-nums whitespace-nowrap";
function LinkRow(r) {
  const className_1 =
    "surface-tile flex items-center justify-between gap-3 px-3 py-2.5 no-underline text-inherit transition-colors";
  const w = r.trailingLinkVal ? (
    <div className="flex items-center gap-1.5 shrink-0">
      <span className={className}>{r.trailingLinkVal}</span>
      <I name="arrow-up-right" size="sm" tone="muted" />
    </div>
  ) : (
    r.trailing
  );
  const children = (
    <>
      <div className="flex-1 min-w-0 flex flex-col gap-0.5">
        {r.headRight ? (
          <div className="flex items-center justify-between gap-2">
            {r.titleHref ? (
              <a className="text-link text-13 font-semibold truncate" href={r.titleHref}>
                {r.title}
              </a>
            ) : (
              <span className="text-13 font-semibold text-theme-main truncate">{r.title}</span>
            )}
            {r.headRight}
          </div>
        ) : (
          <div className="text-13 font-semibold text-theme-main truncate">{r.title}</div>
        )}
        {r.meta ? <div className="text-xs text-theme-secondary leading-snug">{r.meta}</div> : null}
        {r.note ? <div className="text-11 text-theme-tertiary leading-snug">{r.note}</div> : null}
      </div>
      {w}
    </>
  );
  if (r.href) {
    return (
      <a className={`${className_1} hover:bg-theme-hover`} href={r.href} key={r.key}>
        {children}
      </a>
    );
  }
  return (
    <div className={className_1} key={r.key}>
      {children}
    </div>
  );
}
export function BriefDrawers({
  active,
  onClose,
  cost,
  deliveryStats,
  deliveries,
  deliveriesSince,
  idle,
  disk,
  versions,
  latestVersion,
  onIdleMutated,
}) {
  const [d, A] = useState({
    limit,
    extra: [],
    page: 1,
    hasMore: false,
  });
  const [s, I] = useState(null);
  const [P, O] = useState(false);
  const [G, Q] = useState(null);
  const E = useAsyncAction();
  const D = active ? (active.kind === "renewal-day" ? `renewal:${active.day.date}` : active.kind) : "";
  useEffect(() => {
    I(null);
    const hasMore =
      active?.kind === "deliveries"
        ? Array.isArray(deliveries.data) && deliveries.data.length === limit
        : active?.kind === "idle"
          ? !!idle.data?.hasMore
          : active?.kind === "disk"
            ? !!disk.data?.hasMore
            : false;
    A({
      limit,
      extra: [],
      page: 1,
      hasMore,
    });
    O(false);
  }, [D, active?.kind, deliveries.data, idle.data, disk.data]);
  const y = useQuery(
    async (t) => {
      if (!s) {
        return null;
      }
      if (s.kind === "deliveries") {
        const items = await getFailedDeliveries(deliveriesSince, s.offset, limit, t);
        return {
          req: s,
          items,
          hasMore: Array.isArray(items) && items.length === limit,
        };
      }
      if (s.kind === "idle") {
        const a = await getIdleNodes(s.page, limit, t);
        return {
          req: s,
          items: a.items || [],
          hasMore: a.hasMore === true,
        };
      }
      const e = await getDiskForecast(s.page, limit, t);
      return {
        req: s,
        items: e.items || [],
        hasMore: e.hasMore === true,
      };
    },
    [s],
    {
      enabled: !!s,
    },
  );
  useEffect(() => {
    if (!(!s || y.loading)) {
      if (y.data && y.data.req === s && s.key === D) {
        const { items, hasMore, req } = y.data;
        A((l) => ({
          ...l,
          extra: [...l.extra, ...items],
          page: req.page,
          hasMore,
        }));
        I(null);
      } else {
        if (y.error) {
          n(readErrorMessage(y.error, s.label), "error");
          I(null);
        }
      }
    }
  }, [s, y.loading, y.data, y.error, D]);
  const W = Math.floor(Date.now() / 1000);
  const H = useMemo(() => {
    if (cost.data) {
      return expiringWithin30d(cost.data.nodes, W);
    }
    return [];
  }, [cost.data, W]);
  const le = useMemo(() => {
    const t = (deliveryStats.data?.totalsByChannelStatus || [])
      .filter((e) => e?.status === "failed")
      .map((e) => ({
        label: channelLabel(e.channel),
        value: Math.max(0, Number(e.count) || 0),
      }))
      .sort((e, a) => a.value - e.value);
    if (t.length > 0) {
      return barChartOption(t, " 次", {
        tipRowName: "失败次数",
      });
    }
    return null;
  }, [deliveryStats.data]);
  const Z = useMemo(
    () => [...(deliveries.data || []), ...(active?.kind === "deliveries" ? d.extra : [])],
    [active?.kind, deliveries.data, d.extra],
  );
  const se = useMemo(
    () => [...(idle.data?.items || []), ...(active?.kind === "idle" ? d.extra : [])],
    [active?.kind, idle.data, d.extra],
  );
  const q = useMemo(
    () => sortDiskForecast([...(disk.data?.items || []), ...(active?.kind === "disk" ? d.extra : [])]),
    [active?.kind, disk.data, d.extra],
  );
  const S = useMemo(
    () =>
      q
        .map((t) => ({
          label: nodeCountLabel(t),
          value: usedPercent(t),
        }))
        .filter((t) => t.value !== null)
        .sort((t, e) => e.value - t.value)
        .slice(0, 8)
        .map((t) => ({
          label: t.label,
          value: Math.round(t.value),
        })),
    [q],
  );
  const de = useMemo(() => {
    if (S.length > 0) {
      return barChartOption(S, "%", {
        horizontal: true,
        max: 100,
      });
    }
    return null;
  }, [S]);
  const ce = useMemo(() => {
    const t = (versions.data?.buckets || []).map((a) => ({
      label: a.version || "未知版本",
      value: Math.max(0, Number(a.count) || 0),
    }));
    const e = Math.max(0, Number(versions.data?.unknownCount) || 0);
    if (e > 0) {
      t.push({
        label: "未知版本",
        value: e,
      });
    }
    if (t.length > 0) {
      return barChartOption(t, " 台", {
        horizontal: true,
      });
    }
    return null;
  }, [versions.data]);
  const V = (kind, label, offset = 0) => {
    if (!s) {
      I({
        key: D,
        kind,
        page: d.page + 1,
        offset,
        label,
      });
    }
  };
  const J = useCallback(
    async (t, e, a) => {
      if (!E.busy) {
        Q(t);
        try {
          await E.run(
            async () => {
              if (e === "ignore") {
                await addIdleIgnore(t);
              } else {
                await restoreIdleCheck(t);
              }
              await onIdleMutated();
            },
            {
              action: e === "ignore" ? "忽略闲置节点" : "恢复闲置检测",
              method: e === "ignore" ? "POST" : "DELETE",
              successMessage:
                e === "ignore" ? `已忽略 ${a || t}，不再计入疑似闲置` : `已恢复 ${a || t} 的闲置检测`,
            },
          );
        } finally {
          Q(null);
        }
      }
    },
    [E, onIdleMutated],
  );
  if (!active) {
    return null;
  }
  const disabled = !!s;
  let i;
  if (active.kind === "expirations") {
    const t = H.length - d.limit;
    i = {
      title: "节点到期",
      description: "未来 30 天到期节点 · 按原计费周期展示",
      footerHref: "/admin/billing-report",
      footerLabel: "查看账单报告",
      loadMore:
        t > 0
          ? {
              label: `加载更多（剩余 ${t} 条）`,
              onClick: () =>
                A((e) => ({
                  ...e,
                  limit: e.limit + limit,
                })),
            }
          : undefined,
      loading: cost.loading,
      error: cost.error ? ["节点到期读取失败", cost.error, cost.reload] : undefined,
      intro: `到期金额按各节点原始计费周期展示，不折算为月费用。共 ${H.length} 台节点将在 30 天内到期。`,
      empty: ["30 天内无节点到期", "暂无临近到期的节点"],
      rows: H.slice(0, d.limit).map((e) => {
        const a = formatFeeTotal(e, cost.data?.currency);
        return {
          key: e.sid,
          href: e.sid ? `/admin/servers/${encodeURIComponent(e.sid)}/?from=dashboard#billing` : undefined,
          title: e.name || e.sid || "节点",
          meta: a ? `周期费用 ${a}` : "未设置周期费用",
          trailingLinkVal: dateOrUnknown(e.expireTime),
        };
      }),
    };
  } else if (active.kind === "deliveries") {
    const t = (deliveryStats.data?.totalsByStatus || []).find((e) => e.status === "failed")?.count ?? 0;
    const noChannel = deliveryStats.data?.channelReady === false;
    const unsent = Math.max(0, Number(deliveryStats.data?.unsentEvents) || 0);
    i = {
      title: "告警投递",
      description: "最近 24 小时失败记录与渠道分布",
      footerHref: noChannel
        ? "/admin/notification"
        : t > 0 || !unsent
          ? "/admin/notification?view=failed#events"
          : "/admin/notification#events",
      footerLabel: noChannel ? "去配置通知渠道" : "查看投递记录",
      loadMore: d.hasMore
        ? {
            label: disabled ? "读取更多…" : "加载更多",
            disabled,
            onClick: () => V("deliveries", "更多投递记录", Z.length),
          }
        : undefined,
      loading: deliveryStats.loading && deliveries.loading,
      intro: deliveryStats.error
        ? `通知投递统计读取失败：${deliveryStats.error}`
        : `最近 24 小时共记录 ${t} 次失败投递${unsent > 0 ? `，另有 ${unsent} 条因为当时没有可用的通知渠道没有发出去` : ""}。${noChannel ? "现在没有可用的通知渠道，请到通知管理配好并启用一个。" : ""}`,
      chart: {
        title: "失败渠道分布",
        sub: "最近 24 小时",
        builder: le,
        variant: "bar",
        label: "最近 24 小时告警投递失败渠道分布",
      },
      listError: deliveries.error ? ["通知投递明细读取失败", deliveries.error, deliveries.reload] : undefined,
      empty: noChannel
        ? ["没有可用的通知渠道", "告警发不出去，请到通知管理配好并启用一个渠道"]
        : unsent > 0
          ? [`${unsent} 条通知没有发出去`, "当时没有可用的通知渠道，原因见通知记录"]
          : ["24 小时内无投递失败", "通知渠道投递正常"],
      rows: Z.map((e, a) => ({
        key: String(e.id ?? a),
        title: e.event_title || e.event_source || "通知事件",
        meta: `${timeOrUnknown(e.created_at)} · ${channelLabel(e.channel)}${e.recipient_display ? ` · ${e.recipient_display}` : ""}`,
        note: e.reason_text || e.reason_code || "未记录失败原因",
        trailing: <Badge tone="danger">失败</Badge>,
      })),
    };
  } else if (active.kind === "idle") {
    const t = Math.max(0, Number(idle.data?.insufficientCount) || 0);
    const e = idle.data?.ignored || [];
    i = {
      title: "疑似闲置",
      description: "近 30 天持续双低负载节点 · 支持忽略与恢复",
      footerHref: "/admin/servers",
      footerLabel: "前往节点管理",
      loadMore: d.hasMore
        ? {
            label: disabled ? "读取更多…" : "加载更多",
            disabled,
            onClick: () => V("idle", "更多闲置节点"),
          }
        : undefined,
      loading: idle.loading,
      error: idle.error ? ["闲置节点读取失败", idle.error, idle.reload] : undefined,
      intro: `判定条件：有效数据至少 21 天，平均 CPU 不高于 10%，日均流量不高于 10 GiB。${t > 0 ? ` 另有 ${t} 台数据不足。` : ""}`,
      introAction:
        e.length > 0 ? (
          <Button size="sm" aria-pressed={P} onClick={() => O((a) => !a)}>
            {P ? "隐藏已忽略" : `已忽略 (${e.length})`}
          </Button>
        ) : undefined,
      beforeList:
        P && e.length > 0 ? (
          <div className="p-2.5 rounded-lg border border-dashed border-theme-light flex flex-col gap-2">
            <div className="text-xs font-semibold text-theme-secondary">已忽略节点（不计入疑似闲置）</div>
            {e.map((a) =>
              LinkRow({
                key: a.sid,
                title: a.name || a.sid,
                meta: `SID: ${a.sid}`,
                trailing: (
                  <Button
                    size="sm"
                    icon="reset"
                    disabled={G === a.sid}
                    data-idle-restore={a.sid}
                    onClick={() => void J(a.sid, "restore", a.name)}
                  >
                    恢复
                  </Button>
                ),
              }),
            )}
          </div>
        ) : undefined,
      empty: ["未发现持续低负载节点", "现有有效数据中没有节点同时满足闲置条件"],
      rows: se.map((a) => {
        const l = String(a.sid || "").trim();
        const g = (v) => {
          if (Number.isFinite(Number(v))) {
            return `${Number(v).toFixed(1)}%`;
          }
          return "—";
        };
        const p = Number.isFinite(Number(a.coverageDays))
          ? `${Math.floor(Number(a.coverageDays))}/30 天`
          : "—";
        const k = a.renewalAdvice?.label ? String(a.renewalAdvice.label).trim() : "";
        return {
          key: l,
          title: a.name || l || "节点",
          titleHref: `/stats/${encodeURIComponent(l)}/`,
          headRight: <span className={className}>{monthlyCostLabel(a)}</span>,
          meta: `CPU ${g(a.avgCpu30d)} · ${dayLabel(a.avgTrafficBytesPerDay, a.unitBase)} · 覆盖 ${p} · 到期 ${formatSlashDate(a.expireTime) || "—"}${k ? ` · ${k}` : ""}`,
          note: `内存 ${g(a.avgMem30d)}（仅展示，不参与闲置判定）`,
          trailing: (
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="sm"
                variant="ghost"
                disabled={G === l}
                data-idle-ignore={l}
                onClick={() => void J(l, "ignore", a.name)}
              >
                忽略
              </Button>
              <LinkButton href={`/admin/servers/${encodeURIComponent(l)}/?from=dashboard`}>管理</LinkButton>
            </div>
          ),
        };
      }),
    };
  } else if (active.kind === "disk") {
    i = {
      title: "硬盘容量",
      description: "每个挂载点独立预测 · 使用率与预计写满天数",
      footerHref: "/admin/servers",
      footerLabel: "前往节点管理",
      loadMore: d.hasMore
        ? {
            label: disabled ? "读取更多…" : "加载更多",
            disabled,
            onClick: () => V("disk", "更多硬盘预测"),
          }
        : undefined,
      loading: disk.loading,
      error: disk.error ? ["硬盘预测读取失败", disk.error, disk.reload] : undefined,
      intro: "预测至少需要 6 个采样点、覆盖 48 小时；超过 48 小时未更新的数据不显示倒计时。",
      chart: {
        title: "当前使用率",
        sub: S.length < 8 ? "按使用率排序" : "使用率最高的 8 个挂载点",
        builder: de,
        variant: "hbar",
        label: "硬盘挂载点当前使用率",
      },
      empty: ["正在积累硬盘数据", "达到采样门槛后才会生成容量预测"],
      rows: q.map((t, e) => {
        const a = String(t.sid || "").trim();
        const l = usedPercent(t);
        const g = l !== null ? `已用 ${Math.round(l)}%` : "";
        const p = Number(t.daysToFull);
        let k = ["积累中", "neutral"];
        let meta = "尚未满足预测条件";
        if (t.state === "forecast") {
          k = [
            Number.isFinite(p) ? `约 ${Math.max(0, Math.round(p))} 天` : "预测中",
            Number.isFinite(p) && p <= 14 ? "danger" : Number.isFinite(p) && p <= 30 ? "warning" : "neutral",
          ];
          const X = formatSlashDate(t.fullAt);
          meta = [g, X ? `预计 ${X}` : ""].filter(Boolean).join(" · ");
        } else {
          if (t.state === "stale") {
            k = ["数据过期", "warning"];
            meta = "超过 48 小时未更新";
          } else if (t.state === "healthy") {
            k = ["增长平稳", "success"];
            meta = g || "近期没有持续增长";
          } else if (Number.isFinite(Number(t.readyAfter?.currentPoints))) {
            const points = Math.max(0, Math.floor(Number(t.readyAfter.currentPoints)));
            const hours = Number(t.readyAfter.currentHours ?? NaN);
            if (points < 6) {
              meta = `已采样 ${points}/6 个点`;
            } else if (Number.isFinite(hours)) {
              meta = `已积累 ${Math.max(0, Math.floor(hours))}/48 小时`; // 点数够了也要攒满 48 小时才开始预测
            }
          }
        }
        return {
          key: `${a}:${t.mount || e}`,
          title: nodeCountLabel(t),
          titleHref: `/stats/${encodeURIComponent(a)}/`,
          headRight: <Badge tone={k[1]}>{k[0]}</Badge>,
          meta,
          trailing: (
            <LinkButton href={`/admin/servers/${encodeURIComponent(a)}/?from=dashboard`}>管理</LinkButton>
          ),
        };
      }),
    };
  } else if (active.kind === "versions") {
    const t = parseFilterToken(latestVersion);
    const e = Math.max(0, Number(versions.data?.unknownCount) || 0);
    const rows = (versions.data?.buckets || []).map((l) => {
      const filterKey = parseFilterToken(l.version).filterKey;
      return {
        key: l.version,
        href: filterKey
          ? serverListQuery({
              agentVersion: filterKey,
            })
          : serverListQuery(),
        title: l.version || "未知版本",
        meta: reportFreshnessText(l),
        trailingLinkVal: `${l.count} 台`,
      };
    });
    if (e > 0) {
      rows.push({
        key: "__unknown__",
        href: serverListQuery({
          agentVersion: "unknown",
        }),
        title: "未知版本",
        meta: "空版本或无法识别的 Agent 版本",
        trailingLinkVal: `${e} 台`,
      });
    }
    i = {
      title: "Agent 版本",
      description: "当前登记节点的最后已知版本分布",
      footerHref:
        t.kind === "semver"
          ? serverListQuery({
              outdatedTargetVersion: t.filterKey,
            })
          : serverListQuery(),
      footerLabel: t.kind === "semver" ? "查看落后节点" : "前往节点管理",
      loading: versions.loading,
      error: versions.error ? ["Agent 版本读取失败", versions.error, versions.reload] : undefined,
      intro:
        t.kind === "semver"
          ? `官方最新版 ${t.filterKey}；未知版本与 rolling 不计入落后数量。`
          : "未获取到官方最新版，暂不计算落后数量。统计为最后已知版本，非实时在线清单。",
      chart: {
        title: "版本分布",
        sub: "按当前登记节点数量",
        builder: ce,
        variant: "hbar",
        label: "Agent 版本节点数量分布",
      },
      empty: ["暂无 Agent 版本数据", "尚未收到可识别的 Agent 版本信息"],
      rows,
    };
  } else {
    const t = active.day;
    i = {
      title: formatChineseDate(t.date),
      description: `续费日历 · ${t.count || 0} 台 · ${t.reference_cny !== null ? "¥" : ""}${gapLabel(t.reference_cny, Number(t.missing_fx_count) > 0)}`,
      footerHref: "/admin/billing-report",
      footerLabel: "查看账单报告",
      empty: ["当日无续费事件", "这一天没有到期节点"],
      rows: (t.events || []).map((e, a) => {
        const l =
          e.amount_cny == null ? "缺汇率，未计入人民币合计" : M.formatReference(e.amount_cny, e.currency);
        const g = formatSlashDate(e.original_due_sec);
        const p = [l, e.overdue ? "今日待处理 · 过期" : "", e.overdue && g ? `原到期 ${g}` : ""].filter(Boolean);
        return {
          key: `${e.sid || e.name || a}-${a}`,
          title: e.name || "节点",
          headRight: <span className={className}>{M.formatMoney(e.amount, e.currency) || "—"}</span>,
          meta: `${e.merchant_name ? String(e.merchant_name) : "未设置商家"}${e.overdue ? " · 过期" : ""}`,
          note: p.length > 0 ? p.join(" · ") : undefined,
          trailing: e.admin_url ? (
            <LinkButton
              href={e.admin_url}
              target="_blank"
              rel="noopener noreferrer"
              trailingIcon="external-link"
            >
              打开商家后台
            </LinkButton>
          ) : undefined,
        };
      }),
    };
  }
  return (
    <Drawer
      open
      title={i.title}
      description={i.description}
      size="wide"
      onClose={onClose}
      footer={
        <FormDrawerFooter
          left={
            i.loadMore ? (
              <Button size="sm" disabled={i.loadMore.disabled} onClick={i.loadMore.onClick}>
                {i.loadMore.label}
              </Button>
            ) : undefined
          }
          extra={
            <LinkButton href={i.footerHref} trailingIcon="arrow-up-right">
              {i.footerLabel}
            </LinkButton>
          }
        />
      }
    >
      {i.loading ? (
        <CA_1 count={4} />
      ) : i.error ? (
        <S_1 kind="error" title={i.error[0]} reason={i.error[1]} onRetry={() => void i.error[2]()} size="compact" />
      ) : (
        <div className="admin-form-stack">
          {i.intro ? (
            <div className="flex items-start justify-between gap-2.5">
              <p className="m-0 text-xs text-theme-secondary">{i.intro}</p>
              {i.introAction}
            </div>
          ) : null}
          {i.chart?.builder ? (
            <div className="surface-tile p-3 flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2 text-xs font-semibold text-theme-main">
                <span>{i.chart.title}</span>
                <small className="text-11 font-normal text-theme-tertiary">{i.chart.sub}</small>
              </div>
              <C
                active
                build={i.chart.builder}
                className={`dash-drawer-chart dash-drawer-chart--${i.chart.variant}`}
                label={i.chart.label}
              />
            </div>
          ) : null}
          {i.beforeList}
          {i.listError ? (
            <S_1
              kind="error"
              title={i.listError[0]}
              reason={i.listError[1]}
              onRetry={() => void i.listError[2]()}
              size="compact"
            />
          ) : i.rows.length === 0 ? (
            <S_1 kind="empty" title={i.empty[0]} reason={i.empty[1]} size="compact" />
          ) : (
            <div className="flex flex-col gap-2">{i.rows.map(LinkRow)}</div>
          )}
        </div>
      )}
    </Drawer>
  );
}
