#!/usr/bin/env python3
"""Static project audit: broken references, placeholders, external deps, sizes."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "app" / "static"
problems = []


def fail(message):
    problems.append(message)


def check_references():
    refs = set()
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    for match in re.finditer(r'(?:href|src)="(/[^"]+)"', html):
        refs.add(match.group(1))
    for css in STATIC.rglob("*.css"):
        text = css.read_text(encoding="utf-8")
        for match in re.finditer(r'url\("?(/[^")]+)"?\)', text):
            refs.add(match.group(1))
    for js in STATIC.rglob("*.js"):
        text = js.read_text(encoding="utf-8")
        for match in re.finditer(r'from\s+"(/[^"]+)"', text):
            refs.add(match.group(1))
        for match in re.finditer(r'fetch\("(/[^"]+)"', text):
            refs.add(match.group(1))
    for ref in sorted(refs):
        if "?" in ref or "#" in ref:
            ref = ref.split("?")[0].split("#")[0]
        if ref.count("/") < 1:
            continue
        target = STATIC / ref.lstrip("/")
        if not target.exists():
            fail(f"missing static reference: {ref}")
    return refs


def check_content():
    data = json.loads((STATIC / "data" / "content.json").read_text(encoding="utf-8"))
    counts = data["meta"]["counts"]
    expected = {"words": 1262, "academic": 547, "phrases": 176, "articles": 32,
                "readings": 23, "listenings": 9, "expressions": 64, "sentences": 32}
    for key, value in expected.items():
        if counts.get(key) != value:
            fail(f"content count {key}={counts.get(key)} expected {value}")
    for word in data["words"]:
        if not word.get("w"):
            fail("empty word entry")
            break
    return counts


def check_placeholders():
    bad = re.compile(r"lorem ipsum|todo:|fixme|暂未实现|coming soon|placeholder text", re.I)
    for path in STATIC.rglob("*"):
        if path.suffix not in (".html", ".css", ".js", ".json"):
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for match in bad.finditer(text):
            # "placeholder" attributes are legitimate UI affordances, not filler copy
            if match.group(0).lower() == "placeholder text":
                fail(f"placeholder copy in {path.relative_to(ROOT)}")
            elif match.group(0).lower().startswith("placeholder"):
                continue
            else:
                fail(f"{match.group(0)!r} in {path.relative_to(ROOT)}")


def check_console():
    for path in (STATIC / "js").rglob("*.js"):
        text = path.read_text(encoding="utf-8")
        for match in re.finditer(r"console\.(log|warn|debug)\(", text):
            fail(f"console.{match.group(1)} in {path.relative_to(ROOT)}")


def check_external():
    for path in list(STATIC.rglob("*.html")) + list(STATIC.rglob("*.css")) + list(STATIC.rglob("*.js")):
        text = path.read_text(encoding="utf-8")
        for match in re.finditer(r"https?://[^\s\"'<>)]+", text):
            url = match.group(0)
            if "pypi.org" in url or "www.w3.org/2000/svg" in url:
                continue
            fail(f"external URL in {path.relative_to(ROOT)}: {url}")


def check_ids():
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    ids = re.findall(r'\bid="([^"]+)"', html)
    dupes = {item for item in ids if ids.count(item) > 1}
    if dupes:
        fail(f"duplicate ids in index.html: {sorted(dupes)}")
    return ids


def check_js_modules():
    names = [p.relative_to(STATIC).as_posix() for p in (STATIC / "js").rglob("*.js")]
    if "js/app.js" not in names:
        fail("js/app.js missing")
    # every module imported relatively must exist
    for path in (STATIC / "js").rglob("*.js"):
        text = path.read_text(encoding="utf-8")
        for match in re.finditer(r'from\s+"(\.{1,2}/[^"]+)"', text):
            target = (path.parent / match.group(1)).resolve()
            if not target.exists():
                fail(f"broken import in {path.relative_to(ROOT)}: {match.group(1)}")


def main():
    refs = check_references()
    counts = check_content()
    check_placeholders()
    check_console()
    check_external()
    ids = check_ids()
    check_js_modules()
    print(f"static references: {len(refs)}")
    print("content counts:", json.dumps(counts, ensure_ascii=False))
    print(f"index ids: {len(ids)}")
    print(f"static size: {sum(p.stat().st_size for p in STATIC.rglob('*') if p.is_file()) / 1024:.0f} KiB")
    if problems:
        print("\nPROBLEMS")
        for item in problems:
            print(" -", item)
        return 1
    print("\nOK no problems")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
