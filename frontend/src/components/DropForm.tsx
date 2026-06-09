import { useState } from 'react'
import type { ScheduledDrop } from '../types'
import { addDrop, lookupResy, updateDrop, type DropParams } from '../api'

type Toast = (msg: string, kind: 'ok' | 'err') => void

interface Props {
  // 'new' for a fresh drop, or the existing ScheduledDrop to edit.
  target: 'new' | ScheduledDrop
  onClose: () => void
  onSaved: () => void
  pushToast: Toast
}

interface FormState {
  slug: string
  venue_id: string
  drop_time_et: string
  days_in_advance: string
  party_size: string
  preferred_times: string
  fallback_times: string
  schedule_dates: 'daily' | 'weekdays'
}

function initial(target: 'new' | ScheduledDrop): FormState {
  if (target === 'new') {
    return {
      slug: '',
      venue_id: '',
      drop_time_et: '09:00',
      days_in_advance: '30',
      party_size: '2',
      preferred_times: '',
      fallback_times: '',
      schedule_dates: 'daily',
    }
  }
  return {
    slug: target.slug,
    venue_id: target.venue_id != null ? String(target.venue_id) : '',
    drop_time_et: target.drop_time_et ?? '09:00',
    days_in_advance: String(target.days_in_advance ?? 30),
    party_size: String(target.party_size ?? 2),
    preferred_times: (target.preferred_times || []).join(', '),
    fallback_times: (target.fallback_times || []).join(', '),
    schedule_dates: target.schedule_dates === 'weekdays' ? 'weekdays' : 'daily',
  }
}

function splitTimes(s: string): string[] {
  return s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

export function DropForm({ target, onClose, onSaved, pushToast }: Props) {
  const isNew = target === 'new'
  const editingSlug = target === 'new' ? '' : target.slug
  const [f, setF] = useState<FormState>(() => initial(target))
  const [lookupUrl, setLookupUrl] = useState('')
  const [candidates, setCandidates] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  function set<K extends keyof FormState>(key: K, val: FormState[K]) {
    setF((prev) => ({ ...prev, [key]: val }))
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

  function buildParams(): DropParams {
    const p: DropParams = {
      drop_time_et: f.drop_time_et.trim(),
      days_in_advance: Number(f.days_in_advance),
      party_size: Number(f.party_size),
      schedule_dates: f.schedule_dates,
      preferred_times: splitTimes(f.preferred_times),
      fallback_times: splitTimes(f.fallback_times),
    }
    if (isNew) {
      p.provider = 'resy'
      p.venue_id = Number(f.venue_id)
    } else if (f.venue_id !== '') {
      p.venue_id = Number(f.venue_id)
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
    if (splitTimes(f.preferred_times).length === 0) {
      pushToast('A drop needs at least one preferred time.', 'err')
      return
    }
    setBusy(true)
    try {
      const params = buildParams()
      if (isNew) {
        const { armed } = await addDrop(f.slug.trim(), params)
        pushToast(`Drop "${f.slug.trim()}" sequenced — ${armed.length} armed.`, 'ok')
      } else {
        const { armed } = await updateDrop(editingSlug, params)
        pushToast(`Drop "${editingSlug}" updated — ${armed.length} armed.`, 'ok')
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
        {isNew ? 'NEW DROP · RESY' : `EDIT DROP · ${editingSlug}`}
      </div>

      <div className="form-grid">
        {isNew && (
          <div className="field">
            <label>SLUG</label>
            <input
              value={f.slug}
              onChange={(e) => set('slug', e.target.value)}
              placeholder="carbone"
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
            placeholder="6194"
          />
        </div>
        <div className="field">
          <label>DROP TIME (ET, HH:MM)</label>
          <input
            value={f.drop_time_et}
            onChange={(e) => set('drop_time_et', e.target.value)}
            placeholder="09:00"
          />
        </div>
        <div className="field">
          <label>DAYS IN ADVANCE</label>
          <input
            value={f.days_in_advance}
            onChange={(e) => set('days_in_advance', e.target.value)}
            inputMode="numeric"
            placeholder="30"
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
          <label>SCHEDULE</label>
          <select
            value={f.schedule_dates}
            onChange={(e) => set('schedule_dates', e.target.value as FormState['schedule_dates'])}
          >
            <option value="daily">DAILY</option>
            <option value="weekdays">WEEKDAYS</option>
          </select>
        </div>
      </div>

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
            placeholder="18:30, 20:15"
          />
        </div>
      </div>

      <div className="lookup-row">
        <div className="field" style={{ flex: 1 }}>
          <label>RESY URL → VENUE ID LOOKUP</label>
          <input
            value={lookupUrl}
            onChange={(e) => setLookupUrl(e.target.value)}
            placeholder="https://resy.com/cities/ny/carbone"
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
          {isNew ? 'SEQUENCE DROP' : 'SAVE CHANGES'}
        </button>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          CANCEL
        </button>
      </div>
    </form>
  )
}
