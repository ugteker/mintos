// Kopplungslink (15 Min., einmal): node web-pair.mjs <profil-id>
// Dauerhaftes Zugriffstoken (ersetzt das alte, wird nur einmal angezeigt): node web-pair.mjs <profil-id> --token
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPairCode, createAccessToken } from "./web.mjs";

const pid = process.argv[2];
const profiles = JSON.parse(readFileSync(join(homedir(), "bot", "profiles.json"), "utf8"));
if (!profiles.some((p) => p.id === pid && p.keys?.some((k) => k.startsWith("wb:")))) {
  console.error("Profil unbekannt oder ohne wb:-Schlüssel");
  process.exit(1);
}
const env = Object.fromEntries(readFileSync(join(homedir(), "bot", ".env"), "utf8").split("\n").map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
if (process.argv[3] === "--token") {
  console.log(createAccessToken(pid));
  process.exit(0);
}
console.log(`${env.WEB_PUBLIC_URL || `http://${env.WEB_HOST || "192.168.1.68"}:${env.WEB_HTTP_PORT || 8080}`}/#pair=${createPairCode(pid)}`);
