// 旧版浏览器打开关键页面会看到什么：能用的版本不许报错，太旧的版本必须看到「请升级浏览器」，不能是白屏。
// 用旧版 Playwright 镜像跑（plan.js 里的 old）。用法：node old.js <面板地址> <密码>；密码没用到，登录用 seed.sh 留下的 cookie
const pw = require('playwright-core'), fs = require('fs');
const [,, BASE] = process.argv, OUT = process.env.OUT || '.';
const MIN = { chromium: 93, firefox: 92, webkit: 15.4 }; // 文档写的最低版本，低于它的只要求有提示
const found = new Set(), note = (at, kind, d) => found.add(`[${kind}] ${at} | ${String(d).replace(/\s+/g, ' ').slice(0, 300)}`);
const sid = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const PAGES = ['/login', '/', `/stats/${sid}/#status`, `/stats/${sid}/#network-quality`, `/stats/${sid}/#terminal`, '/network-quality', '/service-status', '/theme/orbit', '/admin/dashboard', '/admin/servers', `/admin/servers/${sid}`, '/admin/notification', '/admin/personalization', '/admin/settings'];
const cookies = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => ({ name: x[5], value: x[6], domain: '127.0.0.1', path: '/' }));
(async () => {
  for (const n of ['chromium', 'webkit', 'firefox']) {
    let b; try { b = await pw[n].launch(); } catch (e) { note(n, '脚本', '开不了：' + e.message.split('\n')[0]); continue; }
    const ver = b.version(), old = parseFloat(ver) < MIN[n], at0 = `${n} ${ver}`, row = [];
    for (const u of PAGES) {
      const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN' }); if (u !== '/login') await c.addCookies(cookies);
      const p = await c.newPage(), errs = new Set(), at = `${at0} ${u.replace(sid, '@sid')}`; p.on('pageerror', (e) => errs.add(e.message.split('\n')[0]));
      try {
        await p.goto(BASE + u, { waitUntil: 'load', timeout: 30000 }); await p.waitForTimeout(u.includes('orbit') ? 7000 : 4000);
        const s = await p.evaluate(() => ({ text: (document.getElementById('ds-root') || document.getElementById('ds-admin-root') || document.querySelector('.orbit-page') || document.body).innerText.replace(/\s+/g, ' ').trim().length, tip: /浏览器版本太旧/.test(document.body.innerText) }));
        row.push(`${u.replace(sid, '@sid')} 字数 ${s.text}${s.tip ? ' 有提示' : ''}${errs.size ? ' 报错 ' + errs.size : ''}`);
        if (s.text < 20 && !s.tip) note(at, '白屏', `没有提示；报错：${[...errs].slice(0, 3).join(' / ')}`);
        if (!old && errs.size) note(at, '脚本错误', [...errs].slice(0, 4).join(' / '));
        if (!old && s.tip) note(at, '不该提示', '这个版本应该能用');
        if (old && !s.tip) note(at, '没有提示', `字数 ${s.text}；报错：${[...errs].slice(0, 3).join(' / ')}`);
        await p.screenshot({ path: `${OUT}/${n}_${parseFloat(ver)}_${u.replace(sid, 'sid').replace(/[^\w]+/g, '_')}.jpg`, type: 'jpeg', quality: 60 });
      } catch (e) { note(at, '打不开', e.message.split('\n')[0]); }
      await c.close();
    }
    console.log(`== ${at0}${old ? '（低于最低版本）' : ''}\n  ` + row.join('\n  ')); await b.close();
  }
  for (const k of [...found].sort()) console.log('FOUND ' + k);
  console.log(`结果：发现 ${found.size} 条`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
