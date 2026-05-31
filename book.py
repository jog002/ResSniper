#!/usr/bin/env python3
"""Ad-hoc one-shot booker. Fetches live slots and books in a single command.

Usage:
  # Interactive — shows available slots, prompts for selection:
  python book.py --venue-key 59075 --day 2026-05-19 --party-size 2 felice-hudson

  # Direct — books the first slot matching the given time (HH:MM):
  python book.py --venue-key 59075 --day 2026-05-19 --party-size 2 --time 19:00 felice-hudson
"""

import argparse
import json
import os
import sys
import time

from lib.providers import get_poll_client, get_book_client, resolve_provider
from lib.auth import load_provider_credentials
from lib.notifier import notify

parser = argparse.ArgumentParser(description="Ad-hoc reservation booker")
parser.add_argument("slug", help="Label for this booking (e.g. felice-hudson)")
parser.add_argument("--venue-key", required=True, help="Resy venue_id or SevenRooms slug")
parser.add_argument("--day", required=True, help="Date to book (YYYY-MM-DD)")
parser.add_argument("--party-size", type=int, default=2)
parser.add_argument("--provider", default="resy")
parser.add_argument("--time", dest="target_time", metavar="HH:MM",
                    help="Book the first slot at this time without prompting")
args = parser.parse_args()


# 1. Fetch live slots
poll_client = get_poll_client(args.provider)
print(f"Fetching slots for {args.slug} on {args.day} (party of {args.party_size})...")
try:
    slots = poll_client.find(args.venue_key, args.day, args.party_size)
except Exception as e:
    print(f"Error fetching slots: {e}")
    sys.exit(1)

if not slots:
    print("No slots available.")
    sys.exit(0)

# 2. Select slot
if args.target_time:
    target = args.target_time.strip()
    match = next((s for s in slots if s.time.split(" ")[1][:5] == target), None)
    if not match:
        available = ", ".join(s.time.split(" ")[1][:5] for s in slots)
        print(f"No slot found at {target}. Available: {available}")
        sys.exit(1)
    chosen = match
else:
    print(f"\nAvailable slots ({len(slots)} found):")
    for i, s in enumerate(slots):
        hhmm = s.time.split(" ")[1][:5]
        print(f"  [{i}] {hhmm}  {s.seating_type}")
    print()
    raw = input("Select slot number (or q to quit): ").strip()
    if raw.lower() == "q":
        sys.exit(0)
    try:
        chosen = slots[int(raw)]
    except (ValueError, IndexError):
        print("Invalid selection.")
        sys.exit(1)

hhmm = chosen.time.split(" ")[1][:5]
print(f"\nBooking {args.slug} — {args.day} {hhmm} ({chosen.seating_type}), party of {args.party_size}")
confirm = input("Confirm? [y/N] ").strip().lower()
if confirm != "y":
    print("Aborted.")
    sys.exit(0)

# 3. Book
creds = load_provider_credentials(args.provider)
book_client = get_book_client(args.provider, creds)

t0 = time.time()
try:
    book_token = book_client.details(chosen)
    result = book_client.book(book_token, chosen)
    elapsed = time.time() - t0
    rid = result.get("reservation_id", "?")
    notify(
        f"BOOKED {args.slug}",
        f"{args.day} {hhmm} party of {args.party_size} in {elapsed:.1f}s\nID: {rid}",
        level="success",
    )
    print(f"\nBooked! reservation_id: {rid}  ({elapsed:.1f}s)")
    os.makedirs("state", exist_ok=True)
    with open("state/booked.json", "a") as f:
        f.write(
            json.dumps({
                "ts": time.time(),
                "slug": args.slug,
                "day": args.day,
                "party_size": args.party_size,
                "match": "adhoc",
                "provider": args.provider,
                "result": result,
                "source": "book.py",
            }) + "\n"
        )
except Exception as e:
    notify(f"FAILED {args.slug}", f"{args.day} {hhmm}: {type(e).__name__}: {e}", level="error")
    print(f"\nBooking failed: {type(e).__name__}: {e}")
    sys.exit(1)
