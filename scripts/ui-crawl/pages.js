// 用真浏览器把文档站和官网的每一页都打开一遍。算没过的：脚本报错、文件加载失败、坏链接、图片打不开、
// 手机上被撑宽、从别的页面点过来时内容和直接打开不一样（网页和脚本里的文字没一起改）。
// 用法：node pages.js <文档站地址> <官网地址> <页名,页名,…>
const { chromium } = require('playwright-core');
const [DS, WS, LIST] = process.argv.slice(2), pages = LIST.split(',').filter(Boolean);
const bad = [], say = (p, m) => { bad.push(p); console.log('  问题 ' + p + '：' + m); };
const norm = s => (s || '').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const diff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return `「${a.slice(Math.max(0, i - 25), i + 50)}」和「${b.slice(Math.max(0, i - 25), i + 50)}」`; };
const body = () => (document.querySelector('.vp-doc') || document.querySelector('.VPHome') || document.body).textContent;
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const tab = async (width, height, mobile) => {
    const c = await b.newContext({ viewport: { width, height }, isMobile: !!mobile, hasTouch: !!mobile, locale: 'zh-CN' }), p = await c.newPage();
    p.errs = [];
    p.on('pageerror', e => p.errs.push('脚本报错 ' + String(e.message).slice(0, 160)));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errs.push('控制台报错 ' + m.text().slice(0, 160)); });
    p.on('response', r => { if (r.status() >= 400 && (r.url().startsWith(DS) || r.url().startsWith(WS))) p.errs.push(r.status() + ' ' + r.url().slice(0, 140)); });
    return p;
  };
  const flush = (p, name) => { for (const e of new Set(p.errs)) say(name, e); p.errs = []; };
  const scroll = p => p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); } await new Promise(r => setTimeout(r, 500)); scrollTo(0, 0); });
  const broken = p => p.evaluate(() => [...document.images].filter(i => i.complete && !i.naturalWidth && i.getAttribute('src')).map(i => i.getAttribute('src')));
  const wide = p => p.evaluate(() => {
    const w = document.documentElement.clientWidth; if (document.documentElement.scrollWidth <= w + 1) return '';
    const e = [...document.body.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > w + 1).pop();
    return `${document.documentElement.scrollWidth} > ${w} ${e ? e.tagName + '.' + String(e.className).slice(0, 50) : ''}`;
  });
  const desk = await tab(1366, 850), ids = {}, links = {}, raw = {}, head = {};
  for (const n of pages) {
    const u = n === 'index' ? '/' : '/' + n;
    await desk.goto(DS + u, { waitUntil: 'networkidle' }); await desk.waitForTimeout(400);
    raw[n] = norm(await desk.evaluate(async f => { const t = await (await fetch(location.pathname)).text(); const d = new DOMParser().parseFromString(t, 'text/html'); return (d.querySelector('.vp-doc') || d.querySelector('.VPHome') || d.body).textContent; }));
    const now = norm(await desk.evaluate(body)); if (now !== raw[n]) say(n, '直接打开后内容变了：' + diff(raw[n], now));
    if (raw[n].length < 80) say(n, '几乎没有内容');
    head[n] = norm(await desk.evaluate(() => document.querySelector('h1')?.textContent));
    ids[u] = new Set(await desk.evaluate(() => [...document.querySelectorAll('[id]')].map(e => e.id)));
    links[u] = await desk.evaluate(() => [...document.querySelectorAll('a[href]')].filter(a => a.origin === location.origin).map(a => a.pathname + a.hash));
    await scroll(desk); for (const s of await broken(desk)) say(n, '图片打不开 ' + s);
    flush(desk, n);
  }
  for (const [u, ls] of Object.entries(links)) for (const l of new Set(ls)) {
    const [path, hash] = l.split('#'), to = path.replace(/\.html$/, '').replace(/(.)\/$/, '$1');
    if (!ids[to]) { const r = await desk.request.get(DS + path); if (r.status() >= 400) say(u, '链接打不开 ' + l); continue; }
    if (hash && !ids[to].has(decodeURIComponent(hash))) say(u, '链接的位置不存在 ' + decodeURIComponent(l));
  }
  // 从别的页面点过来：走的是另一份脚本
  for (const n of pages) {
    const u = n === 'index' ? '/' : '/' + n, from = n === 'quick-start' ? '/tools' : '/quick-start';
    await desk.goto(DS + from, { waitUntil: 'networkidle' });
    await desk.evaluate(u => { window.__same = 1; const a = document.createElement('a'); a.href = u; document.querySelector('.VPContent').prepend(a); a.click(); }, u);
    try { await desk.waitForFunction(([u, h]) => location.pathname === u && (document.querySelector('h1')?.textContent || '').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim() === h, [u, head[n]], { timeout: 10000 }); } catch { say(n, '点链接过来，页面没换'); flush(desk, n); continue; }
    await desk.waitForTimeout(500);
    if (!await desk.evaluate(() => window.__same)) say(n, '点链接时整页重新加载（页面脚本没加载成功）');
    const now = norm(await desk.evaluate(body)); if (now !== raw[n]) say(n, '点链接过来，内容和直接打开不一样：' + diff(raw[n], now));
    flush(desk, n);
  }
  await desk.goto(DS + '/quick-start', { waitUntil: 'networkidle' });
  await desk.keyboard.press('Control+k');
  try {
    await desk.fill('.VPLocalSearchBox input', '上报地址'); await desk.waitForSelector('.VPLocalSearchBox .result', { timeout: 8000 });
    console.log('  搜索「上报地址」：' + await desk.locator('.VPLocalSearchBox .result').count() + ' 条');
  } catch (e) { say('搜索', '搜不出结果'); }
  flush(desk, '搜索');
  const phone = await tab(390, 844, true);
  for (const n of pages) { await phone.goto(DS + (n === 'index' ? '/' : '/' + n), { waitUntil: 'networkidle' }); const w = await wide(phone); if (w) say(n, '手机上被撑宽 ' + w); flush(phone, n + '（手机）'); }
  for (const u of ['/', '/features']) for (const p of [desk, phone]) {
    await p.goto(WS + u, { waitUntil: 'networkidle' }); await scroll(p);
    const at = '官网 ' + u + (p === phone ? '（手机）' : ''); for (const s of await broken(p)) say(at, '图片打不开 ' + s);
    const w = await wide(p); if (w) say(at, '被撑宽 ' + w); flush(p, at);
  }
  await b.close(); console.log(bad.length ? `有 ${bad.length} 个问题` : `全部正常：文档 ${pages.length} 页，官网 2 页`);
})().catch(e => { console.log('检查没跑完：' + e.message); process.exit(1); });
