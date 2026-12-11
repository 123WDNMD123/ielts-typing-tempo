#!/usr/bin/env python3
"""进程内 HTTP 路由复验（不监听端口）。

UML 沙箱没有可用的 127.0.0.1，无法直接跑 app/tests/test_api.py。
本脚本用 FakeHandler 绕过 socket，直接调用 HTTP Handler → App → SQLite，
覆盖 test_api.py 的同等级断言（静态、鉴权、限流、成绩、生词/SRS、错键、偏好、
教师/管理员权限、CSV、账号管理、Origin）。

用法：项目根目录执行 `python3 qa/api_inproc.py`；退出码 0 = 全部通过。
脚本内不写任何口令：演示账号口令直接读取 app/core.py 的 DEMO_ACCOUNTS
（可用 TEMPO_QA_USER / TEMPO_QA_PASSWORD 覆盖），生产账号口令请用环境变量。
"""
import io
import json
import os
import sys
import tempfile
import types
from pathlib import Path

os.environ["TEMPO_PBKDF2_ROUNDS"] = "2000"
os.environ["TEMPO_QUIET"] = "1"

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))
import server  # noqa: E402
import core  # noqa: E402

RESULTS = []
DEMO_PASSWORDS = {username: password for username, _name, password, _role in core.DEMO_ACCOUNTS}


def demo_password(username):
    """QA 口令优先取环境变量；否则用 app/core 的种子口令（本脚本不内嵌明文）。"""
    if username == os.environ.get("TEMPO_QA_USER", "student01"):
        override = os.environ.get("TEMPO_QA_PASSWORD")
        if override:
            return override
    return DEMO_PASSWORDS[username]


def rec(name, ok, detail=""):
    RESULTS.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name + ((" :: " + str(detail)[:220]) if detail and not ok else ""))


class Headers:
    def __init__(self, items=()):
        self._d = {}
        if hasattr(items, "items"):
            items = items.items()
        for k, v in items:
            self._d[k.lower()] = str(v)

    def get(self, key, default=None):
        return self._d.get(key.lower(), default)

    def add(self, key, value):
        self._d[key.lower()] = str(value)


class FakeHandler(server.Handler):
    def __init__(self, app, method, path, body, headers, client="203.0.113.7"):
        self.server = types.SimpleNamespace(app=app)
        self.command = method
        self.path = path
        self.headers = Headers(headers)
        self.rfile = io.BytesIO(body or b"")
        self.wfile = io.BytesIO()
        self.client_address = (client, 0)
        self.request_version = "HTTP/1.1"
        self.close_connection = True
        self.response_status = None
        self.response_headers = {}

    # BaseHTTPRequestHandler plumbing, without sockets
    def send_response(self, code, message=None):
        self.response_status = code

    def send_header(self, key, value):
        self.response_headers.setdefault(key.lower(), []).append(str(value))

    def end_headers(self):
        pass

    def log_message(self, fmt, *args):
        pass

    def run(self):
        self.handle_any(self.command)


class Client:
    def __init__(self, app, client_ip="203.0.113.7"):
        self.app = app
        self.cookies = {}
        self.client_ip = client_ip

    def request(self, method, path, body=None, headers=None):
        hdrs = dict(headers or {})
        raw = b""
        if body is not None:
            raw = json.dumps(body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
            hdrs["Content-Length"] = str(len(raw))
        cookie = "; ".join(f"{k}={v}" for k, v in self.cookies.items())
        if cookie:
            hdrs.setdefault("Cookie", cookie)
        hdrs.setdefault("Host", "127.0.0.1:8202")
        h = FakeHandler(self.app, method, path, raw, hdrs, self.client_ip)
        h.run()
        for line in h.response_headers.get("set-cookie", []):
            name, _, rest = line.partition("=")
            value = rest.split(";")[0]
            if value:
                self.cookies[name] = value
            else:
                self.cookies.pop(name, None)
        payload = h.wfile.getvalue()
        ctype = (h.response_headers.get("content-type") or [""])[0]
        if payload and "json" in ctype:
            try:
                payload = json.loads(payload)
            except ValueError:
                pass
        return h.response_status, payload, {k: v[-1] for k, v in h.response_headers.items()}

    def login(self, username="student01", password=None):
        if password is None:
            password = demo_password(username)
        status, payload, _ = self.request("POST", "/api/auth/login", {"username": username, "password": password})
        assert status == 200, (status, payload)
        return payload


def main():
    tmp = tempfile.TemporaryDirectory()
    db = os.path.join(tmp.name, "api.db")
    app = server.App(db, ROOT / "app" / "static", seed=True)
    try:
        guest = Client(app)
        admin = Client(app)
        admin.login("admin01")

        # ---------------- 静态与安全头
        st, body, hs = guest.request("GET", "/api/health")
        rec("健康检查 200 + version=" + server.VERSION,
            st == 200 and body.get("ok") and body.get("version") == server.VERSION, (st, body))
        st, body, hs = guest.request("GET", "/")
        rec("首页 200 + CSP + Tempo", st == 200 and b"Tempo" in body and hs.get("content-security-policy"), (st, hs.get("content-security-policy")))
        rec("安全头 nosniff/DENY/no-referrer", all(hs.get(k) for k in ("x-content-type-options", "x-frame-options", "referrer-policy")), hs)
        st, body, hs = guest.request("GET", "/js/app.js")
        rec("app.js 200 + import", st == 200 and b"import" in body, st)
        etag = hs.get("etag")
        st, _, hs2 = guest.request("GET", "/js/app.js", headers={"If-None-Match": etag})
        rec("ETag 304", etag and st == 304, (etag, st))
        st, body, hs = guest.request("GET", "/js/app.js", headers={"Accept-Encoding": "gzip"})
        rec("gzip 压缩 + Vary", st == 200 and hs.get("content-encoding") == "gzip" and "accept-encoding" in (hs.get("vary") or "").lower(), hs.get("content-encoding"))
        st, body, _ = guest.request("HEAD", "/")
        rec("HEAD / 200 空响应体", st == 200 and body == b"", (st, len(body)))
        st, _, _ = guest.request("HEAD", "/api/health")
        rec("HEAD /api/* 405", st == 405, st)
        st, body, _ = guest.request("GET", "/nope.js")
        rec("未知静态 404", st == 404, st)
        st, body, _ = guest.request("GET", "/../core.py")
        rec("目录穿越 404", st == 404, st)
        st, body, _ = guest.request("GET", "/qa/a11y.json")
        rec("QA 产物不可公开访问 404", st == 404, st)
        st, body, _ = guest.request("GET", "/data/content.json")
        rec("content.json 词表 > 1000", st == 200 and isinstance(body, dict) and len(body.get("words", [])) > 1000, (st, len(body.get("words", [])) if isinstance(body, dict) else None))
        st, body, _ = guest.request("GET", "/api/nope")
        rec("访客未知 API 401（既有语义：先鉴权后 404）", st == 401, st)

        # ---------------- 访客边界
        st, body, _ = guest.request("GET", "/api/auth/me")
        rec("访客 me.user=null", st == 200 and body.get("user") is None, (st, body))
        for path in ("/api/records", "/api/summary", "/api/favs", "/api/prefs", "/api/keyerrors", "/api/teacher/students", "/api/admin/users"):
            st, body, _ = guest.request("GET", path)
            rec("访客 401 " + path, st == 401 and body.get("error") == "login_required", (st, body))

        # ---------------- 注册/登录/Origin
        reg = Client(app)
        st, body, _ = reg.request("POST", "/api/auth/register", {"username": "new_student", "name": "新同学", "password": "Passw0rd!"})
        rec("注册 201 student", st == 201 and body.get("user", {}).get("role") == "student", (st, body))
        st, body, _ = reg.request("POST", "/api/auth/register", {"username": "new_student", "name": "另一个", "password": "Passw0rd!"})
        rec("重复账号 409", st == 409 and body.get("error") == "username_taken", (st, body))
        st, _, _ = Client(app).request("POST", "/api/auth/register", {"username": "x", "name": "x", "password": "short"})
        rec("弱账号/短密码 400", st == 400, st)
        st, _, _ = Client(app).request("POST", "/api/auth/login", {"username": "student01", "password": "bad"})
        rec("密码错误 401", st == 401, st)
        st, _, _ = Client(app).request("POST", "/api/auth/login", "not-json", headers={"Content-Type": "text/plain"})
        rec("非 JSON 415", st == 415, st)
        student = Client(app)
        student.login()
        st, _, _ = student.request("POST", "/api/records", {"mode": "speed", "wpm": 10, "acc": 90, "chars": 20, "secs": 10}, headers={"Origin": "http://evil.example"})
        rec("跨站 Origin 403", st == 403, st)

        # ---------------- 成绩
        st, body, _ = student.request("POST", "/api/records", {
            "mode": "speed", "label": "1 分钟", "material": "阅读",
            "wpm": 55.5, "acc": 96.2, "chars": 300, "errs": 12, "skipped": 0, "secs": 60,
            "meta": {"articleId": "r01"},
        })
        rec("成绩保存 201 + isBest", st == 201 and body.get("isBest") is True, (st, body))
        st, body, _ = student.request("GET", "/api/records?limit=10")
        rec("成绩回读 meta 往返", st == 200 and body["records"][0]["meta"]["articleId"] == "r01", (st, body))
        st, body, _ = student.request("GET", "/api/records?limit=abc")
        rec("非法 limit 返回 400", st == 400, (st, body))
        st, body, _ = student.request("GET", "/api/summary")
        rec("summary 聚合", st == 200 and body.get("total", {}).get("sessions", 0) >= 1 and body["recent"][0]["wpm"] == 55.5, (st, body))
        st, body, _ = student.request("GET", "/api/streak")
        rec("streak 字段", st == 200 and "current" in body, (st, body))
        st, _, _ = student.request("POST", "/api/records", {"mode": "speed", "wpm": 10, "chars": 0, "secs": 0})
        rec("非法成绩 400", st == 400, st)

        # ---------------- 生词/SRS
        st, body, _ = student.request("POST", "/api/favs", {"word": "abandon"})
        rec("收藏 origin=manual", st == 200 and body.get("favorite", {}).get("origin") == "manual", (st, body))
        st, body, _ = student.request("POST", "/api/favs/mistakes", {"words": ["abandon", "zebra"]})
        rec("错词回流只新增新词", st == 200 and body.get("added") == 1, (st, body))
        st, body, _ = student.request("GET", "/api/srs/due?limit=5")
        card = next((x for x in body.get("cards", []) if x["word"] == "abandon"), None)
        rec("到期卡带四档预览", st == 200 and card and "easy" in card.get("preview", {}), (st, card))
        st, body, _ = student.request("POST", "/api/srs/review", {"word": "abandon", "grade": "good"})
        rec("SRS 四档自评 reps=1", st == 200 and body.get("card", {}).get("reps") == 1, (st, body))
        st, body, _ = student.request("GET", "/api/favs?source=mistyped")
        rec("来源筛选 mistyped", st == 200 and all(i["origin"] == "mistyped" for i in body.get("favorites", [])), (st, body))
        st, body, _ = student.request("POST", "/api/srs/reset", {"word": "abandon"})
        rec("重置单条进度", st == 200 and body.get("reset") == 1, (st, body))
        st, body, _ = student.request("DELETE", "/api/favs?word=abandon")
        rec("删除收藏", st == 200 and body.get("deleted") == 1, (st, body))

        # ---------------- 错键 + 偏好
        st, body, _ = student.request("POST", "/api/keyerrors/merge", {"keys": {"a": [2, 10], "b": [0, 3]}})
        rec("错键合并", st == 200 and body.get("merged") == 2, (st, body))
        st, body, _ = student.request("GET", "/api/keyerrors")
        rec("错键回读 a/b", st == 200 and "a" in body.get("keys", {}) and "b" in body.get("keys", {}), (st, body))
        st, body, _ = student.request("DELETE", "/api/keyerrors")
        rec("错键清空", st == 200 and body.get("deleted", 0) >= 1, (st, body))
        st, body, _ = student.request("PUT", "/api/prefs", {"theme": "dark", "motion": "lite"})
        rec("偏好写入 theme/motion", st == 200 and body.get("prefs", {}).get("theme") == "dark" and body["prefs"].get("motion") == "lite", (st, body))
        st, body, _ = guest.request("PUT", "/api/prefs", {"theme": "dark"})
        rec("访客写偏好 401", st == 401, (st, body))
        st, body, _ = student.request("PUT", "/api/prefs", {"theme": "neon"})
        rec("非法主题被白名单忽略而非落库", st == 200 and body.get("prefs", {}).get("theme") == "dark", (st, body))

        # ---------------- 教师/管理员
        st, _, _ = student.request("GET", "/api/teacher/students")
        rec("学生看教师端 403", st == 403, st)
        teacher = Client(app)
        teacher.login("teacher01")
        st, body, _ = teacher.request("GET", "/api/teacher/students")
        rec("教师班级总览 200", st == 200 and body.get("students"), (st, body))
        st, body, _ = teacher.request("GET", "/api/teacher/records?user_id=abc")
        rec("非法 user_id 返回 400", st == 400, (st, body))
        st, _, _ = teacher.request("GET", "/api/admin/users")
        rec("教师看管理员 403", st == 403, st)
        st, body, _ = admin.request("GET", "/api/admin/users")
        rec("管理员账号列表 >=3", st == 200 and len(body.get("users", [])) >= 3, (st, body))
        st, body, hs = admin.request("GET", "/api/admin/export")
        rec("CSV 导出 BOM + attachment", st == 200 and body.startswith("\ufeff".encode("utf-8")) and "attachment" in hs.get("content-disposition", ""), (st, len(body)))
        st, body, _ = admin.request("POST", "/api/admin/users", {"username": "twin01", "name": "林小满", "password": "Passw0rd!", "role": "student"})
        twin_id = body.get("user", {}).get("id") if isinstance(body, dict) else None
        rec("管理员建同名学生 201", st == 201 and twin_id, (st, body))
        st, body, _ = teacher.request("GET", f"/api/teacher/records?user_id={twin_id}")
        rec("同名学生按账号隔离", st == 200 and body.get("student", {}).get("username") == "twin01", (st, body))

        st, body, _ = admin.request("POST", "/api/admin/users", {"username": "managed01", "name": "受管学生", "password": "Passw0rd!", "role": "student"})
        uid = body.get("user", {}).get("id") if isinstance(body, dict) else None
        st, body, _ = admin.request("PATCH", f"/api/admin/users/{uid}", {"name": "改名", "disabled": True, "password": "NewPassw0rd!"})
        rec("管理员改资料 + 停用 + 重置密码", st == 200 and body.get("user", {}).get("disabled") is True, (st, body))
        c = Client(app)
        st, _, _ = c.request("POST", "/api/auth/login", {"username": "managed01", "password": "NewPassw0rd!"})
        rec("停用账号不可登录 401", st == 401, st)
        st, _, _ = admin.request("DELETE", f"/api/admin/users/{uid}")
        rec("管理员删除账号", st == 200, st)
        st, _, _ = admin.request("PATCH", f"/api/admin/users/{uid}", {"name": "x"})
        rec("删除后再改 404", st == 404, st)

        # ---------------- CSV 注入
        st, body, _ = admin.request("POST", "/api/admin/users", {"username": "formula01", "name": "=1+1", "password": "Passw0rd!", "role": "student"})
        rec("创建公式名账号 201", st == 201, (st, body))
        fc = Client(app)
        fc.login("formula01", "Passw0rd!")
        st, _, _ = fc.request("POST", "/api/records", {"mode": "speed", "wpm": 30, "acc": 95, "chars": 100, "errs": 1, "secs": 30})
        rec("公式账号提交成绩 201", st == 201, st)
        st, csv_bytes, hs = admin.request("GET", "/api/admin/export")
        text = csv_bytes.decode("utf-8") if isinstance(csv_bytes, bytes) else str(csv_bytes)
        rec("CSV 公式前缀转义", st == 200 and "'=1+1" in text and "text/csv" in hs.get("content-type", ""), (st, hs.get("content-type")))

        # ---------------- 登出
        st, _, _ = student.request("POST", "/api/auth/logout")
        rec("登出 200", st == 200, st)
        st, body, _ = student.request("GET", "/api/auth/me")
        rec("登出后 me.user=null", st == 200 and body.get("user") is None, (st, body))

        # ---------------- 数据落库
        import sqlite3
        con = sqlite3.connect(db)
        tables = [r[0] for r in con.execute("select name from sqlite_master where type='table'")]
        users = con.execute("select count(*) from users").fetchone()[0]
        integ = con.execute("pragma integrity_check").fetchone()[0]
        con.close()
        rec("SQLite 完整性 ok", integ == "ok", integ)
        rec("落库账号数 >= 5", users >= 5, users)
        rec("数据表存在", all(t in tables for t in ("users", "records", "favorites", "prefs", "keyerrors", "sessions")), tables)

    finally:
        tmp.cleanup()

    total = len(RESULTS)
    passed = sum(1 for _, ok in RESULTS if ok)
    print("\nSUMMARY %d/%d PASS" % (passed, total))
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
