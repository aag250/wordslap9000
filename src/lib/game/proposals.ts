/**
 * Dictionary changes (O3): a player proposes adding or removing a word from within a game; once every
 * player still in that game agrees, the change applies to everyone, in every game. A reject cancels the
 * proposal. The admin can revoke an agreed change.
 *
 * Relative imports with .ts extensions so Node's test runner can load this file (no server-only here).
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { dictionaryOverrideVotes, dictionaryOverrides, gamePlayers, users } from "../db/schema.ts";
import { GameError } from "./engine.ts";

export type ChangeAction = "add" | "remove";

export type Proposal = {
  id: string;
  word: string;
  action: ChangeAction;
  proposedBy: string;
  createdAt: Date;
  approvedAt: Date | null;
  revokedAt: Date | null;
  /** Display names of the players who have agreed. */
  agreed: string[];
  /** Display names of the players still to agree (empty once approved). */
  waitingFor: string[];
  /** Whether the viewer still has to agree to this proposal. */
  needsMyVote: boolean;
};

export const MIN_WORD = 2;
export const MAX_WORD = 15;

/** Players whose agreement a proposal in this game needs: everyone who hasn't resigned or timed out. */
async function voters(db: Db, gameId: string) {
  return db
    .select({ userId: gamePlayers.userId, displayName: users.displayName })
    .from(gamePlayers)
    .innerJoin(users, eq(users.id, gamePlayers.userId))
    .where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.status, "active")))
    .orderBy(gamePlayers.seat);
}

/** Marks the proposal agreed if every voter has agreed. */
async function approveIfAgreed(db: Db, overrideId: string, gameId: string) {
  const [need, votes] = await Promise.all([
    voters(db, gameId),
    db.select({ userId: dictionaryOverrideVotes.userId }).from(dictionaryOverrideVotes).where(eq(dictionaryOverrideVotes.overrideId, overrideId)),
  ]);
  const agreed = new Set(votes.map((v) => v.userId));
  if (need.every((v) => agreed.has(v.userId))) {
    await db
      .update(dictionaryOverrides)
      .set({ approvedAt: new Date() })
      .where(and(eq(dictionaryOverrides.id, overrideId), isNull(dictionaryOverrides.approvedAt)));
  }
}

async function requireVoter(db: Db, gameId: string, userId: string) {
  if (!(await voters(db, gameId)).some((v) => v.userId === userId)) {
    throw new GameError("Only players still in this game can vote on its dictionary changes.");
  }
}

/**
 * Proposes adding a word the dictionary doesn't have, or removing one it does. The proposer's own
 * agreement counts at once. `isValid` is the current dictionary.
 */
export async function proposeChange(
  db: Db,
  { gameId, userId, word, action, isValid }: { gameId: string; userId: string; word: string; action: ChangeAction; isValid: (w: string) => boolean },
): Promise<string> {
  const w = word.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(w)) throw new GameError("Words can only have letters A–Z.");
  if (w.length < MIN_WORD || w.length > MAX_WORD) throw new GameError(`Words must be ${MIN_WORD}–${MAX_WORD} letters long.`);
  if (action === "add" && isValid(w)) throw new GameError(`${w} is already in the dictionary.`);
  if (action === "remove" && !isValid(w)) throw new GameError(`${w} isn't in the dictionary.`);
  await requireVoter(db, gameId, userId);
  const [dup] = await db
    .select({ id: dictionaryOverrides.id })
    .from(dictionaryOverrides)
    .where(
      and(
        eq(dictionaryOverrides.gameId, gameId),
        eq(dictionaryOverrides.word, w),
        eq(dictionaryOverrides.action, action),
        isNull(dictionaryOverrides.approvedAt),
      ),
    );
  if (dup) throw new GameError(`Someone already proposed ${action === "add" ? "adding" : "removing"} ${w}.`);

  const [row] = await db
    .insert(dictionaryOverrides)
    .values({ word: w, action, proposedBy: userId, gameId })
    .returning({ id: dictionaryOverrides.id });
  await db.insert(dictionaryOverrideVotes).values({ overrideId: row!.id, userId });
  await approveIfAgreed(db, row!.id, gameId);
  return row!.id;
}

async function pendingProposal(db: Db, overrideId: string) {
  const [row] = await db
    .select({ gameId: dictionaryOverrides.gameId, approvedAt: dictionaryOverrides.approvedAt })
    .from(dictionaryOverrides)
    .where(eq(dictionaryOverrides.id, overrideId));
  if (!row || !row.gameId) throw new GameError("That proposal no longer exists.");
  if (row.approvedAt) throw new GameError("That change has already been agreed.");
  return { gameId: row.gameId };
}

/** Agrees to a proposal. Returns the game id. */
export async function agreeToChange(db: Db, overrideId: string, userId: string): Promise<string> {
  const { gameId } = await pendingProposal(db, overrideId);
  await requireVoter(db, gameId, userId);
  await db.insert(dictionaryOverrideVotes).values({ overrideId, userId }).onConflictDoNothing();
  await approveIfAgreed(db, overrideId, gameId);
  return gameId;
}

/** Rejects (and so cancels) a proposal. Returns the game id. */
export async function rejectChange(db: Db, overrideId: string, userId: string): Promise<string> {
  const { gameId } = await pendingProposal(db, overrideId);
  await requireVoter(db, gameId, userId);
  await db.delete(dictionaryOverrides).where(and(eq(dictionaryOverrides.id, overrideId), isNull(dictionaryOverrides.approvedAt)));
  return gameId;
}

/** Admin: undoes an agreed change. */
export async function revokeChange(db: Db, overrideId: string, adminId: string): Promise<void> {
  await db
    .update(dictionaryOverrides)
    .set({ revokedAt: new Date(), revokedBy: adminId })
    .where(and(eq(dictionaryOverrides.id, overrideId), isNull(dictionaryOverrides.revokedAt)));
}

async function describe(db: Db, rows: (typeof dictionaryOverrides.$inferSelect)[], viewerId: string): Promise<Proposal[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const gameIds = [...new Set(rows.map((r) => r.gameId).filter((g): g is string => !!g))];
  const [votes, players, names] = await Promise.all([
    db.select().from(dictionaryOverrideVotes).where(inArray(dictionaryOverrideVotes.overrideId, ids)),
    gameIds.length
      ? db
          .select({ gameId: gamePlayers.gameId, userId: gamePlayers.userId, status: gamePlayers.status, seat: gamePlayers.seat })
          .from(gamePlayers)
          .where(inArray(gamePlayers.gameId, gameIds))
          .orderBy(gamePlayers.seat)
      : [],
    db.select({ id: users.id, displayName: users.displayName }).from(users),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, n.displayName]));
  return rows.map((r) => {
    const agreedIds = votes.filter((v) => v.overrideId === r.id).map((v) => v.userId);
    const need = players.filter((p) => p.gameId === r.gameId && p.status === "active").map((p) => p.userId);
    const waiting = r.approvedAt ? [] : need.filter((u) => !agreedIds.includes(u));
    return {
      id: r.id,
      word: r.word,
      action: r.action,
      proposedBy: nameOf.get(r.proposedBy) ?? "?",
      createdAt: r.createdAt,
      approvedAt: r.approvedAt,
      revokedAt: r.revokedAt,
      agreed: agreedIds.map((u) => nameOf.get(u) ?? "?"),
      waitingFor: waiting.map((u) => nameOf.get(u) ?? "?"),
      needsMyVote: waiting.includes(viewerId),
    };
  });
}

/** Proposals made in a game, newest first: pending ones and agreed ones. */
export async function listGameProposals(db: Db, gameId: string, viewerId: string): Promise<Proposal[]> {
  const rows = await db
    .select()
    .from(dictionaryOverrides)
    .where(eq(dictionaryOverrides.gameId, gameId))
    .orderBy(desc(dictionaryOverrides.createdAt));
  return describe(db, rows, viewerId);
}

/** Every proposal and change, newest first (admin page). */
export async function listAllChanges(db: Db, viewerId: string): Promise<Proposal[]> {
  const rows = await db.select().from(dictionaryOverrides).orderBy(desc(dictionaryOverrides.createdAt));
  return describe(db, rows, viewerId);
}

/** Ids of games where a proposal is waiting for this user's agreement. */
export async function gamesNeedingMyVote(db: Db, userId: string): Promise<Set<string>> {
  const mine = await db
    .select({ gameId: gamePlayers.gameId })
    .from(gamePlayers)
    .where(and(eq(gamePlayers.userId, userId), eq(gamePlayers.status, "active")));
  if (mine.length === 0) return new Set();
  const pending = await db
    .select({ id: dictionaryOverrides.id, gameId: dictionaryOverrides.gameId })
    .from(dictionaryOverrides)
    .where(and(inArray(dictionaryOverrides.gameId, mine.map((m) => m.gameId)), isNull(dictionaryOverrides.approvedAt)));
  if (pending.length === 0) return new Set();
  const voted = await db
    .select({ overrideId: dictionaryOverrideVotes.overrideId })
    .from(dictionaryOverrideVotes)
    .where(and(eq(dictionaryOverrideVotes.userId, userId), inArray(dictionaryOverrideVotes.overrideId, pending.map((p) => p.id))));
  const votedIds = new Set(voted.map((v) => v.overrideId));
  return new Set(pending.filter((p) => !votedIds.has(p.id)).map((p) => p.gameId!));
}

/** A short tag that changes whenever a game's proposals or votes change (for the polling version). */
export async function proposalsTag(db: Db, gameId: string): Promise<string> {
  const rows = await db
    .select({ id: dictionaryOverrides.id, approvedAt: dictionaryOverrides.approvedAt, revokedAt: dictionaryOverrides.revokedAt })
    .from(dictionaryOverrides)
    .where(eq(dictionaryOverrides.gameId, gameId));
  if (rows.length === 0) return "";
  const votes = await db
    .select({ overrideId: dictionaryOverrideVotes.overrideId })
    .from(dictionaryOverrideVotes)
    .where(inArray(dictionaryOverrideVotes.overrideId, rows.map((r) => r.id)));
  const approved = rows.filter((r) => r.approvedAt).length;
  const revoked = rows.filter((r) => r.revokedAt).length;
  return `${rows.map((r) => r.id.slice(0, 4)).sort().join("")}.${votes.length}.${approved}.${revoked}`;
}
