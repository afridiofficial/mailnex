// Deploy contract: the app is MySQL (Drizzle mysql2, database/
// mailnex-mysql.sql), so both compose stacks must provision MySQL — never
// PostgreSQL — with loopback-only demo ports, no public database/Redis
// ports in prod, fail-closed required secrets, demo-safe sending defaults,
// pinned third-party images, and a web service that holds no secrets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const demo = readFileSync(join(root, "docker-compose.yml"), "utf8");
const prod = readFileSync(join(root, "docker-compose.prod.yml"), "utf8");
const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
const dockerignore = readFileSync(join(root, ".dockerignore"), "utf8");

/** Extract one service block (2-space indent under `services:`). */
function service(compose: string, name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `service ${name} exists`);
  const rest = compose.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][a-z0-9_-]*:\n|\nvolumes:/);
  const block = next === -1 ? rest : rest.slice(0, next + 1);
  // Strip comment lines: assertions are about config, not prose.
  return block.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
}

for (const [label, compose] of [["demo", demo], ["prod", prod]] as const) {
  test(`${label}: MySQL 8.4 service, no PostgreSQL anywhere`, () => {
    assert.match(compose, /image: mysql:8\.4\b/);
    assert.match(compose, /mysqldata:\/var\/lib\/mysql/);
    assert.match(compose, /mysqladmin ping/);
    assert.match(compose, /DATABASE_URL: mysql:\/\/mailnex:/);
    assert.match(compose, /@mysql:3306\/mailnex/);
    assert.doesNotMatch(compose, /postgres|pgvector|pgdata|5432/i);
    assert.match(service(compose, "api"), /mysql: \{ condition: service_healthy \}/);
  });

  test(`${label}: pinned third-party images, no :latest`, () => {
    assert.doesNotMatch(compose, /:latest\b/);
    assert.match(compose, /image: redis:7\.4-alpine/);
    assert.match(compose, /image: axllent\/mailpit:v\d/);
  });

  test(`${label}: demo-safe sending defaults`, () => {
    assert.match(compose, /SENDING_MODE: \$\{SENDING_MODE:-demo\}/);
    assert.match(compose, /EXTERNAL_SENDING_ENABLED: \$\{EXTERNAL_SENDING_ENABLED:-false\}/);
  });

  test(`${label}: web holds no database/secret env`, () => {
    const web = service(compose, "web");
    assert.doesNotMatch(web, /DATABASE_URL|APP_SECRET|MAILBOX_ENCRYPTION_KEY|\*app-env/);
    assert.match(web, /API_URL: http:\/\/api:54000/);
    assert.match(web, /127\.0\.0\.1:53000:53000/);
  });

  test(`${label}: app image defaults to local build, GHCR overridable`, () => {
    assert.match(compose, /image: \$\{MAILNEX_IMAGE:-mailnex:\$\{MAILNEX_IMAGE_TAG:-local\}\}/);
  });
}

test("demo: every host port is loopback-only, Mailpit on by default", () => {
  for (const port of ["127.0.0.1:53000:53000", "127.0.0.1:54000:54000",
    "127.0.0.1:53306:3306", "127.0.0.1:56379:6379",
    "127.0.0.1:51025:1025", "127.0.0.1:58025:8025"]) {
    assert.ok(demo.includes(port), `demo publishes ${port}`);
  }
  assert.doesNotMatch(service(demo, "mailpit"), /profiles:/);
  // Demo passwords may default (loopback only); prod may not (below).
  assert.match(demo, /MYSQL_PASSWORD: "\$\{MYSQL_PASSWORD:-/);
  assert.match(demo, /MYSQL_ROOT_PASSWORD: "\$\{MYSQL_ROOT_PASSWORD:-/);
});

test("prod: mysql/redis/worker publish no host ports; only Caddy is public", () => {
  for (const name of ["mysql", "redis", "worker", "mailpit"]) {
    assert.doesNotMatch(service(prod, name), /^\s+ports:/m, `${name} has no ports`);
  }
  const caddy = service(prod, "caddy");
  assert.match(caddy, /profiles: \[https\]/);
  assert.match(caddy, /"80:80", "443:443", "443:443\/udp"/);
  assert.match(caddy, /image: caddy:2\.8-alpine/);
  assert.match(service(prod, "mailpit"), /profiles: \[demo\]/);
  assert.match(service(prod, "api"), /127\.0\.0\.1:54000:54000/);
});

test("prod: required secrets fail closed via :? interpolation", () => {
  for (const name of ["MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD", "REDIS_PASSWORD",
    "APP_SECRET", "MAILBOX_ENCRYPTION_KEY"]) {
    assert.match(prod, new RegExp(`\\$\\{${name}:\\?`), `${name} is required`);
  }
  assert.match(prod, /REDIS_URL: redis:\/\/:\$\{REDIS_PASSWORD:\?[^}]*\}@redis:6379/);
});

test("Dockerfile: API_URL build arg defaults to compose API (Next rewrites are build-time)", () => {
  assert.match(dockerfile, /^ARG API_URL=http:\/\/api:54000$/m);
  assert.match(dockerfile, /SENDING_MODE=demo/);
  assert.doesNotMatch(dockerfile, /postgres|pg_dump/i);
});

test(".dockerignore: backups/exports/logs/dumps/secrets stay out of layers", () => {
  for (const pattern of ["backups/", "exports/", "logs/", "*.sql.gz",
    ".env", "node_modules", ".next", ".local"]) {
    assert.ok(dockerignore.includes(pattern), `.dockerignore covers ${pattern}`);
  }
  // The schema the migrator applies must NOT be ignored.
  assert.doesNotMatch(dockerignore, /^\*\.sql$/m);
});
