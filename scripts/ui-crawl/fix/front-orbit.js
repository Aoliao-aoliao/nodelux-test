// 大屏：没装过探针的和掉线超过 7 天的收在「长期离线」里，文字写明这两种都算；掉线不到 7 天的单独列出来。
const { execFileSync } = require('child_process');
require('./lib')(async (t) => {
  // 东京机 8 天前掉线、香港机 2 天前掉线、离线机从来没上线过
  const now = Math.floor(Date.now() / 1000), set = (name, days) => execFileSync('sqlite3', ['-cmd', '.timeout 8000', t.D + '/data/nodelux.db', `update servers set last_online=${now - days * 86400} where name='${name}'`]); set('东京机', 8); set('香港机', 2);
  await t.step('27 「长期离线」写明包括从未上线的，数量和展开后的名单对得上', async (open) => {
    const g = await open({ guest: true }); const all = (await (await g.context().request.get(t.BASE + '/api/allnode_status')).json()).data, old = Object.values(all).filter((n) => now - (n.last_online || 0) > 7 * 86400).map((n) => n.name).sort(); t.must(old.join() === ['东京机', '离线机'].sort().join(), '接口里长期离线的是 ' + old.join('、'));
    await g.goto(t.BASE + '/theme/orbit'); const f = g.locator('[data-orbit="offline-fold"] .orbit-fold'); await f.waitFor({ timeout: 30000 }); const s = (await f.innerText()).replace(/\s+/g, ''); t.must(new RegExp(`长期离线${old.length}台`).test(s), '数量不对：' + s); t.must(/从未上线/.test(s) && /超过7天/.test(s), '写的是「' + s + '」，里面的离线机从来没上线过');
    await f.click(); const box = g.locator('[data-orbit="offline-fold"]'); await t.wait(async () => { const x = await box.innerText(); return old.every((n) => x.includes(n)); }, async () => '展开后没有列全：' + (await box.innerText()).replace(/\s+/g, ' ')); t.must(!/香港机/.test(await box.innerText()), '两天前才掉线的也算进了长期离线');
    const live = await g.locator('[data-orbit="live-list"]').innerText(); t.must(/香港机/.test(live) && !old.some((n) => live.includes(n)), '「正在发生」里是：' + live.replace(/\s+/g, ' ')); return s;
  });
});
