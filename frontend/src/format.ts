// Display formatters ported 1:1 from the original dashboard/app.js.

export function fmtAgo(ts: number | null): string {
  if (!ts) return '—'
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts))
  if (s < 60) return s + 's ago'
  if (s < 3600) return Math.floor(s / 60) + 'm ago'
  if (s < 86400) return Math.floor(s / 3600) + 'h ago'
  return Math.floor(s / 86400) + 'd ago'
}

export function fmtUptime(sec: number | null): string {
  if (sec == null) return '--:--'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${String(h).padStart(2, '0')}h`
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export interface Countdown {
  txt: string
  soon: boolean
}

export function fmtCountdown(targetTs: number): Countdown {
  const s = Math.floor(targetTs - Date.now() / 1000)
  if (s <= 0) return { txt: '00:00:00', soon: true }
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const txt =
    d > 0
      ? `${d}d ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
      : `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return { txt, soon: s < 1800 }
}

// slug → human label ("4-charles-prime-rib" → "4 charles prime rib").
// React handles HTML-escaping, so no manual esc() is needed.
export const nice = (slug: string | null | undefined): string =>
  String(slug || '').replace(/-/g, ' ')
