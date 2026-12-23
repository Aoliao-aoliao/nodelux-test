// 记录页面脚本里哪些函数执行过（只在设了 JSCOV=<输出文件> 时启用，只支持 Chromium）。
// 换页前、每 5 秒、结束时各取一次，合并后写进文件；汇总用 scripts/check/cover/report-ui.mjs。
const fs = require('fs'), OUT = process.env.JSCOV, all = {}, live = new Set();
const save = () => fs.writeFileSync(OUT, JSON.stringify(all));
exports.attach = async (p) => {
  if (!OUT) return;
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false });
  const snap = async () => {
    const r = await cdp.send('Profiler.takePreciseCoverage').catch(() => null); if (!r) { live.delete(snap); return; }
    for (const s of r.result) {
      if (!s.url.includes('/_nlx/next/')) continue;
      const m = all[s.url.split('/').pop().split('?')[0]] ||= {};
      for (const f of s.functions) if (f.ranges[0].count) m[f.ranges[0].startOffset + '-' + f.ranges[0].endOffset] = 1;
    }
  };
  for (const k of ['goto', 'reload', 'goBack', 'goForward']) { const o = p[k].bind(p); p[k] = async (...a) => { await snap(); return o(...a); }; }
  live.add(snap); setInterval(() => snap().then(save), 5000).unref();
};
exports.done = async () => { if (!OUT) return; for (const s of [...live]) await s(); save(); };
