/**
 * A small static table of SRD weapon stats for the weapons that show up in starting equipment,
 * plus a resolver that picks a Character's primary weapon from what they have equipped. Kept static (not
 * an async SRD fetch) so attack resolution stays synchronous.
 *
 * @module game/combat/weapons
 */

import type { Ability, Character } from '../../engine/character';
import { featureState } from '../progression/classFeatures';

export interface WeaponStats {
  name: string;
  /** One-handed damage notation without the ability modifier (added by the engine). */
  dice: string;
  type: string;
  finesse?: boolean;
  /** True for any weapon that makes a ranged attack (bows, crossbows, thrown-primary). Gates the
   *  Archery fighting style, the one-handed-melee checks, and rage's melee-only damage bonus. */
  ranged?: boolean;
  /** `[normal, long]` reach in feet. Omitted = a plain 5-ft melee weapon. Attacks beyond `normal`
   *  (up to `long`) are at disadvantage; beyond `long` they can't be made. */
  range?: [normal: number, long: number];
  /** Two-handed damage notation, if the weapon has the Versatile property. */
  versatile?: string;
  /** Rough martial/simple tier, for the auto-picker's preference order. */
  martial?: boolean;
  /** True for a weapon that is inherently two-handed (no one-handed form at all) -- gates
   *  Great Weapon Fighting alongside a versatile weapon's two-handed die (see wieldedTwoHanded
   *  on ResolvedWeapon). */
  twoHanded?: boolean;
  /** 5e Reach property — the weapon strikes (and threatens opportunity attacks) at 10 ft. */
  reach?: boolean;
}

/**
 * The `[normal, long]` reach in feet for a *normal attack* with `stats`. A true ranged weapon
 * (bow / crossbow / sling) uses its range; a Reach melee weapon strikes at 10 ft; every other
 * melee weapon at 5 ft — a thrown melee weapon's `range` describes a throw action, which isn't
 * modelled as its default attack, so it must not let a dagger or spear strike at a distance.
 */
export function weaponRange(stats: WeaponStats): [number, number] {
  if (stats.ranged) return stats.range ?? [5, 5];
  return stats.reach ? [10, 10] : [5, 5];
}

const W = (
  name: string,
  dice: string,
  type: string,
  extra: Partial<WeaponStats> = {},
): [string, WeaponStats] => [name.toLowerCase(), { name, dice, type, ...extra }];

export const WEAPON_STATS: Record<string, WeaponStats> = Object.fromEntries([
  // Simple melee  (thrown weapons carry a `range` but are not `ranged` weapons)
  W('Club', '1d4', 'bludgeoning'),
  W('Dagger', '1d4', 'piercing', { finesse: true, range: [20, 60] }),
  W('Greatclub', '1d8', 'bludgeoning'),
  W('Handaxe', '1d6', 'slashing', { range: [20, 60] }),
  W('Javelin', '1d6', 'piercing', { range: [30, 120] }),
  W('Light Hammer', '1d4', 'bludgeoning', { range: [20, 60] }),
  W('Mace', '1d6', 'bludgeoning'),
  W('Quarterstaff', '1d6', 'bludgeoning', { versatile: '1d8' }),
  W('Sickle', '1d4', 'slashing'),
  W('Spear', '1d6', 'piercing', { versatile: '1d8', range: [20, 60] }),
  // Simple ranged
  W('Light Crossbow', '1d8', 'piercing', { ranged: true, range: [80, 320] }),
  W('Dart', '1d4', 'piercing', { finesse: true, ranged: true, range: [20, 60] }),
  W('Shortbow', '1d6', 'piercing', { ranged: true, range: [80, 320] }),
  W('Sling', '1d4', 'bludgeoning', { ranged: true, range: [30, 120] }),
  // Martial melee
  W('Battleaxe', '1d8', 'slashing', { versatile: '1d10', martial: true }),
  W('Flail', '1d8', 'bludgeoning', { martial: true }),
  W('Glaive', '1d10', 'slashing', { martial: true, twoHanded: true, reach: true }),
  W('Greataxe', '1d12', 'slashing', { martial: true, twoHanded: true }),
  W('Greatsword', '2d6', 'slashing', { martial: true, twoHanded: true }),
  W('Halberd', '1d10', 'slashing', { martial: true, twoHanded: true, reach: true }),
  W('Longsword', '1d8', 'slashing', { versatile: '1d10', martial: true }),
  W('Maul', '2d6', 'bludgeoning', { martial: true, twoHanded: true }),
  W('Morningstar', '1d8', 'piercing', { martial: true }),
  W('Rapier', '1d8', 'piercing', { finesse: true, martial: true }),
  W('Scimitar', '1d6', 'slashing', { finesse: true, martial: true }),
  W('Shortsword', '1d6', 'piercing', { finesse: true, martial: true }),
  W('Trident', '1d6', 'piercing', { versatile: '1d8', martial: true }),
  W('War Pick', '1d8', 'piercing', { martial: true }),
  W('Warhammer', '1d8', 'bludgeoning', { versatile: '1d10', martial: true }),
  W('Whip', '1d4', 'slashing', { finesse: true, martial: true, reach: true }),
  // Martial ranged
  W('Hand Crossbow', '1d6', 'piercing', { ranged: true, martial: true, range: [30, 120] }),
  W('Heavy Crossbow', '1d10', 'piercing', { ranged: true, martial: true, range: [100, 400] }),
  W('Alchemical Bomb', '1d8', 'fire', { ranged: true, martial: true, range: [20, 60] }),
  W('Longbow', '1d8', 'piercing', { ranged: true, martial: true, range: [150, 600] }),
]);

/**
 * Unarmed strike fallback. 5e's unarmed strike is a flat 1 + STR mod; `1d2` (avg 1.5) is a close
 * stand-in that keeps a valid dice notation. Only reached if a PC somehow carries no weapon.
 */
export const UNARMED: WeaponStats = { name: 'Unarmed Strike', dice: '1d2', type: 'bludgeoning' };

/** Strips a leading quantity ("2 Daggers" -> "dagger") and normalises to singular-ish. */
function normaliseItemName(raw: string): string {
  return raw
    .replace(/^\d+\s+/, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/s$/, '');
}

export interface ResolvedWeapon {
  stats: WeaponStats;
  /** Ability the attack uses: dex for a finesse/ranged weapon when dex beats str, else str. */
  ability: Ability;
  /** The damage notation actually used (versatile two-handed form when the wielder has a free hand). */
  dice: string;
  /** True when this weapon is being wielded two-handed -- either inherently two-handed
   *  (WeaponStats.twoHanded) or a versatile weapon resolved to its two-handed die. Gates the
   *  Great Weapon Fighting style. */
  wieldedTwoHanded: boolean;
}

/** The SRD weapon an item name stands for ("8 Javelins" is a Javelin), if it is one. */
export function weaponStatsFor(itemName: string): WeaponStats | undefined {
  return WEAPON_STATS[normaliseItemName(itemName)];
}

/** Every equipped item that maps to a known SRD weapon, best (martial) tier first. */
function weaponCandidates(character: Character): WeaponStats[] {
  const candidates: WeaponStats[] = [];
  for (const item of character.inventory) {
    const stats = item.equipped && weaponStatsFor(item.name);
    if (stats) candidates.push(stats);
  }
  return candidates.sort((a, b) => Number(b.martial ?? false) - Number(a.martial ?? false));
}

/** Attach the attack ability (DEX for finesse/ranged when DEX beats STR) and the dice actually used. */
function finishWeapon(stats: WeaponStats, character: Character): ResolvedWeapon {
  const strMod = character.abilityModifier('str');
  const dexMod = character.abilityModifier('dex');
  const useDex = (stats.finesse || stats.ranged) && dexMod > strMod;
  const ability: Ability = useDex ? 'dex' : 'str';
  // A shield occupies the off hand -- a versatile weapon resolves to its one-handed die when
  // one is equipped, its two-handed die otherwise (free hand assumed).
  const hasShield = character.inventory.some((i) => i.slot === 'shield' && i.equipped);
  const dice = stats.versatile && !hasShield ? stats.versatile : stats.dice;
  const wieldedTwoHanded = !!stats.twoHanded || dice === stats.versatile;
  return { stats, ability, dice, wieldedTwoHanded };
}

/** The unarmed strike stats for `character` -- Monk Martial Arts die, else Tavern Brawler's
 *  1d4, else the default 1d2. Shared by resolvePrimaryWeapon (inventory fallback) and Flurry
 *  of Blows (which always strikes unarmed, regardless of what's equipped). */
function unarmedStats(character: Character): WeaponStats {
  const martialArtsDie = featureState(character).martialArtsDie;
  if (character.characterClass === 'Monk' && martialArtsDie) {
    return { ...UNARMED, dice: martialArtsDie };
  }
  if ((character.feats ?? []).includes('Tavern Brawler')) {
    return { ...UNARMED, dice: '1d4' };
  }
  return UNARMED;
}

/**
 * Picks a Character's primary weapon: the best-tier melee weapon they have equipped that resolves
 * to a known SRD weapon, then a ranged one, then an unarmed strike. Chooses DEX for finesse/ranged weapons
 * when DEX exceeds STR.
 */
export function resolvePrimaryWeapon(character: Character): ResolvedWeapon {
  const held = weaponCandidates(character);
  const stats = held.find((s) => !s.ranged) ?? held[0] ?? unarmedStats(character);
  return finishWeapon(stats, character);
}

/** Resolves an unarmed strike specifically, regardless of what the character has equipped --
 *  used by Monk Flurry of Blows, which always strikes unarmed. */
export function resolveUnarmedStrike(character: Character): ResolvedWeapon {
  return finishWeapon(unarmedStats(character), character);
}

export interface ResolvedWeapons {
  /** Always present — the primary weapon, unarmed strike if none is equipped. */
  melee: ResolvedWeapon;
  /** The best ranged weapon (bow / crossbow / sling), if one is equipped. Ammo not modelled. */
  ranged?: ResolvedWeapon;
}

/**
 * Resolves the primary weapon *and* the best ranged weapon so combat can offer an attack with
 * either — a Rogue/Ranger carrying a bow can kite instead of being forced into melee. `ranged`
 * is set only when a distinct `ranged`-flagged weapon exists that isn't already the primary.
 */
export function resolveWeapons(character: Character): ResolvedWeapons {
  const melee = resolvePrimaryWeapon(character);
  const rangedStats = weaponCandidates(character).find((s) => s.ranged);
  if (!rangedStats || rangedStats === melee.stats) return { melee };
  return { melee, ranged: finishWeapon(rangedStats, character) };
}
