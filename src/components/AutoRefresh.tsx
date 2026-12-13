"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Keeps a server-rendered page up to date: polls `endpoint` (which returns `{ version }`) while the
 * page is visible, and right away when the user comes back to it, and refreshes the page when the
 * version differs from the one it was rendered with.
 */
export function AutoRefresh({ endpoint, version, intervalMs }: { endpoint: string; version: string; intervalMs: number }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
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
    const timer = setInterval(check, intervalMs);
    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [endpoint, version, intervalMs, router]);
  return null;
}
