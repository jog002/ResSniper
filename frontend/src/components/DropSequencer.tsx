import { useState } from 'react'
import type { ScheduledDrop } from '../types'
import { fmtCountdown, nice } from '../format'
import { reconcileCron, removeDrop } from '../api'
import { DropForm } from './DropForm'
import { Screws } from './Screws'

type Toast = (msg: string, kind: 'ok' | 'err') => void

interface RowProps {
  d: ScheduledDrop
  onEdit: (d: ScheduledDrop) => void
  onRemove: (slug: string) => void
  busy: boolean
}

function Row({ d, onEdit, onRemove, busy }: RowProps) {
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
      <div className="seq-actions">
        <button className="btn btn-sm" onClick={() => onEdit(d)} disabled={busy}>
          EDIT
        </button>
        <button
          className="btn btn-sm btn-danger"
          onClick={() => onRemove(d.slug)}
          disabled={busy}
        >
          DEL
        </button>
      </div>
    </div>
  )
}

interface Props {
  drops: ScheduledDrop[]
  onMutate: () => void
  pushToast: Toast
}

export function DropSequencer({ drops, onMutate, pushToast }: Props) {
  const [syncing, setSyncing] = useState(false)
  const [editing, setEditing] = useState<'new' | ScheduledDrop | null>(null)
  const [busySlug, setBusySlug] = useState<string | null>(null)

  async function syncCron() {
    setSyncing(true)
    try {
      const { armed } = await reconcileCron()
      pushToast(`Cron synced — ${armed.length} drop(s) armed.`, 'ok')
      onMutate()
    } catch (e) {
      pushToast(String((e as Error).message), 'err')
    } finally {
      setSyncing(false)
    }
  }

  async function remove(slug: string) {
    if (!window.confirm(`Remove drop "${slug}"? This unschedules its cron job.`)) return
    setBusySlug(slug)
    try {
      await removeDrop(slug)
      pushToast(`Drop "${slug}" unsequenced.`, 'ok')
      onMutate()
    } catch (e) {
      pushToast(String((e as Error).message), 'err')
    } finally {
      setBusySlug(null)
    }
  }

  return (
    <section className="panel sequencer" aria-label="Drop sequencer">
      <div className="panel-tab">DROP SEQUENCER · TIMED ACQUISITION</div>
      <div className="control-bar">
        <button
          className="btn btn-primary"
          onClick={() => setEditing('new')}
          disabled={editing !== null}
        >
          + NEW DROP
        </button>
        <button className="btn btn-sm" onClick={syncCron} disabled={syncing}>
          SYNC CRON
        </button>
        <span className="control-note spacer">ARM SEQUENCED DROPS</span>
      </div>

      {editing !== null && (
        <DropForm
          target={editing}
          onClose={() => setEditing(null)}
          onSaved={onMutate}
          pushToast={pushToast}
        />
      )}

      <div className="seq-list">
        {drops.length === 0 ? (
          <p className="empty">NO DROPS SEQUENCED</p>
        ) : (
          drops.map((d) => (
            <Row
              key={d.slug}
              d={d}
              onEdit={setEditing}
              onRemove={remove}
              busy={busySlug === d.slug}
            />
          ))
        )}
      </div>
      <Screws />
    </section>
  )
}
