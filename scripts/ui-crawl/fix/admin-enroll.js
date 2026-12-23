// 安装被控 Agent：授权选永久、重新生成、刷新后还能撤销、撤销后以前复制的命令也作废。每次都真的拿授权去装一台
const fs = require('fs'), { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), P = '/admin/autodiscovery', p = await k.open(), box = p.locator('.aud-command-row');
  const list = () => t.rows('select id,token,target_sid,expires_at from enrollments'), made = async (x) => (await t.api(p, '/api/admin/v1/node-enrollments', x)).data;
  // 用这条授权登记一台新机器（换一个机器编号，不然会被当成重装原来那台）；装得上返回 true
  let n = 0;
  const join = (token) => { const d = `/tmp/etc-${++n}`; fs.mkdirSync(d, { recursive: true }); fs.copyFileSync('/etc/os-release', d + '/os-release'); fs.writeFileSync(d + '/machine-id', require('crypto').randomBytes(16).toString('hex'));
    try { execFileSync(t.BIN + '/nodelux-agent-linux-amd64', ['register', '--panel', t.BASE, '--key', token, '--config', d + '/agent.json'], { stdio: 'pipe', env: { ...process.env, HOST_ETC: d, HOST_SYS: d } }); return true; } catch (e) { if (!/注册失败/.test(String(e.stderr))) throw e; return false; } };
  const copy = async () => { await k.btn(box, '复制').click(); await k.toast(p, /(永久安装授权|安装命令)已复制/); const s = await p.evaluate(() => navigator.clipboard.readText()), e = list().find((x) => s.includes(x.token)); t.must(e, '复制的命令里没有能用的授权：' + s.slice(0, 160)); return e; };
  const go = async () => { await k.go(p, P); await box.waitFor(); await p.waitForTimeout(1500); };

  await k.step('甲1 安装授权选「永久」：复制出来的命令真的不过期，也装得上', async () => {
    await go(); await k.btn(p, '接入设置').click(); const d = k.dlg(p, '接入设置'); await k.check(d.locator('label.admin-checkbox', { hasText: '永久' })); await k.btn(d, '保存').click(); await k.toast(p, '接入设置已保存'); await k.btn(d, '关闭').click(); await d.waitFor({ state: 'hidden' });
    const e = await copy(), s = (await p.locator('[aria-label=当前接入设置]').innerText()).replace(/\s+/g, ' '); t.must(/永久有效/.test(s), '页面写的是 ' + s); t.must(e.expires_at === 0, `页面写着永久有效，其实 ${Math.round((e.expires_at - Date.now() / 1000) / 60)} 分钟后就过期`); t.must((await t.api(p, '/api/admin/v1/node-enrollments/' + e.id)).data.permanent === true, '接口说不是永久'); t.must(join(e.token), '装不上');
  });

  await k.step('甲2 点「重新生成」：以前复制的命令马上不能用，新的能用', async () => {
    await go(); const a = await copy(); await box.locator('button[aria-label=重新生成安装授权]').click(); await k.toast(p, '已生成新的安装授权'); await p.waitForTimeout(1600); const b = await copy(); t.must(b.id !== a.id, '还是原来那条'); t.must(join(b.token), '新命令装不上'); t.must(!join(a.token), '旧命令还能装上一台服务器');
  });

  await k.step('甲3 刷新页面后「撤销安装授权」还在，点了真的作废', async () => {
    await go(); const e = await copy(); await p.reload(); await box.waitFor(); await p.waitForTimeout(3000); const b = k.btn(box, '撤销安装授权'); t.must(await b.count(), '刷新后按钮没了，没法撤销'); await b.click(); await k.btn(k.dlg(p, '撤销当前安装授权'), '撤销').click(); await k.toast(p, '已撤销安装授权'); t.must(!join(e.token), '撤销后还能装上'); await b.waitFor({ state: 'hidden' });
  });

  await k.step('甲4 撤销：以前复制过、还没过期的命令一起作废；单独给一台节点生成的不受影响', async () => {
    const hk = t.rows("select sid from servers where name='香港机'")[0].sid, old = await made({ validityMinutes: 60 }), own = await made({ validityMinutes: 60, targetSid: hk }); await go(); const e = await copy(); await k.btn(box, '撤销安装授权').click(); await k.btn(k.dlg(p, '撤销当前安装授权'), '撤销').click(); await k.toast(p, '已撤销安装授权');
    t.must(!join(e.token), '刚撤销的还能装上'); t.must(!join(old.token), '以前复制过的那条命令还能装上服务器'); t.must(join(own.token), '给香港机单独生成的也不能用了');
  });

  await k.step('甲14 新接入节点的详情：名字那一栏写「节点名称」，值和列表里一样', async () => {
    await k.go(p, P); await p.locator('[role=tab]:visible', { hasText: '已发现' }).click(); const r = p.locator('tr.aud-table-row').first(); await r.waitFor(); const n = (await r.locator('.aud-node-name').innerText()).trim(); await k.btn(r, '详情').click(); const x = k.dlg(p).locator('.aud-detail-item').first(); await x.waitFor(); const s = (await x.innerText()).replace(/\s+/g, ' ').trim(); t.must(s === '节点名称 ' + n, `列表里叫 ${n}，详情里写的是 ${s}`); return s;
  });
});
