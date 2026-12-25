// Owner-only initialisation for a FRESH production database.
//
// The gap this closes: `npm run set-password` UPDATEs the owner row, and the
// only thing that ever created that row was the demo seed. So a clean VPS
// install had two choices, both wrong: seed fictional .test prospects,
// campaigns, mailboxes and a suppression into the real system, or have no
// owner, no password and no way to log in. This creates exactly one row —
// the owner's profile with a hashed password — and nothing else.
//
//   npx tsx packages/db/src/init-owner.ts                 # prompts (hidden, twice)
//   npx tsx packages/db/src/init-owner.ts --if-missing    # install scripts: no-op if done
//   npx tsx packages/db/src/init-owner.ts --booking-defaults
//   printf '%s' "$PW" | npx tsx packages/db/src/init-owner.ts --password-stdin
//   NEW_OWNER_PASSWORD=… npx tsx packages/db/src/init-owner.ts   # same env set-password uses
//   npx tsx packages/db/src/init-owner.ts --reset-password        # explicit, password only
//
// Run migrations first (packages/db/src/migrate.ts); a missing table is
// reported as that, not as a stack trace. The password is never printed,
// never logged, never put in an argument (argv is visible in `ps`), and only
// its scrypt hash reaches the database — the same salt:hash format
// apps/api/src/phase.ts verifies, so login works immediately.
//
// Defaults are the owner's real, already-public positioning (this is his private
// single-owner system, not a template) and every one is editable in Settings
// afterwards. Since 12 Dec 2026 the three APPROVED offers are also installed
// (Tracking Fix $499 default, AI Agent $500 upsell, Care $299/mo — his
// confirmed sheet, editable/duplicatable, no invented proof). What is
// deliberately NOT invented: business address (the send
// gate blocks real cold mail until he fills it), domains,
// mailboxes, prospects, campaigns. Safe state on purpose: paused, external
// sending off, approval required, autopilot mode recorded but unable to send
// anything until he unpauses with a mailbox, green DNS and a public
// unsubscribe address. A fresh box should be boring until its owner says so.
//
// Exit codes: 0 done or --if-missing no-op · 1 bad input / no database ·
// 3 owner already exists (nothing changed).
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { availabilityRules, db, ensureApprovedOffers, meetingTypes, ownerProfile, pool } from "./index.ts";

export interface OwnerInitInput {
  name?: string; website?: string; headline?: string; signature?: string;
  businessAddress?: string; targetNiche?: string;
  dailySendCap?: number;
}

/** Same format as apps/api/src/phase.ts hashPassword(): hex salt + ":" + hex scrypt(64). */
export function hashOwnerPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(pw, salt, 64).toString("hex");
}

export function passwordProblem(pw: string | undefined | null): string | null {
  if (!pw) return "No password was provided. Type one at the prompt, pipe it with --password-stdin, or set NEW_OWNER_PASSWORD in the private environment of that one command.";
  if (pw.length < 10) return "Password must be at least 10 characters (14+ is the sensible floor for a dashboard holding prospect data; a passphrase beats a clever string).";
  if (pw.length > 512) return "Password is implausibly long (>512 characters) — that usually means a whole file was piped in by mistake.";
  if (/^(password|mailnex|owner|changeme|letmein|admin)/i.test(pw.trim()))
    return "That password starts with a word an attacker tries first. Pick a passphrase that is not about you or this app.";
  return null;
}

/** The one row. Pure, so tests can assert the safe state without a database. */
export function ownerInitValues(input: OwnerInitInput, passwordHash: string) {
  const name = input.name?.trim() || "MailNex Owner";
  const website = input.website?.trim() || "example.com";
  return {
    id: 1, name, website,
    headline: input.headline?.trim()
      || "Web developer, digital marketing professional and e-commerce specialist for fashion, beauty and lifestyle brands",
    services: ["Next.js/React", "Shopify/WooCommerce", "Server-side Meta CAPI / GA4 / GTM tracking",
      "CRO", "Meta/Google performance marketing"],
    signature: input.signature?.trim() || `${name}\n${website}`,
    // Null, not invented: canSend() blocks real cold email with NO_ADDRESS
    // until the owner puts his real business address in Settings.
    businessAddress: input.businessAddress?.trim() || null,
    targetNiche: input.targetNiche?.trim() || "Shopify fashion & beauty brands",
    targetCountries: ["US", "GB"],           // PRD: US + UK first, editable
    dailySendCap: Math.min(Math.max(Math.round(input.dailySendCap ?? 50) || 50, 1), 500),
    automationMode: "autopilot",
    paused: true,                            // fresh box sends nothing until unpaused
    approvalRequired: true,
    externalSendingEnabled: false,
    passwordHash,
    settings: {},
    rulesOverrides: {},
  };
}

export interface InitResult {
  state: "created" | "already_exists" | "password_reset";
  name: string | null;
  bookingDefaults: { meetingTypes: number; availabilityRules: number; skipped: string | null } | null;
  note: string;
}

/** Opt-in only (--booking-defaults): one real meeting type + Dhaka hours, and
 *  only into empty tables. These are the owner's own settings, not demo data,
 *  but they are still a choice — /book should not open hours nobody picked. */
async function addBookingDefaults() {
  const [types, rules] = await Promise.all([db.select().from(meetingTypes), db.select().from(availabilityRules)]);
  if (types.length || rules.length)
    return { meetingTypes: 0, availabilityRules: 0,
      skipped: `Booking already has ${types.length} meeting type(s) and ${rules.length} availability rule(s); left exactly as they are.` };
  const approved = await ensureApprovedOffers("init-owner");
  const primary = approved["shopify-tracking-conversion-fix-7-days"];
  await db.insert(meetingTypes).values([
    { slug: "discovery", name: "20-Minute Tracking Review", offerId: primary?.id, description: primary?.bookingSub, durationMinutes: 20, bufferMinutes: 10, minimumNoticeHours: 12, maxPerDay: 4 },
    { slug: "audit-review", name: "30-min Shopify audit review", durationMinutes: 30, bufferMinutes: 15, minimumNoticeHours: 12, maxPerDay: 3 }]);
  // Sun-Thu, Asia/Dhaka; the evening block is US/EU daytime. Editable in the UI.
  const rows = [0, 1, 2, 3, 4].flatMap((weekday) => [
    { weekday, startTime: "10:00", endTime: "18:00", timezone: "Asia/Dhaka" },
    { weekday, startTime: "20:00", endTime: "23:00", timezone: "Asia/Dhaka" }]);
  await db.insert(availabilityRules).values(rows);
  return { meetingTypes: 2, availabilityRules: rows.length, skipped: null };
}

/** Drizzle wraps the pg error, so look at the cause and the SQLSTATE too. */
const missingTable = (e: any) => e?.code === "42P01" || e?.cause?.code === "42P01"
  || /does not exist|relation/i.test(`${e?.message ?? e} ${e?.cause?.message ?? ""}`);
const MIGRATE_FIRST = "The owner_profile table does not exist yet. Run the migrations first: npx tsx packages/db/src/migrate.ts — then run this again.";

export async function initOwner(opts: {
  password?: string; input?: OwnerInitInput;
  ifMissing?: boolean; resetPassword?: boolean; bookingDefaults?: boolean;
}): Promise<InitResult> {
  const existing = await db.select().from(ownerProfile).catch((e: any) => {
    if (missingTable(e)) throw new Error(MIGRATE_FIRST);
    throw e;
  });
  if (existing.length && !opts.resetPassword)
    return { state: "already_exists", name: existing[0].name,
      // Booking defaults are additive and empty-tables-only, so they may be
      // asked for later without touching the owner or the password.
      bookingDefaults: opts.bookingDefaults ? await addBookingDefaults() : null,
      note: `An owner already exists (${existing[0].name}). The owner was not changed — no second owner, no demo rows, password untouched. `
        + "Use --reset-password to change only the password, or log in and use Settings." };
  const problem = passwordProblem(opts.password);
  if (problem) throw new Error(problem);
  const passwordHash = hashOwnerPassword(opts.password as string);
  if (existing.length) {
    await db.update(ownerProfile).set({ passwordHash });
    return { state: "password_reset", name: existing[0].name,
      bookingDefaults: opts.bookingDefaults ? await addBookingDefaults() : null,
      note: "Password replaced (scrypt hash only). Profile, settings and every other row untouched. Existing sessions stay valid until they expire — log out everywhere in the UI if this was a compromise, and turn on 2FA." };
  }
  const values = ownerInitValues(opts.input ?? {}, passwordHash);
  // onConflictDoNothing + re-read: two install runs racing must produce one
  // owner and one honest "already exists", never a crash or a silent overwrite.
  const inserted = await db.insert(ownerProfile).values(values as any).onConflictDoNothing().returning();
  if (!inserted.length) {
    const [now] = await db.select().from(ownerProfile);
    return { state: "already_exists", name: now?.name ?? null, bookingDefaults: null,
      note: "Another process created the owner first. Nothing was overwritten." };
  }
  await ensureApprovedOffers("init-owner");
  return { state: "created", name: values.name,
    bookingDefaults: opts.bookingDefaults ? await addBookingDefaults() : null,
    note: "One owner row, zero demo rows: no prospects, campaigns, mailboxes, domains or suppressions — plus the owner's three approved offers (confirmed 12 Dec 2026, editable). "
      + "Paused, external sending off, approval required, and no business address yet — so real cold mail is blocked at the gate until you fill Settings in. "
      + "Next: log in, turn on 2FA before the URL is public, add your business address, review your offers, connect a mailbox on an outreach domain (never example.com), "
      + "set WEB_BASE_URL/TRACKING_BASE_URL, then unpause when the pilot checklist is green."
      + (opts.bookingDefaults ? "" : " Booking has no meeting types or hours yet: add them in the UI, or re-run this with --booking-defaults.") };
}

// --- CLI -----------------------------------------------------------------------

const argValue = (argv: string[], flag: string) => {
  const i = argv.indexOf(flag);
  const eq = argv.find((a) => a.startsWith(flag + "="));
  return eq ? eq.slice(flag.length + 1) : i >= 0 ? argv[i + 1] : undefined;
};

/** Hidden prompt: raw mode, no echo, Ctrl-C still works. */
function promptHidden(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin: any = process.stdin;
    process.stdout.write(label);
    stdin.setRawMode?.(true); stdin.resume(); stdin.setEncoding("utf8");
    let buf = "";
    const done = (fn: () => void) => { stdin.setRawMode?.(false); stdin.pause(); stdin.off("data", onData); process.stdout.write("\n"); fn(); };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done(() => resolve(buf));
        if (ch === "\u0003") return done(() => reject(new Error("Cancelled. Nothing was created.")));
        if (ch === "\u007f" || ch === "\b") { buf = buf.slice(0, -1); continue; }
        if (ch >= " ") buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readPassword(argv: string[]): Promise<string | undefined> {
  if (argv.includes("--password-stdin") || !process.stdin.isTTY && !process.env.NEW_OWNER_PASSWORD) {
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    return data.replace(/\r?\n$/, "") || undefined;   // one trailing newline is the pipe, not the password
  }
  if (process.env.NEW_OWNER_PASSWORD) return process.env.NEW_OWNER_PASSWORD;
  const first = await promptHidden("Owner password (hidden, min 10 chars, 14+ recommended): ");
  const again = await promptHidden("Same password again: ");
  if (first !== again) throw new Error("Those two passwords did not match. Nothing was created — run it again.");
  return first;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log("MailNex owner init — one owner row, zero demo rows.\n"
      + "  --if-missing          exit 0 and change nothing if an owner exists (install scripts)\n"
      + "  --reset-password      explicit: replace only the password of the existing owner\n"
      + "  --booking-defaults    also add 2 meeting types + Sun-Thu Asia/Dhaka hours, empty tables only\n"
      + "  --password-stdin      read the password from stdin (never pass it as an argument)\n"
      + "  --name --website --headline --signature --business-address --target-niche --daily-send-cap\n"
      + "Password: hidden prompt, or --password-stdin, or NEW_OWNER_PASSWORD for that one command.\n"
      + "Env equivalents: OWNER_NAME, OWNER_WEBSITE, OWNER_SIGNATURE, OWNER_BUSINESS_ADDRESS.");
    return;
  }
  const unknown = argv.filter((a) => a.startsWith("--") && !["--if-missing", "--reset-password",
    "--booking-defaults", "--password-stdin", "--name", "--website", "--headline", "--signature",
    "--business-address", "--target-niche", "--daily-send-cap"].includes(a.split("=")[0]));
  if (unknown.length) throw new Error(`Unknown flag(s): ${unknown.join(", ")}. --help lists the real ones. (A password is never a flag: argv is visible in ps.)`);
  const ifMissing = argv.includes("--if-missing");
  // Ask the database before asking for a password: an install re-run should
  // not prompt a human for a secret it is about to throw away.
  const [existing] = await db.select({ name: ownerProfile.name }).from(ownerProfile).catch((e: any) => {
    if (missingTable(e)) throw new Error(MIGRATE_FIRST);
    throw e;
  });
  if (existing && !argv.includes("--reset-password") && !argv.includes("--booking-defaults")) {
    console.log(`Owner already exists (${existing.name}). Nothing changed.${ifMissing ? "" : " Use --reset-password to change only the password."}`);
    process.exitCode = ifMissing ? 0 : 3;
    return;
  }
  const needsPassword = !existing || argv.includes("--reset-password");
  const result = await initOwner({
    password: needsPassword ? await readPassword(argv) : undefined,
    ifMissing, resetPassword: argv.includes("--reset-password"),
    bookingDefaults: argv.includes("--booking-defaults"),
    input: {
      name: argValue(argv, "--name") ?? process.env.OWNER_NAME,
      website: argValue(argv, "--website") ?? process.env.OWNER_WEBSITE,
      headline: argValue(argv, "--headline"),
      signature: argValue(argv, "--signature") ?? process.env.OWNER_SIGNATURE,
      businessAddress: argValue(argv, "--business-address") ?? process.env.OWNER_BUSINESS_ADDRESS,
      targetNiche: argValue(argv, "--target-niche"),
      dailySendCap: Number(argValue(argv, "--daily-send-cap")) || undefined,
    },
  });
  console.log(`${result.state === "created" ? "Owner created" : result.state === "password_reset" ? "Password reset" : "Owner already exists"}: ${result.name}`);
  if (result.bookingDefaults) console.log(result.bookingDefaults.skipped
    ?? `Booking defaults: ${result.bookingDefaults.meetingTypes} meeting types, ${result.bookingDefaults.availabilityRules} availability rules (Sun-Thu, Asia/Dhaka). Edit them before sharing /book.`);
  console.log(result.note);
  if (result.state === "already_exists" && !argv.includes("--booking-defaults")) process.exitCode = ifMissing ? 0 : 3;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .catch((e: any) => { console.error("init-owner: " + (e?.message ?? e)); process.exitCode = 1; })
    .finally(() => pool.end().catch(() => {}));
}
