import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { computeStats, leaderboard, type StatsGame, type StatsMove } from "./stats.ts";

const games: StatsGame[] = [
  { gameId: "g1", finished: true, players: [{ userId: "a", placing: 1, score: 300 }, { userId: "b", placing: 2, score: 250 }] },
  {
    gameId: "g2",
    finished: true,
    players: [
      { userId: "a", placing: 1, score: 200 },
      { userId: "b", placing: 1, score: 200 },
      { userId: "c", placing: 3, score: 100 },
    ],
  },
  { gameId: "g3", finished: false, players: [{ userId: "a", placing: null, score: 60 }, { userId: "c", placing: null, score: 0 }] },
];

const mv = (gameId: string, seq: number, userId: string, type: string, extra: Partial<StatsMove> = {}): StatsMove => ({
  gameId, seq, userId, type, score: 0, words: null, usedAllTiles: false, targetSeq: null, ...extra,
});
const playMove = (gameId: string, seq: number, userId: string, word: string, score: number, usedAllTiles = false) =>
  mv(gameId, seq, userId, "play", { score, words: [{ word, score }], usedAllTiles });

const moves: StatsMove[] = [
  playMove("g1", 1, "a", "CATS", 12),
  playMove("g1", 2, "b", "QI", 22),
  mv("g1", 3, "a", "challenge_lost", { targetSeq: 2 }),
  mv("g1", 4, "a", "skipped"),
  playMove("g1", 5, "b", "ZZZ", 30),
  mv("g1", 6, "a", "challenge_won", { targetSeq: 5, }),
  playMove("g1", 7, "a", "JACKPOT", 80, true),
  mv("g1", 8, "b", "pass"),
  mv("g1", 9, "b", "end_adjustment", { score: -5 }),
  mv("g2", 1, "a", "exchange"),
  playMove("g2", 2, "b", "DOG", 5),
  playMove("g3", 1, "a", "EXQUISITE", 60),
];

describe("computeStats", () => {
  test("results, scores, plays and challenges for one player", () => {
    const s = computeStats("a", games, moves);
    assert.equal(s.games, 2, "active games don't count for results");
    assert.deepEqual(s.results, { wins: 1, losses: 0, draws: 1 });
    assert.equal(s.averageScore, 250);
    assert.equal(s.bestScore, 300);
    assert.equal(s.plays, 3, "plays in any game, active ones too");
    assert.equal(s.points, 12 + 80 + 60);
    assert.equal(s.turns, 5, "3 plays + 1 lost turn + 1 exchange; challenges aren't turns");
    assert.equal(s.pointsPerTurn, 30.4);
    assert.deepEqual(s.bestPlay, { words: ["JACKPOT"], score: 80, gameId: "g1" });
    assert.deepEqual(s.bestWord, { word: "JACKPOT", score: 80 });
    assert.equal(s.longestWord, "EXQUISITE");
    assert.equal(s.allTilesBonuses, 1);
    assert.equal(s.challengesMade, 2);
    assert.equal(s.challengesWon, 1);
    assert.equal(s.challengedPlays, 0);
    assert.deepEqual(s.opponents, [
      { userId: "b", games: 2, wins: 1, losses: 0, draws: 1 },
      { userId: "c", games: 1, wins: 1, losses: 0, draws: 0 },
    ]);
  });

  test("plays challenged off don't count; challenged plays that stood do", () => {
    const s = computeStats("b", games, moves);
    assert.deepEqual(s.results, { wins: 0, losses: 1, draws: 1 });
    assert.equal(s.plays, 2, "QI (stood) and DOG; ZZZ was taken back");
    assert.equal(s.points, 27);
    assert.equal(s.turns, 4, "QI, ZZZ, pass, DOG");
    assert.deepEqual(s.bestPlay, { words: ["QI"], score: 22, gameId: "g1" });
    assert.equal(s.challengedPlays, 2);
    assert.equal(s.playsChallengedOff, 1);
    assert.equal(s.longestWord, "DOG");
  });

  test("a third-placed player loses to both above", () => {
    const s = computeStats("c", games, moves);
    assert.deepEqual(s.results, { wins: 0, losses: 1, draws: 0 });
    assert.deepEqual(s.opponents.map((o) => [o.userId, o.losses]), [["a", 1], ["b", 1]]);
  });

  test("no games at all", () => {
    const s = computeStats("z", [], []);
    assert.equal(s.games, 0);
    assert.equal(s.averageScore, null);
    assert.equal(s.pointsPerTurn, null);
    assert.equal(s.bestPlay, null);
  });
});

test("leaderboard: finished games only, best win rate first", () => {
  const rows = leaderboard(games);
  assert.deepEqual(rows.map((r) => [r.userId, r.games, r.wins, r.losses, r.draws, r.averageScore]), [
    ["a", 2, 1, 0, 1, 250],
    ["b", 2, 0, 1, 1, 225],
    ["c", 1, 0, 1, 0, 100],
  ]);
});
