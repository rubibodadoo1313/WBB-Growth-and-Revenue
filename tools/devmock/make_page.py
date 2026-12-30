"""Build site/_devmock/: the real page with the Supabase library swapped for an
in-memory stand-in, so the pages can be tried with no login and no network.

    python tools/devmock/make_page.py
    (start the site server, then open /_devmock/index.html#as=mgp)

It copies only AGGREGATE figures (no prospect names or emails) into
site/_devmock/data, and the pitches and leads the stand-in serves are made up.
site/_devmock/ is git-ignored and MUST be deleted before the site is deployed:
    python tools/devmock/make_page.py --clean
"""

import os
import shutil
import sys

root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
target = os.path.join(root, "site", "_devmock")

if "--clean" in sys.argv:
    shutil.rmtree(target, ignore_errors=True)
    print("removed", target)
    raise SystemExit

html = open(os.path.join(root, "site", "index.html"), encoding="utf-8").read()
html = html.replace('src="assets/', 'src="../assets/').replace('href="assets/', 'href="../assets/')
cdn = '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js"></script>'
assert cdn in html
html = html.replace(cdn, '<script src="mock-supabase.js"></script>')

os.makedirs(os.path.join(target, "data"), exist_ok=True)
for name in ("quality.json", "smm.json"):
    shutil.copy(os.path.join(root, "data-local", name), os.path.join(target, "data", name))

# The summary as the database builds it, including 'wfacts' (pitches per
# month, week of the month, contractor, platform and status), worked out from
# the local outreach rows. Only counts reach the stand-in folder.
import json
from collections import Counter
summary = json.load(open(os.path.join(root, "data-local", "summary.json"), encoding="utf-8"))
wf = Counter()
for code in ("AB", "HFC", "KPK", "MAP"):
    path = os.path.join(root, "data-local", "outreach-%s.json" % code)
    if not os.path.exists(path):
        continue
    for r in json.load(open(path, encoding="utf-8")):
        d = r.get("d") or ""
        if len(d) < 10:
            continue
        wk = min((int(d[8:10]) - 1) // 7 + 1, 5)
        wf[(d[:7], wk, code, r.get("p") or "Unspecified", r.get("s") or "Unspecified")] += 1
# Pending is assigned, not sent: out of the counts, reported apart (as 0014 does).
pend = Counter()
for k, n in wf.items():
    if k[4] == "Pending":
        pend[(k[0], k[1], k[2])] += n
summary["wfacts"] = [{"m": k[0], "w": k[1], "c": k[2], "p": k[3], "s": k[4], "n": n} for k, n in sorted(wf.items()) if k[4] != "Pending"]
summary["pending"] = [{"m": k[0], "w": k[1], "c": k[2], "n": n} for k, n in sorted(pend.items())]
summary["facts"] = [f for f in summary["facts"] if f.get("s") != "Pending"]
# Lead facts by week (0021): the local summary has months only, so each
# month's figures are shared out over its weeks in step with the leads
# sourced each day (lead_daily). A stand-in approximation; only counts.
wk_share = {}
for d in summary.get("lead_daily", []):
    m, w = d["d"][:7], min((int(d["d"][8:10]) - 1) // 7 + 1, 5)
    wk_share.setdefault(m, Counter())[w] += d["n"]
lf = []
for r in summary.get("lfacts", []):
    share = wk_share.get(r["m"]) or Counter({1: 1})
    tot = sum(share.values()); weeks = sorted(share)
    parts = {w: dict(r, w=w) for w in weeks}
    for k in ("n", "pitched", "pitches", "replied", "warm", "calls", "closed"):
        if k not in r:
            continue
        left = r[k]
        for i, w in enumerate(weeks):
            v = left if i == len(weeks) - 1 else round(r[k] * share[w] / tot)
            v = min(v, left); left -= v
            parts[w][k] = v
    lf.extend(p for p in parts.values() if p.get("n"))
summary["lfacts"] = lf
with open(os.path.join(target, "data", "summary.json"), "w", encoding="utf-8") as fh:
    json.dump(summary, fh)
shutil.copy(os.path.join(root, "tools", "devmock", "mock-supabase.js"), os.path.join(target, "mock-supabase.js"))
with open(os.path.join(target, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(html)
print("wrote", target)
