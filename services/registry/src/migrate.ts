import { readdirSync, readFileSync } from "node:fs";
import type { Db } from "./db.ts";

const directory = new URL("../migrations/", import.meta.url);

/** Apply every migration not yet applied, in file-name order. Safe to run repeatedly. */
export async function migrate(db: Db): Promise<string[]> {
  await db.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM schema_migrations")).map((r) => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(directory).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    const statements = readFileSync(new URL(name, directory), "utf8")
      .replace(/--.*$/gm, "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((sql) => ({ sql }));
    await db.batch([...statements, { sql: "INSERT INTO schema_migrations (name) VALUES ($1)", params: [name] }]);
    applied.push(name);
  }
  return applied;
}
