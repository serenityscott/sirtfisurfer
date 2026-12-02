"""Shared helper: turns the big metadata file into a compact searchable index.

Not a web endpoint (the server only runs api/ scripts whose names start with a
letter). Other api/ scripts import it.

The index lives in metadata/index.json.gz and holds, per entity, just the
fields Sirtfi Surfer needs. It is rebuilt automatically whenever the metadata
file is newer than the index (e.g. after a pull).
"""

from pathlib import Path
from urllib.parse import urlsplit
import gzip
import json
import os
import re
import unicodedata
import importlib
import sys
import time
import xml.etree.ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _federations
importlib.reload(_federations)  # pick up edits to the name table without a restart

PROJECT_DIR = Path(__file__).resolve().parent.parent
METADATA_DIR = PROJECT_DIR / "metadata"
METADATA_FILE = METADATA_DIR / "incommon-metadata.xml.gz"
INDEX_FILE = METADATA_DIR / "index.json.gz"
INDEX_VERSION = 2  # bump when the index format changes, to force a rebuild

# XML namespaces used in SAML metadata
MD = "{urn:oasis:names:tc:SAML:2.0:metadata}"
MDUI = "{urn:oasis:names:tc:SAML:metadata:ui}"
MDRPI = "{urn:oasis:names:tc:SAML:metadata:rpi}"
MDATTR = "{urn:oasis:names:tc:SAML:metadata:attribute}"
SAML = "{urn:oasis:names:tc:SAML:2.0:assertion}"
REMD_TYPE = "{http://refeds.org/metadata}contactType"
SHIBMD = "{urn:mace:shibboleth:metadata:1.0}"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"

ASSURANCE_CERT = "urn:oasis:names:tc:SAML:attribute:assurance-certification"
ENTITY_CATEGORY = "http://macedir.org/entity-category"
ENTITY_CATEGORY_SUPPORT = "http://macedir.org/entity-category-support"
SIRTFI = "https://refeds.org/sirtfi"
SIRTFI2 = "https://refeds.org/sirtfi2"
SECURITY_CONTACT = "http://refeds.org/metadata/contactType/security"

ROLES = {
    MD + "IDPSSODescriptor": "IdP",
    MD + "SPSSODescriptor": "SP",
    MD + "AttributeAuthorityDescriptor": "AA",
}


# ---------------------------------------------------------------- building

def _text(el):
    return (el.text or "").strip() if el is not None else ""


def _by_lang(elements):
    """{lang: text} for a list of language-tagged elements."""
    out = {}
    for el in elements:
        t = _text(el)
        if t:
            out.setdefault(el.get(XML_LANG, ""), t)
    return out


def _pick(by_lang):
    """English if present, otherwise the first one."""
    if not by_lang:
        return ""
    return by_lang.get("en") or next(iter(by_lang.values()))


def _entity_record(ed):
    """Pull the fields we care about out of one <EntityDescriptor>."""
    roles, names, descriptions, info_urls, privacy_urls, scopes = [], {}, {}, {}, {}, []
    for child in ed:
        role = ROLES.get(child.tag)
        if role:
            roles.append(role)
            # mdui elements live inside each role; keep the first value per language
            for target, tag in ((names, "DisplayName"), (descriptions, "Description"),
                                (info_urls, "InformationURL"),
                                (privacy_urls, "PrivacyStatementURL")):
                for lang, text in _by_lang(child.iter(MDUI + tag)).items():
                    target.setdefault(lang, text)
            scopes += [_text(sc) for sc in child.iter(SHIBMD + "Scope") if _text(sc)]

    org_el = ed.find(MD + "Organization")
    org_names = _by_lang(org_el.findall(MD + "OrganizationName")) if org_el is not None else {}
    org_display = _by_lang(org_el.findall(MD + "OrganizationDisplayName")) if org_el is not None else {}
    org_url = _by_lang(org_el.findall(MD + "OrganizationURL")) if org_el is not None else {}

    reg = ed.find(f"{MD}Extensions/{MDRPI}RegistrationInfo")
    reg_policy = _by_lang(reg.findall(MDRPI + "RegistrationPolicy")) if reg is not None else {}

    certs, categories, cat_support = [], [], []
    for attr in ed.iter(SAML + "Attribute"):
        values = [_text(v) for v in attr.findall(SAML + "AttributeValue")]
        name = attr.get("Name")
        if name == ASSURANCE_CERT:
            certs += values
        elif name == ENTITY_CATEGORY:
            categories += values
        elif name == ENTITY_CATEGORY_SUPPORT:
            cat_support += values

    contacts = []
    for c in ed.findall(MD + "ContactPerson"):
        contacts.append({
            "type": c.get("contactType", ""),
            "security": c.get(REMD_TYPE) == SECURITY_CONTACT,
            "given": _text(c.find(MD + "GivenName")),
            "surname": _text(c.find(MD + "SurName")),
            "company": _text(c.find(MD + "Company")),
            "emails": [_text(e) for e in c.findall(MD + "EmailAddress") if _text(e)],
            "phones": [_text(p) for p in c.findall(MD + "TelephoneNumber") if _text(p)],
        })

    return {
        "id": ed.get("entityID", ""),
        "roles": roles,
        "name": _pick(names),
        "description": _pick(descriptions),
        "info_url": _pick(info_urls),
        "privacy_url": _pick(privacy_urls),
        "scopes": sorted(set(scopes)),
        "org": {
            "name": _pick(org_names),
            "display": _pick(org_display),
            "url": _pick(org_url),
            "all_names": sorted(set(org_names.values()) | set(org_display.values())),
        },
        "registrar": reg.get("registrationAuthority", "") if reg is not None else "",
        "registered": reg.get("registrationInstant", "") if reg is not None else "",
        "registration_policy": _pick(reg_policy),
        "sirtfi": SIRTFI in certs,
        "sirtfi2": SIRTFI2 in certs,
        "certifications": certs,
        "categories": categories,
        "category_support": cat_support,
        "contacts": contacts,
    }


def replace_file(src, dst, attempts=10):
    """os.replace(src, dst), retrying briefly if Windows says the file is in use.

    On Windows, replacing a file fails with PermissionError while another
    process or thread has it open, even for a moment (the page polling
    progress, a lookup reading the index, antivirus, OneDrive). macOS and
    Linux never hit this, so there the first attempt always succeeds.
    """
    for attempt in range(attempts):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if attempt == attempts - 1:
                raise
            time.sleep(0.05 * (attempt + 1))  # 0.05s, 0.1s, ... about 2.25s in all


def _fingerprint():
    st = METADATA_FILE.stat()
    return {"version": INDEX_VERSION, "mtime_ns": st.st_mtime_ns, "size": st.st_size}


def build_index():
    """Parse the metadata file and write metadata/index.json.gz. Returns the index."""
    entities = []
    with gzip.open(METADATA_FILE, "rb") as f:
        for _, el in ET.iterparse(f, events=("end",)):
            if el.tag == MD + "EntityDescriptor":
                entities.append(_entity_record(el))
                el.clear()  # free memory as we go
    index = {"source": _fingerprint(), "entities": entities}
    tmp = INDEX_FILE.with_name(INDEX_FILE.name + ".tmp")
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=6) as out:
        json.dump(index, out, separators=(",", ":"))
    replace_file(tmp, INDEX_FILE)
    return index


def load_index():
    """The index, rebuilding it first if the metadata has changed. None if no metadata."""
    if not METADATA_FILE.is_file():
        return None
    if INDEX_FILE.is_file():
        try:
            with gzip.open(INDEX_FILE, "rt", encoding="utf-8") as f:
                index = json.load(f)
            if index.get("source") == _fingerprint():
                return index
        except (OSError, ValueError):
            pass  # unreadable index: rebuild below
    return build_index()


# ---------------------------------------------------------------- helpers for searching/display

def fold(text):
    """Lowercase and strip accents, so 'Plzen' matches 'Plzeň'."""
    text = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in text if not unicodedata.combining(ch)).casefold()


WORD = re.compile(r"[^\W_]+")
STOPWORDS = {"of", "the", "and", "for", "at", "in", "de", "la", "du", "des", "der", "di", "da", "a", "an", "&"}


def words(text):
    return WORD.findall(fold(text))


def acronym(text):
    """'National Institutes of Health' -> 'nih'; 'University of Illinois Chicago' -> 'uic'."""
    return "".join(w[0] for w in words(text) if w not in STOPWORDS)


def host_words(entity_id):
    """'https://federationdev.nih.gov/FederationGateway' -> ['federationdev', 'nih', 'gov']."""
    host = urlsplit(entity_id).hostname if "://" in entity_id else entity_id.split(":")[-1]
    return [w for w in re.split(r"[.\-]", fold(host or "")) if w]


def org_key(entity):
    """Entities are grouped into organizations by their (folded) organization name."""
    return " ".join(words(entity["org"]["name"] or entity["org"]["display"] or entity["id"]))


def federation_label(registrar):
    """'http://www.swamid.se/' -> 'SWAMID (SUNET)' (see _federations.py)."""
    if not registrar:
        return ""
    return _federations.describe(registrar)["name"]
