# Launch / promotion kit

Copy-paste material to grow the project's reach. Replace the author handle where
needed. Always link the **live demo** first — it converts far better than a repo link.

- Live demo: https://dpoe2016.github.io/hermes-lcars-ui/?demo=1
- Repo: https://github.com/dpoe2016/hermes-lcars-ui
- Social-preview image: `docs/social-preview.png` (upload in **Settings → Social preview**).

## One-liner (pitch)

> A Star Trek **LCARS** operator console for the **Hermes** agent gateway — zero
> runtime dependencies, no bundler, plain ES modules + a tiny Node bridge. Voice in,
> spoken replies, cron, live logs, installable PWA.

## Short description (GitHub "About" / lists, ≤ 350 chars)

> Star Trek LCARS console (UI) for the Hermes agent gateway. Streams the channel,
> reasoning and telemetry; voice input + read-aloud; sessions, model picker, cron and
> live logs; installable PWA. Zero runtime deps — plain ES modules + one Node bridge.
> Demo: https://dpoe2016.github.io/hermes-lcars-ui/?demo=1

## Show HN

**Title:** `Show HN: An LCARS (Star Trek) console for a local AI agent`

**Text:**
> I built a Star Trek (TNG) LCARS-themed operator console for the open-source Hermes
> agent. It's plain browser ES modules + a small zero-dependency Node bridge that
> proxies the gateway's JSON-RPC WebSocket and keeps the session token server-side.
> Features: streaming chat, reasoning + tool activity in a telemetry panel, voice input
> (recorded in-browser, transcribed server-side — works in Brave/Chromium too),
> read-aloud replies via Hermes TTS, sessions, model picker, cron jobs, and a live log
> tail. It's an installable PWA and responsive down to iPad/phone.
> Try it (no install, synthetic data): https://dpoe2016.github.io/hermes-lcars-ui/?demo=1
> Source: https://github.com/dpoe2016/hermes-lcars-ui

## Reddit

Post the screenshot/GIF + demo link. Suggested subs: **r/selfhosted**, **r/LocalLLaMA**,
**r/CommandLine**, **r/starrek** (show-off flair if available).

**Title (selfhosted):** `I made an LCARS (Star Trek) console for my local AI agent — zero-dependency, self-hosted`

**Body:**
> Web UI with a Star Trek LCARS theme for the Hermes agent gateway. Runs on a Raspberry
> Pi behind a tiny Node bridge (no runtime npm deps), optional HTTPS + LAN access code,
> installable as a PWA. Voice input + spoken replies, cron, live logs, model switching.
> Live demo (synthetic data, nothing to install): https://dpoe2016.github.io/hermes-lcars-ui/?demo=1
> Feedback welcome.

## Mastodon / X

> 🖖 Built a Star Trek LCARS console for the Hermes agent — amber pills, stardates,
> telemetry, voice in and spoken replies, installable PWA, zero runtime deps.
> Try it (no backend): https://dpoe2016.github.io/hermes-lcars-ui/?demo=1
> https://github.com/dpoe2016/hermes-lcars-ui
> #StarTrek #LCARS #AI #selfhosted #opensource

## Awesome-list submissions (open a PR adding a one-line entry)

- **awesome-selfhosted** — Software → Automation (or "Generative AI"): *Hermes LCARS UI — LCARS-themed operator console for the Hermes agent gateway.*
- **awesome-star-trek** — Interfaces / Fan projects.
- **awesome-llm-apps** / **awesome-chatgpt** (UI section).
- Awesome lists about `vanilla-js` / zero-dependency projects.

Entry format (adapt to each list):

```markdown
- [hermes-lcars-ui](https://github.com/dpoe2016/hermes-lcars-ui) - Star Trek LCARS operator console for the Hermes agent gateway (zero-dependency, PWA).
```

## Hermes community

- Open a PR/issue in the Hermes repo or docs adding a "Community UIs / clients" link.
- Mention it in the Hermes Discord/forum #showcase channel.

## Timing / cadence

1. Land the repo polish + demo first (already done).
2. Post once, then reply to comments within the first hours (HN/Reddit rank on early activity).
3. Cross-post the same screenshot 2–3 days later on a different network.
4. Re-share after notable releases (tag `vX.Y.Z`) so watchers re-engage.

## Awesome-list PRs (concrete)

Use GitHub search to find current lists, then add one line and open a PR. Read each
list's `CONTRIBUTING`/guidelines first — many have formatting and quality criteria.

**awesome-selfhosted** (huge reach) now collects entries in
[`awesome-selfhosted/awesome-selfhosted-data`](https://github.com/awesome-selfhosted/awesome-selfhosted-data),
generating the README from `software.yaml`. Candidate section: *Automation* or
*Generative AI*. Entry sketch (adjust to their current schema/guidelines):

```yaml
- name: Hermes LCARS UI
  description: Star Trek LCARS operator console for the Hermes agent gateway (voice, cron, live logs, PWA).
  website_url: https://dpoe2016.github.io/hermes-lcars-ui/?demo=1
  source_code_url: https://github.com/dpoe2016/hermes-lcars-ui
  licenses: [MIT]
  platforms: [Nodejs]
  tags: [ai, agents, dashboard, self-hosted]
```

**awesome-llm-apps** ([`Shubhamsaboo/awesome-llm-apps`](https://github.com/Shubhamsaboo/awesome-llm-apps))
— a UI/client entry may fit; check their structure.

**Other candidates** (search `awesome <topic>` and target the most-starred, recently
active list): `awesome-star-trek`, `awesome-ai-tools`, `awesome-chatgpt`,
`awesome-vanilla-js`, `awesome-zero-dependencies`, `awesome-raspberry-pi`.

**Generic submission flow with `gh`:**

```bash
LIST=owner/repo
gh repo fork "$LIST" --clone=false
gh api -X POST "repos/$LIST/forks" >/dev/null         # ensure your fork exists
# clone your fork, add the one-line entry in the right section (alphabetical),
git clone "https://github.com/$(gh api user -q .login)/${LIST##*/}" && cd "${LIST##*/}"
git checkout -b add-hermes-lcars-ui
#   ... edit README.md / data file, commit ...
git commit -am "Add Hermes LCARS UI" && git push -u origin add-hermes-lcars-ui
gh pr create --repo "$LIST" --title "Add Hermes LCARS UI" --body "Adds a self-hosted, zero-dependency Star Trek LCARS console for the Hermes agent. Live demo: https://dpoe2016.github.io/hermes-lcars-ui/?demo=1"
```

Do one list at a time (spread PRs over days); a burst of PRs to many lists looks spammy.

