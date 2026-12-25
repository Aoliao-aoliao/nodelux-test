import { useRef, useState, useMemo, useEffect, useCallback } from "react";
import { useEmerge } from "./admin-router";
import { tooltip as t_1, Dialog as D } from "../app/ui-core";
import { Icon as I_1 } from "../app/Icon";
import { StateNote, staleText } from "../app/State";
import "../app/http";
import "../app/format";
import "../app/shared-utils";
import { useQuery, Card, Button, Badge } from "./admin-core";
import "./admin";
import {
  useInView,
  getTimelineLanes,
  formatMonthDay,
  formatMonthDayTime,
  OverviewPanel,
  Segmented,
  formatDurationDHM,
  formatDurationHMS,
  formatHourMinute,
  recoveryLabel,
  weekdayLabel,
} from "./dashboard";
import { BusinessTime as B_2 } from "../app/business-time";
import "../app/traffic-libs";
import "../app/shared-libs";
import "../app/runtime";
const HOUR_SEC = 3600;
const DAY_SEC = 24 * HOUR_SEC;
const thresholdSeconds = 3 * DAY_SEC;
const MIN_WINDOW_SEC = HOUR_SEC;
function toNumber(e, n) {
  const a = Number(e);
  if (Number.isFinite(a)) {
    return a;
  }
  return n;
}
function normalizeRange(e) {
  const n = Math.max(0, Math.floor(toNumber(e?.from, 0)));
  return {
    from: n,
    to: Math.max(n + 1, Math.floor(toNumber(e?.to, n + 1))),
  };
}
function clampWindow(e, n, a = MIN_WINDOW_SEC) {
  const r = normalizeRange(n);
  const l = Math.min(Math.max(1, Math.floor(toNumber(a, HOUR_SEC))), r.to - r.from);
  let i = Math.floor(toNumber(e?.from, r.from));
  let s = Math.floor(toNumber(e?.to, r.to));
  if (s <= i) {
    s = i + l;
  }
  const x = Math.max(l, s - i);
  if (x >= r.to - r.from) {
    return r;
  }
  i = Math.max(r.from, Math.min(i, r.to - x));
  return {
    from: i,
    to: i + x,
  };
}
function shiftWindow(e, n, a, r = MIN_WINDOW_SEC) {
  const l = clampWindow(e, n, r);
  const i = (a === "previous" ? -0.5 : 0.5) * (l.to - l.from);
  return clampWindow(
    {
      from: l.from + i,
      to: l.to + i,
    },
    n,
    r,
  );
}
function zoomWindowAt(e, n, a, r = MIN_WINDOW_SEC, l, i = 0.5) {
  const s = clampWindow(e, n, r);
  const x = normalizeRange(n);
  const u = s.to - s.from;
  const E = x.to - x.from;
  const M = Math.min(Math.max(1, Math.floor(toNumber(r, HOUR_SEC))), E);
  const c = Math.max(M, Math.min(E, a === "out" ? u * 2 : u / 2));
  if (c === u) {
    return s;
  }
  const $ = Math.max(0, Math.min(1, toNumber(i, 0.5)));
  const D = Math.max(s.from, Math.min(s.to, toNumber(l, s.from + u * $)));
  return clampWindow(
    {
      from: D - c * $,
      to: D + c * (1 - $),
    },
    x,
    r,
  );
}
const rangeCovers = (e, n) =>
  !!(
    e &&
    n &&
    toNumber(e.from, Infinity) <= toNumber(n.from, -Infinity) &&
    toNumber(e.to, -Infinity) >= toNumber(n.to, Infinity)
  );
function isNearLiveEdge(e, n) {
  const a = normalizeRange(e);
  return normalizeRange(n).to - a.to <= Math.max(60, (a.to - a.from) * 0.02);
}
function followLiveWindow(e, n, a = MIN_WINDOW_SEC) {
  const r = clampWindow(e, n, a);
  const l = normalizeRange(n);
  return clampWindow(
    {
      from: l.to - (r.to - r.from),
      to: l.to,
    },
    l,
    a,
  );
}
function timeAtOffset(e, plotWidth, a) {
  const r = normalizeRange(e);
  const l = Math.max(0, Math.min(1, toNumber(a, 0) / Math.max(1, toNumber(plotWidth, 1))));
  return r.from + (r.to - r.from) * l;
}
function scrollLeftFor(e, n, plotWidth, visiblePlotWidth, l) {
  const i = normalizeRange(e);
  const s = Math.max(1, toNumber(plotWidth, 1));
  const x = Math.max(1, toNumber(visiblePlotWidth, s));
  const u = Math.max(0, Math.min(1, (toNumber(n, i.from) - i.from) / Math.max(1, i.to - i.from)));
  return Math.max(0, Math.min(Math.max(0, s - x), Math.round(u * s - toNumber(l, x / 2))));
}
const isShortRange = (e) => !!(e && Number(e.to) - Number(e.from) <= 7 * DAY_SEC);
const degradationReasons = (e) => {
  if (Array.isArray(e?.degradation?.reasons)) {
    return e.degradation.reasons;
  }
  return [];
};
const isExactReady = (e) =>
  !!(
    e &&
    e.state === "ready" &&
    e.quality === "exact" &&
    !e.truncated &&
    degradationReasons(e).length === 0 &&
    toNumber(e.coverage?.unknownSeconds, 0) === 0
  );
const nothingHappened = (e) =>
  isExactReady(e) && toNumber(e.summary?.abnormalHosts, -1) === 0 && !e.lanes?.length;
// 现在不在线的台数。刚掉线、或者一直没上报过的主机没有掉线记录，不会出现在时间轴里
function awayHostCount({ totalHosts, currentOnlineHosts, currentOfflineHosts, currentUnknownHosts }) {
  return Math.max(
    0,
    currentOnlineHosts == null ? 0 : toNumber(totalHosts, 0) - toNumber(currentOnlineHosts, 0),
    toNumber(currentOfflineHosts, 0),
    toNumber(currentUnknownHosts, 0),
  );
}
function allHealthyHostCount(e) {
  if (!nothingHappened(e) || awayHostCount(e.summary) > 0) {
    return 0;
  }
  return Math.max(0, toNumber(e.summary.totalHosts, 0));
}
function awayHostText(e) {
  const away = nothingHappened(e) ? awayHostCount(e.summary) : 0;
  if (!away) {
    return "";
  }
  const rest = toNumber(e.summary.totalHosts, 0) - away;
  return `${away} 台主机现在不在线（刚掉线，或者这段时间没有数据）${rest > 0 ? `，另外 ${rest} 台正常` : ""}。`;
}
function mergeLiveTimeline(e, n, a) {
  const r =
    n?.state === "ready" &&
    n.resolution === "event" &&
    toNumber(n.from, -1) === toNumber(a.from, -2) &&
    toNumber(n.to, -1) === toNumber(a.to, -2);
  const l = new Map((r && n?.lanes ? n.lanes : []).map((M) => [M.sid, M]));
  const startOnline = r && isExactReady(n);
  const s = a.to - a.from;
  const lanes = (e.lanes || []).map((M) => {
    const c = l.get(M.sid);
    if (c) {
      return {
        ...M,
        ...c,
        name: M.name,
        removed: M.removed,
        stats: M.stats,
      };
    }
    return {
      ...M,
      startOnline,
      endState: startOnline ? "online" : "unknown",
      quality: startOnline ? "exact" : "partial",
      coverage: startOnline
        ? {
            onlineSeconds: s,
            offlineSeconds: 0,
            unknownSeconds: 0,
            effectiveSeconds: s,
            rate: 1,
          }
        : {
            onlineSeconds: 0,
            offlineSeconds: 0,
            unknownSeconds: s,
            effectiveSeconds: 0,
            rate: null,
          },
      offlineSegments: [],
      unknownSegments: startOnline
        ? []
        : [
            {
              from: a.from,
              to: a.to,
            },
          ],
      reboots: [],
      events: [],
    };
  });
  const u = r && n ? n : e;
  const reasons = Array.from(new Set(degradationReasons(u)));
  return {
    ...u,
    from: a.from,
    to: a.to,
    resolution: "event",
    summary: e.summary,
    quality: reasons.length ? "degraded" : u.quality,
    truncated: !!u.truncated,
    degradation: {
      ...(u.degradation || {}),
      reasons,
    },
    lanes,
  };
}
function clipDayLanes(e, n) {
  if (e.resolution !== "day") {
    return e;
  }
  return {
    ...e,
    from: n.from,
    to: n.to,
    lanes: (e.lanes || []).map((a) => ({
      ...a,
      days: (a.days || []).filter((r) => r.t < n.to && r.t + DAY_SEC > n.from),
    })),
  };
}
function clipEventTimeline(e, n) {
  if (!e || e.resolution !== "event" || !rangeCovers(e, n)) {
    return null;
  }
  const a = (r) =>
    (r || []).reduce((acc, item) => {
      const s = Math.max(n.from, toNumber(item.from, n.from));
      const to = Math.min(n.to, toNumber(item.to, n.to));
      if (to > s) {
        acc.push({
          ...item,
          from: s,
          to,
        });
      }
      return acc;
    }, []);
  return {
    ...e,
    from: n.from,
    to: n.to,
    lanes: (e.lanes || []).map((r) => ({
      ...r,
      offlineSegments: a(r.offlineSegments),
      unknownSegments: a(r.unknownSegments),
      reboots: (r.reboots || []).filter((l) => l.at >= n.from && l.at < n.to),
      events: (r.events || []).filter((l) => l.at >= n.from && l.at < n.to),
    })),
  };
}
function filterLanes(lanes, n, resolution) {
  const r = n.search.trim().toLowerCase();
  const n_type = n.type;
  return (Array.isArray(lanes) ? lanes : [])
    .filter((i) => {
      if (r && !`${i.name || ""}\0${i.sid || ""}`.toLowerCase().includes(r)) {
        return false;
      }
      if (n_type === "all") {
        return true;
      }
      if (resolution === "day") {
        return (i.days || []).some((s) => {
          if (n_type === "offline") {
            return Number(s.offlineSeconds) > 0;
          }
          return Number(s.rebootCount) > 0;
        });
      }
      if (n_type === "offline") {
        return (i.offlineSegments || []).length > 0;
      }
      return (i.reboots || []).length > 0;
    })
    .map((i) => {
      if (resolution === "day") {
        return {
          ...i,
        };
      }
      return {
        ...i,
        offlineSegments: n_type === "reboot" ? [] : (i.offlineSegments || []).slice(),
        unknownSegments: (i.unknownSegments || []).slice(),
        reboots: n_type === "offline" ? [] : (i.reboots || []).slice(),
        events: (i.events || []).slice(),
      };
    });
}
function currentOfflineInfo(e) {
  if (!e || e.removed || e.endState !== "offline") {
    return null;
  }
  const n = e.stats?.currentOfflineSince;
  if (n != null && Number.isFinite(Number(n)) && Number(n) >= 0) {
    return Math.floor(Number(n));
  }
  const a = (e.offlineSegments || [])
    .filter((l) => l.openEnd === true)
    .sort((l, i) => toNumber(i.from, 0) - toNumber(l.from, 0))[0];
  if (a) {
    return Math.max(0, Math.floor(toNumber(a.from, 0)));
  }
  const r = (e.incidents || [])
    .filter((l) => l.ongoing === true && toNumber(l.outageCount, 0) === 1)
    .sort((l, i) => toNumber(i.from, 0) - toNumber(l.from, 0))[0];
  if (r) {
    return Math.max(0, Math.floor(toNumber(r.from, 0)));
  }
  return null;
}
function longOfflineLanes(lanes, n, a = thresholdSeconds) {
  const r = toNumber(n, NaN);
  const l = Math.max(1, Math.floor(toNumber(a, thresholdSeconds)));
  return (Array.isArray(lanes) ? lanes : [])
    .filter((i) => {
      const s = currentOfflineInfo(i);
      return s !== null && Number.isFinite(r) && r >= s && r - s >= l;
    })
    .map((i) => i.sid);
}
function outageClusters(lane, n, a, r = 6) {
  const l = Math.max(1, toNumber(a, 1));
  const i = Math.max(1, toNumber(n.to, 1) - toNumber(n.from, 0));
  const s = [
    ...(lane.offlineSegments || []).map((u) => ({
      at: toNumber(u.from, 0),
      offline: true,
    })),
    ...(lane.reboots || []).map((u) => ({
      at: toNumber(u.at, 0),
      offline: false,
    })),
  ].sort((u, E) => u.at - E.at);
  const x = [];
  for (const u of s) {
    const x_2 = ((u.at - n.from) / i) * l;
    const M = x[x.length - 1];
    if (M && Math.abs(x_2 - M.x) < r) {
      M.count += 1;
      M.at = Math.min(M.at, u.at);
      if (u.offline) {
        M.hasOffline = true;
      } else {
        M.hasReboot = true;
      }
    } else {
      x.push({
        at: u.at,
        x: x_2,
        count: 1,
        hasOffline: u.offline,
        hasReboot: !u.offline,
      });
    }
  }
  return x;
}
function durationLevel(dur) {
  const n = Math.max(0, toNumber(dur, 0));
  if (n >= 300) {
    return "long";
  }
  if (n >= 60) {
    return "mid";
  }
  return "short";
}
// 单看某一天：那天没掉线的，后台不返回这台，只留整段数据里落在这一天的（不能拿整段的当成这一天的）
function clipLane(lane, { from, to }) {
  return {
    ...lane,
    events: [],
    offlineSegments: (lane.offlineSegments || []).filter((x) => x.to > from && x.from < to),
  };
}
function laneOutages(lane) {
  const n = Array.isArray(lane?.offlineSegments) ? lane.offlineSegments : [];
  if (n.length > 0) {
    return n
      .map((i) => {
        const start = Math.max(0, Math.floor(toNumber(i.from, 0)));
        const x = Math.max(start, Math.floor(toNumber(i.to, start)));
        return {
          start,
          end: x,
          dur: Math.max(0, x - start),
          openEnd: i.openEnd === true,
        };
      })
      .filter((i) => i.start > 0 || i.end > 0)
      .sort((i, s) => i.start - s.start);
  }
  const a = Array.isArray(lane?.events)
    ? lane.events.slice().sort((i, s) => toNumber(i.at, 0) - toNumber(s.at, 0))
    : [];
  const r = [];
  let l = null;
  for (const i of a) {
    const s = Math.max(0, Math.floor(toNumber(i.at, 0)));
    if (i.type === "offline") {
      if (l !== null) {
        r.push({
          start: l,
          end: l,
          dur: 0,
          openEnd: true,
        });
      }
      l = s;
    } else if ((i.type === "online" || i.type === "recovery") && l !== null) {
      const x = Math.max(l, s);
      r.push({
        start: l,
        end: x,
        dur: x - l,
        openEnd: false,
      });
      l = null;
    }
  }
  if (l !== null) {
    r.push({
      start: l,
      end: l,
      dur: 0,
      openEnd: true,
    });
  }
  return r;
}
function groupByDay(e) {
  const map = new Map();
  for (const a of e) {
    const r = B_2.parts(toNumber(a.start, 0) * 1000);
    const l = Math.floor((Date.UTC(r.year, r.month0, r.day) - 8 * HOUR_SEC * 1000) / 1000);
    const i = map.get(l);
    if (i) {
      i.push(a);
    } else {
      map.set(l, [a]);
    }
  }
  return Array.from(map.entries())
    .map(([dayStart, r]) => ({
      dayStart,
      outages: r.slice().sort((l, i) => l.start - i.start),
    }))
    .sort((a, r) => r.dayStart - a.dayStart);
}
function buildLongOffline(e, n, a) {
  const lanes = filterLanes(e.lanes, n, e.resolution);
  const l = lanes.filter((c) => a.candidateSids.has(c.sid));
  if (!l.length || n.type === "reboot") {
    return {
      lanes,
      items: lanes.map((c) => ({
        kind: "lane",
        lane: c,
        longOffline: a.candidateSids.has(c.sid),
      })),
      group: null,
    };
  }
  const forcedBy = n.search.trim() ? "search" : n.type === "offline" ? "offline" : "";
  const expanded = !!(forcedBy || a.expanded);
  const longestOfflineSeconds = l.reduce((acc, item) => {
    const D = currentOfflineInfo(item);
    if (D === null) {
      return acc;
    }
    return Math.max(acc, Math.max(0, a.asOf - D));
  }, 0);
  const group = {
    kind: "group",
    count: l.length,
    expanded,
    forcedBy,
    collapsedCount: expanded ? 0 : l.length,
    thresholdSeconds,
    longestOfflineSeconds,
  };
  const items = [];
  let M = false;
  for (const c of lanes) {
    const longOffline = a.candidateSids.has(c.sid);
    if (longOffline && !M) {
      items.push(group);
      M = true;
    }
    if (!longOffline || expanded) {
      items.push({
        kind: "lane",
        lane: c,
        longOffline,
      });
    }
  }
  return {
    lanes,
    items,
    group,
  };
}
const ROW_HEIGHT = 36;
const DAY_ROW_HEIGHT = 38;
const OVERSCAN_ROWS = 6;
const POLL_MS = 60000;
const INTERACTION_IDLE_MS = 10000;
const CLUSTER_MIN_COUNT = 5;
const MANY_OUTAGES = 20;
const LONG_OFFLINE_KEY_PREFIX = "dashboard:timeline:long-offline:";
const RANGE_OPTIONS = [
  {
    value: "7d",
    label: "7天",
  },
  {
    value: "30d",
    label: "30天",
  },
  {
    value: "90d",
    label: "90天",
  },
];
const TYPE_OPTIONS = [
  {
    value: "all",
    label: "全部",
  },
  {
    value: "offline",
    label: "掉线",
  },
  {
    value: "reboot",
    label: "重启",
  },
];
const UNAVAILABLE_TIMELINE = {
  state: "unavailable",
  resolution: "event",
  from: 0,
  to: 1,
  lanes: [],
  summary: {},
  coverage: {},
  degradation: {
    reasons: ["request_failed"],
  },
};
const rangeLabel = (e) => {
  switch (e) {
    case "7d":
      return "7 天";
    case "90d":
      return "90 天";
    default:
      return "30 天";
  }
};
const percentInRange = (e, n) =>
  Math.max(0, Math.min(100, ((e - n.from) / Math.max(1, n.to - n.from)) * 100));
const outageSeverity = (e) => {
  if (e <= 5) {
    return "mild";
  }
  if (e <= 50) {
    return "elevated";
  }
  return "severe";
};
function isLongOfflineOpen(e) {
  try {
    return (
      typeof localStorage !== "undefined" && localStorage.getItem(LONG_OFFLINE_KEY_PREFIX + e) === "open"
    );
  } catch {
    return false;
  }
}
function setLongOfflineOpen(e, n) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LONG_OFFLINE_KEY_PREFIX + e, n ? "open" : "closed");
    }
  } catch {}
}
function OutageDetailDrawer({ title, lane, loading, onClose }) {
  const l = useEmerge(loading);
  const [i, s] = useState(() => new Set());
  const x = useMemo(() => laneOutages(lane), [lane]);
  const u = useMemo(() => groupByDay(x), [x]);
  useEffect(() => {
    s(u.length > 0 ? new Set([u[0].dayStart]) : new Set());
  }, [lane, u]);
  const E = useMemo(() => x.reduce((acc, item) => acc + item.dur, 0), [x]);
  const M = useMemo(
    () =>
      x.reduce((acc, item) => {
        if (!acc || item.dur > acc.dur) {
          return item;
        }
        return acc;
      }, x[0] ?? null),
    [x],
  );
  return (
    <D
      title={title}
      description="主机掉线明细与 24 小时分布（UTC+8）"
      size="wide"
      onClose={onClose}
      footer={
        <Button size="sm" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {loading ? (
        <div className="dash-tl-dialog flex flex-col gap-3.5" aria-busy="true">
          <div className="grid grid-cols-3 gap-2.5">
            {["总掉线", "累计时长", "最长单次"].map((c) => (
              <div className="surface-tile px-3 py-2.5 flex flex-col gap-0.5" key={c}>
                <span className="text-11 text-theme-secondary">{c}</span>
                <span className="ds-skel-inline dash-tl-modal-val-skel" aria-hidden="true" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2" aria-hidden="true">
            {[0, 1, 2].map((c) => (
              <div className="surface-tile px-3 py-2.5 flex items-center justify-between gap-3" key={c}>
                <span className="ds-skel-inline dash-tl-modal-day-skel" />
                <span className="ds-skel-inline dash-tl-modal-strip-skel" />
              </div>
            ))}
          </div>
        </div>
      ) : x.length === 0 ? (
        <p className="m-0 text-xs text-theme-secondary">此时段没有掉线记录。</p>
      ) : (
        <div className="dash-tl-dialog flex flex-col gap-3.5">
          <div className="grid grid-cols-3 gap-2.5">
            {[
              {
                label: "总掉线",
                value: `${x.length} 次`,
                tone: "danger",
              },
              {
                label: "累计时长",
                value: formatDurationHMS(E),
              },
              {
                label: "最长单次",
                value: recoveryLabel(
                  M || {
                    dur: 0,
                  },
                ),
              },
            ].map((c) => (
              <div className="surface-tile px-3 py-2.5 flex flex-col gap-0.5" key={c.label}>
                <span className="text-11 text-theme-secondary">{c.label}</span>
                <strong
                  className={`dash-tone text-base font-semibold tabular-nums text-theme-main${l ? " ds-value-emerge" : ""}`}
                  data-tone={c.tone}
                >
                  {c.value}
                </strong>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2">
            {u.map((c) => {
              const $ = c.outages.length >= MANY_OUTAGES;
              const D = i.has(c.dayStart);
              const K = c.outages.reduce((acc, outage) => acc + outage.dur, 0);
              return (
                <div className="border border-theme-light rounded-lg overflow-hidden" key={c.dayStart}>
                  <button
                    type="button"
                    className="bg-theme-inner flex items-center gap-3 w-full px-3 py-2.5 border-0 cursor-pointer text-left"
                    aria-expanded={D}
                    onClick={() =>
                      s((w) => {
                        const y = new Set(w);
                        if (y.has(c.dayStart)) {
                          y.delete(c.dayStart);
                        } else {
                          y.add(c.dayStart);
                        }
                        return y;
                      })
                    }
                  >
                    <div className="min-w-28 flex flex-col gap-0.5">
                      <span className="text-13 text-theme-main inline-flex items-center gap-1.5">
                        {$ ? <Badge tone="danger">!</Badge> : null}
                        <strong>{formatMonthDay(c.dayStart)}</strong>
                        <small className="text-11 text-theme-tertiary">{weekdayLabel(c.dayStart)}</small>
                      </span>
                      <span className="text-11 text-theme-secondary tabular-nums">
                        {c.outages.length}
                        {" 次 · "}
                        {formatDurationHMS(K)}
                      </span>
                    </div>
                    <div className="dash-tl-day-strip" aria-hidden="true">
                      {c.outages.map((w, y) => {
                        const Y = Math.max(0, Math.min(DAY_SEC, w.start - c.dayStart));
                        const ge = Math.max(Y, Math.min(DAY_SEC, w.end - c.dayStart));
                        const Ne = (Y / DAY_SEC) * 100;
                        const te = Math.max(0.4, Math.min(100 - Ne, ((ge - Y) / DAY_SEC) * 100));
                        return (
                          <span
                            className="dash-tl-day-bar"
                            data-sev={durationLevel(w.dur)}
                            data-tooltip={`${formatMonthDay(w.start)} ${formatHourMinute(w.start)}→${formatHourMinute(w.end)}（${recoveryLabel(w)}）`}
                            style={{
                              left: `${Ne}%`,
                              width: `${te}%`,
                            }}
                            key={`${w.start}-${y}`}
                          />
                        );
                      })}
                    </div>
                    <I_1 name={D ? "collapse" : "expand"} size="sm" tone="muted" />
                  </button>
                  {D ? (
                    <div className="border-t border-theme-light flex flex-col">
                      {c.outages.map((w, y) => (
                        <div
                          className="dash-tl-day-item flex items-center justify-between text-xs tabular-nums"
                          key={`${w.start}-${w.end}-${y}`}
                        >
                          <span className="text-theme-main">
                            {formatHourMinute(w.start)}
                            {" - "}
                            {formatHourMinute(w.end)}
                            {w.openEnd ? " · 未恢复" : ""}
                          </span>
                          <span className="dash-tl-day-dur font-semibold" data-sev={durationLevel(w.dur)}>
                            {recoveryLabel(w)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </D>
  );
}
function timelineHealth(e, n, a) {
  const r = degradationReasons(e);
  if (n === "error") {
    return {
      level: "degraded",
      message: "精细数据读取失败，当前保留日级预览",
      showRetry: true,
    };
  }
  if (!e || e.state === "accumulating") {
    return {
      level: "partial",
      message: "数据积累中",
      showRetry: false,
    };
  }
  if (e.state === "unavailable") {
    return {
      level: "unavailable",
      message: r.includes("request_failed")
        ? "在线状态数据读取失败"
        : "状态事件过多，未生成汇总；缩小时间范围后重试",
      showRetry: false,
      showReload: r.includes("request_failed"),
    };
  }
  if (e.quality === "degraded" || e.truncated || r.length > 0) {
    return {
      level: "degraded",
      message: "结果已降级或截断，部分主机未展示",
      showRetry: false,
    };
  }
  if (e.quality === "partial" || Number(e.coverage?.unknownSeconds) > 0) {
    return {
      level: "partial",
      message: "部分时段状态未知",
      showRetry: false,
    };
  }
  const away = awayHostText(e);
  if (away) {
    return {
      level: "partial",
      message: away,
      showRetry: false,
    };
  }
  if (a.lanes.length === 0) {
    const l = allHealthyHostCount(e);
    return {
      level: "exact",
      message:
        l > 0
          ? `${l} 台主机在全局范围内全部正常。`
          : (e.lanes || []).length === 0
            ? "状态待确认"
            : "当前筛选没有匹配主机。",
      showRetry: false,
    };
  }
  if (a.group && a.group.collapsedCount > 0) {
    return {
      level: "exact",
      message: `${a.group.collapsedCount} 台主机持续离线超过 3 天，已折叠。`,
      showRetry: false,
    };
  }
  return {
    level: "exact",
    message: "仅展示需要关注的主机",
    showRetry: false,
  };
}
function summaryText(e, n) {
  const a = e?.summary || {};
  const r = e?.coverage || {};
  // 离线的台数里含着未知的，分开写时减掉，不然加起来比总数多
  const offline = Math.max(0, toNumber(a.currentOfflineHosts, 0) - toNumber(a.currentUnknownHosts, 0));
  const l =
    a.currentOnlineHosts == null
      ? "当前状态待确认"
      : `当前 ${a.currentOnlineHosts} 在线 · ${offline} 离线${Number(a.currentUnknownHosts) > 0 ? ` · ${a.currentUnknownHosts} 未知` : ""}`;
  return [
    {
      label: `${rangeLabel(n)}全局概览`,
      value: r.rate == null ? "—" : `${(Number(r.rate) * 100).toFixed(2)}%`,
      meta: `总体可用率 · ${l}`,
      primary: true,
    },
    {
      label: "当前离线",
      value: a.currentOfflineHosts == null ? "—" : String(offline),
      meta: `未知 ${a.currentUnknownHosts == null ? "—" : String(a.currentUnknownHosts)}`,
      primary: false,
    },
    {
      label: "累计离线",
      value: formatDurationHMS(a.downtimeSeconds),
      meta: "",
      primary: false,
    },
    {
      label: "重启次数",
      value: a.rebootCount == null ? "—" : String(a.rebootCount),
      meta: "",
      primary: false,
    },
    {
      label: "抖动主机",
      value: a.flappingHosts == null ? "—" : String(a.flappingHosts),
      meta: "",
      primary: false,
    },
  ];
}
function segmentBars(e, n, a, r) {
  const l = a === "offline" ? 0.4 : 0.3;
  const i = a === "offline" ? "掉线" : "未知";
  return (e || []).map((s, x) => {
    const u = percentInRange(s.from, n);
    const E = Math.max(l, percentInRange(s.to, n) - u);
    const M = `${i} · ${formatDurationHMS(s.to - s.from)} · ${formatMonthDay(s.from)} ${formatHourMinute(s.from)}–${formatHourMinute(s.to)} UTC+8`;
    return (
      <button
        type="button"
        className={`dash-tl-seg is-${a}`}
        data-timeline-segment="true"
        data-tooltip={M}
        aria-label={M}
        style={{
          left: `${u}%`,
          width: `${E}%`,
        }}
        onClick={(c) => r(c, M)}
        key={`${a}-${x}`}
      />
    );
  });
}
export function TimelineCard({ refreshToken }) {
  const n = useRef(null);
  const a = useRef(null);
  const r = useRef(null);
  const [l, i] = useInView(n, typeof location !== "undefined" && location.hash === "#timeline", "0px 0px");
  const [s, x] = useState("7d");
  const [u, E] = useState(null);
  const [M, c] = useState(null);
  const [$, D] = useState(null);
  const [K, w] = useState("idle");
  const [y, Y] = useState(null);
  const [ge, Ne] = useState("");
  const [te, vt] = useState("all");
  const [A, Se] = useState(false);
  const [Fe, yt] = useState(0);
  const [viewWidth, setViewWidth] = useState(820);
  // 时间那一栏的真实宽度：左边名字占 180；整张表最窄 680（见 .dash-tl-matrix），屏幕再窄就左右滑着看
  const le = Math.max(500, viewWidth - 180);
  const [Ce, Ue] = useState(() => isLongOfflineOpen("7d"));
  const [T, Oe] = useState(null);
  const z = useRef({
    idle: null,
    wheel: null,
  });
  const ie = useRef(false);
  const xe = useRef(null);
  xe.current = u;
  const j = useRef(y);
  j.current = y;
  const f = useMemo(() => {
    if (u) {
      return {
        from: u.from,
        to: u.to,
      };
    }
    return null;
  }, [u]);
  const Xe = useRef(f);
  Xe.current = f;
  const Ve = useRef(`${s}:${refreshToken}`);
  useEffect(() => {
    const t = () => {
      if (location.hash === "#timeline") {
        i();
      }
    };
    window.addEventListener("hashchange", t);
    return () => window.removeEventListener("hashchange", t);
  }, [i]);
  useEffect(() => {
    const a_current = a.current;
    if (!a_current || typeof ResizeObserver === "undefined") {
      return;
    }
    const m = () => setViewWidth(a_current.clientWidth || 720);
    m();
    const h = new ResizeObserver(m);
    h.observe(a_current);
    return () => h.disconnect();
  }, [l, !!u]);
  // 窄屏上放不下整条时间轴：先停在最右边，打开就看得到最近的情况
  useEffect(() => {
    if (a.current) {
      a.current.scrollLeft = a.current.scrollWidth;
    }
  }, [s, l, !!u]);
  const ve = useCallback(() => {
    if (z.current.idle) {
      clearTimeout(z.current.idle);
      z.current.idle = null;
    }
  }, []);
  const H = useCallback(() => {
    ve();
    const lock = () => {
      if (document.body.classList.contains("ds-dialog-open")) {
        z.current.idle = setTimeout(lock, INTERACTION_IDLE_MS);
      } else {
        Se(false);
      }
    };
    z.current.idle = setTimeout(lock, INTERACTION_IDLE_MS);
  }, [ve]);
  useEffect(() => {
    if (!A) {
      ve();
      return;
    }
    H();
    // 在掉线明细里点、按 Esc 关掉它，都不算离开时间轴，关掉后接着能点另一天
    const inDialog = (h) => !!h.target.closest?.(".ds-dialog-backdrop");
    const inside = (h) => n.current?.contains(h.target) || inDialog(h);
    const t = (h) => {
      if (inside(h)) {
        return H();
      }
      return Se(false);
    };
    const m = (h) => {
      if (h.key === "Escape" && !inDialog(h)) {
        Se(false);
        return;
      }
      if (inside(h)) {
        H();
      }
    };
    document.addEventListener("click", t);
    document.addEventListener("keydown", m);
    return () => {
      ve();
      document.removeEventListener("click", t);
      document.removeEventListener("keydown", m);
    };
  }, [A, H, ve]);
  useEffect(
    () => () => {
      if (z.current.wheel) {
        clearTimeout(z.current.wheel);
      }
      if (z.current.idle) {
        clearTimeout(z.current.idle);
      }
    },
    [],
  );
  const W = useCallback((t, range) => {
    if (!isShortRange(t)) {
      D(null);
      w("idle");
      return;
    }
    w("loading");
    D((h) => ({
      range,
      from: t.from,
      to: t.to,
      id: (h?.id ?? 0) + 1,
    }));
  }, []);
  useEffect(() => {
    if (l) {
      Ve.current = `${s}:${refreshToken}`;
      Ue(isLongOfflineOpen(s));
      D(null);
      c(null);
      Y(null);
      w("idle");
    }
  }, [l, s, refreshToken]);
  const ce = useQuery(
    async (t) => {
      if (ie.current && xe.current) {
        return xe.current;
      }
      const m = `${s}:${refreshToken}`;
      const h = xe.current !== null && Ve.current === m;
      return getTimelineLanes(
        {
          range: s,
          resolution: "auto",
        },
        t,
        h,
      );
    },
    [s, refreshToken],
    {
      enabled: l,
      keepPrevious: true,
      pollMs: () => POLL_MS,
    },
  );
  const ye = useEmerge(ce.loading && !u);
  useEffect(() => {
    const ce_data = ce.data;
    if (!ce_data) {
      return;
    }
    const Xe_current = Xe.current;
    const j_current = j.current;
    const d = !!(j_current && Xe_current && isNearLiveEdge(j_current, Xe_current));
    E(ce_data);
    if (j_current) {
      const b = {
        from: ce_data.from,
        to: ce_data.to,
      };
      const C = d
        ? followLiveWindow(j_current, b, MIN_WINDOW_SEC)
        : clampWindow(j_current, b, MIN_WINDOW_SEC);
      Y(C);
      if (d && isShortRange(C)) {
        c(null);
        W(C, s);
      }
    }
  }, [ce.data, s, W]);
  useEffect(() => {
    if (ce.error && !xe.current) {
      E(UNAVAILABLE_TIMELINE);
    }
  }, [ce.error]);
  const ne = useQuery(
    (t) =>
      getTimelineLanes(
        {
          range: $.range,
          resolution: "event",
          from: $.from,
          to: $.to,
        },
        t,
        true,
      ),
    [$],
    {
      enabled: !!$,
    },
  );
  useEffect(() => {
    if (!(!$ || ne.loading)) {
      if (ne.data) {
        const t = ne.data;
        if (t.state === "ready" && t.resolution === "event" && !t.truncated) {
          c(t);
          w("exact");
        } else {
          c(null);
          w(t.state === "ready" ? "preview" : "error");
        }
      } else {
        if (ne.error) {
          c(null);
          w("error");
        }
      }
    }
  }, [$, ne.loading, ne.data, ne.error]);
  const Ke = useQuery(
    (t) =>
      getTimelineLanes(
        {
          range: T.fetch.range,
          resolution: "event",
          from: T.fetch.from,
          to: T.fetch.to,
        },
        t,
        true,
      ),
    [T],
    {
      enabled: !!T?.fetch,
    },
  );
  const N = useMemo(() => {
    if (!u) {
      return null;
    }
    if (!y) {
      return u;
    }
    if (!isShortRange(y)) {
      return clipDayLanes(u, y);
    }
    const t = clipEventTimeline(M, y) || clipEventTimeline(u, y);
    if (t) {
      return mergeLiveTimeline(u, t, y);
    }
    return clipDayLanes(u, y);
  }, [u, M, y]);
  const candidateSids = useMemo(() => new Set(u ? longOfflineLanes(u.lanes, u.to) : []), [u]);
  const ue = useMemo(() => {
    if (N) {
      return buildLongOffline(
        N,
        {
          search: ge,
          type: te,
        },
        {
          candidateSids,
          expanded: Ce,
          asOf: u?.to ?? N.to,
        },
      );
    }
    return {
      lanes: [],
      items: [],
      group: null,
    };
  }, [N, ge, te, candidateSids, Ce, u?.to]);
  const G = useCallback(
    (t, m) => {
      if (!f) {
        return;
      }
      const h = clampWindow(t, f, MIN_WINDOW_SEC);
      D(null);
      c(null);
      Y(h);
      if (isShortRange(h)) {
        if (m) {
          W(h, s);
        } else {
          w("preview");
        }
      } else {
        w("idle");
      }
    },
    [f, W, s],
  );
  const onClick = useCallback(() => {
    D(null);
    c(null);
    Y(null);
    w("idle");
  }, []);
  const $e = useCallback(() => {
    const a_current = a.current;
    const m = 180;
    const h = a_current?.getBoundingClientRect();
    const visiblePlotWidth = Math.max(1, (a_current?.clientWidth || 720) - m);
    return {
      plotWidth: Math.max(visiblePlotWidth, (a_current?.scrollWidth || 720) - m),
      visiblePlotWidth,
      scrollLeft: a_current?.scrollLeft || 0,
      plotLeft: (h?.left || 0) + m,
    };
  }, []);
  const je = useCallback(
    (t, m, h) => {
      if (typeof requestAnimationFrame !== "undefined") {
        requestAnimationFrame(() => {
          const a_current = a.current;
          if (!a_current) {
            return;
          }
          const b = $e();
          a_current.scrollLeft = scrollLeftFor(t, m, b.plotWidth, b.visiblePlotWidth, h);
        });
      }
    },
    [$e],
  );
  const de = useCallback(
    (t, m = true, h) => {
      if (!f) {
        return;
      }
      const d = j.current || f;
      const b = $e();
      const C =
        typeof h === "number"
          ? Math.max(0, Math.min(b.visiblePlotWidth, h - b.plotLeft))
          : b.visiblePlotWidth / 2;
      const k = b.scrollLeft + C;
      const L = timeAtOffset(d, b.plotWidth, k);
      const q = Math.max(0, Math.min(1, k / Math.max(1, b.plotWidth)));
      const O = zoomWindowAt(d, f, t, MIN_WINDOW_SEC, L, q);
      G(O, m);
      je(O, L, C);
    },
    [f, $e, G, je],
  );
  const Ge = useCallback(
    (t) => {
      if (f) {
        G(shiftWindow(y || f, f, t, MIN_WINDOW_SEC), true);
      }
    },
    [f, y, G],
  );
  const onWheel = useCallback(
    (t) => {
      if (A) {
        H();
        if (!(!(t.ctrlKey || t.metaKey) || !f)) {
          t.preventDefault();
          de(t.deltaY > 0 ? "out" : "in", false, t.clientX);
          if (z.current.wheel) {
            clearTimeout(z.current.wheel);
          }
          z.current.wheel = setTimeout(() => {
            if (j.current && isShortRange(j.current)) {
              W(j.current, s);
            }
          }, 150);
        }
      }
    },
    [A, H, f, de, W, s],
  );
  useEffect(() => {
    // 直接写 onWheel 拦不住浏览器自己的缩放，整个网页会一起变大变小；装在外层，鼠标停在「点击锁定」按钮上时也管用
    const el = a.current?.parentElement;
    el?.addEventListener("wheel", onWheel, { passive: false });
    return () => el?.removeEventListener("wheel", onWheel);
  });
  useEffect(() => {
    const a_current = a.current;
    if (!a_current || !A || !f) {
      return;
    }
    let m = "none";
    let h = 0;
    let d = 0;
    let b = 0;
    let C = 0;
    let k = 0;
    let L = false;
    const q = (v, S) => Math.hypot(v.clientX - S.clientX, v.clientY - S.clientY);
    const O = (v) => {
      H();
      if (v.touches.length === 2) {
        m = "pinch";
        C = q(v.touches[0], v.touches[1]);
        k = (v.touches[0].clientX + v.touches[1].clientX) / 2;
        L = false;
        ie.current = true;
      } else if (v.touches.length === 1) {
        m = "pan";
        h = v.touches[0].clientX;
        d = v.touches[0].clientY;
        b = a_current.scrollLeft;
      }
    };
    const I = (v) => {
      if (m === "pinch" && v.touches.length === 2) {
        v.preventDefault();
        const S = q(v.touches[0], v.touches[1]);
        k = (v.touches[0].clientX + v.touches[1].clientX) / 2;
        if (Math.abs(S - C) >= 12) {
          de(S > C ? "in" : "out", false, k);
          C = S;
          L = true;
          H();
        }
      } else if (m === "pan" && v.touches.length === 1) {
        const S = v.touches[0].clientX - h;
        const _ = v.touches[0].clientY - d;
        if (Math.abs(S) > Math.abs(_) && Math.abs(S) >= 8) {
          v.preventDefault();
          a_current.scrollLeft = b - S;
          H();
        }
      }
    };
    const g = () => {
      const v = m === "pinch" && L;
      m = "none";
      L = false;
      ie.current = false;
      if (v && j.current && isShortRange(j.current)) {
        W(j.current, s);
      }
    };
    a_current.addEventListener("touchstart", O, {
      passive: true,
    });
    a_current.addEventListener("touchmove", I, {
      passive: false,
    });
    a_current.addEventListener("touchend", g);
    a_current.addEventListener("touchcancel", g);
    return () => {
      ie.current = false;
      a_current.removeEventListener("touchstart", O);
      a_current.removeEventListener("touchmove", I);
      a_current.removeEventListener("touchend", g);
      a_current.removeEventListener("touchcancel", g);
    };
  }, [A, f, H, de, W, s]);
  const onPointerDown = useCallback(
    (t) => {
      if (!f || t.button !== 0 || !r.current) {
        return;
      }
      const m = r.current.getBoundingClientRect();
      const t_target = t.target;
      const d = t_target.closest("[data-timeline-handle]")?.dataset.timelineHandle;
      const b =
        d === "start" || d === "end" ? d : t_target.closest("[data-timeline-selection]") ? "move" : "center";
      const C = (clientX) =>
        f.from + (f.to - f.from) * Math.max(0, Math.min(1, (clientX - m.left) / Math.max(1, m.width)));
      const k = y;
      const L = M;
      const q = K;
      const O = k || f;
      const I = O.to - O.from;
      const g = C(t.clientX);
      const r_current = r.current;
      const t_pointerId = t.pointerId;
      ie.current = true;
      let _ = O;
      if (typeof r_current.setPointerCapture === "function" && t_pointerId != null) {
        try {
          r_current.setPointerCapture(t_pointerId);
        } catch {}
      }
      if (b === "center") {
        _ = clampWindow(
          {
            from: g - I / 2,
            to: g + I / 2,
          },
          f,
          MIN_WINDOW_SEC,
        );
        G(_, false);
      }
      const fe = () => {
        ie.current = false;
        if (typeof r_current.releasePointerCapture === "function" && t_pointerId != null) {
          try {
            r_current.releasePointerCapture(t_pointerId);
          } catch {}
        }
        window.removeEventListener("pointermove", be);
        window.removeEventListener("pointerup", tt);
        window.removeEventListener("pointercancel", Ae);
        window.removeEventListener("keydown", nt, true);
      };
      const be = (ae) => {
        const he = C(ae.clientX);
        const Dt =
          b === "start"
            ? {
                from: Math.min(he, O.to - MIN_WINDOW_SEC),
                to: O.to,
              }
            : b === "end"
              ? {
                  from: O.from,
                  to: Math.max(he, O.from + MIN_WINDOW_SEC),
                }
              : b === "move"
                ? {
                    from: O.from + (he - g),
                    to: O.to + (he - g),
                  }
                : {
                    from: he - I / 2,
                    to: he + I / 2,
                  };
        _ = clampWindow(Dt, f, MIN_WINDOW_SEC);
        G(_, false);
      };
      const tt = () => {
        fe();
        if (isShortRange(_)) {
          W(_, s);
        }
      };
      const Ae = () => {
        fe();
        if (!k) {
          onClick();
          return;
        }
        Y(k);
        if (isShortRange(k)) {
          if (L && q === "exact") {
            D(null);
            c(L);
            w("exact");
          } else {
            c(null);
            w("preview");
            W(k, s);
          }
        } else {
          D(null);
          c(null);
          w("idle");
        }
      };
      const nt = (ae) => {
        if (ae.key === "Escape") {
          ae.preventDefault();
          ae.stopPropagation();
          Ae();
        }
      };
      window.addEventListener("pointermove", be);
      window.addEventListener("pointerup", tt);
      window.addEventListener("pointercancel", Ae);
      window.addEventListener("keydown", nt, true);
      t.preventDefault();
    },
    [f, y, M, K, G, W, s, onClick],
  );
  const Qe = useCallback(
    (t, m) => {
      if (!f) {
        return;
      }
      const h = y || f;
      const d = Math.max(MIN_WINDOW_SEC, Math.floor((f.to - f.from) / (m.shiftKey ? 10 : 50)));
      const b = {
        ...h,
      };
      if (m.key === "ArrowLeft") {
        b[t === "start" ? "from" : "to"] -= d;
      } else if (m.key === "ArrowRight") {
        b[t === "start" ? "from" : "to"] += d;
      } else if (m.key === "Home") {
        if (t === "start") {
          b.from = f.from;
        } else {
          b.to = Math.min(f.to, h.from + MIN_WINDOW_SEC);
        }
      } else if (m.key === "End") {
        if (t === "start") {
          b.from = Math.max(f.from, h.to - MIN_WINDOW_SEC);
        } else {
          b.to = f.to;
        }
      } else {
        return;
      }
      m.preventDefault();
      G(b, true);
    },
    [f, y, G],
  );
  const Nt = useCallback(
    (t, m) => {
      const h = Math.floor(m.t);
      const to = Math.max(h + MIN_WINDOW_SEC, Math.min(h + DAY_SEC, f ? f.to : h + DAY_SEC));
      Oe({
        title: `${t.name || t.sid} · ${formatMonthDay(m.t)}`,
        lane: t,
        fetch: {
          range: s,
          from: h,
          to,
        },
      });
    },
    [f, s],
  );
  const Re = useMemo(() => timelineHealth(N, K, ue), [N, K, ue]);
  const St = useMemo(() => summaryText(u, s), [u, s]);
  const ke = !!(N && (!y || (f && y.to >= f.to)));
  const $t = useMemo(() => {
    if (!N) {
      return [];
    }
    const t = Math.max(1, N.to - N.from);
    const b = N.resolution === "day";
    const d = le < 720 ? 4 : b ? 6 : 5;
    // 右边「最新」那个标签占的位置，加上半个时间的宽度：放不下的就不写。不能把整排时间挤窄来让位，那样越靠右越对不上下面的色块
    const room = b ? 114 : 132;
    const C = [];
    for (let k = 0; k <= d; k += 1) {
      const L = k / d;
      if (ke && (k === d || (le - 20) * (1 - L) < room)) {
        continue;
      }
      const q = N.from + t * L;
      C.push({
        leftPct: L * 100,
        label: b ? formatMonthDay(q) : formatMonthDayTime(q),
        edge: k === 0 ? "start" : k === d ? "end" : "mid",
      });
    }
    return C;
  }, [N, le, ke]);
  const me = N?.resolution === "day";
  const oe = me ? DAY_ROW_HEIGHT : ROW_HEIGHT;
  const kt = Math.max(oe, ue.items.length * oe);
  const Ze = Math.max(0, Math.floor(Fe / oe) - OVERSCAN_ROWS);
  const Lt = Math.min(ue.items.length, Math.ceil((Fe + 440) / oe) + OVERSCAN_ROWS);
  const Et = ue.items.slice(Ze, Lt);
  const Le = y || f;
  const Ee = f && Le ? percentInRange(Le.from, f) : 0;
  const Je = f && Le ? Math.max(2, percentInRange(Le.to, f) - Ee) : 100;
  const Ct = me
    ? [
        {
          key: "normal",
          label: "正常",
        },
        {
          key: "mild",
          label: "轻微影响",
        },
        {
          key: "elevated",
          label: "明显影响",
        },
        {
          key: "severe",
          label: "非常严重",
        },
        {
          key: "unknown",
          label: "未知",
        },
        ...(te === "reboot"
          ? [
              {
                key: "reboot",
                label: "重启",
              },
            ]
          : []),
      ]
    : [
        {
          key: "normal",
          label: "正常",
        },
        {
          key: "offline",
          label: "掉线",
        },
        {
          key: "reboot",
          label: "重启",
        },
        {
          key: "unknown",
          label: "未知",
        },
      ];
  const loading = !!(T?.fetch && Ke.loading);
  const lane = T
    ? T.fetch
      ? loading
        ? null
        : (Ke.data?.lanes || []).find((t) => t.sid === T.lane.sid) || clipLane(T.lane, T.fetch)
      : T.lane
    : null;
  return (
    <div id="timeline" ref={n} data-dashboard-region="timeline">
      <Card
        title="在线状态"
        subtitle="主机掉线、重启与可用率时间轴"
        icon="timeline-event"
        actions={
          <div className="flex items-center flex-wrap gap-2">
            <StateNote
              note={ce.error && u && u !== UNAVAILABLE_TIMELINE ? "failed" : null}
              subject="在线状态"
              failedText={staleText(ce.error)}
              onRetry={() => void ce.reload()}
            />
            <Segmented
              value={s}
              options={RANGE_OPTIONS}
              ariaLabel="在线状态时间范围"
              itemAttr="data-range"
              groupAttr="data-timeline-range"
              onChange={x}
            />
          </div>
        }
      >
        {l ? (
          ce.loading && !u ? (
            <OverviewPanel range={s} />
          ) : (
            <div className="flex flex-col gap-3" data-timeline-root="true">
              <div className={`dash-tl-summary${ye ? " ds-value-emerge" : ""}`} aria-label="在线状态摘要">
                {St.map((t) => (
                  <div
                    className={`surface-tile px-3 py-2.5 flex flex-col gap-0.5 min-w-0${t.primary ? " dash-tl-sum-primary" : ""}`}
                    key={t.label}
                  >
                    <span className="text-11 font-medium text-theme-secondary">{t.label}</span>
                    <strong className="text-lg font-semibold leading-tight text-theme-main tabular-nums">
                      {t.value}
                    </strong>
                    {t.meta ? <span className="text-11 text-theme-tertiary">{t.meta}</span> : null}
                  </div>
                ))}
              </div>
              <output
                className="dash-tl-info flex items-center justify-between gap-2.5 px-3 py-2 rounded-md text-xs"
                data-timeline-info="true"
                data-level={Re.level}
              >
                <span>{Re.message}</span>
                {Re.showRetry ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="retry"
                    data-timeline-retry="true"
                    onClick={() => y && W(y, s)}
                  >
                    重试精细数据
                  </Button>
                ) : null}
                {Re.showReload ? (
                  <Button size="sm" variant="ghost" icon="retry" loading={ce.loading} onClick={() => void ce.reload()}>
                    重试
                  </Button>
                ) : null}
              </output>
              <div className="flex items-center justify-between flex-wrap gap-2.5">
                <label className="admin-toolbar-search">
                  <I_1 name="search" size="sm" tone="muted" className="admin-toolbar-search-icon" />
                  <input
                    type="search"
                    className="admin-toolbar-search-input"
                    data-timeline-search="true"
                    placeholder="搜索主机名或 SID"
                    value={ge}
                    onChange={(t) => Ne(t.target.value)}
                  />
                </label>
                <Segmented
                  value={te}
                  options={TYPE_OPTIONS}
                  ariaLabel="按事件筛选"
                  itemAttr="data-timeline-filter"
                  onChange={vt}
                />
                <div className="flex items-center flex-wrap gap-1" role="toolbar" aria-label="局部时间窗口">
                  <span
                    className="text-xs text-theme-secondary mr-1 tabular-nums"
                    data-timeline-crumb="true"
                    data-phase={K}
                  >
                    {y
                      ? `正在查看 ${formatMonthDayTime(y.from)} ～ ${formatMonthDayTime(y.to)}${K === "preview" || K === "loading" ? " · 预览" : ""}`
                      : `${rangeLabel(s)}全时段`}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-shape="square"
                    data-timeline-zoom="out"
                    aria-label="缩小时间范围"
                    disabled={!f || !y}
                    onClick={() => de("out", true)}
                  >
                    −
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-shape="square"
                    data-timeline-zoom="in"
                    aria-label="放大时间范围"
                    disabled={!f}
                    onClick={() => de("in", true)}
                  >
                    +
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-timeline-pan="previous"
                    disabled={!f || !y}
                    onClick={() => Ge("previous")}
                  >
                    上一段
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-timeline-pan="next"
                    disabled={!f || !y}
                    onClick={() => Ge("next")}
                  >
                    下一段
                  </Button>
                  {y ? (
                    <Button size="sm" variant="ghost" data-timeline-reset="true" onClick={onClick}>
                      返回全时段
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="dash-tl-viewport-shell">
                <Button
                  size="sm"
                  icon="lock"
                  className="dash-tl-scroll-toggle"
                  data-timeline-scroll-toggle="true"
                  data-scroll-state={A ? "active" : "locked"}
                  aria-pressed={A}
                  onClick={(t) => {
                    t.stopPropagation();
                    Se((m) => !m);
                  }}
                >
                  {A ? "滚动已解锁 · 点击锁定" : "解锁滚动"}
                </Button>
                <div
                  ref={a}
                  className="dash-tl-viewport"
                  data-timeline-viewport="true"
                  data-scroll-state={A ? "active" : "locked"}
                  data-overflow={`${viewWidth < 680 ? "x" : ""} ${kt > 400 ? "y" : ""}`}
                  tabIndex={0}
                  aria-label="在线状态时间轴"
                  onScroll={(t) => {
                    yt(t.currentTarget.scrollTop);
                    if (A) {
                      H();
                    }
                  }}
                  onPointerDown={() => {
                    if (A) {
                      H();
                    }
                  }}
                >
                  <div className="dash-tl-matrix" data-resolution={me ? "day" : "event"}>
                    <div className="dash-tl-head-row">
                      <div className="dash-tl-corner">主机</div>
                      <div className="dash-tl-timehead">
                        <div className="dash-tl-ticks">
                          {$t.map((t, m) => (
                            <span
                              className="dash-tl-tick"
                              data-edge={t.edge}
                              style={{
                                left: `${t.leftPct}%`,
                              }}
                              key={m}
                            >
                              {t.label}
                            </span>
                          ))}
                        </div>
                        {ke && N ? (
                          <span className="dash-tl-latest">
                            {formatMonthDay(N.to)}
                            {" · 最新"}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {!N || N.state !== "ready" || ue.items.length === 0 ? (
                      <div
                        className="dash-tl-fit py-7 px-4 text-center text-theme-secondary text-13"
                        data-state={N?.state || "empty"}
                        style={{
                          width: `${viewWidth}px`,
                        }}
                      >
                        {N?.state === "unavailable"
                          ? Re.showReload
                            ? "没有读取到在线状态。"
                            : "当前范围无法安全生成在线状态。"
                          : N?.state === "accumulating"
                            ? "状态数据积累中。"
                            : allHealthyHostCount(N) > 0
                              ? `${allHealthyHostCount(N)} 台主机全部正常。`
                              : (N?.lanes || []).length === 0
                                ? awayHostText(N) || "当前范围存在未验证状态。"
                                : "当前筛选没有匹配主机。"}
                      </div>
                    ) : (
                      <div
                        className="relative"
                        style={{
                          height: `${kt}px`,
                        }}
                      >
                        {Et.map((t, m) => {
                          const h = (Ze + m) * oe;
                          if (t.kind === "group") {
                            const g = !!t.forcedBy;
                            const v = g ? "" : t.expanded ? "点击收起" : "点击展开";
                            return (
                              <div
                                className={`dash-tl-row dash-tl-row--group${ye ? " ds-value-emerge" : ""}`}
                                style={{
                                  top: `${h}px`,
                                  height: `${oe}px`,
                                }}
                                key="long-offline-group"
                              >
                                <button
                                  type="button"
                                  className="dash-tl-fit flex items-center justify-between gap-3 h-full px-3 border-0 bg-transparent cursor-pointer text-theme-main text-xs"
                                  style={{
                                    width: `${viewWidth}px`,
                                  }}
                                  data-timeline-collapse="true"
                                  aria-expanded={t.expanded}
                                  aria-disabled={g || undefined}
                                  onClick={() => {
                                    if (g) {
                                      return;
                                    }
                                    const S = !Ce;
                                    Ue(S);
                                    setLongOfflineOpen(s, S);
                                  }}
                                >
                                  <span className="inline-flex items-center gap-1.5 font-semibold shrink-0">
                                    <I_1 name={t.expanded ? "collapse" : "expand"} size="xs" tone="muted" />
                                    <span>长时离线</span>
                                    <Badge tone="danger">
                                      {t.count}
                                      {" 台"}
                                    </Badge>
                                  </span>
                                  <span className="text-11 text-theme-secondary truncate">{`已离线至少 ${formatDurationDHM(t.thresholdSeconds)} · 最长 ${formatDurationDHM(t.longestOfflineSeconds)}${v ? ` · ${v}` : ""}`}</span>
                                </button>
                              </div>
                            );
                          }
                          const { lane } = t;
                          const b = lane.removed
                            ? `${lane.name || lane.sid}（已移除）`
                            : String(lane.name || lane.sid);
                          const C =
                            !me && lane.stats
                              ? lane.stats.flapping
                                ? "频繁抖动"
                                : lane.stats.rebootStorm
                                  ? "重启风暴"
                                  : ""
                              : "";
                          const k = {
                            from: N.from,
                            to: N.to,
                          };
                          const L = me
                            ? null
                            : (outageClusters(lane, k, le, 6)
                                .filter((g) => g.count >= CLUSTER_MIN_COUNT)
                                .sort((g, v) => v.count - g.count || g.at - v.at)[0] ?? null);
                          const q = L ? Math.max(2, Math.min(96, (L.x / Math.max(1, le)) * 100)) : 0;
                          const O = A ? `${b} · 点击查看掉线明细` : `${b}（解锁滚动后可点击看明细）`;
                          const I = (g, v) => {
                            if (A) {
                              Oe({
                                title: String(lane.name || lane.sid),
                                lane,
                              });
                            } else {
                              t_1.show(g.currentTarget, g.nativeEvent, v, {
                                followCursor: true,
                                pinned: true,
                              });
                            }
                          };
                          return (
                            <div
                              className={`dash-tl-row${t.longOffline ? " is-long-offline" : ""}`}
                              style={{
                                top: `${h}px`,
                                height: `${oe}px`,
                              }}
                              key={lane.sid}
                            >
                              <button
                                type="button"
                                className={`dash-tl-host flex items-center gap-1.5 min-w-0 text-left${ye ? " ds-value-emerge" : ""}`}
                                data-timeline-lane="true"
                                data-sid={lane.sid}
                                data-tooltip={O}
                                onClick={(g) => I(g, O)}
                              >
                                <span className="text-xs font-medium text-theme-main truncate">
                                  {lane.name || lane.sid}
                                </span>
                                {lane.removed ? (
                                  <em className="not-italic text-11 text-theme-tertiary shrink-0">已移除</em>
                                ) : null}
                                {C ? <Badge tone="warning">{C}</Badge> : null}
                              </button>
                              {me ? (
                                <div
                                  className={`px-2.5 flex items-center gap-0.5 h-full${ye ? " ds-value-emerge" : ""}`}
                                >
                                  {(lane.days || []).map((g) => {
                                    const v = Math.max(
                                      1,
                                      Number(g.onlineSeconds || 0) +
                                        Number(g.offlineSeconds || 0) +
                                        Number(g.unknownSeconds || 0),
                                    );
                                    const S = Math.max(
                                      0,
                                      Math.min(100, (Number(g.offlineSeconds || 0) / v) * 100),
                                    );
                                    const _ =
                                      te === "reboot" && Number(g.rebootCount) > 0
                                        ? "reboot"
                                        : Number(g.offlineSeconds) > 0
                                          ? outageSeverity(S)
                                          : Number(g.unknownSeconds) > 0
                                            ? "unknown"
                                            : "normal";
                                    const fe = `${formatMonthDay(g.t)} UTC+8 · 离线 ${formatDurationHMS(g.offlineSeconds)}（${Math.round(S * 10) / 10}%） · 未知 ${formatDurationHMS(g.unknownSeconds)} · 重启 ${Number(g.rebootCount || 0)} 次`;
                                    return (
                                      <button
                                        type="button"
                                        className="dash-tl-day-cell"
                                        data-timeline-day="true"
                                        data-sid={lane.sid}
                                        data-day={g.t}
                                        data-level={_}
                                        data-tooltip={fe}
                                        aria-label={fe}
                                        onClick={(be) => {
                                          if (A) {
                                            Nt(lane, g);
                                          } else {
                                            t_1.show(be.currentTarget, be.nativeEvent, fe, {
                                              followCursor: true,
                                              pinned: true,
                                            });
                                          }
                                        }}
                                        key={g.t}
                                      />
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className={`dash-tl-track${ye ? " ds-value-emerge" : ""}`}>
                                  {segmentBars(lane.unknownSegments, k, "unknown", I)}
                                  {segmentBars(lane.offlineSegments, k, "offline", I)}
                                  {(lane.reboots || []).map((g, v) => {
                                    const S = `重启 · ${formatMonthDay(g.at)} ${formatHourMinute(g.at)} UTC+8`;
                                    return (
                                      <button
                                        type="button"
                                        className="dash-tl-reboot"
                                        data-timeline-marker="true"
                                        data-tooltip={S}
                                        aria-label={S}
                                        style={{
                                          left: `${percentInRange(g.at, k)}%`,
                                        }}
                                        onClick={(_) => I(_, S)}
                                        key={`r-${v}`}
                                      />
                                    );
                                  })}
                                  {L ? (
                                    <button
                                      type="button"
                                      className="dash-tl-cluster"
                                      data-timeline-marker="true"
                                      data-tooltip={`${L.hasOffline ? "频繁掉线" : "重启风暴"} ×${L.count}`}
                                      style={{
                                        left: `${q}%`,
                                      }}
                                      onClick={(g) =>
                                        I(g, `${L.hasOffline ? "频繁掉线" : "重启风暴"} ×${L.count}`)
                                      }
                                    >
                                      ×{L.count}
                                    </button>
                                  ) : null}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              {f ? (
                <section className="py-1" aria-label="局部窗口概览">
                  <div ref={r} className="dash-tl-brush" onPointerDown={onPointerDown}>
                    <div
                      className="dash-tl-brush-sel"
                      data-timeline-selection="true"
                      style={{
                        left: `${Ee}%`,
                        width: `${Je}%`,
                      }}
                    />
                    <button
                      type="button"
                      className="dash-tl-brush-handle"
                      data-timeline-handle="start"
                      aria-label="调整窗口开始"
                      style={{
                        left: `${Ee}%`,
                      }}
                      onKeyDown={(t) => Qe("start", t)}
                    />
                    <button
                      type="button"
                      className="dash-tl-brush-handle"
                      data-timeline-handle="end"
                      aria-label="调整窗口结束"
                      style={{
                        left: `${Math.min(100, Ee + Je)}%`,
                      }}
                      onKeyDown={(t) => Qe("end", t)}
                    />
                  </div>
                </section>
              ) : null}
              <div className="text-11 text-theme-secondary flex items-center flex-wrap gap-3.5">
                {Ct.map((t) => (
                  <span className="inline-flex items-center gap-1.5" key={t.key}>
                    <i className="dash-tl-key" data-key={t.key} aria-hidden="true" />
                    {t.label}
                  </span>
                ))}
              </div>
            </div>
          )
        ) : (
          <OverviewPanel range={s} deferred />
        )}
      </Card>
      {T ? (
        <OutageDetailDrawer title={T.title} lane={lane} loading={loading} onClose={() => Oe(null)} />
      ) : null}
    </div>
  );
}
