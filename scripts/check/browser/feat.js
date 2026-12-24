// 容易在 Safari、火狐上出毛病的几样，真的用一遍：拖动排序、下拉预设、复制（本机地址和 http 域名）、上传下载、取色、前进后退、面板重启后重连。
// 用法：node feat.js <面板地址> <密码>；BROWSER、VIEW 见 ui-crawl/browser.js；ONLY 只跑名字里带这几个字的。重启面板那项放最后。
const { launch, context, NAME, MOBILE } = require('../../ui-crawl/browser'), fs = require('fs'), { execSync, spawn } = require('child_process');
const [,, BASE, PASS] = process.argv, D = '/tmp/nlx-ui', OUT = process.env.OUT || '.', ONLY = process.env.ONLY || '';
const SID = JSON.parse(fs.readFileSync(D + '/agent.json', 'utf8')).sid, HTTP = process.env.HTTP_BASE || 'http://panel.test:18140', BIN = process.env.BIN || '/bin-nlx';
let p, ok = 0, bad = 0, errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const must = (c, m) => { if (!c) throw new Error(m); };
const text = (q = p) => q.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const until = async (f, ms, m) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await f().catch(() => 0); if (v) return v; await sleep(300); } throw new Error(typeof m === 'function' ? await m() : m); };
const go = async (u) => { for (let i = 0; ; i++) try { await p.goto(u, { waitUntil: 'load' }); return p.waitForTimeout(2500); } catch (e) { if (i || !/ABORTED|interrupted/i.test(e.message)) throw e; await sleep(1500); } }; // 上一页还在加载时，火狐会报 ABORTED
const step = async (name, fn) => { if (ONLY && !name.includes(ONLY)) return; errs = []; try { const d = await fn(); if (errs.length) throw new Error('页面报错：' + errs.join('；')); ok++; console.log(`  对 ${name}${d ? '：' + String(d).slice(0, 240) : ''}`); } catch (e) { bad++; console.log(`FOUND [用不了] ${NAME}${MOBILE ? ' 手机' : ''} ${name} | ${e.message.replace(/\x1b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 700)}${errs.length && !e.message.startsWith('页面报错') ? '；页面报错：' + errs.join('；') : ''}`); await p.screenshot({ path: `${OUT}/${name.replace(/[^\p{L}\p{N}]+/gu, '_')}.png` }).catch(() => {}); } };
const watch = (q) => { q.on('pageerror', (e) => /ResizeObserver loop/.test(e.message) || errs.push(e.message.slice(0, 200))); q.on('console', (m) => m.type() === 'error' && /^\[web\]/.test(m.text()) && errs.push(m.text().slice(0, 400))); q.frames_ = 0; q.on('websocket', (w) => w.on('framereceived', () => q.frames_++)); };
const mid = async (l) => { await l.scrollIntoViewIfNeeded(); const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b]; };
// 按住 a 拖到 b 上松开。最后两下在同一个点：WebKit 刚移到新的元素上只发 dragenter，再动一下才发 dragover、才算能放；真的 Safari 停着不动系统也会一直发，这里要自己补
const drag = async (a, b) => { const [x, y] = await mid(a), [x2, y2] = await mid(b); await p.mouse.move(x, y); await p.mouse.down(); await sleep(150); await p.mouse.move(x + 5, y + 5, { steps: 3 }); await sleep(150); await p.mouse.move(x2, y2, { steps: 15 }); for (const d of [1, 2, 1, 0, 0]) { await sleep(80); await p.mouse.move(x2 + d, y2); } await sleep(250); await p.mouse.up(); await sleep(1500); };
const order = (sel, attr) => p.evaluate(([s, a]) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).map((e) => e.getAttribute(a)), [sel, attr]);
// 把第 3 行拖到第 1 行：顺序要变，刷新后还是新顺序
const reorder = async (rows, attr, grab, reopen) => {
  const a = await order(rows, attr); must(a.length >= 3, '只有 ' + a.length + ' 行'); const R = (id) => p.locator(`${rows}[${attr}="${id}"]`).first();
  await drag(grab(R(a[2])), grab(R(a[0]))); const b = await order(rows, attr); must(b.join() !== a.join() && b.indexOf(a[2]) < 2, `拖了没反应：${a} → ${b}`);
  await reopen(); const c = await order(rows, attr); must(c.join() === b.join(), `刷新后又变回去了：${b} → ${c}`); return '第 3 行到了第 ' + (b.indexOf(a[2]) + 1) + ' 行，刷新后还在';
};
const pasted = async () => { await p.evaluate(() => { const t = document.createElement('textarea'); t.id = 'nlx-paste'; t.style.cssText = 'position:fixed;left:0;top:0;z-index:99999'; (document.querySelector('dialog[open],[aria-modal=true]') || document.body).append(t); t.focus(); }); await p.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v'); await sleep(300); return p.evaluate(() => { const t = document.getElementById('nlx-paste'), v = t.value; t.remove(); return v; }); };
const copy = async (l, re) => { await l.scrollIntoViewIfNeeded(); await l.click(); await sleep(500); const t = await text(); must(!/复制失败/.test(t), '提示复制失败'); const v = await pasted(); must(re.test(v), '粘贴出来的是 ' + JSON.stringify(v.slice(0, 120))); return '粘贴出来是 ' + JSON.stringify(v.slice(0, 60)); };
const download = async (l) => { await l.scrollIntoViewIfNeeded(); const w = p.waitForEvent('download', { timeout: 15000 }); w.catch(() => {}); await l.click(); const d = await w, f = await d.failure(); must(!f, '下载失败：' + f); const s = fs.statSync(await d.path()).size; must(s > 0, '下载下来是空的'); return `${d.suggestedFilename()} ${s} 字节`; };
const login = async (c, base) => { p = await c.newPage(); watch(p); p.setDefaultTimeout(12000); await go(base + '/login'); };
const enter = async () => { await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login')); await sleep(1500); };
(async () => {
  const b = await launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const view = MOBILE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } };
  const c = await context(b, { ...view, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['clipboard-read', 'clipboard-write'] });
  await login(c, BASE); console.log(`${NAME} ${b.version()}`);
  const api = async (u, d, m = 'POST') => { const csrf = await p.evaluate(() => fetch('/admin/servers').then((r) => r.text()).then((t) => t.match(/"csrfToken":"([0-9a-f]{64})"/)[1])); return p.evaluate(([u, d, k, m]) => fetch(u, { method: m, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': k }, body: JSON.stringify(d) }).then((r) => r.text()), [u, d, csrf, m]); };

  console.log('== 复制');
  await step('登录页的命令', () => copy(p.locator('button[aria-label^="复制"]:visible').first(), /^nlx reset-password$/));
  await enter();
  const nq = async (base) => { await go(base + '/network-quality' + (MOBILE ? '?node=' + SID : '')); if (!MOBILE) await p.locator('tr[data-id] .nqb-node-name:visible').first().click(); const l = p.locator('button[aria-label="复制链接"]:visible').first(); await l.waitFor(); return copy(l, new RegExp('^' + base.replace(/[/.]/g, '\\$&') + '/network-quality\\?')); };
  await step('网络质量的节点链接', () => nq(BASE));

  if (!MOBILE) {
    console.log('== 拖动排序');
    for (const n of ['甲组', '乙组', '丙组']) await api('/admin/groups/add', { name: n });
    for (const n of ['丙线路', '丁线路']) await api('/api/admin/monitor/targets', { name: n, host: '127.0.0.1', port: n === '丙线路' ? 18140 : 18151, test_type: 'tcping', address_family: 'auto', mode: 'all', auto_assign: 'all', node_ids: [], isp: 'mobile', description: '' });
    const servers = async () => { await go(BASE + '/admin/servers'); const x = p.locator('button:visible').filter({ hasText: /^\s*调序\s*$/ }); if (await x.getAttribute('aria-pressed') !== 'true') await x.click(); await sleep(800); };
    await step('服务器：拖行首的手柄', async () => { await servers(); return reorder('tr.srv-row', 'data-server-sid', (r) => r.locator('.srv-drag-handle'), servers); });
    await step('服务器：拖这一行的名字', async () => { await servers(); return reorder('tr.srv-row', 'data-server-sid', (r) => r.locator('td').nth(1), servers); });
    const groups = () => go(BASE + '/admin/groups');
    await step('分组：拖行首的手柄', async () => { await groups(); return reorder('tr[data-group-id]:not([data-locked])', 'data-group-id', (r) => r.locator('.grp-drag-handle'), groups); });
    const targets = async () => { await go(BASE + '/admin/monitor'); await p.getByText('平铺目标', { exact: true }).first().click(); await sleep(500); await p.locator('button:visible').filter({ hasText: /调整顺序/ }).first().click(); await sleep(500); };
    await step('监控目标：拖行首的手柄', async () => { await targets(); return reorder('tr[data-target-id]', 'data-target-id', (r) => r.locator('[data-target-order-handle]'), targets); });
    const nav = async () => { await go(BASE + '/admin/personalization'); await p.locator('button:visible,[role=button]:visible').filter({ hasText: '前台导航' }).first().click(); await sleep(900); };
    await step('前台导航：拖入口', async () => {
      await nav(); const rows = p.locator('.pz-rows [draggable=true]'), names = () => rows.evaluateAll((a) => a.map((e) => e.innerText.split('\n')[0])); const a = await names(); must(a.length >= 3, '只有 ' + a.length + ' 行');
      await drag(rows.nth(2).locator('span[aria-hidden]').first(), rows.nth(0)); const d = await names(); must(d.join() !== a.join(), `拖了没反应：${a}`); return `${a} → ${d}`;
    });

    console.log('== 下拉、取色');
    await step('TCPing 的预设目标', async () => { await go(`${BASE}/stats/${SID}/#manual-diagnosis/tcping`); const i = p.locator('input[aria-label="目标域名或 IP"]'); await i.click(); const x = p.locator('.md-target-choice:visible').first(); await x.waitFor(); const w = (await x.innerText()).split(':')[0].trim(); await p.mouse.click(...(await mid(x)).slice(0, 2)); await sleep(400); const v = await i.inputValue(); must(v === w, `点了「${w}」，输入框里是「${v}」`); return v; });
    await step('TCPing 目标右边的箭头', async () => {
      await go(`${BASE}/stats/${SID}/#manual-diagnosis/tcping`); const a = p.locator('button[aria-label="预设与历史目标"]'), m = p.locator('.md-target-menu'), open = async () => { await a.click(); await m.waitFor(); }, gone = (w) => m.waitFor({ state: 'detached', timeout: 3000 }).catch(() => { throw new Error(w + '，列表没有收起来'); });
      await open(); await p.locator('section[aria-label=TCPing] h3').first().click(); await gone('点别处'); await open(); await p.keyboard.press('Escape'); await gone('按 ESC'); await open(); const x = m.locator('.md-target-choice').first(), w = (await x.innerText()).split(':')[0].trim(); await x.click(); await gone('选了一项');
      const v = await p.locator('input[aria-label="目标域名或 IP"]').inputValue(); must(v === w, `点了「${w}」，输入框里是「${v}」`); return v;
    });
    await step('取色：拖色相', async () => {
      await go(BASE + '/admin/personalization'); await p.locator('button:visible,[role=button]:visible').filter({ hasText: '大屏主题' }).first().click(); await sleep(900);
      const t = p.locator('.admin-color-swatch-trigger:visible').first(); await t.scrollIntoViewIfNeeded(); await t.click(); const r = p.locator('input.admin-color-range-hue:visible'); await r.waitFor(); const c0 = await t.getAttribute('data-color'), bx = await r.boundingBox();
      await p.mouse.move(bx.x + bx.width * 0.2, bx.y + bx.height / 2); await p.mouse.down(); await p.mouse.move(bx.x + bx.width * 0.75, bx.y + bx.height / 2, { steps: 8 }); await p.mouse.up(); await sleep(300); const h = +(await r.inputValue()), c1 = await t.getAttribute('data-color'); await p.screenshot({ path: `${OUT}/color.png` });
      must(h > 240 && h < 300, '拖到 3/4 处，色相是 ' + h); must(c1 !== c0, '颜色没变'); return `色相 ${h}，${c0} → ${c1}`;
    });

    console.log('== 上传下载');
    await step('选择文件上传，再打开', async () => {
      fs.writeFileSync(D + '/up.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')); await go(BASE + '/admin/file-management'); await p.locator('button:visible').filter({ hasText: /上传/ }).first().click(); await sleep(900);
      const w = p.waitForEvent('filechooser'); await p.locator('button:visible').filter({ hasText: '选择文件' }).click(); await (await w).setFiles(D + '/up.png'); await p.locator('#fm-upload-name-input').fill(`up-${NAME}.png`); await p.locator('button[type=submit]:visible').filter({ hasText: '上传素材' }).click();
      await until(async () => (await text()).includes(`up-${NAME}.png`) && !(await p.locator('#fm-upload-form').count()), 15000, '列表里没有刚传的文件'); return '传好了';
    });
    await step('下载日志文件', async () => { await go(BASE + '/admin/log-management'); await p.getByText('空间与文件', { exact: true }).first().click(); await sleep(1200); return download(p.locator('table button:visible,li button:visible,.lm-file button:visible').filter({ hasText: /下载/ }).or(p.locator('button[aria-label^="下载"]:visible')).first()); });
    await step('导出路由检测 JSON、复制报告', async () => {
      await go(`${BASE}/stats/${SID}/#mtr-monitor`); await p.locator('button:visible').filter({ hasText: /快速检测/ }).first().click(); await p.locator('[aria-label="检测目标"]').fill('127.0.0.1'); await p.locator('[aria-label="检测次数"]').fill('3').catch(() => {}); await p.locator('button:visible').filter({ hasText: /^\s*开始检测\s*$/ }).click();
      const v = p.locator('button:visible').filter({ hasText: /查看快照/ }).first(), no = p.getByText('路由检测需要以 root 运行探针').first(); await v.or(no).first().waitFor({ timeout: 60000 }); if (await no.isVisible()) return '跳过：mac 上的探针不是 root，测不了路由'; await v.click(); await sleep(2500); const j = p.locator('button:visible').filter({ hasText: '导出 JSON' }).first(); await p.locator('button:visible').filter({ hasText: /^\s*原文\s*$/ }).first().click(); await j.waitFor();
      const c1 = await copy(p.locator('button:visible').filter({ hasText: '复制报告' }).first(), /127\.0\.0\.1/), d = await download(j); return `${d}；${c1}`;
    });
  }

  console.log('== 新版本提示');
  await step('有新版本时后台顶部提示，能点到更新命令，关掉后不再出现', async () => {
    let to = '9.9.9'; const U = '**/api/version/check-update', bar = p.locator('.admin-banner').filter({ hasText: '面板有新版本' }), cell = p.locator('#panel-version');
    await p.route(U, async (r) => { const x = await (await r.fetch()).json(), v = to || x.currentVersion; await r.fulfill({ json: { ...x, latestStable: v, channels: { stable: { version: v, baseVersion: v } }, newVersion: to } }); });
    const see = async (w) => { await sleep(800); const [a, b, h] = await cell.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, innerHeight].map(Math.round); }); must(a >= 52 && b <= h, `${w}，没有停在「面板版本」那一格：它在 ${a}～${b}，屏幕高 ${h}`); };
    const shot = (n) => p.screenshot({ path: `${OUT}/update-${n}.png` });
    await go(BASE + '/admin/servers'); await bar.waitFor(); const t = (await bar.innerText()).replace(/\s+/g, ' '); await shot('bar'); must(/面板有新版本 9\.9\.9，现在是 \d+\.\d+\.\d+/.test(t), '提示写的是 ' + t);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); must(wide <= 1, `页面被撑宽了 ${wide}`);
    await bar.getByText('怎么更新').click(); await p.waitForURL(/\/admin\/settings#panel-version$/); await cell.getByText('nlx update').first().waitFor(); await see('点「怎么更新」'); await shot('cell');
    await p.evaluate(() => scrollTo(0, 0)); await bar.getByText('怎么更新').click(); await see('在设置页里再点一次');
    await p.reload(); await bar.waitFor(); await cell.getByText('nlx update').first().waitFor(); await see('刷新');
    await bar.locator('button[aria-label="这个版本不再提示"]').click(); await bar.waitFor({ state: 'detached', timeout: 3000 }); await go(BASE + '/admin/servers'); must(!(await bar.count()), '关掉以后，换一页又出来了');
    to = '9.9.10'; await go(BASE + '/admin/servers'); await bar.waitFor(); must(/9\.9\.10/.test(await bar.innerText()), '再出新版本时没有提示');
    to = null; await go(BASE + '/admin/servers'); must(!(await bar.count()), '已经是最新了，提示还在'); await p.unroute(U); return t;
  });

  console.log('== 前进后退');
  await step('首页 → 节点 → 后退 → 前进', async () => {
    await go(BASE + '/'); await until(async () => p.frames_ > 0, 15000, '首页没有实时数据'); await p.evaluate(() => scrollTo(0, 120)); await p.locator(`a[href*="/stats/${SID}"]:visible`).first().click({ position: { x: 6, y: 6 } }); await p.waitForURL(/\/stats\//); await until(async () => /概况.*(手动诊断|工具)/.test(await text()), 15000, '节点页没打开'); // 会停在上次看的标签
    await p.goBack(); await until(async () => /节点情况/.test(await text()), 15000, '后退没回到首页'); let n = p.frames_; await until(async () => p.frames_ > n + 1, 20000, '后退以后首页不更新了'); await p.goForward(); await until(async () => /概况.*(手动诊断|工具)/.test(await text()), 15000, '前进没回到节点页'); n = p.frames_; await until(async () => p.frames_ > n + 1, 20000, '前进以后节点页不更新了'); return '后退、前进以后都还在更新';
  });
  await step('首页 → 后台 → 后退', async () => {
    await go(BASE + '/'); await p.goto(BASE + '/admin/servers'); await sleep(2500); await p.goBack(); await until(async () => /节点情况/.test(await text()), 15000, '后退没回到首页'); const n = p.frames_; await until(async () => p.frames_ > n + 1, 20000, '后退以后首页不更新了');
    await p.goForward(); await until(async () => /服务器/.test(await text()), 15000, '前进没回到后台'); must(await p.locator('tr.srv-row,[data-server-sid]').count(), '前进以后列表是空的'); return '来回都正常';
  });

  await step('插件自己的页面', async () => { // 装上自带的两个插件，它们的页面放在隔开的小窗口（iframe）里
    const m = JSON.parse(await p.evaluate(() => fetch('/api/admin/packages/market').then((r) => r.text()))).data.packages, out = [];
    for (const [id, re] of [['nodelux-weekly-report', /发送时间：.*北京时间/], ['nodelux-ddns', /Cloudflare|解析/]]) {
      const x = m.find((v) => v.id === id); must(x, '插件市场里没有 ' + id); await api(`/api/admin/plugins/${id}/approve`, { grants: x.grants, pending: true }, 'PUT'); const r = await api('/api/admin/packages/install', { bundled: id }); must(/"action":/.test(r), '装不上：' + r.slice(0, 200));
      const st = () => p.evaluate((i) => fetch('/api/admin/plugins/').then((q) => q.json()).then((j) => j.data.find((v) => v.id === i)), id); await until(async () => (await st()).state === 'enabled', 60000, async () => { const v = await st(); return `${id} 没运行起来：${v.state} ${v.message || v.error || ''}`; });
      await go(`${BASE}/admin/plugins/${id}/pages/main`); const f = p.frameLocator('iframe[data-plugin-frame]').locator('body'), read = async () => (await f.innerText({ timeout: 2000 })).replace(/\s+/g, ' ');
      const t = await until(async () => { const v = await read(); return re.test(v) && v; }, 25000, async () => `${id} 的页面内容不对：` + (await read().catch((e) => e.message)).slice(0, 300)); const h = await until(async () => { const v = Math.round((await p.locator('iframe[data-plugin-frame]').boundingBox()).height); return v > 120 && v; }, 10000, `${id} 的页面没有撑开，一直是 120 像素高`); out.push(`${t.slice(0, 50)}（高 ${h}）`);
    }
    return out.join('；');
  });

  console.log('== http 域名（不是 https，浏览器会关掉一些功能）');
  const h = await context(b, { ...view, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' }), keep = p;
  await login(h, HTTP); if (await p.evaluate(() => isSecureContext)) console.log('FOUND [脚本] 这个地址算安全环境，测不出问题');
  await step('复制：登录页的命令', () => copy(p.locator('button[aria-label^="复制"]:visible').first(), /^nlx reset-password$/));
  await enter(); await step('复制：网络质量的节点链接', () => nq(HTTP));
  if (!MOBILE && fs.existsSync(D + '/ip-sid')) await step('终端运行单条命令', async () => { // func-env.sh 配好了 SSH 才测
    await go(`${HTTP}/stats/${SID}/#terminal`); await sleep(3000); await p.locator('input[aria-label="单条命令"]').fill('echo nlx-$((40+2))'); await p.locator('.terminal-oneshot button[type=submit]').click();
    const r = await until(async () => { const t = await text(); return t.match(/.{0,20}(未收到执行结果|执行命令失败|is not a function).{0,60}/)?.[0] || ((await p.locator('.xterm-rows').first().innerText().catch(() => '')).includes('nlx-42') && 'ok'); }, 40000, async () => '等不到结果：' + (await text()).slice(0, 400)); must(r === 'ok', r); return '终端里看到了结果';
  });
  if (p !== keep) { await p.close(); p = keep; }

  console.log('== 面板重启');
  await step('面板停掉再起来，页面自己接上', async () => {
    const q = await c.newPage(); watch(q); await go(BASE + '/'); await q.goto(`${BASE}/stats/${SID}/#status`); await until(async () => p.frames_ > 0 && q.frames_ > 0, 20000, '没有实时数据');
    execSync('pkill -x nodelux-panel || true'); await sleep(25000);
    spawn(BIN + '/nodelux-panel', ['serve', '--listen', ':18140', '--data', D + '/data'], { detached: true, stdio: ['ignore', fs.openSync(D + '/panel.log', 'a'), fs.openSync(D + '/panel.log', 'a')] }).unref();
    const n = [p.frames_, q.frames_], t0 = Date.now(); await until(async () => p.frames_ > n[0] + 1 && q.frames_ > n[1] + 1, 90000, () => `起来 90 秒了还没接上：首页 ${p.frames_ - n[0]} 帧，节点页 ${q.frames_ - n[1]} 帧`); errs = []; await q.close(); return `起来后 ${Math.round((Date.now() - t0) / 1000)} 秒接上`;
  });
  await b.close(); console.log(`结果：${ok + bad} 项，${bad} 项用不了`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
