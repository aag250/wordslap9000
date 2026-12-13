"use server";

import { eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ADMIN_USERNAMES } from "@/lib/config";
import { db, withTransaction } from "@/lib/db";
import { sessions, users } from "@/lib/db/schema";
import { GameError } from "@/lib/game/engine";
import { deleteUsers } from "@/lib/users";
import { hashPassword, verifyPassword } from "./password";
import { endSession, getCurrentUser, startSession } from "./session";

export type FormState = { error?: string; message?: string } | undefined;

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,20}$/, "Username: 3–20 letters, numbers or underscores.");
const passwordSchema = z.string().min(6, "Password: at least 6 characters.").max(200);

export async function signup(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = z
    .object({
      username: usernameSchema,
      displayName: z.string().trim().max(30).optional(),
      password: passwordSchema,
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  const { username, password } = parsed.data;
  const displayName = parsed.data.displayName || username;
  const inserted = await db()
    .insert(users)
    .values({ username, displayName, passwordHash: await hashPassword(password) })
    .onConflictDoNothing({ target: users.username })
    .returning({ id: users.id });
  const user = inserted[0];
  if (!user) return { error: "That username is taken." };

  await startSession(user.id);
  redirect("/");
}

export async function login(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = z
    .object({ username: z.string().trim().toLowerCase(), password: z.string() })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter a username and password." };

  const [user] = await db().select().from(users).where(eq(users.username, parsed.data.username)).limit(1);
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return { error: "Wrong username or password." };
  }

  await startSession(user.id);
  redirect("/");
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/login");
}

/** Admin only: set a new password for a user and log them out everywhere. */
export async function adminResetPassword(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await getCurrentUser();
  if (!me?.isAdmin) return { error: "Not allowed." };

  const parsed = z
    .object({ username: usernameSchema, password: passwordSchema })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  const [user] = await db()
    .update(users)
    .set({ passwordHash: await hashPassword(parsed.data.password) })
    .where(eq(users.username, parsed.data.username))
    .returning({ id: users.id });
  if (!user) return { error: "No such user." };

  await db().delete(sessions).where(eq(sessions.userId, user.id));
  return { message: `Password reset for ${parsed.data.username}. Tell them the new one.` };
}

/** Admin: deletes the ticked users (`user` = user ids) and their games; see src/lib/users.ts. */
export async function adminDeleteUsers(_prev: FormState, form: FormData): Promise<FormState> {
  const me = await getCurrentUser();
  if (!me?.isAdmin) return { error: "Not allowed." };
  const ids = form.getAll("user").map(String);
  if (!ids.every((id) => z.uuid().safeParse(id).success)) return { error: "Unknown user." };
  const admins = await db().select({ id: users.id }).from(users).where(inArray(users.username, [...ADMIN_USERNAMES]));
  try {
    const deleted = await withTransaction((tx) => deleteUsers(tx, ids, me.id, admins.map((a) => a.id)));
    revalidatePath("/admin");
    return { message: `Deleted ${deleted.join(", ")}.` };
  } catch (e) {
    if (e instanceof GameError) return { error: e.message };
    throw e;
  }
}
