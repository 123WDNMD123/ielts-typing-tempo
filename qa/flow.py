#!/usr/bin/env python3
"""Real-browser core flow QA: daily round → save → reload, speed start/exit,
SM-2 review, teacher and admin surfaces.  Run on the deployment host."""
import json
import os
import sys

from playwright.sync_api import sync_playwright

from _isolation import base_url, credentials, shots_dir

BASE = base_url()
SHOTS = shots_dir()
USERNAME, PASSWORD = credentials("student")
TEACHER_USER, TEACHER_PASSWORD = credentials("teacher")
ADMIN_USER, ADMIN_PASSWORD = credentials("admin")
ALLOW_DESTRUCTIVE = os.environ.get("TEMPO_ALLOW_DESTRUCTIVE") == "1"
results = []


def rec(name, ok, detail):
    results.append({"case": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False), flush=True)


def api_login(ctx, username, password):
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


def local_first(page, ctx):
    """v1.3 contracts A–D: local-first cache render, prefetch, no-shift refresh,
    skeleton swap.  Runs logged-in at 1440x900 with a warm cache."""
    # A. second entry to any room renders from cache in <16ms
    a_detail = {}
    a_ok = True
    for label in ("今日", "训练", "回想", "手记"):
        page.click(".rooms button:has-text('%s')" % label)
        page.wait_for_timeout(420)
        page.click(".rooms button:has-text('%s')" % label)
        page.wait_for_timeout(320)
        m = page.evaluate("() => window.__tempoMetrics || {}")
        a_detail[label] = m
        if not (m.get("renderFromCache") is True and m.get("renderMs", 999) < 16):
            a_ok = False
    rec("local.cache_render", a_ok, a_detail)

    # B. prefetch on hover, then switch -> zero new API requests at navigation
    page.click(".rooms button:has-text('今日')")
    page.wait_for_timeout(320)
    page.hover(".rooms button:has-text('手记')")
    page.wait_for_timeout(320)  # prefetch fires 150ms after pointerenter
    reqs = []
    handler = lambda r: reqs.append(r.url) if "/api/" in r.url else None
    page.on("request", handler)
    page.click(".rooms button:has-text('手记')")
    page.wait_for_timeout(750)
    page.remove_listener("request", handler)
    rec("local.prefetch_zero_req", len(reqs) == 0, {"requests": reqs[:6]})

    # C. cache render -> background refresh keeps one view-layer, CLS < 0.005
    page.evaluate("""() => {
      window.__cls = 0;
      if (window.__clsObs) { try { window.__clsObs.disconnect(); } catch (e) {} }
      window.__clsObs = new PerformanceObserver(list => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
      });
      try { window.__clsObs.observe({type: 'layout-shift', buffered: false}); } catch (e) {}
    }""")
    page.evaluate("() => import('/js/data.js').then(m => m.prefetch('stats', true))")
    page.wait_for_timeout(850)
    c = page.evaluate("() => ({cls: window.__cls, layers: document.querySelectorAll('.view-layer').length})")
    rec("local.refresh_no_shift", c["layers"] == 1 and c["cls"] < 0.005, c)

    # D. skeleton -> content: skeleton nodes gone, scrollWidth stable.  Navigate
    # via hash (not a click, whose pointerdown would prefetch and warm the cache
    # before render); a MutationObserver records that a skeleton frame appeared.
    page.evaluate("""() => {
      window.__skSeen = 0;
      if (window.__skObs) { try { window.__skObs.disconnect(); } catch (e) {} }
      window.__skObs = new MutationObserver(() => {
        if (document.querySelector('.skeleton')) window.__skSeen += 1;
      });
      window.__skObs.observe(document.body, {childList: true, subtree: true});
    }""")
    page.evaluate("() => import('/js/data.js').then(m => m.clearCache())")
    sw_before = page.evaluate("() => document.documentElement.scrollWidth")
    page.evaluate("() => { location.hash = '#/today'; }")
    page.wait_for_timeout(1000)
    after = page.evaluate("() => ({skeleton: document.querySelectorAll('.skeleton').length, sw: document.documentElement.scrollWidth, seen: window.__skSeen})")
    rec("local.skeleton_swap", after["seen"] >= 1 and after["skeleton"] == 0 and after["sw"] == sw_before,
        {"swBefore": sw_before, "after": after})


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/chromium-browser",
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        api_login(ctx, USERNAME, PASSWORD)
        if ALLOW_DESTRUCTIVE:
            ctx.request.delete(BASE + "/api/records")
            ctx.request.delete(BASE + "/api/favs")
        else:
            print("SKIP destructive cleanup: TEMPO_ALLOW_DESTRUCTIVE=1 未设置，保留现有成绩与生词本", flush=True)
        before = ctx.request.get(BASE + "/api/summary").json()["total"]["sessions"]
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
        records = ctx.request.get(BASE + "/api/records?limit=1").json()["records"]
        sessions = ctx.request.get(BASE + "/api/summary").json()["total"]["sessions"]
        rec("daily.record_persisted", sessions == before + 1 and records[0]["mode"] == "daily",
            {"before": before, "sessions": sessions, "mode": records[0]["mode"] if records else None})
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

        # ---------------- v1.3 local-first contracts A–D
        local_first(page, ctx)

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
        api_login(tctx, TEACHER_USER, TEACHER_PASSWORD)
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
        api_login(actx, ADMIN_USER, ADMIN_PASSWORD)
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
