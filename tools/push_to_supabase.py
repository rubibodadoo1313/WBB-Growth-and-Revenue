"""Load the imported Growth & Revenue data into Supabase.

Reads the JSON that tools/import_sheets.py wrote to data-local/ and inserts it
into the gr_ tables. Run the importer first, then this.

It only ever ADDS. A row that is already in the database (same job link for a
lead, same dedupe key for a pitch, same day + platform for social) is left
exactly as it is, so re-running after the team has edited things on the site
never overwrites their edits.

The service key bypasses every access rule. It is read from an environment
variable, never from a file, never printed, never committed:

    PowerShell:
        $env:SUPABASE_SERVICE_KEY = "<secret key from Project Settings -> API Keys>"
        python tools/push_to_supabase.py

    Check what it would do first, without touching the database:
        python tools/push_to_supabase.py --dry-run
"""

import os
import sys
import json
import glob
import hashlib
import collections
import urllib.request
import urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from linkkey import link_key                            # noqa: E402

PROJECT_URL = os.environ.get("SUPABASE_URL", "https://uajmxaptkmtwjrerfjcw.supabase.co")
DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data-local")
BATCH = 1000


def load(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as fh:
        return json.load(fh)


def lead_record(row):
    return {
        "sourced_on": row["d"], "date_inferred": bool(row["inf"]), "platform": row["p"],
        "company": row["co"], "role_title": row["r"], "link": row["l"],
        "link_key": link_key(row["l"]), "compensation": row["cp"],
        "contact_name": row["n"], "email": row["e"], "source": "import",
    }


def pitch_record(row, lead_ids, leads, seen):
    # Stable identity for a row, so a re-run does not insert it again. Rows
    # that are identical in every field get a running number.
    base = "|".join([row["c"], row["d"], (row["r"] or "").lower(), (row["co"] or "").lower(),
                     (row["l"] or "").lower()])
    seen[base] += 1
    key = hashlib.sha1(("%s|%d" % (base, seen[base])).encode("utf-8")).hexdigest()
    lead_id = None
    if row.get("li") is not None:
        lead_id = lead_ids.get(link_key(leads[row["li"]]["l"]))
    return {
        "lead_id": lead_id, "contractor_code": row["c"], "pitched_on": row["d"],
        "date_inferred": bool(row["inf"]), "platform": row["p"], "status": row["s"],
        "company": row["co"], "role_title": row["r"], "link": row["l"],
        "contact_name": row["n"], "email": row["e"], "notes": row["nt"],
        "follow_up_on": row["fu"], "dedupe_key": key, "source": "import",
    }


SOCIAL_COLUMNS = {"f": "followers", "nf": "new_followers", "im": "impressions", "rc": "reach",
                  "pv": "profile_visits", "lk": "likes", "cm": "comments", "sh": "shares",
                  "sv": "saves", "lc": "link_clicks", "cv": "content_views", "st": "stories_views"}


def social_record(row):
    out = {"day": row["d"], "platform": row["p"]}
    for short, column in SOCIAL_COLUMNS.items():
        out[column] = row.get(short)
    return out


class Client:
    def __init__(self, key):
        self.key = key

    def request(self, method, path, body=None, prefer=None):
        headers = {"apikey": self.key, "Authorization": "Bearer " + self.key,
                   "Content-Type": "application/json"}
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(PROJECT_URL + "/rest/v1/" + path, data=data,
                                     headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                text = resp.read().decode("utf-8")
                return json.loads(text) if text else None
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:600]
            raise SystemExit("Supabase refused the request (%s): %s" % (exc.code, detail))

    def insert_missing(self, table, rows, conflict, label):
        done = 0
        for i in range(0, len(rows), BATCH):
            chunk = rows[i:i + BATCH]
            self.request("POST", "%s?on_conflict=%s" % (table, conflict), chunk,
                         prefer="resolution=ignore-duplicates,return=minimal")
            done += len(chunk)
            print("  %-8s %6d / %d" % (label, done, len(rows)), end="\r")
        print()

    def fetch_all(self, path):
        out, offset = [], 0
        while True:
            page = self.request("GET", "%s&limit=%d&offset=%d" % (path, BATCH, offset))
            out += page
            if len(page) < BATCH:
                return out
            offset += BATCH


def main():
    dry = "--dry-run" in sys.argv
    key = os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not dry and not key:
        raise SystemExit("Set SUPABASE_SERVICE_KEY first (see the top of this file). Nothing was sent.")

    leads = load("leads.json")
    summary = load("summary.json")
    social = load("smm.json")
    pitches = []
    for path in sorted(glob.glob(os.path.join(DATA, "outreach-*.json"))):
        pitches += load(os.path.basename(path))

    lead_rows = [lead_record(r) for r in leads]
    keys = [r["link_key"] for r in lead_rows if r["link_key"]]
    dupes = len(keys) - len(set(keys))
    seen = collections.Counter()
    placeholder_ids = {k: 0 for k in keys}
    pitch_rows = [pitch_record(r, placeholder_ids, leads, seen) for r in pitches]
    linked = sum(1 for r in pitch_rows if r["lead_id"] is not None)

    print("to send:  %d leads, %d pitches (%d linked to a lead), %d social days" %
          (len(lead_rows), len(pitch_rows), linked, len(social)))
    print("          %d duplicate lead links in the file (the database keeps the first)" % dupes)
    if dry:
        print("dry run: nothing was sent.")
        return

    db = Client(key)
    print("sending to", PROJECT_URL)
    db.insert_missing("gr_leads", lead_rows, "link_key", "leads")
    ids = {r["link_key"]: r["id"] for r in db.fetch_all("gr_leads?select=id,link_key&order=id")
           if r["link_key"]}

    seen = collections.Counter()
    pitch_rows = [pitch_record(r, ids, leads, seen) for r in pitches]
    db.insert_missing("gr_pitches", pitch_rows, "dedupe_key", "pitches")
    db.insert_missing("gr_social_daily", [social_record(r) for r in social], "day,platform", "social")

    stats = [
        {"key": "workbooks", "value": summary["meta"]["workbooks"]},
        {"key": "lead_logged", "value": summary["lead_logged"]},
        {"key": "quality", "value": load("quality.json")},
    ]
    db.request("POST", "gr_import_stats?on_conflict=key", stats,
               prefer="resolution=merge-duplicates,return=minimal")
    print("done.")


if __name__ == "__main__":
    main()
