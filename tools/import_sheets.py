"""Import the G&R monthly dashboards into the JSON the website reads.

Three kinds of workbook are recognised by the sheet they contain, not by
their file name:

    "Lead Sourcing Tracker"  Lead Gen (one row per lead)          -> leads.json
    "Outreach Log"           Sales    (one row per lead x contractor, i.e. a
                                       pitch)                       -> outreach-<code>.json
    "Daily Log"              Social   (one row per platform per day)-> smm.json

Sales rows are linked to the lead they came from through the job-post link,
so the site can count at lead level (how many leads produced a reply or a
client) as well as at pitch level (how many messages went out).

Only those sheets are ever read. The "Links" sheet in some workbooks holds
account credentials and personal details; it is deliberately never touched,
so none of it can reach the website or the repository.

Usage:
    python tools/import_sheets.py <folder-with-the-zip-exports> [output-folder]

The default output folder is data-local/ (git-ignored, and deliberately outside
site/ so it can never be published). tools/push_to_supabase.py loads it into the
database.
"""

import sys
import os
import re
import json
import glob
import zipfile
import datetime
import tempfile
import collections

from openpyxl import load_workbook

# ---------------------------------------------------------------- normalising

# Canonical platforms. The KPI doc rolls Indeed/BossJob/Glassdoor up into
# "External" for target purposes, but they are kept distinct here so the
# analytics can compare them - the rollup is done in the UI, not on import.
PLATFORM_MAP = {
    "olj": "OLJ",
    "onlinejobs": "OLJ",
    "onlinejobs.ph": "OLJ",
    "linkedin": "LinkedIn",
    "linked in": "LinkedIn",
    "indeed": "Indeed",
    "glassdoor": "Glassdoor",
    "glassdoorglassdoor": "Glassdoor",
    "bossjob": "BossJob",
    "bossjobs": "BossJob",
    "external": "External",
    "ai lead": "AI Lead",
    "ai leads": "AI Lead",
    "referral": "Referral",
    "other": "Other",
}

EXTERNAL_ROLLUP = {"Indeed", "Glassdoor", "BossJob", "External", "Other"}

STATUS_MAP = {
    "sent": "Sent",
    "sents": "Sent",
    "pending": "Pending",
    "replied": "Replied",
    "no response": "No Response",
    "nurture": "Nurture",
    "warm lead": "Warm Lead",
    "scheduled dc": "Scheduled DC",
    "1st follow up": "1st Follow Up",
    "2nd follow up": "2nd Follow Up",
    "3rd follow up": "3rd Follow Up",
    "closed": "Closed",
    "lost": "Lost",
    "expired": "Lost",
}

FUNNEL = ["Sent", "Pending", "Replied", "Warm Lead", "Scheduled DC", "Closed"]
DEAD = {"Lost", "No Response"}
FOLLOW_UPS = {"1st Follow Up", "2nd Follow Up", "3rd Follow Up"}

MONTHS = {
    "JANUARY": 1, "FEBRUARY": 2, "MARCH": 3, "APRIL": 4, "MAY": 5, "JUNE": 6,
    "JULY": 7, "AUGUST": 8, "SEPTEMBER": 9, "OCTOBER": 10, "NOVEMBER": 11,
    "DECEMBER": 12,
}

# Junk that appears in data rows because header rows were copied down.
JUNK = {"", ".", "-", "status", "platform", "date", "n/a", "na", "none"}


def clean(value):
    """Trim a cell to a string, or None if it is empty or junk."""
    if value is None:
        return None
    text = str(value).replace(" ", " ").strip()
    if not text or text.lower() in JUNK:
        return None
    return re.sub(r"\s+", " ", text)


def norm_platform(value):
    text = clean(value)
    if text is None:
        return None, None
    canonical = PLATFORM_MAP.get(text.lower().strip())
    if canonical is None:
        # Unrecognised but non-empty: keep it, flagged, rather than dropping
        # work someone actually did.
        return text, text
    return canonical, None


def norm_status(value):
    text = clean(value)
    if text is None:
        return None, None
    canonical = STATUS_MAP.get(text.lower().strip())
    if canonical is None:
        return None, text
    return canonical, None


def month_from_name(name):
    upper = name.upper()
    for label, number in MONTHS.items():
        if label in upper:
            return number
    return None


def year_from_name(name):
    match = re.search(r"20\d{2}", name)
    return int(match.group()) if match else None


def to_date(value):
    if isinstance(value, datetime.datetime):
        return value.date()
    if isinstance(value, datetime.date):
        return value
    text = clean(value)
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%m/%d/%y", "%B %d, %Y"):
        try:
            return datetime.datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


# ---------------------------------------------------------------- source files

# Best outcome a lead can reach, lowest to highest. A lead pitched under four
# contractors is judged by the best thing that happened to any of them.
OUTCOME_RANK = {"Closed": 6, "Scheduled DC": 5, "Warm Lead": 4, "Replied": 3}
OUTCOME_NAME = {6: "Closed", 5: "Scheduled DC", 4: "Warm Lead", 3: "Replied",
                2: "Pitched", 1: "Pitched", 0: None}


def contractor_from(path):
    """Pull the contractor code (AB/HFC/KPK/MAP/DCA/PNL) out of a path."""
    path = path.replace("\\", "/")
    match = re.search(r"G&R\s*20\d{2}\s+([A-Z]{2,4})\s+Sales", path)
    if match:
        return match.group(1)
    match = re.search(r"WBB[ _]+([A-Z]{2,4})[ _]+Sales", path)
    if match:
        return match.group(1)
    for part in reversed(path.split("/")):
        if re.fullmatch(r"[A-Z]{2,4}", part):
            return part
    return None


def safe_extract(archive, target):
    """Extract a zip, refusing any entry that would land outside target."""
    root = os.path.realpath(target)
    with zipfile.ZipFile(archive) as zf:
        for name in zf.namelist():
            dest = os.path.realpath(os.path.join(target, name))
            if not (dest == root or dest.startswith(root + os.sep)):
                raise zipfile.BadZipFile("unsafe path in archive: " + name)
        zf.extractall(target)


def gather_workbooks(source):
    """Return the path of every .xlsx under source, expanding zips.

    Archives (including archives inside archives) are expanded into a temp
    directory so the originals are left exactly as they are.
    """
    tmp = tempfile.mkdtemp(prefix="gr-import-")
    pending = glob.glob(os.path.join(source, "**", "*.zip"), recursive=True)
    n = 0
    while pending:
        archive = pending.pop()
        n += 1
        target = os.path.join(tmp, "z%d" % n)
        os.makedirs(target, exist_ok=True)
        try:
            safe_extract(archive, target)
        except (zipfile.BadZipFile, OSError) as exc:
            print("  ! could not read archive:", os.path.basename(archive), exc)
            continue
        pending.extend(glob.glob(os.path.join(target, "**", "*.zip"), recursive=True))

    found = []
    for root in (source, tmp):
        for path in glob.glob(os.path.join(root, "**", "*.xlsx"), recursive=True):
            if os.path.basename(path).startswith("~$"):
                continue
            found.append(path)
    return sorted(found, key=lambda p: p.lower())


# ---------------------------------------------------------------- link keys

def link_key(url):
    """Reduce a job-post URL to something two different spellings share."""
    if not url:
        return None
    u = str(url).strip().lower()
    if "onlinejobs" in u:
        u = re.sub(r"[#?].*$", "", u)
    m = re.search(r"currentjobid=(\d+)", u)
    if m:
        return "li:" + m.group(1)
    m = re.search(r"/jobs/view/(?:[^/]*-)?(\d{6,})", u)
    if m:
        return "li:" + m.group(1)
    return re.sub(r"https?://(www\.)?", "", u).rstrip("/") or None


# ---------------------------------------------------------------- sales log

def read_log(wb, code, label, issues):
    """Yield normalised pitch rows from one workbook's Outreach Log."""
    fallback_month = month_from_name(label)
    fallback_year = year_from_name(label) or 2026

    ws = wb["Outreach Log"]
    for row in ws.iter_rows(min_row=3, max_col=11, values_only=True):
        cells = (list(row) + [None] * 11)[:11]
        raw_date, name, email, company, platform, role, link, status, notes, _week, follow = cells

        if not any(clean(c) for c in (raw_date, platform, status, role, company)):
            continue

        date = to_date(raw_date)
        inferred = False
        if date is None:
            inferred = True
            if fallback_month:
                date = datetime.date(fallback_year, fallback_month, 1)
            issues["undated"] += 1

        plat, bad_plat = norm_platform(platform)
        if bad_plat:
            issues["platforms"][bad_plat] += 1
        stat, bad_stat = norm_status(status)
        if bad_stat:
            issues["statuses"][bad_stat] += 1

        if date is None:
            issues["dropped_no_date"] += 1
            continue

        follow_date = to_date(follow)
        yield {
            "c": code,
            "d": date.isoformat(),
            "inf": 1 if inferred else 0,
            "p": plat,
            "s": stat,
            "co": clean(company),
            "r": clean(role),
            "e": clean(email),
            "n": clean(name),
            "l": clean(link),
            "nt": clean(notes),
            "fu": follow_date.isoformat() if follow_date else None,
        }


# ---------------------------------------------------------------- lead tracker

LEAD_COLS = {
    "date sourced": "d", "prospect name": "n", "email": "e", "company": "co",
    "platform": "p", "job title / role": "r", "job post link": "l",
    "compensation / budget": "cp",
}


def read_leads(wb, label, issues):
    """Yield normalised lead rows from one workbook's Lead Sourcing Tracker."""
    ws = wb["Lead Sourcing Tracker"]
    index = None
    fallback_month = month_from_name(label)
    fallback_year = year_from_name(label) or 2026
    for row in ws.iter_rows(max_col=20, values_only=True):
        cells = list(row)
        if index is None:
            heads = [str(c).strip().lower() if c is not None else "" for c in cells]
            if "date sourced" in heads:
                index = {LEAD_COLS[h]: i for i, h in enumerate(heads) if h in LEAD_COLS}
            continue

        def get(key):
            i = index.get(key)
            return cells[i] if i is not None and i < len(cells) else None

        if not any(clean(get(k)) for k in ("co", "r", "l", "n", "e")):
            continue
        date = to_date(get("d"))
        inferred = False
        if date is None:
            inferred = True
            issues["lead_undated"] += 1
            if fallback_month:
                date = datetime.date(fallback_year, fallback_month, 1)
            else:
                continue
        plat, bad = norm_platform(get("p"))
        if bad:
            issues["lead_platforms"][bad] += 1
        yield {
            "d": date.isoformat(), "inf": 1 if inferred else 0, "p": plat,
            "co": clean(get("co")), "r": clean(get("r")), "e": clean(get("e")),
            "n": clean(get("n")), "l": clean(get("l")), "cp": clean(get("cp")),
        }


# ---------------------------------------------------------------- social log

SMM_FIELDS = [
    ("followers", "f"), ("new followers", "nf"), ("impress", "im"), ("reach", "rc"),
    ("profile visits", "pv"), ("likes", "lk"), ("comments", "cm"), ("shares", "sh"),
    ("saves", "sv"), ("link clicks", "lc"), ("content views", "cv"), ("stories views", "st"),
]
SMM_PREFIX = {"impress", "likes", "shares"}
SMM_PLATFORMS = {"facebook": "Facebook", "fb": "Facebook", "instagram": "Instagram",
                 "ig": "Instagram", "linkedin": "LinkedIn", "linked in": "LinkedIn"}


def to_number(value):
    """A number, or None for the blanks the sheet writes as '-' or nothing."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace(",", "")
    if text in ("", "-", "n/a", "N/A"):
        return None
    try:
        return float(text)
    except ValueError:
        return None


def read_social(wb, label, issues):
    """Yield one row per platform per day from a Daily Log sheet."""
    ws = wb["Daily Log"]
    index = None
    for row in ws.iter_rows(max_col=20, values_only=True):
        cells = list(row)
        if index is None:
            heads = [re.sub(r"\s+", " ", str(c)).strip().lower() if c is not None else ""
                     for c in cells]
            if "date" in heads and "platform" in heads:
                index = {"d": heads.index("date"), "p": heads.index("platform")}
                for i, h in enumerate(heads):
                    for stem, key in SMM_FIELDS:
                        if key in index:
                            continue
                        if h == stem or (stem in SMM_PREFIX and h.startswith(stem)):
                            index[key] = i
            continue
        date = to_date(cells[index["d"]])
        plat = SMM_PLATFORMS.get(str(cells[index["p"]] or "").strip().lower())
        if date is None or plat is None:
            # Pre-filled placeholder rows carry a date but no platform.
            if cells[index["d"]] not in (None, ""):
                issues["social_placeholders"] += 1
            continue
        out = {"d": date.isoformat(), "p": plat}
        for _, key in SMM_FIELDS:
            out[key] = to_number(cells[index[key]]) if key in index else None
        yield out


# ---------------------------------------------------------------- the import

def week_of_month(date):
    return min(((date.day - 1) // 7) + 1, 5)


def write_json(outdir, name, obj, indent=None):
    path = os.path.join(outdir, name)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, separators=None if indent else (",", ":"), indent=indent)
    return "wrote %s  %.2f MB" % (name, os.path.getsize(path) / 1024 / 1024)


def build(source, outdir):
    print("reading from:", source)
    paths = gather_workbooks(source)
    print("workbooks found:", len(paths))

    issues = {
        "undated": 0, "dropped_no_date": 0,
        "platforms": collections.Counter(), "statuses": collections.Counter(),
        "lead_undated": 0, "lead_platforms": collections.Counter(),
        "social_placeholders": 0, "unreadable": [],
    }
    sales_raw, lead_raw, social_raw = [], [], []

    for path in paths:
        label = os.path.basename(path)
        try:
            wb = load_workbook(path, read_only=True, data_only=True)
        except Exception as exc:                      # noqa: BLE001
            issues["unreadable"].append("%s: %s" % (label, exc))
            continue
        names = set(wb.sheetnames)
        if "Lead Sourcing Tracker" in names:
            rows = list(read_leads(wb, label, issues))
            lead_raw += rows
            print("  LEAD   %-52s %5d" % (label[:52], len(rows)))
        if "Outreach Log" in names:
            code = contractor_from(path)
            if code:
                rows = list(read_log(wb, code, label, issues))
                sales_raw += rows
                print("  %-6s %-52s %5d" % (code, label[:52], len(rows)))
        if "Daily Log" in names:
            rows = list(read_social(wb, label, issues))
            social_raw += rows
            print("  SOCIAL %-52s %5d" % (label[:52], len(rows)))
        wb.close()

    os.makedirs(outdir, exist_ok=True)

    # ---- leads: dedupe on job link, oldest first, give each a stable index
    lead_raw.sort(key=lambda r: r["d"])
    leads, key_to_id, lead_dupes = [], {}, 0
    for row in lead_raw:
        key = link_key(row["l"])
        if key and key in key_to_id:
            lead_dupes += 1
            continue
        if key:
            key_to_id[key] = len(leads)
        leads.append(row)

    # ---- pitches: dedupe as before, then link each one to its lead
    by_contractor = collections.defaultdict(list)
    seen, duplicates = set(), 0
    for row in sales_raw:
        # A prospect logged twice on the same day for the same role is a
        # duplicate, not two touches. The sheets had no guard against this.
        dkey = (row["c"], row["d"], (row["r"] or "").lower(),
                (row["co"] or "").lower(), (row["l"] or "").lower())
        if dkey in seen and row["r"]:
            duplicates += 1
            continue
        seen.add(dkey)
        key = link_key(row["l"])
        row["li"] = key_to_id.get(key) if key else None
        by_contractor[row["c"]].append(row)

    all_rows = [r for rows in by_contractor.values() for r in rows]

    # ---- per-lead outcome and pitch count
    best = [0] * len(leads)
    pitches = [0] * len(leads)
    reached = [set() for _ in leads]
    for r in all_rows:
        i = r["li"]
        if i is None:
            continue
        pitches[i] += 1
        reached[i].add(r["c"])
        rank = OUTCOME_RANK.get(r["s"], 1)
        if rank > best[i]:
            best[i] = rank
    for i, lead in enumerate(leads):
        lead["np"] = pitches[i]
        lead["nc"] = len(reached[i])
        lead["bo"] = OUTCOME_NAME[best[i]] if pitches[i] else None

    print(write_json(outdir, "leads.json", leads))
    for code, rows in by_contractor.items():
        rows.sort(key=lambda r: r["d"], reverse=True)
        print(write_json(outdir, "outreach-%s.json" % code, rows), "(%d rows)" % len(rows))

    # ---- social: one row per (day, platform); a later workbook wins, but a
    # blank never overwrites a number (June's workbook repeats late-May rows).
    social = {}
    for row in social_raw:
        key = (row["d"], row["p"])
        if key in social:
            merged = social[key]
            for k, v in row.items():
                if v is not None:
                    merged[k] = v
        else:
            social[key] = dict(row)
    social_rows = sorted(social.values(), key=lambda r: (r["d"], r["p"]))
    print(write_json(outdir, "smm.json", social_rows), "(%d rows)" % len(social_rows))

    # ---- summary the dashboard reads on every page
    facts = collections.Counter()
    daily = collections.Counter()
    weekly = collections.Counter()
    roles = collections.defaultdict(lambda: {"n": 0, "rep": 0, "won": 0})
    companies = collections.Counter()

    for r in all_rows:
        month = r["d"][:7]
        plat = r["p"] or "Unspecified"
        stat = r["s"] or "Unspecified"
        traced = 1 if r["li"] is not None else 0
        facts[(month, r["c"], plat, stat, traced)] += 1
        if not r["inf"]:
            daily[(r["d"], r["c"])] += 1
        date = datetime.date.fromisoformat(r["d"])
        weekly[(month, week_of_month(date), r["c"])] += 1
        if r["r"]:
            entry = roles[r["r"][:70]]
            entry["n"] += 1
            if stat in ("Replied", "Warm Lead", "Scheduled DC", "Closed"):
                entry["rep"] += 1
            if stat == "Closed":
                entry["won"] += 1
        if r["co"]:
            companies[r["co"][:60]] += 1

    # Lead-level facts, grouped by the month and platform the lead was SOURCED
    # on. "pitched" means at least one pitch exists; the rest are best outcome.
    lfacts = collections.defaultdict(collections.Counter)
    fan = collections.Counter()
    for lead in leads:
        e = lfacts[(lead["d"][:7], lead["p"] or "Unspecified")]
        e["n"] += 1
        fan[lead["nc"]] += 1
        if lead["np"]:
            e["pitched"] += 1
            e["pitches"] += lead["np"]
            rank = OUTCOME_RANK.get(lead["bo"], 1)
            if rank >= 3:
                e["replied"] += 1
            if rank >= 4:
                e["warm"] += 1
            if rank >= 5:
                e["calls"] += 1
            if rank >= 6:
                e["closed"] += 1

    lead_daily = collections.Counter(l["d"] for l in leads if not l["inf"])
    # Rows typed per day BEFORE duplicate links were collapsed. A fixed daily
    # quota shows up here (60 rows on 60 different days) and gets smeared out
    # by de-duplication, so the cadence chart needs the raw count.
    lead_logged = collections.Counter(r["d"] for r in lead_raw if not r["inf"])
    lead_dates = sorted(l["d"] for l in leads)
    dates = sorted(r["d"] for r in all_rows)
    closed_total = sum(1 for r in all_rows if r["s"] == "Closed")
    traced_closed = sum(1 for r in all_rows if r["s"] == "Closed" and r["li"] is not None)

    summary = {
        "meta": {
            "generated": datetime.datetime.now().isoformat(timespec="seconds"),
            "rows": len(all_rows),
            "contractors": {c: len(v) for c, v in by_contractor.items()},
            "first": dates[0] if dates else None,
            "last": dates[-1] if dates else None,
            "workbooks": len(paths),
            "leads": len(leads),
            "leads_first": lead_dates[0] if lead_dates else None,
            "leads_last": lead_dates[-1] if lead_dates else None,
            "social_rows": len(social_rows),
        },
        "platform_rollup": sorted(EXTERNAL_ROLLUP),
        "funnel_order": FUNNEL,
        "dead_statuses": sorted(DEAD),
        "follow_up_statuses": sorted(FOLLOW_UPS),
        "facts": [
            {"m": m, "c": c, "p": p, "s": s, "t": t, "n": n}
            for (m, c, p, s, t), n in sorted(facts.items())
        ],
        "daily": [{"d": d, "c": c, "n": n} for (d, c), n in sorted(daily.items())],
        "weekly": [
            {"m": m, "w": w, "c": c, "n": n}
            for (m, w, c), n in sorted(weekly.items())
        ],
        "lfacts": [
            dict(m=m, p=p, **dict(e)) for (m, p), e in sorted(lfacts.items())
        ],
        "lead_daily": [{"d": d, "n": n} for d, n in sorted(lead_daily.items())],
        "lead_logged": [{"d": d, "n": n} for d, n in sorted(lead_logged.items())],
        "lead_fan": {str(k): v for k, v in sorted(fan.items())},
        "roles": [
            {"r": role, "n": v["n"], "rep": v["rep"], "won": v["won"]}
            for role, v in sorted(roles.items(), key=lambda kv: -kv[1]["n"])[:200]
        ],
        "top_companies": [{"co": co, "n": n} for co, n in companies.most_common(60)],
    }
    write_json(outdir, "summary.json", summary)

    def have(field):
        return sum(1 for l in leads if l.get(field))

    quality = {
        "generated": summary["meta"]["generated"],
        "rows_imported": len(all_rows),
        "rows_with_inferred_date": sum(r["inf"] for r in all_rows),
        "rows_dropped_no_date": issues["dropped_no_date"],
        "duplicates_removed": duplicates,
        "unrecognised_platforms": dict(issues["platforms"]),
        "unrecognised_statuses": dict(issues["statuses"]),
        "unreadable_files": issues["unreadable"],
        "missing_company": sum(1 for r in all_rows if not r["co"]),
        "missing_email": sum(1 for r in all_rows if not r["e"]),
        "missing_status": sum(1 for r in all_rows if not r["s"]),
        "leads": {
            "imported": len(leads),
            "duplicates_removed": lead_dupes,
            "undated": issues["lead_undated"],
            "with_email": have("e"), "with_company": have("co"),
            "with_link": have("l"), "with_compensation": have("cp"),
            "never_pitched": sum(1 for l in leads if not l["np"]),
            "unrecognised_platforms": dict(issues["lead_platforms"]),
        },
        "link": {
            "pitches_traced_to_a_lead": sum(1 for r in all_rows if r["li"] is not None),
            "pitches_total": len(all_rows),
            "closed_total": closed_total,
            "closed_traced": traced_closed,
        },
        "social": {
            "rows": len(social_rows),
            "placeholder_rows_skipped": issues["social_placeholders"],
            "blank_followers": sum(1 for r in social_rows if r["f"] is None),
            "blank_reach": sum(1 for r in social_rows if r["rc"] is None),
            "new_followers_all_zero": all((r["nf"] or 0) == 0 for r in social_rows),
        },
    }
    write_json(outdir, "quality.json", quality, indent=1)

    print("\n--- summary ---")
    print("pitches imported   ", len(all_rows), " duplicates removed", duplicates)
    print("leads imported     ", len(leads), " duplicates removed", lead_dupes)
    print("pitches -> a lead  ", quality["link"]["pitches_traced_to_a_lead"])
    print("closed traced      ", traced_closed, "of", closed_total)
    print("leads never pitched", quality["leads"]["never_pitched"])
    print("social rows        ", len(social_rows), " placeholders skipped", issues["social_placeholders"])
    print("pitch dates        ", summary["meta"]["first"], "->", summary["meta"]["last"])
    print("lead dates         ", summary["meta"]["leads_first"], "->", summary["meta"]["leads_last"])
    if issues["platforms"]:
        print("odd platforms      ", dict(issues["platforms"]))
    if issues["statuses"]:
        print("odd statuses       ", dict(issues["statuses"]))
    if issues["unreadable"]:
        print("unreadable         ", issues["unreadable"])


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        raise SystemExit(1)
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data-local")
    build(src, dst)
