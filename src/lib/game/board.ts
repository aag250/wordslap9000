/**
 * The wordslap board: 15×15 with its own arrangement of premium squares
 * (deliberately different from the classic board's). The layout has 8-fold symmetry,
 * so it is described by one "seed" square per group and mirrored into the rest.
 */
export const BOARD_SIZE = 15;
export const CENTER = 7;

export type Premium = "TW" | "DW" | "TL" | "DL";

/** Seed squares as [row, col], each mirrored across both axes and the diagonals. */
const SEEDS: Record<Premium, [number, number][]> = {
  TW: [[0, 3]],
  DW: [[2, 2], [4, 4], [1, 6], [7, 7]],
  TL: [[0, 0], [3, 5]],
  DL: [[0, 7], [1, 1], [2, 6], [4, 7], [6, 6]],
};

function mirrors([r, c]: [number, number]): [number, number][] {
  const m = BOARD_SIZE - 1;
  const out: [number, number][] = [];
  for (const [a, b] of [[r, c], [c, r]] as const) {
    out.push([a, b], [m - a, b], [a, m - b], [m - a, m - b]);
  }
  return out;
}

function buildLayout(): (Premium | null)[][] {
  const grid: (Premium | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array<Premium | null>(BOARD_SIZE).fill(null),
  );
  for (const [premium, seeds] of Object.entries(SEEDS) as [Premium, [number, number][]][]) {
    for (const seed of seeds) {
      for (const [r, c] of mirrors(seed)) {
        const existing = grid[r]![c];
        if (existing && existing !== premium) throw new Error(`Layout clash at ${r},${c}`);
        grid[r]![c] = premium;
      }
    }
  }
  return grid;
}

/** LAYOUT[row][col] is the premium on that square, or null. The center square is DW. */
export const LAYOUT: readonly (readonly (Premium | null)[])[] = buildLayout();
