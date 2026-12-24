// 列出 ui-crawl 要开的任务：环境变量 MODES（空格分开）、ONLY（只跑某一页；几页放一个任务里用逗号，分成几个任务用空格）
const M = (process.env.MODES || '').split(/\s+/).filter(Boolean), O = process.env.ONLY;
const odd = M.filter((m) => !['click', 'mobile', 'save', 'danger', 'front', 'data', 'func', 'fault', 'fix'].includes(m));
if (odd.length) { console.error('不认识：' + odd.join('、')); process.exit(1); }
const ADMIN = [
  "/admin/dashboard,/admin/autodiscovery",
  "/admin/servers",
  "/admin/servers#active-probes,/admin/servers/add",
  "/admin/servers/@sid",
  "/admin/servers/@sid#connection",
  "/admin/servers/@sid#billing",
  "/admin/servers/@sid#advanced",
  "/admin/groups,/admin/merchants",
  "/admin/monitor#monitor-targets",
  "/admin/monitor#monitor-nodes",
  "/admin/monitor#monitor-settings",
  "/admin/monitor#monitor-observability",
  "/admin/monitor#monitor-route-detection",
  "/admin/notification#tasks",
  "/admin/notification#inbound,/admin/notification#events",
  "/admin/settings#basic,/admin/settings#tab-storage",
  "/admin/settings#tab-database,/admin/settings#tab-maintenance",
  "/admin/security-settings",
  "/admin/access-control,/admin/stats-share-tokens,/admin/change-password",
  "/admin/personalization",
  "/admin/plugins,/admin/scheduled-tasks,/admin/file-management",
  "/admin/log-management,/admin/audit,/admin/analytics,/admin/billing-report,/admin/ssh_scripts"
];
const FRONT = ["/", "/stats/@sid/", "/network-quality,/service-status", "/service-status/services/@svc,/theme/orbit,/login"];
const out = [], add = (mode, pages, view = '', as = '') => pages.forEach((x) => out.push({ mode, pages: x, view, as }));
const some = (O || '').split(/\s+/).filter(Boolean), isAdmin = (x) => x.startsWith('/admin'), admin = O ? some.filter(isAdmin) : ADMIN, front = O ? some.filter((x) => !isAdmin(x)) : FRONT;
for (const m of ['click', 'save', 'danger']) if (M.includes(m)) add(m, admin);
if (M.includes('mobile')) add('click', admin, 'mobile');
if (M.includes('front')) for (const v of ['', 'mobile']) { add('click', front, v, 'guest'); add('click', front.filter((x) => O || !x.includes('/login')).concat(O ? [] : ['/service-status/services/@svc,/theme/orbit']), v, 'admin'); }
if (M.includes('data')) out.push({ mode: 'data', pages: '前台数字', view: '', as: '' });
if (M.includes('func')) for (const v of ['', 'mobile']) out.push({ mode: 'func', pages: '前台功能', view: v, as: '' });
// fault：故障检查（fault.js），每组自己开几个窗口；view 填 read 的那组只看打开页面时读不到数据
const FAULT = [
  "/admin/servers,/admin/servers#active-probes",
  "/admin/servers/@sid,/admin/servers/@sid#connection,/admin/servers/@sid#billing,/admin/servers/@sid#advanced",
  "/admin/monitor#monitor-targets,/admin/monitor#monitor-nodes",
  "/admin/monitor#monitor-settings,/admin/monitor#monitor-observability,/admin/monitor#monitor-route-detection",
  "/admin/notification#tasks,/admin/notification#events",
  "/admin/settings#basic,/admin/settings#tab-storage,/admin/settings#tab-database,/admin/settings#tab-maintenance",
  "/admin/access-control,/admin/change-password,/admin/personalization,/admin/plugins,/admin/scheduled-tasks",
  "/admin/dashboard,/admin/autodiscovery,/admin/groups,/admin/merchants,/admin/log-management,/admin/audit,/admin/analytics,/admin/billing-report,/admin/ssh_scripts",
  "home", "stat", // 前台：首页等 / 节点详情，起点写在 fault-front.js
  "/admin/security-settings,/admin/servers/add",
  "/admin/notification#inbound,/admin/stats-share-tokens,/admin/file-management",
  "admin1", "admin2", "admin3", "admin4", "admin5", "admin6", // 后台要先点好几下才看得到的，起点写在 fault-admin.js
  "admin7", "admin8", "admin9", "admin10", "tell" // 要先绑定、先有数据才出现的，写在 fault-more.js；照着步骤走的几条写在 fault-tell.js
];
if (M.includes('fault')) { add('fault', O ? some.map((x) => FAULT[x.match(/^g(\d+)$/)?.[1] - 1] || x) : FAULT); if (!O) { const all = FAULT.filter((x) => x[0] === '/').concat('/,/network-quality,/service-status', ['', '#ip-info', '#network-quality', '#mtr-monitor', '#terminal', '#manual-diagnosis/tcping'].map((x) => '/stats/@sid/' + x)).join(',').split(','); add('fault', [0, 1, 2].map((n) => all.filter((x, i) => i % 3 === n).join(',')), 'read'); } } // ONLY 写 g3 就是第 3 组
// fix：fix/ 目录里每个文件一组，各用一个新面板；ONLY 填文件名的开头只跑那几组
if (M.includes('fix')) for (const f of require('fs').readdirSync(__dirname + '/fix').filter((x) => x.endsWith('.js') && x !== 'lib.js').sort()) if (!O || f.startsWith(O)) out.push({ mode: 'fix', pages: f.slice(0, -3), view: '', as: '' });
if (!out.length) { console.error(`一个任务都没排出来，看看 MODES「${process.env.MODES || ''}」和 ONLY「${O || ''}」写得对不对（只跑某一页写成 /admin/settings#basic）`); process.exit(1); }
console.log(JSON.stringify(out));
