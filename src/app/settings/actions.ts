"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { sendNotices } from "@/lib/push";
import { deleteSubscription, saveSubscription } from "@/lib/push-subscriptions";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";

export async function setTheme(form: FormData) {
  const theme = parseTheme(String(form.get("theme") ?? ""));
  (await cookies()).set(THEME_COOKIE, theme, {
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 400 * 24 * 60 * 60,
  });
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------- push notifications

const subscriptionSchema = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

/** Turns notifications on for this device (the browser's push subscription). */
export async function savePushSubscription(subscription: unknown): Promise<{ error?: string }> {
  const me = await getCurrentUser();
  if (!me) return { error: "Log in first." };
  const parsed = subscriptionSchema.safeParse(subscription);
  if (!parsed.success || !parsed.data.endpoint.startsWith("https://")) return { error: "This browser gave an unusable subscription." };
  await saveSubscription(db(), me.id, parsed.data);
  return {};
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  const me = await getCurrentUser();
  if (!me || typeof endpoint !== "string") return;
  await deleteSubscription(db(), endpoint, me.id);
}

/** Sends a test notification to all of the user's devices. */
export async function sendTestNotification(): Promise<{ sent: number }> {
  const me = await getCurrentUser();
  if (!me) return { sent: 0 };
  const sent = await sendNotices(db(), [
    { userId: me.id, title: "wordslap", body: "Notifications are working.", url: "/settings", tag: "test" },
  ]);
  return { sent };
}
