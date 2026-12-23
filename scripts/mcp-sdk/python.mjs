// 官方 Python SDK 的接法：拉起 client.py，一行一条指令。
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { D, E, approve, goBack } from './lib.mjs';

function py(key, name, venv, ip, more) {
  return {
    key, name, ip, ...more,
    async open(auth) {
      const p = spawn(`${D}/${venv}/bin/python`, [`${D}/npm/client.py`], { stdio: ['pipe', 'pipe', 'pipe'] });
      let log = ''; p.stderr.on('data', (b) => { log += b; });
      const wait = []; let fail = '';
      const settle = (m) => wait.shift()?.(m);
      createInterface({ input: p.stdout }).on('line', (l) => {
        const m = JSON.parse(l);
        if (!m.open) { if (m.dead) fail = m.err; settle(m); return; }
        auth.store.asked++;                                          // 要求去浏览器授权
        (async () => {
          let u = m.open;
          if (!u.includes('/oauth/authorize')) u = (await fetch(u, { redirect: 'manual' })).headers.get('location'); // 2.x 先给一个本机地址，再跳到授权页
          auth.store.page = u;
          const cb = await approve(u);
          if (key === 'py1') p.stdin.write(JSON.stringify({ callback: cb }) + '\n'); else await goBack(cb);
        })().catch((e) => { fail = '授权失败：' + e.message; p.kill(); });
      });
      p.on('close', () => { while (wait.length) settle({ err: fail || '客户端进程退出了 ' + log.slice(-300) }); });
      const ask = (o) => new Promise((ok, no) => {
        if (p.exitCode !== null) { no(new Error(fail || '客户端进程已经退出')); return; }
        wait.push((m) => (m.err ? no(new Error((m.dead ? '【连接断了】' : '') + m.err)) : ok(m.ok)));
        p.stdin.write(JSON.stringify(o) + '\n');
      });
      const info = await ask({ url: E.url + '/mcp', token: auth.token, oauth: auth.store && name });
      return { info, list: () => ask({ op: 'list' }), call: (n, a) => ask({ op: 'call', name: n, args: a }), ping: () => ask({ op: 'ping' }), expire: () => ask({ op: 'expire' }),
        close: () => new Promise((r) => { if (p.exitCode !== null) { r(); return; } p.on('close', r); p.stdin.write('{"op":"close"}\n'); setTimeout(() => { p.kill(); r(); }, 5000).unref(); }) };
    },
    newStore: () => ({ asked: 0 }),
  };
}
// 1.x 遇到 401 整个会话就断了，只说状态码；换令牌一失败就把授权丢掉，也不会重新登记，要人再点一次
export const py1 = py('py1', 'Python SDK 1.30.0', 'py1', '10.9.0.4', { on401: /401 Unauthorized|ClosedResourceError/, forgets: true });
export const py2 = py('py2', 'Python SDK 2.4.1', 'py2', '10.9.0.5', { on401: /rejected the access token/ });
