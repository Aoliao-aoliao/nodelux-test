// 在页面里跑：找右边被切掉一截、又没有省略号的字（看不全，也没有提示后面还有）。能左右滚动的格子不算。open.js 和 ios.js 共用
exports.cut = () => {
  const out = new Set(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const e = n.parentElement; if (!n.data.trim() || !e || !e.getClientRects().length || e.closest('script,style,noscript,option,svg,canvas,[aria-hidden=true],.xterm') || getComputedStyle(e).visibility === 'hidden') continue;
    const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect(); if (r.width < 6 || r.height < 6) continue;
    for (let x = e; x && x !== document.body; x = x.parentElement) {
      const c = getComputedStyle(x), q = x.getBoundingClientRect(); if (c.textOverflow === 'ellipsis' || /auto|scroll/.test(c.overflowX)) break; if (!/hidden|clip/.test(c.overflowX)) continue;
      if (q.width < 6 || q.height < 6 || r.bottom < q.top + 2 || r.top > q.bottom - 2) break; // 收起来的
      if (r.right > q.right + 3 && r.left < q.right - 6 && r.left > q.left - 3) { const p = [Math.min(q.right - 4, innerWidth - 2), r.top + r.height / 2], t = p[1] > 0 && p[1] < innerHeight ? document.elementFromPoint(...p) : x; if (t && (x.contains(t) || t.contains(x))) out.add(`${n.data.trim().replace(/\s+/g, ' ').slice(0, 40)} .${String(x.className?.baseVal ?? x.className).split(' ')[0]} 少了 ${Math.round(r.right - q.right)} 像素`); break; }
    }
  }
  return [...out];
};
