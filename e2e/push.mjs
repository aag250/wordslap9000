// Push notifications (O4): the settings control, the service worker, and what the server sends.
// Headless Chromium can't reach a real push service, so devices are stored pointing at a fake push
// service on :3199; the suite decrypts what arrives (the same aes128gcm encryption browsers use).
import { createECDH, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { pickAndStart } from "./pick.mjs";

const require = createRequire(process.cwd() + "/package.json");
const pg = require("pg");
const ece = require("http_ece");
const BASE = "http://localhost:3123";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const PUSH_PORT = 3199;
const db = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });
const q = async (text, values = []) => (await db.query(text, values)).rows;
const check = (c, m) => {
  if (!c) throw new Error("FAILED: " + m);
  console.log("✔", m);
};

// ---- fake push service: records each delivery; /gone/... answers 410 like an expired subscription.
const received = []; // { device, headers, body: Buffer }
const certs = process.env.E2E_PUSH_CERTS;
if (!certs) throw new Error("Run this suite through e2e/run.mjs (it makes the fake push service's certificate).");
const tls = { key: readFileSync(`${certs}/key.pem`), cert: readFileSync(`${certs}/cert.pem`) };
const server = createServer(tls, (req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const device = req.url.split("/")[2];
    received.push({ device, path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(req.url.startsWith("/gone/") ? 410 : 201).end();
  });
});
await new Promise((r) => server.listen(PUSH_PORT, "127.0.0.1", r));

/** A fake device: its keys, and a function that decrypts the messages it received. */
function device(name, path = "dev") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://127.0.0.1:${PUSH_PORT}/${path}/${name}`;
  return {
    endpoint,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
    messages: () =>
      received
        .filter((r) => r.path === new URL(endpoint).pathname)
        .map((r) => ({ headers: r.headers, ...JSON.parse(ece.decrypt(r.body, { version: "aes128gcm", privateKey: ecdh, authSecret: auth }).toString()) })),
  };
}
async function waitFor(what, fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`FAILED: timed out waiting for ${what}`);
}
const userId = async (name) => (await q("select id from users where username = $1", [name]))[0].id;
async function addDevice(name, dev) {
  await q("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)", [
    await userId(name),
    dev.endpoint,
    dev.keys.p256dh,
    dev.keys.auth,
  ]);
}

const browser = await chromium.launch();
async function user(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(BASE + "/signup");
  await page.fill('input[name="username"]', name);
  await page.fill('input[name="password"]', "secret123");
  await page.click('button[type="submit"]');
  await page.waitForURL(BASE + "/");
  return { ctx, page };
}

try {
  const ann = await user("pu_ann");
  const ben = await user("pu_ben");

  // ---- settings: the control and the service worker.
  // Headless Chromium reports notification permission as "denied" whatever is granted, so the page
  // shows how to unblock them; a real phone (permission not yet asked) gets the "Turn on" button.
  await ann.ctx.grantPermissions(["notifications"], { origin: BASE });
  await ann.page.goto(BASE + "/settings");
  await ann.page.getByRole("heading", { name: "Notifications" }).waitFor();
  const permission = await ann.page.evaluate(() => Notification.permission);
  const section = ann.page.locator(".notification-settings");
  if (permission === "denied") {
    await section.getByText("Notifications are blocked for wordslap").waitFor();
    check(true, "settings explains how to unblock notifications when they're blocked");
  } else {
    await section.getByRole("button", { name: "Turn on notifications" }).waitFor();
    check(true, "settings offers to turn on notifications");
  }
  check(!(await section.textContent()).includes("aren't set up"), "the server has push keys");
  await ann.page.screenshot({ path: `${SHOTS}/push-settings.png` });
  const sw = await fetch(BASE + "/sw.js");
  check(sw.ok && /javascript/.test(sw.headers.get("content-type") ?? "") && /showNotification/.test(await sw.text()), "service worker is served");
  const registered = await ann.page.evaluate(async () => {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    return reg.active?.scriptURL ?? null;
  });
  check(registered?.endsWith("/sw.js"), "service worker installs and activates");

  // ---- deliveries (fake devices are stored directly in the database)
  const annPhone = device("ann");
  const benPhone = device("ben");
  const benOldPhone = device("ben-old", "gone");
  await addDevice("pu_ann", annPhone);
  await addDevice("pu_ben", benPhone);
  await addDevice("pu_ben", benOldPhone);

  await ann.page.goto(BASE + "/");
  await pickAndStart(ann.page, ["pu_ben"]);
  await ann.page.waitForURL(/\/game\//);
  const gameId = ann.page.url().split("/game/")[1];

  const [started] = await waitFor("the new-game notification", () => benPhone.messages().length && benPhone.messages());
  check(started.title === "New game" && started.body === "pu_ann started a game with you." && started.url === `/game/${gameId}`, "Ben is told about the new game");
  check(started.headers.urgency === "high" && Number(started.headers.ttl) === 86400, "sent as urgent, kept for a day");
  await waitFor("the expired device to be dropped", async () => (await q("select 1 from push_subscriptions where endpoint = $1", [benOldPhone.endpoint])).length === 0);
  check(true, "a device the push service says is gone (410) is forgotten");
  check(annPhone.messages().length === 0, "Ann isn't told about her own game");

  // Whoever is first to move passes; the other is told it's their turn.
  const [first] = await q(
    `select u.username from games g join game_players gp on gp.game_id = g.id and gp.seat = g.turn_seat
     join users u on u.id = gp.user_id where g.id = $1`,
    [gameId],
  );
  const [mover, waiter, waiterPhone, moverPhone] =
    first.username === "pu_ann" ? [ann, "pu_ben", benPhone, annPhone] : [ben, "pu_ann", annPhone, benPhone];
  const moverBefore = moverPhone.messages().length;
  const waiterBefore = waiterPhone.messages().length;
  await mover.page.goto(`${BASE}/game/${gameId}`);
  await mover.page.getByRole("button", { name: "Pass" }).click();
  const turn = await waitFor("the your-turn notification", () => waiterPhone.messages().length > waiterBefore && waiterPhone.messages().at(-1));
  check(turn.title === "Your turn" && turn.body === `${first.username} passed. It's your turn.` && turn.tag === `game-${gameId}`, `${waiter} is told it's their turn`);
  await new Promise((r) => setTimeout(r, 1000));
  check(moverPhone.messages().length === moverBefore, "the mover isn't notified about their own pass");

} finally {
  await browser.close();
  server.close();
  await db.end();
}
