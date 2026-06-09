import type { Watch } from '../types'
import { fmtAgo, nice } from '../format'
import { Screws } from './Screws'

export interface WatchActions {
  onArm: (slug: string, next: boolean) => void
  onPause: (slug: string, next: boolean) => void
  onRemove: (slug: string) => void
  onEdit: (w: Watch) => void
  busySlug: string | null
}

function Times({ w }: { w: Watch }) {
  if (w.accept_any_time) {
    return (
      <span className="strip-times">
        <em>ACCEPT</em> ANY TIME
      </span>
    )
  }
  const pref = (w.preferred_times || []).join('  ') || '—'
  return (
    <span className="strip-times">
      <em>PREF</em> {pref}
      {(w.fallback_times || []).length > 0 && (
        <>
          <br />
          <em>FALLBACK</em> {w.fallback_times.join('  ')}
        </>
      )}
    </span>
  )
}

// The two right-hand readout cells depend on the watch's date-selection mode.
function WindowReadout({ w }: { w: Watch }) {
  if (w.mode === 'date') {
    return (
      <div className="ro ro-wide">
        <b>{w.target_date || '—'}</b>
        <span>TARGET DATE</span>
      </div>
    )
  }
  if (w.mode === 'days_of_week') {
    const days = (w.days_of_week || []).map((d) => d.toUpperCase()).join(' ') || '—'
    return (
      <>
        <div className="ro ro-wide">
          <b>{days}</b>
          <span>WEEKDAYS</span>
        </div>
        <div className="ro">
          <b>{w.min_days_out ?? 0}–{w.max_days_out ?? '—'}d</b>
          <span>OUT</span>
        </div>
      </>
    )
  }
  return (
    <>
      <div className="ro">
        <b>{w.min_hours_out ?? '—'}h</b>
        <span>MIN OUT</span>
      </div>
      <div className="ro">
        <b>{w.max_days_out ?? '—'}d</b>
        <span>MAX OUT</span>
      </div>
    </>
  )
}

function Strip({ w, actions }: { w: Watch; actions: WatchActions }) {
  let mode = 'mode-manual'
  let modeTxt = 'MANUAL'
  if (w.expired) {
    mode = 'mode-paused'
    modeTxt = 'EXPIRED'
  } else if (w.paused) {
    mode = 'mode-paused'
    modeTxt = 'PAUSED'
  } else if (w.auto_book) {
    mode = 'mode-armed'
    modeTxt = 'ARMED'
  }

  const idle = w.paused || w.expired
  const recent = !!w.last_poll && Date.now() / 1000 - w.last_poll < 180
  const pollLed = idle ? 'led-off' : recent ? 'led-green pulse' : 'led-amber'
  const venue = w.venue_key || w.venue_id || '—'
  const busy = actions.busySlug === w.slug
  const modeTag =
    w.mode === 'days_of_week' ? 'DOW' : w.mode === 'date' ? 'DATE' : 'WINDOW'

  return (
    <div className={`strip${w.expired ? ' strip-expired' : ''}`}>
      <div className="strip-head">
        <span className="strip-name">{nice(w.slug)}</span>
        <span className={`strip-mode ${mode}`}>{modeTxt}</span>
      </div>
      <div className="strip-prov">
        {w.provider.toUpperCase()} · {venue} · <em>{modeTag}</em>
      </div>
      <div className="strip-readout">
        <div className="ro">
          <b>{w.party_size}</b>
          <span>PARTY</span>
        </div>
        <div className="ro">
          <b>{w.poll_interval_sec}s</b>
          <span>POLL</span>
        </div>
        <WindowReadout w={w} />
      </div>
      <Times w={w} />
      <div className="strip-foot">
        <span className={`led ${pollLed}`} />
        <span>{w.paused ? 'HALTED' : 'LAST ' + fmtAgo(w.last_poll)}</span>
        {(w.hot_hours || []).length > 0 && (
          <span className="hot-tag">
            HOT {w.hot_poll_interval_sec || w.poll_interval_sec}s
          </span>
        )}
      </div>
      <div className="strip-actions">
        {w.provider === 'resy' && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => actions.onArm(w.slug, !w.auto_book)}
          >
            {w.auto_book ? 'DISARM' : 'ARM'}
          </button>
        )}
        <button
          className="btn btn-sm"
          disabled={busy}
          onClick={() => actions.onPause(w.slug, !w.paused)}
        >
          {w.paused ? 'RESUME' : 'HALT'}
        </button>
        {w.provider === 'resy' && (
          <button className="btn btn-sm" disabled={busy} onClick={() => actions.onEdit(w)}>
            EDIT
          </button>
        )}
        <button
          className="btn btn-sm btn-danger"
          disabled={busy}
          onClick={() => actions.onRemove(w.slug)}
        >
          REMOVE
        </button>
      </div>
    </div>
  )
}

export function WatchArray({
  watches,
  actions,
}: {
  watches: Watch[]
  actions: WatchActions
}) {
  return (
    <section className="panel array" aria-label="Watch array">
      <div className="panel-tab">WATCH ARRAY · CANCELLATION MONITOR</div>
      <div className="strip-rail">
        {watches.length === 0 ? (
          <p className="empty">NO ACTIVE WATCHES CONFIGURED</p>
        ) : (
          watches.map((w) => <Strip key={w.slug} w={w} actions={actions} />)
        )}
      </div>
      <Screws />
    </section>
  )
}
