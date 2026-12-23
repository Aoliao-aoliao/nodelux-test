// 查前端代码里有没有按浏览器自己的时区写时间的地方（页面上的时间一律按北京时间，用 app/business-time）。只看代码，不开浏览器。
// 用法：node tz-lint.js；确实要用浏览器时区的那一行，末尾注释写「浏览器时区」
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '../../../frontend');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(jsx?|tsx?)$/.test(e.name) ? [path.join(d, e.name)] : []));
// 从左括号开始，取到配对的右括号
const args = (s, i) => { let n = 0, q = ''; for (let k = i; k < s.length; k++) { const c = s[k]; if (q) { if (c === '\\') k++; else if (c === q) q = ''; continue; } if (c === '"' || c === "'" || c === '`') q = c; else if ('([{'.includes(c)) n++; else if (')]}'.includes(c) && !--n) return s.slice(i + 1, k); } return s.slice(i + 1); };
const top = (a) => { let n = 0, q = '', c = 1; for (const x of a) { if (q) { if (x === q) q = ''; continue; } if ('"\'`'.includes(x)) q = x; else if ('([{'.includes(x)) n++; else if (')]}'.includes(x)) n--; else if (x === ',' && !n) c++; } return a.trim() ? c : 0; };
const RULES = [
  [/\.(?:get|set)(?:FullYear|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds)\(/g, () => true, '取的是浏览器时区的年月日时分'],
  [/\.getTimezoneOffset\(/g, () => true, '用了浏览器的时区差'],
  [/\.toLocale(?:Date|Time)String\(/g, (a) => !/timeZone/.test(a), '没指定时区'],
  [/new Date\([^;]{0,80}?\)\s*\.toLocaleString\(/g, (a) => !/timeZone/.test(a), '没指定时区'],
  [/\.toLocaleString\(/g, (a) => /\b(month|day|hour|minute|dateStyle|timeStyle)\b/.test(a) && !/timeZone/.test(a), '没指定时区'],
  [/\bIntl\.DateTimeFormat\(/g, (a) => !/timeZone/.test(a) && a.trim() !== '' && !/^\s*\w+,\s*\w+\s*$/.test(a), '没指定时区'],
  [/\b(?:dateFormatter|formatDate)\(/g, (a) => a.includes('{') && !/timeZone/.test(a), '没指定时区'],
  [/new Date\(/g, (a) => top(a) > 1, '按浏览器时区拼的日期'],
];
let bad = 0;
for (const f of [...walk(ROOT + '/src'), ...fs.readdirSync(ROOT + '/public').filter((x) => x.endsWith('.js')).map((x) => path.join(ROOT, 'public', x))]) {
  const s = fs.readFileSync(f, 'utf8'), seen = new Set();
  for (const [re, test, why] of RULES) for (const m of s.matchAll(re)) {
    const i = m.index + m[0].length - 1, ls = s.lastIndexOf('\n', m.index) + 1, line = s.slice(ls, (s.indexOf('\n', m.index) + 1 || s.length + 1) - 1), no = s.slice(0, m.index).split('\n').length;
    if (/^\s*(\/\/|\*)/.test(line) || line.includes('浏览器时区') || seen.has(no) || !test(args(s, i))) continue;
    seen.add(no); bad++; console.log(`FOUND [按浏览器时区] ${path.relative(ROOT, f).replace(/\\/g, '/')}:${no} ${why} | ${line.trim().slice(0, 140)}`);
  }
}
console.log(bad ? `有 ${bad} 处` : '代码里没有按浏览器时区写时间的地方'); process.exit(bad ? 1 : 0);
