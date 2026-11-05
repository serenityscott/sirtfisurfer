#!/usr/bin/env python3
"""Sirtfi Surfer - local web server.

- Serves the files in web/ (index.html, style.css, app.js, ...) to your browser.
- Forwards /api/<name> requests to the script api/<name>.py and returns its
  result as JSON. Scripts are reloaded on every request, so edits to them take
  effect without restarting this server.

Each api/<name>.py script provides:
    def handle(request): ...      # returns a dict (sent back as JSON)
where request is a dict: {"method": "GET"|"POST", "query": {...}, "body": {...}}

Run:   python3 sirtfi_surfer.py          (then open http://localhost:8000)
Stop:  Ctrl+C. It also stops by itself a few seconds after the page is closed
       (python3 sirtfi_surfer.py --stay keeps it running, e.g. for the api/ scripts).
"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import importlib.util
import json
import re
import sys
import threading
import time
import traceback
import webbrowser

HOST = "127.0.0.1"  # only this computer can connect
PORT = 8000

# Folders next to this script, wherever the script is run from.
ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
API_DIR = ROOT / "api"

# Script names allowed in /api/<name>: lowercase letters, digits, underscores.
# (Keeps requests from reaching anything outside api/.)
API_NAME = re.compile(r"^[a-z][a-z0-9_]*$")

# Auto-shutdown: the page checks in every 15 s and says goodbye when it closes.
GOODBYE_GRACE = 10       # seconds after the last open tab says goodbye (time for a refresh)
IDLE_TIMEOUT = 600       # seconds without any check-in (browser crashed, tab frozen in background)
STARTUP_TIMEOUT = 300    # seconds to wait for the page to be opened at all
HEARTBEAT_PATH = "/__heartbeat"
GOODBYE_PATH = "/__goodbye"


class Watchdog:
    """Tracks which browser tabs have the page open, and decides when to stop."""

    def __init__(self):
        self.lock = threading.Lock()
        self.tabs = {}                       # tab id -> time of last check-in
        self.seen_any = False
        self.empty_since = time.monotonic()  # when the last tab went away (or startup)

    def check_in(self, tab):
        with self.lock:
            self.tabs[tab] = time.monotonic()
            self.seen_any = True
            self.empty_since = None

    def goodbye(self, tab):
        with self.lock:
            self.tabs.pop(tab, None)
            if not self.tabs and self.empty_since is None:
                self.empty_since = time.monotonic()

    def reason_to_stop(self):
        """A message if the server should stop now, otherwise None."""
        now = time.monotonic()
        with self.lock:
            for tab, seen in list(self.tabs.items()):
                if now - seen > IDLE_TIMEOUT:      # silent too long: treat as closed
                    del self.tabs[tab]
                    if not self.tabs:
                        return f"no check-in from the page for {IDLE_TIMEOUT // 60} minutes"
            if self.tabs:
                return None
            if not self.seen_any:
                if now - self.empty_since > STARTUP_TIMEOUT:
                    return f"the page wasn't opened within {STARTUP_TIMEOUT // 60} minutes"
            elif now - self.empty_since > GOODBYE_GRACE:
                return "the page was closed"
        return None


WATCHDOG = Watchdog()


def load_api_script(name):
    """Load api/<name>.py fresh from disk (so edits apply immediately)."""
    path = API_DIR / f"{name}.py"
    if not API_NAME.match(name) or not path.is_file():
        return None
    spec = importlib.util.spec_from_file_location(f"api_{name}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Handler(SimpleHTTPRequestHandler):
    """Plain files from WEB_DIR, plus /api/<name> routes."""

    def end_headers(self):
        # Tell the browser not to cache anything this server sends, so a normal
        # refresh always picks up edited page files (no Cmd+Shift+R needed).
        # This only affects the page's own files; the metadata lives on disk.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    # --- auto-shutdown check-ins from the page ---
    def handle_presence(self):
        url = urlsplit(self.path)
        if url.path not in (HEARTBEAT_PATH, GOODBYE_PATH):
            return False
        tab = parse_qs(url.query).get("tab", [""])[0][:64] or "unknown"
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)               # discard any body
        if url.path == HEARTBEAT_PATH:
            WATCHDOG.check_in(tab)
        else:
            WATCHDOG.goodbye(tab)
        self.send_response(204)
        self.end_headers()
        return True

    def log_message(self, format, *args):
        if HEARTBEAT_PATH in self.path or GOODBYE_PATH in self.path:
            return                                # keep the Terminal quiet
        super().log_message(format, *args)

    def do_GET(self):
        if self.handle_presence():
            return
        if self.path.startswith("/api/"):
            self.handle_api("GET")
        else:
            super().do_GET()  # serve a file from web/

    def do_POST(self):
        if self.handle_presence():
            return
        if self.path.startswith("/api/"):
            self.handle_api("POST")
        else:
            self.send_error(405)

    def handle_api(self, method):
        url = urlsplit(self.path)
        name = url.path[len("/api/"):].strip("/")
        module = load_api_script(name)
        if module is None or not hasattr(module, "handle"):
            self.send_json(404, {"ok": False, "error": f"No such api script: {name}"})
            return

        body = {}
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            try:
                body = json.loads(self.rfile.read(length))
            except ValueError:
                self.send_json(400, {"ok": False, "error": "Request body is not valid JSON"})
                return

        request = {
            "method": method,
            "query": {k: v[-1] for k, v in parse_qs(url.query).items()},
            "body": body,
        }
        try:
            result = module.handle(request)
            self.send_json(200, result)
        except Exception as exc:
            traceback.print_exc()  # full details in the Terminal window
            self.send_json(500, {"ok": False, "error": str(exc)})

    def send_json(self, status, data):
        payload = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def watch(httpd):
    """Stop the server once no tab has the page open."""
    while True:
        time.sleep(1)
        reason = WATCHDOG.reason_to_stop()
        if reason:
            print(f"\nStopping: {reason}. (Start with --stay to keep it running.)")
            httpd.shutdown()
            return


def main():
    stay = "--stay" in sys.argv[1:]
    # partial() pre-fills the handler's "directory" argument, so files are
    # served from WEB_DIR rather than whatever folder Terminal is in.
    handler = partial(Handler, directory=str(WEB_DIR))
    server = ThreadingHTTPServer((HOST, PORT), handler)
    url = f"http://localhost:{PORT}"
    print(f"Sirtfi Surfer running at {url} (Ctrl+C to stop)")
    if stay:
        print("Auto-shutdown is off (--stay).")
    else:
        print("Stops by itself a few seconds after the page is closed.")
        threading.Thread(target=watch, args=(server,), daemon=True).start()
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
