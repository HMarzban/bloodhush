"""Puts the head and the still words into landing.html, and lets landing.js take the words away again. Safe to run again: it replaces what it put in before.

    python3 tools/still/apply.py        # then tools/bundle.py, as always
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
page, js = ROOT / "landing.html", ROOT / "landing.js"
read = lambda n: (HERE / n).read_text(encoding="utf8").strip()
s = page.read_text(encoding="utf8")
s = re.sub(r"\n?<!-- still -->.*?<!-- /still -->", "", s, flags=re.S)
s = re.sub(r"/\* words for readers without scripts.*?/\* end of still \*/\n", "", s, flags=re.S)
s, n = re.subn(r'<title>.*?(?=<link rel="stylesheet")', lambda _: read("head.html") + "\n", s, count=1, flags=re.S)
if n != 1:
    sys.exit("landing.html: no head found")


def put(pattern, name, after=True):
    """after: behind the opening tag of the host, else in front of the host"""
    global s
    hits = list(re.finditer(pattern, s))
    if len(hits) != 1:
        sys.exit(f"{name}: expected one place for {pattern}, found {len(hits)}")
    at = hits[0].end() if after else hits[0].start()
    s = s[:at] + f"\n<!-- still -->{read(name)}<!-- /still -->" + s[at:]


INSIDE = {r'<span id="name"[^>]*>': "name.html", r'<div id="stage"[^>]*>': "stage.html", r'<div class="install" data-install>': "install-top.html", r'<div class="install" data-install style="[^"]*">': "install-get.html",
          r'<div class="stage" id="film"[^>]*>': "film.html", r'<div class="stage" id="hearing"[^>]*>': "hearing.html", r'<div id="skyline"[^>]*>': "skyline.html", r'<div class="stage" id="cords"[^>]*>': "cords.html", r'<div class="stage" id="peers"[^>]*>': "beside.html", r'<div class="stage" id="checks"[^>]*>': "checks.html"}
BEFORE = {r'<div class="figures" id="figures"': "figures.html", r'<div class="say2"': "places.html"}
for p, n in INSIDE.items(): put(p, n)
for p, n in BEFORE.items(): put(p, n, after=False)
put(r"</head>", "noscript-head.html", after=False)
i = s.rindex("</style>", 0, s.index("<!-- still --><noscript><style>"))  # the page's own sheet
s = s[:i] + read("still.css") + "\n/* end of still */\n" + s[i:]
page.write_text(s, encoding="utf8")

LINE = '  for (const n of document.querySelectorAll("[data-still]")) n.remove(); // the words for readers without scripts. the live pieces say the same\n'
code = js.read_text(encoding="utf8")
if "[data-still]" not in code:
    spot = '  Frames.sheet($("sheet"));\n'
    if code.count(spot) != 1: sys.exit("landing.js: I do not know where to put the line")
    js.write_text(code.replace(spot, LINE + spot), encoding="utf8")
print("in place:", s.count("<!-- still -->"), "pieces")
