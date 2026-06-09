"""Venue lookup helpers.

Resy stopped server-rendering its venue pages (the site is now a client-side
Angular app), so scraping the HTML for a venue_id no longer works. Instead we
resolve the venue through Resy's public API (`GET /3/venue?url_slug=&location=`),
the same anonymous endpoint the poller uses. SevenRooms lookups require a
headless browser and are deferred — see lookup_venue_sevenrooms.py.
"""

from urllib.parse import urlparse

import requests

from lib.resy_client import API_BASE, PUBLIC_API_KEY

_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
)


class LookupError(Exception):
    """Network or parsing failure. Message is safe to show the user."""


def _parse_resy_url(url: str):
    """Pull (location, slug) out of a Resy venue URL or a 'location/slug' path.

    Handles both the current and legacy URL shapes:
      https://resy.com/cities/new-york-ny/venues/noreetuh?date=...  -> (new-york-ny, noreetuh)
      https://resy.com/cities/ny/don-angie                          -> (ny, don-angie)
      new-york-ny/venues/noreetuh                                   -> (new-york-ny, noreetuh)
    Returns (None, None) if it can't find both parts.
    """
    s = url.strip()
    path = urlparse(s).path if s.startswith("http") else s
    parts = [p for p in path.split("/") if p]
    if parts and parts[0] == "cities":
        parts = parts[1:]
    # [location, 'venues', slug]  (current)  or  [location, slug]  (legacy)
    if len(parts) >= 3 and parts[1] == "venues":
        return parts[0], parts[2]
    if len(parts) >= 2:
        return parts[0], parts[1]
    return None, None


def _headers():
    return {
        "Authorization": f'ResyAPI api_key="{PUBLIC_API_KEY}"',
        "Origin": "https://resy.com",
        "Referer": "https://resy.com/",
        "User-Agent": _UA,
        "Accept": "application/json, text/plain, */*",
    }


def resy_venue_id(url: str) -> dict:
    """Resolve a Resy venue_id from a restaurant page URL via the public API.

    Returns {"venue_id": str|None, "candidates": list[str], "source": str}.
    Raises LookupError on bad input or a network failure.
    """
    if not url or not isinstance(url, str):
        raise LookupError("A Resy restaurant URL (or location/slug path) is required.")

    location, slug = _parse_resy_url(url)
    if not location or not slug:
        raise LookupError(
            "Couldn't read a venue from that URL. Use the full Resy address, e.g. "
            "https://resy.com/cities/new-york-ny/venues/noreetuh"
        )

    try:
        resp = requests.get(
            f"{API_BASE}/3/venue",
            params={"url_slug": slug, "location": location},
            headers=_headers(),
            timeout=12,
        )
    except requests.RequestException as e:
        raise LookupError(f"Could not reach Resy: {e}")

    if resp.status_code == 404:
        raise LookupError(
            f"Resy has no venue '{slug}' in '{location}'. "
            "Double-check the URL (the slug or city may have changed)."
        )
    if not resp.ok:
        raise LookupError(f"Resy lookup failed (HTTP {resp.status_code}).")

    try:
        venue_id = resp.json().get("id", {}).get("resy")
    except ValueError:
        raise LookupError("Resy returned an unexpected (non-JSON) response.")

    if not venue_id:
        return {"venue_id": None, "candidates": [], "slug": slug, "source": url}

    vid = str(venue_id)
    return {"venue_id": vid, "candidates": [vid], "slug": slug, "source": url}
