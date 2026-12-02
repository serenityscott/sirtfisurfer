# Sirtfi Surfer

A small local web app for looking up **REFEDS Sirtfi** information, mainly **security
contacts**, for identity providers and service providers across **eduGAIN**. It downloads
the InCommon metadata aggregate (which includes the eduGAIN entities InCommon imports),
indexes it, and lets you search by organization name, contact email or entity ID. Each
entity page shows its security contacts first, along with its Sirtfi status and federation.

Everything runs on your own computer; nothing is hosted elsewhere.

## Getting it running

1. **Install Python 3.10 or newer.** No other packages are needed; the app uses only the
   standard library. On Windows, tick **"Add python.exe to PATH"** in the installer.
2. **macOS with python.org Python only:** install Python's HTTPS certificates once, or
   downloading metadata will fail with `CERTIFICATE_VERIFY_FAILED`:
   ```sh
   sudo "/Applications/Python 3.12/Install Certificates.command"   # use your version
   ```
3. **Start it** from the project folder:
   ```sh
   python3 sirtfi_surfer.py      # macOS / Linux
   py sirtfi_surfer.py           # Windows (PowerShell or Command Prompt)
   ```
   Your browser opens <http://localhost:8000>.
4. **Click Pull Metadata** on first run to download and index the data (about 24 MB).
   After that, search away.

See [SETUP.md](SETUP.md) for detailed macOS and Windows instructions, command-line
lookups and troubleshooting. (Windows support hasn't been tested yet.)
