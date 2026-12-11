#!/usr/bin/env python3
"""Tempo · IELTS typing desk — zero-dependency HTTP server.

Python standard library only (http.server + sqlite3).  Run:

    python3 app/server.py --port 8200

The server owns the API, the SQLite file and the static client.  No build step,
no CDN, no third-party runtime.
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import mimetypes
import os
import re
import secrets
import sys
import threading
import time
import traceback
from collections import deque
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import core  # noqa: E402

VERSION = "1.1.1"
COOKIE = "tempo_session"
BODY_LIMIT = 256 * 1024
# Query/path integers are parsed strictly: any value longer than 18 digits is
# treated as invalid instead of being fed to int()/SQLite (which raises).
QUERY_INT_RE = re.compile(r"[+-]?\d{1,18}")
STATIC_MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Content-Security-Policy": (
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; "
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    ),
}


class RateLimiter:
    def __init__(self):
        self.lock = threading.Lock()
        self.hits = {}

    def hit(self, key, limit, window):
        """Return 0 when allowed, otherwise seconds until the window frees a slot."""
        now = time.time()
        with self.lock:
            q = self.hits.setdefault(key, deque())
            while q and q[0] < now - window:
                q.popleft()
            if len(q) >= limit:
                return max(1, int(q[0] + window - now) + 1)
            q.append(now)
            if len(self.hits) > 5000:
                for k in [k for k, v in self.hits.items() if not v or v[-1] < now - 3600]:
                    self.hits.pop(k, None)
            return 0


LIMITER = RateLimiter()


class ApiError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class App:
    def __init__(self, db_path, static_dir, seed=True):
        self.db_path = str(db_path)
        self.static_dir = Path(static_dir)
        con = core.connect(self.db_path)
        core.init_db(con)
        if seed:
            created = core.seed(con)
            if created:
                print(f"[tempo] seeded demo accounts: {', '.join(created)}", flush=True)
        con.close()
        self.content_path = self.static_dir / "data" / "content.json"
        self.content_cache = b"{}"
        self.content_etag = '"empty"'
        if self.content_path.exists():
            raw = self.content_path.read_bytes()
            self.content_cache = raw
            self.content_etag = '"' + hashlib.sha256(raw).hexdigest()[:20] + '"'

    def connect(self):
        return core.connect(self.db_path)


class Handler(BaseHTTPRequestHandler):
    server_version = "Tempo/" + VERSION
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 20

    # ------------------------------------------------------------ plumbing
    def log_message(self, fmt, *args):
        if os.environ.get("TEMPO_QUIET") == "1":
            return
        sys.stderr.write("[%s] %s %s\n" % (time.strftime("%H:%M:%S"), self.address_string(), fmt % args))

    def parse(self):
        parsed = urlparse(self.path)
        self.path_only = parsed.path
        self.query = parse_qs(parsed.query, keep_blank_values=True)
        return parsed

    def client_ip(self):
        return self.client_address[0] if self.client_address else "-"

    # ------------------------------------------------------------ parameters
    def query_int(self, name, default):
        """Parse an integer query parameter; malformed input is a 400, not a 500."""
        if name not in self.query:
            return default
        raw = str((self.query.get(name) or [""])[0]).strip()
        if not QUERY_INT_RE.fullmatch(raw):
            raise ApiError(400, "bad_query", f"{name} 参数不正确")
        return int(raw)

    def query_limit(self, name, default, minimum, maximum):
        """Integer query parameter clamped into [minimum, maximum]."""
        return max(minimum, min(self.query_int(name, default), maximum))

    def query_user_id(self):
        if "user_id" not in self.query:
            return 0
        value = self.query_int("user_id", 0)
        if value < 1:
            raise ApiError(400, "bad_query", "user_id 参数不正确")
        return value

    @staticmethod
    def path_id(raw):
        text = (raw or "").strip()
        if not QUERY_INT_RE.fullmatch(text):
            raise ApiError(400, "bad_id", "账号 ID 不正确")
        value = int(text)
        if value < 1:
            raise ApiError(400, "bad_id", "账号 ID 不正确")
        return value

    def if_none_match(self, etag):
        header = self.headers.get("If-None-Match") or ""
        for candidate in header.split(","):
            if candidate.strip() in ("*", etag):
                return True
        return False

    def send_not_modified(self, etag, cache_control):
        self.send_response(304)
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()

    def send_json(self, status, payload, extra_headers=None, cookie=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fail(self, status, code, message):
        extra = None
        if 400 <= status < 500:
            # A rejected request may still carry an unread body; close the
            # connection so those bytes can never be parsed as a new request.
            self.close_connection = True
            extra = {"Connection": "close"}
        self.send_json(status, {"error": code, "message": message}, extra_headers=extra)

    def body_length(self):
        """Declared Content-Length as a non-negative integer."""
        raw = self.headers.get("Content-Length")
        try:
            length = int(raw or 0)
        except (TypeError, ValueError):
            raise ApiError(400, "bad_length", "请求长度不正确")
        if length < 0:
            raise ApiError(400, "bad_length", "请求长度不正确")
        return length

    def read_body(self):
        """Consume the request body before validating Content-Type or JSON.

        Reading the body first keeps keep-alive framing intact: a request that
        is rejected for its Content-Type still has its bytes consumed, so they
        cannot be mistaken for the start of the next request.  Bodies above
        BODY_LIMIT are never buffered; fail() closes the connection for the 413.
        """
        length = self.body_length()
        if length > BODY_LIMIT:
            raise ApiError(413, "too_large", "请求体过大")
        if length == 0:
            return b""
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise ApiError(400, "bad_length", "请求长度不正确")
        return raw

    def drain_body(self):
        """Discard any request body for endpoints that do not read JSON."""
        self.read_body()

    def read_json(self):
        raw = self.read_body()
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            raise ApiError(415, "content_type", "请求需要 application/json")
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "bad_json", "请求 JSON 无法解析")
        if not isinstance(data, dict):
            raise ApiError(400, "bad_json", "请求 JSON 需要是对象")
        return data

    def session_token(self):
        cookie_header = self.headers.get("Cookie")
        if cookie_header:
            jar = cookies.SimpleCookie()
            try:
                jar.load(cookie_header)
            except cookies.CookieError:
                jar = {}
            if COOKIE in jar:
                return jar[COOKIE].value
        auth = self.headers.get("Authorization") or ""
        if auth.startswith("Bearer "):
            return auth[7:].strip()
        return None

    def current_user(self, con):
        token = self.session_token()
        row = core.resolve_session(con, token)
        return row

    def require_user(self, con):
        user = self.current_user(con)
        if not user:
            raise ApiError(401, "login_required", "请先登录")
        return user

    def require_role(self, con, *roles):
        user = self.require_user(con)
        if user["role"] not in roles:
            raise ApiError(403, "forbidden", "没有访问权限")
        return user

    def same_origin(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True
        host = self.headers.get("Host") or ""
        try:
            from urllib.parse import urlparse as _u
            return _u(origin).netloc == host
        except Exception:
            return False

    def cookie_header(self, token, max_age):
        parts = [f"{COOKIE}={token}", "Path=/", "HttpOnly", "SameSite=Lax", f"Max-Age={max_age}"]
        if self.headers.get("X-Forwarded-Proto") == "https":
            parts.append("Secure")
        return "; ".join(parts)

    def rate_limit(self, key, limit, window):
        wait = LIMITER.hit(key, limit, window)
        if wait:
            raise ApiError(429, "rate_limited", f"操作太频繁，请 {wait} 秒后再试")

    # ------------------------------------------------------------ routing
    def do_GET(self):
        self.handle_any("GET")

    def do_HEAD(self):
        self.handle_any("HEAD")

    def do_POST(self):
        self.handle_any("POST")

    def do_PUT(self):
        self.handle_any("PUT")

    def do_PATCH(self):
        self.handle_any("PATCH")

    def do_DELETE(self):
        self.handle_any("DELETE")

    def handle_any(self, method):
        self.started = time.time()
        try:
            parsed = self.parse()
            if parsed.path.startswith("/api/"):
                if method in ("POST", "PUT", "PATCH", "DELETE") and not self.same_origin():
                    raise ApiError(403, "origin", "跨站请求已被拒绝")
                self.route_api(method, parsed.path)
            elif method in ("GET", "HEAD"):
                self.serve_static(parsed.path)
            else:
                self.fail(405, "method", "方法不允许")
        except ApiError as exc:
            self.fail(exc.status, exc.code, exc.message)
        except core.ValidationError as exc:
            status = 404 if exc.code == "not_found" else 409 if exc.code == "username_taken" else 400
            self.fail(status, exc.code, exc.message)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            try:
                self.fail(500, "server_error", "服务器开小差了，请稍后重试")
            except Exception:
                pass

    # ------------------------------------------------------------ api
    def route_api(self, method, path):
        app = self.server.app
        con = app.connect()
        try:
            user = self.current_user(con)
            if method == "GET":
                return self.api_get(con, user, path)
            if method == "POST":
                if path not in ("/api/auth/login", "/api/auth/register") and not self.same_origin():
                    raise ApiError(403, "origin", "跨站请求已被拒绝")
                return self.api_post(con, user, path)
            if method == "PUT":
                return self.api_put(con, user, path)
            if method == "PATCH":
                return self.api_patch(con, user, path)
            if method == "DELETE":
                return self.api_delete(con, user, path)
            raise ApiError(405, "method", "方法不允许")
        finally:
            con.close()

    def api_get(self, con, user, path):
        app = self.server.app
        if path == "/api/health":
            return self.send_json(200, {"ok": True, "version": VERSION, "time": core.now_ts()})
        if path == "/api/content":
            etag = app.content_etag
            if self.if_none_match(etag):
                return self.send_not_modified(etag, "public, max-age=300")
            return self.send_bytes(200, app.content_cache, "application/json; charset=utf-8",
                                   extra={"ETag": etag, "Cache-Control": "public, max-age=300"})
        if path == "/api/auth/me":
            if not user:
                return self.send_json(200, {"user": None, "prefs": core.DEFAULT_PREFS})
            return self.send_json(200, {"user": core.public_user(user), "prefs": core.get_prefs(con, user["id"])})
        if not user:
            raise ApiError(401, "login_required", "请先登录")
        uid = user["id"]
        if path == "/api/records":
            limit = self.query_limit("limit", 60, 1, 200)
            return self.send_json(200, {"records": core.list_records(con, uid, limit),
                                        "best": core.previous_best(con, uid)})
        if path == "/api/summary":
            return self.send_json(200, core.summary(con, uid))
        if path == "/api/streak":
            return self.send_json(200, core.streak_stats(con, uid))
        if path == "/api/favs":
            source = self.query.get("source", ["all"])[0]
            q = self.query.get("q", [""])[0].strip()
            return self.send_json(200, {"favorites": core.list_favorites(con, uid, source, q),
                                        "state": core.review_state(con, uid)})
        if path == "/api/srs/state":
            return self.send_json(200, core.review_state(con, uid))
        if path == "/api/srs/due":
            limit = self.query_limit("limit", 20, 1, 100)
            return self.send_json(200, core.due_cards(con, uid, limit))
        if path == "/api/keyerrors":
            return self.send_json(200, {"keys": core.get_keyerrors(con, uid)})
        if path == "/api/prefs":
            return self.send_json(200, {"prefs": core.get_prefs(con, uid)})
        if path == "/api/teacher/students":
            self.require_role(con, "teacher", "admin")
            return self.send_json(200, {"students": core.student_overview(con),
                                        "leaderboard": core.leaderboard(con)})
        if path == "/api/teacher/records":
            self.require_role(con, "teacher", "admin")
            target = core.get_user(con, self.query_user_id())
            if not target:
                raise ApiError(404, "not_found", "学生不存在")
            if target["role"] != "student" and user["role"] != "admin":
                raise ApiError(403, "forbidden", "只能查看学生记录")
            return self.send_json(200, {
                "student": core.public_user(target),
                "records": core.list_records(con, target["id"], 100),
                "summary": core.summary(con, target["id"]),
            })
        if path == "/api/admin/users":
            self.require_role(con, "admin")
            return self.send_json(200, {"users": core.admin_users(con)})
        if path == "/api/admin/export":
            self.require_role(con, "admin")
            data = core.export_csv(con).encode("utf-8")
            stamp = time.strftime("%Y%m%d-%H%M")
            return self.send_bytes(200, data, "text/csv; charset=utf-8", extra={
                "Content-Disposition": f'attachment; filename="tempo-records-{stamp}.csv"',
                "Cache-Control": "no-store",
            })
        raise ApiError(404, "not_found", "接口不存在")

    def api_post(self, con, user, path):
        if path == "/api/auth/register":
            self.rate_limit("register:" + self.client_ip(), 6, 3600)
            data = self.read_json()
            new_user = core.create_user(con, data.get("username"), data.get("name"),
                                        data.get("password"), "student")
            token = core.create_session(con, new_user["id"])
            return self.send_json(201, {"user": core.public_user(new_user)},
                                  cookie=self.cookie_header(token, 30 * core.DAY))
        if path == "/api/auth/login":
            data = self.read_json()
            username = str(data.get("username") or "")[:64]
            self.rate_limit("login-ip:" + self.client_ip(), 40, 600)
            self.rate_limit(f"login:{self.client_ip()}:{username.lower()}", 10, 600)
            try:
                found = core.authenticate(con, username, data.get("password"))
            except core.ValidationError as exc:
                raise ApiError(401, exc.code, exc.message)
            token = core.create_session(con, found["id"])
            return self.send_json(200, {"user": core.public_user(found),
                                        "prefs": core.get_prefs(con, found["id"])},
                                  cookie=self.cookie_header(token, 30 * core.DAY))
        if path == "/api/auth/logout":
            self.drain_body()
            core.drop_session(con, self.session_token())
            return self.send_json(200, {"ok": True},
                                  cookie=self.cookie_header("", 0))
        if not user:
            raise ApiError(401, "login_required", "请先登录")
        uid = user["id"]
        self.rate_limit("write:" + str(uid), 600, 300)
        if path == "/api/auth/profile":
            data = self.read_json()
            updated = core.update_profile(con, uid, data.get("name"))
            return self.send_json(200, {"user": core.public_user(updated)})
        if path == "/api/auth/password":
            data = self.read_json()
            core.change_password(con, uid, data.get("old"), data.get("new"))
            return self.send_json(200, {"ok": True},
                                  cookie=self.cookie_header("", 0))
        if path == "/api/records":
            result = core.add_record(con, uid, self.read_json())
            return self.send_json(201, result)
        if path == "/api/favs":
            data = self.read_json()
            fav = core.add_favorite(con, uid, data.get("word"), data.get("origin", "manual"))
            return self.send_json(200, {"favorite": fav})
        if path == "/api/favs/mistakes":
            words = self.read_json().get("words")
            return self.send_json(200, core.mistakes_inflow(con, uid, words))
        if path == "/api/srs/review":
            data = self.read_json()
            card = core.grade_card(con, uid, data.get("word"), data.get("grade"))
            return self.send_json(200, {"card": card, "state": core.review_state(con, uid)})
        if path == "/api/srs/reset":
            data = self.read_json()
            n = core.reset_srs(con, uid, data.get("word") or None)
            return self.send_json(200, {"reset": n, "state": core.review_state(con, uid)})
        if path == "/api/keyerrors/merge":
            data = self.read_json()
            n = core.merge_keyerrors(con, uid, data.get("keys"))
            return self.send_json(200, {"merged": n, "keys": core.get_keyerrors(con, uid)})
        if path == "/api/prefs":
            prefs = core.save_prefs(con, uid, self.read_json())
            return self.send_json(200, {"prefs": prefs})
        if path == "/api/admin/users":
            self.require_role(con, "admin")
            data = self.read_json()
            created = core.create_user(con, data.get("username"), data.get("name"),
                                       data.get("password"), data.get("role", "student"))
            return self.send_json(201, {"user": core.public_user(created)})
        raise ApiError(404, "not_found", "接口不存在")

    def api_put(self, con, user, path):
        if not user:
            raise ApiError(401, "login_required", "请先登录")
        self.rate_limit("write:" + str(user["id"]), 600, 300)
        if path == "/api/prefs":
            return self.send_json(200, {"prefs": core.save_prefs(con, user["id"], self.read_json())})
        raise ApiError(404, "not_found", "接口不存在")

    def api_patch(self, con, user, path):
        if not user:
            raise ApiError(401, "login_required", "请先登录")
        if path.startswith("/api/admin/users/"):
            self.require_role(con, "admin")
            target_id = self.path_id(path.rsplit("/", 1)[-1])
            self.rate_limit("write:" + str(user["id"]), 600, 300)
            updated = core.admin_update_user(con, user, target_id, self.read_json())
            return self.send_json(200, {"user": updated})
        raise ApiError(404, "not_found", "接口不存在")

    def api_delete(self, con, user, path):
        if not user:
            raise ApiError(401, "login_required", "请先登录")
        uid = user["id"]
        self.rate_limit("write:" + str(uid), 600, 300)
        if path == "/api/records":
            return self.send_json(200, {"deleted": core.clear_records(con, uid)})
        if path == "/api/favs":
            word = self.query.get("word", [None])[0]
            return self.send_json(200, {"deleted": core.delete_favorite(con, uid, word),
                                        "state": core.review_state(con, uid)})
        if path == "/api/keyerrors":
            return self.send_json(200, {"deleted": core.clear_keyerrors(con, uid)})
        if path.startswith("/api/admin/users/"):
            self.require_role(con, "admin")
            core.admin_delete_user(con, user, self.path_id(path.rsplit("/", 1)[-1]))
            return self.send_json(200, {"ok": True})
        raise ApiError(404, "not_found", "接口不存在")

    # ------------------------------------------------------------ static
    def serve_static(self, path):
        app = self.server.app
        if path == "/":
            path = "/index.html"
        rel = path.lstrip("/")
        parts = rel.split("/")
        # QA artefacts must never be served: both /qa and /qa/** are 404.
        if (".." in parts or any(part.startswith(".") for part in parts)
                or parts[0].lower() == "qa"):
            raise ApiError(404, "not_found", "文件不存在")
        target = (app.static_dir / rel).resolve()
        try:
            target.relative_to(app.static_dir.resolve())
        except ValueError:
            raise ApiError(404, "not_found", "文件不存在")
        if not target.is_file():
            if "." not in Path(rel).name:
                target = app.static_dir / "index.html"
                rel = "index.html"
            else:
                raise ApiError(404, "not_found", "文件不存在")
        st = target.stat()
        etag = '"%x-%x"' % (int(st.st_mtime), st.st_size)
        if self.if_none_match(etag):
            self.send_not_modified(etag, self.cache_control(rel))
            return
        raw = target.read_bytes()
        mime = STATIC_MIME.get(target.suffix.lower()) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_bytes(200, raw, mime, extra={
            "ETag": etag,
            "Cache-Control": self.cache_control(rel),
        })

    @staticmethod
    def cache_control(rel):
        if rel.startswith("assets/") or rel.startswith("data/"):
            return "public, max-age=86400"
        if rel.endswith(".html") or rel.endswith(".js") or rel.endswith(".css"):
            return "no-cache"
        return "public, max-age=600"

    def send_bytes(self, status, raw, mime, extra=None, cookie=None):
        body = raw
        headers = {"Content-Type": mime}
        headers.update(extra or {})
        headers.update(SECURITY_HEADERS)
        if cookie:
            headers["Set-Cookie"] = cookie
        if len(raw) > 1400 and "gzip" in (self.headers.get("Accept-Encoding") or "") and (
                mime.startswith("text/") or mime.startswith("application/json") or mime.endswith("svg+xml")):
            body = gzip.compress(raw, 6)
            headers["Content-Encoding"] = "gzip"
            headers["Vary"] = "Accept-Encoding"
        headers["Content-Length"] = str(len(body))
        self.send_response(status)
        for k, v in headers.items():
            if k == "Set-Cookie":
                continue
            self.send_header(k, v)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, app):
        super().__init__(addr, Handler)
        self.app = app


def main(argv=None):
    ap = argparse.ArgumentParser(description="Tempo IELTS typing desk server")
    ap.add_argument("--port", type=int, default=int(os.environ.get("TEMPO_PORT", "8200")))
    ap.add_argument("--host", default=os.environ.get("TEMPO_HOST", "0.0.0.0"))
    ap.add_argument("--db", default=os.environ.get("TEMPO_DB", str(ROOT / "data" / "tempo.db")))
    ap.add_argument("--static", default=os.environ.get("TEMPO_STATIC", str(ROOT / "static")))
    ap.add_argument("--no-seed", action="store_true")
    args = ap.parse_args(argv)
    db_path = Path(args.db)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    app = App(db_path, args.static, seed=not args.no_seed and os.environ.get("TEMPO_SEED", "1") != "0")
    srv = Server((args.host, args.port), app)
    print(f"[tempo] v{VERSION} listening on http://{args.host}:{args.port}  db={db_path}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("[tempo] bye", flush=True)
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
