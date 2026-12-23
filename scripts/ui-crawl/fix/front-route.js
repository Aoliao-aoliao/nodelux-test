// 路由：查看同期路由给的是异常发生时那一次；路由变了以后能对比历史路径；快速检测里「改用自动」；切走标签页再回来还在原来的地方；
// 隐藏 IP 以后导出的文件里也没有完整 IP；固定的跳点卡片写明怎么关；快捷键写明 Ctrl。
// 上海电信这个目标有两条路（见 front-route.sh）：先走 CN2（59.43.*），测一次后换到 163（202.97.*），再测两次，面板才算路由变了。
const fs = require('fs'), { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const a = await t.open(), S = t.SID, HOST = 'sh-ct-v4.ip.zstaticcdn.com', V1 = `/api/admin/v1/servers/${S}/mtr`, tidy = async (x) => (await x.innerText()).replace(/\s+/g, ' ');
  const via = (gw) => execFileSync('sudo', ['ip', 'route', 'replace', '202.96.209.5/32', 'via', gw]), sql = (q) => execFileSync('sqlite3', ['-cmd', '.timeout 8000', t.D + '/data/nodelux.db', q]);
  const snaps = () => t.rows(`select id, created_at, endpoint_avg, hops from mtr_snapshots where sid='${S}' and trigger_type='schedule' and target_host='${HOST}' order by created_at, rowid`).map((x) => ({ ...x, hops: JSON.parse(x.hops) })), ips = (m) => m.hops.map((h) => h.host).join(' > ');
  const good = (r, m) => { t.must(r?.success, m + '：' + JSON.stringify(r).slice(0, 300)); return r.data; }, hm = (sec) => new Date(sec * 1000).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  // 再测一次：把计划的上次检测时间清零，等第 n 份结果（归属也查到了）
  const again = async (n) => { sql(`update settings set v=json_set(v, '$.${S}[0].lastRunAt', 0) where k='mtr.schedules'`); await got(n); }, got = (n) => t.wait(() => { const s = snaps(); return s.length >= n && s.at(-1).hops.some((h) => h.asn); }, () => `等不到第 ${n} 次路由检测的结果，现在有：` + (snaps().map(ips).join('；') || '一份都没有') + '；任务：' + JSON.stringify(t.rows("select status, error from agent_tasks where kind='mtr'")), 90000);

  // 准备：节点标上位置和 IPv6；一条必定不通的线路指向同一个地址（异常就从这时候开始）；定时检测测三次，中间换路
  good(await t.api(a, `/admin/servers/${S}/edit`, { data: { ssh: { host: '127.0.0.1', ipv6: '2001:db8::10' }, location: { manual: true, code: 'HK' } } }), '改节点');
  good(await t.api(a, '/api/admin/monitor/targets', { name: '上海电信回程', host: HOST, port: 18147, test_type: 'tcping', address_family: 'auto', mode: 'all', node_ids: [], isp: 'telecom', description: '' }), '加线路');
  good(await t.api(a, V1 + '/schedules', { targetHost: HOST, addressFamily: 'auto', intervalType: 'hourly', mtrCount: 3, enabled: true }), '加路由检测');
  await got(1); via('202.97.0.1'); await again(2); await again(3); const all = snaps(), [first] = all, now = all.at(-1); console.log('  （三次检测：' + all.map((m) => `${hm(m.created_at)} ${ips(m)}`).join('；') + '）');
  t.must(/59\.43\.0\.1 > 59\.43\.0\.6/.test(ips(first)) && /202\.97\.0\.1 > 202\.97\.0\.6/.test(ips(now)), '两条路没有造出来');
  const chg = await t.wait(() => t.rows(`select from_line, to_line, started_at from mtr_changes where sid='${S}'`)[0], '连着两次走新路由，面板没有记下变更', 60000); await a.goto('about:blank');
  const board = async (p) => { await p.goto(`${t.BASE}/stats/${S}/#mtr-monitor`); await p.locator('.rk-single-bottom').waitFor({ timeout: 40000 }); await p.waitForTimeout(1500); }, hosts = async (root) => (await root.locator('.rk-hops-table .rk-hop-host > span:not(.rk-tone-chip)').allInnerTexts()).map((x) => x.trim());
  // 按 class 找按钮上的字，顺序和界面上的一致
  const press = (root, re) => t.btn(root, re).click();

  await t.step('7 路由变过以后，能和变更前的路径对比', async (open) => {
    const p = await open(); await board(p); const g = p.locator('.rk-way-ghost'); t.must(await g.count(), '没有「对比历史路径」；页面：' + (await tidy(p.locator('.rk-hero-ways').first())).slice(0, 200)); const s = await tidy(g), api = (await t.api(p, V1 + '/snapshots/board?triggerType=schedule')).data.focus.ghost;
    t.must(/历史路径 · .*CN2/i.test(s), `变更前走的是 ${chg.from_line}，写的是「${s}」`); const ms = Number((s.match(/([\d.]+) ?ms/) || [])[1]); t.must(Math.abs(ms - first.endpoint_avg) < 1.1, `延迟写的是 ${ms}，变更前那次测的是 ${first.endpoint_avg}`); t.must(api.hops.map((h) => h.host).join() === first.hops.map((h) => h.host).join(), '接口给的历史路径是 ' + api.hops.map((h) => h.host).join(' > '));
    const on = async () => (await tidy(g)).startsWith('对比历史路径'), x = await on(); await g.click(); await t.wait(async () => (await on()) !== x, '点了没有切换'); return `${chg.from_line} → ${chg.to_line}：${s}`;
  });
  await t.step('6 从异常时段「查看同期路由」，看到的是当时那次检测，不是现在的路由', async (open) => {
    const p = await open(), d = p.getByRole('dialog'), b = d.locator('.nqd-incident-routes button[data-tooltip="上海电信回程"]').last();
    // 线路刚加上几分钟，连着几轮不通才算一段异常：没出来就过一会儿重开一次
    for (let i = 1; ; i++) { await p.goto(t.BASE + '/network-quality?range=1h'); await p.locator(`tr[data-id="${S}"] .nqb-node-name`).click(); await d.waitFor(); const e = await b.waitFor({ timeout: 40000 }).then(() => null, (x) => x); if (!e) break; if (i === 5) throw e; await p.goto('about:blank'); }
    const [q] = await Promise.all([p.waitForRequest(/mtr\/nearest/), b.click()]), at = Number(new URL(q.url()).searchParams.get('at')), want = [...snaps()].sort((x, y) => Math.abs(x.created_at - at) - Math.abs(y.created_at - at))[0]; t.must(want.id === first.id, `没测到点子上：离异常开始（${hm(at)}）最近的一次不是第一次检测`);
    const n = d.locator('.nqd-route-location'); await n.waitFor(); await d.locator('.rk-single-bottom').waitFor({ timeout: 40000 }); await p.waitForTimeout(1500); const note = await tidy(n), upd = await tidy(d.locator('.rk-single-bottom .rk-section-note').last()); t.must(note.includes(hm(want.created_at)), `提示写的是「${note}」，那次检测是 ${hm(want.created_at)}`);
    await press(d, /^逐跳 \(\d+\)$/); await d.locator('.rk-hops-table').waitFor(); const h = await hosts(d), w = want.hops.map((x) => x.host); t.must(h.join() === w.join(), `那次检测走的是 ${w.join(' > ')}，页面给的是 ${h.join(' > ')}（${upd}）`); t.must(upd.includes(hm(want.created_at)), `提示说的是 ${hm(want.created_at)} 那次，下面写的是「${upd}」`); return `${note.slice(0, 60)}；${h.join(' > ')}`;
  });
  await t.step('18 打开逐跳明细，切走标签页再回来，还是打开的', async (open) => {
    const p = await open(); await board(p); await press(p, /^逐跳 \(\d+\)$/); await p.locator('.rk-hops-table').waitFor(); await t.hide(p, true); await p.waitForTimeout(1500); await t.hide(p, false); await p.waitForTimeout(3000); t.must(await p.locator('.rk-hops-table').isVisible(), '回来以后逐跳明细收起来了');
  });
  await t.step('20 隐藏 IP 以后导出 JSON，变更记录里的 IP 也打了码', async (open) => {
    const p = await open(); await board(p); await press(p, /^隐藏IP：关$/); await t.btn(p, /^隐藏IP：开$/).waitFor(); await press(p, /^原文$/); const [f] = await Promise.all([p.waitForEvent('download'), press(p, /^导出 JSON$/)]), s = fs.readFileSync(await f.path(), 'utf8'), j = JSON.parse(s);
    t.must(j.events?.length && j.events[0].hops?.length && j.hops?.length, '导出的文件里没有变更记录，没法核对：' + s.slice(0, 200)); const raw = [...new Set(s.match(/\b(?:59\.43|202\.97|202\.96)\.\d+\.\d+\b/g) || [])]; t.must(!raw.length, '文件里还有完整的 IP：' + raw.join('、')); return j.events[0].hops.map((h) => h.host).join(' > ');
  });
  await t.step('16 快速检测选 IPv6、目标没有 IPv6：给出「改用自动」，点了就能测', async (open) => {
    const p = await open(); await board(p); await press(p, /^快速检测$/); const d = p.getByRole('dialog'); await d.waitFor(); await d.locator('[aria-label="检测目标"]').fill('only-v4.example.com'); await d.locator('[aria-label="检测次数"]').fill('2'); await d.getByRole('radio', { name: 'IPv6' }).click(); await press(d, /^开始检测$/); const e = d.locator('[role=alert]'); await t.wait(() => e.count(), async () => '没有报错：' + (await tidy(d)).slice(0, 300) + '；任务：' + t.db("select status, error, params from agent_tasks where kind='mtr' order by created_at desc limit 1"), 40000);
    const s = await tidy(e); t.must(/目标没有/.test(s), '报的是「' + s + '」'); t.must(await t.btn(e, /^改用自动$/).count(), '没有「改用自动」：' + s); await press(e, /^改用自动$/); await t.wait(async () => (await d.getByRole('radio', { name: '自动' }).getAttribute('aria-checked')) === 'true' && !(await e.count()), '点了没有换成自动');
    await press(d, /^开始检测$/); await d.locator('.mtrm-result-summary').waitFor({ timeout: 40000 }); const r = await tidy(d.locator('.mtrm-result-summary')); t.must(/IPv4/.test(r) && /3 跳/.test(r), '结果是 ' + r); return r;
  });
  // 点最后一跳把卡片固定住，返回卡片底部写的关闭办法
  const pin = async (root) => { await root.locator('.rk-stop-hit .rk-hit-area').last().click({ force: true }); const c = root.locator('.rk-inspector'); await t.wait(async () => /已固定/.test(await c.innerText().catch(() => '')), '点了跳点没有固定卡片'); return tidy(root.locator('.rk-inspector-foot')); };
  await t.step('28 整页：固定的跳点卡片写明可以按 ESC，按了只关卡片；缩放提示写明 Ctrl', async (open) => {
    const p = await open(); await board(p); const s = await pin(p); t.must(/按 ESC 或点击空白处关闭/.test(s), '整页写的是「' + s + '」'); await p.keyboard.press('Escape'); await p.waitForTimeout(800); t.must(!/已固定/.test(await t.text(p)), '按了 ESC 没有关掉'); t.must(await p.locator('.rk-single-bottom').isVisible(), '按 ESC 把整个页面收起来了');
    const tip = await p.locator('[data-tooltip*="滚轮缩放"]').first().getAttribute('data-tooltip'); t.must(/Ctrl/.test(tip), '缩放提示写的是「' + tip + '」');
  });
  await t.step('28 抽屉：按 ESC 会关掉整个抽屉，所以卡片上只写点击空白处关闭，照着做关得掉', async (open) => {
    const p = await open(); await p.goto(t.BASE + '/network-quality?range=1h&tab=route'); await p.locator(`tr[data-id="${S}"] .nqb-node-name`).click(); const d = p.getByRole('dialog'); await d.waitFor(); if (!(await d.locator('.rk-single-bottom').isVisible())) await t.btn(d, /^路由/).click(); await d.locator('.rk-single-bottom').waitFor({ timeout: 40000 }); await p.waitForTimeout(1500);
    const s2 = await pin(d); t.must(!/ESC/i.test(s2) && /点击空白处关闭/.test(s2), '抽屉里写的是「' + s2 + '」，可是按 ESC 会把整个抽屉关掉'); const m = await d.locator('.rk-inspector').boundingBox(), w = await d.locator('.rk-map-svg').first().boundingBox(); await p.mouse.click(m.x > w.x + w.width / 2 ? w.x + 12 : w.x + w.width - 12, w.y + w.height / 2); await p.waitForTimeout(800); t.must(!/已固定/.test(await d.innerText()) && await d.isVisible(), '点空白处没有关掉卡片');
  });
  await t.step('28 有好几个目标时，切换目标的快捷键写明 Ctrl，按了能打开', async (open) => {
    good(await t.api(a, V1 + '/schedules', { targetHost: '202.97.0.1', addressFamily: 'auto', intervalType: 'hourly', mtrCount: 2, enabled: true }), '再加一个路由检测'); await t.wait(() => t.rows(`select count(*) n from mtr_snapshots where sid='${S}' and target_host='202.97.0.1'`)[0].n, '第二个目标没有结果', 60000);
    const p = await open(); await board(p); await p.locator('button[aria-label="收起目标目录"]').click(); const b = t.btn(p, /^切换目标/); await b.waitFor(); const s = await tidy(b); t.must(/Ctrl/.test(s), '按钮写的是「' + s + '」'); await p.keyboard.press('Control+k'); await p.locator('.rk-palette').waitFor(); t.must(/202\.97\.0\.1/.test(await tidy(p.locator('.rk-palette'))), '切换目标里没有第二个目标'); return s;
  });
});
