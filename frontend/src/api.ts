import type { LogChannel, LogsResponse, StateResponse, Watch } from './types'

export async function fetchState(): Promise<StateResponse> {
  const r = await fetch('/api/state', { cache: 'no-store' })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}

export async function fetchLogs(
  channel: LogChannel,
  lines = 300,
): Promise<LogsResponse> {
  const r = await fetch(`/api/logs?channel=${channel}&lines=${lines}`, {
    cache: 'no-store',
  })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}

// ── mutations ────────────────────────────────────────────────────────────────
// The backend returns {ok: false, error: "..."} with a non-2xx status on
// failure; surface that message so the console can show what went wrong.

async function send<T = Record<string, unknown>>(
  url: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let data: Record<string, unknown> = {}
  try {
    data = await r.json()
  } catch {
    // empty/non-JSON body
  }
  if (!r.ok || data.ok === false) {
    throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${r.status}`)
  }
  return data as T
}

export type WatchParams = Record<string, unknown>

export function addWatch(slug: string, params: WatchParams): Promise<{ watch: Watch }> {
  return send<{ watch: Watch }>('/api/watches', 'POST', { slug, ...params })
}

export function updateWatch(slug: string, changes: WatchParams): Promise<{ watch: Watch }> {
  return send<{ watch: Watch }>(`/api/watches/${encodeURIComponent(slug)}`, 'PATCH', changes)
}

export function removeWatch(slug: string): Promise<void> {
  return send(`/api/watches/${encodeURIComponent(slug)}`, 'DELETE').then(() => undefined)
}

export function testNotify(): Promise<void> {
  return send('/api/notify/test', 'POST').then(() => undefined)
}

export interface ResyLookup {
  venue_id: string | null
  candidates: string[]
  slug: string | null
  source: string
}

export function lookupResy(url: string): Promise<ResyLookup> {
  return send<ResyLookup>('/api/lookup/resy', 'POST', { url })
}

// Global soft-idle toggle for the whole watcher (top-level paused flag).
export function setWatcherPaused(paused: boolean): Promise<{ paused: boolean }> {
  return send<{ paused: boolean }>('/api/watcher/pause', 'POST', { paused })
}

// Rewrite managed crontab lines from scheduled-drops.yaml (arm/sync drops).
export function reconcileCron(): Promise<{ armed: string[] }> {
  return send<{ armed: string[] }>('/api/cron/reconcile', 'POST')
}

// Scheduled-drop CRUD. The backend re-arms the crontab after each change, so
// the response carries the resulting `armed` slug list.
export type DropParams = Record<string, unknown>

export function addDrop(slug: string, params: DropParams): Promise<{ armed: string[] }> {
  return send<{ armed: string[] }>('/api/drops', 'POST', { slug, ...params })
}

export function updateDrop(slug: string, changes: DropParams): Promise<{ armed: string[] }> {
  return send<{ armed: string[] }>(`/api/drops/${encodeURIComponent(slug)}`, 'PATCH', changes)
}

export function removeDrop(slug: string): Promise<void> {
  return send(`/api/drops/${encodeURIComponent(slug)}`, 'DELETE').then(() => undefined)
}
