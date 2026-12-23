import { useState, useRef, useEffect, Fragment, memo } from "react";
import {
  summarizeStatus,
  textOr,
  normalizeOverall,
  hasRepresentativeData,
} from "./service-core";
import {
  pendingPageData,
  fetchServiceStatus,
  useBootstrap,
  usePageTitle,
  ServiceStatusSkeleton,
  SkelFill,
  usePageData,
} from "./app";
import {
  OVERALL_STATUS,
  updatedAgo,
  formatAvailability,
  qualityTooltip,
  formatServiceDate,
  qualityClass,
} from "./service-format";
import {
  ServiceState,
  ServiceShell,
  IncidentItem,
  QualityLegend,
  surfaceClass,
  useTooltipContents,
} from "./service-ui";
import "./runtime";
import { describeRequestError } from "./http";
import "./format";
import "./traffic-libs";
function useServiceStatus(t) {
  const [data, n] = useState(t);
  const [error, a] = useState(null);
  const [stale, r] = useState(false);
  const o = useRef(() => {});
  useEffect(() => {
    let m = false;
    let d = null;
    let l;
    let v = t ? null : pendingPageData();
    const h = async () => {
      if (m || document.hidden || d) {
        return;
      }
      clearTimeout(l);
      const abortController = new AbortController();
      d = abortController;
      const N = v;
      v = null;
      try {
        const _ = await (N
          ? N.catch(() => fetchServiceStatus(abortController.signal))
          : fetchServiceStatus(abortController.signal));
        if (m || abortController.signal.aborted) {
          return;
        }
        n(_);
        a(null);
        r(false);
      } catch (err) {
        if (m || abortController.signal.aborted) {
          return;
        }
        a(
          describeRequestError(err, "读取服务状态", {
            read: true,
            object: "服务状态",
          }).message || "",
        );
        r(true);
      } finally {
        if (d === abortController) {
          d = null;
          if (!m && !document.hidden) {
            l = setTimeout(h, 60000);
          }
        }
      }
    };
    const b = () => {
      clearTimeout(l);
      if (document.hidden) {
        d?.abort();
        d = null;
      } else {
        h();
      }
    };
    o.current = () => void h();
    if (t) {
      if (!document.hidden) {
        l = setTimeout(h, 60000);
      }
    } else {
      h();
    }
    document.addEventListener("visibilitychange", b);
    return () => {
      m = true;
      clearTimeout(l);
      d?.abort();
      document.removeEventListener("visibilitychange", b);
      o.current = () => {};
    };
  }, [t]);
  return {
    data,
    error,
    stale,
    reload: () => o.current(),
  };
}
const ServiceTimeline = memo(function ({ history, label }) {
  const ref = useRef(null);
  const a = history.slice(-90);
  useTooltipContents(
    ref,
    ".service-status-timeline__segment",
    (c, r) => qualityTooltip(a[r], formatServiceDate(a[r].start_at)),
    [history],
  );
  return (
    <span
      className="service-status-timeline"
      data-service-timeline
      aria-label={label}
      ref={ref}
    >
      {a.map((c, r) => (
        <span
          className={`service-status-timeline__segment ${qualityClass(c)}`}
          data-status={normalizeOverall(c.state)}
          aria-hidden="true"
          key={r}
        />
      ))}
    </span>
  );
});
function ServiceCard({ service }) {
  const s = normalizeOverall(service.state);
  const n = hasRepresentativeData(service.coverage_90d);
  const i = textOr(service.state_label, OVERALL_STATUS[s].label);
  const a = textOr(service.name, "未命名服务");
  return (
    <a
      className="service-status-service"
      data-status={s}
      href={`/service-status/services/${encodeURIComponent(textOr(service.public_key))}`}
      aria-label={`${a}，${i}，90 天可用率 ${n ? formatAvailability(service.availability_90d) : "数据积累中"}，查看详情`}
    >
      <span className="service-status-service__identity">
        <span className="service-status-service__name">
          <span
            className="service-status-dot service-status-dot--sm"
            aria-hidden="true"
            data-tooltip={s === "operational" ? i : undefined}
          />
          <strong data-service-name>{a}</strong>
          {s !== "operational" && (
            <span
              className="service-status-service__state"
              data-service-status-text
            >
              {i}
            </span>
          )}
        </span>
        <span className="service-status-service__desc" data-service-description>
          {textOr(service.description, "HTTP 服务可用性监控")}
        </span>
      </span>
      <ServiceTimeline
        history={Array.isArray(service.history) ? service.history : []}
        label={`过去 90 天可用率 ${formatAvailability(service.availability_90d)}`}
      />
      <span className="service-status-service__uptime" data-service-uptime>
        {n ? formatAvailability(service.availability_90d) : "--"}
      </span>
    </a>
  );
}
const serviceHref = (public_key, s) =>
  `/service-status/services/${encodeURIComponent(textOr(public_key))}${s ? `?range=${s}` : ""}`;
function intervalLabel(interval_sec) {
  if (!interval_sec || interval_sec <= 0) {
    return "定时检查";
  }
  if (interval_sec % 60 === 0) {
    if (interval_sec === 60) {
      return "每分钟检查一次";
    }
    return `每 ${interval_sec / 60} 分钟检查一次`;
  }
  return `每 ${interval_sec} 秒检查一次`;
}
function ServiceStatusContent({ boot, data, stale }) {
  const { services, state, rep, current, recent, more } = summarizeStatus(data);
  const d = data.overall ?? {};
  return (
    <div className="service-status-content" data-view-state="ready">
      <section
        className={`service-status-panel${surfaceClass(boot)}`}
        data-overall-banner
        data-status={state}
        aria-labelledby="service-status-overall-title"
      >
        <header className="service-status-hero" aria-live="polite">
          <div className="service-status-hero__main">
            <h2 id="service-status-overall-title" data-overall-title>
              <span className="service-status-dot" aria-hidden="true" />
              {textOr(d.title, OVERALL_STATUS[state].label)}
            </h2>
            <p data-overall-message>
              <span data-service-count>{services.length}</span>
              {" 项公开服务 · "}
              <time data-generated-at>
                {stale
                  ? "服务状态更新失败，显示上次结果"
                  : updatedAgo(data.generated_at)}
              </time>
              {" · "}
              {intervalLabel(data.interval_sec)}
            </p>
          </div>
          <div className="service-status-hero__uptime">
            <strong data-overall-uptime>
              {rep ? formatAvailability(data.summary?.availability_90d) : "--"}
            </strong>
            <span data-overall-period>
              {rep ? "过去 90 天可用率" : "历史数据积累中"}
            </span>
          </div>
        </header>
        {current && (
          <div
            className="service-status-events service-status-events--current"
            data-current-incident
          >
            <IncidentItem
              incident={current}
              serviceName={textOr(current.service_name)}
              href={
                current.public_key ? serviceHref(current.public_key) : undefined
              }
            />
          </div>
        )}
        <div className="service-status-services" data-services-list>
          {services.map((service, v) => (
            <ServiceCard
              service={service}
              key={textOr(service.public_key) || v}
            />
          ))}
        </div>
        <footer className="service-status-foot">
          <QualityLegend />
          <span className="service-status-scale" aria-hidden="true">
            <span className="service-status-scale__wide">
              <span>90 天前</span>
              <span>今天</span>
            </span>
            <span className="service-status-scale__narrow">
              <span>30 天前</span>
              <span>今天</span>
            </span>
          </span>
        </footer>
      </section>
      <section
        className={`service-status-panel${surfaceClass(boot)}`}
        data-recent-incidents
        aria-labelledby="service-status-recent-title"
      >
        <div className="service-status-panel__head">
          <h2 id="service-status-recent-title">最近事件</h2>
          <p>过去 30 天持续 5 分钟以上的故障</p>
        </div>
        <div className="service-status-events">
          {recent.length ? (
            recent.map((incident, v) => (
              <IncidentItem
                incident={incident}
                serviceName={textOr(incident.service_name)}
                href={
                  incident.public_key
                    ? serviceHref(incident.public_key, "90d")
                    : undefined
                }
                key={v}
              />
            ))
          ) : (
            <p className="service-status-events__empty">
              {services.every((m) => m.availability_90d == null)
                ? "暂无检测数据"
                : `过去 30 天没有${current ? "其他" : ""}持续 5 分钟以上的故障`}
            </p>
          )}
        </div>
        {more > 0 && (
          <p className="service-status-events__more">{`另有 ${more} 起，点开各服务查看`}</p>
        )}
      </section>
    </div>
  );
}
export function ServiceStatusPage() {
  const { serviceStatus } = useBootstrap();
  usePageTitle("服务状态", serviceStatus.siteName);
  const [s] = useState(() => usePageData());
  const { data, error, stale, reload } = useServiceStatus(s);
  const ariaLabel = `${serviceStatus.siteName || "Nodelux"} 服务状态首页`;
  let o;
  if (data) {
    o =
      Array.isArray(data.services) && data.services.length ? (
        <ServiceStatusContent boot={serviceStatus} data={data} stale={stale} />
      ) : (
        <ServiceState
          boot={serviceStatus}
          kind="empty"
          title="暂无公开服务"
          message={
            <>
              管理员尚未公开 HTTP 监控目标。
              {stale ? (
                <>
                  <br />
                  服务状态更新失败，显示上次结果。
                </>
              ) : null}
            </>
          }
          onRetry={stale ? () => reload() : undefined}
        />
      );
  } else if (error !== null) {
    o = (
      <ServiceState
        boot={serviceStatus}
        kind="error"
        title="服务状态加载失败"
        message={error}
        onRetry={() => reload()}
      />
    );
  } else {
    o = (
      <SkelFill>
        <ServiceStatusSkeleton />
      </SkelFill>
    );
  }
  return (
    <ServiceShell boot={serviceStatus} ariaLabel={ariaLabel}>
      <h1 className="sr-only">服务状态</h1>
      {o}
    </ServiceShell>
  );
}
