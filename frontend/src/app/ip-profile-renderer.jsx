import { tooltip } from "./ui-core";
import { formatQueriedAt } from "./profile";
import { init as initChart } from "../lib/echarts-shim";
import "react";
export function mount(e) {
  const r = initChart(e, null, {
    renderer: "canvas",
  });
  let o;
  let a = null;
  const i = (t) => {
    a = t;
    tooltip.move(e, t);
  };
  const m = () => tooltip.close(e);
  e.addEventListener("pointermove", i);
  e.addEventListener("pointerdown", i);
  e.addEventListener("pointerleave", m);
  r.on("mouseover", (t) => {
    const n = o?.samples[t.dataIndex];
    if (n) {
      tooltip.show(e, a, `${formatQueriedAt(n.at)} · ${n.value ?? "未确定"}`, {
        followCursor: a?.pointerType !== "touch",
        pinned: a?.pointerType === "touch",
      });
    }
  });
  function d() {
    if (!o) {
      return;
    }
    const t = getComputedStyle(document.documentElement);
    const n = (s) => t.getPropertyValue(s).trim();
    const v = o.samples.every(
      (s, l, y) => l === 0 || Number(s.at) > Number(y[l - 1]?.at),
    );
    r.setOption(
      {
        animation: false,
        grid: {
          left: 4,
          right: 5,
          top: 6,
          bottom: 6,
        },
        xAxis: {
          type: "value",
          show: false,
          min: "dataMin",
          max: "dataMax",
        },
        yAxis: {
          type: "value",
          min: 0,
          max: o.max,
          show: false,
        },
        series: [
          {
            type: "line",
            step: o.steps ? "end" : false,
            connectNulls: false,
            symbol: "circle",
            symbolSize: 4,
            lineStyle: {
              color: n("--accent-color"),
              width: 1.5,
            },
            itemStyle: {
              color: n("--accent-color"),
            },
            data: o.samples.map((s, l) => [v ? Number(s.at) : l, s.value]),
          },
        ],
      },
      true,
    );
  }
  const p = new MutationObserver(d);
  p.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-glass", "data-branding"],
  });
  const u = new ResizeObserver(() => r.resize());
  u.observe(e);
  return {
    update(t) {
      o = t;
      d();
    },
    destroy() {
      p.disconnect();
      u.disconnect();
      m();
      e.removeEventListener("pointermove", i);
      e.removeEventListener("pointerdown", i);
      e.removeEventListener("pointerleave", m);
      r.dispose();
    },
  };
}
