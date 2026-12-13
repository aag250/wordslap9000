/**
 * Player statistics (R11), worked out from the stored, never-changed move records and final placings.
 * Pure functions: the store loads the rows, this adds them up.
 *
 * - Results (wins, losses, draws, scores) come from finished games. A win is an outright first place;
 *   sharing first place is a draw; anything else (including resigning or timing out) is a loss.
 * - Against one opponent, whoever placed higher wins that game; equal placings are a draw.
 * - Play statistics count plays in any game, except plays that were challenged off.
 * - Points per turn: points from plays that stood, divided by the player's turns (plays, including ones
 *   challenged off, exchanges, passes and lost turns).
 */
import type { WordScore } from "./engine.ts";

export type StatsGamePlayer = { userId: string; placing: number | null; score: number };
export type StatsGame = { gameId: string; finished: boolean; players: StatsGamePlayer[] };
export type StatsMove = {
  gameId: string;
  seq: number;
  userId: string;
  type: string;
  score: number;
  words: WordScore[] | null;
  usedAllTiles: boolean;
  targetSeq: number | null;
};

export type Record3 = { wins: number; losses: number; draws: number };
export type OpponentRecord = Record3 & { userId: string; games: number };

export type PlayerStats = {
  /** Finished games. */
  games: number;
  results: Record3;
  averageScore: number | null;
  bestScore: number | null;
  plays: number;
  turns: number;
  points: number;
  pointsPerTurn: number | null;
  bestPlay: { words: string[]; score: number; gameId: string } | null;
  bestWord: { word: string; score: number } | null;
  longestWord: string | null;
  allTilesBonuses: number;
  challengesMade: number;
  challengesWon: number;
  /** Times this player's plays were challenged, and how many were taken back. */
  challengedPlays: number;
  playsChallengedOff: number;
  opponents: OpponentRecord[];
};

const TURN_TYPES = new Set(["play", "exchange", "pass", "skipped"]);

export function resultOf(me: StatsGamePlayer, everyone: StatsGamePlayer[]): keyof Record3 {
  if (me.placing !== 1) return "losses";
  return everyone.filter((p) => p.placing === 1).length > 1 ? "draws" : "wins";
}

/** Stats for one player, given every game they were in and every move in those games. */
export function computeStats(userId: string, games: StatsGame[], moves: StatsMove[]): PlayerStats {
  const results: Record3 = { wins: 0, losses: 0, draws: 0 };
  const opponents = new Map<string, OpponentRecord>();
  const finalScores: number[] = [];

  for (const g of games) {
    if (!g.finished) continue;
    const me = g.players.find((p) => p.userId === userId);
    if (!me) continue;
    results[resultOf(me, g.players)]++;
    finalScores.push(me.score);
    for (const other of g.players) {
      if (other.userId === userId) continue;
      const rec = opponents.get(other.userId) ?? { userId: other.userId, games: 0, wins: 0, losses: 0, draws: 0 };
      rec.games++;
      const mine = me.placing ?? Infinity;
      const theirs = other.placing ?? Infinity;
      if (mine < theirs) rec.wins++;
      else if (mine > theirs) rec.losses++;
      else rec.draws++;
      opponents.set(other.userId, rec);
    }
  }

  // Plays that a successful challenge took back, by game and seq.
  const key = (gameId: string, seq: number) => `${gameId}:${seq}`;
  const challengedOff = new Set<string>();
  const challenged = new Set<string>();
  for (const m of moves) {
    if (m.targetSeq === null) continue;
    challenged.add(key(m.gameId, m.targetSeq));
    if (m.type === "challenge_won") challengedOff.add(key(m.gameId, m.targetSeq));
  }

  let plays = 0;
  let turns = 0;
  let points = 0;
  let allTilesBonuses = 0;
  let bestPlay: PlayerStats["bestPlay"] = null;
  let bestWord: PlayerStats["bestWord"] = null;
  let longestWord: string | null = null;
  let challengesMade = 0;
  let challengesWon = 0;
  let challengedPlays = 0;
  let playsChallengedOff = 0;

  for (const m of moves) {
    if (m.userId !== userId) continue;
    if (TURN_TYPES.has(m.type)) turns++;
    if (m.type === "challenge_won" || m.type === "challenge_lost") {
      challengesMade++;
      if (m.type === "challenge_won") challengesWon++;
    }
    if (m.type !== "play") continue;
    const k = key(m.gameId, m.seq);
    if (challenged.has(k)) challengedPlays++;
    if (challengedOff.has(k)) {
      playsChallengedOff++;
      continue;
    }
    plays++;
    points += m.score;
    if (m.usedAllTiles) allTilesBonuses++;
    const words = m.words ?? [];
    if (!bestPlay || m.score > bestPlay.score) bestPlay = { words: words.map((w) => w.word), score: m.score, gameId: m.gameId };
    for (const w of words) {
      if (!bestWord || w.score > bestWord.score) bestWord = { word: w.word, score: w.score };
      if (!longestWord || w.word.length > longestWord.length) longestWord = w.word;
    }
  }

  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    games: finalScores.length,
    results,
    averageScore: finalScores.length ? round1(finalScores.reduce((a, b) => a + b, 0) / finalScores.length) : null,
    bestScore: finalScores.length ? Math.max(...finalScores) : null,
    plays,
    turns,
    points,
    pointsPerTurn: turns ? round1(points / turns) : null,
    bestPlay,
    bestWord,
    longestWord,
    allTilesBonuses,
    challengesMade,
    challengesWon,
    challengedPlays,
    playsChallengedOff,
    opponents: [...opponents.values()].sort((a, b) => b.games - a.games),
  };
}

export type LeaderboardRow = Record3 & { userId: string; games: number; averageScore: number | null };

/** Results for everyone, from finished games only (cheap: no moves needed). */
export function leaderboard(games: StatsGame[]): LeaderboardRow[] {
  const rows = new Map<string, LeaderboardRow & { total: number }>();
  for (const g of games) {
    if (!g.finished) continue;
    for (const p of g.players) {
      const row = rows.get(p.userId) ?? { userId: p.userId, games: 0, wins: 0, losses: 0, draws: 0, averageScore: null, total: 0 };
      row.games++;
      row[resultOf(p, g.players)]++;
      row.total += p.score;
      rows.set(p.userId, row);
    }
  }
  return [...rows.values()]
    .map(({ total, ...r }) => ({ ...r, averageScore: Math.round((total / r.games) * 10) / 10 }))
    .sort((a, b) => b.wins / b.games - a.wins / a.games || b.games - a.games);
}
