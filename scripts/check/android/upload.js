// 安卓模拟器里真的安卓系统和它自带的 Chrome：打开节点的文件管理，手指点「上传文件」，在安卓自带的文件选择器里选文件，再核对传到节点上的内容。
// 页面用 Playwright 遥控（登录、进目录、读页面上的字）。点「上传文件」和选文件用的是系统的触摸（adb input tap），等于手指点；
// 不用 Playwright 的文件接口，所以走的是真手机上的那条路：Chrome 弹出系统的选择器，选回来的是 content:// 开头的文件，页面再把它读出来传上去。
// 用法：OUT=<放截图的目录> node upload.js <面板地址> <节点 sid> <节点上接收的目录> <小文件> <大文件> <一起选的两个文件>（这些文件要先放进手机的「下载」文件夹）
const { _android: android } = require('playwright-core'), { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const [,, BASE, SID, TO, ...FILES] = process.argv, OUT = process.env.OUT || '.', PASS = process.env.PASS || 'Test-Pass-123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), T0 = Date.now(), log = (s) => console.log(`[${Math.round((Date.now() - T0) / 1000)} 秒] ${s}`);
const adb = (...a) => execFileSync('adb', a.map(String), { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 26 });
let shots = 0; const shot = (name) => { try { fs.writeFileSync(path.join(OUT, `${String(++shots).padStart(2, '0')}-${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 30000, maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'pipe'] })); } catch (e) { log('截图失败：' + String(e.stderr || e.message).replace(/\s+/g, ' ').slice(0, 160)); } };
const un = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// 屏幕上现在有什么（系统的界面树）：每一样的字、说明、是哪个程序的、中心在哪。界面一直在动的时候系统读不出来，返回 null
const ui = () => {
  let x = ''; try { adb('shell', 'rm -f /sdcard/nlx-ui.xml; uiautomator dump /sdcard/nlx-ui.xml >/dev/null 2>&1'); x = adb('exec-out', 'cat', '/sdcard/nlx-ui.xml'); } catch { return null; }
  const out = []; for (const n of x.match(/<node\b[^>]*>/g) || []) { const a = (k) => un((n.match(new RegExp(` ${k}="([^"]*)"`)) || [])[1] || ''), b = (a('bounds').match(/\d+/g) || []).map(Number); if (b.length === 4) out.push({ text: a('text'), desc: a('content-desc'), pkg: a('package'), x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 }); }
  return out.length ? out : null;
};
const has = (nodes, re) => nodes.find((n) => re.test(n.text) || re.test(n.desc)), tap = (n) => adb('shell', 'input', 'tap', Math.round(n.x), Math.round(n.y));
const top = (nodes) => { const c = {}; for (const n of nodes) c[n.pkg] = (c[n.pkg] || 0) + 1; return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || ''; };
const seen = (nodes) => nodes ? `${top(nodes)}：` + [...new Set(nodes.map((n) => n.text || n.desc).filter(Boolean))].join('｜').slice(0, 400) : '读不出来';
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'), size = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n + ' 字节';
(async () => {
  let ok = 0, bad = 0, gone = '', again = true; const prop = (k) => adb('shell', 'getprop', k).trim(), must = (c, m) => { if (!c) throw new Error(m); };
  const NAME = `安卓 ${prop('ro.build.version.release')}（API ${prop('ro.build.version.sdk')}）Chrome ${(adb('shell', 'dumpsys', 'package', 'com.android.chrome').match(/versionName=(\S+)/) || [])[1] || '?'}`;
  // gone：Chrome 整个没了（不是页面崩了）时的报错。头一回遇到不算不对，后面的步骤不做，换一个新的 Chrome 整个重来（见最后）
  const step = async (name, fn) => {
    if (gone) return;
    try { const d = await fn(); ok++; console.log(`  对 ${name}：${d}`); } catch (e) {
      const m = String(e.message).replace(/\s+/g, ' ').slice(0, 900);
      if (again && /has been closed|Browser closed|Target closed/i.test(m)) { gone = m; console.log(`  中断 ${name}：Chrome 没了（${m.slice(0, 200)}）`); return; }
      bad++; shot('不对'); console.log(`FOUND [用不了] ${NAME} ${name} | ${m}`);
    }
  };
  const wait = async (fn, what, ms = 30000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await fn(); if (v) return v; await sleep(500); } throw new Error(typeof what === 'function' ? await what() : what); };
  const [device] = await android.devices(); if (!device) { console.log('FOUND [脚本] 没有连上安卓模拟器'); console.log('结果：对 0，不对 1'); return; }
  device.setDefaultTimeout(90000); const [W, H] = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)/).slice(1).map(Number); log(`${device.model()}，${NAME}，屏幕 ${W}x${H}`);
  // 整个过程做一遍
  const once = async () => {
    const ctx = await device.launchBrowser(), p = await ctx.newPage(), errs = []; p.setDefaultTimeout(30000); p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
    const s = p.locator('section[aria-label="文件管理"]'), state = () => s.locator('.sftp-status').innerText(), box = s.locator('input[aria-label="目录路径"]');

    // 页面现在每秒刷新几帧：等到第一帧以后再数两秒。模拟器没有显卡，画面靠处理器算，本来就慢（每秒不到一帧也有，
    // 所以第一帧最多等 10 秒）；10 秒里一帧都没有才是页面不动了，返回 0
    const fps = () => p.evaluate(() => new Promise((r) => { let k = 0, t1 = 0; const t0 = performance.now(), done = () => r(k ? Math.max(0.1, Math.round(k / ((performance.now() - t0) / 1000) * 10) / 10) : 0), f = () => { k++; t1 = t1 || performance.now(); if (performance.now() - t1 < 2000) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); setTimeout(done, 10000); }));
    // 上一步没做完留下的选择器按返回键收掉；Chrome 自己弹的「保存密码」「翻译这个网页」往上划走（真手机上也会弹，过一会儿自己消失）；
    // 模拟器慢的时候系统会弹「某某没有响应」，点「等待」（它挡着的时候页面不在最前面，不刷新画面）
    const tidy = async () => {
      for (let i = 0; i < 6; i++) {
        const nodes = ui(); if (!nodes) { await sleep(800); continue; } let n, m;
        if ((m = has(nodes, /isn.t responding|没有响应|无响应/)) && (n = has(nodes, /^(Wait|等待)$/))) { tap(n); log(`系统弹了「${m.text || m.desc}」，点了「${n.text || n.desc}」`); await sleep(1500); continue; }
        if (!/chrome/.test(top(nodes))) { adb('shell', 'input', 'keyevent', 4); await sleep(1200); continue; }
        if (!(n = has(nodes, /^(Save password\?|Translate page\?|要保存密码吗？|翻译此网页？)$/))) return;
        adb('shell', 'input', 'swipe', Math.round(n.x), Math.round(n.y), Math.round(n.x), Math.round(n.y) - 400, 120); await sleep(1200);
      }
    };

    await step('登录，打开文件管理，进到接收文件的目录', async () => {
      await p.goto(BASE + '/login'); await tidy(); shot('登录页'); const live = await p.evaluate(() => new Promise((r) => { const t = setTimeout(() => r(false), 5000); requestAnimationFrame(() => { clearTimeout(t); r(true); }); }));
      must(live, `页面不刷新画面（${await p.evaluate(() => document.visibilityState + (document.hasFocus() ? '，在最前面' : '，不在最前面'))}），屏幕上是 ${seen(ui())}`); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForLoadState('load'); shot('登录后');
      await p.goto(`${BASE}/stats/${SID}/#terminal`); await p.locator('button[aria-label="文件管理"]').click(); await s.waitFor(); await wait(async () => /\d+ 项/.test(await state()), async () => '目录没有打开：' + await state().catch(() => '读不到'));
      await box.fill(TO); await box.press('Enter'); await wait(async () => (await box.inputValue()) === TO && /\d+ 项/.test(await state()), async () => `没有进到 ${TO}：` + await state()); shot('文件管理');
      const v = await p.evaluate(() => ({ w: innerWidth, h: innerHeight, k: devicePixelRatio, ua: navigator.userAgent })); return `页面 ${v.w}x${v.h}（一个点 ${v.k} 个像素），每秒刷新 ${await fps()} 帧，${v.ua}`;
    });

    // 手指点页面上的一样东西。先在整个页面上盖一层看不见的东西，点一下屏幕正中，看页面说点在哪，就知道页面和屏幕差多少；撤掉那一层，再去点真正要点的地方。
    // 返回页面收到的那一下：点到的按钮、是不是触摸、是不是真的操作（不是脚本模拟的）
    const finger = async (loc, label) => {
      await loc.scrollIntoViewIfNeeded(); await sleep(500); const off = () => p.evaluate(() => document.querySelectorAll('#nlx-probe').forEach((x) => x.remove())); await off();
      await p.evaluate(() => { const d = document.createElement('div'); d.id = 'nlx-probe'; d.style.cssText = 'position:fixed;inset:0;z-index:2147483647'; window.__probe = null; d.addEventListener('pointerdown', (e) => { window.__probe = { x: e.clientX, y: e.clientY }; }); document.body.appendChild(d); });
      // 头一下有时页面收不到（安卓 14 自带的 Chrome 113 上回回这样，第二下就好），所以最多点 3 次；点了几次写进结果里
      let at = null, tries = 0;
      try { while (!at && tries < 3) { tries++; adb('shell', 'input', 'tap', W / 2, H / 2); at = await wait(() => p.evaluate(() => window.__probe), '', 4000).catch(() => null); } } finally { await sleep(400); await off(); }
      must(at, `点了 ${tries} 次屏幕正中，页面都没有收到，上面盖着别的东西：` + seen(ui()));
      const k = await p.evaluate(() => devicePixelRatio * visualViewport.scale), r = await loc.boundingBox(), x = Math.round(W / 2 + (r.x + r.width / 2 - at.x) * k), y = Math.round(H / 2 + (r.y + r.height / 2 - at.y) * k);
      await p.evaluate(() => { window.__hits = []; if (!window.__spy) { window.__spy = 1; addEventListener('click', (e) => window.__hits.push({ label: ((e.target.closest && e.target.closest('button')) || e.target).getAttribute('aria-label'), real: e.isTrusted, kind: e.pointerType }), true); } });
      adb('shell', 'input', 'tap', x, y); const hit = await wait(() => p.evaluate(() => window.__hits[0]), `手指点了屏幕上的 ${x},${y}，页面没有收到点击`, 8000);
      must(hit.label === label && hit.real && hit.kind === 'touch', `想点「${label}」，页面收到的是 ${JSON.stringify(hit)}`); return { ...hit, tries };
    };
    // 系统的文件选择器里把这几个文件选回来（一个就直接点，几个就长按第一个、再点其余的、最后点「选择」）。返回一路上点了什么
    const pick = async (names) => {
      const did = [], left = [...names]; let last = '', down = 0, pressed = false, n;
      for (let i = 0; i < 50; i++) {
        await sleep(1200); const nodes = ui(); if (!nodes) continue; const pkg = top(nodes); last = seen(nodes);
        if (!left.length && /chrome/.test(pkg)) return did;   // 选完，回到 Chrome 了
        // 长按过、一个都没选上，选择器却关了：那一下被当成了点一下，只带回去一个文件。整个重来，见 upload
        if (pressed && left.length === names.length && /chrome/.test(pkg)) throw Object.assign(new Error(`长按被模拟器当成了点一下，选择器只选了一个就关了，点过：${did.join('、')}`), { again: true });
        if ((n = has(nodes, /^(While using the app|Only this time|Allow|仅在使用该应用时允许|允许)$/i))) { tap(n); did.push('允许权限'); continue; }
        if (left.length && (n = nodes.find((x) => x.text === left[0]))) {
          if (left.length === names.length) shot('选择器里的文件');
          if (names.length > 1 && left.length === names.length) {
            // 选几个要先长按第一个，进到多选。模拟器画面慢到每秒不到一帧的时候，按下和抬起会挤在一起被处理，长按就成了点一下，
            // 选择器当成只选这一个、关掉了。所以按久一点（4 秒），按完看屏幕：写着「已选 1 个」才算按上，没有就再看一轮
            pressed = true; adb('shell', 'input', 'swipe', n.x, n.y, n.x, n.y, 4000); await sleep(1500); const now = ui();
            if (now && has(now, /\bselected\b|已选/)) { did.push(`长按「${left.shift()}」`); continue; }
            did.push('长按没按上'); if (did.filter((x) => x === '长按没按上').length > 5) break; continue;
          }
          tap(n); did.push(`点「${left.shift()}」`); continue;
        }
        if (!left.length && (n = has(nodes, /^(Select|Open|选择|打开)$/i))) { shot('选好了'); tap(n); did.push(`点「${n.text || n.desc}」`); continue; }
        if (!left.length) continue;
        // Chrome 先问用什么选：拍照、录像，还是从手机里选。从手机里选的那一项，各个系统叫法不一样（安卓 14 叫 Media，15 叫 Media picker，16 叫 Photos & videos）
        if (/intentresolver|^android$/.test(pkg) && (n = has(nodes, /^(Files|Photos & videos|Media picker|Media|文件|照片和视频|媒体选择器|媒体)$/))) { shot('选择操作'); tap(n); did.push(`点「${n.text || n.desc}」`); continue; }
        if (/chrome/.test(pkg)) continue;   // 选择器还没出来
        if (down < 2 && (n = has(nodes, /^(Downloads?|下载|下载内容)$/))) { down++; shot('选择器'); tap(n); did.push('进「下载」'); continue; }
        if ((n = has(nodes, /^(Show roots|显示根目录)$/))) { down = 0; shot('选择器'); tap(n); did.push('打开侧边栏'); continue; }
      }
      throw new Error(`在系统的文件选择器里没有选成，点过：${did.join('、') || '什么都没点'}；屏幕上最后是 ${last}`);
    };
    const upload = async (files) => {
      const names = files.map((f) => path.basename(f)), to = names.map((n) => path.join(TO, n)); let hit, did, redo = 0;
      for (;;) {
        for (const f of to) fs.rmSync(f, { force: true }); await tidy();
        hit = await finger(s.locator('button[aria-label="上传文件"]'), '上传文件');
        try { did = await pick(names); break; } catch (e) {
          if (!e.again || ++redo > 2) throw e;
          // 选择器只带回来第一个文件，页面已经在传它：等它传完（最多一分钟）再重来，免得两回上传搅在一起
          log('  ' + e.message + '，重来'); await wait(() => fs.existsSync(to[0]) && fs.statSync(to[0]).size === fs.statSync(files[0]).size, '', 60000).catch(() => {}); await sleep(3000);
        }
      }
      const why = async () => `页面上写着「${await state().catch(() => '读不到')}」${errs.length ? '，页面报错：' + errs.join('；') : ''}`;
      await wait(() => to.every((f, i) => fs.existsSync(f) && fs.statSync(f).size === fs.statSync(files[i]).size), async () => '文件没有传到节点上，' + await why(), 120000);
      for (const [i, f] of files.entries()) must(sha(f) === sha(to[i]), `${names[i]} 传到节点上的内容和手机里的不一样`);
      await wait(async () => (await state()).includes(`已上传 ${names.length} / ${names.length}`), async () => '文件传上去了，页面没有写已上传，' + await why()); const list = await s.innerText();
      // 从选择器回来以后页面要接着刷新画面。模拟器画得慢，屏幕上的画面会比页面晚几秒，所以「传完」这张截图可能还是传到一半的样子，最后那张「最后」才是停下来以后的
      const rate = await fps(); must(rate > 0 && await p.evaluate(() => document.visibilityState === 'visible'), `选完文件回到页面以后，页面不再刷新画面（每秒 ${rate} 帧）`); shot('传完');
      for (const n of names) must(list.includes(n), `文件列表里没有 ${n}`); must(!errs.length, '页面报错：' + errs.join('；'));
      return `手指点到「${hit.label}」${hit.tries > 1 ? `（先点屏幕正中对位置，第 ${hit.tries} 下页面才收到）` : ''}，${did.join('、')}${redo ? `（之前有 ${redo} 回长按被模拟器当成了点一下，重来才选上）` : ''}；${files.map((f, i) => `${names[i]}（${size(fs.statSync(f).size)}）`).join('、')} 传到节点上内容一样，页面写着「${(await state()).replace(/\s+/g, ' ')}」，回到页面后每秒刷新 ${rate} 帧`;
    };
    if (ok) {
      await step('手指点「上传文件」，在系统的选择器里选一个名字带中文和空格的小文件', () => upload([FILES[0]]));
      await step('再传一个几兆的大文件', () => upload([FILES[1]]));
      await step('一次选两个文件', () => upload([FILES[2], FILES[3]]));
      if (!gone) { await sleep(8000); shot('最后'); }   // 不碰屏幕等 8 秒再截一张：屏幕上应该已经是传完的样子（已上传 2 / 2，四个文件都在）
    }
    await ctx.close().catch(() => {});
  };
  await once();
  // 模拟器刚开机的头几分钟，Google 服务（com.google.android.gms.persistent）会自己重启一次，系统连带把正用着它的 Chrome 关掉
  // （日志里是 Killing …com.android.chrome…: depends on provider … in dying proc com.google.android.gms.persistent）。不是页面的问题：
  // 等一会儿换一个新的 Chrome 整个重来，只重来这一次，上面那一遍不算；系统为什么关它，从日志里找出来写上
  if (gone) {
    let why = ''; try { why = (adb('logcat', '-d', '-t', '6000').match(/Killing \d+:com\.android\.chrome\/[^\n]*/g) || []).pop() || ''; } catch { }
    log(`Chrome 中途被系统关掉了（${why.replace(/\s+/g, ' ').slice(0, 240) || '日志里没找到原因'}），等 20 秒换一个新的 Chrome 整个重来一遍`);
    ok = 0; bad = 0; gone = ''; again = false; await sleep(20000); await once();
  }
  console.log(`结果：对 ${ok}，不对 ${bad}`); await device.close().catch(() => {});
})().catch((e) => { console.log(`FOUND [脚本] ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 600)}`); console.log('结果：对 0，不对 1'); process.exit(0); });
