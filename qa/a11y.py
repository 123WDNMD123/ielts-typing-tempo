#!/usr/bin/env python3
"""axe-core accessibility sweep over every surface, plus keyboard focus checks."""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

from _isolation import base_url, credentials, shots_dir

BASE = base_url()
SHOTS = shots_dir()
USERNAME, PASSWORD = credentials("student")
AXE = Path(__file__).resolve().parent / "axe.min.js"
results = []


def rec(name, ok, detail):
    results.append({"case": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False)[:600], flush=True)


def api_login(ctx):
    resp = ctx.request.post(BASE + "/api/auth/login", data={"username": USERNAME, "password": PASSWORD})
    assert resp.status == 200, resp.text()


def scan(page, name, errors):
    if not AXE.is_file():
        raise SystemExit("缺少 qa/axe.min.js（本地 axe-core，不入库）；不再通过 HTTP /qa 目录加载")
    # v1.1.1 CSP (script-src 'self') blocks inline <script> injection; evaluate
    # the local axe source via CDP instead — still never loaded over HTTP /qa.
    page.evaluate(AXE.read_text(encoding="utf-8"))
    data = page.evaluate("""async () => {
      const out = await axe.run(document, {resultTypes: ['violations']});
      return out.violations.map(v => ({
        id: v.id, impact: v.impact, help: v.help,
        nodes: v.nodes.slice(0, 4).map(n => n.target.join(' '))
      }));
    }""")
    severe = [v for v in data if v["impact"] in ("serious", "critical")]
    errors.extend([{"view": name, "id": v["id"], "impact": v["impact"], "nodes": v["nodes"]} for v in severe])
    rec("a11y." + name, not severe, {"serious": severe[:6], "all": [v["id"] for v in data]})


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/chromium-browser",
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        api_login(ctx)
        page = ctx.new_page()
        js_errors = []
        page.on("pageerror", lambda e: js_errors.append(str(e)))
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(800)
        scan(page, "today", js_errors)

        for label, name in (("训练", "practice"), ("素材", "library"), ("回想", "review"), ("手记", "stats")):
            page.click(".rooms button:has-text('%s')" % label)
            page.wait_for_timeout(650)
            scan(page, name, js_errors)

        # settings sheet
        page.click('.mast-tools .icon-btn[aria-label="设置"]')
        page.wait_for_timeout(700)
        scan(page, "settings", js_errors)
        page.keyboard.press("Escape")
        page.wait_for_timeout(400)

        # practice stage
        page.click(".rooms button:has-text('训练')")
        page.wait_for_timeout(500)
        page.click(".mode-row:first-child")
        page.wait_for_selector(".dialog.open")
        page.wait_for_timeout(500)
        scan(page, "practice-dialog", js_errors)
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        page.wait_for_timeout(300)
        scan(page, "typing-stage", js_errors)
        page.keyboard.press("Escape")
        page.wait_for_timeout(250)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        if page.locator(".dialog .btn--danger").count():
            page.click(".dialog .btn--danger")
        page.wait_for_timeout(500)

        # keyboard order on the room page
        page.click(".rooms button:has-text('今日')")
        page.wait_for_timeout(400)
        order = page.evaluate("""() => {
          const nodes = Array.from(document.querySelectorAll('a[href], button, input, textarea, [tabindex]:not([tabindex="-1"])'))
            .filter(n => !n.disabled && n.offsetParent !== null);
          return nodes.slice(0, 12).map(n => (n.getAttribute('aria-label') || n.textContent || n.tagName).trim().slice(0, 24));
        }""")
        skip = page.evaluate("() => !!document.querySelector('.skip-link')")
        rec("a11y.focus_order", len(order) >= 6 and skip and order[0].startswith("回到今日"), {"first": order, "skipLink": skip})

        # logged-out auth dialog contrast/structure
        page.evaluate("() => fetch('/api/auth/logout', {method:'POST'})")
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(700)
        page.click(".mast-tools .btn--primary")
        page.wait_for_selector(".dialog.open")
        page.wait_for_timeout(500)
        scan(page, "auth-dialog", js_errors)

        # mobile
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        mpage = mctx.new_page()
        mpage.goto(BASE + "/", wait_until="networkidle")
        mpage.wait_for_timeout(700)
        scan(mpage, "mobile-today", [])
        mctx.close()
        ctx.close()
        browser.close()

    payload = {"results": results, "serious": [r for r in results if not r["ok"]]}
    (SHOTS / "a11y.json").write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
