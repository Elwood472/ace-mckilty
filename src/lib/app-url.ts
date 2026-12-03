/**
 * Absolute public origin for outbound links (invites, password reset,
 * signup confirmation). Prefer APP_BASE_URL / NEXT_PUBLIC_APP_URL when set
 * to a real https origin that preserves paths.
 *
 * Squarespace apex forwarding for ace-mckilty.com / www still strips paths
 * (GR-31) — email links to those hosts land on "/" and break tokens. Never
 * use them as the outbound base until Maintain paths works end-to-end.
 */

const HOSTED_APP_ORIGIN = "https://ace-mckilty.apps.grok.bot";

/** Friendly hosts whose current 301 forwarding drops path + query. */
const PATH_STRIPPING_HOSTS = new Set([
  "ace-mckilty.com",
  "www.ace-mckilty.com",
]);

function originFromCandidate(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (PATH_STRIPPING_HOSTS.has(u.hostname.toLowerCase())) {
      console.warn(
        `[app-url] refusing ${u.hostname} for outbound links (path-stripping forward); using ${HOSTED_APP_ORIGIN}`,
      );
      return null;
    }
    return u.origin;
  } catch {
    return null;
  }
}

export function appBaseUrl(): string {
  for (const raw of [
    process.env.APP_BASE_URL?.trim(),
    process.env.NEXT_PUBLIC_APP_URL?.trim(),
  ]) {
    if (!raw) continue;
    const origin = originFromCandidate(raw);
    if (origin) return origin;
  }
  return HOSTED_APP_ORIGIN;
}

export function absoluteAppUrl(path: string): string {
  const base = appBaseUrl();
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base}${p}`;
}
