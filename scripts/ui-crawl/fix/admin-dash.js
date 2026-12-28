// 控制台、账单报告、商家：在线状态时间轴、离线节点、续费日历、版本分布、补标签、找不到的页面
const { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), sid = Object.fromEntries(t.rows('select sid,name from servers').map((x) => [x.name, x.sid])), HK = sid['香港机'], real = Object.keys(sid).find((n) => sid[n] === t.SID);
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' '), DAY = 86400, today = Math.floor((Date.now() / 1000 + 8 * 3600) / DAY) * DAY - 8 * 3600; // 今天零点（北京时间）
  const date = (s) => new Date((s + 8 * 3600) * 1000).toISOString().slice(0, 10), agent = (sig) => execFileSync('sudo', ['pkill', sig, '-f', `[r]un --config ${t.D}/agent.json`]);
  // 时间轴是滚到那里才加载的；「解锁滚动」要鼠标移上去才出现
  const line = async () => { await k.go(p, '/admin/dashboard'); const l = p.locator('#timeline'); await k.wait(async () => { await l.locator('[data-range="30d"]').click({ timeout: 3000 }); return true; }, 20000); await l.locator(`button[data-timeline-day][data-sid="${HK}"]`).first().waitFor(); const v = l.locator('.dash-tl-viewport'), b = l.locator('[data-timeline-scroll-toggle]'); await v.scrollIntoViewIfNeeded(); const x = await v.boundingBox(); await p.mouse.move(x.x + 40, x.y + 40); if (await b.getAttribute('aria-pressed') !== 'true') await b.click(); await k.wait(async () => await b.getAttribute('aria-pressed') === 'true', 3000, '点了「解锁滚动」没解开'); return l; };

  const cell = (l, n) => l.locator(`button[data-timeline-day][data-sid="${HK}"][data-day="${today - n * DAY}"]`), look = async (l, n) => { await cell(l, n).click(); const d = k.dlg(p, '主机掉线明细'); await d.waitFor({ timeout: 6000 }); await k.wait(async () => !(await d.locator('[aria-busy=true]').count()), 10000, '一直在读取'); const s = await flat(d); await k.btn(d, '关闭').click(); await d.waitFor({ state: 'hidden' }); return s; };
  await k.step('甲12 30 天视图点没掉过线的一天：写「没有掉线记录」；点掉线那天才列出那一次', async () => {
    let l = await line(); t.must(await cell(l, 3).getAttribute('data-level') === 'normal' && await cell(l, 5).getAttribute('data-level') !== 'normal', `3 天前是 ${await cell(l, 3).getAttribute('data-level')}，5 天前是 ${await cell(l, 5).getAttribute('data-level')}`); const bad = await look(l, 5); t.must(/总掉线 1 次/.test(bad), '掉线那天写的是 ' + bad.slice(0, 300)); l = await line(); const s = await look(l, 3); t.must(/此时段没有掉线记录/.test(s), '没掉线那天却写着 ' + s.slice(0, 300));
  });

  await k.step('新 看完一天的掉线明细关掉：时间轴还是解锁的，接着点得开另一天', async () => {
    const l = await line(); await look(l, 5); t.must(await l.locator('[data-timeline-scroll-toggle]').getAttribute('aria-pressed') === 'true', '关掉明细后时间轴又锁上了，要再点一次「解锁滚动」'); await look(l, 3); await cell(l, 5).click(); await k.dlg(p, '主机掉线明细').waitFor(); await p.keyboard.press('Escape'); await k.dlg(p, '主机掉线明细').waitFor({ state: 'hidden' }); t.must(await l.locator('[data-timeline-scroll-toggle]').getAttribute('aria-pressed') === 'true', '按 Esc 关掉明细后时间轴又锁上了');
  });

  // 窄屏上这张图在很下面，滚到那里才加载
  const pick = async (l, r, w) => { for (let n = 0; ; n++) try { await l.scrollIntoViewIfNeeded({ timeout: 3000 }); await l.locator(`[data-range="${r}"]`).click({ timeout: 3000 }); break; } catch (e) { if (n > 5) throw new Error(`${w} 宽 ${r}：时间轴没有加载出来：` + e.message.split('\n')[0]); } };
  await k.step('新 时间轴上面写的时间和下面的色块对得上，不和「最新」叠在一起；窄屏打开时停在最近那一头，名字列盖得住底下的色块', async () => {
    const size = p.viewportSize(), said = [];
    try {
      for (const w of [1440, 1100, 820, 640, 390]) {
        await p.setViewportSize({ width: w, height: 1000 }); await k.go(p, '/admin/dashboard'); const l = p.locator('#timeline');
        for (const r of ['7d', '30d']) {
          await pick(l, r, w);
          await l.locator(r === '7d' ? '.dash-tl-track' : 'button[data-timeline-day]').first().waitFor(); await p.waitForTimeout(600);
          const m = await l.evaluate((e) => { const q = (x) => [...e.querySelectorAll(x)], box = (x) => { const b = x.getBoundingClientRect(); return { l: b.left, r: b.right }; }, row = q('[data-timeline-lane]')[0].parentElement, c = [...row.querySelectorAll('.dash-tl-track, button[data-timeline-day]')].map(box); return { l: c[0].l, r: c[c.length - 1].r, last: q('.dash-tl-latest').map(box)[0], view: box(q('.dash-tl-viewport')[0]), solid: [...q('.dash-tl-corner'), ...q('.dash-tl-host')].map((x) => getComputedStyle(x).backgroundColor), ticks: q('.dash-tl-tick').map((x) => ({ ...box(x), edge: x.dataset.edge, pct: parseFloat(x.style.left), text: x.textContent })) }; });
          t.must(m.last && m.ticks.length > 2, `${w} 宽 ${r}：时间写得太少或者没有「最新」：` + JSON.stringify(m)); t.must(m.last.r <= m.view.r, `${w} 宽 ${r}：打开时没停在最近那一头：` + JSON.stringify(m)); if (m.r - m.l > m.view.r - m.view.l - 180) t.must(m.solid.every((c) => /^rgb\(/.test(c)), `${w} 宽 ${r}：名字列是透明的，色块会从底下透出来：` + m.solid); let end = -1e9;
          for (const x of m.ticks) { const at = m.l + (m.r - m.l) * x.pct / 100, got = x.edge === 'start' ? x.l : x.edge === 'end' ? x.r : (x.l + x.r) / 2; t.must(Math.abs(got - at) <= 2, `${w} 宽 ${r}：「${x.text}」和色块差 ${Math.round(got - at)} 像素`); t.must(x.l > end, `${w} 宽 ${r}：「${x.text}」和前一个叠在一起`); t.must(x.r < m.last.l, `${w} 宽 ${r}：「${x.text}」和「最新」叠在一起`); end = x.r; }
          said.push(`${w}/${r} 写了 ${m.ticks.length} 个`); await l.screenshot({ path: `out/timeline-${w}-${r}.png`, animations: 'disabled' });
        }
      }
    } finally { await p.setViewportSize(size); }
    return said.join('，');
  });

  await k.step('新 手机上时间轴里「长时离线」那一行、搜不到主机时的提示都看得全', async () => {
    const size = p.viewportSize(), API = '**/api/admin/v1/dashboard/timeline*', l = p.locator('#timeline');
    const seen = async (x, what) => { await x.waitFor({ timeout: 8000 }); const v = await l.locator('.dash-tl-viewport').boundingBox(), b = await x.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const c = r.getBoundingClientRect(); return { l: c.left, r: c.right }; }); t.must(b.l >= v.x && b.r <= v.x + v.width, `「${what}」有一截在外面，看不到：文字 ${Math.round(b.l)}～${Math.round(b.r)}，看得见的是 ${Math.round(v.x)}～${Math.round(v.x + v.width)}`); };
    // 让列出来的主机都变成 5 天前就掉线、一直没回来
    await p.route(API, async (x) => { const r = await x.fetch(), j = await r.json(), d = j.data || j; for (const n of d.lanes || []) { n.endState = 'offline'; n.stats = { ...n.stats, currentOfflineSince: d.to - 5 * DAY }; } await x.fulfill({ response: r, json: j }); });
    try {
      // 控制台会先显示一分钟内存下的数据，清掉它才会重新去问
      await p.evaluate(() => { for (const x of Object.keys(sessionStorage)) if (x.startsWith('ds:admin:dashboard:swr:')) sessionStorage.removeItem(x); });
      await p.setViewportSize({ width: 390, height: 1000 }); await k.go(p, '/admin/dashboard'); await pick(l, '7d', 390);
      const g = l.locator('[data-timeline-collapse]'); await seen(g.locator('span', { hasText: '长时离线' }).last(), '长时离线'); const s = await flat(g); await l.screenshot({ path: 'out/timeline-390-long.png', animations: 'disabled' });
      await l.locator('input').first().fill('没有这台主机'); const e = l.locator('.dash-tl-viewport [data-state]'); await seen(e, '搜不到时的提示'); await l.screenshot({ path: 'out/timeline-390-empty.png', animations: 'disabled' });
      return `${s}；${await flat(e)}`;
    } finally { await p.unroute(API); await p.setViewportSize(size); }
  });

  // 按住 Ctrl 滚三下；返回每一下有没有拦住浏览器自己的缩放
  const zoom = async () => { await p.evaluate(() => { window.__w = []; if (!window.__on) window.addEventListener('wheel', (e) => window.__w.push(e.defaultPrevented)); window.__on = true; }); await p.keyboard.down('Control'); for (let i = 0; i < 3; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(200); } await p.keyboard.up('Control'); await p.waitForTimeout(800); const w = await p.evaluate(() => window.__w); t.must(w.length, '滚轮没有传到页面'); return w; };
  const held = (w, where) => t.must(w.every(Boolean), `${where}滚了 ${w.length} 下，只拦住 ${w.filter(Boolean).length} 下，整个网页会一起变大`);
  await k.step('甲13 按住 Ctrl 滚轮缩放时间轴：只缩放时间轴，浏览器的整页缩放被拦住', async () => {
    const l = await line(), b = await l.locator('.dash-tl-viewport').boundingBox(); await p.mouse.move(b.x + b.width * 0.8, b.y + b.height - 14); const w = await zoom(), z = await l.locator('[data-timeline-reset]').count(); held(w, `时间轴${z ? '放大了' : '没有放大'}，`); t.must(z, '时间轴没有放大');
  });
  await k.step('新 刚点完「解锁滚动」、鼠标没动就按住 Ctrl 滚：也是只放大时间轴', async () => {
    const l = await line(), w = await zoom(), z = await l.locator('[data-timeline-reset]').count(); held(w, `时间轴${z ? '放大了' : '没有放大'}，`); t.must(z, '时间轴没有放大');
  });

  await k.step('甲13 按住 Ctrl 滚轮缩放节点页的路由地图：只缩放地图，浏览器的整页缩放被拦住', async () => {
    for (const host of ['127.0.0.1', '127.0.0.2']) { const r = await t.api(p, `/api/admin/v1/servers/${t.SID}/mtr/diagnose`, { host, count: 1 }); t.must(r.success, JSON.stringify(r).slice(0, 200)); } const board = async () => JSON.stringify(await t.api(p, `/api/admin/v1/servers/${t.SID}/mtr/snapshots/board?triggerType=manual`)); await k.wait(async () => { const s = await board(); return s.includes('127.0.0.1') && s.includes('127.0.0.2'); }, 60000, board);
    await k.go(p, `/stats/${t.SID}/#mtr-monitor`); await k.btn(p, '手动快照').click(); await p.locator('.rk-dir-overview').click(); const g = p.locator('svg[aria-label=路由总览地图]'), at = () => g.locator('g').first().getAttribute('transform'); await g.scrollIntoViewIfNeeded(); await p.waitForTimeout(1000); const a = await at(), b = await g.boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); const w = await zoom(); t.must(await at() !== a, '地图没有缩放：' + await at()); held(w, '');
  });

  await k.step('10 停一台节点：账单报告里这台变成「离线」，「离线」的数字加 1', async () => {
    const row = p.locator(`tr[data-billing-node-row="${t.SID}"]`), off = p.locator('button[data-status-filter=offline]'), count = async () => Number((await off.innerText()).match(/\d+/)[0]), open = async () => { await k.go(p, '/admin/billing-report'); await row.waitFor(); }; await open(); const n0 = await count(); t.must(!/离线/.test(await row.innerText()), '还没停就写离线');
    agent('-STOP'); try { await k.wait(async () => (await t.api(p, '/api/admin/v1/servers/overview')).data.servers.find((x) => x.sid === t.SID).isOnline === false, 120000, '两分钟了面板还认为它在线'); await open(); const s = await flat(row); t.must(/离线/.test(s), '停掉以后写的是 ' + s); t.must(await count() === n0 + 1, `离线数原来 ${n0}，现在 ${await count()}`); await off.click(); await row.waitFor(); } finally { agent('-CONT'); }
  });

  await k.step('账单报告的「缺到期时间」「缺账单开始日」：没填价格的节点不算进去', async () => {
    const l = t.rows('select name,expire_time e,data from servers where status<>0').map((x) => ({ ...x, b: JSON.parse(x.data).billing || {} })), paid = l.filter((x) => x.b.price != null && x.b.price !== ''), exp = paid.filter((x) => !(x.e > 0) && Number(x.b.price) > 0 && !/^one_time|once$/.test(x.b.cycle || '')).length, start = paid.filter((x) => !(Number(x.b.startTime) > 0)).length;
    t.must(l.some((x) => !paid.includes(x) && !(x.e > 0)), '没有「没填价格也没填到期」的节点，测不出来'); await k.go(p, '/admin/billing-report'); const m = await t.until(p, /(\d+) 缺到期时间 (\d+) 缺账单开始日/); t.must(Number(m[1]) === exp && Number(m[2]) === start, `页面写着缺到期时间 ${m[1]}、缺账单开始日 ${m[2]}，填了价格的 ${paid.length} 台里其实是 ${exp}、${start}`);
    const free = l.filter((x) => !paid.includes(x)).map((x) => x.name), tips = await p.locator('[data-tooltip^="缺到期时间："],[data-tooltip^="缺账单开始日："]').evaluateAll((e) => e.map((x) => x.dataset.tooltip));
    for (const s of tips) for (const n of s.split('：')[1].split('、')) t.must(!free.includes(n), `「${s}」里的「${n}」没填价格，不在这个数字里`);
    return m[0] + '；' + tips.join('；');
  });

  await k.step('甲14 续费日历：到期前不写「原到期」，过期的才写；没设商家写「未设置商家」；下面的按钮是「查看账单报告」', async () => {
    const soon = today + 9 * DAY + 3600, past = today - DAY + 3600; for (const [id, at, price] of [[t.SID, soon, 12], [sid['东京机'], past, 5]]) { const r = await t.api(p, `/admin/servers/${id}/edit`, { expire_time: at, data: { billing: { price, currency: 'USD', cycle: 'monthly' } } }); t.must(r.success, JSON.stringify(r).slice(0, 200)); }
    const day = async (s) => { await p.evaluate(() => sessionStorage.clear()); await k.go(p, '/admin/dashboard'); const c = p.locator(`button.dash-cal-day[data-date="${date(s)}"]`); await p.locator('[data-renewal-calendar-next]').waitFor(); await p.waitForTimeout(1500); if (!(await c.count())) await p.locator('[data-renewal-calendar-next]').click(); await c.click(); const d = k.dlg(p, '续费日历'); await d.waitFor(); return d; };
    let d = await day(soon); const a = await flat(d); t.must(a.includes(real), '没有这台：' + a.slice(0, 200)); t.must(/未设置商家/.test(a) && !/未分组/.test(a), '没设商家时写的是 ' + a.slice(0, 200)); t.must(!/原到期/.test(a), '还没到期就写了「原到期」：' + a.slice(0, 200)); d = await day(today); const b = await flat(d); t.must(b.includes(`东京机`) && b.includes('原到期 ' + date(past).replace(/-/g, '/')), '过期的那台写的是 ' + b.slice(0, 300));
    await d.locator('a,button', { hasText: '查看账单报告' }).click(); await p.waitForURL(/\/admin\/billing-report/); await t.until(p, /账单报告/);
  });

  await k.step('新 在编辑页改完价格、停用一台节点马上回控制台：续费日历的合计、离线台数就是新的，不用再点刷新', async () => {
    const cal = p.locator('[data-dashboard-block=renewalCalendar]'), sum = async () => ((await flat(cal)).match(/12 个月[^¥]*¥([\d,.]+)/) || [])[1], nav = p.locator('[aria-label=后台导航]'), other = async (a, why) => k.wait(async () => { const b = await sum(); return b && b !== a; }, 8000, async () => `${why} ¥${await sum()}`);
    await k.go(p, '/admin/dashboard'); await cal.scrollIntoViewIfNeeded(); await k.wait(sum, 15000, '日历没出来'); await p.waitForTimeout(4000); const a = await sum(), off = async () => Number(((await t.text(p)).match(/在线 \d+ 离线 (\d+) 异常/) || [])[1]), n = await off(); const list = nav.locator('a:visible', { hasText: '服务器列表' }).first(); if (!(await list.count())) await nav.locator('button', { hasText: '服务器管理' }).first().click(); await list.click(); await k.btn(p.locator(`tr.srv-row[data-server-sid="${t.SID}"]`), '编辑').click();
    await p.locator('[role=tab]:visible', { hasText: '账单与流量' }).click(); await p.locator('#srv-billing-price').fill('34'); await k.btn(p, '保存修改').click(); await t.reauth(p, 1500); await k.toast(p, /已保存|已更新/); t.must((await t.api(p, `/admin/servers/${sid['离线机']}/edit`, { status: 0 })).success, '停用没成功'); await nav.locator('a:visible', { hasText: '控制台' }).first().click(); await cal.scrollIntoViewIfNeeded(); await other(a, `改之前合计 ¥${a}，改完回来还是`); await k.wait(async () => await off() === n - 1, 8000, async () => `停用前离线 ${n} 台，回来还是 ${await off()} 台`);
    const b = await sum(), r = await t.api(p, `/admin/servers/${t.SID}/edit`, { data: { billing: { price: 56, currency: 'USD', cycle: 'monthly' } } }); t.must(r.success, JSON.stringify(r).slice(0, 200)); await k.reload(p); await cal.scrollIntoViewIfNeeded(); await k.wait(sum, 15000, '日历没出来'); await other(b, `又改了一次，按 F5 刷新后还是`); return `${a} → ${b} → ${await sum()}`;
  });

  await k.step('甲17 Agent 版本分布：很久没上报过的版本不写「最近 48 小时内有版本上报」', async () => {
    await k.go(p, '/admin/dashboard'); await p.locator('[data-dashboard-detail=versions]').click(); const d = k.dlg(p, '已知版本分布'); await k.wait(async () => /0\.3\.0/.test(await d.innerText()), 10000, async () => '没有 0.3.0：' + (await flat(d)).slice(0, 300)); const s = await flat(d); t.must(!/最近 48 小时内有版本上报/.test(s), '写的是 ' + s.slice(0, 400));
  });

  await k.step('甲16 新手引导里填价格那一步：说的是控制台真有的「每月费用和续费日历」', async () => {
    await k.go(p, '/admin/settings'); await k.btn(p, '重新开启引导').click(); await p.waitForURL(/\/admin\/dashboard/); const b = k.btn(p, '看看接下来可以做'); await b.waitFor(); await k.wait(async () => { if (!/记下到期日和费用/.test(await t.text(p))) { await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await b.click({ timeout: 5000 }); } return true; }, 30000); const m = await t.until(p, /记下到期日和费用，到期前自动提醒，控制台[^ ]+/, 15000); t.must(/会算出每月费用和续费日历/.test(m[0]), '写的是 ' + m[0]); return m[0];
  });

  await k.step('甲18 商家：「给已有节点补上标签」没有要补的就说没有；有的真的补上', async () => {
    const open = async () => { await k.go(p, '/admin/merchants'); await k.btn(p, 'AFF Tag 设置').click(); const d = k.dlg(p, 'AFF Tag 设置'); await d.locator('[data-aff-tag-candidate]').first().waitFor(); return d; }, tags = () => t.rows(`select tags from servers where sid='${HK}'`)[0].tags; let d = await open(); await k.set(k.sw(d, '默认添加购买同款'), false); await k.btn(d, '保存设置').click(); await k.toast(p, 'AFF Tag 设置已保存');
    const run = async () => { d = await open(); await d.locator('button', { hasText: /补/ }).first().click(); const m = await t.until(p, /(补全完成：更新 \d+[^ ]*|没有要补的：[^ ]+)/, 15000); return m[0]; }; const a = await run(); t.must(/没有要补的：上面的标签都没开，或者节点已经有了、还没绑定商家/.test(a), '没有要补的时候写的是 ' + a);
    const id = t.rows("select id from merchants where name='示例商家'")[0].id, r = await t.api(p, `/admin/servers/${HK}/edit`, { merchant_id: id }); t.must(r.success && !/购买同款/.test(tags()), '绑定商家时就有标签了 ' + tags()); const b = await run(); t.must(/更新 1/.test(b) && /购买同款/.test(tags()), `写的是 ${b}，数据库里是 ${tags()}`); return a;
  });

  await k.step('甲15 打开不存在的后台页面：说明页面不存在，能回控制台', async () => {
    k.expect(/404/); await k.go(p, '/admin/nothing-here'); const m = await t.until(p, /未找到该后台页面 ([^ ]+)/, 10000); t.must(/页面不存在或已改名，可以返回控制台继续操作/.test(m[1]), '写的是 ' + m[1]); await k.btn(p, '返回控制台').click(); await p.waitForURL(/\/admin\/dashboard/);
  });
});
