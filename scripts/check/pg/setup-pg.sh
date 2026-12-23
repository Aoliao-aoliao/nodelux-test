#!/usr/bin/env bash
# 在测试机上装指定版本的 PostgreSQL（5432 端口），建一个只能建库、不是超级用户的账号 nlxtest。
# 排序规则默认 en_US.UTF-8（官方镜像也是这个）：和 SQLite 按字节排序不一样，才能测出排序、比较上的差别。
# 用法：setup-pg.sh <版本> [排序规则] [编码]
set -euo pipefail
V=${1:?版本}; LOC=${2:-en_US.UTF-8}; ENC=${3:-UTF8}
export DEBIAN_FRONTEND=noninteractive
systemctl stop postgresql 2>/dev/null || true
command -v pg_lsclusters >/dev/null || { apt-get update -qq; apt-get install -y -qq postgresql-common >/dev/null; }
pg_lsclusters -h | while read -r v n _; do pg_dropcluster --stop "$v" "$n" || true; done
if [ ! -x /usr/lib/postgresql/$V/bin/postgres ]; then
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null 2>&1
  apt-get install -y -qq postgresql-$V >/dev/null
  pg_lsclusters -h | while read -r v n _; do pg_dropcluster --stop "$v" "$n" || true; done
fi
case $LOC in *_*.UTF-8) locale -a | grep -qi "^${LOC%.*}.utf-\?8$" || locale-gen "$LOC" >/dev/null;; esac
pg_createcluster --locale "$LOC" -e "$ENC" -p 5432 "$V" main >/dev/null
cat >> /etc/postgresql/$V/main/postgresql.conf <<CONF
max_connections = 300
log_line_prefix = '%m %d '
log_min_error_statement = error
fsync = off
CONF
systemctl daemon-reload; systemctl enable -q postgresql; systemctl start postgresql@$V-main; systemctl start postgresql
for i in $(seq 1 30); do pg_isready -q && break; sleep 1; done
su postgres -c "psql -qc \"CREATE ROLE nlxtest LOGIN CREATEDB PASSWORD 'nlxtest-pw'\""
su postgres -c "psql -tAc \"SELECT version()\" -c \"SHOW lc_collate\" -c \"SHOW server_encoding\"" 2>/dev/null || su postgres -c "psql -tAc \"SELECT version()\" -c \"SELECT datcollate, pg_encoding_to_char(encoding) FROM pg_database WHERE datname='postgres'\""
