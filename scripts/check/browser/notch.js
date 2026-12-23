// iPhone 横着拿时，左右两边会被刘海和圆角挡住 59 像素；竖着拿时底部 34 像素是系统的横条。
// 用 Chromium 模拟这几块（其他浏览器模拟不了），每一页看有没有字、按钮、输入框被挡住。用法：node notch.js <面板地址> <密码>；ONLY 只看一页
const { launch, context } = require('../../ui-crawl/browser'), fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE, PASS] = process.argv, OUT = process.env.OUT || '.', ONLY = process.env.ONLY || '', SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const VIEWS = { 横着: [{ width: 852, height: 393 }, { left: 59, right: 59, bottom: 21, top: 0 }], 竖着: [{ width: 393, height: 852 }, { left: 0, right: 0, bottom: 34, top: 0 }] };
const hidden = ({ left, right, bottom }) => {
  const W = innerWidth, H = innerHeight, out = new Set(), name = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 24) + ' .' + String(e.className?.baseVal ?? e.className).split(' ')[0];
  const seen = (e, r) => { const x = Math.min(Math.max(r.left + r.width / 2, 1), W - 2), y = r.top + r.height / 2; if (y < 0 || y > H) return false; const t = document.elementFromPoint(Math.min(Math.max(x, 0), W - 1), y); return !!t && (e.contains(t) || t.contains(e)); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  // 能左右滚动的表格，伸到外面的部分本来就看不见，不算
  const clip = (e, r) => { let { left, right } = r; for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) { if (/auto|scroll|hidden|clip/.test(getComputedStyle(x).overflowX)) { const q = x.getBoundingClientRect(); left = Math.max(left, q.left); right = Math.min(right, q.right); } if (getComputedStyle(x).position === 'fixed') break; } return { left, right, top: r.top, bottom: r.bottom, width: right - left, height: r.height }; };
  const check = (e, r0, stuck) => { const r = clip(e, r0); if (r.width < 2 || r.height < 2 || r.right < 0 || r.left > W || getComputedStyle(e).visibility === 'hidden' || !seen(e, r)) return; if (r.left < left - 1 && r.left >= 0) out.add('左边 ' + name(e)); if (r.right > W - right + 1 && r.right <= W + 1) out.add('右边 ' + name(e)); if (stuck && !left && r.bottom > H - bottom + 6 && r.top < H) out.add('底部 ' + name(e)); };
  const fixed = (e) => { for (let x = e; x; x = x.parentElement) if (/fixed|sticky/.test(getComputedStyle(x).position)) return x.getBoundingClientRect().top > H / 2; return false; };
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim() && n.parentElement && !/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) { const g = document.createRange(); g.selectNodeContents(n); check(n.parentElement, g.getBoundingClientRect(), false); }
  for (const e of document.querySelectorAll('button,input,select,textarea,a[href]')) check(e, e.getBoundingClientRect(), fixed(e));
  const sw = document.scrollingElement.scrollWidth; if (sw > W + 1) out.add(`撑出屏幕 ${sw} > ${W} ` + [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > W + 1).slice(0, 3).map((e) => e.tagName + '.' + String(e.className?.baseVal ?? e.className).slice(0, 40)).join(' > '));
  return [...out];
};
// 这些页面再点开一个弹窗、抽屉看看（按按钮的字或名字找，找不到就跳过）
const OPEN = { '/': ['菜单', '主题与外观'], '/network-quality': ['跨节点对比'], '/stats/@sid/#terminal': ['全屏.*'], '/admin/dashboard': ['打开导航菜单', '搜索'], '/admin/servers': ['速览 .*', '批量操作'], '/admin/monitor#monitor-targets': ['新建监控'], '/admin/notification#tasks': ['通知设置'], '/admin/notification#inbound': ['新建入口'], '/admin/merchants': ['新增商家'], '/admin/scheduled-tasks': ['新建任务'], '/admin/stats-share-tokens': ['创建分享链接'], '/admin/ssh_scripts': ['新增脚本'] };
(async () => {
  const admin = execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: 'click', ONLY: '' }, encoding: 'utf8' }).match(/\/admin[^,"]*/g);
  const pages = ONLY ? [ONLY] : ['/', ...['status', 'ip-info', 'network-quality', 'mtr-monitor', 'terminal', 'manual-diagnosis/tcping'].map((x) => '/stats/@sid/#' + x), '/network-quality', '/network-quality?node=@sid', '/service-status', '/theme/orbit', '/login', ...admin], b = await launch(); let bad = 0, opened = 0;
  for (const [v, [viewport, insets]] of Object.entries(VIEWS)) {
    const c = await context(b, { viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' }); await c.request.post(BASE + '/login', { data: { originalPassword: PASS } }); const guest = await context(b, { viewport, isMobile: true, hasTouch: true, locale: 'zh-CN' });
    for (const u of pages) {
      const p = await (u === '/login' ? guest : c).newPage(), t = await p.context().newCDPSession(p); await t.send('Emulation.setSafeAreaInsetsOverride', { insets: { ...insets, leftMax: insets.left, rightMax: insets.right, bottomMax: insets.bottom, topMax: 0 } });
      await p.goto(BASE + u.replace('@sid', SID), { waitUntil: 'load' }).catch(() => {}); await p.waitForTimeout(u.includes('orbit') ? 7000 : 3000); const env = await p.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;visibility:hidden;padding-left:env(safe-area-inset-left);padding-bottom:env(safe-area-inset-bottom)'; document.body.append(d); const s = getComputedStyle(d), r = s.paddingLeft + ' ' + s.paddingBottom; d.remove(); return r; });
      if (env !== `${insets.left}px ${insets.bottom}px`) { console.log('FOUND [脚本] 模拟不出刘海：' + env); process.exit(1); }
      const see = async (at) => { const h = await p.evaluate(hidden, insets); if (h.length) { bad++; console.log(`FOUND [${v}拿被挡住] ${at} | ${h.length} 处：${h.slice(0, 7).join('；')}`); } }; await see(u);
      if (u.includes('terminal')) { await p.keyboard.press('Escape'); await p.waitForTimeout(600); } // 没配 SSH 时先弹出连接设置
      for (const w of OPEN[u] || []) {
        const re = new RegExp(`^\\s*${w}\\s*$`), x = p.getByRole('button', { name: re }).or(p.locator('button').filter({ hasText: re })).filter({ visible: true }).first(); if (!(await x.count())) { console.log(`  没有 ${v} ${u} 「${w}」`); continue; }
        await x.click({ timeout: 5000 }).catch((e) => console.log(`FOUND [点不动] ${v} ${u} 「${w}」 | ${e.message.split('\n')[0]}`)); await p.waitForTimeout(1200); const at = `${u} 点「${w}」`; opened++; await see(at); await p.screenshot({ path: `${OUT}/${v}${at.replace(/[^\w\u4e00-\u9fff]+/g, '_')}.png` }).catch(() => {}); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
      }
      await p.evaluate(({ left, right, bottom }) => { for (const s of [`left:0;top:0;bottom:0;width:${left}px`, `right:0;top:0;bottom:0;width:${right}px`, `left:0;right:0;bottom:0;height:${bottom}px`]) { const d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:rgba(255,0,0,.35);' + s; document.body.append(d); } }, insets); await p.screenshot({ path: `${OUT}/${v}${u.replace(/[^\w]+/g, '_')}.png` }).catch(() => {}); await p.close();
    }
  }
  await b.close(); console.log(`结果：看了 ${pages.length} 页、点开 ${opened} 个弹窗，${bad} 处有东西被挡住`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
