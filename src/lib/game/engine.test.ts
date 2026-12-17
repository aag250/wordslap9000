import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Placement, Tile } from "../db/schema.ts";
import {
  GameError,
  acceptEnd,
  analyzePlay,
  challenge,
  exchange,
  newGame,
  pass,
  play,
  resign,
  type GameState,
} from "./engine.ts";
import { CENTER, LAYOUT, type Layout, type Premium } from "./board.ts";

/** Deterministic random numbers for repeatable tests. */
function rng(seed = 1) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const tiles = (s: string): Tile[] => [...s].map((letter) => ({ letter, blank: letter === "?" }));

/** Places a word starting at (row, col). Letters in lowercase are blanks standing for that letter. */
function word(text: string, row: number, col: number, horizontal = true): Placement[] {
  return [...text].map((ch, i) => ({
    row: horizontal ? row : row + i,
    col: horizontal ? col + i : col,
    letter: ch.toUpperCase(),
    blank: ch !== ch.toUpperCase(),
  }));
}

/** A 2-player game with chosen racks; seat 0 to move. */
function game(rack0: string, rack1: string, players = 2): GameState {
  const s = newGame(["a", "b", "c", "d"].slice(0, players), rng());
  s.players.forEach((p) => (p.userId = ["a", "b", "c", "d"][p.seat]!));
  s.players[0]!.rack = tiles(rack0);
  s.players[1]!.rack = tiles(rack1);
  return s;
}

const valid = (...words: string[]) => (w: string) => words.includes(w);

describe("newGame", () => {
  test("deals 7 tiles each and keeps 100 tiles total", () => {
    const s = newGame(["a", "b", "c"], rng());
    assert.equal(s.players.length, 3);
    for (const p of s.players) assert.equal(p.rack.length, 7);
    assert.equal(s.bag.length, 100 - 21);
    assert.equal(s.turnSeat, 0);
  });
  test("rejects duplicate players", () => {
    assert.throws(() => newGame(["a", "a"]), GameError);
  });
});

describe("analyzePlay", () => {
  test("first word must cover the center", () => {
    const s = game("CAT", "");
    assert.throws(() => analyzePlay(s.board, word("CAT", 0, 0)), /center/);
  });

  test("a first word of 4+ letters gets the center double-word", () => {
    const s = game("", "");
    // C(3) A(1) T(1) S(1) across the center (7,7 = DW). (7,6), (7,8) and (7,9) are plain.
    assert.deepEqual(analyzePlay(s.board, word("CATS", 7, 6)), { words: [{ word: "CATS", score: 12 }], score: 12 });
  });

  test("a first word under 4 letters gets no premium squares", () => {
    const s = game("", "");
    assert.deepEqual(analyzePlay(s.board, word("CAT", 7, 6)), { words: [{ word: "CAT", score: 5 }], score: 5 });
    assert.equal(analyzePlay(s.board, word("AT", 7, 7)).score, 2);
  });

  test("short words after the first play do get premiums", () => {
    const s = game("", "");
    for (const p of word("CATS", 7, 6)) s.board[p.row]![p.col] = { letter: p.letter, blank: false };
    // A at (6,6) above C, T at (8,6) below: ACT down column 6. Both are DL on the standard board.
    assert.equal(LAYOUT[6]![6], "DL");
    assert.equal(LAYOUT[8]![6], "DL");
    assert.equal(analyzePlay(s.board, [{ row: 6, col: 6, letter: "A", blank: false }, { row: 8, col: 6, letter: "T", blank: false }]).score, 1 * 2 + 3 + 1 * 2);
  });

  test("blanks score zero", () => {
    const s = game("", "");
    assert.equal(analyzePlay(s.board, word("cATS", 7, 6)).score, 6);
  });

  test("scores with the game's own layout", () => {
    const layout: Layout = Array.from({ length: 15 }, (_, r) =>
      Array.from({ length: 15 }, (_, c): Premium | null => (r === 7 && c === 7 ? "DW" : r === 7 && c === 8 ? "TL" : null)),
    );
    const s = newGame(["a", "b"], rng(), layout);
    s.players[0]!.rack = tiles("CATSXYZ");
    // C3 A1 T1×3 S1 = 8, ×2 for the center = 16.
    const { state } = play(s, 0, word("CATS", 7, 6));
    assert.equal(state.players[0]!.score, 16);
    assert.equal(analyzePlay(s.board, word("CATS", 7, 6)).score, 12, "default is the standard layout");
  });

  test("rejects tiles not in a line, with gaps, or not connected", () => {
    const s = game("", "");
    assert.throws(() => analyzePlay(s.board, [...word("C", 7, 7), ...word("A", 8, 8)]), /single row or column/);
    assert.throws(() => analyzePlay(s.board, [...word("C", 7, 6), ...word("T", 7, 8)]), /connected/);
    s.board[7]![7] = { letter: "A", blank: false };
    assert.throws(() => analyzePlay(s.board, word("DOG", 0, 0)), /connect/);
  });

  test("rejects a single tile on an empty board", () => {
    const s = game("", "");
    assert.throws(() => analyzePlay(s.board, word("A", 7, 7)), /2 letters/);
  });

  test("extending a word doesn't re-use premiums under existing tiles", () => {
    const s = game("", "");
    for (const p of word("CAT", 7, 6)) s.board[p.row]![p.col] = { letter: p.letter, blank: false };
    const { words } = analyzePlay(s.board, word("S", 7, 9));
    assert.deepEqual(words.map((w) => w.word), ["CATS"]);
    // CATS: C3 A1 T1 S1 = 6; (7,9) is plain; the center DW was already used.
    assert.equal(words[0]!.score, 6);
  });

  test("gaps may be filled by existing tiles", () => {
    const s = game("", "");
    s.board[7]![7] = { letter: "A", blank: false };
    const { words } = analyzePlay(s.board, [...word("C", 7, 6), ...word("T", 7, 8)]);
    assert.deepEqual(words.map((w) => w.word), ["CAT"]);
  });

  test("50-point bonus for using all 7 tiles", () => {
    const s = game("", "");
    const { score } = analyzePlay(s.board, word("AEEEEEE", 7, 4));
    // Squares (7,4)..(7,10): (7,4) DL, (7,7) DW, (7,10) DL. 7 one-point tiles: (1*2 + 5 + 1*2) = 9, ×2 = 18, +50.
    assert.equal(score, 68);
  });
});

describe("play", () => {
  test("places tiles, scores, draws back up to 7, and passes the turn", () => {
    const s0 = game("CATXYZQ", "DOGSEAT");
    const { state, moves } = play(s0, 0, word("CAT", 7, 6));
    assert.equal(state.players[0]!.score, 5); // a 3-letter first word gets no premiums
    assert.equal(state.players[0]!.rack.length, 7);
    assert.equal(state.bag.length, s0.bag.length - 3);
    assert.equal(state.turnSeat, 1);
    assert.equal(state.pendingPlay?.seat, 0);
    assert.equal(moves[0]!.type, "play");
    assert.equal(moves[0]!.seq, 1);
    assert.equal(s0.players[0]!.score, 0, "input state is not modified");
  });

  test("rejects tiles the player doesn't have, and plays out of turn", () => {
    const s = game("CAT", "DOG");
    assert.throws(() => play(s, 0, word("DOG", 7, 6)), /don't have/);
    assert.throws(() => play(s, 1, word("DOG", 7, 6)), /not your turn/);
    assert.throws(() => play(s, 0, word("Cat", 7, 6)), /blank/);
  });

  test("a blank can stand for any letter", () => {
    const s = game("?AT", "DOG");
    const { state } = play(s, 0, word("cAT", 7, 6));
    assert.deepEqual(state.board[7]![6], { letter: "C", blank: true });
  });
});

describe("challenge", () => {
  test("successful challenge leaves the word and gives its points to the challenger", () => {
    const s0 = game("CXT", "DOG");
    const { state: s1 } = play(s0, 0, word("CXT", 7, 6));
    const played = s1.players[0]!.score;
    const { state, moves } = challenge(s1, 1, valid("CAT"), rng(2));
    assert.deepEqual(state.board[7]![7], { letter: "X", blank: false });
    assert.equal(state.players[0]!.score, 0);
    assert.equal(state.players[1]!.score, played);
    assert.equal(moves[0]!.score, played);
    assert.equal(state.players[0]!.rack.length, s1.players[0]!.rack.length, "tiles stay spent");
    assert.equal(state.turnSeat, 1, "turn stays with the challenger");
    assert.equal(state.pendingPlay, null);
    assert.deepEqual(moves[0]!.invalidWords, ["CXT"]);
    assert.equal(moves[0]!.type, "challenge_won");
  });

  test("failed challenge costs the challenger their turn", () => {
    const { state: s1 } = play(game("CAT", "DOG"), 0, word("CAT", 7, 6));
    const { state, moves } = challenge(s1, 1, valid("CAT"));
    assert.equal(state.players[0]!.score, 5); // a 3-letter first word gets no premiums
    assert.equal(state.turnSeat, 0, "challenger (seat 1) was on turn and is skipped");
    assert.deepEqual(moves.map((m) => m.type), ["challenge_lost", "skipped"]);
  });

  test("in a 3-player game, a challenger who isn't next loses their next turn later", () => {
    const s0 = game("CAT", "DOG", 3);
    const { state: s1 } = play(s0, 0, word("CAT", 7, 6)); // turn -> seat 1
    const { state: s2 } = challenge(s1, 2, valid("CAT")); // seat 2 challenges and is wrong
    assert.equal(s2.turnSeat, 1);
    assert.equal(s2.players[2]!.skipNextTurn, true);
    const { state: s3, moves } = pass(s2, 1); // seat 2 is skipped, back to seat 0
    assert.equal(s3.turnSeat, 0);
    assert.deepEqual(moves.map((m) => m.type), ["pass", "skipped"]);
  });

  test("can't challenge your own play, or after the next move", () => {
    const { state: s1 } = play(game("CAT", "DOG"), 0, word("CAT", 7, 6));
    assert.throws(() => challenge(s1, 0, valid()), /own play/);
    const { state: s2 } = pass(s1, 1);
    assert.throws(() => challenge(s2, 1, valid()), /no play/);
  });
});

describe("exchange and pass", () => {
  test("exchange swaps tiles and keeps the bag size", () => {
    const s0 = game("AAAAAAA", "DOG");
    const { state, moves } = exchange(s0, 0, ["A", "A"], rng(3));
    assert.equal(state.players[0]!.rack.length, 7);
    assert.equal(state.bag.length, s0.bag.length);
    assert.equal(moves[0]!.exchangedCount, 2);
    assert.equal(state.turnSeat, 1);
  });

  test("exchange needs at least 7 tiles in the bag", () => {
    const s0 = game("AAAAAAA", "DOG");
    s0.bag = s0.bag.slice(0, 6);
    assert.throws(() => exchange(s0, 0, ["A"]), /at least 7/);
  });

  test("six scoreless turns in a row end the game, subtracting each rack", () => {
    let s = game("Q", "Z");
    for (let i = 0; i < 6; i++) s = pass(s, s.turnSeat).state;
    assert.equal(s.status, "finished");
    assert.equal(s.players[0]!.score, -10);
    assert.equal(s.players[1]!.score, -10);
    assert.deepEqual(s.players.map((p) => p.placing), [1, 1]);
  });
});

describe("game end", () => {
  test("going out waits for accept or challenge, then adjusts scores", () => {
    const s0 = game("AT", "QZ");
    s0.bag = [];
    s0.board[7]![7] = { letter: "C", blank: false };
    const { state: s1 } = play(s0, 0, word("AT", 7, 8)); // CAT, goes out
    assert.equal(s1.status, "active");
    assert.equal(s1.pendingPlay?.final, true);
    assert.throws(() => pass(s1, 1), /accept/);

    const { state } = acceptEnd(s1, 1);
    assert.equal(state.status, "finished");
    assert.equal(state.players[0]!.score, 5 + 20); // CAT (3+1+1) + opponent's Q and Z
    assert.equal(state.players[1]!.score, -20);
    assert.equal(state.players[0]!.placing, 1);
  });

  test("a failed challenge of the final play ends the game", () => {
    const s0 = game("AT", "QZ");
    s0.bag = [];
    s0.board[7]![7] = { letter: "C", blank: false };
    const { state: s1 } = play(s0, 0, word("AT", 7, 8));
    const { state } = challenge(s1, 1, valid("CAT"));
    assert.equal(state.status, "finished");
  });

  test("a successful challenge of the final play ends the game, and the challenger gets the points", () => {
    const s0 = game("AT", "QZ");
    s0.bag = [];
    s0.board[7]![7] = { letter: "C", blank: false };
    const { state: s1 } = play(s0, 0, word("AT", 7, 8));
    const { state } = challenge(s1, 1, () => false);
    assert.equal(state.status, "finished");
    assert.equal(state.board[7]![8]?.letter, "A");
    assert.equal(state.players[0]!.score, 20, "no points for the play, plus the opponent's tiles");
    assert.equal(state.players[1]!.score, 5 - 20);
  });

  test("resigning in a 2-player game ends it; the other player wins", () => {
    const { state, moves } = resign(game("CAT", "DOG"), 0);
    assert.equal(state.status, "finished");
    assert.equal(state.players[0]!.placing, 2);
    assert.equal(state.players[1]!.placing, 1);
    assert.equal(moves[0]!.type, "resign");
  });

  test("in a 3-player game, the others play on after someone resigns", () => {
    const s0 = game("CAT", "DOG", 3);
    const { state } = resign(s0, 0, "timeout");
    assert.equal(state.status, "active");
    assert.equal(state.players[0]!.status, "timed_out");
    assert.equal(state.turnSeat, 1);
    assert.equal(state.players[0]!.rack.length, 0);
  });

  test("resigned players are skipped in turn order", () => {
    const s0 = game("CAT", "DOG", 3);
    const { state: s1 } = resign(s0, 1);
    const { state } = pass(s1, 0);
    assert.equal(state.turnSeat, 2);
  });
});

test("cross words are scored along with the main word", () => {
  const s = game("", "");
  for (const p of word("CAT", 7, 6)) s.board[p.row]![p.col] = { letter: p.letter, blank: false };
  // "OX" across row 8 under A and T: forms OX plus cross words AO and TX.
  const { words } = analyzePlay(s.board, word("OX", 8, CENTER));
  assert.deepEqual(words.map((w) => w.word).sort(), ["AO", "OX", "TX"]);
});
