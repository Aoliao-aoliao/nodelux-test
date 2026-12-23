// 把 what 拆成任务，一台机器同时开几个盒子。what 用空格分开：
//   open              每一页在 Chromium、WebKit、Firefox 里各打开一遍：报错、撑破屏幕、和 Chromium 排版差很多的地方，附截图
//   tz                几种时区的浏览器同时看每一页、填日期时间，写出来的必须都是北京时间；tz:webkit、tz:firefox 换浏览器
//   click:webkit  save:firefox  mobile:webkit  front:webkit  func:firefox  data:webkit   逐页点击（写法同 ui-crawl 的 modes），冒号后面是浏览器；
//                     后面还能接 @时区，例如 save:chromium@America/Chicago
//   留空 = open tz func:webkit func:firefox；all = 再加上全部逐页点击
// ONLY 只跑某一页；PER 一台机器同时开几个（默认 4）
const { execFileSync } = require('child_process');
const W = (process.env.WHAT || '').trim() || 'open tz func:webkit func:firefox', O = process.env.ONLY || '';
const ALL = 'open tz tz:webkit tz:firefox func:webkit func:firefox click:webkit click:firefox save:webkit save:firefox mobile:webkit front:webkit front:firefox';
const list = (modes) => JSON.parse(execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: modes, ONLY: O }, encoding: 'utf8' }));
const ADMIN = list('click').map((x) => x.pages), tasks = [];
const task = (name, env, more = {}) => tasks.push({ name: name.replace(/[^\w.@-]+/g, '_').slice(0, 90), env, ...more });
for (const w of (W === 'all' ? ALL : W).split(/\s+/)) {
  const [k, b0] = w.split(':'), [b, tz] = (b0 || '').split('@'), zone = tz ? { TZID: tz, LOCALE: 'en-US' } : {};
  if (k === 'open') {
    const front = ['/,/network-quality,/service-status,/service-status/services/@svc,/theme/orbit,/login', '#status,#ip-info,#network-quality,#mtr-monitor,#terminal,#manual-diagnosis/tcping,#manual-diagnosis/iperf3'.split(',').map((x) => '/stats/@sid/' + x).join(',')];
    const admin = ADMIN.join(',').split(','), n = Math.ceil(admin.length / 4);
    for (const p of O ? [O] : [...front, ...[0, 1, 2, 3].map((i) => admin.slice(i * n, i * n + n).join(','))]) task('open ' + p, { KIND: 'open', PAGES: p }, { weight: 2 });
  } else if (k === 'tz') {
    for (const PART of O ? ['look'] : ['look', 'fill']) task(`tz ${PART} ${b || 'chromium'}`, { KIND: 'tz', PART, BROWSER: b || 'chromium', ONLY: O, DEBUG: O }, { weight: 2 });
  } else if (['click', 'save', 'danger', 'mobile', 'front', 'data', 'func'].includes(k)) {
    for (const j of list(k)) task(`${k} ${b || 'chromium'} ${tz || ''} ${j.view} ${j.as} ${j.pages}`, { ...zone, KIND: ['data', 'func'].includes(j.mode) ? j.mode : 'crawl', MODE: j.mode, VIEW: j.view, AS: j.as, PAGES: j.pages, BROWSER: b || 'chromium', DEBUG: O });
  } else { console.error('不认识：' + w); process.exit(1); }
}
// 分到机器上：每台的总分量不超过 PER
const PER = Number(process.env.PER || 4), boxes = [];
for (const t of tasks) { const w = t.weight || 1; let m = boxes.find((x) => x.os === (t.pw || '') && x.w + w <= PER); if (!m) boxes.push(m = { os: t.pw || '', w: 0, tasks: [] }); m.w += w; m.tasks.push(t); }
console.log(JSON.stringify(boxes.map((m) => ({ name: m.tasks[0].name.slice(0, 60) + (m.tasks.length > 1 ? ` 等 ${m.tasks.length} 项` : ''), pw: m.os, tasks: m.tasks }))));
