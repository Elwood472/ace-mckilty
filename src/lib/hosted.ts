import "server-only";

import { databaseUrl } from "gift-registry-env";

/**
 * True when Postgres is available via env, OS environ, or the build-time
 * persist file — never rely on `process.env.DATABASE_URL` alone. Next may
 * omit that key while the DB layer still connects.
 */
export function hasDatabaseUrl(): boolean {
  return databaseUrl() !== "";
}

/**
 * Local PGlite-only development: no database URL and not production.
 * Stub emails / reset links / 2FA codes may surface in the UI only here.
 * Never treat empty process.env.DATABASE_URL alone as local on a live host.
 */
export function isLocalDevWithoutDatabase(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  return !hasDatabaseUrl();
}

/** Hosted Postgres or any production deploy — must not stub auth emails. */
export function isHostedOrProduction(): boolean {
  return hasDatabaseUrl() || process.env.NODE_ENV === "production";
}
