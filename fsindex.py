#!/usr/bin/env python3
"""Datei- und Volltextindex (SQLite FTS5, Trigramm) für einen Datenbereich.

  fsindex.py scan   < konfig.json   Index aktualisieren (Namen zuerst, dann Inhalte)
  fsindex.py search < anfrage.json  Suche, Ausgabe als JSON
"""
import json, os, re, sqlite3, subprocess, sys, tempfile, time, zipfile, shutil, fcntl

TEXT_EXT = {".md", ".txt", ".csv"}
ZIP_EXT = {".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp"}
LO_EXT = {".doc", ".rtf", ".xls", ".ppt"}
CONTENT_EXT = TEXT_EXT | ZIP_EXT | LO_EXT | {".pdf"}
SKIP_DIRS = {"node_modules", "target", "__pycache__", "venv"}
MAX_TEXT = 300_000
MAX_BYTES = 40 * 1024 * 1024


def connect(path):
    db = sqlite3.connect(path, timeout=60)
    db.execute("pragma journal_mode=wal")
    db.executescript("""
    create table if not exists files(
      id integer primary key, path text unique, lpath text, kind text, mtime integer, size integer,
      sens integer default 0, cmtime integer default 0, csize integer default 0);
    create index if not exists files_mtime on files(mtime);
    create virtual table if not exists docs using fts5(text, tokenize='trigram');
    """)
    return db


def strip_xml(x):
    x = re.sub(r"</(w:p|a:p|text:p|row|si)>", "\n", x)
    x = re.sub(r"<[^>]+>", " ", x)
    for a, b in (("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&apos;", "'")):
        x = x.replace(a, b)
    return re.sub(r"[ \t]+", " ", x)


def read_zip(path, ext):
    out = []
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        if ext == ".docx":
            parts = [n for n in names if n.startswith("word/") and re.match(r"word/(document|header\d*|footer\d*|footnotes)\.xml$", n)]
        elif ext == ".xlsx":
            parts = [n for n in names if n == "xl/sharedStrings.xml"]
        elif ext == ".pptx":
            parts = sorted(n for n in names if re.match(r"ppt/slides/slide\d+\.xml$", n))
        else:
            parts = [n for n in names if n == "content.xml"]
        for n in parts:
            out.append(strip_xml(z.read(n).decode("utf-8", "replace")))
            if sum(len(o) for o in out) > MAX_TEXT:
                break
    return "\n".join(out)


def read_pdf(path):
    r = subprocess.run(["pdftotext", "-q", "-enc", "UTF-8", "-l", "300", path, "-"], capture_output=True, timeout=90)
    return r.stdout.decode("utf-8", "replace")


def lo_convert(path, ext, lo_profile):
    target = {".doc": "txt:Text", ".rtf": "txt:Text", ".xls": "csv", ".ppt": "pdf"}[ext]
    tmp = tempfile.mkdtemp(prefix="mintos-idx-")
    try:
        subprocess.run(["soffice", f"-env:UserInstallation=file://{lo_profile}", "--headless", "--convert-to", target, "--outdir", tmp, path],
                       capture_output=True, timeout=120)
        for f in os.listdir(tmp):
            p = os.path.join(tmp, f)
            return read_pdf(p) if f.endswith(".pdf") else open(p, "rb").read().decode("utf-8", "replace")
        return ""
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def extract(path, lo_profile):
    ext = os.path.splitext(path)[1].lower()
    if ext in TEXT_EXT:
        with open(path, "rb") as f:
            b = f.read(MAX_TEXT * 2)
        try:
            return b.decode("utf-8")[:MAX_TEXT]
        except UnicodeDecodeError:
            return b.decode("cp1252", "replace")[:MAX_TEXT]
    if ext == ".pdf":
        return read_pdf(path)[:MAX_TEXT]
    if ext in ZIP_EXT:
        return read_zip(path, ext)[:MAX_TEXT]
    if ext in LO_EXT:
        return lo_convert(path, ext, lo_profile)[:MAX_TEXT]
    return ""


def walk(root, exclude, ignored, sens_names):
    ex = {e.lower() for e in exclude}
    ig = {i.lower() for i in ignored}
    sn = {s.lower() for s in sens_names}
    stack = [(root, 0, False)]
    while stack:
        d, depth, sens = stack.pop()
        try:
            it = list(os.scandir(d))
        except OSError:
            continue
        for e in it:
            name = e.name
            low = name.lower()
            if name.startswith(".") or low in ig:
                continue
            try:
                is_dir = e.is_dir(follow_symlinks=False)
                st = e.stat(follow_symlinks=False)
            except OSError:
                continue
            s = sens or (depth == 0 and low in sn)
            rel = os.path.relpath(e.path, root)
            if is_dir:
                yield rel, "d", int(st.st_mtime), 0, int(s)
                if (depth == 0 and low in ex) or low in SKIP_DIRS:
                    continue
                stack.append((e.path, depth + 1, s))
            elif e.is_file(follow_symlinks=False):
                yield rel, "f", int(st.st_mtime), st.st_size, int(s)


def scan(cfg):
    lock = open(cfg["db"] + ".lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        print("läuft bereits")
        return
    t0 = time.time()
    budget = cfg.get("budget_s", 4 * 3600)
    db = connect(cfg["db"])
    existing = {p: (i, m, s) for i, p, m, s in db.execute("select id, path, mtime, size from files")}
    seen = set()
    new = changed = 0
    for rel, kind, mtime, size, sens in walk(cfg["root"], cfg.get("exclude", []), cfg.get("ignored", []), cfg.get("sensitive", [])):
        seen.add(rel)
        old = existing.get(rel)
        if old is None:
            db.execute("insert into files(path,lpath,kind,mtime,size,sens) values(?,?,?,?,?,?)", (rel, rel.lower(), kind, mtime, size, sens))
            new += 1
        elif old[1] != mtime or old[2] != size:
            db.execute("update files set mtime=?, size=?, sens=? where id=?", (mtime, size, sens, old[0]))
            changed += 1
        else:
            db.execute("update files set sens=? where id=? and sens<>?", (sens, old[0], sens))
    gone = [(i,) for p, (i, _, _) in existing.items() if p not in seen]
    db.executemany("delete from docs where rowid=?", gone)
    db.executemany("delete from files where id=?", gone)
    db.commit()
    print(f"Namen: {len(seen)} Einträge, neu {new}, geändert {changed}, entfernt {len(gone)}, {int(time.time()-t0)} s", flush=True)

    lo_profile = cfg.get("lo_profile", os.path.expanduser("~/.cache/mintos-lo-index"))
    rows = db.execute("select id, path, mtime, size from files where kind='f' and (cmtime<>mtime or csize<>size) order by mtime desc").fetchall()
    skip = [(r[0],) for r in rows if os.path.splitext(r[1])[1].lower() not in CONTENT_EXT or os.path.basename(r[1]).startswith("~$")]
    db.executemany("update files set cmtime=mtime, csize=size where id=?", skip)
    db.commit()
    skipped = {s[0] for s in skip}
    rows = [r for r in rows if r[0] not in skipped]
    done = 0
    for fid, rel, mtime, size in rows:
        if time.time() - t0 > budget:
            break
        text = ""
        if size <= MAX_BYTES:
            try:
                text = extract(os.path.join(cfg["root"], rel), lo_profile)
            except Exception as ex:
                print("Fehler:", rel[:80], type(ex).__name__, flush=True)
        db.execute("delete from docs where rowid=?", (fid,))
        if text.strip():
            db.execute("insert into docs(rowid, text) values(?,?)", (fid, text))
        db.execute("update files set cmtime=mtime, csize=size where id=?", (fid,))
        done += 1
        if done % 50 == 0:
            db.commit()
    db.commit()
    left = db.execute("select count(*) from files where kind='f' and (cmtime<>mtime or csize<>size)").fetchone()[0]
    print(f"Inhalte: {done} verarbeitet, {left} offen, {int(time.time()-t0)} s", flush=True)


def search(q):
    db = connect(q["db"])
    words = [w for w in re.split(r"\s+", q.get("begriffe", "").lower()) if w]
    allow = bool(q.get("sensibel"))
    sub = q.get("unterordner", "").strip("/").lower()
    limit = int(q.get("limit", 30))
    mode = q.get("modus", "beides")
    cond, args = ["1=1"], []
    if sub:
        cond.append("(f.lpath = ? or f.lpath like ? escape '\\')")
        args += [sub, sub.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "/%"]
    base = " and ".join(cond)
    res, seen = [], set()
    hidden = 0

    def add(rows, snippet_idx=None):
        nonlocal hidden
        for r in rows:
            if r[0] in seen:
                continue
            if r[4] and not allow:
                hidden += 1
                continue
            seen.add(r[0])
            res.append({"path": r[1] + ("/" if r[2] == "d" else ""), "mtime": r[3], "sensibel": bool(r[4]),
                        "auszug": r[5] if snippet_idx is not None else None})

    if mode in ("name", "beides"):
        like = " and ".join(["f.lpath like ? escape '\\'"] * len(words)) if words else "f.path not like '%/%'"
        largs = ["%" + w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" for w in words]
        rows = db.execute(f"select f.id, f.path, f.kind, f.mtime, f.sens from files f where {base} and {like} order by f.mtime desc limit 400", args + largs).fetchall()
        add(rows)
    short = [w for w in words if len(w) < 3]
    long_ = [w for w in words if len(w) >= 3]
    if mode in ("inhalt", "beides") and long_:
        match = " AND ".join('"' + w.replace('"', '""') + '"' for w in long_)
        rows = db.execute(
            f"select f.id, f.path, f.kind, f.mtime, f.sens, snippet(docs, 0, '[', ']', ' … ', 14) from docs join files f on f.id = docs.rowid "
            f"where docs match ? and {base} order by rank limit 200", [match] + args).fetchall()
        add(rows, 5)
    open_ = db.execute("select count(*) from files where kind='f' and (cmtime<>mtime or csize<>size)").fetchone()[0]
    print(json.dumps({"treffer": res[:limit], "gesamt": len(res), "verborgen_sensibel": hidden, "inhalt_offen": open_,
                      "hinweis_kurz": bool(short and mode != "name")}, ensure_ascii=False))


if __name__ == "__main__":
    cfg = json.load(sys.stdin)
    {"scan": scan, "search": search}[sys.argv[1]](cfg)
