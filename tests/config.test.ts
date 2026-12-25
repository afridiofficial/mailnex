// Fail-closed config parsing (v0.10.0): a typo must never silently disable
// auth, run an unknown sending mode as demo, or produce a NaN port.
// Run: npx tsx --test tests/config.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { parseConfig, validateConfig, parseBooleanEnv, ConfigError } from "../packages/shared/src/index.ts";

const PILOT_DB = "mysql://mailnex:fictional-test-password@127.0.0.1:3306/mailnex";

test("valid demo config passes with local-dev defaults", () => {
  const c = parseConfig({});
  assert.equal(c.sendingMode, "demo");
  assert.equal(c.demoMode, true);
  assert.equal(c.externalSendingEnabled, false);
  assert.equal(c.authRequired, false); // loopback demo default; .env.example/compose set true
  assert.equal(c.smtpPort, 51025);
  assert.equal(c.apiPort, 54000);
  assert.match(c.databaseUrl, /127\.0\.0\.1/); // demo-only local default still works
  assert.equal(validateConfig({ SENDING_MODE: "demo", AUTH_REQUIRED: "true" }).authRequired, true);
});

test("AUTH_REQUIRED typo spellings mean auth ON, never silently off", () => {
  for (const v of ["true", "True", "TRUE", " true ", "1", "yes", "YES", "on"])
    assert.equal(parseConfig({ AUTH_REQUIRED: v }).authRequired, true, v);
  for (const v of ["false", "False", "FALSE", "0", "no", "off"])
    assert.equal(parseConfig({ AUTH_REQUIRED: v }).authRequired, false, v);
  assert.equal(parseBooleanEnv("AUTH_REQUIRED", undefined, false), false);
  assert.equal(parseBooleanEnv("AUTH_REQUIRED", "", true), true); // empty = unset
});

test("unrecognised boolean values throw naming the variable", () => {
  for (const v of ["ture", "enabled", "2", "y"])
    assert.throws(() => parseConfig({ AUTH_REQUIRED: v }), /AUTH_REQUIRED/, v);
  assert.throws(() => parseConfig({ EXTERNAL_SENDING_ENABLED: "sure" }), /EXTERNAL_SENDING_ENABLED/);
  assert.throws(() => parseConfig({ AUTH_REQUIRED: "ture" }), ConfigError);
});

test("EXTERNAL_SENDING_ENABLED uses the same strict boolean parsing", () => {
  assert.equal(parseConfig({ EXTERNAL_SENDING_ENABLED: "True" }).externalSendingEnabled, true);
  assert.equal(parseConfig({ EXTERNAL_SENDING_ENABLED: "0" }).externalSendingEnabled, false);
});

test("invalid SENDING_MODE throws instead of falling back to demo", () => {
  for (const v of ["production", "demo2", "liv", "on"])
    assert.throws(() => parseConfig({ SENDING_MODE: v }), /SENDING_MODE/, v);
});

test("demoMode is derived from sendingMode only; DEMO_MODE is ignored", () => {
  assert.equal(parseConfig({ SENDING_MODE: "demo", DEMO_MODE: "false" }).demoMode, true);
  const pilot = parseConfig({ SENDING_MODE: "pilot", DEMO_MODE: "true", DATABASE_URL: PILOT_DB });
  assert.equal(pilot.sendingMode, "pilot");
  assert.equal(pilot.demoMode, false);
  assert.equal(parseConfig({ SENDING_MODE: "Live", DATABASE_URL: PILOT_DB }).demoMode, false);
});

test("NaN and out-of-range ports throw naming the variable", () => {
  for (const v of ["abc", "0", "65536", "-1", "12.5", "54x000"])
    assert.throws(() => parseConfig({ API_PORT: v }), /API_PORT/, v);
  for (const v of ["smtp", "0", "99999"])
    assert.throws(() => parseConfig({ SMTP_PORT: v }), /SMTP_PORT/, v);
  const c = parseConfig({ API_PORT: "54000", SMTP_PORT: "1025" }); // docker-compose values
  assert.equal(c.apiPort, 54000);
  assert.equal(c.smtpPort, 1025);
});

test("pilot/live without DATABASE_URL throws; demo does not need one", () => {
  assert.throws(() => parseConfig({ SENDING_MODE: "pilot" }), /DATABASE_URL/);
  assert.throws(() => parseConfig({ SENDING_MODE: "live", DATABASE_URL: "  " }), /DATABASE_URL/);
  assert.equal(parseConfig({ SENDING_MODE: "pilot", DATABASE_URL: PILOT_DB }).databaseUrl, PILOT_DB);
});

test("known demo/placeholder DATABASE_URL credential is refused outside demo", () => {
  assert.throws(
    () => parseConfig({ SENDING_MODE: "pilot", DATABASE_URL: "mysql://mailnex:mailnex_local_only@127.0.0.1:3306/mailnex" }),
    /DATABASE_URL/);
  assert.throws(
    () => parseConfig({ SENDING_MODE: "live", DATABASE_URL: "mysql://mailnex:CHANGE_ME_IN_PRIVATE_ENV@127.0.0.1:3306/mailnex" }),
    /DATABASE_URL/);
});

test("MAILBOX_ENCRYPTION_KEY length is checked when present", () => {
  assert.throws(() => parseConfig({ MAILBOX_ENCRYPTION_KEY: "too-short" }), /MAILBOX_ENCRYPTION_KEY/);
  assert.doesNotThrow(() => parseConfig({ MAILBOX_ENCRYPTION_KEY: "" })); // compose demo default
  assert.doesNotThrow(() => parseConfig({ MAILBOX_ENCRYPTION_KEY: "x".repeat(32) }));
});

test("docker-compose / .env.example demo values parse cleanly", () => {
  const c = parseConfig({
    SENDING_MODE: "demo", EXTERNAL_SENDING_ENABLED: "false", AUTH_REQUIRED: "true",
    API_PORT: "54000", SMTP_PORT: "1025", MAILBOX_ENCRYPTION_KEY: "",
    DATABASE_URL: "postgres://mailnex:fictional-test-password@postgres:5432/mailnex",
  });
  assert.equal(c.demoMode, true);
  assert.equal(c.authRequired, true);
  assert.equal(c.externalSendingEnabled, false);
});
