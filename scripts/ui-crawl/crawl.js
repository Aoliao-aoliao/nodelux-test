// 把后台每一页的按钮、标签、开关、菜单都点一遍，记下报错；再把每个表单改一遍、保存、刷新，看有没有真的存下来。
// 用法：node crawl.js <面板地址> <密码> <页面1,页面2…>
// 环境变量 MODE：click 点遍 / save 改完保存再看 / danger 真的点删除、清空、重置；VIEW=mobile 用手机宽度；AS=guest 不登录（只用于前台页面）
// BROWSER 换浏览器（见 browser.js）；REAL=1 用真鼠标 / 手指点，顺带查按钮被盖住、菜单跑到屏幕外，换成别的浏览器时默认就是这样
const { NAME, launch, context } = require('./browser');
const fs = require('fs'), jscov = require('./jscov');
const [,, BASE, PASS, PAGES] = process.argv;
const LIMIT = Number(process.env.LIMIT_MS || 11 * 60000), T0 = Date.now();
const left = () => LIMIT - (Date.now() - T0);
const DANGER = /退出|登出|删除|清空|清除全部|重置|恢复备份|开始恢复|卸载|切换数据库|重启|注销|停用全部|撤销|踢|下线|升级面板|立即更新/;
const MOBILE = process.env.VIEW === 'mobile', GUEST = process.env.AS === 'guest';
const SAVE = /^(保存|保存.*|应用|应用.*|更新.*设置|确定|确认修改)$/;
const found = new Map(), notes = [];
const note = (page, path, kind, detail) => {
  const k = [page, kind, String(detail).replace(/\d{4,}|[0-9a-f-]{16,}/g, '#')].join('|');
  if (!found.has(k)) { found.set(k, { page, path, kind, detail: String(detail).slice(0, 420), n: 1 }); } else found.get(k).n++;
};
let ctx = { page: '', path: '' }, p;

// 页面里执行：给当前最上层弹窗（没有就整页）里的可点元素编号
const scan = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return e.checkVisibility() && r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && c.display !== 'none' && c.pointerEvents !== 'none'; };
  const ds = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter(vis);
  const pops = [...document.querySelectorAll('[role=menu],[role=listbox]')].filter(vis);
  const scope = pops.at(-1) || ds.at(-1) || (/^\/admin\/(?!dashboard)/.test(location.pathname) && document.querySelector('main')) || document.body;
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.title || e.getAttribute('data-tooltip') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const seen = {}, out = [];
  scope.querySelectorAll('button,[role=tab],[role=switch],[role=menuitem],[role=radio],summary,a[href^="#"]').forEach((e) => {
    if (!vis(e) || e.disabled || e.getAttribute('aria-disabled') === 'true') return;
    const n = name(e), role = e.getAttribute('role') || e.tagName.toLowerCase();
    const k = role + '|' + n; seen[k] = (seen[k] || 0) + 1;
    out.push({ role, name: n, nth: seen[k] - 1 });
  });
  const title = scope.getAttribute && (document.getElementById(scope.getAttribute('aria-labelledby') || '')?.innerText || '');
  return { dialogs: ds.length, pops: pops.length, title, items: out };
};
// 点第 nth 个同名元素。REAL：先看它中间是不是真的露在外面，再用鼠标 / 手指去点
const REAL = process.env.REAL ? process.env.REAL === '1' : NAME !== 'chromium';
let lastBox = null;
const clickBy = async (it) => {
  const r = await p.evaluate(findAndClick, { it, real: REAL }); lastBox = null;
  if (!r || r === true) return !!r;
  lastBox = r.box;
  if (r.why) { note(ctx.page, ctx.path, '点不动', `「${it.name}」${r.why}`); return !!(await p.evaluate(findAndClick, { it, real: false })); }
  if (MOBILE) await p.touchscreen.tap(r.x, r.y); else await p.mouse.click(r.x, r.y);
  return true;
};
const findAndClick = ({ it, real }) => {
  const vis = (e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return e.checkVisibility() && r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && c.display !== 'none' && c.pointerEvents !== 'none'; };
  const ds = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter(vis);
  const pops = [...document.querySelectorAll('[role=menu],[role=listbox]')].filter(vis);
  const scope = pops.at(-1) || ds.at(-1) || (/^\/admin\/(?!dashboard)/.test(location.pathname) && document.querySelector('main')) || document.body;
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.title || e.getAttribute('data-tooltip') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  let n = -1;
  for (const e of scope.querySelectorAll('button,[role=tab],[role=switch],[role=menuitem],[role=radio],summary,a[href^="#"]')) {
    if (!vis(e) || e.disabled || e.getAttribute('aria-disabled') === 'true') continue;
    if ((e.getAttribute('role') || e.tagName.toLowerCase()) === it.role && name(e) === it.name && ++n === it.nth) {
      e.scrollIntoView({ block: 'center' });
      if (!real) { e.focus?.(); e.click(); return true; }
      const b = e.getBoundingClientRect(), box = { l: b.left, t: b.top, r: b.right, b: b.bottom };
      const at = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]].map(([x, y]) => [b.left + b.width * x, b.top + b.height * y]).filter(([x, y]) => x > 0 && y > 0 && x < innerWidth && y < innerHeight);
      const hit = at.find(([x, y]) => { const t = document.elementFromPoint(x, y); return t && (e.contains(t) || t.closest('label')?.control === e); });
      if (hit) return { x: hit[0], y: hit[1], box };
      const o = at.length && document.elementFromPoint(...at[0]);
      return { box, why: o ? `被盖住：${o.tagName.toLowerCase()}.${String(o.className?.baseVal ?? o.className).split(' ').slice(0, 3).join('.')} ${(o.innerText || '').trim().slice(0, 30)}` : `在屏幕外 ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}×${Math.round(b.height)}` };
    }
  }
  return false;
};
// 新弹出来的菜单、面板、弹窗：不能超出屏幕；菜单和下拉要挨着刚才点的按钮
const place = async () => {
  const measure = () => p.evaluate((btn) => {
    const W = innerWidth, H = innerHeight, S = '[role=menu],[role=listbox],.ds-popover,[role=dialog]', out = [];
    const from = [...document.querySelectorAll('[aria-expanded="true"]')].filter((e) => e.checkVisibility()).map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; }); if (!from.length && btn) from.push(btn); // 点完页面可能又滚了，按展开着的按钮现在的位置算
    for (const e of document.querySelectorAll(S)) {
      const b = e.getBoundingClientRect(), c = getComputedStyle(e);
      if (!e.checkVisibility() || b.width < 3 || b.height < 3 || c.visibility === 'hidden' || Number(c.opacity) === 0 || e.parentElement.closest(S)) continue;
      const n = (e.getAttribute('role') || '') + '.' + String(e.className).split(' ').slice(0, 2).join('.') + ' ' + (e.getAttribute('aria-label') || e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      let sc = false; for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 1) sc = true;
      if (b.left < -2 || b.right > W + 2 || (!sc && (b.top < -2 || b.bottom > H + 2))) out.push(`超出屏幕：${n} 左${Math.round(b.left)} 上${Math.round(b.top)} 右${Math.round(b.right)} 下${Math.round(b.bottom)}（屏幕 ${W}×${H}）`);
      if (from.length && /menu|listbox/.test(e.getAttribute('role')) && c.position !== 'static') {
        const far = from.map((x) => [Math.max(0, b.left - x.r, x.l - b.right), Math.max(0, b.top - x.b, x.t - b.bottom)]).sort((x, y) => Math.max(...x) - Math.max(...y))[0];
        if (Math.max(...far) > 40 && b.width < W * 0.9) out.push(`离按钮太远：${n} 横 ${Math.round(far[0])} 竖 ${Math.round(far[1])}`);
      }
      const h = e.querySelector('.ds-dialog-header h2'), x = e.querySelector('.ds-dialog-header > button[aria-label="关闭"]'); if (h && x && x.getBoundingClientRect().top > h.getBoundingClientRect().bottom) out.push(`关闭按钮掉到标题下面：${n}`);
    }
    return out.slice(0, 3);
  }, lastBox).catch(() => []);
  let r = await measure();
  for (let i = 0; i < (REAL ? 20 : 3) && r.some((t) => t.startsWith('超出屏幕')); i++) { await p.waitForTimeout(1000); r = await measure(); } // 还在滑动的，等它到位；盒子里的 WebKit 有时一两秒才画一帧
  for (const t of r) note(ctx.page, ctx.path, '弹层位置', t);
};

const BADTEXT = /undefined|\bNaN\b|\[object Object\]|Invalid Date|加载失败|读取失败|页面出错|出错了|未实现|Cannot read|is not a function/;
const texts = async () => {
  const r = await p.evaluate((re) => {
    const R = new RegExp(re), out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const t = n.textContent.trim(); if (t && t.length < 300 && R.test(t) && !/^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/.test(n.parentElement?.tagName) && n.parentElement?.getClientRects().length) out.push(t); }
    document.querySelectorAll('.ds-toast[data-type=error]').forEach((e) => out.push('提示：' + e.innerText.trim()));
    return out.slice(0, 5);
  }, BADTEXT.source).catch(() => []);
  for (const t of r) note(ctx.page, ctx.path, '界面文字', t);
  if (!MOBILE && !REAL) return;
  const w = await p.evaluate((real) => {
    const W = document.documentElement.clientWidth, out = [];
    if (document.scrollingElement.scrollWidth > W + 2) out.push('整页能左右滑，宽 ' + document.scrollingElement.scrollWidth + '：' + [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > W + 2).slice(0, 4).map((e) => e.tagName.toLowerCase() + '.' + String(e.className?.baseVal ?? e.className).split(' ').slice(0, 3).join('.') + ' ' + Math.round(e.getBoundingClientRect().right)).join(' > '));
    const clip = (e) => { for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) { const c = getComputedStyle(x); if (/auto|scroll|hidden|clip/.test(c.overflowX)) return true; } return false; };
    for (const e of document.querySelectorAll('button,input,[role=switch],[role=combobox],h1,h2,h3')) {
      const b = e.getBoundingClientRect(); if (!e.checkVisibility() || b.width < 3 || b.height < 3) continue;
      if ((b.right > W + 3 || b.left < -3) && !clip(e)) out.push('超出屏幕：' + (e.getAttribute('aria-label') || e.innerText || e.id || e.tagName).trim().slice(0, 30) + ` ${Math.round(b.left)}~${Math.round(b.right)}`);
    }
    if (real) for (const e of document.querySelectorAll('body *')) { if (e.children.length || out.length > 3) continue; const t = (e.textContent || '').trim(); if (t.length < 4 || t.length > 60 || !e.checkVisibility() || getComputedStyle(e).writingMode !== 'horizontal-tb') continue; const g = document.createRange(); g.selectNodeContents(e); const l = new Set([...g.getClientRects()].map((x) => Math.round(x.top))).size; if (l > 2 && t.length / l < 2) out.push(`挤成一字一行：${t.slice(0, 20)} ${l} 行`); }
    return out.slice(0, 4);
  }, REAL).catch(() => []);
  for (const t of w) note(ctx.page, ctx.path, MOBILE ? '手机排版' : '排版', t);
};
const settle = async (ms = 350) => { // 切换标签页有过渡动画，放完了新内容才在页面上
  await p.waitForTimeout(ms); await p.waitForFunction(() => !document.documentElement.dataset.dsTabTransition, null, { timeout: REAL ? 5000 : 1500 }).catch(() => {}); // 盒子里的 WebKit 画得慢，多等一会
  await p.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
  if (REAL) await p.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime !== Infinity), null, { timeout: 6000 }).catch(() => {}); // 抽屉滑到位了再量位置
};
const EMPTY = { dialogs: 0, pops: 0, title: '', items: [] };
const look = async () => (await p.evaluate(scan).catch(() => null)) || EMPTY;
const open = async (u) => {
  if (!u.startsWith('/admin')) await p.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch {} }).catch(() => {}); // 前台会记住上次的标签页
  await p.goto('about:blank'); // 只差 # 的地址不会真的刷新
  await p.goto(BASE + u, { waitUntil: 'load', timeout: 30000 }).catch((e) => note(ctx.page, u, '打不开', e.message));
  let last = '', same = 0; // 等内容稳定：连续 3 次看到的按钮都一样
  for (let i = 0; i < 40 && same < 3; i++) {
    await p.waitForTimeout(250);
    const s = await look(), k = sigOf(s);
    same = s.items.length && k === last ? same + 1 : 0; last = k;
  }
};
// 从刷新后的页面依次点 path，回到某个状态
const goState = async (u, path) => { await open(u); for (const x of path) { if (!(await clickBy(x))) return false; await settle(250); } return true; };
const idOf = (x) => x.role + '|' + x.name + '|' + Math.min(x.nth, 1);
const nameOf = (path) => path.map((x) => x.name || '(没有名字的' + x.role + ')').join(' → ') || '整页';
const sigOf = (s) => s.dialogs + '|' + s.pops + '|' + s.title + '|' + s.items.map(idOf).sort().join(',');
const skipName = (n) => DANGER.test(n) || /^(关闭|取消|返回|收起)/.test(n);
const CREATE = /新建|新增|添加|创建|复制为|导入/;

// 逐个状态（整页 → 标签 / 弹窗 / 菜单 → 里面的弹窗）点遍所有元素；visit(path, 状态) 在每个新状态调用
async function explore(u, visit, clickAll) {
  const queue = [[]], seen = new Set(), clicked = new Set(); let n = 0, states = 0, missed = 0;
  while (queue.length && left() > 60000) {
    const path = queue.shift(); ctx = { page: u, path: nameOf(path) };
    if (!(await goState(u, path))) continue;
    let s = await look(); const sig = sigOf(s);
    if (seen.has(sig)) continue;
    seen.add(sig); states++;
    await texts();
    if (visit) { await visit(path, s); if (!(await goState(u, path))) continue; s = await look(); }
    const here = new Set(s.items.map(idOf));
    for (const x of s.items) {
      if (left() < 60000) break;
      const key = (s.dialogs || s.pops ? s.title + s.pops : '') + '|' + idOf(x);
      if (clicked.has(key) || skipName(x.name) || x.nth > 1) continue;
      if (!clickAll && (['switch', 'radio', 'option'].includes(x.role) || SAVE.test(x.name))) continue;
      clicked.add(key);
      ctx = { page: u, path: nameOf([...path, x]) };
      if (!x.name && clickAll) note(u, ctx.path, '没有名字的按钮', '');
      let done = await clickBy(x);
      if (!done && (await goState(u, path))) done = await clickBy(x);
      if (!done) { missed++; notes.push(`没点到「${ctx.path}」`); if (process.env.DEBUG) notes.push(`点不到「${ctx.path}」${JSON.stringify(x)}；此时有：${(await look()).items.map((y) => y.role + ':' + y.name).join(' / ').slice(0, 500)}`); continue; }
      const box = lastBox; n++; await settle(300); if (clickAll) await texts();
      if (REAL) { lastBox = box; await place(); }
      const t = await look();
      if (!p.url().startsWith(BASE) || new URL(p.url()).pathname.replace(/\/$/, '') !== new URL(BASE + u).pathname.replace(/\/$/, '')) { await goState(u, path); continue; }
      const fresh = t.dialogs > s.dialogs || t.pops > s.pops || t.items.some((y) => !here.has(idOf(y)));
      if (fresh && path.length < 3 && !seen.has(sigOf(t))) queue.push([...path, x]);
      if (sigOf(t) !== sig) await goState(u, path);
    }
  }
  notes.push(`${u}：${states} 个界面状态，点了 ${n} 个元素，${missed} 个没点到${queue.length ? `，时间到还剩 ${queue.length} 个状态` : ''}`);
}

// ---------- 改完、保存、刷新，看有没有存下来 ----------
const snap = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width > 2 && r.height > 2; };
  const ds = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter(vis);
  const scope = ds.at(-1) || document.querySelector('main') || document.body, cnt = {}, out = {};
  const lab = (e) => { const l = e.getAttribute('aria-label') || (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText) || e.closest('label')?.innerText || e.placeholder || e.name || ''; return l.trim().replace(/\s+/g, ' ').slice(0, 50); };
  scope.querySelectorAll('[role=combobox]').forEach((e) => { // 自绘下拉框
    if (!vis(e) || e.disabled || e.tagName === 'INPUT') return;
    const near = e.closest('.admin-form-field')?.querySelector('label')?.innerText || '';
    let k = '下拉 ' + (e.getAttribute('aria-label') || near).trim().slice(0, 50); cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > 1) k += ' #' + cnt[k];
    out[k] = e.innerText.trim().replace(/\s+/g, ' '); e.setAttribute('data-rt', k);
  });
  scope.querySelectorAll('[role=radiogroup]').forEach((e) => { // 单选、分段按钮
    const on = e.querySelector('[role=radio][aria-checked=true]'); if (!vis(e) || !on) return;
    const near = e.closest('.admin-form-field')?.querySelector('label')?.innerText || '';
    let k = '单选 ' + (e.getAttribute('aria-label') || near).trim().slice(0, 50); cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > 1) k += ' #' + cnt[k];
    out[k] = on.innerText.trim().replace(/\s+/g, ' '); e.setAttribute('data-rt', k);
  });
  scope.querySelectorAll('[role=switch],input,textarea,select').forEach((e) => {
    if (!vis(e) || e.disabled || e.readOnly || ['password', 'file', 'search', 'hidden'].includes(e.type)) return;
    let k = (e.getAttribute('role') === 'switch' ? '开关 ' : '输入 ') + lab(e); cnt[k] = (cnt[k] || 0) + 1; if (cnt[k] > 1) k += ' #' + cnt[k];
    out[k] = e.getAttribute('role') === 'switch' ? e.getAttribute('aria-checked') : e.type === 'checkbox' || e.type === 'radio' ? String(e.checked) : e.value;
    e.setAttribute('data-rt', k);
  });
  return out;
};
async function change(k, v) {
  const e = p.locator(`[data-rt="${k.replace(/["\\]/g, '\\$&')}"]`).last();
  if (k.startsWith('开关') || v === 'true' || v === 'false') { await e.click({ timeout: 1500, force: true }).catch(() => {}); return; }
  if (k.startsWith('单选')) { await e.locator('[role=radio][aria-checked=false]:not([disabled])').first().click({ timeout: 1500, force: true }).catch(() => {}); return; }
  if (k.startsWith('下拉')) {
    await e.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(250);
    await p.locator('[role=listbox] [role=option][aria-selected=false]:not([aria-disabled=true]):not([disabled])').first().click({ timeout: 1500 }).catch(() => {});
    return;
  }
  const info = await e.evaluate((x) => ({ tag: x.tagName, type: x.type, min: x.min, max: x.max, step: x.step, mode: x.inputMode })).catch(() => null);
  if (!info || /搜索|筛选/.test(k)) return;
  const num = info.type === 'number' || info.mode === 'numeric' || info.mode === 'decimal' || (/^\d+$/.test(v) && v.length < 7);
  if (!num) {
    if (['date', 'time', 'datetime-local', 'color', 'range'].includes(info.type)) {
      const t = { date: '2027-06-15', time: '05:30', 'datetime-local': '2027-06-15T05:30', color: '#336699', range: String(Number(v) > Number(info.min || 0) ? info.min || 0 : info.max || 100) }[info.type];
      await e.fill(t, { timeout: 1500 }).catch(() => {});
    } else { // 文字：空的填一段，网址加一截，邮箱换一个，其余末尾加字
      const url = /网址|地址|链接|URL|https?:/i.test(k + v), mail = /邮箱|邮件|@/.test(k + v);
      const t = v ? (/^https?:/.test(v) ? v.replace(/\/?$/, '/t') : /@/.test(v) ? 'x' + v : url ? v : info.tag === 'TEXTAREA' && /^[[{]/.test(v.trim()) ? v : v + '2') : mail ? 'x@example.com' : url ? 'https://example.com/t' : '测试2';
      if (t === v) return;
      await e.fill(t, { timeout: 1500 }).catch(() => {});
    }
    await e.blur({ timeout: 1500 }).catch(() => {}); return;
  }
  const n = Number(v || info.min || 1), st = Number(info.step) || 1, max = info.max === '' ? Infinity : Number(info.max);
  await e.fill(String(n + st <= max ? n + st : n - st), { timeout: 1500 }).catch(() => {});
  await e.blur({ timeout: 1500 }).catch(() => {}); // 有的输入框离开时才保存
}
let checked = 0, unsaved = 0;
async function roundtrip(u, path) {
  const where = nameOf(path);
  if (path.some((x) => CREATE.test(x.name) || /恢复默认|重置|快捷模板|批量/.test(x.name)) || (await look()).pops) return; // 新建、批量表单本来就不保留；重走一遍会再次恢复默认；下拉菜单开着时点不到保存
  const before = await p.evaluate(snap).catch(() => ({}));
  for (const k of Object.keys(before)) { // 一项一项来：互相影响的项才分得清
    if (left() < 45000) { notes.push(`${u} ${where}：时间到，保存检查没做完`); return; }
    if (/搜索|筛选|全选|选择|关键/.test(k)) continue;
    ctx = { page: u, path: `${where} → 改「${k}」并保存` };
    if (!(await goState(u, path))) return;
    const cur = (await p.evaluate(snap))[k]; if (cur === undefined) continue;
    await change(k, cur); await p.waitForTimeout(200);
    const mid = await p.evaluate(snap).catch(() => ({})), want = mid[k];
    if (want === undefined || want === cur) continue;
    let s = await look(); const save = s.items.find((x) => SAVE.test(x.name));
    if (save) await clickBy(save); // 没有保存按钮的就是改了立即生效
    await settle(600); await texts();
    s = await look(); // 二次确认框
    const yes = s.items.find((x) => /^(确认|确定|继续|仍要|仍然|开启|启用|关闭|保存)/.test(x.name) && !/^关闭(弹窗|抽屉)?$/.test(x.name) && s.dialogs > path.filter(Boolean).length);
    if (yes) { await clickBy(yes); await settle(600); }
    const err = await p.evaluate(() => [...document.querySelectorAll('.ds-toast,[role=alert]')].map((e) => e.innerText.trim()).filter(Boolean).slice(0, 2).join('；')).catch(() => '');
    if (!(await goState(u, path))) return;
    const after = (await p.evaluate(snap).catch(() => ({})))[k]; checked++;
    if (after !== want) { unsaved++; note(u, ctx.path, after === undefined ? '回看时没找到' : /失败|无效|不能|需|请|填写|至少|格式|范围|冲突|已存在|不支持/.test(err) ? '被拦下' : '没存下来', `原来 ${cur}，改成 ${want}，刷新后是 ${after}${err ? '；提示：' + err : ''}${save ? '' : '（没有保存按钮）'}`); }
  }
}

// ---------- 真的点删除、清空、重置，确认后看结果 ----------
// 会让面板停掉或换数据库的不点：升级、恢复备份、卸载这些由 e2e 测试覆盖
const NODANGER = /退出|登出|切换数据库|升级面板|立即更新|重启面板|恢复数据库|清除筛选|清空筛选|重置筛选|清空搜索|清除搜索/;
async function danger(u) {
  const did = new Set(); let n = 0;
  await explore(u, async (path, s0) => {
    for (const x of s0.items) {
      if (!DANGER.test(x.name) || NODANGER.test(x.name) || x.nth) continue;
      const key = s0.title + '|' + x.name.replace(/\d+/g, '#'); if (did.has(key) || left() < 45000) continue; did.add(key);
      ctx = { page: u, path: nameOf([...path, x]) };
      if (!(await goState(u, path))) return;
      const cnt = async () => (await look()).items.filter((y) => y.role === x.role && y.name === x.name).length, c0 = await cnt();
      if (!(await clickBy(x))) { notes.push(`没点到「${ctx.path}」`); continue; }
      n++; await settle(500); if ((await look()).dialogs <= s0.dialogs) await p.waitForTimeout(1500); let said = '';
      for (let i = 0; i < 3; i++) { // 确认框；要求输入的照提示填
        const s = await look(); if (s.dialogs <= s0.dialogs) break;
        const ask = await p.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter((e) => e.checkVisibility()).at(-1); return d ? d.innerText.replace(/\s+/g, ' ').slice(0, 160) : ''; });
        said += (i ? ' ⇒ ' : '') + ask; const m = ask.match(/输入[^「]{0,12}「([^」]+)」|输入 ([A-Z]{4,})/), box = p.locator('[role=dialog]').last().locator('input:not([type=checkbox]):not([type=radio])').last();
        if (m) await box.fill(m[1] || m[2], { timeout: 1500 }).catch(() => {});
        else if (/密码/.test(ask)) await box.fill(PASS, { timeout: 1500 }).catch(() => {});
        await p.waitForTimeout(200);
        const y = (await look()).items.filter((z) => /^(确认|确定|继续|仍要|删除|清空|清除|重置|撤销|恢复|停用|注销|踢|下线|卸载|全部|验证)/.test(z.name)).at(-1); if (!y) break;
        await clickBy(y); await settle(900);
      }
      const toast = await p.evaluate(() => [...document.querySelectorAll('.ds-toast')].map((e) => e.innerText.trim()).filter(Boolean).slice(-2).join('；')).catch(() => '');
      await texts(); const open1 = (await look()).dialogs; await goState(u, path); const c1 = await cnt();
      notes.push(`危险操作「${ctx.path}」：${said ? '确认框：' + said + '；' : '没有确认框；'}提示：${toast || '无'}；同名按钮 ${c0} → ${c1}${open1 > s0.dialogs ? '；弹窗没关' : ''}`);
    }
  }, false);
  notes.push(`${u}：真的点了 ${n} 个删除类按钮`);
}

(async () => {
  const b = await launch({ args: ['--disable-gpu-compositing', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const c = await context(b, { ...(MOBILE ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 1000 } }), locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['clipboard-read', 'clipboard-write'] });
  p = await c.newPage(); p.setDefaultTimeout(8000); await jscov.attach(p);
  p.on('dialog', (d) => d.accept().catch(() => {}));
  p.on('pageerror', (e) => note(ctx.page, ctx.path, '脚本错误', e.message + ' ' + (e.stack || '').split('\n')[1]));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) note(ctx.page, ctx.path, '控制台错误', m.text()); });
  p.on('response', async (r) => {
    if (!r.url().startsWith(BASE) || r.status() < 400) return;
    const at = { ...ctx }; let t = ''; try { t = (await r.text()).slice(0, 200); } catch {}
    note(at.page, at.path, '接口 ' + r.status(), r.request().method() + ' ' + r.url().slice(BASE.length).split('?')[0] + ' ' + t + ' 提交：' + (r.request().postData() || '').slice(0, 160));
  });
  if (!GUEST) {
  await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]', { timeout: 60000 }); // 几个盒子同时开时，WebKit 第一页要等很久
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 });
  await p.waitForLoadState('load'); for (let i = 0; i < 4; i++) try { await p.goto(BASE + '/admin/servers'); break; } catch (e) { if (i === 3) throw e; await p.waitForTimeout(2000); } // 上一页还在加载时，火狐会报 ABORTED
  await p.waitForTimeout(4000); // 登录后第一次进后台才弹的提示，先让它弹掉
  }
  const svc = /@svc/.test(PAGES) ? (JSON.stringify(await (await c.request.get(BASE + '/api/service-status')).json()).match(/"public_key":"([^"]+)"/) || [])[1] || 'none' : '';
  const list = PAGES.replace(/@sid/g, () => JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid).replace(/@svc/g, svc).split(',');
  for (const u of list) {
    ctx = { page: u, path: '打开页面' };
    if (process.env.MODE === 'danger') await danger(u).catch((e) => note(u, ctx.path, '删除脚本出错', e.message));
    else if (process.env.MODE !== 'save') await explore(u, null, true).catch((e) => note(u, ctx.path, '点击脚本出错', e.message));
    else { checked = 0; unsaved = 0; await explore(u, (path) => roundtrip(u, path), false).catch((e) => note(u, ctx.path, '保存脚本出错', e.message)); notes.push(`${u}：检查了 ${checked} 项设置能不能存下来，${unsaved} 项没存下来`); }
  }
  await jscov.done(); console.log(`浏览器 ${NAME} ${b.version()}`); await b.close();
  for (const n of notes) console.log('NOTE ' + n);
  for (const f of [...found.values()].sort((a, b2) => a.kind.localeCompare(b2.kind))) console.log(`FOUND [${f.kind}] ${f.page} | ${f.path} | ${f.detail.replace(/\s+/g, ' ')}${f.n > 1 ? ' ×' + f.n : ''}`);
  console.log(`结果：发现 ${found.size} 条，用时 ${Math.round((Date.now() - T0) / 1000)} 秒`);
  fs.writeFileSync('found.json', JSON.stringify([...found.values()], null, 1));
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
