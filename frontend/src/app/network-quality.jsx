import { classifyLatency, normalizeMeasurement } from "./node-view";
import { BusinessTime } from "./business-time";
import "./network-target-isp";
import "./format";
const QUALITY_LABELS = {
  good: "良好",
  warning: "警告",
  critical: "严重",
  "no-data": "无数据",
};
export { QUALITY_LABELS };
const pad2 = (t) => String(t).padStart(2, "0");
const dayLabel = (t) => `${t.month0 + 1}月${t.day}日`;
const clockLabel = (t) => `${pad2(t.hour)}:${pad2(t.minute)}`;
function hourIndexAt(t, a, e = 24) {
  if (t.width <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(e - 1, Math.floor(((a - t.left) / t.width) * e)));
}
export { hourIndexAt };
function rangeLabel(t, a) {
  const e = BusinessTime.parts(t * 1000);
  const n = BusinessTime.parts(a * 1000);
  const o = BusinessTime.dateKey(t * 1000) === BusinessTime.dateKey(a * 1000);
  return `${dayLabel(e)} ${clockLabel(e)}–${o ? clockLabel(n) : `${dayLabel(n)} ${clockLabel(n)}`}`;
}
function hourTooltip(t, a, e, n) {
  const o = classifyLatency(n);
  const heading = rangeLabel(a, e);
  const s = normalizeMeasurement(n);
  const primary = s === null ? "--" : `${Math.round(s)} ms`;
  const l = QUALITY_LABELS[o];
  return {
    structured: {
      variant: "metric",
      heading,
      primary,
      details: [
        {
          label: "质量",
          value: l,
          tone:
            o === "warning"
              ? "warning"
              : o === "critical"
                ? "critical"
                : "default",
        },
      ],
      footer: {
        label: "范围",
        value: "最近 24 小时",
      },
    },
    plain: [`${heading} ${primary}`, `质量：${l}`, "范围：最近 24 小时"].join(
      "；",
    ),
  };
}
export { hourTooltip };
