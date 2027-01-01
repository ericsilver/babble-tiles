"""Point the site at an address.

    python tools/set_domain.py https://babbletiles.com --index --cname babbletiles.com
    python tools/set_domain.py https://aporia.institute/babble-rack            (unlisted: noindex, no CNAME)

Writes tools/site.json, the address lines in docs/index.html, docs/CNAME (GitHub Pages reads the custom
domain from it), and regenerates the text pages, sitemap and robots.txt through build_pages.py.
--index lets search engines list the site; without it every page carries a noindex tag.
"""
import argparse
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("base", help="address the site is served at, e.g. https://babbletiles.com")
    ap.add_argument("--index", action="store_true", help="allow search engines to list the site")
    ap.add_argument("--cname", default="", help="custom domain for docs/CNAME (leave out to remove the file)")
    a = ap.parse_args()
    base = a.base.rstrip("/")
    cfg_path = os.path.join(ROOT, "tools", "site.json")
    cfg = {}
    if os.path.exists(cfg_path):                    # settings this script does not set, such as the repository's address, are kept
        with open(cfg_path, encoding="utf8") as f:
            cfg = json.load(f)
    cfg.update({"base": base, "index": a.index, "cname": a.cname})
    with open(cfg_path, "w", encoding="utf8", newline="\n") as f:
        json.dump(cfg, f, indent=2)
        f.write("\n")
    path = os.path.join(ROOT, "docs", "index.html")
    s = open(path, encoding="utf8").read()
    s = re.sub(r'<meta name="robots" content="noindex">\n', "", s)
    s = re.sub(r'<link rel="canonical" href="[^"]*">', ("" if a.index else '<meta name="robots" content="noindex">\n') + f'<link rel="canonical" href="{base}/">', s, count=1)
    s = re.sub(r'<meta property="og:image" content="[^"]*">', f'<meta property="og:image" content="{base}/og.png">', s, count=1)
    open(path, "w", encoding="utf8", newline="\n").write(s)
    cname = os.path.join(ROOT, "docs", "CNAME")
    if a.cname:
        open(cname, "w", encoding="utf8", newline="\n").write(a.cname + "\n")
    elif os.path.exists(cname):
        os.remove(cname)
    subprocess.check_call([sys.executable, os.path.join(ROOT, "tools", "build_pages.py")])
    print("site address:", base, "| listed by search engines:", a.index, "| CNAME:", a.cname or "(none)")


if __name__ == "__main__":
    main()
