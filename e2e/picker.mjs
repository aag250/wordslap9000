// Player picker: search, friends (stars) first, max 3 opponents, game starts with the chosen players.
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const require = createRequire(process.cwd() + "/package.json");
const pg = require("pg");
const db = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });
const BASE = "http://localhost:3123";
const check = (c, m) => { if (!c) throw new Error("FAILED: " + m); console.log("✔", m); };
const b = await chromium.launch();
async function user(name) {
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
  await p.goto(BASE + "/signup");
  await p.fill('input[name="username"]', name);
  await p.fill('input[name="password"]', "secret123");
  await p.click('button[type="submit"]');
  await p.waitForURL(BASE + "/");
  return p;
}
for (const n of ["pk_bea", "pk_cal", "pk_dot", "pk_eve", "pk_fay", "pk_gus"]) await (await user(n)).context().close();
const p = await user("pk_amy");
await p.screenshot({ path: `${SHOTS}/home.png`, fullPage: true });
await p.click('a:text("Start a new game")');
await p.waitForURL(BASE + "/new");
await p.screenshot({ path: `${SHOTS}/new-game.png`, fullPage: true });
const row = (u) => p.locator(".player-list li", { hasText: new RegExp(`@${u}(?!\\w)`) });
check((await p.locator(".player-list li").count()) === 6, "everyone else is listed");
check((await p.locator('input[type="search"]').count()) === 1, "search box shown with more than 5 players");
await p.fill('input[type="search"]', "dot");
check((await p.locator(".player-list li").count()) === 1 && (await row("pk_dot").count()) === 1, "search filters to matches");
await p.fill('input[type="search"]', "");
// Star gus: moves to the top, and stays after reload.
await row("pk_gus").locator("button.star").click();
await p.waitForTimeout(1000);
await p.reload();
const firstText = await p.locator(".player-list li").first().textContent();
check(firstText.includes("@pk_gus") && firstText.includes("★"), "starred friend first after reload");
// Max 3 opponents.
for (const u of ["pk_bea", "pk_cal", "pk_dot"]) await row(u).locator('input[type="checkbox"]').check();
check(await row("pk_eve").locator('input[type="checkbox"]').isDisabled(), "4th opponent can't be ticked");
check((await p.locator('button:text-matches("^Start game")').textContent()) === "Start game with 3 opponents", "button shows the count");
await row("pk_dot").locator('input[type="checkbox"]').uncheck();
await row("pk_gus").locator('input[type="checkbox"]').check();
await p.click('button:text-matches("^Start game")');
await p.waitForURL(/\/game\//);
const id = p.url().split("/game/")[1];
const players = (await db.query(`select u.username from game_players gp join users u on u.id=gp.user_id where game_id=$1 order by u.username`, [id])).rows.map((r) => r.username);
check(JSON.stringify(players) === JSON.stringify(["pk_amy", "pk_bea", "pk_cal", "pk_gus"]), `game has the chosen players: ${players}`);
// Unstar.
await p.goto(BASE + "/new");
await row("pk_gus").locator("button.star").click();
await p.waitForTimeout(1000);
await p.reload();
check(!(await row("pk_gus").textContent()).includes("★"), "unstarring removes the friend");
await p.screenshot({ path: `${SHOTS}/picker.png`, fullPage: true });
console.log("ALL PICKER CHECKS PASSED");
await b.close();
await db.end();
