// Shapes returned by dashboard.py's read-only JSON API.
// `provider` is kept generic (not a literal union) so additional providers
// such as SevenRooms slot in without a frontend type change.

export interface Status {
  watcher_running: boolean
  watcher_pid: number | null
  watcher_uptime_sec: number | null
  paused: boolean
  last_poll: number | null
  watch_count: number
  scheduled_count: number
  booking_count: number
  cron_armed: number
}

export interface Watch {
  slug: string
  provider: string
  venue_id: number | null
  venue_key: string | null
  auto_book: boolean
  notify: boolean
  paused: boolean
  party_size: number
  accept_any_time: boolean
  preferred_times: string[]
  fallback_times: string[]
  min_hours_out: number | null
  max_days_out: number | null
  mode: string
  days_of_week: string[]
  min_days_out: number | null
  target_date: string | null
  expired: boolean
  poll_interval_sec: number
  hot_hours: number[]
  hot_poll_interval_sec: number | null
  last_poll: number | null
}

export interface ScheduledDrop {
  slug: string
  provider: string
  venue_id: number | null
  venue_key: string | null
  drop_time_et: string | null
  days_in_advance: number
  party_size: number
  preferred_times: string[]
  fallback_times: string[]
  schedule_dates: string
  next_drop_ts: number | null
  next_drop_iso: string | null
  target_date: string | null
  armed: boolean
}

export interface Booking {
  ts: number | null
  slug: string
  day: string
  party_size: number | null
  match: string | null
  provider: string
  source: string
  reservation_id: string | null
}

export interface StateResponse {
  now: number
  status: Status
  watches: Watch[]
  scheduled: ScheduledDrop[]
  bookings: Booking[]
}

export type LogChannel = 'out' | 'err'

export interface LogsResponse {
  channel: LogChannel
  exists: boolean
  path: string
  lines: string[]
}
