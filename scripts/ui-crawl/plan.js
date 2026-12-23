// 列出 ui-crawl 要开的任务：环境变量 MODES（空格分开）、ONLY（只跑某一页；几页放一个任务里用逗号，分成几个任务用空格）
const M = (process.env.MODES || '').split(/\s+/).filter(Boolean), O = process.env.ONLY;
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
console.log(JSON.stringify(out));
