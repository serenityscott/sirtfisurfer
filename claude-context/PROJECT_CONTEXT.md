# Sirtfi Surfer — Project Context

> **For Claude (or anyone) picking this up in a new chat:** read this whole file first.
> It records the owner's design intent, the decisions made so far and why, and the
> current state of the code. **Keep it up to date:** after any change to the design or
> code, update the relevant sections and add a line to the Change log at the bottom.

Last updated: 2026-11-10

> **STATUS (2026-11-04, rolled back):** The browser-only (no-Python) version described in
> parts of this file was **rolled back at the owner's request** after it failed on the
> owner's Mac. The live app is again the **Python-backed version**: `web/` calls the
> server's `/api/…` scripts, so it needs `python3 sirtfi_surfer.py` running. The
> browser-only attempt is preserved in `shelved/browser-only/` (its `web/` with `js/`,
> and `Sirtfi Surfer.html`). Sections below that describe `web/js/`, IndexedDB, or
> double-clicking the HTML describe the **shelved** version, not the live one.


---

## 1. Purpose

A local tool to look up **REFEDS Sirtfi** information, primarily **security contacts**,
for SAML entities (IdPs and SPs) across **eduGAIN**. More features may come later.

**Two ways to run it (since 2026-11-04):**
1. **No install (for the owner's team):** unzip the folder and double-click
   `Sirtfi Surfer.html` (or `web/index.html`). The page runs entirely in the browser:
   it downloads InCommon metadata itself, indexes it, saves it in the browser, and does
   all lookups in JavaScript. No Python, no server, no admin rights.
2. **Owner's local Python setup (kept intact):** `python3 sirtfi_surfer.py` serves the
   same `web/` page at http://localhost:8000 (the page still runs in the browser), and
   the `api/*.py` scripts still work from the command line with their own copy of the
   metadata in `metadata/`.

Typical use: type part of an organization's name (e.g. "NIH", "Chicago"), pick the
organization, see its IdPs/SPs, and (next step) see each entity's security contacts
and Sirtfi status.

## 2. Owner's working style and preferences

- Wants to **learn what's being built**: explain how pieces fit together, keep code
  readable and commented, prefer separate files with one job each over clever tricks.
- Works **iteratively in small steps**: build the smallest working piece, run it, then
  extend. Ask before big structural shifts.
- Wants a **local page opened in a browser**, not a hosted service. No cloud backend.
- Wants to **give the app to their team as a standalone thing they click to run** —
  **no Python, no installs, no local admin**. The web page must never *require*
  Python. (Go/.app packaging rejected: unsigned apps are blocked by macOS Gatekeeper.)
- Keep the **Python server + CLI scripts working** for the owner's own command-line use.
- Python side uses the standard library only; the JS side uses no libraries/CDNs.
- UI look: **one style only — "Cyber"**: black background, white text, centered title,
  animated ASCII ocean behind the page (§6a). An RDCT-branded style and a style dropdown
  existed for a while (2026-10-28) and were **removed at the owner's request on
  2026-11-04** — don't reintroduce branding or a style switcher unless asked.
- Wants this context file maintained continuously.

## 3. Environment

- **Machine:** macOS. Project folder:
  `~/Library/CloudStorage/OneDrive-Personal/programming/claude/sirtfi-surfer`
  (inside OneDrive, so files sync; that's why the metadata is stored compressed).
- **Python:** 3.12 from python.org (`/Library/Frameworks/Python.framework/Versions/3.12`).
  HTTPS certificates were missing at first (`CERTIFICATE_VERIFY_FAILED`); fixed by running
  `sudo "/Applications/Python 3.12/Install Certificates.command"`. The non-sudo version
  failed with a permission error because the framework's site-packages is root-owned.
- **Run:** `python3 sirtfi_surfer.py` from the project folder → opens
  `http://localhost:8000`. Stop with Ctrl+C. Can be backgrounded with `&` / `nohup`
  and stopped with `kill`.
- **Version control:** local git repo in the project folder (branch `main`, no remote
  yet), started 2026-11-05. `.gitignore` excludes `.DS_Store`, `__pycache__/` and
  `metadata/` (downloaded data, re-created by Pull Metadata). Commit after each change. Commit author is
  `Sirtfi Surfer dev <kscottlewis@gmail.com>` (repo-local git config, same pattern as
  the owner's other projects, e.g. "Gary and Cary dev"), so GitHub links commits to the
  owner's account. Claude's commits end with `Co-Authored-By: Claude <model> <noreply@anthropic.com>`
  and `Claude-Session: <chat link>` lines, which mark them as Claude's.
- Claude's own sandbox cannot reach InCommon/eduGAIN (network allowlist), so Claude
  tests against a copy of the owner's downloaded metadata or a fake local server.

## 4. Key design decisions (and why)

| Decision | Why |
|---|---|
| **Page runs entirely in the browser** (since 2026-11-04) | InCommon MDQ sends `Access-Control-Allow-Origin: *`, so a page — even one opened from `file://` — can download the aggregate itself. The JS reads the download as a stream, cuts out one `<EntityDescriptor>` at a time, parses each with `DOMParser`, and builds the same index records as `_md_index.py`. Index saved in **IndexedDB** (falls back to memory-only if a browser refuses storage for `file://` pages; the status panel then says "not saved"). |
| **Plain `<script>` files, no ES modules, no local `fetch`** | Browsers block ES modules and `fetch()` of local files on `file://` pages. So all JS is classic scripts sharing a global `window.SS` namespace, loaded in order, and data like the federation table lives in a `.js` file. |
| **JS mirrors Python exactly** | `web/js/*.js` are twins of the Python code and return identical response shapes. Verified 2026-11-04 on 15,225 entities: every index record identical and in the same order; 24/24 test lookups identical. `web/js/federations.js` is **generated** from `api/_federations.py` (edit the Python table, then regenerate — see §5). |
| **Local Python server kept** (stdlib `http.server`) | For the owner's own use: serves `web/` at localhost:8000 and still routes `/api/<name>` → `api/<name>.py` (used by the CLI scripts' `handle()`, no longer called by the page). Bound to `127.0.0.1` only. |
| **Server stays fixed; features live in `api/` scripts** | Owner wants to leave the server running and just refresh the browser. The server forwards `/api/<name>` to `api/<name>.py` and **reloads the script on every request**, so edits apply without a restart. |
| **Source = InCommon aggregate**, `https://mdq.incommon.org/entities` | Includes InCommon's own entities **plus** the eduGAIN entities InCommon imports, in one signed file. Trade-off: InCommon filters a few eduGAIN entities; it also includes InCommon-only entities that eduGAIN doesn't. eduGAIN direct (mds.edugain.org) was discussed as a possible additional/alternative source later. |
| **MET (met.refeds.org) not used** | Its parser ignores `remd:contactType` (can't identify security contacts), has no Sirtfi support, public code is from 2018, and robots.txt disallows its entity pages. |
| **Full replace on each pull**, no incremental updates | Owner's explicit choice. Download goes to a temp file, is validated, then atomically swapped in. A failed/garbled download never breaks the existing copy. |
| **Store metadata gzip-compressed** (`.xml.gz`) — Python side | ~119 MB XML → ~24 MB on disk; matters for OneDrive sync. Python reads it directly with `gzip.open()`. (The browser keeps its own parsed index in IndexedDB instead.) |
| **Search index** (`metadata/index.json.gz`) | Parsing the full XML takes ~2–3.5 s; the index (<1 MB) loads in ~0.2 s. Rebuilt automatically whenever the metadata file changes (fingerprint = mtime + size + index version), and built right after each pull. |
| **Signature verification: not done (yet)** | Would need `xmlsec1` (extra install). Relying on HTTPS for now. |
| **Federation names from a hand-made table** (`api/_federations.py`) | Metadata only gives a registration-authority URL (e.g. `http://www.swamid.se/`). The table maps all 82 seen in the data to a name + country (e.g. "SWAMID (SUNET) · Sweden"); unknown ones fall back to the hostname. Names are best-effort and editable. |
| **"Sourced from"** = registering federation, plus the path it took | Our copy always comes from InCommon. Entities not registered by InCommon reached it via eduGAIN, shown as "via eduGAIN → InCommon". |
| **Entity-ID lookup is forgiving** | Pasted IDs often carry spaces, quotes, `<>`, a trailing slash, or the wrong http/https or case. Exact match first, then a loose match (only if it's unique), then up to 25 "contains" suggestions. |
| **Single style, no branding** | RDCT branding + an RDCT/Cyber style dropdown were tried and then removed by the owner (2026-11-04). The page now has one stylesheet (`web/style.css`, the Cyber look) and no external fonts or images. |
| **Progress bar** | Browser version: progress comes straight from the download stream ("Downloading and indexing… 35% (41.9 MB of ≈118.6 MB · 7,023 entities)"). The total is estimated (previous pull's size, else compressed size × 4.9) because browsers only see the compressed Content-Length. Python CLI version still writes `metadata/progress.json`. |

## 5. File layout

```
sirtfi-surfer/
├── Sirtfi Surfer.html        Double-click launcher → forwards to web/index.html
├── README.md                 Short project summary and quick-start steps
├── SETUP.md                  Full setup guide for a new user (macOS, Python, certificates, troubleshooting)
├── sirtfi_surfer.py          Optional Python server: serves web/; routes /api/<name> → api/<name>.py
├── api/                      Python versions (CLI + server routes); each defines handle(request)
│   ├── pull_metadata.py      Download InCommon aggregate; status; progress (also CLI)
│   ├── lookup_name.py        Search organizations by name; org details (also CLI)
│   ├── lookup_entity.py      Look up one entity by entity ID; contacts (also CLI)
│   ├── _md_index.py          Helper (not web-callable): builds/loads the search index,
│   │                         text folding, acronyms, domain words, org grouping
│   └── _federations.py       Helper: registration-authority URL → federation name/country
├── web/                      The app (works from file:// or via the Python server)
│   ├── index.html            Page structure; loads the scripts below in order
│   ├── style.css             Look and feel (the "Cyber" style)
│   ├── js/federations.js     Federation name table (GENERATED from api/_federations.py)
│   ├── js/text.js            fold/words/acronym/hostWords/orgKey (twin of _md_index.py helpers)
│   ├── js/metadata.js        SS.pullMetadata: streaming download + per-entity parse → index
│   ├── js/store.js           SS.loadIndex/SS.saveIndex: IndexedDB (memory fallback)
│   ├── js/lookups.js         SS.searchName (name + email) / SS.orgDetails / SS.lookupEntity
│   ├── app.js                Status panel, Pull Metadata button, progress bar
│   ├── search.js             Search box; results, organization and entity views
│   └── waves.js              Animated ASCII ocean background + mouse ripples
├── metadata/                 Python side only; created by a CLI/server pull (not needed by the page)
│   ├── incommon-metadata.xml.gz
│   ├── status.json           pulled_at, source, url, bytes, file_bytes, entity_count, seconds
│   ├── progress.json         live pull progress (phase, received, total, ...)
│   └── index.json.gz         search index
└── claude-context/
    └── PROJECT_CONTEXT.md    This file
```

The script was first named `sirtfi-surfer.py`; renamed to `sirtfi_surfer.py` because
Python can't import modules with hyphens.

**Regenerating `web/js/federations.js`** after editing `api/_federations.py`: the file
is produced by a short Python snippet that dumps `FEDERATIONS` into the JS template
(see the header of federations.js). Keep the two tables identical.

**To give the app to the team:** zip the folder (can leave out `metadata/`, `api/`,
`sirtfi_surfer.py`, `__pycache__/`, `claude-context/` — only `Sirtfi Surfer.html` and
`web/` are needed). Each person double-clicks `Sirtfi Surfer.html`, clicks Pull Metadata
once (~15 s), and their browser keeps the data.

## 6. How the pieces talk

### Browser app (`web/`) — the page uses only this
- Global namespace `window.SS`. Scripts load in order: federations → text → metadata →
  store → lookups → app → search → waves.
- `SS.pullMetadata(url, onProgress, previousBytes)` → `{status, entities}`; status =
  `{source, url, pulled_at (ISO), bytes (uncompressed), entity_count, seconds}`.
  Root `<EntitiesDescriptor>` xmlns declarations are copied onto a wrapper so each
  entity chunk parses on its own. Errors leave the saved copy untouched.
- `SS.saveIndex(data)` / `SS.loadIndex()` — tries **IndexedDB** (db `sirtfi-surfer`,
  store `data`, key `index`), then **localStorage** (key `sirtfi-surfer-index`), then
  **memory only**. Record `{format: 2, status, gz, data}`: the `{status, entities}` JSON
  gzip-compressed with CompressionStream (~1–2 MB; base64 in localStorage), or plain JSON
  if unsupported. **Every storage call has a time limit** (open 4 s, write 20 s) because
  some browsers neither succeed nor fail for `file://` pages. `SS.storage` /
  `SS.persistent` tell the UI where it ended up. After a pull the index is installed
  (searchable) **before** saving; saving runs in the background.
- `js/errors.js` (loaded first) shows any uncaught error/rejection in a red bar at the
  bottom of the page (click to dismiss).
- `SS.setIndex(data)` builds in-memory maps (orgs by key, entities by id). `SS.ready`
  (set by app.js) is a promise for the initial load; lookups await it.
- `SS.searchName(q)`, `SS.orgDetails(key)`, `SS.lookupEntity(id)` return exactly the
  JSON the Python `handle()` functions return (documented below).
- Testing hook: `index.html?source=<http(s) URL>` pulls from another URL instead of
  `https://mdq.incommon.org/entities`.

The Python sections below describe the CLI/server versions; the JS versions behave
identically.

### Server contract (`sirtfi_surfer.py`)
- `GET /<file>` → file from `web/` (`/` → `index.html`).
- `GET|POST /api/<name>` → loads `api/<name>.py` fresh, calls
  `handle(request)` with `{"method", "query": {k: v}, "body": {...json}}`, returns the
  dict as JSON. Names must match `^[a-z][a-z0-9_]*$` (so `_helpers` aren't callable).
  Errors → JSON `{"ok": false, "error": ...}` with traceback printed in Terminal.
- **Stops itself when the page is closed** (user, 2026-11-04; same as the "standard web app project" template and the user's other projects). The page checks in every 15 s (`/__heartbeat`) and says goodbye when its tab closes or reloads (`/__goodbye`), from a small script at the end of `web/index.html`. The server stops 10 s after the last open tab says goodbye (time for a refresh), after 10 minutes with no check-in (browser quit without saying goodbye, crashed, or froze a background tab), or after 5 minutes if the page is never opened (use `--stay` when running the server only for the `api/` scripts). Tabs are tracked separately, so closing one of two doesn't stop it. `python3 sirtfi_surfer.py --stay` turns it off. The script only runs on `localhost`/`127.0.0.1`, so it does nothing on itch.io or when opened as a file; if the server has stopped, the page shows a red notice saying how to restart it. Tested 2026-11-04 (headless, with short timeouts): closing the tab stopped it; 5 refreshes and closing one of two tabs didn't; never opening stopped it; --stay kept it running; a silent tab stopped it after the idle timeout; the notice appeared; and no check-ins were sent from a non-localhost address.
- Every response (page files and `/api/…`) carries `Cache-Control: no-store`, so a
  normal browser refresh always loads edited page files. (Added 2026-11-04 after a stale
  cached `waves.js` hid a fix until Cmd+Shift+R.) Metadata is on disk, so unaffected.
- Restart needed only when `sirtfi_surfer.py` itself changes. Helpers imported by api
  scripts (`_md_index.py`, `_federations.py`) are `importlib.reload`ed by the scripts
  that use them, so edits to them also apply without a restart.

### `api/pull_metadata.py`
- `POST` → pull (refuses if one is already running). `GET` → local status
  (`{"empty": true}` or status.json contents, plus `running`). `GET ?progress=1` → progress.
- Phases: `connecting → downloading → verifying → indexing → done` (or `error`).
  A "running" progress file not updated for 30 s is treated as a crashed pull.
- Download requests gzip; if the server sends gzip, the bytes are saved as-is
  (decompressed on the side only to measure size); otherwise compressed while saving.
  Uses `resp.read1()` so progress updates as data arrives.
- Validation: parse with `iterparse`, root must be `EntitiesDescriptor`/`EntityDescriptor`;
  counts `md:EntityDescriptor` elements.
- Friendly message for `CERTIFICATE_VERIFY_FAILED`.
- CLI: `python3 api/pull_metadata.py [--url URL]`.

### `api/lookup_name.py`
- **Email search**: any `q` containing `@` is an email search (`mode: "email"`), checked
  against every contact email (case-insensitive, `mailto:` stripped):
  `name@domain` → exact address (falls back to "contains" if no exact hit);
  `@domain` → any address at that domain or its subdomains; otherwise "contains".
  Returns `{ok, mode:"email", query, match:"exact"|"domain"|"contains", total_entities,
  total_orgs, truncated, orgs:[{key, name, federations, entities:[{id, name, roles,
  sirtfi, sirtfi2, matches:[{email, kind, label, name}]}]}]}` (max 300 entities).
  CLI: `python3 api/lookup_name.py security@uchicago.edu` or `@nih.gov`.
- `GET ?q=<text>` → `{ok, query, total, truncated, orgs:[{key, name, display,
  federations, idps, sps, entities, sirtfi, matched_on, primary}]}` (max 300).
- `GET ?org=<key>` → `{ok, org:{...summary, url, other_names}, idps:[], sps:[], others:[]}`;
  each entity `{id, name, roles, sirtfi, sirtfi2, federation, has_security_contact}`.
- CLI: `python3 api/lookup_name.py chicago` / `--org "university of chicago"`.

### `api/lookup_entity.py`
- `GET ?id=<entity ID>` → found: `{ok, found: true, query, match: "exact"|"loose", entity}`;
  not found: `{ok, found: false, query, total, suggestions:[{id, name, roles, org, federation}]}`.
- `entity` = `{id, name, description, roles, info_url, privacy_url, scopes,
  org:{name, display, url, all_names, key}, federation:{name, country, registrar, known,
  registered, policy, via}, sirtfi, sirtfi2, certifications (non-Sirtfi), categories,
  category_support (both with friendly labels), contacts, has_security_contact}`.
- Contacts are sorted **security first**, then technical, administrative, support, other,
  billing. Each: `{kind, label, name, company, emails (mailto: stripped), phones}`.
  `kind` is `"security"` when `remd:contactType` is the REFEDS security type.
- CLI: `python3 api/lookup_entity.py <entity ID>`.

### Search semantics (owner-facing behavior)
- Case- and accent-insensitive; matches **from the start of words** (multi-word queries:
  every query word must start some word). "nih" must NOT match Czech "knihovna".
- Rank (best first): exact name → **acronym** (e.g. NIH = National Institutes of Health;
  stopwords like of/the/and skipped) → name starts with query → word-start match →
  *service (mdui) display name* → *domain word in entity ID*.
- The last two are **"other matches"**, shown in a collapsed section, because they mostly
  surface vendors hosting a service for the org (e.g. Blackbaud's "UChicago" SPs).
- **Organizations are grouped by folded `OrganizationName`** (English preferred).
  Some orgs register entities under a different `OrganizationDisplayName`
  (e.g. NIH's "ICER - Mali" IdP) — shown as "Also listed as".

### Front end
- Top of page never changes: title, status panel (with Pull Metadata + progress bar),
  one search box, buttons **Look up by name or email** and **Look up by entity id**.
- Enter key picks automatically: text starting with `http(s)://` or `urn:` → entity lookup;
  anything else → name search (which becomes an **email search** if the text has `@`).
- Email results view: heading "N entities in M organizations list “…”", one block per
  organization (org name clickable → org view), each entity row clickable → entity view,
  showing the matching addresses with their contact role (security in red).
- Results area below is built dynamically by `search.js` as a **stack of views**:
  search results → organization → entity (or entity-ID suggestions → entity).
  "← Back to <previous view>" pops the stack without re-fetching; a new search starts
  a fresh stack.
- Organization view: facts + IdP/SP tables; **rows are clickable** → entity view
  (entity IDs are styled as links; whole row is the click target, Enter works too).
- Entity view: name, role tags, Sirtfi badge/"No Sirtfi"; entity ID with Copy button;
  type, description, organization (clickable → org view), federation (name · country,
  registration date, "via eduGAIN → InCommon" or "registered directly with InCommon",
  registrar URL), Sirtfi, other assurance, scopes, info/privacy links, entity categories.
  Then **contact cards**: security contacts first and highlighted red; emails as mailto
  links with Copy buttons; phones as tel links. If there's no security contact, an amber
  warning says so and suggests the technical contact as the usual fallback.
- Only `http(s)` URLs from metadata become links.
- All metadata text is inserted with `textContent` (never as HTML).
- Narrow screens: entity tables become stacked cards.

## 6a. Look and feel ("Cyber" style — the only style)

- Black page, white text, system font, centered title "Sirtfi Surfer"; content column
  up to 960px, centered. Status panel and search box are centered (max 640px); results
  are left-aligned. Dark buttons (`#1a1a1a`, `#444` border). Sirtfi badges green-outlined;
  security contact cards red-tinted; missing-security-contact warning amber; links
  `#9cc9ff`. No top bar, logo, subtitle, footer, external fonts or images.
- **ASCII ocean background (`web/waves.js`)**: a fixed, full-window `<canvas id="waves">`
  behind the page (z-index 0, pointer-events none; `.page` is z-index 1). Draws a 14px
  grid of ASCII characters (`  .-~~~^`, calm → crest) in muted ocean blues/teals (low
  alpha). Height = rolling swells (sum of slow sines, ×1.3) + mouse ripples (rings
  dropped every ~2 cells of pointer movement; expand ~9 cells/s, fade over ~3 s; max 40).
  Ripples also brighten the water slightly. Behind text blocks
  (`.site-title, .status, .search input, .search .actions, .results > *`) the water is
  faded to 12%, re-measured every 300 ms and on scroll, so it never obscures text.
  Capped at 24 fps; pauses when the tab is hidden (rAF); draws one still frame if the
  OS "reduce motion" setting is on. Tuning constants are at the top of waves.js.

## 7. Facts about the data (from the first real pull, 2026-10-28)

- 15,214 entities; ~119 MB uncompressed, ~24 MB gzip; download ~3.5 s.
- 82 registration authorities; top: incommon.org (7,091), ukfederation (1,430),
  carsi.edu.cn, aai.dfn.de, renu.ac.ug, renater, inflibnet, cafe.rnp.br, eduid.cz ...
- Every entity has an `md:Organization`. OrganizationName languages: mostly `en`.
- Contact types: technical 15,866; administrative 9,985; other 9,571; support 6,587.
- **Security contacts** = `ContactPerson contactType="other"` with
  `remd:contactType="http://refeds.org/metadata/contactType/security"`
  (`remd` = `http://refeds.org/metadata`) — 9,467 of them, on 9,329 of the 15,214
  entities (~61%). The rest have no security contact.
- All entity IDs are unique in the aggregate.
- Optional fields seen: mdui Logo 12,769; Description 9,256; PrivacyStatementURL 8,881;
  InformationURL 6,279; shibmd:Scope 6,617; registrationInstant 7,604;
  RegistrationPolicy 7,775.
- **Sirtfi** = `mdattr:EntityAttributes` attribute
  `urn:oasis:names:tc:SAML:attribute:assurance-certification` with value
  `https://refeds.org/sirtfi` (8,213 entities) or `https://refeds.org/sirtfi2` (200).
- Federation = `mdrpi:RegistrationInfo/@registrationAuthority`, shown as its hostname.
- Index record per entity (INDEX_VERSION 2): id, roles (IdP/SP/AA), name (mdui
  DisplayName), description, info_url, privacy_url, scopes, org {name, display, url,
  all_names}, registrar, registered, registration_policy, sirtfi, sirtfi2,
  certifications, categories, category_support, contacts [{type, security, given,
  surname, company, emails, phones}]. Bumping INDEX_VERSION forces a rebuild.

## 8. Next steps / ideas (not yet built)

- [x] Make each IdP/SP row clickable → entity details with security contacts.
- [x] **Look up by entity id** button.
- [ ] Ideas: export/copy all security contacts for an organization; filter by
      "missing security contact"; show logos; search by email domain.
- [ ] Possibly add eduGAIN direct as a second source (or merge, de-dup by entityID).
- [ ] Possibly signature verification (needs xmlsec1).
- [ ] Possibly a double-click launcher (`start.command`).
- [x] **No-install version** — done 2026-11-04 by converting `web/` itself to run in the
      browser (not a separate `standalone/` folder). Still to verify on the owner's Mac:
      **Safari** (and Firefox) with a double-clicked page — Safari may refuse IndexedDB for
      `file://` pages; the app then works but shows "not saved" and needs a pull each time.
- [x] README for running locally (2026-11-10).
- Note: publishing as a claude.ai artifact was discussed; a static artifact can't run
  Python (and, when the page was RDCT-branded, that branding couldn't be published there).

## 9. Change log

- **2026-12-02**
  - Pushed to GitHub (`origin`). `README.md` is now a short summary + quick start; the
    full guide moved to `SETUP.md`. Added Windows instructions (untested) to both.
  - **Windows file-replace fix:** `_md_index.replace_file()` wraps `os.replace` and
    retries briefly on `PermissionError` (Windows refuses to replace a file another
    reader has open, e.g. the page polling `progress.json`). Used for progress, metadata
    and index swaps; a progress update that still can't land is skipped, not fatal.
- **2026-11-10**
  - Added `README.md`: Python requirements (3.10+, stdlib only), python.org install, the
    `sudo "/Applications/Python 3.x/Install Certificates.command"` fix for
    `CERTIFICATE_VERIFY_FAILED`, how to run/stop, CLI use, troubleshooting, layout.
- **2026-11-05**
  - Started a local git repo and committed the current Python-backed version
    (plus `shelved/` and `claude-context/`). Hosting on AWS (OpenTofu, Lambda) is being
    planned in a separate doc; undecided whether AWS runs the Python lookups or the
    shelved browser-only version.
- **2026-11-04**
  - **Auto-shutdown:** the server now stops itself when the page is closed (check-ins from a script at the end of `web/index.html`; `--stay` to keep it running). Same change made to the "standard web app project" template and the user's other projects (aquarium, gary).
  - Server now sends `Cache-Control: no-store` on everything (no more stale cached JS;
    the waves "still broken" report was a cached `waves.js`, fixed by Cmd+Shift+R).
  - **Waves fix:** the ocean background was invisible when the page loaded before the
    window had a size (canvas stayed 0×0; it used to work because the old dropdown only
    started the waves on a click in a visible window). `waves.js` now skips sizing while
    the window is 0×0 and re-fits the canvas on every frame / on becoming visible.
    Reproduced and verified with a simulated zero-size start.
  - **Rolled back to the Python-backed web page** (owner's request). On the owner's Mac,
    Chrome refused to open the double-clicked page at all: "Access to the file was
    denied … ERR_ACCESS_DENIED" for `file:///Users/…/Library/CloudStorage/OneDrive-
    Personal/…/web/index.html` — likely macOS privacy protection blocking the browser
    from reading files inside the OneDrive (CloudStorage) folder, not a code bug. Also
    the first attempt had the storage-hang bug below. The browser-only work was moved to
    `shelved/browser-only/`; `web/` restored to the exact pre-change files (verified by
    checksum). Python server, `api/`, and `metadata/` were never changed.
    Lessons for any future no-install attempt: test the double-click path on the owner's
    Mac first (from a folder outside OneDrive, e.g. Downloads/Desktop), and test in
    Safari and Chrome, before converting the live app.
  - **Bug (owner's first real test):** after Pull Metadata, searches said "No metadata
    yet" and the waves didn't show. Likely cause: the page waited for the browser to
    finish saving before installing the index, and the owner's browser (probably
    Safari, double-clicked `file://` page) never answered the IndexedDB write.
    **Fix:** index usable immediately after a pull; background save with time limits;
    compressed storage; localStorage fallback; red on-screen error bar. Tested with
    IndexedDB hanging, and with all storage refused. Waves cause still unconfirmed —
    the error bar should reveal it. A backup of the pre-JS (Python-backed) web files
    exists in Claude's scratchpad; the Python server/CLI were never changed.
  - **Converted the web page to run entirely in the browser** (no Python needed): new
    `web/js/` (federations, text, metadata, store, lookups); `app.js` and `search.js`
    call JS instead of `/api/…`; new root launcher `Sirtfi Surfer.html`. Python server
    and CLI scripts unchanged. Tested from `file://` in Chromium: pull of the owner's
    real aggregate (15,225 entities) in ~14 s; saved and reloaded from IndexedDB; index
    and 24 lookups identical to Python; also works when served by `sirtfi_surfer.py`.
  - **Removed the RDCT style and the Style dropdown** (owner's request). Cyber is now the
    only style: its CSS became `web/style.css`; `index.html` lost the top bar, logo,
    subtitle, footer and Google Fonts link; `waves.js` is always on. Deleted
    `web/plain.css`, `web/theme.js`, `web/brand.js`, `web/img/` (logo + map) and
    `api/fetch_brand_images.py`.
  - **Email search** in the name search box: full address, `@domain`, or partial;
    results grouped by organization with the matching contact roles; clickable through
    to organization and entity views. Button renamed "Look up by name or email".
    Placeholder now "Organization name, contact email, or entity ID".
- **2026-10-29**
  - Discussed hosting/distribution; confirmed InCommon MDQ allows browser (CORS)
    downloads; browser-only build proposed and shelved for now (§8).
- **2026-10-28**
  - Explored options; chose local Python server + InCommon aggregate (see §4).
  - Hello-world server → renamed to `sirtfi_surfer.py` → black page with title and
    placeholder buttons → split into `web/index.html` + `style.css`.
  - Added `/api/<name>` routing with per-request reload.
  - `api/pull_metadata.py`: download, validate, atomic replace, status panel; then gzip
    storage; then live progress bar (progress.json polling) and concurrent-pull guard.
  - First real pull succeeded after fixing Python certificates (§3).
  - Name search: `_md_index.py` (index), `lookup_name.py`, `web/search.js`; search box and
    buttons moved below status panel; dynamic results area with org details view.
  - Created this context file.
  - Entity-ID lookup: `api/lookup_entity.py`, `api/_federations.py` (82 federation
    names), index v2 (description, URLs, scopes, registration date/policy). Entity view
    with contact cards (security first), copy buttons, no-security-contact warning.
    Org rows clickable → entity; organization link in entity view; view stack with
    "← Back to …". Enter auto-picks name vs entity lookup. Name-search results now show
    federation names (e.g. "InCommon", "GakuNin") instead of hostnames.
  - **Cyber ASCII ocean**: animated ASCII wave background with mouse-pointer ripples
    (`web/waves.js`), Cyber style only; fades behind text.
  - **Style switcher** (top right): RDCT ↔ Plain (`web/plain.css`, `web/theme.js`).
    "Plain" then renamed **"Cyber"** in the dropdown (value/file names unchanged so the
    saved choice still works).
    Confirmed the automatic map download worked on the owner's Mac.
  - **Restyled as an RDCT product** (light theme, RDCT top bar, logo column, colors,
    buttons; §6a). Added `api/fetch_brand_images.py`, `web/brand.js`, `web/img/`.
  - Entity IDs in organization tables styled as links (owner asked for clickable entity
    IDs → entity view, and institution name in entity view → organization view; both
    were already wired, this made the first one visibly clickable).
