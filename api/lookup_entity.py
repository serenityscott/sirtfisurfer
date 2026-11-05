#!/usr/bin/env python3
"""Look up one entity by its entity ID.

Web (the server calls handle() below):
    GET /api/lookup_entity?id=<entity ID>

Command line:
    python3 api/lookup_entity.py https://login.example.edu/idp/shibboleth

Matching:
  1. Exact entity ID.
  2. Forgiving match for pasted text: ignores surrounding spaces/quotes/<>,
     upper/lower case, a trailing slash, and http vs https. Used only if it
     finds exactly one entity.
  3. Otherwise: up to 25 entity IDs containing the text, as suggestions.

Returns a description of the entity, the federation that registered it, and
all of its contacts (security contacts first).
"""

from pathlib import Path
import argparse
import importlib
import sys

# Shared helpers in this folder. reload() picks up edits without restarting the server.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _md_index as mdi
import _federations
importlib.reload(mdi)
importlib.reload(_federations)

MAX_SUGGESTIONS = 25

# Display order for contacts. Security contacts are contactType="other" plus
# remd:contactType=".../security"; they're shown first and labelled "Security".
CONTACT_ORDER = {"security": 0, "technical": 1, "administrative": 2, "support": 3,
                 "other": 4, "billing": 5}

# Short labels for common entity categories (anything else is shown as-is).
CATEGORY_LABELS = {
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
}


def _clean(text):
    return (text or "").strip().strip("\"'<>").strip()


def _loose(entity_id):
    """Comparison form for forgiving matches."""
    s = entity_id.strip().lower()
    for prefix in ("https://", "http://"):
        if s.startswith(prefix):
            s = s[len(prefix):]
    return s.rstrip("/")


def find(query, entities):
    """(entity, how) where how is 'exact' or 'loose'; or (None, suggestions)."""
    q = _clean(query)
    by_id = {e["id"]: e for e in entities}
    if q in by_id:
        return by_id[q], "exact"

    loose = _loose(q)
    candidates = [e for e in entities if _loose(e["id"]) == loose]
    if len(candidates) == 1:
        return candidates[0], "loose"

    needle = q.lower()
    suggestions = sorted(
        (e for e in entities if needle in e["id"].lower()),
        key=lambda e: (len(e["id"]), e["id"]),
    )
    return None, suggestions


def _contact(c):
    kind = "security" if c["security"] else (c["type"] or "other")
    name = " ".join(p for p in (c["given"], c["surname"]) if p)
    return {
        "kind": kind,
        "label": kind.capitalize(),
        "name": name,
        "company": c["company"],
        "emails": [e[7:] if e.lower().startswith("mailto:") else e for e in c["emails"]],
        "phones": [p[4:] if p.lower().startswith("tel:") else p for p in c["phones"]],
    }


def describe(e):
    """Everything the entity view shows."""
    contacts = sorted((_contact(c) for c in e["contacts"]),
                      key=lambda c: CONTACT_ORDER.get(c["kind"], 9))
    fed = _federations.describe(e["registrar"])
    return {
        "id": e["id"],
        "name": e["name"],
        "description": e.get("description", ""),
        "roles": e["roles"],
        "info_url": e.get("info_url", ""),
        "privacy_url": e.get("privacy_url", ""),
        "scopes": e.get("scopes", []),
        "org": {**e["org"], "key": mdi.org_key(e)},
        "federation": {
            **fed,
            "registered": e.get("registered", ""),
            "policy": e.get("registration_policy", ""),
            # Our copy comes from InCommon; anything InCommon didn't register
            # itself reached InCommon through eduGAIN.
            "via": "" if fed["name"] == "InCommon" else "eduGAIN → InCommon",
        },
        "sirtfi": e["sirtfi"],
        "sirtfi2": e["sirtfi2"],
        "certifications": [c for c in e["certifications"]
                           if c not in (mdi.SIRTFI, mdi.SIRTFI2)],
        "categories": [CATEGORY_LABELS.get(c, c) for c in e["categories"]],
        "category_support": [CATEGORY_LABELS.get(c, c) for c in e["category_support"]],
        "contacts": contacts,
        "has_security_contact": any(c["kind"] == "security" for c in contacts),
    }


def lookup(query):
    index = mdi.load_index()
    if index is None:
        return {"ok": False, "error": "No metadata yet. Pull Metadata first."}
    q = _clean(query)
    if len(q) < 3:
        return {"ok": False, "error": "Paste an entity ID (at least three characters)."}

    entity, how = find(q, index["entities"])
    if entity:
        return {"ok": True, "found": True, "query": q, "match": how, "entity": describe(entity)}
    return {
        "ok": True,
        "found": False,
        "query": q,
        "total": len(how),
        "suggestions": [{"id": e["id"], "name": e["name"], "roles": e["roles"],
                         "org": e["org"]["name"],
                         "federation": mdi.federation_label(e["registrar"])}
                        for e in how[:MAX_SUGGESTIONS]],
    }


def handle(request):
    """Called by the server for /api/lookup_entity."""
    return lookup(request["query"].get("id", ""))


# ---------------------------------------------------------------- command line

def main():
    parser = argparse.ArgumentParser(description="Look up an entity by entity ID.")
    parser.add_argument("entity_id")
    args = parser.parse_args()

    r = lookup(args.entity_id)
    if not r["ok"]:
        sys.exit(r["error"])
    if not r["found"]:
        print(f"No entity with that ID. {r['total']} entity IDs contain it"
              + (":" if r["total"] else "."))
        for s in r["suggestions"]:
            print(f"  {s['id']}   {s['name']}  ({s['org']})")
        return

    e = r["entity"]
    f = e["federation"]
    print(f"{e['name'] or e['id']}  [{'/'.join(e['roles'])}]")
    print(f"  Entity ID:    {e['id']}" + ("   (matched loosely)" if r["match"] == "loose" else ""))
    print(f"  Organization: {e['org']['name']}")
    print(f"  Federation:   {f['name']}" + (f" ({f['country']})" if f["country"] else "")
          + (f", via {f['via']}" if f["via"] else ""))
    print(f"  Sirtfi:       {'v2' if e['sirtfi2'] else 'yes' if e['sirtfi'] else 'no'}")
    if e["description"]:
        print(f"  Description:  {e['description']}")
    print(f"\nContacts ({len(e['contacts'])}):")
    for c in e["contacts"]:
        who = c["name"] or c["company"] or "(no name)"
        print(f"  {c['label']:<15} {who:<35} {', '.join(c['emails'])}")
    if not e["has_security_contact"]:
        print("  (no REFEDS security contact published)")


if __name__ == "__main__":
    main()
