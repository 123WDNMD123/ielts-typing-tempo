#!/usr/bin/env python3
"""Motion/performance QA in real Chromium: interruptible transitions, settings
flight geometry, focus preservation, reduced-motion and frame budget."""
import json
import os
import random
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
    assert resp.status == 200, resp.text()


def layer_state(page):
    return page.evaluate("""() => {
      const layers = Array.from(document.querySelectorAll('.view-layer'));
      const ids = Array.from(document.querySelectorAll('[id]')).map(n => n.id);
      const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
      const flying = document.querySelectorAll('.flight').length;
      const active = document.activeElement;
      return {
        layers: layers.length,
        styled: layers.filter(n => n.getAttribute('style')).length,
        dupIds: Array.from(new Set(dup)).slice(0, 5),
        flying,
        activeTag: active ? active.tagName : '',
        activeInFlight: !!(active && active.closest && active.closest('.flight')),
        url: location.hash
      };
    }""")


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/chromium-browser",
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-timer-throttling"],
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        api_login(ctx)
        ctx.request.put(BASE + "/api/prefs", data={"motion": "full"})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(800)

        # ---------- 20 random room switches, 90ms apart
        rooms = ["今日", "训练", "素材", "回想", "手记"]
        random.seed(7)
        for i in range(20):
            label = rooms[i % len(rooms)]
            page.click(".rooms button:has-text('%s')" % label)
            page.wait_for_timeout(90)
        page.wait_for_timeout(600)
        s1 = layer_state(page)
        rec("motion.rapid_20", s1["layers"] == 1 and s1["styled"] == 0 and not s1["dupIds"] and not s1["flying"],
            s1)

        # ---------- A→B→A 30 times
        page.click(".rooms button:has-text('今日')")
        page.wait_for_timeout(300)
        for i in range(30):
            page.click(".rooms button:has-text('训练')")
            page.wait_for_timeout(55)
            page.click(".rooms button:has-text('今日')")
            page.wait_for_timeout(55)
        page.wait_for_timeout(600)
        s2 = layer_state(page)
        heading = page.evaluate("() => (document.querySelector('.room-title') || {}).textContent || ''")
        rec("motion.aba_30", s2["layers"] == 1 and s2["styled"] == 0 and not s2["dupIds"] and ("敲成今天" in heading or "林小满" in heading),
            {"state": s2, "heading": heading})

        # ---------- settings flight first frame
        page.click(".rooms button:has-text('手记')")
        page.wait_for_timeout(400)
        geo = page.evaluate("""() => {
          const btn = document.querySelector('.mast-tools .icon-btn[aria-label="设置"]');
          const r = btn.getBoundingClientRect();
          btn.click();
          const f = document.querySelector('.flight');
          const fr = f ? f.getBoundingClientRect() : null;
          return {
            trigger: {x: r.x, y: r.y, w: r.width, h: r.height},
            flight: fr ? {x: fr.x, y: fr.y, w: fr.width, h: fr.height} : null,
            errors: fr ? [Math.abs(fr.x - r.x), Math.abs(fr.y - r.y), Math.abs(fr.width - r.width), Math.abs(fr.height - r.height)] : [999]
          };
        }""")
        page.screenshot(path=str(SHOTS / "20-settings-flight.png"))
        page.wait_for_timeout(800)
        settled = page.evaluate("""() => {
          const sheet = document.querySelector('.sheet');
          const r = sheet ? sheet.getBoundingClientRect() : null;
          return {
            open: !!document.querySelector('.sheet.open'),
            flight: document.querySelectorAll('.flight').length,
            rect: r ? {x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom} : null,
            vw: innerWidth, vh: innerHeight
          };
        }""")
        seam = 999
        if settled["rect"]:
            seam = max(abs(settled["rect"]["right"] - settled["vw"]), abs(settled["rect"]["y"] - 0), abs(settled["rect"]["bottom"] - settled["vh"]))
        ok = geo["flight"] is not None and max(geo["errors"]) <= 2 and settled["open"] and settled["flight"] == 0 and seam <= 1
        rec("motion.settings_flight", ok, {"geometry": geo, "settled": settled, "seam": seam})
        page.click(".sheet-head .icon-btn")
        page.wait_for_timeout(500)

        # ---------- focus mode geometry + active element
        page.click(".rooms button:has-text('训练')")
        page.wait_for_timeout(500)
        page.click(".mode-row:first-child")
        page.wait_for_selector(".dialog.open")
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        page.wait_for_timeout(300)
        before = page.evaluate("() => document.querySelector('.type-area').getBoundingClientRect().toJSON()")
        page.keyboard.press("a")
        page.wait_for_timeout(500)
        during = page.evaluate("""() => ({
          focusClass: document.querySelector('.stage').classList.contains('is-focus'),
          rect: document.querySelector('.type-area').getBoundingClientRect().toJSON(),
          active: document.activeElement ? document.activeElement.tagName : '',
          activeLabel: document.activeElement ? document.activeElement.className : ''
        })""")
        page.screenshot(path=str(SHOTS / "21-focus.png"))
        diff = max(abs(before["x"] - during["rect"]["x"]), abs(before["y"] - during["rect"]["y"]),
                   abs(before["width"] - during["rect"]["width"]), abs(before["height"] - during["rect"]["height"]))
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        after = page.evaluate("""() => ({
          focusClass: document.querySelector('.stage').classList.contains('is-focus'),
          active: document.activeElement ? document.activeElement.tagName : ''
        })""")
        rec("motion.focus", during["focusClass"] and diff <= 1 and during["active"] == "TEXTAREA" and not after["focusClass"] and after["active"] == "TEXTAREA",
            {"diff": diff, "during": during, "after": after})
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        if page.locator(".dialog.open").count():
            page.click(".dialog .btn--danger")
        page.wait_for_timeout(500)

        # ---------- frame budget during rapid switching + long tasks
        page.evaluate("""() => {
          if (window.__po) { try { window.__po.disconnect(); } catch (err) {} }
          window.__lt = [];
          window.__po = new PerformanceObserver(list => { for (const e of list.getEntries()) window.__lt.push(e.duration); });
          // buffered:false — only long tasks caused by the rapid switches below,
          // not by initial boot / earlier settings tests.
          try { window.__po.observe({type: 'longtask', buffered: false}); } catch (err) {}
        }""")
        fps = page.evaluate("""() => new Promise(resolve => {
          let frames = 0; const t0 = performance.now();
          function tick(t) { frames++; if (t - t0 < 1200) requestAnimationFrame(tick); else resolve([frames, Math.round(t - t0)]); }
          requestAnimationFrame(tick);
        })""")
        for i in range(12):
            page.click(".rooms button:has-text('%s')" % rooms[i % len(rooms)])
            page.wait_for_timeout(70)
        page.wait_for_timeout(400)
        perf = page.evaluate("() => ({longTasks: window.__lt || [], anims: document.getAnimations().length})")
        rec("motion.frame_budget", fps[0] >= 45 and max(perf["longTasks"] + [0]) < 100,
            {"fps": fps, "longTasks": perf["longTasks"], "anims": perf["anims"]})

        # ---------- off level
        ctx.request.put(BASE + "/api/prefs", data={"motion": "off"})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(700)
        off = page.evaluate("""() => ({
          level: document.documentElement.dataset.motion,
          entering: document.querySelectorAll('.is-entering').length
        })""")
        page.click(".rooms button:has-text('手记')")
        page.wait_for_timeout(250)
        off2 = layer_state(page)
        rec("motion.off", off["level"] == "off" and off["entering"] == 0 and off2["layers"] == 1,
            {"off": off, "after": off2})
        ctx.request.put(BASE + "/api/prefs", data={"motion": "full"})

        rec("motion.console_clean", not errors, {"errors": errors[:8]})
        ctx.close()

        # ---------- prefers-reduced-motion
        rctx = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        api_login(rctx)
        rpage = rctx.new_page()
        rpage.goto(BASE + "/", wait_until="networkidle")
        rpage.wait_for_timeout(700)
        reduced = rpage.evaluate("() => document.documentElement.dataset.motion")
        rec("motion.reduced_forced_off", reduced == "off", {"effective": reduced})
        rctx.close()
        browser.close()

    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
