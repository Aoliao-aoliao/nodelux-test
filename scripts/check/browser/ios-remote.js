// 遥控模拟器里的 Safari：页面每半秒来问一次「接下来干什么」，换页面、在页面里跑一段代码都走这里，不用 safaridriver（它在模拟器里常常连不上）。
// 第一页用 simctl openurl 打开；页面突然没声了（崩溃、卡死）也用它重新打开。登录用 seed.sh 留下的 cookie。
//   const S = await require('./ios-remote').start(面板地址, { css })      css 见 hook-proxy.js
//   S.go(路径)  打开一页，等它报平安，返回用了多少毫秒，-1 是一直没报    S.js(函数, ...参数)  在页面里跑，拿到返回值
//   S.guest = true  不带登录
//   probe 交给 S.js 跑：这一页有哪些东西伸出屏幕、被刘海和横条挡住
//   S.finger(编好的 mac-mouse)  打开模拟器的窗口，在空白页上点两下算好坐标，之后 S.tap(x, y) 点网页里的位置、S.touch(x, y) 点整个屏幕上的位置，等于手指点；S.mouse(...) 见 mac-mouse.swift
//   S.quiet()  多少毫秒没报平安了    S.loads  这一页被加载了几次（大于 1 就是崩溃后系统自己重开的）    S.shot(名字)  截图    S.sim(...)  跑 simctl
const fs = require('fs'), { execFile } = require('child_process');
const ID = process.env.UDID, OUT = process.env.OUT || 'out', PORT = 18150, U = `http://127.0.0.1:${PORT}`;
const sleep = exports.sleep = (ms) => new Promise((r) => setTimeout(r, ms)), T0 = Date.now();
exports.SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
exports.log = (x) => console.log(`[${String(Math.round((Date.now() - T0) / 1000)).padStart(4)} 秒] ${x}`);
const until = exports.until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = f(); if (v) return v; await sleep(200); } return null; };
// 页面里跑的：量刘海和横条有多宽，找伸出屏幕的、被挡住的
exports.probe = () => {
  const W = innerWidth, H = innerHeight, out = new Set(), d = document.createElement('div'); d.style.cssText = 'position:absolute;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.append(d);
  const s = getComputedStyle(d), [top, right, bottom, left] = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(parseFloat); d.remove();
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 24) + ' .' + String(e.className?.baseVal ?? e.className).split(' ')[0];
  const seen = (e, r) => { const x = Math.min(Math.max(r.left + r.width / 2, 1), W - 2), y = r.top + r.height / 2; if (y < 0 || y > H) return false; const t = document.elementFromPoint(x, y); return !!t && (e.contains(t) || t.contains(e)); };
  const clip = (e, r, own) => { let { left, right } = r; for (let x = own ? e : e.parentElement; x && x !== document.body; x = x.parentElement) { const c = getComputedStyle(x); if (/auto|scroll|hidden|clip/.test(c.overflowX)) { const q = x.getBoundingClientRect(); left = Math.max(left, q.left); right = Math.min(right, q.right); } if (c.position === 'fixed') break; } return { left, right, top: r.top, bottom: r.bottom, width: right - left, height: r.height }; };
  const fixed = (e) => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x); if (c.position === 'fixed' || (c.position === 'sticky' && c.bottom !== 'auto')) return x.getBoundingClientRect(); } return null; }; // 只贴着顶部的表头不算底部的东西
  const check = (e, r0, own) => { // own：量的是里面的字，字太长被自己这一格截成省略号的不算
    const r = clip(e, r0, own); if (r.width < 2 || r.height < 2 || r.right < 0 || r.left > W || getComputedStyle(e).visibility === 'hidden' || !seen(e, r)) return;
    if (r.right > W + 1) out.add('伸出右边 ' + name(e)); else if (right && r.right > W - right + 1) out.add('右边被挡 ' + name(e)); if (left && r.left < left - 1 && r.left >= 0) out.add('左边被挡 ' + name(e));
    const f = (top || bottom) && fixed(e); if (f && top && f.top < H / 2 && r.top < top - 1) out.add('上面被挡 ' + name(e)); if (f && bottom && f.bottom > H / 2 && r.bottom > H - bottom + 6 && r.top < H) out.add('底部被挡 ' + name(e));
  };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim() && n.parentElement && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName)) { const g = document.createRange(); g.selectNodeContents(n); check(n.parentElement, g.getBoundingClientRect(), true); }
  for (const e of document.querySelectorAll('button,input,select,textarea,a[href]')) check(e, e.getBoundingClientRect());
  const sw = document.scrollingElement.scrollWidth; if (sw > W + 1) out.add(`整页能左右滑 ${sw} > ${W} ` + [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > W + 1).slice(0, 3).map((e) => e.tagName + '.' + String(e.className?.baseVal ?? e.className).slice(0, 40)).join(' > '));
  for (const i of document.images) if (i.complete && !i.naturalWidth && i.getAttribute('src')) out.add('图片打不开 ' + i.getAttribute('src').slice(0, 100));
  // 还没播完的动画；同一页再量一次时，只算上次也没播完的那几个（数字一变，进度条就会重新播，不算）
  const was = window.__anim, run = document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getComputedTiming().endTime !== Infinity && a.currentTime < a.effect.getComputedTiming().endTime); window.__anim = new Set(run); const st = run.filter((a) => !was || was.has(a)).map((a) => `${a.animationName || a.transitionProperty || '脚本动画'} ${a.effect.target ? name(a.effect.target) : ''}${a.effect.pseudoElement || ''} 播到 ${Math.round(a.currentTime)}/${Math.round(a.effect.getComputedTiming().endTime)} 毫秒`);
  return { out: [...out], size: `${W}×${H}`, screen: `${screen.width}×${screen.height}`, zoom: Math.round(visualViewport.scale * 100) / 100, edge: [top, right, bottom, left].join(' '), st, full: (document.fullscreenEnabled ? '能全屏' : '不能全屏') + (document.querySelector('[data-orbit-action="fullscreen"]') ? '，有按钮' : '，没有按钮') };
};
exports.start = async (base, o = {}) => {
  fs.mkdirSync(OUT, { recursive: true });
  const cookie = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => `${x[5]}=${x[6]}`).join('; ');
  const S = { info: null, loads: 0, n: 0 }, codes = new Map(), wait = new Map(); let tag = '', last = 0, seen = 0, next = null, seq = 0, shots = 0;
  await require('./hook-proxy').open(base, PORT, {
    cookie: () => S.guest ? '' : cookie, css: o.css, page: (u) => { if (tag && u.includes(tag)) S.loads++; },
    alive: (x) => { if (!x.see) return; seen = Date.now(); const mine = tag && x.id.includes(tag); if (mine) { S.info = x; last = seen; } const c = next; if (c && (c.go ? !mine : mine)) { next = null; return c; } }, // 换页面的话交给旧页面，跑脚本的话交给新页面
    route: (q, s) => {
      const m = /^\/__run\/(\d+)/.exec(q.url); if (!m) return false; const id = +m[1]; if (q.method === 'GET') { s.setHeader('Content-Type', 'text/javascript; charset=utf-8'); s.end(codes.get(id) || ''); return true; }
      let b = ''; q.on('data', (x) => b += x).on('end', () => { s.end(); const f = wait.get(id); wait.delete(id); codes.delete(id); if (f) f(JSON.parse(b)); }); return true;
    },
  });
  S.sim = (...a) => new Promise((ok, no) => execFile('xcrun', ['simctl', ...a], { timeout: 90000, encoding: 'utf8', maxBuffer: 1 << 26 }, (e, out, err) => e ? no(new Error(String(err || e.message).replace(/\s+/g, ' ').slice(0, 240))) : ok(out)));
  S.quiet = () => last ? Date.now() - last : -1;
  S.open = async (url) => { for (let i = 0; i < 4; i++) { const t = Date.now(); try { await S.sim('openurl', ID, url); return; } catch (e) { exports.log(`  openurl 没成（${Date.now() - t} 毫秒）：${e.message}`); await sleep(10000); } } };
  S.go = async (path, ms = 60000) => {
    const [u, h] = path.replace('@sid', exports.SID).split('#'), t = Date.now(); tag = `__n=${++S.n}_`; const url = `${U}${u}${u.includes('?') ? '&' : '?'}${tag}${h ? '#' + h : ''}`; S.info = null; S.loads = 0; last = 0; next = null;
    if (t - seen < 3000) { next = { go: url }; if (await until(() => S.info, ms * 0.75)) return Date.now() - t; exports.log('  页面没换过去，改用 openurl'); next = null; }
    await S.sim('terminate', ID, 'com.apple.mobilesafari').catch(() => {}); await sleep(1500); await S.open(url); return await until(() => S.info, ms) ? Date.now() - t : -1;
  };
  S.js = async (f, ...args) => {
    const id = ++seq; codes.set(id, `(async function(){return await (${f}).apply(null,${JSON.stringify(args)})})().then(function(v){return{v:v}},function(e){return{e:String(e)}}).then(function(r){var x=new XMLHttpRequest;x.open('POST','/__run/${id}');x.send(JSON.stringify(r))})`);
    const p = new Promise((ok) => wait.set(id, ok)); next = { run: `/__run/${id}.js` }; const r = await Promise.race([p, sleep(40000)]); if (!r) { next = null; throw new Error('页面 40 秒没回话'); } if (r.e) throw new Error('页面里出错：' + r.e); return r.v;
  };
  S.shot = async (name) => { const f = `${OUT}/${String(++shots).padStart(3, '0')}_${name.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60)}.jpg`; await S.sim('io', ID, 'screenshot', '--type=jpeg', f).catch((e) => exports.log('  没截成图：' + e.message)); return f; };
  S.finger = async (bin) => {
    const mouse = (a) => new Promise((ok, no) => execFile(bin, a.map(String), { encoding: 'utf8', timeout: 30000 }, (e, out) => e ? no(e) : ok(out.trim())));
    S.mouse = (...a) => mouse(a).catch(async () => { exports.log(`  这台 mac 卡住了，鼠标 ${a[0]} 30 秒没反应，10 秒后再试一次`); await sleep(10000); return mouse(a); });
    execFile('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', ID]); let w = null; for (const t = Date.now(); !w && Date.now() - t < 120000;) { const l = (await S.mouse('win', 'Simulator')).split('\n')[0]; if (l) w = l.split(' ').map(Number); else await sleep(2000); }
    if (!w) throw new Error('模拟器的窗口没出来'); await sleep(4000); const win = async () => (await S.mouse('win', 'Simulator')).split('\n')[0].split(' ').map(Number);
    // 系统的提示都弹在屏幕正中间，会盖住手机、把点的那一下吃掉，所以先把手机拖到最左边
    for (let i = 0; i < 3 && (w = await win())[0] > 60; i++) { const x = w[0] + w[2] * 0.53, y = w[1] + 25; await S.mouse('drag', x, y, x - w[0] + 8, y + 6, 300, 300); await sleep(1500); } exports.log('模拟器窗口 左 上 宽 高：' + w.join(' ')); if (await S.go('/__blank', 120000) < 0) throw new Error('空白页没打开'); await sleep(2500);
    const pt = []; for (const [fx, fy] of [[0.5, 0.45], [0.35, 0.35]]) for (let i = 0, got = false; i < 5 && !got; i++) { const [x, y] = [w[0] + w[2] * fx, w[1] + w[3] * fy], n = await S.js(() => window.__taps.length); await S.mouse('tap', x, y); await sleep(1500); const t = await S.js((k) => window.__taps[k], n); if (t) { got = true; pt.push([x, y, t[0], t[1]]); } else exports.log('  点了窗口，网页没收到，再点'); } // 第一下常常只是关掉 Safari 自己的使用提示
    if (pt.length < 2) { execFile('screencapture', ['-x', `${OUT}/屏幕.png`]); await S.shot('点不到'); throw new Error('点了模拟器的窗口，页面没收到'); }
    const [p, q] = pt, kx = (q[2] - p[2]) / (q[0] - p[0]), ky = (q[3] - p[3]) / (q[1] - p[1]), H = await S.js(() => screen.height), top = H > 800 ? 62 : H > 700 ? 47 : 20; exports.log(`网页里 1 个点 = 电脑屏幕上 ${(1 / kx).toFixed(2)}×${(1 / ky).toFixed(2)}`);
    S.tap = (x, y) => S.mouse('tap', p[0] + (x - p[2]) / kx, p[1] + (y - p[3]) / ky); S.touch = (x, y) => S.tap(x, y - top); // 网页从状态栏下面开始
  };
  return S;
};
