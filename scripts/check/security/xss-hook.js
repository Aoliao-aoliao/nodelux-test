// 用 node --require 带进 ui-crawl/crawl.js：每个页面里顺带找 javascript: 链接，弹窗也算脚本被执行。
// 找到了就请求一个不存在的接口，crawl.js 会把它连同当时在点什么一起记下来。
const { chromium } = require('playwright-core');
const launch = chromium.launch.bind(chromium);
chromium.launch = async (o) => {
  const b = await launch(o), make = b.newContext.bind(b);
  b.newContext = async (x) => {
    const c = await make(x);
    await c.addInitScript(() => {
      const seen = new Set();
      window.alert = () => fetch('/api/xss-hit');
      setInterval(() => {
        for (const e of document.querySelectorAll('a[href],area[href],iframe[src],form[action],object[data],embed[src]')) {
          const u = e.getAttribute('href') || e.getAttribute('src') || e.getAttribute('action') || e.getAttribute('data') || '';
          if (!/^[\s\u0000-\u001f]*javascript:/i.test(u) || /React has blocked|void\(0\)/.test(u) || seen.has(u)) continue;
          seen.add(u); fetch('/api/xss-link');
        }
      }, 400);
    });
    return c;
  };
  return b;
};
