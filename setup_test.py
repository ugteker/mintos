#!/home/copilot/voice/venv/bin/python
"""Verbindungstest für die Einrichtung: Eingabe JSON auf stdin, Ausgabe JSON. Das Passwort wird nie ausgegeben."""
import imaplib, json, sys

pw = ""
try:
    req = json.loads(sys.stdin.read() or "{}")
    if req.get("aktion") != "imap":
        raise RuntimeError("unbekannte Aktion")
    pw = str(req.get("password", ""))
    m = imaplib.IMAP4_SSL(str(req["host"]), 993, timeout=20)
    try:
        m.login(str(req["user"]), pw)
    finally:
        try:
            m.logout()
        except Exception:
            pass
    print(json.dumps({"ok": True}))
except Exception as e:
    msg = str(e)
    if pw:
        msg = msg.replace(pw, "***")
    print(json.dumps({"ok": False, "fehler": f"{type(e).__name__}: {msg}"[:200]}))
