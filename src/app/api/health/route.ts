import { NextResponse } from "next/server";
import { classifyDbError, databaseConfigHint, sql } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Opaque readiness probe. On failure, a short `code` only (config|connect|
 * migrate|query) — no schema counts, env values, raw error text, or whether
 * a connection string is visible to this process.
 */
export async function GET() {
  try {
    await sql(`select 1`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[health] db check failed", error);
    const code = classifyDbError(error);
    if (code === "config") {
      // Server log only. Never put this on the public response.
      console.error("[health] database config hint", databaseConfigHint());
    }
    return NextResponse.json({ ok: false, code }, { status: 503 });
  }
}
