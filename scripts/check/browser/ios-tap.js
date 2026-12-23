// iPhone 模拟器里的 Safari 真的用手指点几下：点输入框、下拉框时页面会不会自己放大，预设目标、复制、日期、弹窗里打字、网页终端、「添加到主屏幕」的提示这些点了有没有用，横着拿有没有东西被挡住。
// 系统的鼠标点模拟器的窗口（mac-mouse.swift），等于手指点。页面怎么遥控见 ios-remote.js。
// 用法：UDID=<模拟器> node ios-tap.js <面板地址> <编好的 mac-mouse>；TAP 只做名字对得上的（正则）
const { start, sleep, log, probe } = require('./ios-remote');
const [,, BASE, BIN] = process.argv, ID = process.env.UDID, ONLY = process.env.TAP || '', VER = process.env.VER;
// 找到要点的东西，算出它在屏幕上的位置。中心点看得见、上面没有别的东西盖着就不动页面，否则先滚到中间。
// 看得见的那一块从 pageTop - scrollY 开始：键盘弹出后 Safari 把页面往上推，推掉的那一截 getBoundingClientRect 已经减过了，再减 offsetTop 就会点到屏幕外面
const find = (css, words) => {
  const e = [...document.querySelectorAll(css)].find((x) => x.getClientRects().length && ((x.getAttribute('aria-label') || '') + ' ' + x.innerText).replace(/\s+/g, ' ').includes(words)); if (!e) return null;
  const v = visualViewport, seen = () => [v.pageLeft - scrollX, v.pageTop - scrollY];
  const at = () => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y), top = seen()[1]; return { x, y, why: y < top || y > top + v.height ? '看不见' : t && e.contains(t) ? '' : `被 ${t ? t.tagName + '.' + String(t.className?.baseVal ?? t.className).split(' ')[0] : '空白'} 盖着` }; };
  const a = at(); if (a.why) e.scrollIntoView({ block: 'center' }); const b = at(), [left, top] = seen();
  return { x: (b.x - left) * v.scale, y: (b.y - top) * v.scale, moved: !!a.why, size: getComputedStyle(e).fontSize, taps: window.__taps.length, d: `在 ${Math.round(b.x)},${Math.round(b.y)}，看得见的是 ${Math.round(top)}～${Math.round(top + v.height)}${b.why && '，' + b.why}` };
};
const WIDE = ['/', '/stats/@sid/#status', '/network-quality', '/admin/dashboard', '/admin/servers', '/admin/servers/@sid', '/admin/settings#basic'];
const view = () => { const v = visualViewport; return { zoom: Math.round(v.scale * 100) / 100, w: innerWidth, h: innerHeight, vh: Math.round(v.height), at: (document.activeElement || {}).tagName, taps: window.__taps.slice(-2), meta: (document.querySelector('meta[name=viewport]') || {}).content }; };
const body = () => document.body.innerText.replace(/\s+/g, ' ');
const TARGET = 'input[aria-label="目标域名或 IP"]';
// 输入框和预设列表的上边、下边，看得见的那一块
const geo = (css) => { const q = (x) => { const r = document.querySelector(x).getBoundingClientRect(); return [r.top, r.bottom].map(Math.round); }, v = visualViewport, top = v.pageTop - scrollY; return { box: q(css), list: q('.md-target-menu'), seen: [top, top + v.height].map(Math.round), d: `offsetTop ${Math.round(v.offsetTop)} pageTop ${Math.round(v.pageTop)} scrollY ${Math.round(scrollY)} innerHeight ${innerHeight}` }; };
// 记下键盘事件和发给服务器的内容
const spy = () => { if (window.__keys) return; const L = window.__keys = [], add = (x) => { if (L.length < 200) L.push(x); }; for (const t of ['keydown', 'beforeinput', 'input']) addEventListener(t, (e) => add(`${t} ${[e.key && JSON.stringify(e.key), e.inputType, e.data && JSON.stringify(e.data)].filter(Boolean).join(' ')}`), true); const s = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { if (!/^\{/.test(d)) add('发出 ' + JSON.stringify(String(d).slice(0, 60))); return s.call(this, d); }; };
(async () => {
  const S = await start(BASE); let ok = 0, bad = 0; await S.finger(BIN); const mouse = S.mouse, [W, H] = await S.js(() => [screen.width, screen.height]);
  // 点手机自己的键盘，按键位置按屏幕宽度算（英文键盘，只认小写字母和 \n 回车）。模拟器忙的时候偶尔会丢掉一下，页面没收到 keydown 就再点一次
  const keys = async (text) => {
    await S.js(spy); const k = (W - 6.6) / 10, up = H > 700 ? 72 : 0, rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'], n = () => S.js(() => window.__keys.filter((x) => x.startsWith('keydown')).length); let lost = 0;
    for (const c of text) { const r = rows.findIndex((x) => x.includes(c)), was = await n(); for (let i = 0; i < 3; i++) { if (i) lost++; if (c === '\n') await S.touch(W - 53, H - up - 28); else await S.touch([3.3, 3.3 + k / 2, 3.3 + k * 1.5][r] + k * (rows[r].indexOf(c) + 0.5), H - up - [190, 136, 82][r]); await sleep(500); if (await n() > was) break; } }
    return lost ? `（有 ${lost} 下没点上，补点了）` : '';
  };
  const tap = async (css, words = '', ms = 1500) => { let r = null; for (const t = Date.now(); !r && Date.now() - t < 20000;) { r = await S.js(find, css, words); if (!r) await sleep(500); } if (!r) throw new Error(`页面上没有 ${css} ${words}`); if (r.moved) { await sleep(700); r = await S.js(find, css, words); } for (let i = 0; i < 3; i++) { await S.tap(r.x, r.y); await sleep(ms); if (await S.js((n) => window.__taps.length > n, r.taps).catch(() => true)) return r; log(`  点 ${css} ${words}，页面没收到（${r.d}），再点一次`); } throw new Error(`点了三次 ${css} ${words}，页面都没收到（${r.d}）`); }; // 模拟器忙的时候偶尔会丢掉一下
  const step = async (name, fn) => { if (ONLY && !new RegExp(ONLY).test(name)) return; try { const d = await fn(), e = S.info ? S.info.e : []; if (e.length) throw new Error('页面报错：' + e.join('；')); ok++; log(`  对 ${name}：${d}`); } catch (e) { bad++; console.log(`FOUND [用不了] iOS ${VER} ${name} | ${String(e.message).slice(0, 1500)}`); await S.shot('不对 ' + name); } };
  const must = (c, m) => { if (!c) throw new Error(m); }, go = async (u, ms = 3500) => { if (await S.go(u) < 0) throw new Error('页面没打开'); await sleep(ms); };
  // 会不会放大：现在这样点一次，去掉 maximum-scale（修之前的样子）再点一次做对照
  for (const [name, u, css] of [['下拉框：网络质量的排序', '/network-quality', 'select[aria-label="排序"]'], ['输入框：服务器列表的搜索', '/admin/servers', 'input[placeholder^="搜索名称"]'], ['输入框：TCPing 的目标', '/stats/@sid/#manual-diagnosis/tcping', 'input[aria-label="目标域名或 IP"]']]) await step('点了不放大 ' + name, async () => {
    const r = {}; for (const k of ['现在', '去掉 maximum-scale']) { await go(u); if (k !== '现在') await S.js(() => { const v = document.querySelector('meta[name=viewport]'); v.setAttribute('content', v.content.replace(/,\s*maximum-scale=1/, '')); }); const t = await tap(css, '', 3500), v = await S.js(view); r[k] = v.zoom; r.size = t.size; r[k + '焦点'] = v.at; if (k === '现在') { must(/maximum-scale=1/.test(v.meta), '页面上没有 maximum-scale：' + v.meta); r.vh = `${v.h} → ${v.vh}`; } await S.shot(`${name} ${k}`); }
    const d = `字号 ${r.size}，现在 ${r['现在']} 倍（焦点在 ${r['现在焦点']}，键盘弹出后可见高度 ${r.vh}），去掉 maximum-scale 后 ${r['去掉 maximum-scale']} 倍`; must(r['现在'] === 1, d); return d;
  });
  await step('TCPing 的预设目标', async () => {
    await go('/stats/@sid/#manual-diagnosis/tcping'); await tap(TARGET, '', 4000); const { box, list, seen, d } = await S.js(geo, TARGET), at = `输入框 ${box.join('～')}，列表 ${list.join('～')}，看得见的是 ${seen.join('～')}（${d}）`; await S.shot('预设列表');
    const t = await tap('.md-target-choice'), v = await S.js((css) => document.querySelector(css).value, TARGET); await S.shot('预设目标 点了以后');
    must(list[0] >= box[1] - 2 || list[1] <= box[0] + 2, '列表盖住了输入框：' + at); must(list[0] >= seen[0] - 1 && list[1] <= seen[1] + 1, '列表有一截看不见：' + at); must(v, `点了预设目标（${t.d}），输入框还是空的`); return `${at}；点第一个，填进了 ${v}`;
  });
  await step('复制链接', async () => { await go('/network-quality?node=@sid', 5000); const tip = await S.js(() => [...document.querySelectorAll('.ds-tooltip')].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => e.innerText).join('、')); must(!tip, '没点就冒出了提示：' + tip); await tap('button[aria-label="复制链接"]', '', 800); const t = await S.js(body), b = (await S.sim('pbpaste', ID).catch((e) => '读不到：' + e.message)).trim(); await S.shot('复制链接'); must(/链接已复制/.test(t), '没有提示复制成功'); must(/network-quality\?/.test(b), '剪贴板里是 ' + b.slice(0, 100)); return b.replace(/^https?:\/\/[^/]+/, ''); });
  await step('日期选择：点日历里的一天', async () => { await go('/admin/servers/@sid#billing'); await tap('.admin-datetime-field:has(#srv-billing-expire-date) .admin-datetime-trigger'); await S.shot('日历'); await tap('.admin-datepicker-day[data-date$="-15"]'); const v = await S.js(() => [...document.querySelectorAll('input')].map((x) => x.value).filter((x) => /^\d{4}-\d{2}-15$/.test(x))[0] || ''); must(v, '点了 15 号，输入框没变'); return v; });
  await step('弹窗里打字再保存：新增分组', async () => {
    await go('/admin/groups'); await tap('button', '新增分组', 2500); await tap('#grp-name-input', '', 3000); const lost = await keys('phone'); await S.shot('弹窗里打字');
    const r = await S.js(() => { const v = visualViewport, top = v.pageTop - scrollY, on = (e) => { const b = e.getBoundingClientRect(); return b.top >= top - 1 && b.bottom <= top + v.height + 1; }; return { v: document.querySelector('#grp-name-input').value, box: on(document.querySelector('#grp-name-input')), save: on(document.querySelector('button[form="grp-editor-form"]')) }; });
    must(r.v.toLowerCase() === 'phone', `打了 phone，输入框里是 ${r.v}`); must(r.box, '打字的时候输入框被挡住了'); if (r.save) await tap('button[form="grp-editor-form"]', '', 4000); else { await keys('\n'); await sleep(4000); }
    const t = await S.js(body); await S.shot('弹窗里打字 保存以后'); must(!await S.js(() => !!document.querySelector('#grp-name-input')), '保存后弹窗还在：' + t.slice(0, 200)); must(t.includes(r.v), '列表里没有新分组'); return `键盘开着时输入框看得见，保存按钮${r.save ? '也看得见，点它' : '在键盘后面，按键盘上的回车'}，存好了${lost}`;
  });
  await step('「添加到主屏幕」的提示', async () => { await go('/', 500); await S.js(() => localStorage.removeItem('nodelux-pwa-snooze')); await go('/', 6000); const r = await S.js(() => { const e = document.querySelector('.ds-install'); if (!e) return null; const q = e.getBoundingClientRect(); return { box: [q.left, q.top, q.right, q.bottom, innerWidth, innerHeight].map(Math.round), text: e.innerText.replace(/\s+/g, ' ') }; }); must(r, '没弹出来'); await S.shot('添加到主屏幕'); const [l, , x, b, W, H] = r.box; must(l >= 0 && x <= W && b <= H, '提示伸到屏幕外 ' + r.box); await tap('.ds-install button', '关闭'); must(!await S.js(() => !!document.querySelector('.ds-install')), '点了关闭还在'); await go('/', 6000); must(!await S.js(() => !!document.querySelector('.ds-install')), '关掉以后重新打开又弹了'); return `${r.text}（左上右下 ${r.box.slice(0, 4)}，屏幕 ${W}×${H}），关掉后不再弹`; });
  await step('Safari 右下角的 ⋯ 里有没有「分享」（看截图）', async () => { await go('/', 3000); await S.touch(W - 58, H - 58); await sleep(2500); await S.shot('系统菜单'); await S.touch(60, 160); await sleep(1500); return `屏幕 ${W}×${H}`; });
  const term = () => [...document.querySelectorAll('.xterm-rows > div')].map((x) => x.innerText).join('\n').replace(/\u00a0/g, ' ').trim();
  await step('网页终端：连上', async () => { await go('/stats/@sid/#terminal', 6000); let t = ''; for (let i = 0; i < 20 && !/[$%#]\s*$/.test(t); i++) { t = await S.js(term); if (i === 4 && !t) for (const x of ['不安装，直接连接', '连接']) if (await S.js(find, 'button', x)) { await tap('button', x); break; } await sleep(1500); } await S.shot('终端连上'); must(/[$%#]\s*$/.test(t), '终端里没有出现提示符：' + (t || (await S.js(body)).slice(0, 300))); return JSON.stringify(t.split('\n').pop()); });
  const said = () => S.js(() => window.__keys.join('；')).catch(() => '读不到'), ONE = 'input[aria-label="单条命令"]', out = (t, cmd) => (t.split('$ ' + cmd + '\n')[1] || '').split('\n')[0].trim();
  await step('网页终端：点一下，用手机键盘打字', async () => { await tap('.terminal-xterm', '', 2500); const v = await S.js(view); await S.shot('终端键盘'); const lost = await keys('pwd\n'); await sleep(2500); const t = await S.js(term); await S.shot('终端打字'); must(/^\/Users\/\w+$/m.test(t), `打了 pwd 回车，终端里是：${t.slice(-300)}\n    页面收到的：${await said()}`); return `看到结果 ${t.match(/^\/Users\/\w+$/m)[0]}${lost}，页面 ${v.zoom} 倍，可见高度 ${v.h} → ${v.vh}`; });
  await step('网页终端：单条命令，点「运行」', async () => { await S.js(() => document.activeElement.blur()); await sleep(1500); /* 键盘挡着这个输入框，先收起来 */ await tap(ONE, '', 2500); const v = await S.js(view), lost = await keys('whoami'), typed = await S.js((css) => document.querySelector(css).value, ONE); await S.shot('单条命令 打好字'); must(typed === 'whoami', `打了 whoami，输入框里是 ${typed}\n    页面收到的：${await said()}`); await tap('.terminal-oneshot button[type=submit]', '', 5000); const t = await S.js(term); await S.shot('单条命令 点了运行'); must(/^\w+$/.test(out(t, 'whoami')), '点了「运行」，终端里是：' + t.slice(-300)); return `打的字没有变成大写，看到结果 ${out(t, 'whoami')}${lost}，页面 ${v.zoom} 倍`; });
  await step('网页终端：单条命令，按键盘上的回车', async () => { await S.js(() => document.activeElement.blur()); await sleep(1500); await tap(ONE, '', 2500); const lost = await keys('pwd\n'); await sleep(5000); const t = await S.js(term); await S.shot('单条命令 按回车'); const r = out(t.slice(t.lastIndexOf('单条命令')), 'pwd'); must(/^\/Users\/\w+$/.test(r), `按了回车，终端里是：${t.slice(-300)}\n    页面收到的：${await said()}`); return `看到结果 ${r}${lost}`; });
  await step('横着拿', async () => { // 左右两边有刘海和圆角
    await go('/__blank', 500); await mouse('key', 123, 'cmd'); await sleep(4000); const v = await S.js(view); must(v.w > v.h, `没转过来 ${v.w}×${v.h}`); const all = []; let edge = '';
    for (const u of WIDE) { await go(u, u.includes('orbit') ? 7000 : 3000); const r = await S.js(probe); edge = r.edge; await S.shot('横着 ' + u); if (r.out.length) all.push(`${u} ${r.out.slice(0, 5).join('、')}`); if (S.info.e.length) all.push(`${u} 报错 ${S.info.e.join(' / ')}`); }
    await mouse('key', 124, 'cmd'); await sleep(3000); must(!all.length, all.join('；').slice(0, 1500)); return `${WIDE.length} 页都没有东西被挡住，边上让出（上右下左）${edge}`;
  });
  console.log(`结果：手指点 ${ok} 项对，${bad} 项不对`); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
