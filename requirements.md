# wordslap — requirements

Goal: a crossword-style word game for myself and a few friends to play against each other.

## Requirements

R1: Hosting on the Vercel free (Hobby) tier. Personal, non-commercial use only. Nothing in the project may require paying for a service.

R2: Users log in with their own accounts: a username and password.
  - Sign-up is open to anyone with the link.
  - Usernames are 3–20 letters, numbers or underscores, and are not case-sensitive. Passwords are at least 6 characters.
  - There is no email and no self-service password reset. An admin resets passwords by hand from an admin page, which also logs that user out everywhere.
  - The admin can delete users, together with all their games. That's refused if any of those games include someone not being deleted too, so other players' history and stats never change.
  - The admin account is `anthony`.

R3: Users stay logged in for a very long time: sessions last 400 days (the browser maximum) and are extended every time someone uses the app. The stakes are low, so no unnecessary security hurdles (no 2FA, no forced logouts).

R4: Game rules and tiles:
  - 2 to 4 players per game. Seating order is random.
  - Same letter distribution and tile points as the classic tile game: 100 tiles including 2 blanks. Blanks score 0 and stand for a letter the player chooses.
  - Standard play: 15×15 board, 7-tile rack, first word covers the center square, a 50-point bonus for playing all 7 tiles, tile exchange only when at least 7 tiles are left in the bag, and passing allowed.
  - Placement rules: tiles in a single row or column, forming one connected word with no gaps (gaps may be filled by tiles already on the board), connected to existing tiles after the first move, and words of at least 2 letters. Every word formed is scored, with premium squares counting only under newly placed tiles.
  - Boards have the same mix and number of premium squares as the classic board (8 triple-word, 17 double-word including the center, 12 triple-letter, 24 double-letter). Whoever starts a game chooses the board:
    - Standard: wordslap's own layout, symmetric, with the premiums in different places from the classic board.
    - Random: a new layout for each game, spread evenly rather than clumped. Word multipliers never touch each other, and the center is always a double-word.
  - On the first play, a word shorter than 4 letters gets no premium squares.
  - The game ends when the bag is empty and a player uses all their tiles (once that final play is accepted or survives a challenge), or after 6 scoreless turns in a row. At the end, unplayed tiles are subtracted from each player's score, and added to the score of the player who went out. Ties share a placing.
  - A player can resign at any time; their tiles go back in the bag. In a game with 3–4 players, the rest play on; the last player left wins.
  - Timeout: if the player whose turn it is hasn't moved for 14 days, they are removed as if they had resigned.
  - Players see only their own rack, never other players' racks or the contents of the bag.

R5: Dictionary: the ENABLE word list (public domain), shipped as a static file, plus any agreed dictionary changes (O3). Other lists (for example NWL or Collins) can be added only if a licensed copy is obtained, and are never committed to the repo.

R6: Words are not checked when played. Any other player may challenge, and the dictionary settles it:
  - A play can be challenged only until the next player moves, and only once.
  - Every word formed by the play is checked, not only the main word.
  - If the challenge succeeds, the play stays on the board and can be played on, but its points go to the challenger instead of the player who made it.
  - If the challenge fails, the challenger loses their next turn.
  - When a player goes out, the game waits: another player must accept the final play or challenge it.
  - After a challenge, a banner above the board tells everyone in the game who challenged which play and whether it succeeded or failed, until the next move. On the board, the challenged squares are outlined green if the play stands, or red and dashed if the challenge succeeded (the word stays).

R7: Source code on the GitHub free tier.

R8: The app is called wordslap.

R9: Designed for phones first: it must display and play well on a phone screen (down to 320px wide), and can be installed as a home-screen app. Tiles can be placed by tapping a rack tile then a square, or by dragging; placed tiles can be moved or dragged back, and the rack can be reordered by dragging. Players can arrange tiles on the board while waiting for their turn (only playing, exchanging and passing wait for it); if another player plays on a square where a tile was arranged, that tile goes back to the rack. A live preview shows the word and score, or why the placement is invalid, before playing. The game screen fits the window without scrolling: the board shrinks to fit what's left after the controls, the latest move (with Challenge/Accept when they apply) sits in a strip at the bottom, and tapping it opens the full move log in its own scrolling panel.

R10: TypeScript is the primary language.

R11: Detailed statistics for each player. Every move and challenge is stored as a single, unchanging record, and stats are worked out from those records. Examples: wins/losses/draws overall and per opponent, average and best score, best play (word and points), number of 7-tile bonuses, challenge success rate, and average points per turn. Plays that were successfully challenged don't count. A Stats page lists everyone's results, and each player has a page with their full statistics.

R12: Players can have several games going at once. The home page lists them, games where it's your turn first, then finished games.

R13: No sound effects.

R14: New games are started by ticking opponents in a list of every player, which can also be searched. Players can star others as friends, who are listed first, and can rematch the same players when a game ends (a rematch of a random-board game gets a new random board).

R15: Database: Neon Postgres (free tier), set up through the Vercel Marketplace integration. Access goes through the Drizzle ORM, with schema migrations kept in the repo and applied automatically on each deploy.

R16: Live updates: the open home page and game screen check the server for changes every few seconds. Checking pauses after 5 minutes without interaction (so the database can go to sleep) and resumes, with an immediate check, on any interaction or on returning to the tab.

R17: After a play, pass or exchange, the player is taken back to the games list if they have other games going.

R18: The move log colors each word once its play can no longer be challenged: green if it's in the dictionary, red if not. Tapping a green word shows its definition from Wiktionary (for inflected forms like plurals, the base word's meaning too).
R19: Double-tapping the board zooms it in, so tiles are easier to see and arrange; the rack and buttons stay available below it. Double-tapping again zooms back out.

## Opportunistic goals

O1: Google sign-in.

O2: A setting that gives extra points (20% bonus) for funny words. *Shelved: no good way yet to decide what counts as "funny".*

O3: Players can propose adding a word to, or removing one from, the dictionary, from a game's Moves panel. Every player still in that game (not resigned or timed out) must agree; any of them can reject it, which cancels it. Players who need to vote are prompted on the game screen and in their games list. Agreed changes apply to everyone, in every game. The admin can undo (revoke) them from the admin page.

O4: Push notifications (web push, free; no email). Each device turns them on or off in Settings. A player is notified, never about their own action, when:
- it's their turn (with what the previous player did);
- someone starts a game with them;
- their play is challenged (and the result);
- someone goes out and they must accept or challenge;
- a game they're in ends (with the result);
- a dictionary change in their game needs their vote.
Tapping a notification opens the game. One notification per game is shown at a time; a newer one replaces it.
