// 把后台每一页的按钮、标签、开关、菜单都点一遍，记下报错；再把每个表单改一遍、保存、刷新，看有没有真的存下来。
// 用法：node crawl.js <面板地址> <密码> <页面1,页面2…>
const { chromium } = require('playwright-core');
const fs = require('fs');
const [,, BASE, PASS, PAGES] = process.argv;
const LIMIT = Number(process.env.LIMIT_MS || 11 * 60000), T0 = Date.now();
const left = () => LIMIT - (Date.now() - T0);
const DANGER = /退出|登出|删除|清空|清除全部|重置|恢复备份|开始恢复|卸载|切换数据库|重启|注销|停用全部|撤销|踢|下线|升级面板|立即更新/;
const SAVE = /^(保存|保存.*|应用|确定|确认修改)$/;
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
  const scope = pops.at(-1) || ds.at(-1) || document.querySelector('main') || document.body;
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
// 点第 nth 个同名元素
const clickBy = async (it) => p.evaluate(({ it, scanSrc }) => {
  const vis = (e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return e.checkVisibility() && r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && c.display !== 'none' && c.pointerEvents !== 'none'; };
  const ds = [...document.querySelectorAll('[role=dialog],dialog[open]')].filter(vis);
  const pops = [...document.querySelectorAll('[role=menu],[role=listbox]')].filter(vis);
  const scope = pops.at(-1) || ds.at(-1) || document.querySelector('main') || document.body;
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.title || e.getAttribute('data-tooltip') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  let n = -1;
  for (const e of scope.querySelectorAll('button,[role=tab],[role=switch],[role=menuitem],[role=radio],summary,a[href^="#"]')) {
    if (!vis(e) || e.disabled || e.getAttribute('aria-disabled') === 'true') continue;
    if ((e.getAttribute('role') || e.tagName.toLowerCase()) === it.role && name(e) === it.name && ++n === it.nth) {
      e.scrollIntoView({ block: 'center' }); e.focus?.(); e.click(); return true;
    }
  }
  return false;
}, { it });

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
};
const settle = async (ms = 350) => { await p.waitForTimeout(ms); await p.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {}); };
const EMPTY = { dialogs: 0, pops: 0, title: '', items: [] };
const look = async () => (await p.evaluate(scan).catch(() => null)) || EMPTY;
const open = async (u) => {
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
      if (!done) { missed++; if (process.env.DEBUG) notes.push(`点不到「${ctx.path}」${JSON.stringify(x)}；此时有：${(await look()).items.map((y) => y.role + ':' + y.name).join(' / ').slice(0, 500)}`); continue; }
      n++; await settle(300); if (clickAll) await texts();
      const t = await look();
      if (!new RegExp('^' + BASE + '/admin').test(p.url()) || new URL(p.url()).pathname !== new URL(BASE + u).pathname) { await goState(u, path); continue; }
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
  const info = await e.evaluate((x) => ({ type: x.type, min: x.min, max: x.max, step: x.step, mode: x.inputMode })).catch(() => null);
  if (!info || /搜索|筛选/.test(k)) return;
  const num = info.type === 'number' || info.mode === 'numeric' || info.mode === 'decimal' || (/^\d+$/.test(v) && v.length < 7);
  if (!num) return; // 文字内容含义太多，只试数字和开关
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
    if (after !== want) { unsaved++; note(u, ctx.path, '没存下来', `原来 ${cur}，改成 ${want}，刷新后是 ${after}${err ? '；提示：' + err : ''}${save ? '' : '（没有保存按钮）'}`); }
  }
}

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const c = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['clipboard-read', 'clipboard-write'] });
  p = await c.newPage(); p.setDefaultTimeout(8000);
  p.on('dialog', (d) => d.accept().catch(() => {}));
  p.on('pageerror', (e) => note(ctx.page, ctx.path, '脚本错误', e.message + ' ' + (e.stack || '').split('\n')[1]));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) note(ctx.page, ctx.path, '控制台错误', m.text()); });
  p.on('response', async (r) => {
    if (!r.url().startsWith(BASE) || r.status() < 400) return;
    const at = { ...ctx }; let t = ''; try { t = (await r.text()).slice(0, 200); } catch {}
    note(at.page, at.path, '接口 ' + r.status(), r.request().method() + ' ' + r.url().slice(BASE.length).split('?')[0] + ' ' + t + ' 提交：' + (r.request().postData() || '').slice(0, 160));
  });
  await p.goto(BASE + '/login'); await p.fill('input[type=password]', PASS); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  await p.goto(BASE + '/admin/servers'); await p.waitForTimeout(4000); // 登录后第一次进后台才弹的提示，先让它弹掉
  const list = PAGES.replace(/@sid/g, () => JSON.parse(fs.readFileSync('/tmp/nlx-ui/agent.json', 'utf8')).sid).split(',');
  for (const u of list) {
    ctx = { page: u, path: '打开页面' };
    if (process.env.MODE !== 'save') await explore(u, null, true).catch((e) => note(u, ctx.path, '点击脚本出错', e.message));
    else { checked = 0; unsaved = 0; await explore(u, (path) => roundtrip(u, path), false).catch((e) => note(u, ctx.path, '保存脚本出错', e.message)); notes.push(`${u}：检查了 ${checked} 项设置能不能存下来，${unsaved} 项没存下来`); }
  }
  await b.close();
  for (const n of notes) console.log('NOTE ' + n);
  for (const f of [...found.values()].sort((a, b2) => a.kind.localeCompare(b2.kind))) console.log(`FOUND [${f.kind}] ${f.page} | ${f.path} | ${f.detail.replace(/\s+/g, ' ')}${f.n > 1 ? ' ×' + f.n : ''}`);
  console.log(`结果：发现 ${found.size} 条，用时 ${Math.round((Date.now() - T0) / 1000)} 秒`);
  fs.writeFileSync('found.json', JSON.stringify([...found.values()], null, 1));
})().catch((e) => { console.log('FOUND [脚本] ' + e.stack); process.exit(1); });
