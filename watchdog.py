#!/usr/bin/env python3
"""Wächter für mintos-bot: Fehler melden, sichere Standardreparaturen, Rückfall nach KI-Korrektur.
Läuft per Timer (mintos-watchdog.timer) alle 15 Minuten, unabhängig vom Bot."""
import json, os, re, shutil, subprocess, sys, time, urllib.request
from datetime import datetime
from pathlib import Path

HOME = Path.home()
BOT = HOME / "bot"
WD = BOT / "watchdog"
REPORTS = HOME / "reports"
STATE = WD / "state.json"
FINDINGS = WD / "findings.json"
PENDING = WD / "pending-fix.json"
CONFIG = WD / "config.json"
LOG = REPORTS / "watchdog.log"
NODE = HOME / "node/current/bin/node"
SIGNAL_URL = "http://127.0.0.1:8085"

ERR = re.compile(r"Fehler|error|Timeout|ENOENT|EXDEV|EACCES|Traceback|Exception|unhandled|rejected|edit_docx:|Briefing-Fehler", re.I)
IGNORE = re.compile(r"aborted|Vollmodus: Befehl|fetch_web:|Aufklappbares Zitat|Freigabe nicht erteilt|Chromecast|Sprachausgabe-Fehler: .*leer", re.I)
MAX_RESTARTS_PER_HOUR = 3
REPORT_AGAIN_AFTER = 24 * 3600


def now():
    return int(time.time())


def stamp(t=None):
    return datetime.fromtimestamp(t or now()).strftime("%Y-%m-%d %H:%M:%S")


def log(msg):
    REPORTS.mkdir(parents=True, exist_ok=True)
    with open(LOG, "a") as f:
        f.write(f"{stamp()} {msg}\n")


def load(path, default):
    try:
        return json.loads(path.read_text())
    except Exception:
        return default


def save(path, data):
    WD.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    os.chmod(tmp, 0o600)
    tmp.replace(path)


def sh(*args, timeout=60):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout)


def active(unit):
    return sh("systemctl", "--user", "is-active", unit).stdout.strip() == "active"


def restart(unit, state, why):
    recent = [t for t in state["restarts"] if t > now() - 3600]
    if len(recent) >= MAX_RESTARTS_PER_HOUR:
        log(f"Neustart {unit} übersprungen (Limit {MAX_RESTARTS_PER_HOUR}/h): {why}")
        return False
    sh("systemctl", "--user", "restart", unit)
    state["restarts"] = recent + [now()]
    log(f"Neustart {unit}: {why}")
    time.sleep(15)
    return active(unit)


def signal_ok():
    try:
        req = urllib.request.Request(
            SIGNAL_URL + "/api/v1/rpc",
            data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "version"}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as r:
            return "result" in json.loads(r.read())
    except Exception:
        return False


def journal(unit, since):
    out = sh("journalctl", "--user", "-u", unit, "--since", stamp(since), "-o", "short-iso", "--no-pager", timeout=60).stdout
    return out.splitlines()


def signature(line):
    s = re.sub(r"^\S+\s+\S+\s+\S+\[\d+\]:\s*", "", line)
    s = re.sub(r"\d{4}-\d\d-\d\dT[\d:.]+Z\s*", "", s)
    s = re.sub(r"\d+", "#", s)
    return s[:120]


def check_pending_fix(state, notes):
    pf = load(PENDING, None)
    if not pf or pf.get("done"):
        return
    age = now() - pf["applied"]
    lines = journal("mintos-bot", pf["applied"] - 5)
    ok = any("Signal verbunden" in l for l in lines) and active("mintos-bot")
    if ok and age >= 180:
        pf["done"] = True
        save(PENDING, pf)
        notes.append(f"✅ Korrektur {pf['id']} läuft stabil (Dienst aktiv, Signal verbunden).")
        log(f"Korrektur {pf['id']} bestätigt")
    elif not ok and age >= 150:
        backup = Path(pf["backup"])
        target = Path(pf["file"])
        if backup.exists():
            shutil.copy2(backup, target)
            sh("systemctl", "--user", "restart", "mintos-bot")
            time.sleep(15)
        pf["done"] = True
        pf["rolled_back"] = True
        save(PENDING, pf)
        notes.append(f"⏪ Korrektur {pf['id']} zurückgenommen: Dienst startete nicht sauber. Original aus {backup.name} wiederhergestellt, Dienst aktiv: {active('mintos-bot')}.")
        log(f"Rollback Korrektur {pf['id']}")


def main():
    WD.mkdir(parents=True, exist_ok=True)
    os.chmod(WD, 0o700)
    cfg = load(CONFIG, {"enabled": True, "repair": True})
    if not cfg.get("enabled", True):
        return
    state = load(STATE, {"cursor": now() - 900, "reported": {}, "restarts": [], "signal_fail": 0})
    notes = []

    # Standardreparaturen
    if cfg.get("repair", True):
        for unit in ("mintos-signal", "mintos-bot"):
            if not active(unit):
                ok = restart(unit, state, "Dienst war nicht aktiv")
                notes.append(f"🔧 {unit} war nicht aktiv, neu gestartet: {'ok' if ok else 'FEHLGESCHLAGEN'}")
        if active("mintos-signal") and not signal_ok():
            state["signal_fail"] += 1
            if state["signal_fail"] >= 2:
                ok = restart("mintos-signal", state, "Signal-Schnittstelle antwortet nicht")
                notes.append(f"🔧 Signal antwortete nicht, neu gestartet: {'ok' if ok else 'FEHLGESCHLAGEN'}")
                state["signal_fail"] = 0
        else:
            state["signal_fail"] = 0

    # Datenträger
    for path, name in (("/", "Systemplatte"), ("/mnt/local", "/mnt/local"), ("/mnt/usb2", "/mnt/usb2")):
        try:
            u = shutil.disk_usage(path)
            if u.used / u.total > 0.92:
                key = f"disk:{path}"
                if now() - state["reported"].get(key, 0) > REPORT_AGAIN_AFTER:
                    state["reported"][key] = now()
                    notes.append(f"💾 {name} zu {u.used * 100 // u.total} % voll.")
        except Exception:
            pass

    check_pending_fix(state, notes)

    # Fehler im Journal
    since = state["cursor"]
    state["cursor"] = now()
    found = {}
    for unit in ("mintos-bot", "mintos-signal"):
        for line in journal(unit, since):
            if ERR.search(line) and not IGNORE.search(line):
                sig = unit[7:] + ": " + signature(line)
                f = found.setdefault(sig, {"unit": unit, "count": 0, "sample": line[:400]})
                f["count"] += 1
    findings = load(FINDINGS, [])
    new = []
    for sig, f in found.items():
        if now() - state["reported"].get(sig, 0) < REPORT_AGAIN_AFTER:
            continue
        state["reported"][sig] = now()
        item = {"id": f"f{now()}-{len(findings) + len(new)}", "sig": sig, "unit": f["unit"], "count": f["count"], "sample": f["sample"], "first": stamp(), "status": "neu"}
        new.append(item)
    if new:
        findings = (findings + new)[-50:]
        save(FINDINGS, findings)
        lines = [f"- {i['unit']} ({i['count']}×): {i['sample'][:200]}" for i in new[:8]]
        notes.append("⚠️ Neue Fehler im Journal:\n" + "\n".join(lines))
        log(f"{len(new)} neue Fehler gemeldet")

    state["reported"] = {k: v for k, v in state["reported"].items() if now() - v < 7 * 86400}
    save(STATE, state)
    if notes:
        REPORTS.mkdir(parents=True, exist_ok=True)
        name = REPORTS / f"{datetime.now().strftime('%Y-%m-%d-%H%M')}-watchdog.md"
        name.write_text("# Wächter\n\n" + "\n\n".join(notes) + "\n")
        os.chmod(name, 0o600)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"Wächter-Fehler: {e}")
        sys.exit(1)
