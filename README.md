# wordslap

A word game for friends. Requirements and decisions: [requirements.md](requirements.md).

## Development

Needs Node 22.18 or newer.

```sh
npm install
vercel env pull .env.local   # DATABASE_URL for the Neon database
npm run dev
```

To use a local Postgres instead of Neon, set `DATABASE_URL=postgres://user@localhost:5432/db`
(any `localhost` URL uses the plain Postgres driver) and run `npm run db:migrate`.

- `npm test`: rules engine and database tests (the database tests use PGlite, no server needed)
- `npm run typecheck`
- `npm run db:generate`: after changing `src/lib/db/schema.ts`, writes a new migration to `drizzle/`.
  Migrations are applied automatically before each Vercel build.

## Layout

- `src/lib/game/engine.ts`: the rules (pure functions, also used in the browser for score previews)
- `src/lib/game/store.ts`: loading/saving games
- `src/lib/game/actions.ts`: server actions behind the game screens
- `src/lib/auth/`: username/password login and long-lived sessions
