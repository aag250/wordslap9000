import { neon, Pool as NeonPool } from "@neondatabase/serverless";
import { drizzle as drizzleHttp } from "drizzle-orm/neon-http";
import { drizzle as drizzleNeonPool } from "drizzle-orm/neon-serverless";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool as PgPool } from "pg";
import * as schema from "./schema";

/** Any Drizzle Postgres database with our schema (Neon in production, local Postgres or PGlite in dev and tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

/** A plain Postgres on this machine (for local development) rather than Neon. */
const isLocal = (url: string) => /@(localhost|127\.0\.0\.1)[:/]/.test(url);

let instance: Db | undefined;
let localPool: PgPool | undefined;

/**
 * The database client for simple reads and writes.
 * Created on first use so builds don't need DATABASE_URL. It can't run transactions: use withTransaction.
 */
export function db(): Db {
  if (!instance) {
    const url = databaseUrl();
    if (isLocal(url)) {
      localPool ??= new PgPool({ connectionString: url });
      instance = drizzleNodePg(localPool, { schema }) as unknown as Db;
    } else {
      instance = drizzleHttp(neon(url), { schema }) as unknown as Db;
    }
  }
  return instance;
}

/**
 * Runs `fn` in a database transaction over a short-lived WebSocket connection,
 * so it can lock rows (SELECT ... FOR UPDATE) while it reads and writes.
 */
export async function withTransaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  const url = databaseUrl();
  if (isLocal(url)) {
    db();
    return drizzleNodePg(localPool!, { schema }).transaction((tx) => fn(tx as unknown as Db));
  }
  const pool = new NeonPool({ connectionString: url });
  try {
    return await drizzleNeonPool(pool, { schema }).transaction((tx) => fn(tx as unknown as Db));
  } finally {
    await pool.end();
  }
}
