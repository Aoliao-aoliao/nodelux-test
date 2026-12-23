#!/usr/bin/env bash
# 跑一项和真实软件对接的测试：real.sh compare|outage|pgconn|mail|webdav|proxy|docker <PostgreSQL 版本> [参数]
set -u
K=$1; V=${2:-16}; A=${3:-}
cd "$(dirname "$0")/../../.."; H=scripts/check/pg; export PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
case $K in
  compare) bash $H/setup-pg.sh "$V" && python3 $H/compare.py ;;
  outage)  bash $H/setup-pg.sh "$V" && apt-get install -y -qq python3-websocket >/dev/null && bash $H/sshd.sh && python3 $H/outage.py "$V" "$A" ;;
  pgconn)  bash $H/setup-pg.sh "$V" && python3 $H/pgconn.py "$V" ;;
  mail)    bash $H/mail-setup.sh && python3 $H/mail.py; R=$?; tail -60 /var/log/postfix-test.log > /tmp/postfix.log; exit $R ;;
  webdav)  bash $H/webdav-setup.sh && python3 $H/webdav.py "$A" ;;
  proxy)   bash $H/proxy-setup.sh && ip netns exec cli python3 $H/proxy.py "$A" ;;
  docker)  python3 $H/docker.py "$A" ;;
  *) echo "不认识：$K"; exit 2 ;;
esac
