// 故障检查：页面正常打开后，让保存、删除、发送这类请求失败，看界面有没有如实告诉用户。
// 只拦会改数据的请求（POST / PUT / PATCH / DELETE），真正的面板一次都收不到，所以删除、清空也能放心点。
// 用法：node fault.js <面板地址> <密码> <页面1,页面2…>
// 环境变量 FAULT 选故障，空格分开，不填就是前五种：
//   abort 断网 / e500 面板报错 / e502 反向代理返回的错误网页 / slow 10 秒才返回，中间再点一次 / expired 登录过期 / read 打开页面时读数据失败
// WORKERS 同时开几个窗口；LIMIT_MS 最多跑多久；OUT 结果和截图放哪个文件夹
// 输出：OP 每个操作在各种故障下看到的提示；MISS 点了提交但没发出请求的（没测到）；API 拦到过的接口；FOUND 有问题的
const { launch, context } = require('./browser');
const fs = require('fs');
const [,, BASE0, PASS, PAGES] = process.argv, front = /^(home|stat|tell|admin\d+)$/.test(PAGES) && require(PAGES === 'tell' ? './fault-tell' : !PAGES.startsWith('admin') ? './fault-front' : Number(PAGES.slice(5)) > 6 ? './fault-more' : './fault-admin'), OPT = front?.opts?.[PAGES] || {}; // 这几组有专门的起点
const BASE = OPT.localhost ? BASE0.replace('127.0.0.1', 'localhost') : BASE0; // 通行密钥不能用 IP 地址
const LIMIT = Number(process.env.LIMIT_MS || 13 * 60000), T0 = Date.now(), left = () => LIMIT - (Date.now() - T0);
const KINDS = (process.env.FAULT || 'abort e500 e502 slow expired').split(/\s+/).filter(Boolean), PROBE = KINDS.find((k) => k !== 'read' && k !== 'slow') || 'abort';
const WORKERS = Number(process.env.WORKERS || 4), OUT = process.env.OUT || 'out', SLOW = 10000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CN = { abort: '断网', e500: '面板报错', e502: '反代报错', slow: '很慢', expired: '登录过期', read: '读取失败', ok: '对' };
const json = (status, o) => ({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ success: false, ...o, timestamp: new Date().toISOString() }) });
const E500 = () => json(500, { message: '保存失败', errorCode: 'SAVE_FAILED' });
const E502 = () => ({ status: 502, contentType: 'text/html', body: '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n' });
const refresh = (r) => r.request().url().includes('/api/auth/refresh');
// 不是 GET、其实只是查数据或试算影响范围的，不拦（「预估可清理量」是站长自己点的，照样拦）
const QUERY = (r) => { const u = r.url(); let b = ''; try { b = r.postData() || ''; } catch {} return /\/verify-2fa\/status$|\/reauth\/status$|\/api\/monitor\/batch-network-summary|\/traffic-preview(\?|$)|\/(orphan-)?stats(\?|$)|[?&]dryRun=true/.test(u) || (/"dryRun":\s*true/.test(b) && !/storage\/cleanup/.test(u)); };
const FAULTS = {
  abort: (r) => r.abort('internetdisconnected'),
  e500: (r) => r.fulfill(E500()),
  e502: (r) => r.fulfill(E502()),
  slow: async (r) => { await sleep(SLOW); await r.fulfill(E500()); },
  expired: (r) => r.fulfill(refresh(r) ? json(401, { message: '登录已过期，请重新登录', errorCode: 'AUTH_EXPIRED' }) : json(401, { message: '未授权', errorCode: 'AUTH_REQUIRED' })),
};

// ---------- 在页面里用的 ----------
const inpage = () => {
  if (window.__f) return;
  const SEL = 'button,[role=button],[role=tab],[role=switch],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=radio],[role=checkbox],input[type=checkbox],input[type=radio],summary,a[href^="#"]';
  const clean = (t) => String(t || '').trim().replace(/\s+/g, ' ');
  const box = (e) => (e.tagName === 'INPUT' && /^(checkbox|radio)$/.test(e.type) && e.labels?.[0]) || e;
  const vis = (e) => { const b = box(e), r = b.getBoundingClientRect(), c = getComputedStyle(b); return b.checkVisibility() && r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && c.pointerEvents !== 'none'; };
  const roleOf = (e) => e.getAttribute('role') || (e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase());
  const nameOf = (e) => clean(e.getAttribute('aria-label') || e.innerText || box(e).innerText || e.title || e.getAttribute('data-tooltip')).slice(0, 60);
  const off = (e) => !!e.disabled || e.getAttribute('aria-disabled') === 'true';
  const on = (e) => (e.tagName === 'INPUT' ? String(e.checked) : e.getAttribute('aria-checked') ?? e.getAttribute('aria-pressed') ?? '');
  const floats = (e) => { for (let x = e, i = 0; x && i < 4; x = x.parentElement, i++) if (/^(absolute|fixed)$/.test(getComputedStyle(x).position)) return true; return false; }; // 直接铺在页面里的列表不算弹出来的
  const layer = () => {
    const d = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter(vis), m = [...document.querySelectorAll('[role=menu],[role=listbox]')].filter((e) => vis(e) && floats(e));
    return { d, m, root: m.at(-1) || d.at(-1) || (/^\/admin\/(?!dashboard)/.test(location.pathname) && document.querySelector('main')) || document.body };
  };
  const items = () => {
    const seen = {}, out = [];
    for (const e of layer().root.querySelectorAll(SEL)) {
      if (e.closest('.ds-toasts') || !vis(e)) continue;
      const it = { role: roleOf(e), name: nameOf(e), off: off(e), on: on(e), el: e }, k = it.role + '|' + it.name + '|' + it.off;
      it.nth = seen[k] = (seen[k] ?? -1) + 1; out.push(it);
    }
    return out;
  };
  const find = (it, any) => items().filter((x) => x.role === it.role && x.name === it.name && (any || !x.off))[it.nth]?.el;
  const look = () => {
    const l = layer(), t = l.m.at(-1) || l.d.at(-1);
    return { dialogs: l.d.length, pops: l.m.length, title: t ? clean(t.getAttribute('aria-label') || document.getElementById(t.getAttribute('aria-labelledby') || '')?.innerText || '') : '', url: location.pathname, items: items().map(({ el, ...x }) => x), order: [...l.root.querySelectorAll('[draggable=true]')].filter(vis).map((e) => clean(e.innerText).slice(0, 24)) };
  };
  const lab = (e) => clean(e.getAttribute('aria-label') || (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText) || e.closest('label')?.innerText || e.closest('.admin-form-field')?.querySelector('label')?.innerText || e.placeholder || e.name).slice(0, 50);
  const fields = () => {
    const l = layer(), root = l.d.at(-1) || document.querySelector('main') || document.body, cnt = {}, out = [];
    for (const e of root.querySelectorAll('[role=combobox],[role=switch],input,textarea,select')) {
      const inp = e.tagName === 'INPUT', role = e.getAttribute('role');
      if ((e.type !== 'file' && !vis(e)) || e.disabled || e.readOnly || (inp && /^(hidden|search|submit|button|image|reset)$/.test(e.type))) continue;
      const kind = role === 'switch' ? 'switch' : role === 'combobox' && !inp ? 'select' : e.tagName === 'SELECT' ? 'native' : inp && /^(checkbox|radio|file|date|time|datetime-local|color|range|password)$/.test(e.type) ? e.type : e.type === 'number' || /^(numeric|decimal)$/.test(e.inputMode) ? 'number' : 'text';
      let k = lab(e) || '(没有名字)'; cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > 1) k += ' #' + cnt[k];
      e.setAttribute('data-ff', k);
      out.push({ k, kind, tag: e.tagName, type: e.type, ph: e.placeholder || '', id: e.id || e.name || '', min: e.min || '', max: e.max || '', step: e.step || '', must: e.required || e.getAttribute('aria-required') === 'true' || /[*＊]/.test(k), value: kind === 'switch' ? e.getAttribute('aria-checked') : kind === 'checkbox' || kind === 'radio' ? String(e.checked) : kind === 'select' ? clean(e.innerText) : e.value });
    }
    return out;
  };
  const lines = () => document.body.innerText.split('\n').map(clean).filter((t) => t && t.length < 500);
  const offs = () => document.querySelectorAll('button:disabled,input:disabled,textarea:disabled,select:disabled,fieldset:disabled,[aria-disabled=true]').length;
  const spins = () => [...document.querySelectorAll('.animate-spin,[aria-busy=true]')].filter(vis), spin = () => spins().length;
  const skel = () => [...document.querySelectorAll('[class*=skel],.ds-state-lines')].filter(vis).length;
  const sample = () => {
    const s = window.__s; if (!s) return;
    document.querySelectorAll('.ds-toast').forEach((e) => { const k = e.dataset.type + '|' + clean(e.querySelector('span')?.innerText || e.innerText); if (!s.toasts.includes(k)) s.toasts.push(k); });
    for (const t of lines()) if (!s.base.has(t)) s.fresh.add(t);
  };
  // 页面发出去、还没等到结果的请求：按钮一直转圈时，分得清是界面没说，还是测试环境把请求弄丢了
  const real = window.fetch, waits = new Map(); let no = 0;
  window.fetch = function (x, o) { const id = ++no, q = real.apply(this, arguments), off1 = () => waits.delete(id); waits.set(id, String(o?.method || x?.method || 'GET').toUpperCase() + ' ' + String(x?.url || x).replace(location.origin, '').split('?')[0]); q.then(off1, off1); return q; };
  window.__f = {
    look, fields, waits: () => [...waits.values()],
    click: (it) => { const e = find(it); if (!e) return false; box(e).scrollIntoView({ block: 'center' }); e.focus?.({ preventScroll: true }); window.__last = e; window.__exp = e.getAttribute('aria-expanded'); e.click(); return true; },
    again: () => { const e = window.__last; if (!e?.isConnected) return 'gone'; if (off(e)) return 'off'; const d = layer().d.at(-1); if (d && !d.contains(e)) return 'covered'; e.click(); return 'clicked'; }, // 被弹窗盖住的，真的用户点不到
    begin: () => { // 记下点之前的样子，之后每 0.2 秒看一次有没有新文字、新提示
      document.querySelectorAll('.ds-toast button').forEach((b) => b.click());
      clearInterval(window.__s?.timer);
      return new Promise((r) => setTimeout(() => {
        window.__s = { base: new Set(lines()), fresh: new Set(), toasts: [], spin: spin() }; window.__s.timer = setInterval(sample, 200);
        r({ look: look(), fields: fields(), spin: window.__s.spin, offs: offs(), skel: skel() });
      }, 60));
    },
    pending: () => { sample(); const e = window.__last; return { off: !!e?.isConnected && off(e), gone: !e?.isConnected, busy: spin(), skel: skel(), offs: offs(), fresh: [...window.__s.fresh].slice(0, 40) }; },
    end: (it) => {
      sample(); const s = window.__s; clearInterval(s.timer);
      const e = window.__last?.isConnected ? window.__last : it && find(it, true), now = new Set(lines());
      return { waits: [...waits.values()].filter((t) => !/^GET /.test(t)), look: look(), fields: fields(), spin: spin(), toasts: s.toasts, fresh: [...s.fresh], still: [...s.fresh].filter((t) => now.has(t)), where: spins().map((x) => clean(x.closest('button,[role=dialog],section,tr,li')?.innerText || x.parentElement?.innerText || x.className).slice(0, 40)).slice(0, 3), stuck: [...document.querySelectorAll('[role=status],[role=alert],.ds-banner')].some((x) => vis(x) && !x.closest('.ds-toast') && /失败|未收到|未执行|没有完成/.test(x.innerText) && [...x.querySelectorAll('button')].some((y) => /重试/.test(y.innerText))), me: e ? { off: off(e), on: on(e), busy: e.getAttribute('aria-busy') === 'true' || !!e.querySelector('.animate-spin') } : null, url: location.pathname };
    },
  };
};

// ---------- 判断 ----------
const FAIL = /失败|未收到|无法|不能|没有?保存|未保存|未完成|未执行|未生效|失效|过期|重新登录|出错|错误|异常|断开|断网|超时|稍后|重试|未加载|未通过/;
const LOGIN = /重新登录|登录(状态)?已?(失效|过期)|未登录|请(先)?登录/;
const NET = /未收到|没收到|无法连接|连不上|网络|断网|断开|中断|超时|没有响应|无响应/;
const DONE = /(已|成功)(保存|删除|更新|创建|添加|新增|启用|停用|关闭|开启|发送|提交|应用|生成|重置|清空|撤销|恢复|安装|卸载|批准|忽略|执行|修改|导入|导出|上传|移动|续费|切换|绑定|解绑|设为|生效|完成|取消)|(保存|删除|更新|创建|添加|发送|提交|操作|设置|安装|连接|测试|修改|导入|上传|执行|重置|启动|验证)成功/;
const RAW = /failed to fetch|fetch failed|networkerror|load failed|unexpected (token|end)|not valid json|<html|bad gateway|internal server|unauthorized|typeerror|undefined|\[object|\bNaN\b|\bnull\b|aborted|timeouterror|\btimeout\b|(请求失败|HTTP|status)[:： ]*\d{3}|[（(：: ](401|403|500|502|503)([）)]|$)/i;
const TOGGLE = /^(switch|checkbox|radio|menuitemradio|menuitemcheckbox)$/, CONTROL = /^(select|native|switch|checkbox|radio)$/;
const judge = (kind, act, b, a, reqs, more) => {
  const bad = [], toast = a.toasts.map((t) => ({ type: t.slice(0, t.indexOf('|')), text: t.slice(t.indexOf('|') + 1) }));
  const words = [...new Set([...toast.filter((t) => t.type !== 'success').map((t) => t.text), ...a.fresh.filter((t) => FAIL.test(t))])];
  const said = words.filter((t) => FAIL.test(t) || toast.some((x) => x.text === t)), toLogin = a.url === '/login';
  if (kind === 'expired') { if (!toLogin && !said.some((t) => LOGIN.test(t))) bad.push([said.length ? '没说要重新登录' : '没有失败提示', said.slice(0, 3).join('；') || '什么都没显示']); }
  else if (!said.length) bad.push(['没有失败提示', '什么都没显示']);
  else if ((kind === 'abort' || kind === 'e502') && !said.some((t) => NET.test(t) || /读取失败，可重试/.test(t))) bad.push(['没说是没连上', said.slice(0, 3).join('；')]);
  const ok = [...toast.filter((t) => t.type === 'success').map((t) => t.text), ...a.still.filter((t) => DONE.test(t) && !FAIL.test(t) && !/可能已|已(删除|停用|启用)的?(节点|服务器)|已[^，。；]{2,4}的|已(启用|停用|关闭|开启|绑定)|已[^，。；\d]{2,4} ?0 ?[台个条项]/.test(t))]; // 后面几个是在说现在的状态、或者说一台都没成，不是说刚才成功了
  if (ok.length) bad.push(['误报成功', [...new Set(ok)].slice(0, 3).join('；')]);
  const raw = [...new Set([...toast.map((t) => t.text), ...a.fresh])].filter((t) => RAW.test(t));
  if (raw.length) bad.push(['看不懂的提示', raw.slice(0, 2).join('；')]);
  const odd = said.filter((t) => /失败失败|失败未加载|失败没有完成|失败未执行/.test(t)); if (odd.length) bad.push(['提示不通顺', odd.slice(0, 2).join('；')]);
  if (!a.stuck && act.x && TOGGLE.test(act.x.role) && a.me && a.me.on !== act.x.on) bad.push(['开关没退回', `原来 ${act.x.on}，失败后是 ${a.me.on}`]);
  if (!a.stuck && act.f && CONTROL.test(act.f.kind)) { const now = a.fields.find((f) => f.k === act.f.k); if (now && now.value !== act.f.value) bad.push(['开关没退回', `「${act.f.k}」原来 ${act.f.value}，失败后是 ${now.value}`]); }
  if (!toLogin && a.me && (a.me.busy || (a.me.off && !act.x?.off))) bad.push(['按钮一直点不了', a.me.busy ? '还在转圈' : '还是灰的']);
  else if (!toLogin && a.spin > b.spin && !a.where.some((t) => /正在确认恢复状态/.test(t))) bad.push(['一直转圈', `点之前 ${b.spin} 处，现在 ${a.spin} 处：${a.where.join('｜')}`]);
  if (act.d && a.look.order.join('|') !== b.look.order.join('|')) bad.push(['顺序没退回', `原来 ${b.look.order.slice(0, 3).join('、')}；失败后 ${a.look.order.slice(0, 3).join('、')}`]);
  const typed = (more.mid || b.fields).filter((f) => /^(text|number|password|date|time|datetime-local)$/.test(f.kind) && f.value); // 和刚点完、还没收到结果时比
  if (!toLogin && a.look.dialogs < b.look.dialogs && b.look.dialogs && typed.length && more.filled) bad.push(['弹窗自己关了', `填好的 ${typed.length} 项没了`]);
  else if (!toLogin && act.x && more.filled) { const lost = typed.filter((f) => { const n = a.fields.find((y) => y.k === f.k); return n && n.value !== f.value; }); if (lost.length) bad.push(['填的内容变了', lost.slice(0, 3).map((f) => `「${f.k}」${f.value} → ${a.fields.find((y) => y.k === f.k).value}`).join('；')]); }
  if (kind === 'slow') {
    const cnt = {}; for (const r of reqs) { const k = r.m + ' ' + r.path + ' ' + r.body; cnt[k] = (cnt[k] || 0) + 1; }
    const twice = Object.entries(cnt).filter(([, n]) => n > 1); if (twice.length) bad.push(['连点两次发了两次', twice.map(([k, n]) => `${k.slice(0, 160)} ×${n}`).join('；')]);
    const w = more.pending; if (w && !w.off && !w.gone && w.busy <= b.spin && w.skel <= b.skel && w.offs <= b.offs && !w.fresh.some((t) => /正在|即将|中…|中\.\.\.|稍候|稍等|加载|读取中/.test(t))) bad.push(['等的时候没有提示', '按钮没变灰，也没有「正在…」']);
  }
  return { said: said.slice(0, 4), toLogin, bad };
};

// ---------- 状态和动作 ----------
const SKIP = /退出|登出|注销|^(关闭|取消|返回|收起|上一步|关闭弹窗|关闭抽屉|继续编辑|放弃修改|打开导航|收起导航)$/;
const SUBMIT = /保存|创建|添加|新增|新建|确定|确认|应用|提交|更新|生成|发送|测试|检测|检查|导入|安装|启用|停用|验证|解锁|下一步|继续|开始|执行|运行|删除|清空|清除|重置|恢复|切换|绑定|续费|批准|设为|修改|替换|部署|连接|升级|上传|备份|迁移|登录|发布|同步/;
const SEEDS = /香港机|东京机|离线机|公网机|二号机|上海电信|本机网页|坏线路联通|国内探测|脚本任务|CPU 测试|示例商家|我的脚本|查看负载|测试分享|runner[\w-]*|fv-az[\w-]*/g;
const norm = (t) => t.replace(SEEDS, '#').replace(/\d+(\.\d+)?/g, '0').replace(/[↑↓]|升序|降序/g, '');
const keyOf = (x) => x.role + '|' + norm(x.name);
const sigOf = (s) => s.dialogs + '|' + s.pops + '|' + norm(s.title) + '|' + [...new Set(s.items.map(keyOf))].sort().join(',');
const label = (path) => path.map((x) => (x.fill ? '填表' : x.file ? '选文件' : x.set ? '填 ' + (typeof x.to === 'function' ? '新的登录码' : x.to || '勾选') : x.wait || x.ready ? '等内容出来' : x.pick ? '点 ' + x.pick : x.re ? String(x.re).replace(/[\^$/]/g, '') : x.name || (x.css ? x.css.replace(/.*=|["\]]/g, '') : `(没有名字的 ${x.role})`))).join(' → ') || '整页';
const found = [], ops = [], miss = [], notes = [], apis = {}, doneKeys = new Set(), seenStates = new Set(); const states = []; let shots = 0, badShots = 0, clicks = 0;
const FILE = { name: 'test.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };

class Win { // 一个窗口：记着正在发的请求，出故障时拦请求
  async init(b, state, { base, key } = {}) { // base 另外起的面板；key 装一个虚拟的通行密钥，true 是空的
    this.base = base || BASE; this.ctx = await context(b, { viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['clipboard-read', 'clipboard-write'], ...(state ? { storageState: state } : {}) });
    await this.ctx.addInitScript(inpage);
    const p = this.p = await this.ctx.newPage(); p.setDefaultTimeout(8000); if (key) await this.key(key); this.fly = new Set(); this.reqs = []; this.at = ['', '打开页面'];
    this.ctx.on('page', (q) => { if (q !== p) q.close().catch(() => {}); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    p.on('filechooser', async (c) => { const ext = ((await c.element().getAttribute('accept').catch(() => '')) || '.png').match(/\.(zip|json|db|css|png|gz|sql|txt|nlxp?)\b/i)?.[0] || '.png'; await c.setFiles({ ...FILE, name: 'test' + ext, mimeType: ext === '.png' ? 'image/png' : 'application/octet-stream' }).catch(() => {}); });
    p.on('pageerror', (e) => found.push({ page: this.at[0], path: this.at[1], kind: '脚本错误', detail: e.message + ' ' + (e.stack || '').split('\n')[1] }));
    p.on('request', (r) => {
      if (!/^(xhr|fetch|other|ping)$/.test(r.resourceType()) || !r.url().startsWith(this.base)) return;
      this.fly.add(r); const m = r.method(), path = r.url().slice(this.base.length).split('?')[0];
      if (!/^(GET|HEAD|OPTIONS)$/.test(m) && !refresh({ request: () => r }) && !QUERY(r) && !this.pass?.test(path)) { let body = ''; try { body = (r.postData() || '').slice(0, 3000); } catch {} this.reqs.push({ r, m, path, body, t: Date.now(), done: false }); }
    });
    const end = (r) => { this.fly.delete(r); const q = this.reqs.find((x) => x.r === r); if (q) { q.done = true; q.end = Date.now(); } };
    p.on('requestfinished', end); p.on('requestfailed', end);
    return this;
  }
  async arm(kind, reads) {
    await this.p.route((u) => u.href.startsWith(this.base), async (route) => {
      const r = route.request(), read = /^(GET|HEAD|OPTIONS)$/.test(r.method()); if (this.pass?.test(r.url().split('?')[0])) return route.continue().catch(() => {});
      if (read ? !reads || !/^(xhr|fetch)$/.test(r.resourceType()) : !reads && QUERY(r)) return route.continue().catch(() => {});
      if (!reads) await sleep(300); // 真的网络也要等一下才失败
      await FAULTS[kind](route).catch(() => {});
    });
  }
  async key(cred) { // 虚拟的通行密钥：点了就当作按过指纹
    const c = this.cdp = await this.ctx.newCDPSession(this.p); await c.send('WebAuthn.enable');
    this.aid = (await c.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })).authenticatorId;
    if (cred !== true) await c.send('WebAuthn.addCredential', { authenticatorId: this.aid, credential: cred });
  }
  async disarm() { await this.p.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {}); }
  async quiet(ms, max = 3000) { // 等请求都结束
    await sleep(ms); const t = Date.now(); let idle = 0;
    while (Date.now() - t < max && idle < 250) { idle = this.fly.size ? 0 : idle + 50; await sleep(50); }
  }
  run(fn, arg) { return this.p.evaluate(fn, arg); }
  look() { return this.run(() => window.__f.look()).catch(() => ({ dialogs: 0, pops: 0, title: '', url: '', items: [], order: [] })); }
  async open(u) {
    await this.disarm(); this.fly.clear();
    if (!u.startsWith('/admin')) await this.run(() => { try { sessionStorage.clear(); localStorage.clear(); } catch {} }).catch(() => {});
    await this.p.goto('about:blank').catch(() => {});
    await this.p.goto(this.base + u, { waitUntil: 'load', timeout: 30000 }).catch(() => {});
    let last = '', same = 0; for (let i = 0; i < 40 && same < 3; i++) { await sleep(200); const s = await this.look(), k = sigOf(s); same = s.items.length && k === last && !this.fly.size ? same + 1 : 0; last = k; }
  }
  async go(u, path) {
    this.at = [u, label(path)]; await this.before?.(); await this.open(u);
    for (const x of path) {
      if (x.fill) { await this.arm('abort'); await this.fill(x.fill); await sleep(700); await this.disarm(); continue; } // 有的项一改就存，填表时也拦着
      if (x.wait) { await this.p.waitForFunction((r) => new RegExp(r).test(document.body.innerText), x.wait.source, { timeout: 12000 }).catch(() => {}); continue; }
      if (x.file) { await this.p.locator(x.file).first().setInputFiles(FILE, { timeout: 5000 }).catch(() => {}); await sleep(400); continue; }
      if (x.set) { const e = this.p.locator(x.set).first(); await (x.check ? e.evaluate((n) => n.click()) : e.fill(typeof x.to === 'function' ? x.to() : x.to, { timeout: 5000 })).catch(() => {}); await sleep(200); continue; }
      if (x.pick) { await this.p.locator(x.pick).first().click({ timeout: 8000 }).catch(() => {}); await this.quiet(400); continue; }
      if (x.ready) { for (let i = 0; i < 24 && !(await this.look()).items.some((y) => !y.off && x.ready.test(y.name)); i++) await sleep(500); continue; }
      if (x.css) { const ok = await this.p.waitForSelector(x.css, { state: 'attached', timeout: 8000 }).then((e) => e.evaluate((n) => { n.click(); return true; })).catch(() => false); if (!ok) return this.lost(x); await this.quiet(400); continue; }
      let it = x; if (x.re) for (let i = 0; i < 12; i++) { it = (await this.look()).items.filter((y) => !y.off && x.re.test(y.name))[x.nth || 0]; if (it) break; await sleep(500); } // 有的按钮要等数据回来才有
      if (!it || !(await this.run((y) => window.__f.click(y), it))) return this.lost(x);
      await this.quiet(250); if (await this.run(() => { const e = window.__last; if (!e?.isConnected || window.__exp !== 'false' || e.getAttribute('aria-expanded') !== 'false') return false; e.click(); return true; }).catch(() => false)) await this.quiet(250); // 菜单没打开（页面刚好重画）就再点一下
      await this.p.waitForFunction(() => !document.documentElement.dataset.dsTabTransition, null, { timeout: 1500 }).catch(() => {});
    }
    return true;
  }
  async lost(x) { if (x.re || x.css) this.why = `找不到 ${x.re || x.css}，页面上有：` + (await this.look()).items.map((y) => y.name + (y.off ? '（灰）' : '')).slice(0, 40).join('、'); return false; }
  loc(k) { return this.p.locator(`[data-ff="${k.replace(/["\\]/g, '\\$&')}"]`).last(); }
  // 把一项改成另一个说得过去的值
  async change(f) {
    const e = this.loc(f.k), o = { timeout: 1500 };
    if (/^(switch|checkbox|radio)$/.test(f.kind)) return e.click({ ...o, force: true }).catch(() => e.evaluate((x) => x.click()).catch(() => {}));
    if (f.kind === 'select') { await e.click(o).catch(() => {}); await sleep(250); return this.p.locator('[role=listbox] [role=option][aria-selected=false]:not([aria-disabled=true]):not([disabled])').first().click(o).catch(() => this.p.keyboard.press('Escape').catch(() => {})); }
    if (f.kind === 'native') return e.selectOption({ index: 1 }, o).catch(() => {});
    if (f.kind === 'file') return e.setInputFiles(FILE, o).catch(() => {});
    await e.fill(this.guess(f), o).catch(() => {}); await e.blur(o).catch(() => {});
  }
  guess(f) {
    const t = [f.k, f.ph, f.id].join(' '), v = f.value, eg = (f.ph.match(/(?:例如|比如|如)[:： ]*([^\s，,、；。）)]+)/) || [])[1];
    if (f.kind === 'date') return '2027-06-15'; if (f.kind === 'time') return '05:30'; if (f.kind === 'datetime-local') return '2027-06-15T05:30'; if (f.kind === 'color') return '#336699';
    if (f.kind === 'range') return String(Number(v) > Number(f.min || 0) ? f.min || 0 : f.max || 100);
    if (/动态码|验证码/.test(t)) return '123456';
    if (f.kind === 'password' || /密码|口令/.test(t)) return PASS;
    if (f.kind === 'number' || (v && /^\d+$/.test(v) && v.length < 7)) { const n = Number(v || f.min || (/端口|port/i.test(t) ? 2222 : 1)), st = Number(f.step) || 1; return String(!v ? n : n + st <= (f.max === '' ? Infinity : Number(f.max)) ? n + st : n - st); }
    if (v) return /^https?:/.test(v) ? v.replace(/\/?$/, '/t') : /@/.test(v) ? 'x' + v : f.tag === 'TEXTAREA' && /^[[{]/.test(v.trim()) ? v + ' ' : /主机|IP|host|域名|cron|表达式/i.test(t) ? v : v + '2';
    if (/cron|表达式/i.test(t)) return '0 3 * * *'; if (/邮箱|邮件|@|mail/i.test(t)) return 'x@example.com';
    if (/^https?:/.test(f.ph) || /网址|链接|URL|https?:/i.test(t)) return 'https://example.com/t';
    if (/网段|CIDR/i.test(t)) return '10.0.0.0/8'; if (/主机|IP|host/i.test(t)) return '127.0.0.9'; if (/域名|domain/i.test(t)) return 't.example.com';
    if (/token|密钥|secret|key/i.test(t)) return '123456:TEST-abcdefghijklmnopqrstuvwxyz012345'; if (/JSON/i.test(t)) return '{}';
    return eg && eg.length > 1 && eg.length < 40 ? eg : '测试2';
  }
  // 填表：one 只改一项；must 把必填的空项填上；all 所有空项都填上，顺带改一项
  async fill(mode) {
    const ask = await this.run(() => [...document.querySelectorAll('[role=dialog],dialog[open]')].at(-1)?.innerText || '').catch(() => '');
    const word = ask.match(/输入[^「“"]{0,14}[「“"]([^」”"]+)[」”"]|输入 ?([A-Z]{4,})/), fs1 = (await this.run(() => window.__f.fields()).catch(() => [])).filter((f) => !/搜索|筛选|全选|关键字|关键词/.test(f.k + f.ph));
    const type = (f) => (word && f.kind === 'text' && !f.value ? this.loc(f.k).fill(word[1] || word[2], { timeout: 1500 }).catch(() => {}) : this.change(f));
    const text = fs1.filter((f) => /^(text|password|number|date|time|datetime-local)$/.test(f.kind)), empty = text.filter((f) => !f.value);
    if (mode === 'one') { const f = text.find((x) => x.value && x.kind === 'text' && !/主机|IP|host|cron|表达式|域名|JSON/i.test(x.k + x.ph + x.id)) || fs1.find((x) => x.kind === 'number' && x.value) || empty[0] || fs1.find((x) => /^(switch|checkbox|select)$/.test(x.kind)); if (f) await type(f); }
    else {
      for (const f of mode === 'must' ? empty.filter((x) => x.must) : empty) await type(f);
      if (mode === 'all') { for (const f of fs1.filter((x) => x.kind === 'select' && /选择|请选/.test(x.value)).slice(0, 4)) await this.change(f); const f = fs1.find((x) => x.kind === 'file'); if (f) await this.change(f); }
    }
    await this.quiet(250, 1500);
  }
}

const shot = async (w, name) => { if (shots >= 40 || badShots > 2) return ''; const f = `${String(++shots).padStart(3, '0')}-${name}.jpg`; await w.p.screenshot({ path: `${OUT}/${f}`, type: 'jpeg', quality: 45, timeout: 4000 }).catch(() => { badShots++; }); return f; };

// 让请求按 kind 出故障，做一次动作，回报看到了什么；没有发出会改数据的请求就返回 null
async function once(w, act, kind, more = {}) {
  const b = await w.run(() => window.__f.begin()).catch(() => null); if (!b) return { gone: true };
  w.reqs = []; await w.arm(kind); clicks++;
  try {
    if (act.x) { if (!(await w.run((it) => window.__f.click(it), act.x))) return { gone: true }; }
    else if (act.d) { const r = w.p.locator((b.look.dialogs ? '[role=dialog] ' : '') + '[draggable=true]:visible'); const [f, t] = [await r.nth(0).boundingBox().catch(() => null), await r.nth(1).boundingBox().catch(() => null)], m = w.p.mouse; if (f && t) { await m.move(f.x + 30, f.y + f.height / 2); await m.down(); await m.move(t.x + 30, t.y + t.height / 2, { steps: 10 }); await m.move(t.x + 34, t.y + t.height * 0.8, { steps: 5 }); await sleep(120); await m.up(); } }
    else await w.change(act.f);
    if (more.filled) more.mid = await w.run(() => window.__f.fields()).catch(() => null);
    if (kind === 'slow') { await sleep(150); if (act.x) more.again = await w.run(() => window.__f.again()).catch(() => ''); await sleep(700); more.pending = await w.run(() => window.__f.pending()).catch(() => null); }
    const lazy = more.lazy || (!act.x || TOGGLE.test(act.x.role) ? 1100 : 450); let t = Date.now(), idle = 0; // 有些设置等一会儿才发；有些按钮先读再写
    while (!w.reqs.length && Date.now() - t < Math.max(4000, lazy + 500) && !(Date.now() - t > lazy && idle >= 200)) { await sleep(50); idle = w.fly.size ? 0 : idle + 50; }
    if (!w.reqs.length) { const a = await w.run((it) => window.__f.end(it), act.x || null).catch(() => null); return { none: true, b, a }; }
    for (let n = -1, k = 0; k < 6 && w.reqs.length > n; k++) { n = w.reqs.length; t = Date.now(); while (w.reqs.some((r) => !r.done) && Date.now() - t < (kind === 'slow' ? SLOW + 2500 : 4000)) await sleep(50); await sleep(kind === 'slow' ? 400 : 0); }
    await w.quiet(kind === 'slow' ? 1500 : 1000, 2500);
    await w.p.waitForLoadState('load', { timeout: 3000 }).catch(() => {});
    const a = await w.run((it) => window.__f.end(it), act.x || null).catch(() => null);
    const reqs = w.reqs.slice(); for (const r of reqs) { const k = r.m + ' ' + r.path.replace(/\/[0-9a-z]{8,}(?=\/|$)/g, (s) => (/\d/.test(s) ? '/:id' : s)).replace(/\/\d+(?=\/|$)/g, '/:n'); apis[k] = (apis[k] || 0) + 1; keep(r, k, w.at.join(' ')); }
    const j = a ? judge(kind, act, b, a, reqs, more) : (await w.p.url()).includes('/login') ? { said: ['跳到登录页'], toLogin: true, bad: [] } : { said: [], bad: [['页面没了', w.p.url()]] };
    const res = { b, a, hung: kind !== 'slow' && (reqs.some((r) => !r.done) || !!a?.waits.length), reqs: reqs.map((r) => `${r.m} ${r.path}`), body: reqs[0].body.slice(0, 200), again: more.again, ...j };
    if (j.bad.length) res.shot = await shot(w, kind);
    return res;
  } finally { await w.disarm(); }
}
const same = (r) => r && r.a && !r.toLogin && sigOf(r.a.look) === sigOf(r.b.look) && r.a.look.url === r.b.look.url && JSON.stringify(r.a.fields.map((f) => f.value)) === JSON.stringify(r.b.fields.map((f) => f.value));

// 已经知道 act 会发请求：把其余几种故障都试一遍
async function runOp(w, u, path, act, first, more) {
  const op = { page: u, path: label([...path, act.x || { name: act.d ? '拖动排序' : `改「${act.f.k}」` }]), api: first.reqs[0], body: first.body, res: {} };
  const put = (kind, r) => { op.res[kind] = { said: r.said, again: r.again, reqs: r.reqs.length, closed: r.a ? r.a.look.dialogs < r.b.look.dialogs : undefined, login: r.toLogin || undefined, bad: r.bad, shot: r.shot }; for (const [k, d] of r.bad) found.push({ page: u, path: op.path, kind: k, fault: kind, detail: d, api: op.api, shot: r.shot }); };
  const lost = (kind, r) => { if (r.hung) { op.hung = [...(op.hung || []), kind]; for (const x of r.bad) x[1] += `（页面还在等 ${r.a?.waits.join('、') || r.reqs[0]} 的结果）`; } return r; };
  if (first.hung && (await w.go(u, path))) { const r = await once(w, act, PROBE, { ...more }); if (!r.gone && !r.none) { notes.push(`${u}：「${op.path}」${CN[PROBE]}那次请求没有回来（${first.a?.waits.join('、') || first.reqs[0]}），重点一次${r.hung ? '还是没有回来' : '就正常了'}`); first = r; } }
  put(PROBE, lost(PROBE, first)); let last = first;
  for (const kind of KINDS) {
    if (kind === PROBE || kind === 'read') continue;
    if (left() < 25000) { op.cut = true; break; }
    if (!same(last) && !(await w.go(u, path))) { op.lost = kind; break; }
    w.at = [u, op.path + '（' + CN[kind] + '）'];
    let r = await once(w, act, kind, { ...more });
    if (r.gone || r.none || r.hung) { const h = r.hung && (r.a?.waits.join('、') || r.reqs[0]); if (await w.go(u, path)) r = await once(w, act, kind, { ...more }); if (h) notes.push(`${u}：「${op.path}」${CN[kind]}那次请求没有回来（${h}），重点一次${r.hung ? '还是没有回来' : '就正常了'}`); }
    if (r.gone || r.none) { op.lost = kind; last = null; continue; }
    put(kind, lost(kind, r)); last = r;
  }
  ops.push(op); return last;
}

// 页面发过的请求留一份，fault-api.js 拿去问真的面板
const sent = new Map();
const keep = (r, api, page) => {
  try {
    const buf = r.r.postDataBuffer(), type = r.r.headers()['content-type'] || '', bin = buf && /multipart|octet/.test(type), body = buf && !bin ? buf.toString('utf8') : '';
    let k = ''; try { k = Object.keys(JSON.parse(body)).sort().join(','); } catch {}
    if ((buf?.length || 0) > 300000 || sent.has(api + ' ' + k) || [...sent.values()].filter((x) => x.api === api).length >= 3) return;
    sent.set(api + ' ' + k, { api, m: r.m, path: new URL(r.r.url()).pathname + new URL(r.r.url()).search, type, page, ...(bin ? { b64: buf.toString('base64') } : { body }) });
  } catch {}
};

const FIRST = /\/(generate|start-enable|preflight|options|location-lookup|get|use|reveal-secret)$/; // 只是第一步的请求：放行一次，好看到后面的界面
const queue = [], later = [], queued = new Set();
const MINOR = /筛选|排序|视图|列设置|时间范围|日期|^全部|每页|帮助|说明|预览|图表|移除条件|^查看|展开|详情|搜索|导出/;
// 同一个操作在每种故障下反复点 times 次，数一数有几次没提示；没提示的时候页面是不是还在等结果
async function repeat(w, u, path, act, times, more) {
  const cnt = {}, name = label([...path, act.x]);
  for (let i = 0; i < times; i++) for (const kind of KINDS) {
    if (kind === 'read' || kind === 'slow' || left() < 60000) continue;
    if (!(await w.go(u, path))) continue; w.at = [u, name + '（第 ' + (i + 1) + ' 次，' + CN[kind] + '）']; const r = await once(w, act, kind, { ...more });
    const c = cnt[kind] = cnt[kind] || { n: 0, said: 0, none: 0, wait: 0, bad: [] }; if (r.gone || r.none) { c.none++; continue; }
    c.n++; if (r.hung) c.wait++; else if (r.bad.some(([k]) => /没有失败提示|一直转圈|一直点不了/.test(k))) c.bad.push(r.bad.map((x) => x.join('：')).join('；')); else c.said++;
  }
  for (const [kind, c] of Object.entries(cnt)) { console.log(`REPEAT ${u} | ${name} | ${CN[kind]}：发出 ${c.n} 次，有提示 ${c.said} 次，请求没回来 ${c.wait} 次，没发出请求 ${c.none} 次，没提示 ${c.bad.length} 次`); if (c.bad.length) found.push({ page: u, path: name, kind: '没有失败提示', fault: kind, detail: `点了 ${c.n} 次，${c.bad.length} 次没提示：${c.bad[0]}` }); }
}
async function visit(w, { u, path, only, depth, lazy, guest, pass, times, nth }) {
  w.why = ''; w.pass = pass || null; if (!(await w.go(u, path))) { notes.push(`${u}：回不到「${label(path)}」${w.why}`); return; }
  const s = await w.look(), sig = u + '#' + sigOf(s) + (only ? '只点' + only.source + (nth || '') + (pass?.source || '') : ''); if (seenStates.has(sig)) return; seenStates.add(sig); states.push({ page: u, path: label(path), items: s.items.map((x) => x.name + (x.off ? '（灰）' : '')) });
  const area = u.split('#')[0] + '|' + (s.dialogs || s.pops ? norm(s.title) + s.dialogs + s.pops : ''), first = await w.run(() => window.__f.fields()).catch(() => []);
  const here = new Set(s.items.map(keyOf)), key = (x) => area + '|' + keyOf(x), want = (x) => !x.off && (only ? x.nth === (nth || 0) && only.test(x.name) : x.nth < 1 && !SKIP.test(x.name) && !doneKeys.has(key(x))); // 指定了要点哪些的，别处点过也再点
  const fresh = (t) => t.dialogs > s.dialogs || t.pops > s.pops || t.items.some((y) => !here.has(keyOf(y)));
  const push = (p, t) => {
    const x = p.at(-1), k = u + '#' + sigOf(t); if (x.role === 'combobox' || !fresh(t) || t.url !== s.url || seenStates.has(k) || queued.has(k)) return; // 下拉选项在下面逐个改
    if (depth === undefined ? p.filter((y) => !y.fill).length < 5 : depth > 0) { queued.add(k); (MINOR.test(x.name || '') ? later : queue).push({ u, path: p, ...(guest ? { guest } : {}), ...(pass ? { pass } : {}), ...(depth === undefined ? {} : { depth: depth - 1 }) }); }
  };
  let dirty = false; const reset = async (p = path) => { dirty = false; return w.go(u, p); };
  // 一、有输入框的：填好，再点提交类的按钮
  if (!only && first.some((f) => f.kind !== 'file' && !/搜索|筛选/.test(f.k + f.ph)) && !s.pops) {
    const sent = new Set(), tried = new Map();
    for (const mode of ['one', 'must', 'all']) {
      if (left() < 60000) break;
      const p1 = [...path, { fill: mode }]; if (!(await reset(p1))) break;
      const t = await w.look(), offs = new Set(s.items.filter((x) => x.off).map(keyOf));
      const want1 = t.items.filter((x) => !SKIP.test(x.name) && !/^(tab|switch|checkbox|radio|summary)$/.test(x.role) && x.nth < 1 && !sent.has(key(x)) && !doneKeys.has(key(x)) && (SUBMIT.test(x.name) || offs.has(keyOf(x)) || !here.has(keyOf(x))));
      if (!want1.length) break; const cand = want1.filter((x) => !x.off).slice(0, 10);
      for (const x of cand) {
        if (left() < 45000) break; if (dirty && !(await reset(p1))) break;
        w.at = [u, label([...p1, x])]; const r = await once(w, { x }, PROBE, { filled: true }); if (r.gone) { dirty = true; continue; }
        if (r.none) { if (r.a && r.a.look.url === s.url && r.a.look.dialogs <= t.dialogs && r.a.look.pops <= t.pops) tried.set(key(x), { page: u, path: label([...p1, x]), said: [...r.a.toasts, ...r.a.fresh].slice(0, 4) }); if (r.a) push([...p1, x], r.a.look); dirty = true; continue; }
        sent.add(key(x)); doneKeys.add(key(x)); tried.delete(key(x)); const last = await runOp(w, u, p1, { x }, r, { filled: true }); dirty = !same(last);
        if (FIRST.test(r.reqs[0])) { if (await w.go(u, [...p1, x])) push([...p1, x], await w.look()); dirty = true; }
      }
      dirty = true;
    }
    miss.push(...tried.values());
    // 二、改了马上生效的下拉和输入框（开关在下面逐个点）
    if (!s.dialogs) for (const f of first.filter((x) => /^(select|native|text|number|date|time|range|color|file)$/.test(x.kind) && !/搜索|筛选|每页/.test(x.k + x.ph))) {
      const k = area + '|改|' + norm(f.k); if (doneKeys.has(k) || left() < 45000) continue; doneKeys.add(k);
      if (dirty && !(await reset())) break; w.at = [u, label([...path, { name: `改「${f.k}」` }])];
      const cur = (await w.run(() => window.__f.fields()).catch(() => [])).find((x) => x.k === f.k); if (!cur) { dirty = true; continue; }
      const r = await once(w, { f: cur }, PROBE); if (r.gone) { dirty = true; continue; }
      if (!r.none) { const last = await runOp(w, u, path, { f: cur }, r, {}); dirty = !same(last); } else dirty = !same(r);
    }
    if (dirty && !(await reset())) return;
  }
  // 三、其余能点的逐个点
  for (const x0 of s.items) {
    if (left() < 45000) break; if (!want(x0)) continue; doneKeys.add(key(x0));
    if (dirty && !(await reset())) break;
    const x = (await w.look()).items.find((y) => y.role === x0.role && y.name === x0.name && y.nth === x0.nth && !y.off); if (!x) { dirty = true; continue; }
    if (times) { await repeat(w, u, path, { x }, times, lazy ? { lazy } : {}); dirty = true; continue; }
    w.at = [u, label([...path, x])]; const r = await once(w, { x }, PROBE, lazy ? { lazy } : {}); if (r.gone) { dirty = true; continue; }
    if (r.none) { if (!r.a) { dirty = true; continue; } push([...path, x], r.a.look); dirty = !same(r); if (dirty && r.a.look.url === s.url && (r.a.look.dialogs > s.dialogs || r.a.look.pops > s.pops)) { await w.p.keyboard.press('Escape').catch(() => {}); await sleep(250); if (sigOf(await w.look()) === sigOf(s)) dirty = false; } }
    else { const last = await runOp(w, u, path, { x }, r, lazy ? { lazy } : {}); dirty = !same(last); if (FIRST.test(r.reqs[0])) { if (await w.go(u, [...path, x])) push([...path, x], await w.look()); dirty = true; } }
  }
  // 四、能拖动排序的，把第一行拖到第二行
  if (s.order.length > 1 && !doneKeys.has(area + '|拖动') && left() > 45000) {
    doneKeys.add(area + '|拖动'); if (dirty && !(await reset())) return; w.at = [u, label([...path, { name: '拖动排序' }])];
    const r = await once(w, { d: true }, PROBE); if (!r.gone && !r.none) await runOp(w, u, path, { d: true }, r, {}); else notes.push(`${u}：「${label(path)}」拖了第一行，没有发出保存顺序的请求`);
  }
}

// ---------- 打开页面时读数据就失败 ----------
// 从上到下滚一遍：有的卡片滚到了才开始读
const scan = (w) => w.run(async () => { const all = [...document.querySelectorAll('main section,main [class*=card],main [class*=panel],section')].filter((e) => e.checkVisibility()), n = Math.max(1, Math.ceil(all.length / 40)); for (const e of all.filter((x, i) => i % n === 0)) { e.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); }).catch(() => {});
const flat = (t) => t.replace(/\s+/g, ' ');
async function reads(w, u) {
  w.at = [u, '打开页面']; w.reqs = []; await w.open(u); await scan(w); await w.quiet(1200, 3000); const text0 = await w.run(() => (document.querySelector('main') || document.body).innerText).catch(() => ''), good = flat(text0).length, rows = text0.split('\n').map((t) => t.trim()).filter(Boolean);
  const saved = (fault) => { const l = [...new Set(w.reqs.map((r) => `${r.m} ${r.path} ${r.body.slice(0, 120)}`))]; w.reqs = []; if (l.length) found.push({ page: u, path: '打开页面', kind: '没点就在保存', fault, detail: l.join('；') }); }; saved();
  // 直接打开时，数据多半已经带在网页里；再试一遍「页面开着，点到这一页，数据读不回来」，断网时遇到的就是这种
  for (const [kind, how] of [...['e500', 'abort', 'e502', 'expired'].map((k) => [k, '打开页面']), ...(/^\/(login|theme\/)/.test(u) ? [] : ['e500', 'abort'].map((k) => [k, '从别的页面点进来']))]) {
    if (left() < 30000) return; w.at = [u, how + '时' + CN[kind]];
    if (how === '打开页面') { await w.p.goto('about:blank').catch(() => {}); await w.arm(kind, true); await w.p.goto(BASE + u, { waitUntil: 'load', timeout: 20000 }).catch(() => {}); }
    else { await w.open(!u.startsWith('/admin') ? (u === '/' ? '/network-quality' : '/') : /^\/admin\/groups/.test(u) ? '/admin/merchants' : '/admin/groups'); w.reqs = []; await w.arm(kind, true); await w.run((to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }, u).catch(() => {}); }
    await w.quiet(2500, 2000); await scan(w); await w.quiet(2500, 4000); saved(kind);
    const get = () => w.run(() => { const m = document.querySelector('main') || document.body, vis = (e) => e.checkVisibility() && e.getClientRects().length > 0; return { auto: [...document.querySelectorAll('[title*="自动重试"],[data-tooltip*="自动重试"]')].flatMap((e) => e.innerText.split('\n').map((t) => t.trim())), url: location.pathname, text: m.innerText.replace(/\s+/g, ' '), all: document.body.innerText.split('\n').map((t) => t.trim()).filter(Boolean), retry: [...document.querySelectorAll('button')].filter((e) => vis(e) && /重试|重新加载|刷新/.test(e.innerText || e.getAttribute('aria-label') || '')).length + [...document.querySelectorAll('[title*="自动重试"],[data-tooltip*="自动重试"]')].filter(vis).length, ...((s) => ({ spin: s.length, where: [...new Set(s.map((x) => (x.closest('section,[class*=card],[class*=strip],tr')?.innerText?.split('\n')[0]?.slice(0, 20) || '') + ' .' + String(x.className?.baseVal ?? x.className).slice(0, 40)))].slice(0, 4) }))([...document.querySelectorAll('.animate-spin,[aria-busy=true],[class*=skel]')].filter((x) => vis(x) && !/失败|未收到/.test(x.closest('section,[class*=card],[class*=strip],tr')?.innerText || ''))) }; }).catch(() => null); // 同一块里已经写了失败的，占位图形还在也不算
    let a = await get(); for (let i = 0; i < 12 && a?.spin; i++) { await sleep(1000); a = await get(); } // 自己会再试几次的，等它试完
    const file = await shot(w, 'read-' + kind); await w.disarm();
    const add = (k, d) => found.push({ page: u, path: how, kind: k, fault: kind, detail: d, shot: file });
    if (!a) { add('页面没了', w.p.url()); continue; }
    const said = [...new Set(a.all.filter((t) => FAIL.test(t) && t !== '异常' && !rows.includes(t) && t.length < 200))], raw = a.all.filter((t) => RAW.test(t) && t.length < 300);
    if (a.url !== '/login') {
      if (!a.text.trim() || (a.text.length < 20 && !said.length)) add('白屏', a.text); if (raw.length) add('看不懂的提示', raw.slice(0, 2).join('；'));
      if (!said.length && a.text.length < good * (how === '打开页面' ? 0.9 : 0.97)) add('没说读取失败', `正常 ${good} 字，现在 ${a.text.length} 字，少了：${rows.filter((t) => !a.all.includes(t)).slice(0, 8).join('／')}；多了：${a.all.filter((t) => !rows.includes(t)).slice(0, 6).join('／')}`);
      const none = [...new Set(a.all.filter((t) => /暂无|还没有|^没有|^无(数据|记录)/.test(t) && !/没有读取?到/.test(t) && !FAIL.test(t) && !rows.includes(t) && t.length < 80))]; if (none.length) add('没读到却说没有', none.slice(0, 4).join('；')); // 平时有内容的地方，读不到时不能写成「暂无」
      if (said.length && !a.retry) add('没有重试', said.slice(0, 2).join('；')); if (a.spin > 0) add('一直转圈', `${a.spin} 处：${a.where.join('／')}`);
    }
    let back = ''; if (a.retry && a.url !== '/login') { for (let i = 0; i < 6; i++) { const n = await w.run(() => { const b = [...document.querySelectorAll('button')].find((e) => e.checkVisibility() && /重试|重新加载/.test(e.innerText)); if (b) b.click(); return !!b; }).catch(() => false); if (!n) break; await w.quiet(900, 2500); } const z = await get(), rest = z ? z.all.filter((t) => FAIL.test(t) && !/可重试/.test(t) && !z.auto.includes(t) && said.includes(t)) : []; back = z ? `重试后 ${z.text.length} 字` : '重试后页面没了'; if (rest.length && z.retry) add('重试了还是失败', rest.slice(0, 2).join('；')); }
    ops.push({ page: u, path: how, api: 'GET', res: { [kind]: { said: said.slice(0, 4), reqs: 0, login: a.url === '/login', len: `${good} → ${a.text.length}`, retry: a.retry, back, shot: file, bad: [] } } });
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await launch({ args: ['--disable-gpu-compositing', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), w0 = await new Win().init(b), p = w0.p;
  await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]', { timeout: 60000 }); await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 }); await p.waitForLoadState('load');
  const state = await w0.ctx.storageState(), svc = /@svc/.test(PAGES) ? (JSON.stringify(await (await w0.ctx.request.get(BASE + '/api/service-status')).json()).match(/"public_key":"([^"]+)"/) || [])[1] || 'none' : '';
  const sid = JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid;
  const list = PAGES.replace(/@sid/g, sid).replace(/@svc/g, svc).split(',');
  const wins = [w0]; while (wins.length < WORKERS) wins.push(await new Win().init(b, state));
  const work = async (fn) => { let busy = 0; await Promise.all(wins.map(async (w) => { while (left() > 45000) { const t = queue.shift() || later.shift(); if (!t) { if (!busy) return; await sleep(200); continue; } busy++; await fn(w, t).catch((e) => notes.push(`脚本出错 ${JSON.stringify(t).slice(0, 200)}：${String(e.stack || e).slice(0, 400)}`)); busy--; } })); };
  if (KINDS.includes('read')) { queue.push(...list); await work(reads); }
  if (KINDS.some((k) => k !== 'read')) {
    queue.length = 0; let one = visit;
    if (front) {
      const q = w0.ctx.request, csrf = ((await (await q.get(BASE + '/admin/servers')).text()).match(/"csrfToken":"([0-9a-f]{64})"/) || [])[1];
      const again = async () => { const r = await q.post(BASE + '/api/admin/v1/auth/reauth', { headers: { 'X-CSRF-Token': csrf }, data: { secret: PASS } }).catch(() => null); if (!r?.ok()) notes.push('再次验证身份没过'); };
      if (PAGES.startsWith('admin') && !OPT.noReauth) { await again(); setInterval(again, 8 * 60000).unref(); } // 验证一次管 10 分钟，要先验证身份的操作才点得到
      const api = async (method, path, data) => { const r = await q.fetch(BASE + path, { method, headers: { 'X-CSRF-Token': csrf }, data }), s = await r.text(); if (!r.ok()) notes.push(`准备数据没成功 ${path} ${r.status()} ${s.slice(0, 160)}`); try { return JSON.parse(s); } catch { return {}; } };
      const tool = { w0, wins, q, csrf, api, notes, found, BASE, PASS, sleep, left, visit, FAULTS, KINDS, CN, win: (state1, o) => new Win().init(b, state1, o), seen: (n) => { ops.push(n); } };
      const vars = { '@sid': sid, ...(await front.setup(api, sid, PAGES, tool)) }, fill = (u) => Object.entries(vars).reduce((t, [k, v]) => (typeof v === 'string' ? t.replace(k, v) : t), u);
      if (front.checks) await front.checks(tool, sid);
      one = async (w, t) => { if (t.win) { const g = vars[t.win]; while (g.taken) await sleep(300); g.taken = true; try { return await visit(g, t); } finally { g.taken = false; } } if (!t.guest) return visit(w, t); const g = await new Win().init(b, null, { key: vars.key }); g.before = front.guest && (() => front.guest(api)); try { await visit(g, t); } finally { await g.ctx.close().catch(() => {}); } }; // guest：在没登录的窗口里看
      if (PAGES === 'stat') { const w = await new Win().init(b, state); await front.terminal({ __proto__: w, open: (u) => w.open(u.replace('@sid', sid)) }, (k, t) => console.log(`终端 ${k}：${t || '（什么都没显示）'}`)).catch((e) => notes.push('终端检查没跑完 ' + e.message)); await w.ctx.close(); }
      queue.push(...front[PAGES].map((t) => ({ depth: t.only ? 0 : 1, ...t, u: fill(t.u) })));
    } else queue.push(...list.map((u) => ({ u, path: [] })));
    await work((w, t) => one(w, t));
  }
  if (PROBE !== 'read') fs.writeFileSync('/tmp/nlx-ui/cookie.json', JSON.stringify(Object.fromEntries((await w0.ctx.cookies()).map((c) => [c.name, c.value])))); // 给 fault-api.js：开了两步验证、改了登录地址后它自己登录不了
  await b.close();
  const rest = [...queue, ...later]; if (rest.length) notes.push(`时间到，还剩 ${rest.length} 个界面状态没看（${later.length} 个是筛选、排序、详情这类）：${rest.slice(0, 14).map((t) => (t.u ? t.u + ' ' + label(t.path) : t)).join(' / ')}`);
  const cnt = {}; for (const o of ops) for (const k of Object.keys(o.res)) cnt[k] = (cnt[k] || 0) + 1;
  for (const o of ops) console.log(`OP ${o.page} | ${o.path} | ${o.api} | ` + Object.entries(o.res).map(([k, r]) => `${CN[k]}：${(r.login ? '跳到登录页 ' : '') + (r.said || []).join('；') || '（无）'}${r.closed ? '【弹窗关了】' : ''}${r.len ? '【' + r.len + ' 字，重试按钮 ' + r.retry + '，' + r.back + '】' : ''}`).join(' | ').slice(0, 900));
  for (const m of miss) console.log(`MISS ${m.page} | ${m.path} | ${m.said.join('；').slice(0, 200)}`);
  for (const [k, n] of Object.entries(apis).sort()) console.log(`API ${k} ×${n}`);
  for (const n of notes) console.log('NOTE ' + n);
  const uniq = new Map(); for (const f of found) { const k = [f.page, f.path.replace(/（.*?）$/, ''), f.kind, f.detail].join('|'); const o = uniq.get(k); if (o) { if (!o.fault?.includes(CN[f.fault])) o.fault += '、' + CN[f.fault]; } else uniq.set(k, { ...f, fault: CN[f.fault] || '' }); }
  for (const f of [...uniq.values()].sort((x, y) => x.kind.localeCompare(y.kind))) console.log(`FOUND [${f.kind}] ${f.page} | ${f.path} | ${f.fault} | ${String(f.detail).replace(/\s+/g, ' ').slice(0, 300)} | ${f.api || ''} ${f.shot || ''}`);
  fs.writeFileSync(`${OUT}/sent.json`, JSON.stringify([...sent.values()]));
  fs.writeFileSync(`${OUT}/fault.json`, JSON.stringify({ ops, miss, apis, notes, states, found: [...uniq.values()] }, null, 1));
  console.log(`结果：看了 ${seenStates.size} 个界面状态，点了 ${clicks} 次，测了 ${ops.length} 个操作（${Object.entries(cnt).map(([k, n]) => CN[k] + ' ' + n).join('，')}），有问题的 ${uniq.size} 条，用时 ${Math.round((Date.now() - T0) / 1000)} 秒`);
  process.exit(0);
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
