// 按输入的 what 列出 check-security 要开的任务。what 是空格分开的几项，留空全部；带冒号的只跑其中几个：
//   unit       权限矩阵等单元测试
//   xss        把恶意内容塞进每个能存文字的地方，再用浏览器打开每一页
//   race-unit  带竞态检测的单元测试
//   race       带竞态检测的程序跑现有的端到端测试；race:e2e-nq,e2e-mcp 只跑这几套
//   fuzz       模糊测试；fuzz:FuzzBackup,FuzzCron 只跑这几个
//   scan       扫描工具；scan:gosec 只跑这一个
const fs = require('fs'), path = require('path');
const what = {};
for (const w of (process.env.WHAT || '').split(/\s+/).filter(Boolean)) {
  const [k, v = ''] = w.split(':');
  (what[k] ||= []).push(...v.split(',').filter(Boolean));
}
const odd = Object.keys(what).filter((k) => !['unit', 'xss', 'race-unit', 'race', 'fuzz', 'scan'].includes(k));
if (odd.length) { console.error('不认识：' + odd.join('、')); process.exit(1); } // 不报错的话会一项都不跑、还显示成功
const every = !Object.keys(what).length, want = (k) => every || k in what;
const pick = (k, full) => (want(k) ? (what[k]?.length ? what[k] : full) : []);
const out = {};
for (const k of ['unit', 'race-unit']) out[k] = want(k);

// 镜像里是 musl，带竞态检测的程序跑不了；路由追踪在 GitHub 上收不到 ICMP
const skip = ['e2e-docker', 'e2e-dockerinstall', 'e2e-route'], unitOnly = /^e2e-clock-unit/; // e2e-clock-unit 那几套跑的是源码的单元测试，用不到带竞态检测的程序，和 test.yml 里那一项是同一回事（带竞态检测的单元测试是 race-unit）
out.race = pick('race', fs.readdirSync('scripts').filter((f) => /^e2e.*\.sh$/.test(f)).map((f) => f.slice(0, -3)).filter((s) => !skip.includes(s) && !unitOnly.test(s)));
out.scan = pick('scan', ['govulncheck', 'npm', 'trivy', 'gosec', 'semgrep', 'staticcheck', 'shellcheck']);

// 从代码里找出所有 FuzzXxx，分到几台机器上
const found = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.posix.join(d, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.git', 'frontend', 'web'].includes(e.name)) walk(p); }
    else if (e.name.endsWith('_test.go')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/^func (Fuzz\w+)\(/gm)) found.push([d, m[1]]);
  }
};
walk('.');
const sel = pick('fuzz', found.map((x) => x[1]));
const todo = found.filter((x) => sel.includes(x[1])).sort((a, b) => (a[1] < b[1] ? -1 : 1));
const per = Math.max(1, Math.floor(24 / Number(process.env.FUZZ_MINUTES || 6))); // 每台机器最多跑 24 分钟左右
out.fuzz = [];
for (let i = 0; i < todo.length; i += per) {
  const g = todo.slice(i, i + per);
  out.fuzz.push({ name: g.map((x) => x[1]).join(' '), list: g.map((x) => x.join(':')).join(' ') });
}
out.xss = want('xss') ? require('./xss-plan.js') : [];
const lines = Object.entries(out).map(([k, v]) => `${k.replace('-', '_')}=${JSON.stringify(v)}\n`).join('');
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
console.log(lines);
