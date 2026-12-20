// Optionaler Fernzugriff per ngrok: startet den ngrok-Agenten als Kindprozess und meldet die öffentliche URL.
// Zugangsdaten (Authtoken) liegen in tunnel.json (600), werden nie zurückgegeben oder geloggt.
import { spawn, execFile } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync, createWriteStream } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

const HOME = homedir();
const DIR = join(HOME, "ngrok");
const BIN = join(DIR, "ngrok");
const CONF = join(DIR, "ngrok.yml");
const FILE = join(HOME, "bot", "tunnel.json");
const DL = "https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-linux-amd64.tgz";

const readCfg = () => { try { return JSON.parse(readFileSync(FILE, "utf8")); } catch { return {}; } };
const writeCfg = (c) => { writeFileSync(FILE, JSON.stringify(c, null, 2), { mode: 0o600 }); try { chmodSync(FILE, 0o600); } catch { /* egal */ } };

export function createTunnel({ log, port }) {
  let child = null, url = "", error = "", starting = false, retry = null, stopping = false, fails = 0;

  const installed = () => existsSync(BIN);
  const redact = (s) => String(s ?? "").replace(/[A-Za-z0-9_]{24,}/g, "***").slice(0, 300);

  async function install() {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const r = await fetch(DL, { signal: AbortSignal.timeout(120000) });
    if (!r.ok || !r.body) throw new Error(`Download fehlgeschlagen (${r.status})`);
    const tgz = join(DIR, "ngrok.tgz");
    await pipeline(Readable.fromWeb(r.body), createWriteStream(tgz));
    await new Promise((ok, no) => execFile("tar", ["-xzf", tgz, "-C", DIR, "ngrok"], (e) => (e ? no(e) : ok())));
    chmodSync(BIN, 0o755);
    if (!existsSync(CONF)) writeFileSync(CONF, "version: \"3\"\n", { mode: 0o600 });
    log("Tunnel: ngrok installiert");
  }

  function launch() {
    const cfg = readCfg();
    if (child || !cfg.enabled || !cfg.token || !installed()) return;
    stopping = false; url = ""; error = ""; starting = true;
    const args = ["http", String(port), "--config", CONF, "--log", "stdout", "--log-format", "json"];
    if (cfg.domain) args.push("--url", `https://${cfg.domain}`);
    const proc = spawn(BIN, args, { env: { ...process.env, NGROK_AUTHTOKEN: cfg.token }, stdio: ["ignore", "pipe", "pipe"] });
    child = proc;
    let buf = "";
    const onData = (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.msg === "started tunnel" && j.url) { url = String(j.url).replace(/\/$/, ""); starting = false; error = ""; fails = 0; log("Tunnel: erreichbar unter", url); }
        else if (j.err && j.err !== "<nil>") error = redact(j.err);
        else if (j.lvl === "eror" && j.msg) error = redact(j.msg);
      }
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    proc.on("error", (e) => { if (child === proc) error = redact(e.message); });
    proc.on("exit", (code) => {
      if (child !== proc) return; // alter, absichtlich beendeter Prozess
      child = null; url = ""; starting = false;
      if (stopping) return;
      fails++;
      if (!error) error = `ngrok beendet (Code ${code})`;
      log("Tunnel beendet:", error);
      if (readCfg().enabled && fails < 6) retry = setTimeout(launch, Math.min(60000, 5000 * fails));
    });
  }

  function stop() {
    stopping = true;
    clearTimeout(retry);
    const old = child;
    child = null; url = ""; starting = false;
    if (old) old.kill("SIGTERM");
  }

  async function configure({ token, domain, enabled }) {
    const cfg = readCfg();
    if (token !== undefined && token !== "") cfg.token = String(token).trim().slice(0, 200);
    if (domain !== undefined) cfg.domain = String(domain).trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").slice(0, 120);
    if (enabled !== undefined) cfg.enabled = !!enabled;
    writeCfg(cfg);
    stop();
    await new Promise((r) => setTimeout(r, 3000)); // ngrok-Server braucht einen Moment, bis der alte Endpunkt frei ist
    fails = 0; error = "";
    if (cfg.enabled) {
      if (!installed()) await install();
      launch();
      for (let i = 0; i < 40 && !url && child && !error; i++) await new Promise((r) => setTimeout(r, 500));
    }
  }

  const state = () => {
    const c = readCfg();
    return { installed: installed(), hasToken: !!c.token, domain: c.domain ?? "", enabled: !!c.enabled, running: !!url, starting: starting && !url, url, error };
  };

  return { state, configure, launch, stop, active: () => !!url, url: () => url };
}
