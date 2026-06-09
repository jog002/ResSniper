import type { Status } from '../types'
import { Screws } from './Screws'

function Indicator({
  label,
  on,
  value,
}: {
  label: string
  on: boolean
  value: string
}) {
  const led = on ? 'led led-green pulse' : 'led led-red'
  return (
    <div className="indicator">
      <span className={led} />
      <span className="ind-label">{label}</span>
      <span className="ind-val">{value}</span>
    </div>
  )
}

function etClock(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour12: false,
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function Nameplate({
  status,
  linkOk,
}: {
  status: Status | null
  linkOk: boolean
}) {
  const running = !!status?.watcher_running
  return (
    <header className="nameplate panel">
      <div className="brand">
        <div className="logo-lamp" id="powerLamp" />
        <div className="brand-text">
          <h1>
            Res<span>Sniper</span>
          </h1>
          <p className="model">MODEL RS-90 · RESERVATION ACQUISITION CONSOLE</p>
        </div>
      </div>

      <div className="master-readouts">
        <div className="meter">
          <span className="meter-label">SYSTEM TIME · ET</span>
          <span className="seg seg-md">{etClock()}</span>
        </div>
        <div className="status-stack">
          <Indicator
            label="WATCHER"
            on={running}
            value={running ? `PID ${status?.watcher_pid}` : 'OFFLINE'}
          />
          <Indicator
            label="DATALINK"
            on={linkOk}
            value={linkOk ? 'ONLINE' : 'LOST'}
          />
        </div>
      </div>
      <Screws />
    </header>
  )
}
