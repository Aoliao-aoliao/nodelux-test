import { WorldMap as WorldMap_ } from "./world-map";
const LABELS = Object.freeze({
  "cn2-gia": "CN2 GIA",
  "cn2-gt": "CN2 GT",
  "ct-ctgnet": "电信 CTGNet",
  "ct-163": "电信 163",
  "cu-9929": "联通 9929",
  "cu-4837": "联通 4837",
  "cu-10099": "联通 CUG",
  "cm-cmin2": "移动 CMIN2",
  "cm-cmi": "移动 CMI",
  "cm-domestic": "移动 国内",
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
});
const PROFILES = Object.freeze({
  "cn2-gia": {
    mark: "CN2",
    main: "GIA",
    tier: "VIP 极速",
    asn: "AS4809",
    icon: "carrier-premium",
    css: "god",
  },
  "cm-cmin2": {
    mark: "CM",
    main: "CMIN2",
    tier: "VIP 极速",
    asn: "AS58807",
    icon: "carrier-premium",
    css: "god",
  },
  "cu-9929": {
    mark: "CU",
    main: "9929",
    tier: "VIP 极速",
    asn: "AS9929",
    icon: "carrier-premium",
    css: "god",
  },
  "cn2-gt": {
    mark: "CN2",
    main: "GT",
    tier: "企业专线",
    asn: "AS4809",
    icon: "carrier-enterprise",
    css: "elite",
  },
  "ct-ctgnet": {
    mark: "CT",
    main: "CTGNet",
    tier: "企业专线",
    asn: "AS23764",
    icon: "carrier-enterprise",
    css: "elite",
  },
  "cm-cmi": {
    mark: "CM",
    main: "CMI",
    tier: "国际骨干",
    asn: "AS58453",
    icon: "carrier-backbone",
    css: "pro",
  },
  "ct-163": {
    mark: "CT",
    main: "163",
    tier: "国际骨干",
    asn: "AS4134",
    icon: "carrier-backbone",
    css: "pro",
  },
  "cu-4837": {
    mark: "CU",
    main: "4837",
    tier: "国际骨干",
    asn: "AS4837",
    icon: "carrier-backbone",
    css: "pro",
  },
  "cu-10099": {
    mark: "CU",
    main: "CUG",
    tier: "国际骨干",
    asn: "AS10099",
    icon: "carrier-backbone",
    css: "pro",
  },
  "cm-domestic": {
    mark: "CM",
    main: "国内",
    tier: "普通线路",
    asn: "AS9808",
    icon: "carrier-backbone",
    css: "standard",
  },
  "intl-direct": {
    mark: "INTL",
    main: "直连",
    tier: "国际直连",
    asn: "",
    icon: "carrier-backbone",
    css: "standard",
  },
  "intl-ntt": {
    mark: "NTT",
    main: "Global",
    tier: "国际Tier1",
    asn: "AS2914",
    icon: "carrier-backbone",
    css: "elite",
  },
  "intl-pccw": {
    mark: "PCCW",
    main: "Global",
    tier: "亚太骨干",
    asn: "AS3491",
    icon: "carrier-backbone",
    css: "elite",
  },
  "intl-telia": {
    mark: "Telia",
    main: "Carrier",
    tier: "国际Tier1",
    asn: "AS1299",
    icon: "carrier-backbone",
    css: "pro",
  },
  "intl-cogent": {
    mark: "Cogent",
    main: "174",
    tier: "国际骨干",
    asn: "AS174",
    icon: "carrier-backbone",
    css: "standard",
  },
  "intl-lumen": {
    mark: "Lumen",
    main: "L3",
    tier: "国际Tier1",
    asn: "AS3356",
    icon: "carrier-backbone",
    css: "pro",
  },
  "intl-he": {
    mark: "HE",
    main: "6939",
    tier: "国际骨干",
    asn: "AS6939",
    icon: "carrier-backbone",
    css: "standard",
  },
  "intl-gtt": {
    mark: "GTT",
    main: "3257",
    tier: "国际骨干",
    asn: "AS3257",
    icon: "carrier-backbone",
    css: "standard",
  },
  "intl-zayo": {
    mark: "Zayo",
    main: "6461",
    tier: "国际骨干",
    asn: "AS6461",
    icon: "carrier-backbone",
    css: "standard",
  },
  "intl-telstra": {
    mark: "Telstra",
    main: "Intl",
    tier: "亚太骨干",
    asn: "AS4637",
    icon: "carrier-backbone",
    css: "pro",
  },
  "intl-kddi": {
    mark: "KDDI",
    main: "Intl",
    tier: "亚太骨干",
    asn: "AS2516",
    icon: "carrier-backbone",
    css: "pro",
  },
  "intl-hgc": {
    mark: "HGC",
    main: "Global",
    tier: "亚太骨干",
    asn: "AS9304",
    icon: "carrier-backbone",
    css: "pro",
  },
});
function normalizeKey(t) {
  return String(t || "")
    .trim()
    .toLowerCase();
}
function routeLabel(t) {
  const r = normalizeKey(t);
  if (r) {
    return LABELS[r] || r;
  }
  return "未知线路";
}
function profile(t) {
  return PROFILES[normalizeKey(t)] || null;
}
function family(t) {
  const r = normalizeKey(t);
  if (r.startsWith("ct-") || r.startsWith("cn2-")) {
    return "telecom";
  }
  if (r.startsWith("cu-")) {
    return "unicom";
  }
  if (r.startsWith("cm-")) {
    return "mobile";
  }
  return null;
}
const HOME_DISPLAY = Object.freeze({
  "cn2-gia": {
    label: "CN2 GIA",
    short: "GIA",
    tier: "premium",
    rank: 100,
  },
  "cu-9929": {
    label: "9929",
    short: "9929",
    tier: "premium",
    rank: 100,
  },
  "cm-cmin2": {
    label: "CMIN2",
    short: "CMIN2",
    tier: "premium",
    rank: 100,
  },
  "ct-ctgnet": {
    label: "CTGNet",
    short: "CTG",
    tier: "optimized",
    rank: 85,
  },
  "cn2-gt": {
    label: "CN2 GT",
    short: "GT",
    tier: "optimized",
    rank: 75,
  },
  "cu-4837": {
    label: "4837",
    short: "4837",
    tier: "standard",
    rank: 65,
  },
  "cm-cmi": {
    label: "CMI",
    short: "CMI",
    tier: "standard",
    rank: 65,
  },
  "cu-10099": {
    label: "CUG",
    short: "CUG",
    tier: "standard",
    rank: 62,
  },
  "ct-163": {
    label: "163",
    short: "163",
    tier: "standard",
    rank: 55,
  },
  "cm-domestic": {
    label: "CMNET",
    short: "CMNET",
    tier: "standard",
    rank: 50,
  },
  "intl-pccw": {
    label: "PCCW",
    short: "PCCW",
    tier: "weak",
    rank: 30,
  },
  "intl-telstra": {
    label: "Telstra",
    short: "TLS",
    tier: "weak",
    rank: 28,
  },
  "intl-kddi": {
    label: "KDDI",
    short: "KDDI",
    tier: "weak",
    rank: 28,
  },
  "intl-hgc": {
    label: "HGC",
    short: "HGC",
    tier: "weak",
    rank: 28,
  },
  "intl-ntt": {
    label: "NTT",
    short: "NTT",
    tier: "weak",
    rank: 25,
  },
  "intl-telia": {
    label: "Telia",
    short: "Telia",
    tier: "weak",
    rank: 25,
  },
  "intl-lumen": {
    label: "Lumen",
    short: "Lumen",
    tier: "weak",
    rank: 25,
  },
  "intl-cogent": {
    label: "Cogent",
    short: "Cog",
    tier: "weak",
    rank: 20,
  },
  "intl-he": {
    label: "HE",
    short: "HE",
    tier: "weak",
    rank: 18,
  },
  "intl-gtt": {
    label: "GTT",
    short: "GTT",
    tier: "weak",
    rank: 18,
  },
  "intl-zayo": {
    label: "Zayo",
    short: "Zayo",
    tier: "weak",
    rank: 18,
  },
  "intl-direct": {
    label: "直连",
    short: "直连",
    tier: "weak",
    rank: 15,
  },
});
const PRESETS_BY_CARRIER = Object.freeze({
  telecom: Object.freeze([
    "CN2 GIA",
    "CTGNet",
    "CN2 GT",
    "163",
    "NTT",
    "PCCW",
    "BGP优化",
    "IPLC",
  ]),
  unicom: Object.freeze([
    "9929",
    "4837",
    "CUG",
    "软银",
    "IIJ",
    "NTT",
    "BGP优化",
    "IPLC",
  ]),
  mobile: Object.freeze([
    "CMIN2",
    "CMI",
    "直连",
    "NTT",
    "PCCW",
    "BGP优化",
    "IPLC",
  ]),
});
const LINE_QUALITY_RULES = Object.freeze([
  [/gia|9929|cmin2|iplc|iepl|专线/i, "premium"],
  [/ctg|cn2\s*gt|\bgt\b|软银|softbank|iij|bgp/i, "optimized"],
  [/ntt|pccw|cogent|lumen|\bhe\b|gtt|zayo|telia|绕/i, "weak"],
  [/4837|cmi|163|cug|cmnet|直连/i, "standard"],
]);
const SHORT_LINE_NAMES = Object.freeze({
  "CN2 GIA": "GIA",
  "CN2 GT": "GT",
  CTGNet: "CTG",
  BGP优化: "BGP",
  Cogent: "Cog",
  Telstra: "TLS",
});
function homeDisplay(t) {
  const tag = normalizeKey(t);
  if (!tag || tag === "unknown") {
    return null;
  }
  const a = HOME_DISPLAY[tag];
  if (a) {
    return {
      tag,
      ...a,
    };
  }
  const e = routeLabel(tag);
  if (!e || e === "未知线路") {
    return null;
  }
  return {
    tag,
    label: e,
    short: e.slice(0, 6),
    tier: "standard",
    rank: 10,
  };
}
function rank(t) {
  const r = homeDisplay(t);
  if (r) {
    return r.rank;
  }
  return 0;
}
function classifyLabelTier(t) {
  const r = String(t || "").trim();
  if (!r) {
    return "standard";
  }
  const a = r.toLowerCase();
  for (const e of Object.keys(HOME_DISPLAY)) {
    if (HOME_DISPLAY[e].label.toLowerCase() === a) {
      return HOME_DISPLAY[e].tier;
    }
  }
  for (let e = 0; e < LINE_QUALITY_RULES.length; e += 1) {
    if (LINE_QUALITY_RULES[e][0].test(r)) {
      return LINE_QUALITY_RULES[e][1];
    }
  }
  return "standard";
}
function shortLabel(t) {
  const r = String(t || "").trim();
  if (!r) {
    return "";
  }
  if (SHORT_LINE_NAMES[r]) {
    return SHORT_LINE_NAMES[r];
  }
  const a = r.toLowerCase();
  for (const e of Object.keys(HOME_DISPLAY)) {
    if (HOME_DISPLAY[e].label.toLowerCase() === a) {
      return HOME_DISPLAY[e].short;
    }
  }
  if (r.length > 6) {
    return r.slice(0, 6);
  }
  return r;
}
function presetsForCarrier(t) {
  return (
    PRESETS_BY_CARRIER[String(t || "").trim()] || PRESETS_BY_CARRIER.telecom
  );
}
const RouteLabels = Object.freeze({
  LABELS,
  PROFILES,
  HOME_DISPLAY,
  PRESETS_BY_CARRIER,
  label: routeLabel,
  profile,
  family,
  homeDisplay,
  rank,
  classifyLabelTier,
  shortLabel,
  presetsForCarrier,
});
export { RouteLabels };
const WorldMap = WorldMap_;
export { WorldMap };
const WORLD_OUTLINE_URL = "/_nlx/assets/world-outline-t1GhaVwO.json";
export { WORLD_OUTLINE_URL };
