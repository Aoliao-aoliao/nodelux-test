// 某个旧版浏览器一打开页面就崩溃时，用来找是哪种写法引起的：先逐样去掉（容器查询、:has、混色……）再打开，看还崩不崩；
// 是混色（color-mix）引起的话，再一处一处单独留着试，列出是哪几条样式。
// 用旧版 Playwright 镜像跑（plan.js 里的 crash:1.32.3-focal）。用法：node crash.js <面板地址> <密码>；BROWSER 默认 webkit
const pw = require('playwright-core'), fs = require('fs');
const [,, BASE] = process.argv, NAME = process.env.BROWSER && process.env.BROWSER !== 'chromium' ? process.env.BROWSER : 'webkit';
const T0 = Date.now(), LIMIT = Number(process.env.LIMIT_MS || 14 * 60000), late = () => Date.now() - T0 > LIMIT;
const sid = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const cookies = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => ({ name: x[5], value: x[6], domain: '127.0.0.1', path: '/' }));
const css = (f) => ({ css: f }), drop = (re) => css((s) => s.replace(re, ''));
const MIX = /color-mix\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, CUR = (m) => /currentcolor/i.test(m);
const VARIANTS = {
  不跑脚本: { js: false }, 不要样式: css(() => ''),
  不要容器查询: css((s) => s.replace(/@container[^{]*\{/g, '@media (min-width:99999px){')), '不要 :has': css((s) => s.replace(/:has\(/g, ':where(')),
  不要毛玻璃: drop(/(-webkit-)?backdrop-filter:[^;}]*/g), 不要动画: drop(/(?<=[{;])(-webkit-)?(animation|transition)(-[a-z]+)?:[^;}]*/g),
  '不要 contain': drop(/(?<=[{;])(contain|content-visibility|contain-intrinsic-size):[^;}]*/g), 不要遮罩: drop(/(?<=[{;])(-webkit-)?mask(-[a-z]+)?:[^;}]*/g),
  不要画布: { init: () => { HTMLCanvasElement.prototype.getContext = () => null; } }, 不要长连接: { init: () => { window.WebSocket = function () { throw new Error('关掉了'); }; } },
  不要混色: css((s) => s.replace(MIX, 'red')), '不要带 currentColor 的混色': css((s) => s.replace(MIX, (m) => CUR(m) ? 'red' : m)), '只留带 currentColor 的混色': css((s) => s.replace(MIX, (m) => CUR(m) ? m : 'red')),
};
let ver = '';
const crash = async (u, v = {}) => {
  const b = await pw[NAME].launch(); ver = b.version(); let dead = false;
  try {
    const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', javaScriptEnabled: v.js !== false }); await c.addCookies(cookies); if (v.init) await c.addInitScript(v.init);
    if (v.css) await c.route(/\.css(\?|$)/, async (t) => { const a = await t.fetch(); await t.fulfill({ response: a, body: v.css(await a.text(), t.request().url()) }); });
    const p = await c.newPage(); p.on('crash', () => { dead = true; });
    await p.goto(BASE + u, { waitUntil: 'load', timeout: 30000 }).catch((e) => { if (/crash|closed/i.test(e.message)) dead = true; });
    for (let i = 0; i < 14 && !dead; i++) { await new Promise((f) => setTimeout(f, 250)); if (v.js !== false) await p.evaluate(() => 1).catch(() => { dead = true; }); }
  } catch (e) { dead = `出错 ${e.message.split('\n')[0]}`; }
  await b.close().catch(() => {}); return dead;
};
(async () => {
  const PAGES = ['/', `/stats/${sid}/#status`, `/stats/${sid}/#network-quality`, `/stats/${sid}/#terminal`, '/admin/dashboard'], bad = new Map(); let n = 0;
  for (const u of PAGES) {
    const at = u.replace(sid, '@sid'), dead = await crash(u); console.log(`${dead ? '崩溃' : '没事'}  ${NAME} ${ver} ${at}`); if (!dead) continue; n++;
    if (n === 1) for (const [name, v] of Object.entries(VARIANTS)) console.log(`  ${await crash(u, v) ? '崩溃' : '没事'}  ${name}`);
    if (await crash(u, VARIANTS['不要混色'])) continue;
    const list = [], seen = new Set(); await crash(u, css((s, f) => { if (!seen.has(f)) { seen.add(f); let i = 0; s.replace(MIX, (m, at0) => { const a = s.lastIndexOf('{', at0), b = Math.max(s.lastIndexOf('}', a - 1), s.lastIndexOf('{', a - 1)); list.push({ f, i: i++, cur: CUR(m), rule: `${s.slice(b + 1, a).slice(0, 90)} { ${s.slice(Math.max(a, s.lastIndexOf(';', at0)) + 1, at0 + m.length)} }` }); return m; }); } return s.replace(MIX, 'red'); }));
    const todo = list.filter((x) => x.cur).concat(process.env.ALL ? list.filter((x) => !x.cur) : []); let k = 0, hits = 0;
    await Promise.all([1, 2, 3, 4].map(async () => { while (k < todo.length && !late()) { const x = todo[k++]; if (await crash(u, css((s, f) => { let i = 0; return s.replace(MIX, (m) => (f === x.f && i++ === x.i) ? m : 'red'); }))) { hits++; (bad.get(x.rule) || bad.set(x.rule, []).get(x.rule)).push(at); } } }));
    console.log(`  单独留一处混色：试了 ${k} 处，${hits} 处会崩${late() ? '（时间到了）' : ''}`);
  }
  for (const [r, us] of bad) console.log(`FOUND [崩溃] ${NAME} ${ver} | ${r} | ${us.join('、')}`);
  console.log(`结果：${PAGES.length} 页里 ${n} 页一打开就崩溃`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
