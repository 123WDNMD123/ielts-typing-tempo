#!/usr/bin/env python3
"""Capture the final evidence screenshots on a seeded demo database.
Read-mostly: it adds exactly one realistic daily record and flips one review card
without grading it."""
import sys

from playwright.sync_api import sync_playwright

from _isolation import base_url, credentials, shots_dir

BASE = base_url()
SHOTS = shots_dir()
USERNAME, PASSWORD = credentials("student")
TEACHER_USER, TEACHER_PASSWORD = credentials("teacher")
ADMIN_USER, ADMIN_PASSWORD = credentials("admin")


def login(ctx, username=None, password=None):
    username = username or USERNAME
    password = password or PASSWORD
    r = ctx.request.post(BASE + "/api/auth/login", data={"username": username, "password": password})
    assert r.status == 200, r.text()


def room(page, label, wait=650):
    page.click(".rooms button:has-text('%s')" % label)
    page.wait_for_timeout(wait)


def shot(page, name):
    page.screenshot(path=str(SHOTS / (name + ".png")))


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                              args=["--no-sandbox", "--disable-dev-shm-usage"])
        # desktop guest
        gctx = b.new_context(viewport={"width": 1440, "height": 900})
        gpage = gctx.new_page()
        gpage.goto(BASE + "/", wait_until="networkidle")
        gpage.wait_for_timeout(700)
        shot(gpage, "01-today-guest")
        gctx.close()

        # desktop student
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        login(ctx)
        page = ctx.new_page()
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(3800)
        shot(page, "02-today-student")
        for label, name in (("训练", "03-practice"), ("素材", "04-library"), ("回想", "05-review"), ("手记", "06-stats")):
            room(page, label)
            shot(page, name)
        page.click('.mast-tools .icon-btn[aria-label="设置"]')
        page.wait_for_timeout(700)
        shot(page, "07-settings")
        page.click(".sheet-head .icon-btn")
        page.wait_for_timeout(400)

        # one realistic daily round
        room(page, "训练")
        page.click(".mode-row:first-child")
        page.wait_for_selector(".dialog.open")
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        page.wait_for_timeout(300)
        shot(page, "10-stage-daily")
        for i in range(20):
            word = page.evaluate("() => (document.querySelector('.focus-word') || {}).textContent || ''")
            if not word or word == "完成":
                break
            page.keyboard.type(word, delay=235)
            page.wait_for_selector(".word-card", timeout=8000)
            if i == 0:
                shot(page, "11-word-card")
            page.keyboard.press("Space")
            page.wait_for_timeout(120)
        page.wait_for_selector(".result", timeout=10000)
        page.wait_for_timeout(800)
        shot(page, "12-result")
        if page.locator(".result-actions .btn:has-text('返回工作台')").count():
            page.click(".result-actions .btn:has-text('返回工作台')")
        page.wait_for_timeout(500)
        room(page, "手记")
        page.wait_for_timeout(600)
        shot(page, "13-stats")

        # speed stage
        room(page, "训练")
        page.click(".mode-row:nth-child(2)")
        page.wait_for_selector(".dialog.open")
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        page.keyboard.press("x")
        page.wait_for_timeout(1100)
        shot(page, "14-speed-focus")
        page.keyboard.press("Escape")
        page.wait_for_timeout(250)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        if page.locator(".dialog .btn--danger").count():
            page.click(".dialog .btn--danger")
        page.wait_for_timeout(500)

        # review flip (no grade)
        room(page, "回想")
        page.wait_for_timeout(300)
        if page.locator("#start-review").count() and not page.locator("#start-review").is_disabled():
            page.click("#start-review")
            page.wait_for_selector(".flash-card", timeout=8000)
            shot(page, "15-review-front")
            page.keyboard.press("Space")
            page.wait_for_timeout(700)
            shot(page, "16-review-back")
            page.keyboard.press("Escape")
            page.wait_for_timeout(500)

        # settings flight first frame
        room(page, "手记")
        page.evaluate("""() => {
          const btn = document.querySelector('.mast-tools .icon-btn[aria-label="设置"]');
          btn.click();
        }""")
        page.wait_for_timeout(40)
        shot(page, "20-settings-flight")
        page.wait_for_timeout(600)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)

        # share preview
        room(page, "手记")
        page.wait_for_timeout(300)
        if page.locator("#share-best").count():
            page.click("#share-best")
            page.wait_for_selector(".dialog.open canvas.share-preview", timeout=8000)
            page.wait_for_timeout(300)
            shot(page, "22-share")
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)

        # dark
        ctx.request.put(BASE + "/api/prefs", data={"theme": "dark"})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(800)
        shot(page, "23-dark-today")
        room(page, "手记")
        shot(page, "24-dark-stats")
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        ctx.close()

        # teacher
        tctx = b.new_context(viewport={"width": 1440, "height": 900})
        login(tctx, TEACHER_USER, TEACHER_PASSWORD)
        tpage = tctx.new_page()
        tpage.goto(BASE + "/", wait_until="networkidle")
        tpage.wait_for_timeout(700)
        room(tpage, "教室", 900)
        shot(tpage, "18-teacher")
        tctx.close()

        # admin
        actx = b.new_context(viewport={"width": 1440, "height": 900})
        login(actx, ADMIN_USER, ADMIN_PASSWORD)
        apage = actx.new_page()
        apage.goto(BASE + "/", wait_until="networkidle")
        apage.wait_for_timeout(700)
        room(apage, "教室", 800)
        apage.click("button[role=tab]:has-text('账号管理')")
        apage.wait_for_timeout(500)
        shot(apage, "19-admin")
        actx.close()

        # mobile guest + student
        mctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        mpage = mctx.new_page()
        mpage.goto(BASE + "/", wait_until="networkidle")
        mpage.wait_for_timeout(700)
        mpage.click(".mast-tools .btn--primary")
        mpage.wait_for_selector(".dialog.open")
        mpage.fill('input[aria-label="登录账号"]', USERNAME)
        mpage.fill('input[aria-label="密码"]', PASSWORD)
        mpage.keyboard.press("Enter")
        mpage.wait_for_selector(".avatar-btn", timeout=12000)
        mpage.wait_for_timeout(3800)
        shot(mpage, "08-mobile-today")
        mpage.click(".dock button:has-text('训练')")
        mpage.wait_for_timeout(650)
        shot(mpage, "09-mobile-practice")
        mctx.close()
        b.close()
    print("VISUAL SHOTS OK", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
