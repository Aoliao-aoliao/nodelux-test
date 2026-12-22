import { toSdkError } from "./errors";
import { lazyModule, asModule } from "./interop";
const hopGeoLib = lazyModule((un, T) => {
  "use strict";

  function isHopLocationReliable(n) {
    return n?.geoStatus !== "conflict" && n?.geoPlausible !== false;
  }
  function clearUnreliableHopLocation(n) {
    if (isHopLocationReliable(n)) {
      return n;
    }
    let t = {
      ...n,
      city: null,
      geo: n.country || null,
      latitude: null,
      longitude: null,
      geoPrecision: "country",
      coordKind: null,
    };
    for (let o of ["lat", "lng", "lon"]) {
      if (Object.prototype.hasOwnProperty.call(t, o)) {
        t[o] = null;
      }
    }
    return t;
  }
  var CITY_STATE_CENTERS = Object.freeze({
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
  var Y = new Set([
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
  var R = new Set([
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
  var k = Object.freeze({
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
  function canonicalHopCity(n, t) {
    let o = String(t || "")
      .trim()
      .toUpperCase();
    let i = String(n || "").trim();
    if (!i) {
      if (CITY_STATE_CENTERS[o]) {
        return CITY_STATE_CENTERS[o].city;
      }
      return "";
    }
    let e = i.toLowerCase();
    if (o === "HK" || R.has(e)) {
      return "香港";
    }
    if (o === "SG") {
      return "新加坡";
    }
    if (o === "MO") {
      return "澳门";
    }
    if ((o === "JP" || !o) && Y.has(e)) {
      return "东京";
    }
    if (k[e]) {
      return k[e];
    }
    if (o === "CN" && i.length >= 3 && i.endsWith("市")) {
      let a = i.slice(0, -1);
      return k[a.toLowerCase()] || a;
    }
    return i;
  }
  T.exports = {
    isHopLocationReliable,
    clearUnreliableHopLocation,
    CITY_STATE_CENTERS,
    canonicalHopCity,
  };
});
const hopGeo = asModule(hopGeoLib());
const URLS = Object.freeze({
  world: "/globe/world-outline.json",
  detail: "/globe/world-outline-detail.json",
});
const DETAIL_MAX_SPAN_DEG = 70;
const RAD = Math.PI / 180;
const LAT_RANGE = [-80, 84];
function mercatorY(n) {
  let t = Math.max(LAT_RANGE[0], Math.min(LAT_RANGE[1], n));
  return Math.log(Math.tan(Math.PI / 4 + (t * RAD) / 2)) / RAD;
}
function decode(n) {
  let t = n && Number(n.q) > 0 ? Number(n.q) : 100;
  let o = n && Array.isArray(n.iso) ? n.iso : [];
  let i = n && Array.isArray(n.rings) ? n.rings : [];
  let rings = [];
  for (let e of i) {
    if (
      !Array.isArray(e) ||
      e.length < 9 ||
      e.length % 2 === 0 ||
      !e.every((s) => typeof s === "number" && Number.isFinite(s))
    ) {
      continue;
    }
    let coords = new Float64Array(e.length - 5);
    let u = e[5];
    let l = e[6];
    coords[0] = u / t;
    coords[1] = l / t;
    for (let s = 7, c = 2; s < e.length; s += 2, c += 2) {
      u += e[s];
      l += e[s + 1];
      coords[c] = u / t;
      coords[c + 1] = l / t;
    }
    rings.push({
      iso: o[e[0]] || "",
      west: e[1] / t,
      south: e[2] / t,
      east: e[3] / t,
      north: e[4] / t,
      coords,
    });
  }
  return {
    rings,
  };
}
function pick(n, t) {
  let o = new Set(t);
  return {
    rings: n.rings.filter((i) => o.has(i.iso)),
  };
}
function load(n, t, signal) {
  return t(n, {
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
function viewBox(n, t, o, i, k) {
  let width = Math.max(1, Number(n) || 0);
  let height = Math.max(1, Number(t) || 0);
  let spanDeg = width / k;
  let l = height / k;
  let lonMin = o - spanDeg / 2;
  let lonMax = o + spanDeg / 2;
  let top = i + l / 2;
  let bottom = i - l / 2;
  let lon = (d) => d + 360 * Math.round((o - d) / 360);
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
function fit(n, t) {
  let o = t || {};
  let i = Math.max(1, Number(o.width) || 0);
  let e = Math.max(1, Number(o.height) || 0);
  let a = (n || []).filter((h) => Number.isFinite(h.lon) && Number.isFinite(h.lat));
  if (!a.length) {
    return viewBox(i, e, 0, mercatorY(20), i / 360);
  }
  let s = a.map((h) => h.lon);
  let u = Math.max(...s) - Math.min(...s) > 180;
  let l = s.map((h) => {
    if (u && h < 0) {
      return h + 360;
    }
    return h;
  });
  let r = a.map((h) => mercatorY(h.lat));
  let c = o.padding || 1.3;
  let g = Math.max((Math.max(...l) - Math.min(...l)) * c, o.minSpanDeg || 26);
  let m = Math.max((Math.max(...r) - Math.min(...r)) * (c + 0.2), (o.minSpanDeg || 26) * 0.6);
  if (g / m > i / e) {
    m = (g * e) / i;
  } else {
    g = (m * i) / e;
  }
  return viewBox(i, e, (Math.max(...l) + Math.min(...l)) / 2, (Math.max(...r) + Math.min(...r)) / 2, i / g);
}
function centerOn(n, t) {
  let o = t || {};
  let i = Math.max(1, Number(o.width) || 0);
  let e = Math.max(1, Number(o.height) || 0);
  let a = i / Math.max(0.001, Number(o.spanDeg) || 360);
  let s = o.anchor || [i / 2, e / 2];
  let u = n.lon + (i / 2 - s[0]) / a;
  let l = mercatorY(n.lat) - (e / 2 - s[1]) / a;
  return viewBox(i, e, u, l, a);
}
function landPath(n, t, o) {
  let i = (o && o.minPx) || 0.8;
  let e = t.k;
  let a = "";
  for (let s of n.rings) {
    let l = mercatorY(s.north);
    let c = mercatorY(s.south);
    if (!(l < t.bottom - 1 || c > t.top + 1) && !((s.east - s.west) * e < 1.5 && (l - c) * e < 1.5)) {
      for (let r of [-360, 0, 360]) {
        if (s.east + r < t.lonMin - 1 || s.west + r > t.lonMax + 1) {
          continue;
        }
        let u = s.coords;
        let g = u.length;
        let m = (u[0] + r - t.lonMin) * e;
        let h = (t.top - mercatorY(u[1])) * e;
        let d = `M${m.toFixed(1)} ${h.toFixed(1)}`;
        for (let k = 2; k < g; k += 2) {
          let f = (u[k] + r - t.lonMin) * e;
          let y = (t.top - mercatorY(u[k + 1])) * e;
          if (!(Math.abs(f - m) + Math.abs(y - h) < i && k < g - 2)) {
            d += `L${f.toFixed(1)} ${y.toFixed(1)}`;
            m = f;
            h = y;
          }
        }
        a += `${d}Z`;
      }
    }
  }
  return a;
}
function graticulePath(n, t) {
  let o = t || 10;
  let i = "";
  for (let e = Math.ceil(n.lonMin / o) * o; e <= n.lonMax; e += o) {
    let a = (e - n.lonMin) * n.k;
    i += `M${a.toFixed(1)} 0V${n.height}`;
  }
  for (let e = -80; e <= 80; e += o) {
    let a = n.y(e);
    if (a > 0 && a < n.height) {
      i += `M0 ${a.toFixed(1)}H${n.width}`;
    }
  }
  return i;
}
function arcPath(n, t, o, i) {
  let e = o - n;
  let a = i - t;
  let s = Math.hypot(e, a) || 1;
  let u = Math.min(60, s * 0.22);
  let l = -a / s;
  let r = e / s;
  if (r > 0) {
    l = -l;
    r = -r;
  }
  let c = (n + o) / 2 + l * u;
  let g = (t + i) / 2 + r * u;
  return {
    d: `M${n.toFixed(1)} ${t.toFixed(1)}Q${c.toFixed(1)} ${g.toFixed(1)} ${o.toFixed(1)} ${i.toFixed(1)}`,
    length: s * 1.15,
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
function cityName(n, t) {
  let o = String(n || "").trim();
  if (o) {
    return hopGeo.default.canonicalHopCity(o, t) || CITY_CENTERS[o] || o;
  }
  return "";
}
function textWidth(n, t) {
  let o = t || {};
  let i = o.cjk || 12.5;
  let e = o.latin || 7;
  let a = 0;
  for (let r of String(n || "")) {
    a += r.charCodeAt(0) > 255 ? i : e;
  }
  return a;
}
function placeLabels(n, t, o) {
  let i = o || {};
  let e = i.gap || 10;
  let a = i.lineHeight || 15;
  let s = n.map((r) => [r.x - 6, r.y - 6, r.x + 6, r.y + 6]);
  let u = n.map((r, c) => c).sort((r, c) => (n[c].priority || 0) - (n[r].priority || 0));
  let l = n.map(() => null);
  for (let r of u) {
    let c = n[r];
    let g = [
      [c.x, c.y - e - 1, "middle"],
      [c.x, c.y + e + a - 5, "middle"],
      [c.x - e, c.y + 4, "end"],
      [c.x + e, c.y + 4, "start"],
    ];
    for (let [m, h, d] of g) {
      let k = d === "middle" ? m - c.width / 2 : d === "end" ? m - c.width : m;
      let f = [k, h - a + 3, k + c.width, h + 3];
      if (
        !(f[0] < 2 || f[2] > t.width - 2 || f[1] < 2 || f[3] > t.height - 2) &&
        !s.some((y, F) => F !== r && !(f[2] < y[0] || f[0] > y[2] || f[3] < y[1] || f[1] > y[3]))
      ) {
        s.push(f);
        l[r] = {
          x: m,
          y: h,
          anchor: d,
        };
        break;
      }
    }
  }
  return l;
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
function flatLayout(n, t) {
  let scale = Math.min(n / 360, (t * 0.96) / 126);
  return {
    scale,
    ox: (n - 360 * scale) / 2,
    oy: (t - 126 * scale) / 2,
  };
}
function flatProject(n, t, o) {
  return [n.ox + (t + 180) * n.scale, n.oy + (76 - o) * n.scale];
}
const TO_RAD = Math.PI / 180;
function toVector(n, t) {
  let o = t * TO_RAD;
  let i = n * TO_RAD;
  return [Math.cos(o) * Math.sin(i), Math.sin(o), Math.cos(o) * Math.cos(i)];
}
function globeTrig(n) {
  return {
    sinL: Math.sin(n.lng0 * TO_RAD),
    cosL: Math.cos(n.lng0 * TO_RAD),
    sinP: Math.sin(n.lat0 * TO_RAD),
    cosP: Math.cos(n.lat0 * TO_RAD),
  };
}
function globeProject(n, t, o, i, e) {
  let a = o * t.cosL - e * t.sinL;
  let s = o * t.sinL + e * t.cosL;
  let u = i * t.cosP - s * t.sinP;
  let l = i * t.sinP + s * t.cosP;
  return [n.cx + n.r * a, n.cy - n.r * u, l];
}
function globePoint(n, t, o) {
  let [i, e, a] = toVector(t, o);
  return globeProject(n, globeTrig(n), i, e, a);
}
function globeUnproject(n, t, o) {
  let i = (t - n.cx) / n.r;
  let e = (n.cy - o) / n.r;
  let a = i * i + e * e;
  if (a > 1) {
    return null;
  }
  let s = Math.sqrt(1 - a);
  let u = globeTrig(n);
  let l = e * u.cosP + s * u.sinP;
  let r = -e * u.sinP + s * u.cosP;
  let c = i * u.cosL + r * u.sinL;
  let g = -i * u.sinL + r * u.cosL;
  let m = Math.asin(Math.max(-1, Math.min(1, l))) / TO_RAD;
  return [Math.atan2(c, g) / TO_RAD, m];
}
function slerp(n, t, o) {
  let i = Math.max(-1, Math.min(1, n[0] * t[0] + n[1] * t[1] + n[2] * t[2]));
  let e = Math.acos(i);
  if (e < 0.000001) {
    return n;
  }
  let a = Math.sin(e);
  let s = Math.sin((1 - o) * e) / a;
  let u = Math.sin(o * e) / a;
  return [n[0] * s + t[0] * u, n[1] * s + t[1] * u, n[2] * s + t[2] * u];
}
let outlinePromise;
const countryCentroids = new Map();
export const map = {
  outline() {
    return (outlinePromise ??= (async () => {
      let n = await fetch("/globe/world-outline.json", {
        credentials: "same-origin",
        cache: "force-cache",
      });
      if (!n.ok) {
        throw {
          code: "MAP_UNAVAILABLE",
          message: "",
        };
      }
      let t = WorldMap.decode(await n.json());
      if (!t.rings.length) {
        throw {
          code: "INVALID_DATA",
          message: "",
        };
      }
      let map = new Map();
      let pending = new Map();
      for (let e of t.rings) {
        if (!e.iso) {
          continue;
        }
        let a = [];
        for (let m = 0; m < e.coords.length; m += 2) {
          a.push([e.coords[m], e.coords[m + 1]]);
        }
        if (!a.length) {
          continue;
        }
        let s = a[0];
        let u = a.at(-1);
        if (s[0] !== u[0] || s[1] !== u[1]) {
          a.push([...s]);
        }
        let l = map.get(e.iso) ?? [];
        l.push([a]);
        map.set(e.iso, l);
        let r = 0;
        let c = 0;
        let g = 0;
        for (let m = 1; m < a.length; m++) {
          let h = a[m - 1];
          let d = a[m];
          let p = h[0] * d[1] - d[0] * h[1];
          r += p;
          c += (h[0] + d[0]) * p;
          g += (h[1] + d[1]) * p;
        }
        if (Math.abs(r) > (pending.get(e.iso) ?? 0)) {
          pending.set(e.iso, Math.abs(r));
          countryCentroids.set(e.iso, [c / (3 * r), g / (3 * r)]);
        }
      }
      return {
        countries: [...map].map(([code, polygons]) => ({
          code,
          polygons,
        })),
      };
    })().catch((n) => {
      outlinePromise = undefined;
      throw toSdkError(n);
    }));
  },
  project(n, t, o, i) {
    return [((n + 180) / 360) * o, ((90 - t) / 180) * i];
  },
  fitFlat(n, t) {
    return flatLayout(n, t);
  },
  projectFlat(n, t, o) {
    return flatProject(n, t, o);
  },
  projectGlobe(n, t, o) {
    return globePoint(o, n, t);
  },
  unprojectGlobe(n, t, o) {
    return globeUnproject(o, n, t);
  },
  arcPoints(n, t, o = 24) {
    let i = Math.max(2, Math.min(128, Math.trunc(o) || 24));
    let e = toVector(n[0], n[1]);
    let a = toVector(t[0], t[1]);
    let u = e[0] * a[0] + e[1] * a[1] + e[2] * a[2] < -0.9999 ? [a[0], a[1] + 0.001, a[2]] : a;
    let l = [];
    let r = 180 / Math.PI;
    for (let c = 0; c <= i; c++) {
      let [g, m, h] = slerp(e, u, c / i);
      l.push([Math.atan2(g, h) * r, Math.asin(Math.max(-1, Math.min(1, m))) * r]);
    }
    return l;
  },
  anchor(n) {
    let t = countryCentroids.get(n.toUpperCase());
    if (t) {
      return [...t];
    }
    return null;
  },
};
