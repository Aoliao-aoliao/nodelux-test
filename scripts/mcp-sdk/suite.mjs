// 每个客户端都走一遍的检查：连接、列工具、逐个调用并和面板接口核对、权限被关 / 总开关关掉 / 限流 / 令牌过期 / 撤销、浏览器授权全过程。
import fs from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { E, admin, dropGrants, dropToken, dump, editSetting, errText, expireAccess, fromIP, grants, idleToken, mark, mcpSettings, newToken, note, ok, parse, readable, reauth, requests, runPlan, save, sleep } from './lib.mjs';

// ---------- 和面板接口核对 ----------
export async function truth() {
  const g = async (p) => (await admin('GET', p)).data;
  return { ov: await g('/api/admin/v1/servers/overview'), all: await g('/api/allnode_status'), groups: (await g('/api/admin/v1/groups')).groups, rules: await g('/api/admin/v1/notification/alert-rules'),
    tasks: (await g('/api/admin/scheduled-tasks')).tasks, plugins: await g('/api/admin/plugins/'), disk: await g('/api/admin/v1/dashboard/disk-forecast'), idle: await g('/api/admin/v1/dashboard/idle'),
    pending: await g('/admin/autodiscovery/pending'), cost: await g('/api/admin/v1/dashboard/cost'), inc: await g('/api/admin/v1/notifications/incidents?range=24h'),
    diag: (t) => g(`/api/admin/v1/servers/${E.sa}/manual-diagnosis/tasks/${t}`) };
}
const ids = (a, k = 'id') => a.map((x) => x[k]).sort();
/** 逐个核对调用结果，返回对不上的 [工具, 原因]；done 里是核对过的工具名 */
export async function verify(client, out, T) {
  const bad = [], done = new Set();
  const at = {};
  const chk = async (tool, fn) => {
    const i = at[tool] = (at[tool] ?? -1) + 1, r = out.filter((x) => x.tool === tool)[i];
    done.add(tool);
    if (!r) { bad.push([tool, '没调到']); return; }
    const d = r.structured ?? parse(r.text);
    if (r.thrown || r.isError || d === undefined) { bad.push([tool, r.thrown ?? r.text]); return; }
    if (r.structured && r.text && !same(parse(r.text), r.structured)) bad.push([tool, '文字内容和结构化内容不一样']);
    let w; try { w = await fn(d, r); } catch (e) { w = e.message; }
    if (w !== true) bad.push([tool, `${typeof w === 'string' ? w : '和面板对不上'} ${JSON.stringify(d).slice(0, 260)}`]);
  };
  const live = T.ov.servers.filter((s) => s.status !== 0), on = live.filter((s) => s.isOnline);
  await chk('status', (d) => d.nodes === live.length && d.online === on.length && d.offline === live.length - on.length && d.version === E.version);
  await chk('servers', (d) => same(ids(d.servers, 'sid'), ids(live, 'sid')) && d.servers.every((s) => s.online === live.find((x) => x.sid === s.sid).isOnline) && d.count === live.length);
  await chk('servers', (d) => same(ids(d.servers, 'sid'), [E.sb]));
  await chk('server', (d) => d.sid === E.sa && d.memory.total === T.all[E.sa].stat.mem.virtual.total && d.name === on[0].name && d.host.hostname.length > 0 && d.disks.length > 0);
  await chk('alerts', (d) => d.total === d.events.length && d.total >= 2 && d.events.every((e, i) => !i || e.at <= d.events[i - 1].at));
  await chk('groups', (d) => same(d.groups.map((g) => [g.id, g.name, g.nodes]).sort(), T.groups.map((g) => [g.id, g.name, g.server_count - (g.id === 'default' ? T.pending.length : 0)]).sort())); // 待审核的节点不算在内
  await chk('load_ranking', (d) => d.by === 'memory' && same(ids(d.servers, 'sid'), ids(on, 'sid')));
  await chk('disk_forecast', (d) => same(ids(d.data.items, 'mount'), ids(T.disk.items, 'mount')) && d.data.total === T.disk.total);
  await chk('idle_servers', (d) => d.data.total === T.idle.total && same(d.data.criteria, T.idle.criteria));
  await chk('list_discoveries', (d) => same(ids(d.pending, 'sid'), ids(T.pending, 'sid')) && d.pending.length === 1);
  await chk('alert_rules', (d) => same(d.data.map((r) => [r.id, r.name, r.enabled]), T.rules.map((r) => [r.id, r.name, r.enabled])));
  await chk('list_scheduled_tasks', (d) => same(ids(d.tasks), ids(T.tasks)) && d.tasks.length === 1);
  await chk('list_scheduled_tasks', (d) => d.tasks[0].script === 'echo hi' && d.tasks[0].sid === E.sa);
  await chk('billing_summary', (d) => same(d.totals, T.cost.currencyBuckets.map((b) => ({ currency: b.currency, due30Days: b.next30dExpiringCents / 100, perMonth: b.monthlyDueCents / 100, perYear: b.annualizedCents / 100 })))
    && same(ids(d.nodes, 'sid'), ids(T.cost.nodes, 'sid')) && d.nodes.find((n) => n.sid === E.sa).price === 12 && d.expiring.length === 2);
  await chk('list_plugins', (d) => same(d.plugins.map((p) => [p.id, p.enabled]).sort(), T.plugins.map((p) => [p.id, p.enabled]).sort()));
  await chk('command_output', (d) => d.status === 'done' && d.output === '<b>&</b> 中文\n0\n');
  await chk('secure_input_status', (d) => d.filled === false && /^\{\{secure:/.test(d.placeholder));
  await chk('list_files', (d) => d.items.some((f) => f.name === client + '.txt' && f.type === 'f' && f.size === fs.statSync(`${E.dir}/files/${client}.txt`).size));
  await chk('read_file', (d) => d.content === 'if (a < b && c > d) { 说 "你好" }\n' && d.encoding === 'text');
  await chk('diagnose_result', async (d) => { const t = out.find((x) => x.tool === 'diagnose_result').args.taskId, a = await T.diag(t); return !!t && JSON.stringify(a).includes(t) && JSON.stringify(d.data).includes(t); });
  await chk('ddns_bindings_list', (d) => typeof d === 'object');
  await chk('weekly_report_preview', (d) => d.nodeCount === live.length && d.text.includes('【'));
  return { bad, done };
}

/** 一轮调用的总评：只读工具、改数据的工具、插件的特殊结果、出错时的话 */
export async function judge(d, out, tools) {
  const K = d.key, T = await truth(), v = await verify(K, out, T);
  for (const [t, w] of v.bad) ok(`${K} ${t} 的结果和面板一致`, false, w);
  const ro = tools.filter((t) => (d.hint ?? ((x) => x.annotations?.readOnlyHint))(t) && !t.name.startsWith('sdkt_')).map((t) => t.name);
  const miss = ro.filter((n) => !v.done.has(n));
  ok(`${K} 只读工具都调到了，结果和面板接口一致（${ro.length - new Set(v.bad.map((b) => b[0])).size}/${ro.length}）`, !miss.length && !v.bad.length && ro.length >= 20, miss.length ? '没调到 ' + miss : `${v.bad.length} 处对不上`);
  const one = (t, i = 0) => out.filter((x) => x.tool === t)[i] ?? {};
  const file = `${E.dir}/files/${K}.txt`;
  ok(`${K} 改数据的工具真的生效：执行命令、写文件、改节点名、启用定时任务`, one('run_command').text?.includes('中文') && fs.existsSync(file) && fs.readFileSync(file, 'utf8') === 'if (a < b && c > d) { 说 "你好" }\n'
    && T.ov.servers.find((s) => s.sid === E.sb)?.name === '离线机-' + K && T.tasks[0].enabled === true, [one('run_command'), one('write_file'), one('update_server'), one('set_scheduled_task')]);
  await admin('PATCH', `/api/admin/scheduled-tasks/${E.task}`, { enabled: false });
  const say = (r) => r.thrown ?? r.text;
  const badKinds = ['sdkt_echo', 'sdkt_list', 'sdkt_text', 'sdkt_none'].filter((t) => { const r = one(t); return r.thrown || r.isError || !r.text; });
  ok(`${K} 插件工具返回列表、一句话、空值都能收到`, !badKinds.length, badKinds.map((t) => t + '：' + say(one(t))).join(' ｜ '));
  const del = one('delete_server');
  ok(`${K} 没权限的操作：看得到中文原因，节点还在`, (readable(say(del), '已拦截') || d.hides?.test(say(del))) && (del.isError || del.thrown) && T.ov.servers.some((s) => s.sid === E.sb), say(del));
  const e3 = [one('server', 1), one('load_ranking', 1), one('read_file', 1)];
  ok(`${K} 参数不对：看得到中文原因`, readable(say(e3[0]), '找不到节点') && readable(say(e3[1])) && readable(say(e3[2]), '不存在') && e3.every((r) => r.isError || r.thrown), e3.map(say));
}

/** 给客户端加上时限：卡住也算一种结果，要看得出来 */
const limit = (p, what, ms = 70000) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what} ${ms / 1000} 秒没有结果（卡住了）`)), ms); })]).finally(() => clearTimeout(t)); };
const timed = (d) => ({ ...d, open: async (auth) => {
  const c = await limit(d.open(auth), '连接', 90000);
  return { ...c, list: () => limit(c.list(), '列工具'), call: (n, a) => limit(c.call(n, a), n), ping: c.ping && (() => limit(c.ping(), 'ping')), close: () => limit(c.close(), '断开', 10000) };
} });

const tryCall = async (c) => { try { const r = await c.call('status', {}); return r.isError ? { bad: r.text } : { ok: true }; } catch (e) { return { bad: errText(e) }; } };
const quiet = (p) => Promise.resolve(p).catch(() => {});

export async function suite(d0) {
  const d = timed(d0), K = d.key;
  console.log(`== ${d.name}`);
  await fromIP(d.ip);
  await mcpSettings({ enabled: true, readRatePerMinute: 10000 });
  const tk = await newToken(K);
  let from = mark(), c;
  const open = () => d.open({ token: tk.token });
  try { c = await open(); } catch (e) { ok(`${K} 用 Token 连上`, false, errText(e)); dump(from); return; }
  ok(`${K} 用 Token 连上并握手`, !c.info.server || c.info.server.name === 'nodelux', c.info);
  note('协商到的协议版本', c.info.protocol ?? '（看下面的请求）');
  const tools = await c.list();
  ok(`${K} 列出工具（${tools.length} 个）`, tools.length === E.tools && tools.every((t) => t.description), tools.map((t) => t.name));
  dump(from);

  // 连接断了就重连接着跑，断过几次记下来
  const died = [];
  const out = await runPlan(K, async (n, a) => {
    try { return await c.call(n, a); } catch (e) {
      if (!(await tryCall(c)).ok) { died.push(`${n}：${errText(e)}`); await quiet(c.close()); c = await open(); }
      throw e;
    }
  });
  save(K, out);
  ok(`${K} 整轮调用连接没断过`, !died.length, died);
  await judge(d, out, tools);
  if (c.ping) { let e; try { await c.ping(); } catch (x) { e = x; } ok(`${K} ping`, !e, e && errText(e)); }

  if (d.parallel) {
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => c.call(i % 2 ? 'server' : 'load_ranking', i % 2 ? { sid: i % 4 === 1 ? E.sa : E.sb } : { by: 'cpu', limit: 1 + i }).catch((e) => ({ thrown: errText(e) }))));
    ok(`${K} 同时调 12 次：各自拿到自己的结果`, rs.every((x, i) => (i % 2 ? x.structured?.sid === (i % 4 === 1 ? E.sa : E.sb) : x.structured?.by === 'cpu')), rs.map((x) => x.thrown ?? x.text?.slice(0, 60)));
  }

  // ---------- 面板那边关掉、限流、令牌失效 ----------
  const alive = async () => { if ((await tryCall(c)).ok) return true; await quiet(c.close()); c = await open(); return false; };
  const fresh = async () => { let x; try { x = await open(); return await tryCall(x); } catch (e) { return { bad: errText(e) }; } finally { if (x) await quiet(x.close()); } };
  await reauth();
  await mcpSettings({ toolGroups: { terminal: false } });
  let r; try { r = await c.call('run_command', { sid: E.sa, command: 'echo no' }); } catch (e) { r = { thrown: errText(e) }; }
  ok(`${K} 用着的时候关掉「执行命令」：看得到中文原因`, readable(r.text ?? r.thrown, '执行命令') || d.hides?.test(r.thrown), r);
  await mcpSettings({ toolGroups: { terminal: true } });

  /** 调一次，太慢的话把这段时间的请求列出来 */
  const once = async () => { const f = mark(), t = Date.now(), x = await tryCall(c); if (Date.now() - t > 5000) { note(`这一次等了 ${Math.round((Date.now() - t) / 1000)} 秒`); dump(f); } return x; };
  await mcpSettings({ enabled: false });
  let a = await once(), b = await fresh();
  ok(`${K} 用着的时候关掉远程 MCP：看得到中文原因`, readable(a.bad, '未启用'), a.bad ?? '居然还能用');
  ok(`${K} 关掉以后再连：看得到中文原因`, readable(b.bad, '未启用'), b.bad ?? '居然还能用');
  note('关掉以后再连，客户端说', b.bad);
  await reauth(); await mcpSettings({ enabled: true });
  ok(`${K} 重新开启后，原来的连接接着能用`, await alive(), '要重新连接');

  await mcpSettings({ readRatePerMinute: 1 });
  for (let i = 0; i < 4; i++) { a = await once(); if (a.bad) break; }
  ok(`${K} 超过每分钟次数：看得到中文原因`, readable(a.bad, '频繁'), a.bad ?? '没限住');
  await mcpSettings({ readRatePerMinute: 10000 });
  ok(`${K} 限流过后，原来的连接接着能用`, await alive(), '要重新连接');

  idleToken(tk.id);
  /** 401 时有的客户端不显示面板的话，直接去授权 */
  const gone = (x) => readable(x, '失效') || !!d.on401?.test(x ?? '');
  a = await tryCall(c); b = await fresh();
  if (d.on401) note('Token 不能用时，客户端说', a.bad, '重新连时说', b.bad);
  ok(`${K} Token 过期：不能用了${d.on401 ? '' : '，看得到中文原因'}`, gone(a.bad) && gone(b.bad), [a.bad ?? '居然还能用', b.bad ?? '居然还能连']);
  editSetting('mcp.tokens', (v) => { for (const t of v) if (t.id === tk.id) { t.createdAt = t.lastUsedAt = Date.now(); } });
  await alive();
  await dropToken(tk.id);
  a = await tryCall(c);
  ok(`${K} Token 撤销后马上不能用`, gone(a.bad), a.bad ?? '居然还能用');
  await quiet(c.close());
  if (K === 'ts1') await stuckNode(d);
  if (d.newStore) await signIn(d);
}

/** 探针卡住（进程被暂停）时读文件：要在客户端自己放弃之前（SDK 默认 60 秒）说清楚原因 */
async function stuckNode(d) {
  const tk = await newToken('stuck'), c = await d.open({ token: tk.token }), pid = Number(fs.readFileSync(`${E.dir}/agent.pid`, 'utf8'));
  process.kill(pid, 'SIGSTOP');
  const t = Date.now();
  let r;
  try { r = await c.call('read_file', { sid: E.sa, path: '/etc/hostname' }); } catch (e) { r = { thrown: errText(e) }; } finally { process.kill(pid, 'SIGCONT'); }
  const sec = Math.round((Date.now() - t) / 1000);
  ok(`${d.key} 节点卡住时读文件：在客户端放弃之前就说清楚原因`, r.isError && readable(r.text) && sec < 58, [sec + ' 秒', r]);
  note('等了', sec + ' 秒，', r.text ?? r.thrown);
  await quiet(c.close()); await dropToken(tk.id);
  for (let i = 0; i < 60; i++) { if ((await admin('GET', '/api/admin/v1/servers/overview')).data.servers.find((s) => s.sid === E.sa).isOnline) break; await sleep(1000); }
}

/** 浏览器授权全过程 */
export async function signIn(d) {
  const K = d.key;
  await reauth(); await dropGrants();
  const st = d.newStore();
  let from = mark(), o;
  try { o = await d.open({ store: st }); } catch (e) { ok(`${K} 浏览器授权后连上`, false, errText(e)); dump(from); return; }
  let r = await tryCall(o), g = await grants();
  ok(`${K} 浏览器授权：自动注册、点「允许」、换到令牌后连上`, r.ok && st.asked === 1 && g.length === 1, [r, st.asked, g]);
  note('面板里显示的客户端名字', g[0]?.clientName);
  dump(from);

  const expire = async () => { expireAccess(); if (o.expire) await o.expire(); };
  await expire(); from = mark();
  r = await tryCall(o);
  ok(`${K} 访问令牌过期：自己刷新，不用再点授权`, r.ok && st.asked === 1 && requests(from).some((q) => q.path === '/oauth/token' && q.st === 200), [r.bad, st.asked, requests(from).map((q) => q.path + q.st)]);

  // 停用期间客户端正好要刷新令牌：重新开启后授权还在，不用再点
  await reauth(); await mcpSettings({ enabled: false }); await expire();
  const off = await tryCall(o);
  await mcpSettings({ enabled: true });
  r = await tryCall(o);
  if (!r.ok) { note('停用期间说', off.bad, '重新开启后说', r.bad); await quiet(o.close()); try { o = await d.open({ store: st }); r = await tryCall(o); } catch (e) { r = { bad: errText(e) }; } }
  ok(`${K} 停用期间令牌过期，重新开启后${d.forgets ? '再授权一次就好' : '不用再授权'}`, r.ok && st.asked === (d.forgets ? 2 : 1) && !!off.bad, [off, r, st.asked]);

  const again = async (what) => {
    from = mark();
    const n = st.asked, most = d.forgets ? 2 : 1;
    r = await tryCall(o);
    if (!r.ok) {
      note(what + '，客户端说', r.bad);
      await quiet(o.close());
      try { o = await d.open({ store: st, again: true }); r = await tryCall(o); } catch (e) { r = { bad: errText(e) }; }
    }
    ok(`${K} ${what}：重新授权${most > 1 ? '（最多两次）' : '一次'}就好`, r.ok && st.asked > n && st.asked <= n + most, [r.bad, `问了 ${st.asked - n} 次`]);
    if (!r.ok) dump(from);
  };
  await dropGrants(); await again('授权被撤销');
  editSetting('mcp.oauth', (v) => { v.clients = []; v.grants = []; });
  await again('面板里没有这个客户端的注册记录了');
  await quiet(o.close());
}
