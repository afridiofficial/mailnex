#!/usr/bin/env node
// Worker healthcheck: the worker has no HTTP port, so ask Redis whether its
// heartbeat (worker:heartbeat, refreshed every 30s, EX 180) is fresh.
// Plain RESP over a socket — no dependency, no tsx, a few MB, exits fast.
// Exit 0 = fresh heartbeat. Anything else = unhealthy, with the reason.
import net from "node:net";

const url = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:56379");
const maxAgeMs = Number(process.env.WORKER_HEARTBEAT_MAX_MS ?? 150_000);
const enc = (...parts) =>
  `*${parts.length}\r\n` + parts.map((p) => `$${Buffer.byteLength(p)}\r\n${p}\r\n`).join("");

const sock = net.connect(Number(url.port || 6379), url.hostname);
let buf = "";
const fail = (why) => { console.error(`worker unhealthy: ${why}`); sock.destroy(); process.exit(1); };
sock.setTimeout(4000, () => fail("redis did not answer in 4s"));
sock.on("error", (e) => fail(`redis unreachable (${e.code ?? e.message})`));
sock.on("connect", () => {
  const pass = decodeURIComponent(url.password || "");
  if (pass) sock.write(enc("AUTH", ...(url.username ? [decodeURIComponent(url.username), pass] : [pass])));
  sock.write(enc("GET", "worker:heartbeat"));
});
sock.on("data", (d) => {
  buf += d.toString();
  if (buf.startsWith("-")) return fail("redis refused the request (password?)");
  const m = buf.match(/(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/);
  if (m) {
    const age = Date.now() - Date.parse(m[1]);
    if (age > maxAgeMs) return fail(`heartbeat is ${Math.round(age / 1000)}s old`);
    console.log(`worker ok: heartbeat ${Math.round(age / 1000)}s old`);
    sock.end(); process.exit(0);
  }
  if (buf.includes("$-1")) return fail("no heartbeat key (worker down, or Redis was flushed)");
});
