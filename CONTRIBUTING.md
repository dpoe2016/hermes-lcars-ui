# Contributing to HERMES · LCARS Interface

Thanks for your interest in improving the LCARS interface for the Hermes agent!

## Ways to contribute

- **Bug reports** — open an issue with steps to reproduce, your OS, Node version,
  and (if relevant) the Hermes gateway version from `/api/status`.
- **Feature ideas** — describe the operator problem, not just the UI change.
- **Questions & discussion** — ask in [GitHub Discussions](https://github.com/dpoe2016/hermes-lcars-ui/discussions)
  (Q&A for help, Ideas for brainstorming, Show and tell for setups). Not sure if
  something is a bug? Discuss it first — issues are for actionable bugs and features.
- **Pull requests** — small, focused changes are easiest to review.

## Development

No dependencies are required for the app itself — it is plain ES modules plus a
zero-dependency Node bridge.

```bash
# run against a Hermes backend (auto-starts one if needed)
npm run spawn

# develop with a clean, offline preview (no backend, synthetic data)
#   http://127.0.0.1:4173/?demo=1
npm start
```

Useful scripts:

```bash
npm run check   # syntax-check every module + TypeScript type check (JSDoc, no emit)
npm test        # check + bridge smoke test
node scripts/screenshot.mjs http://127.0.0.1:4173/?demo=1 shot.png
```

## Guidelines

- **Keep it dependency-free.** The whole point of this project is a tiny, auditable
  surface. Avoid adding runtime npm packages or a bundler; prefer a small ES module.
  TypeScript is the one allowed dev-only dependency, used purely as a type checker
  over JSDoc — it never compiles or bundles the code that ships.
- **Match the LCARS idiom.** Use the tokens and classes in `public/styles/lcars.css`
  (colors, `.nav`, `.panel`, `.btn`, `.card`) rather than new ad-hoc styles.
- **Keep the token server-side.** The bridge holds the Hermes gateway session
  token; never send it to the browser or bake it into the bundle.
- **Update the demo** (`public/js/demo.js`) when you add data-driven UI, so the
  public screenshots and `?demo=1` preview keep working offline.

## Commit / PR

1. Fork and branch from `main`.
2. Run `npm test` — it must pass.
3. Open a PR using the template; describe the change and include a screenshot
   for UI changes (`?demo=1` keeps screenshots free of personal data).

By contributing you agree your work is licensed under the [MIT License](LICENSE).
