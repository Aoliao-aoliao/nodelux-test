import { toSdkError } from "./errors";
const ICON_ALIASES = {
  activity: {
    glyph: "activity",
    use: "表示实时活动或运行概况",
  },
  "activity-heartbeat": {
    glyph: "activity-heartbeat",
    use: "表示节点健康活动",
  },
  add: {
    glyph: "plus",
    use: "新增一项",
  },
  "add-home-screen": {
    glyph: "square-plus",
    use: "添加站点到设备主屏幕",
  },
  adjust: {
    glyph: "adjustments-horizontal",
    use: "调节显示方式或功能参数",
  },
  "ai-assistant": {
    glyph: "sparkles",
    use: "表示智能助手",
  },
  "ai-context": {
    glyph: "map-pin",
    use: "表示智能助手当前上下文对象",
  },
  "align-left": {
    glyph: "align-left",
    use: "表示文本内容",
  },
  "antenna-bars-off": {
    glyph: "antenna-bars-off",
    use: "表示没有可用的信号数据",
  },
  "app-window": {
    glyph: "app-window",
    use: "表示应用窗口",
  },
  appearance: {
    glyph: "palette",
    use: "配置界面配色与外观",
  },
  approve: {
    glyph: "check",
    use: "批准当前发现的对象",
  },
  "approve-all": {
    glyph: "checks",
    use: "批准全部待审核对象",
  },
  apps: {
    glyph: "apps",
    use: "表示应用或脚本集合",
  },
  archive: {
    glyph: "archive",
    use: "表示归档内容",
  },
  "arrow-bar-to-down": {
    glyph: "arrow-bar-to-down",
    use: "将内容移动到底部",
  },
  "arrow-up-circle": {
    glyph: "arrow-up-circle",
    use: "表示提升或升级能力",
  },
  "arrow-up-right": {
    glyph: "arrow-up-right",
    use: "表示向上的变化方向",
  },
  "arrows-diff": {
    glyph: "arrows-diff",
    use: "比较两组数据差异",
  },
  "arrows-horizontal": {
    glyph: "arrows-horizontal",
    use: "表示横向范围或间距",
  },
  "arrows-left-right": {
    glyph: "arrows-left-right",
    use: "表示双向交换或切换",
  },
  "arrows-transfer-up-down": {
    glyph: "arrows-transfer-up-down",
    use: "表示上下行传输",
  },
  "aspect-ratio": {
    glyph: "aspect-ratio",
    use: "设置画面比例",
  },
  "asset-value": {
    glyph: "coin",
    use: "表示资产金额",
  },
  "auto-renew": {
    glyph: "refresh",
    use: "自动延长服务周期",
  },
  available: {
    glyph: "circle-check",
    use: "表示授权中包含或可使用此功能",
  },
  back: {
    glyph: "arrow-left",
    use: "返回上一页",
  },
  backup: {
    glyph: "database-export",
    use: "备份数据或配置",
  },
  "backup-category": {
    glyph: "archive",
    use: "表示备份恢复脚本分类",
  },
  badge: {
    glyph: "badge",
    use: "表示标识或徽章",
  },
  bell: {
    glyph: "bell",
    use: "表示通知与提醒",
  },
  "bell-off": {
    glyph: "bell-off",
    use: "表示通知已关闭",
  },
  "best-result": {
    glyph: "trophy",
    use: "表示检测结果优胜项",
  },
  bind: {
    glyph: "link",
    use: "建立账号或对象关联",
  },
  blur: {
    glyph: "blur",
    use: "设置背景模糊效果",
  },
  bolt: {
    glyph: "bolt",
    use: "表示即时或加速能力",
  },
  "brackets-contain": {
    glyph: "brackets-contain",
    use: "表示匹配范围",
  },
  brain: {
    glyph: "brain",
    use: "表示人工智能分析功能",
  },
  "brand-cloudflare": {
    glyph: "brand-cloudflare",
    use: "表示 Cloudflare 验证服务",
  },
  "brand-github": {
    glyph: "brand-github",
    use: "表示 GitHub 登录或代码托管服务",
  },
  "brand-google": {
    glyph: "brand-google",
    use: "表示 Google 验证服务",
  },
  "brand-telegram": {
    glyph: "brand-telegram",
    use: "表示 Telegram 通知渠道",
  },
  "brand-ubuntu": {
    glyph: "brand-ubuntu",
    use: "表示 Ubuntu 安装选项",
  },
  "brand-windows": {
    glyph: "brand-windows",
    use: "表示 Windows 安装选项",
  },
  "breadcrumb-separator": {
    glyph: "chevron-right",
    use: "面包屑层级分隔",
  },
  "brightness-half": {
    glyph: "brightness-half",
    use: "调整界面明暗",
  },
  bug: {
    glyph: "bug",
    use: "表示调试与问题排查",
  },
  "building-store": {
    glyph: "building-store",
    use: "表示商家对象",
  },
  calendar: {
    glyph: "calendar",
    use: "表示日期",
  },
  "calendar-cog": {
    glyph: "calendar-cog",
    use: "设置定时任务参数",
  },
  "calendar-dollar": {
    glyph: "calendar-dollar",
    use: "表示计费周期",
  },
  "calendar-event": {
    glyph: "calendar-event",
    use: "表示日程事件",
  },
  "calendar-plus": {
    glyph: "calendar-plus",
    use: "新增计划时间",
  },
  "calendar-repeat": {
    glyph: "calendar-repeat",
    use: "表示周期性续期",
  },
  "calendar-time": {
    glyph: "calendar-time",
    use: "表示定时执行计划",
  },
  "calendar-week": {
    glyph: "calendar-week",
    use: "表示周时间范围",
  },
  cancel: {
    glyph: "x",
    use: "取消当前操作",
  },
  "carrier-backbone": {
    glyph: "world",
    use: "表示骨干线路",
  },
  "carrier-enterprise": {
    glyph: "bolt",
    use: "表示企业线路",
  },
  "carrier-premium": {
    glyph: "crown",
    use: "表示优选线路",
  },
  category: {
    glyph: "category",
    use: "表示内容分类",
  },
  "chart-arrows": {
    glyph: "chart-arrows",
    use: "表示指标变化图",
  },
  "chart-bar": {
    glyph: "chart-bar",
    use: "表示统计总量",
  },
  "chart-dots": {
    glyph: "chart-dots",
    use: "表示检测采样记录",
  },
  "chart-dots-3": {
    glyph: "chart-dots-3",
    use: "表示监控能力",
  },
  "chart-line": {
    glyph: "chart-line",
    use: "表示趋势统计",
  },
  "chart-pie": {
    glyph: "chart-pie",
    use: "表示比例统计",
  },
  checklist: {
    glyph: "checklist",
    use: "表示检查项目列表",
  },
  clear: {
    glyph: "trash",
    use: "清空已有内容",
  },
  "clear-filter": {
    glyph: "filter-off",
    use: "清除当前筛选条件",
  },
  "clear-input": {
    glyph: "x",
    use: "清空输入框内容",
  },
  "clipboard-text": {
    glyph: "clipboard-text",
    use: "表示操作记录",
  },
  clock: {
    glyph: "clock",
    use: "表示时间或耗时",
  },
  "clock-exclamation": {
    glyph: "clock-exclamation",
    use: "表示时间相关异常",
  },
  "clock-hour-4": {
    glyph: "clock-hour-4",
    use: "表示历史时间记录",
  },
  "clock-off": {
    glyph: "clock-off",
    use: "表示尚未安排执行时间",
  },
  close: {
    glyph: "x",
    use: "关闭当前面板或提示",
  },
  cloud: {
    glyph: "cloud",
    use: "表示云端资源",
  },
  "cloud-check": {
    glyph: "cloud-check",
    use: "表示云端同步完成",
  },
  "cloud-download": {
    glyph: "cloud-download",
    use: "表示从云端获取数据",
  },
  "cloud-off": {
    glyph: "cloud-off",
    use: "表示服务不可用或离线",
  },
  "cloud-upload": {
    glyph: "cloud-upload",
    use: "表示向云端同步数据",
  },
  code: {
    glyph: "code",
    use: "表示代码或自定义配置",
  },
  coin: {
    glyph: "coin",
    use: "表示费用或用量额度",
  },
  collapse: {
    glyph: "chevron-up",
    use: "收起当前区域",
  },
  "color-swatch": {
    glyph: "color-swatch",
    use: "表示颜色方案",
  },
  "columns-3": {
    glyph: "columns-3",
    use: "设置表格显示列",
  },
  compare: {
    glyph: "arrows-diff",
    use: "对比多个检测结果",
  },
  confirm: {
    glyph: "check",
    use: "确认当前操作",
  },
  connect: {
    glyph: "plug-connected",
    use: "连接远程服务",
  },
  "connect-gaps": {
    glyph: "link",
    use: "连接图表缺失采样点",
  },
  connections: {
    glyph: "plug-connected",
    use: "表示网络连接数量",
  },
  copy: {
    glyph: "copy",
    use: "复制内容",
  },
  "copy-link": {
    glyph: "link",
    use: "复制当前分享链接",
  },
  cpu: {
    glyph: "cpu",
    use: "表示处理器资源",
  },
  "create-folder": {
    glyph: "folder-plus",
    use: "新建文件夹",
  },
  "currency-yuan": {
    glyph: "currency-yuan",
    use: "表示人民币金额",
  },
  "custom-css": {
    glyph: "code",
    use: "配置用户自定义样式",
  },
  "custom-script": {
    glyph: "code",
    use: "表示用户自定义脚本分类",
  },
  dashboard: {
    glyph: "dashboard",
    use: "表示综合仪表盘",
  },
  database: {
    glyph: "database",
    use: "表示数据库或存储数据",
  },
  "database-cog": {
    glyph: "database-cog",
    use: "设置数据库参数",
  },
  "database-minus": {
    glyph: "database-minus",
    use: "清理数据库记录",
  },
  delete: {
    glyph: "trash",
    use: "删除当前对象",
  },
  deploy: {
    glyph: "rocket",
    use: "表示部署发布脚本分类",
  },
  "device-desktop": {
    glyph: "device-desktop",
    use: "表示桌面设备或桌面显示范围",
  },
  "device-laptop": {
    glyph: "device-laptop",
    use: "表示笔记本设备",
  },
  "device-mobile": {
    glyph: "device-mobile",
    use: "表示移动设备或移动显示范围",
  },
  "device-mobile-message": {
    glyph: "device-mobile-message",
    use: "表示移动推送通知渠道",
  },
  "device-sd-card": {
    glyph: "device-sd-card",
    use: "表示磁盘存储",
  },
  "device-tv": {
    glyph: "device-tv",
    use: "表示大屏展示",
  },
  devices: {
    glyph: "devices",
    use: "表示已连接设备",
  },
  diagnosis: {
    glyph: "plug-connected",
    use: "表示手动诊断功能",
  },
  disable: {
    glyph: "player-stop",
    use: "停用当前功能",
  },
  disc: {
    glyph: "disc",
    use: "表示磁盘或存储介质",
  },
  disconnect: {
    glyph: "plug-connected-x",
    use: "断开当前连接",
  },
  disk: {
    glyph: "database",
    use: "表示磁盘资源",
  },
  download: {
    glyph: "download",
    use: "下载文件或安装包",
  },
  drag: {
    glyph: "grip-vertical",
    use: "拖动项目调整顺序",
  },
  "drag-horizontal": {
    glyph: "grip-horizontal",
    use: "横向拖动或调整布局",
  },
  edit: {
    glyph: "edit",
    use: "编辑当前对象",
  },
  "empty-data": {
    glyph: "database-off",
    use: "表示当前没有数据",
  },
  "empty-search": {
    glyph: "search-off",
    use: "表示没有匹配的搜索结果",
  },
  "empty-server": {
    glyph: "server-off",
    use: "表示暂无服务器数据",
  },
  "empty-tags": {
    glyph: "tags-off",
    use: "表示尚未设置标签",
  },
  "empty-target": {
    glyph: "target-off",
    use: "表示尚无检测目标",
  },
  enable: {
    glyph: "player-play",
    use: "启用当前功能",
  },
  eraser: {
    glyph: "eraser",
    use: "清除已选择的配置内容",
  },
  error: {
    glyph: "alert-circle",
    use: "表示操作失败或错误",
  },
  exchange: {
    glyph: "exchange",
    use: "表示对象之间的交换",
  },
  "execution-node": {
    glyph: "server",
    use: "表示执行检测的服务器节点",
  },
  "exit-fullscreen": {
    glyph: "minimize",
    use: "退出全屏或缩小当前区域",
  },
  "exit-selection": {
    glyph: "x",
    use: "退出批量选择模式",
  },
  expand: {
    glyph: "chevron-down",
    use: "展开当前区域",
  },
  "expand-toolbar": {
    glyph: "layout-navbar",
    use: "展开完整工具栏",
  },
  "expiring-assets": {
    glyph: "calendar-dollar",
    use: "表示即将到期的资产",
  },
  expiry: {
    glyph: "calendar",
    use: "表示服务到期时间",
  },
  export: {
    glyph: "file-export",
    use: "导出当前数据",
  },
  extension: {
    glyph: "puzzle",
    use: "表示可用的扩展功能",
  },
  "external-link": {
    glyph: "external-link",
    use: "在外部页面打开链接",
  },
  file: {
    glyph: "file",
    use: "表示普通文件",
  },
  "file-code": {
    glyph: "file-code",
    use: "表示代码或脚本文件",
  },
  "file-config": {
    glyph: "settings",
    use: "表示配置文件",
  },
  "file-image": {
    glyph: "photo",
    use: "表示图片文件",
  },
  "file-text": {
    glyph: "file-text",
    use: "表示文本或日志文件",
  },
  files: {
    glyph: "files",
    use: "表示文件集合",
  },
  filter: {
    glyph: "filter",
    use: "筛选列表数据",
  },
  "first-page": {
    glyph: "chevrons-left",
    use: "转到第一页",
  },
  folder: {
    glyph: "folder",
    use: "表示目录",
  },
  "folder-open": {
    glyph: "folder-open",
    use: "表示已打开的目录或空目录",
  },
  folders: {
    glyph: "folders",
    use: "表示分组或目录集合",
  },
  follow: {
    glyph: "player-play",
    use: "跟随最新日志",
  },
  forward: {
    glyph: "arrow-right",
    use: "继续下一步",
  },
  fullscreen: {
    glyph: "arrows-maximize",
    use: "放大或全屏显示当前区域",
  },
  gauge: {
    glyph: "gauge",
    use: "表示资源利用率",
  },
  "git-branch": {
    glyph: "git-branch",
    use: "表示条件分支",
  },
  "glass-effect": {
    glyph: "sparkles",
    use: "设置玻璃视觉效果",
  },
  gpu: {
    glyph: "cpu",
    use: "表示图形处理器资源",
  },
  group: {
    glyph: "folder",
    use: "表示业务分组",
  },
  healthy: {
    glyph: "circle-check",
    use: "表示检查未发现异常",
  },
  heart: {
    glyph: "heart",
    use: "表示支持或赞助",
  },
  "heart-rate-monitor": {
    glyph: "heart-rate-monitor",
    use: "表示健康监测",
  },
  heartbeat: {
    glyph: "heartbeat",
    use: "表示服务健康状态",
  },
  help: {
    glyph: "help-circle",
    use: "提供帮助说明",
  },
  hidden: {
    glyph: "eye-off",
    use: "表示内容当前隐藏",
  },
  hide: {
    glyph: "eye-off",
    use: "隐藏当前内容",
  },
  "hide-password": {
    glyph: "eye-off",
    use: "隐藏密码或密钥明文",
  },
  history: {
    glyph: "history",
    use: "查看历史记录",
  },
  home: {
    glyph: "home",
    use: "返回首页",
  },
  hostname: {
    glyph: "device-desktop",
    use: "表示主机名称",
  },
  hourglass: {
    glyph: "hourglass",
    use: "表示等待执行",
  },
  "hourglass-low": {
    glyph: "hourglass-low",
    use: "表示剩余等待时间",
  },
  id: {
    glyph: "id",
    use: "表示对象标识",
  },
  import: {
    glyph: "file-import",
    use: "导入外部数据",
  },
  inbox: {
    glyph: "inbox",
    use: "表示空列表或收件内容",
  },
  info: {
    glyph: "info-circle",
    use: "提供补充信息或说明",
  },
  key: {
    glyph: "key",
    use: "表示密钥或授权凭据",
  },
  "key-off": {
    glyph: "key-off",
    use: "表示凭据不可用",
  },
  keyboard: {
    glyph: "keyboard",
    use: "表示手动输入",
  },
  "last-page": {
    glyph: "chevrons-right",
    use: "转到最后一页",
  },
  latency: {
    glyph: "clock",
    use: "表示网络延迟",
  },
  "latency-warning": {
    glyph: "clock-exclamation",
    use: "表示延迟异常升高",
  },
  "layout-bottombar": {
    glyph: "layout-bottombar",
    use: "配置页脚布局",
  },
  "layout-dashboard": {
    glyph: "layout-dashboard",
    use: "表示控制台概况",
  },
  "layout-navbar": {
    glyph: "layout-navbar",
    use: "表示顶栏区域",
  },
  "layout-sidebar-right": {
    glyph: "layout-sidebar-right",
    use: "配置右侧面板",
  },
  link: {
    glyph: "link",
    use: "表示链接地址",
  },
  "link-plus": {
    glyph: "link-plus",
    use: "新建分享链接",
  },
  list: {
    glyph: "list",
    use: "表示项目列表",
  },
  "list-check": {
    glyph: "list-check",
    use: "表示任务执行清单",
  },
  "list-details": {
    glyph: "list-details",
    use: "查看记录详情",
  },
  load: {
    glyph: "gauge",
    use: "表示系统负载",
  },
  loading: {
    glyph: "loader-2",
    use: "表示操作正在进行",
  },
  lock: {
    glyph: "lock",
    use: "表示受保护内容",
  },
  "lock-access": {
    glyph: "lock-access",
    use: "表示访问控制",
  },
  "lock-off": {
    glyph: "lock-off",
    use: "表示访问保护已解除",
  },
  login: {
    glyph: "user-circle",
    use: "登录管理账号",
  },
  logout: {
    glyph: "logout",
    use: "退出当前登录",
  },
  mail: {
    glyph: "mail",
    use: "表示邮件通知渠道",
  },
  "map-2": {
    glyph: "map-2",
    use: "表示地理分布",
  },
  "map-pin": {
    glyph: "map-pin",
    use: "表示地理位置",
  },
  "map-pin-question": {
    glyph: "map-pin-question",
    use: "表示位置未知",
  },
  memory: {
    glyph: "device-sd-card",
    use: "表示内存资源",
  },
  menu: {
    glyph: "menu-2",
    use: "打开导航菜单",
  },
  merchant: {
    glyph: "building-store",
    use: "表示商家信息",
  },
  missing: {
    glyph: "question-mark",
    use: "表示语义图标缺失",
  },
  "missing-tag": {
    glyph: "tag-off",
    use: "表示没有匹配标签",
  },
  moneybag: {
    glyph: "moneybag",
    use: "表示服务器费用",
  },
  monitoring: {
    glyph: "chart-line",
    use: "表示监控检查脚本分类",
  },
  "moon-stars": {
    glyph: "moon-stars",
    use: "表示夜间暂停时段",
  },
  more: {
    glyph: "dots",
    use: "显示更多操作",
  },
  "more-menu": {
    glyph: "dots-vertical",
    use: "打开纵向更多操作菜单",
  },
  "move-down": {
    glyph: "arrow-down",
    use: "将当前项向下移动",
  },
  "move-up": {
    glyph: "arrow-up",
    use: "将当前项向上移动",
  },
  navigation: {
    glyph: "navigation",
    use: "配置站点导航",
  },
  network: {
    glyph: "network",
    use: "表示网络信息",
  },
  "network-quality": {
    glyph: "activity",
    use: "表示网络质量功能",
  },
  "network-speed": {
    glyph: "arrows-exchange",
    use: "表示网络传输速率",
  },
  next: {
    glyph: "chevron-right",
    use: "转到下一项",
  },
  "not-installed": {
    glyph: "circle-x",
    use: "表示 Agent 尚未安装",
  },
  note: {
    glyph: "note",
    use: "表示单条备注",
  },
  notes: {
    glyph: "notes",
    use: "表示备注内容",
  },
  offline: {
    glyph: "circle-x",
    use: "表示节点处于离线状态",
  },
  online: {
    glyph: "circle-check",
    use: "表示节点在线",
  },
  open: {
    glyph: "chevron-right",
    use: "进入详情或展开下一级",
  },
  package: {
    glyph: "package",
    use: "表示压缩包或软件包",
  },
  "package-export": {
    glyph: "package-export",
    use: "导出文件包",
  },
  "packet-loss": {
    glyph: "antenna-bars-off",
    use: "表示网络丢包",
  },
  paperclip: {
    glyph: "paperclip",
    use: "表示附件",
  },
  "parent-directory": {
    glyph: "arrow-up",
    use: "进入上级目录",
  },
  passkey: {
    glyph: "fingerprint",
    use: "通行密钥（指纹、面容或设备密码登录）",
  },
  password: {
    glyph: "password",
    use: "表示密码保护",
  },
  pause: {
    glyph: "player-pause",
    use: "暂停正在运行的任务",
  },
  "peak-hours": {
    glyph: "moon-stars",
    use: "表示晚高峰检测时段",
  },
  percentage: {
    glyph: "percentage",
    use: "表示比例指标",
  },
  photo: {
    glyph: "photo",
    use: "表示图片或壁纸",
  },
  "photo-scan": {
    glyph: "photo-scan",
    use: "识别图片内容",
  },
  "photo-search": {
    glyph: "photo-search",
    use: "查找图片",
  },
  "photo-up": {
    glyph: "photo-up",
    use: "上传图片",
  },
  "photo-video": {
    glyph: "photo-video",
    use: "表示图片或视频背景",
  },
  pin: {
    glyph: "pin",
    use: "固定当前内容",
  },
  plug: {
    glyph: "plug",
    use: "表示连接参数",
  },
  preview: {
    glyph: "eye",
    use: "预览当前内容",
  },
  previous: {
    glyph: "chevron-left",
    use: "转到上一项",
  },
  processes: {
    glyph: "list-details",
    use: "表示系统进程",
  },
  propeller: {
    glyph: "propeller",
    use: "表示风扇转速",
  },
  qrcode: {
    glyph: "qrcode",
    use: "表示二维码",
  },
  "quick-actions": {
    glyph: "bolt",
    use: "表示快捷操作",
  },
  radar: {
    glyph: "radar",
    use: "表示检测或发现目标",
  },
  "radar-2": {
    glyph: "radar-2",
    use: "表示主动探测",
  },
  randomize: {
    glyph: "arrows-shuffle",
    use: "随机生成或切换入口",
  },
  reboot: {
    glyph: "power",
    use: "重启服务器或电源操作",
  },
  receipt: {
    glyph: "receipt",
    use: "表示账单与计费信息",
  },
  refresh: {
    glyph: "refresh",
    use: "重新读取或刷新当前数据",
  },
  reject: {
    glyph: "x",
    use: "拒绝当前请求或发现对象",
  },
  remove: {
    glyph: "x",
    use: "从当前集合移除一项",
  },
  "remove-selection": {
    glyph: "square-x",
    use: "移除当前选中项",
  },
  rename: {
    glyph: "edit",
    use: "重命名当前对象",
  },
  repeat: {
    glyph: "repeat",
    use: "表示重复执行",
  },
  replace: {
    glyph: "replace",
    use: "替换当前绑定对象",
  },
  report: {
    glyph: "report",
    use: "表示汇总报告",
  },
  "report-analytics": {
    glyph: "report-analytics",
    use: "表示分析报告",
  },
  reset: {
    glyph: "restore",
    use: "恢复初始设置或视角",
  },
  "restore-backup": {
    glyph: "file-import",
    use: "从备份恢复数据",
  },
  retry: {
    glyph: "refresh",
    use: "重新尝试失败的操作",
  },
  robot: {
    glyph: "robot",
    use: "表示自动化或机器人",
  },
  rocket: {
    glyph: "rocket",
    use: "表示部署或快速开始",
  },
  "root-directory": {
    glyph: "home",
    use: "进入文件系统根目录",
  },
  "rotate-key": {
    glyph: "rotate",
    use: "轮换通讯密钥",
  },
  route: {
    glyph: "route",
    use: "表示网络路由",
  },
  "route-alt-left": {
    glyph: "route-alt-left",
    use: "表示备用路由入口",
  },
  "route-loss": {
    glyph: "route-off",
    use: "表示中间路由丢包",
  },
  "route-off": {
    glyph: "route-off",
    use: "表示尚无路由数据",
  },
  router: {
    glyph: "router",
    use: "表示网络设备",
  },
  save: {
    glyph: "device-floppy",
    use: "保存当前修改",
  },
  "scroll-bottom": {
    glyph: "arrow-down",
    use: "滚动到内容底部",
  },
  "scroll-top": {
    glyph: "chevron-up",
    use: "回到页面顶部",
  },
  search: {
    glyph: "search",
    use: "搜索或查找内容",
  },
  security: {
    glyph: "shield-lock",
    use: "表示安全加固脚本分类",
  },
  "select-all": {
    glyph: "checks",
    use: "选择全部可操作项",
  },
  "select-range": {
    glyph: "select-all",
    use: "选择指定范围内的项目",
  },
  selected: {
    glyph: "check",
    use: "表示当前项已选中",
  },
  "selection-mode": {
    glyph: "checkbox",
    use: "进入批量选择模式",
  },
  selector: {
    glyph: "selector",
    use: "切换可选项",
  },
  send: {
    glyph: "send",
    use: "发送消息或请求",
  },
  server: {
    glyph: "server",
    use: "表示服务器节点",
  },
  "server-cog": {
    glyph: "server-cog",
    use: "表示节点配置",
  },
  settings: {
    glyph: "settings",
    use: "打开或表示功能设置",
  },
  "severity-danger": {
    glyph: "alert-octagon",
    use: "表示监控严重级别告警",
  },
  "severity-elevated": {
    glyph: "alert-triangle",
    use: "表示监控较高级别告警",
  },
  "severity-warning": {
    glyph: "alert-circle",
    use: "表示监控警告级别告警",
  },
  share: {
    glyph: "share-2",
    use: "分享当前页面或内容",
  },
  shield: {
    glyph: "shield",
    use: "表示安全防护",
  },
  "shield-check": {
    glyph: "shield-check",
    use: "表示安全验证通过",
  },
  "shield-exclamation": {
    glyph: "shield-exclamation",
    use: "表示访问限制或安全提醒",
  },
  "shield-lock": {
    glyph: "shield-lock",
    use: "表示安全与认证",
  },
  "shield-off": {
    glyph: "shield-off",
    use: "表示防护未开启",
  },
  "shield-x": {
    glyph: "shield-x",
    use: "表示内容被安全策略阻止",
  },
  "shopping-cart": {
    glyph: "shopping-cart",
    use: "表示购买入口",
  },
  "show-password": {
    glyph: "eye",
    use: "显示密码或密钥明文",
  },
  "sidebar-collapse": {
    glyph: "layout-sidebar-left-collapse",
    use: "收起侧边导航",
  },
  "sidebar-expand": {
    glyph: "layout-sidebar-left-expand",
    use: "展开侧边导航",
  },
  "sign-right": {
    glyph: "sign-right",
    use: "表示访问入口",
  },
  "site-navigation": {
    glyph: "layout-grid",
    use: "打开站点导航",
  },
  sort: {
    glyph: "arrows-sort",
    use: "调整项目排序",
  },
  "sort-asc": {
    glyph: "chevron-up",
    use: "表示当前按升序排列",
  },
  "sort-desc": {
    glyph: "chevron-down",
    use: "表示当前按降序排列",
  },
  "sort-order": {
    glyph: "list-numbers",
    use: "表示项目排列顺序",
  },
  "stable-running": {
    glyph: "shield-check",
    use: "表示服务持续稳定运行",
  },
  "stack-2": {
    glyph: "stack-2",
    use: "表示规则或数据集合",
  },
  stars: {
    glyph: "stars",
    use: "表示增强能力",
  },
  start: {
    glyph: "player-play",
    use: "启动任务或操作",
  },
  stethoscope: {
    glyph: "stethoscope",
    use: "表示网络诊断",
  },
  stop: {
    glyph: "player-stop",
    use: "停止当前任务",
  },
  success: {
    glyph: "circle-check",
    use: "表示操作成功",
  },
  "sun-moon": {
    glyph: "sun-moon",
    use: "配置日夜外观",
  },
  "system-maintenance": {
    glyph: "settings",
    use: "表示系统维护脚本分类",
  },
  tag: {
    glyph: "tag",
    use: "表示标签对象",
  },
  tags: {
    glyph: "tags",
    use: "表示标签集合",
  },
  target: {
    glyph: "target",
    use: "表示检测目标",
  },
  targets: {
    glyph: "list",
    use: "表示检测目标集合",
  },
  template: {
    glyph: "template",
    use: "表示脚本模板",
  },
  terminal: {
    glyph: "terminal-2",
    use: "表示命令终端",
  },
  test: {
    glyph: "test-pipe",
    use: "执行一次功能测试",
  },
  "test-connection": {
    glyph: "plug-connected",
    use: "测试服务连接是否可用",
  },
  "theme-dark": {
    glyph: "moon",
    use: "表示夜间外观及相关设置",
  },
  "theme-light": {
    glyph: "sun",
    use: "表示日间外观及相关设置",
  },
  "theme-system": {
    glyph: "device-desktop",
    use: "跟随系统外观",
  },
  thermometer: {
    glyph: "thermometer",
    use: "表示温度",
  },
  "timeline-event": {
    glyph: "timeline-event",
    use: "表示时间线事件",
  },
  tip: {
    glyph: "bulb",
    use: "提供配置提示",
  },
  tool: {
    glyph: "tool",
    use: "表示诊断工具",
  },
  tools: {
    glyph: "tools",
    use: "表示工具集合",
  },
  traffic: {
    glyph: "chart-bar",
    use: "表示网络流量统计",
  },
  "traffic-in": {
    glyph: "arrow-down",
    use: "表示下载或入站流量",
  },
  "traffic-out": {
    glyph: "arrow-up",
    use: "表示上传或出站流量",
  },
  "traffic-quota": {
    glyph: "chart-pie",
    use: "表示流量配额占用",
  },
  "traffic-total-in": {
    glyph: "cloud-download",
    use: "表示网卡开机以来累计的下行流量",
  },
  "traffic-total-out": {
    glyph: "cloud-upload",
    use: "表示网卡开机以来累计的上行流量",
  },
  "transfer-total": {
    glyph: "arrows-exchange",
    use: "表示双向流量合计",
  },
  "transition-right": {
    glyph: "transition-right",
    use: "配置页面切换效果",
  },
  "trending-down": {
    glyph: "trending-down",
    use: "表示指标下降",
  },
  "trending-up": {
    glyph: "trending-up",
    use: "表示指标上升",
  },
  trophy: {
    glyph: "trophy",
    use: "表示排名优胜",
  },
  unbind: {
    glyph: "unlink",
    use: "解除账号或对象关联",
  },
  unknown: {
    glyph: "question-mark",
    use: "表示信息尚未确定",
  },
  "unlock-status": {
    glyph: "world-check",
    use: "表示流媒体解锁检测状态",
  },
  unselected: {
    glyph: "square",
    use: "表示当前项未被选中",
  },
  upgrade: {
    glyph: "upload",
    use: "升级节点程序",
  },
  upload: {
    glyph: "upload",
    use: "上传文件",
  },
  uptime: {
    glyph: "clock",
    use: "表示节点持续在线时长",
  },
  user: {
    glyph: "user",
    use: "表示用户身份",
  },
  "user-circle": {
    glyph: "user-circle",
    use: "表示当前账号",
  },
  users: {
    glyph: "users",
    use: "表示用户集合",
  },
  variable: {
    glyph: "variable",
    use: "表示模板变量",
  },
  video: {
    glyph: "video",
    use: "表示视频文件",
  },
  "view-columns": {
    glyph: "layout-columns",
    use: "切换为分栏视图",
  },
  "view-globe": {
    glyph: "cube-3d-sphere",
    use: "显示三维地球视图",
  },
  "view-grid": {
    glyph: "layout-grid",
    use: "切换到网格视图",
  },
  "view-list": {
    glyph: "layout-list",
    use: "切换到列表视图",
  },
  visible: {
    glyph: "eye",
    use: "表示内容当前可见",
  },
  wallpaper: {
    glyph: "photo",
    use: "配置背景壁纸",
  },
  wand: {
    glyph: "wand",
    use: "表示辅助配置操作",
  },
  warning: {
    glyph: "alert-triangle",
    use: "提示需要注意的问题",
  },
  webhook: {
    glyph: "webhook",
    use: "表示 Webhook 通知渠道",
  },
  "wifi-off": {
    glyph: "wifi-off",
    use: "表示网络不可用",
  },
  world: {
    glyph: "world",
    use: "表示全球或公开访问",
  },
  "world-check": {
    glyph: "world-check",
    use: "表示外网连通性通过",
  },
  "world-off": {
    glyph: "world-off",
    use: "表示地图或公网不可用",
  },
  "world-www": {
    glyph: "world-www",
    use: "表示网站地址",
  },
};
// Tabler Icons（MIT）按首字母分包，用到哪个字母才下载；数字开头的放在 0 包
const ICON_CHUNKS = {
  a: () => import("virtual:tabler-icons/a").then((m) => m.default),
  b: () => import("virtual:tabler-icons/b").then((m) => m.default),
  c: () => import("virtual:tabler-icons/c").then((m) => m.default),
  d: () => import("virtual:tabler-icons/d").then((m) => m.default),
  e: () => import("virtual:tabler-icons/e").then((m) => m.default),
  f: () => import("virtual:tabler-icons/f").then((m) => m.default),
  g: () => import("virtual:tabler-icons/g").then((m) => m.default),
  h: () => import("virtual:tabler-icons/h").then((m) => m.default),
  i: () => import("virtual:tabler-icons/i").then((m) => m.default),
  j: () => import("virtual:tabler-icons/j").then((m) => m.default),
  k: () => import("virtual:tabler-icons/k").then((m) => m.default),
  l: () => import("virtual:tabler-icons/l").then((m) => m.default),
  m: () => import("virtual:tabler-icons/m").then((m) => m.default),
  n: () => import("virtual:tabler-icons/n").then((m) => m.default),
  o: () => import("virtual:tabler-icons/o").then((m) => m.default),
  p: () => import("virtual:tabler-icons/p").then((m) => m.default),
  q: () => import("virtual:tabler-icons/q").then((m) => m.default),
  r: () => import("virtual:tabler-icons/r").then((m) => m.default),
  s: () => import("virtual:tabler-icons/s").then((m) => m.default),
  t: () => import("virtual:tabler-icons/t").then((m) => m.default),
  u: () => import("virtual:tabler-icons/u").then((m) => m.default),
  v: () => import("virtual:tabler-icons/v").then((m) => m.default),
  w: () => import("virtual:tabler-icons/w").then((m) => m.default),
  x: () => import("virtual:tabler-icons/x").then((m) => m.default),
  y: () => import("virtual:tabler-icons/y").then((m) => m.default),
  z: () => import("virtual:tabler-icons/z").then((m) => m.default),
  0: () => import("virtual:tabler-icons/0").then((m) => m.default),
};
const loadIconChunk = (e) => {
  if (ICON_CHUNKS[e]) {
    return ICON_CHUNKS[e]();
  }
  return Promise.resolve({});
};
const iconChunks = new Map();
export const icons = {
  async svg(e, p = {}) {
    let r = e.trim().toLowerCase().replace(/^ti-/, "").replaceAll("_", "-");
    if (!/^[a-z0-9][a-z0-9-]{0,100}$/.test(r)) {
      return null;
    }
    let t = ICON_ALIASES[r]?.glyph ?? r;
    let s = /^[a-z]/.test(t) ? t[0] : "0";
    let l = iconChunks.get(s);
    if (!l) {
      l = loadIconChunk(s);
      iconChunks.set(s, l);
      l.catch(() => iconChunks.delete(s));
    }
    let u = (
      await l.catch((c) => {
        throw toSdkError(c);
      })
    )[t];
    if (!u) {
      return null;
    }
    let h = typeof p.size === "number" && Number.isFinite(p.size) ? Math.max(1, Math.min(1024, p.size)) : 24;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${h}" height="${h}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${u}</svg>`;
  },
};
