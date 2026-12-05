import { NextResponse } from "next/server";
import { classifyDbError, sql } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Opaque readiness probe. On failure, a short `code` only (config|connect|
 * migrate|query) — no schema counts, env flags, or raw error text.
 */
export async function GET() {
  try {
    await sql(`select 1`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[health] db check failed", error);
    return NextResponse.json(
      { ok: false, code: classifyDbError(error) },
      { status: 503 },
    );
  }
}
