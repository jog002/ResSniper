import type { ScheduledDrop } from '../types'
import { fmtCountdown, nice } from '../format'
import { Screws } from './Screws'

function Row({ d }: { d: ScheduledDrop }) {
  const cd = d.next_drop_ts
    ? fmtCountdown(d.next_drop_ts)
    : { txt: '--:--', soon: false }
  const armLed = d.armed ? 'led-green' : 'led-amber'

  return (
    <div className={`seq-row${cd.soon ? ' seq-soon' : ''}`}>
      <span className={`led ${armLed}`} />
      <div className="seq-info">
        <b>{nice(d.slug)}</b>
        <p>
          {d.drop_time_et || '?'} ET · {d.schedule_dates} · +{d.days_in_advance}d
          → {d.target_date || '?'} · party {d.party_size}
          {d.armed ? '' : ' · ⚠ NOT IN CRON'}
        </p>
      </div>
      <div className="seq-count">
        <span className="seg">{cd.txt}</span>
        <small>TO DROP</small>
      </div>
    </div>
  )
}

export function DropSequencer({ drops }: { drops: ScheduledDrop[] }) {
  return (
    <section className="panel sequencer" aria-label="Drop sequencer">
      <div className="panel-tab">DROP SEQUENCER · TIMED ACQUISITION</div>
      <div className="seq-list">
        {drops.length === 0 ? (
          <p className="empty">NO DROPS SEQUENCED</p>
        ) : (
          drops.map((d) => <Row key={d.slug} d={d} />)
        )}
      </div>
      <Screws />
    </section>
  )
}
