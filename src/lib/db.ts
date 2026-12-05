import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  bakedUrlPresent,
  databaseUrl as liveDatabaseUrl,
  envKeyCount as liveEnvKeyCount,
  has as liveEnvHas,
} from "gift-registry-env";
import { connection } from "next/server";
import pg from "pg";
import { ensurePasswordBootstrap } from "@/lib/password-bootstrap";
import { ensureOperatorGrants } from "@/lib/operator-bootstrap";

const DB_HARD_TIMEOUT_MS = 10_000;
/** First-boot schema apply can exceed the normal query budget. */
const DB_MIGRATE_TIMEOUT_MS = 120_000;
let pool: pg.Pool | undefined;
/** Connection string the current pool was built with (detect env changes). */
let poolUrl: string | undefined;

type SqlFn = <T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

type PGliteLike = {
  waitReady: Promise<unknown>;
  exec: (sql: string) => Promise<unknown>;
  query: <T>(
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: T[] }>;
};

const globalForDb = globalThis as unknown as {
  __giftRegistryPglite?: Promise<PGliteLike>;
  __giftRegistryPgReady?: Promise<void>;
};

/**
 * Keep a static DATABASE_URL reference in this module so Next includes the
 * key in the server env graph (some bundlers drop purely dynamic lookups).
 * Prefer the external CJS reader at call time — that file is not bundled.
 */
const STATIC_DATABASE_URL = process.env.DATABASE_URL?.trim() ?? "";
const STATIC_POSTGRES_URL = process.env.POSTGRES_URL?.trim() ?? "";
const STATIC_DATABASE_URL_UNPOOLED =
  process.env.DATABASE_URL_UNPOOLED?.trim() ?? "";

function getDatabaseUrl(): string {
  const live = liveDatabaseUrl();
  if (live) return live;
  return (
    STATIC_DATABASE_URL ||
    STATIC_POSTGRES_URL ||
    STATIC_DATABASE_URL_UNPOOLED ||
    ""
  );
}

/** Opt into request-time rendering before reading hosted env (Next 16). */
async function ensureRequestTimeEnv(): Promise<void> {
  try {
    await connection();
  } catch {
    // Outside a request (scripts/tests) — sync env read is enough.
  }
}

/** Opaque hint for /api/health when DATABASE_URL is missing. */
export function databaseConfigHint():
  | "empty"
  | "missing"
  | "nofile"
  | "present" {
  if (getDatabaseUrl()) return "present";
  if (bakedUrlPresent()) return "present";
  if (liveEnvKeyCount() === 0) return "empty";
  if (liveEnvHas("DATABASE_URL") || liveEnvHas("POSTGRES_URL")) return "present";
  // Env has other keys but no DB URL and no build-time baked module.
  return "nofile";
}

function withTimeout<T>(
  promise: Promise<T>,
  label: string,
  ms: number = DB_HARD_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isLocalPostgresUrl(url: string): boolean {
  return (
    /localhost|127\.0\.0\.1/i.test(url) || /[?&]sslmode=disable\b/i.test(url)
  );
}

/**
 * Hosted Cursor Postgres expects TLS. Prefer sslmode=require on the URL.
 * Do not require CA verification — managed proxies often use certs Node’s
 * default trust store rejects, which fails every query in ~100ms.
 */
function postgresPoolConfig(databaseUrl: string): pg.PoolConfig {
  const local = isLocalPostgresUrl(databaseUrl);
  let connectionString = databaseUrl;
  if (!local && !/[?&]sslmode=/i.test(connectionString)) {
    const sep = connectionString.includes("?") ? "&" : "?";
    connectionString = `${connectionString}${sep}sslmode=require`;
  }
  return {
    connectionString,
    max: 5,
    connectionTimeoutMillis: DB_HARD_TIMEOUT_MS,
    idleTimeoutMillis: 30_000,
    ...(local ? {} : { ssl: { rejectUnauthorized: false } }),
  };
}

function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool(postgresPoolConfig(databaseUrl));
}

async function getPool(): Promise<pg.Pool> {
  await ensureRequestTimeEnv();
  const databaseUrl = getDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!pool || poolUrl !== databaseUrl) {
    if (pool) {
      void pool.end().catch(() => {});
    }
    pool = createPool(databaseUrl);
    poolUrl = databaseUrl;
    // New pool must re-run migrate tracking for this process.
    globalForDb.__giftRegistryPgReady = undefined;
  }
  await withTimeout(
    ensurePostgresMigrations(pool),
    "postgres migrations",
    DB_MIGRATE_TIMEOUT_MS,
  );
  return pool;
}

async function migrationDirs(): Promise<string[]> {
  const candidates: string[] = [path.join(process.cwd(), "migrations")];
  try {
    candidates.push(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
        "..",
        "migrations",
      ),
    );
  } catch {
    // Bundlers may not expose a filesystem import.meta.url — cwd is enough.
  }
  const found: string[] = [];
  for (const dir of candidates) {
    try {
      const files = await readdir(dir);
      if (files.some((f) => f.endsWith(".sql"))) found.push(dir);
    } catch {
      // missing
    }
  }
  return found;
}

/** Apply SQL migrations once per process (same tracking as scripts/migrate.mjs). */
async function ensurePostgresMigrations(db: pg.Pool): Promise<void> {
  if (!globalForDb.__giftRegistryPgReady) {
    globalForDb.__giftRegistryPgReady = (async () => {
      const client = await db.connect();
      try {
        // Migration apply needs headroom; tighten again for ordinary queries.
        await client.query("set statement_timeout = '60s'");
        await client.query("set lock_timeout = '30s'");
        // Serialize first-boot migrations across concurrent login/signup workers.
        await client.query("select pg_advisory_lock(7272741)");
        try {
          try {
            await client.query("create extension if not exists pgcrypto");
          } catch (e) {
            console.warn("[db] pgcrypto extension skipped", e);
          }
          await client.query(
            `create table if not exists schema_migrations (
               name text primary key,
               applied_at timestamptz not null default now()
             )`,
          );
          const done = new Set(
            (
              await client.query<{ name: string }>(
                "select name from schema_migrations",
              )
            ).rows.map((r) => r.name),
          );
          const dirs = await migrationDirs();
          const seen = new Set<string>();
          let applied = 0;
          for (const dir of dirs) {
            const files = (await readdir(dir))
              .filter((f) => f.endsWith(".sql"))
              .sort();
            for (const file of files) {
              if (done.has(file) || seen.has(file)) continue;
              seen.add(file);
              await client.query("begin");
              try {
                await client.query(await readFile(path.join(dir, file), "utf8"));
                await client.query(
                  "insert into schema_migrations (name) values ($1)",
                  [file],
                );
                await client.query("commit");
                applied += 1;
                console.info(`[db] applied migration ${file}`);
              } catch (error) {
                await client.query("rollback");
                throw error;
              }
            }
          }
          if (seen.size === 0 && done.size === 0) {
            console.warn(
              "[db] no migration files found; checked",
              candidatesForLog(),
            );
          } else if (applied === 0) {
            console.info(
              `[db] migrations up to date (${done.size} already applied)`,
            );
          }
          try {
            await ensurePasswordBootstrap(client);
          } catch (e) {
            console.warn("[db] password bootstrap skipped", e);
          }
          try {
            await ensureOperatorGrants(client);
          } catch (e) {
            console.warn("[db] operator grant skipped", e);
          }
        } finally {
          await client.query("select pg_advisory_unlock(7272741)").catch(() => {});
        }
      } finally {
        client.release();
      }
    })().catch((error: unknown) => {
      globalForDb.__giftRegistryPgReady = undefined;
      console.error("[db] migrations failed", error);
      throw error;
    });
  }
  await globalForDb.__giftRegistryPgReady;
}

function candidatesForLog(): string[] {
  const out = [path.join(process.cwd(), "migrations")];
  try {
    out.push(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
        "..",
        "migrations",
      ),
    );
  } catch {
    // ignore
  }
  return out;
}

/** Classify DB failures for opaque health (no raw messages / secrets). */
export function classifyDbError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (/DATABASE_URL is not configured/i.test(msg)) return "config";
  if (/migrations/i.test(msg)) return "migrate";
  if (
    /timeout|ECONN|ENOTFOUND|EAI_AGAIN|SSL|tls|self-signed|cert|connect/i.test(
      msg,
    )
  ) {
    return "connect";
  }
  return "query";
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  await ensureRequestTimeEnv();
  if (getDatabaseUrl() !== "") {
    const db = await getPool();
    return (
      await withTimeout(db.query(text, params), "postgres query")
    ).rows as T[];
  }
  const db = await getLocal();
  return (await db.query<T>(text, params)).rows;
}

/** Run multiple statements in one transaction (Postgres or PGlite). */
export async function withTransaction<T>(
  fn: (query: SqlFn) => Promise<T>,
): Promise<T> {
  await ensureRequestTimeEnv();
  if (getDatabaseUrl() !== "") {
    const db = await getPool();
    const client = await db.connect();
    try {
      await client.query("begin");
      const query: SqlFn = async <R = Record<string, unknown>>(
        text: string,
        params: unknown[] = [],
      ) => (await client.query(text, params)).rows as R[];
      const result = await fn(query);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  const db = await getLocal();
  await db.exec("begin");
  try {
    const query: SqlFn = async <R = Record<string, unknown>>(
      text: string,
      params: unknown[] = [],
    ) => (await db.query<R>(text, params)).rows;
    const result = await fn(query);
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

async function getLocal(): Promise<PGliteLike> {
  await ensureRequestTimeEnv();
  // Hosted apps must use DATABASE_URL — never fall back to file PGlite there.
  if (process.env.NODE_ENV === "production" && !getDatabaseUrl()) {
    throw new Error("DATABASE_URL is not configured");
  }
  globalForDb.__giftRegistryPglite ??= startLocal().catch((error: unknown) => {
    globalForDb.__giftRegistryPglite = undefined;
    throw error;
  });
  return globalForDb.__giftRegistryPglite;
}

/**
 * File-backed PGlite under `.data/pglite`. Loaded only for local/dev —
 * never imported when DATABASE_URL is set (avoids WASM crashes on host).
 */
async function startLocal(): Promise<PGliteLike> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = path.join(process.cwd(), ".data", "pglite");
  await mkdir(dataDir, { recursive: true });
  const db = new PGlite(dataDir) as unknown as PGliteLike;
  await db.waitReady;

  await db.exec(`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
  `);
  const done = new Set(
    (
      await db.query<{ name: string }>("select name from schema_migrations")
    ).rows.map((r) => r.name),
  );
  const files = (await readdir("migrations").catch(() => []))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    if (done.has(file)) continue;
    await db.exec(await readFile(`migrations/${file}`, "utf8"));
    await db.query("insert into schema_migrations (name) values ($1)", [file]);
  }
  return db;
}
