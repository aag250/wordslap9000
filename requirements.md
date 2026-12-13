# wordslap — requirements

Goal: a crossword-style word game for myself and a few friends to play against each other.

## Requirements

R1: Hosting on the Vercel free (Hobby) tier. Personal, non-commercial use only.

R2: Users log in with their own accounts: a username and password. There is no email and no self-service password reset. An admin resets passwords by hand from an admin page. Sign-up is open to anyone with the link. The admin account is `anthony` (set in `src/lib/config.ts`); register it right after the first deploy so nobody else takes the name.

R3: Users stay logged in for a very long time. Sessions are stored in the database and last 400 days (the browser maximum), pushed forward each time someone uses the app. They live in server-set, httpOnly cookies. The stakes are low, so no unnecessary security hurdles (no 2FA, no forced logouts).

R4: Game rules and tiles:
  - 2 to 4 players per game.
  - Same letter distribution and tile points as the classic tile game: 100 tiles including 2 blanks.
  - Standard play: 15×15 board, 7-tile rack, first word covers the center square, a 50-point bonus for playing all 7 tiles, tile exchange only when at least 7 tiles are left in the bag, and passing allowed.
  - **The board layout is original to wordslap.** It has the same mix of premium-square types (double/triple letter, double/triple word) and is symmetric, but the squares are in different places from the classic board. The layout is defined in code as data, so it can be changed later.
  - The game ends when the bag is empty and one player has used all their tiles, or after 6 scoreless turns in a row. At the end, unplayed tiles are subtracted from each player's score, and added to the score of the player who went out.
  - A player can resign at any time. In a game with 3–4 players, the rest play on.
  - Timeout: if the player whose turn it is hasn't moved for 14 days, the game removes them as if they had resigned. In a 2-player game, the other player wins.

R5: Dictionary: the ENABLE word list (public domain) to start with. It ships as a static file and is loaded into memory by the server. It is not stored in the database. Other lists (for example NWL or Collins) can be added later, but only if a licensed copy is obtained, and they are never committed to the repo.

R6: Words are not checked when played. Any other player may challenge, and the dictionary settles the challenge:
  - A challenge can only be made right after a play, before the next player moves.
  - If the challenge succeeds (some word formed is not in the dictionary), the play is taken back, the tiles go back to the player's rack, and that player loses their turn.
  - If the challenge fails (every word formed is valid), the challenger loses their next turn.
  - Every word formed by the play is checked, not only the main word.

R7: Source code on the GitHub free tier.

R8: The app is called wordslap.

R9: Designed for phones first: it must display and play well on a phone screen, including placing tiles by touch. It can be installed as a home-screen app (PWA).

R10: TypeScript is the primary language.

R11: Detailed statistics for each player. Every move and challenge is stored as a single, unchanging record, and stats are worked out from those records. Examples: wins/losses/draws overall and per opponent, average and best score, best play (word and points), number of 7-tile bonuses, challenge success rate, and average points per turn.

R12: Players can have several games going with each other at once.

R13: No sound effects.

R14: Players can keep a list of "friend" accounts, to easily start a new game after one ends ("rematch" / "new game with…").

R15: Database: Neon Postgres (free tier), set up through the Vercel Marketplace integration. Access goes through the Drizzle ORM, with schema migrations kept in the repo.

R16: Live updates: the open home page and game screen check the server for changes every few seconds. There are no WebSockets, because Vercel serverless functions can't hold them open. Checking pauses after 5 minutes without interaction (so the Neon database can go to sleep) and resumes on any interaction or on returning to the tab.

## Opportunistic goals

O1: Google sign-in, later, if wanted. (Setting up Google's OAuth consent screen and client ID is free; it was dropped only to keep the first version simple.)

O2: A setting that gives extra points (20% bonus) for funny words. *Shelved: no good way yet to decide what counts as "funny".*

O3: Players can propose adding a word to, or removing one from, the dictionary. Every player in the game where it was proposed must agree. Agreed changes apply to everyone, in every game (chaos is the point). They are stored in the database as additions and removals on top of the base list, and can be undone (revoked) by the admin.

O4: ~~Alerts for "it's your turn", by web push or email.~~ Dropped (2026-12-13): web push was judged not worth the effort, given the idle pause already keeps database use down and iPhones need a home-screen install for it.

## Stack (decided)

- Next.js (App Router), TypeScript, deployed on Vercel
- Neon Postgres + Drizzle ORM
- Home-grown username/password login: scrypt password hashes (Node's built-in crypto), random session tokens stored hashed in the database
- ENABLE word list, bundled as a static file

## Known limitations

- On iPhone, a home-screen install keeps its own cookies, separate from Safari, so users log in once more there.
- Neon shuts down when idle, so the first request after a quiet spell takes a few hundred ms longer.

## Resources: 

- Github repo: https://github.com/aag250/wordslap9000 (git@github.com:aag250/wordslap9000.git). The older aag250/wordslap repo is not used.
- Vercel: https://vercel.com/aag-bcc1/wordslap9000, live at https://wordslap9000.vercel.app
- Google auth: not used for now (see O1)

## Decisions log

From the open questions:
1. Sign-up: open to anyone with the link.
2. Players per game: up to 4.
3. O2 (funny words): shelved.
4. O3 (dictionary changes): apply everywhere.
5. Abandoned games: time out after 14 days.
6. Admin account: `anthony`.
