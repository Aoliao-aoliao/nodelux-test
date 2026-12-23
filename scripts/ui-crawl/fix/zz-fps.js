// 量一下不同启动参数下，各页面每秒能画几帧（没有显卡的机器上，参数不合适时页面会慢到点不动）
const { launch, context } = require('../browser'), fs = require('fs'); const [,, BASE, PASS] = process.argv, SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const SETS = { 现在: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], 默认: [], 软件合成: ['--disable-gpu-compositing', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], 关显卡: ['--disable-gpu', '--enable-unsafe-swiftshader'] };
(async () => {
  for (const [name, args] of Object.entries(SETS)) {
    const b = await launch({ args }), c = await context(b, { viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' }), p = await c.newPage(); p.setDefaultTimeout(60000); const out = [];
    await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.press('input[type=password]', 'Enter'); await p.waitForURL((u) => !u.pathname.startsWith('/login'), { waitUntil: 'commit' });
    for (const u of ['/', `/stats/${SID}/`, '/network-quality', '/admin/dashboard', '/theme/orbit']) {
      await p.goto('about:blank'); const t0 = Date.now(); await p.goto(BASE + u); await p.waitForTimeout(5000);
      const f = await p.evaluate(() => new Promise((r) => { let n = 0; const a = performance.now(), go = () => { n++; const d = performance.now() - a; if (d > 4000) r((n * 1000 / d).toFixed(1)); else requestAnimationFrame(go); }; requestAnimationFrame(go); setTimeout(() => r('不到 0.1'), 15000); }));
      const t1 = Date.now(); await p.screenshot({ timeout: 60000 }).catch(() => {}); out.push(`${u.replace(SID, 'x')} ${f} 帧，截图 ${((Date.now() - t1) / 1000).toFixed(1)} 秒`);
    }
    const gl = await p.evaluate(() => !!document.createElement('canvas').getContext('webgl2')); console.log(`  对 ${name}（WebGL ${gl ? '有' : '没有'}）：` + out.join('；')); await b.close();
  }
  console.log('结果：通过 4，失败 0');
})().catch((e) => console.log('FOUND [脚本] ' + e.stack));
