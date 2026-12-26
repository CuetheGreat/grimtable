/**
 * Local 5e SRD monster source. Reads bundled 2014-SRD stat blocks from public/srd/monsters/
 * (served same-origin). Ported from dungeon-roguelike/src/entities/srdMonsterSource.ts; the
 * `SrdStatBlock` type keeps the full stat block on disk rather than the lossy single-attack
 * subset the old game flattened it to.
 *
 * NB: the combat engine (`game/combat/Monster.ts`) currently consumes only `actions`,
 * `proficiencies`, the ability scores, `condition_immunities`, and the three `damage_*`
 * lists. `SrdAction.usage`/`.dc` and a handful of `special_abilities` feed `monsterActions.ts`.
 * `reactions`, `senses` and `languages` are preserved but not yet wired to any mechanic.
 *
 * @module data/monsterSource
 */

import { fuzzyMatch, srdSlugify } from '../engine/fuzzyMatch';

const SRD_BASE = 'srd/monsters/';

export interface MonsterIndexEntry {
  slug: string;
  name: string;
  cr: number;
  type: string;
  xp: number;
  /** Lives in water and can barely move out of it. */
  aquatic?: boolean;
}

export interface SrdDamage {
  damage_type?: { name?: string };
  damage_dice?: string;
}

export interface SrdAction {
  name: string;
  desc?: string;
  attack_bonus?: number;
  damage?: SrdDamage[];
  /** Present on "Multiattack" and on recharge abilities like a dragon's breath. */
  usage?: { type?: string; times?: number; dice?: string; min_value?: number };
  dc?: { dc_type?: { name?: string }; dc_value?: number; success_type?: string };
}

/** The raw 2014 SRD stat block. A faithful superset — nothing is flattened away on load. */
export interface SrdStatBlock {
  index: string;
  name: string;
  size?: string;
  type: string;
  subtype?: string;
  alignment?: string;
  hit_points: number;
  hit_dice?: string;
  armor_class: Array<{ type: string; value: number }>;
  challenge_rating: number;
  xp: number;
  proficiency_bonus?: number;
  speed: { walk?: string; fly?: string; swim?: string; climb?: string; burrow?: string; hover?: boolean };
  strength?: number;
  dexterity?: number;
  constitution?: number;
  intelligence?: number;
  wisdom?: number;
  charisma?: number;
  /** e.g. [{ proficiency: { name: "Saving Throw: DEX" }, value: 5 }, ...] */
  proficiencies?: Array<{ proficiency: { index?: string; name: string }; value: number }>;
  senses?: Record<string, string | number>;
  languages?: string;
  actions?: SrdAction[];
  special_abilities?: SrdAction[];
  legendary_actions?: SrdAction[];
  reactions?: SrdAction[];
  damage_resistances?: string[];
  damage_immunities?: string[];
  damage_vulnerabilities?: string[];
  condition_immunities?: Array<{ index: string; name: string }>;
  image?: string;
}

let fetchImpl: typeof fetch = (...args) => fetch(...args);
let indexPromise: Promise<MonsterIndexEntry[]> | null = null;
const statBlockCache = new Map<string, SrdStatBlock | null>();

/** Test seam: swap the fetch implementation. */
export function __setMonsterFetch(fn: typeof fetch | null): void {
  fetchImpl = fn ?? ((...args) => fetch(...args));
  indexPromise = null;
  statBlockCache.clear();
}

/** Load and cache the monster index. Returns [] if it can't be read. */
export async function loadMonsterIndex(): Promise<MonsterIndexEntry[]> {
  if (!indexPromise) {
    indexPromise = (async () => {
      try {
        const res = await fetchImpl(`${SRD_BASE}index.json`);
        if (!res.ok) return [];
        return (await res.json()) as MonsterIndexEntry[];
      } catch {
        return [];
      }
    })();
  }
  return indexPromise;
}

/** Load one full stat block by slug. Returns null if missing or unreadable. */
export async function loadStatBlock(slug: string): Promise<SrdStatBlock | null> {
  if (statBlockCache.has(slug)) return statBlockCache.get(slug) ?? null;
  let block: SrdStatBlock | null = null;
  try {
    const res = await fetchImpl(`${SRD_BASE}${slug}.json`);
    if (res.ok) block = (await res.json()) as SrdStatBlock;
  } catch {
    block = null;
  }
  statBlockCache.set(slug, block);
  return block;
}

/** Resolve a display name (or slug) to a real index slug — exact first, then fuzzy on names, then slugs. */
export async function resolveSlug(nameOrSlug: string): Promise<string | null> {
  const index = await loadMonsterIndex();
  if (index.length === 0) return null;

  const wanted = srdSlugify(nameOrSlug);
  if (index.some((e) => e.slug === wanted)) return wanted;

  const byName = fuzzyMatch(
    nameOrSlug,
    index.map((e) => e.name),
  );
  if (byName) return index.find((e) => e.name === byName)?.slug ?? null;

  const bySlug = fuzzyMatch(
    wanted,
    index.map((e) => e.slug),
  );
  return bySlug ?? null;
}

/** Index entries at exactly this challenge rating. */
export async function entriesForCR(cr: number): Promise<MonsterIndexEntry[]> {
  return (await loadMonsterIndex()).filter((e) => e.cr === cr);
}

/** Index entries within an inclusive challenge-rating range. */
export async function entriesForCRRange(
  minCR: number,
  maxCR: number,
): Promise<MonsterIndexEntry[]> {
  return (await loadMonsterIndex()).filter((e) => e.cr >= minCR && e.cr <= maxCR);
}
