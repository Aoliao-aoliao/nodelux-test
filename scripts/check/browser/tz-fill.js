// tz.js 的后一半：在每个时区的浏览器里真的填日期和时间，保存、刷新后看还是不是同一天、同一刻，并和数据库、接口里的值对。
// 填的日子特意选了各地换夏令时的那天、月底和闰日。
const H = 3600000, CN = 8 * H, pad = (n) => String(n).padStart(2, '0');
const bj = (ms) => { const d = new Date(ms + CN); return { ymd: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, hm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, md: `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` }; };
const at = (ymd, hm = '00:00') => Date.parse(`${ymd}T${hm}:00Z`) - CN, dayEnd = (ymd) => at(ymd) / 1000 + 86399;
const DAYS = [['2027-03-13', '2026-11-01'], ['2027-03-14', '2026-11-01'], ['2027-04-04', '2026-09-27'], ['2028-02-29', '2026-10-31'], ['2027-01-31', '2026-12-01']]; // 到期日、开始日
module.exports = async ({ BASE, SID, ZONES, C, found, sh, wait, press, D, order }) => {
  const db = (q) => sh(`sqlite3 -readonly ${D}/data/nodelux.db "${q}"`); let done = 0;
  for (let i = 0; i < ZONES.length; i++) {
    const [z, l] = ZONES[i], c = C[i], p = await c.newPage(), [exp, start] = DAYS[i], who = `${z} ${l}`; p.setDefaultTimeout(12000);
    p.on('pageerror', (e) => found('脚本错误', who, e.message));
    const get = async (u) => (await (await c.request.get(BASE + u)).json()).data;
    const step = async (name, fn) => { if (process.env.ONLY && !name.includes(process.env.ONLY)) return; try { const r = await fn(); done++; console.log(`  对 ${who} ${name}：${r}`); } catch (e) { found('填写', `${who} ${name}`, e.message.split('\nCall log')[0]); await p.screenshot({ path: `${process.env.OUT || '.'}/${who}_${name}.png`.replace(/[^\p{L}\p{N}_./-]+/gu, '_') }).catch(() => {}); } };
    const eq = (a, b, what) => { if (String(a) !== String(b)) throw new Error(`${what}：应该是 ${b}，实际是 ${a}`); return a; };
    const fill = async (id, v) => { const x = p.locator(id); await x.scrollIntoViewIfNeeded(); await x.fill(v); await x.press('Tab'); };
    const btn = (re) => p.locator('button:visible').filter({ hasText: re }).last(), text = () => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    const pick = async (id, label) => { const box = p.locator('.admin-datetime-field').filter({ has: p.locator(id) }); await box.locator('.admin-datetime-trigger').click(); await p.waitForTimeout(300); await p.locator('.ds-popover:visible button').filter({ hasText: label }).click(); await p.waitForTimeout(400); const v = await p.locator(id).inputValue(); return { v, today: async () => { await box.locator('.admin-datetime-trigger').click(); await p.waitForTimeout(400); const d = await p.evaluate(() => document.querySelector('.admin-datepicker-day[data-today]')?.dataset.date || ''); await p.keyboard.press('Escape'); return d; } }; };
    const billing = async () => { await p.goto('about:blank'); await p.goto(`${BASE}/admin/servers/${SID}#billing`); await p.locator('#srv-billing-expire-date').waitFor(); await p.waitForTimeout(1500); if (!(await p.locator('#srv-billing-start-date').count())) await press(p, ['更多费用设置', '更多设置', '更多', '.*高级.*', '.*更多.*']); };
    const hm = `${pad(5 + i)}:${pad(10 + i * 7)}`, rday = 11 + i;

    await step('到期日、账单开始日、流量重置日和时刻', async () => {
      await billing(); await fill('#srv-billing-expire-date', exp); if (await p.locator('#srv-billing-start-date').count()) await fill('#srv-billing-start-date', start);
      await press(p, '每月清零'); await p.waitForTimeout(300); await fill('#srv-traffic-reset-day', String(rday)); if (await btn(/^改时刻$/).count()) await btn(/^改时刻$/).click(); await fill('#srv-traffic-reset-time', hm);
      await btn(/^\s*保存修改\s*$/).click(); await p.waitForTimeout(3000);
      const [e, data] = db(`select expire_time||'~'||data from servers where sid='${SID}'`).split(/~(.*)/s), j = JSON.parse(data); eq(e, dayEnd(exp), `数据库里的到期时间（应为北京时间 ${exp} 当天最后一秒）`);
      await billing(); eq(await p.locator('#srv-billing-expire-date').inputValue(), exp, '刷新后的到期日'); eq(await p.locator('#srv-traffic-reset-day').inputValue(), rday, '刷新后的重置日');
      if (await p.locator('#srv-traffic-reset-time').count()) eq(await p.locator('#srv-traffic-reset-time').inputValue(), hm, '刷新后的重置时刻'); else throw new Error('刷新后没有重置时刻');
      const sd = j.billing?.startDate ?? j.billing?.start_date ?? j.billing?.startTime; if (await p.locator('#srv-billing-start-date').count()) eq(await p.locator('#srv-billing-start-date').inputValue(), start, '刷新后的账单开始日');
      const left = Math.round((Date.parse(exp) - Date.parse(bj(Date.now()).ymd)) / 86400000), t = await text(); if (!t.includes(`${left} 天后到期`)) throw new Error(`剩余天数应为 ${left} 天：${t.match(/.{0,20}天后到期.{0,10}/)?.[0]}`);
      return `到期 ${exp}、开始 ${start}（库里 ${JSON.stringify(sd)}）、每月 ${rday} 日 ${hm}，剩 ${left} 天`;
    });
    await step('本期起止和本期已用', async () => {
      const now = Date.now(), t = bj(now), [y, m] = t.ymd.split('-').map(Number), here = at(`${y}-${pad(m)}-${pad(rday)}`, hm), from = here <= now ? here : at(m === 1 ? `${y - 1}-12-${pad(rday)}` : `${y}-${pad(m - 1)}-${pad(rday)}`, hm);
      const j = JSON.stringify(await get(`/api/stats/${SID}/detail`)), want = from / 1000; if (!j.includes(String(want)) && !j.includes(String(from))) throw new Error(`接口里没有本期开始时间 ${want}（北京 ${bj(from).ymd} ${hm}）`);
      const [fy, fm] = bj(from).ymd.split('-').map(Number), next = at(fm === 12 ? `${fy + 1}-01-${pad(rday)}` : `${fy}-${pad(fm + 1)}-${pad(rday)}`, hm), w = `${bj(next).ymd.replace(/-/g, '/')} ${hm}`; if (!j.includes(String(next / 1000))) throw new Error(`接口里的下次重置不是北京时间 ${w}`);
      await p.goto(BASE + '/'); await p.waitForTimeout(6000); await p.locator(`[id="${SID}_TRAFFIC"]:visible`).first().hover(); await p.waitForTimeout(700); const s = await p.evaluate(() => document.body.textContent); await p.mouse.move(2, 2); if (!s.includes('下次重置: ' + w)) throw new Error(`首页应该写「下次重置: ${w}」，写的是 ${s.match(/下次重置.{0,24}/)?.[0]}`);
      const left = await p.locator(`[data-days-until-expiry]`).evaluateAll((a) => a.map((e) => [e.dataset.sid || e.id, e.dataset.daysUntilExpiry, e.innerText.match(/到期\s*([^\n]+)/)?.[1]])); const day0 = Date.parse(bj(now).ymd), rows = db('select sid,expire_time from servers where expire_time>0').split('\n').map((r) => r.split('|')); for (const [sid, e] of rows) { const n = Math.round((Date.parse(bj(e * 1000).ymd) - day0) / 86400000), c = left.find((v) => String(v[0]).includes(sid)); if (c) eq(c[1], n, `首页上 ${sid} 的剩余天数`); }
      await p.locator('#expiry-summary-btn').click(); const cnt = await p.evaluate(() => ['3', '7', '30'].map((d) => document.getElementById('expiring-nodes-' + d)?.textContent).join('/')); const days = rows.map(([, e]) => Math.round((Date.parse(bj(e * 1000).ymd) - day0) / 86400000)), inDays = (n) => days.filter((d) => d >= 0 && d <= n).length; eq(cnt, [3, 7, 30].map(inDays).join('/'), '首页「3 / 7 / 30 天内到期」的台数');
      return `从 ${bj(from).ymd} ${hm} 起，下次重置 ${w}；3/7/30 天内到期 ${cnt} 台`;
    });
    await step('日历里的「今天」', async () => { await billing(); const n = bj(Date.now()).ymd, r = await pick('#srv-billing-expire-date', '今天'); eq(r.v, n, '点「今天」填进去的'); return eq(await r.today(), n, '日历上标出的今天'); });
    await step('时间选择里的「现在」', async () => { const r = await pick('#srv-traffic-reset-time', '现在'), n = Date.now(); if (![0, 60000].some((d) => bj(n - d).hm === r.v)) throw new Error(`点「现在」填进去 ${r.v}，北京时间是 ${bj(n).hm}（旁边写着 UTC+8）`); return r.v; });
    await step('续一期、续一年', async () => { await fill('#srv-billing-expire-date', '2027-01-31'); await btn(/^\s*\+1 期\s*$/).click(); await p.waitForTimeout(500); eq(await p.locator('#srv-billing-expire-date').inputValue(), '2027-02-28', '1 月 31 日续一个月'); await fill('#srv-billing-expire-date', '2028-02-29'); await press(p, ['\\+1 年', '1 年']); await p.waitForTimeout(500); return eq(await p.locator('#srv-billing-expire-date').inputValue(), '2029-02-28', '闰日续一年'); });
    await step('记一笔账单调整', async () => {
      await billing(); await btn(/记一笔调整/).click(); await p.locator('#srv-adj-start').waitFor(); await p.waitForTimeout(800); const pre = `${await p.locator('#srv-adj-start').inputValue()} ${await p.locator('#srv-adj-start-time').inputValue()}`;
      await p.locator('#srv-adj-amount').fill(String(1 + i / 100)); await fill('#srv-adj-start', start); await fill('#srv-adj-start-time', '02:30'); await fill('#srv-adj-end', exp); await fill('#srv-adj-end-time', '03:15'); await btn(/^\s*添加调整\s*$/).click(); await p.waitForTimeout(2500);
      const v = JSON.parse(db(`select data from servers where sid='${SID}'`)).billing_adjustments?.at(-1); if (!v) throw new Error('没有存进去：' + (await text()).match(/.{0,60}调整.{0,60}/)?.[0]); eq(v.period_start ?? v.PeriodStart ?? v.periodStart, at(start, '02:30') / 1000, '账期开始'); eq(v.period_end ?? v.PeriodEnd ?? v.periodEnd, at(exp, '03:15') / 1000, '账期结束'); return `默认从 ${pre} 开始，存成 ${start} 02:30 到 ${exp} 03:15`;
    });
    await step('免打扰时段', async () => {
      await p.goto(`${BASE}/admin/notification#tasks`); await btn(/通知设置/).waitFor(); await p.waitForTimeout(1200); const open = async () => { await btn(/通知设置/).click(); await p.locator('#notif-dnd-start').waitFor(); await p.waitForTimeout(900); }; await open();
      if (await p.locator('#notif-dnd-start').isDisabled()) await p.getByRole('switch', { name: '启用免打扰时段' }).click(); await fill('#notif-dnd-start', `22:${pad(10 + i)}`); await fill('#notif-dnd-end', `07:${pad(20 + i)}`); await btn(/^\s*保存策略\s*$/).click(); await p.waitForTimeout(2000);
      const v = db(`select v from settings where v like '%22:${pad(10 + i)}%'`); if (!v.includes(`07:${pad(20 + i)}`)) throw new Error('数据库里没有这个时段'); await p.reload(); await btn(/通知设置/).waitFor(); await p.waitForTimeout(1200); await open(); eq(await p.locator('#notif-dnd-start').inputValue(), `22:${pad(10 + i)}`, '刷新后的开始时间'); eq(await p.locator('#notif-dnd-end').inputValue(), `07:${pad(20 + i)}`, '刷新后的结束时间');
      const t = await text(); if (!/UTC\+8/.test(t)) throw new Error('没写明是北京时间'); return `22:${pad(10 + i)}–07:${pad(20 + i)}`;
    });
    await step('规则静默时段的 7 天预览', async () => {
      await p.goto('about:blank'); await p.goto(`${BASE}/admin/notification#tasks`); await btn(/^\s*新建规则\s*$/).waitFor(); await p.waitForTimeout(1200); await btn(/^\s*新建规则\s*$/).click(); const d = p.locator('[role=dialog]:visible').last(), more = d.locator('summary').filter({ hasText: '静默时段' }); await d.locator('button.notif-type-tile').filter({ hasText: '平均带宽超过阈值' }).first().click(); await more.waitFor(); // 只有带宽、流量两种规则能设静默时段
      await p.waitForTimeout(800);
      await more.click(); await d.locator('button').filter({ hasText: '添加时段' }).click(); await p.waitForTimeout(400); const t = (await d.locator('[data-quiet-preview]').innerText()).replace(/\s+/g, ' '), ymd = bj(Date.now()).ymd, [, m, dd] = ymd.split('-').map(Number), w = `${m}/${dd} 周${'日一二三四五六'[new Date(ymd).getUTCDay()]} · UTC+8`;
      if (!t.includes(`${w} 静默 23:00–次日 08:00`)) throw new Error(`第一行应该是「${w} 静默 23:00–次日 08:00」：${t.slice(0, 160)}`); await p.goto('about:blank'); return w;
    });
    await step('定时任务：每天几点、下次执行', async () => {
      await p.goto(BASE + '/admin/scheduled-tasks'); await btn(/新建任务/).waitFor(); await p.waitForTimeout(1500); const h = (3 + i * 5) % 24, list = (await get('/api/admin/scheduled-tasks')).tasks, k = list.find((x) => x.type === 'agent_script') || list[0];
      const csrf = (await (await c.request.get(BASE + '/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/)[1], r = await c.request.patch(`${BASE}/api/admin/scheduled-tasks/${k.id}`, { headers: { 'X-CSRF-Token': csrf }, data: { enabled: true, cronExpr: `20 ${h} * * *` } }); if (!r.ok()) throw new Error('改任务失败 ' + (await r.text()).slice(0, 200));
      const n = (await get('/api/admin/scheduled-tasks')).tasks.find((x) => x.id === k.id).nextRunAt; eq(bj(n * 1000).hm, `${pad(h)}:20`, '接口算出的下次执行（北京时间）'); await p.reload(); await p.waitForTimeout(3500); const t = await text(), w = `${bj(n * 1000).ymd.replace(/-/g, '/')} ${pad(h)}:20:00`; if (!t.includes(w)) throw new Error(`列表里没有「${w}」：${t.match(/(\d{4}\/)?\d\d[-/]\d\d \d\d:\d\d/g)?.join('、') || t.slice(-400)}`);
      await btn(/新建任务/).click(); await p.waitForTimeout(1500); const e = p.locator('#st-cron-expr-input'); await e.fill(`40 ${h} 1 * *`); await p.waitForTimeout(2500); const s = await p.locator('.st-cron-preview-time').allInnerTexts(); if (!s.length || !s.every((x) => /[/-]01 /.test(x) && x.includes(`${pad(h)}:40`))) throw new Error('预览的执行时间不对：' + s.join('、')); await p.keyboard.press('Escape'); return `每天 ${pad(h)}:20，下次 ${bj(n * 1000).ymd}；预览 ${s[0]}`;
    });
    await step('心跳截止时间', async () => {
      const ep = (await get('/api/admin/v1/notification/inbound/endpoints')), e = (Array.isArray(ep) ? ep : ep.endpoints || ep.items || []).find((x) => x.kind === 'heartbeat'); if (!e) throw new Error('没有心跳入口 ' + JSON.stringify(ep).slice(0, 200)); await p.goto(`${BASE}/admin/notification#inbound`); await p.waitForTimeout(3500);
      await p.locator('tr,article,li,.admin-table-row').filter({ hasText: e.name }).last().locator('button:visible').filter({ hasText: /详情|编辑|管理|查看/ }).first().click(); const x = p.locator('input[aria-label="截止时间"]:visible'); await x.waitFor(); await p.waitForTimeout(800); const v = `0${1 + i}:45`; await x.fill(v); await x.press('Tab'); await btn(/^\s*保存修改\s*$/).click(); await p.waitForTimeout(2000);
      const e2 = await get(`/api/admin/v1/notification/inbound/endpoints/${e.id}`), due = e2.dueAt || e2.due_at || e2.nextDueAt; const ms = typeof due === 'string' ? Date.parse(due) : due > 1e11 ? due : due * 1000; eq(bj(ms).hm, v, '接口里的下次截止（北京时间）'); await p.waitForTimeout(500); const t = await text(); if (!t.includes(`${bj(ms).md.replace('-', '/')} ${v}`) && !t.includes(`${bj(ms).md} ${v}`)) throw new Error(`页面上的下次截止不对：${t.match(/下次截止.{0,30}/)?.[0]}，应为 ${bj(ms).md} ${v}`);
      if (!/UTC\+8|北京时间/.test(await p.locator('[role=dialog]:visible').last().innerText())) throw new Error('截止时间旁边没写明是北京时间'); return `每天 ${v}，下次 ${bj(ms).ymd}`;
    });
    await step('分享链接的过期时间', async () => {
      await p.goto(`${BASE}/admin/stats-share-tokens`); await btn(/创建分享链接/).waitFor(); await p.waitForTimeout(1500); const j = await get('/api/admin/v1/stats-share-tokens?status=active&page=1&pageSize=100'), list = j.items || j.tokens || j.list || j, x = list[0], raw = x.expiresAt ?? x.expires_at, e = typeof raw === 'string' && !/^\d+$/.test(raw) ? Date.parse(raw) : raw > 1e11 ? +raw : raw * 1000, w = `${bj(e).ymd.replace(/-/g, '/')} ${bj(e).hm}`; const t = await text(); if (!t.includes(w)) throw new Error(`应该写 ${w}，页面写 ${t.match(/\d{4}\/\d\d\/\d\d \d\d:\d\d(:\d\d)?/g)?.slice(0, 4).join('、')}`); return w;
    });
    await step('登录会话的时间', async () => {
      const j = await get('/api/admin/v1/security/sessions'), list = j.sessions || j.items || j, x = list.find((v) => v.current || v.isCurrent) || list[0], raw = x.createdAt ?? x.created_at ?? x.loginAt, e = typeof raw === 'string' && !/^\d+$/.test(raw) ? Date.parse(raw) : raw > 1e11 ? +raw : raw * 1000; await p.goto(BASE + '/admin/security-settings'); await p.waitForTimeout(4000); await press(p, ['.*会话.*']); await p.waitForTimeout(1500); const t = await text(), w = bj(e); if (!t.includes(w.hm)) throw new Error(`应该写 ${w.ymd} ${w.hm}，页面写 ${t.match(/(\d{1,4}[-/])?\d{1,2}[-/]\d{1,2},? \d{1,2}:\d{2}/g)?.slice(0, 5).join('、')}`); return `${w.ymd} ${w.hm}`;
    });
    // 浏览器的钟拨到各地换夏令时的时候、北京时间零点前后：剩余天数、今天、现在都按北京时间
    for (const now of ['2027-03-14T08:30:00Z', '2026-11-01T06:30:00Z', '2026-11-01T07:30:00Z', '2027-04-03T14:30:00Z', '2027-02-10T15:59:30Z', '2027-02-10T16:00:30Z']) await step(`浏览器时间 ${now}`, async () => {
      const q = await c.newPage(); try {
        await q.clock.setFixedTime(new Date(now)); await q.goto(`${BASE}/admin/servers/${SID}#billing`); await q.locator('#srv-billing-expire-date').waitFor(); await q.waitForTimeout(1500); const n = bj(Date.parse(now)), box = (id) => q.locator('.admin-datetime-field').filter({ has: q.locator(id) }).locator('.admin-datetime-trigger');
        await box('#srv-billing-expire-date').click(); await q.waitForTimeout(300); await q.locator('.ds-popover:visible button').filter({ hasText: '今天' }).click(); eq(await q.locator('#srv-billing-expire-date').inputValue(), n.ymd, '「今天」'); if (await q.locator('#srv-traffic-reset-time').count()) { await box('#srv-traffic-reset-time').click(); await q.waitForTimeout(300); await q.locator('.ds-popover:visible button').filter({ hasText: '现在' }).click(); eq(await q.locator('#srv-traffic-reset-time').inputValue(), n.hm, '「现在」'); }
        const far = bj(Date.parse(now) + 20 * 24 * H).ymd; await q.locator('#srv-billing-expire-date').fill(far); await q.waitForTimeout(300); const t = await q.evaluate(() => document.body.innerText); if (!t.includes('20 天后到期')) throw new Error(`到期日填 ${far}，剩余天数应为 20：${t.match(/.{0,10}天后到期/)?.[0]}`); return `今天 ${n.ymd}，现在 ${n.hm}`;
      } finally { await q.close(); }
    });
    if (i === 1) await step('批量改到期日', async () => {
      const sid2 = order[1]; await p.goto(BASE + '/admin/servers'); await p.waitForTimeout(4000); await btn(/^\s*批量操作\s*$/).click(); await p.waitForTimeout(500); const row = p.locator(`tr[data-server-sid="${sid2}"]`); await row.locator('.admin-checkbox').first().click(); await p.waitForTimeout(600); if (!(await row.locator('input[type=checkbox]').first().isChecked())) throw new Error('点了没勾上'); await p.waitForTimeout(600); await btn(/批量改组/).click(); await p.locator('#bulk-expire-date').waitFor(); await fill('#bulk-expire-date', '2027-03-14'); await p.locator('[role=dialog]:visible button').filter({ hasText: /应用|保存|确认|提交/ }).last().click(); await p.waitForTimeout(2500); const n = db(`select count(*) from servers where expire_time=${dayEnd('2027-03-14')}`); if (+n < 1) throw new Error('没有节点的到期时间变成北京时间 2027-03-14 23:59:59；' + (await text()).slice(-300)); void sid2; return `${n} 台改成 2027-03-14 23:59:59`;
    });
    await p.close(); await wait(200);
  }
  console.log(`填写：${done} 项对得上`);
};
