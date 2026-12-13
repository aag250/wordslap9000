import { eq } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { games } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

/** Polled by the game screen: returns the move count, which changes whenever anyone moves. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await getCurrentUser())) return new Response(null, { status: 401 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response(null, { status: 404 });
  const [row] = await db().select({ moveCount: games.moveCount }).from(games).where(eq(games.id, id));
  if (!row) return new Response(null, { status: 404 });
  return Response.json({ version: String(row.moveCount) }, { headers: { "cache-control": "no-store" } });
}
