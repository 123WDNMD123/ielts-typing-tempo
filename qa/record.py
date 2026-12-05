#!/usr/bin/env python3
"""Record a short real-browser clip of room transitions, settings flight and focus."""
import os
import shutil
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://127.0.0.1:8200")
SHOTS = Path(os.environ.get("SHOTS", "/root/tempo/app/static/qa"))
SHOTS.mkdir(parents=True, exist_ok=True)
RAW = Path("/tmp/tempo-video")
shutil.rmtree(RAW, ignore_errors=True)
RAW.mkdir(parents=True, exist_ok=True)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path="/usr/bin/chromium-browser", headless=True,
                                    args=["--no-sandbox", "--disable-dev-shm-usage"])
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, record_video_dir=str(RAW),
                                  record_video_size={"width": 1440, "height": 900})
        ctx.request.post(BASE + "/api/auth/login", data={"username": "student01", "password": "Tempo-2026!"})
        page = ctx.new_page()
        page.goto(BASE + "/", wait_until="networkidle")
        page.wait_for_timeout(700)
        for label in ("训练", "素材", "回想", "手记", "今日"):
            page.click(".rooms button:has-text('%s')" % label)
            page.wait_for_timeout(520)
        page.click('.mast-tools .icon-btn[aria-label="设置"]')
        page.wait_for_timeout(700)
        page.click(".sheet-head .icon-btn")
        page.wait_for_timeout(450)
        page.click(".rooms button:has-text('训练')")
        page.wait_for_timeout(450)
        page.click(".mode-row:first-child")
        page.wait_for_selector(".dialog.open")
        page.click(".dialog .btn--primary")
        page.wait_for_selector(".stage .type-input", timeout=10000)
        page.keyboard.type("scholarshi", delay=55)
        page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / "25-video-frame.png"))
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        if page.locator(".dialog .btn--danger").count():
            page.click(".dialog .btn--danger")
        page.wait_for_timeout(400)
        video = page.video
        ctx.close()
        path = Path(video.path())
        target = SHOTS / "tempo-motion.webm"
        shutil.copyfile(path, target)
        print("VIDEO", json_dumps({"bytes": target.stat().st_size, "path": str(target)}), flush=True)
        browser.close()
    return 0


def json_dumps(obj):
    import json
    return json.dumps(obj, ensure_ascii=False)


if __name__ == "__main__":
    sys.exit(main())
