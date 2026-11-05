// Text helpers for searching and grouping (JavaScript twin of the helpers at
// the bottom of api/_md_index.py — keep the two in step).

(function (SS) {
  // Lowercase and strip accents, so "Plzen" matches "Plzeň".
  SS.fold = function (text) {
    return (text || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  };

  // Words made of letters and digits: "Ann & Robert H. Lurie" -> ["ann","robert","h","lurie"]
  SS.words = function (text) {
    return SS.fold(text).match(/[\p{L}\p{N}]+/gu) || [];
  };

  const STOPWORDS = new Set(["of", "the", "and", "for", "at", "in", "de", "la", "du",
                             "des", "der", "di", "da", "a", "an", "&"]);

  // "National Institutes of Health" -> "nih"; "University of Illinois Chicago" -> "uic"
  SS.acronym = function (text) {
    return SS.words(text).filter((w) => !STOPWORDS.has(w)).map((w) => w[0]).join("");
  };

  // "https://federationdev.nih.gov/FederationGateway" -> ["federationdev","nih","gov"]
  SS.hostWords = function (entityId) {
    let host = "";
    if (entityId.includes("://")) {
      try { host = new URL(entityId).hostname; } catch (e) { host = ""; }
    } else {
      host = entityId.split(":").pop();
    }
    return SS.fold(host).split(/[.\-]/).filter(Boolean);
  };

  // Entities are grouped into organizations by their (folded) organization name.
  SS.orgKey = function (e) {
    return SS.words(e.org.name || e.org.display || e.id).join(" ");
  };

  // "http://www.swamid.se/" -> "SWAMID (SUNET)" (see federations.js)
  SS.federationLabel = function (registrar) {
    return registrar ? SS.describeFederation(registrar).name : "";
  };

  // Python-style string comparison (by code point), for sorting the same way.
  SS.cmp = function (a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
  };
})(window.SS = window.SS || {});
