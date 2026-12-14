/**
 * Storing the devices that turned on push notifications. Relative imports with .ts extensions so
 * Node's test runner can load this file; delivery is in src/lib/push.ts.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "./db/index.ts";
import { pushSubscriptions } from "./db/schema.ts";

export type DeviceSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/** Saves (or moves to this user) a device's subscription. A device belongs to one user at a time. */
export async function saveSubscription(db: Db, userId: string, sub: DeviceSubscription): Promise<void> {
  await db
    .insert(pushSubscriptions)
    .values({ userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    });
}

/** Removes a device: the user's own, or (no userId) one the push service says is gone. */
export async function deleteSubscription(db: Db, endpoint: string, userId?: string): Promise<void> {
  await db
    .delete(pushSubscriptions)
    .where(userId ? and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)) : eq(pushSubscriptions.endpoint, endpoint));
}

export async function subscriptionsFor(db: Db, userIds: string[]) {
  if (userIds.length === 0) return [];
  return db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
}
