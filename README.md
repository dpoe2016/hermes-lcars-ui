# HERMES · LCARS Interface

[![CI](https://github.com/dpoe2016/hermes-lcars-ui/actions/workflows/ci.yml/badge.svg)](https://github.com/dpoe2016/hermes-lcars-ui/actions/workflows/ci.yml)
[![Live demo](https://img.shields.io/badge/demo-live-brightgreen.svg)](https://dpoe2016.github.io/hermes-lcars-ui/?demo=1)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![No dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#why)
[![Node ≥ 18](https://img.shields.io/badge/node-%E2%89%A518-339933.svg)](https://nodejs.org)

A **Star Trek LCARS** (Library Computer Access/Retrieval System) operator console for
the [Hermes](https://hermes.nousresearch.com) agent. Amber pills, elbow frames,
stardates and telemetry — wrapping a real, working connection to the Hermes gateway.

<h3 align="center">
  ▶ <a href="https://dpoe2016.github.io/hermes-lcars-ui/?demo=1">Try the live demo — no backend required</a>
</h3>

## Screenshots

<p align="center">
  <a href="https://dpoe2016.github.io/hermes-lcars-ui/?demo=1">
    <img src="docs/screenshots/hero.png" alt="Hermes LCARS Interface" width="840">
  </a>
</p>

**Comms** — a live channel: streaming replies, reasoning and tool activity in the
telemetry panel, token/context meters.

![Comms view](docs/lcars-comms.png)

<p align="center">
  <img src="docs/lcars-systems.png" width="49%" alt="Systems view — status, cron jobs, live Hermes log tail" />
  <img src="docs/lcars-sessions.png" width="49%" alt="Sessions view" />
  <br />
  <img src="docs/lcars-models.png" width="49%" alt="Model view — provider/model picker" />
</p>

## Why

The stock dashboard is dense and utilitarian. This is a focused **operator console**:
one clear comms channel, a live tool-activity feed, telemetry meters, and a systems
readout — all in the LCARS idiom, with **zero runtime dependencies** (no framework,
no bundler; plain ES modules + a small Node bridge). Easy to read, easy to audit.
TypeScript is used only as a dev-time type checker over JSDoc — it never compiles or
bundles the running code.

> **Try it without Hermes:** open the [live demo](https://dpoe2016.github.io/hermes-lcars-ui/?demo=1)
> (or run with [`?demo=1`](#demo-mode)) to see the full interface rendered from
> synthetic data — no backend required.

## Features

- **Comms** — live streaming transcript over the canonical `tui_gateway` JSON-RPC
  (`prompt.submit`, `message.delta`, `message.complete`), the model's reasoning
  streamed into the telemetry feed, collapsible tool-call cards (`tool.start` /
  `tool.complete`), a live telemetry feed, and context/token meters.
- **Sessions** — browse and reopen stored sessions (`session.list` / `session.resume`),
  and delete individual sessions (`session.delete`) with an LCARS confirm.
- **Systems** — gateway status and health (`/api/status`), disk and profile readouts,
  gateway messaging-platform connections, cron jobs (`/api/cron/jobs`, run/pause/resume),
  plus a live tail of the Hermes logs (`/api/logs`, selectable file, newest first,
  auto-refresh).
- **Model** — provider and model manifest (`model.options`).
- **Files** — browse the backend's managed file library (`/api/files`): navigate
  directories (LCARS breadcrumbs), preview text, **rendered markdown**, images, and
  **embedded PDFs** (`/api/files/read`), download, and switch between a **list** and an
  **icon grid** view.
  The preview pane is resizable (drag the LCARS splitter). A **search** bar filters the
  current folder live, or — with the **Library** scope — walks the whole tree
  recursively (breadth-first over `/api/files`, bounded, with results labelled by folder
  and an honest truncation notice).
- **Files in Finder / Explorer** — every delivered-file chip (and the Files/Comms
  preview pane) carries a second control that shows the file in the **file manager of
  the machine running the bridge** (`POST /__ui/open`): Finder (`open -R`), Explorer
  (`/select,`) or `xdg-open`. A web page cannot reach the Finder of the machine it is
  *viewed* on, so the bridge performs the reveal on its own host; the console offers the
  control only when the bridge can do it (a bridge older than the endpoint, direct mode
  and `--no-file-open` all hide it).
- **Attachments** — two LCARS controls in the Composer: **Library** opens an LCARS
  picker over the managed library (`/api/files`); **Device** opens the OS photo/file
  picker for local files (unavoidable for e.g. iPad photos; desktop also supports
  drag-drop/paste). Staged via `file.attach` / `image.attach_bytes` and referenced in
  the prompt (LCARS-style attachment chips).
- **Voice** — record the microphone (`MediaRecorder`) and have the backend transcribe it
  (`POST /api/audio/transcribe`, proxied by the bridge) into the composer; works in any
  browser, no browser speech keys required. Assistant replies can be read aloud via
  Hermes TTS (`POST /api/audio/speak`).
- **Notifications** — background tabs get a Web Notification + app badge when a turn
  finishes.
- **Composer** — draft autosave per session, `↑`/`↓` input history, `Ctrl/Cmd+Enter` to send.
- **Keypad** — a **Keypad** control in the Composer toggles a docked on-screen keypad
  drawn entirely from LCARS primitives (letters/`?123` layers, shift, backspace, space,
  return). It is for tablets, where the OS keyboard cannot be themed: while on, the
  composer runs with `inputmode="none"` so the native keyboard stays down and every
  keystroke is routed through the LCARS keys. The choice is persisted.
- **Profiles** — the header shows the active agent name (from the Hermes profile); click it
  to switch the sticky active profile.
- **Installable / mobile** — a web app manifest plus an app-shell service worker make the
  UI installable (Add to Home Screen / PWA, standalone); the layout adapts down to iPad
  and phone widths (the nav rail becomes a bottom tab bar).
- **Demo mode** — `?demo=1` renders synthetic data offline (used for the screenshots).
- **Session search** — the Sessions view filters stored logs by free text (title, preview,
  source) and an inclusive date range, highlights the matches, and `↵` opens the first one.
- **Command palette** — `Ctrl/Cmd+K` opens an LCARS palette over every view, common action
  and stored session; `↑`/`↓` to move, `↵` to run, `Esc` to close.
- **Settings** — a header gear (or the palette) opens a panel for sound (toggle + volume,
  the same state as the header control), the touch-keypad default, reduced motion, the
  Files layout and the keyboard map, with a reset-to-defaults action.
- **Keyboard** — `Enter` transmit, `Shift+Enter` newline, `Ctrl/Cmd+K` command palette,
  `1`–`6` switch views.
- **Deep links** — `?session=<id>` opens a session, `?new=1` opens a fresh one,
  `?view=systems` opens a view directly.

## Architecture

```
┌──────────────┐   same origin    ┌──────────────────┐   JSON-RPC / REST   ┌──────────────────┐
│   Browser    │ ───────────────► │  LCARS bridge    │ ──────────────────► │  Hermes gateway  │
│  (LCARS SPA) │   /api/ws  /api  │  (server/bridge) │  X-Hermes-Session-  │  /api/ws  /api/* │
└──────────────┘                  │  holds the token │  Token / ?token=    └──────────────────┘
                                  └──────────────────┘
```

The browser talks to the bridge on a single origin and **never sees a credential**.
The bridge holds the Hermes gateway session token and injects it into the REST header and
the WebSocket query string — keeping the token out of the page, history and devtools.

## Quick start

```bash
# 1. Start everything: the bridge auto-launches a headless Hermes gateway if needed.
npm run spawn
#    → LCARS interface at http://127.0.0.1:4173

# — or — attach to an already-running Hermes gateway (default :9119):
npm start
# — or — attach to a specific backend / port:
node server/bridge.mjs --backend http://127.0.0.1:9119 --token <session-token> --port 4173 --open
```

Requirements: **Node ≥ 18**, and a Hermes install on `PATH` (`hermes`) for `--spawn`.

### Demo mode

No Hermes install? Preview the interface with synthetic data:

```bash
npm start
# then open:  http://127.0.0.1:4173/?demo=1
```

### Options

| Flag | Env | Default | Meaning |
| --- | --- | --- | --- |
| `--port` | `HERMES_UI_PORT` | `4173` | Port the LCARS interface listens on |
| `--host` | `HERMES_UI_HOST` | `127.0.0.1` | Bind host |
| `--backend` | `HERMES_BACKEND_URL` | `http://127.0.0.1:9119` | Hermes gateway base URL |
| `--token` | `HERMES_SESSION_TOKEN` | — | Hermes gateway session token (bridge-held) |
| `--access-code` | `HERMES_UI_ACCESS_CODE` | generated on non-loopback binds | Shared access code gating the interface (HTTP Basic + cookie) |
| `--spawn` | `HERMES_UI_SPAWN=1` | off | Launch a headless `hermes serve` gateway if none is reachable |
| `--open` | — | off | Open the browser |
| `--dev` | — | off | Disable static caching |
| `--verbose` | `HERMES_UI_VERBOSE=1` | off | Trace every request (method, URL, status, duration) and the access-gate decision path |
| `--no-file-open` | `HERMES_UI_FILE_OPEN=0` | file opening is on | Refuse `POST /__ui/open` — the bridge starts no process and the console hides the "show in Finder/Explorer" controls |
| `--opener` | `HERMES_UI_OPENER` | platform opener (`open -R` / `explorer /select,` / `xdg-open`) | Command used instead of the platform opener, same argument shape (advanced/testing) |

> With `--spawn`, a random token is generated and passed to the spawned gateway,
> so nothing needs to be configured by hand. When attaching instead, an ungated
> loopback gateway's token is discovered automatically.

## Protocol

The UI speaks the same protocol as the Hermes desktop app and Ink TUI (`tui_gateway`
over `/api/ws`): JSON-RPC 2.0 requests plus an event stream
(`{"method":"event","params":{"type","payload","session_id"}}`). `gateway.ping` is
used for liveness; the client reconnects with exponential backoff.

Key methods used: `session.list`, `session.create`, `session.resume`,
`session.interrupt`, `prompt.submit`, `model.options`.

The canonical session verbs validate against a **closed** key set: an undeclared
parameter is refused with `invalid_params` rather than ignored, so the UI sends only
declared fields. Reopening a session asks for the gateway's display projection
(`session.resume` + `display_projection: true`) to receive renderer-ready rows
(`text`, plus tool `args`/`context`; the hydrator falls back to the raw `content`
shape), and seeds the telemetry meters from the reply's `info.usage`.

## Security

- The Hermes gateway session token stays **server-side** (bridge mode).
- Every bridge response carries a hardening header set: a nonce-based
  `Content-Security-Policy` (inline scripts are nonced per response),
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`
  and `Cross-Origin-Resource-Policy`; `Strict-Transport-Security:
  max-age=31536000; includeSubDomains` is sent whenever the request is HTTPS —
  the bridge terminating TLS itself, or a TLS-terminating reverse proxy in front
  forwarding `X-Forwarded-Proto: https`. It is never sent on a plain-HTTP
  response (browsers ignore it there, and pinning a self-signed LAN host could
  lock the console out).
- Fonts are **self-hosted** (`public/fonts/`, OFL) — the console loads no
  third-party font CDN and renders offline.
- Only static files are served locally; `/api/*` and the `/api/ws` upgrade are proxied.
- The bridge binds to `127.0.0.1` by default. To reach it from another machine,
  bind `--host 0.0.0.0` — a non-loopback bind requires a shared `--access-code`
  (auto-generated if omitted) and gates every request. See [SECURITY.md](SECURITY.md)
  before exposing it to a network. Direct mode (opening the SPA without the bridge)
  is supported for power users but stores the token in `localStorage`.
- `POST /__ui/open` makes the bridge **start a process on its own host** (the platform
  file manager) for a path it is given. It sits behind the same access gate as every
  other request, accepts only an absolute, control-character-free path that exists, and
  passes it as one `spawn` argv element — never through a shell. Turn it off entirely
  with `--no-file-open` / `HERMES_UI_FILE_OPEN=0`.

## Development

```bash
npm run check   # syntax-check every module + TypeScript type check (JSDoc, no emit)
npm test        # check + bridge smoke test (no Hermes required)
node scripts/screenshot.mjs http://127.0.0.1:4173/?demo=1 shot.png
```

## Layout

```
public/
  index.html          LCARS shell
  styles/lcars.css    LCARS design system (palette, pills, elbows, panels)
  styles/fonts.css    self-hosted @font-face (Antonio, Oswald)
  fonts/              self-hosted woff2 + OFL licenses
  js/app.js           views, store, event handling
  js/rpc.js           JSON-RPC WebSocket client (reconnect + heartbeat)
  js/demo.js          synthetic data for ?demo=1
  js/util.js          DOM, markdown, stardate helpers
  manifest.webmanifest  PWA manifest (standalone, icons)
  sw.js               app-shell service worker (network-first, never proxies /api)
  icon-*.png / favicon.*  icons (PWA + Apple touch)
server/
  bridge.mjs          static server + REST/WS proxy + optional backend spawn
scripts/
  check-syntax.mjs    dependency-free syntax check
  smoke.mjs           bridge smoke test
  screenshot.mjs      CDP headless screenshot helper
tsconfig.json         TypeScript check config (checkJs, noEmit — types only)
types.d.ts            global DOM/window type augmentations (dev only)
app-types.d.ts        SPA state / backend payload shapes (dev only)
```

## Contributing

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Questions, ideas and setups live in
[GitHub Discussions](https://github.com/dpoe2016/hermes-lcars-ui/discussions).

## License

[MIT](LICENSE) © 2026 DP (dpoe2016)

> Not affiliated with or endorsed by Paramount or CBS. “Star Trek”, “LCARS” and
> related marks are trademarks of their respective owners; this is a fan-made
> aesthetic inspired by the on-screen UI.
