// 弹窗的毛玻璃有没有把后面的内容糊住：糊不住的话两层字叠在一起，看不清。
// 浏览器自带的截图画不出毛玻璃（火狐、WebKit 都是），所以在虚拟屏幕（Xvfb，DISPLAY 由 box.sh 设好）上开真窗口，截整个屏幕。
// 做法：在页面最底下垫一层黑白细条纹，打开弹窗，看弹窗空白处还看不看得出条纹。用法：node glass.js <面板地址>
const pw = require('playwright-core'), { PNG } = require('pngjs'), fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE] = process.argv, OUT = process.env.OUT || '.', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookies = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => ({ name: x[5], value: x[6], domain: '127.0.0.1', path: '/' }));
const STRIPES = 'position:fixed;inset:0;z-index:0;pointer-events:none;background:repeating-linear-gradient(90deg,#000 0 6px,#fff 6px 12px)';
const shot = (f) => { execFileSync('import', ['-window', 'root', f]); return PNG.sync.read(fs.readFileSync(f)); };
// 一横条里最亮和最暗差多少（0–255）
const spread = (img, x0, x1, y) => { let lo = 255, hi = 0; for (let x = Math.round(x0); x < x1; x++) { const i = (Math.round(y) * img.width + x) * 4, v = 0.21 * img.data[i] + 0.72 * img.data[i + 1] + 0.07 * img.data[i + 2]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return Math.round(hi - lo); };
(async () => {
  let bad = 0; for (const name of (process.env.BROWSERS || 'chromium,firefox,webkit').split(',')) {
    let b; try { b = await pw[name].launch({ headless: false, ...(name === 'chromium' ? { executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-position=0,0'] } : {}) }); } catch (e) { console.log(`  ${name} 开不了窗口：${e.message.split('\n')[0]}`); continue; }
    for (const [view, width, height] of [['手机宽度', 420, 760], ['电脑宽度', 1240, 760]]) try {
      const c = await b.newContext({ viewport: { width, height }, locale: 'zh-CN' }), p = await c.newPage();
      // 屏幕上哪里是网页的左上角：先开一张纯绿的页面找出来
      await p.setContent('<body style="margin:0;background:#0f0">'); await sleep(1500); const g = shot(`${OUT}/tmp.png`); let ox = -1, oy = -1; for (let i = 0; i < g.width * g.height && ox < 0; i++) if (g.data[i * 4 + 1] > 240 && g.data[i * 4] < 40 && g.data[i * 4 + 2] < 40) { ox = i % g.width; oy = Math.floor(i / g.width); }
      if (ox < 0) throw new Error('屏幕上没找到网页');
      const plain = async (glass) => { await p.setContent(`<body style="margin:0"><div style="${STRIPES}"></div><div style="position:fixed;inset:40px;${glass ? '-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)' : ''}"></div>`); await sleep(1500); return spread(shot(`${OUT}/tmp.png`), ox + 80, ox + width - 80, oy + height / 2); };
      const no = await plain(false), yes = await plain(true); if (yes > 40) { console.log(`  ${name} ${view}：这里画不出毛玻璃（条纹 ${no} → ${yes}），没法判断`); await c.close(); continue; }
      await c.addCookies(cookies); const out = [];
      for (const dark of [true, false]) {
        await p.goto(BASE + '/login'); await p.evaluate((m) => localStorage.setItem('theme_mode', m), dark ? 'dark' : 'light'); await p.goto(BASE + '/admin/settings#tab-maintenance', { waitUntil: 'load' });
        const d = p.locator('.ds-dialog:visible').last(); await d.waitFor(); await p.evaluate((s) => { const x = document.createElement('div'); x.style.cssText = s; document.body.prepend(x); }, STRIPES); await sleep(5000);
        const r = await d.boundingBox(), f = `${OUT}/${name}_${width}_${dark ? 'dark' : 'light'}.png`, v = spread(shot(f), ox + r.x + 24, ox + r.x + r.width - 24, oy + Math.min(r.y + r.height, height) - 14); out.push(`${dark ? '夜间' : '日间'} ${v}`);
        if (v > 40) { bad++; console.log(`FOUND [看不清] ${name} ${view} ${dark ? '夜间' : '日间'} | 弹窗后面的条纹还看得清：明暗差 ${v}`); }
      }
      console.log(`  ${name} ${view}：条纹 ${no}，普通毛玻璃盖住后 ${yes}，弹窗盖住后 ${out.join('、')}`); await c.close();
    } catch (e) { console.log(`FOUND [脚本] ${name} ${view} | ${e.message.split('\n')[0]}`); }
    await b.close();
  }
  console.log(`结果：发现 ${bad} 条`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
