"""Packs a page and every piece in it into one file that opens anywhere: a viewer, a mail, a phone.

    python tools/bundle.py          # makes bloodhush.html, and the website in website/index.html. run it again after any change
"""
import base64, json, re
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
MIME = {".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2"}
CSS, JS = r'<link rel="stylesheet" href="([^"]+)">', r'<script src="([^"]+)"></script>'
read = lambda p: (HERE / p).read_text(encoding="utf8")
data = lambda p: f"data:{MIME[Path(p).suffix]};base64,{base64.b64encode((HERE / p).read_bytes()).decode()}"
safe = lambda v: json.dumps(v, ensure_ascii=False).replace("</", "<\\/").replace("<!--", "<\\!--")

UNPACK = r"""
{
  const PACK = %s;
  // what the page itself uses is in the page once, and read back from there
  const get = (p) => PACK.shared[p] ?? document.querySelector(`[data-p="${p}"]`).textContent;
  window.PIECE = (name) => PACK.docs[name]
    .replace(/<link rel="icon"[^>]*>/g, "")
    .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, p) => "<style>" + get(p) + "<\/style>")
    .replace(/<script src="([^"]+)"><\/script>/g, (_, p) => "<script>" + get(p) + "<\/script>")
    // pictures go straight in; download links are written by a script later, so those are swapped as they appear
    .replace(/src="(brand\/[^"]+\.(?:png|svg))"/g, (_, p) => `src="${PACK.brand[p]}"`)
    .replace(/<body>/, (b) => name !== "brand" || !Object.keys(PACK.brand).length ? b : b + "<script>{const B = " + JSON.stringify(PACK.brand) + "; new MutationObserver(() => { for (const a of document.querySelectorAll('a[href^=\"brand/\"]')) { const p = a.getAttribute('href'); a.download = p.slice(6); a.href = B[p]; } }).observe(document, { childList: true, subtree: true }); }<\/script>");
}
"""


def bundle(source, target, fonts=False):
    page = read(source)
    pieces = re.findall(r'^\s*\["(\w+)", "', page, re.M) + re.findall(r'data-piece="(\w+)"', page)
    docs, shared = {n: read(n + ".html") for n in pieces}, {}
    for doc in [page, *docs.values()]:
        for path in re.findall(CSS, doc) + re.findall(JS, doc):
            text = read(path)
            shared[path] = text if fonts or not path.endswith(".css") else re.sub(r"url\((fonts/[^)]+)\)", lambda m: f"url({data('kit/' + m[1])})", text)
    brand = {"brand/" + f.name: data("brand/" + f.name) for f in sorted((HERE / "brand").iterdir()) if f.suffix in MIME} if "brand" in docs else {}
    own = set(re.findall(CSS, page) + re.findall(JS, page))
    inside = {p for d in docs.values() for p in re.findall(CSS, d) + re.findall(JS, d)}
    pack = UNPACK % safe(dict(shared={p: t for p, t in shared.items() if p in inside - own}, docs=docs, brand=brand))
    page = page.replace('data-ear="../../website/ear/"', 'data-ear="ear/"').replace('data-film="../../website/film/"', 'data-film="film/"')
    page = re.sub(r'href="(brand/icon-32\.png)"', lambda m: f'href="{data(m[1])}"', page)
    page = re.sub(CSS, lambda m: f'<style data-p="{m[1]}">' + shared[m[1]] + "</style>", page)
    page = re.sub(JS, lambda m: ("<script>" + pack + "</script>\n" if m[1] == "kit/frames.js" else "") + f'<script data-p="{m[1]}">' + shared[m[1]] + "</script>", page)
    assert "window.PIECE" in page
    page = page.replace('<html lang="en">', '<html lang="en">\n<!-- made by tools/bundle.py. change the pieces, not this file -->', 1)
    if fonts:  # the website keeps its fonts beside it: the words come first, and a browser takes only the cuts it needs
        beside = (HERE / target).parent / "fonts"; beside.mkdir(exist_ok=True); names = {m for t in shared.values() for m in re.findall(r"url\(fonts/([^)]+)\)", t)}
        for f in beside.iterdir():
            if f.name not in names: f.unlink()
        for n in names: (beside / n).write_bytes((HERE / "kit/fonts" / n).read_bytes())
        page = page.replace("<style", "".join(f'<link rel="preload" href="fonts/{n}" as="font" type="font/woff2" crossorigin>\n' for n in ("open-mono-regular.woff2", "open-mono-cond.woff2")) + "<style", 1)
    (HERE / target).write_text(page, encoding="utf8")
    print(target, len(page) // 1024, "KB,", len(pieces), "pieces")


bundle("index.html", "bloodhush.html")
bundle("landing.html", "../../website/index.html", fonts=True)
