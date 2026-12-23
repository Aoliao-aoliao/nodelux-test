// 节点编辑页：删除弹窗、校准、账单调整、私钥文件、保险箱导入、卸载提示、远程关闭脚本、升级结果；还有上报间隔
const fs = require('fs'), { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), sid = Object.fromEntries(t.rows('select sid,name from servers').map((x) => [x.name, x.sid])), real = Object.keys(sid).find((n) => sid[n] === t.SID);
  const edit = async (id, hash) => { await k.go(p, `/admin/servers/${id}#${hash}`); await k.btn(p, '删除节点').waitFor(); await p.waitForTimeout(1200); }, flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const row = (n) => p.locator(`tr.srv-row[data-server-sid="${sid[n]}"]`), list = async () => { await k.go(p, '/admin/servers'); await row('香港机').waitFor(); };
  const latest = execFileSync(t.BIN + '/nodelux-agent-linux-amd64', ['version'], { encoding: 'utf8' }).trim(), agent = t.D + '/data/agents/nodelux-agent-linux-amd64';

  await k.step('甲6 清除校准后：「本期已校准」马上消失，不用刷新', async () => {
    await edit(t.SID, 'billing'); await k.btn(p, '与商家对账').click(); const i = p.locator('#srv-reconcile-merchant-gb'); await i.fill('500'); await k.btn(p, '按此读数校准').click(); await k.toast(p, '已填入校准目标 500 GB'); await k.btn(p, '保存修改').click(); await t.reauth(p, 1500); await k.toast(p, /已保存|已更新/);
    const s = p.getByText(/本期已校准：/).first(); if (!(await s.isVisible().catch(() => false))) { await p.waitForTimeout(3000); if (!(await s.isVisible().catch(() => false))) { await edit(t.SID, 'billing'); await s.waitFor(); } } const x = await s.innerText();
    await k.btn(p, '清除校准').click(); await k.toast(p, '已清除本期流量校准'); await k.wait(async () => !(await s.isVisible()), 6000, async () => '清除后还写着 ' + await s.innerText()); await edit(t.SID, 'billing'); t.must(!(await s.isVisible()), '刷新后又出现了'); return x;
  });

  await k.step('甲20 没填价格的节点记一笔调整：说明填了价格才算进合计，数据库里记下了', async () => {
    await edit(sid['东京机'], 'billing'); await k.btn(p, '记一笔调整').click(); await p.locator('#srv-adj-amount').fill('30'); await p.locator('#srv-adj-reason').fill('超量费'); await k.btn(p, '添加调整').click(); const m = await k.toast(p, /账单调整|已记入/), d = t.rows(`select data from servers where sid='${sid['东京机']}'`)[0].data; t.must(/超量费/.test(d), '数据库里没有'); t.must(/已记入，填写价格后才会算进合计/.test(m), '提示是 ' + m); return m;
  });

  await k.step('甲21 上传私钥后把内容删掉，再选同一个文件：还能读进来', async () => {
    await edit(sid['香港机'], 'basic'); const f = '/tmp/id_test.pem', body = '-----BEGIN OPENSSH PRIVATE KEY-----\nYWJj\n-----END OPENSSH PRIVATE KEY-----\n'; fs.writeFileSync(f, body); const up = p.locator('#srv-ssh-key-upload'), box = p.locator('#srv-ssh-private-key');
    const pick = async () => { const [c] = await Promise.all([p.waitForEvent('filechooser'), k.btn(p, '上传私钥').click()]); await c.setFiles(f); await k.toast(p, '已读取私钥文件内容'); }; await pick(); t.must(/YWJj/.test(await box.inputValue()), '没读进来'); await box.fill('');
    t.must(await up.evaluate((e) => e.value) === '', '选过的文件还记着，浏览器再选同一个文件不会有反应'); await pick(); t.must(/YWJj/.test(await box.inputValue()), '第二次没读进来');
  });

  await k.step('甲19 本地保险箱导入一个坏文件：提示「备份文件格式无效」', async () => {
    await t.api(p, '/api/admin/plugins/local-vault', { enabled: true }, 'PUT'); await edit(sid['香港机'], 'basic'); const [c] = await Promise.all([p.waitForEvent('filechooser'), k.btn(p, '导入').click()]); await c.setFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('这不是备份') }); await k.btn(k.dlg(p, '导入本地 SSH 保险箱'), '覆盖并导入').click();
    await k.wait(async () => (await k.toasts(p)).length, 8000, '什么提示都没有'); const m = (await k.toasts(p)).pop(); t.must(/备份文件格式无效/.test(m), '提示是 ' + m);
  });

  await k.step('甲30 没保存 SSH 时点「卸载 Agent」：说明去哪里复制卸载命令，那里真的有', async () => {
    await edit(sid['香港机'], 'connection'); await k.btn(p, '卸载 Agent').click(); const m = await k.toast(p, /SSH/); t.must(/到服务器列表的「更多」里复制卸载命令/.test(m), '提示是 ' + m); await list(); await row('香港机').locator('button[aria-label$="更多操作"]').click(); const d = k.dlg(p, '香港机'); await d.waitFor(); t.must(/复制卸载命令/.test(await d.innerText()), '「更多」里没有');
  });

  await k.step('甲28 还没上报过的节点点「远程关闭」：写明「等待关闭」，能取消', async () => {
    await edit(sid['香港机'], 'advanced'); const c = p.locator('[data-agent-exec-card]'); await c.waitFor(); await k.btn(c, '远程关闭').click(); await k.btn(k.dlg(p, '远程关闭运行脚本'), '关闭').click(); await t.reauth(p, 1500); await k.wait(async () => /等待关闭/.test(await c.innerText()), 6000, async () => '点了以后还是写 ' + await flat(c));
    await p.reload(); await c.waitFor(); await k.wait(async () => /等待关闭/.test(await c.innerText()), 6000, async () => '刷新后写的是 ' + await flat(c)); await k.btn(c, '取消关闭要求').click(); await k.wait(async () => !/等待关闭/.test(await c.innerText()), 6000, '取消后还写着等待关闭');
  });

  await k.step('甲24 上报间隔能删空再填，存下来的就是填的', async () => {
    await k.go(p, '/admin/servers#active-probes'); await k.btn(p, '展开设置').click(); const i = p.locator('#ap-report-interval'); await i.click(); await i.press('Control+a'); await i.press('Backspace'); const e = await i.inputValue(); t.must(e === '', '删空后又变成 ' + e); await p.keyboard.type('5'); t.must(await i.inputValue() === '5', '填 5 变成 ' + await i.inputValue());
    await k.btn(p, '保存策略').click(); await t.reauth(p, 1500); await k.toast(p, /已保存|已更新/); const r = await t.api(p, '/api/admin/servers/active-probes/strategy'); t.must(/"reportInterval(Sec)?":5\b/.test(JSON.stringify(r)), '存成了 ' + JSON.stringify(r).slice(0, 300));
  });

  // 升级要官方签名的安装包，测试里没有，所以「升级」这一个请求由这里回答，其他都是真的
  // 在列表里勾上测试节点，点批量升级、确认；返回结果窗口和发出去的升级请求
  const upgrade = async (answer) => { const sent = []; await p.route('**/probe-upgrade', (r) => { sent.push(new URL(r.request().url()).pathname); return r.fulfill({ json: { status: 0, code: 0, method: 'agent', msg: '', log: '', resultUnknown: false, ...answer } }); }); await list(); await k.btn(p, '批量操作').click(); await k.check(row(real).locator('label.admin-checkbox'));
    await k.btn(p.locator('[role=region][aria-label=批量操作栏]'), '批量升级 Agent').click(); const d = k.dlg(p, /批量升级 Agent/); await k.wait(() => k.btn(d, /确认升级（1 台）/).isEnabled(), 25000, async () => '不能升级：' + (await flat(d)).slice(0, 300)); await k.btn(d, /确认升级（1 台）/).click(); await t.reauth(p, 1500); return { e: k.dlg(p, '批量升级'), sent }; };
  await k.step('甲8 在线的 Windows 节点（0.3.5 以上）批量升级：列在「拟升级」里，确认后真的发出升级', async () => {
    const plat = async (x) => { const r = await t.api(p, `/admin/servers/${t.SID}/edit`, { data: { installProfile: { platform: x } } }); t.must(r.success && t.rows(`select platform from servers where sid='${t.SID}'`)[0].platform === x, '平台没改成 ' + x); }; await plat('windows');
    try { const { e, sent } = await upgrade({ success: true, status: 1, code: 1, message: '升级成功' }); await k.wait(async () => sent.length && /(已确认|等待确认) 1 台/.test(await flat(e)), 20000, async () => `发出 ${sent.length} 次升级，写的是 ` + (await flat(e)).slice(0, 300)); t.must(sent.length === 1 && sent[0].includes(`/${t.SID}/`), '升级发给了 ' + sent); } finally { await p.unroute('**/probe-upgrade'); await plat('unix'); }
  });
  await k.step('甲29 批量升级没等到结果：写「结果未知」，不说失败', async () => {
    const { e } = await upgrade({ success: false, reasonCode: 'UPGRADE_TIMEOUT', message: '已下发升级，3 分钟内没有收到结果，请稍后刷新查看版本', resultUnknown: true });
    await k.wait(async () => /已下发升级，3 分钟内没有收到结果/.test(await e.innerText()), 20000, async () => '写的是 ' + (await flat(e)).slice(0, 300)); const s = await flat(e); await p.unroute('**/probe-upgrade'); t.must(/结果未知/.test(s) && !/失败 1|复制更新命令/.test(s), '写的是 ' + s.slice(0, 400));
  });

  await k.step('甲23 改了上报间隔没保存就点「升级 Agent」，选「保存并升级」：看得到安装日志，页面上的版本自己变成新的', async () => {
    await edit(t.SID, 'connection'); const v = p.locator('[data-agent-version-note]'); await k.wait(async () => /可升级到/.test(await v.innerText()), 15000, async () => '一开始写的是 ' + await flat(v)); const before = await flat(v);
    await p.route('**/probe-upgrade', async (r) => { fs.copyFileSync(t.BIN + '/nodelux-agent-linux-amd64', agent + '.new'); fs.chmodSync(agent + '.new', 0o755); fs.renameSync(agent + '.new', agent); try { execFileSync('sudo', ['pkill', '-f', `[r]un --config ${t.D}/agent.json`]); } catch {} await r.fulfill({ json: { success: true, status: 1, code: 1, method: 'ssh', message: `已经 SSH 升级到 v${latest}，正在等待节点重新连上`, msg: '', log: '下载安装包\n校验通过\n服务已启动', resultUnknown: false } }); });
    await p.locator('#srv-report-interval').fill('4'); await k.btn(p, '升级 Agent').click(); await k.btn(k.dlg(p, '保存并升级 Agent？'), '保存并升级').click(); await t.reauth(p, 1500);
    await k.wait(async () => /校验通过[\s\S]*服务已启动/.test(await t.text(p)), 15000, '没看到安装日志'); await p.unroute('**/probe-upgrade'); await k.wait(async () => (await flat(v)).includes(`当前 v${latest}。`), 30000, async () => `原来是「${before}」，30 秒后还是「${await flat(v)}」`); return `${before} → ${await flat(v)}`;
  });

  await k.step('甲5 离线节点的删除弹窗：填到一半等 12 秒不会被清空；账单说明写「账单报告」', async () => {
    const id = sid['离线机']; await edit(id, 'connection'); await k.btn(p, '删除节点').click(); const d = k.dlg(p, '输入节点名称'), i = d.locator('#srv-delete-name-confirm'); await i.fill('离线'); await p.waitForTimeout(12000); t.must(await i.inputValue() === '离线', `12 秒后输入框里是「${await i.inputValue()}」`); t.must(/保留在账单报告里/.test(await d.innerText()), '写的是 ' + (await flat(d)).match(/历史账单与费用记录：.{0,20}/));
    await i.fill('离线机'); await k.btn(d, '删除节点').click(); await t.reauth(p, 1500); await k.wait(() => !t.rows(`select sid from servers where sid='${id}'`).length, 15000, '没删掉');
  });
});
