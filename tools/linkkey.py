"""Normalise a job-post URL so two spellings of the same posting match.

Shared by the importer and the loader, which must agree exactly: the loader
uses it to tie each pitch to its lead. Standard library only.
"""

import re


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
