#!/usr/bin/env python3
"""Targeted regression for the settings flight hand-off (v1.0.1).

Reproduces the 1568×1045 HarmonyOS capture: open settings from a paused typing
session, inspect the flight shell, close it, and prove no empty rounded shell is
left behind; then repeat in dark mode.
"""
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
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False)[:700], flush=True)


def login(ctx):
    r = ctx.request.post(BASE + "/api/auth/login", data={"username": "Cathy", "password": "SUISxc2026"})
    assert r.status == 200, r.text()


def open_session(page):
    page.click(".rooms button:has-text('训练')")
    page.wait_for_timeout(550)
    page.click(".mode-row:first-child")
    page.wait_for_selector(".dialog.open")
    page.click(".dialog .btn--primary")
    page.wait_for_selector(".stage .type-input", timeout=10000)
    page.wait_for_timeout(250)


def geometry(page):
    return page.evaluate("""() => {
      const sheet = document.querySelector('.sheet');
      const flight = document.querySelector('.flight--sheet');
      const cs = flight ? getComputedStyle(flight) : null;
      return {
        sheet: sheet ? {opacity: getComputedStyle(sheet).opacity, rect: sheet.getBoundingClientRect().toJSON()} : null,
        flight: flight ? {
          rect: flight.getBoundingClientRect().toJSON(),
          radius: cs.borderRadius,
          borderTop: cs.borderTopWidth,
          borderLeft: cs.borderLeftWidth,
          background: cs.backgroundColor
        } : null,
        sheetCount: document.querySelectorAll('.sheet').length,
        flightCount: document.querySelectorAll('.flight').length
      };
    }""")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                              args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = b.new_context(viewport={"width": 1568, "height": 1045})
        login(ctx)
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(900)
        open_session(page)
        page.screenshot(path=str(SHOTS / "27-settings-session-before.png"))

        # open from the stage header (the exact user scenario)
        page.click('.stage-tools .icon-btn[aria-label="打开设置"]')
        start = geometry(page)
        page.screenshot(path=str(SHOTS / "28-settings-open-start.png"))
        page.wait_for_timeout(170)
        mid = geometry(page)
        page.screenshot(path=str(SHOTS / "29-settings-open-mid.png"))
        page.wait_for_timeout(520)
        settle = geometry(page)
        page.screenshot(path=str(SHOTS / "30-settings-open-settled.png"))
        shell_ok = bool(start["flight"]) and start["flight"]["radius"] == "0px" and start["flight"]["borderTop"] == "0px" and start["flight"]["borderLeft"] == "0px"
        content_ok = page.evaluate("() => (document.querySelector('.sheet') || {}).innerText.includes('调校')")
        rec("settings.open_shell", shell_ok and content_ok, {"start": start, "mid": mid, "settle": settle})

        # close: there must be no flight shell at any point
        page.click(".sheet-head .icon-btn")
        page.wait_for_timeout(70)
        closing = geometry(page)
        page.screenshot(path=str(SHOTS / "31-settings-close-mid.png"))
        moving = bool(closing["sheet"]) and closing["sheet"]["rect"]["x"] > 1128
        rec("settings.close_no_shell", closing["flightCount"] == 0 and closing["sheetCount"] == 1 and moving,
            closing)
        page.wait_for_timeout(350)
        closed = page.evaluate("() => ({sheet: document.querySelectorAll('.sheet').length, flight: document.querySelectorAll('.flight').length, stage: !!document.querySelector('.stage')})")
        rec("settings.close_clean", closed["sheet"] == 0 and closed["flight"] == 0 and closed["stage"], closed)

        # dark mode same test, from masthead
        ctx.request.put(BASE + "/api/prefs", data={"theme": "dark"})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(800)
        page.click('.mast-tools .icon-btn[aria-label="设置"]')
        page.wait_for_timeout(170)
        dark = geometry(page)
        page.screenshot(path=str(SHOTS / "32-settings-dark-open.png"))
        shell_dark = bool(dark["flight"]) and dark["flight"]["radius"] == "0px" and dark["flight"]["borderTop"] == "0px"
        rec("settings.dark_shell", shell_dark, dark)
        page.click(".sheet-head .icon-btn")
        page.wait_for_timeout(300)
        dark_closed = page.evaluate("() => ({sheet: document.querySelectorAll('.sheet').length, flight: document.querySelectorAll('.flight').length})")
        rec("settings.dark_close", dark_closed["sheet"] == 0 and dark_closed["flight"] == 0, dark_closed)
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        rec("settings.console_clean", not errors, {"errors": errors[:6]})
        ctx.close()
        b.close()

    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
