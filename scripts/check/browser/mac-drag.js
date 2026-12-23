// 真的 Safari 里拖动排序：safaridriver 自己的鼠标引不出网页的拖放，它开的窗口又不让真鼠标碰，所以另开一个普通的 Safari 窗口，让系统动鼠标（mac-mouse.swift）。
// 页面每半秒报一次各行的顺序、手柄在屏幕上的位置、收到过哪些拖放事件。用法：node mac-drag.js <面板地址> <编好的 mac-mouse>
const fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE, BIN] = process.argv, PORT = 18152, OUT = process.env.OUT || 'out', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookie = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => `${x[5]}=${x[6]}`).join('; ');
const PAGES = [
  ['服务器', '/admin/servers', { row: 'tr.srv-row', attr: 'data-server-sid', grab: '.srv-drag-handle', btn: ['调序'] }],
  ['分组', '/admin/groups', { row: 'tr[data-group-id]:not([data-locked])', attr: 'data-group-id', grab: '.grp-drag-handle', btn: [] }],
  ['监控目标', '/admin/monitor', { row: 'tr[data-target-id]', attr: 'data-target-id', grab: '[data-target-order-handle]', btn: ['平铺目标', '调整顺序'] }],
];
const EXTRA = `(function(){var m=/[?&]__drag=([^&#]*)/.exec(location.href);if(!m)return;var d=JSON.parse(decodeURIComponent(m[1])),k=0,L=[],at=null;
['pointerdown','dragstart','dragenter','dragover','drop','dragend','pointercancel','pointerup'].forEach(function(t){addEventListener(t,function(e){var s=t+'/'+(e.target.tagName||'字');if(L[L.length-1]!==s)L.push(s)},true)});
addEventListener('mousemove',function(e){at=[e.clientX,e.clientY]},true);
var t=setInterval(function(){if(k>=d.btn.length)return clearInterval(t);var b=[].slice.call(document.querySelectorAll('button,[role=tab]')).filter(function(x){return x.getClientRects().length&&x.innerText.indexOf(d.btn[k])>=0})[0];if(!b)return;if(b.getAttribute('aria-pressed')!=='true'&&b.getAttribute('aria-selected')!=='true')b.click();k++},1500);
window.__more=function(){return{ready:k>=d.btn.length,win:innerWidth+'×'+innerHeight,sx:screenX,sy:screenY+outerHeight-innerHeight,at:at,log:L.slice(-14).join(' '),rows:[].slice.call(document.querySelectorAll(d.row)).filter(function(e){return e.getClientRects().length}).map(function(e){var h=e.querySelector(d.grab),r=h&&h.getBoundingClientRect();return[e.getAttribute(d.attr),r&&r.left+r.width/2,r&&r.top+r.height/2]})}}})();`;
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); let info = null, n = 0, bad = 0, ok = 0;
  await require('./hook-proxy').open(BASE, PORT, { cookie, extra: EXTRA, alive: (x) => { if (x.id.includes(`__n=${n}&`)) info = x; } });
  const csrf = (await (await fetch(BASE + '/admin/servers', { headers: { cookie } })).text()).match(/"csrfToken":"([0-9a-f]{64})"/)[1], post = (u, d) => fetch(BASE + u, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(d) });
  for (const x of ['甲组', '乙组', '丙组']) await post('/admin/groups/add', { name: x });
  for (const x of ['丙线路', '丁线路']) await post('/api/admin/monitor/targets', { name: x, host: '127.0.0.1', port: x === '丙线路' ? 18140 : 18151, test_type: 'tcping', address_family: 'auto', mode: 'all', auto_assign: 'all', node_ids: [], isp: 'mobile', description: '' });
  const until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = f(); if (v) return v; await sleep(300); } return null; };
  const open = async (path, d) => { n++; info = null; execFileSync('open', ['-a', 'Safari', `http://127.0.0.1:${PORT}${path}?__n=${n}&__drag=${encodeURIComponent(JSON.stringify(d))}`], { timeout: 60000 }); const x = await until(() => info && info.x && info.x.ready && info.x.rows.length >= 3 && info.x.rows[2][1] && info, 60000); await sleep(2500); return x && info; };
  const shot = (f) => { try { execFileSync('screencapture', ['-x', `${OUT}/${f}.png`], { timeout: 20000 }); } catch {} };
  for (const [name, path, d] of PAGES) for (const [how, down, up] of [['按住停一下再拖，到位停一下再松手', 300, 800], ['按下就拖，到位马上松手', 0, 0]]) {
    const at = `Safari ${name}：${how}`; try {
      const a = await open(path, d); if (!a) throw new Error('页面没打开：' + JSON.stringify(info).slice(0, 300)); const ids = a.x.rows.map((r) => r[0]);
      // 先把鼠标移到第 3 行的手柄上，看页面收到的位置，和算的差多少就补多少
      const [, hx, hy] = a.x.rows[2]; let dx = a.x.sx, dy = a.x.sy; execFileSync(BIN, ['move', hx + dx, hy + dy].map(String), { encoding: 'utf8', timeout: 20000 }); await sleep(1500); if (!info.x.at) { shot('拖动_' + name); console.log(`  没测成 ${at}：系统的鼠标动了，页面没收到（窗口 ${a.x.win}，左上角 ${a.x.sx},${a.x.sy}）`); continue; } dx += hx - info.x.at[0]; dy += hy - info.x.at[1];
      const [, tx, ty] = a.x.rows[0]; execFileSync(BIN, ['drag', hx + dx, hy + dy, tx + dx, ty + dy, down, up].map(String), { encoding: 'utf8', timeout: 20000 });
      const b = await until(() => info.x.rows.map((r) => r[0]).join() !== ids.join() && info, 8000), log = info.x.log; if (!b) { shot('拖动_' + name); throw new Error(`拖了没反应：${ids.join()}；收到的事件 ${log}`); }
      await sleep(1500); const now = info.x.rows.map((r) => r[0]).join(), c = await open(path, d); if (!c || c.x.rows.map((r) => r[0]).join() !== now) throw new Error(`刷新后又变回去了：${now} → ${c && c.x.rows.map((r) => r[0]).join()}`);
      ok++; console.log(`  对 ${at}：第 3 行到了第 ${now.split(',').indexOf(ids[2]) + 1} 行，刷新后还在（窗口 ${a.x.win}）`);
    } catch (e) { bad++; console.log(`FOUND [用不了] ${at} | ${e.message.slice(0, 600)}`); }
  }
  console.log(`结果：真鼠标拖动 ${ok} 项对，${bad} 项不对`); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
