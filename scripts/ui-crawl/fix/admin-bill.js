// 账单报告：用几台价格已知的节点，核对每月平均、最高花费、续费预计、商家对比写的数。下面的数都是手算的，没有用面板的算法
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), DAY = 86400, sid = {};
  const today = Math.floor((Date.now() / 1000 + 8 * 3600) / DAY) * DAY - 8 * 3600; // 今天零点（北京时间）
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' ').trim(), sees = async (l, want, why) => { const s = await flat(l); t.must(s.includes(want), `${why}：应该有「${want}」，页面写的是「${s.slice(0, 300)}」`); };
  // days：几天后的最后一秒到期；null 是没填到期时间
  const set = async (n, days, billing, more = {}) => { const r = await t.api(p, `/admin/servers/${sid[n]}/edit`, { expire_time: days === null ? 0 : today + (days + 1) * DAY - 1, data: { billing }, ...more }); t.must(r.success, n + ' 没存上：' + JSON.stringify(r).slice(0, 300)); };
  const cny = (price, cycle, more = {}) => ({ price, currency: 'CNY', cycle, ...more }), card = (s) => p.locator('.admin-stat-card', { hasText: s }).first();
  const open = async () => { await k.go(p, '/admin/billing-report'); await k.wait(async () => /¥/.test(await flat(card('每月平均（CNY）'))), 20000, '账单报告没出来'); await p.waitForTimeout(600); };
  const block = (title) => p.locator('.glass-card', { hasText: title }).last(), five = () => p.locator('.br-analysis-grid a[href^="/stats/"]').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));

  await t.api(p, `/admin/servers/${t.SID}/edit`, { data: { billing: {} } }); // 自带的那台填的是美元，这里没有汇率也要能核对
  for (const n of ['年付机', '月付机', '九十天机', '没填到期机', '一次付机', '免费机']) { const r = await t.api(p, '/admin/servers/add', { name: n, status: 1, data: { ssh: { host: '127.0.0.9' } } }); t.must(r.success, JSON.stringify(r).slice(0, 200)); sid[n] = r.data.sid; }
  const shop = t.rows("select id from merchants where name='示例商家'")[0].id;
  await set('年付机', 363, cny(600, 'yearly'), { merchant_id: shop }); await set('月付机', 9, cny(80, 'monthly')); await set('九十天机', 20, cny(90, 'custom', { periodDays: 90 }));
  await set('没填到期机', null, cny(12, 'yearly')); await set('一次付机', null, cny(5000, 'one_time'), { merchant_id: shop }); await set('免费机', null, cny(0, 'monthly'));

  await k.step('第一格是每月平均：年付的除以 12，90 天的除以 3，一次性付款的不算；下面写着一年约多少', async () => {
    await open(); const c = card('每月平均（CNY）'); await sees(c, '¥161.00', '每月平均（50+80+30+1）'); await sees(c, '6 个节点 · 一年约 ¥1,932.00', '一年约（161×12）'); return flat(c);
  });

  await k.step('12 个月续费预计算满一年：363 天后到期的年付节点也在里面；30 天内的只算两台', async () => {
    const y = card('12 个月续费预计（CNY）'), m = card('30 天续费预计（CNY）'); await sees(y, '¥1,920.00', '12 个月（600+80×12+90×4）'); await sees(m, '¥170.00', '30 天（80+90）'); await sees(m, '2 台要续费', '30 天几台'); return `${await flat(m)}；${await flat(y)}`;
  });

  await k.step('最高花费、Top 5、成本结构、商家对比都按每月平均比：每月 80 的排在每年 600 的前面', async () => {
    const c = card('最高花费节点'); await sees(c, '月付机', '最高花费'); await sees(c, '每月平均 ¥80.00 · 占比 49.69%', '最高花费'); const l = await five();
    t.must(l.length === 4 && [['月付机', '¥80.00', '49.69%'], ['年付机', '¥50.00', '31.06%'], ['九十天机', '¥30.00', '18.63%'], ['没填到期机', '¥1.00', '0.62%']].every((w, i) => w.every((x) => l[i].includes(x))), 'Top 5 写的是 ' + l.join(' / '));
    await sees(p.locator('.br-page'), 'Top 5 节点每月平均', '标题'); await sees(block('成本结构'), '按每月平均', '成本结构'); await sees(block('成本结构'), '¥161.00', '成本结构');
    const row = (s) => p.locator('tr[data-merchant-row]', { hasText: s }).first(); await row('示例商家').scrollIntoViewIfNeeded(); await sees(row('示例商家'), '¥50.00', '示例商家'); await sees(row('示例商家'), '31.06%', '示例商家'); await sees(row('未关联商家'), '¥111.00', '未关联商家'); return l.join(' / ');
  });

  await k.step('「未纳入预测」：没填到期时间的 2 台、一次性付款的 1 台；以前停在「年化对照」的，打开也是真要付的钱', async () => {
    const out = Number((await t.until(p, /(\d+) 未纳入预测/))[1]); t.must(out === 3, `应该是 3 台，写的是 ${out}`); await sees(p.locator('.br-quality-bar'), '缺到期 2', '数据缺口');
    await p.evaluate(() => sessionStorage.setItem('ds:admin:billing-report:view-state:v1', JSON.stringify({ forecastMode: 'annualized', sortKey: 'monthly', sortDir: 'desc' })));
    await open(); await sees(card('30 天续费预计（CNY）'), '¥170.00', '30 天'); await sees(card('12 个月续费预计（CNY）'), '¥1,920.00', '12 个月');
  });

  const total = () => p.locator('[data-billing-total]');
  await k.step('明细最下面的合计按怎么付分开写：月付每月多少、年付每年多少、90 天付一次的、一次性的、免费的；筛选以后只加剩下的', async () => {
    const all = async (l, why) => { for (const w of l) await sees(total(), w, why); };
    await total().scrollIntoViewIfNeeded(); await all(['合计 · 6 节点', '每月平均 ¥161.00 · 一年约 ¥1,932.00', '月付 1 台 · 每月 ¥80.00', '每 90 天付 1 台 · 每次 ¥90.00', '年付 2 台 · 每年 ¥612.00', '一次性付款 1 台 ¥5,000.00', '免费 1 台'], '全部'); const s = await flat(total());
    await t.btn(p.locator('#billing-node-workspace'), /^有风险/).click(); await k.wait(async () => /合计 · 4 节点/.test(await flat(total())), 5000, async () => '有风险的应该是 4 台：' + await flat(total()));
    await all(['每月平均 ¥111.00 · 一年约 ¥1,332.00', '月付 1 台 · 每月 ¥80.00', '每 90 天付 1 台 · 每次 ¥90.00', '年付 1 台 · 每年 ¥12.00', '免费 1 台'], '只看有风险的'); t.must(!/一次性/.test(await flat(total())), '筛掉的还在合计里');
    await t.btn(p.locator('#billing-node-workspace'), /^全部/).click(); await k.wait(async () => /合计 · 6 节点/.test(await flat(total())), 5000, '点「全部」没有变回来'); return s;
  });

  await k.step('控制台的续费日历也是 12 个月，和账单报告的数对得上', async () => {
    await k.go(p, '/admin/dashboard'); const c = p.locator('[data-dashboard-block=renewalCalendar]'); await k.wait(async () => { await c.scrollIntoViewIfNeeded(); return /笔/.test(await flat(c)); }, 20000, '续费日历没出来'); await sees(c, '未来 12 个月续费现金流', '续费日历'); await sees(c, '12 个月 17 笔 · ¥1,920', '续费日历（1+12+4 笔）');
    const next = c.locator('[data-renewal-calendar-next]'); for (let i = 0; i < 12; i++) await next.click(); t.must(await next.isDisabled(), '翻到明年这个月后还能往后翻'); const at = new Date((today + 363 * DAY + 8 * 3600) * 1000).toISOString().slice(0, 7), here = await c.locator('[data-month]').getAttribute('data-month'); if (at < here) await c.locator('[data-renewal-calendar-prev]').click(); await sees(c.locator('.dash-cal-day.is-event', { hasText: '600' }).first(), '1台', '363 天后那次');
  });

  await k.step('过期两天没续的：欠的这次和下个月的都算进 30 天，写 2 台', async () => {
    await set('月付机', -2, cny(80, 'monthly')); await open(); const m = card('30 天续费预计（CNY）'); await sees(m, '¥250.00', '30 天（80+80+90）'); await sees(m, '2 台要续费', '30 天几台'); await set('月付机', 9, cny(80, 'monthly')); return flat(m);
  });

  await k.step('几种宽度下，四张卡片和最下面合计的字都放得下、不叠在一起', async () => {
    try {
      for (const w of [1920, 1440, 1100, 820, 390]) {
        await p.setViewportSize({ width: w, height: 1000 }); await open();
        const bad = await p.locator('.br-page .admin-stat-grid').first().evaluate((g) => [...g.children].flatMap((c) => { const b = c.getBoundingClientRect(); return [...c.querySelectorAll('.admin-stat-card-label,.admin-stat-card-value,.admin-stat-card-meta')].filter((x) => { const r = document.createRange(); r.selectNodeContents(x); const q = r.getBoundingClientRect(); return q.right > b.right + 1 || q.bottom > b.bottom + 1; }).map((x) => x.innerText); }));
        t.must(!bad.length, `${w} 宽时超出卡片：` + bad.join('、')); await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: `out/bill-${w}.png`, animations: 'disabled' });
        await total().scrollIntoViewIfNeeded(); const out = await total().evaluate((e) => { const b = e.getBoundingClientRect(); return [...e.querySelectorAll('span')].filter((x) => { const q = x.getBoundingClientRect(); return q.right > b.right + 1 || q.bottom > b.bottom + 1; }).map((x) => x.innerText); });
        t.must(!out.length, `${w} 宽时超出合计那一格：` + out.join('、')); await total().screenshot({ path: `out/bill-total-${w}.png`, animations: 'disabled' });
      }
    } finally { await p.setViewportSize({ width: 1440, height: 1000 }); }
  });

  await k.step('全是一次性付款的：没有每月平均可比，按付的钱比，不会空着', async () => {
    for (const n of ['年付机', '月付机', '九十天机', '没填到期机', '免费机']) await set(n, null, {});
    await open(); await sees(card('每月平均（CNY）'), '¥0.00', '每月平均'); await sees(card('每月平均（CNY）'), '1 个节点 · 一次性付款共 ¥5,000.00', '下面的小字'); const c = card('最高花费节点'); await sees(c, '一次付机', '最高花费'); await sees(c, '一次付 ¥5,000.00 · 占比 100%', '最高花费'); await sees(p.locator('.br-page'), 'Top 5 节点费用', '标题'); await sees(block('成本结构'), '按付的钱', '成本结构'); await sees(total(), '合计 · 1 节点 一次性付款共 ¥5,000.00', '合计'); return flat(c);
  });
});
