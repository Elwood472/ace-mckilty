import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Opaque readiness probe. Success/failure only — no schema, env, or
 * error-text details in the response body.
 */
export async function GET() {
  try {
    await sql(`select 1`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[health] db check failed", error);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
