#!/usr/bin/env python3
"""QA 运行环境隔离与凭据约定（浏览器 QA 脚本共用）。

红线：
- BASE 默认指向隔离实例 http://127.0.0.1:8202；
- BASE 指向 8200 或非本机地址时拒绝运行，除非显式设置 TEMPO_ALLOW_PROD=1；
- 账号与口令只从环境变量读取，仓库、文档与日志都不保存明文口令；
- 截图默认写入 qa/shots/（已 gitignore），不再写进 app/static/qa。
"""
import os
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_BASE = "http://127.0.0.1:8202"
DEFAULT_SHOTS = Path(__file__).resolve().parent / "shots"
_ROLE_USERS = {"student": "student01", "teacher": "teacher01", "admin": "admin01"}


def base_url():
    """返回 BASE，并在启动时执行生产/非本机隔离检查。"""
    base = os.environ.get("BASE", DEFAULT_BASE)
    _check_isolation(base)
    return base


def shots_dir():
    path = Path(os.environ.get("SHOTS", str(DEFAULT_SHOTS)))
    path.mkdir(parents=True, exist_ok=True)
    return path


def credentials(role="student"):
    """读取 QA 账号与口令；缺口令时明确退出并提示设置环境变量。"""
    prefix = "TEMPO_QA_" if role == "student" else "TEMPO_QA_%s_" % role.upper()
    user = os.environ.get(prefix + "USER", _ROLE_USERS[role])
    password = os.environ.get(prefix + "PASSWORD") or os.environ.get("TEMPO_QA_PASSWORD")
    if not password:
        env_name = "TEMPO_QA_PASSWORD" if role == "student" else "TEMPO_QA_%s_PASSWORD" % role.upper()
        raise SystemExit(
            "缺少 QA 口令：请设置 %s（或 TEMPO_QA_PASSWORD）后重试；"
            "不要把口令写进代码、文档或提交。" % env_name)
    return user, password


def _check_isolation(base):
    if os.environ.get("TEMPO_ALLOW_PROD") == "1":
        return
    parsed = urlparse(base)
    host = parsed.hostname or ""
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    local = host in ("127.0.0.1", "localhost", "::1") or host.startswith("127.")
    if not local or port == 8200:
        raise SystemExit(
            "QA 安全闸已拒绝运行：BASE=%s 指向生产端口或非本机地址。"
            "请使用隔离实例（默认 http://127.0.0.1:8202）；"
            "确需检查生产请显式设置 TEMPO_ALLOW_PROD=1"
            "（脚本可能写入会话/偏好，成绩类套件不要对生产运行）。" % base)
