// 用 iPhone 模拟器里的 Safari 打开每一页：有没有报错、白屏、崩溃，有没有东西伸出屏幕、被刘海或底部横条挡住；再点开几个弹窗看停的位置。每一页都截图。
// 页面每半秒报一次平安，突然没声了、或者自己又重新加载了一遍，就是崩溃了（iPhone 8、iPhone X 最高只能升到 iOS 16，以前在上面整页崩溃过）。
// iOS 16 上先把样式改回「混色 color-mix 里用 currentColor」开几页做对照：以前就是它让整页崩溃。
// 用法：UDID=<模拟器> VER=26.5 node ios.js <面板地址>；ONLY 只看几页（空格或逗号分开）；LIMIT_MIN 最多几分钟；页面后面用 | 接按钮文字，就是打开后点那个按钮
const { execFileSync } = require('child_process'), { start, sleep, log, probe } = require('./ios-remote'), { cut } = require('./cut');
const VER = process.env.VER || '', LIMIT = Number(process.env.LIMIT_MIN || 32) * 60000, T0 = Date.now(), ONLY = (process.env.ONLY || '').split(/[\s,]+/).filter((x) => x[0] === '/');
const ADMIN = JSON.parse(execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: 'click', ONLY: '' }, encoding: 'utf8' })).flatMap((x) => x.pages.split(','));
const FRONT = ['/', '/login', ...['status', 'ip-info', 'network-quality', 'mtr-monitor', 'terminal', 'manual-diagnosis/tcping', 'manual-diagnosis/iperf3'].map((x) => `/stats/@sid/#${x}`), '/network-quality', '/service-status', '/theme/orbit'];
const POPS = ['/|菜单', '/admin/dashboard|打开导航菜单', '/admin/servers|更多操作', '/admin/groups|新增分组', '/admin/merchants|新增商家', '/admin/monitor#monitor-targets|新建监控', '/admin/notification#tasks|通知设置', '/admin/scheduled-tasks|新建任务', '/admin/stats-share-tokens|创建分享链接', '/admin/ssh_scripts|新增脚本'];
const press = (w) => { const b = [...document.querySelectorAll('button')].find((x) => x.getClientRects().length && ((x.getAttribute('aria-label') || '') + ' ' + x.innerText).includes(w)); if (b) b.click(); return !!b; };
const popup = () => { const q = [...document.querySelectorAll('[role=dialog],dialog[open],[role=menu]')].filter((x) => x.getClientRects().length && !x.matches('.ds-install')).pop(); if (!q) return null; const r = q.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight].map(Math.round); };
let old = false, bad = 0, done = 0;
(async () => {
  const S = await start(process.argv[2], { css: (s) => old ? s.replace(/color-mix\(in srgb, ?var\(--text-color\)/g, 'color-mix(in srgb,currentColor') : s });
  log(`第一次打开 Safari：${await S.go('/__blank', 240000)} 毫秒`); if (!S.info) { await S.shot('打不开'); throw new Error('Safari 一直没打开网页'); }
  if (process.env.MOUSE) await S.finger(process.env.MOUSE).catch((e) => log('  点不到手机：' + e.message)); // 点一下，关掉 Safari 自己的使用提示，不然每张截图都挡着一大块
  log('浏览器 ' + await S.js(() => navigator.userAgent)); await S.shot('空白页');
  const look = async (at, back) => {
    const [u, btn] = at.split('|'); S.guest = u === '/login'; const ms = await S.go(u), say = (kind, d) => { if (!back) { bad++; console.log(`FOUND [${kind}] iOS ${VER} ${at} | ${d}`); } }; await sleep(u.includes('orbit') ? 8000 : 3500);
    const died = () => !S.info || S.quiet() > 6000 || S.loads > 1, name = (back ? '对照 ' : '') + at; let r = null, pop = '';
    if (died()) { await S.shot('崩溃 ' + name); say('崩溃', `加载了 ${S.loads} 次，${S.info ? `${S.quiet()} 毫秒没报平安` : '一直没报过平安'}`); log(`  崩溃 ${name} | 加载了 ${S.loads} 次`); return false; }
    try {
      if (btn) { if (!await S.js(press, btn)) say('脚本', '没有这个按钮'); else { let p = null; for (let i = 0; i < 12 && !p; i++) { await sleep(700); p = await S.js(popup); } await sleep(1500); p = p && await S.js(popup); if (!p) say('弹窗', '没弹出来，或者又关上了'); else { pop = `，弹窗 左${p[0]} 上${p[1]} 右${p[2]} 下${p[3]}`; if (p[0] < -2 || p[1] < -2 || p[2] > p[4] + 2 || p[3] > p[5] + 2) say('弹窗位置', `停在${pop.slice(4)}（页面 ${p[4]}×${p[5]}）`); } } }
      r = await S.js(probe); if (r.st.length) { const x = r.st; await sleep(3000); r = await S.js(probe); if (r.st.length) say('动画没播完', `${r.st.length} 处：${r.st.slice(0, 4).join('；')}（3 秒前：${x.slice(0, 2).join('；')}）`); }
      await S.shot(name); if (at === '/') await S.js(() => localStorage.setItem('nodelux-pwa-snooze', Date.now())); /* 「添加到主屏幕」的提示只在首页看一次，不然每一页都挡着 */ if (died()) { say('崩溃', '看着看着没声了'); return false; }
      if (S.info.e.length) say('报错', S.info.e.join(' / ')); if (S.info.len < 40) say('页面是空的', S.info.text); if (r.out.length) say('排版', `${r.out.length} 处：${r.out.slice(0, 6).join('；')}`); for (const x of await S.js(cut)) say('字被切掉', x); if (r.zoom !== 1) say('被放大', r.zoom + ' 倍'); if (u.includes('orbit') && r.full === '不能全屏，有按钮') say('用不了', '大屏的全屏按钮');
      log(`  看过 ${name} | 打开 ${ms} 毫秒，字数 ${S.info.len}，页面 ${r.size}，边上让出（上右下左）${r.edge}${pop}`);
    } catch (e) { await S.shot('不对 ' + name); say('脚本', e.message); }
    return true;
  };
  const all = async (title, back, pages) => { console.log('== ' + title); let crash = 0, n = 0; for (const at of pages) { if (Date.now() - T0 > LIMIT) { console.log(`  时间到，还有 ${pages.length - n} 页没看：${pages.slice(n).join(' ')}`); break; } old = back; n++; done++; if (!await look(at, back)) crash++; } console.log(`  ${n} 页里 ${crash} 页崩溃`); };
  const KEY = ['/', '/stats/@sid/#status', '/admin/dashboard'], pages = ONLY.length ? ONLY : [...FRONT, ...ADMIN, ...POPS];
  if (/^16\./.test(VER)) { await all('现在的样式', false, KEY); await all('对照：混色里用 currentColor', true, KEY); await all('其余页面', false, pages.filter((x) => !KEY.includes(x))); } else await all('现在的样式', false, pages);
  const lines = (await S.sim('spawn', process.env.UDID, 'log', 'show', '--last', '20m', '--style', 'compact', '--predicate', 'subsystem == "com.apple.WebKit" AND (eventMessage CONTAINS[c] "reason=crash" OR eventMessage CONTAINS[c] "crashed" OR eventMessage CONTAINS[c] "exceededMemoryLimit")').catch(() => '')).split('\n').filter((x) => /crash|exceeded/i.test(x) && !/predicate/.test(x));
  console.log(`系统日志里的崩溃记录 ${lines.length} 条`); for (const x of lines.slice(0, 6)) console.log('  ' + x.slice(0, 260)); console.log(`结果：看了 ${done} 页，发现 ${bad} 条`); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
