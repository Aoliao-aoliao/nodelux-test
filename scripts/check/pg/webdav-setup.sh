#!/usr/bin/env bash
# 真实 WebDAV 服务器（账号都是 dav，密码见 PASS）：
#   8105 OpenList    8101 Apache mod_dav    8102 nginx dav（放开大小限制）    8112 nginx dav（默认 1 MB 限制）    8103 rclone serve webdav
#   8104 Nextcloud（官方 Docker 镜像，http）    8143 自签证书的 https（nginx）    8180 http 跳 https（nginx）
#   每个目录都在 /srv/dav/<名字>；/srv/dav/<名字>-small 是只有几 MB 的小盘，测空间不够
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
PASS=${PASS:-'dav pass-密码1'}
systemctl stop nginx apache2 2>/dev/null || true
apt-get update -qq; apt-get install -y -qq apache2 apache2-utils nginx rclone ssl-cert >/dev/null
systemctl stop nginx apache2
mkdir -p /srv/dav; cd /srv/dav
for n in apache nginx rclone; do mkdir -p $n $n-small; mountpoint -q $n-small || mount -t tmpfs -o size=3m tmpfs $n-small; done
echo 'Listen 8101' > /etc/apache2/ports.conf
a2enmod -q dav dav_fs auth_basic authn_file ssl >/dev/null; a2dissite -q 000-default >/dev/null || true
htpasswd -bcB /etc/apache2/dav.pw dav "$PASS" 2>/dev/null; cp /etc/apache2/dav.pw /etc/nginx/dav.pw; printf 'dav:%s\n' "$(openssl passwd -apr1 "$PASS")" > /etc/nginx/dav.pw
mkdir -p /var/lib/apache2/davlock; chown www-data /var/lib/apache2/davlock
cat > /etc/apache2/sites-available/dav.conf <<'C'
DavLockDB /var/lib/apache2/davlock/db
<VirtualHost *:8101>
  DocumentRoot /srv/dav/apache
  Alias /small /srv/dav/apache-small
  <Directory /srv/dav>
    Dav On
    AuthType Basic
    AuthName dav
    AuthUserFile /etc/apache2/dav.pw
    Require valid-user
  </Directory>
</VirtualHost>
C
a2ensite -q dav >/dev/null
rm -f /etc/nginx/sites-enabled/default
cat > /etc/nginx/conf.d/dav.conf <<'C'
server { listen 8102; client_max_body_size 0; include /etc/nginx/dav.inc; }
server { listen 8112; include /etc/nginx/dav.inc; }
server { listen 8143 ssl; ssl_certificate /etc/ssl/certs/ssl-cert-snakeoil.pem; ssl_certificate_key /etc/ssl/private/ssl-cert-snakeoil.key; client_max_body_size 0; include /etc/nginx/dav.inc; }
server { listen 8180; return 301 https://$host:8143$request_uri; }
C
cat > /etc/nginx/dav.inc <<'C'
location / {
  root /srv/dav/nginx;
  dav_methods PUT DELETE MKCOL COPY MOVE;
  dav_access user:rw group:rw all:r;
  auth_basic dav; auth_basic_user_file /etc/nginx/dav.pw;
}
location /small/ {
  alias /srv/dav/nginx-small/;
  client_body_temp_path /srv/dav/nginx-small/tmp;
  dav_methods PUT DELETE MKCOL COPY MOVE;
  auth_basic dav; auth_basic_user_file /etc/nginx/dav.pw;
}
C
chown -R www-data:www-data /srv/dav/apache /srv/dav/nginx /srv/dav/apache-small /srv/dav/nginx-small
systemctl restart apache2; systemctl restart nginx
V=$(curl -fsSL https://downloads.rclone.org/version.txt 2>/dev/null | awk '{print $2}' || true)
if [ -n "${V:-}" ]; then curl -fsSL -o /tmp/rclone.deb "https://downloads.rclone.org/$V/rclone-$V-linux-amd64.deb" && dpkg -i /tmp/rclone.deb >/dev/null; fi
rclone version | head -1
cat > /usr/local/bin/rclone-dav <<C
#!/bin/sh
exec rclone serve webdav /srv/dav/\${1:-rclone} --addr :\${2:-8103} --user dav --pass '$PASS' --log-file /tmp/rclone-\${2:-8103}.log -v
C
chmod +x /usr/local/bin/rclone-dav
systemd-run -q --unit rclone-dav /usr/local/bin/rclone-dav rclone 8103; systemd-run -q --unit rclone-small /usr/local/bin/rclone-dav rclone-small 8113
if command -v docker >/dev/null; then
  docker rm -f nc >/dev/null 2>&1 || true
  docker run -d --name nc -p 8104:80 -e SQLITE_DATABASE=nc -e NEXTCLOUD_ADMIN_USER=dav -e NEXTCLOUD_ADMIN_PASSWORD="$PASS" -e NEXTCLOUD_TRUSTED_DOMAINS="127.0.0.1 localhost" nextcloud:apache >/dev/null
  for i in $(seq 1 150); do curl -s http://127.0.0.1:8104/status.php | grep -q '"installed":true' && break; sleep 2; done
  curl -s http://127.0.0.1:8104/status.php; echo
  docker exec -u www-data -e OC_PASS="$PASS" nc php occ user:add --password-from-env dav2 >/dev/null
  docker exec -u www-data nc php occ user:list
fi
# 8105 OpenList（网盘聚合，WebDAV 在 /dav 下面，根地址是网页）
if command -v docker >/dev/null; then
  docker rm -f ol >/dev/null 2>&1 || true
  docker run -d --name ol --user 0:0 -p 8105:5244 -e OPENLIST_ADMIN_PASSWORD="$PASS" openlistteam/openlist:latest >/dev/null
  for i in $(seq 1 60); do curl -s http://127.0.0.1:8105/ping | grep -q pong && break; sleep 1; done
  docker exec ol mkdir -p /opt/openlist/data/files || docker logs ol 2>&1 | tail -20
  TK=$(jq -n --arg p "$PASS" '{username:"admin",password:$p}' | curl -s -H 'Content-Type: application/json' -d @- http://127.0.0.1:8105/api/auth/login | jq -r .data.token)
  jq -n '{mount_path:"/local",driver:"Local",webdav_policy:"native_proxy",order_by:"name",order_direction:"asc",addition:({root_folder_path:"/opt/openlist/data/files",show_hidden:true,mkdir_perm:"777",recycle_bin_path:"delete permanently"}|tostring)}' | curl -s -H "Authorization: $TK" -H 'Content-Type: application/json' -d @- http://127.0.0.1:8105/api/admin/storage/create; echo
  # 管理员默认只能读，要打开「WebDAV 管理」权限才能写
  curl -s -H "Authorization: $TK" 'http://127.0.0.1:8105/api/admin/user/get?id=1' | jq -c '.data | .permission = 65535 | .password = ""' | curl -s -H "Authorization: $TK" -H 'Content-Type: application/json' -d @- http://127.0.0.1:8105/api/admin/user/update; echo
fi
apache2 -v | head -1; nginx -v
for u in 8101 8102 8103; do curl -s -o /dev/null -w "$u %{http_code}\n" -u "dav:$PASS" -T /etc/hostname http://127.0.0.1:$u/t.txt; curl -s -o /dev/null -X DELETE -u "dav:$PASS" http://127.0.0.1:$u/t.txt; done
