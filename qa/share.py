#!/usr/bin/env python3
"""Share-card QA: 1200×675 PNG, contains no login account, downloads."""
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
    print(("PASS " if ok else "FAIL ") + name + " :: " + json.dumps(detail, ensure_ascii=False), flush=True)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        ctx.request.post(BASE + "/api/auth/login", data={"username": "student01", "password": "Tempo-2026!"})
        ctx.request.post(BASE + "/api/records", data={
            "mode": "speed", "label": "分享卡测试", "material": "随机",
            "wpm": 48.6, "acc": 97.2, "chars": 240, "errs": 6, "secs": 60,
        })
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(700)
        page.click(".rooms button:has-text('手记')")
        page.wait_for_timeout(700)
        page.click("#share-best")
        page.wait_for_selector(".dialog.open canvas.share-preview", timeout=8000)
        info = page.evaluate("""() => {
          const c = document.querySelector('canvas.share-preview');
          return {
            width: c.width, height: c.height,
            cssWidth: c.getBoundingClientRect().width,
            title: (document.querySelector('#dlg-title') || {}).textContent,
            text: document.querySelector('.dialog.open').innerText
          };
        }""")
        page.screenshot(path=str(SHOTS / "22-share.png"))
        no_account = "student01" not in info["text"]
        rec("share.canvas", info["width"] == 1200 and info["height"] == 675 and no_account, info)
        with page.expect_download(timeout=15000) as download_info:
            page.click(".dialog.open button:has-text('下载 PNG')")
        download = download_info.value
        path = SHOTS / "share-card.png"
        download.save_as(str(path))
        size = path.stat().st_size
        rec("share.download", size > 20000 and path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", {"bytes": size})
        rec("share.console_clean", not errors, {"errors": errors[:4]})
        ctx.close()
        browser.close()
    passed = sum(1 for r in results if r["ok"])
    print("SUMMARY", json.dumps({"pass": passed, "total": len(results)}), flush=True)
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
