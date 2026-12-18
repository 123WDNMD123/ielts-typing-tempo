#!/usr/bin/env python3
"""Dark theme render + axe check."""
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
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False)[:500], flush=True)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                              args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        ctx.request.post(BASE + "/api/auth/login", data={"username": USERNAME, "password": PASSWORD})
        ctx.request.put(BASE + "/api/prefs", data={"theme": "dark"})
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(900)
        state = page.evaluate("""() => ({
          theme: document.documentElement.dataset.theme,
          bg: getComputedStyle(document.body).backgroundColor,
          text: getComputedStyle(document.body).color,
          token: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
        })""")
        page.screenshot(path=str(SHOTS / "23-dark-today.png"))
        page.click(".rooms button:has-text('手记')")
        page.wait_for_timeout(700)
        page.screenshot(path=str(SHOTS / "24-dark-stats.png"))
        if not AXE.is_file():
            raise SystemExit("缺少 qa/axe.min.js（本地 axe-core，不入库）；不再通过 HTTP /qa 目录加载")
        # v1.1.1 CSP blocks inline <script>; inject local axe via CDP evaluate.
        page.evaluate(AXE.read_text(encoding="utf-8"))
        violations = page.evaluate("""async () => (await axe.run(document,{resultTypes:['violations']})).violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.slice(0,3).map(n=>n.target)}))""")
        serious = [v for v in violations if v["impact"] in ("serious", "critical")]
        rec("theme.dark", state["theme"] == "dark" and state["bg"] != "rgb(244, 239, 228)" and not serious,
            {"state": state, "violations": serious[:6]})
        rec("theme.console", not errs, {"errors": errs[:4]})
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        ctx.close(); b.close()
    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
