import {
  createPublicKey,
  verify as verifySignature,
  type JsonWebKey as NodeJsonWebKey,
} from "node:crypto";

/**
 * The gift-digest GitHub Action proves itself with a short-lived OIDC token.
 * No shared DIGEST_CRON_SECRET is required.
 *
 * Audience, repo, workflow file, and branch are fixed so a token from any
 * other repo, fork, or pull request cannot send mail.
 */
export const GIFT_DIGEST_OIDC_AUDIENCE = "ace-mckilty-gift-digest";

const OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = `${OIDC_ISSUER}/.well-known/jwks`;
const REPO = "Elwood472/ace-mckilty";
const WORKFLOW_REF_PREFIX = `${REPO}/.github/workflows/gift-digest-cron.yml@refs/heads/cursor/gift-registry-v1-8bcb`;
const CLOCK_SKEW_SEC = 60;
/**
 * Repos created after 15 Jul 2026 use immutable subjects:
 * repo:OWNER@OWNER_ID/REPO@REPO_ID:...
 * This repo was created 15 Nov 2026, so the scheduled token uses that form.
 */
const SUBJECT_OK =
  /^repo:Elwood472(?:@\d+)?\/ace-mckilty(?:@\d+)?:/;

type Jwk = JsonWebKey & { kid?: string; alg?: string; kty?: string };

type OidcClaims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  sub?: string;
  repository?: string;
  event_name?: string;
  workflow_ref?: string;
  job_workflow_ref?: string;
};

let jwksCache: { keys: Jwk[]; fetchedAt: number } | null = null;

/** Null when the claims are acceptable. Otherwise a short reason, never claim values. */
export function giftDigestOidcClaimProblem(
  claims: OidcClaims,
  nowMs: number = Date.now(),
): string | null {
  if (claims.iss !== OIDC_ISSUER) return "iss";
  if (claims.repository !== REPO) return "repository";
  if (
    claims.event_name !== "schedule" &&
    claims.event_name !== "workflow_dispatch"
  ) {
    return "event";
  }
  if (typeof claims.sub !== "string" || !SUBJECT_OK.test(claims.sub)) return "sub";
  const workflowRef = claims.workflow_ref ?? claims.job_workflow_ref;
  if (typeof workflowRef !== "string" || !workflowRef.startsWith(WORKFLOW_REF_PREFIX)) {
    return "workflow";
  }
  const aud = claims.aud;
  const audOk =
    aud === GIFT_DIGEST_OIDC_AUDIENCE ||
    (Array.isArray(aud) && aud.includes(GIFT_DIGEST_OIDC_AUDIENCE));
  if (!audOk) return "aud";
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) return "exp";
  const nowSec = Math.floor(nowMs / 1000);
  if (claims.exp + CLOCK_SKEW_SEC < nowSec) return "exp";
  if (
    typeof claims.nbf === "number" &&
    Number.isFinite(claims.nbf) &&
    claims.nbf - CLOCK_SKEW_SEC > nowSec
  ) {
    return "nbf";
  }
  return null;
}

export function giftDigestOidcClaimsMatch(
  claims: OidcClaims,
  nowMs: number = Date.now(),
): boolean {
  return giftDigestOidcClaimProblem(claims, nowMs) === null;
}

function decodePart(part: string): unknown {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

async function loadJwks(force: boolean): Promise<Jwk[]> {
  if (!force && jwksCache && Date.now() - jwksCache.fetchedAt < 10 * 60 * 1000) {
    return jwksCache.keys;
  }
  const res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`jwks HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = { keys, fetchedAt: Date.now() };
  return keys;
}

function signatureOk(headerPart: string, payloadPart: string, sigPart: string, jwk: Jwk): boolean {
  const key = createPublicKey({
    key: jwk as unknown as NodeJsonWebKey,
    format: "jwk",
  });
  return verifySignature(
    "RSA-SHA256",
    Buffer.from(`${headerPart}.${payloadPart}`),
    key,
    Buffer.from(sigPart, "base64url"),
  );
}

/** True when `token` is a current GitHub Actions OIDC token for this digest workflow. */
export async function verifyGiftDigestGithubOidc(token: string): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 8000) return false;
  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) return false;

  let header: { alg?: string; kid?: string; typ?: string };
  let claims: OidcClaims;
  try {
    header = decodePart(headerPart) as { alg?: string; kid?: string; typ?: string };
    claims = decodePart(payloadPart) as OidcClaims;
  } catch {
    return false;
  }
  if (header.alg !== "RS256" || !header.kid) return false;
  if (header.typ != null && header.typ !== "JWT") return false;
  const claimProblem = giftDigestOidcClaimProblem(claims);
  if (claimProblem) {
    console.error("[gift-digest-oidc] claims rejected", claimProblem);
    return false;
  }

  try {
    let keys = await loadJwks(false);
    let jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
    if (!jwk) {
      keys = await loadJwks(true);
      jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
    }
    if (!jwk || (jwk.alg != null && jwk.alg !== "RS256")) return false;
    return signatureOk(headerPart, payloadPart, sigPart, jwk);
  } catch (error) {
    console.error("[gift-digest-oidc] verify failed", error instanceof Error ? error.message : "error");
    return false;
  }
}
