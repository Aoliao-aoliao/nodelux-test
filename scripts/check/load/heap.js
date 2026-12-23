// 页面一直开着，内存涨在哪：隔一段时间各拍一次内存快照，列出多出来最多的几类对象，以及是谁一直留着它们。
// 用法：node heap.js <面板地址> <密码> <页面地址，如 /admin/servers> [分钟 20] [先等几分钟再拍第一次 3]
const { chromium } = require('playwright-core');
const [,, BASE, PASS, PATH, MINS = '20', WARM = '3'] = process.argv;
const mb = (n) => (n / 1048576).toFixed(2);
async function snap(cdp) {
  const parts = []; const on = (e) => parts.push(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', on);
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', on);
  const s = JSON.parse(parts.join('')), m = s.snapshot.meta, nf = m.node_fields, ef = m.edge_fields;
  const F = nf.length, T = nf.indexOf('type'), N = nf.indexOf('name'), I = nf.indexOf('id'), Z = nf.indexOf('self_size'), C = nf.indexOf('edge_count');
  const types = m.node_types[T], ET = ef.indexOf('type'), EN = ef.indexOf('name_or_index'), EO = ef.indexOf('to_node'), E = ef.length, et = m.edge_types[ET];
  const count = s.nodes.length / F, first = new Uint32Array(count + 1);
  for (let i = 0, e = 0; i < count; i++) { first[i] = e; e += s.nodes[i * F + C]; first[i + 1] = e; }
  const key = (i) => { const t = types[s.nodes[i * F + T]], n = s.strings[s.nodes[i * F + N]]; return t === 'object' ? n : t === 'string' || t === 'concatenated string' || t === 'sliced string' ? '(字符串)' : t === 'closure' ? `(函数) ${n}` : t === 'number' || t === 'heap number' ? '(数字)' : `(${t}) ${n.slice(0, 60)}`; };
  const by = new Map(); let total = 0, maxId = 0;
  for (let i = 0; i < count; i++) { const k = key(i), z = s.nodes[i * F + Z]; const v = by.get(k) || [0, 0]; v[0]++; v[1] += z; by.set(k, v); total += z; maxId = Math.max(maxId, s.nodes[i * F + I]); }
  return { by, total, maxId, count, key, id: (i) => s.nodes[i * F + I], size: (i) => s.nodes[i * F + Z],
    paths() { // 从根走到每个对象的最短路：只走强引用
      const from = new Int32Array(count).fill(-2), via = new Int32Array(count); const q = [0]; from[0] = -1;
      for (let h = 0; h < q.length; h++) { const i = q[h]; for (let e = first[i]; e < first[i + 1]; e++) { const t = et[s.edges[e * E + ET]]; if (t === 'weak') continue; const to = s.edges[e * E + EO] / F; if (from[to] === -2) { from[to] = i; via[to] = e; q.push(to); } } }
      return (i) => { const out = []; for (let k = 0; k < 40 && from[i] >= 0; k++) { const e = via[i], t = et[s.edges[e * E + ET]], n = s.edges[e * E + EN]; out.push((t === 'element' || t === 'hidden' ? `[${n}]` : `.${s.strings[n]}`) + `<${key(i).slice(0, 28)}>`); i = from[i]; } return out.reverse(); };
    } };
}
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
  const c = await b.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
  const r = await c.request.post(BASE + '/login', { data: { originalPassword: PASS } }); if (!r.ok()) console.log('登录没成功', r.status());
  const p = await c.newPage(); await p.goto(BASE + PATH, { timeout: 120000 }); const cdp = await c.newCDPSession(p); await cdp.send('HeapProfiler.enable');
  await p.waitForTimeout(Number(WARM) * 60000);
  const a = await snap(cdp); console.log(`${PATH} 打开 ${WARM} 分钟后：${mb(a.total)} MB，${a.count} 个对象`);
  const steps = 4; let z;
  for (let i = 1; i <= steps; i++) { await p.waitForTimeout(Number(MINS) * 60000 / steps); z = await snap(cdp); console.log(`再过 ${Number(MINS) / steps * i} 分钟：${mb(z.total)} MB，${z.count} 个对象`); }
  const rows = [...z.by].map(([k, v]) => { const o = a.by.get(k) || [0, 0]; return [k, v[0] - o[0], v[1] - o[1], v[0], v[1]]; }).sort((x, y) => y[2] - x[2]);
  console.log('多出来最多的：'); for (const x of rows.slice(0, 22)) console.log(`  ${x[0]}：+${x[1]} 个，+${(x[2] / 1024).toFixed(0)} KB（现在 ${x[3]} 个，${(x[4] / 1024).toFixed(0)} KB）`);
  // 第一次快照以后才出现、现在还在的对象：按「被谁留着」归类
  const way = z.paths(), hold = new Map();
  for (let i = 1; i < z.count; i++) { if (z.id(i) <= a.maxId) continue; const w = way(i); if (!w.length) continue; const k = w.slice(0, 14).map((x) => x.replace(/\[\d+\]/g, '[…]')).join(' '); const v = hold.get(k) || [0, 0, w]; v[0]++; v[1] += z.size(i); hold.set(k, v); }
  console.log('新对象被谁留着（按从根往下前 14 层归类）：'); for (const [k, v] of [...hold].sort((x, y) => y[1][1] - x[1][1]).slice(0, 14)) console.log(`  ${(v[1] / 1024).toFixed(0)} KB / ${v[0]} 个：${k.slice(0, 900)}`);
  await b.close();
})().catch((e) => { console.log('脚本出错', e); process.exit(1); });
