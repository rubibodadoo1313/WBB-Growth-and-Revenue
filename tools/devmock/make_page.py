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
for name in ("summary.json", "quality.json", "smm.json"):
    shutil.copy(os.path.join(root, "data-local", name), os.path.join(target, "data", name))
shutil.copy(os.path.join(root, "tools", "devmock", "mock-supabase.js"), os.path.join(target, "mock-supabase.js"))
with open(os.path.join(target, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(html)
print("wrote", target)
