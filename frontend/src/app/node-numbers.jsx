import {
  TrafficBase,
  trafficPrecisionCategory,
  daysUntilExpiry,
} from "./format";
import { TemperatureModule } from "./shared-utils";
const READ_STATES = {
  ok: "ok",
  loading: "loading",
  pending: "pending",
  no_data: "no-data",
  "no-data": "no-data",
  error: "error",
  timeout: "error",
  unsupported: "unsupported",
};
const readStateCache = new Map();
function readState(e, availability = "ok") {
  const t = READ_STATES[String(e)] ?? "no-data";
  const a = `${t}:${availability}`;
  let r = readStateCache.get(a);
  if (!r) {
    r = Object.freeze({
      readState: t,
      availability,
      error:
        t === "error"
          ? Object.freeze({
              code: "READ_FAILED",
              message: "",
            })
          : null,
    });
    readStateCache.set(a, r);
  }
  return r;
}
function severityFromQuality(e) {
  switch (e) {
    case "no-data":
      return "unknown";
    case "good":
      return "ok";
    case "warning":
      return "warn";
    default:
      return "critical";
  }
}
export { severityFromQuality };
function finiteOrNull(e) {
  if (typeof e === "number" && Number.isFinite(e)) {
    return e;
  }
  return null;
}
const TrafficBase_ = TrafficBase;
const CYCLES = {
  monthly: "monthly",
  quarterly: "quarterly",
  semiannual: "semiannual",
  yearly: "yearly",
  two_yearly: "two-yearly",
  three_yearly: "three-yearly",
  custom: "custom",
  one_time: "one-time",
  once: "one-time",
};
function normalizeCycle(e) {
  return CYCLES[String(e)] ?? "unknown";
}
export { normalizeCycle };
function trafficPeriod(e) {
  if (!e) {
    return null;
  }
  const n = normalizeCycle(e.period_type);
  return {
    kind:
      n === "monthly"
        ? "monthly"
        : n === "custom"
          ? "custom"
          : n === "one-time"
            ? "one-time"
            : n !== "unknown" || e.period_type === "billing"
              ? "billing"
              : "unknown",
    billingCycle: n === "unknown" ? null : n,
    days: e.period_days ?? null,
    resetDay: e.reset_day ?? null,
    resetMinute: e.reset_minute ?? null,
    timeZone: e.reset_timezone ?? null,
    startAt: e.period_start && e.period_start > 0 ? e.period_start : null,
    endAt: e.period_end && e.period_end > 0 ? e.period_end : null,
  };
}
function trafficPrecision(e) {
  const n = e?.precision;
  if (!n && !e?.period_fallback) {
    return null;
  }
  const t = ["exact", "pending", "scheduled", "degraded", "legacy"];
  const state =
    n?.state === "ready"
      ? n.boundary_quality === "degraded"
        ? "degraded"
        : n.boundary_quality === "legacy"
          ? "legacy"
          : ["exact", "aligned"].includes(n.boundary_quality ?? "")
            ? "exact"
            : "unknown"
      : (t.find((l) => l === n?.state) ?? "unknown");
  const boundaryQuality =
    n?.boundary_quality === "aligned"
      ? "exact"
      : (["exact", "degraded", "legacy"].find(
          (l) => l === n?.boundary_quality,
        ) ?? "unknown");
  const o = trafficPrecisionCategory(e);
  const category =
    o === "offline_no_data"
      ? "offline-no-data"
      : o === "awaiting_report"
        ? "awaiting-report"
        : o === "data_error"
          ? "data-error"
          : o === "time_zone_changed"
            ? "time-zone-changed"
            : null;
  const message =
    typeof n?.message === "string" && n.message.trim()
      ? n.message.trim()
      : null;
  const notices = [];
  switch (category) {
    case "time-zone-changed":
      notices.push("time-zone-changed");
      break;
    case "data-error":
      notices.push("data-unavailable");
      break;
    case "offline-no-data":
      notices.push("offline-no-data");
      break;
    case "awaiting-report":
      notices.push("awaiting-report");
      break;
    default:
      if (boundaryQuality === "degraded" || state === "degraded") {
        notices.push(
          n?.mode === "carry" ? "history-incomplete" : "boundary-estimated",
        );
      }
  }
  if (e?.period_fallback === "billing_expired") {
    notices.push("billing-expired");
  } else if (e?.period_fallback === "billing_missing") {
    notices.push("billing-missing");
  }
  const effectiveAt =
    n?.effective_at != null && Number.isFinite(Number(n.effective_at))
      ? Number(n.effective_at)
      : null;
  if (
    effectiveAt !== null &&
    (n?.requested_reset_day !== e?.reset_day ||
      (n?.requested_reset_minute ?? 0) !== (e?.reset_minute ?? 0))
  ) {
    notices.push("reset-scheduled");
  }
  return {
    state,
    boundaryQuality,
    category,
    message,
    effectiveAt,
    notices,
    countedSince:
      boundaryQuality === "degraded" && n?.mode !== "carry"
        ? (n?.captured_at ?? null)
        : null,
  };
}
function usageLevel(e) {
  if (e >= 90) {
    return "error";
  }
  if (e >= 80) {
    return "warning";
  }
  return "normal";
}
function trafficUsage(e) {
  const n = String(e?.readState || "ok");
  const failed = !!e && (n === "error" || n === "no_data");
  const a = Number(e?.used || e?.monthlyUsed || 0);
  const r = Number(e?.limit || 0);
  const o = !!e && (e.unlimited === true || r === 0 || e.remaining === -1);
  const barPercent = o ? 100 : r > 0 ? Math.min(100, (a / r) * 100) : 0;
  const d = e ? e.today_used != null || e.today?.used != null : false;
  const usedIn =
    e?.used_in != null && Number.isFinite(Number(e.used_in))
      ? Number(e.used_in)
      : null;
  const usedOut =
    e?.used_out != null && Number.isFinite(Number(e.used_out))
      ? Number(e.used_out)
      : null;
  return {
    missing: !e,
    readState: n,
    failed,
    used: a,
    limit: r,
    unlimited: o,
    ratio: Math.round(Number(e?.ratio || 0)),
    barPercent,
    level: o ? "unlimited" : usageLevel(barPercent),
    todayUsed: d
      ? Math.max(0, Number(e.today_used ?? e.today.used) || 0)
      : null,
    usedIn,
    usedOut,
  };
}
export { trafficUsage };
function detailTrafficUsage(e) {
  const n = e.remaining === -1 && e.limit === 0;
  const used = Math.max(0, Number(e.used) || 0);
  const limit = Math.max(0, Number(e.limit) || 0);
  const ratio = n
    ? 0
    : Number(
        (e.limit && e.limit > 0
          ? Math.max(0, Math.min(100, (Number(e.used) / e.limit) * 100))
          : 0
        ).toFixed(0),
      );
  return {
    unlimited: n,
    used,
    limit,
    ratio,
  };
}
function trafficReading(e, n = "home", t = "ok") {
  const a = trafficUsage(e);
  const r = n === "detail" && e ? detailTrafficUsage(e) : null;
  const o =
    !!e && (n === "home" ? !a.failed : !e.readState || e.readState === "ok");
  const u = e ? (n === "home" ? a.unlimited : r.unlimited) : null;
  const d = o ? (n === "home" ? a.used : r.used) : null;
  const i = !e || u ? null : n === "home" ? a.limit : r.limit;
  const usedToLimitRatio = d !== null && i !== null && i > 0 ? d / i : null;
  const usage =
    usedToLimitRatio === null
      ? null
      : n === "home"
        ? Math.min(100, usedToLimitRatio * 100)
        : Number.isFinite(r.ratio)
          ? r.ratio
          : null;
  const m = usage === null ? null : usageLevel(usage);
  return {
    unitBase: TrafficBase_.normalize(e?.unit_base),
    ...readState(e ? e.readState || "ok" : "no_data", t),
    used: d,
    limit: i,
    remaining: d !== null && i !== null ? Math.max(0, i - d) : null,
    usage,
    usedToLimitRatio,
    overLimit: usedToLimitRatio === null ? null : usedToLimitRatio > 1,
    unlimited: u,
    inUsed: o ? a.usedIn : null,
    outUsed: o ? a.usedOut : null,
    todayUsed: o ? a.todayUsed : null,
    period: trafficPeriod(e),
    resetAt: e?.next_reset || null,
    resetTimeZone: e?.reset_timezone || null,
    precision: trafficPrecision(e),
    severity: o
      ? u
        ? "ok"
        : m === "error"
          ? "critical"
          : m === "warning"
            ? "warn"
            : m === "normal"
              ? "ok"
              : "unknown"
      : "unknown",
  };
}
export { trafficReading };
function nonNegative(e) {
  if (typeof e === "number" && Number.isFinite(e) && e >= 0) {
    return e;
  }
  return null;
}
export { nonNegative };
function nodeStat(e) {
  if (e.stat && typeof e.stat === "object") {
    return e.stat;
  }
  return null;
}
export { nodeStat };
function isNodeOnline(e) {
  const n = nodeStat(e);
  return !!n && n.offline !== true;
}
export { isNodeOnline };
function cpuPercent(e) {
  const n = nonNegative(e?.cpu?.multi);
  if (n === null) {
    return null;
  }
  return n * 100;
}
function usagePercent(e) {
  if (!e) {
    return null;
  }
  const n = nonNegative(e.used);
  const t = nonNegative(e.total);
  if (t === 0) {
    return null;
  }
  if (n !== null && t !== null) {
    return (n / t) * 100;
  }
  return nonNegative(e.usedPercent);
}
function cpuCores(e) {
  const n = Math.max(0, parseInt(String(e?.cpu?.cores ?? 0), 10) || 0);
  const t = Array.isArray(e?.cpu?.single) ? e.cpu.single.length : 0;
  if (n > 0) {
    return n;
  }
  return t;
}
function diskSummary(e) {
  const n = e?.diskSummary;
  if (n && Number(n.total) > 0) {
    return {
      used: Number(n.used) || 0,
      total: Number(n.total),
      free: n.free,
    };
  }
  return null;
}
function diskPercent(e) {
  return (
    nonNegative(e?.fullestDisk?.percent) ??
    nonNegative(e?.diskSummary?.usedPercent) ??
    usagePercent(e?.diskSummary)
  );
}
const KNOWN_DISTROS = [
  "ubuntu",
  "debian",
  "centos",
  "fedora",
  "redhat",
  "rhel",
  "suse",
  "opensuse",
  "arch",
  "alpine",
  "rocky",
  "alma",
  "mint",
  "windows",
  "darwin",
  "macos",
  "android",
  "docker",
  "freebsd",
  "openbsd",
];
function platformLabel(e) {
  const n = e?.host?.platform ? String(e.host.platform).trim() : "";
  const t = e?.host?.platformVersion
    ? String(e.host.platformVersion).trim()
    : "";
  if (t) {
    const a = t.toLowerCase();
    if (KNOWN_DISTROS.some((r) => a.includes(r))) {
      return t;
    }
    if (n && n.toLowerCase() !== "linux") {
      return `${n} ${t}`;
    }
    return t;
  }
  return n;
}
export { platformLabel };
const OS_ICON_RULES = [
  ["ubuntu", ["ubuntu"]],
  ["debian", ["debian"]],
  ["redhat", ["red hat", "redhat", "rhel"]],
  ["centos", ["centos"]],
  ["fedora", ["fedora"]],
  ["opensuse", ["opensuse", "suse"]],
  ["archlinux", ["arch linux", "arch"]],
  ["alpinelinux", ["alpine linux", "alpine"]],
  ["rockylinux", ["rocky linux", "rocky"]],
  ["almalinux", ["alma linux", "alma"]],
  ["linuxmint", ["linux mint", "mint"]],
  ["freebsd", ["freebsd"]],
  ["openbsd", ["openbsd"]],
  ["windows", ["windows server", "windows"]],
  ["apple", ["darwin", "macos", "mac", "osx", "apple"]],
  ["android", ["android"]],
  ["docker", ["docker"]],
  ["linux", ["linux"]],
];
function osIconKey(e) {
  if (!e) {
    return null;
  }
  const n = e.toLowerCase();
  for (const [t, a] of OS_ICON_RULES) {
    if (a.some((r) => n.includes(r))) {
      return t;
    }
  }
  return null;
}
export { osIconKey };
function nodeRegion(e) {
  const n = e.data?.location;
  return (n && (n.code || n.country?.code)) || "UNKNOWN";
}
export { nodeRegion };
function countryCode(e) {
  const n = String(e || "")
    .trim()
    .toUpperCase();
  const t = n === "UK" ? "GB" : n;
  if (/^[A-Z]{2}$/.test(t) && t !== "LO" && t !== "OT") {
    return t;
  }
  return null;
}
export { countryCode };
function protocolBadge(e) {
  const n = e ? String(e).trim().toLowerCase() : "";
  switch (n) {
    case "ipv4":
      return {
        label: "IPv4",
        className: "protocol-badge-ipv4",
      };
    case "ipv6":
      return {
        label: "IPv6",
        className: "protocol-badge-ipv6",
      };
    case "dual":
      return {
        label: "双栈",
        className: "protocol-badge-dual",
      };
    default:
      return null;
  }
}
export { protocolBadge };
function loadSummary(e) {
  const n = e?.diagnostics?.load_status?.cpu;
  if (n && n.state === "supported" && typeof n.detail === "string") {
    const t = n.detail.match(/Load\s*Avg[:\s]*([0-9.,\s]+)/i);
    if (t) {
      return `Load ${t[1].replace(/,\s*/g, " ").trim()}`;
    }
  }
  return "";
}
const primaryTemperature = TemperatureModule.primaryTemperatureValue;
export { primaryTemperature };
function temperatureLabel(e) {
  const n = primaryTemperature(e);
  if (n) {
    return `${n.kind === "gpu" ? "GPU" : "CPU"} ${n.t.toFixed(1)}°C`;
  }
  return "";
}
function sensorSummary(e) {
  const n = e?.diagnostics;
  const t = [];
  const a = temperatureLabel(n?.temperature_sensors);
  if (a) {
    t.push(a);
  }
  const r = n?.fan_sensors;
  if (r && r.state === "supported" && Array.isArray(r.items)) {
    const o = r.items.find((u) => u && typeof u.rpm === "number" && u.rpm > 0);
    if (o) {
      t.push(`Fan ${Math.round(o.rpm)} RPM`);
    }
  }
  return t.join(" · ");
}
export { sensorSummary };
const clampPercent = (e) => Math.min(100, Math.max(0, e ?? 0));
const USAGE_THRESHOLDS = {
  cpuMem: {
    warn: 60,
    danger: 80,
  },
  disk: {
    warn: 80,
    danger: 90,
  },
};
function thresholdLevel(e, n) {
  if (e !== null) {
    if (n === USAGE_THRESHOLDS.disk) {
      if (e >= n.danger) {
        return "danger";
      }
      if (e >= n.warn) {
        return "warn";
      }
      return undefined;
    }
    if (e > n.danger) {
      return "danger";
    }
    if (e > n.warn) {
      return "warn";
    }
    return undefined;
  }
}
function nodeNumbers(e, n) {
  const t = nodeStat(e);
  const online = isNodeOnline(e);
  const cpu = cpuPercent(t);
  const o = usagePercent(t?.mem?.virtual);
  const mem = o === null ? null : clampPercent(o);
  const memUsed = nonNegative(t?.mem?.virtual?.used);
  const memTotal = nonNegative(t?.mem?.virtual?.total);
  const swapTotal = nonNegative(t?.mem?.swap?.total);
  const l = diskSummary(t);
  const disk = l
    ? {
        used: l.used,
        total: l.total,
        free:
          typeof l.free === "number" ? l.free : Math.max(0, l.total - l.used),
      }
    : null;
  const daysLeft = daysUntilExpiry(e.expire_time, e.days_until_expiry, n);
  return {
    online,
    region: nodeRegion(e),
    groupIds:
      Array.isArray(e.group_ids) && e.group_ids.length
        ? e.group_ids.map(String)
        : e.group_id
          ? [String(e.group_id)]
          : ["default"],
    cpu,
    cores: cpuCores(t),
    mem,
    memUsed,
    memTotal,
    memAvailable:
      typeof t?.mem?.virtual?.available === "number"
        ? t.mem.virtual.available
        : memTotal !== null && memUsed !== null
          ? Math.max(0, memTotal - memUsed)
          : null,
    swapUsed: nonNegative(t?.mem?.swap?.used),
    swapTotal,
    hasSwap: (swapTotal ?? 0) > 0,
    disk,
    diskPct: diskPercent(t),
    netIn: nonNegative(t?.net?.delta?.in),
    netOut: nonNegative(t?.net?.delta?.out),
    totalIn: nonNegative(t?.net?.total?.in),
    totalOut: nonNegative(t?.net?.total?.out),
    daysLeft,
    expireLevel: daysLeft < 0 ? "error" : daysLeft <= 7 ? "warning" : null,
  };
}
export {
  TrafficBase_ as TrafficBase,
  USAGE_THRESHOLDS,
  finiteOrNull,
  cpuPercent,
  usagePercent,
  nodeNumbers,
  diskPercent,
  readState,
  usageLevel,
  thresholdLevel,
  detailTrafficUsage,
  loadSummary,
};
