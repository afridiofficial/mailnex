import { pool, ensureApprovedOffers } from "./index.ts";
import { readFileSync } from "node:fs";
import path from "node:path"; import { fileURLToPath } from "node:url";
// Idempotent MySQL migrate: runs database/mailnex-mysql.sql statement by
// statement against the DATABASE_URL database (aaPanel import of the same
// file also works). CREATE DATABASE/USE lines are skipped here so the
// configured database name always wins. Already-exists errors are ignored.
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../database/mailnex-mysql.sql");
const sqlText = readFileSync(file, "utf8").replace(/^--.*$/gm, "");
const statements = sqlText.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)
  .filter((s) => !/^(CREATE DATABASE|USE)\b/i.test(s));
const conn = await pool.getConnection();
let applied = 0, skipped = 0;
try {
  for (const st of statements) {
    try { await conn.query(st); applied++; }
    catch (e: any) {
      if (["ER_TABLE_EXISTS_ERROR", "ER_DUP_KEYNAME", "ER_FK_DUP_NAME", "ER_DUP_ENTRY"].includes(e.code)) skipped++;
      else throw e;
    }
  }
} finally { conn.release(); }
console.log(`mysql schema applied (${applied} statements, ${skipped} already present)`);
const approved = await ensureApprovedOffers("migrate");
console.log("approved offers ensured:", Object.values(approved).map((o: any) => `${o.slug} $${(o.priceAmountCents ?? 0) / 100}${o.isDefault ? " (default)" : ""}`).join(", "));
await pool.end();
