#!/usr/bin/env python3
"""Download a fresh copy of the InCommon metadata aggregate.

The aggregate contains InCommon's own entities plus the eduGAIN entities
InCommon imports. Each run replaces the local copy completely.

Saves into the project's metadata/ folder (created if missing):
    metadata/incommon-metadata.xml.gz   the metadata itself, gzip-compressed
                                        (open in Python with gzip.open())
    metadata/status.json                when it was pulled, from where, size, entity count
    metadata/progress.json              live progress while a pull is running

Command line:
    python3 api/pull_metadata.py
    python3 api/pull_metadata.py --url <other aggregate URL>

From the web page (the server calls handle() below):
    POST /api/pull_metadata             start a pull; answers when it finishes
    GET  /api/pull_metadata             what's stored locally
    GET  /api/pull_metadata?progress=1  live progress of a running pull
"""

from datetime import datetime, timezone
from pathlib import Path
import argparse
import gzip
import json
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
import zlib
import importlib

# Shared index helper in this folder. reload() picks up edits without restarting the server.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _md_index as mdi
importlib.reload(mdi)

# InCommon's metadata service: /entities returns the full aggregate (all entities).
SOURCE_NAME = "InCommon"
SOURCE_URL = "https://mdq.incommon.org/entities"

PROJECT_DIR = Path(__file__).resolve().parent.parent
METADATA_DIR = PROJECT_DIR / "metadata"
METADATA_FILE = METADATA_DIR / "incommon-metadata.xml.gz"
STATUS_FILE = METADATA_DIR / "status.json"
PROGRESS_FILE = METADATA_DIR / "progress.json"

CHUNK = 256 * 1024          # read up to 256 KB at a time (whatever has arrived)
PROGRESS_EVERY = 0.25       # seconds between progress-file updates
STALE_AFTER = 30            # a "running" progress file older than this is from a crashed pull
RUNNING_PHASES = ("connecting", "downloading", "verifying", "indexing")
MD_ENTITY = "{urn:oasis:names:tc:SAML:2.0:metadata}EntityDescriptor"


# ---------------------------------------------------------------- progress

class Progress:
    """Records how far a pull has got, in metadata/progress.json.

    The web page polls this file (through handle()) to draw its progress bar.
    The file is written via a temp file + rename so a reader never sees half of it.
    """

    def __init__(self, url, echo=None):
        self.info = {"phase": "connecting", "url": url,
                     "received": 0,      # bytes downloaded so far (compressed, if the server compresses)
                     "total": None,      # total bytes expected, if the server says
                     "bytes": 0,         # uncompressed metadata size so far
                     "started": time.time()}
        self.echo = echo                 # optional function for command-line output
        self._last = 0.0
        self.write(force=True)

    def update(self, force=False, **changes):
        self.info.update(changes)
        self.write(force)

    def write(self, force=False):
        now = time.time()
        if not force and now - self._last < PROGRESS_EVERY:
            return
        self._last = now
        self.info["updated"] = now
        tmp = PROGRESS_FILE.with_name(PROGRESS_FILE.name + ".tmp")
        tmp.write_text(json.dumps(self.info))
        try:
            mdi.replace_file(tmp, PROGRESS_FILE)
        except PermissionError:
            pass  # file still busy (Windows): skip this update; the next one will land
        if self.echo:
            self.echo(self.info)


def read_progress():
    """Progress of the current (or most recent) pull, or {"phase": "idle"}."""
    try:
        info = json.loads(PROGRESS_FILE.read_text())
    except (OSError, ValueError):
        return {"phase": "idle"}
    running = info.get("phase") in RUNNING_PHASES
    if running and time.time() - info.get("updated", 0) > STALE_AFTER:
        info["phase"] = "error"
        info["error"] = "The previous pull stopped unexpectedly."
    return info


def pull_running():
    return read_progress().get("phase") in RUNNING_PHASES


# ---------------------------------------------------------------- pull

def pull(url=SOURCE_URL, echo=None):
    """Download the aggregate and replace the local copy. Returns the new status dict.

    The download goes to a temporary file first; the existing copy is only
    replaced once the new one has downloaded fully and checks out as SAML metadata.
    """
    METADATA_DIR.mkdir(exist_ok=True)  # first run: create metadata/
    tmp_file = METADATA_FILE.with_name(METADATA_FILE.name + ".download")
    progress = Progress(url, echo)

    req = urllib.request.Request(url, headers={
        "Accept": "application/samlmetadata+xml, application/xml;q=0.9",
        "Accept-Encoding": "gzip",  # much smaller over the wire
        "User-Agent": "SirtfiSurfer/0.1",
    })
    started = time.monotonic()
    received = 0  # bytes off the wire
    size = 0      # uncompressed size of the metadata

    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            length = resp.headers.get("Content-Length")
            progress.update(force=True, phase="downloading",
                            total=int(length) if length and length.isdigit() else None)

            if resp.headers.get("Content-Encoding", "").lower() == "gzip":
                # Server sent it gzip-compressed: save those bytes as-is, and
                # decompress on the side only to measure the real size.
                gunzip = zlib.decompressobj(16 + zlib.MAX_WBITS)
                with open(tmp_file, "wb") as out:
                    for chunk in iter(lambda: resp.read1(CHUNK), b""):
                        out.write(chunk)
                        received += len(chunk)
                        size += len(gunzip.decompress(chunk))
                        progress.update(received=received, bytes=size)
                    size += len(gunzip.flush())
            else:
                # Server sent plain XML: compress it ourselves as we save.
                with gzip.open(tmp_file, "wb", compresslevel=6) as out:
                    for chunk in iter(lambda: resp.read1(CHUNK), b""):
                        out.write(chunk)
                        received += len(chunk)
                        size = received
                        progress.update(received=received, bytes=size)

        # Check it's well-formed SAML metadata (and count entities) before
        # replacing the existing good copy.
        progress.update(force=True, phase="verifying", received=received, bytes=size)
        entity_count = count_entities(tmp_file)
    except Exception as exc:
        tmp_file.unlink(missing_ok=True)
        progress.update(force=True, phase="error", error=friendly_error(exc))
        raise

    mdi.replace_file(tmp_file, METADATA_FILE)  # atomic swap: old copy out, new copy in

    status = {
        "source": SOURCE_NAME,
        "url": url,
        "pulled_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "bytes": size,                               # uncompressed
        "file_bytes": METADATA_FILE.stat().st_size,  # on disk, compressed
        "entity_count": entity_count,
        "seconds": round(time.monotonic() - started, 1),
    }
    STATUS_FILE.write_text(json.dumps(status, indent=2))

    # Build the search index now, so the first lookup is instant. If this
    # fails the pull still counts: lookups rebuild the index on their own.
    progress.update(force=True, phase="indexing")
    try:
        mdi.build_index()
    except Exception as exc:
        print(f"Index build failed (lookups will retry): {exc}", file=sys.stderr)
    progress.update(force=True, phase="done")
    return status


def count_entities(path):
    """Parse the gzip file as XML and count EntityDescriptor elements.

    Raises an error if the file isn't well-formed XML or isn't SAML metadata.
    """
    count = 0
    root_checked = False
    with gzip.open(path, "rb") as f:
        for event, elem in ET.iterparse(f, events=("start", "end")):
            if not root_checked:
                if not elem.tag.endswith("}EntitiesDescriptor") and not elem.tag.endswith("}EntityDescriptor"):
                    raise RuntimeError("Download isn't SAML metadata; kept the existing copy.")
                root_checked = True
            if event == "end" and elem.tag == MD_ENTITY:
                count += 1
                elem.clear()  # free memory as we go
    return count


def read_status():
    """Current state of the local copy: {"empty": True} or the saved status."""
    if not METADATA_FILE.is_file():
        return {"empty": True}
    try:
        status = json.loads(STATUS_FILE.read_text())
    except (OSError, ValueError):
        # Metadata file present but no status record: fall back to the file's date.
        mtime = datetime.fromtimestamp(METADATA_FILE.stat().st_mtime, timezone.utc)
        status = {"pulled_at": mtime.isoformat(timespec="seconds"),
                  "file_bytes": METADATA_FILE.stat().st_size}
    status["empty"] = False
    return status


# ---------------------------------------------------------------- web entry point

def handle(request):
    """Called by the server for /api/pull_metadata."""
    if request["method"] == "POST":
        if pull_running():
            return {"ok": False, "error": "A pull is already running.", **read_status()}
        try:
            status = pull()
        except Exception as exc:
            return {"ok": False, "error": friendly_error(exc), **read_status()}
        return {"ok": True, **status, "empty": False}

    if request["query"].get("progress"):
        return {"ok": True, **read_progress()}
    return {"ok": True, **read_status(), "running": pull_running()}


def friendly_error(exc):
    text = str(exc)
    if "CERTIFICATE_VERIFY_FAILED" in text:
        return ("Python couldn't verify the site's HTTPS certificate. If you installed Python "
                "from python.org, run 'Install Certificates.command' in its Applications folder.")
    return text


# ---------------------------------------------------------------- command line

def main():
    parser = argparse.ArgumentParser(description="Download a fresh copy of the InCommon metadata.")
    parser.add_argument("--url", default=SOURCE_URL, help=f"aggregate URL (default: {SOURCE_URL})")
    args = parser.parse_args()

    if pull_running():
        print("A pull is already running (from the web page?). Try again when it finishes.",
              file=sys.stderr)
        sys.exit(1)

    print(f"Downloading {args.url}")

    def echo(info):
        mb = info["received"] / 1e6
        if info["phase"] == "verifying":
            print("\r  Downloaded. Checking the metadata…" + " " * 20, end="", flush=True)
        elif info["phase"] == "indexing":
            print("\r  Building the search index…" + " " * 27, end="", flush=True)
        elif info.get("total"):
            pct = 100 * info["received"] / info["total"]
            print(f"\r  {pct:5.1f}%  {mb:6.1f} of {info['total'] / 1e6:.1f} MB", end="", flush=True)
        elif info["phase"] == "downloading":
            print(f"\r  {mb:6.1f} MB", end="", flush=True)

    try:
        status = pull(args.url, echo=echo)
    except Exception as exc:
        print(f"\nFailed: {friendly_error(exc)}", file=sys.stderr)
        sys.exit(1)
    print(f"\nSaved {METADATA_FILE.relative_to(PROJECT_DIR)}: "
          f"{status['entity_count']:,} entities, {status['bytes'] / 1_000_000:.1f} MB "
          f"({status['file_bytes'] / 1_000_000:.1f} MB compressed), "
          f"{status['seconds']} s")


if __name__ == "__main__":
    main()
