// Fails if captured logs contain tokens, user names or Windows profile paths. Usage: logscan [files...] (default: LOG_FILE, logs/*.log)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const files = process.argv.slice(2).length ? process.argv.slice(2)
  : [process.env.LOG_FILE, ...(existsSync("logs") ? readdirSync("logs").map((f) => join("logs", f)) : [])].filter((f): f is string => !!f && existsSync(f));
const PATTERNS: [string, RegExp][] = [
  ["bearer token", /Bearer\s+[A-Za-z0-9_-]{20,}/],
  ["raw access token", /"accessToken"\s*:\s*"[A-Za-z0-9_-]{20,}"/],
  ["plan token in URL", /[?&]t=[A-Za-z0-9_-]{20,}/],
  ["password field", /"password"\s*:\s*"(?!\[redacted\])[^"]+"/],
  ["session cookie", /ddh_admin=[A-Za-z0-9_-]{20,}/],
  ["windows profile path", /[A-Za-z]:\\\\?Users\\\\?[^\\"\s]+/i],
  ["handoff code in URL", /\/v1\/handoff\/[A-Z0-9]{4}-?[A-Z0-9]{4}/],
];
let hits = 0;
for (const f of files) {
  readFileSync(f, "utf8").split("\n").forEach((line, i) => {
    for (const [name, re] of PATTERNS) if (re.test(line)) { hits++; console.error(`${f}:${i + 1}: ${name}`); }
  });
}
console.log(`logscan: ${files.length} file(s), ${hits} hit(s)`);
process.exit(hits ? 1 : 0);
