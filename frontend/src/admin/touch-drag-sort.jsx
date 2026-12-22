import { useRef, useEffect, useCallback } from "react";
const EDGE_ZONE_PX = 56;
const MAX_SCROLL_STEP = 14;
const MIN_SCROLL_STEP = 2;
const DRAG_THRESHOLD_PX = 8;
function scrollParent(n) {
  let t = n?.parentElement ?? null;
  while (t && t !== document.body && t !== document.documentElement) {
    const e = window.getComputedStyle?.(t)?.overflowY || "";
    if ((e === "auto" || e === "scroll" || e === "overlay") && t.scrollHeight > t.clientHeight + 1) {
      return t;
    }
    t = t.parentElement;
  }
  return null;
}
function edgeScrollStep(n, t, e) {
  if (!Number.isFinite(n) || e <= t) {
    return 0;
  }
  const u = n - t;
  if (u < EDGE_ZONE_PX) {
    const a = Math.min(1, Math.max(0, (EDGE_ZONE_PX - u) / EDGE_ZONE_PX));
    return -Math.max(MIN_SCROLL_STEP, Math.ceil(a * MAX_SCROLL_STEP));
  }
  const c = e - n;
  if (c < EDGE_ZONE_PX) {
    const a = Math.min(1, Math.max(0, (EDGE_ZONE_PX - c) / EDGE_ZONE_PX));
    return Math.max(MIN_SCROLL_STEP, Math.ceil(a * MAX_SCROLL_STEP));
  }
  return 0;
}
function edgeAutoScroll(n, t, e = () => true) {
  if (!Number.isFinite(n) || typeof window === "undefined") {
    return 0;
  }
  const u = (o, m) => {
    const r = edgeScrollStep(n, o, m);
    if (r !== 0 && e(r)) {
      return r;
    }
    return 0;
  };
  const c = scrollParent(t);
  if (c) {
    const o = c.getBoundingClientRect();
    const m = u(o.top, o.bottom);
    if (m !== 0) {
      const r = c.scrollTop;
      c.scrollTop = r + m;
      if (c.scrollTop !== r) {
        return c.scrollTop - r;
      }
    }
  }
  const a = window.innerHeight || document.documentElement?.clientHeight || 0;
  const h = u(0, a);
  if (h === 0) {
    return 0;
  }
  if (typeof window.scrollBy === "function") {
    const o = window.scrollY;
    try {
      window.scrollBy(0, h);
    } catch {}
    if (window.scrollY !== o) {
      return window.scrollY - o;
    }
  }
  const document_scrollingElement = document.scrollingElement;
  if (document_scrollingElement) {
    const o = document_scrollingElement.scrollTop;
    document_scrollingElement.scrollTop = o + h;
    return document_scrollingElement.scrollTop - o;
  }
  return 0;
}
export { edgeAutoScroll };
let cancelActiveDrag = null;
function startRowDrag({
  event,
  sourceId,
  rowSelector,
  idAttr,
  isLocked,
  onStart,
  onTargetChange,
  onCommit,
  onEnd,
}) {
  if (event.pointerType === "mouse" || event.isPrimary === false) {
    return null;
  }
  event.preventDefault();
  cancelActiveDrag?.();
  const { currentTarget, pointerId } = event;
  let v = sourceId;
  const { clientX, clientY } = event;
  let g = clientX;
  let l = clientY;
  let M = clientY;
  let S = clientY;
  let I = false;
  let p = true;
  let d = null;
  try {
    if (typeof pointerId === "number") {
      currentTarget?.setPointerCapture?.(pointerId);
    }
  } catch {}
  onStart(sourceId);
  const X = (i, L) => {
    const P = document.elementFromPoint?.(i, L)?.closest?.(rowSelector);
    if (!P || isLocked?.(P)) {
      return;
    }
    const T = P.getAttribute(idAttr) || "";
    if (T && T !== v) {
      v = T;
      onTargetChange(T);
    }
  };
  const q = () => {
    if (d !== null) {
      window.cancelAnimationFrame?.(d);
      d = null;
    }
  };
  const Y = () => {
    d = null;
    if (!p) {
      return;
    }
    if (
      edgeAutoScroll(l, currentTarget, (L) => {
        if (L > 0) {
          return l - M >= DRAG_THRESHOLD_PX;
        }
        return S - l >= DRAG_THRESHOLD_PX;
      }) !== 0
    ) {
      X(g, l);
      if (typeof window.requestAnimationFrame === "function") {
        d = window.requestAnimationFrame(Y);
      }
    }
  };
  const A = (i) => {
    if (p) {
      p = false;
      q();
      window.removeEventListener("pointermove", R);
      window.removeEventListener("pointerup", b);
      window.removeEventListener("pointercancel", x);
      if (cancelActiveDrag === C) {
        cancelActiveDrag = null;
      }
      try {
        if (typeof pointerId === "number" && currentTarget?.hasPointerCapture?.(pointerId)) {
          currentTarget.releasePointerCapture(pointerId);
        }
      } catch {}
      onEnd();
      if (i && v && v !== sourceId) {
        onCommit(sourceId, v);
      }
    }
  };
  const C = () => A(false);
  const R = (i) => {
    if (!(!p || i.pointerId !== pointerId)) {
      g = i.clientX;
      l = i.clientY;
      M = Math.min(M, l);
      S = Math.max(S, l);
      if (!(!I && Math.hypot(g - clientX, l - clientY) < DRAG_THRESHOLD_PX)) {
        I = true;
        X(g, l);
        if (d === null && typeof window.requestAnimationFrame === "function") {
          d = window.requestAnimationFrame(Y);
        }
      }
    }
  };
  const b = (i) => {
    if (!(!p || i.pointerId !== pointerId)) {
      A(true);
    }
  };
  const x = (i) => {
    if (!(!p || i.pointerId !== pointerId)) {
      A(false);
    }
  };
  cancelActiveDrag = C;
  window.addEventListener("pointermove", R);
  window.addEventListener("pointerup", b);
  window.addEventListener("pointercancel", x);
  return C;
}
export { startRowDrag };
function useDragCleanup(n) {
  const t = useRef(null);
  useEffect(() => {
    if (n) {
      return;
    }
    const t_current = t.current;
    t.current = null;
    if (t_current?.isConnected && document.activeElement === document.body) {
      t_current.focus();
    }
  }, [n]);
  return useCallback(() => {
    const document_activeElement = document.activeElement;
    t.current = document_activeElement instanceof HTMLElement ? document_activeElement : null;
  }, []);
}
export { useDragCleanup };
