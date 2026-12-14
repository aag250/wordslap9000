// Checks that dragging a tile with a finger (touch events, not a mouse) works.
import { chromium } from "playwright-core";
import { createRequire } from "node:module";
import { pickAndStart } from "./pick.mjs";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const BASE = "http://localhost:3123";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
for (const name of ["tc_dave", "tc_carol"]) {
  await page.goto(BASE + "/signup");
  await page.fill('input[name="username"]', name);
  await page.fill('input[name="password"]', "secret123");
  await page.click('button[type="submit"]');
  await page.waitForURL(BASE + "/");
  if (name === "tc_dave") await page.click('button:text("Log out")');
}
await pickAndStart(page, ["tc_dave"]);
await page.waitForURL(/\/game\//);
// Make it carol's turn (seating is random) so the drop onto the board is always tried.
const pg = createRequire(process.cwd() + "/package.json")("pg");
const db = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });
const gameId = page.url().split("/game/")[1];
await db.query(
  "update games set turn_seat=(select gp.seat from game_players gp join users u on u.id=gp.user_id where gp.game_id=$1 and u.username='tc_carol') where id=$1",
  [gameId],
);
await db.end();
await page.reload();
const myTurn = true;
const cdp = await ctx.newCDPSession(page);
async function touchDrag(from, to) {
  const a = await from.boundingBox(), b = await to.boundingBox();
  const pt = (box, dx = 0, dy = 0) => [{ x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(a) });
  for (let i = 1; i <= 10; i++) {
    const x = a.x + a.width / 2 + ((b.x + b.width / 2) - (a.x + a.width / 2)) * (i / 10);
    const y = a.y + a.height / 2 + ((b.y + b.height / 2) - (a.y + a.height / 2)) * (i / 10);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  }
  await page.screenshot({ path: `${SHOTS}/touch-mid.png` });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const firstText = await page.locator(".rack-tile").first().textContent();
await touchDrag(page.locator(".rack-tile").first(), page.locator(".rack-tile").nth(4));
const afterReorder = await page.locator(".rack-tile").nth(4).textContent();
console.log("reorder by touch:", firstText === afterReorder ? "OK" : `FAILED (${firstText} vs ${afterReorder})`);
if (firstText !== afterReorder) process.exitCode = 1;
if (myTurn) {
  await touchDrag(page.locator(".rack-tile").first(), page.getByRole("button", { name: "row 8 column 8", exact: true }));
  const placed = await page.locator(".sq.draft").count();
  const dropped = placed === 1 || (await page.locator(".letter-picker").count()) === 1;
  console.log("drop on board by touch:", dropped ? "OK" : "FAILED");
  if (!dropped) process.exitCode = 1;
} else console.log("(not carol's turn; skipped board drop)");
await browser.close();
