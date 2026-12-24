// 把 what 拆成任务，一台机器同时开几个盒子。what 用空格分开：
//   open              每一页在 Chromium、WebKit、Firefox 里各打开一遍：报错、撑破屏幕、和 Chromium 排版差很多的地方，附截图
//   tz                几种时区的浏览器同时看每一页、填日期时间，写出来的必须都是北京时间；tz:webkit、tz:firefox 换浏览器；
//                     look、fill 是其中的一半（只看、只填），写法一样
//   click:webkit  save:firefox  mobile:webkit  front:webkit  func:firefox  data:webkit   逐页点击（写法同 ui-crawl 的 modes），冒号后面是浏览器；
//                     后面还能接 @时区，例如 save:chromium@America/Chicago；再接 = 只跑挑出来的几组页面，组之间用分号：save:webkit=/admin/servers;/admin/groups,/admin/merchants
//                     func 后面的 = 是只跑哪几步、跑几遍：func:webkit=TCPing*20
//   fixes             修过的毛病逐个再试一遍，三种浏览器；同样的步骤在修之前的面板上也跑一次做对照
//   feat              拖动排序、复制、上传下载、前进后退、断线重连等，三种浏览器各做一遍；feat:webkit 只跑一种
//   notch             模拟 iPhone 的刘海和底部横条，看每一页有没有东西被挡住
//   glass             开着毛玻璃时，弹窗后面的内容有没有糊住（在虚拟屏幕上开真窗口截图）
//   docs              使用文档和官网每一页：报错、撑出屏幕、站内点过去文字一不一样、标签页、搜索、复制，三种浏览器
//   old               旧版浏览器打开关键页面：能用的不报错，太旧的要看到「请升级」；old:1.32.3-focal 只跑一种（Playwright 镜像的版本）
//   crash:1.32.3-focal  旧版浏览器一打开就崩溃时，逐样去掉网页里的写法，找是哪一样引起的
//   safari            四台 mac：真 Safari、iPhone 模拟器里的 Safari（小屏、有刘海的大屏）、mac 版 WebKit；safari:ios 只跑一种（写法见 mac.sh、ios.sh）；
//                     safari:ios-16.4 用旧系统的 iPhone 模拟器打开每一页，看崩不崩溃；后面接 @ 换一种机器：safari:ios@macos-15-intel
//   留空 = 发版前那一套：open tz feat fixes notch glass docs old safari func:webkit func:firefox；all = 再加上全部逐页点击
// ONLY 只跑某一页；PER 一台机器同时开几个（默认 4）
const { execFileSync } = require('child_process');
const BASE = 'open tz feat fixes notch glass docs old safari func:webkit func:firefox', W = (process.env.WHAT || '').trim() || BASE, O = process.env.ONLY || '';
const ALL = BASE + ' tz:webkit tz:firefox click:webkit click:firefox save:webkit save:firefox mobile:webkit front:webkit front:firefox';
const list = (modes, only = O) => JSON.parse(execFileSync(process.execPath, [__dirname + '/../../ui-crawl/plan.js'], { env: { ...process.env, MODES: modes, ONLY: only }, encoding: 'utf8' }));
const ADMIN = list('click', '').map((x) => x.pages), tasks = [], macs = [];
const task = (name, env, more = {}) => tasks.push({ name: name.replace(/[^\w.@-]+/g, '_').slice(0, 90), env, ...more });
for (const w0 of (W === 'all' ? ALL : W).split(/\s+/)) {
  const [w, some] = w0.split('='), [k, b0] = w.split(':'), [b, tz] = (b0 || '').split('@'), zone = tz ? { TZID: tz, LOCALE: 'en-US' } : {};
  if (k === 'open') {
    const front = ['/,/network-quality,/service-status,/service-status/services/@svc,/theme/orbit,/login', '#status,#ip-info,#network-quality,#mtr-monitor,#terminal,#manual-diagnosis/tcping,#manual-diagnosis/iperf3'.split(',').map((x) => '/stats/@sid/' + x).join(',')];
    const admin = ADMIN.join(',').split(','), n = Math.ceil(admin.length / 4);
    for (const p of O ? [O] : [...front, ...[0, 1, 2, 3].map((i) => admin.slice(i * n, i * n + n).join(','))]) task('open ' + p, { KIND: 'open', PAGES: p }, { weight: 2 });
  } else if (['tz', 'look', 'fill'].includes(k)) {
    for (const [PART, SHARD] of O ? [[k === 'fill' ? 'fill' : 'look', '']] : [['look', '1/3'], ['look', '2/3'], ['look', '3/3'], ['fill', '']].filter(([x]) => k === 'tz' || k === x)) task(`tz ${PART} ${b || 'chromium'} ${SHARD.replace('/', '-')}`, { KIND: 'tz', PART, SHARD, BROWSER: b || 'chromium', ONLY: O, DEBUG: O }, { weight: 4 });
  } else if (k === 'feat') {
    for (const n of b ? [b] : ['chromium', 'webkit', 'firefox']) for (const VIEW of ['', 'mobile']) task(`feat ${n} ${VIEW}`, { KIND: 'feat', BROWSER: n, VIEW, ONLY: O }, { weight: 2 });
  } else if (k === 'notch') {
    task('notch', { KIND: 'notch', ONLY: O }, { weight: 2 });
  } else if (k === 'glass') {
    task('glass', { KIND: 'glass' });
  } else if (k === 'docs') {
    task('docs', { KIND: 'docs', ONLY: O }, { weight: 4 });
  } else if (k === 'old') {
    for (const pw of b ? [b] : ['1.12.3-focal', '1.14.1-focal', '1.16.3-focal', '1.25.2-focal', '1.32.3-focal', '1.37.1-focal', '1.40.1-focal']) task('old ' + pw, { KIND: 'old' }, { pw });
  } else if (k === 'fixes') {
    for (const n of b ? [b] : ['chromium', 'webkit', 'firefox']) for (const OLD of ['', '1']) task(`fixes ${n} ${OLD && 'before'}`, { KIND: 'fixes', BROWSER: n, OLD, ONLY: O });
  } else if (k === 'crash') {
    task('crash ' + b, { KIND: 'crash' }, { pw: b });
  } else if (k === 'safari') {
    macs.push(...(b ? [b] : ['safari', 'ios', 'ios-big', 'kit']).map((kind) => ({ kind, os: tz || (kind.startsWith('ios') ? 'macos-26-intel' : 'macos-latest') }))); // 模拟器要 4 核 14 GB 的 Intel 机器，3 核 7 GB 的那种会卡死
  } else if (['click', 'save', 'danger', 'mobile', 'front', 'data', 'func'].includes(k)) {
    for (const j of list(k, k === 'func' ? '' : some ? some.replace(/;/g, ' ') : O)) task(`${k} ${b || 'chromium'} ${tz || ''} ${j.view} ${j.as} ${j.pages}`, { ...zone, ...(k === 'func' ? { STEP: some || '' } : {}), KIND: ['data', 'func'].includes(j.mode) ? j.mode : 'crawl', MODE: j.mode, VIEW: j.view, AS: j.as, PAGES: j.pages, BROWSER: b || 'chromium', DEBUG: O });
  } else { console.error('不认识：' + w0); process.exit(1); }
}
// 分到机器上：每台的总分量不超过 PER
const PER = Number(process.env.PER || 4), boxes = [];
for (const t of tasks) { const w = t.weight || 1; let m = boxes.find((x) => x.os === (t.pw || '') && x.w + w <= PER); if (!m) boxes.push(m = { os: t.pw || '', w: 0, tasks: [] }); m.w += w; m.tasks.push(t); }
console.log('macs=' + JSON.stringify(macs)); console.log('boxes=' + JSON.stringify(boxes.map((m) => ({ name: m.tasks[0].name.slice(0, 60) + (m.tasks.length > 1 ? ` 等 ${m.tasks.length} 项` : ''), pw: m.os, tasks: m.tasks }))));
