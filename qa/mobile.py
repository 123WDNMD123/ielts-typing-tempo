#!/usr/bin/env python3
"""Mobile device-matrix QA — PLAN-v1.2-mobile.md §3F / §5 / §6（F1）.

Run against the isolated QA instance (default http://127.0.0.1:8202):
    TEMPO_QA_PASSWORD=... python3 qa/mobile.py
Optional env:
    BASE            isolated instance URL (isolation gate: see _isolation.py)
    CHROMIUM_PATH   Chromium executable (default /usr/bin/chromium-browser)
    SHOTS           screenshot directory (default qa/shots/, gitignored)

Matrix (Chromium, DPR 2–3): 320x568 / 360x740 / 390x844 / 414x896 /
768x1024 / landscape 844x390.  Per viewport: boot/login, today, practice
dialog, typing stage (10 words), result, review, settings sheet, palette.
Dark & reduced-motion scenes run on the reference viewport 390x844.

Automated assertions (PLAN §5; TDD contracts for A–D):
  a  horizontal overflow <= 1px (scrollWidth <= clientWidth + 1) per scene;
  b  visible clickables (button/a/input/[role=button]) hit area >= 44x44.
     Spacing compensation rule: an undersized element passes when its rect,
     expanded on each side toward the midpoint of the gap to the nearest
     adjacent clickable on that side (expansion capped at what is needed to
     reach 44px), still yields an effective box >= 44x44. 0.5px rounding
     tolerance.  Covered/inert/offscreen/disabled elements are excluded;
  c  keyboard contract: html[data-keyboard="open|closed"], --kb / --vvh,
     stage padding-bottom:var(--kb), [data-kb-close] button.  Android
     resizes-content is simulated by compressing the viewport height; the
     current char (.char.active / .focus-word) and the main stage CTA must be
     fully inside the visual viewport; focus must not zoom (scale=1, input
     font >= 16px).  Real soft keyboards / IME are manual-only (D6);
  d  breakpoints: <=767px dock (nav#dock) visible + top rooms hidden;
     768–900px masthead rooms visible + no dock;
  e  sheet: .sheet-grip drag handle (bottom sheets), drag-to-close, scrim
     click closes, Android back (page.go_back()) closes only the top layer
     without losing the route, background scroll lock + scrollY restore;
  f  safe-area: simulated insets (CDP env() override when available, else a
     documented --sa-* CSS-var fallback) must be consumed by masthead /
     stage-head / dialog-foot / sheet-foot / toast (and dock or masthead/main
     for landscape left/right insets);
  g  axe from local qa/axe.min.js (never over HTTP): today / stage / sheet /
     dialog / auth, 0 serious/critical;
  h  console error / pageerror == 0.

Contract failures are honest FAILs; JSON distinguishes status:
  "pass" | "defect" (implemented but broken) | "contract-missing"
  (contract selector/variable/behaviour not implemented yet).
Outputs: qa/shots/mobile-<viewport>-<scene>.png + qa/mobile.json.
Exit code non-zero when any check fails; prints SUMMARY x/y PASS.
"""
import json
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from _isolation import base_url, credentials, shots_dir

BASE = base_url()
SHOTS = shots_dir()
USERNAME, PASSWORD = credentials("student")
AXE = Path(__file__).resolve().parent / "axe.min.js"
CHROMIUM = os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium-browser")
REPORT = Path(__file__).resolve().parent / "mobile.json"
RUN_ID = str(int(time.time()))[-6:]  # unique seed words per run (QA DB persists)

MATRIX = [
    {"label": "320x568", "width": 320, "height": 568, "dpr": 2, "orientation": "portrait"},
    {"label": "360x740", "width": 360, "height": 740, "dpr": 3, "orientation": "portrait"},
    {"label": "390x844", "width": 390, "height": 844, "dpr": 3, "orientation": "portrait"},
    {"label": "414x896", "width": 414, "height": 896, "dpr": 2, "orientation": "portrait"},
    {"label": "768x1024", "width": 768, "height": 1024, "dpr": 2, "orientation": "portrait"},
    {"label": "844x390", "width": 844, "height": 390, "dpr": 3, "orientation": "landscape"},
]
REFERENCE = MATRIX[2]  # 390x844 for dark / reduced-motion scenes

CONTRACTS = {
    "keyboard": ["html[data-keyboard]", "--kb", "--vvh", "[data-kb-close]",
                 ".stage padding-bottom:var(--kb)"],
    "safe-area": ["--sa-top", "--sa-right", "--sa-bottom", "--sa-left",
                  "masthead/stage-head/dialog-foot/sheet-foot/toast padding"],
    "sheet": [".sheet-grip", "history.pushState on open + popstate closes top layer",
              "body scroll lock + scrollY restore"],
    "breakpoints": ["nav#dock visible <=767", ".rooms hidden <=767",
                    ".rooms visible + no dock 768-900"],
}

# PLAN §6 人工 / D6：headless Chromium 无法覆盖，真机回归（F2）执行。
MANUAL_ONLY = [
    "真机软键盘弹起/收起（iOS Safari 覆盖式键盘、Android Chrome resizes-content）下 caret/输入区/CTA 可见性",
    "真机 IME 整词上屏/自动纠错的可见反馈与英文键盘引导（D2 决策）",
    "真机 TTS 语音可用性与首次触摸解锁 AudioContext",
    "系统分享面板 navigator.share（依赖 HTTPS，D3）与下载降级提示",
    "真机旋转、后台切回、地址栏伸缩（svh/dvh 回退）",
    "系统级 200% 动态字体下无裁切/无不可达控件",
    "VoiceOver / TalkBack 读屏完成 登录→练一句→结算",
    "真机 Lighthouse（Performance>=90、LCP<2.5s、CLS<0.1）与舞台 >=55fps、无 >100ms 长任务",
]

results = []
skipped = []


def rec(name, ok, detail, status=None):
    if status is None:
        status = "pass" if ok else "defect"
    results.append({"case": name, "ok": bool(ok), "status": status, "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False)[:600], flush=True)


def skip(name, reason):
    skipped.append({"case": name, "reason": reason})
    print("SKIP " + name + " :: " + reason, flush=True)


def px(value):
    """Parse a CSS px value ('220px' / '220' / '') to float, 0 on failure."""
    try:
        return float(str(value).strip().rstrip("px"))
    except (TypeError, ValueError):
        return 0.0


def api_login(ctx):
    resp = ctx.request.post(BASE + "/api/auth/login", data={"username": USERNAME, "password": PASSWORD})
    assert resp.status == 200, resp.text()


def shot(page, label, scene):
    page.screenshot(path=str(SHOTS / ("mobile-%s-%s.png" % (label, scene))))


def axe_scan(page, case):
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
    rec(case, not severe, {"serious": severe[:6], "all": [v["id"] for v in data]})


OVERFLOW_JS = """() => ({
  scrollWidth: document.documentElement.scrollWidth,
  clientWidth: document.documentElement.clientWidth,
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
})"""

# 44x44 hit-area sweep with documented spacing compensation (see module docstring).
HITS_JS = """() => {
  const MIN = 44, TOL = 0.5;
  const nodes = Array.from(document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]'));
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const vis = [];
  for (const n of nodes) {
    if (n.disabled || n.closest('[inert]') || n.closest('[aria-hidden="true"]')) continue;
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
    const r = n.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) continue;
    const cx = Math.min(Math.max(r.left + r.width / 2, 1), vw - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 1), vh - 1);
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || !(hit === n || n.contains(hit) || hit.contains(n))) continue;
    vis.push({n, r});
  }
  const rects = vis.map(v => v.r);
  const fails = [];
  let compensated = 0;
  for (const {n, r} of vis) {
    if (r.width >= MIN - TOL && r.height >= MIN - TOL) continue;
    const needW = Math.max(0, MIN - r.width), needH = Math.max(0, MIN - r.height);
    let left = r.left - needW / 2, right = r.right + needW / 2;
    let top = r.top - needH / 2, bottom = r.bottom + needH / 2;
    for (const o of rects) {
      if (o === r) continue;
      const vOverlap = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
      const hOverlap = Math.min(r.right, o.right) - Math.max(r.left, o.left);
      if (vOverlap > 0) {
        if (o.right <= r.left + 0.5) left = Math.max(left, (o.right + r.left) / 2);
        else if (o.left >= r.right - 0.5) right = Math.min(right, (o.left + r.right) / 2);
      }
      if (hOverlap > 0) {
        if (o.bottom <= r.top + 0.5) top = Math.max(top, (o.bottom + r.top) / 2);
        else if (o.top >= r.bottom - 0.5) bottom = Math.min(bottom, (o.top + r.bottom) / 2);
      }
    }
    const ew = right - left, eh = bottom - top;
    if (ew >= MIN - TOL && eh >= MIN - TOL) { compensated++; continue; }
    const cls = (typeof n.className === 'string' && n.className.trim())
      ? '.' + n.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
    fails.push({
      el: n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + cls
          + (n.getAttribute('aria-label') ? '[' + n.getAttribute('aria-label') + ']' : ''),
      text: (n.textContent || '').trim().slice(0, 16),
      w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10,
      effW: Math.round(ew * 10) / 10, effH: Math.round(eh * 10) / 10
    });
  }
  return {checked: vis.length, failCount: fails.length, fails: fails.slice(0, 12), compensated};
}"""

BREAKPOINT_JS = """() => {
  const disp = n => n ? getComputedStyle(n).display : 'absent';
  return {
    width: document.documentElement.clientWidth,
    dock: disp(document.getElementById('dock')),
    rooms: disp(document.querySelector('.rooms')),
    masthead: disp(document.getElementById('masthead'))
  };
}"""

SCRIM_POINT_JS = """(sel) => {
  const overlay = document.querySelector(sel);
  const scrim = document.querySelector('.scrim.open') || document.querySelector('.scrim');
  if (!overlay || !scrim) return null;
  const r = overlay.getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const pts = [];
  if (r.top > 8) pts.push([vw / 2, r.top / 2]);
  if (r.left > 8) pts.push([r.left / 2, vh / 2]);
  if (vw - r.right > 8) pts.push([(vw + r.right) / 2, vh / 2]);
  if (vh - r.bottom > 8) pts.push([vw / 2, (vh + r.bottom) / 2]);
  for (const p of pts) {
    const hit = document.elementFromPoint(p[0], p[1]);
    if (hit && (hit === scrim || scrim.contains(hit))) return {x: p[0], y: p[1]};
  }
  return null;
}"""

SA_VARS_JS = """() => {
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const k of ['--sa-top', '--sa-right', '--sa-bottom', '--sa-left']) out[k] = cs.getPropertyValue(k).trim();
  return out;
}"""

SA_SURFACES_JS = """(insets) => {
  const out = [];
  const num = v => parseFloat(v) || 0;
  const pad = (sel, side, need, name) => {
    const n = document.querySelector(sel);
    if (!n) return;
    const v = num(getComputedStyle(n)[side]);
    out.push({surface: name, side, value: Math.round(v * 10) / 10, need, ok: v >= need - 1});
  };
  pad('#masthead', 'paddingTop', insets.top, 'masthead');
  pad('.stage-head', 'paddingTop', insets.top, 'stage-head');
  pad('.dialog.open .dialog-foot', 'paddingBottom', insets.bottom, 'dialog-foot');
  pad('.sheet.open .sheet-foot', 'paddingBottom', insets.bottom, 'sheet-foot');
  const dock = document.getElementById('dock');
  const dockVisible = dock && getComputedStyle(dock).display !== 'none';
  if (dockVisible) {
    pad('#dock', 'paddingLeft', insets.left, 'dock');
    pad('#dock', 'paddingRight', insets.right, 'dock');
    pad('#dock', 'paddingBottom', insets.bottom, 'dock');
  } else if (insets.left > 0 || insets.right > 0) {
    const mast = document.getElementById('masthead');
    const main = document.getElementById('main');
    const ms = mast ? getComputedStyle(mast) : null;
    const mn = main ? getComputedStyle(main) : null;
    const lv = Math.max(ms ? num(ms.paddingLeft) : 0, mn ? num(mn.paddingLeft) : 0);
    const rv = Math.max(ms ? num(ms.paddingRight) : 0, mn ? num(mn.paddingRight) : 0);
    out.push({surface: 'masthead|main', side: 'paddingLeft', value: lv, need: insets.left, ok: lv >= insets.left - 1});
    out.push({surface: 'masthead|main', side: 'paddingRight', value: rv, need: insets.right, ok: rv >= insets.right - 1});
  }
  const tr = document.getElementById('toast-root');
  if (tr) {
    const bottom = num(getComputedStyle(tr).bottom);
    const dockH = dockVisible ? dock.getBoundingClientRect().height : 0;
    const need = Math.max(insets.bottom, dockH);
    out.push({surface: 'toast-root', side: 'bottom', value: Math.round(bottom * 10) / 10,
              need: Math.round(need * 10) / 10, ok: bottom >= need - 1});
  }
  return out;
}"""

KEYBOARD_STATE_JS = """() => {
  const cs = getComputedStyle(document.documentElement);
  const vv = window.visualViewport;
  const stage = document.querySelector('.stage');
  const stageBody = document.querySelector('.stage-body');
  const active = document.querySelector('.char.active') || document.querySelector('.focus-word');
  const cta = document.querySelector('.stage .word-card .btn--primary')
    || document.querySelector('.stage-foot .btn--primary')
    || document.querySelector('.stage-foot .btn')
    || document.querySelector('.stage .btn--primary');
  const rect = n => {
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return {top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left),
            right: Math.round(r.right), h: Math.round(r.height)};
  };
  const vh = vv ? vv.height : window.innerHeight;
  const vw = vv ? vv.width : window.innerWidth;
  const visible = r => !!r && r.h > 0 && r.top >= -1 && r.bottom <= vh + 1 && r.left >= -1 && r.right <= vw + 1;
  const ar = rect(active), cr = rect(cta);
  const closeBtn = document.querySelector('[data-kb-close]');
  let closeVisible = false;
  if (closeBtn) {
    const r = closeBtn.getBoundingClientRect();
    closeVisible = r.width > 0 && r.height > 0 && r.top >= -1 && r.bottom <= vh + 1;
  }
  return {
    hasAttr: document.documentElement.hasAttribute('data-keyboard'),
    dataKeyboard: document.documentElement.getAttribute('data-keyboard'),
    kb: cs.getPropertyValue('--kb').trim(),
    vvh: cs.getPropertyValue('--vvh').trim(),
    vvHeight: vv ? vv.height : window.innerHeight,
    innerHeight: window.innerHeight,
    stagePadBottom: stage ? parseFloat(getComputedStyle(stage).paddingBottom) || 0 : null,
    stageBodyPadBottom: stageBody ? parseFloat(getComputedStyle(stageBody).paddingBottom) || 0 : null,
    active: ar, activeVisible: visible(ar),
    cta: cr, ctaVisible: visible(cr),
    ctaLabel: cta ? (cta.getAttribute('aria-label') || cta.textContent || '').trim().slice(0, 20) : null,
    closeBtn: !!closeBtn, closeVisible
  };
}"""


def sweep(page, label, scene):
    ov = page.evaluate(OVERFLOW_JS)
    rec("%s.%s.overflow" % (label, scene), ov["overflow"] <= 1, ov)
    hits = page.evaluate(HITS_JS)
    rec("%s.%s.hits" % (label, scene), hits["failCount"] == 0, hits)


def goto_room(page, label):
    """Navigate via whichever nav is actually visible (dock vs rooms).

    The breakpoint contract (<=767 dock / 768-900 rooms) is asserted
    separately; navigation must keep working on both old and new cascades.
    """
    dock_visible = page.evaluate(
        "() => { const d = document.getElementById('dock'); return !!d && getComputedStyle(d).display !== 'none'; }")
    sel = (".dock button:has-text('%s')" if dock_visible else ".rooms button:has-text('%s')") % label
    page.click(sel)
    page.wait_for_timeout(650)


def check_breakpoints(page, label):
    bp = page.evaluate(BREAKPOINT_JS)
    if bp["dock"] == "absent" or bp["masthead"] == "absent":
        rec(label + ".breakpoints", False, bp, status="contract-missing")
        return
    w = bp["width"]
    if w <= 767:
        ok = bp["dock"] != "none" and bp["rooms"] == "none"
        rule = "<=767: dock visible, rooms hidden"
    elif w <= 900:
        ok = bp["dock"] == "none" and bp["rooms"] != "none" and bp["masthead"] != "none"
        rule = "768-900: masthead rooms visible, no dock"
    else:
        ok = bp["dock"] == "none" and bp["rooms"] != "none"
        rule = ">900: desktop rooms, no dock"
    rec(label + ".breakpoints", ok, dict(bp, rule=rule))


def safe_area_setup(page, vp):
    """Simulate notch/home insets. Prefer real env() via CDP; fall back to
    injecting --sa-* values (tests padding consumption only, flagged in JSON)."""
    if vp["orientation"] == "landscape":
        insets = {"top": 0, "right": 44, "bottom": 21, "left": 44}
    else:
        insets = {"top": 47, "right": 0, "bottom": 34, "left": 0}
    mode = "css-var-fallback"
    try:
        cdp = page.context.new_cdp_session(page)
        cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": insets})
        mode = "cdp-env"
    except Exception:
        pass
    probe = page.evaluate(SA_VARS_JS)
    missing = [k for k, v in probe.items() if not v]
    sa = {"insets": insets, "mode": mode, "vars": probe, "missing": missing}
    sa_inject_fallback(page, sa)
    return sa


def sa_inject_fallback(page, sa):
    if not sa["missing"] and sa["mode"] == "css-var-fallback":
        i = sa["insets"]
        page.add_style_tag(content="html:root{--sa-top:%dpx;--sa-right:%dpx;--sa-bottom:%dpx;--sa-left:%dpx;}"
                           % (i["top"], i["right"], i["bottom"], i["left"]))


def sa_collect(page, sa, checks):
    if not sa["missing"]:
        checks.extend(page.evaluate(SA_SURFACES_JS, sa["insets"]))


def open_settings(page):
    page.click('.mast-tools .icon-btn[aria-label="设置"]')
    page.wait_for_selector(".sheet.open", timeout=8000)
    page.wait_for_timeout(750)  # let the flight/slide settle


def close_sheet_via_scrim(page):
    pt = page.evaluate(SCRIM_POINT_JS, ".sheet.open")
    if pt:
        page.mouse.click(pt["x"], pt["y"])
    else:
        page.click(".sheet-head .icon-btn")
    page.wait_for_timeout(650)


def sheet_scene(page, label, sa, sa_checks):
    """Settings sheet: grip / scroll lock / scrim / Android back / drag."""
    # background scroll setup on the current room
    scroll_info = page.evaluate("""() => {
      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo(0, Math.min(240, max));
      const anchor = document.querySelector('.room-title');
      return {max, y: window.scrollY, anchorTop: anchor ? anchor.getBoundingClientRect().top : null};
    }""")
    page.wait_for_timeout(250)
    scrollable = scroll_info["max"] >= 40 and scroll_info["anchorTop"] is not None

    open_settings(page)
    sheet = page.evaluate("""() => {
      const s = document.querySelector('.sheet.open');
      if (!s) return null;
      const r = s.getBoundingClientRect();
      return {w: r.width, vw: document.documentElement.clientWidth,
              bottomSheet: r.width >= 0.9 * document.documentElement.clientWidth,
              grip: !!s.querySelector('.sheet-grip')};
    }""")
    if sheet is None:
        rec(label + ".sheet.open", False, {"reason": "settings sheet did not open"})
        return

    # e1: drag handle (bottom sheets only; side panel at 768+ has no grip contract)
    if sheet["bottomSheet"]:
        rec(label + ".sheet.grip", sheet["grip"], {"grip": sheet["grip"]},
            status=None if sheet["grip"] else "contract-missing")
    else:
        skip(label + ".sheet.grip", "side-panel sheet (768-900), bottom-sheet grip contract not applicable")

    sa_collect(page, sa, sa_checks)
    axe_scan(page, label + ".sheet.axe")
    sweep(page, label, "sheet")
    shot(page, label, "sheet")

    # e2: background scroll lock
    if scrollable:
        lock = page.evaluate("""(before) => {
          window.scrollBy(0, 260);
          const anchor = document.querySelector('.room-title');
          const b = getComputedStyle(document.body);
          const h = getComputedStyle(document.documentElement);
          return {
            anchorTop: anchor ? anchor.getBoundingClientRect().top : null,
            scrollY: window.scrollY,
            bodyPosition: b.position, bodyOverflow: b.overflow, htmlOverflow: h.overflow,
            anchorBefore: before.anchorTop
          };
        }""", scroll_info)
        page.wait_for_timeout(200)
        locked = lock["anchorTop"] is not None and abs(lock["anchorTop"] - lock["anchorBefore"]) <= 1
        mechanism = lock["bodyPosition"] == "fixed" or lock["bodyOverflow"] == "hidden" or lock["htmlOverflow"] == "hidden"
        status = None if locked else ("defect" if mechanism else "contract-missing")
        rec(label + ".sheet.scroll_lock", locked, dict(lock, mechanism=mechanism), status=status)
    else:
        skip(label + ".sheet.scroll_lock", "background room not scrollable at this viewport")

    # e3: scrim click closes + scroll position restored
    pt = page.evaluate(SCRIM_POINT_JS, ".sheet.open")
    if pt is None:
        rec(label + ".sheet.scrim_close", False,
            {"reason": "scrim fully covered by sheet; no exposed scrim area to click"})
        close_sheet_via_scrim(page)
    else:
        page.mouse.click(pt["x"], pt["y"])
        page.wait_for_timeout(700)
        closed = page.evaluate("() => !document.querySelector('.sheet.open') && !document.querySelector('.sheet')")
        rec(label + ".sheet.scrim_close", closed, {"closed": closed, "point": pt})
    if scrollable:
        restored = page.evaluate("""(before) => {
          const anchor = document.querySelector('.room-title');
          return {y: window.scrollY, anchorTop: anchor ? anchor.getBoundingClientRect().top : null,
                  y0: before.y, anchor0: before.anchorTop};
        }""", scroll_info)
        ok = abs(restored["y"] - restored["y0"]) <= 2 and abs(restored["anchorTop"] - restored["anchor0"]) <= 2
        rec(label + ".sheet.scroll_restore", ok, restored)

    # e4: Android back closes only the sheet, route intact
    page.evaluate("() => { window.__qaBackMarker = location.hash; }")
    hash_before = page.evaluate("() => location.hash")
    hist_before = page.evaluate("() => history.length")
    open_settings(page)
    hist_after = page.evaluate("() => history.length")
    pushed = hist_after > hist_before
    page.go_back(wait_until="domcontentloaded")
    page.wait_for_timeout(700)
    back = page.evaluate("""(h) => ({
      sheetOpen: !!document.querySelector('.sheet.open'),
      hash: location.hash, hashBefore: h,
      marker: window.__qaBackMarker || null,
      roomIntact: !!document.querySelector('.room-title') && !document.querySelector('.error-box')
    })""", hash_before)
    ok = pushed and not back["sheetOpen"] and back["hash"] == back["hashBefore"] \
        and back["marker"] == back["hashBefore"] and back["roomIntact"]
    rec(label + ".sheet.android_back", ok, dict(back, pushed=pushed, histBefore=hist_before, histAfter=hist_after),
        status=None if ok else ("contract-missing" if not pushed else "defect"))
    if page.locator(".sheet.open").count():
        close_sheet_via_scrim(page)

    # e5: drag the grip down to close (pointer drag; bottom sheets with grip only)
    if sheet["bottomSheet"] and sheet["grip"]:
        open_settings(page)
        box = page.locator(".sheet.open .sheet-grip").bounding_box()
        if box:
            cx = box["x"] + box["width"] / 2
            cy = box["y"] + box["height"] / 2
            page.mouse.move(cx, cy)
            page.mouse.down()
            for i in range(1, 9):
                page.mouse.move(cx, cy + i * 18)
                page.wait_for_timeout(24)
            page.mouse.up()
            page.wait_for_timeout(700)
        closed = page.evaluate("() => !document.querySelector('.sheet.open')")
        rec(label + ".sheet.drag_close", closed, {"dragPx": 144, "closed": closed})
        if page.locator(".sheet.open").count():
            close_sheet_via_scrim(page)
    elif sheet["bottomSheet"]:
        rec(label + ".sheet.drag_close", False, {"reason": ".sheet-grip missing; drag-to-close untestable"},
            status="contract-missing")


def ime_check(page, label):
    """D2 regression: whole-word IME commits and paste must be rejected with
    visible feedback and must not advance the engine (single-char policy)."""
    page.locator(".stage .type-input").focus()
    page.wait_for_timeout(250)
    before = page.evaluate("() => (document.querySelector('.focus-word') || {}).textContent || ''")
    cdp = page.context.new_cdp_session(page)
    cdp.send("Input.imeSetComposition", {"text": "hello", "selectionStart": 5, "selectionEnd": 5})
    cdp.send("Input.insertText", {"text": "hello"})
    page.wait_for_timeout(450)
    st = page.evaluate("""() => ({
      word: (document.querySelector('.focus-word') || {}).textContent || '',
      toast: Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join('|'),
      inputVal: (document.querySelector('.type-input') || {}).value || ''
    })""")
    rec(label + ".stage.ime_reject",
        st["word"] == before and "逐字" in st["toast"] and st["inputVal"] == "",
        dict(st, before=before))
    page.wait_for_timeout(1600)  # let the 1.5s notice throttle expire
    page.evaluate("""() => {
      const input = document.querySelector('.type-input');
      const dt = new DataTransfer();
      dt.setData('text/plain', 'pasted words');
      input.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true}));
    }""")
    page.wait_for_timeout(450)
    st2 = page.evaluate("""() => ({
      word: (document.querySelector('.focus-word') || {}).textContent || '',
      toast: Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join('|'),
      inputVal: (document.querySelector('.type-input') || {}).value || ''
    })""")
    rec(label + ".stage.paste_reject",
        st2["word"] == before and "逐字" in st2["toast"] and st2["inputVal"] == "",
        dict(st2, before=before))


def stage_scene(page, label, vp, sa, sa_checks):
    """Practice dialog -> stage: axe, keyboard simulation, Android back."""
    page.click(".mode-row:first-child")
    page.wait_for_selector(".dialog.open", timeout=8000)
    page.wait_for_timeout(500)
    axe_scan(page, label + ".dialog.axe")
    sa_collect(page, sa, sa_checks)
    sweep(page, label, "dialog")
    shot(page, label, "dialog")
    hist_before = page.evaluate("() => history.length")
    page.click(".dialog .btn--primary")
    page.wait_for_selector(".stage .type-input", timeout=10000)
    page.wait_for_timeout(400)
    hist_after = page.evaluate("() => history.length")
    stage_pushed = hist_after > hist_before

    # §5.3 focus must not zoom; input font >= 16px
    nz = page.evaluate("""() => {
      const vv = window.visualViewport;
      const input = document.querySelector('.stage .type-input');
      return {scale: vv ? vv.scale : 1,
              fontSize: input ? parseFloat(getComputedStyle(input).fontSize) : 0,
              active: document.activeElement ? document.activeElement.tagName : ''};
    }""")
    rec(label + ".stage.no_zoom", abs(nz["scale"] - 1) < 0.01 and nz["fontSize"] >= 16, nz)

    sa_collect(page, sa, sa_checks)
    axe_scan(page, label + ".stage.axe")
    sweep(page, label, "stage")
    shot(page, label, "stage")

    # ---- keyboard: compress viewport height (Android resizes-content simulation)
    w, h = vp["width"], vp["height"]
    kb_sim = max(220, round(h * 0.42))
    page.set_viewport_size({"width": w, "height": h - kb_sim})
    page.wait_for_timeout(550)
    st = page.evaluate(KEYBOARD_STATE_JS)
    shot(page, label, "keyboard")
    contract_missing = (not st["hasAttr"]) or (not st["kb"]) or (not st["vvh"]) or (not st["closeBtn"])
    kb_px = px(st["kb"])
    vvh_px = px(st["vvh"])
    # resizes-content simulation shrinks the layout itself (inner == vvHeight):
    # --kb correctly stays 0 there (no double yield).  Overlay-style keyboards
    # (iOS) keep the layout full-height and must yield via --kb > 0.
    resized_mode = abs(st["innerHeight"] - st["vvHeight"]) <= 2
    kb_ok = (kb_px == 0) if resized_mode else (kb_px > 0)
    pad_ok = st["stagePadBottom"] is not None and st["stagePadBottom"] >= (0 if resized_mode else kb_px - 1)
    contract_ok = (st["dataKeyboard"] == "open" and kb_ok
                   and abs(vvh_px - st["vvHeight"]) <= 2
                   and pad_ok
                   and st["closeVisible"])
    rec(label + ".stage.keyboard.contract", contract_ok,
        dict(st, kbSim=kb_sim, contractMissing=contract_missing),
        status=None if contract_ok else ("contract-missing" if contract_missing else "defect"))
    visible_ok = st["activeVisible"] and st["ctaVisible"] and st["cta"] is not None
    rec(label + ".stage.keyboard.visible", visible_ok,
        {"active": st["active"], "activeVisible": st["activeVisible"],
         "cta": st["cta"], "ctaLabel": st["ctaLabel"], "ctaVisible": st["ctaVisible"],
         "vvHeight": st["vvHeight"], "kbSim": kb_sim},
        status=None if visible_ok else ("contract-missing" if contract_missing else "defect"))

    # close via [data-kb-close], then restore the viewport
    if st["closeBtn"]:
        page.click("[data-kb-close]")
        page.wait_for_timeout(400)
        after = page.evaluate("""() => ({
          active: document.activeElement ? document.activeElement.tagName : '',
          attr: document.documentElement.getAttribute('data-keyboard'),
          kb: getComputedStyle(document.documentElement).getPropertyValue('--kb').trim()
        })""")
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(450)
        restored_attr = page.evaluate("() => document.documentElement.getAttribute('data-keyboard')")
        close_ok = (after["active"] != "TEXTAREA" and after["attr"] == "closed"
                    and px(after["kb"]) == 0 and restored_attr == "closed")
        rec(label + ".stage.keyboard.close", close_ok,
            dict(after, restoredAttr=restored_attr),
            status=None if close_ok else ("contract-missing" if contract_missing else "defect"))
    else:
        rec(label + ".stage.keyboard.close", False,
            {"reason": "[data-kb-close] not implemented"}, status="contract-missing")
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(450)

    # ---- D2: IME whole-word / paste rejection with visible feedback
    ime_check(page, label)

    # ---- Android back on the stage: only top layer closes, route/data intact
    page.evaluate("() => { window.__qaBackMarker = location.hash; }")
    hash_before = page.evaluate("() => location.hash")
    page.go_back(wait_until="domcontentloaded")
    page.wait_for_timeout(700)
    back = page.evaluate("""(h) => ({
      stageOpen: !!document.querySelector('.stage'),
      confirmOpen: !!document.querySelector('.dialog.open'),
      hash: location.hash, hashBefore: h,
      marker: window.__qaBackMarker || null
    })""", hash_before)
    ok = stage_pushed and (not back["stageOpen"] or back["confirmOpen"]) \
        and back["hash"] == back["hashBefore"] and back["marker"] == back["hashBefore"]
    rec(label + ".stage.android_back", ok, dict(back, pushed=stage_pushed),
        status=None if ok else ("contract-missing" if not stage_pushed else "defect"))

    # normalize: leave any confirm/stage, then re-enter a fresh stage for typing
    for _ in range(4):
        if page.locator(".dialog.open").count():
            if page.locator(".dialog .btn--danger").count():
                page.click(".dialog .btn--danger")
            else:
                page.click(".dialog .dialog-close")
            page.wait_for_timeout(500)
        elif page.locator(".stage").count():
            page.click('.stage [aria-label="结束练习并返回"]')
            page.wait_for_timeout(500)
        else:
            break
    page.wait_for_timeout(400)


def typing_scene(page, label):
    """Type the daily round of 10 words for real, then verify the result."""
    goto_room(page, "训练")
    page.click(".mode-row:first-child")
    page.wait_for_selector(".dialog.open", timeout=8000)
    page.click(".dialog .btn--primary")
    page.wait_for_selector(".stage .type-input", timeout=10000)
    page.wait_for_timeout(300)
    page.locator(".stage .type-input").focus()
    typed = 0
    for _ in range(30):
        word = page.evaluate("() => (document.querySelector('.focus-word') || {}).textContent || ''")
        if not word or word == "完成":
            break
        page.keyboard.type(word, delay=235)
        page.wait_for_selector(".word-card", timeout=8000)
        typed += 1
        page.keyboard.press("Space")
        page.wait_for_timeout(160)
    page.wait_for_selector(".result", timeout=15000)
    page.wait_for_timeout(900)
    result = page.evaluate("""() => ({
      wpm: (document.querySelector('.result-wpm') || {}).textContent || '',
      status: (document.querySelector('[data-save-status]') || {}).textContent || ''
    })""")
    saved = "已保存" in result["status"] or "个人最佳" in result["status"]
    rec(label + ".result", typed == 10 and saved and float(result["wpm"] or 0) > 0,
        dict(result, typed=typed))
    sweep(page, label, "result")
    shot(page, label, "result")
    page.click(".result-actions .btn:has-text('返回工作台')")
    page.wait_for_timeout(650)


def review_scene(page, label):
    goto_room(page, "回想")
    page.click("#start-review")
    page.wait_for_selector(".flash-card", timeout=8000)
    page.wait_for_timeout(350)
    page.keyboard.press("Space")
    page.wait_for_timeout(500)
    flipped = page.locator(".flash-card.flipped").count() > 0
    graded = 0
    if page.locator('.grade-btn[data-grade="good"]').count():
        page.locator('.grade-btn[data-grade="good"]').click()
        graded += 1
        page.wait_for_timeout(650)
    shot(page, label, "review")
    sweep(page, label, "review")
    rec(label + ".review", flipped and graded >= 1, {"flipped": flipped, "graded": graded})
    if page.locator('.review-top [aria-label="退出复习"]').count():
        page.click('.review-top [aria-label="退出复习"]')
    elif page.locator(".review-summary .btn:has-text('返回生词本')").count():
        page.click(".review-summary .btn:has-text('返回生词本')")
    page.wait_for_timeout(600)


def palette_scene(page, label):
    page.click('.mast-tools .icon-btn[aria-label="打开命令面板"]')
    page.wait_for_selector(".palette.open", timeout=5000)
    page.wait_for_timeout(350)
    items = page.evaluate("() => document.querySelectorAll('.palette-item').length")
    shot(page, label, "palette")
    pt = page.evaluate(SCRIM_POINT_JS, ".palette.open")
    if pt:
        page.mouse.click(pt["x"], pt["y"])
    else:
        page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    closed = page.evaluate("() => !document.querySelector('.palette.open')")
    rec(label + ".palette", items >= 5 and closed, {"items": items, "closedViaScrim": bool(pt), "closed": closed})


def new_mobile_context(browser, vp, **extra):
    return browser.new_context(
        viewport={"width": vp["width"], "height": vp["height"]},
        device_scale_factor=vp["dpr"],
        is_mobile=True, has_touch=True,
        **extra)


def attach_error_watch(page, errors):
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)


def run_viewport(browser, vp):
    label = vp["label"]
    ctx = new_mobile_context(browser, vp, color_scheme="light", reduced_motion="no-preference")
    errors = []
    sa_checks = []
    try:
        page = ctx.new_page()
        attach_error_watch(page, errors)
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(900)
        sa = safe_area_setup(page, vp)

        # ---- boot (guest) + auth dialog + UI login
        boot = page.evaluate("""() => ({
          bootGone: !document.getElementById('boot'),
          loginVisible: !!document.querySelector('.mast-tools .btn--primary'),
          err: !!document.querySelector('.error-box'),
          title: document.title
        })""")
        rec(label + ".boot", boot["bootGone"] and boot["loginVisible"] and not boot["err"], boot)
        sweep(page, label, "boot")
        shot(page, label, "boot")
        check_breakpoints(page, label)

        page.click(".mast-tools .btn--primary")
        page.wait_for_selector(".dialog.open", timeout=5000)
        page.wait_for_timeout(450)
        axe_scan(page, label + ".auth.axe")
        sweep(page, label, "auth")
        shot(page, label, "auth")
        page.fill('input[aria-label="登录账号"]', USERNAME)
        page.fill('input[aria-label="密码"]', PASSWORD)
        page.keyboard.press("Enter")
        page.wait_for_selector(".avatar-btn", timeout=20000)
        rec(label + ".login", True, {"user": USERNAME})

        # baseline prefs + reload (also proves session persistence)
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        ctx.request.put(BASE + "/api/prefs", data={"motion": "full"})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(900)
        sa_inject_fallback(page, sa)
        # Seed fresh due cards per viewport AND per run: earlier viewports/runs
        # grade these words into the future, and mistakes-inflow on an existing
        # favorite only bumps mistypes (never resets SRS — product contract).
        # A run id keeps every run's seeds new regardless of QA DB history.
        seed_words = ["qa%s%sA" % (RUN_ID, label.replace("x", "")), "qa%s%sB" % (RUN_ID, label.replace("x", ""))]
        ctx.request.post(BASE + "/api/favs/mistakes", data={"words": seed_words})
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(900)
        sa_inject_fallback(page, sa)

        # ---- today
        today = page.evaluate("""() => ({
          heading: (document.querySelector('.room-title') || {}).textContent || '',
          err: !!document.querySelector('.error-box'),
          avatar: !!document.querySelector('.avatar-btn')
        })""")
        rec(label + ".today", bool(today["heading"]) and today["avatar"] and not today["err"], today)
        sa_collect(page, sa, sa_checks)
        axe_scan(page, label + ".today.axe")
        sweep(page, label, "today")
        shot(page, label, "today")

        # ---- practice dialog + stage + keyboard + back
        goto_room(page, "训练")
        stage_scene(page, label, vp, sa, sa_checks)

        # ---- type 10 words + result
        typing_scene(page, label)

        # ---- review
        review_scene(page, label)

        # ---- settings sheet behaviours
        sheet_scene(page, label, sa, sa_checks)

        # ---- command palette
        palette_scene(page, label)

        # ---- safe-area aggregate
        sa_ok = (not sa["missing"]) and bool(sa_checks) and all(c["ok"] for c in sa_checks)
        rec(label + ".safearea", sa_ok,
            {"simulation": sa["mode"], "insets": sa["insets"], "missingVars": sa["missing"],
             "surfaces": sa_checks},
            status=None if sa_ok else ("contract-missing" if sa["missing"] else "defect"))

        rec(label + ".console", not errors, {"errors": errors[:8]})
    finally:
        ctx.close()


def run_dark(browser):
    vp = REFERENCE
    ctx = new_mobile_context(browser, vp, color_scheme="dark")
    errors = []
    try:
        api_login(ctx)
        ctx.request.put(BASE + "/api/prefs", data={"theme": "dark"})
        page = ctx.new_page()
        attach_error_watch(page, errors)
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(900)
        state = page.evaluate("""() => ({
          theme: document.documentElement.dataset.theme,
          bg: getComputedStyle(document.body).backgroundColor,
          colorScheme: getComputedStyle(document.documentElement).colorScheme
        })""")
        ok = state["theme"] == "dark" and state["bg"] != "rgb(244, 239, 228)"
        rec("dark.theme", ok, state)
        ov = page.evaluate(OVERFLOW_JS)
        rec("dark.overflow", ov["overflow"] <= 1, ov)
        axe_scan(page, "dark.axe")
        shot(page, vp["label"], "dark")
        rec("dark.console", not errors, {"errors": errors[:6]})
    finally:
        ctx.request.put(BASE + "/api/prefs", data={"theme": "light"})
        ctx.close()


def run_reduced(browser):
    vp = REFERENCE
    ctx = new_mobile_context(browser, vp, reduced_motion="reduce")
    errors = []
    try:
        api_login(ctx)
        ctx.request.put(BASE + "/api/prefs", data={"motion": "full"})
        page = ctx.new_page()
        attach_error_watch(page, errors)
        page.goto(BASE + "/", wait_until="networkidle", timeout=45000)
        page.wait_for_timeout(800)
        level = page.evaluate("() => document.documentElement.dataset.motion")
        goto_room(page, "训练")
        state = page.evaluate("""() => ({
          level: document.documentElement.dataset.motion,
          entering: document.querySelectorAll('.is-entering').length,
          layers: document.querySelectorAll('.view-layer').length,
          anims: document.getAnimations().length
        })""")
        ok = level == "off" and state["level"] == "off" and state["entering"] == 0 and state["layers"] == 1
        rec("reduced.motion", ok, dict(state, bootLevel=level))
        ov = page.evaluate(OVERFLOW_JS)
        rec("reduced.overflow", ov["overflow"] <= 1, ov)
        shot(page, vp["label"], "reduced")
        rec("reduced.console", not errors, {"errors": errors[:6]})
    finally:
        ctx.close()


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=CHROMIUM,
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        for vp in MATRIX:
            try:
                run_viewport(browser, vp)
            except Exception as exc:
                rec(vp["label"] + ".viewport", False, {"error": str(exc)[:400]})
        for name, fn in (("dark", run_dark), ("reduced", run_reduced)):
            try:
                fn(browser)
            except Exception as exc:
                rec(name + ".viewport", False, {"error": str(exc)[:400]})
        browser.close()

    passed = sum(1 for r in results if r["ok"])
    total = len(results)
    contract_missing = [r["case"] for r in results if r["status"] == "contract-missing"]
    defects = [r["case"] for r in results if r["status"] == "defect"]
    payload = {
        "meta": {
            "plan": "docs/PLAN-v1.2-mobile.md §3F/§5/§6",
            "base": BASE,
            "chromium": CHROMIUM,
            "matrix": MATRIX,
            "contracts": CONTRACTS,
            "hitAreaRule": ">=44x44 (0.5px tolerance); spacing compensation expands an undersized rect toward midpoints of gaps to adjacent clickables, capped at 44x44",
            "keyboardSimulation": "viewport height compression (Android resizes-content); real soft keyboards are manual-only (D6)",
            "safeAreaSimulation": "CDP Emulation.setSafeAreaInsetsOverride when available; otherwise --sa-* CSS-var fallback (consumption only)",
        },
        "results": results,
        "failed": [r for r in results if not r["ok"]],
        "contract_missing": contract_missing,
        "defects": defects,
        "skipped": skipped,
        "manual_only": MANUAL_ONLY,
        "summary": {"pass": passed, "total": total},
    }
    REPORT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print("MANUAL-ONLY (D6 / PLAN §6 人工，真机回归 F2 执行):", flush=True)
    for item in MANUAL_ONLY:
        print("  - " + item, flush=True)
    print("SUMMARY", json.dumps({"pass": passed, "total": total,
                                 "contractMissing": len(contract_missing),
                                 "defects": len(defects), "skipped": len(skipped)}, ensure_ascii=False), flush=True)
    print("SUMMARY %d/%d PASS" % (passed, total), flush=True)
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
