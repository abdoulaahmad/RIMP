// Chooses the database for the scripts in this folder.
//
// Local (default): REGISTRY_DATA is a folder for a local database, or "memory".
//                  Default: .registry-data
// Neon:            REGISTRY_DB=neon. Reads DATABASE_URL (pooled, for serving) and
//                  DATABASE_URL_UNPOOLED (direct, for migrations) from the
//                  environment, or from .env.local at the repository root,
//                  which `neon env pull` writes.
//
// Neon is never used unless REGISTRY_DB=neon is set, so a stray .env.local
// cannot point a local command at a hosted database by accident.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Db } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { openPglite } from "../src/pglite.ts";
import { openPostgres } from "../src/postgres.ts";

type Open = Db & { close(): Promise<void> };

export async function openDatabase(options: { migrate?: boolean } = {}): Promise<{ db: Open; applied: string[]; where: string }> {
  if (process.env.REGISTRY_DB === "neon") {
    const envFile = fileURLToPath(new URL("../../../.env.local", import.meta.url));
    if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
    const pooled = process.env.DATABASE_URL;
    const direct = process.env.DATABASE_URL_UNPOOLED ?? pooled;
    if (!pooled || !direct) throw new Error("REGISTRY_DB=neon needs DATABASE_URL. Run `neon env pull`.");
    let applied: string[] = [];
    if (options.migrate !== false) {
      // Migrations go over a direct connection, not the pooler.
      const admin = openPostgres({ connectionString: direct, max: 1 });
      try {
        applied = await migrate(admin);
      } finally {
        await admin.close();
      }
    }
    const where = `neon branch ${process.env.NEON_BRANCH ?? "(unknown)"} at ${new URL(pooled).hostname}`;
    return { db: openPostgres({ connectionString: pooled }), applied, where };
  }
  const setting = process.env.REGISTRY_DATA ?? fileURLToPath(new URL("../.registry-data", import.meta.url));
  const db = await openPglite(setting === "memory" ? undefined : setting);
  return { db, applied: options.migrate === false ? [] : await migrate(db), where: setting };
}
