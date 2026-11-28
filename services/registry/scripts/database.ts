// Chooses the database for the scripts in this folder.
// REGISTRY_DATA is a folder for a local database, or "memory". Default: .registry-data
// (A hosted Postgres, by connection string, is added with the deployment work.)
import { fileURLToPath } from "node:url";
import { migrate } from "../src/migrate.ts";
import { openPglite } from "../src/pglite.ts";

export async function openDatabase() {
  const setting = process.env.REGISTRY_DATA ?? fileURLToPath(new URL("../.registry-data", import.meta.url));
  const db = await openPglite(setting === "memory" ? undefined : setting);
  const applied = await migrate(db);
  return { db, applied, where: setting };
}
