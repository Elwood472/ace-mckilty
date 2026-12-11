/**
 * Gift categories are free-text. Treat spelling that differs only by case or
 * whitespace as the same category so the sidebar and section breaks stay clean.
 */

/** Collapse internal whitespace and trim. Empty input → "". */
export function normalizeCategoryLabel(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Case-insensitive identity key (also collapses whitespace). */
export function categoryIdentityKey(raw: string): string {
  return normalizeCategoryLabel(raw).toLowerCase();
}

/**
 * Postgres expression that matches {@link categoryIdentityKey} for column `i.category`.
 * Keep in sync with the TypeScript helper.
 */
export const CATEGORY_IDENTITY_SQL =
  "lower(btrim(regexp_replace(i.category, '\\s+', ' ', 'g')))";
