// 协议细节：直接发请求，看状态码和回复是不是客户端预期的样子；再把几种客户端的注册方式各试一遍。
import { createHash, randomBytes } from 'node:crypto';
import { E, admin, approve, dropGrants, dropToken, editSetting, fromIP, mcpSettings, newToken, note, ok, parse, reauth } from './lib.mjs';

const U = E.url + '/mcp';
const hit = async (method, url, { token, body, headers = {} } = {}) => {
  const r = await fetch(url, { method, redirect: 'manual', headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const t = await r.text();
  return { st: r.status, h: r.headers, t, j: parse(t) };
};
const say = (r) => `${r.st} ${r.t.slice(0, 300)}`;

export async function raw() {
  console.log('== 协议细节');
  await fromIP('10.9.0.20');
  await mcpSettings({ enabled: true, readRatePerMinute: 10000 });
  const tk = await newToken('raw'), token = tk.token;
  const call = (body, headers, url = U) => hit('POST', url, { token, body, headers });
  const msg = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
  let r;
  for (const v of ['2025-11-25', '2026-07-28', '2024-11-05']) {
    r = await call(msg('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'raw', version: '1' } }));
    ok(`协议版本 ${v}：正常握手，回的是面板支持的版本`, r.st === 200 && /^\d{4}-\d\d-\d\d$/.test(r.j?.result?.protocolVersion), say(r));
    note(v, '→', r.j?.result?.protocolVersion);
    if (v !== '2026-07-28') ok(`协议版本 ${v}：直接按客户端要的版本来`, r.j?.result?.protocolVersion === v, r.j?.result?.protocolVersion);
  }
  r = await call(msg('server/discover', {}), { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover' });
  ok('新版客户端先探路（server/discover）：回「没有这个方法」，客户端会退回老办法', r.st === 200 && r.j?.error?.code === -32601, say(r));
  r = await hit('GET', U, { token, headers: { accept: 'text/event-stream' } });
  ok('GET /mcp：405（不提供推送），带 Allow', r.st === 405 && r.h.get('allow')?.includes('POST'), say(r));
  r = await hit('DELETE', U, { token }); ok('DELETE /mcp：405（没有会话要关）', r.st === 405, say(r));
  r = await call(msg('ping')); ok('ping 回空对象', r.st === 200 && JSON.stringify(r.j?.result) === '{}', say(r));
  r = await call({ jsonrpc: '2.0', method: 'notifications/initialized' }); ok('只发通知：202，没有内容', r.st === 202 && r.t === '', say(r));
  r = await call([msg('ping', undefined, 'a'), { jsonrpc: '2.0', method: 'notifications/initialized' }, msg('tools/list', {}, 7)]);
  ok('一次发一批：只回有编号的两条', r.st === 200 && r.j?.length === 2 && r.j[0].id === 'a' && r.j[1].id === 7, say(r));
  r = await call([{ jsonrpc: '2.0', method: 'notifications/initialized' }]); ok('一批全是通知：202', r.st === 202 && r.t === '', say(r));
  r = await call(msg('ping'), { accept: '' }); ok('没带 Accept 也能用', r.st === 200, say(r));
  r = await call(msg('ping'), { 'content-type': 'application/json; charset=utf-8' }); ok('Content-Type 带 charset 也能用', r.st === 200, say(r));
  r = await call(msg('ping'), { authorization: 'bearer ' + token }); ok('请求头写成小写 bearer 也认', r.st === 200, say(r));
  r = await call('{"jsonrpc":"2.0","id":9007199254740993,"method":"ping"}'); ok('很大的编号原样返回', r.t.includes('"id":9007199254740993'), say(r));
  r = await call('{"jsonrpc":"2.0",'); ok('不是 JSON：回 400 和解析错误', r.st === 400 && r.j?.error?.code === -32700, say(r));
  r = await call(msg('nosuch/method')); ok('不认识的方法：-32601 加中文说明', r.j?.error?.code === -32601 && /[\u4e00-\u9fff]/.test(r.j.error.message), say(r));
  r = await call(msg('tools/call', { name: 'nosuch', arguments: {} })); ok('不存在的工具：中文说明', /没有这个工具/.test(r.j?.error?.message), say(r));
  r = await call({ ...msg('tools/call', { name: 'write_file', arguments: { sid: E.sa, path: `${E.dir}/files/toobig`, content: 'z'.repeat(5 << 20) } }) });
  ok('一次发来 5 MB：说清楚是太大了', r.st >= 400 && /太大|超过|最大/.test(r.t), say(r));
  r = await call(msg('tools/call', { name: 'run_command', arguments: { sid: E.sa, command: "echo '<a&b>'" } }));
  ok('结果里的 < > & 原样给模型看，不写成 \\u003c', r.j?.result?.content?.[0]?.text.includes('<a&b>'), r.j?.result?.content?.[0]?.text.slice(0, 200));
  r = await call(msg('ping'), {}, U + '/'); ok('地址末尾多写一个斜杠也能用', r.st === 200, say(r));
  r = await hit('OPTIONS', U, { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
  ok('别的网站的跨域预检：不放行', !r.h.get('access-control-allow-origin'), say(r)); note('预检的状态码', r.st);
  r = await call(msg('ping'), { origin: 'https://evil.example' }); ok('别的网站发来的请求：403', r.st === 403, say(r));

  console.log('== 发现地址（在 HTTPS 反向代理后面）');
  const no = await hit('POST', U, { body: msg('ping') }), wa = no.h.get('www-authenticate') ?? '';
  ok('没带令牌：401，指明去哪授权，地址是 https', no.st === 401 && wa.includes(`resource_metadata="${E.url}/.well-known/oauth-protected-resource"`), wa);
  for (const p of ['', '/mcp', '/mcp/']) { r = await hit('GET', `${E.url}/.well-known/oauth-protected-resource${p}`); ok(`/.well-known/oauth-protected-resource${p}`, r.st === 200 && r.j?.resource === U && r.j.authorization_servers[0] === E.url, say(r)); }
  { r = await hit('GET', `${E.url}/.well-known/oauth-authorization-server`); ok('/.well-known/oauth-authorization-server', r.st === 200 && r.j?.issuer === E.url && Object.entries(r.j).filter(([k]) => k.endsWith('_endpoint')).every(([, v]) => v.startsWith('https://')), say(r)); }
  const meta = r.j;
  for (const p of ['/.well-known/oauth-authorization-server/mcp', '/.well-known/openid-configuration']) { r = await hit('GET', E.url + p); ok(`${p}：没有就回 404，不能回一个网页`, r.st === 404 && !!r.j, say(r)); }
  ok('授权服务器资料：声明了回调会带 iss', meta.authorization_response_iss_parameter_supported === true, meta);
  ok('授权服务器资料：有撤销地址', !!meta.revocation_endpoint, meta);
  const ep = (await admin('GET', '/api/admin/v1/mcp')).data; note('直接用 http 打开后台时，抽屉里给的地址', ep.endpoint);

  console.log('== 各种客户端的注册和回调地址');
  await reauth(); await dropGrants();
  const reg = (b) => hit('POST', E.url + '/oauth/register', { body: b });
  /** 注册 → 授权 → 换令牌 → 调一次 */
  const full = async (name, b, redirect) => {
    const g = await reg(b);
    if (g.st >= 400) return `注册被拒：${say(g)}`;
    const ver = randomBytes(32).toString('base64url'), ch = createHash('sha256').update(ver).digest('base64url');
    const a = new URL(meta.authorization_endpoint);
    a.search = new URLSearchParams({ response_type: 'code', client_id: g.j.client_id, redirect_uri: redirect, code_challenge: ch, code_challenge_method: 'S256', state: 's1', resource: U }).toString();
    let back; try { back = await approve(a.href); } catch (e) { return e.message.replace(/\s+/g, ' ').slice(0, 200); }
    if (!back.startsWith(redirect)) return '跳到了别处 ' + back;
    const code = new URL(back).searchParams.get('code');
    const t = await fetch(meta.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: g.j.client_id, redirect_uri: redirect, code_verifier: ver }) });
    const tj = await t.json();
    if (!tj.access_token) return `换令牌失败 ${t.status} ${JSON.stringify(tj)}`;
    const p = await hit('POST', U, { token: tj.access_token, body: msg('ping') });
    return p.st === 200 ? true : say(p);
  };
  const native = { grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  let w;
  w = await full('VS Code', { client_name: 'Visual Studio Code', redirect_uris: ['https://insiders.vscode.dev/redirect', 'https://vscode.dev/redirect', 'http://127.0.0.1/', 'http://127.0.0.1:33418/'], application_type: 'native', ...native }, 'http://127.0.0.1:33418/');
  ok('VS Code 的注册方式：4 个回调地址，用登记过的端口', w === true, w);
  w = await full('VS Code', { client_name: 'Visual Studio Code', redirect_uris: ['https://insiders.vscode.dev/redirect', 'https://vscode.dev/redirect', 'http://127.0.0.1/', 'http://127.0.0.1:33418/'], application_type: 'native', ...native }, 'http://127.0.0.1:51234/');
  ok('VS Code 的端口被占用时换一个：本机回调只看地址不看端口', w === true, w);
  w = await full('Claude 网页版', { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], ...native }, 'https://claude.ai/api/mcp/auth_callback');
  ok('网页版客户端的 https 回调', w === true, w);
  w = await full('Cursor', { client_name: 'Cursor', redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback', 'https://www.cursor.com/agents/mcp/oauth/callback', 'http://localhost:8787/callback'], ...native }, 'http://localhost:8787/callback');
  note('Cursor 的注册方式（带自己的 cursor:// 地址）', w);
  w = await full('要密钥的客户端', { client_name: '要密钥的客户端', redirect_uris: ['http://localhost:7777/cb'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'client_secret_post' }, 'http://localhost:7777/cb');
  note('客户端要求用密钥认证（client_secret_post）时', w);
  const bad = await fetch(meta.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'nlx_mcr_x', client_id: 'nlxc_nosuch' }) });
  const bj = await bad.json();
  ok('不认识的客户端来刷新令牌：回 invalid_client（SDK 才会重新注册）', bj.error === 'invalid_client', [bad.status, bj]);
  editSetting('mcp.oauth', (v) => { v.clients = []; v.grants = []; });
  await dropToken(tk.id);
}
