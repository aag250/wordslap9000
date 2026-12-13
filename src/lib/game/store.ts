/**
 * Loading and saving games. Every function takes the database to use, so the same code runs
 * against Neon in production and PGlite in tests.
 *
 * Imports use relative paths with .ts extensions so Node's test runner can load this file directly.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { gamePlayers, games, moves, users, type BoardState, type Placement, type Tile } from "../db/schema.ts";
import { TURN_TIMEOUT_DAYS } from "../config.ts";
import { LAYOUT, randomLayout, type Layout, type Premium } from "./board.ts";
import { gamesNeedingMyVote } from "./proposals.ts";
import { computeStats, leaderboard, type LeaderboardRow, type PlayerStats, type StatsGame } from "./stats.ts";
import {
  GameError,
  newGame,
  resign,
  type ActionResult,
  type GameState,
  type MoveRecord,
  type PendingPlay,
  type WordScore,
} from "./engine.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

type Rng = () => number;

// ---------------------------------------------------------------- loading and saving

async function loadState(db: Db, gameId: string, lock: boolean): Promise<{ state: GameState; lastMoveAt: Date } | null> {
  const query = db.select().from(games).where(eq(games.id, gameId));
  const [game] = lock ? await query.for("update") : await query;
  if (!game) return null;
  const players = await db.select().from(gamePlayers).where(eq(gamePlayers.gameId, gameId)).orderBy(gamePlayers.seat);
  return {
    lastMoveAt: game.lastMoveAt,
    state: {
      layout: game.layout ?? LAYOUT,
      board: game.board,
      bag: game.bag,
      turnSeat: game.turnSeat,
      consecutiveScoreless: game.consecutiveScoreless,
      pendingPlay: game.pendingPlay,
      status: game.status,
      moveCount: game.moveCount,
      players: players.map((p) => ({
        userId: p.userId,
        seat: p.seat,
        rack: p.rack,
        score: p.score,
        status: p.status,
        skipNextTurn: p.skipNextTurn,
        placing: p.placing,
      })),
    },
  };
}

async function saveState(db: Db, gameId: string, { state, moves: newMoves }: ActionResult, now: Date) {
  await db
    .update(games)
    .set({
      board: state.board,
      bag: state.bag,
      turnSeat: state.turnSeat,
      consecutiveScoreless: state.consecutiveScoreless,
      pendingPlay: state.pendingPlay,
      status: state.status,
      moveCount: state.moveCount,
      lastMoveAt: now,
      finishedAt: state.status === "finished" ? now : null,
    })
    .where(eq(games.id, gameId));
  for (const p of state.players) {
    await db
      .update(gamePlayers)
      .set({ rack: p.rack, score: p.score, status: p.status, skipNextTurn: p.skipNextTurn, placing: p.placing })
      .where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.seat, p.seat)));
  }
  if (newMoves.length > 0) {
    const userBySeat = new Map(state.players.map((p) => [p.seat, p.userId]));
    await db.insert(moves).values(
      newMoves.map((m) => ({
        gameId,
        seq: m.seq,
        userId: userBySeat.get(m.seat)!,
        type: m.type,
        placements: m.placements ?? null,
        words: m.words ?? null,
        score: m.score,
        usedAllTiles: m.usedAllTiles ?? false,
        targetSeq: m.targetSeq ?? null,
        invalidWords: m.invalidWords ?? null,
        exchangedCount: m.exchangedCount ?? null,
      })),
    );
  }
}

// ---------------------------------------------------------------- writes (call inside a transaction)

/**
 * Creates a game for the creator and the other players (by user id), on the standard board or, with
 * `randomBoard`, a randomly laid-out one. Returns the new game's id.
 */
export async function createGame(
  db: Db,
  creatorId: string,
  otherUserIds: string[],
  { randomBoard = false, rng }: { randomBoard?: boolean; rng?: Rng } = {},
): Promise<string> {
  const layout = randomBoard ? randomLayout(rng) : LAYOUT;
  const state = newGame([creatorId, ...otherUserIds], rng, layout);
  const [game] = await db
    .insert(games)
    .values({
      createdBy: creatorId,
      layout: randomBoard ? (layout as (Premium | null)[][]) : null,
      board: state.board,
      bag: state.bag,
      turnSeat: state.turnSeat,
      moveCount: 0,
    })
    .returning({ id: games.id });
  await db.insert(gamePlayers).values(
    state.players.map((p) => ({ gameId: game!.id, seat: p.seat, userId: p.userId, rack: p.rack })),
  );
  return game!.id;
}

/**
 * Locks the game, runs an engine action for the given user, and saves the result.
 * `action` receives the current state and the user's seat.
 */
export async function runGameAction(
  db: Db,
  gameId: string,
  userId: string,
  action: (state: GameState, seat: number) => ActionResult,
  now = new Date(),
): Promise<ActionResult> {
  const loaded = await loadState(db, gameId, true);
  if (!loaded) throw new GameError("Game not found.");
  const me = loaded.state.players.find((p) => p.userId === userId);
  if (!me) throw new GameError("You're not in this game.");
  const result = action(loaded.state, me.seat);
  await saveState(db, gameId, result, now);
  return result;
}

/** If the player on turn hasn't moved for TURN_TIMEOUT_DAYS, removes them from the game. Returns true if it did. */
export async function expireIfStale(db: Db, gameId: string, now = new Date()): Promise<boolean> {
  const loaded = await loadState(db, gameId, true);
  if (!loaded || loaded.state.status !== "active") return false;
  if (now.getTime() - loaded.lastMoveAt.getTime() < TURN_TIMEOUT_DAYS * DAY_MS) return false;
  await saveState(db, gameId, resign(loaded.state, loaded.state.turnSeat, "timeout"), now);
  return true;
}

// ---------------------------------------------------------------- reads (what a player is allowed to see)

export type PlayerView = {
  seat: number;
  userId: string;
  username: string;
  displayName: string;
  score: number;
  status: "active" | "resigned" | "timed_out";
  rackCount: number;
  placing: number | null;
  skipNextTurn: boolean;
};

/**
 * A word in the move log. `valid` is set once the play can no longer be challenged:
 * true if the dictionary (with agreed changes) accepts it. Unset while the play is still challengeable.
 */
export type LoggedWord = WordScore & { valid?: boolean };

export type MoveView = Omit<MoveRecord, "seat" | "words"> & {
  seat: number;
  displayName: string;
  createdAt: string;
  words?: LoggedWord[];
};

export type GameView = {
  id: string;
  status: "active" | "finished";
  layout: Layout;
  randomBoard: boolean;
  board: BoardState;
  bagCount: number;
  turnSeat: number;
  /** The viewer's seat, or null if they aren't in the game. */
  mySeat: number | null;
  myRack: Tile[];
  players: PlayerView[];
  pendingPlay: Pick<PendingPlay, "seat" | "words" | "score" | "final" | "placements"> | null;
  isMyTurn: boolean;
  canChallenge: boolean;
  canAcceptEnd: boolean;
  /** Most recent first. */
  recentMoves: MoveView[];
  lastMoveAt: string;
  /** When the player on turn can be timed out. */
  timeoutAt: string;
  /** Changes on every move; the client polls it to know when to refresh. */
  moveCount: number;
};

/**
 * The game as the given user may see it: other players' racks and the bag's contents stay hidden.
 * With `isValid`, words in plays that can no longer be challenged are marked valid or invalid.
 */
export async function getGameView(
  db: Db,
  gameId: string,
  viewerId: string,
  isValid?: (word: string) => boolean,
): Promise<GameView | null> {
  const [game] = await db.select().from(games).where(eq(games.id, gameId));
  if (!game) return null;
  const players = await db
    .select({
      seat: gamePlayers.seat,
      userId: gamePlayers.userId,
      username: users.username,
      displayName: users.displayName,
      score: gamePlayers.score,
      status: gamePlayers.status,
      rack: gamePlayers.rack,
      placing: gamePlayers.placing,
      skipNextTurn: gamePlayers.skipNextTurn,
    })
    .from(gamePlayers)
    .innerJoin(users, eq(users.id, gamePlayers.userId))
    .where(eq(gamePlayers.gameId, gameId))
    .orderBy(gamePlayers.seat);
  const me = players.find((p) => p.userId === viewerId) ?? null;
  const recent = await db
    .select({ move: moves, displayName: users.displayName })
    .from(moves)
    .innerJoin(users, eq(users.id, moves.userId))
    .where(eq(moves.gameId, gameId))
    .orderBy(desc(moves.seq))
    .limit(30);
  const seatByUser = new Map(players.map((p) => [p.userId, p.seat]));

  const active = game.status === "active";
  const pending = game.pendingPlay;
  const meActive = me?.status === "active";
  return {
    id: game.id,
    status: game.status,
    layout: game.layout ?? LAYOUT,
    randomBoard: game.layout !== null,
    board: game.board,
    bagCount: game.bag.length,
    turnSeat: game.turnSeat,
    mySeat: me?.seat ?? null,
    myRack: me?.rack ?? [],
    players: players.map(({ rack, ...p }) => ({ ...p, rackCount: rack.length })),
    pendingPlay: pending
      ? { seat: pending.seat, words: pending.words, score: pending.score, final: pending.final, placements: pending.placements }
      : null,
    isMyTurn: active && meActive && game.turnSeat === me!.seat && !pending?.final,
    canChallenge: active && meActive && !!pending && pending.seat !== me!.seat,
    canAcceptEnd: active && meActive && !!pending?.final && pending.seat !== me!.seat,
    recentMoves: recent.map(({ move, displayName }) => ({
      seq: move.seq,
      seat: seatByUser.get(move.userId) ?? -1,
      type: move.type,
      placements: move.placements ?? undefined,
      words: move.words?.map((w) =>
        isValid && move.seq !== pending?.moveSeq ? { ...w, valid: isValid(w.word) } : { ...w },
      ),
      score: move.score,
      usedAllTiles: move.usedAllTiles,
      targetSeq: move.targetSeq ?? undefined,
      invalidWords: move.invalidWords ?? undefined,
      exchangedCount: move.exchangedCount ?? undefined,
      displayName,
      createdAt: move.createdAt.toISOString(),
    })),
    lastMoveAt: game.lastMoveAt.toISOString(),
    timeoutAt: new Date(game.lastMoveAt.getTime() + TURN_TIMEOUT_DAYS * DAY_MS).toISOString(),
    moveCount: game.moveCount,
  };
}

export type GameSummary = {
  id: string;
  status: "active" | "finished";
  isMyTurn: boolean;
  lastMoveAt: Date;
  players: { userId: string; displayName: string; score: number; placing: number | null; isTurn: boolean }[];
};

/** The user's games, active first, most recently played first. */
export async function listGames(db: Db, userId: string): Promise<GameSummary[]> {
  const mine = await db
    .select({ gameId: gamePlayers.gameId })
    .from(gamePlayers)
    .where(eq(gamePlayers.userId, userId));
  if (mine.length === 0) return [];
  const ids = mine.map((m) => m.gameId);
  const rows = await db
    .select({
      gameId: games.id,
      status: games.status,
      turnSeat: games.turnSeat,
      lastMoveAt: games.lastMoveAt,
      seat: gamePlayers.seat,
      userId: gamePlayers.userId,
      displayName: users.displayName,
      score: gamePlayers.score,
      placing: gamePlayers.placing,
      playerStatus: gamePlayers.status,
    })
    .from(games)
    .innerJoin(gamePlayers, eq(gamePlayers.gameId, games.id))
    .innerJoin(users, eq(users.id, gamePlayers.userId))
    .where(inArray(games.id, ids))
    .orderBy(desc(games.lastMoveAt), gamePlayers.seat);

  const byGame = new Map<string, GameSummary>();
  for (const r of rows) {
    let g = byGame.get(r.gameId);
    if (!g) {
      g = { id: r.gameId, status: r.status, isMyTurn: false, lastMoveAt: r.lastMoveAt, players: [] };
      byGame.set(r.gameId, g);
    }
    const isTurn = r.status === "active" && r.seat === r.turnSeat;
    g.players.push({ userId: r.userId, displayName: r.displayName, score: r.score, placing: r.placing, isTurn });
    // Includes waiting to accept or challenge a final play: either way, it's on this player.
    if (isTurn && r.userId === userId && r.playerStatus === "active") g.isMyTurn = true;
  }
  return [...byGame.values()].sort(
    (a, b) =>
      Number(b.status === "active") - Number(a.status === "active") ||
      Number(b.isMyTurn) - Number(a.isMyTurn) ||
      b.lastMoveAt.getTime() - a.lastMoveAt.getTime(),
  );
}

/**
 * A short fingerprint of the user's games list. It changes whenever one of their games
 * is created, moves on, or ends; the home page polls it to know when to refresh.
 */
export async function homeVersion(db: Db, userId: string): Promise<string> {
  const [rows, votes] = await Promise.all([
    db
      .select({ id: games.id, moveCount: games.moveCount, status: games.status })
      .from(gamePlayers)
      .innerJoin(games, eq(games.id, gamePlayers.gameId))
      .where(eq(gamePlayers.userId, userId))
      .orderBy(games.id),
    gamesNeedingMyVote(db, userId),
  ]);
  const text = rows.map((r) => `${r.id}:${r.moveCount}:${r.status}:${votes.has(r.id) ? "v" : ""}`).join(",");
  return createHash("sha1").update(text).digest("base64url").slice(0, 16);
}

/** The game screen's polling version: changes on every move, proposal and vote. */
export function gameVersion(moveCount: number, proposalsTag: string): string {
  return proposalsTag ? `${moveCount}:${proposalsTag}` : String(moveCount);
}

/** How many active games the user is in, other than `exceptGameId`. */
export async function otherActiveGameCount(db: Db, userId: string, exceptGameId: string): Promise<number> {
  const rows = await db
    .select({ id: games.id })
    .from(gamePlayers)
    .innerJoin(games, eq(games.id, gamePlayers.gameId))
    .where(and(eq(gamePlayers.userId, userId), eq(games.status, "active"), ne(games.id, exceptGameId)));
  return rows.length;
}

/** The other players in a game, for "rematch". */
export async function gamePlayerIds(db: Db, gameId: string): Promise<string[]> {
  const rows = await db.select({ userId: gamePlayers.userId }).from(gamePlayers).where(eq(gamePlayers.gameId, gameId));
  return rows.map((r) => r.userId);
}

export type { Placement };

// ---------------------------------------------------------------- statistics (R11)

async function statsGamesFor(db: Db, gameIds: string[]): Promise<StatsGame[]> {
  if (gameIds.length === 0) return [];
  const rows = await db
    .select({
      gameId: gamePlayers.gameId,
      userId: gamePlayers.userId,
      placing: gamePlayers.placing,
      score: gamePlayers.score,
      status: games.status,
    })
    .from(gamePlayers)
    .innerJoin(games, eq(games.id, gamePlayers.gameId))
    .where(inArray(gamePlayers.gameId, gameIds));
  const byGame = new Map<string, StatsGame>();
  for (const r of rows) {
    const g = byGame.get(r.gameId) ?? { gameId: r.gameId, finished: r.status === "finished", players: [] };
    g.players.push({ userId: r.userId, placing: r.placing, score: r.score });
    byGame.set(r.gameId, g);
  }
  return [...byGame.values()];
}

/** Detailed statistics for one player, from every game they've been in. */
export async function getPlayerStats(db: Db, userId: string): Promise<PlayerStats> {
  const mine = await db.select({ gameId: gamePlayers.gameId }).from(gamePlayers).where(eq(gamePlayers.userId, userId));
  const ids = mine.map((m) => m.gameId);
  if (ids.length === 0) return computeStats(userId, [], []);
  const [statsGames, statsMoves] = await Promise.all([
    statsGamesFor(db, ids),
    db
      .select({
        gameId: moves.gameId,
        seq: moves.seq,
        userId: moves.userId,
        type: moves.type,
        score: moves.score,
        words: moves.words,
        usedAllTiles: moves.usedAllTiles,
        targetSeq: moves.targetSeq,
      })
      .from(moves)
      .where(inArray(moves.gameId, ids)),
  ]);
  return computeStats(userId, statsGames, statsMoves);
}

/** Win/loss/draw results for everyone, from finished games. */
export async function getLeaderboard(db: Db): Promise<LeaderboardRow[]> {
  const finished = await db.select({ id: games.id }).from(games).where(eq(games.status, "finished"));
  return leaderboard(await statsGamesFor(db, finished.map((g) => g.id)));
}
