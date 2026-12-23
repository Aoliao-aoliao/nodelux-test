// 「添加到主屏幕」：用真 Chrome 按手机的样子打开首页，浏览器要认为能添加，提示要弹出来，名字和图标要对。
// 用法：node pwa.js <面板地址> <站点名称> <临时目录>
const { chromium } = require('playwright-core');
const [B, NAME, DIR] = process.argv.slice(2);
let bad = 0; const must = (ok, name, got) => { if (!ok) bad++; console.log(`  ${ok ? '对' : '不对'} ${name}${got === undefined ? '' : '：' + got}`); };
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' };
(async () => {
  // 无痕窗口里不能添加，所以要用带用户目录的普通窗口
  const c = await chromium.launchPersistentContext(DIR + '/chrome', { ...phone, headless: false, executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--bypass-app-banner-engagement-checks'] });
  const p = c.pages()[0] || await c.newPage(), cdp = await c.newCDPSession(p);
  await p.goto(B + '/', { waitUntil: 'networkidle' }); await p.touchscreen.tap(200, 500);
  const { installabilityErrors: e } = await cdp.send('Page.getInstallabilityErrors');
  must(e.length === 0, '浏览器认为可以添加', e.map(x => x.errorId).join('，') || '没有问题');
  const box = p.locator('.ds-install'); await box.waitFor({ timeout: 20000 }).catch(() => {});
  const t = await box.isVisible() ? (await box.innerText()).replace(/\s+/g, ' ') : '没有出现';
  must(t.includes(`添加 ${NAME} 到主屏幕`) && t.includes('暂不添加'), '安卓：提示弹出来，带站点名称', t);
  if (await box.isVisible()) {
    await box.getByText('暂不添加').click(); await p.waitForTimeout(500); const gone = !await box.isVisible();
    await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(6000);
    must(gone && !await box.isVisible(), '点「暂不添加」后关掉，刷新也不再出现');
  }
  await c.close();
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const ip = await (await b.newContext({ ...phone, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' })).newPage();
  await ip.goto(B + '/', { waitUntil: 'networkidle' }); await ip.waitForTimeout(5000);
  const it = await ip.locator('.ds-install').isVisible() ? (await ip.locator('.ds-install').innerText()).replace(/\s+/g, ' ') : '没有出现';
  must(it.includes(`添加 ${NAME} 到主屏幕`) && it.includes('Safari'), '苹果：提示用 Safari 的分享按钮添加', it);
  const w = await ip.evaluate(async () => { const i = new Image(); i.src = document.querySelector('link[rel="apple-touch-icon"]').href; await i.decode(); return i.naturalWidth; });
  must(w >= 180, '苹果桌面图标够清楚', w + ' 像素');
  const d = await (await b.newContext({ viewport: { width: 1366, height: 800 } })).newPage(); await d.goto(B + '/', { waitUntil: 'networkidle' }); await d.waitForTimeout(5000);
  must(!await d.locator('.ds-install').isVisible(), '电脑上不弹');
  await b.close(); console.log(bad ? `有 ${bad} 项不对` : '全部正常');
})().catch(e => { console.log('没跑完：' + e.message); process.exit(1); });
