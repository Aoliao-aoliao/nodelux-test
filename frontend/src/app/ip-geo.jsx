import { Fragment } from "react";
function hasCoordinates(t) {
  return (
    typeof t?.latitude === "number" &&
    Number.isFinite(t.latitude) &&
    Math.abs(t.latitude) <= 90 &&
    typeof t.longitude === "number" &&
    Number.isFinite(t.longitude) &&
    Math.abs(t.longitude) <= 180
  );
}
export { hasCoordinates };
const isGeoConflict = (t) => t?.geoStatus === "conflict";
export { isGeoConflict };
const RISK_LABELS = {
  datacenter: "数据中心",
  proxy: "代理",
  vpn: "VPN",
  tor: "Tor",
  anonymous: "匿名",
  threat: "威胁 / 受控主机",
  attacker: "攻击记录",
  abuser: "滥用记录",
};
export { RISK_LABELS };
const RISK_STATE_LABELS = {
  ok: "未检出",
  no: "已检出",
  unknown: "未确定",
};
export { RISK_STATE_LABELS };
const RISK_GROUPS = [
  {
    summary: "代理识别",
    detail: [RISK_LABELS.vpn, RISK_LABELS.proxy, RISK_LABELS.tor].join(" / "),
    fields: ["isVpn", "isProxy", "isTor"],
  },
  {
    summary: RISK_LABELS.abuser,
    detail: `滥用 / ${RISK_LABELS.attacker}`,
    fields: ["isKnownAbuser", "isKnownAttacker"],
  },
  {
    summary: "威胁记录",
    detail: RISK_LABELS.threat,
    fields: ["isThreat", "isCompromised"],
  },
];
export { RISK_GROUPS };
const GEO_CONFLICT_TEXT = "位置待确认（数据源不一致）";
export { GEO_CONFLICT_TEXT };
function GeoAttribution({ items, className }) {
  const i = (items || []).filter((r) => r?.attribution);
  if (i.length) {
    return (
      <p className={`geo-attribution${className ? ` ${className}` : ""}`}>
        位置数据：
        {i.map((r, o) => (
          <Fragment key={`${r.attribution}-${o}`}>
            {o ? " · " : ""}
            {r.attributionUrl && /^https:\/\//.test(r.attributionUrl) ? (
              <a
                href={r.attributionUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {r.attribution}
              </a>
            ) : (
              r.attribution
            )}
          </Fragment>
        ))}
      </p>
    );
  }
  return null;
}
export { GeoAttribution };
