/**
 * Admin: deleting users. Relative imports with .ts extensions so Node's test runner can load this file.
 *
 * A user is deleted together with every game they played. To keep everyone else's history and stats
 * intact, that's refused if any of those games include a player who isn't being deleted too; delete
 * players who only played each other (like test accounts) together.
 */
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "./db/index.ts";
import { dictionaryOverrideVotes, dictionaryOverrides, gamePlayers, games, users } from "./db/schema.ts";
import { GameError } from "./game/engine.ts";

/** Deletes the given users and their games. Call inside a transaction. Returns the deleted usernames. */
export async function deleteUsers(db: Db, userIds: string[], adminId: string, protectedIds: string[] = []): Promise<string[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) throw new GameError("Choose someone to delete.");
  if (ids.includes(adminId) || ids.some((id) => protectedIds.includes(id))) throw new GameError("Admin accounts can't be deleted.");
  const doomed = await db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.id, ids));
  if (doomed.length !== ids.length) throw new GameError("Unknown user.");
  const name = new Map(doomed.map((u) => [u.id, u.username]));

  // Every game any of them played, with all its players.
  const theirGames = await db.select({ gameId: gamePlayers.gameId }).from(gamePlayers).where(inArray(gamePlayers.userId, ids));
  const gameIds = [...new Set(theirGames.map((g) => g.gameId))];
  if (gameIds.length > 0) {
    const players = await db
      .select({ gameId: gamePlayers.gameId, userId: gamePlayers.userId, username: users.username })
      .from(gamePlayers)
      .innerJoin(users, eq(users.id, gamePlayers.userId))
      .where(inArray(gamePlayers.gameId, gameIds));
    const blockers = new Map<string, Set<string>>(); // deleted user -> others they played
    for (const g of gameIds) {
      const inGame = players.filter((p) => p.gameId === g);
      const others = inGame.filter((p) => !name.has(p.userId)).map((p) => p.username);
      if (others.length === 0) continue;
      for (const p of inGame.filter((p) => name.has(p.userId))) {
        const set = blockers.get(p.username) ?? new Set();
        for (const o of others) set.add(o);
        blockers.set(p.username, set);
      }
    }
    if (blockers.size > 0) {
      const detail = [...blockers].map(([u, others]) => `${u} has played with ${[...others].join(", ")}`).join("; ");
      throw new GameError(`Can't delete: ${detail}. Deleting would change their game history.`);
    }
    await db.delete(games).where(inArray(games.id, gameIds)); // players and moves go with them
  }

  // Dictionary changes: drop their votes and pending proposals; agreed changes stay, credited to the admin.
  await db.delete(dictionaryOverrideVotes).where(inArray(dictionaryOverrideVotes.userId, ids));
  await db.delete(dictionaryOverrides).where(and(inArray(dictionaryOverrides.proposedBy, ids), isNull(dictionaryOverrides.approvedAt)));
  await db
    .update(dictionaryOverrides)
    .set({ proposedBy: adminId })
    .where(and(inArray(dictionaryOverrides.proposedBy, ids), isNotNull(dictionaryOverrides.approvedAt)));
  await db.update(dictionaryOverrides).set({ revokedBy: adminId }).where(inArray(dictionaryOverrides.revokedBy, ids));

  await db.delete(users).where(inArray(users.id, ids)); // sessions and friendships go with them
  return doomed.map((u) => u.username).sort();
}
