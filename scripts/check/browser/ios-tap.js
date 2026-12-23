// iPhone 模拟器里的 Safari 真的点几下：点输入框、下拉框时页面会不会自己放大，预设目标、复制、日期这些点了有没有用。
// safaridriver 在模拟器里太慢，点一下常常变成长按；这里让系统的鼠标去点模拟器的窗口（mac-mouse.swift），等于手指点。页面每半秒报一次该点哪里、现在放大了几倍。
// 用法：UDID=<模拟器> node ios-tap.js <面板地址> <编好的 mac-mouse>；ONLY 只做名字对得上的
const fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE, BIN] = process.argv, ID = process.env.UDID, OUT = process.env.OUT || 'out', ONLY = process.env.ONLY || '', PORT = 18150, U = `http://127.0.0.1:${PORT}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, sim = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] }), mouse = (...a) => execFileSync(BIN, a.map(String), { encoding: 'utf8', timeout: 30000 }).trim();
const cookie = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => `${x[5]}=${x[6]}`).join('; ');
// 名字、网址、依次点哪几样、点完该看到什么（页面里算，算出来不是空的就算对）
const TESTS = [
  ['下拉框：网络质量的排序', '/network-quality', ['select[aria-label="排序"]'], 'zoom'],
  ['下拉框：节点页的数据粒度', '/stats/@sid/#network-quality', ['select[aria-label="数据粒度"]'], 'zoom'],
  ['输入框：服务器列表的搜索', '/admin/servers', ['input[placeholder^="搜索名称"]'], 'zoom'],
  ['TCPing 的预设目标', '/stats/@sid/#manual-diagnosis/tcping', ['input[aria-label="目标域名或 IP"]', '.md-target-choice'], 'tcping'],
  ['复制链接', '/network-quality?node=@sid', ['button[aria-label="复制链接"]'], 'copied'],
  ['日期选择：点日历里的一天', '/admin/servers/@sid#billing', ['.admin-datetime-field:has(#srv-billing-expire-date) .admin-datetime-trigger', '.admin-datepicker-day[data-date$="-15"]'], 'date'],
];
const EXTRA = `(function(){var T=${JSON.stringify(TESTS.map((t) => [t[2], t[3]]))},m=/[?&]__tap=(\\d+)(_old)?/.exec(location.href),t=m?T[+m[1]]:[[],''],k=0,at=null,n=0,seen=null,keep='';
if(m&&m[2])addEventListener('DOMContentLoaded',function(){var v=document.querySelector('meta[name=viewport]');if(v)v.setAttribute('content',v.getAttribute('content').replace(/,\\s*maximum-scale=1/,''))});
addEventListener('pointerdown',function(e){at=[e.clientX,e.clientY];n++},true);
function hit(e){var s=t[0][k];if(s&&e.target.closest&&e.target.closest(s)){k++;seen=null}}addEventListener('click',hit,true);addEventListener('focusin',hit,true);
var R={zoom:function(){return'放大到 '+Math.round(visualViewport.scale*100)/100+' 倍'},tcping:function(){return document.querySelector('input[aria-label="目标域名或 IP"]').value},copied:function(){return/链接已复制/.test(document.body.innerText)?'提示已复制':''},date:function(){return([].slice.call(document.querySelectorAll('input')).map(function(x){return x.value}).filter(function(x){return/^\\d{4}-\\d{2}-15$/.test(x)})[0])||''}};
window.__more=function(){var s=t[0][k],e=s&&[].slice.call(document.querySelectorAll(s)).filter(function(x){return x.getClientRects().length})[0],r;if(e&&seen!==e){seen=e;e.scrollIntoView({block:'center'})}r=e&&e.getBoundingClientRect();return{k:k,of:t[0].length,n:n,at:at,el:r?[r.left+r.width/2,r.top+r.height/2,getComputedStyle(e).fontSize]:null,out:(keep=k>=t[0].length&&t[1]&&(t[1]==='zoom'||!keep)?R[t[1]]():keep),vp:(document.querySelector('meta[name=viewport]')||{}).content||''}}})();`;
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); let info = null, tag = '', ok = 0, bad = 0, map = null;
  await require('./hook-proxy').open(BASE, PORT, { cookie, extra: EXTRA, alive: (x) => { if (tag && x.id.includes(tag)) info = x; } });
  const until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = f(); if (v) return v; await sleep(300); } return null; }, shot = (f) => { try { sim('io', ID, 'screenshot', `${OUT}/tap_${f.replace(/[^\p{L}\p{N}]+/gu, '_')}.png`); } catch {} };
  const open = async (path, t) => { const [u, h] = path.replace('@sid', SID).split('#'); tag = `__n=${Date.now()}_`; info = null; const url = `${U}${u}${u.includes('?') ? '&' : '?'}__tap=${t}&${tag}${h ? '#' + h : ''}`; for (let i = 0; ; i++) try { sim('openurl', ID, url); break; } catch (e) { if (i > 7) throw e; await sleep(20000); } return until(() => info && info.x, 90000); };
  // 先在空白页上点两下，算出网页里的坐标对应屏幕上哪里
  execFileSync('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', ID], { timeout: 60000 }); const w = (await until(() => { const l = mouse('win', 'Simulator').split('\n')[0]; return l && l.split(' ').map(Number); }, 180000)); if (!w) throw new Error('模拟器的窗口没出来'); console.log('模拟器窗口 左 上 宽 高：' + w.join(' '));
  if (!await open('/__blank', 99)) throw new Error('空白页没打开'); await sleep(8000); const pt = {}; for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.5], [0.35, 0.4], [0.35, 0.4]]) { const n0 = info.x.n, x = w[0] + w[2] * fx, y = w[1] + w[3] * fy; mouse('tap', x, y); if (await until(() => info.x.n > n0, 15000)) pt[fx] = [x, y, ...info.x.at]; await sleep(1500); }
  if (!pt[0.5] || !pt[0.35]) { try { execFileSync('screencapture', ['-x', `${OUT}/tap_屏幕.png`], { timeout: 20000 }); } catch {} console.log(`  没测成：点了模拟器的窗口，页面没收到（收到 ${Object.keys(pt).length} 处）`); process.exit(0); }
  const [p, q] = [pt[0.5], pt[0.35]], kx = (q[2] - p[2]) / (q[0] - p[0]), ky = (q[3] - p[3]) / (q[1] - p[1]); map = (x, y) => [p[0] + (x - p[2]) / kx, p[1] + (y - p[3]) / ky]; console.log(`网页里 1 个点 = 屏幕上 ${(1 / kx).toFixed(2)}×${(1 / ky).toFixed(2)}`);
  const run = async (path, t, name) => { if (!await open(path, t)) throw new Error('页面没打开'); for (let i = 0; i < 6; i++) { const r = await until(() => info.x.k >= info.x.of || (info.x.el && info.x), 60000); if (!r) throw new Error(`第 ${info.x.k + 1} 样东西没出来`); if (info.x.k >= info.x.of) break; await sleep(4000); const k = info.x.k, size = info.x.el; if (!size) continue; run.size = size[2]; mouse('tap', ...map(size[0], size[1])); await until(() => info.x.k > k, 12000); } await sleep(6000); shot(name); if (info.x.k < info.x.of) throw new Error('点了没反应'); return info.x; };
  for (const [i, [name, path, , kind]] of TESTS.entries()) { if (ONLY && !name.includes(ONLY)) continue; try {
    const a = await run(path, i, name); let d = a.out; if (!d) throw new Error('点完没有该有的结果');
    if (kind === 'zoom') { const b = await run(path, i + '_old', name + ' 去掉设置'); d = `字号 ${run.size}，现在${a.out}，去掉 maximum-scale ${b.out}`; if (!/放大到 1 倍/.test(a.out)) throw new Error(d); }
    ok++; console.log(`  对 ${name}：${d}`);
  } catch (e) { bad++; console.log(`FOUND [用不了] iPhone 上的 Safari ${name} | ${String(e.message).slice(0, 400)}；${info && info.x ? JSON.stringify(info.x).slice(0, 260) : '页面没报过平安'}`); shot('不对_' + name); } }
  console.log(`结果：手指点 ${ok} 项对，${bad} 项不对`); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
