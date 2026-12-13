import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";
import { isAdmin } from "@/lib/config";

import { SESSION_COOKIE as COOKIE, SESSION_DAYS } from "./cookie";
const DAY_MS = 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type CurrentUser = { id: string; username: string; displayName: string; isAdmin: boolean };

/** Creates a session and sets the cookie. Call only from a server action or route handler. */
export async function startSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * DAY_MS);
  await db().insert(sessions).values({ id: hashToken(token), userId, expiresAt });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/** Deletes the current session and its cookie. Call only from a server action or route handler. */
export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db().delete(sessions).where(eq(sessions.id, hashToken(token)));
  jar.delete(COOKIE);
}

/** The logged-in user, or null. Cached per request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const id = hashToken(token);
  const [row] = await db()
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .limit(1);
  if (!row || row.expiresAt.getTime() < Date.now()) return null;

  // Rolling expiry: push the server-side expiry forward at most once a day.
  // The cookie's own expiry is pushed forward on every request by src/proxy.ts.
  const newExpiry = Date.now() + SESSION_DAYS * DAY_MS;
  if (newExpiry - row.expiresAt.getTime() > DAY_MS) {
    await db().update(sessions).set({ expiresAt: new Date(newExpiry) }).where(eq(sessions.id, id));
  }

  return { id: row.id, username: row.username, displayName: row.displayName, isAdmin: isAdmin(row.username) };
});
