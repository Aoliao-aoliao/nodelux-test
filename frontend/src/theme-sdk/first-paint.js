// 主题首屏守护：面板把这段内联进主题页面的 <head>（不是模块，不能 import）。
// 1. 先按访客的明暗偏好设好 data-color-mode，避免闪一下；
// 2. 主题 10 秒内（页面看得见的时间）没调 ready()、或就绪前脚本出错，把访客退回官方页面（?nlx_theme=off）；管理员预览时只报错不跳转。
(() => {
  "use strict";

  const COLOR_MODE_KEY = "theme_mode";
  const FAILED_KEY = "nlx_theme_failed";
  const READY_EVENT = "ds-theme-ready";
  // 节点页的终端、手动诊断不归主题接管，直接看官方页面
  const OFFICIAL_STAT_TABS = ["terminal", "manual-diagnosis"];

  function readColorMode() {
    try {
      const mode = localStorage.getItem(COLOR_MODE_KEY);
      return mode === "light" || mode === "dark" || mode === "system" ? mode : null;
    } catch {
      return null;
    }
  }

  function resolveMode(saved, fallback, systemDark) {
    const preference = saved ?? fallback;
    return preference === "dark" || (preference === "system" && systemDark) ? "dark" : "light";
  }

  function officialStatUrl(url) {
    if (
      !/^\/stats\/[^/]+\/?$/.test(url.pathname) ||
      url.searchParams.get("nlx_theme") === "off" ||
      !OFFICIAL_STAT_TABS.includes(url.hash.slice(1).split("/")[0] ?? "")
    ) {
      return null;
    }
    const next = new URL(url.href);
    next.searchParams.set("nlx_theme", "off");
    return next.href;
  }

  function redirectOfficialTab() {
    const target = officialStatUrl(new URL(location.href));
    if (target) {
      location.replace(target);
    }
    return !!target;
  }

  function guard(preview = false) {
    let settled = false;
    let timer;
    let left = 10000;
    let shownAt = 0;
    const stop = () => {
      settled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", countdown);
      window.removeEventListener(READY_EVENT, stop);
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", onPageShow);
    };
    const fail = (reason) => {
      if (settled) {
        return;
      }
      stop();
      if (preview) {
        console.error(`[Nodelux Theme] 首屏守护：${reason}；管理员预览保留现场，不跳转。`);
        return;
      }
      try {
        sessionStorage.setItem(FAILED_KEY, "1");
      } catch {}
      const url = new URL(location.href);
      url.searchParams.set("nlx_theme", "off");
      location.replace(url.href);
    };
    // 只算页面看得见的时间：放在后台的标签页，浏览器不画画面，主题可能要等切过来才就绪
    const countdown = () => {
      clearTimeout(timer);
      if (!document.hidden) {
        shownAt = performance.now();
        timer = setTimeout(() => fail("10 秒内未收到 ready()"), left);
      } else if (shownAt) {
        left = Math.max(1000, left - (performance.now() - shownAt));
        shownAt = 0;
      }
    };
    // 只认主题自己和 SDK 的脚本；广告拦截挡掉统计脚本之类不算主题失败
    const onError = (event) => {
      if (event.target instanceof HTMLScriptElement) {
        if (/\/_theme-sdk\/|\/_t\/|\/_nlx\/sdk\//.test(event.target.src || "")) {
          fail("主题或 SDK 脚本加载失败");
        }
      } else if (event instanceof ErrorEvent) {
        fail("主题就绪前出现未捕获错误");
      }
    };
    const onRejection = () => fail("主题就绪前出现未处理的 Promise 错误");
    const onPageShow = (event) => {
      if (event.persisted) {
        stop();
      }
    };
    if (!preview) {
      try {
        if (sessionStorage.getItem(FAILED_KEY) === "1") {
          fail("本标签页之前已回退");
          return;
        }
      } catch {}
    }
    window.addEventListener(READY_EVENT, stop);
    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", countdown);
    countdown();
  }

  function applyColorMode(fallback) {
    let systemDark = false;
    try {
      systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch {}
    document.documentElement.dataset.colorMode = resolveMode(readColorMode(), fallback, systemDark);
  }

  const script = document.currentScript;
  if (script && !redirectOfficialTab()) {
    guard(script.getAttribute("data-theme-preview") === "true");
  }
  const defaultMode = script?.getAttribute("data-default-mode");
  applyColorMode(defaultMode === "light" || defaultMode === "dark" ? defaultMode : "system");
})();
