import {
  createContext,
  useContext,
  useEffect,
  memo,
  useState,
  useRef,
  Fragment,
  useId,
  useLayoutEffect,
  lazy,
  Suspense,
} from "react";
import { createRoot as c_1 } from "react-dom/client";
import {
  useTheme,
  THEME_MODES,
  themeStore,
  ColorPresetMenu,
  ThemeMenu,
  createLazyComponent,
  Preferences,
  prefKey,
  ErrorBoundary,
  startChunkReloadGuard,
  configureRuntime,
  LOGO_BLACK_URL,
  LOGO_WHITE_URL,
  initScrollbars,
} from "./runtime";
import { dateFormatter, setSpeedUnitBytes } from "./format";
import {
  readBootstrap,
  Dialog,
  readJsonScript,
  Toasts,
  TooltipLayer,
  toast,
} from "./ui-core";
import {
  fetchJSON,
  onNavDenied,
  setCsrfToken,
  getWsTicket,
  wsUrl,
} from "./http";
import { Icon } from "./Icon";
import { broadcastLogout } from "./auth-sync";
import { normalizeRange } from "./service-core";
import { BusinessTime, zoneNote } from "./business-time";
import "./traffic-libs";
import {
  SkelIcon,
  SkelLine,
  SkelBox,
  repeat,
  SkelPill,
  SkelPlot,
  SkelGrow,
  SkelTrack,
  HomeSkeleton,
} from "./skeleton";
import { availableWidth } from "./available-width";
const BootstrapContext = createContext(null);
function BootstrapProvider({ value, children }) {
  return (
    <BootstrapContext.Provider value={value}>
      {children}
    </BootstrapContext.Provider>
  );
}
function useBootstrap() {
  const e = useContext(BootstrapContext);
  if (!e) {
    throw new Error("启动配置未就绪");
  }
  return e;
}
async function loadBootstrap() {
  return readBootstrap() ?? (await fetchJSON("/api/public/bootstrap"));
}
function usePageTitle(e, n) {
  const { site } = useBootstrap();
  const a = n ?? site.name;
  useEffect(() => {
    document.title = e ? `${e} - ${a}` : a;
  }, [e, a]);
}
function NotPublicPage({ canLogin }) {
  usePageTitle("此页面未公开");
  return (
    <section
      className="not-found-page flex flex-col items-center justify-center gap-4 text-center py-12"
      aria-labelledby="navigation-denied-title"
    >
      <Icon name="lock" className="not-found-icon" tone="muted" />
      <h1
        id="navigation-denied-title"
        className="text-2xl font-medium text-theme-main"
      >
        此页面未公开
      </h1>
      <p className="text-sm text-theme-secondary">
        {canLogin
          ? "站点管理员未向访客开放此页面，登录后查看"
          : "站点管理员未向访客开放此页面"}
      </p>
      <nav
        className="flex flex-wrap justify-center gap-3 mt-2 text-sm"
        aria-label="访问受限操作"
      >
        <a href="/" className="not-found-home rounded-lg px-4 py-2">
          返回首页
        </a>
        {canLogin && (
          <a
            href="/login"
            className="text-theme-secondary rounded-lg border border-theme-light px-4 py-2"
          >
            登录后查看
          </a>
        )}
      </nav>
    </section>
  );
}
const ICON_CHUNKS = {
  a: () => import("./icons/a"),
  b: () => import("./icons/b"),
  c: () => import("./icons/c"),
  d: () => import("./icons/d"),
  e: () => import("./icons/e"),
  f: () => import("./icons/f"),
  g: () => import("./icons/g"),
  h: () => import("./icons/h"),
  i: () => import("./icons/i"),
  j: () => import("./icons/j"),
  k: () => import("./icons/k"),
  l: () => import("./icons/l"),
  m: () => import("./icons/m"),
  n: () => import("./icons/n"),
  o: () => import("./icons/o"),
  p: () => import("./icons/p"),
  q: () => import("./icons/q"),
  r: () => import("./icons/r"),
  s: () => import("./icons/s"),
  t: () => import("./icons/t"),
  u: () => import("./icons/u"),
  v: () => import("./icons/v"),
  w: () => import("./icons/w"),
  x: () => import("./icons/x"),
  y: () => import("./icons/y"),
  z: () => import("./icons/z"),
  0: () => import("./icons/0"),
};
const iconChunkPromises = new Map();
const iconChunks = new Map();
const ICON_ALIASES = {
  "3d-cube-sphere": "cube-3d-sphere",
  "3d-cube-sphere-off": "cube-3d-sphere-off",
};
function normalizeIconName(name) {
  if (typeof name !== "string") {
    return "";
  }
  const n = name
    .trim()
    .toLowerCase()
    .replace(/^ti\s*-/, "")
    .replace(/^ti\s+ti-/, "")
    .replace(/_/g, "-");
  return ICON_ALIASES[n] ?? n;
}
function iconChunkKey(e) {
  if (/^[a-z]/.test(e)) {
    return e[0];
  }
  return "0";
}
function loadIconChunk(e) {
  let n = iconChunkPromises.get(e);
  if (!n) {
    const s = ICON_CHUNKS[e];
    n = s ? s().then((a) => a.default) : Promise.resolve({});
    n.then((a) => iconChunks.set(e, a)).catch(() =>
      iconChunkPromises.delete(e),
    );
    iconChunkPromises.set(e, n);
  }
  return n;
}
const TagIcon = memo(function ({ name, fallback = "tag", className }) {
  const r = normalizeIconName(name) || fallback;
  const o = iconChunkKey(r);
  const [, i] = useState(0);
  const c = iconChunks.get(o);
  useEffect(() => {
    if (iconChunks.has(o)) {
      return;
    }
    let m = true;
    loadIconChunk(o).then(() => m && i((h) => h + 1));
    return () => {
      m = false;
    };
  }, [o]);
  let u = c?.[r];
  if (c && !u && r !== fallback) {
    const m = iconChunks.get(iconChunkKey(fallback));
    u = m?.[fallback];
    if (!m) {
      loadIconChunk(iconChunkKey(fallback)).then(() => i((h) => h + 1));
    }
  }
  return (
    <svg
      className={className ? `ds-icon ${className}` : "ds-icon"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{
        __html: u ?? "",
      }}
    />
  );
});
const CHANGELOG_URL = "https://docs.cccw.xyz/changelog";
let updateCheck = null;
function checkUpdate() {
  updateCheck ??= fetchJSON("/api/version/check-update")
    .catch(() => null)
    .then((e) => {
      if (!e || !(e.latestStable || e.latestDev)) {
        updateCheck = null;
      }
      return e;
    });
  return updateCheck;
}
function VersionInfo({ version, admin }) {
  const [s, a] = useState(false);
  const [r, o] = useState(undefined);
  const i = useRef(null);
  useEffect(() => {
    if (!s) {
      return;
    }
    let u = true;
    o((l) => {
      if (l && (l.latestStable || l.latestDev)) {
        return l;
      }
    });
    checkUpdate().then((l) => u && o(l));
    const m = (l) => !i.current?.contains(l.target) && a(false);
    const h = (l) => {
      if (l.key === "Escape") {
        l.preventDefault();
        a(false);
      }
    };
    document.addEventListener("pointerdown", m);
    document.addEventListener("keydown", h);
    return () => {
      u = false;
      document.removeEventListener("pointerdown", m);
      document.removeEventListener("keydown", h);
    };
  }, [s]);
  if (!admin) {
    return (
      <span className="text-theme-secondary text-xs ml-2">v{version}</span>
    );
  }
  const c = !!r && !!(r.latestStable || r.latestDev);
  return (
    <span ref={i} className="ds-version ml-2">
      <button
        type="button"
        className="ds-version-trigger"
        aria-expanded={s}
        aria-haspopup="dialog"
        onClick={() => a(!s)}
      >
        v{version}
      </button>
      {s ? (
        <span
          className="ds-popover ds-version-pop"
          role="dialog"
          aria-label="版本信息"
        >
          <b className="ds-version-title">版本信息</b>
          <span className="ds-version-row">
            <span>当前版本</span>
            <span>v{r?.currentVersion || version}</span>
          </span>
          {r === undefined ? (
            <span className="ds-version-note">正在查询最新版本…</span>
          ) : c ? (
            <>
              <span className="ds-version-row">
                <span>最新稳定版</span>
                <span>{r.latestStable || "—"}</span>
              </span>
              <span className="ds-version-row">
                <span>最新开发版</span>
                <span>{r.latestDev || "—"}</span>
              </span>
            </>
          ) : (
            <span className="ds-version-note">
              获取最新版本失败：无法连接版本检查服务
            </span>
          )}
          <a
            className="ds-version-link"
            href={CHANGELOG_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            查看更新日志 ↗
          </a>
        </span>
      ) : null}
    </span>
  );
}
function SiteFooter() {
  const { site, viewer } = useBootstrap();
  const site_footer = site.footer;
  const zone = zoneNote();
  const zone_line = zone ? (
    <div className="mt-2 text-center text-xs text-theme-secondary">{zone}</div>
  ) : null;
  if (site_footer.showFooter === false) {
    return zone_line && <footer className="ds-footer">{zone_line}</footer>;
  }
  const a = site_footer.customLinks.filter((o) => o.text && o.url);
  const r = !!site_footer.customText || a.length > 0;
  return (
    <footer className="ds-footer">
      <div className="ds-page-frame">
        {site_footer.customText && (
          <div className="text-center text-xs text-theme-secondary">
            {site_footer.customText
              .split(
                `
`,
              )
              .map((o, i) => (
                <Fragment key={i}>
                  {i > 0 && <br />}
                  {o}
                </Fragment>
              ))}
          </div>
        )}
        {a.length > 0 && (
          <div
            className={`text-center text-sm text-theme-secondary${site_footer.customText ? " mt-2" : ""}`}
          >
            <div className="inline-flex flex-wrap justify-center items-center gap-x-4 gap-y-1">
              {a.map((o, i) => (
                <a
                  href={o.url}
                  className={
                    o.icon ? "inline-flex items-center gap-1" : undefined
                  }
                  {...(o.newWindow
                    ? {
                        target: "_blank",
                        rel: "noopener noreferrer",
                      }
                    : {})}
                  key={i}
                >
                  {o.icon && <TagIcon name={o.icon} className="text-sm" />}
                  {o.text}
                </a>
              ))}
            </div>
          </div>
        )}
        <div
          className={`text-center text-sm text-theme-secondary${r ? " mt-2" : ""}`}
        >
          <div className="inline-flex flex-wrap justify-center items-center gap-x-4 gap-y-1">
            <a href={site.url} className="font-medium">
              {site.name}
            </a>
            {site_footer.showNodeluxLink && (
              <a
                href={site_footer.nodeluxUrl || "https://www.cccw.xyz"}
                className="font-medium"
                target="_blank"
                rel="noopener noreferrer"
              >
                {site.name === "Nodelux" ? "官网" : "Nodelux"}
              </a>
            )}
            {site_footer.showGithub && site_footer.githubUrl && (
              <a
                href={site_footer.githubUrl}
                className="font-medium"
                target="_blank"
                rel="noopener noreferrer"
              >
                View on GitHub
              </a>
            )}
            {site_footer.showCredits && (
              <a
                href="https://t.me/caocong_bot"
                className="font-medium"
                target="_blank"
                rel="noopener noreferrer"
              >
                作者：草丛
              </a>
            )}
            {site_footer.showVersion && (
              <VersionInfo version={site.version} admin={viewer.admin} />
            )}
          </div>
        </div>
        {zone_line}
      </div>
    </footer>
  );
}
function NavItem({
  item,
  menu = false,
  current = false,
  onClick,
  measuring = false,
}) {
  const o =
    item.href === "/logout"
      ? () => {
          broadcastLogout("web-nav");
          onClick?.();
        }
      : onClick;
  return (
    <a
      href={item.href}
      className={menu ? "ds-menu-item" : "ds-nav-link ds-navigation-link"}
      aria-label={item.label}
      data-tooltip={measuring || menu ? undefined : item.label}
      aria-current={current ? "page" : undefined}
      target={item.newWindow ? "_blank" : undefined}
      rel={item.newWindow ? "noopener noreferrer" : undefined}
      onClick={o}
      tabIndex={measuring ? -1 : undefined}
    >
      {measuring ? (
        <Icon name="home" size="lg" />
      ) : item.kind === "link" ? (
        <TagIcon name={item.icon} className={menu ? "text-base" : "text-lg"} />
      ) : (
        <Icon name={item.icon} size={menu ? "base" : "lg"} />
      )}
      <span
        className={
          menu
            ? "truncate"
            : "hidden @3xl:inline-block text-xs @[40rem]:text-sm font-medium leading-none"
        }
      >
        {item.label}
      </span>
    </a>
  );
}
export { NavItem };
function NavMenu({
  id,
  label,
  icon,
  className = "relative",
  triggerClass = "ds-nav-link",
  menuClass = "",
  trigger,
  active,
  children,
}) {
  const [m, h] = useState(false);
  const l = useRef(null);
  const y = useRef(null);
  useEffect(() => {
    if (!m) {
      return;
    }
    const v = (N) => {
      if (!l.current?.contains(N.target)) {
        h(false);
      }
    };
    document.addEventListener("pointerdown", v);
    l.current?.querySelector(".ds-menu-item")?.focus();
    return () => document.removeEventListener("pointerdown", v);
  }, [m]);
  return (
    <div
      className={className}
      ref={l}
      onBlur={(v) => {
        if (v.relatedTarget && !v.currentTarget.contains(v.relatedTarget)) {
          h(false);
        }
      }}
      onKeyDown={(v) => {
        if (v.key === "Escape" && m) {
          v.preventDefault();
          h(false);
          y.current?.focus();
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(v.key)) {
          return;
        }
        v.preventDefault();
        if (!m) {
          h(true);
          return;
        }
        const N = Array.from(
          l.current?.querySelectorAll(".ds-menu-item") ?? [],
        );
        const ee = N.indexOf(document.activeElement);
        N[
          v.key === "Home"
            ? 0
            : v.key === "End"
              ? N.length - 1
              : (ee + (v.key === "ArrowDown" ? 1 : -1) + N.length) % N.length
        ]?.focus();
      }}
    >
      <button
        type="button"
        ref={y}
        className={triggerClass}
        aria-expanded={m}
        aria-haspopup="true"
        aria-controls={id}
        aria-label={label}
        data-tooltip={trigger ? undefined : label}
        data-active={active}
        onClick={() => h((v) => !v)}
      >
        {trigger ?? (
          <>
            <Icon name={icon} />
            <span>{label}</span>
          </>
        )}
      </button>
      {m && (
        <div id={id} className={`ds-menu ${menuClass}`} data-open="true">
          <div className="ds-menu-body">{children(() => h(false))}</div>
        </div>
      )}
    </div>
  );
}
const navEntry = (e, icon, label) => ({
  id: e,
  href: e,
  kind: "builtin",
  icon,
  label,
  newWindow: false,
});
function NavSheet({ items, page, onClose, returnFocus }) {
  const { site, viewer } = useBootstrap();
  const { state } = useTheme();
  const [c, u] = useState(false);
  const id = useId();
  const h = viewer.admin
    ? [
        navEntry("/admin", "settings", "后台"),
        navEntry("/logout", "logout", "退出"),
      ]
    : viewer.canLogin
      ? [navEntry("/login", "login", "登录")]
      : [];
  return (
    <Dialog
      title={site.name}
      variant="sheet"
      className="ds-nav-sheet"
      returnFocus={returnFocus}
      onClose={onClose}
      header={(id) => (
        <header
          className={`ds-nav-sheet-head${site.logoUrl ? "" : " ds-brand--default"}`}
        >
          <span className="ds-brand-logo" aria-hidden="true" />
          <h2 id={id} className="ds-nav-sheet-name">
            {site.name}
          </h2>
          <button
            type="button"
            className="ds-button"
            data-variant="ghost"
            data-shape="square"
            aria-label="关闭"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
      )}
    >
      <nav aria-labelledby={`${id}-pages`}>
        <p id={`${id}-pages`} className="ds-nav-sheet-label">
          页面
        </p>
        {items.map((l) => (
          <NavItem
            item={l}
            menu
            current={l.id === page}
            onClick={onClose}
            key={l.id}
          />
        ))}
      </nav>
      <section aria-labelledby={`${id}-look`}>
        <p id={`${id}-look`} className="ds-nav-sheet-label">
          外观
        </p>
        <div
          className="ds-segmented ds-nav-sheet-modes"
          role="group"
          aria-label="亮暗模式"
        >
          {THEME_MODES.map((l) => (
            <button
              type="button"
              aria-pressed={state.mode === l.mode}
              aria-label={l.label}
              onClick={() => themeStore.setMode(l.mode)}
              key={l.mode}
            >
              <Icon name={l.icon} />
              <span>{l.short}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ds-menu-item"
          aria-expanded={c}
          aria-controls={id}
          onClick={() => u((l) => !l)}
        >
          <Icon name="appearance" />
          <span className="flex-1">更多外观设置</span>
          <Icon name="expand" className={c ? "rotate-180" : undefined} />
        </button>
        {c && (
          <div id={id} className="ds-nav-sheet-extras">
            <ColorPresetMenu />
          </div>
        )}
      </section>
      {h.length > 0 && (
        <section aria-labelledby={`${id}-account`}>
          <p id={`${id}-account`} className="ds-nav-sheet-label">
            账户
          </p>
          {h.map((l) => (
            <NavItem item={l} menu onClick={onClose} key={l.id} />
          ))}
        </section>
      )}
    </Dialog>
  );
}
function NavLinks({ items, page }) {
  const [s, a] = useState(false);
  const r = useRef(null);
  return (
    <>
      <button
        ref={r}
        type="button"
        className="ds-nav-link ds-nav-compact"
        aria-label="菜单"
        aria-haspopup="dialog"
        aria-expanded={s}
        onClick={() => a(true)}
      >
        <Icon name="menu" size="lg" />
      </button>
      {s && (
        <NavSheet
          items={items}
          page={page}
          returnFocus={r.current}
          onClose={() => a(false)}
        />
      )}
    </>
  );
}
function fitItems(e, n, s) {
  if (e.reduce((acc, item) => acc + item, 0) <= n) {
    return e.length;
  }
  let a = s;
  let r = 0;
  for (const o of e) {
    if (a + o > n) {
      break;
    }
    a += o;
    r++;
  }
  return Math.max(1, r);
}
function brandFitLevel(e) {
  if (e(1)) {
    if (e(2)) {
      return 3;
    }
    return 2;
  }
  return 1;
}
function useBrandFit(name) {
  const n = useRef(null);
  useLayoutEffect(() => {
    const n_current = n.current;
    const a = n_current.closest(".ds-nav-layout") ?? n_current;
    let r = true;
    const o = () => {
      if (r) {
        if (
          getComputedStyle(n_current)
            .getPropertyValue("--ds-brand-fit")
            .trim() !== "1"
        ) {
          delete n_current.dataset.fit;
          return;
        }
        n_current.dataset.fit = String(
          brandFitLevel((c) => {
            n_current.dataset.fit = String(c);
            if (c < 3) {
              return n_current.scrollWidth > n_current.clientWidth + 1;
            }
            return n_current.scrollHeight > n_current.clientHeight + 1;
          }),
        );
      }
    };
    const i = new ResizeObserver(o);
    i.observe(a);
    o();
    document.fonts?.ready.then(o);
    return () => {
      r = false;
      i.disconnect();
    };
  }, [name]);
  return n;
}
function NavOverflow({ items, page }) {
  const s = useRef(null);
  const a = useRef(null);
  const r = useRef(null);
  const [o, i] = useState(1);
  useLayoutEffect(() => {
    const s_current = s.current;
    const a_current = a.current;
    const m = () => {
      const l = Number.parseFloat(getComputedStyle(a_current).columnGap) || 0;
      const y = Array.from(a_current.children).map(
        (N) => N.getBoundingClientRect().width + l,
      );
      const v = fitItems(
        y,
        s_current.clientWidth + l,
        r.current.getBoundingClientRect().width + l,
      );
      i((N) => {
        if (N === v) {
          return N;
        }
        return v;
      });
    };
    const h = new ResizeObserver(m);
    h.observe(s_current);
    h.observe(a_current);
    h.observe(r.current);
    for (const l of a_current.children) {
      h.observe(l);
    }
    m();
    return () => h.disconnect();
  }, [items]);
  return (
    <div className="ds-navigation-overflow" ref={s}>
      <div className="ds-navigation-measure-clip" aria-hidden="true">
        <div className="ds-navigation-measure" ref={a} aria-hidden="true">
          {items.map((c) => (
            <NavItem item={c} measuring key={c.id} />
          ))}
        </div>
        <button
          ref={r}
          type="button"
          className="ds-nav-link ds-nav-more-trigger ds-navigation-more-measure"
          aria-hidden="true"
          tabIndex={-1}
        >
          <Icon name="menu" />
          <span>更多</span>
        </button>
      </div>
      {items.slice(0, o).map((c) => (
        <NavItem item={c} current={c.id === page} key={c.id} />
      ))}
      {o < items.length && (
        <NavMenu
          id="site-navigation-more"
          label="更多"
          icon="menu"
          triggerClass="ds-nav-link ds-nav-more-trigger"
          className="ds-navigation-more"
          menuClass="ds-navigation-more-menu"
        >
          {(c) =>
            items
              .slice(o)
              .map((u) => (
                <NavItem
                  item={u}
                  menu
                  current={u.id === page}
                  onClick={c}
                  key={u.id}
                />
              ))
          }
        </NavMenu>
      )}
    </div>
  );
}
function NavLink({ href, icon, label, menu = false, onClick }) {
  return (
    <NavItem
      item={{
        id: href,
        href,
        kind: "builtin",
        icon,
        label,
        newWindow: false,
      }}
      menu={menu}
      onClick={onClick}
    />
  );
}
function SiteNav({ page }) {
  const { site, viewer } = useBootstrap();
  const ref = useBrandFit(site.name);
  return (
    <>
      <nav className="ds-nav" data-scroll={site.nav.scroll}>
        <div className="ds-nav-bg" />
        <div className="@container relative ds-page-frame h-16">
          <div className="ds-nav-layout">
            <a
              href={site.navigation.logoHref}
              className={`flex items-center gap-1.5 min-w-0${site.logoUrl ? "" : " ds-brand--default"}`}
              aria-label={
                site.navigation.logoHref === "/" ? "返回首页" : "打开大屏"
              }
            >
              <span className="ds-brand-logo" role="img" aria-label="Logo" />
              <span ref={ref} className="ds-brand-text">
                {site.name}
              </span>
            </a>
            <NavOverflow items={site.navigation.items} page={page} />
            <div className="ds-nav-actions flex items-center flex-shrink-0">
              <ThemeMenu />
              {viewer.admin ? (
                <>
                  <span className="hidden @3xl:block w-px h-6 mx-1 @5xl:mx-2 bg-[var(--border-color)]" />
                  <NavLink href="/admin" icon="settings" label="后台" />
                  <NavLink href="/logout" icon="logout" label="退出" />
                </>
              ) : (
                viewer.canLogin && (
                  <NavLink href="/login" icon="login" label="登录" />
                )
              )}
            </div>
            <NavLinks items={site.navigation.items} page={page} />
          </div>
        </div>
      </nav>
      {site.nav.scroll === "fixed" && (
        <div className="ds-nav-spacer" aria-hidden="true" />
      )}
    </>
  );
}
const PWA_SNOOZE_KEY = "nodelux-pwa-snooze";
const PWA_SNOOZE_MS = 720 * 3600 * 1000;
function isIosSafari(userAgent, n) {
  if (
    !(
      /iPhone|iPad|iPod/.test(userAgent) ||
      (/Macintosh/.test(userAgent) && n > 1)
    ) ||
    !/Safari\//.test(userAgent)
  ) {
    return false;
  }
  return !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|MicroMessenger|QQ\/|Weibo|FBAN|FBAV|Instagram|Line\//.test(
    userAgent,
  );
}
function isSnoozed(e, n) {
  const s = Number(e);
  return Number.isFinite(s) && s > 0 && n - s < PWA_SNOOZE_MS;
}
const PWA_DELAY = 3000;
function shouldOfferInstall() {
  try {
    const e =
      matchMedia("(max-width: 767px)").matches &&
      matchMedia("(pointer: coarse)").matches;
    const n =
      matchMedia("(display-mode: standalone)").matches ||
      navigator.standalone === true;
    return (
      e && !n && !isSnoozed(localStorage.getItem(PWA_SNOOZE_KEY), Date.now())
    );
  } catch {
    return false;
  }
}
function snoozeInstall() {
  try {
    localStorage.setItem(PWA_SNOOZE_KEY, String(Date.now()));
  } catch {}
}
function InstallPrompt() {
  const { site } = useBootstrap();
  const [n, s] = useState(null);
  const [a, r] = useState(null);
  useEffect(() => {
    if (!shouldOfferInstall()) {
      return;
    }
    let c = 0;
    const u = (l) => {
      clearTimeout(c);
      c = window.setTimeout(() => s(l), PWA_DELAY);
    };
    const m = (l) => {
      l.preventDefault();
      r(l);
      u("prompt");
    };
    const h = () => {
      clearTimeout(c);
      s(null);
    };
    window.addEventListener("beforeinstallprompt", m);
    window.addEventListener("appinstalled", h);
    if (isIosSafari(navigator.userAgent, navigator.maxTouchPoints || 0)) {
      u("ios");
    }
    return () => {
      clearTimeout(c);
      window.removeEventListener("beforeinstallprompt", m);
      window.removeEventListener("appinstalled", h);
    };
  }, []);
  if (!n) {
    return null;
  }
  const o = () => {
    snoozeInstall();
    s(null);
  };
  const i = async () => {
    if (!a) {
      return o();
    }
    s(null);
    await a.prompt();
    const { outcome } = await a.userChoice;
    if (outcome !== "accepted") {
      snoozeInstall();
    }
    r(null);
  };
  return (
    <div className="ds-install" role="dialog" aria-label="添加到主屏幕">
      <div className="ds-install-top">
        <span className="ds-install-logo" aria-hidden="true" />
        <div>
          <b className="ds-install-title">
            {"添加 "}
            {site.name}
            {" 到主屏幕"}
          </b>
          {n === "ios" ? (
            <p>
              {"点击 Safari 底部的 "}
              <Icon name="share" className="ds-install-share" />
              {" 分享（没看到就先点 "}
              <Icon name="more" className="ds-install-share" />
              {"），选择「添加到主屏幕」，之后从桌面图标全屏打开"}
            </p>
          ) : (
            <p>之后从桌面图标全屏打开，无需输入网址</p>
          )}
        </div>
      </div>
      <div className="ds-install-actions">
        {n === "ios" ? (
          <button type="button" className="ds-install-primary" onClick={o}>
            关闭
          </button>
        ) : (
          <>
            <button type="button" onClick={o}>
              暂不添加
            </button>
            <button
              type="button"
              className="ds-install-primary"
              onClick={() => void i()}
            >
              添加
            </button>
          </>
        )}
      </div>
    </div>
  );
}
let pageDataCache;
const pageLoaders = new Map();
let loaderBootstrap = null;
const PREFETCH_TTL = 10000;
const prefetched = new Map();
const routeKey = (pathname, search) => pathname + search;
const currentKey = () => routeKey(location.pathname, location.search);
function readPageData() {
  if (pageDataCache === undefined) {
    pageDataCache =
      typeof document === "undefined" ? null : readJsonScript("ds-page-data");
  }
  return pageDataCache;
}
function freshPrefetch(e) {
  const n = prefetched.get(e);
  if (n && Date.now() - n.at > PREFETCH_TTL) {
    prefetched.delete(e);
    return null;
  }
  return n ?? null;
}
function usePageData() {
  if (typeof document === "undefined") {
    return null;
  }
  const e = readPageData();
  if (e && e.path === currentKey()) {
    return e.data;
  }
  const n = freshPrefetch(currentKey());
  if (n?.done && n.ok) {
    return n.data;
  }
  return null;
}
function pendingPageData() {
  const e = freshPrefetch(currentKey());
  if (e && !e.done) {
    return e.promise;
  }
  return null;
}
function setLoaderBootstrap(e) {
  loaderBootstrap = e;
}
function registerLoader(e, n) {
  pageLoaders.set(e, n);
}
function prefetchRoute(e, n) {
  const s = routeKey(n.pathname, n.search);
  const a = freshPrefetch(s);
  if (a) {
    return a.promise.catch(() => {});
  }
  const promise = loaderBootstrap
    ? pageLoaders.get(e.page)?.(e, n, loaderBootstrap)
    : null;
  if (!promise) {
    return null;
  }
  const o = {
    at: Date.now(),
    promise,
    done: false,
    ok: false,
    data: undefined,
  };
  promise.then(
    (data) =>
      Object.assign(o, {
        done: true,
        ok: true,
        data,
      }),
    () => {
      o.done = true;
      prefetched.delete(s);
    },
  );
  prefetched.set(s, o);
  return promise.catch(() => {});
}
let navigated = false;
function markNavigated() {
  pageDataCache = null;
  navigated = true;
}
function isFirstPage() {
  return !navigated;
}
function pageFromData() {
  const e = readPageData();
  if (e && e.path === currentKey() && typeof e.page === "string") {
    return e.page;
  }
  return null;
}
function isShareLink(e, n) {
  return e.page === "stat" && !!n.searchParams.get("share_token")?.trim();
}
function chunkPage(e) {
  switch (e) {
    case "not-found":
      return null;
    case "service-detail":
      return "service-status";
    default:
      return e;
  }
}
function decodeSid(e) {
  try {
    const n = decodeURIComponent(e);
    if (n && !n.includes("/")) {
      return n;
    }
    return null;
  } catch {
    return null;
  }
}
function matchRoute(e) {
  const n = e.length > 1 ? e.replace(/\/+$/, "") : e;
  if (n === "/") {
    return {
      page: "home",
    };
  }
  if (n === "/access/passphrase") {
    return {
      page: "passphrase",
    };
  }
  let s;
  s = /^\/service-status\/services\/([^/]+)$/.exec(n);
  if (s) {
    return {
      page: "service-detail",
      key: decodeURIComponent(s[1]),
    };
  }
  s = /^\/stats\/([^/]+)$/.exec(n);
  if (s) {
    const sid = decodeSid(s[1]);
    if (sid) {
      return {
        page: "stat",
        sid,
      };
    }
    return null;
  }
  return null;
}
export { matchRoute };
function simpleRoute(e) {
  switch (e) {
    case "home":
    case "login":
    case "passphrase":
    case "service-status":
    case "network-quality":
      return {
        page: e,
      };
    default:
      return null;
  }
}
let routeEnabled = () => false;
let onRouteChange = null;
const chunkLoaders = new Map();
const NAV_WAIT_MS = 250;
const HOVER_DELAY = 80;
function preloadRoute(route, n) {
  return Promise.all([
    Promise.resolve(chunkLoaders.get(chunkPage(route.page) ?? "")?.()).catch(
      () => {},
    ),
    prefetchRoute(route, n),
  ]);
}
let navSeq = 0;
function goto(e, n, s) {
  const a = ++navSeq;
  const r = () => {
    if (a === navSeq) {
      onRouteChange?.(e, n);
    }
  };
  if (s) {
    return r();
  }
  let o;
  Promise.race([
    preloadRoute(e.route, new URL(location.href)),
    new Promise((resolve) => (o = setTimeout(resolve, NAV_WAIT_MS))),
  ]).then(() => {
    clearTimeout(o);
    r();
  });
}
function currentRoute() {
  const e = matchRoute(location.pathname);
  if (e && routeEnabled(e)) {
    return {
      pathname: location.pathname,
      search: location.search,
      route: e,
    };
  }
  return null;
}
function savedScroll() {
  const e = history.state?.dsScrollY;
  if (typeof e === "number") {
    return e;
  }
  return null;
}
function saveScroll() {
  history.replaceState(
    {
      ...(history.state ?? {}),
      dsScrollY: window.scrollY,
    },
    "",
  );
}
function navigate(e, { replace = false } = {}) {
  const s = new URL(e, location.href);
  const a = s.origin === location.origin ? matchRoute(s.pathname) : null;
  if (!a || !routeEnabled(a) || !onRouteChange || isShareLink(a, s)) {
    if (replace) {
      location.replace(s.href);
    } else {
      location.assign(s.href);
    }
    return;
  }
  const r = s.pathname === location.pathname;
  const o = replace && r;
  const i = s.pathname + s.search + s.hash;
  if (replace) {
    history.replaceState({}, "", i);
  } else {
    saveScroll();
    history.pushState({}, "", i);
  }
  goto(
    {
      pathname: s.pathname,
      search: s.search,
      route: a,
    },
    o ? window.scrollY : null,
    r,
  );
}
function registerChunk(e, n) {
  chunkLoaders.set(e, n);
}
function linkTarget(e) {
  if (
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey
  ) {
    return null;
  }
  const n = e.target?.closest?.("a[href]");
  if (
    !n ||
    n.hasAttribute("download") ||
    n.dataset.reload !== undefined ||
    (n.target && n.target !== "_self")
  ) {
    return null;
  }
  const s = new URL(n.href, location.href);
  if (
    s.origin !== location.origin ||
    (s.pathname === location.pathname && s.search === location.search && s.hash)
  ) {
    return null;
  }
  const a = matchRoute(s.pathname);
  if (a && routeEnabled(a) && !isShareLink(a, s)) {
    return {
      anchor: n,
      url: s,
      route: a,
    };
  }
  return null;
}
function onLinkClick(e) {
  const n = linkTarget(e);
  if (n) {
    e.preventDefault();
    navigate(n.url.pathname + n.url.search + n.url.hash);
  }
}
function hoverTarget(e) {
  const n = e.target?.closest?.("a[href]");
  if (
    !n ||
    n.hasAttribute("download") ||
    n.dataset.reload !== undefined ||
    (n.target && n.target !== "_self")
  ) {
    return null;
  }
  const s = new URL(n.href, location.href);
  const a = s.origin === location.origin ? matchRoute(s.pathname) : null;
  if (
    a &&
    routeEnabled(a) &&
    !isShareLink(a, s) &&
    s.pathname !== location.pathname
  ) {
    return {
      route: a,
      url: s,
      anchor: n,
    };
  }
  return null;
}
let hoverState = null;
function onLinkHover(e) {
  const n = hoverTarget(e);
  if (hoverState && hoverState.anchor !== n?.anchor) {
    clearTimeout(hoverState.timer);
    hoverState = null;
  }
  if (!(!n || hoverState)) {
    Promise.resolve(chunkLoaders.get(chunkPage(n.route.page) ?? "")?.()).catch(
      () => {},
    );
    hoverState = {
      anchor: n.anchor,
      timer: setTimeout(() => void prefetchRoute(n.route, n.url), HOVER_DELAY),
    };
  }
}
function onLinkPointerDown(e) {
  const n = hoverTarget(e);
  if (n) {
    if (e.pointerType === "touch") {
      Promise.resolve(
        chunkLoaders.get(chunkPage(n.route.page) ?? "")?.(),
      ).catch(() => {});
    } else {
      preloadRoute(n.route, n.url);
    }
  }
}
function restoreScroll(restoreY) {
  let n = false;
  const s = () => {
    n = true;
    r.disconnect();
    clearTimeout(o);
    for (const i of ["wheel", "touchstart", "keydown", "pointerdown"]) {
      window.removeEventListener(i, s, true);
    }
  };
  const a = () => {
    if (!n) {
      if (
        document.documentElement.scrollHeight - window.innerHeight >=
        restoreY - 1
      ) {
        window.scrollTo(0, restoreY);
        s();
      }
    }
  };
  const r = new ResizeObserver(a);
  r.observe(document.body);
  const o = setTimeout(() => {
    if (!n) {
      window.scrollTo(0, restoreY);
    }
    s();
  }, 2000);
  for (const i of ["wheel", "touchstart", "keydown", "pointerdown"]) {
    window.addEventListener(i, s, {
      capture: true,
      passive: true,
    });
  }
  a();
}
const RouterContext = createContext(null);
function useRouter() {
  const e = useContext(RouterContext);
  if (!e) {
    throw new Error("路由未就绪");
  }
  return e;
}
function RouterProvider({ pages, denied, children }) {
  const [a, r] = useState(() => {
    if (denied) {
      return {
        [denied.page]: {
          canLogin: denied.canLogin,
        },
      };
    }
    return {};
  });
  useEffect(
    () =>
      onNavDenied(({ path, canLogin }) => {
        const y = /^\/api\/network-quality\/nodes-overview(?:\?|$)/.test(path)
          ? "network-quality"
          : /^\/api\/service-status(?:[/?]|$)/.test(path)
            ? "service-status"
            : null;
        if (y) {
          r((v) => ({
            ...v,
            [y]: {
              canLogin,
            },
          }));
        }
      }),
    [],
  );
  const o = new Set(pages);
  routeEnabled = (h) => {
    const l = chunkPage(h.page);
    return l !== null && o.has(l);
  };
  const [i, c] = useState(() => {
    const h = simpleRoute(pageFromData());
    return {
      location: (h && routeEnabled(h)
        ? {
            pathname: location.pathname,
            search: location.search,
            route: h,
          }
        : currentRoute()) ?? {
        pathname: location.pathname,
        search: location.search,
        route: {
          page: "not-found",
        },
      },
      restoreY: savedScroll(),
    };
  });
  const u = useRef(true);
  const m = useRef(i.location.pathname);
  m.current = i.location.pathname;
  useEffect(() => {
    onRouteChange = (location, restoreY) => {
      markNavigated();
      c({
        location,
        restoreY,
      });
    };
    history.scrollRestoration = "manual";
    const h = () => {
      const l = currentRoute();
      if (!l) {
        // 还在同一页、只是参数变了（如关掉网络质量页的抽屉），页面自己处理
        if (location.pathname !== m.current) {
          location.reload();
        }
        return;
      }
      goto(l, savedScroll() ?? 0, l.pathname === m.current);
    };
    window.addEventListener("popstate", h);
    document.addEventListener("click", onLinkClick);
    document.addEventListener("pointerover", onLinkHover, {
      passive: true,
    });
    document.addEventListener("pointerdown", onLinkPointerDown, {
      passive: true,
    });
    document.addEventListener("focusin", onLinkHover);
    window.addEventListener("pagehide", saveScroll);
    return () => {
      onRouteChange = null;
      window.removeEventListener("popstate", h);
      document.removeEventListener("click", onLinkClick);
      document.removeEventListener("pointerover", onLinkHover);
      document.removeEventListener("pointerdown", onLinkPointerDown);
      document.removeEventListener("focusin", onLinkHover);
      window.removeEventListener("pagehide", saveScroll);
    };
  }, []);
  useLayoutEffect(() => {
    const u_current = u.current;
    u.current = false;
    if (i.restoreY !== null) {
      restoreScroll(i.restoreY);
      return;
    }
    if (u_current) {
      return;
    }
    const l = location.hash ? decodeURIComponent(location.hash.slice(1)) : "";
    const y = l ? document.getElementById(l) : null;
    if (y) {
      y.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  }, [i]);
  return (
    <RouterContext.Provider
      value={{
        ...i.location,
        denied: a[chunkPage(i.location.route.page) ?? ""],
      }}
    >
      {children}
    </RouterContext.Provider>
  );
}
async function fetchStatDetail(e, n) {
  const s = await fetchJSON(`/api/stats/${encodeURIComponent(e)}/detail`, {
    signal: n,
    cache: "no-store",
  });
  if (!s.success || s.data?.sid !== e) {
    throw new Error("加载失败");
  }
  return s.data;
}
async function fetchServiceData(e, n) {
  const s = await fetchJSON(e, {
    cache: "no-store",
    signal: n,
  });
  if (!s || s.success !== true || !s.data) {
    throw new Error(s?.message || "服务状态响应无效");
  }
  return s.data;
}
function fetchServiceStatus(e) {
  return fetchServiceData("/api/service-status", e);
}
function fetchServiceDetail(e, n, s) {
  return fetchServiceData(
    `/api/service-status/services/${encodeURIComponent(e)}?range=${encodeURIComponent(n)}`,
    s,
  );
}
// 访客能不能打开节点详情（后台可以关掉「访客查看节点详情」）
const nodeDetailOpen = (e) =>
  !!e.viewer?.admin || e.stat?.guestDetailEnabled !== false;
const ipInfoAllowed = (e) => {
  if (!nodeDetailOpen(e)) {
    return false;
  }
  if (e.stat?.tabs) {
    return e.stat.tabs.allowed.includes("ip-info");
  }
  return e.site.navigation.nodeInfoAllowed["ip-info"];
};
const NQ_OVERVIEW_API = "/api/network-quality/nodes-overview";
class RangeDeniedError extends Error {}
export { RangeDeniedError };
async function fetchNqOverview(e, n) {
  try {
    const payload = await fetchJSON(`${NQ_OVERVIEW_API}?${e}`, {
      cache: "no-store",
      signal: n,
    });
    if (!payload || payload.success !== true || !payload.data) {
      throw Object.assign(new Error(payload?.message || "网络质量数据无效"), {
        errorCode: payload?.errorCode,
        payload,
      });
    }
    return payload.data;
  } catch (error) {
    const a = error;
    throw a.status === 403 && a.payload?.error === "TIME_RANGE_EXCEEDED"
      ? new RangeDeniedError(a.payload.message || a.message)
      : error;
  }
}
const fetchNqBoard = (e, n) => fetchNqOverview(`view=board&timeRange=${e}`, n);
export { fetchNqBoard };
const fetchNqSlots = (e, n, s) =>
  fetchNqOverview(`view=slots&timeRange=${e}&end=${n}`, s);
export { fetchNqSlots };
const fetchNqBoardFor = (e, n, s, a, r) =>
  fetchNqOverview(
    `view=series&timeRange=${n}&sid=${encodeURIComponent(e)}${a === undefined ? "" : `&end=${a}`}${r ? `&fields=${r}` : ""}`,
    s,
  );
const fetchNqSlotsFor = (e, n, s, a, r) =>
  fetchNqOverview(
    `view=series&timeRange=${n}&sids=${encodeURIComponent(e.join(","))}&end=${s}`,
    a,
  );
async function fetchData(e, n) {
  const s = await fetchJSON(e, {
    cache: "no-store",
    signal: n,
  });
  if (!s || s.success !== true) {
    throw new Error(s?.message || "读取失败");
  }
  return s.data;
}
const serverApi = (e) => `/api/servers/${encodeURIComponent(e)}`;
const fetchIpInfo = (e, n) => fetchData(`${serverApi(e)}/ip-info`, n);
const fetchStreamingUnlock = (e, n) =>
  fetchData(`${serverApi(e)}/streaming-unlock`, n);
const fetchMtrBoard = (e, n = "", s) => {
  const a = n
    ? `?triggerType=schedule&targetKey=${encodeURIComponent(n)}`
    : "?triggerType=schedule";
  return fetchData(
    `/api/admin/v1/servers/${encodeURIComponent(e)}/mtr/snapshots/board${a}`,
    s,
  );
};
async function fetchProbeStatuses(e, n) {
  const s = await fetchJSON("/api/monitor/batch-network-summary", {
    method: "POST",
    body: JSON.stringify({
      serverIds: [e],
      selfStatusesOnly: true,
    }),
    headers: {
      "Content-Type": "application/json",
    },
    signal: n,
    cache: "no-store",
  });
  if (!s.success) {
    throw new Error(s.message || "当前探测状态加载失败");
  }
  return s.data[e]?.targetStatuses ?? [];
}
const fetchTcpingAlerts = (e, n, s, a) =>
  fetchData(
    `/api/admin/v1/notification/alert-events?sid=${encodeURIComponent(e)}&kind=tcping&from=${n}&to=${s}`,
    a,
  );
const fetchNearestMtr = (e, n, s, a) =>
  fetchData(
    `/api/admin/v1/servers/${encodeURIComponent(e)}/mtr/nearest?at=${n}${s ? `&targetId=${encodeURIComponent(s)}` : ""}`,
    a,
  );
const NQ_RANGES = ["1h", "6h", "24h", "7d", "30d"];
const NQ_SORTS = [
  "default",
  "latency-asc",
  "latency-desc",
  "name",
  "region",
  "problem-first",
];
export { NQ_SORTS };
const DEFAULT_NQ_RANGE = "24h";
export { DEFAULT_NQ_RANGE };
const NQ_TABS = ["net", "ip", "route"];
function readNqRange(search) {
  const n = new URLSearchParams(search).get("range");
  if (NQ_RANGES.includes(n)) {
    return n;
  }
  return null;
}
function readNqTab(e) {
  const n = new URLSearchParams(e).get("tab");
  if (NQ_TABS.includes(n)) {
    return n;
  }
  return null;
}
function setNqQuery(e, n) {
  if (location.pathname !== "/network-quality") {
    return;
  }
  const s = new URL(location.href);
  if (n === null) {
    s.searchParams.delete(e);
  } else {
    s.searchParams.set(e, n);
  }
  if (s.href !== location.href) {
    history.replaceState(history.state, "", s);
  }
}
function nqUrl(e, node, range, a) {
  const r = new URLSearchParams({
    node,
    range,
  });
  if (a !== "net") {
    r.set("tab", a);
  }
  return `${e}/network-quality?${r.toString()}`;
}
function lazyPage(load) {
  return createLazyComponent({
    load,
    extractComponent: (n) => n,
  });
}
const HomePageLazy = lazyPage(() =>
  import("./HomePage").then((e) => e.HomePageModule).then((e) => e.HomePage),
);
registerChunk("home", HomePageLazy.preload);
const LoginPageLazy = lazyPage(() =>
  import("./LoginPage").then((e) => e.default),
);
const StatPageLazy = lazyPage(() =>
  import("./StatPage").then((e) => e.default),
);
registerChunk("stat", StatPageLazy.preload);
const PassphrasePageLazy = lazyPage(() =>
  import("./PassphrasePage").then((e) => e.default),
);
registerChunk("passphrase", PassphrasePageLazy.preload);
const NotFoundLazy = lazyPage(() =>
  import("./NotFound").then((e) => e.NotFound),
);
const ServiceStatusLazy = lazyPage(() =>
  import("./ServiceStatusPage").then((e) => e.ServiceStatusPage),
);
const ServiceDetailLazy = lazyPage(() =>
  import("./ServiceDetailPage").then((e) => e.ServiceDetailPage),
);
registerChunk("service-status", () =>
  Promise.all([ServiceStatusLazy.preload(), ServiceDetailLazy.preload()]),
);
const NetworkQualityLazy = lazyPage(() =>
  import("./NetworkQualityPage").then((e) => e.NetworkQualityPage),
);
registerChunk("network-quality", NetworkQualityLazy.preload);
registerLoader("home", () =>
  (async () => {
    const { homeSdk } = await import("./home-sdk").then((n) => n.HomeSdkApi);
    return {
      homeSdk,
    };
  })()
    .then(({ homeSdk }) => homeSdk().nodes.refresh())
    .then((e) => {
      if (!e.data) {
        throw new Error("首页数据无效");
      }
      return e.data;
    }),
);
registerLoader("stat", (e) => {
  if (e.page === "stat") {
    return fetchStatDetail(e.sid);
  }
  return null;
});
registerLoader("service-status", () => fetchServiceStatus());
registerLoader("service-detail", (e, n) => {
  if (e.page === "service-detail") {
    return fetchServiceDetail(
      e.key,
      normalizeRange(n.searchParams.get("range")),
    );
  }
  return null;
});
const loadNqBoard = (range) =>
  fetchNqBoard(range).then(
    (board) => ({
      range,
      board,
      rangeDenied: null,
    }),
    (n) => {
      if (!(n instanceof RangeDeniedError)) {
        throw n;
      }
      if (range === DEFAULT_NQ_RANGE) {
        return {
          range,
          board: null,
          rangeDenied: n.message,
        };
      }
      return loadNqBoard(DEFAULT_NQ_RANGE);
    },
  );
registerLoader("network-quality", (e, n, s) => {
  return loadNqBoard(readNqRange(n.search) ?? DEFAULT_NQ_RANGE);
});
const hideSiteChrome = (e) => e.serviceStatus.standalone;
const PAGES = {
  home: {
    component: HomePageLazy,
  },
  login: {
    component: LoginPageLazy,
  },
  "service-status": {
    component: ServiceStatusLazy,
    hideSiteChrome,
    fullWidth: true,
  },
  "service-detail": {
    component: ServiceDetailLazy,
    hideSiteChrome,
    preserveOnSearch: true,
    fullWidth: true,
  },
  "network-quality": {
    component: NetworkQualityLazy,
    preserveOnSearch: true,
    wideFrame: true,
  },
  stat: {
    component: StatPageLazy,
    hideSiteChrome: () => true,
    fullWidth: true,
  },
  passphrase: {
    component: PassphrasePageLazy,
  },
  "not-found": {
    component: NotFoundLazy,
  },
};
function preloadPage(page) {
  const component = PAGES[page].component;
  if (component.preload) {
    return component.preload().catch(() => {});
  }
  return Promise.resolve();
}
function skeletonPage(page) {
  if (
    page === "home" ||
    page === "network-quality" ||
    page === "service-status"
  ) {
    return page;
  }
  if (page === "service-detail") {
    return "service-status";
  }
  return "other";
}
function SkelOverviewCard({ i }) {
  return (
    <SkelBox className="ds-skel-ovcard">
      <div className="ds-skel-flex">
        <SkelIcon />
        <SkelLine w="56px" />
        <SkelGrow />
        <SkelLine w="48px" />
      </div>
      <div className="ds-skel-ovcard-mid">
        <span>
          <SkelLine strong h="22px" w={["38%", "44%", "40%", "60%"][i]} />
          <SkelLine w="64%" />
          {i === 1 ? <SkelLine w="48%" /> : null}
        </span>
        {i === 3 ? null : <i className="ds-skel-ring" />}
      </div>
      <div className="ds-skel-ovcard-foot">
        <span>
          <SkelLine w="44px" />
          <SkelLine w="52px" />
        </span>
        <SkelTrack w={i === 3 ? "100%" : "72%"} />
      </div>
    </SkelBox>
  );
}
function SkelChartHead({ pills, className }) {
  return (
    <SkelBox className={`ds-skel-chart${className ? ` ${className}` : ""}`}>
      <div className="ds-skel-head">
        <SkelIcon w="20px" />
        <SkelLine w="72px" />
        <SkelGrow />
        {repeat(pills, (s) => (
          <SkelPill key={s} />
        ))}
      </div>
      <SkelPlot />
      <i className="ds-skel-chart-gap" />
    </SkelBox>
  );
}
function StatusSkeleton() {
  return (
    <>
      <SkelBox className="ds-skel-summary">
        <SkelIcon w="36px" />
        <span>
          <SkelLine strong w="168px" />
          <SkelLine w="240px" />
        </span>
      </SkelBox>
      <div className="ds-skel-ovcq">
        <div className="ds-skel-ov">
          {repeat(4, (i) => (
            <SkelOverviewCard i={i} key={i} />
          ))}
        </div>
      </div>
      <div className="ds-skel-paircq">
        <SkelBox className="ds-skel-chartbar">
          <SkelPill w="88px" h="28px" />
          <SkelLine w="140px" />
          <SkelGrow />
          <SkelPill w="216px" h="28px" />
        </SkelBox>
        <div className="ds-skel-pair">
          <SkelChartHead pills={4} />
          <SkelChartHead pills={4} />
        </div>
      </div>
      <SkelChartHead pills={5} className="ds-skel-chart--traffic" />
      <SkelBox className="ds-skel-devices">
        <div className="ds-skel-head ds-skel-head--plain">
          <SkelLine w="72px" />
          <SkelGrow />
          <SkelPill w="94px" h="24px" />
        </div>
        <div className="ds-skel-devices-in">
          {repeat(3, (e) => (
            <i key={e} />
          ))}
        </div>
      </SkelBox>
      <SkelBox className="ds-skel-disks">
        <div className="ds-skel-head ds-skel-head--plain">
          <SkelLine w="88px" />
          <SkelGrow />
          {repeat(4, (e) => (
            <SkelPill key={e} />
          ))}
        </div>
        <SkelPlot />
      </SkelBox>
    </>
  );
}
function IpSkeleton() {
  return (
    <>
      <SkelBox className="ds-skel-ip-head">
        <span>
          <SkelLine strong w="160px" />
          <SkelLine w="220px" />
        </span>
        <SkelGrow />
        <SkelPill w="64px" h="32px" />
        <SkelPill w="88px" h="32px" />
        <SkelPill w="64px" h="32px" />
      </SkelBox>
      <div className="ds-skel-ip">
        <SkelBox className="ds-skel-ip-identity">
          <div className="ds-skel-ip-map" />
          <span className="ds-skel-stack">
            <SkelLine strong w="70%" />
            <SkelLine w="50%" />
            <SkelLine w="60%" />
          </span>
        </SkelBox>
        <div className="ds-skel-ip-results">
          <SkelBox className="ds-skel-ip-metrics">
            {repeat(3, (e) => (
              <span className="ds-skel-stack" key={e}>
                <SkelLine w="56px" />
                <SkelLine strong h="22px" w="40%" />
              </span>
            ))}
          </SkelBox>
          <SkelBox className="ds-skel-ip-platforms">
            <div className="ds-skel-head ds-skel-head--plain">
              <SkelLine w="96px" />
            </div>
            <div className="ds-skel-ip-grid">
              {repeat(8, (e) => (
                <i key={e} />
              ))}
            </div>
          </SkelBox>
        </div>
      </div>
    </>
  );
}
function NqTabSkeleton() {
  return (
    <>
      <SkelBox className="ds-skel-nqt-range">
        {repeat(5, (e) => (
          <SkelPill w="56px" h="32px" key={e} />
        ))}
      </SkelBox>
      <div className="ds-skel-nqt-main">
        <SkelBox className="ds-skel-nqt-targets">
          <div className="ds-skel-head">
            <SkelLine w="64px" />
          </div>
          <div className="ds-skel-nqt-list">
            {repeat(5, (e) => (
              <i key={e} />
            ))}
          </div>
        </SkelBox>
        <SkelBox className="ds-skel-nqt-chart">
          <div className="ds-skel-head">
            <SkelLine w="88px" />
          </div>
          <SkelPlot />
        </SkelBox>
      </div>
    </>
  );
}
const TOOL_SKELETONS = {
  status: StatusSkeleton,
  "ip-info": IpSkeleton,
  "network-quality": NqTabSkeleton,
  tool: () => <SkelBox className="ds-skel-tool" />,
};
function TabSkeleton({ tab }) {
  const CN = TOOL_SKELETONS[tab];
  return (
    <div className="ds-skel-tab" data-tab={tab}>
      <CN />
    </div>
  );
}
function StatBarSkeleton({ tab }) {
  return (
    <>
      <div className="ds-skel-statbar">
        <div className="ds-skel-statbar-in">
          <span className="ds-skel-flex">
            <SkelIcon round w="28px" />
            <SkelLine w="56px" />
            <SkelLine w="120px" />
          </span>
          <span className="ds-skel-tabs">
            <i />
            <i />
            <i />
          </span>
          <span className="ds-skel-flex ds-skel-end">
            <SkelIcon round w="28px" />
            <SkelIcon round w="28px" />
          </span>
        </div>
      </div>
      <div className="ds-skel-stat">
        {tab ? (
          <TabSkeleton tab={tab} />
        ) : (
          Object.keys(TOOL_SKELETONS).map((tab_1) => (
            <TabSkeleton tab={tab_1} key={tab_1} />
          ))
        )}
      </div>
    </>
  );
}
function SkelNqRow() {
  return (
    <div className="ds-skel-nqrow">
      <span className="ds-skel-stack">
        <SkelLine w="70%" />
        <SkelLine w="36%" h="6px" />
      </span>
      <i className="ds-skel-blocks" />
      {repeat(6, (e) => (
        <span key={e}>
          <SkelLine w="52%" />
        </span>
      ))}
    </div>
  );
}
function NqPageSkeleton() {
  return (
    <>
      {repeat(14, (e) => (
        <SkelNqRow key={e} />
      ))}
    </>
  );
}
export { NqPageSkeleton };
function NqTopSkeleton() {
  return (
    <div className="ds-skel-nq">
      <SkelBox className="ds-skel-nqtop">
        <SkelIcon round w="10px" />
        <SkelLine w="64px" />
        <SkelIcon round w="28px" />
        <span className="ds-skel-nqbar">
          {repeat(30, (e) => (
            <i key={e} />
          ))}
        </span>
        <SkelLine w="64px" />
        <SkelGrow />
        <SkelLine w="180px" />
        <SkelGrow />
        <SkelPill w="250px" h="32px" />
        <SkelPill w="72px" h="32px" />
      </SkelBox>
      <SkelBox className="ds-skel-nqlist">
        <div className="ds-skel-nqtools">
          <SkelPill w="110px" h="32px" />
          <SkelPill w="86px" h="32px" />
          <SkelPill w="86px" h="32px" />
          <SkelGrow />
          <SkelLine w="320px" />
        </div>
        <div className="ds-skel-nqhead" />
        <NqPageSkeleton />
      </SkelBox>
    </div>
  );
}
function SkelServiceRow() {
  return (
    <div className="ds-skel-svc-row">
      <span className="ds-skel-stack">
        <SkelLine strong w="112px" />
        <SkelLine w="144px" h="6px" />
      </span>
      <i className="ds-skel-days" />
      <SkelLine strong w="48px" />
    </div>
  );
}
function ServiceStatusSkeleton() {
  return (
    <div className="ds-skel-svc-body">
      <SkelBox className="ds-skel-svc-panel">
        <header className="ds-skel-svc-hero">
          <span className="ds-skel-stack ds-skel-grow">
            <SkelLine strong w="160px" />
            <SkelLine w="220px" />
          </span>
          <span className="ds-skel-stack ds-skel-end">
            <SkelLine strong w="88px" h="16px" />
            <SkelLine w="64px" />
          </span>
        </header>
        {repeat(5, (e) => (
          <SkelServiceRow key={e} />
        ))}
        <footer className="ds-skel-svc-foot">
          <SkelLine w="200px" />
        </footer>
      </SkelBox>
      <SkelBox className="ds-skel-svc-recent">
        <div className="ds-skel-head">
          <SkelLine strong w="64px" />
        </div>
      </SkelBox>
    </div>
  );
}
function ServiceDetailSkeleton() {
  return (
    <div className="ds-skel-svc-body">
      <SkelPill w="119px" h="34px" />
      <SkelBox className="ds-skel-svcd-panel">
        <header className="ds-skel-svcd-head">
          <span className="ds-skel-stack">
            <SkelLine strong w="200px" h="14px" />
            <SkelLine w="160px" />
          </span>
          <SkelGrow />
          <SkelPill w="182px" h="34px" />
        </header>
        <div className="ds-skel-svcd-summary">
          {repeat(3, (e) => (
            <span className="ds-skel-stack" key={e}>
              <SkelLine w="56px" />
              <SkelLine strong w="72px" h="14px" />
            </span>
          ))}
        </div>
        <i className="ds-skel-days ds-skel-days--tall" />
      </SkelBox>
      <SkelBox className="ds-skel-svcd-chart">
        <div className="ds-skel-head">
          <SkelLine strong w="96px" />
        </div>
        <SkelPlot />
      </SkelBox>
    </div>
  );
}
function ServiceSkeletonA() {
  return (
    <div className="ds-skel-svc">
      <ServiceStatusSkeleton />
    </div>
  );
}
function ServiceSkeletonB() {
  return (
    <div className="ds-skel-svc">
      <ServiceDetailSkeleton />
    </div>
  );
}
function AuthSkeleton({ page }) {
  const n = page === "login";
  return (
    <div className="ds-skel-auth">
      <SkelBox className={`ds-skel-auth-card ds-skel-auth-card--${page}`}>
        <SkelIcon w="36px" />
        <SkelLine strong w="96px" h="14px" />
        <SkelLine w="72px" />
        <span className="ds-skel-auth-field">
          <SkelLine w="40px" />
          <SkelPill w="100%" h="50px" />
        </span>
        {n ? (
          <span className="ds-skel-auth-field">
            <SkelLine w="32px" />
            <SkelPill w="100%" h="50px" />
          </span>
        ) : null}
        {n ? <SkelLine w="140px" className="ds-skel-auth-check" /> : null}
        <SkelPill w="100%" h="44px" />
        {n ? (
          <>
            <SkelPill w="100%" h="36px" />
            <SkelLine w="60%" />
          </>
        ) : (
          <SkelLine w="72px" />
        )}
      </SkelBox>
    </div>
  );
}
function NavSkeleton() {
  return (
    <div className="ds-skel-nav">
      <div className="ds-skel-nav-in">
        <i className="ds-skel-line ds-skel-brand" />
        <span className="ds-skel-links">
          {repeat(4, (e) => (
            <i
              className={e === 1 || e === 2 ? "ds-skel-wide" : undefined}
              key={e}
            />
          ))}
        </span>
      </div>
    </div>
  );
}
const SKELETON_PAGES = new Set([
  "home",
  "network-quality",
  "service-status",
  "service-detail",
  "login",
  "passphrase",
]);
function PageSkeleton({ page, live, home, tab }) {
  return (
    <div
      className="ds-skel"
      data-page={page}
      data-live={live ? "" : undefined}
      aria-hidden="true"
    >
      {!live && SKELETON_PAGES.has(page) ? <NavSkeleton /> : null}
      {page === "home" ? <HomeSkeleton show={home} /> : null}
      {page === "stat" ? <StatBarSkeleton tab={tab} /> : null}
      {page === "network-quality" ? <NqTopSkeleton /> : null}
      {page === "service-status" ? <ServiceSkeletonA /> : null}
      {page === "service-detail" ? <ServiceSkeletonB /> : null}
      {page === "login" || page === "passphrase" ? (
        <AuthSkeleton page={page} />
      ) : null}
    </div>
  );
}
function SkelFill({ children, fill }) {
  return (
    <div
      className={fill ? "ds-skel ds-skel--fill" : "ds-skel"}
      data-live=""
      aria-hidden="true"
    >
      {children}
    </div>
  );
}
function SkelPlotFill() {
  return (
    <SkelFill fill>
      <SkelPlot className="ds-skel-plot--fill" />
    </SkelFill>
  );
}
const HOME_VIEW_KEY = Preferences.deviceDefinition("homeView").key;
const isViewName = (e) => e === "card" || e === "list";
function homeViewFor(e) {
  if (e.views) {
    if (
      typeof navigator !== "undefined" &&
      /Mobile|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    ) {
      return e.views.mobile;
    }
    return e.views.desktop;
  }
  return e.view;
}
function readHomeView(e) {
  try {
    const n = localStorage.getItem(HOME_VIEW_KEY);
    if (isViewName(n)) {
      return n;
    }
  } catch {}
  return e;
}
const HOME_NETWORK_KEY = Preferences.deviceDefinition("homeNetwork").key;
function readHomeNetwork(e) {
  try {
    const n = localStorage.getItem(HOME_NETWORK_KEY);
    if (n === "isp" || n === "aggregate") {
      return n;
    }
  } catch {}
  if (e === "isp") {
    return "isp";
  }
  return "aggregate";
}
const TOOLBAR_PANEL_KEY = prefKey("homeToolbarPanel").key;
function readToolbarPanel(e) {
  try {
    const n = JSON.parse(localStorage.getItem(TOOLBAR_PANEL_KEY) || "null");
    if (n === "group" || (n === "tag" && e)) {
      return n;
    }
  } catch {}
  return "sort";
}
const TOOLBAR_EXPANDED_KEY = "dashboard-toolbar-expanded";
function readToolbarExpanded() {
  try {
    const e = localStorage.getItem(TOOLBAR_EXPANDED_KEY);
    if (e !== null) {
      return !!JSON.parse(e);
    }
  } catch {}
  return availableWidth() >= 768;
}
const STAT_TABS = {
  status: {
    id: "status",
    label: "概况",
    icon: "activity",
  },
  "ip-info": {
    id: "ip-info",
    label: "IP 信息",
    icon: "network",
  },
  "network-quality": {
    id: "network-quality",
    label: "网络质量",
    icon: "network-quality",
  },
  terminal: {
    id: "terminal",
    label: "终端",
    icon: "terminal",
  },
  "mtr-monitor": {
    id: "mtr-monitor",
    label: "路由监控",
    mobileLabel: "路由",
    icon: "route",
  },
  "manual-diagnosis": {
    id: "manual-diagnosis",
    label: "手动诊断",
    mobileLabel: "诊断",
    icon: "diagnosis",
  },
};
function statTabs(e) {
  const n = (s) =>
    s.flatMap((a) => {
      if (STAT_TABS[a]) {
        return [STAT_TABS[a]];
      }
      return [];
    });
  return {
    visible: n(e.visible),
    tools: n(e.tools),
    panels: n([...e.allowed, ...e.tools]),
  };
}
function fitCount(e, n, s, a, r, o) {
  for (let i = e.length; i > 1; i--) {
    const c = e.slice(0, i);
    if (o || i < e.length) {
      c.push(a);
    }
    if (
      (r ? Math.max(...c) * c.length : c.reduce((acc, item) => acc + item, 0)) +
        s * (c.length - 1) <=
      n + 0.5
    ) {
      return i;
    }
  }
  return Math.min(1, e.length);
}
function tabFromHash(e, n) {
  const s = e.replace(/^#/, "").split("/")[0];
  if (s && n.includes(s)) {
    return s;
  }
  return null;
}
function readStatTab(e) {
  if (location.hash) {
    return tabFromHash(location.hash, e) ?? "status";
  }
  let n = null;
  try {
    n = sessionStorage.getItem(
      Preferences.deviceDefinition("nodeTab", {
        pathname: location.pathname,
      }).key,
    );
  } catch {}
  if (n && e.includes(n)) {
    return n;
  }
  return "status";
}
function saveStatTab(e) {
  history.replaceState(
    history.state,
    "",
    location.pathname +
      location.search +
      (e === "status"
        ? ""
        : e === "manual-diagnosis" &&
            /^#manual-diagnosis\/(tcping|iperf3)$/.test(location.hash)
          ? location.hash
          : `#${e}`),
  );
  try {
    sessionStorage.setItem(
      Preferences.deviceDefinition("nodeTab", {
        pathname: location.pathname,
      }).key,
      e,
    );
  } catch {}
}
function skeletonFor(route, n) {
  const s = n?.app?.denied;
  if (
    s &&
    (route?.page === s.page || (route?.page === "service-detail" && s.page === "service-status"))
  ) {
    return null;
  }
  switch (route?.page) {
    case "home":
    case "stat":
    case "network-quality":
    case "service-status":
    case "service-detail":
    case "login":
    case "passphrase":
      return route.page;
    default:
      return null;
  }
}
function homeSkeletonShape(e, n) {
  const view = readHomeView(e ? homeViewFor(e.home) : "card");
  const toolbarFlat = readToolbarExpanded();
  const networkIsp =
    readHomeNetwork(e?.preferences?.site?.["home.network"]) === "isp" &&
    !e?.app?.deniedPages?.includes("network-quality") &&
    (!e || e.home.fields.latency || e.home.fields.packetLoss);
  if (!e) {
    return {
      view,
      listStyle: "framed",
      nodes: true,
      network: true,
      asset: false,
      tags: true,
      map: true,
      mobileMap: true,
      globe: false,
      toolbarFlat,
      networkIsp,
    };
  }
  const { nodesEnabled, networkEnabled, assetPreview, region, listStyle } =
    e.home;
  return {
    view,
    listStyle,
    nodes: nodesEnabled,
    network: networkEnabled,
    asset: assetPreview.visible,
    tags: region.enabled,
    map: region.enabled && region.showGlobe,
    mobileMap: !region.hideMobileGlobe,
    globe: region.mapView === "3d",
    toolbarFlat,
    networkIsp,
    empty: !!n?.data && Object.keys(n.data).length === 0,
    admin: e.viewer?.admin === true,
  };
}
function statSkeletonTab(e) {
  const n = e
    ? readStatTab([...e.stat.tabs.allowed, ...e.stat.tabs.tools])
    : "status";
  if (n === "status" || n === "ip-info" || n === "network-quality") {
    return n;
  }
  return "tool";
}
const SKELETON_FLAGS = [
  "skel",
  "skelView",
  "skelListSplit",
  "skelTab",
  "skelNochrome",
  "skelNoCards",
  "skelNoNodes",
  "skelNoNetwork",
  "skelNoTags",
  "skelNoMap",
  "skelNoMobileMap",
  "skelGlobe",
  "skelToolbarFlat",
  "skelNetIsp",
];
function clearSkeletonFlags(documentElement) {
  for (const n of SKELETON_FLAGS) {
    delete documentElement.dataset[n];
  }
}
function CurrentPage() {
  const { route, pathname, search, denied } = useRouter();
  const { viewer } = useBootstrap();
  if (denied) {
    return <NotPublicPage canLogin={denied.canLogin && viewer.canLogin} />;
  }
  const o = PAGES[route.page];
  const CO_component = o.component;
  const resetKey = pathname + (o.preserveOnSearch ? "" : search);
  return (
    <ErrorBoundary name="页面" resetKey={resetKey}>
      <CO_component route={route} key={resetKey} />
    </ErrorBoundary>
  );
}
function BootSkeleton() {
  const e = useBootstrap();
  const n = useRouter();
  const s = n.denied ? null : skeletonFor(n.route, e);
  if (!s) {
    return null;
  }
  const a =
    s === "home"
      ? isFirstPage()
        ? readJsonScript("ds-snapshot")
        : usePageData()
      : null;
  return (
    <PageSkeleton
      page={s}
      live
      home={s === "home" ? homeSkeletonShape(e, a) : undefined}
      tab={s === "stat" ? statSkeletonTab(e) : undefined}
    />
  );
}
function AppShell() {
  const e = useBootstrap();
  const { route, denied } = useRouter();
  const r = PAGES[route.page];
  useLayoutEffect(() => clearSkeletonFlags(document.documentElement), []);
  const o = !denied && (r.hideSiteChrome?.(e) ?? false);
  return (
    <div
      className="ds-shell flex min-h-screen flex-col"
      data-frame={!denied && r.wideFrame ? "wide" : undefined}
    >
      {!o && <SiteNav page={skeletonPage(route.page)} />}
      {!o && <div className="ds-content-gap" aria-hidden="true" />}
      <main
        className={
          !denied && (o || r.fullWidth)
            ? "flex-grow w-full ds-main-full"
            : "flex-grow ds-page-frame py-6"
        }
      >
        <Suspense fallback={<BootSkeleton />}>
          <CurrentPage />
        </Suspense>
      </main>
      {!o && <SiteFooter />}
      <Toasts />
      <TooltipLayer />
      {route.page === "home" ? <InstallPrompt /> : null}
    </div>
  );
}
function App() {
  const { app } = useBootstrap();
  return (
    <RouterProvider pages={app.pages} denied={app.denied}>
      <AppShell />
    </RouterProvider>
  );
}
const STREAMING_PLUGIN = "streaming-unlock";
const VAULT_PLUGIN = "local-vault";
export { VAULT_PLUGIN };
function pluginEnabled(e, n) {
  return e.plugins?.[n] !== false;
}
function isPluginDisabledError(e) {
  const n = e;
  return (
    !!n &&
    n.status === 403 &&
    !!n.payload &&
    n.payload.code === "PLUGIN_DISABLED"
  );
}
let plugins;
const pluginListeners = new Set();
function initPlugins(e) {
  plugins = e.plugins
    ? {
        ...e.plugins,
      }
    : undefined;
}
function setPlugins(e) {
  if (!(!e || typeof e !== "object" || Array.isArray(e))) {
    plugins = {
      ...e,
    };
    pluginListeners.forEach((n) => n());
  }
}
function isPluginOn(e) {
  return plugins?.[e] !== false;
}
export { isPluginOn };
function onPluginsChange(e) {
  pluginListeners.add(e);
  return () => {
    pluginListeners.delete(e);
  };
}
export { onPluginsChange };
function readShowcaseHost() {
  const e = readJsonScript("ds-host");
  if (
    e &&
    e.v === 1 &&
    e.kind === "showcase" &&
    typeof e.ws === "string" &&
    e.ws.startsWith("/__shadow/")
  ) {
    return e;
  }
  return null;
}
function applyShowcase(e, n) {
  if (n) {
    return {
      ...e,
      viewer: {
        ...e.viewer,
        canLogin: false,
      },
      app: e.app.denied
        ? {
            ...e.app,
            denied: {
              ...e.app.denied,
              canLogin: false,
            },
          }
        : e.app,
    };
  }
  return e;
}
const STALE_NOTICE_MS = 30000;
function watchStatsHealth(statsChannel, n = toast) {
  let s;
  let a = null;
  let r = 0;
  const o = (c) =>
    dateFormatter({
      timeZone: BusinessTime.ZONE,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(c));
  const i = statsChannel.onStatus((c, u) => {
    r = u || r;
    if (c) {
      clearTimeout(s);
      s = undefined;
      if (a) {
        a();
        a = null;
        n("数据已恢复更新", "success");
      }
      return;
    }
    if (!(s || a)) {
      s = setTimeout(() => {
        s = undefined;
        a = n(
          `连接中断，数据暂停更新${r ? `（最后更新于 ${o(r)}）` : ""}，恢复后自动继续`,
          "warning",
          {
            sticky: true,
          },
        );
      }, STALE_NOTICE_MS);
    }
  });
  return () => {
    i();
    clearTimeout(s);
    a?.();
  };
}
const NULL_MARK = "\0null";
const STATS_WS_PATH = /^\/ws\/stats(?:\/([^/?#]+))?\/?(?:\?.*)?$/;
const RECONNECT_MS = 5000;
const MAX_RECONNECT_MS = 60000;
const CLOSE_RESTART = 1008;
const isPlainObject = (e) =>
  e !== null && typeof e === "object" && !Array.isArray(e);
const isSafeKey = (e) =>
  e !== "__proto__" && e !== "constructor" && e !== "prototype";
function decodeNulls(e) {
  if (e === NULL_MARK) {
    return null;
  }
  if (Array.isArray(e)) {
    return e.map(decodeNulls);
  }
  if (isPlainObject(e)) {
    const n = {};
    for (const s of Object.keys(e)) {
      if (isSafeKey(s)) {
        n[s] = decodeNulls(e[s]);
      }
    }
    return n;
  }
  return e;
}
function mergePatch(e, n) {
  const s = isPlainObject(e)
    ? {
        ...e,
      }
    : {};
  for (const a of Object.keys(n)) {
    if (!isSafeKey(a)) {
      continue;
    }
    const r = n[a];
    if (r === null) {
      delete s[a];
    } else if (isPlainObject(r)) {
      s[a] = mergePatch(s[a], r);
    } else {
      s[a] = decodeNulls(r);
    }
  }
  return s;
}
async function decodeFrame(data) {
  if (typeof data === "string") {
    return JSON.parse(data);
  }
  const n = new Uint8Array(data);
  if (n[0] !== 1) {
    return null;
  }
  const s = new Blob([n.subarray(1)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(s).text());
}
function createShadowStatsChannel(e, n = {}) {
  const s = n.WebSocket ?? WebSocket;
  const a =
    n.url ??
    ((f) =>
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${f}`);
  const r = typeof DecompressionStream === "function";
  const set = new Set();
  let i = null;
  let c = -1;
  let u = null;
  let m = true;
  let h = 0;
  let l;
  let y = Promise.resolve();
  let v = 0;
  const set_1 = new Set();
  class ee {
    constructor(g) {
      this.sid = g;
      this.readyState = 0;
      this.binaryType = "arraybuffer";
      this.onframe = null;
      this.onclose = null;
      this.onerror = null;
      this.onmessage = null;
    }
    send() {}
    close() {
      if (this.readyState !== 3) {
        this.readyState = 3;
        set.delete(this);
        if (!set.size) {
          clearTimeout(l);
          if (n.idleCloseMs === 0) {
            ke();
          } else {
            l = setTimeout(ke, n.idleCloseMs ?? RECONNECT_MS);
          }
        }
        setTimeout(
          () =>
            this.onclose?.({
              code: 1000,
            }),
          0,
        );
      }
    }
    drop(code) {
      if (this.readyState !== 3) {
        this.readyState = 3;
        set.delete(this);
        this.onclose?.({
          code,
        });
      }
    }
    emit() {
      if (this.readyState !== 1 || !u) {
        return;
      }
      const g = isPlainObject(u.nodes) ? u.nodes : {};
      const _ = {
        type: "stats",
        timestamp: Number(u.timestamp) || Math.floor(Date.now() / 1000),
        pushIntervalMs: Number(u.pushIntervalMs) || undefined,
      };
      if (this.sid) {
        if (!(this.sid in g)) {
          return;
        }
        _.node_id = this.sid;
        _.data = {
          [this.sid]: g[this.sid],
        };
      } else {
        _.data = g;
        _.totalServers = u.totalServers;
      }
      this.onframe?.(_, m);
    }
  }
  function ut() {
    if (i || Date.now() < h) {
      return;
    }
    const f = new s(a(e + (r ? "" : "?enc=json")));
    f.binaryType = "arraybuffer";
    i = f;
    f.onmessage = (g) => {
      y = y
        .then(() => decodeFrame(g.data))
        .then((_) => {
          if (i === f && _) {
            ht(_);
          }
        })
        .catch(() => {});
    };
    f.onerror = () => f.close();
    f.onclose = (g) => {
      if (i === f) {
        i = null;
        c = -1;
        if (g.code === 4010) {
          h = Date.now() + MAX_RECONNECT_MS;
        }
        for (const _ of [...set]) {
          _.drop(g.code === 4010 ? CLOSE_RESTART : g.code);
        }
      }
    };
  }
  function ke() {
    if (set.size || !i) {
      return;
    }
    const f = i;
    i = null;
    c = -1;
    f.onclose = null;
    f.close();
  }
  function ht(f) {
    if (f.type === "status") {
      m = f.online !== false;
      if (Number(f.lastUpdate) > 0) {
        v = Number(f.lastUpdate);
      }
      for (const g of set_1) {
        g(m, v);
      }
      if (!m) {
        for (const g of set) {
          g.emit();
        }
      }
      return;
    }
    if (f.type === "snapshot" && isPlainObject(f.data)) {
      u = f.data;
      c = Number(f.seq);
    } else if (f.type === "delta" && isPlainObject(f.patch)) {
      if (!u || f.base !== c) {
        return;
      }
      u = mergePatch(u, f.patch);
      c = Number(f.seq);
    } else {
      return;
    }
    if (Number(f.ts) > 0) {
      v = Number(f.ts);
    }
    for (const g of set) {
      g.emit();
    }
  }
  function mt(f) {
    const g = STATS_WS_PATH.exec(f);
    const _ = new ee(g && g[1] ? decodeURIComponent(g[1]) : null);
    clearTimeout(l);
    if (Date.now() < h) {
      setTimeout(() => _.drop(CLOSE_RESTART), 0);
      return _;
    }
    set.add(_);
    ut();
    setTimeout(() => {
      if (_.readyState === 0) {
        _.readyState = 1;
        _.emit();
      }
    }, 0);
    return _;
  }
  function onStatus(f) {
    set_1.add(f);
    return () => set_1.delete(f);
  }
  return Object.assign(mt, {
    onStatus,
  });
}
function cssUrl(e) {
  return `url("${e.replace(/["\\]/g, "\\$&")}")`;
}
async function boot() {
  startChunkReloadGuard();
  const e = simpleRoute(pageFromData()) ?? matchRoute(location.pathname);
  const n = readShowcaseHost();
  const s = loadBootstrap().then((i) => {
    const c = applyShowcase(i, n);
    setLoaderBootstrap(c);
    if (e && e.page !== "home" && usePageData() === null) {
      prefetchRoute(e, new URL(location.href));
    }
    return c;
  });
  const [a] = await Promise.all([s, e ? preloadPage(e.page) : null]);
  setCsrfToken(a.viewer.csrfToken);
  initPlugins(a);
  const statsChannel = n ? createShadowStatsChannel(n.ws) : null;
  if (statsChannel) {
    watchStatsHealth(statsChannel);
  }
  configureRuntime({
    fetchJSON: fetchJSON,
    wsUrl,
    ...(a.viewer.admin
      ? {
          wsTicket: getWsTicket,
        }
      : {}),
    ...(statsChannel
      ? {
          statsChannel,
        }
      : {}),
  });
  setSpeedUnitBytes(a.home.speedUnit);
  const document_documentElement = document.documentElement;
  document_documentElement.style.setProperty(
    "--ds-logo-light",
    cssUrl(a.site.logoUrl || LOGO_BLACK_URL),
  );
  document_documentElement.style.setProperty(
    "--ds-logo-dark",
    cssUrl(a.site.logoUrl || LOGO_WHITE_URL),
  );
  themeStore.start(a.theme, a.viewer.admin);
  initScrollbars();
  c_1(document.getElementById("ds-root")).render(
    <>
      <BootstrapProvider value={a}>
        <App />
      </BootstrapProvider>
    </>,
  );
}
boot().catch((e) => {
  console.error("[Nodelux] 启动失败", e);
  const dsRootElement = document.getElementById("ds-root");
  if (dsRootElement) {
    dsRootElement.textContent = "页面加载失败，刷新页面重试";
  }
});
export {
  readNqTab,
  NavLink,
  fetchServiceStatus,
  SkelPlotFill,
  TagIcon,
  ServiceStatusSkeleton,
  SiteFooter,
  ServiceDetailSkeleton,
  HOME_VIEW_KEY,
  fetchServiceDetail,
  fetchNqSlotsFor,
  fetchNqBoardFor,
  SkelFill,
  fetchProbeStatuses,
  NavMenu,
  fetchTcpingAlerts,
  PageSkeleton,
  ipInfoAllowed,
  nodeDetailOpen,
  NQ_RANGES,
  TabSkeleton,
  TOOLBAR_EXPANDED_KEY,
  isPluginDisabledError,
  fetchIpInfo,
  fetchStreamingUnlock,
  fetchMtrBoard,
  setNqQuery,
  fetchNearestMtr,
  nqUrl,
  TOOLBAR_PANEL_KEY,
  readToolbarExpanded,
  usePageTitle,
  homeViewFor,
  createShadowStatsChannel,
  usePageData,
  setPlugins,
  homeSkeletonShape,
  readToolbarPanel,
  navigate,
  fitCount,
  isShareLink,
  fetchStatDetail,
  pendingPageData,
  statSkeletonTab,
  statTabs,
  readHomeView,
  saveStatTab,
  useBootstrap,
  tabFromHash,
  pluginEnabled,
  STREAMING_PLUGIN,
  readStatTab,
  useRouter,
};
