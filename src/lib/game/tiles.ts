import type { Tile } from "../db/schema.ts";

/** Letter → [count in the bag, points]. "?" is the blank. 100 tiles in all. */
export const TILE_SET: Readonly<Record<string, readonly [count: number, points: number]>> = {
  A: [9, 1], B: [2, 3], C: [2, 3], D: [4, 2], E: [12, 1], F: [2, 4], G: [3, 2],
  H: [2, 4], I: [9, 1], J: [1, 8], K: [1, 5], L: [4, 1], M: [2, 3], N: [6, 1],
  O: [8, 1], P: [2, 3], Q: [1, 10], R: [6, 1], S: [4, 1], T: [6, 1], U: [4, 1],
  V: [2, 4], W: [2, 4], X: [1, 8], Y: [2, 4], Z: [1, 10], "?": [2, 0],
};

export const RACK_SIZE = 7;
export const ALL_TILES_BONUS = 50;
/** Exchanging tiles is only allowed when at least this many are left in the bag. */
export const MIN_BAG_FOR_EXCHANGE = 7;

/** Points for a tile; blanks are always worth 0. */
export const tilePoints = (tile: Tile): number => (tile.blank ? 0 : (TILE_SET[tile.letter]?.[1] ?? 0));

/** A full, shuffled bag. Pass a random function to make it reproducible in tests. */
export function newBag(random: () => number = Math.random): Tile[] {
  const bag: Tile[] = [];
  for (const [letter, [count]] of Object.entries(TILE_SET)) {
    for (let i = 0; i < count; i++) bag.push({ letter, blank: letter === "?" });
  }
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [bag[i], bag[j]] = [bag[j]!, bag[i]!];
  }
  return bag;
}
