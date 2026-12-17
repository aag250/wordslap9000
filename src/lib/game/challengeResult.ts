/**
 * The outcome of a challenge, for showing on the game screen until the next real move (play, pass,
 * exchange, resign, timeout). Pure: works from the move log in a GameView.
 */
import type { Placement } from "../db/schema.ts";
import type { MoveView } from "./store.ts";

export type ChallengeResult = {
  /** "won": the challenger was right (the word stays, its points go to the challenger). "lost": the play stands. */
  outcome: "won" | "lost";
  challengerSeat: number;
  /** Whoever made the challenged play. */
  challengedSeat: number;
  /** The words of the challenged play. */
  words: string[];
  /** The words that were not allowed (empty if the challenge failed). */
  invalidWords: string[];
  /** The challenged play's score: the challenger's gain if they won. */
  points: number;
  /** Squares the challenged play covered. */
  placements: Placement[];
};

/** `moves` is most recent first. Returns null if no challenge has happened since the last real move. */
export function latestChallenge(moves: MoveView[]): ChallengeResult | null {
  for (const m of moves) {
    if (m.type === "challenge_won" || m.type === "challenge_lost") {
      const target = moves.find((t) => t.seq === m.targetSeq);
      if (!target) return null;
      return {
        outcome: m.type === "challenge_won" ? "won" : "lost",
        challengerSeat: m.seat,
        challengedSeat: target.seat,
        words: (target.words ?? []).map((w) => w.word),
        invalidWords: m.invalidWords ?? [],
        points: target.score,
        placements: target.placements ?? [],
      };
    }
    if (m.type !== "skipped" && m.type !== "end_adjustment") return null;
  }
  return null;
}
