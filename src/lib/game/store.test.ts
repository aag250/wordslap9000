import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import type { Db } from "../db/index.ts";
import { challenge, pass, play, resign, type GameState } from "./engine.ts";
import { createGame, expireIfStale, getGameView, getLeaderboard, getPlayerStats, listGames, runGameAction } from "./store.ts";
import { LAYOUT } from "./board.ts";
import { deleteUsers } from "../users.ts";
import {
  agreeToChange,
  gamesNeedingMyVote,
  listGameProposals,
  proposalsTag,
  proposeChange,
  rejectChange,
  revokeChange,
} from "./proposals.ts";

let db: Db;
let alice: string;
let bob: string;
let carol: string;

before(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  const rows = await db
    .insert(schema.users)
    .values(["alice", "bob", "carol"].map((u) => ({ username: u, displayName: u.toUpperCase(), passwordHash: "x" })))
    .returning({ id: schema.users.id });
  [alice, bob, carol] = rows.map((r) => r.id) as [string, string, string];
});

/** Rigs the racks so the test knows what each player holds. */
async function setRack(gameId: string, userId: string, letters: string) {
  await db
    .update(schema.gamePlayers)
    .set({ rack: [...letters].map((letter) => ({ letter, blank: false })) })
    .where(and(eq(schema.gamePlayers.gameId, gameId), eq(schema.gamePlayers.userId, userId)));
}

/** Runs an action as whoever's turn it is, inside a transaction. */
const as = (gameId: string, userId: string, fn: (s: GameState, seat: number) => ReturnType<typeof pass>) =>
  db.transaction((tx) => runGameAction(tx as unknown as Db, gameId, userId, fn));

describe("store", () => {
  test("create, play, challenge, and views hide other racks", async () => {
    const id = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob]));
    let view = (await getGameView(db, id, alice))!;
    assert.equal(view.players.length, 2);
    assert.equal(view.myRack.length, 7);
    assert.equal(view.bagCount, 86);
    assert.ok(view.players.every((p) => !("rack" in p)));

    const first = view.players[view.turnSeat]!.userId;
    const second = first === alice ? bob : alice;
    await setRack(id, first, "CXTAAAA");
    await as(id, first, (s, seat) =>
      play(s, seat, [..."CXT"].map((letter, i) => ({ row: 7, col: 6 + i, letter, blank: false }))),
    );

    view = (await getGameView(db, id, second))!;
    assert.equal(view.canChallenge, true);
    assert.equal(view.isMyTurn, true);
    assert.equal(view.board[7]![7]?.letter, "X");

    await as(id, second, (s, seat) => challenge(s, seat, (w) => w !== "CXT"));
    view = (await getGameView(db, id, first))!;
    assert.equal(view.board[7]![7]?.letter, "X", "the word stays on the board");
    assert.equal(view.players.find((p) => p.userId === first)!.score, 0);
    assert.ok(view.players.find((p) => p.userId === second)!.score > 0, "the challenger gets the points");
    assert.deepEqual(view.recentMoves.map((m) => m.type), ["challenge_won", "play"]);
    assert.deepEqual(view.recentMoves[0]!.invalidWords, ["CXT"]);
    assert.equal(view.moveCount, 2);
  });

  test("player stats and leaderboard come from stored moves and placings", async () => {
    const id = await db.transaction((tx) => createGame(tx as unknown as Db, carol, [bob]));
    const view = (await getGameView(db, id, carol))!;
    const first = view.players[view.turnSeat]!.userId;
    const second = first === carol ? bob : carol;
    await setRack(id, first, "CATSQQQ");
    await as(id, first, (s, seat) =>
      play(s, seat, [..."CATS"].map((letter, i) => ({ row: 7, col: 6 + i, letter, blank: false }))),
    );
    await as(id, second, (s, seat) => resign(s, seat));

    const st = await getPlayerStats(db, first);
    assert.equal(st.plays, 1);
    assert.equal(st.points, 12);
    assert.deepEqual(st.bestPlay?.words, ["CATS"]);
    assert.ok(st.games >= 1 && st.results.wins >= 1);
    const vs = st.opponents.find((o) => o.userId === second)!;
    assert.ok(vs.wins >= 1);

    const board = await getLeaderboard(db);
    const row = board.find((r) => r.userId === second)!;
    assert.ok(row.losses >= 1);
  });

  test("a random board is saved with the game and used for scoring", async () => {
    const std = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob]));
    const stdView = (await getGameView(db, std, alice))!;
    assert.equal(stdView.randomBoard, false);
    assert.deepEqual(stdView.layout, LAYOUT);

    const id = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob], { randomBoard: true }));
    const view = (await getGameView(db, id, alice))!;
    assert.equal(view.randomBoard, true);
    assert.notDeepEqual(view.layout, LAYOUT);

    // Score CATS across the center by hand with this game's layout, then play it.
    const first = view.players[view.turnSeat]!.userId;
    await setRack(id, first, "CATSQQQ");
    const points: Record<string, number> = { C: 3, A: 1, T: 1, S: 1 };
    let sum = 0;
    let mult = 1;
    [..."CATS"].forEach((l, i) => {
      const p = view.layout[7]![6 + i];
      sum += points[l]! * (p === "DL" ? 2 : p === "TL" ? 3 : 1);
      mult *= p === "DW" ? 2 : p === "TW" ? 3 : 1;
    });
    await as(id, first, (s, seat) =>
      play(s, seat, [..."CATS"].map((letter, i) => ({ row: 7, col: 6 + i, letter, blank: false }))),
    );
    const after = (await getGameView(db, id, first))!;
    assert.equal(after.players.find((p) => p.userId === first)!.score, sum * mult);
    assert.deepEqual(after.layout, view.layout, "layout stays the same for the whole game");
  });

  test("words are only marked valid or invalid once the play can't be challenged", async () => {
    const id = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob]));
    const start = (await getGameView(db, id, alice))!;
    const first = start.players[start.turnSeat]!.userId;
    const second = first === alice ? bob : alice;
    const isValid = (w: string) => w === "CAT";
    await setRack(id, first, "CATAAAA");
    await as(id, first, (s, seat) =>
      play(s, seat, [..."CAT"].map((letter, i) => ({ row: 7, col: 6 + i, letter, blank: false }))),
    );
    let view = (await getGameView(db, id, second, isValid))!;
    assert.equal(view.recentMoves[0]!.words![0]!.valid, undefined, "hidden while challengeable");

    await as(id, second, (s, seat) => pass(s, seat));
    view = (await getGameView(db, id, second, isValid))!;
    assert.equal(view.recentMoves.find((m) => m.type === "play")!.words![0]!.valid, true);

    // A bogus word, once the window passes, shows as invalid.
    await setRack(id, first, "SAAAAAA");
    await as(id, first, (s, seat) => play(s, seat, [{ row: 7, col: 9, letter: "S", blank: false }]));
    await as(id, second, (s, seat) => pass(s, seat));
    view = (await getGameView(db, id, first, isValid))!;
    const cats = view.recentMoves.find((m) => m.type === "play" && m.words?.[0]?.word === "CATS")!;
    assert.equal(cats.words![0]!.valid, false);
  });

  test("out-of-turn actions are rejected and nothing is saved", async () => {
    const id = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob, carol]));
    const view = (await getGameView(db, id, alice))!;
    const notOnTurn = view.players.find((p) => p.seat !== view.turnSeat)!.userId;
    await assert.rejects(as(id, notOnTurn, (s, seat) => pass(s, seat)), /not your turn/);
    assert.equal((await getGameView(db, id, alice))!.moveCount, 0);
  });

  test("listGames puts games where it's your turn first", async () => {
    const games = await listGames(db, alice);
    assert.ok(games.length >= 2);
    const firstNotMine = games.findIndex((g) => !g.isMyTurn);
    // -1 means every game is the user's turn, which is also correctly ordered.
    if (firstNotMine !== -1) {
      assert.ok(games.slice(firstNotMine).every((g) => !g.isMyTurn), "your-turn games come first");
    }
  });

  test("a player who hasn't moved for 14 days is timed out", async () => {
    const id = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob]));
    const later = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
    assert.equal(await db.transaction((tx) => expireIfStale(tx as unknown as Db, id, new Date())), false);
    assert.equal(await db.transaction((tx) => expireIfStale(tx as unknown as Db, id, later)), true);
    const view = (await getGameView(db, id, alice))!;
    assert.equal(view.status, "finished");
    assert.ok(view.players.some((p) => p.status === "timed_out" && p.placing === 2));
  });

  test("dictionary changes: everyone in the game must agree; reject cancels; admin revokes", async () => {
    const id = await db.transaction((tx) => createGame(tx as unknown as Db, alice, [bob, carol]));
    const dict = new Set(["CAT", "DOG"]);
    const isValid = (w: string) => dict.has(w);
    const tag0 = await proposalsTag(db, id);

    await assert.rejects(proposeChange(db, { gameId: id, userId: alice, word: "cat", action: "add", isValid }), /already in the dictionary/);
    await assert.rejects(proposeChange(db, { gameId: id, userId: alice, word: "zzq", action: "remove", isValid }), /isn't in/);
    await assert.rejects(proposeChange(db, { gameId: id, userId: alice, word: "q1", action: "add", isValid }), /letters/);

    const add = await proposeChange(db, { gameId: id, userId: alice, word: "qzx", action: "add", isValid });
    await assert.rejects(proposeChange(db, { gameId: id, userId: bob, word: "QZX", action: "add", isValid }), /already proposed/);
    assert.notEqual(await proposalsTag(db, id), tag0, "polling version changes on a proposal");

    let [p] = await listGameProposals(db, id, bob);
    assert.equal(p!.word, "QZX");
    assert.equal(p!.approvedAt, null);
    assert.deepEqual(p!.agreed, ["ALICE"]);
    assert.equal(p!.needsMyVote, true);
    assert.ok((await gamesNeedingMyVote(db, bob)).has(id));
    assert.ok(!(await gamesNeedingMyVote(db, alice)).has(id), "proposer already agreed");

    await agreeToChange(db, add, carol);
    [p] = await listGameProposals(db, id, bob);
    assert.equal(p!.approvedAt, null, "still waiting for bob");
    assert.deepEqual(p!.waitingFor, ["BOB"]);
    await agreeToChange(db, add, bob);
    [p] = await listGameProposals(db, id, bob);
    assert.ok(p!.approvedAt, "agreed by all");
    assert.ok(!(await gamesNeedingMyVote(db, bob)).has(id));
    await assert.rejects(agreeToChange(db, add, bob), /already been agreed/);

    // A reject cancels a proposal.
    const rm = await proposeChange(db, { gameId: id, userId: bob, word: "dog", action: "remove", isValid });
    await rejectChange(db, rm, carol);
    assert.equal((await listGameProposals(db, id, alice)).length, 1);

    // Players who resigned no longer vote, and aren't waited for.
    await db
      .update(schema.gamePlayers)
      .set({ status: "resigned" })
      .where(and(eq(schema.gamePlayers.gameId, id), eq(schema.gamePlayers.userId, carol)));
    const rm2 = await proposeChange(db, { gameId: id, userId: alice, word: "dog", action: "remove", isValid });
    await assert.rejects(agreeToChange(db, rm2, carol), /still in this game/);
    await agreeToChange(db, rm2, bob);
    assert.ok((await listGameProposals(db, id, alice)).find((x) => x.id === rm2)!.approvedAt, "agreed without carol");

    // Admin revokes.
    await revokeChange(db, add, alice);
    assert.ok((await listGameProposals(db, id, alice)).find((x) => x.id === add)!.revokedAt);
  });

  test("deleting users removes their games, but never someone else's history", async () => {
    const mk = async (u: string) =>
      (await db.insert(schema.users).values({ username: u, displayName: u, passwordHash: "x" }).returning({ id: schema.users.id }))[0]!.id;
    const [t1, t2, t3, admin] = [await mk("t_one"), await mk("t_two"), await mk("t_three"), await mk("t_admin")];
    const g12 = await db.transaction((tx) => createGame(tx as unknown as Db, t1, [t2]));
    const g3a = await db.transaction((tx) => createGame(tx as unknown as Db, t3, [alice]));
    await db.insert(schema.friendships).values({ userId: alice, friendId: t1 });
    await db.insert(schema.dictionaryOverrides).values({ word: "QQ", action: "add", proposedBy: t1, gameId: g12 });

    await assert.rejects(deleteUsers(db, [t1], admin), /t_one has played with t_two/);
    await assert.rejects(deleteUsers(db, [t3], admin), /t_three has played with ALICE|t_three has played with alice/);
    await assert.rejects(deleteUsers(db, [admin], admin), /Admin/);
    await assert.rejects(deleteUsers(db, [t1], admin, [t1]), /Admin/);

    const deleted = await db.transaction((tx) => deleteUsers(tx as unknown as Db, [t1, t2], admin));
    assert.deepEqual(deleted, ["t_one", "t_two"]);
    assert.equal((await db.select().from(schema.games).where(eq(schema.games.id, g12))).length, 0, "their game is gone");
    assert.equal((await db.select().from(schema.moves).where(eq(schema.moves.gameId, g12))).length, 0);
    assert.equal((await db.select().from(schema.friendships).where(eq(schema.friendships.friendId, t1))).length, 0);
    assert.equal((await db.select().from(schema.dictionaryOverrides).where(eq(schema.dictionaryOverrides.word, "QQ"))).length, 0);
    assert.equal((await db.select().from(schema.games).where(eq(schema.games.id, g3a))).length, 1, "other games untouched");
  });
});

describe("push subscriptions", () => {
  test("saving, moving a device to another account, and deleting", async () => {
    const { deleteSubscription, saveSubscription, subscriptionsFor } = await import("../push-subscriptions.ts");
    const sub = { endpoint: "https://push.example/abc", keys: { p256dh: "k1", auth: "a1" } };
    await saveSubscription(db, alice, sub);
    await saveSubscription(db, alice, { ...sub, keys: { p256dh: "k2", auth: "a2" } });
    let rows = await subscriptionsFor(db, [alice, bob]);
    assert.deepEqual(rows.map((r) => [r.userId, r.p256dh]), [[alice, "k2"]]);

    // The same phone logged in as Bob now notifies Bob, not Alice.
    await saveSubscription(db, bob, sub);
    assert.deepEqual((await subscriptionsFor(db, [alice])).length, 0);
    assert.deepEqual((await subscriptionsFor(db, [bob])).length, 1);

    // Alice can't remove Bob's device; Bob can.
    await deleteSubscription(db, sub.endpoint, alice);
    assert.equal((await subscriptionsFor(db, [bob])).length, 1);
    await deleteSubscription(db, sub.endpoint, bob);
    assert.equal((await subscriptionsFor(db, [bob])).length, 0);
    assert.deepEqual(await subscriptionsFor(db, []), []);
  });
});
