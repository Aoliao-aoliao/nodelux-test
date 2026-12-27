// 照普通用户的点法在后台填设置、点保存；是不是真的生效，由 e2e-savedui.sh 接着查。
// 用法：node saved-setup.js <面板地址> <后台密码> passphrase <口令>
//                                                 | task                       新建定时备份，什么都不改直接保存
//                                                 | webdav <地址> <用户名> <密码>  不动启用开关，填好点「保存并检测」
//                                                 | storage                    看「数据与存储」页怎么写
//                                                 | direction <节点编号> <IPv6>  改这台的流量统计方向（本期校准过的），顺便看自动识别到的 IPv6 显示了没有
const { launch, context } = require('./browser');
const [B, PASS, MODE, ...ARG] = process.argv.slice(2);
let bad = 0, page; const must = (ok, name, got) => { if (!ok) bad++; console.log(`  ${ok ? '对' : '不对'} ${name}${ok || got === undefined ? '' : '：' + String(got).replace(/\s+/g, ' ').slice(0, 300)}`); };
(async () => {
  const b = await launch();
  const p = await (await context(b, { viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })).newPage(); p.setDefaultTimeout(15000); page = p;
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  const seen = async (t, ms = 15000) => p.getByText(t).first().waitFor({ timeout: ms }).then(() => true, () => false);
  const btn = (name) => p.getByRole('button', { name });
  const tab = async (name) => { await p.goto(B + '/admin/settings'); await p.getByRole('tab', { name, exact: true }).first().click(); await p.waitForTimeout(1200); };
  const drawer = () => p.getByRole('dialog').last();
  if (MODE === 'passphrase') {
    await tab('安全与访问');
    const mode = p.getByRole('radio', { name: /口令模式/ }), entry = p.getByText('站点访问', { exact: true });
    for (let i = 0; i < await entry.count() && !await mode.isVisible(); i++) { await entry.nth(i).click().catch(() => {}); await p.waitForTimeout(1200); }
    await mode.click();
    await p.fill('#sec-ac-passphrase', ARG[0]); await p.fill('#sec-ac-passphrase-confirm', ARG[0]);
    await btn('保存口令').click(); must(await seen('已切到口令模式'), '提示已经切到口令模式');
  } else if (MODE === 'task') {
    await p.goto(B + '/admin/scheduled-tasks'); await btn(/新建任务/).first().click();
    const box = p.locator('#st-webdav-input'); await box.waitFor();
    must(await box.isChecked().catch(async () => (await box.getAttribute('aria-checked')) === 'true'), '「同步 WebDAV」默认勾着');
    must(await seen(/WebDAV 还没启用/), '旁边写明 WebDAV 还没启用，现在只存在本机', await drawer().innerText());
    await drawer().getByRole('button', { name: /^(创建|保存|新建)/ }).last().click(); await p.waitForTimeout(2000);
    must(await seen(/只存本机/), '任务列表写明只存本机', await p.locator('main').innerText().catch(() => ''));
  } else if (MODE === 'webdav') {
    await tab('数据与存储'); await btn(/备份管理/).first().click();
    if (!await p.locator('#st-webdav-url').isVisible().catch(() => false)) await p.getByText('WebDAV 连接设置').first().click();
    await p.locator('#st-webdav-url').waitFor(); await p.waitForTimeout(800);
    await p.fill('#st-webdav-url', ARG[0]); await p.fill('#st-webdav-user', ARG[1]); await p.fill('#st-webdav-pass', ARG[2]);
    await btn('保存并检测').click();
    const pw = p.locator('#admin-reauth-password'); await pw.waitFor({ timeout: 10000 }).catch(() => 0);
    must(await pw.isVisible().catch(() => false), '换备份地址要先再验证身份');
    if (await pw.isVisible().catch(() => false)) { await pw.fill(PASS); await pw.press('Enter'); }
    must(await seen('WebDAV 连接正常'), '提示 WebDAV 连接正常', await p.locator('body').innerText());
  } else if (MODE === 'direction') {
    const dir = (name) => p.getByRole('radiogroup', { name: '流量统计方向' }).getByRole('radio', { name, exact: true }), note = p.locator('[data-traffic-direction-notice]');
    const edit = async (name) => { await p.goto(`${B}/admin/servers/${ARG[0]}`); await p.getByRole('tab', { name }).first().click(); }; // 编辑页就是这个地址，后面没有 /edit
    const open = async () => { await edit(/账单与流量/); await dir('双向').waitFor(); await p.waitForTimeout(2000); };
    await edit(/基本信息/); const v6 = p.locator('#srv-ipv6'); await v6.waitFor();
    must(await v6.inputValue() === ARG[1], '编辑页的「IPv6 地址」显示自动识别到的地址', await v6.inputValue() || '是空的');
    const save = () => btn('保存修改').locator('visible=true').first().click(); // 顶上和底下各有一个，点哪个都一样
    await v6.fill(` ${ARG[1]} `); await save(); // 面板存的和填的不完全一样（留空时会填上探针报的，这里是去掉空格）：输入框要跟着换
    for (let i = 0; i < 40 && await v6.inputValue() !== ARG[1]; i++) await p.waitForTimeout(250);
    must(await v6.inputValue() === ARG[1], '存完以后，输入框里是面板存下来的地址', JSON.stringify(await v6.inputValue()));
    must(!await p.locator('[data-tab-dirty]').count(), '存完以后不再提示有没保存的修改');
    await open(); must(!await note.count(), '没改方向时不提醒');
    await dir('仅出站').click(); must(await note.waitFor({ timeout: 8000 }).then(() => true, () => false), '改了方向，提醒本期已用不会重算', await p.locator('main').innerText());
    await dir('双向').click(); await p.waitForTimeout(600); must(!await note.count(), '改回原来的就不提醒了');
    await dir('仅出站').click(); await save(); // 提示弹出来才是真的存好了
    must(await p.locator('.ds-toast[data-type=success]', { hasText: '已保存' }).first().waitFor().then(() => true, () => false), '点「保存修改」，提示已保存', (await p.locator('.ds-toast').allInnerTexts()).join('；') || '什么提示都没有');
    await open(); must(await dir('仅出站').getAttribute('aria-checked') === 'true' && !await note.count(), '存好以后按新方向显示，不再提醒', await p.locator('main').innerText());
    await p.goto(B + '/admin/servers'); const row = p.locator(`tr[data-server-sid="${ARG[0]}"]`).first(); await row.waitFor();
    const text = async (sel) => (await row.locator(sel).allInnerTexts()).join('；').trim(), all = await row.innerText();
    must(await text('[data-protocol-badge]') === '双栈', '服务器列表里标着「双栈」', all);
    must(await text('[data-row-ipv6]') === ARG[1], '服务器列表里 IPv4 下面写着 IPv6 地址', all);
  } else {
    await tab('数据与存储'); console.log('页面：' + (await p.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 1500));
  }
  must(!errs.length, '页面没有报错', errs.join('；'));
  await b.close(); console.log(bad ? `有 ${bad} 项不对` : '全部正常');
})().catch(async (e) => {
  console.log('没跑完：' + e.message.replace(/\s+/g, ' ').slice(0, 1200));
  if (page) console.log(`当时的页面：${page.url()} ` + (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1500));
  process.exit(1);
});
