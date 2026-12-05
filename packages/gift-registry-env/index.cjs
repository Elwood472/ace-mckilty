"use strict";

/**
 * Unbundled CommonJS env reader (serverExternalPackages).
 *
 * Order:
 * 1) require("./runtime-url.cjs") written at build by persist-runtime-db-url
 * 2) /proc/self/environ
 * 3) process.env
 * 4) plaintext files under .next / .data
 */

var procEnvironCache = null;
var fileUrlCache = undefined;
var bakedUrlCache = undefined;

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

function readBakedRuntimeUrl() {
  if (bakedUrlCache !== undefined) return bakedUrlCache;
  bakedUrlCache = "";
  try {
    // Same folder as this module — survives as part of gift-registry-env.
    var baked = require("./runtime-url.cjs");
    if (typeof baked === "string" && lookLikePostgresUrl(baked)) {
      bakedUrlCache = baked.trim();
    }
  } catch (_err) {
    bakedUrlCache = "";
  }
  return bakedUrlCache;
}

function readPersistedDatabaseUrl() {
  if (fileUrlCache !== undefined) return fileUrlCache;
  fileUrlCache = "";
  try {
    var fs = require("fs");
    var path = require("path");
    var cwd = process.cwd();
    var candidates = [
      path.join(cwd, ".next", "gift-registry-database-url"),
      path.join(cwd, ".data", "runtime-database-url"),
      path.join(cwd, "..", ".next", "gift-registry-database-url"),
      path.join(cwd, "..", "..", ".next", "gift-registry-database-url"),
    ];
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (!fs.existsSync(candidates[i])) continue;
        var raw = fs.readFileSync(candidates[i], "utf8").trim();
        if (lookLikePostgresUrl(raw)) {
          fileUrlCache = raw;
          return fileUrlCache;
        }
      } catch (_err) {
        // try next candidate
      }
    }
  } catch (_err2) {
    // ignore
  }
  return fileUrlCache;
}

function databaseUrl() {
  var baked = readBakedRuntimeUrl();
  if (baked) return baked;

  var named =
    read("DATABASE_URL") ||
    read("POSTGRES_URL") ||
    read("POSTGRES_PRISMA_URL") ||
    read("DATABASE_URL_UNPOOLED") ||
    "";
  if (named) return named;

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

  return readPersistedDatabaseUrl() || "";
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
  if (read(name) !== "") return true;
  if (
    (name === "DATABASE_URL" ||
      name === "POSTGRES_URL" ||
      name === "DATABASE_URL_UNPOOLED") &&
    databaseUrl()
  ) {
    return true;
  }
  return false;
}

/** Opaque: whether the build-time baked module loaded. */
function bakedUrlPresent() {
  return readBakedRuntimeUrl() !== "";
}

module.exports = {
  read: read,
  databaseUrl: databaseUrl,
  envKeyCount: envKeyCount,
  has: has,
  bakedUrlPresent: bakedUrlPresent,
};
