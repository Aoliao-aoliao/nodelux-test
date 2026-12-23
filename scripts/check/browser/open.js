// 每一页在几种浏览器里各打开一遍（电脑宽度和手机宽度），记下：脚本错误、控制台错误、接口和文件失败、左右撑出屏幕、
// 和 Chromium 比位置大小差很多的元素、停在半路没播完的动画；截图拼在一起放到 OUT，方便人看。
// 用法：node open.js <面板地址> <密码>；环境变量 PAGES（逗号分开）、BROWSERS（默认 chromium webkit firefox，第一个当标准）、VIEWS（默认 desktop mobile）
const pw = require('playwright-core'), fs = require('fs'), { cut } = require('./cut');
const [,, BASE, PASS] = process.argv, OUT = process.env.OUT || '.', PHONE = pw.devices['iPhone 15'];
const NAMES = (process.env.BROWSERS || 'chromium webkit firefox').split(' '), VIEWS = (process.env.VIEWS || 'desktop mobile').split(' ');
const found = new Map(), note = (at, kind, d) => { const k = `[${kind}] ${at} | ${String(d).replace(/\s+/g, ' ').slice(0, 400)}`; found.set(k, (found.get(k) || 0) + 1); };
const probe = () => {
  const W = document.documentElement.clientWidth, over = [];
  if (document.scrollingElement.scrollWidth > W + 2) over.push(`整页能左右滑 ${document.scrollingElement.scrollWidth} > ${W}：` + [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > W + 2).slice(0, 3).map((e) => e.tagName.toLowerCase() + '.' + String(e.className?.baseVal ?? e.className).split(' ').slice(0, 2).join('.')).join(' > '));
  const seen = {}, box = {};
  for (const e of document.querySelectorAll('button,a,input,select,textarea,h1,h2,h3,[role=tab],[role=switch],[role=combobox],canvas,table,section,aside,nav,main,.ds-card')) {
    const r = e.getBoundingClientRect(); if (r.width < 3 || r.height < 3 || getComputedStyle(e).visibility === 'hidden') continue;
    const n = (e.getAttribute('aria-label') || (/^(SECTION|ASIDE|NAV|MAIN|TABLE|CANVAS)$/.test(e.tagName) || e.matches('.ds-card') ? String(e.className).split(' ')[0] : e.innerText) || e.placeholder || e.id || '').trim().replace(/\s+/g, ' ').replace(/[\d.:]+/g, '#').slice(0, 30);
    const k = e.tagName.toLowerCase() + ' ' + n; seen[k] = (seen[k] || 0) + 1; if (seen[k] > 3) continue;
    box[k + (seen[k] > 1 ? '*' + seen[k] : '')] = [r.left, r.top + scrollY, r.width, r.height].map(Math.round);
  }
  const bad = [...document.images].filter((i) => i.complete && !i.naturalWidth && i.getAttribute('src')).map((i) => i.getAttribute('src').slice(0, 120));
  return { over, box, bad, text: document.body.innerText.slice(0, 200) };
};
// 该播完却没播完的动画（一直循环的不算）
const stuck = () => document.getAnimations().filter((a) => a.playState !== 'finished' && a.playState !== 'idle' && a.effect?.getComputedTiming().endTime !== Infinity).map((a) => `${a.animationName || a.transitionProperty || '脚本动画'} 在 ${a.effect.target?.className?.baseVal ?? a.effect.target?.className ?? ''}`.slice(0, 80));
// 这台机器上的浏览器画不画得出毛玻璃（没有显卡时，有的浏览器会跳过）：黑白细条纹上盖一层，看糊没糊
const blurs = async (b) => { const p = await b.newPage({ viewport: { width: 200, height: 120 } }); await p.setContent('<style>body{margin:0;height:120px;background:repeating-linear-gradient(90deg,#000 0 4px,#fff 4px 8px)}div{position:absolute;inset:10px;-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}</style><div></div>'); await p.waitForTimeout(300); const g = require('pngjs').PNG.sync.read(await p.screenshot()); await p.close(); let lo = 255, hi = 0; for (let x = 80; x < 120; x++) { const v = g.data[(60 * g.width + x) * 4]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo < 120; };
(async () => {
  const B = {};
  for (const n of NAMES) B[n] = await pw[n].launch(n === 'chromium' ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } : n === 'firefox' ? { firefoxUserPrefs: { 'layout.css.backdrop-filter.force-enabled': true } } : {}); // 火狐没有显卡时默认不画毛玻璃
  for (const n of NAMES) console.log(`${n} ${B[n].version()}，毛玻璃${await blurs(B[n]) ? '画得出' : '画不出（这台机器没有显卡，不是页面的问题）'}`);
  const mk = async (n, v) => {
    const phone = { viewport: PHONE.viewport, deviceScaleFactor: 2, hasTouch: true, ...(n === 'firefox' ? {} : { isMobile: true }), ...(n === 'webkit' ? { userAgent: PHONE.userAgent } : {}) };
    const c = await B[n].newContext({ ...(v === 'mobile' ? phone : { viewport: { width: 1440, height: 900 } }), locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
    const r = await c.request.post(BASE + '/login', { data: { originalPassword: PASS } }); if (!r.ok()) note(n, '脚本', '登录失败 ' + r.status());
    return c;
  };
  const sid = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, C = {};
  for (const v of VIEWS) for (const n of NAMES) C[n + v] = await mk(n, v);
  const svc = (JSON.stringify(await (await C[NAMES[0] + VIEWS[0]].request.get(BASE + '/api/service-status')).json()).match(/"public_key":"([^"]+)"/) || [])[1] || 'none';
  for (const u of process.env.PAGES.replace(/@sid/g, sid).replace(/@svc/g, svc).split(',')) for (const v of VIEWS) {
    const at0 = `${u.replace(sid, '@sid')} ${v}`, got = {}, shots = [];
    await Promise.all(NAMES.map(async (n) => {
      const at = `${n} ${at0}`, guest = u === '/login';
      const c = guest ? await B[n].newContext({ ...(v === 'mobile' ? { viewport: PHONE.viewport, hasTouch: true } : { viewport: { width: 1440, height: 900 } }), locale: 'zh-CN' }) : C[n + v], p = await c.newPage();
      p.on('pageerror', (e) => note(at, '脚本错误', e.message + ' ' + (e.stack || '').split('\n').slice(0, 2).join(' ')));
      p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) note(at, m.type() === 'error' ? '控制台错误' : '控制台提醒', m.text()); });
      p.on('requestfailed', (r) => { if (!/abort|cancel|NS_BINDING/i.test(r.failure()?.errorText || '')) note(at, '加载失败', r.url().slice(0, 160) + ' ' + r.failure()?.errorText); });
      p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(BASE)) note(at, '接口 ' + r.status(), r.url().slice(BASE.length)); });
      try {
        await p.goto(BASE + u, { waitUntil: 'load', timeout: 30000 }); await p.waitForTimeout(u.includes('orbit') ? 9000 : 4500);
        if ((await p.evaluate(stuck).catch(() => [])).length) { await p.waitForTimeout(5000); const s = await p.evaluate(stuck); if (s.length) note(at, '动画没播完', `${s.length} 处：${[...new Set(s)].slice(0, 5).join('、')}`); }
        got[n] = await p.evaluate(probe);
        for (const x of got[n].over) note(at, '撑出屏幕', x); for (const x of await p.evaluate(cut)) note(at, '字被切掉', x); for (const x of got[n].bad) note(at, '图片打不开', x);
        if (got[n].text.trim().length < 20) note(at, '页面是空的', JSON.stringify(got[n].text));
        const f = `${u.replace(/[^\w]+/g, '_')}.${v}.${n}.png`; await p.screenshot({ path: `${OUT}/${f}`, timeout: 20000 }); shots.push([n, f]);
      } catch (e) { note(at, '打不开', e.message.split('\n')[0]); }
      if (guest) await c.close(); else await p.close();
    }));
    const a = got[NAMES[0]]?.box || {};
    for (const n of NAMES.slice(1)) {
      const b = got[n]?.box || {}, d = [], miss = Object.keys(a).filter((k) => !b[k] && !/#/.test(k)), more = Object.keys(b).filter((k) => !a[k] && !/#/.test(k));
      for (const k of Object.keys(a)) if (b[k]) { const [x, y, w, h] = a[k], [X, Y, w2, h2] = b[k]; const s = Math.abs(X - x) + Math.abs(w2 - w) + Math.abs(h2 - h) * 1.5 + Math.max(0, Math.abs(Y - y) - 40); if (s > Math.max(24, w * 0.12)) d.push([s, `${k} ${x},${y} ${w}×${h} → ${X},${Y} ${w2}×${h2}`]); }
      if (miss.length || more.length) note(`${n} ${at0}`, '元素不一样', `少了 ${miss.length}：${miss.slice(0, 6).join('、')}；多了 ${more.length}：${more.slice(0, 6).join('、')}`);
      if (d.length) note(`${n} ${at0}`, '排版不同', `${d.length} 处：` + d.sort((p, q) => q[0] - p[0]).slice(0, 5).map((x) => x[1]).join('；'));
    }
    // 三张图拼成一张
    const p = await C[NAMES[0] + VIEWS[0]].newPage(); shots.sort((x, y) => NAMES.indexOf(x[0]) - NAMES.indexOf(y[0]));
    const w = v === 'mobile' ? 393 : 960; await p.setViewportSize({ width: w * shots.length + 8 * shots.length, height: v === 'mobile' ? 690 : 630 });
    await p.setContent(`<body style="margin:0;display:flex;gap:8px;background:#f0f">${shots.map(([n, f]) => `<div><div style="font:14px sans-serif;background:#ff0">${n}</div><img style="width:${w}px" src="data:image/png;base64,${fs.readFileSync(`${OUT}/${f}`).toString('base64')}"></div>`).join('')}</body>`);
    await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/side_${u.replace(sid, 'sid').replace(/[^\w]+/g, '_')}.${v}.jpg`, type: 'jpeg', quality: 72 }); await p.close();
    for (const [, f] of shots) fs.unlinkSync(`${OUT}/${f}`);
  }
  for (const n of NAMES) await B[n].close();
  for (const [k, n] of [...found].sort()) console.log('FOUND ' + k + (n > 1 ? ' ×' + n : ''));
  console.log(`结果：发现 ${found.size} 条`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
