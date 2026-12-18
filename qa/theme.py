#!/usr/bin/env python3
"""Dark theme render + axe check.  v1.3 adds contract O (light & dark
color-contrast = 0) and P (dark card border alpha < light, shadow blur >= light x1.3)."""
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


MATERIAL_JS = """() => {
  const p = document.querySelector('.panel');
  if (!p) return null;
  const cs = getComputedStyle(p);
  const bc = cs.borderColor;
  const m = bc.match(/rgba?\\(([^)]+)\\)/);
  let alpha = 1;
  if (m) { const parts = m[1].split(',').map(s => s.trim()); alpha = parts.length >= 4 ? parseFloat(parts[3]) : 1; }
  let blur = 0;
  const shadows = cs.boxShadow.split(/,(?![^(]*\\))/);
  for (const s of shadows) {
    const nums = (s.match(/-?[\\d.]+px/g) || []).map(parseFloat);
    if (nums.length >= 3) blur = Math.max(blur, nums[2]);
  }
  return {alpha, blur, border: bc, shadow: cs.boxShadow};
}"""


def contrast_scan(page):
    page.evaluate(AXE.read_text(encoding="utf-8"))
    return page.evaluate("""async () => {
      const out = await axe.run(document, {resultTypes: ['violations']});
      return out.violations.filter(v => v.id === 'color-contrast')
        .map(v => ({impact: v.impact, nodes: v.nodes.slice(0, 4).map(n => n.target.join(' '))}));
    }""")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                              args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        ctx.request.post(BASE + "/api/auth/login", data={"username": USERNAME, "password": PASSWORD})
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(900)

        # ---- light baseline: contrast + card material
        light_contrast = contrast_scan(page)
        light_serious = [v for v in light_contrast if v["impact"] in ("serious", "critical")]
        light_mat = page.evaluate(MATERIAL_JS)

        # ---- dark
        ctx.request.put(BASE + "/api/prefs", data={"theme": "dark"})
        page.reload(wait_until="networkidle")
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
        dark_contrast = contrast_scan(page)
        dark_serious = [v for v in dark_contrast if v["impact"] in ("serious", "critical")]
        dark_mat = page.evaluate(MATERIAL_JS)

        rec("theme.dark", state["theme"] == "dark" and state["bg"] != "rgb(244, 239, 228)" and not dark_serious,
            {"state": state, "violations": dark_serious[:6]})
        # O. color-contrast zero in both themes
        rec("theme.contrast_both", not light_serious and not dark_serious,
            {"light": light_serious[:4], "dark": dark_serious[:4]})
        # P. dark card border alpha < light; shadow blur >= light x1.3
        p_ok = (light_mat and dark_mat
                and dark_mat["alpha"] < light_mat["alpha"]
                and dark_mat["blur"] >= light_mat["blur"] * 1.3)
        rec("theme.dark_material", bool(p_ok), {"light": light_mat, "dark": dark_mat})
        rec("theme.console", not errs, {"errors": errs[:4]})
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        ctx.close(); b.close()
    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
