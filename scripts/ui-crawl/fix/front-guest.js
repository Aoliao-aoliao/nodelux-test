// 后台关掉「访客查看节点详情」以后：首页、网络质量页不再留点了打不开的入口；早就开着的页面点进去说清楚原因；口令访客不会被反复要口令，分享链接照样能看。
// 另查：访客看网卡明细时写明是只给管理员看的。
require('./lib')(async (t) => {
  const a = await t.open(), S = t.SID, name = t.rows(`select name from servers where sid='${S}'`)[0].name;
  const set = async (v) => { const r = await t.api(a, '/api/admin/personalization', { personalization: v }); t.must(r.success, '改设置：' + JSON.stringify(r).slice(0, 300)); };
  const path = (p) => new URL(p.url()).pathname, get = async (p, u) => { const r = await p.context().request.get(t.BASE + u); return { status: r.status(), text: await r.text() }; };
  // 页面上看得见的、通往节点详情的链接
  const links = (p) => p.evaluate(() => [...document.querySelectorAll('a[href*="/stats/"]')].filter((x) => x.checkVisibility()).map((x) => `${x.getAttribute('href')}（${x.innerText.trim() || x.getAttribute('aria-label') || ''}）`));
  // 点节点名应该什么都不发生：还在原来的页面，没有报错
  const stays = async (p, el, at) => { await el.click(); await p.waitForTimeout(2000); t.must(path(p) === at, `点「${name}」跳到了 ${path(p)}：${(await t.text(p)).slice(0, 200)}`); };

  await t.step('24 访客看节点详情：网卡明细写明只给管理员看，管理员能看到', async (open) => {
    const g = await open({ guest: true }), dev = (r) => Object.keys(JSON.parse(r.text).data[S].stat?.net?.devices || {});
    await g.goto(`${t.BASE}/stats/${S}/`); await t.until(g, /网络设备明细仅管理员可见/, 20000); t.must(!/暂无网络设备数据/.test(await t.text(g)), '还写着「暂无网络设备数据」');
    t.must(!dev(await get(g, `/stats/${S}/latest`)).length, '接口把网卡明细给了访客'); const all = dev(await get(a, `/stats/${S}/latest`)); t.must(all.length, '管理员接口里也没有网卡');
    await a.goto(`${t.BASE}/stats/${S}/`); await t.wait(async () => { const s = await a.locator('#network-devices-table').innerText().catch(() => ''); return all.some((n) => s.includes(n)); }, '管理员页面上没有网卡 ' + all.join('、')); await a.goto('about:blank'); return '管理员看到 ' + all.join('、');
  });

  await t.step('4 页面早就开着，后台才关掉：点节点名写明不对访客开放，不是「加载失败」', async (open) => {
    const g = await open({ guest: true }); await g.goto(t.BASE + '/'); const x = g.locator(`[data-sid="${S}"] a.card-title-link:visible,[data-sid="${S}"] .ds-list-title a:visible`).first(); await x.waitFor(); await g.waitForTimeout(1500);
    await set({ nodeDetail: { guestVisible: false } }); t.expect(/GUEST_DETAIL_HIDDEN/);
    await x.click(); await t.until(g, /节点详情不对访客开放/); const s = await t.text(g); t.must(!/加载失败|重试/.test(s), '还写着：' + s.slice(0, 300));
  });
  await t.step('4 关掉以后：首页卡片、列表里的节点名只是文字，点了不跳走', async (open) => {
    const g = await open({ guest: true }); await g.goto(t.BASE + '/'); await t.until(g, new RegExp(name));
    for (const [v, sel] of [['卡片视图', '.server-card'], ['列表视图', '.ds-list-row']]) {
      await g.locator(`button[aria-label="${v}"]:visible`).first().click(); const row = g.locator(`${sel}[data-sid="${S}"]`).first(); await row.waitFor(); await g.waitForTimeout(800);
      const l = await links(g); await stays(g, row.getByText(name, { exact: true }).first(), '/'); t.must(!l.length, v + '里还有打不开的链接：' + l.join('、'));
    }
    t.must((await get(g, `/api/stats/${S}/detail`)).text.includes('GUEST_DETAIL_HIDDEN'), '接口没有拦'); await a.goto(t.BASE + '/'); await t.until(a, new RegExp(name)); t.must((await links(a)).length, '管理员的链接也没了'); await a.goto('about:blank');
  });
  await t.step('4 关掉以后：网络质量页（表格、卡片、抽屉）没有打不开的入口', async (open) => {
    const g = await open({ guest: true }), bad = [], look = async (w) => { const l = await links(g); if (l.length) bad.push(w + '里有 ' + l.join('、')); }; await g.goto(t.BASE + '/network-quality'); await g.locator(`tr[data-id="${S}"]`).waitFor(); await g.waitForTimeout(1500); await look('表格');
    await g.locator(`tr[data-id="${S}"] .nqb-node-name`).click(); const d = g.getByRole('dialog'); await d.waitFor(); await t.until(g, /延迟与丢包/); await g.waitForTimeout(2500); await look('抽屉'); if (/IP 质量/.test(await d.innerText())) bad.push('抽屉里还有「IP 质量」'); await g.keyboard.press('Escape'); await d.waitFor({ state: 'hidden' });
    await t.btn(g, /^卡片$/).click(); await g.locator('.nqc-identity').first().waitFor(); await g.waitForTimeout(1000); await look('卡片'); t.must(!bad.length, bad.join('；'));
    await g.locator('.nqc-identity a').filter({ hasText: name }).first().click(); await g.waitForTimeout(1500); t.must(path(g) === '/network-quality', '点卡片上的节点名跳到了 ' + path(g)); t.must(await d.isVisible(), '点卡片上的节点名没有打开抽屉');
  });

  await t.step('3 口令站点关掉访客详情：输一次口令就行，打开节点地址回首页，不会反复要口令', async (open) => {
    const r = await t.api(a, '/api/admin/v1/access-control/passphrase', { passphrase: 'open-sesame-1', enable: true }); t.must(r.success && r.data?.mode === 'passphrase', JSON.stringify(r).slice(0, 300));
    const link = (await t.api(a, '/api/admin/v1/stats-share-tokens', { sid: S, expiresInSec: 3600, remark: '口令站点' })).data.shareUrl;
    const g = await open({ guest: true }); await g.goto(t.BASE + '/'); t.must(path(g) === '/access/passphrase', '没有要口令：' + path(g)); await g.fill('#passphrase', 'open-sesame-1'); await g.keyboard.press('Enter'); await g.waitForURL(t.BASE + '/'); await t.until(g, new RegExp(name));
    await g.goto(`${t.BASE}/stats/${S}/`); t.must(path(g) === '/', '打开节点地址到了 ' + path(g)); await t.until(g, new RegExp(name)); const v = await get(g, `/api/stats/${S}/detail`); t.must(v.status === 403 && v.text.includes('GUEST_DETAIL_HIDDEN'), '接口说的是 ' + v.status + ' ' + v.text.slice(0, 200));
    const l = await links(g); t.must(!l.length, '首页还有打不开的链接：' + l.join('、'));
    const h = await open({ guest: true }); await h.goto(t.BASE + new URL(link).pathname + new URL(link).search); await t.until(h, /处理器/, 20000); return '分享链接照样能看';
  });
});
