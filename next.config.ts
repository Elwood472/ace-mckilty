import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

/**
 * During `next build` on Cursor hosting, DATABASE_URL is usually present even
 * when the later Next server process does not see it. Bake it into the
 * external gift-registry-env package so runtime require() can connect.
 * Never log the value. Local builds with no URL are a no-op.
 */
function persistDatabaseUrlDuringNextConfig(): void {
  const url =
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    "";
  if (!url) return;
  try {
    const root = path.dirname(fileURLToPath(import.meta.url));
    const targets = [
      path.join(root, "packages", "gift-registry-env", "runtime-url.cjs"),
      path.join(root, "node_modules", "gift-registry-env", "runtime-url.cjs"),
    ];
    const body = `"use strict";\nmodule.exports = ${JSON.stringify(url)};\n`;
    for (const file of targets) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, body, { encoding: "utf8", mode: 0o600 });
    }
  } catch {
    // Build must not crash if the write is rejected; migrate/persist scripts retry.
  }
}

persistDatabaseUrlDuringNextConfig();

/** Public hosts that may POST Server Actions (exact hosts, no wildcards). */
function serverActionOrigins(): string[] {
  const hosts = new Set([
    "ace-mckilty.apps.grok.bot",
    "ace-mckilty.com",
    "www.ace-mckilty.com",
  ]);
  for (const raw of [
    process.env.APP_BASE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    const value = raw?.trim();
    if (!value) continue;
    try {
      hosts.add(new URL(value).host);
    } catch {
      // ignore invalid override
    }
  }
  return [...hosts];
}

const nextConfig: NextConfig = {
  // Cursor App Hosting proxies the public host; without this, Next.js aborts
  // every Server Action with a CSRF origin mismatch (login/signup → ERROR page).
  experimental: {
    serverActions: {
      allowedOrigins: serverActionOrigins(),
      // Default is 1MB; profile photos allow up to 2MB, so leave headroom
      // for multipart framing so our action can return a friendly size error.
      bodySizeLimit: "3mb",
    },
  },
  // Keep DB drivers + the CJS env reader out of the Turbopack graph so
  // DATABASE_URL is read from the real Node process at request time.
  serverExternalPackages: [
    "@electric-sql/pglite",
    "pg",
    "gift-registry-env",
  ],
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
