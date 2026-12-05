import { NextResponse } from "next/server";
import { runDueGiftDigests } from "@/lib/gift-digest";

export const dynamic = "force-dynamic";

/**
 * Optional external cron endpoint.
 * Authorization: Authorization: Bearer <DIGEST_CRON_SECRET>
 * (or CRON_SECRET). Without a configured secret, the route refuses all callers.
 * Digests also run opportunistically when someone opens Home.
 */
export async function POST(request: Request) {
  const expected =
    process.env.DIGEST_CRON_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    "";
  if (!expected) {
    return NextResponse.json({ ok: false, error: "cron_disabled" }, { status: 503 });
  }

  const auth = request.headers.get("authorization")?.trim() ?? "";
  const token = auth.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : "";
  if (!token || token !== expected) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await runDueGiftDigests();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("[cron/gift-digest]", error);
    return NextResponse.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
