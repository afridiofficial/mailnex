import crypto from "node:crypto"; import readline from "node:readline";
import { db, pool, ownerProfile } from "@ces/db";
const rl=readline.createInterface({input:process.stdin,output:process.stdout});
const pw=process.env.NEW_OWNER_PASSWORD ?? await new Promise<string>(res=>rl.question("New owner password (min 10 chars, typed locally only): ",a=>res(a)));
rl.close();
if(!pw||pw.length<10){console.error("Password must be at least 10 characters.");process.exit(1)}
const salt=crypto.randomBytes(16).toString("hex");
const hash=salt+":"+crypto.scryptSync(pw,salt,64).toString("hex");
await db.update(ownerProfile).set({passwordHash:hash});
console.log("Password set (scrypt hash in DB). Now set AUTH_REQUIRED=true in .env and restart to enforce login.");
await pool.end();
