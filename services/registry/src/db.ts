/**
 * The registry's only dependency on a database: run a query, or run several
 * atomically. Anything that speaks Postgres can stand behind it (NFR-10).
 */
export interface Statement {
  sql: string;
  params?: unknown[];
}

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Run the statements in one transaction: all take effect, or none. */
  batch(statements: Statement[]): Promise<void>;
}

/** Thrown by an adapter when a statement breaks a uniqueness rule. */
export class UniqueViolation extends Error {}

export const isUniqueViolation = (e: unknown): boolean =>
  e instanceof UniqueViolation || (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505");
