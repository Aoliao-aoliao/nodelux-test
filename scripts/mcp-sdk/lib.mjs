// 公用部分：打分、以管理员身份调面板接口、在授权页点「允许」（发请求，或用真浏览器）。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

export const D = process.env.NLX_DIR;
export const E = JSON.parse(fs.readFileSync(`${D}/env.json`, 'utf8')); // url / origin / panel / sa / sb / token / tid / version
export const PW = 'Test-Pass-123';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const short = (x, n = 500) => (typeof x === 'string' ? x : JSON.stringify(x) ?? '').replace(/\s+/g, ' ').replace(/nlx_mc[pr]_[a-z0-9_]+/g, '<令牌>').slice(0, n);
export const ok = (name, cond, why = '') => { console.log(cond ? `  PASS ${name}` : `  FAIL ${name} :: ${short(why)}`); return !!cond; };
export const note = (...a) => console.log('   ·', ...a.map((x) => short(x)));

// ---------- 面板 ----------
const jar = () => fs.readFileSync(`${D}/jar`, 'utf8').split('\n').filter((l) => l.trim() && (!l.startsWith('#') || l.startsWith('#HttpOnly_')))
  .map((l) => l.split('\t')).map((f) => `${f[5]}=${f[6]}`).join('; ');
let csrf;
export async function admin(method, path, body) {
  csrf ??= (await (await fetch(E.panel + '/admin/servers', { headers: { cookie: jar() } })).text()).match(/"csrfToken":"([0-9a-f]{64})"/)[1];
  const r = await fetch(E.panel + path, { method, headers: { cookie: jar(), 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}
export const mcpSettings = (v) => admin('PUT', '/api/admin/v1/mcp/settings', v);
export const reauth = () => admin('POST', '/api/admin/v1/auth/reauth', { secret: PW });
export const grants = async () => (await admin('GET', '/api/admin/v1/mcp')).data.oauthGrants;

/** 之后的请求当成从这个地址来的（注册次数按来源地址限制，每个客户端用一个） */
export const fromIP = (ip) => fetch('http://127.0.0.1:18172/__ip', { method: 'POST', body: ip });
const REQ = `${D}/req.jsonl`;
export const mark = () => (fs.existsSync(REQ) ? fs.statSync(REQ).size : 0);
/** 从 mark() 之后客户端发过的请求 */
export const requests = (from) => fs.readFileSync(REQ).subarray(from).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l));
export function dump(from) {
  for (const q of requests(from)) {
    console.log('     ', q.m, q.st, q.path.slice(0, 170), q.rpc, [q.ver, q.ua?.slice(0, 40), q.err, q.reg && '注册 ' + q.reg].filter(Boolean).join(' | '));
  }
}

// ---------- 授权页 ----------
const unesc = (s) => s.replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** 带着登录状态打开授权页并提交，返回要跳回客户端的地址 */
export async function approve(url, decision = 'allow') {
  const cookie = jar(), r = await fetch(url, { headers: { cookie }, redirect: 'manual' }), html = await r.text();
  if (r.status !== 200) throw new Error(`授权页打不开 ${r.status} ${r.headers.get('location') ?? ''} ${html.replace(/<style>.*<\/style>/s, '').replace(/<[^>]+>/g, ' ')}`);
  const f = new URLSearchParams();
  for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) f.set(m[1], unesc(m[2]));
  if (html.includes('name="secret"')) f.set('secret', PW);
  f.set('decision', decision);
  const p = await fetch(new URL('/oauth/authorize', url), { method: 'POST', redirect: 'manual', body: f, headers: { cookie, origin: new URL(url).origin } });
  const loc = p.headers.get('location');
  if (!loc) throw new Error(`授权没成功 ${p.status} ${(await p.text()).replace(/<style>.*<\/style>/s, '').replace(/<[^>]+>/g, ' ')}`);
  return loc;
}
/** 授权后把浏览器带回客户端自己开的本机端口 */
export const goBack = async (url) => { const r = await fetch(url); return (await r.text()).slice(0, 200); };

/** 真浏览器：没登录过，从授权链接一路走到跳回客户端，返回最后停在的地址 */
export async function approveInBrowser(url, wait) {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  try {
    const p = await (await b.newContext({ ignoreHTTPSErrors: true, locale: 'zh-CN' })).newPage();
    const errs = [];
    p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    await p.goto(url);
    const pw = p.getByPlaceholder('输入管理员密码');
    await pw.waitFor({ timeout: 20000 });
    await pw.fill(PW); await pw.press('Enter');
    const allow = p.getByRole('button', { name: '允许' });
    try { await allow.waitFor({ timeout: 20000 }); } catch { throw new Error(`登录后没到授权页，停在 ${p.url()}：${(await p.locator('body').innerText()).slice(0, 200)}`); }
    const text = await p.locator('body').innerText();
    if (await p.locator('#secret').count()) await p.locator('#secret').fill(PW);
    await allow.click();
    try { await p.waitForURL(wait, { timeout: 20000 }); } catch { throw new Error(`点了允许没跳回客户端，停在 ${p.url()}：${(await p.locator('body').innerText()).slice(0, 200)} ${errs.join(' ')}`); }
    return { url: p.url(), text, body: await p.locator('body').innerText() };
  } finally { await b.close(); }
}

// ---------- 各客户端共用的调用计划 ----------
/** [工具, 参数, 要从结果里记住的值]；$名字 会换成 env.json 里的值或前面记住的值 */
export const plan = JSON.parse(fs.readFileSync(`${D}/plan.json`, 'utf8'));
const fill = (v, vars) => (typeof v === 'string' ? (v.startsWith('$') && !v.includes(' ') && vars[v.slice(1)] !== undefined ? vars[v.slice(1)] : v.replace(/\$\{(\w+)\}/g, (_, k) => vars[k]))
  : Array.isArray(v) ? v.map((x) => fill(x, vars)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)])) : v);
const pick = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
/** 给一步计划填好参数 */
export const step = (i, client, saved, steps = plan) => ({ name: steps[i][0], args: fill(steps[i][1], { ...E, client, ...saved }), save: steps[i][2] ?? {} });
export const remember = (st, data, saved) => { for (const [k, path] of Object.entries(st.save)) saved[k] = pick(data, path); };
export const parse = (t) => { try { return JSON.parse(t); } catch { return undefined; } };

/** 把计划从头跑到尾。call(工具, 参数) 返回 {isError, text, structured}；抛错也记下来 */
export async function runPlan(client, call) {
  const saved = {}, out = [];
  for (let i = 0; i < plan.length; i++) {
    const st = step(i, client, saved);
    let r;
    try { r = await call(st.name, st.args); } catch (e) { r = { thrown: errText(e) }; }
    remember(st, r.structured ?? parse(r.text), saved);
    out.push({ tool: st.name, args: st.args, ...r });
  }
  return out;
}
export const errText = (e) => [e?.code, e?.message ?? String(e), e?.data && JSON.stringify(e.data), e?.cause && String(e.cause?.message ?? e.cause)].filter((x) => x !== undefined && x !== null && x !== '').join(' ');
export const norm = (r) => ({ isError: !!r.isError, text: r.content?.map((c) => c.text ?? `[${c.type}]`).join('\n'), structured: r.structuredContent });
export const save = (client, data) => fs.writeFileSync(`${D}/out/${client}.json`, JSON.stringify(data));

// ---------- 令牌的各种状态 ----------
// 用 sqlite3 命令，不直接打开文件：面板换成 PostgreSQL 跑这套测试时，命令会改查 PostgreSQL
const sql = (q) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', `${D}/data/nodelux.db`, q], { encoding: 'utf8' }).trim();
/** 直接改库里的一项设置（把时间往前拨，用来模拟过期） */
export function editSetting(key, fn) {
  const v = JSON.parse(sql(`SELECT v FROM settings WHERE k='${key}'`));
  fn(v);
  sql(`UPDATE settings SET v='${JSON.stringify(v).replaceAll("'", "''")}' WHERE k='${key}'`);
}
export async function newToken(name) { await reauth(); return (await admin('POST', '/api/admin/v1/mcp/tokens', { name })).data; }
export const dropToken = (id) => admin('DELETE', `/api/admin/v1/mcp/tokens/${id}`);
/** 让所有浏览器授权的访问令牌过期（刷新令牌还能用） */
export const expireAccess = (name) => editSetting('mcp.oauth', (v) => { for (const g of v.grants) if (!name || g.clientName === name) g.accessExp = Date.now() - 1000; });
/** 让一个 Token 变成 31 天没用过 */
export const idleToken = (id) => editSetting('mcp.tokens', (v) => { for (const t of v) if (t.id === id) { t.createdAt -= 31 * 86400000; t.lastUsedAt = t.createdAt; } });
export const dropGrants = async (name) => { for (const g of await grants()) if (!name || g.clientName === name) await admin('DELETE', `/api/admin/v1/mcp/oauth-grants/${g.id}`); };

const CJK = /[\u4e00-\u9fff]/;
/** 出错时客户端给出的话里有没有面板写的中文原因 */
export const readable = (t, want) => CJK.test(t ?? '') && (!want || String(t).includes(want));
