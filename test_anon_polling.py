#!/usr/bin/env python3
"""Check whether anonymous (no-account) polling is currently working or banned.

Uses the exact same headers the watcher uses — no credentials loaded.
Run this after a ban/backoff to see if the block has lifted before restarting.

Usage: python test_anon_polling.py
"""

import requests
from datetime import datetime, timedelta

API_BASE = "https://api.resy.com"
PUBLIC_API_KEY = "VbWk7s3L4KiK5fzlO7JD3Q5EYolJI7n5"

# 4 Charles Prime Rib — reliable inventory, used as a stable probe target
TEST_VENUE_ID = 893
TEST_PARTY_SIZE = 2
TEST_DAY = (datetime.now() + timedelta(days=14)).strftime("%Y-%m-%d")


def anon_headers():
    return {
        "Authorization": f'ResyAPI api_key="{PUBLIC_API_KEY}"',
        "Origin": "https://resy.com",
        "Referer": "https://resy.com/",
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/605.1.15 (KHTML, like Gecko) "
            "Version/17.0 Safari/605.1.15"
        ),
        "Accept": "application/json, text/plain, */*",
    }


def poll(headers: dict) -> tuple[int, int | None, str]:
    """Returns (status_code, slot_count_or_None, detail_snippet)."""
    params = {
        "lat": 0,
        "long": 0,
        "day": TEST_DAY,
        "party_size": TEST_PARTY_SIZE,
        "venue_id": TEST_VENUE_ID,
    }
    r = requests.get(f"{API_BASE}/4/find", params=params, headers=headers, timeout=10)
    if r.status_code == 200:
        slots = []
        for v in r.json().get("results", {}).get("venues", []):
            slots.extend(v.get("slots", []))
        return r.status_code, len(slots), ""
    return r.status_code, None, r.text[:200]


def main():
    print(f"\nProbe: venue_id={TEST_VENUE_ID}, day={TEST_DAY}, party={TEST_PARTY_SIZE}")
    print("Headers: public api_key only — no account credentials\n")

    try:
        status, slots, detail = poll(anon_headers())
    except Exception as e:
        print(f"  !  Request failed: {e}")
        print("\nVerdict: UNABLE TO REACH API — check network/DNS.\n")
        return

    if status == 200:
        print(f"  ✓  HTTP 200 — {slots} slot(s) returned")
        print("\nVerdict: ANONYMOUS POLLING IS WORKING. Safe to restart the watcher.\n")
    elif status == 429:
        print(f"  ✗  HTTP 429 — rate limited / IP banned")
        print(f"     {detail}")
        print("\nVerdict: BLOCKED (rate limit). Wait before restarting.\n")
    elif status == 500 and not detail.strip():
        print("  ✗  HTTP 500 (empty body) — likely Imperva/WAF block")
        print("\nVerdict: BLOCKED (WAF). Wait before restarting.\n")
    elif "captcha" in detail.lower():
        print(f"  ✗  HTTP {status} — captcha challenge")
        print(f"     {detail}")
        print("\nVerdict: BLOCKED (captcha). Wait before restarting.\n")
    else:
        print(f"  ✗  HTTP {status}")
        print(f"     {detail}")
        print("\nVerdict: UNEXPECTED RESPONSE — inspect manually before restarting.\n")


if __name__ == "__main__":
    main()
