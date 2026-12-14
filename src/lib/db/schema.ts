import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { PendingPlay, WordScore } from "../game/engine.ts";
import type { Premium } from "../game/board.ts";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- Accounts ----------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Stored lowercase; unique login name. */
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the session token held in the cookie (the raw token is never stored). */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const friendships = pgTable(
  "friendships",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendId: uuid("friend_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.friendId] })],
);

// ---------- Games ----------

export const gameStatus = pgEnum("game_status", ["active", "finished"]);
export const playerStatus = pgEnum("player_status", ["active", "resigned", "timed_out"]);
export const moveType = pgEnum("move_type", [
  "play",
  "exchange",
  "pass",
  "challenge_won", // the challenger was right: the challenged play was taken back
  "challenge_lost", // the challenger was wrong: they lose their next turn
  "skipped", // a turn lost to a challenge penalty
  "resign",
  "timeout",
  "end_adjustment", // unplayed-tile adjustments when the game ends
]);

/** A tile on the board or in a rack. `letter` is "?" for an unassigned blank. */
export type Tile = { letter: string; blank: boolean };
/** A tile placed at a board position. For blanks, `letter` is the letter the player chose. */
export type Placement = { row: number; col: number; letter: string; blank: boolean };
/** 15×15 grid; null = empty square. */
export type BoardState = (Tile | null)[][];

export const games = pgTable(
  "games",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: gameStatus("status").notNull().default("active"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    board: jsonb("board").$type<BoardState>().notNull(),
    /** Premium squares of a randomly laid-out board; null for the standard layout. */
    layout: jsonb("layout").$type<(Premium | null)[][]>(),
    bag: jsonb("bag").$type<Tile[]>().notNull(),
    /** Seat number (0-based) whose turn it is. */
    turnSeat: integer("turn_seat").notNull().default(0),
    consecutiveScoreless: integer("consecutive_scoreless").notNull().default(0),
    /** The most recent play, which may still be challenged until the next player moves. */
    pendingPlay: jsonb("pending_play").$type<PendingPlay>(),
    /** Number of moves recorded; the next move's seq is moveCount + 1. */
    moveCount: integer("move_count").notNull().default(0),
    lastMoveAt: timestamp("last_move_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("games_status_idx").on(t.status)],
);

export const gamePlayers = pgTable(
  "game_players",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    seat: integer("seat").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    rack: jsonb("rack").$type<Tile[]>().notNull(),
    score: integer("score").notNull().default(0),
    status: playerStatus("status").notNull().default("active"),
    /** Set when this player lost a challenge; their next turn is skipped. */
    skipNextTurn: boolean("skip_next_turn").notNull().default(false),
    /** Final placing (1 = winner; ties share a placing). Set when the game ends. */
    placing: integer("placing"),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.seat] }),
    uniqueIndex("game_players_game_user_idx").on(t.gameId, t.userId),
    index("game_players_user_idx").on(t.userId),
  ],
);

/**
 * Every action in a game, stored once and never changed. Player statistics are computed from this table.
 */
export const moves = pgTable(
  "moves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** Order within the game, starting at 1. */
    seq: integer("seq").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    type: moveType("type").notNull(),
    placements: jsonb("placements").$type<Placement[]>(),
    /** Every word formed by a play, with its score. */
    words: jsonb("words").$type<WordScore[]>(),
    /** Points gained (or lost, if negative) by this move. */
    score: integer("score").notNull().default(0),
    usedAllTiles: boolean("used_all_tiles").notNull().default(false),
    /** For challenges: seq of the move that was challenged. */
    targetSeq: integer("target_seq"),
    /** For challenges: the words that were not in the dictionary. */
    invalidWords: jsonb("invalid_words").$type<string[]>(),
    /** For exchanges: how many tiles were swapped. */
    exchangedCount: integer("exchanged_count"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("moves_game_seq_idx").on(t.gameId, t.seq),
    index("moves_user_idx").on(t.userId),
  ],
);

// ---------- Dictionary changes (O3) ----------

export const overrideAction = pgEnum("override_action", ["add", "remove"]);

/**
 * Changes to the base word list, agreed by every player in the game where they were proposed.
 * Apply to everyone. Revoked (not deleted) to undo.
 */
export const dictionaryOverrides = pgTable(
  "dictionary_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    word: text("word").notNull(),
    action: overrideAction("action").notNull(),
    proposedBy: uuid("proposed_by")
      .notNull()
      .references(() => users.id),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "set null" }),
    /** Null until every player in the game has agreed. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index("dictionary_overrides_word_idx").on(t.word)],
);

export const dictionaryOverrideVotes = pgTable(
  "dictionary_override_votes",
  {
    overrideId: uuid("override_id")
      .notNull()
      .references(() => dictionaryOverrides.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.overrideId, t.userId] })],
);

/** A device (browser or installed app) that has turned on push notifications for a user. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The push service URL for this device; unique per device and browser. */
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_idx").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);
