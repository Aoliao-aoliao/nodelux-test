// 夹在客户端和面板之间，把每个请求原样转过去并记一行（不记令牌），用来看真客户端到底发了什么。
// 用法：node proxy.mjs <监听端口> <面板端口> <记录文件>；往 /__ip 发一个 IP，之后的请求就当成从这个地址来的。
import http from 'node:http';
import fs from 'node:fs';

const [, , port, target, file] = process.argv;
let ip = '';
const agent = new http.Agent({ keepAlive: true });

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (req.url.startsWith('/__ip')) { ip = body.toString(); res.end('ok'); return; }
    const headers = { ...req.headers };
    if (ip) { headers['x-real-ip'] = ip; headers['x-forwarded-for'] = ip; }
    const t0 = Date.now();
    const up = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers, agent }, (r) => {
      const out = [];
      r.on('data', (c) => out.push(c));
      r.on('end', () => {
        const b = Buffer.concat(out);
        res.writeHead(r.statusCode, r.headers);
        res.end(b);
        let rpc = '', err = '';
        try { const j = JSON.parse(body); rpc = Array.isArray(j) ? j.map((x) => x.method).join(',') : j.method + (j.params?.name ? ':' + j.params.name : '') + (j.params?.protocolVersion ? '@' + j.params.protocolVersion : ''); } catch { /* 不是 JSON */ }
        try { const j = JSON.parse(b); err = j.error ? JSON.stringify(j.error).slice(0, 200) : ''; } catch { /* 不是 JSON */ }
        const h = req.headers;
        fs.appendFileSync(file, JSON.stringify({
          at: t0, ms: Date.now() - t0, m: req.method, path: req.url.slice(0, 700), st: r.statusCode, rpc, err, bytes: b.length,
          ver: h['mcp-protocol-version'], accept: h.accept, origin: h.origin, ua: h['user-agent'], auth: h.authorization ? h.authorization.slice(0, 15) + '…' : undefined,
          mcp: Object.keys(h).filter((k) => k.startsWith('mcp-')).join(','),
          reg: req.url === '/oauth/register' ? body.toString().slice(0, 600) : undefined,
          loc: r.headers.location,
        }) + '\n');
      });
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    res.on('close', () => { if (!res.writableEnded) up.destroy(); });   // 客户端断开，面板那边也断开
    up.end(body);
  });
}).listen(Number(port), '127.0.0.1');
