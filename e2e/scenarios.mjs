import { openLog, pickAndStart } from "./pick.mjs";
// Exhaustive scenario run against the local rig. Each scenario is independent; failures are collected.
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const require = createRequire(process.cwd() + "/package.json");
const pg = require("pg");
const BASE = "http://localhost:3123";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const db = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });
const q = async (text, values = []) => (await db.query(text, values)).rows;

const results = [];
const notes = [];
function check(cond, msg) {
  if (!cond) throw new Error(msg);
}
const note = (msg) => notes.push(msg);

const browser = await chromium.launch();
const pages = {};
async function newUserPage(name, { password = "secret123", signup = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on("dialog", (d) => (page.dismissNextDialog ? (d.dismiss(), (page.dismissNextDialog = false)) : d.accept()));
  page.on("pageerror", (e) => notes.push(`[${name} browser error] ${e.message}`));
  if (signup) {
    await page.goto(BASE + "/signup");
    await page.fill('input[name="username"]', name);
    await page.fill('input[name="password"]', password);
    await page.click('button[type="submit"]');
    try {
      await page.waitForURL(BASE + "/", { timeout: 15000 });
    } catch (e) {
      console.log(`signup ${name} stuck at ${page.url()}; errors:`, await page.locator(".error").allTextContents());
      await page.screenshot({ path: `${SHOTS}/stuck-${name}.png` });
      throw e;
    }
  }
  pages[name] = page;
  return page;
}

// ---- helpers ----
const sq = (p, r, c) => p.getByRole("button", { name: `row ${r + 1} column ${c + 1}`, exact: true });
async function tapWord(p, word, row, col, horizontal = true) {
  for (let i = 0; i < word.length; i++) {
    await p.locator(".rack-tile", { hasText: word[i] }).first().click();
    await sq(p, horizontal ? row : row + i, horizontal ? col + i : col).click();
  }
}
async function startGame(name, opponents) {
  const p = pages[name];
  await p.goto(BASE + "/");
  await pickAndStart(p, opponents);
  await p.waitForURL(/\/game\//);
  return p.url().split("/game/")[1];
}
async function open(name, gameId) {
  const p = pages[name];
  await p.goto(`${BASE}/game/${gameId}`);
  return p;
}
const onTurn = async (gameId) =>
  (
    await q(
      `select u.username from games g join game_players gp on gp.game_id = g.id and gp.seat = g.turn_seat
       join users u on u.id = gp.user_id where g.id = $1`,
      [gameId],
    )
  )[0].username;
const seatsOf = async (gameId) =>
  (await q(`select u.username from game_players gp join users u on u.id = gp.user_id where game_id = $1 order by seat`, [gameId])).map(
    (r) => r.username,
  );
const moveCount = async (gameId) => (await q(`select move_count from games where id = $1`, [gameId]))[0].move_count;
const game = async (gameId) => (await q(`select * from games where id = $1`, [gameId]))[0];
const players = async (gameId) =>
  q(`select u.username, gp.* from game_players gp join users u on u.id = gp.user_id where game_id = $1 order by seat`, [gameId]);
async function rig(gameId, username, letters) {
  await q(
    `update game_players set rack = $1::jsonb where game_id = $2 and user_id = (select id from users where username = $3)`,
    [JSON.stringify([...letters].map((l) => ({ letter: l, blank: l === "?" }))), gameId, username],
  );
}
const setBag = (gameId, n) =>
  q(`update games set bag = coalesce((select jsonb_agg(e) from (select e from jsonb_array_elements(bag) e limit $2) s), '[]'::jsonb) where id = $1`, [
    gameId,
    n,
  ]);
async function waitMoves(gameId, n, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await moveCount(gameId)) >= n) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for move ${n} (have ${await moveCount(gameId)})`);
}
async function clickPlay(p) {
  await p.locator('button:text-matches("^Play")').click();
}
async function errorText(p) {
  await p.locator(".error, .ok").first().waitFor({ timeout: 8000 });
  return p.locator(".error, .ok").first().textContent();
}
/** Plays CAT through the center as whoever is on turn. Returns [first, second] usernames. */
async function openingCat(gameId) {
  const first = await onTurn(gameId);
  await rig(gameId, first, "CATQQQQ");
  const p = await open(first, gameId);
  const before = await moveCount(gameId);
  await tapWord(p, "CAT", 7, 6);
  await clickPlay(p);
  await waitMoves(gameId, before + 1);
  return first;
}

async function scenario(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t });
    console.log("✔", name);
  } catch (e) {
    results.push({ name, ok: false, err: e.message.split("\n")[0] });
    console.log("✖", name, "—", e.message.split("\n")[0]);
    const p = Object.values(pages).at(-1);
    await p?.screenshot({ path: `${SHOTS}/fail-${name.replace(/\W+/g, "_").slice(0, 40)}.png` }).catch(() => {});
  }
}

// ======================================================================= scenarios

await scenario("signup validation and case-insensitive usernames", async () => {
  const p = await newUserPage("visitor", { signup: false });
  const trySignup = async (u, pw) => {
    await p.goto(BASE + "/signup");
    await p.fill('input[name="username"]', u);
    await p.fill('input[name="password"]', pw);
    await p.click('button[type="submit"]');
  };
  await trySignup("ab", "secret123");
  check(/3–20/.test(await errorText(p)), "short username rejected");
  await trySignup("bad name!", "secret123");
  check(/3–20/.test(await errorText(p)), "spaces/symbols rejected");
  await trySignup("zed", "123");
  check(/at least 6/.test(await errorText(p)), "short password rejected");
  await trySignup("Zed", "secret123");
  await p.waitForURL(BASE + "/");
  check((await q(`select username from users where username = 'zed'`)).length === 1, "Zed stored lowercase");
  await p.click('button:text("Log out")');
  await p.waitForURL(/\/login/);
  await trySignup("ZED", "secret123");
  check(/taken/.test(await errorText(p)), "ZED counts as taken");
  // Login: wrong password, then right password with different case.
  await p.goto(BASE + "/login");
  await p.fill('input[name="username"]', "zed");
  await p.fill('input[name="password"]', "nope-nope");
  await p.click('button[type="submit"]');
  check(/Wrong username or password/.test(await errorText(p)), "wrong password rejected");
  await p.fill('input[name="username"]', "ZeD");
  await p.fill('input[name="password"]', "secret123");
  await p.click('button[type="submit"]');
  await p.waitForURL(BASE + "/");
  pages.zed = p;
});

await scenario("logged-out access is redirected or refused", async () => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(BASE + "/");
  check(p.url().endsWith("/login"), "home redirects to login");
  await p.goto(BASE + "/game/00000000-0000-0000-0000-000000000000");
  check(p.url().endsWith("/login"), "game redirects to login");
  const r1 = await p.request.get(BASE + "/api/home/version");
  check(r1.status() === 401, "home version 401");
  await p.goto(BASE + "/admin");
  check(p.url().endsWith("/login"), "admin redirects to login");
  await ctx.close();
});

await scenario("admin: only anthony gets admin; reset logs the user out", async () => {
  const admin = await newUserPage("anthony");
  check((await admin.getByRole("link", { name: "Admin" }).count()) === 1, "Admin link for anthony");
  const zed = pages.zed;
  check((await zed.getByRole("link", { name: "Admin" }).count()) === 0, "no Admin link for zed");
  const r = await zed.goto(BASE + "/admin");
  check(r.status() === 404, "non-admin gets 404 on /admin");
  await admin.goto(BASE + "/admin");
  await admin.fill('form input[name="username"]', "zed");
  await admin.fill('form input[name="password"]', "newpass99");
  await admin.click('button:text("Reset")');
  check(/Password reset for zed/.test(await errorText(admin)), "reset confirmed");
  await zed.goto(BASE + "/");
  check(zed.url().endsWith("/login"), "zed logged out after reset");
  await zed.fill('input[name="username"]', "zed");
  await zed.fill('input[name="password"]', "newpass99");
  await zed.click('button[type="submit"]');
  await zed.waitForURL(BASE + "/");
  await admin.goto(BASE + "/admin");
  await admin.fill('form input[name="username"]', "nobody_here");
  await admin.fill('form input[name="password"]', "whatever1");
  await admin.click('button:text("Reset")');
  check(/No such user/.test(await errorText(admin)), "reset unknown user errors");
});

for (const n of ["ann", "ben", "cyn", "dee"]) await newUserPage(n);

await scenario("player list: friends by star, opponent limits", async () => {
  const p = pages.ann;
  await p.goto(BASE + "/new");
  const row = (u) => p.locator(".player-list li", { hasText: new RegExp(`@${u}(?!\\w)`) });
  check((await row("ann").count()) === 0, "you aren't in your own list");
  await row("ben").locator("button.star").click();
  await row("cyn").locator("button.star").click();
  await p.waitForTimeout(800);
  await p.reload();
  check((await p.locator(".player-list button.star.on").count()) === 2, "two friends starred");
  await row("cyn").locator("button.star").click();
  await p.waitForTimeout(800);
  await p.reload();
  check((await p.locator(".player-list button.star.on").count()) === 1, "unstarred");
  check(await p.locator('button:text-matches("^Start game")').isDisabled(), "can't start with no opponents");
  for (const u of ["ben", "cyn", "dee"]) await row(u).locator('input[type="checkbox"]').check();
  check(await row("zed").locator('input[type="checkbox"]').isDisabled(), "no 4th opponent");
});

await scenario("first-move rules shown in the preview", async () => {
  const id = await startGame("ann", ["ben"]);
  const first = await onTurn(id);
  await rig(id, first, "CATSDOG");
  const p = await open(first, id);
  const hint = () => p.locator(".controls .hint").first().textContent();
  await tapWord(p, "CA", 0, 0);
  check(/center/.test(await hint()), "must cover center");
  await p.getByRole("button", { name: "Recall" }).click();
  await tapWord(p, "C", 7, 7);
  check(/2 letters/.test(await hint()), "single tile not allowed");
  await p.getByRole("button", { name: "Recall" }).click();
  await tapWord(p, "C", 7, 7);
  await tapWord(p, "A", 8, 8);
  check(/single row or column/.test(await hint()), "diagonal refused");
  await p.getByRole("button", { name: "Recall" }).click();
  await tapWord(p, "C", 7, 6);
  await tapWord(p, "T", 7, 8);
  check(/connected/.test(await hint()), "gap refused");
  check(await p.locator('button:text-matches("^Play")').isDisabled(), "Play disabled for invalid placement");
  // Tap a placed tile to take it back.
  await sq(p, 7, 6).click();
  check(!((await sq(p, 7, 6).textContent()) ?? "").includes("C"), "tapping a placed tile returns it");
  await p.getByRole("button", { name: "Recall" }).click();
  check((await p.locator(".sq.draft").count()) === 0, "recall clears the board");
});

await scenario("blank tile via the letter picker, 7-tile bonus", async () => {
  const id = await startGame("ben", ["cyn"]);
  const first = await onTurn(id);
  await rig(id, first, "?AT");
  const p = await open(first, id);
  await p.locator(".rack-tile").first().click(); // the blank (first in rack)
  await sq(p, 7, 6).click();
  await p.locator(".letter-picker").getByRole("button", { name: "C", exact: true }).click();
  await tapWord(p, "AT", 7, 7);
  const label = await p.locator('button:text-matches("^Play")').textContent();
  check(label === "Play CAT · 2", "blank scores 0, short first word gets no premium: got " + label);
  await clickPlay(p);
  await waitMoves(id, 1);
  const board = (await game(id)).board;
  check(board[7][6].letter === "C" && board[7][6].blank === true, "blank stored as C");
  // Bonus game
  const id2 = await startGame("ben", ["dee"]);
  const f2 = await onTurn(id2);
  await rig(id2, f2, "RETAINS");
  const p2 = await open(f2, id2);
  await tapWord(p2, "RETAINS", 7, 4);
  const l2 = await p2.locator('button:text-matches("^Play")').textContent();
  check(l2 === "Play RETAINS · 68", "7-tile bonus: got " + l2);
  await clickPlay(p2);
  await waitMoves(id2, 1);
  const mv = (await q(`select used_all_tiles, score from moves where game_id = $1`, [id2]))[0];
  check(mv.used_all_tiles && mv.score === 68, "move records the bonus");
});

await scenario("exchange: allowed with 7+ in bag, disabled below", async () => {
  const id = await startGame("cyn", ["dee"]);
  const first = await onTurn(id);
  await rig(id, first, "QQQZZXJ");
  // The real bag may still hold a Q, which could be drawn back and fail the Q count below (flaky); swap any Q in the bag for an E.
  await q(
    `update games set bag = (select coalesce(jsonb_agg(case when e->>'letter' = 'Q' then jsonb_set(e, '{letter}', '"E"') else e end), '[]'::jsonb) from jsonb_array_elements(bag) e) where id = $1`,
    [id],
  );
  let p = await open(first, id);
  await p.getByRole("button", { name: "Exchange" }).click();
  await p.locator(".rack-tile").nth(0).click();
  await p.locator(".rack-tile").nth(1).click();
  await p.locator(".rack-tile").nth(1).click(); // toggle off again
  await p.getByRole("button", { name: "Exchange 1" }).click();
  await waitMoves(id, 1);
  const pl = (await players(id)).find((x) => x.username === first);
  check(pl.rack.length === 7, "rack still 7");
  check(pl.rack.filter((t) => t.letter === "Q").length <= 2, "one Q went back");
  check((await game(id)).bag.length === 100 - 14, "bag size unchanged by exchange");
  const second = await onTurn(id);
  await setBag(id, 6);
  p = await open(second, id);
  check(await p.getByRole("button", { name: "Exchange" }).isDisabled(), "Exchange disabled with 6 in bag");
});

await scenario("six scoreless turns end the game; equal racks tie", async () => {
  const id = await startGame("dee", ["zed"]);
  const [a, b] = await seatsOf(id);
  await rig(id, a, "QZ");
  await rig(id, b, "ZQ");
  await setBag(id, 0);
  for (let i = 0; i < 6; i++) {
    const who = await onTurn(id);
    const p = await open(who, id);
    await p.getByRole("button", { name: "Pass" }).click();
    await waitMoves(id, i + 1 + (i === 5 ? 2 : 0));
  }
  const g = await game(id);
  check(g.status === "finished", "game finished");
  const ps = await players(id);
  check(ps.every((x) => x.score === -20), "each loses their rack value");
  check(ps.every((x) => x.placing === 1), "tie: both placed first");
  const p = pages.dee;
  await p.goto(BASE + "/");
  await p.getByText("Finished games").click();
  check((await p.locator(".game-link", { hasText: "Tied" }).count()) >= 1, "home shows Tied");
  await open("dee", id);
  check(/tie between/.test(await p.locator("h2", { hasText: "Game over" }).textContent()), "game page shows tie");
});

await scenario("going out: opponent must challenge or accept; accept ends the game", async () => {
  const id = await startGame("ann", ["cyn"]);
  const first = await openingCat(id);
  const second = (await seatsOf(id)).find((u) => u !== first);
  await setBag(id, 0);
  await rig(id, second, "S");
  await rig(id, first, "QZ");
  let p = await open(second, id);
  await tapWord(p, "S", 7, 9);
  await clickPlay(p);
  await waitMoves(id, 2);
  const g = await game(id);
  check(g.status === "active" && g.pending_play?.final === true, "waiting on final play");
  p = await open(first, id);
  check(/went out/.test(await p.locator(".turn-line").textContent()), "first sees 'went out'");
  check((await p.getByRole("button", { name: "Pass" }).count()) === 0, "no Pass while waiting");
  await p.getByRole("button", { name: "Accept" }).click();
  await waitMoves(id, 4);
  const ps = await players(id);
  const out = ps.find((x) => x.username === second);
  const other = ps.find((x) => x.username === first);
  check((await game(id)).status === "finished", "finished");
  check(out.score === 6 + 20 && other.score === 5 - 20, `scores adjusted: ${out.score}, ${other.score}`);
});

await scenario("going out with a bogus word: challenge keeps it on the board, challenger gets the points, game ends", async () => {
  const id = await startGame("ben", ["dee"]);
  const first = await openingCat(id);
  const second = (await seatsOf(id)).find((u) => u !== first);
  await setBag(id, 0);
  await rig(id, second, "Z");
  let p = await open(second, id);
  await tapWord(p, "Z", 7, 9);
  await clickPlay(p);
  await waitMoves(id, 2);
  p = await open(first, id);
  await p.getByRole("button", { name: "Challenge" }).click();
  check(/Challenge successful: CATZ/.test(await errorText(p)), "challenge succeeds");
  await waitMoves(id, 3);
  check((await game(id)).status === "finished", "game over: the invalid final play still went out");
  const ps = await players(id);
  check(ps.find((x) => x.username === second).rack.length === 0, "Z stays played");
  check(ps.find((x) => x.username === first).score > ps.find((x) => x.username === second).score, "challenger got the points");
});

await scenario("going out with a valid word: failed challenge ends the game", async () => {
  const id = await startGame("cyn", ["zed"]);
  const first = await openingCat(id);
  const second = (await seatsOf(id)).find((u) => u !== first);
  await setBag(id, 0);
  await rig(id, second, "S");
  let p = await open(second, id);
  await tapWord(p, "S", 7, 9);
  await clickPlay(p);
  await waitMoves(id, 2);
  p = await open(first, id);
  await p.getByRole("button", { name: "Challenge" }).click();
  await waitMoves(id, 3);
  check((await game(id)).status === "finished", "game over after failed challenge on final play");
});

await scenario("3 players: a wrong challenger who isn't next loses their next turn", async () => {
  const id = await startGame("ann", ["ben", "dee"]);
  const [s0, s1, s2] = await seatsOf(id);
  await rig(id, s0, "CATQQQQ");
  let p = await open(s0, id);
  await tapWord(p, "CAT", 7, 6);
  await clickPlay(p);
  await waitMoves(id, 1);
  p = await open(s2, id);
  check((await p.getByRole("button", { name: "Challenge" }).count()) === 1, "third player can challenge");
  await p.getByRole("button", { name: "Challenge" }).click();
  check(/Challenge failed/.test(await errorText(p)), "challenge fails");
  await p.reload();
  check(/skips next turn/.test(await p.locator(".scoreboard").textContent()), "scoreboard shows the skip");
  check((await onTurn(id)) === s1, "turn still with seat 1");
  p = await open(s1, id);
  await p.getByRole("button", { name: "Pass" }).click();
  await waitMoves(id, 4); // challenge_lost, pass, skipped
  check((await onTurn(id)) === s0, "seat 2 skipped; back to seat 0");
});

await scenario("4 players: resignations until one is left", async () => {
  const id = await startGame("zed", ["ann", "ben", "cyn"]);
  const seats = await seatsOf(id);
  check(seats.length === 4, "4 players seated");
  // Someone not on turn resigns: game goes on.
  const notTurn = seats.find((u, i) => i !== 0);
  let p = await open(notTurn, id);
  await openLog(p);
  await p.getByRole("button", { name: "Resign" }).click();
  await waitMoves(id, 1);
  check((await game(id)).status === "active", "continues after 1 resignation");
  check((await game(id)).bag.length === 100 - 21, "resigned player's tiles back in the bag");
  // Player on turn resigns: turn moves on.
  const t = await onTurn(id);
  p = await open(t, id);
  await openLog(p);
  await p.getByRole("button", { name: "Resign" }).click();
  await waitMoves(id, 2);
  check((await onTurn(id)) !== t, "turn moved past resigner");
  const t2 = await onTurn(id);
  p = await open(t2, id);
  await openLog(p);
  await p.getByRole("button", { name: "Resign" }).click();
  await waitMoves(id, 3);
  const g = await game(id);
  check(g.status === "finished", "finished with one player left");
  const winner = (await players(id)).find((x) => x.placing === 1);
  check(winner.status === "active", "last player standing wins");
});

await scenario("resign needs confirmation; cancelling does nothing", async () => {
  const id = await startGame("dee", ["ann"]);
  const p = await open("dee", id);
  p.dismissNextDialog = true;
  await openLog(p);
  await p.getByRole("button", { name: "Resign" }).click();
  await p.waitForTimeout(800);
  check((await moveCount(id)) === 0, "no move after cancel");
});

await scenario("14-day timeout when the game is opened", async () => {
  const id = await startGame("ann", ["dee"]);
  const t = await onTurn(id);
  const other = (await seatsOf(id)).find((u) => u !== t);
  await q(`update games set last_move_at = now() - interval '15 days' where id = $1`, [id]);
  const p = await open(other, id);
  check(/Game over/.test(await p.locator("h2").first().textContent()), "game over shown");
  const ps = await players(id);
  check(ps.find((x) => x.username === t).status === "timed_out", "staller timed out");
  check(ps.find((x) => x.username === other).placing === 1, "other player wins");
  // 13 days: nothing happens
  const id2 = await startGame("ann", ["ben"]);
  await q(`update games set last_move_at = now() - interval '13 days' where id = $1`, [id2]);
  await open("ben", id2);
  check((await game(id2)).status === "active", "13 days is fine");
});

await scenario("dictionary changes (O3 data): added word survives challenge, removed word fails", async () => {
  const anthonyId = (await q(`select id from users where username='anthony'`))[0].id;
  await q(`insert into dictionary_overrides (word, action, proposed_by, approved_at) values ('TQZ','add',$1, now()), ('CAT','remove',$1, now())`, [
    anthonyId,
  ]);
  const id = await startGame("zed", ["dee"]);
  const first = await openingCat(id); // CAT is now "removed"
  const second = (await seatsOf(id)).find((u) => u !== first);
  let p = await open(second, id);
  await p.getByRole("button", { name: "Challenge" }).click();
  check(/Challenge successful: CAT/.test(await errorText(p)), "removed word fails challenge");
  // second plays QZ under... need tiles on board: second plays "AT" then first adds QZ under T? Simpler: second plays TQZ through center.
  // CAT stays on the board after the won challenge; second builds TQZ down from its T.
  await rig(id, second, "QZAAAAA");
  p = await open(second, id);
  await tapWord(p, "QZ", 8, 8, false);
  await clickPlay(p);
  await waitMoves(id, 3);
  p = await open(first, id);
  await p.getByRole("button", { name: "Challenge" }).click();
  check(/Challenge failed/.test(await errorText(p)), "added word survives");
  await p.reload();
  await openLog(p);
  check((await p.locator(".move-log button.word.good", { hasText: /^TQZ$/ }).count()) === 1, "TQZ shown green");
  await p.locator(".move-log button.word.good", { hasText: /^TQZ$/ }).click();
  await p.locator(".definition .hint", { hasText: "No definition found" }).waitFor({ timeout: 15000 });
  await q(`delete from dictionary_overrides`);
});

await scenario("word colors: hidden while challengeable, then green/red", async () => {
  const id = await startGame("ben", ["ann"]);
  const first = await openingCat(id);
  const second = (await seatsOf(id)).find((u) => u !== first);
  await rig(id, second, "S");
  let p = await open(second, id);
  await openLog(p);
  check((await p.locator(".move-log .word").count()) === 1, "word listed");
  check((await p.locator(".move-log .word.good, .move-log .word.bad").count()) === 0, "not colored yet");
  await p.getByRole("button", { name: "Close moves" }).click();
  await tapWord(p, "S", 7, 9);
  await clickPlay(p); // CATS? No: CAT + S = CATS valid. Window for CAT closes.
  await waitMoves(id, 2);
  p = await open(first, id);
  await openLog(p);
  check((await p.locator(".move-log button.word.good", { hasText: /^CAT$/ }).count()) === 1, "CAT green after window");
  check((await p.locator(".move-log .word.good", { hasText: /^CATS$/ }).count()) === 0, "CATS still challengeable");
  // Unchallenged bogus word becomes red.
  await rig(id, first, "ZQQQQQQ");
  await p.reload();
  await tapWord(p, "Z", 8, 9);
  await clickPlay(p);
  await waitMoves(id, 3);
  p = await open(second, id);
  await p.getByRole("button", { name: "Pass" }).click();
  await waitMoves(id, 4);
  p = await open(first, id);
  await openLog(p);
  check((await p.locator(".move-log .word.bad", { hasText: /^SZ$/ }).count()) === 1, "unchallenged SZ red");
});

await scenario("non-players and bad URLs", async () => {
  const id = await startGame("ann", ["ben"]);
  const p = pages.zed;
  const r = await p.goto(`${BASE}/game/${id}`);
  const status = r.status();
  const rackShown = await p.locator(".rack-tile").count();
  note(`A non-player opening someone else's game gets HTTP ${status}; rack tiles shown: ${rackShown}; challenge button: ${await p.getByRole("button", { name: "Challenge" }).count()}`);
  check(rackShown === 0, "no rack for outsiders");
  const r2 = await p.goto(`${BASE}/game/not-a-uuid`);
  check(r2.status() === 404, "bad id 404");
  const r3 = await p.goto(`${BASE}/game/00000000-0000-0000-0000-000000000000`);
  check(r3.status() === 404, "unknown game 404");
});

await scenario("home page: your-turn games first, live update, rematch from 3-player game", async () => {
  const p = pages.dee;
  await p.goto(BASE + "/");
  const links = await p.locator(".game-link").evaluateAll((els) => els.map((e) => e.className.includes("my-turn")));
  const firstNotMine = links.indexOf(false);
  check(firstNotMine === -1 || links.slice(firstNotMine).every((x) => !x), "my-turn games first");
  const before = await p.locator(".game-link").count();
  await startGame("ann", ["dee", "cyn"]);
  await p.bringToFront();
  const seen = [];
  p.on("request", (r) => r.url().includes("/api/home/version") && seen.push(`poll@${new Date().toISOString().slice(17, 23)}`));
  p.on("response", async (r) => r.url().includes("/api/home/version") && seen.push(`resp ${r.status()} ${await r.text().catch(() => "")}`));
  p.on("console", (m) => seen.push(`console ${m.type()}: ${m.text()}`));
  try {
    await p.locator(".game-link").nth(before).waitFor({ state: "attached", timeout: 20000 });
  } finally {
    note(`home wait: before=${before} now=${await p.locator(".game-link").count()} url=${p.url()} events=${JSON.stringify(seen)}`);
  }
  // Rematch a finished 4-player game keeps everyone.
  const fin = (await q(`select g.id from games g where status='finished' and (select count(*) from game_players gp where gp.game_id=g.id)=4 limit 1`))[0];
  const z = await open("zed", fin.id);
  await z.getByRole("button", { name: "Rematch" }).click();
  await z.waitForURL((u) => !u.href.includes(fin.id));
  const newId = z.url().split("/game/")[1];
  check((await seatsOf(newId)).length === 4, "rematch keeps all 4 players");
});

await scenario("small screens: no sideways scrolling at 320px", async () => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await p.goto(BASE + "/login");
  await p.fill('input[name="username"]', "ann");
  await p.fill('input[name="password"]', "secret123");
  await p.click('button[type="submit"]');
  await p.waitForURL(BASE + "/");
  const overflowHome = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const id = (await q(`select gp.game_id from game_players gp join users u on u.id=gp.user_id join games g on g.id=gp.game_id where u.username='ann' and g.status='active' and (select count(*) from game_players x where x.game_id=g.id)=3 limit 1`))[0].game_id;
  await p.goto(`${BASE}/game/${id}`);
  const overflowGame = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await p.screenshot({ path: `${SHOTS}/320-game.png`, fullPage: true });
  check(overflowHome <= 0 && overflowGame <= 0, `overflow home ${overflowHome}px, game ${overflowGame}px`);
  await ctx.close();
});

// ======================================================================= report
console.log("\n" + results.filter((r) => r.ok).length + "/" + results.length + " scenarios passed");
for (const r of results.filter((r) => !r.ok)) console.log("FAILED:", r.name, "—", r.err);
for (const n of notes) console.log("NOTE:", n);
await browser.close();
await db.end();
if (results.some((r) => !r.ok)) process.exitCode = 1;
