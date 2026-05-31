/* ResSniper Control Center — front-end logic
   Polls /api/state and /api/logs, renders the console, runs live clocks. */

const $ = (sel) => document.querySelector(sel);
const STATE_INTERVAL = 5000;   // refresh data
const LOG_INTERVAL   = 4000;   // refresh telemetry
let logChannel = "out";
let lastState = null;

/* ----------------------------------------------------------- formatting */
function fmtAgo(ts) {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}

function fmtUptime(sec) {
  if (sec == null) return "--:--";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${String(h).padStart(2, "0")}h`;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function fmtCountdown(targetTs) {
  const s = Math.floor(targetTs - Date.now() / 1000);
  if (s <= 0) return { txt: "00:00:00", soon: true };
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const txt = d > 0
    ? `${d}d ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
    : `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return { txt, soon: s < 1800 };
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
const nice = (slug) => esc(String(slug || "").replace(/-/g, " "));

/* ------------------------------------------------------------ clock (ET) */
function tickClock() {
  const now = new Date();
  const t = now.toLocaleTimeString("en-US", {
    hour12: false, timeZone: "America/New_York",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  $("#clock").textContent = t;
}

/* --------------------------------------------------------------- render */
function setIndicator(el, on, valText, kind) {
  const led = el.querySelector(".led");
  led.className = "led " + (on ? `led-${kind || "green"} pulse` : "led-red");
  el.querySelector(".ind-val").textContent = valText;
}

function renderStatus(s) {
  setIndicator($("#indWatcher"), s.watcher_running,
    s.watcher_running ? `PID ${s.watcher_pid}` : "OFFLINE",
    s.watcher_running ? "green" : "red");

  $("#gWatches").textContent  = s.watch_count;
  $("#gArmed").textContent    = s.cron_armed;
  $("#gBookings").textContent = s.booking_count;
  $("#gUptime").textContent   = fmtUptime(s.watcher_uptime_sec);
  $("#gLastPoll").textContent = s.last_poll ? fmtAgo(s.last_poll) : "NONE";

  // datalink indicator updated by the fetch wrapper
}

function renderWatches(watches) {
  const rail = $("#watchArray");
  if (!watches.length) { rail.innerHTML = `<p class="empty">NO ACTIVE WATCHES CONFIGURED</p>`; return; }
  rail.innerHTML = watches.map((w) => {
    let mode = "mode-manual", modeTxt = "MANUAL", led = "led-amber";
    if (w.paused) { mode = "mode-paused"; modeTxt = "PAUSED"; led = "led-off"; }
    else if (w.auto_book) { mode = "mode-armed"; modeTxt = "ARMED"; led = "led-red"; }

    const recent = w.last_poll && (Date.now() / 1000 - w.last_poll) < 180;
    const pollLed = w.paused ? "led-off" : (recent ? "led-green pulse" : "led-amber");

    let times;
    if (w.accept_any_time) {
      times = `<span class="strip-times"><em>ACCEPT</em> ANY TIME</span>`;
    } else {
      const pref = (w.preferred_times || []).join("  ") || "—";
      const fb = (w.fallback_times || []).length
        ? `<br><em>FALLBACK</em> ${esc(w.fallback_times.join("  "))}` : "";
      times = `<span class="strip-times"><em>PREF</em> ${esc(pref)}${fb}</span>`;
    }

    const hot = (w.hot_hours || []).length
      ? `<span class="hot-tag">HOT ${w.hot_poll_interval_sec || w.poll_interval_sec}s</span>` : "";

    const venue = w.venue_key || w.venue_id || "—";

    return `
      <div class="strip">
        <div class="strip-head">
          <span class="strip-name">${nice(w.slug)}</span>
          <span class="strip-mode ${mode}">${modeTxt}</span>
        </div>
        <div class="strip-prov">${esc(w.provider.toUpperCase())} · ${esc(venue)}</div>
        <div class="strip-readout">
          <div class="ro"><b>${w.party_size}</b><span>PARTY</span></div>
          <div class="ro"><b>${w.poll_interval_sec}s</b><span>POLL</span></div>
          <div class="ro"><b>${w.min_hours_out ?? "—"}h</b><span>MIN OUT</span></div>
          <div class="ro"><b>${w.max_days_out ?? "—"}d</b><span>MAX OUT</span></div>
        </div>
        ${times}
        <div class="strip-foot">
          <span class="led ${pollLed}"></span>
          <span>${w.paused ? "HALTED" : "LAST " + fmtAgo(w.last_poll)}</span>
          ${hot}
        </div>
      </div>`;
  }).join("");
}

function renderScheduled(drops) {
  const list = $("#dropList");
  if (!drops.length) { list.innerHTML = `<p class="empty">NO DROPS SEQUENCED</p>`; return; }
  list.innerHTML = drops.map((d) => {
    const cd = d.next_drop_ts ? fmtCountdown(d.next_drop_ts) : { txt: "--:--", soon: false };
    const armLed = d.armed ? "led-green" : "led-amber";
    return `
      <div class="seq-row${cd.soon ? " seq-soon" : ""}" data-ts="${d.next_drop_ts || ""}">
        <span class="led ${armLed}"></span>
        <div class="seq-info">
          <b>${nice(d.slug)}</b>
          <p>${esc(d.drop_time_et || "?")} ET · ${esc(d.schedule_dates)} · +${d.days_in_advance}d → ${esc(d.target_date || "?")} · party ${d.party_size}${d.armed ? "" : " · ⚠ NOT IN CRON"}</p>
        </div>
        <div class="seq-count">
          <span class="seg">${cd.txt}</span>
          <small>TO DROP</small>
        </div>
      </div>`;
  }).join("");
}

function renderBookings(bookings) {
  const feed = $("#bookingList");
  if (!bookings.length) { feed.innerHTML = `<p class="empty">NO CONFIRMATIONS ON RECORD</p>`; return; }
  feed.innerHTML = bookings.map((b) => {
    const dt = b.ts ? new Date(b.ts * 1000) : null;
    const stamp = dt ? dt.toLocaleString("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
    return `
      <div class="ticket">
        <div class="t-top"><span>RESSNIPER · ${esc((b.provider || "resy").toUpperCase())}</span><span>${esc(b.source || "")}</span></div>
        <div class="t-venue">${nice(b.slug)}</div>
        <div class="t-detail">DATE ${esc(b.day)} · PARTY ${b.party_size ?? "?"} · ${esc(b.match || "")}</div>
        <div class="t-id">RES ID · ${esc(b.reservation_id ?? "PENDING")}</div>
        <div class="t-stamp">${esc(stamp)}</div>
      </div>`;
  }).join("");
}

/* ------------------------------------------------------ live countdowns */
function tickCountdowns() {
  document.querySelectorAll(".seq-row[data-ts]").forEach((row) => {
    const ts = parseFloat(row.dataset.ts);
    if (!ts) return;
    const cd = fmtCountdown(ts);
    const seg = row.querySelector(".seg");
    if (seg) seg.textContent = cd.txt;
    row.classList.toggle("seq-soon", cd.soon);
  });
}

/* --------------------------------------------------------------- fetch */
function setLink(ok) {
  setIndicator($("#indLink"), ok, ok ? "ONLINE" : "LOST", ok ? "green" : "red");
}

async function pollState() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    lastState = data;
    renderStatus(data.status);
    renderWatches(data.watches);
    renderScheduled(data.scheduled);
    renderBookings(data.bookings);
    setLink(true);
    $("#footRefresh").textContent = "SYNC " + new Date().toLocaleTimeString("en-US", { hour12: false });
  } catch (e) {
    setLink(false);
  }
}

async function pollLogs() {
  try {
    const r = await fetch(`/api/logs?channel=${logChannel}&lines=300`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    const pre = $("#logText");
    const screen = $("#crtScreen");
    const atBottom = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 60;

    if (!data.exists) {
      pre.innerHTML = `┃ no log file at ${esc(data.path)}\n┃ (watcher has not written ${logChannel === "err" ? "STDERR" : "STDOUT"} yet)`;
    } else if (!data.lines.length) {
      pre.innerHTML = `┃ ${esc(data.path)} is empty`;
    } else {
      const cls = logChannel === "err" ? ' class="err"' : "";
      pre.innerHTML = data.lines.map((l) => `<span${cls}>${esc(l)}</span>`).join("\n");
    }
    $("#feedMeta").textContent = `${esc(data.path)} · ${data.lines.length} ln`;

    if ($("#autoScroll").checked && (atBottom || pre.dataset.first !== "done")) {
      screen.scrollTop = screen.scrollHeight;
      pre.dataset.first = "done";
    }
  } catch (e) {
    $("#feedMeta").textContent = "feed error";
  }
}

/* ------------------------------------------------------------- controls */
document.querySelectorAll(".rocker").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".rocker").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    logChannel = btn.dataset.channel;
    $("#logText").dataset.first = "";   // re-pin to bottom on channel switch
    pollLogs();
  });
});

/* ------------------------------------------------------------- boot seq */
function boot() {
  $("#powerLamp"); // present
  const steps = ["INITIALIZING SUBSYSTEMS…", "MOUNTING TELEMETRY BUS…", "LINKING WATCHER DAEMON…", "ONLINE"];
  let i = 0;
  const iv = setInterval(() => {
    i++;
    if (i < steps.length) $("#bootStatus").textContent = steps[i];
    else { clearInterval(iv); document.body.classList.remove("booting"); }
  }, 480);
}

/* --------------------------------------------------------------- start */
tickClock();
setInterval(tickClock, 1000);
setInterval(tickCountdowns, 1000);
pollState();
pollLogs();
setInterval(pollState, STATE_INTERVAL);
setInterval(pollLogs, LOG_INTERVAL);
boot();
