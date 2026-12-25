// 网络监控：流媒体方案、双栈目标、一组目标改名、复制 HTTP 监控、批量删除、把服务器设为目标
const http = require('http');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), M = '/api/admin/monitor', L = '/admin/monitor#monitor-targets';
  const p = await k.open(), sidOf = (n) => t.rows(`select sid from servers where name='${n}'`)[0].sid, HK = sidOf('香港机');
  const target = (w) => t.rows(`select id,region_id,name,host,port,mode,address_family,dual_parent_id,probe_config,alert_enabled from nq_targets where ${w}`), binds = (id) => t.rows(`select sid from nq_bind where target_id='${id}' order by sid`).map((x) => x.sid).join();
  const add = async (path, body) => { const r = await t.api(p, M + path, body); t.must(r.success, `${path} ${JSON.stringify(r).slice(0, 200)}`); return r.data; };
  const view = async (x) => { await k.go(p, L); await k.radio(p, '列表视图切换', x).click(); }; // 选过的视图浏览器会记住，每次都明确选一下
  const rowOf = (x) => p.locator('tr[data-unified-scheme]', { hasText: x }).first();
  // 打开新建 / 编辑窗口，返回那个抽屉
  const create = async (method) => { await k.go(p, L); await k.btn(p, '新建监控').click(); const d = k.dlg(p, '新建监控'); await d.waitFor(); if (method) await d.locator(`[data-unified-method=${method}]`).click(); return d; };
  const edit = async (row) => { await row.waitFor(); await row.locator('button', { hasText: /^编辑$/ }).click(); const d = k.dlg(p, /编辑/); await d.locator('#mon-unified-name,[data-unified-monitor-drawer]').first().waitFor(); return d; };
  const family = (d, x) => k.radio(d, '地址类型', x).click();
  const addHost = async (d, h) => { await d.locator('#mon-unified-catalog').fill(h); await d.locator('#mon-unified-catalog').press('Enter'); await d.locator('[data-unified-target-chips]').waitFor(); await d.locator('h2').first().click(); await p.locator('[data-catalog-popover]').waitFor({ state: 'hidden' }); }; // 点一下空白处，预设列表才收起来
  const closed = (d) => d.waitFor({ state: 'hidden', timeout: 15000 });

  await k.step('2 流媒体方案里有连不上的节点：连着保存两次，其他节点的计划还在；再加一台，只测没开始的那两台', async () => {
    const r = await t.api(p, '/api/admin/plugins/streaming-unlock', { enabled: true }, 'PUT'); t.must(r.success !== false, JSON.stringify(r).slice(0, 200));
    let d = await create('streaming'); if (!(await d.locator('.mon-check-pill[data-selected=true]').count())) await d.locator('.mon-check-pill label').first().click();
    await k.radio(d, '适用节点范围', '指定节点').click(); for (const s of [t.SID, HK]) await k.check(d.locator(`[data-picker-sid="${s}"] label`));
    await k.btn(d, '仅保存计划').click(); await k.toast(p, /已为 2 台节点保存/); await closed(d);
    const plans = () => Object.keys(k.setting('unlock.plans') || {}).sort().join(), want = [t.SID, HK].sort().join(); t.must(plans() === want, '第一次只存了 ' + plans());
    d = await edit(p.locator('tr[data-scheme-method=streaming]').first()); await k.btn(d, '保存并立即检测').click(); await k.toast(p, /香港机/, 20000); t.must(plans() === want, '保存一次后剩下 ' + plans());
    await k.btn(d, '保存并立即检测').click(); await k.toast(p, /香港机/, 20000); t.must(plans() === want, `保存两次后只剩 ${plans().split(',').filter(Boolean).length} 台的计划`);
    const C = sidOf('东京机'); await k.check(d.locator(`[data-picker-sid="${C}"] label`)); const rq = p.waitForRequest((q) => q.method() === 'POST' && q.url().endsWith('/api/admin/streaming-unlock/runs'), { timeout: 15000 }); await k.btn(d, '保存并立即检测').click(); const ids = (await rq).postDataJSON().ids.map(String).sort().join(), need = [HK, C].sort().join(); t.must(ids === need, `要测的应该是 ${need}，提交的是 ${ids}`); await k.toast(p, /东京机/, 20000);
    await k.go(p, '/admin/monitor#monitor-streaming'); await t.until(p, /已启用自动巡检|自动/);
  });
  await k.step('新 流媒体方案里单独关掉一台，再改检测范围：关着的那台还是关着，别的照常开着', async () => {
    const plan = (s) => (k.setting('unlock.plans') || {})[s] || {}, off = await t.api(p, '/api/admin/streaming-unlock/enabled', { ids: [HK], enabled: false }, 'PATCH'); t.must(off.success && plan(HK).enabled === false && plan(t.SID).enabled === true, '准备时没关掉：' + JSON.stringify(k.setting('unlock.plans')).slice(0, 300)); const was = plan(t.SID).groups.join();
    await view('按方案'); const d = await edit(p.locator('tr[data-scheme-method=streaming]').first()); await d.locator('.mon-check-pill label').last().click(); await k.btn(d, '仅保存计划').click(); await k.toast(p, /已为 \d+ 台节点保存/); await closed(d);
    t.must(plan(t.SID).groups.join() !== was && plan(HK).groups.join() === plan(t.SID).groups.join(), `检测范围没有存上，还是 ${plan(HK).groups}`); t.must(plan(HK).enabled === false, '单独关掉的那台又被打开了'); t.must(plan(t.SID).enabled === true, '原来开着的那台被关掉了');
  });

  await k.step('新 流媒体方案整个关着时打开编辑：写明新加的节点也不会自动检测，存完还是关着', async () => {
    const plans = () => k.setting('unlock.plans') || {}, ids = Object.keys(plans()), was = plans(); await t.api(p, '/api/admin/streaming-unlock/enabled', { ids, enabled: false }, 'PATCH');
    await view('按方案'); const d = await edit(p.locator('tr[data-scheme-method=streaming]').first()); await d.getByText('自动巡检关着，方案里的节点（包括这次新加的）都不会自动检测').waitFor({ timeout: 8000 }); await k.btn(d, '仅保存计划').click(); await k.toast(p, /已为 \d+ 台节点保存/); await closed(d);
    t.must(ids.length > 0 && ids.every((x) => plans()[x].enabled === false), '关着的方案存完又开了'); for (const x of ids) if (was[x].enabled) await t.api(p, '/api/admin/streaming-unlock/enabled', { ids: [x], enabled: true }, 'PATCH');
  });

  let v4;
  await k.step('3 新建公共 DNS 双栈：列表里只有一行', async () => {
    const d = await create(); await d.locator('#mon-unified-name').fill('谷歌解析'); await addHost(d, '8.8.8.8'); await d.locator('#mon-unified-port').fill('53'); await family(d, '双栈'); await k.btn(d, '保存监控').click(); await closed(d);
    v4 = target("host='8.8.8.8'")[0]; const v6 = target(`dual_parent_id='${v4.id}'`); t.must(v6.length === 1 && v6[0].host === '2001:4860:4860::8888', 'IPv6 那条是 ' + JSON.stringify(v6));
    await rowOf('谷歌解析').waitFor(); const n = await p.locator('tr[data-unified-scheme]', { hasText: '谷歌解析' }).count(); await k.radio(p, '列表视图切换', '平铺目标').click(); await p.locator('tr[data-target-id]').first().waitFor();
    const f = await p.locator('tr[data-target-id]', { hasText: '谷歌解析' }).count(); t.must(n === 1 && f === 1, `按方案 ${n} 行，平铺 ${f} 行`);
  });
  await k.step('3 双栈目标改名：IPv6 那条还是原来那条', async () => {
    const before = target(`dual_parent_id='${v4.id}'`)[0]; await view('平铺目标'); const d = await edit(p.locator(`tr[data-target-id="${v4.id}"]`)); await d.locator('#mon-unified-name').fill('谷歌解析改名'); await k.btn(d, '保存修改').click(); await k.toast(p, '监控目标已更新'); await closed(d);
    const after = target(`dual_parent_id='${v4.id}'`); t.must(target(`id='${v4.id}'`)[0].name === '谷歌解析改名', '名字没改'); t.must(after.length === 1 && after[0].id === before.id, 'IPv6 那条' + (after.length ? '换了一条新的' : '没了'));
  });

  const reg = await add('/regions', { name: '机房互测', description: '' });
  const a = await add('/targets', { name: '甲', host: '127.0.0.1', port: 22, test_type: 'tcping', address_family: 'ipv4', mode: 'specific', node_ids: [t.SID], region_id: reg.id, description: '' });
  const b = await add('/targets', { name: '乙', host: 'localhost', port: 18141, test_type: 'tcping', address_family: 'auto', mode: 'specific', node_ids: [HK], region_id: reg.id, description: '' });
  const own = () => [a, b].map((x) => { const r = target(`id='${x.id}'`)[0]; return `${r.name}/${r.address_family}/${r.mode}/${binds(x.id)}`; }).join(' | ');
  await k.step('5 一组目标绑了不同节点、不同地址类型：只改组名，各自的都不变', async () => {
    await view('按方案'); const before = own(), d = await edit(rowOf('机房互测')); await d.locator('#mon-unified-name').fill('机房互测改名'); await k.btn(d, '保存修改').click(); await k.toast(p, /已更新/); await closed(d);
    t.must(t.rows(`select name from nq_regions where id='${reg.id}'`)[0].name === '机房互测改名', '组名没改'); const now = own(); t.must(now === before, `原来 ${before}，现在 ${now}`); await rowOf('机房互测改名').waitFor(); return now;
  });
  await k.step('20 往方案里加一个别处已有的目标：说明没加进去', async () => {
    await view('按方案'); const d = await edit(rowOf('机房互测')); await d.locator('#mon-unified-paste').fill('127.0.0.1:18141'); await k.btn(d, '加入列表').click(); await k.btn(d, '保存修改').click(); await k.toast(p, '新加的目标有 1 个已经存在，没有重复添加'); t.must(target(`region_id='${reg.id}'`).length === 2, '组里的目标数变了');
  });
  await k.step('新 编辑一组 TCP 监控没存上：分组名、要去掉的那个都没变；再点一次保存才真的换过去', async () => {
    await view('按方案'); const SAVE = /\/api\/admin\/monitor\/schemes$/, gname = () => t.rows(`select name from nq_regions where id='${reg.id}'`)[0].name, groups = t.rows('select id from nq_regions').length, wasName = gname(), d = await edit(rowOf('机房互测')), chips = d.locator('[data-unified-target-chips]'); await chips.locator('button[aria-label="移除 乙"]').click(); await d.locator('#mon-unified-paste').fill('127.0.0.1:18155'); await k.btn(d, '加入列表').click(); await d.locator('#mon-unified-name').fill('机房互测再改');
    let asked = 0; await p.route(SAVE, (r) => { asked++; return r.abort(); }); try { await k.btn(d, '保存修改').click(); await k.wait(() => asked, 15000, '没有去保存'); await p.waitForTimeout(2500); } finally { await p.unroute(SAVE); }
    t.must(target(`id='${b.id}'`).length === 1 && binds(b.id) === HK, '没存上，原来的却已经删了'); t.must(await d.isVisible(), '没有存成功，窗口却关了'); t.must(gname() === wasName && t.rows('select id from nq_regions').length === groups, `没有存成功，分组却变了：${gname()}`);
    await k.btn(d, '保存修改').click(); await k.toast(p, '监控方案已更新', 40000); await closed(d); const now = target(`region_id='${reg.id}'`); t.must(now.length === 2 && now.some((x) => x.id === a.id) && now.some((x) => x.port === 18155) && !target(`id='${b.id}'`).length && gname() === '机房互测再改' && t.rows('select id from nq_regions').length === groups, '最后组里是 ' + JSON.stringify(now.map((x) => `${x.name} ${x.host}:${x.port}`)));
  });

  const wreg = await add('/regions', { name: '两个网页', description: '' });
  const web = async (name, path, x) => add('/targets', { name, test_type: 'http', mode: 'all', node_ids: [], region_id: wreg.id, description: '', alert_enabled: x.alert, probe_config: { version: 2, enabled: true, url: 'http://127.0.0.1:18141' + path, method: x.method, bodyType: 'json', expectedStatus: x.st, assertion: { operator: '', value: '' }, followRedirects: true, timeoutSec: x.sec, publicStatusEnabled: false } });
  const w1 = await web('页一', '/one', { method: 'GET', st: [], sec: 5, alert: true }), w2 = await web('页二', '/two', { method: 'POST', st: [201], sec: 20, alert: false });
  await k.step('5 一组网页监控设置各不相同：只改组名，请求方式、状态码、超时、告警都不变', async () => {
    const see = () => [w1, w2].map((x) => { const r = target(`id='${x.id}'`)[0], c = JSON.parse(r.probe_config); return [r.name, c.method, (c.expectedStatus || []).join('+'), c.timeoutSec, r.alert_enabled].join('/'); }).join(' | '), before = see();
    await view('按方案'); const d = await edit(rowOf('两个网页')); await d.locator('#mon-unified-name').fill('两个网页改名'); await k.btn(d, '保存修改').click(); await k.toast(p, /已更新/); await closed(d); t.must(t.rows(`select name from nq_regions where id='${wreg.id}'`)[0].name === '两个网页改名', '组名没改'); const now = see(); t.must(now === before, `原来 ${before}，现在 ${now}`); return now;
  });

  const seen = []; http.createServer((q, s) => { let x = ''; q.on('data', (c) => { x += c; }); q.on('end', () => { seen.push({ url: q.url, method: q.method, key: q.headers['x-key'], body: x }); s.end('ok'); }); }).listen(18150, '127.0.0.1');
  await k.step('19 复制带请求体和请求头的网页监控，只改网址：节点真的把它们发出去，也存进数据库', async () => {
    let d = await create('http'); await d.locator('#mon-unified-name').fill('表单提交'); await k.pick(p, d.locator('button[role=combobox][aria-label="HTTP 请求方式"]'), /^POST$/); await d.locator('#mon-unified-http-urls').fill('http://127.0.0.1:18150/first');
    await d.locator('summary', { hasText: '高级请求设置' }).click(); await d.locator('#mon-http-body').fill('{"ping":true}'); await k.btn(d, '添加请求头').click(); await d.locator('input[placeholder="Header 名称"]').fill('X-Key'); await d.locator('input[placeholder="Header 值"]').fill('abc123');
    await k.btn(d, '保存监控').click(); await k.toast(p, /已创建/, 40000); await closed(d); const c1 = JSON.parse(target("name='表单提交'")[0].probe_config); t.must(c1.body === '{"ping":true}' && c1.headers['X-Key'] === 'abc123', '第一个就没存好 ' + JSON.stringify(c1).slice(0, 200));
    await view('按方案'); await k.menu(p, rowOf('表单提交').locator('button[aria-label^="更多操作"]'), '复制为新监控'); d = k.dlg(p, '新建监控'); await d.locator('#mon-unified-http-urls').waitFor(); await d.locator('#mon-unified-name').fill('表单提交二'); await d.locator('#mon-unified-http-urls').fill('http://127.0.0.1:18150/second'); await d.locator('summary', { hasText: '高级请求设置' }).click();
    t.must(/已保存请求体/.test(await d.locator('#mon-http-body').getAttribute('placeholder')), '没写已保存请求体'); await k.btn(d, '立即测试').click(); await k.wait(() => seen.some((x) => x.url === '/second'), 40000, '节点没发请求');
    const s = seen.find((x) => x.url === '/second'); t.must(s.method === 'POST' && s.body === '{"ping":true}' && s.key === 'abc123', '测试时发出去的是 ' + JSON.stringify(s)); await k.wait(async () => /测试通过/.test(await d.innerText()), 20000, '没写测试通过');
    await k.btn(d, '保存监控').click(); await k.toast(p, /已创建/, 40000); await closed(d); const c2 = JSON.parse(target("name='表单提交二'")[0].probe_config); t.must(c2.body === '{"ping":true}' && (c2.headers || {})['X-Key'] === 'abc123', '新的那个存的是 ' + JSON.stringify(c2).slice(0, 200));
  });

  await k.step('21 编辑单个目标，主机填「域名:端口」：拆开存', async () => {
    await view('平铺目标'); const id = target("name='上海电信'")[0].id, d = await edit(p.locator(`tr[data-target-id="${id}"]`).first()); await d.locator('#mon-unified-host').fill('example.com:8443'); await d.locator('#mon-unified-host').press('Tab'); await k.btn(d, '保存修改').click(); await k.toast(p, '监控目标已更新'); await closed(d);
    const r = target(`id='${id}'`)[0]; t.must(r.host === 'example.com' && r.port === 8443, `存成了 ${r.host} 端口 ${r.port}`);
  });
  await k.step('新 改单个目标的地址：和地址类型对不上时说明原因、不存；对得上的能存', async () => {
    await view('平铺目标'); const row = target(`id='${a.id}'`)[0], d = await edit(p.locator(`tr[data-target-id="${a.id}"]`).first()), host = d.locator('#mon-unified-host'), save = async (h) => { await host.fill(h); await host.press('Tab'); await k.btn(d, '保存修改').click(); }; t.must(row.address_family === 'ipv4', '准备的目标不是仅 IPv4');
    await save('2001:db8::1'); await k.toast(p, /当前填写的是 IPv6 地址，无法仅测 IPv4/); t.must(target(`id='${a.id}'`)[0].host === '127.0.0.1', '还是存进去了'); await save('127.0.0.2'); await k.toast(p, '监控目标已更新'); await closed(d); t.must(target(`id='${a.id}'`)[0].host === '127.0.0.2', '对得上的没存');
  });
  await k.step('新 给一组网页监控加网址：没改的请求头、请求体也带给新的，原来那条不变', async () => {
    await view('按方案'); const old = target("name='表单提交二'")[0], d = await edit(rowOf('表单提交二')), box = d.locator('#mon-unified-http-urls'); await box.waitFor(); await box.fill('http://127.0.0.1:18150/second\nhttp://127.0.0.1:18150/third'); await k.btn(d, '保存修改').click(); await k.toast(p, /HTTP 监控方案已更新/, 40000); await closed(d);
    const add = target("probe_config like '%18150/third%'"); t.must(add.length === 1, `新网址有 ${add.length} 条`); const c = JSON.parse(add[0].probe_config); t.must(c.body === '{"ping":true}' && (c.headers || {})['X-Key'] === 'abc123' && c.method === 'POST', '新网址存的是 ' + JSON.stringify(c).slice(0, 200));
    const now = target(`id='${old.id}'`)[0]; t.must(now && JSON.parse(now.probe_config).headers['X-Key'] === 'abc123', '原来那条变了 ' + JSON.stringify(now || '没了').slice(0, 200));
  });
  await k.step('22 填好三网预设后先选 IPv6 再选双栈：能保存，三条都有配对的 IPv6', async () => {
    const d = await create(); await d.locator('[data-drawer-preset=tri-isp-south]').click(); await d.locator('[data-unified-target-chips]').waitFor(); await family(d, 'IPv6'); await family(d, '双栈'); await k.btn(d, '保存监控').click(); await k.toast(p, /已创建|已保存|已添加 \d+ 个监控|个监控目标/, 15000); await closed(d);
    const l = target("host like 'gd-%-v4.ip.zstaticcdn.com'"), l6 = target("host like 'gd-%-v6.ip.zstaticcdn.com' and dual_parent_id is not null and dual_parent_id<>''"); t.must(l.length === 3 && l6.length === 3, `IPv4 ${l.length} 条，配对的 IPv6 ${l6.length} 条`);
  });
  await k.step('18 平铺视图批量删双栈目标：提示都删掉了，数据库里也没了', async () => {
    const tri = () => target("host like 'gd-%-v4.ip.zstaticcdn.com'"); if (!tri().length) { const d = await create(); await d.locator('[data-drawer-preset=tri-isp-south]').click(); await d.locator('[data-unified-target-chips]').waitFor(); await family(d, '双栈'); await k.btn(d, '保存监控').click(); await k.wait(() => tri().length === 3, 15000, '准备用的双栈目标没建好'); await closed(d); await k.clear(p); }
    await view('平铺目标'); const ids = target("host like 'gd-%-v4.ip.zstaticcdn.com'").slice(0, 2).map((x) => x.id); for (const id of ids) await k.check(p.locator(`tr[data-target-id="${id}"] label.admin-checkbox`));
    await k.btn(p, '批量删除').click(); await k.btn(k.dlg(p, '删除已选的 2 个监控目标'), '删除').click(); const m = await k.toast(p, /个监控目标|没有删除成功/); t.must(m === '已删除 2 个监控目标', '提示是：' + m); t.must(!target(`id in ('${ids.join("','")}') or dual_parent_id in ('${ids.join("','")}')`).length, '数据库里还有');
  });

  await k.step('新 平铺视图的勾选框有名字，读屏软件读得出选的是哪个', async () => {
    await view('平铺目标'); const l = await p.locator('table:visible label.admin-checkbox input').evaluateAll((x) => x.map((i) => i.getAttribute('aria-label') || '')); t.must(l.length > 1 && l[0] === '全选当前目标' && l.slice(1).every((x) => /^选择 ./.test(x)), '勾选框的名字是：' + JSON.stringify(l.slice(0, 4))); return l.slice(0, 2).join('、');
  });

  await k.step('新 曲线配置：没改不存；超过 50 说明范围、不存；只改一项，别处刚改的另一项还在', async () => {
    const U = '/admin/advanced-settings/network-quality', cfg = async () => (await t.api(p, U)).data, i = p.locator('#mon-nq-max-curves'), was = await cfg(); await k.go(p, '/admin/monitor#monitor-settings'); await i.waitFor(); await k.wait(() => i.isEnabled(), 10000, '输入框一直是灰的');
    await i.focus(); await i.blur(); await p.waitForTimeout(1200); const m = (await k.toasts(p)).join(' / '); t.must(!/曲线配置/.test(m), '没改也提示：' + m);
    await i.fill('80'); await i.blur(); await k.toast(p, '曲线与提示上限须为 0–50 的整数'); t.must((await cfg()).maxCurves === was.maxCurves, '超过 50 也存了');
    await t.api(p, U, { tooltipLimit: 33 }); await i.fill('7'); await i.blur(); await k.toast(p, '曲线配置已保存'); const now = await cfg(); t.must(now.maxCurves === 7 && now.tooltipLimit === 33, '现在是 ' + JSON.stringify(now)); await k.wait(async () => (await p.locator('#mon-nq-tooltip-limit').inputValue()) === '33', 5000, '保存后页面上还是旧的提示上限'); await t.api(p, U, was);
  });

  await k.step('23 路由覆盖明细的搜索框写的都真能搜（名称、分组、标签、目标）', async () => {
    const ok = async (path, body) => { const r = await t.api(p, path, body); t.must(r.success, `${path} ${JSON.stringify(r).slice(0, 200)}`); }, real = t.rows(`select name from servers where sid='${t.SID}'`)[0].name;
    await ok(`/admin/servers/${sidOf('东京机')}/update-group`, { group_ids: ['default', t.rows("select id from groups where name='亚太'")[0].id] }); await ok(`/api/servers/${sidOf('离线机')}/tags`, { name: '夜间线路' }); await ok(`/api/admin/v1/servers/${t.SID}/mtr/schedules`, { targetHost: '127.0.0.3', addressFamily: 'ipv4', intervalType: 'daily', mtrCount: 3 });
    await k.go(p, '/admin/monitor#monitor-nodes'); await k.radio(p, '节点视角子视图', '路由覆盖明细').click(); const i = p.locator('input[aria-label="搜索路由检测节点"]'); await i.waitFor(); const x = await i.getAttribute('placeholder'); t.must(x === '搜索节点名称、分组、标签或目标', '写的是 ' + x);
    const names = async () => (await p.locator('tr[data-mtr-node]').allInnerTexts()).map((s) => s.trim().split('\n')[0]).join('、');
    for (const [w, n] of [['香港', '香港机'], ['亚太', '东京机'], ['夜间线路', '离线机'], ['127.0.0.3', real]]) { await i.fill(w); await k.wait(async () => { const l = await p.locator('tr[data-mtr-node]').allInnerTexts(); return l.length === 1 && l[0].includes(n); }, 10000, async () => `搜「${w}」应该只有${n}，列出的是 ${await names() || '一台都没有'}`); } return x;
  });

  await k.step('8 一个监控分组都没有时，把服务器设为目标也能提交', async () => {
    for (const x of target('1=1')) await t.api(p, `${M}/targets/${x.id}`, undefined, 'DELETE'); for (const x of t.rows('select id from nq_regions')) await t.api(p, `${M}/regions/${x.id}`, undefined, 'DELETE'); t.must(!target('1=1').length && !t.rows('select id from nq_regions').length, '准备时没删干净');
    await k.go(p, '/admin/monitor#monitor-nodes'); await k.btn(p, '批量把服务器设为监控目标').click(); await k.btn(p.locator(`tr[data-node-row="${HK}"]`), '设为目标').click(); const d = k.dlg(p, '批量添加监控目标'); await d.locator('#mon-batch-port').fill('22'); await k.btn(d, '确认添加').click(); await closed(d);
    const r = target('1=1'); t.must(r.length === 1 && r[0].name === '香港机' && r[0].host === '127.0.0.9' && r[0].port === 22, '数据库里是 ' + JSON.stringify(r).slice(0, 300)); return (await k.toasts(p)).join(' / ');
  });
});
