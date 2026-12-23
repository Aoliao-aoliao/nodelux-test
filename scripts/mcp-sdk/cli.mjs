// 命令行客户端的公用部分：跑一条命令拿输出，拦下它要打开的浏览器地址，替人点「允许」。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { D, approve, goBack } from './lib.mjs';

export const BIN = `${D}/npm/node_modules/.bin`;
const strip = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g, '');

/** 假浏览器：客户端想打开的网址写进文件，不真的打开 */
export function fakeBrowser() {
  const dir = fs.mkdtempSync(`${D}/br-`), file = `${dir}/opened`;
  fs.writeFileSync(file, '');
  for (const n of ['xdg-open', 'open', 'sensible-browser', 'x-www-browser', 'www-browser', 'google-chrome', 'firefox']) fs.writeFileSync(`${dir}/${n}`, `#!/bin/sh\nprintf '%s\\n' "$@" >> ${file}\n`, { mode: 0o755 });
  return { env: { PATH: `${dir}:${process.env.PATH}`, BROWSER: `${dir}/xdg-open` }, url: () => fs.readFileSync(file, 'utf8').match(/https:\/\/\S+\/oauth\/authorize\?\S+/g)?.pop() };
}

/**
 * 跑一条命令，返回 {code, out}。
 * tty：给它一个终端；login：它要去浏览器授权时怎么办（默认发请求点「允许」再跳回去），返回值放在 back 里。
 */
export function run(cmd, args, { env = {}, input, tty = false, timeout = 60000, login, cwd } = {}) {
  const br = login ? fakeBrowser() : null;
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const [c, a] = tty ? ['script', ['-qefc', [cmd, ...args].map(q).join(' '), '/dev/null']] : [cmd, args];
  return new Promise((done) => {
    const p = spawn(c, a, { cwd, env: { ...process.env, ...(br?.env ?? {}), ...env }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let out = '', seen, back, going;
    const eat = (b) => { out += b; };
    p.stdout.on('data', eat); p.stderr.on('data', eat);
    if (input !== undefined) p.stdin.end(input); else if (!tty) p.stdin.end();
    const poll = br && setInterval(() => {
      const u = br.url();
      if (!u || seen) return;
      seen = u;
      going = (typeof login === 'function' ? login(u) : approve(u).then(goBack)).then((x) => { back = x; }, (e) => { out += '\n授权失败：' + e.message; try { process.kill(-p.pid); } catch { /* 已经退出 */ } });
    }, 100);
    const t = setTimeout(() => { out += '\n（超时，没有自己结束）'; try { process.kill(-p.pid, 'SIGKILL'); } catch { /* 已经退出 */ } }, timeout);
    p.on('close', async (code) => { clearTimeout(t); clearInterval(poll); await going; done({ code, out: strip(out), url: seen, back }); }); // 它一收到结果就退出，浏览器那边可能还没收尾
  });
}
