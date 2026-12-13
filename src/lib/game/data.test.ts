import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_SIZE, CENTER, LAYOUT, randomLayout, type Layout } from "./board.ts";
import { newBag, TILE_SET } from "./tiles.ts";

test("bag has 100 tiles with 2 blanks", () => {
  const bag = newBag();
  assert.equal(bag.length, 100);
  assert.equal(bag.filter((t) => t.blank).length, 2);
  assert.equal(Object.values(TILE_SET).reduce((n, [c]) => n + c, 0), 100);
});

test("board has the usual premium-square counts", () => {
  const counts: Record<string, number> = {};
  for (const row of LAYOUT) for (const sq of row) if (sq) counts[sq] = (counts[sq] ?? 0) + 1;
  assert.deepEqual(counts, { TW: 8, DW: 17, TL: 12, DL: 24 });
  assert.equal(LAYOUT.length, BOARD_SIZE);
  assert.equal(LAYOUT[CENTER]![CENTER], "DW");
});

test("board is symmetric", () => {
  for (let r = 0; r < BOARD_SIZE; r++)
    for (let c = 0; c < BOARD_SIZE; c++) {
      assert.equal(LAYOUT[r]![c], LAYOUT[c]![r]);
      assert.equal(LAYOUT[r]![c], LAYOUT[BOARD_SIZE - 1 - r]![c]);
    }
});

/** Deterministic random numbers. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const premiumCounts = (layout: Layout) => {
  const counts: Record<string, number> = {};
  for (const row of layout) for (const sq of row) if (sq) counts[sq] = (counts[sq] ?? 0) + 1;
  return counts;
};

test("random layouts have the usual counts, the center DW, and vary", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 100; seed++) {
    const layout = randomLayout(rng(seed));
    assert.equal(layout.length, BOARD_SIZE);
    assert.ok(layout.every((row) => row.length === BOARD_SIZE));
    assert.deepEqual(premiumCounts(layout), { TW: 8, DW: 17, TL: 12, DL: 24 });
    assert.equal(layout[CENTER]![CENTER], "DW");
    seen.add(JSON.stringify(layout));
  }
  assert.equal(seen.size, 100);
  assert.deepEqual(randomLayout(rng(7)), randomLayout(rng(7)), "same random numbers, same layout");
});

test("random layouts are spread out: word multipliers never touch, no empty corner of the board", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const layout = randomLayout(rng(seed));
    for (let r = 0; r < BOARD_SIZE; r++)
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (layout[r]![c] !== "TW" && layout[r]![c] !== "DW") continue;
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) {
            const n = layout[r + dr]?.[c + dc];
            assert.ok(!(dr || dc) || (n !== "TW" && n !== "DW"), `seed ${seed}: word multipliers touch at ${r},${c}`);
          }
      }
    // Each 5×5 ninth of the board has at least 2 of the 61 premium squares.
    for (let br = 0; br < 3; br++)
      for (let bc = 0; bc < 3; bc++) {
        let n = 0;
        for (let r = br * 5; r < br * 5 + 5; r++) for (let c = bc * 5; c < bc * 5 + 5; c++) if (layout[r]![c]) n++;
        assert.ok(n >= 2, `seed ${seed}: block ${br},${bc} has only ${n}`);
      }
  }
});
