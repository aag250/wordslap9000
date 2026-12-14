import "server-only";
import { after } from "next/server";
import webpush from "web-push";
import { db, type Db } from "@/lib/db";
import type { Notice } from "@/lib/game/notifications";
import { deleteSubscription, subscriptionsFor } from "@/lib/push-subscriptions";

/**
 * Web push delivery. Free: the browser's own push service (Google's, for Chrome on Android) carries the
 * messages, authenticated with wordslap's VAPID keys, which are set as environment variables:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (generate with `npx web-push generate-vapid-keys`)
 *   VAPID_SUBJECT (optional; defaults to the site's URL)
 * Without the keys, notifications are simply off.
 */
export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? process.env.VAPID_PUBLIC_KEY : null;
}

let configured = false;
function configure(): boolean {
  if (!vapidPublicKey()) return false;
  if (!configured) {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "https://wordslap9000.vercel.app",
      process.env.VAPID_PUBLIC_KEY!,
      process.env.VAPID_PRIVATE_KEY!,
    );
    configured = true;
  }
  return true;
}

/** Sends each notice to every device of its user. Returns how many were delivered. */
export async function sendNotices(database: Db, notices: Notice[]): Promise<number> {
  if (notices.length === 0 || !configure()) return 0;
  const subs = await subscriptionsFor(database, [...new Set(notices.map((n) => n.userId))]);
  const results = await Promise.all(
    subs.flatMap((sub) =>
      notices
        .filter((n) => n.userId === sub.userId)
        .map(async (n) => {
          try {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag }),
              // Keep for a day if the phone is offline; "high" so Android delivers it promptly.
              { TTL: 24 * 60 * 60, urgency: "high", timeout: 10_000 },
            );
            return true;
          } catch (e) {
            const status = (e as { statusCode?: number }).statusCode;
            // The device unsubscribed or the subscription expired: forget it.
            if (status === 404 || status === 410) await deleteSubscription(database, sub.endpoint);
            else console.warn("[push] send failed", status ?? e);
            return false;
          }
        }),
    ),
  );
  return results.filter(Boolean).length;
}

/** Works out and sends notices after the response has gone out, so moves aren't slowed down. */
export function notifyLater(build: () => Notice[] | Promise<Notice[]>): void {
  if (!vapidPublicKey()) return;
  after(async () => {
    try {
      await sendNotices(db(), await build());
    } catch (e) {
      console.warn("[push] notify failed", e);
    }
  });
}
