/**
 * Hosted Cursor builds inject DATABASE_URL for migrate/next build, but the
 * Next server process often has no DATABASE_URL in its environment. Write the
 * URL into the external gift-registry-env package (and .next/.data backups)
 * so runtime require() can open Postgres. Never log the value.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const url =
  process.env.DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  process.env.DATABASE_URL_UNPOOLED?.trim() ||
  "";

if (!url) {
  // If other app secrets are present, this is almost certainly a hosted build
  // that forgot DATABASE_URL — fail loud instead of shipping a broken login.
  const looksHosted = !!(
    process.env.RESEND_API_KEY?.trim() ||
    process.env.TURNSTILE_SECRET_KEY?.trim() ||
    process.env.TURNSTILE_SITE_KEY?.trim()
  );
  if (looksHosted) {
    console.error(
      "persist-runtime-db-url: FATAL — DATABASE_URL unset on hosted build",
    );
    process.exit(1);
  }
  console.warn(
    "persist-runtime-db-url: DATABASE_URL unset — skip (local builds ok)",
  );
  process.exit(0);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const cjsBody = `"use strict";\nmodule.exports = ${JSON.stringify(url)};\n`;

const targets = [
  {
    file: path.join(root, "packages", "gift-registry-env", "runtime-url.cjs"),
    body: cjsBody,
  },
  {
    file: path.join(root, "node_modules", "gift-registry-env", "runtime-url.cjs"),
    body: cjsBody,
  },
  {
    file: path.join(root, ".next", "gift-registry-database-url"),
    body: url,
  },
  {
    file: path.join(root, ".data", "runtime-database-url"),
    body: url,
  },
];

for (const { file, body } of targets) {
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body, { encoding: "utf8", mode: 0o600 });
    console.log(`persist-runtime-db-url: wrote ${path.relative(root, file)}`);
  } catch (err) {
    console.warn(
      `persist-runtime-db-url: skip ${path.relative(root, file)}:`,
      err instanceof Error ? err.message : err,
    );
  }
}
