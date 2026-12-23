#!/usr/bin/env bash
# 往数据库里直接造历史数据（面板停着时用），数量和真实运行到稳定状态时一样。
# 用法：history.sh <nodelux.db> [倍数]   倍数 1 = 全部保留期；0.33 = 分钟、5 分钟级数据只造三分之一的天数
# 环境变量 KEEP="分钟 5分钟 小时 天 负载分钟 负载小时"：各保留多少天（不写就是面板的默认值）；LOGS=1 时再造通知记录、登录日志、路由快照、流媒体报告等（90 天）；OVERDUE=1 时再多造一批过了保留期、等着清理的数据
set -euo pipefail
DB=$1; K=${2:-1}; LOGS=${LOGS:-0}; OVERDUE=${OVERDUE:-0}
NOW=$(date +%s); HOUR=$((NOW / 3600 * 3600)); DAY=$(((NOW + 28800) / 86400 * 86400 - 28800)); MIN=$((NOW / 60 * 60))
read -r KM K5 KH KD LMD LHD <<< "${KEEP:-3 8 32 90 3 91}"
M_DAYS=$(awk "BEGIN{print int($KM*$K*1440)}"); F_CNT=$(awk "BEGIN{print int($K5*$K*288)}"); H_CNT=$((KH * 24)); D_CNT=$KD; LM=$(awk "BEGIN{print int($LMD*$K*1440)}"); LMH=$((LHD * 24)); LH=$((91 * 24))
[[ $OVERDUE == 1 ]] && { M_DAYS=$((M_DAYS * 2)); F_CNT=$((F_CNT * 2)); LM=$((LM * 2)); H_CNT=$((H_CNT * 2)); }
R() { echo "(abs(random())%$1)"; }
# 网络质量：延迟按节点和线路固定在 20~200ms，加一点抖动，约 2% 的点有丢包
nq() { # 表 间隔 个数 结束时间
  echo "INSERT OR IGNORE INTO $1(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv)
  WITH RECURSIVE t(i) AS (SELECT $3 UNION ALL SELECT i-1 FROM t WHERE i>1)
  SELECT b.sid, b.tid, $4-t.i*$2, b.b+$(R 1000)/100.0, b.b*0.93, b.b*1.2+$(R 3000)/100.0, CASE WHEN $(R 50)=0 THEN 12.5 ELSE 0.0 END, CASE WHEN $(R 50)=0 THEN 12.5 ELSE 0.0 END, $(R 500)/100.0, 8*$2/60, 8*$2/60
  FROM base b CROSS JOIN t;"
}
load() { # 表 间隔(毫秒) 个数 结束(毫秒) 带峰值
  local a="(5+$(R 4000)/100.0), (30+$(R 3000)/100.0), $(R 1000)/100.0, 100000.0+$(R 3000000), 50000.0+$(R 1000000), $(R 300)/100.0, $(R 300)/100.0, $(R 300)/100.0, 1.0*$(R 200000), 1.0*$(R 900000), 40+$(R 60), 12+$(R 30), NULL"
  local c="cpu,mem,swap,ibw,obw,load1,load5,load15,disk_r,disk_w,tcp,tcp_est,temp"
  [[ -n $5 ]] && { a="$a, $a"; c="$c,cpu_max,mem_max,swap_max,ibw_max,obw_max,load1_max,load5_max,load15_max,disk_r_max,disk_w_max,tcp_max,tcp_est_max,temp_max"; }
  echo "INSERT OR IGNORE INTO $1(sid,ts,$c) WITH RECURSIVE t(i) AS (SELECT $3 UNION ALL SELECT i-1 FROM t WHERE i>1) SELECT s.sid, $4-t.i*$2, $a FROM servers s CROSS JOIN t;"
}
{
  echo "PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-1000000; PRAGMA temp_store=MEMORY; PRAGMA locking_mode=EXCLUSIVE;"
  echo "CREATE TEMP TABLE base(sid TEXT, tid TEXT, b REAL, PRIMARY KEY(sid,tid)) WITHOUT ROWID; INSERT INTO base SELECT s.sid, g.id, 20.0+$(R 18000)/100.0 FROM servers s CROSS JOIN nq_targets g;"
  echo "DROP INDEX IF EXISTS idx_nq_m_ts; BEGIN;"
  nq nq_m 60 "$M_DAYS" "$MIN"; nq nq_5m 300 "$F_CNT" $((NOW / 300 * 300)); nq nq_h 3600 "$H_CNT" "$HOUR"; nq nq_d 86400 "$D_CNT" "$DAY"
  load metrics_m 60000 "$LM" "${MIN}000" ""; load metrics_h 3600000 "$LMH" "${HOUR}000" 1
  echo "INSERT OR IGNORE INTO traffic_hourly(sid,ts,rx,tx) WITH RECURSIVE t(i) AS (SELECT $LH UNION ALL SELECT i-1 FROM t WHERE i>1) SELECT s.sid, ${HOUR}000-t.i*3600000, $(R 3000000000), $(R 1000000000) FROM servers s CROSS JOIN t;"
  echo "INSERT OR IGNORE INTO disk_h(sid,mount,ts,used,total,avail) WITH RECURSIVE t(i) AS (SELECT $LH UNION ALL SELECT i-1 FROM t WHERE i>1), m(p) AS (VALUES('/'),('/boot/efi'))
    SELECT s.sid, m.p, ${HOUR}000-t.i*3600000, 17000000000+($LH-t.i)*2000000, 42949672960, 25000000000-($LH-t.i)*2000000 FROM servers s CROSS JOIN m CROSS JOIN t;"
  echo "INSERT OR IGNORE INTO node_events(sid,kind,at) WITH RECURSIVE t(i) AS (SELECT 40 UNION ALL SELECT i-1 FROM t WHERE i>1) SELECT s.sid, k.k, ${HOUR}000-t.i*189000000+k.o FROM servers s CROSS JOIN t CROSS JOIN (SELECT 'offline' k, 0 o UNION ALL SELECT 'online', 420000) k;"
  echo "INSERT OR IGNORE INTO nq_http(tid,ts,ok,fail,lat_sum,lat_n) WITH RECURSIVE t(i) AS (SELECT 129600 UNION ALL SELECT i-1 FROM t WHERE i>1)
    SELECT g.id, $MIN-t.i*60, (SELECT count(*) FROM servers)-($(R 300)=0), 0, 120.0*(SELECT count(*) FROM servers), (SELECT count(*) FROM servers) FROM nq_targets g CROSS JOIN t WHERE g.test_type='http';"
  echo "INSERT OR REPLACE INTO nq_kv(k,v) VALUES('wm.5m','$((NOW / 300 * 300))'),('wm.h','$HOUR'),('wm.d','$DAY');"
  if [[ $LOGS == 1 ]]; then
    echo "WITH RECURSIVE t(i) AS (SELECT 60000 UNION ALL SELECT i-1 FROM t WHERE i>1)
      INSERT INTO audit_logs(event_type,event_data,ip,user_agent,created_at) SELECT CASE t.i%4 WHEN 0 THEN 'login_failed' WHEN 1 THEN 'login_success' WHEN 2 THEN 'server_update' ELSE 'settings_update' END,
      '{\"username\":\"admin\",\"reason\":\"压测数据\",\"path\":\"/admin/servers\"}', '11.'||(t.i%250)||'.3.'||(t.i%200), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', ${NOW}000-t.i*129600 FROM t;"
    echo "WITH RECURSIVE t(i) AS (SELECT 40000 UNION ALL SELECT i-1 FROM t WHERE i>1)
      INSERT INTO notify_events(id,rule_id,target_key,phase,severity,category,title,body,node,payload,created_at) SELECT 'ev'||t.i, 'builtin-node-status', 'sid:load'||printf('%06d',t.i/2%(SELECT count(*) FROM servers)),
      CASE t.i%2 WHEN 0 THEN 'triggered' ELSE 'recovered' END, 'critical', 'availability', '节点 '||(t.i/2)||' 离线', '服务器「节点」已离线 2 分钟', '节点', '{\"phase\":\"triggered\",\"sid\":\"load000001\",\"eventType\":\"serverOffline\"}', $NOW-t.i*194 FROM t;"
    echo "INSERT INTO notify_deliveries(id,event_id,channel,recipient_key,recipient_display,status,reason_code,reason_text,latency_ms,attempt_count,created_at,updated_at)
      SELECT 'd-'||c.c||e.id, e.id, c.c, c.c||':1', 'Chat 1', 'success','SENT','已投递', 180, 1, e.created_at, e.created_at FROM notify_events e CROSS JOIN (SELECT 'telegram' c UNION ALL SELECT 'webhook') c;"
    HOP=$(python3 -c "import json;print(json.dumps([{'hop':i,'host':'11.%d.7.9'%i,'sent':10,'recv':10,'lossPct':0,'avgMs':i*7.5,'bestMs':i*7.1,'worstMs':i*8.8,'lastMs':i*7.4,'stdDev':0.4,'asn':'AS%d'%(4134+i),'geo':{'country':'CN','city':'上海','isp':'电信'}} for i in range(1,13)],ensure_ascii=False))")
    echo "WITH RECURSIVE t(i) AS (SELECT 200 UNION ALL SELECT i-1 FROM t WHERE i>1), k(k) AS (VALUES('sch:p1'),('sch:p2'),('sch:p3'))
      INSERT INTO mtr_snapshots(id,sid,target_key,target_host,label,family,trigger_type,schedule_id,address,reached,endpoint_avg,endpoint_loss,route_hash,hops,created_at)
      SELECT 'm'||s.sid||k.k||t.i, s.sid, k.k, '10.9.0.1','','auto','schedule',substr(k.k,5),'10.9.0.1',1,90.0,0,'abcd1234','$HOP', $NOW-t.i*3600 FROM servers s CROSS JOIN k CROSS JOIN t;"
    echo "WITH RECURSIVE t(i) AS (SELECT 30 UNION ALL SELECT i-1 FROM t WHERE i>1) INSERT INTO unlock_reports(id,sid,family,groups,services,checked_at) SELECT 'u'||s.sid||t.i, s.sid, 'ipv4','[]','[{\"id\":\"netflix\",\"name\":\"Netflix\",\"group\":\"g\",\"status\":\"unlocked\",\"region\":\"US\"}]', ${NOW}000-t.i*86400000 FROM servers s CROSS JOIN t;"
  fi
  echo "COMMIT; CREATE INDEX IF NOT EXISTS idx_nq_m_ts ON nq_m(ts); PRAGMA locking_mode=NORMAL; PRAGMA journal_mode=WAL;"
} | sqlite3 "$DB" > /dev/null
echo "造好历史数据：$(du -m "$DB" | cut -f1) MB，nq_m $(sqlite3 "$DB" 'SELECT count(*) FROM nq_m') 行，nq_5m $(sqlite3 "$DB" 'SELECT count(*) FROM nq_5m') 行，nq_h $(sqlite3 "$DB" 'SELECT count(*) FROM nq_h') 行，metrics_m $(sqlite3 "$DB" 'SELECT count(*) FROM metrics_m') 行"
