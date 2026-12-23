// 汇总前端覆盖率：哪些函数（按钮、保存、弹窗……）从来没被任何点击测试执行过。
// 用法（在 frontend 目录，先带源码地图编一份）：
//   npx vite build --sourcemap hidden --outDir <临时目录> && node ../scripts/check/cover/report-ui.mjs <临时目录> <下载好的 cov-* 文件夹>
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const need = createRequire(path.resolve('package.json')), [, , DIST, COV] = process.argv;
const { parseAst } = await import(pathToFileURL(need.resolve('rollup/parseAst')).href), { TraceMap, originalPositionFor } = need('@jridgewell/trace-mapping');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const run = {}; let n = 0;
for (const f of walk(COV).filter((x) => x.endsWith('js.json'))) { n++; for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(f, 'utf8')))) for (const r of Object.keys(v)) (run[k] ||= new Map()).set(...((a) => [a[1] + ':' + a[0], 1])(r.split('-'))); }
const srcCache = {}, bySrc = {}; let total = 0, done = 0;
for (const f of fs.readdirSync(DIST).filter((x) => x.endsWith('.js') && fs.existsSync(path.join(DIST, x + '.map')))) {
  const code = fs.readFileSync(path.join(DIST, f), 'utf8'), map = new TraceMap(fs.readFileSync(path.join(DIST, f + '.map'), 'utf8'));
  const lines = [0]; for (let i = 0; i < code.length; i++) if (code[i] === '\n') lines.push(i + 1);
  const at = (o) => { let a = 0, b = lines.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (lines[m] <= o) a = m; else b = m - 1; } return originalPositionFor(map, { line: a + 1, column: o - lines[a] }); };
  const ends = {}; for (const k of run[f]?.keys() || []) { const [e, s] = k.split(':'); (ends[e] ||= []).push(+s); }
  const seen = (s, e) => (ends[e] || []).some((x) => Math.abs(x - s) <= 14);
  const visit = (node, dead) => {
    if (!node || typeof node.type !== 'string') return;
    let d = dead;
    if (/Function/.test(node.type)) {
      const p = at(node.start), body = at(node.body.start + 1);
      if (p.source && /frontend\/src|\.\.\/src|^src|\/src\//.test(p.source) && !/node_modules/.test(p.source)) {
        total++; const ok = seen(node.start, node.end); if (ok) done++;
        else if (!dead) { d = true; (bySrc[p.source] ||= []).push({ line: p.line, col: p.column, len: node.end - node.start, file: f, bl: body.line }); }
      }
    }
    for (const k in node) { const v = node[k]; if (Array.isArray(v)) v.forEach((x) => visit(x, d)); else if (v && typeof v === 'object') visit(v, d); }
  };
  visit(parseAst(code), false);
}
console.log(`${n} 份记录；函数 ${done}/${total} 执行过（${Math.round((done * 100) / total)}%）`);
const MIN = +(process.env.MIN || 60);
for (const [s, list] of Object.entries(bySrc).sort()) {
  const real = path.resolve(DIST, s), alt = 'src/' + s.split('/src/').pop(), file = fs.existsSync(real) ? real : alt;
  const src = (srcCache[file] ||= fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : []);
  const big = list.filter((x) => x.len >= MIN).sort((a, b) => a.line - b.line); if (!big.length) continue;
  console.log(`\n## ${alt}：${list.length} 处没执行过，较大的 ${big.length} 处`);
  for (const x of big) console.log(`  ${x.line} (${x.len}) ${src.slice(x.line - 1, x.line + 2).map((l) => l.trim()).join(' ').slice(0, 190)}`);
}
