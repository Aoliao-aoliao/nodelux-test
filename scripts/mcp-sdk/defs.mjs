// 核对工具定义本身（名字、JSON Schema、标注），以及参数不对时的反应、结果有多大。
import fs from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { D, E, admin, dropToken, mcpSettings, newToken, note, ok, parse, plan, reauth } from './lib.mjs';

const U = E.url + '/mcp';
let n = 0;
export async function rpc(token, method, params, headers = {}) {
  const r = await fetch(U, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
  const t = await r.text();
  return { st: r.status, bytes: Buffer.byteLength(t), body: parse(t) ?? t };
}
/** 会删东西、覆盖东西或能在节点上做任何事的工具 */
const DESTRUCTIVE = ['run_command', 'write_file', 'delete_server', 'reject_discovery', 'run_scheduled_task'];
const READONLY = ['status', 'servers', 'server', 'alerts', 'groups', 'load_ranking', 'disk_forecast', 'idle_servers', 'list_discoveries', 'alert_rules', 'list_scheduled_tasks', 'billing_summary', 'list_plugins',
  'command_output', 'secure_input_status', 'list_files', 'read_file', 'diagnose_result', 'ddns_bindings_list', 'weekly_report_preview', 'sdkt_echo', 'sdkt_list', 'sdkt_text', 'sdkt_none'];
const FORMATS = ['date-time', 'date', 'time', 'duration', 'email', 'idn-email', 'hostname', 'idn-hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference', 'iri', 'iri-reference', 'uuid', 'uri-template', 'json-pointer', 'regex'];
const walk = (s, path, out = []) => { if (s && typeof s === 'object') { out.push([path, s]); for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${path}.${k}`, out); if (s.items) walk(s.items, path + '[]', out); } return out; };

export async function defs() {
  try { await check(); } finally { await reauth(); await mcpSettings({ toolGroups: { node_delete: false } }); } // 后面的客户端按「删除节点」关着来测
}
async function check() {
  console.log('== 工具定义');
  fs.writeFileSync(`${D}/readonly.json`, JSON.stringify(READONLY));
  await reauth();
  await mcpSettings({ enabled: true, readRatePerMinute: 10000, toolGroups: { node_delete: true } });
  const tk = await newToken('defs'), call = async (name, args) => (await rpc(tk.token, 'tools/call', { name, arguments: args })).body;
  const l = await rpc(tk.token, 'tools/list'), tools = l.body.result.tools;
  note(`打开全部权限时 ${tools.length} 个工具，列表 ${l.bytes} 字节`);
  ok('工具名只含字母数字下划线连字符，加上 mcp__nodelux__ 前缀也不超过 64 个字符', tools.every((t) => /^[a-zA-Z0-9_-]+$/.test(t.name) && ('mcp__nodelux__' + t.name).length <= 64), tools.map((t) => t.name).filter((x) => x.length > 50));
  ok('工具名不重复，都有标题和说明', new Set(tools.map((t) => t.name)).size === tools.length && tools.every((t) => t.title && t.description), '');
  const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false }), bad = [], miss = [], comp = {};
  for (const t of tools) {
    try { comp[t.name] = ajv.compile(t.inputSchema); } catch (e) { bad.push(`${t.name}：${e.message}`); }
    if (t.inputSchema.type !== 'object' || t.inputSchema.additionalProperties !== false) bad.push(`${t.name}：顶层不是封闭的 object`);
    for (const r of t.inputSchema.required ?? []) if (!t.inputSchema.properties?.[r]) bad.push(`${t.name}：必填的 ${r} 没有定义`);
    for (const [p, s] of walk(t.inputSchema, t.name)) {
      if ('nullable' in s) bad.push(`${p}：nullable 不是 JSON Schema 的写法`);
      if (s.format && !FORMATS.includes(s.format)) bad.push(`${p}：没有 ${s.format} 这种 format`);
      if (p.includes('.') && !p.endsWith('[]') && !s.description && !t.name.startsWith('sdkt_')) miss.push(p);
    }
  }
  ok('inputSchema 都是合法的 JSON Schema 2020-12（严格检查）', !bad.length, bad.join(' ｜ '));
  ok('每个参数都有说明', !miss.length, miss.join(' '));
  const hint = (t, k) => t.annotations?.[k];
  const wrongRO = tools.filter((t) => hint(t, 'readOnlyHint') !== READONLY.includes(t.name)).map((t) => t.name);
  ok('只读标注都对', !wrongRO.length, wrongRO);
  const wrongD = tools.filter((t) => !hint(t, 'readOnlyHint') && !t.name.startsWith('ddns_') && (hint(t, 'destructiveHint') !== DESTRUCTIVE.includes(t.name))).map((t) => `${t.name}=${hint(t, 'destructiveHint')}`);
  ok('会删东西或能在节点上做任何事的都标了 destructiveHint，其余没标', !wrongD.length, wrongD);
  const env = { ...E, client: 'defs', job: 'x', secure: 'x', diag: 'x' }, notOK = [];
  for (const [name, args] of plan) {
    if (name.startsWith('load_ranking') && args.by === 'bogus') continue;
    const a = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('$') ? env[v.slice(1)] ?? 'x' : v]));
    if (comp[name] && !comp[name](a)) notOK.push(name + ' ' + ajv.errorsText(comp[name].errors));
  }
  ok('面板收的参数，按 inputSchema 也是合法的', !notOK.length, notOK);

  // 参数漏传、类型不对：要说清楚，不能当没看见
  const lack = [];
  for (const t of tools.filter((x) => x.inputSchema.required?.length && !x.name.startsWith('ddns_'))) {
    const b = await call(t.name, {}), text = b.result?.content?.[0]?.text ?? b.error?.message;
    if (!(b.result?.isError || b.error) || !/[\u4e00-\u9fff]/.test(text)) lack.push(`${t.name}：${text}`);
    else note(`${t.name} 什么都不传`, text);
  }
  ok('漏传必填参数：每个工具都给出中文原因', !lack.length, lack);
  const before = JSON.stringify((await admin('GET', '/api/admin/v1/servers/overview')).data.servers.find((s) => s.sid === E.sb).expire_time);
  let b = await call('update_server', { sid: E.sb, name: '离线机-defs', expireAt: '2030-01-01' });
  const after = (await admin('GET', '/api/admin/v1/servers/overview')).data.servers.find((s) => s.sid === E.sb);
  ok('到期时间传成文字：要报错，不能说改好了却没改', b.result?.isError && /expireAt/.test(b.result.content[0].text) && JSON.stringify(after.expire_time) === before && after.name !== '离线机-defs', [b, after.name]);
  b = await call('alerts', { hours: '48' }); ok('小时数传成文字：要报错，不能悄悄换成默认值', b.result?.isError || b.result?.structuredContent.hours === 48, JSON.stringify(b).slice(0, 200));
  b = await call('servers', { state: 'offline' }); ok('参数名写错：要报错，不能返回没筛选过的结果', !!b.result?.isError, JSON.stringify(b).slice(0, 200));
  b = await call('servers', { status: 'down' }); ok('选项写错：要报错，不能返回没筛选过的结果', !!b.result?.isError, JSON.stringify(b).slice(0, 200));

  // 结果多大
  const size = [];
  for (const [name, args] of plan.slice(0, 15)) {
    const a = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === '$sa' ? E.sa : v === '$task' ? E.task : v]));
    const r = await rpc(tk.token, 'tools/call', { name, arguments: a });
    size.push([name, r.bytes, Buffer.byteLength(r.body.result?.content?.[0]?.text ?? '')]);
  }
  note('各工具返回的字节数（整个回复 / 文字部分）', size.map((x) => `${x[0]} ${x[1]}/${x[2]}`).join('，'));
  const nodes = (await admin('GET', '/api/admin/v1/servers/overview')).data.servers.length;
  const bill = size.find((x) => x[0] === 'billing_summary')[2], plug = size.find((x) => x[0] === 'list_plugins')[2];
  ok('账单汇总：平均每台节点不超过 1000 字节', bill / nodes <= 1000, `${bill} 字节 / ${nodes} 台`);
  ok('插件列表：平均每个插件不超过 1000 字节', plug / E.plugins <= 1000, `${plug} 字节 / ${E.plugins} 个`);
  b = await call('billing_summary', {});
  note('账单汇总的样子', JSON.stringify(b.result.structuredContent).slice(0, 1500));
  // 超长输出
  const t0 = Date.now();
  let r = await rpc(tk.token, 'tools/call', { name: 'run_command', arguments: { sid: E.sa, command: 'head -c 700000 /dev/zero | tr "\\0" "x"' } });
  const j = r.body.result.structuredContent.results[0];
  ok('一条命令输出 700 KB：先给前一段（不超过上限），并说明从哪接着读', j.truncated === true && j.nextOffset > 0 && j.output.length <= 262144 && r.bytes < 1200000, { bytes: r.bytes, n: j.output.length, next: j.nextOffset, tr: j.truncated, note: j.note });
  let got = j.output.length, off = j.nextOffset, rounds = 1;
  while (off && rounds < 10) { const x = (await call('command_output', { jobId: j.jobId, offset: off })).result.structuredContent; got += x.output.length; off = x.nextOffset; rounds++; }
  ok('接着读能把 700 KB 读完', got === 700000, { got, rounds, ms: Date.now() - t0 });
  fs.writeFileSync(`${E.dir}/files/big.txt`, 'y'.repeat(3000000));
  r = await rpc(tk.token, 'tools/call', { name: 'read_file', arguments: { sid: E.sa, path: `${E.dir}/files/big.txt` } });
  ok('读 3 MB 的文件：先给前 256 KB', r.body.result.structuredContent.bytes === 262144 && r.body.result.structuredContent.nextOffset === 262144, { bytes: r.bytes });
  fs.rmSync(`${E.dir}/files/big.txt`);
  await dropToken(tk.id);
}
