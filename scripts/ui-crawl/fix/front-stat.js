// 服务详情：切到 90 天没加载完就切回来，不会一直半透明。图表：图表程序下载到一半切走标签页，回来还能画出来。
// 节点详情：管理员打开没开启的页签时说清楚原因；没有历史时的提示；IP 归属查到了、代理和风险没查到时的提示。
const { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const p = await t.open(), S = t.SID, sql = (q) => execFileSync('sqlite3', ['-cmd', '.timeout 8000', t.D + '/data/nodelux.db', q], { encoding: 'utf8' });
  const json = async (u) => (await p.context().request.get(t.BASE + u)).json();

  await t.step('19 服务详情切到 90 天，没加载完又切回来：不会一直半透明', async () => {
    const key = (JSON.stringify(await json('/api/service-status')).match(/"public_key":"([^"]+)"/) || [])[1]; t.must(key, '没有公开的服务'); await p.goto(`${t.BASE}/service-status/services/${key}`); await p.locator('[data-detail-view=ready]').waitFor();
    const at = await p.locator('[data-range-tabs] [aria-selected=true]').getAttribute('data-range'), want = (await json(`/api/service-status/services/${key}?range=${at}`)), avail = (want.data || want).summary.availability; t.must(at !== '90d', '一开始就是 90 天');
    let go, asked = 0; const gate = new Promise((r) => { go = r; }); await p.route(/service-status\/services\/.*range=90d/, async (r) => { asked++; await gate; await r.continue().catch(() => {}); });
    const wrap = p.locator('.service-status-detail-track-wrap'), dim = () => wrap.evaluate((e) => e.classList.contains('opacity-50') || Number(getComputedStyle(e).opacity) < 0.9), busy = () => p.locator('.service-status-detail-page > section').first().getAttribute('aria-busy');
    await p.locator('[data-range-tabs] [data-range="90d"]').click(); await t.wait(() => asked, '切到 90 天没有去取数据'); await t.wait(dim, '等数据时没有变淡，说明没测到点子上'); await p.locator(`[data-range-tabs] [data-range="${at}"]`).click(); await p.waitForTimeout(1500);
    await t.wait(async () => !(await dim()) && (await busy()) !== 'true', async () => `切回来以后还是半透明（aria-busy=${await busy()}）`, 6000); go(); await p.waitForTimeout(2500); t.must(!(await dim()), '90 天的数据回来以后又变淡了'); const s = await p.locator('[data-detail-availability]').innerText(); t.must(avail == null ? s === '--' : Math.abs(parseFloat(s) - avail) < 5, `可用率写的是 ${s}，接口是 ${avail}`); await p.unroute(/service-status\/services\/.*range=90d/); return `${at} 可用率 ${s}`;
  });

  await t.step('22 图表程序下载到一半切走标签页，切回来图都画出来了', async () => {
    let n = 0; const bad = [];
    for (const u of ['/admin/billing-report', '/admin/analytics', '/admin/dashboard', `/stats/${S}/`]) {
      const q = await p.context().newPage(); let go, held = 0; const gate = new Promise((r) => { go = r; }); await q.route(/stat-chart-renderer/, async (r) => { held++; await gate; await r.continue().catch(() => {}); });
      await q.goto(t.BASE + u); const c = q.locator('.stat-chart-canvas:visible'); try { await t.wait(() => held, '', 12000); await c.first().waitFor({ timeout: 12000 }); } catch { console.log(`  （${u} 没有图表，跳过）`); go(); await q.close(); continue; }
      await q.waitForTimeout(1500); await t.hide(q, true); go(); await q.waitForTimeout(2500); await t.hide(q, false); await q.waitForTimeout(3500);
      const r = await c.evaluateAll((a) => a.map((e) => [e.getAttribute('aria-label'), !!e.querySelector('canvas,svg')])); n += r.length; bad.push(...r.filter((x) => !x[1]).map((x) => `${u} 的「${x[0]}」`)); await q.close();
    }
    t.must(n >= 3, '只看到 ' + n + ' 张图'); t.must(!bad.length, '回来以后是空白的：' + bad.join('、')); return `${n} 张图都在`;
  });

  await t.step('23 终端总开关关着时，管理员打开终端地址：说的是没开启，不是「未对访客开放」', async (open) => {
    const set = async (v) => { const r = await t.api(p, '/admin/setting', { webssh_enabled: v }); t.must(r.status === 1 || r.success, '改设置：' + JSON.stringify(r).slice(0, 200)); t.must((await json('/api/admin/v1/security/context')).data.websshEnabled === v, '开关没有存上'); }; await set(false);
    await p.goto('about:blank'); await p.goto(`${t.BASE}/stats/${S}/#terminal`); const m = await t.until(p, /这个页签没有开启，可在后台设置里打开|这个标签未对访客开放/, 20000); t.must(/没有开启/.test(m[0]), '管理员看到的是「' + m[0] + '」');
    const g = await open({ guest: true }); await g.goto(`${t.BASE}/stats/${S}/#terminal`); await t.until(g, /这个标签未对访客开放/, 20000); await set(true); await p.goto('about:blank'); await p.goto(`${t.BASE}/stats/${S}/#terminal`); await p.locator('.terminal-conn-status').waitFor({ timeout: 20000 });
  });

  await t.step('新 面板重启那一会反向代理回 404：节点详情写「加载失败」，点重试能打开，不说页面不存在', async (open) => {
    t.expect(/404/); const g = await open({ guest: true }), url = /\/api\/stats\/[^/]+\/detail/, name = t.rows(`select name from servers where sid='${S}'`)[0].name; await g.goto(t.BASE + '/'); const x = g.locator(`[data-sid="${S}"] a.card-title-link:visible,[data-sid="${S}"] .ds-list-title a:visible`).first(); await x.waitFor(); await g.waitForTimeout(1500);
    let n = 0; await g.route(url, (r) => { n++; return r.fulfill({ status: 404, contentType: 'text/plain', body: '404 page not found' }); }); await x.click(); await t.wait(() => n, '点进去没有读节点详情'); await t.until(g, /节点详情加载失败/); await g.unroute(url);
    await t.btn(g, /重试/).click(); await t.wait(async () => { const s = await t.text(g); return !/加载失败/.test(s) && s.includes(name) && /处理器/.test(s); }, async () => '点了重试还是打不开：' + (await t.text(g)).slice(0, 300), 30000);
  });

  await t.step('25 选了 7 天但还没有历史：写「采集一段时间后显示」', async () => {
    await p.goto('about:blank'); await p.goto(`${t.BASE}/stats/${S}/#status`); await t.until(p, /平均负载/, 30000); sql(`delete from metrics_h where sid='${S}'`); const h = (await json(`/api/stats/${S}/bandwidth/history?range=7d&fields=load1`)).data; t.must(!(h.load1 || []).some((x) => x != null), '7 天里已经有数据了，没法看空的时候');
    await p.locator('[aria-label="图表时段"] button').filter({ hasText: '7天' }).first().click(); const m = await t.until(p, /暂无平均负载记录，[^ ]{2,20}/); t.must(!/主控/.test(m[0]) && /采集一段时间后显示/.test(m[0]), '写的是「' + m[0] + '」'); return m[0];
  });

  await t.step('IP 风险：归属查到了、代理和风险没查到时，说的是「这次没有查到」，不是「尚未获取」', async () => {
    const r = await t.api(p, '/admin/servers/add', { name: '归属机', status: 1, data: { ssh: { host: '1.1.1.1' } } }), sid = t.rows("select sid from servers where name='归属机'")[0]?.sid; t.must(sid, '没加上节点：' + JSON.stringify(r).slice(0, 200)); const at = Date.now();
    // 和真的查过一次、第二个数据源没连上时存下来的一样
    const d = { success: true, geoStatus: 'resolved', cityConfidence: 'normal', geoSources: ['ipwho.is'], attributions: [], country: 'Australia', countryCode: 'AU', countryNameZh: '澳大利亚', city: 'Sydney', region: 'New South Wales', latitude: -33.8, longitude: 151.2, asn: { asn: 13335, name: 'Cloudflare, Inc.', route: '1.1.1.1', type: 'hosting' }, asnName: 'Cloudflare, Inc.', organization: 'Cloudflare, Inc.', company: { name: 'Cloudflare, Inc.', type: 'hosting' }, threat: { isDatacenter: true, isHosting: true }, aggregatedScores: null, divergence: { hasConflict: false, fields: [] }, evidence: [], provider: 'ipwho.is', limited: false, queriedAt: at, queriedIP: '1.1.1.1' };
    sql(`insert or replace into nq_kv(k,v) values('ipinfo.${sid}','${JSON.stringify({ data: d, history: [{ queriedAt: at, riskScore: null, confidence: null, riskLevel: null }] })}')`);
    await p.goto('about:blank'); await p.goto(`${t.BASE}/stats/${sid}/#ip-info`); await t.until(p, /AS13335/, 20000); const s = await p.locator('.ipp-risk').innerText(); t.must(/这次没有查到代理和风险信息/.test(s) && !/尚未获取/.test(s), '写的是：' + s.replace(/\s+/g, ' ').slice(0, 200));
  });
});
