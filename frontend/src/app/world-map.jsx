const hopGeoModule = {
  exports: {},
};
function isHopLocationReliable(n) {
  return n?.geoStatus !== "conflict" && n?.geoPlausible !== false;
}
function clearUnreliableHopLocation(n) {
  if (isHopLocationReliable(n)) {
    return n;
  }
  const o = {
    ...n,
    city: null,
    geo: n.country || null,
    latitude: null,
    longitude: null,
    geoPrecision: "country",
    coordKind: null,
  };
  for (const t of ["lat", "lng", "lon"]) {
    if (Object.prototype.hasOwnProperty.call(o, t)) {
      o[t] = null;
    }
  }
  return o;
}
const CITY_STATE_CENTERS = Object.freeze({
  HK: Object.freeze({
    city: "香港",
    country: "HK",
    latitude: 22.3193,
    longitude: 114.1694,
  }),
  SG: Object.freeze({
    city: "新加坡",
    country: "SG",
    latitude: 1.3521,
    longitude: 103.8198,
  }),
  MO: Object.freeze({
    city: "澳门",
    country: "MO",
    latitude: 22.1987,
    longitude: 113.5439,
  }),
});
const TOKYO_NAMES = new Set([
  "tokyo",
  "tokyo-to",
  "东京",
  "東京都",
  "东京都",
  "koto",
  "koto-ku",
  "koto city",
  "江东区",
  "minato",
  "minato-ku",
  "minato city",
  "港区",
  "chiyoda",
  "chiyoda-ku",
  "chiyoda city",
  "千代田区",
  "shibuya",
  "shibuya-ku",
  "shibuya city",
  "涩谷区",
  "shinjuku",
  "shinjuku-ku",
  "shinjuku city",
  "新宿区",
  "shinagawa",
  "shinagawa-ku",
  "shinagawa city",
  "品川区",
  "chuo",
  "chuo-ku",
  "chuo city",
  "中央区",
  "taito",
  "taito-ku",
  "taito city",
  "台东区",
  "ota",
  "ota-ku",
  "ota city",
  "大田区",
  "bunkyo",
  "bunkyo-ku",
  "bunkyo city",
  "文京区",
  "meguro",
  "meguro-ku",
  "meguro city",
  "目黑区",
  "nakano",
  "nakano-ku",
  "nakano city",
  "中野区",
  "setagaya",
  "setagaya-ku",
  "setagaya city",
  "世田谷区",
  "toshima",
  "toshima-ku",
  "toshima city",
  "丰岛区",
  "sumida",
  "sumida-ku",
  "sumida city",
  "墨田区",
  "suginami",
  "suginami-ku",
  "suginami city",
  "杉并区",
]);
const HONG_KONG_NAMES = new Set([
  "hong kong",
  "hongkong",
  "香港",
  "香港特别行政区",
  "kowloon",
  "九龙",
  "九龍",
  "hong kong island",
  "香港岛",
  "香港島",
  "wan chai",
  "wanchai",
  "湾仔",
  "灣仔",
  "central",
  "中环",
  "中環",
  "central and western",
  "tseung kwan o",
  "将军澳",
  "將軍澳",
  "kwai chung",
  "葵涌",
  "kwai tsing",
  "tsuen wan",
  "荃湾",
  "荃灣",
  "sha tin",
  "shatin",
  "沙田",
  "tsim sha tsui",
  "尖沙咀",
  "sham shui po",
  "深水埗",
  "yuen long",
  "元朗",
  "tuen mun",
  "屯门",
  "屯門",
  "chai wan",
  "柴湾",
  "柴灣",
  "causeway bay",
  "铜锣湾",
  "銅鑼灣",
  "kwun tong",
  "观塘",
  "觀塘",
  "sai kung",
  "西贡",
  "西貢",
  "tai po",
  "大埔",
  "new territories",
  "新界",
]);
const CITY_ALIASES = Object.freeze({
  tokyo: "东京",
  osaka: "大阪",
  nagoya: "名古屋",
  fukuoka: "福冈",
  sapporo: "札幌",
  naha: "那霸",
  yokohama: "横滨",
  seoul: "首尔",
  busan: "釜山",
  "los angeles": "洛杉矶",
  "san jose": "圣何塞",
  "santa clara": "圣克拉拉",
  fremont: "弗里蒙特",
  seattle: "西雅图",
  "san francisco": "旧金山",
  "palo alto": "帕洛阿尔托",
  "new york": "纽约",
  chicago: "芝加哥",
  dallas: "达拉斯",
  miami: "迈阿密",
  "las vegas": "拉斯维加斯",
  ashburn: "阿什本",
  washington: "华盛顿",
  atlanta: "亚特兰大",
  denver: "丹佛",
  phoenix: "凤凰城",
  "salt lake city": "盐湖城",
  houston: "休斯顿",
  portland: "波特兰",
  boston: "波士顿",
  newark: "纽瓦克",
  cleveland: "克利夫兰",
  "colorado springs": "科罗拉多斯普林斯",
  "spring valley": "斯普林瓦利",
  "kansas city": "堪萨斯城",
  "st. louis": "圣路易斯",
  minneapolis: "明尼阿波利斯",
  philadelphia: "费城",
  charlotte: "夏洛特",
  tampa: "坦帕",
  toronto: "多伦多",
  montreal: "蒙特利尔",
  vancouver: "温哥华",
  calgary: "卡尔加里",
  beijing: "北京",
  shanghai: "上海",
  guangzhou: "广州",
  shenzhen: "深圳",
  qingyuan: "清远",
  tianjin: "天津",
  baoding: "保定",
  hangzhou: "杭州",
  nanjing: "南京",
  wuhan: "武汉",
  chengdu: "成都",
  chongqing: "重庆",
  xiamen: "厦门",
  fuzhou: "福州",
  kunming: "昆明",
  changsha: "长沙",
  zhengzhou: "郑州",
  jinan: "济南",
  qingdao: "青岛",
  shenyang: "沈阳",
  "xi'an": "西安",
  xian: "西安",
  dongguan: "东莞",
  foshan: "佛山",
  zhuhai: "珠海",
  huizhou: "惠州",
  zhongshan: "中山",
  suzhou: "苏州",
  wuxi: "无锡",
  ningbo: "宁波",
  hefei: "合肥",
  guiyang: "贵阳",
  貴陽: "贵阳",
  urumqi: "乌鲁木齐",
  lanzhou: "兰州",
  harbin: "哈尔滨",
  nanning: "南宁",
  nanchang: "南昌",
  taiyuan: "太原",
  shijiazhuang: "石家庄",
  haikou: "海口",
  "hong kong": "香港",
  macau: "澳门",
  macao: "澳门",
  澳門: "澳门",
  taipei: "台北",
  臺北: "台北",
  kaohsiung: "高雄",
  singapore: "新加坡",
  "central singapore": "新加坡",
  "kuala lumpur": "吉隆坡",
  bangkok: "曼谷",
  manila: "马尼拉",
  jakarta: "雅加达",
  mumbai: "孟买",
  sydney: "悉尼",
  brisbane: "布里斯班",
  melbourne: "墨尔本",
  frankfurt: "法兰克福",
  amsterdam: "阿姆斯特丹",
  london: "伦敦",
  paris: "巴黎",
  marseille: "马赛",
  zurich: "苏黎世",
  vienna: "维也纳",
  munich: "慕尼黑",
  berlin: "柏林",
  milan: "米兰",
  madrid: "马德里",
  stockholm: "斯德哥尔摩",
  copenhagen: "哥本哈根",
  oslo: "奥斯陆",
  helsinki: "赫尔辛基",
  warsaw: "华沙",
  prague: "布拉格",
  brussels: "布鲁塞尔",
  dublin: "都柏林",
  dubai: "迪拜",
  "sao paulo": "圣保罗",
  moscow: "莫斯科",
});
function canonicalHopCity(n, o) {
  const t = String(o || "")
    .trim()
    .toUpperCase();
  const i = String(n || "").trim();
  if (!i) {
    if (CITY_STATE_CENTERS[t]) {
      return CITY_STATE_CENTERS[t].city;
    }
    return "";
  }
  const a = i.toLowerCase();
  if (t === "HK" || HONG_KONG_NAMES.has(a)) {
    return "香港";
  }
  if (t === "SG") {
    return "新加坡";
  }
  if (t === "MO") {
    return "澳门";
  }
  if ((t === "JP" || !t) && TOKYO_NAMES.has(a)) {
    return "东京";
  }
  if (CITY_ALIASES[a]) {
    return CITY_ALIASES[a];
  }
  if (t === "CN" && i.length >= 3 && i.endsWith("市")) {
    const e = i.slice(0, -1);
    return CITY_ALIASES[e.toLowerCase()] || e;
  }
  return i;
}
const DOD_SQUAT_ASNS = new Set([749, 27064, 721, 668, 568, 306]);
const DOD_ASN_PREFIXES = new Set([6, 7, 11, 21, 22, 26, 28, 29, 30, 33, 55]);
const CLOUD_ASNS = new Set([36, 1389, 1701, 4011, 22781, 36351]);
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function hopAsn(n) {
  if (!n || typeof n !== "object") {
    return null;
  }
  const o = [
    n.asnNumber,
    n.asn,
    n.asnCode,
    n.as_number,
    n.geo && n.geo.asn,
    n.network && n.network.asn,
  ];
  for (let t = 0; t < o.length; t += 1) {
    const i = o[t];
    if (i == null || i === "") {
      continue;
    }
    const a = String(i).trim().replace(/^AS/i, "");
    if (/^\d+$/.test(a)) {
      const e = Number(a);
      if (Number.isSafeInteger(e) && e > 0) {
        return e;
      }
    }
  }
  return null;
}
function isCloudUnderlaySquatHop(n) {
  if (
    !n ||
    typeof n !== "object" ||
    n.isPrivate === true ||
    (n.ptrCarrier && String(n.ptrCarrier).trim())
  ) {
    return false;
  }
  const o = n.hop == null ? 1 : Number(n.hop);
  if (!Number.isFinite(o) || o < 1 || o > 8) {
    return false;
  }
  const t = n.bestMs ?? n.best ?? n.avgMs ?? n.avg;
  const i = t == null || t === "" ? NaN : Number(t);
  if (Number.isFinite(i) && i > 30) {
    return false;
  }
  const a = hopAsn(n);
  if (a !== null && DOD_SQUAT_ASNS.has(a)) {
    return true;
  }
  const e = String(n.hopIp || n.host || "").trim();
  const r = IPV4_RE.exec(e);
  if (!r) {
    return false;
  }
  const l = Number(r[1]);
  const c = Number(r[2]);
  const s = Number(r[3]);
  if (DOD_ASN_PREFIXES.has(l)) {
    return a === null || DOD_SQUAT_ASNS.has(a);
  }
  if (l === 9 && !(c === 9 && s === 9)) {
    return a === null || DOD_SQUAT_ASNS.has(a) || CLOUD_ASNS.has(a);
  }
  return false;
}
hopGeoModule.exports = {
  DOD_SQUAT_ASNS,
  isHopLocationReliable,
  clearUnreliableHopLocation,
  isCloudUnderlaySquatHop,
  CITY_STATE_CENTERS,
  canonicalHopCity,
};
const HopGeo = hopGeoModule.exports;
export { HopGeo };
const URLS = Object.freeze({
  world: "/globe/world-outline.json",
  detail: "/globe/world-outline-detail.json",
});
const DETAIL_MAX_SPAN_DEG = 70;
const DEG = Math.PI / 180;
const LAT_RANGE = [-80, 84];
function mercatorY(n) {
  const o = Math.max(LAT_RANGE[0], Math.min(LAT_RANGE[1], n));
  return Math.log(Math.tan(Math.PI / 4 + (o * DEG) / 2)) / DEG;
}
function decode(n) {
  const o = n && Number(n.q) > 0 ? Number(n.q) : 100;
  const t = n && Array.isArray(n.iso) ? n.iso : [];
  const i = n && Array.isArray(n.rings) ? n.rings : [];
  const rings = [];
  for (const e of i) {
    if (
      !Array.isArray(e) ||
      e.length < 9 ||
      e.length % 2 === 0 ||
      !e.every((s) => typeof s === "number" && Number.isFinite(s))
    ) {
      continue;
    }
    const coords = new Float64Array(e.length - 5);
    let l = e[5];
    let c = e[6];
    coords[0] = l / o;
    coords[1] = c / o;
    for (let s = 7, u = 2; s < e.length; s += 2, u += 2) {
      l += e[s];
      c += e[s + 1];
      coords[u] = l / o;
      coords[u + 1] = c / o;
    }
    rings.push({
      iso: t[e[0]] || "",
      west: e[1] / o,
      south: e[2] / o,
      east: e[3] / o,
      north: e[4] / o,
      coords,
    });
  }
  return {
    rings,
  };
}
function pick(n, o) {
  const t = new Set(o);
  return {
    rings: n.rings.filter((i) => t.has(i.iso)),
  };
}
function load(n, o, signal) {
  return o(n, {
    cache: "force-cache",
    signal,
  })
    .then((i) => {
      if (!i.ok) {
        throw new Error("world map unavailable");
      }
      return i.json();
    })
    .then(decode);
}
function viewBox(n, o, t, i, k) {
  const width = Math.max(1, Number(n) || 0);
  const height = Math.max(1, Number(o) || 0);
  const spanDeg = width / k;
  const c = height / k;
  const lonMin = t - spanDeg / 2;
  const lonMax = t + spanDeg / 2;
  const top = i + c / 2;
  const bottom = i - c / 2;
  const lon = (d) => d + 360 * Math.round((t - d) / 360);
  return {
    width,
    height,
    k,
    spanDeg,
    lonMin,
    lonMax,
    top,
    bottom,
    level: spanDeg > DETAIL_MAX_SPAN_DEG ? "world" : "detail",
    lon,
    x: (d) => (lon(d) - lonMin) * k,
    y: (d) => (top - mercatorY(d)) * k,
  };
}
function fit(n, o) {
  const t = o || {};
  const i = Math.max(1, Number(t.width) || 0);
  const a = Math.max(1, Number(t.height) || 0);
  const e = (n || []).filter(
    (h) => Number.isFinite(h.lon) && Number.isFinite(h.lat),
  );
  if (!e.length) {
    return viewBox(i, a, 0, mercatorY(20), i / 360);
  }
  const r = e.map((h) => h.lon);
  const l = Math.max(...r) - Math.min(...r) > 180;
  const c = r.map((h) => {
    if (l && h < 0) {
      return h + 360;
    }
    return h;
  });
  const s = e.map((h) => mercatorY(h.lat));
  const u = t.padding || 1.3;
  let g = Math.max((Math.max(...c) - Math.min(...c)) * u, t.minSpanDeg || 26);
  let m = Math.max(
    (Math.max(...s) - Math.min(...s)) * (u + 0.2),
    (t.minSpanDeg || 26) * 0.6,
  );
  if (g / m > i / a) {
    m = (g * a) / i;
  } else {
    g = (m * i) / a;
  }
  return viewBox(
    i,
    a,
    (Math.max(...c) + Math.min(...c)) / 2,
    (Math.max(...s) + Math.min(...s)) / 2,
    i / g,
  );
}
function centerOn(n, o) {
  const t = o || {};
  const i = Math.max(1, Number(t.width) || 0);
  const a = Math.max(1, Number(t.height) || 0);
  const e = i / Math.max(0.001, Number(t.spanDeg) || 360);
  const r = t.anchor || [i / 2, a / 2];
  const l = n.lon + (i / 2 - r[0]) / e;
  const c = mercatorY(n.lat) - (a / 2 - r[1]) / e;
  return viewBox(i, a, l, c, e);
}
function landPath(n, o, t) {
  const i = (t && t.minPx) || 0.8;
  const a = o.k;
  let e = "";
  for (const r of n.rings) {
    const l = mercatorY(r.north);
    const c = mercatorY(r.south);
    if (
      !(l < o.bottom - 1 || c > o.top + 1) &&
      !((r.east - r.west) * a < 1.5 && (l - c) * a < 1.5)
    ) {
      for (const s of [-360, 0, 360]) {
        if (r.east + s < o.lonMin - 1 || r.west + s > o.lonMax + 1) {
          continue;
        }
        const u = r.coords;
        const g = u.length;
        let m = (u[0] + s - o.lonMin) * a;
        let h = (o.top - mercatorY(u[1])) * a;
        let d = `M${m.toFixed(1)} ${h.toFixed(1)}`;
        for (let k = 2; k < g; k += 2) {
          const f = (u[k] + s - o.lonMin) * a;
          const b = (o.top - mercatorY(u[k + 1])) * a;
          if (!(Math.abs(f - m) + Math.abs(b - h) < i && k < g - 2)) {
            d += `L${f.toFixed(1)} ${b.toFixed(1)}`;
            m = f;
            h = b;
          }
        }
        e += `${d}Z`;
      }
    }
  }
  return e;
}
function graticulePath(n, o) {
  const t = o || 10;
  let i = "";
  for (let a = Math.ceil(n.lonMin / t) * t; a <= n.lonMax; a += t) {
    const e = (a - n.lonMin) * n.k;
    i += `M${e.toFixed(1)} 0V${n.height}`;
  }
  for (let a = -80; a <= 80; a += t) {
    const e = n.y(a);
    if (e > 0 && e < n.height) {
      i += `M0 ${e.toFixed(1)}H${n.width}`;
    }
  }
  return i;
}
function arcPath(n, o, t, i) {
  const a = t - n;
  const e = i - o;
  const r = Math.hypot(a, e) || 1;
  const l = Math.min(60, r * 0.22);
  let c = -e / r;
  let s = a / r;
  if (s > 0) {
    c = -c;
    s = -s;
  }
  const u = (n + t) / 2 + c * l;
  const g = (o + i) / 2 + s * l;
  return {
    d: `M${n.toFixed(1)} ${o.toFixed(1)}Q${u.toFixed(1)} ${g.toFixed(1)} ${t.toFixed(1)} ${i.toFixed(1)}`,
    length: r * 1.15,
  };
}
const CITY_CENTERS = Object.freeze({
  Tokyo: "东京",
  Osaka: "大阪",
  "Los Angeles": "洛杉矶",
  "San Jose": "圣何塞",
  "Santa Clara": "圣克拉拉",
  Fremont: "弗里蒙特",
  Seattle: "西雅图",
  "San Francisco": "旧金山",
  "Palo Alto": "帕洛阿尔托",
  "New York": "纽约",
  Chicago: "芝加哥",
  Dallas: "达拉斯",
  Miami: "迈阿密",
  "Las Vegas": "拉斯维加斯",
  Ashburn: "阿什本",
  Atlanta: "亚特兰大",
  Denver: "丹佛",
  Phoenix: "凤凰城",
  "Salt Lake City": "盐湖城",
  Houston: "休斯顿",
  Portland: "波特兰",
  Boston: "波士顿",
  Newark: "纽瓦克",
  Toronto: "多伦多",
  Montreal: "蒙特利尔",
  Vancouver: "温哥华",
  Beijing: "北京",
  Shanghai: "上海",
  Guangzhou: "广州",
  Shenzhen: "深圳",
  Qingyuan: "清远",
  Tianjin: "天津",
  Baoding: "保定",
  Hangzhou: "杭州",
  Nanjing: "南京",
  Wuhan: "武汉",
  Chengdu: "成都",
  Chongqing: "重庆",
  Xiamen: "厦门",
  Fuzhou: "福州",
  Kunming: "昆明",
  Changsha: "长沙",
  Zhengzhou: "郑州",
  Jinan: "济南",
  Qingdao: "青岛",
  Shenyang: "沈阳",
  "Xi'an": "西安",
  Dongguan: "东莞",
  Foshan: "佛山",
  Zhuhai: "珠海",
  Huizhou: "惠州",
  Zhongshan: "中山",
  Suzhou: "苏州",
  Wuxi: "无锡",
  Ningbo: "宁波",
  Hefei: "合肥",
  "Hong Kong": "香港",
  "Wan Chai": "湾仔",
  Macau: "澳门",
  Taipei: "台北",
  Yokohama: "横滨",
  Seoul: "首尔",
  Singapore: "新加坡",
  "Kuala Lumpur": "吉隆坡",
  Bangkok: "曼谷",
  Manila: "马尼拉",
  Jakarta: "雅加达",
  Mumbai: "孟买",
  Sydney: "悉尼",
  Brisbane: "布里斯班",
  Melbourne: "墨尔本",
  Frankfurt: "法兰克福",
  Amsterdam: "阿姆斯特丹",
  London: "伦敦",
  Paris: "巴黎",
  Marseille: "马赛",
  Zurich: "苏黎世",
  Vienna: "维也纳",
  Munich: "慕尼黑",
  Berlin: "柏林",
  Milan: "米兰",
  Madrid: "马德里",
  Stockholm: "斯德哥尔摩",
  Copenhagen: "哥本哈根",
  Oslo: "奥斯陆",
  Helsinki: "赫尔辛基",
  Warsaw: "华沙",
  Prague: "布拉格",
  Brussels: "布鲁塞尔",
  Dublin: "都柏林",
  Dubai: "迪拜",
  "Sao Paulo": "圣保罗",
  Moscow: "莫斯科",
});
function cityName(n, o) {
  const t = String(n || "").trim();
  if (t) {
    return HopGeo.canonicalHopCity(t, o) || CITY_CENTERS[t] || t;
  }
  return "";
}
function textWidth(n, o) {
  const t = o || {};
  const i = t.cjk || 12.5;
  const a = t.latin || 7;
  let e = 0;
  for (const r of String(n || "")) {
    e += r.charCodeAt(0) > 255 ? i : a;
  }
  return e;
}
function placeLabels(n, o, t) {
  const i = t || {};
  const a = i.gap || 10;
  const e = i.lineHeight || 15;
  const r = n.map((s) => [s.x - 6, s.y - 6, s.x + 6, s.y + 6]);
  const l = n
    .map((s, u) => u)
    .sort((s, u) => (n[u].priority || 0) - (n[s].priority || 0));
  const c = n.map(() => null);
  for (const s of l) {
    const u = n[s];
    const g = [
      [u.x, u.y - a - 1, "middle"],
      [u.x, u.y + a + e - 5, "middle"],
      [u.x - a, u.y + 4, "end"],
      [u.x + a, u.y + 4, "start"],
    ];
    for (const [m, h, d] of g) {
      const k =
        d === "middle" ? m - u.width / 2 : d === "end" ? m - u.width : m;
      const f = [k, h - e + 3, k + u.width, h + 3];
      if (
        !(f[0] < 2 || f[2] > o.width - 2 || f[1] < 2 || f[3] > o.height - 2) &&
        !r.some(
          (b, F) =>
            F !== s &&
            !(f[2] < b[0] || f[0] > b[2] || f[3] < b[1] || f[1] > b[3]),
        )
      ) {
        r.push(f);
        c[s] = {
          x: m,
          y: h,
          anchor: d,
        };
        break;
      }
    }
  }
  return c;
}
const WorldMap = Object.freeze({
  URLS,
  DETAIL_MAX_SPAN_DEG,
  mercatorY,
  decode,
  pick,
  load,
  fit,
  centerOn,
  landPath,
  graticulePath,
  arcPath,
  cityName,
  textWidth,
  placeLabels,
});
export { WorldMap };
