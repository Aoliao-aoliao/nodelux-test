// 故障检查（fault.js）里前台那两组的起点：前台按钮太多，全点一遍没有意义，这里直接列出站长在前台能改东西的地方。
// 每一项：u 页面；path 先点哪几下（re 按名字找按钮，css 直接找，set 往输入框里填，wait 等文字出来）；only 只点名字对得上的；depth 再往里点几层（默认 1）
const tab = (h) => '/stats/@sid/#' + h, set = (sel, to) => ({ set: sel, to }), re = (r) => ({ re: r }), css = (c) => ({ css: c });
const TAGS = [css('[aria-label^="管理 "]'), re(/^编辑标签$/)];
const TCP = 'section[aria-label=TCPing]', IPERF = 'section[aria-label=iperf3]';
module.exports = {
  home: [
    { u: '/login', path: [], depth: 0, guest: true },
    { u: '/', path: [], only: /^(剩余|已创造)/ },
    { u: '/', path: [], only: /^CPU使用率$/, lazy: 3000 },
    { u: '/', path: [re(/^CPU使用率/), re(/^排序/)], only: /设为访客默认/ },
    { u: '/', path: TAGS, depth: 1 },
    { u: '/', path: [...TAGS, set('#tag-quick-input', '丙')], only: /^(新建|添加)$/ },
    { u: '/', path: [...TAGS, re(/^甲$/)], depth: 0 },
    { u: '/', path: [re(/^切换延迟监控目标$/)], only: /上海电信/ },
    { u: '/', path: [re(/^列表视图$/), re(/^切换监控目标$/)], only: /上海电信/ },
    { u: '/', path: [re(/^三网$/), css('[data-action="select-isp-targets"]'), { wait: /点选即保存/ }], depth: 0 },
    { u: '/', path: [re(/^主题与外观$/)], only: /^(石墨深灰|暖黑|玻璃|壁纸|自定义样式)$/ },
    { u: '/network-quality', path: [], only: /^(卡片|表格|跨节点对比|线路.*|运营商|管理.*|切换.*)$/, depth: 1 },
    { u: '/service-status', path: [], depth: 1 },
  ],
  stat: [
    { u: tab('manual-diagnosis/tcping'), path: [set(TCP + ' [aria-label="目标域名或 IP"]', '127.0.0.1'), set(TCP + ' [aria-label="端口"]', '18141')], only: /^开始测试$/ },
    { u: tab('manual-diagnosis/tcping'), path: [set(TCP + ' [aria-label="目标域名或 IP"]', '127.0.0.1'), set(TCP + ' [aria-label="端口"]', '18141'), set(TCP + ' [aria-label="探测次数"]', '50'), re(/^开始测试$/)], only: /终止|停止|取消/ },
    { u: tab('manual-diagnosis/iperf3'), path: [set(IPERF + ' .md-host input', '127.0.0.1')], only: /^开始测试$/ },
    { u: tab('mtr-monitor'), path: [re(/快速检测/), set('[aria-label="检测目标"]', '127.0.0.1')], only: /^开始检测$/ },
    { u: tab('mtr-monitor'), path: [re(/^(查看)?手动快照/)], only: /清理|删除|清空/, depth: 1 },
    { u: tab('mtr-monitor'), path: [re(/^(查看)?手动快照/), re(/^原文/), re(/^删除快照$/)], only: /^确认删除$/ },
    { u: tab('ip-info'), path: [], only: /IP 信息$/ },
    { u: tab('terminal'), path: [re(/^连接设置$/)], depth: 1 },
    { u: tab('terminal'), path: [set('input[aria-label="单条命令"]', 'uptime')], only: /^(执行|运行|发送)/ },
    { u: tab('terminal'), path: [re(/^安装 tmux/)], depth: 1 },
    { u: tab('terminal'), path: [re(/^文件管理$/), { wait: /etc|root|home/ }], only: /^(新建目录|上传文件)$/, depth: 1 },
    { u: tab('terminal'), path: [re(/^文件管理$/), { wait: /etc|root|home/ }, { set: '[aria-label="文件管理"] input[type=checkbox]', check: true }], only: /^(删除选中|重命名选中)$/, depth: 1 },
  ],
  // 先造一些能删、能改的东西
  async setup(api, sid, group) {
    if (group === 'home') for (const name of ['甲', '乙']) await api('POST', `/api/servers/${sid}/tags`, { name, color: '#3b82f6', icon: '', href: '' });
    else { await api('POST', `/api/admin/v1/servers/${sid}/mtr/diagnose`, { host: '127.0.0.1', count: 3 }); await new Promise((r) => setTimeout(r, 25000)); }
  },
  // 终端走长连接，单独看：连不上、连着的时候断开、登录过期，各显示什么
  async terminal(w, say) {
    const u = tab('terminal'), status = () => w.run(() => [...document.querySelectorAll('.terminal-conn-status,.terminal-error,.ds-toast span,[role=alert]')].filter((e) => e.checkVisibility()).map((e) => e.innerText.trim()).filter(Boolean).join('；')).catch(() => '');
    const live = []; await w.p.routeWebSocket(/webssh|\/ws\//, (ws) => { if (w.cut === 'refuse' && /ssh/.test(ws.url())) return ws.close({ code: 1011 }); const s = ws.connectToServer(); live.push([ws, s]); });
    w.cut = ''; await w.open(u); await w.quiet(6000); say('正常连接', await status());
    for (const [a, s] of live) if (/ssh/.test(a.url())) { await a.close({ code: 1006 }).catch(() => a.close().catch(() => {})); await s.close().catch(() => {}); }
    w.cut = 'refuse'; await w.quiet(4000); say('连着的时候断开', await status());
    await w.open(u); await w.quiet(6000); say('一直连不上', await status());
    w.cut = ''; const old = await w.ctx.cookies(); await w.open(u); await w.quiet(3000); await w.ctx.clearCookies(); await w.run(() => { const b = [...document.querySelectorAll('button')].find((e) => /^断开/.test(e.innerText.trim())); b?.click(); }); await w.quiet(1500); await w.run(() => { const b = [...document.querySelectorAll('button')].find((e) => /^(重新)?连接$/.test(e.innerText.trim())); b?.click(); }); await w.quiet(6000);
    say('登录过期后再连', await status()); await w.ctx.addCookies(old);
  },
};
