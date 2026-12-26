// 登录页：GitHub 登录回到原来要去的页面；两步验证停在哪种方式，在 Telegram 里点「是我」都能进；等确认时「验证」和通行密钥照样能点；
// 每种验证方式只列一次；人机验证 + 两步验证，取消后能重新登录。
const http = require('http'), net = require('net'), crypto = require('crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const body = (q) => new Promise((ok) => { let s = ''; q.on('data', (d) => { s += d; }).on('end', () => ok(s)); });

// 假 Telegram：sent 是面板发出去的消息，click 模拟点消息下面的按钮
const tg = { sent: [], ups: [], id: 100, click(data) { this.ups.push({ update_id: ++this.id, callback_query: { id: 'cb' + this.id, data, from: { id: 10001 }, message: { message_id: 1, text: '确认消息', chat: { id: 10001 } } } }); } };
http.createServer(async (q, w) => {
  const b = JSON.parse((await body(q)) || '{}'), m = q.url.split('/').pop(), out = (result) => { w.setHeader('Content-Type', 'application/json'); w.end(JSON.stringify({ ok: true, result })); };
  if (m === 'sendMessage') { const kb = JSON.stringify(b.reply_markup || {}); tg.sent.push({ code: (b.text.match(/验证码：?(\d{6})/) || [])[1], yes: (kb.match(/nlx2fa:ok:[0-9a-f]+/) || [])[0], no: (kb.match(/nlx2fa:no:[0-9a-f]+/) || [])[0] }); return out({ message_id: tg.sent.length }); }
  if (m !== 'getUpdates') return out(true);
  if (b.offset === -1) return out(tg.ups.slice(-1));
  for (const end = Date.now() + Math.min(b.timeout || 0, 3) * 1000; ;) { const r = tg.ups.filter((u) => u.update_id >= (b.offset || 0)); if (r.length || Date.now() >= end) return out(r); await sleep(100); }
}).listen(18125, '127.0.0.1');

// 假 GitHub：授权页上点「同意」就带着授权码回面板，账号固定是 alice
http.createServer(async (q, w) => {
  const u = new URL(q.url, 'http://x'), json = (c, o) => { w.writeHead(c, { 'Content-Type': 'application/json' }); w.end(JSON.stringify(o)); };
  if (u.pathname === '/login/oauth/authorize') { const to = new URL(u.searchParams.get('redirect_uri')); to.searchParams.set('code', 'c-1001-alice'); to.searchParams.set('state', u.searchParams.get('state')); w.setHeader('Content-Type', 'text/html; charset=utf-8'); return w.end(`<a id="ok" href="${to.href.replace(/&/g, '&amp;')}">同意</a>`); }
  if (u.pathname === '/login/oauth/access_token') { const c = new URLSearchParams(await body(q)).get('code') || ''; return json(200, c.startsWith('c-') ? { access_token: 't-' + c.slice(2), token_type: 'bearer' } : { error: 'bad_verification_code' }); }
  const a = q.headers.authorization || '';
  if (u.pathname === '/user' && a.startsWith('Bearer t-')) { const [, id, login] = a.slice(7).split('-'); return json(200, { id: +id, login }); }
  json(401, { message: 'Bad credentials' });
}).listen(18116, '127.0.0.1');

// 假邮箱：mails 是收到的邮件原文
const mails = [], mailCode = () => mails.map((m) => (Buffer.from(m.split('\n\n').slice(1).join(''), 'base64').toString().match(/验证码：(\d{6})/) || [])[1]).filter(Boolean).at(-1);
net.createServer((c) => {
  let buf = '', data = null; c.write('220 ok\r\n'); c.on('error', () => {});
  c.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
    const l = buf.slice(0, i); buf = buf.slice(i + 2);
    if (data !== null) { if (l === '.') { mails.push(data); data = null; c.write('250 ok\r\n'); } else data += l + '\n'; }
    else if (/^DATA/i.test(l)) { data = ''; c.write('354 go\r\n'); } else if (/^QUIT/i.test(l)) { c.write('221 bye\r\n'); c.end(); } else c.write('250 ok\r\n');
  } });
}).listen(2525, '127.0.0.1');

// 动态码 App 算出来的 6 位数字
const totp = (sec) => {
  const k = Buffer.from([...sec].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map((x) => parseInt(x, 2)));
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = crypto.createHmac('sha1', k).update(c).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
};
// 人机验证组件出的题
const solve = ({ token, challenge: ch }) => {
  const rnd = (seed, n) => { let h = 2166136261, out = ''; for (const c of Buffer.from(seed)) { h ^= c; h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0; } while (out.length < n) { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; out += (h >>> 0).toString(16).padStart(8, '0'); } return out.slice(0, n); };
  return { token, solutions: Array.from({ length: ch.c }, (_, i) => { const salt = rnd(token + (i + 1), ch.s), want = rnd(token + (i + 1) + 'd', ch.d); let n = 0; while (!crypto.createHash('sha256').update(salt + n).digest('hex').startsWith(want)) n++; return n; }) };
};

require('./lib')(async (t) => {
  const a = await t.open(), A2 = '/api/admin/v1/auth/second-factor', good = (r, m) => { t.must(r && (r.success === true || r.status === 1), m + '：' + JSON.stringify(r).slice(0, 300)); return r; };
  const audits = (e) => t.rows(`select count(*) n from audit_logs where event_type='${e}'`)[0].n;
  const signed = async (p) => /"authenticated":true/.test(await (await p.context().request.get(new URL(p.url()).origin + '/me')).text());
  // 离开登录页，并且服务器也认这个登录
  const entered = async (p, what) => { await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000, waitUntil: 'commit' }).catch(async () => { throw new Error(`${what}，20 秒后还停在 ${new URL(p.url()).pathname}：${(await t.text(p)).slice(-260)}`); }); t.must(await signed(p), '离开了登录页，但服务器说没登录'); };
  // 打开登录页输密码，等两步验证的弹窗
  const login = async (p, base = t.BASE) => { await p.goto(base + '/login'); await p.locator('#password').waitFor({ state: 'attached' }); await sleep(1000); /* 有通行密钥时，密码框过一会才收起来 */ const pw = t.btn(p, /^使用密码登录$/); if (await pw.count()) await pw.click(); await p.fill('#password', t.PASS); await p.locator('form button[type=submit]:visible').first().click(); const d = p.getByRole('dialog'); await d.waitFor(); return d; };
  const asked = (n) => t.wait(() => tg.sent.slice(n).filter((m) => m.yes).at(-1), '没有收到 Telegram 确认消息'); // 第 n 条以后的、带「是我」按钮的
  const prefer = async (m) => good(await t.api(a, A2 + '/preferred-method', { preferredMethod: m }, 'PUT'), '设置首选方式');

  // 准备：绑定 GitHub
  good(await t.api(a, '/api/admin/github/config', { clientId: 'Iv1.abcdef123456', clientSecret: 'gh-secret-0123456789abcdef' }), '填 GitHub 应用');
  const st = (await t.api(a, '/api/admin/github/bind/start')).data.authUrl.match(/state=([0-9a-f]+)/)[1];
  await a.context().request.get(`${t.BASE}/github/callback?code=c-1001-alice&state=${st}`);
  t.must((await t.api(a, '/api/admin/github/binding/status')).data?.bound === true, 'GitHub 没绑上');

  await t.step('11 打开后台某一页被要求登录，用 GitHub 登录后回到那一页', async (open) => {
    const p = await open({ guest: true }); await p.goto(t.BASE + '/admin/servers'); t.must(/\/login\?redirect=/.test(p.url()), '没有带上要去的页面：' + p.url());
    const [w] = await Promise.all([p.waitForEvent('popup'), t.btn(p, /^使用 GitHub 登录$/).click()]); await w.locator('#ok').click();
    await entered(p, 'GitHub 授权后'); const at = new URL(p.url()).pathname; t.must(at === '/admin/servers', '登录后到了 ' + at + '，应该是 /admin/servers'); await t.until(p, /香港机/, 40000); await p.context().close();
    const q = await open({ guest: true }); await q.goto(t.BASE + '/login'); const [w2] = await Promise.all([q.waitForEvent('popup'), t.btn(q, /^使用 GitHub 登录$/).click()]); await w2.locator('#ok').click(); await entered(q, '直接打开登录页的，GitHub 授权后');
    return at + '；直接打开登录页的到了 ' + new URL(q.url()).pathname;
  });

  // 准备：动态码、Telegram、邮件三种都开
  const g = good(await t.api(a, '/api/admin/2fa/generate', {}), '生成动态码');
  good(await t.api(a, '/api/admin/2fa/enable', { secret: g.secret, token: totp(g.secret), backupCodes: g.backupCodes }), '开启动态码');
  await t.api(a, '/api/admin/v1/notification/telegram/config', { enabled: true, token: '123456:TEST', chatIds: ['10001'], webhook: false, baseApiUrl: 'http://127.0.0.1:18125' });
  good(await t.api(a, A2 + '/telegram/actions/start-enable', {}), '开启 Telegram'); good(await t.api(a, A2 + '/telegram/actions/confirm-enable', { code: (await asked(0)).code }), '确认 Telegram');
  await t.api(a, '/api/admin/v1/notification/email/config', { enabled: true, host: '127.0.0.1', port: 2525, secure: false, auth_user: '', from_name: '', from_address: 'a@example.com', default_to: ['b@example.com'], default_cc: [], default_bcc: [], rate_limit_per_min: 60 });
  good(await t.api(a, A2 + '/email/actions/start-enable', {}), '开启邮件'); await t.wait(mailCode, '没有收到邮件'); good(await t.api(a, A2 + '/email/actions/confirm-enable', { code: mailCode() }), '确认邮件');
  const codes = good(await t.api(a, A2 + '/backup-codes/actions/regenerate', {}), '生成备用码').backupCodes;

  await t.step('12 「其他验证方式」里每种只列一次', async (open) => {
    await prefer('totp'); const p = await open({ guest: true }), d = await login(p);
    const names = async () => (await d.locator('p').filter({ hasText: '其他验证方式' }).locator('button').allInnerTexts()).map((x) => x.trim()), same = (x, y) => [...x].sort().join() === [...y].sort().join();
    const n = await names(); t.must(same(n, ['Telegram 确认', '邮件验证码', '备用码']), '停在动态码时列出来的是 ' + n.join('、'));
    await t.btn(d, /^备用码$/).click(); const n2 = await names(); t.must(same(n2, ['Telegram 确认', '动态码 App', '邮件验证码']), '停在备用码时列出来的是 ' + n2.join('、'));
    await d.locator('#two-factor-code').fill(codes.pop()); await t.btn(d, /^验证$/).click(); await entered(p, '填了备用码'); return n.join('、');
  });

  await t.step('1 首选动态码时，在 Telegram 点「是我」，登录页自己进去', async (open) => {
    await prefer('totp'); const n = tg.sent.length, c = audits('telegram_login_confirm'), p = await open({ guest: true }), d = await login(p);
    t.must(/6 位动态码/.test(await d.innerText()), '没有停在动态码：' + (await d.innerText()).slice(0, 200)); tg.click((await asked(n)).yes);
    await t.wait(() => audits('telegram_login_confirm') === c + 1, '面板没收到「是我」'); await entered(p, '点了「是我」');
  });
  await t.step('1 首选邮件时，邮件发出以后再点「是我」，登录页自己进去', async (open) => {
    await prefer('email'); const n = tg.sent.length, k = mails.length, p = await open({ guest: true }), d = await login(p); const m = await asked(n); await t.wait(() => mails.length > k, '没有收到邮件');
    await t.wait(async () => /已向通知邮箱发送 6 位验证码/.test(await d.innerText()), async () => '没有停在邮件验证码：' + (await d.innerText()).slice(0, 200)); await sleep(2500); tg.click(m.yes); await entered(p, '点了「是我」');
  });
  await t.step('1 首选动态码时，在 Telegram 点「不是我」，登录页说明被拒绝', async (open) => {
    await prefer('totp'); const n = tg.sent.length, p = await open({ guest: true }), d = await login(p); tg.click((await asked(n)).no);
    await t.until(p, /已在 Telegram 中拒绝本次登录/); await d.waitFor({ state: 'hidden' }); t.must(!(await signed(p)), '拒绝了还是登录了');
  });

  // 查确认结果的请求一直没有回音，这时候点按钮。seen 是页面发出去的请求
  const hang = async (p) => { const held = [], seen = []; await p.route('**/verify-2fa/status', (r) => { held.push(r); }); p.on('request', (q) => seen.push(new URL(q.url()).pathname)); return { polling: () => t.wait(() => held.length, '登录页没有去查确认结果', 40000), sent: (path, name) => t.wait(() => seen.includes(path), `正在查 Telegram 结果时点「${name}」，没有发出任何请求`, 8000) }; };
  await t.step('2 正在查 Telegram 结果时填验证码点「验证」，马上有反应', async (open) => {
    await prefer('telegram'); const p = await open({ guest: true }); const h = await hang(p), n = tg.sent.length, d = await login(p), m = await asked(n); await h.polling();
    await d.locator('#two-factor-code').fill(m.code); await t.btn(d, /^验证$/).click(); await h.sent('/verify-2fa', '验证'); await entered(p, '点了「验证」');
  });
  await t.step('2 正在查 Telegram 结果时点「通行密钥」，也能登录', async (open) => {
    const H = t.BASE.replace('127.0.0.1', 'localhost'), p = await open({ guest: true }), cdp = await p.context().newCDPSession(p); // 通行密钥不能用 IP 地址
    await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    let d = await login(p, H); await t.btn(d, /^备用码$/).click(); await d.locator('#two-factor-code').fill(codes.pop()); await t.btn(d, /^验证$/).click(); await entered(p, '填了备用码');
    await p.goto(H + '/admin/security-settings'); await p.getByText('通行密钥（Passkey）').first().click(); await t.btn(p, /^添加通行密钥$/).click(); await t.reauth(p); await t.until(p, /已添加通行密钥/);
    await p.context().clearCookies(); const h = await hang(p); d = await login(p, H); await h.polling();
    await t.btn(d, /^通行密钥$/).click(); await h.sent('/api/admin/v1/auth/passkey-login/options', '通行密钥'); await entered(p, '用通行密钥验证后');
  });

  // 验证服务的假接口开在 18117（面板启动时指到这里，见 front-login.sh）；浏览器这边一律下载不到验证组件
  await t.step('新 人机验证组件加载不出来、又选了「跳过验证」：面板连得上验证服务时不放行，也连不上才放行', async (open) => {
    t.expect(/\/login/); const T = '/api/admin/security/captcha-', key = { provider: 'turnstile', turnstileSiteKey: '0xSITE', turnstileSecretKey: 'ts-secret' }, srv = http.createServer(async (q, w) => { const f = new URLSearchParams(await body(q)); w.setHeader('Content-Type', 'application/json'); w.end(JSON.stringify(f.get('secret') === 'ts-secret' && f.get('response') === 'good' ? { success: true } : { success: false, 'error-codes': ['invalid-input-response'] })); });
    await new Promise((r) => { srv.listen(18117, '127.0.0.1', r); }); const k = await t.api(a, T + 'test', { ...key, captchaToken: 'good' }), tk = k.enableTicket || k.data?.enableTicket; t.must(tk, '测试没过：' + JSON.stringify(k)); good(await t.api(a, T + 'settings', { enabled: true, ...key, captchaEnableTicket: tk }), '开启人机验证');
    try {
      good(await t.api(a, T + 'settings', { failurePolicy: 'fail-open' }), '改成跳过验证'); const p = await open({ guest: true }), d = p.getByRole('dialog'); await p.route(/challenges\.cloudflare\.com/, (r) => r.abort()); await p.goto(t.BASE + '/login'); await t.until(p, /人机验证没有加载出来/, 20000);
      const pw = t.btn(p, /^使用密码登录$/); if (await pw.count()) await pw.click(); await p.fill('#password', t.PASS); const go = p.locator('form button[type=submit]:visible').first(), sent = () => p.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/login', { timeout: 20000 }).catch(() => { throw new Error('点了登录没有交给面板，一直进不去'); });
      let r = sent(); await go.click(); await r; await p.waitForTimeout(1500); t.must(!(await d.count()) && new URL(p.url()).pathname === '/login', '面板连得上验证服务，没做验证却放行了');
      await new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); }); r = sent(); await go.click(); await r; await d.waitFor({ timeout: 20000 }).catch(async () => { throw new Error('面板也连不上验证服务了，还是进不去：' + (await t.text(p)).slice(-260)); });
    } finally { srv.close(() => {}); good(await t.api(a, T + 'settings', { enabled: false }), '关掉人机验证'); }
  });

  // 放最后：开了人机验证，后面的登录都要先过它
  await t.step('10 人机验证 + 两步验证：取消后重新登录不会说验证已过期', async (open) => {
    const T = '/api/admin/security/captcha-', q = { capChallengeCount: 5, capChallengeDifficulty: 2 }, c = await t.api(a, T + 'cap-test/challenge', q), v = await t.api(a, T + 'cap-test/redeem', solve(c)); t.must(v.token, '解题没过：' + JSON.stringify(v));
    const k = await t.api(a, T + 'test', { provider: 'cap', captchaToken: v.token }), tk = k.enableTicket || k.data?.enableTicket; t.must(tk, '测试没过：' + JSON.stringify(k)); good(await t.api(a, T + 'settings', { enabled: true, provider: 'cap', ...q, captchaEnableTicket: tk }), '开启人机验证');
    const p = await open({ guest: true }), passed = () => p.evaluate(() => !!document.querySelector('cap-widget')?.tokenValue), box = p.locator('cap-widget .captcha-trigger:not([disabled])'), human = async () => { await box.click(); await t.wait(passed, '人机验证没有通过', 40000); };
    await p.goto(t.BASE + '/login'); await box.waitFor(); await p.fill('#password', t.PASS); await human(); const go = p.locator('form button[type=submit]:visible').first(), d = p.getByRole('dialog'); await go.click(); await d.waitFor();
    await t.btn(d, /^取消$/).click(); await t.until(p, /已取消登录/); await d.waitFor({ state: 'hidden' });
    if (!(await passed())) await human(); // 组件显示没验证过就再点一次；显示已经通过的，直接点登录
    let said = ''; p.on('response', async (r) => { if (new URL(r.url()).pathname === '/login' && r.request().method() === 'POST') said = await r.text().catch(() => ''); }); await go.click(); await d.waitFor({ timeout: 8000 }).catch(() => { throw new Error('取消后再登录，没有进入两步验证，面板的回答是：' + (said || '（没有发出登录请求）').slice(0, 200)); });
    await t.btn(d, /^备用码$/).click(); await d.locator('#two-factor-code').fill(codes.pop()); await t.btn(d, /^验证$/).click(); await entered(p, '填了备用码');
  });
});
