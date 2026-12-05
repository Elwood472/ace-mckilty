"use strict";

/**
 * Unbundled CommonJS env reader (listed in serverExternalPackages).
 *
 * Never writes secrets to disk. Reads only:
 * 1) /proc/self/environ (real OS env — bypasses Next's process.env snapshot)
 * 2) process.env (dynamic key access — avoids build-time empty inlining)
 *
 * If DATABASE_URL is absent from both, the host did not inject it into this
 * process (see internal platform-blocker notes). Do not bake the URL into
 * packages/, .next/, or any HTTP-servable path.
 */

var procEnvironCache = null;

function readProcEnviron() {
  if (procEnvironCache) return procEnvironCache;
  var map = Object.create(null);
  try {
    var fs = require("fs");
    var raw = fs.readFileSync("/proc/self/environ", "utf8");
    var parts = raw.split("\0");
    for (var i = 0; i < parts.length; i++) {
      var line = parts[i];
      if (!line) continue;
      var eq = line.indexOf("=");
      if (eq <= 0) continue;
      map[line.slice(0, eq)] = line.slice(eq + 1);
    }
  } catch (_err) {
    // Non-Linux or restricted
  }
  procEnvironCache = map;
  return map;
}

function read(name) {
  try {
    var fromProc = readProcEnviron()[name];
    if (typeof fromProc === "string" && fromProc.trim()) {
      return fromProc.trim();
    }
  } catch (_err) {
    // ignore
  }
  try {
    var value = process.env[name];
    return typeof value === "string" ? value.trim() : "";
  } catch (_err2) {
    return "";
  }
}

function lookLikePostgresUrl(value) {
  return typeof value === "string" && /^postgres(ql)?:\/\//i.test(value.trim());
}

function databaseUrl() {
  var named =
    read("DATABASE_URL") ||
    read("POSTGRES_URL") ||
    read("POSTGRES_PRISMA_URL") ||
    read("DATABASE_URL_UNPOOLED") ||
    "";
  if (named) return named;

  // Unknown key name but value is a postgres URL (still never logged).
  try {
    var proc = readProcEnviron();
    var procKeys = Object.keys(proc);
    for (var i = 0; i < procKeys.length; i++) {
      var pv = proc[procKeys[i]];
      if (lookLikePostgresUrl(pv)) return pv.trim();
    }
  } catch (_err3) {
    // ignore
  }
  try {
    var env = process.env || {};
    var keys = Object.keys(env);
    for (var j = 0; j < keys.length; j++) {
      var ev = env[keys[j]];
      if (lookLikePostgresUrl(ev)) return String(ev).trim();
    }
  } catch (_err4) {
    // ignore
  }
  return "";
}

function envKeyCount() {
  try {
    var n = Object.keys(readProcEnviron()).length;
    if (n > 0) return n;
  } catch (_err) {
    // ignore
  }
  try {
    return Object.keys(process.env || {}).length;
  } catch (_err2) {
    return 0;
  }
}

function has(name) {
  return read(name) !== "" || (name === "DATABASE_URL" && databaseUrl() !== "");
}

/**
 * Opaque diagnostics for /api/health — never includes values or secret names
 * beyond whether a DB URL is visible.
 */
function databaseVisibility() {
  if (databaseUrl()) return "present";
  var keys = 0;
  try {
    keys = Object.keys(readProcEnviron()).length;
  } catch (_err) {
    keys = 0;
  }
  if (keys === 0) {
    try {
      keys = Object.keys(process.env || {}).length;
    } catch (_err2) {
      keys = 0;
    }
  }
  if (keys === 0) return "empty";
  // Other env keys exist (e.g. bound app secrets) but no Postgres URL anywhere
  // in this process — platform did not inject DATABASE_URL into the server.
  return "missing";
}

module.exports = {
  read: read,
  databaseUrl: databaseUrl,
  envKeyCount: envKeyCount,
  has: has,
  databaseVisibility: databaseVisibility,
};
