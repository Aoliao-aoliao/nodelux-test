// 网络慢时在首页来回改排序：账号里存下的要是最后选的那个，不能停在中间那次。
require('./lib')(async (t) => {
  const p = await t.open(), PUT = '**/api/preferences/home.sort', name = (x) => (x ? x.type + ' ' + x.direction : '没有');
  const saved = () => JSON.parse(t.rows("select v from settings where k='preferences.account'")[0]?.v || '{}')['home.sort']?.value, page = () => p.evaluate(() => JSON.parse(localStorage.getItem('sortConfig') || 'null'));
  const home = async () => { await p.goto('about:blank'); await p.goto(t.BASE + '/'); await t.until(p, /香港机/, 30000); await p.waitForTimeout(1500); };
  const pick = async (type) => { const x = p.locator(`.sort-option[data-sort="${type}"]`).first(); if (!(await x.isVisible())) await p.locator('#sort-dropdown-btn').click(); await x.click(); };
  // 保存排序的请求都先扣住；放行以后按先后一个一个交给面板
  const hold = async () => {
    let go; const sent = []; let last = new Promise((r) => { go = r; });
    await p.route(PUT, (r) => { sent.push(r.request().postDataJSON().value); last = last.then(async () => r.fulfill({ response: await r.fetch() })); return last; });
    return { sent, done: async () => { go(); let x; do { x = last; await x; await p.waitForTimeout(300); } while (x !== last); await p.unroute(PUT); } };
  };
  const same = async (h) => { await h.done(); const a = name(saved()), b = name(await page()), l = h.sent.map(name).join('，'); t.must(a === b, `页面上是 ${b}，账号里最后是 ${a}；发出去的：${l}`); return `发出去的：${l}`; };

  await t.step('排序存得很慢时选名称、CPU、又选名称：账号里最后是名称', async () => {
    await t.api(p, '/api/preferences/home.sort', undefined, 'DELETE'); await home(); const h = await hold();
    await pick('name'); await t.wait(() => h.sent.length === 1, '选了名称没有存'); await pick('cpu'); await t.wait(() => h.sent.length === 2, '选了 CPU 没有存'); await pick('name'); await p.waitForTimeout(2500); return same(h);
  });
  await t.step('账号里存着名称，改成 CPU、还没存完就改回名称：账号里最后是名称', async () => {
    const r = await t.api(p, '/api/preferences/home.sort', { value: { type: 'name', direction: 'asc' } }, 'PUT'); t.must(r.success, JSON.stringify(r)); await home(); t.must((await page())?.type === 'name', '打开时没按账号里的排'); const h = await hold();
    await pick('cpu'); await t.wait(() => h.sent.length === 1, '选了 CPU 没有存'); await pick('name'); await p.waitForTimeout(2500); return same(h);
  });
  await t.step('没有别的保存在路上时，选回和账号里一样的排序不重复存', async () => {
    const h = await hold(); await pick('cpu'); await pick('name'); await p.waitForTimeout(2500); await h.done(); t.must(!h.sent.length, '多存了：' + h.sent.map(name).join('，')); t.must(name(saved()) === name(await page()), '账号里是 ' + name(saved()));
  });
});
