// Sirtfi Surfer: search box and results area.
//
// Searches run in the browser against the saved index (js/lookups.js):
//   SS.searchName(text)   organizations whose name matches (or, with "@", email search)
//   SS.orgDetails(key)    one organization's details and its IdPs / SPs
//   SS.lookupEntity(id)   one entity: description, federation, contacts
//
// Everything below the search box is built here, so the top of the page
// (status, buttons) never changes while you click around the results.
//
// Navigation: each screen in the results area (search results, an organization,
// an entity) is a "view". Opening one pushes it onto a stack; "← Back" pops it.
// A new search starts a fresh stack.

const searchInput = document.getElementById("search-input");
const nameBtn = document.getElementById("lookup-name");
const entityBtn = document.getElementById("lookup-entityid");
const resultsEl = document.getElementById("results");

const views = []; // stack of { title, render }

// ------------------------------------------------------------ small helpers

// Make an element: el("div", {class: "x"}, "text", childElement, ...)
// Text is always inserted as plain text, never as HTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function plural(n, word, many = word + "s") {
  return `${n} ${n === 1 ? word : many}`;
}

// A link to a web address from the metadata. Only http(s) links are made
// clickable; anything else is shown as plain text.
function webLink(url) {
  if (!url) return null;
  return /^https?:\/\//i.test(url)
    ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, url)
    : url;
}

// A small "Copy" button that puts text on the clipboard.
function copyButton(text) {
  const btn = el("button", { class: "copy", type: "button", title: "Copy to clipboard" }, "Copy");
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied";
    } catch (err) {
      // Older fallback, for browsers that limit the clipboard on local pages
      const ta = el("textarea", { style: "position:fixed;opacity:0" }, text);
      document.body.append(ta);
      ta.select();
      btn.textContent = document.execCommand("copy") ? "Copied" : "Can't copy";
      ta.remove();
    }
    setTimeout(() => (btn.textContent = "Copy"), 1500);
  });
  return btn;
}

function show(...nodes) {
  resultsEl.replaceChildren(...nodes.flat(Infinity).filter(Boolean)); // skip empty sections
}

function message(text, cls = "") {
  show(el("p", { class: "message " + cls }, text));
}

function searchFailed(err) {
  console.error(err);
  message("Something went wrong with that search: " + (err && err.message ? err.message : err), "error");
}

// ------------------------------------------------------------ navigation

function renderTop() {
  const view = views[views.length - 1];
  const prev = views[views.length - 2];
  show(
    prev ? el("button", { class: "back", type: "button", onclick: goBack }, "← Back to " + prev.title)
         : null,
    ...view.render(),
  );
  // If you'd scrolled down a long list, jump back to the top of the new view.
  if (resultsEl.getBoundingClientRect().top < 0) {
    resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function openView(title, render, { fresh = false } = {}) {
  if (fresh) views.length = 0;
  views.push({ title, render });
  renderTop();
}

function goBack() {
  views.pop();
  renderTop();
}

// ------------------------------------------------------------ search by name

async function searchByName() {
  const q = searchInput.value.trim();
  if (q.length < 2) {
    message("Type at least two letters, then search.");
    searchInput.focus();
    return;
  }
  nameBtn.disabled = true;
  message("Searching…");
  try {
    const data = await SS.searchName(q);
    if (!data.ok) return message(data.error, "error");
    if (data.mode === "email") {
      openView("email results", () => emailResults(data), { fresh: true });
    } else {
      openView("results", () => searchResults(data), { fresh: true });
    }
  } catch (err) {
    searchFailed(err);
  } finally {
    nameBtn.disabled = false;
  }
}

function orgRow(org) {
  const meta = [
    org.idps ? plural(org.idps, "IdP") : null,
    org.sps ? plural(org.sps, "SP") : null,
    org.federations.join(", "),
  ].filter(Boolean).join(" · ");

  return el("li", {},
    el("button", { class: "row", type: "button", onclick: () => openOrg(org.key) },
      el("span", { class: "row-title" }, org.name),
      el("span", { class: "row-meta" },
        meta,
        org.sirtfi ? el("span", { class: "badge" }, `Sirtfi ${org.sirtfi}/${org.entities}`) : null,
        org.matched_on !== "name" ? el("span", { class: "tag" }, "matched " + org.matched_on) : null,
      ),
    ),
  );
}

function searchResults(data) {
  const primary = data.orgs.filter((o) => o.primary);
  const other = data.orgs.filter((o) => !o.primary);
  return [
    el("h2", {},
      primary.length
        ? `${plural(primary.length, "organization")} matching “${data.query}”`
        : `No organization names match “${data.query}”`),
    primary.length ? el("ul", { class: "row-list" }, primary.map(orgRow)) : null,
    other.length
      ? el("details", { class: "other-matches", ...(primary.length ? {} : { open: "" }) },
          el("summary", {},
            `Other matches: ${plural(other.length, "organization")} with a matching service name or domain`),
          el("ul", { class: "row-list" }, other.map(orgRow)))
      : null,
    data.truncated
      ? el("p", { class: "message" },
          `Showing the first ${data.orgs.length} of ${data.total}. Try a more specific search.`)
      : null,
  ];
}

// ------------------------------------------------------------ email search results
// Any search containing "@" is an email search: full address, @domain, or part of one.

function emailResults(data) {
  const how = {
    exact: "",
    domain: " (any address at that domain)",
    contains: " (addresses containing this text)",
  }[data.match] || "";

  if (!data.total_entities) {
    return [
      el("h2", {}, `No contacts use “${data.query}”`),
      el("p", { class: "message" },
        "Try just the domain (e.g. @example.edu) or part of the address."),
    ];
  }
  return [
    el("h2", {},
      `${plural(data.total_entities, "entity", "entities")} in ${plural(data.total_orgs, "organization")} ` +
      `list “${data.query}”`),
    how ? el("p", { class: "hint" }, "Matched" + how + ".") : null,
    data.orgs.map(emailOrgBlock),
    data.truncated
      ? el("p", { class: "message" },
          `Showing the first 300 entities. Try a more specific address.`)
      : null,
  ];
}

function emailOrgBlock(org) {
  return el("div", { class: "email-org" },
    el("h3", {},
      el("button", { class: "link", type: "button", onclick: () => openOrg(org.key) }, org.name),
      org.federations.length ? el("span", { class: "sub" }, " · " + org.federations.join(", ")) : null),
    el("ul", { class: "row-list" }, org.entities.map((e) =>
      el("li", {},
        el("button", { class: "row", type: "button", onclick: () => openEntity(e.id) },
          el("span", { class: "row-title mono" }, e.id),
          el("span", { class: "row-meta" },
            e.name ? e.name : null,
            e.roles.map((r) => el("span", { class: "tag" }, r)),
            e.sirtfi || e.sirtfi2 ? sirtfiBadge(e) : null),
          el("span", { class: "row-meta" },
            e.matches.map((m) =>
              el("span", { class: "email-match" + (m.kind === "security" ? " security" : "") },
                `${m.label}: ${m.email}`))),
        )))),
  );
}

// ------------------------------------------------------------ organization details

async function openOrg(key) {
  try {
    const data = await SS.orgDetails(key);
    if (!data.ok) return message(data.error, "error");
    openView(data.org.name, () => orgDetails(data));
  } catch (err) {
    searchFailed(err);
  }
}

function entityTable(title, entities) {
  if (!entities.length) return null;
  return el("div", { class: "entity-group" },
    el("h3", {}, `${title} (${entities.length})`),
    el("table", { class: "entities" },
      el("thead", {}, el("tr", {},
        el("th", {}, "Name"), el("th", {}, "Entity ID"), el("th", {}, "Sirtfi"))),
      el("tbody", {}, entities.map((e) =>
        el("tr", { class: "clickable", tabindex: "0", title: "Show contacts and details",
                   onclick: () => openEntity(e.id),
                   onkeydown: (ev) => { if (ev.key === "Enter") openEntity(e.id); } },
          el("td", { class: "entity-name" }, e.name || "—"),
          el("td", { class: "entity-id" }, e.id),
          el("td", { class: "entity-sirtfi" }, sirtfiBadge(e)),
        ))),
    ),
  );
}

function sirtfiBadge(e) {
  return e.sirtfi2 ? el("span", { class: "badge" }, "Sirtfi v2")
       : e.sirtfi ? el("span", { class: "badge" }, "Sirtfi")
       : el("span", { class: "muted" }, "—");
}

function orgDetails(data) {
  const o = data.org;
  const facts = [
    ["Display name", o.display && o.display !== o.name ? o.display : null],
    ["Also listed as", o.other_names.length ? o.other_names.join(" · ") : null],
    ["Website", webLink(o.url)],
    ["Federation", o.federations.join(", ") || null],
    ["Entities", `${plural(o.idps, "IdP")}, ${plural(o.sps, "SP")}` +
                 (o.entities > o.idps + o.sps ? `, ${o.entities - o.idps - o.sps} other` : "")],
    ["Sirtfi", `${o.sirtfi} of ${o.entities} entities assert Sirtfi`],
  ];
  return [
    el("h2", {}, o.name),
    factList(facts),
    el("p", { class: "hint" }, "Click an entity to see its contacts."),
    entityTable("Identity Providers", data.idps),
    entityTable("Service Providers", data.sps),
    entityTable("Other entities", data.others),
  ];
}

function factList(facts) {
  return el("dl", { class: "facts" },
    facts.filter(([, v]) => v !== null && v !== undefined && v !== "" &&
                            !(Array.isArray(v) && !v.length))
         .map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
}

// ------------------------------------------------------------ entity lookup

async function lookupEntity() {
  const id = searchInput.value.trim();
  if (id.length < 3) {
    message("Paste an entity ID, then click “Look up by entity id”.");
    searchInput.focus();
    return;
  }
  entityBtn.disabled = true;
  message("Looking up…");
  try {
    const data = await SS.lookupEntity(id);
    if (!data.ok) return message(data.error, "error");
    if (data.found) {
      openView(data.entity.name || "entity", () => entityDetails(data), { fresh: true });
    } else {
      openView("suggestions", () => entitySuggestions(data), { fresh: true });
    }
  } catch (err) {
    searchFailed(err);
  } finally {
    entityBtn.disabled = false;
  }
}

// Open an entity from a list (keeps the current views so Back works).
async function openEntity(id) {
  try {
    const data = await SS.lookupEntity(id);
    if (!data.ok || !data.found) return message(data.error || "Entity not found.", "error");
    openView(data.entity.name || "entity", () => entityDetails(data));
  } catch (err) {
    searchFailed(err);
  }
}

function entitySuggestions(data) {
  if (!data.total) {
    return [el("h2", {}, "No entity found"),
            el("p", { class: "message" },
              `No entity ID matches or contains “${data.query}”. Check the paste, or try a name search.`)];
  }
  return [
    el("h2", {}, "No exact match"),
    el("p", { class: "hint" },
      `${plural(data.total, "entity ID")} contain “${data.query}”` +
      (data.total > data.suggestions.length ? ` (showing ${data.suggestions.length})` : "") + ":"),
    el("ul", { class: "row-list" }, data.suggestions.map((s) =>
      el("li", {},
        el("button", { class: "row", type: "button", onclick: () => openEntity(s.id) },
          el("span", { class: "row-title mono" }, s.id),
          el("span", { class: "row-meta" },
            [s.name, s.roles.join("/"), s.org, s.federation].filter(Boolean).join(" · ")),
        )))),
  ];
}

function entityDetails(data) {
  const e = data.entity;
  const f = e.federation;

  const federation = el("div", {},
    el("div", {}, f.name + (f.country ? ` · ${f.country}` : "")),
    el("div", { class: "sub" },
      [f.registered ? "registered " + f.registered.slice(0, 10) : null,
       f.via ? "via " + f.via : "registered directly with InCommon"].filter(Boolean).join(" · ")),
    f.registrar ? el("div", { class: "sub mono" }, f.registrar) : null,
  );

  const sirtfi = e.sirtfi2 ? "Yes — Sirtfi v2" : e.sirtfi ? "Yes — Sirtfi (v1)" : "No";

  const facts = [
    ["Entity ID", el("span", { class: "with-copy" }, el("span", { class: "mono" }, e.id), copyButton(e.id))],
    ["Type", e.roles.map((r) => ({ IdP: "Identity Provider", SP: "Service Provider",
                                   AA: "Attribute Authority" }[r] || r)).join(", ")],
    ["Description", e.description],
    ["Organization", el("button", { class: "link", type: "button", onclick: () => openOrg(e.org.key) },
                       e.org.name || e.org.display)],
    ["Federation", federation],
    ["Sirtfi", sirtfi],
    ["Other assurance", e.certifications.join(", ")],
    ["Scopes", e.scopes.join(", ")],
    ["Information", webLink(e.info_url)],
    ["Privacy statement", webLink(e.privacy_url)],
    ["Entity categories", e.categories.join(" · ")],
    ["Supports categories", e.category_support.join(" · ")],
  ];

  return [
    el("h2", {}, e.name || e.id),
    el("div", { class: "row-meta heading-meta" },
      e.roles.map((r) => el("span", { class: "tag" }, r)),
      e.sirtfi || e.sirtfi2 ? sirtfiBadge(e) : el("span", { class: "tag" }, "No Sirtfi")),
    data.match === "loose"
      ? el("p", { class: "hint" }, `Closest match for “${data.query}” (ignoring case, http/https or a trailing slash).`)
      : null,
    factList(facts),
    el("h3", {}, `Contacts (${e.contacts.length})`),
    e.has_security_contact
      ? null
      : el("p", { class: "warning" },
          "No REFEDS security contact is published for this entity. " +
          "The technical contact is the usual fallback."),
    e.contacts.length
      ? el("div", { class: "contacts" }, e.contacts.map(contactCard))
      : el("p", { class: "message" }, "No contacts are listed in the metadata."),
  ];
}

function contactCard(c) {
  return el("div", { class: "contact" + (c.kind === "security" ? " security" : "") },
    el("div", { class: "contact-kind" }, c.label),
    el("div", { class: "contact-body" },
      el("div", { class: "contact-name" }, c.name || c.company || "(no name given)"),
      c.name && c.company ? el("div", { class: "sub" }, c.company) : null,
      c.emails.map((m) =>
        el("div", { class: "with-copy" },
          el("a", { href: "mailto:" + m }, m), copyButton(m))),
      c.phones.map((p) => el("div", {}, el("a", { href: "tel:" + p.replace(/[^+\d]/g, "") }, p))),
    ),
  );
}

// ------------------------------------------------------------ wiring

// Entity IDs look like URLs or URNs; names don't.
function looksLikeEntityId(text) {
  return /^\s*<?\s*(https?:\/\/|urn:)/i.test(text);
}

nameBtn.addEventListener("click", searchByName);
entityBtn.addEventListener("click", lookupEntity);
searchInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    looksLikeEntityId(searchInput.value) ? lookupEntity() : searchByName();
  }
});
