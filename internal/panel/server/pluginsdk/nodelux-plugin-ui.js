/* Nodelux 插件页面 SDK v1（在插件自带的后台页面里引入；页面跑在不透明源 iframe 里，所有数据都经父页面的消息桥）。
 * 用法：
 *   <link rel="stylesheet" href="/plugin-ui-sdk/v1/kit.css">
 *   <script src="/plugin-ui-sdk/v1/nodelux-plugin-ui.js"></script>
 *   NodeluxPlugin.ready().then(async () => { const r = await NodeluxPlugin.api('GET', '/items'); ... });
 * 握手：脚本一加载就向父页面发 ready 事件并随手交出一个 MessagePort，之后所有请求与响应都走这个端口；
 *   端口属于本文档，页面一旦导航端口即失效，旧响应不会落到新文档。nonce 来自地址的 # 片段，只在握手时校验。
 * 契约：docs/开发/插件开发规范.md「界面贡献」。v1 冻结；破坏性改动走 v2 并行。
 */
(function (global) {
  'use strict';
  var VERSION = 1;
  // 片段：<nonce> 或 <nonce>;dark。亮暗在首帧前就定下来（color-scheme 与父页面不一致时 Chrome 会把 iframe 画成不透明白底）
  var fragment = (global.location.hash || '').replace(/^#/, '').split(';');
  var nonce = fragment[0];
  var inDrawer = fragment.includes('drawer');
  if (inDrawer) document.documentElement.dataset.pluginDisplay = 'drawer';
  (function presetScheme(dark) {
    var root = document.documentElement;
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.classList.toggle('dark', dark);
  })(fragment.indexOf('dark') > 0);
  var pending = {};
  var nextId = 1;
  var themeListeners = [];
  var readyPromise = null;
  var currentTheme = null;
  var channel = new MessageChannel();
  var port = channel.port1;

  // 超时的提示与类别：api 请求的读写按 HTTP 方法分，写请求没收到结果可能已执行（details.kind = 'unknown'），
  // 读请求只是没拿到数据（'network'）；其余桥方法超时只说请求超时。不把内部方法名（api、theme.get）显示给用户
  function timeoutError(method, params) {
    var httpMethod = method === 'api' && params && params.method ? String(params.method).toUpperCase() : '';
    var read = httpMethod === 'GET' || httpMethod === 'HEAD';
    if (httpMethod && !read) return Object.assign(new Error('未收到结果，操作可能已完成，请刷新后查看'), { code: 'PLUGIN_UI_TIMEOUT', details: { kind: 'unknown' } });
    if (read) return Object.assign(new Error('请求超时，数据未加载'), { code: 'PLUGIN_UI_TIMEOUT', details: { kind: 'network' } });
    return Object.assign(new Error('请求超时'), { code: 'PLUGIN_UI_TIMEOUT' });
  }

  function request(method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      var timer = setTimeout(function () {
        delete pending[id];
        reject(timeoutError(method, params));
      }, timeoutMs || 20000);
      pending[id] = { resolve: resolve, reject: reject, timer: timer };
      port.postMessage({ v: VERSION, t: 'req', id: id, method: method, params: params || {} });
    });
  }

  function applyTheme(theme) {
    if (!theme || typeof theme !== 'object') return;
    currentTheme = theme;
    var root = document.documentElement;
    var tokens = theme.tokens || {};
    Object.keys(tokens).forEach(function (name) {
      if (/^--[a-z][a-z0-9-]*$/.test(name)) root.style.setProperty(name, String(tokens[name]));
    });
    root.classList.toggle('dark', !!theme.dark);
    root.style.colorScheme = theme.dark ? 'dark' : 'light';
    root.setAttribute('data-glass', theme.glass ? 'on' : 'off');
    themeListeners.forEach(function (fn) { try { fn(theme); } catch (_) { /* 插件自己的错误不影响桥 */ } });
  }

  port.onmessage = function (event) {
    var m = event.data;
    if (!m || m.v !== VERSION) return;
    if (m.t === 'res') {
      var entry = pending[m.id];
      if (!entry) return;
      delete pending[m.id];
      clearTimeout(entry.timer);
      if (m.error) entry.reject(Object.assign(new Error(m.error.message || '请求失败'), { code: m.error.code, details: m.error.details, status: m.error.status }));
      else entry.resolve(m.result);
    } else if (m.t === 'evt') {
      if (m.name === 'theme.changed') applyTheme(m.data);
      if (m.name === 'viewport.changed' && m.data && Number.isFinite(m.data.top) && Number.isFinite(m.data.height)) {
        document.documentElement.style.setProperty('--ds-frame-visible-top', m.data.top + 'px');
        document.documentElement.style.setProperty('--ds-frame-visible-height', m.data.height + 'px');
      }
    }
  };

  // 握手：把端口交给父页面（只在这一次用 window.postMessage；父页面校验来源窗口与 nonce）
  global.parent.postMessage({ v: VERSION, t: 'evt', name: 'ready', nonce: nonce, data: {} }, '*', [channel.port2]);

  // 高度自适应：父页面按报上来的高度调 iframe，页面不出内滚动条
  var lastHeight = 0;
  function measure() {
    // 抽屉内的内容收起时也要缩回去。根节点的 scrollHeight 至少等于 iframe 当前视口高度。
    if (inDrawer && document.body) return Math.ceil(Math.max(document.body.offsetHeight, document.body.scrollHeight));
    return Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
  }
  function reportHeight() {
    var h = measure();
    if (h === lastHeight) return;
    lastHeight = h;
    port.postMessage({ v: VERSION, t: 'evt', name: 'resize', data: { height: h } });
  }
  function watchHeight() {
    if (global.ResizeObserver && document.body) new ResizeObserver(function () { reportHeight(); }).observe(document.body);
    reportHeight();
  }
  if (document.readyState === 'loading') global.addEventListener('DOMContentLoaded', watchHeight); else watchHeight();
  global.addEventListener('load', reportHeight);

  // 设计套件的下拉菜单（.ds-menu 里一个触发按钮加 .ds-menu__list，插件用 hidden 开合）由 SDK 定位：
  // 留在原地的绝对定位会被表格（圆角裁切）和 .ds-table-wrap（横向滚动）裁掉，表格最后一行的菜单整块点不到（工单 37）。
  // 打开时改成贴着触发按钮的固定定位，下方放不下而上方更宽裕时向上弹，滚动、改尺寸时跟着按钮；
  // Esc 与点菜单外只关菜单。判据与后台自己的下拉浮层一致（static/js/components/admin-dropdown-portal.js）。
  var MENU_GAP = 4;
  var MENU_EDGE = 4;
  function clamp(value, min, max) { return max < min ? min : Math.min(Math.max(value, min), max); }
  function openMenus() {
    return Array.prototype.filter.call(document.querySelectorAll('.ds-menu__list'), function (list) { return !list.hidden; });
  }
  function menuTrigger(list) {
    var menu = list.closest('.ds-menu');
    return menu ? menu.querySelector(':scope > :not(.ds-menu__list)') : null;
  }
  function placeMenu(list) {
    var trigger = menuTrigger(list);
    if (!trigger) return;
    var style = list.style;
    style.position = 'fixed';
    style.right = 'auto';
    style.bottom = 'auto';
    style.margin = '0';
    style.left = '0px';
    style.top = '0px';
    // 祖先带 transform / filter 时固定定位以它为准：先放到 (0,0) 量出实际原点，再换算
    var origin = list.getBoundingClientRect();
    var anchor = trigger.getBoundingClientRect();
    var viewportWidth = document.documentElement.clientWidth;
    var viewportHeight = global.innerHeight || document.documentElement.clientHeight;
    var spaceBelow = viewportHeight - anchor.bottom - MENU_EDGE;
    var spaceAbove = anchor.top - MENU_EDGE;
    var top = origin.height + MENU_GAP > spaceBelow && spaceAbove > spaceBelow ? anchor.top - MENU_GAP - origin.height : anchor.bottom + MENU_GAP;
    var left = clamp(anchor.right - origin.width, MENU_EDGE, viewportWidth - origin.width - MENU_EDGE);
    top = clamp(top, MENU_EDGE, viewportHeight - origin.height - MENU_EDGE);
    style.left = Math.round(left - origin.left) + 'px';
    style.top = Math.round(top - origin.top) + 'px';
  }
  function placeOpenMenus() { openMenus().forEach(placeMenu); }
  // 弹窗是 fixed 定位，不撑高文档：页面内容很少时外层的框只有一两百像素高，弹窗会被挤成一条缝。
  // 弹窗开着时把文档撑到装得下弹窗内容的高度（上限 900px，更长的在弹窗内滚动），关掉后还原。
  function fitFrameToModal() {
    var root = document.documentElement;
    var need = 0;
    document.querySelectorAll('.ds-modal:not([hidden]) .ds-modal__panel').forEach(function (panel) {
      var h = 50; // 弹窗上下留白与边框
      Array.prototype.forEach.call(panel.children, function (child) { h += child.classList.contains('ds-modal__body') ? child.scrollHeight : child.offsetHeight; });
      if (h > need) need = h;
    });
    var next = need ? Math.min(need, 900) + 'px' : '';
    if (root.style.minHeight === next) return;
    root.style.minHeight = next;
    reportHeight();
  }
  if (global.MutationObserver) {
    // 插件改 hidden 是同步的，观察回调在同一轮绘制前执行，菜单不会先在原地闪一下
    let modalVisible = false;
    new MutationObserver(function () {
      placeOpenMenus();
      if (inDrawer) return;
      var visible = !!document.querySelector('.ds-modal:not([hidden])');
      fitFrameToModal();
      if (modalVisible !== visible) {
        modalVisible = visible;
        port.postMessage({ v: VERSION, t: 'evt', name: 'modal.visible', data: { open: visible } });
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  }
  global.addEventListener('resize', placeOpenMenus);
  global.addEventListener('scroll', placeOpenMenus, true);
  global.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    var open = openMenus();
    if (!open.length) return;
    var focusInside = open.some(function (list) { return list.contains(document.activeElement); });
    open.forEach(function (list) { list.hidden = true; });
    event.preventDefault();
    event.stopPropagation();
    var trigger = menuTrigger(open[0]);
    if (focusInside && trigger && typeof trigger.focus === 'function') trigger.focus();
  }, true);
  document.addEventListener('pointerdown', function (event) {
    openMenus().forEach(function (list) {
      var menu = list.closest('.ds-menu');
      if (menu && !menu.contains(event.target)) list.hidden = true;
    });
  }, true);

  var NodeluxPlugin = {
    version: VERSION,
    /** 桥就绪并拿到主题；返回主题对象 { tokens, dark, glass } */
    ready: function () {
      if (readyPromise) return readyPromise;
      readyPromise = request('theme.get', {}).then(function (theme) { applyTheme(theme); return theme; });
      return readyPromise;
    },
    /** 调本插件的后台接口：父页面代办到 /api/plugins/<id><path>，返回 { status, json }；非 2xx 不抛，调用方自己看 status */
    api: function (method, path, options) {
      options = options || {};
      return request('api', { method: String(method || 'GET').toUpperCase(), path: String(path || '/'), query: options.query || null, body: options.body === undefined ? null : options.body }, options.timeoutMs || 30000);
    },
    toast: function (text, tone) { return request('toast', { text: String(text), tone: tone || 'info' }); },
    // 确认框等用户自己决定，不按 20 秒的请求超时处理（否则用户读得慢时，对话框还开着、结果却已被判超时）
    confirm: function (options) { return request('confirm', options || {}, 10 * 60 * 1000); },
    navigate: function (href) { return request('navigate', { href: String(href) }); },
    /** 不传：按当前文档高度重新上报，返回量到的像素数；传 height：返回 { height }（父页面实际采用的高度） */
    resize: function (height) {
      if (height === undefined) { lastHeight = 0; reportHeight(); return Promise.resolve(lastHeight); }
      return request('resize', { height: Number(height) });
    },
    theme: function () { return currentTheme; },
    onTheme: function (fn) { if (typeof fn === 'function') themeListeners.push(fn); return function () { themeListeners = themeListeners.filter(function (f) { return f !== fn; }); }; }
  };
  if (inDrawer) {
    global.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        port.postMessage({ v: VERSION, t: 'evt', name: 'drawer.dismiss' });
      }
    });
  }
  global.NodeluxPlugin = NodeluxPlugin;
})(window);
