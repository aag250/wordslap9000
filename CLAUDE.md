# CLAUDE.md

wordslap: a crossword-style word game for the owner (Anthony) and a few friends. Next.js + TypeScript on Vercel, Neon Postgres via Drizzle. Live at https://wordslap9000.vercel.app.

## Where to look first

- `requirements.md`: the requirements (R1–R18) and optional goals (O1–O4). It holds only requirements; keep it that way.
- `todo.md`: planned work. The first items are the owner's own; leave their wording alone. **Don't start a to-do unless asked.**
- `README.md`: setup, links (Vercel, GitHub, Neon), stack, known limitations.

When a decision changes how the app works, update `requirements.md`. When work is identified but not done, add it to `todo.md`.

## Working rules

### Automated runs (GitHub Actions)

When running from `.github/workflows/claude.yml` (an issue labelled `claude`, or an `@claude` mention), these replace the push-to-`main` rule below:

- Work on a new branch and open a pull request that links the issue (`Closes #N`). **Never push to `main` and never merge**: the owner reviews and merges, and merging deploys.
- Node and `npm ci` are already set up in the runner; don't download Node. Run `npm run typecheck`, `npm test` and `npm run build` before opening the PR, and say in the PR what was and wasn't tested (the browser tests aren't available there).
- Don't change database migrations that already exist. New ones are fine; they're applied only when the PR is merged and production deploys (preview builds skip migrations).
- Keep the change to what the issue asks; note anything else you find in the PR description instead.
- Ask in an issue comment when the request is unclear, rather than guessing at product decisions.

### Interactive sessions

- **Commit and push to `main` freely; no feature branches.** Every push to `main` deploys to production, so run typecheck, tests and build first.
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

### Browser testing (worked well; rebuild in the scratchpad when needed)

- Local Postgres: `@electric-sql/pglite-socket`'s server (`dist/scripts/server.js --port=54329 --max-connections=30`) with an in-memory DB, then `node scripts/migrate.mjs` and `next start -p 3123` with `DATABASE_URL=postgres://postgres@localhost:54329/postgres`.
- Browser: `playwright-core` plus `npx playwright-core install chromium-headless-shell` with `PLAYWRIGHT_BROWSERS_PATH` in the scratchpad. Use phone-sized contexts (390×844, `hasTouch`, `isMobile`). Real touch drags can be sent with CDP `Input.dispatchTouchEvent`; idle behavior can be tested with `page.clock`.
- Tests can rig racks, the bag and clocks by updating `game_players.rack`, `games.bag` and `games.last_move_at` directly.
- PGlite's socket server runs all connections through **one Postgres session**, so it can't isolate concurrent transactions. Test concurrency on production instead.
- Don't `pkill -f <pattern>` from a Bash command whose own text contains the pattern (it kills the shell). Put kills in a script file.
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
- Moves are stored once and never changed (`moves` table); statistics (R11) are to be worked out from them.
- Styling is plain CSS in `src/app/globals.css`, phone-first.
