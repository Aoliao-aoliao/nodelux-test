// 手动诊断和文件管理：测到一半切走两分钟，回来能看到结果；TCPing 目标自己带端口时用它的，目标列表点开了收得起来；iperf3 的时长写明是秒；
// 往文件管理里拖文件夹时写明不支持，一起拖进来的文件照样上传；新建目录时列表正在刷新也不会点了没反应。
const fs = require('fs');
require('./lib')(async (t) => {
  const p = await t.open(), S = t.SID, tcp = p.locator('section[aria-label=TCPing]'), perf = p.locator('section[aria-label=iperf3]'), tidy = async (x) => (await x.innerText()).replace(/\s+/g, ' ');
  const go = async (hash, re) => { await p.goto('about:blank'); await p.goto(`${t.BASE}/stats/${S}/#${hash}`); await t.until(p, re, 20000); await p.waitForTimeout(1500); };
  const last = (kind) => { const r = t.rows(`select status, params, result from agent_tasks where kind='${kind}' order by created_at desc, rowid desc limit 1`)[0]; return r && { status: r.status, params: JSON.parse(r.params), result: r.result && JSON.parse(r.result) }; };
  const count = (kind) => t.rows(`select count(*) n from agent_tasks where kind='${kind}'`)[0].n, tool = (n) => p.locator('button.md-nav').filter({ hasText: n }).click();
  const startTcp = async (host, port, times) => { await tcp.locator('[aria-label="目标域名或 IP"]').fill(host); if (port) await tcp.locator('[aria-label="端口"]').fill(port); await tcp.locator('[aria-label="探测次数"]').fill(times); await p.keyboard.press('Escape'); const n = count('tcping'); await t.btn(tcp, /^开始测试$/).click(); return n; };
  const startPerf = async (sec) => { await perf.locator('.md-host input').fill('127.0.0.1'); const n = perf.locator('.md-iperf-fields input[type=number]'); await n.nth(0).fill('15202'); await n.nth(1).fill(sec); const c = count('iperf3'); await t.btn(perf, /^开始测试$/).click(); return c; };

  await t.step('TCPing 目标右边的箭头：点开后点别处、按 ESC 都能收起，选一项照样填进去', async () => {
    await go('manual-diagnosis/tcping', /TCPing/); const arrow = tcp.locator('button[aria-label="预设与历史目标"]'), list = p.locator('.md-target-menu'), bad = [], open = async () => { await arrow.click(); await list.waitFor(); }, gone = async (w) => { await p.waitForTimeout(600); if (await list.count()) { bad.push(w); await arrow.click(); await list.waitFor({ state: 'detached' }); } };
    await open(); await tcp.locator('h3').click(); await gone('点别处'); await open(); await p.keyboard.press('Escape'); await gone('按 ESC'); t.must(!bad.length, bad.join('、') + '收不起来');
    await open(); await arrow.click(); await list.waitFor({ state: 'detached' }); await open(); const x = list.locator('.md-target-choice').first(), w = (await x.locator('span').innerText()).trim(); await x.click(); await list.waitFor({ state: 'detached' });
    const v = await tcp.locator('[aria-label="目标域名或 IP"]').inputValue() + ':' + await tcp.locator('[aria-label="端口"]').inputValue(); t.must(v === w, `选的是 ${w}，填进去的是 ${v}`); return v;
  });
  await t.step('15 TCPing 目标写成 127.0.0.1:18141、端口框里还留着别的端口，按目标里的端口测', async () => {
    await go('manual-diagnosis/tcping', /TCPing/); await startTcp('127.0.0.1:18141', '443', '3'); await t.wait(async () => /3 ?\/ ?3/.test(await tidy(tcp)), async () => '没有测出 3/3：' + (await tidy(tcp)).slice(0, 400), 30000);
    const v = await tcp.locator('[aria-label="端口"]').inputValue(), k = last('tcping').params; t.must(v === '18141', '端口框没有跟着变，还是 ' + v); t.must(k.host === '127.0.0.1' && k.port === 18141, '实际测的是 ' + JSON.stringify(k)); return `测的是 ${k.host}:${k.port}`;
  });
  await t.step('26 iperf3 的时长写明是秒，填几秒就测几秒，超过 60 秒的确认也写秒', async () => {
    await go('manual-diagnosis/iperf3', /带宽测试/); const lab = (await perf.locator('.md-iperf-fields label').filter({ has: p.locator('input[max="3600"]') }).innerText()).trim(); t.must(/时长/.test(lab) && /秒/.test(lab) && !/次数/.test(lab), '填时长的框写的是「' + lab + '」');
    await startPerf('3'); await t.wait(async () => /是否成功 ?(成功|失败)/.test(await tidy(perf)), async () => '没有结果：' + (await tidy(perf)).slice(0, 400), 45000); const s = await tidy(perf), k = last('iperf3').params, iv = s.match(/总区间 ?([\d.]+)-([\d.]+)/); t.must(k.time === 3, '实际测的是 ' + JSON.stringify(k)); t.must(iv && Math.round(iv[2]) === 3, '总区间不是 3 秒：' + s.slice(0, 300));
    await perf.locator('input[max="3600"]').fill('61'); const c = (await perf.locator('.md-checks').innerText()).replace(/\s+/g, ' '); t.must(/超过 60 秒/.test(c), '勾选项写的是「' + c + '」'); await t.btn(perf, /^开始测试$/).click(); await t.wait(async () => /超过 60 秒的测试需要二次确认/.test(await tidy(perf)), '没勾确认也开始测了'); return lab;
  });
  await t.step('8 TCPing、iperf3 测到一半切到「概况」两分钟，回来都有结果', async () => {
    await go('manual-diagnosis/tcping', /TCPing/); const a = await startTcp('127.0.0.1', '18141', '4'); await t.wait(() => count('tcping') > a, 'TCPing 没有下发'); await tool('iperf3'); await perf.waitFor(); const b = await startPerf('4'); await t.wait(() => count('iperf3') > b, 'iperf3 没有下发');
    await p.locator('.stat-tab[data-tab="status"]:visible').click(); await t.until(p, /处理器/); t.must(!/是否成功 ?成功/.test(await t.text(p)), '切走之前就已经出结果了'); await p.waitForTimeout(125000);
    t.must(last('tcping').status === 'done' && last('iperf3').status === 'done', '探针没有测完：' + last('tcping').status + ' / ' + last('iperf3').status);
    const x = t.btn(p, /^手动诊断$/); if (!(await x.count())) await p.locator('.stat-tools-trigger:visible').click(); await x.click(); await perf.waitFor(); const bad = [];
    await t.wait(async () => /是否成功 ?成功/.test(await tidy(perf)), '').catch(async () => bad.push('iperf3：' + (await perf.locator('p').allInnerTexts()).join(' ').slice(0, 160)));
    await tool('TCPing'); await tcp.waitFor(); await t.wait(async () => /4 ?\/ ?4/.test(await tidy(tcp)), '').catch(async () => bad.push('TCPing：' + (await tcp.locator('[role=alert],[role=status]').allInnerTexts()).join(' ').replace(/\s+/g, ' ').slice(0, 160))); t.must(!bad.length, '探针早就测完了，回来看到的是 ' + bad.join('；'));
  });

  await t.step('14 往文件管理里拖文件夹：写明不支持，一起拖的文件照样传上去', async () => {
    const from = '/tmp/nlx-drop', to = '/tmp/nlx-up', body = 'hello 你好\n'; fs.mkdirSync(from + '/一个文件夹', { recursive: true }); fs.writeFileSync(from + '/一个文件夹/里面的.txt', 'x'); fs.writeFileSync(from + '/说明.txt', body); fs.mkdirSync(to, { recursive: true });
    await go('terminal', /连接/); await p.locator('button[aria-label="文件管理"]').click(); const s = p.locator('section[aria-label="文件管理"]'); await s.waitFor(); await t.wait(async () => /\d+ 项/.test(await s.locator('.sftp-status').innerText()), async () => '目录没有打开：' + (await tidy(s)).slice(0, 300), 30000);
    await s.locator('input[aria-label="目录路径"]').fill(to); await s.locator('input[aria-label="目录路径"]').press('Enter'); await t.wait(async () => /空目录/.test(await tidy(s)), '没有进到空文件夹');
    const r = await s.locator('.sftp-file-list').boundingBox(), c = await p.context().newCDPSession(p); for (const type of ['dragEnter', 'dragOver', 'drop']) await c.send('Input.dispatchDragEvent', { type, x: r.x + r.width / 2, y: r.y + 60, data: { items: [], files: [from + '/一个文件夹', from + '/说明.txt'], dragOperationsMask: 1 } });
    await t.wait(() => fs.existsSync(to + '/说明.txt'), async () => '一起拖的文件没有传上去：' + (await tidy(s)).slice(0, 300)); const w = await t.text(p); t.must(/一个文件夹：读不出这个文件（不支持上传文件夹）/.test(w), '没有写明不支持文件夹：' + (w.match(/.{0,20}一个文件夹：.{0,120}/)?.[0] || w.slice(-200)));
    t.must(fs.readFileSync(to + '/说明.txt', 'utf8') === body, '传上去的内容不对'); await t.wait(async () => /上传了 1 \/ 2，一个文件夹：读不出这个文件/.test(await tidy(s)), async () => '状态写的是 ' + await s.locator('.sftp-status').innerText());
  });

  await t.step('新建目录：列表还在重新读的时候按钮先不能点，读完再点能建成', async () => {
    const to = '/tmp/nlx-up', made = to + '/慢一点', url = /\/sftp\/servers\/[^/]+\/list/; fs.mkdirSync(to, { recursive: true }); fs.rmSync(made, { recursive: true, force: true });
    await go('terminal', /连接/); await p.locator('button[aria-label="文件管理"]').click(); const s = p.locator('section[aria-label="文件管理"]'), path = s.locator('input[aria-label="目录路径"]'), state = () => s.locator('.sftp-status').innerText(); await t.wait(async () => /\d+ 项/.test(await state()), '目录没有打开', 30000);
    await path.fill(to); await path.press('Enter'); await t.wait(async () => (await path.inputValue()) === to && /\d+ 项/.test(await state()), '没有进到 ' + to); await s.locator('button[aria-label="新建目录"]').click(); const d = p.getByRole('dialog').filter({ hasText: '目录名称' }), b = d.locator('button[type=submit]'); await d.locator('input').fill('慢一点');
    let free, asked = 0; const gate = new Promise((r) => { free = r; }); await p.route(url, async (r) => { asked++; await gate; await r.continue().catch(() => {}); }); await t.hide(p, true); await t.hide(p, false); await t.wait(() => asked, '切回这个标签页没有重新读列表'); const off = await b.isDisabled(); if (!off) await b.click();
    await p.waitForTimeout(800); const early = fs.existsSync(made); free(); await p.unroute(url); t.must(off || early, '列表还在读的时候按钮能点，点了没有反应'); await t.wait(async () => !(await b.isDisabled()), '列表读完了，按钮还是不能点'); await b.click(); await t.wait(() => fs.existsSync(made), async () => '没有建成：' + await state()); await d.waitFor({ state: 'detached' });
  });

  // 打开文件管理，进到 to 这个文件夹
  const files = async (to) => {
    await go('terminal', /连接/); await p.locator('button[aria-label="文件管理"]').click(); const s = p.locator('section[aria-label="文件管理"]'), path = s.locator('input[aria-label="目录路径"]'), state = () => s.locator('.sftp-status').innerText(); await t.wait(async () => /\d+ 项/.test(await state()), '目录没有打开', 30000);
    const got = p.waitForResponse((r) => /\/sftp\/servers\/[^/]+\/list/.test(r.url()) && r.url().includes(encodeURIComponent(to))); await path.fill(to); await path.press('Enter'); await got; await t.wait(async () => /\d+ 项/.test(await state()), async () => `没有进到 ${to}：` + await state()); return s;
  };
  await t.step('新 名字后面带空格的文件：删的是它自己，不是同名不带空格的那个', async () => {
    const to = '/tmp/nlx-space', keep = to + '/记录.txt', gone = to + '/记录.txt '; fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(keep, '要留着的'); fs.writeFileSync(gone, '要删的');
    const s = await files(to), row = s.locator('.sftp-file-row').filter({ has: p.locator('input[aria-label="选择 记录.txt "]') }); await row.locator('.sftp-size').click(); /* 用鼠标的电脑上没有勾选框，点这一行就是选中 */ await s.locator('button[aria-label="删除选中"]').click(); const d = p.getByRole('dialog').filter({ hasText: '删除 1 个项目' }); await d.waitFor(); await t.btn(d, /^删除$/).click();
    await t.wait(() => !fs.existsSync(gone), () => '带空格的还在' + (fs.existsSync(keep) ? '' : '，不带空格的那个却没了')); await d.waitFor({ state: 'detached' }); t.must(fs.existsSync(keep) && fs.readFileSync(keep, 'utf8') === '要留着的', '不带空格的那个被删了');
  });
  await t.step('新 列表正在刷新的时候选好了文件：照样传上去', async () => {
    const to = '/tmp/nlx-pick', f = to + '/手机里选的.txt', url = /\/sftp\/servers\/[^/]+\/list/; fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true }); const s = await files(to);
    let free, asked = 0; const gate = new Promise((r) => { free = r; }); await p.route(url, async (r) => { asked++; await gate; await r.continue().catch(() => {}); }); await t.hide(p, true); await t.hide(p, false); await t.wait(() => asked, '切回这个标签页没有重新读列表');
    try { await s.locator('input[type=file][aria-label="上传文件"]').setInputFiles({ name: '手机里选的.txt', mimeType: 'text/plain', buffer: Buffer.from('照片') }); await t.wait(() => fs.existsSync(f) && fs.readFileSync(f, 'utf8') === '照片', async () => '选好的文件没有传上去，状态写的是 ' + await s.locator('.sftp-status').innerText()); } finally { free(); await p.unroute(url); }
  });
  await t.step('新 节点一直没有回应：等了十秒就写明等了多久、什么时候会停，有结果了照常显示', async () => {
    const to = '/tmp/nlx-wait', url = /\/sftp\/servers\/[^/]+\/(list|stat)/, slow = (what) => new RegExp(`^${what}，已经等了 1[05] 秒还没有回应。节点卡住的话，40 秒左右会自动停下$`); fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(to + '/一个文件.txt', 'x');
    const s = await files(to), state = async () => (await s.locator('.sftp-status').innerText()).trim();
    const held = async (what, click, look) => { // 点了以后一直不给结果：五秒时还是原来那句，十秒以后写明等了多久；放行以后照常
      let free, asked = 0; const gate = new Promise((r) => { free = r; }); await p.route(url, async (r) => { asked++; await gate; await r.continue().catch(() => {}); });
      try { await click(); await t.wait(() => asked, what + '：没有去读'); await p.waitForTimeout(5000); const early = await state(); t.must(early === what, `才等了五秒，状态写的是 ${early}`); await t.wait(async () => slow(what).test(await state()), async () => `等了十几秒，状态写的是 ${await state()}`, 14000); await look?.(); } finally { free(); await p.unroute(url); }
      await t.wait(async () => (await state()) === '1 项', async () => `${what}有结果以后，状态写的是 ${await state()}`);
    };
    const shots = async () => { fs.mkdirSync('out', { recursive: true }); for (const [width, height] of [[390, 844], [1440, 1000]]) { await p.setViewportSize({ width, height }); await p.waitForTimeout(500); await s.screenshot({ path: `out/sftp-wait-${width}.png` }); } }; // 留两张截图，看长的那句在手机和电脑上怎么换行
    await held('正在刷新', () => s.locator('button[aria-label="刷新"]').click(), shots);
    await s.locator('.sftp-file-row').first().locator('.sftp-size').click(); await held('正在读取文件信息', () => s.locator('button[aria-label="文件信息"]').click());
  });
});
