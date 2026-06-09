import { useState } from 'react'
import type { Status, Watch } from '../types'
import { setWatcherPaused, testNotify } from '../api'
import { Screws } from './Screws'
import { WatchForm } from './WatchForm'

type Toast = (msg: string, kind: 'ok' | 'err') => void

interface Props {
  // 'new', a Watch to edit, or null when the form is closed.
  editing: 'new' | Watch | null
  setEditing: (v: 'new' | Watch | null) => void
  status: Status | null
  onMutate: () => void
  pushToast: Toast
}

export function ControlDeck({ editing, setEditing, status, onMutate, pushToast }: Props) {
  const [notifyBusy, setNotifyBusy] = useState(false)
  const [pauseBusy, setPauseBusy] = useState(false)
  const paused = status?.paused ?? false

  async function fireTestNotify() {
    setNotifyBusy(true)
    try {
      await testNotify()
      pushToast('Test notification dispatched.', 'ok')
    } catch (e) {
      pushToast(String((e as Error).message), 'err')
    } finally {
      setNotifyBusy(false)
    }
  }

  async function toggleGlobalPause() {
    setPauseBusy(true)
    try {
      await setWatcherPaused(!paused)
      pushToast(paused ? 'Watcher resumed.' : 'Watcher paused (soft-idle).', 'ok')
      onMutate()
    } catch (e) {
      pushToast(String((e as Error).message), 'err')
    } finally {
      setPauseBusy(false)
    }
  }

  return (
    <section className="panel control" aria-label="Control deck">
      <div className="panel-tab">CONTROL DECK · OPERATIONS</div>
      <div className="control-bar">
        <button
          className="btn btn-primary"
          onClick={() => setEditing('new')}
          disabled={editing !== null}
        >
          + NEW WATCH
        </button>
        <button className="btn" onClick={fireTestNotify} disabled={notifyBusy}>
          TEST NOTIFY
        </button>
        <button
          className={paused ? 'btn btn-primary' : 'btn btn-danger'}
          onClick={toggleGlobalPause}
          disabled={pauseBusy}
        >
          {paused ? 'RESUME WATCHER' : 'PAUSE WATCHER'}
        </button>
        <span className="control-note spacer">
          {paused ? 'PAUSED · SOFT-IDLE' : 'RESY · LAN CONTROL'}
        </span>
      </div>

      {editing !== null && (
        <WatchForm
          target={editing}
          onClose={() => setEditing(null)}
          onSaved={onMutate}
          pushToast={pushToast}
        />
      )}
      <Screws />
    </section>
  )
}
