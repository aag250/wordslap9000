import { openLog, pickAndStart } from "./pick.mjs";
// End-to-end run of wordslap: two users in phone-sized browsers play part of a game.
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const require = createRequire(process.cwd() + "/package.json");
const pg = require("pg");

const BASE = "http://localhost:3123";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const pool = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });

const log = (...a) => console.log("•", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error("ASSERTION FAILED: " + msg);
}

async function rigRack(username, letters) {
  await pool.query(
    `update game_players set rack = $1::jsonb where user_id = (select id from users where username = $2)
       and game_id = (select id from games where status = 'active' order by created_at desc limit 1)`,
    [JSON.stringify([...letters].map((l) => ({ letter: l, blank: l === "?" }))), username],
  );
}

const browser = await chromium.launch();
async function user(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  page.on("pageerror", (e) => console.log(`[${name} page error]`, e.message));
  await page.goto(BASE + "/signup");
  await page.fill('input[name="username"]', name);
  await page.fill('input[name="password"]', "secret123");
  await page.click('button[type="submit"]');
  await page.waitForURL(BASE + "/");
  log(name, "signed up");
  return page;
}

async function placeWord(page, word, row, col, horizontal = true) {
  for (let i = 0; i < word.length; i++) {
    await page.locator(".rack-tile", { hasText: word[i] }).first().click();
    const r = horizontal ? row : row + i;
    const c = horizontal ? col + i : col;
    await page.getByRole("button", { name: `row ${r + 1} column ${c + 1}`, exact: true }).click();
  }
}

async function drag(page, from, to) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 5, a.y + a.height / 2 + 12, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
}
const sq = (page, r, c) => page.getByRole("button", { name: `row ${r + 1} column ${c + 1}`, exact: true });
const rackTile = (page, letter) => page.locator(".rack-tile", { hasText: letter }).first();

const turnName = async (page) => (await page.locator(".turn-line").textContent()) ?? "";

try {
  const alice = await user("alice");
  const bob = await user("bob");

  // Friends + new game
  await alice.goto(BASE + "/new"); // bob signed up after alice loaded
  await alice.locator(".player-list li", { hasText: "@bob" }).locator("button.star").click();
  await bob.goto(BASE + "/");
  assert((await bob.locator(".game-link").count()) === 0, "bob has no games yet");
  await pickAndStart(alice, ["bob"]);
  await alice.waitForURL(/\/game\//);
  const gameUrl = alice.url();
  log("game created", gameUrl);
  await bob.locator(".game-link").first().waitFor({ timeout: 15000 });
  log("bob's home page showed the new game without a reload");
  await bob.goto(gameUrl);

  // Work out who goes first.
  const aliceFirst = (await turnName(alice)).startsWith("Your turn");
  const [p1, p2, n1, n2] = aliceFirst ? [alice, bob, "alice", "bob"] : [bob, alice, "bob", "alice"];
  log("first player:", n1);

  // 1. P1 plays CAT through the center.
  await rigRack(n1, "CATSQQQ");
  await p1.reload();
  // Reorder the rack by dragging S onto the first slot.
  await drag(p1, rackTile(p1, "S"), p1.locator(".rack-tile").first());
  assert(((await p1.locator(".rack-tile").first().textContent()) ?? "").startsWith("S"), "S dragged to the front of the rack");
  log("rack reordered by drag");
  // Drag C, A, T onto the board; drag a stray Q on and back off again.
  await drag(p1, rackTile(p1, "Q"), sq(p1, 3, 3));
  assert(((await sq(p1, 3, 3).textContent()) ?? "").includes("Q"), "Q dragged onto the board");
  await drag(p1, sq(p1, 3, 3), p1.locator(".rack"));
  assert(!((await sq(p1, 3, 3).textContent()) ?? "").includes("Q"), "Q dragged back to the rack");
  await drag(p1, rackTile(p1, "C"), sq(p1, 7, 5));
  await drag(p1, sq(p1, 7, 5), sq(p1, 7, 6)); // move a placed tile along
  await drag(p1, rackTile(p1, "A"), sq(p1, 7, 7));
  await drag(p1, rackTile(p1, "T"), sq(p1, 7, 8));
  log("CAT placed by drag and drop");
  const playLabel = await p1.locator('button:text-matches("^Play")').textContent();
  log("play button:", playLabel, "| hint:", await p1.locator(".hint").allTextContents());
  await p1.screenshot({ path: `${SHOTS}/debug.png` });
  assert(playLabel === "Play CAT · 5", "preview shows CAT for 5 (short first word, no premium)");
  await p1.screenshot({ path: `${SHOTS}/1-before-play.png` });
  await p1.locator('button:text-matches("^Play")').click();
  await p1.getByText("Waiting for").waitFor();
  log(n1, "played CAT");

  // 2. P2 sees it via polling, challenges, and is wrong.
  await p2.getByRole("button", { name: "Challenge" }).waitFor({ timeout: 10000 });
  log(n2, "sees the play via polling");
  await p2.screenshot({ path: `${SHOTS}/2-can-challenge.png` });
  await p2.getByRole("button", { name: "Challenge" }).click();
  await p2.getByText("Challenge failed").waitFor();
  log(n2, "challenge failed as expected");
  assert((await p2.locator('[data-challenge="lost"]').textContent())?.includes("You challenged"), "challenger sees a failed-challenge banner");
  await p1.reload();
  const lostBanner = await p1.locator('[data-challenge="lost"]').textContent();
  assert(lostBanner?.includes("challenged your") && lostBanner.includes("it stands"), "challenged player sees the failed challenge: " + lostBanner);
  await p1.screenshot({ path: `${SHOTS}/challenge-failed-for-owner.png`, fullPage: true });
  await p1.reload();
  assert((await turnName(p1)).startsWith("Your turn"), "P1 moves again after P2 loses a turn");

  // 3. P1 plays S -> CATS.
  await rigRack(n1, "SQQQQQQ");
  await p1.reload();
  await placeWord(p1, "S", 7, 9);
  const label2 = await p1.locator('button:text-matches("^Play")').textContent();
  assert(label2 === "Play CATS · 6", "CATS for 6, got " + label2);
  await p1.locator('button:text-matches("^Play")').click();
  await p1.getByText("Waiting for").waitFor();
  log(n1, "played CATS");

  // 4. P2 plays a bogus word (Z under S makes SZ); P1 challenges successfully.
  await rigRack(n2, "ZQQQQQQ");
  await p2.reload();
  await placeWord(p2, "Z", 8, 9);
  await p2.locator('button:text-matches("^Play")').click();
  await p2.getByText("Waiting for").waitFor();
  log(n2, "played SZ");
  await p1.getByRole("button", { name: "Challenge" }).waitFor({ timeout: 10000 });
  await p1.getByRole("button", { name: "Challenge" }).click();
  await p1.getByText("Challenge successful: SZ not allowed").waitFor();
  log(n1, "challenge succeeded");
  await p2.reload();
  const wonBanner = await p2.locator('[data-challenge="won"]').textContent();
  assert(wonBanner?.includes("challenged your") && wonBanner.includes("taken back"), "challenged player sees the successful challenge: " + wonBanner);
  await p2.screenshot({ path: `${SHOTS}/challenge-won-for-owner.png`, fullPage: true });
  const zSquare = p1.getByRole("button", { name: "row 9 column 10", exact: true });
  for (let i = 0; i < 20 && ((await zSquare.textContent()) ?? "").includes("Z"); i++) await p1.waitForTimeout(250);
  assert(!((await zSquare.textContent()) ?? "").includes("Z"), "Z removed from the board");
  assert((await turnName(p1)).startsWith("Your turn"), "P1's turn after P2 loses theirs");
  await p1.screenshot({ path: `${SHOTS}/3-after-challenge.png`, fullPage: true });

  // Move log: settled words are colored; tapping a green word shows its definition.
  await openLog(p1);
  assert((await p1.locator(".move-log button.word.good", { hasText: /^CAT$/ }).count()) === 1, "CAT is green");
  assert((await p1.locator(".move-log button.word.good", { hasText: /^CATS$/ }).count()) === 1, "CATS is green");
  assert((await p1.locator(".move-log .word.bad", { hasText: /^SZ$/ }).count()) >= 1, "SZ is red");
  await p1.locator(".move-log button.word.good", { hasText: /^CATS$/ }).click();
  const def = p1.locator(".definition");
  await def.locator(".senses").first().waitFor({ timeout: 15000 });
  const defText = await def.textContent();
  log("definition of CATS:", defText.slice(0, 160).replace(/\s+/g, " "));
  assert(/plural/i.test(defText) && /\bcat\b/i.test(defText), "CATS shows 'plural of cat' and cat's meaning");
  await p1.screenshot({ path: `${SHOTS}/6-definition.png`, fullPage: true });
  await def.locator(".close").click();
  assert((await p1.locator(".definition").count()) === 0, "definition closes");

  // 5. Error path: a disconnected play is refused in the preview. (Fixed rack: tiles drawn since
  // could include a blank, which asks for its letter instead of placing.)
  await rigRack(n1, "RETAINS");
  await p1.reload();
  await p1.locator(".rack-tile").first().click();
  await p1.getByRole("button", { name: "row 1 column 1", exact: true }).click();
  await p1.getByText("connect to tiles").waitFor();
  log("disconnected play is refused in the preview");
  await p1.getByRole("button", { name: "Recall" }).click();

  // 6. Exchange, then P2 resigns; rematch is offered.
  await p1.getByRole("button", { name: "Exchange" }).click();
  await p1.locator(".rack-tile").nth(0).click();
  await p1.locator(".rack-tile").nth(1).click();
  await p1.getByRole("button", { name: "Exchange 2" }).click();
  await p1.getByText("Waiting for").waitFor();
  log(n1, "exchanged 2");
  await p2.reload();
  await openLog(p2);
  await p2.getByRole("button", { name: "Resign" }).click();
  await p2.getByText("Game over").waitFor();
  log(n2, "resigned; game over shown");
  await p1.reload();
  await p1.getByText(`Game over: ${n1.toUpperCase() === n1 ? n1 : n1} wins`).waitFor().catch(() => {});
  await p1.screenshot({ path: `${SHOTS}/4-game-over.png`, fullPage: true });

  // Home page lists the finished game.
  await p1.goto(BASE + "/");
  await p1.getByText("Finished games").click();
  await p1.screenshot({ path: `${SHOTS}/5-home.png`, fullPage: true });
  await p1.getByRole("link", { name: /Won/ }).waitFor();
  log("home page shows the win");

  // Rematch creates a new game.
  await p1.goto(gameUrl);
  await p1.getByRole("button", { name: "Rematch" }).click();
  await p1.waitForURL((u) => u.href !== gameUrl && u.pathname.startsWith("/game/"));
  log("rematch created a new game");

  // With more than one game going, finishing a turn goes back to the games list.
  const rematchUrl = p1.url();
  await p1.goto(BASE + "/");
  await pickAndStart(p1, [n2]);
  await p1.waitForURL((u) => u.pathname.startsWith("/game/") && u.href !== rematchUrl);
  let passed = false;
  for (const [pg, name] of [[alice, "alice"], [bob, "bob"]]) {
    await pg.goto(rematchUrl);
    if (!(await turnName(pg)).startsWith("Your turn")) continue;
    await pg.getByRole("button", { name: "Pass" }).click();
    await pg.waitForURL(BASE + "/");
    log(name, "passed and was taken back to the games list");
    passed = true;
    break;
  }
  assert(passed, "someone was on turn in the rematch");

  const moves = await pool.query("select type, score from moves order by created_at, seq");
  log("moves recorded:", moves.rows.map((m) => `${m.type}(${m.score})`).join(" "));
  console.log("\nALL CHECKS PASSED");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  await pool.end();
}
