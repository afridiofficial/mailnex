#!/usr/bin/env node
// One job: mark an ops_jobs row from a host script, with bound parameters.
// Used by scripts/backup-consumer.sh when there is no Docker stack to run
// psql inside. Values arrive by environment, never argv, and the statement
// is fixed here — this is deliberately not a general SQL runner.
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
let url = process.env.DATABASE_URL;
if (!url) {
  try {
    url = readFileSync(path.join(ROOT, ".env"), "utf8")
      .split("\n").find((l) => l.startsWith("DATABASE_URL="))?.slice(13).trim();
  } catch { /* handled below */ }
}
if (!url) { console.error("DATABASE_URL is not set"); process.exit(1); }
const { OPS_JOB: id, OPS_STATUS: status, OPS_FILE: file = "", OPS_BYTES: bytes = "0" } = process.env;
if (!/^[0-9a-f-]{36}$/.test(id ?? "") || !["running", "done", "failed"].includes(status ?? "")) {
  console.error("bad job id or status"); process.exit(1);
}
const c = new pg.Client({ connectionString: url });
await c.connect();
await c.query(
  `update ops_jobs set status=$2, updated_at=now(),
     completed_at = case when $2 in ('done','failed') then now() end,
     result = jsonb_build_object('file',$3::text,'bytes',$4::bigint,'consumer','scripts/backup-consumer.sh')
   where id=$1`,
  [id, status, file, Number(bytes) || 0]);
await c.end();
