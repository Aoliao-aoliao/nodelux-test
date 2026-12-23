// 入口：node main.mjs <defs|raw|ts1|ts2|remote|py1|py2|codex|inspector|claude|docs>
import { ok } from './lib.mjs';
const what = process.argv[2];
const run = {
  defs: async () => (await import('./defs.mjs')).defs(),
  raw: async () => (await import('./raw.mjs')).raw(),
  ts1: async () => (await import('./suite.mjs')).suite((await import('./sdk.mjs')).ts1),
  ts2: async () => (await import('./suite.mjs')).suite((await import('./sdk.mjs')).ts2),
  remote: async () => (await import('./suite.mjs')).suite((await import('./sdk.mjs')).remote),
  py1: async () => (await import('./suite.mjs')).suite((await import('./python.mjs')).py1),
  py2: async () => (await import('./suite.mjs')).suite((await import('./python.mjs')).py2),
  codex: async () => { const c = await import('./codex.mjs'); await (await import('./suite.mjs')).suite(c.codexDriver); await c.docs(); },
  inspector: async () => (await import('./suite.mjs')).suite((await import('./inspector.mjs')).inspector),
  claude: async () => (await import('./claude.mjs')).claudeSuite(),
  docs: async () => (await import('./docs.mjs')).docs(),
};
process.on('unhandledRejection', (e) => console.log('   · 没人接的错误', String(e?.message ?? e).slice(0, 300)));
try { await run[what](); } catch (e) { ok(`${what} 跑完`, false, e.stack); }
process.exit(0);
