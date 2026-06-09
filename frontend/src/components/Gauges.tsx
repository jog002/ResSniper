import type { Status } from '../types'
import { fmtAgo, fmtUptime } from '../format'
import { Screws } from './Screws'

export function Gauges({ status }: { status: Status | null }) {
  return (
    <section className="panel gauges" aria-label="System status">
      <div className="panel-tab">SYS · STATUS</div>
      <div className="gauge-grid">
        <div className="gauge">
          <span className="seg seg-lg">{status?.watch_count ?? 0}</span>
          <span className="gauge-cap">ACTIVE WATCHES</span>
        </div>
        <div className="gauge">
          <span className="seg seg-lg">{status?.cron_armed ?? 0}</span>
          <span className="gauge-cap">DROPS ARMED</span>
        </div>
        <div className="gauge">
          <span className="seg seg-lg">{status?.booking_count ?? 0}</span>
          <span className="gauge-cap">CONFIRMED</span>
        </div>
        <div className="gauge">
          <span className="seg seg-md">
            {fmtUptime(status?.watcher_uptime_sec ?? null)}
          </span>
          <span className="gauge-cap">WATCHER UPTIME</span>
        </div>
        <div className="gauge wide">
          <span className="seg seg-md">
            {status?.last_poll ? fmtAgo(status.last_poll) : 'NONE'}
          </span>
          <span className="gauge-cap">LAST POLL</span>
        </div>
      </div>
      <Screws />
    </section>
  )
}
