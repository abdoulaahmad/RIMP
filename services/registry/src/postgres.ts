/**
 * A hosted Postgres (Neon) behind the Db interface, using node-postgres.
 *
 * Neon's guidance for Vercel is node-postgres with a connection pool that the
 * platform is told about, so idle connections are closed before a function is
 * suspended. `onPool` is where the hosting layer does that.
 */
import pg from "pg";
import type { Db } from "./db.ts";

export interface PostgresOptions {
  connectionString: string;
  /** Maximum connections held by this process. */
  max?: number;
  /** Run every statement with this schema first in the search path. For tests. */
  schema?: string;
  onPool?: (pool: pg.Pool) => void;
}

// node-postgres wants a Buffer for bytea; the registry passes Uint8Array.
const prepare = (params: unknown[] = []) => params.map((p) => (p instanceof Uint8Array && !Buffer.isBuffer(p) ? Buffer.from(p) : p));

export function openPostgres(options: PostgresOptions): Db & { close(): Promise<void> } {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.max ?? 5,
    idleTimeoutMillis: 5000,
    ...(options.schema ? { options: `-c search_path=${options.schema}` } : {}),
  });
  // A dropped idle connection must not crash the process.
  pool.on("error", () => {});
  options.onPool?.(pool);

  return {
    async query<T>(sql: string, params?: unknown[]) {
      return (await pool.query(sql, prepare(params))).rows as T[];
    },
    async batch(statements) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const s of statements) await client.query(s.sql, prepare(s.params));
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
