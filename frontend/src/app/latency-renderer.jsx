import { tooltip } from "./ui-core";
import { formatServiceTime, formatLatency } from "./service-format";
import { init as initChart } from "../lib/echarts-shim";
import { toNumber } from "./service-core";
import "react";
import "./traffic-libs";
import "./format";
export function renderLatency(i, c, m) {
  const t = initChart(i, null, {
    renderer: "canvas",
  });
  const d = () => {
    const s = getComputedStyle(document.documentElement);
    const o = (n) => s.getPropertyValue(n).trim();
    const r = o("--accent-color");
    const e = o("--secondary-text-color");
    const y = o("--border-color");
    t.setOption({
      animation: false,
      grid: {
        left: 12,
        right: 12,
        top: 18,
        bottom: 24,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: c.map((n) => formatServiceTime(n.start_at, m !== "90d")),
        axisLine: {
          lineStyle: {
            color: y,
          },
        },
        axisTick: {
          show: false,
        },
        axisLabel: {
          color: e,
          hideOverlap: true,
          interval: "auto",
        },
      },
      yAxis: {
        type: "value",
        min: 0,
        axisLine: {
          show: false,
        },
        axisTick: {
          show: false,
        },
        axisLabel: {
          color: e,
          formatter: "{value} ms",
        },
        splitLine: {
          lineStyle: {
            color: y,
          },
        },
      },
      series: [
        {
          id: "service-latency",
          name: "平均响应时间",
          type: "line",
          data: c.map((n) => toNumber(n.avg_latency_ms)),
          connectNulls: false,
          showSymbol: false,
          smooth: false,
          lineStyle: {
            color: r,
            width: 2,
          },
          itemStyle: {
            color: r,
          },
          areaStyle: {
            color: r,
            opacity: 0.08,
          },
        },
      ],
    });
  };
  d();
  const u = new ResizeObserver(() => t.resize());
  u.observe(i);
  const p = new MutationObserver(d);
  p.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-glass"],
  });
  const l = t.getZr();
  const a = () => tooltip.close(i);
  const f = (s) => {
    const o = [s.offsetX, s.offsetY];
    if (
      !t.containPixel(
        {
          gridIndex: 0,
        },
        o,
      )
    ) {
      a();
      return;
    }
    const r = t.convertFromPixel(
      {
        gridIndex: 0,
      },
      o,
    );
    const e = c[Math.round(r[0] ?? -1)];
    if (!e) {
      a();
      return;
    }
    tooltip.show(
      i,
      s.event,
      {
        variant: "metric",
        heading: formatServiceTime(e.start_at, m !== "90d"),
        primary: formatLatency(e.avg_latency_ms),
        details: [
          {
            label: "平均响应时间",
            value: formatLatency(e.avg_latency_ms),
          },
        ],
      },
      {
        followCursor: true,
      },
    );
  };
  l.on("mousemove", f);
  l.on("globalout", a);
  return () => {
    u.disconnect();
    p.disconnect();
    l.off("mousemove", f);
    l.off("globalout", a);
    a();
    t.dispose();
  };
}
