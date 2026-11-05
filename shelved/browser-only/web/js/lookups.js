// Searches over the in-browser index (JavaScript twin of api/lookup_name.py
// and api/lookup_entity.py). Each function returns the same shape of answer
// the Python versions return, so the page code doesn't care which ran.
//
//   SS.searchName(q)      organizations by name (or, if q contains "@", by email)
//   SS.orgDetails(key)    one organization and its IdPs / SPs
//   SS.lookupEntity(id)   one entity by entity ID, with contacts

(function (SS) {
  const MAX_RESULTS = 300;
  const MAX_EMAIL_ENTITIES = 300;
  const MAX_SUGGESTIONS = 25;
  const NO_DATA = { ok: false, error: "No metadata yet. Pull Metadata first." };

  // ---------------------------------------------------------------- the loaded index

  let db = null; // { entities, orgs: Map(key -> [entities]), byId: Map }

  // Install a freshly loaded/pulled index.
  SS.setIndex = function (data) {
    const orgs = new Map(), byId = new Map();
    for (const e of data.entities) {
      const key = SS.orgKey(e);
      if (!orgs.has(key)) orgs.set(key, []);
      orgs.get(key).push(e);
      byId.set(e.id, e);
    }
    db = { entities: data.entities, orgs, byId };
  };

  // Lookups wait for the saved index to finish loading (see app.js).
  const ready = () => (SS.ready || Promise.resolve()).then(() => db);

  // ---------------------------------------------------------------- search by name

  // Why an organization matched, best first. Name/acronym matches are the main
  // results; service-name and domain matches are "other matches".
  const EXACT = 0, ACRONYM = 1, STARTS = 2, WORD = 3, SERVICE = 4, DOMAIN = 5;
  const REASONS = ["name", "acronym", "name", "name", "service name", "domain"];

  // Every query word starts some word of text: ["univ","chic"] vs "University of Chicago"
  function wordsMatch(queryWords, text) {
    const textWords = SS.words(text);
    return queryWords.every((q) => textWords.some((w) => w.startsWith(q)));
  }

  function matchRank(queryWords, ents) {
    const orgNames = new Set();
    for (const e of ents) for (const n of e.org.all_names) orgNames.add(n);
    const names = Array.from(orgNames);
    const folded = names.map((n) => SS.words(n).join(" "));
    const q = queryWords.join(" ");

    if (folded.includes(q)) return EXACT;
    if (queryWords.length === 1 && q.length >= 2 && names.some((n) => SS.acronym(n) === q)) return ACRONYM;
    if (folded.some((n) => n.startsWith(q))) return STARTS;
    if (names.some((n) => wordsMatch(queryWords, n))) return WORD;
    if (ents.some((e) => e.name && wordsMatch(queryWords, e.name))) return SERVICE;
    if (queryWords.length === 1 &&
        ents.some((e) => SS.hostWords(e.id).some((h) => h.startsWith(q)))) return DOMAIN;
    return null;
  }

  function orgSummary(key, ents) {
    const first = ents[0].org;
    const feds = new Set(ents.map((e) => SS.federationLabel(e.registrar)));
    feds.delete("");
    return {
      key,
      name: first.name || first.display || ents[0].id,
      display: first.display,
      federations: Array.from(feds).sort(SS.cmp),
      idps: ents.filter((e) => e.roles.includes("IdP")).length,
      sps: ents.filter((e) => e.roles.includes("SP")).length,
      entities: ents.length,
      sirtfi: ents.filter((e) => e.sirtfi || e.sirtfi2).length,
    };
  }

  SS.searchName = async function (query) {
    if (!(await ready())) return NO_DATA;
    if (query.includes("@")) return searchEmail(query);

    const queryWords = SS.words(query);
    if (!queryWords.length || queryWords.join("").length < 2) {
      return { ok: false, error: "Type at least two letters to search." };
    }
    const hits = [];
    for (const [key, ents] of db.orgs) {
      const rank = matchRank(queryWords, ents);
      if (rank === null) continue;
      const summary = orgSummary(key, ents);
      summary.matched_on = REASONS[rank];
      summary.primary = rank <= WORD;
      hits.push([rank, summary.name.toLowerCase(), summary]);
    }
    hits.sort((a, b) => a[0] - b[0] || SS.cmp(a[1], b[1]));
    return {
      ok: true,
      query,
      total: hits.length,
      truncated: hits.length > MAX_RESULTS,
      orgs: hits.slice(0, MAX_RESULTS).map((h) => h[2]),
    };
  };

  // ---------------------------------------------------------------- search by email

  const CONTACT_ORDER = { security: 0, technical: 1, administrative: 2, support: 3, other: 4, billing: 5 };
  const order = (kind) => (kind in CONTACT_ORDER ? CONTACT_ORDER[kind] : 9);
  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

  function cleanEmail(address) {
    const a = address.trim().toLowerCase();
    return a.startsWith("mailto:") ? a.slice(7) : a;
  }

  //   security@uchicago.edu -> exact address
  //   @nih.gov              -> any address at that domain or a subdomain of it
  //   security@ / anything  -> addresses containing the text
  function emailMatcher(query) {
    const q = cleanEmail(query.trim().replace(/^[<>"']+|[<>"']+$/g, ""));
    const at = q.indexOf("@");
    const local = at >= 0 ? q.slice(0, at) : q;
    const domain = at >= 0 ? q.slice(at + 1) : "";
    if (local && domain) return ["exact", q, (a) => a === q];
    if (domain) {
      return ["domain", q, (a) => {
        const d = a.split("@").pop();
        return d === domain || d.endsWith("." + domain);
      }];
    }
    return ["contains", q, (a) => a.includes(q)];
  }

  function searchEmail(query) {
    let [how, q, test] = emailMatcher(query);
    if (q.replace(/@/g, "").length < 2) {
      return { ok: false, error: "Type more of the email address to search." };
    }

    function find(test) {
      const hits = [];
      for (const e of db.entities) {
        const matches = [];
        for (const c of e.contacts) {
          for (const addr of c.emails) {
            const a = cleanEmail(addr);
            if (!test(a)) continue;
            const kind = c.security ? "security" : (c.type || "other");
            const name = [c.given, c.surname].filter(Boolean).join(" ");
            matches.push({ email: a, kind, label: capitalize(kind), name: name || c.company });
          }
        }
        if (matches.length) {
          matches.sort((x, y) => order(x.kind) - order(y.kind) || SS.cmp(x.email, y.email));
          hits.push([e, matches]);
        }
      }
      return hits;
    }

    let hits = find(test);
    if (!hits.length && how === "exact") {       // no exact match: fall back to "contains"
      how = "contains";
      hits = find((a) => a.includes(q));
    }

    const orgs = new Map();
    for (const [e, matches] of hits) {
      const key = SS.orgKey(e);
      if (!orgs.has(key)) {
        orgs.set(key, { key, name: e.org.name || e.org.display || e.id,
                        federations: new Set(), entities: [] });
      }
      const org = orgs.get(key);
      org.federations.add(SS.federationLabel(e.registrar));
      org.entities.push({ id: e.id, name: e.name, roles: e.roles,
                          sirtfi: e.sirtfi, sirtfi2: e.sirtfi2, matches });
    }
    const orgList = Array.from(orgs.values())
      .sort((a, b) => SS.cmp(a.name.toLowerCase(), b.name.toLowerCase()));
    let shown = 0;
    for (const o of orgList) {
      o.federations.delete("");
      o.federations = Array.from(o.federations).sort(SS.cmp);
      o.entities.sort((a, b) => SS.cmp((a.name || a.id).toLowerCase(), (b.name || b.id).toLowerCase())
                                || SS.cmp(a.id, b.id));
      o.entities = o.entities.slice(0, Math.max(0, MAX_EMAIL_ENTITIES - shown));
      shown += o.entities.length;
    }
    return {
      ok: true,
      mode: "email",
      query: query.trim(),
      match: how,
      total_entities: hits.length,
      total_orgs: orgs.size,
      truncated: hits.length > shown,
      orgs: orgList.filter((o) => o.entities.length),
    };
  }

  // ---------------------------------------------------------------- organization details

  function entityBrief(e) {
    return {
      id: e.id, name: e.name, roles: e.roles, sirtfi: e.sirtfi, sirtfi2: e.sirtfi2,
      federation: SS.federationLabel(e.registrar),
      has_security_contact: e.contacts.some((c) => c.security),
    };
  }

  SS.orgDetails = async function (key) {
    if (!(await ready())) return NO_DATA;
    const ents = db.orgs.get(key);
    if (!ents) return { ok: false, error: "Organization not found (has the metadata changed?)." };

    const byName = (a, b) => SS.cmp((a.name || a.id).toLowerCase(), (b.name || b.id).toLowerCase())
                             || SS.cmp(a.id, b.id);
    const sorted = ents.slice().sort(byName);
    const summary = orgSummary(key, ents);
    summary.url = (ents.find((e) => e.org.url) || { org: { url: "" } }).org.url;
    const names = new Set();
    for (const e of ents) for (const n of e.org.all_names) names.add(n);
    names.delete(summary.name);
    summary.other_names = Array.from(names).sort(SS.cmp);
    return {
      ok: true,
      org: summary,
      idps: sorted.filter((e) => e.roles.includes("IdP")).map(entityBrief),
      sps: sorted.filter((e) => e.roles.includes("SP")).map(entityBrief),
      others: sorted.filter((e) => !e.roles.includes("IdP") && !e.roles.includes("SP")).map(entityBrief),
    };
  };

  // ---------------------------------------------------------------- entity lookup

  const CATEGORY_LABELS = {
    "http://refeds.org/category/research-and-scholarship": "REFEDS Research & Scholarship",
    "http://id.incommon.org/category/research-and-scholarship": "InCommon Research & Scholarship",
    "https://refeds.org/category/personalized": "REFEDS Personalized Access",
    "https://refeds.org/category/pseudonymous": "REFEDS Pseudonymous Access",
    "https://refeds.org/category/anonymous": "REFEDS Anonymous Access",
    "https://refeds.org/category/code-of-conduct/v2": "GÉANT Code of Conduct v2",
    "http://www.geant.net/uri/dataprotection-code-of-conduct/v1": "GÉANT Code of Conduct v1",
    "http://refeds.org/category/hide-from-discovery": "Hide from discovery",
    "http://id.incommon.org/category/registered-by-incommon": "Registered by InCommon",
    "https://myacademicid.org/entity-categories/esi": "European Student Identifier",
  };
  const label = (c) => CATEGORY_LABELS[c] || c;

  const clean = (text) => (text || "").trim().replace(/^["'<>]+|["'<>]+$/g, "").trim();

  // Comparison form for forgiving matches (case, http/https, trailing slash).
  function loose(entityId) {
    let s = entityId.trim().toLowerCase();
    for (const prefix of ["https://", "http://"]) {
      if (s.startsWith(prefix)) s = s.slice(prefix.length);
    }
    return s.replace(/\/+$/, "");
  }

  function contact(c) {
    const kind = c.security ? "security" : (c.type || "other");
    return {
      kind,
      label: capitalize(kind),
      name: [c.given, c.surname].filter(Boolean).join(" "),
      company: c.company,
      emails: c.emails.map((e) => (e.toLowerCase().startsWith("mailto:") ? e.slice(7) : e)),
      phones: c.phones.map((p) => (p.toLowerCase().startsWith("tel:") ? p.slice(4) : p)),
    };
  }

  function describe(e) {
    const contacts = e.contacts.map(contact)
      .map((c, i) => [c, i]).sort((a, b) => order(a[0].kind) - order(b[0].kind) || a[1] - b[1])
      .map((x) => x[0]);
    const fed = SS.describeFederation(e.registrar);
    return {
      id: e.id,
      name: e.name,
      description: e.description || "",
      roles: e.roles,
      info_url: e.info_url || "",
      privacy_url: e.privacy_url || "",
      scopes: e.scopes || [],
      org: Object.assign({}, e.org, { key: SS.orgKey(e) }),
      federation: Object.assign({}, fed, {
        registered: e.registered || "",
        policy: e.registration_policy || "",
        // Our copy comes from InCommon; anything InCommon didn't register
        // itself reached InCommon through eduGAIN.
        via: fed.name === "InCommon" ? "" : "eduGAIN → InCommon",
      }),
      sirtfi: e.sirtfi,
      sirtfi2: e.sirtfi2,
      certifications: e.certifications.filter((c) => c !== SS.SIRTFI && c !== SS.SIRTFI2),
      categories: e.categories.map(label),
      category_support: e.category_support.map(label),
      contacts,
      has_security_contact: contacts.some((c) => c.kind === "security"),
    };
  }

  SS.lookupEntity = async function (query) {
    if (!(await ready())) return NO_DATA;
    const q = clean(query);
    if (q.length < 3) return { ok: false, error: "Paste an entity ID (at least three characters)." };

    if (db.byId.has(q)) return { ok: true, found: true, query: q, match: "exact", entity: describe(db.byId.get(q)) };

    const l = loose(q);
    const candidates = db.entities.filter((e) => loose(e.id) === l);
    if (candidates.length === 1) {
      return { ok: true, found: true, query: q, match: "loose", entity: describe(candidates[0]) };
    }

    const needle = q.toLowerCase();
    const suggestions = db.entities.filter((e) => e.id.toLowerCase().includes(needle))
      .sort((a, b) => a.id.length - b.id.length || SS.cmp(a.id, b.id));
    return {
      ok: true,
      found: false,
      query: q,
      total: suggestions.length,
      suggestions: suggestions.slice(0, MAX_SUGGESTIONS).map((e) => ({
        id: e.id, name: e.name, roles: e.roles, org: e.org.name,
        federation: SS.federationLabel(e.registrar),
      })),
    };
  };
})(window.SS = window.SS || {});
