// 数据与存储：SQLite 和 PostgreSQL 互相切换（失败的记录、切换成功后页面自己刷新）
const fs = require('fs'), { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), S = '/admin/settings#tab-database';
  const pg = (sql) => execFileSync('docker', ['exec', 'nlx-pg', 'psql', '-U', 'nlx', '-d', 'nlx', '-tAc', sql], { encoding: 'utf8' }).trim();
  const open = async () => { await k.go(p, S); await k.btn(p, '切换数据库').click(); const d = k.dlg(p, '数据库引擎与切换'); await d.locator('h3', { hasText: '执行切换' }).waitFor(); return d; };
  const text = async (d) => (await d.innerText()).replace(/\s+/g, ' '), last = async (d) => (await text(d)).split('最近一次切换').pop().trim().slice(0, 160);
  const mode = async () => (await t.api(p, '/admin/postgresql-status')).data.currentMode;
  const start = async (d, name) => { await k.btn(d, '切换到 ' + name).click(); await k.btn(k.dlg(p, '开始切换数据库'), '开始切换').click(); await t.reauth(p, 1500); };
  // 切换好以后面板马上重启，页面 2 秒问一次进度，经常问不到最后那句「准备重启」。这里固定成问不到
  const miss = () => p.route('**/admin/migration-progress*', async (r) => { const x = await r.fetch().catch(() => null); if (!x) return r.abort(); const j = await x.json().catch(() => null); if (!j) return r.fulfill({ response: x }); if (/准备重启/.test(j.data?.message || '')) Object.assign(j.data, { progress: 95, message: '正在复制数据' }); return r.fulfill({ response: x, json: j }); });

  await k.step('26 切换失败后，「最近一次切换」马上写失败和原因，不用刷新', async () => {
    const d = await open(); await k.set(k.sw(d, '启用 PostgreSQL 连接'), true); await d.locator('#st-pg-conn-str').fill('postgresql://nlx:Pg-Test-9@127.0.0.1:15432/nlx'); await k.btn(d, '解析填入').click(); await k.toast(p, '已解析连接字符串');
    await k.btn(d, '测试连接').click(); await t.reauth(p, 1500); await k.toast(p, '连接测试通过'); await k.btn(d, '保存连接').click(); await t.reauth(p, 1500); await k.toast(p, '已保存连接信息'); t.must(/暂无切换记录/.test(await last(d)), '一开始就有记录：' + await last(d));
    const dir = t.D + '/data/backups/protection'; fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o500); // 备份写不进去，切换就会失败
    try { await start(d, 'PostgreSQL'); await k.toast(p, '切换失败', 30000); await k.wait(async () => /失败/.test(await last(d)), 6000, async () => '页面还写着：' + await last(d)); } finally { fs.chmodSync(dir, 0o700); }
    t.must(/sqlite → postgresql/.test(await last(d)) && /备份当前数据库失败/.test(await last(d)), '写的是 ' + await last(d)); t.must(await mode() === 'sqlite', '失败后数据库变了'); return last(d);
  });

  await k.step('9 切换到 PostgreSQL 成功后页面自己刷新，数据都在', async () => {
    const want = t.rows('select count(*) n from servers')[0].n, d = await open(); await miss(); await p.evaluate(() => { window.__mark = 1; }); await start(d, 'PostgreSQL');
    await k.wait(async () => !(await p.evaluate(() => window.__mark).catch(() => 1)), 60000, async () => '一分钟后页面还没刷新，写着：' + (await text(d)).match(/切换期间暂停写入.*?(?=连接状态)/)?.[0]?.slice(60, 260));
    await p.unroute('**/admin/migration-progress*'); await k.wait(async () => await mode() === 'postgresql', 15000, '实际没有切过去'); const x = await open(); t.must(/PostgreSQL（独立服务）/.test(await text(x)), '页面写的当前数据库不对'); t.must(/成功/.test(await last(x)), '记录是 ' + await last(x));
    t.must(Number(pg('select count(*) from servers')) === want, `节点数原来 ${want}，现在 ${pg('select count(*) from servers')}`); await k.go(p, '/admin/servers'); await t.until(p, /香港机/); return `节点 ${want} 台`;
  });

  await k.step('9 再换回 SQLite：页面也自己刷新，中间改过的数据跟着回来', async () => {
    const r = await t.api(p, '/admin/groups/add', { name: '换库期间加的' }); t.must(r.success, JSON.stringify(r)); const d = await open(); await miss(); await p.evaluate(() => { window.__mark = 1; }); await start(d, 'SQLite');
    await k.wait(async () => !(await p.evaluate(() => window.__mark).catch(() => 1)), 60000, async () => '一分钟后页面还没刷新：' + (await text(d)).slice(-300)); await p.unroute('**/admin/migration-progress*');
    await k.wait(async () => await mode() === 'sqlite', 15000, '实际没有换回来'); t.must(t.rows("select count(*) n from groups where name='换库期间加的'")[0].n === 1, '换库期间加的分组没了');
  });
});
