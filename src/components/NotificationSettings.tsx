"use client";

import { useEffect, useState, useTransition } from "react";
import { deletePushSubscription, savePushSubscription, sendTestNotification } from "@/app/settings/actions";

type Status = "loading" | "unsupported" | "denied" | "off" | "on";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Turns push notifications on or off for this device (O4). */
export function NotificationSettings({ publicKey }: { publicKey: string | null }) {
  const [status, setStatus] = useState<Status>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    (async () => {
      if (!supported()) return setStatus("unsupported");
      if (Notification.permission === "denied") return setStatus("denied");
      const sub = await currentSubscription();
      if (sub) {
        // Re-save in case the server lost it (or another account used this device before).
        await savePushSubscription(sub.toJSON());
        setStatus("on");
      } else setStatus("off");
    })().catch(() => setStatus("off"));
  }, []);

  const turnOn = () =>
    startTransition(async () => {
      setMessage(null);
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setStatus(permission === "denied" ? "denied" : "off");
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        const sub =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey!) }));
        const result = await savePushSubscription(sub.toJSON());
        if (result.error) {
          setMessage(result.error);
          return;
        }
        setStatus("on");
        setMessage("Notifications are on for this device.");
      } catch (e) {
        setMessage(`Couldn't turn on notifications: ${e instanceof Error ? e.message : String(e)}`);
      }
    });

  const turnOff = () =>
    startTransition(async () => {
      setMessage(null);
      const sub = await currentSubscription();
      if (sub) {
        await deletePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      setStatus("off");
      setMessage("Notifications are off for this device.");
    });

  const test = () =>
    startTransition(async () => {
      const { sent } = await sendTestNotification();
      setMessage(sent > 0 ? `Sent a test notification to ${sent} device${sent === 1 ? "" : "s"}.` : "Nothing was sent.");
    });

  return (
    <section className="card stack notification-settings">
      <h2>Notifications</h2>
      {!publicKey ? (
        <p className="hint">Notifications aren&apos;t set up on this server.</p>
      ) : status === "loading" ? (
        <p className="hint">Checking…</p>
      ) : status === "unsupported" ? (
        <p className="hint">
          This browser can&apos;t receive notifications. On an iPhone, add wordslap to the home screen first (Share →
          Add to Home Screen) and open it from there.
        </p>
      ) : status === "denied" ? (
        <p className="hint">
          Notifications are blocked for wordslap. Allow them in the browser&apos;s or phone&apos;s site settings, then
          reload this page.
        </p>
      ) : (
        <>
          <p className="hint">
            Get a notification when it&apos;s your turn, someone starts a game with you, your play is challenged, a game
            ends, or a dictionary change needs your vote. This setting is for this device only.
          </p>
          <div className="row">
            {status === "on" ? (
              <>
                <button type="button" onClick={turnOff} disabled={pending}>Turn off</button>
                <button type="button" className="secondary" onClick={test} disabled={pending}>Send a test</button>
              </>
            ) : (
              <button type="button" onClick={turnOn} disabled={pending}>Turn on notifications</button>
            )}
          </div>
        </>
      )}
      {message && <p className="hint" role="status">{message}</p>}
    </section>
  );
}
