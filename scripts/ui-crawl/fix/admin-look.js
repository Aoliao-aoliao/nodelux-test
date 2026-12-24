// 外观：只填图片地址、上传素材改名、测试链接、填充方式、大屏主题的说明、用着自制主题时的提示
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), P = '/admin/personalization', p = await k.open(), wp = () => (k.setting('personalization') || {}).wallpaper || {};
  // 一张纯色的 PNG
  const png = (w, h, rgb) => { const T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }), crc = (b) => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const part = (n, d) => { const b = Buffer.concat([Buffer.from(n), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); }, head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
    const row = Buffer.concat([Buffer.from([0]), ...Array(w).fill(Buffer.from(rgb))]); return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), part('IEND', Buffer.alloc(0))]); };
  const wall = async () => { await k.go(p, P); const sw = k.sw(p, '启用壁纸'); await k.set(sw, true); await sw.locator('xpath=ancestor::*[contains(@class,"admin-sg-cell")][1]').locator('button', { hasText: '设置' }).click(); const d = k.dlg(p, '图片或视频地址'); await d.locator('input[aria-label=壁纸地址]').waitFor(); return d; };
  const saved = () => k.toast(p, '已自动保存');
  // 访客打开首页，看背景实际用的是什么
  const seen = async (v) => { const g = await k.open({ guest: true }); await g.goto(t.BASE + '/'); return k.wait(() => g.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v), 15000, '首页没有背景'); };

  await k.step('36 只填一个图片地址：保存后访客首页马上用这张图，不用重启面板', async () => {
    fs.mkdirSync(t.D + '/data/media', { recursive: true }); fs.writeFileSync(t.D + '/data/media/wall.png', png(320, 80, [200, 30, 30])); t.must(!wp().url, '一开始就有壁纸：' + JSON.stringify(wp()));
    const d = await wall(); await d.locator('input[aria-label=壁纸地址]').fill('/media/wall.png'); await saved(); await k.wait(() => wp().url === '/media/wall.png', 5000, () => '数据库里是 ' + JSON.stringify(wp())); const x = await seen('--wallpaper-image'); t.must(x.includes('/media/wall.png'), '访客看到的还是 ' + x);
  });

  await k.step('38 上传素材时起了名字但没写扩展名：用原文件的扩展名，直接能用', async () => {
    const d = await wall(); await k.btn(d, '素材库').click(); const m = k.dlg(p, '选择或上传到'); await m.waitFor(); await m.locator('input[aria-label="上传文件名（可选）"]').fill('首页大图'); await m.locator('input[type=file]').setInputFiles({ name: 'IMG_0001.png', mimeType: 'image/png', buffer: png(64, 64, [30, 90, 200]) });
    await k.toast(p, '已上传并填充到通用壁纸'); await saved(); t.must(fs.existsSync(t.D + '/data/media/首页大图.png'), '文件夹里是 ' + fs.readdirSync(t.D + '/data/media')); t.must(decodeURIComponent(wp().url) === '/media/首页大图.png', '壁纸是 ' + wp().url); t.must(decodeURIComponent(await seen('--wallpaper-image')).includes('首页大图.png'), '访客没看到');
  });

  await k.step('37 测试链接：取不到时说明原因，能用时写出真实大小', async () => {
    k.expect(/wallpaper-proxy/); const d = await wall(), i = d.locator('input[aria-label=壁纸地址]'); await i.fill('http://127.0.0.1:18141/none.png'); await k.btn(d, '测试链接').click(); const a = await k.toast(p, /测试失败/, 40000); t.must(/面板没能取到这张图/.test(a) && /内网地址/.test(a), '取不到时写的是 ' + a);
    const U = 'https://github.githubassets.com/favicons/favicon.png', n = (await (await fetch(U)).arrayBuffer()).byteLength; await i.fill(U); await k.btn(d, '测试链接').click(); const b = await k.toast(p, /可用：/, 40000), m = b.match(/([\d.]+)\s*(B|KB|MB)/); t.must(m, b); const got = m[1] * { B: 1, KB: 1024, MB: 1048576 }[m[2]];
    t.must(/image\/png/.test(b) && Math.abs(got - n) <= n * 0.1, `实际 ${n} 字节，写的是 ${b}`); await i.fill('/media/wall.png'); await saved(); return b;
  });

  await k.step('39 填充方式：不裁剪、四周留边的那一项叫「完整显示」', async () => {
    const d = await wall(); await d.locator('button[role=combobox][aria-label=填充方式]').click(); const o = p.locator('[role=option]:visible').nth(1), name = (await o.innerText()).trim(); await o.click(); await saved(); await k.wait(() => wp().size === 'contain', 5000, () => '存的是 ' + wp().size); t.must(await seen('--wallpaper-size') === 'contain', '访客看到的是 ' + await seen('--wallpaper-size')); t.must(name === '完整显示', `图片完整显示、四周留边，名称却是「${name}」`);
  });

  await k.step('39 大屏主题都不启用时：页面上的说明和访客实际看到的一样', async () => {
    k.expect(/theme\/orbit/); await k.go(p, P); await p.locator('.admin-sg-cell-row', { hasText: '大屏主题' }).first().click(); const d = k.dlg(p, '同一时间只启用一个'), s = k.sw(d, '启用 Orbit 值守大屏'); await k.set(s, false); await saved(); const g = await k.open({ guest: true }), r = await g.goto(t.BASE + '/theme/orbit'), x = (await d.innerText()).replace(/\s+/g, ' ').match(/同一时间只启用一个；[^ ]+/)[0];
    t.must(r.status() === 404, '关掉后访客还能打开，状态 ' + r.status()); t.must(/访客打不开/.test(x), `访客看到的是 404，说明却写着「${x}」`); await k.set(s, true); await saved(); t.must((await g.goto(t.BASE + '/theme/orbit')).status() === 200, '重新启用后访客打不开'); return x;
  });

  await k.step('新 改完个性化马上去别的页面再回来：看到的是刚改的，接着改别的也不会把它改回去', async () => {
    const as = () => (k.setting('personalization') || {}).assetPreview || {}, main = k.sw(p, '资产预览'), sw = k.sw(p, '数字滚动动画'), more = async () => { await main.waitFor(); if (!(await sw.count())) await main.locator('xpath=ancestor::*[contains(@class,"admin-sg-cell")][1]').locator('button', { hasText: '细项' }).click(); await sw.waitFor(); };
    const t0 = Date.now(); await k.go(p, P); await more(); const was = await k.on(sw); await sw.click(); await saved(); t.must(as().enableAnimation === !was, '没有存进数据库：' + JSON.stringify(as()));
    await p.locator('.admin-sidebar-inner a[href="/admin/scheduled-tasks"]').click(); await p.locator('tr.st-row').first().waitFor(); await p.goBack(); await more(); const ms = Date.now() - t0; t.must(await k.on(sw) === !was, `离开再回来，看到的是改之前的（从打开到回来 ${ms} 毫秒）`);
    const digits = String(as().decimalPlaces ?? ''), pick = p.locator('[role=radiogroup][aria-label="小数位"] [role=radio][aria-checked=false]').first(); await pick.click(); await saved(); t.must(String(as().decimalPlaces) !== digits, '小数位没有存上：' + JSON.stringify(as())); t.must(as().enableAnimation === !was, '改小数位的时候，把刚才改的动画开关又改回去了'); return `${ms} 毫秒内回来`;
  });

  await k.step('35 启用自制主题后：个性化页说明正在用哪个主题，停用后说明消失', async () => {
    const W = fs.mkdtempSync('/tmp/theme-'), dir = path.join(W, 'demo-theme'), zip = path.join(W, 'demo-theme.zip'); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ format: 1, type: 'theme', id: 'demo-theme', name: '演示主题', version: '1.2.0', author: '测试', theme: { schema: 1, sdk: 1, entry: 'index.html', pages: ['home'] } }));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>T</title><!--nlx:inject--></head><body><main>演示</main><script type="module">const n = window.NodeluxTheme; await n.init(); n.ready();</script></body></html>');
    execFileSync('python3', ['-c', 'import shutil,sys\nshutil.make_archive(sys.argv[1][:-4],"zip",sys.argv[2],"demo-theme")', zip, W]);
    await k.go(p, P); await k.sw(p, '启用壁纸').waitFor(); t.must(!/正在使用自定义主题/.test(await t.text(p)), '没启用就有提示'); await k.go(p, '/admin/plugins#installed'); await p.getByText('上传自制主题').first().waitFor(); await p.setInputFiles('input[type=file][accept*=zip]', zip); await t.reauth(p, 1500); await k.toast(p, /已(安装|更新)主题「演示主题」/, 20000);
    const card = p.getByText('演示主题', { exact: true }).first().locator('xpath=ancestor::*[.//button[normalize-space()="启用" or normalize-space()="停用"]][1]'); await card.getByRole('button', { name: '启用', exact: true }).click(); await k.btn(k.dlg(p), '启用').click(); await t.reauth(p, 1500); await k.toast(p, '已启用「演示主题」');
    await k.go(p, P); await k.sw(p, '启用壁纸').waitFor(); await p.waitForTimeout(1500); const s = await t.text(p); t.must(/当前前台正在使用自定义主题「演示主题」/.test(s) && /v1\.2\.0/.test(s), '个性化页没有提示'); t.must(/壁纸\s*仅官方默认主题/.test(s), '壁纸那一项没标「仅官方默认主题」');
    await k.go(p, '/admin/plugins#installed'); await card.getByRole('button', { name: '停用', exact: true }).click(); const c = k.dlg(p); if (await c.isVisible().catch(() => false)) await k.btn(c, '停用').click(); await t.reauth(p, 1500); await k.toast(p, '已停用前台主题'); await k.go(p, P); await k.sw(p, '启用壁纸').waitFor(); await p.waitForTimeout(1500); t.must(!/正在使用自定义主题/.test(await t.text(p)), '停用后还有提示');
  });

  await k.step('预览自制主题：页面开着一分多钟、重新读过设置，主题读到的还是「正在预览」', async () => {
    const on = (id) => t.api(p, '/api/admin/frontend-theme/preview', { id }, 'PUT'), r = await on('demo-theme'); t.must(r.success, '预览没开起来：' + JSON.stringify(r).slice(0, 200));
    try {
      await k.go(p, '/'); await t.until(p, /演示/); const now = () => p.evaluate(() => window.NodeluxTheme.config.preview); await k.wait(async () => (await now()).active, 15000, '打开时就不是预览'); let n = 0; p.on('response', (x) => { if (x.url().includes('/api/public/bootstrap')) n++; });
      await p.evaluate(() => { window.NodeluxTheme.configuration.subscribe(() => {}); }); await k.wait(() => n > 0, 90000, '一分多钟没有重新读设置'); await p.waitForTimeout(1500); const v = await now(); t.must(v.active === true && v.themeId === 'demo-theme', '重新读过设置以后变成了 ' + JSON.stringify(v));
    } finally { await on(null); }
  });
});
