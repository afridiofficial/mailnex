// Tiny psql replacement (embedded Postgres ships no client tools)
import pg from "pg";
const [cmd,...rest]=process.argv.slice(2);
const base={host:"127.0.0.1",port:55432,user:"mailnex"};
async function q(db,sql){const c=new pg.Client({...base,database:db,connectionTimeoutMillis:3000});await c.connect();try{return await c.query(sql)}finally{await c.end()}}
try{
 if(cmd==="health"){await q("postgres","select 1");console.log("accepting connections")}
 else if(cmd==="ensuredb"){const r=await q("postgres","SELECT 1 FROM pg_database WHERE datname='mailnex'");if(!r.rows.length)await q("postgres","CREATE DATABASE mailnex");console.log("db mailnex ready")}
 else if(cmd==="resetdb"){await q("postgres","DROP DATABASE IF EXISTS mailnex WITH (FORCE)");await q("postgres","CREATE DATABASE mailnex");console.log("db reset")}
 else if(cmd==="query"){const r=await q("mailnex",rest.join(" "));console.log(Object.values(r.rows[0]??{})[0]??"")}
 else {console.error("usage: pg.mjs health|ensuredb|resetdb|query <sql>");process.exit(1)}
}catch(e){console.error(e.message);process.exit(1)}
