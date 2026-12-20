#!/home/copilot/voice/venv/bin/python
"""Verbindungstest für die Einrichtung: Eingabe JSON auf stdin, Ausgabe JSON. Das Passwort wird nie ausgegeben."""
import imaplib, ipaddress, json, re, smtplib, socket, sys

pw = ""


def check_host(h):
    if not re.match(r"^[A-Za-z0-9]([A-Za-z0-9.-]{0,120}[A-Za-z0-9])?$", h or "") or "." not in h:
        raise RuntimeError("Servername ungültig")
    for info in socket.getaddrinfo(h, None):
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise RuntimeError("Server liegt nicht im Internet")


try:
    req = json.loads(sys.stdin.read() or "{}")
    if req.get("aktion") != "imap":
        raise RuntimeError("unbekannte Aktion")
    pw = str(req.get("password", ""))
    user = str(req["user"])
    check_host(str(req["host"]))
    m = imaplib.IMAP4_SSL(str(req["host"]), 993, timeout=20)
    try:
        m.login(user, pw)
    except Exception as e:
        raise RuntimeError("IMAP: " + str(e))
    finally:
        try:
            m.logout()
        except Exception:
            pass
    if req.get("smtp_host"):
        check_host(str(req["smtp_host"]))
        try:
            with smtplib.SMTP_SSL(str(req["smtp_host"]), 465, timeout=20) as sm:
                sm.login(user, pw)
        except Exception as e:
            raise RuntimeError("SMTP: " + str(e))
    print(json.dumps({"ok": True}))
except Exception as e:
    msg = str(e)
    if pw:
        msg = msg.replace(pw, "***")
    print(json.dumps({"ok": False, "fehler": f"{type(e).__name__}: {msg}"[:200]}))
