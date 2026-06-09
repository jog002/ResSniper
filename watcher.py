#!/usr/bin/env python3
"""Cancellation watching daemon. Runs continuously, polls watched restaurants,
fires snipe.py as a subprocess when a matching slot is found."""

import argparse
import json
import os
import random
import subprocess
import sys
import time
import yaml
from datetime import datetime, timedelta

from lib.provider_base import AuthExpiredError, CaptchaError, RateLimitedError, WafBlockError
from lib.providers import get_poll_client, resolve_venue_key, resolve_provider
from lib.notifier import notify

STATE_FILE = "state/seen.json"
RULES_PATH = "watch-rules.yaml"
DATES_PER_SWEEP = 7
TICK_INTERVAL = 5  # outer loop tick in seconds


def load_config(path=RULES_PATH):
    """Read watch-rules.yaml. Returns (config, mtime). Reads stay safe_load;
    only config_ops (the writer) needs ruamel to preserve comments."""
    with open(path) as f:
        config = yaml.safe_load(f) or {}
    return config, os.path.getmtime(path)


def load_state():
    if not os.path.exists(STATE_FILE):
        return {}
    with open(STATE_FILE) as f:
        return json.load(f)


def save_state(s):
    os.makedirs("state", exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(s, f)
    os.replace(tmp, STATE_FILE)


def prune_seen(seen):
    cutoff = time.time() - 86400
    return {
        k: v
        for k, v in seen.items()
        if isinstance(v, (int, float)) and v > cutoff
    }


def dates_in_window(rule, offset, count):
    now = datetime.now()
    min_d = (now + timedelta(hours=rule.get("min_hours_out", 24))).date()
    max_d = (now + timedelta(days=rule.get("max_days_out", 30))).date()
    span = max((max_d - min_d).days + 1, 1)
    out = []
    for i in range(count):
        d = min_d + timedelta(days=(offset + i) % span)
        out.append(d.strftime("%Y-%m-%d"))
    return out


def time_matches(slot_time_str, rule):
    if rule.get("accept_any_time"):
        hhmm = slot_time_str.split(" ")[1][:5]
        return ("any", hhmm)
    hhmm = slot_time_str.split(" ")[1][:5]
    if hhmm in rule.get("preferred_times", []):
        return ("preferred", hhmm)
    if hhmm in rule.get("fallback_times", []):
        return ("fallback", hhmm)
    return None


def current_interval(rule):
    hour = datetime.now().hour
    if hour in rule.get("hot_hours", []):
        return rule.get("hot_poll_interval_sec", rule.get("poll_interval_sec", 60))
    return rule.get("poll_interval_sec", 60)


def check_restaurant(client, slug, rule, seen, sweep_offset, venue_key, verbose=False):
    matches = []
    for day in dates_in_window(rule, sweep_offset, DATES_PER_SWEEP):
        try:
            slots = client.find(venue_key, day, rule.get("party_size", 2))
        except (AuthExpiredError, RateLimitedError, CaptchaError, WafBlockError):
            raise
        except Exception as e:
            print(f"[{slug}] {day}: {e}", flush=True)
            continue
        if verbose:
            print(f"[{slug}] {day} → 200 OK, {len(slots)} slot(s)", flush=True)
        time.sleep(0.4 + random.random() * 0.3)
        for slot in slots:
            key = f"slot:{slug}:{day}:{slot.time}"
            if key in seen:
                continue
            m = time_matches(slot.time, rule)
            if not m:
                continue
            seen[key] = time.time()
            matches.append((slot, day, m))
    return matches


def main():
    parser = argparse.ArgumentParser(description="ResSniper watcher daemon")
    parser.add_argument("-v", "--verbose", action="store_true", help="Print each poll result to stdout")
    args = parser.parse_args()

    config, loaded_mtime = load_config()

    restaurants = config["restaurants"]
    defaults = config.get("defaults", {})
    sweep_offsets = {slug: 0 for slug in restaurants}
    was_paused = False
    backoff_until = 0
    rl_start = None   # timestamp of first 429 in the current episode
    rl_count = 0      # number of 429 hits in the current episode

    RL_DELAYS = [30 * 60, 60 * 60, 2 * 3600, 3 * 3600]  # 30m, 1h, 2h, 3h
    RL_REPEAT_DELAY = 6 * 3600                            # 6h for every hit after that
    RL_GIVE_UP = 36 * 3600                                # exit if still 429 after 36h

    # One poll client per distinct provider
    poll_clients: dict = {}

    def get_client(provider: str):
        if provider not in poll_clients:
            poll_clients[provider] = get_poll_client(provider)
        return poll_clients[provider]

    notify(
        "ResSniper watcher started",
        f"Watching {len(restaurants)} restaurants: {', '.join(restaurants)}",
    )

    while True:
        now = time.time()

        # Hot-reload config when watch-rules.yaml changes on disk, so UI/CLI
        # edits reach the live daemon without a restart. Writes are atomic
        # (temp + os.replace), so a torn read is unlikely; guard anyway and
        # keep the old config if the file is mid-write or invalid.
        try:
            if os.path.getmtime(RULES_PATH) > loaded_mtime:
                config, loaded_mtime = load_config()
                restaurants = config["restaurants"]
                defaults = config.get("defaults", {})
                sweep_offsets = {
                    slug: sweep_offsets.get(slug, 0) for slug in restaurants
                }
                notify(
                    "Config reloaded",
                    f"Now watching {len(restaurants)}: {', '.join(restaurants)}",
                )
        except (OSError, yaml.YAMLError, KeyError) as e:
            notify("Config reload failed — keeping previous", str(e), level="warn")
            loaded_mtime = time.time()  # don't retry the same bad file every tick

        # Global soft-idle: stay alive but stop polling/booking while paused.
        if config.get("paused"):
            if not was_paused:
                notify("Watcher paused", "Polling halted. Resume from the console.", level="warn")
                was_paused = True
            time.sleep(TICK_INTERVAL)
            continue
        if was_paused:
            notify("Watcher resumed", "Polling restarted.", level="info")
            was_paused = False

        if now < backoff_until:
            time.sleep(TICK_INTERVAL)
            continue

        seen = prune_seen(load_state())
        rate_limited = False

        for slug, rule in restaurants.items():
            interval = current_interval(rule)
            last_key = f"_last:{slug}"
            if seen.get(last_key, 0) > now - interval:
                continue
            seen[last_key] = now

            provider = resolve_provider(rule, defaults)
            venue_key = resolve_venue_key(rule)
            client = get_client(provider)

            try:
                matches = check_restaurant(
                    client, slug, rule, seen, sweep_offsets[slug], venue_key, verbose=args.verbose
                )
            except AuthExpiredError:
                notify("Auth expired", "Run: python refresh_auth.py", level="error")
                save_state(seen)
                sys.exit(0)
            except (WafBlockError, CaptchaError) as e:
                notify("Watcher stopping — hard block", str(e), level="error")
                save_state(seen)
                sys.exit(0)
            except RateLimitedError as e:
                ts = time.time()
                if rl_start is None:
                    rl_start = ts
                elapsed = ts - rl_start
                if elapsed >= RL_GIVE_UP:
                    notify(
                        "Watcher stopping — 36h rate limit",
                        "Still 429 after 36 hours. Restart manually after investigating.",
                        level="error",
                    )
                    save_state(seen)
                    sys.exit(0)
                delay = RL_DELAYS[rl_count] if rl_count < len(RL_DELAYS) else RL_REPEAT_DELAY
                rl_count += 1
                delay_label = f"{delay // 60}min" if delay < 3600 else f"{delay // 3600}h"
                notify(f"Rate limited — backing off {delay_label} (hit #{rl_count})", str(e), level="warn")
                backoff_until = ts + delay
                rate_limited = True
                save_state(seen)
                break

            sweep_offsets[slug] = sweep_offsets[slug] + DATES_PER_SWEEP

            for slot, day, match in matches:
                summary = f"{slug} | {day} {match[1]} ({match[0]})"
                if rule.get("auto_book"):
                    notify("Sniping", summary, level="info")
                    subprocess.Popen(
                        [
                            sys.executable,
                            "snipe.py",
                            "--provider", provider,
                            "--venue-key", venue_key,
                            "--booking-token", slot.booking_token,
                            "--day", slot.day,
                            "--party-size", str(slot.party_size),
                            "--match-kind", match[0],
                            "--seating-type", slot.seating_type,
                            "--time", slot.time,
                            slug,
                        ]
                    )
                else:
                    notify("Opening found (manual booking)", summary, level="info")

        if not rate_limited and rl_start is not None:
            rl_start = None
            rl_count = 0

        save_state(seen)
        time.sleep(TICK_INTERVAL)


if __name__ == "__main__":
    main()
