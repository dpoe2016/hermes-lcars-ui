# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Instead, use GitHub's
private [Report a vulnerability](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
feature on this repository, or contact the maintainer directly.

Include:

- a description of the issue and its impact,
- steps to reproduce (or a proof of concept),
- affected versions/commits.

We aim to acknowledge reports within a few days.

## Design & threat model

This project is a **local operator interface** for a Hermes agent gateway.

- The browser talks to the **bridge** (`server/bridge.mjs`) on a single origin
  and is never given a credential. The bridge holds the Hermes gateway session
  token and injects it into the REST header (`X-Hermes-Session-Token`) and the
  WebSocket query string (`?token=`).
- The bridge binds to `127.0.0.1` by default. Binding it to a public interface
  (`--host 0.0.0.0`) **requires** a shared `--access-code` (`HERMES_UI_ACCESS_CODE`):
  a non-loopback bind without one auto-generates a code, and every request is
  gated behind HTTP Basic plus an `HttpOnly` cookie that the same-origin
  WebSocket upgrade carries. Anyone who knows the code can still drive the agent,
  so for untrusted networks put an authenticating reverse proxy (or TLS) in front
  and prefer an SSH tunnel.
- Only static files are served locally; everything under `/api/*` (HTTP) and
  `/api/*` (WebSocket upgrade) is proxied to the configured Hermes backend.
- Every response carries a hardening header set (nonce-based CSP, `nosniff`,
  clickjacking/framing protection, `Referrer-Policy`, `Permissions-Policy`,
  COOP/CORP; `Strict-Transport-Security: max-age=31536000; includeSubDomains` for
  HTTPS requests — the bridge's own TLS, or `X-Forwarded-Proto: https` from a
  TLS-terminating proxy in front). Fonts are self-hosted, so the console talks to
  no third-party origin.
- In `--spawn` mode a random session token is generated per run and passed to the
  spawned headless `hermes serve` gateway; it is never written to the page.
- `POST /__ui/open` (the console's "show this file in Finder / Explorer / Files"
  action) makes the bridge **start a process on its own host** on behalf of a gated
  client. It is behind the same gate as every other request, refuses anything but an
  absolute, control-character-free path that exists, and passes the path as a single
  `spawn` argv element (never a shell string), so the path cannot become a command,
  flag or glob. Deployments that must not launch anything set `--no-file-open` /
  `HERMES_UI_FILE_OPEN=0`, which also hides the controls.

If you find a way to leak the token, escape the `/api` proxy boundary, or reach
the interface from off-host by default, that is a security issue — please report
it privately.
