#!/usr/bin/env bash
# 前台主题 SDK v1 端到端测试：面板（18240）。
#   1 主题包校验（清单、入口占位符、页面、设置表单）
#   2 预览 / 启用 / ?nlx_theme=off / 声明了哪些页面就接管哪些页面
#   3 主控注入（base、首屏守护、#ds-theme、#ds-bootstrap、SDK）与主题文件、运行期 SDK、地图与系统图标
#   4 主题设置（表单、校验、版本冲突、恢复默认、下发给访客）
#   5 更新使用中的主题、删除、最多 10 套、旧格式主题照常可用
set -u
B=http://127.0.0.1:18240
D=/tmp/nlx-theme
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
put()  { curl -s -b $J -X PUT -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
del()  { curl -s -b $J -X DELETE -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print(($1))"; }
upth() { curl -s -b $J -H "X-CSRF-Token: $CSRF" -F "checkActive=1" ${2:+-F "replaceActiveId=$2"} -F "package=@$1" $B/api/admin/frontend-theme/upload; }
fv()   { curl -s -b $J $B/api/admin/frontend-theme; }
boot() { python3 -c "import sys,re,json; h=sys.stdin.read(); m=re.search(r'<script type=\"application/json\" id=\"ds-bootstrap\">(.*?)</script>',h,re.S); d=json.loads(m.group(1)) if m else None; print(($1))"; }

stop(){ kill $(pgrep -f "$D/panel serve") 2>/dev/null; sleep 0.5; }
stop
rm -rf $D; mkdir -p $D/data $D/pk

# ---------- 面板 ----------
cp /opt/nodelux/nodelux-panel $D/panel
( $D/panel serve --listen 127.0.0.1:18240 --data $D/data > $D/panel.log 2>&1 & )
for i in $(seq 1 20); do curl -s $B/health | grep -q ok && break; sleep 0.5; done
CODE=$($D/panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
SID=$(post -d '{"name":"测试机-香港","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "准备：面板、一台节点" '[[ -n $CSRF && -n $SID ]]' "$SID"

# mk ID VERSION [manifest 补丁 python 表达式] [入口 html]
mk() {
  local id=$1 ver=$2 patch=${3:-} html=${4:-}
  rm -rf $D/pk/$id; mkdir -p $D/pk/$id/dist/assets
  [[ -z $html ]] && html='<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>T</title><!--nlx:inject--><link rel="stylesheet" href="./assets/app.css"></head><body><div id="root"></div><script type="module" src="./assets/app.js"></script></body></html>'
  printf '%s' "$html" > $D/pk/$id/dist/index.html
  echo "console.log('theme $id $ver')" > $D/pk/$id/dist/assets/app.js
  echo "body{color:red}" > $D/pk/$id/dist/assets/app.css
  echo "secret" > $D/pk/$id/dist/.env
  cat > $D/pk/$id/settings.schema.json <<'EOF'
{ "type": "object", "properties": {
  "accentColor": { "type": "string", "format": "color", "title": "主题强调色", "default": "#2563eb" },
  "density": { "type": "string", "title": "卡片密度", "enum": ["comfortable", "compact"], "default": "comfortable" },
  "note": { "type": "string", "title": "说明文字", "default": "" } },
  "additionalProperties": false }
EOF
  python3 - "$D/pk/$id/manifest.json" "$id" "$ver" "$patch" <<'PY'
import json,sys
p,i,v,patch=sys.argv[1:5]
m={"format":1,"type":"theme","id":i,"name":"测试主题 "+i,"description":"主题 SDK v1 测试","version":v,"author":"测试作者","license":"MIT",
   "engines":{"nodelux":">=0.1.0"},
   "theme":{"schema":2,"sdk":1,"targets":{"web":">=2.26.12.009"},"entry":"dist/index.html","pages":["home","node","service-status","future-page"],"settingsSchema":"settings.schema.json"}}
if patch: exec(patch)
json.dump(m,open(p,"w"),ensure_ascii=False)
PY
  (cd $D/pk/$id && rm -f ../$id-$ver.zip && python3 -c "
import zipfile,os
z=zipfile.ZipFile('../$id-$ver.zip','w')
for r,ds,fs in os.walk('.'):
  for f in fs: z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f),'.'))")
  echo $D/pk/$id-$ver.zip
}

echo "== 1 主题包校验"
R=$(upth $(mk nlx-bad 1.0.0 "" '<html><head></head><body></body></html>')); check "入口缺 <!--nlx:inject--> 被拒" '[[ $R == *nlx:inject* ]]' "$R"
R=$(upth $(mk nlx-bad 1.0.0 'm["theme"]["sdk"]=2')); check "theme.sdk 不是 1 被拒" '[[ $R == *theme.sdk* ]]' "$R"
R=$(upth $(mk nodelux-x 1.0.0)); check "官方保留 id 被拒" '[[ $R == *官方保留* ]]' "$R"
R=$(upth $(mk nlx-bad 1.0.0 'm["theme"]["pages"]=["node"]')); check "pages 缺 home 被拒" '[[ $R == *home* ]]' "$R"
R=$(upth $(mk nlx-bad 1.0.0 'm["theme"]["entry"]="dist/nope.html"')); check "入口文件不存在被拒" '[[ $R == *找不到入口文件* ]]' "$R"
R=$(upth $(mk nlx-bad 1.0 )); check "版本号不是三段被拒" '[[ $R == *语义版本* ]]' "$R"
P=$(mk nlx-bad 1.0.0); echo '{"type":"object","properties":{"a":{"type":"string","oneOf":[]}}}' > $D/pk/nlx-bad/settings.schema.json
(cd $D/pk/nlx-bad && rm -f ../nlx-bad-1.0.0.zip && python3 -c "
import zipfile,os
z=zipfile.ZipFile('../nlx-bad-1.0.0.zip','w')
for r,ds,fs in os.walk('.'):
  for f in fs: z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f),'.'))")
R=$(upth $P); check "设置表单用了不支持的关键字被拒" '[[ $R == *不支持的关键字* ]]' "$R"
R=$(upth $(mk nlx-bad 1.0.0 'm["type"]="plugin"')); check "插件包传到主题这里被拒" '[[ $R == *插件包* ]]' "$R"
check "被拒的包没留下" '[[ ! -e $D/data/themes/nlx-bad && $(fv | J1 "len(d[\"data\"][\"themes\"])") == 0 ]]' "$(ls $D/data/themes)"

echo "== 2 安装、预览、启用"
R=$(upth $(mk nlx-aurora 1.0.0)); check "上传 SDK v1 主题" '[[ $(echo "$R" | J1 "d[\"data\"][\"action\"]") == installed ]]' "$R"
R=$(fv); check "主题列表：sdk 1、有设置、声明的页面" '[[ $(echo "$R" | J1 "[(t[\"id\"],t[\"sdk\"],t[\"hasSettingsSchema\"],t[\"pages\"]) for t in d[\"data\"][\"themes\"]]") == "[('"'"'nlx-aurora'"'"', 1, True, ['"'"'home'"'"', '"'"'node'"'"', '"'"'service-status'"'"', '"'"'future-page'"'"'])]" && $(echo "$R" | J1 "d[\"data\"][\"active\"]") == None ]]' "${R:0:400}"
check "隐藏文件（.env）不会装进去" '[[ ! -e $D/data/themes/nlx-aurora/dist/.env && -f $D/data/themes/nlx-aurora/.meta.json ]]' ""
H=$(curl -s $B/); check "首次安装不改变访客页面" '[[ $H != *ds-theme* ]]' ""
put -d '{"id":"nlx-aurora"}' $B/api/admin/frontend-theme/preview >/dev/null
H=$(curl -s -b $J $B/); check "管理员预览看到主题，预览标记为 true" '[[ $H == *id=\"ds-theme\"* && $H == *data-theme-preview=\"true\"* && $(echo "$H" | boot "d[\"preview\"][\"active\"], d[\"preview\"][\"themeId\"]") == "(True, '"'"'nlx-aurora'"'"')" ]]' "${H:0:300}"
H=$(curl -s $B/); check "预览时访客仍是官方页面" '[[ $H != *ds-theme* ]]' ""
put -d '{"id":null}' $B/api/admin/frontend-theme/preview >/dev/null
R=$(put -d '{"id":"nlx-aurora"}' $B/api/admin/frontend-theme); check "启用主题" '[[ $(echo "$R" | J1 "d[\"data\"][\"active\"]") == nlx-aurora ]]' "$R"
H=$(curl -s $B/)
DG=$(python3 -c "import json;print(json.load(open('$D/data/themes/nlx-aurora/.meta.json'))['digest'])")
check "访客首页由主题接管" '[[ $H == *"<title>T</title>"* && $H == *id=\"ds-theme\"* && $H == *data-theme-preview=\"false\"* ]]' "${H:0:300}"
check "<base> 紧跟 <head>，指向带摘要的主题目录" '[[ $H == *"<head><base href=\"/_t/nlx-aurora/$DG/\">"* ]]' "${H:0:200}"
check "占位符被替换成：首屏守护、#ds-theme、#ds-bootstrap、SDK" '[[ $H != *"<!--nlx:inject-->"* && $H == *ds-theme-ready* && $H == *id=\"ds-bootstrap\"* && $H == *"<script type=\"module\" src=\"/_nlx/sdk/theme-sdk-"*".js\"></script>"* ]]' ""
check "#ds-theme 只列主控认识的页面" '[[ $(echo "$H" | python3 -c "import sys,re,json; print(json.loads(re.search(r\"id=.ds-theme.>(.*?)</script>\",sys.stdin.read()).group(1))[\"pages\"])") == "['"'"'home'"'"', '"'"'node'"'"', '"'"'service-status'"'"']" ]]' ""
check "启动数据带站点、首页、访客身份、主题设置默认值" '[[ $(echo "$H" | boot "sorted(k for k in (\"site\",\"home\",\"viewer\",\"stat\",\"theme\") if k in d), d[\"themeSettings\"], d[\"preview\"][\"active\"]") == "(['"'"'home'"'"', '"'"'site'"'"', '"'"'stat'"'"', '"'"'theme'"'"', '"'"'viewer'"'"'], {'"'"'accentColor'"'"': '"'"'#2563eb'"'"', '"'"'density'"'"': '"'"'comfortable'"'"', '"'"'note'"'"': '"'"''"'"'}, False)" ]]' "$(echo "$H" | boot "d.get(\"themeSettings\")")"
pers(){ post -d "{\"personalization\":$1}" $B/api/admin/personalization >/dev/null; }
pers '{"nodeDetail":{"guestVisible":false},"navigation":{"public":{"items":{"network-quality":"admin"}}}}'
SURL=$(post -d "{\"sid\":\"$SID\",\"expiresInSec\":3600}" $B/api/admin/v1/stats-share-tokens | J1 "d[\"data\"][\"shareUrl\"]")
H=$(curl -s -c $D/jar2 "$SURL")
check "关了访客看详情：凭分享链接打开的那台，启动数据说明能看" '[[ $H == *id=\"ds-theme\"* && $(echo "$H" | boot "d[\"viewer\"][\"access\"][\"kind\"]") == share && $(echo "$H" | boot "d[\"viewer\"][\"access\"][\"sid\"]") == "$SID" ]]' "$(echo "$H" | boot "d[\"viewer\"]")"
check "首页不算分享访问；仅管理员的页面在启动数据里列出，管理员的是空" '[[ $(curl -s -b $D/jar2 $B/ | boot "d[\"viewer\"][\"access\"][\"kind\"]") == public && $(curl -s $B/ | boot "d[\"app\"][\"deniedPages\"]") == "['"'"'network-quality'"'"']" && $(curl -s -b $J $B/ | boot "d[\"app\"][\"deniedPages\"]") == "[]" ]]' "$(curl -s $B/ | boot "d[\"app\"].get(\"deniedPages\")")"
pers '{"nodeDetail":{"guestVisible":true},"navigation":{"public":{"items":{"network-quality":"all"}}}}'
pers '{"branding":{"cover":"/media/c.jpg"}}'; R=$(curl -s $B/)
check "设了分享封面：主题接管的首页也带上，没设时只带标题和说明" '[[ $R == *"<meta property=\"og:image\" content=\"$B/media/c.jpg\" />"* && $H != *og:image* && $H == *"<meta property=\"og:title\""* ]]' "${R:0:700}"
check "?nlx_theme=off 看官方页面" '[[ $(curl -s "$B/?nlx_theme=off") != *ds-theme* ]]' ""
check "节点详情（声明了 node）由主题接管" '[[ $(curl -s $B/stats/$SID/) == *id=\"ds-theme\"* ]]' ""
check "不存在的节点不交给主题：访客跳登录页" '[[ $(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" $B/stats/nosuchnode/) == "302 "*/login ]]' ""
check "服务状态和单服务页由主题接管" '[[ $(curl -s $B/service-status) == *id=\"ds-theme\"* && $(curl -s $B/service-status/services/abc) == *id=\"ds-theme\"* ]]' ""
check "没声明的网络质量页仍用官方页面" '[[ $(curl -s $B/network-quality) != *ds-theme* ]]' ""
check "登录页和后台不受主题影响" '[[ $(curl -s $B/login) != *ds-theme* && $(curl -s -b $J $B/admin/servers) != *ds-theme* ]]' ""

echo "== 3 主题文件与运行期 SDK"
check "主题文件按入口目录提供，带长缓存" '[[ $(curl -s $B/_t/nlx-aurora/$DG/assets/app.js) == *"theme nlx-aurora 1.0.0"* && $(curl -sI $B/_t/nlx-aurora/$DG/assets/app.js | grep -i cache-control) == *immutable* ]]' ""
check "摘要不对 404" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/_t/nlx-aurora/deadbeef00000000/assets/app.js) == 404 ]]' ""
C4=$(for u in "_t/nlx-aurora/$DG/index.html" "_t/nlx-aurora/$DG/%2e%2e/manifest.json" "_t/nlx-aurora/$DG/%2e%2e/.meta.json" "_t/nlx-aurora/$DG/%2e%2e/settings.schema.json" "_t/nlx-aurora/$DG/.env"; do curl -s --path-as-is -o /dev/null -w "%{http_code} " "$B/$u"; done)
check "入口页、越界路径、隐藏文件都拿不到" '[[ $C4 != *200* ]]' "$C4"
SDK=$(echo "$H" | grep -oE '/_nlx/sdk/theme-sdk-[A-Za-z0-9_-]+\.js' | head -1)
R=$(curl -s -w " %{http_code} %{content_type}" $B/_theme-sdk/v1.js)
check "固定地址 /_theme-sdk/v1.js 引用的是同一个文件（两个地址会让浏览器执行两遍）" '[[ -n $SDK && $R == "import \"$SDK\";"*" 200 text/javascript"* ]]' "$R"
EMB=$(curl -s $B$SDK)
check "运行期入口能下载（JS 模块）" '[[ ${#EMB} -gt 5000 && $EMB == *"/api/public/bootstrap"* ]]' "${#EMB}"
MISS=$(for f in $(curl -s $B$SDK | grep -oE '"\./[A-Za-z0-9_.-]+\.js"' | tr -d '"' | sed 's#^\./##' | sort -u); do
  c=$(curl -s -o $D/chunk -w "%{http_code}" $B/_nlx/sdk/$f); [[ $c == 200 ]] || echo "$f"
  for g in $(grep -oE '"\./[A-Za-z0-9_.-]+\.js"' $D/chunk | tr -d '"' | sed 's#^\./##'); do [[ $(curl -s -o /dev/null -w "%{http_code}" $B/_nlx/sdk/$g) == 200 ]] || echo "$g"; done
done | sort -u)
check "运行期依赖的分包都在" '[[ -z $MISS ]]' "$MISS"
check "类型契约 v1.d.ts 可下载" '[[ $(curl -sL $B/_theme-sdk/v1.d.ts | grep -c NodeluxTheme) -gt 0 ]]' "$(curl -sL $B/_theme-sdk/v1.d.ts | head -c 200)"
check "运行期要用的世界地图、系统图标、国旗都在" '[[ $(curl -s -o /dev/null -w "%{http_code}" $B/globe/world-outline.json) == 200 && $(curl -s -o /dev/null -w "%{http_code}" $B/globe/world-outline-detail.json) == 200 && $(curl -s -o /dev/null -w "%{http_code}" $B/img/os-logos/streamline/debian.svg) == 200 && $(curl -s -o /dev/null -w "%{http_code}" $B/img/flags/HK.SVG) == 200 ]]' ""
check "运行期用到的公开接口都能访问" '[[ $(curl -s $B/api/public/bootstrap | J1 "\"site\" in d and \"themeSettings\" in d") == True && $(curl -s $B/api/allnode_status | J1 "d[\"success\"]") == True ]]' ""

echo "== 4 主题设置"
R=$(curl -s -b $J $B/api/admin/frontend-theme/nlx-aurora/settings)
check "读取设置：表单结构、默认值、版本 0" '[[ $(echo "$R" | J1 "d[\"data\"][\"schema\"][\"properties\"][\"density\"][\"enum\"], d[\"data\"][\"resolved\"][\"accentColor\"], d[\"data\"][\"revision\"]") == "(['"'"'comfortable'"'"', '"'"'compact'"'"'], '"'"'#2563eb'"'"', 0)" ]]' "$R"
R=$(put -d '{"settings":{"density":"huge"},"expectedRevision":0}' $B/api/admin/frontend-theme/nlx-aurora/settings); check "不在可选值里被拒" '[[ $R == *THEME_SETTINGS_INVALID* ]]' "$R"
R=$(put -d '{"settings":{"accentColor":"red"},"expectedRevision":0}' $B/api/admin/frontend-theme/nlx-aurora/settings); check "颜色格式不对被拒" '[[ $R == *THEME_SETTINGS_INVALID* ]]' "$R"
R=$(put -d '{"settings":{"apiToken":"x"},"expectedRevision":0}' $B/api/admin/frontend-theme/nlx-aurora/settings); check "表单里没有的项被拒" '[[ $R == *THEME_SETTINGS_INVALID* ]]' "$R"
BIG=$(python3 -c "print('x'*17000)")
R=$(put -d "{\"settings\":{\"note\":\"$BIG\"},\"expectedRevision\":0}" $B/api/admin/frontend-theme/nlx-aurora/settings); check "超过 16 KiB 被拒" '[[ $R == *THEME_SETTINGS_TOO_LARGE* ]]' "${R:0:200}"
R=$(put -d '{"settings":{"accentColor":"#ff0066","density":"compact"},"expectedRevision":0}' $B/api/admin/frontend-theme/nlx-aurora/settings)
check "保存设置，版本 +1" '[[ $(echo "$R" | J1 "d[\"data\"][\"revision\"], d[\"data\"][\"resolved\"][\"accentColor\"], d[\"data\"][\"resolved\"][\"note\"]") == "(1, '"'"'#ff0066'"'"', '"'"''"'"')" ]]' "$R"
R=$(put -d '{"settings":{"density":"comfortable"},"expectedRevision":0}' $B/api/admin/frontend-theme/nlx-aurora/settings); check "版本对不上（别处改过）被拒" '[[ $R == *THEME_SETTINGS_CONFLICT* ]]' "$R"
check "访客页面拿到新设置（首屏 + 接口）" '[[ $(curl -s $B/ | boot "d[\"themeSettings\"][\"accentColor\"]") == "#ff0066" && $(curl -s $B/api/public/bootstrap | J1 "d[\"themeSettings\"][\"density\"]") == compact ]]' ""
R=$(del $B/api/admin/frontend-theme/nlx-aurora/settings); check "恢复默认" '[[ $(echo "$R" | J1 "d[\"data\"][\"resolved\"][\"accentColor\"], d[\"data\"][\"revision\"]") == "('"'"'#2563eb'"'"', 2)" && $(curl -s $B/ | boot "d[\"themeSettings\"][\"accentColor\"]") == "#2563eb" ]]' "$R"
put -d '{"settings":{"accentColor":"#123456","note":"旧项"},"expectedRevision":2}' $B/api/admin/frontend-theme/nlx-aurora/settings >/dev/null
AU=$(curl -s -b $J "$B/api/admin/audit/logs?pageSize=50")

echo "== 5 更新、删除、数量上限、旧格式主题"
R=$(upth $(mk nlx-aurora 1.1.0 'del m["description"]; s=0')); check "更新使用中的主题要先确认" '[[ $R == *THEME_ACTIVE_CONFIRM_REQUIRED* ]]' "$R"
python3 - $D/pk/nlx-aurora/settings.schema.json <<'PY'
import json,sys
p=sys.argv[1]; s=json.load(open(p)); del s["properties"]["note"]; json.dump(s,open(p,"w"))
PY
(cd $D/pk/nlx-aurora && rm -f ../nlx-aurora-1.1.0.zip && python3 -c "
import zipfile,os
z=zipfile.ZipFile('../nlx-aurora-1.1.0.zip','w')
for r,ds,fs in os.walk('.'):
  for f in fs: z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f),'.'))")
R=$(upth $D/pk/nlx-aurora-1.1.0.zip nlx-aurora); check "确认后替换" '[[ $(echo "$R" | J1 "d[\"data\"][\"action\"], d[\"data\"][\"version\"]") == "('"'"'updated'"'"', '"'"'1.1.0'"'"')" ]]' "$R"
DG2=$(python3 -c "import json;print(json.load(open('$D/data/themes/nlx-aurora/.meta.json'))['digest'])")
check "新版本换了文件地址，旧地址 404" '[[ $DG2 != $DG && $(curl -s -o /dev/null -w "%{http_code}" $B/_t/nlx-aurora/$DG/assets/app.js) == 404 && $(curl -s $B/_t/nlx-aurora/$DG2/assets/app.js) == *"1.1.0"* ]]' "$DG $DG2"
check "新版本删掉的设置项自动忽略，其他保留" '[[ $(curl -s $B/ | boot "d[\"themeSettings\"]") == "{'"'"'accentColor'"'"': '"'"'#123456'"'"', '"'"'density'"'"': '"'"'comfortable'"'"'}" ]]' "$(curl -s $B/ | boot "d[\"themeSettings\"]")"
# 旧格式主题（theme.json + index.html）照常可用
mkdir -p $D/pk/legacy && echo '{"id":"nlx-legacy","name":"旧格式","version":"1.0.0"}' > $D/pk/legacy/theme.json && echo '<html><head></head><body>LEGACY-HOME<link rel="manifest" href="manifest.json"></body></html>' > $D/pk/legacy/index.html && echo '{"name":"pwa"}' > $D/pk/legacy/manifest.json
(cd $D/pk/legacy && python3 -c "import zipfile;z=zipfile.ZipFile('../legacy.zip','w');[z.write(f) for f in ('theme.json','index.html','manifest.json')]")
R=$(upth $D/pk/legacy.zip); check "旧格式主题（带 PWA manifest.json）仍按旧格式安装" '[[ $(echo "$R" | J1 "d[\"data\"][\"action\"]") == installed && $(fv | J1 "[t[\"sdk\"] for t in d[\"data\"][\"themes\"] if t[\"id\"]==\"nlx-legacy\"]") == "[0]" ]]' "$R"
put -d '{"id":"nlx-legacy"}' $B/api/admin/frontend-theme >/dev/null
check "旧格式主题只换首页" '[[ $(curl -s $B/) == *LEGACY-HOME* && $(curl -s $B/) == *"/theme-assets/nlx-legacy/"* && $(curl -s $B/stats/$SID/) != *LEGACY-HOME* ]]' ""
check "旧格式主题的首页也带分享封面" '[[ $(curl -s $B/) == *"content=\"$B/media/c.jpg\""* ]]' ""
check "旧格式主题文件地址照常" '[[ $(curl -s $B/theme-assets/nlx-legacy/manifest.json) == *pwa* && $(curl -s -o /dev/null -w "%{http_code}" $B/theme-assets/nlx-aurora/dist/assets/app.js) == 404 ]]' ""
R=$(del $B/api/admin/frontend-theme/nlx-aurora); check "停用后能删" '[[ $R == *已删除* && ! -e $D/data/themes/nlx-aurora ]]' "$R"
for i in 01 02 03 04 05 06 07 08 09; do upth $(mk nlx-many-$i 1.0.0) >/dev/null; done
R=$(fv); check "装满 10 套" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"themes\"])") == 10 ]]' ""
R=$(upth $(mk nlx-many-10 1.0.0)); check "第 11 套被拒" '[[ $R == *最多安装\ 10\ 套* ]]' "$R"
R=$(upth $(mk nlx-many-01 1.0.1)); check "已装的主题照样能更新" '[[ $(echo "$R" | J1 "d[\"data\"][\"action\"]") == updated ]]' "$R"
for i in 02 03 04 05 06 07 08 09; do del $B/api/admin/packages/theme/nlx-many-$i >/dev/null; done
check "从插件页卸载主题" '[[ $(fv | J1 "len(d[\"data\"][\"themes\"])") == 2 ]]' "$(fv | J1 "[t[\"id\"] for t in d[\"data\"][\"themes\"]]")"
put -d '{"id":null}' $B/api/admin/frontend-theme >/dev/null
check "停用主题后访客恢复官方页面" '[[ $(curl -s $B/) != *LEGACY-HOME* && $(curl -s $B/) != *ds-theme* ]]' ""
put -d '{"id":"nlx-legacy"}' $B/api/admin/frontend-theme >/dev/null
R=$(del $B/api/admin/packages/theme/nlx-legacy); check "卸载正在用的主题：访客马上恢复官方页面" '[[ $R == *已删除* && ! -e $D/data/themes/nlx-legacy && $(curl -s $B/) != *LEGACY-HOME* ]]' "$R"
put -d '{"id":"nlx-many-01"}' $B/api/admin/frontend-theme >/dev/null; rm -rf $D/data/themes/nlx-many-01
check "正在用的主题文件没了（只恢复了数据库）：后台提示重新上传，访客看官方页面" '[[ $(fv) == *THEME_MISSING* && $(curl -s $B/) != *ds-theme* ]]' "$(fv)"
R=$(upth $(mk nlx-many-01 1.0.1)); check "重新上传后自动恢复" '[[ $(curl -s $B/) == *id=\"ds-theme\"* && $(fv) != *THEME_MISSING* ]]' "$R"
put -d '{"id":null}' $B/api/admin/frontend-theme >/dev/null
R=$(upth $(mk nlx-newer 1.0.0 'm["engines"]={"nodelux":">=99.0.0"}')); check "要求更高面板版本的主题装不上" '[[ $R == *99.0.0* ]]' "$R"

echo "== 6 在线市场已取消"
R=$(post -d '{"market":"nlx-mkt-theme","type":"theme"}' $B/api/admin/packages/install); check "在线市场装不了主题（提示手动上传）" '[[ $R == *PLUGIN_NOT_FOUND* ]]' "$R"
check "插件安装入口仍拒收主题包" '[[ $(post -d '"'"'{"market":"nlx-mkt-theme","type":"plugin"}'"'"' $B/api/admin/packages/install) == *PLUGIN_NOT_FOUND* ]]' ""
check "审计日志记了主题操作" '[[ $AU == *frontend_theme_settings* && $AU == *frontend_theme_upload* && $AU == *frontend_theme_settings_reset* ]]' "${AU:0:300}"


echo "== 7 老占位符兼容"
R=$(upth $(mk nlx-oldmark 1.0.0 "" '<!doctype html><html><head><meta charset="utf-8"><!--ds:inject--></head><body><div id="root"></div></body></html>')); check "老主题的 <!--ds:inject--> 占位符照样能装" '[[ $(echo "$R" | J1 "d[\"data\"][\"action\"]") == installed ]]' "$R"

echo "== 8 教程里的示例主题照抄能用"
T=$D/pk/tutorial; mkdir -p $T
python3 - "$(dirname "$0")/../web/docs/files/theme-sdk-quickstart.html" $T <<'PY'
import html, os, re, sys, zipfile
s, out = open(sys.argv[1], encoding="utf-8").read(), sys.argv[2]
z = zipfile.ZipFile(out + ".zip", "w")
for name, code in re.findall(r'data-file="([^"]+)".*?<code>(.*?)</code>', s, re.S):
    text = html.unescape(re.sub(r"<[^>]+>", "", code)); open(os.path.join(out, name), "w", encoding="utf-8").write(text); z.write(os.path.join(out, name), "my-theme/" + name)
z.close()
PY
R=$(upth $T.zip); check "照教程写的四个文件打包后能装上" '[[ $(echo "$R" | J1 "d[\"data\"][\"action\"], d[\"data\"][\"id\"]") == "('"'"'installed'"'"', '"'"'my-theme'"'"')" ]]' "$R"
put -d '{"id":"my-theme"}' $B/api/admin/frontend-theme >/dev/null
if command -v google-chrome >/dev/null; then
  H=$(google-chrome --headless=new --no-sandbox --disable-gpu --user-data-dir=$D/chrome --virtual-time-budget=15000 --dump-dom $B/ 2>/dev/null)
  check "访客打开首页，看到节点名和在线状态" '[[ $H == *class=\"card\"* && $H == *测试机-香港* && $H != *正在加载…* ]]' "$(echo "$H" | grep -o '<main.*</main>' | head -c 500)"
fi
put -d '{"id":null}' $B/api/admin/frontend-theme >/dev/null

stop
rm -rf $D
echo "结果：通过 $PASS，失败 $FAILN"
