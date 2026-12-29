#!/bin/sh
set -eu
command -v python3 >/dev/null || { echo "Gold installer requires Python 3" >&2; exit 1; }
exec python3 - <<'PYTHON'
import hashlib, json, os, platform, tempfile, urllib.request
from pathlib import Path
if platform.system() != "Linux" or platform.machine() not in ("x86_64", "AMD64"):
    raise SystemExit("Gold installer supports Linux x86_64 only.")
def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "gold-installer"}), timeout=60)
with fetch("https://api.github.com/repos/davidson-nathan/gold/releases/latest") as response:
    release = json.load(response)
assets = [a for a in release["assets"] if a["name"].lower().endswith(".appimage") and any(x in a["name"].lower() for x in ("x86_64", "x64", "amd64"))]
if not assets:
    assets = [a for a in release["assets"] if a["name"].lower().endswith(".appimage") and not any(x in a["name"].lower() for x in ("arm", "aarch"))]
if len(assets) != 1:
    raise SystemExit("No unique Linux x86_64 AppImage. Visit the Gold releases page.")
asset = assets[0]
digest = asset.get("digest") or ""
if not digest.startswith("sha256:") or len(digest) != 71:
    raise SystemExit("Release has no SHA-256 digest. Download and verify manually.")
url = asset["browser_download_url"]
if not url.startswith("https://github.com/davidson-nathan/gold/releases/download/"):
    raise SystemExit("Unexpected release URL.")
directory = Path.home() / ".local/bin"
directory.mkdir(parents=True, exist_ok=True)
target = directory / "gold"
if target.exists():
    raise SystemExit("Gold already exists at " + str(target) + ". Move it aside before installing.")
with tempfile.TemporaryDirectory(dir=directory) as tmp:
    file = Path(tmp) / "gold"
    sha = hashlib.sha256()
    with fetch(url) as response, file.open("wb") as out:
        while chunk := response.read(1024 * 1024):
            sha.update(chunk)
            out.write(chunk)
    if sha.hexdigest() != digest[7:]:
        raise SystemExit("Checksum mismatch.")
    file.chmod(0o755)
    os.link(file, target)
print("Installed " + str(target) + ". Ensure ~/.local/bin is on PATH.")
PYTHON
