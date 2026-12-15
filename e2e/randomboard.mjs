// Random board option: chosen in the new-game form, shown on the board, kept on rematch; first-word hint.
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { openLog, pickAndStart } from "./pick.mjs";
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
await (await user("rb_bob")).context().close();
const p = await user("rb_amy");
const premiums = () => p.locator(".sq").evaluateAll((els) => els.map((e) => (e.className.match(/\b(TW|DW|TL|DL)\b/i) || [""])[0]).join(","));

// Standard game first, for comparison.
await pickAndStart(p, ["rb_bob"]);
await p.waitForURL(/\/game\//);
const standard = await premiums();
check(!(await p.locator(".turn-line").textContent()).includes("random"), "standard game isn't labelled random");

// Random game.
await p.goto(BASE + "/new");
await p.check('input[name="board"][value="random"]');
await pickAndStart(p, ["rb_bob"]);
await p.waitForURL((u) => u.pathname.startsWith("/game/"));
await p.waitForFunction(() => document.querySelector(".turn-line")?.textContent?.includes("random board"));
const id = p.url().split("/game/")[1];
const random = await premiums();
check(random !== standard && random.length > 0, "random game shows a different layout");
const [g] = await q("select layout from games where id=$1", [id]);
const counts = {};
for (const row of g.layout) for (const s of row) if (s) counts[s] = (counts[s] ?? 0) + 1;
check(JSON.stringify(counts) === JSON.stringify({ TW: 8, DW: 17, TL: 12, DL: 24 }) || Object.entries({ TW: 8, DW: 17, TL: 12, DL: 24 }).every(([k, v]) => counts[k] === v), `stored layout has the right counts ${JSON.stringify(counts)}`);
check(g.layout[7][7] === "DW", "center is DW");

// First-word hint, as whoever is on turn.
const [turn] = await q("select u.username from games g join game_players gp on gp.game_id=g.id and gp.seat=g.turn_seat join users u on u.id=gp.user_id where g.id=$1", [id]);
let me = p;
if (turn.username !== "rb_amy") {
  // let amy be on turn by passing as bob is complicated; just rig the turn seat to amy's.
  await q("update games set turn_seat=(select seat from game_players gp join users u on u.id=gp.user_id where gp.game_id=$1 and u.username='rb_amy') where id=$1", [id]);
}
await q("update game_players set rack=$1::jsonb where game_id=$2 and user_id=(select id from users where username='rb_amy')", [JSON.stringify([..."CATSQQQ"].map((l) => ({ letter: l, blank: false }))), id]);
await me.reload();
const sq = (r, c) => me.getByRole("button", { name: `row ${r + 1} column ${c + 1}`, exact: true });
for (const [l, c] of [["C", 6], ["A", 7], ["T", 8]]) {
  await me.locator(".rack-tile", { hasText: new RegExp(`^${l}`) }).first().click();
  await sq(7, c).click();
}
check((await me.locator(".hint", { hasText: "4+ letters" }).count()) === 1, "first-word hint shown for a 3-letter word");
check((await me.locator('button:text-matches("^Play")').textContent()) === "Play CAT · 5", "3-letter first word scores face value");
await me.locator(".rack-tile", { hasText: /^S/ }).first().click();
await sq(7, 9).click();
check((await me.locator(".hint", { hasText: "4+ letters" }).count()) === 0, "hint gone for a 4-letter word");
await me.screenshot({ path: `${SHOTS}/random.png` });

// Rematch keeps the random board (with a new layout).
me.on("dialog", (d) => d.accept());
await openLog(me);
await me.getByRole("button", { name: "Resign" }).click();
await me.getByRole("button", { name: "Rematch" }).waitFor();
await me.getByRole("button", { name: "Rematch" }).click();
await me.waitForURL((u) => u.pathname.startsWith("/game/") && !u.pathname.endsWith(id));
const id2 = me.url().split("/game/")[1];
const [g2] = await q("select layout from games where id=$1", [id2]);
check(g2.layout && JSON.stringify(g2.layout) !== JSON.stringify(g.layout), "rematch gets a fresh random board");
console.log("ALL RANDOM-BOARD CHECKS PASSED");
await b.close();
await db.end();
