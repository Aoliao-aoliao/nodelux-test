import { toNumber, normalizeQuality } from "./service-core";
import { BusinessTime } from "./business-time";
import { formatDate } from "./format";
const OVERALL_STATUS = {
  operational: {
    label: "运行正常",
  },
  degraded: {
    label: "部分异常",
  },
  outage: {
    label: "服务中断",
  },
  unknown: {
    label: "待确认",
  },
};
export { OVERALL_STATUS };
const QUALITY_STATUS = {
  stable: {
    label: "正常",
    tone: "default",
  },
  degraded: {
    label: "波动",
    tone: "warning",
  },
  critical: {
    label: "故障",
    tone: "critical",
  },
  no_data: {
    label: "无数据",
    tone: "default",
  },
};
export { QUALITY_STATUS };
function formatAvailability(t) {
  const n = toNumber(t);
  if (n === null) {
    return "--";
  }
  return `${Math.max(0, Math.min(100, n)).toFixed(2)}%`;
}
function formatLatency(t) {
  const n = toNumber(t);
  if (n === null) {
    return "暂无";
  }
  if (n >= 1000) {
    return `${(n / 1000).toFixed(2)} s`;
  }
  return `${Math.round(n)} ms`;
}
function formatInZone(t, n) {
  return formatDate(t, {
    timeZone: BusinessTime.ZONE,
    ...n,
  });
}
function formatShortTime(t) {
  const n = toNumber(t);
  if (n === null) {
    return "时间未知";
  }
  return formatInZone(n, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function formatServiceDate(t) {
  const n = toNumber(t);
  if (n === null) {
    return "日期未知";
  }
  return formatInZone(n, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}
function formatServiceTime(t, n = true) {
  const e = toNumber(t);
  if (e === null) {
    return "时间未知";
  }
  return formatInZone(e, {
    month: "numeric",
    day: "numeric",
    ...(n
      ? {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }
      : {}),
  });
}
export { formatServiceTime };
function formatServiceDay(t) {
  const n = toNumber(t);
  if (n === null) {
    return "--";
  }
  return formatInZone(n, {
    month: "numeric",
    day: "numeric",
  });
}
export { formatServiceDay };
function formatClock(t) {
  return formatInZone(t, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
function formatTimeRange(t, n) {
  const e = toNumber(t);
  if (e === null) {
    return "时间未知";
  }
  const r = toNumber(n);
  if (r === null) {
    return `${formatClock(e)} 起`;
  }
  return `${formatClock(e)} 至 ${formatServiceDay(e) === formatServiceDay(r) ? formatClock(r) : formatServiceTime(r)}`;
}
function updatedAgo(t, n = Date.now()) {
  const e = toNumber(t);
  if (e === null) {
    return "更新时间未知";
  }
  const r = Math.max(0, Math.floor(n / 1000) - e);
  if (r < 60) {
    return "刚刚更新";
  }
  if (r < 3600) {
    return `${Math.floor(r / 60)} 分钟前更新`;
  }
  return `${formatShortTime(e)} 更新`;
}
export { updatedAgo };
function formatDurationLong(t) {
  const n = Math.max(0, toNumber(t) || 0);
  if (n < 60) {
    return "不到 1 分钟";
  }
  if (n < 3600) {
    return `${Math.floor(n / 60)} 分钟`;
  }
  if (n < 86400) {
    return `${Math.floor(n / 3600)} 小时 ${Math.floor((n % 3600) / 60)} 分钟`;
  }
  return `${Math.floor(n / 86400)} 天 ${Math.floor((n % 86400) / 3600)} 小时`;
}
export { formatDurationLong };
function qualityClass(t) {
  return `is-quality-${normalizeQuality(t.quality).replace("_", "-")}`;
}
export { qualityClass };
function qualityTooltip(t, heading) {
  const e = QUALITY_STATUS[normalizeQuality(t.quality)];
  return {
    variant: "metric",
    heading,
    primary: `可用率 ${formatAvailability(t.availability)}`,
    details: [
      {
        label: "状态",
        value: e.label,
        tone: e.tone,
      },
      {
        label: "数据覆盖率",
        value: formatAvailability(t.coverage),
        tone: "default",
      },
      {
        label: "平均响应",
        value: formatLatency(t.avg_latency_ms),
        tone: "default",
      },
    ],
  };
}
export { qualityTooltip };
const RANGE_LABELS = {
  "24h": "24 小时",
  "7d": "7 天",
  "90d": "90 天",
};
export { RANGE_LABELS };
export {
  formatServiceDate,
  formatTimeRange,
  formatLatency,
  formatAvailability,
};
