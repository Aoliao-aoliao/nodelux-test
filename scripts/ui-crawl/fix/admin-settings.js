// 数据与存储：立即备份、备份进度断了、上传恢复被反向代理拦下、恢复后面板没起来
const fs = require('fs');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), S = '/admin/settings#tab-database', JOB = '**/api/admin/database-backups/jobs/*';
  const files = () => (fs.existsSync(t.D + '/data/backups') ? fs.readdirSync(t.D + '/data/backups', { withFileTypes: true }) : []).filter((x) => x.isFile() && /\.db(\.gz)?$/.test(x.name)).length;
  const open = async () => { await k.go(p, S); await k.btn(p, '立即备份').waitFor(); };

  await k.step('24 立即备份：没备份完之前按钮是灰的，点不出第二份', async () => {
    let hold = true; await p.route(JOB, async (r) => { const x = await r.fetch(), j = await x.json(); if (hold) Object.assign(j.data, { status: 'running', progress: 40, message: '正在备份' }); await r.fulfill({ response: x, json: j }); });
    await open(); const l = k.spy(p, /\/database-backups$/), n0 = files(); await k.btn(p, '立即备份').click(); await t.reauth(p, 1500); await k.toast(p, '已开始备份'); await p.waitForTimeout(3500);
    const b = p.locator('button:visible', { hasText: /立即备份|备份中/ }).last(), x = `${(await b.innerText()).trim()}${await b.isEnabled() ? '（能点）' : '（灰的）'}`; await b.click({ force: true, timeout: 2000 }).catch(() => {}); await p.waitForTimeout(800);
    t.must(l.length === 1, `备份没完时按钮是「${x}」，又发出了第 ${l.length} 次备份`); t.must(/备份中…（灰的）/.test(x), '按钮是「' + x + '」'); hold = false; await k.toast(p, '备份已完成', 20000); await p.unroute(JOB); l.stop();
    await k.wait(() => k.btn(p, '立即备份').isEnabled(), 5000, '备份完按钮还是灰的'); t.must(files() === n0 + 1, `多了 ${files() - n0} 个备份文件`);
  });

  await k.step('25 备份时连不上面板：进度条收起来，说明备份可能还在进行', async () => {
    k.expect(/database-backups\/jobs/); await open(); await p.route(JOB, (r) => r.abort()); await k.btn(p, '立即备份').click(); await t.reauth(p, 1500); await k.toast(p, '已开始备份'); await k.btn(p, /^备份管理/).click(); const d = k.dlg(p, '备份管理'); await d.locator('h3', { hasText: '备份文件' }).waitFor();
    const m = await k.toast(p, '备份可能还在进行，稍后刷新备份列表查看', 30000); const s = (await d.innerText()).replace(/\s+/g, ' '); t.must(!/数据库备份任务|执行中|排队/.test(s), '进度条还停在那里：' + s.slice(0, 400)); await p.unroute(JOB); return m;
  });

  await k.step('28 上传恢复时反向代理返回 413：说明要改 Nginx 的哪一行', async () => {
    k.expect(/413/); await open(); await p.route('**/admin/db/restore/upload/chunk*', (r) => r.fulfill({ status: 413, contentType: 'text/html', body: '<html><h1>413 Request Entity Too Large</h1></html>' }));
    const c = p.waitForEvent('filechooser'); await k.btn(p, '恢复').click(); await (await c).setFiles({ name: 'old.db', mimeType: 'application/octet-stream', buffer: Buffer.alloc(200000, 1) }); await t.reauth(p, 1500);
    const s = await t.until(p, /分片上传失败[^。]{0,120}/, 15000); await p.unroute('**/admin/db/restore/upload/chunk*'); t.must(/client_max_body_size 16m/.test(s[0]), '写的是 ' + s[0]); return s[0].slice(0, 90);
  });

  await k.step('新 恢复确认窗口里连点两下「恢复」：只提交一次', async () => {
    const U = /\/admin\/db\/restore$/; let n = 0, free; const gate = new Promise((r) => { free = r; }); await p.route(U, async (r) => { n++; await gate; await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: false, error: '测试用，没有真的恢复' }) }); });
    await open(); await t.api(p, '/api/admin/v1/auth/reauth', { secret: t.PASS }); await k.btn(p, /^备份管理/).click(); await k.dlg(p, '备份管理').locator('button[aria-label=恢复]').first().click(); const c = k.dlg(p, '不可逆替换为所选备份'); await c.waitFor({ timeout: 40000 });
    await k.btn(c, '恢复').dblclick(); await k.wait(() => n, 15000, '点了恢复没有提交'); await p.waitForTimeout(2500); free();
    await t.until(p, /测试用，没有真的恢复/); await p.unroute(U); // 等假的回应到了再撤：早一步的话，拦着的请求会漏到面板上，真的恢复起来
    t.must(n === 1, `提交了 ${n} 次，后一次会被当成预检已失效`);
  });

  // 这个面板没有系统服务看着，恢复时退出后不会自己起来，正好用来看提示。面板停了，所以放最后
  await k.step('27 恢复后面板没再起来：两分钟后写明用 nlx status 和 nlx logs 查', async () => {
    k.expect(/./); await open(); await k.btn(p, /^备份管理/).click(); const d = k.dlg(p, '备份管理'); await d.locator('button[aria-label=恢复]').first().click(); const c = k.dlg(p, '不可逆替换为所选备份'); await c.waitFor({ timeout: 40000 }); await k.btn(c, '恢复').click(); await t.reauth(p, 5000);
    const s = await t.until(p, /(备份已准备好|未收到结果)[^。]{0,40}没?未?在 2 分钟内重新启动。.{0,120}/, 170000); t.must(/nlx status 和 nlx logs/.test(s[0]), '写的是 ' + s[0]); return s[0].slice(0, 120);
  });
});
