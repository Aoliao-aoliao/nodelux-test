// 前台功能真的用一遍：顶栏、节点详情的每个标签页（终端敲命令、跑 TCPing / iperf3 / 路由检测、查 IP、切时间范围）。
// 用法：node front-func.js <面板地址> <密码>（先跑 seed.sh 和 func-env.sh）；MOBILE=1 用手机宽度
const { chromium } = require('playwright-core'), fs = require('fs');
const [,, BASE, PASS] = process.argv, MOBILE = process.env.VIEW === 'mobile';
const SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, IPSID = fs.readFileSync('/tmp/nlx-ui/ip-sid', 'utf8').trim();
let p, ok = 0, bad = 0, errs = [];
const text = () => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const until = async (re, ms = 15000) => { const t0 = Date.now(); let t = ''; while (Date.now() - t0 < ms) { t = await text(); const m = t.match(re); if (m) return m; await p.waitForTimeout(400); } throw new Error(`等不到 ${re}；页面：${t.slice(0, 700)}`); };
const btn = (re, root = p) => root.locator('button:visible,a:visible,[role=menuitem]:visible,[role=menuitemradio]:visible').filter({ hasText: re }).first();
const step = async (name, fn) => { errs = []; try { const d = await fn(); if (errs.length) throw new Error('页面报错：' + errs.join('；')); ok++; console.log(`  对 ${name}${d ? '：' + String(d).slice(0, 200) : ''}`); } catch (e) { bad++; console.log(`FOUND [功能不对] ${name} | ${e.message.split('\nCall log')[0].slice(0, 1100)}`); } };
const must = (c, m) => { if (!c) throw new Error(m); };
const tab = async (hash, re) => { await p.goto('about:blank'); await p.goto(`${BASE}/stats/${SID}/#${hash}`); await until(re, 20000); };
const painted = () => p.evaluate(() => [...document.querySelectorAll('canvas')].filter((c) => c.checkVisibility() && c.width > 100).map((c) => { const t = document.createElement('canvas'); t.width = 60; t.height = 40; const g = t.getContext('2d'); g.drawImage(c, 0, 0, 60, 40); return g.getImageData(0, 0, 60, 40).data.some((v, i) => i % 4 === 3 && v > 0); }));
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const c = await b.newContext({ ...(MOBILE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } }), locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  p = await c.newPage(); p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|net::ERR/.test(m.text())) errs.push(m.text().slice(0, 300)); });
  p.on('response', async (r) => { if (r.url().startsWith(BASE) && r.status() >= 400) errs.push(`${r.status()} ${r.url().slice(BASE.length)} ${(await r.text().catch(() => '')).slice(0, 160)}`); });
  await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login'));

  console.log('== 顶栏');
  if (!MOBILE) for (const [name, path, re] of [['网络质量', '/network-quality', /上海电信|条线路/], ['首页', '/', /节点情况/], ['大屏', '/theme/orbit', /./]]) await step(`点「${name}」`, async () => {
    if (!/^\/(network-quality)?$/.test(new URL(p.url()).pathname)) await p.goto(BASE + '/'); await p.waitForTimeout(2500);
    const l = p.locator('nav a:visible').filter({ hasText: name }).first(), pop = c.waitForEvent('page', { timeout: 6000 }).catch(() => null); await l.click(); await p.waitForTimeout(3000);
    const np = new URL(p.url()).pathname === path ? null : await pop, q = np || p; await q.waitForTimeout(3000); must(new URL(q.url()).pathname === path, '打开的是 ' + q.url()); const t = await q.evaluate(() => document.body.innerText); must(re.test(t), '页面内容不对：' + t.slice(0, 200)); if (np) await np.close(); return path;
  });
  for (const [name, dark] of [['日间模式', false], ['夜间模式', true]]) await step('主题切到' + name, async () => {
    await p.goto(BASE + '/network-quality'); await p.waitForTimeout(3000);
    const one = p.locator(`button[aria-label="${name}"]:visible`); if (!(await p.getByText(name, { exact: true }).first().isVisible()) && !(await one.count())) await p.locator('button[aria-label="主题与外观"]:visible,button[aria-label="菜单"]:visible').first().click(); await p.waitForTimeout(600);
    await ((await one.count()) ? one.first() : p.getByText(name, { exact: true }).first()).click(); await p.waitForTimeout(800);
    const on = () => p.evaluate(() => document.documentElement.classList.contains('dark')); must(await on() === dark, '没切过去'); await p.reload(); await p.waitForTimeout(2000); must(await on() === dark, '刷新后没记住');
  });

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
  await step('快速检测并保存快照', async () => {
    await tab('mtr-monitor', /路由/); await p.waitForTimeout(2500); await btn(/快速检测/).click(); await p.locator('[aria-label="检测目标"]').fill('127.0.0.1'); await p.locator('[aria-label="检测次数"]').fill('3').catch(() => {});
    await btn(/^开始检测$/).click(); await until(/终点 .{1,40}(丢包|ms)/, 60000); await btn(/^保存快照$/).click(); await until(/快照已保存/, 15000); return '有结果，已保存';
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
    await tab('manual-diagnosis/tcping', /TCPing/); await p.waitForTimeout(2000); const s = p.locator('section[aria-label=TCPing]'); await s.locator('[aria-label="目标域名或 IP"]').fill('127.0.0.1'); await s.locator('[aria-label="端口"]').fill('18141'); await s.locator('[aria-label="探测次数"]').fill('3'); await p.keyboard.press('Escape');
    await btn(/^开始测试$/, s).click(); const t0 = Date.now(); let t = ''; while (Date.now() - t0 < 30000) { t = (await s.innerText()).replace(/\s+/g, ' '); if (/3 ?\/ ?3/.test(t)) break; await p.waitForTimeout(500); } must(/3 ?\/ ?3/.test(t), t.slice(0, 500)); return t.match(/平均延迟.{0,40}/)?.[0];
  });
  await step('iperf3 测速', async () => {
    await tab('manual-diagnosis/iperf3', /带宽测试/); await p.waitForTimeout(2000); const s = p.locator('section[aria-label=iperf3]'); await s.locator('.md-host input').fill('127.0.0.1'); const n = s.locator('.md-iperf-fields input[type=number]'); await n.nth(0).fill('15202'); await n.nth(1).fill('3');
    await btn(/^开始测试$/, s).click(); const t0 = Date.now(); let t = ''; while (Date.now() - t0 < 45000) { t = (await s.innerText()).replace(/\s+/g, ' '); if (/是否成功 ?(成功|失败)/.test(t)) break; await p.waitForTimeout(500); } must(/是否成功 ?成功/.test(t), t.slice(0, 600)); return t.match(/总带宽.{0,40}/)?.[0];
  });
  await b.close(); console.log(`结果：功能 ${ok + bad} 项，${bad} 项不对`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
