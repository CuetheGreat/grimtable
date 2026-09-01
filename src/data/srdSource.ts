/**
 * Async access to the bundled 2024 SRD data (public/srd2024/). Replaces dnd_mcp/src/srd2024.ts's
 * synchronous `fs` finders with `fetch` against static JSON + a generated manifest
 * (public/srd2024/index.json, produced by scripts/build-srd-index.mjs).
 *
 * Every finder is async, memoised per slug, and falls back to a fuzzy manifest lookup when an
 * exact slug misses. `__setSrdFetch` is the test seam.
 *
 * @module data/srdSource
 */

import { fuzzyMatch, srdSlugify } from '../engine/fuzzyMatch';

/** Served relative to the page so it works under a GitHub Pages sub-path. */
const SRD_BASE = 'srd2024/';

export type SrdCategory =
  | 'classes'
  | 'subclasses'
  | 'species'
  | 'backgrounds'
  | 'feats'
  | 'armor'
  | 'weapons'
  | 'spells';

export interface SrdIndexEntry {
  slug: string;
  name: string;
}

export interface SrdSpellIndexEntry extends SrdIndexEntry {
  level: number;
  classes: string[];
}

export interface SrdIndex {
  classes: SrdIndexEntry[];
  subclasses: SrdIndexEntry[];
  species: SrdIndexEntry[];
  backgrounds: SrdIndexEntry[];
  feats: SrdIndexEntry[];
  armor: SrdIndexEntry[];
  weapons: SrdIndexEntry[];
  spells: SrdSpellIndexEntry[];
}

/** Test seam: swap the fetch implementation (e.g. one backed by the real bundled files on disk). */
let fetchImpl: typeof fetch = (...args) => fetch(...args);
let indexPromise: Promise<SrdIndex | null> | null = null;
const recordCache = new Map<string, unknown>();

export function __setSrdFetch(fn: typeof fetch | null): void {
  fetchImpl = fn ?? ((...args) => fetch(...args));
  indexPromise = null;
  recordCache.clear();
}

/** Load and cache the whole SRD manifest. Returns null if unreadable. */
export async function loadSrdIndex(): Promise<SrdIndex | null> {
  if (!indexPromise) {
    indexPromise = (async () => {
      try {
        const res = await fetchImpl(`${SRD_BASE}index.json`);
        if (!res.ok) return null;
        return (await res.json()) as SrdIndex;
      } catch {
        return null;
      }
    })();
  }
  return indexPromise;
}

/** Entries in one category (from the manifest). */
export async function listCategory(category: SrdCategory): Promise<SrdIndexEntry[]> {
  const index = await loadSrdIndex();
  return index?.[category] ?? [];
}

async function fetchRecord<T>(category: SrdCategory, slug: string): Promise<T | null> {
  const key = `${category}/${slug}`;
  if (recordCache.has(key)) return (recordCache.get(key) as T) ?? null;
  let record: T | null = null;
  try {
    const res = await fetchImpl(`${SRD_BASE}${category}/${slug}.json`);
    if (res.ok) record = (await res.json()) as T;
  } catch {
    record = null;
  }
  recordCache.set(key, record);
  return record;
}

/**
 * Resolves a display name (or slug) to a record: exact slug first, then a fuzzy match on the
 * manifest's slugs, then a fuzzy match on names. Throws if nothing resolves — mirrors
 * dnd_mcp/src/srd2024.ts's "not found" contract so callers can rely on a record or an error.
 */
async function findRecord<T>(category: SrdCategory, label: string, name: string): Promise<T> {
  const wanted = srdSlugify(name);
  const direct = await fetchRecord<T>(category, wanted);
  if (direct) return direct;

  const entries = await listCategory(category);
  if (entries.length > 0) {
    const bySlug = fuzzyMatch(
      wanted,
      entries.map((e) => e.slug),
    );
    if (bySlug) {
      const hit = await fetchRecord<T>(category, bySlug);
      if (hit) return hit;
    }
    const byName = fuzzyMatch(
      name,
      entries.map((e) => e.name),
    );
    if (byName) {
      const slug = entries.find((e) => e.name === byName)?.slug;
      if (slug) {
        const hit = await fetchRecord<T>(category, slug);
        if (hit) return hit;
      }
    }
  }
  throw new Error(`SRD 2024 ${label} "${name}" not found`);
}

export const findClass2024 = <T = unknown>(name: string) => findRecord<T>('classes', 'class', name);
export const findSubclass2024 = <T = unknown>(name: string) =>
  findRecord<T>('subclasses', 'subclass', name);
export const findSpecies2024 = <T = unknown>(name: string) =>
  findRecord<T>('species', 'species', name);
export const findBackground2024 = <T = unknown>(name: string) =>
  findRecord<T>('backgrounds', 'background', name);
export const findFeat2024 = <T = unknown>(name: string) => findRecord<T>('feats', 'feat', name);
export const findArmor2024 = <T = unknown>(name: string) => findRecord<T>('armor', 'armor', name);
export const findWeapon2024 = <T = unknown>(name: string) =>
  findRecord<T>('weapons', 'weapon', name);
export const findSpell2024 = <T = unknown>(name: string) => findRecord<T>('spells', 'spell', name);

export const listClasses2024 = () => listCategory('classes');
export const listSubclasses2024 = () => listCategory('subclasses');
export const listSpecies2024 = () => listCategory('species');
export const listBackgrounds2024 = () => listCategory('backgrounds');
export const listFeats2024 = () => listCategory('feats');
export const listArmor2024 = () => listCategory('armor');
export const listWeapons2024 = () => listCategory('weapons');

/** Spell manifest entries, optionally filtered by class name and/or an inclusive max level. */
export async function listSpells2024(filter?: {
  className?: string;
  maxLevel?: number;
}): Promise<SrdSpellIndexEntry[]> {
  const index = await loadSrdIndex();
  let spells = index?.spells ?? [];
  if (filter?.className) {
    const c = filter.className.toLowerCase();
    spells = spells.filter((s) => s.classes.some((n) => n.toLowerCase() === c));
  }
  if (filter?.maxLevel !== undefined) {
    spells = spells.filter((s) => s.level <= filter.maxLevel!);
  }
  return spells;
}

/** True if the manifest loaded — used to decide whether SRD-backed features are available. */
export async function srdAvailable(): Promise<boolean> {
  return (await loadSrdIndex()) !== null;
}
