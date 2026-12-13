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

/** layout[row][col] is the premium on that square, or null. The center square is always DW. */
export type Layout = readonly (readonly (Premium | null)[])[];

/** The standard wordslap layout. */
export const LAYOUT: Layout = buildLayout();

/** How many of each premium a board has (the classic mix). The center counts as one of the DW. */
export const PREMIUM_COUNTS: Record<Premium, number> = { TW: 8, DW: 17, TL: 12, DL: 24 };

/**
 * A random layout with the standard number of each premium, spread evenly rather than clumped.
 *
 * Uses Mitchell's best-candidate algorithm (a simple blue-noise sampler): each premium square is the
 * best of several random candidates: the one farthest from premiums of the same type, from
 * premiums of the same kind (word or letter multipliers, so word multipliers rarely sit side by side
 * and stack) and, less strongly, from any premium. Distances wrap
 * around the board's edges, so the edges and corners get no more or fewer premiums than the middle.
 * Word multipliers never touch, even diagonally. The center stays DW, the start square.
 */
const WORD_PREMIUM = new Set<Premium>(["TW", "DW"]);

function touchesWordPremium(grid: (Premium | null)[][], row: number, col: number): boolean {
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      const p = grid[row + dr]?.[col + dc];
      if ((dr || dc) && p && WORD_PREMIUM.has(p)) return true;
    }
  return false;
}

export function randomLayout(rng: () => number = Math.random): Layout {
  const CANDIDATES = 12;
  const grid: (Premium | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array<Premium | null>(BOARD_SIZE).fill(null),
  );
  grid[CENTER]![CENTER] = "DW";
  const placed: { row: number; col: number; premium: Premium }[] = [{ row: CENTER, col: CENTER, premium: "DW" }];

  const wrap = (d: number) => Math.min(Math.abs(d), BOARD_SIZE - Math.abs(d));
  const distance = (r1: number, c1: number, r2: number, c2: number) => Math.hypot(wrap(r1 - r2), wrap(c1 - c2));

  // Scarcest first, so the rare, valuable squares get the best spread.
  for (const premium of ["TW", "DW", "TL", "DL"] as const) {
    const count = PREMIUM_COUNTS[premium] - (premium === "DW" ? 1 : 0);
    for (let n = 0; n < count; n++) {
      let best: { row: number; col: number; score: number } | null = null;
      for (let k = 0; k < CANDIDATES; k++) {
        // A free square; for a word multiplier, preferably one not touching another (no ×6 or ×9 pairs).
        let row = 0;
        let col = 0;
        for (let tries = 0; ; tries++) {
          row = Math.floor(rng() * BOARD_SIZE);
          col = Math.floor(rng() * BOARD_SIZE);
          if (grid[row]![col]) continue;
          if (!WORD_PREMIUM.has(premium) || tries > 500 || !touchesWordPremium(grid, row, col)) break;
        }
        let nearestSame = BOARD_SIZE;
        let nearestKind = BOARD_SIZE;
        let nearestAny = BOARD_SIZE;
        for (const p of placed) {
          const d = distance(row, col, p.row, p.col);
          nearestAny = Math.min(nearestAny, d);
          if (WORD_PREMIUM.has(p.premium) === WORD_PREMIUM.has(premium)) nearestKind = Math.min(nearestKind, d);
          if (p.premium === premium) nearestSame = Math.min(nearestSame, d);
        }
        const score = nearestSame + nearestKind + 0.5 * nearestAny;
        if (!best || score > best.score) best = { row, col, score };
      }
      grid[best!.row]![best!.col] = premium;
      placed.push({ row: best!.row, col: best!.col, premium });
    }
  }
  return grid;
}
