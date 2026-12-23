// 日志管理：停了多久、复制出来的时间、查看同类全部原文
const fs = require('fs');
require('./lib')(async (t) => {
  const k = require('./kit/admin')(t), L = '/admin/log-management', p = await k.open();
  const old = fs.readFileSync(t.D + '/data/logs/system.log', 'utf8').split('\n').filter((x) => x.includes('旧故障甲')).map((x) => JSON.parse(x));
  // 页面上统一按北京时间写「月-日 时:分:秒」
  const at = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(5, 19).replace('T', ' '), copied = () => p.evaluate(() => navigator.clipboard.readText());
  const row = (x) => p.locator('tr', { hasText: x }).first(), list = async () => { await k.go(p, L + '#query'); await p.locator('[role=tab]:visible', { hasText: '问题' }).click(); await row('旧故障甲').waitFor(); };
  const detail = async () => { await list(); await row('旧故障甲').locator('.lm-cell-title').click(); const d = k.dlg(p, '问题详情'); await d.waitFor(); return d; };
  const same = (got, want) => { t.must(!/\b1\d{12}\b/.test(got), '时间是一串数字：' + got.slice(0, 160)); t.must(got.includes(want), `应该有「${want}」，复制出来的是 ${got.slice(0, 200)}`); };

  await k.step('44 已经停了的问题：写明停了多久', async () => {
    t.must(old.length === 3, '准备的日志没写进去'); await list(); const s = (await row('旧故障甲').innerText()).replace(/\s+/g, ' '); t.must(/2 小时前已停止/.test(s), '列表里写的是 ' + s); const d = await detail(), x = (await d.locator('.lm-drawer-meta').innerText()).replace(/\s+/g, ' '); t.must(/2 小时前已停止/.test(x) && x.includes(at(old[0].timestamp)), '详情里写的是 ' + x); return x;
  });

  await k.step('45 复制日志：问题、单条、文件三个地方复制出来的都是看得懂的时间', async () => {
    let d = await detail(); await k.btn(d, '复制').click(); await k.toast(p, '已复制'); same(await copied(), `${at(old[0].timestamp)} 旧故障甲 path=/a/0`);
    await k.go(p, L + '#query'); await p.locator('[role=tab]:visible', { hasText: '原始记录' }).click(); await p.locator('input[aria-label=搜索日志]').fill('旧故障甲 path=/a/1'); await row('path=/a/1').locator('.lm-entry-msg').click(); d = k.dlg(p, '日志全文'); await d.waitFor(); await k.btn(d, '复制').click(); await k.toast(p, '已复制'); same(await copied(), `${at(old[1].timestamp)} [WARN] [system] 旧故障甲 path=/a/1`);
    await k.go(p, L + '#space'); await p.locator('tr', { hasText: /^\s*system\.log/ }).first().locator('button', { hasText: '查看' }).click(); d = k.dlg(p, '复制预览'); await d.waitFor(); await k.btn(d, '复制预览').click(); await k.toast(p, '已复制'); same(await copied(), `${at(old[2].timestamp)} [WARN] 旧故障甲 path=/a/2`);
  });

  await k.step('46 搜过别的词以后点「查看同类全部原文」：旧关键词清掉，三条都在', async () => {
    await k.go(p, L + '#query'); await p.locator('[role=tab]:visible', { hasText: '原始记录' }).click(); await p.locator('input[aria-label=搜索日志]').fill('旧故障乙'); await row('旧故障乙').waitFor(); await p.waitForTimeout(800); await p.locator('[role=tab]:visible', { hasText: '问题' }).click(); await row('旧故障甲').locator('.lm-cell-title').click();
    await k.btn(k.dlg(p, '问题详情'), '查看同类全部原文').click(); await p.locator('.lm-problem-filter').waitFor(); await p.waitForTimeout(1500); const q = await p.locator('input[aria-label=搜索日志]').inputValue(), n = await p.locator('tr', { hasText: '旧故障甲' }).count(); t.must(q === '' && n === 3, `搜索框里还是「${q}」，列出 ${n} 条`);
  });
});
