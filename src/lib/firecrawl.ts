import "server-only";

/**
 * Firecrawl product scrape for gift Auto-fill.
 * Secret: FIRECRAWL_API_KEY (Cursor app secret). When unset, callers fall back
 * to the local HTML fetch path — never invent listing data.
 *
 * Free plan ≈ 1,000 credits/month; product format is 1 credit per page.
 */

const FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape";

export type FirecrawlProductPrice = {
  amount: number;
  currency: string;
  formatted?: string;
};

export type FirecrawlProductVariant = {
  title?: string;
  price?: FirecrawlProductPrice;
  images?: Array<{ url?: string; alt?: string }>;
  availability?: { inStock?: boolean; text?: string };
};

export type FirecrawlProduct = {
  title?: string;
  brand?: string;
  category?: string;
  url?: string;
  description?: string;
  variants?: FirecrawlProductVariant[];
};

export type FirecrawlProductResult =
  | { ok: true; product: FirecrawlProduct }
  | { ok: false; error: string; status?: number };

export function firecrawlConfigured(): boolean {
  return Boolean(process.env.FIRECRAWL_API_KEY?.trim());
}

/**
 * Scrape a product page via Firecrawl `formats: ["product"]`.
 * Returns structured title / variants (price + images). No notes/description
 * mapping here — Auto-fill must leave notes empty.
 */
export async function scrapeProductWithFirecrawl(
  url: string,
): Promise<FirecrawlProductResult> {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: "FIRECRAWL_API_KEY is not configured." };
  }

  try {
    const res = await fetch(FIRECRAWL_SCRAPE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url,
        formats: ["product"],
        // Keep latency bounded for interactive Auto-fill.
        timeout: 20000,
      }),
      signal: AbortSignal.timeout(25000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
      data?: { product?: FirecrawlProduct; warning?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error:
          (typeof data.error === "string" && data.error) ||
          `Firecrawl HTTP ${res.status}`,
      };
    }

    const product = data.data?.product;
    if (!data.success || !product || typeof product !== "object") {
      return {
        ok: false,
        error:
          (typeof data.error === "string" && data.error) ||
          "Firecrawl returned no product data for that URL.",
      };
    }

    return { ok: true, product };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Firecrawl request failed",
    };
  }
}

/** Prefer an in-stock variant with a price; else first priced variant. */
export function pickFirecrawlVariant(
  product: FirecrawlProduct,
): FirecrawlProductVariant | null {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length) return null;
  const inStockPriced = variants.find(
    (v) =>
      v?.availability?.inStock !== false &&
      typeof v?.price?.amount === "number" &&
      Number.isFinite(v.price.amount),
  );
  if (inStockPriced) return inStockPriced;
  return (
    variants.find(
      (v) =>
        typeof v?.price?.amount === "number" && Number.isFinite(v.price.amount),
    ) ?? variants[0] ?? null
  );
}
