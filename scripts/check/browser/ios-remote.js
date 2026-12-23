// 遥控模拟器里的 Safari：页面每半秒来问一次「接下来干什么」，换页面、在页面里跑一段代码都走这里，不用 safaridriver（它在模拟器里常常连不上）。
// 第一页用 simctl openurl 打开；页面突然没声了（崩溃、卡死）也用它重新打开。登录用 seed.sh 留下的 cookie。
//   const S = await require('./ios-remote').start(面板地址, { css })      css 见 hook-proxy.js
//   S.go(路径)  打开一页，等它报平安，返回用了多少毫秒，-1 是一直没报    S.js(函数, ...参数)  在页面里跑，拿到返回值
//   S.guest = true  不带登录
//   S.quiet()  多少毫秒没报平安了    S.loads  这一页被加载了几次（大于 1 就是崩溃后系统自己重开的）    S.shot(名字)  截图    S.sim(...)  跑 simctl
const fs = require('fs'), { execFile } = require('child_process');
const ID = process.env.UDID, OUT = process.env.OUT || 'out', PORT = 18150, U = `http://127.0.0.1:${PORT}`;
const sleep = exports.sleep = (ms) => new Promise((r) => setTimeout(r, ms)), T0 = Date.now();
exports.SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
exports.log = (x) => console.log(`[${String(Math.round((Date.now() - T0) / 1000)).padStart(4)} 秒] ${x}`);
const until = exports.until = async (f, ms) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = f(); if (v) return v; await sleep(200); } return null; };
exports.start = async (base, o = {}) => {
  fs.mkdirSync(OUT, { recursive: true });
  const cookie = fs.readFileSync('/tmp/nlx-ui/jar', 'utf8').split('\n').map((l) => l.replace(/^#HttpOnly_/, '').split('\t')).filter((x) => x.length === 7).map((x) => `${x[5]}=${x[6]}`).join('; ');
  const S = { info: null, loads: 0, n: 0 }, codes = new Map(), wait = new Map(); let tag = '', last = 0, seen = 0, next = null, seq = 0, shots = 0;
  await require('./hook-proxy').open(base, PORT, {
    cookie: () => S.guest ? '' : cookie, css: o.css, page: (u) => { if (tag && u.includes(tag)) S.loads++; },
    alive: (x) => { if (!x.see) return; seen = Date.now(); const mine = tag && x.id.includes(tag); if (mine) { S.info = x; last = seen; } const c = next; if (c && (c.go ? !mine : mine)) { next = null; return c; } }, // 换页面的话交给旧页面，跑脚本的话交给新页面
    route: (q, s) => {
      const m = /^\/__run\/(\d+)/.exec(q.url); if (!m) return false; const id = +m[1]; if (q.method === 'GET') { s.setHeader('Content-Type', 'text/javascript; charset=utf-8'); s.end(codes.get(id) || ''); return true; }
      let b = ''; q.on('data', (x) => b += x).on('end', () => { s.end(); const f = wait.get(id); wait.delete(id); codes.delete(id); if (f) f(JSON.parse(b)); }); return true;
    },
  });
  S.sim = (...a) => new Promise((ok, no) => execFile('xcrun', ['simctl', ...a], { timeout: 90000, encoding: 'utf8', maxBuffer: 1 << 26 }, (e, out, err) => e ? no(new Error(String(err || e.message).replace(/\s+/g, ' ').slice(0, 240))) : ok(out)));
  S.quiet = () => last ? Date.now() - last : -1;
  S.open = async (url) => { for (let i = 0; i < 4; i++) { const t = Date.now(); try { await S.sim('openurl', ID, url); return; } catch (e) { exports.log(`  openurl 没成（${Date.now() - t} 毫秒）：${e.message}`); await sleep(10000); } } };
  S.go = async (path, ms = 60000) => {
    const [u, h] = path.replace('@sid', exports.SID).split('#'), t = Date.now(); tag = `__n=${++S.n}_`; const url = `${U}${u}${u.includes('?') ? '&' : '?'}${tag}${h ? '#' + h : ''}`; S.info = null; S.loads = 0; last = 0; next = null;
    if (t - seen < 3000) { next = { go: url }; if (await until(() => S.info, ms / 2)) return Date.now() - t; exports.log('  页面没换过去，改用 openurl'); next = null; }
    await S.sim('terminate', ID, 'com.apple.mobilesafari').catch(() => {}); await sleep(1500); await S.open(url); return await until(() => S.info, ms) ? Date.now() - t : -1;
  };
  S.js = async (f, ...args) => {
    const id = ++seq; codes.set(id, `(async function(){return await (${f}).apply(null,${JSON.stringify(args)})})().then(function(v){return{v:v}},function(e){return{e:String(e)}}).then(function(r){var x=new XMLHttpRequest;x.open('POST','/__run/${id}');x.send(JSON.stringify(r))})`);
    const p = new Promise((ok) => wait.set(id, ok)); next = { run: `/__run/${id}.js` }; const r = await Promise.race([p, sleep(25000)]); if (!r) { next = null; throw new Error('页面 25 秒没回话'); } if (r.e) throw new Error('页面里出错：' + r.e); return r.v;
  };
  S.shot = async (name) => { const f = `${OUT}/${String(++shots).padStart(3, '0')}_${name.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60)}.jpg`; await S.sim('io', ID, 'screenshot', '--type=jpeg', f).catch((e) => exports.log('  没截成图：' + e.message)); return f; };
  return S;
};
