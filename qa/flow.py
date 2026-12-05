#!/usr/bin/env python3
"""Real-browser core flow QA: daily round → save → reload, speed start/exit,
SM-2 review, teacher and admin surfaces.  Run on the deployment host."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:8200")
SHOTS = Path(os.environ.get("SHOTS", "/root/tempo/app/static/qa"))
SHOTS.mkdir(parents=True, exist_ok=True)
results = []


def rec(name, ok, detail):
    results.append({"case": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False), flush=True)


def api_login(ctx, username="student01", password="Tempo-2026!"):
    resp = ctx.request.post(BASE + "/api/auth/login", data={"username": username, "password": password})
    assert resp.status == 200, (username, resp.status, resp.text())


def goto_room(page, label):
    page.click(".rooms button:has-text('%s')" % label)
    page.wait_for_timeout(650)


def start_daily(page):
    goto_room(page, "训练")
    page.click(".mode-row:first-child")
    page.wait_for_selector(".dialog.open")
    page.click(".dialog .btn--primary")
    page.wait_for_selector(".stage .type-input", timeout=10000)
    page.wait_for_timeout(250)


def type_word(page, word):
    page.keyboard.type(word, delay=235)
    page.wait_for_selector(".word-card", timeout=8000)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/chromium-browser",
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        api_login(ctx)
        ctx.request.delete(BASE + "/api/records")
        ctx.request.delete(BASE + "/api/favs")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(800)
        rec("session.boot", page.evaluate("() => !!document.querySelector('.avatar-btn')"), {})

        # ---------------- daily round of 10 words, typed for real
        start_daily(page)
        stage = page.evaluate("""() => ({
            kind: document.querySelector('.stage .mode-name').textContent,
            focus: document.querySelector('.stage').classList.contains('is-focus'),
            total: document.querySelectorAll('.word-stream span').length + 1
        })""")
        rec("daily.stage", stage["kind"] == "词汇练习", stage)
        page.screenshot(path=str(SHOTS / "10-stage-daily.png"))
        typed = 0
        for _ in range(30):
            word = page.evaluate("() => (document.querySelector('.focus-word') || {}).textContent || ''")
            if not word or word == "完成":
                break
            type_word(page, word)
            typed += 1
            if typed == 1:
                page.screenshot(path=str(SHOTS / "11-word-card.png"))
            page.keyboard.press("Space")
            page.wait_for_timeout(160)
        page.wait_for_selector(".result", timeout=10000)
        page.wait_for_timeout(900)
        result = page.evaluate("""() => ({
            wpm: (document.querySelector('.result-wpm') || {}).textContent || '',
            status: (document.querySelector('[data-save-status]') || {}).textContent || '',
            best: !!document.querySelector('[data-best-badge]') && getComputedStyle(document.querySelector('[data-best-badge]')).display !== 'none'
        })""")
        saved = "已保存" in result["status"] or "个人最佳" in result["status"]
        rec("daily.type_and_save", typed == 10 and saved and float(result["wpm"] or 0) > 0,
            {"typed": typed, **result})
        page.screenshot(path=str(SHOTS / "12-result.png"))
        records = ctx.request.get(BASE + "/api/records").json()
        rec("daily.record_persisted", len(records["records"]) == 1 and records["records"][0]["mode"] == "daily",
            {"count": len(records["records"]), "mode": records["records"][0]["mode"] if records["records"] else None})
        page.click(".result-actions .btn:has-text('返回工作台')")
        page.wait_for_timeout(600)

        # reload keeps account + stats
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(900)
        goto_room(page, "手记")
        page.wait_for_timeout(700)
        stats = page.evaluate("""() => ({
            rows: document.querySelectorAll('.records-table tbody tr').length,
            heading: (document.querySelector('.room-title') || {}).textContent || ''
        })""")
        rec("stats.after_reload", stats["rows"] >= 1, stats)
        page.screenshot(path=str(SHOTS / "13-stats.png"))

        # ---------------- speed test starts on first key
        goto_room(page, "训练")
        page.click(".mode-row:nth-child(2)")
        page.wait_for_selector(".dialog.open")
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        page.wait_for_timeout(300)
        before = page.evaluate("() => document.querySelector('.stage .hud-cell:last-child b').textContent")
        page.keyboard.press("x")
        page.wait_for_timeout(1300)
        during = page.evaluate("""() => ({
            time: document.querySelector('.stage .hud-cell:last-child b').textContent,
            wpm: document.querySelector('.stage .hud-cell:first-child b').textContent,
            focus: document.querySelector('.stage').classList.contains('is-focus')
        })""")
        rec("speed.first_key_timer", during["time"] != before and during["focus"], {"before": before, **during})
        page.screenshot(path=str(SHOTS / "14-speed-focus.png"))
        page.keyboard.press("Escape")
        page.wait_for_timeout(250)
        page.keyboard.press("Escape")
        page.wait_for_timeout(350)
        if page.locator(".dialog.open").count():
            page.click(".dialog .btn--danger")
        page.wait_for_timeout(600)
        rec("speed.exit_confirm", page.locator(".stage").count() == 0, {})

        # ---------------- SM-2 review
        ctx.request.post(BASE + "/api/favs", data={"word": "abandon", "origin": "manual"})
        ctx.request.post(BASE + "/api/favs/mistakes", data={"words": ["zebra"]})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(700)
        goto_room(page, "回想")
        page.wait_for_timeout(500)
        page.click("#start-review")
        page.wait_for_selector(".flash-card", timeout=8000)
        page.screenshot(path=str(SHOTS / "15-review-front.png"))
        graded = 0
        flipped_once = False
        for _ in range(8):
            if page.locator(".review-summary").count():
                break
            page.keyboard.press("Space")
            page.wait_for_timeout(500)
            if page.locator(".flash-card.flipped").count():
                flipped_once = True
            if not page.locator(".grade-btn[data-grade=\"good\"]").count():
                break
            if graded == 0:
                page.screenshot(path=str(SHOTS / "16-review-back.png"))
            page.locator('.grade-btn[data-grade="good"]').click()
            graded += 1
            page.wait_for_timeout(650)
        summary = page.evaluate("""() => ({
            text: (document.querySelector('.review-summary h2') || {}).textContent || '',
            stage: !!document.querySelector('.review-stage')
        })""")
        rec("review.flip_grade", flipped_once and graded >= 1 and "完成" in summary["text"],
            {"graded": graded, **summary})
        page.screenshot(path=str(SHOTS / "17-review-summary.png"))
        if page.locator(".review-summary .btn:has-text('返回生词本')").count():
            page.click(".review-summary .btn:has-text('返回生词本')")
        page.wait_for_timeout(500)
        rec("console.clean", not errors, {"errors": errors[:6]})
        ctx.close()

        # ---------------- teacher
        tctx = browser.new_context(viewport={"width": 1440, "height": 900})
        api_login(tctx, "teacher01")
        tpage = tctx.new_page()
        terr = []
        tpage.on("pageerror", lambda e: terr.append(str(e)))
        tpage.goto(BASE + "/", wait_until="networkidle")
        tpage.wait_for_timeout(800)
        tpage.click(".rooms button:has-text('教室')")
        tpage.wait_for_timeout(900)
        teacher = tpage.evaluate("""() => ({
            rows: document.querySelectorAll('.student-row').length,
            rank: document.querySelectorAll('.rank-row').length,
            heading: (document.querySelector('.room-title') || {}).textContent || ''
        })""")
        rec("teacher.classroom", "教室" in teacher["heading"] or teacher["rows"] >= 1, teacher)
        tpage.screenshot(path=str(SHOTS / "18-teacher.png"))
        tctx.close()

        # ---------------- admin
        actx = browser.new_context(viewport={"width": 1440, "height": 900})
        api_login(actx, "admin01")
        apage = actx.new_page()
        aerr = []
        apage.on("pageerror", lambda e: aerr.append(str(e)))
        apage.goto(BASE + "/", wait_until="networkidle")
        apage.wait_for_timeout(800)
        apage.click(".rooms button:has-text('教室')")
        apage.wait_for_timeout(800)
        apage.click("button[role=tab]:has-text('账号管理')")
        apage.wait_for_timeout(500)
        admin = apage.evaluate("() => ({rows: document.querySelectorAll('.records-table tbody tr').length})")
        rec("admin.users", admin["rows"] >= 3, admin)
        apage.screenshot(path=str(SHOTS / "19-admin.png"))
        actx.close()
        browser.close()

    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
