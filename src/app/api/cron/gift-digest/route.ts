import { createHash, timingSafeEqual } from "node:crypto";
import { env as nodeEnv } from "node:process";
import { NextResponse } from "next/server";
import { runDueGiftDigests } from "@/lib/gift-digest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function readRuntimeEnv(name: string): string {
  try {
    const fromNode = nodeEnv[name];
    if (typeof fromNode === "string" && fromNode.trim()) return fromNode.trim();
  } catch {
    // ignore
  }
  try {
    const fromProcess = process.env[name];
    if (typeof fromProcess === "string" && fromProcess.trim()) {
      return fromProcess.trim();
    }
  } catch {
    // ignore
  }
  return "";
}

function bearerMatches(expected: string, provided: string): boolean {
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(provided).digest();
  return timingSafeEqual(a, b);
}

/**
 * Optional external cron endpoint (not required for normal digests).
 * Digests run opportunistically when someone opens Home / Dashboard.
 * If you bind DIGEST_CRON_SECRET (or CRON_SECRET), callers may POST with
 * Authorization: Bearer <secret>. Without a secret, this route returns 503.
 */
export async function POST(request: Request) {
  const expected =
    readRuntimeEnv("DIGEST_CRON_SECRET") || readRuntimeEnv("CRON_SECRET");
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: "cron_disabled" },
      { status: 503 },
    );
  }

  const auth = request.headers.get("authorization")?.trim() ?? "";
  const token = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : "";
  if (!token || !bearerMatches(expected, token)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await runDueGiftDigests();
    // Opaque success — do not leak subscriber counts to unauthenticated probes
    // that somehow obtained a token; operators can use logs.
    return NextResponse.json({
      ok: true,
      checked: result.checked,
      sent: result.sent,
    });
  } catch (error) {
    console.error("[cron/gift-digest]", error);
    return NextResponse.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
