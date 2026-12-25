/**
 * Per-class mechanical feature progression, hardcoded from the SRD class tables (like the spell
 * slot and XP tables). `applyClassFeatures` rebuilds a Character's `featureState` from scratch
 * for its current level + subclass, so it is safe to call after every level-up. The combat
 * resolvers read `featureState` (Extra Attack count, Fighting Style, crit range, Sneak Attack
 * dice, Rage damage, Martial Arts die, Stunning Strike flag, Divine Smite flag, Bardic die).
 *
 * Depth: "chassis + signature feature" — the defining mechanic per class. Sorcerer Metamagic,
 * Wild Shape, Eldritch Invocations, and the level-20 capstones are tracked as coverage gaps in
 * classFeatureCoverage.md (this folder) and featureCoverage.md, not yet mechanical.
 *
 * @module game/progression/classFeatures
 */

import type { Character } from '../../engine/character';

export interface FeatureState {
  /** Attacks beyond the first when taking the Attack action. */
  extraAttacks: number;
  /** Chosen Fighting Style id, or undefined. Narrowed to the mechanically-implemented styles
   *  -- Two-Weapon Fighting is still deferred (see classFeatureCoverage.md); an unimplemented
   *  pick is a compile error rather than a silent no-op. */
  fightingStyle?: 'defense' | 'dueling' | 'archery' | 'great-weapon' | 'protection';
  /** Lowest natural d20 that is a critical hit (20 normally, 19 for a Champion, 18 at L15). */
  critRange: number;
  /** Rogue Sneak Attack: this many d6, once per turn, on advantage or an ally adjacent. */
  sneakAttackDice: number;
  /** Barbarian Rage: bonus melee damage while raging. */
  rageDamage: number;
  /** Monk Martial Arts die (e.g. "1d6"). */
  martialArtsDie?: string;
  /** Monk Ki save DC helper flag / Stunning Strike available. */
  stunningStrike: boolean;
  /** Paladin can spend a slot on a hit for +2d8 radiant. */
  divineSmite: boolean;
  /** Bard Bardic Inspiration die (e.g. "d6"). */
  bardicDie?: string;
  /** Fighting Style: Protection — reaction to impose disadvantage on an attack against a
   *  nearby ally while wielding a shield. */
  protection: boolean;
  /** Rogue Uncanny Dodge (level 5) — reaction to halve one instance of attack damage. */
  uncannyDodge: boolean;
  /** College of Lore bard Cutting Words — the Bardic Inspiration die spent as a reaction to
   *  subtract from an attacker's roll. Undefined for non-Lore bards. */
  cuttingWords?: string;
}

const DEFAULTS: FeatureState = {
  extraAttacks: 0,
  critRange: 20,
  sneakAttackDice: 0,
  rageDamage: 0,
  stunningStrike: false,
  divineSmite: false,
  protection: false,
  uncannyDodge: false,
};

/** Extra Attack progression by class. */
function extraAttacksFor(cls: string, level: number): number {
  if (cls === 'Fighter') return level >= 20 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0;
  if (['Barbarian', 'Paladin', 'Ranger', 'Monk'].includes(cls)) return level >= 5 ? 1 : 0;
  return 0;
}

/** Barbarian Rage bonus damage by level. */
function rageDamageFor(level: number): number {
  return level >= 16 ? 4 : level >= 9 ? 3 : 2;
}

/** Monk Martial Arts die by level. */
function martialArtsDieFor(level: number): string {
  return level >= 17 ? '1d12' : level >= 11 ? '1d10' : level >= 5 ? '1d8' : '1d6';
}

/** Champion improved-crit range. */
function championCritRange(level: number): number {
  return level >= 15 ? 18 : level >= 3 ? 19 : 20;
}

/**
 * SRD 2024 gives each class exactly one subclass, chosen at level 3. There's nothing to pick,
 * so `applyClassFeatures` auto-assigns it at level 3+ (a `PartyMemberChoice.subclass`, if the
 * creation UI ever offers alternatives, still wins). Names match the `name` field in
 * `public/srd2024/subclasses/*.json`.
 */
export const SUBCLASS_BY_CLASS: Record<string, string> = {
  Barbarian: 'Path of the Berserker',
  Bard: 'College of Lore',
  Cleric: 'Life Domain',
  Druid: 'Circle of the Land',
  Fighter: 'Champion',
  Monk: 'Warrior of the Open Hand',
  Paladin: 'Oath of Devotion',
  Ranger: 'Hunter',
  Rogue: 'Thief',
  Sorcerer: 'Draconic Sorcery',
  Warlock: 'Fiend Patron',
  Wizard: 'Evoker',
};

/** The SRD subclass level (3 for every 2024 class). */
export const SUBCLASS_LEVEL = 3;

/**
 * Rebuilds `character.featureState` for its current class/subclass/level. Preserves an already-
 * chosen `fightingStyle` across re-applies.
 */
export function applyClassFeatures(character: Character): void {
  const cls = character.characterClass ?? '';
  const level = character.level ?? 1;

  // Auto-assign the class's sole SRD subclass at level 3 (SRD 2024 has one per class, so
  // there is nothing to pick). An explicit `character.subclass` from creation still wins.
  if (!character.subclass && level >= SUBCLASS_LEVEL && SUBCLASS_BY_CLASS[cls]) {
    character.subclass = SUBCLASS_BY_CLASS[cls];
  }
  const sub = character.subclass;
  const prev = (character.featureState ?? {}) as Partial<FeatureState>;

  const fs: FeatureState = {
    ...DEFAULTS,
    fightingStyle: prev.fightingStyle,
  };

  fs.extraAttacks = extraAttacksFor(cls, level);

  if (cls === 'Fighter' && level >= 2) {
    character.addResource('Action Surge', level >= 17 ? 2 : 1, 'shortRest');
  }
  if (cls === 'Rogue') {
    fs.sneakAttackDice = Math.ceil(level / 2);
    fs.uncannyDodge = level >= 5;
  }
  if (cls === 'Barbarian') {
    fs.rageDamage = rageDamageFor(level);
  }
  if (cls === 'Monk') {
    fs.martialArtsDie = martialArtsDieFor(level);
    fs.stunningStrike = level >= 5;
  }
  if (cls === 'Paladin') {
    // SRD 5.2 (2024): Divine Smite is a level-1 spell, not a level-2 class feature (the 2014
    // gate this used to use). In practice this rarely matters -- Paladin has no spell slots
    // until level 2 either way, so the "Attack (Smite)" choice's own slot-availability check
    // still gates it -- but the flag itself should be correct.
    fs.divineSmite = level >= 1;
  }
  if (cls === 'Bard') {
    fs.bardicDie = level >= 15 ? 'd12' : level >= 10 ? 'd10' : level >= 5 ? 'd8' : 'd6';
  }
  // Sorcerer Metamagic has no consumer in the engine (see classFeatureCoverage.md), so it is
  // not tracked at all -- once a per-cast picker exists it can be seeded here the same way
  // `fightingStyle` is seeded from PartyMemberChoice.

  // Subclass hooks.
  if (sub === 'Champion') {
    fs.critRange = championCritRange(level);
  }
  // College of Lore — Cutting Words (level 3): the Bardic Inspiration die spent as a reaction.
  if (sub === 'College of Lore') {
    fs.cuttingWords = fs.bardicDie;
  }

  // A default Fighting Style for the martial classes if none was chosen. SRD 2024: Fighter
  // gets it at level 1, Paladin and Ranger at level 2.
  const fsMinLevel = cls === 'Fighter' ? 1 : 2;
  if (!fs.fightingStyle && ['Fighter', 'Paladin', 'Ranger'].includes(cls) && level >= fsMinLevel) {
    fs.fightingStyle = cls === 'Ranger' ? 'archery' : 'defense';
  }
  fs.protection = fs.fightingStyle === 'protection';

  character.featureState = fs as unknown as Record<string, unknown>;

  // Passive traits that feed effectiveAC / equipment bonuses. Rebuild from scratch so repeated
  // applies don't stack.
  character.traits = character.traits.filter((t) => !t.name.startsWith('Fighting Style:'));
  if (fs.fightingStyle === 'defense') {
    character.addTrait({ name: 'Fighting Style: Defense', source: 'class', acBonus: 1 });
  }
}

/** Typed read of a character's feature state (fills defaults). */
export function featureState(character: Character): FeatureState {
  return { ...DEFAULTS, ...((character.featureState ?? {}) as Partial<FeatureState>) };
}
