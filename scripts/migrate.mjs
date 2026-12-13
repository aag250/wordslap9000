// Applies pending Drizzle migrations. Runs before every build.
// Skips (without failing the build) when DATABASE_URL is not set, e.g. before Neon is connected.
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";

const url = process.env.DATABASE_URL;
if (!url) {
  console.warn("[migrate] DATABASE_URL not set; skipping migrations.");
  process.exit(0);
}

await migrate(drizzle(neon(url)), { migrationsFolder: "./drizzle" });
console.log("[migrate] migrations applied.");
