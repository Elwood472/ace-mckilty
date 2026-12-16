import { createHash, timingSafeEqual } from "node:crypto";
import { env as nodeEnv } from "node:process";
import { NextResponse } from "next/server";
import { verifyGiftDigestGithubOidc } from "@/lib/github-actions-oidc";
import { runDueGiftDigests } from "@/lib/gift-digest";
import { checkRateLimit } from "@/lib/rate-limit";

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
 * Hourly wake for gift digests. GitHub Actions calls this with an OIDC token
 * from `.github/workflows/gift-digest-cron.yml`. A bound DIGEST_CRON_SECRET
 * (or CRON_SECRET) is still accepted, and is not required.
 * Signed-in page loads also run due digests.
 */
export async function POST(request: Request) {
  const auth = request.headers.get("authorization")?.trim() ?? "";
  const token = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : "";
  const expected =
    readRuntimeEnv("DIGEST_CRON_SECRET") || readRuntimeEnv("CRON_SECRET");
  const secretOk = Boolean(expected && token && bearerMatches(expected, token));
  const oidcOk = !secretOk && (await verifyGiftDigestGithubOidc(token));
  if (!secretOk && !oidcOk) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  // Count only calls that already proved who they are, so strangers cannot
  // use up the hourly allowance before the real wake arrives.
  if (
    !(await checkRateLimit("gift-digest-cron", {
      maxHits: 30,
      windowMs: 60 * 60 * 1000,
    }))
  ) {
    return NextResponse.json({ ok: false, error: "limited" }, { status: 429 });
  }

  try {
    const result = await runDueGiftDigests();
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
