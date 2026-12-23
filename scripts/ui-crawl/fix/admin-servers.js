// 服务器列表：更多菜单里改分组、批量改组、批量标签、批量升级、复制卸载命令、维护菜单、刷新失败的提示
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), L = '/admin/servers';
  const srv = t.rows('select sid,name from servers'), sid = Object.fromEntries(srv.map((x) => [x.name, x.sid])), real = srv.find((x) => x.sid === t.SID).name;
  const row = (n) => p.locator(`tr.srv-row[data-server-sid="${sid[n]}"]`);
  const list = async () => { await k.go(p, L); await row('离线机').waitFor(); };
  const more = async (n) => { await row(n).locator('button[aria-label$="更多操作"]').click(); const d = k.dlg(p, n); await d.waitFor(); return d; };
  const pill = (d, g) => d.locator('label.srv-group-check-pill', { hasText: g });
  const shut = async (d) => { await p.keyboard.press('Escape'); await d.waitFor({ state: 'hidden' }); };
  const choose = async (...names) => { await k.btn(p, '批量操作').click(); for (const n of names) await k.check(row(n).locator('label.admin-checkbox')); const b = p.locator('[role=region][aria-label=批量操作栏]'); t.must(new RegExp(`已选 ${names.length} 个`).test(await b.innerText()), '没选上'); return b; };
  const groups = (n) => { const id = Object.fromEntries(t.rows('select id,name from groups').map((x) => [x.id, x.name])); return JSON.parse(t.rows(`select group_ids from servers where sid='${sid[n]}'`)[0].group_ids).map((x) => id[x]); };

  await k.step('甲7 「更多」里改分组，再批量改组，重新打开「更多」看到的是新的分组', async () => {
    await list(); let d = await more('香港机'); const all = groups('香港机'); if (!all.includes('亚太')) { await pill(d, '亚太').click(); await k.toast(p, '分组已更新'); }
    if (groups('香港机').includes('默认分组')) { await pill(d, '默认分组').click(); await k.toast(p, '分组已更新'); }
    t.must(groups('香港机').join() === '亚太', '更多里改完，数据库里是 ' + groups('香港机')); await shut(d);
    const b = await choose('香港机'); await k.btn(b, '批量改组 / 配置').click(); d = k.dlg(p, '批量编辑（1 个节点）'); await d.waitFor(); await k.check(d.locator('label.admin-checkbox', { hasText: '替换所属分组' }));
    await k.check(pill(d, '默认分组')); await k.check(pill(d, '亚太'), false); await k.btn(d, '保存').click(); await k.toast(p, '已更新 1 个节点'); await d.waitFor({ state: 'hidden' });
    t.must(groups('香港机').join() === '默认分组', '批量改完，数据库里是 ' + groups('香港机'));
    d = await more('香港机'); const on = async (g) => pill(d, g).locator('input').isChecked(); t.must(await on('默认分组') && !(await on('亚太')), `重新打开显示：默认分组 ${await on('默认分组')}、亚太 ${await on('亚太')}`);
  });

  await k.step('甲11 同一个标签批量加两次：第二次写「已存在」，不算失败', async () => {
    k.expect(/TAG_EXISTS/); await list(); const b = await choose('香港机', '东京机'); await k.btn(b, '批量标签').click(); const d = k.dlg(p, '批量添加标签'); await d.waitFor(); const i = d.locator('input[aria-label=标签名称]'), res = d.locator('[role=region][aria-label=批量标签结果]');
    await i.fill('同名标签'); await k.btn(d, '添加').click(); await k.wait(async () => /新增 2/.test(await res.innerText()), 10000, '第一次没有新增 2'); await k.clear(p);
    await i.fill('同名标签'); await k.btn(d, '添加').click(); await k.wait(async () => /新增 0/.test(await res.innerText()), 10000, async () => '第二次显示 ' + (await res.innerText()).replace(/\s+/g, ' '));
    const s = (await res.innerText()).replace(/\s+/g, ' '); t.must(/已存在 2/.test(s) && !/失败/.test(s), '第二次显示 ' + s.slice(0, 160)); const m = await k.toast(p, '标签「同名标签」'); t.must(!/失败/.test(m), '提示是 ' + m);
    for (const n of ['香港机', '东京机']) t.must(JSON.parse(t.rows(`select tags from servers where sid='${sid[n]}'`)[0].tags).filter((x) => (x.name || x) === '同名标签').length === 1, n + ' 的标签不是一个');
    return m;
  });
  await k.step('甲22 标签名最多输入 20 个字，存得进去', async () => {
    await list(); const d0 = await more('离线机'); await k.btn(d0, /管理标签/).click(); const d = k.dlg(p, '当前标签'); await d.waitFor(); const i = d.locator('input[aria-label=标签名称]'); await i.click(); await p.keyboard.type('长'.repeat(28)); const n = (await i.inputValue()).length; t.must(n === 20, `能输入 ${n} 个字`);
    await k.btn(d, '添加').click(); await k.wait(() => /长{20}/.test(t.rows(`select tags from servers where sid='${sid['离线机']}'`)[0].tags), 8000, '没存进去');
  });

  await k.step('甲8 在线的 Windows 节点（0.3.5 以上）批量升级时不再直接跳过', async () => {
    const x = await t.api(p, `/admin/servers/${t.SID}/edit`, { data: { installProfile: { platform: 'windows' } } }); t.must(x.success, JSON.stringify(x).slice(0, 200)); t.must(t.rows(`select platform from servers where sid='${t.SID}'`)[0].platform === 'windows', '没改成 Windows');
    await list(); const b = await choose(real); await k.btn(b, '批量升级 Agent').click(); const d = k.dlg(p, /批量升级 Agent/); await k.wait(async () => /将跳过 \d+ 台/.test((await d.innerText()).replace(/\s+/g, ' ')), 25000, async () => '没核查完：' + (await d.innerText()).slice(0, 200));
    const s = (await d.innerText()).replace(/\s+/g, ' '); t.must(!/Windows \d+/.test(s) && !/复制更新命令/.test(s), '还是按 Windows 跳过：' + s.slice(0, 300)); await t.api(p, `/admin/servers/${t.SID}/edit`, { data: { installProfile: { platform: 'unix' } } }); return s.match(/目标版本.{0,120}/)?.[0];
  });

  await k.step('甲9 页面开着 30 秒后复制卸载命令，里面还是本面板的地址', async () => {
    await list(); const get = async () => { const d = await more('离线机'); await d.locator('div', { hasText: /^复制卸载命令/ }).last().locator('button', { hasText: 'Linux/macOS' }).click(); await k.toast(p, '已复制卸载命令'); await shut(d); return p.evaluate(() => navigator.clipboard.readText()); };
    const a = await get(); t.must(a.includes(t.BASE), '一开始就不对：' + a.slice(0, 200)); await p.waitForTimeout(30000); const b = await get(); t.must(b === a, '30 秒后安装脚本的地址变成了别的网站：' + b.replace(/https?:\/\/[^/\s]+/g, (x) => (x === t.BASE ? x : '〈别的网站〉')).slice(0, 200));
  });

  await k.step('甲10 「维护 → SSH 脚本」在当前页打开，不整页刷新', async () => {
    await list(); await p.evaluate(() => { window.__mark = 1; }); await p.locator('[data-maintenance-trigger]:visible').click(); await p.locator('[role=menuitem]:visible', { hasText: 'SSH 脚本' }).click();
    await p.waitForURL((u) => /\/admin\/ssh[_-]scripts/.test(u.pathname)); await t.until(p, /我的脚本/); t.must(await p.evaluate(() => window.__mark === 1), '整个网页重新加载了');
  });

  await k.step('甲25 批量改币种：先填了手动汇率又改回人民币，汇率不再跟着提交', async () => {
    await list(); const b = await choose('东京机'); await k.btn(b, '批量改组 / 配置').click(); const d = k.dlg(p, '批量编辑（1 个节点）'); await d.waitFor();
    await k.pick(p, d.locator('#bulk-currency'), /USD/); await d.locator('#bulk-manual-rate').fill('7.5'); await k.pick(p, d.locator('#bulk-currency'), /CNY/); const s = (await d.locator('[aria-label=本次将修改的字段摘要]').innerText()).replace(/\s+/g, ' ');
    t.must(!/手动汇率/.test(s), '摘要里还有：' + s); const l = k.spy(p, /./); await k.btn(d, '保存').click(); await k.toast(p, '已更新 1 个节点'); l.stop(); t.must(l.length && !/7\.5/.test(JSON.stringify(l)), '还是把汇率交上去了：' + JSON.stringify(l).slice(0, 300));
    const bill = JSON.parse(t.rows(`select data from servers where sid='${sid['东京机']}'`)[0].data).billing || {}; t.must(bill.currency === 'CNY' && !bill.manualRateCNY, '数据库里是 ' + JSON.stringify(bill));
  });

  await k.step('甲27 刷新列表失败时有提示，原来的节点还在', async () => {
    await list(); const d = await more('东京机'); await p.route('**/api/admin/v1/servers/overview*', (r) => r.abort()); await pill(d, '亚太').click(); const m = await k.toast(p, /服务器列表/); await p.unroute('**/api/admin/v1/servers/overview*'); await shut(d); t.must(await row('离线机').isVisible(), '列表空了'); return m;
  });
});
