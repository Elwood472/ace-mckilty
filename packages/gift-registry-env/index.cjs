"use strict";

/**
 * Unbundled CommonJS env reader.
 *
 * Next/Turbopack must not rewrite this file: it is listed in
 * serverExternalPackages and loaded via Node require at request time so
 * DATABASE_URL injected by Cursor App Hosting is visible even when the
 * app bundle saw an empty value during `next build`.
 */

function read(name) {
  try {
    var value = process.env[name];
    return typeof value === "string" ? value.trim() : "";
  } catch (_err) {
    return "";
  }
}

function databaseUrl() {
  return (
    read("DATABASE_URL") ||
    read("POSTGRES_URL") ||
    read("POSTGRES_PRISMA_URL") ||
    read("DATABASE_URL_UNPOOLED") ||
    ""
  );
}

function envKeyCount() {
  try {
    return Object.keys(process.env || {}).length;
  } catch (_err) {
    return 0;
  }
}

function has(name) {
  return read(name) !== "";
}

module.exports = {
  read: read,
  databaseUrl: databaseUrl,
  envKeyCount: envKeyCount,
  has: has,
};
