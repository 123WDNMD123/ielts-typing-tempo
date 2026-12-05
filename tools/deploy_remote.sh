set -eu
mkdir -p /root/tempo
cd /root/tempo
curl -sSL --max-time 120 -o /tmp/tempo-main.tar.gz https://codeload.github.com/123WDNMD123/ielts-typing-tempo/tar.gz/refs/heads/main
tar -xzf /tmp/tempo-main.tar.gz -C /root/tempo --strip-components=1
mkdir -p /root/tempo/data
cat >/etc/systemd/system/tempo.service <<'UNIT'
[Unit]
Description=Tempo IELTS typing desk
After=network.target
[Service]
WorkingDirectory=/root/tempo
ExecStart=/usr/bin/python3.11 app/server.py --port 8200 --db /root/tempo/data/tempo.db
Environment=TEMPO_PBKDF2_ROUNDS=210000
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable tempo >/dev/null 2>&1 || true
systemctl restart tempo
sleep 1.8
systemctl is-active tempo
curl -s -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:8200/api/health
curl -s http://127.0.0.1:8200/api/health
echo
ls -la /root/tempo | head
