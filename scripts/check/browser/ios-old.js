// 旧系统的 iPhone（iOS 16，iPhone 8、iPhone X 最高只能升到这里）打开主要页面会不会崩溃。
// 旧系统的模拟器接 safaridriver 不稳，所以直接叫它打开网址：页面每半秒报一次平安，突然没声了、或者自己又重新加载了一遍，就是崩溃了。
// 最后把样式改回「混色 color-mix 里用 currentColor」再开几页做对照：以前就是它让 iOS 16 的 Safari 整页崩溃。
// 用法：UDID=<模拟器> node ios-old.js <面板地址>；登录用 seed.sh 留下的 cookie
const fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE] = process.argv, OUT = process.env.OUT || 'out', ID = process.env.UDID, U = 'http://127.0.0.1:18150', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, sim = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'ignore'] });
const cookie = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => `${x[5]}=${x[6]}`).join('; ');
const PAGES = ['/login', '/', ...['status', 'ip-info', 'network-quality', 'mtr-monitor', 'terminal', 'manual-diagnosis/tcping'].map((x) => `/stats/@sid/#${x}`), '/network-quality', '/service-status', '/theme/orbit', '/admin/dashboard', '/admin/servers', '/admin/servers/@sid', '/admin/monitor', '/admin/notification', '/admin/personalization', '/admin/settings', '/admin/security-settings', '/admin/log-management', '/admin/billing-report'];
let old = false, cur = null, k = 0, bad = 0; const loads = [];
(async () => {
  await require('./hook-proxy').open(BASE, 18150, {
    cookie, css: (s) => old ? s.replace(/color-mix\(in srgb, ?var\(--text-color\)/g, 'color-mix(in srgb,currentColor') : s,
    page: (u) => { loads.push(u); if (cur) cur.loads++; }, alive: (x) => { if (cur && x.id.includes('__n=' + cur.n)) { cur.last = Date.now(); cur.info = x; } },
  });
  for (const [name, back, pages] of [['现在的样式', false, PAGES], ['对照：混色里用 currentColor', true, ['/', '/stats/@sid/#status', '/admin/dashboard']]]) {
    old = back; let crash = 0; console.log('== ' + name);
    for (const at of pages) {
      const [path, hash] = at.replace('@sid', SID).split('#'); sim('terminate', ID, 'com.apple.mobilesafari'); await sleep(1500);
      cur = { n: ++k, loads: 0, last: 0, info: null }; sim('openurl', ID, `${U}${path}?__n=${k}${hash ? '#' + hash : ''}`); await sleep(at.includes('orbit') ? 14000 : 11000);
      const { loads: l, last, info } = cur, quiet = last ? Date.now() - last : -1, dead = !info || quiet > 3000 || l > 1; try { sim('io', ID, 'screenshot', `${OUT}/ios16_${String(k).padStart(2, '0')}_${(back ? '对照_' : '') + at.replace(/[^\w]+/g, '_')}.png`); } catch {}
      console.log(`  ${dead ? '崩溃' : '没事'} ${at} | 加载了 ${l} 次，${info ? `最后一次报平安是 ${(quiet / 1000).toFixed(1)} 秒前，字数 ${info.len}${info.e.length ? '，报错 ' + info.e.join(' / ') : ''}` : '页面没报过平安'}`);
      if (dead) crash++; if (!back && dead) { bad++; console.log(`FOUND [崩溃] iOS 16 ${at} | 加载了 ${l} 次，${info ? '字数 ' + info.len : '页面没报过平安'}`); } else if (!back && (info.e.length || info.len < 40)) { bad++; console.log(`FOUND [报错] iOS 16 ${at} | 字数 ${info.len} ${info.e.join(' / ')}`); }
    }
    console.log(`  ${pages.length} 页里 ${crash} 页崩溃`);
  }
  let log = ''; try { log = sim('spawn', ID, 'log', 'show', '--last', '15m', '--style', 'compact', '--predicate', 'subsystem == "com.apple.WebKit" AND (eventMessage CONTAINS[c] "reason=crash" OR eventMessage CONTAINS[c] "crashed")'); } catch {}
  const lines = log.split('\n').filter((x) => /crash/i.test(x) && !/predicate/.test(x)); console.log(`系统日志里的崩溃记录 ${lines.length} 条`); for (const x of lines.slice(0, 6)) console.log('  ' + x.slice(0, 260));
  console.log(`结果：看了 ${PAGES.length} 页，发现 ${bad} 条`); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
