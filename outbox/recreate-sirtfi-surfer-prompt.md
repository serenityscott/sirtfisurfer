<!-- Copy everything below this line and paste it to Claude as your first message.
     Before you send it, give Claude an empty folder on your computer to build in. -->

Please build me a local web app called **Sirtfi Surfer**, in the folder I've given you. It
looks up **REFEDS Sirtfi** information, mainly **security contacts**, for SAML identity
providers (IdPs) and service providers (SPs) across **eduGAIN**. The full spec is below.

## How I'd like you to work

- Build it **in small steps**, starting with the server and a blank page. Run and test
  each piece before moving on, and tell me briefly what you added and how to try it.
- Keep the code **readable and commented**, with one job per file. Use no clever tricks.
- Check that every file you create or change actually lands in my folder.
- Where this spec doesn't settle something, make a sensible choice and tell me what you
  chose.

## Platform and constraints

- Runs **locally on macOS** (it should also work elsewhere). A small **Python 3.10+**
  web server, using the **standard library only**: no pip packages, no virtual
  environment.
- The page is plain **HTML, CSS and JavaScript**, with no frameworks, CDNs, external
  fonts or images.
- The server binds to **127.0.0.1 only**, on **port 8000**, and opens the browser at
  `http://localhost:8000` when it starts.

## Data source

- Download the **InCommon metadata aggregate** from `https://mdq.incommon.org/entities`.
  It holds InCommon's own entities plus the eduGAIN entities InCommon imports, in one
  signed SAML metadata file: about 15,000 entities and about 120 MB of XML.
- **Pull only when the user clicks "Pull Metadata"**, never automatically.
- **Full replace on each pull:** download to a temp file, validate it (it must parse and
  have an `EntitiesDescriptor` or `EntityDescriptor` root), then atomically swap it in.
  A failed or garbled download must never break the existing copy.
- **Store it gzip-compressed** (`metadata/incommon-metadata.xml.gz`, about 24 MB). Ask the
  server for gzip, and if it sends gzip, save those bytes as they are.
- Save `metadata/status.json`: pulled_at, url, uncompressed bytes, file bytes,
  entity_count, seconds.
- Write live progress to `metadata/progress.json` (phases: connecting, downloading,
  verifying, indexing, done or error, plus received and total bytes) so the page can
  show a progress bar. Use `resp.read1()` so progress updates as data arrives.
- Refuse to start a second pull while one is running. Treat a "running" progress file
  that hasn't updated for 30 seconds as a crashed pull.
- Parsing the full XML takes a few seconds, so build a compact **search index**
  (`metadata/index.json.gz`) right after each pull. Rebuild it automatically whenever
  the metadata file changes (fingerprint: mtime + size + an INDEX_VERSION constant).
- Signature verification isn't needed; HTTPS is enough.
- If a download fails with `CERTIFICATE_VERIFY_FAILED`, show a friendly message: Python
  from python.org needs `sudo "/Applications/Python 3.x/Install Certificates.command"`
  run once.

### What to extract per entity

Namespaces: `md` = `urn:oasis:names:tc:SAML:2.0:metadata`, `mdui` =
`urn:oasis:names:tc:SAML:metadata:ui`, `mdrpi` = `urn:oasis:names:tc:SAML:metadata:rpi`,
`mdattr` = `urn:oasis:names:tc:SAML:metadata:attribute`, `remd` =
`http://refeds.org/metadata`, `shibmd` = `urn:mace:shibboleth:metadata:1.0`.

- entityID; roles (IdP / SP / AA, from the role descriptors); mdui DisplayName,
  Description, InformationURL and PrivacyStatementURL; shibmd Scopes.
- Organization: OrganizationName, OrganizationDisplayName and OrganizationURL. Prefer
  English, and keep all name variants.
- Federation: `mdrpi:RegistrationInfo/@registrationAuthority`, plus registrationInstant
  and RegistrationPolicy.
- **Sirtfi:** an `mdattr:EntityAttributes` attribute named
  `urn:oasis:names:tc:SAML:attribute:assurance-certification` with value
  `https://refeds.org/sirtfi` or `https://refeds.org/sirtfi2`. Also keep any other
  assurance certifications, entity categories
  (`http://macedir.org/entity-category`) and entity-category support
  (`http://macedir.org/entity-category-support`), with friendly labels for the
  well-known ones.
- **Contacts:** every `md:ContactPerson` with its type, GivenName, SurName, Company,
  EmailAddress (strip `mailto:`) and TelephoneNumber. A contact is a **security
  contact** when it has `remd:contactType="http://refeds.org/metadata/contactType/security"`;
  its `contactType` is usually "other". About 60% of entities have one.

**Federation names:** metadata only gives a registration-authority URL, for example
`http://www.swamid.se/`. Make a hand-written table mapping the authorities found in the
data (about 80) to a federation name and country, such as "SWAMID (SUNET) · Sweden".
Fall back to the hostname for unknown ones. Entities not registered by InCommon reached
it via eduGAIN, so show "via eduGAIN → InCommon"; for the others show "registered
directly with InCommon".

## Server design

- `sirtfi_surfer.py` serves the files in `web/` and routes `GET|POST /api/<name>` to
  `api/<name>.py`. Each script defines `handle(request)`, where request is
  `{method, query, body}`, and returns a dict that is sent back as JSON.
- Only names matching `^[a-z][a-z0-9_]*$` are callable, so helpers named `_something.py`
  aren't. On errors, return `{"ok": false, "error": ...}` and print the traceback in
  Terminal.
- **Reload the api script on every request**, and have the scripts `importlib.reload`
  their helpers, so code edits apply without restarting the server.
- Send `Cache-Control: no-store` on every response.
- **Auto-shutdown:** the page sends a check-in every 15 seconds (`/__heartbeat`, with a
  per-tab id) and a goodbye when its tab closes (`/__goodbye`, via `sendBeacon`).
  - The server stops 10 seconds after the last open tab says goodbye, which allows for
    a refresh.
  - It also stops after 10 minutes with no check-in, or 5 minutes after starting if the
    page is never opened.
  - `--stay` turns auto-shutdown off.
  - Only send check-ins when the page is served from localhost. If the server has
    stopped, the page shows a red notice explaining how to restart it.
- Each `api/` script **also works from the command line**:
  - `python3 api/pull_metadata.py`
  - `python3 api/lookup_name.py chicago`, or `security@uchicago.edu`, or `@nih.gov`
  - `python3 api/lookup_entity.py <entity ID>`

### API scripts

- `pull_metadata.py`
  - POST starts a pull.
  - GET returns the status, or `{"empty": true}` if nothing has been pulled yet.
  - `GET ?progress=1` returns progress.
- `lookup_name.py`
  - `GET ?q=` searches organizations (maximum 300 results).
  - `GET ?org=<key>` returns one organization's details with its IdPs and SPs (each
    with name, roles, Sirtfi, federation and whether it has a security contact).
  - If `q` contains `@`, it's an **email search** instead:
    - `name@domain` matches the exact address, falling back to "contains" if there's
      no exact hit.
    - `@domain` matches that domain and its subdomains.
    - Anything else matches addresses containing the text.
    - Results are grouped by organization, showing each matching address and its
      contact role.
- `lookup_entity.py`
  - `GET ?id=` returns one entity with all its details and its contacts, sorted
    security first, then technical, administrative, support, other, billing.
  - **The match is forgiving.** Strip spaces, quotes and `<>`, and ignore a trailing
    slash, http vs https and case. Try an exact match first, then a loose match (used
    only if it's unique), then up to 25 "contains" suggestions.

### Search behavior

- Matching is case- and accent-insensitive, and matches **from the start of words**.
  With several words, every word must start some word. For example, "nih" must NOT
  match the Czech word "knihovna".
- **Group organizations by folded OrganizationName.** Show differing display names as
  "Also listed as".
- Ranking, best first:
  1. exact name
  2. **acronym** (NIH = National Institutes of Health; skip of, the, and, for)
  3. name starts with the query
  4. word-start match
  5. service display name
  6. domain word in the entity ID
- Show matches from the last two in a collapsed **"Other matches"** section, because
  they mostly surface vendors hosting services for the organization.

## Page and UI

- **Look:**
  - Black background, white text, system font, the title "Sirtfi Surfer" centered.
  - A centered content column up to 960px wide, with results left-aligned.
  - Dark buttons; links in light blue (`#9cc9ff`).
  - Sirtfi badges outlined in green, security contact cards tinted red, and an amber
    warning when there's no security contact.
- **Top of page (never changes):**
  - A status panel showing when the data was last pulled and the entity count, with a
    **Pull Metadata** button and progress bar (for example "Downloading… 35% (41.9 MB
    of ≈118.6 MB)").
  - One search box, with the placeholder "Organization name, contact email, or entity
    ID".
  - Two buttons: **Look up by name or email** and **Look up by entity id**.
  - Pressing Enter chooses automatically: text starting with `http(s)://` or `urn:` is
    an entity lookup; anything else is a name search, or an email search if it contains
    `@`.
- **Results area:** a stack of views (search results → organization → entity) with
  "← Back to <previous view>" buttons that don't re-fetch. A new search starts a new
  stack.
  - **Organization view:** facts, then IdP and SP tables. Whole rows are clickable and
    keyboard accessible, and entity IDs are styled as links.
  - **Entity view:**
    - Name, role tags, and a Sirtfi badge or "No Sirtfi".
    - The entity ID with a Copy button.
    - Description, and the organization, which is clickable through to its view.
    - Federation (name · country, registration date, the via-eduGAIN note, registrar
      URL), Sirtfi and other assurance, scopes, info and privacy links, entity
      categories.
    - Then **contact cards**: security contacts first and highlighted, with emails as
      mailto links with Copy buttons and phones as tel links.
    - If there's no security contact, an amber warning suggests the technical contact
      as the usual fallback.
- **Safety:** insert all metadata text with `textContent`, never as HTML, and only turn
  `http(s)` URLs into links.
- **Narrow screens:** tables become stacked cards.
- **Background (nice to have):** an animated ASCII ocean drawn on a full-window canvas
  behind the page.
  - Characters such as ` .-~~~^` from calm to crest, in muted blues and teals at low
    alpha, with slow rolling swells.
  - The mouse pointer drops ripples that expand and fade over about 3 seconds.
  - Fade the water to about 12% behind text blocks so it never hurts readability.
  - Cap it at 24 fps, pause it when the tab is hidden, and draw one still frame if the
    OS "reduce motion" setting is on.

## Also deliver

- `README.md`: Python requirements (3.10+, standard library only), installing Python
  from python.org, the `sudo "/Applications/Python 3.x/Install Certificates.command"`
  step and why it's needed, how to run and stop the app (including `--stay`), the
  command-line use, troubleshooting (certificate error, port 8000 in use, no metadata
  yet), and the project layout.
- `claude-context/PROJECT_CONTEXT.md`: design decisions and why, file layout, API
  contracts, facts about the data and a change log. Keep it updated as we go, so a new
  chat can pick the project up.
- A `.gitignore` excluding `.DS_Store`, `__pycache__/` and `metadata/`, and a local git
  repo with the work committed.

## Done when

- `python3 sirtfi_surfer.py` opens the page, and Pull Metadata downloads, validates and
  indexes the aggregate with a working progress bar.
- Searching "NIH" finds the National Institutes of Health first (via the acronym), and
  "nih" does not match "knihovna".
- `@nih.gov` lists entities with contacts at that domain, grouped by organization.
- Clicking an organization, then an entity, shows its security contacts first. Back
  buttons return to the previous view.
- A pasted entity ID with a trailing slash, the wrong http/https or surrounding quotes
  still finds the entity.
- Closing the tab stops the server, and refreshing doesn't.
