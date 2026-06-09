#!/usr/bin/env python3
"""ResSniper Control Center — a LAN dashboard for the reservation sniper.

Serves a single-page "90s mission control console" UI plus a small read-only
JSON API that surfaces:
  - watcher service status (running / stopped, uptime, last poll)
  - the active watch configuration (watch-rules.yaml)
  - scheduled drop bookings (scheduled-drops.yaml) with live countdowns
  - the confirmed-booking log (state/booked.json)
  - a tail of the watcher logs (logs/watcher.log / .err)

Read-only by design: it never exposes credentials.yaml and redacts booking
tokens. Run it on the Mac mini and point a browser at it from any device on
your network. See README.md ("Control Center dashboard") for hosting steps.

Usage:
    python dashboard.py [--host 0.0.0.0] [--port 8787]
"""

import argparse
import json
import os
import re
import subprocess
import time
import zoneinfo
from datetime import datetime, timedelta

import yaml
from flask import Flask, Response, jsonify, request, send_from_directory

import update_cron
from lib import config_ops, lookups
from lib.notifier import notify

# Resolve everything relative to this file so the working directory doesn't
# matter (launchd / cron may invoke us from elsewhere).
ROOT = os.path.dirname(os.path.abspath(__file__))
# Prefer the built React SPA (dashboard/dist). Fall back to the legacy static
# dashboard if the frontend hasn't been built yet.
_DIST_DIR = os.path.join(ROOT, "dashboard", "dist")
_LEGACY_DIR = os.path.join(ROOT, "dashboard")
WEB_DIR = _DIST_DIR if os.path.exists(os.path.join(_DIST_DIR, "index.html")) else _LEGACY_DIR

WATCH_RULES = os.path.join(ROOT, "watch-rules.yaml")
SCHEDULED_DROPS = os.path.join(ROOT, "scheduled-drops.yaml")
BOOKED_LOG = os.path.join(ROOT, "state", "booked.json")
SEEN_STATE = os.path.join(ROOT, "state", "seen.json")
LOG_OUT = os.path.join(ROOT, "logs", "watcher.log")
LOG_ERR = os.path.join(ROOT, "logs", "watcher.err")

ET = zoneinfo.ZoneInfo("America/New_York")
WATCHER_PROC_PATTERN = "watcher.py"

app = Flask(__name__, static_folder=None)


# --------------------------------------------------------------------------- #
#  Helpers
# --------------------------------------------------------------------------- #
def _load_yaml(path):
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        return yaml.safe_load(f) or {}


def _read_booked():
    """booked.json is newline-delimited JSON (one record per booking), but
    early records may be a bare object. Parse defensively."""
    if not os.path.exists(BOOKED_LOG):
        return []
    with open(BOOKED_LOG) as f:
        raw = f.read().strip()
    if not raw:
        return []
    entries = []
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            entries.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    if not entries:
        try:
            entries = [json.loads(raw)]
        except json.JSONDecodeError:
            return []
    return entries


def _read_seen():
    if not os.path.exists(SEEN_STATE):
        return {}
    try:
        with open(SEEN_STATE) as f:
            return json.load(f)
    except (json.JSONDecodeError, OSError):
        return {}


def _watcher_process():
    """Return (running, pid, uptime_seconds) for the watcher daemon."""
    try:
        out = subprocess.run(
            ["pgrep", "-f", WATCHER_PROC_PATTERN],
            capture_output=True, text=True, timeout=5,
        )
    except (subprocess.SubprocessError, FileNotFoundError):
        return False, None, None
    pids = [p for p in out.stdout.split() if p.isdigit()]
    if not pids:
        return False, None, None
    pid = pids[0]
    uptime = None
    try:
        ps = subprocess.run(
            ["ps", "-o", "etime=", "-p", pid],
            capture_output=True, text=True, timeout=5,
        )
        uptime = _parse_etime(ps.stdout.strip())
    except (subprocess.SubprocessError, FileNotFoundError):
        pass
    return True, int(pid), uptime


def _parse_etime(etime):
    """Parse `ps etime` ([[DD-]HH:]MM:SS) into seconds."""
    if not etime:
        return None
    days = 0
    if "-" in etime:
        d, etime = etime.split("-", 1)
        days = int(d)
    parts = [int(p) for p in etime.split(":")]
    while len(parts) < 3:
        parts.insert(0, 0)
    h, m, s = parts
    return days * 86400 + h * 3600 + m * 60 + s


def _tail(path, n):
    if not os.path.exists(path):
        return []
    try:
        with open(path, "r", errors="replace") as f:
            return f.read().splitlines()[-n:]
    except OSError:
        return []


_CRON_MARKER = "# ResSniper managed"


def _managed_cron_slugs():
    """Slugs that currently have a live cron entry installed."""
    try:
        out = subprocess.run(
            ["crontab", "-l"], capture_output=True, text=True, timeout=5
        )
    except (subprocess.SubprocessError, FileNotFoundError):
        return set()
    slugs = set()
    for line in out.stdout.splitlines():
        if _CRON_MARKER in line:
            m = re.search(re.escape(_CRON_MARKER) + r":(\S+)", line)
            if m:
                slugs.add(m.group(1))
    return slugs


def _next_drop_dt(drop_time_et, schedule):
    """Next datetime (ET) the drop fires, given 'HH:MM' and daily/weekdays."""
    try:
        h, m = (int(x) for x in drop_time_et.split(":"))
    except (ValueError, AttributeError):
        return None
    now = datetime.now(ET)
    candidate = now.replace(hour=h, minute=m, second=0, microsecond=0)
    if candidate <= now:
        candidate += timedelta(days=1)
    if schedule == "weekdays":
        # Monday=0 .. Sunday=6; skip Sat/Sun.
        while candidate.weekday() >= 5:
            candidate += timedelta(days=1)
    return candidate


def _redact_booking(entry):
    """Strip sensitive tokens; keep what's useful for display."""
    result = entry.get("result") or {}
    return {
        "ts": entry.get("ts"),
        "slug": entry.get("slug"),
        "day": entry.get("day"),
        "party_size": entry.get("party_size"),
        "match": entry.get("match"),
        "provider": entry.get("provider", "resy"),
        "source": entry.get("source", "cancellation"),
        "reservation_id": result.get("reservation_id"),
    }


# --------------------------------------------------------------------------- #
#  API
# --------------------------------------------------------------------------- #
@app.route("/api/state")
def api_state():
    config = _load_yaml(WATCH_RULES)
    restaurants = config.get("restaurants", {}) or {}
    defaults = config.get("defaults", {}) or {}

    seen = _read_seen()
    last_polls = {
        k.split(":", 1)[1]: v
        for k, v in seen.items()
        if isinstance(k, str) and k.startswith("_last:")
    }
    last_poll_global = max(last_polls.values(), default=None)

    running, pid, uptime = _watcher_process()

    watches = []
    for slug, rule in restaurants.items():
        rule = rule or {}
        provider = rule.get("provider", defaults.get("provider", "resy"))
        watches.append({
            "slug": slug,
            "provider": provider,
            "venue_id": rule.get("venue_id"),
            "venue_key": rule.get("venue_key"),
            "auto_book": bool(rule.get("auto_book", False)),
            "notify": bool(rule.get("notify", False)),
            "paused": bool(rule.get("paused", False)),
            "party_size": rule.get("party_size", defaults.get("party_size", 2)),
            "accept_any_time": bool(rule.get("accept_any_time", False)),
            "preferred_times": rule.get("preferred_times", []),
            "fallback_times": rule.get("fallback_times", []),
            "min_hours_out": rule.get("min_hours_out"),
            "max_days_out": rule.get("max_days_out"),
            "mode": rule.get("mode", "window"),
            "days_of_week": rule.get("days_of_week", []),
            "min_days_out": rule.get("min_days_out"),
            # str() guards against a hand-edited unquoted date (parsed as a date
            # object by PyYAML), which would otherwise break jsonify.
            "target_date": str(rule["target_date"]) if rule.get("target_date") else None,
            "expired": bool(rule.get("expired", False)),
            "poll_interval_sec": rule.get(
                "poll_interval_sec", defaults.get("poll_interval_sec", 60)
            ),
            "hot_hours": rule.get("hot_hours", []),
            "hot_poll_interval_sec": rule.get("hot_poll_interval_sec"),
            "last_poll": last_polls.get(slug),
        })

    drops_cfg = _load_yaml(SCHEDULED_DROPS).get("drops", {}) or {}
    cron_slugs = _managed_cron_slugs()
    scheduled = []
    for slug, rule in drops_cfg.items():
        rule = rule or {}
        schedule = rule.get("schedule_dates", "daily")
        next_dt = _next_drop_dt(rule.get("drop_time_et", ""), schedule)
        days_adv = rule.get("days_in_advance", 0)
        target_date = None
        if next_dt:
            target_date = (next_dt + timedelta(days=days_adv)).strftime("%Y-%m-%d")
        scheduled.append({
            "slug": slug,
            "provider": rule.get("provider", "resy"),
            "venue_id": rule.get("venue_id"),
            "venue_key": rule.get("venue_key"),
            "drop_time_et": rule.get("drop_time_et"),
            "days_in_advance": days_adv,
            "party_size": rule.get("party_size", 2),
            "preferred_times": rule.get("preferred_times", []),
            "fallback_times": rule.get("fallback_times", []),
            "schedule_dates": schedule,
            "next_drop_ts": next_dt.timestamp() if next_dt else None,
            "next_drop_iso": next_dt.isoformat() if next_dt else None,
            "target_date": target_date,
            "armed": slug in cron_slugs,
        })
    scheduled.sort(key=lambda d: d["next_drop_ts"] or float("inf"))

    bookings = [_redact_booking(e) for e in _read_booked()]
    bookings.sort(key=lambda b: b.get("ts") or 0, reverse=True)

    return jsonify({
        "now": time.time(),
        "status": {
            "watcher_running": running,
            "watcher_pid": pid,
            "watcher_uptime_sec": uptime,
            "paused": bool(config.get("paused", False)),
            "last_poll": last_poll_global,
            "watch_count": len(watches),
            "scheduled_count": len(scheduled),
            "booking_count": len(bookings),
            "cron_armed": len(cron_slugs),
        },
        "watches": watches,
        "scheduled": scheduled,
        "bookings": bookings,
    })


@app.route("/api/logs")
def api_logs():
    channel = request.args.get("channel", "out")
    try:
        lines = max(1, min(int(request.args.get("lines", 200)), 1000))
    except ValueError:
        lines = 200
    path = LOG_ERR if channel == "err" else LOG_OUT
    content = _tail(path, lines)
    return jsonify({
        "channel": channel,
        "exists": os.path.exists(path),
        "path": os.path.relpath(path, ROOT),
        "lines": content,
    })


# --------------------------------------------------------------------------- #
#  Write API (Tier 1)
# --------------------------------------------------------------------------- #
@app.errorhandler(config_ops.ConfigError)
def _handle_config_error(e):
    code = 400
    if isinstance(e, config_ops.NotFoundError):
        code = 404
    elif isinstance(e, config_ops.ConflictError):
        code = 409
    return jsonify({"ok": False, "error": str(e)}), code


@app.errorhandler(lookups.LookupError)
def _handle_lookup_error(e):
    return jsonify({"ok": False, "error": str(e)}), 502


def _json_body() -> dict:
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise config_ops.ValidationError("Request body must be a JSON object.")
    return data


@app.route("/api/watches", methods=["POST"])
def api_add_watch():
    body = _json_body()
    slug = body.get("slug")
    params = {k: v for k, v in body.items() if k != "slug"}
    entry = config_ops.add_watch(slug, params)
    return jsonify({"ok": True, "slug": slug, "watch": entry}), 201


@app.route("/api/watches/<slug>", methods=["PATCH"])
def api_update_watch(slug):
    body = _json_body()
    entry = config_ops.update_watch(slug, body)
    return jsonify({"ok": True, "slug": slug, "watch": entry})


@app.route("/api/watches/<slug>", methods=["DELETE"])
def api_remove_watch(slug):
    config_ops.remove_watch(slug)
    return jsonify({"ok": True, "slug": slug})


@app.route("/api/notify/test", methods=["POST"])
def api_test_notify():
    notify("Test notification", "ResSniper notifications are working.", level="success")
    return jsonify({"ok": True})


@app.route("/api/lookup/resy", methods=["POST"])
def api_lookup_resy():
    body = _json_body()
    result = lookups.resy_venue_id(body.get("url", ""))
    return jsonify({"ok": True, **result})


@app.route("/api/watcher/pause", methods=["POST"])
def api_watcher_pause():
    """Global soft-idle toggle. The running watcher hot-reloads this flag and
    stops polling while paused, without exiting."""
    body = _json_body()
    paused = config_ops.set_global_paused(body.get("paused"))
    return jsonify({"ok": True, "paused": paused})


@app.route("/api/cron/reconcile", methods=["POST"])
def api_cron_reconcile():
    """Rewrite managed crontab lines from scheduled-drops.yaml (arm drops)."""
    armed = update_cron.reconcile_cron()
    return jsonify({"ok": True, "armed": armed})


# Scheduled-drop CRUD. Each mutation re-arms the crontab so the YAML and the
# installed cron lines never drift (create == install a cron job).
@app.route("/api/drops", methods=["POST"])
def api_add_drop():
    body = _json_body()
    slug = body.get("slug")
    params = {k: v for k, v in body.items() if k != "slug"}
    entry = config_ops.add_drop(slug, params)
    armed = update_cron.reconcile_cron()
    return jsonify({"ok": True, "slug": slug, "drop": entry, "armed": armed}), 201


@app.route("/api/drops/<slug>", methods=["PATCH"])
def api_update_drop(slug):
    body = _json_body()
    entry = config_ops.update_drop(slug, body)
    armed = update_cron.reconcile_cron()
    return jsonify({"ok": True, "slug": slug, "drop": entry, "armed": armed})


@app.route("/api/drops/<slug>", methods=["DELETE"])
def api_remove_drop(slug):
    config_ops.remove_drop(slug)
    armed = update_cron.reconcile_cron()
    return jsonify({"ok": True, "slug": slug, "armed": armed})


# --------------------------------------------------------------------------- #
#  Static SPA
# --------------------------------------------------------------------------- #
@app.route("/")
def index():
    return send_from_directory(WEB_DIR, "index.html")


@app.route("/<path:filename>")
def static_files(filename):
    return send_from_directory(WEB_DIR, filename)


@app.after_request
def _no_cache(resp: Response):
    # Keep the console showing fresh state. The hashed /assets/ bundles are
    # content-addressed (safe to cache forever), but the API and the SPA shell
    # (index.html) must never be cached, or a rebuild's new bundle reference
    # won't reach the browser.
    if (
        request.path.startswith("/api/")
        or request.path == "/"
        or request.path.endswith("index.html")
    ):
        resp.headers["Cache-Control"] = "no-store"
    return resp


def main():
    parser = argparse.ArgumentParser(description="ResSniper Control Center")
    parser.add_argument("--host", default="0.0.0.0",
                        help="Bind address (default 0.0.0.0 = all interfaces)")
    parser.add_argument("--port", type=int,
                        default=int(os.environ.get("RESSNIPER_DASH_PORT", 8787)))
    args = parser.parse_args()
    print(f"ResSniper Control Center → http://{args.host}:{args.port}")
    app.run(host=args.host, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
