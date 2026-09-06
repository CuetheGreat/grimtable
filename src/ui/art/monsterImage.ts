/**
 * Monster art resolver. The bundled 2014-SRD stat blocks in `public/srd/monsters/*.json` carry an
 * `image` field like `/api/images/monsters/goblin.png` — a path on the public 5e SRD API. We prefix
 * the origin at read time so the field stays portable (swap `MONSTER_ART_ORIGIN` for a local mirror
 * later without touching the data).
 *
 * @module ui/art/monsterImage
 */

/** Origin that serves the SRD monster PNGs referenced by stat-block `image` paths. */
export const MONSTER_ART_ORIGIN = 'https://www.dnd5eapi.co';

/**
 * Resolve a stat block's `image` value (or a bare slug) to an absolute URL.
 * Returns `null` when there is nothing usable to show.
 */
export function monsterImageUrl(imageOrSlug: string | undefined | null): string | null {
  if (!imageOrSlug) return null;
  const v = imageOrSlug.trim();
  if (!v) return null;
  if (v.startsWith('http://') || v.startsWith('https://') || v.startsWith('data:')) return v;
  if (v.startsWith('/')) return `${MONSTER_ART_ORIGIN}${v}`;
  // treat anything else as a slug
  return `${MONSTER_ART_ORIGIN}/api/images/monsters/${v}.png`;
}
