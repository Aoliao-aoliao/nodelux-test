import { useRef, useState, useEffect, Fragment } from "react";
import { toNumber } from "./service-core";
import "./traffic-libs";
import { StateView } from "./State";
function LatencyChart({
  history,
  range,
  className = "service-status-latency-chart",
}) {
  const ref = useRef(null);
  const [s, d] = useState(false);
  const [f, _] = useState(0);
  const r = history.some((t) => toNumber(t.avg_latency_ms) !== null);
  useEffect(() => {
    const c_current = ref.current;
    d(false);
    if (!c_current || !r) {
      return;
    }
    let a = false;
    let m;
    (async () => {
      const { renderLatency } = await import("./latency-renderer");
      return {
        renderLatency,
      };
    })()
      .then(({ renderLatency }) => {
        if (!a) {
          m = renderLatency(c_current, history, range);
        }
      })
      .catch(() => {
        if (!a) {
          d(true);
        }
      });
    return () => {
      a = true;
      m?.();
    };
  }, [history, range, r, f]);
  return (
    <>
      <div
        className={className}
        role="img"
        aria-label="平均响应时间趋势图"
        ref={ref}
        hidden={!r || s}
      />
      {r ? (
        s ? (
          <div className={className}>
            <StateView
              kind="error"
              size="compact"
              title="响应时间图表加载失败"
              onRetry={() => _((t) => t + 1)}
            />
          </div>
        ) : null
      ) : (
        <div className={className}>
          <StateView
            kind="empty"
            size="compact"
            title="当前范围暂无可靠响应时间数据"
          />
        </div>
      )}
    </>
  );
}
export { LatencyChart };
