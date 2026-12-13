/** Usernames with admin rights (can reset passwords, revoke dictionary changes). */
export const ADMIN_USERNAMES: readonly string[] = ["anthony"];

export const isAdmin = (username: string) => ADMIN_USERNAMES.includes(username);

/** A game player who hasn't moved for this long can be timed out. */
export const TURN_TIMEOUT_DAYS = 14;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
