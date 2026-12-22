import "react";
import { usePageTitle } from "./app";
import { Icon } from "./Icon";
import "./runtime";
import "./http";
import "./format";
import "./traffic-libs";
export function NotFound() {
  usePageTitle("页面不存在");
  const t =
    history.length > 1 &&
    !!document.referrer &&
    (() => {
      try {
        return new URL(document.referrer).origin === location.origin;
      } catch {
        return false;
      }
    })();
  return (
    <section
      className="not-found-page flex flex-col items-center justify-center gap-4 text-center py-12"
      aria-labelledby="not-found-title"
    >
      <Icon name="map-pin-question" className="not-found-icon" tone="muted" />
      <p className="text-sm text-theme-secondary">页面不存在 · 404</p>
      <h1 id="not-found-title" className="text-2xl font-medium text-theme-main">
        页面不存在
      </h1>
      <p className="text-sm text-theme-secondary">
        地址可能已更改，或内容已移除
      </p>
      <nav
        className="flex flex-wrap justify-center gap-3 mt-2 text-sm"
        aria-label="错误页操作"
      >
        <a href="/" className="not-found-home rounded-lg px-4 py-2">
          返回首页
        </a>
        {t ? (
          <button
            type="button"
            onClick={() => history.back()}
            className="text-theme-secondary rounded-lg border border-theme-light px-4 py-2"
          >
            返回上一页
          </button>
        ) : null}
      </nav>
    </section>
  );
}
