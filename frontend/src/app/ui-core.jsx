import {
  useSyncExternalStore,
  useRef,
  useEffect,
  useState,
  useLayoutEffect,
  Fragment,
  useId,
  useCallback,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
const THEME_CACHE_KEY = "ds:theme:v1";
function readJsonScript(t) {
  const e = document.getElementById(t);
  if (!e || !e.textContent) {
    return null;
  }
  try {
    return JSON.parse(e.textContent);
  } catch {
    return null;
  }
}
function readBootstrap() {
  const t = readJsonScript("ds-bootstrap");
  if (t && t.v === 1) {
    return t;
  }
  return null;
}
function saveThemeCache(t) {
  try {
    localStorage.setItem(
      THEME_CACHE_KEY,
      JSON.stringify({
        ...t,
        customCss: null,
      }),
    );
  } catch {}
}
let toastItems = [];
let toastSeq = 0;
const toastListeners = new Set();
const notifyToasts = () => toastListeners.forEach((t) => t());
function toast(message, e = "info", o = {}) {
  const id = ++toastSeq;
  const v = o.sticky === true;
  toastItems = [
    ...(v
      ? toastItems
      : toastItems.filter(
          (d) =>
            d.sticky ||
            ((d.message !== message || d.type !== e) &&
              !(
                (e === "success" || e === "info") &&
                (d.type === "success" || d.type === "info")
              )),
        )),
    {
      id,
      message,
      type: e,
      sticky: v,
    },
  ].slice(-5);
  notifyToasts();
  return () => dismissToast(id);
}
function dismissToast(t) {
  toastItems = toastItems.filter((e) => e.id !== t);
  notifyToasts();
}
const TOAST_ICONS = {
  success: "success",
  error: "error",
  warning: "warning",
  info: "info",
};
function ToastItem({ item }) {
  const e = useRef(0);
  const o = (a) => {
    window.clearTimeout(e.current);
    if (!item.sticky) {
      e.current = window.setTimeout(() => dismissToast(item.id), a);
    }
  };
  useEffect(() => {
    o(5000);
    return () => window.clearTimeout(e.current);
  }, []);
  return (
    <div
      className="ds-toast"
      data-type={item.type}
      role={item.type === "error" ? "alert" : "status"}
      onMouseEnter={() => window.clearTimeout(e.current)}
      onMouseLeave={() => o(1000)}
    >
      <Icon name={TOAST_ICONS[item.type]} size="base" className="mt-0.5" />
      <span className="min-w-0 flex-1">{item.message}</span>
      <button
        type="button"
        className="text-[var(--secondary-text-color)]"
        aria-label="关闭"
        onClick={() => dismissToast(item.id)}
      >
        <Icon name="close" size="sm" />
      </button>
    </div>
  );
}
function Toasts() {
  const t = useSyncExternalStore(
    (e) => {
      toastListeners.add(e);
      return () => toastListeners.delete(e);
    },
    () => toastItems,
  );
  if (t.length) {
    return (
      <div className="ds-toasts" aria-live="polite">
        {t.map((item) => (
          <ToastItem item={item} key={item.id} />
        ))}
      </div>
    );
  }
  return null;
}
const squashSpace = (t) =>
  String(t || "")
    .replace(/\s+/g, " ")
    .trim();
function isTextTruncated(t, e) {
  const o = t.querySelector("[data-tooltip-label]") || t;
  const defaultView = t.ownerDocument.defaultView;
  if (!defaultView) {
    return true;
  }
  const v = t.ownerDocument.createTreeWalker(o, 4);
  const c = [];
  const set = new Set();
  let s;
  while ((s = v.nextNode())) {
    const f = s.parentElement;
    if (
      !f ||
      !squashSpace(s.textContent) ||
      f.closest('[aria-hidden="true"], .sr-only')
    ) {
      continue;
    }
    const m = f.getBoundingClientRect();
    if (!(
      !f.getClientRects().length ||
      (m.width <= 1 && m.height <= 1) ||
      defaultView.getComputedStyle(f).visibility === "hidden"
    )) {
      c.push(s.textContent);
      for (
        let g = f;
        g && t.contains(g) && (set.add(g), g !== t);
        g = g.parentElement
      );
    }
  }
  if (!c.length || squashSpace(c.join(" ")) !== squashSpace(e)) {
    return true;
  }
  return [...set].some((f) => {
    const m = defaultView.getComputedStyle(f);
    return (
      (/hidden|clip|auto|scroll/.test(m.overflowX) &&
        f.clientWidth > 0 &&
        f.scrollWidth > f.clientWidth + 1) ||
      (Number(m.webkitLineClamp) > 0 && f.scrollHeight > f.clientHeight + 1)
    );
  });
}
let tipState = null;
let tipHold = null;
let tipDisabled = false;
let tipPinned = false;
let tipKeys = false; // 上一个动作是不是按 Tab 或方向键
const TIP_DELAY = 10;
const tipContents = new WeakMap();
const tipListeners = new Set();
const notifyTip = () => tipListeners.forEach((t) => t());
function pointerXY(t) {
  const e = t;
  if (e && typeof e.clientX === "number") {
    return {
      x: e.clientX,
      y: e.clientY,
    };
  }
  return {
    x: NaN,
    y: NaN,
  };
}
const tooltip = {
  show(anchor, e, o, a = {}) {
    if (tipDisabled) {
      return;
    }
    if (typeof o === "string" && !isTextTruncated(anchor, o)) {
      tooltip.close();
      return;
    }
    const { x: x_1, y } = pointerXY(e);
    const d = {
      anchor,
      content: o,
      placement: a.placement ?? "top",
      follow: !!a.followCursor,
      pinned: !!a.pinned,
      interactive: !!a.interactive,
      inAnchor: !!a.inAnchor,
      x: x_1,
      y,
    };
    if (tipHold) {
      tipHold.pending = d;
      return;
    }
    tipState = d;
    notifyTip();
  },
  move(t, e) {
    if (!tipState || tipState.anchor !== t) {
      return;
    }
    const { x, y } = pointerXY(e);
    tipState = {
      ...tipState,
      x,
      y,
    };
    notifyTip();
  },
  close(t) {
    if (tipHold?.pending && (!t || tipHold.pending.anchor === t)) {
      tipHold.pending = null;
    }
    if (!(!tipState || (t && tipState.anchor !== t))) {
      tipState = null;
      notifyTip();
    }
  },
  isOpen(t) {
    return !!tipState && tipState.anchor === t;
  },
  setContent(t, e) {
    tipContents.set(t, e);
    if (tipHold?.pending?.anchor === t) {
      tipHold.pending = {
        ...tipHold.pending,
        content: e,
      };
    }
    if (tipState && tipState.anchor === t) {
      if (typeof e === "string" && !isTextTruncated(t, e)) {
        tooltip.close(t);
        return;
      }
      tipState = {
        ...tipState,
        content: e,
      };
      notifyTip();
    }
  },
  clearContent(t) {
    tipContents.delete(t);
  },
};
function tooltipAnchor(t) {
  const e = t.target?.closest?.("[data-tooltip]");
  if (e && e.dataset.tooltipManual !== "true") {
    return e;
  }
  return null;
}
function tooltipContent(t) {
  return tipContents.get(t) ?? (t.dataset.tooltip || null);
}
function showTooltipFor(t, e, pinned) {
  const a = tooltipContent(t);
  if (a) {
    tooltip.show(t, e, a, {
      placement: t.dataset.tooltipPlacement === "bottom" ? "bottom" : "top",
      followCursor: t.dataset.tooltipFollow === "cursor" && !pinned,
      pinned,
    });
  }
}
let tipBound = false;
function disableTooltips() {
  tipDisabled = true;
  tooltip.close();
}
function bindTooltips() {
  if (!tipBound) {
    tipBound = true;
    document.addEventListener("pointerover", (t) => {
      if (t.pointerType === "touch") {
        return;
      }
      tipDisabled = false;
      const e = tooltipAnchor(t);
      if (e && !(tipState && tipState.anchor === e)) {
        showTooltipFor(e, t, false);
      }
    });
    document.addEventListener(
      "pointermove",
      (t) => {
        if (t.pointerType === "touch") {
          if (
            tipHold?.id === t.pointerId &&
            Math.hypot(t.clientX - tipHold.x, t.clientY - tipHold.y) > TIP_DELAY
          ) {
            disableTooltips();
          }
          return;
        }
        tipDisabled = false;
        if (
          tipState &&
          tipState.follow &&
          !tipState.pinned &&
          tipState.anchor.contains(t.target)
        ) {
          tooltip.move(tipState.anchor, t);
        }
      },
      {
        capture: true,
        passive: true,
      },
    );
    document.addEventListener("pointerout", (t) => {
      if (t.pointerType === "touch" || !tipState || tipState.pinned) {
        return;
      }
      const t_relatedTarget = t.relatedTarget;
      if (
        tipState.anchor.contains(t.target) &&
        !(t_relatedTarget && tipState.anchor.contains(t_relatedTarget))
      ) {
        tooltip.close(tipState.anchor);
      }
    });
    document.addEventListener(
      "pointerdown",
      (t) => {
        tipKeys = false;
        if (tipState?.interactive && t.target?.closest?.(".ds-tooltip")) {
          return;
        }
        tipPinned = t.pointerType === "touch";
        if (tipPinned && (tipHold || t.isPrimary === false)) {
          disableTooltips();
          return;
        }
        tipDisabled = false;
        const e = tooltipAnchor(t);
        if (tipPinned) {
          const o = tipState?.anchor === e;
          tipHold = {
            id: t.pointerId,
            x: t.clientX,
            y: t.clientY,
            pending: null,
          };
          tooltip.close();
          if (e && !o) {
            showTooltipFor(e, t, true);
          }
          return;
        }
        if (tipState && !tipState.anchor.contains(t.target)) {
          tooltip.close();
        }
      },
      {
        capture: true,
        passive: true,
      },
    );
    document.addEventListener(
      "pointerup",
      (t) => {
        if (!tipHold || tipHold.id !== t.pointerId) {
          return;
        }
        if (
          Math.hypot(t.clientX - tipHold.x, t.clientY - tipHold.y) > TIP_DELAY
        ) {
          disableTooltips();
        }
        const h_pending = tipHold.pending;
        tipHold = null;
        if (!tipDisabled && h_pending?.anchor.isConnected) {
          tipState = {
            ...h_pending,
            pinned: true,
            follow: false,
          };
          notifyTip();
          queueMicrotask(() => {
            if (!h_pending.anchor.isConnected) {
              tooltip.close(h_pending.anchor);
            }
          });
        }
      },
      {
        capture: true,
        passive: true,
      },
    );
    document.addEventListener(
      "pointercancel",
      (t) => {
        if (tipHold?.id === t.pointerId) {
          disableTooltips();
          tipHold = null;
        }
      },
      {
        capture: true,
        passive: true,
      },
    );
    document.addEventListener(
      "keydown",
      (t) => {
        tipPinned = false;
        tipDisabled = false;
        tipKeys = /^(Tab|Arrow)/.test(t.key);
        if (t.key === "Escape") {
          tooltip.close();
        }
      },
      true,
    );
    document.addEventListener("focusin", (t) => {
      // 只有按键挪过来的才提示。面板自己打开时焦点也会落到按钮上，那时面板还在滑，提示会停在滑动前的位置
      if (tipPinned || !tipKeys) {
        return;
      }
      const e = tooltipAnchor(t);
      if (e && e.matches(":focus-visible")) {
        showTooltipFor(e, null, false);
      }
    });
    document.addEventListener("focusout", (t) => {
      if (tipState && tipState.anchor === t.target) {
        tooltip.close(tipState.anchor);
      }
    });
    window.addEventListener(
      "scroll",
      () => {
        if (tipHold || tipPinned) {
          disableTooltips();
        } else {
          tooltip.close();
        }
      },
      {
        passive: true,
        capture: true,
      },
    );
  }
}
function TooltipBody({ content }) {
  if (typeof content === "string") {
    return <>{content}</>;
  }
  if (content.variant === "node") {
    return <>{content.node}</>;
  }
  if (content.variant === "network-targets") {
    return (
      <>
        {content.heading && (
          <div className="ds-tip-heading">{content.heading}</div>
        )}
        <div
          className="ds-tip-table"
          role="table"
          aria-label="各监控目标网络质量"
        >
          {content.rows.map((e, o) => (
            <div
              className="ds-tip-row"
              role="row"
              data-state={e.state}
              data-selected={e.selected || undefined}
              key={o}
            >
              <span
                role="cell"
                data-severity={e.targetSeverity}
                className="ds-tip-target"
              >
                {e.targetName}
              </span>
              <span
                role="cell"
                data-severity={e.latencySeverity}
                className="ds-tip-value"
              >
                {e.latency}
              </span>
              <span
                role="cell"
                data-severity={e.packetLossSeverity}
                className="ds-tip-value"
              >
                {e.packetLoss}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="ds-tip-split">
        <span className="font-semibold">{content.heading}</span>
        <span className="ds-tip-num font-semibold">{content.primary}</span>
      </div>
      {content.details.length > 0 && (
        <div className="ds-tip-details">
          {content.details.map((e, o) => (
            <div className="ds-tip-split" data-tone={e.tone} key={o}>
              <span>{e.label}</span>
              <span className="ds-tip-num">{e.value}</span>
            </div>
          ))}
        </div>
      )}
      {content.footer && (
        <div className="ds-tip-split ds-tip-footer">
          {content.footer.label ? (
            <span className="opacity-80">{content.footer.label}</span>
          ) : null}
          <span
            className={
              content.footer.label ? "ds-tip-num font-semibold" : "opacity-80"
            }
          >
            {content.footer.value}
          </span>
        </div>
      )}
    </>
  );
}
const TIP_OFFSET = 8;
const TIP_EDGE = 8;
const TIP_ARROW = 12;
function TooltipLayer() {
  bindTooltips();
  const t = useSyncExternalStore(
    (d) => {
      tipListeners.add(d);
      return () => tipListeners.delete(d);
    },
    () => tipState,
  );
  const e = useRef(null);
  const o = t?.anchor;
  useEffect(() => {
    if (!o) {
      return;
    }
    const d = new MutationObserver(() => {
      if (!tipState || tipState.anchor !== o || tipContents.has(o)) {
        return;
      }
      const label = o.dataset.tooltip;
      if (!label || !isTextTruncated(o, label)) {
        tooltip.close(o);
      } else if (tipState.content !== label) {
        tipState = {
          ...tipState,
          content: label,
        };
        notifyTip();
      }
    });
    d.observe(o, {
      attributes: true,
      attributeFilter: ["data-tooltip"],
    });
    return () => d.disconnect();
  }, [o]);
  const [a, v] = useState(null);
  useLayoutEffect(() => {
    const e_current = e.current;
    if (!t || !e_current) {
      v(null);
      return;
    }
    if (!t.anchor.isConnected) {
      tooltip.close();
      return;
    }
    const s = t.anchor.getBoundingClientRect();
    const { offsetWidth, offsetHeight } = e_current;
    const g =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--app-inset-right",
        ),
      ) || 0;
    const H = Math.max(TIP_EDGE + offsetWidth, window.innerWidth - g);
    const w = Math.max(TIP_EDGE, H - offsetWidth - TIP_EDGE);
    const E = Math.max(TIP_EDGE, window.innerHeight - offsetHeight - TIP_EDGE);
    const L = (M, r) => Math.min(Math.max(TIP_EDGE, M), r);
    if (t.inAnchor) {
      const M = Math.max(TIP_EDGE, s.left + TIP_EDGE);
      const r = Math.min(w, s.right - offsetWidth - TIP_EDGE);
      const b = Number.isFinite(t.x) ? t.x : s.left + s.width * 0.4;
      let k;
      if (r >= M) {
        if (b + TIP_ARROW <= r) {
          k = Math.max(M, b + TIP_ARROW);
        } else if (b - TIP_ARROW - offsetWidth >= M) {
          k = b - TIP_ARROW - offsetWidth;
        } else {
          k = Math.min(r, Math.max(M, b + TIP_ARROW));
        }
      } else {
        k = L(s.left + TIP_EDGE, w);
      }
      const O = Number.isFinite(t.y) ? t.y : s.top + s.height * 0.45;
      const u = Math.max(TIP_EDGE, s.top + 26);
      const C = Math.min(E, s.bottom - offsetHeight - 22);
      const l = Math.max(TIP_EDGE, s.top + 4);
      const p = Math.min(E, s.bottom - offsetHeight - 4);
      const y = p >= u ? u : l;
      const A = C >= y ? C : p;
      const _ =
        A >= y
          ? Math.min(A, Math.max(y, O - offsetHeight * 0.35))
          : L(s.top + 4, E);
      v({
        left: Math.round(k),
        top: Math.round(_),
      });
      return;
    }
    if (t.follow) {
      const M = Number.isFinite(t.x) ? t.x : s.left + s.width / 2;
      const r = Number.isFinite(t.y) ? t.y : s.bottom;
      v({
        left: L(M + TIP_ARROW, w),
        top: L(r + TIP_ARROW, E),
      });
      return;
    }
    let T =
      t.placement === "bottom"
        ? s.bottom + TIP_OFFSET
        : s.top - offsetHeight - TIP_OFFSET;
    if (t.placement !== "bottom" && T < TIP_EDGE) {
      T = s.bottom + TIP_OFFSET;
    }
    v({
      left: L(s.left + (s.width - offsetWidth) / 2, w),
      top: L(T, E),
    });
  }, [t]);
  if (!t) {
    return null;
  }
  const c = typeof t.content === "string" ? "plain" : t.content.variant;
  return (
    <div
      ref={e}
      className="ds-tooltip"
      role="tooltip"
      data-variant={c}
      data-interactive={t.interactive ? "true" : undefined}
      data-measuring={a ? undefined : "true"}
      style={
        a
          ? {
              left: a.left,
              top: a.top,
            }
          : undefined
      }
    >
      <TooltipBody content={t.content} />
    </div>
  );
}
function NodeTooltip({ title, children }) {
  const o = useRef(null);
  const a = useRef(false);
  const node = (
    <div className={title ? "text-center" : "text-left"}>
      {title ? <div className="font-semibold mb-1">{title}</div> : null}
      <div className="space-y-0.5">{children}</div>
    </div>
  );
  useEffect(() => {
    const c = o.current?.parentElement;
    if (c) {
      if (!c.dataset.tooltip) {
        c.dataset.tooltip = title || " ";
        a.current = true;
      }
      tooltip.setContent(c, {
        variant: "node",
        node,
      });
    }
  });
  useEffect(() => {
    const c = o.current?.parentElement;
    return () => {
      if (c) {
        if (a.current) {
          delete c.dataset.tooltip;
          a.current = false;
        }
        tooltip.clearContent(c);
        tooltip.close(c);
      }
    };
  }, []);
  return <span ref={o} hidden />;
}
// 屏幕上看得见的那一块，坐标和 getBoundingClientRect 用同一个起点；x、y 是 position: fixed 的起点比它偏了多少。
// 平时偏差都是 0。iPhone 弹出键盘时 Safari 会把页面往上推，推掉的那一截 getBoundingClientRect 已经减过了，
// position: fixed 却没跟着动，所以不能直接拿 visualViewport.offsetTop 当看得见的上边
function visibleArea() {
  const v = window.visualViewport;
  const left = v ? v.pageLeft - scrollX : 0;
  const top = v ? v.pageTop - scrollY : 0;
  return {
    left,
    top,
    right: left + (v?.width || document.documentElement.clientWidth || innerWidth),
    bottom: top + (v?.height || innerHeight),
    x: (v?.offsetLeft || 0) - left,
    y: (v?.offsetTop || 0) - top,
  };
}
function usePopoverPosition(
  t,
  e,
  o,
  {
    align = "left",
    preferTop = false,
    gap = 6,
    edge = 8,
    matchWidth = false,
    leftBoundary,
  } = {},
) {
  useLayoutEffect(() => {
    if (!t) {
      return;
    }
    const m = e && ("current" in e ? e.current : e);
    if (!m) {
      return;
    }
    const window_visualViewport = window.visualViewport;
    let H = null;
    let w;
    let E = 0;
    let L = "";
    let T = "";
    let M = null;
    const r = (style, C, l) => {
      if (style[C] !== l) {
        style[C] = l;
      }
    };
    const b = () => {
      const o_current = o.current;
      if (!o_current || !m.isConnected) {
        return;
      }
      const { scrollTop, style } = o_current;
      if (o_current !== H) {
        const $ = getComputedStyle(o_current);
        E = parseFloat($.minWidth) || 0;
        L = $.maxWidth && $.maxWidth !== "none" ? $.maxWidth : "";
        T = $.maxHeight && $.maxHeight !== "none" ? $.maxHeight : "";
        w?.observe(o_current);
        H = o_current;
      }
      const p = m.getBoundingClientRect();
      const seen = visibleArea();
      const y = seen.left;
      const A = seen.top;
      const _ = seen.right - edge;
      const at = seen.bottom - edge;
      const J = Math.max(0, _ - y - edge);
      r(style, "position", "fixed");
      r(style, "right", "auto");
      r(style, "bottom", "auto");
      r(style, "minWidth", E > J ? `${J}px` : "");
      r(style, "maxWidth", L ? `min(${L}, ${J}px)` : `${J}px`);
      if (matchWidth) {
        r(style, "width", `${p.width}px`);
      }
      const R = Math.max(0, p.top - A - edge - gap);
      const q = Math.max(0, at - p.bottom - gap);
      const vt = Math.max(0, o_current.offsetHeight - o_current.clientHeight);
      const D = Math.max(o_current.offsetHeight, o_current.scrollHeight + vt);
      let Y;
      if (M === false && D <= q) {
        Y = false;
      } else if (M === true && D <= R) {
        Y = true;
      } else {
        Y = preferTop ? D <= R || R >= q : D > q && R > q;
      }
      M = Y;
      const j = Y ? R : q;
      r(style, "maxHeight", T ? `min(${T}, ${j}px)` : `${j}px`);
      r(style, "overflowY", "auto");
      const lt = Math.min(o_current.offsetHeight || D, j);
      const ct = leftBoundary && m.closest(leftBoundary);
      const gt = Math.max(
        ct ? ct.getBoundingClientRect().left : y + edge,
        align === "right" ? p.right - o_current.offsetWidth : p.left,
      );
      r(
        style,
        "left",
        `${Math.round(seen.x + Math.max(y + edge, Math.min(gt, _ - o_current.offsetWidth)))}px`,
      );
      r(
        style,
        "top",
        `${Math.round(seen.y + Math.max(A + edge, Math.min(Y ? p.top - gap - lt : p.bottom + gap, at - lt)))}px`,
      );
      if (o_current.dataset.placed !== "1") {
        o_current.dataset.placed = "1";
      }
      if (scrollTop && o_current.scrollTop !== scrollTop) {
        o_current.scrollTop = scrollTop;
      }
    };
    const k = (u) => {
      if (!(u.target instanceof Node && o.current?.contains(u.target))) {
        b();
      }
    };
    if (window.ResizeObserver) {
      w = new ResizeObserver(b);
      w.observe(m);
    }
    b();
    const O = requestAnimationFrame(b);
    window.addEventListener("scroll", k, true);
    window.addEventListener("resize", b);
    window_visualViewport?.addEventListener("scroll", b);
    window_visualViewport?.addEventListener("resize", b);
    return () => {
      cancelAnimationFrame(O);
      w?.disconnect();
      if (H) {
        delete H.dataset.placed;
      }
      window.removeEventListener("scroll", k, true);
      window.removeEventListener("resize", b);
      window_visualViewport?.removeEventListener("scroll", b);
      window_visualViewport?.removeEventListener("resize", b);
    };
  }, [t, e, o, align, preferTop, gap, edge, matchWidth, leftBoundary]);
}
const dialogStack = [];
const focusables = (t) =>
  Array.from(
    t.querySelectorAll("button, input, select, textarea, a[href], [tabindex]"),
  ).filter(
    (e) =>
      e.tabIndex >= 0 &&
      !e.matches(":disabled") &&
      !e.closest("[inert]") &&
      e.getClientRects().length > 0,
  );
function Dialog({
  title,
  description,
  children,
  footer,
  onClose,
  busy = false,
  size = "normal",
  variant = "modal",
  className = "",
  panelRef,
  header,
  returnFocus,
}) {
  const w = useId();
  const E = useRef(null);
  const ref = useCallback(
    (r) => {
      E.current = r;
      if (typeof panelRef === "function") {
        panelRef(r);
      } else if (panelRef) {
        panelRef.current = r;
      }
    },
    [panelRef],
  );
  const T = useRef({
    onClose,
    busy,
  });
  T.current = {
    onClose,
    busy,
  };
  const M = useRef(returnFocus);
  useLayoutEffect(() => {
    const E_current = E.current;
    const b =
      M.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    const k = dialogStack.at(-1);
    if (k) {
      k.inert = true;
    }
    dialogStack.push(E_current);
    document.body.classList.add("ds-dialog-open");
    const O = () => {
      (
        E_current.querySelector("[data-dialog-autofocus]:not(:disabled)") ??
        focusables(E_current)[0] ??
        E_current
      ).focus({
        preventScroll: true,
      });
    };
    O();
    const u = (l) => {
      if (
        !(dialogStack.at(-1) !== E_current || l.defaultPrevented) &&
        (l.key === "Escape" &&
          (l.preventDefault(),
          l.stopPropagation(),
          T.current.busy || T.current.onClose()),
        l.key === "Tab")
      ) {
        const p = focusables(E_current);
        const y = p.indexOf(document.activeElement);
        if (!p.length || y < 0 || (l.shiftKey ? y === 0 : y === p.length - 1)) {
          l.preventDefault();
          (l.shiftKey ? (p.at(-1) ?? E_current) : (p[0] ?? E_current)).focus();
        }
      }
    };
    const C = (l) => {
      const l_target = l.target;
      if (!(
        l_target?.closest?.(
          ".ds-gai-panel, .ds-popover, [data-ds-clipboard-proxy]",
        ) ||
        (l_target instanceof HTMLTextAreaElement &&
          l_target.readOnly &&
          l_target.parentElement === document.body)
      )) {
        if (dialogStack.at(-1) === E_current && !E_current.contains(l_target)) {
          O();
        }
      }
    };
    document.addEventListener("keydown", u);
    document.addEventListener("focusin", C);
    return () => {
      tooltip.close();
      document.removeEventListener("keydown", u);
      document.removeEventListener("focusin", C);
      const l = dialogStack.indexOf(E_current);
      const p = l === dialogStack.length - 1;
      if (l >= 0) {
        dialogStack.splice(l, 1);
      }
      const y = dialogStack.at(-1);
      if (y) {
        y.inert = false;
      } else {
        document.body.classList.remove("ds-dialog-open");
      }
      if (p) {
        if (b?.isConnected && (!y || y.contains(b))) {
          b.focus({
            preventScroll: true,
          });
        } else {
          y?.focus({
            preventScroll: true,
          });
        }
      }
    };
  }, []);
  return createPortal(
    <div
      className="ds-dialog-backdrop"
      data-variant={variant}
      onClick={(r) => {
        if (
          r.target === r.currentTarget &&
          dialogStack.at(-1) === E.current &&
          !busy
        ) {
          onClose();
        }
      }}
    >
      <section
        ref={ref}
        className={`ds-dialog ${className}`}
        data-size={size}
        data-variant={variant}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${w}-title`}
        aria-describedby={description ? `${w}-description` : undefined}
        aria-busy={busy}
        tabIndex={-1}
      >
        {header ? (
          header(`${w}-title`)
        ) : (
          <header className="ds-dialog-header">
            <div className="min-w-0 flex-1">
              <h2 id={`${w}-title`} className="text-lg font-semibold">
                {title}
              </h2>
              {description && (
                <div
                  id={`${w}-description`}
                  className="text-13 text-theme-secondary"
                >
                  {description}
                </div>
              )}
            </div>
            <button
              type="button"
              className="ds-dialog-button"
              aria-label="关闭"
              disabled={busy}
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </header>
        )}
        <div className="ds-dialog-body">{children}</div>
        {footer && <footer className="ds-dialog-footer">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}
export {
  Dialog,
  Toasts,
  TooltipLayer,
  readBootstrap,
  NodeTooltip,
  saveThemeCache,
  toast,
  readJsonScript,
  tooltip,
  usePopoverPosition,
  visibleArea,
};
