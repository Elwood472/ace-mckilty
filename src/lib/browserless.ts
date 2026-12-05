import "server-only";
import { env as nodeEnv } from "node:process";

/**
 * Browserless Smart Scrape for gift Auto-fill.
 * Secret: BROWSERLESS_API_TOKEN (Cursor app secret). When unset, callers fall
 * back to the local HTML fetch path.
 *
 * Free plan ≈ 1,000 units/month. Prefer datacenter proxy (cheaper MB) and
 * `formats: ["html"]` so we reuse our own product parsers (no AI extraction).
 */

const BROWSERLESS_SMART_SCRAPE =
  "https://production-sfo.browserless.io/smart-scrape";

export type BrowserlessScrapeResult =
  | {
      ok: true;
      html: string;
      title?: string;
      strategy?: string;
    }
  | { ok: false; error: string; status?: number };

function browserlessToken(): string {
  try {
    const fromNode = nodeEnv.BROWSERLESS_API_TOKEN;
    if (typeof fromNode === "string" && fromNode.trim()) return fromNode.trim();
  } catch {
    // ignore
  }
  return process.env["BROWSERLESS_API_TOKEN"]?.trim() ?? "";
}

export function browserlessConfigured(): boolean {
  return Boolean(browserlessToken());
}

/**
 * Fetch a product page via Browserless Smart Scrape (cascading
 * HTTP → proxy → browser → captcha as needed).
 */
export async function smartScrapeHtml(
  url: string,
): Promise<BrowserlessScrapeResult> {
  const token = browserlessToken();
  if (!token) {
    return { ok: false, error: "BROWSERLESS_API_TOKEN is not configured." };
  }

  try {
    // Pass token in Authorization — avoid putting secrets in the query string
    // (logs, Referer, and intermediary URL histories).
    const res = await fetch(BROWSERLESS_SMART_SCRAPE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        url,
        formats: ["html"],
        // Cheaper than residential (2 vs 6 units/MB); escalate still works.
        proxy: "datacenter",
        onlyMainContent: false,
        blockAds: true,
      }),
      signal: AbortSignal.timeout(45000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      content?: string;
      message?: string | null;
      strategy?: string;
      metadata?: { title?: string | null; statusCode?: number };
      statusCode?: number;
    };

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          (typeof data.message === "string" && data.message) ||
          `Browserless HTTP ${res.status}`,
      };
    }

    if (data.ok === false) {
      return {
        ok: false,
        error:
          (typeof data.message === "string" && data.message) ||
          "Browserless could not scrape that URL.",
      };
    }

    const html =
      typeof data.content === "string" ? data.content.slice(0, 750_000) : "";
    if (!html.trim()) {
      return {
        ok: false,
        error: "Browserless returned empty HTML for that URL.",
      };
    }

    const title =
      typeof data.metadata?.title === "string"
        ? data.metadata.title.trim()
        : undefined;

    return {
      ok: true,
      html,
      title: title || undefined,
      strategy: data.strategy,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Browserless request failed",
    };
  }
}
