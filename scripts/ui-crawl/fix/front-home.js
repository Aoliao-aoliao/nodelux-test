// 首页：三网切换目标只列这台正在测的；「自定义样式」开关关了就是关了、还能再打开；先选地区再用工具栏，地区还在；流量按半年付费周期算时写「半年」；面板重启时反向代理回 404，恢复后接着更新。
require('./lib')(async (t) => {
  const a = await t.open(); await a.goto('about:blank'); const S = t.SID, sidOf = (n) => t.rows(`select sid from servers where name='${n}'`)[0].sid, hk = sidOf('香港机');
  const api = async (u, b, m) => { const r = await t.api(a, u, b, m); t.must(r.success, `${u} 没成功：${JSON.stringify(r).slice(0, 300)}`); return r.data; };
  const home = async (p, view) => { await p.goto(t.BASE + '/'); await t.until(p, /香港机/, 30000); await p.locator(`button[aria-label="${view}"]:visible`).first().click(); await p.waitForTimeout(800); };
  const eq = (x, y) => [...x].sort().join('、') === [...y].sort().join('、');

  // ---------- 三网切换目标 ----------
  // 数据库里这台节点在测的 TCPing / Ping 目标
  const testing = (sid) => t.rows(`select name from nq_targets where test_type!='http' and (mode!='specific' or id in (select target_id from nq_bind where sid='${sid}'))`).map((x) => x.name);
  const only = (name, port, sid) => ({ name, host: '127.0.0.1', port, test_type: 'tcping', address_family: 'auto', mode: 'specific', node_ids: [sid], isp: 'telecom', description: '' });
  const popup = (p) => p.locator('.isp-picker');
  // 弹窗里列出来的全部目标（「其他目标」也展开）
  const listed = async (p) => { const k = popup(p); await k.locator('.isp-picker-list').waitFor(); await p.waitForTimeout(500); const m = k.locator('.isp-picker-other-toggle'); if (await m.count() && /其他目标/.test(await m.innerText())) await m.click(); return (await k.locator('.isp-picker-opt-name').allInnerTexts()).map((x) => x.trim()); };
  const onCard = async (p) => { await home(p, '卡片视图'); const n = t.btn(p, /^三网$/); if (await n.count()) await n.click(); await p.waitForTimeout(800); const k = p.locator(`.server-card[data-sid="${S}"]`).first(); await k.hover(); await k.locator('button.isp-mode-trigger[data-isp="telecom"]').click(); /* 鼠标移到卡片上才出现 */ return listed(p); };
  await t.step('5 切换目标的弹窗只列这台正在测的，选了真的换过去', async (open) => {
    await api('/api/admin/monitor/targets', only('只测香港机的线路', 18142, hk)); await api('/api/admin/monitor/targets', only('只测本机的线路', 18143, S)); const p = await open();
    const l = await onCard(p), w = testing(S); t.must(eq(l, w), `这台在测的是 ${w.join('、')}，弹窗列的是 ${l.join('、')}`);
    await home(p, '列表视图'); await p.locator(`.ds-list-row[data-sid="${hk}"] .ds-list-isp-item[data-carrier="telecom"]`).first().click(); const l2 = await listed(p), w2 = testing(hk); t.must(eq(l2, w2), `香港机在测的是 ${w2.join('、')}，弹窗列的是 ${l2.join('、')}`);
    await onCard(p); await popup(p).locator('.isp-picker-opt').filter({ hasText: '只测本机的线路' }).click(); await t.wait(async () => /已生效/.test(await popup(p).innerText()), '没有提示已生效');
    const id = t.rows("select id from nq_targets where name='只测本机的线路'")[0].id, kv = JSON.parse(t.rows("select v from nq_kv where k='isp'")[0].v); t.must((kv.nodes[S]?.overrides?.telecom || []).join() === id, '数据库里没存上：' + JSON.stringify(kv.nodes[S]));
    return l.join('、');
  });
  await t.step('5 锁定的目标后来不测这台了：弹窗不再说「已锁定」', async (open) => {
    await api('/api/admin/monitor/targets/' + t.rows("select id from nq_targets where name='只测本机的线路'")[0].id, only('只测本机的线路', 18143, hk), 'PUT'); const p = await open();
    const l = await onCard(p), w = testing(S), s = (await popup(p).innerText()).replace(/\s+/g, ' '); t.must(eq(l, w), `这台在测的是 ${w.join('、')}，弹窗列的是 ${l.join('、')}`); t.must(!/已锁定/.test(s), '这条线路已经不测这台了，弹窗还写着：' + s.slice(0, 160));
  });

  await t.step('新 连着选两条线路、还没存完就关掉弹窗：两条都存上了', async (open) => {
    for (const [n, port] of [['连点甲', 18144], ['连点乙', 18145]]) await api('/api/admin/monitor/targets', only(n, port, S)); const ids = ['连点甲', '连点乙'].map((n) => t.rows(`select id from nq_targets where name='${n}'`)[0].id), p = await open(); await onCard(p);
    let free, asked = 0; const gate = new Promise((r) => { free = r; }); await p.route(/\/isp-targets$/, async (r) => { if (r.request().method() === 'PUT') { asked++; await gate; } await r.continue().catch(() => {}); });
    const pick = (n) => popup(p).locator('.isp-picker-opt').filter({ hasText: n }).click(); await pick('连点甲'); await t.wait(() => asked, '点了没有去保存'); await pick('连点乙'); await p.waitForTimeout(400); await popup(p).locator('.isp-picker-close').click(); await popup(p).waitFor({ state: 'detached' }); free();
    const saved = () => JSON.parse(t.rows("select v from nq_kv where k='isp'")[0].v).nodes[S]?.overrides?.telecom || []; await t.wait(() => ids.every((x) => saved().includes(x)), () => `存下来的是 ${saved().join('、')}，应该有 ${ids.join('、')}`);
  });

  // ---------- 自定义样式 ----------
  await t.step('9 关掉「自定义样式」：马上失效，换日夜、刷新都不会回来，访客也没有；还能再打开', async (open) => {
    await api('/api/admin/personalization', { personalization: { publicUserCustomCss: { enabled: true, css: 'body{outline:7px solid rgb(1, 2, 3)}' } } });
    const p = await open(), g = await open({ guest: true }), on = (q) => q.evaluate(() => getComputedStyle(document.body).outlineWidth === '7px'), saved = () => JSON.parse(t.rows("select v from settings where k='personalization'")[0]?.v || '{}').publicUserCustomCss?.enabled;
    const sw = p.locator('button[role=switch][aria-label="自定义样式"]'), menu = async () => { const k = p.locator('button[aria-label="主题与外观"]:visible').first(); if (await k.getAttribute('aria-expanded') !== 'true') await k.click(); await p.waitForTimeout(500); }, flip = async () => { await sw.click(); await p.waitForTimeout(1500); };
    await p.goto(t.BASE + '/'); await t.until(p, /香港机/, 30000); t.must(await on(p), '样式一开始就没生效'); await menu(); t.must(await sw.getAttribute('aria-checked') === 'true', '开关一开始不是开着的');
    await flip(); t.must(await sw.getAttribute('aria-checked') === 'false', '点了以后开关还是开着的'); t.must(!(await on(p)), '关了以后样式还在'); t.must(saved() === false, '没存进数据库：' + saved());
    for (const m of ['dark', 'light']) { await menu(); await p.locator(`[data-mode="${m}"]:visible`).first().click(); await p.waitForTimeout(800); t.must(!(await on(p)), `切到${m === 'dark' ? '夜间' : '日间'}模式，样式又回来了`); }
    await p.reload(); await t.until(p, /香港机/, 30000); t.must(!(await on(p)), '刷新后样式又回来了'); await g.goto(t.BASE + '/'); t.must(!(await on(g)), '访客还有这个样式');
    await menu(); t.must(await sw.count(), '刷新后找不到「自定义样式」开关，没法再打开'); await flip(); t.must(await sw.getAttribute('aria-checked') === 'true' && await on(p) && saved() === true, '再打开没有生效'); await g.reload(); t.must(await on(g), '再打开后访客没有样式');
  });

  // ---------- 页脚 ----------
  await t.step('新 页脚默认写着作者，点了到作者的 Telegram；站点还叫 Nodelux 时不会出现两个 Nodelux；后台能关掉', async (open) => {
    const g = await open({ guest: true });
    const links = async () => { await g.goto(t.BASE + '/'); await t.until(g, /香港机/, 30000); return g.locator('.ds-footer a').evaluateAll((l) => l.map((e) => [e.innerText.trim(), e.href])); };
    const a1 = await links(), me = a1.find((x) => x[0] === '作者：草丛'), n = a1.filter((x) => x[0] === 'Nodelux').length;
    t.must(me?.[1] === 'https://t.me/caocong_bot', '页脚没有作者，或者链接不对：' + JSON.stringify(a1)); t.must(n <= 1, `页脚有 ${n} 个 Nodelux`); t.must(a1.some((x) => /cccw\.xyz/.test(x[1])), '页脚没有官网链接');
    const set = (v) => api('/api/admin/personalization', { personalization: { footer: { showCredits: v } } });
    await set(false); const a2 = await links(); await set(true); t.must(!a2.some((x) => /作者/.test(x[0])) && a2.length === a1.length - 1, '关掉以后页脚是：' + JSON.stringify(a2));
  });

  // ---------- 地区筛选 ----------
  await t.step('13 先选地区，再排序、选分组、选标签、搜索、换视图、展开工具栏，地区还在；点空白处才取消', async (open) => {
    const gid = t.rows("select id from groups where name='亚太'")[0].id; await api(`/admin/servers/${hk}/edit`, { group_ids: [gid], data: { location: { manual: true, code: 'HK' } } }); await api(`/admin/servers/${sidOf('东京机')}/edit`, { data: { location: { manual: true, code: 'JP' } } }); await api(`/api/servers/${hk}/tags`, { name: '主力', color: '#6366f1' });
    const p = await open(); await home(p, '卡片视图'); const x = p.locator('a.region-tag[data-region="HK"]').first(), want = t.rows("select sid from servers where location_code='HK'").map((r) => r.sid), bad = [];
    const shown = () => p.evaluate(() => [...document.querySelectorAll('.server-card[data-sid],.ds-list-row[data-sid]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.sid)), active = () => x.evaluate((e) => e.classList.contains('active'));
    const still = async (w) => { await p.waitForTimeout(700); if (!(await active())) { bad.push(w); await x.click(); await p.waitForTimeout(500); } const s = await shown(); t.must(eq(s, want), `${w}以后显示了 ${s.length} 台，香港只有 ${want.length} 台`); };
    const use = async (id, item, w) => { if (!(await p.locator(item).first().isVisible())) { await p.locator(id).click(); await still('打开' + w); } t.must(await p.locator(item).first().isVisible(), `打开${w}后没有看到要点的那一项：` + await p.evaluate(() => ['#current-sort-text', '#current-group-text', '#current-tag-text', '#dashboard-dropdown-host', '#toolbar-inline-panel'].map((x) => x + '=' + (document.querySelector(x)?.innerText || '').replace(/\s+/g, ' ')).join('；'))); await p.locator(item).first().click(); await still('点' + w + '里的一项'); };
    try {
      await x.click(); await still('选香港'); t.must(!bad.length, '选不中地区');
      // 点图标的线条：点了以后图标换了样子，被点的那条线已经不在页面上了
      const stroke = async (sel) => { const at = await p.locator(sel + ' svg').first().evaluate((e) => { const w = e.querySelector('path'), q = w.getPointAtLength(w.getTotalLength() * 0.3), m = w.getScreenCTM(), x = q.x * m.a + m.e, y = q.y * m.d + m.f; return { x, y, hit: document.elementFromPoint(x, y)?.tagName }; }); t.must(at.hit === 'path', `${sel} 没点到图标的线条，点到的是 ${at.hit}`); await p.mouse.click(at.x, at.y); };
      for (let i = 0; i < 2; i++) { // 工具栏展开、收起两种样子各走一遍
        const flat = await p.locator('#dashboard-toolbar').getAttribute('data-toolbar-mode') === 'flat', clear = flat ? '.dashboard-panel-clear:visible' : '#tag-filter-clear';
        await use('#sort-dropdown-btn', '.sort-option[data-sort="name"]', '排序'); await use('#group-dropdown-btn', `.ms-item[data-id="${gid}"]`, '分组'); await use('#tag-filter-btn', '[data-tag-filter-name="主力"]', '标签'); await use('#tag-filter-btn', clear, '清除标签');
        if (flat) for (const w of ['打开搜索', '收起搜索']) { await stroke('.dashboard-panel-search-toggle:visible'); await still(w); }
        for (const v of ['列表视图', '卡片视图']) { await p.locator(`button[aria-label="${v}"]:visible`).first().click(); await still('换成' + v); }
        await p.keyboard.press('Escape'); await stroke('#toolbar-expand-btn'); await still(flat ? '收起工具栏' : '展开工具栏');
      }
    } catch (e) { e.message = (bad.length ? '这些操作把选好的地区取消了：' + bad.join('、') + '。之后又：' : '') + e.message; throw e; }
    t.must(!bad.length, '这些操作把选好的地区取消了：' + bad.join('、')); await p.mouse.click(3, 700); await p.waitForTimeout(600); t.must(!(await active()), '点空白处没有取消地区');
  });

  // ---------- 半年付 ----------
  await t.step('半年付：流量跟着账单周期算时写「半年」', async (open) => {
    await api(`/admin/servers/${S}/edit`, { expire_time: 1803340799, data: { billing: { price: 60, currency: 'USD', cycle: 'semiannual' }, traffic: { cycleSource: 'billing' } } }); const p = await open();
    const k = (await (await p.context().request.get(t.BASE + '/api/allnode_status')).json()).data[S].traffic_stats; t.must(k.period_type === 'semiannual', '接口给的周期是 ' + k.period_type);
    await home(p, '卡片视图'); const c = (await p.locator(`[id="${S}_TRAFFIC_LABEL"]`).innerText()).trim(); t.must(c === '半年', '卡片上写的是「' + c + '」'); await home(p, '列表视图'); const l = (await p.locator(`.ds-list-row[data-sid="${S}"] .ds-list-traffic .ds-list-sub`).innerText()).trim(); t.must(/半年/.test(l), '列表里写的是「' + l + '」'); return k.period_label;
  });
  // ---------- 面板重启 ----------
  await t.step('面板重启那一会反向代理回 404（Traefik 就是这样）：首页不停住，恢复后自己接着更新', async (open) => {
    t.expect(/404|WebSocket/); const p = await open({ guest: true }), live = []; let down = false, refused = 0;
    await p.routeWebSocket(/\/ws\/stats/, (ws) => { if (down) return ws.close({ code: 1011 }); ws.connectToServer(); live.push(ws); });
    await p.route('**/api/**', (r) => { if (!down) return r.continue(); if (/allnode_status/.test(r.request().url())) refused++; return r.fulfill({ status: 404, contentType: 'text/plain', body: '404 page not found' }); });
    await p.goto(t.BASE + '/'); await t.until(p, /香港机/, 30000); await t.wait(() => live.length > 0, '实时数据没有连上');
    down = true; for (const ws of live) await ws.close({ code: 1011 }).catch(() => {});
    await t.wait(() => refused > 0, '断开以后没有改用普通请求读数据', 90000); await p.waitForTimeout(1500); down = false;
    await api(`/admin/servers/${hk}/edit`, { name: '重启后的香港机' }); await t.until(p, /重启后的香港机/, 90000);
  });
});
