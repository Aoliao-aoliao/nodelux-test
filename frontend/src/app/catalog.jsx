import { HomeSort } from "./runtime";
import {
  isNodeOnline,
  nodeStat,
  diskPercent,
  usagePercent,
  cpuPercent,
  nodeRegion,
} from "./node-numbers";
import { daysUntilExpiry } from "./format";
import { normalizeMeasurement, normalizeRegion } from "./node-view";
function sortValue(t, type, a, n) {
  const r = nodeStat(t);
  switch (type) {
    case "latency":
      if (isNodeOnline(t)) {
        return normalizeMeasurement(a?.current?.latencyMs);
      }
      return null;
    case "packet-loss":
      if (isNodeOnline(t)) {
        return normalizeMeasurement(a?.current?.packetLossPct);
      }
      return null;
    case "remaining-traffic": {
      const i = t.traffic_stats;
      const s = Number(i?.limit) || 0;
      const o = Number(i?.used ?? i?.monthlyUsed);
      if (
        !i ||
        i.unlimited ||
        i.remaining === -1 ||
        !(s > 0) ||
        !Number.isFinite(o) ||
        i.readState === "error" ||
        i.readState === "no_data"
      ) {
        return null;
      }
      return (Math.max(0, s - o) / s) * 100;
    }
    case "today-traffic": {
      const i = t.traffic_stats;
      const s = i?.today_used ?? i?.today?.used;
      if (s == null || !Number.isFinite(Number(s))) {
        return null;
      }
      return Math.max(0, Number(s));
    }
    case "default":
      return Number(t.top || 0);
    case "cpu": {
      const i = cpuPercent(r);
      if (i === null) {
        return 0;
      }
      return Number(i.toFixed(2));
    }
    case "memory": {
      const i = usagePercent(r?.mem?.virtual);
      if (i === null) {
        return 0;
      }
      return Number(Math.max(0, Math.min(100, i)).toFixed(2));
    }
    case "download":
      return Number(r?.net?.delta?.in) || 0;
    case "upload":
      return Number(r?.net?.delta?.out) || 0;
    case "expiration":
      return daysUntilExpiry(t.expire_time, t.days_until_expiry, n);
    case "name":
      return String(t.name || "")
        .trim()
        .toLowerCase();
    case "total-traffic":
      return (
        (Number(r?.net?.total?.in) || 0) + (Number(r?.net?.total?.out) || 0)
      );
    case "disk-usage":
      return diskPercent(r) ?? 0;
    case "uptime":
      return Number(r?.host?.uptime) || 0;
  }
}
function sortNodes(t, e, a, n, r, i) {
  return t.slice().sort((s, o) => {
    const f = e[s];
    const m = e[o];
    if (n) {
      const g = isNodeOnline(f);
      const b = isNodeOnline(m);
      if (g !== b) {
        if (g) {
          return -1;
        }
        return 1;
      }
    }
    const u = sortValue(f, a.type, r[s], i);
    const c = sortValue(m, a.type, r[o], i);
    if (u === c) {
      return Number(m.top || 0) - Number(f.top || 0);
    }
    if (u === null) {
      return 1;
    }
    if (c === null) {
      return -1;
    }
    const d =
      typeof u === "string" || typeof c === "string"
        ? String(u).localeCompare(String(c), undefined, {
            numeric: true,
            sensitivity: "base",
          })
        : u - c;
    if (a.direction === "asc") {
      return d;
    }
    return -d;
  });
}
export { sortNodes };
const SORT_TYPES = {
  default: "default",
  name: "name",
  cpu: "cpu",
  memory: "memory",
  disk: "disk-usage",
  inSpeed: "download",
  outSpeed: "upload",
  traffic: "total-traffic",
  expiry: "expiration",
  uptime: "uptime",
  latency: "latency",
  loss: "packet-loss",
  remainingTraffic: "remaining-traffic",
  todayTraffic: "today-traffic",
};
export { SORT_TYPES };
function sortSpec(t) {
  return {
    type: SORT_TYPES[t.by],
    direction: t.dir,
  };
}
export { sortSpec };
const SORT_OPTIONS = HomeSort.SORT_OPTIONS;
function sortChoices() {
  return SORT_OPTIONS.map((t) => {
    const e = Object.keys(SORT_TYPES).find((a) => SORT_TYPES[a] === t.type);
    if (!e) {
      throw new Error(`Unmapped official sort: ${t.type}`);
    }
    return {
      key: e,
      defaultDirection: t.direction,
    };
  });
}
export { sortChoices };
function hasActiveFilters(t) {
  return (
    t.groupIds.length > 0 ||
    t.status !== "ALL" ||
    t.expiry !== "" ||
    t.region !== "" ||
    t.tags.length > 0
  );
}
export { hasActiveFilters };
function nodeGroupIds(t) {
  if (Array.isArray(t.group_ids) && t.group_ids.length) {
    return t.group_ids.map((e) => String(e).trim()).filter(Boolean);
  }
  if (
    t.group_id !== undefined &&
    t.group_id !== null &&
    String(t.group_id).trim()
  ) {
    return [String(t.group_id).trim()];
  }
  return ["default"];
}
export { nodeGroupIds };
function nodeTags(t) {
  return (t.data?.tags || [])
    .map((e) => {
      if (typeof e === "string") {
        return e.trim();
      }
      if (e && e.name) {
        return String(e.name).trim();
      }
      return "";
    })
    .filter(Boolean);
}
function matchesFilters(t, e, a) {
  if (
    (e.groupIds.length &&
      !nodeGroupIds(t).some((n) => e.groupIds.includes(n))) ||
    (e.status !== "ALL" &&
      (isNodeOnline(t) ? "ONLINE" : "OFFLINE") !== e.status)
  ) {
    return false;
  }
  if (e.expiry) {
    const n = daysUntilExpiry(t.expire_time, t.days_until_expiry, a);
    if (
      e.expiry === "expired" ? !(n < 0) : !(n >= 0 && n <= Number(e.expiry))
    ) {
      return false;
    }
  }
  if (e.region && normalizeRegion(nodeRegion(t)) !== e.region) {
    return false;
  }
  if (e.tags.length) {
    const n = nodeTags(t);
    if (!e.tags.some((r) => n.includes(r))) {
      return false;
    }
  }
  return true;
}
export { matchesFilters };
function orderGroups(t) {
  const e = Array.isArray(t) ? t : [];
  const a = e.find((r) => r && (r.is_default || r.id === "default")) || {
    id: "default",
    name: "默认分组",
  };
  const n = e
    .filter((r) => r && r.id !== a.id)
    .sort(
      (r, i) =>
        (i.top || 0) - (r.top || 0) ||
        String(r.name || "").localeCompare(String(i.name || "")),
    );
  return [a, ...n];
}
export { orderGroups };
function tagCounts(t, e) {
  const map = new Map();
  for (const n of Object.values(t)) {
    new Set(nodeTags(n)).forEach((r) => map.set(r, (map.get(r) || 0) + 1));
  }
  e.forEach((n) => !map.has(n) && map.set(n, 0));
  return Array.from(map, ([name, count]) => ({
    name,
    count,
  })).sort(
    (n, r) => r.count - n.count || n.name.localeCompare(r.name, "zh-CN"),
  );
}
export { tagCounts };
function matchesSearch(t, e) {
  const a = e.trim().toLowerCase();
  return !a || t.toLowerCase().includes(a);
}
export { matchesSearch };
function groupsFromNodes(t) {
  const map = new Map();
  for (const a of Object.values(t)) {
    const n = a.group_ids?.length ? a.group_ids : [a.group_id || "default"];
    for (const id of n) {
      if (!map.has(id)) {
        map.set(id, {
          id,
          name:
            id === "default" ? a.group_name || "默认分组" : a.group_name || "",
        });
      }
    }
  }
  return orderGroups([...map.values()]);
}
export { groupsFromNodes };
export { SORT_OPTIONS, nodeTags };
