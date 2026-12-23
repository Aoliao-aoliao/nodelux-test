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
    await step('服务器列表：每 15 秒的自动刷新失败时在列表上写明，重试又失败时还写着，恢复后消失', async (p) => {
      await p.goto(BASE + '/admin/servers', { waitUntil: 'load' }); await has(p, /香港机/, '列表没出来'); await sleep(1500); const U = '**/api/admin/v1/servers/overview*'; await p.route(U, (r) => r.abort());
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await has(p, /刷新失败，当前显示上次结果/, '刷新失败了没有说'); must(/香港机/.test(await text(p)), '列表没了');
      const again = p.waitForEvent('requestfailed', (q) => q.url().includes('/servers/overview')); await btn(p, /^重试$/).click(); await again; await sleep(600); must(/刷新失败，当前显示上次结果/.test(await text(p)), '重试又失败后，列表上那一行没了');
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
    await step('插件页：只有主题没读到时在页面上写明，点重试恢复后消失', async (p) => {
      const U = (u) => /^\/api\/admin\/(themes|frontend-theme)$/.test(u.pathname); await p.goto(BASE + '/admin/groups', { waitUntil: 'load' }); await sleep(1500); let hit = 0; await p.route(U, (r) => { hit++; return t.FAULTS.e500(r); });
      await p.locator('a[href="/admin/plugins"]').first().click(); await p.waitForURL('**/admin/plugins', { timeout: 15000 }); await has(p, /已安装的主题.*读取失败，下面显示的可能不全/, '主题没读到却没有说'); must(hit, '没有拦到读主题的请求');
      await p.unroute(U); await btn(p, /^重试$/).click(); await wait(async () => !/读取失败，下面显示的可能不全/.test(await text(p)), '恢复后还写着读取失败');
    });
    const e500 = (r) => t.FAULTS.e500(r), NODES = '/api/monitor/nodes', at = (path) => (u) => u.pathname === path, dlg = (p) => p.getByRole('dialog').last(), pickTab = (root, group, x) => root.getByRole('radiogroup', { name: group }).getByRole('radio', { name: x }).click();
    const inDlg = (p, r, what) => wait(async () => r.test(await dlg(p).innerText()), async () => `${what}，窗口里写的是：${(await dlg(p).innerText()).replace(/\s+/g, ' ').slice(0, 260)}`), never = async (p, r, what) => { const x = (await dlg(p).innerText()).match(r); must(!x, `${what}：写成了「${x?.[0]}」`); };
    // 伸出屏幕的提示、按钮；能左右滑动的表格里的不算
    const wide = (p) => p.evaluate(() => { const W = document.documentElement.clientWidth, out = (e) => { const b = e.getBoundingClientRect(); if (!e.checkVisibility() || !b.width || (b.right <= W + 1 && b.left >= -1)) return false; for (let a = e.parentElement; a; a = a.parentElement) if (/auto|scroll/.test(getComputedStyle(a).overflowX) && a.scrollWidth > a.clientWidth + 1) return false; return true; }; return (document.documentElement.scrollWidth > W + 1 ? ['整页宽 ' + document.documentElement.scrollWidth] : []).concat([...document.querySelectorAll('[role=alert],[role=alert] *,main button,[role=dialog] button')].filter(out).slice(0, 3).map((e) => (e.innerText || e.getAttribute('aria-label') || e.tagName).slice(0, 30))); });
    await step('配置路由方案：监控目标没读到时写明，不说成「没有」，点重试能恢复', async (p) => {
      await p.goto(BASE + '/admin/monitor#monitor-nodes', { waitUntil: 'load' }); await pickTab(p, '节点视角子视图', '路由覆盖明细'); await p.locator('tr[data-mtr-node] label.admin-checkbox').first().click();
      await p.route(at('/api/admin/monitor/targets'), e500); await btn(p, /^配置路由方案$/).click(); await dlg(p).getByText('以此范围新建方案', { exact: true }).first().click(); await dlg(p).getByRole('button', { name: '复用监控目标' }).click();
      await inDlg(p, /监控目标读取失败/, '监控目标没读到却没有说'); await never(p, /暂无可复用的/, '监控目标没读到'); await p.setViewportSize({ width: 360, height: 760 }); await sleep(600); const x = await wide(p); must(!x.length, '手机宽度下伸出屏幕：' + x.join('、')); await p.setViewportSize({ width: 1440, height: 1000 }); await p.unrouteAll(); await dlg(p).getByRole('button', { name: '重试' }).first().click(); await inDlg(p, /上海电信/, '点了重试没恢复'); await never(p, /读取失败/, '恢复后');
    });
    await step('新建监控：节点没读到时写明，不说成「0 台」「没有匹配的节点」；点重试能恢复，填了一半的还在', async (p) => {
      const scope = (x) => dlg(p).getByRole('radiogroup', { name: '适用节点范围' }).getByRole('radio', { name: x }).click(); await p.route(at(NODES), e500); await p.goto(BASE + '/admin/monitor#monitor-targets', { waitUntil: 'load' }); await has(p, /项监控启用中/, '页面没出来'); must(!/0 台在线节点/.test(await text(p)), '标题旁边写成了「0 台在线节点」'); await btn(p, /^新建监控$/).click(); await dlg(p).locator('#mon-unified-name').fill('填了一半');
      await inDlg(p, /节点列表.*(失败|无法|未加载)/s, '没读到却没有说'); await never(p, /(节点|可用节点) \(0\)/, '「全部在线节点」'); await scope('指定节点'); await never(p, /没有匹配的节点/, '「指定节点」'); await p.unrouteAll(); await dlg(p).getByRole('button', { name: '重试' }).click(); await inDlg(p, /香港机/, '点了重试没恢复'); await never(p, /节点列表.*(失败|无法|未加载)/s, '恢复后'); await inDlg(p, /全部在线节点 \(\d+\)/, '恢复后没写几台'); await has(p, /\d+ 台在线节点/, '恢复后标题旁边没写几台在线');
      const v = await dlg(p).locator('#mon-unified-name').inputValue(); must(v === '填了一半', '点重试后，填的名称变成了「' + v + '」');
    });
    await step('公开状态页设置：没读到、没读完时不拿默认值充数；改一项不动另一项', async (p) => {
      const U = '/api/admin/monitor/status-page-settings', set = (o) => api('PUT', U, o), now = () => api('GET', U).then((r) => r.data), cards = p.locator('.mon-mode-card'); await set({ service_status_page_mode: 'standalone' });
      try {
        await p.route(at(U), e500); await p.goto(BASE + '/admin/monitor#monitor-settings', { waitUntil: 'load' }); await btn(p, /^重试$/).waitFor(); must(!(await cards.count()), '没读到时还显示着可以点的选项');
        await p.unrouteAll(); await p.route(at(U), async (r) => { await sleep(2500); await r.continue(); }); await btn(p, /^重试$/).click(); await sleep(900); must(!(await cards.count()), '还没读完就显示了默认值，可以点'); await cards.first().waitFor(); await wait(async () => /独立单页/.test(await p.locator('.mon-mode-card[data-selected=true]').innerText()), '读完后选中的不是「独立单页」');
        await p.unrouteAll(); await set({ service_status_show_in_home_nav: true }); await cards.filter({ hasText: '跟随站点' }).click(); await has(p, /状态页设置已保存/, '没有保存成功的提示'); const v = await now(); must(v.service_status_page_mode === 'site' && v.service_status_show_in_home_nav === true, '改了模式，入口开关被盖成了 ' + JSON.stringify(v));
      } finally { await set({ service_status_page_mode: 'site', service_status_show_in_home_nav: false }); }
    });
    await step('探测参数存上了、回应却丢了：读回来是新的就说已保存', async (p) => {
      const S = '/api/admin/monitor/schedule-config', C = '/api/admin/monitor/scheduler-settings', was = (await api('GET', C)).data.max_concurrent_per_node, want = was === 9 ? 8 : 9; await p.goto(BASE + '/admin/monitor#monitor-settings', { waitUntil: 'load' }); await btn(p, /^调整参数$/).click(); await dlg(p).locator('#mon-ss-node').fill(String(want));
      await p.route((u) => [S, C].includes(u.pathname), async (r) => { if (r.request().method() !== 'PUT') return r.continue(); await r.fetch(); await r.abort(); }); await dlg(p).getByRole('button', { name: /^保存/ }).last().click();
      try { await wait(async () => (await p.locator('.ds-toast').count()) > 0, '没有提示'); await sleep(500); const x = (await p.locator('.ds-toast').allInnerTexts()).join('；').replace(/\s+/g, ' '); must((await api('GET', C)).data.max_concurrent_per_node === want, '面板里其实没存上，这一步没测到'); must(/探测调度与并发参数已保存/.test(x), '存上了，提示却是「' + x + '」'); return x; } finally { await p.unrouteAll(); await api('PUT', C, { max_concurrent_per_node: was }); }
    });
    await step('维护记录、保护副本：没读到时写明，点重试时有反应，读完前不写「暂无」', async (p) => {
      const H = '/api/storage/history', B = '/api/admin/database-backups/protection', late = async (r) => { await sleep(2000); await r.continue(); }; await p.route((u) => [H, B].includes(u.pathname), e500); await p.goto(BASE + '/admin/settings#tab-database', { waitUntil: 'load' });
      for (const [open, bad, none] of [[/^清理与优化$/, /维护记录.*(失败|无法|未加载)/s, /暂无维护记录/], [/^备份管理/, /保护副本.*(失败|无法|未加载)/s, /暂无保护副本/]]) {
        await btn(p, open).waitFor(); await sleep(1500); await btn(p, open).click(); await inDlg(p, bad, '没读到却没有说'); await never(p, none, '没读到'); const again = dlg(p).getByRole('alert').getByRole('button', { name: '重试' }); await p.unrouteAll(); await p.route((u) => [H, B].includes(u.pathname), late); await again.click(); await sleep(700); await never(p, none, '还没读完'); must(await again.isDisabled(), '点了重试，按钮没有变化');
        await inDlg(p, none, '点了重试没恢复'); await p.unrouteAll(); await p.route((u) => [H, B].includes(u.pathname), e500); await p.keyboard.press('Escape'); await wait(async () => !(await p.getByRole('dialog').count()), '窗口没关上'); if (open.source.includes('清理')) { await p.reload({ waitUntil: 'load' }); await btn(p, /^备份管理/).waitFor(); }
      }
    });
    await step('存储页：清理记录、备份列表没读到、没读完时不说成「暂无」，远程副本不说成「未启用」', async (p) => {
      const U = ['/api/storage/history', '/api/admin/database-backups'], see = async (w) => { const x = (await text(p)).match(/上次清理：暂无记录|最近备份\s*暂无|备份管理（0）|远程副本（WebDAV）：未启用/); must(!x, `${w}：写成了「${x?.[0]}」`); };
      await p.route((u) => U.includes(u.pathname), async (r) => { await sleep(3000); await e500(r).catch(() => {}); }); await p.goto(BASE + '/admin/settings#tab-database', { waitUntil: 'load' }); await has(p, /上次清理：读取中/, '还没读完时没有说'); await see('还没读完'); await has(p, /上次清理：没有读取到/, '没读到却没有说'); await sleep(800); await see('没读到');
      await p.unrouteAll({ behavior: 'ignoreErrors' }); await p.reload({ waitUntil: 'load' }); await has(p, /备份管理（[1-9]/, '恢复后没有写有几份备份');
    });
    await step('通知规则：监控服务、服务器没读到时写明，不写「0 个」「0 台」', async (p) => {
      await p.route((u) => ['/api/admin/monitor/targets', '/admin/notification/servers'].includes(u.pathname), e500); await p.goto(BASE + '/admin/notification', { waitUntil: 'load' }); await btn(p, /^新建规则$/).waitFor(); await has(p, /CPU 测试/, '规则列表没出来');
      const x = await text(p); must(!/全部服务（0 个|[（ ]0 台/.test(x), '规则列表里写成了「' + (x.match(/.{0,12}(全部服务（0 个|[（ ]0 台).{0,8}/)?.[0] || '') + '」'); await btn(p, /^新建规则$/).click(); await dlg(p).getByRole('button', { name: /^服务状态/ }).click();
      await inDlg(p, /HTTP 监控服务没有读取到/, '服务没读到却没有说'); await never(p, /暂无 HTTP 监控服务/, '服务没读到'); await dlg(p).getByRole('button', { name: '更换指标' }).click(); await dlg(p).getByRole('button', { name: /^连接数/ }).click(); await never(p, /全部 0 台/, '服务器没读到'); await dlg(p).getByRole('group', { name: '适用范围' }).first().getByRole('button', { name: '指定服务器' }).click(); await inDlg(p, /服务器没有读取到/, '服务器没读到却没有说');
    });
    await step('服务器设置：静默状态没读到时写明，不说成「未静默」', async (p) => {
      const go = () => p.goto(BASE + `/admin/servers/${sid}#advanced`, { waitUntil: 'load' }), off = () => p.getByRole('group', { name: '静默时长' }).getByRole('button', { name: '不静默' }).getAttribute('aria-pressed'); await p.route(at('/api/admin/v1/notification/nodes/settings'), e500); await go();
      await has(p, /当前：没有读取到，刷新页面再试/, '没读到却没有说'); must(!/当前：未静默/.test(await text(p)) && (await off()) === 'false', '「不静默」是选中的样子'); await p.unrouteAll(); await p.reload({ waitUntil: 'load' }); await has(p, /当前：未静默/, '恢复后没有显示现在的状态'); must((await off()) === 'true', '恢复后「不静默」没有选中');
    });
    await step('服务器「更多操作」里的路由检测：没读到时写明，不说成「尚未配置」', async (p) => {
      const U = at('/api/admin/v1/mtr/nodes'), more = () => p.getByRole('button', { name: /^香港机 更多操作$/ }).first().click(); await p.goto(BASE + '/admin/servers', { waitUntil: 'load' }); await has(p, /香港机/, '列表没出来'); await p.route(U, e500); await more(); await inDlg(p, /路由检测没有读取到/, '没读到却没有说'); await never(p, /尚未配置路由检测/, '没读到');
      await p.unrouteAll(); await p.keyboard.press('Escape'); await wait(async () => !(await p.getByRole('dialog').count()), '窗口没关上'); await more(); await inDlg(p, /测试路由|尚未配置路由检测/, '恢复后还是没读到'); await never(p, /没有读取到/, '恢复后');
    });
    await step('插件页：可安装的扩展没读到时在页面上写明，点重试恢复后消失', async (p) => {
      await p.goto(BASE + '/admin/groups', { waitUntil: 'load' }); await sleep(1500); await p.route(at('/api/admin/packages/market'), e500); await p.locator('a[href="/admin/plugins"]').first().click(); await p.waitForURL('**/admin/plugins', { timeout: 15000 }); await has(p, /可安装的扩展.*读取失败，下面显示的可能不全/, '没读到却没有说');
      await p.unrouteAll(); await btn(p, /^重试$/).click(); await wait(async () => !/读取失败，下面显示的可能不全/.test(await text(p)), '恢复后还写着读取失败');
    });
    await step('修改密码：读不到账号的验证方式时写明，点重试后消失，填了一半的还在', async (p) => {
      await p.goto(BASE + '/admin/security-settings', { waitUntil: 'load' }); await p.route(at('/api/admin/v1/auth/password-context'), e500); await btn(p, /^修改密码$/).click(); await inDlg(p, /先点重试，再改密码/, '没读到却没有说'); await dlg(p).locator('#sec-cp-new').fill('Half-Typed-1');
      await p.unrouteAll(); await dlg(p).getByRole('button', { name: '重试' }).click(); await wait(async () => !/先点重试/.test(await dlg(p).innerText()), '点了重试没恢复'); const v = await dlg(p).locator('#sec-cp-new').inputValue(); must(v === 'Half-Typed-1', '点重试后，填的新密码变成了「' + v + '」');
    });
    await step('手机宽度 360：没读到数据的几处提示不撑出屏幕', async (p) => {
      const bad = [], U = ['/api/storage/history', '/api/admin/database-backups/protection', NODES, '/api/admin/monitor/status-page-settings', '/api/admin/v1/auth/password-context', '/api/admin/packages/market', '/api/admin/v1/notification/email/config', '/api/admin/security/captcha-settings'], go = (x) => p.goto(BASE + x, { waitUntil: 'load' });
      const look = async (what, r) => { await wait(async () => r.test(await text(p)), async () => `${what}没出现，页面写的是：${(await text(p)).replace(/\s+/g, ' ').slice(0, 200)}`); await sleep(400); const x = await wide(p); if (x.length) bad.push(`${what}（${x.join('、')}）`); };
      await p.setViewportSize({ width: 360, height: 760 }); await p.route((u) => U.includes(u.pathname), e500); await go('/admin/settings#tab-database'); await btn(p, /^清理与优化$/).waitFor(); await sleep(1500); await btn(p, /^清理与优化$/).click(); await look('维护记录', /维护记录[\s\S]*重试/);
      await go('/admin/security-settings'); await btn(p, /^修改密码$/).click(); await look('修改密码', /先点重试，再改密码/); await go('/admin/settings#tab-storage'); await btn(p, /^备份管理/).waitFor(); await sleep(1500); await btn(p, /^备份管理/).click(); await look('保护副本', /保护副本[\s\S]*重试/); await go('/admin/plugins'); await look('可安装的扩展', /读取失败，下面显示的可能不全/);
      await go('/admin/monitor#monitor-settings'); await look('公开状态页', /公开状态页[\s\S]*重试/); await go('/admin/security-settings'); await go('/admin/monitor#monitor-targets'); await btn(p, /^新建监控$/).click(); await look('新建监控', /节点列表.*(失败|无法|未加载)/s); await go('/admin/notification'); await look('通知渠道', /重试[\s\S]*通知设置/); await go('/admin/security-settings'); await look('安全设置', /有的内容没有显示，或者不是最新的/);
      await go('/admin/servers'); await has(p, /香港机/, '列表没出来'); await sleep(1500); await p.route('**/api/admin/v1/servers/overview*', (r) => r.abort()); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await look('服务器列表', /刷新失败，当前显示上次结果/); must(!bad.length, bad.join('；'));
    });
    await step('登录入口的历史记录：没读到时说失败，不说「没有变更记录」', async (p) => {
      const U = (u) => u.pathname === '/api/admin/audit/logs' && u.searchParams.get('eventType') === 'send_login_path'; await p.goto(BASE + '/admin/security-settings', { waitUntil: 'load' }); await btn(p, /^登录入口/).first().click(); const d = p.getByRole('dialog').last(), go = () => d.getByRole('button', { name: '历史记录' }).click();
      await d.getByRole('button', { name: '历史记录' }).waitFor(); await p.route(U, (r) => t.FAULTS.e500(r)); await go(); await has(p, /读取入口历史失败|入口历史.*(失败|未加载)/, '没读到却没有说'); must(!/没有变更记录/.test(await d.innerText()), '写成了「没有变更记录」');
      await p.unroute(U); await go(); await has(p, /最近变更历史/, '恢复后还是打不开');
    });
    await step('SSH 凭据迁移到本地保险箱：没读到时说中文原因；面板上的那份没清掉时说清楚停在哪一步', async (p) => {
      await api('POST', `/admin/servers/${sid}/edit`, { data: { ssh: { host: '127.0.0.1', port: 22, username: 'root', password: 'x' } } }); await api('PUT', '/api/admin/plugins/local-vault', { enabled: true });
      await t.q.post(BASE + '/api/admin/v1/auth/reauth', { headers: { 'X-CSRF-Token': t.csrf }, data: { secret: t.PASS } }); // 导出凭据要先验证身份
      await p.goto(`${BASE}/admin/servers/${sid}`, { waitUntil: 'load' }); const U = (u) => u.pathname.includes('/ssh-credentials'), dlg = p.getByRole('dialog').last(), go = () => dlg.getByRole('button', { name: '确认', exact: true }).click(), toasts = async () => (await p.locator('.ds-toast').allInnerTexts()).join('；').replace(/\s+/g, ' ');
      await btn(p, /^从服务器迁移到本地$/).click(); await p.locator('#srv-vault-passphrase').fill('Vault-Pass-1'); await p.locator('#srv-vault-passphrase-confirm').fill('Vault-Pass-1');
      await p.route(U, (r) => r.abort()); await go(); await wait(toasts, '没读到时没有提示'); await sleep(500); const a = await toasts(); must(!/Failed to fetch/.test(a) && /凭据/.test(a) && /未加载|失败|无法/.test(a), '没读到时提示是「' + a + '」');
      await p.unroute(U); await p.route(U, (r) => (r.request().method() === 'DELETE' ? r.abort() : r.continue())); await go(); await has(p, /已存到本地保险箱，但服务器上的那份还没清掉/, '没清掉时没说清楚停在哪一步', 20000); return a.slice(0, 80);
    });
    await step('开启两步验证的提醒：点「稍后」没存成时有提示，提醒还在', async (p) => {
      const U = '**/api/admin/v1/auth/second-factor/reminder'; await p.route(U, (r) => r.fulfill({ json: { success: true, data: { show: true, telegramAvailable: false } } })); await p.route(U + '/actions/snooze', (r) => r.abort());
      await p.goto(BASE + '/admin/groups', { waitUntil: 'load' }); const d = p.getByRole('dialog').last(); await d.waitFor(); const b = d.getByRole('button').filter({ hasText: /暂|稍后|不再|以后|天/ }).first(); const name = await b.innerText(); await b.click(); await has(p, /未收到结果/, `点了「${name}」没有提示`); must(await d.isVisible(), '提醒自己关了'); return `「${name}」`;
    });
  },
};
