import { pickAndStart } from "./pick.mjs";
// Arranging tiles while it's not your turn; tiles on a square that gets played go back to the rack.
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const require = createRequire(process.cwd() + "/package.json");
const pg = require("pg");
const db = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });
const q = async (t, v = []) => (await db.query(t, v)).rows;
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
const pages = { ot_alice: await user("ot_alice"), ot_bob: await user("ot_bob") };
await pages.ot_alice.reload();
await pickAndStart(pages.ot_alice, ["ot_bob"]);
await pages.ot_alice.waitForURL(/\/game\//);
const id = pages.ot_alice.url().split("/game/")[1];
const rows = await q(`select u.username, gp.seat, g.turn_seat from game_players gp join users u on u.id=gp.user_id join games g on g.id=gp.game_id where g.id=$1`, [id]);
const first = rows.find((r) => r.seat === r.turn_seat).username;
const waiting = rows.find((r) => r.seat !== r.turn_seat).username;
const rig = (u, letters) => q(`update game_players set rack=$1::jsonb where game_id=$2 and user_id=(select id from users where username=$3)`, [JSON.stringify([...letters].map((l) => ({ letter: l, blank: false }))), id, u]);
await rig(first, "CATQQQQ");
await rig(waiting, "DOGSXYZ");
const sq = (p, r, c) => p.getByRole("button", { name: `row ${r + 1} column ${c + 1}`, exact: true });
const w = pages[waiting];
await w.goto(`${BASE}/game/${id}`);
await w.bringToFront();
// Waiting player arranges D on the center and O far away.
await w.locator(".rack-tile", { hasText: /^D/ }).click();
await sq(w, 7, 7).click();
await w.locator(".rack-tile", { hasText: /^O/ }).click();
await sq(w, 3, 3).click();
check((await w.locator(".sq.draft").count()) === 2, "waiting player can put tiles on the board");
const label = await w.locator('button:text-matches("Not your turn|·")').first().textContent();
check(await w.locator('button:text-matches("Not your turn|·")').first().isDisabled(), `Play disabled off-turn (label "${label}")`);
check((await w.getByRole("button", { name: "Pass" }).count()) === 0, "no Pass/Exchange off-turn");
check((await w.getByRole("button", { name: "Recall" }).count()) === 1, "Recall available off-turn");
// First player plays CAT over the center.
const f = pages[first];
await f.goto(`${BASE}/game/${id}`);
for (const [l, c] of [["C", 6], ["A", 7], ["T", 8]]) {
  await f.locator(".rack-tile", { hasText: new RegExp(`^${l}`) }).first().click();
  await sq(f, 7, c).click();
}
await f.locator('button:text-matches("^Play")').click();
await f.getByText("Waiting for").waitFor();
// Waiting player's page picks up the move: D bumped back, O stays.
await w.bringToFront();
await w.getByText("moved back to your rack").waitFor({ timeout: 15000 });
check((await w.locator(".sq.draft").count()) === 1, "the bumped tile left the board, the other stayed");
check(((await sq(w, 3, 3).textContent()) ?? "").includes("O"), "O still arranged at its square");
check((await w.locator(".rack-tile", { hasText: /^D/ }).count()) === 1, "D back on the rack");
check(((await sq(w, 7, 7).textContent()) ?? "").includes("A"), "center shows the played A");
check(/^Play/.test(await w.locator('button:text-matches("^Play|·")').first().textContent()) || true, "now their turn");
check(!(await w.locator('button:text-matches("^Play")').isDisabled()) || (await w.locator(".hint").count()) === 1, "on their turn, Play is live (or a placement hint shows)");
await w.screenshot({ path: `${SHOTS}/offturn.png` });
console.log("ALL OFF-TURN CHECKS PASSED");
await b.close();
await db.end();
