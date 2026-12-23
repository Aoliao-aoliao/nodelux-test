#!/usr/bin/env bash
# PostgreSQL 支持端到端测试：独立实例（端口 18180），本机 PostgreSQL 建临时库 nlxe2e。
# 进程用循环拉起（模拟 systemd / Docker），切换数据库后会自动重启。
set -u
B=http://127.0.0.1:18180
D=/tmp/nlx-pg
J=$D/jar
P=/opt/nodelux/nodelux-panel
PGPW=e2e-Pass-9
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
reauth(){ post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth >/dev/null; }   # 面板重启后要重新验证一次身份
csrf() { CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4); }
pq()   { PGPASSWORD=$PGPW psql -h 127.0.0.1 -U nlxe2e -d nlxe2e -tAc "$1" 2>&1; }
sq()   { python3 -c "import sqlite3,sys; c=sqlite3.connect('$D/data/nodelux.db'); r=c.execute(sys.argv[1]).fetchall(); c.commit(); print(r[0][0] if r else '')" "$1"; }
health(){ for i in $(seq 1 ${1:-60}); do curl -s -m 2 $B/health | grep -q ok && return 0; sleep 0.5; done; return 1; }
status(){ curl -s -b $J $B/admin/postgresql-status; }
loop() { rm -f $D/stop; ( while [ ! -f $D/stop ]; do "$@" $P serve --listen :18180 --data $D/data >> $D/panel.log 2>&1; sleep 0.3; done ) & }
stoploop(){ touch $D/stop; pkill -f "listen :18180"; for i in $(seq 1 20); do pgrep -f "listen :18180" >/dev/null || break; sleep 0.3; done; sleep 0.5; }
# 等切换结束：进度到"准备重启"，再等进程重启、当前引擎变成目标
switchwait() {
  local tgt=$1 last=""
  for i in $(seq 1 120); do
    last=$(curl -s -m 2 -b $J $B/admin/migration-progress)
    [[ $last == *准备重启* || $last == *失败* ]] && break
    sleep 0.5
  done
  echo "$last" > $D/progress.last
  sleep 2; health 60
  for i in $(seq 1 30); do [[ $(status | J1 "d['data']['currentMode']" 2>/dev/null) == $tgt ]] && return 0; sleep 0.5; done
  return 1
}

pkill -f "listen :18180" 2>/dev/null; sleep 0.5
rm -rf $D; mkdir -p $D/data
was=$(systemctl is-active postgresql 2>/dev/null || true); wasen=$(systemctl is-enabled postgresql 2>/dev/null || true)
systemctl start postgresql
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS nlxe2e' -c 'DROP ROLE IF EXISTS nlxe2e' -c \"CREATE ROLE nlxe2e LOGIN PASSWORD '$PGPW'\" -c 'CREATE DATABASE nlxe2e OWNER nlxe2e'" >/dev/null 2>&1
check "准备：本机 PostgreSQL 临时库" '[[ $(pq "SELECT 1") == 1 ]]' "$(pq 'SELECT 1')"

loop
health
CODE=$($P login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
csrf
CS=$(post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password | grep -oE "[0-9a-f]{64}")
post -H "X-CSRF-Token: $CS" -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
S1=$(post -d '{"name":"东京一号","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
S2=$(post -d '{"name":"香港二号","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
post -d '{"site":{"name":"切换前站点"}}' $B/admin/setting >/dev/null
R=$(post -d '{"name":"脚本A","category":"custom","content":"uptime"}' $B/admin/ssh_scripts/add)
# 一批监控数据（直接写库，模拟运行一段时间）
python3 - "$D/data/nodelux.db" "$S1" <<'PY'
import sqlite3, sys, time
c = sqlite3.connect(sys.argv[1]); sid = sys.argv[2]; now = int(time.time() * 1000) // 60000 * 60000 - 3600000
c.executemany("INSERT OR REPLACE INTO metrics_m(sid,ts,cpu,mem) VALUES(?,?,?,?)", [(sid, now - i * 60000, i % 100, 50.5) for i in range(3000)])
c.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('e2e.gbk', CAST(X'22B1B8B7DD206F6B22' AS TEXT))")  # GBK 编码的文字，不是 UTF-8
c.commit()
PY
check "准备：管理员、两台节点、站点名、脚本、3000 条监控数据" '[[ -n $CSRF && -n $S1 && -n $S2 && $(sq "SELECT COUNT(*) FROM metrics_m") == 3000 ]]' "$R"

echo "== 1 状态与连接"
R=$(curl -s -b $J $B/api/system/capabilities)
check "当前是 SQLite，网页可切换" '[[ $(echo "$R" | J1 "d[\"data\"][\"database\"][\"type\"]") == sqlite && $R == *'"'"'"envControlled":false'"'"'* ]]' "$R"
R=$(status)
check "状态：未配置 PostgreSQL，建议切换目标是 PostgreSQL" '[[ $(echo "$R" | J1 "d[\"data\"][\"switch_guide\"][\"suggestedTargetMode\"]") == postgresql && $R == *'"'"'"configured":false'"'"'* ]]' "$R"
R=$(post -d '{"testOnly":true,"enabled":true,"host":"127.0.0.1","port":5432,"database":"nlxe2e","username":"nlxe2e","password":"wrong"}' $B/admin/postgresql-config)
check "测试连接：密码错给出中文原因" '[[ $R == *用户名或密码不对* ]]' "$R"
R=$(post -d '{"testOnly":true,"enabled":true,"host":"127.0.0.1","port":5999,"database":"nlxe2e","username":"nlxe2e","password":"x"}' $B/admin/postgresql-config)
check "测试连接：端口不通" '[[ $R == *连接被拒绝* ]]' "$R"
R=$(post -d '{"testOnly":true,"enabled":true,"host":"127.0.0.1","port":5432,"database":"nope","username":"nlxe2e","password":"'$PGPW'"}' $B/admin/postgresql-config)
check "测试连接：库不存在" '[[ $R == *数据库不存在* ]]' "$R"
R=$(post -d '{"testOnly":true,"enabled":true,"host":"127.0.0.1","port":5432,"database":"nlxe2e","username":"nlxe2e","password":"'$PGPW'"}' $B/admin/postgresql-config)
check "测试连接通过，显示版本，不保存" '[[ $R == *连接测试通过（PostgreSQL\ 1[0-9]* && ! -f $D/data/database.json ]]' "$R"
R=$(post -d '{"targetMode":"postgresql"}' $B/admin/database-switch)
check "没保存连接不能切换" '[[ $R == *先启用并保存* ]]' "$R"
R=$(post -d '{"enabled":true,"host":"127.0.0.1","port":5432,"database":"nlxe2e","username":"nlxe2e","password":""}' $B/admin/postgresql-config)
check "保存时必须填密码" '[[ $R == *保存前需填写密码* ]]' "$R"
CONF='{"enabled":true,"host":"127.0.0.1","port":5432,"database":"nlxe2e","username":"nlxe2e","password":"'$PGPW'"}'
R=$(post -d "$CONF" $B/admin/postgresql-config)
check "没再验证身份，不能换数据库地址" '[[ $R == *REAUTH_REQUIRED* && ! -f $D/data/database.json ]]' "$R"
reauth; R=$(post -d "$CONF" $B/admin/postgresql-config)
check "保存连接；配置文件只有本人可读" '[[ $R == *已保存连接信息* && $(stat -c %a $D/data/database.json) == 600 ]]' "$R"
R=$(status)
check "状态：密码不回显、已配置" '[[ $R == *'"'"'"password":"********"'"'"'* && $R != *$PGPW* && $R == *'"'"'"configured":true'"'"'* ]]' "$R"
R=$(post -d '{"targetMode":"sqlite"}' $B/admin/database-switch)
check "切换到当前引擎被拒" '[[ $R == *当前已经在使用* ]]' "$R"
pq "CREATE TABLE other_app(id INTEGER)" >/dev/null; pq "INSERT INTO other_app VALUES(7)" >/dev/null
R=$(post -d '{"targetMode":"postgresql"}' $B/admin/database-switch)
check "库里只有别的程序的表：不让切换" '[[ $R == *PG_NOT_EMPTY* && $R == *other_app* && $(pq "SELECT id FROM other_app") == 7 ]]' "$R"
pq "DROP TABLE other_app" >/dev/null

echo "== 2 SQLite → PostgreSQL"
R=$(post -d '{"targetMode":"postgresql"}' $B/admin/database-switch)
check "开始切换" '[[ $R == *数据库切换已开始* ]]' "$R"
switchwait postgresql; RC=$?
check "复制完成、面板自动重启并改用 PostgreSQL" '[[ $RC == 0 && $(cat $D/progress.last) == *准备重启* ]]' "$(cat $D/progress.last) $(tail -5 $D/panel.log)"
csrf
check "原来的登录状态还在（会话也复制过去了）" '[[ -n $CSRF ]]' ""
R=$(curl -s -b $J $B/admin/servers/list 2>/dev/null; curl -s -b $J "$B/api/admin/servers?page=1&pageSize=50")
check "PostgreSQL 里有原来的节点、监控数据和站点名" '[[ $(pq "SELECT COUNT(*) FROM servers") == 2 && $(pq "SELECT COUNT(*) FROM metrics_m") == 3000 && $(pq "SELECT v FROM settings WHERE k='"'"'site'"'"'") == *切换前站点* ]]' "$(pq 'SELECT COUNT(*) FROM servers')"
GBK=$(pq "SELECT v FROM settings WHERE k='e2e.gbk'")
check "不是 UTF-8 的文字不影响切换" '[[ $GBK == *ok* ]]' "$GBK"
pq "CREATE TABLE other_app(id INTEGER)" >/dev/null; pq "INSERT INTO other_app VALUES(7)" >/dev/null   # 切换后别的程序也用了这个库
R=$(status)
check "最近一次切换：成功，sqlite → postgresql" '[[ $(echo "$R" | J1 "d[\"data\"][\"switch_guide\"][\"lastSwitchRecord\"][\"status\"]") == 成功 && $R == *'"'"'"sourceMode":"sqlite"'"'"'* && $R == *'"'"'"connected":true'"'"'* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/database-backups/protection)
check "切换前自动存了保护副本（标为「切换数据库之前」）" '[[ $R == *pre-switch-database-* && $R == *'"'"'"reason":"switch-database"'"'"'* ]]' "$R"
R=$(curl -s -b $J $B/api/system/capabilities)
check "能力：PostgreSQL，不支持轻量备份" '[[ $(echo "$R" | J1 "d[\"data\"][\"database\"][\"type\"]") == postgresql && $R == *'"'"'"liteSupported":false'"'"'* ]]' "$R"

echo "== 3 在 PostgreSQL 上正常使用"
reauth
S3=$(post -d '{"name":"新加坡三号","status":1}' $B/admin/servers/add | grep -oE '"sid":"[a-z0-9]+"' | cut -d'"' -f4)
check "新增节点" '[[ -n $S3 && $(pq "SELECT COUNT(*) FROM servers") == 3 ]]' ""
R=$(post -d '{"name":"脚本B","category":"custom","content":"df -h"}' $B/admin/ssh_scripts/add)
check "新增脚本：自增编号接在原来的后面" '[[ $(pq "SELECT COUNT(DISTINCT id) FROM ssh_scripts") == 2 && $(pq "SELECT MAX(id) FROM ssh_scripts") == 2 ]]' "$R $(pq 'SELECT id,name FROM ssh_scripts')"
post -d '{"site":{"name":"PG站点"}}' $B/admin/setting >/dev/null
R=$(curl -s -b $J $B/api/admin/settings/overview)
check "改设置（INSERT … ON CONFLICT）；写明更新前不会自动备份" '[[ $R == *PG站点* && $R == *'"'"'"autoBackup":false'"'"'* ]]' "${R:0:200}"
R=$(curl -s -b $J $B/api/admin/v1/notifications/stats)
check "通知投递统计（含没发出去的条数）能查" '[[ $R == *'"'"'"unsentEvents":'"'"'* ]] && ! grep -q 统计没发出去的通知失败 $D/panel.log' "${R:0:300} $(grep 统计没发出去的通知失败 $D/panel.log | tail -1)"
R=$(curl -s -b $J "$B/api/storage/status")
check "存储占用：后端 postgresql，库大小有数" '[[ $R == *'"'"'"storageBackend":"postgresql"'"'"'* && $(echo "$R" | J1 "d[\"data\"][\"dbSizeBytes\"]>0") == True ]]' "${R:0:300}"
R=$(curl -s -b $J -o $D/lite -w %{http_code} $B/admin/db/backup-lite)
check "轻量备份在 PostgreSQL 下给出说明" '[[ $R == 400 && $(cat $D/lite) == *不支持轻量备份* ]]' "$(cat $D/lite)"
curl -s -b $J $B/admin/db/backup -o $D/full.db
check "下载完整备份：导出成 SQLite 文件，里面有节点" '[[ $(head -c 15 $D/full.db) == "SQLite format 3" && $(python3 -c "import sqlite3;print(sqlite3.connect(\"$D/full.db\").execute(\"select count(*) from servers\").fetchone()[0])") == 3 ]]' "$(head -c 40 $D/full.db)"
CODE=$($P login --data $D/data 2>&1)
check "命令行 login 也连 PostgreSQL" '[[ $CODE == *登录码* ]]' "$CODE"

echo "== 4 PostgreSQL 下备份与恢复"
waitjob(){ for i in $(seq 1 60); do R=$(curl -s -b $J $1); [[ $R == *completed* || $R == *failed* ]] && break; sleep 0.5; done; echo "$R"; }
R=$(post -X POST $B/api/admin/database-backups); JOB=$(echo "$R" | J1 "d['data']['jobId']")
R=$(waitjob $B/api/admin/database-backups/jobs/$JOB)
check "立即备份" '[[ $R == *completed* ]]' "$R"
reauth
post -d '{"site":{"name":"备份后改的"}}' $B/admin/setting >/dev/null
post -d '{"name":"备份后加的脚本","category":"custom","content":"ls"}' $B/admin/ssh_scripts/add >/dev/null
BK=$(curl -s -b $J $B/api/admin/database-backups | J1 "d['data']['backups'][0]['name']")
R=$(post -d "{\"source\":\"backup\",\"name\":\"$BK\"}" $B/admin/db/restore/from-backup); PJ=$(echo "$R" | J1 "d['jobId']"); sleep 2
R=$(curl -s -b $J $B/admin/db/restore/from-backup/$PJ); PROBE=$(echo "$R" | J1 "d['preview']['probeCode']")
check "备份预检（恢复方式 postgresql）" '[[ -n $PROBE && $R == *'"'"'"restoreMode":"postgresql"'"'"'* ]]' "$R"
RID=$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')
R=$(curl -s -b $J -H "X-CSRF-Token: $CSRF" -F probeCode=$PROBE -F confirm=继续 -F restoreId=$RID $B/admin/db/restore)
check "开始恢复" '[[ $R == *'"'"'"success":true'"'"'* ]]' "$R"
for i in $(seq 1 60); do R=$(curl -s -m 2 "$B/api/db/restore-status?restoreId=$RID"); [[ $R == *'"restarted":true'* ]] && break; sleep 0.5; done; health 60
check "重启后把备份导入 PostgreSQL" '[[ $R == *'"'"'"restarted":true'"'"'* ]]' "$R $(grep -a 恢复 $D/panel.log | tail -2)"
check "数据回到备份时（节点 3 台、站点名 PG站点）" '[[ $(pq "SELECT COUNT(*) FROM servers") == 3 && $(pq "SELECT v FROM settings WHERE k='"'"'site'"'"'") == *PG站点* ]]' "$(pq 'SELECT COUNT(*) FROM servers')"
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null; csrf
check "恢复时不碰别的程序的表" '[[ $(pq "SELECT id FROM other_app") == 7 ]]' "$(pq 'SELECT id FROM other_app')"
check "备份后加的脚本没了" '[[ $(pq "SELECT COUNT(*) FROM ssh_scripts") == 2 ]]' "$(pq 'SELECT name FROM ssh_scripts')"
R=$(post -d '{"name":"恢复后再加","category":"custom","content":"w"}' $B/admin/ssh_scripts/add)
check "恢复后能正常写入（编号不冲突）" '[[ $(pq "SELECT COUNT(*) FROM ssh_scripts") == 3 && $(pq "SELECT MAX(id) FROM ssh_scripts") == 3 ]]' "$R $(pq 'SELECT id,name FROM ssh_scripts')"

echo "== 5 PostgreSQL → SQLite"
R=$(post -d '{"enabled":false,"host":"127.0.0.1","port":5432,"database":"nlxe2e","username":"nlxe2e","password":""}' $B/admin/postgresql-config)
check "正在用 PostgreSQL 时不能停用连接" '[[ $R == *不能停用连接* ]]' "$R"
R=$(post -d '{"targetMode":"sqlite"}' $B/admin/database-switch)
check "没再验证身份，不能切换数据库" '[[ $R == *REAUTH_REQUIRED* && $(status) != *'"'"'"isSwitching":true'"'"'* ]]' "$R"
reauth; R=$(post -d '{"targetMode":"sqlite"}' $B/admin/database-switch)
check "开始切换回 SQLite" '[[ $R == *数据库切换已开始* ]]' "$R"
switchwait sqlite; RC=$?
check "切换完成，改用 SQLite" '[[ $RC == 0 ]]' "$(cat $D/progress.last) $(tail -5 $D/panel.log)"
csrf
check "在 PostgreSQL 上新增的数据都带回来了" '[[ $(sq "SELECT COUNT(*) FROM servers") == 3 && $(sq "SELECT COUNT(*) FROM metrics_m") == 3000 && $(sq "SELECT COUNT(*) FROM ssh_scripts") == 3 && -n $CSRF ]]' "$(sq 'SELECT COUNT(*) FROM servers') $(sq 'SELECT COUNT(*) FROM metrics_m') $(sq 'SELECT COUNT(*) FROM ssh_scripts')"
R=$(post -d '{"name":"回到SQLite","category":"custom","content":"id"}' $B/admin/ssh_scripts/add)
check "SQLite 下继续正常写入（编号接着来）" '[[ $(sq "SELECT MAX(id) FROM ssh_scripts") == 4 ]]' "$R"
check "SQLite 的临时文件都清理了" '[[ -z $(ls -a $D/data | grep "^\.switch-") ]]' "$(ls -a $D/data)"
reauth; R=$(post -d '{"targetMode":"postgresql"}' $B/admin/database-switch)
check "Nodelux 用过的库可以再切换过去" '[[ $R == *数据库切换已开始* ]]' "$R"
switchwait postgresql; RC=$?; csrf
check "再次切到 PostgreSQL：换成现在的数据，别的程序的表还在" '[[ $RC == 0 && $(pq "SELECT COUNT(*) FROM ssh_scripts") == 4 && $(pq "SELECT id FROM other_app") == 7 ]]' "$(cat $D/progress.last) $(pq 'SELECT COUNT(*) FROM ssh_scripts')"
ln -sfn $P $D/nodelux-panel
R=$(printf '3\n继续\n' | setsid bash "$(dirname "$0")/../web/site/reset-password.sh" --install-dir $D 2>&1)
check "救援脚本：正在用 PostgreSQL 时不把留下的旧 nodelux.db 说成已备份" '[[ -f $D/data/nodelux.db && $R == *使用\ PostgreSQL* && $R != *已备份数据库* && $R == *完成* && -z $(ls $D/data | grep rescue-) ]]' "$R"
reauth; post -d '{"targetMode":"sqlite"}' $B/admin/database-switch >/dev/null; switchwait sqlite; csrf

echo "== 6 环境变量固定引擎"
stoploop
loop env DB_TYPE=postgresql DATABASE_URL="postgresql://nlxe2e:$PGPW@127.0.0.1:5432/nlxe2e"
health; csrf
R=$(status)
check "DB_TYPE 指定：用 PostgreSQL，网页不能切换" '[[ $(echo "$R" | J1 "d[\"data\"][\"currentMode\"]") == postgresql && $R == *'"'"'"envControlled":true'"'"'* ]]' "$R"
R=$(post -d '{"targetMode":"sqlite"}' $B/admin/database-switch)
check "切换被拒，提示环境变量接管" '[[ $R == *DB_TYPE* ]]' "$R"
stoploop

echo "== 7 连不上 PostgreSQL 时"
cp $D/data/database.json $D/dbjson.bak
python3 - $D/data/database.json <<'PY'
import json,sys; p=sys.argv[1]; c=json.load(open(p)); c["type"]="postgresql"; c["postgresql"]["port"]=5999; json.dump(c,open(p,"w"))
PY
OUT=$(timeout 90 $P login --data $D/data 2>&1)
check "启动时连不上会重试，最后给出清楚的错误" '[[ $OUT == *连接\ PostgreSQL* && $OUT == *连接被拒绝* ]]' "$OUT"
cp $D/dbjson.bak $D/data/database.json

stoploop
su postgres -c "psql -q -c 'DROP DATABASE IF EXISTS nlxe2e' -c 'DROP ROLE IF EXISTS nlxe2e'" >/dev/null 2>&1
# 测试机平时不跑 PostgreSQL（省内存）：按测试前的样子恢复
[ "$was" = active ] || systemctl stop postgresql
[ "$wasen" = enabled ] || systemctl disable -q postgresql 2>/dev/null
echo
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
[[ $FAILN == 0 ]]
