# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.6.9] - 2026-12-27

### Changed

- Render GFM pipe tables as real LCARS tables (#125)

## [1.6.8] - 2026-12-25

### Fixed

- Send a submission_id with prompt.submit (#123)

## [1.6.7] - 2026-12-21

### Fixed

- Switch a channel's model with session.mutate, not slash.exec (#121)

## [1.6.6] - 2026-12-21

### Added

- Switch the model per channel from the Comms header (#119)

## [1.6.5] - 2026-12-20

### Added

- Add a Star-Trek tone bank and a per-event sound console (#117)

## [1.6.4] - 2026-12-20

### Fixed

- Keep delivery paths with spaces in one piece (#115)

## [1.6.3] - 2026-12-20

### Added

- Show file links in the host's file manager (#113)

### Changed

- Serve manifest, SW and icon assets without auth gate (#112)

## [1.6.2] - 2026-12-13

### Added

- Polish the settings panel and refresh the screenshots (#110)

## [1.6.1] - 2026-12-13

### Changed

- Add verbose gate logging and serve login icons before the gate (#108)

## [1.6.0] - 2026-12-12

### Added

- Add session search filters, command palette and settings panel (#106)

## [1.5.17] - 2026-12-12

### Added

- Preview files delivered in a chat message beside the transcript (#103)

### Fixed

- Give the auto self-signed certificate subject alternative names (#102)

## [1.5.16] - 2026-12-10

### Fixed

- Header: Eckblock-Kante beginnt mit Bogen am Balken (#100)

## [1.5.15] - 2026-12-10

### Fixed

- Header: Eckblock-Rundung wieder 26px (#98)

## [1.5.14] - 2026-12-10

### Fixed

- Header: Rundung des Eckblocks endet am Balken (#96)

## [1.5.13] - 2026-12-10

### Fixed

- Header: left gold elbow unchanged, bar continues to the right edge (#94)

## [1.5.12] - 2026-12-10

### Changed

- Header: full-width slim gold top bar (#92)
- Deprecate superseded npm versions on release (#91)

## [1.5.11] - 2026-12-10

### Fixed

- Show free disk in GB (#89)

## [1.5.10] - 2026-12-10

### Changed

- Make the Systems panels collapsible (#87)

## [1.5.9] - 2026-12-09

## [1.5.8] - 2026-12-09

### Fixed

- Show running sessions alongside the archive in the Log archive (#84)

## [1.5.7] - 2026-12-09

### Fixed

- List the full stored archive in the Sessions view (#82)

## [1.5.6] - 2026-12-09

### Fixed

- Stop reading when the Speak button is clicked again (#80)

## [1.5.5] - 2026-12-09

### Fixed

- Speak: read replies sentence by sentence (#76)

## [1.5.4] - 2026-12-09

### Changed

- Document the canonical gateway protocol rules (#73)

### Fixed

- Clear the telemetry column when starting a new channel (#74)

## [1.5.3] - 2026-12-09

### Fixed

- Render resumed sessions and seed the telemetry meters (#71)

## [1.5.2] - 2026-12-09

### Added

- Talk to the headless Hermes gateway, not its dashboard (#68)

## [1.5.1] - 2026-12-09

### Changed

- Document the build-first release-label rule (#66)

### Fixed

- Fix reopening a session (drop the legacy inline_images resume param) (#67)

## [1.5.0] - 2026-12-08

### Added

- Auto-reload the PWA when a new build is deployed (#64)

## [1.4.0] - 2026-12-08

### Added

- Add search to the sessions view (#62)

## [1.3.0] - 2026-12-08

### Added

- Preview PDFs in the managed-files view (#60)

### Changed

- Advance the asset cache token past the branch collision (#59)

## [1.2.10] - 2026-12-08

### Fixed

- Span the keypad across the composer row with button-styled keys (#57)

## [1.2.9] - 2026-12-08

### Fixed

- Keep the console readable behind request modals (#52)

## [1.2.8] - 2026-12-08

### Changed

- Drop the redundant Uplink status block from the rail (#51)

## [1.2.7] - 2026-12-07

### Added

- Combine the keypad and voice controls into one input menu (#49)

## [1.2.6] - 2026-12-07

### Added

- Trim the composer field and collapse the attach buttons (#47)

## [1.2.5] - 2026-12-07

### Added

- Add hardening security headers and self-host the fonts (#44)
- Add an LCARS on-screen keypad for tablets (#43)
- Add search to the Files library (#42)

### Fixed

- Refresh the console from disk instead of the HTTP cache (#45)

## [1.2.4] - 2026-12-07

## [1.2.3] - 2026-12-07

### Added

- LCARS in-app login modal replaces gate redirect (#38)
- Probe access gate synchronously after gateway connect on init (#38)
- Hard refresh button for PWA Service Worker update reload (#38)

## [1.2.2] - 2026-12-07

### Fixed

- Add in-app login page for the access gate (#36)

## [1.2.1] - 2026-12-07

### Fixed

- Fix the displayed LCARS version string (stuck at v1.0) (#34)

## [1.2.0] - 2026-12-07

### Added

- Add LCARS sound effects (#26)

## [1.1.6] - 2026-12-07

### Changed

- Fit the header layout for iPad Pro portrait (#28)

## [1.1.5] - 2026-12-07

### Changed

- Stop doubling chat text from re-posted interim segments (#27)

## [1.1.4] - 2026-12-06

### Fixed

- Hand the npm token through to the release job (#24)

## [1.1.3] - 2026-12-06

### Fixed

- Call the reusable release workflow at job level (#22)

## [1.1.2] - 2026-12-06

### Added

- Publish tagged releases to npm (#20)

### Changed

- Bring the AGENTS.md release flow up to the bot landing (#19)

## [1.1.1] - 2026-12-06

### Changed

- Report the bot self-gate after the branch push (#16)
- Let the version bot land through its own gate (#15)
- Land the version bump as a pull request (#12)
- Bump versions automatically on merge (major/minor/build) (#11)
- Prepare npm publish (#9)

### Fixed

- Guard the chat against re-sent stream deltas (#13)
- Use the profile display name for message senders (#10)

## [1.1.0] - 2026-12-06

### Added

- **Files** — Markdown files (`.md`/`.markdown`/`text/markdown`) render in the preview
  pane as rich HTML (escaped first) in the LCARS message-body styling, instead of raw
  source; other text files keep the monospace `<pre>`.
- **Files** — the preview pane is resizable by dragging an LCARS splitter between the
  library list and the preview; width is clamped to 220–760 px and remembered.
- Automatic release workflow: pushing a `v…` tag runs the full test gate, bundles
  `public/` + `server/` (+ package files and docs) into `hermes-lcars-ui-<tag>.zip`,
  and creates or updates the matching GitHub release with that asset.

## [1.0.0] - 2026-12-06

A Star Trek LCARS operator console for the Hermes agent gateway. Zero runtime
dependencies, no bundler, no build step — plain browser ES modules + one Node bridge.

### Added

- **Interface** — LCARS (Star Trek TNG) shell with five views:
  - **Comms**: streaming transcript, reasoning streamed into the telemetry feed,
    live telemetry feed, and context/token meters.
  - **Sessions**: browse and reopen stored sessions, and delete individual sessions
    (`session.delete`) behind an LCARS confirmation.
  - **Systems**: gateway status/health, disk and profile readouts, gateway
    messaging-platform connections, cron jobs (`/api/cron/jobs`), and a live tail
    of the Hermes logs (`/api/logs`).
  - **Model**: interactive provider/model manifest (set default + hot-swap).
  - **About**.
- **Zero-dependency bridge** (`server/bridge.mjs`): static server + REST/WebSocket
  proxy that holds the dashboard session token server-side; optional `--spawn` to
  launch `hermes dashboard`, LAN access gate (auto access code on non-loopback
  binds), optional HTTPS (`--tls`), and a dual-stack wildcard bind.
- **JSON-RPC WebSocket client** for the Hermes `tui_gateway` (`/api/ws`) with
  reconnect/backoff and a `gateway.ping` heartbeat.
- **Voice input** — record with `MediaRecorder` in any browser and transcribe
  server-side via `POST /api/audio/transcribe` (proxied by the bridge); no browser
  speech keys required. Transcripts are inserted into the composer.
- **Read aloud** — assistant replies can be spoken via Hermes TTS
  (`POST /api/audio/speak`).
- **Notifications** — background tabs get a Web Notification + app badge when a
  turn finishes.
- **Agent/profile name** — the header shows the active Hermes profile's display
  name (falling back to the profile id); click it to switch the sticky active
  profile.
- **Files** view — browse the backend's managed file library (`GET /api/files`):
  navigate directories with LCARS breadcrumbs, preview text, rendered markdown, and
  images (`GET /api/files/read`), download, and toggle list / icon-grid view. The preview
  pane is resizable (drag the LCARS splitter).
- **Attach** — the Composer offers **Library** (an LCARS picker over the managed library,
  `GET /api/files`; attach via `image.attach_bytes` / `file.attach`) and **Device** (the
  OS photo/file picker for local files — unavoidable for e.g. iPad photos; desktop also
  supports drag-drop/paste). Staged attachment chips are LCARS-styled (inline-SVG type
  icons, left accent bars).
- **Attachments** — attach/drag-drop/paste files and images into a turn
  (`image.attach_bytes` / `file.attach`).
- **Server→client requests** — answers `approval`, `clarify` and one-string
  (`sudo`/`secret`/`vault.*`) requests with in-app cards instead of letting them
  time out.
- **PWA / mobile** — web app manifest + app-shell service worker (installable,
  standalone); responsive layout down to iPad/phone (bottom tab bar).
- **Composer** — per-session draft autosave, `↑`/`↓` input history, `Ctrl/Cmd+Enter`.
- **Demo mode** (`?demo=1`) with synthetic data for offline previews/screenshots.
- Dev-time **TypeScript checking over JSDoc** (`tsc --noEmit`, no build step).
- Dev scripts (`check-syntax.mjs`, `screenshot.mjs`), keyboard shortcuts (`1`–`5`),
  and deep links (`?session=`, `?new=1`, `?view=`).

### Changed

- Reasoning (thinking) streams into the telemetry feed instead of an inline block.
- **Tool activity** is shown in the telemetry panel, not the chat transcript.
- On reconnect the interface re-advertises capabilities and re-resumes the channel.
- Static asset paths are **relative** so the UI also works under a sub-path
  (e.g. the GitHub Pages demo).
- Hermes-log viewer shows the **newest entries first**, with level colouring.

### Fixed

- Telemetry meters read the gateway's actual `Usage` keys (context, input/output
  tokens, API calls).
- The telemetry feed no longer fills with empty `{}` rows from housekeeping events.
- Clipboard screenshots paste correctly (read from `clipboardData.items`).
- Empty assistant turns (only reasoning/tool calls) no longer leave blank chat bubbles.
- `request.cancel` closes the pending card instead of throwing.
- Transcription errors surface the backend's message.

[Unreleased]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.9...HEAD
[1.6.9]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.8...v1.6.9
[1.6.8]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.7...v1.6.8
[1.6.7]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.6...v1.6.7
[1.6.6]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.5...v1.6.6
[1.6.5]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.4...v1.6.5
[1.6.4]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.3...v1.6.4
[1.6.3]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.2...v1.6.3
[1.6.2]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.17...v1.6.0
[1.5.17]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.16...v1.5.17
[1.5.16]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.15...v1.5.16
[1.5.15]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.14...v1.5.15
[1.5.14]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.13...v1.5.14
[1.5.13]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.12...v1.5.13
[1.5.12]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.11...v1.5.12
[1.5.11]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.10...v1.5.11
[1.5.10]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.9...v1.5.10
[1.5.9]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.8...v1.5.9
[1.5.8]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.7...v1.5.8
[1.5.7]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.6...v1.5.7
[1.5.6]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.5...v1.5.6
[1.5.5]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.4...v1.5.5
[1.5.4]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.3...v1.5.4
[1.5.3]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.2...v1.5.3
[1.5.2]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.10...v1.3.0
[1.2.10]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.9...v1.2.10
[1.2.9]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.8...v1.2.9
[1.2.8]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.7...v1.2.8
[1.2.7]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.6...v1.2.7
[1.2.6]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.5...v1.2.6
[1.2.5]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.4...v1.2.5
[1.2.4]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.2...v1.2.4
[1.2.2]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.6...v1.2.0
[1.1.6]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.5...v1.1.6
[1.1.5]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.4...v1.1.5
[1.1.4]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.3...v1.1.4
[1.1.3]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/dpoe2016/hermes-lcars-ui/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/dpoe2016/hermes-lcars-ui/releases/tag/v1.0.0
