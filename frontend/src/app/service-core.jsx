function textOr(n, e = "") {
  if (typeof n === "string" && n.trim()) {
    return n.trim();
  }
  return e;
}
export { textOr };
function toNumber(n) {
  if (n == null || n === "") {
    return null;
  }
  const e = Number(n);
  if (Number.isFinite(e)) {
    return e;
  }
  return null;
}
function normalizeOverall(n) {
  const e = textOr(n, "unknown").toLowerCase();
  if (["operational", "degraded", "outage", "unknown"].includes(e)) {
    return e;
  }
  return "unknown";
}
export { normalizeOverall };
function normalizeQuality(n) {
  const e = textOr(n, "no_data").toLowerCase();
  if (["stable", "degraded", "critical", "no_data"].includes(e)) {
    return e;
  }
  return "no_data";
}
export { normalizeQuality };
function hasRepresentativeData(n) {
  const e = toNumber(n);
  return e !== null && e >= 80;
}
export { hasRepresentativeData };
const SERVICE_RANGES = ["24h", "7d", "90d"];
export { SERVICE_RANGES };
const RANGE_SECONDS = {
  "24h": 86400,
  "7d": 7 * 86400,
  "90d": 90 * 86400,
};
function normalizeRange(n) {
  if (SERVICE_RANGES.includes(n)) {
    return n;
  }
  return "7d";
}
export { normalizeRange };
function summarizeStatus(n) {
  const services = Array.isArray(n.services) ? n.services : [];
  const current =
    n.current_incident &&
    typeof n.current_incident === "object" &&
    Object.keys(n.current_incident).length
      ? n.current_incident
      : null;
  const recent = Array.isArray(n.recent_incidents) ? n.recent_incidents : [];
  return {
    services,
    current,
    recent,
    state: normalizeOverall(n.overall?.state),
    rep: hasRepresentativeData(n.summary?.coverage_90d),
    more: Math.max(
      0,
      (n.recent_incident_total ?? recent.length) - recent.length,
    ),
  };
}
export { summarizeStatus };
function splitIncidents(n) {
  const notable = n.filter((t) => !t.brief);
  return {
    notable,
    brief: n.length - notable.length,
  };
}
export { splitIncidents };
function countNotableIncidents(n, e, t) {
  const r = (n.generated_at ?? t) - RANGE_SECONDS[e];
  return (n.incidents ?? []).filter(
    (i) => !i.brief && (i.resolved_at ?? Infinity) >= r,
  ).length;
}
export { countNotableIncidents };
export { toNumber };
