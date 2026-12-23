#!/usr/bin/env python3
# 给临时面板补一段过去的记录，看页面上的时间写得对不对。用法：history.py <数据目录> <节点编号,…>（面板先停掉）
# 数值能反推出是北京时间几点的：CPU = 10 + 几点，每小时下行 = (几点 + 1) × 100 MB，延迟 = 100 + 几点（按天的 = 100 + 几号）。
# 掉线、网页故障、登录等特意放在北京时间零点前后：时区算错，日期就会差一天。
import json, sqlite3, sys, time, uuid
D, SIDS = sys.argv[1], sys.argv[2].split(',')
db = sqlite3.connect(D + '/nodelux.db', timeout=60); db.row_factory = sqlite3.Row
CN, H, DAY = 8 * 3600, 3600, 86400
now = int(time.time()); H0 = now // H * H; D0 = (now + CN) // DAY * DAY - CN  # 这个整点；北京时间今天零点
hour = lambda t: (t + CN) % DAY // H
mday = lambda t: time.gmtime(t + CN).tm_mday
F = 'cpu mem swap ibw obw load1 load5 load15 disk_r disk_w tcp tcp_est temp'.split()
vals = lambda t: [10 + hour(t), 40, 1, 1e6 + hour(t) * 1e5, 5e5, .5, .4, .3, 1e5, 2e5, 50, 20, 45]
put = lambda q, rows: db.executemany(q, rows)
for s in SIDS:
    put(f"INSERT OR IGNORE INTO metrics_m(sid,ts,{','.join(F)}) VALUES(?,?{',?' * len(F)})", ((s, t * 1000, *vals(t)) for t in range(now // 60 * 60 - 2 * DAY - 20 * H, now - 300, 60)))
    put(f"INSERT OR IGNORE INTO metrics_h(sid,ts,{','.join(F)},{','.join(f + '_max' for f in F)}) VALUES(?,?{',?' * 2 * len(F)})", ((s, t * 1000, *vals(t), *[v * 1.2 for v in vals(t)]) for t in range(H0 - 89 * DAY, H0, H)))
    put('INSERT OR IGNORE INTO traffic_hourly(sid,ts,rx,tx) VALUES(?,?,?,?)', ((s, t * 1000, (hour(t) + 1) * 10**8, (hour(t) + 1) * 5 * 10**7) for t in range(H0 - 89 * DAY, H0, H)))
    put('INSERT OR IGNORE INTO disk_h(sid,mount,ts,used,total,avail) VALUES(?,?,?,?,?,?)', ((s, '/', t * 1000, 2 * 10**10 + (t - H0 + 89 * DAY) * 1000, 8 * 10**10, 5 * 10**10) for t in range(H0 - 89 * DAY, H0, H)))
    # 昨天零点前后掉线 50 分钟；5 天前凌晨掉线 10 分钟；3 天前凌晨 1 点重启
    for a, b in ((D0 - DAY - 30 * 60, D0 - DAY + 20 * 60), (D0 - 5 * DAY + 3 * H, D0 - 5 * DAY + 3 * H + 600)):
        put('INSERT OR IGNORE INTO node_events(sid,kind,at) VALUES(?,?,?)', ((s, 'offline', a * 1000), (s, 'online', b * 1000)))
    put('INSERT OR IGNORE INTO node_events(sid,kind,at) VALUES(?,?,?)', ((s, 'reboot', (D0 - 3 * DAY + H) * 1000),))
    for tid in [r[0] for r in db.execute('SELECT id FROM nq_targets')]:
        def row(t, v, loss): return (s, tid, t, v, v - 5, v + 9, loss, loss, 1, 10, 10 - loss // 10)
        q = 'INSERT OR IGNORE INTO %s(sid,tid,ts,avg,min,max,loss,lossmax,jit,sent,recv) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
        for tb, step, keep in (('nq_m', 60, 2 * DAY + 20 * H), ('nq_5m', 300, 7 * DAY + 20 * H), ('nq_h', H, 31 * DAY)):
            put(q % tb, (row(t, 100 + hour(t), 10 if hour(t) == 21 else 0) for t in range(now // step * step - keep, now // step * step - 300, step)))
        put(q % 'nq_d', (row(t, 100 + mday(t), 0) for t in range(D0 - 89 * DAY, D0, DAY)))
# 网页监控：近两天每分钟一条，更早的每 10 分钟一条；每隔 9 天在零点前后故障 40 分钟
bad = lambda t: ((t + CN + 20 * 60) // DAY) % 9 == 3 and (t + CN + 20 * 60) % DAY < 40 * 60
for (tid,) in list(db.execute("SELECT id FROM nq_targets WHERE test_type='http'")):
    ts = [*range(D0 - 89 * DAY, now // 60 * 60 - 2 * DAY, 600), *range(now // 60 * 60 - 2 * DAY, now // 60 * 60 - 300, 60)]
    put('INSERT OR IGNORE INTO nq_http(tid,ts,ok,fail,lat_sum,lat_n) VALUES(?,?,?,?,?,?)', ((tid, t, 0 if bad(t) else 1, 1 if bad(t) else 0, 0 if bad(t) else 100 + hour(t), 0 if bad(t) else 1) for t in ts))
# 其余的照着已有的记录复制几份，挪到不同时候：半小时前、昨天零点前后、3 天前、40 天前
AT = [now - 1800, D0 + 600 if now > D0 + 1200 else D0 - 600, D0 - 600, D0 - DAY + 600, D0 - 3 * DAY + 5 * H, D0 - 40 * DAY + 23 * H + 1800]
def copy(tb, cols, ids=('id',), more=None):
    try: rows = db.execute(f'SELECT * FROM {tb} ORDER BY rowid DESC LIMIT 1').fetchall()
    except sqlite3.Error as e: return print(f'  {tb}：{e}')
    n = 0
    for r in rows:
        for t in AT:
            d = dict(r); d.pop('rowid', None)
            for c in ids: d[c] = uuid.uuid4().hex[:16] if isinstance(d[c], str) else None
            for c in cols:
                if d[c]: d[c] = t * 1000 if d[c] > 10**11 else t
            if more: more(d, t)
            db.execute(f"INSERT INTO {tb}({','.join(d)}) VALUES({','.join('?' * len(d))})", list(d.values())); n += 1
    print(f'  {tb} 补了 {n} 条')
copy('audit_logs', ['created_at'])
def deliver(d, t):
    r = db.execute('SELECT * FROM notify_deliveries ORDER BY rowid DESC LIMIT 1').fetchone()
    if r: v = dict(r); v.update(id=uuid.uuid4().hex[:16], event_id=d['id'], created_at=t * (1000 if r['created_at'] > 10**11 else 1), updated_at=t * (1000 if r['updated_at'] > 10**11 else 1)); db.execute(f"INSERT INTO notify_deliveries({','.join(v)}) VALUES({','.join('?' * len(v))})", list(v.values()))
copy('notify_events', ['created_at'], more=deliver)
copy('unlock_reports', ['checked_at'])
copy('mtr_snapshots', ['created_at'])
copy('share_access_logs', ['accessed_at'])
copy('inbound_messages', ['received_at'])
def run(d, t):
    for c in ('data', 'detail'):
        if d[c]:
            v = json.loads(d[c]); v.update(id=d['run_id'], startedAt=t, finishedAt=t + 5, createdAt=t); d[c] = json.dumps(v, ensure_ascii=False)
copy('sched_runs', [], ids=('id', 'run_id'), more=run)
# 归属地查询结果（不用联网）：昨天零点过后查的，24 小时内不会重查的那台除外
for s in SIDS[:1]:
    q = [(D0 - 2 * DAY + 600) * 1000, (D0 + 600 if now > D0 + 1200 else D0 - 600) * 1000]
    info = {'success': True, 'geoStatus': 'resolved', 'cityConfidence': 'normal', 'geoSources': ['ipwho.is'], 'attributions': [], 'country': 'United States', 'countryCode': 'US', 'countryNameZh': '美国', 'continent': 'NA', 'continentCode': 'NA', 'city': 'Chicago', 'region': 'Illinois', 'latitude': 41.8, 'longitude': -87.6,
            'asn': {'asn': 13335, 'name': 'Example', 'route': '1.1.1.1', 'domain': 'example.com', 'type': 'hosting'}, 'asnName': 'Example', 'organization': 'Example', 'timezone': {'name': 'America/Chicago'}, 'languages': [], 'company': {'name': 'Example', 'type': 'hosting'},
            'threat': {'isProxy': False, 'isVpn': False, 'isTor': False, 'isHosting': True, 'isDatacenter': True}, 'divergence': {'hasConflict': False, 'fields': []}, 'evidence': [], 'provider': 'ipwho.is', 'limited': False, 'queriedAt': q[1], 'queriedIP': '1.1.1.1'}
    db.execute('INSERT OR REPLACE INTO nq_kv(k,v) VALUES(?,?)', ('ipinfo.' + s, json.dumps({'data': info, 'history': [{'queriedAt': x, 'riskScore': None, 'confidence': None, 'riskLevel': None} for x in q]}, ensure_ascii=False)))
db.commit(); print('历史数据写好了')
