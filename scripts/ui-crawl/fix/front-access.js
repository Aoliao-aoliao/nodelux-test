// 前台每一页：新面板什么都没有时、口令站点、私有站点，访客和管理员、手机和电脑、日间和夜间，都能打开，不报错，不用横着滚动。
require('./lib')(async (t) => {
  const NEW = 'http://127.0.0.1:18150', S = t.SID, a = await t.open(); await a.goto('about:blank');
  const VIEWS = [['电脑日间', { colorScheme: 'light' }], ['手机夜间', { mobile: true, colorScheme: 'dark', viewport: { width: 360, height: 740 }, timezoneId: 'America/New_York' }]];
  const short = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 260), at = (p) => { const u = new URL(p.url()); return u.pathname + u.search + u.hash; };
  // 打开一页，等它安静下来，返回看到的字和不对的地方
  const look = async (p, url, ms = 3500) => {
    const bad = [], onErr = (e) => bad.push('报错 ' + e.message.slice(0, 200)), onRes = (r) => { if (r.status() >= 500) bad.push(`${r.status()} ${r.url()}`); }; p.on('pageerror', onErr); p.on('response', onRes);
    await p.goto('about:blank'); const r = await p.goto(url); await p.waitForTimeout(ms);
    const v = await p.evaluate(() => ({ text: document.body.innerText, wide: document.documentElement.scrollWidth - innerWidth, busy: [...document.querySelectorAll('[class*=ds-skel-],.ds-state-lines')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 2).length })); p.off('pageerror', onErr); p.off('response', onRes);
    if (v.wide > 1) bad.push(`页面比屏幕宽 ${v.wide} 像素`); if (v.busy) bad.push(`还有 ${v.busy} 处一直在加载`); if (!v.text.trim()) bad.push('是空白的');
    return { status: r?.status(), at: at(p), text: short(v.text), bad };
  };
  const run = async (open, base, who, pages, expect) => {
    const all = [];
    for (const [name, o] of VIEWS) {
      const p = await open({ ...o, guest: true }); t.expect(/./);
      if (who === '管理员') { await p.goto(base + '/login'); await p.fill('input[type=password]', t.PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login')); }
      for (const u of pages) { const r = await look(p, base + u); console.log(`    ${name} ${who} ${u} -> ${r.status} ${r.at} | ${r.text}`); const e = [...r.bad, ...(expect ? expect(u, r) || [] : [])]; if (e.length) all.push(`${name} ${u}：${e.join('，')}`); }
    }
    t.must(!all.length, all.join('；'));
  };
  const FRONT = ['/', '/network-quality', '/service-status', '/stats/none/', '/theme/orbit'], FULL = ['/', '/network-quality', '/service-status', `/stats/${S}/`, `/stats/${S}/#network-quality`, `/stats/${S}/#ip-info`, '/theme/orbit'], OPEN = FULL.map((u) => (u === '/network-quality' ? u + '?range=1h' : u)); // 1 小时的每分钟更新一次，等得到

  await t.step('新面板什么都没有：访客打开每一页', async (open) => run(open, NEW, '访客', FRONT));
  await t.step('新面板什么都没有：管理员打开每一页', async (open) => run(open, NEW, '管理员', FRONT));
  await t.step('有节点的面板：访客打开每一页', async (open) => run(open, t.BASE, '访客', FULL));

  const mode = async (path, body) => { const r = await t.api(a, '/api/admin/v1/access-control/' + path, body); t.must(r.success, JSON.stringify(r).slice(0, 300)); };
  const opened = async (open) => { const l = []; for (const u of OPEN) { const p = await open({ guest: true }); await p.goto(t.BASE + u); await p.waitForTimeout(1500); l.push([u, p]); } return l; };
  await t.step('页面开着的时候改成口令访问：每一页都转到输口令，输对以后回到原来那一页', async (open) => {
    t.expect(/./); const l = await opened(open), bad = []; await mode('passphrase', { passphrase: 'open-sesame-1', enable: true });
    await new Promise((r) => setTimeout(r, 100000));
    for (const [u, p] of l) { const x = short(await t.text(p)); console.log(`    开着的 ${u} -> ${at(p)} | ${x}`); if (!at(p).startsWith('/access/passphrase')) { bad.push(`${u} 快两分钟了还停在 ${at(p)}：${x.slice(0, 120)}`); continue; } await p.fill('#passphrase', 'open-sesame-1'); await p.keyboard.press('Enter'); await p.waitForTimeout(3500); if (at(p) !== u) bad.push(`${u} 输对口令后到了 ${at(p)}`); }
    t.must(!bad.length, bad.join('；'));
  });
  await t.step('口令站点：没输口令打开每一页都要口令，输对以后回到那一页', async (open) => {
    t.expect(/./); const bad = []; for (const u of FULL) { const p = await open({ guest: true }); await p.goto(t.BASE + u); await p.waitForTimeout(800); if (!at(p).startsWith('/access/passphrase')) { bad.push(`${u} 没有要口令，到了 ${at(p)}`); continue; } await p.fill('#passphrase', 'open-sesame-1'); await p.keyboard.press('Enter'); await p.waitForTimeout(3000); if (at(p) !== u) bad.push(`${u} 输对口令后到了 ${at(p)}`); }
    t.must(!bad.length, bad.join('；'));
  });
  await t.step('页面开着的时候改成私有：每一页都转到登录', async (open) => {
    t.expect(/./); await mode('mode', { mode: 'public' }); const l = await opened(open), bad = []; await mode('mode', { mode: 'private' }); await new Promise((r) => setTimeout(r, 100000));
    for (const [u, p] of l) { const x = short(await t.text(p)); console.log(`    开着的 ${u} -> ${at(p)} | ${x}`); if (!at(p).startsWith('/login')) bad.push(`${u} 快两分钟了还停在 ${at(p)}：${x.slice(0, 120)}`); }
    await mode('mode', { mode: 'public' }); t.must(!bad.length, bad.join('；'));
  });
  await t.step('没登录时打开后台的某个标签：登录后回到那个标签', async (open) => {
    const p = await open({ guest: true }), u = '/admin/notification#events'; await p.goto(t.BASE + u); await p.waitForTimeout(1500); t.must(at(p).startsWith('/login'), '没有转到登录，到了 ' + at(p)); await p.fill('input[type=password]', t.PASS); await p.click('button[type=submit]'); await p.waitForURL((x) => !x.pathname.startsWith('/login')); await p.waitForTimeout(3000); t.must(at(p) === u, '登录后到了 ' + at(p));
  });
});
