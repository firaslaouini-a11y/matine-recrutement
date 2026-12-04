#!/usr/bin/env bash
# Installation de la plateforme sur une machine Ubuntu 22.04 / 24.04 (ex. Oracle Cloud Always Free).
# Usage (en root, depuis le dossier de l'application copié dans /opt/recrutement) :
#   sudo bash /opt/recrutement/deploy/setup.sh recrutement.exemple.com
# Ce que fait le script : Node.js 24, Caddy (HTTPS automatique Let's Encrypt), service systemd,
# pare-feu (ports 80/443 seulement), sauvegarde quotidienne de la base et des fichiers (14 jours gardés).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

DOMAIN="${1:-}"
APP=/opt/recrutement
[ -n "$DOMAIN" ] || { echo "Usage : sudo bash $APP/deploy/setup.sh <nom-de-domaine>"; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Lancez ce script avec sudo."; exit 1; }
[ -f "$APP/server.js" ] || { echo "Copiez d'abord l'application dans $APP (voir DEPLOY.md)."; exit 1; }
[ -f "$APP/.env" ] || { echo "Fichier $APP/.env manquant (partez de .env.example)."; exit 1; }

echo "== Paquets système"
apt-get update -y
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

echo "== Node.js 24"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node --version

echo "== Caddy"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "== Nom de la page (le « · » peut être abîmé par tar sous Windows)"
PAGE="$APP/Matine Consulting · Recrutement IA.html"
shopt -s nullglob
for f in "$APP"/Matine\ Consulting*Recrutement\ IA.html; do
  case "$f" in *original*) continue ;; esac
  [ "$f" = "$PAGE" ] || mv -f "$f" "$PAGE"
done
shopt -u nullglob
[ -f "$PAGE" ] || { echo "Page de l'application introuvable dans $APP"; exit 1; }

echo "== Utilisateur et dépendances"
id matine >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin matine
cd "$APP"
npm ci --omit=dev
mkdir -p "$APP/data"
chown -R matine:matine "$APP"
chmod 600 "$APP/.env"

echo "== Réglages de production dans .env"
setenv() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
setenv COOKIE_SECURE true
setenv TRUST_PROXY true
setenv HOST 127.0.0.1
setenv PORT 3000
if ! grep -q "^ADMIN_PASSWORD=.\{16,\}" .env; then
  echo "!! Mettez dans $APP/.env un mot de passe recruteur NOUVEAU (différent de celui du PC) d'au moins 16 caractères, puis relancez ce script."; exit 1
fi

echo "== Service systemd"
cat > /etc/systemd/system/recrutement.service <<EOF
[Unit]
Description=Matine Consulting - Recrutement IA
After=network-online.target
Wants=network-online.target

[Service]
User=matine
WorkingDirectory=$APP
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$APP/data
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now recrutement
systemctl restart recrutement

echo "== Caddy (HTTPS)"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
  encode gzip
  reverse_proxy 127.0.0.1:3000
  header {
    Strict-Transport-Security "max-age=31536000"
    X-Content-Type-Options nosniff
    Referrer-Policy strict-origin-when-cross-origin
    Permissions-Policy "camera=(self), microphone=(self), geolocation=()"
  }
}
EOF
systemctl reload caddy || systemctl restart caddy

echo "== Pare-feu (les images Oracle bloquent 80/443 par défaut)"
for p in 80 443; do
  iptables -C INPUT -p tcp --dport $p -m state --state NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport $p -m state --state NEW -j ACCEPT
done
netfilter-persistent save

echo "== Sauvegarde quotidienne (02:30, 14 jours gardés, dans /var/backups/recrutement)"
install -d -m 700 /var/backups/recrutement
cat > /usr/local/bin/recrutement-backup <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
D=/var/backups/recrutement; T=$(date +%F); APP=/opt/recrutement
rm -f "$D/base-$T.sqlite"
node "$APP/deploy/snapshot.cjs" "$APP/data/recrutement.sqlite" "$D/base-$T.sqlite"
tar -czf "$D/fichiers-$T.tar.gz" -C "$APP/data" uploads 2>/dev/null || true
find "$D" -type f -mtime +14 -delete
EOF
chmod 700 /usr/local/bin/recrutement-backup
echo "30 2 * * * root /usr/local/bin/recrutement-backup" > /etc/cron.d/recrutement-backup

sleep 2
echo
systemctl --no-pager --lines=3 status recrutement || true
echo
echo "Terminé. Ouvrez https://$DOMAIN (le certificat HTTPS peut prendre une minute)."
echo "Espace recruteur : https://$DOMAIN/#admin"
