#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if ! id sector64-deploy >/dev/null 2>&1; then
    useradd --system --user-group --home-dir /var/lib/sector64-deploy --shell /usr/sbin/nologin sector64-deploy
fi
install -d -o sector64-deploy -g sector64-deploy -m 755 /srv/sector64 /srv/sector64/releases
install -d -m 755 /usr/local/lib/sector64 /var/www/sector64-acme
install -m 755 pull-release receive-release /usr/local/lib/sector64/
install -m 644 sector64-release.service sector64-release.timer /etc/systemd/system/
if [[ -x /opt/sector64-node/bin/node ]]; then
    if ! id sector64-api >/dev/null 2>&1; then
        useradd --system --user-group --home-dir /var/lib/sector64 --shell /usr/sbin/nologin sector64-api
    fi
    install -m 644 sector64-api.service sector64-activate.path sector64-activate.service \
        sector64-backup.service sector64-backup.timer /etc/systemd/system/
    if [[ ! -e /srv/sector64/release.changed ]]; then
        install -o sector64-deploy -g sector64-deploy -m 644 /dev/null /srv/sector64/release.changed
    fi
fi
if [[ ! -e /etc/nginx/sites-available/sector64 ]]; then
    install -m 644 nginx-site /etc/nginx/sites-available/sector64
fi
ln -sfn /etc/nginx/sites-available/sector64 /etc/nginx/sites-enabled/sector64
nginx -t
systemctl reload nginx
systemctl daemon-reload
systemctl enable --now sector64-release.timer
if [[ -x /opt/sector64-node/bin/node ]]; then
    systemctl enable --now sector64-api.service sector64-activate.path sector64-backup.timer
fi
