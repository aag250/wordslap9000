import { eq } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { games } from "@/lib/db/schema";
import { proposalsTag } from "@/lib/game/proposals";
import { gameVersion } from "@/lib/game/store";

export const dynamic = "force-dynamic";

/** Polled by the game screen: the version changes whenever anyone moves, proposes or votes. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getCurrentUser())) return new Response(null, { status: 401 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response(null, { status: 404 });
  const [row] = await db().select({ moveCount: games.moveCount }).from(games).where(eq(games.id, id));
  if (!row) return new Response(null, { status: 404 });
  const version = gameVersion(row.moveCount, await proposalsTag(db(), id));
  return Response.json({ version }, { headers: { "cache-control": "no-store" } });
}
