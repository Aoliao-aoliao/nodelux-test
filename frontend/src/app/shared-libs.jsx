const nodeMetricsModule = {
  exports: {},
};
function nonNegativeNumber(n) {
  if (typeof n === "number" && Number.isFinite(n) && n >= 0) {
    return n;
  }
  return null;
}
function cpuPercent(n) {
  const t = nonNegativeNumber(n && n.multi);
  if (t === null) {
    return null;
  }
  return t * 100;
}
function capacityPercent(n) {
  if (!n || typeof n !== "object") {
    return null;
  }
  const t = nonNegativeNumber(n.used);
  const e = nonNegativeNumber(n.total);
  if (e === 0) {
    return null;
  }
  if (t !== null && e !== null) {
    return (t / e) * 100;
  }
  return nonNegativeNumber(n.usedPercent);
}
function isOffline(n) {
  return n === false || n === 0 || !!(n && n.offline === true);
}
function diskReading(n, whole) {
  const e = n?.mount || "";
  const r = e === "/" || /^c:[\\/]?$/i.test(e);
  const used = nonNegativeNumber(n?.used);
  const total = nonNegativeNumber(n?.total);
  if (
    used !== null &&
    total > 0 &&
    nonNegativeNumber(whole?.total) > 0 &&
    total !== whole.total
  ) {
    return {
      name: r ? "系统盘" : e,
      capacity: {
        used,
        total,
        free: nonNegativeNumber(n.free),
      },
      whole,
    };
  }
  return {
    name: r ? "" : e,
    capacity: whole || null,
    whole: null,
  };
}
function shortDiskName(n) {
  if (typeof n !== "string") {
    return "";
  }
  const t = n.trim();
  if (!t) {
    return "";
  }
  const e = t.replace(/[\\/]+$/, "");
  if (!e || /^[a-z]:$/i.test(e)) {
    return t;
  }
  if (e.startsWith("/") && e.indexOf("/", 1) === -1 && !e.includes("\\")) {
    return e;
  }
  const r = e.split(/[\\/]/).filter(Boolean);
  if (r.length > 1) {
    return r[r.length - 1];
  }
  return e;
}
function diskOverview(n) {
  const t = n?.fullestDisk;
  const percent =
    nonNegativeNumber(t?.percent) ??
    nonNegativeNumber(n?.diskSummary?.usedPercent) ??
    capacityPercent(n?.diskSummary);
  const r = isOffline(n) ? "" : diskReading(t, n?.diskSummary).name;
  return {
    percent,
    heading: r ? `硬盘 · ${r}` : "硬盘",
    tone:
      isOffline(n) || percent === null
        ? ""
        : percent >= 90
          ? "critical"
          : percent >= 80
            ? "warn"
            : "ok",
  };
}
nodeMetricsModule.exports = {
  diskReading,
  shortDiskName,
  diskOverview,
  nonNegativeNumber,
  cpuPercent,
  capacityPercent,
  isOffline,
};
const NodeMetrics = nodeMetricsModule.exports;
export { NodeMetrics };
const uptimeModule = {
  exports: {},
};
function formatUptime(n) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    return "--";
  }
  if (n >= 86400) {
    return `${Math.floor(n / 86400)}天`;
  }
  if (n >= 3600) {
    return `${Math.floor(n / 3600)}小时`;
  }
  if (n >= 60) {
    return `${Math.floor(n / 60)}分钟`;
  }
  return "不足1分钟";
}
uptimeModule.exports = {
  formatUptime,
};
const UptimeFormat = uptimeModule.exports;
export { UptimeFormat };
const platformInfoModule = {
  exports: {},
};
(() => {
  const n = [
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
  function computePlatformInfo(e) {
    const raw = e;
    const i = e?.platform ? String(e.platform).trim() : "";
    const o = e?.platformVersion ? String(e.platformVersion).trim() : "";
    const platform = i || null;
    const version = o || null;
    let display = "";
    if (version) {
      const s = version.toLowerCase();
      if (n.some((m) => s.includes(m))) {
        display = version;
      } else if (platform && platform.toLowerCase() !== "linux") {
        display = `${platform} ${version}`;
      } else {
        display = version;
      }
    } else {
      if (platform) {
        display = platform;
      }
    }
    return {
      raw,
      platform,
      version,
      display,
    };
  }
  if (typeof platformInfoModule !== "undefined" && platformInfoModule.exports) {
    platformInfoModule.exports = {
      computePlatformInfo,
    };
  } else {
    window.PlatformInfo = {
      computePlatformInfo,
    };
  }
})();
const PlatformInfo = platformInfoModule.exports;
export { PlatformInfo };
const metricFormatterModule = {
  exports: {},
};
class SpeedFormat {
  static formatCompactCount(t) {
    const e = Number(t);
    if (!Number.isFinite(e)) {
      return "---";
    }
    const r = Math.max(0, Math.floor(e));
    if (r < 1000) {
      return String(r);
    }
    const i = [
      {
        threshold: 1000000000,
        suffix: "B",
      },
      {
        threshold: 1000000,
        suffix: "M",
      },
      {
        threshold: 1000,
        suffix: "k",
      },
    ];
    for (const o of i) {
      if (r >= o.threshold) {
        const a = (r / o.threshold).toFixed(1);
        return `${a.endsWith(".0") ? a.slice(0, -2) : a}${o.suffix}`;
      }
    }
    return String(r);
  }
  static formatSpeed(t, e = {}) {
    const r =
      typeof window !== "undefined" && window.TRAFFIC_SPEED_UNIT === "bytes";
    if (!isFinite(t) || isNaN(t) || t <= 0) {
      return {
        value: "0",
        unit: r ? "B/s" : "bps",
        scale: "small",
      };
    }
    if (
      typeof window !== "undefined" &&
      window.TrafficUnitFormatter &&
      typeof window.TrafficUnitFormatter.formatSpeed === "function"
    ) {
      try {
        const p = window.TrafficUnitFormatter.formatSpeed(t, {
          precision: e.precision,
        });
        const scale =
          e.scale === "auto" || !e.scale ? this.detectTrafficScale(t) : e.scale;
        return {
          value: p.value,
          unit: p.unit,
          scale,
        };
      } catch (error) {
        console.warn(
          "TrafficUnitFormatter.formatSpeed() 调用失败，使用降级逻辑",
          error,
        );
      }
    }
    const i = r ? 1024 : 1000;
    const o = r
      ? ["B/s", "KB/s", "MB/s", "GB/s", "TB/s", "PB/s", "EB/s", "ZB/s", "YB/s"]
      : ["bps", "Kbps", "Mbps", "Gbps", "Tbps", "Pbps", "Ebps", "Zbps", "Ybps"];
    const a = r ? t : t * 8;
    const u = Math.floor(Math.log(Math.abs(a)) / Math.log(i));
    const c = Math.min(u, o.length - 1);
    const s = a / i ** c;
    const l =
      e.scale === "auto" || !e.scale ? this.detectTrafficScale(t) : e.scale;
    const m =
      e.precision !== undefined ? e.precision : this.getSmartPrecision(s, c, l);
    const d = s.toFixed(m);
    return {
      value: parseFloat(d).toString(),
      unit: o[c],
      scale: l,
    };
  }
  static formatBytes(t, e = {}) {
    if (!isFinite(t) || isNaN(t) || t === 0) {
      return {
        value: "0",
        unit: "B",
        scale: "small",
      };
    }
    const r = 1024;
    const i = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
    const o = Math.floor(Math.log(Math.abs(t)) / Math.log(r));
    const a = Math.min(o, i.length - 1);
    const u = t / r ** a;
    const c =
      e.scale === "auto" || !e.scale ? this.detectTrafficScale(t) : e.scale;
    const s =
      e.precision !== undefined ? e.precision : this.getSmartPrecision(u, a, c);
    const l = u.toFixed(s);
    return {
      value: parseFloat(l).toString(),
      unit: i[a],
      scale: c,
    };
  }
  static formatPercentage(t, e = 1) {
    if (isNaN(t)) {
      return {
        value: "0",
        unit: "%",
      };
    }
    const i = Math.max(0, Math.min(100, t)).toFixed(e);
    return {
      value: parseFloat(i).toString(),
      unit: "%",
    };
  }
  static formatUptime(t) {
    if (!t || isNaN(t) || t <= 0) {
      return {
        value: "0",
        unit: "天",
      };
    }
    const e = Math.floor(t / 86400);
    const r = Math.floor((t % 86400) / 3600);
    const i = Math.floor((t % 3600) / 60);
    if (e > 0) {
      return {
        value: e.toString(),
        unit: "天",
      };
    }
    if (r > 0) {
      return {
        value: r.toString(),
        unit: "小时",
      };
    }
    return {
      value: Math.max(1, i).toString(),
      unit: "分钟",
    };
  }
  static applyToElement(t, e, r = "medium") {
    if (!(!t || !e)) {
      t.textContent = e.value;
      t.setAttribute("data-unit", e.unit);
      if (
        !t.classList.contains("metric-display") &&
        !t.classList.contains("metric-number")
      ) {
        t.classList.add("metric-display");
      }
      t.classList.remove("large", "medium", "small");
      t.classList.add(r);
    }
  }
  static updateElements(t, e, r = "speed", i = "medium") {
    const o = document.querySelectorAll(t);
    if (o.length === 0) {
      return;
    }
    let a;
    switch (r) {
      case "speed":
        a = this.formatSpeed(e);
        break;
      case "bytes":
        a = this.formatBytes(e);
        break;
      case "percentage":
        a = this.formatPercentage(e);
        break;
      case "uptime":
        a = this.formatUptime(e);
        break;
      default:
        console.warn(`Unknown format type: ${r}`);
        return;
    }
    o.forEach((u) => {
      this.applyToElement(u, a, i);
    });
  }
  static detectTrafficScale(t) {
    const e = Math.abs(t);
    const r = 1024;
    if (e < r ** 3) {
      return "small";
    }
    if (e < r ** 4) {
      return "medium";
    }
    if (e < r ** 6) {
      return "large";
    }
    return "enterprise";
  }
  static getSmartPrecision(t, e, r) {
    const i =
      {
        small: 2,
        medium: 1,
        large: 1,
        enterprise: 0,
      }[r] || 1;
    if (e >= 7) {
      return Math.min(i + 1, 3);
    }
    if (e >= 5 || t < 1) {
      return Math.min(i + 1, 2);
    }
    if (t < 10 && i > 0) {
      return i;
    }
    if (t >= 100) {
      return Math.max(i - 1, 0);
    }
    return i;
  }
  static getAdaptiveAnimationConfig(t, e) {
    const r = Math.max(Math.abs(t), Math.abs(e));
    const i = this.detectTrafficScale(r);
    return {
      ...{
        small: {
          duration: 800,
          updateInterval: 200,
          animSpeed: "normal",
        },
        medium: {
          duration: 600,
          updateInterval: 150,
          animSpeed: "fast",
        },
        large: {
          duration: 400,
          updateInterval: 100,
          animSpeed: "fast",
        },
        enterprise: {
          duration: 300,
          updateInterval: 80,
          animSpeed: "fast",
        },
      }[i],
      scale: i,
      precision: this.getSmartPrecision(r, 0, i),
    };
  }
  static formatSpeedHTML(t, e = {}) {
    const r = this.formatSpeed(t, e);
    return `${r.value} <span class="metric-unit">${r.unit}</span>`;
  }
  static formatBytesHTML(t, e = {}) {
    const r = this.formatBytes(t, e);
    return `${r.value} <span class="metric-unit">${r.unit}</span>`;
  }
}
if (typeof window !== "undefined") {
  window.MetricFormatter = SpeedFormat;
}
if (typeof window !== "undefined") {
  window.formatSpeedNew = (n, t) => SpeedFormat.formatSpeed(n, t);
  window.formatBytesNew = (n, t) => SpeedFormat.formatBytes(n, t);
  window.detectTrafficScale = (n) => SpeedFormat.detectTrafficScale(n);
  window.getAdaptiveAnimationConfig = (n, t) =>
    SpeedFormat.getAdaptiveAnimationConfig(n, t);
  window.METRIC_FORMATTER_AVAILABLE = true;
  window.METRIC_FORMATTER_VERSION = "2.0";
}
if (
  typeof metricFormatterModule !== "undefined" &&
  metricFormatterModule.exports
) {
  metricFormatterModule.exports = SpeedFormat;
}
const MetricFormatter = metricFormatterModule.exports;
export { MetricFormatter };
const moneyModule = {
  exports: {},
};
((n) => {
  const e = Object.freeze({
    CNY: "¥",
    USD: "$",
    EUR: "€",
    GBP: "£",
    HKD: "HK$",
    JPY: "JP¥",
  });
  function normalizeCurrency(s) {
    return (
      String(s ?? "")
        .trim()
        .toUpperCase() || "CNY"
    );
  }
  function currencySign(s) {
    return e[normalizeCurrency(s)] || "";
  }
  function formatMoney(s, l, m) {
    if (s == null || s === "") {
      return "";
    }
    const d = Number(s);
    if (!Number.isFinite(d)) {
      return "";
    }
    const p = m && Number.isInteger(m.digits) ? m.digits : 2;
    const w = d.toLocaleString("zh-CN", {
      minimumFractionDigits: p,
      maximumFractionDigits: p,
    });
    const b = normalizeCurrency(l);
    const N = e[b];
    if (N) {
      return N + w;
    }
    return `${w} ${b}`;
  }
  function formatDisplay(s, l) {
    return formatMoney(s, "CNY", l);
  }
  function formatReference(s, l, m) {
    if (normalizeCurrency(l) === "CNY" || Number(s) === 0) {
      return "";
    }
    const d = formatDisplay(s, m);
    if (d) {
      return `≈ ${d}`;
    }
    return "";
  }
  const c = Object.freeze({
    DISPLAY_CURRENCY: "CNY",
    normalizeCurrency,
    currencySign,
    formatMoney,
    formatDisplay,
    formatReference,
  });
  if (typeof moneyModule !== "undefined" && moneyModule.exports) {
    moneyModule.exports = c;
  } else if (n) {
    n.MoneyFormat = c;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined);
const MoneyFormat = moneyModule.exports;
export { MoneyFormat };
