// Applies pending Drizzle migrations. Runs before every build.
// Skips (without failing the build) when DATABASE_URL is not set, e.g. before Neon is connected.
const url = process.env.DATABASE_URL;
if (!url) {
  console.warn("[migrate] DATABASE_URL not set; skipping migrations.");
  process.exit(0);
}

const migrationsFolder = "./drizzle";
if (/@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  // Local Postgres for development.
  const { default: pg } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const pool = new pg.Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder });
  await pool.end();
} else {
  const { neon } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-http");
  const { migrate } = await import("drizzle-orm/neon-http/migrator");
  await migrate(drizzle(neon(url)), { migrationsFolder });
}
console.log("[migrate] migrations applied.");
