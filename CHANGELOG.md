# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- File attachments in the Comms composer: attach button, drag-and-drop and
  clipboard paste, staged through `image.attach_bytes` (images) or `file.attach`
  (other files) over `/api/ws`, with removable chips before transmit.
- Server→client requests: the interface now advertises `client.capabilities`
  (`server_requests`) and answers the gateway's `approval`, `clarify` and
  one-string (`sudo`/`secret`/`vault.*`) requests with in-app cards, instead of
  silently letting them time out.
- The **Model** view is interactive: pick a provider/model to set the default
  (`POST /api/model/set`) and hot-swap the open channel (`/model …` via
  `slash.exec`).
- A wildcard bridge bind (`--host 0.0.0.0`) is now dual-stack (IPv4 + IPv6), so
  IPv6/hostname LAN clients reach the interface too.

### Changed

- Reasoning (thinking) now streams into the telemetry feed instead of appearing
  as an inline block under each reply; also handles `reasoning.available` from
  non-streaming providers.
- On reconnect the interface re-advertises its capabilities and re-resumes the
  open channel to pick up anything missed while offline.

### Fixed

- Telemetry meters (context, input/output tokens, API calls) now read the
  gateway's actual `Usage` keys (`context_used`/`context_max`/`input`/`output`/
  `calls`) instead of the deprecated `*_tokens` names, so they update live.
- The telemetry feed no longer fills with empty `{}` rows from housekeeping
  events (e.g. `skills.changed`, `cron.changed`).
- Screenshots copied to the clipboard paste correctly (read from
  `clipboardData.items`, not only `.files`).

## [1.0.0] - 2026-12-06

### Added

- LCARS (Star Trek TNG) interface for the Hermes agent:
  - **Comms** view: streaming transcript, inline reasoning, collapsible tool-call
    cards, live telemetry feed, and context/token meters.
  - **Sessions** view: browse and reopen stored sessions.
  - **Systems** view: gateway status and health readouts.
  - **Model** view: provider and model manifest.
  - **About** view.
- Zero-dependency Node **bridge** (`server/bridge.mjs`): static server plus REST
  and WebSocket proxy that holds the dashboard session token server-side, with an
  optional `--spawn` to launch `hermes dashboard`.
- JSON-RPC WebSocket client for the Hermes `tui_gateway` (`/api/ws`) with
  reconnect/backoff and `gateway.ping` heartbeat.
- Offline **demo mode** (`?demo=1`) with synthetic data for screenshots/preview.
- Dev scripts: `check-syntax.mjs`, `screenshot.mjs` (DevTools Protocol).
- Keyboard shortcuts (`1`–`5`), deep links (`?session=`, `?new=1`, `?view=`).

[1.0.0]: https://github.com/dpoe2016/hermes-lcars-ui/releases/tag/v1.0.0
