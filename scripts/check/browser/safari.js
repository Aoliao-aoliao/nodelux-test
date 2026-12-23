// 真的 Safari（mac 自带的 safaridriver）：每一页打开看报错、点开菜单，再把几样关键操作做一遍。
// 用法：node safari.js <面板地址> <密码>（mac.sh 会先把 safaridriver 开在 4444 端口）；PAGES 换要看的页面，ONLY 只做名字对得上的几项（正则），不看页面
const fs = require('fs'), { execFileSync, execSync } = require('child_process');
const [,, BASE, PASS] = process.argv, OUT = process.env.OUT || 'out', ONLY = process.env.ONLY || '', OLD = !!process.env.OLD, ME = 'Safari' + (OLD ? '（修之前的面板）' : '');
const SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 18150, U = `http://127.0.0.1:${PORT}`;
let S = '';
const wd = async (method, path, body) => { const r = await fetch('http://127.0.0.1:4444' + path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body || {}) : undefined }); const j = await r.json(); if (j.value && j.value.error) throw new Error(`${j.value.error}：${String(j.value.message).slice(0, 200)}`); return j.value; };
const cmd = (method, path, body) => wd(method, `/session/${S}${path}`, body);
const js = (f, ...args) => cmd('POST', '/execute/sync', { script: `return (${f}).apply(null, arguments)`, args });
const KEY = 'element-6066-11e4-a52e-4f735466cecf';
const el = async (css, words = '') => { const e = await js((c, w) => [...document.querySelectorAll(c)].filter((x) => x.getClientRects().length && x.innerText.replace(/\s+/g, ' ').includes(w))[0] || null, css, words); if (!e) throw new Error(`页面上没有 ${css} ${words}`); return e; };
const click = async (e) => { await js((x) => x.scrollIntoView({ block: 'center' }), e); await sleep(150); await cmd('POST', `/element/${e[KEY]}/click`); };
const type = (e, text) => cmd('POST', `/element/${e[KEY]}/value`, { text });
const body = () => js(() => document.body.innerText.replace(/\s+/g, ' '));
const go = async (u, ms = 3000) => { await cmd('POST', '/url', { url: u.startsWith('http') ? u : U + u }); await sleep(ms); };
const until = async (f, ms, m) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await f().catch(() => null); if (v) return v; await sleep(400); } throw new Error(m); };
const must = (c, m) => { if (!c) throw new Error(m); };
const crashes = () => { try { return fs.readdirSync(process.env.HOME + '/Library/Logs/DiagnosticReports').filter((f) => /WebContent|Safari|WebKit/i.test(f)); } catch { return []; } };
let ok = 0, n = 0, seen = 0; const T0 = Date.now(), found = new Set(), note = (k, at, d) => { const x = `[${k}] ${ME} ${at} | ${String(d).replace(/\s+/g, ' ').slice(0, 420)}`; if (!found.has(x)) console.log((OLD ? '  旧版有毛病 ' : 'FOUND ') + x); found.add(x); };
// 先用系统的截屏：safaridriver 自己截的图在虚拟机里是黑的
const shot = async (name) => { const f = `${OUT}/mac_${String(++n).padStart(2, '0')}_${name.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60)}.png`; try { execFileSync('screencapture', ['-x', f], { stdio: 'ignore', timeout: 20000 }); if (fs.statSync(f).size > 20000) return; } catch {} fs.writeFileSync(f, Buffer.from(await cmd('GET', '/screenshot'), 'base64')); };
const step = async (name, fn) => { if (ONLY && name !== '登录' && !new RegExp(ONLY).test(name)) return; try { await js(() => { window.__e = []; }).catch(() => {}); const d = await fn(), e = await js(() => window.__e || []).catch(() => []); if (e.length) throw new Error('页面报错：' + [...new Set(e)].join('；')); ok++; console.log(`  对 ${name}${d ? '：' + String(d).slice(0, 260) : ''}`); } catch (e) { note('用不了', name, e.message); await shot('不对_' + name).catch(() => {}); } };
const look = () => {
  const W = document.documentElement.clientWidth, out = [], sw = document.scrollingElement.scrollWidth;
  if (sw > W + 2) out.push(['撑出屏幕', `${sw} > ${W} ` + [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > W + 2).slice(0, 3).map((e) => e.tagName + '.' + String(e.className).slice(0, 40)).join(' > ')]);
  const st = document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getComputedTiming().endTime !== Infinity && a.currentTime < a.effect.getComputedTiming().endTime).map((a) => a.animationName || a.transitionProperty);
  if (document.body.innerText.trim().length < 20) out.push(['页面是空的', document.body.innerText.trim()]);
  for (const i of document.images) if (i.complete && !i.naturalWidth && i.getAttribute('src')) out.push(['图片打不开', i.getAttribute('src')]);
  return { out, st, e: window.__e || ['转发层没加上脚本'] };
};
// 页面上能点开的东西：记下位置，逐个点开，看菜单出来没有、有没有自己又关上
const openers = () => [...([...document.querySelectorAll('[role=dialog],[aria-modal=true]')].filter((e) => e.getClientRects().length).pop() || document).querySelectorAll('button[aria-haspopup],[role=combobox],button[aria-expanded="false"]')].filter((e) => e.getClientRects().length && !e.disabled && !e.closest('[inert]')).slice(0, 6);
const state = (e) => ({ open: e.getAttribute('aria-expanded') === 'true' || !!document.querySelector('[role=listbox],[role=menu],[role=dialog],dialog[open],.ds-popover,[aria-modal=true]'), name: (e.getAttribute('aria-label') || e.innerText || '').trim().slice(0, 24) });
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); let slow = null; await require('./hook-proxy').open(BASE, PORT, { slow: (u) => slow ? slow(u) : 0 });
  const caps = { browserName: 'Safari' }; let s; for (let i = 0; !s; i++) try { s = await wd('POST', '/session', { capabilities: { alwaysMatch: caps } }); } catch (e) { if (i > 4) throw e; console.log('  还没开起来：' + e.message); await sleep(15000); }
  S = s.sessionId; console.log(`${ME} ${s.capabilities.browserVersion}，${s.capabilities.platformName}`);
  await cmd('POST', '/window/rect', { x: 0, y: 0, width: 1440, height: 900 }).catch(() => {});
  await go('/__blur', 1500); await shot('毛玻璃');
  await step('登录', async () => { await go('/login'); await type(await el('input[type=password]'), PASS); await click(await el('button[type=submit]')); await until(() => js(() => !location.pathname.startsWith('/login')), 20000, '没登录进去：' + (await body()).slice(0, 200)); });
  await step('时区和安全环境', async () => { await go('/'); const t = await js(() => ({ z: Intl.DateTimeFormat().resolvedOptions().timeZone, b: new Intl.DateTimeFormat('zh-CN', { timeZone: 'Etc/GMT-8', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.UTC(2026, 0, 31, 16, 5))), s: isSecureContext, tip: (document.body.innerText.match(/页面时间均为北京时间[^\n]*/) || [''])[0] })); must(t.b === '2026/02/01 00:05', '北京时间换算不对：' + t.b); must(t.z === 'Asia/Shanghai' || t.tip, '浏览器时区是 ' + t.z + '，页面没注明北京时间'); return JSON.stringify(t); });

  const svc = (JSON.stringify(await js(() => fetch('/api/service-status').then((r) => r.json())).catch(() => ({}))).match(/"public_key":"([^"]+)"/) || [])[1];
  const admin = JSON.parse(execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: 'click', ONLY: '' }, encoding: 'utf8' })).flatMap((x) => x.pages.split(','));
  const pages = (process.env.PAGES ? process.env.PAGES.split(',') : ['/', ...['status', 'ip-info', 'network-quality', 'mtr-monitor', 'terminal', 'manual-diagnosis/tcping', 'manual-diagnosis/iperf3'].map((x) => `/stats/@sid/#${x}`), '/network-quality', '/service-status', ...(svc ? ['/service-status/services/' + svc] : []), '/theme/orbit', ...admin]).map((x) => x.replace('@sid', SID));
  const lookAll = async () => { for (const u of pages) {
    if (Date.now() - T0 > 45 * 60000) { console.log(`  时间到，还有 ${pages.length - seen} 页没看`); break; } seen++;
    const at = u.replace(SID, '@sid').replace(svc, '@svc'); try {
      await go('about:blank', 100); await go(u, u.includes('orbit') ? 9000 : 3500); let r = await js(look); if (r.st.length) { await sleep(3000); r = await js(look); if (r.st.length) note('动画没播完', at, `${r.st.length} 处 ${[...new Set(r.st)].slice(0, 5)}`); }
      for (const [k, d] of r.out) note(k, at, d); for (const e of new Set(r.e)) note('报错', at, e); await shot(at);
      let done = 0; for (let i = 0; i < 6; i++) {
        const e = (await js(openers))[i]; if (!e) break; const { name } = await js(state, e); if (/退出|断开|连接|全屏/.test(name)) continue;
        try { await click(e); await sleep(500); const a = await js(state, e).catch(() => ({ open: true })); if (!a.open) note('点不开', at, name); else { await sleep(500); const b = await js(state, e).catch(() => ({ open: true })); if (!b.open) note('自己又关上了', at, name); done++; } } catch (x) { note('点不动', at, `${name}：${x.message}`); }
        const e2 = await js(() => window.__e.splice(0)).catch(() => []); for (const x of new Set(e2)) if (!r.e.includes(x)) note('报错', at + ' 点「' + name + '」', x);
        await go('about:blank', 50); await go(u, u.includes('orbit') ? 4000 : 2000); // 每点一个都从头来，不受上一个的影响
      }
      console.log(`  看过 ${at}，点开 ${done} 个`);
    } catch (e) { note('打不开', at, e.message); }
  } };

  if (!ONLY) await lookAll();
  console.log('== 关键操作');
  await step('打开主要页面不崩溃', async () => {
    const had = new Set(crashes()), bad = [], main = ['/', `/stats/${SID}/#status`, `/stats/${SID}/#network-quality`, `/stats/${SID}/#terminal`, '/network-quality', '/service-status', '/theme/orbit', '/admin/dashboard', '/admin/servers', `/admin/servers/${SID}`, '/admin/monitor', '/admin/notification', '/admin/personalization', '/admin/settings', '/admin/security-settings', '/admin/log-management'];
    for (const u of main) { const t = await go(u, 5000).then(body).catch((e) => '读不到页面：' + e.message), c = crashes().filter((f) => !had.has(f)); c.forEach((f) => had.add(f)); await shot('打开 ' + u.replace(SID, 'sid')).catch(() => {}); if (c.length || t.length < 40 || /读不到页面|problem repeatedly occurred|重复出现问题/.test(t)) bad.push(`${u.replace(SID, '@sid')} 崩溃报告 ${c.length} 份，页面上是「${t.slice(0, 80)}」`); }
    await sleep(15000); const c = crashes().filter((f) => !had.has(f)); if (c.length) bad.push(`后来又多了 ${c.length} 份崩溃报告`); must(!bad.length, bad.join('；')); return `${main.length} 页`;
  });
  await step('TCPing 的预设目标', async () => { await go(`/stats/${SID}/#manual-diagnosis/tcping`); await click(await el('input[aria-label="目标域名或 IP"]')); await sleep(500); const x = await el('.md-target-choice'), w = (await js((e) => e.innerText, x)).split(':')[0].trim(); await click(x); await sleep(500); const v = await js(() => document.querySelector('input[aria-label="目标域名或 IP"]').value); must(v === w, `点了「${w}」，输入框里是「${v}」`); return v; });
  await step('TCPing 目标右边的箭头', async () => {
    await go(`/stats/${SID}/#manual-diagnosis/tcping`); const shown = () => js(() => !!document.querySelector('.md-target-menu')), open = async () => { await click(await el('button[aria-label="预设与历史目标"]')); await until(shown, 3000, '点了箭头，列表没有出来'); }, gone = (w) => until(async () => !(await shown()), 3000, w + '，列表没有收起来');
    await open(); await click(await el('section[aria-label=TCPing] h3')); await gone('点别处'); await open(); await cmd('POST', '/actions', { actions: [{ type: 'key', id: 'k', actions: [{ type: 'keyDown', value: '\uE00C' }, { type: 'keyUp', value: '\uE00C' }] }] }); await gone('按 ESC');
    await open(); const x = await el('.md-target-choice'), w = (await js((e) => e.innerText, x)).split(':')[0].trim(); await click(x); await gone('选了一项'); const v = await js(() => document.querySelector('input[aria-label="目标域名或 IP"]').value); must(v === w, `点了「${w}」，输入框里是「${v}」`); return v;
  });
  await step('复制按钮', async () => { await go('/network-quality'); await click(await el('tr[data-id] .nqb-node-name')); await sleep(2500); await click(await el('button[aria-label="复制链接"]')); await sleep(600); const t = await body(); must(/链接已复制/.test(t), '没有提示复制成功：' + (t.match(/https?:\S+/) || [''])[0]); const b = execSync('pbpaste').toString(); must(/network-quality\?/.test(b), '剪贴板里是 ' + JSON.stringify(b.slice(0, 100))); return b; });
  await step('复制要先问服务器拿的命令', async () => { await go('/admin/servers', 3500); await click(await js((s) => document.querySelector(`tr.srv-row[data-server-sid="${s}"] button[aria-label$="更多操作"]`), SID)); await sleep(1800); await click(await el('button', 'Linux/macOS')); await sleep(2500); const t = await body(); must(/已复制安装/.test(t), '没有提示复制成功：' + t.slice(-200)); const b = execSync('pbpaste').toString(); must(/install/.test(b), '剪贴板里是 ' + b.slice(0, 80)); return '复制成功'; });
  await step('下载日志文件', async () => {
    const dir = process.env.HOME + '/Downloads', has = (f) => fs.existsSync(`${dir}/${f}`) && fs.statSync(`${dir}/${f}`).size > 0; for (const f of fs.readdirSync(dir).filter((x) => /\.(log|txt)$/.test(x))) fs.rmSync(`${dir}/${f}`, { force: true });
    await go('/admin/log-management', 3500); await click(await el('button,[role=tab]', '空间与文件')); await sleep(1500); const b = await el('table button', '下载'), name = ((await js((x) => x.closest('tr').innerText, b)).match(/[\w.-]+\.log\b/) || [''])[0]; must(name, '那一行里没有日志文件名'); await click(b); const got = await until(async () => has(name), 15000, '').catch(() => false);
    // 顺便看这种浏览器认不认「点完马上收回地址」的老写法
    for (const [f, ms] of [['early.txt', 0], ['late.txt', 5000]]) { await js((n, t) => { const u = URL.createObjectURL(new Blob(['hello'.repeat(9999)])), a = document.createElement('a'); a.href = u; a.download = n; document.body.append(a); a.click(); a.remove(); if (t) setTimeout(() => URL.revokeObjectURL(u), t); else URL.revokeObjectURL(u); }, f, ms); await sleep(4000); }
    const d = `马上收回地址${has('early.txt') ? '能' : '不能'}下载，晚点收回${has('late.txt') ? '能' : '不能'}下载；下载文件夹里有 ${fs.readdirSync(dir).join('、')}`; must(got, name + ' 没下载下来；' + d); return `${name} 下载下来了；${d}`;
  });
  await step('终端能打开（连开 10 次）', async () => { for (let i = 0; i < 10; i++) { await go('about:blank', 50); await go(`/stats/${SID}/#terminal`, 4000); const t = await body(), e = await js(() => window.__e || []); must(/SSH|连接/.test(t) && !/暂时无法显示/.test(t), `第 ${i + 1} 次打不开：${t.slice(0, 160)}；报错 ${e.join('；')}`); } return '都正常'; });
  await step('改名字、保存、再看', async () => { await go(`/admin/servers/${SID}`, 4000); const i = await js(() => [...document.querySelectorAll('input')].find((x) => /名称/.test((x.labels && x.labels[0] || {}).innerText || x.getAttribute('aria-label') || '')) || null); must(i, '没找到名称输入框'); await js((x) => x.scrollIntoView({ block: 'center' }), i); await cmd('POST', `/element/${i[KEY]}/clear`); await type(i, 'Safari 改的'); await click(await js(() => [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length && /^\s*保存/.test(b.innerText) && !b.disabled).pop() || null)); await sleep(2500); await go(`/admin/servers/${SID}`, 4000); const v = await js(() => [...document.querySelectorAll('input')].some((x) => x.value === 'Safari 改的')); must(v, '刷新后不是刚改的名字'); });
  await step('日期选择：点日历里的一天', async () => { await go('about:blank', 100); await go(`/admin/servers/${SID}#billing`, 4000); await click(await js(() => [...document.querySelectorAll('.admin-datetime-field')].find((x) => x.querySelector('#srv-billing-expire-date')).querySelector('.admin-datetime-trigger'))); await sleep(600); const d = await js(() => [...document.querySelectorAll('.admin-datepicker-day[data-date$="-15"]')].find((x) => x.getClientRects().length) || null); must(d, '日历没打开'); await click(d); await sleep(400); const v = await js(() => [...document.querySelectorAll('input')].map((x) => x.value).filter((x) => /^\d{4}-\d{2}-15$/.test(x))[0] || ''); must(v, '点了 15 号，输入框没变'); return v; });
  await step('首页还没加载完就点「后台」，不会又被拉回首页', async () => { // 地图的脚本一直下不完，后台也要 5 秒才打开
    await go('about:blank', 100); slow = (u) => /\/GeoMap-[^/]*\.js/.test(u) ? 25000 : /^\/admin\/?$/.test(u) ? 5000 : 0; try { await go('/', 2500); await click(await el('a[href="/admin"]')); await sleep(14000); const at = await js(() => location.pathname); must(at.startsWith('/admin'), `点了「后台」，14 秒后却停在 ${at}`); return `到了 ${at}`; } finally { slow = null; await go('about:blank', 100); }
  });
  await step('首页 → 后台 → 后退，页面还在更新', async () => { await go('/', 4000); await until(() => js(() => window.__f > 0), 15000, '首页没有实时数据'); await go('/admin/servers', 3000); await cmd('POST', '/back'); await sleep(1500); await until(() => js(() => /节点情况/.test(document.body.innerText)), 10000, '没回到首页'); const a = await js(() => ({ f: window.__f, b: window.__back })); await until(async () => (await js(() => window.__f)) > a.f + 1, 25000, '后退以后不更新了，' + JSON.stringify(a)); return a.b ? '整页缓存恢复的，还在更新' : '重新加载的，还在更新'; });
  console.log(`结果：看了 ${seen} 页，操作对 ${ok} 项，发现 ${found.size} 条`); await cmd('DELETE', '').catch(() => {}); process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
