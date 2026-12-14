# CLAUDE.md

wordslap: a crossword-style word game for the owner (Anthony) and a few friends. Next.js + TypeScript on Vercel, Neon Postgres via Drizzle. Live at https://wordslap9000.vercel.app.

## Where to look first

- `requirements.md`: the requirements (R1–R18) and optional goals (O1–O4). It holds only requirements; keep it that way.
- `todo.md`: planned work. The first items are the owner's own; leave their wording alone. **Don't start a to-do unless asked.**
- `README.md`: setup, links (Vercel, GitHub, Neon), stack, known limitations.

When a decision changes how the app works, update `requirements.md`. When work is identified but not done, add it to `todo.md`.

## Working rules

### Automated runs (GitHub Actions)

When running from `.github/workflows/claude.yml` (an issue labelled `claude`, or an `@claude` mention), these rules apply instead of the interactive ones below:

- Work on a new branch and open a pull request that links the issue (`Closes #N`), then turn on auto-merge with `gh pr merge --auto --squash`. **Never merge directly**: the PR merges only after CI passes and the owner approves it.
- Node and `npm ci` are already set up in the runner; don't download Node. Run `npm run typecheck`, `npm test` and `npm run build` before opening the PR. The CI workflow (`.github/workflows/ci.yml`) then runs those plus every browser suite on the PR; when you change behavior a suite checks, update that suite in `e2e/` in the same PR, and add checks for new features.
- Don't change database migrations that already exist. New ones are fine; they're applied only when the PR is merged and production deploys (preview builds skip migrations).
- Keep the change to what the issue asks; note anything else you find in the PR description instead.
- When CI fails on a `claude/…` PR, `.github/workflows/claude-ci-fix.yml` starts a run to fix it on the same branch: fix the code rather than weakening a test (unless the PR deliberately changes what the test checks), verify with the failed suites (`node e2e/run.mjs <suite>`), end the commit message with `[ci-fix]`, and comment on the PR with what changed. It stops after 3 `[ci-fix]` commits on a PR.
- Ask in an issue comment when the request is unclear, rather than guessing at product decisions.

### Interactive sessions

- **`main` is protected by two rulesets:** every change goes through a pull request that passes CI (the "Typecheck, tests, build, browser tests" check in `.github/workflows/ci.yml`), with no exceptions; and every PR needs the owner's approval, which new commits dismiss. Merging deploys to production.
- In interactive sessions: commit freely, push a branch and open a PR with `gh pr create`, then give the owner the link. Run typecheck, tests and build locally first, and the browser suites touched by the change; if CI fails, fix it on the same branch. These PRs are opened under the owner's GitHub account, and GitHub doesn't let anyone approve their own PR, so the owner merges them by hand (using the admin bypass for the approval rule). Don't turn on auto-merge for them, and never merge them yourself.
- **Stage files by name**, never `git add -A`: the owner edits `todo.md` and other files while work is in progress.
- End commit messages with the `Co-Authored-By` line from the session's attribution instructions.
- GitHub works over SSH (`git@github.com:aag250/wordslap9000.git`); HTTPS has no credentials on this machine. The old `aag250/wordslap` repo is unused.
- Nothing may require a paid service (R1).
- Don't copy the classic board-game layout or name. The board layout in `src/lib/game/board.ts` is original on purpose; the letter distribution and tile points match the classic game (the owner's decision).
- Only the ENABLE word list (`data/enable.txt`, public domain) is in the repo. Never commit NWL/Collins.
- Ask before writing to the production database other than through the app's normal UI. A direct probe was refused once.

## Build and test

There is **no system Node** on this machine. Download Node (22.18+, e.g. the current LTS linux-x64 tarball from nodejs.org, checked against `SHASUMS256.txt`) into the session scratchpad and put its `bin` on `PATH` for each command. Don't install it system-wide.

```sh
npm install
npm test            # node --test: rules engine + store tests (store tests use PGlite, no server)
npm run typecheck
npm run build       # runs scripts/migrate.mjs first (skips without DATABASE_URL), then next build
npm run db:generate # after editing src/lib/db/schema.ts
```

- `drizzle-kit generate` asks interactively whether a changed column was renamed, which fails without a TTY. Work around it by generating two migrations: first only the drops, then only the adds (tables were empty when this was done).
- Migrations in `drizzle/` are applied automatically before each Vercel build, against the production database.
- Any `DATABASE_URL` pointing at `localhost`/`127.0.0.1` uses the plain `pg` driver instead of Neon (`src/lib/db/index.ts`, `scripts/migrate.mjs`), for local development and testing.

### Browser tests (`e2e/`)

- `npm run build`, then `npm run test:e2e` runs every suite; `node e2e/run.mjs picker layout` runs some. Once per machine: `npm run e2e:browser` (here, set `PLAYWRIGHT_BROWSERS_PATH` to a scratchpad folder). Suites are listed, with what each covers, at the top of `e2e/run.mjs`. CI runs them all on every pull request.
- The runner gives each suite a fresh in-memory Postgres (`@electric-sql/pglite-socket` on :54329, migrations applied) and its own `next start` on :3123, so suites can assume an empty database and fixed usernames. Shared helpers are in `e2e/pick.mjs`.
- Suites use phone-sized contexts (390×844, `hasTouch`, `isMobile`). Real touch drags can be sent with CDP `Input.dispatchTouchEvent`; idle behavior can be tested with `page.clock`. A suite fails by throwing or by setting `process.exitCode`.
- Tests can rig racks, the bag and clocks by updating `game_players.rack`, `games.bag` and `games.last_move_at` directly.
- PGlite's socket server runs all connections through **one Postgres session**, so it can't isolate concurrent transactions. Test concurrency on production instead.
- Don't `pkill -f <pattern>` from a Bash command whose own text contains the pattern (it kills the shell). The runner stops its own processes; for anything else, put kills in a script file.
- Production smoke tests used the accounts `test_ann`, `test_ben`, `test_cyn` and `test_dee`. Their passwords weren't kept; reset them from `/admin` as `anthony` if needed. End by resigning any test games.
- Use the production domain, never deployment-specific `*-aag-bcc1.vercel.app` URLs. Those are frozen at one build and protected by a Vercel login (a pre-Neon one caused a "server error" scare).

## How the code fits together

- `src/lib/game/engine.ts`: **pure** rules engine (no I/O). It also runs in the browser for the live score preview. Every action takes a `GameState` and returns the new state plus the move records to store. Rule violations throw `GameError` with a message fit for players.
- `src/lib/game/store.ts`: load and save games, plus views. `getGameView` hides other racks and the bag, and marks logged words valid/invalid only once a play can't be challenged. It uses **relative imports with `.ts` extensions** so Node's test runner can load it; keep it that way, and keep `server-only`/`fs` out of it.
- `src/lib/game/actions.ts`: server actions. Game moves run in `withTransaction`, which locks the game row with `SELECT … FOR UPDATE`.
- `src/lib/db/index.ts`: `db()` is Neon HTTP (one request per query, **no transactions**). `withTransaction()` opens a short-lived Neon WebSocket `Pool` for real transactions.
- `src/lib/game/dictionary.ts`: ENABLE loaded once per server instance, plus approved, non-revoked `dictionary_overrides` (O3).
- `src/lib/auth/`: scrypt password hashes, random session tokens stored hashed, 400-day cookies extended on each visit by `src/proxy.ts` (Next 16's name for middleware). Admins are listed in `src/lib/config.ts` (`anthony`).
- `src/components/GameClient.tsx`: the game screen. Local tile state refers to rack positions and is **reset during render**, keyed on move count and rack contents. Resetting it in an effect crashed when the rack shrank.
- `src/components/AutoRefresh.tsx`: polls `/api/home/version` or `/api/game/[id]/version` and refreshes on change. It pauses after 5 idle minutes so Neon can sleep (Neon suspends only after 5 minutes with no queries).
- `src/lib/definitions.ts`: Wiktionary REST API, called from the browser (CORS open), cached. "Form of" entries also fetch the base word.
- Push notifications (O4): `src/lib/game/notifications.ts` (pure) decides who is told what; `src/lib/push.ts` sends them after the response (`after()`), using the VAPID keys in the environment, and forgets devices the push service reports gone. Devices are in `push_subscriptions`; the Settings page turns them on (`src/components/NotificationSettings.tsx`, `public/sw.js`). The `push` browser suite delivers to a fake push service over TLS.
- Moves are stored once and never changed (`moves` table); statistics (R11) are to be worked out from them.
- Styling is plain CSS in `src/app/globals.css`, phone-first.
