import { useRef, useState, useEffect } from "react";
function LazyChart({
  active,
  build,
  className,
  label,
  compact = false,
  focus = null,
  group,
  groupEnabled,
  onReadout,
}) {
  const readoutRef = useRef(onReadout);
  readoutRef.current = onReadout;
  const groupEnabledRef = useRef(groupEnabled);
  groupEnabledRef.current = groupEnabled;
  const ref = useRef(null);
  const buildRef = useRef(build);
  buildRef.current = build;
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const chartRef = useRef(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  useEffect(() => {
    if (!active || !ref.current) {
      return;
    }
    const f_current = ref.current;
    let disposed = false;
    let tryMount;
    const resizeObserver = new ResizeObserver(() => tryMount?.());
    resizeObserver.observe(f_current);
    const onShow = () => tryMount?.(); // 图表程序下载完时标签页在后台，就等切回来再画
    document.addEventListener("visibilitychange", onShow);
    setLoadFailed(false);
    import("./stat-chart-renderer")
      .then((renderer) => {
        tryMount = () => {
          if (!(
            disposed ||
            document.hidden ||
            chartRef.current ||
            !f_current.clientWidth ||
            !f_current.clientHeight
          )) {
            chartRef.current = renderer.mount(
              f_current,
              buildRef.current,
              compact,
              group
                ? {
                    group,
                    enabled: () => {
                      if (groupEnabledRef.current) {
                        return groupEnabledRef.current();
                      }
                      return true;
                    },
                    readout: (C) => readoutRef.current?.(C),
                  }
                : undefined,
            );
            if (focusRef.current) {
              chartRef.current.highlight(focusRef.current);
            }
            resizeObserver.disconnect();
          }
        };
        tryMount();
      })
      .catch(() => {
        if (!disposed) {
          setLoadFailed(true);
        }
      });
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onShow);
      resizeObserver.disconnect();
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, [active, compact, retryKey, group]);
  useEffect(() => {
    chartRef.current?.update(build);
    if (focusRef.current) {
      chartRef.current?.highlight(focusRef.current);
    }
  }, [build]);
  useEffect(() => {
    chartRef.current?.highlight(focus);
  }, [focus]);
  return (
    <div className={className}>
      <div
        ref={ref}
        className="stat-chart-canvas"
        role="img"
        aria-label={label}
        data-tooltip-manual="true"
      />
      {loadFailed ? (
        <div className="stat-chart-state" role="status">
          {"图表组件加载失败 "}
          <button
            type="button"
            className="text-link"
            onClick={() => setRetryKey((o) => o + 1)}
          >
            重试
          </button>
        </div>
      ) : null}
    </div>
  );
}
export { LazyChart };
const chartGridPad = (e) => Math.max(20, e.width * (e.mobile ? 0.02 : 0.04));
export { chartGridPad };
function baseChartOption(e) {
  const { color, alpha, mobile } = e;
  const t = color("--chart-text-secondary");
  const backgroundColor = color("--accent-color");
  const l = {
    show: true,
    label: {
      show: true,
      backgroundColor,
      color: color("--on-accent-color"),
      fontSize: 11,
      padding: [3, 6],
    },
    lineStyle: {
      color: alpha(backgroundColor, 0.9),
      width: 1.5,
      type: "dashed",
    },
  };
  return {
    backgroundColor: "transparent",
    animation: false,
    grid: {
      top: mobile ? 40 : 36,
      bottom: "3%",
      left: mobile ? "2%" : "3%",
      right: chartGridPad(e),
      containLabel: true,
    },
    legend: {
      show: true,
      top: 4,
      itemGap: mobile ? 10 : 14,
      itemWidth: mobile ? 16 : 22,
      itemHeight: mobile ? 10 : 12,
      padding: [2, 6],
      textStyle: {
        color: t,
        fontSize: mobile ? 11 : 12,
      },
    },
    xAxis: {
      type: "time",
      boundaryGap: false,
      axisPointer: {
        ...l,
        snap: true,
      },
      axisLabel: {
        color: t,
        fontSize: mobile ? 11 : 12,
        hideOverlap: true,
      },
      axisLine: {
        lineStyle: {
          color: color("--chart-axis-line"),
        },
      },
      splitLine: {
        show: false,
      },
      axisTick: {
        show: false,
      },
    },
    yAxis: {
      type: "value",
      min: 0,
      nameTextStyle: {
        color: t,
      },
      axisLabel: {
        color: t,
        fontSize: mobile ? 11 : 12,
      },
      axisPointer: {
        ...l,
        snap: false,
      },
      axisTick: {
        show: false,
      },
      axisLine: {
        show: false,
      },
      splitLine: {
        lineStyle: {
          color: color("--chart-split-line"),
          width: 1,
          opacity: 0.6,
        },
      },
    },
  };
}
export { baseChartOption };
function lineSeriesStyle(e, a, compact = false, n) {
  const opts =
    typeof compact === "boolean"
      ? {
          compact,
          width: n,
        }
      : compact;
  const isCompact = !!opts.compact;
  const lineWidth = opts.width ?? (isCompact ? 1.8 : 1.5);
  const areaAlpha = isCompact
    ? a.dark
      ? 0.28
      : 0.22
    : opts.multi
      ? a.dark
        ? 0.09
        : 0.07
      : a.dark
        ? 0.22
        : 0.18;
  return {
    smooth: 0.25,
    smoothMonotone: "x",
    connectNulls: false,
    lineStyle: {
      color: e,
      width: lineWidth,
      cap: "round",
      join: "round",
    },
    itemStyle: {
      color: e,
    },
    emphasis: {
      lineStyle: {
        width: lineWidth,
      },
    },
    areaStyle: {
      opacity: 1,
      color: {
        type: "linear",
        x: 0,
        y: 0,
        x2: 0,
        y2: 1,
        colorStops: [
          {
            offset: 0,
            color: a.alpha(e, areaAlpha),
          },
          {
            offset: 0.65,
            color: a.alpha(e, areaAlpha * 0.28),
          },
          {
            offset: 1,
            color: a.alpha(e, 0),
          },
        ],
      },
    },
  };
}
export { lineSeriesStyle };
function gapBridgeSeries(e, data, i, n = false) {
  return {
    id: `${e}-gap-bridge`,
    name: e,
    type: "line",
    data,
    silent: true,
    animation: false,
    showSymbol: false,
    symbol: "none",
    smooth: false,
    connectNulls: false,
    tooltip: {
      show: false,
      trigger: "none",
    },
    emphasis: {
      disabled: true,
    },
    lineStyle: {
      color: i,
      width: n ? 1.2 : 1.5,
      type: "dashed",
    },
  };
}
export { gapBridgeSeries };
function ChartTooltip({ title, rows, compact = false, inline = false }) {
  if (inline) {
    return (
      <div className="stat-chart-tip stat-chart-tip--inline">
        {title ? <span className="stat-chart-tip-time">{title}</span> : null}
        {rows.map((t) => (
          <span className="stat-chart-tip-item" key={t.key || t.name}>
            <span className="stat-chart-tip-dot" data-chart-token={t.token} />
            <span className="stat-chart-tip-label">{t.name}</span>
            <span>{t.value}</span>
          </span>
        ))}
      </div>
    );
  }
  return (
    <div
      className={`stat-chart-tip${compact ? " stat-chart-tip--compact" : ""}`}
    >
      {title ? <div>{title}</div> : null}
      {rows.map((t) => (
        <div key={t.key || t.name}>
          <span className="stat-chart-tip-dot" data-chart-token={t.token} />
          {t.name}：{t.value}
        </div>
      ))}
    </div>
  );
}
export { ChartTooltip };
