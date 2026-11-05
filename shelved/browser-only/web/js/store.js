// Keeps the search index in this browser so it survives closing the page.
// Each browser keeps its own copy.
//
// Browsers differ in what they allow for pages opened straight from a file
// (file://), so this tries, in order:
//   1. IndexedDB      (the browser's database)
//   2. localStorage   (smaller key/value storage; the index is compressed to fit)
//   3. memory only    (works until the page is closed; the status panel says so)
// Every storage call has a time limit, because some browsers neither succeed
// nor fail for file:// pages — they just never answer.
//
// The index is saved gzip-compressed (~1–2 MB instead of ~17 MB) when the
// browser supports CompressionStream.

(function (SS) {
  const DB_NAME = "sirtfi-surfer";
  const STORE = "data";
  const KEY = "index";
  const LS_KEY = "sirtfi-surfer-index";
  const FORMAT = 2;          // bump if the stored shape changes
  const OPEN_TIMEOUT = 4000; // ms
  const WRITE_TIMEOUT = 20000;

  let memory = null;         // last index, kept in memory as a fallback
  SS.storage = "none";       // "indexeddb" | "localstorage" | "memory" | "none"
  SS.persistent = false;     // true when the index is saved somewhere lasting

  // ---------------------------------------------------------------- helpers

  function withTimeout(promise, ms, what) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(what + " timed out")), ms)),
    ]);
  }

  const canCompress = typeof CompressionStream === "function" && typeof DecompressionStream === "function";

  async function pack(obj) {
    const json = JSON.stringify(obj);
    if (!canCompress) return { gz: false, data: json };
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
    return { gz: true, data: new Uint8Array(await new Response(stream).arrayBuffer()) };
  }

  async function unpack(rec) {
    if (!rec.gz) return JSON.parse(rec.data);
    const stream = new Blob([rec.data]).stream().pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(await new Response(stream).text());
  }

  // bytes <-> base64, in chunks (for localStorage, which only holds text)
  function toBase64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }
  function fromBase64(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  // ---------------------------------------------------------------- IndexedDB

  function openDb() {
    return withTimeout(new Promise((resolve, reject) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, 1);
      } catch (e) {
        return reject(e);
      }
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    }), OPEN_TIMEOUT, "IndexedDB open");
  }

  async function idb(mode, fn, ms) {
    const db = await openDb();
    try {
      return await withTimeout(new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction failed"));
      }), ms, "IndexedDB " + mode);
    } finally {
      db.close();
    }
  }

  // ---------------------------------------------------------------- localStorage

  function lsGet() {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    if (rec.gz) rec.data = fromBase64(rec.data);
    return rec;
  }
  function lsPut(rec) {
    const copy = Object.assign({}, rec, { data: rec.gz ? toBase64(rec.data) : rec.data });
    localStorage.setItem(LS_KEY, JSON.stringify(copy)); // throws if too big / not allowed
  }

  // ---------------------------------------------------------------- public

  // The saved {status, entities}, or null if nothing is saved.
  SS.loadIndex = async function () {
    if (memory) return memory;
    // 1. IndexedDB
    try {
      const rec = await idb("readonly", (s) => s.get(KEY), OPEN_TIMEOUT);
      if (rec && rec.format === FORMAT) {
        memory = await unpack(rec);
        SS.storage = "indexeddb";
        SS.persistent = true;
        return memory;
      }
    } catch (e) {
      console.warn("IndexedDB unavailable:", e.message || e);
    }
    // 2. localStorage
    try {
      const rec = lsGet();
      if (rec && rec.format === FORMAT) {
        memory = await unpack(rec);
        SS.storage = "localstorage";
        SS.persistent = true;
        return memory;
      }
    } catch (e) {
      console.warn("localStorage unavailable:", e.message || e);
    }
    return null;
  };

  // Save {status, entities}. Resolves to where it ended up: "indexeddb",
  // "localstorage" or "memory". Never throws and never hangs.
  SS.saveIndex = async function (data) {
    memory = { status: data.status, entities: data.entities };
    SS.storage = "memory";
    SS.persistent = false;
    let rec;
    try {
      rec = Object.assign({ format: FORMAT, status: data.status }, await pack(memory));
    } catch (e) {
      console.warn("Couldn't prepare the index for saving:", e.message || e);
      return SS.storage;
    }
    try {
      await idb("readwrite", (s) => s.put(rec, KEY), WRITE_TIMEOUT);
      SS.storage = "indexeddb";
      SS.persistent = true;
      try { localStorage.removeItem(LS_KEY); } catch (e) { /* ignore */ }
      return SS.storage;
    } catch (e) {
      console.warn("Saving to IndexedDB failed:", e.message || e);
    }
    try {
      lsPut(rec);
      SS.storage = "localstorage";
      SS.persistent = true;
    } catch (e) {
      console.warn("Saving to localStorage failed:", e.message || e);
    }
    return SS.storage;
  };
})(window.SS = window.SS || {});
