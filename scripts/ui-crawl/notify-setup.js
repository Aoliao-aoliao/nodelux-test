// 照着文档在页面上配 Telegram。
// 用法：node notify-setup.js <面板地址> <后台密码> <假 Telegram 地址> first|off
//   first  第一次配置：只填 Token、Chat ID、API 地址，点「发送测试」，不动启用开关，也不点「保存设置」
//   off    把启用开关关掉再点「发送测试」
const { chromium } = require('playwright-core');
const [B, PASS, TG, MODE] = process.argv.slice(2);
let bad = 0; const must = (ok, name, got) => { if (!ok) bad++; console.log(`  ${ok ? '对' : '不对'} ${name}${ok || got === undefined ? '' : '：' + got}`); };
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })).newPage(); p.setDefaultTimeout(15000);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  await p.goto(B + '/admin/notification');
  const tile = p.locator('[data-notif-channel=telegram]'), sw = p.getByRole('switch', { name: '启用 Telegram 通知' });
  const seen = async (t, ms = 15000) => p.getByText(t).first().waitFor({ timeout: ms }).then(() => true, () => false);
  const open = async () => { await tile.locator('[data-open-channel-drawer]').click(); await sw.waitFor(); };
  const close = async () => { await p.getByRole('button', { name: '取消', exact: true }).last().click(); await sw.waitFor({ state: 'detached' }); };
  await tile.waitFor();
  if (MODE === 'first') {
    must(await seen('还没有通知渠道，告警发不出去'), '没配渠道时，页面提醒告警发不出去');
    must(await seen('跟随默认，发不出去'), '没配渠道时，规则列表里也写明发不出去');
    must((await tile.innerText()).includes('未配置'), '卡片写着未配置', await tile.innerText());
    await open(); must(await p.locator('[role=switch][aria-label="启用 Telegram 通知"][aria-checked=true]').waitFor({ timeout: 5000 }).then(() => true, () => false), '第一次配置时，启用开关默认是开的'); // 窗口刚打开时先显示空表单，等读到配置再看
    await p.fill('#notif-tg-token', '123456:TEST'); await p.fill('#notif-tg-chatIds', '10001'); await p.fill('#notif-tg-baseApiUrl', TG);
    await p.getByRole('button', { name: '发送测试' }).click(); must(await seen('测试通知已发送'), '提示测试已发送');
    await close(); await p.reload(); await tile.waitFor(); await p.waitForTimeout(2000);
    must((await tile.innerText()).includes('已启用'), '卡片写着已启用', await tile.innerText());
    must(!await p.getByText('发不出去').first().isVisible(), '配好后提醒消失');
  } else {
    await open(); await sw.click(); must(await seen('没打开时只能发测试'), '开关旁边说明关掉的后果');
    await p.getByRole('button', { name: '发送测试' }).click(); must(await seen('告警还不会发'), '测试发出去了，但提醒告警还不会发');
    await close(); await p.reload(); await tile.waitFor(); await p.waitForTimeout(2000);
    must((await tile.innerText()).includes('已填好，未启用'), '卡片写着已填好、未启用', await tile.innerText());
    must(await seen('渠道已填好，但没有启用'), '页面提醒没有启用');
  }
  must(!errs.length, '页面没有报错', errs.join('；'));
  await b.close(); console.log(bad ? `有 ${bad} 项不对` : '全部正常');
})().catch((e) => { console.log('没跑完：' + e.message); process.exit(1); });
