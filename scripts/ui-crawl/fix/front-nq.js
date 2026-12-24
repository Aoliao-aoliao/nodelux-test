// 网络质量：线路全丢包时，按真正的原因写（拒绝连接、解析失败、没有路由、没回应），不是一律「目标无响应」；回放时打开节点对比，曲线照样加载出来。
const fs = require('fs'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
require('./lib')(async (t) => {
  const S = t.SID, S2 = JSON.parse(fs.readFileSync(t.D + '/agent2.json', 'utf8')).sid, WHY = { refused: '目标拒绝连接', dns: '域名解析失败', unreachable: '网络不可达', timeout: '目标无响应' };
  const show = async (p) => { await p.goto(t.BASE + '/network-quality'); await p.locator(`tr[data-id="${S}"]`).waitFor(); await p.waitForTimeout(1500); };
  await t.step('17 全丢包的线路写明真正的原因', async (open) => {
    const p = await open(); await show(p); const st = (await t.api(p, '/api/monitor/batch-network-summary', { serverIds: [S] })).data[S].targetStatuses.filter((x) => x.state === 'fresh' && x.packetLossPct === 100); const lack = Object.keys(WHY).filter((k) => !st.some((x) => x.failureKind === k)); t.must(!lack.length, '探针没有报出这几种原因：' + lack.join('、') + '；实际：' + st.map((x) => `${x.targetName}=${x.failureKind}`).join('，'));
    await p.locator(`tr[data-id="${S}"] .nqb-node-name`).click(); const d = p.getByRole('dialog'); await d.waitFor(); await d.locator('.nqd-current-reason').first().waitFor(); const bad = [], good = [];
    for (const x of st) { const row = d.locator('tr.ln').filter({ hasText: x.targetName }).first(), s = (await row.locator('.nqd-current-reason').innerText().catch(() => '')).trim(); (s === WHY[x.failureKind] ? good : bad).push(`${x.targetName}写的是「${s}」${s === WHY[x.failureKind] ? '' : `，探针报的是 ${x.failureKind}`}`); }
    t.must(!bad.length, bad.join('；')); return good.join('；');
  });
  await t.step('新 一直没有数据的节点：表格和抽屉都写「没有数据」，不说丢包正常、没有异常', async (open) => {
    const p = await open(), no = t.rows("select sid from servers where name='离线机'")[0].sid; await show(p); const row = p.locator(`tr[data-id="${no}"]`); await row.waitFor(); const s = (await row.innerText()).replace(/\s+/g, ' '); t.must(!/统计时段内/.test(s), '表格里写的是：' + s);
    await row.locator('.nqb-node-name').click(); const d = p.getByRole('dialog'); await d.waitFor(); const score = d.locator('.nqd-net-score .nqd-pill').first(), inc = d.locator('.nqd-net-inc'); await t.wait(async () => !/读取中/.test(await score.innerText()) && !/分析中/.test(await inc.innerText()), '抽屉一直在读取', 20000);
    const x = (await score.innerText()).trim(), y = (await inc.innerText()).replace(/\s+/g, ' '); t.must(x === '没有数据', '三网成绩写的是「' + x + '」'); t.must(/没有数据/.test(y) && !/(?<!有)没有异常/.test(y), '异常时段写的是：' + y.slice(0, 200)); return y.slice(0, 60);
  });
  await t.step('21 正在回放时打开节点对比，曲线能加载出来，不会反复重新请求', async (open) => {
    // 每台节点请求了几次曲线。鼠标移过一行时，页面会提前加载这台的曲线（同一个地址），所以开始回放后等 1 秒再数
    const p = await open(), asked = { [S]: 0, [S2]: 0 }, most = () => Math.max(...Object.values(asked)); await p.route((u) => /view=series/.test(u.search) && u.searchParams.get('sid') in asked, async (r) => { asked[new URL(r.request().url()).searchParams.get('sid')]++; await sleep(700); await r.continue().catch(() => {}); }); await show(p); const play = p.locator('button.nqb-play'), playing = async () => (await play.getAttribute('aria-label')) === '暂停回放';
    for (const s of [S, S2]) await p.locator(`tr[data-id="${s}"] [data-pick]`).click(); await play.click(); await t.wait(playing, '没有开始回放'); await sleep(1000); asked[S] = asked[S2] = 0; await t.btn(p.locator('.nqb-dock'), /^对比$/).click(); const box = p.locator('.nqb-compare .nqd-chart-wrap'); await box.waitFor();
    const t0 = Date.now(); let done = 0; while (Date.now() - t0 < 60000 && !done) { const run = await playing(); if (!(await box.evaluate((e) => e.classList.contains('is-loading')))) done = run ? 1 : 2; else if (!run) done = 3; else await sleep(150); }
    t.must(done === 1, `回放了 ${Math.round((Date.now() - t0) / 1000)} 秒，直到回放结束曲线都没加载出来，同一台节点请求了 ${most()} 次`); await sleep(1500); t.must(most() === 1, `同一台节点请求了 ${most()} 次`); t.must(await box.locator('canvas').count(), '曲线没有画出来'); return `每台请求 ${most()} 次，${((Date.now() - t0 - 1500) / 1000).toFixed(1)} 秒加载完`;
  });
});
