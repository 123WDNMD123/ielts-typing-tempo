#!/usr/bin/env python3
"""v1.1.0 visual-effects regression: text masks, count-up, magnets, paper lamp,
plus reduced-motion / off degradation.  Run against an isolated QA instance."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:8202")
SHOTS = Path(os.environ.get("SHOTS", "/root/tempo/app/static/qa"))
SHOTS.mkdir(parents=True, exist_ok=True)
results = []


def rec(name, ok, detail):
    results.append({"case": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False)[:700], flush=True)


def login(ctx, username="student01", password="Tempo-2026!"):
    r = ctx.request.post(BASE + "/api/auth/login", data={"username": username, "password": password})
    assert r.status == 200, (username, r.status, r.text())


def room(page, label, wait=650):
    page.click(".rooms button:has-text('%s')" % label)
    page.wait_for_timeout(wait)


def read_summary(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.summary-strip .summary-cell b'))
      .map(b => ({text: b.textContent, final: b.dataset.count, fmt: b.dataset.countFormat,
                  sr: b.nextElementSibling && b.nextElementSibling.matches('[data-count-sr]')
                      ? b.nextElementSibling.textContent : null,
                  hidden: b.getAttribute('aria-hidden')}))""")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                              args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        login(ctx)
        ctx.request.put(BASE + "/api/prefs", data={"motion": "full", "theme": "light"})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(1100)
        initial = page.evaluate("""() => ({
          titleMasks: document.querySelectorAll('.room-title .rv-mask').length,
          sentenceMasks: document.querySelectorAll('.sentence-en .rv-mask').length,
          titleLabel: (document.querySelector('.room-title') || {}).getAttribute
            ? document.querySelector('.room-title').getAttribute('aria-label') : null,
          overflow: document.documentElement.scrollWidth - innerWidth
        })""")
        rec("effects.text_masks", initial["titleMasks"] >= 1 and initial["sentenceMasks"] == 0 and initial["overflow"] <= 1,
            initial)
        page.screenshot(path=str(SHOTS / "33-effects-today.png"))

        # paper lamp follows pointer and fades in
        sheet = page.locator(".sentence-sheet")
        box = sheet.bounding_box()
        page.mouse.move(box["x"] + box["width"] * 0.7, box["y"] + box["height"] * 0.35)
        page.wait_for_timeout(220)
        lamp = page.evaluate("""() => {
          const el = document.querySelector('.paper-lamp');
          const cs = getComputedStyle(el);
          return {opacity: cs.opacity, transform: cs.transform};
        }""")
        rec("effects.paper_lamp", float(lamp["opacity"]) > 0.1 and lamp["transform"] != "none", lamp)
        page.screenshot(path=str(SHOTS / "34-effects-lamp.png"))

        # magnet maximum 4px
        btn = page.locator(".sentence-actions [data-magnet]")
        bb = btn.bounding_box()
        page.mouse.move(bb["x"] + bb["width"] - 4, bb["y"] + 4)
        page.wait_for_timeout(220)
        magnet = page.evaluate("""() => {
          const el = document.querySelector('.sentence-actions [data-magnet]');
          return {translate: el.style.translate, transition: el.style.transition};
        }""")
        nums = [float(part) for part in magnet["translate"].replace("px", " ").replace(",", " ").split()] if magnet["translate"] else []
        rec("effects.magnet", bool(nums) and max(abs(v) for v in nums) <= 4.01 and any(abs(v) > 0.1 for v in nums),
            magnet)
        page.mouse.move(5, 5)
        page.wait_for_timeout(220)

        # count-up on stats, with stable accessible final value
        page.click(".rooms button:has-text('手记')")
        page.wait_for_timeout(55)
        during = read_summary(page)
        page.screenshot(path=str(SHOTS / "35-effects-stats-counting.png"))
        page.wait_for_timeout(1100)
        after = read_summary(page)
        final_ok = all(row["sr"] and row["hidden"] == "true" for row in after)
        moved = any(row["text"] != row["sr"] for row in during)
        rec("effects.count_up", final_ok and len(after) == 4 and moved, {"during": during, "after": after})
        page.screenshot(path=str(SHOTS / "36-effects-stats-final.png"))

        # result WPM count-up
        room(page, "训练", 500)
        page.click(".mode-row:first-child")
        page.wait_for_selector(".dialog.open")
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        for i in range(20):
            word = page.evaluate("() => (document.querySelector('.focus-word') || {}).textContent || ''")
            if not word or word == "完成":
                break
            page.keyboard.type(word, delay=225)
            page.wait_for_selector(".word-card", timeout=8000)
            page.keyboard.press("Space")
            page.wait_for_timeout(100)
        page.wait_for_selector(".result", timeout=10000)
        result_count = page.evaluate("""() => {
          const el = document.querySelector('.result-wpm');
          return {text: el.textContent, final: el.dataset.count, sr: el.nextElementSibling && el.nextElementSibling.textContent,
                  hidden: el.getAttribute('aria-hidden')};
        }""")
        page.wait_for_timeout(900)
        result_final = page.evaluate("() => document.querySelector('.result-wpm').textContent")
        rec("effects.result_count", result_count["hidden"] == "true" and result_count["sr"] and result_final == result_count["sr"],
            {"early": result_count, "final": result_final})
        page.screenshot(path=str(SHOTS / "37-effects-result.png"))
        page.click(".result-actions .btn:has-text('返回工作台')")
        page.wait_for_timeout(500)

        # off: no masks, no counters, no lamp visual
        ctx.request.put(BASE + "/api/prefs", data={"motion": "off"})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(700)
        off = page.evaluate("""() => ({
          masks: document.querySelectorAll('.rv-mask').length,
          lamp: getComputedStyle(document.querySelector('.paper-lamp')).display,
          title: (document.querySelector('.room-title') || {}).textContent
        })""")
        room(page, "手记", 400)
        off_stats = read_summary(page)
        rec("effects.off", off["masks"] == 0 and off["lamp"] == "none" and len(off_stats) == 4 and all(r["sr"] for r in off_stats),
            {"off": off, "stats": off_stats})
        ctx.request.put(BASE + "/api/prefs", data={"motion": "full"})
        rec("effects.console_clean", not errors, {"errors": errors[:6]})
        ctx.close()

        # system reduced motion
        rctx = b.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        login(rctx)
        rpage = rctx.new_page()
        rpage.goto(BASE + "/", wait_until="networkidle")
        rpage.wait_for_timeout(700)
        reduced = rpage.evaluate("""() => ({
          level: document.documentElement.dataset.motion,
          masks: document.querySelectorAll('.rv-mask').length,
          lamp: getComputedStyle(document.querySelector('.paper-lamp')).display
        })""")
        rec("effects.reduced", reduced["level"] == "off" and reduced["masks"] == 0 and reduced["lamp"] == "none", reduced)
        rctx.close()
        b.close()

    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
