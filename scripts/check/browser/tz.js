// 时区检查：面板里的时间全部按北京时间写，不管浏览器设的是哪个时区、哪种语言。
// 1. 同一页在几种时区里同时打开，写出来的时间、日期、天数必须和北京时区的浏览器一样；图表的横轴刻度要和悬停提示对得上；
//    浏览器不在东八区时，有时间的页面要写明是北京时间。
// 2. 每个时区里真的填一遍日期时间：保存 → 刷新 → 和接口、数据库里的值对（tz-fill.js）。
// 用法：node tz.js <面板地址> <密码>（先跑 seed.sh，会停掉面板补一段历史再起来）；环境变量 BROWSER 换浏览器，PART=look 或 fill 只跑一半，SHARD=1/3 只看三分之一的页面，ONLY 只看某一页
const { launch, context, NAME } = require('../../ui-crawl/browser'), fs = require('fs'), { execSync, spawn } = require('child_process');
const [,, BASE, PASS] = process.argv, D = '/tmp/nlx-ui', PART = process.env.PART || '', ONLY = process.env.ONLY || '';
const ZONES = [['Asia/Shanghai', 'zh-CN'], ['America/Chicago', 'en-US'], ['Pacific/Auckland', 'zh-CN'], ['Asia/Kolkata', 'zh-CN'], ['Asia/Shanghai', 'en-US']];
const SID = JSON.parse(fs.readFileSync(D + '/agent.json', 'utf8')).sid, sh = (c) => execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const seen = new Set(), found = (kind, at, d) => { const k = `[${kind}] ${at} | ${String(d).replace(/\s+/g, ' ').slice(0, 420)}`; if (seen.has(k)) return; seen.add(k); bad++; console.log('FOUND ' + k); };

// ---------- 页面里收集写着时间的地方 ----------
const TIMEY = String.raw`\d{1,2}:\d{2}|\d{4} ?[-/年] ?\d{1,2}|(?<![\d.])\d{1,2}[-/月]\d{1,2}(?![\d.])|\d{1,2} ?月|[今昨明]天|今日|\d ?(天|小时|分钟|秒)(前|后|内)|剩 ?\d|周[一二三四五六日]|\b(AM|PM|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b`;
const hook = () => { // 记下画在画布上的字和位置
  const P = CanvasRenderingContext2D.prototype, fill = P.fillText, clear = P.clearRect, T = window.__drawn = new Map();
  P.fillText = function (t, x, y) { const m = this.getTransform(), l = T.get(this.canvas) || T.set(this.canvas, []).get(this.canvas); l.push([String(t), m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]); if (l.length > 3000) l.splice(0, 1500); return fill.apply(this, arguments); };
  P.clearRect = function (x, y, w) { if (w * this.getTransform().a >= this.canvas.width * 0.9) T.delete(this.canvas); return clear.apply(this, arguments); };
};
const collect = (src) => {
  const re = new RegExp(src), out = {}, n = {}, vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const put = (e, kind, v) => { v = String(v || '').replace(/\s+/g, ' ').trim(); if (!v || !re.test(v)) return; const p = []; for (let x = e; x && x !== document.body && p.length < 5; x = x.parentElement) p.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + String(x.className?.baseVal ?? x.className ?? '').split(' ').filter((c) => c && !/^(is-|has-|css-)/.test(c)).slice(0, 2).map((c) => '.' + c).join('')); const k = p.join('>') + ' ' + kind; n[k] = (n[k] || 0) + 1; out[k + '|' + n[k]] = v.slice(0, 300); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  for (let e = w.currentNode; e; e = w.nextNode()) {
    if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName) || !vis(e) || e.closest('.xterm')) continue;
    const own = [...e.childNodes].filter((x) => x.nodeType === 3).map((x) => x.data).join(' '); // 这个元素自己的字；一句话被拆成几段的，拼起来看
    if (re.test(own)) put(e, '字', own); else if (e.children.length && e.children.length < 6 && e.textContent.length < 80 && ![...e.children].some((c) => re.test(c.textContent))) put(e, '字', e.textContent);
    for (const a of ['title', 'aria-label', 'data-tooltip', 'aria-valuetext', 'placeholder']) put(e, a, e.getAttribute(a));
    if (/^(INPUT|TEXTAREA)$/.test(e.tagName) && e.type !== 'password') put(e, '值', e.value);
  }
  return { out, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 20000) };
};
// 图表：每个图上取几个位置悬停，记下提示里的字；再记下横轴上写的字
const charts = () => [...document.querySelectorAll('[_echarts_instance_]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 90 && r.height > 24; }).length;
const chartBox = (i) => { const e = [...document.querySelectorAll('[_echarts_instance_]')].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 90 && r.height > 24; })[i]; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, name: (e.getAttribute('aria-label') || e.closest('[aria-label]')?.getAttribute('aria-label') || e.id || e.className || '').slice(0, 40) }; };
const axis = (i) => {
  const e = [...document.querySelectorAll('[_echarts_instance_]')].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 90 && r.height > 24; })[i], r = e.getBoundingClientRect(), out = [];
  for (const c of e.querySelectorAll('canvas')) for (const [t, x, y] of window.__drawn?.get(c) || []) out.push([t, x / (c.width / r.width), y / (c.height / r.height)]);
  for (const t of e.querySelectorAll('svg text')) { const b = t.getBoundingClientRect(); out.push([t.textContent, b.left + b.width / 2 - r.left, b.top + b.height / 2 - r.top]); }
  return out.filter(([t]) => /^\s*(\d{1,2}:\d{2}|\d{1,2}[-/]\d{1,2}|\d{1,2} ?月.*|\d{1,2}|[A-Z][a-z]{2})\s*$/.test(t)).map(([t, x, y]) => [t.trim(), Math.round(x), Math.round(y)]);
};
const tip = () => [...document.querySelectorAll('[role=tooltip],.ds-tooltip')].filter((e) => e.getClientRects().length).map((e) => e.innerText.replace(/\s+/g, ' ')).join(' ‖ ');

// ---------- 比较 ----------
const CLOCK = /(\d{1,2}):(\d{2})(?::\d{2})?/g, DATE = /\d{4} ?[-/年] ?\d{1,2}(?: ?[-/月] ?\d{1,2})?|(?<![\d.:])\d{1,2}[-/月]\d{1,2}(?![\d.:])|\d{1,2} ?月|[今昨明]天|\d+ ?天|周[一二三四五六日]/g;
const mins = (s) => [...s.matchAll(CLOCK)].map((m) => m[1] * 60 + +m[2]), off = (a, b) => { const d = Math.abs(a - b) % 1440; return Math.min(d, 1440 - d); };
const same = (a, b, slack = 4) => { // 两边不是同一瞬间读的，时分差几分钟不算；零点附近日期可以差一天
  if (a === b) return true;
  const x = mins(a), y = mins(b), dx = a.match(DATE) || [], dy = b.match(DATE) || [], edge = x.some((m) => off(m, 0) < slack + 1);
  return x.length === y.length && dx.length === dy.length && /[AP]M/.test(a) === /[AP]M/.test(b) && x.every((m, i) => off(m, y[i]) <= slack) && (edge || dx.every((d, i) => d === dy[i]));
};

let B, C = [];
const mk = async ([timezoneId, locale], more = {}) => { const c = await context(B, { viewport: { width: 1440, height: 1000 }, locale, timezoneId, ...more }); await c.addInitScript(hook); const r = await c.request.post(BASE + '/login', { data: { originalPassword: PASS } }); if (!r.ok()) found('脚本', timezoneId, '登录失败 ' + r.status()); return c; };
const press = async (p, names) => { // 点名字是其中之一的按钮、标签，或者在下拉框里选它；没有就返回 false
  for (const n of [names].flat()) {
    const re = new RegExp(`^\\s*(${n})\\s*$`), x = p.locator('button:visible,[role=tab]:visible,[role=radio]:visible,a:visible').filter({ hasText: re }).or(p.locator(`button[aria-label="${n}"]:visible`)).first();
    if (await x.count()) { await x.scrollIntoViewIfNeeded().catch(() => {}); await x.click({ timeout: 15000 }); return true; }
    for (const s of await p.locator('select:visible').all()) { const o = (await s.locator('option').allTextContents()).find((t) => re.test(t)); if (o) { await s.selectOption({ label: o }); return true; } }
  }
  return false;
};
// 看哪些页面；数组里后面几项是打开以后再点什么
const V = (u, ...acts) => [u, acts];
const PAGES = [
  V('/', '到期 ?\\d+'), V('/stats/@sid/#status', '1h', '24h', '7天', '30天', '60天', '小时', '日', '月'), V('/stats/@sid/#ip-info'), V('/stats/@sid/#network-quality', '1 ?小时|1h', '6 ?小时|6h', '24 ?小时|24h', '7 ?天|7d', '30 ?天|30d'), V('/stats/@sid/#mtr-monitor', '手动快照'), V('/stats/@sid/#terminal'), V('/stats/@sid/#manual-diagnosis/tcping'),
  V('/network-quality', '1 ?小时', '6 ?小时', '7 ?天', '30 ?天', '晚高峰', '回放', '卡片'), V('/service-status'), V('/service-status/services/@svc', '24 ?小时', '90 ?天'), V('/theme/orbit'),
  ...require('child_process').execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: 'click', ONLY: '' }, encoding: 'utf8' }).match(/\/admin[^,"]*/g).map((u) => V(u)),
];
const ACTS = { '/admin/scheduled-tasks': ['执行记录|运行记录', '新建任务'], '/admin/log-management': ['原始记录', '空间与文件'] };

const look = async () => {
  let total = 0; const pages = await Promise.all(C.map((c) => c.newPage()));
  const svc = (JSON.stringify(await (await C[0].request.get(BASE + '/api/service-status')).json()).match(/"public_key":"([^"]+)"/) || [])[1] || 'none';
  const [si, sn] = (process.env.SHARD || '1/1').split('/').map(Number);
  for (const [i, [u0, acts0]] of PAGES.entries()) {
    if (ONLY ? u0 !== ONLY : i % sn !== si - 1) continue;
    const u = u0.replace('@sid', SID).replace('@svc', svc), acts = [null, ...acts0, ...(ACTS[u0] || [])];
    await Promise.all(pages.map(async (p) => { await p.goto('about:blank'); await p.goto(BASE + u, { waitUntil: 'load' }).catch((e) => found('打不开', u0, e.message.split('\n')[0])); }));
    await wait(u.includes('orbit') ? 9000 : 5000);
    for (const act of acts) {
      const at = u0 + (act ? ` 点「${act}」` : '');
      if (act) { const r = await Promise.all(pages.map((p) => press(p, act).catch((e) => e.message.split('\n')[0]))); if (r[0] !== true) { console.log(`  没有 ${at}：${r[0]}`); continue; } await wait(2600);
        if (act === '回放') await Promise.all(pages.map(async (p) => { await press(p, '暂停回放').catch(() => {}); const b = await p.locator('.nqb-fleet-bar').boundingBox(); await p.mouse.click(b.x + b.width * 0.4, b.y + b.height / 2); await p.mouse.move(2, 2); await p.waitForTimeout(800); })); } // 回放会自己往前走，停在同一格再比
      const got = await Promise.all(pages.map((p) => p.evaluate(collect, TIMEY).catch((e) => ({ out: {}, text: '读不到 ' + e.message })))), base = got[0].out, keys = Object.keys(base); total += keys.length;
      console.log(`  看 ${at}：${keys.length} 处时间，例如 ${[...new Set(Object.values(base))].slice(0, 6).join('｜').slice(0, 260)}`);
      ZONES.forEach(([z, l], i) => {
        if (!i) return; const o = got[i].out, d = [];
        for (const k of keys) if (o[k] !== undefined && !same(base[k], o[k])) d.push(`${k.split('|')[0].split('>').slice(-2).join('>')}：北京「${base[k].slice(0, 90)}」这里「${o[k].slice(0, 90)}」`);
        const miss = keys.filter((k) => o[k] === undefined).length; if (miss > Math.max(4, keys.length * 0.3)) d.push(`有 ${miss}/${keys.length} 处没对上位置`);
        if (d.length) found('时间不一样', `${z} ${l} ${at}`, `${d.length} 处：` + d.slice(0, 5).join('；'));
        if (!z.endsWith('Shanghai') && keys.some((k) => /\d:\d{2}|\d[-/月]\d/.test(base[k])) && !/北京时间|UTC\+8/.test(got[i].text)) found('没写明是北京时间', at, '页面上有时间，但没有一处写明按北京时间');
      });
      // 图表
      const n = Math.min(8, await pages[0].evaluate(charts));
      for (let c = 0; c < n; c++) {
        const res = await Promise.all(pages.map(async (p) => {
          const b = await p.evaluate(chartBox, c).catch(() => null); if (!b) return null; await p.waitForTimeout(350);
          let tips, labels = await p.evaluate(axis, c);
          for (let again = 0; again < 4; again++) {
            const before = labels; tips = [];
            for (const f of [0.2, 0.5, 0.8]) { await p.mouse.move(b.x + b.w * f, b.y + b.h * 0.45); await p.waitForTimeout(60); await p.mouse.move(b.x + b.w * f + 1, b.y + b.h * 0.45); await p.waitForTimeout(260); tips.push([b.w * f, await p.evaluate(tip)]); }
            await p.mouse.move(2, 2); await p.waitForTimeout(450); labels = await p.evaluate(axis, c); // 先把鼠标移开再读刻度，不然会读到跟着鼠标走的那个时间
            if (labels.length === before.length && labels.every(([, x], i) => Math.abs(x - before[i][1]) < 3)) break; // 正好来了新数据，左边的数字变宽，整张图会往右挪：重新读一遍
          }
          return { ...b, tips, labels };
        }));
        if (!res[0]) continue; total += res[0].tips.length;
        const stamp = (s0) => { const s = s0.replace(/\d{4} ?[-/年] ?(?=\d)/g, ''), d = s.match(/(\d{1,2})[-/月](\d{1,2})/), m = s.match(/(\d{1,2}):(\d{2})/); return m ? [d && `${+d[1]}-${+d[2]}`, m[1] * 60 + +m[2]] : null; };
        if (process.env.DEBUG) console.log(`    图 ${c} ${res[0].name}`, JSON.stringify(res.map((r) => r && { t: r.tips, l: r.labels.slice(0, 14) })).slice(0, 3000));
        ZONES.forEach(([z, l], i) => {
          const r = res[i], where = `${z} ${l} ${at} 图${c + 1} ${r?.name || ''}`; if (!r) return;
          if (i) r.tips.forEach(([, t], j) => { const a = res[0].tips[j][1]; const slack = /:00[–-]\d{1,2}:00/.test(a || '') ? 60 : 30; /* 一格是一小时的，几个窗口打开的时间差几秒就会落到相邻那格 */ const ev = /^(离线|上线|重启)/, near = ev.test(a || '') !== ev.test(t || '') && stamp(a || '') && stamp(t || '') && off(stamp(a)[1], stamp(t)[1]) <= 4; /* 鼠标正好在离线那一段的边上：窗口打开的时间差几秒，有的显示离线、有的显示旁边那一刻 */ if (a && t && stamp(a) && !near && !same(a.slice(0, 60), t.slice(0, 60), slack)) found('悬停提示不一样', where, `北京「${a.slice(0, 80)}」这里「${t.slice(0, 80)}」`); });
          // 横轴：由两处悬停提示推出每个位置是几点，刻度上写的要对得上
          const pts = r.tips.filter(([, t]) => !/^(离线|上线|重启)/.test(t)).map(([x, t]) => [x, stamp(t)]).filter((v) => v[1]); if (pts.length < 2) return; // 停在离线标记上的，写的是离线那一刻，不是鼠标所在的时间
          const abs = (s) => { const y = new Date().getUTCFullYear(), [mo, d] = (s[0] || '1-1').split('-').map(Number); return Date.UTC(y, mo - 1, d) / 6e4 + s[1]; };
          const [p1, p2] = [pts[0], pts[pts.length - 1]]; let t1 = abs(p1[1]), t2 = abs(p2[1]); if (!p1[1][0]) { while (t2 <= t1) t2 += 1440; } if (t2 <= t1) return;
          const per = (t2 - t1) / (p2[0] - p1[0]), long = per * r.w > 2 * 1440; // 每像素多少分钟；超过两天的图，提示里要有日期才算得准
          if (long && !p1[1][0]) return;
          for (const [t, x] of r.labels) {
            const want = t1 + (x - p1[0]) * per, m = t.match(/^(\d{1,2}):(\d{2})$/), d = t.match(/^(\d{1,2})[-/](\d{1,2})$/), slack = Math.max(6, per * 9, pts.every(([, v]) => v[1] % 60 === 0) ? 65 : 0);
            if (m && !long && off(m[1] * 60 + +m[2], ((want % 1440) + 1440) % 1440) > slack) { found('横轴刻度不对', where, `刻度写 ${t}，按悬停提示这个位置是 ${String(Math.floor((((want % 1440) + 1440) % 1440) / 60)).padStart(2, 0)}:${String(Math.floor((((want % 1440) + 1440) % 1440) % 60)).padStart(2, 0)}`); break; }
            if (d && p1[1][0] && Math.abs(Date.UTC(new Date().getUTCFullYear(), d[1] - 1, d[2]) / 6e4 - want) > Math.max(slack, 90) && Math.abs(Math.abs(Date.UTC(new Date().getUTCFullYear(), d[1] - 1, d[2]) / 6e4 - want) - 525600) > 2000) { const w = new Date(want * 6e4).toISOString(); found('横轴刻度不对', where, `刻度 ${t} 应该在零点的位置，按悬停提示这里是 ${w.slice(5, 16).replace('T', ' ')}`); break; }
          }
        });
      }
    }
  }
  for (const p of pages) await p.close();
  console.log(`页面：比对了 ${total} 处时间`);
};

(async () => {
  const sids = JSON.parse(sh(`curl -s -b ${D}/jar ${BASE}/api/admin/v1/servers/overview`)); void sids;
  const all = sh(`sqlite3 -readonly ${D}/data/nodelux.db "select sid from servers"`).split('\n'), order = [SID, ...all.filter((x) => x !== SID)];
  await prepare(); // 先真的做一些操作，留下记录
  sh('pkill -x nodelux-panel || true; sleep 2'); console.log(sh(`python3 -I ${__dirname}/history.py ${D}/data ${order.slice(0, 2).join(',')}`));
  const log = fs.openSync(D + '/panel.log', 'a'); spawn('/bin-nlx/nodelux-panel', ['serve', '--listen', ':18140', '--data', D + '/data'], { detached: true, stdio: ['ignore', log, log], env: { ...process.env, NODELUX_DEBUG_FIELDS: '1' } }).unref();
  for (let i = 0; i < 40; i++) { try { if (sh(`curl -s ${BASE}/health`).includes('ok')) break; } catch {} await wait(500); } await wait(12000); // 等探针连回来
  B = await launch(); console.log(`浏览器 ${NAME} ${B.version()}`);
  C = []; for (const z of ZONES) C.push(await mk(z));
  if (PART !== 'fill') { if (!/^[2-9]/.test(process.env.SHARD || '')) require('child_process').spawnSync(process.execPath, [__dirname + '/tz-lint.js'], { stdio: 'inherit' }); await look(); }
  if (PART !== 'look' && fs.existsSync(__dirname + '/tz-fill.js')) await require('./tz-fill')({ BASE, SID, ZONES, C, found, sh, wait, press, D, order });
  await B.close(); console.log(`结果：发现 ${bad} 条`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });

async function prepare() {
  const csrf = sh(`curl -s -b ${D}/jar ${BASE}/admin/servers`).match(/"csrfToken":"([0-9a-f]{64})"/)[1];
  const api = (m, u, b) => { const r = sh(`curl -s -b ${D}/jar -X ${m} -H 'Content-Type: application/json' -H 'X-CSRF-Token: ${csrf}' ${b ? `-d '${JSON.stringify(b)}'` : ''} '${BASE}${u}'`); if (!/"success":true/.test(r)) console.log(`  准备 ${u} -> ${r.slice(0, 200)}`); try { return JSON.parse(r); } catch { return {}; } };
  const tasks = api('GET', '/api/admin/scheduled-tasks').data?.tasks || [], t = tasks.find((x) => x.type === 'agent_script');
  if (t) api('POST', `/api/admin/scheduled-tasks/${t.id}/run-now`, {});
  api('POST', '/api/admin/scheduled-tasks', { type: 'database_backup', name: '每日备份', enabled: true, cronExpr: '30 3 * * *', params: {} });
  api('POST', '/api/admin/database-backups', {});
  api('POST', `/api/admin/v1/servers/${SID}/mtr/diagnose`, { host: '127.0.0.1', count: 2 });
  api('POST', `/api/admin/v1/servers/${SID}/mtr/schedules`, { targetHost: '127.0.0.1', addressFamily: 'ipv4', intervalType: 'hourly', mtrCount: 2, enabled: true });
  api('POST', '/api/admin/streaming-unlock/plans', { ids: [SID], plan: { groups: ['globe'], enabled: true, cronExpr: '15 4 * * *' } });
  api('POST', `/api/admin/streaming-unlock/nodes/${SID}/run`, {});
  const e = api('POST', '/api/admin/v1/notification/inbound/endpoints', { name: '夜间备份心跳', kind: 'heartbeat', schedule: { type: 'daily', time: '02:30' }, graceSec: 900 });
  const w = api('POST', '/api/admin/v1/notification/inbound/endpoints', { name: '外部告警', kind: 'webhook', source: 'json' });
  for (const x of [e, w]) { const u = JSON.stringify(x).match(/\/api\/inbound\/[\w.-]+/)?.[0]; if (u) sh(`curl -s -X POST -H 'Content-Type: application/json' -d '{"title":"测试","message":"测试"}' ${BASE}${u} | head -c 200`); }
  sh(`curl -s -o /dev/null -H 'Content-Type: application/json' -d '{"originalPassword":"wrong-one"}' ${BASE}/login`);
  const day = 86400, end = (n) => (Math.floor((Date.now() / 1000 + 28800) / day) + n + 1) * day - 28800 - 1, sids = sh(`sqlite3 -readonly ${D}/data/nodelux.db "select sid from servers where sid<>'${SID}' order by sid"`).split('\n'); // 北京时间那天的最后一秒
  for (const [i, n] of [3, 4].entries()) if (sids[i]) api('POST', `/admin/servers/${sids[i]}/edit`, { expire_time: end(n) });
  await wait(25000);
}
