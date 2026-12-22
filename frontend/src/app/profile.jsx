const STATUS_LABELS = {
  unlocked: "可用",
  restricted: "受限",
  blocked: "未解锁",
  banned: "被封禁",
  failed: "检测失败",
  unexpected: "响应异常",
  network_error: "网络错误",
  error: "检测错误",
  unknown: "未知",
  ipv6_unsupported: "不支持 IPv6",
};
const GROUP_LABELS = {
  globe: "全球平台",
  tw: "台湾",
  hk: "香港",
  jp: "日本",
  kr: "韩国",
  na: "北美",
  sa: "南美",
  eu: "欧洲",
  afr: "非洲",
  sea: "东南亚",
  oce: "大洋洲",
  ai: "AI 服务",
};
const POPULAR_SERVICES = [
  ["globe:9", "Netflix", "netflix"],
  ["globe:6", "Disney+", "disney"],
  ["globe:1", "Prime Video", "prime"],
  ["globe:21", "YouTube Premium", "youtube"],
  ["globe:12", "Spotify", "spotify"],
  ["globe:14", "TikTok", "tiktok"],
  ["sea:1", "Max", "max"],
  ["globe:16", "Viu", "viu"],
  ["na:17", "Hulu", "hulu"],
  ["globe:13", "Steam", "steam"],
  ["ai:1", "ChatGPT", "openai"],
  ["ai:2", "Claude", "claude"],
  ["ai:4", "Gemini", "gemini"],
  ["ai:3", "Copilot", "copilot"],
];
const SERVICE_INFO = new Map(
  POPULAR_SERVICES.map(([e, title, brand], popular) => [
    e,
    {
      title,
      brand,
      popular,
    },
  ]),
);
const regionNames = new Intl.DisplayNames(["zh-CN"], {
  type: "region",
});
const statusTone = (e) => {
  if (e === "unlocked") {
    return "ok";
  }
  if (["blocked", "banned", "ipv6_unsupported"].includes(e || "")) {
    return "no";
  }
  if (e === "restricted") {
    return "partial";
  }
  return "unknown";
};
const statusLabel = (e) =>
  STATUS_LABELS[e || "unknown"] || STATUS_LABELS.unknown;
export { statusLabel };
function riskFlag(e, t) {
  const r = t.map((o) => e?.[o]);
  if (r.some((o) => o === true)) {
    return "no";
  }
  if (r.every((o) => o === false)) {
    return "ok";
  }
  return "unknown";
}
function countryLabel(e) {
  if (!e) {
    return "—";
  }
  const t = String(e).trim();
  if (/^[\p{L}\p{M}\s()/-]{1,80}$/u.test(t)) {
    return (/^[a-z]{2}$/i.test(t) && regionNames.of(t.toUpperCase())) || t;
  }
  return "—";
}
export { countryLabel };
function formatQueriedAt(e, t = false) {
  const r = Number(e);
  if (!Number.isFinite(r) || r <= 0) {
    return "—";
  }
  return new Date(r).toLocaleString(
    "zh-CN",
    t
      ? {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }
      : {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        },
  );
}
export { formatQueriedAt };
function riskScore(e) {
  if (!e || (e.riskLevel === "unknown" && !e.confidence)) {
    return null;
  }
  const e_riskScore = e.riskScore;
  if (
    typeof e_riskScore === "number" &&
    Number.isFinite(e_riskScore) &&
    e_riskScore >= 0 &&
    e_riskScore <= 100
  ) {
    return e_riskScore;
  }
  return null;
}
export { riskScore };
function countStatuses(e) {
  const t = {
    ok: 0,
    no: 0,
    partial: 0,
    unknown: 0,
  };
  for (const r of e) {
    t[statusTone(r.status)]++;
  }
  return t;
}
export { countStatuses };
function reportShape(e) {
  return JSON.stringify([
    e.family,
    [...(e.groups || [])].sort(),
    e.services.map((t) => t.id).sort(),
  ]);
}
function serviceChange(e) {
  if (!e.previous) {
    return {
      kind: "same",
      changed: false,
      text: "暂无可比记录",
    };
  }
  const status = e.current.status;
  const status_1 = e.previous.status;
  if (status === status_1) {
    return {
      kind: "same",
      changed: false,
      text: "保持不变",
    };
  }
  if (status === "unlocked") {
    return {
      kind: "gain",
      changed: true,
      text:
        statusTone(status_1) === "unknown"
          ? "已确认可用"
          : status_1 === "restricted"
            ? "限制已解除"
            : "恢复可用",
    };
  }
  if (status_1 === "unlocked" && statusTone(status) === "no") {
    return {
      kind: "loss",
      changed: true,
      text: "变为不可用",
    };
  }
  return {
    kind: "shift",
    changed: true,
    text: statusTone(status) === "unknown" ? "本次未确定" : "状态变化",
  };
}
function buildProfileView({ location = null, streaming = null, ...rest } = {}) {
  const report = streaming?.report || null;
  const history = report
    ? [
        report,
        ...(streaming?.history || []).filter((n) => n.id !== report.id),
      ].slice(0, 7)
    : [];
  const comparable = report
    ? history.filter((n) => reportShape(n) === reportShape(report))
    : [];
  const samples = [...comparable].reverse();
  const rows = (report?.services || []).map((current) => {
    const i = SERVICE_INFO.get(current.id);
    return {
      id: current.id,
      title: i?.title || current.name,
      brand: i?.brand,
      popular: i?.popular ?? -1,
      group: current.group,
      groupTitle: GROUP_LABELS[current.group] || current.group,
      current,
      previous:
        comparable[1]?.services.find((u) => u.id === current.id) || null,
      history: samples.map((u) => ({
        at: u.checkedAt,
        service: u.services.find((k) => k.id === current.id),
      })),
    };
  });
  const popular = rows
    .filter((n) => n.popular >= 0)
    .sort((n, i) => n.popular - i.popular);
  return {
    ...rest,
    location,
    report,
    history,
    comparable,
    samples,
    rows,
    popular,
    hasComparison: comparable.length > 1,
    changes: rows.filter((n) => serviceChange(n).changed),
    counts: countStatuses(report?.services || []),
    commonCounts: countStatuses(popular.map((n) => n.current)),
    lastAttempt: streaming?.lastAttempt || null,
    ipHistory: [...(location?.history || [])].reverse(),
  };
}
function previousQuery(e) {
  const t = [...(e?.history ?? [])].reverse();
  const r = t.at(-1);
  return t.at(
    r &&
      Math.floor(Number(r.queriedAt) / 1000) ===
        Math.floor(Number(e?.queriedAt) / 1000)
      ? -2
      : -1,
  );
}
export { previousQuery };
export { statusTone, riskFlag, serviceChange, buildProfileView };
