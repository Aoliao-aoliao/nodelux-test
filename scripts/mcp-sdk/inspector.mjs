// Inspector 的命令行模式：每次操作都是一个新进程。
import fs from 'node:fs';
import { D, E, norm, parse } from './lib.mjs';
import { BIN, run } from './cli.mjs';

const U = E.url + '/mcp';
export const inspector = {
  key: 'inspector', name: 'Inspector 2.20.0 命令行模式', ip: '10.9.0.7',
  hides: /not found on server/,   // 没列出来的工具，它自己就不让调
  on401: /Please navigate to/,    // Token 不能用时它不报错，直接去浏览器授权，一直等着
  async open(auth) {
    const home = auth.store?.dir ?? fs.mkdtempSync(`${D}/insp-`);
    const one = async (...a) => {
      const r = await run(`${BIN}/mcp-inspector`, ['--cli', U, '--format', 'json', '--quiet', ...a, ...(auth.token ? ['--header', 'Authorization: Bearer ' + auth.token] : [])],
        { env: { HOME: home, MCP_AUTO_OPEN_ENABLED: 'true' }, login: auth.store ? true : undefined, timeout: auth.store ? 60000 : 20000 });
      if (r.url) auth.store.asked++;
      // 工具报错时先印结果，再印一条错误说明：有结果就用结果
      const all = r.out.split('\n').map(parse).filter(Boolean), j = all.find((x) => x.result) ?? all.pop() ?? parse(r.out.slice(r.out.indexOf('{')));
      if (!j?.result) throw new Error(j?.error ? `${j.error.code} ${j.error.message}` : `退出码 ${r.code} ${r.out.slice(-500)}`);
      return j.result;
    };
    const i = await one('--method', 'initialize');
    return {
      info: { protocol: i.protocolVersion, server: i.serverInfo, instructions: i.instructions },
      list: async () => (await one('--method', 'tools/list')).tools,
      call: async (n, a) => norm(await one('--method', 'tools/call', '--tool-name', n, '--tool-args-json', JSON.stringify(a))),
      close: async () => {},
    };
  },
  newStore: () => ({ dir: fs.mkdtempSync(`${D}/insp-`), asked: 0 }),
};
