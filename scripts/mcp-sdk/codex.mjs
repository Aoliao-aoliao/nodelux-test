// Codex 命令行：用 codex mcp add 接入，再用它的 app-server 接口列工具、调工具（不用登录账号）。
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import { E, dropGrants, grants, norm, note, ok, reauth } from './lib.mjs';
import { BIN, run } from './cli.mjs';

const U = E.url + '/mcp', codex = `${BIN}/codex`;
const home = () => { fs.mkdirSync('/var/lib/nlx-mcpsdk', { recursive: true }); return fs.mkdtempSync('/var/lib/nlx-mcpsdk/codex-'); };

async function server(dir, env) {
  const p = spawn(codex, ['app-server'], { env: { ...process.env, CODEX_HOME: dir, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let log = '', n = 0; p.stderr.on('data', (b) => { log += b; });
  const wait = new Map();
  createInterface({ input: p.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m.id !== undefined && wait.has(m.id)) { const [y, no] = wait.get(m.id); wait.delete(m.id); if (m.error) no(new Error(m.error.message)); else y(m.result); } });
  p.on('close', () => { for (const [, no] of wait.values()) no(new Error('app-server 退出了 ' + log.slice(-400))); });
  const ask = (method, params) => new Promise((y, no) => { const id = ++n; wait.set(id, [y, no]); p.stdin.write(JSON.stringify({ id, method, params }) + '\n'); setTimeout(() => { if (wait.delete(id)) no(new Error(method + ' 45 秒没有回应 ' + log.slice(-400))); }, 45000).unref(); });
  await ask('initialize', { clientInfo: { name: 'nodelux_test', title: '测试', version: '1.0.0' } });
  p.stdin.write('{"method":"initialized"}\n');
  return { ask, kill: () => { p.kill(); }, log: () => log };
}

export const codexDriver = {
  key: 'codex', name: 'Codex 命令行 0.180.0', ip: '10.9.0.6',
  on401: /Authentication ?required/i,   // 只看状态码，用自己的英文说明
  async open(auth) {
    const dir = auth.store?.dir ?? home(), env = auth.token ? { NODELUX_TOKEN: auth.token } : {};
    if (auth.token) {
      const r = await run(codex, ['mcp', 'add', 'nodelux', '--url', U, '--bearer-token-env-var', 'NODELUX_TOKEN'], { env: { CODEX_HOME: dir, ...env } });
      if (r.code) throw new Error('codex mcp add：' + r.out);
    } else {
      // 第一次用 mcp add（文档写的），之后重新授权用 mcp login
      const first = !fs.existsSync(`${dir}/config.toml`);
      if (first || auth.again) {
        const r = await run(codex, first ? ['mcp', 'add', 'nodelux', '--url', U] : ['mcp', 'login', 'nodelux'], { env: { CODEX_HOME: dir }, login: auth.store.login ?? true, timeout: 60000 });
        if (r.url) auth.store.asked++;
        auth.store.out = r.out; auth.store.back = r.back;
        if (r.code) throw new Error(`codex mcp ${first ? 'add' : 'login'}：${r.out}`);
      }
    }
    const s = await server(dir, env);
    try {
      const th = await s.ask('thread/start', { cwd: dir });
      const threadId = th.thread?.id ?? th.threadId;
      let me;
      for (let i = 0; i < 40; i++) {
        me = (await s.ask('mcpServerStatus/list', { threadId, detail: 'full' })).data?.find((x) => x.name === 'nodelux');
        if (Object.keys(me?.tools ?? {}).length) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!Object.keys(me?.tools ?? {}).length) throw new Error('连不上：' + JSON.stringify(me)?.slice(0, 500) + s.log().split('\n').filter((l) => /mcp|nodelux/i.test(l)).slice(-3).join(' '));
      return {
        info: { server: me.serverInfo ?? undefined, auth: me.authStatus }, list: async () => Object.values(me.tools),
        call: async (tool, a) => norm(await s.ask('mcpServer/tool/call', { threadId, server: 'nodelux', tool, arguments: a })),
        close: async () => s.kill(),
      };
    } catch (e) { s.kill(); throw e; }
  },
  newStore: () => ({ dir: home(), asked: 0 }),
};

/** 照文档的两条命令走一遍 */
export async function docs(login) {
  const dir = home(), env = { CODEX_HOME: dir };
  await reauth(); await dropGrants();
  const a = await run(codex, ['mcp', 'add', 'nodelux', '--url', U], { env, login: login ?? true });
  ok('codex 文档第一条命令 codex mcp add：自己打开浏览器授权并登录成功', a.code === 0 && a.url && /Successfully logged in/i.test(a.out), a);
  note('codex mcp add 说', a.out, '浏览器最后看到', a.back);
  const l = await run(codex, ['mcp', 'list'], { env });
  note('codex mcp list 说', l.out);
  const b = await run(codex, ['mcp', 'login', 'nodelux'], { env, login: true });
  ok('codex 文档第二条命令 codex mcp login', b.code === 0, b);
  note('codex mcp login 又要授权一次吗', !!b.url, b.out);
  note('两条命令都跑完，面板里有几条授权', (await grants()).map((g) => g.clientName));
}
