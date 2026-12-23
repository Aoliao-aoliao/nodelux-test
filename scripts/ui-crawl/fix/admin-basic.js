// 公用部分本身能用：登录、调接口、读数据库、等页面文字
require('./lib')(async (t) => {
  const p = await t.open(), g = await t.open({ guest: true });
  await t.step('后台能打开，节点数和数据库一致', async () => { await p.goto(t.BASE + '/admin/servers'); await t.until(p, /香港机/); const n = t.rows('select count(*) n from servers')[0].n; t.must(n === 4, '数据库里有 ' + n + ' 台'); return n + ' 台'; });
  await t.step('接口带上身份就能改', async () => { const r = await t.api(p, '/admin/groups/add', { name: '临时分组' }); t.must(r.success, JSON.stringify(r)); t.must(t.rows("select count(*) n from groups where name='临时分组'")[0].n === 1, '没存进数据库'); });
  await t.step('访客看不到后台', async () => { await g.goto(t.BASE + '/admin/servers'); t.must(/\/login/.test(g.url()), g.url()); });
});
