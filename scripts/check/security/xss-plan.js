// 恶意内容检查要打开的页面：和 ui-crawl 用同一份清单，两组并到一台机器上。
const { execFileSync } = require('child_process');
const all = JSON.parse(execFileSync('node', ['scripts/ui-crawl/plan.js'], { env: { ...process.env, MODES: 'click front', ONLY: '' }, encoding: 'utf8' })).filter((x) => !x.view);
module.exports = ['', 'guest', 'admin'].flatMap((as) => {
  const g = all.filter((x) => x.as === as), out = [];
  for (let i = 0; i < g.length; i += 2) out.push({ as, pages: g.slice(i, i + 2).map((x) => x.pages).join(',') });
  return out;
});
