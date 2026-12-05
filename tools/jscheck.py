#!/usr/bin/env python3
"""Parse every project .js file with esprima (vendored, offline)."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools" / "vendor"))
import esprima  # noqa: E402


def main():
    targets = sys.argv[1:]
    files = [Path(t) for t in targets] if targets else sorted((ROOT / "app" / "static").rglob("*.js"))
    bad = 0
    for f in files:
        src = f.read_text(encoding="utf-8")
        try:
            esprima.parseModule(src, {"tolerant": False})
            print(f"OK   {f.relative_to(ROOT)}")
        except Exception as exc:
            bad += 1
            print(f"FAIL {f.relative_to(ROOT)}: {getattr(exc, 'description', exc)}")
            print("    ", str(exc)[:300])
    print(f"\n{len(files) - bad}/{len(files)} files parsed")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
