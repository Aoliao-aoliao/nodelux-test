// admin-*.js 共用的点法：进页面、对话框、下拉框、开关、提示条，还有假的 Telegram 接口。
// 用法：require('./lib')(async (t) => { const k = require('./kit/admin')(t); const p = await k.open(); await k.step('名字', async () => { … }); });
const http = require('http');
const esc = (x) => (x instanceof RegExp ? x : new RegExp(String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = (t) => {
  const k = { pages: [], sleep, esc };
  // 开窗口；页面上出现过的提示条都记在 window.__nt 里（提示条 5 秒就消失，不记会漏看）
  k.open = async (o = {}) => {
    const p = await t.open({ ...o, guest: true });
    await p.addInitScript(() => {
      window.__nt = []; const seen = new WeakSet();
      const scan = () => document.querySelectorAll('.ds-toast').forEach((e) => { if (!seen.has(e)) { seen.add(e); window.__nt.push(e.innerText.replace(/\s+/g, ' ').trim()); } });
      const go = () => { new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true }); scan(); };
      document.documentElement ? go() : document.addEventListener('DOMContentLoaded', go);
    });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    k.pages.push(p);
    if (!o.guest) { await t.login(p, o.pass); await p.goto('about:blank'); } // 登录后停在前台首页，首页的立体地图一直占着处理器，先离开
    return p;
  };
  // 只有 # 后面不同时浏览器不会重新加载，所以先回空白页再进
  k.go = async (p, path) => { await p.goto('about:blank'); await p.goto(t.BASE + path); };
  k.reload = async (p) => { await p.reload(); };
  // 最上面的对话框 / 抽屉（可以指定里面有哪些字）
  k.dlg = (p, x) => { const d = p.locator('[role=dialog]:visible,[role=alertdialog]:visible'); return (x ? d.filter({ hasText: esc(x) }) : d).last(); };
  k.btn = (root, x) => root.locator('button:visible').filter({ hasText: x instanceof RegExp ? x : new RegExp('^\\s*' + esc(x).source + '\\s*$') }).last();
  k.sw = (root, label) => root.locator(`button[role=switch][aria-label="${label}"]:visible`).first();
  k.on = async (loc) => (await loc.getAttribute('aria-checked')) === 'true';
  k.set = async (loc, want) => { await loc.waitFor(); if ((await k.on(loc)) !== want) await loc.click(); };
  // 下拉框：点开，选一项
  k.pick = async (p, box, x) => { await box.click(); const o = p.locator('[role=option]:visible').filter({ hasText: esc(x) }).first(); await o.click(); await o.waitFor({ state: 'hidden' }).catch(() => {}); };
  k.radio = (root, group, x) => root.locator(`[role=radiogroup][aria-label="${group}"] [role=radio]`).filter({ hasText: esc(x) }).first();
  // 「更多」菜单里的一项
  k.menu = async (p, opener, x) => { await opener.click(); await p.locator('[role=menuitem]:visible').filter({ hasText: esc(x) }).first().click(); };
  // 勾选框：选中状态不对才点
  k.check = async (label, want = true) => { const i = label.locator('input[type=checkbox]').first(); if ((await i.isChecked()) !== want) await label.click(); if ((await i.isChecked()) !== want) throw new Error('勾选框点了没变'); };
  k.toasts = (p) => p.evaluate(() => window.__nt || []).catch(() => []);
  k.clear = (p) => p.evaluate(() => { window.__nt = []; }).catch(() => {});
  // 等提示条出现（出现过也算），等到后把它和它之前的都划掉
  k.toast = async (p, x, ms = 15000) => {
    const re = esc(x), t0 = Date.now(); let l = [];
    while (Date.now() - t0 < ms) { l = await k.toasts(p); const i = l.findIndex((s) => re.test(s)); if (i >= 0) { await p.evaluate((n) => { window.__nt = window.__nt.slice(n); }, i + 1).catch(() => {}); return l[i]; } await sleep(200); }
    throw new Error(`没看到提示「${re.source}」；出现过的提示：${l.join(' / ') || '没有'}`);
  };
  // 反复试到有结果为止
  k.wait = async (fn, ms = 15000, why = '等不到') => { const t0 = Date.now(); let v; for (;;) { try { v = await fn(); } catch (e) { v = null; if (Date.now() - t0 > ms) throw e; } if (v) return v; if (Date.now() - t0 > ms) throw new Error(typeof why === 'function' ? await why() : why); await sleep(400); } };
  k.setting = (key) => { const r = t.rows(`select v from settings where k='${key}'`)[0]; return r ? JSON.parse(r.v) : null; };
  k.expect = (...re) => t.expect(/REAUTH_REQUIRED/, ...re);
  // 一步：开头清掉旧提示；失败时把当时的提示、对话框一起写出来；这一步里新开的窗口最后都关掉
  k.step = (name, fn) => t.step(name, async () => {
    k.expect(); for (const p of k.pages) if (!p.isClosed()) await k.clear(p);
    const before = k.pages.length, tidy = async () => { for (const p of k.pages.splice(before)) await p.context().close().catch(() => {}); };
    try { const r = await fn(); await tidy(); return r; } catch (e) {
      const [a, ...rest] = String(e.message || e).split('\nCall log'); let more = '';
      for (const p of k.pages.filter((x) => !x.isClosed()).slice(-2)) {
        const l = await k.toasts(p), d = await p.evaluate(() => [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map((x) => x.innerText.replace(/\s+/g, ' ').slice(0, 260)).join(' ‖ ')).catch(() => '');
        more += `；${p.url().replace(t.BASE, '')} 提示：${l.slice(-4).join(' / ') || '无'}；对话框：${d || '无'}`;
      }
      await tidy();
      throw new Error(a.slice(0, 480) + '【现场】' + more.slice(0, 600) + (rest.length ? '\nCall log' + rest.join('\nCall log') : ''));
    }
  });
  // 页面发出去的请求（写操作），用来看点了按钮有没有真的发、发了什么
  k.spy = (p, re) => { const l = [], h = (r) => { if (r.method() !== 'GET' && re.test(r.url())) l.push({ url: r.url().replace(t.BASE, ''), method: r.method(), body: (() => { try { return JSON.parse(r.postData() || 'null'); } catch { return r.postData(); } })() }); }; p.on('request', h); l.stop = () => p.off('request', h); return l; };
  // 假的 Telegram 接口：记下发出去的消息；tap 代替人点消息里的按钮
  k.telegram = (port) => {
    const s = { sent: [], q: [], id: 100, url: `http://127.0.0.1:${port}` };
    const srv = http.createServer((req, res) => {
      let b = ''; req.on('data', (d) => { b += d; }); req.on('end', async () => {
        let j = {}; try { j = JSON.parse(b || '{}'); } catch {}
        const m = req.url.split('?')[0].split('/').pop(), out = (x) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, result: x })); };
        if (m === 'sendMessage') { s.sent.push(j); return out({ message_id: s.sent.length }); }
        if (m === 'getMe') return out({ id: 1, is_bot: true, username: 'test_bot' });
        if (m === 'getUpdates') { const off = j.offset || 0, end = Date.now() + Math.min(j.timeout || 0, 3) * 1000; for (;;) { const r = off < 0 ? s.q.slice(-1) : s.q.filter((x) => x.update_id >= off); if (r.length || Date.now() >= end) return out(r); await sleep(100); } }
        out(true);
      });
    });
    srv.listen(port, '127.0.0.1');
    s.key = (kind) => { const m = JSON.stringify(s.sent).match(new RegExp(`nlx2fa:${kind}:[0-9a-f]+`, 'g')); return m && m[m.length - 1]; };
    s.tap = (data, chat = 10001) => { s.id++; s.q.push({ update_id: s.id, callback_query: { id: 'cb' + s.id, data, from: { id: chat }, message: { message_id: 1, text: '原消息', chat: { id: chat } } } }); };
    s.config = (p) => t.api(p, '/api/admin/v1/notification/telegram/config', { enabled: true, token: '123456:TEST', chatIds: ['10001'], webhook: false, baseApiUrl: s.url });
    return s;
  };
  return k;
};
