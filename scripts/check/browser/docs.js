// 使用文档和官网的每一页，在三种浏览器、电脑和手机宽度下各打开一遍，记下：脚本错误、打不开的文件和图片、左右撑出屏幕；
// 再从站内点过去看一遍（这时内容来自脚本，不是网页），两边的文字必须一样；标签页、折叠块、搜索、复制、手机菜单都点一下。
// 用法：node docs.js <官网地址> <文档地址>；环境变量 ONLY 只看一页（quick-start）。Chromium 的整页截图放到 OUT。
const pw = require('playwright-core'), fs = require('fs'), path = require('path');
const [,, SITE, DOCS] = process.argv, OUT = process.env.OUT || '.', ONLY = process.env.ONLY || '', PHONE = pw.devices['iPhone 15'];
const DIR = path.join(__dirname, '../../../web/docs/files');
const PAGES = fs.readdirSync(DIR).filter((f) => f.endsWith('.html') && f !== '404.html').map((f) => f.slice(0, -5)).filter((p) => !ONLY || p === ONLY);
const found = new Map(), note = (at, kind, d) => { const k = `[${kind}] ${at} | ${String(d).replace(/\s+/g, ' ').slice(0, 400)}`; found.set(k, (found.get(k) || 0) + 1); };
const url = (p) => DOCS + '/' + (p === 'index' ? '' : p);
let seen = 0, tabs = 0, copies = 0; const searched = [];
const TEXT = Object.fromEntries(PAGES.map((p) => [p, (fs.readFileSync(`${DIR}/${p}.html`, 'utf8').match(/<main[\s\S]*<\/main>/) || [''])[0].replace(/<(style|script)[\s\S]*?<\/\1>|<[^>]+>/g, ' ').toLowerCase()]));
// 内容区的文字，去掉空白和看不见的字符
const words = () => { const m = document.querySelector('main') || document.body, c = m.cloneNode(true); c.querySelectorAll('style,script,.lang').forEach((e) => e.remove()); return c.textContent.replace(/[\s\u200b]+/g, ''); };
const raw = (html) => { const m = new DOMParser().parseFromString(html, 'text/html').querySelector('main'); m.querySelectorAll('style,script,.lang').forEach((e) => e.remove()); return m.textContent.replace(/[\s\u200b]+/g, ''); };
const wide = () => {
  const W = document.documentElement.clientWidth, out = [];
  if (document.scrollingElement.scrollWidth > W + 2) out.push(`整页能左右滑 ${document.scrollingElement.scrollWidth} > ${W}`);
  const inner = (e) => { for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true; return false; }; // 自己能左右滑的框里不算
  for (const e of document.querySelectorAll('main *')) { const r = e.getBoundingClientRect(); if (r.width && r.right > W + 2 && !inner(e) && getComputedStyle(e).visibility !== 'hidden') { out.push(`${e.tagName.toLowerCase()}「${(e.innerText || '').slice(0, 30)}」右边到 ${Math.round(r.right)} > ${W}`); break; } }
  for (const i of document.images) if (i.complete && !i.naturalWidth && i.getAttribute('src')) out.push('图片打不开 ' + i.getAttribute('src'));
  return out;
};
const ready = (p) => p.waitForFunction(() => document.querySelector('#app')?.__vue_app__ && document.readyState === 'complete', null, { timeout: 20000 });
const watch = (p, at, base) => {
  p.on('pageerror', (e) => note(at(), '脚本错误', e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) note(at(), '控制台错误', m.text()); });
  p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(base)) note(at(), '打不开 ' + r.status(), r.url().slice(base.length)); });
};
const diff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return `第 ${i} 个字起：网页「${a.slice(i - 10 < 0 ? 0 : i - 10, i + 50)}」，脚本「${b.slice(i - 10 < 0 ? 0 : i - 10, i + 50)}」`; };

async function run(b, n, v) {
  const phone = { viewport: PHONE.viewport, deviceScaleFactor: 2, hasTouch: true, ...(n === 'firefox' ? {} : { isMobile: true }) };
  const c = await b.newContext({ ...(v === 'mobile' ? phone : { viewport: { width: 1440, height: 900 } }), locale: 'zh-CN', ...(n === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}) });
  let i = 0;
  await Promise.all([1, 2, 3].map(async () => {
    const p = await c.newPage(); let cur = ''; watch(p, () => `${n} ${v} ${cur}`, DOCS);
    while (i < PAGES.length) {
      cur = PAGES[i++]; const at = `${n} ${v} ${cur}`;
      try {
        await p.goto(url(cur), { waitUntil: 'load', timeout: 30000 }); await ready(p); await p.waitForTimeout(500); seen++;
        for (const x of await p.evaluate(wide)) note(at, '排版', x);
        if (n === 'chromium') { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/${cur}.${v}.jpg`, type: 'jpeg', quality: 60, fullPage: true, timeout: 30000 }); }
        // 标签页逐个点开，折叠块全部展开，再看有没有撑出去
        const t = p.locator('main [role=tab]'), k = await t.count();
        for (let j = 0; j < k; j++) { await t.nth(j).click({ timeout: 5000 }); tabs++; await p.waitForTimeout(80); if (await t.nth(j).getAttribute('aria-selected') !== 'true') note(at, '标签页', `「${await t.nth(j).innerText()}」点了没切换`); for (const x of await p.evaluate(wide)) note(at, '排版', `标签页「${await t.nth(j).innerText()}」：${x}`); }
        await p.evaluate(() => document.querySelectorAll('main details').forEach((d) => { d.open = true; })); await p.waitForTimeout(80); for (const x of await p.evaluate(wide)) note(at, '排版', '折叠块展开后：' + x);
        if (n === 'chromium' && await p.locator('main details').count()) await p.screenshot({ path: `${OUT}/${cur}.${v}.open.jpg`, type: 'jpeg', quality: 60, fullPage: true, timeout: 30000 });
        if (n === 'chromium' && v === 'desktop') { // 复制按钮：剪贴板里要和代码一样
          await p.bringToFront(); const btn = p.locator('main div[class*=language-] > button.copy'), m = await btn.count();
          for (let j = 0; j < m; j++) { if (!await btn.nth(j).locator('..').isVisible()) continue; const want = await btn.nth(j).evaluate((e) => e.parentElement.querySelector('pre code').innerText.trim()); await btn.nth(j).evaluate((e) => e.click()); copies++; const ok = await p.waitForFunction((w) => navigator.clipboard.readText().then((x) => x.trim().replace(/\s+/g, ' ') === w.replace(/\s+/g, ' ')), want, { timeout: 2500 }).catch(() => null); if (!ok) note(at, '复制', `「${want.slice(0, 40)}」复制出来的不一样`); }
        }
      } catch (e) { note(at, '脚本没走完', e.message.split('\n')[0]); }
    }
    await p.close();
  }));
  // 从站内点过去：内容来自脚本，要和网页一样
  const p = await c.newPage(); let cur = '站内跳转'; watch(p, () => `${n} ${v} ${cur}（站内点过去）`, DOCS);
  if (v === 'desktop') {
    await p.goto(url('changelog')); await ready(p);
    for (const u of PAGES.filter((x) => x !== 'changelog').concat(ONLY ? [] : 'changelog')) {
      cur = u;
      try {
        const want = await p.evaluate(async ([a, f]) => (0, eval)(`(${f})`)(await (await fetch(a)).text()), ['/' + (u === 'index' ? '' : u), raw.toString()]);
        await p.evaluate((h) => { const a = document.createElement('a'); a.href = h; a.textContent = 'x'; document.body.append(a); a.click(); a.remove(); }, '/' + (u === 'index' ? '' : u));
        let got = ''; for (let k = 0; k < 40; k++) { got = await p.evaluate(words).catch(() => ''); if (got === want) break; await p.waitForTimeout(100); }
        if (got !== want) note(`${n} ${u}`, '网页和脚本的文字不同', diff(want, got));
      } catch (e) { note(`${n} ${u}`, '脚本没走完', '站内点过去：' + e.message.split('\n')[0]); }
    }
    // 搜索：哪几页写了这个词，就要搜得到哪几页（最多列 16 条，所以挑只有几页写到的词）；不相干的页不能混进来
    if (!ONLY) for (const q of ['Postfix', 'mynetworks', '面板内存', '封面', '时区', '升级探针', '忘记密码', '静默', '磁盘空间', 'docker 端口']) {
      const want = PAGES.filter((x) => !['index', 'changelog', 'agent-changelog'].includes(x) && q.split(' ').every((w) => TEXT[x].includes(w.toLowerCase()))); cur = `搜索 ${q}`;
      try {
        await p.goto(url('changelog')); await ready(p); await p.locator('.VPNavBarSearch button, #local-search button').first().click(); await p.locator('.VPLocalSearchBox input').fill(q);
        const r = p.locator('.VPLocalSearchBox .result'); await r.first().waitFor({ timeout: 8000 }); await p.waitForTimeout(300);
        const all = (await r.evaluateAll((x) => x.map((e) => e.getAttribute('href') || ''))).map((h) => h.replace(/^\//, '').split('#')[0]), got = [...new Set(all)], miss = q.includes(' ') ? [] : want.filter((x) => !got.includes(x)), more = /[a-z]/i.test(q) ? [] : got.filter((x) => !want.includes(x)); // 英文会模糊匹配，差一两个字母的也列出来
        if ((miss.length && all.length < 16) || more.length) note(n, '搜索', `搜「${q}」列出 ${all.length} 条，漏了 ${miss.join(' ') || '没有'}，不相干的 ${more.join(' ') || '没有'}`);
        searched.push(`${q} ${all.length} 条 / ${want.length} 页`); await r.first().click(); await p.waitForTimeout(600); if (/changelog$/.test(p.url())) note(n, '搜索', `搜「${q}」点第一条没跳过去`);
      } catch (e) { note(n, '搜索', `搜「${q}」（${want.length} 页写到）：${e.message.split('\n')[0]}`); }
    }
  } else {
    cur = '手机菜单';
    try { await p.goto(url('quick-start')); await ready(p); await p.locator('.VPNavBarHamburger').click(); await p.locator('.VPNavScreen').waitFor({ timeout: 5000 }); await p.locator('.VPNavBarHamburger').click(); await p.waitForTimeout(500); await p.locator('.VPLocalNav button.menu').click(); await p.locator('.VPSidebar.open').waitFor({ timeout: 5000 }); await p.locator('.VPSidebar.open a[href="/monitor"]').first().click(); await p.waitForURL(/\/monitor$/, { timeout: 8000 }); } catch (e) { note(n + ' 手机菜单', '点不动', e.message.split('\n')[0]); }
  }
  // 官网两页
  if (!ONLY) for (const u of ['/', '/features']) {
    const s = await c.newPage(), at = `${n} ${v} 官网 ${u}`; watch(s, () => at, SITE);
    try { await s.goto(SITE + u, { waitUntil: 'load', timeout: 30000 }); await s.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); }); await s.waitForTimeout(600); seen++; for (const x of await s.evaluate(wide)) note(at, '排版', x); if (n === 'chromium') await s.screenshot({ path: `${OUT}/site${u === '/' ? '' : '_features'}.${v}.jpg`, type: 'jpeg', quality: 60, fullPage: true, timeout: 30000 }); } catch (e) { note(at, '脚本没走完', e.message.split('\n')[0]); }
    await s.close();
  }
  await c.close();
}
(async () => {
  await Promise.all(['chromium', 'webkit', 'firefox'].map(async (n) => { const b = await pw[n].launch(); await Promise.all(['desktop', 'mobile'].map((v) => run(b, n, v).catch((e) => note(`${n} ${v}`, '脚本没走完', e.message.split('\n')[0])))); await b.close(); }));
  for (const [k, c] of [...found].sort()) console.log('FOUND ' + k + (c > 1 ? ` ×${c}` : ''));
  console.log('搜索：' + [...new Set(searched)].join('；'));
  console.log(`结果：${PAGES.length} 页文档和 2 页官网，打开 ${seen} 次，点了 ${tabs} 个标签页、${copies} 个复制按钮，不对的 ${found.size} 处`);
})();
