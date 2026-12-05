/**
 * Hosted Cursor builds inject DATABASE_URL for migrate, but the Next server
 * process sometimes has no DATABASE_URL in its environment. Persist the URL
 * into the build output (never committed; .next/ and .data/ are gitignored)
 * so runtime can open Postgres. Do not log the value.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const url =
  process.env.DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  process.env.DATABASE_URL_UNPOOLED?.trim() ||
  "";

if (!url) {
  console.warn(
    "persist-runtime-db-url: DATABASE_URL unset — skip (local builds ok)",
  );
  process.exit(0);
}

const targets = [
  path.join(process.cwd(), ".next", "gift-registry-database-url"),
  path.join(process.cwd(), ".data", "runtime-database-url"),
];

for (const file of targets) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, url, { encoding: "utf8", mode: 0o600 });
  console.log(`persist-runtime-db-url: wrote ${path.basename(file)}`);
}
