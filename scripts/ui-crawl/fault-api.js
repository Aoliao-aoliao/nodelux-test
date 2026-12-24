// 故障检查的后半：让数据库「读得出来、写不进去」（硬盘满了就是这样），把页面发过的保存、删除请求再发给真的面板，
// 看接口有没有如实说失败（success:false）、有没有中文原因。
// 做法：给每张表加一个一写就报「硬盘满了」的触发器；说成功的再在正常数据库上发一次，看它平时到底写不写库。
// 用法：node fault-api.js <面板地址> <密码> <fault.js 存下的 sent.json>
const fs = require('fs'), { execFileSync } = require('child_process');
const [,, BASE, PASS, FILE] = process.argv, DB = '/tmp/nlx-ui/data/nodelux.db', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sql = (q) => execFileSync('sqlite3', ['-cmd', '.timeout 8000', DB, q], { encoding: 'utf8' }).trim();
const NOPE = /\/logout|\/auth\/reauth|\/upgrade|\/update\/|panel-update|restart|switch|\/restore|\/api\/auth\/refresh|dev-folders$|actions\/export$/, LAST = /change-password|sessions?\/|password|uninstall|\/del$/;
let jar = {}, csrf = '';
const call = async (m, path, body, type) => {
  const r = await fetch(BASE + path, { method: m, redirect: 'manual', headers: { Cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; '), 'X-CSRF-Token': csrf, ...(body == null ? {} : { 'Content-Type': type || 'application/json' }) }, ...(body == null ? {} : { body }), signal: AbortSignal.timeout(25000) });
  for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, j, t };
};
const good = (r) => (r.j && typeof r.j === 'object' ? r.j.success === true || r.j.status === 1 || r.j.code === 1 : r.status < 300);
const said = (r) => String(r.j?.message || r.j?.msg || r.j?.error || (typeof r.j?.data === 'string' ? r.j.data : '') || r.t).replace(/\s+/g, ' ').slice(0, 160);
(async () => {
  const list = JSON.parse(fs.readFileSync(FILE, 'utf8')).filter((x) => !NOPE.test(x.path)).sort((a, b) => LAST.test(a.path) - LAST.test(b.path));
  const page = async () => (csrf = ((await call('GET', '/admin/servers')).t.match(/"csrfToken":"([0-9a-f]{64})"/) || [])[1] || '');
  await call('POST', '/login', JSON.stringify({ originalPassword: PASS }));
  if (!(await page())) { jar = JSON.parse(fs.readFileSync('/tmp/nlx-ui/cookie.json', 'utf8')); if (!(await page())) throw new Error('没登录上'); } // 开了两步验证的，接着用 fault.js 登录好的
  const re = await call('POST', '/api/admin/v1/auth/reauth', JSON.stringify({ secret: PASS })); if (!good(re)) console.log('NOTE 再次验证身份没过：' + said(re));
  const tables = sql("select name from sqlite_master where type='table' and name not like 'sqlite_%' and sql not like 'CREATE VIRTUAL%'").split(/\r?\n/).filter(Boolean);
  const hooks = (fn) => { sql("select 'drop trigger if exists \"'||name||'\";' from sqlite_master where type='trigger' and name like 'zz_%'").split(/\r?\n/).filter(Boolean).forEach((q) => sql(q)); if (fn) sql('BEGIN;' + tables.flatMap((t, i) => ['INSERT', 'UPDATE', 'DELETE'].map((op) => fn(t, op, `zz_${i}_${op}`))).join('') + 'COMMIT;'); };
  hooks((t, op, n) => `CREATE TRIGGER "${n}" BEFORE ${op} ON "${t}" BEGIN SELECT RAISE(ABORT,'database or disk is full'); END;`);
  const lied = [], rows = [];
  for (const x of list) {
    let r; try { r = await call(x.m, x.path, x.b64 ? Buffer.from(x.b64, 'base64') : x.body || null, x.type); } catch (e) { r = { status: 0, j: null, t: '没有响应 ' + e.message }; }
    const s = said(r), row = { api: x.api, page: x.page, status: r.status, ok: good(r), said: s }; rows.push(row);
    if (r.j?.errorCode === 'AUTH_REQUIRED') { console.log(`NOTE ${x.api} 之后登录没了`); break; }
    if (row.ok) { lied.push(x); continue; }
    if (!/[\u4e00-\u9fff]/.test(s) || /constraint|sqlite|\bsql\b|disk is full|\berr(or)?:/i.test(s)) console.log(`FOUND [接口说明看不懂] ${x.api} | ${r.status} ${s} | 页面 ${x.page}`);
  }
  // 说成功的：换成只记录、不拦的触发器，在正常数据库上再发一次，看平时写哪些表
  hooks(null); sql('CREATE TABLE IF NOT EXISTS zz_log(t text, op text)'); hooks((t, op, n) => `CREATE TRIGGER "${n}" AFTER ${op} ON "${t}" BEGIN INSERT INTO zz_log VALUES('${t}','${op}'); END;`);
  const wrote = () => { const w = sql('select distinct t from zz_log').split(/\r?\n/).filter(Boolean); sql('delete from zz_log'); return w; };
  await sleep(1000); wrote(); await sleep(20000); const noise = new Set([...wrote(), 'audit_logs', 'sessions', 'zz_log', 'nq_m', 'nq_http']); // 监控每分钟自己会写的，和请求无关
  let bad = 0; for (const x of lied) {
    wrote(); let r; try { r = await call(x.m, x.path, x.b64 ? Buffer.from(x.b64, 'base64') : x.body || null, x.type); } catch { continue; } await sleep(300);
    let w = wrote().filter((t) => !noise.has(t)); const row = rows.find((y) => y.api === x.api && y.ok);
    // 只写了通知和上下线记录的：可能是正好有节点掉线、后台自己写的。再发一次，两次都写了才算它写的
    if (good(r) && w.length && w.every((t) => /^(node_events|notify_events|notify_deliveries)$/.test(t))) { await sleep(3000); wrote(); try { await call(x.m, x.path, x.b64 ? Buffer.from(x.b64, 'base64') : x.body || null, x.type); } catch {} await sleep(300); const again = wrote(); w = w.filter((t) => again.includes(t)); }
    if (good(r) && w.length) { bad++; console.log(`FOUND [没存上还说成功] ${x.api} | 平时会写 ${w.join('、')}；写不进去时回的是 ${row.status} ${row.said} | 页面 ${x.page} | ${(x.body || '').slice(0, 160)}`); }
    else console.log(`API 不写库 ${x.api} ${row.status}${good(r) ? '' : '（正常时：' + said(r).slice(0, 60) + '）'}`);
  }
  hooks(null); const inv = rows.filter((r) => !r.ok && r.status !== 500 && r.status !== 503);
  for (const r of inv) console.log(`API 没走到写库 ${r.api} | ${r.status} ${r.said}`);
  for (const r of rows.filter((y) => !y.ok && (y.status === 500 || y.status === 503))) console.log(`API 如实说了 ${r.api} | ${r.status} ${r.said}`);
  console.log(`结果：发了 ${rows.length} 个请求，如实说失败 ${rows.filter((r) => !r.ok).length - inv.length}，没走到写库 ${inv.length}，说成功 ${lied.length}（其中平时会写库的 ${bad}）`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
