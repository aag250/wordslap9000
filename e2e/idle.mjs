import { pickAndStart } from "./pick.mjs";
// Idle pause: fast-forwards a fake clock on the page to check pausing and resuming.
import { chromium } from "playwright-core";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const BASE = "http://localhost:3123";
const b = await chromium.launch();
const check = (c, m) => { if (!c) throw new Error("FAILED: " + m); console.log("✔", m); };

async function user(name, { clock = false } = {}) {
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  if (clock) await p.clock.install();
  await p.goto(BASE + "/signup");
  await p.fill('input[name="username"]', name);
  await p.fill('input[name="password"]', "secret123");
  await p.click('button[type="submit"]');
  await p.waitForURL(BASE + "/");
  return p;
}
/**
 * Waits until the page's live updates have started (its first version check), stepping the fake
 * clock 5 seconds at a time. A page has loaded before React has started its effects; running the
 * clock before that would fast-forward time the idle timer never sees.
 */
async function pollingStarted(page) {
  let seen = false;
  const onRequest = (r) => r.url().includes("/version") && (seen = true);
  page.on("request", onRequest);
  try {
    for (let i = 0; i < 100 && !seen; i++) {
      await page.clock.runFor(5000);
      await page.waitForTimeout(50);
    }
  } finally {
    page.off("request", onRequest);
  }
  if (!seen) throw new Error("FAILED: live updates never started");
}

const ann = await user("idle_ann", { clock: true });
const ben = await user("idle_ben");
let polls = 0;
ann.on("request", (r) => r.url().includes("/api/home/version") && polls++);
await ann.bringToFront();
await pollingStarted(ann);

// 4 minutes of nothing, then a mouse move: activity resets the idle clock.
await ann.clock.runFor("04:00");
check(polls > 20, `polling while active (${polls} checks in 4 fake minutes)`);
await ann.mouse.move(100, 100);
await ann.mouse.move(120, 140);
await ann.clock.runFor("04:00");
check((await ann.locator(".paused-banner").count()) === 0, "not paused: activity 4 minutes ago");

// Another 2 idle minutes (6 since activity): paused, and checking stops.
await ann.clock.runFor("02:00");
await ann.locator(".paused-banner").waitFor({ timeout: 5000 });
check(true, "paused banner shown after 5 idle minutes");
const atPause = polls;
await ann.clock.runFor("10:00");
check(polls === atPause, `no checks while paused (${polls - atPause} in 10 fake minutes)`);

// While paused, a new game from ben doesn't appear...
const before = await ann.locator(".game-link").count();
await pickAndStart(ben, ["idle_ann"]);
await ben.waitForURL(/\/game\//);
await ann.clock.runFor("01:00");
check((await ann.locator(".game-link").count()) === before, "new game not shown while paused");

// ...until ann taps: resumes with an immediate check and the game shows up.
await ann.locator(".paused-banner").click();
await ann.locator(".game-link").nth(before).waitFor({ state: "attached", timeout: 10000 });
check((await ann.locator(".paused-banner").count()) === 0, "tap resumes: banner gone, new game shown at once");
await ann.screenshot({ path: `${SHOTS}/idle-resumed.png` });

// Same on a game page: pause, then return to the tab (visibility) resumes.
await ann.goto(ben.url());
await pollingStarted(ann);
await ann.clock.runFor("06:00");
await ann.locator(".paused-banner").waitFor({ timeout: 5000 });
await ann.screenshot({ path: `${SHOTS}/idle-paused-game.png` });
await ann.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await ann.locator(".paused-banner").waitFor({ state: "detached", timeout: 5000 });
check(true, "game page: pauses, and returning to the tab resumes");
console.log("ALL IDLE CHECKS PASSED");
await b.close();
