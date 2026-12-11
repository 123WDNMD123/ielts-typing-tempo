"""Tempo · IELTS typing desk — domain and persistence layer.

Everything that must survive a restart lives in SQLite: accounts, sessions,
records, favourites/SRS state, preferences and key-error statistics.  The HTTP
layer in server.py is deliberately thin so this module can be unit-tested
without sockets.
"""
from __future__ import annotations

import csv
import hashlib
import hmac
import html
import io
import json
import os
import re
import secrets
import sqlite3
import time
from datetime import datetime, timedelta, timezone

BEIJING = timezone(timedelta(hours=8))
STREAK_MIN_CHARS = 100
SRS_MIN_EASE = 1.3
SRS_MAX_EASE = 3.2
SRS_MAX_INTERVAL = 365 * 86400
SRS_AGAIN_DELAY = 10 * 60
DAY = 86400

# ---------------------------------------------------------------- score guard
# The client is never trusted for WPM/accuracy: both are re-derived from the
# raw counters (chars / errs / secs) before a record is stored.  The frontend
# (static/js/typing.js) defines WPM = correct/5/minutes and
# accuracy = correct/(correct+errors)*100, with seconds rounded to >= 1.
WPM_HARD_CAP = 300.0
WPM_TOLERANCE_RATIO = 1.25
WPM_TOLERANCE_SLACK = 20.0
ACCURACY_TOLERANCE = 5.0

USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,24}$")
ROLES = ("student", "teacher", "admin")
MODES = ("daily", "sentence", "speed", "course", "corpus", "review")
ORIGINS = ("manual", "mistyped")

DEFAULT_PREFS = {
    "theme": "light",
    "accent": "#bf4a2b",
    "motion": "full",
    "sound": True,
    "soundStyle": "soft",
    "soundVolume": 0.32,
    "autoSpeak": False,
    "ignoreCase": True,
    "skipPunct": True,
    "halfFocus": True,
    "keyboardHint": True,
    "keyView": "fingers",
}


class ValidationError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def now_ts():
    return int(time.time())


def connect(db_path):
    con = sqlite3.connect(db_path, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA busy_timeout=5000")
    return con


SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'student',
  pw_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS records(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  mode TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  material TEXT NOT NULL DEFAULT '',
  wpm REAL NOT NULL DEFAULT 0,
  acc REAL NOT NULL DEFAULT 0,
  chars INTEGER NOT NULL DEFAULT 0,
  errs INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  secs INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_records_user ON records(user_id, ts DESC);
CREATE TABLE IF NOT EXISTS favorites(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  origin TEXT NOT NULL DEFAULT 'manual',
  mistypes INTEGER NOT NULL DEFAULT 0,
  ease REAL NOT NULL DEFAULT 2.5,
  interval REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER NOT NULL DEFAULT 0,
  last_review INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, word)
);
CREATE INDEX IF NOT EXISTS idx_fav_due ON favorites(user_id, due_at);
CREATE TABLE IF NOT EXISTS prefs(
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS keyerrors(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ch TEXT NOT NULL,
  errs INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, ch)
);
"""


def init_db(con):
    con.executescript(SCHEMA)
    con.commit()


# ---------------------------------------------------------------- passwords
def pbkdf2_rounds() -> int:
    """PBKDF2 is deliberately slow; some emulated hosts are 100x slower than a
    normal server, so tests may lower it through the environment."""
    try:
        return max(2000, int(os.environ.get("TEMPO_PBKDF2_ROUNDS", "210000")))
    except ValueError:
        return 210_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    rounds = pbkdf2_rounds()
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), rounds)
    return f"pbkdf2_sha256${rounds}${salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    # Never let a non-string password reach .encode(); callers treat this as a
    # failed verification instead of leaking an AttributeError as a 500.
    if not isinstance(password, str):
        return False
    try:
        algo, rounds, salt, digest = stored.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        got = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), int(rounds))
        return hmac.compare_digest(got.hex(), digest)
    except (ValueError, TypeError):
        return False


# ---------------------------------------------------------------- users/auth
def validate_name(name):
    name = (name or "").strip()
    if not 1 <= len(name) <= 24:
        raise ValidationError("name_invalid", "姓名需为 1–24 个字符")
    if any(ord(c) < 32 for c in name):
        raise ValidationError("name_invalid", "姓名包含不可见字符")
    return name


def validate_username(username):
    username = (username or "").strip()
    if not USERNAME_RE.match(username):
        raise ValidationError("username_invalid", "账号需为 3–24 位字母、数字或下划线")
    return username


def validate_password(password):
    if not isinstance(password, str) or len(password) < 8:
        raise ValidationError("password_weak", "密码至少 8 个字符")
    if len(password) > 128:
        raise ValidationError("password_weak", "密码过长")
    return password


def get_user_by_name(con, username):
    return con.execute("SELECT * FROM users WHERE username=? COLLATE NOCASE", (username,)).fetchone()


def get_user(con, user_id):
    return con.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()


def create_user(con, username, name, password, role="student"):
    username = validate_username(username)
    name = validate_name(name)
    validate_password(password)
    if role not in ROLES:
        raise ValidationError("role_invalid", "角色不合法")
    now = now_ts()
    try:
        cur = con.execute(
            "INSERT INTO users(username,name,role,pw_hash,created_at,disabled) VALUES(?,?,?,?,?,0)",
            (username, name, role, hash_password(password), now),
        )
    except sqlite3.IntegrityError:
        raise ValidationError("username_taken", "该账号已被使用")
    con.commit()
    return get_user(con, cur.lastrowid)


def authenticate(con, username, password):
    # Bad credential types are a normal 401, never a server error.
    if not isinstance(username, str) or not isinstance(password, str):
        raise ValidationError("bad_credentials", "账号或密码不正确")
    user = get_user_by_name(con, username)
    if not user or not verify_password(password, user["pw_hash"]):
        raise ValidationError("bad_credentials", "账号或密码不正确")
    if user["disabled"]:
        raise ValidationError("disabled", "该账号已被停用，请联系管理员")
    return user


def create_session(con, user_id, days=30):
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    now = now_ts()
    con.execute(
        "INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)",
        (digest, user_id, now, now + days * DAY),
    )
    con.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
    con.commit()
    return token


def resolve_session(con, token):
    if not token:
        return None
    digest = hashlib.sha256(token.encode()).hexdigest()
    now = now_ts()
    row = con.execute(
        "SELECT u.*, s.expires_at AS session_expires FROM sessions s JOIN users u ON u.id=s.user_id "
        "WHERE s.token_hash=? AND s.expires_at>?",
        (digest, now),
    ).fetchone()
    if not row:
        return None
    if row["disabled"]:
        return None
    # Sliding expiry, refreshed at most once a day.
    if row["session_expires"] - now < 25 * DAY:
        con.execute("UPDATE sessions SET expires_at=? WHERE token_hash=?", (now + 30 * DAY, digest))
        con.commit()
    return row


def drop_session(con, token):
    if not token:
        return
    digest = hashlib.sha256(token.encode()).hexdigest()
    con.execute("DELETE FROM sessions WHERE token_hash=?", (digest,))
    con.commit()


def public_user(row):
    return {
        "id": row["id"],
        "username": row["username"],
        "name": row["name"],
        "role": row["role"],
        "createdAt": row["created_at"],
        "disabled": bool(row["disabled"]),
    }


def update_profile(con, user_id, name):
    name = validate_name(name)
    con.execute("UPDATE users SET name=? WHERE id=?", (name, user_id))
    con.commit()
    return get_user(con, user_id)


def change_password(con, user_id, old, new):
    user = get_user(con, user_id)
    if not user or not isinstance(old, str) or not verify_password(old, user["pw_hash"]):
        raise ValidationError("bad_old_password", "当前密码不正确")
    validate_password(new)
    con.execute("UPDATE users SET pw_hash=? WHERE id=?", (hash_password(new), user_id))
    con.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
    con.commit()


# ---------------------------------------------------------------- records
def _num(value, name, lo, hi, integer=False):
    try:
        v = float(value)
    except (TypeError, ValueError):
        raise ValidationError("invalid_record", f"{name} 不是数字")
    if v != v or v in (float("inf"), float("-inf")):
        raise ValidationError("invalid_record", f"{name} 不是有限数字")
    if v < lo or v > hi:
        raise ValidationError("invalid_record", f"{name} 超出范围")
    return int(round(v)) if integer else round(v, 2)


def normalize_record(payload):
    if not isinstance(payload, dict):
        raise ValidationError("invalid_record", "成绩格式不正确")
    mode = payload.get("mode")
    if mode not in MODES:
        raise ValidationError("invalid_record", "练习类型不合法")
    label = str(payload.get("label") or "")[:80]
    material = str(payload.get("material") or "")[:120]
    meta = payload.get("meta") or {}
    if not isinstance(meta, dict):
        meta = {}
    meta = json.dumps(meta, ensure_ascii=False)[:2000]
    rec = {
        "mode": mode,
        "label": label,
        "material": material,
        "wpm": _num(payload.get("wpm", 0), "WPM", 0, WPM_HARD_CAP),
        "acc": _num(payload.get("acc", 0), "准确率", 0, 100),
        "chars": _num(payload.get("chars", 0), "正确字符", 0, 200000, True),
        "errs": _num(payload.get("errs", 0), "错误数", 0, 200000, True),
        "skipped": _num(payload.get("skipped", 0), "跳过数", 0, 999, True),
        "secs": _num(payload.get("secs", 0), "用时", 0, 7200, True),
        "meta": meta,
    }
    if (rec["chars"] <= 0 and rec["errs"] <= 0) or rec["secs"] <= 0:
        raise ValidationError("invalid_record", "空成绩不保存")
    # 300 WPM is already far beyond human typing (~25 correct chars/second);
    # reject values at or above the cap outright instead of trusting the client.
    if rec["wpm"] >= WPM_HARD_CAP:
        raise ValidationError("invalid_record", "WPM 超出可信范围")
    # WPM must be explainable by the raw counters.  The client rounds secs to an
    # integer (and clamps it to >= 1), so allow a generous upward margin to avoid
    # false positives for short sessions.
    expected_wpm = rec["chars"] / 5 / (rec["secs"] / 60)
    if rec["wpm"] > expected_wpm * WPM_TOLERANCE_RATIO + WPM_TOLERANCE_SLACK:
        raise ValidationError("invalid_record", "WPM 与字符数/用时不一致")
    # Accuracy follows the frontend formula exactly: correct/(correct+errors).
    # Only validate a value the client actually sent; a missing accuracy cannot
    # inflate a score and keeps older/minimal payloads working.  The small slack
    # absorbs one-decimal rounding in the client payload.
    if "acc" in payload:
        total_keystrokes = rec["chars"] + rec["errs"]
        expected_acc = rec["chars"] / total_keystrokes * 100 if total_keystrokes else 100.0
        if abs(rec["acc"] - expected_acc) > ACCURACY_TOLERANCE:
            raise ValidationError("invalid_record", "准确率与正确字符/错误数不一致")
    return rec


def previous_best(con, user_id, mode=None):
    sql = "SELECT MAX(wpm) AS best FROM records WHERE user_id=?"
    args = [user_id]
    if mode:
        sql += " AND mode=?"
        args.append(mode)
    row = con.execute(sql, args).fetchone()
    return float(row["best"] or 0)


def add_record(con, user_id, payload):
    rec = normalize_record(payload)
    best = previous_best(con, user_id)
    now = now_ts()
    cur = con.execute(
        "INSERT INTO records(user_id,ts,mode,label,material,wpm,acc,chars,errs,skipped,secs,meta) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (user_id, now, rec["mode"], rec["label"], rec["material"], rec["wpm"], rec["acc"],
         rec["chars"], rec["errs"], rec["skipped"], rec["secs"], rec["meta"]),
    )
    con.commit()
    is_best = rec["wpm"] > best
    return {
        "id": cur.lastrowid,
        "ts": now,
        "isBest": is_best,
        "previousBest": round(best, 1),
        "record": {**rec, "ts": now},
    }


def list_records(con, user_id, limit=60):
    limit = max(1, min(int(limit or 60), 200))
    rows = con.execute(
        "SELECT id,ts,mode,label,material,wpm,acc,chars,errs,skipped,secs,meta FROM records "
        "WHERE user_id=? ORDER BY ts DESC, id DESC LIMIT ?",
        (user_id, limit),
    ).fetchall()
    out = []
    for r in rows:
        item = dict(r)
        try:
            item["meta"] = json.loads(item.get("meta") or "{}")
        except (TypeError, ValueError):
            item["meta"] = {}
        out.append(item)
    return out


def clear_records(con, user_id):
    cur = con.execute("DELETE FROM records WHERE user_id=?", (user_id,))
    con.commit()
    return cur.rowcount


def beijing_day(ts):
    return datetime.fromtimestamp(ts, BEIJING).strftime("%Y-%m-%d")


def streak_stats(con, user_id):
    """Consecutive Beijing-time days with >=100 correct characters."""
    rows = con.execute(
        "SELECT ts, chars FROM records WHERE user_id=? ORDER BY ts", (user_id,)
    ).fetchall()
    by_day = {}
    for r in rows:
        d = beijing_day(r["ts"])
        by_day[d] = by_day.get(d, 0) + int(r["chars"] or 0)
    days = sorted(d for d, chars in by_day.items() if chars >= STREAK_MIN_CHARS)
    if not days:
        return {"current": 0, "best": 0, "today": 0, "days": [], "threshold": STREAK_MIN_CHARS}
    best = run = 1
    for prev, cur in zip(days, days[1:]):
        run = run + 1 if (_parse_day(cur) - _parse_day(prev)).days == 1 else 1
        best = max(best, run)
    today = beijing_day(now_ts())
    yesterday = beijing_day(now_ts() - DAY)
    current = 0
    anchor = today if today in days else (yesterday if yesterday in days else None)
    if anchor:
        idx = days.index(anchor)
        current = 1
        while idx - 1 >= 0 and (_parse_day(days[idx]) - _parse_day(days[idx - 1])).days == 1:
            current += 1
            idx -= 1
    return {
        "current": current,
        "best": best,
        "today": by_day.get(today, 0),
        "threshold": STREAK_MIN_CHARS,
        "days": days[-90:],
    }


def _parse_day(s):
    return datetime.strptime(s, "%Y-%m-%d").date()


def summary(con, user_id):
    rows = con.execute(
        "SELECT mode, count(*) n, max(wpm) best_wpm, avg(wpm) avg_wpm, avg(acc) avg_acc, "
        "sum(chars) chars, sum(secs) secs, max(ts) last_ts FROM records WHERE user_id=? GROUP BY mode",
        (user_id,),
    ).fetchall()
    totals = con.execute(
        "SELECT count(*) n, coalesce(sum(chars),0) chars, coalesce(sum(secs),0) secs, "
        "coalesce(sum(errs),0) errs, max(wpm) best_wpm, avg(acc) avg_acc FROM records WHERE user_id=?",
        (user_id,),
    ).fetchone()
    by_mode = {r["mode"]: dict(r) for r in rows}
    recent = con.execute(
        "SELECT wpm, acc, chars, ts FROM records WHERE user_id=? ORDER BY ts DESC LIMIT 30", (user_id,)
    ).fetchall()
    return {
        "total": {
            "sessions": totals["n"],
            "chars": int(totals["chars"]),
            "secs": int(totals["secs"]),
            "errs": int(totals["errs"]),
            "bestWpm": round(float(totals["best_wpm"] or 0), 1),
            "avgAcc": round(float(totals["avg_acc"] or 0), 1),
        },
        "byMode": by_mode,
        "recent": [dict(r) for r in recent],
        "streak": streak_stats(con, user_id),
    }


# ---------------------------------------------------------------- prefs
def clean_prefs(raw):
    if not isinstance(raw, dict):
        raise ValidationError("prefs_invalid", "偏好格式不正确")
    out = {}
    if raw.get("theme") in ("light", "dark"):
        out["theme"] = raw["theme"]
    if isinstance(raw.get("accent"), str) and re.match(r"^#[0-9a-fA-F]{6}$", raw["accent"]):
        out["accent"] = raw["accent"].lower()
    if raw.get("motion") in ("full", "lite", "off"):
        out["motion"] = raw["motion"]
    for key in ("sound", "autoSpeak", "ignoreCase", "skipPunct", "halfFocus", "keyboardHint"):
        if key in raw:
            out[key] = bool(raw[key])
    if raw.get("soundStyle") in ("soft", "mechanical", "typewriter"):
        out["soundStyle"] = raw["soundStyle"]
    if "soundVolume" in raw:
        try:
            v = float(raw["soundVolume"])
        except (TypeError, ValueError):
            v = 0.32
        out["soundVolume"] = max(0.0, min(1.0, round(v, 2)))
    if raw.get("keyView") in ("fingers", "heat"):
        out["keyView"] = raw["keyView"]
    return out


def get_prefs(con, user_id):
    row = con.execute("SELECT json FROM prefs WHERE user_id=?", (user_id,)).fetchone()
    prefs = dict(DEFAULT_PREFS)
    if row:
        try:
            prefs.update(json.loads(row["json"]))
        except (ValueError, TypeError):
            pass
    return prefs


def save_prefs(con, user_id, raw):
    patch = clean_prefs(raw)
    prefs = get_prefs(con, user_id)
    prefs.update(patch)
    con.execute(
        "INSERT INTO prefs(user_id,json,updated_at) VALUES(?,?,?) "
        "ON CONFLICT(user_id) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at",
        (user_id, json.dumps(prefs, ensure_ascii=False), now_ts()),
    )
    con.commit()
    return prefs


# ---------------------------------------------------------------- favourites / SRS
def normalize_word(word):
    # Favourites are keyed by the word itself; normalise case so "Zebra" and
    # "zebra" can never become two scheduling records for the same word.
    word = str(word or "").strip().lower()
    if not 1 <= len(word) <= 80:
        raise ValidationError("word_invalid", "单词格式不正确")
    return word


def fav_row(row, with_meta=False):
    data = {
        "word": row["word"],
        "createdAt": row["created_at"],
        "origin": row["origin"],
        "mistypes": row["mistypes"],
        "ease": round(float(row["ease"]), 2),
        "interval": round(float(row["interval"]), 2),
        "reps": row["reps"],
        "lapses": row["lapses"],
        "dueAt": row["due_at"],
        "lastReview": row["last_review"],
    }
    if with_meta:
        data["due"] = row["due_at"] <= now_ts()
    return data


def list_favorites(con, user_id, source="all", q=""):
    sql = "SELECT * FROM favorites WHERE user_id=?"
    args = [user_id]
    if source in ("manual", "mistyped"):
        sql += " AND origin=?"
        args.append(source)
    if q:
        sql += " AND word LIKE ?"
        args.append("%" + q.replace("%", "").replace("_", "") + "%")
    sql += " ORDER BY due_at ASC, created_at DESC"
    rows = con.execute(sql, args).fetchall()
    return [fav_row(r, with_meta=True) for r in rows]


def add_favorite(con, user_id, word, origin="manual"):
    word = normalize_word(word)
    if origin not in ORIGINS:
        raise ValidationError("origin_invalid", "来源不合法")
    now = now_ts()
    con.execute(
        "INSERT INTO favorites(user_id,word,created_at,origin,due_at) VALUES(?,?,?,?,0) "
        "ON CONFLICT(user_id,word) DO NOTHING",
        (user_id, word, now, origin),
    )
    con.commit()
    return favorite_one(con, user_id, word)


def favorite_one(con, user_id, word):
    row = con.execute("SELECT * FROM favorites WHERE user_id=? AND word=?", (user_id, word)).fetchone()
    return fav_row(row, with_meta=True) if row else None


def delete_favorite(con, user_id, word=None):
    if word:
        cur = con.execute("DELETE FROM favorites WHERE user_id=? AND word=?", (user_id, normalize_word(word)))
    else:
        cur = con.execute("DELETE FROM favorites WHERE user_id=?", (user_id,))
    con.commit()
    return cur.rowcount


def reset_srs(con, user_id, word=None):
    fields = "ease=2.5, interval=0, reps=0, lapses=0, due_at=0, last_review=0"
    if word:
        cur = con.execute(f"UPDATE favorites SET {fields} WHERE user_id=? AND word=?",
                          (user_id, normalize_word(word)))
    else:
        cur = con.execute(f"UPDATE favorites SET {fields} WHERE user_id=?", (user_id,))
    con.commit()
    return cur.rowcount


def mistakes_inflow(con, user_id, words):
    """Wrong words flow back into the notebook without disturbing existing SRS state."""
    if not isinstance(words, list):
        raise ValidationError("words_invalid", "错词列表格式不正确")
    clean = []
    seen = set()
    for w in words[:200]:
        try:
            w = normalize_word(w)
        except ValidationError:
            continue
        key = w.lower()
        if key not in seen:
            seen.add(key)
            clean.append(w)
    now = now_ts()
    added = updated = 0
    for word in clean:
        row = con.execute("SELECT 1 FROM favorites WHERE user_id=? AND word=?", (user_id, word)).fetchone()
        if row:
            con.execute("UPDATE favorites SET mistypes=mistypes+1 WHERE user_id=? AND word=?", (user_id, word))
            updated += 1
        else:
            con.execute(
                "INSERT INTO favorites(user_id,word,created_at,origin,due_at) VALUES(?,?,?,?,0)",
                (user_id, word, now, "mistyped"),
            )
            added += 1
    con.commit()
    return {"added": added, "updated": updated}


def sm2_preview(card, now=None):
    now = now if now is not None else now_ts()
    return {g: next_schedule(card, g, now)["interval_seconds"] for g in ("again", "hard", "good", "easy")}


def next_schedule(card, grade, now=None):
    """Simplified SM-2 as specified by the product brief.

    card is a mapping with ease / interval / reps / lapses.  Returns the next
    state plus the interval in seconds.  Pure function: safe to preview.
    """
    now = now or now_ts()
    ease = float(card["ease"])
    interval = float(card["interval"])
    reps = int(card["reps"])
    lapses = int(card["lapses"])
    if grade == "again":
        reps = 0
        lapses += 1
        ease = max(SRS_MIN_EASE, ease - 0.2)
        secs = SRS_AGAIN_DELAY
    elif grade in ("hard", "good"):
        if reps == 0:
            interval = DAY
        elif reps == 1:
            interval = 3 * DAY
        else:
            interval = interval * ease
        reps += 1
        secs = interval
    elif grade == "easy":
        if reps == 0:
            interval = 4 * DAY
        elif reps == 1:
            interval = 6 * DAY
        else:
            interval = interval * ease * 1.15
        ease = min(SRS_MAX_EASE, ease + 0.1)
        reps += 1
        secs = interval
    else:
        raise ValidationError("grade_invalid", "自评档位不合法")
    secs = min(secs, SRS_MAX_INTERVAL)
    interval = min(interval, SRS_MAX_INTERVAL)
    return {
        "ease": round(ease, 2),
        "interval": round(interval, 2),
        "reps": reps,
        "lapses": lapses,
        "due_at": now + int(secs),
        "last_review": now,
        "interval_seconds": int(secs),
    }


def due_cards(con, user_id, limit=20):
    now = now_ts()
    limit = max(1, min(int(limit or 20), 100))
    rows = con.execute(
        "SELECT * FROM favorites WHERE user_id=? AND due_at<=? ORDER BY due_at ASC, created_at ASC LIMIT ?",
        (user_id, now, limit),
    ).fetchall()
    total = con.execute(
        "SELECT count(*) c FROM favorites WHERE user_id=? AND due_at<=?", (user_id, now)
    ).fetchone()["c"]
    cards = []
    for r in rows:
        card = fav_row(r)
        card["preview"] = sm2_preview(r, now)
        cards.append(card)
    return {"cards": cards, "due": total}


def grade_card(con, user_id, word, grade):
    word = normalize_word(word)
    row = con.execute("SELECT * FROM favorites WHERE user_id=? AND word=?", (user_id, word)).fetchone()
    if not row:
        raise ValidationError("not_found", "生词本里没有这个词")
    nxt = next_schedule(row, grade)
    con.execute(
        "UPDATE favorites SET ease=?, interval=?, reps=?, lapses=?, due_at=?, last_review=? "
        "WHERE user_id=? AND word=?",
        (nxt["ease"], nxt["interval"], nxt["reps"], nxt["lapses"], nxt["due_at"],
         nxt["last_review"], user_id, word),
    )
    con.commit()
    out = favorite_one(con, user_id, word)
    out["grade"] = grade
    out["intervalSeconds"] = nxt["interval_seconds"]
    return out


def review_state(con, user_id):
    now = now_ts()
    total = con.execute("SELECT count(*) c FROM favorites WHERE user_id=?", (user_id,)).fetchone()["c"]
    due = con.execute(
        "SELECT count(*) c FROM favorites WHERE user_id=? AND due_at<=?", (user_id, now)
    ).fetchone()["c"]
    learned = con.execute("SELECT count(*) c FROM favorites WHERE user_id=? AND reps>0", (user_id,)).fetchone()["c"]
    return {"total": total, "due": due, "learned": learned}


# ---------------------------------------------------------------- key errors
KEY_WHITELIST = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`-=[]\\;',./ !@#$%^&*()_+{}|:\"<>?~")


def merge_keyerrors(con, user_id, items):
    if not isinstance(items, dict):
        raise ValidationError("keyerrors_invalid", "键位统计格式不正确")
    cleaned = []
    for ch, pair in list(items.items())[:128]:
        if not isinstance(ch, str) or len(ch) != 1 or ch not in KEY_WHITELIST:
            continue
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            continue
        try:
            errs, hits = int(pair[0]), int(pair[1])
        except (TypeError, ValueError):
            continue
        if errs < 0 or hits < 0 or errs > 1_000_000 or hits > 1_000_000:
            continue
        if errs > hits:
            errs = hits
        cleaned.append((ch, errs, hits))
    for ch, errs, hits in cleaned:
        con.execute(
            "INSERT INTO keyerrors(user_id,ch,errs,hits) VALUES(?,?,?,?) "
            "ON CONFLICT(user_id,ch) DO UPDATE SET errs=errs+excluded.errs, hits=hits+excluded.hits",
            (user_id, ch, errs, hits),
        )
    con.commit()
    return len(cleaned)


def get_keyerrors(con, user_id):
    rows = con.execute("SELECT ch,errs,hits FROM keyerrors WHERE user_id=?", (user_id,)).fetchall()
    return {r["ch"]: {"errs": r["errs"], "hits": r["hits"]} for r in rows}


def clear_keyerrors(con, user_id):
    cur = con.execute("DELETE FROM keyerrors WHERE user_id=?", (user_id,))
    con.commit()
    return cur.rowcount


# ---------------------------------------------------------------- teacher/admin
def student_overview(con):
    rows = con.execute(
        "SELECT u.id,u.username,u.name,u.disabled,u.created_at,"
        "count(r.id) n, max(r.wpm) best_wpm, avg(r.acc) avg_acc, coalesce(sum(r.chars),0) chars, max(r.ts) last_ts "
        "FROM users u LEFT JOIN records r ON r.user_id=u.id "
        "WHERE u.role='student' GROUP BY u.id ORDER BY best_wpm DESC, u.name",
    ).fetchall()
    out = []
    for r in rows:
        item = dict(r)
        item["avg_acc"] = round(float(item["avg_acc"] or 0), 1)
        item["best_wpm"] = round(float(item["best_wpm"] or 0), 1)
        item["active7"] = 0
        out.append(item)
    if out:
        week = now_ts() - 7 * DAY
        active = con.execute(
            "SELECT DISTINCT user_id FROM records WHERE ts>=?", (week,)
        ).fetchall()
        ids = {a["user_id"] for a in active}
        for item in out:
            item["active7"] = 1 if item["id"] in ids else 0
    return out


def leaderboard(con, limit=20):
    rows = con.execute(
        "SELECT u.id,u.name,u.username,max(r.wpm) best,avg(r.acc) acc,count(r.id) n "
        "FROM users u JOIN records r ON r.user_id=u.id WHERE u.role='student' AND u.disabled=0 "
        "GROUP BY u.id ORDER BY best DESC, acc DESC LIMIT ?",
        (max(1, min(limit, 100)),),
    ).fetchall()
    return [dict(r) for r in rows]


def admin_users(con):
    rows = con.execute("SELECT * FROM users ORDER BY role, username").fetchall()
    return [public_user(r) for r in rows]


def admin_update_user(con, actor, user_id, patch):
    target = get_user(con, user_id)
    if not target:
        raise ValidationError("not_found", "账号不存在")
    if "name" in patch:
        con.execute("UPDATE users SET name=? WHERE id=?", (validate_name(patch["name"]), user_id))
    if "role" in patch:
        if patch["role"] not in ROLES:
            raise ValidationError("role_invalid", "角色不合法")
        if target["id"] == actor["id"] and patch["role"] != "admin":
            raise ValidationError("self_role", "不能取消自己的管理员角色")
        con.execute("UPDATE users SET role=? WHERE id=?", (patch["role"], user_id))
    if "disabled" in patch:
        disabled = 1 if patch["disabled"] else 0
        if target["id"] == actor["id"] and disabled:
            raise ValidationError("self_disable", "不能停用自己的账号")
        con.execute("UPDATE users SET disabled=? WHERE id=?", (disabled, user_id))
        if disabled:
            con.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
    if "password" in patch:
        con.execute("UPDATE users SET pw_hash=? WHERE id=?", (hash_password(validate_password(patch["password"])), user_id))
        con.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
    con.commit()
    return public_user(get_user(con, user_id))


def admin_delete_user(con, actor, user_id):
    target = get_user(con, user_id)
    if not target:
        raise ValidationError("not_found", "账号不存在")
    if target["id"] == actor["id"]:
        raise ValidationError("self_delete", "不能删除自己的账号")
    con.execute("DELETE FROM users WHERE id=?", (user_id,))
    con.commit()
    return True


CSV_FORMULA_PREFIX = ("=", "+", "-", "@", "\t", "\r")


def csv_safe(value):
    text = "" if value is None else str(value)
    if text[:1] in CSV_FORMULA_PREFIX:
        text = "'" + text
    return text


def export_csv(con):
    rows = con.execute(
        "SELECT u.username,u.name,u.role,r.ts,r.mode,r.label,r.material,r.wpm,r.acc,r.chars,r.errs,r.skipped,r.secs "
        "FROM records r JOIN users u ON u.id=r.user_id ORDER BY r.ts DESC"
    ).fetchall()
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(["账号", "姓名", "角色", "时间", "练习类型", "标签", "素材", "WPM", "准确率%",
                     "正确字符", "错误数", "跳过数", "用时(秒)"])
    for r in rows:
        writer.writerow([
            csv_safe(r["username"]), csv_safe(r["name"]), csv_safe(r["role"]),
            datetime.fromtimestamp(r["ts"], BEIJING).strftime("%Y-%m-%d %H:%M:%S"),
            csv_safe(r["mode"]), csv_safe(r["label"]), csv_safe(r["material"]),
            r["wpm"], r["acc"], r["chars"], r["errs"], r["skipped"], r["secs"],
        ])
    return "\ufeff" + buf.getvalue()


# ---------------------------------------------------------------- bootstrap
DEMO_ACCOUNTS = [
    ("student01", "林小满", "Tempo-2026!", "student"),
    ("teacher01", "陈老师", "Tempo-2026!", "teacher"),
    ("admin01", "管理员", "Tempo-2026!", "admin"),
]


def seed(con, demo=True):
    init_db(con)
    if not demo:
        return []
    created = []
    if con.execute("SELECT count(*) c FROM users").fetchone()["c"] == 0:
        for username, name, password, role in DEMO_ACCOUNTS:
            create_user(con, username, name, password, role)
            created.append(username)
    return created
