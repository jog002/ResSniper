"""Shared config mutation logic for watch-rules.yaml.

Pure functions used by both manage.py (CLI) and dashboard.py (web API), so
there is a single validated code path for changing watches. Writes are atomic
(temp file + os.replace) so a concurrent reader never sees a half-written file.

Provider handling is generic: Resy is fully supported; SevenRooms is accepted
for poll-only watches (its booking path isn't implemented yet, so auto_book is
rejected for it). This keeps the module ready for SevenRooms without special-
casing it elsewhere.
"""

import io
import os
import re
import tempfile
from datetime import datetime

from ruamel.yaml import YAML
from ruamel.yaml.scalarstring import DoubleQuotedScalarString

# Round-trip parser: preserves comments, key order and quoting style so that
# UI/CLI edits don't reformat the operator's hand-tuned watch-rules.yaml.
_yaml = YAML()
_yaml.preserve_quotes = True


def _quoted_time(s: str) -> DoubleQuotedScalarString:
    """Force a clock string (HH:MM) to be written quoted.

    The files are written by ruamel (YAML 1.2) but read back by PyYAML
    (YAML 1.1), where an unquoted `19:00` is parsed as the sexagesimal integer
    1140. Quoting keeps it a string for every reader.
    """
    return DoubleQuotedScalarString(s)

_LIB_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(_LIB_DIR)
WATCH_RULES = os.path.join(PROJECT_ROOT, "watch-rules.yaml")
SCHEDULED_DROPS = os.path.join(PROJECT_ROOT, "scheduled-drops.yaml")

# Providers whose polling is implemented. Booking maturity is enforced
# separately (see the auto_book check below).
SUPPORTED_PROVIDERS = ("resy", "sevenrooms")
BOOKABLE_PROVIDERS = ("resy",)

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
VENUE_KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Cron schedules a drop fires on (consumed by update_cron.make_cron_line).
SCHEDULE_KINDS = ("daily", "weekdays")

# How a watch chooses which dates to poll (see watcher.candidate_dates):
#   window        — rolling relative window (min_hours_out .. max_days_out)
#   days_of_week  — only listed weekdays within a min_days_out .. max_days_out span
#   date          — a single target_date; self-expires once it passes
WATCH_MODES = ("window", "days_of_week", "date")
_DOW_CANON = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_DOW_ALIASES = {
    "monday": "mon", "tuesday": "tue", "wednesday": "wed", "thursday": "thu",
    "friday": "fri", "saturday": "sat", "sunday": "sun",
}

_ALLOWED_FIELDS = {
    "provider",
    "venue_id",
    "venue_key",
    "party_size",
    "auto_book",
    "notify",
    "accept_any_time",
    "preferred_times",
    "fallback_times",
    "poll_interval_sec",
    "min_hours_out",
    "max_days_out",
    "hot_hours",
    "hot_poll_interval_sec",
    "paused",
    # date-selection mode + its mode-specific fields
    "mode",
    "days_of_week",
    "min_days_out",
    "target_date",
    "expired",
}


# ── exceptions ────────────────────────────────────────────────────────────────
class ConfigError(Exception):
    """Base class. Messages are safe to show the user."""


class ValidationError(ConfigError):
    """Bad input → HTTP 400."""


class NotFoundError(ConfigError):
    """Referenced watch doesn't exist → HTTP 404."""


class ConflictError(ConfigError):
    """Watch already exists → HTTP 409."""


# ── persistence ───────────────────────────────────────────────────────────────
def load_rules(path=WATCH_RULES) -> dict:
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        return _yaml.load(f) or {}


def _atomic_yaml_write(data: dict, path: str) -> None:
    """Atomically write a YAML document, preserving comments/order via ruamel."""
    directory = os.path.dirname(path) or "."
    # ruamel dumps to a stream; render to a buffer first so the temp file only
    # ever holds a complete document.
    buf = io.StringIO()
    _yaml.dump(data, buf)
    fd, tmp = tempfile.mkstemp(dir=directory, suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(buf.getvalue())
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def save_rules(rules: dict, path=WATCH_RULES) -> None:
    """Atomically write watch-rules.yaml, preserving comments/order."""
    _atomic_yaml_write(rules, path)


def load_drops(path=SCHEDULED_DROPS) -> dict:
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        return _yaml.load(f) or {}


def save_drops(config: dict, path=SCHEDULED_DROPS) -> None:
    """Atomically write scheduled-drops.yaml, preserving comments/order."""
    _atomic_yaml_write(config, path)


# ── field validation ──────────────────────────────────────────────────────────
def _coerce_int(val, field, lo=None, hi=None) -> int:
    try:
        n = int(val)
    except (TypeError, ValueError):
        raise ValidationError(f"{field} must be an integer.")
    if lo is not None and n < lo:
        raise ValidationError(f"{field} must be >= {lo}.")
    if hi is not None and n > hi:
        raise ValidationError(f"{field} must be <= {hi}.")
    return n


def _coerce_bool(val, field) -> bool:
    if isinstance(val, bool):
        return val
    if isinstance(val, str) and val.strip().lower() in (
        "true", "false", "yes", "no", "y", "n",
    ):
        return val.strip().lower() in ("true", "yes", "y")
    raise ValidationError(f"{field} must be true or false.")


def _validate_times(times, field) -> list[str]:
    if times is None:
        return []
    if not isinstance(times, list):
        raise ValidationError(f"{field} must be a list of HH:MM strings.")
    out = []
    for t in times:
        s = str(t).strip()
        if not TIME_RE.match(s):
            raise ValidationError(f"{field} entry {s!r} is not a 24-hour HH:MM time.")
        out.append(_quoted_time(s))
    return out


def _validate_slug(slug) -> str:
    if not isinstance(slug, str) or not SLUG_RE.match(slug):
        raise ValidationError(
            f"Invalid slug {slug!r}: use lowercase letters, digits and hyphens."
        )
    return slug


def _validate_days_of_week(val) -> list[str]:
    """Normalise a weekday list to canonical 3-letter lowercase names."""
    if not isinstance(val, list) or not val:
        raise ValidationError("days_of_week must be a non-empty list of weekday names.")
    out: list[str] = []
    for d in val:
        s = str(d).strip().lower()
        s = _DOW_ALIASES.get(s, s)
        if s not in _DOW_CANON:
            raise ValidationError(
                f"days_of_week entry {d!r} is not a weekday (mon, tue, …, sun)."
            )
        if s not in out:
            out.append(s)
    return out


def _validate_target_date(val) -> DoubleQuotedScalarString:
    """Validate a YYYY-MM-DD date and return it quoted.

    Quoting matters: unquoted, PyYAML (YAML 1.1) parses `2026-07-04` into a
    datetime.date, which then isn't JSON-serialisable and breaks string ops.
    """
    s = str(val).strip()
    if not DATE_RE.match(s):
        raise ValidationError("target_date must be a date in YYYY-MM-DD form.")
    try:
        datetime.strptime(s, "%Y-%m-%d")
    except ValueError:
        raise ValidationError(f"target_date {s!r} is not a real calendar date.")
    return DoubleQuotedScalarString(s)


def _validate_provider(provider) -> str:
    if provider not in SUPPORTED_PROVIDERS:
        raise ValidationError(
            f"Provider {provider!r} is not supported. "
            f"Supported: {', '.join(SUPPORTED_PROVIDERS)}."
        )
    return provider


def _validate_fields(params: dict) -> dict:
    """Validate and coerce a partial set of watch fields. Returns only the keys
    that were present in `params`."""
    if not isinstance(params, dict):
        raise ValidationError("Watch fields must be a JSON object.")
    unknown = set(params) - _ALLOWED_FIELDS
    if unknown:
        raise ValidationError(f"Unknown field(s): {', '.join(sorted(unknown))}.")

    out: dict = {}
    if "provider" in params:
        out["provider"] = _validate_provider(params["provider"])
    if "venue_id" in params:
        out["venue_id"] = _coerce_int(params["venue_id"], "venue_id", lo=1)
    if "venue_key" in params:
        vk = str(params["venue_key"]).strip()
        if not VENUE_KEY_RE.match(vk):
            raise ValidationError("venue_key may contain only letters, digits, _ and -.")
        out["venue_key"] = vk
    if "party_size" in params:
        out["party_size"] = _coerce_int(params["party_size"], "party_size", lo=1, hi=20)
    for b in ("auto_book", "notify", "accept_any_time", "paused", "expired"):
        if b in params:
            out[b] = _coerce_bool(params[b], b)
    if "mode" in params:
        m = str(params["mode"]).strip().lower()
        if m not in WATCH_MODES:
            raise ValidationError(f"mode must be one of: {', '.join(WATCH_MODES)}.")
        out["mode"] = m
    if "days_of_week" in params:
        out["days_of_week"] = _validate_days_of_week(params["days_of_week"])
    if "min_days_out" in params:
        out["min_days_out"] = _coerce_int(params["min_days_out"], "min_days_out", lo=0, hi=365)
    if "target_date" in params:
        out["target_date"] = _validate_target_date(params["target_date"])
    if "preferred_times" in params:
        out["preferred_times"] = _validate_times(params["preferred_times"], "preferred_times")
    if "fallback_times" in params:
        out["fallback_times"] = _validate_times(params["fallback_times"], "fallback_times")
    if "poll_interval_sec" in params:
        out["poll_interval_sec"] = _coerce_int(params["poll_interval_sec"], "poll_interval_sec", lo=10)
    if "min_hours_out" in params:
        out["min_hours_out"] = _coerce_int(params["min_hours_out"], "min_hours_out", lo=0)
    if "max_days_out" in params:
        out["max_days_out"] = _coerce_int(params["max_days_out"], "max_days_out", lo=1, hi=365)
    if "hot_poll_interval_sec" in params:
        out["hot_poll_interval_sec"] = _coerce_int(
            params["hot_poll_interval_sec"], "hot_poll_interval_sec", lo=10
        )
    if "hot_hours" in params:
        hh = params["hot_hours"]
        if not isinstance(hh, list):
            raise ValidationError("hot_hours must be a list of integers 0-23.")
        out["hot_hours"] = [_coerce_int(h, "hot_hours entry", lo=0, hi=23) for h in hh]
    return out


def _default_provider(rules: dict) -> str:
    return (rules.get("defaults") or {}).get("provider", "resy")


def _check_provider_constraints(provider: str, auto_book: bool) -> None:
    if auto_book and provider not in BOOKABLE_PROVIDERS:
        raise ValidationError(
            f"auto_book is not available for {provider!r} yet "
            f"(booking is only implemented for: {', '.join(BOOKABLE_PROVIDERS)})."
        )


def _check_mode_constraints(entry: dict) -> None:
    """Ensure the merged watch has the fields its mode needs."""
    mode = entry.get("mode", "window")
    if mode == "days_of_week" and not entry.get("days_of_week"):
        raise ValidationError("days_of_week mode requires a days_of_week list.")
    if mode == "date" and not entry.get("target_date"):
        raise ValidationError("date mode requires a target_date (YYYY-MM-DD).")


# ── operations ──────────────────────────────────────────────────────────────
def add_watch(slug: str, params: dict, path=WATCH_RULES) -> dict:
    """Create a new watch. Raises ConflictError if it already exists."""
    slug = _validate_slug(slug)
    rules = load_rules(path)
    restaurants = rules.setdefault("restaurants", {})
    if slug in restaurants:
        raise ConflictError(f"'{slug}' already exists. Remove it first or edit it.")

    fields = _validate_fields(params)
    provider = fields.get("provider", _default_provider(rules))
    auto_book = fields.get("auto_book", False)
    _check_provider_constraints(provider, auto_book)

    if provider == "resy" and "venue_id" not in fields:
        raise ValidationError("venue_id is required for a Resy watch.")
    if provider == "sevenrooms" and "venue_key" not in fields:
        raise ValidationError("venue_key is required for a SevenRooms watch.")

    entry: dict = {
        "auto_book": auto_book,
        "notify": fields.get("notify", True),
        "party_size": fields.get("party_size", 2),
        "poll_interval_sec": fields.get("poll_interval_sec", 60),
    }
    for k, v in fields.items():
        entry[k] = v
    # Don't persist provider when it equals the file default — keeps entries tidy.
    if entry.get("provider") == _default_provider(rules):
        entry.pop("provider", None)
    _check_mode_constraints(entry)

    restaurants[slug] = entry
    save_rules(rules, path)
    return entry


def update_watch(slug: str, changes: dict, path=WATCH_RULES) -> dict:
    """Patch an existing watch with the provided fields."""
    slug = _validate_slug(slug)
    rules = load_rules(path)
    restaurants = rules.get("restaurants", {}) or {}
    if slug not in restaurants:
        raise NotFoundError(f"'{slug}' not found.")

    fields = _validate_fields(changes)
    if not fields:
        raise ValidationError("No valid fields to update.")

    entry = restaurants[slug] or {}
    provider = fields.get("provider") or entry.get("provider") or _default_provider(rules)
    auto_book = fields.get("auto_book", entry.get("auto_book", False))
    _check_provider_constraints(provider, auto_book)

    entry.update(fields)
    # Re-targeting a watch (new date or mode) clears a prior auto-expiry, so the
    # operator can revive a one-shot date watch by giving it a future date.
    if ("target_date" in fields or "mode" in fields) and "expired" not in fields:
        entry.pop("expired", None)
    _check_mode_constraints(entry)
    restaurants[slug] = entry
    save_rules(rules, path)
    return entry


def remove_watch(slug: str, path=WATCH_RULES) -> None:
    slug = _validate_slug(slug)
    rules = load_rules(path)
    restaurants = rules.get("restaurants", {}) or {}
    if slug not in restaurants:
        raise NotFoundError(f"'{slug}' not found.")
    del restaurants[slug]
    save_rules(rules, path)


def set_auto_book(slug: str, value: bool, path=WATCH_RULES) -> dict:
    """Convenience wrapper for pause/resume."""
    return update_watch(slug, {"auto_book": value}, path)


def expire_watch(slug: str, path=WATCH_RULES) -> dict:
    """Mark a date-mode watch as expired (its target_date has passed).

    Called by the watcher to disable a one-shot date watch in place: it stays
    in the config (so the operator can see it ran) but stops polling. The write
    bumps the file mtime, so the watcher hot-reloads the flag on its next tick.
    """
    slug = _validate_slug(slug)
    rules = load_rules(path)
    restaurants = rules.get("restaurants", {}) or {}
    if slug not in restaurants:
        raise NotFoundError(f"'{slug}' not found.")
    entry = restaurants[slug] or {}
    entry["expired"] = True
    restaurants[slug] = entry
    save_rules(rules, path)
    return entry


def set_global_paused(value, path=WATCH_RULES) -> bool:
    """Toggle the top-level `paused` flag for the whole watcher (soft-idle).

    This is a file-level sibling of `defaults`/`restaurants`, distinct from the
    per-watch `paused` field. The running watcher hot-reloads this and stops
    polling while it's true, without exiting.
    """
    paused = _coerce_bool(value, "paused")
    rules = load_rules(path)
    rules["paused"] = paused
    save_rules(rules, path)
    return paused


# ── scheduled drops ───────────────────────────────────────────────────────────
# A "drop" is a timed acquisition: at drop_time_et each day (or weekday) cron
# fires scheduled_snipe.py to book today+days_in_advance. Booking is implicit,
# so drops are restricted to BOOKABLE_PROVIDERS.
_DROP_ALLOWED_FIELDS = {
    "provider",
    "venue_id",
    "venue_key",
    "party_size",
    "preferred_times",
    "fallback_times",
    "drop_time_et",
    "days_in_advance",
    "schedule_dates",
}


def _validate_drop_fields(params: dict) -> dict:
    """Validate/coerce a partial set of drop fields; returns only present keys."""
    if not isinstance(params, dict):
        raise ValidationError("Drop fields must be a JSON object.")
    unknown = set(params) - _DROP_ALLOWED_FIELDS
    if unknown:
        raise ValidationError(f"Unknown field(s): {', '.join(sorted(unknown))}.")

    out: dict = {}
    if "provider" in params:
        out["provider"] = _validate_provider(params["provider"])
    if "venue_id" in params:
        out["venue_id"] = _coerce_int(params["venue_id"], "venue_id", lo=1)
    if "venue_key" in params:
        vk = str(params["venue_key"]).strip()
        if not VENUE_KEY_RE.match(vk):
            raise ValidationError("venue_key may contain only letters, digits, _ and -.")
        out["venue_key"] = vk
    if "party_size" in params:
        out["party_size"] = _coerce_int(params["party_size"], "party_size", lo=1, hi=20)
    if "preferred_times" in params:
        out["preferred_times"] = _validate_times(params["preferred_times"], "preferred_times")
    if "fallback_times" in params:
        out["fallback_times"] = _validate_times(params["fallback_times"], "fallback_times")
    if "drop_time_et" in params:
        s = str(params["drop_time_et"]).strip()
        if not TIME_RE.match(s):
            raise ValidationError("drop_time_et must be a 24-hour HH:MM time.")
        out["drop_time_et"] = _quoted_time(s)
    if "days_in_advance" in params:
        out["days_in_advance"] = _coerce_int(
            params["days_in_advance"], "days_in_advance", lo=1, hi=365
        )
    if "schedule_dates" in params:
        sd = str(params["schedule_dates"]).strip().lower()
        if sd not in SCHEDULE_KINDS:
            raise ValidationError(
                f"schedule_dates must be one of: {', '.join(SCHEDULE_KINDS)}."
            )
        out["schedule_dates"] = sd
    return out


def add_drop(slug: str, params: dict, path=SCHEDULED_DROPS) -> dict:
    """Create a scheduled drop. Raises ConflictError if it already exists."""
    slug = _validate_slug(slug)
    config = load_drops(path)
    drops = config.setdefault("drops", {})
    if slug in drops:
        raise ConflictError(f"'{slug}' already has a scheduled drop. Edit or remove it.")

    fields = _validate_drop_fields(params)
    provider = fields.get("provider", "resy")
    # A drop books at fire time, so it must use a provider whose booking works.
    _check_provider_constraints(provider, auto_book=True)

    if "drop_time_et" not in fields:
        raise ValidationError("drop_time_et is required.")
    if "days_in_advance" not in fields:
        raise ValidationError("days_in_advance is required.")
    if provider == "resy" and "venue_id" not in fields:
        raise ValidationError("venue_id is required for a Resy drop.")

    # Build in the file's conventional key order for readable diffs.
    entry: dict = {}
    if provider != "resy":
        entry["provider"] = provider
    if "venue_id" in fields:
        entry["venue_id"] = fields["venue_id"]
    if "venue_key" in fields:
        entry["venue_key"] = fields["venue_key"]
    entry["drop_time_et"] = fields["drop_time_et"]
    entry["days_in_advance"] = fields["days_in_advance"]
    entry["party_size"] = fields.get("party_size", 2)
    entry["preferred_times"] = fields.get("preferred_times", [])
    entry["fallback_times"] = fields.get("fallback_times", [])
    entry["schedule_dates"] = fields.get("schedule_dates", "daily")

    drops[slug] = entry
    save_drops(config, path)
    return entry


def update_drop(slug: str, changes: dict, path=SCHEDULED_DROPS) -> dict:
    """Patch an existing scheduled drop with the provided fields."""
    slug = _validate_slug(slug)
    config = load_drops(path)
    drops = config.get("drops", {}) or {}
    if slug not in drops:
        raise NotFoundError(f"'{slug}' has no scheduled drop.")

    fields = _validate_drop_fields(changes)
    if not fields:
        raise ValidationError("No valid fields to update.")

    entry = drops[slug] or {}
    provider = fields.get("provider") or entry.get("provider") or "resy"
    _check_provider_constraints(provider, auto_book=True)

    entry.update(fields)
    drops[slug] = entry
    save_drops(config, path)
    return entry


def remove_drop(slug: str, path=SCHEDULED_DROPS) -> None:
    slug = _validate_slug(slug)
    config = load_drops(path)
    drops = config.get("drops", {}) or {}
    if slug not in drops:
        raise NotFoundError(f"'{slug}' has no scheduled drop.")
    del drops[slug]
    save_drops(config, path)
