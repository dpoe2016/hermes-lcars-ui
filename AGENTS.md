# AGENTS.md

Operator console (Star Trek LCARS UI) for the Hermes agent gateway. **Zero runtime
dependencies, no bundler, no build step** — plain browser ES modules + one Node bridge.
Keeping it dependency-free is a project rule, not a suggestion: do not add runtime npm
packages, a framework, or a bundler. TypeScript is used only as a dev-time type checker
(`tsc --noEmit`) over JSDoc-annotated JavaScript; it never compiles or bundles the code.

## Commands

```bash
npm start        # bridge, attach to an existing Hermes gateway (:9119)
npm run spawn    # bridge + auto-launch a headless `hermes serve` gateway (requires `hermes` on PATH)
npm run dev      # same as start but disables static caching
npm run check    # syntax-check every module + TypeScript check (JSDoc, no emit)
npm test         # check + bridge smoke test (no Hermes/network needed)
node scripts/check-syntax.mjs          # run syntax check alone
node scripts/smoke.mjs                 # run smoke alone
node scripts/screenshot.mjs <url> <out.png> [w] [h] [waitMs]
```

CI (`.github/workflows/ci.yml`) runs the two node scripts directly on Node 20. There is
no linter/formatter/config beyond `.editorconfig` (2-space indent, LF, final newline).

Releases are automated by `.github/workflows/release.yml`: pushing a tag `v…` (e.g.
`v1.1.0`) runs the full test gate (`npm ci` + `npm test`), bundles `public/` + `server/`
(plus `package.json`, README, LICENSE, CHANGELOG) into `hermes-lcars-ui-<tag>.zip`, and
creates or updates the matching GitHub release — title `vX.Y.Z — LCARS Operator Console`,
auto-generated notes, asset re-upload overwrites (`--clobber`). Re-pushing an existing
tag only updates title + asset, never the notes. If the `NPM_TOKEN` repository
secret exists, the same run also publishes `package.json`'s version to the npm
registry (skips versions that are already there; without the secret the step
announces the skip and the GitHub release still ships). After publishing it
deprecates every already-published version below the new one
(`npm deprecate '<name>@<x.y.z' 'Superseded by x.y.z — please upgrade.'`), so
pinned installs surface an upgrade hint; this is idempotent and reversible (an
empty message clears it), and a no-op while no older version exists.

Version bumps are automated by `.github/workflows/auto-version.yml` — the preferred
release path. Give a PR exactly one release label — `major`, `minor`, or `build`
(the SemVer patch digit; `patch` is an accepted alias) — and on merge it bumps
`package.json` (+ lockfile), inserts a CHANGELOG section whose bullets are the PR
titles merged since the last `v…` tag (PR label `bug` → `### Fixed`, `enhancement`
→ `### Added`, otherwise `### Changed`), commits that as "Bump version to X.Y.Z",
tags `vX.Y.Z` and releases it through the release workflow. Choose the label by
size: **`build` is the default for small changes** (fixes, tweaks, and most
features); reserve `minor` and `major` for genuine feature milestones and
breaking changes. The label *is* the version — the bot merges its bump and tags
it on merge, so a too-high label cannot be walked back afterwards. A merge
without a release label changes nothing; a manual run of the "Auto version bump" workflow
(Actions tab, default `build`) cuts a release without a PR. The bot lands its
bump as its own "Bump version to X.Y.Z" PR, runs `npm ci` + `npm test` itself and
reports the required check on its commit (GitHub holds CI runs of bot-authored
PRs, so a real check-run report is what unblocks the protected main) — its
"commits directly to main" are only the tag push.

To cut a release by hand instead: bump `version` and `CHANGELOG.md`, then
`git tag v1.1.0 && git push origin v1.1.0`.

Gotcha: `check-syntax.mjs` only scans `public/js/` and `server/` — files under `scripts/`
are **not** syntax-checked, but they are still checked by TypeScript (`npm run check`).
TypeScript (`tsconfig.json`) covers `public/js`, `server`, and `scripts` with `checkJs`
and `noEmit`; it validates JSDoc types without compiling the code.

## LAN access (bind host)

The bridge binds `127.0.0.1` by default, so it is **not** reachable from the local
network until you bind a non-loopback host:

```bash
node server/bridge.mjs --host 0.0.0.0 --port 4173
# or: HERMES_UI_HOST=0.0.0.0 npm start
```

A non-loopback bind **auto-requires an access code** (`--access-code` /
`HERMES_UI_ACCESS_CODE`); if omitted one is generated and printed at startup. It gates
every request with HTTP Basic (any username, code as password) plus an `HttpOnly`
`lcars_gate` cookie that the same-origin WebSocket upgrade sends automatically. Because
an installed iOS home-screen web app never shows the HTTP Basic prompt, an unauthenticated
**browser navigation** is answered with a `302` to the in-app login page (`/__ui/login`,
`public/login.html`), which posts the code to `POST /__ui/auth` and gets the cookie; API,
asset and WebSocket clients still receive a Basic `401` (carrying `x-lcars-gate: required`,
which `app.js` uses to redirect when a live session expires). `GET /__ui/session` reports
`{gate, authenticated}` for that check. A
wildcard `--host 0.0.0.0` is widened to dual-stack (`::`) so IPv6/hostname clients are
reachable too; if you change the bind/gate logic, keep that WebSocket path working — see
`authOk` in `server/bridge.mjs`. `/__ui/health` is handled **before** `authOk`, so it
stays reachable without the code (the smoke test relies on this).

## HTTPS / microphone access

Microphone capture (`getUserMedia` / `MediaRecorder`, used by voice input) requires a
secure context. Voice is recorded in the browser and transcribed **server-side** by the
backend via `POST /api/audio/transcribe` (proxied by the bridge with the session token),
so it needs no browser speech keys and works in any browser — Brave/Chromium included.
It works over HTTP on `localhost`, but for LAN access the bridge must serve HTTPS. Enable
TLS with the `--tls` flag (auto-generates a self-signed certificate) or provide your own
certificate:

```bash
node server/bridge.mjs --host 0.0.0.0 --tls
# or with your own cert:
node server/bridge.mjs --host 0.0.0.0 --tls-cert cert.pem --tls-key key.pem
```

Env equivalents: `HERMES_UI_TLS=1`, `HERMES_UI_TLS_CERT`, `HERMES_UI_TLS_KEY`.
Self-signed certificates are stored in `.certs/` (gitignored, override the directory
with `HERMES_UI_TLS_DIR`); the auto-generated certificate carries subject alternative
names for loopback, the host name and every local address, so browsers accept it on a
LAN origin instead of failing with `ERR_CERT_COMMON_NAME_INVALID` — browsers still warn
about the self-signed issuer and must be told to proceed.

## Architecture

- `server/bridge.mjs` — dependency-free static server + proxy. Serves `public/`, proxies
  REST `/api/*` (adds `X-Hermes-Session-Token`) and tunnels the `/api/ws` WebSocket
  (appends `?token=`). It talks to the gateway's native HTTP/WS API directly — a
  headless `hermes serve`, never the dashboard UI (`--spawn` launches one; an ungated
  loopback gateway's token is auto-discovered). The browser **never sees the token**. It
  also injects
  `window.__HERMES_UI__` into served HTML via `injectBootstrap` in `server/bridge.mjs`,
  which `public/js/app.js` reads to decide bridge ("managed") vs direct mode.
- `public/js/app.js` — all views/state/event handling (single large file).
- `public/js/rpc.js` — `GatewayClient`: JSON-RPC 2.0 over `/api/ws`, reconnect w/
  exponential backoff, `gateway.ping` heartbeat.
- `public/js/util.js` — DOM (`h`), escape, minimal markdown, stardate helpers.
- `public/js/demo.js` — synthetic data for offline `?demo=1`.
- `public/manifest.webmanifest` + `public/sw.js` + `public/icon-*.png` — PWA: the app
  is installable (Home Screen / standalone) and `sw.js` caches the static shell
  network-first. `sw.js` never intercepts `/api/*`, `/assets/*`, or `/__ui/*`.
- `public/index.html` carries the PWA/Apple meta tags (`theme-color`,
  `apple-mobile-web-app-*`, `viewport-fit=cover`); the layout degrades to iPad/phone
  via responsive rules in `public/styles/lcars.css` (see the end of that file).
- `public/js/package.json` exists only to mark the directory as ESM (`{"type":"module"}`);
  the files are served raw to the browser.

The WS tunnel rewrites `Host`/`Origin` to the backend authority (its DNS-rebinding guard
requires Origin to match Host) and appends `?token=` for the loopback upgrade gate.

## Gateway protocol (`/api/ws`)

The console speaks the canonical `tui_gateway` JSON-RPC 2.0 protocol. Three rules the
session verbs enforce — each has bitten this UI before, so don't regress them:

- **Closed key set.** `session.resume` (and the other canonical session verbs) validate
  their params against a closed schema; an undeclared key is refused with
  `4001 invalid_params` *before* the handler runs — a backend never silently ignores an
  extra field. Send only declared parameters. `session.resume` takes `session_id`
  (plus optional `title`, `latest`, `workspace`, `source`, `editor`, `api_key`,
  `defer_history`, `omit_messages`, `cols`, `display_projection`, `profile`); the legacy
  `inline_images: false` is **not** accepted and breaks reopening a stored session. When
  a param may be missing on an older gateway, retry with the minimal set
  (`resumeOn()` in `app.js`) instead of assuming it is ignored.
- **Renderer rows need `display_projection`.** A plain `session.resume` returns raw rows
  whose text is in `content` (tools in `tool_name`). Ask `display_projection: true` to
  also get `display_messages`: renderer-ready rows carrying `text`, `reasoning`, and tool
  `name`/`context`/`args`/`tool_call_id`. `hydrateTranscript()` prefers
  `display_messages` and falls back to `content`/`tool_name`.
- **Telemetry comes from `info.usage`.** A resume reply's `info.usage` holds the opened
  session's counters (`input`/`output`/`calls`/`context_used`/`context_max`, …);
  `applyUsage()` seeds the meters from it (both `resumeSession` and `resyncSession`).
  Live ticks arrive as the `session.usage` event and in `message.complete`.

## Security headers & self-hosted fonts

`server/bridge.mjs` stamps a hardening header set on **every** response via
`applySecurityHeaders` (nonce-based `Content-Security-Policy`, `nosniff`,
`SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP/CORP).
`Strict-Transport-Security: max-age=31536000; includeSubDomains` is sent whenever
the request is HTTPS — either the bridge terminates TLS itself, or a
TLS-terminating reverse proxy in front forwards `X-Forwarded-Proto: https`
(`isSecureRequest`). That proxy case is not optional: without it the header
vanishes silently behind nginx/Caddy, which is exactly what an external "missing
HSTS" scan reports. A plain-HTTP response must never carry HSTS. The CSP nonce is per response
and `withNonce` stamps it onto the inline `<script>` tags; `style-src` keeps
`'unsafe-inline'` because the SPA sets style *attributes* from JS
(`util.js h` → `setAttribute('style', …)`) — a nonce cannot cover those. The
document CSP is **dropped** for `/api/*`, `/assets/*` and `/dashboard-plugins/*`
(backend subresources / plugin documents that may ship their own inline scripts).
Fonts are self-hosted under `public/fonts/` (Antonio + Oswald, OFL, latin
subsets) — never re-add a remote `@import`/`<link>` to a font CDN; it breaks the
CSP (`style-src`/`font-src`) and the offline PWA shell. `scripts/smoke.mjs`
asserts the header set — the HSTS checks cover both a plain-HTTP response (no
header), an `X-Forwarded-Proto: https` request, and a real TLS bridge (spawned
with a throwaway openssl cert in a temp dir; needs `openssl` on PATH) — keep
those checks passing when you touch the gate.

Supplying `--tls-cert`/`--tls-key` (or `HERMES_UI_TLS_CERT`/`_KEY`) enables TLS on
its own; `--tls` is only the "no cert given, generate a self-signed one" switch.

## Showing a file in the host's file manager (`POST /__ui/open`)
"Open the file link in the Finder/Explorer" cannot be done by the page: the console is
viewed from another machine (iPad/Mac) than the one the files live on, and a browser
cannot reach the viewer's file manager. So the bridge does it on ITS host:
`POST /__ui/open {path}` spawns the platform opener — Finder `open -R`, Explorer
`/select,`, else `xdg-open <containing dir>` — and the UI labels the control with the
host's own name for it (`hostOpenerName()`: Finder/Explorer/Files).
- Label and reachability travel in the injected bootstrap (`fileOpen`, `opener`);
  `app.js` reads them into `const hostOpener` and renders the control only when it is
  non-empty. A bridge that predates the endpoint sends no `fileOpen`, so the control
  stays hidden instead of offering a button that 404s — never hardcode the label.
- Where it appears: a second segment on each chat file chip (`.filechip-set` +
  `.filechip__reveal`; the chip itself stays the preview target) and a
  `Show in <host>` button in `paintPreview`'s action row, which covers BOTH the Files
  view and the Comms preview pane.
- `--no-file-open` / `HERMES_UI_FILE_OPEN=0` refuses the endpoint (403) and hides the
  control; `--opener` / `HERMES_UI_OPENER` replaces the command and keeps the platform
  argument shape — that is what `scripts/smoke.mjs` uses (a script recording its argv),
  so `npm test` never launches a real file manager on the machine running it.
- The path is the only client input that reaches a spawned process: absolute,
  control-character-free, must exist (`statSync`), and passed as one argv element (no
  shell). Keep those checks if you touch the handler.
- It lives in `server/bridge.mjs`, so it is NOT live until the bridge restarts: merging
  plus a `?v=` bump delivers only the client half, and until the restart the control
  stays hidden (by design, see the bootstrap note above).

## Conventions

- **Always work in a feature or fix branch — never commit to `main` directly.** Every
  change (feature or fix) is made on its own branch off `main` (named `feat/…` or
  `fix/…`) and landed via a PR. Do not push to `main` directly.
- **Everything is LCARS — this is a hard rule, not a preference.** Any UI you add
  (view, control, list, table, icon, toggle, badge, empty state, …) must look and behave
  like the rest of the console. Reuse the design system in `public/styles/lcars.css`:
  the palette (amber/gold, violet/lavender, ice, teal, red on near-black), the
  display/label/mono fonts, the LCARS pill / elbow / rounded-right shapes, and the
  per-element left-accent bars. New widgets (segmented controls, breadcrumbs, icon
  grids, chips, …) get a matching **LCARS class in `lcars.css`** — never ad-hoc inline
  styles, generic or emoji glyphs, or a third-party UI kit. Icons are inline SVG tinted
  with the palette tokens. See `.nav`, `.panel`, `.btn`, `.chip`, `.card`, `.badge`,
  `.seg`, `.crumb`, `.filecell` for the established idiom.
- When adding data-driven UI, also update `public/js/demo.js` so `?demo=1` and the
  README screenshots keep working offline.
- Never expose the gateway session token to the browser; it stays in the bridge.
- Node ≥ 18. `screenshot.mjs` needs Chrome; its lookup is macOS-centric, so on Linux set
  `CHROME_PATH`.
- Run `npm test` (must pass) before opening a PR from the template. Commit messages are
  imperative sentence case with no prefix (e.g. "Fix telemetry meters").
