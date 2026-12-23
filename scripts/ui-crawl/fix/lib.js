// 修过的 BUG 在真浏览器里再走一遍（ui-crawl.yml 的 modes=fix）：这里是公用部分，同目录每个 .js 是一组，各用一个新面板。
// 同名的 .sh 有的话先跑（准备环境）。写法：
//   require('./lib')(async (t) => { const p = await t.open(); await t.step('名字', async () => { … t.must(条件, '不对的地方'); }); });
const { launch, context } = require('../browser'), fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE, PASS, BIN] = process.argv, D = '/tmp/nlx-ui';
module.exports = async (main) => {
  const b = await launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let ok = 0, bad = 0, errs = [], skip = [];
  const t = { BASE, PASS, BIN, D, b, SID: JSON.parse(fs.readFileSync(D + '/agent.json', 'utf8')).sid };
  // 开一个独立的窗口（各有各的登录）。guest 不登录；mobile 手机宽度；其余参数照传给 Playwright
  t.open = async ({ guest, mobile, ...o } = {}) => {
    const c = await context(b, { viewport: { width: 1440, height: 1000 }, ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}), locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['clipboard-read', 'clipboard-write'], ...o });
    const p = await c.newPage(); p.setDefaultTimeout(12000);
    p.on('pageerror', (e) => errs.push('页面报错 ' + e.message));
    p.on('response', async (r) => { if (r.url().startsWith(BASE) && r.status() >= 400) errs.push(`${r.status()} ${r.request().method()} ${r.url().slice(BASE.length)} ${(await r.text().catch(() => '')).slice(0, 200)}`); });
    if (!guest) await t.login(p);
    return p;
  };
  t.login = async (p, pass = PASS) => { await p.goto(BASE + '/login'); await p.fill('input[type=password]', pass); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForLoadState('load'); };
  t.must = (c, m) => { if (!c) throw new Error(m); };
  t.text = (p) => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  t.until = async (p, re, ms = 15000) => { const t0 = Date.now(); let s = ''; while (Date.now() - t0 < ms) { s = await t.text(p).catch(() => ''); const m = s.match(re); if (m) return m; await p.waitForTimeout(300); } throw new Error(`等不到 ${re}；页面：${s.slice(0, 700)}`); };
  t.btn = (root, re) => root.locator('button:visible,a:visible,[role=menuitem]:visible,[role=menuitemradio]:visible,[role=tab]:visible').filter({ hasText: new RegExp(re.source.replace(/^\^/, '^\\s*').replace(/\$$/, '\\s*$'), re.flags) }).first();
  // 弹出「重新验证身份」时把密码填进去；没弹就什么都不做
  t.reauth = async (p, ms = 4000) => { const i = p.locator('[role=dialog]:visible input[type=password]').first(); try { await i.waitFor({ timeout: ms }); } catch { return false; } await i.fill(PASS); await i.press('Enter'); await i.waitFor({ state: 'hidden' }).catch(() => {}); return true; };
  // 用这个窗口的登录直接调后台接口；要求重新验证身份时自动验证再试一次
  t.api = async (p, path, body, method = body === undefined ? 'GET' : 'POST') => {
    const q = p.context().request, csrf = ((await (await q.get(BASE + '/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/) || [])[1];
    const go = async (u, m, d) => { const r = await q.fetch(BASE + u, { method: m, headers: { 'X-CSRF-Token': csrf || '' }, ...(d === undefined ? {} : { data: d }) }), s = await r.text(); try { return JSON.parse(s); } catch { return { status: r.status(), text: s }; } };
    let r = await go(path, method, body);
    if (r.errorCode === 'REAUTH_REQUIRED') { await go('/api/admin/v1/auth/reauth', 'POST', { secret: PASS }); r = await go(path, method, body); }
    return r;
  };
  t.db = (sql) => execFileSync('sqlite3', ['-readonly', '-json', D + '/data/nodelux.db', sql], { encoding: 'utf8' }).trim().replace(/^$/, '[]');
  t.rows = (sql) => JSON.parse(t.db(sql));
  t.expect = (...re) => { skip = re; }; // 这一步里本来就该出现的报错，写在步骤开头
  // 每 300 毫秒查一次，直到 fn 给出真值；到时间还没有就报 msg（可以是函数，到时候再算）
  t.wait = async (fn, msg, ms = 15000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(typeof msg === 'function' ? await msg() : msg); await new Promise((r) => setTimeout(r, 300)); } };
  // 假装这个标签页切到后台 / 切回来（自动化浏览器里的页面永远算在前台）
  t.hide = (p, on) => p.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, on);
  t.step = async (name, fn) => {
    errs = []; skip = [];
    try { const d = await fn(); const e = errs.filter((x) => !skip.some((r) => r.test(x))); if (e.length) throw new Error('出现报错：' + e.join('；')); ok++; console.log(`  对 ${name}${d ? '：' + String(d).slice(0, 240) : ''}`); }
    catch (e) { bad++; const m = String(e.message || e); console.log(`FOUND [没修好] ${name} | ${m.split('\nCall log')[0].slice(0, 1100)}${m.includes('Call log') ? ' ……' + m.trim().split('\n').slice(-4).map((x) => x.trim()).join('；').slice(0, 500) : ''}`); }
  };
  try { await main(t); } catch (e) { bad++; console.log('FOUND [脚本] ' + (e.stack || e)); }
  console.log(`结果：通过 ${ok}，失败 ${bad}`); await b.close().catch(() => {}); process.exit(0);
};
