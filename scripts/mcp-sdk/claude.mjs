// Claude Code 命令行：claude mcp add / list / login 真的连一遍；再用本机假的模型接口让它自己把每个工具调一遍（不登录、不联网）。
import http from 'node:http';
import fs from 'node:fs';
import { D, E, dropGrants, dropToken, dump, editSetting, expireAccess, fromIP, grants, idleToken, mark, mcpSettings, newToken, note, ok, parse, plan, readable, reauth, remember, requests, save, step, approveInBrowser } from './lib.mjs';
import { BIN, run } from './cli.mjs';
import { judge } from './suite.mjs';

const U = E.url + '/mcp', claude = `${BIN}/claude`, K = 'claude';
const base = (dir) => ({ CLAUDE_CONFIG_DIR: dir, HOME: dir, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
const cc = (dir, args, { env, ...o } = {}) => run(claude, args, { env: { ...base(dir), ...env }, cwd: dir, ...o });
const line = (out, n = 'nodelux') => out.split('\n').find((l) => l.startsWith(n + ':')) ?? out;

/** 假的模型接口：按计划一步步要求调用工具，并记下 Claude Code 交回来的结果 */
function model(steps = plan) {
  const got = [], saved = {}; let tools = [], i = 0, wait = null;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => {
      const q = parse(b) ?? {};
      if (!req.url.startsWith('/v1/messages')) { res.writeHead(404); res.end('{}'); return; }
      if (req.url.includes('count_tokens')) { res.setHeader('content-type', 'application/json'); res.end('{"input_tokens":10}'); return; }
      const mine = (q.tools ?? []).filter((t) => t.name.startsWith('mcp__nodelux__'));
      let block = { type: 'text', text: '好' };
      if (mine.length) {
        tools = mine;
        // 结果后面可能还跟着别的提醒，按编号找这一步的结果
        const back = wait && q.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((x) => x.type === 'tool_result' && x.tool_use_id === wait.id);
        if (back) {
          const text = Array.isArray(back.content) ? back.content.map((x) => x.text ?? `[${x.type}]`).join('\n') : String(back.content ?? '');
          got.push({ tool: wait.name, args: wait.args, isError: !!back.is_error, text });
          remember(wait, parse(text), saved);
          wait = null; i++;
        }
        // 没列出来的工具（没权限）模型本来就看不到，跳过
        while (i < steps.length && !mine.some((t) => t.name === 'mcp__nodelux__' + steps[i][0])) i++;
        if (i < steps.length) {
          wait ??= { ...step(i, K, saved, steps), id: 'toolu_' + String(i).padStart(4, '0') };
          block = { type: 'tool_use', id: wait.id, name: 'mcp__nodelux__' + wait.name, input: wait.args };
        } else block.text = '都调完了';
      }
      const stop = block.type === 'tool_use' ? 'tool_use' : 'end_turn', usage = { input_tokens: 10, output_tokens: 5 };
      if (!q.stream) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: q.model, content: [block], stop_reason: stop, stop_sequence: null, usage })); return; }
      res.setHeader('content-type', 'text/event-stream');
      const ev = (type, x) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
      ev('message_start', { message: { id: 'msg_' + Date.now(), type: 'message', role: 'assistant', model: q.model, content: [], stop_reason: null, stop_sequence: null, usage } });
      ev('content_block_start', { index: 0, content_block: block.type === 'text' ? { type: 'text', text: '' } : { ...block, input: {} } });
      ev('content_block_delta', { index: 0, delta: block.type === 'text' ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
      ev('message_stop', {});
      res.end();
    });
  });
  return new Promise((r) => { srv.listen(18173, '127.0.0.1', () => r({ got, tools: () => tools, close: () => srv.close() })); });
}
/** 无界面模式跑一轮 */
export async function headless(dir, extra = {}, steps) {
  const m = await model(steps);
  const r = await cc(dir, ['-p', '把每个工具都调一遍', '--allowedTools', 'mcp__nodelux', '--max-turns', '80', '--output-format', 'json'],
    { timeout: 240000, env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18173', ANTHROPIC_API_KEY: 'test', ENABLE_TOOL_SEARCH: 'false', ...extra } });
  m.close();
  return { ...r, got: m.got, tools: m.tools() };
}

export async function claudeSuite() {
  console.log('== Claude Code 命令行 2.1.357');
  await fromIP('10.9.0.8');
  await mcpSettings({ enabled: true, readRatePerMinute: 10000 });
  const dir = fs.mkdtempSync(`${D}/cc-`), tk = await newToken(K);
  let from = mark(), r;
  r = await cc(dir, ['mcp', 'add', '--scope', 'user', '--transport', 'http', 'nodelux', U, '--header', 'Authorization: Bearer ' + tk.token]);
  const list = async () => line((await cc(dir, ['mcp', 'list'], { timeout: 90000 })).out);
  let l = await list();
  ok(`${K} claude mcp add（请求头带 Token）后 claude mcp list 显示已连接`, r.code === 0 && /✔ Connected/.test(l), [r.out, l]);
  dump(from);

  // 让它自己把工具调一遍
  from = mark(); r = await headless(dir); save(K, r.got);
  ok(`${K} 模型看得到工具（${r.tools.length} 个）`, r.tools.length === E.tools, r.tools.length ? r.tools.map((t) => t.name) : r.out);
  if (r.tools.length) {
    // 没权限的工具它看不到，直接用一条已拦截的提示代替这一步的核对
    if (!r.got.some((x) => x.tool === 'delete_server')) r.got.push({ tool: 'delete_server', isError: true, text: '没列出来' });
    const ro = new Set(JSON.parse(fs.readFileSync(`${D}/readonly.json`, 'utf8')));
    await judge({ key: K, hides: /没列出来/, hint: (t) => ro.has(t.name) }, r.got, r.tools.map((t) => ({ name: t.name.replace('mcp__nodelux__', '') })));
    note('最后说', r.out.slice(-300));
    // 一次返回 256 KB：看 Claude Code 最后交给模型多少
    r = await headless(dir, {}, [['run_command', { sid: E.sa, command: 'seq 1 60000' }]]);
    const big = r.got[0]?.text ?? '';
    note(`命令输出很长时，模型收到 ${Buffer.byteLength(big)} 字节`, big.slice(0, 400));
    ok(`${K} 命令输出很长：不会整段塞给模型，也不报错`, big.length > 0 && big.length < 60000 && !r.got[0].isError, [r.got.length, big.slice(0, 200), r.out.slice(-200)]);
  } else dump(from);

  await reauth(); await mcpSettings({ enabled: false });
  l = await list(); note('关掉远程 MCP 后 claude mcp list 显示', l);
  ok(`${K} 关掉远程 MCP：显示连不上和中文原因，不说成令牌不对或要重新授权`, !/✔ Connected/.test(l) && /未启用/.test(l) && !/authentication|token is valid/i.test(l), l);
  r = await cc(dir, ['mcp', 'get', 'nodelux'], { timeout: 90000 }); note('claude mcp get 显示', r.out);
  await mcpSettings({ enabled: true });
  idleToken(tk.id); l = await list(); note('Token 过期后显示', l);
  ok(`${K} Token 过期：不再显示已连接`, !/✔ Connected/.test(l), l);
  editSetting('mcp.tokens', (v) => { for (const t of v) if (t.id === tk.id) { t.createdAt = t.lastUsedAt = Date.now(); } });
  l = await list(); ok(`${K} Token 恢复后又能连上`, /✔ Connected/.test(l), l);
  await dropToken(tk.id); l = await list(); note('Token 撤销后显示', l);
  ok(`${K} Token 撤销：不再显示已连接`, !/✔ Connected/.test(l), l);

  // 文档的办法：不带 Token，浏览器授权
  await reauth(); await dropGrants();
  const d2 = fs.mkdtempSync(`${D}/cc-`);
  const list2 = async () => line((await cc(d2, ['mcp', 'list'], { timeout: 90000 })).out);
  r = await cc(d2, ['mcp', 'add', '--scope', 'user', '--transport', 'http', 'nodelux', U]);
  l = await list2();
  ok(`${K} 照文档 claude mcp add 后，显示要授权`, r.code === 0 && /Needs authentication/.test(l), [r.out, l]);
  from = mark();
  const h0 = await headless(d2);
  note('没授权时直接让它干活：模型看得到的工具', h0.tools.map((t) => t.name), '它打开浏览器了吗', !!h0.url);
  ok(`${K} 没授权时模型看不到面板的工具（要先授权）`, !h0.tools.some((t) => t.name === 'mcp__nodelux__status'), h0.tools.map((t) => t.name));
  let page;
  r = await cc(d2, ['mcp', 'login', 'nodelux'], { tty: true, timeout: 90000, login: async (u) => { page = await approveInBrowser(u, /localhost:\d+\/callback|127\.0\.0\.1:\d+\/callback/); return page.body; } });
  ok(`${K} claude mcp login：真浏览器里登录后台、点「允许」、跳回来，登录成功`, r.code === 0 && !!r.back, r.out);
  note('它说', r.out); note('授权页上写着', page?.text); note('最后停在', page?.url?.replace(/code=[^&]+/, 'code=…'), page?.body);
  l = await list2(); ok(`${K} 授权后显示已连接`, /✔ Connected/.test(l), l);
  dump(from);
  const g = await grants(); note('面板里显示的客户端名字', g.map((x) => x.clientName));

  expireAccess(); from = mark(); l = await list2();
  ok(`${K} 访问令牌过期：自己刷新，还是已连接`, /✔ Connected/.test(l) && requests(from).some((q) => q.path === '/oauth/token' && q.st === 200), [l, requests(from).map((q) => q.path + q.st)]);
  await dropGrants(); l = await list2(); note('授权撤销后显示', l);
  ok(`${K} 授权被撤销：显示要重新授权`, /Needs authentication/.test(l), l);
  from = mark(); r = await cc(d2, ['mcp', 'login', 'nodelux'], { tty: true, timeout: 60000, login: true }); l = await list2();
  ok(`${K} 撤销后再 claude mcp login 一次就好`, r.code === 0 && /✔ Connected/.test(l), [r.out, l]);
  editSetting('mcp.oauth', (v) => { v.clients = []; v.grants = []; });
  from = mark(); l = await list2(); note('面板里没有注册记录后显示', l);
  r = await cc(d2, ['mcp', 'login', 'nodelux'], { tty: true, timeout: 60000, login: true }); l = await list2();
  ok(`${K} 面板里没有这个客户端的注册记录了：再 login 一次就好`, r.code === 0 && /✔ Connected/.test(l), [r.out, l]);
  if (!/✔ Connected/.test(l)) dump(from);

  // 客户端先因为撤销丢了令牌，登记后来才没的：它只会拿着旧编号去授权页，页面要说清楚怎么办，照做就能连上
  await reauth(); await dropGrants(); await list2();
  editSetting('mcp.oauth', (v) => { v.clients = []; v.grants = []; });
  r = await cc(d2, ['mcp', 'login', 'nodelux'], { tty: true, timeout: 60000, login: true });
  const told = /claude mcp logout nodelux/.test(r.out); note('登记没了时授权页说', r.out.split('授权失败：')[1] ?? r.out);
  const o = await cc(d2, ['mcp', 'logout', 'nodelux']); note('claude mcp logout 说', o.out);
  r = await cc(d2, ['mcp', 'login', 'nodelux'], { tty: true, timeout: 60000, login: true }); l = await list2();
  ok(`${K} 登记没了、令牌也没了：照授权页说的 logout 再 login 就好`, told && o.code === 0 && r.code === 0 && /✔ Connected/.test(l), [told, o.code, r.out, l]);
}
