#!/usr/bin/env bash
# Tempo 远程发布脚本（在 ECS 上以 root 执行）。
#
# 红线：
# - 先备份数据库，再下载/解包；data/ 与 .secrets/ 永不覆盖；
# - 备份用 sqlite3 .backup（WAL 模式下安全），存到 /root/tempo-backups/；
# - 解包后删除 app/static/qa，QA 产物不再随静态服务公开；
# - systemd 单元固定 TEMPO_SEED=0，生产不写入演示账号；
# - 重启后校验 /api/health 版本；失败只打印备份路径与回滚提示，不自动回滚数据库。
set -euo pipefail

REPO_URL="https://github.com/123WDNMD123/ielts-typing-tempo"
APP_DIR="/root/tempo"
BACKUP_DIR="/root/tempo-backups"
SERVICE="tempo"
PORT="8200"
PYTHON="/usr/bin/python3.11"
EXPECTED_VERSION="${EXPECTED_VERSION:-1.1.1}"
STAMP="$(date +%Y%m%d-%H%M%S)"
STAGE="/root/tempo-stage-$STAMP"
TARBALL="/tmp/tempo-main-$STAMP.tar.gz"
DB="$APP_DIR/data/tempo.db"
BACKUP="$BACKUP_DIR/tempo-$STAMP.db"
BACKUP_NOTE="首次部署（无既有数据库），未创建备份"

log() { printf '[deploy] %s\n' "$*"; }

backup_db() {
  if [ ! -f "$DB" ]; then
    log "未发现 $DB，跳过数据库备份"
    return 0
  fi
  mkdir -p "$BACKUP_DIR"
  log "备份数据库（WAL 安全 .backup）→ $BACKUP"
  "$PYTHON" - "$DB" "$BACKUP" <<'PY'
import sqlite3
import sys

src = sqlite3.connect(sys.argv[1])
dst = sqlite3.connect(sys.argv[2])
try:
    src.backup(dst)
    check = dst.execute("PRAGMA integrity_check").fetchone()[0]
finally:
    dst.close()
    src.close()
if check != "ok":
    raise SystemExit("backup integrity_check failed: %r" % (check,))
PY
  BACKUP_NOTE="$BACKUP"
}

cleanup() {
  rm -rf "$STAGE" "$TARBALL"
}
trap cleanup EXIT

log "== 1/6 备份数据库（在任何下载/覆盖之前） =="
backup_db

log "== 2/6 下载并解包到临时目录 =="
mkdir -p "$STAGE"
curl -fsSL --max-time 600 -o "$TARBALL" "$REPO_URL/tar.gz/refs/heads/main"
tar -xzf "$TARBALL" -C "$STAGE" --strip-components=1
[ -f "$STAGE/app/server.py" ] || { echo "[deploy][FAIL] 解包内容缺少 app/server.py" >&2; exit 1; }
rm -rf "$STAGE/app/static/qa"

log "== 3/6 停服并切换代码（data/ 与 .secrets/ 保持原样） =="
systemctl stop "$SERVICE" || true
mkdir -p "$APP_DIR/data"
shopt -s dotglob
for entry in "$STAGE"/*; do
  name="$(basename "$entry")"
  case "$name" in
    data|.secrets)
      log "跳过 $name/（运行期数据，不覆盖）"
      continue
      ;;
    qa)
      mkdir -p "$APP_DIR/qa"
      cp -a "$entry"/. "$APP_DIR/qa/"
      log "合并 qa/（保留服务器本地 axe.min.js 与 shots/）"
      continue
      ;;
  esac
  rm -rf "$APP_DIR/$name"
  cp -a "$entry" "$APP_DIR/$name"
done
shopt -u dotglob
rm -rf "$APP_DIR/app/static/qa"

log "== 4/6 写入 systemd 单元（TEMPO_SEED=0 / Python 3.11 / :$PORT） =="
cat > "/etc/systemd/system/${SERVICE}.service" <<UNIT
[Unit]
Description=Tempo IELTS typing desk
After=network.target

[Service]
WorkingDirectory=$APP_DIR
ExecStart=$PYTHON app/server.py --port $PORT --db $APP_DIR/data/tempo.db
Environment=TEMPO_PBKDF2_ROUNDS=210000
Environment=TEMPO_SEED=0
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1 || true
systemctl restart "$SERVICE"

log "== 5/6 等待服务并校验 health 版本 =="
sleep 2
ACTIVE="$(systemctl is-active "$SERVICE" || true)"
log "systemctl is-active $SERVICE → $ACTIVE"
HEALTH="$(curl -fsS --max-time 10 "http://127.0.0.1:$PORT/api/health" || true)"
printf 'health: %s\n' "${HEALTH:-<empty>}"
VERSION="$(printf '%s' "$HEALTH" | "$PYTHON" -c 'import json,sys; print(json.load(sys.stdin).get("version", ""))' 2>/dev/null || true)"
QA_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/qa/a11y.json" || true)"

if [ "$ACTIVE" != "active" ] || [ "$VERSION" != "$EXPECTED_VERSION" ]; then
  echo "[deploy][FAIL] health 校验失败：期望 version=$EXPECTED_VERSION，实际 '${VERSION:-<empty>}'（服务 ${ACTIVE:-unknown}）" >&2
  echo "[deploy] 数据库备份：$BACKUP_NOTE" >&2
  echo "[deploy] 回滚提示：" >&2
  echo "  1) 代码回滚：重新部署上一个发布包后 systemctl restart $SERVICE" >&2
  echo "  2) 不要用旧备份自动覆盖 data/tempo.db（会丢失备份之后写入的数据）" >&2
  echo "  3) 排查日志：journalctl -u $SERVICE -n 80 --no-pager" >&2
  exit 1
fi

if [ "$QA_CODE" != "404" ]; then
  echo "[deploy][WARN] /qa/a11y.json 返回 $QA_CODE（期望 404），请检查 app/server.py 的 /qa 封锁" >&2
fi

log "== 6/6 发布完成 :$PORT（version=$VERSION） =="
log "数据库备份：$BACKUP_NOTE"
