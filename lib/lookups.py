"""Venue lookup helpers.

Resy lookups scrape the public restaurant page (no auth needed). SevenRooms
lookups require a headless browser and are deferred until that provider is
operational — see lookup_venue_sevenrooms.py.
"""

import re
import urllib.request

_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"


class LookupError(Exception):
    """Network or parsing failure. Message is safe to show the user."""


def _dedupe(seq):
    seen = set()
    out = []
    for x in seq:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


def resy_venue_id(url: str) -> dict:
    """Best-effort extract a Resy venue_id from a restaurant page URL.

    Returns {"venue_id": str|None, "candidates": list[str], "source": str}.
    Raises LookupError if the page can't be fetched.
    """
    if not url or not isinstance(url, str):
        raise LookupError("A Resy restaurant URL (or city/slug path) is required.")
    url = url.strip()
    if not url.startswith("http"):
        url = "https://resy.com/cities/" + url

    req = urllib.request.Request(url, headers={"User-Agent": _UA})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            html = resp.read().decode("utf-8", errors="replace")
    except Exception as e:
        raise LookupError(f"Could not fetch {url}: {e}")

    # The Next.js data blob is the most reliable source.
    blob = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if blob:
        ids = re.findall(r'"venue_id"\s*:\s*(\d+)', blob.group(1))
        if ids:
            return {"venue_id": ids[0], "candidates": _dedupe(ids)[:6], "source": url}

    for pat in (r'venue_id["\s:=]+(\d+)', r'/venues/(\d+)/', r'"id"\s*:\s*(\d+)'):
        ids = re.findall(pat, html)
        if ids:
            return {"venue_id": ids[0], "candidates": _dedupe(ids)[:6], "source": url}

    return {"venue_id": None, "candidates": [], "source": url}
