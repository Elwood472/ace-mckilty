/**
 * Free-text labels (categories, store/source) that should collapse when they
 * differ only by case or whitespace.
 */

/** Collapse internal whitespace and trim. Empty input → "". */
export function normalizeFreeTextLabel(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Case-insensitive identity key (also collapses whitespace). */
export function freeTextIdentityKey(raw: string): string {
  return normalizeFreeTextLabel(raw).toLowerCase();
}

/**
 * Postgres expression matching {@link freeTextIdentityKey} for a column
 * reference such as `i.category` or `i.source`.
 */
export function freeTextIdentitySql(column: string): string {
  return `lower(btrim(regexp_replace(${column}, '\\s+', ' ', 'g')))`;
}

/** Prefer the most common spelling; break ties alphabetically. */
export function preferredFreeTextLabel(
  labels: Map<string, number>,
): string | null {
  let bestLabel: string | null = null;
  let best = -1;
  for (const [label, n] of labels) {
    if (
      n > best ||
      (n === best && bestLabel != null && label.localeCompare(bestLabel) < 0) ||
      (n === best && bestLabel == null)
    ) {
      best = n;
      bestLabel = label;
    }
  }
  return bestLabel;
}
