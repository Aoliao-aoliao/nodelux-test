// 定时任务：新建不动原来的备份任务、数字框能清空、执行中的进度、需处理的数字、刷新后自己更新
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), P = '/admin/scheduled-tasks', p = await k.open();
  const tasks = () => k.setting('sched.tasks') || [], byName = (n) => tasks().find((x) => x.name === n), row = (n) => p.locator('tr.st-row', { hasText: n }).first();
  const card = async (label) => { const c = p.locator('section[aria-label="调度状态概览"] > *', { hasText: label }).first(); return (await c.innerText()).replace(/\s+/g, ' '); };
  const type = (d, x) => d.locator('.st-type-card', { hasText: x });
  const newTask = async (kind = '节点脚本') => { await k.go(p, P); await row('脚本任务').waitFor(); await k.btn(p, /^\s*新建任务/).click(); const d = k.dlg(p, '定时任务'); await d.locator('#st-task-name-input').waitFor(); if (kind && await type(d, kind).getAttribute('aria-pressed') !== 'true') await type(d, kind).click(); return d; };
  const save = async (d, m) => { await k.btn(d, '保存任务').click(); await k.toast(p, m); await d.waitFor({ state: 'hidden' }); };
  const editTask = async (n) => { await row(n).locator('button[aria-label$="更多操作"]').click(); await p.locator('[role=menuitem]:visible', { hasText: '编辑' }).first().click(); const d = k.dlg(p, '编辑定时任务'); await d.waitFor(); return d; };

  await k.step('4 已有备份任务时再新建：不选类型直接填好保存，存成另一个任务，原来的备份任务一点不变', async () => {
    let d = await newTask('数据库备份'); await d.locator('#st-task-name-input').fill('每天备份'); await d.locator('#st-cron-expr-input').fill('15 4 * * *'); await save(d, '已保存定时任务'); t.must(byName('每天备份'), '备份任务没存进数据库'); const old = JSON.stringify(byName('每天备份')); await row('每天备份').waitFor();
    d = await newTask(''); await row('每天备份').waitFor(); const title = (await d.locator('h2').first().innerText()).trim(), name = await d.locator('#st-task-name-input').inputValue(); t.must(title === '新建定时任务' && name !== '每天备份', `打开的是「${title}」，名称是「${name}」`);
    await d.locator('#st-task-name-input').fill('第二个任务'); const i = d.locator('#st-agent-script-input'); if (await i.count()) await i.fill('echo ok'); await save(d, /已保存(定时|节点脚本)任务/);
    t.must(byName('每天备份'), '原来的备份任务没了，剩下：' + tasks().map((x) => `${x.name}/${x.type}/${x.cronExpr}`).join('、')); t.must(JSON.stringify(byName('每天备份')) === old, '备份任务变成了 ' + JSON.stringify(byName('每天备份')));
    t.must(byName('第二个任务')?.type === 'agent_script' && tasks().filter((x) => x.type === 'database_backup').length === 1, '任务数不对'); await row('每天备份').waitFor(); await row('第二个任务').waitFor();
  });

  await k.step('40 小时、分钟、日期能删空再重新填，存下来的就是填的', async () => {
    const d = await newTask(), num = (x) => d.locator('label.st-cron-control-item', { hasText: x }).locator('input'), retype = async (x, v) => { const i = num(x); await i.click(); await i.press('Control+a'); await i.press('Backspace'); const e = await i.inputValue(); t.must(e === '', `「${x}」删空后又变成 ${e}`); await p.keyboard.type(v); t.must(await i.inputValue() === v, `「${x}」填 ${v} 变成 ${await i.inputValue()}`); };
    await k.btn(d, '每月').click(); await retype('小时', '15'); await retype('分钟', '45'); await retype('日期', '28'); t.must(await d.locator('#st-cron-expr-input').inputValue() === '45 15 28 * *', '表达式是 ' + await d.locator('#st-cron-expr-input').inputValue());
    await k.btn(d, /间隔|每隔/).click(); await retype('间隔小时', '8'); await k.btn(d, '每月').click(); await retype('小时', '15'); await retype('分钟', '45'); await retype('日期', '28');
    await d.locator('#st-task-name-input').fill('每月脚本'); await d.locator('#st-agent-script-input').fill('echo month'); await save(d, '已保存节点脚本任务'); t.must(byName('每月脚本').cronExpr === '45 15 28 * *', '存成了 ' + byName('每月脚本').cronExpr); t.must(/45 15 28 \* \*/.test(await row('每月脚本').innerText()), '列表里不对');
  });

  await k.step('41 立即执行：没有进度时不写 0%，写正在执行', async () => {
    let d = await newTask(); await d.locator('#st-task-name-input').fill('慢脚本'); await d.locator('#st-agent-script-input').fill('sleep 12; echo done'); await k.set(k.sw(d, '启用定时调度'), true); await save(d, '已保存节点脚本任务'); await k.btn(row('慢脚本'), '立即执行').click();
    await k.wait(async () => /执行中/.test(await row('慢脚本').innerText()), 8000, '没显示执行中'); await p.waitForTimeout(4000); const x = (await row('慢脚本').innerText()).replace(/\s+/g, ' '); t.must(!/\b0%/.test(x), '还写着 0%：' + x); t.must(/正在|执行中/.test(x), x);
    await k.toast(p, '已完成任务执行', 30000); await k.wait(async () => /最近成功/.test(await row('慢脚本').innerText()), 8000, '完成后没写最近成功');
  });
  await k.step('43 脚本执行中刷新页面：跑完后页面自己变成最近成功', async () => {
    await k.btn(row('慢脚本'), '立即执行').click(); await k.wait(() => byName('慢脚本').lastStatus === 'running', 8000, '数据库里没变成执行中'); await p.reload(); await row('慢脚本').waitFor(); t.must(/执行中/.test(await row('慢脚本').innerText()), '刷新后没显示执行中：' + (await row('慢脚本').innerText()).replace(/\s+/g, ' '));
    await k.wait(() => byName('慢脚本').lastStatus !== 'running', 30000, '脚本一直没跑完'); await k.wait(async () => /最近成功/.test(await row('慢脚本').innerText()), 12000, async () => '跑完 12 秒后页面还是：' + (await row('慢脚本').innerText()).replace(/\s+/g, ' '));
  });

  await k.step('新 运行记录按任务单独列：条数和菜单里写的一样，没跑过的写还没有记录', async () => {
    const n = (id) => t.rows(`select count(*) n from sched_runs where task_id='${id}'`)[0].n, see = async (name) => { await k.go(p, P); await row(name).waitFor(); await row(name).locator('button[aria-label$="更多操作"]').click(); const i = p.locator('[role=menuitem]:visible', { hasText: '运行记录' }).first(), says = (await i.innerText()).trim(); await i.click(); const d = k.dlg(p, name + ' · 运行记录'); await d.waitFor(); await k.wait(async () => /共 \d+ 条|尚未产生执行记录/.test(await d.innerText()), 10000, '一直在读取'); return { says, list: await d.locator('ol[aria-label="任务运行记录列表"] > li').count(), foot: (await d.innerText()).match(/共 \d+ 条记录|尚未产生执行记录/)?.[0] }; };
    const want = n(byName('慢脚本').id), a = await see('慢脚本'); t.must(want >= 2, `慢脚本只有 ${want} 次记录，没法看`); t.must(a.list === want && a.says === `运行记录（${want}）` && a.foot === `共 ${want} 条记录`, `数据库里 ${want} 次，页面上是 ${JSON.stringify(a)}`);
    t.must(n(byName('每天备份').id) === 0, '每天备份已经跑过了'); const b = await see('每天备份'); t.must(b.list === 0 && b.says === '运行记录' && b.foot === '尚未产生执行记录', '没跑过的任务，页面上是 ' + JSON.stringify(b)); return a.says;
  });

  const run = async (n, ok) => { await k.btn(row(n), '立即执行').click(); await k.wait(() => ['running', 'completed', 'failed'].includes(byName(n).lastStatus), 8000, '没开始'); await k.wait(async () => new RegExp(ok ? '最近成功' : '最近失败').test(await row(n).innerText()), 30000, async () => '列表里是 ' + (await row(n).innerText()).replace(/\s+/g, ' ')); };
  await k.step('42 失败的任务重跑成功后，「需处理」回到 0', async () => {
    let d = await newTask(); await d.locator('#st-task-name-input').fill('会失败'); await d.locator('#st-agent-script-input').fill('exit 3'); await k.set(k.sw(d, '启用定时调度'), true); await save(d, '已保存节点脚本任务'); t.must(/需处理 0/.test(await card('需处理')), '一开始就是 ' + await card('需处理'));
    await run('会失败', false); await k.wait(async () => /需处理 1 会失败 最近失败/.test(await card('需处理')), 8000, async () => '失败后写的是 ' + await card('需处理'));
    d = await editTask('会失败'); await d.locator('#st-agent-script-input').fill('exit 0'); await save(d, '已保存节点脚本任务'); await run('会失败', true); await k.wait(async () => /需处理 0 无需操作/.test(await card('需处理')), 8000, async () => '重跑成功后还写着 ' + await card('需处理'));
  });
  await k.step('42 失败的任务删掉后，「需处理」回到 0', async () => {
    const d = await editTask('会失败'); await d.locator('#st-agent-script-input').fill('exit 4'); await save(d, '已保存节点脚本任务'); await run('会失败', false); await k.wait(async () => /需处理 1/.test(await card('需处理')), 8000, '失败后没有加 1');
    await row('会失败').locator('button[aria-label$="更多操作"]').click(); await p.locator('[role=menuitem]:visible', { hasText: '删除' }).first().click(); await k.btn(k.dlg(p, '删除定时任务'), '删除任务').click(); await k.toast(p, '已删除定时任务'); t.must(!byName('会失败'), '数据库里还有'); await k.wait(async () => /需处理 0/.test(await card('需处理')), 8000, async () => '删掉后还写着 ' + await card('需处理'));
  });
});
