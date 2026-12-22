function scrollPosition(e, t) {
  return e.start + Math.min(e.period, Math.max(0, t - e.received));
}
function nextScroll(e, sample, period, received) {
  if (e && sample <= e.sample) {
    return e;
  }
  const start = e ? Math.max(sample, scrollPosition(e, received)) : sample;
  return {
    sample,
    received,
    start,
    period,
  };
}
export { nextScroll };
function freezeScroll(e, t) {
  if (e?.period) {
    return {
      ...e,
      start: scrollPosition(e, t),
      period: 0,
    };
  }
  return e;
}
export { freezeScroll };
const tickers = new WeakMap();
function createScrollTicker(e, t) {
  const map = new Map();
  let r;
  function a() {
    const n = e.received + e.period - t.performance.now();
    if (map.size && n > 0) {
      r = t.setTimeout(o, Math.ceil(Math.min(n, ...map.values())));
    }
  }
  function o() {
    r = undefined;
    if (t.document.hidden) {
      return;
    }
    const n = scrollPosition(e, t.performance.now());
    map.forEach((s, f) => f(n));
    a();
  }
  return (n, s) => {
    map.set(n, s);
    if (r === undefined) {
      a();
    }
    return () => {
      map.delete(n);
      if (!map.size) {
        t.clearTimeout(r);
        r = undefined;
      }
    };
  };
}
function subscribeScroll(e, t, i, r, a = window) {
  const o = Math.max(41.666666666666664, i / (4 * t * a.devicePixelRatio));
  let n = tickers.get(e);
  if (!n) {
    n = createScrollTicker(e, a);
    tickers.set(e, n);
  }
  return n((s) => r(s - i, s), o);
}
export { subscribeScroll };
export { scrollPosition };
