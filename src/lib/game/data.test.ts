import { test } from "node:test";
import assert from "node:assert/strict";
import { BOARD_SIZE, CENTER, LAYOUT } from "./board.ts";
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
