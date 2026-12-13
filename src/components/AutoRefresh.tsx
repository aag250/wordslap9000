"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Stop checking after this long without any interaction, so the database can go to sleep. */
export const IDLE_MS = 5 * 60 * 1000;

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

/**
 * Keeps a server-rendered page up to date: polls `endpoint` (which returns `{ version }`) and refreshes
 * the page when the version differs from the one it was rendered with.
 *
 * Checks only while the page is visible and someone has interacted with it in the last IDLE_MS.
 * Every check touches the database, and Neon only suspends after 5 minutes with no queries at all,
 * so an abandoned open tab would otherwise keep it awake forever. Any interaction, or coming back
 * to the tab, resumes checking with an immediate check.
 */
export function AutoRefresh({ endpoint, version, intervalMs }: { endpoint: string; version: string; intervalMs: number }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let stopped = false;
    let lastActivity = Date.now();
    let isPaused = false;

    async function check() {
      if (document.hidden || stopped) return;
      try {
        const res = await fetch(endpoint, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { version: string };
        if (!stopped && data.version !== version) router.refresh();
      } catch {
        // Offline for a moment; try again next time.
      }
    }

    function tick() {
      if (document.hidden || isPaused) return;
      if (Date.now() - lastActivity >= IDLE_MS) {
        isPaused = true;
        setPaused(true);
        return;
      }
      void check();
    }

    function onActivity() {
      lastActivity = Date.now();
      if (isPaused) {
        isPaused = false;
        setPaused(false);
        void check();
      }
    }

    function onVisible() {
      if (document.hidden) return;
      // Coming back to the tab counts as activity, and always gets a fresh check.
      const wasPaused = isPaused;
      onActivity();
      if (!wasPaused) void check();
    }

    const timer = setInterval(tick, intervalMs);
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, onActivity);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [endpoint, version, intervalMs, router]);

  if (!paused) return null;
  return (
    // Tapping it is itself activity, which resumes updates.
    <button type="button" className="paused-banner">
      Updates paused · tap to resume
    </button>
  );
}
