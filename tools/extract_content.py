#!/usr/bin/env python3
"""Extract the reference corpus from server-source/v2/data.js into content.json.

The reference files are JS object literals (unquoted keys, comments).  We only
need the data values, so a tiny JS-literal parser is enough and keeps the
migration auditable (no eval, no network).

Usage: python3 tools/extract_content.py <data.js> <out.json>
"""
import json
import re
import sys
from pathlib import Path


class JsLiteral:
    def __init__(self, src):
        self.s = src
        self.i = 0
        self.n = len(src)

    def fail(self, msg):
        raise ValueError(f"{msg} at {self.i}: {self.s[self.i:self.i + 80]!r}")

    def skip(self):
        while self.i < self.n:
            c = self.s[self.i]
            if c in " \t\r\n\ufeff":
                self.i += 1
            elif self.s.startswith("//", self.i):
                j = self.s.find("\n", self.i)
                self.i = self.n if j < 0 else j + 1
            elif self.s.startswith("/*", self.i):
                j = self.s.find("*/", self.i + 2)
                if j < 0:
                    self.fail("unterminated comment")
                self.i = j + 2
            else:
                return

    def parse(self):
        self.skip()
        c = self.s[self.i]
        if c == '"' or c == "'":
            return self.string()
        if c == "[":
            return self.array()
        if c == "{":
            return self.object()
        if c == "`":
            self.fail("template literals are not supported")
        m = re.match(r"-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?", self.s[self.i:])
        if m:
            self.i += m.end()
            return float(m.group(0)) if any(x in m.group(0) for x in ".eE") else int(m.group(0))
        m = re.match(r"[A-Za-z_$][\w$]*", self.s[self.i:])
        if m:
            word = m.group(0)
            self.i += m.end()
            if word == "true":
                return True
            if word == "false":
                return False
            if word == "null":
                return None
            self.fail(f"unexpected identifier {word!r}")
        self.fail("unexpected token")

    def string(self):
        q = self.s[self.i]
        self.i += 1
        out = []
        while self.i < self.n:
            c = self.s[self.i]
            if c == q:
                self.i += 1
                return "".join(out)
            if c == "\\":
                self.i += 1
                e = self.s[self.i]
                mapping = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f",
                           "v": "\v", "0": "\0", "\\": "\\", "/": "/", '"': '"', "'": "'"}
                if e in mapping:
                    out.append(mapping[e])
                    self.i += 1
                elif e == "u":
                    out.append(chr(int(self.s[self.i + 1:self.i + 5], 16)))
                    self.i += 5
                elif e == "x":
                    out.append(chr(int(self.s[self.i + 1:self.i + 3], 16)))
                    self.i += 3
                elif e == "\n":
                    self.i += 1
                else:
                    self.fail(f"bad escape \\{e}")
            else:
                out.append(c)
                self.i += 1
        self.fail("unterminated string")

    def array(self):
        self.i += 1
        out = []
        while True:
            self.skip()
            if self.s[self.i] == "]":
                self.i += 1
                return out
            out.append(self.parse())
            self.skip()
            if self.s[self.i] == ",":
                self.i += 1
                continue
            if self.s[self.i] == "]":
                self.i += 1
                return out
            self.fail("expected , or ] in array")

    def object(self):
        self.i += 1
        out = {}
        while True:
            self.skip()
            if self.s[self.i] == "}":
                self.i += 1
                return out
            c = self.s[self.i]
            if c in "\"'":
                key = self.string()
            else:
                m = re.match(r"[A-Za-z_$][\w$]*", self.s[self.i:])
                if not m:
                    self.fail("bad object key")
                key = m.group(0)
                self.i += m.end()
            self.skip()
            if self.s[self.i] != ":":
                self.fail("expected :")
            self.i += 1
            out[key] = self.parse()
            self.skip()
            if self.s[self.i] == ",":
                self.i += 1
                continue
            if self.s[self.i] == "}":
                self.i += 1
                return out
            self.fail("expected , or } in object")


def find_var(src, name):
    m = re.search(r"(?:^|\n)\s*const\s+%s\s*=\s*" % re.escape(name), src)
    if not m:
        raise SystemExit(f"missing const {name}")
    p = JsLiteral(src)
    p.i = m.end()
    return p.parse()


TOPIC_LABELS = [
    ("education", "教育学习", "Pedagogy"),
    ("environment", "环境生态", "Ecology"),
    ("technology", "科技媒体", "Technology"),
    ("health", "健康生活", "Wellbeing"),
    ("society", "社会政府", "Society"),
    ("economy", "经济工作", "Economy"),
    ("culture", "文化旅游", "Culture"),
    ("science", "科学研究", "Science"),
]


def main():
    data_js = Path(sys.argv[1])
    out = Path(sys.argv[2])
    src = data_js.read_text(encoding="utf-8")

    extra = find_var(src, "DAILY_TOPIC_EXTRA")
    topic_words = find_var(src, "DAILY_TOPIC_WORDS")
    library = find_var(src, "IELTS_LIBRARY")
    corpus = find_var(src, "CORPUS")
    academic = find_var(src, "WORDS")
    phrases = find_var(src, "PHRASES")
    daily = find_var(src, "DAILY_WORDS")

    entries = {}
    order = []

    def put(entry, topic=None, extra_flag=False):
        w = entry["w"].strip()
        if not w:
            return
        key = w.lower()
        cur = entries.get(key)
        if cur is None:
            cur = {"w": w, "p": entry.get("p", ""), "d": entry.get("d", ""),
                   "topics": [], "extra": bool(extra_flag)}
            entries[key] = cur
            order.append(key)
        else:
            if not cur["p"] and entry.get("p"):
                cur["p"] = entry["p"]
            if not cur["d"] and entry.get("d"):
                cur["d"] = entry["d"]
        if topic and topic not in cur["topics"]:
            cur["topics"].append(topic)

    for e in daily:
        put(e)
    for e in extra:
        put(e, extra_flag=True)

    topics = []
    for key, label, en in TOPIC_LABELS:
        listed = topic_words.get(key)
        if listed is None:
            raise SystemExit(f"missing topic {key}")
        for w in listed:
            k = w.lower()
            if k not in entries:
                entries[k] = {"w": w, "p": "", "d": "", "topics": [key], "extra": True}
                order.append(k)
            elif key not in entries[k]["topics"]:
                entries[k]["topics"].append(key)
        topics.append({"key": key, "label": label, "en": en, "count": len(listed)})

    words = []
    for k in order:
        e = entries[k]
        e["topics"] = e["topics"] or ["general"]
        words.append(e)

    academic_words = []
    for w in academic:
        e = entries.get(w.lower())
        academic_words.append({
            "w": w, "p": (e or {}).get("p", ""), "d": (e or {}).get("d", ""),
        })

    readings = corpus.get("readings", [])
    listenings = corpus.get("listenings", [])
    articles = []
    for i, a in enumerate(readings):
        articles.append({"id": f"r{i + 1:02d}", "kind": "reading", "title": a["title"],
                         "text": a["text"], "words": len(a["text"].split())})
    for i, a in enumerate(listenings):
        articles.append({"id": f"l{i + 1:02d}", "kind": "listening", "title": a["title"],
                         "text": a["text"], "words": len(a["text"].split())})

    cat_order = ["writing", "speaking", "paraphrase", "listening"]
    categories = {"writing": "写作观点", "speaking": "口语表达",
                  "paraphrase": "同义替换", "listening": "听力细节"}
    expressions = []
    for i, e in enumerate(library):
        if e.get("cat") not in cat_order:
            raise SystemExit(f"unknown category {e.get('cat')}")
        expressions.append({"id": f"e{i + 1:02d}", "cat": e["cat"], "catLabel": categories[e["cat"]],
                            "topic": e.get("topic", ""), "en": e["en"], "zh": e.get("zh", ""),
                            "note": e.get("note", "")})

    sentences = [e for e in expressions if e["cat"] in ("writing", "speaking")]

    data = {
        "meta": {
            "source": "ielts-typing-practice server-source/v2/data.js",
            "generatedFrom": str(data_js),
            "topics": topics,
            "counts": {
                "words": len(words),
                "academic": len(academic_words),
                "phrases": len(phrases),
                "articles": len(articles),
                "readings": len(readings),
                "listenings": len(listenings),
                "expressions": len(expressions),
                "sentences": len(sentences),
            },
        },
        "topics": topics,
        "words": words,
        "academic": academic_words,
        "phrases": phrases,
        "articles": articles,
        "expressions": expressions,
        "categories": categories,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(data["meta"]["counts"], ensure_ascii=False))
    print("size", out.stat().st_size, "words with phonetic", sum(1 for w in words if w["p"]))
    print("topic counts", [(t["label"], t["count"]) for t in topics])
    print("article words", sum(a["words"] for a in articles))


if __name__ == "__main__":
    main()
