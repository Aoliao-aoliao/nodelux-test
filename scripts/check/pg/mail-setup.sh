#!/usr/bin/env bash
# 真实邮件服务器：Postfix 收发 + Dovecot 登录认证、存信、IMAP 取信。
#   25    系统默认配置的 Postfix（自带的自签证书、支持 STARTTLS、本机不用登录）
#   587   STARTTLS，必须登录，证书由系统信任的 CA 签发        465  SSL，必须登录，同一张证书
#   2587 / 2465  和上面一样，但用自签证书
#   2525  不支持加密，不用登录      2526  不支持加密，要登录      2527  587 但只支持 LOGIN 登录方式
#   2528  不支持加密，拒绝不合规范的 HELO 名字      2530  灰名单（第一次一律请稍后再试）
#   legacy.test 的信转给 2529 上一个不支持国际化邮件的老服务器（smtp-sink）
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
echo "postfix postfix/main_mailer_type select Internet Site" | debconf-set-selections
echo "postfix postfix/mailname string mail.test" | debconf-set-selections
apt-get update -qq; apt-get install -y -qq postfix dovecot-core dovecot-imapd dovecot-lmtpd ssl-cert postgrey swaks >/dev/null
grep -q mail.test /etc/hosts || echo "127.0.0.1 mail.test strict.test" >> /etc/hosts
T=/etc/mailtest; mkdir -p $T; cd $T
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Mail Test CA" -keyout ca.key -out ca.pem 2>/dev/null
cert(){ openssl req -newkey rsa:2048 -nodes -subj "/CN=$2" -keyout $1.key -out $1.csr 2>/dev/null; openssl x509 -req -in $1.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 30 -extfile <(echo "subjectAltName=DNS:$2") -out $1.pem 2>/dev/null; }
cert good mail.test
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=mail.test" -addext "subjectAltName=DNS:mail.test" -keyout self.key -out self.pem 2>/dev/null
cp ca.pem /usr/local/share/ca-certificates/mailtest.crt; update-ca-certificates >/dev/null
id vmail >/dev/null 2>&1 || useradd -r -u 5000 -d /var/mail/vhosts vmail; mkdir -p /var/mail/vhosts; chown -R vmail:vmail /var/mail/vhosts
for u in alice bob carol dave erin; do echo "$u@mail.test:{PLAIN}pw-$u-9:::::"; done > /etc/dovecot/users
echo 'zhpw@mail.test:{PLAIN}密码-9:::::' >> /etc/dovecot/users
DV=$(dovecot --version | grep -oE '^[0-9]+\.[0-9]+\.[0-9]+')
if [[ $DV == 2.3.* ]]; then
  cat > /etc/dovecot/dovecot.conf <<'C'
protocols = imap lmtp
ssl = no
mail_location = maildir:/var/mail/vhosts/%d/%n
auth_mechanisms = plain login
disable_plaintext_auth = no
auth_username_format = %Lu
passdb {
  driver = passwd-file
  args = scheme=PLAIN username_format=%u /etc/dovecot/users
}
userdb {
  driver = static
  args = uid=vmail gid=vmail home=/var/mail/vhosts/%d/%n
}
C
else # 2.4 起配置写法换了，开头要写明版本
  cat > /etc/dovecot/dovecot.conf <<C
dovecot_config_version = $DV
dovecot_storage_version = $DV
protocols = imap lmtp
ssl = no
mail_driver = maildir
mail_path = /var/mail/vhosts/%{user|domain}/%{user|username}
auth_mechanisms = plain login
auth_allow_cleartext = yes
auth_username_format = %{user|lower}
passdb passwd-file {
  passwd_file_path = /etc/dovecot/users
}
userdb static {
  fields {
    uid = vmail
    gid = vmail
    home = /var/mail/vhosts/%{user|domain}/%{user|username}
  }
}
C
fi
cat >> /etc/dovecot/dovecot.conf <<'C'
service lmtp {
  unix_listener /var/spool/postfix/private/dovecot-lmtp {
    mode = 0600
    user = postfix
    group = postfix
  }
}
service auth {
  unix_listener /var/spool/postfix/private/auth {
    mode = 0660
    user = postfix
    group = postfix
  }
}
C
cat > /etc/postfix/vmail <<'C'
alice@mail.test ok
bob@mail.test ok
carol@mail.test ok
dave@mail.test ok
erin@mail.test ok
C
printf 'legacy.test smtp:[127.0.0.1]:2529\n' > /etc/postfix/transport
postconf -e "virtual_mailbox_domains = mail.test" "virtual_mailbox_maps = texthash:/etc/postfix/vmail" "virtual_transport = lmtp:unix:private/dovecot-lmtp" "mydestination = localhost" \
  "smtpd_sasl_type = dovecot" "smtpd_sasl_path = private/auth" "transport_maps = texthash:/etc/postfix/transport" "maillog_file = /var/log/postfix-test.log" \
  "grey_restrictions = check_policy_service inet:127.0.0.1:10023, permit_mynetworks, reject_unauth_destination"
A="  -o smtpd_sasl_auth_enable=yes
  -o smtpd_client_restrictions=permit_sasl_authenticated,reject"
G="  -o smtpd_tls_cert_file=$T/good.pem
  -o smtpd_tls_key_file=$T/good.key"
S="  -o smtpd_tls_cert_file=$T/self.pem
  -o smtpd_tls_key_file=$T/self.key"
cat >> /etc/postfix/master.cf <<C
587 inet n - n - - smtpd
  -o smtpd_tls_security_level=encrypt
$A
$G
465 inet n - n - - smtpd
  -o smtpd_tls_wrappermode=yes
$A
$G
2587 inet n - n - - smtpd
  -o smtpd_tls_security_level=encrypt
$A
$S
2465 inet n - n - - smtpd
  -o smtpd_tls_wrappermode=yes
$A
$S
2525 inet n - n - - smtpd
  -o smtpd_tls_security_level=none
2526 inet n - n - - smtpd
  -o smtpd_tls_security_level=none
$A
2527 inet n - n - - smtpd
  -o smtpd_tls_security_level=encrypt
  -o smtpd_sasl_mechanism_filter=login
$A
$G
2528 inet n - n - - smtpd
  -o smtpd_tls_security_level=none
  -o smtpd_helo_required=yes
  -o smtpd_helo_restrictions=reject_invalid_helo_hostname,reject_non_fqdn_helo_hostname
  -o smtpd_relay_restrictions=reject_unauth_destination
2530 inet n - n - - smtpd
  -o smtpd_tls_security_level=none
  -o smtpd_recipient_restrictions=\$grey_restrictions
  -o smtpd_relay_restrictions=reject_unauth_destination
C
chmod 640 $T/*.key; chgrp postfix $T/*.key
postconf -M >/dev/null
systemctl restart dovecot || { doveconf -n; journalctl -u dovecot --no-pager | tail -20; exit 1; }
systemctl restart postfix || true; postfix status 2>/dev/null || postfix start
printf 'POSTGREY_OPTS="--inet=127.0.0.1:10023 --delay=4 --auto-whitelist-clients=0 --whitelist-clients=/dev/null"\n' > /etc/default/postgrey; systemctl restart postgrey
mkdir -p /tmp/sink; chmod 777 /tmp/sink; (cd /tmp/sink && nohup /usr/sbin/smtp-sink -u nobody -d "/tmp/sink/m." 127.0.0.1:2529 100 >/tmp/sink.log 2>&1 &)
for p in 25 587 465 2525 2526 2527 2528 2529 2530 2587 2465 143; do for i in $(seq 1 20); do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && break; sleep .5; done; (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && echo "端口 $p 好了" || echo "端口 $p 没起来"; done
postconf mail_version; dovecot --version
