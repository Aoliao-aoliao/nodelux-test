// 控制台、账单报告、商家：在线状态时间轴、离线节点、续费日历、版本分布、补标签、找不到的页面
const { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), p = await k.open(), sid = Object.fromEntries(t.rows('select sid,name from servers').map((x) => [x.name, x.sid])), HK = sid['香港机'], real = Object.keys(sid).find((n) => sid[n] === t.SID);
  const flat = async (l) => (await l.innerText()).replace(/\s+/g, ' '), DAY = 86400, today = Math.floor((Date.now() / 1000 + 8 * 3600) / DAY) * DAY - 8 * 3600; // 今天零点（北京时间）
  const date = (s) => new Date((s + 8 * 3600) * 1000).toISOString().slice(0, 10), agent = (sig) => execFileSync('sudo', ['pkill', sig, '-f', `[r]un --config ${t.D}/agent.json`]);
  const T0 = Date.now(), lg = (x) => console.log('  调试 ' + (Date.now() - T0) + ' ' + x); p.on('pageerror', (e) => lg('页面报错 ' + e.message)); p.on('console', (m) => m.type() === 'error' && lg('控制台 ' + m.text().slice(0, 300)));
  const st = async (x) => lg(x + ' ' + await p.evaluate(() => { const b = document.querySelector('[data-timeline-scroll-toggle]'), v = document.querySelector('.dash-tl-viewport'); return JSON.stringify({ pressed: b && b.getAttribute('aria-pressed'), text: b && b.innerText, rect: b && b.getBoundingClientRect().toJSON(), view: v && v.getBoundingClientRect().toJSON(), hover: !!(v && v.matches(':hover')), dialogs: document.querySelectorAll('[role=dialog]').length, tips: [...document.querySelectorAll('[class*=tooltip],[role=tooltip]')].map((e) => e.className + ':' + e.innerText).slice(0, 3), n: document.querySelectorAll('#timeline').length }); }).catch((e) => String(e)));
  // 时间轴是滚到那里才加载的；「解锁滚动」要鼠标移上去才出现
  const line = async () => { await k.go(p, '/admin/dashboard'); const l = p.locator('#timeline'); await k.wait(async () => { await l.locator('[data-range="30d"]').click({ timeout: 3000 }); return true; }, 20000); await l.locator(`button[data-timeline-day][data-sid="${HK}"]`).first().waitFor(); const v = l.locator('.dash-tl-viewport'), b = l.locator('[data-timeline-scroll-toggle]'); await v.scrollIntoViewIfNeeded(); const x = await v.boundingBox(); await st('滚到'); await p.mouse.move(x.x + 40, x.y + 40); await st('移上去'); if (await b.getAttribute('aria-pressed') !== 'true') await b.click(); await st('点了解锁'); await p.waitForTimeout(500); await st('半秒后'); return l; };

  await k.step('甲12 30 天视图点没掉过线的一天：写「没有掉线记录」；点掉线那天才列出那一次', async () => {
    const l = await line(), cell = (n) => l.locator(`button[data-timeline-day][data-sid="${HK}"][data-day="${today - n * DAY}"]`), look = async (n) => { await st('点之前'); await cell(n).click(); await st('点了格子'); const d = k.dlg(p, '主机掉线明细'); await d.waitFor(); await k.wait(async () => !(await d.locator('[aria-busy=true]').count()), 10000, '一直在读取'); const s = await flat(d); await k.btn(d, '关闭').click(); await d.waitFor({ state: 'hidden' }); return s; };
    t.must(await cell(3).getAttribute('data-level') === 'normal' && await cell(5).getAttribute('data-level') !== 'normal', `3 天前是 ${await cell(3).getAttribute('data-level')}，5 天前是 ${await cell(5).getAttribute('data-level')}`); const bad = await look(5); t.must(/总掉线 1 次/.test(bad), '掉线那天写的是 ' + bad.slice(0, 300)); const s = await look(3); t.must(/此时段没有掉线记录/.test(s), '没掉线那天却写着 ' + s.slice(0, 300));
  });

  await k.step('甲13 按住 Ctrl 滚轮缩放时间轴：只缩放时间轴，浏览器的整页缩放被拦住', async () => {
    const l = await line(), v = l.locator('.dash-tl-viewport'), info = l.locator('[data-timeline-info]'), before = await flat(info); await p.evaluate(() => { window.__w = []; window.addEventListener('wheel', (e) => window.__w.push(e.defaultPrevented)); });
    await v.scrollIntoViewIfNeeded(); const b = await v.boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.keyboard.down('Control'); for (let i = 0; i < 3; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(200); } await p.keyboard.up('Control'); await p.waitForTimeout(800);
    const w = await p.evaluate(() => window.__w); t.must(w.length, '滚轮没有传到页面'); t.must(await flat(info) !== before || await l.locator('[data-timeline-reset]').count(), '时间轴没有缩放：' + before); t.must(w.every(Boolean), `滚了 ${w.length} 下，只拦住 ${w.filter(Boolean).length} 下，整个网页会一起变大`);
  });

});
