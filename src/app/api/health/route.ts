import { sql } from "drizzle-orm";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Reports whether the database is reachable and migrated. Never exposes connection details. */
export async function GET() {
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
  if (!hasDatabaseUrl) return Response.json({ ok: false, hasDatabaseUrl }, { status: 503 });
  try {
    const result = (await db().execute(sql`select to_regclass('public.users') is not null as migrated`)) as {
      rows: { migrated?: boolean }[];
    };
    const migrated = Boolean(result.rows[0]?.migrated);
    return Response.json({ ok: migrated, hasDatabaseUrl, migrated }, { status: migrated ? 200 : 503 });
  } catch (e) {
    const code = (e as { code?: string }).code ?? (e as Error).name;
    return Response.json({ ok: false, hasDatabaseUrl, error: code }, { status: 503 });
  }
}
