// 故障检查（fault.js）里后台后面几组的起点：安全设置里要先绑定才有的、登录页、验证身份的弹窗、节点和监控里要先有数据才出现的、主题与插件。
// 每一项的写法和 fault-admin.js 一样，多几种：nth 点第几个同名按钮（弹窗右上角的叉也叫「关闭」）；{ pick } 用鼠标点一个选择器；win 用 setup 里准备好的那个窗口
const http = require('http'), net = require('net'), fs = require('fs'), { execFileSync, spawn } = require('child_process');
const re = (r, nth) => ({ re: r, nth }), css = (c) => ({ css: c }), wait = (r) => ({ wait: r }), ready = (r) => ({ ready: r }), set = (sel, to) => ({ set: sel, to }), pick = (c) => ({ pick: c });
const { totp } = require('./fault-admin');
const S = '/admin/servers', N = '/admin/servers/@sid', M = '/admin/monitor#monitor-targets', V = '/admin/monitor#monitor-nodes', Q = '/admin/monitor#monitor-settings', B = '/admin/settings#tab-storage', X = '/admin/security-settings', T = '/admin/notification#tasks', P = '/admin/plugins', L = '/admin/log-management#space', A = '/admin/autodiscovery';
const PASS = 'Test-Pass-123', WORD = 'Visit-Word-1', D = '/tmp/nlx-ui', DB = D + '/data/nodelux.db', DEV = D + '/dev/nlx-demo';
const PICK = [re(/^批量操作$/), re(/^选择 香港机$/), re(/^选择 东京机$/)], KEYS = re(/^通行密钥（Passkey）/), VERIFY = [re(/^远程 MCP/), set('[aria-label="MCP Token 名称"]', '测试'), re(/^生成 Token$/), wait(/验证管理员身份/)];
const ONE = [re(/^批量把服务器设为监控目标$/)], THEME = [re(/^已安装/), re(/^主题 \d/)], CAP = [re(/^人机验证/), re(/^开始测试$/), pick('cap-widget .captcha-trigger'), ready(/^测试验证$/)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), body = async (q) => { const l = []; for await (const c of q) l.push(c); return Buffer.concat(l); };
const until = async (fn, what, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(200)) { const r = await fn(); if (r) return r; } throw new Error('等不到' + what); };
const sql = (q) => execFileSync('sqlite3', ['-json', '-cmd', '.timeout 8000', DB, q], { encoding: 'utf8' }), rows = (q) => JSON.parse(sql(q) || '[]');

// ---------- 假的外部服务 ----------
const texts = [], mails = [], last = (l) => (l.join('\n').match(/验证码：?\s*(\d{6})/g) || []).at(-1)?.slice(-6);
const telegram = () => http.createServer(async (q, r) => { const b = JSON.parse((await body(q)).toString() || '{}'); if (b.text) texts.push(b.text); if (/getUpdates/.test(q.url)) await sleep(1500); r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ ok: true, result: /getUpdates/.test(q.url) ? [] : { message_id: texts.length + 1 } })); }).listen(18096, '127.0.0.1').unref();
const mail = () => net.createServer((c) => { let buf = '', data = null; c.write('220 ok\r\n'); c.on('error', () => {}); c.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\r\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 2); if (data !== null) { if (l === '.') { mails.push(Buffer.from(data.split('\n\n').slice(1).join(''), 'base64').toString()); data = null; c.write('250 ok\r\n'); } else data += l + '\n'; } else if (/^DATA/i.test(l)) { data = ''; c.write('354 go\r\n'); } else if (/^QUIT/i.test(l)) { c.write('221 bye\r\n'); c.end(); } else c.write('250 ok\r\n'); } }); }).listen(2525, '127.0.0.1').unref();
const github = () => http.createServer(async (q, r) => { const u = new URL(q.url, 'http://x'), json = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); }; if (u.pathname === '/login/oauth/access_token') return json(200, { access_token: 't-1001-alice', token_type: 'bearer' }); if (u.pathname === '/user') return json(200, { id: 1001, login: 'alice' }); json(404, {}); }).listen(18116, '127.0.0.1').unref();
const webdav = () => { const files = new Map(); http.createServer(async (q, r) => { const b = await body(q), p = q.url.replace(/\/$/, ''); if (q.method === 'PUT') { files.set(p, b); r.writeHead(201); } else if (q.method === 'MKCOL') r.writeHead(405); else if (q.method === 'DELETE') r.writeHead(files.delete(p) ? 204 : 404); else r.writeHead(files.has(p) ? 200 : 404); r.end(q.method === 'GET' ? files.get(p) : undefined); }).listen(18985, '127.0.0.1').unref(); };
const zip = (dir, out) => { execFileSync('python3', ['-c', 'import zipfile,os,sys\nd,o=sys.argv[1:]\nz=zipfile.ZipFile(o,"w")\nfor r,_,fs in os.walk(d):\n  for f in fs: z.write(os.path.join(r,f),os.path.relpath(os.path.join(r,f),d))', dir, out]); return out; };
// 用浏览器授权一个外部 AI 客户端：注册、在授权页点允许、换令牌
const grant = async (q, base, notes) => {
  const crypto = require('crypto'), ver = crypto.randomBytes(48).toString('base64url'), ch = crypto.createHash('sha256').update(ver).digest('base64url'), to = 'http://127.0.0.1:33418/callback', form = (o) => ({ form: o, maxRedirects: 0 });
  const id = (await (await q.post(base + '/oauth/register', { data: { redirect_uris: [to], client_name: '测试客户端' } })).json()).client_id, a = { client_id: id, redirect_uri: to, state: 's1', code_challenge: ch, code_challenge_method: 'S256' };
  const page = await (await q.get(base + '/oauth/authorize?' + new URLSearchParams({ response_type: 'code', ...a }))).text(), csrf = (page.match(/name="csrf" value="([0-9a-f]+)"/) || [])[1];
  const r = await q.post(base + '/oauth/authorize', { ...form({ ...a, csrf: csrf || '', decision: 'allow', secret: PASS }), headers: { Origin: base } }), code1 = new URL(r.headers().location || base, base).searchParams.get('code');
  const t = await (await q.post(base + '/oauth/token', form({ grant_type: 'authorization_code', code: code1 || '', client_id: id, redirect_uri: to, code_verifier: ver }))).json(); if (!t.access_token) notes.push('准备「浏览器授权」没成功 ' + JSON.stringify(t).slice(0, 160));
};
// 另外起一个全新的面板，还没设过密码；返回地址和首次登录码
const code = (port) => execFileSync(process.cwd() + '/bin/nodelux-panel', ['login', '--data', '/tmp/nlx-fresh-' + port], { encoding: 'utf8' }).match(/[A-Z0-9]{4}-[A-Z0-9]{4}/)[0]; let newCode = () => '';
const fresh = async (port) => { const d = `/tmp/nlx-fresh-${port}`, bin = process.cwd() + '/bin/nodelux-panel', url = `http://localhost:${port}`; fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); spawn(bin, ['serve', '--listen', ':' + port, '--data', d], { stdio: 'ignore', detached: true }).unref(); await until(() => fetch(url + '/health').then((r) => r.ok, () => false), '另外起的面板'); return { url, code: execFileSync(bin, ['login', '--data', d], { encoding: 'utf8' }).match(/[A-Z0-9]{4}-[A-Z0-9]{4}/)[0] }; };

const TG = { enabled: true, token: '123456:TEST', chatIds: ['10001'], webhook: false, baseApiUrl: 'http://127.0.0.1:18096' }, MAIL = { enabled: true, host: '127.0.0.1', port: 2525, secure: false, auth_user: '', from_name: '', from_address: 'a@example.com', default_to: ['b@example.com'], default_cc: [], default_bcc: [], rate_limit_per_min: 60 };
const A2 = '/api/admin/v1/auth/second-factor';

module.exports = {
  opts: { admin7: { localhost: true }, admin8: { localhost: true, noReauth: true } },
  // 安全设置：通行密钥、两步验证的渠道、GitHub、人机验证、授权和令牌、登录地址、站点口令
  admin7: [
    { u: X, path: [KEYS], only: /^添加通行密钥$/ },
    { u: X, path: [KEYS], only: /^添加通行密钥$/, pass: /passkeys\/actions\/start$/, win: 'blank' },
    { u: X, path: [KEYS, re(/^改名$/), set('#sec-pk-rename', '新名字')], only: /^保存$/ },
    { u: X, path: [KEYS, re(/^删除$/)], only: /^删除$/ },
    { u: X, path: [], only: /^邮件验证码开关$/ },
    { u: X, path: [re(/^邮件验证码开关$/), set('#sec-sf-channel-code', '123456')], only: /^完成开启$/ },
    { u: X, path: [re(/^Telegram 私聊确认开关$/)], only: /^(确认)?关闭$/, nth: 1 },
    { u: X, path: [re(/^Telegram 私聊确认开关$/)], only: /^确认关闭$/ },
    { u: X, path: [re(/^全部清除$/)], only: /清除$/ },
    { u: X, path: [re(/^GitHub 登录与密码登录/)], only: /^(解绑|禁用密码登录)$/ },
    { u: X, path: CAP, only: /^测试验证$/ },
    { u: X, path: [re(/^远程 MCP/), re(/^撤销$/)], only: /撤销$/ },
    { u: X, path: [re(/^远程 MCP/), re(/^撤销$/, 1)], only: /^(确认)?撤销$/ },
    { u: X, path: [re(/^登录入口/), re(/^自定义$/), set('#sec-login-custom-path', '/my-door-1'), re(/^保存$/)], only: /^确认$/ },
    { u: '/admin/access-control', path: [re(/^口令模式/), re(/^清除$/)], only: /^清除$/ },
  ],
  // 没登录的窗口：通行密钥、GitHub、重发验证码、忘记密码、首次登录码、发送登录入口；登录后验证身份的弹窗
  admin8: [
    { u: '/login', path: [], only: /^使用通行密钥登录$/, guest: true },
    { u: '/login', path: [], only: /^使用通行密钥登录$/, guest: true, pass: /passkey-login\/options$/ },
    { u: '/login', path: [], only: /^使用 GitHub 登录$/, guest: true },
    { u: '/login', path: [re(/^使用密码登录$/), set('#password', PASS), re(/^登录$/), wait(/验证码|确认/), re(/^邮件验证码$/), ready(/^重新发送/)], only: /^重新发送/, guest: true },
    { u: '/login', path: [set('#first-login-code', '7K2M-9QXP')], only: /^继续$/, win: 'first' },
    { u: '/login', path: [], only: /^获取登录入口$/, win: 'door' },
    { u: '/login', path: [set('#first-login-code', () => newCode()), re(/^继续$/), wait(/退出登录/)], only: /^退出登录$/, win: 'setup' },
    { u: X, path: [...VERIFY, set('#admin-reauth-password', 'x')], only: /^验证$/ },
    { u: X, path: [...VERIFY, re(/^通行密钥$/)], only: /^验证$/ },
    { u: X, path: [...VERIFY, re(/^通行密钥$/)], only: /^验证$/, pass: /reauth\/passkey\/options$/ },
  ],
  // 节点、监控、自动发现、日志、通知里要先有数据才出现的
  admin9: [
    { u: S, path: [...PICK, re(/^批量改组/), pick('#bulk-notify-mute'), pick('[role=option]:has-text("静默 1 小时")')], only: /^保存$/ },
    { u: N, path: [], only: /^自动识别$/ },
    { u: N, path: [re(/^从服务器迁移到本地$/), set('#srv-vault-passphrase', 'Vault-Pass-1'), set('#srv-vault-passphrase-confirm', 'Vault-Pass-1')], only: /^确认$/ },
    { u: N, path: [re(/^测试 SSH 连接$/), ready(/^信任新指纹$/), re(/^信任新指纹$/)], only: /^信任新指纹$/ },
    { u: N + '#billing', path: [], only: /^清除校准$/ },
    { u: '/admin/servers/@jp#advanced', path: [re(/^远程关闭$/)], only: /^关闭$/, nth: 1 },
    { u: '/admin/servers/@hk#advanced', path: [], only: /^取消关闭要求$/ },
    { u: Q, path: [re(/^单台锁定/), re(/全部恢复跟随全站$/)], only: /^全部恢复跟随全站$/ },
    { u: V, path: [...ONE, re(/^配置目标$/), re(/^全选可操作/)], only: /^解绑选中/ },
    { u: V, path: [...ONE, re(/^配置目标$/), re(/^添加目标$/), re(/^全选可操作/)], only: /^绑定选中/ },
    { u: V, path: [re(/^路由覆盖明细$/), re(/^管理计划$/), re(/^新增独立计划$/), set('#mon-mtr-target', '127.0.0.3'), pick('[role=dialog] h2')], only: /^保存计划$/ },
    { u: V, path: [re(/^路由覆盖明细$/), re(/^管理计划$/), re(/^删除计划$/)], only: /^删除计划$/ },
    { u: M, path: [re(/^新建监控$/), re(/^HTTP 服务$/), set('#mon-unified-http-urls', 'http://127.0.0.1:18141/a'), pick('button[role=combobox][aria-label*="分组"]'), pick('[role=option]:has-text("国内探测")')], only: /^保存监控$/, pass: /\/http-test$/ },
    { u: A, path: [re(/^全部拒绝$/)], only: /拒绝/ },
    { u: L, path: [], only: /^查看$/ },
    { u: L, path: [re(/^归档$/)], only: /归档$/ },
    { u: L, path: [re(/^清空日志$/)], only: /清空/ },
    { u: T, path: [re(/^配置$/)], only: /^发送测试$/ },
    { u: T, path: [re(/^配置$/, 1)], only: /^(发送测试|保存设置)$/ },
    { u: '/admin/dashboard', path: [re(/^疑似闲置/), ready(/^忽略$/)], only: /^忽略$/ },
    { u: '/admin/ssh_scripts', path: [], only: /^(使用|复制|详情)/, depth: 1 },
    { u: A, path: [re(/^已发现/), re(/^删除$/)], only: /^(删除|删除节点|确认删除)$/ },
    { u: A, path: [re(/^已发现/), re(/^删除离线节点$/)], only: /^(删除|删除离线节点|确认删除)/ },
  ],
  // 主题、开发包、插件安装、备份同步
  admin10: [
    { u: P, path: THEME, only: /^(停用|预览|结束预览)$/ },
    { u: P, path: [...THEME, re(/^启用$/)], only: /^启用$/ },
    { u: P, path: [...THEME, re(/^设置$/)], depth: 0 },
    { u: P, path: [...THEME, re(/^设置$/), re(/^恢复默认/)], only: /^(恢复|恢复默认|恢复默认设置|确认)$/ },
    { u: P, path: [re(/^安装$/), ready(/^批准并安装$/)], only: /^批准并安装$/ },
    { u: P, path: [re(/^安装$/), ready(/^批准并安装$/)], only: /^批准并安装$/, pass: /\/approve$/ },
    { u: P, path: [re(/^已安装/)], only: /^重新加载$/ },
    { u: P, path: [re(/^已安装/)], only: /^打开/ },
    { u: P, path: [re(/^已安装/)], only: /^打开/, nth: 1 },
    { u: P, path: [re(/^已安装/), re(/^安装开发包$/), re(/^指定主控目录路径/), set('#pm-dev-dir-input', DEV)], only: /安装|确认|继续/ },
    { u: P, path: [re(/^已安装/), re(/^安装开发包$/), re(/^上传 .zip 包/)], depth: 0 },
    { u: B, path: [re(/^备份管理/)], only: /^同步到 WebDAV$/ },
  ],

  // 「使用 GitHub 登录」发的是读取请求，逐个点的那套拦不到，单独看
  async checks(t) {
    if (process.argv[4] !== 'admin8') return;
    for (const kind of ['abort', 'e500', 'e502']) {
      const w = await t.win(null), p = w.p, name = `使用 GitHub 登录（${t.CN[kind]}）`; p.setDefaultTimeout(10000);
      try {
        await p.goto(t.BASE + '/login', { waitUntil: 'load' }); let hit = 0; await p.route((u) => u.pathname === '/github/login', (r) => { hit++; return t.FAULTS[kind](r); });
        await p.getByRole('button', { name: '使用 GitHub 登录', exact: true }).first().click(); await t.sleep(2500); const x = (await p.locator('.ds-toast').allInnerTexts()).join('；').replace(/\s+/g, ' ');
        if (!hit) throw new Error('没有发出请求'); if (!/失败|未开始|无法|未收到/.test(x)) throw new Error('提示是「' + x + '」'); if (await p.getByRole('button', { name: /正在跳转/ }).count()) throw new Error('按钮一直是「正在跳转」');
        console.log(`TELL 对 | ${name} | ${x}`); t.seen({ page: '/login', path: name, api: 'GET /github/login', res: { [kind]: { said: [x], reqs: hit, bad: [] } } });
      } catch (e) { t.found.push({ page: '/login', path: name, kind: '没有如实说', detail: e.message.split('\n')[0].slice(0, 300) }); } finally { await w.ctx.close().catch(() => {}); }
    }
  },

  async setup(api, sid, group, tool) {
    const { q, BASE, notes, w0 } = tool, ok = (r, m) => { if (!(r?.success === true || r?.status === 1 || r?.code === 1)) notes.push(`准备「${m}」没成功 ${JSON.stringify(r).slice(0, 200)}`); return r; };
    const node = (n) => rows(`select sid from servers where name='${n}'`)[0]?.sid;
    if (group === 'admin7' || group === 'admin8') {
      telegram(); mail(); github();
      await q.post(BASE + '/api/admin/v1/auth/reauth', { headers: { 'X-CSRF-Token': tool.csrf }, data: { secret: PASS } }); // 改 GitHub、加通行密钥都要先验证身份
      // GitHub：应用、绑定
      ok(await api('POST', '/api/admin/github/config', { clientId: 'Iv1.abcdef123456', clientSecret: 'gh-secret-0123456789abcdef' }), 'GitHub 应用');
      const g1 = await api('GET', '/api/admin/github/bind/start'), st = (g1.data?.authUrl || '').match(/state=([0-9a-f]+)/)?.[1];
      await q.get(`${BASE}/github/callback?code=c-1001-alice&state=${st}`).catch(() => {}); ok({ success: (await api('GET', '/api/admin/github/binding/status')).data?.bound === true }, '绑定 GitHub');
      // 通行密钥：在第一个窗口里真的绑一把，再装进其他窗口
      await w0.key(true); await w0.open(X); await w0.p.getByRole('button', { name: /通行密钥（Passkey）/ }).first().click(); await w0.p.getByRole('button', { name: '添加通行密钥', exact: true }).click();
      await w0.p.getByText('已添加通行密钥').first().waitFor({ timeout: 15000 }).catch(() => notes.push('准备「通行密钥」没成功'));
      const key = (await w0.cdp.send('WebAuthn.getCredentials', { authenticatorId: w0.aid })).credentials[0];
      // 两步验证：动态码、Telegram；admin8 再开邮件
      const g = await api('POST', '/api/admin/2fa/generate', {}); ok(await api('POST', '/api/admin/2fa/enable', { secret: g.secret, token: totp(g.secret), backupCodes: g.backupCodes }), '动态码');
      ok(await api('POST', '/api/admin/v1/notification/telegram/config', TG), 'Telegram 渠道'); ok(await api('POST', '/api/admin/v1/notification/email/config', MAIL), '邮件渠道');
      ok(await api('POST', A2 + '/telegram/actions/start-enable', {}), 'Telegram 验证'); ok(await api('POST', A2 + '/telegram/actions/confirm-enable', { code: await until(() => last(texts), 'Telegram 里的验证码') }), 'Telegram 验证码');
      ok(await api('POST', '/api/admin/v1/access-control/passphrase', { passphrase: WORD, enable: true }), '站点口令');
      ok(await api('PUT', '/api/admin/v1/mcp/settings', { enabled: true }), '远程 MCP');
      if (group === 'admin7') {
        // 一个记住过的浏览器；一条浏览器授权；一个令牌（fault-seed.sh 建好了）；换登录地址要先开动态入口
        ok(await api('PUT', A2, { loginPolicy: 'new_device' }), '仅新设备'); const c = { 'Content-Type': 'application/json' }, r1 = await fetch(BASE + '/login', { method: 'POST', headers: c, body: JSON.stringify({ originalPassword: PASS, rememberDevice: true }) }), t1 = (await r1.json()).data?.tempToken, jar = (r1.headers.getSetCookie?.() || []).map((x) => x.split(';')[0]).join('; ');
        ok(await (await fetch(BASE + '/verify-2fa', { method: 'POST', headers: { ...c, Cookie: jar }, body: JSON.stringify({ tempToken: t1, code: g.backupCodes[0], useBackupCode: true, rememberDevice: true }) })).json().catch(() => ({})), '记住的浏览器');
        await grant(q, BASE, notes); ok(await api('POST', '/admin/login-path/config', { allowRandomize: true }), '动态登录入口');
        await w0.cdp.send('WebAuthn.clearCredentials', { authenticatorId: w0.aid });
        return { blank: await tool.win(await w0.ctx.storageState(), { key: true }) };
      }
      ok(await api('POST', A2 + '/email/actions/start-enable', {}), '邮件验证'); ok(await api('POST', A2 + '/email/actions/confirm-enable', { code: await until(() => last(mails), '邮件里的验证码') }), '邮件验证码');
      ok(await api('PUT', A2 + '/preferred-method', { preferredMethod: 'telegram' }), '首选 Telegram');
      for (const w of tool.wins.slice(1)) await w.key(key);
      // 验证身份 10 分钟内有效，刚才验证过：退出再登录一次，换一个没验证过的
      await q.post(BASE + '/logout', { headers: { 'X-CSRF-Token': tool.csrf }, data: {} }); const lg = await (await q.post(BASE + '/login', { data: { originalPassword: PASS } })).json(); ok(await (await q.post(BASE + '/verify-2fa', { data: { tempToken: lg.data?.tempToken, code: g.backupCodes[0], useBackupCode: true } })).json(), '重新登录');
      const state = await w0.ctx.storageState(); for (const w of tool.wins.slice(1)) { await w.ctx.clearCookies(); await w.ctx.addCookies(state.cookies); }
      const one = await fresh(18147), two = await fresh(18148), three = await fresh(18149);
      const door = await tool.win(null, { base: two.url }), dq = door.ctx.request; await dq.post(two.url + '/login/first-code', { data: { code: two.code } }); const csrf = ((await (await dq.get(two.url + '/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/) || [])[1], send = async (p, d) => (await dq.post(two.url + p, { headers: { 'X-CSRF-Token': csrf }, data: d })).json();
      ok(await send('/admin/change-password', { newPassword: PASS }), '第二个面板的密码'); await dq.post(two.url + '/login', { data: { originalPassword: PASS } }); const cs2 = ((await (await dq.get(two.url + '/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/) || [])[1], send2 = async (p, d) => (await dq.post(two.url + p, { headers: { 'X-CSRF-Token': cs2 }, data: d })).json();
      ok(await send2('/api/admin/v1/notification/telegram/config', TG), '第二个面板的 Telegram'); ok(await send2('/admin/login-path/config', { allowRandomize: true }), '第二个面板的动态入口'); await door.ctx.clearCookies();
      const setup = await tool.win(null, { base: three.url }); setup.before = async () => { await setup.ctx.clearCookies(); }; newCode = () => code(18149);
      return { key, first: await tool.win(null, { base: one.url }), door, setup };
    }
    if (group === 'admin9') {
      telegram(); mail(); const hk = node('香港机'), jp = node('东京机');
      ok(await api('POST', `/admin/servers/${sid}/edit`, { data: { ssh: { host: '127.0.0.1', port: 22, username: 'root', password: 'x' } } }), 'SSH 凭据'); ok(await api('PUT', '/api/admin/plugins/local-vault', { enabled: true }), '本地保险箱');
      sql(`insert or replace into ssh_host_keys(sid,addr,key,seen_at) values('${sid}','127.0.0.1:22','SHA256:old',1)`);
      ok(await api('POST', `/admin/servers/${sid}/edit`, { traffic_calibration_value: 5e11 }), '校准');
      ok(await api('POST', `/admin/servers/${hk}/agent-exec/disable`, {}), '等待关闭');
      ok(await api('POST', '/api/admin/v1/notification/telegram/config', TG), 'Telegram 渠道'); ok(await api('POST', '/api/admin/v1/notification/email/config', MAIL), '邮件渠道');
      const line = async (name, port, ids, more = {}) => ok(await api('POST', '/api/admin/monitor/targets', { name, host: '127.0.0.1', port, test_type: 'tcping', address_family: 'auto', mode: 'specific', node_ids: ids, description: '', ...more }), name).data?.id;
      await line('只绑一台', 18133, [sid]); await line('绑其他的', 18134, [hk, jp]); const tel = await line('锁定用', 18135, [sid], { isp: 'telecom' }); ok(await api('PUT', `/api/admin/servers/${sid}/isp-targets`, { telecom: [String(tel)] }), '单台锁定');
      ok(await api('POST', `/api/admin/v1/servers/${sid}/mtr/schedules`, { targetHost: '127.0.0.2', addressFamily: 'auto', intervalType: 'daily', mtrCount: 3 }), '独立计划');
      // 疑似闲置：30 天的低负载记录
      const idle = ok(await api('POST', '/admin/servers/add', { name: '闲着的', status: 1, data: { billing: { price: 30, currency: 'CNY', cycle: 'quarterly' } } }), '闲置节点').data?.sid, hours = 'with recursive h(i) as (select 0 union all select i+1 from h where i<719)', ts = "strftime('%s','now')*1000-(i+1)*3600000";
      sql(`${hours} insert or replace into metrics_h(sid,ts,cpu,mem) select '${idle}',${ts},3.0,25.0 from h`); sql(`${hours} insert or replace into traffic_hourly(sid,ts,rx,tx) select '${idle}',${ts},22369621,22369621 from h`);
      // 自动发现里接入过、离线满一天的
      const old = JSON.parse(fs.readFileSync(D + '/agent3.json', 'utf8')).sid; ok(await api('POST', `/admin/autodiscovery/approve/${old}`, {}), '批准一台'); sql(`update servers set last_online=0, data=json_set(data,'$.discovery.discoveryTime','2026-12-01T00:00:00Z') where sid='${old}'`);
      return { '@hk': hk, '@jp': jp };
    }
    if (group === 'admin10') {
      webdav(); ok(await api('PUT', '/api/admin/packages/dev-mode', { enabled: true }), '开发者模式');
      ok(await api('POST', '/admin/setting', { 'database_backups_storage.webdav.enabled': true, 'database_backups_storage.webdav.base_url': 'http://127.0.0.1:18985', 'database_backups_storage.webdav.username': 'u', 'database_backups_storage.webdav.password': 'p' }), 'WebDAV');
      const put = (f, t) => { fs.mkdirSync(f.replace(/\/[^/]*$/, ''), { recursive: true }); fs.writeFileSync(f, typeof t === 'string' ? t : JSON.stringify(t)); };
      for (const [id, name] of [['demo-one', '主题甲'], ['demo-two', '主题乙']]) {
        const d = `${D}/themes/${id}`; put(d + '/dist/index.html', '<!doctype html><html><head><meta charset="utf-8"><!--nlx:inject--></head><body><div id="root"></div></body></html>');
        put(d + '/settings.schema.json', { type: 'object', properties: { note: { type: 'string', title: '说明文字', default: '' }, density: { type: 'string', title: '卡片密度', enum: ['comfortable', 'compact'], default: 'comfortable' } }, additionalProperties: false });
        put(d + '/manifest.json', { format: 1, type: 'theme', id, name, description: '测试', version: '1.0.0', author: '测试', license: 'MIT', engines: { nodelux: '>=0.1.0' }, theme: { schema: 2, sdk: 1, targets: { web: '>=2.26.12.009' }, entry: 'dist/index.html', pages: ['home'], settingsSchema: 'settings.schema.json' } });
        const r = await q.post(tool.BASE + '/api/admin/frontend-theme/upload', { headers: { 'X-CSRF-Token': tool.csrf }, multipart: { checkActive: '1', package: { name: id + '.zip', mimeType: 'application/zip', buffer: fs.readFileSync(zip(d, `${D}/themes/${id}.zip`)) } } }); ok(await r.json().catch(() => ({})), name);
      }
      ok(await api('PUT', '/api/admin/frontend-theme', { id: 'demo-one' }), '启用主题'); ok(await api('PUT', '/api/admin/frontend-theme/demo-one/settings', { settings: { note: '你好' }, expectedRevision: 0 }), '主题设置');
      put(DEV + '/manifest.json', { format: 1, type: 'plugin', id: 'nlx-demo', name: '演示插件', description: '测试', version: '1.0.0', protocol: 2, main: 'index.js', defaults: { fresh: true, upgrade: true }, permissions: ['pages', 'storage'], ui: { assets: 'ui' }, group: '测试', icon: 'extension', contributes: { pages: [{ id: 'main', title: '测试页面', entry: 'ui/index.html', display: 'drawer' }] } });
      put(DEV + '/index.js', 'module.exports={async start(){},async stop(){}}'); put(DEV + '/ui/index.html', '<!doctype html><html><body>演示页面</body></html>');
      ok(await api('POST', '/api/admin/packages/dev-install', { dir: DEV, acceptPermissions: true }), '开发包'); ok(await api('PUT', '/api/admin/plugins/nlx-demo/approve', { grants: ['pages', 'storage'] }), '批准开发包'); ok(await api('PUT', '/api/admin/plugins/nlx-demo', { enabled: true }), '启用开发包');
    }
  },
  async guest(api) { await api('POST', '/api/site-access/validate-passphrase', { passphrase: WORD }); }, // 每次重新登录前清掉「尝试次数过多」的计数
};
