import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchLogs,
  fetchState,
  removeWatch,
  updateWatch,
} from './api'
import type { LogChannel, LogsResponse, StateResponse, Watch } from './types'
import { Boot } from './components/Boot'
import { Nameplate } from './components/Nameplate'
import { Gauges } from './components/Gauges'
import { Feed } from './components/Feed'
import { WatchArray } from './components/WatchArray'
import { ControlDeck } from './components/ControlDeck'
import { DropSequencer } from './components/DropSequencer'
import { BookingLog } from './components/BookingLog'

const STATE_INTERVAL = 5000
const LOG_INTERVAL = 4000

interface Toast {
  msg: string
  kind: 'ok' | 'err'
}

export default function App() {
  const [state, setState] = useState<StateResponse | null>(null)
  const [logs, setLogs] = useState<LogsResponse | null>(null)
  const [channel, setChannel] = useState<LogChannel>('out')
  const [autoScroll, setAutoScroll] = useState(true)
  const [linkOk, setLinkOk] = useState(false)
  const [logError, setLogError] = useState(false)
  const [sync, setSync] = useState('—')
  const [, setTick] = useState(0)

  const [editing, setEditing] = useState<'new' | Watch | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [busySlug, setBusySlug] = useState<string | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)

  const pushToast = useCallback((msg: string, kind: 'ok' | 'err') => {
    setToast({ msg, kind })
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 4000)
  }, [])

  // Immediate, out-of-band state pull after a mutation so the array reflects
  // the change without waiting for the 5s poll.
  const refresh = useCallback(async () => {
    try {
      const data = await fetchState()
      setState(data)
      setLinkOk(true)
    } catch {
      setLinkOk(false)
    }
  }, [])

  // 1 Hz re-render so the ET clock and drop countdowns advance.
  useEffect(() => {
    const iv = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(iv)
  }, [])

  // Poll /api/state.
  useEffect(() => {
    let active = true
    async function poll() {
      try {
        const data = await fetchState()
        if (!active) return
        setState(data)
        setLinkOk(true)
        setSync('SYNC ' + new Date().toLocaleTimeString('en-US', { hour12: false }))
      } catch {
        if (active) setLinkOk(false)
      }
    }
    poll()
    const iv = setInterval(poll, STATE_INTERVAL)
    return () => {
      active = false
      clearInterval(iv)
    }
  }, [])

  // Poll /api/logs for the selected channel.
  useEffect(() => {
    let active = true
    async function poll() {
      try {
        const data = await fetchLogs(channel)
        if (!active) return
        setLogs(data)
        setLogError(false)
      } catch {
        if (active) setLogError(true)
      }
    }
    poll()
    const iv = setInterval(poll, LOG_INTERVAL)
    return () => {
      active = false
      clearInterval(iv)
    }
  }, [channel])

  async function runAction(slug: string, fn: () => Promise<unknown>, okMsg: string) {
    setBusySlug(slug)
    try {
      await fn()
      pushToast(okMsg, 'ok')
      await refresh()
    } catch (e) {
      pushToast(String((e as Error).message), 'err')
    } finally {
      setBusySlug(null)
    }
  }

  const actions = {
    busySlug,
    onArm: (slug: string, next: boolean) =>
      runAction(slug, () => updateWatch(slug, { auto_book: next }), `${slug} ${next ? 'ARMED' : 'DISARMED'}.`),
    onPause: (slug: string, next: boolean) =>
      runAction(slug, () => updateWatch(slug, { paused: next }), `${slug} ${next ? 'HALTED' : 'RESUMED'}.`),
    onRemove: (slug: string) => {
      if (!window.confirm(`Remove watch "${slug}"? This cannot be undone.`)) return
      runAction(slug, () => removeWatch(slug), `${slug} removed from array.`)
    },
    onEdit: (w: Watch) => {
      setEditing(w)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    },
  }

  return (
    <>
      <Boot />
      <div className="console">
        <Nameplate status={state?.status ?? null} linkOk={linkOk} />
        <ControlDeck
          editing={editing}
          setEditing={setEditing}
          status={state?.status ?? null}
          onMutate={refresh}
          pushToast={pushToast}
        />
        <Gauges status={state?.status ?? null} />
        <Feed
          channel={channel}
          onChannel={setChannel}
          logs={logs}
          error={logError}
          autoScroll={autoScroll}
          onAutoScroll={setAutoScroll}
        />
        <WatchArray watches={state?.watches ?? []} actions={actions} />
        <DropSequencer
          drops={state?.scheduled ?? []}
          onMutate={refresh}
          pushToast={pushToast}
        />
        <BookingLog bookings={state?.bookings ?? []} />
        <footer className="console-foot">
          <span>RESSNIPER CONTROL CENTER</span>
          <span className="dot">●</span>
          <span>{sync}</span>
          <span className="dot">●</span>
          <span>LAN-ONLY · OPERATOR CONTROL</span>
        </footer>
      </div>
      {toast && <div className={`toast toast-${toast.kind}`}>{toast.msg}</div>}
    </>
  )
}
