const ispModule = {
  exports: {},
};
((i, o) => {
  const t = o();
  i.NetworkTargetIsp = t;
  if (typeof ispModule !== "undefined" && ispModule.exports) {
    ispModule.exports = t;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined, () => {
  const CODES = Object.freeze([
    "telecom",
    "unicom",
    "mobile",
    "edu",
    "intl",
    "other",
  ]);
  const LABELS = Object.freeze({
    telecom: "电信",
    unicom: "联通",
    mobile: "移动",
    edu: "教育网",
    intl: "海外",
    other: "其他",
  });
  const t = Object.freeze([
    ["telecom", /电信|cn2|ctg|chinanet/i],
    ["unicom", /联通|9929|10099|cuii|unicom/i],
    ["mobile", /移动|cmi|cmin2|cmnet/i],
    ["edu", /教育网|cernet/i],
  ]);
  const u = Object.freeze([
    ["telecom", /(^|[-_.])(ct|telecom|chinanet)(?=[-_.\d]|$)/i],
    ["unicom", /(^|[-_.])(cu|unicom)(?=[-_.\d]|$)/i],
    ["mobile", /(^|[-_.])(cm|cmcc|mobile)(?=[-_.\d]|$)/i],
  ]);
  function isCode(e) {
    return typeof e === "string" && CODES.indexOf(e) !== -1;
  }
  function detect(e, c) {
    const l = String(e || "");
    for (let n = 0; n < t.length; n += 1) {
      if (t[n][1].test(l)) {
        return t[n][0];
      }
    }
    const b = String(c || "");
    for (let n = 0; n < u.length; n += 1) {
      if (u[n][1].test(b)) {
        return u[n][0];
      }
    }
    return null;
  }
  function resolve(e) {
    const isp = e && e.isp;
    if (isCode(isp)) {
      return {
        isp,
        source: "manual",
      };
    }
    return {
      isp: detect(e && e.name, e && e.host) || "other",
      source: "auto",
    };
  }
  function normalizeInput(e) {
    if (e === undefined) {
      return {
        ok: true,
        value: undefined,
      };
    }
    if (e === null || e === "" || e === "auto") {
      return {
        ok: true,
        value: null,
      };
    }
    if (isCode(e)) {
      return {
        ok: true,
        value: e,
      };
    }
    return {
      ok: false,
    };
  }
  function label(e) {
    return LABELS[e] || LABELS.other;
  }
  return Object.freeze({
    CODES,
    LABELS,
    isCode,
    detect,
    resolve,
    normalizeInput,
    label,
  });
});
const NetworkTargetIsp = ispModule.exports;
export { NetworkTargetIsp };
