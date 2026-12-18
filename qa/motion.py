#!/usr/bin/env python3
"""Motion/performance QA in real Chromium: interruptible transitions, settings
flight geometry, focus preservation, reduced-motion and frame budget."""
import json
import random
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


def api_login(ctx, username=None, password=None):
    username = username or USERNAME
    password = password or PASSWORD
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


def type_words(page):
    for _ in range(80):
        if page.locator(".result").count():
            return
        word = page.evaluate("() => (document.querySelector('.focus-word') || {}).textContent || ''")
        if not word or word == "完成":
            page.wait_for_timeout(150)
            continue
        page.keyboard.type(word, delay=180)
        page.wait_for_timeout(130)
        if page.locator(".word-card").count():
            page.keyboard.press("Space")
            page.wait_for_timeout(130)
    page.wait_for_selector(".result", timeout=10000)


def morph_check(page, ctx):
    """v1.3 contracts E–I: library -> stage shared-element morph."""
    page.click(".rooms button:has-text('素材')")
    page.wait_for_timeout(500)
    page.click("button[role=tab]:has-text('雅思语料')")
    page.wait_for_timeout(500)

    # E + F: first frame matches source card, landed frame matches type-area,
    # shell carries no text.  Sample the flight rect every frame.
    src = page.evaluate("() => { const r = document.querySelector('.work-row').getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; }")
    page.evaluate("""() => {
      window.__fs = []; window.__sampling = true;
      (function s() {
        const f = document.querySelector('.flight--morph');
        if (f) { const r = f.getBoundingClientRect(); window.__fs.push({x: r.x, y: r.y, w: r.width, h: r.height, tx: f.textContent}); }
        if (window.__sampling) requestAnimationFrame(s);
      })();
    }""")
    page.click(".work-row")
    page.wait_for_selector(".stage .type-input", timeout=10000)
    page.wait_for_timeout(650)
    page.evaluate("() => { window.__sampling = false; }")
    d = page.evaluate("""() => {
      const ta = document.querySelector('.type-area').getBoundingClientRect();
      const fs = window.__fs;
      return {first: fs[0] || null, last: fs[fs.length - 1] || null, count: fs.length,
              ta: {x: ta.x, y: ta.y, w: ta.width, h: ta.height},
              anyText: fs.some(s => s.tx && s.tx.length)};
    }""")
    def err(a, b):
        return max(abs(a["x"] - b["x"]), abs(a["y"] - b["y"]), abs(a["w"] - b["w"]), abs(a["h"] - b["h"]))
    first_err = err(d["first"], src) if d["first"] else 999
    last_err = err(d["last"], d["ta"]) if d["last"] else 999
    rec("morph.first_frame", d["count"] >= 2 and first_err <= 2, {"src": src, "first": d["first"], "err": first_err, "frames": d["count"]})
    rec("morph.landed_frame", last_err <= 2, {"ta": d["ta"], "last": d["last"], "err": last_err})
    rec("morph.no_text", not d["anyText"], {"anyText": d["anyText"]})

    # G: Esc mid-morph clears the shell within 300ms, no residual geometry anim
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    if page.locator(".dialog.open").count():
        page.click(".dialog .btn--danger")
    page.wait_for_timeout(400)
    page.click(".rooms button:has-text('素材')")
    page.wait_for_timeout(400)
    page.click("button[role=tab]:has-text('雅思语料')")
    page.wait_for_timeout(400)
    page.click(".work-row")
    page.wait_for_timeout(210)
    page.keyboard.press("Escape")
    page.wait_for_timeout(320)
    g = page.evaluate("""() => ({
      flight: document.querySelectorAll('.flight').length,
      flightAnims: document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.classList && a.effect.target.classList.contains('flight')).length
    })""")
    rec("morph.interrupt", g["flight"] == 0 and g["flightAnims"] == 0, g)
    if page.locator(".dialog.open").count():
        page.click(".dialog .btn--danger")
    page.wait_for_timeout(300)

    # H: off level — stage visible <50ms from click, flight never appears
    ctx.request.put(BASE + "/api/prefs", data={"motion": "off"})
    page.reload(wait_until="networkidle")
    page.wait_for_timeout(700)
    page.click(".rooms button:has-text('素材')")
    page.wait_for_timeout(400)
    page.click("button[role=tab]:has-text('雅思语料')")
    page.wait_for_timeout(400)
    h = page.evaluate("""() => {
      const t0 = performance.now();
      document.querySelector('.work-row').click();
      return {dt: performance.now() - t0, stage: !!document.querySelector('.stage'), flight: document.querySelectorAll('.flight').length};
    }""")
    rec("morph.off", h["stage"] and h["dt"] < 50 and h["flight"] == 0, h)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    if page.locator(".dialog.open").count():
        page.click(".dialog .btn--danger")
    page.wait_for_timeout(300)
    ctx.request.put(BASE + "/api/prefs", data={"motion": "full"})
    page.reload(wait_until="networkidle")
    page.wait_for_timeout(700)

    # I: return restores scrollY (+-2px) and the practised row shows a done mark
    page.click(".rooms button:has-text('素材')")
    page.wait_for_timeout(500)
    page.evaluate("() => window.scrollTo(0, 240)")
    page.wait_for_timeout(200)
    y0 = page.evaluate("() => window.scrollY")
    page.click(".work-row")
    page.wait_for_selector(".dialog.open")
    page.click(".dialog .btn--primary")
    page.wait_for_selector(".stage .type-input", timeout=10000)
    type_words(page)
    page.click(".result-actions .btn:has-text('返回工作台')")
    page.wait_for_timeout(700)
    i = page.evaluate("""() => ({
      y: window.scrollY,
      done: !!document.querySelector('.work-row .status-dot.done')
    })""")
    rec("morph.return_scroll", abs(i["y"] - y0) <= 2 and i["done"], {"y0": y0, **i})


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

        # ---------- v1.3 shared-element morph contracts E–I
        morph_check(page, ctx)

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
