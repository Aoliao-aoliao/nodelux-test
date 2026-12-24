import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
} from "react";
import {
  normalizeRange,
  normalizeOverall,
  countNotableIncidents,
  textOr,
  SERVICE_RANGES,
  normalizeQuality,
} from "./service-core";
import { Icon } from "./Icon";
import { HttpError } from "./http";
import {
  useBootstrap,
  usePageTitle,
  useRouter,
  pendingPageData,
  navigate,
  ServiceDetailSkeleton,
  SkelFill,
  usePageData,
  fetchServiceDetail,
} from "./app";
import {
  OVERALL_STATUS,
  RANGE_LABELS,
  formatAvailability,
  formatLatency,
  qualityTooltip,
  formatServiceTime,
  QUALITY_STATUS,
  qualityClass,
} from "./service-format";
import {
  QualityLegend,
  surfaceClass,
  IncidentList,
  ServiceShell,
  useTooltipContents,
  ServiceState,
} from "./service-ui";
import { LatencyChart } from "./LatencyChart";
import "./runtime";
import "./format";
import "./traffic-libs";
// 面板自己回的报错都带 errorCode。反向代理、防护页给的 404，面板重启那一会儿的 404，都没有，不能当成「不存在」
const saidByPanel = (error) => typeof error?.payload?.errorCode === "string";
function setRangeInUrl(c) {
  const t = new URL(location.href);
  t.searchParams.set("range", c);
  if (t.pathname + t.search !== location.pathname + location.search) {
    navigate(t.pathname + t.search + t.hash, {
      replace: true,
    });
  }
}
function HistoryChart({ data, range, loading }) {
  const y = useRef(null);
  const r = useRef(null);
  const s = Array.isArray(data.history) ? data.history : [];
  const u = range !== "90d";
  useTooltipContents(
    y,
    ".service-status-detail-segment",
    (i, l) =>
      qualityTooltip(
        s[l],
        `${formatServiceTime(s[l].start_at, u)} 至 ${formatServiceTime(s[l].end_at, u)} UTC+8`,
      ),
    [data.history, range],
  );
  useLayoutEffect(() => {
    const r_current = r.current;
    if (r_current) {
      r_current.scrollLeft = r_current.scrollWidth;
    }
  }, [range, data.history]);
  const v = s[0];
  const f = s.at(-1);
  return (
    <div
      ref={r}
      className={`service-status-detail-track-wrap transition-opacity duration-200 motion-reduce:transition-none${loading ? " opacity-50" : ""}`}
    >
      <div
        className="service-status-detail-track"
        data-detail-history
        data-history-range={range}
        role="list"
        aria-label="服务可用性历史"
        ref={y}
      >
        {s.map((i, l) => (
          <span
            className={`service-status-detail-segment ${qualityClass(i)}`}
            data-status={textOr(i.state, "unknown")}
            role="listitem"
            tabIndex={0}
            aria-label={`${formatServiceTime(i.start_at, u)}，${QUALITY_STATUS[normalizeQuality(i.quality)].label}，可用率 ${formatAvailability(i.availability)}，平均响应 ${formatLatency(i.avg_latency_ms)}`}
            {...(range === "7d" && l > 0 && (i.start_at + 28800) % 86400 === 0
              ? {
                  "data-day-start": "true",
                }
              : {})}
            key={`${range}-${l}`}
          />
        ))}
      </div>
      <div className="service-status-detail-axis" data-history-range={range}>
        <span data-axis-start>{v ? formatServiceTime(v.start_at, u) : ""}</span>
        <span data-axis-end>{f ? formatServiceTime(f.end_at, u) : ""}</span>
      </div>
    </div>
  );
}
export function ServiceDetailPage({ route }) {
  const { serviceStatus } = useBootstrap();
  usePageTitle("服务详情", serviceStatus.siteName);
  const h = route.page === "service-detail" ? route.key : "";
  const { search } = useRouter();
  const r = normalizeRange(new URLSearchParams(search).get("range"));
  const [s, u] = useState(() => usePageData());
  const [v, f] = useState(!s);
  const [i, l] = useState(false);
  const [H, M] = useState(false);
  const o = useRef(null);
  const D = useRef(s ? null : pendingPageData());
  const g = useCallback(
    async (a) => {
      o.current?.abort();
      const abortController = new AbortController();
      o.current = abortController;
      f(true);
      l(false);
      const D_current = D.current;
      D.current = null;
      try {
        const m = await (D_current
          ? D_current.then((_) => {
              if (normalizeRange(_.range) === a) {
                return _;
              }
              return fetchServiceDetail(h, a, abortController.signal);
            }).catch(() => fetchServiceDetail(h, a, abortController.signal))
          : fetchServiceDetail(h, a, abortController.signal));
        if (o.current !== abortController || abortController.signal.aborted) {
          return;
        }
        u(m);
      } catch (error) {
        if (o.current !== abortController || abortController.signal.aborted) {
          return;
        }
        l(true);
        M(
          error instanceof HttpError &&
            error.status === 404 &&
            saidByPanel(error),
        );
      } finally {
        if (o.current === abortController) {
          f(false);
          o.current = null;
        }
      }
    },
    [h],
  );
  useEffect(() => {
    let a = true;
    queueMicrotask(() => {
      if (a) {
        setRangeInUrl(r);
      }
    });
    return () => {
      a = false;
    };
  }, [r, search]);
  useEffect(() => {
    if (!s || normalizeRange(s.range) !== r) {
      g(r);
    } else {
      // 上一次切换还没加载完或失败了，又切回来：数据还在，直接恢复
      f(false);
      l(false);
    }
    return () => {
      o.current?.abort();
      o.current = null;
    };
  }, [r, g]);
  const C = (a) => {
    if (a === r) {
      if (i) {
        g(a);
      }
    } else {
      setRangeInUrl(a);
    }
  };
  const onKeyDown = (a) => {
    if (a.key !== "ArrowLeft" && a.key !== "ArrowRight") {
      return;
    }
    a.preventDefault();
    const n = SERVICE_RANGES.indexOf(r);
    const d =
      SERVICE_RANGES[
        (n + (a.key === "ArrowRight" ? 1 : -1) + SERVICE_RANGES.length) %
          SERVICE_RANGES.length
      ];
    a.currentTarget.parentElement
      ?.querySelector(`[data-range="${d}"]`)
      ?.focus();
    C(d);
  };
  let w;
  if (!s) {
    w = i ? (
      H ? (
        <ServiceState
          boot={serviceStatus}
          kind="empty"
          heading="h1"
          title="服务不存在或未公开"
          message="返回服务状态页查看公开服务"
        />
      ) : (
        <ServiceState
          boot={serviceStatus}
          kind="error"
          heading="h1"
          title="服务详情加载失败"
          message={null}
          onRetry={() => void g(r)}
        />
      )
    ) : (
      <SkelFill>
        <ServiceDetailSkeleton />
      </SkelFill>
    );
  } else {
    const a = s.service ?? {};
    const n = normalizeOverall(a.state);
    const d = s.summary ?? {};
    const incidents = Array.isArray(s.incidents) ? s.incidents : [];
    const history = Array.isArray(s.history) ? s.history : [];
    const range = normalizeRange(s.range ?? r);
    const B = countNotableIncidents(s, range, Date.now() / 1000);
    w = (
      <div className="service-status-detail-page" data-detail-view="ready">
        <section
          className={`service-status-panel${surfaceClass(serviceStatus)}`}
          data-status={n}
          aria-busy={v}
        >
          <header className="service-status-detail-head">
            <div>
              <h1 data-detail-name>
                <span className="service-status-dot" aria-hidden="true" />
                {textOr(a.name, "服务详情")}
              </h1>
              <p data-detail-description>
                {textOr(a.description, "HTTP 服务可用性监控")}
                {" · "}
                <span data-detail-status-text>
                  {textOr(a.state_label, OVERALL_STATUS[n].label)}
                </span>
              </p>
            </div>
            <nav
              className="ds-segmented service-status-range"
              data-size="sm"
              role="tablist"
              aria-label="时间范围"
              data-range-tabs
            >
              {SERVICE_RANGES.map((p) => (
                <button
                  type="button"
                  data-range={p}
                  role="tab"
                  aria-selected={p === r}
                  tabIndex={p === r ? 0 : -1}
                  onClick={() => C(p)}
                  onKeyDown={onKeyDown}
                  key={p}
                >
                  {RANGE_LABELS[p]}
                </button>
              ))}
            </nav>
          </header>
          <div
            className="service-status-detail-summary"
            aria-label="所选时间范围摘要"
          >
            <div>
              <span>{`近 ${RANGE_LABELS[range]}可用率`}</span>
              <strong data-detail-availability>
                {formatAvailability(d.availability)}
              </strong>
            </div>
            <div>
              <span>平均响应</span>
              <strong data-detail-latency>
                {formatLatency(d.avg_latency_ms)}
              </strong>
            </div>
            <div>
              <span>故障次数</span>
              <strong data-detail-faults>
                {d.availability == null && !B ? "--" : `${B} 次`}
              </strong>
            </div>
          </div>
          {i && (
            <p
              className="service-status-range-note"
              role="status"
              data-detail-range-copy
            >
              {RANGE_LABELS[r]}数据加载失败，
              <button
                type="button"
                className="text-link"
                onClick={() => void g(r)}
              >
                重试
              </button>
            </p>
          )}
          <HistoryChart data={s} range={range} loading={v} />
          <footer className="service-status-foot service-status-foot--end">
            <QualityLegend />
          </footer>
        </section>
        <section
          className={`service-status-panel${surfaceClass(serviceStatus)}`}
          aria-labelledby="service-latency-title"
        >
          <div className="service-status-panel__head">
            <h2 id="service-latency-title">平均响应时间</h2>
            <p>只统计成功完成的探测</p>
          </div>
          <LatencyChart history={history} range={range} />
        </section>
        <section
          className={`service-status-panel${surfaceClass(serviceStatus)}`}
          data-detail-incidents-section
          aria-labelledby="service-incidents-title"
        >
          <div className="service-status-panel__head">
            <h2 id="service-incidents-title">事件历史</h2>
            <p>持续 5 分钟以上的故障</p>
          </div>
          <IncidentList incidents={incidents} noData={s.has_data === false} />
        </section>
      </div>
    );
  }
  return (
    <ServiceShell boot={serviceStatus} detail>
      <a className="service-status-back" href="/service-status">
        <Icon name="back" />
        <span>返回服务状态</span>
      </a>
      {w}
    </ServiceShell>
  );
}
