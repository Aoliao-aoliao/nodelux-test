// 某个旧版浏览器一打开页面就崩溃时，用来找是哪种写法引起的：每次去掉一样（容器查询、:has、动画……）再打开，看还崩不崩。
// 用旧版 Playwright 镜像跑（plan.js 里的 crash:1.32.3-focal）。用法：node crash.js <面板地址> <密码>；BROWSER 默认 webkit
const pw = require('playwright-core'), fs = require('fs');
const [,, BASE] = process.argv, NAME = process.env.BROWSER && process.env.BROWSER !== 'chromium' ? process.env.BROWSER : 'webkit';
const sid = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const cookies = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => ({ name: x[5], value: x[6], domain: '127.0.0.1', path: '/' }));
const css = (f) => ({ css: f });
const VARIANTS = {
  原样: {}, 不跑脚本: { js: false }, 不要样式: css(() => ''),
  不要容器查询: css((s) => s.replace(/@container[^{]*\{/g, '@media (min-width:99999px){')),
  不要容器: css((s) => s.replace(/(?<=[{;])container(-type|-name)?:[^;}]*/g, '')),
  '不要 :has': css((s) => s.replace(/:has\(/g, ':where(')),
  不要毛玻璃: css((s) => s.replace(/(-webkit-)?backdrop-filter:[^;}]*/g, '')),
  '不要 color-mix': css((s) => s.replace(/color-mix\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, 'red')),
  不要动画: css((s) => s.replace(/(?<=[{;])(-webkit-)?(animation|transition)(-[a-z]+)?:[^;}]*/g, '')),
  '不要 contain': css((s) => s.replace(/(?<=[{;])(contain|content-visibility|contain-intrinsic-size):[^;}]*/g, '')),
  不要遮罩: css((s) => s.replace(/(?<=[{;])(-webkit-)?mask(-[a-z]+)?:[^;}]*/g, '')),
  不要网格子项: css((s) => s.replace(/subgrid/g, 'none')),
  不要画布: { init: () => { HTMLCanvasElement.prototype.getContext = () => null; } },
  '不要 WebGL': { init: () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k) { return /webgl/.test(k) ? null : g.apply(this, arguments); }; } },
  不要长连接: { init: () => { window.WebSocket = function () { throw new Error('关掉了'); }; } },
};
(async () => {
  for (const u of ['/', `/stats/${sid}/#terminal`, '/admin/dashboard']) {
    for (const [name, v] of Object.entries(VARIANTS)) {
      const b = await pw[NAME].launch(); let r = '没事';
      try {
        const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', javaScriptEnabled: v.js !== false }); await c.addCookies(cookies); if (v.init) await c.addInitScript(v.init);
        if (v.css) await c.route(/\.css(\?|$)/, async (t) => { const a = await t.fetch(); await t.fulfill({ response: a, body: v.css(await a.text()) }); });
        const p = await c.newPage(); let dead = false; p.on('crash', () => { dead = true; });
        await p.goto(BASE + u, { waitUntil: 'load', timeout: 30000 }).catch((e) => { if (/crash/i.test(e.message)) dead = true; }); for (let i = 0; i < 16 && !dead; i++) { await new Promise((f) => setTimeout(f, 250)); if (v.js !== false) await p.evaluate(() => 1).catch(() => { dead = true; }); }
        if (dead) r = '崩溃';
      } catch (e) { r = '出错 ' + e.message.split('\n')[0]; }
      console.log(`${r}  ${NAME} ${b.version()} ${u.replace(sid, '@sid')} ${name}`); await b.close().catch(() => {});
    }
  }
  console.log('结果：跑完');
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
