// 通知管理：Webhook 重试次数、渠道状态、容量提醒的文字、重复消息、心跳超时、重新生成地址、规则测试
const { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), N = '/admin/notification', A = '/api/admin/v1/notification', p = await k.open();
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const rules = async () => { await k.go(p, N); await p.locator('[aria-label=通知规则列表] tr', { hasText: 'CPU 测试' }).first().waitFor(); };
  const rule = (n) => p.locator('[aria-label=通知规则列表] tr', { hasText: n }).first();
  const inbound = async (n) => { await k.go(p, N + '#inbound'); const r = p.locator('[aria-label=接收入口列表] tr', { hasText: n }).first(); await r.waitFor(); await k.btn(r, '详情').click(); const d = k.dlg(p, '专属接收地址'); await d.locator('#notif-ind-name').waitFor(); return d; };
  const create = async (kind, name) => { await k.go(p, N + '#inbound'); await k.btn(p, '新建入口').click(); const d = k.dlg(p, '新建接收入口'); await d.locator(`[data-inbound-source-group=${kind}] button`).first().click(); await d.locator('#notif-in-name').fill(name); await k.btn(d, '创建入口').click(); await k.wait(async () => /入口已创建/.test(await k.dlg(p).innerText()), 10000, '没创建出来'); return (await k.dlg(p).locator('.notif-code-line').first().innerText()).trim(); };
  const ep = (n) => t.rows(`select id,name,hb_status,due_at from inbound_endpoints where name='${n}'`)[0];

  await k.step('29 Webhook 重试次数能删空再填，存下来的就是填的', async () => {
    await k.go(p, N); await p.locator('[data-notif-channel=webhook] [data-open-channel-drawer]').click(); let d = k.dlg(p, 'Webhook 端点管理'); await k.btn(d, '编辑').click(); await d.locator('summary', { hasText: '高级配置' }).click(); const i = d.locator('#notif-wh-retryCount'); await i.click(); await i.press('Control+a'); await i.press('Backspace');
    const e = await i.inputValue(); t.must(e === '', '删空后又变成 ' + e); await p.keyboard.type('5'); t.must(await i.inputValue() === '5', '填 5 变成 ' + await i.inputValue()); await k.btn(d, '保存端点').click(); await t.reauth(p, 1500); await k.toast(p, 'Webhook 已保存');
    const w = JSON.stringify(k.setting('notify.webhooks')); t.must(/"retry_count":5\b/.test(w), '数据库里是 ' + w.slice(0, 300)); await k.go(p, N); await p.locator('[data-notif-channel=webhook] [data-open-channel-drawer]').click(); d = k.dlg(p, 'Webhook 端点管理'); await k.btn(d, '编辑').click(); await d.locator('summary', { hasText: '高级配置' }).click(); t.must(await d.locator('#notif-wh-retryCount').inputValue() === '5', '刷新后不是 5');
  });

  await k.step('新 Webhook 正文以变量开头（{{title}}）能保存；没写完的 JSON 还是不让存', async () => {
    const body = () => JSON.stringify(k.setting('notify.webhooks')), i = () => k.dlg(p, 'Webhook 端点管理').locator('#notif-wh-body'); await k.go(p, N); await p.locator('[data-notif-channel=webhook] [data-open-channel-drawer]').click(); const d = k.dlg(p, 'Webhook 端点管理'); await k.btn(d, '编辑').click(); await d.locator('summary', { hasText: '高级配置' }).click(); await i().waitFor(); const old = await i().inputValue();
    await i().fill('{"t":"{{title}}"'); await k.btn(d, '保存端点').click(); await k.wait(async () => /消息体模板不是合法 JSON/.test(await d.innerText()), 8000, '没写完的 JSON 没有提醒'); await i().fill('{{title}}：{{message}}'); await k.btn(d, '保存端点').click(); await t.reauth(p, 1500); await k.toast(p, 'Webhook 已保存'); t.must(body().includes('{{title}}：{{message}}'), '数据库里是 ' + body().slice(0, 300));
    await k.go(p, N); await p.locator('[data-notif-channel=webhook] [data-open-channel-drawer]').click(); await k.btn(k.dlg(p, 'Webhook 端点管理'), '编辑').click(); await k.dlg(p, 'Webhook 端点管理').locator('summary', { hasText: '高级配置' }).click(); await i().fill(old); await k.btn(k.dlg(p, 'Webhook 端点管理'), '保存端点').click(); await t.reauth(p, 1500); await k.toast(p, 'Webhook 已保存');
  });

  await k.step('30 规则里选渠道：填好没启用的写「未启用」，没填的写「未配置」', async () => {
    await rules(); await k.btn(rule('CPU 测试'), '编辑').click(); const d = k.dlg(p, 'CPU 测试'); const box = d.locator('[aria-label=发送渠道方式]'); await box.waitFor().catch(() => {}); if (!(await box.count())) t.must(false, '没找到发送渠道：' + (await flat(d)).slice(0, 300));
    const chip = async (n) => (await d.locator('label.admin-checkbox', { hasText: n }).last().innerText()).replace(/\s+/g, ''); const mail = await chip('邮件'), tg = await chip('Telegram'); t.must(/未启用/.test(mail) && !/未配置/.test(mail), '邮件写的是 ' + mail); t.must(/未配置/.test(tg), 'Telegram 写的是 ' + tg); return `${mail}、${tg}`;
  });

  await k.step('31 数据库容量提醒：说的位置是「数据与存储」，后台真有这一页', async () => {
    const list = (await t.api(p, A + '/alert-rules')).data, r = (list.rules || list.items || list).find((x) => x.name === '系统提醒'), u = await t.api(p, `${A}/alert-rules/${r.id}`, { condition: { events: {}, params: { warningThresholdMb: 0.1 } } }, 'PUT'); t.must(u.success, JSON.stringify(u).slice(0, 200));
    await k.wait(() => t.rows("select id from notify_events where title='数据库容量超过预警线'").length, 90000, '一分半钟没有提醒'); await k.go(p, N + '#events'); const row = p.locator('[aria-label=通知记录列表] tr', { hasText: '数据库容量超过预警线' }).first(); await row.waitFor(); await row.click();
    const s = await t.until(p, /可以在「[^」]+」清理旧数据/, 10000); t.must(/「数据与存储」/.test(s[0]), '写的是 ' + s[0]); await k.go(p, '/admin/settings'); t.must(await p.locator('[role=tab]:visible', { hasText: /^\s*数据与存储\s*$/ }).count(), '系统设置里没有这一页'); return s[0];
  });

  await k.step('31 一分钟内收到两条一样的消息：详情里写「1 分钟内重复，已合并」', async () => {
    const url = await create('webhook', '重复测试'); for (let i = 0; i < 2; i++) { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"title":"磁盘告警","content":"同一条"}' }); t.must(r.status === 200, '接收地址返回 ' + r.status); }
    const m = t.rows(`select status,status_reason from inbound_messages where endpoint_id='${ep('重复测试').id}'`); t.must(m.some((x) => x.status_reason === 'duplicate'), '没有合并：' + JSON.stringify(m)); const d = await inbound('重复测试'); await d.locator('.notif-box', { hasText: '磁盘告警' }).first().waitFor(); for (const b = d.locator('.notif-box button', { hasText: '详情' }); await b.count();) await b.first().click();
    const s = await flat(d); t.must(/1 分钟内重复，已合并/.test(s) && !/duplicate/.test(s), '写的是 ' + (s.match(/说明 .{0,30}/g) || []).join(' / '));
  });

  await k.step('32 心跳已经超时：不再显示过去的「下一次截止」', async () => {
    await create('heartbeat', '夜间备份'); const past = Date.now() - 7200000; execFileSync('sqlite3', ['-cmd', '.timeout 5000', t.D + '/data/nodelux.db', `update inbound_endpoints set due_at=${past}, grace_sec=300 where name='夜间备份'`]);
    await k.wait(() => ep('夜间备份').hb_status === 'missed', 40000, '面板没判定超时'); const d = await inbound('夜间备份'), s = await flat(d.locator('[data-heartbeat-status-bar]')); t.must(/已超时，收到下一次上报后重新计算截止时间/.test(s) && !/下一?次截止 |下一次截止：/.test(s), '写的是 ' + s); return s;
  });

  await k.step('33 接收入口改了名没保存时重新生成地址：地址换了，改到一半的名字还在', async () => {
    const old = await create('webhook', '换地址'); const d = await inbound('换地址'); await d.locator('#notif-ind-name').fill('换地址后的新名字'); await k.btn(d, '重新生成地址').click(); await k.btn(k.dlg(p, '重新生成接收地址'), '确认重新生成').click(); await t.reauth(p, 1500); await k.toast(p, '地址已重新生成');
    const v = await d.locator('#notif-ind-name').inputValue(), now = (await d.locator('.notif-code-line').first().innerText()).trim(); t.must(now !== old, '地址没变'); t.must(v === '换地址后的新名字', '名字变回了 ' + v); t.must((await fetch(old, { method: 'POST', body: '{"title":"x"}', headers: { 'Content-Type': 'application/json' } })).status >= 400, '原地址还能用');
    t.must((await fetch(now, { method: 'POST', body: '{"title":"x"}', headers: { 'Content-Type': 'application/json' } })).status === 200, '新地址用不了'); await k.btn(d, '保存修改').click(); await k.toast(p, '入口设置已保存'); t.must(ep('换地址后的新名字'), '数据库里没改名');
  });

  await k.step('34 规则测试：说明「留空只发一条通用的测试消息」，真的只发一条', async () => {
    const m = await t.api(p, A + '/alert-rules', { name: '两台测试', type: 'stats', scope: { mode: 'sids', sids: t.rows("select sid from servers where name in ('香港机','东京机')").map((x) => x.sid) }, signal: { metric: 'cpu' }, condition: { thresholds: [99] }, actions: { channelMode: 'only', channels: ['webhook'] } }); t.must(m.success, JSON.stringify(m).slice(0, 200)); await rules(); const r = rule('两台测试'); await k.menu(p, r.locator('button[aria-label^="更多操作"]'), '测试发送'); const d = k.dlg(p, '选择测试目标服务器'); await d.waitFor(); const s = await flat(d); t.must(/可以指定一台服务器；留空只发一条通用的测试消息/.test(s), '写的是 ' + s.slice(0, 160));
    const n = () => t.rows('select count(*) n from notify_events')[0].n, n0 = n(), l = k.spy(p, /actions\/test$/); await k.btn(d, '发送测试').click(); await k.dlg(p, '测试结果').waitFor(); t.must(l.length === 1 && n() === n0 + 1, `发了 ${l.length} 次，多了 ${n() - n0} 条记录`); l.stop();
  });
});
