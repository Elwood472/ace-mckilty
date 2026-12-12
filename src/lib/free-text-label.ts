/**
 * Free-text labels (categories, store/source) that should collapse when they
 * differ only by case or whitespace, and default to Proper Case when the
 * user didn't bother with capitalization.
 */

/** Collapse internal whitespace and trim. Empty input → "". */
export function collapseFreeTextWhitespace(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Title-case each whitespace-separated word (first character upper, rest lower).
 * Does not change separators inside a word (e.g. "art.com" → "Art.com").
 */
export function properCaseFreeTextLabel(raw: string): string {
  const cleaned = collapseFreeTextWhitespace(raw);
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((word) =>
      word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word,
    )
    .join(" ");
}

/**
 * True when A–Z letters in the label are all the same case (or there are none).
 * Mixed-case labels like "eBay" / "iHerb" are treated as intentional.
 */
export function isUniformLetterCase(label: string): boolean {
  const letters = label.replace(/[^A-Za-z]/g, "");
  if (!letters) return true;
  return (
    letters === letters.toLowerCase() || letters === letters.toUpperCase()
  );
}

/**
 * Collapse whitespace, then default uniform-case labels to Proper Case.
 * Mixed-case spellings are preserved after whitespace cleanup.
 */
export function normalizeFreeTextLabel(raw: string): string {
  const cleaned = collapseFreeTextWhitespace(raw);
  if (!cleaned) return "";
  if (!isUniformLetterCase(cleaned)) return cleaned;
  return properCaseFreeTextLabel(cleaned);
}

/** Case-insensitive identity key (also collapses whitespace). */
export function freeTextIdentityKey(raw: string): string {
  return collapseFreeTextWhitespace(raw).toLowerCase();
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
