/**
 * Gift categories are free-text. Treat spelling that differs only by case or
 * whitespace as the same category so the sidebar and section breaks stay clean.
 * New / uniform-case labels default to Proper Case.
 */

import {
  freeTextIdentityKey,
  freeTextIdentitySql,
  normalizeFreeTextLabel,
} from "./free-text-label";

export const normalizeCategoryLabel = normalizeFreeTextLabel;
export const categoryIdentityKey = freeTextIdentityKey;

/**
 * Postgres expression that matches {@link categoryIdentityKey} for column `i.category`.
 * Keep in sync with the TypeScript helper.
 */
export const CATEGORY_IDENTITY_SQL = freeTextIdentitySql("i.category");
