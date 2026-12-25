// Logical backup/restore fallback when pg_dump is absent (this VM's embedded
// Postgres ships no client tools; Docker/PC should prefer pg_dump — see
// scripts/backup.sh). Backup = every public table as JSON + migration tags.
// Restore = fresh DB, real migrations from packages/db/migrations, then rows
// inserted with FK triggers deferred in one transaction. Contains encrypted
// credentials exactly as the DB does: treat backup files as private.
import pg from "pg";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is not set (private .env)"); process.exit(1); }
const [cmd, arg, ...flags] = process.argv.slice(2);
const urlFor = (db) => { const u = new URL(url); u.pathname = "/" + db; return u.toString(); };
const client = async (u) => { const c = new pg.Client({ connectionString: u }); await c.connect(); return c; };

if (cmd === "backup") {
  const c = await client(url);
  const tables = (await c.query("select tablename from pg_tables where schemaname='public' order by tablename")).rows.map((r) => r.tablename);
  const data = {};
  for (const t of tables) data[t] = (await c.query(`select * from "${t}"`)).rows;
  await c.end();
  const dir = process.env.BACKUP_DIR ?? path.join(ROOT, ".local", "backups");
  await mkdir(dir, { recursive: true });
  const label = String(arg ?? "manual").replace(/[^a-zA-Z0-9-_]/g, "");
  const file = path.join(dir, `mailnex-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "Z")}-${label}.json`);
  const body = JSON.stringify({ app: "MailNex", kind: "logical-json", createdAt: new Date().toISOString(),
    database: new URL(url).pathname.slice(1),
    migrations: (await readdir(path.join(ROOT, "packages/db/migrations"))).filter((f) => f.endsWith(".sql")).sort(),
    tables: data });
  await writeFile(file, body, { mode: 0o600 });
  console.log(`backup written: ${file} (${body.length} bytes, ${tables.length} tables, private — encrypted credentials included as stored)`);
} else if (cmd === "restore") {
  const file = arg;
  const live = flags.includes("--live");
  if (live && !flags.includes("--confirm")) { console.error("Refusing: --live needs --confirm. Test with --scratch first."); process.exit(1); }
  const dump = JSON.parse(await readFile(file, "utf8"));
  if (dump.app !== "MailNex") { console.error("That is not a MailNex backup."); process.exit(1); }
  const target = live ? new URL(url).pathname.slice(1) : (process.env.SCRATCH_DB ?? "mailnex_restore_test");
  console.log(live ? `RESTORING LIVE DATABASE ${target}` : `Scratch restore into ${target} (live database untouched)`);
  const admin = await client(urlFor("postgres"));
  await admin.query(`DROP DATABASE IF EXISTS "${target}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${target}"`);
  await admin.end();
  const c = await client(urlFor(target));
  const migDir = path.join(ROOT, "packages/db/migrations");
  for (const f of (await readdir(migDir)).filter((x) => x.endsWith(".sql")).sort()) {
    const sql = (await readFile(path.join(migDir, f), "utf8")).replaceAll("--> statement-breakpoint", "");
    await c.query(sql);
  }
  // Record migrations the way drizzle does, or the next db:migrate would
  // try to re-apply 0000 over a restored database.
  const journal = JSON.parse(await readFile(path.join(migDir, "meta/_journal.json"), "utf8"));
  await c.query('CREATE SCHEMA IF NOT EXISTS drizzle');
  await c.query(`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations
    (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
  for (const e of journal.entries)
    await c.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ($1,$2)", [e.tag, e.when]);
  await c.query("BEGIN");
  try {
    // FK order stops mattering inside the transaction; append-only triggers
    // only block UPDATE/DELETE, so history inserts cleanly.
    await c.query("SET CONSTRAINTS ALL DEFERRED").catch(() => {});
    const fks = (await c.query(`select conname, conrelid::regclass::text as tbl from pg_constraint where contype='f'`)).rows;
    for (const f of fks) await c.query(`ALTER TABLE ${f.tbl} ALTER CONSTRAINT "${f.conname}" DEFERRABLE INITIALLY DEFERRED`).catch(() => {});
    let rows = 0;
    for (const [table, list] of Object.entries(dump.tables)) {
      if (!list.length || table.startsWith("__drizzle")) continue;
      const cols = Object.keys(list[0]);
      for (const row of list) {
        const vals = cols.map((k) => { const v = row[k];
          return v !== null && typeof v === "object" ? JSON.stringify(v) : v; });
        await c.query(`insert into "${table}" (${cols.map((k) => `"${k}"`).join(",")})
          values (${cols.map((_, i) => `$${i + 1}`).join(",")}) on conflict do nothing`, vals);
        rows++;
      }
    }
    await c.query("COMMIT");
    const check = (await c.query(`select (select count(*) from pg_tables where schemaname='public') t,
      (select count(*) from leads) l, (select count(*) from campaigns) c, (select count(*) from messages) m`)).rows[0];
    console.log(`restored ${rows} rows into ${target}: ${check.t} tables, ${check.l} leads, ${check.c} campaigns, ${check.m} messages`);
  } catch (e) { await c.query("ROLLBACK"); throw e; }
  await c.end();
} else { console.error("usage: db-backup.mjs backup [label] | restore <file.json> --scratch|--live --confirm"); process.exit(1); }
