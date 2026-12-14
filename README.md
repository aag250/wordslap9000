# wordslap

A word game for friends. Requirements: [requirements.md](requirements.md). Planned work: [todo.md](todo.md).

## Where things live

- Live site: https://wordslap9000.vercel.app
- Vercel project: https://vercel.com/aag-bcc1/wordslap9000 (deploys every push to `main`)
- GitHub: https://github.com/aag250/wordslap9000 (the older `aag250/wordslap` repo is not used)
- Database: Neon Postgres, connected through the Vercel Marketplace integration

## Stack

- Next.js (App Router) and TypeScript, on Vercel
- Neon Postgres with Drizzle ORM
- Home-grown username/password login: scrypt password hashes (Node's built-in crypto), random session tokens stored hashed in the database
- ENABLE word list, bundled as `data/enable.txt`
- Definitions fetched by the browser from Wiktionary's REST API
- Push notifications: standard web push (the `web-push` package and a service worker, `public/sw.js`),
  delivered free by the browser's own push service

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

### Push notifications

Notifications need a VAPID key pair in the environment (Vercel → Settings → Environment Variables,
for Production; without them the Settings page says notifications aren't set up):

```sh
npx web-push generate-vapid-keys
# VAPID_PUBLIC_KEY=<public key>   VAPID_PRIVATE_KEY=<private key>
# optional: VAPID_SUBJECT=mailto:... or https://... (defaults to the site's URL)
```

Keep the same keys: devices subscribed with one public key stop receiving if it changes.

## Layout

- `src/lib/game/engine.ts`: the rules (pure functions, also used in the browser for score previews)
- `src/lib/game/store.ts`: loading/saving games
- `src/lib/game/actions.ts`: server actions behind the game screens
- `src/lib/auth/`: username/password login and long-lived sessions

## Known limitations

- On iPhone, a home-screen install keeps its own cookies, separate from Safari, so users log in once more there.
- iPhones get notifications only in the home-screen app (iOS 16.4+), not in Safari. Android may hold a
  notification back for a few minutes in battery saving.
- Neon goes to sleep when idle, so the first request after a quiet spell takes a few hundred ms longer.
