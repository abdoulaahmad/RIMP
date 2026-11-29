/**
 * The registry behind Vercel. Everything specific to the platform is here:
 * where configuration comes from, how the connection pool is handed to the
 * platform, and where the client address is found.
 *
 * Environment:
 *   DATABASE_URL     pooled Postgres connection string (required)
 *   RATE_SALT        secret mixed into rate-limit hashes (required)
 *   STUDIO_ORIGINS   comma-separated origins allowed to register from a browser
 */
import { attachDatabasePool } from "@vercel/functions";
import { createRegistry } from "./app.ts";
import { defaultConfig } from "./config.ts";
import { openPostgres } from "./postgres.ts";

let registry: ((request: Request) => Promise<Response>) | undefined;

function start() {
  const connectionString = process.env.DATABASE_URL;
  const rateSalt = process.env.RATE_SALT;
  if (!connectionString || !rateSalt) throw new Error("DATABASE_URL and RATE_SALT must be set");
  // Vercel is told about the pool so idle connections are released before the function is suspended.
  const db = openPostgres({ connectionString, max: 5, onPool: (pool) => attachDatabasePool(pool) });
  return createRegistry(
    db,
    defaultConfig({
      rateSalt,
      studioOrigins: (process.env.STUDIO_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      // Vercel sets x-real-ip itself; a value sent by the client does not survive.
      clientAddress: (request) => request.headers.get("x-real-ip") ?? "unknown",
    }),
  );
}

export async function handler(request: Request): Promise<Response> {
  try {
    registry ??= start();
  } catch {
    return Response.json({ error: { code: "not_configured", message: "the registry is not configured" } }, { status: 503 });
  }
  // A rewrite sends /v1/... here. Depending on the platform the function sees
  // either the original path or its own, with the original in a query parameter.
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/v1")) {
    const original = url.searchParams.get("__path");
    if (original !== null) {
      url.pathname = `/v1/${original}`;
      url.searchParams.delete("__path");
      request = new Request(url, request);
    }
  }
  return registry(request);
}
