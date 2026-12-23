import { useState, useRef, useEffect } from "react";
import { fetchJSON, describeRequestError, HttpError } from "./http";
import { usePageTitle, useBootstrap, useRouter, usePageData } from "./app";
import { Icon } from "./Icon";
import "./runtime";
import "./format";
import "./traffic-libs";
function PassphrasePage() {
  usePageTitle("访问验证");
  const { viewer } = useBootstrap();
  const { search } = useRouter();
  const [returnTo] = useState(
    () =>
      usePageData()?.returnTo ??
      new URLSearchParams(search).get("return") ??
      "/",
  );
  const [p, y] = useState("");
  const [a, v] = useState(false);
  const [i, o] = useState("");
  const [c, m] = useState(false);
  const l = useRef(null);
  useEffect(
    () => () => {
      l.current?.abort();
    },
    [],
  );
  async function onSubmit(t) {
    t.preventDefault();
    if (l.current) {
      return;
    }
    const passphrase = p.trim();
    if (!passphrase) {
      o("输入口令");
      return;
    }
    const abortController = new AbortController();
    l.current = abortController;
    m(true);
    o("");
    let u = false;
    try {
      const s = await fetchJSON("/api/site-access/validate-passphrase", {
        method: "POST",
        body: JSON.stringify({
          passphrase,
          returnTo,
        }),
        signal: abortController.signal,
      });
      if (abortController.signal.aborted) {
        return;
      }
      if (s.success) {
        const to = s.data?.returnTo || "/";
        // # 后面的（看的是哪个标签）服务器收不到，跳来这一页时由浏览器带着，回去时接上
        location.assign(to.includes("#") ? to : to + location.hash);
        u = true;
        return;
      }
      o(s.message || "口令错误");
    } catch (error) {
      if (abortController.signal.aborted) {
        return;
      }
      const h = describeRequestError(error, "验证口令", {
        overrides: {
          unknown: "未收到验证结果，请重试",
        },
      });
      o(
        error instanceof HttpError && h.kind === "rejected"
          ? error.message
          : h.message,
      );
    } finally {
      if (!abortController.signal.aborted && !u) {
        l.current = null;
        m(false);
      }
    }
  }
  return (
    <section
      className="passphrase-page flex items-center justify-center"
      aria-labelledby="passphrase-title"
    >
      <div className="passphrase-card glass-card w-full max-w-md p-6">
        <header className="mb-6 text-center">
          <Icon name="lock" className="passphrase-icon mb-4" tone="accent" />
          <h1
            id="passphrase-title"
            className="text-2xl font-medium text-theme-main"
          >
            访问验证
          </h1>
          <p className="text-sm text-theme-secondary">此站点需要口令才能访问</p>
        </header>
        <form className="space-y-4" onSubmit={onSubmit} aria-busy={c}>
          <div>
            <label
              htmlFor="passphrase"
              className="block text-sm text-theme-secondary mb-2"
            >
              访问口令
            </label>
            <div className="relative">
              <input
                id="passphrase"
                type={a ? "text" : "password"}
                placeholder="输入访问口令"
                autoComplete="current-password"
                className="passphrase-input w-full px-4 py-3 pr-12 rounded-lg text-base"
                value={p}
                onChange={(t) => y(t.target.value)}
                aria-invalid={!!i}
                aria-describedby={i ? "passphrase-error" : undefined}
              />
              <button
                type="button"
                className="passphrase-toggle absolute right-3 top-1/2 -translate-y-1/2 text-theme-secondary"
                aria-label={a ? "隐藏口令" : "显示口令"}
                data-tooltip={a ? "隐藏口令" : "显示口令"}
                aria-pressed={a}
                onClick={() => v((t) => !t)}
              >
                <Icon name={a ? "hide-password" : "show-password"} />
              </button>
            </div>
          </div>
          {i ? (
            <div
              id="passphrase-error"
              role="alert"
              className="passphrase-error p-3 rounded-lg text-sm"
            >
              {i}
            </div>
          ) : null}
          <button
            type="submit"
            disabled={c}
            className="passphrase-submit w-full rounded-lg px-4 py-3 text-sm font-medium"
          >
            {c ? "正在验证" : "验证"}
          </button>
        </form>
        {viewer.canLogin ? (
          <div className="mt-6 text-center">
            <a
              href="/login"
              className="passphrase-login text-sm text-theme-secondary"
            >
              管理员登录
            </a>
          </div>
        ) : null}
      </div>
    </section>
  );
}
export { PassphrasePage as default };
