import "react";
import { LazyChart } from "./chart-base";
import { parseIperf, formatMbps } from "./ManualDiagnosis";
import "./runtime";
import "./http";
import "./app";
import "./format";
import "./traffic-libs";
function IperfChart({ result, active }) {
  const o = parseIperf(result);
  return (
    <LazyChart
      active={active}
      className="md-chart"
      label="iperf3"
      build={(r) => ({
        option: {
          animation: false,
          grid: {
            left: 58,
            right: 16,
            top: 24,
            bottom: 32,
          },
          xAxis: {
            type: "category",
            data: o.rows.map((t) => String(t.end)),
            axisLabel: {
              color: r.color("--secondary-text-color"),
              fontSize: 12,
            },
            axisLine: {
              lineStyle: {
                color: r.color("--border-color"),
              },
            },
            axisPointer: {
              show: true,
            },
          },
          yAxis: {
            type: "value",
            name: o.unit.label,
            nameTextStyle: {
              color: r.color("--secondary-text-color"),
              fontSize: 12,
            },
            axisLabel: {
              color: r.color("--secondary-text-color"),
              fontSize: 12,
            },
            splitLine: {
              lineStyle: {
                color: r.color("--divider-color"),
              },
            },
          },
          series: [
            {
              name: "速率",
              type: "line",
              smooth: true,
              showSymbol: false,
              data: o.rows.map((t) => {
                if (t.bitrate === null) {
                  return null;
                }
                return t.bitrate / o.unit.factor;
              }),
              lineStyle: {
                color: r.color("--accent-color"),
              },
              itemStyle: {
                color: r.color("--accent-color"),
              },
              areaStyle: {
                color: r.alpha(r.color("--accent-color"), 0.12),
              },
            },
            ...(o.avg === null
              ? []
              : [
                  {
                    name: "avg",
                    type: "line",
                    silent: true,
                    symbol: "none",
                    data: o.rows.map(() => o.avg / o.unit.factor),
                    lineStyle: {
                      type: "dashed",
                      color: r.color("--secondary-text-color"),
                      width: 1,
                    },
                  },
                ]),
          ],
        },
        tip: (t) => {
          const l = o.rows[t];
          if (l) {
            return (
              <div className="text-xs">
                <div>区间：{l.interval}</div>
                <div>速率：{o.formatRate(l.bitrate)}</div>
                <div>传输量：{formatMbps(l.transfer)}</div>
              </div>
            );
          }
          return null;
        },
      })}
    />
  );
}
export { IperfChart as default };
