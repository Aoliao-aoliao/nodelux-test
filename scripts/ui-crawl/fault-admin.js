// 故障检查（fault.js）里后台那几组的起点：要先点好几下才看得到的删除、批量、恢复、两步验证等操作，逐页点不一定来得及点到，这里直接列出来。
// 每一项的写法和 fault-front.js 一样，多几种：{ ready } 等某个按钮变成能点的（例如要先统计完才能删）；{ file } 选一个文件；pass 这些请求照常放行，只让后面一步失败；guest 在没登录的窗口里点
const re = (r) => ({ re: r }), css = (c) => ({ css: c }), wait = (r) => ({ wait: r }), ready = (r) => ({ ready: r }), set = (sel, to) => ({ set: sel, to });
const S = '/admin/servers', N = '/admin/servers/@sid', M = '/admin/monitor#monitor-targets', V = '/admin/monitor#monitor-nodes', Q = '/admin/monitor#monitor-settings', B = '/admin/settings#tab-storage', X = '/admin/security-settings', T = '/admin/notification#tasks';
const PICK = [re(/^批量操作$/), re(/^选择 香港机$/), re(/^选择 东京机$/)];
const MATRIX = [re(/^流媒体解锁矩阵$/)], TWO = [re(/^批量把服务器设为监控目标$/), re(/^批量选择$/), re(/^全选本页$/)], CHECK = css('main input[type=checkbox]'), ROUTES = [re(/^路由覆盖明细$/)];
const PASS = 'Test-Pass-123', WORD = 'Visit-Word-1';
// 按密钥算出现在的 6 位动态码
const totp = (secret) => {
  const bits = [...secret.replace(/=+$/, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''), t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = require('crypto').createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(t).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { totp,
  // 同一个操作反复点很多次：查「偶尔一次没有提示」是界面漏了，还是那次请求没有回来。不在默认要跑的里面，用 ONLY=admin0 跑
  admin0: [
    { u: '/admin/settings#basic', path: [], only: /^调试模式$/, times: 24 },
    { u: '/admin/autodiscovery', path: [], only: /^批准$/, times: 24 },
    { u: '/admin/autodiscovery', path: [], only: /^复制$/, times: 24 },
  ],
  // 服务器
  admin1: [
    { u: S, path: PICK, only: /^批量(标签|升级|启用|停用|删除)/, depth: 1 },
    { u: S, path: [...PICK, re(/^批量改组/)], depth: 0 },
    { u: S, path: [re(/^修改 香港机 所属分组$/)], only: /^(SSH 部署|SSH 卸载|管理标签|重置通信密钥)/, depth: 1 },
    { u: S, path: [re(/^修改 香港机 所属分组$/), re(/^删除节点$/), ready(/^删除节点$/)], only: /^删除节点$/ },
    { u: S, path: [re(/^调序$/)], only: /^(上移|下移) (香港机|东京机)$/ },
    { u: S, path: [re(/^维护$/), re(/^清理遗留数据$/), re(/^同时清理/), ready(/^清理遗留数据$/)], only: /^清理遗留数据$/ },
    { u: S + '#active-probes', path: [re(/^转被动$/)], depth: 1 },
    { u: S + '/add', path: [re(/^手动 \/ SSH 配置$/)], depth: 0 },
    { u: N, path: [], only: /^(清除已保存认证|信任新指纹|测试 SSH 连接|显示密码)$/, depth: 1 },
    { u: N + '#connection', path: [], only: /^(显示 Server ID|显示通信密钥|轮换|复制安装命令)$/, depth: 1 },
    { u: N + '#connection', path: [re(/^被动模式/)], only: /保存|再试一次|不再提示/, depth: 1 },
    { u: N + '#advanced', path: [], only: /关闭|开启仅记录模式|卸载/, depth: 1 },
  ],
  // 监控
  admin2: [
    { u: M, path: [re(/^更多操作 · 上海电信$/), re(/^删除$/)], depth: 0 },
    { u: M, path: [re(/^更多操作 · 本机网页$/), re(/^删除$/)], depth: 0 },
    { u: M, path: [re(/^编辑$/)], depth: 0 },
    { u: M, path: [re(/^删除方案 测试路由$/)], depth: 0 },
    { u: M, path: [re(/^TCP 端口 \d+$/), re(/^编辑$/)], depth: 0 },
    { u: M, path: [re(/^HTTP 服务 \d+$/), re(/^编辑$/)], depth: 0 },
    { u: M, path: [re(/^新建监控$/), re(/^HTTP 服务$/)], depth: 0 },
    { u: M, path: [re(/^平铺目标$/), re(/^调整顺序$/)], only: /^(上移|下移)/ },
    { u: M, path: [re(/^平铺目标$/), CHECK], only: /^(批量|删除|绑定|解绑)/, depth: 1 },
    { u: M, path: [re(/^平铺目标$/), re(/^节点$/)], only: /离线$/ },
    { u: V, path: [re(/^批量把服务器设为监控目标$/), re(/^设为目标$/)], depth: 0 },
    { u: V, path: [re(/^批量把服务器设为监控目标$/), re(/^配置目标$/)], depth: 1 },
    { u: V, path: [...TWO, re(/^批量添加为目标/)], depth: 0 },
    { u: V, path: MATRIX, only: /^(全量检测|全部开启|全部关闭|检测)$/, depth: 1 },
    { u: V, path: [...MATRIX, re(/^配置$/)], depth: 0 },
    { u: V, path: [...MATRIX, CHECK], only: /^(批量检测|批量配置|开启自动检测|关闭自动检测|加入黑名单)$/, depth: 1 },
    { u: V, path: [...ROUTES, re(/^管理计划$/)], depth: 1 },
    { u: V, path: [...ROUTES, re(/^管理计划$/), re(/^新增独立计划$/), set('#mon-mtr-target', '127.0.0.3')], only: /^保存计划$/ },
    { u: V, path: [...ROUTES, re(/^立即检测$/), set('#mon-diag-host', '127.0.0.1')], only: /^开始立即检测$/ },
    { u: V, path: [...ROUTES, CHECK], only: /批量|加入|停用|启用|清理/, depth: 1 },
    { u: Q, path: [re(/^单台锁定$/), re(/^调整锁定$/)], only: /^(上海电信|CN2 GIA)$/ },
    { u: Q, path: [], only: /清除|恢复/, depth: 1 },
    { u: Q, path: [re(/^编辑$/)], depth: 0 },
    { u: Q, path: [], only: /^(回程线路多探针自动择优|在首页公开导航显示状态页入口|上海电信)$/, depth: 0 },
  ],
  // 通知、备份与恢复、计划任务、插件、文件
  admin3: [
    { u: T, path: [re(/^更多操作 CPU 测试$/)], depth: 1 },
    { u: T, path: [re(/^更多操作 CPU 测试$/), re(/^删除/)], depth: 0 },
    { u: T, path: [re(/^编辑$/)], depth: 0 },
    { u: T, path: [re(/^管理$/)], depth: 1 },
    { u: B, path: [re(/^备份管理/), re(/^恢复$/)], depth: 1 },
    { u: B, path: [re(/^备份管理/)], only: /^仅保留最近/, depth: 1 },
    { u: B, path: [re(/^备份管理/)], only: /^(下载|压缩备份)$/, pass: /export-preflight$/ },
    { u: '/admin/settings#tab-database', path: [], only: /^恢复$/, pass: /upload\/init$/ },
    { u: '/admin/settings#basic', path: [re(/^运行版本/), re(/^开发版/)], only: /^切换到开发版$/, depth: 1 },
    { u: '/admin/scheduled-tasks', path: [re(/^脚本任务 更多操作$/)], depth: 1 },
    { u: '/admin/scheduled-tasks', path: [re(/^新建任务/)], depth: 0 },
    { u: '/admin/plugins', path: [re(/^安装$/)], depth: 1 },
    { u: '/admin/plugins', path: [re(/^详情$/)], depth: 1 },
    { u: '/admin/plugins', path: [re(/^详情$/), re(/^运行状态与数据/)], only: /清空数据|卸载/, depth: 1 },
    { u: '/admin/plugins', path: [re(/^已安装/)], only: /zip|开发|文件夹|扫描|重新加载/, depth: 1 },
    { u: '/admin/file-management', path: [re(/^上传素材$/), { file: '[role=dialog] input[type=file]' }], only: /^上传素材$/ },
    { u: '/admin/stats-share-tokens', path: [re(/^创建分享链接$/), re(/^选择节点$/), re(/香港机/)], only: /^生成分享链接$/ },
    { u: '/admin/access-control', path: [re(/^口令模式/)], only: /撤销|清除|删除|创建/, depth: 1 },
  ],
  // 安全设置里的登录地址、令牌
  admin4: [
    { u: X, path: [re(/^登录入口/)], depth: 1 },
    { u: X, path: [re(/^远程 MCP/)], depth: 1 },
    { u: X, path: [re(/^远程 MCP/), set('[aria-label="MCP Token 名称"]', '测试')], only: /^生成 Token$/ },
    { u: X, path: [re(/^外部脚本白名单/)], depth: 0 },
    { u: X, path: [re(/^GitHub 登录与密码登录/)], depth: 1 },
  ],
  // 开了两步验证以后：关闭、换备用码；没登录的窗口里：输口令看站点、登录时输动态码
  admin5: [
    { u: X, path: [], only: /^(动态码 App 开关|仅新设备|每次登录|动态码 App|重新生成|全部清除)$/, depth: 1 },
    { u: '/', path: [], depth: 0, guest: true },
    { u: '/login', path: [set('input[type=password]', PASS), re(/^登录$/), wait(/动态码/)], depth: 0, guest: true },
  ],
  // 账单、分组、商家、自动发现、控制台
  admin6: [
    { u: N + '#billing', path: [re(/^记一笔调整$/), set('#srv-adj-amount', '5')], only: /^添加调整$/ },
    { u: N + '#billing', path: [re(/^重置当期基线$/)], depth: 0 },
    { u: N + '#billing', path: [], only: /清除校准|撤销/, depth: 1 },
    { u: '/admin/billing-report', path: [re(/^续费 /)], depth: 0 },
    { u: '/admin/billing-report', path: [re(/^全部清除$/)], depth: 0 },
    { u: '/admin/groups', path: [re(/^欧洲 更多操作$/)], depth: 0 },
    { u: '/admin/groups', path: [], only: /^$/ },
    { u: '/admin/merchants', path: [re(/^AFF Tag 设置$/)], depth: 0 },
    { u: '/admin/autodiscovery', path: [], only: /^(拒绝|全部拒绝)$/, lazy: 9000 },
    { u: '/admin/autodiscovery', path: [re(/^全选当前页$/)], only: /^(批准所选|拒绝所选)$/, lazy: 9000 },
    { u: '/admin/autodiscovery', path: [re(/^全部批准/)], depth: 0 },
    { u: '/admin/autodiscovery', path: [re(/^已发现/)], only: /删除|清理|移除/, depth: 1, lazy: 9000 },
    { u: '/admin/dashboard', path: [re(/^疑似闲置/), re(/^已忽略/)], depth: 0 },
  ],
  // 先造一些能删、能改的东西
  async setup(api, sid, group) {
    if (group === 'admin1') await api('POST', `/admin/servers/${sid}/edit`, { data: { ssh: { host: '127.0.0.1', port: 22, username: 'root', password: 'x' } } });
    if (group === 'admin2') {
      await api('POST', '/api/admin/monitor/targets', { name: '广东联通', host: '127.0.0.2', port: 18141, test_type: 'tcping', address_family: 'auto', mode: 'all', auto_assign: 'all', node_ids: [], isp: 'unicom', description: '' });
      await api('POST', '/api/admin/streaming-unlock/plans', { ids: [sid], plan: { groups: ['ai'], enabled: true, cronExpr: '0 3 * * *' } });
      await api('POST', `/api/admin/v1/servers/${sid}/mtr/schedules`, { targetHost: '127.0.0.2', addressFamily: 'auto', intervalType: 'daily', mtrCount: 3 });
      await api('PUT', `/api/admin/servers/${sid}/isp-targets`, { targets: {} });
    }
    if (group === 'admin3') { await api('PUT', '/api/admin/packages/dev-mode', { enabled: true }); for (let i = 0; i < 8; i++) { await api('POST', '/api/admin/database-backups', {}); await sleep(2500); } }
    if (group === 'admin4') {
      await api('PUT', '/api/admin/v1/mcp/settings', { enabled: true }); await api('POST', '/api/admin/v1/mcp/tokens', { name: '另一个客户端' });
      require('http').createServer((q, r) => { q.resume(); r.setHeader('Content-Type', 'application/json'); r.end('{"ok":true,"result":{"message_id":1}}'); }).listen(18096, '127.0.0.1').unref(); // 假的 Telegram：新的登录地址要先发得出去才会生效
      await api('POST', '/api/admin/v1/notification/telegram/config', { enabled: true, token: '123456:TEST', chatIds: ['10001'], webhook: false, baseApiUrl: 'http://127.0.0.1:18096' });
      await api('POST', '/admin/login-path/config', { allowRandomize: true });
    }
    if (group === 'admin5') {
      const g = await api('POST', '/api/admin/2fa/generate', {}); await api('POST', '/api/admin/2fa/enable', { secret: g.secret, token: totp(g.secret), backupCodes: g.backupCodes });
      await api('POST', '/api/admin/v1/access-control/passphrase', { passphrase: WORD, enable: true });
    }
    if (group === 'admin6') for (const name of ['欧洲', '美洲']) await api('POST', '/admin/groups/add', { name });
  },
  // 每次重新登录前清掉「尝试次数过多」的计数：输对一次站点口令就清零
  async guest(api) { await api('POST', '/api/site-access/validate-passphrase', { passphrase: WORD }); },
};
