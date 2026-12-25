# Security Policy

## Reporting a vulnerability

Please report security issues privately to the repository owner through
GitHub's private vulnerability reporting (Security tab) if enabled, or by
contacting the owner through their GitHub profile. Do not include real
credentials, prospect data, or mailbox contents in a report.

## Supported versions

Security fixes target the latest release on `main`. Older snapshots are not
maintained.

## Operator responsibilities

- Keep `SENDING_MODE=demo` until you have reviewed your setup end to end.
- Use a strong owner password, enable TOTP two-factor, and keep
  `MAILBOX_ENCRYPTION_KEY`/`APP_SECRET` in a password manager.
- Bind services to loopback or a private network; expose only the web app
  behind HTTPS. Never port-forward the API or database.
- Rotate any secret that was ever committed or shared; deleting it from git
  history is not rotation.
- Back up encrypted, off-box, and test restores into a scratch database.
