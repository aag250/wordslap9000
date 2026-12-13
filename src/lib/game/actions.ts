"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { MAX_PLAYERS, MIN_PLAYERS } from "@/lib/config";
import { db, withTransaction } from "@/lib/db";
import { friendships, users } from "@/lib/db/schema";
import { loadWordChecker } from "./dictionary";
import { GameError, acceptEnd, challenge, exchange, pass, play, resign, type ActionResult, type GameState } from "./engine";
import { createGame, gamePlayerIds, otherActiveGameCount, runGameAction } from "./store";

export type ActionState = { error?: string; message?: string; goHome?: boolean } | undefined;

async function requireUser() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  return me;
}

/** Runs a game action for the logged-in user; turns rule violations into an error message. */
async function gameAction(
  gameId: string,
  fn: (state: GameState, seat: number, isValid: (w: string) => boolean) => ActionResult,
  { needsDictionary = false, endsTurn = false } = {},
): Promise<ActionState> {
  const me = await requireUser();
  if (!z.uuid().safeParse(gameId).success) return { error: "Game not found." };
  try {
    const isValid = needsDictionary ? await loadWordChecker(db()) : () => true;
    const result = await withTransaction((tx) => runGameAction(tx, gameId, me.id, (s, seat) => fn(s, seat, isValid)));
    revalidatePath(`/game/${gameId}`);
    const last = result.moves.find((m) => m.type === "challenge_won" || m.type === "challenge_lost");
    if (last?.type === "challenge_won") return { message: `Challenge successful: ${last.invalidWords!.join(", ")} not allowed.` };
    if (last?.type === "challenge_lost") return { message: "Challenge failed: every word is valid. You lose a turn." };
    // After finishing a turn, go back to the games list if other games are waiting.
    if (endsTurn && (await otherActiveGameCount(db(), me.id, gameId)) > 0) {
      revalidatePath("/");
      return { goHome: true };
    }
    return undefined;
  } catch (e) {
    if (e instanceof GameError) return { error: e.message };
    throw e;
  }
}

const placementsSchema = z
  .array(
    z.object({
      row: z.number().int().min(0).max(14),
      col: z.number().int().min(0).max(14),
      letter: z.string().regex(/^[A-Z]$/),
      blank: z.boolean(),
    }),
  )
  .min(1)
  .max(7);

export async function playAction(gameId: string, placements: unknown): Promise<ActionState> {
  const parsed = placementsSchema.safeParse(placements);
  if (!parsed.success) return { error: "Invalid tile placement." };
  return gameAction(gameId, (s, seat) => play(s, seat, parsed.data), { endsTurn: true });
}

export async function exchangeAction(gameId: string, letters: unknown): Promise<ActionState> {
  const parsed = z.array(z.string().regex(/^([A-Z]|\?)$/)).min(1).max(7).safeParse(letters);
  if (!parsed.success) return { error: "Choose tiles to exchange." };
  return gameAction(gameId, (s, seat) => exchange(s, seat, parsed.data), { endsTurn: true });
}

export async function passAction(gameId: string): Promise<ActionState> {
  return gameAction(gameId, (s, seat) => pass(s, seat), { endsTurn: true });
}

export async function challengeAction(gameId: string): Promise<ActionState> {
  return gameAction(gameId, (s, seat, isValid) => challenge(s, seat, isValid), { needsDictionary: true });
}

export async function acceptEndAction(gameId: string): Promise<ActionState> {
  return gameAction(gameId, (s, seat) => acceptEnd(s, seat));
}

export async function resignAction(gameId: string): Promise<ActionState> {
  return gameAction(gameId, (s, seat) => resign(s, seat));
}

// ---------------------------------------------------------------- starting games

/** Form action: start a game with the chosen friends and/or typed usernames. */
export async function newGameAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireUser();
  const typed = String(form.get("usernames") ?? "")
    .split(/[\s,]+/)
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
  const friendIds = form.getAll("friend").map(String);

  const found = typed.length
    ? await db().select({ id: users.id, username: users.username }).from(users).where(inArray(users.username, typed))
    : [];
  const missing = typed.filter((u) => !found.some((f) => f.username === u));
  if (missing.length) return { error: `No such player: ${missing.join(", ")}` };

  const others = [...new Set([...friendIds, ...found.map((f) => f.id)])].filter((id) => id !== me.id);
  if (others.length + 1 < MIN_PLAYERS) return { error: "Choose at least one opponent." };
  if (others.length + 1 > MAX_PLAYERS) return { error: `At most ${MAX_PLAYERS} players in a game.` };
  const known = await db().select({ id: users.id }).from(users).where(inArray(users.id, others));
  if (known.length !== others.length) return { error: "Unknown player." };

  const gameId = await withTransaction((tx) => createGame(tx, me.id, others));
  redirect(`/game/${gameId}`);
}

/** Start a new game with the same players as a finished one. */
export async function rematchAction(gameId: string): Promise<void> {
  const me = await requireUser();
  const players = await gamePlayerIds(db(), gameId);
  if (!players.includes(me.id)) return;
  const newId = await withTransaction((tx) => createGame(tx, me.id, players.filter((id) => id !== me.id)));
  redirect(`/game/${newId}`);
}

// ---------------------------------------------------------------- friends

export async function addFriendAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const me = await requireUser();
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  if (!username) return { error: "Enter a username." };
  const [friend] = await db().select({ id: users.id }).from(users).where(eq(users.username, username));
  if (!friend) return { error: `No such player: ${username}` };
  if (friend.id === me.id) return { error: "That's you!" };
  await db().insert(friendships).values({ userId: me.id, friendId: friend.id }).onConflictDoNothing();
  revalidatePath("/");
  return { message: `Added ${username}.` };
}

export async function removeFriendAction(friendId: string): Promise<void> {
  const me = await requireUser();
  await db().delete(friendships).where(and(eq(friendships.userId, me.id), eq(friendships.friendId, friendId)));
  revalidatePath("/");
}
