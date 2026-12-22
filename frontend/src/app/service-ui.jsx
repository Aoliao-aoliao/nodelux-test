import { useState, Fragment, useEffect } from "react";
import { StateView } from "./State";
import { splitIncidents } from "./service-core";
import {
  formatServiceDay,
  formatDurationLong,
  formatTimeRange,
} from "./service-format";
import { tooltip } from "./ui-core";
function surfaceClass(s) {
  if (s.standalone) {
    return " surface-block";
  }
  return " glass-card";
}
export { surfaceClass };
function ServiceShell({ boot, children, detail, ariaLabel }) {
  const n = boot.standalone ? "standalone" : "site";
  return (
    <div
      className={`service-status-page service-status-page--${n}`}
      data-page-mode={n}
      {...(detail
        ? {
            "data-service-status-detail": "",
          }
        : {
            "data-service-status-page": "",
          })}
      data-web-ui="react"
    >
      {boot.standalone ? (
        <header className="service-status-header">
          <div className="service-status-wrap service-status-header__inner">
            <a
              className="service-status-brand"
              href="/service-status"
              aria-label={detail ? undefined : ariaLabel}
            >
              <span
                className="service-status-brand__logo"
                role="img"
                aria-hidden="true"
              />
              <span data-site-name>
                {boot.siteName || "Nodelux"}
                {" 服务状态"}
              </span>
            </a>
          </div>
        </header>
      ) : null}
      <div className="service-status-main">
        <div className="service-status-wrap">
          {children}
          {boot.standalone && !detail ? (
            <footer className="service-status-footer">
              <span>Powered by Nodelux</span>
              <span aria-hidden="true">·</span>
              <span>分布式服务可用性监控</span>
            </footer>
          ) : null}
        </div>
      </div>
    </div>
  );
}
export { ServiceShell };
function ServiceState({ boot, kind, title, message, onRetry, heading = "h2" }) {
  return (
    <section
      className={`service-status-state${surfaceClass(boot)}`}
      data-view-state={kind}
      aria-live={kind === "error" ? "assertive" : "polite"}
    >
      <StateView
        kind={kind}
        title={title}
        titleAs={heading}
        reason={message}
        onRetry={onRetry}
      />
    </section>
  );
}
export { ServiceState };
function QualityLegend() {
  return (
    <span className="service-status-legend" aria-label="历史状态图例">
      <span className="is-quality-stable">
        <i />
        正常
      </span>
      <span className="is-quality-degraded">
        <i />
        波动
      </span>
      <span className="is-quality-critical">
        <i />
        故障
      </span>
      <span className="is-quality-no-data">
        <i />
        无数据
      </span>
    </span>
  );
}
export { QualityLegend };
const INCIDENTS_PREVIEW = 10;
function IncidentItem({ incident, serviceName, href }) {
  const a = incident.status === "ongoing";
  const children = (
    <>
      <time className="service-status-event__date" data-incident-time>
        {formatServiceDay(incident.started_at)}
      </time>
      <span className="service-status-event__body">
        <strong
          data-incident-title
        >{`${serviceName ? `${serviceName} ` : "服务"}中断 ${formatDurationLong(incident.duration_seconds)}`}</strong>
        <span>{`${formatTimeRange(incident.started_at, incident.resolved_at)}，${a ? "尚未恢复" : incident.data_lost ? "之后没有检测数据" : "已自动恢复"}`}</span>
      </span>
      {a ? (
        <span className="service-status-event__badge" data-incident-status>
          故障中
        </span>
      ) : (
        <span />
      )}
    </>
  );
  if (href) {
    return (
      <a
        className="service-status-event"
        data-status={a ? "ongoing" : "resolved"}
        href={href}
      >
        {children}
      </a>
    );
  }
  return (
    <div
      className="service-status-event"
      data-status={a ? "ongoing" : "resolved"}
    >
      {children}
    </div>
  );
}
export { IncidentItem };
function IncidentList({ incidents, noData }) {
  const [t, r] = useState(false);
  const { notable, brief } = splitIncidents(incidents);
  const i = t ? notable : notable.slice(0, INCIDENTS_PREVIEW);
  return (
    <>
      <div className="service-status-events" data-detail-incidents>
        {notable.length ? (
          i.map((incident, u) => <IncidentItem incident={incident} key={u} />)
        ) : (
          <p className="service-status-events__empty">
            {noData ? "暂无检测数据" : "过去 90 天没有持续 5 分钟以上的故障"}
          </p>
        )}
        {brief > 0 && (
          <div className="service-status-event service-status-event--brief">
            <span />
            <span className="service-status-event__body">
              <strong>{`另有 ${brief} 次短暂波动`}</strong>
              <span>均在 5 分钟内自动恢复，不单独列出</span>
            </span>
            <span />
          </div>
        )}
      </div>
      {!t && notable.length > INCIDENTS_PREVIEW && (
        <button
          type="button"
          className="service-status-more"
          onClick={() => r(true)}
        >{`展开全部 ${notable.length} 起`}</button>
      )}
    </>
  );
}
export { IncidentList };
function useTooltipContents(s, t, r, a) {
  useEffect(() => {
    const n = Array.from(s.current?.querySelectorAll(t) ?? []);
    n.forEach((i, c) => {
      i.dataset.tooltip = "";
      tooltip.setContent(i, r(i, c));
    });
    return () =>
      n.forEach((i) => {
        tooltip.close(i);
        tooltip.clearContent(i);
        delete i.dataset.tooltip;
      });
  }, a);
}
export { useTooltipContents };
