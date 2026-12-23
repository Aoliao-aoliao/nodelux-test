// 官方 TypeScript SDK（1.x 和 2.x）和 mcp-remote（用 SDK 的 stdio 方式拉起它）的接法。
import { randomUUID } from 'node:crypto';
import { Client as C1 } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as H1 } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Client as C2, StreamableHTTPClientTransport as H2 } from '@modelcontextprotocol/client';
import { E, D, approve, goBack, norm, sleep } from './lib.mjs';
import { fakeBrowser } from './cli.mjs';

const U = E.url + '/mcp';

/** SDK 要求的 OAuth 资料存放处：注册信息、令牌、PKCE 都记在内存里 */
class Store {
  constructor(name, port) { this.name = name; this.redirectUrl = `http://localhost:${port}/callback`; this.dropped = []; this.asked = 0; }
  get clientMetadata() { return { client_name: this.name, redirect_uris: [this.redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; }
  state() { return (this.st = randomUUID()); }
  clientInformation() { return this.info; }
  saveClientInformation(i) { this.info = i; }
  tokens() { return this.tok; }
  saveTokens(t) { this.tok = t; }
  redirectToAuthorization(u) { this.page = u.href; }
  saveCodeVerifier(v) { this.ver = v; }
  codeVerifier() { return this.ver; }
  discoveryState() { return this.disc; }
  saveDiscoveryState(d) { this.disc = d; }
  invalidateCredentials(w) {
    this.dropped.push(w);
    if (w === 'all' || w === 'tokens') this.tok = undefined;
    if (w === 'all' || w === 'client') this.info = undefined;
    if (w === 'all' || w === 'discovery') this.disc = undefined;
  }
}

function http(key, name, Client, Http, opts, port, ip) {
  return {
    key, name, ip, parallel: true,
    /** auth：{token} 或 {store}（同一个 store 再来一次就是「下次打开客户端」） */
    async open(auth) {
      const st = auth.store;
      const mk = () => new Http(new URL(U), st ? { authProvider: st } : { requestInit: { headers: { Authorization: 'Bearer ' + auth.token } } });
      let t = mk(), c = new Client({ name: key, version: '1.0.0' }, opts);
      try { await c.connect(t); } catch (e) {
        if (!st || !/Unauthorized/.test(e?.constructor?.name + e?.name + e?.message)) throw e;
        st.asked++;
        const cb = new URL(await (auth.browser ?? approve)(st.page));
        if (cb.searchParams.get('state') !== st.st) throw new Error('回来的 state 不对');
        if (cb.searchParams.get('error')) throw new Error('授权页返回 ' + cb.searchParams);
        await t.finishAuth(Client === C1 ? cb.searchParams.get('code') : cb.searchParams);
        t = mk(); c = new Client({ name: key, version: '1.0.0' }, opts);
        await c.connect(t);
      }
      return {
        info: { protocol: c.getNegotiatedProtocolVersion?.() ?? t.protocolVersion, server: c.getServerVersion(), instructions: c.getInstructions(), caps: c.getServerCapabilities() },
        list: async () => (await c.listTools()).tools,
        call: async (n, a) => norm(await c.callTool({ name: n, arguments: a })),
        ping: () => c.ping(),
        close: () => c.close(),
      };
    },
    newStore: () => new Store(name, port),
  };
}

export const ts1 = http('ts1', 'TypeScript SDK 1.32.3', C1, H1, {}, 18174, '10.9.0.1');
export const ts2 = http('ts2', 'TypeScript SDK 2.6.0', C2, H2, { versionNegotiation: { mode: 'auto' } }, 18174, '10.9.0.2');

/** mcp-remote：客户端只会 stdio，由它转成远程连接 */
export const remote = {
  key: 'remote', name: 'mcp-remote 0.19.1', ip: '10.9.0.3', parallel: true,
  on401: /Request timed out/,   // Token 不能用时它不报错，直接打开浏览器去授权，一直等着
  async open(auth) {
    const dir = auth.store?.dir ?? `${D}/remote-${randomUUID().slice(0, 8)}`;
    const args = [`${D}/npm/node_modules/mcp-remote/dist/proxy.js`, U, ...(auth.token ? ['--header', 'Authorization:${AUTH_HEADER}'] : ['18175'])];
    const br = fakeBrowser();
    const t = new StdioClientTransport({ command: process.execPath, args, stderr: 'pipe', env: { ...process.env, ...br.env, MCP_REMOTE_CONFIG_DIR: dir, ...(auth.token ? { AUTH_HEADER: 'Bearer ' + auth.token } : {}) } });
    let log = '', seen, fail;
    t.stderr.on('data', (b) => { log += b; });
    const poll = setInterval(() => {                       // 它要打开浏览器时替人点「允许」（同一个进程里可能要好几次）
      const u = br.url();
      if (!u || u === seen || !auth.store) return;
      seen = u; auth.store.asked++;
      approve(u).then(goBack).catch((e) => { fail = e; log += '\n授权失败 ' + e.message; });
    }, 100);
    const c = new C1({ name: 'remote', version: '1.0.0' });
    try { await c.connect(t, { timeout: auth.store ? 45000 : 20000 }); } catch (e) { clearInterval(poll); await c.close().catch(() => {}); await sleep(200); throw new Error(`${fail?.message ?? e.message} ｜ 它的日志：${log.split('\n').filter((l) => /[\u4e00-\u9fff]/.test(l)).slice(0, 3).join(' ')} ｜ ${log.slice(-400)}`); }
    return {
      info: { protocol: t.protocolVersion ?? '（stdio）', server: c.getServerVersion(), instructions: c.getInstructions(), caps: c.getServerCapabilities() },
      list: async () => (await c.listTools()).tools,
      call: async (n, a) => norm(await c.callTool({ name: n, arguments: a }, undefined, { timeout: 20000 })),
      ping: () => c.ping(),
      close: () => { clearInterval(poll); return c.close(); },
      log: () => log,
    };
  },
  newStore: () => ({ dir: `${D}/remote-${randomUUID().slice(0, 8)}`, asked: 0 }),
};
