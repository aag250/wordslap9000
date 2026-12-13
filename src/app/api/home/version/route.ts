import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { homeVersion } from "@/lib/game/store";

export const dynamic = "force-dynamic";

/** Polled by the home page: changes when any of the user's games is created, moves on, or ends. */
export async function GET() {
  const me = await getCurrentUser();
  if (!me) return new Response(null, { status: 401 });
  return Response.json({ version: await homeVersion(db(), me.id) }, { headers: { "cache-control": "no-store" } });
}
