/**
 * A stateful player character built on dice.ts's pure mechanics. Vendored from
 * dnd_mcp/src/character.ts as-is, except: the `./dice.js` import is extensionless, and
 * `MagicItemRuleset` is inlined here rather than imported from a loot module.
 */

import {
  roll4d6DropLowest,
  rollCheck,
  rollDamage,
  rollDie,
  type AbilityScoreRollResult,
  type CheckResult,
  type D20RollResult,
  type DamageRollResult,
} from './dice';

/** Which SRD magic-items cache an item name resolves against. */
export type MagicItemRuleset = '2014' | '2024';

/** The six 5e ability score keys. */
export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export interface AbilityScores {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

/**
 * An active condition on a Character. `level` is only meaningful for "Exhaustion" (1-6, the 2024
 * PHB's cumulative model). `roundsRemaining` is an optional duration, decremented by
 * `tickConditions()`; omitted means indefinite (until explicitly removed).
 */
export interface Condition {
  name: string;
  level?: number;
  roundsRemaining?: number;
  /** Repeated at the end of each of the creature's turns; a success ends the condition. */
  save?: ConditionSave;
}

export interface ConditionSave {
  ability: Ability;
  dc: number;
}

/**
 * Adds a condition to a condition list, per 5e's rules. "Exhaustion" stacks: re-adding it
 * increases the existing level by `options.level` (default 1), capped at 6, rather than
 * duplicating. Any other condition dedupes by name; re-adding one refreshes `roundsRemaining`
 * when passed, otherwise no-ops. Pure and Character-independent so it can also back an
 * ad-hoc/monster `Combatant`'s conditions.
 */
export function addConditionToList(
  conditions: Condition[],
  name: string,
  options?: { level?: number; roundsRemaining?: number; save?: ConditionSave },
): Condition[] {
  const existing = conditions.find((c) => c.name === name);
  if (name === 'Exhaustion') {
    const increase = options?.level ?? 1;
    return existing
      ? conditions.map((c) =>
          c.name === 'Exhaustion' ? { ...c, level: Math.min((c.level ?? 0) + increase, 6) } : c,
        )
      : [...conditions, { name, level: Math.min(increase, 6) }];
  }
  if (existing) {
    return options?.roundsRemaining !== undefined
      ? conditions.map((c) =>
          c.name === name ? { ...c, roundsRemaining: options.roundsRemaining } : c,
        )
      : conditions;
  }
  return [
    ...conditions,
    {
      name,
      ...(options?.roundsRemaining !== undefined && { roundsRemaining: options.roundsRemaining }),
      ...(options?.save && { save: options.save }),
    },
  ];
}

/**
 * Removes a condition from a condition list. "Exhaustion" with `options.levels` set reduces the
 * level by that amount instead, dropping the condition entirely once it falls below 1 (per 5e's
 * rule). A no-op if the condition isn't present. Pure and Character-independent.
 */
export function removeConditionFromList(
  conditions: Condition[],
  name: string,
  options?: { levels?: number },
): Condition[] {
  if (name === 'Exhaustion' && options?.levels !== undefined) {
    const existing = conditions.find((c) => c.name === 'Exhaustion');
    if (!existing) return conditions;
    const newLevel = (existing.level ?? 0) - options.levels;
    return newLevel < 1
      ? conditions.filter((c) => c.name !== 'Exhaustion')
      : conditions.map((c) => (c.name === 'Exhaustion' ? { ...c, level: newLevel } : c));
  }
  return conditions.filter((c) => c.name !== name);
}

/**
 * Advances a list of conditions by one round: decrements `roundsRemaining` for each condition
 * that has one, dropping any that reach 0 (an indefinite condition, or Exhaustion's `level`, is
 * left untouched). Pure and Character-independent.
 */
export function tickConditionsList(conditions: Condition[]): Condition[] {
  return conditions
    .map((c) =>
      c.roundsRemaining !== undefined ? { ...c, roundsRemaining: c.roundsRemaining - 1 } : c,
    )
    .filter((c) => c.roundsRemaining === undefined || c.roundsRemaining > 0);
}

/** Per-condition self-side effects on ability checks/attacks/saves, keyed by condition name. */
interface ConditionEffect {
  disadvantageOnAbilityChecks?: boolean;
  disadvantageOnAttacks?: boolean;
  advantageOnAttacks?: boolean;
  disadvantageOnDexSaves?: boolean;
  autoFailStrDexSaves?: boolean;
  autoFailSightChecks?: boolean;
  autoFailHearingChecks?: boolean;
  incapacitated?: boolean;
}

/**
 * Built from the 2014 SRD condition text (materially unchanged from 2024 for these mechanics).
 * Frightened and Charmed are deliberately absent -- their effects hinge on line-of-sight or a
 * relationship model this class can't evaluate, so they stay tracked-only.
 */
const CONDITION_EFFECTS: Record<string, ConditionEffect> = {
  Poisoned: { disadvantageOnAbilityChecks: true, disadvantageOnAttacks: true },
  Restrained: { disadvantageOnAttacks: true, disadvantageOnDexSaves: true },
  Prone: { disadvantageOnAttacks: true },
  Blinded: { disadvantageOnAttacks: true, autoFailSightChecks: true },
  Deafened: { autoFailHearingChecks: true },
  Invisible: { advantageOnAttacks: true },
  Incapacitated: { incapacitated: true },
  Paralyzed: { autoFailStrDexSaves: true, incapacitated: true },
  Petrified: { autoFailStrDexSaves: true, incapacitated: true },
  Stunned: { autoFailStrDexSaves: true, incapacitated: true },
  Unconscious: { autoFailStrDexSaves: true, incapacitated: true },
};

/** Per-condition effects on an attacker targeting a creature with this condition. */
interface TargetConditionEffect {
  attackerAdvantage?: boolean;
  attackerDisadvantage?: boolean;
  autoCritWithinFiveFeet?: boolean;
}

/** Prone isn't listed here -- its advantage/disadvantage depends on range, handled directly in attack(). */
const TARGET_CONDITION_EFFECTS: Record<string, TargetConditionEffect> = {
  Blinded: { attackerAdvantage: true },
  Restrained: { attackerAdvantage: true },
  Petrified: { attackerAdvantage: true },
  Stunned: { attackerAdvantage: true },
  Paralyzed: { attackerAdvantage: true, autoCritWithinFiveFeet: true },
  Unconscious: { attackerAdvantage: true, autoCritWithinFiveFeet: true },
  Invisible: { attackerDisadvantage: true },
};

/**
 * A named limited-use resource pool (Rage, Ki, Sorcery Points, Superiority Dice, Channel
 * Divinity, Second Wind, Action Surge, ...). Generic and SRD-agnostic.
 */
export interface Resource {
  name: string;
  current: number;
  max: number;
  recharge: 'shortRest' | 'longRest' | 'both';
}

/**
 * Optional expiry on a `tempHP` grant -- either a per-round countdown ticked by
 * `tickConditions()`, or a rest boundary cleared by `shortRest()`/`longRest()`.
 */
export type TempHPExpiry =
  | { type: 'rounds'; roundsRemaining: number }
  | { type: 'rest'; recharge: 'shortRest' | 'longRest' };

/**
 * A named item on a character's inventory. `slot` drives equip-time conflict checking (see
 * SLOT_CAPS); an omitted slot is uncapped. The bonus fields only apply while `equipped` is true.
 */
export interface InventoryItem {
  name: string;
  equipped: boolean;
  slot?: 'armor' | 'shield' | 'weapon' | 'ring' | 'cloak' | 'boots' | 'gloves' | 'accessory';
  /** Counts against the party's attunement cap while equipped. */
  attunement?: boolean;
  acBonus?: number;
  attackBonus?: number;
  damageBonus?: number;
  savingThrowBonus?: number;
  abilityCheckBonus?: number;
  /** Skill-check gear: ability-check tags this item helps with (see game/rooms/skillCheck). */
  checkTags?: string[];
  /** Flat bonus added to a check whose tags intersect `checkTags`. */
  checkTagBonus?: number;
  /** Grants Advantage on a check whose tags intersect `checkTags`. */
  checkTagAdvantage?: boolean;
  /** Damage types this item grants Resistance to while equipped, lowercase (mirrors Trait). */
  damageResistances?: string[];
  /** Abilities whose saving throws this item always makes at Advantage while equipped. */
  saveAdvantageAbilities?: Ability[];
  /** Condition names this item grants Advantage on saves to avoid or end while equipped. */
  saveAdvantageVs?: string[];
  /** Party-wide combat aura: each conscious ally mends this much HP at the start of every round. */
  auraRegenPerRound?: number;
  /** Party-wide combat aura: +this to every ally's attack rolls during round 1. */
  auraAttackBonusRound1?: number;
  /** Wearer-only: +this to the wearer's movement speed in combat (feeds the grid move budget). */
  auraSpeedBonus?: number;
  ruleset?: MagicItemRuleset;
  equippedAt?: number;
  /** What a forge left on it, in words. The bonuses are already in the fields above. */
  forged?: string[];
}

/**
 * A permanent bonus source with no equip/slot concept -- active from the moment it's added
 * until removed. For species traits, class features, feats, and background benefits.
 */
export interface Trait {
  name: string;
  source?: 'species' | 'class' | 'subclass' | 'background' | 'feat';
  acBonus?: number;
  attackBonus?: number;
  damageBonus?: number;
  savingThrowBonus?: number;
  abilityCheckBonus?: number;
  /** Condition names this trait grants Advantage on saves to avoid or end (e.g. Fey Ancestry -> ['Charmed']). */
  saveAdvantageVs?: string[];
  /** Abilities whose saving throws this trait always makes at Advantage (e.g. Gnomish Cunning -> ['int','wis','cha']). */
  saveAdvantageAbilities?: Ability[];
  /** Damage types this trait grants Resistance to, lowercase (e.g. Dwarven Resilience -> ['poison']). */
  damageResistances?: string[];
  /** Spellcasting ability chosen for spells this trait grants (Elven Lineage / Fiendish Legacy). */
  spellcastingAbility?: Ability;
}

/** Descriptive-only companion voice profile (never mechanically read). */
export interface CharacterPersona {
  voice: string;
  quirks?: string;
  motivation?: string;
  bondToPlayer?: string;
}

export const SLOT_CAPS: Record<NonNullable<InventoryItem['slot']>, number> = {
  armor: 1,
  shield: 1,
  weapon: 2,
  ring: 2,
  cloak: 1,
  boots: 1,
  gloves: 1,
  accessory: 2,
};

/** "+1 Armor" and the like: laid over the mundane piece in its slot instead of replacing it. */
export const isEnchantment = (name: string): boolean => /^(\+\d|Adamantine) /.test(name);

/** A bare legacy condition string normalizes to a nameless-effect entry; bare "Exhaustion" gets level 1. */
function normalizeCondition(raw: string | Condition): Condition {
  if (typeof raw === 'string') {
    return raw === 'Exhaustion' ? { name: raw, level: 1 } : { name: raw };
  }
  return raw;
}

export function activeConditionEffects(conditions: Condition[]): ConditionEffect[] {
  return conditions
    .map((c) => CONDITION_EFFECTS[c.name])
    .filter((e): e is ConditionEffect => e !== undefined);
}

/** Standard 5e ability modifier: floor((score - 10) / 2). */
export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

/** Standard 5e proficiency bonus by level: +2 at 1-4, +3 at 5-8, ... +6 at 17-20. */
export function proficiencyBonusForLevel(level: number): number {
  return Math.floor((level - 1) / 4) + 2;
}

/** Cumulative XP required to reach a given level (1-20), per the 5e Basic Rules/SRD table. */
const XP_THRESHOLDS: Record<number, number> = {
  1: 0,
  2: 300,
  3: 900,
  4: 2700,
  5: 6500,
  6: 14000,
  7: 23000,
  8: 34000,
  9: 48000,
  10: 64000,
  11: 85000,
  12: 100000,
  13: 120000,
  14: 140000,
  15: 165000,
  16: 195000,
  17: 225000,
  18: 265000,
  19: 305000,
  20: 355000,
};

export function xpThresholdForLevel(level: number): number {
  const threshold = XP_THRESHOLDS[level];
  if (threshold === undefined) {
    throw new Error(`No XP threshold for level ${level} (valid range: 1-20)`);
  }
  return threshold;
}

export interface CharacterOptions {
  name: string;
  abilityScores: AbilityScores;
  maxHP: number;
  hp?: number;
  ac: number;
  proficiencyBonus?: number;
  deathSaveSuccesses?: number;
  deathSaveFailures?: number;
  xp?: number;
  race?: string;
  /** Skin tone, by name: how the miniature is painted, and nothing else. */
  complexion?: string;
  characterClass?: string;
  subclass?: string;
  background?: string;
  backgroundFeat?: string;
  level?: number;
  speed?: number;
  proficiencies?: string[];
  savingThrowProficiencies?: Ability[];
  inventory?: InventoryItem[];
  traits?: Trait[];
  conditions?: Condition[];
  feats?: string[];
  tempHP?: number;
  tempHPSource?: string;
  tempHPExpiry?: TempHPExpiry;
  hitDiceRemaining?: number;
  resources?: Resource[];
  /**
   * Spell slots remaining, indexed by slot level: index 1..9 (index 0 unused). Empty for a
   * non-caster. grimtable extension -- not in the vendored dnd_mcp Character.
   */
  spellSlots?: number[];
  /** Maximum spell slots by level, same indexing as `spellSlots`. */
  spellSlotsMax?: number[];
  /** Which rest restores spell slots: 'shortRest' for Warlock pact magic, 'longRest' otherwise. */
  spellSlotRecharge?: 'shortRest' | 'longRest';
  /** Cantrip spell slugs the caster knows (cast at will). */
  cantripsKnown?: string[];
  /** Leveled spell slugs the caster can cast from a slot. */
  spellsPrepared?: string[];
  /** The spell currently being concentrated on, if any. */
  concentratingOn?: { spell: string; roundsRemaining?: number };
  /**
   * Free-form per-class feature state (grimtable extension): extra-attack count, Sneak Attack
   * dice, Rage damage/rounds, Ki die, crit range, fighting styles, etc. Written by
   * applyClassFeatures; read by the combat resolvers.
   */
  featureState?: Record<string, unknown>;
  hasInspiration?: boolean;
  /** Bard Bardic Inspiration die notation (e.g. "d8") granted to this character, unconsumed.
   *  Rolled and cleared by consumeBardicInspiration() the next time this character makes an
   *  attack roll or saving throw. */
  pendingInspiration?: string;
  /** Orc Relentless Endurance: spent for the current long-rest cycle. */
  relentlessEnduranceUsed?: boolean;
  gold?: number;
  persona?: CharacterPersona;
  isPlayerCharacter?: boolean;
}

/** roll, not a CheckResult -- attack() applies its own hit logic on top of the raw d20 roll. */
export interface AttackResult {
  roll: D20RollResult;
  targetAC: number;
  hit: boolean;
  /** null on a miss -- damage is only rolled when the attack actually hits. */
  damage: DamageRollResult | null;
}

export class Character {
  name: string;
  abilityScores: AbilityScores;
  maxHP: number;
  hp: number;
  ac: number;
  proficiencyBonus: number;
  deathSaveSuccesses: number;
  deathSaveFailures: number;
  xp: number;
  race?: string;
  /** Skin tone, by name: how the miniature is painted, and nothing else. */
  complexion?: string;
  characterClass?: string;
  subclass?: string;
  background?: string;
  backgroundFeat?: string;
  level?: number;
  speed?: number;
  proficiencies?: string[];
  savingThrowProficiencies?: Ability[];
  inventory: InventoryItem[];
  traits: Trait[];
  conditions: Condition[];
  feats: string[];
  tempHP: number;
  tempHPSource?: string;
  tempHPExpiry?: TempHPExpiry;
  hitDiceRemaining: number;
  resources: Resource[];
  /** grimtable extension -- see CharacterOptions. */
  spellSlots: number[];
  spellSlotsMax: number[];
  spellSlotRecharge: 'shortRest' | 'longRest';
  cantripsKnown: string[];
  spellsPrepared: string[];
  concentratingOn?: { spell: string; roundsRemaining?: number };
  featureState: Record<string, unknown>;
  hasInspiration: boolean;
  pendingInspiration?: string;
  relentlessEnduranceUsed: boolean;
  gold: number;
  persona?: CharacterPersona;
  isPlayerCharacter: boolean;
  private equipCounter: number;

  constructor(params: CharacterOptions) {
    for (const [ability, score] of Object.entries(params.abilityScores) as [Ability, number][]) {
      if (!Number.isInteger(score) || score < 1 || score > 30) {
        throw new Error(
          `Ability score ${ability} must be an integer between 1 and 30, got ${score}.`,
        );
      }
    }
    if (params.maxHP <= 0) {
      throw new Error(`maxHP must be positive, got ${params.maxHP}.`);
    }
    const hp = params.hp ?? params.maxHP;
    if (hp < 0) {
      throw new Error(`hp can't be negative, got ${hp}.`);
    }

    this.name = params.name;
    this.abilityScores = params.abilityScores;
    this.maxHP = params.maxHP;
    this.hp = hp;
    this.ac = params.ac;
    this.proficiencyBonus = params.proficiencyBonus ?? 2;
    this.deathSaveSuccesses = params.deathSaveSuccesses ?? 0;
    this.deathSaveFailures = params.deathSaveFailures ?? 0;
    this.xp = params.xp ?? 0;
    this.race = params.race;
    this.complexion = params.complexion;
    this.characterClass = params.characterClass;
    this.subclass = params.subclass;
    this.background = params.background;
    this.backgroundFeat = params.backgroundFeat;
    this.level = params.level;
    this.speed = params.speed;
    this.proficiencies = params.proficiencies;
    this.savingThrowProficiencies = params.savingThrowProficiencies;
    this.inventory = params.inventory ?? [];
    this.traits = params.traits ?? [];
    this.conditions = params.conditions ?? [];
    this.feats = params.feats ?? [];
    this.tempHP = params.tempHP ?? 0;
    this.tempHPSource = params.tempHPSource;
    this.tempHPExpiry = params.tempHPExpiry;
    this.hitDiceRemaining = params.hitDiceRemaining ?? params.level ?? 1;
    this.resources = params.resources ?? [];
    this.spellSlots = params.spellSlots ?? [];
    this.spellSlotsMax = params.spellSlotsMax ?? [];
    this.spellSlotRecharge = params.spellSlotRecharge ?? 'longRest';
    this.cantripsKnown = params.cantripsKnown ?? [];
    this.spellsPrepared = params.spellsPrepared ?? [];
    this.concentratingOn = params.concentratingOn;
    this.featureState = params.featureState ?? {};
    this.hasInspiration = params.hasInspiration ?? false;
    this.pendingInspiration = params.pendingInspiration;
    this.relentlessEnduranceUsed = params.relentlessEnduranceUsed ?? false;
    this.gold = params.gold ?? 0;
    this.persona = params.persona;
    this.isPlayerCharacter = params.isPlayerCharacter ?? false;
    this.equipCounter = Math.max(0, ...(params.inventory?.map((i) => i.equippedAt ?? 0) ?? [0]));
  }

  /* -- status getters -- */

  isDead(): boolean {
    return (this.hp <= 0 && this.deathSaveFailures >= 3) || this.exhaustionLevel() >= 6;
  }

  /**
   * Halfling Luck / Heroic Inspiration reroll of a d20 test. Luck rerolls a natural 1 and the new
   * die must be used; failing that, a `failed` roll spends Heroic Inspiration (if held) to reroll.
   * Returns the (possibly new) roll — recomputing total and crit flags, appending the extra die.
   */
  applyLuck(roll: D20RollResult, opts?: { failed?: boolean }): D20RollResult {
    const hasHalflingLuck = this.traits.some((t) => t.name === 'Luck');
    if (hasHalflingLuck && roll.chosen === 1) return this.rerollD20(roll);
    if (opts?.failed && this.hasInspiration) {
      this.hasInspiration = false;
      return this.rerollD20(roll);
    }
    return roll;
  }

  private rerollD20(roll: D20RollResult): D20RollResult {
    const die = rollDie(20);
    return {
      ...roll,
      rolls: [...roll.rolls, die],
      chosen: die,
      total: die + roll.modifier,
      isCriticalHit: die === 20,
      isCriticalMiss: die === 1,
    };
  }

  isUnconscious(): boolean {
    return this.hp <= 0 && !this.isDead();
  }

  /**
   * Stop a downed character from bleeding out: clears both death-save counters but leaves them
   * unconscious at 0 HP until something heals them. Used at combat end and by out-of-combat
   * first aid. No-op (returns false) if the character is conscious or already dead.
   */
  stabilize(): boolean {
    if (!this.isUnconscious()) return false;
    this.deathSaveSuccesses = 0;
    this.deathSaveFailures = 0;
    return true;
  }

  /**
   * Rolls a flat d20 death saving throw (DC 10, no modifiers). A nat 20 revives to 1 hp and
   * resets both counters; a nat 1 counts as two failures. Both counters cap at 3. Throws if the
   * character isn't currently unconscious, or is already dead.
   */
  rollDeathSave(): { roll: D20RollResult; success: boolean } {
    if (this.isDead()) {
      throw new Error(`${this.name} is dead and cannot make death saves.`);
    }
    if (!this.isUnconscious()) {
      throw new Error(`${this.name} is not unconscious and cannot make death saves.`);
    }
    const result = rollCheck(10);
    result.roll = this.applyLuck(result.roll, { failed: result.roll.total < 10 });
    result.success = result.roll.total >= 10;
    if (result.roll.isCriticalHit) {
      this.hp = 1;
      this.deathSaveSuccesses = 0;
      this.deathSaveFailures = 0;
      this.removeCondition('Unconscious');
    } else if (result.roll.isCriticalMiss) {
      this.deathSaveFailures = Math.min(this.deathSaveFailures + 2, 3);
    } else if (result.success) {
      this.deathSaveSuccesses = Math.min(this.deathSaveSuccesses + 1, 3);
    } else {
      this.deathSaveFailures = Math.min(this.deathSaveFailures + 1, 3);
    }
    return { roll: result.roll, success: result.success };
  }

  /** The modifier for one of this character's stored ability scores. */
  abilityModifier(ability: Ability): number {
    return abilityModifier(this.abilityScores[ability]);
  }

  /**
   * Rolls a d20 ability check or saving throw using this character's stored modifier, adding the
   * proficiency bonus only when `proficient` is set. See dnd_mcp/src/character.ts for the full
   * condition-interaction rules preserved here.
   */
  rollAbilityCheck(
    ability: Ability,
    dc: number,
    options?: {
      proficient?: boolean;
      advantage?: boolean;
      disadvantage?: boolean;
      isSavingThrow?: boolean;
      requiresAction?: boolean;
      requiresSight?: boolean;
      requiresHearing?: boolean;
      /** Extra flat modifier from the caller (e.g. tag-matched skill-check gear). */
      bonus?: number;
    },
  ): CheckResult {
    const {
      proficient,
      advantage,
      disadvantage,
      isSavingThrow,
      requiresAction = true,
      requiresSight,
      requiresHearing,
      bonus = 0,
    } = options ?? {};
    if (this.isIncapacitated() && !isSavingThrow && requiresAction) {
      throw new Error(`${this.name} is incapacitated and cannot take actions.`);
    }

    const effects = activeConditionEffects(this.conditions);
    let conditionDisadvantage = false;
    let autoFail = false;
    if (isSavingThrow) {
      if ((ability === 'str' || ability === 'dex') && effects.some((e) => e.autoFailStrDexSaves)) {
        autoFail = true;
      }
      if (ability === 'dex' && effects.some((e) => e.disadvantageOnDexSaves)) {
        conditionDisadvantage = true;
      }
    } else {
      if (effects.some((e) => e.disadvantageOnAbilityChecks)) {
        conditionDisadvantage = true;
      }
      if (requiresSight && effects.some((e) => e.autoFailSightChecks)) {
        autoFail = true;
      }
      if (requiresHearing && effects.some((e) => e.autoFailHearingChecks)) {
        autoFail = true;
      }
    }

    // Traits (or equipped items) that grant blanket Advantage on a whole ability's saves
    // (e.g. Gnomish Cunning, Mantle of Spell Resistance).
    let traitAdvantage = false;
    if (isSavingThrow) {
      traitAdvantage =
        this.traits.some((t) => (t.saveAdvantageAbilities ?? []).includes(ability)) ||
        this.inventory.some(
          (i) => i.equipped && (i.saveAdvantageAbilities ?? []).includes(ability),
        );
    }

    let modifier = this.abilityModifier(ability);
    if (proficient) {
      modifier += this.proficiencyBonus;
    }
    if (isSavingThrow) {
      modifier += this.equipmentSavingThrowBonus();
    } else {
      modifier += this.equipmentAbilityCheckBonus();
    }
    modifier += bonus;
    modifier -= 2 * this.exhaustionLevel();

    const result = rollCheck(dc, {
      modifier,
      advantage: advantage || traitAdvantage,
      disadvantage: disadvantage || conditionDisadvantage,
    });
    // Halfling Luck / Heroic Inspiration reroll before the outcome is read.
    if (!autoFail) {
      result.roll = this.applyLuck(result.roll, { failed: !result.success });
      result.success = result.roll.total >= dc;
    }
    if (isSavingThrow) {
      if (result.roll.isCriticalHit) {
        result.success = true;
      } else if (result.roll.isCriticalMiss) {
        result.success = false;
      }
    }
    if (autoFail) {
      result.success = false;
    }
    return result;
  }

  /**
   * Rolls an attack against a target AC. A natural 20 always hits and a natural 1 always misses.
   * Damage is only rolled on a hit; a crit doubles the dice (not the modifier). `immune` zeroes
   * the rolled total. See dnd_mcp/src/character.ts for the full target-condition rules preserved.
   */
  attack(
    ability: Ability,
    damageNotation: string,
    targetAC: number,
    options?: {
      proficient?: boolean;
      advantage?: boolean;
      disadvantage?: boolean;
      vulnerable?: boolean;
      resistant?: boolean;
      immune?: boolean;
      targetConditions?: Condition[];
      withinFiveFeet?: boolean;
    },
  ): AttackResult {
    const {
      proficient,
      advantage,
      disadvantage,
      vulnerable,
      resistant,
      immune,
      targetConditions,
      withinFiveFeet = false,
    } = options ?? {};

    if (this.isIncapacitated()) {
      throw new Error(`${this.name} is incapacitated and cannot attack.`);
    }

    const selfEffects = activeConditionEffects(this.conditions);
    const selfAdvantage = selfEffects.some((e) => e.advantageOnAttacks);
    const selfDisadvantage = selfEffects.some((e) => e.disadvantageOnAttacks);

    let targetAdvantage = false;
    let targetDisadvantage = false;
    let autoCrit = false;
    for (const condition of targetConditions ?? []) {
      if (condition.name === 'Prone') {
        if (withinFiveFeet) {
          targetAdvantage = true;
        } else {
          targetDisadvantage = true;
        }
        continue;
      }
      const effect = TARGET_CONDITION_EFFECTS[condition.name];
      if (!effect) continue;
      if (effect.attackerAdvantage) targetAdvantage = true;
      if (effect.attackerDisadvantage) targetDisadvantage = true;
      if (effect.autoCritWithinFiveFeet) autoCrit = true;
    }

    let modifier =
      this.abilityModifier(ability) +
      (proficient ? this.proficiencyBonus : 0) +
      this.equipmentAttackBonus();
    modifier -= 2 * this.exhaustionLevel();

    const check = rollCheck(targetAC, {
      modifier,
      advantage: advantage || selfAdvantage || targetAdvantage,
      disadvantage: disadvantage || selfDisadvantage || targetDisadvantage,
    });
    const hit = check.roll.isCriticalHit || (check.success && !check.roll.isCriticalMiss);
    const isCrit = check.roll.isCriticalHit || (hit && autoCrit && withinFiveFeet);
    const damage = hit
      ? rollDamage(damageNotation, isCrit, vulnerable, resistant, this.equipmentDamageBonus())
      : null;
    if (damage && immune) {
      damage.total = 0;
    }

    return { roll: check.roll, targetAC, hit, damage };
  }

  /**
   * Reduces hp, clamped at 0. `tempHP` absorbs damage first. Adds "Unconscious" once hp reaches
   * 0, unless already dead. Returns the resulting hp.
   */
  takeDamage(amount: number): number {
    const hpBefore = this.hp;
    const absorbed = Math.min(this.tempHP, amount);
    this.tempHP -= absorbed;
    const toHp = amount - absorbed;
    this.hp = Math.max(hpBefore - toHp, 0);
    if (this.hp === 0 && !this.isDead()) {
      // Damage left over after hitting 0. 5e: if this is >= the HP maximum, it's instant death.
      const overkill = toHp - hpBefore;
      // Orc Relentless Endurance: drop to 1 HP instead of 0, once per long rest, unless the
      // blow would kill outright (overkill >= HP maximum).
      if (
        !this.relentlessEnduranceUsed &&
        overkill < this.maxHP &&
        this.traits.some((t) => t.name === 'Relentless Endurance')
      ) {
        this.hp = 1;
        this.relentlessEnduranceUsed = true;
      } else if (overkill >= this.maxHP) {
        // Massive damage: no death saves, straight to dead. `isDead()` keys off three
        // failures at 0 HP, so record them; keep Unconscious for a consistent downed state.
        this.deathSaveFailures = 3;
        this.addCondition('Unconscious');
      } else {
        this.addCondition('Unconscious');
      }
    }
    return this.hp;
  }

  /**
   * Grants temporary hit points. Doesn't stack additively -- takes the higher of the current and
   * new value. Returns the resulting tempHP.
   */
  addTempHP(
    amount: number,
    options?: {
      source?: string;
      expiresIn?: { rounds: number } | { rest: 'shortRest' | 'longRest' };
    },
  ): number {
    if (amount >= this.tempHP) {
      this.tempHP = amount;
      this.tempHPSource = options?.source;
      this.tempHPExpiry = options?.expiresIn
        ? 'rounds' in options.expiresIn
          ? { type: 'rounds', roundsRemaining: options.expiresIn.rounds }
          : { type: 'rest', recharge: options.expiresIn.rest }
        : undefined;
    }
    return this.tempHP;
  }

  private clearTempHP(): void {
    this.tempHP = 0;
    this.tempHPSource = undefined;
    this.tempHPExpiry = undefined;
  }

  /**
   * Increases hp, clamped at maxHP. Clears both death save counters and removes "Unconscious"
   * once hp rises above 0. Returns the resulting hp.
   */
  heal(amount: number): number {
    this.hp = Math.min(this.hp + amount, this.maxHP);
    this.deathSaveSuccesses = 0;
    this.deathSaveFailures = 0;
    if (this.hp > 0) {
      this.removeCondition('Unconscious');
    }
    return this.hp;
  }

  /**
   * Levels up by one: hp max (and current hp) increases by the hit die (rolled, or the fixed
   * average `floor(dieSize / 2) + 1` when `roll: false`) plus the con modifier; proficiency
   * bonus recomputed. Throws if already at level 20.
   */
  levelUp(
    hitDieSize: number,
    options?: { roll?: boolean },
  ): {
    newLevel: number;
    hpGained: number;
    newProficiencyBonus: number;
    xpForNextLevel: number | null;
  } {
    const roll = options?.roll ?? true;
    const currentLevel = this.level ?? 1;
    if (currentLevel >= 20) {
      throw new Error(`${this.name} is already at the level cap (20).`);
    }
    const newLevel = currentLevel + 1;
    const hitDieResult = roll ? rollDie(hitDieSize) : Math.floor(hitDieSize / 2) + 1;
    const hpGained = hitDieResult + this.abilityModifier('con');

    this.level = newLevel;
    this.maxHP += hpGained;
    this.hp += hpGained;
    this.proficiencyBonus = proficiencyBonusForLevel(newLevel);
    this.hitDiceRemaining += 1;

    return {
      newLevel,
      hpGained,
      newProficiencyBonus: this.proficiencyBonus,
      xpForNextLevel: newLevel < 20 ? xpThresholdForLevel(newLevel + 1) : null,
    };
  }

  /**
   * Spends `count` hit dice on a short rest to heal. Each die contributes `max(dieRoll + conMod, 0)`.
   * Throws if `count` is less than 1 or exceeds `hitDiceRemaining`.
   */
  spendHitDice(
    count: number,
    hitDieSize: number,
    options?: { roll?: boolean },
  ): { rolls: number[]; hpGained: number } {
    if (count < 1) {
      throw new Error(`count must be at least 1, got ${count}.`);
    }
    if (count > this.hitDiceRemaining) {
      throw new Error(
        `${this.name} only has ${this.hitDiceRemaining} hit dice remaining, cannot spend ${count}.`,
      );
    }
    const roll = options?.roll ?? true;
    const conMod = this.abilityModifier('con');
    const rolls = Array.from({ length: count }, () =>
      roll ? rollDie(hitDieSize) : Math.floor(hitDieSize / 2) + 1,
    );
    const hpGained = rolls.reduce((sum, r) => sum + Math.max(r + conMod, 0), 0);
    this.hitDiceRemaining -= count;
    this.heal(hpGained);
    return { rolls, hpGained };
  }

  addCondition(
    name: string,
    options?: { level?: number; roundsRemaining?: number; save?: ConditionSave },
  ): void {
    this.conditions = addConditionToList(this.conditions, name, options);
  }

  removeCondition(name: string, options?: { levels?: number }): void {
    this.conditions = removeConditionFromList(this.conditions, name, options);
  }

  hasCondition(name: string): boolean {
    return this.conditions.some((c) => c.name === name);
  }

  exhaustionLevel(): number {
    return this.conditions.find((c) => c.name === 'Exhaustion')?.level ?? 0;
  }

  isIncapacitated(): boolean {
    return activeConditionEffects(this.conditions).some((e) => e.incapacitated);
  }

  /**
   * `speed` adjusted for active conditions: Grappled/Restrained reduce it to 0; otherwise
   * Exhaustion reduces it by 5 ft per level, floored at 0. Undefined when `speed` was never set.
   */
  effectiveSpeed(): number | undefined {
    if (this.speed === undefined) return undefined;
    if (this.hasCondition('Grappled') || this.hasCondition('Restrained')) {
      return 0;
    }
    return Math.max(0, this.speed - 5 * this.exhaustionLevel());
  }

  private equippedBonusSum(
    field: 'acBonus' | 'attackBonus' | 'damageBonus' | 'savingThrowBonus' | 'abilityCheckBonus',
  ): number {
    return this.inventory.filter((i) => i.equipped).reduce((sum, i) => sum + (i[field] ?? 0), 0);
  }

  private traitBonusSum(
    field: 'acBonus' | 'attackBonus' | 'damageBonus' | 'savingThrowBonus' | 'abilityCheckBonus',
  ): number {
    return this.traits.reduce((sum, t) => sum + (t[field] ?? 0), 0);
  }

  effectiveAC(): number {
    return this.ac + this.equippedBonusSum('acBonus') + this.traitBonusSum('acBonus');
  }

  equipmentAttackBonus(): number {
    return this.equippedBonusSum('attackBonus') + this.traitBonusSum('attackBonus');
  }

  equipmentDamageBonus(): number {
    return this.equippedBonusSum('damageBonus') + this.traitBonusSum('damageBonus');
  }

  equipmentSavingThrowBonus(): number {
    return this.equippedBonusSum('savingThrowBonus') + this.traitBonusSum('savingThrowBonus');
  }

  equipmentAbilityCheckBonus(): number {
    return this.equippedBonusSum('abilityCheckBonus') + this.traitBonusSum('abilityCheckBonus');
  }

  addTrait(trait: Trait): void {
    this.traits.push(trait);
  }

  /** True if any trait or equipped item grants Advantage on saves to avoid or end the condition. */
  hasSaveAdvantageAgainst(condition: string): boolean {
    const want = condition.toLowerCase();
    return (
      this.traits.some((t) => (t.saveAdvantageVs ?? []).some((c) => c.toLowerCase() === want)) ||
      this.inventory.some(
        (i) => i.equipped && (i.saveAdvantageVs ?? []).some((c) => c.toLowerCase() === want),
      )
    );
  }

  /** True if any trait or equipped item grants Resistance to the named damage type. */
  resistsDamageType(type: string): boolean {
    const want = type.toLowerCase();
    return (
      this.traits.some((t) => (t.damageResistances ?? []).some((d) => d.toLowerCase() === want)) ||
      this.inventory.some(
        (i) => i.equipped && (i.damageResistances ?? []).some((d) => d.toLowerCase() === want),
      )
    );
  }

  removeTrait(name: string): void {
    const index = this.traits.findIndex((t) => t.name === name);
    if (index === -1) {
      throw new Error(`"${name}" is not among ${this.name}'s traits.`);
    }
    this.traits.splice(index, 1);
  }

  private makeRoomInSlot({ slot, name }: Pick<InventoryItem, 'slot' | 'name'>): string[] {
    const cap = slot ? SLOT_CAPS[slot] : undefined;
    if (cap === undefined) return [];
    const equippedInSlot = this.inventory
      .filter((i) => i.equipped && i.slot === slot && isEnchantment(i.name) === isEnchantment(name))
      .sort((a, b) => (a.equippedAt ?? 0) - (b.equippedAt ?? 0));
    if (equippedInSlot.length < cap) return [];
    const toUnequip = equippedInSlot.slice(0, equippedInSlot.length - cap + 1);
    for (const i of toUnequip) {
      i.equipped = false;
    }
    return toUnequip.map((i) => i.name);
  }

  private markEquipped(item: InventoryItem): void {
    item.equipped = true;
    item.equippedAt = ++this.equipCounter;
  }

  addItem(item: Omit<InventoryItem, 'equipped'> & { equipped?: boolean }): {
    unequipped: string[];
  } {
    const { equipped = false, ...rest } = item;
    if (rest.slot === 'armor' && (rest.acBonus ?? 0) > 5) {
      throw new Error(
        `acBonus ${rest.acBonus} for a slot:"armor" item looks like a full AC rating, not a bonus.`,
      );
    }
    const entry: InventoryItem = { ...rest, equipped: false };
    this.inventory.push(entry);
    if (!equipped) {
      return { unequipped: [] };
    }
    const unequipped = this.makeRoomInSlot(entry);
    this.markEquipped(entry);
    return { unequipped };
  }

  equipItem(name: string): { unequipped: string[] } {
    const item =
      this.inventory.find((i) => i.name === name && !i.equipped) ??
      this.inventory.find((i) => i.name === name);
    if (!item) {
      throw new Error(`"${name}" is not in ${this.name}'s inventory.`);
    }
    if (item.equipped) {
      return { unequipped: [] };
    }
    const unequipped = this.makeRoomInSlot(item);
    this.markEquipped(item);
    return { unequipped };
  }

  unequipItem(name: string): void {
    const item =
      this.inventory.find((i) => i.name === name && i.equipped) ??
      this.inventory.find((i) => i.name === name);
    if (!item) {
      throw new Error(`"${name}" is not in ${this.name}'s inventory.`);
    }
    item.equipped = false;
  }

  removeItem(name: string): void {
    const index = this.inventory.findIndex((i) => i.name === name);
    if (index === -1) {
      throw new Error(`"${name}" is not in ${this.name}'s inventory.`);
    }
    this.inventory.splice(index, 1);
  }

  /**
   * Forge "Enhance": bump an equipped +N item one step, in place. Weapons gain +1 attack and +1
   * damage; armor and shields gain +1 AC. The item is renamed ("+1 Longsword" -> "+2 Longsword",
   * "+1 Weapon" -> "+2 Weapon") and stays equipped with the same `equippedAt`. Combat picks the
   * new bonus up automatically -- `equippedBonusSum` recomputes every call.
   *
   * Returns the new name, or null when the item is absent / not equipped / not a "+1 "|"+2 "
   * line / not a weapon|armor|shield.
   */
  upgradeEquipped(itemName: string): { newName: string } | null {
    const item = this.inventory.find((i) => i.name === itemName && i.equipped);
    if (!item) return null;
    const m = /^\+([12]) (.+)$/.exec(item.name);
    if (!m) return null;
    const next = Number(m[1]) + 1; // 2 | 3
    if (item.slot === 'weapon') {
      item.attackBonus = (item.attackBonus ?? 0) + 1;
      item.damageBonus = (item.damageBonus ?? 0) + 1;
    } else if (item.slot === 'armor' || item.slot === 'shield') {
      item.acBonus = (item.acBonus ?? 0) + 1;
    } else {
      return null;
    }
    item.name = `+${next} ${m[2]}`;
    return { newName: item.name };
  }

  addResource(name: string, max: number, recharge: Resource['recharge']): void {
    const existing = this.resources.find((r) => r.name === name);
    if (existing) {
      existing.max = max;
      existing.recharge = recharge;
      existing.current = Math.min(existing.current, max);
      return;
    }
    this.resources.push({ name, current: max, max, recharge });
  }

  useResource(name: string, amount = 1): boolean {
    const resource = this.resources.find((r) => r.name === name);
    if (amount < 1 || !resource || resource.current < amount) {
      return false;
    }
    resource.current -= amount;
    return true;
  }

  getResource(name: string): Resource | undefined {
    return this.resources.find((r) => r.name === name);
  }

  /** Bard Bardic Inspiration: grants (or replaces) a pending die for this character's next
   *  attack roll or saving throw. Distinct from grantInspiration() above, which is Heroic
   *  Inspiration (Human Resourceful) -- a d20 reroll, not a bonus die. */
  grantBardicInspiration(die: string): void {
    this.pendingInspiration = die;
  }

  /** Rolls and clears the pending Bardic Inspiration die, returning its value (0 if none). */
  consumeBardicInspiration(): number {
    if (!this.pendingInspiration) return 0;
    const sides = parseInt(this.pendingInspiration.replace(/^d/, ''), 10);
    this.pendingInspiration = undefined;
    return Number.isFinite(sides) ? rollDie(sides) : 0;
  }

  addGold(amount: number): void {
    if (amount < 0) {
      throw new Error(`addGold amount must be non-negative, got ${amount}.`);
    }
    this.gold += amount;
  }

  spendGold(amount: number): boolean {
    if (amount < 1 || amount > this.gold) {
      return false;
    }
    this.gold -= amount;
    return true;
  }

  tickConditions(): void {
    this.conditions = tickConditionsList(this.conditions);

    if (this.tempHPExpiry?.type === 'rounds') {
      const roundsRemaining = this.tempHPExpiry.roundsRemaining - 1;
      if (roundsRemaining <= 0) {
        this.clearTempHP();
      } else {
        this.tempHPExpiry = { type: 'rounds', roundsRemaining };
      }
    }
  }

  /* -- spellcasting (grimtable extension) -- */

  /** True if this character can currently cast from a slot of exactly `level`. */
  hasSlot(level: number): boolean {
    return (this.spellSlots[level] ?? 0) > 0;
  }

  /** The lowest available slot at or above `minLevel`, or 0 if none. */
  lowestAvailableSlot(minLevel = 1): number {
    for (let l = minLevel; l < this.spellSlots.length; l++) {
      if ((this.spellSlots[l] ?? 0) > 0) return l;
    }
    return 0;
  }

  /** The highest slot level this character has a slot for (available or not). */
  highestSlotLevel(): number {
    for (let l = this.spellSlotsMax.length - 1; l >= 1; l--) {
      if ((this.spellSlotsMax[l] ?? 0) > 0) return l;
    }
    return 0;
  }

  /** Spends one slot of `level`. Returns false without mutating if none is available. */
  expendSlot(level: number): boolean {
    if ((this.spellSlots[level] ?? 0) <= 0) return false;
    this.spellSlots[level] -= 1;
    return true;
  }

  /** Restores every spell slot to its maximum. */
  restoreAllSlots(): void {
    this.spellSlots = this.spellSlotsMax.map((n) => n);
  }

  isConcentrating(): boolean {
    return this.concentratingOn !== undefined;
  }

  /** Begins concentration on `spell`, dropping any prior concentration. Returns the dropped spell, if any. */
  startConcentration(spell: string, roundsRemaining?: number): string | undefined {
    const dropped = this.concentratingOn?.spell;
    this.concentratingOn = { spell, roundsRemaining };
    return dropped;
  }

  breakConcentration(): void {
    this.concentratingOn = undefined;
  }

  shortRest(): void {
    for (const r of this.resources) {
      if (r.recharge === 'shortRest' || r.recharge === 'both') {
        r.current = r.max;
      }
    }
    if (this.spellSlotRecharge === 'shortRest') {
      this.restoreAllSlots();
    }
    if (this.tempHPExpiry?.type === 'rest' && this.tempHPExpiry.recharge === 'shortRest') {
      this.clearTempHP();
    }
  }

  longRest(): void {
    this.heal(this.maxHP);
    const totalHitDice = this.level ?? 1;
    const restored = Math.max(1, Math.floor(totalHitDice / 2));
    this.hitDiceRemaining = Math.min(totalHitDice, this.hitDiceRemaining + restored);
    for (const r of this.resources) {
      if (r.recharge === 'longRest' || r.recharge === 'both') {
        r.current = r.max;
      }
    }
    this.restoreAllSlots();
    this.breakConcentration();
    this.removeCondition('Exhaustion', { levels: 1 });
    if (this.tempHPExpiry?.type === 'rest') {
      this.clearTempHP();
    }
    this.relentlessEnduranceUsed = false;
    // Human Resourceful: Heroic Inspiration whenever you finish a Long Rest.
    if (this.traits.some((t) => t.name === 'Resourceful')) {
      this.grantInspiration();
    }
  }

  grantInspiration(): void {
    this.hasInspiration = true;
  }

  useInspiration(): boolean {
    if (!this.hasInspiration) return false;
    this.hasInspiration = false;
    return true;
  }

  setPersona(updates: Partial<CharacterPersona>): CharacterPersona {
    const defined = Object.fromEntries(Object.entries(updates).filter(([, v]) => v !== undefined));
    this.persona = { voice: '', ...this.persona, ...defined } as CharacterPersona;
    return this.persona;
  }

  addFeat(name: string): void {
    this.feats.push(name);
  }

  static rollAbilityScores(): Record<Ability, AbilityScoreRollResult> {
    const abilities: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
    const scores = {} as Record<Ability, AbilityScoreRollResult>;
    for (const ability of abilities) {
      scores[ability] = roll4d6DropLowest();
    }
    return scores;
  }

  static fromJSON(json: CharacterOptions): Character {
    const rawConditions = json.conditions as unknown as (string | Condition)[] | undefined;
    const conditions = rawConditions?.map(normalizeCondition);
    const legacyEquipment = (json as unknown as { equipment?: string[] }).equipment;
    const inventory =
      json.inventory ??
      legacyEquipment?.map((name) => ({ name, equipped: false }) as InventoryItem);
    return new Character({ ...json, conditions, inventory });
  }

  toJSON(): CharacterOptions {
    return {
      name: this.name,
      abilityScores: this.abilityScores,
      maxHP: this.maxHP,
      hp: this.hp,
      ac: this.ac,
      proficiencyBonus: this.proficiencyBonus,
      deathSaveSuccesses: this.deathSaveSuccesses,
      deathSaveFailures: this.deathSaveFailures,
      xp: this.xp,
      race: this.race,
      complexion: this.complexion,
      characterClass: this.characterClass,
      subclass: this.subclass,
      background: this.background,
      backgroundFeat: this.backgroundFeat,
      level: this.level,
      speed: this.speed,
      proficiencies: this.proficiencies,
      savingThrowProficiencies: this.savingThrowProficiencies,
      inventory: this.inventory,
      traits: this.traits,
      conditions: this.conditions,
      feats: this.feats,
      tempHP: this.tempHP,
      tempHPSource: this.tempHPSource,
      tempHPExpiry: this.tempHPExpiry,
      hitDiceRemaining: this.hitDiceRemaining,
      resources: this.resources,
      spellSlots: this.spellSlots,
      spellSlotsMax: this.spellSlotsMax,
      spellSlotRecharge: this.spellSlotRecharge,
      cantripsKnown: this.cantripsKnown,
      spellsPrepared: this.spellsPrepared,
      concentratingOn: this.concentratingOn,
      featureState: this.featureState,
      hasInspiration: this.hasInspiration,
      pendingInspiration: this.pendingInspiration,
      relentlessEnduranceUsed: this.relentlessEnduranceUsed,
      gold: this.gold,
      persona: this.persona,
      isPlayerCharacter: this.isPlayerCharacter,
    };
  }
}

/** A lightweight per-character snapshot for a roster/party view. */
export interface CharacterSummary {
  name: string;
  isPlayerCharacter: boolean;
  level?: number;
  hp: number;
  maxHP: number;
  ac: number;
  conditions: Condition[];
  isDead: boolean;
  isUnconscious: boolean;
}

export function characterSummary(character: Character): CharacterSummary {
  return {
    name: character.name,
    isPlayerCharacter: character.isPlayerCharacter,
    level: character.level,
    hp: character.hp,
    maxHP: character.maxHP,
    ac: character.effectiveAC(),
    conditions: character.conditions,
    isDead: character.isDead(),
    isUnconscious: character.isUnconscious(),
  };
}
