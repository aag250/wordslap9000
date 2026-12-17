import assert from "node:assert/strict";
import { test } from "node:test";
import { latestChallenge } from "./challengeResult.ts";
import type { MoveView } from "./store.ts";

const mv = (m: Partial<MoveView> & Pick<MoveView, "seq" | "type" | "seat">): MoveView =>
  ({ displayName: "x", createdAt: "", score: 0, ...m }) as MoveView;

const play = mv({
  seq: 1,
  seat: 0,
  type: "play",
  score: 10,
  words: [{ word: "QAT", score: 10 }],
  placements: [{ row: 7, col: 7, letter: "Q", blank: false }],
});

test("a successful challenge is reported", () => {
  const r = latestChallenge([mv({ seq: 2, seat: 1, type: "challenge_won", targetSeq: 1, invalidWords: ["QAT"] }), play]);
  assert.equal(r?.outcome, "won");
  assert.equal(r?.challengerSeat, 1);
  assert.equal(r?.challengedSeat, 0);
  assert.deepEqual(r?.invalidWords, ["QAT"]);
  assert.equal(r?.points, 10);
  assert.equal(r?.placements.length, 1);
});

test("a failed challenge is reported, past skipped turns", () => {
  const r = latestChallenge([mv({ seq: 3, seat: 1, type: "skipped" }), mv({ seq: 2, seat: 1, type: "challenge_lost", targetSeq: 1 }), play]);
  assert.equal(r?.outcome, "lost");
  assert.deepEqual(r?.words, ["QAT"]);
});

test("a later move hides the result", () => {
  assert.equal(latestChallenge([mv({ seq: 3, seat: 0, type: "pass" }), mv({ seq: 2, seat: 1, type: "challenge_lost", targetSeq: 1 }), play]), null);
  assert.equal(latestChallenge([play]), null);
});
