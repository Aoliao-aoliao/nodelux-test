import { tooltip } from "./ui-core";
import { scrollPosition, subscribeScroll } from "./time-scroll";
import { init as initChart, modifyAlpha } from "../lib/echarts-shim";
import "react";
const charts = new Map();
export function pointAt(t, v) {
  const m = charts.get(t);
  if (!m) {
    return;
  }
  if (v === null) {
    m.time = null;
    m.members.forEach((i) => {
      if (!i.isInside()) {
        i.follow(null);
      }
    });
    return;
  }
  const n = [...m.members];
  if (n.some((i) => i.enabled())) {
    m.time = v;
    n.forEach((i) => i.follow(v));
  } else {
    m.time = null;
    n.forEach((i, b) => i.follow(b === 0 ? v : null));
  }
}
export function syncGroup(t) {
  const v = charts.get(t);
  if (!v) {
    return;
  }
  const m = [...v.members];
  if (!m.some((o) => o.enabled())) {
    v.time = null;
    m.forEach((o) => {
      if (!o.isInside()) {
        o.follow(null);
      }
    });
  }
}
export function mount(t, v, m, n) {
  const o = initChart(t, null, {
    renderer: m ? "svg" : "canvas",
  });
  let i = false;
  let b = true;
  const enabled = () => {
    if (n?.enabled) {
      return n.enabled();
    }
    return true;
  };
  const follow = (e) => {
    if (!b && e !== null) {
      return;
    }
    const l =
      e === null
        ? NaN
        : o.convertToPixel(
            {
              xAxisIndex: 0,
            },
            e,
          );
    if (Number.isFinite(l)) {
      o.dispatchAction({
        type: "updateAxisPointer",
        currTrigger: "mousemove",
        x: l,
        y: t.clientHeight / 2,
      });
    } else {
      o.dispatchAction({
        type: "updateAxisPointer",
        currTrigger: "leave",
      });
      n?.readout?.(null);
    }
  };
  const s = n
    ? (charts.get(n.group) ?? {
        members: new Set(),
        time: null,
      })
    : null;
  const y = n
    ? {
        follow,
        isInside: () => i,
        enabled,
      }
    : null;
  if (n && s && y) {
    charts.set(n.group, s);
    s.members.add(y);
  }
  const D = (e) => {
    if (!(!s || !y)) {
      if (e !== null && !enabled()) {
        if (s.time !== null) {
          s.time = null;
          s.members.forEach((l) => {
            if (l !== y) {
              l.follow(null);
            }
          });
        }
        return;
      }
      s.time = e;
      s.members.forEach((l) => {
        if (l !== y) {
          l.follow(e);
        }
      });
    }
  };
  let G = v;
  let r;
  let p = null;
  let selected = {};
  let P = false;
  let U = "";
  let q = false;
  let M;
  const B = matchMedia("(prefers-reduced-motion: reduce)");
  const oe = () => {
    const e = getComputedStyle(document.documentElement);
    return {
      color: (l) => e.getPropertyValue(l).trim(),
      alpha: (l, x) => modifyAlpha(l, x) || l,
      dark: document.documentElement.classList.contains("dark"),
      width: t.clientWidth,
      mobile: window.innerWidth <= 600,
      reducedMotion: B.matches,
    };
  };
  function w() {
    M?.();
    M = undefined;
    if (P || !t.clientWidth || !t.clientHeight) {
      return;
    }
    const e = oe();
    r = G(e, selected);
    const yAxis =
      n && r.option.yAxis && !Array.isArray(r.option.yAxis)
        ? {
            ...r.option.yAxis,
            axisPointer: {
              show: false,
            },
          }
        : r.option.yAxis;
    const xAxis = r.option.xAxis;
    let xAxis_1 =
      n && xAxis && !Array.isArray(xAxis)
        ? {
            ...xAxis,
            axisPointer: {
              ...xAxis.axisPointer,
              snap: false,
              animation: false,
            },
          }
        : r.option.xAxis;
    const r_clock = r.clock;
    if (
      !e.reducedMotion &&
      r_clock &&
      xAxis?.max === r_clock.sample &&
      typeof xAxis.min === "number"
    ) {
      const A = r_clock.sample - xAxis.min;
      const max = scrollPosition(r_clock, performance.now());
      xAxis_1 = {
        ...xAxis_1,
        min: max - A,
        max,
      };
      if (b && A > 0) {
        M = subscribeScroll(r_clock, e.width, A, (min, max) => {
          o.setOption(
            {
              xAxis: {
                min,
                max,
              },
            },
            {
              silent: true,
            },
          );
          if (i || s?.time != null) {
            queueMicrotask(() => {
              if (
                !P &&
                b &&
                (i || !s || ![...s.members].some((d) => d.isInside()))
              ) {
                J();
              }
            });
          }
        });
      }
    }
    o.setOption(
      {
        ...r.option,
        xAxis: xAxis_1,
        yAxis,
        axisPointer: {
          triggerOn: "mousemove|click",
          link: [],
        },
        legend: {
          ...r.option.legend,
          selected,
        },
      },
      {
        notMerge: true,
        lazyUpdate: true,
      },
    );
    if (!(!(i && p) && !(s?.time != null && enabled()))) {
      H = true;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          H = false;
          if (!P) {
            J();
          }
        }),
      );
    }
  }
  function J() {
    if (i && p) {
      if (tooltip.isOpen(t)) {
        se(p);
      } else {
        z();
      }
    } else if (s?.time != null && enabled()) {
      follow(s.time);
    }
  }
  let H = false;
  const se = (e) => {
    const l = t.getBoundingClientRect();
    o.dispatchAction({
      type: "updateAxisPointer",
      currTrigger: "mousemove",
      x: e.clientX - l.left,
      y: e.clientY - l.top,
    });
  };
  const C = (e) => {
    p = e;
    i = true;
    tooltip.move(t, e);
  };
  const T = () => tooltip.close(t);
  const z = () => {
    if (i) {
      if (n) {
        D(null);
      }
      o.dispatchAction({
        type: "updateAxisPointer",
        currTrigger: "leave",
      });
      n?.readout?.(null);
    }
    i = false;
    p = null;
    T();
  };
  const K = () => {
    i = true;
  };
  t.addEventListener("pointerenter", K);
  t.addEventListener("pointermove", C);
  t.addEventListener("pointerdown", C);
  t.addEventListener("pointerleave", z);
  o.on("legendselectchanged", (e) => {
    selected = e.selected;
    T();
    w();
  });
  o.on("updateAxisPointer", (e) => {
    if (q) {
      return;
    }
    const x = e.axesInfo?.find((a) => a.axisDim === "x");
    const series = r.option.series;
    const f =
      r.rawPoints ??
      series?.find((a) => !a.silent && selected[a.name || ""] !== false)?.data;
    const A = x?.value;
    let c;
    if (i && p) {
      const a = t.getBoundingClientRect();
      c = {
        offsetX: p.clientX - a.left,
        offsetY: p.clientY - a.top,
        width: t.clientWidth,
        height: t.clientHeight,
        timeToPx: (g) =>
          o.convertToPixel(
            {
              xAxisIndex: 0,
            },
            g,
          ),
      };
    }
    const I =
      i && A !== undefined && Number.isFinite(A)
        ? (r.snapTime?.(A, c) ?? null)
        : null;
    let u = I ?? A;
    if (I !== null && c) {
      const a = c.timeToPx(I);
      if (Number.isFinite(a) && Math.abs(a - c.offsetX) > 1) {
        q = true;
        o.dispatchAction({
          type: "updateAxisPointer",
          currTrigger: "mousemove",
          x: a,
          y: c.offsetY,
        });
        q = false;
      }
    }
    let d = -1;
    if (u !== undefined && Number.isFinite(u) && f?.length) {
      if (r.option.xAxis?.type === "category") {
        d = Math.round(u);
      } else {
        const a = (h) => f[h][0];
        let g = 0;
        let R = f.length;
        while (g < R) {
          const h = (g + R) >>> 1;
          if (a(h) < u) {
            g = h + 1;
          } else {
            R = h;
          }
        }
        d = g === f.length || (g > 0 && u - a(g - 1) <= a(g) - u) ? g - 1 : g;
        if (I === null && i && c && d >= 0) {
          const h = (F) => f[F][1];
          const ee = c.offsetX;
          const te = c.timeToPx(a(d));
          if (Number.isFinite(te) && Math.abs(te - ee) <= 1.5) {
            let F = d;
            let ne = typeof h(d) === "number" ? h(d) : -Infinity;
            for (const re of [-1, 1]) {
              for (let S = 1; S <= 5; S++) {
                const O = d + re * S;
                if (O < 0 || O >= f.length) {
                  break;
                }
                const ie = c.timeToPx(a(O));
                if (!Number.isFinite(ie) || Math.abs(ie - ee) > 1.5) {
                  break;
                }
                const V = h(O);
                if (typeof V === "number" && V > ne) {
                  ne = V;
                  F = O;
                }
              }
            }
            d = F;
            u = a(F);
          }
        }
      }
    }
    const W =
      d >= 0 || (!!r.allowEmptyIndex && u !== undefined && Number.isFinite(u));
    if (H && !W) {
      return;
    }
    n?.readout?.(W ? (r.tip?.(d, selected, u, true, c) ?? null) : null);
    if (n && i) {
      D(!W || u === undefined ? null : u);
    }
    const node = !W || (n && !i) ? null : r.tip?.(d, selected, u, false, c);
    if (!node) {
      T();
      return;
    }
    tooltip.show(
      t,
      p,
      {
        variant: "node",
        node,
      },
      {
        followCursor: !m && p?.pointerType !== "touch",
        pinned: p?.pointerType === "touch",
        inAnchor: !m,
        placement: "top",
      },
    );
  });
  o.on("globalout", T);
  const Q = new ResizeObserver(() => {
    if (!P) {
      if (n && !enabled() && !i) {
        if (s) {
          s.time = null;
        }
        o.dispatchAction({
          type: "updateAxisPointer",
          currTrigger: "leave",
        });
        n.readout?.(null);
      }
      o.resize();
      w();
    }
  });
  Q.observe(t);
  const X = () => {
    const e = [
      document.documentElement.className,
      document.documentElement.getAttribute("style"),
      document.documentElement.dataset.glass,
    ].join("|");
    if (U !== e) {
      U = e;
      T();
      w();
    }
  };
  const Z = new MutationObserver(X);
  Z.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-glass"],
  });
  const _ =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver(([e]) => {
          if (!(P || !e || b === e.isIntersecting)) {
            b = e.isIntersecting;
            if (b) {
              if (r?.clock) {
                w();
              }
            } else {
              M?.();
              z();
            }
          }
        });
  _?.observe(t);
  window.addEventListener("themechange", X);
  B.addEventListener("change", w);
  X();
  return {
    update(e) {
      G = e;
      if (b || !r?.clock) {
        w();
      }
    },
    highlight(seriesName) {
      o.dispatchAction({
        type: "downplay",
      });
      if (seriesName) {
        o.dispatchAction({
          type: "highlight",
          seriesName,
        });
      }
    },
    dispose() {
      P = true;
      M?.();
      _?.disconnect();
      Q.disconnect();
      Z.disconnect();
      window.removeEventListener("themechange", X);
      B.removeEventListener("change", w);
      t.removeEventListener("pointermove", C);
      t.removeEventListener("pointerdown", C);
      t.removeEventListener("pointerleave", z);
      t.removeEventListener("pointerenter", K);
      if (n && s && y) {
        s.members.delete(y);
        if (!s.members.size) {
          charts.delete(n.group);
        }
        n.readout?.(null);
      }
      T();
      o.dispose();
    },
  };
}
