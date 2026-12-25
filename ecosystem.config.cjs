// MailNex on aaPanel — Node + PM2, NO Docker (0.9.3-mysql).
// Three small apps. All private: web 127.0.0.1:53000, API 127.0.0.1:54000.
// aaPanel Nginx is the only public door (80/443 + SSL + reverse proxy).
// Database is your aaPanel MySQL (one database, e.g. `mailnex`, guide
// Step 5B.4); Redis is localhost only. No PostgreSQL, no Docker.
//
// Secrets live ONLY in ./.env (mode 600). Node 22+ reads it with
// --env-file. Nothing secret is written in this file. The .env names are:
//   DATABASE_URL=mysql://mailnex:<password>@127.0.0.1:3306/mailnex
//   MYSQL_DB / MYSQL_USER / MYSQL_HOST / MYSQL_PORT (same values, for scripts)
//   REDIS_URL=redis://127.0.0.1:6379   (plus password if your Redis has one)
// Sending stays OFF by default: code defaults SENDING_MODE=demo and
// EXTERNAL_SENDING_ENABLED=false unless your private .env says otherwise.
// We do NOT pin those two here, so editing .env later really works.
//
// Start:  pm2 start ecosystem.config.cjs && pm2 save
// Logs:   pm2 logs            (files in ./logs, rotate with logrotate —
//                              see deploy/mailnex.logrotate.example)
const path = require("path");
const root = __dirname;

const common = {
  cwd: root,
  interpreter: "node",
  autorestart: true,
  exp_backoff_restart_delay: 1000,
  max_restarts: 20,
  min_uptime: "20s",
  kill_timeout: 10000,
  time: true,
  merge_logs: true,
};

module.exports = {
  apps: [
    {
      ...common,
      name: "mailnex-api",
      script: path.join(root, "node_modules/tsx/dist/cli.mjs"),
      args: "apps/api/src/index.ts",
      node_args: "--env-file=.env --max-old-space-size=448",
      env: { NODE_ENV: "production", API_HOST: "127.0.0.1", API_PORT: "54000", TZ: "Asia/Dhaka" },
      max_memory_restart: "512M",
      out_file: path.join(root, "logs/api-out.log"),
      error_file: path.join(root, "logs/api-error.log"),
    },
    {
      ...common,
      name: "mailnex-worker",
      script: path.join(root, "node_modules/tsx/dist/cli.mjs"),
      args: "apps/worker/src/index.ts",
      node_args: "--env-file=.env --max-old-space-size=384",
      env: { NODE_ENV: "production", WORKER_SUPERVISED: "true", TZ: "Asia/Dhaka" },
      max_memory_restart: "448M",
      out_file: path.join(root, "logs/worker-out.log"),
      error_file: path.join(root, "logs/worker-error.log"),
    },
    {
      ...common,
      name: "mailnex-web",
      cwd: path.join(root, "apps/web"),
      script: path.join(root, "node_modules/next/dist/bin/next"),
      args: "start -H 127.0.0.1 -p 53000",
      node_args: "--env-file=../../.env --max-old-space-size=384",
      env: {
        NODE_ENV: "production",
        WEB_PORT: "53000",
        API_URL: "http://127.0.0.1:54000",
        TZ: "Asia/Dhaka",
      },
      max_memory_restart: "512M",
      out_file: path.join(root, "logs/web-out.log"),
      error_file: path.join(root, "logs/web-error.log"),
    },
  ],
};
