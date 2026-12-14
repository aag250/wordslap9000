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
const admin = await user("anthony");
const bob = await user("dx_bob");
const amy = await user("dx_amy");
await pickAndStart(amy, ["dx_bob"]);
await amy.waitForURL(/\/game\//);
const id = amy.url().split("/game/")[1];
await bob.goto(`${BASE}/game/${id}`);
check((await bob.getByRole("button", { name: "Moves", exact: true }).count()) === 1, "bob: no vote needed yet");

await openLog(amy);
const sheet = amy.getByRole("dialog", { name: "Moves" });
await sheet.getByLabel("Word to add or remove").fill("cat");
await sheet.getByRole("button", { name: "Propose adding" }).click();
check(/CAT is already in the dictionary/.test(await sheet.locator(".dictionary .error").textContent()), "can't add a word that's already valid");
await sheet.getByLabel("Word to add or remove").fill("qzxv");
await sheet.getByRole("button", { name: "Propose adding" }).click();
await sheet.getByText("Proposed adding QZXV.").waitFor();
await sheet.locator(".proposals li", { hasText: "waiting for dx_bob" }).waitFor({ timeout: 10000 });
check((await sheet.locator(".proposals li", { hasText: "waiting for dx_bob" }).count()) === 1, "amy sees it waiting for bob");

// Bob's game page picks it up by polling: the strip button becomes "Vote ›".
await bob.bringToFront();
await bob.getByRole("button", { name: /dictionary vote needed/ }).waitFor({ timeout: 15000 });
check(true, "bob's game screen prompts a vote without reloading");
const bobHome = await (await b.newContext()).newPage();
await bobHome.goto(BASE + "/login");
await bobHome.fill('input[name="username"]', "dx_bob");
await bobHome.fill('input[name="password"]', "secret123");
await bobHome.click('button[type="submit"]');
await bobHome.waitForURL(BASE + "/");
check((await bobHome.locator(".game-link", { hasText: "vote needed" }).count()) === 1, "bob's home list says vote needed");
await bob.getByRole("button", { name: /dictionary vote needed/ }).click();
const bsheet = bob.getByRole("dialog", { name: "Moves" });
await bsheet.locator(".proposals li.needs-vote").getByRole("button", { name: "Agree" }).click();
await bsheet.getByText("QZXV added to the dictionary").waitFor();
check((await q("select approved_at from dictionary_overrides where word='QZXV'"))[0].approved_at !== null, "agreed by both: approved");
await bobHome.reload();
check((await bobHome.locator(".game-link", { hasText: "vote needed" }).count()) === 0, "vote needed gone from home");
await bob.screenshot({ path: `${SHOTS}/dict-sheet.png` });

// Admin revokes.
await admin.goto(BASE + "/admin");
await admin.locator(".proposals li", { hasText: "QZXV" }).getByRole("button", { name: "Revoke" }).click();
await admin.locator(".proposals li", { hasText: "revoked" }).waitFor();
check((await q("select revoked_at from dictionary_overrides where word='QZXV'"))[0].revoked_at !== null, "admin revoked it");
await amy.reload();
await openLog(amy);
check((await amy.getByText("QZXV added, then undone by the admin").count()) === 1, "game shows the change was undone");
console.log("ALL DICTIONARY-UI CHECKS PASSED");
await b.close();
await db.end();
