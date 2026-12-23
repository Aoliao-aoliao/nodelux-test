// 汇总竞态检测写下的日志：同一处代码只报一次。用法：race-report.js <日志目录或文件…>
const fs = require('fs'), path = require('path');
const files = [];
const add = (p) => { if (!fs.existsSync(p)) return; if (fs.statSync(p).isDirectory()) fs.readdirSync(p).forEach((f) => add(path.join(p, f))); else files.push(p); };
process.argv.slice(2).forEach(add);
const seen = new Map();
for (const f of files) {
  const t = fs.readFileSync(f, 'latin1');
  for (const [, b] of t.matchAll(/={10,}\nWARNING: DATA RACE\n([\s\S]*?)\n={10,}/g)) {
    const key = b.split('\n\n').slice(0, 2).map((p) => { // 两边各自的调用栈，取第一个自己的函数
      const fr = [...p.matchAll(/^\s+(\S+)\(.*?\)\n\s+(\S+?):(\d+)/gm)].map((m) => ({ fn: m[1], at: path.basename(m[2]) + ':' + m[3] }));
      const own = fr.find((x) => /nodelux\/|^main\./.test(x.fn)) || fr[0];
      return own ? `${own.fn} ${own.at}` : '?';
    }).sort().join(' <-> ');
    if (!seen.has(key)) seen.set(key, { n: 0, b, f });
    seen.get(key).n++;
  }
}
console.log(`竞态：${seen.size} 处（读了 ${files.length} 个日志）`);
for (const [k, v] of seen) console.log(`RACE x${v.n} ${k}`);
for (const [k, v] of seen) console.log(`\n==== ${k}\n${v.b.split('\n').slice(0, 70).join('\n')}`);
process.exit(seen.size ? 1 : 0);
