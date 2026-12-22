const premiumModule = {
  exports: {},
};
((h) => {
  function readPurchasePremium(r) {
    const amount = r?.amount;
    const e =
      typeof r?.currency === "string" ? r.currency.trim().toUpperCase() : "";
    if (!Number.isFinite(amount) || amount <= 0 || !/^[A-Z]{3,5}$/.test(e)) {
      return null;
    }
    const n = Math.round(amount * 100);
    if (!Number.isSafeInteger(n) || n / 100 !== amount) {
      return null;
    }
    return {
      amount,
      currency: e,
    };
  }
  function parseInput(r, t) {
    const e = r.trim();
    if (!e) {
      return {
        value: null,
      };
    }
    if (!/^[A-Z]{3,5}$/.test(t)) {
      return {
        error: "收机溢价币种需为 3 至 5 位字母",
      };
    }
    const n = readPurchasePremium({
      amount: Number(e),
      currency: t,
    });
    if (!n || !/^(?:\d+|\d*\.\d{1,2})$/.test(e)) {
      return {
        error: "收机溢价须为正数，最多两位小数。留空可清除。",
      };
    }
    return {
      value: n,
    };
  }
  function summarize(r, t) {
    let count = 0;
    let missing = 0;
    const map = new Map();
    for (const l of r) {
      const s = l?.data?.billing?.purchasePremium;
      if (!s) {
        continue;
      }
      count++;
      const u = s.currency === "CNY" ? 1 : t.get(s.currency);
      if (!Number.isFinite(u) || u <= 0) {
        missing++;
        continue;
      }
      const f = BigInt(Math.round(s.amount * 100));
      map.set(u, (map.get(u) || 0n) + f);
    }
    if (!count) {
      return null;
    }
    let m = 0n;
    let o = 2;
    for (const [l, s] of map) {
      const [u, f] = l.toExponential().split("e");
      const g = u.replace(".", "");
      const i = 2 + g.length - 1 - Number(f);
      if (i > o) {
        m *= 10n ** BigInt(i - o);
        o = i;
      }
      m += s * BigInt(g) * 10n ** BigInt(o - i);
    }
    return {
      count,
      missing,
      totalCny: missing === count ? null : +`${m}e-${o}`,
    };
  }
  const d = Object.freeze({
    readPurchasePremium,
    parseInput,
    summarize,
  });
  if (typeof premiumModule !== "undefined" && premiumModule.exports) {
    premiumModule.exports = d;
  } else {
    h.PurchasePremium = d;
  }
})(typeof globalThis !== "undefined" ? globalThis : undefined);
const PurchasePremium = premiumModule.exports;
const parsePremiumInput = PurchasePremium.parseInput;
export { parsePremiumInput };
const summarizePremium = PurchasePremium.summarize;
export { summarizePremium };
