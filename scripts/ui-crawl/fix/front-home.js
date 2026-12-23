// 首页：三网切换目标只列这台正在测的；「自定义样式」开关关了就是关了、还能再打开；先选地区再用工具栏，地区还在；流量按半年付费周期算时写「半年」。
require('./lib')(async (t) => {
  const a = await t.open(), S = t.SID, hk = t.rows("select sid from servers where name='香港机'")[0].sid;
  const api = async (u, b, m) => { const r = await t.api(a, u, b, m); t.must(r.success, `${u} 没成功：${JSON.stringify(r).slice(0, 300)}`); return r.data; };
  const home = async (view) => { await a.goto(t.BASE + '/'); await t.until(a, /香港机/); await a.locator(`button[aria-label="${view}"]:visible`).first().click(); await a.waitForTimeout(800); };
  const eq = (x, y) => [...x].sort().join('、') === [...y].sort().join('、');

  // ---------- 三网切换目标 ----------
  // 数据库里这台节点在测的 TCPing / Ping 目标
  const testing = (sid) => t.rows(`select name from nq_targets where test_type!='http' and (mode!='specific' or id in (select target_id from nq_bind where sid='${sid}'))`).map((x) => x.name);
  const add = (name, sid) => api('/api/admin/monitor/targets', { name, host: '127.0.0.1', port: 18141, test_type: 'tcping', address_family: 'auto', mode: 'specific', node_ids: [sid], isp: 'telecom', description: '' });
  const pick = a.locator('.isp-picker'), listed = async () => { await pick.locator('.isp-picker-list').waitFor(); await a.waitForTimeout(500); const m = pick.locator('.isp-picker-other-toggle'); if (await m.count() && /其他目标/.test(await m.innerText())) await m.click(); return (await pick.locator('.isp-picker-opt-name').allInnerTexts()).map((x) => x.trim()); };
  const onCard = async () => { await home('卡片视图'); const n = t.btn(a, /^三网$/); if (await n.count()) await n.click(); await a.waitForTimeout(800); await a.locator(`.server-card[data-sid="${S}"] button.isp-mode-trigger[data-isp="telecom"]`).first().click(); return listed(); };
  await t.step('5 切换目标的弹窗只列这台正在测的，选了真的换过去', async () => {
    await add('只测香港机的线路', hk); await add('只测本机的线路', S);
    const l = await onCard(), w = testing(S); t.must(eq(l, w), `这台在测的是 ${w.join('、')}，弹窗列的是 ${l.join('、')}`);
    await home('列表视图'); await a.locator(`.ds-list-row[data-sid="${hk}"] .ds-list-isp-item[data-carrier="telecom"]`).first().click(); const l2 = await listed(), w2 = testing(hk); t.must(eq(l2, w2), `香港机在测的是 ${w2.join('、')}，弹窗列的是 ${l2.join('、')}`);
    await onCard(); await pick.locator('.isp-picker-opt').filter({ hasText: '只测本机的线路' }).click(); await t.wait(async () => /已生效/.test(await pick.innerText()), '没有提示已生效');
    const id = t.rows("select id from nq_targets where name='只测本机的线路'")[0].id, kv = JSON.parse(t.rows("select v from nq_kv where k='isp'")[0].v); t.must((kv.nodes[S]?.overrides?.telecom || []).join() === id, '数据库里没存上：' + JSON.stringify(kv.nodes[S]));
    return l.join('、');
  });
  await t.step('5 锁定的目标后来不测这台了：弹窗不再说「已锁定」', async () => {
    const x = t.rows("select id from nq_targets where name='只测本机的线路'")[0].id; const r = await t.api(a, '/api/admin/monitor/targets/' + x, { name: '只测本机的线路', host: '127.0.0.1', port: 18141, test_type: 'tcping', address_family: 'auto', mode: 'specific', node_ids: [hk], isp: 'telecom', description: '' }, 'PUT'); t.must(r.success, JSON.stringify(r).slice(0, 300));
    const l = await onCard(), w = testing(S), s = await pick.innerText(); t.must(eq(l, w), `这台在测的是 ${w.join('、')}，弹窗列的是 ${l.join('、')}`); t.must(!/已锁定/.test(s), '这条线路已经不测这台了，弹窗还写着：' + s.replace(/\s+/g, ' ').slice(0, 160));
  });

  // ---------- 自定义样式 ----------
  await t.step('9 关掉「自定义样式」：马上失效，换日夜、刷新都不会回来，访客也没有；还能再打开', async () => {
    await api('/api/admin/personalization', { personalization: { publicUserCustomCss: { enabled: true, css: 'body{outline:7px solid rgb(1, 2, 3)}' } } });
    const g = await t.open({ guest: true }), on = (p) => p.evaluate(() => getComputedStyle(document.body).outlineWidth === '7px'), saved = () => JSON.parse(t.rows("select v from settings where k='personalization'")[0]?.v || '{}').publicUserCustomCss?.enabled;
    const sw = a.locator('button[role=switch][aria-label="自定义样式"]'), menu = async () => { await a.mouse.move(700, 700); await a.waitForTimeout(500); if (!(await sw.isVisible())) await a.locator('button[aria-label="主题与外观"]:visible').first().click(); await a.waitForTimeout(500); }, flip = async () => { await sw.click(); await a.waitForTimeout(1500); };
    await a.goto(t.BASE + '/'); await t.until(a, /香港机/); t.must(await on(a), '样式一开始就没生效'); await menu(); t.must(await sw.getAttribute('aria-checked') === 'true', '开关一开始不是开着的');
    await flip(); t.must(await sw.getAttribute('aria-checked') === 'false', '点了以后开关还是开着的'); t.must(!(await on(a)), '关了以后样式还在'); t.must(saved() === false, '没存进数据库：' + saved());
    for (const m of ['dark', 'light']) { await menu(); await a.locator(`[data-mode="${m}"]:visible`).first().click(); await a.waitForTimeout(800); t.must(!(await on(a)), `切到${m === 'dark' ? '夜间' : '日间'}模式，样式又回来了`); }
    await a.reload(); await t.until(a, /香港机/); t.must(!(await on(a)), '刷新后样式又回来了'); await g.goto(t.BASE + '/'); t.must(!(await on(g)), '访客还有这个样式');
    await menu(); t.must(await sw.count(), '刷新后找不到「自定义样式」开关，没法再打开'); await flip(); t.must(await sw.getAttribute('aria-checked') === 'true' && await on(a) && saved() === true, '再打开没有生效'); await g.reload(); t.must(await on(g), '再打开后访客没有样式');
  });

  // ---------- 地区筛选 ----------
  await t.step('13 先选地区，再排序、选分组、选标签、换视图、展开工具栏，地区还在；点空白处才取消', async () => {
    const gid = t.rows("select id from groups where name='亚太'")[0].id; await api(`/admin/servers/${hk}/edit`, { group_ids: [gid], data: { location: { manual: true, code: 'HK' } } }); await api(`/admin/servers/${t.rows("select sid from servers where name='东京机'")[0].sid}/edit`, { data: { location: { manual: true, code: 'JP' } } });
    await api(`/api/servers/${hk}/tags`, { name: '主力', color: '#6366f1' }); await home('卡片视图');
    const x = a.locator('a.region-tag[data-region="HK"]').first(), want = t.rows("select sid from servers where location_code='HK'").map((r) => r.sid), bad = [];
    const shown = () => a.evaluate(() => [...document.querySelectorAll('.server-card[data-sid],.ds-list-row[data-sid]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.sid)), active = () => x.evaluate((e) => e.classList.contains('active'));
    const still = async (w) => { await a.waitForTimeout(700); if (!(await active())) { bad.push(w); await x.click(); await a.waitForTimeout(500); } const s = await shown(); t.must(eq(s, want), `${w}以后显示了 ${s.length} 台，香港只有 ${want.length} 台`); };
    await x.click(); await still('选了香港'); t.must(!bad.length, '选不中地区');
    const use = async (id, item, w) => { if (!(await a.locator(item).first().isVisible())) await a.locator(id).click(); await still('打开' + w); await a.locator(item).first().click(); await still('选了' + w); };
    for (const flat of [false, true]) {
      await use('#sort-dropdown-btn', '.sort-option[data-sort="name"]', '排序'); await use('#group-dropdown-btn', `.ms-item[data-id="${gid}"]`, '分组'); await use('#tag-filter-btn', '[data-tag-filter-name="主力"]', '标签'); await a.locator(flat ? '.dashboard-panel-clear:visible' : '#tag-filter-clear').first().click(); await still('清除标签');
      for (const v of ['列表视图', '卡片视图']) { await a.locator(`button[aria-label="${v}"]:visible`).first().click(); await still('换成' + v); }
      await a.keyboard.press('Escape'); await a.locator('#toolbar-expand-btn').click(); await still(flat ? '收起工具栏' : '展开工具栏');
    }
    t.must(!bad.length, '这些操作把选好的地区取消了：' + bad.join('、')); await a.mouse.click(3, 700); await a.waitForTimeout(600); t.must(!(await active()), '点空白处没有取消地区');
  });

  // ---------- 半年付 ----------
  await t.step('半年付：流量跟着账单周期算时写「半年」', async () => {
    await api(`/admin/servers/${S}/edit`, { expire_time: 1803340799, data: { billing: { price: 60, currency: 'USD', cycle: 'semiannual' }, traffic: { cycleSource: 'billing' } } });
    const k = (await (await a.context().request.get(t.BASE + '/api/allnode_status')).json()).data[S].traffic_stats; t.must(k.period_type === 'semiannual', '接口给的周期是 ' + k.period_type);
    await home('卡片视图'); const c = (await a.locator(`[id="${S}_TRAFFIC_LABEL"]`).innerText()).trim(); t.must(c === '半年', '卡片上写的是「' + c + '」'); await home('列表视图'); const l = (await a.locator(`.ds-list-row[data-sid="${S}"] .ds-list-traffic .ds-list-sub`).innerText()).trim(); t.must(/半年/.test(l), '列表里写的是「' + l + '」'); return k.period_label;
  });
});
