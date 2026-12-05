import { NextResponse } from "next/server";
import { classifyDbError, databaseConfigHint, sql } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Opaque readiness probe. On failure, a short `code` only (config|connect|
 * migrate|query) — no schema counts, env values, or raw error text.
 * `config` may include hint empty|missing|present when URL lookup fails.
 */
export async function GET() {
  try {
    await sql(`select 1`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[health] db check failed", error);
    const code = classifyDbError(error);
    if (code === "config") {
      const hint = databaseConfigHint();
      // hint only: empty | missing | present — never log env values.
      console.error("[health] database config hint", hint);
      return NextResponse.json({ ok: false, code, hint }, { status: 503 });
    }
    return NextResponse.json({ ok: false, code }, { status: 503 });
  }
}
