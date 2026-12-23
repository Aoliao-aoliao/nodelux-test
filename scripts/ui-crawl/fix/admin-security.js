// 安全与访问：绑定动态码、域名分离、登录入口、GitHub 登录、Telegram 确认、远程 MCP、人机验证、脚本白名单、改密码
const crypto = require('crypto'), { execFileSync } = require('child_process');
// 按密钥算出某个时刻的 6 位动态码
const totp = (secret, at = Date.now()) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret.replace(/=+$/, '')].map((c) => A.indexOf(c).toString(2).padStart(5, '0')).join('');
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = crypto.createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)))).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
};
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), S = '/admin/security-settings';
  const p = await k.open(), tg = k.telegram(18142);
  const drawer = async (hash, title) => { await k.go(p, `${S}#${hash}`); const d = k.dlg(p, title); await d.waitFor(); return d; };
  const val = (sel) => p.locator(sel).inputValue();

  await k.step('1 绑定动态码 App：有二维码，扫出来的密钥和页面写的一样；填码后真的开启，登录要动态码；用备用码能关掉', async () => {
    await k.go(p, S); await p.locator('#sec-totp-switch').click(); await t.reauth(p);
    const d = k.dlg(p, '绑定动态码 App'); await d.locator('.sec-surface-box .admin-mono').first().waitFor();
    const key = (await d.locator('.sec-surface-box .admin-mono').first().innerText()).replace(/\s/g, ''), img = d.locator('img.sec-qr-img');
    t.must(await img.count() === 1, '没有二维码图片，只写着：' + (await d.locator('.sec-qr-wrap').innerText()));
    await img.screenshot({ path: t.D + '/qr.png' });
    let raw = ''; try { raw = execFileSync('zbarimg', ['--raw', '-q', t.D + '/qr.png'], { encoding: 'utf8' }).trim(); } catch {}
    t.must(/^otpauth:\/\/totp\//.test(raw), '二维码扫不出绑定地址，扫到的开头是：' + raw.slice(0, 12));
    t.must(new URL(raw).searchParams.get('secret') === key, '二维码里的密钥和页面写的不一样');
    const code = (await d.innerText()).match(/[0-9A-Z]{4}-[0-9A-Z]{4}/)[0];
    await p.fill('#sec-totp-verify-code', totp(new URL(raw).searchParams.get('secret'))); await k.btn(d, '验证并开启').click(); await k.toast(p, '动态码 App 已开启');
    t.must(k.setting('admin.auth').totpEnabled === true, '数据库里没有开启');
    const g = await k.open({ guest: true }); await g.goto(t.BASE + '/login'); await g.fill('input[type=password]', t.PASS); await g.click('button[type=submit]');
    await g.locator('#two-factor-code').waitFor(); await g.fill('#two-factor-code', totp(key, Date.now() + 30000)); await k.btn(k.dlg(g), '验证').click();
    await g.waitForURL((u) => u.pathname !== '/login', { waitUntil: 'commit' }); await k.go(g, S); t.must(new URL(g.url()).pathname === S, '填对动态码后还是没登录，停在 ' + g.url()); await g.context().close();
    await p.locator('#sec-totp-switch').click(); const c = k.dlg(p, '关闭动态码 App 验证'); await c.waitFor(); await p.fill('#sec-totp-disable-code', code); await k.btn(c, '确认关闭').click(); await k.toast(p, '动态码 App 已关闭');
    t.must(k.setting('admin.auth').totpEnabled === false, '数据库里还开着');
  });

  await k.step('7 域名分离：源站地址默认是面板真正在用的端口', async () => { await drawer('domain-split', '前后台域名分离'); await p.locator('#sec-ds-origin').waitFor(); const v = await val('#sec-ds-origin'); t.must(v === '127.0.0.1:18140', '写的是 ' + v); });
  await k.step('6 域名分离：点预检、生成片段后，刚填的内容不变；保存后刷新还在', async () => {
    const d = await drawer('domain-split', '前后台域名分离'), want = ['status.example.com', 'admin.example.com', '127.0.0.1:18999'], ids = ['#sec-ds-front', '#sec-ds-back', '#sec-ds-origin'];
    for (let i = 0; i < 3; i++) await p.fill(ids[i], want[i]);
    const same = async (when) => { const v = await Promise.all(ids.map(val)); t.must(v.join() === want.join(), `${when}变成了 ${v.join('、')}`); };
    await k.btn(d, '预检').click(); await k.toast(p, /预检/, 25000); await same('点预检后'); t.must(/当前从后台域名访问/.test(await d.innerText()), '没显示预检结果');
    await k.btn(d, '生成反代片段').click(); await k.toast(p, '已生成反代配置片段'); await same('生成片段后');
    t.must(/18999/.test(await d.innerText()), '片段里没用刚填的源站地址');
    await k.btn(d, '保存草稿').click(); await k.toast(p, '已保存'); const c = k.setting('security.domain_split'); t.must([c.publicDomain, c.adminDomain, c.originHostPort].join() === want.join() && !c.enabled, '数据库里是 ' + JSON.stringify(c));
    await drawer('domain-split', '前后台域名分离'); await k.wait(async () => await val('#sec-ds-front') === want[0], 8000, '刷新后前台域名没了'); await same('刷新后');
  });

  await k.step('11 在「站点访问」页用设置搜索打开通行密钥，抽屉一直开着', async () => {
    await k.go(p, '/admin/access-control'); await p.fill('input[aria-label=搜索全站设置]', '通行密钥'); await p.locator('.admin-sg-cell-title:visible', { hasText: '通行密钥（Passkey）' }).first().click();
    const d = k.dlg(p, '通行密钥'); await d.waitFor(); await p.waitForTimeout(2500); t.must(await d.isVisible(), '抽屉自己关了'); t.must(/未添加通行密钥/.test(await d.innerText()), '抽屉里是 ' + (await d.innerText()).slice(0, 100));
  });

  await k.step('14 没配 GitHub 时点「禁用密码登录」：只提示先配好，不弹必定失败的强制禁用', async () => {
    const d = await drawer('github', 'GitHub 登录与密码登录'), l = k.spy(p, /auth-settings/); await k.sw(d, '禁用密码登录').click();
    await k.toast(p, '先配置好 GitHub 登录并绑定账号，才能关闭密码登录', 6000); t.must(!/强制禁用/.test(await t.text(p)), '还是弹出了强制禁用'); t.must(!l.length, '还是发了请求'); l.stop();
    t.must(!(await k.on(k.sw(d, '禁用密码登录'))) && !(k.setting('security.auth') || {}).passwordLoginDisabled, '密码登录被关了');
  });

  const r = await tg.config(p); if (!r.success) console.log('SEED 假 Telegram 没配上 ' + JSON.stringify(r).slice(0, 200));
  await k.step('17 登录入口：页面说的 5 个字符（/ab12）真的能用，51 个字符当场拦住', async () => {
    const d = await drawer('login-entry', '登录入口'), sw = k.sw(d, '启用动态登录入口'); await sw.waitFor(); await sw.click(); await t.reauth(p, 1500); await k.toast(p, '动态登录入口已开启');
    await k.btn(d, '自定义').click(); await p.fill('#sec-login-custom-path', '/' + 'a'.repeat(50)); await k.btn(d, '保存').click(); await k.toast(p, /5–50 个字符/); t.must(!/设置自定义登录入口/.test(await t.text(p)), '51 个字符没拦住，继续往下走了');
    await p.fill('#sec-login-custom-path', '/ab12'); await k.btn(d, '保存').click(); const c = k.dlg(p, '设置自定义登录入口'); await c.waitFor({ timeout: 5000 }); await k.btn(c, '确认').click(); await k.toast(p, '登录入口已更新');
    const e = k.setting('login_entry'); t.must(e.enabled && e.path === '/ab12', '数据库里是 ' + e.path);
    const g = await k.open({ guest: true }); await g.goto(t.BASE + '/ab12'); await g.fill('input[type=password]', t.PASS); await g.click('button[type=submit]'); await g.waitForURL((u) => u.pathname !== '/ab12', { waitUntil: 'commit' }); await k.go(g, S); t.must(new URL(g.url()).pathname === S, '从 /ab12 登录不了，停在 ' + g.url());
  });

  await k.step('15 登录入口的凭证过期后，后台还能测试 GitHub 登录，窗口真的到 GitHub', async () => {
    const d = await drawer('github', 'GitHub 登录与密码登录'); await p.fill('#sec-gh-client-id', 'Iv1.0123456789ab'); await p.fill('#sec-gh-client-secret', 'abcdef0123456789abcdef0123456789'); await k.btn(d, '保存配置').click(); await t.reauth(p, 2500);
    await k.wait(() => (k.setting('security.github') || {}).clientId === 'Iv1.0123456789ab', 8000, '数据库里没存下 Client ID');
    await p.context().route('https://github.com/**', (x) => x.fulfill({ contentType: 'text/html', body: 'fake github' })); await p.context().clearCookies({ name: 'nlx_entry' });
    const pop = p.context().waitForEvent('page', { timeout: 10000 }).catch(() => null); await k.btn(d, '测试登录').click(); const w = await pop; t.must(w, '没有弹出窗口；提示：' + (await k.toasts(p)).join(' / '));
    await w.waitForURL(/github\.com\/login\/oauth\/authorize/, { timeout: 10000 }).catch(() => {}); t.must(/github\.com\/login\/oauth\/authorize\?.*client_id=Iv1\.0123456789ab/.test(w.url()), '窗口停在 ' + w.url().slice(0, 60)); await k.toast(p, '已打开 GitHub 授权窗口'); await w.close();
  });
  await k.step('15 弹出窗口被浏览器拦住时说清楚，不说「已打开」', async () => {
    const d = await drawer('github', 'GitHub 登录与密码登录'); await k.wait(() => k.btn(d, '测试登录').isEnabled(), 8000, '按钮一直是灰的'); await p.evaluate(() => { window.open = () => null; });
    await k.btn(d, '测试登录').click(); await k.toast(p, '浏览器拦截了弹出的窗口'); t.must(!(await k.toasts(p)).some((x) => /已打开/.test(x)), '还说已打开');
  });

  await k.step('13 登录入口历史：每一条都写明是怎么改的', async () => {
    let d = await drawer('login-entry', '登录入口'); await k.wait(() => k.btn(d, '随机变更').isEnabled(), 8000, '按钮一直是灰的'); await k.btn(d, '随机变更').click(); let c = k.dlg(p, '随机变更登录入口'); await k.btn(c, '确认').click(); await k.toast(p, /登录入口已变更为/);
    await k.sw(d, '启用动态登录入口').click(); c = k.dlg(p, '关闭动态入口'); await k.btn(c, '确认').click(); await k.toast(p, '登录入口已恢复为 /login'); t.must(k.setting('login_entry').enabled === false, '数据库里还开着');
    await k.btn(d, '历史记录').click(); const rows = d.locator('tbody tr'); await k.wait(async () => await rows.count() >= 3, 10000, '历史不够 3 条');
    const notes = (await rows.allInnerTexts()).map((x) => x.split(/[\t\n]+/).pop().trim()); t.must(!notes.includes('—') && notes[0] === '恢复 /login' && notes[1] === '随机更换' && notes[notes.length - 1] === '开启动态入口', '备注是 ' + notes.join('、')); return notes.join('、');
  });

  await k.step('16 开启 Telegram 确认时点「不是我」：窗口马上关掉并说明没开启；再来一次点「是我」真的开启', async () => {
    const open = async () => { tg.sent.length = 0; await k.go(p, S); await p.locator('#sec-sf-telegram-switch').click(); await t.reauth(p, 1500); const d = k.dlg(p, '开启Telegram'); await d.waitFor(); return d; };
    const d = await open(); tg.tap(await k.wait(() => tg.key('no'), 8000, '没收到带按钮的消息')); await k.toast(p, '已在 Telegram 里点了「不是我」，没有开启', 15000); await d.waitFor({ state: 'hidden', timeout: 5000 }); t.must(!k.setting('admin.auth').tgEnabled, '数据库里开启了');
    await open(); tg.tap(await k.wait(() => tg.key('ok'), 8000, '没收到带按钮的消息')); await k.toast(p, '已开启 Telegram 私聊确认', 15000);
    t.must(k.setting('admin.auth').tgEnabled === true, '数据库里没开启'); const x = await t.api(p, '/api/admin/v1/auth/second-factor/telegram/actions/disable', {}); t.must(x.success, JSON.stringify(x));
  });

  await k.step('17 远程 MCP：令牌名最多 40 个字，和后端一致，生成得出来', async () => {
    const d = await drawer('remote-mcp', '远程 MCP'); await k.btn(d, '启用远程 MCP').click(); await t.reauth(p, 1500); await k.toast(p, '远程 MCP 已启用'); await d.locator('summary', { hasText: 'Token 备用连接' }).click();
    const i = d.locator('input[aria-label="MCP Token 名称"]'); await i.click(); await p.keyboard.type('令'.repeat(45)); const n = (await i.inputValue()).length; t.must(n === 40, `能输入 ${n} 个字`);
    await k.btn(d, '生成 Token').click(); await t.reauth(p, 1500); await k.toast(p, 'MCP Token 已生成'); t.must(k.setting('mcp.tokens').length === 1, '数据库里没有令牌');
  });

  await k.step('甲26 令牌名用中文输入法打字，按回车上屏：不会没打完就生成一个令牌', async () => {
    const d = await drawer('remote-mcp', '远程 MCP'), i = d.locator('input[aria-label="MCP Token 名称"]'), names = () => (k.setting('mcp.tokens') || []).map((x) => x.name), n = names().length; if (!(await i.isVisible())) await d.locator('summary', { hasText: 'Token 备用连接' }).click(); await i.click(); const c = await p.context().newCDPSession(p); await c.send('Input.imeSetComposition', { text: 'benji', selectionStart: 5, selectionEnd: 5 }); await p.waitForTimeout(300);
    for (const type of ['rawKeyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: type === 'keyUp' ? 13 : 229 }); await t.reauth(p, 1500); await p.waitForTimeout(1500); t.must(names().length === n, '按回车选字，马上生成了一个叫「' + names().pop() + '」的令牌');
    await c.send('Input.insertText', { text: '本机备用' }); t.must(await i.inputValue() === '本机备用', '输入框里是 ' + await i.inputValue()); await i.press('Enter'); await t.reauth(p, 1500); await k.toast(p, 'MCP Token 已生成'); t.must(names().includes('本机备用'), '数据库里没有「本机备用」');
  });

  await k.step('47 人机验证只改「挑战过期」：没保存就关会提醒，保存后刷新还在', async () => {
    let d = await drawer('captcha', '人机验证'); await k.btn(d, '展开高级参数').click(); await p.fill('#sec-cap-expires', '120000'); await k.btn(d, '关闭').click();
    const c = k.dlg(p, '放弃未保存的修改'); await c.waitFor({ timeout: 5000 }); await k.btn(c, '继续编辑').click(); t.must(await val('#sec-cap-expires') === '120000', '填的数没了');
    await k.btn(d, '保存配置').click(); await k.wait(() => (k.setting('security.captcha') || {}).capExpiresMs === 120000, 8000, () => '数据库里是 ' + JSON.stringify(k.setting('security.captcha')));
    d = await drawer('captcha', '人机验证'); await k.btn(d, '展开高级参数').click(); t.must(await val('#sec-cap-expires') === '120000', '刷新后变成 ' + await val('#sec-cap-expires'));
  });
  await k.step('47 脚本白名单：保存失败时填的域名还在，改对后能存', async () => {
    k.expect(/INVALID_DOMAIN/); const d = await drawer('csp-whitelist', '外部脚本白名单'); await p.fill('#sec-csp-input', 'https://10.0.0.8'); await k.btn(d, '添加').click(); await k.toast(p, /域名格式不正确/); const v = await val('#sec-csp-input'); t.must(v === 'https://10.0.0.8', `输入框变成「${v}」`);
    await p.fill('#sec-csp-input', 'https://static.example.com'); await k.btn(d, '添加').click(); await k.toast(p, /已保存/); t.must(k.setting('security.csp').domains.join() === 'https://static.example.com', JSON.stringify(k.setting('security.csp'))); t.must(await val('#sec-csp-input') === '', '存好后没清空');
  });

  await k.step('12 直接打开改密码页：有「同时收回远程 MCP 授权」，勾上后令牌真的收回，新密码能登录', async () => {
    const change = async (from, to, mcp) => {
      await k.go(p, '/admin/change-password'); await p.locator('#sec-cp-new').waitFor();
      if (mcp) { const c = p.locator('label.admin-checkbox', { hasText: '同时收回远程 MCP 授权' }); t.must(await c.count() === 1, '页面上没有这一项'); await k.check(c); }
      await p.fill('#sec-cp-current', from); await p.fill('#sec-cp-new', to); await p.fill('#sec-cp-confirm', to); await k.btn(p, '保存并重新登录').click(); await p.waitForURL((u) => u.pathname === '/login', { timeout: 15000 });
    };
    k.expect(/401|UNAUTHORIZED|LOGIN_REQUIRED/); await change(t.PASS, 'Next-Pass-456', true); t.must(!(k.setting('mcp.tokens') || []).length, '令牌还在'); await t.login(p, 'Next-Pass-456'); await change('Next-Pass-456', t.PASS, false); await t.login(p);
  });
});
