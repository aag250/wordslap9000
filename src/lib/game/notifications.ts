/**
 * Which push notifications a game action should send, and their text. Pure: the actions call this,
 * and src/lib/push.ts delivers the result. Nobody is notified about their own action.
 */
import type { GameState, MoveRecord } from "./engine.ts";

export type Notice = {
  userId: string;
  title: string;
  body: string;
  /** Opened when the notification is tapped. */
  url: string;
  /** Notifications with the same tag replace each other: one per game. */
  tag: string;
};

const wordsOf = (m: { words?: { word: string }[] }) => (m.words ?? []).map((w) => w.word).join(", ");

/** Notices for a move (play, pass, exchange, challenge, accept, resign) made by `actorUserId`. */
export function gameNotices(
  gameId: string,
  before: GameState,
  after: GameState,
  moves: MoveRecord[],
  actorUserId: string,
  nameOf: (userId: string) => string,
): Notice[] {
  const url = `/game/${gameId}`;
  const tag = `game-${gameId}`;
  const userAt = (seat: number) => after.players.find((p) => p.seat === seat)!.userId;
  const actor = nameOf(actorUserId);
  const notices = new Map<string, Notice>();
  const add = (userId: string, title: string, body: string) => {
    if (userId === actorUserId) return;
    const earlier = notices.get(userId);
    // A second notice for the same person joins the first (whose title, the more specific one, stays).
    notices.set(userId, earlier ? { ...earlier, body: `${earlier.body} ${body}` } : { userId, title, body, url, tag });
  };

  // The game ended: tell everyone else how it went.
  if (before.status === "active" && after.status === "finished") {
    const winners = after.players.filter((p) => p.placing === 1);
    const scores = [...after.players].sort((a, b) => b.score - a.score).map((p) => String(p.score).replace("-", "−")).join(" to ");
    for (const p of after.players) {
      const result =
        p.placing === 1
          ? winners.length > 1
            ? `You tied for first (${scores}).`
            : `You won ${scores}!`
          : `${winners.map((w) => nameOf(w.userId)).join(" and ")} ${winners.length > 1 ? "tied" : "won"} (${scores}).`;
      add(p.userId, "Game over", result);
    }
    return [...notices.values()];
  }

  // A challenge: tell whoever made the challenged play.
  const challenged = before.pendingPlay;
  for (const m of moves) {
    if (!challenged || (m.type !== "challenge_won" && m.type !== "challenge_lost")) continue;
    const word = wordsOf(challenged);
    add(
      userAt(challenged.seat),
      m.type === "challenge_won" ? "Play challenged" : "Challenge failed",
      m.type === "challenge_won"
        ? `${actor} challenged ${word}: it stays on the board, but ${actor} gets its points.`
        : `${actor} challenged ${word}: it stands, and ${actor} loses a turn.`,
    );
  }

  // Someone went out: the others must accept or challenge.
  if (after.status === "active" && after.pendingPlay?.final && before.pendingPlay?.moveSeq !== after.pendingPlay.moveSeq) {
    for (const p of after.players) {
      if (p.status === "active" && p.seat !== after.pendingPlay.seat) {
        add(p.userId, "Challenge or accept?", `${actor} went out with ${wordsOf(after.pendingPlay)}.`);
      }
    }
    return [...notices.values()];
  }

  // The turn passed to someone else.
  if (after.status === "active" && after.turnSeat !== before.turnSeat) {
    const main = moves.find((m) => ["play", "pass", "exchange", "resign"].includes(m.type));
    const what =
      main?.type === "play"
        ? `${actor} played ${wordsOf(main)} for ${main.score}.`
        : main?.type === "pass"
          ? `${actor} passed.`
          : main?.type === "exchange"
            ? `${actor} exchanged ${main.exchangedCount ?? "some"} tile${main.exchangedCount === 1 ? "" : "s"}.`
            : main?.type === "resign"
              ? `${actor} resigned.`
              : "";
    add(userAt(after.turnSeat), "Your turn", `${what} It's your turn.`.trim());
  }
  return [...notices.values()];
}

export function newGameNotices(gameId: string, creatorName: string, otherUserIds: string[]): Notice[] {
  return otherUserIds.map((userId) => ({
    userId,
    title: "New game",
    body: `${creatorName} started a game with you.`,
    url: `/game/${gameId}`,
    tag: `game-${gameId}`,
  }));
}

export function proposalNotices(
  gameId: string,
  proposerName: string,
  word: string,
  action: "add" | "remove",
  voterIds: string[],
): Notice[] {
  return voterIds.map((userId) => ({
    userId,
    title: "Dictionary vote",
    body: `${proposerName} proposes ${action === "add" ? "adding" : "removing"} ${word}. Your vote is needed.`,
    url: `/game/${gameId}`,
    tag: `vote-${gameId}`,
  }));
}
