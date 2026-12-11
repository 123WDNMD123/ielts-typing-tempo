"""Unit tests for the domain layer: scoring storage, SM-2, streak, CSV, auth."""
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ["TEMPO_PBKDF2_ROUNDS"] = "2000"
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import core  # noqa: E402


class StoreBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.tmp.name, "test.db")
        self.con = core.connect(self.db)
        core.init_db(self.con)
        self.user = core.create_user(self.con, "alice", "爱丽丝", "Passw0rd!", "student")
        self.other = core.create_user(self.con, "bob", "鲍勃", "Passw0rd!", "student")
        self.teacher = core.create_user(self.con, "teacher", "老师", "Passw0rd!", "teacher")
        self.admin = core.create_user(self.con, "admin", "管理员", "Passw0rd!", "admin")

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()

    def add(self, user, chars=120, errs=2, wpm=40, acc=98, secs=60, mode="speed", meta=None):
        return core.add_record(self.con, user["id"], {
            "mode": mode, "label": "测试", "material": "素材",
            "wpm": wpm, "acc": acc, "chars": chars, "errs": errs,
            "skipped": 0, "secs": secs, "meta": meta or {},
        })


class PasswordTests(StoreBase):
    def test_hash_is_salted_and_verifies(self):
        h1 = core.hash_password("Passw0rd!")
        h2 = core.hash_password("Passw0rd!")
        self.assertNotEqual(h1, h2)
        self.assertTrue(core.verify_password("Passw0rd!", h1))
        self.assertFalse(core.verify_password("wrong", h1))

    def test_authenticate_disabled(self):
        self.con.execute("UPDATE users SET disabled=1 WHERE id=?", (self.user["id"],))
        self.con.commit()
        with self.assertRaises(core.ValidationError) as ctx:
            core.authenticate(self.con, "alice", "Passw0rd!")
        self.assertEqual(ctx.exception.code, "disabled")

    def test_authenticate_rejects_non_string_password(self):
        for bad in (None, 12345678, True, ["Passw0rd!"], {"password": "Passw0rd!"}, b"Passw0rd!"):
            with self.assertRaises(core.ValidationError) as ctx:
                core.authenticate(self.con, "alice", bad)
            self.assertEqual(ctx.exception.code, "bad_credentials")
        # The real password still works after the rejected attempts.
        self.assertEqual(core.authenticate(self.con, "alice", "Passw0rd!")["id"], self.user["id"])

    def test_change_password_rejects_non_string_old(self):
        for bad in (None, 12345678, True, ["Passw0rd!"], {"password": "Passw0rd!"}):
            with self.assertRaises(core.ValidationError) as ctx:
                core.change_password(self.con, self.user["id"], bad, "NewPassw0rd!")
            self.assertEqual(ctx.exception.code, "bad_old_password")
        # A non-string *new* password is a validation error too, and nothing changed.
        with self.assertRaises(core.ValidationError):
            core.change_password(self.con, self.user["id"], "Passw0rd!", 12345678)
        self.assertTrue(core.verify_password("Passw0rd!", core.get_user(self.con, self.user["id"])["pw_hash"]))

    def test_session_lifecycle(self):
        token = core.create_session(self.con, self.user["id"])
        row = core.resolve_session(self.con, token)
        self.assertEqual(row["id"], self.user["id"])
        core.drop_session(self.con, token)
        self.assertIsNone(core.resolve_session(self.con, token))
        self.assertIsNone(core.resolve_session(self.con, "nonsense"))


class RecordTests(StoreBase):
    def test_validation(self):
        with self.assertRaises(core.ValidationError):
            core.add_record(self.con, self.user["id"], {"mode": "speed", "wpm": 10, "chars": 0, "secs": 10})
        with self.assertRaises(core.ValidationError):
            core.add_record(self.con, self.user["id"], {"mode": "nope", "wpm": 10, "chars": 10, "secs": 10})
        with self.assertRaises(core.ValidationError):
            core.add_record(self.con, self.user["id"], {"mode": "speed", "wpm": 999, "chars": 10, "secs": 10})
        # an all-wrong session is still a real session
        res = core.add_record(self.con, self.user["id"], {
            "mode": "speed", "wpm": 0, "acc": 0, "chars": 0, "errs": 8, "secs": 5,
        })
        self.assertEqual(res["record"]["errs"], 8)

    def test_best_and_isolation(self):
        first = self.add(self.user, wpm=30)
        self.assertTrue(first["isBest"])
        second = self.add(self.user, wpm=50)
        self.assertTrue(second["isBest"])
        third = self.add(self.user, wpm=40)
        self.assertFalse(third["isBest"])
        self.assertEqual(core.previous_best(self.con, self.user["id"]), 50.0)
        self.add(self.other, wpm=99, chars=990, secs=120)
        self.assertEqual(core.previous_best(self.con, self.user["id"]), 50.0)

    def test_meta_roundtrip(self):
        self.add(self.user, meta={"batchId": "basic-01", "nested": {"a": 1}})
        rows = core.list_records(self.con, self.user["id"])
        self.assertEqual(rows[0]["meta"]["batchId"], "basic-01")

    def test_clear(self):
        self.add(self.user)
        self.add(self.user)
        self.assertEqual(core.clear_records(self.con, self.user["id"]), 2)
        self.assertEqual(len(core.list_records(self.con, self.user["id"])), 0)
        self.assertEqual(len(core.list_records(self.con, self.other["id"])), 0)


class RecordIntegrityTests(StoreBase):
    """The server re-derives WPM/accuracy from chars/errs/secs (see typing.js)."""

    def test_normal_record_accepted(self):
        rec = core.normalize_record({
            "mode": "speed", "wpm": 50, "acc": 100,
            "chars": 250, "errs": 0, "secs": 60,
        })
        self.assertEqual(rec["wpm"], 50.0)
        self.assertEqual(rec["acc"], 100.0)
        # A minimal payload without acc still works (no accuracy claim to check).
        self.assertEqual(core.normalize_record({
            "mode": "speed", "wpm": 50, "chars": 250, "errs": 0, "secs": 60,
        })["wpm"], 50.0)
        # ...and a plain 50 WPM / 60 s session can be saved end to end.
        saved = self.add(self.user, wpm=50, chars=250, secs=60, acc=100, errs=0)
        self.assertEqual(saved["record"]["wpm"], 50.0)
        self.assertTrue(saved["isBest"])

    def test_wpm_hard_cap_300(self):
        # 300 WPM is far beyond human typing and is no longer trusted.
        with self.assertRaises(core.ValidationError):
            core.normalize_record({
                "mode": "speed", "wpm": 300, "acc": 100,
                "chars": 300, "errs": 0, "secs": 10,
            })
        with self.assertRaises(core.ValidationError):
            self.add(self.user, wpm=300, chars=300, secs=10)
        with self.assertRaises(core.ValidationError):
            self.add(self.user, wpm=400, chars=600, secs=60)

    def test_wpm_must_match_chars_and_secs(self):
        # 50 chars in 60 s is 10 WPM; claiming 200 WPM is impossible.
        with self.assertRaises(core.ValidationError):
            self.add(self.user, wpm=200, chars=50, secs=60, acc=100, errs=0)
        # The same counters with a plausible WPM are accepted.
        rec = core.normalize_record({
            "mode": "speed", "wpm": 10, "acc": 100,
            "chars": 50, "errs": 0, "secs": 60,
        })
        self.assertEqual(rec["wpm"], 10.0)

    def test_accuracy_must_match_counts(self):
        # 200 correct, 0 errors must be 100%, not 50%.
        with self.assertRaises(core.ValidationError):
            self.add(self.user, wpm=40, chars=200, errs=0, secs=60, acc=50)
        # Client-side rounding still passes: 120/122 = 98.36% rounded to 98.4.
        rec = core.normalize_record({
            "mode": "speed", "wpm": 24, "acc": 98.4,
            "chars": 120, "errs": 2, "secs": 60,
        })
        self.assertEqual(rec["acc"], 98.4)


class StreakTests(StoreBase):
    def test_threshold_and_consecutive_days(self):
        now = core.now_ts()
        day = 86400
        # Beijing midnight expressed as an epoch timestamp, then 10:00 Beijing.
        bj_midnight = ((now + 8 * 3600) // day) * day - 8 * 3600
        today_ten = bj_midnight + 10 * 3600
        self.con.execute(
            "INSERT INTO records(user_id,ts,mode,wpm,acc,chars,errs,secs) VALUES(?,?,?,?,?,?,?,?)",
            (self.user["id"], today_ten, "daily", 20, 95, 99, 1, 10))
        self.con.commit()
        self.assertEqual(core.streak_stats(self.con, self.user["id"])["current"], 0)
        self.con.execute(
            "INSERT INTO records(user_id,ts,mode,wpm,acc,chars,errs,secs) VALUES(?,?,?,?,?,?,?,?)",
            (self.user["id"], today_ten + 10, "daily", 20, 95, 1, 0, 2))
        self.con.commit()
        self.assertEqual(core.streak_stats(self.con, self.user["id"])["current"], 1)
        for back in (1, 2, 3):
            self.con.execute(
                "INSERT INTO records(user_id,ts,mode,wpm,acc,chars,errs,secs) VALUES(?,?,?,?,?,?,?,?)",
                (self.user["id"], today_ten - back * day, "daily", 20, 95, 100, 0, 10))
        self.con.commit()
        stats = core.streak_stats(self.con, self.user["id"])
        self.assertEqual(stats["best"], 4)
        self.assertEqual(stats["current"], 4)

    def test_isolated_per_user(self):
        self.con.execute(
            "INSERT INTO records(user_id,ts,mode,wpm,acc,chars,errs,secs) VALUES(?,?,?,?,?,?,?,?)",
            (self.user["id"], core.now_ts(), "daily", 20, 95, 100, 0, 10))
        self.con.commit()
        self.assertEqual(core.streak_stats(self.con, self.other["id"])["today"], 0)


class Sm2Tests(unittest.TestCase):
    def card(self, **kw):
        base = {"ease": 2.5, "interval": 0, "reps": 0, "lapses": 0}
        base.update(kw)
        return base

    def test_good_first_second_then_ease(self):
        first = core.next_schedule(self.card(), "good", 1000)
        self.assertEqual(first["interval_seconds"], 86400)
        self.assertEqual(first["reps"], 1)
        second = core.next_schedule(self.card(ease=2.5, interval=86400, reps=1), "good", 1000)
        self.assertEqual(second["interval_seconds"], 3 * 86400)
        third = core.next_schedule(self.card(ease=2.0, interval=3 * 86400, reps=2), "good", 1000)
        self.assertEqual(third["interval_seconds"], 6 * 86400)

    def test_easy(self):
        first = core.next_schedule(self.card(), "easy", 1000)
        self.assertEqual(first["interval_seconds"], 4 * 86400)
        self.assertEqual(first["ease"], 2.6)
        second = core.next_schedule(self.card(ease=2.6, interval=4 * 86400, reps=1), "easy", 1000)
        self.assertEqual(second["interval_seconds"], 6 * 86400)
        third = core.next_schedule(self.card(ease=2.6, interval=6 * 86400, reps=2), "easy", 1000)
        self.assertAlmostEqual(third["interval_seconds"], 6 * 86400 * 2.6 * 1.15, delta=2)

    def test_again_resets(self):
        out = core.next_schedule(self.card(ease=3.2, interval=40 * 86400, reps=5, lapses=1), "again", 1000)
        self.assertEqual(out["reps"], 0)
        self.assertEqual(out["lapses"], 2)
        self.assertAlmostEqual(out["ease"], 3.0)
        self.assertEqual(out["interval_seconds"], 600)

    def test_caps(self):
        out = core.next_schedule(self.card(ease=3.2, interval=365 * 86400, reps=5), "good", 1000)
        self.assertEqual(out["interval_seconds"], 365 * 86400)
        out2 = core.next_schedule(self.card(ease=3.2, interval=300 * 86400, reps=5), "easy", 1000)
        self.assertEqual(out2["interval_seconds"], 365 * 86400)
        self.assertEqual(out2["ease"], 3.2)

    def test_preview_matches_schedule(self):
        card = self.card(ease=2.2, interval=10 * 86400, reps=3)
        preview = core.sm2_preview(card, 1000)
        for grade, seconds in preview.items():
            self.assertEqual(seconds, core.next_schedule(card, grade, 1000)["interval_seconds"])


class FavouriteTests(StoreBase):
    def test_manual_then_mistake_keeps_progress(self):
        core.add_favorite(self.con, self.user["id"], "abandon", "manual")
        core.grade_card(self.con, self.user["id"], "abandon", "good")
        before = core.favorite_one(self.con, self.user["id"], "abandon")
        self.assertEqual(before["reps"], 1)
        result = core.mistakes_inflow(self.con, self.user["id"], ["abandon", "zebra", "Zebra"])
        self.assertEqual(result, {"added": 1, "updated": 1})
        after = core.favorite_one(self.con, self.user["id"], "abandon")
        self.assertEqual(after["reps"], 1)
        self.assertEqual(after["dueAt"], before["dueAt"])
        self.assertEqual(after["origin"], "manual")
        self.assertEqual(after["mistypes"], 1)
        zebra = core.favorite_one(self.con, self.user["id"], "zebra")
        self.assertEqual(zebra["origin"], "mistyped")
        self.assertEqual(zebra["dueAt"], 0)

    def test_due_and_grade(self):
        core.add_favorite(self.con, self.user["id"], "alpha")
        core.add_favorite(self.con, self.user["id"], "beta")
        self.assertEqual(core.due_cards(self.con, self.user["id"])["due"], 2)
        card = core.grade_card(self.con, self.user["id"], "alpha", "good")
        self.assertEqual(card["reps"], 1)
        self.assertEqual(core.due_cards(self.con, self.user["id"])["due"], 1)
        core.reset_srs(self.con, self.user["id"], "alpha")
        self.assertEqual(core.due_cards(self.con, self.user["id"])["due"], 2)

    def test_missing_word(self):
        with self.assertRaises(core.ValidationError):
            core.grade_card(self.con, self.user["id"], "ghost", "good")

    def test_clear_and_reset(self):
        for word in ("a", "b", "c"):
            core.add_favorite(self.con, self.user["id"], word)
        self.assertEqual(core.reset_srs(self.con, self.user["id"]), 3)
        self.assertEqual(core.delete_favorite(self.con, self.user["id"]), 3)


class KeyErrorTests(StoreBase):
    def test_merge_and_thresholds(self):
        core.merge_keyerrors(self.con, self.user["id"], {"a": [2, 10], "b": [0, 3], " ": [1, 9]})
        core.merge_keyerrors(self.con, self.user["id"], {"a": [1, 5]})
        keys = core.get_keyerrors(self.con, self.user["id"])
        self.assertEqual(keys["a"], {"errs": 3, "hits": 15})
        self.assertEqual(keys["b"], {"errs": 0, "hits": 3})
        self.assertEqual(core.clear_keyerrors(self.con, self.user["id"]), 3)

    def test_rejects_out_of_whitelist(self):
        core.merge_keyerrors(self.con, self.user["id"], {"汉": [1, 1], "ab": [1, 1], "z": [5, 2]})
        keys = core.get_keyerrors(self.con, self.user["id"])
        self.assertEqual(list(keys.keys()), ["z"])
        self.assertEqual(keys["z"], {"errs": 2, "hits": 2})


class CsvTests(StoreBase):
    def test_formula_injection_is_neutralised(self):
        evil = core.create_user(self.con, "evil", "=SUM(A1:A9)", "Passw0rd!", "student")
        self.add(evil, meta={"x": 1})
        self.add(self.user)
        text = core.export_csv(self.con)
        self.assertTrue(text.startswith("\ufeff"))
        self.assertIn("'=SUM(A1:A9)", text)
        self.assertIn("账号,姓名,角色", text)

    def test_quotes_and_newlines(self):
        self.con.execute("UPDATE users SET name=? WHERE id=?", ('A, "B"\nC', self.user["id"]))
        self.con.commit()
        self.add(self.user)
        text = core.export_csv(self.con)
        self.assertIn('"A, ""B""\nC"', text)


class PrefsTests(StoreBase):
    def test_defaults_and_patch(self):
        prefs = core.get_prefs(self.con, self.user["id"])
        self.assertEqual(prefs["theme"], "light")
        out = core.save_prefs(self.con, self.user["id"], {"theme": "dark", "accent": "#123456", "bogus": 1})
        self.assertEqual(out["theme"], "dark")
        self.assertEqual(out["accent"], "#123456")
        self.assertNotIn("bogus", out)
        bad = core.save_prefs(self.con, self.user["id"], {"theme": "neon", "accent": "red"})
        self.assertEqual(bad["theme"], "dark")
        self.assertEqual(bad["accent"], "#123456")

    def test_demo_seed_only_once(self):
        created = core.seed(self.con)
        self.assertEqual(created, [])
        self.assertGreaterEqual(len(core.admin_users(self.con)), 4)


class AdminTests(StoreBase):
    def test_self_protection(self):
        with self.assertRaises(core.ValidationError):
            core.admin_update_user(self.con, self.admin, self.admin["id"], {"disabled": True})
        with self.assertRaises(core.ValidationError):
            core.admin_update_user(self.con, self.admin, self.admin["id"], {"role": "student"})
        with self.assertRaises(core.ValidationError):
            core.admin_delete_user(self.con, self.admin, self.admin["id"])

    def test_update_and_delete(self):
        changed = core.admin_update_user(self.con, self.admin, self.user["id"], {"name": "新名字", "disabled": True})
        self.assertEqual(changed["name"], "新名字")
        self.assertTrue(changed["disabled"])
        core.admin_delete_user(self.con, self.admin, self.user["id"])
        self.assertIsNone(core.get_user(self.con, self.user["id"]))

    def test_overview_and_leaderboard(self):
        self.add(self.user, wpm=70, chars=700, secs=60)
        self.add(self.other, wpm=50, chars=500, secs=60)
        overview = core.student_overview(self.con)
        self.assertEqual(len(overview), 2)
        board = core.leaderboard(self.con)
        self.assertEqual(board[0]["username"], "alice")


if __name__ == "__main__":
    unittest.main(verbosity=2)
