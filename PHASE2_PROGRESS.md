# ResSniper — Phase 2 Progress Report

**Date:** 2026-06-03
**Scope:** Turn the static read-only console into an interactive control surface (Resy only; SevenRooms deferred).

---

## Summary

The console is now interactive. It still boots, but now greets the operator with a
flickering `HELLO, OPERATOR` and drops you into a control surface rather than a
read-only monitor. The late-80s mission-control aesthetic is preserved — the new
controls reuse the existing metal / amber / phosphor-green palette and panel styling.

Verification: `tsc -b` clean, `vite build` clean (bundle served by Flask), and every
endpoint exercised with the UI's exact payloads (add 201, arm/halt/edit 200,
lookup-error 502, remove 200). The React UI was **not** rendered in a real browser
(no headless browser available here), so visual/layout behavior is unverified — worth
a quick look on a phone and a desktop.

---

## What shipped

### Control deck (top of console, under the nameplate)
- `+ NEW WATCH` — opens the add form (Resy only).
- `TEST NOTIFY` — fires a real macOS notification.

### Add / Edit watch form
- Fields: slug, venue_id, party size, poll interval, min-hours-out, max-days-out,
  preferred & fallback times, auto-book + accept-any-time toggles.
- **Integrated Resy lookup**: paste a resy.com URL → `LOOKUP` fills `venue_id` and
  offers other candidates as clickable chips. (No live Resy traffic was generated in
  testing — only the error path was exercised, respecting ban sensitivity.)
- Client guards: slug/venue_id required on add; arming requires times or
  accept-any-time. The server remains the real validator; its error messages surface
  as toasts.

### Per-watch actions (each strip in the Watch Array)
- `ARM` / `DISARM`, `HALT` / `RESUME`, `EDIT`, `REMOVE` (with confirm).
- `ARM` and `EDIT` are gated to `provider === 'resy'`, so future SevenRooms watches
  won't be mis-edited through the Resy form.

### Feedback + mobile
- Console-styled toast banner for success/error.
- New grid area collapses into the single-column mobile layout.
- Larger touch targets; 16px inputs to avoid iOS zoom-on-focus.

---

## Change / update list (this session)

### Frontend
| File | Change |
| --- | --- |
| `frontend/src/api.ts` | Added mutation helpers: `addWatch`, `updateWatch`, `removeWatch`, `testNotify`, `lookupResy`. Generic `send()` wrapper extracts the server's `{ok:false,error}` message. |
| `frontend/src/components/ControlDeck.tsx` | **New.** Control panel: NEW WATCH + TEST NOTIFY buttons; hosts the watch form when open. |
| `frontend/src/components/WatchForm.tsx` | **New.** Add/edit form (doubles for both) with integrated Resy venue lookup and client-side guards. |
| `frontend/src/components/WatchArray.tsx` | Added per-strip action row (arm/disarm, halt/resume, edit, remove); arm/edit gated to Resy; per-slug busy state. |
| `frontend/src/App.tsx` | Wiring: `editing` + `toast` + `busySlug` state, `refresh()` after each mutation, action handlers, mounts `ControlDeck`, renders toast. Footer now reads `OPERATOR CONTROL`. |
| `frontend/src/components/Boot.tsx` | Boot sequence ends on `SYSTEMS NOMINAL` then a flickering `HELLO, OPERATOR` greeting before revealing the console. |
| `frontend/src/console.css` | New `ctrl` grid area (desktop + mobile); button styles (`.btn`, `.btn-primary`, `.btn-danger`, `.btn-sm`); form/input styles; lookup + candidate chips; `.strip-actions`; toast banner; `.boot-hello`; mobile touch refinements. |
| `dashboard/dist/` | Rebuilt production bundle (served by Flask). |

### Config / ops
| File | Change |
| --- | --- |
| `watch-rules.yaml.bak` | Comment-preserving backup created and used to restore the live file after endpoint testing (sha `f6dac06…`). |

> Phase 1 backend (created in the prior session and verified this session):
> `lib/config_ops.py`, `lib/lookups.py`, write endpoints in `dashboard.py`,
> `manage.py` refactor, `.gitignore` updates.

---

## Known caveats

1. **The running watcher won't see GUI changes until restarted.** `watcher.py` reads
   `watch-rules.yaml` once at startup, so arm/pause/add via the UI updates the config
   but not the live process. The restart hook is **Phase 3 (Tier-2)**.
2. **GUI edits still strip YAML comments** (the `yaml.dump` behavior from Phase 1).
   `watch-rules.yaml.bak` protects the original, but any real add/remove through the
   deployed UI reformats the file. Switching `save_rules` to `ruamel.yaml` (round-trip)
   is the clean fix — also a Phase 3 candidate.

---

## Phase 3 (parked)

- Watcher restart-on-change (via `launchctl kickstart`).
- Async job runner for SevenRooms lookup (+ the `found_slug` bug at
  `lookup_venue_sevenrooms.py:93`).
- Cron reconciliation for arming scheduled drops.
- `ruamel.yaml` round-trip writes to preserve comments.
- Surface SevenRooms in the UI once its booking path is operational.
