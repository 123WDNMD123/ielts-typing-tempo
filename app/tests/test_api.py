"""End-to-end HTTP tests against a real ThreadingHTTPServer + temp SQLite file."""
import http.cookiejar
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

os.environ["TEMPO_PBKDF2_ROUNDS"] = "2000"
os.environ["TEMPO_QUIET"] = "1"
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


class Client:
    def __init__(self, base):
        self.base = base
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def request(self, path, method="GET", body=None, headers=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        hdrs = {"Accept": "application/json"}
        if data is not None:
            hdrs["Content-Type"] = "application/json"
        hdrs.update(headers or {})
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=hdrs)
        try:
            with self.opener.open(req, timeout=15) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                payload = json.loads(raw) if raw and "json" in ctype else raw
                return resp.status, payload, dict(resp.headers)
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            try:
                payload = json.loads(raw)
            except ValueError:
                payload = raw
            return exc.code, payload, dict(exc.headers)

    def login(self, username="student01", password="Tempo-2026!"):
        status, payload, _ = self.request("/api/auth/login", "POST", {"username": username, "password": password})
        assert status == 200, (status, payload)
        return payload


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.db = os.path.join(cls.tmp.name, "api.db")
        cls.app = server.App(cls.db, ROOT / "static", seed=True)
        cls.srv = server.Server(("127.0.0.1", 0), cls.app)
        cls.port = cls.srv.server_address[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.admin = Client(cls.base)
        cls.admin.login("admin01")

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.tmp.cleanup()

    def client(self, name="student01", password="Tempo-2026!"):
        c = Client(self.base)
        c.login(name, password)
        return c

    # ---------------------------------------------------------- static/auth
    def test_health_and_static(self):
        c = Client(self.base)
        status, payload, headers = c.request("/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["version"], server.VERSION)
        self.assertNotIn("Python", headers.get("Server", ""))
        status, payload, headers = c.request("/")
        self.assertEqual(status, 200)
        self.assertTrue(headers.get("Content-Security-Policy"))
        self.assertIn(b"Tempo", payload)
        status, payload, headers = c.request("/js/app.js")
        self.assertEqual(status, 200)
        self.assertIn(b"import", payload)
        status, payload, headers = c.request("/data/content.json")
        self.assertEqual(status, 200)
        self.assertIn("words", payload)
        self.assertGreater(len(payload["words"]), 1000)

    def test_content_etag_304(self):
        c = Client(self.base)
        status, payload, headers = c.request("/api/content")
        self.assertEqual(status, 200)
        etag = headers.get("ETag")
        self.assertTrue(etag)
        status, payload, headers = c.request("/api/content", headers={"If-None-Match": etag})
        self.assertEqual(status, 304)
        self.assertEqual(payload, b"")

    def test_qa_static_paths_blocked(self):
        c = Client(self.base)
        for path in ("/qa", "/qa/", "/qa/a11y.json", "/qa/axe.min.js", "/QA/a11y.json"):
            status, _, _ = c.request(path)
            self.assertEqual(status, 404, path)

    def test_traversal_blocked(self):
        c = Client(self.base)
        status, payload, _ = c.request("/../core.py")
        self.assertEqual(status, 404)

    def test_me_and_prefs(self):
        c = Client(self.base)
        status, payload, _ = c.request("/api/auth/me")
        self.assertEqual(status, 200)
        self.assertIsNone(payload["user"])
        c.login()
        status, payload, _ = c.request("/api/records")
        self.assertEqual(status, 200)
        status, payload, _ = c.request("/api/prefs", "PUT", {"theme": "dark", "motion": "lite"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["prefs"]["theme"], "dark")
        self.assertEqual(payload["prefs"]["motion"], "lite")

    def test_auth_required(self):
        c = Client(self.base)
        for path in ("/api/records", "/api/summary", "/api/favs", "/api/prefs"):
            status, payload, _ = c.request(path)
            self.assertEqual(status, 401, path)
            self.assertEqual(payload["error"], "login_required")

    def test_register_and_duplicate(self):
        c = Client(self.base)
        status, payload, _ = c.request("/api/auth/register", "POST", {
            "username": "new_student", "name": "新同学", "password": "Passw0rd!",
        })
        self.assertEqual(status, 201)
        self.assertEqual(payload["user"]["role"], "student")
        status, payload, _ = c.request("/api/auth/register", "POST", {
            "username": "new_student", "name": "另一个", "password": "Passw0rd!",
        })
        self.assertEqual(status, 409)
        self.assertEqual(payload["error"], "username_taken")
        status, payload, _ = c.request("/api/auth/register", "POST", {
            "username": "x", "name": "x", "password": "short",
        })
        self.assertEqual(status, 400)

    def test_login_failures(self):
        c = Client(self.base)
        status, payload, _ = c.request("/api/auth/login", "POST", {"username": "student01", "password": "bad"})
        self.assertEqual(status, 401)
        status, payload, _ = c.request("/api/auth/login", "POST", {})
        self.assertEqual(status, 401)
        status, payload, _ = c.request("/api/auth/login", "POST", "not-json", headers={"Content-Type": "text/plain"})
        self.assertEqual(status, 415)

    def test_non_string_password_is_401_and_400(self):
        c = Client(self.base)
        for bad in (12345678, ["Passw0rd!"], {"password": "Passw0rd!"}, True):
            status, payload, _ = c.request("/api/auth/login", "POST", {"username": "nobody", "password": bad})
            self.assertEqual(status, 401, bad)
            self.assertEqual(payload["error"], "bad_credentials")
        status, payload, _ = self.admin.request("/api/auth/password", "POST", {"old": 12345678, "new": "NewPassw0rd!"})
        self.assertEqual(status, 400)
        self.assertEqual(payload["error"], "bad_old_password")

    def test_origin_check(self):
        c = self.client()
        status, payload, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 10, "acc": 90, "chars": 20, "secs": 10,
        }, headers={"Origin": "http://evil.example"})
        self.assertEqual(status, 403)

    # ---------------------------------------------------------- records
    def test_record_flow_and_summary(self):
        c = self.client("student01")
        status, payload, _ = c.request("/api/records", "POST", {
            "mode": "speed", "label": "1 分钟", "material": "阅读",
            "wpm": 55.5, "acc": 96.2, "chars": 300, "errs": 12, "skipped": 0, "secs": 60,
            "meta": {"articleId": "r01"},
        })
        self.assertEqual(status, 201)
        self.assertTrue(payload["isBest"])
        status, payload, _ = c.request("/api/records?limit=10")
        self.assertEqual(status, 200)
        self.assertEqual(payload["records"][0]["meta"]["articleId"], "r01")
        status, payload, _ = c.request("/api/summary")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(payload["total"]["sessions"], 1)
        self.assertEqual(payload["recent"][0]["wpm"], 55.5)
        status, payload, _ = c.request("/api/streak")
        self.assertEqual(status, 200)
        self.assertIn("current", payload)

    def test_invalid_record_returns_400(self):
        c = self.client("student01")
        status, payload, _ = c.request("/api/records", "POST", {"mode": "speed", "wpm": 10, "chars": 0, "secs": 0})
        self.assertEqual(status, 400)

    def test_untrusted_record_scores_are_rejected(self):
        c = self.admin
        # WPM at/above the 300 cap.
        status, _, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 300, "acc": 100, "chars": 300, "errs": 0, "secs": 10,
        })
        self.assertEqual(status, 400)
        status, _, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 400, "acc": 100, "chars": 600, "errs": 0, "secs": 60,
        })
        self.assertEqual(status, 400)
        # A WPM that chars/secs cannot explain.
        status, _, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 200, "acc": 100, "chars": 50, "errs": 0, "secs": 60,
        })
        self.assertEqual(status, 400)
        # Accuracy inconsistent with chars/errs.
        status, _, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 40, "acc": 50, "chars": 200, "errs": 0, "secs": 60,
        })
        self.assertEqual(status, 400)
        # A plausible normal record still saves.
        status, payload, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 50, "acc": 100, "chars": 250, "errs": 0, "secs": 60,
        })
        self.assertEqual(status, 201)
        self.assertEqual(payload["record"]["wpm"], 50.0)

    def test_query_parameters_are_validated_and_clamped(self):
        c = self.admin
        bad_paths = (
            "/api/records?limit=abc",
            "/api/records?limit=",
            "/api/records?limit=" + "9" * 40,
            "/api/srs/due?limit=abc",
            "/api/srs/due?limit=" + "9" * 40,
        )
        for path in bad_paths:
            status, payload, _ = c.request(path)
            self.assertEqual(status, 400, path)
            self.assertEqual(payload["error"], "bad_query")
        # Legal values keep working and are clamped, not rejected.
        status, payload, _ = c.request("/api/records?limit=9999")
        self.assertEqual(status, 200)
        self.assertLessEqual(len(payload["records"]), 200)
        status, payload, _ = c.request("/api/srs/due?limit=9999")
        self.assertEqual(status, 200)
        teacher = self.client("teacher01")
        for path in ("/api/teacher/records?user_id=abc",
                     "/api/teacher/records?user_id=",
                     "/api/teacher/records?user_id=" + "9" * 40):
            status, payload, _ = teacher.request(path)
            self.assertEqual(status, 400, path)
            self.assertEqual(payload["error"], "bad_query")
        status, payload, _ = self.admin.request("/api/admin/users/" + "9" * 40, "PATCH", {"name": "x"})
        self.assertEqual(status, 400)
        self.assertEqual(payload["error"], "bad_id")
        status, payload, _ = self.admin.request("/api/admin/users/abc", "DELETE")
        self.assertEqual(status, 400)
        self.assertEqual(payload["error"], "bad_id")

    # ---------------------------------------------------------- favourites/SRS
    def test_favorites_and_review(self):
        c = self.client("student01")
        status, payload, _ = c.request("/api/favs", "POST", {"word": "abandon"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["favorite"]["origin"], "manual")
        status, payload, _ = c.request("/api/favs/mistakes", "POST", {"words": ["abandon", "zebra"]})
        self.assertEqual(payload["added"], 1)
        status, payload, _ = c.request("/api/srs/due?limit=5")
        self.assertEqual(status, 200)
        card = next(x for x in payload["cards"] if x["word"] == "abandon")
        self.assertIn("easy", card["preview"])
        status, payload, _ = c.request("/api/srs/review", "POST", {"word": "abandon", "grade": "good"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["card"]["reps"], 1)
        status, payload, _ = c.request("/api/favs")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(payload["state"]["total"], 2)
        status, payload, _ = c.request("/api/favs?source=mistyped")
        self.assertTrue(all(item["origin"] == "mistyped" for item in payload["favorites"]))
        status, payload, _ = c.request("/api/srs/reset", "POST", {"word": "abandon"})
        self.assertEqual(payload["reset"], 1)
        status, payload, _ = c.request("/api/favs?word=abandon", "DELETE")
        self.assertEqual(payload["deleted"], 1)

    def test_keyerrors(self):
        c = self.client("student01")
        status, payload, _ = c.request("/api/keyerrors/merge", "POST", {"keys": {"a": [2, 10], "b": [0, 3]}})
        self.assertEqual(status, 200)
        status, payload, _ = c.request("/api/keyerrors")
        self.assertIn("a", payload["keys"])
        status, payload, _ = c.request("/api/keyerrors", "DELETE")
        self.assertGreaterEqual(payload["deleted"], 1)

    # ---------------------------------------------------------- roles
    def test_teacher_and_admin_permissions(self):
        student = self.client("student01")
        status, _, _ = student.request("/api/teacher/students")
        self.assertEqual(status, 403)
        teacher = self.client("teacher01")
        status, payload, _ = teacher.request("/api/teacher/students")
        self.assertEqual(status, 200)
        self.assertTrue(payload["students"])
        status, _, _ = teacher.request("/api/admin/users")
        self.assertEqual(status, 403)
        status, _, _ = teacher.request("/api/admin/export")
        self.assertEqual(status, 403)
        status, payload, _ = self.admin.request("/api/admin/users")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(payload["users"]), 3)
        status, payload, _ = self.admin.request("/api/admin/export")
        self.assertEqual(status, 200)
        self.assertTrue(payload.startswith("\ufeff".encode("utf-8")))

    def test_teacher_record_isolation_same_name(self):
        a = Client(self.base)
        a.login("student01")
        b = Client(self.base)
        b.login("teacher01")
        # create a second student with the same display name
        status, payload, _ = self.admin.request("/api/admin/users", "POST", {
            "username": "twin01", "name": "林小满", "password": "Passw0rd!", "role": "student",
        })
        self.assertEqual(status, 201, payload)
        twin_id = payload["user"]["id"]
        status, records, _ = b.request(f"/api/teacher/records?user_id={twin_id}")
        self.assertEqual(status, 200)
        self.assertEqual(records["student"]["username"], "twin01")
        self.assertNotEqual(records["student"]["id"], 1)

    def test_admin_update_and_password_reset(self):
        status, payload, _ = self.admin.request("/api/admin/users", "POST", {
            "username": "managed01", "name": "受管学生", "password": "Passw0rd!", "role": "student",
        })
        self.assertEqual(status, 201)
        uid = payload["user"]["id"]
        status, payload, _ = self.admin.request(f"/api/admin/users/{uid}", "PATCH", {
            "name": "改名", "disabled": True, "password": "NewPassw0rd!",
        })
        self.assertEqual(status, 200)
        self.assertTrue(payload["user"]["disabled"])
        c = Client(self.base)
        status, _, _ = c.request("/api/auth/login", "POST", {"username": "managed01", "password": "NewPassw0rd!"})
        self.assertEqual(status, 401)  # disabled accounts cannot log in
        status, payload, _ = self.admin.request(f"/api/admin/users/{uid}", "DELETE")
        self.assertEqual(status, 200)
        status, _, _ = self.admin.request(f"/api/admin/users/{uid}", "PATCH", {"name": "x"})
        self.assertEqual(status, 404)

    def test_csv_injection_in_export(self):
        status, payload, _ = self.admin.request("/api/admin/users", "POST", {
            "username": "formula01", "name": "=1+1", "password": "Passw0rd!", "role": "student",
        })
        self.assertEqual(status, 201)
        c = Client(self.base)
        c.login("formula01", "Passw0rd!")
        status, _, _ = c.request("/api/records", "POST", {
            "mode": "speed", "wpm": 30, "acc": 95, "chars": 100, "errs": 1, "secs": 30,
        })
        self.assertEqual(status, 201)
        status, csv_bytes, headers = self.admin.request("/api/admin/export")
        self.assertEqual(status, 200)
        text = csv_bytes.decode("utf-8")
        self.assertIn("'=1+1", text)
        self.assertIn("text/csv", headers.get("Content-Type", ""))


if __name__ == "__main__":
    unittest.main(verbosity=2)
