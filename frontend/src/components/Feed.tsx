import { Fragment, useEffect, useRef } from 'react'
import type { LogChannel, LogsResponse } from '../types'
import { Screws } from './Screws'

export function Feed({
  channel,
  onChannel,
  logs,
  error,
  autoScroll,
  onAutoScroll,
}: {
  channel: LogChannel
  onChannel: (c: LogChannel) => void
  logs: LogsResponse | null
  error: boolean
  autoScroll: boolean
  onAutoScroll: (v: boolean) => void
}) {
  const screenRef = useRef<HTMLDivElement>(null)
  const atBottomRef = useRef(true)
  const lastChannelRef = useRef<LogChannel | null>(null)

  function onScroll() {
    const el = screenRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  }

  // Re-pin to the bottom on new lines (if the user is already at the bottom)
  // and always on a channel switch.
  useEffect(() => {
    const el = screenRef.current
    if (!el) return
    const channelChanged = lastChannelRef.current !== channel
    lastChannelRef.current = channel
    if (autoScroll && (atBottomRef.current || channelChanged)) {
      el.scrollTop = el.scrollHeight
      atBottomRef.current = true
    }
  }, [logs, channel, autoScroll])

  let body: React.ReactNode
  if (error || !logs) {
    body = '┃ awaiting telemetry…'
  } else if (!logs.exists) {
    body = `┃ no log file at ${logs.path}\n┃ (watcher has not written ${
      channel === 'err' ? 'STDERR' : 'STDOUT'
    } yet)`
  } else if (!logs.lines.length) {
    body = `┃ ${logs.path} is empty`
  } else {
    const cls = channel === 'err' ? 'err' : undefined
    body = logs.lines.map((l, i) => (
      <Fragment key={i}>
        {i > 0 && '\n'}
        <span className={cls}>{l}</span>
      </Fragment>
    ))
  }

  const meta = error
    ? 'feed error'
    : logs
      ? `${logs.path} · ${logs.lines.length} ln`
      : '—'

  return (
    <section className="panel feed" aria-label="Watcher live feed">
      <div className="panel-tab">LIVE FEED · TELEMETRY</div>
      <div className="crt">
        <div className="crt-screen" ref={screenRef} onScroll={onScroll}>
          <pre id="logText">{body}</pre>
        </div>
        <div className="crt-overlay" />
        <div className="crt-glow" />
      </div>
      <div className="feed-controls">
        <div className="toggle-bank">
          <button
            className={`rocker${channel === 'out' ? ' active' : ''}`}
            onClick={() => onChannel('out')}
          >
            STDOUT
          </button>
          <button
            className={`rocker${channel === 'err' ? ' active' : ''}`}
            onClick={() => onChannel('err')}
          >
            STDERR
          </button>
        </div>
        <label className="toggle-switch">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => onAutoScroll(e.target.checked)}
          />
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
          <span className="switch-cap">AUTO-SCROLL</span>
        </label>
        <div className="feed-meta">
          <span className="led led-green pulse" />
          <span>{meta}</span>
        </div>
      </div>
      <Screws />
    </section>
  )
}
