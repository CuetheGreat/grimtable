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
  /** Chosen Fighting Style id, or undefined. Narrowed to the four mechanically-implemented
   *  styles -- Two-Weapon Fighting and Protection are deferred (see classFeatureCoverage.md);
   *  an unimplemented pick is now a compile error rather than a silent no-op. */
  fightingStyle?: 'defense' | 'dueling' | 'archery' | 'great-weapon';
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
  /** Sorcerer: metamagic options known (names). */
  metamagic: string[];
}

const DEFAULTS: FeatureState = {
  extraAttacks: 0,
  critRange: 20,
  sneakAttackDice: 0,
  rageDamage: 0,
  stunningStrike: false,
  divineSmite: false,
  metamagic: [],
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
 * Rebuilds `character.featureState` for its current class/subclass/level. Preserves an already-
 * chosen `fightingStyle` and any known `metamagic` picks across re-applies.
 */
export function applyClassFeatures(character: Character): void {
  const cls = character.characterClass ?? '';
  const sub = character.subclass;
  const level = character.level ?? 1;
  const prev = (character.featureState ?? {}) as Partial<FeatureState>;

  const fs: FeatureState = {
    ...DEFAULTS,
    fightingStyle: prev.fightingStyle,
    metamagic: prev.metamagic ?? [],
  };

  fs.extraAttacks = extraAttacksFor(cls, level);

  if (cls === 'Rogue') {
    fs.sneakAttackDice = Math.ceil(level / 2);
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
  // Metamagic (Sorcerer, from level 3) has no consumer anywhere in the engine yet -- see
  // classFeatureCoverage.md. `fs.metamagic` stays empty rather than silently granting picks
  // the player never made; once a real picker exists, seed it from the player's choice here
  // the same way `fightingStyle` is seeded from PartyMemberChoice.

  // Subclass hooks.
  if (sub === 'Champion') {
    fs.critRange = championCritRange(level);
  }

  // A default Fighting Style for the martial classes if none was chosen.
  if (!fs.fightingStyle && ['Fighter', 'Paladin', 'Ranger'].includes(cls) && level >= 1) {
    fs.fightingStyle = cls === 'Ranger' ? 'archery' : 'defense';
  }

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
