import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { and, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import * as schema from "./schema.ts";
export * from "./schema.ts";
export { schema };

// MySQL (aaPanel) from 0.9.3. Datetimes stored UTC: pool timezone 'Z' +
// app-side Date defaults in schema.ts. utf8mb4_unicode_ci makes LIKE/=
// case-insensitive, matching the old ILIKE use.
// Demo keeps a known local default so a fresh checkout boots; pilot/live
// must set DATABASE_URL (shared config validation also refuses to start).
const sendingMode = (process.env.SENDING_MODE ?? "demo").trim().toLowerCase();
if (!process.env.DATABASE_URL && sendingMode !== "demo")
  throw new Error("DATABASE_URL must be set when SENDING_MODE is pilot or live");
export const pool = mysql.createPool({
  uri: process.env.DATABASE_URL ?? "mysql://mailnex:mailnex_local_only@127.0.0.1:3306/mailnex",
  connectionLimit: 10, timezone: "Z", charset: "utf8mb4",
});
const rawDb = drizzle(pool, { schema, mode: "default" });

// --- PostgreSQL-compatibility wrapper -------------------------------------
// Codebase uses PG idioms MySQL lacks: .returning() (212 sites),
// .onConflictDoNothing/DoUpdate (50 sites). This wrapper translates them
// with identical observable semantics instead of rewriting safety-gate
// call sites:
//  - insert: ids generated app-side; returning() selects inserted rows by
//    PK. Duplicate-key + DoNothing => generated id never lands => [] like
//    PG. ON DUPLICATE KEY UPDATE pk=pk (not INSERT IGNORE) so FK/NOT NULL
//    errors still throw.
//  - onConflictDoUpdate: ON DUPLICATE KEY UPDATE; returning() selects by
//    conflict-target columns (pre-existing row, old id kept).
//  - update returning(): matching ids captured first, updated rows read
//    back — claim-before-send/stop-on-reply report exactly changed rows.
//  - delete returning(): rows read before deletion.
function pkOf(table: any) {
  const cols = getTableColumns(table);
  if (cols.id) return { key: "id", col: cols.id };
  if (cols.key) return { key: "key", col: cols.key };
  throw new Error("table without id/key pk");
}
function project(rows: any[], cols?: any) {
  if (!cols) return rows;
  return rows.map((r) => Object.fromEntries(Object.keys(cols).map((k) => [k, r[k]])));
}
function thenable(exec: () => Promise<any>, extra: any = {}) {
  return { ...extra,
    then: (res: any, rej: any) => exec().then(res, rej),
    catch: (rej: any) => exec().catch(rej),
    finally: (f: any) => exec().finally(f) };
}
function wrapInsert(executor: any, table: any) {
  return { values(v: any) {
    const rows = (Array.isArray(v) ? v : [v]).map((r: any) => ({ ...r }));
    const pk = pkOf(table);
    for (const r of rows) if (r[pk.key] === undefined || r[pk.key] === null)
      r[pk.key] = (pk.col as any).dataType === "number" ? 1 : randomUUID();
    let conflict: any = null;
    const build = () => {
      let q = executor.insert(table).values(Array.isArray(v) ? rows : rows[0]);
      if (conflict?.kind === "nothing")
        q = q.onDuplicateKeyUpdate({ set: { [pk.key]: sql.raw(`\`${pk.col.name}\``) } });
      if (conflict?.kind === "update") {
        const set = { ...conflict.set };
        const targets = Array.isArray(conflict.target) ? conflict.target : [conflict.target];
        if (!targets.includes(pk.col)) delete set[pk.key];
        q = q.onDuplicateKeyUpdate({ set });
      }
      return q;
    };
    const chain: any = thenable(async () => (await build())[0], {
      onConflictDoNothing(_cfg?: any) { conflict = { kind: "nothing" }; return chain; },
      onConflictDoUpdate(cfg: any) { conflict = { kind: "update", ...cfg }; return chain; },
      async returning(cols?: any) {
        await build();
        if (conflict?.kind === "update") {
          const all = getTableColumns(table);
          const targets = Array.isArray(conflict.target) ? conflict.target : [conflict.target];
          const conds = targets.map((t: any) =>
            eq(t, rows[0][Object.keys(all).find((k) => all[k] === t) as string]));
          return project(await executor.select().from(table).where(and(...conds)), cols);
        }
        const found = await executor.select().from(table)
          .where(inArray(pk.col, rows.map((r: any) => r[pk.key])));
        const byPk = new Map(found.map((r: any) => [String(r[pk.key]), r]));
        return project(rows.map((r: any) => byPk.get(String(r[pk.key]))).filter(Boolean), cols);
      },
    });
    return chain;
  } };
}
function wrapUpdate(executor: any, table: any) {
  return { set(values: any) {
    let cond: any;
    const pk = pkOf(table);
    const chain: any = thenable(async () => {
      let q = executor.update(table).set(values);
      if (cond) q = q.where(cond);
      return (await q)[0];
    }, {
      where(c: any) { cond = c; return chain; },
      async returning(cols?: any) {
        let q = executor.select({ pk: pk.col }).from(table);
        if (cond) q = q.where(cond);
        const ids = (await q).map((r: any) => r.pk);
        if (!ids.length) return [];
        let u = executor.update(table).set(values);
        if (cond) u = u.where(cond);
        await u;
        return project(await executor.select().from(table).where(inArray(pk.col, ids)), cols);
      },
    });
    return chain;
  } };
}
function wrapDelete(executor: any, table: any) {
  let cond: any;
  const chain: any = thenable(async () => {
    let q = executor.delete(table);
    if (cond) q = q.where(cond);
    return (await q)[0];
  }, {
    where(c: any) { cond = c; return chain; },
    async returning(cols?: any) {
      let q = executor.select().from(table);
      if (cond) q = q.where(cond);
      const found = await q;
      let d = executor.delete(table);
      if (cond) d = d.where(cond);
      await d;
      return project(found, cols);
    },
  });
  return chain;
}
function wrap(executor: any): any {
  return new Proxy(executor, {
    get(target, prop) {
      if (prop === "insert") return (table: any) => wrapInsert(target, table);
      if (prop === "update") return (table: any) => wrapUpdate(target, table);
      if (prop === "delete") return (table: any) => wrapDelete(target, table);
      if (prop === "transaction")
        return (cb: any, cfg?: any) => target.transaction((tx: any) => cb(wrap(tx)), cfg);
      const v = target[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
type Chain = any;
export type Db = Omit<typeof rawDb, "insert" | "update" | "delete" | "transaction"> & {
  insert(table: any): { values(v: any): Chain };
  update(table: any): { set(v: any): Chain };
  delete(table: any): Chain;
  transaction<T>(cb: (tx: Db) => Promise<T>, cfg?: any): Promise<T>;
};
export const db: Db = wrap(rawDb);

/** Transaction-scoped named mutex (replaces pg_advisory_xact_lock): the
 *  app_locks row lock is held until commit/rollback, same as PG. */
export async function lockTx(tx: any, name: string) {
  await tx.execute(sql`insert into app_locks (name) values (${name}) on duplicate key update name = name`);
  await tx.execute(sql`select name from app_locks where name = ${name} for update`);
}

export * from "./approved-offers.ts";
