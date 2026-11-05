// Sirtfi Surfer page behavior.
// Talks to the server's /api/pull_metadata script:
//   GET              -> what's stored locally (and whether a pull is running)
//   GET ?progress=1  -> live progress of a running pull
//   POST             -> download a fresh copy; answers when finished

const statusEl = document.getElementById("metadata-status");
const detailEl = document.getElementById("metadata-detail");
const pullBtn = document.getElementById("pull-metadata");
const progressEl = document.getElementById("pull-progress");
const barEl = document.getElementById("pull-progress-bar");
const progressTextEl = document.getElementById("pull-progress-text");

const RUNNING = ["connecting", "downloading", "verifying", "indexing"];
const mb = (n) => (n / 1e6).toFixed(1);
// Friendly size: KB below 1 MB, MB above.
const size = (n) => (n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${mb(n)} MB`);
let pollTimer = null;

// ------------------------------------------------------------ status panel

function showStatus(s) {
  statusEl.classList.remove("error");
  if (s.empty) {
    statusEl.textContent = "Empty — no metadata pulled yet";
    detailEl.textContent = "";
  } else {
    const when = new Date(s.pulled_at).toLocaleString();
    statusEl.textContent = `Last pulled ${when}`;
    const parts = [];
    if (s.source) parts.push(s.source);
    if (s.entity_count) parts.push(`${s.entity_count.toLocaleString()} entities`);
    if (s.bytes) parts.push(size(s.bytes));
    if (s.file_bytes) parts.push(`${size(s.file_bytes)} compressed on disk`);
    detailEl.textContent = parts.join(" · ");
  }
}

// Show a failed pull, plus which copy (if any) is still in place.
function showError(message, s) {
  statusEl.classList.add("error");
  statusEl.textContent = "Pull failed: " + message;
  if (s && s.pulled_at) {
    detailEl.textContent = `Still using the copy pulled ${new Date(s.pulled_at).toLocaleString()}`;
  } else {
    detailEl.textContent = "No local metadata yet.";
  }
}

// ------------------------------------------------------------ progress bar

function showProgress(p) {
  progressEl.hidden = false;
  barEl.classList.remove("indeterminate");

  if (p.phase === "connecting") {
    barEl.classList.add("indeterminate");
    progressTextEl.textContent = "Connecting to InCommon…";
  } else if (p.phase === "downloading" && p.total) {
    // Server told us the size: real percentage.
    const pct = Math.min(100, (100 * p.received) / p.total);
    barEl.style.width = pct.toFixed(1) + "%";
    progressTextEl.textContent =
      `Downloading… ${pct.toFixed(0)}%  (${size(p.received)} of ${size(p.total)})`;
  } else if (p.phase === "downloading") {
    // No size given: animated bar plus a running total.
    barEl.classList.add("indeterminate");
    progressTextEl.textContent = `Downloading… ${size(p.received)} so far`;
  } else if (p.phase === "verifying") {
    barEl.style.width = "100%";
    progressTextEl.textContent = "Downloaded. Checking the metadata…";
  } else if (p.phase === "indexing") {
    barEl.style.width = "100%";
    progressTextEl.textContent = "Building the search index…";
  }
}

function hideProgress() {
  progressEl.hidden = true;
  barEl.style.width = "0%";
  barEl.classList.remove("indeterminate");
}

// Ask for progress every half second until the pull finishes.
function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    try {
      const p = await (await fetch("/api/pull_metadata?progress=1")).json();
      if (RUNNING.includes(p.phase)) {
        showProgress(p);
      }
    } catch (err) {
      /* a missed poll is fine; try again next tick */
    }
  }, 500);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function setBusy(busy) {
  pullBtn.disabled = busy;
  pullBtn.textContent = busy ? "Pulling…" : "Pull Metadata";
}

// ------------------------------------------------------------ actions

// On page load: show what's stored. If a pull is already running (say, the
// page was reloaded mid-pull), show its progress until it finishes.
async function loadStatus() {
  try {
    const s = await (await fetch("/api/pull_metadata")).json();
    showStatus(s);
    if (s.running) {
      setBusy(true);
      startPolling();
      waitForRunningPull();
    }
  } catch (err) {
    statusEl.textContent = "Can't reach the server — is sirtfi_surfer.py running?";
  }
}

// Follow a pull started elsewhere until its progress says it's over.
async function waitForRunningPull() {
  while (true) {
    await new Promise((r) => setTimeout(r, 1000));
    const p = await (await fetch("/api/pull_metadata?progress=1")).json();
    if (!RUNNING.includes(p.phase)) break;
  }
  stopPolling();
  hideProgress();
  setBusy(false);
  const s = await (await fetch("/api/pull_metadata")).json();
  showStatus(s);
}

// Button click: ask the server to download a fresh copy.
pullBtn.addEventListener("click", async () => {
  setBusy(true);
  statusEl.classList.remove("error");
  showProgress({ phase: "connecting" });
  startPolling();
  try {
    const res = await fetch("/api/pull_metadata", { method: "POST" });
    const data = await res.json();
    if (data.ok) {
      showStatus(data);
    } else {
      showError(data.error, data);
    }
  } catch (err) {
    showError("Lost contact with the server.");
  } finally {
    stopPolling();
    hideProgress();
    setBusy(false);
  }
});

loadStatus();
