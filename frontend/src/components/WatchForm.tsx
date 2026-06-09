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

interface FormState {
  slug: string
  venue_id: string
  party_size: string
  poll_interval_sec: string
  auto_book: boolean
  accept_any_time: boolean
  preferred_times: string
  fallback_times: string
  min_hours_out: string
  max_days_out: string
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
      min_hours_out: '',
      max_days_out: '',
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
    min_hours_out: target.min_hours_out != null ? String(target.min_hours_out) : '',
    max_days_out: target.max_days_out != null ? String(target.max_days_out) : '',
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

  async function runLookup() {
    if (!lookupUrl.trim()) return
    setBusy(true)
    try {
      const res = await lookupResy(lookupUrl.trim())
      if (res.venue_id) {
        set('venue_id', res.venue_id)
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
    }
    if (isNew) {
      p.provider = 'resy'
      p.venue_id = Number(f.venue_id)
    } else if (f.venue_id !== '') {
      p.venue_id = Number(f.venue_id)
    }
    p.preferred_times = splitTimes(f.preferred_times)
    p.fallback_times = splitTimes(f.fallback_times)
    if (f.min_hours_out !== '') p.min_hours_out = Number(f.min_hours_out)
    if (f.max_days_out !== '') p.max_days_out = Number(f.max_days_out)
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
          <label>MIN HOURS OUT</label>
          <input
            value={f.min_hours_out}
            onChange={(e) => set('min_hours_out', e.target.value)}
            inputMode="numeric"
            placeholder="—"
          />
        </div>
        <div className="field">
          <label>MAX DAYS OUT</label>
          <input
            value={f.max_days_out}
            onChange={(e) => set('max_days_out', e.target.value)}
            inputMode="numeric"
            placeholder="—"
          />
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
