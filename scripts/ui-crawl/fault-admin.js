// 故障检查（fault.js）里后台那几组的起点：要先点好几下才看得到的删除、批量、恢复、两步验证等操作，逐页点不一定来得及点到，这里直接列出来。
// 每一项的写法和 fault-front.js 一样，多一种 { ready } ：等某个按钮变成能点的（例如要先统计完才能删）
const re = (r) => ({ re: r }), css = (c) => ({ css: c }), wait = (r) => ({ wait: r }), ready = (r) => ({ ready: r });
const S = '/admin/servers', N = '/admin/servers/@sid', M = '/admin/monitor#monitor-targets', V = '/admin/monitor#monitor-nodes', B = '/admin/settings#tab-storage', X = '/admin/security-settings';
const PICK = [re(/^批量操作$/), re(/^选择 香港机$/), re(/^选择 东京机$/)];
const MATRIX = [re(/^流媒体解锁矩阵$/)], TWO = [re(/^批量把服务器设为监控目标$/), re(/^批量选择$/), re(/^全选本页$/)];
module.exports = {
  // 服务器、账单、分组、自动发现
  admin1: [
    { u: S, path: PICK, only: /^批量/, depth: 1 },
    { u: S, path: [re(/^修改 香港机 所属分组$/)], only: /^(升级 Agent|SSH 部署|Agent 能力检测|SSH 卸载|公开|私有|停用|管理标签|默认分组|亚太)/, depth: 1 },
    { u: S, path: [re(/^修改 香港机 所属分组$/), re(/^删除节点$/), ready(/^删除节点$/)], only: /^删除节点$/ },
    { u: S, path: [re(/^调序$/)], only: /^$/ },
    { u: S, path: [re(/^维护$/), re(/^清理遗留数据$/), re(/^同时清理/), ready(/^清理遗留数据$/)], only: /^清理遗留数据$/ },
    { u: S + '#active-probes', path: [re(/^转被动$/)], depth: 1 },
    { u: N, path: [], only: /清除已保存|清除指纹|忘记|重新信任|测试 SSH 连接/, depth: 1 },
    { u: N + '#connection', path: [], only: /^(显示 Server ID|显示通信密钥|复制安装命令)$/ },
    { u: N + '#connection', path: [re(/^被动模式/)], depth: 1 },
    { u: N + '#billing', path: [re(/^记一笔调整$/)], depth: 1 },
    { u: N + '#billing', path: [re(/^重置当期基线$/)], depth: 1 },
    { u: N + '#billing', path: [], only: /清除校准|撤销/, depth: 1 },
    { u: N + '#advanced', path: [], only: /关闭|开启仅记录模式|卸载/, depth: 1 },
    { u: '/admin/billing-report', path: [re(/^续费 /)], depth: 1 },
    { u: '/admin/billing-report', path: [re(/^全部清除$/)], depth: 0 },
    { u: '/admin/groups', path: [re(/^欧洲 更多操作$/)], depth: 0 },
    { u: '/admin/groups', path: [], only: /^$/ },
    { u: '/admin/merchants', path: [re(/^AFF Tag 设置$/)], depth: 1 },
    { u: '/admin/autodiscovery', path: [], only: /^(拒绝|全部拒绝|批准)/, lazy: 9000 },
    { u: '/admin/autodiscovery', path: [re(/^已发现/)], only: /删除|清理|移除/, depth: 1, lazy: 9000 },
    { u: '/admin/dashboard', path: [re(/^疑似闲置/), re(/^已忽略/)], depth: 1 },
  ],
  // 监控
  admin2: [
    { u: M, path: [re(/^更多操作 · 上海电信$/), re(/^删除$/)], depth: 0 },
    { u: M, path: [re(/^更多操作 · 本机网页$/), re(/^删除$/)], depth: 0 },
    { u: M, path: [re(/^编辑$/)], depth: 0 },
    { u: M, path: [re(/^删除方案 测试路由$/)], depth: 0 },
    { u: M, path: [re(/^TCP 端口 \d+$/), re(/^编辑$/)], depth: 0 },
    { u: M, path: [re(/^HTTP 服务 \d+$/), re(/^编辑$/)], depth: 0 },
    { u: M, path: [re(/^HTTP 服务 \d+$/), re(/^详情$/)], depth: 1 },
    { u: M, path: [re(/^平铺目标$/), re(/^调整顺序$/)], only: /^$/ },
    { u: M, path: [re(/^平铺目标$/), css('main input[type=checkbox]')], only: /批量|删除|绑定|解绑|节点/, depth: 1 },
    { u: V, path: [re(/^批量把服务器设为监控目标$/), re(/^设为目标$/)], depth: 1 },
    { u: V, path: [...TWO, re(/^批量添加为目标/)], depth: 1 },
    { u: V, path: MATRIX, only: /^(全量检测|全部开启|全部关闭|检测)$/, depth: 1 },
    { u: V, path: [...MATRIX, re(/^配置$/)], depth: 1 },
    { u: V, path: [...MATRIX, css('main input[type=checkbox]')], only: /^(批量检测|批量配置|开启自动检测|关闭自动检测|加入黑名单)$/, depth: 1 },
    { u: V, path: [...MATRIX, re(/^结果$/)], depth: 1 },
    { u: V, path: [re(/^路由覆盖明细$/), re(/^管理计划$/)], depth: 1 },
    { u: V, path: [re(/^路由覆盖明细$/), re(/^立即检测$/)], depth: 1 },
    { u: V, path: [re(/^路由覆盖明细$/), css('main input[type=checkbox]')], only: /批量|加入|停用|启用|清理/, depth: 1 },
    { u: '/admin/monitor#monitor-settings', path: [re(/^单台锁定$/), re(/^调整锁定$/)], depth: 1 },
    { u: '/admin/monitor#monitor-settings', path: [re(/^单台锁定$/)], only: /清除|恢复|智能/, depth: 1 },
    { u: '/admin/monitor#monitor-settings', path: [re(/^编辑$/)], depth: 0 },
    { u: '/admin/monitor#monitor-settings', path: [], only: /^(回程线路多探针自动择优|在首页公开导航显示状态页入口|上海电信)$/, depth: 0 },
  ],
  // 通知、备份与恢复、计划任务、插件、文件
  admin3: [
    { u: '/admin/notification#tasks', path: [re(/^更多操作 CPU 测试$/)], depth: 1 },
    { u: '/admin/notification#tasks', path: [re(/^更多操作 CPU 测试$/), re(/^删除/)], depth: 0 },
    { u: '/admin/notification#tasks', path: [re(/^编辑$/)], depth: 0 },
    { u: '/admin/notification#tasks', path: [re(/^管理$/)], depth: 1 },
    { u: '/admin/notification#inbound', path: [], only: /^(停用|启用|更多|删除|编辑|详情|重置)/, depth: 1 },
    { u: B, path: [re(/^备份管理/), re(/^恢复$/)], depth: 1 },
    { u: B, path: [re(/^备份管理/)], only: /^(删除|下载|压缩备份|完整备份|轻量备份|清理)/, depth: 1 },
    { u: B, path: [re(/^备份管理/), css('[role=dialog] input[type=checkbox]')], only: /清理|删除|批量/, depth: 1 },
    { u: '/admin/settings#tab-database', path: [re(/^上传备份恢复$/)], depth: 1 },
    { u: '/admin/scheduled-tasks', path: [re(/^脚本任务 更多操作$/)], depth: 1 },
    { u: '/admin/scheduled-tasks', path: [re(/^新建任务/)], depth: 1 },
    { u: '/admin/plugins', path: [re(/^安装$/)], depth: 1 },
    { u: '/admin/plugins', path: [re(/^详情$/)], depth: 1 },
    { u: '/admin/plugins', path: [re(/^详情$/), re(/^运行状态与数据/)], only: /清空数据|卸载/, depth: 1 },
    { u: '/admin/plugins', path: [re(/^已安装/)], only: /zip|开发|文件夹|扫描|重新加载/, depth: 1 },
    { u: '/admin/file-management', path: [], only: /删除|复制|上传|公开|设置|保存/, depth: 1 },
    { u: '/admin/stats-share-tokens', path: [], only: /撤销|创建|删除|停用/, depth: 1 },
    { u: '/admin/access-control', path: [re(/^口令模式/)], only: /撤销|清除|删除|创建/, depth: 1 },
  ],
  // 安全设置：两步验证、登录地址、令牌、会话、域名和验证码
  admin4: [
    { u: X, path: [], depth: 1 },
    { u: X, path: [], only: /两步|2FA|动态码|身份验证器|启用|停用|关闭|重新生成|备用码|信任/, depth: 2 },
    { u: X, path: [], only: /登录地址|登录入口|登录路径|恢复|令牌|Token|MCP|撤销|收回|会话/, depth: 2 },
  ],
  // 先造一些能删、能改的东西
  async setup(api, sid, group) {
    if (group === 'admin1') {
      for (const name of ['欧洲', '美洲']) await api('POST', '/admin/groups/add', { name });
      await api('POST', `/admin/servers/${sid}/edit`, { data: { ssh: { host: '127.0.0.1', port: 22, username: 'root', password: 'x' } } });
      await api('POST', `/api/admin/servers/${sid}/billing-adjustments`, { type: 'debit', amount: 3, currency: 'USD', reason: '补差价' });
    }
    if (group === 'admin2') {
      await api('POST', '/api/admin/monitor/targets', { name: '广东联通', host: '127.0.0.1', port: 18141, test_type: 'tcping', address_family: 'auto', mode: 'all', auto_assign: 'all', node_ids: [], isp: 'unicom', description: '' });
      await api('POST', '/api/admin/streaming-unlock/plans', { ids: [sid], plan: { groups: ['ai'], enabled: true, cronExpr: '0 3 * * *' } });
      await api('POST', `/api/admin/v1/servers/${sid}/mtr/schedules`, { targetHost: '127.0.0.1', addressFamily: 'auto', intervalType: 'daily', mtrCount: 3 });
    }
    if (group === 'admin3') { await api('PUT', '/api/admin/packages/dev-mode', { enabled: true }); await api('POST', '/api/admin/database-backups', {}); }
    if (group === 'admin4') await api('POST', '/api/admin/v1/mcp/tokens', { name: '测试客户端' });
  },
};
