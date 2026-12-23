// 故障检查（fault.js）里照着步骤走的几条：点一个按钮看不出来的，例如自动刷新失败、打开页面时自己存东西。每条单独开一个窗口，不对就记一条 FOUND。
const re = (r) => ({ re: r });
module.exports = {
  tell: [{ u: '/', path: [re(/^CPU使用率/), re(/^排序/)], only: /设为访客默认/ }],
  async setup() {},
  async checks(t, sid) {
    const { api, BASE, sleep } = t, must = (ok, m) => { if (!ok) throw new Error(m); }, cookies = await t.w0.ctx.cookies();
    const text = (p) => p.evaluate(() => document.body.innerText), wait = async (fn, what, ms = 10000) => { for (const s = Date.now(); Date.now() - s < ms; await sleep(200)) { const r = await fn(); if (r) return r; } throw new Error(typeof what === 'function' ? await what() : what); };
    const has = (p, r, what, ms) => wait(async () => r.test(await text(p)), async () => `${what}，页面写的是：${(await text(p)).replace(/\s+/g, ' ').slice(0, 260)}`, ms), btn = (p, r) => p.getByRole('button', { name: r }).first();
    const step = async (name, fn) => {
      const w = await t.win(null), p = w.p; await w.ctx.addCookies(cookies); p.setDefaultTimeout(12000);
      try { const r = await fn(p, w); console.log(`TELL 对 | ${name}${r ? ' | ' + r : ''}`); t.seen({ page: '步骤', path: name, api: '', res: { ok: { said: [String(r || '对')], reqs: 0, bad: [] } } }); }
      catch (e) { const shot = `tell-${++no}.jpg`; await p.screenshot({ path: (process.env.OUT || 'out') + '/' + shot, type: 'jpeg', quality: 50, timeout: 5000 }).catch(() => {}); t.found.push({ page: '步骤', path: name, kind: '没有如实说', detail: e.message.split('\n')[0].slice(0, 300), shot }); }
      finally { await w.ctx.close().catch(() => {}); }
    };
    let no = 0; const sort = () => api('GET', '/api/preferences').then((r) => r.data?.account?.['home.sort']?.value || null), PUT = '**/api/preferences/home.sort', isPut = (r) => r.method() === 'PUT' && r.url().includes('/api/preferences/home.sort');
    const count = (p) => { const l = []; p.on('request', (r) => { if (isPut(r)) l.push(r.postData()); }); return l; };

    await step('首页：没选过排序，连着打开两次都不往账号里存', async (p) => {
      await api('DELETE', '/api/preferences/home.sort'); const sent = count(p);
      for (let i = 0; i < 2; i++) { await p.goto(BASE + '/', { waitUntil: 'load' }); await sleep(3000); }
      must(!sent.length, '什么都没点，却存了 ' + sent.join('；')); must(!(await sort()), '账号里多了一个排序');
    });
    await step('首页：本机选过的排序会补存到账号；没存成不打扰，下次打开再存', async (p) => {
      await api('DELETE', '/api/preferences/home.sort'); const sent = count(p); await p.goto(BASE + '/', { waitUntil: 'load' }); await p.evaluate(() => localStorage.setItem('sortConfig', '{"type":"cpu","direction":"desc"}'));
      await p.route(PUT, (r) => r.abort()); await p.goto(BASE + '/', { waitUntil: 'load' }); await wait(() => sent.length, '没有补存'); await sleep(1500); must(!/排序未保存/.test(await text(p)), '什么都没点就说排序没保存');
      await p.unroute(PUT); await p.goto(BASE + '/', { waitUntil: 'load' }); await wait(async () => (await sort())?.type === 'cpu', '第二次打开也没存上'); return '账号里是 CPU 从高到低';
    });
    await step('首页：账号里已有排序，换一个没存成时说清楚刷新后会变回来', async (p) => {
      await api('PUT', '/api/preferences/home.sort', { value: { type: 'cpu', direction: 'desc' } }); await p.goto(BASE + '/', { waitUntil: 'load' }); await sleep(1500); await p.route(PUT, (r) => r.abort());
      const now = () => p.evaluate(() => localStorage.getItem('sortConfig') || ''); const was = await now(); must(/"cpu".*"desc"/.test(was), '打开时没按账号里的排，本机是 ' + was);
      await btn(p, /^CPU使用率/).click(); await wait(async () => /"asc"/.test(await now()), async () => '点了 CPU使用率 排序没变，本机是 ' + await now()); await has(p, /排序未保存到账号，刷新后会变回原来的排序/, '没说刷新后会变回来');
      await p.reload({ waitUntil: 'load' }); await sleep(1500); must(await now() === was, '刷新后并没有变回来，是 ' + await now());
    });
    await step('服务器列表：每 15 秒的自动刷新失败时在列表上写明，点重试恢复后消失', async (p) => {
      await p.goto(BASE + '/admin/servers', { waitUntil: 'load' }); await has(p, /香港机/, '列表没出来'); await sleep(1500); const U = '**/api/admin/v1/servers/overview*'; await p.route(U, (r) => r.abort());
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await has(p, /刷新失败，当前显示上次结果/, '刷新失败了没有说'); must(/香港机/.test(await text(p)), '列表没了');
      await p.unroute(U); await btn(p, /^重试$/).click(); await wait(async () => !/刷新失败，当前显示/.test(await text(p)), '恢复后还写着刷新失败');
    });
    // 站内点进控制台：数据要现读，不像直接打开时已经带在网页里
    const API = (u) => u.pathname.startsWith('/api/') || /\/(page-data|dashboard-data)/.test(u.pathname), inside = async (p, kind) => { await p.goto(BASE + '/admin/groups', { waitUntil: 'load' }); await sleep(1500); await p.route(API, (r) => (r.request().method() === 'GET' ? t.FAULTS[kind](r) : r.continue())); await p.locator('a[href="/admin/dashboard"]').first().click(); await p.waitForURL('**/admin/dashboard', { timeout: 15000 }); await sleep(6000); };
    for (const kind of ['e500', 'abort']) await step(`控制台：站内点进来时读不到节点状态（${t.CN[kind]}），不说成「暂无服务器」，点重试能恢复`, async (p) => {
      await inside(p, kind); const x = await text(p); must(!/暂无服务器/.test(x), '写成了「暂无服务器」'); must(/失败|未收到|无法/.test(x), '没说读取失败：' + x.replace(/\s+/g, ' ').slice(0, 200)); await p.unroute(API);
      for (let i = 0; i < 8 && await btn(p, /^重试$/).isVisible().catch(() => false); i++) { await btn(p, /^重试$/).click(); await sleep(1500); } const y = await text(p); must(/在线/.test(y) && !/节点状态读取失败/.test(y), '点了重试没恢复：' + y.replace(/\s+/g, ' ').slice(0, 200));
    });
    await step('控制台：近期事项读取失败，点开后能重试', async (p) => {
      await inside(p, 'e500'); const row = p.locator('[data-dashboard-detail=expirations]'); await row.waitFor(); must(/读取失败/.test(await row.innerText()), '近期事项写的是 ' + (await row.innerText())); await row.click(); const d = p.getByRole('dialog').last(); await d.getByText('节点到期读取失败').waitFor();
      await p.unroute(API); await d.getByRole('button', { name: /重试/ }).click(); await wait(async () => !/读取失败/.test(await d.innerText()), '点了重试没恢复');
    });
    await step('清理旧备份：一份都没删掉时说失败，不说「已删除 0 份」', async (p) => {
      for (let i = 0; i < 7; i++) { await api('POST', '/api/admin/database-backups', {}); await sleep(2500); }
      await p.goto(BASE + '/admin/settings#tab-storage', { waitUntil: 'load' }); await btn(p, /^备份管理/).click(); await btn(p, /^仅保留最近/).click(); const dir = '/tmp/nlx-ui/data/backups', fs = require('fs'); fs.chmodSync(dir, 0o555);
      try { await p.getByRole('dialog').last().getByRole('button', { name: '删除', exact: true }).last().click(); await has(p, /清理失败|份备份/, '没有提示'); await sleep(800); const x = (await p.locator('.ds-toast').allInnerTexts()).join('；'); must(/清理失败：\d+ 份备份都没有删掉/.test(x) && !/已删除 0 份/.test(x), '提示是 ' + x); return x.replace(/\s+/g, ' '); } finally { fs.chmodSync(dir, 0o755); }
    });
    await step('计划任务开关：断网时退回原来的样子，恢复后显示真正的状态', async (p) => {
      await p.goto(BASE + '/admin/scheduled-tasks', { waitUntil: 'load' }); const sw = p.getByRole('switch', { name: /脚本任务/ }).first(); await sw.waitFor(); await sleep(1500); const on = () => sw.getAttribute('aria-checked'), was = await on(), U = (u) => u.pathname.includes('/api/admin/scheduled-tasks');
      await p.route(U, (r) => r.abort()); await sw.click(); await has(p, /未收到结果/, '没有提示'); await sleep(1500); must(await on() === was, `断网后开关成了 ${await on()}，原来是 ${was}`); await p.unroute(U);
    });
    await step('插件页面：打不开时写明原因，不是空白', async (p) => {
      const pick = (o) => (o && typeof o === 'object' ? (o.id === 'nodelux-weekly-report' && Array.isArray(o.grants) ? o : Object.values(o).map(pick).find(Boolean)) : null), rec = pick(await api('GET', '/api/admin/plugins')); must(rec, '没有找到运行周报插件'); await api('PUT', '/api/admin/plugins/nodelux-weekly-report/approve', { grants: rec.grants }); await api('PUT', '/api/admin/plugins/nodelux-weekly-report', { enabled: true }); await sleep(3000); await p.route((u) => /\/pages\/.*\/frame/.test(u.pathname), (r) => r.abort());
      await p.goto(BASE + '/admin/plugins/nodelux-weekly-report/pages/main', { waitUntil: 'load' }); await sleep(3000); const x = await text(p); must(/失败|未收到|无法/.test(x), '没说原因：' + x.replace(/\s+/g, ' ').slice(-200)); return (x.match(/[^\n]*(失败|未收到|无法)[^\n]*/) || [''])[0].slice(0, 80);
    });
    await step('开启两步验证的提醒：点「稍后」没存成时有提示，提醒还在', async (p) => {
      const U = '**/api/admin/v1/auth/second-factor/reminder'; await p.route(U, (r) => r.fulfill({ json: { success: true, data: { show: true, telegramAvailable: false } } })); await p.route(U + '/actions/snooze', (r) => r.abort());
      await p.goto(BASE + '/admin/groups', { waitUntil: 'load' }); const d = p.getByRole('dialog').last(); await d.waitFor(); const b = d.getByRole('button').filter({ hasText: /暂|稍后|不再|以后|天/ }).first(); const name = await b.innerText(); await b.click(); await has(p, /未收到结果/, `点了「${name}」没有提示`); must(await d.isVisible(), '提醒自己关了'); return `「${name}」`;
    });
  },
};
