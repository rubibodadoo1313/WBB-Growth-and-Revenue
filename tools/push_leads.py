"""Add one month's Lead Generation workbook to the site's leads.

For a month whose leads were never loaded (e.g. the December dashboard
downloaded from Google Sheets as .xlsx). Only the "Lead Sourcing Tracker"
sheet is read, with the same rules as tools/import_sheets.py, and only leads
are sent: no pitches, no social days, no import stats.

It only ever ADDS. A lead whose job link is already on the site is left
exactly as it is (with its pitches), and a link repeated in the file is sent
once, so running it twice changes nothing the second time.

The service key bypasses every access rule. It is read from an environment
variable, never from a file, never printed, never committed:

    PowerShell:
        python tools/push_leads.py "<workbook.xlsx>" --dry-run      # count only, sends nothing
        $env:SUPABASE_SERVICE_KEY = "<secret key from Project Settings -> API Keys>"
        python tools/push_leads.py "<workbook.xlsx>"

Reading .xlsx needs openpyxl. A Python without it can send a JSON the
reading step wrote instead (keep it in data-local/, which is git-ignored):

        python tools/push_leads.py "<workbook.xlsx>" --save data-local/<month>-leads.json
        python tools/push_leads.py data-local/<month>-leads.json
"""

import os
import sys
import json
import collections

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from push_to_supabase import Client, lead_record        # noqa: E402  (standard library only)

BATCH = 500


def main():
    argv = sys.argv[1:]
    save = None
    if "--save" in argv:
        i = argv.index("--save")
        save = argv[i + 1]
        del argv[i:i + 2]
    args = [a for a in argv if not a.startswith("--")]
    dry = "--dry-run" in argv or save is not None
    if len(args) != 1:
        raise SystemExit(__doc__)
    path = args[0]

    issues = collections.defaultdict(int)
    issues["lead_platforms"] = collections.Counter()
    if path.lower().endswith(".json"):
        with open(path, encoding="utf-8") as fh:
            leads = json.load(fh)
    else:
        from openpyxl import load_workbook              # only needed for .xlsx
        from import_sheets import read_leads
        wb = load_workbook(path, read_only=True, data_only=True)
        if "Lead Sourcing Tracker" not in wb.sheetnames:
            raise SystemExit("No 'Lead Sourcing Tracker' sheet in that workbook. Nothing was sent.")
        leads = list(read_leads(wb, os.path.basename(path).upper(), issues))
        if save:
            with open(save, "w", encoding="utf-8") as fh:
                json.dump(leads, fh, ensure_ascii=False)
            print("saved %d rows to %s" % (len(leads), save))
    rows, seen, repeated = [], set(), 0
    for lead in leads:
        rec = lead_record(lead)
        if not rec["link_key"]:
            continue
        if rec["link_key"] in seen:
            repeated += 1
            continue
        seen.add(rec["link_key"])
        rows.append(rec)

    days = sorted(r["sourced_on"] for r in rows)
    print("in the file: %d leads with a job link, sourced %s to %s" % (len(rows), days[0], days[-1]))
    print("             %d repeated links skipped, %d undated" % (repeated, issues["lead_undated"]))
    if dry:
        print("dry run: nothing was sent.")
        return

    key = os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not key:
        raise SystemExit("Set SUPABASE_SERVICE_KEY first (see the top of this file). Nothing was sent.")
    db = Client(key)
    added = 0
    for i in range(0, len(rows), BATCH):
        chunk = rows[i:i + BATCH]
        # with ignore-duplicates, only the rows actually inserted come back
        back = db.request("POST", "gr_leads?on_conflict=link_key&select=id", chunk,
                          prefer="resolution=ignore-duplicates,return=representation")
        added += len(back or [])
        print("  sent %d / %d" % (i + len(chunk), len(rows)), end="\r")
    print()
    print("added %d new leads; %d were already on the site and were left as they are."
          % (added, len(rows) - added))


if __name__ == "__main__":
    main()
