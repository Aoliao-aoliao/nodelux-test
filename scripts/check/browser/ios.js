// 用 iPhone 模拟器里的 Safari 打开每一页：有没有报错、会不会崩溃（iPhone 8、iPhone X 最高只能升到 iOS 16），点开弹窗看停的位置对不对。
// 模拟器很慢，接 safaridriver 点按钮不稳，所以直接叫它打开网址：页面每半秒报一次平安，突然没声了、或者自己又重新加载了一遍，就是崩溃了。
// iOS 16 上最后把样式改回「混色 color-mix 里用 currentColor」再开几页做对照：以前就是它让整页崩溃。
// 用法：UDID=<模拟器> VER=16.4 node ios.js <面板地址>；登录用 seed.sh 留下的 cookie；页面后面用 | 接按钮文字，就是打开后点那个按钮
const fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE] = process.argv, OUT = process.env.OUT || 'out', ID = process.env.UDID, VER = process.env.VER || '', U = 'http://127.0.0.1:18150', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, sim = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
// 模拟器刚开机、Safari 刚关掉时常常打不开网址，多试几次
// 一直打不开（iOS 16 的模拟器常这样）就改用 safaridriver 去开；它开的 Safari 不能关，一关会话就没了
let S = ''; const wd = async (method, path, body) => { const j = await (await fetch('http://127.0.0.1:4444' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(180000) })).json(); if (j.value && j.value.error) throw new Error(`${j.value.error} ${String(j.value.message).slice(0, 160)}`); return j.value; };
const session = async () => { for (let i = 0; ; i++) try { S = (await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': ID } } })).sessionId; return; } catch (e) { if (i > 4) throw e; console.log('  safaridriver 还没连上：' + e.message); await sleep(15000); } };
const openUrl = async (u) => {
  if (S) { try { await wd('POST', `/session/${S}/url`, { url: u }); } catch (e) { console.log('  safaridriver：' + e.message); await session(); } return; }
  for (let i = 0; i < 3; i++) try { return sim('openurl', ID, u); } catch (e) { console.log('  还打不开：' + String(e.stderr || e.message).replace(/\s+/g, ' ').slice(0, 200)); await sleep(20000); }
  console.log('  改用 safaridriver'); await session(); return openUrl(u);
};
const cookie = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => `${x[5]}=${x[6]}`).join('; ');
const ADMIN = JSON.parse(execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: 'click', ONLY: '' }, encoding: 'utf8' })).flatMap((x) => x.pages.split(','));
const FRONT = ['/login', '/', ...['status', 'ip-info', 'network-quality', 'mtr-monitor', 'terminal', 'manual-diagnosis/tcping', 'manual-diagnosis/iperf3'].map((x) => `/stats/@sid/#${x}`), '/network-quality', '/service-status', '/theme/orbit'];
const POPS = ['/|菜单', '/admin/dashboard|打开导航菜单', '/admin/servers|速览', '/admin/groups|新增分组', '/admin/merchants|新增商家', '/admin/monitor#monitor-targets|新建监控', '/admin/notification#tasks|通知设置', '/admin/scheduled-tasks|新建任务', '/admin/stats-share-tokens|创建分享链接', '/admin/ssh_scripts|新增脚本'];
const old16 = /^16\./.test(VER), PAGES = process.env.ONLY ? process.env.ONLY.split(/[\s,]+/) : [...FRONT, ...ADMIN, ...POPS];
let old = false, cur = null, k = 0, bad = 0; const T0 = Date.now(), LIMIT = 24 * 60000;
(async () => {
  await require('./hook-proxy').open(BASE, 18150, {
    cookie, css: (s) => old ? s.replace(/color-mix\(in srgb, ?var\(--text-color\)/g, 'color-mix(in srgb,currentColor') : s,
    page: () => { if (cur) cur.loads++; }, alive: (x) => { if (cur && x.id.includes('__n=' + cur.n + '_')) { cur.last = Date.now(); cur.info = x; } },
  });
  try { sim('launch', ID, 'com.apple.mobilesafari'); } catch {} await sleep(45000); await openUrl(U + '/__blur'); await sleep(25000); // 第一次开 Safari 很慢，先热一下
  const KEY = ['/', '/stats/@sid/#status', '/admin/dashboard']; // iOS 16 先看这几页新旧两种样式，再看其余的
  for (const [name, back, pages] of old16 && !process.env.ONLY ? [['现在的样式', false, KEY], ['对照：混色里用 currentColor', true, KEY], ['其余页面', false, PAGES.filter((x) => !KEY.includes(x))]] : [['现在的样式', false, PAGES]]) {
    old = back; let crash = 0, seen = 0; console.log('== ' + name);
    for (const at of pages) {
      if (Date.now() - T0 > LIMIT) { console.log(`  时间到，还有 ${pages.length - seen} 页没看`); break; } seen++;
      const [u, btn] = at.replace('@sid', SID).split('|'), [path, hash] = u.split('#'); if (!S) try { sim('terminate', ID, 'com.apple.mobilesafari'); } catch {} await sleep(1500);
      cur = { n: ++k, loads: 0, last: 0, info: null }; await openUrl(`${U}${path}?__n=${k}_${btn ? '&__open=' + encodeURIComponent(btn) : ''}${hash ? '#' + hash : ''}`);
      const till = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms && !f();) await sleep(500); }; await till(() => cur.info, 30000); if (btn) await till(() => cur.info && /完|没/.test(cur.info.pop), 45000); await sleep(btn ? 1000 : at.includes('orbit') ? 9000 : 6000);
      const { loads: l, last, info } = cur, quiet = last ? Date.now() - last : -1, dead = !info || quiet > 3000 || l > 1; try { sim('io', ID, 'screenshot', `${OUT}/ios${VER}_${String(k).padStart(2, '0')}_${(back ? '对照_' : '') + at.replace(/[^\p{L}\p{N}]+/gu, '_')}.png`); } catch {}
      const p = info && btn ? info.pop.split(' ').map((x) => Number(x)) : null, off = p && (p.length < 7 ? info.pop || '还没弹出来' : p[0] < -2 || p[1] < -2 || p[2] > p[4] + 2 || p[3] > p[5] + 2 ? `弹窗停在 左${p[0]} 上${p[1]} 右${p[2]} 下${p[3]}（屏幕 ${p[4]}×${p[5]}）` : '');
      console.log(`  ${dead ? '崩溃' : '没事'} ${at} | 加载了 ${l} 次，${info ? `${(quiet / 1000).toFixed(1)} 秒前报过平安，字数 ${info.len}${btn ? '，弹窗 左上右下、屏幕宽高、毫秒 ' + info.pop : ''}${at.includes('orbit') ? '，' + info.fs : ''}${info.e.length ? '，报错 ' + info.e.join(' / ') : ''}` : '页面没报过平安'}`);
      if (dead) crash++; if (back) continue; const say = (kind, d) => { bad++; console.log(`FOUND [${kind}] iOS ${VER} ${at} | ${d}`); };
      if (dead) say('崩溃', `加载了 ${l} 次，${info ? '字数 ' + info.len : '页面没报过平安'}`); else { if (info.e.length) say('报错', info.e.join(' / ')); if (info.len < 40) say('页面是空的', info.text); if (off) say('弹窗位置', off); if (at.includes('orbit') && info.fs === '不能全屏，有按钮') say('用不了', '大屏的全屏按钮'); }
    }
    console.log(`  ${seen} 页里 ${crash} 页崩溃`);
  }
  let log = ''; try { log = sim('spawn', ID, 'log', 'show', '--last', '30m', '--style', 'compact', '--predicate', 'subsystem == "com.apple.WebKit" AND (eventMessage CONTAINS[c] "reason=crash" OR eventMessage CONTAINS[c] "crashed")'); } catch {}
  const lines = log.split('\n').filter((x) => /crash/i.test(x) && !/predicate/.test(x)); console.log(`系统日志里的崩溃记录 ${lines.length} 条`); for (const x of lines.slice(0, 6)) console.log('  ' + x.slice(0, 260));
  console.log(`结果：看了 ${PAGES.length} 页，发现 ${bad} 条`); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
