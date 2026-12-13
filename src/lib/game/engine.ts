/**
 * wordslap rules engine. Pure functions: no database, no I/O, safe to run in the browser.
 *
 * Every action takes the current GameState and returns a new state plus the move records
 * to store. Invalid actions throw GameError with a message fit to show the player.
 */
import type { BoardState, Placement, Tile } from "../db/schema.ts";
import { BOARD_SIZE, CENTER, LAYOUT, type Layout } from "./board.ts";
import { ALL_TILES_BONUS, MIN_BAG_FOR_EXCHANGE, RACK_SIZE, newBag, tilePoints } from "./tiles.ts";

/** On the first play, words shorter than this get no premium squares. */
export const FIRST_PLAY_PREMIUM_MIN_LENGTH = 4;

/** The game ends after this many scoreless turns in a row (passes, exchanges, lost turns, voided plays). */
export const MAX_SCORELESS_TURNS = 6;

export type PlayerStatus = "active" | "resigned" | "timed_out";

export type PlayerState = {
  userId: string;
  seat: number;
  rack: Tile[];
  score: number;
  status: PlayerStatus;
  skipNextTurn: boolean;
  /** Final placing (1 = winner; ties share). Null until the game ends. */
  placing: number | null;
};

export type WordScore = { word: string; score: number };

/** The most recent play, which other players may still challenge. */
export type PendingPlay = {
  seat: number;
  moveSeq: number;
  placements: Placement[];
  words: WordScore[];
  score: number;
  /** Tiles drawn after the play; returned to the bag if the play is challenged off. */
  drawn: Tile[];
  scorelessBefore: number;
  /** The player went out with this play: the game ends once it is accepted or survives a challenge. */
  final: boolean;
};

export type GameState = {
  /** The premium squares: the standard layout or a random one, fixed for the whole game. */
  layout: Layout;
  board: BoardState;
  bag: Tile[];
  players: PlayerState[];
  turnSeat: number;
  consecutiveScoreless: number;
  pendingPlay: PendingPlay | null;
  status: "active" | "finished";
  /** Number of moves recorded so far; the next move gets seq = moveCount + 1. */
  moveCount: number;
};

export type MoveType =
  | "play"
  | "exchange"
  | "pass"
  | "challenge_won"
  | "challenge_lost"
  | "skipped"
  | "resign"
  | "timeout"
  | "end_adjustment";

export type MoveRecord = {
  seq: number;
  seat: number;
  type: MoveType;
  placements?: Placement[];
  words?: WordScore[];
  score: number;
  usedAllTiles?: boolean;
  /** For challenges: seq of the challenged play. */
  targetSeq?: number;
  invalidWords?: string[];
  exchangedCount?: number;
};

export type ActionResult = { state: GameState; moves: MoveRecord[] };

export class GameError extends Error {}

type Rng = () => number;

// ---------------------------------------------------------------- helpers

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

const emptyBoard = (): BoardState =>
  Array.from({ length: BOARD_SIZE }, () => Array<Tile | null>(BOARD_SIZE).fill(null));

const isBoardEmpty = (board: BoardState) => board.every((row) => row.every((sq) => sq === null));

function draw(state: GameState, player: PlayerState): Tile[] {
  const n = Math.min(RACK_SIZE - player.rack.length, state.bag.length);
  const drawn = state.bag.splice(state.bag.length - n, n);
  player.rack.push(...drawn);
  return drawn;
}

/** Removes one tile matching `want` from the rack; returns false if there is none. */
function takeFromRack(rack: Tile[], want: Tile): boolean {
  const i = rack.findIndex((t) => t.blank === want.blank && (want.blank || t.letter === want.letter));
  if (i < 0) return false;
  rack.splice(i, 1);
  return true;
}

const rackPoints = (rack: Tile[]) => rack.reduce((sum, t) => sum + tilePoints(t), 0);

class Turn {
  readonly state: GameState;
  readonly moves: MoveRecord[] = [];
  constructor(state: GameState) {
    this.state = structuredClone(state);
  }
  record(move: Omit<MoveRecord, "seq">): MoveRecord {
    const rec = { ...move, seq: ++this.state.moveCount };
    this.moves.push(rec);
    return rec;
  }
  result(): ActionResult {
    return { state: this.state, moves: this.moves };
  }
}

function activePlayers(state: GameState) {
  return state.players.filter((p) => p.status === "active");
}

function player(state: GameState, seat: number): PlayerState {
  const p = state.players.find((x) => x.seat === seat);
  if (!p) throw new GameError("No such player.");
  return p;
}

function requireActiveGame(state: GameState) {
  if (state.status !== "active") throw new GameError("This game is over.");
}

function requireTurn(state: GameState, seat: number) {
  requireActiveGame(state);
  if (state.turnSeat !== seat) throw new GameError("It's not your turn.");
  if (state.pendingPlay?.final) {
    throw new GameError("The last play went out: challenge it or accept the end of the game.");
  }
}

/** Ranks players: active players by score, then players who resigned or timed out. Ties share a placing. */
export function computePlacings(players: PlayerState[]): Map<number, number> {
  const key = (p: PlayerState) => [p.status === "active" ? 0 : 1, -p.score] as const;
  const sorted = [...players].sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
  const placings = new Map<number, number>();
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    const same = prev && key(prev)[0] === key(p)[0] && key(prev)[1] === key(p)[1];
    placings.set(p.seat, same ? placings.get(prev.seat)! : i + 1);
  });
  return placings;
}

/**
 * Ends the game. With `outSeat`, that player went out: everyone else loses their rack's value
 * and the out player gains the total. Without it (scoreless end), everyone loses their own rack's value.
 */
function finish(turn: Turn, outSeat: number | null, adjustRacks = true) {
  const { state } = turn;
  state.status = "finished";
  state.pendingPlay = null;
  if (adjustRacks) {
    let gained = 0;
    for (const p of activePlayers(state)) {
      if (p.seat === outSeat) continue;
      const pts = rackPoints(p.rack);
      if (pts === 0) continue;
      p.score -= pts;
      gained += pts;
      turn.record({ seat: p.seat, type: "end_adjustment", score: -pts });
    }
    if (outSeat !== null && gained > 0) {
      player(state, outSeat).score += gained;
      turn.record({ seat: outSeat, type: "end_adjustment", score: gained });
    }
  }
  const placings = computePlacings(state.players);
  for (const p of state.players) p.placing = placings.get(p.seat)!;
}

/** Counts a scoreless turn; ends the game if that makes too many in a row. Returns true if it ended. */
function countScoreless(turn: Turn): boolean {
  turn.state.consecutiveScoreless++;
  if (turn.state.consecutiveScoreless >= MAX_SCORELESS_TURNS) {
    finish(turn, null);
    return true;
  }
  return false;
}

/** Skips players (from the current turn onward) who owe a lost turn. */
function resolveSkips(turn: Turn) {
  const { state } = turn;
  for (let guard = 0; guard < state.players.length + 1 && state.status === "active"; guard++) {
    const p = player(state, state.turnSeat);
    if (p.status === "active" && !p.skipNextTurn) return;
    if (p.skipNextTurn) {
      p.skipNextTurn = false;
      turn.record({ seat: p.seat, type: "skipped", score: 0 });
      if (countScoreless(turn)) return;
    }
    state.turnSeat = nextActiveSeat(state, state.turnSeat);
  }
}

function nextActiveSeat(state: GameState, from: number): number {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const seat = (from + i) % n;
    if (player(state, seat).status === "active") return seat;
  }
  return from;
}

function advanceTurn(turn: Turn) {
  turn.state.turnSeat = nextActiveSeat(turn.state, turn.state.turnSeat);
  resolveSkips(turn);
}

// ---------------------------------------------------------------- word analysis

type Cell = { row: number; col: number; tile: Tile; isNew: boolean };

function wordAt(
  grid: (Tile | null)[][],
  isNew: (r: number, c: number) => boolean,
  row: number,
  col: number,
  horizontal: boolean,
): Cell[] {
  const [dr, dc] = horizontal ? [0, 1] : [1, 0];
  const at = (r: number, c: number) => (r >= 0 && c >= 0 && r < BOARD_SIZE && c < BOARD_SIZE ? grid[r]![c] : null);
  let r = row;
  let c = col;
  while (at(r - dr, c - dc)) {
    r -= dr;
    c -= dc;
  }
  const cells: Cell[] = [];
  for (let tile = at(r, c); tile; r += dr, c += dc, tile = at(r, c)) {
    cells.push({ row: r, col: c, tile, isNew: isNew(r, c) });
  }
  return cells;
}

function scoreWord(cells: Cell[], layout: Layout | null): WordScore {
  let sum = 0;
  let mult = 1;
  for (const { row, col, tile, isNew } of cells) {
    let pts = tilePoints(tile);
    if (isNew && layout) {
      const premium = layout[row]![col];
      if (premium === "DL") pts *= 2;
      else if (premium === "TL") pts *= 3;
      else if (premium === "DW") mult *= 2;
      else if (premium === "TW") mult *= 3;
    }
    sum += pts;
  }
  return { word: cells.map((c) => c.tile.letter).join(""), score: sum * mult };
}

/**
 * Checks where tiles were placed and works out every word formed and the score.
 * Doesn't check the dictionary (words are only checked when challenged) or the player's rack.
 * On the first play, a word shorter than FIRST_PLAY_PREMIUM_MIN_LENGTH gets no premium squares.
 */
export function analyzePlay(
  board: BoardState,
  placements: Placement[],
  layout: Layout = LAYOUT,
): { words: WordScore[]; score: number } {
  if (placements.length === 0) throw new GameError("Place at least one tile.");
  if (placements.length > RACK_SIZE) throw new GameError("Too many tiles.");

  const key = (r: number, c: number) => r * BOARD_SIZE + c;
  const newSquares = new Set<number>();
  for (const p of placements) {
    if (!Number.isInteger(p.row) || !Number.isInteger(p.col) || p.row < 0 || p.col < 0 || p.row >= BOARD_SIZE || p.col >= BOARD_SIZE) {
      throw new GameError("Tile placed off the board.");
    }
    if (!/^[A-Z]$/.test(p.letter)) throw new GameError("Choose a letter for each blank.");
    if (board[p.row]![p.col]) throw new GameError("That square is already taken.");
    if (newSquares.has(key(p.row, p.col))) throw new GameError("Two tiles on the same square.");
    newSquares.add(key(p.row, p.col));
  }

  const rows = new Set(placements.map((p) => p.row));
  const cols = new Set(placements.map((p) => p.col));
  if (rows.size > 1 && cols.size > 1) throw new GameError("Tiles must be in a single row or column.");
  const horizontal = rows.size === 1 && cols.size > 1;

  const grid = board.map((row) => [...row]);
  for (const p of placements) grid[p.row]![p.col] = { letter: p.letter, blank: p.blank };
  const isNew = (r: number, c: number) => newSquares.has(key(r, c));

  // No gaps between the placed tiles (gaps may be filled by tiles already on the board).
  if (placements.length > 1) {
    const line = horizontal ? placements.map((p) => p.col) : placements.map((p) => p.row);
    const fixed = horizontal ? placements[0]!.row : placements[0]!.col;
    for (let i = Math.min(...line); i <= Math.max(...line); i++) {
      if (!(horizontal ? grid[fixed]![i] : grid[i]![fixed])) throw new GameError("Tiles must form one connected word.");
    }
  }

  const firstPlay = isBoardEmpty(board);
  if (firstPlay) {
    if (!newSquares.has(key(CENTER, CENTER))) throw new GameError("The first word must cover the center square.");
  } else {
    const touches = placements.some(({ row, col }) =>
      [[row - 1, col], [row + 1, col], [row, col - 1], [row, col + 1]].some(
        ([r, c]) => r! >= 0 && c! >= 0 && r! < BOARD_SIZE && c! < BOARD_SIZE && board[r!]![c!],
      ),
    );
    if (!touches) throw new GameError("Your word must connect to tiles already on the board.");
  }

  const first = placements[0]!;
  const found: Cell[][] = [];
  if (placements.length === 1) {
    found.push(wordAt(grid, isNew, first.row, first.col, true), wordAt(grid, isNew, first.row, first.col, false));
  } else {
    found.push(wordAt(grid, isNew, first.row, first.col, horizontal));
    for (const p of placements) found.push(wordAt(grid, isNew, p.row, p.col, !horizontal));
  }
  const formed = found.filter((cells) => cells.length >= 2);
  if (formed.length === 0) throw new GameError("Words must be at least 2 letters long.");
  const premiums = firstPlay && formed[0]!.length < FIRST_PLAY_PREMIUM_MIN_LENGTH ? null : layout;
  const words = formed.map((cells) => scoreWord(cells, premiums));

  const score = words.reduce((sum, w) => sum + w.score, 0) + (placements.length === RACK_SIZE ? ALL_TILES_BONUS : 0);
  return { words, score };
}

// ---------------------------------------------------------------- actions

/** Starts a game. Seating order is shuffled; seat 0 goes first. */
export function newGame(userIds: string[], rng: Rng = Math.random, layout: Layout = LAYOUT): GameState {
  if (new Set(userIds).size !== userIds.length) throw new GameError("Each player can only be in the game once.");
  const bag = newBag(rng);
  const players: PlayerState[] = shuffle([...userIds], rng).map((userId, seat) => ({
    userId,
    seat,
    rack: bag.splice(bag.length - RACK_SIZE, RACK_SIZE),
    score: 0,
    status: "active",
    skipNextTurn: false,
    placing: null,
  }));
  return {
    layout,
    board: emptyBoard(),
    bag,
    players,
    turnSeat: 0,
    consecutiveScoreless: 0,
    pendingPlay: null,
    status: "active",
    moveCount: 0,
  };
}

export function play(state: GameState, seat: number, placements: Placement[]): ActionResult {
  requireTurn(state, seat);
  const turn = new Turn(state);
  const s = turn.state;
  const me = player(s, seat);

  for (const p of placements) {
    if (!takeFromRack(me.rack, { letter: p.letter, blank: p.blank })) {
      throw new GameError(p.blank ? "You don't have a blank." : `You don't have the letter ${p.letter}.`);
    }
  }
  const { words, score } = analyzePlay(s.board, placements, s.layout);

  for (const p of placements) s.board[p.row]![p.col] = { letter: p.letter, blank: p.blank };
  me.score += score;
  const scorelessBefore = s.consecutiveScoreless;
  const drawn = draw(s, me);
  const final = me.rack.length === 0;
  const usedAllTiles = placements.length === RACK_SIZE;
  const rec = turn.record({ seat, type: "play", placements, words, score, usedAllTiles });
  s.pendingPlay = { seat, moveSeq: rec.seq, placements, words, score, drawn, scorelessBefore, final };

  if (score > 0) s.consecutiveScoreless = 0;
  else if (countScoreless(turn)) return turn.result();
  advanceTurn(turn);
  return turn.result();
}

/** Swaps the given tiles (identified by letter; "?" for a blank) for new ones from the bag. */
export function exchange(state: GameState, seat: number, letters: string[], rng: Rng = Math.random): ActionResult {
  requireTurn(state, seat);
  if (letters.length === 0) throw new GameError("Choose tiles to exchange.");
  if (state.bag.length < MIN_BAG_FOR_EXCHANGE) {
    throw new GameError(`You can only exchange when at least ${MIN_BAG_FOR_EXCHANGE} tiles are left in the bag.`);
  }
  const turn = new Turn(state);
  const s = turn.state;
  const me = player(s, seat);
  const returned: Tile[] = [];
  for (const letter of letters) {
    const tile = { letter, blank: letter === "?" };
    if (!takeFromRack(me.rack, tile)) throw new GameError(`You don't have ${letter === "?" ? "a blank" : letter} to exchange.`);
    returned.push(tile);
  }
  draw(s, me);
  s.bag.push(...returned);
  shuffle(s.bag, rng);
  s.pendingPlay = null;
  turn.record({ seat, type: "exchange", score: 0, exchangedCount: returned.length });
  if (countScoreless(turn)) return turn.result();
  advanceTurn(turn);
  return turn.result();
}

export function pass(state: GameState, seat: number): ActionResult {
  requireTurn(state, seat);
  const turn = new Turn(state);
  turn.state.pendingPlay = null;
  turn.record({ seat, type: "pass", score: 0 });
  if (countScoreless(turn)) return turn.result();
  advanceTurn(turn);
  return turn.result();
}

/**
 * Challenges the most recent play. `isValid` decides each word (the dictionary plus agreed changes).
 * - Any invalid word: the play is taken back and its player has lost that turn.
 * - All valid: the play stands and the challenger loses their next turn.
 */
export function challenge(
  state: GameState,
  seat: number,
  isValid: (word: string) => boolean,
  rng: Rng = Math.random,
): ActionResult {
  requireActiveGame(state);
  const pending = state.pendingPlay;
  if (!pending) throw new GameError("There's no play to challenge.");
  if (pending.seat === seat) throw new GameError("You can't challenge your own play.");
  if (player(state, seat).status !== "active") throw new GameError("You're no longer in this game.");

  const turn = new Turn(state);
  const s = turn.state;
  const invalidWords = pending.words.map((w) => w.word).filter((w) => !isValid(w));
  s.pendingPlay = null;

  if (invalidWords.length > 0) {
    const them = player(s, pending.seat);
    for (const t of pending.drawn) takeFromRack(them.rack, t);
    s.bag.push(...pending.drawn);
    shuffle(s.bag, rng);
    for (const p of pending.placements) {
      s.board[p.row]![p.col] = null;
      them.rack.push(p.blank ? { letter: "?", blank: true } : { letter: p.letter, blank: false });
    }
    them.score -= pending.score;
    s.consecutiveScoreless = pending.scorelessBefore;
    turn.record({ seat, type: "challenge_won", score: 0, targetSeq: pending.moveSeq, invalidWords });
    // The voided play counts as a scoreless turn. The turn has already moved on past the player.
    countScoreless(turn);
    return turn.result();
  }

  turn.record({ seat, type: "challenge_lost", score: 0, targetSeq: pending.moveSeq, invalidWords: [] });
  if (pending.final) {
    finish(turn, pending.seat);
    return turn.result();
  }
  player(s, seat).skipNextTurn = true;
  if (s.turnSeat === seat) resolveSkips(turn);
  return turn.result();
}

/** After a player goes out, another player accepts the final play instead of challenging it; the game ends. */
export function acceptEnd(state: GameState, seat: number): ActionResult {
  requireActiveGame(state);
  const pending = state.pendingPlay;
  if (!pending?.final) throw new GameError("The game isn't waiting to end.");
  if (pending.seat === seat) throw new GameError("Another player has to accept.");
  if (player(state, seat).status !== "active") throw new GameError("You're no longer in this game.");
  const turn = new Turn(state);
  finish(turn, pending.seat);
  return turn.result();
}

/**
 * A player leaves the game by resigning, or by timing out (see TURN_TIMEOUT_DAYS).
 * Their tiles go back in the bag. If only one player is left, they win.
 */
export function resign(
  state: GameState,
  seat: number,
  reason: "resign" | "timeout" = "resign",
  rng: Rng = Math.random,
): ActionResult {
  requireActiveGame(state);
  const turn = new Turn(state);
  const s = turn.state;
  const me = player(s, seat);
  if (me.status !== "active") throw new GameError("You're no longer in this game.");

  me.status = reason === "resign" ? "resigned" : "timed_out";
  me.skipNextTurn = false;
  s.bag.push(...me.rack.splice(0));
  shuffle(s.bag, rng);
  if (s.pendingPlay?.seat === seat) s.pendingPlay = null;
  turn.record({ seat, type: reason, score: 0 });

  if (activePlayers(s).length <= 1) {
    finish(turn, null, false);
  } else if (s.turnSeat === seat) {
    advanceTurn(turn);
  }
  return turn.result();
}
