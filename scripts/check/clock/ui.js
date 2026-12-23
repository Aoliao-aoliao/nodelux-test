// 在跨完日期的当天用真浏览器打开各个页面：有没有报错，带日期的字对不对；服务器编辑页点「+1 期」「+1 年」算到哪天。
// 浏览器的时间和时区跟着系统走。用法：node ui.js <面板地址> <密码> <任务 JSON 文件>；结果按行打印，由 run.py 核对。
const { launch, context } = require('../../ui-crawl/browser');
const [B, PASS, FILE] = process.argv.slice(2), job = JSON.parse(require('fs').readFileSync(FILE, 'utf8'));
const out = (k, ...v) => console.log([k, ...v].join('\t'));
const DATE = /\d{4}\s*[-/年.]\s*\d{1,2}|\d{1,2}\s*[-/月]\s*\d{1,2}|\d+\s*(天|个月|年)|今天|昨天|明天|今日|本月|上月|今年|去年|到期|过期|逾期|周[一二三四五六日]|\d{1,2}:\d{2}/;
(async () => {
  const b = await launch(), c = await context(b, { viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' }), p = await c.newPage();
  p.setDefaultTimeout(15000);
  let errs = [];
  p.on('pageerror', (e) => errs.push('脚本报错 ' + e.message.slice(0, 200)));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('控制台报错 ' + m.text().slice(0, 200)); });
  p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(B)) errs.push(r.status() + ' ' + r.url().replace(B, '').slice(0, 140)); });
  out('时间', await p.evaluate(() => new Date().toString()));
  await p.goto(B + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  await p.evaluate(async () => { const t = (await (await fetch('/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/)[1]; await fetch('/api/admin/v1/auth/second-factor/reminder/actions/snooze', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': t }, body: '{}' }); });
  await p.evaluate(() => localStorage.setItem('servers_list_view_' + (location.port || '3000'), 'resource'));
  errs = [];
  const texts = () => p.evaluate(() => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), seen = [];
    while (w.nextNode()) { const e = w.currentNode.parentElement; if (e && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName) && e.checkVisibility()) { const t = w.currentNode.nodeValue.replace(/\s+/g, ' ').trim(); if (t) seen.push(t); } }
    for (const i of document.querySelectorAll('input')) if (i.value && i.checkVisibility()) seen.push('[' + (i.id || i.name) + '=' + i.value + ']');
    return seen;
  });
  const shot = async (n) => { if (!job.shots) return; const x = (await p.screenshot({ type: 'jpeg', quality: 45, fullPage: n === '节点详情' })).toString('base64'); for (let i = 0; i < x.length; i += 6000) out('图', n, i / 6000, x.slice(i, i + 6000)); };
  for (const [name, path] of job.pages || []) {
    try {
      await p.goto(B + path, { waitUntil: 'load' }); await p.waitForTimeout(3500);
      for (let y = 0; y < 4; y++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(250); }
      if (name === '账单报告') for (const t of ['30 天续费预计（CNY）', '12 个月续费预计（CNY）']) out('数', t, await p.getByText(t, { exact: true }).first().evaluate((e) => {
        while (e.parentElement && !/[¥￥]\s*[\d,.]+/.test(e.innerText)) e = e.parentElement;
        return e.innerText.match(/[¥￥]\s*[\d,.]+/)[0];
      }));
      const ts = await texts();
      for (const t of [...new Set(ts.filter((t) => DATE.test(t)))].slice(0, 120)) out('字', name, t.slice(0, 160));
      out('页', name, ts.length); await p.mouse.wheel(0, -9000); await p.waitForTimeout(300); await shot(name);
    } catch (e) { errs.push('没打开：' + e.message.split('\n')[0]); }
    for (const e of new Set(errs)) out('错', name, e); errs = [];
  }
  const cell = async (sid, k) => { // 离得远的卡片只有空壳，滚到跟前才画出来
    await p.locator(`.server-card[data-sid="${sid}"]`).scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    return (await p.locator(`[id="${sid}_${k}"]`).innerText()).replace(/\s+/g, ' ').trim();
  };
  if (job.home) { // 首页卡片上的字。at 有几个时刻就看几次，中间不刷新
    await p.goto(B + '/', { waitUntil: 'load' }); await p.waitForTimeout(2000);
    for (const at of job.home.at) {
      await p.waitForTimeout(Math.max(0, at * 1000 - Date.now()));
      for (const [name, sid, k] of job.home.cells) out('卡', name, k, await cell(sid, k).catch((e) => e.message.split('\n')[0]));
    }
  }
  for (const [name, sid, clicks] of job.renew || []) {
    try {
      await p.goto(B + '/admin/servers/' + sid + '#billing', { waitUntil: 'load' });
      const i = p.locator('#srv-billing-expire-date'), g = p.getByRole('group', { name: '快捷续期' });
      await i.waitFor(); const from = await i.inputValue(), got = [];
      for (const t of clicks) { await g.getByRole('button', { name: t, exact: true }).click(); await p.waitForTimeout(150); got.push(await i.inputValue()); }
      out('续', name, from, got.join(' '));
    } catch (e) { out('错', '编辑 ' + name, e.message.split('\n')[0]); }
    for (const e of new Set(errs)) out('错', '编辑 ' + name, e); errs = [];
  }
  for (const [name, sid] of job.range || []) { // 编辑页上写的流量周期从哪天到哪天
    await p.goto(B + '/admin/servers/' + sid + '#billing', { waitUntil: 'load' });
    out('期', name, await p.locator('[data-traffic-period-range]').filter({ hasNotText: '—' }).innerText().catch((e) => e.message.split('\n')[0]));
  }
  if (job.add) try { // 加一台新节点，只填价格，不填到期时间
    await p.goto(B + '/admin/servers/add?mode=manual', { waitUntil: 'load' }); await p.fill('#srv-name', '页面新加'); await p.getByRole('switch', { name: '开启仅记录模式' }).click();
    await p.getByText('账单与流量', { exact: true }).first().click(); await p.fill('#srv-billing-price', '10'); await p.waitForTimeout(500);
    out('字', '添加服务器', await p.locator('#srv-billing-expire-date').getAttribute('placeholder'));
    await p.getByRole('button', { name: '添加服务器', exact: true }).last().click(); await p.waitForTimeout(3000);
  } catch (e) { errs.push('没加上：' + e.message.split('\n')[0]); }
  for (const e of new Set(errs)) out('错', '添加服务器', e);
  await b.close();
})().catch((e) => { out('错', '没跑完', e.message.split('\n')[0]); process.exit(1); });
