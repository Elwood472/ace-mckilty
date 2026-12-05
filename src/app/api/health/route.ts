import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Lightweight readiness probe for hosted debugging.
 * Does not expose connection strings or secret values.
 */
export async function GET() {
  const started = Date.now();
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());
  try {
    const rows = await sql<{ ok: number; migration_count: string }>(
      `select 1::int as ok,
              (select count(*)::text from schema_migrations) as migration_count`,
    );
    return NextResponse.json({
      ok: true,
      db: true,
      hasDatabaseUrl,
      migrationCount: Number(rows[0]?.migration_count ?? 0),
      ms: Date.now() - started,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.error("[health] db check failed", error);
    return NextResponse.json(
      {
        ok: false,
        db: false,
        hasDatabaseUrl,
        error: message.slice(0, 300),
        ms: Date.now() - started,
      },
      { status: 503 },
    );
  }
}
