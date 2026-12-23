#!/usr/bin/env bash
# Nodelux 备份恢复 / 数据清理 / 定时任务 / 设置中心 端到端测试：独立实例（端口 18085）。
set -u
B=http://127.0.0.1:18085
D=/tmp/nlx-mt
J=$D/jar
PASS=0; FAILN=0
ok()   { PASS=$((PASS+1)); echo "  PASS $*"; }
bad()  { FAILN=$((FAILN+1)); echo "  FAIL $*"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1 :: $3"; fi; }
post() { curl -s -b $J -c $J -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
J1()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
start(){ /opt/nodelux/nodelux-panel serve --listen :18085 --data $D/data >> $D/panel.log 2>&1 & for i in $(seq 1 20); do curl -s $B/health | grep -q ok && return 0; sleep 0.5; done; }
waitjob(){ # $1=url  等任务结束，打印最后结果
  for i in $(seq 1 60); do R=$(curl -s -b $J "$1"); echo "$R" | grep -qE '"status":"(completed|failed)"' && { echo "$R"; return; }; sleep 1; done; echo "$R"; }

pkill -f "listen :18085" 2>/dev/null; sleep 1
rm -rf $D; mkdir -p $D
start
CODE=$(/opt/nodelux/nodelux-panel login --data $D/data | grep -oE "[A-Z0-9]{4}-[A-Z0-9]{4}")
curl -s -c $J -b $J -H "Content-Type: application/json" -d "{\"code\":\"$CODE\"}" $B/login/first-code >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
post -d '{"newPassword":"Test-Pass-123"}' $B/admin/change-password >/dev/null
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)

echo "== 1 设置中心"
R=$(curl -s -b $J $B/api/admin/settings/overview); check "设置概览" '[[ $R == *panelUpdate* && $R == *webdav* && $R == *'"'"'"autoBackup":true'"'"'* ]]' "$(echo $R | head -c 200)"
R=$(post -d '{"site":{"name":"备份前"}}' $B/admin/setting); check "保存站点名" '[[ $R == *site.name* ]]' "$R"
R=$(post -d '{"site":{"name":"<b>x"}}' $B/admin/setting); check "站点名含尖括号被拒" '[[ $R == *INVALID_NAME* ]]' "$R"
R=$(post -d '{"site":{"url":"javascript:alert(1)"}}' $B/admin/setting); check "站点网址只能 http(s)" '[[ $R == *INVALID_URL* ]]' "$R"
R=$(post -d '{"database_backups_storage.webdav.enabled":true,"database_backups_storage.webdav.base_url":"ftp://x"}' $B/admin/setting); check "WebDAV 地址校验" '[[ $R == *INVALID_URL* ]]' "$R"
R=$(post -d '{"database_backups_storage.webdav.root_path":"/a/../../etc"}' $B/admin/setting); check "WebDAV 根目录不能有 .." '[[ $R == *INVALID_PATH* ]]' "$R"
R=$(post -X PUT -d '{"mode":"eco"}' $B/api/settings/performance-mode); check "切换性能档位" '[[ $R == *'"'"'"mode":"eco"'"'"'* ]]' "$R"
R=$(curl -s $B/ | grep -oE '"pushIntervalMs":[0-9]+' | head -1); check "性能档位马上生效" '[[ $R == *5000 ]]' "$R"
R=$(post -d '{"agent_link_enabled":false}' $B/admin/setting); check "没有的设置项要报错" '[[ $R == *UNKNOWN_SETTING* ]]' "$R"
R=$(post -X PUT -d '{"mode":"turbo"}' $B/api/settings/performance-mode); check "未知档位被拒" '[[ $R == *INVALID_MODE* ]]' "$R"
R=$(curl -s -b $J $B/api/system/capabilities); check "数据库能力" '[[ $R == *restore_sqlite* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/config/health); check "健康诊断" '[[ $R == *adminPassword* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/settings/overview); check "未登录不能看设置" '[[ $C == 401 ]]' "$C"

echo "== 2 身份再验证"
C=$(curl -s -b $J $B/admin/db/backup); check "未再验证不能下载数据库" '[[ $C == *REAUTH_REQUIRED* ]]' "$C"
R=$(post -d '{"database_backups_storage.webdav.enabled":false,"database_backups_storage.webdav.base_url":"https://dav.example.com","database_backups_storage.webdav.username":"u","database_backups_storage.webdav.password":"DAV_secret"}' $B/admin/setting); check "未再验证不能换备份地址" '[[ $R == *REAUTH_REQUIRED* && $(curl -s -b $J $B/api/admin/settings/overview) != *dav.example.com* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/v1/auth/reauth); check "验证方式" '[[ $R == *'"'"'"fresh":false'"'"'* && $R == *password* ]]' "$R"
R=$(post -d '{"secret":"wrong"}' $B/api/admin/v1/auth/reauth); check "密码错误被拒" '[[ $R == *REAUTH_INVALID* ]]' "$R"
R=$(post -d '{"secret":"Test-Pass-123"}' $B/api/admin/v1/auth/reauth); check "密码正确通过" '[[ $R == *'"'"'"fresh":true'"'"'* ]]' "$R"
post -d '{"database_backups_storage.webdav.enabled":false,"database_backups_storage.webdav.base_url":"https://dav.example.com","database_backups_storage.webdav.username":"u","database_backups_storage.webdav.password":"DAV_secret"}' $B/admin/setting >/dev/null
R=$(curl -s -b $J $B/api/admin/settings/overview); check "WebDAV 密码保存后不回传" '[[ $R == *'"'"'"hasPassword":true'"'"'* && $R != *DAV_secret* ]]' "$(echo $R | head -c 300)"

echo "== 3 下载与备份"
curl -s -b $J $B/admin/db/backup -o $D/full.db; check "下载完整备份是 SQLite" '[[ $(head -c 15 $D/full.db) == "SQLite format 3" ]]' "$(head -c 40 $D/full.db)"
curl -s -b $J $B/admin/db/backup.gz -o $D/cur.db.gz; check "下载压缩备份" 'gunzip -c $D/cur.db.gz | head -c 15 | grep -q "SQLite format 3"' "bad gz"
curl -s -b $J $B/admin/db/backup-lite -o $D/lite.db.gz; check "下载轻量备份" 'gunzip -c $D/lite.db.gz | head -c 15 | grep -q "SQLite format 3"' "bad lite"
R=$(post -X POST $B/api/admin/database-backups); JOB=$(echo "$R" | J1 "d['data']['jobId']"); check "立即备份" '[[ -n $JOB ]]' "$R"
R=$(waitjob $B/api/admin/database-backups/jobs/$JOB); check "备份任务完成" '[[ $R == *completed* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/database-backups); BK=$(echo "$R" | J1 "d['data']['backups'][0]['name']"); check "备份列表" '[[ $BK == nodelux-*.db.gz && $R == *downloadUrl* ]]' "$R"
C=$(curl -s -b $J -o /dev/null -w %{http_code} "$B/api/admin/database-backups/download/..%2Fnodelux.db"); check "备份下载不能越出目录" '[[ $C == 404 ]]' "$C"
C=$(curl -s -b $J -o /dev/null -w %{http_code} $B/api/admin/database-backups/download/$BK); check "下载列表里的备份" '[[ $C == 200 ]]' "$C"
R=$(post -X DELETE "$B/api/admin/database-backups/..%2Fnodelux.db"); check "删除不能越出目录" '[[ $R == *NOT_FOUND* ]]' "$R"
R=$(curl -s -b $J $B/api/admin/database-backups/protection); check "保护副本（暂无）" '[[ $R == *'"'"'"backups":[]'"'"'* ]]' "$R"
R=$(post -d '{"keep":0}' $B/api/admin/database-backups/actions/prune); check "保留份数校验" '[[ $R == *INVALID_KEEP* ]]' "$R"
C=$(curl -s -o /dev/null -w %{http_code} $B/api/admin/database-backups); check "未登录不能看备份" '[[ $C == 401 ]]' "$C"

echo "== 3b WebDAV"
mkdir -p $D/dav; cat > $D/dav.py <<'PY'
import base64, http.server, os, sys
R = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def run(self, act):
        n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n)
        good = self.headers.get('Authorization') == 'Basic ' + base64.b64encode(b'u:DAV_ok').decode()
        self.send_response(act(os.path.join(R, os.path.basename(self.path.rstrip('/'))), body) if good else 401); self.end_headers()
    def do_MKCOL(self): self.run(lambda p, b: 405)
    def do_PUT(self): self.run(lambda p, b: open(p, 'wb').write(b) and 201)
    def do_DELETE(self): self.run(lambda p, b: 204 if os.path.exists(p) and os.remove(p) is None else 404)
    def log_message(self, *a): pass
http.server.HTTPServer(('127.0.0.1', 18985), H).serve_forever()
PY
python3 $D/dav.py $D/dav & DAVPID=$!; sleep 1
dav(){ post -d "{\"database_backups_storage.webdav.enabled\":$1,\"database_backups_storage.webdav.base_url\":\"http://127.0.0.1:18985\",\"database_backups_storage.webdav.username\":\"u\",\"database_backups_storage.webdav.password\":\"$2\"}" $B/admin/setting; }
newbackup(){ R=$(post -X POST $B/api/admin/database-backups); waitjob $B/api/admin/database-backups/jobs/$(echo "$R" | J1 "d['data']['jobId']"); }
R=$(dav true wrong); check "密码不对：保存后马上说明原因" '[[ $R == *用户名或密码不对* ]]' "$R"
R=$(newbackup); check "没传到 WebDAV 时，备份结果里写明" '[[ $R == *completed* && $R == *webdavError* && $R == *用户名或密码不对* ]]' "$R"
B1=$(echo "$R" | J1 "d['data']['backup']['name']"); post -X DELETE $B/api/admin/database-backups/$B1 >/dev/null
R=$(dav true DAV_ok); check "填对以后连接正常，不留检测文件" '[[ $R == *'"'"'"webdavError":""'"'"'* && -z $(ls $D/dav) ]]' "$R $(ls $D/dav)"
R=$(newbackup); B1=$(echo "$R" | J1 "d['data']['backup']['name']"); check "备份传到 WebDAV" '[[ -s $D/dav/$B1 && $R != *webdavError* ]]' "$R $(ls $D/dav)"
kill $DAVPID; sleep 0.5
R=$(post -X DELETE $B/api/admin/database-backups/$B1); check "远程没删掉时要说明" '[[ $R == *webdavError* && -f $D/dav/$B1 && ! -f $D/data/backups/$B1 ]]' "$R"
python3 $D/dav.py $D/dav & DAVPID=$!; sleep 1
R=$(newbackup); B2=$(echo "$R" | J1 "d['data']['backup']['name']"); check "下次传成功后，补删上次没删掉的" '[[ -f $D/dav/$B2 && ! -f $D/dav/$B1 ]]' "$(ls $D/dav)"
R=$(post -X DELETE $B/api/admin/database-backups/$B2); check "删除备份时远程的一起删" '[[ $R != *webdavError* && -z $(ls $D/dav) ]]' "$R $(ls $D/dav)"
dav false DAV_ok >/dev/null; kill $DAVPID

echo "== 4 定时任务"
R=$(curl -s -b $J "$B/api/admin/scheduled-tasks/cron/validate?expr=*/5%20*%20*%20*%20*"); check "Cron 校验" '[[ $R == *nextRunAt* && $R == *'"'"'"status":1'"'"'* ]]' "$R"
R=$(curl -s -b $J "$B/api/admin/scheduled-tasks/cron/validate?expr=61%20*%20*%20*%20*"); check "非法 Cron 被拒" '[[ $R == *INVALID_CRON* ]]' "$R"
R=$(post -d '{"type":"database_backup","name":"每日备份","enabled":true,"cronExpr":"0 3 * * *","params":{"syncWebDav":false,"retention":{"mode":"count","keepCount":2}}}' $B/api/admin/scheduled-tasks)
TID=$(echo "$R" | J1 "d['data']['id']"); NX=$(echo "$R" | J1 "d['data']['nextRunAt']")
check "创建定时备份（下次 03:00 北京时间）" '[[ -n $TID && $(TZ=Asia/Shanghai date -d @$NX +%H:%M) == 03:00 ]]' "$R"
R=$(post -d '{"type":"database_backup","name":"再来一个","enabled":true,"cronExpr":"0 4 * * *","params":{}}' $B/api/admin/scheduled-tasks); check "定时备份只能有一个" '[[ $R == *TASK_EXISTS* ]]' "$R"
R=$(post -d '{"type":"agent_script","name":"脚本","enabled":false,"cronExpr":"0 4 * * *","params":{"sid":"x","script":"ls"}}' $B/api/admin/scheduled-tasks); check "节点脚本缺少超时被拒" '[[ $R == *INVALID_TASK* ]]' "$R"
for i in 1 2 3; do R=$(post -X POST $B/api/admin/scheduled-tasks/$TID/run-now); RJ=$(echo "$R" | J1 "d['data']['jobId']"); waitjob $B/api/admin/scheduled-tasks/jobs/$RJ >/dev/null; sleep 1; done
R=$(curl -s -b $J $B/api/admin/database-backups); N=$(echo "$R" | J1 "len(d['data']['backups'])"); check "立即执行 3 次后自动备份只留 2 份（手动备份不动）" '[[ $N == 3 && $R == *nodelux-auto-* ]]' "$N"
R=$(curl -s -b $J "$B/api/admin/scheduled-tasks?runLimit=50"); check "执行记录与上次状态" '[[ $(echo "$R" | J1 "len(d[\"data\"][\"runs\"])") == 3 && $R == *'"'"'"lastStatus":"completed"'"'"'* ]]' "$(echo $R | head -c 300)"
post -X PATCH -d '{"params":{"syncWebDav":true,"retention":{"mode":"count","keepCount":2}}}' $B/api/admin/scheduled-tasks/$TID >/dev/null
R=$(post -X POST $B/api/admin/scheduled-tasks/$TID/run-now); R=$(waitjob $B/api/admin/scheduled-tasks/jobs/$(echo "$R" | J1 "d['data']['jobId']"))
check "勾着同步、WebDAV 没启用：照常成功，写明没有同步" '[[ $R == *'"'"'"status":"completed"'"'"'* && $R == *没有同步：WebDAV* ]]' "$R"
R=$(post -X PATCH -d '{"enabled":false}' $B/api/admin/scheduled-tasks/$TID); check "停用任务" '[[ $R == *'"'"'"enabled":false'"'"'* && $R == *'"'"'"nextRunAt":null'"'"'* ]]' "$R"
R=$(post -X PATCH -d '{"cronExpr":"bad"}' $B/api/admin/scheduled-tasks/$TID); check "修改为非法 Cron 被拒" '[[ $R == *INVALID_TASK* ]]' "$R"
R=$(post -X DELETE $B/api/admin/scheduled-tasks/$TID); check "删除任务" '[[ $R == *deleted* ]]' "$R"

echo "== 5 存储与清理"
R=$(curl -s -b $J $B/api/storage/status); check "存储状态（含分类占用）" '[[ $R == *storageCategories* && $R == *'"'"'"tableStatsState":"ready"'"'"'* && $R == *retentionDomains* ]]' "$(echo $R | head -c 300)"
R=$(post -X PUT -d '{"domains":{"tcping":{"minute_days":5}}}' $B/api/storage/retention); check "修改保留天数" '[[ $R == *'"'"'"minute_days":5'"'"'* ]]' "$R"
R=$(post -X PUT -d '{"domains":{"tcping":{"minute_days":99}}}' $B/api/storage/retention); check "超范围被拒" '[[ $R == *OUT_OF_RANGE* ]]' "$R"
R=$(post -X PUT -d '{"domains":{"agentTasks":{"agent_task_rollup_days":10}}}' $B/api/storage/retention); R2=$(curl -s -b $J $B/api/storage/status); check "节点任务记录可以设保留天数，也统计占用" '[[ $R == *'"'"'"agent_task_rollup_days":10'"'"'* && $R2 == *'"'"'"agent_tasks":'"'"'* ]]' "$R"
R=$(post -X PUT -d '{"domains":{"evil":{"x":1}}}' $B/api/storage/retention); check "未知类别被拒" '[[ $R == *INVALID_DOMAIN* ]]' "$R"
R=$(post -d '{"dryRun":true}' $B/api/storage/cleanup); SJ=$(echo "$R" | J1 "d['data']['jobId']")
R=$(waitjob $B/api/storage/jobs/$SJ); check "预估可清理量" '[[ $R == *completed* && $R == *候选记录总数* ]]' "$R"
R=$(post -d '{"dryRun":false}' $B/api/storage/cleanup); SJ=$(echo "$R" | J1 "d['data']['jobId']")
R=$(waitjob $B/api/storage/jobs/$SJ); check "按策略清理并压缩" '[[ $R == *completed* && $R == *压缩完成* ]]' "$R"
R=$(post -X POST $B/api/storage/optimize); SJ=$(echo "$R" | J1 "d['data']['jobId']")
R=$(waitjob $B/api/storage/jobs/$SJ); check "压缩数据库" '[[ $R == *completed* ]]' "$R"
R=$(post -X POST $B/api/storage/checkpoint); check "回收 WAL" '[[ $R == *'"'"'"status":1'"'"'* ]]' "$R"
R=$(curl -s -b $J "$B/api/storage/history?limit=10"); check "维护历史" '[[ $R == *optimize-only* && $R == *cleanup* ]]' "$R"
R=$(post -X POST $B/api/admin/cleanup-expired); check "清理过期记录" '[[ $R == *deletedCount* ]]' "$R"

echo "== 6 恢复"
printf 'hello not a db' > $D/bad.db
SZ=$(stat -c %s $D/bad.db)
R=$(post -d "{\"filename\":\"bad.db\",\"size\":$SZ}" $B/admin/db/restore/upload/init); UP=$(echo "$R" | J1 "d['uploadId']")
curl -s -b $J -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/octet-stream" --data-binary @$D/bad.db "$B/admin/db/restore/upload/chunk?uploadId=$UP&index=0" >/dev/null
R=$(post -d "{\"source\":\"upload\",\"uploadId\":\"$UP\"}" $B/admin/db/restore/from-backup); PJ=$(echo "$R" | J1 "d['jobId']"); sleep 2
R=$(curl -s -b $J $B/admin/db/restore/from-backup/$PJ); check "上传非数据库文件被拒" '[[ $R == *failed* && $R == *SQLite* ]]' "$R"
R=$(post -d '{"filename":"x.exe","size":10}' $B/admin/db/restore/upload/init); check "上传类型限制" '[[ $R == *仅支持* ]]' "$R"
R=$(post -d '{"source":"backup","name":"../nodelux.db"}' $B/admin/db/restore/from-backup); check "恢复来源不能越出目录" '[[ $R == *备份不存在* ]]' "$R"
# 上传刚才下载的压缩备份，走一遍分片上传和预检
SZ=$(stat -c %s $D/cur.db.gz)
R=$(post -d "{\"filename\":\"cur.db.gz\",\"size\":$SZ}" $B/admin/db/restore/upload/init); UP=$(echo "$R" | J1 "d['uploadId']")
curl -s -b $J -H "X-CSRF-Token: $CSRF" -H "Content-Type: application/octet-stream" --data-binary @$D/cur.db.gz "$B/admin/db/restore/upload/chunk?uploadId=$UP&index=0" >/dev/null
R=$(curl -s -b $J "$B/admin/db/restore/upload/status?uploadId=$UP"); check "分片上传完成" '[[ $R == *'"'"'"done":true'"'"'* ]]' "$R"
R=$(post -d "{\"source\":\"upload\",\"uploadId\":\"$UP\"}" $B/admin/db/restore/from-backup); PJ=$(echo "$R" | J1 "d['jobId']"); sleep 2
R=$(curl -s -b $J $B/admin/db/restore/from-backup/$PJ); check "上传的备份通过预检" '[[ $R == *ready* && $R == *probeCode* ]]' "$R"
check "准备好以后不再留着上传的原件" '[[ ! -f $D/data/restore/upload-$UP.part ]]' "$(ls $D/data/restore)"
post -X DELETE $B/admin/db/restore/from-backup/$PJ >/dev/null
# 从备份列表恢复：备份时站点名是"备份前"，之后改成"备份后"，恢复后应回到"备份前"
post -d '{"site":{"name":"备份后"}}' $B/admin/setting >/dev/null
BK=$(curl -s -b $J $B/api/admin/database-backups | J1 "d['data']['backups'][0]['name']")
R=$(post -d "{\"source\":\"backup\",\"name\":\"$BK\"}" $B/admin/db/restore/from-backup); PJ=$(echo "$R" | J1 "d['jobId']"); sleep 2
R=$(curl -s -b $J $B/admin/db/restore/from-backup/$PJ); PROBE=$(echo "$R" | J1 "d['preview']['probeCode']"); check "备份预检" '[[ -n $PROBE && $R == *tableCountsPreview* ]]' "$R"
RID=$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')
R=$(curl -s -b $J -H "X-CSRF-Token: $CSRF" -F probeCode=wrong -F confirm=继续 -F restoreId=$RID $B/admin/db/restore); check "错误的预检码被拒" '[[ $R == *预检结果已失效* ]]' "$R"
R=$(curl -s -b $J -H "X-CSRF-Token: $CSRF" -F probeCode=$PROBE -F confirm=继续 -F restoreId=$RID $B/admin/db/restore); check "开始恢复" '[[ $R == *'"'"'"success":true'"'"'* ]]' "$R"
for i in $(seq 1 20); do pgrep -f "listen :18085" >/dev/null || break; sleep 0.5; done
check "恢复后进程退出等待拉起" '! pgrep -f "listen :18085" >/dev/null' "still running"
touch $D/data/restore/stage-dead.db $D/data/restore/upload-dead.part $D/data/backups/.snap-dead.db $D/data/.switch-dead.db   # 上次中断留下的
start   # 模拟 systemd 拉起
check "启动时清掉中断留下的临时文件" '[[ -z $(ls -a $D/data $D/data/restore $D/data/backups | grep dead) ]]' "$(ls -a $D/data $D/data/restore $D/data/backups)"
R=$(curl -s "$B/api/db/restore-status?restoreId=$RID"); check "恢复状态：已重启，存着的密码都能解开" '[[ $R == *'"'"'"found":true'"'"'* && $R == *'"'"'"restarted":true'"'"'* && $R == *'"'"'"unreadable":[]'"'"'* && $R == *'"'"'"uncheckable":false'"'"'* ]]' "$R"
R=$(curl -s "$B/api/db/restore-status?restoreId=deadbeef00"); check "未知恢复 ID 不透露信息" '[[ $R == *'"'"'"found":false'"'"'* ]]' "$R"
rm -f $J; curl -s -c $J -b $J -H "Content-Type: application/json" -d '{"originalPassword":"Test-Pass-123"}' $B/login >/dev/null
CSRF=$(curl -s -b $J $B/admin/servers | grep -oE '"csrfToken":"[0-9a-f]{64}"' | cut -d'"' -f4)
R=$(curl -s -b $J $B/api/admin/settings/overview); check "数据已回到备份时" '[[ $R == *备份前* && $R != *备份后* ]]' "$(echo $R | head -c 200)"
R=$(curl -s -b $J $B/api/admin/database-backups/protection); check "恢复前自动存了保护副本" '[[ $R == *pre-restore-* ]]' "$R"
check "旧库已移走" '[[ -f $D/data/restore/previous.db && ! -f $D/data/restore/pending.json ]]' "$(ls $D/data/restore)"
C=$(curl -s -o /dev/null -w %{http_code} $B/health); check "健康检查" '[[ $C == 200 ]]' "$C"

echo "== 7 恢复来的库用不了"
pkill -f "listen :18085"; for i in $(seq 1 20); do pgrep -f "listen :18085" >/dev/null || break; sleep 0.5; done
python3 - "$D/data/restore" <<'PY'
import json, sqlite3, sys
d = sys.argv[1]
c = sqlite3.connect(d + "/stage-bad.db"); c.execute("CREATE VIEW settings AS SELECT 1 AS k, 2 AS v"); c.commit(); c.close()
json.dump({"restoreId": "badbadbad0", "file": "stage-bad.db", "preOpBackup": True, "at": 0}, open(d + "/pending.json", "w"))
PY
start
R=$(curl -s "$B/api/db/restore-status?restoreId=badbadbad0"); check "打不开就换回原数据库，并给出原因" '[[ $R == *'"'"'"restarted":false'"'"'* && ( $R == *已换回原数据库* || $R == *原数据库没有改动* ) ]]' "$R"
R=$(curl -s -b $J $B/api/admin/settings/overview); check "原来的数据还在" '[[ $R == *备份前* ]]' "$(echo $R | head -c 200)"

pkill -f "listen :18085"
echo "结果：通过 $PASS，失败 $FAILN"
rm -rf $D
