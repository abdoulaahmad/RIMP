/** Postgres inside Node, for tests and local development (decision D19). */
import { PGlite } from "@electric-sql/pglite";
import type { Db } from "./db.ts";

export async function openPglite(dataDir?: string): Promise<Db & { close(): Promise<void> }> {
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  await pg.waitReady;
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      return (await pg.query(sql, params)).rows as T[];
    },
    async batch(statements) {
      await pg.transaction(async (tx) => {
        for (const s of statements) await tx.query(s.sql, s.params ?? []);
      });
    },
    close: () => pg.close(),
  };
}
