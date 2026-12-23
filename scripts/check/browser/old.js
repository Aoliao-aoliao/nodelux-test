// 旧版浏览器打开关键页面会看到什么：不许白屏、不许报错；缺了 color-mix 或 :has 的版本还要看到「浏览器版本太旧」。
// 用旧版 Playwright 镜像跑（plan.js 里的 old）。用法：node old.js <面板地址> <密码>；密码没用到，登录用 seed.sh 留下的 cookie
const pw = require('playwright-core'), fs = require('fs');
const [,, BASE] = process.argv, OUT = process.env.OUT || '.';
const found = new Set(), note = (at, kind, d) => found.add(`[${kind}] ${at} | ${String(d).replace(/\s+/g, ' ').slice(0, 300)}`);
const sid = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const PAGES = ['/login', '/', `/stats/${sid}/#status`, `/stats/${sid}/#network-quality`, `/stats/${sid}/#terminal`, '/network-quality', '/service-status', '/theme/orbit', '/admin/dashboard', '/admin/servers', `/admin/servers/${sid}`, '/admin/notification', '/admin/personalization', '/admin/settings'];
const cookies = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => ({ name: x[5], value: x[6], domain: '127.0.0.1', path: '/' }));
// iOS 16 的 Safari 碰到「混色 color-mix 里用 currentColor」会整页崩溃，样式里不能有
const dist = __dirname + '/../../../web/dist/_nlx/next';
for (const f of fs.readdirSync(dist).filter((x) => x.endsWith('.css'))) for (const m of fs.readFileSync(`${dist}/${f}`, 'utf8').matchAll(/([^{}]*)\{[^{}]*color-mix\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*currentcolor/gi)) note(f, '样式', `混色里用了 currentColor：${m[1]}`);
(async () => {
  for (const n of ['chromium', 'webkit', 'firefox']) {
    let b; try { b = await pw[n].launch(); } catch (e) { note(n, '脚本', '开不了：' + e.message.split('\n')[0]); continue; }
    const ver = b.version(), at0 = `${n} ${ver}`, row = []; let old = false, lack = '';
    for (const u of PAGES) {
      const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' }); if (u !== '/login') await c.addCookies(cookies);
      const p = await c.newPage(), errs = new Set(), at = `${at0} ${u.replace(sid, '@sid')}`; p.on('pageerror', (e) => errs.add(e.message.split('\n')[0])); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebGL|ws:\/\/|Content-Security-Policy directive 'worker-src'/.test(m.text())) errs.add('控制台 ' + m.text().split('\n')[0].slice(0, 160)); });
      try {
        await p.goto(BASE + u, { waitUntil: 'load', timeout: 30000 }); await p.waitForTimeout(u.includes('orbit') ? 7000 : 4000);
        const s = await p.evaluate(() => ({ text: (document.getElementById('ds-root') || document.getElementById('ds-admin-root') || document.querySelector('.orbit-page') || document.body).innerText.replace(/\s+/g, ' ').trim().length, tip: /浏览器版本太旧/.test(document.body.innerText), mix: !!(window.CSS && CSS.supports('color', 'color-mix(in srgb, red, red)')), has: !!(window.CSS && CSS.supports('selector(:has(a))')) })); old = !s.mix || !s.has; lack = [s.mix ? '' : 'color-mix', s.has ? '' : ':has'].filter(Boolean).join('、');
        row.push(`${u.replace(sid, '@sid')} 字数 ${s.text}${s.tip ? ' 有提示' : ''}${errs.size ? ' 报错 ' + errs.size : ''}`);
        if (s.text < 40) note(at, '白屏', `${s.tip ? '有' : '没有'}提示；报错：${[...errs].slice(0, 3).join(' / ')}`);
        else if (errs.size) note(at, '脚本错误', [...errs].slice(0, 4).join(' / '));
        if (!old && s.tip) note(at, '不该提示', '这个版本样子是全的');
        if (old && !s.tip) note(at, '没有提示', '这个版本不认 ' + lack);
        await p.screenshot({ path: `${OUT}/${n}_${parseFloat(ver)}_${u.replace(sid, 'sid').replace(/[^\w]+/g, '_')}.jpg`, type: 'jpeg', quality: 60 });
      } catch (e) { note(at, '打不开', e.message.split('\n')[0]); }
      await c.close();
    }
    // 首页列表视图：同一处的长短两种写法只能露出一种
    const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', acceptDownloads: true }), p = await c.newPage(), both = []; let rows = 0;
    try {
      await c.addInitScript(() => localStorage.setItem('nodelux-home-view', 'list')); await c.addCookies(cookies); await p.goto(BASE + '/', { waitUntil: 'load', timeout: 30000 }); await p.waitForTimeout(3500);
      for (const width of [1440, 1280, 1100, 900, 700, 390]) { await p.setViewportSize({ width, height: 800 }); await p.waitForTimeout(700); const n = await p.evaluate(() => { const v = (e) => e && e.getClientRects().length && e.getBoundingClientRect().width > 1; return [...document.querySelectorAll('.ds-list-sub')].filter((e) => ['full', 'short', 'tiny'].filter((k) => v(e.querySelector('.ds-list-sub-' + k))).length > 1).length; }); if (n) both.push(`${width} 宽 ${n} 处`); rows = await p.evaluate(() => document.querySelectorAll('.ds-list-sub').length); }
      await p.screenshot({ path: `${OUT}/${n}_${parseFloat(ver)}_list.jpg`, type: 'jpeg', quality: 60 }); row.push(`首页列表（${rows} 处长短二选一）叠字：${both.join('、') || '没有'}`); if (!rows) note(at0 + ' 首页列表', '脚本', '没切到列表视图'); if (both.length && !old) note(at0 + ' 首页列表', '叠字', both.join('、'));
    } catch (e) { note(at0 + ' 首页列表', '打不开', e.message.split('\n')[0]); }
    // 下载：点完马上收回地址，旧一点的 Safari 会下载失败；页面里用的是晚点收回
    const get = async (late) => { const w = p.waitForEvent('download', { timeout: 10000 }).catch(() => null); await p.evaluate((x) => { const u = URL.createObjectURL(new Blob(['hello'.repeat(200000)])), a = document.createElement('a'); a.href = u; a.download = 'x.txt'; document.body.append(a); a.click(); a.remove(); if (x) setTimeout(() => URL.revokeObjectURL(u), 40000); else URL.revokeObjectURL(u); }, late); const d = await w; if (!d) return '没下载'; const f = await d.failure().catch((e) => e.message); if (f) return '失败 ' + f; const z = fs.statSync(await d.path()).size; return z === 1000000 ? '能下载' : `只有 ${z} 字节`; };
    try { await p.goto(BASE + '/login', { waitUntil: 'load' }); const a = await get(false), z = await get(true); row.push(`下载：马上收回地址${a}，晚点收回${z}`); if (z !== '能下载') note(at0 + ' 下载', '用不了', z); } catch (e) { note(at0 + ' 下载', '脚本', e.message.split('\n')[0]); }
    await c.close();
    console.log(`== ${at0}${old ? `（不认 ${lack}）` : ''}\n  ` + row.join('\n  ')); await b.close();
  }
  for (const k of [...found].sort()) console.log('FOUND ' + k);
  console.log(`结果：发现 ${found.size} 条`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
