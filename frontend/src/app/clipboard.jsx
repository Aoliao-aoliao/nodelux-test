const OVERLAY_SELECTOR = 'dialog, [data-admin-overlay], [aria-modal="true"]';
function focusQuietly(e) {
  if (!(!e || typeof e.focus !== "function")) {
    try {
      e.focus({
        preventScroll: true,
      });
    } catch {
      try {
        e.focus();
      } catch {}
    }
  }
}
function copyHost(e) {
  if (typeof document === "undefined" || !document.body) {
    return null;
  }
  const c = (
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  )?.closest?.(OVERLAY_SELECTOR);
  if (c instanceof HTMLElement && !c.closest("[inert]")) {
    return c;
  }
  const o = e?.isConnected ? e.closest?.(OVERLAY_SELECTOR) : null;
  if (o instanceof HTMLElement && !o.closest("[inert]")) {
    return o;
  }
  const n = Array.from(document.querySelectorAll(OVERLAY_SELECTOR));
  for (let i = n.length - 1; i >= 0; i -= 1) {
    const t = n[i];
    if (t && t.isConnected && !t.closest("[inert]")) {
      return t;
    }
  }
  return document.body;
}
function legacyCopy(e, a) {
  if (
    typeof document === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return false;
  }
  const c = copyHost(a);
  if (!c) {
    return false;
  }
  const o =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const n =
    typeof window !== "undefined" && typeof window.getSelection === "function"
      ? window.getSelection()
      : null;
  const i = [];
  if (n && n.rangeCount > 0) {
    for (let r = 0; r < n.rangeCount; r += 1) {
      try {
        i.push(n.getRangeAt(r));
      } catch {}
    }
  }
  const textareaElement = document.createElement("textarea");
  textareaElement.value = e;
  textareaElement.setAttribute("readonly", "");
  textareaElement.setAttribute("aria-hidden", "true");
  textareaElement.setAttribute("data-ds-clipboard-proxy", "");
  textareaElement.tabIndex = -1;
  textareaElement.style.position = "fixed";
  textareaElement.style.top = "0";
  textareaElement.style.left = "-9999px";
  textareaElement.style.width = "1px";
  textareaElement.style.height = "1px";
  textareaElement.style.padding = "0";
  textareaElement.style.border = "0";
  textareaElement.style.opacity = "0";
  textareaElement.style.pointerEvents = "none";
  c.appendChild(textareaElement);
  try {
    focusQuietly(textareaElement);
    if (typeof textareaElement.select === "function") {
      textareaElement.select();
    }
    if (typeof textareaElement.setSelectionRange === "function") {
      textareaElement.setSelectionRange(0, e.length);
    }
    return (
      typeof document.execCommand === "function" &&
      document.execCommand("copy") === true
    );
  } catch {
    return false;
  } finally {
    try {
      textareaElement.remove();
    } catch {}
    if (n) {
      try {
        n.removeAllRanges();
        for (const r of i) {
          try {
            n.addRange(r);
          } catch {}
        }
      } catch {}
    }
    if (o && o !== document.body && o !== textareaElement && o.isConnected) {
      focusQuietly(o);
    }
  }
}
async function copyText(e, a = null) {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(e);
      return true;
    }
  } catch {}
  return legacyCopy(e, a);
}
export { copyText };
