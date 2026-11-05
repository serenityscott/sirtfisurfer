#!/usr/bin/env python3
"""Look up organizations by (part of) their name.

Web (the server calls handle() below):
    GET /api/lookup_name?q=chicago        organizations matching "chicago"
    GET /api/lookup_name?q=a@b.edu        entities whose contacts use that email
                                          (any query containing "@" is an email search)
    GET /api/lookup_name?org=<key>        one organization's details and entities

Command line:
    python3 api/lookup_name.py chicago
    python3 api/lookup_name.py security@uchicago.edu     (email search)
    python3 api/lookup_name.py @nih.gov                  (everyone at a domain)
    python3 api/lookup_name.py --org "university of chicago"

Matching is case- and accent-insensitive and works from the start of words, so
"nih" finds "Nihon University" but not "knihovna". It also checks:
  - acronyms of organization names   ("NIH" -> National Institutes of Health)
  - service/IdP display names        ("Booth" -> University of Chicago)
  - domain names in entity IDs       ("uchicago" -> University of Chicago)
"""

from pathlib import Path
import argparse
import importlib
import sys

# Shared helper in this folder. reload() picks up edits without restarting the server.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _md_index as mdi
importlib.reload(mdi)

MAX_RESULTS = 300

# Why an organization matched, best first (lower number = shown higher up).
# Name and acronym matches are the main results; service-name and domain
# matches are "other matches" (often vendors hosting a service for the org).
EXACT, ACRONYM, STARTS, WORD, SERVICE, DOMAIN = range(6)
PRIMARY = {EXACT, ACRONYM, STARTS, WORD}
REASONS = {
    EXACT: "name",
    ACRONYM: "acronym",
    STARTS: "name",
    WORD: "name",
    SERVICE: "service name",
    DOMAIN: "domain",
}


def group_by_org(entities):
    """{org key: [entities]}"""
    orgs = {}
    for e in entities:
        orgs.setdefault(mdi.org_key(e), []).append(e)
    return orgs


def _words_match(query_words, text):
    """Every query word starts some word of text, e.g. ['univ', 'chic'] vs 'University of Chicago'."""
    text_words = mdi.words(text)
    return all(any(w.startswith(q) for w in text_words) for q in query_words)


def match_rank(query, query_words, ents):
    """Best (lowest) match rank for an organization, or None if it doesn't match."""
    org_names = set()
    for e in ents:
        org_names.update(e["org"]["all_names"])
    folded = [" ".join(mdi.words(n)) for n in org_names]
    q = " ".join(query_words)

    if q in folded:
        return EXACT
    if len(query_words) == 1 and len(q) >= 2 and any(mdi.acronym(n) == q for n in org_names):
        return ACRONYM
    if any(n.startswith(q) for n in folded):
        return STARTS
    if any(_words_match(query_words, n) for n in org_names):
        return WORD
    if any(e["name"] and _words_match(query_words, e["name"]) for e in ents):
        return SERVICE
    if len(query_words) == 1 and any(any(h.startswith(q) for h in mdi.host_words(e["id"]))
                                     for e in ents):
        return DOMAIN
    return None


def org_summary(key, ents):
    first = ents[0]["org"]
    return {
        "key": key,
        "name": first["name"] or first["display"] or ents[0]["id"],
        "display": first["display"],
        "federations": sorted({mdi.federation_label(e["registrar"]) for e in ents} - {""}),
        "idps": sum("IdP" in e["roles"] for e in ents),
        "sps": sum("SP" in e["roles"] for e in ents),
        "entities": len(ents),
        "sirtfi": sum(e["sirtfi"] or e["sirtfi2"] for e in ents),
    }


def search(query):
    index = mdi.load_index()
    if index is None:
        return {"ok": False, "error": "No metadata yet. Pull Metadata first."}
    query_words = mdi.words(query)
    if not query_words or len("".join(query_words)) < 2:
        return {"ok": False, "error": "Type at least two letters to search."}

    hits = []
    for key, ents in group_by_org(index["entities"]).items():
        rank = match_rank(query, query_words, ents)
        if rank is not None:
            summary = org_summary(key, ents)
            summary["matched_on"] = REASONS[rank]
            summary["primary"] = rank in PRIMARY
            hits.append((rank, summary["name"].casefold(), summary))
    hits.sort(key=lambda h: (h[0], h[1]))
    return {
        "ok": True,
        "query": query,
        "total": len(hits),
        "truncated": len(hits) > MAX_RESULTS,
        "orgs": [h[2] for h in hits[:MAX_RESULTS]],
    }


def entity_brief(e):
    return {
        "id": e["id"],
        "name": e["name"],
        "roles": e["roles"],
        "sirtfi": e["sirtfi"],
        "sirtfi2": e["sirtfi2"],
        "federation": mdi.federation_label(e["registrar"]),
        "has_security_contact": any(c["security"] for c in e["contacts"]),
    }


def org_details(key):
    index = mdi.load_index()
    if index is None:
        return {"ok": False, "error": "No metadata yet. Pull Metadata first."}
    ents = group_by_org(index["entities"]).get(key)
    if not ents:
        return {"ok": False, "error": "Organization not found (has the metadata changed?)."}

    by_name = lambda e: ((e["name"] or e["id"]).casefold(), e["id"])
    summary = org_summary(key, ents)
    summary["url"] = next((e["org"]["url"] for e in ents if e["org"]["url"]), "")
    summary["other_names"] = sorted({n for e in ents for n in e["org"]["all_names"]}
                                    - {summary["name"]})
    return {
        "ok": True,
        "org": summary,
        "idps": [entity_brief(e) for e in sorted(ents, key=by_name) if "IdP" in e["roles"]],
        "sps": [entity_brief(e) for e in sorted(ents, key=by_name) if "SP" in e["roles"]],
        "others": [entity_brief(e) for e in sorted(ents, key=by_name)
                   if "IdP" not in e["roles"] and "SP" not in e["roles"]],
    }


# ---------------------------------------------------------------- search by email

MAX_EMAIL_ENTITIES = 300
CONTACT_ORDER = {"security": 0, "technical": 1, "administrative": 2, "support": 3,
                 "other": 4, "billing": 5}


def looks_like_email(text):
    """Anything with an @ is treated as an email search."""
    return "@" in text


def _clean_email(address):
    a = address.strip().lower()
    return a[7:] if a.startswith("mailto:") else a


def _email_matcher(query):
    """(how, test) for an email query.

      security@uchicago.edu  -> exact address
      @nih.gov               -> any address at that domain or a subdomain of it
      security@ / anything   -> addresses containing the text
    """
    q = _clean_email(query.strip().strip("<>\"'"))
    local, _, domain = q.partition("@")
    if local and domain:
        return "exact", q, (lambda a: a == q)
    if domain:  # starts with @
        return "domain", q, (lambda a: a.split("@", 1)[-1] == domain
                             or a.split("@", 1)[-1].endswith("." + domain))
    return "contains", q, (lambda a: q in a)


def search_email(query):
    """Organizations and entities whose contacts use a matching email address."""
    index = mdi.load_index()
    if index is None:
        return {"ok": False, "error": "No metadata yet. Pull Metadata first."}
    how, q, test = _email_matcher(query)
    if len(q.replace("@", "")) < 2:
        return {"ok": False, "error": "Type more of the email address to search."}

    def find(test):
        hits = []
        for e in index["entities"]:
            matches = []
            for c in e["contacts"]:
                for addr in c["emails"]:
                    a = _clean_email(addr)
                    if test(a):
                        kind = "security" if c["security"] else (c["type"] or "other")
                        name = " ".join(p for p in (c["given"], c["surname"]) if p)
                        matches.append({"email": a, "kind": kind, "label": kind.capitalize(),
                                        "name": name or c["company"]})
            if matches:
                matches.sort(key=lambda m: (CONTACT_ORDER.get(m["kind"], 9), m["email"]))
                hits.append((e, matches))
        return hits

    hits = find(test)
    if not hits and how == "exact":       # no exact match: fall back to "contains"
        how = "contains"
        hits = find(lambda a: q in a)

    # group by organization
    orgs = {}
    for e, matches in hits:
        key = mdi.org_key(e)
        org = orgs.setdefault(key, {
            "key": key,
            "name": e["org"]["name"] or e["org"]["display"] or e["id"],
            "federations": set(),
            "entities": [],
        })
        org["federations"].add(mdi.federation_label(e["registrar"]))
        org["entities"].append({
            "id": e["id"],
            "name": e["name"],
            "roles": e["roles"],
            "sirtfi": e["sirtfi"],
            "sirtfi2": e["sirtfi2"],
            "matches": matches,
        })
    org_list = sorted(orgs.values(), key=lambda o: o["name"].casefold())
    shown = 0
    for o in org_list:
        o["federations"] = sorted(o["federations"] - {""})
        o["entities"].sort(key=lambda x: ((x["name"] or x["id"]).casefold(), x["id"]))
        if shown >= MAX_EMAIL_ENTITIES:
            o["entities"] = []
        else:
            o["entities"] = o["entities"][:MAX_EMAIL_ENTITIES - shown]
            shown += len(o["entities"])
    org_list = [o for o in org_list if o["entities"]]
    return {
        "ok": True,
        "mode": "email",
        "query": query.strip(),
        "match": how,                       # exact / domain / contains
        "total_entities": len(hits),
        "total_orgs": len(orgs),
        "truncated": len(hits) > shown,
        "orgs": org_list,
    }


def handle(request):
    """Called by the server for /api/lookup_name."""
    q = request["query"]
    if "org" in q:
        return org_details(q["org"])
    text = q.get("q", "")
    if looks_like_email(text):
        return search_email(text)
    return search(text)


# ---------------------------------------------------------------- command line

def main():
    parser = argparse.ArgumentParser(description="Look up organizations by name or contact email.")
    parser.add_argument("query", nargs="?",
                        help="part of an organization name, or an email address / @domain")
    parser.add_argument("--org", help="show one organization (its key, as listed by a search)")
    args = parser.parse_args()

    if args.org:
        r = org_details(args.org)
        if not r["ok"]:
            sys.exit(r["error"])
        o = r["org"]
        print(f"{o['name']}  [{', '.join(o['federations'])}]  {o['url']}")
        for label, items in (("IdPs", r["idps"]), ("SPs", r["sps"]), ("Other", r["others"])):
            if items:
                print(f"\n{label} ({len(items)}):")
                for e in items:
                    flag = "Sirtfi " if e["sirtfi"] or e["sirtfi2"] else "       "
                    print(f"  {flag} {e['id']}   {e['name']}")
        return

    if not args.query:
        parser.error("give a name to search for, or --org")

    if looks_like_email(args.query):
        r = search_email(args.query)
        if not r["ok"]:
            sys.exit(r["error"])
        ne, no = r["total_entities"], r["total_orgs"]
        print(f"{ne} {'entity' if ne == 1 else 'entities'} in {no} "
              f"{'organization' if no == 1 else 'organizations'} "
              f"use {args.query!r} ({r['match']} match):")
        for o in r["orgs"]:
            print(f"\n  {o['name']}  [{', '.join(o['federations'])}]")
            for e in o["entities"]:
                roles = ", ".join(f"{m['label']} <{m['email']}>" for m in e["matches"])
                print(f"    {e['id']}   {e['name']}\n      as {roles}")
        return

    r = search(args.query)
    if not r["ok"]:
        sys.exit(r["error"])
    print(f"{r['total']} organizations match {args.query!r}:")
    for o in r["orgs"]:
        if not o["primary"] and not getattr(main, "_shown_other", False):
            print("  -- other matches (service names / domains) --")
            main._shown_other = True
        print(f"  {o['name']}  ({o['idps']} IdP, {o['sps']} SP; {', '.join(o['federations'])})"
              f"  [matched {o['matched_on']}]   key: {o['key']}")


if __name__ == "__main__":
    main()
