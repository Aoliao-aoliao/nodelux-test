// 修过的毛病逐个再试一遍。同一套步骤也在修之前的面板上跑一次（OLD=1）做对照：新版必须全对；旧版要能看出毛病，看不出来说明这一项在这种浏览器里测不出东西。
// 用法：node fixes.js <面板地址> <密码>；BROWSER 见 ui-crawl/browser.js；ONLY 只跑名字里带这几个字的
const pw = require('playwright-core'), fs = require('fs'), { NAME, PHONE } = require('../../ui-crawl/browser');
const [,, BASE, PW] = process.argv, OLD = !!process.env.OLD, ONLY = process.env.ONLY || '', OUT = process.env.OUT || '.', D = '/tmp/nlx-ui';
const SID = JSON.parse(fs.readFileSync(D + '/agent.json', 'utf8')).sid, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), must = (c, m) => { if (!c) throw new Error(m); };
const cookies = fs.readFileSync(D + '/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => ({ name: x[5], value: x[6], domain: '127.0.0.1', path: '/' }));
const until = async (f, ms, m) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await f().catch(() => 0); if (v) return v; await sleep(200); } throw new Error(m); };
const text = (p) => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')), bj = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
let b, ok = 0, bad = 0, up; const proxy = () => up ||= require('./hook-proxy').open(BASE, 18150, { slow: (u) => /\/GeoMap-[^/]*\.js/.test(u) ? 25000 : /^\/admin\/?$/.test(u) ? 5000 : 0 });
const open = async (u, { phone = false, init, wait = 2500 } = {}) => {
  const c = await b.newContext({ locale: 'zh-CN', timezoneId: 'America/Chicago', acceptDownloads: true, ...(phone ? { viewport: { width: 393, height: 760 }, hasTouch: true, ...(NAME === 'firefox' ? {} : { isMobile: true, userAgent: PHONE.userAgent }) } : { viewport: { width: 1440, height: 1000 } }) });
  await c.addCookies(cookies); if (init) await c.addInitScript(init); const p = await c.newPage(); p.setDefaultTimeout(20000); if (u) { await p.goto(BASE + u, { waitUntil: 'load' }); await sleep(wait); } return p;
};
const step = async (name, fn) => {
  if (ONLY && !name.includes(ONLY)) return; let p = null;
  try { const d = await fn((x) => (p = x)); ok++; console.log(OLD ? `  旧版没看出毛病 ${name}${d ? '：' + d : ''}` : `  对 ${name}${d ? '：' + d : ''}`); }
  catch (e) { bad++; const m = e.message.replace(/\x1b\[\d+m/g, '').replace(/\s+/g, ' ').slice(0, 400); console.log(OLD ? `  旧版有毛病 ${name}：${m}` : `FOUND [又坏了] ${NAME} ${name} | ${m}`); }
  if (p) { await p.screenshot({ path: `${OUT}/${OLD ? '旧版_' : ''}${name.replace(/[^\p{L}\p{N}]+/gu, '_')}.png` }).catch(() => {}); await p.context().close().catch(() => {}); }
};
(async () => {
  // 打开浏览器自带的弹窗拦截（自动化默认是关的）
  b = await pw[NAME].launch(NAME === 'chromium' ? { executablePath: process.env.CHROME, ignoreDefaultArgs: ['--disable-popup-blocking'], args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } : NAME === 'firefox' ? { firefoxUserPrefs: { 'dom.disable_open_during_load': true } } : {});
  console.log(`${NAME} ${b.version()}${OLD ? '，修之前的面板' : ''}`);
  { const p = await open('/admin/servers'); const r = await p.evaluate(async (pass) => { const k = (await (await fetch('/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/)[1], post = async (u, d) => (await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': k }, body: JSON.stringify(d) })).text(); await post('/api/admin/v1/auth/reauth', { secret: pass }); return post('/api/admin/github/config', { clientId: 'Iv1.abcdef123456', clientSecret: 'gh-secret-0123456789abcdef' }); }, PW); // 先重新验证身份，才让改登录方式
    if (!/"success":true/.test(r)) console.log('FOUND [脚本] GitHub 登录没配上：' + r.slice(0, 200)); await p.context().close(); }

  const github = async (keep, init) => {
    const p = keep(await open('', { init })); await p.context().route(/^https:\/\/github\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: '<title>GitHub</title>ok' }));
    await p.route(/\/github\/login(\?|$)/, async (r) => { await sleep(7000); await r.continue().catch(() => {}); }); // 网络慢的时候，点完很久才拿到地址
    await p.goto(BASE + '/admin/security-settings#github', { waitUntil: 'load' }); const t = p.locator('button:visible').filter({ hasText: /^\s*测试登录\s*$/ }); await until(() => t.isEnabled(), 20000, '「测试登录」按钮一直是灰的'); await t.hover({ timeout: 90000 }); await sleep(800); // 盒子忙的时候设置窗口滑得很慢，等它停稳
    const w = p.waitForEvent('popup', { timeout: 15000 }).catch(() => null); await t.click(); return [p, init ? null : await w]; // 弹窗被拦的那项不等窗口，提示几秒就没了
  };
  await step('测试 GitHub 登录：网络慢时窗口也能弹出来', async (keep) => { const [p, w] = await github(keep); const t = await text(p); must(w, `窗口没弹出来，页面却${/已打开 GitHub 授权窗口/.test(t) ? '提示「已打开 GitHub 授权窗口」' : '没有提示'}`); await until(async () => /^https:\/\/github\.com\/login\/oauth/.test(w.url()), 15000, '窗口停在 ' + w.url()); return '窗口打开了 github.com'; });
  await step('测试 GitHub 登录：弹窗被拦时有提示', async (keep) => { const [p] = await github(keep, () => { window.open = () => null; }); await until(async () => /拦截了弹出的窗口/.test(await text(p)), 15000, '弹窗被拦了，页面提示的是「' + ((await text(p)).match(/已打开 GitHub 授权窗口/) || ['什么都没有'])[0] + '」'); return '提示「浏览器拦截了弹出的窗口」'; });
  await step('打开人机验证设置时不闪「加载失败」', async (keep) => {
    const p = keep(await open('', { init: () => { window.__flash = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) { const t = (n.textContent || '').match(/.{0,12}加载失败/); if (t) window.__flash.push(t[0]); } }).observe(document, { childList: true, subtree: true }); } }));
    await p.route('**/api/admin/security/captcha-settings', async (r) => { await sleep(1500); await r.continue().catch(() => {}); }); await p.goto(BASE + '/admin/security-settings#captcha', { waitUntil: 'load' });
    await until(() => p.locator('[role=dialog]:visible,dialog[open]').filter({ hasText: '启用登录人机验证' }).count(), 25000, '设置没打开'); const f = await p.evaluate(() => window.__flash); must(!f.length, '闪过「' + [...new Set(f)].join('」「') + '」'); return '读取的时候显示占位条';
  });
  await step('人机验证的脚本头两次没下到，不用刷新页面也能出来', async (keep) => { // 面板没开人机验证，登录页拿到的设置在半路改成开着
    const p = keep(await open('')), cap = { enabled: true, provider: 'cap', endpoint: '/api/captcha/cap/', scriptSrc: '/vendor/cap/cap.min.js', wasmUrl: '/vendor/cap/cap_wasm_bg.wasm', pakoUrl: '/vendor/cap/pako_inflate.min.js' }; let n = 0, set = false;
    await p.context().clearCookies(); await p.route(/\/vendor\/cap\/cap\.min\.js/, (r) => (n++ < 2 ? r.abort() : r.continue()));
    await p.route((u) => u.pathname === '/login', async (r) => { if (r.request().resourceType() !== 'document') return r.continue(); const res = await r.fetch(), was = await res.text(), body = was.replace('"captcha":{"enabled":false}', '"captcha":' + JSON.stringify(cap)); set = body !== was; await r.fulfill({ response: res, body }); });
    await p.goto(BASE + '/login', { waitUntil: 'load' }); must(set, '登录页里没找到人机验证的设置，这一项测不了');
    const got = await until(() => p.evaluate(() => !!customElements.get('cap-widget') && !!document.querySelector('cap-widget')), 20000, '').catch(() => 0);
    must(got, `验证组件一直没出来：脚本要了 ${n} 次，页面提示「${((await text(p)).match(/人机验证[^。]{0,30}/) || ['没有提示'])[0]}」`); return `要到第 ${n} 次才下到，组件自己出来了`;
  });
  await step('人机验证还在重试加载的那几秒里点「登录」，照样交给面板，不会被拦下', async (keep) => { // 脚本一直下不到：头一次失败后、还没提示之前就点登录
    const p = keep(await open('')), cap = { enabled: true, provider: 'cap', endpoint: '/api/captcha/cap/', scriptSrc: '/vendor/cap/cap.min.js', wasmUrl: '/vendor/cap/cap_wasm_bg.wasm', pakoUrl: '/vendor/cap/pako_inflate.min.js' }; let set = false, posted = 0;
    await p.context().clearCookies(); await p.route(/\/vendor\/cap\/cap\.min\.js/, (r) => r.abort());
    await p.route((u) => u.pathname === '/login', async (r) => { if (r.request().resourceType() !== 'document') return r.continue(); const res = await r.fetch(), was = await res.text(), body = was.replace('"captcha":{"enabled":false}', '"captcha":' + JSON.stringify(cap)); set = body !== was; await r.fulfill({ response: res, body }); });
    p.on('request', (q) => { if (q.method() === 'POST' && new URL(q.url()).pathname === '/login') posted++; });
    await p.goto(BASE + '/login', { waitUntil: 'load' }); must(set, '登录页里没找到人机验证的设置，这一项测不了'); await p.waitForTimeout(800);
    const pw = p.getByRole('button', { name: /^使用密码登录$/ }); if (await pw.count()) await pw.first().click();
    await p.fill('#password', 'not-the-password-1'); await p.locator('form button[type=submit]:visible').first().click();
    const sent = await until(async () => posted, 4000, '').catch(() => 0);
    must(sent, `点了登录没有交给面板，页面提示「${((await text(p)).match(/(请先完成人机验证|人机验证[^。]{0,30})/) || ['没有提示'])[0]}」`); return '还在重试加载时点登录，请求照样发给了面板';
  });
  await step('探针没说是哪一类的「其他挂载」不显示 undefined', async (keep) => { // 真探针这一项是空的：把页面收到的数据在半路加上一条
    const p = keep(await open(`/stats/${SID}/`, { wait: 5000, init: () => {
      const add = (o, d = 0) => { if (!o || typeof o !== 'object' || d > 8) return o; if (Array.isArray(o.disksDisplay)) o.disksOther = [{ mount: '/mnt/x', used: 1048576, total: 2097152 }]; for (const k in o) add(o[k], d + 1); return o; };
      const parse = JSON.parse; JSON.parse = function (...a) { return add(parse.apply(this, a)); }; const json = Response.prototype.json; Response.prototype.json = function () { return json.call(this).then((v) => add(v)); };
    } }));
    const t = await until(async () => ((await text(p)).match(/其他挂载 ?1.{0,20}/) || [])[0], 20000, '详情页里没出现「其他挂载」，这一项测不了'); must(!/undefined/.test(t), `页面写着「${t}」`); must(/其他 1/.test(t), `没写成「其他 1」：「${t}」`); return t;
  });
  await step('手机上系统设置顶部的卡片', async (keep) => {
    const p = keep(await open('/admin/settings', { phone: true })); const r = await p.evaluate(() => { let n = 0; const out = []; for (const e of document.querySelectorAll('.admin-settings-strip *')) { const t = e.children.length ? '' : e.innerText.trim(); if (t.length < 3 || !e.getClientRects().length) continue; n++; const g = document.createRange(); g.selectNodeContents(e); const l = new Set([...g.getClientRects()].map((x) => Math.round(x.top))).size; if (l > 2 && t.length / l < 2.5) out.push(`「${t.slice(0, 16)}」折成 ${l} 行`); } return { n, out }; });
    must(r.n > 2, '没找到顶部的卡片'); must(!r.out.length, r.out.join('、')); return `${r.n} 段字都没有挤成一字一行`;
  });
  await step('手机上弹窗的关闭按钮和标题在同一行', async (keep) => {
    const p = keep(await open(`/stats/${SID}/#terminal`, { phone: true, wait: 3500 })); const q = p.locator('[role=dialog]:visible,dialog[open]').filter({ hasText: 'SSH 连接设置' }).first(); if (!(await q.count())) await p.locator('button[aria-label="连接设置"]:visible,button:visible').filter({ hasText: /连接设置|SSH/ }).or(p.locator('button[aria-label="连接设置"]:visible')).first().click(); await q.waitFor(); await sleep(1500);
    const r = await q.evaluate((d) => { const h = d.querySelector('h2').getBoundingClientRect(), x = d.querySelector('button[aria-label="关闭"]').getBoundingClientRect(), o = d.getBoundingClientRect(); return { 标题上下: [h.top, h.bottom].map(Math.round), 按钮上: Math.round(x.top), 按钮离右边: Math.round(o.right - x.right) }; }); must(r.按钮上 < r.标题上下[1] && r.按钮离右边 < 40, '按钮掉到标题下面了 ' + JSON.stringify(r)); return JSON.stringify(r);
  });
  const orbit = async (keep, init) => { const p = keep(await open('/theme/orbit', { init, wait: 6000 })); return p.locator('[data-orbit-action="fullscreen"]:visible').count(); };
  await step('不能全屏的浏览器（iPhone）里，大屏没有全屏按钮', async (keep) => { must(!(await orbit(keep, () => { Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }); delete Element.prototype.requestFullscreen; })), '按钮还在，点了没反应'); return '没有按钮'; });
  if (!OLD) await step('能全屏的浏览器里，大屏的全屏按钮还在', async (keep) => { must(await orbit(keep), '按钮没了'); return '有按钮'; });
  await step('导出审计日志：文件名和时间是北京时间', async (keep) => {
    const p = keep(await open('/admin/audit')), top = await p.evaluate(() => fetch('/api/admin/audit/export?format=json').then((r) => r.json()).then((j) => j[0])), w = p.waitForEvent('download', { timeout: 20000 }); w.catch(() => {}); let x = p.locator('button:visible').filter({ hasText: /导出 CSV/ }); if (!(await x.count())) { await p.locator('button:visible').filter({ hasText: /导出/ }).first().click(); await sleep(500); x = p.locator('button:visible,[role=menuitem]:visible').filter({ hasText: /CSV/ }); } await x.first().click();
    const d = await w, f = await d.failure(); must(!f, '下载失败：' + f); const n = d.suggestedFilename(), s = fs.readFileSync(await d.path(), 'utf8').replace(/^\uFEFF/, '').split('\n'), m = n.match(/(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/); must(m, '文件名是 ' + n); const now = bj(Date.now()), at = `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;
    must(Math.abs(Date.parse(at + 'Z') - Date.parse(now + 'Z')) < 180e3, `现在北京时间 ${now}，文件名写的是 ${at}`); must(/北京时间/.test(s[0]), '表头没写是北京时间：' + s[0]); must(top && s.some((l) => l.startsWith(bj(top.timestamp) + ',' + top.event_type)), `应该有一条 ${top && bj(top.timestamp) + ' ' + top.event_type}，表里最前面是 ${s.slice(1, 3).map((l) => l.slice(0, 40))}`); return `${n}，${s[0].slice(0, 12)}，第一条 ${s[1].slice(0, 19)}`;
  });
  await step('读不了画布时终端照样能打开', async (keep) => { // 真 Safari 忙不过来时，从画布上读颜色会报这个错
    const p = keep(await open(`/stats/${SID}/#terminal`, { init: () => { CanvasRenderingContext2D.prototype.getImageData = () => { throw new DOMException('The object is in an invalid state.', 'InvalidStateError'); }; }, wait: 1000 }));
    const t = await until(async () => ((await text(p)).match(/终端暂时无法显示|需要 SSH 配置|SSH 连接设置/) || [])[0], 25000, '终端一直没出来'); must(!/暂时/.test(t), '页面写着「终端暂时无法显示，刷新页面重试」'); return '终端出来了：' + t;
  });
  if (!OLD) await step('终端的底色和字色跟页面一致', async (keep) => {
    const out = []; for (const dark of [true, false]) {
      const p = keep(await open(`/stats/${SID}/#terminal`, { init: { content: `localStorage.setItem('theme_mode', '${dark ? 'dark' : 'light'}')` }, wait: 4000 })); await p.locator('.xterm-viewport').first().waitFor({ state: 'attached' }); await sleep(800);
      const r = await p.evaluate(() => { const h = document.querySelector('.terminal-xterm'), V = getComputedStyle(h), c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d', { willReadFrequently: true }), on = (s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, 1, 1); x.fillStyle = s; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); }; const q = [V.backgroundColor, getComputedStyle(h.querySelector('.xterm-viewport')).backgroundColor, V.color, getComputedStyle(h.querySelector('.xterm-rows')).color]; return { q, v: q.map(on) }; });
      const far = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 3); must(!far(r.v[0], r.v[1]) && !far(r.v[2], r.v[3]), `${dark ? '夜间' : '日间'}对不上：页面底色 ${r.q[0]} 终端 ${r.q[1]}，页面字色 ${r.q[2]} 终端 ${r.q[3]}`); out.push(`${dark ? '夜间' : '日间'} ${r.q[1]} / ${r.q[3]}`);
    } return out.join('；');
  });
  await step('下载前先问「允许下载吗」，慢 3 秒再点允许也能下到', async (keep) => {
    // Safari 会先问一句，点了允许才去读文件；自动化里不弹这个框，所以直接看 3 秒后那个地址还读不读得到
    const p = keep(await open('/admin/audit', { init: () => { const f = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => (window.__blob = f(b)); } })), w = p.waitForEvent('download', { timeout: 20000 }); w.catch(() => {});
    await p.locator('button:visible').filter({ hasText: /导出 CSV/ }).first().click(); await w; await sleep(3000); const w2 = p.waitForEvent('download', { timeout: 8000 }).catch(() => null); await p.evaluate(() => { const a = document.createElement('a'); a.href = window.__blob; a.download = 'again.csv'; document.body.append(a); a.click(); a.remove(); }); const d = await w2, f = d ? await d.failure() : '没有下载'; must(!f, '3 秒后再读，文件已经没了：' + f); return `3 秒后还读得到，${fs.statSync(await d.path()).size} 字节`;
  });
  await step('首页还没加载完就点「后台」，不会又被拉回首页', async (keep) => { // 走一层转发：地图的脚本一直下不完，后台也要 5 秒才打开
    await proxy(); const p = keep(await open('')); await p.goto('http://127.0.0.1:18150/', { waitUntil: 'commit' }); const a = p.locator('a[href="/admin"]:visible').first(); await a.waitFor(); await sleep(2000); const seen = []; p.on('framenavigated', (f) => f === p.mainFrame() && seen.push(new URL(f.url()).pathname)); await a.click(); await sleep(14000);
    const at = new URL(p.url()).pathname; must(at.startsWith('/admin'), `点了「后台」，14 秒后却停在 ${at}（中间到过 ${seen.join('、') || '哪也没去'}）`); return `到了 ${at}`;
  });
  await step('插件自己的页面，直接打开网址、刷新都能用', async (keep) => {
    const p = keep(await open('/admin/servers')), id = 'nodelux-weekly-report'; await p.evaluate(async (id) => {
      const k = (await (await fetch('/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/)[1], send = (method, u, d) => fetch(u, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': k }, body: JSON.stringify(d) }), m = (await (await fetch('/api/admin/packages/market')).json()).data.packages.find((x) => x.id === id);
      await send('PUT', `/api/admin/plugins/${id}/approve`, { grants: m.grants, pending: true }); await send('POST', '/api/admin/packages/install', { bundled: id });
    }, id); await sleep(4000);
    for (const how of ['直接打开网址', '刷新']) { if (how === '刷新') await p.reload({ waitUntil: 'load' }); else await p.goto(`${BASE}/admin/plugins/${id}/pages/main`, { waitUntil: 'load' }); const t = await until(async () => ((await text(p)).match(/后台页面暂时无法显示|返回插件/) || [])[0], 25000, how + '后一直是空的'); must(t === '返回插件', `${how}后页面写着「后台页面暂时无法显示，刷新页面重试」`); } return '两种都正常';
  });
  await step('打开带节点的网络质量链接，不冒出按钮的提示', async (keep) => { // 面板滑上来的时候焦点落在「下一台」上，提示会停在滑动前的位置，盖住图表
    const p = keep(await open(`/network-quality?node=${SID}`, { phone: true, wait: 4000 })), tips = () => p.evaluate(() => [...document.querySelectorAll('.ds-tooltip')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map((e) => e.innerText.trim())); await p.locator('[role=dialog] button[aria-label="复制链接"]:visible,dialog[open] button[aria-label="复制链接"]:visible').first().waitFor();
    const a = await tips(); must(!a.length, '冒出了「' + a.join('」「') + '」'); if (OLD) return; await p.keyboard.press('Tab'); await until(async () => (await tips()).length, 5000, '按 Tab 挪到下一个按钮，没有提示'); return `打开时没有，按 Tab 挪过去有「${(await tips())[0]}」`;
  });
  // 下面几项不是修过的毛病，是弄清楚「看着像毛病」的情形是怎么来的
  if (!OLD) await step('商家的推广地址连改 20 次都存得下来', async (keep) => {
    const p = keep(await open('/admin/merchants')), read = () => p.evaluate(() => fetch('/api/admin/v1/merchants').then((r) => r.json()).then((j) => [j.merchants, (j.data || {}).merchants, (j.message || {}).merchants].find(Array.isArray)[0])), m = await read(); must(m, '没有商家'); const ms = [];
    for (let i = 1; i <= 20; i++) {
      const v = `https://example.com/?aff=1/${i}`; await p.locator('button:visible').filter({ hasText: /^\s*编辑\s*$/ }).first().click(); const f = p.locator('#mch-aff-url-input'); await f.waitFor(); await f.fill(v); const t0 = Date.now(), w = p.waitForResponse((r) => /merchants\/\d+\/edit/.test(r.url()), { timeout: 20000 });
      await p.locator('[role=dialog] button:visible,dialog[open] button:visible').filter({ hasText: /^\s*保存\s*$/ }).last().evaluate((e) => e.click()); await w; ms.push(Date.now() - t0); await f.waitFor({ state: 'detached' }); const n = await read(); must(n.aff_url === v, `第 ${i} 次：填的 ${v}，存的 ${n.aff_url}`);
    } return `最快 ${Math.min(...ms)} 毫秒、最慢 ${Math.max(...ms)} 毫秒存好`;
  });
  if (!OLD) await step('终端的脚本没下载下来时', async (keep) => {
    const p = keep(await open('')); let cut = true; await p.route(/\/TerminalPanel-[^/]*\.js/, (r) => cut ? r.abort() : r.continue()); await p.goto(`${BASE}/stats/${SID}/#terminal`, { waitUntil: 'load' }); await until(async () => /终端暂时无法显示/.test(await text(p)), 20000, '没有提示：' + (await text(p)).slice(0, 200)); cut = false; await p.getByText('刷新页面重试').first().click(); await until(async () => /SSH/.test(await text(p)) && !/暂时无法显示/.test(await text(p)), 25000, '点了刷新还是不行'); return '提示「终端暂时无法显示」，点「刷新页面重试」就好了';
  });
  if (!OLD) await step('手机上底部弹窗滑到位', async (keep) => {
    const p = keep(await open('/admin/groups', { phone: true })); await p.locator('button:visible').filter({ hasText: '新增分组' }).first().click(); const t0 = Date.now(), log = []; await until(async () => { const r = await p.evaluate(() => { const q = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter((x) => x.getClientRects().length).pop(); if (!q) return null; const r = q.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight]; }); if (r && String(r) !== String(log.length && log[log.length - 1].slice(1))) log.push([((Date.now() - t0) / 1000).toFixed(1) + ' 秒', ...r]); return r && r[0] >= 0 && r[1] <= r[2] + 2; }, 40000, '40 秒了还在屏幕外：' + JSON.stringify(log.slice(-3))).catch((e) => { throw new Error(e.message + JSON.stringify(log.slice(-3))); }); return `${log[0].join(' ')} → ${log[log.length - 1].join(' ')}（上、下、屏幕高）`;
  });
  await b.close(); console.log(OLD ? `结果：旧版 ${ok + bad} 项里看出 ${bad} 处毛病` : `结果：${ok + bad} 项，${bad} 项不对`); process.exit(0); // 转发小程序还开着，不主动退出会一直等到超时
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
