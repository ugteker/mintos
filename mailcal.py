#!/home/copilot/voice/venv/bin/python
"""Lesender Zugriff auf Gmail (IMAP, readonly) und Kalender (geheime iCal-Adresse).
Eingabe: JSON auf stdin, Ausgabe: JSON auf stdout. Zugangsdaten aus ~/bot/.env, werden nie ausgegeben.
Lesen: IMAP nur schreibgeschützt (BODY.PEEK). Senden (Aktion "senden") darf nur der Bot-Code nach Bestätigung des Nutzers aufrufen."""
import email, imaplib, ipaddress, json, os, re, smtplib, socket, sys, urllib.request
from datetime import date, datetime, timedelta
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.utils import parsedate_to_datetime
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Berlin")
ENV = {}


def load_env(path):
    try:
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.strip().split("=", 1)
                ENV[k.strip()] = v.strip().strip('"').strip("'")
    except OSError:
        pass


load_env(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))


def hdr(v):
    try:
        return str(make_header(decode_header(v or ""))).replace("\n", " ").strip()
    except Exception:
        return (v or "")[:200]


VARS = {"user": "MAIL_USER", "pw": "MAIL_APP_PASSWORD", "cal": "CAL_ICAL_URL"}
ACC = {"imap_host": None, "imap_port": 993, "smtp_host": None, "smtp_port": 465, "from_addr": None}
HOST_RE = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9.-]{0,120}[A-Za-z0-9])?$")


def check_host(h):
    if not HOST_RE.match(h or "") or "." not in h:
        raise RuntimeError("Servername ungültig")
    for info in socket.getaddrinfo(h, None):
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise RuntimeError("Server liegt nicht im Internet")


def connect():
    user, pw = ENV.get(VARS["user"]), ENV.get(VARS["pw"])
    if not user or not pw:
        raise RuntimeError("MAIL_USER/MAIL_APP_PASSWORD fehlen in .env")
    host = ACC["imap_host"] or ENV.get("MAIL_IMAP_HOST", "imap.gmail.com")
    if ACC["imap_host"]:
        check_host(host)
    m = imaplib.IMAP4_SSL(host, ACC["imap_port"], timeout=30)
    m._encoding = "utf-8"
    m.login(user, pw.replace(" ", ""))
    return m


def all_mail_names(m):
    names = []
    try:
        typ, data = m.list()
    except Exception:
        return names
    for raw in data or []:
        line = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else str(raw)
        mt = re.match(r'\((?P<flags>[^)]*)\)\s+(?:"[^"]*"|NIL)\s+(?P<name>.+)$', line)
        if not mt:
            continue
        name = mt.group("name").strip()
        if name.startswith('"') and name.endswith('"'):
            name = name[1:-1].replace('\\"', '"')
        if "\\All" in mt.group("flags"):
            names.insert(0, name)
        elif re.search(r"(alle nachrichten|all mail)$", name, re.I):
            names.append(name)
    return names


def select(m, ordner):
    if ordner != "alle":
        names = ["INBOX"]
    else:
        names = all_mail_names(m) + ["[Gmail]/Alle Nachrichten", "[Google Mail]/Alle Nachrichten", "[Gmail]/All Mail", "[Google Mail]/All Mail"]
    for n in names:
        typ, _ = m.select('"' + n.replace('\\', '\\\\').replace('"', '\\"') + '"', readonly=True)
        if typ == "OK":
            return
    raise RuntimeError("Ordner nicht gefunden")


def mails(p):
    limit = max(1, min(int(p.get("limit") or 10), 25))
    m = connect()
    try:
        select(m, p.get("ordner", "INBOX"))
        crit = []
        if p.get("nur_ungelesen"):
            crit.append("UNSEEN")
        tage = int(p.get("tage") or 7)
        crit += ["SINCE", (date.today() - timedelta(days=tage)).strftime("%d-%b-%Y")]
        suche = (p.get("suche") or "").strip()
        if suche:
            q = suche.replace("\\", "\\\\").replace('"', '\\"')
            typ, data = m.uid("SEARCH", "CHARSET", "UTF-8", "X-GM-RAW", f'"{q}"'.encode("utf-8") if not q.isascii() else f'"{q}"', *crit)
        else:
            typ, data = m.uid("SEARCH", None, *crit)
        if typ != "OK":
            raise RuntimeError("Suche fehlgeschlagen")
        uids = data[0].split()[-limit:][::-1]
        out = []
        for u in uids:
            typ, d = m.uid("FETCH", u, "(FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
            if typ != "OK" or not d or not isinstance(d[0], tuple):
                continue
            msg = email.message_from_bytes(d[0][1])
            gelesen = b"\\Seen" in d[0][0]
            try:
                datum = parsedate_to_datetime(msg["Date"]).astimezone(TZ).strftime("%Y-%m-%d %H:%M")
            except Exception:
                datum = ""
            out.append({"uid": u.decode(), "von": hdr(msg["From"])[:120], "betreff": hdr(msg["Subject"])[:200], "datum": datum, "gelesen": gelesen})
        return out
    finally:
        try:
            m.logout()
        except Exception:
            pass


def text_of(msg):
    plain, html, anh = None, None, []
    for part in msg.walk():
        if part.is_multipart():
            continue
        fn = part.get_filename()
        if fn:
            anh.append(hdr(fn))
            continue
        ct = part.get_content_type()
        if ct in ("text/plain", "text/html"):
            try:
                body = part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
            except Exception:
                continue
            if ct == "text/plain" and plain is None:
                plain = body
            elif ct == "text/html" and html is None:
                html = body
    if plain is None and html:
        h = re.sub(r"(?is)<(script|style|head)[\s\S]*?</\1>", " ", html)
        h = re.sub(r"(?i)<(br|/p|/div|/li|/tr|/h[1-6])[^>]*>", "\n", h)
        plain = re.sub(r"<[^>]+>", " ", h)
        plain = plain.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    plain = re.sub(r"[ \t]+", " ", plain or "")
    plain = re.sub(r"\n\s*\n+", "\n\n", plain).strip()
    return plain, anh


def mail_lesen(p):
    uid = str(p.get("uid", "")).strip()
    if not uid.isdigit():
        raise RuntimeError("uid ungültig")
    m = connect()
    try:
        select(m, p.get("ordner", "INBOX"))
        typ, d = m.uid("FETCH", uid, "(BODY.PEEK[])")
        if typ != "OK" or not d or not isinstance(d[0], tuple):
            raise RuntimeError("Nachricht nicht gefunden")
        msg = email.message_from_bytes(d[0][1])
        text, anh = text_of(msg)
        return {"von": hdr(msg["From"]), "an": hdr(msg["To"])[:200], "betreff": hdr(msg["Subject"]), "datum": hdr(msg["Date"]), "anhaenge": anh[:10], "text": text[:6000], "gekuerzt": len(text) > 6000}
    finally:
        try:
            m.logout()
        except Exception:
            pass


ADDR = re.compile(r"^[^\s<>\"',;()\[\]\\]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def senden(p):
    an = [a.strip() for a in (p.get("an") or []) if str(a).strip()]
    if not 1 <= len(an) <= 3 or not all(ADDR.match(a) for a in an):
        raise RuntimeError("Empfänger ungültig (1 bis 3 Adressen)")
    betreff = re.sub(r"[\r\n]+", " ", str(p.get("betreff") or "")).strip()[:200]
    text = str(p.get("text") or "")
    if not betreff or not text.strip() or len(text) > 2500:
        raise RuntimeError("Betreff/Text fehlen oder Text zu lang")
    user, pw = ENV.get(VARS["user"]), ENV.get(VARS["pw"])
    if not user or not pw:
        raise RuntimeError("MAIL_USER/MAIL_APP_PASSWORD fehlen in .env")
    msg = EmailMessage()
    absender = ACC["from_addr"] or user
    if not ADDR.match(absender):
        raise RuntimeError("Absenderadresse fehlt für dieses Konto")
    msg["From"], msg["To"], msg["Subject"] = absender, ", ".join(an), betreff
    msg.set_content(text)
    shost = ACC["smtp_host"] or ENV.get("MAIL_SMTP_HOST", "smtp.gmail.com")
    if ACC["smtp_host"]:
        check_host(shost)
    with smtplib.SMTP_SSL(shost, ACC["smtp_port"], timeout=30) as sm:
        sm.login(user, pw.replace(" ", ""))
        sm.send_message(msg)
    return {"gesendet": True}


def termine(p):
    import icalendar, recurring_ical_events
    zurueck = max(0, min(int(p.get("tage_zurueck") or 0), 60))
    voraus = max(1, min(int(p.get("tage_voraus") or 7), 90))
    start = datetime.combine(date.today() - timedelta(days=zurueck), datetime.min.time(), TZ)
    ende = datetime.combine(date.today() + timedelta(days=voraus), datetime.min.time(), TZ)
    mit_beschr = bool(p.get("mit_beschreibung"))
    cals = VARS["cal"] if isinstance(VARS["cal"], list) else [VARS["cal"]]
    mehrere = len(cals) > 1
    ev, fehler, vorhanden = [], [], 0
    for var in cals:
        url = ENV.get(var, "")
        name = re.sub(r"^CAL_(ICAL_)?(URL_)?|_URL$", "", var).replace("_", " ").title() or var
        if not url.startswith("https://"):
            continue
        vorhanden += 1
        try:
            raw = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "mintos-bot"}), timeout=30).read(20_000_000)
            cal = icalendar.Calendar.from_ical(raw)
            events = list(recurring_ical_events.of(cal).between(start, ende))
        except Exception:
            fehler.append(name)
            continue
        for e in events:
            s, en = e.get("DTSTART").dt, e.get("DTEND").dt if e.get("DTEND") else None
            ganz = not isinstance(s, datetime)
            key = datetime.combine(s, datetime.min.time(), TZ) if ganz else s.astimezone(TZ)
            item = {
                "beginn": s.isoformat() if ganz else s.astimezone(TZ).strftime("%Y-%m-%d %H:%M"),
                "ende": (en.isoformat() if ganz else en.astimezone(TZ).strftime("%Y-%m-%d %H:%M")) if en else None,
                "ganztaegig": ganz,
                "titel": str(e.get("SUMMARY", ""))[:200],
                "ort": str(e.get("LOCATION", ""))[:150],
            }
            if mehrere:
                item["kalender"] = name
            if mit_beschr:
                item["beschreibung"] = str(e.get("DESCRIPTION", ""))[:300]
            ev.append((key, item))
    if not vorhanden:
        raise RuntimeError("Kalender-URL fehlt oder ist nicht https")
    if fehler and not ev and len(fehler) == vorhanden:
        raise RuntimeError("Kalender nicht abrufbar: " + ", ".join(fehler))
    ev.sort(key=lambda x: x[0])
    erg = [i for _, i in ev][:80]
    if fehler:
        erg.append({"hinweis": "Nicht abrufbar: " + ", ".join(fehler)})
    return erg


if __name__ == "__main__":
    try:
        req = json.loads(sys.stdin.read() or "{}")
        a = req.get("aktion")
        ef = str(req.get("env_file") or "")
        if ef.startswith("/home/copilot/profile/") and ef.endswith("/.env") and ".." not in ef:
            load_env(ef)
        for k, f in (("user", "user_var"), ("pw", "pw_var"), ("cal", "cal_var")):
            v = req.get(f)
            if isinstance(v, list):
                v = [x for x in v[:10] if re.fullmatch(r"[A-Z0-9_]+", str(x))]
                if v:
                    VARS[k] = v
            elif v and re.fullmatch(r"[A-Z0-9_]+", str(v)):
                VARS[k] = v
        for k in ("imap_host", "smtp_host"):
            v = req.get(k)
            if v:
                ACC[k] = str(v).strip().lower()[:120]
        for k in ("imap_port", "smtp_port"):
            if req.get(k):
                if int(req[k]) not in (993, 465):
                    raise RuntimeError("Port nicht erlaubt (nur SSL: 993/465)")
                ACC[k] = int(req[k])
        if req.get("from_addr"):
            ACC["from_addr"] = str(req["from_addr"]).strip()[:120]
        fn = {"mails": mails, "mail_lesen": mail_lesen, "termine": termine, "senden": senden}.get(a)
        if not fn:
            raise RuntimeError("unbekannte Aktion")
        print(json.dumps({"ok": True, "daten": fn(req)}, ensure_ascii=False))
    except Exception as e:
        msg = str(e)
        for k in [x for v in VARS.values() for x in (v if isinstance(v, list) else [v])]:
            if ENV.get(k):
                msg = msg.replace(ENV[k], "***")
        print(json.dumps({"ok": False, "fehler": f"{type(e).__name__}: {msg}"[:300]}, ensure_ascii=False))
