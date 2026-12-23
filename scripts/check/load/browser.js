// 真浏览器打开首页、大屏、后台服务器列表等，量首屏时间、长任务（卡顿）、滚动帧率、内存和页面自己占的 CPU。
// 用法：node browser.js <面板地址> <密码> [每页停留秒数] [页面,页面…]
// 环境变量 WHY=1 把停留时页面的 CPU 花在哪列出来（脚本、布局、样式、绘制各多少，停掉动画后还剩多少）；SLOW=4 把浏览器的 CPU 放慢 4 倍、换成手机的屏幕（相当于便宜手机）；HOLD=60 每页打开后停留多少分钟看内存
const { chromium } = require('playwright-core');
const [,, BASE, PASS, STAY = '20', ONLY = ''] = process.argv;
const SLOW = Number(process.env.SLOW || 1), HOLD = Number(process.env.HOLD || 0);
const PAGES = [['首页', '/', 'guest'], ['大屏', '/theme/orbit', 'guest'], ['网络质量', '/network-quality', 'guest'], ['节点详情', '/stats/load000003/', 'guest'],
  ['后台服务器列表', '/admin/servers', 'admin'], ['后台仪表盘', '/admin/dashboard', 'admin'], ['后台监控', '/admin/monitor', 'admin']];
const init = () => {
  window.__m = { long: 0, longMax: 0, n: 0, lcp: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__m.long += e.duration; window.__m.n++; window.__m.longMax = Math.max(window.__m.longMax, e.duration); } }).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
};
// 停留期间主线程的时间花在哪：按事件名合计（扣掉里面包着的）
async function why(b, p, label) {
  await b.startTracing(p, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] });
  await p.waitForTimeout(6000);
  const ev = JSON.parse((await b.stopTracing()).toString()).traceEvents.filter((e) => e.ph === 'X');
  const by = {}; for (const e of ev) (by[e.pid + ':' + e.tid] ??= []).push(e);
  const busy = (l) => l.reduce((a, e) => a + (e.name === 'RunTask' ? e.dur : 0), 0);
  const main = Object.values(by).filter((l) => l.some((e) => e.name === 'UpdateLayoutTree' || e.name === 'FunctionCall' || e.name === 'PrePaint')).sort((x, y) => busy(y) - busy(x))[0] || [];
  main.sort((x, y) => x.ts - y.ts || y.dur - x.dur);
  const self = {}, cnt = {}, st = [];
  for (const e of main) {
    while (st.length && st.at(-1).ts + st.at(-1).dur <= e.ts) st.pop();
    if (st.length) self[st.at(-1).name] -= e.dur;
    self[e.name] = (self[e.name] || 0) + e.dur; cnt[e.name] = (cnt[e.name] || 0) + 1; st.push(e);
  }
  console.log(`    ${label}：` + Object.entries(self).sort((x, y) => y[1] - x[1]).slice(0, 9).map(([n, d]) => `${n} ${(d / 60000).toFixed(1)}%（每秒 ${(cnt[n] / 6).toFixed(0)} 次）`).join('，'));
}
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const mk = async (who) => {
    const c = await b.newContext({ locale: 'zh-CN', ...(SLOW > 1 ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
    if (who === 'admin') {
      const r = await c.request.post(BASE + '/login', { data: { originalPassword: PASS } });
      if (!r.ok()) console.log('登录没成功', r.status());
    }
    await c.addInitScript(init); return c;
  };
  const ctx = { guest: await mk('guest'), admin: await mk('admin') };
  console.log(`真浏览器（${SLOW > 1 ? `手机屏幕，CPU 放慢 ${SLOW} 倍` : '电脑屏幕'}，停留 ${STAY} 秒；没有显卡，首页的地球仪每秒画 24 次全靠 CPU，所以电脑屏幕上停留时的占用偏高）`);
  const rows = [];
  for (const [name, path, who] of PAGES) {
    if (ONLY && !ONLY.split(',').includes(name)) continue;
    const p = await ctx[who].newPage(); const errs = [];
    p.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
    p.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url().replace(BASE, '').slice(0, 80)); });
    const cdp = await ctx[who].newCDPSession(p); await cdp.send('Performance.enable');
    if (SLOW > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
    const met = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    const t0 = Date.now();
    await p.goto(BASE + path, { waitUntil: 'commit', timeout: 120000 }).catch((e) => errs.push('打不开 ' + String(e).slice(0, 80)));
    // 首屏：第一次出现节点名字（形如「亚太-001」）的时间
    let seen = await p.waitForFunction(() => /(国内|亚太|北美|欧洲|备用)-\d{3}/.test(document.body?.innerText || ''), null, { timeout: 90000, polling: 50 }).then(() => Date.now() - t0).catch(() => -1);
    await p.waitForTimeout(3000);
    const nav = await p.evaluate(() => ({ fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0), lcp: Math.round(window.__m.lcp), long: Math.round(window.__m.long), longMax: Math.round(window.__m.longMax) }));
    // 打开稳定以后：停留期间页面自己用了多少 CPU、有没有长任务
    const a = await met(); await p.evaluate(() => { window.__m.long = 0; window.__m.longMax = 0; window.__m.n = 0; });
    await p.waitForTimeout(Number(STAY) * 1000);
    const z = await met(); const idle = await p.evaluate(() => ({ ...window.__m }));
    if (process.env.WHY) {
      await why(b, p, '平时');
      const anim = await p.evaluate(() => { const c = {}; for (const a of document.getAnimations()) { const n = (a.animationName || a.transitionProperty || '脚本动画') + '@' + (a.effect?.target?.className?.toString?.().slice(0, 40) || ''); c[n] = (c[n] || 0) + 1; } return Object.entries(c).sort((x, y) => y[1] - x[1]).slice(0, 6); });
      console.log('    正在播放的动画：' + (anim.map(([n, k]) => `${n} ×${k}`).join('，') || '没有'));
      await p.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' }); await p.waitForTimeout(1500); await why(b, p, '停掉 CSS 动画');
      await p.evaluate(() => { window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; }); await p.waitForTimeout(500); await why(b, p, '再停掉逐帧脚本');
      await p.evaluate(() => { window.requestAnimationFrame = window.__raf; });
    }
    // 滚动 6 秒看帧率
    const fps = await p.evaluate(async () => {
      const el = [document.scrollingElement, ...document.querySelectorAll('main, [data-scroll], .overflow-auto, .overflow-y-auto')].filter((e) => e && e.scrollHeight > e.clientHeight + 50).sort((x, y) => y.scrollHeight - x.scrollHeight)[0] || document.scrollingElement;
      const gaps = []; let last = performance.now(), dir = 1; const end = last + 6000;
      await new Promise((ok) => { const f = (t) => { gaps.push(t - last); last = t; el.scrollTop += 40 * dir; if (el.scrollTop <= 0) dir = 1; else if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) dir = -1; t < end ? requestAnimationFrame(f) : ok(); }; requestAnimationFrame(f); });
      gaps.sort((x, y) => x - y);
      return { fps: Math.round(gaps.length / 6), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]), max: Math.round(gaps.at(-1)), h: el.scrollHeight };
    }).catch(() => ({}));
    const r = { 页面: name, 首次绘制: nav.fcp, 最大内容: nav.lcp, 看到节点: seen, 打开时长任务合计: nav.long, 最长一次: nav.longMax, 停留时CPU: ((z.TaskDuration - a.TaskDuration) / Number(STAY) * 100).toFixed(1) + '%（' + [['脚本', 'ScriptDuration'], ['布局', 'LayoutDuration'], ['样式', 'RecalcStyleDuration']].map(([n, k]) => n + ((z[k] - a[k]) / Number(STAY) * 100).toFixed(1)).join(' ') + '）',
      停留时长任务: `${idle.n} 次 最长 ${Math.round(idle.longMax)}`, 滚动帧率: `${fps.fps}（95% 的帧 ${fps.p95}ms，最长 ${fps.max}ms，页高 ${fps.h}）`, 元素数: z.Nodes, 内存MB: (z.JSHeapUsedSize / 1048576).toFixed(1) };
    console.log(Object.entries(r).map(([k, v]) => `${k} ${v}`).join(' | ') + (errs.length ? '  !! ' + [...new Set(errs)].slice(0, 5).join(' ; ') : ''));
    rows.push(r);
    if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/page-${rows.length}.png` }).catch(() => {});
    await p.close();
  }
  if (HOLD) { // 每个页面各开一个标签，一直开着，每 5 分钟记一次内存
    const tabs = [];
    for (const [name, path, who] of PAGES) {
      if (ONLY && !ONLY.split(',').includes(name)) continue;
      const p = await ctx[who].newPage(); await p.goto(BASE + path, { timeout: 120000 }).catch(() => {});
      const cdp = await ctx[who].newCDPSession(p); await cdp.send('Performance.enable'); await cdp.send('HeapProfiler.enable'); tabs.push({ name, p, cdp, log: [] });
    }
    await tabs[0].p.waitForTimeout(60000);
    for (let i = 0; i <= HOLD / 5; i++) {
      for (const t of tabs) {
        await t.cdp.send('HeapProfiler.collectGarbage').catch(() => {});
        const m = Object.fromEntries((await t.cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
        t.log.push([(m.JSHeapUsedSize / 1048576).toFixed(1), m.Nodes, m.JSEventListeners]);
      }
      console.log(`第 ${i * 5} 分钟 ` + tabs.map((t) => `${t.name} ${t.log.at(-1)[0]}MB/${t.log.at(-1)[1]}个元素/${t.log.at(-1)[2]}个监听`).join(' | '));
      if (i < HOLD / 5) await tabs[0].p.waitForTimeout(300000);
    }
    for (const t of tabs) console.log(`${t.name} 内存：${t.log.map((x) => x[0]).join(' → ')} MB`);
  }
  await b.close();
})().catch((e) => { console.log('脚本出错', e); process.exit(1); });
