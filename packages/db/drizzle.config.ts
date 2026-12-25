import { defineConfig } from "drizzle-kit";
export default defineConfig({ schema:"./packages/db/src/schema.ts", out:"./packages/db/migrations-mysql", dialect:"mysql",
 dbCredentials:{ url: process.env.DATABASE_URL ?? "mysql://mailnex:mailnex_local_only@127.0.0.1:3306/mailnex" }});
