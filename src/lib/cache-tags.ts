import "server-only";

import { updateTag } from "next/cache";

export const CATALOG_TAG = "catalog";
export const SETTINGS_TAG = "settings";
export const HOMEPAGE_TAG = "homepage";
export const BLOG_TAG = "blog";

/**
 * Server Action: kataloogi cache aegub kohe (read-your-own-writes).
 * `updateTag` toimib ainult serveritoimingu sees — admin-actions on ainus koht,
 * kus neid kutsutakse.
 */
export function invalidateCatalog() {
  updateTag(CATALOG_TAG);
}

export function invalidateSettings() {
  updateTag(SETTINGS_TAG);
}

export function invalidateHomepage() {
  updateTag(HOMEPAGE_TAG);
}

export function invalidateBlog() {
  updateTag(BLOG_TAG);
}
