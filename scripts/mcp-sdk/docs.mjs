// 照文档「远程 MCP」那一页，在真浏览器里从头走一遍：启用、复制、生成 Token、单独设权限、看记录、撤销、改限额、停用。
import { chromium } from 'playwright-core';
import { E, PW, admin, dropGrants, errText, fromIP, grants, mcpSettings, note, ok, reauth } from './lib.mjs';
import { ts1 } from './sdk.mjs';

const U = E.url + '/mcp';
export async function docs() {
  console.log('== 照文档在后台走一遍');
  await fromIP('10.9.0.9');
  await reauth(); await dropGrants(); await mcpSettings({ enabled: false, readRatePerMinute: 120 });
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  let p;
  try {
    const cx = await b.newContext({ ignoreHTTPSErrors: true, locale: 'zh-CN', viewport: { width: 1400, height: 1000 } });
    await cx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: E.url });
    cx.setDefaultTimeout(15000);
    p = await cx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const btn = (name, at = p) => at.getByRole('button', { name, exact: true });
    const clip = () => p.evaluate(() => navigator.clipboard.readText());
    /** 弹出「验证身份」就填密码 */
    const sure = async () => { const q = p.locator('#admin-reauth-password'); try { await q.waitFor({ timeout: 4000 }); } catch { return false; } await q.fill(PW); await q.press('Enter'); return true; };
    const settings = async () => (await admin('GET', '/api/admin/v1/mcp')).data.settings;
    const row = (name) => p.locator('.sec-surface-box').filter({ hasText: name }).filter({ has: btn('撤销') }).last();

    await p.goto(E.url + '/login?redirect=%2Fadmin%2Fsecurity-settings');
    const pw = p.getByPlaceholder('输入管理员密码'); await pw.fill(PW); await pw.press('Enter');
    await p.locator('#sec-card-mcp').click();
    await btn('启用远程 MCP').click();
    note('点「启用远程 MCP」要先验证身份吗', await sure());
    await btn('停用 MCP').waitFor();
    ok('docs 「安全与访问 → 远程操作 → 远程 MCP」里能启用', (await settings()).enabled === true, await settings());

    await btn('复制配置引导').click(); await p.waitForTimeout(300);
    const guide = await clip(); note('配置引导', guide);
    ok('docs 「复制配置引导」：带 https 地址、说清类型和没有浏览器时怎么办', guide.includes(U) && guide.includes('Streamable HTTP') && guide.includes('Authorization: Bearer'), guide);
    await btn('复制端点').click(); await p.waitForTimeout(300);
    ok('docs 「复制端点」：就是后台地址加 /mcp', await clip() === U, await clip());

    // Token 备用连接
    /** 折叠的那一块没展开就点开（已经有 Token 时本来就是展开的） */
    const unfold = async (title, inside) => { if (!(await inside.isVisible())) await p.locator('summary', { hasText: title }).click(); };
    await unfold('Token 备用连接', p.getByLabel('MCP Token 名称'));
    await p.getByLabel('MCP Token 名称').fill('文档测试');
    await btn('生成 Token').click(); await sure();
    const token = await p.getByLabel('新生成的 MCP Token').inputValue();
    let c = await ts1.open({ token });
    const call = async (n, a = {}) => { try { return await c.call(n, a); } catch (e) { return { isError: true, text: errText(e) }; } };
    let r = await call('status');
    ok('docs 用「生成 Token」给的令牌连上，查到真实的节点数', !r.isError && r.structured.nodes === 2, r);

    // 单独设权限：执行命令关掉，默认的不变
    await btn('权限', row('文档测试')).click();
    await row('文档测试').getByText('自定义', { exact: true }).click(); await sure();
    const sw = row('文档测试').getByRole('switch', { name: '文档测试 执行命令' });
    await p.waitForFunction((el) => !el.disabled, await sw.elementHandle());
    await sw.click(); await sure();
    await p.waitForFunction((el) => el.getAttribute('aria-checked') === 'false' && !el.disabled, await sw.elementHandle());
    r = await call('run_command', { sid: E.sa, command: 'echo 1' });
    ok('docs 「权限 → 自定义」关掉「执行命令」：立即拦下，说「已拦截」', r.isError && r.text.includes('已拦截') && (await settings()).toolGroups.terminal === true, r);
    note('被拦下时说', r.text);
    await sw.click(); await sure();
    await p.waitForFunction((el) => el.getAttribute('aria-checked') === 'true' && !el.disabled, await sw.elementHandle());
    r = await call('run_command', { sid: E.sa, command: 'echo 又能用了' });
    ok('docs 重新打开后又能执行', r.text?.includes('又能用了'), r);

    await btn('调用记录', row('文档测试')).click();
    const table = row('文档测试').locator('table, [role=table]').first(); await table.waitFor();
    await p.waitForTimeout(500);
    const rec = await row('文档测试').innerText();
    ok('docs 「调用记录」：有刚才的命令和「已拦截」', rec.includes('echo 又能用了') && rec.includes('成功') && rec.includes('已拦截') && rec.includes('「执行命令」权限已关闭'), rec.slice(-400));

    await btn('撤销', row('文档测试')).click();
    await btn('撤销', p.locator('.admin-dialog-actions').last()).click();
    await row('文档测试').waitFor({ state: 'detached' });
    r = await call('status');
    ok('docs 「撤销」Token：客户端马上用不了', r.isError, r);
    await c.close().catch(() => {});

    // 浏览器授权的客户端出现在「已授权客户端」里
    const st = ts1.newStore(); c = await ts1.open({ store: st });
    r = await call('status');
    await p.reload(); await p.locator('#sec-card-mcp').click(); await row(st.name).waitFor();
    ok('docs 浏览器授权后，「已授权客户端」里能看到它', !r.isError && (await row(st.name).innerText()).includes('OAuth'), r);
    note('列表里写的是', (await row(st.name).innerText()).replace(/\s+/g, ' '));

    // 限额与失效
    await unfold('限额与失效', p.locator('#sec-mcp-read-rate'));
    const seen = await p.locator('#sec-mcp-read-rate').inputValue();
    await p.locator('#sec-mcp-read-rate').fill('150'); await btn('保存配额').click(); await sure();
    for (let i = 0; i < 20 && (await settings()).readRatePerMinute !== 150; i++) await p.waitForTimeout(250);
    ok('docs 「限额与失效」改完点「保存配额」生效', seen === '120' && (await settings()).readRatePerMinute === 150, [seen, (await settings()).readRatePerMinute]);

    // 停用再启用：授权还在，客户端不用重新授权
    await btn('停用 MCP').click(); await btn('启用远程 MCP').waitFor();
    r = await call('status');
    ok('docs 「停用 MCP」：客户端马上用不了，说得出原因', r.isError && r.text.includes('未启用'), r);
    await btn('启用远程 MCP').click(); await sure(); await btn('停用 MCP').waitFor();
    r = await call('status');
    ok('docs 再启用：原来的授权还在，接着能用', !r.isError && st.asked === 1 && (await grants()).length === 1, [r, st.asked]);
    await c.close().catch(() => {});
    ok('docs 后台页面没有报错', !errs.length, errs);
  } catch (e) {
    ok('docs 走完', false, `${e.message} ｜ 停在 ${p?.url()} ${(await p?.locator('body').innerText().catch(() => ''))?.slice(0, 800)}`);
  } finally { await b.close(); await reauth(); await dropGrants(); await mcpSettings({ enabled: true, readRatePerMinute: 10000 }); }
}
