// 自制主题在真浏览器里跑一遍：
//   1 文档「前台主题开发入门」里的示例照抄，在后台界面上传、预览、启用、改设置
//   2 用一个什么都不画的主题，把 SDK 每个入口都调一遍：数据合不合类型说明，和官方接口对不对得上
//   3 主题出错、不就绪时，访客有没有退回官方页面
// 用法：node theme.js <面板地址> <后台密码> <入门文档的 html> <临时目录>；先跑 seed.sh
const { chromium } = require('playwright-core'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const [B, PASS, DOC, W] = process.argv.slice(2);
const n = [0, 0];
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v) ?? 'undefined').replace(/\s+/g, ' ').slice(0, 1000);
const check = (name, ok, got) => { n[ok ? 0 : 1]++; console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + show(got)}`); return !!ok; };
const near = (a, b, d) => typeof a === 'number' && Math.abs(a - b) <= d;

// ---------- 主题包 ----------
const zip = (id, files) => {
  const d = path.join(W, 'pk', id); fs.rmSync(d, { recursive: true, force: true });
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); }
  const z = path.join(W, id + '.zip'); fs.rmSync(z, { force: true });
  execFileSync('python3', ['-c', 'import sys,zipfile,os\nd,o=sys.argv[1:]\nz=zipfile.ZipFile(o,"w")\n[z.write(os.path.join(r,f),os.path.relpath(os.path.join(r,f),os.path.dirname(d))) for r,_,fs in os.walk(d) for f in fs]', d, z]);
  return z;
};
const manifest = (id, pages, more = {}) => JSON.stringify({ format: 1, type: 'theme', id, name: '主题 ' + id, version: '1.0.0', author: '测试', theme: { schema: 1, sdk: 1, entry: 'index.html', pages, ...more } });
const html = (script) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>T</title><!--nlx:inject--></head><body><main id="app"></main>${script}</body></html>`;

// ---------- 类型说明：每个入口的值要合哪个类型 ----------
const RANGES = ['1h', '6h', '24h', '7d', '30d'], HIST = ['10min', '1h', '24h', '7d', '30d', '60d'];
const TYPES = {
  config: 'C.ThemeConfig', configuration: 'C.Resource<C.ThemeConfig>', connection: 'C.ConnectionValue', nodes: 'C.Resource<C.NodesValue>', query: 'C.Resource<C.QueryValue>',
  overview: 'C.Resource<C.OverviewValue>', network: 'C.Resource<Record<string, C.NetworkView>>', assetPreview: 'C.Resource<C.AssetPreviewValue>', features: 'Record<C.FeatureKey, C.FeatureValue>',
  appearance: 'C.AppearanceValue', homeQuery: 'C.NodeQuery', homeResults: 'C.Resource<C.QueryValue>', colorMode: 'C.ColorModeValue', route: 'C.RouteValue', capabilities: 'C.ThemeCapability[]',
  brandingPresets: 'C.BrandingPreset[]', formatted: 'C.Formatted[]', view: 'C.Resource<C.NodeView>', detail: 'C.Resource<C.NodeDetailValue>', nodeNetwork: 'C.Resource<C.NetworkView>',
  value: 'C.Resource<C.NodeValue>', traffic: 'C.Resource<C.NodeTrafficValue>', ipInfo: 'C.Resource<C.IpInfoValue>', streaming: 'C.Resource<C.StreamingUnlockValue>', streamingQuery: 'C.Resource<C.StreamingQueryValue>',
  targets: 'C.Resource<C.NetworkTarget[]>', history: 'C.Resource<C.HistorySeries>', trafficHistory: 'C.Resource<C.TrafficHistoryValue>', diskHistory: 'C.Resource<C.DiskHistoryValue>',
  nodeNq: 'C.Resource<C.NodeNetworkHistoryValue>', nqRanges: 'C.NetworkRangesValue', board: 'C.Resource<C.NetworkQualityBoard>', slots: 'C.Resource<C.NetworkQualitySlots>', series: 'C.Resource<C.NetworkQualitySeries>',
  nqQuery: 'C.Resource<C.NetworkQualityQueryValue>', compare: 'C.Resource<C.NetworkCompareValue>', target: 'C.Resource<C.NetworkTargetValue>', serviceOverview: 'C.Resource<C.ServiceStatusOverview>', serviceDetail: 'C.Resource<C.ServiceStatusDetail>',
};
function makeValidator() {
  const T = path.join(W, 'types'); fs.mkdirSync(T, { recursive: true });
  fs.copyFileSync(path.join(W, 'v1.d.ts'), path.join(T, 'contract.d.ts'));
  fs.writeFileSync(path.join(T, 'probe.ts'), `import type * as C from './contract';\nexport interface Probe {\n${Object.entries(TYPES).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}\n`);
  // 照文档写一个主题，只要能通过严格检查，说明类型说明本身写得对、能用
  fs.writeFileSync(path.join(T, 'sample.ts'), `/// <reference path="./contract.d.ts" />
import './contract';
const nlx = window.NodeluxTheme;
async function main() {
  if (!nlx.hasCapability('theme-settings')) return;
  await nlx.init();
  const off = nlx.nodes.subscribe(({ data }, cancel) => { if (data) { const names: string[] = data.list.map((x) => x.name + nlx.format.percent(x.cpu.usage).fullText + nlx.format.expiry(x.expiry).text); console.log(names); cancel(); } });
  off();
  const h = nlx.node('x').history('24h', 'load').get(); const cpu: (number | null)[] | null | undefined = h.data?.cpu; console.log(cpu);
  nlx.router.start({ home: () => () => {}, node: ({ params }) => { console.log(params.sid); } });
  const map = await nlx.load('map'); const o = await map.outline(); console.log(o.countries.length);
  nlx.ready();
}
void main();
`);
  let tsc = ''; try { execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'es2022', '--lib', 'es2022,dom', '--module', 'esnext', '--moduleResolution', 'bundler', path.join(T, 'sample.ts'), path.join(T, 'probe.ts')], { encoding: 'utf8' }); } catch (e) { tsc = e.stdout || e.message; }
  check('类型说明本身没有错误，照它写的主题能通过严格检查', !tsc, tsc);
  const { createGenerator } = require('ts-json-schema-generator'); fs.writeFileSync(path.join(T, 'tsconfig.json'), '{"compilerOptions":{"strict":true,"target":"es2022","lib":["es2022","dom"],"module":"esnext","moduleResolution":"bundler"}}');
  const schema = createGenerator({ path: path.join(T, 'probe.ts'), tsconfig: path.join(T, 'tsconfig.json'), type: 'Probe', skipTypeCheck: true, additionalProperties: false }).createSchema('Probe');
  const Ajv = require('ajv').default, ajv = new Ajv({ strict: false, allErrors: true }); ajv.addSchema(schema, 'p');
  return (key, value) => {
    const bad = []; // undefined、NaN、无穷大：JSON 里看不出来，先找出来
    const walk = (v, at) => { if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${at} 是 ${v}`); else if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (v[k] === undefined && Array.isArray(v)) bad.push(`${at}/${k} 是 undefined`); walk(v[k], `${at}/${k}`); } }; // 对象里写成 undefined 的，必填项由下面的校验报
    walk(value, '');
    const f = ajv.getSchema(`p#/definitions/Probe/properties/${key}`) || ajv.compile({ $ref: `p#/definitions/Probe/properties/${key}` });
    if (!f(JSON.parse(JSON.stringify(value ?? null)))) for (const e of f.errors) if (e.keyword !== 'anyOf') bad.push(`${e.instancePath} ${e.message} ${JSON.stringify(e.params)}`);
    return [...new Set(bad)];
  };
}

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const errs = []; // 主题页面上的报错
  const open = async (ctx, tag) => { const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errs.push(`${tag} 页面报错 ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') errs.push(`${tag} 控制台 ${m.text()} ${m.location().url || ''}`); }); return p; };
  const noErr = (name) => { const bad = errs.filter((x) => !x.includes('nosuchnode')); check(name, !bad.length, bad.slice(0, 6)); errs.length = 0; }; // nosuchnode 是下面故意要的、不存在的节点，它的报错可能晚一步才到
  const guest = () => b.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const themed = (p) => p.evaluate(() => !!document.getElementById('ds-theme')).catch(() => null);

  // ---------- 后台登录 ----------
  const ac = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' }), a = await open(ac, '后台');
  await a.goto(B + '/login'); await a.fill('input[type=password]', PASS); await a.click('button[type=submit]'); await a.waitForURL((u) => !u.pathname.startsWith('/login'));
  const api = async (m, url, body) => a.evaluate(async ([m, url, body]) => {
    const t = document.documentElement.innerHTML.match(/"csrfToken":"([0-9a-f]{64})"/); const r = await fetch(url, { method: m, headers: { 'X-CSRF-Token': t ? t[1] : '', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json();
  }, [m, url, body]);
  const plugins = async () => { await a.goto(B + '/admin/plugins#installed'); await a.getByText('上传自制主题').waitFor(); };
  const upload = async (file) => { await plugins(); await a.setInputFiles('input[type=file][accept*=zip]', file); const box = a.getByRole('button', { name: '替换并生效' }); const done = a.getByText(/已(安装|更新)主题「/).first(); await Promise.race([done.waitFor(), box.waitFor()]).catch(() => {}); if (await box.isVisible().catch(() => false)) await box.click(); return done.waitFor().then(() => done.innerText(), async () => '没有提示成功：' + (await a.locator('body').innerText()).slice(-400)); };
  const card = (name) => a.getByText(name, { exact: true }).first().locator('xpath=ancestor::*[.//button[normalize-space()="启用" or normalize-space()="停用"]][1]'); // 名称往外第一层带「启用」按钮的，就是这个主题的卡片
  const enable = async (name) => { await card(name).getByRole('button', { name: '启用', exact: true }).click(); await a.getByRole('dialog').last().getByRole('button', { name: '启用', exact: true }).click(); return a.getByText(/已启用「/).first().waitFor().then(() => true, () => false); };

  const g0 = await open(await guest(), '访客'); await g0.goto(B + '/');
  const all = await g0.evaluate(() => fetch('/api/allnode_status').then((r) => r.json())); const names = Object.values(all.data).map((x) => x.name);
  const SID = Object.keys(all.data).find((k) => all.data[k].stat && all.data[k].stat.offline === false); const REAL = all.data[SID];
  check('准备：有一台在线的真节点、三台没上线的', !!SID && names.length >= 4, names);

  console.log('== 1 照文档「前台主题开发入门」抄一个');
  const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&');
  const code = [...fs.readFileSync(DOC, 'utf8').matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)].map((m) => text(m[1]));
  let ok = false; try { ok = JSON.parse(code[0]).type === 'theme' && code[1].includes('<!--nlx:inject-->') && code[2].includes('nlx.ready()') && !!JSON.parse(code[3]).properties; } catch {}
  check('文档里有 4 个文件的内容', ok, code.map((c) => c.slice(0, 60)));
  const sample = zip('my-theme', { 'manifest.json': code[0], 'index.html': code[1], 'app.js': code[2], 'settings.schema.json': code[3] });
  let r = await upload(sample); check('在后台「选择 zip 包」上传成功', /已安装主题「我的主题」/.test(r), r);
  await g0.goto(B + '/'); check('只上传不启用，访客看到的还是官方页面', (await themed(g0)) === false, g0.url());
  const [pv] = await Promise.all([ac.waitForEvent('page'), card('我的主题').getByRole('button', { name: '预览', exact: true }).click()]); pv.setDefaultTimeout(15000);
  await pv.waitForURL(B + '/'); await pv.waitForFunction(() => document.querySelectorAll('#app .card').length > 0).catch(() => {});
  check('点「预览」新开一页，看到自己的主题', (await themed(pv)) && (await pv.locator('#app .card').count()) === names.length, await pv.locator('body').innerText());
  await g0.goto(B + '/'); check('预览时访客不受影响', (await themed(g0)) === false, g0.url());
  check('点「启用」成功', await enable('我的主题'), await a.locator('body').innerText().then((t) => t.slice(-300)));
  await g0.goto(B + '/'); await g0.waitForFunction(() => document.querySelectorAll('#app .card').length > 0).catch(() => {});
  const cards = await g0.locator('#app .card').allInnerTexts();
  check('访客看到主题：每台节点一张卡片，名称、在线、CPU 都有', cards.length === names.length && names.every((x) => cards.some((c) => c.startsWith(x))) && cards.some((c) => c.startsWith(REAL.name) && /在线　CPU [\d.]+\s?%/.test(c)) && cards.filter((c) => /离线/.test(c)).length === names.length - 1, cards);
  await g0.waitForTimeout(12000); check('10 秒后没有被换回官方页面', (await themed(g0)) === true && !g0.url().includes('nlx_theme'), g0.url());
  const color = () => g0.locator('#app .card').first().evaluate((e) => getComputedStyle(e).borderColor);
  check('卡片边框是设置里的默认颜色', (await color()) === 'rgb(37, 99, 235)', await color());
  await card('我的主题').getByRole('button', { name: '设置', exact: true }).click(); await a.getByLabel('主题强调色').fill('#ff0000'); await a.getByRole('button', { name: '保存设置' }).click();
  check('保存设置有提示', await a.getByText('已保存主题设置').first().waitFor().then(() => true, () => false), ''); await a.getByRole('button', { name: '关闭', exact: true }).last().click(); let sec = 0; while (sec < 100 && (await color()) !== 'rgb(255, 0, 0)') { await g0.waitForTimeout(2000); sec += 2; }
  check('后台改颜色，访客不用刷新，页面自己变', (await color()) === 'rgb(255, 0, 0)', `${sec} 秒后还是 ${await color()}`); console.log(`  （约 ${sec} 秒后变色）`);
  noErr('示例主题没有报错');

  console.log('== 2 把 SDK 每个入口都调一遍');
  fs.writeFileSync(path.join(W, 'v1.d.ts'), await g0.evaluate(() => fetch('/_theme-sdk/v1.d.ts').then((x) => x.text())));
  const validate = makeValidator(); const seen = {};
  const typed = (key, value, label = key) => { const bad = validate(key, value); if (!seen[key]) seen[key] = 0; seen[key]++; if (bad.length) check(`${label}：和类型说明一致`, false, bad.slice(0, 8)); return !bad.length; };
  const PAGES = ['home', 'node', 'network-quality', 'service-status'];
  const appjs = `const n = window.NodeluxTheme; await n.init(); const app = document.querySelector('#app'); window.__log = [];
const page = (name) => ({ params, url }) => { app.textContent = name; window.__log.push(['in', name, params, url.pathname]); return () => window.__log.push(['out', name]); };
n.router.start({ home: page('home'), node: page('node'), 'network-quality': page('network-quality'), 'service-status': page('service-status'), notFound: page('notFound') });
window.wait = (store, ok, ms = 15000) => new Promise((done) => { let t; const off = store.subscribe((v, cancel) => { if (ok(v)) { cancel(); clearTimeout(t); done(v); } }); t = setTimeout(() => { off(); done(store.get()); }, ms); });
window.res = (store, ms) => wait(store, (v) => v.phase === 'ready' && (v.data !== null || v.error !== null || v.availability !== 'ok'), ms).then((v) => (v.error ? { ...v, error: { code: v.error.code, message: v.error.message } } : v));
n.ready(); window.__same = n === window.NodeluxTheme; window.__ready = true;`;
  const probe = zip('probe-theme', { 'manifest.json': manifest('probe-theme', PAGES), 'index.html': html('<script type="module" src="./app.js"></script>'), 'app.js': appjs });
  r = await upload(probe); check('上传第二个主题', /已安装主题/.test(r), r); check('直接换成第二个主题', await enable('主题 probe-theme'), '');
  const gc = await guest(), p = await open(gc, 'SDK'); const go = async (u) => { await p.goto(B + u); await p.waitForFunction(() => window.__ready, null, { timeout: 15000 }); };

  const js = JSON.stringify, sq = (x) => String(x).replace(/\s/g, ''), okay = (v) => v && v.phase === 'ready' && v.availability === 'ok' && v.error === null && v.data !== null;
  let H, list = [], me = {}, gc2, key; // 一段出错不影响后面的
  const part = async (name, run) => { try { await run(); } catch (e) { check(`${name}：跑到一半出错`, false, e.stack || String(e)); errs.length = 0; } };
  await part('首页数据', async () => {
  await go('/'); check('SDK 只加载了一份（初始化以后 window.NodeluxTheme 还是同一个）', await p.evaluate(() => window.__same), '');
  H = await p.evaluate(async () => {
    const n = NodeluxTheme, o = { version: n.version, contract: n.contract, capabilities: [...n.capabilities], unknown: n.hasCapability('nope') };
    o.config = n.config; const keep = n.nodes.subscribe(() => {}); o.connection = await wait(n.connection, (v) => v.state === 'live', 20000); keep(); // 有人订阅数据时才会连
    [o.configuration, o.nodes, o.overview, o.network, o.assetPreview, o.query, o.queryOptions, o.homeResults] = await Promise.all([res(n.configuration), res(n.nodes), res(n.overview), res(n.network), res(n.assetPreview), res(n.nodes.query({})), res(n.nodes.queryOptions()), res(n.homeQuery.results)]);
    o.features = n.features.get(); o.appearance = n.appearance.get(); o.homeQuery = n.homeQuery.get(); o.colorMode = n.colorMode.get(); o.route = n.router.route.get(); o.sortOptions = n.nodes.sortOptions;
    return o;
  });
  for (const k of ['config', 'configuration', 'connection', 'nodes', 'overview', 'network', 'assetPreview', 'query', 'homeResults', 'features', 'appearance', 'homeQuery', 'colorMode', 'route', 'capabilities']) typed(k, H[k]);
  list = H.nodes.data ? H.nodes.data.list : []; me = list.find((x) => x.sid === SID) || {};
  check('版本号和文档一致，未知能力返回 false', H.version === '1.1.0' && H.contract === '1.0' && H.unknown === false && H.capabilities.length > 20, [H.version, H.contract, H.unknown]);
  check('实时连接已接通', H.connection.state === 'live', H.connection);
  check('节点列表：台数、顺序、在线状态和官方接口一致', list.length === names.length && list.map((x) => x.sid).join() === all.order.join() && list.filter((x) => x.online).map((x) => x.sid).join() === SID, list.map((x) => [x.name, x.online]));
  const st = REAL.stat; check('核数、内存、硬盘总量和官方接口一致', me.cpu && me.cpu.logicalCores === st.cpu.cores_logical && me.memory.total === st.mem.virtual.total && me.disk.total === st.diskSummary.total, [me.cpu, me.memory, me.disk, st.cpu, st.diskSummary]);
  check('CPU、内存百分比在 0–100，网速、运行时间都有', me.cpu && me.cpu.usage >= 0 && me.cpu.usage <= 100 && near(me.memory.usage, (me.memory.used / me.memory.total) * 100, 1.5) && me.net.inSpeed >= 0 && me.net.inTotal > 0 && me.uptime > 0, [me.cpu, me.memory, me.net, me.uptime]);
  check('流量上限、到期时间照后台填的', me.traffic && me.traffic.limit === 1e12 && me.traffic.unlimited === false && me.expiry.at === 1803340799 && me.expiry.state === 'active' && me.expiry.daysLeft > 0, [me.traffic, me.expiry]);
  const off = list.find((x) => x.sid !== SID) || {}; check('没上线过的节点：数值是 null，不是 0', off.online === false && off.cpu.usage === null && off.memory === null && off.net.inSpeed === null && off.health.level === 'offline' && off.lastOnlineAt === null, off);
  check('汇总：总数、在线、离线', H.overview.data && H.overview.data.total === names.length && H.overview.data.online === 1 && H.overview.data.offline === names.length - 1, H.overview);
  const net = (H.network.data || {})[SID]; check('当前网络：电信线路有延迟，丢包 0', net && net.latencyMs !== null && net.lossPct === 0 && net.isps.some((x) => x.code === 'telecom' && x.latencyMs !== null), net);
  check('站点名、导航、访客身份', H.config.site.name && H.config.navigation.items.length > 0 && H.config.viewer.signedIn === false && H.config.pages.join() === PAGES.join() && JSON.stringify(H.config.themeSettings) === '{}', H.config);
  check('资产：访客能看，有一台计费节点', H.assetPreview.availability === 'ok' && H.assetPreview.data && H.assetPreview.data.billingNodeCount === 1, H.assetPreview);

  });
  await part('排序和筛选', async () => {
  const Q = await p.evaluate(async (sid) => {
    const n = NodeluxTheme, o = {}, q = (x) => res(n.nodes.query(x)).then((v) => (v.data ? v.data.list.map((y) => y.sid) : v));
    const full = await q({}); o.full = full; o.sorts = {};
    for (const { key, defaultDirection } of n.nodes.sortOptions) for (const dir of ['asc', 'desc']) o.sorts[`${key} ${dir}`] = await q({ sort: { by: key, dir } });
    o.names = (await res(n.nodes)).data.list.map((x) => [x.sid, x.name]);
    o.search = await q({ search: '香港' }); o.online = await q({ status: 'online' }); o.offline = await q({ status: 'offline' }); o.health = await q({ health: ['offline'] }); o.exp = await q({ expiry: 'within30d' }); o.none = await q({ search: '没有这台' });
    n.homeQuery.set({ search: '东京' }); o.home = (await wait(n.homeQuery.results, (v) => v.data && v.data.list.length === 1)).data.list.map((x) => x.name); o.homeGet = n.homeQuery.get().search; n.homeQuery.reset(); o.homeReset = (await wait(n.homeQuery.results, (v) => v.data && v.data.list.length === full.length)).data.list.length;
    n.preferences.pinned.toggle(full.at(-1)); o.pin = await q({ pinnedFirst: true }); o.pinned = n.preferences.pinned.get(); o.pinCount = (await res(n.nodes.query({}))).data.counts.pinned;
    n.preferences.pinned.toggle(''); o.pinBad = n.preferences.pinned.get().length;
    return o;
  }, SID);
  const same = (x) => Array.isArray(x) && [...x].sort().join() === [...Q.full].sort().join();
  const badSort = Object.entries(Q.sorts).filter(([, v]) => !same(v)).map(([k]) => k); check(`${Object.keys(Q.sorts).length / 2} 种排序都能用，不丢节点`, !badSort.length && Object.keys(Q.sorts).length > 10, badSort.length ? badSort : Q.sorts);
  const nm = Object.fromEntries(Q.names), byName = await p.evaluate(({ full, nm, SID }) => { const by = (d) => [...full].sort((x, y) => (y === SID) - (x === SID) || d * nm[x].localeCompare(nm[y], undefined, { numeric: true, sensitivity: 'base' })); return [by(1), by(-1)]; }, { full: Q.full, nm, SID }); // 在线的始终在前，其余按访客浏览器的语言排
  check('按名称排序是对的，反过来也对', Q.sorts['name asc'].join() === byName[0].join() && Q.sorts['name desc'].join() === byName[1].join(), [Q.sorts['name asc'], Q.sorts['name desc'], ...byName].map((v) => v.map((x) => nm[x])));
  check('按 CPU 排序时，离线的排在后面', Q.sorts['cpu desc'][0] === SID && Q.sorts['cpu asc'][0] === SID, Q.sorts['cpu asc'].map((x) => nm[x]));
  check('搜索、在线、离线、健康、到期筛选', Q.search.length === 1 && Q.online.join() === SID && Q.offline.length === names.length - 1 && Q.health.length === names.length - 1 && Array.isArray(Q.exp) && Q.none.length === 0, Q);
  check('首页筛选：设置、读回、清除', Q.home.join() === '东京机' && Q.homeGet === '东京' && Q.homeReset === names.length, [Q.home, Q.homeGet, Q.homeReset]);
  check('置顶：排到最前，计数对，空编号被忽略', Q.pin[0] === Q.full.at(-1) && Q.pinned.join() === Q.full.at(-1) && Q.pinCount === 1 && Q.pinBad === 1, [Q.pin, Q.pinned, Q.pinCount, Q.pinBad]);

  });
  await part('格式化和素材', async () => {
  const F = await p.evaluate(async (sid) => {
    const n = NodeluxTheme, f = n.format, out = {}, all = [], t = (k, v) => { out[k] = v.fullText; all.push(v); };
    const nodes = (await res(n.nodes)).data.list, me = nodes.find((x) => x.sid === sid);
    for (const v of [null, undefined, 0, 1, 1023, 1024, 1536, 1e12, 1e18]) t(`bytes ${v}`, f.bytes(v)); t('bytes 1e12 十进制', f.bytes(1e12, 1000));
    for (const v of [null, 0, 125, 125000, 1.25e9]) t(`speed ${v}`, f.speed(v));
    for (const v of [null, 0, 5.56, 99.94, 100, 250]) t(`percent ${v}`, f.percent(v)); t('percent 5.555 两位', f.percent(5.555, 2)); t('ratio 1.234', f.ratio(1.234, 1)); t('ratio null', f.ratio(null));
    for (const v of [null, 0, 1, 22.72, 99.96, 150.4]) t(`latency ${v}`, f.latency(v)); for (const v of [null, 0, 0.04, 5, 99.97, 100]) t(`loss ${v}`, f.loss(v));
    for (const v of [null, -1, 0, 59, 60, 3661, 90061]) t(`duration ${v}`, f.duration(v)); for (const s of ['home', 'detail']) for (const v of [null, 0, 3600, 90061]) t(`uptime ${s} ${v}`, f.uptime(v, { style: s }));
    const T = 1798041600; /* 2026-12-24 00:00 北京时间 */ for (const s of ['date', 'time', 'datetime']) t(`dateTime ${s}`, f.dateTime(T, s)); t('dateTime 纽约', f.dateTime(T, 'datetime', 'America/New_York')); t('dateTime null', f.dateTime(null)); t('dateTime 坏时区', f.dateTime(T, 'date', 'No/Where'));
    t('range 同日', f.dateTimeRange(T, T + 3600)); t('range 同年', f.dateTimeRange(T, T + 86400)); t('range 跨年', f.dateTimeRange(T, T + 30 * 86400)); t('range 缺', f.dateTimeRange(T, null));
    const now = Math.floor(Date.now() / 1000); for (const v of [null, now - 30, now - 7200, now - 3 * 86400, now - 60 * 86400]) { t(`relative ${v && now - v}`, f.relative(v)); t(`offline ${v && now - v}`, f.offline(v)); }
    for (const [k, v] of Object.entries({ unset: { state: 'unset', at: null, daysLeft: null, severity: 'unknown' }, permanent: { state: 'permanent', at: null, daysLeft: null, severity: 'ok' }, active: { state: 'active', at: T, daysLeft: 12, severity: 'ok' }, today: { state: 'today', at: T, daysLeft: 0, severity: 'warn' }, expired: { state: 'expired', at: T, daysLeft: -3, severity: 'critical' } })) for (const s of ['remaining', 'date']) t(`expiry ${k} ${s}`, f.expiry(v, s));
    t('money USD', f.money(1234.5, 'USD', 2)); t('money null', f.money(null, 'CNY')); t('money 坏币种', f.money(5, 'ABCDE', 2));
    for (const c of ['monthly', 'quarterly', 'semiannual', 'yearly', 'two-yearly', 'three-yearly', 'one-time', 'unknown']) t(`cycle ${c}`, f.billingCycle(c)); t('cycle custom', f.billingCycle('custom', 45));
    for (const c of ['year', 'reference-month', 'day', 'one-time']) t(`price ${c}`, f.priceReference({ amount: 9.9, currency: 'USD', period: c, basisDays: null, approximate: c === 'year' }));
    for (const s of ['short', 'description']) { t(`trafficPeriod ${s}`, f.trafficPeriod(me.traffic.period, s)); t(`trafficPeriod null ${s}`, f.trafficPeriod(null, s)); } t('trafficReset', f.trafficReset(me.traffic)); t('trafficPrecision', f.trafficPrecision(me.traffic.precision)); t('trafficPrecision null', f.trafficPrecision(null)); t('trafficState', f.trafficState(me.traffic));
    for (const x of nodes) { t(`os ${x.name}`, f.os(x.os)); t(`region ${x.name}`, f.region(x.region)); t(`region 短 ${x.name}`, f.region(x.region, 'short')); t(`protocol ${x.name}`, f.protocol(x.protocol)); t(`load ${x.name}`, f.load(x.load)); for (const h of x.health.reasons) t(`health ${h.kind}`, f.healthReason(h)); }
    for (const [k, c] of [['country', 'MY'], ['local', null], ['other', null], ['unknown', null]]) for (const s of ['full', 'short']) t(`region ${k} ${s}`, f.region({ kind: k, code: c, name: null, flagUrl: null, icon: null }, s));
    t('temperature', f.temperature(45.67)); t('temperature null', f.temperature(null)); t('rpm', f.rpm(1200)); for (const v of [null, 7400, 161000, 6960000]) t(`count ${v}`, f.count(v)); t('iops', f.count(12, 'iops')); t('load null', f.load(null));
    for (const s of n.nodes.sortOptions) t(`sort ${s.key}`, f.sort(s.key)); for (const v of ['10min', '1h', '24h', '7d', '30d', '60d']) t(`historyRange ${v}`, f.historyRange(v)); for (const v of ['1h', '6h', '24h', '7d', '30d']) t(`networkRange ${v}`, f.networkRange(v)); for (const v of ['default', 'm', '5m', 'h', 'd', 'month']) t(`granularity ${v}`, f.networkGranularity(v));
    const D = { ipSignal: ['datacenter', 'hosting', 'proxy', 'vpn', 'tor', 'anonymous', 'threat', 'attacker', 'abuser'], ipSignalState: ['detected', 'not-detected', 'unknown'], read: ['ok', 'loading', 'pending', 'no-data', 'error', 'unsupported'], severity: ['ok', 'warn', 'critical', 'unknown'], network: ['loading', 'fresh', 'partial', 'stale', 'no-data', 'observer-failed', 'refresh-failed'], networkTier: [-1, 0, 1, 2, 3, 4], assetCoverage: ['complete', 'partial', 'unavailable', 'empty'], risk: ['low', 'medium', 'high', 'unknown'], platform: ['unlocked', 'restricted', 'blocked', 'banned', 'failed', 'unexpected', 'network-error', 'error', 'unknown'], serviceQuality: ['stable', 'degraded', 'critical', 'no-data'], health: ['ok', 'warn', 'critical', 'offline', 'unknown', null], swap: ['available', 'disabled', 'unknown'] };
    for (const [d, vs] of Object.entries(D)) for (const v of vs) t(`state ${d} ${v}`, f.state(d, v));
    for (const v of ['ok', 'disabled', 'denied', 'locked', 'unsupported']) t(`availability ${v}`, f.availability(v)); t('availability 原因', f.availability('denied', 'NAV_ADMIN_ONLY')); for (const c of ['NOT_FOUND', 'DENIED', 'TIMEOUT', 'NETWORK_ERROR', 'INVALID_DATA', 'ABORTED', 'X']) t(`error ${c}`, f.error({ code: c, message: '' })); t('error null', f.error(null)); for (const v of ['operational', 'degraded', 'outage', 'unknown']) t(`serviceState ${v}`, f.serviceState(v));
    const line = n.sparkline([1, 2, null, 3, 4], { width: 100, height: 20 }); const el = document.createElement('p'); n.dom.text(el, '甲'); await new Promise((ok) => n.dom.batch(ok));
    const url = async (u) => { const x = await fetch(u); return `${x.status} ${x.headers.get('content-type')}`; }, A = n.assets;
    const assets = { flag: await url(A.flag('HK')), flagNone: [A.flag('ZZ'), A.flag('LO'), A.flag(null), A.flagDimensions('ZZ')], flagSize: A.flagDimensions('HK'), os: await url(A.os('debian')), osNone: A.os('没有这个系统'), osSize: A.osDimensions('debian'), osSizeNone: A.osDimensions(null), walls: await Promise.all(A.wallpaperPresets().map((w) => url(w.url))), branding: A.brandingPresets(), nodeIcon: await url(me.os.iconUrl) };
    const ic = await n.load('icons'), mp = await n.load('map'), o = await mp.outline(), v = mp.fitFlat(800, 400), g = { cx: 200, cy: 200, r: 150, lng0: 100, lat0: 30 }, pt = mp.projectGlobe(114, 22, g);
    const lazy = { icon: (await ic.svg('search', { size: 20 }) || '').slice(0, 60), iconNone: await ic.svg('没有这个图标'), countries: o.countries.length, ring: o.countries[0].polygons[0][0].length, center: mp.project(0, 0, 360, 180), flat: mp.projectFlat(v, 114, 22), globe: pt, back: mp.unprojectGlobe(pt[0], pt[1], g), out: mp.unprojectGlobe(0, 0, g), arc: mp.arcPoints([0, 0], [90, 0], 4), hk: mp.anchor('HK'), none: mp.anchor('ZZ') };
    return { out, all, line, dom: el.textContent, assets, lazy };
  }, SID);
  typed('formatted', F.all); typed('brandingPresets', F.assets.branding);
  const badText = Object.entries(F.out).filter(([, v]) => /undefined|NaN|null|\[object|Invalid/.test(v)); check(`${Object.keys(F.out).length} 种格式化结果里没有 undefined、NaN`, !badText.length, badText);
  const empty = F.all.filter((x) => !x.placeholder.text && x.text); check('每种都给了占位字', !empty.length, empty.slice(0, 5));
  const WANT = { 'bytes null': '--', 'bytes 0': '0.00 B', 'bytes 1536': '1.50 KB', 'bytes 1e12 十进制': '1.00 TB', 'percent 5.56': '5.6%', 'percent 100': '100%', 'percent 5.555 两位': '5.55%', 'ratio 1.234': '123.4%', 'latency 1': '1 ms', 'latency 22.72': '22.7 ms', 'latency 150.4': '150 ms', 'loss 0': '0%', 'loss 0.04': '<0.1%', 'loss 99.97': '99.9%', 'loss 100': '100%', 'duration 3661': '1 小时 1 分钟', 'duration 0': '0 秒', 'uptime home 3600': '1天', 'dateTime datetime': '2026/12/24 00:00:00', 'dateTime time': '00:00:00', 'dateTime 纽约': '2026/12/23 11:00:00', 'range 同日': '2026/12/24 00:00–01:00', 'range 同年': '2026/12/24 00:00 – 12/25 00:00', 'range 跨年': '2026/12/24 00:00 – 2027/01/23 00:00', 'expiry active remaining': '12天', 'expiry today remaining': '今日到期', 'expiry expired remaining': '已过期', 'expiry permanent date': '永久', 'expiry active date': '2026/12/24', 'money USD': 'US$1,234.50', 'count 7400': '7,400', 'count 161000': '161k', 'count 6960000': '6.96M', iops: '12 iops', 'region country short': '马来', 'region local short': '本地', 'availability 原因': '仅管理员可见', 'error null': '', 'load null': '--' };
  const wrong = Object.entries(WANT).filter(([k, v]) => !(k in F.out) ? k !== 'bytes 1e12 十进制' : sq(F.out[k]) !== sq(v)).map(([k, v]) => `${k}：应该是「${v}」，得到「${F.out[k]}」`); check('格式化结果和类型说明写的一样', !wrong.length, wrong);
  check('迷你曲线：缺一段就断开', /^M[\d.,ML-]+$/.test(F.line) && (F.line.match(/M/g) || []).length === 2 && F.dom === '甲', F.line);
  const im = /^200 image\//; check('国旗、系统图标、壁纸预设都能打开，没有的返回 null', im.test(F.assets.flag) && im.test(F.assets.os) && im.test(F.assets.nodeIcon) && F.assets.walls.every((x) => /^200 (image|video)\//.test(x)) && F.assets.flagNone.every((x) => x === null) && F.assets.osNone === null && F.assets.flagSize.width > 0 && F.assets.osSizeNone.width > 0 && F.assets.branding.length > 0, F.assets);
  const z = F.lazy; check('地图：国家轮廓、2D 和 3D 投影、反投影、飞线、锚点', z.countries > 150 && z.ring > 3 && near(z.center[0], 180, 0.01) && near(z.center[1], 90, 0.01) && z.flat.every((x) => x > 0) && z.globe[2] > 0 && near(z.back[0], 114, 0.01) && near(z.back[1], 22, 0.01) && z.out === null && near(z.arc[2][0], 45, 0.01) && z.arc.length === 5 && near(z.hk[0], 114, 1.5) && near(z.hk[1], 22, 1.5) && z.none === null, z);
  check('图标：能取到 SVG，没有的返回 null', z.icon.startsWith('<svg') && z.iconNone === null, [z.icon, z.iconNone]);

  });
  // 偏好、本机存储、明暗：设了要能读回，刷新后还在，也和官方页面通用
  await part('访客偏好', async () => {
  const P = await p.evaluate((sid) => {
    const n = NodeluxTheme, q = n.preferences, o = {}, S = { homeView: 'list', homeSort: { by: 'cpu', dir: 'desc' }, homeNetwork: 'isp', homeRealtimeSort: true, homeMemory: { value: 'used', detail: 'swap' }, homeGroupSelection: 'multiple', assetDisplay: 'created', nodeNetworkGranularity: 'h', nodeNetworkConnectNulls: false, networkQuality: { view: 'cards', columns: 3, targetIds: null, soloTargetId: null, groupBy: 'target' } };
    for (const [k, v] of Object.entries(S)) { const before = q[k].get(); let heard = 0; const off = q[k].subscribe(() => heard++); q[k].set(v); off(); o[k] = { before, after: q[k].get(), want: v, heard }; }
    q.nodeTab(sid).set('network-quality'); o.nodeTab = { after: q.nodeTab(sid).get(), want: 'network-quality', heard: 2 };
    n.storage.set('盒子', { a: [1, 2] }); o.store = n.storage.get('盒子', null); o.storeNone = n.storage.get('没有', 7); o.key = Object.keys(localStorage).filter((k) => k.includes('盒子')); n.colorMode.set('dark'); o.dark = [n.colorMode.get(), document.documentElement.dataset.colorMode]; return o;
  }, SID);
  await p.reload(); await p.waitForFunction(() => window.__ready);
  const P2 = await p.evaluate((sid) => { const n = NodeluxTheme, o = {}; for (const k of ['homeView', 'homeSort', 'homeNetwork', 'homeRealtimeSort', 'homeMemory', 'homeGroupSelection', 'assetDisplay', 'nodeNetworkGranularity', 'nodeNetworkConnectNulls', 'networkQuality']) o[k] = n.preferences[k].get(); o.nodeTab = n.preferences.nodeTab(sid).get(); o.pinned = n.preferences.pinned.get().length; o.store = n.storage.get('盒子', null); o.dark = [n.colorMode.get(), document.documentElement.dataset.colorMode]; for (const k of ['homeView', 'homeSort', 'homeNetwork', 'homeRealtimeSort', 'homeMemory', 'homeGroupSelection', 'assetDisplay', 'nodeNetworkGranularity', 'nodeNetworkConnectNulls', 'networkQuality', 'pinned']) n.preferences[k].reset(); o.reset = Object.fromEntries(['homeView', 'homeSort', 'homeNetwork', 'homeRealtimeSort', 'homeMemory', 'homeGroupSelection', 'assetDisplay', 'nodeNetworkGranularity', 'nodeNetworkConnectNulls', 'networkQuality'].map((k) => [k, n.preferences[k].get()])); return o; }, SID);
  const pk = Object.keys(P).filter((k) => P[k].want !== undefined), after = (k) => (['homeMemory', 'assetDisplay'].includes(k) ? P[k].before : k === 'networkQuality' ? { ...P[k].before, view: P[k].want.view, groupBy: P[k].want.groupBy } : P[k].want), lost = pk.filter((k) => js(P[k].after) !== js(P[k].want) || js(P2[k]) !== js(after(k)) || P[k].heard < 2); // 类型说明里写明只在当前页面有效的，刷新后回到默认 check(`${pk.length} 项访客偏好：设了就生效，刷新后该保留的都在`, !lost.length, lost.map((k) => [k, P[k], P2[k]]));
  const noReset = Object.keys(P2.reset).filter((k) => js(P2.reset[k]) !== js(P[k].before)); check('偏好能恢复默认，置顶刷新后还在', !noReset.length && P2.pinned === 1, noReset.map((k) => [k, P2.reset[k], P[k].before]));
  check('主题自己的存储：能读回，刷新后还在，键名带主题编号', js(P.store) === '{"a":[1,2]}' && js(P2.store) === '{"a":[1,2]}' && P.storeNone === 7 && P.key.join() === 'ds-theme:probe-theme:盒子', [P.store, P2.store, P.key]);
  check('切到夜间：立刻生效，刷新后还在', P.dark[0].mode === 'dark' && P.dark[1] === 'dark' && P2.dark[0].preference === 'dark' && P2.dark[1] === 'dark', [P.dark, P2.dark]);
  await p.goto(B + '/?nlx_theme=off'); check('官方页面也跟着是夜间', (await p.evaluate(() => document.documentElement.dataset.colorMode || document.documentElement.className)).includes('dark'), await p.evaluate(() => document.documentElement.outerHTML.slice(0, 200)));

  });
  await part('站内跳转', async () => {
  gc2 = await guest(); const p2 = await open(gc2, '跳转'); await p2.goto(B + '/'); await p2.waitForFunction(() => window.__ready); await p2.evaluate(() => { window.__same = 1; });
  key = (await p2.evaluate(() => fetch('/api/service-status').then((x) => x.json()))).data.services[0].public_key;
  const nav = await p2.evaluate(async ([sid, key]) => {
    const R = NodeluxTheme.router, o = { hrefs: [R.href('home'), R.href('node', { sid, tab: 'network-quality' }), R.href('network-quality', { sid, query: { range: '7d' } }), R.href('service-status'), R.href('service-status', { key })], steps: [] }; const at = () => o.steps.push([location.pathname, document.querySelector('#app').textContent, document.title]);
    at(); R.navigate(R.href('node', { sid })); at(); R.navigate(R.href('network-quality')); at(); R.navigate(R.href('service-status', { key })); at(); const back = () => new Promise((ok) => { addEventListener('popstate', () => setTimeout(ok, 100), { once: true }); history.back(); }); await back(); at(); await back(); at(); o.log = window.__log; o.route = R.route.get(); return o;
  }, [SID, key]);
  check('生成的链接都对', nav.hrefs.join(' ') === `/ /stats/${SID}#network-quality /network-quality?range=7d&sid=${SID} /service-status /service-status/services/${key}`, nav.hrefs);
  check('站内跳转和后退：不重新加载，页面、标题都跟着变', nav.steps.map((x) => x[1]).join() === 'home,node,network-quality,service-status,network-quality,node' && (await p2.evaluate(() => window.__same)) === 1 && new Set(nav.steps.map((x) => x[2])).size >= 4, nav.steps);
  check('离开页面时清理函数各跑一次', nav.log.filter((x) => x[0] === 'out').length === 5 && nav.log.filter((x) => x[0] === 'in').length === 6 && nav.log.some((x) => x[1] === 'node' && x[2] && x[2].sid === SID), nav.log); typed('route', nav.route);
  await p2.evaluate(() => { const l = document.createElement('a'); l.href = '/'; l.textContent = '回首页'; l.id = 'go'; document.body.append(l); }); await p2.click('#go'); check('点普通链接也是站内跳转', (await p2.evaluate(() => [window.__same, document.querySelector('#app').textContent])).join() === '1,home', '');
  await Promise.all([p2.waitForURL(/\/login/), p2.evaluate(() => NodeluxTheme.router.navigate('/login'))]); check('主题没接管的页面照常打开', !(await themed(p2)), p2.url());
  await p2.goto(`${B}/stats/${SID}/#terminal`); await p2.waitForURL(/nlx_theme=off/).catch(() => {}); check('节点的终端页仍用官方页面', p2.url().includes('nlx_theme=off'), p2.url());
  noErr('首页和跳转没有报错');

  });
  await part('节点详情', async () => {
  await go(`/stats/${SID}/`);
  const N = await p.evaluate(async ([sid, RANGES, HIST]) => {
    const n = NodeluxTheme, h = n.node(sid), o = { h: {}, t: {}, d: {}, q: {} }, jobs = []; const put = (box, k, store) => jobs.push(res(store).then((v) => { box[k] = v; }));
    for (const k of ['view', 'detail', 'network', 'value', 'traffic', 'ipInfo']) put(o, k, h[k]); put(o, 'streaming', h.streamingUnlock); put(o, 'streamingQuery', h.streamingUnlock.query({ category: 'all' })); put(o, 'targets', h.networkQuality.targets);
    for (const r of HIST) for (const k of ['speed', 'load']) put(o.h, `${r} ${k}`, h.history(r, k)); for (const g of ['hour', 'day', 'month']) put(o.t, g, h.trafficHistory(g)); for (const r of ['7d', '30d', '90d', 'all']) put(o.d, r, h.diskHistory(r)); for (const r of RANGES) put(o.q, r, h.networkQuality.history({ range: r }));
    await Promise.all(jobs); h.traffic.setView('period'); o.after = (await wait(h.traffic, (v) => v.data && v.data.effectiveView === 'period', 4000)).data; o.url = location.href; o.none = await res(n.node('nosuchnode').view); o.fmt = []; const f = n.format; if (o.detail.data) for (const x of o.detail.data.disks) o.fmt.push(f.disk(x)); for (const x of Object.values(o.q)) for (const y of x.data ? x.data.anomalies : []) o.fmt.push(f.networkAnomaly(y)); return o;
  }, [SID, RANGES, HIST]);
  for (const [k, v] of Object.entries({ view: N.view, detail: N.detail, nodeNetwork: N.network, value: N.value, traffic: N.traffic, ipInfo: N.ipInfo, streaming: N.streaming, streamingQuery: N.streamingQuery, targets: N.targets })) typed(k, v);
  for (const [box, key] of [[N.h, 'history'], [N.t, 'trafficHistory'], [N.d, 'diskHistory'], [N.q, 'nodeNq']]) for (const [k, v] of Object.entries(box)) typed(key, v, `${key} ${k}`); typed('formatted', N.fmt, '硬盘、异常的文字');
  const notOk = Object.entries({ ...N.h, ...Object.fromEntries(Object.entries(N.t).map(([k, v]) => ['流量 ' + k, v])), ...Object.fromEntries(Object.entries(N.d).map(([k, v]) => ['硬盘 ' + k, v])), ...Object.fromEntries(Object.entries(N.q).map(([k, v]) => ['网络 ' + k, v])), view: N.view, detail: N.detail, network: N.network, value: N.value, traffic: N.traffic, targets: N.targets }).filter(([, v]) => !okay(v)).map(([k, v]) => [k, v && v.availability, v && v.error]);
  check('节点详情：概况、曲线、流量、硬盘、网络每一样都读得到', !notOk.length, notOk);
  const axis = (d) => d.t.every((x, i) => !i || Math.abs(x - d.t[i - 1] - d.step * 1000) < 1), badAxis = Object.entries({ ...N.h, ...N.d, ...N.q }).filter(([, v]) => v.data && v.data.t.length && !axis(v.data)).map(([k, v]) => [k, v.data.step, v.data.t.slice(0, 4)]); check('曲线的时间间隔处处相等', !badAxis.length, badAxis);
  const len = Object.entries(N.h).filter(([, v]) => v.data && [v.data.cpu, v.data.memory, v.data.swap, v.data.inSpeed, v.data.outSpeed].some((x) => x && x.length !== v.data.t.length)); const h1 = N.h['1h load'].data, sp = N.h['1h speed'].data; check('每条曲线和时间一样长，1 小时里有数据', !len.length && h1.cpu.some((x) => x > 0) && h1.memory.some((x) => x > 0) && h1.memory.every((x) => x === null || x <= 100) && sp.inSpeed.some((x) => x !== null), [len.map(([k]) => k), h1 && h1.cpu.slice(-5)]);
  const hr = N.t.hour.data, dy = N.t.day.data, mo = N.t.month.data; check('流量柱：24 小时、31 天、12 个月，最后一格是当前', hr.buckets.length === 24 && dy.buckets.length === 31 && mo.buckets.length === 12 && [hr, dy, mo].every((x) => x.buckets.at(-1).current === true) && hr.buckets.at(-1).in > 0, [hr.buckets.length, dy.buckets.length, mo.buckets.length, hr.buckets.at(-1)]);
  const dt = N.detail.data; check('详情：硬盘、连接数都有，网卡明细不给访客', dt.disks.length > 0 && dt.connections.tcp > 0 && dt.view.sid === SID && dt.networkDevices.items.length === 0, { disks: dt.disks.length, connections: dt.connections, networkDevices: dt.networkDevices });
  check('剩余价值、流量视图能切换并写进网址', N.value.data.currency === 'CNY' && N.traffic.data.availableViews.length > 0 && (N.traffic.data.availableViews.length < 2 || (N.after && N.after.effectiveView === 'period' && N.url.includes('view=period'))), [N.value, N.traffic.data && N.traffic.data.availableViews, N.after && N.after.effectiveView, N.url]);
  const nq = N.q['1h'].data; check('网络归档：线路名、延迟、成功率', nq.targets.length === 1 && nq.targets[0].target.name === '上海电信' && nq.targets[0].summary.latencyMs !== null && nq.targets[0].summary.successPct === 100 && nq.targets[0].latencyMs.length === nq.t.length, nq.targets.map((x) => [x.target, x.summary]));
  check('不存在的节点：明确说不存在，不给数据', N.none.data === null && N.none.error && N.none.error.code === 'NOT_FOUND', N.none);
  noErr('节点详情页没有报错');

  });
  await part('网络质量', async () => {
  await go('/network-quality');
  const K = await p.evaluate(async ([sid, RANGES, other]) => {
    const q = NodeluxTheme.networkQuality, o = { ranges: q.ranges.get(), board: {}, slots: {}, series: {} }, jobs = [], put = (box, k, s) => jobs.push(res(s).then((v) => { box[k] = v; })); const first = await res(q.board('1h')); const id = first.data && first.data.targets[0] && first.data.targets[0].id;
    for (const r of RANGES) { put(o.board, r, q.board(r)); put(o.slots, r, q.slots(r)); put(o.series, r, q.series(sid, r)); } put(o, 'query', q.query('1h', { search: '', groupBy: 'isp', sort: { by: 'latency', dir: 'asc' }, mode: { kind: 'all' } })); put(o, 'online', q.query('1h', { status: 'online' })); put(o, 'compare', q.compare([sid, other], '1h')); put(o, 'target', q.target(id, '1h')); put(o, 'none', q.target('没有这条', '1h')); await Promise.all(jobs); return o;
  }, [SID, RANGES, list.find((x) => x.sid !== SID).sid]);
  typed('nqRanges', K.ranges); for (const [box, k] of [[K.board, 'board'], [K.slots, 'slots'], [K.series, 'series']]) for (const [r, v] of Object.entries(box)) typed(k, v, `${k} ${r}`); typed('nqQuery', K.query); typed('compare', K.compare); typed('target', K.target);
  const nb = [...Object.entries(K.board), ...Object.entries(K.slots), ...Object.entries(K.series), ['query', K.query], ['compare', K.compare], ['target', K.target]].filter(([, v]) => !okay(v)).map(([k, v]) => [k, v && v.availability, v && v.error]); check('网络质量：看板、回看、曲线、对比、单线路都读得到', !nb.length, nb);
  const bd = K.board['1h'].data, rd = bd.nodes.find((x) => x.sid === SID), tid = bd.targets[0].id; check('看板：线路、节点、读数', bd.targets.length === 1 && bd.targets[0].name === '上海电信' && rd.readings[tid].state === 'measured' && rd.readings[tid].lossPct === 0 && bd.summary.lineCount >= 1, [bd.targets, rd && rd.readings]);
  check('曲线、只看在线、线路排名', K.series['1h'].data.lines.length === 1 && K.series['1h'].data.lines[0].latencyMs.some((x) => x !== null) && K.online.data.nodes.length === 1 && K.target.data.nodes.some((x) => x.sid === SID && x.reading.latencyMs !== null), [K.series['1h'], K.online.data && K.online.data.nodes.length]);
  check('不存在的线路：给出错误，不是一直加载', K.none.phase === 'ready' && K.none.data === null, K.none);
  noErr('网络质量页没有报错');

  });
  await part('服务状态', async () => {
  await go('/service-status');
  const V = await p.evaluate(async (key) => { const s = NodeluxTheme.serviceStatus, f = NodeluxTheme.format, o = { overview: await res(s.overview), detail: {}, fmt: [] }; for (const r of ['24h', '7d', '90d']) o.detail[r] = await res(s.service(key).history(r)); o.none = await res(s.service('没有').history()); if (o.overview.data) { for (const x of ['title', 'message']) o.fmt.push(f.serviceOverall(o.overview.data, x)); for (const v of o.overview.data.services) for (const x of ['label', 'message']) o.fmt.push(f.serviceStatus(v, x)); } const inc = { serviceKey: key, serviceName: '甲', status: 'resolved', kind: 'outage', startedAt: 1798041600, resolvedAt: 1798045200, duration: 3600, brief: false }; o.inc = ['title', 'short', 'message', 'span'].map((x) => f.serviceIncident(inc, x)); return o; }, key);
  typed('serviceOverview', V.overview); for (const [k, v] of Object.entries(V.detail)) typed('serviceDetail', v, `serviceDetail ${k}`); typed('formatted', [...V.fmt, ...V.inc], '服务状态的文字');
  const sv = V.overview.data; check('服务状态：总览、单个服务、三种范围', okay(V.overview) && sv.serviceCount === 1 && sv.services[0].name === '本机网页' && sv.services[0].state === 'operational' && sv.services[0].history.length === 90 && Object.values(V.detail).every(okay) && V.detail['24h'].data.history.length === 24 && V.detail['90d'].data.history.length === 90, [V.overview, Object.values(V.detail).map((x) => [x.availability, x.error, x.data && x.data.history.length])]);
  check('公开状态里没有真实网址', !js(V).includes('18141'), ''); check('故障的 4 种写法', V.inc.map((x) => sq(x.fullText)).slice(0, 3).join('|') === '甲中断1小时0分钟|服务中断1小时0分钟|已自动恢复' && /00:00/.test(V.inc[3].fullText), V.inc.map((x) => x.fullText));
  check('不存在的服务：明确说不存在', V.none.data === null && V.none.error && V.none.error.code === 'NOT_FOUND', V.none); errs.splice(0, errs.length, ...errs.filter((x) => !x.includes(encodeURIComponent('没有')))); noErr('服务状态页没有报错'); // 上一条故意问了不存在的服务
  });
  const left = Object.keys(TYPES).filter((k) => !seen[k]); check(`${Object.values(seen).reduce((x, y) => x + y, 0)} 个返回值逐字段和类型说明核对过`, !left.length, left);

  console.log('== 3 主题有问题时');
  const self = []; const pvp = await ac.newPage(); pvp.on('console', (m) => self.push(m.text())); await api('PUT', '/api/admin/frontend-theme/preview', { id: 'probe-theme' }); await pvp.goto(B + '/'); await pvp.waitForTimeout(3500); check('管理员预览时，控制台提示主题没画导航', self.some((x) => x.includes('主题自检') && x.includes('导航少了')), self.slice(0, 6)); await api('PUT', '/api/admin/frontend-theme/preview', { id: null });
  const BAD = { '一直不就绪': 'await window.NodeluxTheme.init();', '就绪前报错': "throw new Error('写错了');", '语法错误': 'const = 1;', '脚本文件不存在': null };
  let i = 0; for (const [name, js2] of Object.entries(BAD)) {
    const id = `bad-theme-${++i}`; r = await upload(zip(id, { 'manifest.json': manifest(id, ['home']), 'index.html': html(`<script type="module" src="./${js2 === null ? 'nope' : 'app'}.js"></script>`), 'app.js': js2 ?? '' })); const on = await enable(`主题 ${id}`);
    const c = await guest(), v = await c.newPage(); const t0 = Date.now(); await v.goto(B + '/'); await v.waitForURL(/nlx_theme=off/, { timeout: 20000 }).catch(() => {}); const took = (Date.now() - t0) / 1000;
    const good = v.url().includes('nlx_theme=off') && (await themed(v)) === false && (await v.getByText(REAL.name).first().waitFor({ timeout: 10000 }).then(() => true, () => false)); check(`${name}：访客自动看到官方页面（${took.toFixed(1)} 秒）`, on && good && (i === 1 ? took > 9 && took < 16 : took < 6), [r, on, v.url(), took]);
    if (i === 2) { await v.goto(B + '/'); await v.waitForTimeout(1500); check('同一个标签页之后不再反复尝试坏主题', v.url().includes('nlx_theme=off'), v.url()); }
    await c.close();
  }
  await plugins(); await card('主题 bad-theme-4').getByRole('button', { name: '停用', exact: true }).click(); check('停用后有提示', await a.getByText('已停用前台主题').first().waitFor().then(() => true, () => false), ''); await g0.goto(B + '/'); check('停用后访客看到官方页面', (await themed(g0)) === false && !g0.url().includes('nlx_theme'), g0.url());
  await b.close(); console.log(`结果：通过 ${n[0]}，失败 ${n[1]}`);
})().catch((e) => { console.log('  FAIL 没跑完 :: ' + show(e.stack || String(e))); console.log(`结果：通过 ${n[0]}，失败 ${n[1] + 1}`); process.exit(1); });
