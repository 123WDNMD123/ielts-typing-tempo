#!/usr/bin/env python3
"""Publish this working tree to GitHub through the Git Data API.

No git binary required (the device sandbox has no working node/git network).
The token is read from $GITHUB_TOKEN or .secrets/github and is never written into
the repository.

Usage: python3 tools/publish.py [--message "text"]
"""
import argparse
import base64
import hashlib
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OWNER = "123WDNMD123"
REPO = "ielts-typing-tempo"
BRANCH = "main"
SKIP_DIRS = {".git", ".secrets", "__pycache__", ".idea", ".vscode", "node_modules"}
SKIP_DIRS_REL = {"app/data", "qa/artifacts", "qa/shots"}
SKIP_FILES = {"qa/axe.min.js"}

CTX = ssl.create_default_context()


def token():
    value = os.environ.get("GITHUB_TOKEN")
    if value:
        return value.strip()
    path = ROOT / ".secrets" / "github"
    if path.exists():
        return path.read_text(encoding="utf-8").strip()
    raise SystemExit("no GITHUB_TOKEN and no .secrets/github")


TOKEN = token()


def api(method, path, payload=None):
    url = "https://api.github.com" + path
    body = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, method=method, data=body, headers={
        "Authorization": "Bearer " + TOKEN,
        "User-Agent": "tempo-publisher",
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
    })
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=90, context=CTX) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else {})
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            if exc.code in (502, 503):
                time.sleep(2 * (attempt + 1))
                continue
            return exc.code, raw.decode("utf-8", "replace")[:500]
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))
    return 0, "unreachable"


def iter_files():
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(ROOT).as_posix()
        parts = rel.split("/")
        if parts[0] in SKIP_DIRS:
            continue
        if any(part == "__pycache__" or part.endswith(".pyc") for part in parts):
            continue
        if any(rel == skip or rel.startswith(skip + "/") for skip in SKIP_DIRS_REL):
            continue
        if ".virtfs_metadata" in rel.split("/"):
            continue
        if rel in SKIP_FILES:
            continue
        if rel.startswith("docs/HANDOVER-"):
            # 内部交接文档含运维信息（服务器路径/账号/凭据位置），不入公开仓库
            continue
        if rel.startswith(".") and rel not in (".gitignore",) and not rel.startswith(".github/"):
            continue
        yield rel, path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--message", default="")
    args = ap.parse_args()
    status, repo = api("GET", f"/repos/{OWNER}/{REPO}")
    if status != 200:
        raise SystemExit(f"repo not found: {status} {repo}")
    print("repo", repo.get("full_name"), "default", repo.get("default_branch"))

    status, ref = api("GET", f"/repos/{OWNER}/{REPO}/git/ref/heads/{BRANCH}")
    parents = []
    if status == 200:
        parents = [ref["object"]["sha"]]
        print("parent", parents[0][:10])
    elif status not in (404, 409):
        print("ref lookup", status, ref)

    remote_tree = {}
    tree_kwargs = {}
    if parents:
        status, commit_info = api("GET", f"/repos/{OWNER}/{REPO}/git/commits/{parents[0]}")
        if status == 200:
            tree_sha = commit_info["tree"]["sha"]
            tree_kwargs["base_tree"] = tree_sha
            status, listing = api("GET", f"/repos/{OWNER}/{REPO}/git/trees/{tree_sha}?recursive=1")
            if status == 200:
                for item in listing.get("tree", []):
                    if item.get("type") == "blob":
                        remote_tree[item["path"]] = item["sha"]
                print("remote blobs", len(remote_tree))

    blobs = []
    total = 0
    skipped = 0
    for rel, path in iter_files():
        raw = path.read_bytes()
        blob_sha = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
        if remote_tree.get(rel) == blob_sha:
            skipped += 1
            continue
        total += len(raw)
        status, result = api("POST", f"/repos/{OWNER}/{REPO}/git/blobs", {
            "content": base64.b64encode(raw).decode("ascii"),
            "encoding": "base64",
        })
        if status != 201:
            raise SystemExit(f"blob failed for {rel}: {status} {result}")
        blobs.append({"path": rel, "mode": "100644", "type": "blob", "sha": result["sha"]})
        print("blob", rel, len(raw))
    print(f"uploaded {len(blobs)} changed files, {total / 1024:.0f} KiB; skipped {skipped} unchanged")

    tree_payload = {"tree": blobs}
    tree_payload.update(tree_kwargs)
    status, tree = api("POST", f"/repos/{OWNER}/{REPO}/git/trees", tree_payload)
    if status != 201:
        raise SystemExit(f"tree failed: {status} {tree}")
    message = args.message or f"Tempo · 雅思打字台 {time.strftime('%Y-%m-%d %H:%M')}"
    payload = {"message": message, "tree": tree["sha"]}
    if parents:
        payload["parents"] = parents
    status, commit = api("POST", f"/repos/{OWNER}/{REPO}/git/commits", payload)
    if status != 201:
        raise SystemExit(f"commit failed: {status} {commit}")
    if parents:
        status, out = api("PATCH", f"/repos/{OWNER}/{REPO}/git/refs/heads/{BRANCH}",
                          {"sha": commit["sha"], "force": False})
    else:
        status, out = api("POST", f"/repos/{OWNER}/{REPO}/git/refs",
                          {"ref": "refs/heads/" + BRANCH, "sha": commit["sha"]})
    if status not in (200, 201):
        raise SystemExit(f"ref update failed: {status} {out}")
    print("commit", commit["sha"])
    print("url", f"https://github.com/{OWNER}/{REPO}/commit/{commit['sha']}")
    return commit["sha"]


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
