#!/usr/bin/env python3
"""Real-browser smoke: boot, login, all rooms, settings, mobile layout.

Run against the isolated QA instance (default http://127.0.0.1:8202):
    TEMPO_QA_PASSWORD=... BASE=http://127.0.0.1:8202 python3.11 qa/smoke.py
Screenshots go to qa/shots/ (gitignored; never written into app/static).
"""
import json
import sys

from playwright.sync_api import sync_playwright

from _isolation import base_url, credentials, shots_dir

BASE = base_url()
SHOTS = shots_dir()
USERNAME, PASSWORD = credentials("student")
results = []


def rec(name, ok, detail):
    results.append({"case": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False), flush=True)


def login(page, username=None, password=None):
    username = username or USERNAME
    password = password or PASSWORD
    page.click(".mast-tools .btn--primary")
    page.wait_for_selector(".dialog.open", timeout=5000)
    page.fill('input[aria-label="登录账号"]', username)
    page.fill('input[aria-label="密码"]', password)
    page.keyboard.press("Enter")
    page.wait_for_selector(".avatar-btn", timeout=15000)


def shot(page, name):
    page.screenshot(path=str(SHOTS / (name + ".png")))


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/chromium-browser",
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )

        # ---------------- desktop
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        ctx.request.post(BASE + "/api/auth/logout")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(900)
        state = page.evaluate("""() => ({
            title: document.title,
            bootGone: !document.getElementById('boot'),
            rooms: Array.from(document.querySelectorAll('.room-tab')).map(n => n.textContent.trim()),
            heading: (document.querySelector('.room-title') || {}).textContent || '',
            loginVisible: !!document.querySelector('.mast-tools .btn--primary'),
            bodyText: document.body.innerText.slice(0, 80)
        })""")
        rec("boot.desktop", state["bootGone"] and "今日" in state["rooms"] and "欢迎" not in state["bodyText"],
            {"title": state["title"], "rooms": state["rooms"], "heading": state["heading"]})
        shot(page, "01-today-guest")

        login(page)
        page.wait_for_timeout(3800)
        after = page.evaluate("""() => ({
            name: (document.querySelector('.avatar-btn .who') || {}).textContent || '',
            heading: (document.querySelector('.room-title') || {}).textContent || '',
            streak: !!document.querySelector('.streak-chip'),
            todayRows: document.querySelectorAll('.today-grid .panel').length
        })""")
        rec("auth.login", bool(after["name"].strip()) and "今日" in state["rooms"],
            after)
        shot(page, "02-today-student")

        rooms = [("训练", "03-practice"), ("素材", "04-library"), ("回想", "05-review"), ("手记", "06-stats")]
        for label, name in rooms:
            page.click(".rooms button:has-text('%s')" % label)
            page.wait_for_timeout(700)
            info = page.evaluate("""() => ({
                h1: (document.querySelector('.room-title') || {}).textContent || '',
                layers: document.querySelectorAll('.view-layer').length,
                err: !!document.querySelector('.error-box')
            })""")
            rec("nav." + label, info["layers"] == 1 and not info["err"] and info["h1"], info)
            shot(page, name)

        page.click(".rooms button:has-text('手记')")
        page.wait_for_timeout(400)
        page.click('.mast-tools .icon-btn[aria-label="设置"]')
        page.wait_for_timeout(700)
        sheet = page.evaluate("""() => ({
            open: !!document.querySelector('.sheet.open'),
            flight: document.querySelectorAll('.flight').length,
            title: (document.querySelector('.sheet-head h2') || {}).textContent || '',
            sections: document.querySelectorAll('.settings-group').length
        })""")
        rec("settings.open", sheet["open"] and sheet["title"] == "调校" and sheet["sections"] >= 4, sheet)
        shot(page, "07-settings")
        page.click(".sheet-head .icon-btn")
        page.wait_for_timeout(500)
        rec("settings.close", page.evaluate("() => !document.querySelector('.sheet.open')"), {})

        # command palette
        page.keyboard.press("Control+k")
        page.wait_for_timeout(400)
        palette = page.evaluate("() => ({open: !!document.querySelector('.palette.open'), items: document.querySelectorAll('.palette-item').length})")
        rec("palette.open", palette["open"] and palette["items"] >= 5, palette)
        page.keyboard.press("Escape")
        page.wait_for_timeout(250)

        rec("console.clean", not errors, {"errors": errors[:8]})
        ctx.close()

        # ---------------- mobile
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        mpage = mctx.new_page()
        merrors = []
        mpage.on("pageerror", lambda e: merrors.append(str(e)))
        mpage.on("console", lambda m: merrors.append(m.text) if m.type == "error" else None)
        mpage.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        mpage.wait_for_timeout(800)
        mob = mpage.evaluate("""() => ({
            dock: getComputedStyle(document.getElementById('dock')).display,
            rooms: getComputedStyle(document.querySelector('.rooms')).display,
            overflow: document.documentElement.scrollWidth - window.innerWidth
        })""")
        rec("mobile.layout", mob["dock"] == "grid" and mob["rooms"] == "none" and mob["overflow"] <= 1, mob)
        shot(mpage, "08-mobile-today")
        mpage.click(".dock button:has-text('训练')")
        mpage.wait_for_timeout(600)
        shot(mpage, "09-mobile-practice")
        rec("mobile.console", not merrors, {"errors": merrors[:8]})
        mctx.close()
        browser.close()

    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}, ensure_ascii=False), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
