#!/usr/bin/env python3
"""Construit un EPUB 3 à partir de source/guide.txt (balisage léger)."""
import html
import re
import sys
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "source" / "guide.txt"
OUT = ROOT / "Ecrire-de-meilleures-paroles.epub"

CSS = """
@charset "utf-8";
body { font-family: Georgia, "Times New Roman", serif; line-height: 1.5; margin: 0 5%; text-align: justify; hyphens: auto; -webkit-hyphens: auto; }
h1 { font-size: 1.7em; text-align: center; margin: 2.5em 0 1.5em; page-break-before: always; line-height: 1.25; }
h1 .num { display: block; font-size: 0.55em; letter-spacing: 0.15em; text-transform: uppercase; color: #8a3b12; margin-bottom: 0.4em; }
h2 { font-size: 1.25em; margin: 1.8em 0 0.6em; color: #8a3b12; border-bottom: 1px solid #e3c9b5; padding-bottom: 0.2em; }
h3 { font-size: 1.05em; margin: 1.3em 0 0.4em; font-style: italic; }
p { margin: 0 0 0.8em; text-indent: 0; }
ul, ol { margin: 0 0 1em 1.2em; padding-left: 0.8em; }
li { margin-bottom: 0.35em; }
.vers { margin: 1em 1.5em; padding: 0.6em 1em; border-left: 3px solid #c98a5e; background: #faf3ec; font-style: italic; text-align: left; }
.exercice { margin: 1.8em 0; padding: 0.8em 1.2em; border: 1px solid #c98a5e; border-radius: 6px; background: #fdf8f3; page-break-inside: avoid; }
.exercice .titre { font-weight: bold; text-transform: uppercase; letter-spacing: 0.1em; font-size: 0.85em; color: #8a3b12; margin-bottom: 0.5em; }
.titrepage { text-align: center; margin-top: 25%; }
.titrepage .t { font-size: 2.2em; font-weight: bold; margin-bottom: 0.4em; line-height: 1.2; }
.titrepage .st { font-size: 1.15em; font-style: italic; margin-bottom: 3em; }
.titrepage .n { font-size: 0.85em; color: #555; }
nav ol { list-style: none; margin-left: 0; padding-left: 0; }
nav li { margin: 0.5em 0; }
nav a { text-decoration: none; color: #222; }
"""


def inline(text: str) -> str:
    t = html.escape(text, quote=False)
    t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"\*(.+?)\*", r"<em>\1</em>", t)
    return t


def parse(src: str):
    meta, chapters, cur = [], [], None
    for line in src.splitlines():
        if line.startswith("% "):
            meta.append(line[2:].strip())
        elif line.startswith("# "):
            cur = {"title": line[2:].strip(), "lines": []}
            chapters.append(cur)
        elif cur is not None:
            cur["lines"].append(line)
    return meta, chapters


def render_body(lines):
    out, i = [], 0
    para = []

    def flush():
        if para:
            out.append(f"<p>{inline(' '.join(para))}</p>")
            para.clear()

    while i < len(lines):
        ln = lines[i]
        s = ln.strip()
        if not s:
            flush(); i += 1; continue
        if s.startswith(":::exercice"):
            flush()
            j = i + 1
            block = []
            while j < len(lines) and lines[j].strip() != ":::":
                block.append(lines[j]); j += 1
            out.append('<div class="exercice"><p class="titre">Exercices</p>')
            out.extend(render_body(block))
            out.append("</div>")
            i = j + 1; continue
        if s.startswith("### "):
            flush(); out.append(f"<h3>{inline(s[4:])}</h3>"); i += 1; continue
        if s.startswith("## "):
            flush(); out.append(f"<h2>{inline(s[3:])}</h2>"); i += 1; continue
        if s.startswith(">"):
            flush()
            vs = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                vs.append(inline(lines[i].strip()[1:].strip())); i += 1
            out.append('<div class="vers"><p>' + "<br/>".join(vs) + "</p></div>")
            continue
        if s.startswith("- "):
            flush()
            items = []
            while i < len(lines) and lines[i].strip().startswith("- "):
                items.append(f"<li>{inline(lines[i].strip()[2:])}</li>"); i += 1
            out.append("<ul>" + "".join(items) + "</ul>")
            continue
        if re.match(r"\d+\. ", s):
            flush()
            items = []
            while i < len(lines) and re.match(r"\d+\. ", lines[i].strip()):
                items.append(f"<li>{inline(re.sub(r'^\d+\. ', '', lines[i].strip()))}</li>"); i += 1
            out.append("<ol>" + "".join(items) + "</ol>")
            continue
        para.append(s); i += 1
    flush()
    return out


def xhtml(title, body):
    return f"""<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="fr" lang="fr">
<head><meta charset="utf-8"/><title>{html.escape(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
{body}
</body>
</html>
"""


def chapter_heading(title):
    m = re.match(r"(Chapitre \d+|Annexe)\s+—\s+(.+)", title)
    if m:
        return f'<h1><span class="num">{html.escape(m.group(1))}</span>{inline(m.group(2))}</h1>'
    return f"<h1>{inline(title)}</h1>"


def main():
    meta, chapters = parse(SRC.read_text(encoding="utf-8"))
    title, subtitle, note = (meta + ["", "", ""])[:3]
    book_id = "urn:uuid:" + str(uuid.uuid5(uuid.NAMESPACE_URL, "ecrire-de-meilleures-paroles"))
    modified = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    files = {}
    files["OEBPS/style.css"] = CSS
    files["OEBPS/titre.xhtml"] = xhtml(title, f"""<div class="titrepage">
<p class="t">{html.escape(title)}</p>
<p class="st">{html.escape(subtitle)}</p>
<p class="n">{html.escape(note)}</p>
</div>""")

    entries = []
    for n, ch in enumerate(chapters, 1):
        fn = f"ch{n:02d}.xhtml"
        body = chapter_heading(ch["title"]) + "\n" + "\n".join(render_body(ch["lines"]))
        files[f"OEBPS/{fn}"] = xhtml(ch["title"], body)
        entries.append((fn, ch["title"]))

    nav_items = "\n".join(f'<li><a href="{fn}">{html.escape(t)}</a></li>' for fn, t in entries)
    files["OEBPS/nav.xhtml"] = xhtml("Table des matières", f"""<nav epub:type="toc" id="toc"><h1>Table des matières</h1>
<ol>
{nav_items}
</ol></nav>""")

    ncx_points = "\n".join(
        f'<navPoint id="np{i}" playOrder="{i}"><navLabel><text>{html.escape(t)}</text></navLabel><content src="{fn}"/></navPoint>'
        for i, (fn, t) in enumerate(entries, 1))
    files["OEBPS/toc.ncx"] = f"""<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="{book_id}"/></head>
<docTitle><text>{html.escape(title)}</text></docTitle>
<navMap>
{ncx_points}
</navMap>
</ncx>
"""

    manifest = ['<item id="css" href="style.css" media-type="text/css"/>',
                '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
                '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                '<item id="titre" href="titre.xhtml" media-type="application/xhtml+xml"/>']
    spine = ['<itemref idref="titre"/>', '<itemref idref="nav"/>']
    for i, (fn, _) in enumerate(entries, 1):
        manifest.append(f'<item id="c{i}" href="{fn}" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="c{i}"/>')

    files["OEBPS/content.opf"] = f"""<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="fr">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">{book_id}</dc:identifier>
<dc:title>{html.escape(title)}</dc:title>
<dc:language>fr</dc:language>
<dc:creator>Guide original</dc:creator>
<dc:description>{html.escape(subtitle)}</dc:description>
<meta property="dcterms:modified">{modified}</meta>
</metadata>
<manifest>
{chr(10).join(manifest)}
</manifest>
<spine toc="ncx">
{chr(10).join(spine)}
</spine>
</package>
"""

    container = """<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
"""
    with zipfile.ZipFile(OUT, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", container, compress_type=zipfile.ZIP_DEFLATED)
        for name, data in files.items():
            z.writestr(name, data, compress_type=zipfile.ZIP_DEFLATED)
    print(f"EPUB écrit : {OUT} ({len(entries)} chapitres)")


if __name__ == "__main__":
    sys.exit(main())
