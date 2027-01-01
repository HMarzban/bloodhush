#!/usr/bin/env bash
# Types the public address in everywhere it is needed. Safe to run again after a rename.
#
#   scripts/set-repo.sh OWNER/NAME              the site is https://OWNER.github.io/NAME/
#   scripts/set-repo.sh OWNER/NAME https://...  the site has its own domain
#   scripts/set-repo.sh --check                 fails while the address is still missing somewhere
#
# The Homebrew cask is not touched: release.yml fills in its __REPO__, __VERSION__ and __DMG_SHA256__.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

python3 - "$@" <<'PY'
import re, subprocess, sys
from pathlib import Path

JS, HTML = Path("design/instruments/landing.js"), Path("design/instruments/landing.html")
README, WEB = Path("README.md"), [Path("website/robots.txt"), Path("website/sitemap.xml"), Path("website/llms.txt"), *sorted(Path("design/instruments/tools/still").glob("*.html"))]
REPO, SITE = r'(const SITE = \{\s*repo: ")([^"]*)"', r'<link rel="canonical" href="([^"]+)">'
read = lambda p: p.read_text(encoding="utf8")
write = lambda p, s: p.write_text(s, encoding="utf8", newline="\n")
args = sys.argv[1:]


def one(pattern, path):
    found = re.findall(pattern, read(path))
    if len(found) != 1:
        sys.exit(f"{path}: expected one match for {pattern}, found {len(found)}")
    return found[0]


def check():
    left = [f"{p}: YOUR-ORG" for p in [README, HTML, JS, Path("website/index.html"), *WEB] if "YOUR-ORG" in read(p)]
    if not one(REPO, JS)[1]:
        left.append(f"{JS}: SITE.repo is empty, so the download buttons are off")
    if left:
        sys.exit("the public address is missing. run scripts/set-repo.sh OWNER/NAME\n  " + "\n  ".join(left))
    print("address set:", one(REPO, JS)[1], one(SITE, HTML))


if args == ["--check"]:
    check()
    sys.exit()
if len(args) not in (1, 2) or not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?/[A-Za-z0-9._-]+", args[0]):
    sys.exit("usage: scripts/set-repo.sh OWNER/NAME [https://own.domain/] | --check")
owner, name = args[0].split("/")
host = f"{owner.lower()}.github.io"
site = args[1].rstrip("/") + "/" if len(args) == 2 else f"https://{host}/" + ("" if name.lower() == host else name + "/")
if not re.fullmatch(r"https://[A-Za-z0-9.-]+/(?:[A-Za-z0-9._-]+/)*", site):
    sys.exit(f"not a site address: {site}")
repo = f"https://github.com/{owner}/{name}"

old_site, old_repo = one(SITE, HTML), one(REPO, JS)[1] or "https://github.com/YOUR-ORG/bloodhush"
for path in [HTML, README, *WEB]:
    write(path, read(path).replace(old_site, site).replace(old_repo, repo))
write(JS, re.sub(REPO, lambda m: f'{m[1]}{repo}"', read(JS)))
subprocess.run([sys.executable, "design/instruments/tools/bundle.py"], check=True)
check()
PY
