// 前台功能真的用一遍：顶栏、节点详情的每个标签页（终端敲命令、跑 TCPing / iperf3 / 路由检测、查 IP、切时间范围）。
// 用法：node front-func.js <面板地址> <密码>（先跑 seed.sh 和 func-env.sh）；MOBILE=1 用手机宽度
const { launch, context } = require('./browser'), fs = require('fs'), jscov = require('./jscov');
const [,, BASE, PASS] = process.argv, MOBILE = process.env.VIEW === 'mobile';
const SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, IPSID = fs.readFileSync('/tmp/nlx-ui/ip-sid', 'utf8').trim();
const UP = ['二号机', JSON.parse(fs.readFileSync('/tmp/nlx-ui/names.json', 'utf8'))[0]];
let p, ok = 0, bad = 0, errs = [];
const text = () => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const until = async (re, ms = 15000) => { const t0 = Date.now(); let t = ''; while (Date.now() - t0 < ms) { t = await text(); const m = t.match(re); if (m) return m; await p.waitForTimeout(400); } throw new Error(`等不到 ${re}；页面：${t.slice(0, 700)}`); };
const btn = (r0, root = p, re = new RegExp(r0.source.replace(/^\^/, '^\\s*').replace(/\$$/, '\\s*$'), r0.flags)) => root.locator('button:visible,a:visible,[role=menuitem]:visible,[role=menuitemradio]:visible').filter({ hasText: re }).first();
const [STEP, TIMES] = (process.env.STEP || '').split('*');   // 只跑名字对得上的步骤，*后面是遍数，例如 TCPing*20
const step = async (name, fn) => { if (STEP && !new RegExp(STEP).test(name)) return; for (let i = 0; i < (TIMES || 1); i++) await once(name, fn); };
const once = async (name, fn) => { errs = []; try { const d = await fn(); if (errs.length) throw new Error('页面报错：' + errs.join('；')); ok++; console.log(`  对 ${name}${d ? '：' + String(d).slice(0, 200) : ''}`); } catch (e) { bad++; console.log(`FOUND [功能不对] ${name} | ${e.message.split('\nCall log')[0].slice(0, 1100)}${e.message.includes('Call log') ? ' ……' + e.message.trim().split('\n').slice(-4).map((x) => x.trim()).join('；').slice(0, 500) : ''}`); } };
const must = (c, m) => { if (!c) throw new Error(m); };
// 点不到时看一眼当时的页面：一秒半里画了几帧、这个元素的位置变没变、有哪些动画在跑。页面 8 秒不回话就是卡住了
const why = (sel) => Promise.race([p.evaluate(async (sel) => {
  const el = [...document.querySelectorAll(sel)].find((e) => e.checkVisibility()), seen = new Set(), t0 = performance.now(); let n = 0;
  await new Promise((done) => { const tick = () => { n++; if (el) { const r = el.getBoundingClientRect(); seen.add([r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(',')); } if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else done(); }; requestAnimationFrame(tick); setTimeout(done, 4000); });
  const an = document.getAnimations().map((a) => { const t = a.effect && a.effect.target; return (a.animationName || a.transitionProperty || '动画') + '@' + (t ? t.tagName.toLowerCase() + '.' + String(t.className && t.className.baseVal !== undefined ? t.className.baseVal : t.className).trim().split(/\s+/).slice(0, 2).join('.') : '?') + ':' + a.playState; });
  const at = el && (() => { const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return top === el ? '自己' : top ? top.tagName.toLowerCase() + '.' + String(top.className).slice(0, 40) : '没有东西'; })();
  return JSON.stringify({ 用时毫秒: Math.round(performance.now() - t0), 画了几帧: n, 位置有几种: seen.size, 位置: [...seen].slice(0, 5), 最上面的是: at, 动画: [...new Set(an)].slice(0, 14), 页面状态: document.visibilityState, 有焦点: document.hasFocus(), 弹窗数: document.querySelectorAll('[role=dialog],dialog[open]').length, 禁用: el ? el.disabled : null });
}, sel), new Promise((r) => setTimeout(() => r('页面 8 秒没有回话'), 8000))]).catch((e) => '看不了：' + e.message.split('\n')[0]);
const tab = async (hash, re) => { await p.goto('about:blank'); await p.goto(`${BASE}/stats/${SID}/#${hash}`); await until(re, 20000); };
const painted = () => p.evaluate(() => [...document.querySelectorAll('canvas')].filter((c) => c.checkVisibility() && c.width > 100).map((c) => { const t = document.createElement('canvas'); t.width = 60; t.height = 40; const g = t.getContext('2d'); g.drawImage(c, 0, 0, 60, 40); return g.getImageData(0, 0, 60, 40).data.some((v, i) => i % 4 === 3 && v > 0); }));
(async () => {
  const b = await launch({ args: ['--disable-gpu-compositing', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const c = await context(b, { ...(MOBILE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } }), locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  p = await c.newPage(); p.setDefaultTimeout(10000); await jscov.attach(p);
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|net::ERR|while the page was loading|establish a connection to the server at ws|closed before the connection is established/.test(m.text())) /* 后三句是火狐、Safari 换页时掐断长连接的提示 */ errs.push(m.text().slice(0, 300)); });
  p.on('response', async (r) => { if (r.url().startsWith(BASE) && r.status() >= 400) errs.push(`${r.status()} ${r.url().slice(BASE.length)} ${(await r.text().catch(() => '')).slice(0, 160)}`); });
  await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login'));

  console.log('== 顶栏');
  if (!MOBILE) for (const [name, path, re] of [['网络质量', '/network-quality', /上海电信|条线路/], ['首页', '/', /节点情况/], ['大屏', '/theme/orbit', /./]]) await step(`点「${name}」`, async () => {
    if (!/^\/(network-quality)?$/.test(new URL(p.url()).pathname)) await p.goto(BASE + '/'); await p.waitForTimeout(2500);
    const l = p.locator('nav a:visible').filter({ hasText: name }).first(), pop = c.waitForEvent('page', { timeout: 6000 }).catch(() => null); await l.click().catch(async (e) => { throw new Error(e.message.split('\n')[0] + ' ｜当时：' + await why('nav a[href="' + path + '"]')); }); await p.waitForTimeout(3000);
    const np = new URL(p.url()).pathname === path ? null : await pop, q = np || p; await q.waitForTimeout(3000); must(new URL(q.url()).pathname === path, '打开的是 ' + q.url()); const t = await q.evaluate(() => document.body.innerText); must(re.test(t), '页面内容不对：' + t.slice(0, 200)); if (np) await np.close(); return path;
  });
  for (const [name, dark] of [['日间模式', false], ['夜间模式', true]]) await step('主题切到' + name, async () => {
    await p.waitForLoadState('load'); await p.goto(BASE + '/network-quality'); await p.waitForTimeout(3000);
    const one = p.locator(`button[aria-label="${name}"]:visible`); if (!(await p.getByText(name, { exact: true }).first().isVisible()) && !(await one.count())) await p.locator('button[aria-label="主题与外观"]:visible,button[aria-label="菜单"]:visible').first().click(); await p.waitForTimeout(600);
    await ((await one.count()) ? one.first() : p.getByText(name, { exact: true }).first()).click(); await p.waitForTimeout(800);
    const on = () => p.evaluate(() => document.documentElement.classList.contains('dark')); must(await on() === dark, '没切过去'); await p.reload(); await p.waitForTimeout(2000); must(await on() === dark, '刷新后没记住');
  });

  if (!MOBILE) {
    console.log('== 网络质量总览');
    const rows = () => p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].filter((r) => r.checkVisibility()).map((r) => ({ id: r.dataset.id, name: r.querySelector('.nqb-node-name')?.textContent.trim(), t: r.innerText.replace(/\s+/g, ' ') })));
    const cols = () => p.locator('.nqb-board thead th:visible').count();
    const open = async () => { await p.goto(BASE + '/network-quality'); await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (/nq|quality|board/i.test(k)) localStorage.removeItem(k); }); await p.reload(); await until(/条线路/, 20000); await p.waitForTimeout(2000); };
    const pick = async (name) => { const x = p.locator('button[aria-pressed]:visible').filter({ hasText: name }).first(); await x.click(); await p.waitForTimeout(1500); must(await x.getAttribute('aria-pressed') === 'true', '没有选中'); };
    await step('在线数、线路数、丢包数和实际一致', async () => { await open(); let t = await text(); const r = await rows(); must(r.length >= 2, '节点行只有 ' + r.length); must(/2\/\d+ 在线/.test(t), t.match(/\d+\/\d+ 在线/)?.[0] || '没有在线数'); await pick(/^1 ?小时$/); t = await text(); must(/[1-9]\d* 条丢包/.test(t), '坏线路没算进丢包：' + t.slice(0, 300)); return t.match(/\d+\/\d+ 在线.{0,40}/)[0]; });
    await step('点「条丢包」只留丢包的节点', async () => { const all = await rows(), x = p.locator('button.nqb-issue'); await x.click(); await p.waitForTimeout(1200); const r = await rows(); must(r.length && r.length < all.length, `筛选前 ${all.length} 台，筛选后 ${r.length} 台`); must(r.every((v) => /100|%/.test(v.t)), '留下的不是丢包节点：' + JSON.stringify(r).slice(0, 300)); await x.click(); await p.waitForTimeout(800); must((await rows()).length === all.length, '取消后没恢复'); return `${all.length} → ${r.length} 台`; });
    await step('搜索', async () => { const all = await rows(); await p.locator('button[aria-label="搜索"]:visible').click(); const i = p.locator('input.nqb-search'); await i.fill('二号机'); await p.waitForTimeout(1000); const r = await rows(); must(r.length === 1 && r[0].name === '二号机', '搜到 ' + r.map((v) => v.name)); await i.fill('绝对没有'); await p.waitForTimeout(1000); must(!(await rows()).length, '搜不存在的还有结果'); await i.fill(''); await p.waitForTimeout(1000); must((await rows()).length === all.length, '清空后没恢复'); });
    for (const r of ['1 ?小时', '6 ?小时', '24 ?小时', '7 ?天', '30 ?天']) await step(`时间范围「${r.replace(' ?', ' ')}」`, async () => { const q = p.waitForResponse((x) => /nodes-overview|network-quality/.test(x.url()) && x.url().includes('/api/'), { timeout: 8000 }).catch(() => null); await pick(new RegExp(`^${r}$`)); const x = await q; must((await rows()).length >= 2, '没有节点'); return x ? new URL(x.url()).search.slice(0, 60) : '用的缓存'; });
    await step('晚高峰', async () => { const x = p.locator('button[aria-label="晚高峰"]:visible').first(); if (await x.isDisabled()) return '不能点：' + await x.getAttribute('data-tooltip'); await x.click(); await p.waitForTimeout(1200); must(await x.getAttribute('aria-pressed') === 'true', '没有打开'); must((await rows()).length >= 2, '打开后没有节点'); await x.click(); await p.waitForTimeout(600); must(await x.getAttribute('aria-pressed') === 'false', '关不掉'); return '能开能关'; });
    await step('回放', async () => { await pick(/^1 ?小时$/); const bar = p.locator('.nqb-fleet-bar[role=slider]'), v = async () => +(await bar.getAttribute('aria-valuenow')); await p.locator('button.nqb-play').click(); await p.waitForTimeout(1500); const a = await v(); must(await p.locator('button[aria-label="暂停回放"]').count(), '没开始播放'); await p.waitForTimeout(2500); const b2 = await v(); must(a !== b2, `进度没动，一直是 ${a}`); await p.locator('button[aria-label="暂停回放"]').click(); const c1 = await v(); await p.waitForTimeout(1500); must(await v() === c1, '暂停后还在动'); await p.getByText('回到现在', { exact: true }).click(); await p.waitForTimeout(800); must(!(await p.getByText('回到现在', { exact: true }).count()), '回不到现在'); return `${a} → ${b2}，能暂停、能回到现在`; });
    await step('运营商 / 线路切换和展开', async () => { await pick(/^运营商$/); const n = await cols(), x = p.locator('button.nqb-expand:visible').filter({ hasText: '展开' }).first(); must(await x.count(), '没有「展开」'); await x.click(); await p.waitForTimeout(900); const n2 = await cols(); must(n2 > n, `展开后列数没变：${n} → ${n2}`); await p.locator('button.nqb-expand:visible').filter({ hasText: '收起' }).first().click(); await p.waitForTimeout(900); must(await cols() === n, '收起后没恢复'); await pick(/^线路 /); const t = (await p.locator('.nqb-board thead').innerText()); must(/坏线路联通/.test(t) && /上海电信/.test(t), '线路列不全：' + t.slice(0, 200)); return `${n} → ${n2} 列`; });
    await step('排序', async () => { const s = p.locator('select[aria-label="排序"]'); await s.selectOption({ label: '名称' }); await p.waitForTimeout(900); const a = (await rows()).map((v) => v.name), up = new Set(UP), w = [...a].sort((x, y) => up.has(y) - up.has(x) || x.localeCompare(y, 'zh-CN')); /* 在线的排前面 */ await s.selectOption({ label: '综合质量' }); await p.waitForTimeout(900); const q = (await rows()).map((v) => v.name); await s.selectOption({ label: '默认排序' }); await p.waitForTimeout(600); must((await rows()).length === a.length, '切换后节点数变了'); must(a.join() === w.join(), `按名称排出来是 ${a}，应为 ${w}`); return '名称：' + a.join('、') + '；综合：' + q.join('、'); });
    await step('跨节点对比', async () => { await p.locator('button[aria-label="跨节点对比"]:visible').first().click(); await p.waitForTimeout(2500); const x = p.locator('input[aria-label^="对比 "]:visible'); const n = await x.count(); must(n >= 2, '可对比的节点只有 ' + n); for (let i = 0; i < 2; i++) await x.nth(i).setChecked(true).catch(async (e) => { throw new Error(e.message.split('\n')[0] + ' ｜当时：' + await why('input[aria-label^="对比 "]')); }); await p.waitForTimeout(1500); const t = await p.locator('table.nqt-table').innerText(); must(/二号机/.test(t), t.slice(0, 200)); must((await painted()).some(Boolean) || await p.locator('.nqt-table').locator('xpath=ancestor::*[.//svg][1]').count(), '没有对比图'); await p.keyboard.press('Escape'); return n + ' 台可选'; });
    await step('卡片视图，刷新后还记得', async () => { await open(); await pick(/^卡片$/); const t = await text(); must(/二号机/.test(t), '卡片里没有节点'); must(!(await rows()).length, '还是表格'); await p.reload(); await until(/条线路/, 20000); await p.waitForTimeout(1500); must(!(await rows()).length, '刷新后变回表格'); await pick(/^表格$/); must((await rows()).length >= 2, '切不回表格'); });

    console.log('== 节点详情顶部');
    await step('上一台 / 下一台', async () => { await tab('status', /处理器/); const b0 = p.locator('button[aria-label="下一台节点"]'), a0 = p.locator('button[aria-label="上一台节点"]'); const fwd = await b0.isEnabled(), x = fwd ? b0 : a0; await x.click(); await p.waitForFunction((s) => !location.pathname.includes(s), SID, { timeout: 10000 }); const n = p.url(); await until(/概况/, 15000); const y = fwd ? a0 : b0; await y.click(); await p.waitForFunction((s) => location.pathname.includes(s), SID, { timeout: 10000 }); return '换到 ' + new URL(n).pathname + ' 再换回来'; });
    for (const [n, re, ok2] of [['编辑', /\/admin\/servers\//, /基本信息/], ['分享', /\/admin\/stats-share-tokens/, /分享/]]) await step(`点「${n}」`, async () => { await tab('status', /处理器/); await p.locator('.stat-node-summary-actions a').filter({ hasText: n }).click(); await p.waitForURL(re); await until(ok2, 15000); must(p.url().includes(SID), '没带上这台节点：' + p.url()); });
    await step('点「SSH」打开终端', async () => { await tab('status', /处理器/); await p.locator('#open-webssh-btn').click(); await until(/已连接|正在连接|凭据来源/, 15000); must(/#terminal/.test(p.url()), p.url()); });
    await step('分享链接：访客真的打得开', async () => {
      await p.goto(`${BASE}/admin/stats-share-tokens?sid=${SID}&from=stat-detail`); const y = btn(/^生成分享链接$/); await y.waitFor({ timeout: 15000 }).catch(() => {}); if (!(await y.count())) { await btn(/^创建分享链接$/).click(); await p.waitForTimeout(1500); } must(await y.count(), '没有生成按钮：' + (await text()).slice(0, 400)); await y.click(); await p.waitForTimeout(2500);
      const u = await p.evaluate(() => { const s = document.documentElement.outerHTML + [...document.querySelectorAll('input,textarea')].map((i) => i.value).join(' '); return s.match(/https?:\/\/[^\s"'<>]*(?:share|token|st)=[A-Za-z0-9_.-]{8,}[^\s"'<>]*/)?.[0]?.replace(/&amp;/g, '&'); }); must(u, '没拿到分享链接：' + (await text()).slice(0, 500));
      const g = await (await b.newContext({ locale: 'zh-CN' })).newPage(), r = await g.goto(u); await g.waitForTimeout(4000); const t = await g.evaluate(() => document.body.innerText); must(r.status() < 400 && /处理器/.test(t), r.status() + ' ' + t.slice(0, 200)); await g.context().close(); return '访客能看到';
    });
    await step('「站点」菜单', async () => { await tab('status', /处理器/); await btn(/^站点$/).click(); await until(/站点导航/, 5000); await p.locator('.stat-site-menu a:visible').filter({ hasText: '网络质量' }).first().click(); await p.waitForURL(/network-quality/); });
  }

  console.log('== 概况');
  await tab('status', /处理器/); await p.waitForTimeout(6000);
  for (const r of ['1h', '24h', '7天', '30天', '60天', '实时']) await step(`时间范围「${r}」`, async () => {
    const g0 = p.locator('[role=group][aria-label="图表时段"]').first(), x = g0.locator('button:visible').filter({ hasText: new RegExp(`^${r}$`) }).first(), sel = g0.locator('select[aria-label="历史时段"]'); await g0.scrollIntoViewIfNeeded();
    if (await x.count()) { await x.click(); await p.waitForTimeout(2500); must(await x.getAttribute('aria-pressed') === 'true', '没有选中'); } else { await sel.selectOption({ label: r }); await p.waitForTimeout(2500); must((await g0.innerText()).includes(r), '没有选中'); } const t = await text(); must(!/加载失败|读取失败/.test(t), t.match(/.{20}(加载失败|读取失败).{20}/)?.[0]); const g = await painted(); must(g.length && g.some(Boolean), '没有图表'); return `${g.filter(Boolean).length}/${g.length} 张图有内容`;
  });
  for (const r of ['日', '月', '小时', '柱形图', '折线图']) await step(`流量统计「${r}」`, async () => { const x = p.locator(`button[aria-pressed][aria-label="${r}"]:visible`).or(p.locator('button[aria-pressed]:visible').filter({ hasText: new RegExp(`^${r}$`) })).first(); await x.scrollIntoViewIfNeeded(); await x.click(); await p.waitForTimeout(1200); must(await x.getAttribute('aria-pressed') === 'true', '没有选中'); });

  console.log('== IP 信息');
  await step('还没有公网 IP 的节点不报错', async () => { await p.goto('about:blank'); await p.goto(`${BASE}/stats/${SID}/#ip-info`); await p.waitForTimeout(6000); const t = await text(); must(!/失败/.test(t), t.match(/.{30}失败.{30}/)?.[0]); return t.match(/.{10}(暂无 IP|尚未|公网 IP|AS\d+).{30}/)?.[0]; });
  await step('有公网 IP 的节点查得到归属', async () => { await p.goto('about:blank'); await p.goto(`${BASE}/stats/${IPSID}/#ip-info`); await p.waitForTimeout(5000); if (!/AS\d+/.test(await text())) { const x = btn(/立即查询|更新 IP 信息/); if (await x.count()) await x.click(); } const m = await until(/AS\d+.{0,60}/i, 25000); if (!/1\.1\.1\.1/.test(await text())) await p.locator('button[aria-label="显示 IP"]:visible').first().click(); await until(/1\.1\.1\.1/, 5000); return m[0]; });

  console.log('== 网络质量');
  await step('打开并有曲线', async () => { await tab('network-quality', /上海电信/); await p.waitForTimeout(4000); const g = await painted(); must(g.some(Boolean), '没有图表'); return g.length + ' 张图'; });
  for (const r of ['1 ?小时|1h', '6 ?小时|6h', '7 ?天|7d']) await step(`时间范围「${r.split('|')[0].replace(' ?', ' ')}」`, async () => { const x = p.locator('button:visible,[role=tab]:visible,[role=radio]:visible').filter({ hasText: new RegExp(`^(${r})$`) }).first(); must(await x.count(), '没有这个按钮：' + (await p.locator('button:visible').allInnerTexts()).join('|').slice(0, 300)); await x.click(); await p.waitForTimeout(2500); const t = await text(); must(!/加载失败|获取数据失败/.test(t), '加载失败'); });

  console.log('== 路由监控');
  await step('快速检测，并能查看快照', async () => {
    await tab('mtr-monitor', /路由/); await p.waitForTimeout(2500); await btn(/快速检测/).click(); await p.locator('[aria-label="检测目标"]').fill('127.0.0.1'); await p.locator('[aria-label="检测次数"]').fill('3').catch(() => {});
    await btn(/^开始检测$/).click(); await until(/终点 .{1,40}(丢包|ms)/, 60000); const h = await text(); must(!/-- 丢包/.test(h), '丢包率没显示'); await btn(/^查看快照$/).click(); await p.waitForTimeout(2500); must(!(await p.locator('[aria-label="检测目标"]:visible').count()), '弹窗没关'); must(/127\.0\.0\.1/.test(await text()), '快照里没有这次检测'); return h.match(/终点.{0,40}/)?.[0];
  });
  await step('手动快照看得到', async () => { await tab('mtr-monitor', /路由/); await p.waitForTimeout(2500); const x = btn(/手动快照/); if (await x.count()) await x.click(); await p.waitForTimeout(2500); const t = await text(); must(/127\.0\.0\.1/.test(t), '没看到刚保存的：' + t.slice(0, 500)); });

  console.log('== 终端');
  await step('连接并执行命令', async () => {
    let got = '', st = ''; p.on('websocket', (w) => { if (/ssh|term/i.test(w.url())) w.on('framereceived', (f) => { const s = f.payload.toString(); got += s; try { const j = JSON.parse(s); if (typeof j.data === 'string') got += j.data + Buffer.from(j.data, 'base64').toString(); } catch {} }); });
    await p.goto('about:blank'); await p.goto(`${BASE}/stats/${SID}/#terminal`); await p.waitForTimeout(5000);
    if (!/已连接/.test(await text())) { const x = btn(/^(连接|重新连接)$/); if (await x.count()) await x.click(); }
    st = await until(/已连接/, 25000); await p.waitForTimeout(1500); await p.locator('.xterm').first().click(); await p.keyboard.type('echo nlx-$((40+2))\n', { delay: 25 });
    for (let i = 0; i < 30 && !got.includes('nlx-42'); i++) await p.waitForTimeout(400); must(got.includes('nlx-42'), '没有收到命令输出：' + got.slice(-300)); return 'echo 有输出';
  });

  console.log('== 手动诊断');
  await step('TCPing', async () => {
    await tab('manual-diagnosis/tcping', /TCPing/); await p.waitForTimeout(2000); const s = p.locator('section[aria-label=TCPing]'); await s.locator('[aria-label="目标域名或 IP"]').fill('127.0.0.1'); await s.locator('[aria-label="端口"]').fill('18141'); await s.locator('[aria-label="探测次数"]').fill('3'); await p.keyboard.press('Escape'); { const v = await s.locator('input').evaluateAll((a) => a.map((x) => `${x.getAttribute('aria-label')}=${x.value}`).join('，')); must(/IP=127\.0\.0\.1，端口=18141/.test(v), '填进去的内容没了：' + v); }
    await btn(/^开始测试$/, s).click(); const t0 = Date.now(); let t = ''; while (Date.now() - t0 < 30000) { t = (await s.innerText()).replace(/\s+/g, ' '); if (/3 ?\/ ?3/.test(t)) break; await p.waitForTimeout(500); } must(/3 ?\/ ?3/.test(t), t.slice(0, 500)); return t.match(/平均延迟.{0,40}/)?.[0];
  });
  if (!fs.existsSync('/tmp/nlx-ui/no-loss')) await step('TCPing 有丢包', async () => { // 6 次里有 3 次的第一个包会被丢掉（func-env.sh），靠系统重发才连上
    await tab('manual-diagnosis/tcping', /TCPing/); await p.waitForTimeout(2000); const s = p.locator('section[aria-label=TCPing]'); await s.locator('[aria-label="目标域名或 IP"]').fill('127.0.0.1'); await s.locator('[aria-label="端口"]').fill('18153'); await s.locator('[aria-label="探测次数"]').fill('6'); await p.keyboard.press('Escape');
    await btn(/^开始测试$/, s).click(); const t0 = Date.now(); let t = ''; while (Date.now() - t0 < 40000) { t = (await s.innerText()).replace(/\s+/g, ' '); if (/6 ?\/ ?6/.test(t)) break; await p.waitForTimeout(500); }
    must(/有效丢包 ?50%/.test(t) && /SYN 重传 ?3 ?次/.test(t), t.slice(0, 700)); const avg = Number(t.match(/平均延迟 ?([\d.]+)/)?.[1]); must(avg < 200, `平均延迟 ${avg}，多算了等重发的 1 秒`);
    const rows = await s.locator('.md-tcp-attempts li[data-state=warn]').allInnerTexts(); must(rows.length === 3 && rows.every((x) => /RTT --/.test(x) && /建连 1\d{3}\.\d ms/.test(x)), '明细：' + rows.join('｜'));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); must(wide <= 1, `页面横着多出 ${wide}`); return t.match(/平均延迟.{0,150}/)?.[0];
  });
  await step('iperf3 测速', async () => {
    await tab('manual-diagnosis/iperf3', /带宽测试/); await p.waitForTimeout(2000); const s = p.locator('section[aria-label=iperf3]'); await s.locator('.md-host input').fill('127.0.0.1'); const n = s.locator('.md-iperf-fields input[type=number]'); await n.nth(0).fill('15202'); await n.nth(1).fill('3');
    await btn(/^开始测试$/, s).click(); const t0 = Date.now(); let t = ''; while (Date.now() - t0 < 45000) { t = (await s.innerText()).replace(/\s+/g, ' '); if (/是否成功 ?(成功|失败)/.test(t)) break; await p.waitForTimeout(500); } must(/是否成功 ?成功/.test(t), t.slice(0, 600)); return t.match(/总带宽.{0,40}/)?.[0];
  });
  await jscov.done(); await b.close(); console.log(`结果：功能 ${ok + bad} 项，${bad} 项不对`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
