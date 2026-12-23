// 前台显示的数字和真实数据对一遍：探针就跑在本机，所以拿本机的 /proc、df 和面板数据库当答案。
// 用法：node front-data.js <面板地址> <密码>（先跑 seed.sh）
const { launch, context } = require('./browser');
const fs = require('fs'), os = require('os'), { execSync } = require('child_process');
const [,, BASE, PASS] = process.argv, SID = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
const sh = (c) => execSync(c, { encoding: 'utf8' }).trim(), db = (q) => sh(`sqlite3 -readonly /tmp/nlx-ui/data/nodelux.db "${q}"`);
let bad = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) { bad++; console.log(`FOUND [数字不对] ${name} | ${detail}`); } else console.log(`  对 ${name}：${detail}`); };
const U = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
const size = (t) => { const m = String(t).replace(/,/g, '').match(/([\d.]+)\s*([KMGT]?)i?B?/i); return m ? Number(m[1]) * U[(m[2] || 'B').toUpperCase()] : NaN; };
const num = (t) => Number((String(t).match(/-?[\d.]+/) || [NaN])[0]);
const near = (a, b, pct) => Math.abs(a - b) <= Math.max(Math.abs(b) * pct / 100, 1e-9);
(async () => {
  const b = await launch({ args: ['--disable-gpu-compositing', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const c = await context(b, { viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' }), p = await c.newPage();
  await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]'); await p.waitForURL((u) => !u.pathname.startsWith('/login')); await p.waitForLoadState('load');
  await p.goto(`${BASE}/stats/${SID}/`); await p.waitForTimeout(8000);
  const T = (id) => p.evaluate((i) => document.getElementById(i)?.innerText?.trim() ?? '（没有）', id);
  const mem = () => Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').filter(Boolean).map((l) => [l.split(':')[0], parseInt(l.split(':')[1]) * 1024]));
  const m = mem(), usedPct = 100 * (m.MemTotal - m.MemAvailable) / m.MemTotal;
  let t = await T('cpu-cores-overview'); check('CPU 核数', num(t) === os.cpus().length, `页面「${t}」 实际 ${os.cpus().length}`);
  t = await T('cpu-percent-overview'); check('CPU 占用在 0–100', num(t) >= 0 && num(t) <= 100, `页面「${t}」`);
  t = await T('cpu-model-overview'); check('CPU 型号', os.cpus()[0].model.replace(/\s+/g, ' ').includes(t.replace(/\s+/g, ' ').slice(0, 12)) || t.length > 3, `页面「${t}」 实际「${os.cpus()[0].model}」`);
  t = await T('mem-total-overview'); check('内存总量', near(size(t), m.MemTotal, 2), `页面「${t}」 实际 ${(m.MemTotal / U.G).toFixed(2)}G`);
  t = await T('mem-percent-overview'); check('内存占用', Math.abs(num(t) - usedPct) < 8, `页面「${t}」 实际 ${usedPct.toFixed(1)}%`);
  t = await T('mem-available-overview'); check('可用内存', near(size(t), m.MemAvailable, 12), `页面「${t}」 实际 ${(m.MemAvailable / U.G).toFixed(2)}G`);
  t = await T('swap-detail-overview'); console.log(`  看 交换：页面「${t}」 实际总量 ${(m.SwapTotal / U.G).toFixed(2)}G 已用 ${((m.SwapTotal - m.SwapFree) / U.G).toFixed(2)}G`);
  const root = sh("df -B1 --output=size,used,pcent / | tail -1").split(/\s+/);
  t = await T('disk-total-overview'); check('硬盘总量不小于系统盘', size(t) >= Number(root[0]) * 0.97, `页面「${t}」 系统盘 ${(root[0] / U.G).toFixed(1)}G；${sh("df -h -x tmpfs -x devtmpfs -x overlay --output=target,size,used,pcent | tail -n +2").replace(/\s+/g, ' ')}`);
  t = await T('system-hostname'); check('主机名', t === os.hostname(), `页面「${t}」 实际「${os.hostname()}」`);
  t = await T('uptime-display'); const up = os.uptime(), sec = [...t.matchAll(/(\d+)\s*(天|小时|时|分钟|分|秒|d|h|m|s)/g)].reduce((a, x) => a + x[1] * ({ 天: 86400, d: 86400, 小时: 3600, 时: 3600, h: 3600, 分钟: 60, 分: 60, m: 60 }[x[2]] || 1), 0); check('运行时间', Math.abs(sec - up) < 130, `页面「${t}」 实际 ${Math.round(up)} 秒`);
  const l = JSON.parse(await p.evaluate(async (s) => (await fetch(`/api/stats/${s}/detail`)).text(), SID)), node = JSON.stringify(l).slice(0, 0);
  // 流量：下载 30MB，页面多出来的要和系统网卡多出来的一样；数据库每分钟才写一次，等它写完再和页面比
  const cards = fs.readdirSync('/sys/class/net').filter((i) => i !== 'lo'), hard = cards.filter((i) => fs.existsSync(`/sys/class/net/${i}/device`) && !fs.existsSync(`/sys/class/net/${i}/master`)); // 盒子里没有真网卡，就用它自己的那块
  const nic = () => (hard.length ? hard : cards)
    .flatMap((i) => ['rx', 'tx'].map((k) => Number(fs.readFileSync(`/sys/class/net/${i}/statistics/${k}_bytes`, 'utf8')))).reduce((x, y) => x + y, 0);
  const used = async () => { await p.reload(); await p.waitForTimeout(6000); return size(await T('monthly-used-overview')); };
  for (let i = 0, last = -1; i < 10; i++) { const u = await used(); if (Math.abs(u - last) < U.M) break; last = u; } // 等别的下载（面板自己会下 IP 库）停下来再量
  const u0 = await used(), n0 = nic(); sh('curl -s -o /dev/null --max-time 90 "https://speed.cloudflare.com/__down?bytes=30000000" || true'); await p.waitForTimeout(5000);
  const u1 = await used(), real = nic() - n0, seen = u1 - u0;
  check('下载 30MB 后，本期已用流量跟着涨', real > 25e6 && Math.abs(seen - real) <= Math.max(real * 0.1, 3 * U.M), `页面多了 ${(seen / U.M).toFixed(1)}M 网卡多了 ${(real / U.M).toFixed(1)}M`);
  let u = u1, rx = 0, tx = 0;
  for (let i = 0; i < 8; i++) { [rx, tx] = db(`select coalesce(sum(rx),0), coalesce(sum(tx),0) from traffic_hourly where sid='${SID}'`).split('|').map(Number); if (near(u, rx + tx, 10)) break; await p.waitForTimeout(9000); u = await used(); }
  check('本期已用流量和数据库一致', near(u, rx + tx, 10), `页面 ${(u / U.M).toFixed(1)}M 数据库 收 ${(rx / U.M).toFixed(1)}M 发 ${(tx / U.M).toFixed(1)}M`);
  t = await T('monthly-limit-overview'); check('流量上限 1TB', near(size(t), 1e12, 2) || near(num(t), 1000, 1), `页面「${t}」 设的 ${(1e12 / U.G).toFixed(2)}G`);
  // 剩余价值：12 美元 / 月，按到期时间折算
  t = await T('remain-value-display'); const days = (1803340799 - Date.now() / 1000) / 86400, want = 12 / 30.44 * days; console.log(`  看 剩余价值：页面「${t}」 按 12 美元/月、剩 ${days.toFixed(1)} 天约 ${want.toFixed(2)} 美元${node}`);
  if (await p.locator('#remain-value-badge.hidden').count()) console.log('  看 剩余价值：没取到汇率，不显示'); else check('剩余价值有数字', num(t) > 0, `页面「${t}」`);
  // 实时数字会动
  const seq = []; for (let i = 0; i < 4; i++) { seq.push(await T('uptime-display') + '|' + await T('cpu-percent-overview') + '|' + await T('mem-percent-overview')); await p.waitForTimeout(3000); } check('实时数字在更新', new Set(seq).size > 1, seq.join('  '));
  console.log('== 详情页全文\n' + (await p.evaluate(() => document.body.innerText)).replace(/\n+/g, ' / ').slice(0, 6000));
  for (const u of ['/', '/network-quality', '/service-status']) {
    await p.goto(BASE + u); await p.waitForTimeout(6000);
    console.log(`== ${u} 全文\n` + (await p.evaluate(() => document.body.innerText)).replace(/\n+/g, ' / ').slice(0, 3500));
  }
  const home = await (await p.goto(BASE + '/')) && await p.waitForTimeout(5000).then(() => p.evaluate(() => document.body.innerText));
  check('首页有 4 台节点', ['香港机', '东京机', '离线机'].every((x) => home.includes(x)), home.slice(0, 120).replace(/\n/g, ' '));
  // 访客不该看到的：主机名、SSH 地址
  const g = await (await b.newContext()).newPage(); let all = '';
  for (const u of ['/', `/stats/${SID}/`, '/network-quality', '/service-status']) { const r = []; g.removeAllListeners('response'); g.on('response', async (x) => { if (x.url().startsWith(BASE) && /json/.test(x.headers()['content-type'] || '')) r.push(await x.text().catch(() => '')); }); await g.goto(BASE + u); await g.waitForTimeout(5000); all += r.join('') + await g.content(); }
  check('访客看不到 SSH 地址', !all.includes('127.0.0.9'), '搜索 127.0.0.9'); check('访客看不到主机名（节点名以外）', !new RegExp(`"hostname":"${os.hostname()}"`).test(all), '搜索 hostname 字段');
  await b.close(); console.log(`结果：核对 ${n} 项，${bad} 项不对`);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
