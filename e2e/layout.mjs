// The game screen must fit the window without scrolling at phone sizes; the log opens in a sheet.
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { pickAndStart } from "./pick.mjs";
const SHOTS = process.env.E2E_SHOTS || "e2e-shots";
const require = createRequire(process.cwd() + "/package.json");
const pg = require("pg");
const db = new pg.Pool({ connectionString: "postgres://postgres@localhost:54329/postgres", max: 1 });
const q = async (t, v = []) => (await db.query(t, v)).rows;
const BASE = "http://localhost:3123";
const check = (c, m) => { if (!c) throw new Error("FAILED: " + m); console.log("✔", m); };
const b = await chromium.launch();
async function ctx(name, w, h, signup) {
  const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
  const p = await c.newPage();
  if (signup) {
    await p.goto(BASE + "/signup");
    await p.fill('input[name="username"]', name);
  } else {
    await p.goto(BASE + "/login");
    await p.fill('input[name="username"]', name);
  }
  await p.fill('input[name="password"]', "secret123");
  await p.click('button[type="submit"]');
  await p.waitForURL(BASE + "/");
  return p;
}
const four = ["ly_amy", "ly_ben", "ly_cyn", "ly_dee"];
for (const n of four.slice(1)) await (await ctx(n, 390, 844, true)).context().close();
const amy = await ctx("ly_amy", 390, 844, true);
await pickAndStart(amy, four.slice(1));
await amy.waitForURL(/\/game\//);
const id = amy.url().split("/game/")[1];

// Build a long history directly: several plays so the log is long; leave a challengeable play pending
// for amy, who is not on turn (so she sees Challenge plus off-turn controls).
const seatRows = await q(`select u.username, gp.seat, gp.user_id from game_players gp join users u on u.id=gp.user_id where game_id=$1`, [id]);
const seats = Object.fromEntries(seatRows.map((r) => [r.username, r.seat]));
const userAt = (seat) => seatRows.find((r) => r.seat === seat).user_id;
const order = Object.entries(seats).sort((a, b) => a[1] - b[1]).map(([u]) => u);
const words = ["CATS", "DOGS", "BIRD", "FISH", "COWS", "HENS", "PIGS", "OWLS", "ANTS", "BEES", "ELKS", "YAKS", "EMUS", "GNUS", "RAMS", "EWES", "BATS", "RATS", "APES", "ASPS", "BOAS", "CODS", "DOES", "FOXES"];
const board = Array.from({ length: 15 }, () => Array(15).fill(null));
let seq = 0;
const scores = Object.fromEntries(order.map((u) => [u, 0]));
for (let i = 0; i < words.length; i++) {
  const w = words[i];
  const row = i % 12 + 1; const col = i < 12 ? 1 : 8;
  const placements = [...w].map((l, k) => ({ row, col: col + k, letter: l, blank: false }));
  for (const p of placements) board[p.row][p.col] = { letter: p.letter, blank: false };
  const seat = i % 4;
  seq++;
  scores[order[seat]] += 8;
  await q(`insert into moves (game_id, seq, user_id, type, placements, words, score, used_all_tiles) values ($1,$2,$3,'play',$4::jsonb,$5::jsonb,8,false)`,
    [id, seq, userAt(seat), JSON.stringify(placements), JSON.stringify([{ word: w, score: 8 }])]);
}
// Last play by the seat before amy, pending; turn = amy's seat + 1 (so amy can challenge but isn't on turn).
const amySeat = seats.ly_amy;
const lastSeat = (amySeat + 3) % 4;
const pw = "QUIZ";
const pp = [...pw].map((l, k) => ({ row: 13, col: 5 + k, letter: l, blank: false }));
for (const p of pp) board[p.row][p.col] = { letter: p.letter, blank: false };
seq++;
await q(`insert into moves (game_id, seq, user_id, type, placements, words, score, used_all_tiles) values ($1,$2,$3,'play',$4::jsonb,$5::jsonb,22,false)`, [id, seq, userAt(lastSeat), JSON.stringify(pp), JSON.stringify([{ word: pw, score: 22 }])]);
await q(`update games set board=$2::jsonb, move_count=$3, turn_seat=$4, pending_play=$5::jsonb where id=$1`, [id, JSON.stringify(board), seq, (lastSeat + 1) % 4 === amySeat ? (amySeat + 1) % 4 : (lastSeat + 1) % 4,
  JSON.stringify({ seat: lastSeat, moveSeq: seq, placements: pp, words: [{ word: pw, score: 22 }], score: 22, drawn: [], scorelessBefore: 0, final: false })]);
await q(`update game_players set score=10 where game_id=$1`, [id]);
// A fixed rack for amy: a blank would ask for its letter instead of placing, so no hint would show.
await q(`update game_players set rack=$3::jsonb where game_id=$1 and user_id=$2`, [id, userAt(amySeat), JSON.stringify([..."RETAINS"].map((letter) => ({ letter, blank: false })))]);
await amy.context().close();

const minBoard = (w, h) => (w > 600 ? 400 : h >= 800 ? w - 20 : h >= 640 ? 270 : 220);
const sizes = [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [1280, 800]];
for (const [w, h] of sizes) {
  const p = await ctx("ly_amy", w, h, false);
  await p.goto(`${BASE}/game/${id}`);
  // Worst case: arrange a disconnected tile so a placement hint shows too.
  await p.locator(".rack-tile").first().click();
  await p.getByRole("button", { name: "row 15 column 15", exact: true }).click();
  const m = await p.evaluate(() => {
    const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, w: b.width, h: b.height }; };
    return {
      scrollH: document.documentElement.scrollHeight, innerH: innerHeight, scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
      board: r(".board"), rack: r(".rack"), strip: r(".log-strip"), challenge: [...document.querySelectorAll(".log-strip button")].some((b) => b.textContent === "Challenge"),
      hint: !!document.querySelector(".controls .hint"),
    };
  });
  const fits = m.scrollH <= m.innerH && m.scrollW <= m.innerW;
  const visible = m.strip.bottom <= m.innerH + 0.5 && m.rack.bottom <= m.innerH;
  check(fits && visible && m.challenge && m.hint && m.board.w >= minBoard(w, h), `${w}×${h}: no scroll (page ${m.scrollH}/${m.innerH}), board ${Math.round(m.board.w)}px, strip at ${Math.round(m.strip.bottom)}` +
    (fits && visible && m.challenge && m.hint ? "" : ` [fits ${fits}, visible ${visible}, challenge ${m.challenge}, hint ${m.hint}]`));
  if (w === 320 || w === 390) await p.screenshot({ path: `${SHOTS}/layout-${w}.png` });
  if (w === 390) {
    // Log sheet: opens, has every move, scrolls by itself, definitions work, closes.
    await p.locator(".log-strip").click();
    const sheet = p.getByRole("dialog", { name: "Moves" });
    await sheet.waitFor();
    check((await sheet.locator(".move-log li").count()) === words.length + 1, "sheet lists every move");
    const sc = await p.evaluate(() => { const e = document.querySelector(".sheet-body"); return [e.scrollHeight, e.clientHeight]; });
    check(sc[0] > sc[1], `long log scrolls inside the sheet (${sc[0]} > ${sc[1]})`);
    check(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), "page still doesn't scroll with the sheet open");
    check((await sheet.getByRole("button", { name: "Resign" }).count()) === 1, "Resign is in the sheet");
    await p.screenshot({ path: `${SHOTS}/layout-sheet.png` });
    await sheet.getByRole("button", { name: "Close moves" }).click();
    check((await p.getByRole("dialog", { name: "Moves" }).count()) === 0, "sheet closes");
    await p.getByRole("button", { name: "Moves", exact: true }).click();
    await p.locator(".sheet-backdrop").click({ position: { x: 10, y: 10 } });
    check((await p.getByRole("dialog", { name: "Moves" }).count()) === 0, "tapping outside closes it");
  }
  await p.context().close();
}
console.log("ALL LAYOUT CHECKS PASSED");
await b.close();
await db.end();
