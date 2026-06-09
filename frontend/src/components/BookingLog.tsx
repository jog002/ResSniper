import type { Booking } from '../types'
import { nice } from '../format'
import { Screws } from './Screws'

function stampOf(ts: number | null): string {
  if (!ts) return '—'
  return new Date(ts * 1000).toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function Ticket({ b }: { b: Booking }) {
  return (
    <div className="ticket">
      <div className="t-top">
        <span>RESSNIPER · {(b.provider || 'resy').toUpperCase()}</span>
        <span>{b.source || ''}</span>
      </div>
      <div className="t-venue">{nice(b.slug)}</div>
      <div className="t-detail">
        DATE {b.day} · PARTY {b.party_size ?? '?'} · {b.match || ''}
      </div>
      <div className="t-id">RES ID · {b.reservation_id ?? 'PENDING'}</div>
      <div className="t-stamp">{stampOf(b.ts)}</div>
    </div>
  )
}

export function BookingLog({ bookings }: { bookings: Booking[] }) {
  return (
    <section className="panel bookings" aria-label="Confirmed bookings">
      <div className="panel-tab">CONFIRMATION LOG · SECURED</div>
      <div className="ticket-feed">
        {bookings.length === 0 ? (
          <p className="empty">NO CONFIRMATIONS ON RECORD</p>
        ) : (
          bookings.map((b, i) => <Ticket key={b.reservation_id ?? i} b={b} />)
        )}
      </div>
      <Screws />
    </section>
  )
}
