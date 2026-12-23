// 真 Safari 不能在页面加载前塞脚本，所以隔一层转发：网页最前面加上记录报错、实时数据帧数的脚本。safari.js 和 ios-remote.js 共用
// open(面板地址, 端口, { cookie 每个请求都带上它（不用登录），写成函数就每次现问；css 改样式再给；page 有人打开网页时叫一声；slow(网址) 这个请求拖多少毫秒再转发；
//   alive 页面每半秒报一次平安，返回 { go: 网址 } 就让它换页面，返回 { run: 脚本网址 } 就让它跑一段脚本；route(请求, 回应) 自己处理这个网址就返回 true；extra 再加一段页面里跑的脚本，它的 window.__more() 会跟着平安一起报回来 })
const http = require('http'), net = require('net');
const HOOK = `window.__e=[];window.__f=0;window.__back=0;addEventListener('error',function(e){if(e.message&&!/ResizeObserver loop/.test(e.message))__e.push(e.message+' '+(e.filename||'').split('/').pop()+':'+e.lineno)});addEventListener('unhandledrejection',function(e){__e.push('没处理的错误 '+(e.reason&&e.reason.message||e.reason))});(function(c){console.error=function(){__e.push('控制台 '+[].map.call(arguments,function(x){return x&&x.stack?x+' @ '+String(x.stack).split('\\n').slice(0,4).join(' < ').replace(/https?:[^ ]*\\//g,''):String(x)}).join(' ').slice(0,500));c.apply(console,arguments)}})(console.error);addEventListener('pageshow',function(e){if(e.persisted)__back++});(function(P){var g=P.getImageData;P.getImageData=function(){try{return g.apply(this,arguments)}catch(e){__e.push('读画布出错 '+e);throw e}}})(CanvasRenderingContext2D.prototype);(function(W){window.WebSocket=function(u,p){var w=p?new W(u,p):new W(u);w.addEventListener('message',function(){__f++});return w};window.WebSocket.prototype=W.prototype;['CONNECTING','OPEN','CLOSING','CLOSED'].forEach(function(k){window.WebSocket[k]=W[k]})})(WebSocket);(function(f){window.fetch=function(u){return f.apply(this,arguments).then(function(r){if(r.status>=400)__e.push('接口 '+r.status+' '+r.url.replace(location.origin,''));return r})}})(window.fetch);`;
const ALIVE = `(function(){var id=location.href;window.__taps=[];addEventListener('pointerdown',function(e){__taps.push([Math.round(e.clientX),Math.round(e.clientY),e.target.tagName])},true);setInterval(function(){var x=new XMLHttpRequest;x.open('GET','/__alive?'+encodeURIComponent(JSON.stringify({id:id,see:document.visibilityState==='visible',len:document.body?document.body.innerText.replace(/\\s+/g,' ').length:0,text:document.body?document.body.innerText.replace(/\\s+/g,' ').slice(0,80):'',e:__e.slice(0,4),x:window.__more?window.__more():undefined})));x.onload=function(){if(!x.responseText)return;var c=JSON.parse(x.responseText);if(c.go)location.href=c.go;if(c.run){var s=document.createElement('script');s.src=c.run;document.head.appendChild(s)}};x.send()},500)})();`;
const BLUR = '<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;height:300px;background:repeating-linear-gradient(90deg,#000 0 6px,#fff 6px 12px)}div{position:absolute;inset:20px;-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}</style><div></div>';
exports.open = (base, port, o = {}) => new Promise((done) => {
  const up = new URL(base), heads = (h) => o.cookie ? { ...h, cookie: typeof o.cookie === 'function' ? o.cookie() : o.cookie } : h;
  const proxy = http.createServer((q, s) => {
    if (q.url === '/__hook.js') { s.setHeader('Content-Type', 'text/javascript'); return s.end(HOOK + (o.alive ? ALIVE : '') + (o.extra || '')); }
    if (q.url.startsWith('/__blank')) { s.setHeader('Content-Type', 'text/html'); return s.end('<!doctype html><head><meta name=viewport content="width=device-width,initial-scale=1"><script src="/__hook.js"></script></head><body style="height:100vh">'); }
    if (q.url === '/__blur') { s.setHeader('Content-Type', 'text/html'); return s.end(BLUR); }
    if (q.url.startsWith('/__alive?')) { const c = o.alive && o.alive(JSON.parse(decodeURIComponent(q.url.slice(9)))); return s.end(c ? JSON.stringify(c) : ''); }
    if (o.route && o.route(q, s)) return;
    const go = () => { const r = http.request({ host: up.hostname, port: up.port, method: q.method, path: q.url, agent: false /* 每次新开连接，不会碰上面板刚好关掉的旧连接 */, headers: { ...heads(q.headers), 'accept-encoding': 'identity' } }, (a) => {
      const type = a.headers['content-type'] || '', html = /text\/html/.test(type); if (!html && !(o.css && /text\/css/.test(type))) { s.writeHead(a.statusCode, a.headers); return a.pipe(s); }
      if (html && o.page) o.page(q.url);
      const b = []; a.on('data', (x) => b.push(x)); a.on('end', () => { const h = { ...a.headers }, t = Buffer.concat(b).toString(); delete h['content-length']; delete h['transfer-encoding']; s.writeHead(a.statusCode, h); s.end(html ? t.replace('<head>', '<head><script src="/__hook.js"></script>') : o.css(t)); });
    });
    r.on('error', (e) => { console.log(`  转发出错 ${q.url} ${e.message}`); s.destroy(); }); q.pipe(r); }, ms = o.slow ? o.slow(q.url) : 0;
    if (ms) setTimeout(go, ms); else go();
  });
  proxy.on('upgrade', (q, a, head) => { const b = net.connect(up.port, up.hostname, () => { b.write(`${q.method} ${q.url} HTTP/1.1\r\n` + Object.entries(heads(q.headers)).map(([k, v]) => `${k}: ${v}\r\n`).join('') + '\r\n'); b.write(head); b.pipe(a); a.pipe(b); }); b.on('error', () => a.destroy()); a.on('error', () => b.destroy()); });
  proxy.listen(port, '127.0.0.1', done);
});
