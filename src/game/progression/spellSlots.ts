/**
 * Standard 5e spell-slot progressions, hardcoded from the published PHB tables. The bundled
 * Open5e class data has a broken/compressed SPELL_SLOTS table (Wizard jumps from 2 first-level
 * slots at L1 straight to L10), so — as with encounter.ts's XP thresholds — these well-known
 * reference tables are the source of truth here.
 *
 * Each row is a length-10 array indexed by slot level (index 0 unused): `[_, L1, L2, ..., L9]`.
 *
 * @module game/progression/spellSlots
 */

type SlotRow = number[]; // length 10, index 0 unused

function row(...counts: number[]): SlotRow {
  const r = [0];
  for (let i = 0; i < 9; i++) r.push(counts[i] ?? 0);
  return r;
}

/** Full casters: Bard, Cleric, Druid, Sorcerer, Wizard. */
export const FULL_CASTER_SLOTS: Record<number, SlotRow> = {
  1: row(2),
  2: row(3),
  3: row(4, 2),
  4: row(4, 3),
  5: row(4, 3, 2),
  6: row(4, 3, 3),
  7: row(4, 3, 3, 1),
  8: row(4, 3, 3, 2),
  9: row(4, 3, 3, 3, 1),
  10: row(4, 3, 3, 3, 2),
  11: row(4, 3, 3, 3, 2, 1),
  12: row(4, 3, 3, 3, 2, 1),
  13: row(4, 3, 3, 3, 2, 1, 1),
  14: row(4, 3, 3, 3, 2, 1, 1),
  15: row(4, 3, 3, 3, 2, 1, 1, 1),
  16: row(4, 3, 3, 3, 2, 1, 1, 1),
  17: row(4, 3, 3, 3, 2, 1, 1, 1, 1),
  18: row(4, 3, 3, 3, 3, 1, 1, 1, 1),
  19: row(4, 3, 3, 3, 3, 2, 1, 1, 1),
  20: row(4, 3, 3, 3, 3, 2, 2, 1, 1),
};

/** Half casters: Paladin, Ranger. No slots at level 1. */
export const HALF_CASTER_SLOTS: Record<number, SlotRow> = {
  1: row(),
  2: row(2),
  3: row(3),
  4: row(3),
  5: row(4, 2),
  6: row(4, 2),
  7: row(4, 3),
  8: row(4, 3),
  9: row(4, 3, 2),
  10: row(4, 3, 2),
  11: row(4, 3, 3),
  12: row(4, 3, 3),
  13: row(4, 3, 3, 1),
  14: row(4, 3, 3, 1),
  15: row(4, 3, 3, 2),
  16: row(4, 3, 3, 2),
  17: row(4, 3, 3, 3, 1),
  18: row(4, 3, 3, 3, 1),
  19: row(4, 3, 3, 3, 2),
  20: row(4, 3, 3, 3, 2),
};

/** Third casters: Eldritch Knight, Arcane Trickster. No slots before level 3. */
export const THIRD_CASTER_SLOTS: Record<number, SlotRow> = {
  1: row(),
  2: row(),
  3: row(2),
  4: row(3),
  5: row(3),
  6: row(3),
  7: row(4, 2),
  8: row(4, 2),
  9: row(4, 2),
  10: row(4, 3),
  11: row(4, 3),
  12: row(4, 3),
  13: row(4, 3, 2),
  14: row(4, 3, 2),
  15: row(4, 3, 2),
  16: row(4, 3, 3),
  17: row(4, 3, 3),
  18: row(4, 3, 3),
  19: row(4, 3, 3, 1),
  20: row(4, 3, 3, 1),
};

/** Warlock pact magic: a few slots, all at one level, recharged on a short rest. */
export const PACT_MAGIC: Record<number, { slots: number; level: number }> = {
  1: { slots: 1, level: 1 },
  2: { slots: 2, level: 1 },
  3: { slots: 2, level: 2 },
  4: { slots: 2, level: 2 },
  5: { slots: 2, level: 3 },
  6: { slots: 2, level: 3 },
  7: { slots: 2, level: 4 },
  8: { slots: 2, level: 4 },
  9: { slots: 2, level: 5 },
  10: { slots: 2, level: 5 },
  11: { slots: 3, level: 5 },
  12: { slots: 3, level: 5 },
  13: { slots: 3, level: 5 },
  14: { slots: 3, level: 5 },
  15: { slots: 3, level: 5 },
  16: { slots: 3, level: 5 },
  17: { slots: 4, level: 5 },
  18: { slots: 4, level: 5 },
  19: { slots: 4, level: 5 },
  20: { slots: 4, level: 5 },
};

/** The spellcasting ability for each SRD class (used for the spell save DC and spell attack bonus). */
export const SPELLCASTING_ABILITY: Record<string, 'int' | 'wis' | 'cha'> = {
  Bard: 'cha',
  Cleric: 'wis',
  Druid: 'wis',
  Paladin: 'cha',
  Ranger: 'wis',
  Sorcerer: 'cha',
  Warlock: 'cha',
  Wizard: 'int',
};

/** Spellcasting ability for a class, or 'int' as a harmless default for the third-caster subclasses. */
export function spellcastingAbility(className: string, subclassName?: string): 'int' | 'wis' | 'cha' {
  if (SPELLCASTING_ABILITY[className]) return SPELLCASTING_ABILITY[className];
  if (subclassName === 'Arcane Trickster' || subclassName === 'Eldritch Knight') return 'int';
  return 'int';
}

export type CasterTier = 'full' | 'half' | 'third' | 'pact' | 'none';

const FULL_CLASSES = new Set(['Bard', 'Cleric', 'Druid', 'Sorcerer', 'Wizard']);
const HALF_CLASSES = new Set(['Paladin', 'Ranger']);
const THIRD_SUBCLASSES = new Set(['Eldritch Knight', 'Arcane Trickster']);

/** The caster tier for a class (+ optional subclass, for the third-caster martial subclasses). */
export function casterTier(className: string, subclassName?: string): CasterTier {
  if (className === 'Warlock') return 'pact';
  if (FULL_CLASSES.has(className)) return 'full';
  if (HALF_CLASSES.has(className)) return 'half';
  if (subclassName && THIRD_SUBCLASSES.has(subclassName)) return 'third';
  return 'none';
}

export interface SpellcastingSlots {
  tier: CasterTier;
  /** Length-10 slot-count array, index 1..9. All zeros for a non-caster. */
  slotsMax: number[];
  recharge: 'shortRest' | 'longRest';
}

/** Resolves a character's spell-slot maximums at a given level. */
export function slotsForClassLevel(
  className: string,
  level: number,
  subclassName?: string,
): SpellcastingSlots {
  const tier = casterTier(className, subclassName);
  const clamped = Math.max(1, Math.min(20, level));
  if (tier === 'full') {
    return { tier, slotsMax: [...FULL_CASTER_SLOTS[clamped]], recharge: 'longRest' };
  }
  if (tier === 'half') {
    return { tier, slotsMax: [...HALF_CASTER_SLOTS[clamped]], recharge: 'longRest' };
  }
  if (tier === 'third') {
    return { tier, slotsMax: [...THIRD_CASTER_SLOTS[clamped]], recharge: 'longRest' };
  }
  if (tier === 'pact') {
    const pact = PACT_MAGIC[clamped];
    const slotsMax = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    slotsMax[pact.level] = pact.slots;
    return { tier, slotsMax, recharge: 'shortRest' };
  }
  return { tier: 'none', slotsMax: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], recharge: 'longRest' };
}
