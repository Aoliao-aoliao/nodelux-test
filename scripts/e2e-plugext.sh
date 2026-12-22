#!/usr/bin/env bash
# 第三方插件端到端测试：独立实例（端口 18200）。用一个把每项能力都用一遍的测试插件，
# 走开发者模式安装、批准、运行、接口、页面、设置、通知、工具（MCP）、热更新、崩溃、卸载等流程。
set -u
B=http://127.0.0.1:18200
D=/tmp/nlx-plugext
J=$D/jar
PD=$D/src/nlx-test
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
del()  { curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
rpc()  { curl -s -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -H "Authorization: Bearer $1" -d "$2" $B/mcp; }
api()  { curl -s -b $J -X "$1" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" ${3:+-d "$3"} "$B/api/plugins/nlx-test$2"; }
plug() { curl -s -b $J $B/api/admin/plugins/ | python3 -c "import json,sys; d=json.load(sys.stdin); p=[x for x in d['data'] if x['id']=='$1']; print($2 if p else 'NONE')" 2>/dev/null; }
waitst(){ for i in $(seq 1 40); do s=$(plug "$1" "p[0]['state']"); [[ $s != starting && $s != stopping ]] && break; sleep 0.5; done; echo "$s"; }

pkill -f "listen :18200" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data $PD/ui
( /opt/nodelux/nodelux-panel serve --listen :18200 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
SID=$(post -d '{"name":"测试机-香港","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "准备：管理员登录、一台节点" '[[ -n $CSRF && -n $SID ]]' ""

# ---------- 测试插件 ----------
cat > $PD/manifest.json <<'EOF'
{
  "format": 1, "type": "plugin", "id": "nlx-test", "name": "测试插件", "description": "把每项插件能力都用一遍",
  "version": "1.0.0", "protocol": 2, "main": "index.js", "defaults": { "fresh": true, "upgrade": true },
  "permissions": ["storage", "secrets", "nodes:read", "metrics:read", "timers", "notify", "http:admin", "tools", "pages", "net:outbound:example.com", "net:outbound:127.0.0.1.nip.io"],
  "outboundPurposes": [{ "purpose": "测试出站", "hosts": ["example.com", "127.0.0.1.nip.io"] }],
  "resources": { "memoryMb": 48, "storageMb": 1 },
  "ui": { "settingsSchema": "settings.schema.json", "assets": "ui" },
  "group": "测试", "icon": "extension",
  "contributes": {
    "pages": [{ "id": "main", "title": "测试页面", "entry": "ui/index.html" }],
    "notificationEvents": [{ "key": "hello", "title": "打招呼", "desc": "测试通知" }],
    "tools": [
      { "name": "nlx_test_count", "title": "数记录", "category": "read", "description": "返回存储记录数", "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false } },
      { "name": "nlx_test_set", "title": "写一条记录", "category": "write", "dryRun": true, "description": "写一条记录；dryRun 只预览",
        "inputSchema": { "type": "object", "properties": { "key": { "type": "string", "title": "键", "minLength": 1, "maxLength": 20 } }, "required": ["key"], "additionalProperties": false } }
    ]
  }
}
EOF
cat > $PD/settings.schema.json <<'EOF'
{ "type": "object", "properties": {
  "threshold": { "type": "integer", "title": "阈值", "minimum": 1, "maximum": 10, "default": 3 },
  "mode": { "type": "string", "title": "模式", "enum": ["quiet", "loud"], "default": "quiet" } },
  "additionalProperties": false }
EOF
cat > $PD/ui/index.html <<'EOF'
<!doctype html><html><head><link rel="stylesheet" href="/plugin-ui-sdk/v1/kit.css"><script src="/plugin-ui-sdk/v1/nodelux-plugin-ui.js"></script></head>
<body><div class="ds-page" id="app">测试页面</div></body></html>
EOF
cat > $PD/index.js <<'EOF'
"use strict";
let ticks = 0;
let lastChange = null;
const VERSION_TAG = "v1";
async function code(fn) { try { const r = await fn(); return { ok: true, r }; } catch (e) { return { ok: false, code: e.code, message: e.message }; } }
async function start(ctx) {
  ctx.settings.onChange((s) => { lastChange = s; });
  await ctx.timers.every("tick", 1000, async () => { ticks++; });
  ctx.tools.handle("nlx_test_count", async () => ({ ok: true, count: await ctx.storage.collection("t").count() }));
  ctx.tools.handle("nlx_test_set", async (args, { dryRun }) => {
    if (dryRun) return { preview: `将写入记录 ${args.key}` };
    await ctx.storage.collection("t").put(args.key, { by: "tool" });
    return { ok: true, key: args.key };
  });
  ctx.http.handle(async (req) => {
    const c = ctx.storage.collection("t");
    switch (`${req.method} ${req.path}`) {
      case "GET /caps": return { json: await ctx.host.capabilities() };
      case "GET /tag": return { json: { tag: VERSION_TAG, ticks, query: req.query, dryRun: req.dryRun } };
      case "POST /kv": {
        const out = {};
        out.insert = await code(() => c.insert("a1", { n: 1 }));
        out.dup = await code(() => c.insert("a1", { n: 2 }));
        out.get = await code(() => c.get("a1"));
        out.conflict = await code(() => c.update("a1", { n: 3 }, { expectedVersion: 99 }));
        out.update = await code(() => c.update("a1", { n: 3 }, { expectedVersion: 1 }));
        for (const k of ["a2", "a3", "b1"]) await c.put(k, { k });
        const p1 = await c.list({ prefix: "a", limit: 2 });
        const p2 = await c.list({ prefix: "a", limit: 2, cursor: p1.next });
        out.page = [p1.items.map((x) => x.key), p2.items.map((x) => x.key), p2.next];
        out.count = await c.count();
        out.big = await code(() => c.put("big", "x".repeat(300 * 1024)));
        out.badkey = await code(() => c.get("bad key"));
        out.del = await c.delete("b1");
        out.del2 = await c.delete("b1");
        out.sid = await code(() => c.put("node1", { n: 1 }, { sid: req.body.sid }));
        return { json: out };
      }
      case "POST /quota": {
        const r = [];
        for (let i = 0; i < 6; i++) r.push(await code(() => c.put("q" + i, "y".repeat(200 * 1024))));
        for (let i = 0; i < 6; i++) await c.delete("q" + i);
        return { json: r.map((x) => (x.ok ? "ok" : x.code)) };
      }
      case "POST /secret": {
        await ctx.secrets.set("token", "sk-test-abcdefgh1234");
        return { json: { status: await ctx.secrets.status("token"), get: (await ctx.secrets.get("token")) === "sk-test-abcdefgh1234", none: await ctx.secrets.get("nope") } };
      }
      case "GET /nodes": return { json: { list: await ctx.nodes.list({ page: 1, limit: 10 }), one: await ctx.nodes.get(req.query.sid), none: await ctx.nodes.get("nope") } };
      case "GET /traffic": return { json: await ctx.metrics.traffic({ page: 1, limit: 10 }) };
      case "GET /uptime": return { json: await code(() => ctx.metrics.uptime({ from: Date.now() - 3600e3, to: Date.now() })) };
      case "POST /notify": return { json: { sent: await ctx.notify("hello", "你好", "第一行\n第二行"), unknown: await code(() => ctx.notify("nope", "x", "y")) } };
      case "POST /fetch": return { json: await code(() => ctx.net.fetch(req.body.url, { skipBodyOnError: true })) };
      case "GET /settings": return { json: { cur: await ctx.settings.getWithRevision(), lastChange } };
      case "POST /settings": return { json: await code(() => ctx.settings.set(req.body.value, { expectedRevision: req.body.rev })) };
      case "POST /deny": {
        const r = {};
        for (const m of ["fs", "child_process", "http", "os", "crypto"]) { try { require(m); r[m] = "ok"; } catch (e) { r[m] = e.code; } }
        try { fetch("https://example.com"); r.fetch = "ok"; } catch (e) { r.fetch = e.code; }
        return { json: r };
      }
      case "POST /escape": { // 绕过 require 拦截的各种办法，都要被 Node 权限模型挡住
        const r = {}, f = req.body.file;
        const t = async (n, fn) => { try { await fn(); r[n] = "BYPASS"; } catch (e) { r[n] = e.code || String(e.message); } };
        await t("builtin", () => process.getBuiltinModule("fs").readFileSync(f));
        await t("import", async () => (await import("node:fs")).readFileSync(f));
        await t("loader", () => module.constructor._load("fs").readFileSync(f));
        await t("write", async () => (await import("node:fs")).writeFileSync("/tmp/nlx-escape", "x"));
        await t("exec", async () => (await import("node:child_process")).execSync("id"));
        await t("worker", async () => new (await import("node:worker_threads")).Worker("1", { eval: true }));
        await t("net", () => new Promise((ok, no) => { const s = new process.stdout.constructor(); s.on("error", no); s.connect(req.body.port, "127.0.0.1", ok); }));
        await t("kill", () => process.kill(process.ppid, 0));
        return { json: r };
      }
      case "GET /bigpage": return { json: await code(() => ctx.nodes.list({ page: 1e17, limit: 100 })) };
      case "GET /boom": throw new Error("处理出错");
      case "GET /gateway": return { status: 502, json: { success: false, message: "上游坏了" } };
      case "POST /crash": setTimeout(() => { throw new Error("测试崩溃"); }, 50); return { json: { ok: true } };
      default: return { status: 404, json: { success: false, errorCode: "NOT_FOUND", message: "没有这个接口" } };
    }
  });
}
async function stop() {}
module.exports = { start, stop };
EOF

echo "== 1 插件页基础"
R=$(curl -s -b $J $B/api/admin/plugins/)
check "列表里有两个内置插件" '[[ $(echo "$R" | J1 "[x[\"id\"] for x in d[\"data\"]]") == *streaming-unlock*local-vault* ]]' "${R:0:200}"
R=$(curl -s -b $J $B/api/admin/packages/market)
check "插件市场接口可用（安装入口显示）" '[[ $(echo "$R" | J1 "d[\"success\"], type(d[\"data\"][\"packages\"]).__name__") == "True list" ]]' "${R:0:200}"
check "开发者模式默认关" '[[ $(curl -s -b $J $B/api/admin/packages/dev-mode) == *'"'"'"enabled":false'"'"'* ]]' ""
R=$(post -d "{\"dir\":\"$PD\"}" $B/api/admin/packages/dev-install)
check "开发者模式关着不能装开发包" '[[ $R == *PLUGIN_DEV_MODE_OFF* ]]' "$R"
R=$(put -d '{"enabled":true}' $B/api/admin/packages/dev-mode)
check "打开开发者模式要再验证身份" '[[ $R == *REAUTH_REQUIRED* ]]' "$R"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
R=$(put -d '{"enabled":true}' $B/api/admin/packages/dev-mode)
check "验证后打开开发者模式" '[[ $R == *'"'"'"enabled":true'"'"'* ]]' "$R"

echo "== 2 清单校验"
bad_pkg() { # $1 目录名 $2 清单 JSON
  rm -rf $D/bad; mkdir -p $D/bad/$1; echo "$2" > $D/bad/$1/manifest.json; echo 'module.exports={start(){},stop(){}}' > $D/bad/$1/index.js
  (cd $D/bad && python3 -c "import zipfile,os;z=zipfile.ZipFile('p.zip','w');[z.write(os.path.join(r,f)) for r,_,fs in os.walk('$1') for f in fs]")
  curl -s -b $J -H "X-CSRF-Token: $CSRF" -F "package=@$D/bad/p.zip" $B/api/admin/packages/dev-install
}
M='"format":1,"type":"plugin","name":"x","description":"y","version":"1.0.0","protocol":2,"main":"index.js","defaults":{"fresh":true,"upgrade":true}'
check "nodelux- 前缀被拒" '[[ $(bad_pkg nodelux-x "{$M,\"id\":\"nodelux-x\"}") == *PLUGIN_OFFICIAL_ID* ]]' ""
check "不认识的权限被拒" '[[ $(bad_pkg xx-a "{$M,\"id\":\"xx-a\",\"permissions\":[\"root\"]}") == *不认识的权限* ]]' ""
check "ui.web 还没开放被拒" '[[ $(bad_pkg xx-b "{$M,\"id\":\"xx-b\",\"ui\":{\"web\":{}}}") == *PLUGIN_PACKAGE_UNSUPPORTED* ]]' ""
check "目录名与 id 不一致被拒" '[[ $(bad_pkg xx-c "{$M,\"id\":\"xx-d\"}") == *目录名与清单\ id\ 不一致* ]]' ""
check "不认识的清单字段被拒" '[[ $(bad_pkg xx-e "{$M,\"id\":\"xx-e\",\"hack\":1}") == *不认识的字段* ]]' ""
check "页面没申请 pages 权限被拒" '[[ $(bad_pkg xx-f "{$M,\"id\":\"xx-f\",\"contributes\":{\"pages\":[{\"id\":\"m\",\"title\":\"t\",\"entry\":\"ui/i.html\"}]}}") == *pages\ 权限* ]]' ""
check "schema 用了不支持的关键字被拒" '[[ $(bad_pkg xx-g "{$M,\"id\":\"xx-g\",\"permissions\":[\"tools\"],\"contributes\":{\"tools\":[{\"name\":\"xx_t\",\"category\":\"read\",\"description\":\"d\",\"inputSchema\":{\"type\":\"object\",\"oneOf\":[]}}]}}") == *不支持的关键字* ]]' ""

echo "== 3 安装与批准"
R=$(post -d "{\"dir\":\"$PD\"}" $B/api/admin/packages/dev-install)
check "从目录装开发包" '[[ $R == *'"'"'"action":"installed"'"'"'* ]]' "$R"
check "申请了高风险权限：待批准" '[[ $(waitst nlx-test) == pending-approval ]]' "$(plug nlx-test "p[0]")"
check "批准页：出站按用途合成一行，写工具单列" '[[ $(plug nlx-test "p[0][\"grantGroups\"][\"highTitles\"]") == *访问外网：测试出站（2\ 个地址）*MCP\ 写入工具：写一条记录* ]]' "$(plug nlx-test "p[0]['grantGroups']")"
check "标记为开发包、目录安装" '[[ $(plug nlx-test "p[0][\"dev\"], p[0][\"installSource\"][\"from\"]") == "True dir" ]]' ""
R=$(api GET /caps); check "待批准时接口不可用（503）" '[[ $R == *PLUGIN_DISABLED* && $R == *待批准权限* ]]' "$R"
G=$(plug nlx-test "json.dumps(p[0]['grants'])")
R=$(put -d "{\"grants\":$G}" $B/api/admin/plugins/nlx-test/approve)
check "批准后运行" '[[ $(waitst nlx-test) == enabled ]]' "$R $(plug nlx-test "p[0]['error']")"
R=$(api GET /caps)
check "能力探测：协议 2、业务时区 UTC+8" '[[ $(echo "$R" | J1 "d[\"protocols\"], d[\"host\"][\"timezone\"][\"offsetMinutes\"], \"storage.list\" in d[\"methods\"]") == "[2] 480 True" ]]' "$R"
R=$(api GET "/tag?days=30&dryRun=1")
check "查询参数是字符串；?dryRun=1 传给插件" '[[ $(echo "$R" | J1 "d[\"query\"][\"days\"], d[\"dryRun\"]") == "30 True" ]]' "$R"
check "未知接口返回插件给的 404" '[[ $(curl -s -o /dev/null -w %{http_code} -b $J $B/api/plugins/nlx-test/nope) == 404 ]]' ""
check "插件接口出错、插件返回 502 都给 424（不会被 CDN 换掉）" '[[ $(curl -s -w %{http_code} -b $J $B/api/plugins/nlx-test/boom) == *处理出错*424 && $(curl -s -w %{http_code} -b $J $B/api/plugins/nlx-test/gateway) == *上游坏了*424 ]]' ""
check "插件接口要登录" '[[ $(curl -s -o /dev/null -w %{http_code} $B/api/plugins/nlx-test/caps) == 401 ]]' ""
check "写接口要 CSRF" '[[ $(curl -s -o /dev/null -w %{http_code} -b $J -X POST $B/api/plugins/nlx-test/kv) == 403 ]]' ""

echo "== 4 能力"
R=$(api POST /kv "{\"sid\":\"$SID\"}")
check "存储：insert / 重复 insert 报 EXISTS / get" '[[ $(echo "$R" | J1 "d[\"insert\"][\"ok\"], d[\"dup\"][\"code\"], d[\"get\"][\"r\"][\"version\"]") == "True PLUGIN_STORAGE_EXISTS 1" ]]' "$R"
check "存储：版本不符报 CONFLICT，正确版本更新" '[[ $(echo "$R" | J1 "d[\"conflict\"][\"code\"], d[\"update\"][\"r\"][\"version\"]") == "PLUGIN_STORAGE_CONFLICT 2" ]]' "$R"
check "存储：按前缀分页（游标）" '[[ $(echo "$R" | J1 "d[\"page\"]") == "[['"'"'a1'"'"', '"'"'a2'"'"'], ['"'"'a3'"'"'], None]" ]]' "$R"
check "存储：count、超 256 KiB、坏 key、delete 两次" '[[ $(echo "$R" | J1 "d[\"count\"], d[\"big\"][\"code\"], d[\"badkey\"][\"code\"], d[\"del\"][\"deleted\"], d[\"del2\"][\"deleted\"]") == "4 PLUGIN_STORAGE_TOO_LARGE PLUGIN_STORAGE_INVALID True False" ]]' "$R"
R=$(api POST /quota)
check "存储超配额（1 MB）报 QUOTA" '[[ $R == *PLUGIN_STORAGE_QUOTA* && $R == \[\"ok\"* ]]' "$R"
R=$(api POST /secret)
check "密钥：只回末 4 位，get 拿到原文，没有的返回 null" '[[ $(echo "$R" | J1 "d[\"status\"], d[\"get\"], d[\"none\"]") == "{'"'"'configured'"'"': True, '"'"'last4'"'"': '"'"'1234'"'"'} True None" ]]' "$R"
check "密钥不明文落库" '! grep -qa "sk-test-abcdefgh1234" $D/data/*.db*' ""
R=$(api GET "/nodes?sid=$SID")
check "节点：列表与单台视图（不含凭据）" '[[ $(echo "$R" | J1 "d[\"list\"][\"total\"], d[\"one\"][\"name\"], d[\"one\"][\"online\"], d[\"none\"], sorted(d[\"one\"].keys())") == "1 测试机-香港 False None ['"'"'disabled'"'"', '"'"'expireAt'"'"', '"'"'group'"'"', '"'"'name'"'"', '"'"'online'"'"', '"'"'publicIp'"'"', '"'"'sid'"'"', '"'"'tags'"'"']" ]]' "$R"
R=$(api GET /traffic)
check "监控：流量用量" '[[ $(echo "$R" | J1 "d[\"total\"], d[\"items\"][0][\"sid\"], d[\"items\"][0][\"unlimited\"]") == "1 $SID True" ]]' "$R"
R=$(api GET /uptime)
check "监控：在线统计" '[[ $(echo "$R" | J1 "d[\"ok\"], d[\"r\"][\"items\"][0][\"sid\"]") == "True $SID" ]]' "$R"
R=$(api POST /notify)
check "通知：经「插件」规则发出（没配渠道不报错）；没声明的事件报错" '[[ $(echo "$R" | J1 "d[\"sent\"][\"delivered\"], d[\"sent\"][\"reason\"], d[\"unknown\"][\"code\"]") == "False no-channel PLUGIN_NOTIFY_UNKNOWN" ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/notification/alert-rules)
check "通知规则里多了「插件：测试插件」" '[[ $R == *插件：测试插件* ]]' "${R:0:200}"
R=$(curl -s -b $J $B/api/admin/v1/notification/alert-rules/message-catalog)
check "规则目录带插件事件" '[[ $(echo "$R" | J1 "d[\"data\"][\"dynamicBuiltinRules\"][\"plugin:nlx-test\"][\"events\"][0][\"label\"]") == 打招呼 ]]' "$R"
R=$(api POST /fetch '{"url":"https://example.org/"}'); check "出站：没声明的主机被拒" '[[ $R == *PLUGIN_NET_DENIED* ]]' "$R"
R=$(api POST /fetch '{"url":"http://example.com/"}'); check "出站：只许 https" '[[ $R == *只许\ https* ]]' "$R"
R=$(api POST /fetch '{"url":"https://127.0.0.1.nip.io/"}'); check "出站：解析到本机的被拒" '[[ $R == *PLUGIN_NET_BLOCKED* ]]' "$R"
R=$(api POST /fetch '{"url":"https://example.com/"}'); check "出站：声明过的主机可访问" '[[ $(echo "$R" | J1 "d[\"ok\"], d[\"r\"][\"status\"]") == "True 200" ]]' "${R:0:200}"
R=$(api POST /deny)
check "模块限制：fs / child_process / http / 全局 fetch 不能用，os / crypto 可以" '[[ $(echo "$R" | J1 "d[\"fs\"], d[\"child_process\"], d[\"http\"], d[\"fetch\"], d[\"os\"], d[\"crypto\"]") == "PLUGIN_CAPABILITY_DENIED PLUGIN_CAPABILITY_DENIED PLUGIN_CAPABILITY_DENIED PLUGIN_CAPABILITY_DENIED ok ok" ]]' "$R"
rm -f /tmp/nlx-escape; R=$(api POST /escape "{\"file\":\"$D/data/nodelux.db\",\"port\":${B##*:}}")
check "绕过拦截的办法全被挡住：读面板数据、写文件、起进程和线程、联网、发信号" '[[ $R == *ERR_ACCESS_DENIED* && $(echo "$R" | J1 "len(d), [k for k,v in d.items() if v==\"BYPASS\"]") == "8 []" ]] && [[ ! -e /tmp/nlx-escape ]]' "$R"
R=$(api GET /bigpage); check "翻页传极大的数：报错但面板不崩" '[[ $R == *PLUGIN_NODES_INVALID* && $(curl -s $B/health) == *ok* ]]' "$R"
sleep 1.5; TG=$(api GET /tag); check "定时器在跑" '[[ $(echo "$TG" | J1 "d[\"ticks\"] >= 1") == True ]]' "$TG $(grep -i "plugin:nlx-test" $D/panel.log | tail -5)"

echo "== 5 设置"
R=$(curl -s -b $J $B/api/admin/plugins/nlx-test/settings)
check "设置表单：schema 与默认值" '[[ $(echo "$R" | J1 "d[\"data\"][\"revision\"], d[\"data\"][\"resolved\"][\"threshold\"]") == "0 3" ]]' "$R"
R=$(put -d '{"settings":{"threshold":99},"expectedRevision":0}' $B/api/admin/plugins/nlx-test/settings)
check "不合法的设置被拒" '[[ $R == *PLUGIN_SETTINGS_INVALID* && $R == *阈值* ]]' "$R"
R=$(put -d '{"settings":{"threshold":5,"mode":"loud"},"expectedRevision":0}' $B/api/admin/plugins/nlx-test/settings)
check "保存设置" '[[ $R == *'"'"'"revision":1'"'"'* ]]' "$R"
R=$(put -d '{"settings":{"threshold":6},"expectedRevision":0}' $B/api/admin/plugins/nlx-test/settings)
check "修订号不对报冲突" '[[ $R == *PLUGIN_SETTINGS_CONFLICT* ]]' "$R"
sleep 0.3; R=$(api GET /settings)
check "插件读到新设置并收到 onChange" '[[ $(echo "$R" | J1 "d[\"cur\"][\"revision\"], d[\"cur\"][\"value\"][\"threshold\"], d[\"lastChange\"][\"mode\"]") == "1 5 loud" ]]' "$R"
R=$(api POST /settings '{"value":{"threshold":0},"rev":1}')
check "插件自己写不合法的设置也被拒" '[[ $R == *PLUGIN_SETTINGS_INVALID* ]]' "$R"

echo "== 6 页面"
H=$(curl -s -b $J $B/admin/plugins/nlx-test/pages/main)
FS=$(echo "$H" | grep -oE '"frameSrc":"[^"]+"' | cut -d'"' -f4)
check "插件页面首屏带 frameSrc 与 nonce" '[[ $FS == /_plugin/nlx-test/*/ui/index.html && $H == *'"'"'"nonce":"'"'"'* ]]' "${H:0:300}"
C=$(curl -s -D - -o /dev/null $B$FS)
check "页面文件不用登录、带 CSP（不能联网）" '[[ $C == *"200"* && $C == *"connect-src '"'"'none'"'"'"* ]]' "$C"
check "包里 ui/ 以外的文件拿不到" '[[ $(curl -s -o /dev/null -w %{http_code} $B${FS%ui/index.html}index.js) == 404 ]]' ""
check "页面 SDK 与设计套件" '[[ $(curl -s $B/plugin-ui-sdk/v1/nodelux-plugin-ui.js) == *NodeluxPlugin* && $(curl -s $B/plugin-ui-sdk/v1/kit.css) == *ds-btn* ]]' ""
R=$(post -X POST $B/api/admin/plugins/nlx-test/pages/main/frame)
check "抽屉打开页面（frame 接口）" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"nonce\"]), len(d[\"data\"][\"tokens\"]) > 10") == "32 True" ]]' "${R:0:200}"

echo "== 7 MCP 工具"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
TK=$(post -d '{"name":"t"}' $B/api/admin/v1/mcp/tokens | J1 'd["data"]["token"]')
put -d '{"enabled":true}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(rpc $TK '{"jsonrpc":"2.0","id":2,"method":"tools/list"}')
check "MCP 工具列表里有插件工具（标「开发中」）" '[[ $R == *nlx_test_count* && $R == *nlx_test_set* && $R == *开发中* ]]' "${R:0:200}"
R=$(rpc $TK '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"nlx_test_set","arguments":{"key":"m1","dryRun":true}}}')
check "写工具 dryRun 只预览" '[[ $R == *将写入记录\ m1* ]]' "$R"
R=$(rpc $TK '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"nlx_test_set","arguments":{}}}')
check "入参按 schema 校验" '[[ $R == *缺少\ 键* ]]' "$R"
R=$(rpc $TK '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"nlx_test_set","arguments":{"key":"m1"}}}')
R2=$(rpc $TK '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"nlx_test_count","arguments":{}}}')
check "真写入后读工具看到新记录" '[[ $R == *m1* && $R2 == *\\\"count\\\":5* ]]' "$R $R2"
put -d '{"toolGroups":{"billing":false}}' $B/api/admin/v1/mcp/settings >/dev/null
R=$(rpc $TK '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"nlx_test_set","arguments":{"key":"m2","dryRun":true}}}')
R2=$(rpc $TK '{"jsonrpc":"2.0","id":8,"method":"tools/list"}')
check "关掉「账单、插件与个性化」权限：写工具不列出，只预览也拦下" '[[ $R == *已拦截* && $R2 == *nlx_test_count* && $R2 != *nlx_test_set* ]]' "$R"
put -d '{"toolGroups":{"billing":true}}' $B/api/admin/v1/mcp/settings >/dev/null

echo "== 8 用量、数据与节点删除"
R=$(curl -s -b $J $B/api/admin/plugins/usage)
check "用量：内存与近 1 小时调用" '[[ $(echo "$R" | J1 "d[\"data\"][\"plugins\"][\"nlx-test\"][\"memoryMb\"] > 5, d[\"data\"][\"plugins\"][\"nlx-test\"][\"hour\"][\"calls\"] > 10, d[\"data\"][\"runner\"][\"running\"]") == "True True True" ]]' "${R:0:300}"
R=$(curl -s -b $J $B/api/admin/plugins/nlx-test/data)
check "数据概览：记录数、配额、密钥末 4 位" '[[ $(echo "$R" | J1 "d[\"data\"][\"records\"], d[\"data\"][\"quotaMb\"], d[\"data\"][\"secrets\"][0][\"last4\"]") == "5 1 1234" ]]' "$R"
check "运行中不能清空数据" '[[ $(del $B/api/admin/plugins/nlx-test/data) == *PLUGIN_RUNNING* ]]' ""
post -X POST $B/admin/servers/$SID/del >/dev/null; sleep 0.5
check "删节点：带 sid 的记录连带删除" '[[ $(curl -s -b $J $B/api/admin/plugins/nlx-test/data | J1 "d[\"data\"][\"records\"]") == 4 ]]' ""

echo "== 9 热更新"
sed -i 's/const VERSION_TAG = "v1"/const VERSION_TAG = "v2"/' $PD/index.js
for i in $(seq 1 20); do [[ $(api GET /tag | J1 'd.get("tag")' 2>/dev/null) == v2 ]] && break; sleep 0.5; done
check "改代码后自动重新加载" '[[ $(api GET /tag | J1 "d[\"tag\"]") == v2 ]]' "$(cat $PD/.nodelux/last-reload.json 2>/dev/null)"
for i in $(seq 1 20); do grep -q '"result": "running"' $PD/.nodelux/last-reload.json 2>/dev/null && break; sleep 0.3; done
check "结果写进 .nodelux/last-reload.json" '[[ $(J1 "d[\"result\"]" < $PD/.nodelux/last-reload.json) == running ]]' "$(cat $PD/.nodelux/last-reload.json)"
python3 - $PD/manifest.json <<'PY'
import json,sys; p=sys.argv[1]; m=json.load(open(p)); m["permissions"].append("net:outbound:example.net"); json.dump(m,open(p,"w"),ensure_ascii=False)
PY
for i in $(seq 1 20); do grep -q permissions-changed $PD/.nodelux/last-reload.json 2>/dev/null && break; sleep 0.5; done
check "新增权限不自动生效（permissions-changed）" '[[ $(J1 "d[\"result\"]" < $PD/.nodelux/last-reload.json) == permissions-changed ]]' "$(cat $PD/.nodelux/last-reload.json)"
R=$(post -d '{}' $B/api/admin/packages/dev-reload/nlx-test)
check "卡片上重新加载：提示要确认新权限" '[[ $R == *PLUGIN_PERMISSIONS_CHANGED* && $R == *example.net* ]]' "$R"
R=$(post -d '{"acceptPermissions":true}' $B/api/admin/packages/dev-reload/nlx-test)
check "确认后重新加载，继续运行" '[[ $R == *'"'"'"success":true'"'"'* && $(waitst nlx-test) == enabled ]]' "$R"

echo "== 10 崩溃、停用与开发者模式"
api POST /crash >/dev/null; sleep 1.5
check "运行中抛未捕获异常：进失败态并写明原因" '[[ $(plug nlx-test "p[0][\"state\"], p[0][\"failure\"]") == "failed exit" && $(plug nlx-test "p[0][\"error\"]") == *测试崩溃*自动重启* ]]' "$(plug nlx-test "p[0]['error']")"
for i in $(seq 1 40); do [[ $(plug nlx-test "p[0]['state']") == enabled ]] && break; sleep 0.5; done
check "过 10 秒自动重启" '[[ $(plug nlx-test "p[0][\"state\"]") == enabled ]]' "$(plug nlx-test "p[0]['error']")"
api POST /crash >/dev/null; sleep 1.5
R=$(put -d '{"enabled":true}' $B/api/admin/plugins/nlx-test)
check "重新启用后恢复运行，数据还在" '[[ $(waitst nlx-test) == enabled && $(api POST /kv "{\"sid\":\"x\"}" | J1 "d[\"dup\"][\"code\"]") == PLUGIN_STORAGE_EXISTS ]]' "$R"
R=$(put -d '{"enabled":false}' $B/api/admin/plugins/nlx-test)
check "停用：页面与接口不可用、工具消失" '[[ $(waitst nlx-test) == disabled && $(api GET /tag) == *PLUGIN_DISABLED* && $(rpc $TK "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"tools/list\"}") != *nlx_test* ]]' ""
put -d '{"enabled":true}' $B/api/admin/plugins/nlx-test >/dev/null; waitst nlx-test >/dev/null
put -d '{"enabled":false}' $B/api/admin/packages/dev-mode >/dev/null
check "关掉开发者模式：开发包停止" '[[ $(waitst nlx-test) == disabled ]]' "$(plug nlx-test "p[0]")"
post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null
put -d '{"enabled":true}' $B/api/admin/packages/dev-mode >/dev/null
check "再打开：按原来的开关恢复" '[[ $(waitst nlx-test) == enabled ]]' "$(plug nlx-test "p[0]")"

echo "== 11 上传 zip、升级回退"
mkzip() { # $1 版本 $2 start 内容
  rm -rf $D/z; mkdir -p $D/z/nlx-zip
  cat > $D/z/nlx-zip/manifest.json <<EOF
{"format":1,"type":"plugin","id":"nlx-zip","name":"上传测试","description":"d","version":"$1","protocol":2,"main":"index.js","defaults":{"fresh":true,"upgrade":true},"permissions":["timers"]}
EOF
  echo "module.exports={async start(ctx){ $2 },async stop(ctx,o){ console.log('收尾 '+o.reason) }}" > $D/z/nlx-zip/index.js
  (cd $D/z && python3 -c "import zipfile;z=zipfile.ZipFile('p.zip','w');z.write('nlx-zip/manifest.json');z.write('nlx-zip/index.js')")
  curl -s -b $J -H "X-CSRF-Token: $CSRF" -F "package=@$D/z/p.zip" $B/api/admin/packages/dev-install
}
R=$(mkzip 1.0.0 "")
check "上传 zip 安装；没有高风险权限直接运行" '[[ $R == *'"'"'"action":"installed"'"'"'* && $(waitst nlx-zip) == enabled ]]' "$R"
R=$(mkzip 1.0.1 "throw new Error(\"新版起不来\")")
check "新版本启动失败：自动退回旧版本" '[[ $R == *PLUGIN_UPGRADE_FAILED* && $(plug nlx-zip "p[0][\"version\"], p[0][\"state\"]") == "1.0.0 enabled" ]]' "$R"
R=$(mkzip 0.9.0 "")
check "不接受更低版本" '[[ $R == *PLUGIN_DOWNGRADE* ]]' "$R"
R=$(mkzip 1.1.0 "await new Promise(r=>setTimeout(r,20000))")
check "start 超过 15 秒算启动失败并退回" '[[ $R == *PLUGIN_UPGRADE_FAILED* && $R == *15\ 秒* ]]' "$R"

echo "== 12 卸载"
R=$(del "$B/api/admin/packages/plugin/nlx-test?data=keep")
check "卸载（保留数据）" '[[ $R == *'"'"'"success":true'"'"'* && $(plug nlx-test "p") == NONE && ! -d $D/data/plugins/nlx-test ]]' "$R"
check "它的通知规则一起删掉" '[[ $(curl -s -b $J $B/api/admin/v1/notification/alert-rules) != *插件：测试插件* ]]' ""
R=$(post -d "{\"dir\":\"$PD\"}" $B/api/admin/packages/dev-install)
G=$(plug nlx-test "json.dumps(p[0]['grants'])"); put -d "{\"grants\":$G}" $B/api/admin/plugins/nlx-test/approve >/dev/null; waitst nlx-test >/dev/null
check "重装后沿用旧数据" '[[ $(curl -s -b $J $B/api/admin/plugins/nlx-test/data | J1 "d[\"data\"][\"records\"]") == 5 ]]' "$R"
del "$B/api/admin/packages/plugin/nlx-test?data=delete" >/dev/null
R=$(post -d "{\"dir\":\"$PD\"}" $B/api/admin/packages/dev-install)
check "卸载时删除数据：重装后是空的" '[[ $(curl -s -b $J $B/api/admin/plugins/nlx-test/data | J1 "d[\"data\"][\"records\"]") == 0 ]]' "$R"
check "审计日志记下了插件操作" '[[ $(curl -s -b $J "$B/api/admin/audit/logs?pageSize=200") == *plugin_uninstall* ]]' ""
check "插件日志按来源 plugin:<id> 记" '[[ $(grep -c "plugin:nlx-test" $D/panel.log) -gt 0 ]]' ""

pkill -f "listen :18200" 2>/dev/null
for i in $(seq 1 20); do pgrep -f "listen :18200" >/dev/null || break; sleep 0.5; done
check "主控退出后插件进程也退出" '! pgrep -f "plugin-worker.js" >/dev/null' "$(pgrep -af plugin-worker.js)"
check "退出前先让插件收尾" '[[ $(grep -c "收尾 shutdown" $D/panel.log) -ge 1 ]]' "$(tail -5 $D/panel.log)"
echo
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
[[ $FAILN == 0 ]]
