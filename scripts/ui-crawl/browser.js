// 开浏览器，几个脚本共用。不设环境变量时和原来一样：用机器上装好的 Chrome。
//   BROWSER   chromium（默认）/ webkit（Safari 用的内核）/ firefox；后两种要先装：npx playwright install --with-deps webkit firefox
//   VIEW      mobile 用手机打开：webkit 按 iPhone 的参数（PHONE 可以换机型），firefox 没有手机模式，只把窗口变窄
//   TZID、LOCALE   浏览器的时区和语言，默认 Asia/Shanghai、zh-CN
const pw = require('playwright-core');
const NAME = process.env.BROWSER || 'chromium', MOBILE = process.env.VIEW === 'mobile';
const PHONE = pw.devices[process.env.PHONE || 'iPhone 15'];
const launch = (o = {}) => {
  if (NAME === 'chromium') return pw.chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', ...o });
  const { args, ...rest } = o; // 启动参数是给 Chrome 的，另外两种不认
  return pw[NAME].launch(rest);
};
// 每个窗口的参数：把只有 Chrome 才支持的去掉，时区和语言按环境变量换
const context = (b, o = {}) => {
  const c = { ...o, ...(process.env.TZID ? { timezoneId: process.env.TZID } : {}), ...(process.env.LOCALE ? { locale: process.env.LOCALE } : {}) };
  if (NAME !== 'chromium') delete c.permissions; // 剪贴板权限只有 Chrome 能预先给
  if (NAME === 'webkit' && c.isMobile) Object.assign(c, { userAgent: PHONE.userAgent, viewport: PHONE.viewport, deviceScaleFactor: PHONE.deviceScaleFactor });
  if (NAME === 'firefox') { delete c.isMobile; }
  return b.newContext(c);
};
module.exports = { NAME, MOBILE, PHONE, launch, context };
