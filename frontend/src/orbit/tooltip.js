// Orbit 大屏的提示气泡：鼠标移到带 data-tooltip 的元素上，在它上方显示文字。

let bubble = null;
let anchor = null;

function ensureBubble() {
  if (!bubble) {
    bubble = document.createElement("div");
    bubble.className = "orbit-tooltip";
    bubble.setAttribute("role", "tooltip");
    document.body.appendChild(bubble);
  }
  return bubble;
}

function place() {
  if (!anchor || !bubble) return;
  const a = anchor.getBoundingClientRect();
  const b = bubble.getBoundingClientRect();
  const gap = 8;
  let left = a.left + a.width / 2 - b.width / 2;
  left = Math.max(gap, Math.min(left, window.innerWidth - b.width - gap));
  let top = a.top - b.height - gap;
  if (top < gap) top = a.bottom + gap; // 上面放不下就放下面
  bubble.style.left = Math.round(left) + "px";
  bubble.style.top = Math.round(top) + "px";
}

function open(el) {
  const text = el.dataset.tooltip;
  if (!text) return;
  anchor = el;
  const tip = ensureBubble();
  tip.textContent = text;
  tip.dataset.open = "true";
  place();
  startFollow();
}

export function closeTooltip() {
  anchor = null;
  if (bubble) bubble.dataset.open = "false";
}

let bound = false;
export function bindTooltips() {
  if (bound) return;
  bound = true;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const el = e.target.closest && e.target.closest("[data-tooltip]");
    if (el && el !== anchor) open(el);
  });
  document.addEventListener("pointerout", (e) => {
    if (!anchor) return;
    const to = e.relatedTarget;
    if (!to || !anchor.contains(to)) {
      const from = e.target.closest && e.target.closest("[data-tooltip]");
      if (from === anchor) closeTooltip();
    }
  });
  window.addEventListener("scroll", closeTooltip, true);
}

// 标记跟着地球转，提示显示期间每帧跟着挪
let following = false;
function follow() {
  if (!anchor) {
    following = false;
    return;
  }
  if (!anchor.isConnected || anchor.dataset.hidden === "true") {
    closeTooltip();
    following = false;
    return;
  }
  place();
  requestAnimationFrame(follow);
}
function startFollow() {
  if (!following) {
    following = true;
    requestAnimationFrame(follow);
  }
}
