import { useState } from 'react'
import type { Watch } from '../types'
import { addWatch, lookupResy, updateWatch, type WatchParams } from '../api'

type Toast = (msg: string, kind: 'ok' | 'err') => void

interface Props {
  // 'new' for a fresh watch, or the existing Watch to edit.
  target: 'new' | Watch
  onClose: () => void
  onSaved: () => void
  pushToast: Toast
}

type Mode = 'window' | 'days_of_week' | 'date'

const DOW: { key: string; label: string }[] = [
  { key: 'mon', label: 'MON' },
  { key: 'tue', label: 'TUE' },
  { key: 'wed', label: 'WED' },
  { key: 'thu', label: 'THU' },
  { key: 'fri', label: 'FRI' },
  { key: 'sat', label: 'SAT' },
  { key: 'sun', label: 'SUN' },
]

interface FormState {
  slug: string
  venue_id: string
  party_size: string
  poll_interval_sec: string
  auto_book: boolean
  accept_any_time: boolean
  preferred_times: string
  fallback_times: string
  mode: Mode
  min_hours_out: string
  max_days_out: string
  days_of_week: string[]
  min_days_out: string
  target_date: string
}

function initial(target: 'new' | Watch): FormState {
  if (target === 'new') {
    return {
      slug: '',
      venue_id: '',
      party_size: '2',
      poll_interval_sec: '60',
      auto_book: false,
      accept_any_time: false,
      preferred_times: '',
      fallback_times: '',
      mode: 'window',
      min_hours_out: '',
      max_days_out: '',
      days_of_week: [],
      min_days_out: '',
      target_date: '',
    }
  }
  return {
    slug: target.slug,
    venue_id: target.venue_id != null ? String(target.venue_id) : '',
    party_size: String(target.party_size ?? 2),
    poll_interval_sec: String(target.poll_interval_sec ?? 60),
    auto_book: !!target.auto_book,
    accept_any_time: !!target.accept_any_time,
    preferred_times: (target.preferred_times || []).join(', '),
    fallback_times: (target.fallback_times || []).join(', '),
    mode: (target.mode as Mode) || 'window',
    min_hours_out: target.min_hours_out != null ? String(target.min_hours_out) : '',
    max_days_out: target.max_days_out != null ? String(target.max_days_out) : '',
    days_of_week: target.days_of_week || [],
    min_days_out: target.min_days_out != null ? String(target.min_days_out) : '',
    target_date: target.target_date || '',
  }
}

function splitTimes(s: string): string[] {
  return s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

export function WatchForm({ target, onClose, onSaved, pushToast }: Props) {
  const isNew = target === 'new'
  const editingSlug = target === 'new' ? '' : target.slug
  const [f, setF] = useState<FormState>(() => initial(target))
  const [lookupUrl, setLookupUrl] = useState('')
  const [candidates, setCandidates] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  function set<K extends keyof FormState>(key: K, val: FormState[K]) {
    setF((prev) => ({ ...prev, [key]: val }))
  }

  function toggleDow(key: string) {
    setF((prev) => ({
      ...prev,
      days_of_week: prev.days_of_week.includes(key)
        ? prev.days_of_week.filter((d) => d !== key)
        : [...prev.days_of_week, key],
    }))
  }

  async function runLookup() {
    if (!lookupUrl.trim()) return
    setBusy(true)
    try {
      const res = await lookupResy(lookupUrl.trim())
      if (res.venue_id) {
        set('venue_id', res.venue_id)
        // Seed the slug from the venue's URL slug, but never overwrite one the
        // operator already typed.
        if (isNew && res.slug && !f.slug.trim()) set('slug', res.slug)
        setCandidates(res.candidates.filter((c) => c !== res.venue_id))
        pushToast(`Found venue_id ${res.venue_id}`, 'ok')
      } else {
        pushToast('No venue_id found on that page.', 'err')
      }
    } catch (e) {
      pushToast(String((e as Error).message), 'err')
    } finally {
      setBusy(false)
    }
  }

  function buildParams(): WatchParams {
    const p: WatchParams = {
      party_size: Number(f.party_size),
      poll_interval_sec: Number(f.poll_interval_sec),
      auto_book: f.auto_book,
      accept_any_time: f.accept_any_time,
      mode: f.mode,
    }
    if (isNew) {
      p.provider = 'resy'
      p.venue_id = Number(f.venue_id)
    } else if (f.venue_id !== '') {
      p.venue_id = Number(f.venue_id)
    }
    p.preferred_times = splitTimes(f.preferred_times)
    p.fallback_times = splitTimes(f.fallback_times)
    // Only send the horizon fields the chosen mode actually uses.
    if (f.mode === 'window') {
      if (f.min_hours_out !== '') p.min_hours_out = Number(f.min_hours_out)
      if (f.max_days_out !== '') p.max_days_out = Number(f.max_days_out)
    } else if (f.mode === 'days_of_week') {
      p.days_of_week = f.days_of_week
      if (f.min_days_out !== '') p.min_days_out = Number(f.min_days_out)
      if (f.max_days_out !== '') p.max_days_out = Number(f.max_days_out)
    } else if (f.mode === 'date') {
      p.target_date = f.target_date.trim()
    }
    return p
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (isNew && !f.slug.trim()) {
      pushToast('A slug is required.', 'err')
      return
    }
    if (isNew && !f.venue_id.trim()) {
      pushToast('A venue_id is required (use LOOKUP or enter it).', 'err')
      return
    }
    if (f.auto_book && !f.accept_any_time && splitTimes(f.preferred_times).length === 0) {
      pushToast('Arming needs preferred times or "accept any time".', 'err')
      return
    }
    if (f.mode === 'days_of_week' && f.days_of_week.length === 0) {
      pushToast('Pick at least one weekday for day-of-week mode.', 'err')
      return
    }
    if (f.mode === 'date' && !f.target_date.trim()) {
      pushToast('Specific-date mode needs a target date.', 'err')
      return
    }
    setBusy(true)
    try {
      const params = buildParams()
      if (isNew) {
        await addWatch(f.slug.trim(), params)
        pushToast(`Watch "${f.slug.trim()}" armed into the array.`, 'ok')
      } else {
        await updateWatch(editingSlug, params)
        pushToast(`Watch "${editingSlug}" updated.`, 'ok')
      }
      onSaved()
      onClose()
    } catch (err) {
      pushToast(String((err as Error).message), 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="watch-form" onSubmit={submit}>
      <div className="form-title">
        {isNew ? 'NEW WATCH · RESY' : `EDIT · ${editingSlug}`}
      </div>

      <div className="form-grid">
        {isNew && (
          <div className="field">
            <label>SLUG</label>
            <input
              value={f.slug}
              onChange={(e) => set('slug', e.target.value)}
              placeholder="don-angie"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>
        )}
        <div className="field">
          <label>VENUE ID</label>
          <input
            value={f.venue_id}
            onChange={(e) => set('venue_id', e.target.value)}
            inputMode="numeric"
            placeholder="5286"
          />
        </div>
        <div className="field">
          <label>PARTY SIZE</label>
          <input
            value={f.party_size}
            onChange={(e) => set('party_size', e.target.value)}
            inputMode="numeric"
          />
        </div>
        <div className="field">
          <label>POLL INTERVAL (S)</label>
          <input
            value={f.poll_interval_sec}
            onChange={(e) => set('poll_interval_sec', e.target.value)}
            inputMode="numeric"
          />
        </div>
        <div className="field">
          <label>MODE</label>
          <select value={f.mode} onChange={(e) => set('mode', e.target.value as Mode)}>
            <option value="window">ROLLING WINDOW</option>
            <option value="days_of_week">DAYS OF WEEK</option>
            <option value="date">SPECIFIC DATE</option>
          </select>
        </div>
      </div>

      {f.mode === 'window' && (
        <div className="form-grid">
          <div className="field">
            <label>MIN HOURS OUT</label>
            <input
              value={f.min_hours_out}
              onChange={(e) => set('min_hours_out', e.target.value)}
              inputMode="numeric"
              placeholder="24"
            />
          </div>
          <div className="field">
            <label>MAX DAYS OUT</label>
            <input
              value={f.max_days_out}
              onChange={(e) => set('max_days_out', e.target.value)}
              inputMode="numeric"
              placeholder="30"
            />
          </div>
        </div>
      )}

      {f.mode === 'days_of_week' && (
        <div className="form-grid">
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>WEEKDAYS</label>
            <div className="dow-row">
              {DOW.map((d) => (
                <button
                  type="button"
                  key={d.key}
                  className={`dow${f.days_of_week.includes(d.key) ? ' on' : ''}`}
                  onClick={() => toggleDow(d.key)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>MIN DAYS OUT</label>
            <input
              value={f.min_days_out}
              onChange={(e) => set('min_days_out', e.target.value)}
              inputMode="numeric"
              placeholder="0"
            />
          </div>
          <div className="field">
            <label>MAX DAYS OUT</label>
            <input
              value={f.max_days_out}
              onChange={(e) => set('max_days_out', e.target.value)}
              inputMode="numeric"
              placeholder="21"
            />
          </div>
        </div>
      )}

      {f.mode === 'date' && (
        <div className="form-grid">
          <div className="field">
            <label>TARGET DATE</label>
            <input
              type="date"
              value={f.target_date}
              onChange={(e) => set('target_date', e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label>PREFERRED TIMES (HH:MM, comma-separated)</label>
          <input
            value={f.preferred_times}
            onChange={(e) => set('preferred_times', e.target.value)}
            placeholder="19:00, 19:30, 20:00"
          />
        </div>
        <div className="field">
          <label>FALLBACK TIMES</label>
          <input
            value={f.fallback_times}
            onChange={(e) => set('fallback_times', e.target.value)}
            placeholder="20:15, 20:30"
          />
        </div>
      </div>

      <div className="form-row">
        <label className="check">
          <input
            type="checkbox"
            checked={f.auto_book}
            onChange={(e) => set('auto_book', e.target.checked)}
          />
          AUTO-BOOK (ARM)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={f.accept_any_time}
            onChange={(e) => set('accept_any_time', e.target.checked)}
          />
          ACCEPT ANY TIME
        </label>
      </div>

      <div className="lookup-row">
        <div className="field" style={{ flex: 1 }}>
          <label>RESY URL → VENUE ID LOOKUP</label>
          <input
            value={lookupUrl}
            onChange={(e) => setLookupUrl(e.target.value)}
            placeholder="https://resy.com/cities/ny/don-angie"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>
        <button type="button" className="btn" onClick={runLookup} disabled={busy}>
          LOOKUP
        </button>
      </div>
      {candidates.length > 0 && (
        <div className="candidates">
          OTHER CANDIDATES:{' '}
          {candidates.map((c) => (
            <button
              key={c}
              type="button"
              className="cand"
              onClick={() => set('venue_id', c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      <div className="form-row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {isNew ? 'ARM WATCH' : 'SAVE CHANGES'}
        </button>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          CANCEL
        </button>
      </div>
    </form>
  )
}
