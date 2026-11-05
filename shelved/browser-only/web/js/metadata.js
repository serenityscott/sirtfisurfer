// Downloads the InCommon metadata aggregate straight into the browser and
// turns it into a compact search index (JavaScript twin of api/pull_metadata.py
// + the index builder in api/_md_index.py).
//
// InCommon's metadata service allows browsers to download it directly
// (it sends "Access-Control-Allow-Origin: *"), so no server is needed.
//
// The file is ~120 MB of XML (~24 MB on the wire, compressed). Rather than
// parse it all at once, we read it as it arrives, cut out one
// <EntityDescriptor> at a time, and parse each piece on its own. That keeps
// memory use modest and lets the progress bar show real progress.

(function (SS) {
  SS.SOURCE_NAME = "InCommon";
  SS.SOURCE_URL = "https://mdq.incommon.org/entities";

  const NS = {
    md: "urn:oasis:names:tc:SAML:2.0:metadata",
    mdui: "urn:oasis:names:tc:SAML:metadata:ui",
    mdrpi: "urn:oasis:names:tc:SAML:metadata:rpi",
    saml: "urn:oasis:names:tc:SAML:2.0:assertion",
    remd: "http://refeds.org/metadata",
    shibmd: "urn:mace:shibboleth:metadata:1.0",
    xml: "http://www.w3.org/XML/1998/namespace",
  };
  const ASSURANCE_CERT = "urn:oasis:names:tc:SAML:attribute:assurance-certification";
  const ENTITY_CATEGORY = "http://macedir.org/entity-category";
  const ENTITY_CATEGORY_SUPPORT = "http://macedir.org/entity-category-support";
  const SECURITY_CONTACT = "http://refeds.org/metadata/contactType/security";
  SS.SIRTFI = "https://refeds.org/sirtfi";
  SS.SIRTFI2 = "https://refeds.org/sirtfi2";
  const ROLES = { IDPSSODescriptor: "IdP", SPSSODescriptor: "SP", AttributeAuthorityDescriptor: "AA" };

  // Typical uncompressed:compressed ratio, used to estimate progress until we
  // know the real size from a previous pull.
  const TYPICAL_RATIO = 4.9;

  // ---------------------------------------------------------------- reading XML

  const text = (el) => (el ? (el.textContent || "").trim() : "");

  // Direct children of el with this namespace + local name.
  const kids = (el, ns, name) =>
    el ? Array.from(el.children).filter((c) => c.namespaceURI === ns && c.localName === name) : [];
  const kid = (el, ns, name) => kids(el, ns, name)[0] || null;
  // All descendants of el with this namespace + local name.
  const all = (el, ns, name) => Array.from(el.getElementsByTagNameNS(ns, name));

  // {lang: text}, keeping the first non-empty value per language.
  function byLang(elements) {
    const out = new Map();
    for (const el of elements) {
      const t = text(el);
      const lang = el.getAttributeNS(NS.xml, "lang") || el.getAttribute("xml:lang") || "";
      if (t && !out.has(lang)) out.set(lang, t);
    }
    return out;
  }
  // English if present, otherwise the first one.
  const pick = (m) => (m.size ? m.get("en") || m.values().next().value : "");
  const uniqueSorted = (arr) => Array.from(new Set(arr)).sort(SS.cmp);

  // Pull the fields Sirtfi Surfer needs out of one <EntityDescriptor>.
  function entityRecord(ed) {
    const roles = [], names = new Map(), descriptions = new Map(), infoUrls = new Map(),
          privacyUrls = new Map(), scopes = [];
    for (const child of ed.children) {
      const role = child.namespaceURI === NS.md && ROLES[child.localName];
      if (!role) continue;
      roles.push(role);
      for (const [target, tag] of [[names, "DisplayName"], [descriptions, "Description"],
                                   [infoUrls, "InformationURL"], [privacyUrls, "PrivacyStatementURL"]]) {
        for (const [lang, t] of byLang(all(child, NS.mdui, tag))) {
          if (!target.has(lang)) target.set(lang, t);
        }
      }
      for (const sc of all(child, NS.shibmd, "Scope")) if (text(sc)) scopes.push(text(sc));
    }

    const org = kid(ed, NS.md, "Organization");
    const orgNames = byLang(kids(org, NS.md, "OrganizationName"));
    const orgDisplay = byLang(kids(org, NS.md, "OrganizationDisplayName"));
    const orgUrl = byLang(kids(org, NS.md, "OrganizationURL"));

    const reg = kid(kid(ed, NS.md, "Extensions"), NS.mdrpi, "RegistrationInfo");
    const regPolicy = byLang(kids(reg, NS.mdrpi, "RegistrationPolicy"));

    const certs = [], categories = [], catSupport = [];
    for (const attr of all(ed, NS.saml, "Attribute")) {
      const values = kids(attr, NS.saml, "AttributeValue").map(text);
      const name = attr.getAttribute("Name");
      if (name === ASSURANCE_CERT) certs.push(...values);
      else if (name === ENTITY_CATEGORY) categories.push(...values);
      else if (name === ENTITY_CATEGORY_SUPPORT) catSupport.push(...values);
    }

    const contacts = kids(ed, NS.md, "ContactPerson").map((c) => ({
      type: c.getAttribute("contactType") || "",
      security: c.getAttributeNS(NS.remd, "contactType") === SECURITY_CONTACT,
      given: text(kid(c, NS.md, "GivenName")),
      surname: text(kid(c, NS.md, "SurName")),
      company: text(kid(c, NS.md, "Company")),
      emails: kids(c, NS.md, "EmailAddress").map(text).filter(Boolean),
      phones: kids(c, NS.md, "TelephoneNumber").map(text).filter(Boolean),
    }));

    return {
      id: ed.getAttribute("entityID") || "",
      roles,
      name: pick(names),
      description: pick(descriptions),
      info_url: pick(infoUrls),
      privacy_url: pick(privacyUrls),
      scopes: uniqueSorted(scopes),
      org: {
        name: pick(orgNames),
        display: pick(orgDisplay),
        url: pick(orgUrl),
        all_names: uniqueSorted([...orgNames.values(), ...orgDisplay.values()]),
      },
      registrar: reg ? reg.getAttribute("registrationAuthority") || "" : "",
      registered: reg ? reg.getAttribute("registrationInstant") || "" : "",
      registration_policy: pick(regPolicy),
      sirtfi: certs.includes(SS.SIRTFI),
      sirtfi2: certs.includes(SS.SIRTFI2),
      certifications: certs,
      categories,
      category_support: catSupport,
      contacts,
    };
  }

  // ---------------------------------------------------------------- download + parse

  const ROOT_RE = /<((?:[\w.\-]+:)?)EntitiesDescriptor\b[^>]*>/;
  const XMLNS_RE = /\sxmlns(?::[\w.\-]+)?\s*=\s*("[^"]*"|'[^']*')/g;
  const START_RE = /<(?:[\w.\-]+:)?EntityDescriptor[\s>]/g;
  const END_RE = /<\/(?:[\w.\-]+:)?EntityDescriptor\s*>/g;

  // Download the aggregate and build the index.
  // onProgress({phase, received, estimate, entities}) is called as it goes.
  // Returns {status, entities}. Throws on failure (nothing is replaced then).
  SS.pullMetadata = async function (url, onProgress, previousBytes) {
    const started = performance.now();
    onProgress({ phase: "connecting" });

    let res;
    try {
      res = await fetch(url, { cache: "no-store" });
    } catch (err) {
      throw new Error("Couldn't reach InCommon. Check your internet connection.");
    }
    if (!res.ok) throw new Error(`InCommon answered "${res.status} ${res.statusText}".`);

    const wire = Number(res.headers.get("content-length")) || 0;
    const estimate = previousBytes || (wire ? wire * TYPICAL_RATIO : 0);

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    const parser = new DOMParser();
    const entities = [];
    let buf = "", received = 0, rootNs = null, lastReport = 0;

    function parseEntity(xmlText) {
      const doc = parser.parseFromString(`<w${rootNs}>${xmlText}</w>`, "application/xml");
      const ed = doc.documentElement.firstElementChild;
      if (!ed || doc.getElementsByTagName("parsererror").length) {
        throw new Error("The download contains malformed metadata; kept the existing copy.");
      }
      entities.push(entityRecord(ed));
    }

    // Cut complete <EntityDescriptor>…</EntityDescriptor> pieces out of buf.
    function drain() {
      if (rootNs === null) {
        const m = ROOT_RE.exec(buf);
        if (!m) {
          if (buf.length > 200000) throw new Error("Download isn't SAML metadata; kept the existing copy.");
          return;
        }
        rootNs = (m[0].match(XMLNS_RE) || []).join("");
        buf = buf.slice(m.index + m[0].length);
      }
      let pos = 0;
      while (true) {
        START_RE.lastIndex = pos;
        const s = START_RE.exec(buf);
        if (!s) break;
        END_RE.lastIndex = s.index;
        const e = END_RE.exec(buf);
        if (!e) { pos = s.index; break; }
        parseEntity(buf.slice(s.index, e.index + e[0].length));
        pos = e.index + e[0].length;
      }
      buf = buf.slice(pos);
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      buf += decoder.decode(value, { stream: true });
      drain();
      const now = performance.now();
      if (now - lastReport > 150) {
        lastReport = now;
        onProgress({ phase: "downloading", received, estimate, entities: entities.length });
        await new Promise((r) => setTimeout(r, 0)); // let the page repaint
      }
    }
    buf += decoder.decode();
    drain();

    if (rootNs === null || entities.length === 0) {
      throw new Error("Download isn't SAML metadata; kept the existing copy.");
    }

    const status = {
      source: SS.SOURCE_NAME,
      url,
      pulled_at: new Date().toISOString(),
      bytes: received,                       // uncompressed size
      entity_count: entities.length,
      seconds: Math.round((performance.now() - started) / 100) / 10,
    };
    return { status, entities };
  };
})(window.SS = window.SS || {});
