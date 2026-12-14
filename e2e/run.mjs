// Runs the browser test suites against the built app (`npm run build` first).
//
// Each suite gets a fresh in-memory Postgres (PGlite's socket server) with the migrations applied and
// its own `next start` on :3123, both stopped afterwards. Phone-sized Chromium via playwright-core
// (`npx playwright-core install chromium-headless-shell` once).
//
//   node e2e/run.mjs              all suites
//   node e2e/run.mjs picker idle  just these
//
// Screenshots go to $E2E_SHOTS (default ./e2e-shots).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const SUITES = [
  "full-game", // a whole game between two players: friends, drag and drop, challenges, definitions, rematch
  "scenarios", // 20 rule and UI scenarios: sign-up, admin, blanks, exchanges, endings, 3–4 players, timeouts…
  "touch", // real touch drags (CDP touch events)
  "offturn", // arranging tiles while waiting; tiles bumped by the other player's play
  "picker", // new-game player list: search, friends, opponent limit
  "randomboard", // random board option, first-word premium rule, rematch
  "tileicons", // tile icons in the player panels at 320px
  "layout", // game screen fits the window at six screen sizes; move-log sheet
  "idle", // live updates pause after 5 idle minutes (fake clock)
  "stats", // stats pages
  "dictui", // dictionary change proposals, votes, admin revoke
  "deluser", // admin deleting users
  "darkmode", // dark mode toggle on the settings page
  "install", // Chrome's installability check (manifest + icons)
];

const PORT = 3123;
const DB_PORT = 54329;
const DATABASE_URL = `postgres://postgres@localhost:${DB_PORT}/postgres`;
const chosen = process.argv.slice(2);
for (const s of chosen) if (!SUITES.includes(s)) throw new Error(`Unknown suite ${s}. Suites: ${SUITES.join(", ")}`);
if (!existsSync(".next/BUILD_ID")) throw new Error("No build found: run `npm run build` first.");
const shots = process.env.E2E_SHOTS || "e2e-shots";
mkdirSync(shots, { recursive: true });

const children = new Set();
function start(cmd, args, env = {}) {
  // Own process group, so stopping it also stops anything it started (next start → next-server).
  const child = spawn(cmd, args, { env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  child.stdout.on("data", (d) => (child.output += d));
  child.stderr.on("data", (d) => (child.output += d));
  children.add(child);
  return child;
}
function stop(child) {
  if (!child || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {}
  children.delete(child);
}
process.on("exit", () => children.forEach(stop));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));

function run(cmd, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: "inherit" });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function waitFor(what, check, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const results = [];
for (const suite of chosen.length ? chosen : SUITES) {
  console.log(`\n=== ${suite}`);
  const started = Date.now();
  let db, app;
  try {
    db = start(process.execPath, [
      "node_modules/@electric-sql/pglite-socket/dist/scripts/server.js",
      `--port=${DB_PORT}`,
      "--max-connections=30",
    ]);
    await waitFor("the database", async () => /listening/i.test(db.output));
    if ((await run(process.execPath, ["scripts/migrate.mjs"], { DATABASE_URL })) !== 0) throw new Error("migrations failed");
    app = start(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)], { DATABASE_URL });
    await waitFor("the app", async () => (await fetch(`http://localhost:${PORT}/api/health`)).ok);
    const code = await run(process.execPath, [`e2e/${suite}.mjs`], { E2E_SHOTS: shots });
    results.push({ suite, ok: code === 0, secs: Math.round((Date.now() - started) / 1000) });
  } catch (e) {
    console.error(`${suite}: ${e.message}`);
    if (app?.output) console.error(app.output.slice(-3000));
    results.push({ suite, ok: false, secs: Math.round((Date.now() - started) / 1000) });
  } finally {
    stop(app);
    stop(db);
    await sleep(500);
  }
}

console.log("\n=== summary");
for (const r of results) console.log(`${r.ok ? "✔" : "✖"} ${r.suite} (${r.secs}s)`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} of ${results.length} suites failed` : `all ${results.length} suites passed`);
process.exitCode = failed ? 1 : 0;
