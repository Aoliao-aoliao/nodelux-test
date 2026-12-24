import {
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
  Fragment,
} from "react";
import { HopGeo } from "./world-map";
import { Icon } from "./Icon";
import { toast } from "./ui-core";
import { WorldMap, RouteLabels, WORLD_OUTLINE_URL } from "./world-outline";
import { WORLD_OUTLINE_DETAIL_URL } from "./world-outline-detail";
import { apiFetch } from "./http";
import { copyText } from "./clipboard";
import { saveBlob } from "./save-blob";
import { flagUrl } from "./flag-assets";
import { BusinessTime } from "./business-time";
const {
  isHopLocationReliable,
  isCloudUnderlaySquatHop,
  canonicalHopCity,
  CITY_STATE_CENTERS,
} = HopGeo;
const regionNames =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["zh-CN"], {
        type: "region",
      })
    : null;
const TELECOM_TAGS = new Set([
  "cn2-gia",
  "cn2_gia",
  "cmin2",
  "cm-cmin2",
  "9929",
  "cu-9929",
  "cuvip",
  "cn2-gt",
  "cn2_gt",
  "ct-ctgnet",
]);
const UNICOM_TAGS = new Set([
  "163",
  "4837",
  "169",
  "ct-163",
  "cu-4837",
  "cu-10099",
  "cm-domestic",
  "telecom",
  "unicom",
  "mobile",
]);
const CMI_TAGS = new Set(["cmi", "cm-cmi"]);
const PREMIUM_RE =
  /cn2\s*gia|cmin2|9929|as4809|as9929|as58807|cuvip|cn2\s*gt|ctgnet|as23764/i;
const BACKBONE_RE =
  /\b163\b|\b4837\b|as4134|as4837|as9808|as10099|chinanet|cmnet/i;
const INTL_RE =
  /\bcmi\b|as58453|as2914|as174|as1299|as3356|as6939|as13335|as3491|as2516|as4637|as9304|as6461|as3257|\bntt\b|cogent|telia|arelion|twelve99|lumen|cloudflare|pccw|kddi|zayo|\bgtt\b|leaseweb/i;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const LINE_LABELS = {
  "cn2-gia": "CN2 GIA",
  cn2_gia: "CN2 GIA",
  "cn2-gt": "CN2 GT",
  cn2_gt: "CN2 GT",
  "ct-ctgnet": "CTGNet",
  "cu-9929": "9929",
  9929: "9929",
  "cm-cmin2": "CMIN2",
  cmin2: "CMIN2",
  "ct-163": "电信 163",
  163: "电信 163",
  "cu-4837": "4837",
  4837: "4837",
  "cu-10099": "联通 CUG",
  "cm-cmi": "移动 CMI",
  cmi: "移动 CMI",
  "cm-domestic": "移动国内",
  "intl-direct": "国际直连",
  "intl-ntt": "NTT",
  "intl-pccw": "PCCW",
  "intl-telia": "Telia",
  "intl-cogent": "Cogent",
  "intl-lumen": "Lumen",
  "intl-he": "HE",
  "intl-gtt": "GTT",
  "intl-zayo": "Zayo",
  "intl-telstra": "Telstra",
  "intl-kddi": "KDDI",
  "intl-hgc": "HGC",
};
const CARRIER_LABELS = {
  "cn2-gia": "电信精品直连 · AS4809",
  cn2_gia: "电信精品直连 · AS4809",
  "cn2-gt": "电信企业专线 · AS4809",
  cn2_gt: "电信企业专线 · AS4809",
  "ct-ctgnet": "电信国际优化 · AS23764",
  "cu-9929": "联通精品直连 · AS9929",
  9929: "联通精品直连 · AS9929",
  "cm-cmin2": "移动精品直连 · AS58807",
  cmin2: "移动精品直连 · AS58807",
  "ct-163": "电信普通骨干 · AS4134",
  163: "电信普通骨干 · AS4134",
  "cu-4837": "联通普通骨干 · AS4837",
  4837: "联通普通骨干 · AS4837",
  "cu-10099": "联通国际骨干 · AS10099",
  "cm-cmi": "移动国际互联 · AS58453",
  cmi: "移动国际互联 · AS58453",
  "cm-domestic": "移动国内骨干 · AS9808",
  "intl-direct": "国际直连路由",
  "intl-ntt": "NTT 亚太骨干 · AS2914",
  "intl-pccw": "PCCW 亚太骨干 · AS3491",
  "intl-telia": "Arelion 欧亚骨干 · AS1299",
  "intl-cogent": "Cogent 国际骨干 · AS174",
  "intl-lumen": "Lumen 跨洋骨干 · AS3356",
  "intl-he": "HE 国际互联 · AS6939",
  "intl-gtt": "GTT 国际骨干 · AS3257",
  "intl-zayo": "Zayo 国际骨干 · AS6461",
  "intl-telstra": "Telstra 亚太骨干 · AS4637",
  "intl-kddi": "KDDI 亚太骨干 · AS2516",
  "intl-hgc": "HGC 亚太骨干 · AS9304",
};
function regionName(e) {
  const n = String(e || "")
    .trim()
    .toUpperCase();
  if (/^[A-Z]{2}$/.test(n) && n !== "LO" && n !== "OT") {
    return flagUrl(n);
  }
  return null;
}
function regionShort(e) {
  const n = String(e || "")
    .trim()
    .toUpperCase();
  if (!n) {
    return "";
  }
  if (n === "HK") {
    return "香港";
  }
  if (n === "TW") {
    return "台湾";
  }
  if (n === "MO") {
    return "澳门";
  }
  try {
    return regionNames?.of(n) || n;
  } catch {
    return n;
  }
}
function formatLatency(e) {
  if (typeof e !== "number" || !Number.isFinite(e)) {
    return "--";
  }
  if (e >= 100) {
    return String(Math.round(e));
  }
  return (Math.round(e * 10) / 10).toFixed((e >= 10, 1));
}
function formatLoss(e) {
  if (typeof e !== "number" || !Number.isFinite(e)) {
    return "0%";
  }
  return `${Math.round(e * 10) / 10}%`;
}
function maskHost(e, n) {
  const c = String(e || "").trim();
  if (!n || !c || c === "*" || c === "本地网络" || c === "未知地址") {
    return c;
  }
  const o = IPV4_RE.exec(c);
  if (o) {
    return `${o[1]}.${o[2]}.*.*`;
  }
  if (c.includes(":") && /^[0-9a-f:.]+$/i.test(c)) {
    const d = c.split(":").filter(Boolean);
    if (d.length >= 2) {
      return `${d[0]}:${d[1]}:*:*`;
    }
    return "*:*:*:*";
  }
  return c.replace(
    /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g,
    "$1.$2.*.*",
  );
}
function lineSummary(e) {
  const n = String(e || "").trim();
  if (!n || n === "unknown") {
    return "普通线路";
  }
  const c = n.toLowerCase();
  if (LINE_LABELS[c]) {
    return LINE_LABELS[c];
  }
  const o = RouteLabels.homeDisplay(n);
  if (o?.label) {
    return o.label;
  }
  const d = RouteLabels.label(n);
  if (d && d !== "unknown" && d !== "未知线路") {
    return d;
  }
  return n;
}
function carrierLabel(carrierTag, hops) {
  const c = String(carrierTag || "").trim();
  const o = c.toLowerCase();
  if (o && CARRIER_LABELS[o]) {
    return CARRIER_LABELS[o];
  }
  const d = c ? RouteLabels.profile(c) : null;
  let l = d?.asn || "";
  if (!l && hops?.length) {
    const b = [...hops]
      .reverse()
      .find((f) => isRespondingHop(f) && f.asn && !/^local$/i.test(f.asn));
    if (b?.asn) {
      l = b.asn;
    }
  }
  const r = d?.tier || (o && o !== "unknown" ? lineSummary(c) : "常规骨干路由");
  if (l) {
    return `${r} · ${l}`;
  }
  return r;
}
function lineTone(e, n = 0, c = true) {
  if (!c || (typeof n === "number" && n >= 5)) {
    return "err";
  }
  const o = String(e || "")
    .trim()
    .toLowerCase();
  if (
    !o ||
    o === "unknown" ||
    o.startsWith("intl-") ||
    o.startsWith("intl_") ||
    o === "intl" ||
    o.startsWith("transit") ||
    CMI_TAGS.has(o)
  ) {
    return "intl";
  }
  if (TELECOM_TAGS.has(o)) {
    return "premium";
  }
  if (UNICOM_TAGS.has(o)) {
    return "standard";
  }
  const d = RouteLabels.homeDisplay(o);
  if (d) {
    if (d.tier === "premium" || d.tier === "optimized") {
      return "premium";
    }
    if (RouteLabels.family(o) !== null) {
      return "standard";
    }
    return "intl";
  }
  if (PREMIUM_RE.test(o)) {
    return "premium";
  }
  if (BACKBONE_RE.test(o) || RouteLabels.family(o) !== null) {
    return "standard";
  }
  return "intl";
}
function hopTone(e, n) {
  if (hopLoss(e) >= 5) {
    return "err";
  }
  const o = `${e.lineTag || ""} ${e.netLabel || ""} ${e.asn || ""} ${e.org || ""}`;
  if (PREMIUM_RE.test(o)) {
    return "premium";
  }
  if (BACKBONE_RE.test(o)) {
    return "standard";
  }
  if (INTL_RE.test(o) || e.netFamily === "transit" || e.netFamily === "intl") {
    return "intl";
  }
  if (
    e.netFamily === "telecom" ||
    e.netFamily === "unicom" ||
    e.netFamily === "mobile"
  ) {
    if (n === "premium") {
      return "premium";
    }
    return "standard";
  }
  if (n === "err") {
    return "intl";
  }
  return n;
}
function endpointTone(e, n = true) {
  const c = typeof e === "number" && Number.isFinite(e) ? e : 0;
  if (c >= 10) {
    return "err";
  }
  if (n) {
    if (c >= 3) {
      return "warn";
    }
    return "ok";
  }
  if (c > 0) {
    return "err";
  }
  return "warn";
}
function applyEndpointTone(e, endpointLossPct, c = true) {
  if (!e.length) {
    return e;
  }
  const o = endpointTone(endpointLossPct, c);
  if (o === "ok") {
    return e.map((l) => ({
      ...l,
      tone: l.isOrigin ? "home" : "ok",
    }));
  }
  let d = e.length - 1;
  for (let l = e.length - 1; l >= 1; l -= 1) {
    if (e[l].lossPct >= 3) {
      d = l;
    } else if (l < e.length - 1) {
      break;
    }
  }
  return e.map((l, r) => {
    if (l.isOrigin) {
      return {
        ...l,
        tone: "home",
      };
    }
    if (r < d) {
      return {
        ...l,
        tone: "ok",
      };
    }
    const f =
      (r === e.length - 1
        ? Math.max(l.lossPct, Number(endpointLossPct) || 0)
        : l.lossPct) >= 10 ||
      (!c && r === e.length - 1 && o === "err")
        ? "err"
        : "warn";
    return {
      ...l,
      tone: f,
    };
  });
}
function toneColor(e) {
  switch (e) {
    case "ok":
      return "var(--route-wire-ok)";
    case "warn":
      return "var(--route-wire-warn)";
    case "premium":
      return "var(--route-seg-premium)";
    case "standard":
      return "var(--route-seg-standard)";
    case "err":
      return "var(--route-seg-err)";
    case "home":
      return "var(--route-seg-home)";
    default:
      return "var(--route-seg-intl)";
  }
}
function hopAvg(e) {
  const n = e.avgMs ?? e.avg;
  if (typeof n === "number" && Number.isFinite(n)) {
    return n;
  }
  return null;
}
function hopLoss(e) {
  const n = e.lossPercent ?? e.loss;
  if (typeof n === "number" && Number.isFinite(n)) {
    return n;
  }
  return 0;
}
function isRespondingHop(e) {
  const n = String(e.host || e.hopIp || "").trim();
  return !!(n && n !== "*" && n !== "???");
}
function distanceKm(e, n) {
  const c = Math.PI / 180;
  const o =
    Math.sin(((n.lat - e.lat) * c) / 2) ** 2 +
    Math.cos(e.lat * c) *
      Math.cos(n.lat * c) *
      Math.sin(((n.lon - e.lon) * c) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(o));
}
function shortOrg(e) {
  return e
    .replace(
      /,?\s*(LLC|Inc\.?|K\.K\.|Co\.,? Ltd\.?|Limited|Ltd\.?|GmbH|B\.V\.|S\.A\.)\s*$/i,
      "",
    )
    .replace(/\s*Communications?\b/i, "")
    .trim();
}
function asnLabel(e) {
  const n = String(e || "")
    .trim()
    .toUpperCase();
  if (!n || n === "LOCAL") {
    return "";
  }
  if (/^AS\d+$/.test(n)) {
    return n;
  }
  if (/^\d+$/.test(n)) {
    return `AS${n}`;
  }
  return "";
}
function lineLabel(e) {
  const n = String(e || "").trim();
  if (n) {
    if (
      n === n.toLowerCase() &&
      Object.prototype.hasOwnProperty.call(LINE_LABELS, n)
    ) {
      return LINE_LABELS[n];
    }
    return n;
  }
  return "";
}
function hopNetwork(e) {
  const n = lineLabel(e.lineTag || e.netLabel);
  const c = asnLabel(e.asn ?? (e.asnNumber != null ? String(e.asnNumber) : ""));
  const o = shortOrg(String(e.org || ""));
  let netShort = n;
  if (!netShort && o) {
    const r = o
      .replace(/\s*\([^)]*\)\s*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (r.length <= 14) {
      netShort = r;
    } else {
      const b = r.split(/\s+/);
      netShort = b[0] && b[0].length >= 4 ? b[0] : b.slice(0, 2).join(" ");
      if (netShort.length > 16) {
        netShort = `${netShort.slice(0, 15)}…`;
      }
    }
  }
  if (!netShort && c) {
    netShort = c;
  }
  const netKey = (c || netShort || "").toLowerCase();
  return {
    netShort,
    netKey,
    asn: c,
  };
}
function buildStops(hops, nodeOrigin, c, o = true, d = null) {
  const l = lineTone(c, 0, true);
  const stops = [];
  let skipped = 0;
  let f = 0;
  if (
    nodeOrigin &&
    Number.isFinite(nodeOrigin.lat) &&
    Number.isFinite(nodeOrigin.lon)
  ) {
    const u = nodeOrigin.country
      ? String(nodeOrigin.country).trim().toUpperCase()
      : null;
    const i = canonicalHopCity(nodeOrigin.city, u) || regionShort(u) || "本机";
    stops.push({
      id: "origin",
      hopStart: 0,
      hopEnd: 0,
      lat: nodeOrigin.lat,
      lon: nodeOrigin.lon,
      city: i,
      country: u,
      ms: 0,
      deltaMs: 0,
      lossPct: 0,
      ips: [],
      asns: [],
      org: "节点出发地",
      lineTag: "起点",
      netKey: "",
      netShort: "",
      displayLabel: i,
      coLocatedIndex: 0,
      coLocatedTotal: 1,
      tone: "home",
      trendKey: u && nodeOrigin.city ? `${u}:${nodeOrigin.city}` : "hop:1",
      silentBefore: 0,
      hopDetails: [],
      isOrigin: true,
      isDest: false,
    });
  }
  let x = null;
  for (let u = hops.length - 1; u >= 0; u -= 1) {
    if (isRespondingHop(hops[u])) {
      x = hops[u];
      break;
    }
  }
  let silentBefore = 0;
  for (const u of hops) {
    if (!isRespondingHop(u)) {
      silentBefore += 1;
      continue;
    }
    const i = stops.length > 0 ? stops[stops.length - 1] : null;
    const M = u.country ? String(u.country).trim().toUpperCase() : null;
    const avgMs = hopAvg(u);
    const v =
      typeof u.latitude === "number" &&
      Number.isFinite(u.latitude) &&
      typeof u.longitude === "number" &&
      Number.isFinite(u.longitude);
    const T =
      isHopLocationReliable(u) &&
      v &&
      (!u.geoPrecision || u.geoPrecision === "city");
    let lat = null;
    let lon = null;
    let W = "";
    let E = M;
    let Z = false;
    if (T) {
      lat = u.latitude;
      lon = u.longitude;
      W = canonicalHopCity(u.city, M) || regionShort(M) || `第 ${u.hop} 跳`;
    } else if (
      M &&
      CITY_STATE_CENTERS[M] &&
      !u.isAnycast &&
      !u.isPrivate &&
      u.geoPlausible !== false &&
      (u.geoStatus !== "conflict" ||
        (i &&
          i.country === M &&
          (u === x || (avgMs != null && Math.abs(avgMs - i.ms) <= 15))))
    ) {
      const nt = CITY_STATE_CENTERS[M];
      lat = nt.latitude;
      lon = nt.longitude;
      W = nt.city;
      E = nt.country;
    } else if (
      u === x &&
      !u.isAnycast &&
      !u.isPrivate &&
      u.geoPlausible !== false &&
      i &&
      avgMs != null &&
      Math.abs(avgMs - i.ms) <= 5 &&
      (!M || M === i.country || u.geoStatus === "conflict")
    ) {
      lat = i.lat;
      lon = i.lon;
      W = i.city;
      E = i.country;
      Z = true;
    } else {
      skipped += 1;
      continue;
    }
    const V = String(u.city || "").trim();
    const trendKey = V ? (E ? `${E}:${V}` : V) : `hop:${u.hop}`;
    const k = Math.max(f, avgMs ?? f);
    const ut = hopLoss(u);
    const S = String(u.hopIp || u.host || "").trim();
    const it = shortOrg(String(u.org || ""));
    const Q = String(u.lineTag || u.netLabel || "").trim();
    const { netShort, netKey, asn } = hopNetwork(u);
    const It = hopTone(u, l);
    const Lt = {
      hop: u.hop,
      avgMs,
      lossPct: ut,
      bestMs:
        typeof (u.bestMs ?? u.best) === "number"
          ? Number(u.bestMs ?? u.best)
          : null,
      worstMs:
        typeof (u.worstMs ?? u.worst) === "number"
          ? Number(u.worstMs ?? u.worst)
          : null,
      stdDev:
        typeof (u.stdDev ?? u.stdev) === "number"
          ? Number(u.stdDev ?? u.stdev)
          : null,
      host: S || String(u.host || ""),
      asn,
      org: it,
      lineTag: Q,
    };
    const rt = i
      ? distanceKm(i, {
          lat,
          lon,
        })
      : Infinity;
    const Et = !!(i && ((W && i.city === W && rt < 120) || rt < 20));
    const wt = !!(
      i &&
      i.isOrigin &&
      i.hopDetails.length === 0 &&
      u.hop <= 2 &&
      (avgMs ?? 0) <= 5
    );
    const At = !!(i && (wt || !netKey || !i.netKey || i.netKey === netKey));
    if (i && Et && At) {
      i.hopEnd = Math.max(i.hopEnd, u.hop);
      if (i.hopStart === 0) {
        i.hopStart = u.hop;
      }
      i.ms = Math.max(i.ms, k);
      i.lossPct = Math.max(i.lossPct, ut);
      i.silentBefore += silentBefore;
      silentBefore = 0;
      i.hopDetails.push(Lt);
      if (S && !i.ips.includes(S)) {
        i.ips.push(S);
      }
      if (asn && !i.asns.includes(asn)) {
        i.asns.push(asn);
      }
      if (it && (i.org === "节点出发地" || !i.org)) {
        i.org = it;
      }
      if (netKey && !i.netKey) {
        i.netKey = netKey;
      }
      if (netShort && !i.netShort) {
        i.netShort = netShort;
      }
      if (
        Q &&
        (i.lineTag === "起点" ||
          !i.lineTag ||
          PREMIUM_RE.test(Q) ||
          BACKBONE_RE.test(Q))
      ) {
        i.lineTag = Q;
      }
      if (!i.isOrigin) {
        if (
          It === "err" ||
          (It === "premium" && i.tone !== "err") ||
          (i.tone === "home" && It !== "home")
        ) {
          i.tone = It;
        }
      }
      f = Math.max(f, i.ms);
      continue;
    }
    const mt = i ? i.ms : 0;
    f = k;
    stops.push({
      id: `stop-${u.hop}-${stops.length}`,
      hopStart: u.hop,
      hopEnd: u.hop,
      lat,
      lon,
      city: W,
      country: E,
      ms: k,
      deltaMs: Math.max(0, Math.round((k - mt) * 10) / 10),
      lossPct: ut,
      ips: S ? [S] : [],
      asns: asn ? [asn] : [],
      org: it,
      lineTag: Q,
      netKey,
      netShort,
      displayLabel: W,
      coLocatedIndex: 0,
      coLocatedTotal: 1,
      inferredMetro: Z || undefined,
      tone: stops.length === 0 && !(u.hop > 4 && k > 20) ? "home" : It,
      trendKey,
      silentBefore,
      hopDetails: [Lt],
      isOrigin: stops.length === 0 && !(u.hop > 4 && k > 20),
      isDest: false,
    });
    silentBefore = 0;
  }
  for (let u = 0; u < stops.length;) {
    let i = u + 1;
    while (i < stops.length && stops[i].city === stops[u].city) {
      i += 1;
    }
    const M = i - u;
    for (let h = 0; h < M; h += 1) {
      const v = stops[u + h];
      v.coLocatedIndex = h;
      v.coLocatedTotal = M;
      if (M === 1) {
        v.displayLabel = v.city;
      } else if (h === 0) {
        v.displayLabel = v.isOrigin
          ? v.city
          : v.netShort && v.netShort !== v.city
            ? `${v.city} · ${v.netShort}`
            : v.city;
      } else {
        v.displayLabel = v.netShort || `${v.city} #${v.hopEnd}`;
      }
    }
    u = i;
  }
  for (let u = 0; u < stops.length; u++) {
    const stop = stops[u];
    stop.deltaMs =
      u === 0
        ? 0
        : Math.max(0, Math.round((stop.ms - stops[u - 1].ms) * 10) / 10);
    stop.isDest = u === stops.length - 1 && stops.length > 1;
    if (stop.isDest && o && typeof d === "number" && Number.isFinite(d)) {
      stop.ms = Math.round(d * 10) / 10;
      stop.deltaMs = Math.max(
        0,
        Math.round((stop.ms - stops[u - 1].ms) * 10) / 10,
      );
    }
    if (stop.isDest && (!o || stop.lossPct >= 5)) {
      stop.tone = "err";
    }
  }
  const zeroGeo = stops.length < 2 && hops.length > 0;
  return {
    stops,
    skipped,
    zeroGeo,
  };
}
function mergeStops(stops, n = true, c = null) {
  if (stops.length <= 1) {
    return stops;
  }
  if (new Set(stops.map((l) => l.city).filter(Boolean)).size <= 1) {
    const l = stops[0];
    const r = stops[stops.length - 1];
    const b = [...new Set(stops.map((x) => x.netShort).filter(Boolean))];
    const f =
      n && typeof c === "number" && Number.isFinite(c)
        ? Math.round(c * 10) / 10
        : r.ms;
    return [
      {
        ...l,
        coLocatedIndex: 0,
        coLocatedTotal: 2,
        isOrigin: true,
        isDest: false,
      },
      {
        ...r,
        ms: f,
        deltaMs: Math.max(0, Math.round((f - l.ms) * 10) / 10),
        displayLabel: r.netShort || r.city,
        coLocatedIndex: 1,
        coLocatedTotal: 2,
        intraCityNets: b.length > 1 ? b : undefined,
        isOrigin: false,
        isDest: true,
      },
    ];
  }
  const d = [];
  for (const l of stops) {
    const r = d.length > 0 ? d[d.length - 1] : null;
    const b = !!(
      r &&
      ((l.city && r.city === l.city && distanceKm(r, l) < 120) ||
        distanceKm(r, l) < 20)
    );
    if (r && b) {
      r.hopEnd = Math.max(r.hopEnd, l.hopEnd);
      if (r.hopStart === 0 && l.hopStart > 0) {
        r.hopStart = l.hopStart;
      }
      r.ms = Math.max(r.ms, l.ms);
      r.lossPct = l.lossPct;
      r.silentBefore += l.silentBefore;
      r.hopDetails = [...r.hopDetails, ...l.hopDetails];
      for (const x of l.ips) {
        if (x && !r.ips.includes(x)) {
          r.ips.push(x);
        }
      }
      for (const x of l.asns) {
        if (x && !r.asns.includes(x)) {
          r.asns.push(x);
        }
      }
      if (l.org && (r.org === "节点出发地" || !r.org)) {
        r.org = l.org;
      }
      if (l.lineTag && (r.lineTag === "起点" || !r.lineTag)) {
        r.lineTag = l.lineTag;
      }
      const f = r.intraCityNets
        ? [...r.intraCityNets]
        : r.netShort
          ? [r.netShort]
          : [];
      if (l.netShort && f[f.length - 1] !== l.netShort) {
        f.push(l.netShort);
      }
      r.intraCityNets = f.length > 1 ? f : undefined;
      if (l.inferredMetro) {
        r.inferredMetro = true;
      }
    } else {
      d.push({
        ...l,
        ips: [...l.ips],
        asns: [...l.asns],
        hopDetails: [...l.hopDetails],
        displayLabel: l.city,
        coLocatedIndex: 0,
        coLocatedTotal: 1,
        intraCityNets: l.netShort ? [l.netShort] : undefined,
      });
    }
  }
  for (let l = 0; l < d.length; l += 1) {
    const r = d[l];
    if (r.intraCityNets && r.intraCityNets.length <= 1) {
      r.intraCityNets = undefined;
    }
    r.displayLabel = r.city;
    r.isOrigin = l === 0 && stops[0].isOrigin;
    r.isDest = l === d.length - 1 && d.length > 1;
    r.deltaMs =
      l === 0 ? 0 : Math.max(0, Math.round((r.ms - d[l - 1].ms) * 10) / 10);
    if (r.isDest && n && typeof c === "number" && Number.isFinite(c)) {
      r.ms = Math.round(c * 10) / 10;
      r.deltaMs = Math.max(0, Math.round((r.ms - d[l - 1].ms) * 10) / 10);
    }
  }
  return d;
}
function stopSegments(stops) {
  if (stops.length < 2) {
    return [];
  }
  const n = stops.slice(1).map((to, d) => {
    const from = stops[d];
    const addMs = Math.max(0, Math.round((to.ms - from.ms) * 10) / 10);
    return {
      index: d,
      from,
      to,
      addMs,
      pct: 0,
      tone: to.tone === "home" ? "intl" : to.tone,
      label: `${from.displayLabel || from.city} → ${to.displayLabel || to.city}`,
    };
  });
  const c = n.reduce((acc, item) => acc + item.addMs, 0) || 1;
  return n.map((o) => ({
    ...o,
    pct: (o.addMs / c) * 100,
  }));
}
function pathTone(hops, carrierTag, c) {
  const o = !!c?.clean;
  const d = o
    ? endpointTone(c?.endpointLossPct ?? 0, c?.destinationReached ?? true)
    : "intl";
  let l = Infinity;
  if (o && d !== "ok") {
    const f = hops.filter(isRespondingHop);
    if (f.length > 0) {
      l = f[f.length - 1].hop;
      for (let x = f.length - 1; x >= 0; x -= 1) {
        if (hopLoss(f[x]) >= 3) {
          l = f[x].hop;
        } else if (x < f.length - 1) {
          break;
        }
      }
    }
  }
  const r = lineTone(carrierTag, 0, true);
  const map = new Map();
  for (const f of hops) {
    if (!isRespondingHop(f)) {
      continue;
    }
    const x = String(f.lineTag || f.netLabel || "").trim();
    const N = shortOrg(String(f.org || ""));
    const w = String(f.asn || "").trim();
    if (!x && !N && !w) {
      continue;
    }
    const u = x || N || w;
    const i = u.toLowerCase();
    const M = o ? (f.hop >= l ? d : "ok") : hopTone(f, r);
    const h = map.get(i);
    if (h) {
      if (w && !h.asns.includes(w)) {
        h.asns.push(w);
      }
      if (M === "err" || (M === "warn" && h.tone !== "err")) {
        h.tone = M;
      }
    } else {
      map.set(i, {
        key: i,
        name: u,
        asns: w ? [w] : [],
        tone: M,
      });
    }
  }
  return [...map.values()].slice(0, 6);
}
function formatAge(e) {
  const n = Math.max(0, Math.round(Number(e) || 0));
  if (n < 60) {
    return `${n} 秒`;
  }
  const c = Math.floor(n / 60);
  if (c < 60) {
    return `${c} 分钟`;
  }
  const o = Math.floor(c / 60);
  if (o < 24) {
    return `${o} 小时`;
  }
  const d = Math.floor(o / 24);
  const l = o % 24;
  if (l > 0 && d < 7) {
    return `${d} 天 ${l} 小时`;
  }
  return `${d} 天`;
}
function formatStamp(e) {
  const n = Number(e) || 0;
  if (!n) {
    return "--";
  }
  return BusinessTime.dateTimeKey(n * 1000).slice(5).replace("T", " ");
}
function focusSummary(board_focus, n = Math.floor(Date.now() / 1000)) {
  if (!board_focus.destinationReached) {
    return {
      tone: "err",
      text: "终点未回应探测",
    };
  }
  if (board_focus.endpointLossPct >= 1) {
    const r = board_focus.bottleneck;
    const b =
      r && r.hop > 0
        ? ` · 瓶颈 #${r.hop}${r.city ? ` ${WorldMap.cityName(r.city)}` : ""}`
        : "";
    const f = board_focus.anomalySinceAt
      ? ` · 已持续 ${formatAge(Math.max(60, n - board_focus.anomalySinceAt))}`
      : "";
    return {
      tone: "err",
      text: `丢包 ${formatLoss(board_focus.endpointLossPct)}${b}${f}`,
    };
  }
  const c =
    board_focus.stableSinceAt > 0
      ? Math.max(0, n - board_focus.stableSinceAt)
      : 0;
  const o =
    c >= 3600
      ? `已连续稳定 ${formatAge(c)}`
      : board_focus.probeCountInRun > 1
        ? `连续 ${board_focus.probeCountInRun} 次路径未变`
        : "路由稳定";
  const d =
    board_focus.changeCount30d > 0
      ? ` · 30 天路由变更 ${board_focus.changeCount30d} 次`
      : "";
  return {
    tone: board_focus.changeCount30d > 0 && c < 3 * 86400 ? "warn" : "ok",
    text: `${o}${d}`,
  };
}
function carrierName(e) {
  switch (String(e || "").toLowerCase()) {
    case "telecom":
      return "电信";
    case "unicom":
      return "联通";
    case "mobile":
      return "移动";
    default:
      return "国际";
  }
}
function mtrText(board_focus, masked) {
  // 访客看不到域名，写名称
  const c = maskHost(board_focus.targetHost || board_focus.displayName, masked);
  const o = `Start: ${formatStamp(board_focus.createdAt)}  Target: ${c}`;
  const d = `${"HOST".padEnd(32)} ${"Loss%".padStart(6)} ${"Snt".padStart(3)} ${"Last".padStart(5)} ${"Avg".padStart(5)} ${"Best".padStart(5)} ${"Wrst".padStart(5)} ${"StDev".padStart(5)}`;
  const l = [o, d];
  for (const r of board_focus.hops) {
    const b = isRespondingHop(r);
    const f = b ? maskHost(r.host || r.hopIp || "", masked) : "???";
    const x = b && r.asn ? `${r.asn} ` : "";
    const N = `${String(r.hop).padStart(2)}.|-- ${x}${f}`;
    const w = `${formatLoss(b ? hopLoss(r) : 100)}`.padStart(6);
    const u = String(r.sent ?? r.snt ?? 10).padStart(3);
    const i = (F) => {
      if (typeof F === "number" && Number.isFinite(F)) {
        return (Math.round(F * 10) / 10).toFixed(1).padStart(5);
      }
      return "  0.0";
    };
    const M = hopAvg(r);
    const h = r.lastMs ?? r.last ?? M;
    const v = r.bestMs ?? r.best ?? M;
    const T = r.worstMs ?? r.worst ?? M;
    const R =
      r.stdDev ?? r.stdev ?? (v != null && T != null ? Math.abs(T - v) / 4 : 0);
    l.push(
      `${N.slice(0, 32).padEnd(32)} ${w} ${u} ${i(h)} ${i(M)} ${i(v)} ${i(T)} ${i(R)}`,
    );
  }
  return l.join(`
`);
}
function targetPaths(targets, nodeOrigin, c = false) {
  return targets
    .map((target) => {
      const points = [];
      if (
        nodeOrigin &&
        Number.isFinite(nodeOrigin.lat) &&
        Number.isFinite(nodeOrigin.lon)
      ) {
        const r = String(nodeOrigin.country || "")
          .trim()
          .toUpperCase();
        points.push({
          lat: nodeOrigin.lat,
          lon: nodeOrigin.lon,
          city:
            canonicalHopCity(nodeOrigin.city, r) || regionShort(r) || "本机",
          cc: r,
        });
      }
      for (const r of target.summaryStops || []) {
        if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) {
          continue;
        }
        const b = points[points.length - 1];
        if (b && distanceKm(b, r) < 15) {
          continue;
        }
        const f = String(r.cc || "")
          .trim()
          .toUpperCase();
        points.push({
          lat: r.lat,
          lon: r.lon,
          city: canonicalHopCity(r.city, f) || regionShort(f),
          cc: f,
        });
      }
      const l = c
        ? endpointTone(target.endpointLossPct, target.destinationReached)
        : lineTone(
            target.carrierTag,
            target.endpointLossPct,
            target.destinationReached,
          );
      return {
        target,
        tone: l,
        points,
        drawable: points.length >= 2,
      };
    })
    .filter((o) => o.drawable);
}
function carrierGroups(board_targets, n = false) {
  const c = [
    {
      key: "telecom",
      label: "电信回程",
    },
    {
      key: "unicom",
      label: "联通回程",
    },
    {
      key: "mobile",
      label: "移动回程",
    },
    {
      key: "intl",
      label: "国际线路",
    },
  ];
  const o = [];
  for (const d of c) {
    const l = board_targets.filter(
      (i) => (i.isp || "intl").toLowerCase() === d.key,
    );
    if (!l.length) {
      continue;
    }
    const b = [...l].sort((i, M) => {
      const h = RouteLabels.rank(M.carrierTag) - RouteLabels.rank(i.carrierTag);
      if (h !== 0) {
        return h;
      }
      return (i.endpointAvgMs ?? 9999) - (M.endpointAvgMs ?? 9999);
    })[0];
    const f = l
      .map((i) => i.endpointAvgMs)
      .filter((i) => typeof i === "number" && Number.isFinite(i));
    const avgMs = f.length
      ? Math.round((f.reduce((acc, item) => acc + item, 0) / f.length) * 10) /
        10
      : null;
    const N = l.every(
      (i) => !i.destinationReached || i.endpointLossPct >= (n ? 10 : 5),
    );
    const w =
      n && l.some((i) => !i.destinationReached || i.endpointLossPct >= 3);
    const u = N
      ? "err"
      : n
        ? w
          ? "warn"
          : "ok"
        : lineTone(b.carrierTag, b.endpointLossPct, b.destinationReached);
    o.push({
      isp: d.key,
      label: d.label,
      lineLabel: lineSummary(b.carrierTag),
      avgMs,
      count: l.length,
      tone: u,
    });
  }
  return o;
}
function sameStop(e, n) {
  const c = distanceKm(e, n);
  return !!((e.city && n.city && e.city === n.city && c < 120) || c < 25);
}
function pathsOverlap(mapStops, n) {
  if (mapStops.length < 2 || n.length < 2) {
    return false;
  }
  for (let c = 0; c < n.length - 1; c += 1) {
    const o = n[c];
    const d = n[c + 1];
    let l = false;
    for (let r = 0; r < mapStops.length - 1; r += 1) {
      if (sameStop(mapStops[r], o) && sameStop(mapStops[r + 1], d)) {
        l = true;
        break;
      }
    }
    if (!l) {
      return true;
    }
  }
  return false;
}
const NETWORK_ALIASES = {
  电信省网: {
    key: "as4134",
    label: "163",
  },
  联通省网: {
    key: "as4837",
    label: "4837",
  },
  移动省网: {
    key: "as9808",
    label: "CMNET",
  },
  as4811: {
    key: "as4134",
    label: "163",
  },
  as4812: {
    key: "as4134",
    label: "163",
  },
  as4813: {
    key: "as4134",
    label: "163",
  },
  as4816: {
    key: "as4134",
    label: "163",
  },
  as4835: {
    key: "as4134",
    label: "163",
  },
  as4847: {
    key: "as4134",
    label: "163",
  },
  as17633: {
    key: "as4134",
    label: "163",
  },
  as17638: {
    key: "as4134",
    label: "163",
  },
  as58466: {
    key: "as4134",
    label: "163",
  },
  as58519: {
    key: "as4134",
    label: "163",
  },
  as58542: {
    key: "as4134",
    label: "163",
  },
  as58543: {
    key: "as4134",
    label: "163",
  },
  as58563: {
    key: "as4134",
    label: "163",
  },
  as134774: {
    key: "as4134",
    label: "163",
  },
  as136188: {
    key: "as4134",
    label: "163",
  },
  as140292: {
    key: "as4134",
    label: "163",
  },
  as4808: {
    key: "as4837",
    label: "4837",
  },
  as17621: {
    key: "as4837",
    label: "4837",
  },
  as17622: {
    key: "as4837",
    label: "4837",
  },
  as17623: {
    key: "as4837",
    label: "4837",
  },
  as17624: {
    key: "as4837",
    label: "4837",
  },
  as17816: {
    key: "as4837",
    label: "4837",
  },
  as17817: {
    key: "as4837",
    label: "4837",
  },
  as134542: {
    key: "as4837",
    label: "4837",
  },
  as134543: {
    key: "as4837",
    label: "4837",
  },
  as136958: {
    key: "as4837",
    label: "4837",
  },
  as140726: {
    key: "as4837",
    label: "4837",
  },
  as140979: {
    key: "as4837",
    label: "4837",
  },
  as24400: {
    key: "as9808",
    label: "CMNET",
  },
  as38019: {
    key: "as9808",
    label: "CMNET",
  },
  as56040: {
    key: "as9808",
    label: "CMNET",
  },
  as56041: {
    key: "as9808",
    label: "CMNET",
  },
  as56042: {
    key: "as9808",
    label: "CMNET",
  },
  as56043: {
    key: "as9808",
    label: "CMNET",
  },
  as56044: {
    key: "as9808",
    label: "CMNET",
  },
  as56045: {
    key: "as9808",
    label: "CMNET",
  },
  as56046: {
    key: "as9808",
    label: "CMNET",
  },
  as56047: {
    key: "as9808",
    label: "CMNET",
  },
  as56048: {
    key: "as9808",
    label: "CMNET",
  },
  as139080: {
    key: "as9808",
    label: "CMNET",
  },
};
function pathSignature(e) {
  const nets = [];
  const cities = [];
  for (const o of e || []) {
    if (!isRespondingHop(o) || o.isPrivate || isCloudUnderlaySquatHop(o)) {
      continue;
    }
    const d = hopNetwork(o);
    const l = NETWORK_ALIASES[d.netKey] || NETWORK_ALIASES[d.netShort];
    const r = l ? l.key : d.netKey;
    const label = l ? l.label : d.netShort || d.netKey.toUpperCase();
    if (r && nets[nets.length - 1]?.key !== r) {
      nets.push({
        key: r,
        label,
      });
    }
    const f = o.country ? String(o.country).trim().toUpperCase() : "";
    const N =
      isHopLocationReliable(o) && (!o.geoPrecision || o.geoPrecision === "city")
        ? canonicalHopCity(o.city, f)
        : f &&
            CITY_STATE_CENTERS[f] &&
            !o.isAnycast &&
            o.geoPlausible !== false &&
            o.geoStatus !== "conflict"
          ? CITY_STATE_CENTERS[f].city
          : "";
    if (N && cities[cities.length - 1] !== N) {
      cities.push(N);
    }
  }
  return {
    nets,
    cities,
  };
}
function compareWithGhost(e, n, c, o) {
  const currentSummary = lineSummary(n);
  const ghostSummary = lineSummary(o);
  if (currentSummary !== ghostSummary) {
    return {
      currentSummary,
      ghostSummary,
    };
  }
  const r = pathSignature(e);
  const b = pathSignature(c);
  const f = new Set(r.cities);
  const x = new Set(b.cities);
  const N = r.cities.filter((R) => !x.has(R));
  const w = b.cities.filter((R) => !f.has(R));
  const u = new Set(r.nets.map((R) => R.key));
  const i = new Set(b.nets.map((R) => R.key));
  const M = r.nets.filter((R) => !i.has(R.key)).map((R) => R.label);
  const h = b.nets.filter((R) => !u.has(R.key)).map((R) => R.label);
  if (N.length > 0 || w.length > 0) {
    const R =
      N.length > 0
        ? `经 ${N.slice(0, 2).join("·")}`
        : M.length > 0
          ? `经 ${M.slice(0, 2).join("·")}`
          : `直达 ${r.cities[r.cities.length - 1] || "终点"}`;
    const F =
      w.length > 0
        ? `经 ${w.slice(0, 2).join("·")}`
        : h.length > 0
          ? `经 ${h.slice(0, 2).join("·")}`
          : `直达 ${b.cities[b.cities.length - 1] || "终点"}`;
    return {
      currentSummary: `${currentSummary}（${R}）`,
      ghostSummary: `${ghostSummary}（${F}）`,
    };
  }
  if (M.length > 0 || h.length > 0) {
    const R = r.nets[r.nets.length - 1]?.label;
    const F = b.nets[b.nets.length - 1]?.label;
    const W =
      M.length > 0
        ? `经 ${M.slice(0, 2).join("·")}`
        : R
          ? `直连 ${R}`
          : `跳过 ${h[0]}`;
    const E =
      h.length > 0
        ? `经 ${h.slice(0, 2).join("·")}`
        : F
          ? `直连 ${F}`
          : `跳过 ${M[0]}`;
    return {
      currentSummary: `${currentSummary}（${W}）`,
      ghostSummary: `${ghostSummary}（${E}）`,
    };
  }
  const v = r.nets.map((R) => R.key).join(">");
  const T = b.nets.map((R) => R.key).join(">");
  if (v && T && v !== T) {
    return {
      currentSummary: `${currentSummary}（中转调整）`,
      ghostSummary: `${ghostSummary}（原中转序）`,
    };
  }
  return {
    currentSummary,
    ghostSummary,
  };
}
function historyLabel(focus, n) {
  const c = compareWithGhost(
    focus.hops,
    focus.carrierTag,
    n.hops,
    n.carrierTag || n.toCarrierTag,
  );
  const n_endpointAvgMs = n.endpointAvgMs;
  const e_endpointAvgMs = focus.endpointAvgMs;
  if (
    typeof n_endpointAvgMs === "number" &&
    typeof e_endpointAvgMs === "number"
  ) {
    const l = Math.round(e_endpointAvgMs - n_endpointAvgMs);
    const r = l > 0 ? `+${l} ms` : `${l} ms`;
    return `历史路径 ${c.ghostSummary}（${formatLatency(n_endpointAvgMs)} ms） · 当前 ${c.currentSummary}（${formatLatency(e_endpointAvgMs)} ms，${r}）`;
  }
  return `历史路径 ${c.ghostSummary} · 持续 ${formatAge(n.durationSec)}`;
}
const outlineCache = new Map();
function loadMapOutline(e) {
  const n = e === "world" ? WORLD_OUTLINE_URL : WORLD_OUTLINE_DETAIL_URL;
  let c = outlineCache.get(n);
  if (!c) {
    c = WorldMap.load(n, apiFetch).catch((o) => {
      outlineCache.delete(n);
      throw o;
    });
    outlineCache.set(n, c);
  }
  return c;
}
function useMapOutline(e) {
  const [n, c] = useState(null);
  useEffect(() => {
    let o = true;
    loadMapOutline(e)
      .then((d) => {
        if (o) {
          c(d);
        }
      })
      .catch(() => {});
    return () => {
      o = false;
    };
  }, [e]);
  return n;
}
function boxesOverlap(e, n, c = 3) {
  return !(
    e[2] + c < n[0] ||
    e[0] - c > n[2] ||
    e[3] + c < n[1] ||
    e[1] - c > n[3]
  );
}
function placeLabels(e, width, height, o, d = 13, l = [], r = []) {
  const b = e.map((h) => [h.x - 8, h.y - 8, h.x + 8, h.y + 8]);
  const f = [];
  const x = e.map((h, v) => v).sort((h, v) => e[v].priority - e[h].priority);
  const N = e.map(() => null);
  const w = 16;
  const u = (h, v) => {
    const T = Math.round(d * 0.85);
    switch (v) {
      case "above":
        return [h.x, h.y - d, "middle"];
      case "below":
        return [h.x, h.y + d + w - 4, "middle"];
      case "right":
        return [h.x + d, h.y + 4, "start"];
      case "left":
        return [h.x - d, h.y + 4, "end"];
      case "topRight":
        return [h.x + T, h.y - T, "start"];
      case "topLeft":
        return [h.x - T, h.y - T, "end"];
      case "bottomRight":
        return [h.x + T, h.y + T + w - 5, "start"];
      case "bottomLeft":
        return [h.x - T, h.y + T + w - 5, "end"];
    }
  };
  const i = (h, v, T, R, F) => {
    const W = e[h];
    const E = W.preferredDirs
      ? W.preferredDirs
      : W.preferBelow
        ? [
            "below",
            "left",
            "right",
            "above",
            "bottomLeft",
            "bottomRight",
            "topLeft",
            "topRight",
          ]
        : [
            "above",
            "below",
            "right",
            "left",
            "topRight",
            "topLeft",
            "bottomRight",
            "bottomLeft",
          ];
    for (const Z of E) {
      const [V, et, k] = u(W, Z);
      const ut =
        k === "middle" ? V - W.width / 2 : k === "end" ? V - W.width : V;
      const S = et - w + 3;
      const it = ut + W.width;
      const Q = et + 3;
      if (ut < 10 || it > width - 10 || S < 10 || Q > height - 10) {
        continue;
      }
      const X = [ut, S, it, Q];
      if (
        !b.some((tt) => boxesOverlap(X, tt, 2)) &&
        !f.some((tt) => boxesOverlap(X, tt, 4)) &&
        !R.some((tt) => boxesOverlap(X, tt, 2)) &&
        !F.some((tt) => boxesOverlap(X, tt, 2)) &&
        !v.some((tt) => boxesOverlap(X, tt, T))
      ) {
        f.push(X);
        N[h] = {
          x: V,
          y: et,
          anchor: k,
        };
        return true;
      }
    }
    return false;
  };
  for (const h of x) {
    i(h, o, 2, l, r);
  }
  const M = o.slice(0, 2);
  M.push([0, Math.max(0, height - 48), width, height]);
  for (const h of x) {
    if (!N[h]) {
      i(h, M, 0, l, []);
    }
  }
  for (const h of x) {
    if (!N[h] && e[h].priority >= 1000000000) {
      i(h, M, 0, [], []);
    }
  }
  return N;
}
function bezierPoint(e, n, c, o, d, l, r, b, f) {
  const x = 1 - f;
  const N = x * x;
  const w = f * f;
  const u = N * x * e + 3 * N * f * c + 3 * x * w * d + w * f * r;
  const i = N * x * n + 3 * N * f * o + 3 * x * w * l + w * f * b;
  const tx = 3 * N * (c - e) + 6 * x * f * (d - c) + 3 * w * (r - d);
  const ty = 3 * N * (o - n) + 6 * x * f * (l - o) + 3 * w * (b - l);
  const angleDeg = (Math.atan2(ty, tx) * 180) / Math.PI;
  return {
    x: u,
    y: i,
    tx,
    ty,
    angleDeg,
  };
}
function bezierLength(x0, y0, c1x, c1y, c2x, c2y, x1, y1) {
  let f = 0;
  let x = x0;
  let N = y0;
  for (let u = 1; u <= 8; u += 1) {
    const i = bezierPoint(x0, y0, c1x, c1y, c2x, c2y, x1, y1, u / 8);
    f += Math.hypot(i.x - x, i.y - N);
    x = i.x;
    N = i.y;
  }
  const w = bezierPoint(x0, y0, c1x, c1y, c2x, c2y, x1, y1, 0.52);
  return {
    d: `M${x0.toFixed(1)} ${y0.toFixed(1)}C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`,
    length: f || Math.hypot(x1 - x0, y1 - y0) || 1,
    x0,
    y0,
    c1x,
    c1y,
    c2x,
    c2y,
    x1,
    y1,
    mx: w.x,
    my: w.y,
    angleDeg: w.angleDeg,
  };
}
function arcControl(e, n, c, o, d = 1, l = 0.2) {
  const r = c - e;
  const b = o - n;
  const f = Math.hypot(r, b) || 1;
  const x = Math.min(62, f * l);
  let N = -b / f;
  let w = r / f;
  if ((d > 0 && w > 0) || (d < 0 && w < 0)) {
    N = -N;
    w = -w;
  }
  const u = (e + c) / 2 + N * x;
  const i = (n + o) / 2 + w * x;
  const M = e + (2 / 3) * (u - e);
  const h = n + (2 / 3) * (i - n);
  const v = c + (2 / 3) * (u - c);
  const T = o + (2 / 3) * (i - o);
  return bezierLength(e, n, M, h, v, T, c, o);
}
function buildArcs(e, n = false) {
  const e_length = e.length;
  if (e_length < 2) {
    return [];
  }
  const o = (l, r, b, f, x, N) => {
    const w = Math.hypot(r.rx - l.rx, r.ry - l.ry) || 1;
    const u = Math.min(N, w * x);
    const i = (l.rx + r.rx) / 2 + b * u;
    const M = (l.ry + r.ry) / 2 + f * u;
    const h = l.rx + (2 / 3) * (i - l.rx);
    const v = l.ry + (2 / 3) * (M - l.ry);
    const T = r.rx + (2 / 3) * (i - r.rx);
    const R = r.ry + (2 / 3) * (M - r.ry);
    return bezierLength(l.rx, l.ry, h, v, T, R, r.rx, r.ry);
  };
  if (e_length === 2) {
    const l = e[0];
    const r = e[1];
    const b = r.rx - l.rx;
    const f = r.ry - l.ry;
    const x = Math.hypot(b, f) || 1;
    let N = -f / x;
    let w = b / x;
    if ((!n && w > 0) || (n && w < 0)) {
      N = -N;
      w = -w;
    }
    return [o(l, r, N, w, n ? 0.14 : 0.11, n ? 36 : 30)];
  }
  const d = [];
  for (let l = 0; l < e_length - 1; l += 1) {
    const r = e[l];
    const b = e[l + 1];
    const f = b.rx - r.rx;
    const x = b.ry - r.ry;
    const N = Math.hypot(f, x) || 1;
    const w = l > 0 ? (r.rx - e[l - 1].rx) * x - (r.ry - e[l - 1].ry) * f : 0;
    const u =
      l + 2 < e_length
        ? f * (e[l + 2].ry - b.ry) - x * (e[l + 2].rx - b.rx)
        : 0;
    const i = w * u > 0 ? w + u : Math.abs(w) >= Math.abs(u) ? w : u;
    let M;
    let h;
    if (Math.abs(i) > 0.01) {
      M = i > 0 ? x / N : -x / N;
      h = i > 0 ? -f / N : f / N;
    } else {
      M = -x / N;
      h = f / N;
      if (h > 0) {
        M = -M;
        h = -h;
      }
    }
    if (n) {
      M = -M;
      h = -h;
    }
    d.push(o(r, b, M, h, n ? 0.12 : 0.085, n ? 30 : 24));
  }
  return d;
}
const IDENTITY_VIEW = {
  scale: 1,
  tx: 0,
  ty: 0,
};
const MIN_SCALE = 1;
const MAX_SCALE = 8;
function clampView(e, width, height) {
  const o = Math.max(MIN_SCALE, Math.min(MAX_SCALE, e.scale));
  if (o <= 1.001) {
    return IDENTITY_VIEW;
  }
  const d = width * (1 - o);
  const l = height * (1 - o);
  return {
    scale: o,
    tx: Math.max(d, Math.min(0, e.tx)),
    ty: Math.max(l, Math.min(0, e.ty)),
  };
}
function truncateLabel(e) {
  const n = String(e || "").trim();
  if (n.length > 15) {
    return `${n.slice(0, 14)}…`;
  }
  return n;
}
function layoutStops(e, scale, c, o, d, compact, r = false) {
  if (!e.length) {
    return [];
  }
  const b = e.map((h) => ({
    ...h,
    rx: h.rawRx,
    ry: h.rawRy,
    sx: h.rawRx * scale + c,
    sy: h.rawRy * scale + o,
  }));
  const f = 16 / Math.max(1, scale);
  const x = [];
  for (let h = 0; h < e.length; h += 1) {
    const v = e[h];
    const T = x[x.length - 1];
    if (T && Math.hypot(v.rawRx - T.x, v.rawRy - T.y) < f) {
      T.indices.push(h);
    } else {
      x.push({
        indices: [h],
        x: v.rawRx,
        y: v.rawRy,
      });
    }
  }
  const N = r ? 36 : 56;
  const w = Math.max(N + 40, d.width - (r ? 40 : 68));
  const u = r ? 26 : compact ? 114 : 164;
  const i = Math.max(u + 40, d.height - (r ? 46 : compact ? 134 : 140));
  const M = (h, v, T) => {
    let R = v * scale + c;
    let F = T * scale + o;
    if (scale <= 1.05) {
      R = Math.max(N, Math.min(w, R));
      F = Math.max(u, Math.min(i, F));
      v = (R - c) / scale;
      T = (F - o) / scale;
    }
    b[h].rx = v;
    b[h].ry = T;
    b[h].sx = R;
    b[h].sy = F;
  };
  if (x.length === 1) {
    const h = x[0];
    const v = h.indices.length;
    if (v >= 2) {
      const T = Math.min(compact ? 60 : 80, (w - N) / Math.max(1, v));
      const R = T / Math.max(1, scale);
      const F = ((v - 1) * T) / 2;
      const W = Math.max(N + F, Math.min(w - F, h.x * scale + c));
      const E = Math.max(u, Math.min(i, h.y * scale + o));
      const Z = (W - c) / scale;
      const V = (E - o) / scale;
      for (let et = 0; et < v; et += 1) {
        const k = (et - (v - 1) / 2) * R;
        M(h.indices[et], Z + k, V);
      }
    }
  }
  return b;
}
function RouteMap({
  mode,
  compact = false,
  nodeOrigin,
  targets,
  focus,
  activeGhost = null,
  stops,
  ghostStops,
  zeroGeo,
  ghostVisible,
  ghostHot,
  onGhostHotChange,
  hoveredTargetKey,
  onHoverTargetKey,
  activeIspFilter,
  hoveredIspGroup = null,
  anomalyOnly = false,
  hotLegIndex,
  onHoverLegIndex,
  pinnedStopId,
  onPinStopId,
  onSelectTarget,
  masked,
  resetSignal = 0,
}) {
  const et = useRef(null);
  const [k, ut] = useState({
    width: compact ? 520 : 940,
    height: compact ? 450 : 630,
    stackedHud: false,
  });
  const [S, it] = useState(IDENTITY_VIEW);
  const [Q, X] = useState(true);
  const [tt, vt] = useState(false);
  const [It, Lt] = useState(null);
  const rt = useRef({
    active: false,
    id: -1,
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    moved: false,
  });
  const Et = useRef({
    lastX: 0,
    lastY: 0,
    lastTs: 0,
    speed: 0,
    dwellTimer: 0,
    exitTimer: 0,
    idleTimer: 0,
    pendingKey: null,
  });
  useEffect(() => {
    const et_current = et.current;
    if (!et_current || typeof ResizeObserver !== "function") {
      return;
    }
    let g = 0;
    const m = () => {
      g = 0;
      const L = Math.round(et_current.clientWidth);
      const A = Math.round(et_current.clientHeight);
      const stackedHud =
        typeof getComputedStyle === "function" &&
        getComputedStyle(et_current).position === "relative";
      if (L > 80 && A > 80) {
        ut((D) => {
          if (D.width === L && D.height === A && D.stackedHud === stackedHud) {
            return D;
          }
          return {
            width: L,
            height: A,
            stackedHud,
          };
        });
      }
    };
    m();
    const $ = new ResizeObserver(() => {
      if (!g) {
        g = requestAnimationFrame(m);
      }
    });
    $.observe(et_current);
    return () => {
      if (g) {
        cancelAnimationFrame(g);
      }
      $.disconnect();
    };
  }, []);
  const wt = useCallback(() => {
    it(IDENTITY_VIEW);
    X(true);
  }, []);
  useEffect(() => {
    wt();
    Lt(null);
  }, [mode, focus?.targetKey, resetSignal, wt]);
  useEffect(() => {
    const Et_current = Et.current;
    return () => {
      if (Et_current.dwellTimer) {
        clearTimeout(Et_current.dwellTimer);
      }
      if (Et_current.exitTimer) {
        clearTimeout(Et_current.exitTimer);
      }
      if (Et_current.idleTimer) {
        clearTimeout(Et_current.idleTimer);
      }
    };
  }, []);
  const At = useMemo(
    () => targetPaths(targets, nodeOrigin, true),
    [targets, nodeOrigin],
  );
  const mt = At.length > 8;
  const nt = hoveredIspGroup ?? activeIspFilter;
  const Yt = useMemo(() => {
    if (mode === "overview") {
      const g = [];
      for (const m of At) {
        for (const $ of m.points) {
          g.push({
            lat: $.lat,
            lon: $.lon,
          });
        }
      }
      if (!g.length && nodeOrigin) {
        g.push({
          lat: nodeOrigin.lat,
          lon: nodeOrigin.lon,
        });
      }
      return g;
    }
    const a = stops.map((g) => ({
      lat: g.lat,
      lon: g.lon,
    }));
    if (ghostVisible) {
      for (const g of ghostStops) {
        a.push({
          lat: g.lat,
          lon: g.lon,
        });
      }
    }
    return a;
  }, [mode, At, nodeOrigin, stops, ghostVisible, ghostStops]);
  const q = useMemo(() => {
    const a = Yt.length
      ? Yt
      : [
          {
            lat: 35.68,
            lon: 139.69,
          },
          {
            lat: 31.23,
            lon: 121.47,
          },
        ];
    let g = a;
    let m = 20;
    if (a.length >= 2) {
      const L = a.map((ct) => ct.lat);
      const A = a.map((ct) => ct.lon);
      const O = Math.min(...L);
      const D = Math.max(...L);
      const G = Math.min(...A);
      const P = Math.max(...A);
      const lon = (G + P) / 2;
      m = Math.max(D - O, P - G);
      const J = Math.max(m < 4 ? 2.1 : 8, D - O);
      const xt = {
        lat: Math.min(
          80,
          D + J * (k.stackedHud ? 0.14 : compact ? 0.58 : 0.28),
        ),
        lon,
      };
      const lt = {
        lat: Math.max(
          -72,
          O - J * (k.stackedHud ? 0.18 : compact ? 0.36 : 0.24),
        ),
        lon,
      };
      g = [...a, xt, lt];
    }
    const minSpanDeg =
      mode === "overview"
        ? 30
        : stops.length > 1
          ? m < 4
            ? Math.max(3.8, m * 2.2)
            : 18
          : 24;
    return WorldMap.fit(g, {
      width: k.width,
      height: k.height,
      minSpanDeg,
      padding: k.stackedHud
        ? 1.45
        : compact
          ? 1.72
          : mode === "overview"
            ? 1.65
            : 1.75,
    });
  }, [Yt, k.width, k.height, k.stackedHud, mode, stops.length, compact]);
  const le = useMapOutline(
    q.level === "detail" || S.scale >= 2.2 ? "detail" : "world",
  );
  const d_3 = useMemo(() => {
    if (le) {
      return WorldMap.landPath(le, q);
    }
    return "";
  }, [le, q]);
  const ce = q.spanDeg / S.scale <= 12 ? 2 : q.spanDeg / S.scale <= 30 ? 5 : 10;
  const d = useMemo(() => WorldMap.graticulePath(q, ce), [q, ce]);
  const y = useCallback(
    (a, g, m) => {
      it(($) => {
        const L = Math.max(MIN_SCALE, Math.min(MAX_SCALE, $.scale * a));
        if (L <= 1.001) {
          return IDENTITY_VIEW;
        }
        const A = L / $.scale;
        return clampView(
          {
            scale: L,
            tx: g - (g - $.tx) * A,
            ty: m - (m - $.ty) * A,
          },
          k.width,
          k.height,
        );
      });
    },
    [k.width, k.height],
  );
  const onWheel = useCallback(
    (a) => {
      if (
        (mode === "single" && zeroGeo) ||
        !(a.ctrlKey || a.metaKey || !Q || S.scale > 1.01)
      ) {
        return;
      }
      a.preventDefault();
      const m = et.current?.getBoundingClientRect();
      if (!m) {
        return;
      }
      const $ = a.clientX - m.left;
      const L = a.clientY - m.top;
      const A = -a.deltaY;
      const O = Math.exp(Math.max(-0.25, Math.min(0.25, A * 0.0025)));
      X(false);
      y(O, $, L);
    },
    [mode, zeroGeo, Q, S.scale, y],
  );
  useEffect(() => {
    // 直接写 onWheel 拦不住浏览器自己的滚动和缩放，网页会跟着一起动
    const el = et.current;
    el?.addEventListener("wheel", onWheel, { passive: false });
    return () => el?.removeEventListener("wheel", onWheel);
  });
  const onDoubleClick = useCallback(
    (a) => {
      if (
        (mode === "single" && zeroGeo) ||
        a.target.closest(
          ".rk-zoom-bar, .rk-inspector, .rk-ov-hit, .rk-ov-badge, .rk-stop-hit",
        )
      ) {
        return;
      }
      const g = et.current?.getBoundingClientRect();
      if (!g) {
        return;
      }
      const m = a.clientX - g.left;
      const $ = a.clientY - g.top;
      if (S.scale >= 3.5) {
        wt();
      } else {
        X(false);
        y(1.85, m, $);
      }
    },
    [mode, zeroGeo, S.scale, wt, y],
  );
  const onPointerMove = useCallback(
    (a) => {
      const Et_current = Et.current;
      const m = performance.now();
      const $ = Math.max(1, m - Et_current.lastTs);
      const L = Math.hypot(
        a.clientX - Et_current.lastX,
        a.clientY - Et_current.lastY,
      );
      Et_current.speed = L / $;
      Et_current.lastX = a.clientX;
      Et_current.lastY = a.clientY;
      Et_current.lastTs = m;
      if (rt.current.active && rt.current.id === a.pointerId) {
        const A = a.clientX - rt.current.x;
        const O = a.clientY - rt.current.y;
        if (Math.hypot(A, O) > 3) {
          rt.current.moved = true;
        }
        it((D) =>
          clampView(
            {
              scale: D.scale,
              tx: rt.current.tx + A,
              ty: rt.current.ty + O,
            },
            k.width,
            k.height,
          ),
        );
        return;
      }
      if (Et_current.idleTimer) {
        clearTimeout(Et_current.idleTimer);
      }
      Et_current.idleTimer = setTimeout(() => {
        Et_current.speed = 0;
        if (Et_current.pendingKey) {
          const A = Et_current.pendingKey;
          Et_current.pendingKey = null;
          onHoverTargetKey(A);
        }
      }, 70);
    },
    [k.width, k.height, onHoverTargetKey],
  );
  const onPointerDown = useCallback(
    (a) => {
      if (!(
        a.button !== 0 ||
        (mode === "single" && zeroGeo) ||
        a.target.closest(
          ".rk-zoom-bar, .rk-inspector, .rk-ov-hit, .rk-ov-badge, .rk-stop-hit",
        ) ||
        S.scale <= 1.01
      )) {
        rt.current = {
          active: true,
          id: a.pointerId,
          x: a.clientX,
          y: a.clientY,
          tx: S.tx,
          ty: S.ty,
          moved: false,
        };
        vt(true);
        a.currentTarget.setPointerCapture(a.pointerId);
      }
    },
    [mode, zeroGeo, S],
  );
  const z = useCallback((a) => {
    if (!(!rt.current.active || rt.current.id !== a.pointerId)) {
      rt.current.active = false;
      vt(false);
      try {
        a.currentTarget.releasePointerCapture(a.pointerId);
      } catch {}
    }
  }, []);
  const qt = useCallback(
    (a) => {
      const Et_current = Et.current;
      if (Et_current.exitTimer) {
        clearTimeout(Et_current.exitTimer);
        Et_current.exitTimer = 0;
      }
      if (Et_current.dwellTimer) {
        clearTimeout(Et_current.dwellTimer);
        Et_current.dwellTimer = 0;
      }
      if (Et_current.speed > 0.75) {
        Et_current.pendingKey = a;
        return;
      }
      Et_current.pendingKey = null;
      Et_current.dwellTimer = setTimeout(() => {
        onHoverTargetKey(a);
      }, 85);
    },
    [onHoverTargetKey],
  );
  const onPointerLeave = useCallback(() => {
    const Et_current = Et.current;
    Et_current.pendingKey = null;
    if (Et_current.dwellTimer) {
      clearTimeout(Et_current.dwellTimer);
      Et_current.dwellTimer = 0;
    }
    if (Et_current.exitTimer) {
      clearTimeout(Et_current.exitTimer);
    }
    Et_current.exitTimer = setTimeout(() => {
      onHoverTargetKey(null);
    }, 140);
  }, [onHoverTargetKey]);
  useEffect(() => {
    const a = (g) => {
      if (g.key !== "0" || g.metaKey || g.ctrlKey || g.altKey) {
        return;
      }
      const m = g.target?.tagName;
      if (!(m === "INPUT" || m === "TEXTAREA" || m === "SELECT")) {
        if (S.scale > 1.01) {
          wt();
        }
      }
    };
    window.addEventListener("keydown", a);
    return () => window.removeEventListener("keydown", a);
  }, [S.scale, wt]);
  const Zt = useMemo(() => {
    if (k.stackedHud) {
      return [
        [
          Math.max(0, k.width - 136),
          Math.max(0, k.height - 46),
          k.width,
          k.height,
        ],
      ];
    }
    const a = [
      0,
      0,
      Math.min(k.width * (compact ? 0.72 : 0.56), compact ? 380 : 460),
      compact ? 146 : 160,
    ];
    const g = [Math.max(0, k.width - (compact ? 220 : 250)), 0, k.width, 60];
    const m = [
      0,
      Math.max(0, k.height - (compact ? 84 : 104)),
      k.width,
      k.height,
    ];
    const $ = [
      Math.max(0, k.width - 230),
      Math.max(0, k.height - 134),
      k.width,
      k.height,
    ];
    return [a, g, m, $];
  }, [k.width, k.height, k.stackedHud, compact]);
  const bt = activeGhost ?? focus?.ghost ?? null;
  const Gt = useMemo(() => {
    if (bt) {
      return endpointTone(bt.endpointLossPct, true);
    }
    return "ok";
  }, [bt]);
  const Ft = useMemo(() => {
    if (!focus || !bt) {
      return null;
    }
    return compareWithGhost(
      focus.hops,
      focus.carrierTag,
      bt.hops,
      bt.carrierTag || bt.toCarrierTag,
    );
  }, [focus, bt]);
  const Vt = bt
    ? `┄ 历史路径：${Ft ? Ft.ghostSummary : lineSummary(bt.carrierTag || bt.toCarrierTag)}`
    : "";
  const St = useMemo(() => {
    const a = stops.map((C) => ({
      ...C,
      rawRx: q.x(C.lon),
      rawRy: q.y(C.lat),
    }));
    const pts = layoutStops(a, S.scale, S.tx, S.ty, k, compact, k.stackedHud);
    const m = buildArcs(pts, false);
    const arcs = pts.slice(1).map((C, H) => {
      const K = m[H];
      const screenLen = K.length * S.scale;
      return {
        index: H,
        tone: C.tone === "home" ? "ok" : C.tone,
        addMs: C.deltaMs,
        silentBefore: C.silentBefore,
        screenLen,
        ...K,
      };
    });
    const set = new Set();
    const A = ghostVisible
      ? ghostStops.map((C) => {
          const rx = q.x(C.lon);
          const ry = q.y(C.lat);
          const U = 6 / Math.max(1, S.scale);
          const yt = pts.findIndex(
            (s, p) =>
              !set.has(p) &&
              (!!(s.city && C.city && s.city === C.city) ||
                Math.hypot(s.rawRx - rx, s.rawRy - ry) < U),
          );
          if (yt >= 0) {
            set.add(yt);
            const s = pts[yt];
            return {
              ...C,
              rx: s.rx,
              ry: s.ry,
              matched: true,
            };
          }
          return {
            ...C,
            rx,
            ry,
            matched: false,
          };
        })
      : [];
    const O = buildArcs(A, true);
    const D = A.slice(1).map((C, H) => {
      const K = A[H];
      const sameAsCurrent = arcs.some(
        (yt) =>
          Math.hypot(yt.x0 - K.rx, yt.y0 - K.ry) < 3 &&
          Math.hypot(yt.x1 - C.rx, yt.y1 - C.ry) < 3,
      );
      return {
        index: H,
        sameAsCurrent,
        ...O[H],
      };
    });
    const G = D.some((C) => !C.sameAsCurrent);
    const ghostArcs = G ? D.filter((C) => !C.sameAsCurrent) : [];
    const ghostPts = G
      ? A.filter((C, H) =>
          ghostArcs.some((K) => K.index === H || K.index + 1 === H),
        )
      : [];
    const J = [...Zt];
    const xt = [];
    const lt = [];
    const ct = (C, H) => {
      for (const K of C) {
        for (let U = 1; U <= 13; U += 1) {
          const yt = U / 14;
          const s = bezierPoint(
            K.x0,
            K.y0,
            K.c1x,
            K.c1y,
            K.c2x,
            K.c2y,
            K.x1,
            K.y1,
            yt,
          );
          const p = s.x * S.scale + S.tx;
          const I = s.y * S.scale + S.ty;
          H.push([p - 6, I - 6, p + 6, I + 6]);
        }
      }
    };
    ct(arcs, xt);
    if (ghostVisible) {
      ct(ghostArcs, lt);
    }
    const Rt = pts.map((C, H) => {
      const K = H > 0 ? pts[H - 1] : null;
      const U = H < pts.length - 1 ? pts[H + 1] : null;
      const yt = !!(K && U && C.sy > K.sy + 14 && C.sy > U.sy + 14);
      const s = C.displayLabel || C.city;
      const p = K ? C.sx - K.sx : 0;
      const I = K ? C.sy - K.sy : 0;
      const B = U ? U.sx - C.sx : 0;
      const st = U ? U.sy - C.sy : 0;
      const Ct = Math.hypot(p, I) || 1;
      const ge = Math.hypot(B, st) || 1;
      const fe = (K ? p / Ct : 0) + (U ? B / ge : 0);
      const Ce = (K ? I / Ct : 0) + (U ? st / ge : 0);
      let preferredDirs;
      if (!K && U) {
        preferredDirs =
          st > 10
            ? B >= 0
              ? ["above", "topLeft", "left", "right", "below"]
              : ["above", "topRight", "right", "left", "below"]
            : B < 0
              ? ["above", "right", "topRight", "below", "left"]
              : ["above", "left", "topLeft", "below", "right"];
      } else if (K && !U) {
        preferredDirs =
          I > 10
            ? p >= 0
              ? ["below", "right", "bottomRight", "left", "above"]
              : ["below", "left", "bottomLeft", "right", "above"]
            : I < -10
              ? ["above", "left", "topLeft", "right", "below"]
              : ["right", "above", "below", "left"];
      } else if (Math.abs(Ce) > Math.abs(fe) * 0.65) {
        preferredDirs =
          p >= 0 && B <= 0
            ? ["right", "left", "bottomRight", "topRight", "below", "above"]
            : ["left", "right", "bottomLeft", "topLeft", "below", "above"];
      } else {
        preferredDirs = yt
          ? ["below", "bottomLeft", "bottomRight", "left", "right", "above"]
          : ["above", "topLeft", "topRight", "below", "left", "right"];
      }
      return {
        x: C.sx,
        y: C.sy,
        width: WorldMap.textWidth(
          `${s} ${C.isOrigin ? "起点" : `${formatLatency(C.ms)}ms`}`,
          {
            cjk: 11.5,
            latin: 6.6,
          },
        ),
        priority:
          C.isOrigin || C.isDest
            ? 1000000000
            : 400 + C.deltaMs + (C.lossPct > 0 ? 500 : 0),
        preferBelow:
          yt || (C.coLocatedTotal >= 2 && C.coLocatedIndex % 2 === 1),
        preferredDirs,
      };
    });
    const placed = placeLabels(
      Rt,
      k.width,
      k.height,
      J,
      S.scale >= 1.8 ? 9 : 12,
      xt,
      lt,
    );
    const Ot = [
      ...J,
      ...xt,
      ...pts.map((C) => [C.sx - 15, C.sy - 15, C.sx + 15, C.sy + 15]),
    ];
    for (let C = 0; C < placed.length; C += 1) {
      const H = placed[C];
      if (!H) {
        continue;
      }
      const K = Rt[C].width;
      const U =
        H.anchor === "middle"
          ? H.x - K / 2
          : H.anchor === "end"
            ? H.x - K
            : H.x;
      Ot.push([U, H.y - 14, U + K, H.y + 4]);
    }
    let ghostHint = null;
    if (!compact && ghostVisible && ghostArcs.length > 0 && Vt) {
      const C = ghostArcs[0];
      const H = C.mx * S.scale + S.tx;
      const K = C.my * S.scale + S.ty;
      const U =
        WorldMap.textWidth(Vt, {
          cjk: 11,
          latin: 6.3,
        }) /
          2 +
        6;
      const yt = [
        [H, K + 22],
        [H, K + 36],
        [H - U - 18, K + 14],
        [H, K - 18],
      ];
      for (const [s, p] of yt) {
        const I = [s - U, p - 12, s + U, p + 5];
        if (
          !(
            I[0] < 14 ||
            I[2] > k.width - 14 ||
            I[1] < 14 ||
            I[3] > k.height - 14
          ) &&
          !pts.some((B) => Math.hypot(B.sx - s, B.sy - p) < 18) &&
          !Ot.some((B) => boxesOverlap(I, B, 4))
        ) {
          ghostHint = {
            x: s,
            y: p,
          };
          break;
        }
      }
    }
    return {
      pts,
      arcs,
      ghostPts,
      ghostArcs,
      placed,
      ghostHint,
    };
  }, [stops, ghostStops, ghostVisible, Vt, q, S, k, compact, Zt]);
  const Mt = useMemo(() => {
    if (mode !== "overview") {
      return {
        routes: [],
        originPt: null,
      };
    }
    const a = At.map((O, D) => {
      const projected = O.points.map((J) => ({
        ...J,
        rx: q.x(J.lon),
        ry: q.y(J.lat),
      }));
      const segs = buildArcs(projected, D % 2 === 1);
      const dest = projected[projected.length - 1];
      return {
        ...O,
        projected,
        segs,
        dest,
        destSx: dest.rx * S.scale + S.tx,
        destSy: dest.ry * S.scale + S.ty,
      };
    });
    const g = a[0]?.projected[0];
    const originPt = g
      ? {
          rx: g.rx,
          ry: g.ry,
          sx: g.rx * S.scale + S.tx,
          sy: g.ry * S.scale + S.ty,
          label: g.city || "起点",
        }
      : nodeOrigin
        ? {
            rx: q.x(nodeOrigin.lon),
            ry: q.y(nodeOrigin.lat),
            sx: q.x(nodeOrigin.lon) * S.scale + S.tx,
            sy: q.y(nodeOrigin.lat) * S.scale + S.ty,
            label:
              canonicalHopCity(nodeOrigin.city, nodeOrigin.country) || "起点",
          }
        : null;
    const $ = [...Zt];
    if (originPt) {
      $.push([
        originPt.sx - 18,
        originPt.sy - 16,
        originPt.sx + 68,
        originPt.sy + 16,
      ]);
    }
    const L = a
      .map((O, D) => D)
      .sort((O, D) => {
        const target = a[O].target;
        const target_1 = a[D].target;
        const j =
          (target.endpointLossPct >= 1 || !target.destinationReached
            ? 1000
            : 0) +
          (target.hasGhost ? 500 : 0) +
          (500 - Math.min(500, target.endpointAvgMs ?? 500));
        return (
          (target_1.endpointLossPct >= 1 || !target_1.destinationReached
            ? 1000
            : 0) +
          (target_1.hasGhost ? 500 : 0) +
          (500 - Math.min(500, target_1.endpointAvgMs ?? 500)) -
          j
        );
      });
    const map = new Map();
    for (const O of L) {
      const D = a[O];
      const shortName = truncateLabel(maskHost(D.target.displayName, masked));
      const carrier = lineSummary(D.target.carrierTag);
      const msText = D.target.destinationReached
        ? `${formatLatency(D.target.endpointAvgMs)}ms`
        : "超时";
      const flag = regionName(D.dest.cc);
      const xt = WorldMap.textWidth(`${shortName} ${carrier} ${msText}`, {
        cjk: 11,
        latin: 6.5,
      });
      const w = Math.round(xt + (flag ? 34 : 24));
      const h = 22;
      const Rt = [
        [D.destSx - w - 12, D.destSy - h / 2],
        [D.destSx - w / 2, D.destSy - h - 10],
        [D.destSx + 12, D.destSy - h / 2],
        [D.destSx - w / 2, D.destSy + 12],
        [D.destSx - w - 12, D.destSy + 12],
        [D.destSx + 12, D.destSy - h - 10],
      ];
      for (const [$t, Ot] of Rt) {
        const Bt = Math.max(10, Math.min(k.width - w - 10, $t));
        const C = Math.max(12, Math.min(k.height - h - 12, Ot));
        const H = [Bt, C, Bt + w, C + h];
        if (!$.some((K) => boxesOverlap(H, K, 4))) {
          $.push(H);
          map.set(O, {
            x: Bt,
            y: C,
            w,
            h,
            flag,
            shortName,
            carrier,
            msText,
          });
          break;
        }
      }
    }
    return {
      routes: a.map((O, D) => ({
        ...O,
        badge: map.get(D) ?? null,
      })),
      originPt,
    };
  }, [mode, At, q, S, k.width, k.height, nodeOrigin, masked, Zt]);
  const Wt = useMemo(() => {
    if (mode !== "single" || !zeroGeo || !focus) {
      return [];
    }
    const a = endpointTone(focus.endpointLossPct, focus.destinationReached);
    const m = focus.hops.filter(isRespondingHop).slice(0, 12);
    if (!m.length) {
      return [];
    }
    const $ = k.stackedHud ? 26 : compact ? 106 : 162;
    const L = k.stackedHud ? 46 : compact ? 86 : 108;
    const sy = Math.max(
      $ + 36,
      Math.min(k.height - L - 36, ($ + (k.height - L)) / 2),
    );
    const O = k.stackedHud ? 32 : compact ? 44 : Math.max(76, k.width * 0.11);
    const D = Math.max(120, k.width - O * 2);
    let G = 0;
    return m.map((P, j) => {
      const J = hopAvg(P) ?? G;
      const deltaMs = j === 0 ? 0 : Math.max(0, Math.round((J - G) * 10) / 10);
      G = Math.max(G, J);
      const lt = hopLoss(P);
      const host = String(P.hopIp || P.host || "--").trim();
      const Rt = String(P.asn || "").trim();
      const $t = String(P.org || "").trim();
      const Ot = String(P.lineTag || P.netLabel || "").trim();
      const Bt =
        j === 0
          ? "home"
          : focus.endpointLossPct >= 3 && lt >= 3
            ? endpointTone(lt, true)
            : j === m.length - 1
              ? a
              : "ok";
      const sx = m.length === 1 ? k.width / 2 : O + (j / (m.length - 1)) * D;
      return {
        id: `sch-${P.hop}-${j}`,
        hopStart: P.hop,
        hopEnd: P.hop,
        lat: 0,
        lon: 0,
        city:
          j === 0
            ? "本机起点"
            : j === m.length - 1
              ? maskHost(focus.displayName, masked)
              : `#${P.hop} 跳`,
        country: P.country ? String(P.country).toUpperCase() : null,
        ms: J,
        deltaMs,
        lossPct: lt,
        ips: host ? [host] : [],
        asns: Rt ? [Rt] : [],
        org: $t || "无公网地理坐标跳点",
        lineTag: Ot || (j === 0 ? "起点" : ""),
        netKey: (Rt || Ot || $t).toLowerCase(),
        netShort: Ot || $t || Rt,
        displayLabel:
          j === 0
            ? "本机起点"
            : j === m.length - 1
              ? maskHost(focus.displayName, masked)
              : `#${P.hop} 跳`,
        coLocatedIndex: 0,
        coLocatedTotal: 1,
        tone: Bt,
        trendKey: `hop:${P.hop}`,
        silentBefore: 0,
        hopDetails: [
          {
            hop: P.hop,
            avgMs: hopAvg(P),
            lossPct: lt,
            bestMs:
              typeof (P.bestMs ?? P.best) === "number"
                ? Number(P.bestMs ?? P.best)
                : null,
            worstMs:
              typeof (P.worstMs ?? P.worst) === "number"
                ? Number(P.worstMs ?? P.worst)
                : null,
            stdDev:
              typeof (P.stdDev ?? P.stdev) === "number"
                ? Number(P.stdDev ?? P.stdev)
                : null,
            host,
            asn: Rt,
            org: $t,
            lineTag: Ot,
          },
        ],
        isOrigin: j === 0,
        isDest: j === m.length - 1 && m.length > 1,
        sx,
        sy,
      };
    });
  }, [mode, zeroGeo, focus, masked, k.width, k.height, k.stackedHud, compact]);
  const Pt = pinnedStopId || It;
  const stop = useMemo(() => {
    if (mode !== "single" || !Pt) {
      return null;
    }
    if (zeroGeo) {
      return Wt.find((a) => a.id === Pt) || null;
    }
    return St.pts.find((a) => a.id === Pt) || null;
  }, [mode, Pt, zeroGeo, Wt, St.pts]);
  const pt = useMemo(() => {
    if (
      targets.some(
        (a) => endpointTone(a.endpointLossPct, a.destinationReached) === "err",
      )
    ) {
      return "err";
    }
    return "warn";
  }, [targets]);
  const Kt = useCallback(
    (a) => {
      if (hoveredTargetKey) {
        return a.targetKey === hoveredTargetKey;
      }
      if (nt === "ALERT" || (!nt && anomalyOnly)) {
        return endpointTone(a.endpointLossPct, a.destinationReached) === pt;
      }
      if (nt) {
        return (a.isp || "intl").toLowerCase() === nt;
      }
      return false;
    },
    [hoveredTargetKey, nt, anomalyOnly, pt],
  );
  const ne = mode === "overview" && !!(hoveredTargetKey || nt || anomalyOnly);
  const ft = 1 / S.scale;
  const gt = 1 / S.scale ** 0.72;
  if (mode === "single" && zeroGeo && focus) {
    const a = endpointTone(focus.endpointLossPct, focus.destinationReached);
    const g = toneColor(a);
    return (
      <div
        ref={et}
        className="rk-stage rk-stage-dotgrid"
        data-mode="single"
        data-compact={compact ? "true" : "false"}
        onClick={(m) => {
          if (
            pinnedStopId &&
            !m.target.closest(".rk-stop-hit, .rk-inspector")
          ) {
            onPinStopId(null);
          }
        }}
      >
        <svg
          className="rk-map-svg"
          viewBox={`0 0 ${k.width} ${k.height}`}
          role="img"
          aria-label="逐跳路由路径图"
        >
          <defs>
            <pattern
              id="rk-dot-pattern"
              width="26"
              height="26"
              patternUnits="userSpaceOnUse"
            >
              <circle
                cx="1.5"
                cy="1.5"
                r="0.95"
                className="rk-dot-pattern-fill"
              />
            </pattern>
          </defs>
          <rect width={k.width} height={k.height} fill="url(#rk-dot-pattern)" />
          {Wt.slice(1).map((m, $) => {
            const L = Wt[$];
            const A = arcControl(L.sx, L.sy, m.sx, m.sy, 1, 0.08);
            const O = toneColor(m.tone === "home" ? a : m.tone);
            return (
              <g className="rk-single-arc" key={`sarc-${$}`}>
                <path
                  className="rk-arc-halo"
                  d={A.d}
                  stroke={O}
                  strokeWidth={4.2}
                />
                <path
                  className="rk-arc-base"
                  d={A.d}
                  stroke={O}
                  strokeWidth={2.15}
                />
                {A.length >= 32 ? (
                  <path
                    className="rk-chevron"
                    d="M -4 -3 L 2.5 0 L -4 3"
                    stroke={O}
                    strokeWidth={1.6}
                    transform={`translate(${A.mx.toFixed(1)} ${A.my.toFixed(1)}) rotate(${A.angleDeg.toFixed(1)})`}
                  />
                ) : null}
              </g>
            );
          })}
          {Wt.map((m) => {
            const $ = Pt === m.id;
            const L = m.isOrigin
              ? "var(--text-color)"
              : toneColor(m.tone === "home" ? a : m.tone);
            const A = m.isOrigin || m.isDest ? 5.2 : 4;
            const O = m.ips[0] ? maskHost(m.ips[0], masked) : "";
            const D =
              compact || Wt.length > 6
                ? `${formatLatency(m.ms)}ms`
                : `${O ? `${O} · ` : ""}${formatLatency(m.ms)}ms`;
            return (
              <g
                className="rk-stop-hit"
                data-active={$ ? "true" : "false"}
                onPointerEnter={() => Lt(m.id)}
                onPointerLeave={() =>
                  Lt((G) => {
                    if (G === m.id) {
                      return null;
                    }
                    return G;
                  })
                }
                onClick={(G) => {
                  G.stopPropagation();
                  onPinStopId(pinnedStopId === m.id ? null : m.id);
                }}
                key={m.id}
              >
                <circle cx={m.sx} cy={m.sy} r={18} className="rk-hit-area" />
                {m.isDest || m.lossPct >= 5 ? (
                  <circle
                    cx={m.sx}
                    cy={m.sy}
                    r={A}
                    stroke={g}
                    className="rk-end-pulse"
                  />
                ) : null}
                <circle
                  cx={m.sx}
                  cy={m.sy}
                  r={$ ? A * 1.25 : A}
                  fill={
                    m.isOrigin
                      ? "var(--text-color)"
                      : "var(--route-stage-canvas)"
                  }
                  stroke={L}
                  strokeWidth={m.isDest ? 2.4 : 2}
                  className="rk-stop-dot"
                />
                <text
                  x={m.sx}
                  y={m.sy - 14}
                  textAnchor="middle"
                  className="rk-map-label"
                  data-focused={$ ? "true" : "false"}
                >
                  {m.city}
                </text>
                <text
                  x={m.sx}
                  y={m.sy + 22}
                  textAnchor="middle"
                  className="rk-map-label-sub"
                >
                  {D}
                </text>
              </g>
            );
          })}
        </svg>
        {stop ? (
          <StopCard
            stop={stop}
            trend={
              focus.hopTrends[stop.trendKey] ||
              focus.hopTrends[`hop:${stop.hopEnd}`] ||
              []
            }
            pinned={pinnedStopId === stop.id}
            masked={masked}
            compact={compact}
            box={k}
            onUnpin={() => onPinStopId(null)}
          />
        ) : null}
      </div>
    );
  }
  return (
    <div
      ref={et}
      className="rk-stage"
      data-mode={mode}
      data-compact={compact ? "true" : "false"}
      data-zoomed={S.scale > 1.01 ? "true" : "false"}
      data-dragging={tt ? "true" : "false"}
      data-ov-motion={mt ? "hover" : "all"}
      data-ov-has-focus={ne ? "true" : "false"}
      data-ghost-hot={ghostHot ? "true" : "false"}
      onDoubleClick={onDoubleClick}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={z}
      onPointerCancel={z}
      onClick={(a) => {
        if (rt.current.moved) {
          rt.current.moved = false;
          return;
        }
        if (pinnedStopId && !a.target.closest(".rk-stop-hit, .rk-inspector")) {
          onPinStopId(null);
        }
      }}
    >
      <svg
        className="rk-map-svg"
        viewBox={`0 0 ${k.width} ${k.height}`}
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label={mode === "overview" ? "路由总览地图" : "路由路径地图"}
      >
        <g
          transform={`translate(${S.tx.toFixed(2)} ${S.ty.toFixed(2)}) scale(${S.scale.toFixed(4)})`}
        >
          <path className="rk-grid" d={d} strokeWidth={0.7 * ft} />
          {d_3 ? (
            <path className="rk-land" d={d_3} strokeWidth={0.7 * ft} />
          ) : null}
          {mode === "overview" ? (
            <>
              {Mt.routes.map((a) => {
                const g = Kt(a.target);
                const m = a.tone === "err" || a.tone === "warn";
                const $ = mt && !g && !m;
                const L = toneColor(a.tone);
                return (
                  <g
                    className="rk-ov-route"
                    data-tone={a.tone}
                    data-focused={g ? "true" : "false"}
                    data-dense-bg={$ ? "true" : "false"}
                    key={a.target.targetKey}
                  >
                    {a.segs.map((A, O) => (
                      <g key={O}>
                        {$ ? null : (
                          <path
                            className="rk-arc-halo"
                            d={A.d}
                            stroke={L}
                            strokeWidth={(g ? 5.2 : 3.6) * gt}
                          />
                        )}
                        <path
                          className="rk-arc-base"
                          d={A.d}
                          stroke={L}
                          strokeWidth={(g ? 2.4 : $ ? 1.1 : 1.75) * gt}
                        />
                        {!$ && A.length * S.scale >= 80 ? (
                          <path
                            className="rk-chevron"
                            d="M -4 -3 L 2.2 0 L -4 3"
                            stroke={L}
                            strokeWidth={1.55 * gt}
                            transform={`translate(${A.mx.toFixed(1)} ${A.my.toFixed(1)}) rotate(${A.angleDeg.toFixed(1)}) scale(${gt.toFixed(3)})`}
                          />
                        ) : null}
                      </g>
                    ))}
                  </g>
                );
              })}
              {Mt.originPt ? (
                <g className="rk-origin-mark">
                  <circle
                    className="rk-origin-halo"
                    cx={Mt.originPt.rx}
                    cy={Mt.originPt.ry}
                    r={9 * ft}
                  />
                  <circle
                    className="rk-origin-dot"
                    cx={Mt.originPt.rx}
                    cy={Mt.originPt.ry}
                    r={4.8 * ft}
                    strokeWidth={1.8 * ft}
                  />
                </g>
              ) : null}
              {Mt.routes.map((a) => {
                const g = Kt(a.target);
                const m = toneColor(a.tone);
                const $ = a.tone === "err";
                return (
                  <g
                    className="rk-ov-hit"
                    data-focused={g ? "true" : "false"}
                    onPointerEnter={() => qt(a.target.targetKey)}
                    onPointerLeave={onPointerLeave}
                    onClick={(L) => {
                      L.stopPropagation();
                      onSelectTarget(a.target.targetKey);
                    }}
                    key={`dest-${a.target.targetKey}`}
                  >
                    <circle
                      cx={a.dest.rx}
                      cy={a.dest.ry}
                      r={12 * ft}
                      className="rk-hit-area"
                    />
                    {$ ? (
                      <circle
                        cx={a.dest.rx}
                        cy={a.dest.ry}
                        r={4.5 * ft}
                        stroke={m}
                        className="rk-end-pulse"
                      />
                    ) : null}
                    <circle
                      cx={a.dest.rx}
                      cy={a.dest.ry}
                      r={(g ? 4.8 : 3.5) * ft}
                      fill={m}
                      strokeWidth={1.5 * ft}
                      className="rk-dest-dot"
                    />
                  </g>
                );
              })}
            </>
          ) : (
            <>
              {ghostVisible && St.ghostArcs.length > 0 ? (
                <g
                  className="rk-ghost-group"
                  onPointerEnter={() => onGhostHotChange(true)}
                  onPointerLeave={() => onGhostHotChange(false)}
                >
                  {St.ghostArcs.map((a) => (
                    <g key={`ghost-${a.index}`}>
                      <path
                        className="rk-ghost-hit"
                        d={a.d}
                        strokeWidth={12 * ft}
                      />
                      <path
                        className="rk-ghost-halo"
                        d={a.d}
                        stroke={
                          ghostHot ? toneColor(Gt) : "var(--route-wire-muted)"
                        }
                        strokeWidth={(ghostHot ? 5.2 : 3.2) * gt}
                      />
                      <path
                        className="rk-ghost-arc"
                        d={a.d}
                        stroke={
                          ghostHot ? toneColor(Gt) : "var(--route-wire-muted)"
                        }
                        strokeWidth={(ghostHot ? 2.2 : 1.55) * gt}
                        strokeDasharray={`${4.5 * gt} ${5.5 * gt}`}
                      />
                      {a.length * S.scale >= 72 ? (
                        <path
                          className="rk-chevron"
                          d="M -4 -3 L 2.2 0 L -4 3"
                          stroke={
                            ghostHot ? toneColor(Gt) : "var(--route-wire-muted)"
                          }
                          strokeWidth={1.4 * gt}
                          transform={`translate(${a.mx.toFixed(1)} ${a.my.toFixed(1)}) rotate(${a.angleDeg.toFixed(1)}) scale(${gt.toFixed(3)})`}
                        />
                      ) : null}
                    </g>
                  ))}
                  {St.ghostPts.map((a, g) => (
                    <circle
                      className="rk-ghost-dot"
                      cx={a.rx}
                      cy={a.ry}
                      r={2.8 * ft}
                      fill="var(--route-stage-canvas)"
                      stroke={
                        ghostHot ? toneColor(Gt) : "var(--route-seg-ghost)"
                      }
                      strokeWidth={1.4 * ft}
                      key={`gp-${g}`}
                    />
                  ))}
                </g>
              ) : null}
              {St.arcs.map((a) => {
                const g = hotLegIndex === a.index;
                const m =
                  ghostHot || (hotLegIndex !== null && hotLegIndex !== a.index);
                const $ = toneColor(a.tone);
                return (
                  <g
                    className="rk-single-arc"
                    data-hot={g ? "true" : "false"}
                    data-dim={m ? "true" : "false"}
                    key={`arc-${a.index}`}
                  >
                    <path
                      className="rk-arc-halo"
                      d={a.d}
                      stroke={$}
                      strokeWidth={(g ? 6 : 4.2) * gt}
                    />
                    <path
                      className="rk-arc-base"
                      d={a.d}
                      stroke={$}
                      strokeWidth={(g ? 3 : 2.15) * gt}
                    />
                    {a.screenLen >= 85 ? (
                      <path
                        className="rk-chevron"
                        d="M -3.6 -2.7 L 2.0 0 L -3.6 2.7"
                        stroke={$}
                        strokeWidth={1.5 * gt}
                        transform={`translate(${a.mx.toFixed(1)} ${a.my.toFixed(1)}) rotate(${a.angleDeg.toFixed(1)}) scale(${gt.toFixed(3)})`}
                      />
                    ) : null}
                  </g>
                );
              })}
              {St.pts.map((a, g) => {
                const m = pinnedStopId === a.id;
                const $ = Pt === a.id;
                const L = a.isOrigin ? "var(--route-ink-1)" : toneColor(a.tone);
                const A = (a.isOrigin ? 4.2 : a.isDest ? 4.5 : 3.2) * ft;
                const O = a.isDest && (a.tone === "err" || a.tone === "warn");
                return (
                  <g
                    className="rk-stop-hit"
                    data-active={$ ? "true" : "false"}
                    data-pinned={m ? "true" : "false"}
                    onPointerEnter={() => {
                      Lt(a.id);
                      if (g > 0) {
                        onHoverLegIndex?.(g - 1);
                      }
                    }}
                    onPointerLeave={() => {
                      Lt((D) => {
                        if (D === a.id) {
                          return null;
                        }
                        return D;
                      });
                      if (!pinnedStopId) {
                        onHoverLegIndex?.(null);
                      }
                    }}
                    onClick={(D) => {
                      D.stopPropagation();
                      const G = pinnedStopId === a.id ? null : a.id;
                      onPinStopId(G);
                      onHoverLegIndex?.(G && g > 0 ? g - 1 : null);
                    }}
                    key={a.id}
                  >
                    <circle
                      cx={a.rx}
                      cy={a.ry}
                      r={14 * ft}
                      className="rk-hit-area"
                    />
                    {O ? (
                      <circle
                        cx={a.rx}
                        cy={a.ry}
                        r={A}
                        stroke={L}
                        className="rk-end-pulse"
                      />
                    ) : null}
                    {$ ? (
                      <circle
                        cx={a.rx}
                        cy={a.ry}
                        r={A * 1.9}
                        className="rk-stop-halo"
                        fill={L}
                      />
                    ) : null}
                    <circle
                      cx={a.rx}
                      cy={a.ry}
                      r={$ ? A * 1.2 : A}
                      fill={
                        a.isOrigin
                          ? "var(--text-color)"
                          : "var(--route-stage-canvas)"
                      }
                      stroke={a.isOrigin ? "var(--route-stage-canvas)" : L}
                      strokeWidth={(a.isDest ? 2.2 : 1.8) * ft}
                      className="rk-stop-dot"
                    />
                  </g>
                );
              })}
            </>
          )}
        </g>
        <g className="rk-labels-layer">
          {mode === "overview" ? (
            <>
              {Mt.originPt ? (
                <text
                  x={(Mt.originPt.sx + 10).toFixed(1)}
                  y={(Mt.originPt.sy + 4).toFixed(1)}
                  className="rk-map-label"
                >
                  {Mt.originPt.label}起点
                </text>
              ) : null}
              {Mt.routes.map((a) => {
                const g = Kt(a.target);
                const m = toneColor(a.tone);
                const $ = a.tone === "err";
                const a_badge = a.badge;
                if (!a_badge) {
                  if (!g) {
                    return null;
                  }
                  const A = truncateLabel(
                    maskHost(a.target.displayName, masked),
                  );
                  const O = lineSummary(a.target.carrierTag);
                  const D = a.target.destinationReached
                    ? `${formatLatency(a.target.endpointAvgMs)}ms`
                    : "超时";
                  const href = regionName(a.dest.cc);
                  const P = Math.round(
                    WorldMap.textWidth(`${A} ${O} ${D}`, {
                      cjk: 11,
                      latin: 6.5,
                    }) + (href ? 34 : 24),
                  );
                  const j = 22;
                  const J = Math.max(
                    10,
                    Math.min(k.width - P - 10, a.destSx - P / 2),
                  );
                  const xt = Math.max(
                    12,
                    Math.min(
                      k.height - j - (k.stackedHud ? 46 : 92),
                      a.destSy - 30,
                    ),
                  );
                  return (
                    <g
                      className="rk-ov-badge rk-ov-badge-ephemeral"
                      data-focused="true"
                      key={`ebadge-${a.target.targetKey}`}
                    >
                      <rect
                        x={J}
                        y={xt}
                        width={P}
                        height={j}
                        rx={6}
                        className="rk-ov-badge-bg"
                        stroke={m}
                        strokeWidth={1.2}
                      />
                      {href ? (
                        <image
                          href={href}
                          x={J + 6}
                          y={xt + 6}
                          width={13}
                          height={10}
                          preserveAspectRatio="xMidYMid slice"
                        />
                      ) : (
                        <circle cx={J + 9} cy={xt + 11} r={2.6} fill={m} />
                      )}
                      <text
                        x={J + (href ? 24 : 16)}
                        y={xt + 14.5}
                        className="rk-ov-badge-text"
                      >
                        {A}
                        <tspan dx={4} fill={m} className="rk-ov-badge-carrier">
                          {O}
                        </tspan>
                        <tspan dx={4} className="rk-map-label-ms">
                          {D}
                        </tspan>
                      </text>
                    </g>
                  );
                }
                return (
                  <g
                    className="rk-ov-badge"
                    data-focused={g ? "true" : "false"}
                    data-err={$ ? "true" : "false"}
                    onPointerEnter={() => qt(a.target.targetKey)}
                    onPointerLeave={onPointerLeave}
                    onClick={(A) => {
                      A.stopPropagation();
                      onSelectTarget(a.target.targetKey);
                    }}
                    key={`badge-${a.target.targetKey}`}
                  >
                    <rect
                      x={a_badge.x}
                      y={a_badge.y}
                      width={a_badge.w}
                      height={a_badge.h}
                      rx={6}
                      className="rk-ov-badge-bg"
                      stroke={g || $ ? m : undefined}
                      strokeWidth={g ? 1.3 : 0.9}
                    />
                    {a_badge.flag ? (
                      <image
                        href={a_badge.flag}
                        x={a_badge.x + 6}
                        y={a_badge.y + 6}
                        width={13}
                        height={10}
                        preserveAspectRatio="xMidYMid slice"
                      />
                    ) : (
                      <circle
                        cx={a_badge.x + 9}
                        cy={a_badge.y + 11}
                        r={2.6}
                        fill={m}
                      />
                    )}
                    <text
                      x={a_badge.x + (a_badge.flag ? 24 : 16)}
                      y={a_badge.y + 14.5}
                      className="rk-ov-badge-text"
                    >
                      {a_badge.shortName}
                      <tspan dx={4} fill={m} className="rk-ov-badge-carrier">
                        {a_badge.carrier}
                      </tspan>
                      <tspan dx={4} className="rk-map-label-ms">
                        {a_badge.msText}
                      </tspan>
                    </text>
                  </g>
                );
              })}
            </>
          ) : (
            <>
              {St.ghostHint && !ghostHot && bt && Vt ? (
                <text
                  x={St.ghostHint.x.toFixed(1)}
                  y={St.ghostHint.y.toFixed(1)}
                  textAnchor="middle"
                  className="rk-ghost-hint"
                  onPointerEnter={() => onGhostHotChange(true)}
                  onPointerLeave={() => onGhostHotChange(false)}
                >
                  {Vt}
                </text>
              ) : null}
              {St.pts.map((a, g) => {
                const m = St.placed[g];
                const $ = Pt === a.id;
                if (!m && !$) {
                  return null;
                }
                const L = m ? m.x : Math.max(48, Math.min(k.width - 48, a.sx));
                const A = m ? m.y : Math.max(24, a.sy - 12);
                return (
                  <text
                    x={L.toFixed(1)}
                    y={A.toFixed(1)}
                    textAnchor={m?.anchor || "middle"}
                    className="rk-map-label"
                    data-focused={$ ? "true" : "false"}
                    key={`slbl-${a.id}`}
                  >
                    {a.displayLabel || a.city}
                    <tspan className="rk-map-label-ms" dx="5">
                      {a.isOrigin ? "起点" : `${formatLatency(a.ms)}ms`}
                    </tspan>
                  </text>
                );
              })}
            </>
          )}
        </g>
      </svg>
      {mode === "single" && ghostVisible && ghostHot && focus && bt ? (
        <div className="rk-ghost-callout" role="status">
          <span className="rk-ghost-callout-dot" data-tone={Gt} />
          <span>{historyLabel(focus, bt)}</span>
        </div>
      ) : null}
      {mode === "single" && stop && focus ? (
        <StopCard
          stop={stop}
          trend={
            focus.hopTrends[stop.trendKey] ||
            focus.hopTrends[`hop:${stop.hopEnd}`] ||
            []
          }
          pinned={pinnedStopId === stop.id}
          masked={masked}
          compact={compact}
          box={k}
          onUnpin={() => onPinStopId(null)}
        />
      ) : null}
      <div
        className="rk-zoom-bar"
        data-mode={mode}
        role="group"
        aria-label="地图缩放控制"
      >
        {S.scale > 1.01 ? (
          <button
            type="button"
            className="ds-button"
            data-size="sm"
            data-variant="ghost"
            aria-label="复位地图视角"
            onClick={wt}
          >
            <span>{S.scale.toFixed(1)}×</span>
            <span>复位</span>
          </button>
        ) : null}
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-shape="square"
          data-variant="ghost"
          aria-label="缩小地图"
          disabled={S.scale <= 1.01}
          onClick={() => y(1 / 1.45, k.width / 2, k.height / 2)}
        >
          <span className="rk-zoom-glyph" aria-hidden="true">
            −
          </span>
        </button>
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-shape="square"
          data-variant="ghost"
          aria-label="放大地图"
          onClick={() => {
            X(false);
            y(1.45, k.width / 2, k.height / 2);
          }}
        >
          <span className="rk-zoom-glyph" aria-hidden="true">
            +
          </span>
        </button>
        <span className="rk-zoom-sep" aria-hidden="true" />
        <button
          type="button"
          className="ds-button"
          data-size="sm"
          data-variant="ghost"
          aria-pressed={!Q}
          aria-label={Q ? "解锁滚轮缩放" : "锁定页面滚动"}
          data-tooltip={
            Q
              ? "滚轮缩放已锁定，点击解锁（也可双击，或按住 Ctrl / ⌘ 滚轮缩放）"
              : "滚轮缩放已解锁，点击恢复锁定"
          }
          onClick={() => X((a) => !a)}
        >
          <Icon name={Q ? "lock" : "unlock-status"} />
          <span className="rk-zoom-lock-label">{Q ? "已锁" : "已解锁"}</span>
        </button>
      </div>
    </div>
  );
}
function StopCard({ stop, trend, pinned, masked, compact, box, onUnpin }) {
  const r = regionName(stop.country);
  const b = Math.min(280, Math.max(220, box.width - 24));
  const f = stop.sx > box.width * 0.56;
  const x = stop.sy > box.height * 0.52;
  const N = Math.max(
    12,
    Math.min(box.width - b - 12, f ? stop.sx - b - 28 : stop.sx + 28),
  );
  const w = Math.max(
    10,
    Math.min(Math.max(10, box.height - 230), x ? stop.sy - 210 : stop.sy + 18),
  );
  const u = useMemo(() => {
    if (trend.length < 2) {
      return null;
    }
    const min = Math.min(...trend);
    const max = Math.max(...trend);
    const V = Math.max(0.5, max - min);
    const et = 92;
    const k = 24;
    const ut = trend.map((it, Q) => {
      const X = (Q / (trend.length - 1)) * et;
      const tt = k - 2.5 - ((it - min) / V) * (k - 5);
      return {
        x: X,
        y: tt,
      };
    });
    const S = ut[ut.length - 1];
    return {
      poly: ut.map((it) => `${it.x.toFixed(1)},${it.y.toFixed(1)}`).join(" "),
      endX: S.x,
      endY: S.y,
      min,
      max,
    };
  }, [trend]);
  const i = stop.isOrigin
    ? "起点"
    : stop.hopStart === stop.hopEnd
      ? `#${stop.hopStart}`
      : `#${stop.hopStart}–${stop.hopEnd}`;
  const M = stop.hopDetails[stop.hopDetails.length - 1] ?? null;
  const h = stop.hopDetails
    .map((E) => E.bestMs)
    .filter((E) => typeof E === "number" && Number.isFinite(E));
  const v = stop.hopDetails
    .map((E) => E.worstMs)
    .filter((E) => typeof E === "number" && Number.isFinite(E));
  const T =
    h.length && v.length
      ? `${formatLatency(Math.min(...h))}–${formatLatency(Math.max(...v))}`
      : "--";
  const R = M?.stdDev;
  const F = stop.lineTag ? lineLabel(stop.lineTag) : stop.netShort;
  const W = toneColor(stop.tone);
  return (
    <div
      className="rk-inspector"
      data-pinned={pinned ? "true" : "false"}
      style={{
        left: `${N}px`,
        top: `${w}px`,
      }}
      onClick={(E) => E.stopPropagation()}
    >
      <div className="rk-inspector-head">
        <div className="rk-inspector-title">
          {r ? <img className="rk-flag" src={r} alt="" /> : null}
          <strong>{stop.city}</strong>
          <span className="rk-inspector-hop">{i}</span>
        </div>
        <div className="rk-inspector-right">
          {F ? (
            <span className="rk-inspector-line" data-tone={stop.tone}>
              {F}
            </span>
          ) : null}
          {pinned ? (
            <button
              type="button"
              className="ds-button"
              data-size="sm"
              data-shape="square"
              data-variant="ghost"
              aria-label="取消固定"
              onClick={onUnpin}
            >
              <Icon name="close" />
            </button>
          ) : null}
        </div>
      </div>
      {stop.ips.length > 0 || stop.asns.length > 0 ? (
        <div className="rk-inspector-ip">
          {[
            stop.ips
              .slice(0, 1)
              .map((E) => maskHost(E, masked))
              .join(""),
            stop.asns.join(" / "),
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      ) : null}
      <div className="rk-inspector-grid">
        <div className="rk-inspector-cell">
          <span className="rk-inspector-k">累计 / 本段</span>
          <strong className="rk-inspector-v">
            {formatLatency(stop.ms)}
            {stop.deltaMs > 0 ? (
              <em className="rk-inspector-delta">
                {" +"}
                {formatLatency(stop.deltaMs)}
              </em>
            ) : null}
          </strong>
        </div>
        <div className="rk-inspector-cell">
          <span className="rk-inspector-k">最优–峰值</span>
          <strong className="rk-inspector-v">{T}</strong>
        </div>
        <div className="rk-inspector-cell">
          <span className="rk-inspector-k">丢包 / 抖动</span>
          <strong
            className="rk-inspector-v"
            data-tone={stop.lossPct >= 5 ? "err" : "ok"}
          >
            {formatLoss(stop.lossPct)}
            {" / "}
            {R != null ? formatLatency(R) : "--"}
          </strong>
        </div>
      </div>
      {u || stop.org ? (
        <div className="rk-inspector-spark">
          <div className="rk-inspector-spark-meta">
            <span className="rk-inspector-spark-title">
              {u ? `近 ${trend.length} 次本跳延迟` : "归属网络"}
            </span>
            <span className="rk-inspector-sub">
              {stop.org ||
                (u
                  ? `${formatLatency(u.min)}–${formatLatency(u.max)} ms`
                  : "--")}
            </span>
          </div>
          {u ? (
            <svg
              className="rk-spark-svg"
              viewBox="0 0 96 24"
              aria-hidden="true"
            >
              <polyline className="rk-spark-line" points={u.poly} stroke={W} />
              <circle cx={u.endX} cy={u.endY} r="2.2" fill={W} />
            </svg>
          ) : null}
        </div>
      ) : null}
      {stop.intraCityNets && stop.intraCityNets.length > 1 ? (
        <div className="rk-inspector-merged">
          城内交接：{stop.intraCityNets.join(" → ")}
        </div>
      ) : null}
      {stop.hopDetails.length > 1 ? (
        <div className="rk-inspector-merged">
          {"同城 "}
          {stop.hopDetails.length}
          {" 跳："}
          {stop.hopDetails
            .map((E) => `#${E.hop} ${formatLatency(E.avgMs)}ms`)
            .join(" · ")}
        </div>
      ) : null}
      {stop.inferredMetro ? (
        <div className="rk-inspector-silent">
          同城紧邻跳点（随前跳位置锚定）
        </div>
      ) : null}
      {stop.silentBefore > 0 ? (
        <div className="rk-inspector-silent">
          {"前序 "}
          {stop.silentBefore}
          {" 跳无响应"}
        </div>
      ) : null}
      <div className="rk-inspector-foot">
        <span>{pinned ? "已固定" : "悬停预览"}</span>
        <span>
          {pinned
            ? compact
              ? "点击空白处关闭"
              : "按 ESC 或点击空白处关闭"
            : "点击节点固定"}
        </span>
      </div>
    </div>
  );
}
function RouteWorkspace({
  board,
  variant = "full",
  className = "",
  masked = false,
  admin = false,
  loadingFocus = false,
  initialMode,
  headerExtra,
  focusActions,
  onSelectTarget,
  onDeleteSnapshot,
  deletingSnapshot = false,
}) {
  const compact = variant === "drawer";
  const board_targets = board.targets;
  const M = board_targets.length > 1;
  const [h, v] = useState(
    () => initialMode ?? (board.focus ? "single" : "overview"),
  );
  const [T, R] = useState(false);
  const [F, W] = useState("");
  const [E, Z] = useState(null);
  const [V, et] = useState(false);
  const [hoveredTargetKey, ut] = useState(null);
  const [hoveredIspGroup, it] = useState(null);
  const [Q, X] = useState(null);
  const [tt, vt] = useState(null);
  const [It, Lt] = useState(false);
  const [rt, Et] = useState(false);
  const [wt, At] = useState(null);
  const [mt, nt] = useState(null);
  const [Yt, q] = useState(false);
  const [resetSignal, pe] = useState(0);
  const ce = useRef(null);
  const Xt = useRef({
    targetIn: 0,
    targetOut: 0,
    ispIn: 0,
    ispOut: 0,
  });
  const board_focus = board.focus;
  useEffect(() => {
    const Xt_current = Xt.current;
    return () => {
      if (Xt_current.targetIn) {
        clearTimeout(Xt_current.targetIn);
      }
      if (Xt_current.targetOut) {
        clearTimeout(Xt_current.targetOut);
      }
      if (Xt_current.ispIn) {
        clearTimeout(Xt_current.ispIn);
      }
      if (Xt_current.ispOut) {
        clearTimeout(Xt_current.ispOut);
      }
    };
  }, []);
  const Me = useCallback((s) => {
    const Xt_current = Xt.current;
    if (Xt_current.targetOut) {
      clearTimeout(Xt_current.targetOut);
    }
    if (Xt_current.targetIn) {
      clearTimeout(Xt_current.targetIn);
    }
    Xt_current.targetIn = setTimeout(() => ut(s), 75);
  }, []);
  const Te = useCallback(() => {
    const Xt_current = Xt.current;
    if (Xt_current.targetIn) {
      clearTimeout(Xt_current.targetIn);
    }
    if (Xt_current.targetOut) {
      clearTimeout(Xt_current.targetOut);
    }
    Xt_current.targetOut = setTimeout(() => ut(null), 120);
  }, []);
  const ee = useCallback((s) => {
    const Xt_current = Xt.current;
    if (Xt_current.ispOut) {
      clearTimeout(Xt_current.ispOut);
    }
    if (Xt_current.ispIn) {
      clearTimeout(Xt_current.ispIn);
    }
    Xt_current.ispIn = setTimeout(() => it(s), 75);
  }, []);
  const onMouseLeave = useCallback(() => {
    const Xt_current = Xt.current;
    if (Xt_current.ispIn) {
      clearTimeout(Xt_current.ispIn);
    }
    if (Xt_current.ispOut) {
      clearTimeout(Xt_current.ispOut);
    }
    Xt_current.ispOut = setTimeout(() => it(null), 120);
  }, []);
  useEffect(() => {
    vt(null);
    X(null);
    At(null);
    const s = board_focus?.ghost ?? null;
    const p = !!(
      s &&
      (s.endedAt == null ||
        (board_focus?.createdAt || 0) - (s.endedAt || s.startedAt || 0) <=
          7 * 86400)
    );
    Lt(p);
    Et(false);
  }, [board_focus?.targetKey, board_focus?.snapshotId]);
  const activeGhost = wt ?? board_focus?.ghost ?? null;
  const { stops, mapStops, skipped, zeroGeo } = useMemo(() => {
    if (!board_focus) {
      return {
        stops: [],
        mapStops: [],
        skipped: 0,
        zeroGeo: false,
      };
    }
    const s = buildStops(
      board_focus.hops,
      board.nodeOrigin,
      board_focus.carrierTag,
      board_focus.destinationReached,
      board_focus.endpointAvgMs,
    );
    return {
      ...s,
      stops: applyEndpointTone(
        s.stops,
        board_focus.endpointLossPct,
        board_focus.destinationReached,
      ),
      mapStops: applyEndpointTone(
        mergeStops(
          s.stops,
          board_focus.destinationReached,
          board_focus.endpointAvgMs,
        ),
        board_focus.endpointLossPct,
        board_focus.destinationReached,
      ),
    };
  }, [board_focus, board.nodeOrigin]);
  const ghostStops = useMemo(() => {
    if (!activeGhost || !activeGhost.hops?.length) {
      return [];
    }
    const stops = buildStops(
      activeGhost.hops,
      board.nodeOrigin,
      activeGhost.carrierTag || activeGhost.toCarrierTag,
      true,
      activeGhost.endpointAvgMs,
    ).stops;
    return applyEndpointTone(
      mergeStops(stops, true, activeGhost.endpointAvgMs),
      activeGhost.endpointLossPct,
      true,
    );
  }, [activeGhost, board.nodeOrigin]);
  const Ft = useMemo(() => stopSegments(stops), [stops]);
  const hotLegIndex = useMemo(() => {
    if (Q === null) {
      return null;
    }
    const s = Ft[Q];
    if (!s || mapStops.length < 2) {
      return null;
    }
    for (let p = 0; p < mapStops.length - 1; p += 1) {
      if (
        mapStops[p]?.city === s.from.city &&
        mapStops[p + 1]?.city === s.to.city
      ) {
        return p;
      }
    }
    for (let p = 0; p < mapStops.length - 1; p += 1) {
      if (mapStops[p + 1]?.city === s.to.city) {
        return p;
      }
    }
    for (let p = 0; p < mapStops.length - 1; p += 1) {
      if (mapStops[p]?.city === s.to.city) {
        return p;
      }
    }
    return null;
  }, [Q, Ft, mapStops]);
  const onHoverLegIndex = useCallback(
    (s) => {
      if (s === null) {
        X(null);
        return;
      }
      const p = mapStops[s]?.city;
      const I = mapStops[s + 1]?.city;
      if (!I) {
        X(null);
        return;
      }
      const B = Ft.findIndex((Ct) => Ct.from.city === p && Ct.to.city === I);
      if (B >= 0) {
        X(B);
        return;
      }
      const st = Ft.findIndex((Ct) => Ct.to.city === I);
      X(st >= 0 ? st : null);
    },
    [Ft, mapStops],
  );
  const Mt = useMemo(() => {
    if (board_focus) {
      return pathTone(board_focus.hops, board_focus.carrierTag, {
        clean: true,
        endpointLossPct: board_focus.endpointLossPct,
        destinationReached: board_focus.destinationReached,
      });
    }
    return [];
  }, [board_focus]);
  const Wt = useMemo(() => {
    if (board_focus) {
      return focusSummary(board_focus);
    }
    return null;
  }, [board_focus]);
  const Pt = useMemo(() => {
    if (board_focus) {
      return endpointTone(
        board_focus.endpointLossPct,
        board_focus.destinationReached,
      );
    }
    return "ok";
  }, [board_focus]);
  const Tt = useMemo(() => {
    const items = [];
    for (const p of stops) {
      if (p.city && items[items.length - 1]?.city !== p.city) {
        items.push({
          key: p.id,
          city: p.city,
          cc: p.country,
        });
      }
    }
    if (items.length <= 6) {
      return {
        items,
        collapsed: false,
      };
    }
    return {
      items: [...items.slice(0, 2), ...items.slice(-3)],
      collapsed: true,
    };
  }, [stops]);
  const pt = useMemo(() => {
    let ok = 0;
    let warn = 0;
    let err = 0;
    for (const B of board_targets) {
      const st = endpointTone(B.endpointLossPct, B.destinationReached);
      switch (st) {
        case "err":
          err += 1;
          break;
        case "warn":
          warn += 1;
          break;
        default:
          ok += 1;
      }
    }
    return {
      ok,
      warn,
      err,
    };
  }, [board_targets]);
  const Kt = pt.err > 0 ? "err" : pt.warn > 0 ? "warn" : null;
  const anomalies = Kt === "err" ? pt.err : Kt === "warn" ? pt.warn : 0;
  const ft = Kt === "err" ? "异常" : "波动";
  const gt = useMemo(() => {
    const counts = new Map();
    let ghosts = 0;
    for (const I of board_targets) {
      const B = (I.isp || "intl").toLowerCase();
      counts.set(B, (counts.get(B) || 0) + 1);
      if (I.changeCount30d > 0) {
        ghosts += 1;
      }
    }
    return {
      counts,
      anomalies,
      ghosts,
    };
  }, [board_targets, anomalies]);
  const a = useMemo(() => carrierGroups(board_targets, true), [board_targets]);
  const g = useMemo(() => {
    const s = [];
    for (const p of board_targets) {
      const I = lineSummary(p.carrierTag);
      if (I && I !== "普通线路" && !s.includes(I)) {
        s.push(I);
      }
      if (s.length >= 3) {
        break;
      }
    }
    if (s.length) {
      return s.join(" / ");
    }
    return `${board_targets.length} 个监控目标`;
  }, [board_targets]);
  const m = useMemo(() => {
    const s = F.trim().toLowerCase();
    return board_targets.filter((p) => {
      if (
        (E && (p.isp || "intl").toLowerCase() !== E) ||
        (V &&
          Kt &&
          endpointTone(p.endpointLossPct, p.destinationReached) !== Kt)
      ) {
        return false;
      }
      if (s) {
        return (
          p.displayName.toLowerCase().includes(s) ||
          p.targetHost.toLowerCase().includes(s) ||
          lineSummary(p.carrierTag).toLowerCase().includes(s) ||
          carrierName(p.isp).includes(s) ||
          (s === "丢包" && p.endpointLossPct >= 1) ||
          (s === "超时" && !p.destinationReached) ||
          ((s === "变更" || s === "路由变更") && p.changeCount30d > 0)
        );
      }
      return true;
    });
  }, [board_targets, E, V, Kt, F]);
  const $ = useMemo(() => {
    const s = m;
    const p = (B) =>
      !B.destinationReached || B.endpointLossPct >= 3 || B.changeCount30d > 0;
    return [
      {
        title: "异常与路由变更",
        isErr: true,
        items: s.filter(p),
      },
      {
        title: "电信",
        items: s.filter((B) => (B.isp || "intl").toLowerCase() === "telecom"),
      },
      {
        title: "联通",
        items: s.filter((B) => (B.isp || "intl").toLowerCase() === "unicom"),
      },
      {
        title: "移动",
        items: s.filter((B) => (B.isp || "intl").toLowerCase() === "mobile"),
      },
      {
        title: "国际",
        items: s.filter(
          (B) =>
            !["telecom", "unicom", "mobile"].includes(
              (B.isp || "intl").toLowerCase(),
            ),
        ),
      },
    ].filter((B) => B.items.length > 0);
  }, [m]);
  const onSelectTarget_1 = useCallback(
    (s) => {
      ut(null);
      it(null);
      if (h === "single" && board_focus?.targetKey === s && M) {
        v("overview");
        nt(null);
        vt(null);
        return;
      }
      v("single");
      q(false);
      if (board_focus?.targetKey !== s) {
        onSelectTarget(s);
      }
    },
    [h, board_focus?.targetKey, M, onSelectTarget],
  );
  const A = useCallback((s) => {
    nt((p) => {
      const I = p === s ? null : s;
      if (I) {
        vt(null);
      }
      return I;
    });
  }, []);
  const O = useCallback((s) => {
    et(false);
    Z((p) => {
      if (p === s) {
        return null;
      }
      return s;
    });
  }, []);
  const D = useCallback(() => {
    Z(null);
    et(false);
  }, []);
  const G = useCallback(() => {
    Z(null);
    et((s) => !s);
  }, []);
  useEffect(() => {
    const s = (p) => {
      const I = p.target?.tagName;
      const B = I === "INPUT" || I === "TEXTAREA" || I === "SELECT";
      if ((p.metaKey || p.ctrlKey) && p.key.toLowerCase() === "k" && !compact) {
        p.preventDefault();
        if (T) {
          q((st) => !st);
        } else {
          ce.current?.focus();
        }
        return;
      }
      if (p.key === "Escape") {
        if (Yt) {
          p.stopPropagation();
          q(false);
          return;
        }
        if (mt) {
          p.stopPropagation();
          nt(null);
          return;
        }
        if (tt) {
          p.stopPropagation();
          vt(null);
          return;
        }
        if (h === "single" && M && !compact) {
          v("overview");
          pe((st) => st + 1);
        }
        return;
      }
      if (
        !B &&
        !compact &&
        (p.key === "ArrowDown" || p.key === "ArrowUp") &&
        m.length > 0
      ) {
        if (p.metaKey || p.ctrlKey || p.altKey) {
          return;
        }
        const st = board_focus
          ? m.findIndex((Ce) => Ce.targetKey === board_focus.targetKey)
          : -1;
        const Ct = p.key === "ArrowDown" ? 1 : -1;
        const ge = st < 0 ? 0 : (st + Ct + m.length) % m.length;
        const fe = m[ge];
        if (fe) {
          p.preventDefault();
          v("single");
          onSelectTarget(fe.targetKey);
        }
      }
    };
    window.addEventListener("keydown", s);
    return () => window.removeEventListener("keydown", s);
  }, [compact, T, Yt, mt, tt, h, M, m, board_focus, onSelectTarget]);
  const rawCliText = useMemo(() => {
    if (board_focus) {
      return mtrText(board_focus, masked);
    }
    return "";
  }, [board_focus, masked]);
  const onCopyCli = async () => {
    if (rawCliText) {
      const s = await copyText(rawCliText);
      toast(
        s ? "已复制 MTR 原始报告" : "复制失败，请手动选中复制",
        s ? "success" : "error",
      );
    }
  };
  const onExportJson = () => {
    if (!board_focus) {
      return;
    }
    const displayName = maskHost(board_focus.displayName, masked);
    const p = {
      sid: board.sid,
      serverName: board.serverName,
      target: maskHost(
        board_focus.targetHost || board_focus.displayName,
        masked,
      ),
      displayName,
      carrierTag: board_focus.carrierTag,
      createdAt: board_focus.createdAt,
      endpointAvgMs: board_focus.endpointAvgMs,
      endpointLossPct: board_focus.endpointLossPct,
      hops: board_focus.hops.map((Ct) => ({
        ...Ct,
        host: maskHost(Ct.host, masked),
        hopIp: maskHost(Ct.hopIp, masked),
      })),
      events: board_focus.events.map((e) => ({
        ...e,
        hops: (e.hops || []).map((h) => ({
          ...h,
          host: maskHost(h.host, masked),
          hopIp: maskHost(h.hopIp, masked),
        })),
      })),
    };
    const I = new Blob([JSON.stringify(p, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    saveBlob(
      I,
      `mtr-${board.sid}-${displayName.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.json`,
    );
  };
  const xt = useMemo(() => {
    if (board_focus) {
      if (String(board_focus.addressFamily || "").toLowerCase() === "ipv6") {
        return true;
      }
      return String(
        board_focus.endpoint?.resolvedAddress || board_focus.targetHost || "",
      ).includes(":");
    }
    return false;
  }, [board_focus]);
  const lt = pt.err > 0 ? "err" : pt.warn > 0 ? "warn" : "ok";
  const ct =
    pt.err > 0
      ? `${pt.err} 个异常`
      : pt.warn > 0
        ? `${pt.warn} 个波动`
        : "正常";
  const Rt = board_targets[0]?.summaryStops?.[0] ?? null;
  const $t = board.nodeOrigin?.country || Rt?.cc;
  const Ot = regionName($t);
  const Bt =
    canonicalHopCity(board.nodeOrigin?.city || Rt?.city, $t) ||
    regionShort($t) ||
    "本机节点";
  const C = useMemo(
    () => !!(activeGhost && pathsOverlap(mapStops, ghostStops)),
    [activeGhost, mapStops, ghostStops],
  );
  const H = useMemo(() => {
    if (board_focus) {
      if (activeGhost) {
        return compareWithGhost(
          board_focus.hops,
          board_focus.carrierTag,
          activeGhost.hops,
          activeGhost.carrierTag || activeGhost.toCarrierTag,
        );
      }
      return {
        currentSummary: lineSummary(board_focus.carrierTag),
        ghostSummary: "",
      };
    }
    return null;
  }, [board_focus, activeGhost]);
  const K = activeGhost
    ? endpointTone(activeGhost.endpointLossPct, true)
    : "ok";
  const U = useMemo(
    () => Ft.reduce((acc, item) => acc + item.addMs, 0) || 1,
    [Ft],
  );
  const className_1 = `rk-shell${className ? ` ${className}` : ""}`;
  return (
    <div
      className={className_1}
      data-variant={variant}
      data-sidebar-collapsed={T ? "true" : "false"}
    >
      <div className="rk-workspace">
        {T ? null : (
          <aside className="rk-sidebar" aria-label="路由目标目录">
            {M ? (
              <div className="rk-sidebar-top">
                <button
                  type="button"
                  role="option"
                  aria-selected={h === "overview"}
                  className="rk-dir-row rk-dir-overview"
                  data-active={h === "overview" ? "true" : "false"}
                  onClick={() => {
                    if (h === "overview" && board_focus) {
                      v("single");
                    } else {
                      v("overview");
                      nt(null);
                    }
                  }}
                >
                  <span className="rk-dir-left">
                    <Icon name="world" />
                    <span className="rk-dir-name">总览</span>
                  </span>
                  <span className="rk-dir-count">{board_targets.length}</span>
                </button>
                <button
                  type="button"
                  className="ds-button"
                  data-size="sm"
                  data-shape="square"
                  data-variant="ghost"
                  aria-label="收起目标目录"
                  data-tooltip="收起侧栏"
                  onClick={() => R(true)}
                >
                  <Icon name="previous" />
                </button>
              </div>
            ) : null}
            <div className="rk-sidebar-filter">
              <div className="rk-search-box">
                <Icon name="search" />
                <input
                  ref={ce}
                  type="search"
                  className="rk-search-input"
                  value={F}
                  onChange={(s) => W(s.target.value)}
                  placeholder="搜索目标、IP 或线路"
                  aria-label="搜索目标或线路"
                />
              </div>
              <div
                className="ds-segmented rk-isp-tabs"
                data-variant="bare"
                data-size="sm"
                role="group"
                aria-label="按运营商筛选"
              >
                <button
                  type="button"
                  aria-pressed={!E && !V}
                  onMouseEnter={() => {
                    if (h === "overview") {
                      ee(null);
                    }
                  }}
                  onClick={D}
                >
                  全部
                </button>
                {anomalies > 0 && Kt ? (
                  <button
                    type="button"
                    className="rk-isp-tab-err"
                    data-tone={Kt}
                    aria-pressed={V}
                    onMouseEnter={() => {
                      if (h === "overview") {
                        ee("ALERT");
                      }
                    }}
                    onMouseLeave={onMouseLeave}
                    onClick={G}
                  >
                    {ft}
                    {anomalies}
                  </button>
                ) : null}
                {["telecom", "unicom", "mobile", "intl"].map((s) => {
                  if (gt.counts.get(s) || 0) {
                    return (
                      <button
                        type="button"
                        aria-pressed={E === s}
                        onMouseEnter={() => {
                          if (h === "overview") {
                            ee(s);
                          }
                        }}
                        onMouseLeave={onMouseLeave}
                        onClick={() => O(s)}
                        key={s}
                      >
                        {carrierName(s)}
                      </button>
                    );
                  }
                  return null;
                })}
              </div>
            </div>
            <div className="rk-list" role="listbox" aria-label="监控目标">
              {m.map((s) => {
                const p =
                  h === "single" && board_focus?.targetKey === s.targetKey;
                const I = endpointTone(s.endpointLossPct, s.destinationReached);
                const B =
                  String(s.addressFamily || "").toLowerCase() === "ipv6" ||
                  s.targetHost.includes(":");
                const st = s.changeCount30d > 0;
                const Ct = s.endpointLossPct >= 3;
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={p}
                    className="rk-dir-row"
                    data-active={p ? "true" : "false"}
                    data-tone={I}
                    onMouseEnter={() => {
                      if (h === "overview") {
                        Me(s.targetKey);
                      }
                    }}
                    onMouseLeave={() => {
                      if (h === "overview") {
                        Te();
                      }
                    }}
                    onClick={() => onSelectTarget_1(s.targetKey)}
                    key={s.targetKey}
                  >
                    <span className="rk-dir-left">
                      <span className="rk-dot" data-tone={I} />
                      <span className="rk-dir-name">
                        {maskHost(s.displayName, masked)}
                      </span>
                      {B ? <span className="rk-v6-inline">v6</span> : null}
                      {st ? (
                        <span
                          className="rk-ghost-pill"
                          data-tooltip={
                            s.changeCount30d > 0
                              ? `近 30 天路由变更 ${s.changeCount30d} 次`
                              : "存在历史路由变更"
                          }
                        >
                          变更
                        </span>
                      ) : null}
                    </span>
                    <span className="rk-dir-right">
                      <span className="rk-dir-carrier" data-tone={I}>
                        {Ct
                          ? `丢${formatLoss(s.endpointLossPct)}`
                          : lineSummary(s.carrierTag)}
                      </span>
                      <span
                        className="rk-dir-ms"
                        data-tone={
                          I === "err" ? "err" : I === "warn" ? "warn" : "normal"
                        }
                      >
                        {s.destinationReached
                          ? `${formatLatency(s.endpointAvgMs)}ms`
                          : "超时"}
                      </span>
                    </span>
                  </button>
                );
              })}
              {board.pendingTargets.length > 0 ? (
                <div className="rk-pending-group">
                  <div className="rk-pending-head">
                    等待首次探测 ({board.pendingTargets.length})
                  </div>
                  {board.pendingTargets.map((s) => (
                    <Fragment key={s.targetKey}>
                      <div className="rk-dir-row rk-dir-pending">
                        <span className="rk-dir-left">
                          <span className="rk-dot" data-tone="home" />
                          <span className="rk-dir-name">
                            {maskHost(s.displayName, masked)}
                          </span>
                        </span>
                        <span className="rk-dir-right">
                          <span className="rk-dir-ms">
                            {s.reason ? "没测成" : "待测"}
                          </span>
                        </span>
                      </div>
                      {s.reason ? (
                        <div className="rk-pending-head">{s.reason}</div>
                      ) : null}
                    </Fragment>
                  ))}
                </div>
              ) : null}
              {m.length === 0 && board.pendingTargets.length === 0 ? (
                <div className="rk-list-empty">没有匹配的目标</div>
              ) : null}
            </div>
            <div className="rk-sidebar-foot">
              <span className="rk-sidebar-foot-meta">{g}</span>
              {compact ? null : (
                <span className="rk-sidebar-foot-kbd">↑↓ 切换</span>
              )}
            </div>
          </aside>
        )}
        <div className="rk-main">
          <div className="rk-stage-wrap">
            <RouteMap
              mode={h}
              compact={compact}
              nodeOrigin={board.nodeOrigin}
              targets={board_targets}
              focus={board_focus}
              activeGhost={activeGhost}
              stops={mapStops}
              ghostStops={ghostStops}
              zeroGeo={zeroGeo}
              ghostVisible={It && C}
              ghostHot={rt && C}
              onGhostHotChange={Et}
              hoveredTargetKey={hoveredTargetKey}
              onHoverTargetKey={ut}
              activeIspFilter={E}
              hoveredIspGroup={hoveredIspGroup}
              anomalyOnly={V}
              hotLegIndex={hotLegIndex}
              onHoverLegIndex={onHoverLegIndex}
              pinnedStopId={tt}
              onPinStopId={(s) => {
                vt(s);
                if (s) {
                  nt(null);
                }
              }}
              onSelectTarget={onSelectTarget_1}
              masked={masked}
              resetSignal={resetSignal}
            />
            <div className="rk-hero-tl" data-mode={h}>
              {T ? (
                <div className="rk-hero-nav">
                  <button
                    type="button"
                    className="ds-button rk-float-action"
                    data-size="sm"
                    onClick={() => R(false)}
                  >
                    <Icon name="expand" />
                    目录 ({board_targets.length})
                  </button>
                  {h === "single" && M ? (
                    <button
                      type="button"
                      className="ds-button rk-float-action"
                      data-size="sm"
                      onClick={() => {
                        v("overview");
                        nt(null);
                      }}
                    >
                      <Icon name="back" />
                      总览
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="ds-button rk-float-action"
                    data-size="sm"
                    onClick={() => q((s) => !s)}
                  >
                    {compact ? "切换目标" : "切换目标 Ctrl / ⌘ K"}
                  </button>
                </div>
              ) : null}
              {h === "overview" ? (
                <div className="rk-hero-body">
                  <div className="rk-hero-row1">
                    <strong className="rk-hero-title">
                      {board.serverName ? `${board.serverName} · ` : ""}总览
                    </strong>
                    <span className="rk-line-tag" data-tone={lt}>
                      <span className="rk-dot" data-tone={lt} />
                      {ct}
                    </span>
                  </div>
                  <div className="rk-hero-row2">
                    <span className="rk-hero-metric">{m.length}</span>
                    <span className="rk-hero-unit">个监控目标</span>
                    {gt.ghosts > 0 ? (
                      <span className="rk-hero-desc">
                        {gt.ghosts}
                        {" 个有路由变更"}
                      </span>
                    ) : null}
                  </div>
                  <div className="rk-hero-row3">
                    {Ot ? <img className="rk-flag" src={Ot} alt="" /> : null}
                    <span>{Bt}</span>
                    <span className="rk-sep">·</span>
                    <span className="rk-legend-item">
                      <span className="rk-dot" data-tone="ok" />
                      {"正常 "}
                      {pt.ok}
                    </span>
                    {pt.warn > 0 ? (
                      <span className="rk-legend-item">
                        <span className="rk-dot" data-tone="warn" />
                        {"波动 "}
                        {pt.warn}
                      </span>
                    ) : null}
                    {pt.err > 0 ? (
                      <span className="rk-legend-item rk-text-err">
                        <span className="rk-dot" data-tone="err" />
                        {"异常 "}
                        {pt.err}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : board_focus ? (
                <div className="rk-hero-body">
                  <div className="rk-hero-row1">
                    <strong className="rk-hero-title">
                      {maskHost(board_focus.displayName, masked)}
                    </strong>
                    <span className="rk-line-tag" data-tone={Pt}>
                      <span className="rk-dot" data-tone={Pt} />
                      {lineSummary(board_focus.carrierTag)}
                    </span>
                    {xt ? <span className="rk-v6-tag">IPv6</span> : null}
                    {loadingFocus ? (
                      <span className="rk-hero-syncing">更新中</span>
                    ) : null}
                  </div>
                  <div className="rk-hero-row2">
                    <span className="rk-hero-metric-wrap">
                      <span
                        className="rk-hero-metric"
                        data-tone={Pt === "err" ? "err" : "normal"}
                      >
                        {board_focus.endpointAvgMs != null
                          ? formatLatency(board_focus.endpointAvgMs)
                          : "--"}
                      </span>
                      <span className="rk-hero-unit">ms</span>
                    </span>
                    {board_focus.destinationReached ? null : (
                      <span className="rk-hero-loss">终点未回应</span>
                    )}
                    <span className="rk-hero-desc">
                      {carrierLabel(board_focus.carrierTag, board_focus.hops)}
                    </span>
                    {board_focus.endpointLossPct >= 1 ? (
                      <span className="rk-hero-loss">
                        {"丢包 "}
                        {formatLoss(board_focus.endpointLossPct)}
                      </span>
                    ) : null}
                  </div>
                  <div className="rk-hero-row3">
                    {Tt.items.length > 0 ? (
                      <span className="rk-geo-trail">
                        {Tt.items.map((s, p) => {
                          const I = regionName(s.cc);
                          return (
                            <span className="rk-geo-stop" key={s.key}>
                              {p > 0 ? (
                                <span className="rk-geo-sep">
                                  {Tt.collapsed && p === 2 ? "→ … →" : "→"}
                                </span>
                              ) : null}
                              {I ? (
                                <img className="rk-flag" src={I} alt="" />
                              ) : null}
                              <span>{s.city}</span>
                            </span>
                          );
                        })}
                      </span>
                    ) : null}
                    {board_focus.targetHost &&
                    board_focus.targetHost !== board_focus.displayName ? (
                      <>
                        {Tt.items.length > 0 ? (
                          <span className="rk-sep">·</span>
                        ) : null}
                        <span className="rk-hero-host">
                          {maskHost(board_focus.targetHost, masked)}
                        </span>
                      </>
                    ) : null}
                  </div>
                  <div className="rk-hero-ways">
                    <span
                      className="rk-way-link"
                      data-active={rt && C ? "false" : "true"}
                      data-tone={Pt}
                    >
                      <span className="rk-dot" data-tone={Pt} />
                      <span>
                        {"当前路径 · "}
                        {activeGhost && H
                          ? H.currentSummary
                          : lineSummary(board_focus.carrierTag)}
                      </span>
                      <span className="rk-way-meta">
                        {board_focus.endpointAvgMs != null
                          ? `${formatLatency(board_focus.endpointAvgMs)}ms`
                          : ""}
                      </span>
                    </span>
                    {activeGhost && C ? (
                      <button
                        type="button"
                        className="rk-way-link rk-way-ghost"
                        data-active={rt ? "true" : "false"}
                        data-tone={K}
                        data-visible={It ? "true" : "false"}
                        onMouseEnter={() => {
                          if (It) {
                            Et(true);
                          }
                        }}
                        onMouseLeave={() => Et(false)}
                        onClick={() => {
                          Lt((s) => !s);
                          Et(false);
                        }}
                      >
                        <span className="rk-dot" data-tone={rt ? K : "home"} />
                        <span>
                          {It ? "历史路径" : "对比历史路径"}
                          {" · "}
                          {H
                            ? H.ghostSummary
                            : lineSummary(
                                activeGhost.carrierTag ||
                                  activeGhost.toCarrierTag,
                              )}
                        </span>
                        <span className="rk-way-meta">
                          {activeGhost.endpointAvgMs != null
                            ? `${formatLatency(activeGhost.endpointAvgMs)}ms`
                            : ""}
                        </span>
                      </button>
                    ) : activeGhost ? (
                      <button
                        type="button"
                        className="rk-way-link rk-way-ghost"
                        data-active={mt === "events" ? "true" : "false"}
                        data-tone={K}
                        data-visible="false"
                        onClick={() => A("events")}
                      >
                        <span className="rk-dot" data-tone="home" />
                        <span>
                          {"历史路径 · "}
                          {H
                            ? H.ghostSummary
                            : lineSummary(
                                activeGhost.carrierTag ||
                                  activeGhost.toCarrierTag,
                              )}
                        </span>
                        <span className="rk-way-meta">
                          {activeGhost.endpointAvgMs != null
                            ? `${formatLatency(activeGhost.endpointAvgMs)}ms`
                            : ""}
                        </span>
                      </button>
                    ) : Wt && board_focus.destinationReached ? (
                      <span className="rk-way-note" data-tone={Wt.tone}>
                        {Wt.text}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="rk-hero-tr">
              {headerExtra}
              {h === "single" && board_focus ? (
                <div className="rk-action-group">
                  <button
                    type="button"
                    className="ds-button rk-hud-toggle"
                    data-size="sm"
                    data-variant="ghost"
                    aria-pressed={mt === "hops"}
                    onClick={() => A("hops")}
                  >
                    逐跳 ({board_focus.hops.length})
                  </button>
                  <button
                    type="button"
                    className="ds-button rk-hud-toggle"
                    data-size="sm"
                    data-variant="ghost"
                    aria-pressed={mt === "events"}
                    onClick={() => A("events")}
                  >
                    变更 ({board_focus.events.length})
                  </button>
                  <button
                    type="button"
                    className="ds-button rk-hud-toggle"
                    data-size="sm"
                    data-variant="ghost"
                    aria-pressed={mt === "raw"}
                    onClick={() => A("raw")}
                  >
                    原文
                  </button>
                  {focusActions}
                </div>
              ) : null}
            </div>
            <div className="rk-bottom-float" data-mode={h}>
              {h === "overview" ? (
                <div className="rk-ov-bottom">
                  <div className="rk-isp-strip">
                    {a.map((s) => {
                      const p = E === s.isp;
                      return (
                        <button
                          type="button"
                          className="rk-isp-card"
                          data-active={p ? "true" : "false"}
                          data-tone={s.tone}
                          onMouseEnter={() => ee(s.isp)}
                          onMouseLeave={onMouseLeave}
                          onClick={() => O(s.isp)}
                          key={s.isp}
                        >
                          <span className="rk-dot" data-tone={s.tone} />
                          <span className="rk-isp-card-label">{s.label}</span>
                          <strong
                            className="rk-isp-card-line"
                            data-tone={s.tone}
                          >
                            {s.lineLabel}
                          </strong>
                          {s.avgMs != null ? (
                            <span className="rk-isp-card-ms">
                              {formatLatency(s.avgMs)}ms
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : board_focus ? (
                <div className="rk-single-bottom">
                  <div className="rk-nets-head">
                    <div className="rk-nets-inline" aria-label="经过的网络">
                      <span className="rk-section-label">经过网络</span>
                      {Mt.length > 0 ? (
                        Mt.map((s, p) => (
                          <Fragment key={s.key}>
                            {p > 0 ? (
                              <span className="rk-net-arrow" aria-hidden="true">
                                →
                              </span>
                            ) : null}
                            <span className="rk-net-inline-item">
                              <span
                                className="rk-net-swatch"
                                data-tone={s.tone}
                              />
                              <span className="rk-net-name">{s.name}</span>
                              {s.asns.length > 0 ? (
                                <span className="rk-net-asn">
                                  {s.asns.join(" · ")}
                                </span>
                              ) : null}
                            </span>
                          </Fragment>
                        ))
                      ) : (
                        <span className="rk-section-note">暂无自治域信息</span>
                      )}
                    </div>
                    <span className="rk-section-note">
                      {"更新于 "}
                      {formatStamp(board_focus.createdAt)}
                      {skipped > 0 ? ` · ${skipped} 跳无坐标` : ""}
                    </span>
                  </div>
                  {Ft.length > 0 ? (
                    <div
                      className="rk-legs-track"
                      onMouseLeave={() => X(null)}
                      aria-label="分段耗时"
                    >
                      {Ft.map((s) => (
                        <div
                          className="rk-leg-seg"
                          data-tone={s.tone}
                          data-hot={Q === s.index ? "true" : "false"}
                          style={{
                            flex: `${Math.max(s.addMs, U * 0.04)} 1 0%`,
                          }}
                          data-tooltip={`${s.label}  +${formatLatency(s.addMs)} ms`}
                          onMouseEnter={() => X(s.index)}
                          key={s.index}
                        >
                          {s.pct >= 20 ? (
                            <span className="rk-leg-text">
                              {s.from.displayLabel || s.from.city}→
                              {s.to.displayLabel || s.to.city}{" "}
                              <b>+{formatLatency(s.addMs)}ms</b>
                            </span>
                          ) : s.pct >= 11 ? (
                            <span className="rk-leg-text">
                              →{s.to.displayLabel || s.to.city}{" "}
                              <b>+{formatLatency(s.addMs)}ms</b>
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rk-legs-flat">
                      {board_focus.endpointAvgMs != null
                        ? `无跨城坐标跳点，终点延迟 ${formatLatency(board_focus.endpointAvgMs)} ms`
                        : "暂无分段耗时数据"}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
            {!compact && h === "single" && board_focus && mt ? (
              <aside className="rk-side-drawer" aria-label="路由明细面板">
                <div className="rk-side-drawer-head">
                  <div
                    className="ds-segmented"
                    data-size="sm"
                    role="tablist"
                    aria-label="明细视图"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mt === "hops"}
                      onClick={() => nt("hops")}
                    >
                      逐跳明细
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mt === "events"}
                      onClick={() => nt("events")}
                    >
                      变更记录
                      {board_focus.events.length > 0
                        ? ` (${board_focus.events.length})`
                        : ""}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mt === "raw"}
                      onClick={() => nt("raw")}
                    >
                      mtr -rwzc
                    </button>
                  </div>
                  <button
                    type="button"
                    className="ds-button"
                    data-size="sm"
                    data-shape="square"
                    data-variant="ghost"
                    aria-label="关闭明细面板"
                    onClick={() => nt(null)}
                  >
                    <Icon name="close" />
                  </button>
                </div>
                <div className="rk-side-drawer-body">
                  <HopTable
                    tab={mt}
                    focus={board_focus}
                    nodeOrigin={board.nodeOrigin}
                    mapStops={mapStops}
                    masked={masked}
                    admin={admin}
                    rawCliText={rawCliText}
                    selectedEventGhost={wt}
                    onToggleEventGhost={(s) => {
                      if (wt?.id === s.id) {
                        At(null);
                      } else {
                        At(s);
                        Lt(true);
                      }
                    }}
                    onCopyCli={onCopyCli}
                    onExportJson={onExportJson}
                    onDeleteSnapshot={onDeleteSnapshot}
                    deletingSnapshot={deletingSnapshot}
                  />
                </div>
              </aside>
            ) : null}
            {T && Yt ? (
              <div
                className="rk-palette-backdrop"
                onClick={(s) => {
                  if (s.target === s.currentTarget) {
                    q(false);
                  }
                }}
              >
                <div
                  className="rk-palette"
                  role="region"
                  aria-label="快速切换路由目标"
                >
                  <div className="rk-palette-head">
                    <Icon name="search" />
                    <input
                      type="search"
                      autoFocus
                      className="rk-search-input"
                      value={F}
                      onChange={(s) => W(s.target.value)}
                      placeholder="搜索目标、IP 或线路"
                    />
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      data-variant="ghost"
                      onClick={() => q(false)}
                    >
                      ESC
                    </button>
                  </div>
                  <div className="rk-palette-body">
                    {$.length > 0 ? (
                      $.map((s) => (
                        <div className="rk-palette-group" key={s.title}>
                          <div
                            className="rk-palette-group-head"
                            data-err={s.isErr ? "true" : "false"}
                          >
                            {s.title}
                            {" ("}
                            {s.items.length})
                          </div>
                          <div className="rk-palette-grid">
                            {s.items.map((p) => {
                              const I = endpointTone(
                                p.endpointLossPct,
                                p.destinationReached,
                              );
                              return (
                                <button
                                  type="button"
                                  className="rk-dir-row"
                                  data-active={
                                    board_focus?.targetKey === p.targetKey
                                      ? "true"
                                      : "false"
                                  }
                                  onClick={() => onSelectTarget_1(p.targetKey)}
                                  key={`${s.title}-${p.targetKey}`}
                                >
                                  <span className="rk-dir-left">
                                    <span className="rk-dot" data-tone={I} />
                                    <span className="rk-dir-name">
                                      {maskHost(p.displayName, masked)}
                                    </span>
                                  </span>
                                  <span className="rk-dir-right">
                                    <span
                                      className="rk-dir-carrier"
                                      data-tone={I}
                                    >
                                      {lineSummary(p.carrierTag)}
                                    </span>
                                    <span className="rk-dir-ms">
                                      {p.destinationReached
                                        ? `${formatLatency(p.endpointAvgMs)}ms`
                                        : "超时"}
                                    </span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="rk-list-empty">未找到匹配目标</div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {compact && h === "single" && board_focus && mt ? (
        <div className="rk-inline-detail">
          <HopTable
            tab={mt}
            focus={board_focus}
            nodeOrigin={board.nodeOrigin}
            mapStops={mapStops}
            masked={masked}
            admin={admin}
            rawCliText={rawCliText}
            selectedEventGhost={wt}
            onToggleEventGhost={(s) => {
              if (wt?.id === s.id) {
                At(null);
              } else {
                At(s);
                Lt(true);
              }
            }}
            onCopyCli={onCopyCli}
            onExportJson={onExportJson}
            onDeleteSnapshot={onDeleteSnapshot}
            deletingSnapshot={deletingSnapshot}
          />
        </div>
      ) : null}
    </div>
  );
}
function groupSilentHops(hops) {
  const n = [];
  for (const c of hops) {
    const silent = !isRespondingHop(c);
    const d = n[n.length - 1];
    if (silent && d && d.silent) {
      d.hops.push(c);
    } else {
      n.push({
        hops: [c],
        silent,
      });
    }
  }
  return n;
}
function HopTable({
  tab,
  focus,
  nodeOrigin,
  mapStops,
  masked,
  admin,
  rawCliText,
  selectedEventGhost,
  onToggleEventGhost,
  onCopyCli,
  onExportJson,
  onDeleteSnapshot,
  deletingSnapshot,
}) {
  if (tab === "hops") {
    const i = groupSilentHops(focus.hops);
    const M = Math.max(10, ...focus.hops.map((h) => hopAvg(h) || 0));
    return (
      <div className="rk-hops-wrap">
        <table className="rk-hops-table">
          <thead>
            <tr>
              <th>跳</th>
              <th>节点 / 归属</th>
              <th>延迟</th>
              <th>丢包</th>
            </tr>
          </thead>
          <tbody>
            {i.map((h, v) => {
              const T = h.hops[0];
              const R = h.hops[h.hops.length - 1];
              if (h.silent) {
                return (
                  <tr className="rk-hop-silent" key={`s-${v}`}>
                    <td>{h.hops.length > 1 ? `${T.hop}–${R.hop}` : T.hop}</td>
                    <td colSpan={2}>
                      无回应跳点
                      {h.hops.length > 1
                        ? `（连续 ${h.hops.length} 跳，常见于路由器 ICMP 限速）`
                        : ""}
                    </td>
                    <td>*</td>
                  </tr>
                );
              }
              const F = hopAvg(T);
              const W = hopLoss(T);
              const E = regionName(T.country);
              const Z =
                [T.city, T.country ? regionShort(T.country) : ""]
                  .filter(Boolean)
                  .join(" · ") ||
                T.geo ||
                "";
              const V =
                F != null ? Math.min(100, Math.max(6, (F / M) * 100)) : 0;
              return (
                <tr data-loss={W >= 5 ? "err" : "ok"} key={`h-${T.hop}-${v}`}>
                  <td className="rk-hop-num">{T.hop}</td>
                  <td>
                    <div className="rk-hop-host">
                      {E ? <img className="rk-flag" src={E} alt="" /> : null}
                      <span>{maskHost(T.hopIp || T.host || "--", masked)}</span>
                      {T.lineTag ? (
                        <span
                          className="rk-tone-chip"
                          data-tone={
                            focus.endpointLossPct >= 3 && W >= 3
                              ? endpointTone(W, true)
                              : "ok"
                          }
                        >
                          {lineSummary(T.lineTag)}
                        </span>
                      ) : null}
                    </div>
                    <div className="rk-hop-sub">
                      {[T.asn, T.org, Z].filter(Boolean).join(" · ") || "--"}
                    </div>
                  </td>
                  <td className="rk-hop-ms">
                    <span>
                      {formatLatency(F)}
                      {" ms"}
                    </span>
                    <div className="rk-hop-bar">
                      <span
                        className="rk-hop-bar-fill"
                        style={{
                          width: `${V.toFixed(1)}%`,
                        }}
                      />
                    </div>
                  </td>
                  <td className="rk-hop-loss" data-tone={W >= 5 ? "err" : "ok"}>
                    {formatLoss(W)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
  if (tab === "events") {
    if (focus.events.length) {
      return (
        <div className="rk-events-list">
          {focus.events.map((i, M) => {
            const h = selectedEventGhost?.id === i.id;
            let v = i.fromCarrierTag
              ? lineSummary(i.fromCarrierTag)
              : "初始基线";
            let T = lineSummary(i.toCarrierTag || i.carrierTag);
            if (i.fromCarrierTag && v === T) {
              const W = focus.events[M + 1];
              const E = W?.hops?.length
                ? W.hops
                : focus.ghost &&
                    focus.ghost.id !== i.id &&
                    focus.ghost.hops?.length
                  ? focus.ghost.hops
                  : [];
              const Z = i.hops?.length ? i.hops : M === 0 ? focus.hops : [];
              if (E.length && Z.length) {
                const V = compareWithGhost(
                  Z,
                  i.toCarrierTag || i.carrierTag,
                  E,
                  i.fromCarrierTag,
                );
                v = V.ghostSummary;
                T = V.currentSummary;
              }
            }
            const R = endpointTone(i.endpointLossPct, true);
            const F = !!(
              i.hops &&
              i.hops.length > 0 &&
              pathsOverlap(
                mapStops,
                mergeStops(
                  buildStops(
                    i.hops,
                    nodeOrigin,
                    i.carrierTag || i.toCarrierTag,
                    true,
                    i.endpointAvgMs,
                  ).stops,
                  true,
                  i.endpointAvgMs,
                ),
              )
            );
            return (
              <div
                className="rk-event-card"
                data-active={h ? "true" : "false"}
                key={i.id}
              >
                <div className="rk-event-head">
                  <div className="rk-event-route">
                    <span className="rk-event-from">{v}</span>
                    <span className="rk-geo-sep">→</span>
                    <span className="rk-tone-chip" data-tone={R}>
                      {T}
                    </span>
                  </div>
                  <span className="rk-event-time">
                    {formatStamp(i.startedAt)}
                  </span>
                </div>
                <div className="rk-event-meta">
                  <span>
                    {"持续 "}
                    {formatAge(i.durationSec)}
                  </span>
                  <span>
                    {"采样 "}
                    {i.sampleCount}
                    {" 次"}
                  </span>
                  <span>
                    {formatLatency(i.endpointAvgMs)}
                    {" ms"}
                  </span>
                  {i.endpointLossPct >= 1 ? (
                    <span className="rk-text-err">
                      {"丢包 "}
                      {formatLoss(i.endpointLossPct)}
                    </span>
                  ) : null}
                </div>
                {F ? (
                  <div className="rk-event-actions">
                    <button
                      type="button"
                      className="ds-button"
                      data-size="sm"
                      aria-pressed={h}
                      onClick={() => onToggleEventGhost(i)}
                    >
                      {h ? "取消对比" : "地图对比"}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      );
    }
    return (
      <div className="rk-events-empty">
        <strong>暂无路由变更</strong>
        <p>
          仅记录运营商线路、骨干网或途经城市的实际变化，自动忽略同机房负载均衡的
          IP 切换。
        </p>
      </div>
    );
  }
  return (
    <div className="rk-raw-panel">
      <div className="rk-raw-toolbar">
        <span className="rk-section-note">
          标准 mtr -rwzc 格式（可直接贴给上游工单）
        </span>
        <div className="rk-raw-actions">
          <button
            type="button"
            className="ds-button"
            data-size="sm"
            onClick={() => void onCopyCli()}
          >
            <Icon name="copy" />
            复制报告
          </button>
          <button
            type="button"
            className="ds-button"
            data-size="sm"
            onClick={onExportJson}
          >
            导出 JSON
          </button>
          {admin && onDeleteSnapshot && focus.snapshotId ? (
            <button
              type="button"
              className="ds-button"
              data-size="sm"
              data-tone="danger"
              disabled={deletingSnapshot}
              onClick={() => onDeleteSnapshot(focus.snapshotId)}
            >
              <Icon name="delete" />
              {deletingSnapshot ? "删除中" : "删除快照"}
            </button>
          ) : null}
        </div>
      </div>
      <pre className="rk-raw-pre">{rawCliText}</pre>
    </div>
  );
}
export { RouteWorkspace, isHopLocationReliable };
