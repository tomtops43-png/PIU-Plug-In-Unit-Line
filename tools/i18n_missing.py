#!/usr/bin/env python3
"""List Thai UI phrases that have no English / Chinese entry in assets/js/i18n-dict.js.

Run from the repo root:  python3 tools/i18n_missing.py
Then add each phrase to assets/js/i18n-dict.js as  "ไทย": ["English", "中文"],
(a phrase is a run of Thai words; numbers / English / punctuation split runs).
"""
import json, re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
TH = r"\u0E00-\u0E7F"
RUN = re.compile(r"[%s](?:[%s]|[ \u00a0](?=[%s]))*" % (TH, TH, TH))
FILES = ["index.html"] + [str(p.relative_to(ROOT)) for p in sorted((ROOT / "assets/js").glob("*.js")) if not p.name.startswith("i18n")] + ["gas/Code.gs"]
# not UI text: the demo exam bank (exam content is never translated) and the Thai weekday letters (PIU_I18N.dow)
SKIP_AFTER = {"assets/js/exam.js": "const DEMO_BANK = {"}
SKIP_RUNS = {"อา", "พฤ"}

dict_src = (ROOT / "assets/js/i18n-dict.js").read_text(encoding="utf8")
body = dict_src[dict_src.index("{"): dict_src.rindex("}") + 1]
D = json.loads(body.replace("\n  ", "\n").replace("{\n", "{").rstrip())

def covered(run):
    if run in D: return True
    w = run.split(" "); i = 0
    while i < len(w):
        for j in range(len(w), i, -1):
            if " ".join(w[i:j]) in D: i = j; break
        else: return False
    return True

missing = {}
for f in FILES:
    s = (ROOT / f).read_text(encoding="utf8")
    if f.endswith((".js", ".gs")):
        s = re.sub(r"/\*.*?\*/", "", s, flags=re.S)
        s = re.sub(r"(^|[^:\\\"'`])//[^\n]*", r"\1", s)
    else:
        s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    if f in SKIP_AFTER and SKIP_AFTER[f] in s: s = s[: s.index(SKIP_AFTER[f])]
    for m in RUN.finditer(s):
        r = m.group().replace("\u00a0", " ")
        if len(r) > 1 and r not in SKIP_RUNS and not covered(r): missing.setdefault(r, f)
for r, f in missing.items(): print(f"{f}\t{r}")
print(f"{len(missing)} phrase(s) without translation", file=sys.stderr)
