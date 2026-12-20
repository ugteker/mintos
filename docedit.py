#!/home/copilot/voice/venv/bin/python
"""Bearbeitet eine vorhandene .docx: Text anhängen (einfaches Markdown) oder Text ersetzen.
Eingabe JSON auf stdin: {datei, aktion: anhaengen|ersetzen|info, inhalt, suchen, ersetzen, bilder:{name:pfad}}
Ausgabe JSON: {ok, ...}. Schreibt in die Datei selbst (Sicherung macht der Aufrufer)."""
import json, os, re, sys, tempfile, zipfile
from docx import Document
from docx.shared import Cm


def out(**k):
    print(json.dumps(k, ensure_ascii=False))
    sys.exit(0)


def risky(path):
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        xml = z.read("word/document.xml").decode("utf8", "ignore")
    if "word/comments.xml" in names:
        return "Das Dokument enthält Kommentare"
    if re.search(r"<w:(ins|del|moveFrom|moveTo)\b", xml):
        return "Das Dokument enthält Änderungsverfolgung"
    return None


def add_runs(par, text):
    for part in re.split(r"(\*\*[^*]+\*\*|\*[^*]+\*)", text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            par.add_run(part[2:-2]).bold = True
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            par.add_run(part[1:-1]).italic = True
        else:
            par.add_run(part)


ALIASES = {
    "Heading 1": ["Überschrift 1", "heading 1"], "Heading 2": ["Überschrift 2", "heading 2"], "Heading 3": ["Überschrift 3", "heading 3"],
    "List Bullet": ["Aufzählung", "Listenabsatz", "List Paragraph"], "List Number": ["Nummerierung", "Listenabsatz", "List Paragraph"],
    "Table Grid": ["Tabellenraster", "Normale Tabelle"],
}


def style(doc, name, fallback=None):
    for cand in [name] + ALIASES.get(name, []):
        try:
            doc.styles[cand]
            return cand
        except KeyError:
            continue
    return fallback


def heading(doc, text, level):
    st = style(doc, f"Heading {level}")
    if st:
        return doc.add_paragraph(text, style=st)
    par = doc.add_paragraph()
    run = par.add_run(text)
    run.bold = True
    from docx.shared import Pt
    run.font.size = Pt({1: 16, 2: 14, 3: 12}.get(level, 12))
    return par


def listed(doc, text, name, prefix):
    st = style(doc, name)
    par = doc.add_paragraph(style=st) if st else doc.add_paragraph()
    if not st:
        text = prefix + text
    add_runs(par, text)


def append(doc, text, bilder):
    lines = text.split("\n")
    i, n = 0, 0
    while i < len(lines):
        ln = lines[i].rstrip()
        i += 1
        if not ln.strip():
            continue
        m = re.match(r"^(#{1,3})\s+(.*)$", ln)
        if m:
            heading(doc, m.group(2), len(m.group(1)))
            n += 1
            continue
        m = re.match(r"^!\[([^\]]*)\]\(([^)\s]+)\)$", ln.strip())
        if m and m.group(2) in bilder:
            doc.add_picture(bilder[m.group(2)], width=Cm(15))
            n += 1
            continue
        if ln.lstrip().startswith("|"):
            rows = [ln]
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                rows.append(lines[i].rstrip())
                i += 1
            cells = [[c.strip() for c in r.strip().strip("|").split("|")] for r in rows if not re.match(r"^\|?\s*:?-{2,}", r.strip())]
            if cells:
                cols = max(len(r) for r in cells)
                t = doc.add_table(rows=len(cells), cols=cols)
                st = style(doc, "Table Grid")
                if st:
                    t.style = st
                for r, row in enumerate(cells):
                    for c in range(cols):
                        t.cell(r, c).text = row[c] if c < len(row) else ""
                        if r == 0:
                            for run in t.cell(r, c).paragraphs[0].runs:
                                run.bold = True
                n += 1
            continue
        m = re.match(r"^\s*[-*]\s+(.*)$", ln)
        if m:
            listed(doc, m.group(1), "List Bullet", "• ")
            n += 1
            continue
        m = re.match(r"^\s*\d+[.)]\s+(.*)$", ln)
        if m:
            listed(doc, m.group(1), "List Number", "– ")
            n += 1
            continue
        add_runs(doc.add_paragraph(), ln.strip())
        n += 1
    return n


def all_paragraphs(doc):
    for p in doc.paragraphs:
        yield p
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    yield p


def replace(doc, old, new):
    count = 0
    for p in all_paragraphs(doc):
        if old not in p.text:
            continue
        done = False
        for r in p.runs:
            if old in r.text:
                count += r.text.count(old)
                r.text = r.text.replace(old, new)
                done = True
        if not done and p.runs:
            # Suchtext über mehrere Formatierungen verteilt: im ersten Lauf zusammenführen
            count += p.text.count(old)
            full = p.text.replace(old, new)
            p.runs[0].text = full
            for r in p.runs[1:]:
                r.text = ""
    return count


def save_merged(doc, path):
    """Speichert nur die geänderten Teile in das Original-Paket; alle anderen Teile bleiben bytegleich."""
    tmp = tempfile.mkstemp(suffix=".docx", dir=os.path.dirname(path) or ".")
    os.close(tmp[0])
    work = tempfile.mkstemp(suffix=".docx")
    os.close(work[0])
    try:
        doc.save(work[1])
        with zipfile.ZipFile(path) as zo, zipfile.ZipFile(work[1]) as zn, zipfile.ZipFile(tmp[1], "w", zipfile.ZIP_DEFLATED) as zw:
            old_names = zo.namelist()
            for info in zo.infolist():
                data = zo.read(info.filename)
                if info.filename == "word/document.xml":
                    data = zn.read("word/document.xml")
                elif info.filename == "word/_rels/document.xml.rels":
                    have = set(re.findall(r'Id="([^"]+)"', data.decode("utf8")))
                    add = [r for r in re.findall(r"<Relationship [^>]*/>", zn.read("word/_rels/document.xml.rels").decode("utf8"))
                           if re.search(r'Id="([^"]+)"', r).group(1) not in have]
                    if add:
                        data = data.decode("utf8").replace("</Relationships>", "".join(add) + "</Relationships>").encode("utf8")
                elif info.filename == "[Content_Types].xml":
                    t = data.decode("utf8")
                    for n in zn.namelist():
                        if n not in old_names and "." in n:
                            ext = n.rsplit(".", 1)[1].lower()
                            if not re.search(r'Extension="%s"' % re.escape(ext), t, re.I):
                                ctype = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif"}.get(ext)
                                if ctype:
                                    t = t.replace("<Override", '<Default Extension="%s" ContentType="%s"/><Override' % (ext, ctype), 1)
                    data = t.encode("utf8")
                zw.writestr(info, data)
            for n in zn.namelist():
                if n not in old_names:
                    zw.writestr(n, zn.read(n))
        with zipfile.ZipFile(tmp[1]) as chk:
            if chk.testzip() is not None:
                raise RuntimeError("Ergebnis-ZIP defekt")
        os.replace(tmp[1], path)
    finally:
        for f in (tmp[1], work[1]):
            if os.path.exists(f):
                os.remove(f)


def main():
    req = json.load(sys.stdin)
    path = req["datei"]
    why = risky(path)
    aktion = req.get("aktion")
    if why and aktion != "info":
        out(ok=False, fehler=why + "; bitte stattdessen eine neue Version anlegen")
    doc = Document(path)
    if aktion == "info":
        heads = [p.text for p in doc.paragraphs if p.text.strip() and re.match(r"(?i)(heading|überschrift)", getattr(p.style, "name", None) or "")]
        out(ok=True, absaetze=len(doc.paragraphs), tabellen=len(doc.tables), bilder=len(doc.inline_shapes), ueberschriften=heads[:40], risiko=why)
    if aktion == "anhaengen":
        n = append(doc, req.get("inhalt", ""), req.get("bilder", {}))
        if not n:
            out(ok=False, fehler="Kein Inhalt zum Anhängen")
        save_merged(doc, path)
        out(ok=True, hinzugefuegt=n)
    if aktion == "ersetzen":
        old, new = req.get("suchen", ""), req.get("ersetzen", "")
        if not old:
            out(ok=False, fehler="Suchtext fehlt")
        c = replace(doc, old, new)
        if not c:
            out(ok=False, fehler="Suchtext nicht gefunden")
        save_merged(doc, path)
        out(ok=True, ersetzt=c)
    out(ok=False, fehler="Unbekannte Aktion")


try:
    main()
except SystemExit:
    raise
except Exception as e:
    out(ok=False, fehler=f"{type(e).__name__}: {e}")
