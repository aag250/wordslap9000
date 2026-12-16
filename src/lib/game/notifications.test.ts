import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Placement, Tile } from "../db/schema.ts";
import { acceptEnd, challenge, exchange, newGame, pass, play, resign, type ActionResult, type GameState } from "./engine.ts";
import { gameNotices, newGameNotices, proposalNotices } from "./notifications.ts";

function rng(seed = 1) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const tiles = (s: string): Tile[] => [...s].map((letter) => ({ letter, blank: false }));
const across = (text: string, row: number, col: number): Placement[] =>
  [...text].map((letter, i) => ({ row, col: col + i, letter, blank: false }));

const NAMES: Record<string, string> = { a: "Ann", b: "Ben", c: "Cyn" };
const nameOf = (id: string) => NAMES[id] ?? "?";

function game(players = 2): GameState {
  const s = newGame(["a", "b", "c"].slice(0, players), rng());
  s.players.forEach((p) => (p.userId = ["a", "b", "c"][p.seat]!));
  s.players[0]!.rack = tiles("CATSXYZ");
  s.players[1]!.rack = tiles("DOGEXYZ");
  return s;
}

/** Runs an action and returns the notices it causes. */
function notices(before: GameState, actor: string, act: (s: GameState) => ActionResult) {
  const snapshot = structuredClone(before);
  const r = act(before);
  return { result: r, notices: gameNotices("g1", snapshot, r.state, r.moves, actor, nameOf) };
}

describe("gameNotices", () => {
  test("a play tells the next player it's their turn, with the word and score", () => {
    const { notices: n } = notices(game(), "a", (s) => play(s, 0, across("CAT", 7, 6)));
    assert.equal(n.length, 1);
    assert.equal(n[0]!.userId, "b");
    assert.equal(n[0]!.title, "Your turn");
    assert.match(n[0]!.body, /^Ann played CAT for \d+\. It's your turn\.$/);
    assert.equal(n[0]!.url, "/game/g1");
    assert.equal(n[0]!.tag, "game-g1");
  });

  test("passes and exchanges say so; nobody is told about their own move", () => {
    const p = notices(game(3), "a", (s) => pass(s, 0)).notices;
    assert.deepEqual(p.map((x) => [x.userId, x.body]), [["b", "Ann passed. It's your turn."]]);
    const e = notices(game(), "a", (s) => exchange(s, 0, ["X", "Y"], rng())).notices;
    assert.deepEqual(e.map((x) => x.body), ["Ann exchanged 2 tiles. It's your turn."]);
  });

  test("a challenge tells the player whose word was challenged", () => {
    const s = play(game(), 0, across("CAT", 7, 6)).state;
    const won = notices(s, "b", (x) => challenge(x, 1, () => false, rng())).notices;
    const toAnn = won.find((x) => x.userId === "a")!;
    assert.equal(toAnn.title, "Play challenged");
    assert.match(toAnn.body, /^Ben challenged CAT: it stays on the board, but Ben gets its points\./);
    assert.ok(!won.some((x) => x.userId === "b"));

    const lost = notices(play(game(), 0, across("CAT", 7, 6)).state, "b", (x) => challenge(x, 1, () => true, rng())).notices;
    const toAnn2 = lost.find((x) => x.userId === "a")!;
    assert.equal(toAnn2.title, "Challenge failed");
    assert.match(toAnn2.body, /^Ben challenged CAT: it stands, and Ben loses a turn\. It's your turn\.$/);
  });

  test("going out asks the others to accept or challenge, and the end tells everyone how it went", () => {
    const s = game();
    s.bag = [];
    s.players[0]!.rack = tiles("CAT");
    const out = notices(s, "a", (x) => play(x, 0, across("CAT", 7, 6)));
    assert.deepEqual(out.notices.map((x) => [x.userId, x.title, x.body]), [["b", "Challenge or accept?", "Ann went out with CAT."]]);

    const end = notices(out.result.state, "b", (x) => acceptEnd(x, 1)).notices;
    assert.equal(end.length, 1);
    assert.equal(end[0]!.userId, "a");
    assert.equal(end[0]!.title, "Game over");
    assert.match(end[0]!.body, /^You won \d+ to −?\d+!$/);
  });

  test("resigning in a 3-player game tells the next player, and ending a 2-player game tells the winner", () => {
    const three = notices(game(3), "a", (s) => resign(s, 0)).notices;
    assert.deepEqual(three.map((x) => [x.userId, x.body]), [["b", "Ann resigned. It's your turn."]]);
    const two = notices(game(2), "a", (s) => resign(s, 0)).notices;
    assert.deepEqual(two.map((x) => [x.userId, x.title]), [["b", "Game over"]]);
  });
});

describe("other notices", () => {
  test("new game and dictionary vote", () => {
    assert.deepEqual(newGameNotices("g2", "Ann", ["b", "c"]).map((n) => [n.userId, n.body, n.url]), [
      ["b", "Ann started a game with you.", "/game/g2"],
      ["c", "Ann started a game with you.", "/game/g2"],
    ]);
    assert.equal(proposalNotices("g2", "Ann", "ZAX", "add", ["b"])[0]!.body, "Ann proposes adding ZAX. Your vote is needed.");
  });
});
