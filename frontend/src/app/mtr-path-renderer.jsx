import { createElement } from "react";
import { tooltip } from "./ui-core";
import { dateFormatter } from "./format";
import { BusinessTime } from "./business-time";
import { formatLatency, formatLoss } from "./nq-board";
import "./node-view";
import "./network-target-isp";
import { init as initChart } from "../lib/echarts-shim";
import "./traffic-libs";
import "./shared-utils";
import "./shared-libs";
function resolveCssColor(e) {
  if (typeof e === "string" && /^var\(--[\w-]+\)$/.test(e)) {
    return getComputedStyle(document.documentElement)
      .getPropertyValue(e.slice(4, -1))
      .trim();
  }
  if (Array.isArray(e)) {
    return e.map(resolveCssColor);
  }
  if (e && typeof e === "object") {
    return Object.fromEntries(
      Object.entries(e).map(([g, $]) => [g, resolveCssColor($)]),
    );
  }
  return e;
}
export function init(e, g, $ = {}) {
  const a = initChart(e, null, {
    renderer: "canvas",
  });
  let l = {};
  let u = null;
  const w = (t) => {
    u = t;
    tooltip.move(e, t);
  };
  const h = () => tooltip.close(e);
  e.addEventListener("pointermove", w);
  e.addEventListener("pointerdown", w);
  e.addEventListener("pointerleave", h);
  const F = dateFormatter({
    timeZone: BusinessTime.ZONE,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  function b(t, r) {
    if (g) {
      const o = g(t);
      if (o) {
        tooltip.show(e, u, o, {
          followCursor: u?.pointerType !== "touch",
          pinned: u?.pointerType === "touch",
        });
      } else {
        h();
      }
      return;
    }
    const n = (l.series ?? [])
      .flatMap((o, v) => {
        if (o.silent || (r !== undefined && v !== r)) {
          return [];
        }
        const s = o.data ?? [];
        const m = (y) => {
          const N = s[y];
          return (Array.isArray(N) ? N : N.value)[0];
        };
        let i = 0;
        let s_length = s.length;
        while (i < s_length) {
          const y = (i + s_length) >>> 1;
          if (m(y) < t) {
            i = y + 1;
          } else {
            s_length = y;
          }
        }
        const L =
          i === s.length || (i > 0 && t - m(i - 1) <= m(i) - t) ? i - 1 : i;
        const c = s[L];
        if (!c) {
          return [];
        }
        const T = Array.isArray(c) ? c : c.value;
        if (T[1] === null) {
          return [];
        }
        return [
          {
            value: T,
            name: !Array.isArray(c) && c.label ? c.label : o.name,
            color: Array.isArray(c) ? o.color : c.itemStyle?.color,
            scatter: o.type === "scatter",
          },
        ];
      })
      .sort((o, v) => o.value[1] - v.value[1]);
    if (!n.length) {
      h();
      return;
    }
    const d = $.tooltipLimit?.() ?? 0;
    const f = d ? Math.max(0, n.length - d) : 0;
    if (f) {
      n.length = d;
    }
    tooltip.show(
      e,
      u,
      {
        variant: "node",
        node: createElement(
          "div",
          {
            className: "nqb nqb-chart-tip-content",
          },
          createElement(
            "div",
            {
              className: "text-theme-secondary",
            },
            F.format(n[0].value[0]),
          ),
          ...n.map((o, key) => {
            const s = o.value[2];
            const m = o.value[3];
            const i = o.value[4];
            const x = o.value[5];
            const L =
              s != null && m != null
                ? Math.max(0, Math.round((s - m) * 10) / 10)
                : null;
            return createElement(
              "div",
              {
                key,
              },
              createElement("span", {
                className: "nqb-chart-swatch",
                "data-color": o.color,
              }),
              o.name,
              "　",
              createElement("b", null, formatLatency(o.value[1])),
              " ms",
              i != null && x != null
                ? createElement(
                    "span",
                    {
                      className: "text-theme-secondary",
                    },
                    ` (${formatLatency(i)}–${formatLatency(x)})`,
                  )
                : "",
              s != null && s >= 0.1
                ? createElement(
                    "span",
                    {
                      className:
                        s >= 10
                          ? "text-theme-error"
                          : s >= 3
                            ? "text-theme-warning"
                            : "text-theme-secondary",
                    },
                    ` · 丢包 ${formatLoss(s)}${m != null && m >= 0.1 ? `（SYN 重传 ${formatLoss(m)} · 超时 ${formatLoss(L)}）` : ""}`,
                  )
                : "",
            );
          }),
          f
            ? createElement(
                "div",
                {
                  className: "text-theme-secondary",
                },
                `另 ${f} 条`,
              )
            : null,
          n[0].scatter
            ? createElement(
                "div",
                {
                  className: "text-theme-secondary",
                },
                "点击查看本次路径",
              )
            : null,
        ),
      },
      {
        followCursor: u?.pointerType !== "touch",
        pinned: u?.pointerType === "touch",
      },
    );
  }
  a.on("updateAxisPointer", (t) => {
    const n = t.axesInfo?.find((d) => d.axisDim === "x")?.value;
    if (typeof n === "number" && Number.isFinite(n)) {
      b(n);
    } else {
      h();
    }
  });
  a.on("mouseover", (t) => {
    const r = t;
    const n = l.series?.[r.seriesIndex]?.data?.[r.dataIndex];
    if (r.seriesType === "scatter" && n) {
      b((Array.isArray(n) ? n : n.value)[0], r.seriesIndex);
    }
  });
  a.on("globalout", h);
  return {
    setOption(t, notMerge) {
      l = t;
      const n = (f) => ({
        ...f,
        axisPointer: {
          show: true,
          snap: true,
          label: {
            show: false,
          },
        },
      });
      const xAxis = Array.isArray(l.xAxis)
        ? l.xAxis.map(n)
        : l.xAxis
          ? n(l.xAxis)
          : undefined;
      a.setOption(
        resolveCssColor({
          ...l,
          xAxis,
          axisPointer: {
            ...l.axisPointer,
            triggerOn: "mousemove|click",
          },
        }),
        {
          notMerge,
        },
      );
    },
    resize: () => a.resize(),
    showAt: (t) => b(t),
    image: (backgroundColor) =>
      a.getDataURL({
        type: "png",
        pixelRatio: 2,
        backgroundColor,
      }),
    dispatchAction: (t) => a.dispatchAction(t),
    convertFromPixel: (t, r) => a.convertFromPixel(t, r),
    on: (t, r) => a.on(t, r),
    dispose() {
      e.removeEventListener("pointermove", w);
      e.removeEventListener("pointerdown", w);
      e.removeEventListener("pointerleave", h);
      tooltip.close(e);
      a.dispose();
    },
  };
}
