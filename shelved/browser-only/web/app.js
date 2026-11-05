// Sirtfi Surfer: status panel, Pull Metadata button, progress bar.
//
// Everything happens in the browser: Pull Metadata downloads the InCommon
// aggregate directly (js/metadata.js), builds the search index, and saves it
// in this browser's storage (js/store.js). No Python or server is needed;
// the page works when opened by double-clicking index.html, and also when
// served by sirtfi_surfer.py.

const statusEl = document.getElementById("metadata-status");
const detailEl = document.getElementById("metadata-detail");
const pullBtn = document.getElementById("pull-metadata");
const progressEl = document.getElementById("pull-progress");
const barEl = document.getElementById("pull-progress-bar");
const progressTextEl = document.getElementById("pull-progress-text");

const mb = (n) => (n / 1e6).toFixed(1);
// Friendly size: KB below 1 MB, MB above.
const size = (n) => (n < 1e6 ? `${Math.round(n / 1e3)} KB` : `${mb(n)} MB`);

let current = null; // the status of the index currently loaded

// Where to pull from. A ?source=<https URL> on the page address overrides it
// (handy for testing against a different aggregate).
function sourceUrl() {
  try {
    const s = new URLSearchParams(location.search).get("source");
    if (s && /^https?:\/\//i.test(s)) return s;
  } catch (e) { /* ignore */ }
  return SS.SOURCE_URL;
}

// ------------------------------------------------------------ status panel

let saving = false;

function storageNote() {
  if (saving) return "saving in this browser…";
  return SS.persistent
    ? "saved in this browser"
    : "not saved — this browser won't keep data for this page; pull again next time";
}

function showStatus(s) {
  statusEl.classList.remove("error");
  if (!s) {
    statusEl.textContent = "Empty — click Pull Metadata to download it";
    detailEl.textContent = "";
    return;
  }
  statusEl.textContent = `Last pulled ${new Date(s.pulled_at).toLocaleString()}`;
  const parts = [];
  if (s.source) parts.push(s.source);
  if (s.entity_count) parts.push(`${s.entity_count.toLocaleString()} entities`);
  if (s.bytes) parts.push(size(s.bytes));
  parts.push(storageNote());
  detailEl.textContent = parts.join(" · ");
}

// Show a failed pull, plus which copy (if any) is still in place.
function showError(message) {
  statusEl.classList.add("error");
  statusEl.textContent = "Pull failed: " + message;
  detailEl.textContent = current
    ? `Still using the copy pulled ${new Date(current.pulled_at).toLocaleString()}`
    : "No local metadata yet.";
}

// ------------------------------------------------------------ progress bar

function showProgress(p) {
  progressEl.hidden = false;
  barEl.classList.remove("indeterminate");

  if (p.phase === "connecting") {
    barEl.classList.add("indeterminate");
    progressTextEl.textContent = "Connecting to InCommon…";
  } else if (p.phase === "downloading") {
    const count = `${p.entities.toLocaleString()} entities`;
    if (p.estimate) {
      // The real size is only known at the end, so this is an estimate.
      const pct = Math.min(99, (100 * p.received) / p.estimate);
      barEl.style.width = pct.toFixed(1) + "%";
      progressTextEl.textContent =
        `Downloading and indexing… ${pct.toFixed(0)}%  (${size(p.received)} of ≈${size(p.estimate)} · ${count})`;
    } else {
      barEl.classList.add("indeterminate");
      progressTextEl.textContent = `Downloading and indexing… ${size(p.received)} · ${count}`;
    }
  } else if (p.phase === "saving") {
    barEl.style.width = "100%";
    progressTextEl.textContent = "Saving the index in this browser…";
  }
  // (Saving now happens in the background after the pull; see below.)
}

function hideProgress() {
  progressEl.hidden = true;
  barEl.style.width = "0%";
  barEl.classList.remove("indeterminate");
}

function setBusy(busy) {
  pullBtn.disabled = busy;
  pullBtn.textContent = busy ? "Pulling…" : "Pull Metadata";
}

// ------------------------------------------------------------ actions

// On page load: load the saved index (searches wait for this via SS.ready).
// loadIndex has its own time limits, so this always finishes.
SS.ready = (async () => {
  statusEl.textContent = "Loading saved metadata…";
  try {
    const data = await SS.loadIndex();
    if (data) {
      SS.setIndex(data);
      current = data.status;
    }
  } catch (err) {
    console.warn("Couldn't load saved metadata:", err);
  }
  showStatus(current);
})();

// Button click: download a fresh copy, then replace the saved one.
pullBtn.addEventListener("click", async () => {
  setBusy(true);
  statusEl.classList.remove("error");
  let data;
  try {
    data = await SS.pullMetadata(sourceUrl(), showProgress, current && current.bytes);
  } catch (err) {
    console.error(err);
    showError(err.message || String(err));
    hideProgress();
    setBusy(false);
    return;
  }
  // Searchable right away; saving happens in the background.
  SS.setIndex(data);
  current = data.status;
  hideProgress();
  setBusy(false);
  saving = true;
  showStatus(current);
  try {
    await SS.saveIndex(data);   // never hangs: storage calls have time limits
  } finally {
    saving = false;
    showStatus(current);
  }
});
