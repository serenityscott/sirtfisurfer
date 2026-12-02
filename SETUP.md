# Sirtfi Surfer: full setup guide

A small local web app for looking up **REFEDS Sirtfi** information, mainly **security
contacts**, for SAML identity providers (IdPs) and service providers (SPs) across
**eduGAIN**. It downloads the InCommon metadata aggregate (InCommon's own entities plus
the eduGAIN entities it imports), indexes it, and lets you search by organization name,
contact email, or entity ID.

It runs entirely on your own computer: a small Python web server serves the page to your
browser at `http://localhost:8000`. Nothing is hosted anywhere else.

These instructions cover **macOS** and **Windows**. The app was built and tested on
macOS; the Windows steps follow the same approach but **haven't been tested yet**. Linux
should work like macOS with any Python 3 install.

Where commands differ, macOS uses `python3` and Windows uses `py`.

---

## 1. What you need

- **Python 3.10 or newer.** It was built and tested on Python 3.12 from python.org.
- **Nothing else.** The app uses only Python's standard library, so there is no
  `pip install`, no virtual environment and no `requirements.txt`.
- An internet connection when you pull (download) the metadata, about 24 MB compressed.

### macOS: check whether you already have Python

Open **Terminal** and run:

```sh
python3 --version
```

If it prints `Python 3.10` or higher, skip to step 2. If it prints an older version,
or macOS offers to install the "command line developer tools", install Python as below.

### macOS: install Python (recommended: python.org)

1. Go to <https://www.python.org/downloads/macos/> and download the latest
   **macOS 64-bit universal2 installer** for Python 3.12 or newer.
2. Open the downloaded `.pkg` and click through the installer. This needs an
   administrator password.
3. Close and reopen Terminal, then check again: `python3 --version`.

### Windows: check for Python and install it

Open **PowerShell** (or Command Prompt) and run:

```powershell
py --version
```

If it prints `Python 3.10` or higher, skip to step 3. Otherwise:

1. Go to <https://www.python.org/downloads/windows/> and download the latest
   **Windows installer (64-bit)** for Python 3.12 or newer.
2. Run it. On the first screen, tick **"Add python.exe to PATH"**, then click
   **Install Now**.
3. Close and reopen PowerShell, then check again: `py --version`.

Avoid the Microsoft Store shortcut: if typing `python` opens the Store, that's a
placeholder, not a real install. The python.org installer is the tested route.

## 2. Install Python's HTTPS certificates (macOS with python.org Python only)

**Windows users: skip this step.** Python on Windows uses the Windows certificate store
automatically.

Python from python.org **doesn't use the macOS certificate store**, so out of the box it
can't verify HTTPS websites. Without this step, **Pull Metadata** fails with an error
mentioning `CERTIFICATE_VERIFY_FAILED`, and the app shows:

> Python couldn't verify the site's HTTPS certificate…

To fix it, run the certificate installer that comes with Python, **once per Python
version**. In Terminal, using your version number in place of `3.12`:

```sh
sudo "/Applications/Python 3.12/Install Certificates.command"
```

Enter your Mac password when asked. It installs the `certifi` certificate bundle into
Python and links Python to it.

Notes:
- **Use `sudo`.** Double-clicking `Install Certificates.command` in Finder, or running it
  without `sudo`, can fail with a *permission denied* error. The folder it writes to
  (`/Library/Frameworks/Python.framework/...`) is owned by the system.
- If you later install a **new Python version**, for example 3.13, run that version's
  `Install Certificates.command` too.
- **Homebrew Python** (`brew install python`) uses Homebrew's own certificates and
  normally doesn't need this step.

To check that certificates work, this should print `200`:

```sh
python3 -c "import urllib.request; print(urllib.request.urlopen('https://mdq.incommon.org/entities', timeout=30).status)"
```

## 3. Run the app

In Terminal (macOS) or PowerShell (Windows), go to the project folder and start the
server:

```sh
cd path/to/sirtfi-surfer
python3 sirtfi_surfer.py      # macOS
py sirtfi_surfer.py           # Windows
```

Your browser opens <http://localhost:8000>. If it doesn't, open that address yourself.

**First run:** click **Pull Metadata**. It downloads and indexes the aggregate, about
120 MB uncompressed, with a progress bar, which takes around 15 seconds on a good
connection. The data is saved in the `metadata/` folder, so you only need to pull again
when you want fresher data. The status panel shows when the data was last pulled.

Then search:
- **Organization name**, for example `NIH` or `Chicago`. Acronyms work.
- **Contact email**: a full address, `@domain.edu` for everyone at a domain, or part of
  an address.
- **Entity ID**: paste it, for example `https://idp.example.edu/idp/shibboleth`, and press
  Enter or click **Look up by entity id**.

Click through organizations to entities. Each entity page lists its contacts, with
**security contacts first**, its Sirtfi status, its federation and more.

### Stopping the server

- **It stops by itself** about 10 seconds after you close the browser tab. Refreshing
  the page is fine.
- Or press **Ctrl+C** in Terminal.
- To keep it running with no page open, for example while using the command-line
  scripts, start it with:

  ```sh
  python3 sirtfi_surfer.py --stay      # Windows: py sirtfi_surfer.py --stay
  ```

If you see a red notice in the page saying the server has stopped, start it again with
`python3 sirtfi_surfer.py` and refresh.

## 4. Command-line use (optional)

The lookups also work straight from Terminal, using the same `metadata/` data:

```sh
python3 api/pull_metadata.py                          # download a fresh copy
python3 api/lookup_name.py chicago                    # search organizations
python3 api/lookup_name.py security@uchicago.edu      # email search (or @nih.gov)
python3 api/lookup_entity.py https://idp.example.edu/idp/shibboleth
```

On Windows, use `py` and backslashes, for example `py api\lookup_name.py chicago`.

## 5. Troubleshooting

| Problem | Fix |
|---|---|
| `CERTIFICATE_VERIFY_FAILED` / "couldn't verify the site's HTTPS certificate" | Step 2: run `Install Certificates.command` with `sudo`. |
| `python3: command not found`, or a version below 3.10 | Install Python from python.org (step 1). |
| Windows: `py` or `python` isn't recognized, or opens the Microsoft Store | Install Python from python.org with **"Add python.exe to PATH"** ticked, then reopen PowerShell (step 1). |
| Windows: **Pull Metadata** fails partway with `PermissionError` or "Access is denied" | Windows can block replacing a file while it's briefly open (by the page's progress check, antivirus or OneDrive). Click **Pull Metadata** again; it usually succeeds on a retry. |
| `Address already in use` when starting | Another copy is already running on port 8000. Close it (Ctrl+C in its Terminal window), or find it with `lsof -i :8000` (Windows: `netstat -ano \| findstr :8000`) and stop it. |
| Searches say there's no metadata yet | Click **Pull Metadata** first. |
| Page looks out of date after editing files | The server tells the browser not to cache, so a normal refresh should do. If not, use Cmd+Shift+R (Windows: Ctrl+F5). |

## Project layout

```
sirtfi_surfer.py     local web server (serves web/, routes /api/<name> to api/<name>.py)
api/                 metadata pull and lookups (each also works from the command line)
web/                 the page: HTML, CSS and JavaScript
metadata/            downloaded data and search index (created by Pull Metadata; not in git)
shelved/             an earlier browser-only version, kept for reference (not used)
claude-context/      design notes and change history (PROJECT_CONTEXT.md)
```

For design decisions, data details and history, see
[`claude-context/PROJECT_CONTEXT.md`](claude-context/PROJECT_CONTEXT.md).
