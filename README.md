# HERMES · LCARS Interface

A **Star Trek LCARS** (Library Computer Access/Retrieval System) interface for the
[Hermes](https://hermes.nousresearch.com) agent. Amber pills, elbow frames, stardates
and telemetry — wrapping a real, working connection to the Hermes gateway.

![Comms](docs/lcars-comms.png)

#### Systems
![Systems](docs/lcars-systems.png)

#### Sessions
![Sessions](docs/lcars-sessions.png)

## Why

The stock dashboard is dense and utilitarian. This is a focused **operator console**:
one clear comms channel, a live tool-activity feed, telemetry meters, and a systems
readout — all in the LCARS idiom, with **zero runtime dependencies** (no framework,
no bundler; plain ES modules + a Node bridge).

## Architecture

```
┌──────────────┐   same origin    ┌──────────────────┐   JSON-RPC / REST   ┌──────────────────┐
│   Browser    │ ───────────────► │  LCARS bridge    │ ──────────────────► │  Hermes gateway  │
│  (LCARS SPA) │   /api/ws  /api  │  (server/bridge) │  X-Hermes-Session-  │  /api/ws  /api/* │
└──────────────┘                  │  holds the token │  Token / ?token=    └──────────────────┘
                                  └──────────────────┘
```

The browser talks to the bridge on a single origin and **never sees a credential**.
The bridge holds the dashboard session token and injects it into the REST header and
the WebSocket query string. This keeps the token out of the page, history and devtools.

## Quick start

```bash
# 1. Start everything: the bridge auto-launches a Hermes dashboard if needed.
npm run spawn
#    → LCARS interface at http://127.0.0.1:4173

# — or — attach to an already-running Hermes dashboard (default :9119):
npm start
# — or — attach to a specific backend / port:
node server/bridge.mjs --backend http://127.0.0.1:9119 --token <session-token> --port 4173 --open
```

Requirements: **Node ≥ 18** and a Hermes install on `PATH` (`hermes`) for `--spawn`.

### Options

| Flag | Env | Default | Meaning |
| --- | --- | --- | --- |
| `--port` | `HERMES_UI_PORT` | `4173` | Port the LCARS interface listens on |
| `--host` | `HERMES_UI_HOST` | `127.0.0.1` | Bind host |
| `--backend` | `HERMES_BACKEND_URL` | `http://127.0.0.1:9119` | Hermes gateway base URL |
| `--token` | `HERMES_SESSION_TOKEN` | — | Dashboard session token (bridge-held) |
| `--spawn` | `HERMES_UI_SPAWN=1` | off | Launch `hermes dashboard` if none is reachable |
| `--open` | — | off | Open the browser |
| `--dev` | — | off | Disable static caching |

> With `--spawn`, a random token is generated and passed to the spawned dashboard,
> so nothing needs to be configured by hand.

## Features

- **Comms** — live streaming transcript over the canonical `tui_gateway` JSON-RPC
  (`prompt.submit`, `message.delta`, `message.complete`), inline reasoning blocks,
  collapsible tool-call cards (`tool.start` / `tool.complete`), and a telemetry feed.
- **Sessions** — browse and reopen stored sessions (`session.list` / `session.resume`).
- **Systems** — gateway status and health (`/api/status`), disk/memory readouts.
- **Model** — provider and model manifest (`model.options`).
- **Keyboard** — `Enter` transmit, `Shift+Enter` newline, `1`–`5` switch views.
- **Deep links** — `?session=<id>` opens a session, `?new=1` opens a fresh one,
  `?view=systems` opens a view directly.

## Protocol

The UI speaks the same protocol as the Hermes desktop app and Ink TUI
(`tui_gateway` over `/api/ws`): JSON-RPC 2.0 requests plus an event stream
(`{"method":"event","params":{"type","payload","session_id"}}`). `gateway.ping`
is used for liveness; the client reconnects with exponential backoff.

Key methods used: `session.list`, `session.create`, `session.resume`,
`session.interrupt`, `prompt.submit`, `model.options`.

## Security

- The dashboard session token stays server-side (bridge mode).
- Only static files are served locally; `/api/*` and `/api/ws` are proxied.
- Direct mode (opening the SPA without the bridge) is supported for power users but
  stores the token in `localStorage` — prefer bridge mode.

## Layout

```
public/
  index.html          LCARS shell
  styles/lcars.css    LCARS design system (palette, pills, elbows, panels)
  js/app.js           views, store, event handling
  js/rpc.js           JSON-RPC WebSocket client (reconnect + heartbeat)
  js/util.js          DOM, markdown, stardate helpers
server/
  bridge.mjs          static server + REST/WS proxy + optional backend spawn
scripts/
  check-syntax.mjs    dependency-free syntax check
  screenshot.mjs      CDP headless screenshot helper
```

## Scripts

```bash
npm run spawn      # auto-start backend + serve UI
npm start          # serve UI against an existing backend
npm run check      # syntax-check all modules
node scripts/screenshot.mjs http://127.0.0.1:4173/ shot.png 1600 1000 6000
```

## License

MIT
