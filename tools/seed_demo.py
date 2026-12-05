#!/usr/bin/env python3
"""Seed a believable demo history for student01 (idempotent).

Run only on a fresh/demo database:
    python3 tools/seed_demo.py --db /root/tempo/data/tempo.db
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))
import core  # noqa: E402

DAY = 86400


def beijing_midnight(ts=None):
    now = core.now_ts() if ts is None else ts
    return ((now + 8 * 3600) // DAY) * DAY - 8 * 3600


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=str(ROOT / "app" / "data" / "tempo.db"))
    args = ap.parse_args()
    con = core.connect(args.db)
    core.init_db(con)
    student = core.get_user_by_name(con, "student01")
    if not student:
        raise SystemExit("student01 missing; start the server first to seed accounts")
    existing = con.execute("SELECT count(*) c FROM records WHERE user_id=?", (student["id"],)).fetchone()["c"]
    if existing:
        print(f"student01 already has {existing} records; skip")
        return 0
    midnight = beijing_midnight()
    now = core.now_ts()
    plan = [
        (0, 10 * 3600, "daily", "教育学习 · 10 词", "教育学习", 38.4, 97.2, 142, 4, 64,
         {"kind": "daily", "topic": "education", "size": 10}),
        (0, 21 * 3600, "sentence", "每日一句 · 消费", "每日一句", 35.2, 98.1, 58, 1, 32,
         {"kind": "sentence"}),
        (1, 9 * 3600 + 20 * 60, "speed", "1:00 · 阅读文章", "剑13 Test 1 · Reading Passage 1", 41.8, 96.4, 201, 7, 60,
         {"kind": "speed", "duration": 60}),
        (1, 20 * 3600, "course", "初级单字 · 01", "学术高频词", 33.5, 95.0, 180, 9, 75,
         {"kind": "course", "batchId": "basic-01"}),
        (2, 19 * 3600, "daily", "环境生态 · 10 词", "环境生态", 36.9, 96.8, 151, 5, 62,
         {"kind": "daily", "topic": "environment", "size": 10}),
        (3, 21 * 3600, "speed", "1:00 · 听力原文", "剑17 Test 2 · Listening Section 1", 44.2, 97.4, 226, 6, 60,
         {"kind": "speed", "duration": 60}),
        (4, 18 * 3600, "sentence", "每日一句 · 科技", "每日一句", 34.8, 98.4, 57, 1, 30,
         {"kind": "sentence"}),
        (4, 12 * 3600, "daily", "科技媒体 · 10 词", "科技媒体", 35.6, 96.1, 138, 5, 58,
         {"kind": "daily", "topic": "technology", "size": 10}),
        (5, 20 * 3600, "course", "初级单字 · 02", "学术高频词", 32.7, 94.6, 174, 10, 78,
         {"kind": "course", "batchId": "basic-02"}),
    ]
    for days_ago, seconds, mode, label, material, wpm, acc, chars, errs, secs, meta in plan:
        ts = (now - 1800) if days_ago == 0 else midnight - days_ago * DAY + seconds
        con.execute(
            "INSERT INTO records(user_id,ts,mode,label,material,wpm,acc,chars,errs,skipped,secs,meta) "
            "VALUES(?,?,?,?,?,?,?,?,?,0,?,?)",
            (student["id"], ts, mode, label, material, wpm, acc, chars, errs, secs,
             json.dumps(meta, ensure_ascii=False)),
        )
    favorites = [
        ("abandon", "manual", 0, 2.5, 86400, 1, 0, now - 600, now - 2 * DAY),
        ("sustainable", "mistyped", 2, 2.3, 3 * DAY, 2, 0, now - 3 * DAY, now - 4 * DAY),
        ("allocate", "mistyped", 1, 2.7, 4 * DAY, 1, 0, now + 2 * DAY, now - DAY),
        ("curriculum", "manual", 0, 2.5, 0, 0, 0, 0, 0),
        ("emission", "mistyped", 3, 2.1, 6 * DAY, 3, 1, now - 10 * 60, now - 3 * DAY),
        ("infrastructure", "manual", 0, 2.5, 0, 0, 0, 0, 0),
    ]
    for word, origin, mistypes, ease, interval, reps, lapses, due, last in favorites:
        con.execute(
            "INSERT OR IGNORE INTO favorites(user_id,word,created_at,origin,mistypes,ease,interval,reps,lapses,due_at,last_review) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (student["id"], word, now - 6 * DAY, origin, mistypes, ease, interval, reps, lapses, due, last),
        )
    keys = {"t": [9, 70], "r": [7, 90], "e": [6, 120], ";": [5, 30], "c": [4, 60], "m": [3, 50], " ": [8, 240]}
    for ch, (errs, hits) in keys.items():
        con.execute(
            "INSERT INTO keyerrors(user_id,ch,errs,hits) VALUES(?,?,?,?) "
            "ON CONFLICT(user_id,ch) DO UPDATE SET errs=excluded.errs, hits=excluded.hits",
            (student["id"], ch, errs, hits),
        )
    con.execute(
        "INSERT INTO prefs(user_id,json,updated_at) VALUES(?,?,?) "
        "ON CONFLICT(user_id) DO UPDATE SET json=excluded.json",
        (student["id"], json.dumps(core.DEFAULT_PREFS, ensure_ascii=False), now),
    )
    con.commit()
    print(f"seeded {len(plan)} records, {len(favorites)} favourites, {len(keys)} keys for student01")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
